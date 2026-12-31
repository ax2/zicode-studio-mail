import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "../src";
import { MailFolderEditor } from "../src/MailFolderEditor";
import { changeFolder, directoryRevision, type FolderChange } from "../src/mail-folder-change";
import type { DirectoryEntry } from "../src/MailInboxLayout";
import { provider, withSamples } from "./fixtures";
import { memoryMail } from "./memory";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each([false, true])("validates the entire folder tree for a sample provider (Gmail %s)", async gmail => {
  const account = gmail ? "demo-g" : "demo-a";
  const transport = provider(gmail, memoryMail());
  const read = () => transport<DirectoryEntry[]>({ kind: gmail ? "cachedLabels" : "cachedFolders", accountId: account });
  let rows = await read();
  const initial = directoryRevision(rows);
  async function change(action: FolderChange) {
    rows = (await changeFolder(transport, account, directoryRevision(rows), action, rows, gmail)).rows;
    expect(await read()).toEqual(rows);
  }
  const id = (name: string) => rows.find(row => row.name === name)!.id;
  const create = (name: string, parent: string | null = null) => change({ kind: "create", name, parent });
  await create("Work");
  await create("Team", id("Work"));
  await create("Mail");
  await expect(create("WORK")).rejects.toThrow();
  await expect(create("a/b")).rejects.toThrow();
  await expect(change({ kind: "delete", id: "INBOX" })).rejects.toThrow();
  await expect(change({ kind: "delete", id: id("Work") })).rejects.toThrow();
  await expect(change({ kind: "move", id: id("Work"), parent: id("Work/Team") })).rejects.toThrow();
  await expect(changeFolder(transport, account, initial, { kind: "delete", id: id("Mail") }, rows, gmail)).rejects.toThrow();
  const team = id("Work/Team");
  await change({ kind: "move", id: id("Work"), parent: id("Mail") });
  await change({ kind: "rename", id: id("Mail/Work"), name: "Other" });
  expect(id("Mail/Other/Team")).toBe(gmail ? team : "Mail/Other/Team");
  await change({ kind: "delete", id: id("Mail/Other/Team") });
  expect(rows.some(row => row.name === "Mail/Other/Team")).toBe(false);
});

it("creates, renames, moves and confirms deletion from the active account only", async () => {
  setLocale("en");
  const local = memoryMail();
  const transport = provider(false, local);
  const calls = vi.fn(transport);
  render(<Mail isolated invoke={withSamples(local)} transport={calls as Invoke} gmailTransport={provider(true, local)} />);
  const click = async (name: string) => {
    const button = await screen.findByRole("button", { name });
    await act(async () => { fireEvent.click(button); });
  };
  const field = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
  await screen.findByText("Editorial calendar");
  await click("Manage folders");
  for (const name of ["Blue", "Red"]) {
    field("New folder name", name);
    await click("Save folder");
    await screen.findByRole("button", { name });
  }
  field("Folder action", "rename");
  field("Folder to edit", "Blue");
  field("New folder name", "Green");
  await click("Save folder");
  field("Folder action", "move");
  field("Folder to edit", "Green");
  expect(within(screen.getByLabelText("Parent folder")).queryByRole("option", { name: "Green" })).toBeNull();
  field("Parent folder", "Red");
  await click("Save folder");
  await click("Red/Green");
  expect(screen.queryByText("Editorial calendar")).toBeNull();
  field("Folder action", "delete");
  field("Folder to edit", "Red");
  expect(screen.getByRole("button", { name: "Delete folder" })).toHaveProperty("disabled", true);
  field("Folder to edit", "Red/Green");
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  const writes = () => calls.mock.calls.filter(([request]) => request.kind === "changeFolderV1");
  await click("Delete folder");
  expect(writes()).toHaveLength(4);
  expect(confirm).toHaveBeenCalledWith("Delete empty folder “Red/Green”?");
  await click("Delete folder");
  expect(writes()).toHaveLength(5);
  expect(screen.queryByRole("button", { name: "Red/Green" })).toBeNull();
  await screen.findByText("Editorial calendar");
  expect(writes().every(([request]) => request.accountId === "demo-a")).toBe(true);
});

it("keeps user input on failure and never writes through a legacy host", async () => {
  setLocale("en");
  const save = vi.fn().mockResolvedValue(false);
  const inbox = { id: "INBOX", name: "Inbox" };
  const view = render(<MailFolderEditor rows={[inbox]} save={save} />);
  fireEvent.click(screen.getByRole("button", { name: "Manage folders" }));
  expect(screen.getByRole("status").textContent).toContain("cannot edit folders");
  expect(screen.queryByRole("button", { name: "Save folder" })).toBeNull();
  expect(save).not.toHaveBeenCalled();
  view.rerender(<MailFolderEditor rows={[{ ...inbox, folderVersion: 1, revision: "1" }]} save={save} />);
  fireEvent.change(screen.getByLabelText("New folder name"), { target: { value: "Keep me" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save folder" })); });
  expect(screen.getByRole("alert").textContent).toContain("not confirmed");
  expect(screen.getByLabelText("New folder name")).toHaveProperty("value", "Keep me");
  expect(save).toHaveBeenCalledOnce();
});

it("rejects receipts for another account and stale revisions", async () => {
  const directories = [{ id: "INBOX", name: "Inbox", folderVersion: 1, revision: "2" }];
  const invoke = vi.fn().mockResolvedValueOnce({ accountId: "other", previous: "1", directories })
    .mockResolvedValueOnce({ accountId: "one", previous: "2", directories });
  for (const revision of ["1", "2"]) {
    const before: DirectoryEntry[] = [{ id: "INBOX", name: "Inbox", folderVersion: 1, revision },
      { id: "Old", name: "Old", editable: true, empty: true }];
    await expect(changeFolder(invoke, "one", revision, { kind: "delete", id: "Old" }, before)).rejects.toThrow("mail_directory_changed");
  }
  expect(invoke).toHaveBeenCalledTimes(2);
});
