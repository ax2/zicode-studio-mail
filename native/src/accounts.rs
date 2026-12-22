use rusqlite::{params, Connection, TransactionBehavior};
use serde_json::{json, Value};

pub(super) fn require_account(db: &Connection, scope: &str, account: &str) -> Result<(), String> {
    let exists = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM accounts WHERE scope=? AND id=?)",
            params![scope, account],
            |row| row.get::<_, bool>(0),
        )
        .map_err(|_| "mail_storage")?;
    if !exists {
        return Err("mail_account_not_found".into());
    }
    Ok(())
}

fn table_exists(db: &Connection, table: &str) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)",
        [table],
        |row| row.get(0),
    )
    .map_err(|_| "mail_storage".into())
}

pub(super) fn update(
    db: &Connection,
    scope: &str,
    account: &str,
    display_name: &str,
) -> Result<Value, String> {
    if display_name.chars().count() > 120 || display_name.chars().any(char::is_control) {
        return Err("mail_invalid".into());
    }
    let display_name = display_name.trim();
    let changed = db
        .execute(
            "INSERT INTO mail_account_profiles(scope,account,display_name)
             SELECT ?1,?2,?3 WHERE EXISTS(SELECT 1 FROM accounts WHERE scope=?1 AND id=?2)
             ON CONFLICT(scope,account) DO UPDATE SET display_name=excluded.display_name",
            params![scope, account, display_name],
        )
        .map_err(|_| "mail_storage")?;
    if changed == 0 {
        return Err("mail_account_not_found".into());
    }
    Ok(json!({ "displayName": display_name }))
}

pub(super) fn set_default(
    db: &mut Connection,
    scope: &str,
    account: &str,
) -> Result<Value, String> {
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| "mail_storage")?;
    require_account(&tx, scope, account)?;
    tx.execute(
        "UPDATE mail_account_profiles SET is_default=0 WHERE scope=? AND account<>? AND is_default=1",
        params![scope, account],
    )
    .map_err(|_| "mail_storage")?;
    tx.execute(
        "INSERT INTO mail_account_profiles(scope,account,is_default) VALUES(?,?,1)
         ON CONFLICT(scope,account) DO UPDATE SET is_default=1",
        params![scope, account],
    )
    .map_err(|_| "mail_storage")?;
    tx.commit().map_err(|_| "mail_storage")?;
    Ok(Value::Null)
}

pub(super) fn remove(
    db: &mut Connection,
    scope: &str,
    account: &str,
    confirm_drafts: bool,
) -> Result<Value, String> {
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| "mail_storage")?;
    let draft_count =
        super::directory_preferences::unsent_draft_count(&tx, scope, account)
            .map_err(|_| "mail_storage")?
            .ok_or("mail_account_not_found")?;
    if draft_count > 0 && !confirm_drafts {
        return Err("mail_account_has_drafts".into());
    }
    for sql in [
        "DELETE FROM draft_attachments WHERE scope=? AND account=?",
        "DELETE FROM gmail_reply WHERE workspace=? AND account=?",
        "DELETE FROM drafts WHERE scope=? AND account=?",
        "DELETE FROM mail_directory_preferences WHERE scope=? AND account=?",
        "DELETE FROM mail_account_profiles WHERE scope=? AND account=?",
    ] {
        tx.execute(sql, params![scope, account])
            .map_err(|_| "mail_storage")?;
    }
    // Provider caches are initialized lazily. Gmail calls its workspace column `workspace`.
    for (table, workspace) in [
        ("gmail_cache", "workspace"),
        ("alibaba_inbox", "scope"),
        ("alibaba_epoch", "scope"),
        ("alibaba_folders", "scope"),
        ("alibaba_outbox", "scope"),
    ] {
        if table_exists(&tx, table)? {
            tx.execute(
                &format!("DELETE FROM {table} WHERE {workspace}=? AND account=?"),
                params![scope, account],
            )
            .map_err(|_| "mail_storage")?;
        }
    }
    // Requests that already opened the account must not refill its cache.
    // Leave a negative generation for this retired ID, even if a late
    // provider command increments the generation after removal.
    for (table, workspace) in [
        ("gmail_cache_generation", "workspace"),
        ("alibaba_cache_generation", "scope"),
    ] {
        if table_exists(&tx, table)? {
            tx.execute(
                &format!("INSERT INTO {table}({workspace},account,generation) VALUES(?,?,?)
                          ON CONFLICT({workspace},account) DO UPDATE SET generation=excluded.generation"),
                params![scope, account, i64::MIN],
            )
            .map_err(|_| "mail_storage")?;
        }
    }
    tx.execute(
        "DELETE FROM accounts WHERE scope=? AND id=?",
        params![scope, account],
    )
    .map_err(|_| "mail_storage")?;
    tx.commit().map_err(|_| "mail_storage")?;
    Ok(Value::Null)
}
