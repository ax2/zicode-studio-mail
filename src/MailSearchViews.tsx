import { useId, useLayoutEffect, useRef, useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { Invoke } from "./index";

export const emptyFilters = { sender: "", start: "", end: "" };
export type SearchFilters = typeof emptyFilters & { folder: string };
type View = { id: string; name: string; filters: SearchFilters };
type Receipt = { views: View[]; selected: string | null };
type Mode = "save" | "rename" | "delete";

function SavedFilters({ filters, folderName, gmail }: {
  filters: SearchFilters;
  folderName?: string;
  gmail: boolean;
}) {
  const heading = useId();
  const { sender, start, end, folder } = filters;
  const location = !folder ? t(gmail ? "All Gmail labels" : "All folders")
    : folder === "INBOX" ? t("Inbox") : folderName || folder;
  return <section className="mail-view-preview" aria-labelledby={heading} aria-live="polite">
    <strong id={heading}>{t("Saved filters")}</strong>
    <dl>
      <dt>{t(gmail ? "Gmail label" : "IMAP folder")}</dt>
      <dd translate="no"><bdi>{location}</bdi></dd>
      {sender && <><dt>{t("Filter by sender")}</dt><dd translate="no"><bdi>{sender}</bdi></dd></>}
      {start && <><dt>{t("From date")}</dt><dd>{start}</dd></>}
      {end && <><dt>{t("Through date")}</dt><dd>{end}</dd></>}
    </dl>
  </section>;
}

export function MailSearchViews({ account, gmail, invoke, filters, folders, onEdit, onApply, blocked }: {
  gmail: boolean;
  account: string;
  invoke: Invoke;
  filters: SearchFilters;
  folders: Array<{ id: string; name: string }>;
  onEdit: (filters: typeof emptyFilters) => void;
  onApply: (filters: SearchFilters) => void;
  blocked: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [views, setViews] = useState<View[]>([]);
  const [selected, setSelected] = useState("");
  const [mode, setMode] = useState<Mode>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const toggle = useRef<HTMLButtonElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (mode === "save" || mode === "rename") nameField.current?.focus();
  }, [mode]);
  const view = views.find(item => item.id === selected);
  const { sender, start, end, folder } = filters;
  const active = Boolean(sender.trim() || start || end);
  const invalid = Boolean(start && end && start > end);
  const dateErrorId = useId();
  const dateError = invalid && <span role="alert" id={dateErrorId}>
    {t("The end date cannot be earlier than the start date.")}
  </span>;
  const savedFolder = folders.find(item => item.id === view?.filters.folder);
  const folderMissing = Boolean(view?.filters.folder && view.filters.folder !== "INBOX" && !savedFolder);
  const deletePrompt = useId();

  async function request(kind: Mode | "list") {
    if (busy) return;
    const action = kind === "list" ? { kind } : kind === "save"
      ? { kind, name: name.trim(), filters: { sender: sender.trim(), start, end, folder } }
      : kind === "rename" ? { kind, name: name.trim(), id: selected } : { kind, id: selected };
    setBusy(true);
    setError("");
    try {
      const result = await invoke<Receipt>({ kind: "searchViews", account, action });
      setViews(result.views);
      setSelected(result.selected ?? "");
      setMode(undefined);
      if (kind !== "list") toggle.current?.focus();
    } catch (cause) {
      setError(t(String(cause).includes("mail_view_duplicate")
        ? "A view with that name already exists." : "Could not update saved searches. Reopen the panel to retry."));
    } finally {
      setBusy(false);
    }
  }

  function edit(mode?: Mode) {
    setName(mode === "rename" ? view?.name ?? "" : "");
    setError("");
    setMode(mode);
  }

  function openFilters() {
    if (!busy) {
      edit();
      setViews([]);
      setSelected("");
      void request("list");
    }
    setOpen(true);
  }

  return <div className="mail-search-views">
    <button type="button" className="ui-button ui-button--sm" ref={toggle} aria-expanded={open}
      onClick={() => open ? setOpen(false) : openFilters()}>{t("Filters and saved searches")}</button>
    {!open && active && <small translate="no">{[sender.trim(),
      start && `${t("From date")} ${start}`, end && `${t("Through date")} ${end}`].filter(Boolean).join(" · ")}</small>}
    {!open && invalid && <div className="mail-date-error">
      {dateError}
      <button type="button" className="ui-button ui-button--sm" onClick={openFilters}>{t("Edit dates")}</button>
    </div>}
    {open && <div className="mail-view-editor">
      <div className="mail-search-filters">
        <label>{t("Filter by sender")}<input className="ui-input" maxLength={128} value={sender}
          onChange={event => onEdit({ sender: event.target.value, start, end })} /></label>
        <label>{t("From date")}<input className="ui-input" type="date" value={start}
          onChange={event => onEdit({ sender, start: event.target.value, end })} /></label>
        <label>{t("Through date")}<input className="ui-input" type="date" value={end} autoFocus={invalid}
          aria-invalid={invalid || undefined} aria-describedby={invalid ? dateErrorId : undefined}
          onChange={event => onEdit({ sender, start, end: event.target.value })} /></label>
      </div>
      {dateError}
      <small>{t("Only sender, folder and dates are saved on this device. Keywords are excluded.")}</small>
      <div className="mail-view-actions">
        <button className="ui-button ui-button--sm" type="button" disabled={busy || Boolean(mode) || invalid || !(active || folder)}
          onClick={() => edit("save")}>{t("Save as view")}</button>
        {views.length > 0 && <>
          <select aria-label={t("Saved searches")} className="ui-select" value={selected} disabled={busy || Boolean(mode)}
            onChange={event => { edit(); setSelected(event.target.value); }}>
            <option value="">{t("Saved searches")}</option>
            {views.map(item => <option key={item.id} value={item.id} translate="no">{item.name}</option>)}
          </select>
          {view && mode !== "save" &&
            <SavedFilters filters={view.filters} folderName={savedFolder?.name} gmail={gmail} />}
          {view && !mode && <div className="mail-view-management">
            <button type="button" className="ui-button ui-button--sm" disabled={busy || blocked || folderMissing}
              onClick={() => { edit(); onApply(view.filters); setOpen(false); toggle.current?.focus(); }}>{t("Run saved search")}</button>
            <button type="button" className="ui-button ui-button--sm" disabled={busy}
              onClick={() => edit("rename")}>{t("Rename view")}</button>
            <button type="button" className="ui-button ui-button--sm" disabled={busy}
              onClick={() => edit("delete")}>{t("Delete view")}</button>
          </div>}
        </>}
      </div>
      {folderMissing && mode !== "save" && <small role="status">{t("This folder is not in the local directory. Refresh the directory to use this view.")}</small>}
      {mode && <div className="mail-view-actions mail-view-confirm">
        {mode === "delete" ? <small id={deletePrompt}>
          <strong><bdi translate="no">{view?.name}</bdi></strong> · {t("Delete only the view? Messages will be kept.")}
        </small> :
          <label>{t("View name")}<input className="ui-input" ref={nameField} value={name} maxLength={64} disabled={busy}
            onChange={event => setName(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (name.trim() && (mode === "rename" || (!invalid && (active || folder)))) void request(mode);
              }
            }} /></label>}
        <button type="button" className="ui-button ui-button--sm ui-button--primary"
          aria-describedby={mode === "delete" ? deletePrompt : undefined}
          disabled={busy || (mode !== "delete" && !name.trim()) || (mode === "save" && (invalid || !(active || folder)))}
          onClick={() => void request(mode)}>{t(mode === "delete" ? "Confirm deletion" : "Save")}</button>
        <button type="button" className="ui-button ui-button--sm" disabled={busy} onClick={() => { edit(); toggle.current?.focus(); }}>{t("Cancel")}</button>
      </div>}
      {busy && <small role="status">{t("Loading…")}</small>}
      {error && <small role="alert">{error}</small>}
    </div>}
  </div>;
}
