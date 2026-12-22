use super::Request;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use uuid::Uuid;

// The caller selects the database and the authorized workspace.
pub(super) fn operate(db: &Connection, scope: &str, req: Request) -> Result<Value, String> {
    match req {
        Request::Drafts { account } => {
            let mut q=db.prepare("SELECT id,revision,recipient,subject,body,EXISTS(SELECT 1 FROM gmail_reply WHERE workspace=drafts.scope AND account=drafts.account AND draft=drafts.id) FROM drafts WHERE scope=? AND account=? ORDER BY rowid DESC").map_err(|_|"mail_storage")?;
            let mut attachments = db.prepare("SELECT id,name,length(content) FROM draft_attachments WHERE scope=? AND account=? AND draft=? ORDER BY rowid").map_err(|_| "mail_storage")?;
            let rows = q.query_map(params![scope, account], |r| {
                let id: String = r.get(0)?;
                let files = attachments.query_map(params![scope, account, id], |file| {
                    Ok(json!({"id": file.get::<_,String>(0)?, "name": file.get::<_,String>(1)?, "size": file.get::<_,i64>(2)?}))
                })?.collect::<Result<Vec<_>,_>>()?;
                let mut draft = json!({"id": id, "revision": r.get::<_,i64>(1)?, "recipient": r.get::<_,String>(2)?, "subject": r.get::<_,String>(3)?, "body": r.get::<_,String>(4)?, "attachments": files});
                if r.get::<_,bool>(5)? { draft["gmailReply"] = json!(true); }
                Ok(draft)
            }).map_err(|_| "mail_storage")?.collect::<Result<Vec<_>,_>>().map_err(|_| "mail_storage")?;
            Ok(json!(rows))
        }
        Request::Save {
            account,
            id,
            revision,
            recipient,
            subject,
            body,
        } => {
            if recipient.len() > 4096 || subject.len() > 4096 || body.len() > 1_048_576 {
                return Err("mail_invalid".into());
            }
            let id = match id {
                Some(id) => {
                    let n=db.execute("UPDATE drafts SET recipient=?,subject=?,body=?,revision=revision+1 WHERE scope=? AND account=? AND id=? AND revision=?",params![recipient,subject,body,scope,account,id,revision]).map_err(|_|"mail_storage")?;
                    if n == 0 {
                        return Err("mail_conflict".into());
                    }
                    id
                }
                None => {
                    if revision != 0 {
                        return Err("mail_invalid".into());
                    }
                    let id = Uuid::new_v4().to_string();
                    db.execute(
                        "INSERT INTO drafts VALUES(?,?,?,1,?,?,?)",
                        params![scope, account, id, recipient, subject, body],
                    )
                    .map_err(|_| "mail_storage")?;
                    id
                }
            };
            Ok(json!({"id":id,"revision":revision+1}))
        }
        Request::Delete {
            account,
            id,
            revision,
        } => {
            if db
                .execute(
                    "DELETE FROM drafts WHERE scope=? AND account=? AND id=? AND revision=?",
                    params![scope, account, id, revision],
                )
                .map_err(|_| "mail_storage")?
                == 0
            {
                return Err("mail_conflict".into());
            }
            Ok(Value::Null)
        }
        _ => Err("mail_invalid".into()),
    }
}
