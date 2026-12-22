use rusqlite::{params, Connection, OptionalExtension, Row, Transaction, TransactionBehavior};
use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};

pub(super) fn present_field<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Value>, D::Error> {
    Value::deserialize(deserializer).map(Some)
}

fn migrate(db: &Transaction<'_>) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS mail_preferences (
            singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
            auto_download_message_body INTEGER NOT NULL CHECK(auto_download_message_body IN (0, 1)),
            page_size INTEGER NOT NULL DEFAULT 20 CHECK(page_size IN (10, 20, 30)),
            show_message_snippet INTEGER NOT NULL DEFAULT 1 CHECK(show_message_snippet IN (0, 1)),
            auto_mark_read INTEGER NOT NULL DEFAULT 0 CHECK(auto_mark_read IN (0, 1)),
            folder_refresh_minutes INTEGER CHECK(folder_refresh_minutes IN (0, 1, 5, 15)),
            pane_preferences TEXT
        );",
    )?;
    let mut query = db.prepare("PRAGMA table_info(mail_preferences)")?;
    let columns = query
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(query);
    if !columns.iter().any(|column| column == "page_size") {
        db.execute_batch(
            "ALTER TABLE mail_preferences ADD COLUMN
            page_size INTEGER NOT NULL DEFAULT 20 CHECK(page_size IN (10, 20, 30));",
        )?;
    }
    if !columns
        .iter()
        .any(|column| column == "show_message_snippet")
    {
        db.execute_batch(
            "ALTER TABLE mail_preferences ADD COLUMN
            show_message_snippet INTEGER NOT NULL DEFAULT 1 CHECK(show_message_snippet IN (0, 1));",
        )?;
    }
    if !columns
        .iter()
        .any(|column| column == "folder_refresh_minutes")
    {
        db.execute_batch(
            "ALTER TABLE mail_preferences ADD COLUMN
            folder_refresh_minutes INTEGER CHECK(folder_refresh_minutes IN (0, 1, 5, 15));",
        )?;
    }
    if !columns.iter().any(|column| column == "auto_mark_read") {
        db.execute_batch(
            "ALTER TABLE mail_preferences ADD COLUMN
            auto_mark_read INTEGER NOT NULL DEFAULT 0 CHECK(auto_mark_read IN (0, 1));",
        )?;
    }
    if !columns.iter().any(|column| column == "pane_preferences") {
        db.execute_batch("ALTER TABLE mail_preferences ADD COLUMN pane_preferences TEXT;")?;
    }
    Ok(())
}

pub(super) fn transaction(db: &mut Connection) -> rusqlite::Result<Transaction<'_>> {
    // Serialize the schema check and migration across connections.
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    migrate(&tx)?;
    Ok(tx)
}

fn response(row: &Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "autoDownloadMessageBody": row.get::<_, bool>(0)?,
        "pageSize": row.get::<_, i64>(1)?,
        "showMessageSnippet": row.get::<_, bool>(2)?,
        "autoMarkRead": row.get::<_, bool>(3)?,
    }))
}

pub(super) fn read(db: &mut Connection) -> Result<Value, String> {
    let tx = transaction(db).map_err(|_| "mail_storage")?;
    let value = tx.query_row(
        "SELECT auto_download_message_body, page_size, show_message_snippet, auto_mark_read
         FROM mail_preferences WHERE singleton = 1",
        [],
        response,
    ).optional().map_err(|_| "mail_storage")?;
    tx.commit().map_err(|_| "mail_storage")?;
    Ok(value.unwrap_or_else(|| {
        json!({
            "autoDownloadMessageBody": true, "pageSize": 20, "showMessageSnippet": true, "autoMarkRead": false
        })
    }))
}

