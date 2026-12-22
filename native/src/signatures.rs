use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub(super) const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS mail_signatures(
    scope TEXT NOT NULL, account TEXT NOT NULL, revision INTEGER NOT NULL,
    new_message TEXT NOT NULL, reply TEXT NOT NULL,
    PRIMARY KEY(scope,account), FOREIGN KEY(scope,account) REFERENCES accounts(scope,id) ON DELETE CASCADE);";

pub(super) fn annotate(db: &Connection, scope: &str, mut rows: Value) -> Result<Value, String> {
    let mut query = db
        .prepare(
            "SELECT revision,new_message,reply FROM mail_signatures WHERE scope=? AND account=?",
        )
        .map_err(|_| "mail_storage")?;
    for row in rows.as_array_mut().ok_or("mail_storage")? {
        if let Some(value) = query.query_row(params![scope, row["id"].as_str().ok_or("mail_storage")?], |r| {
            Ok(json!({"revision":r.get::<_, i64>(0)?, "newMessage":r.get::<_, String>(1)?, "reply":r.get::<_, String>(2)?}))
        }).optional().map_err(|_| "mail_storage")? {
            row["signatures"] = value;
        }
    }
    Ok(rows)
}

pub(super) fn save(
    db: &Connection,
    scope: &str,
    account: &str,
    revision: i64,
    new_message: &str,
    reply: &str,
) -> Result<Value, String> {
    if !(0..9_007_199_254_740_991).contains(&revision)
        || [new_message, reply].iter().any(|value| {
            value.encode_utf16().count() > 2000
                || value
                    .chars()
                    .any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
        })
    {
        return Err("mail_invalid".into());
    }
    let changed = if revision == 0 {
        db.execute(
            "INSERT INTO mail_signatures(scope,account,revision,new_message,reply)
            SELECT ?1,?2,1,?3,?4 WHERE EXISTS (SELECT 1 FROM accounts WHERE scope=?1 AND id=?2)
            ON CONFLICT(scope,account) DO NOTHING",
            params![scope, account, new_message, reply],
        )
    } else {
        db.execute(
            "UPDATE mail_signatures SET revision=revision+1,new_message=?,reply=?
            WHERE scope=? AND account=? AND revision=?",
            params![new_message, reply, scope, account, revision],
        )
    }
    .map_err(|_| "mail_storage")?;
    if changed != 1 {
        return Err("mail_signature_conflict".into());
    }
    Ok(json!({"revision":revision+1}))
}

#[cfg(test)]
mod tests {
    use super::super::{open_mail, operate, Request};
    use serde_json::json;

    #[test]
    fn signatures_reopen_in_scope_and_follow_account_removal() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("mail.sqlite3");
        let db = open_mail(&file).unwrap();
        db.execute_batch("INSERT INTO accounts VALUES
            ('one','a','gmail','a@example.test'),('one','b','alibaba','b@example.test'),('two','a','gmail','a@example.test');").unwrap();
        drop(db);
        let save = |scope: &str, account: &str, revision: i64, text: &str| {
            let request: Request =
                serde_json::from_value(json!({"kind":"writeSignatures","account":account,
                "revision":revision,"newMessage":text,"reply":"Thanks\nTeam"}))
                .unwrap();
            operate(&file, scope, request)
        };
        assert_eq!(save("one", "a", 0, "Alpha").unwrap(), json!({"revision":1}));
        assert!(save("one", "a", 0, "stale").is_err());
        assert!(save("one", "missing", 0, "missing").is_err());
        assert!(save("one", "a", 1, &"🙂".repeat(1001)).is_err());
        assert!(save("one", "a", 1, "bad\0text").is_err());
        let accounts = |scope: &str| operate(&file, scope, Request::Accounts).unwrap();
        assert!(accounts("two")[0]["signatures"].is_null());
        let one = accounts("one");
        let rows = one.as_array().unwrap();
        let first = rows.iter().find(|row| row["id"] == "a").unwrap();
        assert_eq!(
            first["signatures"],
            json!({"revision":1,"newMessage":"Alpha","reply":"Thanks\nTeam"})
        );
        assert!(rows.iter().find(|row| row["id"] == "b").unwrap()["signatures"].is_null());
        save("two", "a", 0, "Other").unwrap();
        save("one", "b", 0, "Beta").unwrap();
        assert_eq!(
            save("one", "a", 1, "Updated").unwrap(),
            json!({"revision":2})
        );
        assert!(save("one", "a", 1, "stale").is_err());
        operate(
            &file,
            "one",
            Request::RemoveAccount {
                account: "a".into(),
                confirm_drafts: false,
            },
        )
        .unwrap();
        assert_eq!(accounts("one")[0]["signatures"]["newMessage"], "Beta");
        assert_eq!(accounts("two")[0]["signatures"]["newMessage"], "Other");
        let count: i64 = open_mail(&file)
            .unwrap()
            .query_row("SELECT COUNT(*) FROM mail_signatures", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 2);
    }
}
