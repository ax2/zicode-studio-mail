import type { DirectoryEntry } from "./MailInboxLayout";
import type { Invoke } from "./index";

export type FolderChange =
  | { kind: "create"; name: string; parent: string | null }
  | { kind: "rename"; id: string; name: string }
  | { kind: "move"; id: string; parent: string | null }
  | { kind: "delete"; id: string };

export function directoryRevision(rows: DirectoryEntry[]) {
  const inbox = rows.find(row => row.id === "INBOX");
  return inbox?.folderVersion === 1 && typeof inbox.revision === "string" && inbox.revision.trim() ? inbox.revision : "";
}

export function validFolderName(name: string, separator: string) {
  return Boolean(name.trim()) && name.length <= 128 && (!separator || !name.includes(separator)) && !/\p{Cc}/u.test(name);
}

export function editableFolder(row: DirectoryEntry, gmail: boolean) {
  return row.id !== "INBOX" && row.editable === true && !row.specialUse && row.type !== "system" &&
    (!gmail || row.type === "user");
}

export function folderSeparator(rows: DirectoryEntry[], gmail: boolean) {
  return gmail ? "/" : rows.find(row => row.id === "INBOX")?.delimiter || "";
}

export function folderPath(row: DirectoryEntry, gmail: boolean) {
  return gmail ? row.name : row.id;
}

const key = (path: string) => path.normalize("NFC").toLowerCase();
type Plan = "invalid" | "name" | "duplicate" | "unchanged" | ((next: DirectoryEntry[]) => Map<string, string> | false);

// Use the same destination to validate the form and check what the host actually changed.
export function planFolderChange(rows: DirectoryEntry[], gmail: boolean, change: FolderChange): Plan {
  const separator = folderSeparator(rows, gmail);
  const path = (row: DirectoryEntry) => folderPath(row, gmail);
  const target = (id: string) => rows.find(row => row.id === id && editableFolder(row, gmail));
  const source = change.kind === "create" ? undefined : target(change.id);
  if (change.kind !== "create" && !source) return "invalid";
  const from = source ? path(source) : "";
  const nested = (row: DirectoryEntry) => Boolean(from && separator && path(row).startsWith(from + separator));
  const retained = (next: DirectoryEntry[]) => {
    const byId = new Map(next.map(row => [row.id, path(row)]));
    return rows.every(row => row === source || nested(row) || byId.get(row.id) === path(row));
  };
  if (change.kind === "delete") {
    if (source?.empty !== true || rows.some(nested)) return "invalid";
    return next => {
      if (!retained(next) || next.some(row => row.id === change.id || key(path(row)) === key(from) || nested(row))) return false;
      return new Map<string, string>();
    };
  }
  const cut = separator ? from.lastIndexOf(separator) : -1;
  const prefix = cut < 0 ? "" : from.slice(0, cut + separator.length);
  const name = change.kind === "move" ? from.slice(prefix.length) : change.name;
  if (!validFolderName(name, separator)) return "name";
  const parent = change.kind !== "rename" && change.parent !== null ? target(change.parent) : undefined;
  if (change.kind !== "rename" && change.parent !== null &&
    (!separator || !parent || parent === source || nested(parent))) return "invalid";
  const to = (change.kind === "rename" ? prefix : parent ? path(parent) + separator : "") + name;
  if (from === to) return "unchanged";
  const destinations = new Map<string, DirectoryEntry | undefined>([[to, source]]);
  for (const row of rows) {
    if (nested(row)) destinations.set(to + path(row).slice(from.length), row);
  }
  const occupied = new Set(rows.filter(row => row !== source && !nested(row)).map(row => key(path(row))));
  for (const destination of destinations.keys()) if (occupied.has(key(destination))) return "duplicate";

  return next => {
    const byPath = new Map(next.map(row => [path(row), row]));
    if (from && next.some(row => path(row) === from || nested(row))) return false;
    const expected = new Set([...destinations.keys()].map(key));
    if (!retained(next) || next.filter(row => expected.has(key(path(row)))).length !== destinations.size) return false;
    // Only publish the old-to-new identity map once the entire subtree is confirmed.
    const moved = new Map<string, string>();
    for (const [destination, previous] of destinations) {
      const row = byPath.get(destination);
      if (!row || !editableFolder(row, gmail)) return false;
      if (gmail && (previous ? row.id !== previous.id : rows.some(old => old.id === row.id))) return false;
      if (previous) moved.set(previous.id, row.id);
    }
    return moved;
  };
}

// The editor reports this specific outcome and keeps the input for a manual check.
export class UnconfirmedFolderChange extends Error {
  constructor() { super("mail_directory_changed"); }
}

export async function changeFolder<T extends DirectoryEntry>(invoke: Invoke, accountId: string,
  revision: string, change: FolderChange, before: T[], gmail = false) {
  const confirmChange = planFolderChange(before, gmail, change);
  if (!revision || directoryRevision(before) !== revision || typeof confirmChange !== "function") throw new UnconfirmedFolderChange();
  const reply = await invoke<{ accountId: string; previous: string; directories: T[] }>({
    kind: "changeFolderV1", accountId, revision, change,
  });
  const rows = reply?.directories;
  if (reply?.accountId !== accountId || reply.previous !== revision || !Array.isArray(rows) ||
      rows.some(row => typeof row?.id !== "string" || !row.id || typeof row.name !== "string" || !row.name) ||
      new Set(rows.map(row => row.id)).size !== rows.length ||
      !directoryRevision(rows) || directoryRevision(rows) === revision) throw new UnconfirmedFolderChange();
  const moved = confirmChange(rows);
  if (!moved) throw new UnconfirmedFolderChange();
  return { rows, moved };
}
