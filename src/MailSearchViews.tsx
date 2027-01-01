import { useId, useLayoutEffect, useRef, useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { Invoke } from "./index";
import { requestViews, type ViewAction, type ViewList } from "./mail-view-changes";
import type { Save } from "./mail-view-save";

export const emptyFilters = { sender: "", start: "", end: "" };
export type SearchFilters = typeof emptyFilters & { folder: string };
type Mode = "save" | "rename" | "delete";
const viewErrors = {
  changed: "This view changed in another window. Review its current name and filters before trying again.",
  missing: "This view no longer exists. The list has been refreshed.",
  duplicate: "A view with that name already exists.",
  absent: "The view was not found. Save again to retry.",
  unconfirmed: "Could not confirm the save. Check this view before saving again.",
  failed: "Could not update saved searches. Reopen the panel to retry.",
};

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
    <strong id={heading}>{t("Saved mail filters")}</strong>
    <dl>
      <dt>{t(gmail ? "Gmail label" : "IMAP folder")}</dt>
      <dd translate="no"><bdi>{location}</bdi></dd>
      {sender && <><dt>{t("Filter by sender")}</dt><dd translate="no"><bdi>{sender}</bdi></dd></>}
      {start && <><dt>{t("From date")}</dt><dd>{start}</dd></>}
      {end && <><dt>{t("Through date")}</dt><dd>{end}</dd></>}
    </dl>
  </section>;
}

