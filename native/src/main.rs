//! Local-only debug host. No credential store, network client, or Studio profile.
mod accounts;
mod demo_draft_attachment;
mod demo_read;
mod demo_search_views;
mod demo_stars;
pub mod directory_preferences;
mod drafts;
mod pane_preferences;
mod preferences;
mod signatures;

use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    io::{self, BufRead},
    path::Path,
};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SampleFile {
    name: String,
    text: String,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    Accounts,
    SampleDraftAttachment {
        account: String,
        id: String,
        revision: i64,
        action: String,
    },
    SampleForward {
        account: String,
        subject: String,
        body: String,
        files: Vec<SampleFile>,
    },
    SampleRead {
        account: String,
        action: demo_read::Action,
    },
    SearchViews {
        account: String,
        action: demo_search_views::Action,
    },
    Stars {
        account: String,
        action: demo_stars::Action,
    },
    UpdateAccount {
        account: String,
        #[serde(rename = "displayName")]
        display_name: String,
    },
    SetDefaultAccount {
        account: String,
    },
    RemoveAccount {
        account: String,
        #[serde(rename = "confirmDrafts")]
        confirm_drafts: bool,
    },
    WriteSignatures {
        account: String,
        revision: i64,
        #[serde(rename = "newMessage")]
        new_message: String,
        reply: String,
    },
    ReadPreferences,
    ReadFolderRefresh {
        #[serde(rename = "legacyMinutes")]
        legacy_minutes: Option<u8>,
    },
    WriteFolderRefresh {
        minutes: u8,
    },
    ReadPanePreferences {
        legacy: Option<pane_preferences::Patch>,
    },
    WritePanePreferences {
        patch: pane_preferences::Patch,
    },
    WriteDirectoryPreferences {
        account: String,
        generation: i64,
        current: Option<String>,
        collapsed: Option<Vec<String>>,
        expanded: Option<bool>,
    },
    WritePreferences {
        #[serde(rename = "autoDownloadMessageBody")]
        auto_download_message_body: Option<bool>,
        #[serde(
            rename = "pageSize",
            default,
            deserialize_with = "preferences::present_field"
        )]
        page_size: Option<Value>,
        #[serde(rename = "showMessageSnippet")]
        show_message_snippet: Option<bool>,
        #[serde(rename = "autoMarkRead")]
        auto_mark_read: Option<bool>,
    },
    Add {
        provider: String,
        address: String,
    },
    Drafts {
        account: String,
    },
    Save {
        account: String,
        id: Option<String>,
        revision: i64,
        recipient: String,
        subject: String,
        body: String,
    },
    Delete {
        account: String,
        id: String,
        revision: i64,
    },
}

