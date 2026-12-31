import { useRef, useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { DirectoryEntry } from "./MailInboxLayout";
import type { Invoke } from "./index";

export type FolderChange =
  | { kind: "create"; name: string; parent: string | null }
  | { kind: "rename"; id: string; name: string }
  | { kind: "move"; id: string; parent: string | null }
  | { kind: "delete"; id: string };

export function directoryRevision(rows: DirectoryEntry[]) {
  const inbox = rows.find(row => row.id === "INBOX");
  return inbox?.folderVersion === 1 && typeof inbox.revision === "string" ? inbox.revision : "";
}

export async function changeFolder<T extends DirectoryEntry>(invoke: Invoke, accountId: string,
  revision: string, change: FolderChange) {
  const reply = await invoke<{ accountId: string; previous: string; directories: T[] }>({
    kind: "changeFolderV1", accountId, revision, change,
  });
  const rows = reply?.directories;
  if (reply?.accountId !== accountId || reply.previous !== revision || !Array.isArray(rows) ||
      rows.some(row => !row?.id || typeof row.name !== "string") || new Set(rows.map(row => row.id)).size !== rows.length ||
      !directoryRevision(rows) || directoryRevision(rows) === revision ||
      (change.kind === "delete" && rows.some(row => row.id === change.id))) throw Error("mail_directory_changed");
  return rows;
}

export function MailFolderEditor({ rows, gmail, sample, save }: {
  rows: DirectoryEntry[];
  gmail?: boolean;
  sample?: boolean;
  save: (revision: string, change: FolderChange) => Promise<boolean>;
}) {
  const revision = directoryRevision(rows);
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<FolderChange["kind"]>("create");
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const folders = rows.filter(row => row.id !== "INBOX" && row.editable === true &&
    !row.specialUse && (!gmail || row.type === "user"));
  const source = action === "create" ? undefined : folders.find(row => row.id === id);
  const separator = gmail ? "/" : rows.find(row => row.id === "INBOX")?.delimiter;
  const path = (row: DirectoryEntry) => gmail ? row.name : row.id;
  const descendant = (row: DirectoryEntry) => Boolean(source && separator && path(row).startsWith(path(source) + separator));
  const parents = folders.filter(row => row !== source && !descendant(row));
  const naming = action === "create" || action === "rename";
  const placing = action === "create" || action === "move";
  const trimmed = name.trim();
  const invalidName = !trimmed || Boolean(separator && trimmed.includes(separator)) || /[\x00-\x1f\x7f]/.test(trimmed);
  const blocked = (action !== "create" && !source) || (naming && invalidName) ||
    (placing && parent !== "" && !parents.some(row => row.id === parent)) ||
    (action === "delete" && (source?.empty !== true || rows.some(descendant)));

  function reset() {
    setId("");
    setName("");
    setParent("");
    setFailed(false);
  }
  async function submit(trigger: HTMLButtonElement) {
    if (!revision || blocked || pending.current) return;
    pending.current = true;
    try {
      if (action === "delete" && (!source ||
        await window.confirm(t("Delete empty folder “{name}”?").replace("{name}", () => source.name)) !== true)) return;
      if (!trigger.isConnected || trigger.matches(":disabled") || trigger.closest("[hidden], .plugin-surface-hidden")) return;
      const change: FolderChange = action === "create" ? { kind: action, name: trimmed, parent: parent || null }
        : action === "rename" ? { kind: action, id, name: trimmed }
        : action === "move" ? { kind: action, id, parent: parent || null }
        : { kind: action, id };
      if (await save(revision, change)) reset();
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
    }
  }

  return <div className="mail-folder-editor" data-keep-function-area-open>
    <button type="button" className="ui-button" aria-expanded={open}
      onClick={() => setOpen(!open)}>{t("Manage folders")}</button>
    {open && (!revision ? <p role="status">{t("This host cannot edit folders. Use your mail provider’s settings.")}</p> :
      <div className="mail-folder-fields">
        {sample && <small>{t("Sample folders reset on reload.")}</small>}
        <label>{t("Folder action")}
          <select className="ui-select" value={action} onChange={event => {
            setAction(event.target.value as FolderChange["kind"]);
            reset();
          }}>
            <option value="create">{t("Create folder")}</option>
            <option value="rename">{t("Rename folder")}</option>
            <option value="move" disabled={!separator}>{t("Move folder")}</option>
            <option value="delete">{t("Delete folder")}</option>
          </select>
        </label>
        {action !== "create" && <label>{t("Folder to edit")}
          <select className="ui-select" value={source?.id ?? ""} onChange={event => { reset(); setId(event.target.value); }}>
            <option disabled value="">{t("Select a folder")}</option>
            {folders.map(row => <option key={row.id} value={row.id} translate="no">{row.name}</option>)}
          </select>
        </label>}
        {naming && <label>{t("New folder name")}
          <input className="ui-input" value={name} maxLength={128} onChange={event => setName(event.target.value)} />
        </label>}
        {placing && separator && <label>{t("Parent folder")}
          <select className="ui-select" value={parent} onChange={event => setParent(event.target.value)}>
            <option value="">{t("Top level")}</option>
            {parents.map(row => <option key={row.id} value={row.id} translate="no">{row.name}</option>)}
          </select>
        </label>}
        {action === "delete" && source && blocked && <small>{t("Only verified empty folders without subfolders can be deleted.")}</small>}
        <button key={JSON.stringify([revision, action, id])} type="button" className="ui-button" disabled={blocked}
          onClick={event => void submit(event.currentTarget)}>
          {t(action === "delete" ? "Delete folder" : "Save folder")}
        </button>
        {failed && <p role="alert">{t("Folder change not confirmed. Refresh and check the name and destination before retrying.")}</p>}
      </div>)}
  </div>;
}
