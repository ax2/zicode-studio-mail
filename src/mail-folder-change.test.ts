import { expect, it, vi } from "vitest";
import type { DirectoryEntry } from "./MailInboxLayout";
import { changeFolder, type FolderChange } from "./mail-folder-change";

const inbox: DirectoryEntry = { id: "INBOX", name: "Inbox", folderVersion: 1, revision: "one", delimiter: "." };
const next = { ...inbox, revision: "two" };
const folder = (name: string, id = name): DirectoryEntry => ({ id, name, editable: true, empty: true, type: "user" });
const archive = { id: "Archive", name: "Archive", specialUse: "archive" };
const request = (directories: DirectoryEntry[]) =>
  vi.fn().mockResolvedValue({ accountId: "a", previous: "one", directories });

it("accepts an IMAP subtree move only when both paths change and the rest of the list remains", async () => {
  const before = [inbox, folder("Work"), folder("Work.Team"), folder("Plans"), archive];
  const change: FolderChange = { kind: "move", id: "Work", parent: "Plans" };
  const result = [next, folder("Plans"), folder("Plans.Work"), folder("Plans.Work.Team"), archive];
  for (const rows of [result.slice(0, -1), result.filter(row => row.id !== "Plans.Work.Team"),
    result.concat(folder("Work.Team")), result.filter(row => row.id !== "Plans")]) {
    await expect(changeFolder(request(rows), "a", "one", change, before)).rejects.toThrow("mail_directory_changed");
  }
  const invoke = request(result);
  expect(await changeFolder(invoke, "a", "one", change, before)).toEqual({
    rows: result, moved: new Map([["Work", "Plans.Work"], ["Work.Team", "Plans.Work.Team"]]),
  });
  expect(invoke.mock.calls).toEqual([[{ kind: "changeFolderV1", accountId: "a", revision: "one", change }]]);
});

it("preserves Gmail label identities and rejects ambiguous paths", async () => {
  const before = [inbox, folder("Team", "p"), folder("Team/Notes", "c")];
  const rename: FolderChange = { kind: "rename", id: "p", name: "Blue" };
  const result = [next, folder("Blue", "p"), folder("Blue/Notes", "c")];
  for (const rows of [[next, folder("Blue", "p"), folder("Blue/Notes", "new")],
    [next, folder("Blue", "x"), folder("Blue/Notes", "c")], result.concat(folder("blue", "extra"))]) {
    await expect(changeFolder(request(rows), "a", "one", rename, before, true)).rejects.toThrow("mail_directory_changed");
  }
  expect(await changeFolder(request(result), "a", "one", rename, before, true)).toEqual({
    rows: result, moved: new Map([["p", "p"], ["c", "c"]]),
  });
});

it("will not mistake missing unrelated folders or a reused label for a confirmed deletion or creation", async () => {
  const before = [inbox, folder("Notes", "id"), folder("Team", "p")];
  const remove: FolderChange = { kind: "delete", id: "id" };
  const create: FolderChange = { kind: "create", name: "Next", parent: null };
  for (const rows of [[next], [next, folder("Notes", "another"), folder("Team", "p")]]) {
    await expect(changeFolder(request(rows), "a", "one", remove, before, true)).rejects.toThrow("mail_directory_changed");
  }
  await expect(changeFolder(request([next, folder("Next", "id"), folder("Team", "p")]),
    "a", "one", create, before, true)).rejects.toThrow("mail_directory_changed");
});

it("does not ask the host to apply invalid, ambiguous or stale changes", async () => {
  const before = [inbox, folder("Work"), folder("Work.Child"), archive, { ...folder("Full"), empty: false }];
  const invoke = request([]);
  const invalid: FolderChange[] = [
    { kind: "create", parent: null, name: "x\u0085y" },
    { kind: "create", parent: null, name: "x.y" },
    { kind: "create", parent: null, name: "INBOX" },
    { kind: "create", parent: "Gone", name: "Leaf" },
    { kind: "move", id: "Work", parent: "Work.Child" },
    { kind: "delete", id: "Full" },
    { kind: "delete", id: "Work" },
    { kind: "rename", id: "Archive", name: "Custom" },
  ];
  for (const change of invalid) await expect(changeFolder(invoke, "a", "one", change, before)).rejects.toThrow();
  await expect(changeFolder(invoke, "a", "old", { kind: "delete", id: "Work.Child" }, before)).rejects.toThrow();
  expect(invoke).not.toHaveBeenCalled();
});
