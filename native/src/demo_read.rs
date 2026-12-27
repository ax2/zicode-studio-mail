//! Read flags for the seven fixed offline messages only.
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};

pub(super) const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS demo_read(
    scope TEXT NOT NULL, account TEXT NOT NULL, folder TEXT NOT NULL,
    epoch INTEGER NOT NULL, id TEXT NOT NULL, unread INTEGER NOT NULL,
    PRIMARY KEY(scope, account, folder, epoch, id),
    FOREIGN KEY(scope, account) REFERENCES accounts(scope, id) ON DELETE CASCADE
);";

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Action {
    List,
    Set {
        folder: String,
        epoch: u32,
        ids: Vec<String>,
        unread: bool,
    },
}

fn is_sample(account: &str, folder: &str, epoch: u32, id: &str) -> bool {
    match (account, folder, epoch) {
        ("demo-a", "Archive", 1) => id == "1",
        ("demo-a", "INBOX", 1) | ("demo-g", "", 0) => matches!(id, "1" | "2" | "3"),
        _ => false,
    }
}

pub(super) fn operate(
    db: &mut Connection,
    scope: &str,
    account: &str,
    action: Action,
) -> Result<Value, String> {
    super::accounts::require_account(db, scope, account)?;
    match action {
        Action::List => {
            let mut statement = db
                .prepare("SELECT folder,epoch,id,unread FROM demo_read WHERE scope=? AND account=?")
                .map_err(|_| "mail_storage")?;
            let rows = statement
                .query_map([scope, account], |row| {
                    Ok(json!({
                        "account": account,
                        "folder": row.get::<_, String>(0)?,
                        "epoch": row.get::<_, u32>(1)?,
                        "id": row.get::<_, String>(2)?,
                        "unread": row.get::<_, bool>(3)?,
                    }))
                })
                .map_err(|_| "mail_storage")?;
            rows.collect::<Result<Vec<_>, _>>()
                .map(Value::Array)
                .map_err(|_| "mail_storage".into())
        }
        Action::Set {
            folder,
            epoch,
            ids,
            unread,
        } => {
            if ids.is_empty()
                || ids.len() > 3
                || ids
                    .iter()
                    .enumerate()
                    .any(|(i, id)| ids[..i].contains(id) || !is_sample(account, &folder, epoch, id))
            {
                return Err("mail_invalid".into());
            }
            let tx = db.transaction().map_err(|_| "mail_storage")?;
            let mut saved = Vec::new();
            for id in ids {
                tx.execute(
                    "INSERT INTO demo_read(scope,account,folder,epoch,id,unread) VALUES (?,?,?,?,?,?)
                     ON CONFLICT(scope,account,folder,epoch,id) DO UPDATE SET unread=excluded.unread",
                    params![scope, account, folder, epoch, id, unread],
                )
                .map_err(|_| "mail_storage")?;
                saved.push(json!({
                    "account": account, "folder": folder, "epoch": epoch, "id": id, "unread": unread,
                }));
            }
            tx.commit().map_err(|_| "mail_storage")?;
            Ok(Value::Array(saved))
        }
    }
}
