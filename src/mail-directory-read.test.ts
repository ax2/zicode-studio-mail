import { expect, it, vi } from "vitest";
import { readMailDirectory, validDirectory } from "./mail-directory-read";
import { changeFolder, UnconfirmedFolderChange } from "./mail-folder-change";

const inbox = { id: "INBOX", name: "Inbox", folderVersion: 1 as const, revision: "v1", delimiter: "/" };
const project = { id: "Work", name: "Work", editable: true };
const invalid: [string, unknown][] = [
  ["not a list", { rows: [inbox] }],
  ["null entry", [inbox, null]],
  ["missing id", [inbox, { name: "No id" }]],
  ["empty id", [inbox, { ...project, id: " " }]],
  ["duplicate id", [inbox, { ...inbox, name: "Elsewhere" }]],
  ["missing name", [inbox, { id: "No name" }]],
  ["empty name", [inbox, { ...project, name: " " }]],
  ["malformed name", [inbox, { ...project, name: {} }]],
  ["malformed separator", [inbox, { ...project, delimiter: 1 }]],
  ["other account", [inbox, { ...project, account: "b" }]],
  ["other accountId", [inbox, { ...project, accountId: "b" }]],
  ["conflicting account", [inbox, { ...project, account: "b", accountId: "a" }]],
  ["conflicting accountId", [inbox, { ...project, account: "a", accountId: "b" }]],
];

it.each(invalid)("rejects the complete directory for %s", async (_, rows) => {
  const invoke = vi.fn().mockResolvedValue(rows);
  await expect(readMailDirectory(invoke, "a", "cachedLabels")).rejects.toThrow("mail_directory_invalid");
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ kind: "cachedLabels", accountId: "a" });
});

it("accepts legacy rows, matching owners, and distinct ids with identical captions", () => {
  expect(validDirectory([], "a")).toBe(true);
  expect(validDirectory([inbox, { ...project, accountId: "a", delimiter: null },
    { id: "Home/Work", name: "Work", account: "a", accountId: "a" }], "a")).toBe(true);
});

it("keeps cache misses distinct from empty lists and rejects absent refresh results", async () => {
  const invoke = vi.fn().mockResolvedValue(null);
  await expect(readMailDirectory(invoke, "a", "cachedLabels")).resolves.toBeNull();
  await expect(readMailDirectory(invoke, "a", "cachedFolders")).resolves.toBeNull();
  await expect(readMailDirectory(invoke, "a", "folders")).rejects.toThrow("mail_directory_invalid");
  await expect(readMailDirectory(invoke, "a", "labels")).rejects.toThrow("mail_directory_invalid");
});

it.each(["envelope", "row"])("does not publish or repeat a change with a foreign %s", async where => {
  const invoke = vi.fn().mockResolvedValue({
    accountId: "a", previous: "v1", ...(where === "envelope" && { account: "b" }),
    directories: [{ ...inbox, revision: "v2" }, { ...project, ...(where === "row" && { accountId: "b" }) }],
  });
  await expect(changeFolder(invoke, "a", "v1", { kind: "create", name: "Work", parent: null }, [inbox]))
    .rejects.toBeInstanceOf(UnconfirmedFolderChange);
  expect(invoke).toHaveBeenCalledOnce();
});