// Only move focus when the user reopens invalid dates, never as they type.
function focusInvalidDateOnOpen(input: HTMLInputElement | null) {
  if (input?.getAttribute("aria-invalid") === "true") input.focus();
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
  const [saved, setSaved] = useState<ViewList>({ views: [] });
  const { views } = saved;
  const pending = useRef<{ account: string; invoke: Invoke } | null>(null);
  const [selected, setSelected] = useState("");
  const [mode, setMode] = useState<Mode>();
  const [busy, setBusy] = useState(false);
  const [recovered, setRecovered] = useState(false);
  // Retry the submitted filters even if the user has changed the live search.
  const [failure, setError] = useState<Exclude<keyof typeof viewErrors, "unconfirmed"> | Save>();
  const error = typeof failure === "object" ? "unconfirmed" : failure;
  const errorId = useId();
  const selector = useRef<HTMLSelectElement>(null);
  const [name, setName] = useState("");
  const toggle = useRef<HTMLButtonElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLElement>(null);
  const showResult = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    // Drop the previous account's editor and recovery state before accepting another request.
    showResult.current = null;
    setMode(undefined);
    setName("");
    setError(undefined);
    setRecovered(false);
    setSelected("");
    setSaved({ views: [] });
    setOpen(false);
    setBusy(false);
    return () => {
      if (pending.current?.account === account && pending.current.invoke === invoke) pending.current = null;
    };
  }, [account, invoke]);
  useLayoutEffect(() => {
    if (busy) return;
    const reveal = showResult.current;
    showResult.current = null;
    if (reveal === false) return;
    const target = mode === "save" || mode === "rename" ? nameField.current :
      error === "changed" || error === "missing" ? selector.current ?? toggle.current :
      reveal && !mode ? toggle.current : null;
    if (target && target.ownerDocument.activeElement === target.ownerDocument.body) target.focus();
    if (reveal && (error || recovered)) feedback.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [mode, busy, error, recovered]);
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
  const retry = mode === "save" && typeof failure === "object" ? failure : undefined;
  const canSubmit = mode === "delete" || Boolean(name.trim() && (mode === "rename" || retry || (!invalid && (active || folder))));

  async function request(kind: Mode | "list") {
    if (pending.current) return;
    const key = { account, invoke };
    pending.current = key;
    const origin = confirmation.current;
    const pane = origin?.closest(".mail-list-mode, .mail-inbox-messages");
    const offset = pane?.scrollTop;
    const isCurrent = () => pending.current === key;
    const action: ViewAction = kind === "list" ? { kind } : kind === "save"
      ? retry ?? { kind, name: name.trim(), filters: { sender: sender.trim(), start, end, folder } }
      : kind === "rename" ? { kind, name: name.trim(), id: selected } : { kind, id: selected };
    setBusy(true);
    if (!retry) setError(undefined);
    setRecovered(false);
    try {
      const response = await requestViews(invoke, account, saved, action, isCurrent, Boolean(retry));
      if (!isCurrent() || !response) return;
      if ("problem" in response) {
        setError(response.problem === "unconfirmed" ? response.submitted : response.problem);
        return;
      }
      setError(undefined);
      setRecovered("recovered" in response && response.recovered);
      const { result, conflict } = response;
      setSaved(result);
      if (conflict) {
        const latest = result.views.find(item => item.id === selected);
        setSelected(latest?.id ?? "");
        setMode(latest && kind === "rename" ? "rename" : undefined);
        setError(latest ? "changed" : "missing");
        return;
      }
      setSelected(result.selected ?? "");
      setMode(undefined);
    } catch (cause) {
      if (!isCurrent()) return;
      setError(String(cause).includes("mail_view_duplicate") ? "duplicate" : "failed");
    } finally {
      if (isCurrent()) {
        // A disabled control can lose focus. Respect a later edit, scroll or panel change.
        if (origin) {
          const doc = origin.ownerDocument;
          showResult.current = origin === confirmation.current && !origin.closest("[hidden]") &&
            pane?.scrollTop === offset && (doc.activeElement === doc.body || origin.contains(doc.activeElement));
        }
        pending.current = null;
        setBusy(false);
      }
    }
  }

  function edit(mode?: Mode) {
    setRecovered(false);
    setName(mode === "rename" ? view?.name ?? "" : "");
    setError(undefined);
    setMode(mode);
  }

  function openFilters() {
    if (!busy && !(mode === "save" && error)) {
      edit();
      setSaved({ views: [] });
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
    {open && recovered && <small ref={feedback} role="status">{t("A view with the same name and filters is saved on this device.")}</small>}
    {open && <div className="mail-view-editor">
      <div className="mail-search-filters">
        <label>{t("Filter by sender")}<input className="ui-input" maxLength={128} value={sender}
          onChange={event => onEdit({ sender: event.target.value, start, end })} /></label>
        <label>{t("From date")}<input className="ui-input" type="date" value={start}
          onChange={event => onEdit({ sender, start: event.target.value, end })} /></label>
        <label>{t("Through date")}<input className="ui-input" type="date" value={end} ref={focusInvalidDateOnOpen}
          aria-invalid={invalid || undefined} aria-describedby={invalid ? dateErrorId : undefined}
          onChange={event => onEdit({ sender, start, end: event.target.value })} /></label>
      </div>
      {dateError}
      <small>{t("Only sender, folder and dates are saved on this device. Keywords are excluded.")}</small>
      <div className="mail-view-actions">
        <button className="ui-button ui-button--sm" type="button" disabled={busy || Boolean(mode) || invalid || !(active || folder)}
          onClick={() => edit("save")}>{t("Save as view")}</button>
        {views.length > 0 && <>
          <select ref={selector} aria-label={t("Saved searches")} className="ui-select" value={selected} disabled={busy || Boolean(mode)}
            aria-describedby={error && !mode ? errorId : undefined}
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
      {mode && <div ref={confirmation} className="mail-view-actions mail-view-confirm">
        {mode === "delete" ? <small id={deletePrompt}>
          <strong><bdi translate="no">{view?.name}</bdi></strong> · {t("Delete only the view? Messages will be kept.")}
        </small> :
          <label>{t("View name")}<input className="ui-input" ref={nameField} value={name} maxLength={64} disabled={busy}
            aria-describedby={error ? errorId : undefined} onChange={event => {
              if (mode === "save" && event.target.value.trim() !== name.trim()) setError(undefined);
              setName(event.target.value);
            }}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (canSubmit) void request(mode);
              }
            }} /></label>}
        <button type="button" className="ui-button ui-button--sm ui-button--primary"
          aria-describedby={mode === "delete" ? deletePrompt : undefined}
          disabled={busy || !canSubmit}
          onClick={() => void request(mode)}>{t(mode === "delete" ? "Confirm deletion" : retry ? "Check saved view" : "Save")}</button>
        <button type="button" className="ui-button ui-button--sm" disabled={busy} onClick={() => { edit(); toggle.current?.focus(); }}>{t("Cancel")}</button>
      </div>}
      {busy && <small role="status">{t("Loading…")}</small>}
      {error && <small ref={feedback} role="alert" id={errorId}>
        {error === "changed" && view && <><strong><bdi translate="no">{view.name}</bdi></strong> · </>}
        {t(viewErrors[error])}
      </small>}
    </div>}
  </div>;
}
