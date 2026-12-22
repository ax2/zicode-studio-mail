use rusqlite::{params, Connection, OptionalExtension, Result};
use serde_json::{json, Value};

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS mail_directory_preferences (
    scope TEXT NOT NULL,
    account TEXT NOT NULL,
    current TEXT NOT NULL DEFAULT 'INBOX',
    collapsed TEXT NOT NULL DEFAULT '[]',
    generation INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(scope,account),
    FOREIGN KEY(scope,account) REFERENCES accounts(scope,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS mail_account_profiles (
    scope TEXT NOT NULL,
    account TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
    PRIMARY KEY(scope,account),
    FOREIGN KEY(scope,account) REFERENCES accounts(scope,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS mail_account_tree_preferences (
    scope TEXT NOT NULL,
    account TEXT NOT NULL,
    expanded INTEGER NOT NULL CHECK(expanded IN (0,1)),
    PRIMARY KEY(scope,account),
    FOREIGN KEY(scope,account) REFERENCES accounts(scope,id) ON DELETE CASCADE
);";

fn unsent_draft_count_sql(db: &Connection) -> Result<String> {
    let mut sql =
        String::from("SELECT COUNT(*) FROM drafts d WHERE d.scope=a.scope AND d.account=a.id");
    for (provider, table, workspace) in [
        ("gmail", "gmail_delivery", "workspace"),
        ("alibaba", "alibaba_send", "scope"),
    ] {
        let exists: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
            [table],
            |row| row.get(0),
        )?;
        if exists {
            sql.push_str(&format!(
                " AND (a.provider<>'{provider}' OR NOT EXISTS(
                     SELECT 1 FROM {table} r WHERE r.{workspace}=d.scope AND r.account=d.account
                       AND r.draft=d.id AND r.revision=d.revision AND r.status='accepted'))"
            ));
        }
    }
    Ok(sql)
}

pub fn unsent_draft_count(db: &Connection, scope: &str, account: &str) -> Result<Option<i64>> {
    let count = unsent_draft_count_sql(db)?;
    db.query_row(
        &format!("SELECT ({count}) FROM accounts a WHERE a.scope=? AND a.id=?"),
        params![scope, account],
        |row| row.get(0),
    )
    .optional()
}

pub fn accounts(db: &Connection, scope: &str) -> Result<Vec<Value>> {
    let count = unsent_draft_count_sql(db)?;
    let mut statement = db.prepare(&format!(
        "SELECT a.id,a.provider,a.address,p.current,p.collapsed,p.generation,
                COALESCE(profile.display_name,''),COALESCE(profile.is_default,0),
                ({count}),tree.expanded
         FROM accounts a LEFT JOIN mail_directory_preferences p
           ON a.scope=p.scope AND a.id=p.account
         LEFT JOIN mail_account_profiles profile
           ON a.scope=profile.scope AND a.id=profile.account
         LEFT JOIN mail_account_tree_preferences tree
           ON a.scope=tree.scope AND a.id=tree.account
         WHERE a.scope=? ORDER BY a.address,a.provider",
    ))?;
    let rows = statement.query_map([scope], |row| {
        let mut account = json!({
            "id": row.get::<_, String>(0)?,
            "provider": row.get::<_, String>(1)?,
            "address": row.get::<_, String>(2)?,
            "displayName": row.get::<_, String>(6)?,
            "isDefault": row.get::<_, bool>(7)?,
            "draftCount": row.get::<_, i64>(8)?,
        });
        if let Some(current) = row.get::<_, Option<String>>(3)? {
            let collapsed: Vec<String> =
                serde_json::from_str(&row.get::<_, String>(4)?).unwrap_or_default();
            account["directory"] = json!({
                "current": current, "collapsed": collapsed, "generation": row.get::<_, i64>(5)?,
            });
            if let Some(expanded) = row.get::<_, Option<bool>>(9)? {
                account["directory"]["expanded"] = json!(expanded);
            }
        }
        Ok(account)
    })?;
    rows.collect()
}

pub fn save(
    db: &Connection,
    scope: &str,
    account: &str,
    generation: i64,
    current: Option<&str>,
    collapsed: Option<&str>,
) -> Result<bool> {
    let changed = db.execute(
        "INSERT INTO mail_directory_preferences(scope,account,current,collapsed,generation)
         SELECT ?1,?2,COALESCE(?4,'INBOX'),COALESCE(?5,'[]'),?3
         WHERE EXISTS(SELECT 1 FROM accounts WHERE scope=?1 AND id=?2)
           AND ?3=COALESCE((SELECT generation FROM mail_directory_preferences WHERE scope=?1 AND account=?2),0)
         ON CONFLICT(scope,account) DO UPDATE SET
           current=COALESCE(?4,current),collapsed=COALESCE(?5,collapsed)",
        params![scope, account, generation, current, collapsed],
    )?;
    Ok(changed == 1)
}

pub fn save_expansion(db: &Connection, scope: &str, account: &str, expanded: bool) -> Result<()> {
    db.execute(
        "INSERT INTO mail_account_tree_preferences(scope,account,expanded) VALUES(?1,?2,?3)
         ON CONFLICT(scope,account) DO UPDATE SET expanded=excluded.expanded",
        params![scope, account, expanded],
    )?;
    Ok(())
}

/// Called from the provider's cache-clear transaction. Incrementing the
/// generation prevents an in-flight write from resurrecting cleared state.
pub fn reset(db: &Connection, scope: &str, account: &str) -> Result<Option<i64>> {
    let initialized: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_directory_preferences')",
        [],
        |row| row.get(0),
    )?;
    if !initialized {
        return Ok(None);
    }
    db.query_row(
        "INSERT INTO mail_directory_preferences(scope,account,generation)
         SELECT ?1,?2,1 WHERE EXISTS(SELECT 1 FROM accounts WHERE scope=?1 AND id=?2)
         ON CONFLICT(scope,account) DO UPDATE SET current='INBOX',collapsed='[]',generation=generation+1
         RETURNING generation",
        params![scope, account],
        |row| row.get(0),
    ).optional()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn open(path: &Path) -> Connection {
        let db = Connection::open(path).unwrap();
        db.execute_batch(
            "PRAGMA foreign_keys=ON;
             CREATE TABLE IF NOT EXISTS accounts(scope TEXT,id TEXT,provider TEXT,address TEXT,PRIMARY KEY(scope,id));
             CREATE TABLE IF NOT EXISTS drafts(scope TEXT,account TEXT,id TEXT,PRIMARY KEY(scope,account,id));",
        )
        .unwrap();
        db.execute_batch(SCHEMA).unwrap();
        db
    }

    fn add(db: &Connection, scope: &str, account: &str) {
        db.execute(
            "INSERT INTO accounts VALUES(?,?,'gmail','mail@example.test')",
            params![scope, account],
        )
        .unwrap();
    }

    #[test]
    fn preferences_reopen_from_the_same_profile_and_do_not_cross_account_or_profile() {
        let state = tempfile::tempdir().unwrap();
        let first = state.path().join("profile-first.sqlite3");
        let second = state.path().join("profile-second.sqlite3");
        let writer = open(&first);
        add(&writer, "default", "same-id");
        add(&writer, "separate-workspace", "same-id");
        add(&writer, "default", "other-id");
        assert!(accounts(&writer, "default")
            .unwrap()
            .iter()
            .all(|row| row.get("directory").is_none()));
        assert!(save(&writer, "default", "same-id", 0, Some("Archive"), None).unwrap());
        assert!(save(
            &writer,
            "default",
            "same-id",
            0,
            None,
            Some(r#"["Projects"]"#)
        )
        .unwrap());
        save_expansion(&writer, "default", "same-id", false).unwrap();
        drop(writer);
        let reopened = open(&first);
        let rows = accounts(&reopened, "default").unwrap();
        let first_account = rows.iter().find(|row| row["id"] == "same-id").unwrap();
        assert_eq!(
            first_account["directory"],
            json!({"current":"Archive","collapsed":["Projects"],"generation":0,"expanded":false})
        );
        assert!(rows
            .iter()
            .find(|row| row["id"] == "other-id")
            .unwrap()
            .get("directory")
            .is_none());
        assert!(accounts(&reopened, "separate-workspace").unwrap()[0]
            .get("directory")
            .is_none());
        let isolated = open(&second);
        add(&isolated, "default", "same-id");
        assert!(accounts(&isolated, "default").unwrap()[0]
            .get("directory")
            .is_none());
        assert!(!save(
            &isolated,
            "missing-workspace",
            "same-id",
            0,
            Some("Archive"),
            None
        )
        .unwrap());
    }

    #[test]
    fn committed_cache_clear_invalidates_a_late_write_even_without_previous_preferences() {
        let state = tempfile::tempdir().unwrap();
        let path = state.path().join("mail.sqlite3");
        let mut writer = open(&path);
        let subsequent = open(&path);
        add(&writer, "default", "cleared");
        add(&writer, "default", "neighbor");
        assert!(save(&writer, "default", "neighbor", 0, Some("Keep"), None).unwrap());
        save_expansion(&writer, "default", "cleared", true).unwrap();
        let cleanup = writer.transaction().unwrap();
        assert_eq!(reset(&cleanup, "default", "cleared").unwrap(), Some(1));
        cleanup.commit().unwrap();
        assert!(!save(&subsequent, "default", "cleared", 0, Some("Stale"), None).unwrap());
        assert!(save(&subsequent, "default", "cleared", 1, Some("New"), None).unwrap());
        let rows = accounts(&writer, "default").unwrap();
        let cleared = rows.iter().find(|row| row["id"] == "cleared").unwrap();
        assert_eq!(cleared["directory"]["current"], "New");
        assert_eq!(cleared["directory"]["expanded"], true);
        assert_eq!(
            rows.iter().find(|row| row["id"] == "neighbor").unwrap()["directory"]["current"],
            "Keep"
        );
        writer
            .execute(
                "DELETE FROM accounts WHERE scope='default' AND id='cleared'",
                [],
            )
            .unwrap();
        assert!(!save(&subsequent, "default", "cleared", 1, Some("Stale"), None).unwrap());
    }
}