fn open_mail(file: &Path) -> Result<Connection, String> {
    let db = Connection::open(file).map_err(|_| "mail_storage")?;
    db.busy_timeout(std::time::Duration::from_secs(3))
        .map_err(|_| "mail_storage")?;
    db.execute_batch("PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS accounts(scope TEXT NOT NULL,id TEXT NOT NULL,provider TEXT NOT NULL,address TEXT NOT NULL,PRIMARY KEY(scope,id),UNIQUE(scope,provider,address));
      CREATE TABLE IF NOT EXISTS drafts(scope TEXT NOT NULL,account TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,recipient TEXT NOT NULL,subject TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(scope,account,id),FOREIGN KEY(scope,account) REFERENCES accounts(scope,id));").map_err(|_|"mail_storage")?;
    db.execute_batch(signatures::SCHEMA)
        .map_err(|_| "mail_storage")?;
    db.execute_batch(demo_read::SCHEMA)
        .map_err(|_| "mail_storage")?;
    db.execute_batch(demo_stars::SCHEMA)
        .map_err(|_| "mail_storage")?;
    db.execute_batch(demo_search_views::SCHEMA)
        .map_err(|_| "mail_storage")?;
    db.execute_batch(directory_preferences::SCHEMA)
        .map_err(|_| "mail_storage")?;
    db.execute_batch(include_str!("draft_attachments.sql"))
        .map_err(|_| "mail_storage")?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS gmail_reply(
        workspace TEXT NOT NULL, account TEXT NOT NULL, draft TEXT NOT NULL, metadata TEXT NOT NULL,
        PRIMARY KEY(workspace,account,draft),
        FOREIGN KEY(workspace,account,draft) REFERENCES drafts(scope,account,id) ON DELETE CASCADE);")
        .map_err(|_| "mail_storage")?;
    Ok(db)
}

fn operate(file: &Path, scope: &str, req: Request) -> Result<Value, String> {
    let mut db = open_mail(file)?;
    match req {
        Request::SampleDraftAttachment {
            account,
            id,
            revision,
            action,
        } => demo_draft_attachment::change(&mut db, scope, &account, &id, revision, &action),
        Request::SampleRead { account, action } => {
            demo_read::operate(&mut db, scope, &account, action)
        }
        Request::SearchViews { account, action } => {
            demo_search_views::operate(&mut db, scope, &account, action)
        }
        Request::Stars { account, action } => demo_stars::operate(&db, scope, &account, action),
        Request::ReadPreferences => preferences::read(&mut db),
        Request::ReadFolderRefresh { legacy_minutes } => {
            preferences::read_folder_refresh(&mut db, legacy_minutes)
        }
        Request::WriteFolderRefresh { minutes } => {
            preferences::store_folder_refresh(&mut db, minutes, false)
        }
        Request::ReadPanePreferences { legacy } => pane_preferences::read(&mut db, legacy),
        Request::WritePanePreferences { patch } => pane_preferences::write(&mut db, patch),
        Request::WritePreferences {
            auto_download_message_body,
            page_size,
            show_message_snippet,
            auto_mark_read,
        } => preferences::write(
            &mut db,
            auto_download_message_body,
            page_size,
            show_message_snippet,
            auto_mark_read,
        ),
        Request::WriteDirectoryPreferences {
            account,
            generation,
            current,
            collapsed,
            expanded,
        } => {
            let valid_id = |value: &str| !value.is_empty() && !value.chars().any(char::is_control);
            if generation < 0
                || (current.is_none() && collapsed.is_none() && expanded.is_none())
                || current.as_ref().is_some_and(|id| !valid_id(id))
                || collapsed
                    .as_ref()
                    .is_some_and(|ids| ids.iter().any(|id| !valid_id(id)))
            {
                return Err("mail_invalid".into());
            }
            let collapsed = collapsed.map(|ids| json!(ids).to_string());
            let tx = db.transaction().map_err(|_| "mail_storage")?;
            let saved = directory_preferences::save(
                &tx,
                scope,
                &account,
                generation,
                current.as_deref(),
                collapsed.as_deref(),
            )
            .map_err(|_| "mail_storage")?;
            if !saved {
                return Err("mail_directory_changed".into());
            }
            if let Some(expanded) = expanded {
                directory_preferences::save_expansion(&tx, scope, &account, expanded)
                    .map_err(|_| "mail_storage")?;
            }
            tx.commit().map_err(|_| "mail_storage")?;
            Ok(json!({ "saved": true }))
        }
        Request::Accounts => {
            let rows = directory_preferences::accounts(&db, scope).map_err(|_| "mail_storage")?;
            signatures::annotate(&db, scope, json!(rows))
        }
        Request::WriteSignatures {
            account,
            revision,
            new_message,
            reply,
        } => signatures::save(&db, scope, &account, revision, &new_message, &reply),
        Request::UpdateAccount {
            account,
            display_name,
        } => accounts::update(&db, scope, &account, &display_name),
        Request::SetDefaultAccount { account } => accounts::set_default(&mut db, scope, &account),
        Request::RemoveAccount {
            account,
            confirm_drafts,
        } => accounts::remove(&mut db, scope, &account, confirm_drafts),
        Request::Add { provider, address } => {
            let address = address.trim().to_ascii_lowercase();
            if !matches!(provider.as_str(), "gmail" | "alibaba")
                || address.len() > 254
                || !address
                    .split_once('@')
                    .is_some_and(|(a, b)| !a.is_empty() && !b.is_empty() && !b.contains('@'))
                || address.chars().any(|c| c.is_control() || c.is_whitespace())
            {
                return Err("mail_invalid".into());
            }
            let id = Uuid::new_v4().to_string();
            let n=db.execute("INSERT INTO accounts VALUES(?,?,?,?) ON CONFLICT(scope,provider,address) DO NOTHING",params![scope,id,provider,address]).map_err(|_|"mail_storage")?;
            if n == 0 {
                return Err("mail_duplicate".into());
            }
            Ok(json!({"id":id}))
        }
        Request::SampleForward {
            account,
            subject,
            body,
            files,
        } => {
            if files.is_empty()
                || files.len() > 2
                || files.iter().any(|file| {
                    file.name.is_empty() || file.name.len() > 255 || file.text.len() > 4096
                })
            {
                return Err("mail_invalid".into());
            }
            let tx = db.transaction().map_err(|_| "mail_storage")?;
            let mut saved = drafts::operate(
                &tx,
                scope,
                Request::Save {
                    account: account.clone(),
                    id: None,
                    revision: 0,
                    recipient: String::new(),
                    subject,
                    body,
                },
            )?;
            let draft = saved["id"].as_str().ok_or("mail_storage")?;
            let mut attachments = Vec::new();
            for file in files {
                let id = Uuid::new_v4().to_string();
                tx.execute(
                    "INSERT INTO draft_attachments VALUES (?, ?, ?, ?, ?, ?)",
                    params![scope, account, draft, id, file.name, file.text.as_bytes()],
                )
                .map_err(|_| "mail_storage")?;
                attachments.push(json!({"id": id, "name": file.name, "size": file.text.len()}));
            }
            tx.commit().map_err(|_| "mail_storage")?;
            saved["attachments"] = json!(attachments);
            Ok(saved)
        }
        Request::Drafts { .. } | Request::Save { .. } | Request::Delete { .. } => {
            drafts::operate(&db, scope, req)
        }
    }
}

fn main() -> Result<(), String> {
    let directory = std::env::var_os("STUDIO_MAIL_DEV_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| std::path::PathBuf::from(".cache/dev-mail"));
    std::fs::create_dir_all(&directory).map_err(|_| "mail_storage")?;
    let file = directory.join("fixture.sqlite3");
    let db = open_mail(&file)?;
    db.execute_batch(
        "BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS demo_state (seeded INTEGER PRIMARY KEY);
        INSERT INTO accounts SELECT 'dev', 'demo-g', 'gmail', 'writer@example.test'
            WHERE NOT EXISTS(SELECT 1 FROM demo_state);
        INSERT INTO accounts SELECT 'dev', 'demo-a', 'alibaba', 'editor@example.test'
            WHERE NOT EXISTS(SELECT 1 FROM demo_state);
        INSERT OR IGNORE INTO demo_state VALUES(1);
        COMMIT;",
    )
    .map_err(|_| "mail_storage")?;
    drop(db);
    for line in io::stdin().lock().lines() {
        let request = line.map_err(|_| "dev_io")?;
        let result = serde_json::from_str(&request)
            .map_err(|_| "mail_invalid".to_string())
            .and_then(|req| operate(&file, "dev", req));
        println!(
            "{}",
            match result {
                Ok(data) => json!({"data": data}),
                Err(error) => json!({"error": error}),
            }
        );
    }
    Ok(())
}
