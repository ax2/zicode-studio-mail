import { useId, useRef, useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { DirectoryEntry } from "./MailInboxLayout";
import { directoryRevision, editableFolder, folderPath, folderSeparator, planFolderChange, type FolderChange } from "./mail-folder-change";

export function MailFolderEditor({ rows, gmail = false, sample, refreshAvailable = true, save }: {
  rows: DirectoryEntry[];
  gmail?: boolean;
  sample?: boolean;
  refreshAvailable?: boolean;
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
  const hintId = useId();
  const folders = rows.filter(row => editableFolder(row, gmail));
  const source = action === "create" ? undefined : folders.find(row => row.id === id);
  const separator = folderSeparator(rows, gmail);
  const parents = separator ? folders.filter(row => !source || (row !== source &&
    !folderPath(row, gmail).startsWith(folderPath(source, gmail) + separator))) : [];
  const naming = action === "create" || action === "rename";
  const placing = action === "create" || action === "move";
  const trimmed = name.trim();
  const change: FolderChange = action === "create" ? { kind: action, name: trimmed, parent: parent || null }
    : action === "rename" ? { kind: action, id, name: trimmed }
    : action === "move" ? { kind: action, id, parent: parent || null }
    : { kind: action, id };
  const plan = planFolderChange(rows, gmail, change);
  const blocked = typeof plan !== "function";
  const missingParent = placing && parent !== "" && !parents.some(row => row.id === parent);
  const hint = missingParent ? t("The previous parent folder is unavailable. Choose another location.")
    : plan === "duplicate" ? t("A folder with this name already exists here.")
    : plan === "unchanged" ? (naming ? t("Enter a different folder name.") : t("Choose a different parent folder."))
    : plan === "name" && trimmed ? t("Folder names cannot contain control characters or the folder separator.")
    : action === "delete" && source && blocked ? t("Only verified empty folders without subfolders can be deleted.") : "";
  const feedback = hint ? { "aria-describedby": hintId, "aria-invalid": true } : {};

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
          <select className="ui-select" value={source?.id ?? ""} {...(action === "delete" ? feedback : {})} onChange={event => { reset(); setId(event.target.value); }}>
            <option disabled value="">{t("Select a folder")}</option>
            {folders.map(row => <option key={row.id} value={row.id} translate="no">{row.name}</option>)}
          </select>
        </label>}
        {naming && <label>{t("New folder name")}
          <input className="ui-input" value={name} maxLength={128} {...(missingParent ? {} : feedback)}
            onChange={event => { setFailed(false); setName(event.target.value); }} />
        </label>}
        {placing && (separator || missingParent) && <label>{t("Parent folder")}
          <select className="ui-select" value={parent} {...(naming && !missingParent ? {} : feedback)}
            onChange={event => { setFailed(false); setParent(event.target.value); }}>
            {missingParent && <option disabled value={parent}>{t("Select a folder")}</option>}
            <option value="">{t("Top level")}</option>
            {parents.map(row => <option key={row.id} value={row.id} translate="no">{row.name}</option>)}
          </select>
        </label>}
        {hint && <small id={hintId} role="status">{hint}</small>}
        <button key={JSON.stringify([revision, action, id])} type="button" className="ui-button" disabled={blocked}
          onClick={event => void submit(event.currentTarget)}>
          {t(action === "delete" ? "Delete folder" : "Save folder")}
        </button>
        {failed && !hint && <p role="alert">{refreshAvailable
          ? t("Folder change not confirmed. Refresh and check the name and destination before retrying.")
          : t("Folder change not confirmed. Check the name and destination with your mail provider before retrying.")}</p>}
      </div>)}
  </div>;
}
