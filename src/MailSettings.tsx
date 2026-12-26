import { useState } from "react";
import { t } from "@zicode/studio-sdk";
import { folderRefreshIntervals, type useFolderRefreshPreference } from "./mailbox-refresh";
import { defaults, pageSizes, type Preferences, samePreferences, useMailPreferences } from "./mail-preferences";

export { useMailPreferences };

export function MailSettings({ preferences, folderRefresh }: {
  preferences: ReturnType<typeof useMailPreferences>;
  folderRefresh?: ReturnType<typeof useFolderRefreshPreference>;
}) {
  const [draft, setDraft] = useState<{ base: Preferences; value: Preferences | null; feedback: string }>();
  const current = draft?.base === preferences.value ? draft : undefined;
  const value = preferences.submitted ?? current?.value ?? preferences.value;
  const dirty = value !== null && !samePreferences(value, preferences.value);
  const saving = preferences.phase === "saving";
  const reloading = preferences.phase === "reloading";
  const recovering = Boolean(preferences.submitted) && !saving;
  const canSave = dirty && !saving && !reloading;
  const canRestore = value !== null && !samePreferences(defaults, value) && !preferences.submitted;

  function status() {
    if (preferences.phase === "loading" || reloading) return "Loading mail settings…";
    if (saving) return "Saving mail settings…";
    if (recovering) return "";
    if (current?.feedback) return current.feedback;
    if (dirty) return "Unsaved mail settings.";
    if (preferences.phase === "merged") return "Mail settings saved. Changes from another window were kept.";
    if (preferences.phase === "saved") return "Mail settings saved.";
    if (preferences.phase === "reloaded") return "Saved mail settings reloaded.";
    return "";
  }

  function edit(next: Preferences | null, feedback = "") {
    if (preferences.value) setDraft({ base: preferences.value, value: next, feedback });
  }

  const message = status();
  return (
    <>
      {preferences.phase === "load-error" && <>
        <p role="alert">{t("Could not load mail settings. Message snippets are hidden. You can still download individual messages.")}</p>
        <button className="ui-button ui-button--secondary" type="button" onClick={preferences.retry}>{t("Retry")}</button>
      </>}
      {value !== null && (
        <form className="mail-settings-form" onSubmit={event => {
          event.preventDefault();
          if (canSave) {
            setDraft(undefined);
            void preferences.save(value);
          }
        }}>
          <fieldset disabled={Boolean(preferences.submitted)}>
            <legend>{t("Reading and privacy")}</legend>
            <label>
              <input type="checkbox" checked={value.autoDownloadMessageBody}
                onChange={event => edit({ ...value, autoDownloadMessageBody: event.target.checked })} />
              {t("Automatically download the message body")}
            </label>
            <label>
              <input type="checkbox" checked={value.showMessageSnippet}
                onChange={event => edit({ ...value, showMessageSnippet: event.target.checked })} />
              {t("Show message snippets in the list")}
            </label>
            <p>{t("Automatic downloads and snippets are on by default for all accounts in this profile.")}</p>
            <p>{t("Remote images are blocked by default. HTML messages are displayed in a safe reader.")}</p>
            <label>
              <input type="checkbox" checked={value.autoMarkRead}
                onChange={event => edit({ ...value, autoMarkRead: event.target.checked })} />
              {t("Mark messages as read after 2 seconds of viewing")}
            </label>
            <p>{t("Off by default for all accounts. Updates the server only while online and viewing the message body in the active window.")}</p>
          </fieldset>
          <fieldset disabled={Boolean(preferences.submitted)}>
            <legend>{t("Sync and offline")}</legend>
            <label>
              {t("Messages to load per page")}
              <select className="ui-select" value={value.pageSize} onChange={event => {
                const pageSize = pageSizes.find(size => String(size) === event.target.value);
                if (pageSize !== undefined) edit({ ...value, pageSize });
              }}>
                {pageSizes.map(size => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <p>{t("Default: 20 messages per page. Changes apply the next time you load messages.")}</p>
            <p>{t("Downloaded messages are saved offline separately for each account. Confirm cache clearing in that account’s connection settings or in account management.")}</p>
          </fieldset>
          {recovering && !reloading && <p role="alert">
            {t(preferences.phase === "reload-error" ? "Could not reload mail settings." : "Could not confirm the saved setting.")}{" "}
            {t("Snippets are hidden. Automatic downloads and marking as read are paused. Save again or reload your saved settings.")}
          </p>}
          <div className="ui-toolbar">
            <button className="ui-button ui-button--primary" type="submit" aria-disabled={!canSave}>{t("Save mail settings")}</button>
            <button className="ui-button ui-button--secondary" type="button" aria-disabled={!canSave}
              onClick={() => {
                if (!canSave) return;
                if (recovering) void preferences.reload();
                else edit(null, "Unsaved changes discarded.");
              }}>{t(recovering ? "Reload saved settings" : "Cancel changes")}</button>
            {!recovering && <button className="ui-button ui-button--ghost" type="button" aria-disabled={!canRestore}
              onClick={() => {
                if (canRestore) edit(defaults, samePreferences(defaults, preferences.value)
                  ? "Defaults restored." : "Defaults restored. Save to apply them.");
              }}>{t("Restore defaults")}</button>}
          </div>
        </form>
      )}
      {folderRefresh && <label>{t("Refresh the open mail folder")}
        <select className="ui-select" value={folderRefresh.value} disabled={folderRefresh.loading || folderRefresh.saving} onChange={event => {
          const interval = folderRefreshIntervals.find(value => String(value) === event.target.value);
          if (interval !== undefined) void folderRefresh.change(interval);
        }}>
          {folderRefreshIntervals.map(interval => <option key={interval} value={interval}>
            {interval ? t("Every {minutes} min").replace("{minutes}", String(interval)) : t("No periodic refresh")}
          </option>)}
        </select>
      </label>}
      {folderRefresh?.error && <p role="alert">{t("Could not load or save the mail refresh interval.")}</p>}
      <p role="status">{message && t(message)}</p>
    </>
  );
}
