//! Saved filters for the isolated host. Keywords and message content are never part of a view.
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

pub(super) const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS demo_search_views(
    scope TEXT NOT NULL, account TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
    folder TEXT NOT NULL, sender TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
    PRIMARY KEY(scope, account, id), UNIQUE(scope, account, name),
    FOREIGN KEY(scope, account) REFERENCES accounts(scope, id) ON DELETE CASCADE
);";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Filters {
    folder: String,
    sender: String,
    start: String,
    end: String,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Action {
    List,
    Save {
        name: String,
        filters: Filters,
    },
    Rename {
        id: String,
        name: String,
        #[serde(rename = "expectedName")]
        expected_name: Option<String>,
    },
    Delete {
        id: String,
        #[serde(rename = "expectedName")]
        expected_name: Option<String>,
    },
}

pub(super) fn operate(
    db: &mut Connection,
    scope: &str,
    account: &str,
    action: Action,
) -> Result<Value, String> {
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| "mail_storage")?;
    super::accounts::require_account(&tx, scope, account)?;
    if let Action::Save { name, .. } | Action::Rename { name, .. } = &action {
        if name.trim().is_empty() || name.trim().encode_utf16().count() > 64 {
            return Err("mail_invalid".into());
        }
    }
    // The immediate transaction keeps the name check and its write together.
    if let Action::Rename {
        id,
        expected_name: Some(expected),
        ..
    }
    | Action::Delete {
        id,
        expected_name: Some(expected),
    } = &action
    {
        let current: String = tx
            .query_row(
                "SELECT name FROM demo_search_views WHERE scope=? AND account=? AND id=?",
                params![scope, account, id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| "mail_storage")?
            .ok_or("mail_view_missing")?;
        if &current != expected {
            return Err("mail_view_changed".into());
        }
    }
    let write_error = |error: rusqlite::Error| {
        if error
            .sqlite_error()
            .is_some_and(|e| e.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE)
        {
            "mail_view_duplicate"
        } else {
            "mail_storage"
        }
    };
    let selected = match action {
        Action::List => None,
        Action::Save { name, filters } => {
            let Filters {
                folder,
                sender,
                start,
                end,
            } = filters;
            let sender = sender.trim();
            if (folder.is_empty() && sender.is_empty() && start.is_empty() && end.is_empty())
                || sender.encode_utf16().count() > 128
                || (!end.is_empty() && start > end)
            {
                return Err("mail_invalid".into());
            }
            let id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO demo_search_views(scope,account,id,name,folder,sender,start,end)
                        VALUES (?,?,?,?,?,?,?,?)",
                params![scope, account, id, name.trim(), folder, sender, start, end],
            )
            .map_err(write_error)?;
            Some(id)
        }
        Action::Rename { id, name, .. } => {
            let changed = tx
                .execute(
                    "UPDATE demo_search_views SET name=? WHERE scope=? AND account=? AND id=?",
                    params![name.trim(), scope, account, id],
                )
                .map_err(write_error)?;
            if changed == 0 {
                return Err("mail_view_missing".into());
            }
            Some(id)
        }
        Action::Delete { id, .. } => {
            let changed = tx
                .execute(
                    "DELETE FROM demo_search_views WHERE scope=? AND account=? AND id=?",
                    params![scope, account, id],
                )
                .map_err(|_| "mail_storage")?;
            if changed == 0 {
                return Err("mail_view_missing".into());
            }
            None
        }
    };
    let views = tx
        .prepare(
            "SELECT id,name,folder,sender,start,end FROM demo_search_views
                            WHERE scope=? AND account=? ORDER BY rowid",
        )
        .map_err(|_| "mail_storage")?
        .query_map([scope, account], |row| {
            Ok(json!({
                "id": row.get::<_, String>(0)?, "name": row.get::<_, String>(1)?,
                "filters": {
                    "folder": row.get::<_, String>(2)?, "sender": row.get::<_, String>(3)?,
                    "start": row.get::<_, String>(4)?, "end": row.get::<_, String>(5)?,
                }
            }))
        })
        .map_err(|_| "mail_storage")?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| "mail_storage")?;
    tx.commit().map_err(|_| "mail_storage")?;
    Ok(json!({"views": views, "selected": selected, "supportsExpectedName": true}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removal_clears_only_the_retired_accounts_views() {
        let mut db = crate::open_mail(std::path::Path::new(":memory:")).unwrap();
        for account in ["a", "b"] {
            db.execute(
                "INSERT INTO accounts VALUES ('dev',?,'gmail',?)",
                params![account, format!("{account}@example.test")],
            )
            .unwrap();
            let save = Action::Save {
                name: "Inbox".into(),
                filters: Filters {
                    folder: "INBOX".into(),
                    sender: String::new(),
                    start: String::new(),
                    end: String::new(),
                },
            };
            operate(&mut db, "dev", account, save).unwrap();
        }
        crate::accounts::remove(&mut db, "dev", "a", false).unwrap();
        assert_eq!(
            operate(&mut db, "dev", "a", Action::List).unwrap_err(),
            "mail_account_not_found"
        );
        let remaining: String = db
            .query_row(
                "SELECT group_concat(account) FROM demo_search_views",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(remaining, "b");
    }
}
