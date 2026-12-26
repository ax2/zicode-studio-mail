import { folderRefreshIntervals, type useFolderRefreshPreference } from "./mailbox-refresh";
import { useEffect, useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { Invoke } from "./index";

const pageSizes = [10, 20, 30] as const;
type Preferences = {
  autoMarkRead: boolean;
  autoDownloadMessageBody: boolean;
  pageSize: (typeof pageSizes)[number];
  showMessageSnippet: boolean;
};
const defaults: Preferences = { autoMarkRead: false, autoDownloadMessageBody: true, pageSize: 20, showMessageSnippet: true };

const preferenceKeys = Object.keys(defaults) as (keyof Preferences)[];

type Snapshot = {
  transport: Invoke;
  loadAttempt: number;
  value: Preferences | null;
  phase: "ready" | "load-error" | "saving" | "saved" | "merged" | "save-error";
};

function preferenceValue(response: Partial<Preferences>, legacyRead = false): Preferences {
  // A legacy read may omit newer fields. Explicit null or invalid values are never defaults.
  const fallback = legacyRead ? defaults : undefined;
  const { autoDownloadMessageBody, autoMarkRead = fallback?.autoMarkRead,
    pageSize = fallback?.pageSize, showMessageSnippet = fallback?.showMessageSnippet } = response ?? {};
  if (typeof autoMarkRead !== "boolean" || typeof autoDownloadMessageBody !== "boolean" ||
      typeof showMessageSnippet !== "boolean" || pageSize === undefined || !pageSizes.includes(pageSize)) {
    throw Error("mail_invalid");
  }
  return { autoMarkRead, autoDownloadMessageBody, pageSize, showMessageSnippet };
}

function samePreferences(a: Preferences, b: Preferences | null) {
  return b !== null && preferenceKeys.every(key => a[key] === b[key]);
}

export function useMailPreferences(transport?: Invoke) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    if (!transport) return;
    let current = true;
    const read = async () => {
      try {
        const value = preferenceValue(await transport({ kind: "readPreferences" }), true);
        if (current) setSnapshot({ transport, loadAttempt, value, phase: "ready" });
      } catch {
        if (current) setSnapshot({ transport, loadAttempt, value: null, phase: "load-error" });
      }
    };
    void read();
    return () => { current = false; };
  }, [transport, loadAttempt]);

  const state = snapshot?.transport === transport && snapshot?.loadAttempt === loadAttempt ? snapshot : null;
  async function save(value: Preferences): Promise<boolean> {
    if (!transport || !state || state.value === null || state.phase === "saving") return false;
    // The host merges omitted fields with the latest values in the profile.
    const changed = preferenceKeys.filter(key => value[key] !== state.value?.[key]);
    if (!changed.length) return true;
    const patch = Object.fromEntries(changed.map(key => [key, value[key]]));
    const pending: Snapshot = { ...state, phase: "saving" };
    setSnapshot(pending);
    try {
      const stored = preferenceValue(await transport({ kind: "writePreferences", ...patch }));
      if (changed.some(key => stored[key] !== value[key])) throw Error("mail_invalid");
      const phase = samePreferences(stored, value) ? "saved" : "merged";
      setSnapshot(previous => previous === pending ? { ...pending, value: stored, phase } : previous);
      return true;
    } catch {
      setSnapshot(previous => previous === pending ? { ...pending, phase: "save-error" } : previous);
      return false;
    }
  }

  return {
    value: state?.value ?? null,
    autoMarkRead: state?.value?.autoMarkRead === true && state.phase !== "saving" && state.phase !== "save-error",
    phase: state?.phase ?? "loading",
    initializing: Boolean(transport && snapshot?.transport !== transport),
    inbox: {
      autoDownloadMessageBody: !transport || state?.value?.autoDownloadMessageBody === true,
      pageSize: state?.value?.pageSize ?? defaults.pageSize,
      showMessageSnippet: !transport || state?.value?.showMessageSnippet === true,
    },
    retry: () => {
      if (!transport || state?.phase !== "load-error") return;
      setLoadAttempt(attempt => attempt + 1);
    },
    save,
  };
}

export function MailSettings({ preferences, folderRefresh }: {
  preferences: ReturnType<typeof useMailPreferences>;
  folderRefresh?: ReturnType<typeof useFolderRefreshPreference>;
}) {
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [feedback, setFeedback] = useState("");
  const value = preferences.value && (draft ?? preferences.value);
  const dirty = value !== null && !samePreferences(value, preferences.value);
  const saving = preferences.phase === "saving";
  const canSave = dirty && !saving;
  const canRestore = value !== null && !samePreferences(defaults, value) && !saving;
  const status = preferences.phase === "loading" ? "Loading mail settings…" :
    saving ? "Saving mail settings…" : feedback ||
      (dirty ? "Unsaved mail settings." :
        preferences.phase === "merged" ? "Mail settings saved. Changes from another window were kept." :
          preferences.phase === "saved" ? "Mail settings saved." : "");

  function edit(next: Preferences | null, message = "") {
    setDraft(next);
    setFeedback(message);
  }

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
            setFeedback("");
            void preferences.save(value).then(saved => { if (saved) setDraft(null); });
          }
        }}>
          <fieldset disabled={saving}>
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
          <fieldset disabled={saving}>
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
          <div className="ui-toolbar">
            <button className="ui-button ui-button--primary" type="submit" aria-disabled={!canSave}>{t("Save mail settings")}</button>
            <button className="ui-button ui-button--secondary" type="button" aria-disabled={!canSave}
              onClick={() => { if (canSave) edit(null, "Unsaved changes discarded."); }}>{t("Cancel changes")}</button>
            <button className="ui-button ui-button--ghost" type="button" aria-disabled={!canRestore}
              onClick={() => {
                if (canRestore) edit(defaults, samePreferences(defaults, preferences.value)
                  ? "Defaults restored." : "Defaults restored. Save to apply them.");
              }}>{t("Restore defaults")}</button>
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
      <p role="status">{status && t(status)}</p>
      {preferences.phase === "save-error" && dirty && <p role="alert">{t("Could not confirm the saved setting. Retry or reopen Mail to check.")}</p>}
    </>
  );
}
