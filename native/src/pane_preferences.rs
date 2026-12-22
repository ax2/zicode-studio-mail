use super::preferences::transaction;
use rusqlite::{Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Layout {
    Columns,
    Rows,
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Patch {
    directory: Option<u16>,
    columns: Option<u8>,
    rows: Option<u8>,
    layout: Option<Layout>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Sizes {
    directory: u16,
    columns: u8,
    rows: u8,
    layout: Layout,
}

impl Default for Sizes {
    fn default() -> Self {
        Self {
            directory: 272,
            columns: 39,
            rows: 44,
            layout: Layout::Columns,
        }
    }
}

impl Sizes {
    fn update(self, patch: Patch) -> Result<Self, String> {
        let next = Self {
            directory: patch.directory.unwrap_or(self.directory),
            columns: patch.columns.unwrap_or(self.columns),
            rows: patch.rows.unwrap_or(self.rows),
            layout: patch.layout.unwrap_or(self.layout),
        };
        if !(180..=384).contains(&next.directory)
            || !(30..=63).contains(&next.columns)
            || !(28..=68).contains(&next.rows)
        {
            return Err("mail_invalid".into());
        }
        Ok(next)
    }
}

fn load(tx: &Transaction<'_>) -> Result<Option<Sizes>, String> {
    let stored: Option<String> = tx
        .query_row(
            "SELECT pane_preferences FROM mail_preferences WHERE singleton = 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| "mail_storage")?
        .flatten();
    stored
        .map(|text| {
            let sizes: Sizes = serde_json::from_str(&text).map_err(|_| "mail_storage")?;
            sizes
                .update(Patch::default())
                .map_err(|_| "mail_storage".into())
        })
        .transpose()
}

fn save(tx: &Transaction<'_>, sizes: &Sizes) -> Result<(), String> {
    let text = serde_json::to_string(sizes).map_err(|_| "mail_storage")?;
    tx.execute(
        "INSERT INTO mail_preferences(singleton, auto_download_message_body, page_size, show_message_snippet, pane_preferences)
         VALUES(1, 1, 20, 1, ?1) ON CONFLICT(singleton) DO UPDATE SET pane_preferences = excluded.pane_preferences",
        [text],
    ).map_err(|_| "mail_storage")?;
    Ok(())
}

pub(super) fn read(db: &mut Connection, legacy: Option<Patch>) -> Result<Value, String> {
    let tx = transaction(db).map_err(|_| "mail_storage")?;
    let sizes = match (load(&tx)?, legacy) {
        (Some(stored), _) => stored,
        (None, Some(legacy)) => {
            let imported = Sizes::default().update(legacy)?;
            save(&tx, &imported)?;
            imported
        }
        (None, None) => Sizes::default(),
    };
    tx.commit().map_err(|_| "mail_storage")?;
    serde_json::to_value(sizes).map_err(|_| "mail_storage".into())
}

pub(super) fn write(db: &mut Connection, patch: Patch) -> Result<Value, String> {
    let tx = transaction(db).map_err(|_| "mail_storage")?;
    let updated = load(&tx)?.unwrap_or_default().update(patch)?;
    save(&tx, &updated)?;
    tx.commit().map_err(|_| "mail_storage")?;
    serde_json::to_value(updated).map_err(|_| "mail_storage".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn restores_from_a_new_sqlite_connection_and_preserves_other_mail_preferences() {
        let fixture = tempfile::tempdir().unwrap();
        let path = fixture.path().join("mail.sqlite3");
        let mut db = Connection::open(&path).unwrap();
        db.execute_batch(
            "CREATE TABLE mail_preferences (
              singleton INTEGER PRIMARY KEY, auto_download_message_body INTEGER NOT NULL,
              page_size INTEGER NOT NULL, show_message_snippet INTEGER NOT NULL, folder_refresh_minutes INTEGER
             );
             INSERT INTO mail_preferences VALUES (1, 0, 30, 0, 15);",
        ).unwrap();
        let legacy = serde_json::from_value(json!({ "columns": 45, "layout": "rows" })).unwrap();
        let expected = json!({ "directory": 320, "columns": 45, "rows": 48, "layout": "rows" });
        read(&mut db, Some(legacy)).unwrap();
        write(
            &mut db,
            serde_json::from_value(json!({ "directory": 320 })).unwrap(),
        )
        .unwrap();
        assert_eq!(
            write(
                &mut db,
                serde_json::from_value(json!({ "rows": 48 })).unwrap()
            )
            .unwrap(),
            expected
        );
        assert_eq!(
            write(
                &mut db,
                serde_json::from_value(json!({ "rows": 80 })).unwrap()
            )
            .unwrap_err(),
            "mail_invalid"
        );
        drop(db);

        let mut db = Connection::open(&path).unwrap();
        assert_eq!(read(&mut db, None).unwrap(), expected);
        let stale =
            serde_json::from_value(json!({ "directory": 180, "layout": "columns" })).unwrap();
        assert_eq!(read(&mut db, Some(stale)).unwrap(), expected);
        assert_eq!(
            super::super::preferences::read_folder_refresh(&mut db, None).unwrap(),
            json!({ "minutes": 15 })
        );
        assert_eq!(
            super::super::preferences::read(&mut db).unwrap(),
            json!({
                "autoDownloadMessageBody": false, "pageSize": 30, "showMessageSnippet": false, "autoMarkRead": false
            })
        );
    }
}
