//! Offline fixtures can record intentions, never confirm provider writes.
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

pub(super) const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS demo_stars(
    scope TEXT NOT NULL, account TEXT NOT NULL, folder TEXT NOT NULL,
    epoch INTEGER NOT NULL, id TEXT NOT NULL, starred INTEGER NOT NULL, revision TEXT NOT NULL,
    PRIMARY KEY(scope, account, folder, epoch, id),
    FOREIGN KEY(scope, account) REFERENCES accounts(scope, id) ON DELETE CASCADE
);";

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Action {
    List,
    Stage {
        folder: String,
        epoch: u32,
        id: String,
        starred: bool,
    },
}

pub(super) fn operate(
    db: &Connection,
    scope: &str,
    account: &str,
    action: Action,
) -> Result<Value, String> {
    super::accounts::require_account(db, scope, account)?;
    match action {
        Action::List => {
            let mut statement = db
                .prepare("SELECT folder,epoch,id,starred,revision FROM demo_stars WHERE scope=? AND account=?")
                .map_err(|_| "mail_storage")?;
            let rows = statement
                .query_map([scope, account], |row| {
                    Ok(json!({
                        "folder": row.get::<_, String>(0)?,
                        "epoch": row.get::<_, u32>(1)?,
                        "id": row.get::<_, String>(2)?,
                        "starred": row.get::<_, bool>(3)?,
                        "revision": row.get::<_, String>(4)?,
                    }))
                })
                .map_err(|_| "mail_storage")?;
            rows.collect::<Result<Vec<_>, _>>()
                .map(Value::Array)
                .map_err(|_| "mail_storage".into())
        }
        Action::Stage {
            folder,
            epoch,
            id,
            starred,
        } => {
            if id.is_empty() || folder.is_empty() != (epoch == 0) {
                return Err("mail_invalid".into());
            }
            let revision = Uuid::new_v4().to_string();
            db.execute(
                "INSERT INTO demo_stars(scope,account,folder,epoch,id,starred,revision)
                 VALUES (?,?,?,?,?,?,?)
                 ON CONFLICT(scope,account,folder,epoch,id) DO UPDATE
                 SET starred=excluded.starred,revision=excluded.revision",
                params![scope, account, folder, epoch, id, starred, revision],
            )
            .map_err(|_| "mail_storage")?;
            Ok(json!({ "revision": revision }))
        }
    }
}
