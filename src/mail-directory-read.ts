import type { Invoke } from "./index";
import type { DirectoryEntry } from "./MailInboxLayout";

type Cached = "cachedFolders" | "cachedLabels";
type Refresh = "folders" | "labels";

// Never drop individual rows. An incomplete directory can look like a removed
// folder and reset the current location, filters or selection.
export function validDirectory(rows: unknown, accountId: string): rows is DirectoryEntry[] {
  if (!Array.isArray(rows)) return false;
  const ids = new Set<string>();
  for (const row of rows) {
    if (typeof row?.id !== "string" || !row.id.trim() || ids.has(row.id) ||
      typeof row.name !== "string" || !row.name.trim() ||
      (row.delimiter != null && typeof row.delimiter !== "string") ||
      ("account" in row && row.account !== accountId) ||
      ("accountId" in row && row.accountId !== accountId)) return false;
    ids.add(row.id);
  }
  return true;
}

export function readMailDirectory(invoke: Invoke, accountId: string, kind: Cached): Promise<DirectoryEntry[] | null>;
export function readMailDirectory(invoke: Invoke, accountId: string, kind: Refresh): Promise<DirectoryEntry[]>;
export async function readMailDirectory(invoke: Invoke, accountId: string, kind: Cached | Refresh) {
  const rows = await invoke<unknown>({ kind, accountId });
  // A cache miss does not confirm that a previously selected folder was removed.
  if (rows === null && (kind === "cachedFolders" || kind === "cachedLabels")) return null;
  if (!validDirectory(rows, accountId)) throw Error("mail_directory_invalid");
  return rows;
}
