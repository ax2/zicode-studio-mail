import type { DirectoryEntry } from "../src/MailInboxLayout";
import type { FolderChange } from "../src/MailFolderEditor";

// Only user-created sample folders are mutable. Their lifetime is the current offline session.
export function sampleFolders(gmail: boolean) {
  const stores = new Map<string, DirectoryEntry[]>();
  return (accountId: string, request: Record<string, unknown>) => {
    const rows: DirectoryEntry[] = stores.get(accountId) ?? [
      { id: "INBOX", name: "Inbox", delimiter: "/", folderVersion: 1, revision: "1" },
      ...(gmail ? [] : [{ id: "Archive", name: "Archive", specialUse: "archive" }]),
    ];
    if (request.kind !== "changeFolderV1") return structuredClone(rows);
    const previous = rows[0].revision;
    if (request.revision !== previous) throw Error("mail_directory_changed");
    const change = request.change as FolderChange;
    if (!change || !["create", "move", "rename", "delete"].includes(change.kind)) throw Error("mail_invalid_folder");
    const target = (id: string) => {
      const row = rows.find(row => row.id === id && row.editable);
      if (!row) throw Error("mail_invalid_folder");
      return row;
    };
    const source = change.kind === "create" ? undefined : target(change.id);
    const nested = (row: DirectoryEntry) => Boolean(source && row.name.startsWith(source.name + "/"));
    let next: DirectoryEntry[];
    if (change.kind === "delete") {
      if (!source?.empty || rows.some(nested)) throw Error("mail_invalid_folder");
      next = rows.filter(row => row !== source);
    } else {
      const name = change.kind === "move" ? source?.name.split("/").pop() : change.name?.trim();
      if (!name || name.length > 128 || /[\/\x00-\x1f\x7f]/.test(name)) throw Error("mail_invalid_folder");
      const parent = change.kind !== "rename" && change.parent ? target(change.parent) : undefined;
      if (parent && (parent === source || nested(parent))) throw Error("mail_invalid_folder");
      const prefix = change.kind === "rename" && source ? source.name.slice(0, source.name.lastIndexOf("/") + 1)
        : parent ? parent.name + "/" : "";
      const path = prefix + name;
      const updated = (row: DirectoryEntry, name: string) => ({ ...row, name, id: gmail ? row.id : name });
      next = source ? rows.map(row => row === source || nested(row)
        ? updated(row, path + row.name.slice(source.name.length)) : row)
        : [...rows, updated({ id: crypto.randomUUID(), name, type: "user", delimiter: "/", editable: true, empty: true }, path)];
      const names = new Set(next.map(row => row.name.normalize("NFC").toLowerCase()));
      if (names.size !== next.length) throw Error("mail_invalid_folder");
    }
    next[0] = { ...next[0], revision: String(Number(previous) + 1) };
    stores.set(accountId, next);
    return { accountId, previous, directories: structuredClone(next) };
  };
}
