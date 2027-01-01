//! One fixed, offline-only fixture. Never read files supplied by the caller.
use rusqlite::{params, Connection, TransactionBehavior};
use serde_json::{json, Value};

const FILE_ID: &str = "sample-note-v1";
const NAME: &str = "sample-note.txt";
const CONTENT: &[u8] = include_bytes!("../../dev/sample-note.txt");

pub(super) fn change(
    db: &mut Connection,
    scope: &str,
    account: &str,
    draft: &str,
    revision: i64,
    action: &str,
) -> Result<Value, String> {
    if !matches!(account, "demo-a" | "demo-g")
        || draft.is_empty()
        || !(1..9_007_199_254_740_991).contains(&revision)
        || !matches!(action, "add" | "remove")
    {
        return Err("mail_invalid".into());
    }
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| "mail_storage")?;
    super::accounts::require_account(&tx, scope, account)?;
    let changed = tx
        .execute(
            "UPDATE drafts SET revision=revision+1
             WHERE scope=? AND account=? AND id=? AND revision=?",
            params![scope, account, draft, revision],
        )
        .map_err(|_| "mail_storage")?;
    if changed != 1 {
        return Err("mail_conflict".into());
    }

    // A duplicate add or missing/foreign sample rolls back the revision too.
    let sql = if action == "add" {
        "INSERT INTO draft_attachments(scope,account,draft,id,name,content)
         VALUES(?,?,?,?,?,?) ON CONFLICT(scope,account,draft,id) DO NOTHING"
    } else {
        "DELETE FROM draft_attachments
         WHERE scope=? AND account=? AND draft=? AND id=? AND name=? AND content=?"
    };
    if tx
        .execute(sql, params![scope, account, draft, FILE_ID, NAME, CONTENT])
        .map_err(|_| "mail_storage")?
        != 1
    {
        return Err("mail_conflict".into());
    }
    tx.commit().map_err(|_| "mail_storage")?;
    Ok(json!({"changed": true, "revision": revision + 1}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{open_mail, Request};
    use std::path::Path;

    fn fixture() -> Connection {
        let db = open_mail(Path::new(":memory:")).unwrap();
        for (scope, account) in [("dev", "demo-a"), ("dev", "demo-g"), ("other", "demo-a")] {
            db.execute(
                "INSERT INTO accounts VALUES(?,?,?,?)",
                params![
                    scope,
                    account,
                    if account == "demo-g" {
                        "gmail"
                    } else {
                        "alibaba"
                    },
                    account
                ],
            )
            .unwrap();
            db.execute(
                "INSERT INTO drafts VALUES(?,?,'d',1,'','','Saved text')",
                params![scope, account],
            )
            .unwrap();
        }
        db
    }

    #[test]
    fn updates_only_the_requested_draft_and_rolls_back_conflicts() {
        let mut db = fixture();
        db.execute(
            "INSERT INTO draft_attachments VALUES('dev','demo-a','d','other',?,?)",
            params![NAME, b"other file"],
        )
        .unwrap();
        let mut apply =
            |version, action: &str| change(&mut db, "dev", "demo-a", "d", version, action);
        assert_eq!(
            apply(1, "add").unwrap(),
            json!({"changed":true,"revision":2})
        );
        assert_eq!(apply(1, "remove").unwrap_err(), "mail_conflict");
        assert_eq!(apply(2, "add").unwrap_err(), "mail_conflict");
        assert_eq!(apply(2, "remove").unwrap()["revision"], 3);
        assert_eq!(apply(3, "remove").unwrap_err(), "mail_conflict");
        let untouched: i32 = db
            .query_row(
                "SELECT count(*) FROM drafts WHERE revision=1 AND body='Saved text'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(untouched, 2);
        let remaining: Vec<u8> = db
            .query_row(
                "SELECT content FROM draft_attachments WHERE id='other'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(remaining, b"other file");
        assert_eq!(
            change(&mut db, "dev", "demo-a", "d", 3, "add").unwrap()["revision"],
            4
        );
    }

    #[test]
    fn does_not_replace_or_remove_a_different_file_using_the_reserved_id() {
        let mut db = fixture();
        db.execute(
            "INSERT INTO draft_attachments VALUES('dev','demo-g','d',?,?,?)",
            params![FILE_ID, NAME, vec![0_u8; CONTENT.len()]],
        )
        .unwrap();
        for action in ["add", "remove"] {
            assert_eq!(
                change(&mut db, "dev", "demo-g", "d", 1, action).unwrap_err(),
                "mail_conflict"
            );
        }
        let state: (i64, Vec<u8>) = db
            .query_row(
                "SELECT revision,content FROM drafts JOIN draft_attachments USING(scope,account)
             WHERE drafts.id=draft_attachments.draft",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(state, (1, vec![0; CONTENT.len()]));
    }

    #[test]
    fn accepts_no_file_input_or_access_to_unrelated_accounts() {
        let mut db = fixture();
        let request = json!({"kind":"sampleDraftAttachment","action":"add","account":"demo-a","id":"d","revision":1});
        assert!(serde_json::from_value::<Request>(request.clone()).is_ok());
        for key in ["path", "content", "name", "attachment", "scope"] {
            let mut invalid = request.clone();
            invalid[key] = json!("unexpected");
            assert!(serde_json::from_value::<Request>(invalid).is_err());
        }
        for (account, revision, action) in [
            ("unrelated", 1, "add"),
            ("demo-a", 0, "add"),
            ("demo-a", 1, "replace"),
            ("demo-a", 9_007_199_254_740_991, "add"),
        ] {
            assert_eq!(
                change(&mut db, "dev", account, "d", revision, action).unwrap_err(),
                "mail_invalid"
            );
        }
    }
}