pub(super) fn write(
    db: &mut Connection,
    auto_download: Option<bool>,
    page_size: Option<Value>,
    show_snippet: Option<bool>,
    auto_mark_read: Option<bool>,
) -> Result<Value, String> {
    let page_size = page_size
        .map(|value| {
            value
                .as_i64()
                .filter(|size| matches!(size, 10 | 20 | 30))
                .ok_or("mail_invalid")
        })
        .transpose()?;
    let tx = transaction(db).map_err(|_| "mail_storage")?;
    let value = tx.query_row(
        "INSERT INTO mail_preferences(singleton, auto_download_message_body, page_size, show_message_snippet, auto_mark_read)
         VALUES(1, COALESCE(?1, 1), COALESCE(?2, 20), COALESCE(?3, 1), COALESCE(?4, 0))
         ON CONFLICT(singleton) DO UPDATE SET
            auto_download_message_body = COALESCE(?1, auto_download_message_body),
            page_size = COALESCE(?2, page_size),
            show_message_snippet = COALESCE(?3, show_message_snippet),
            auto_mark_read = COALESCE(?4, auto_mark_read)
         RETURNING auto_download_message_body, page_size, show_message_snippet, auto_mark_read",
        params![auto_download, page_size, show_snippet, auto_mark_read],
        response,
    ).map_err(|_| "mail_storage")?;
    tx.commit().map_err(|_| "mail_storage")?;
    Ok(value)
}

pub(super) fn read_folder_refresh(
    db: &mut Connection,
    legacy_minutes: Option<u8>,
) -> Result<Value, String> {
    if let Some(minutes) = legacy_minutes {
        return store_folder_refresh(db, minutes, true);
    }
    let tx = transaction(db).map_err(|_| "mail_storage")?;
    let minutes = tx
        .query_row(
            "SELECT folder_refresh_minutes FROM mail_preferences WHERE singleton = 1",
            [],
            |row| row.get::<_, Option<u8>>(0),
        )
        .optional()
        .map_err(|_| "mail_storage")?
        .flatten();
    tx.commit().map_err(|_| "mail_storage")?;
    Ok(json!({ "minutes": minutes.unwrap_or(5) }))
}

pub(super) fn store_folder_refresh(
    db: &mut Connection,
    minutes: u8,
    migrate_only: bool,
) -> Result<Value, String> {
    if !matches!(minutes, 0 | 1 | 5 | 15) {
        return Err("mail_invalid".into());
    }
    let tx = transaction(db).map_err(|_| "mail_storage")?;
    let stored: u8 = tx.query_row(
        "INSERT INTO mail_preferences(singleton, auto_download_message_body, folder_refresh_minutes)
         VALUES(1, 1, ?1)
         ON CONFLICT(singleton) DO UPDATE SET folder_refresh_minutes =
            CASE WHEN ?2 THEN COALESCE(folder_refresh_minutes, excluded.folder_refresh_minutes)
                 ELSE excluded.folder_refresh_minutes END
         RETURNING folder_refresh_minutes",
        params![minutes, migrate_only],
        |row| row.get(0),
    ).map_err(|_| "mail_storage")?;
    tx.commit().map_err(|_| "mail_storage")?;
    Ok(json!({ "minutes": stored }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_refresh_persists_and_does_not_replace_other_preferences() {
        let mut db = Connection::open_in_memory().unwrap();
        assert_eq!(
            read_folder_refresh(&mut db, None).unwrap(),
            json!({ "minutes": 5 })
        );
        let original = write(&mut db, Some(false), Some(json!(30)), Some(false), Some(true)).unwrap();
        assert_eq!(
            read_folder_refresh(&mut db, Some(0)).unwrap(),
            json!({ "minutes": 0 })
        );
        assert_eq!(
            read_folder_refresh(&mut db, None).unwrap(),
            json!({ "minutes": 0 })
        );
        assert_eq!(
            read_folder_refresh(&mut db, Some(15)).unwrap(),
            json!({ "minutes": 0 })
        );
        assert_eq!(
            store_folder_refresh(&mut db, 15, false).unwrap(),
            json!({ "minutes": 15 })
        );
        assert_eq!(
            store_folder_refresh(&mut db, 2, false).unwrap_err(),
            "mail_invalid"
        );
        assert_eq!(
            read_folder_refresh(&mut db, None).unwrap(),
            json!({ "minutes": 15 })
        );
        assert_eq!(read(&mut db).unwrap(), original);
        let updated = write(&mut db, None, Some(json!(10)), Some(true), None).unwrap();
        assert_eq!(updated["autoMarkRead"], true);
        assert_eq!(read(&mut db).unwrap(), updated);
        assert_eq!(
            read_folder_refresh(&mut db, None).unwrap(),
            json!({ "minutes": 15 })
        );
    }
}
