import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "../src";
import type { DirectoryEntry } from "../src/MailInboxLayout";
import { accounts, provider, withSamples } from "./fixtures";
import { memoryMail } from "./memory";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function click(name: string) {
  const button = await screen.findByRole("button", { name });
  await act(async () => { fireEvent.click(button); });
}
const field = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const selected = (name: string) => expect(screen.getByRole("button", { name }).getAttribute("aria-current")).toBe("page");

async function open(gmail: boolean, mode: "normal" | "stale" | "unreadable" | Promise<unknown> = "normal") {
  setLocale("en");
  const account = gmail ? "demo-g" : "demo-a";
  const local = memoryMail();
  const samples = withSamples(local);
  const api = provider(gmail, local);
  let rows: DirectoryEntry[] = [];
  const id = (name: string) => rows.find(row => row.name === name)!.id;
  for (const path of ["Work", "Work/Team", "Mail", "Mail/Other", "Workshop", "Workshop/Other"]) {
    const [first, second] = path.split("/");
    const result = await api<{ directories: DirectoryEntry[] }>({
      kind: "changeFolderV1", accountId: account, revision: rows[0]?.revision ?? "1",
      change: { kind: "create", name: second ?? first, parent: second ? id(first) : null },
    });
    rows = result.directories;
  }
  const current = id("Work/Team");
  const directory = { current, collapsed: [id("Mail"), id("Workshop")], generation: 7 };
  const invoke = vi.fn(async (q: Record<string, unknown>) => q.kind === "accounts"
    ? accounts.map(row => row.id === account ? { ...row, isDefault: true, directory } : row)
    : samples(q));
  let changed = false;
  const transport = vi.fn(async (q: Record<string, unknown>) => {
    if (q.kind === "changeFolderV1") {
      if (mode === "stale") return { accountId: account, previous: q.revision, directories: rows };
      const result = await api(q);
      changed = true;
      return result;
    }
    if (changed && q.kind === "cachedPage") {
      if (mode === "unreadable") throw Error("mail_storage");
      if (mode instanceof Promise) await mode;
    }
    // Give the new IMAP path the same UID and UIDVALIDITY but different mail.
    if (!gmail && (q.kind === "cachedPage" || q.kind === "cachedBody")) {
      const source = q.folder === current ? "INBOX" : q.folder === "Mail/Work/Team" ? "Archive" : null;
      if (source) {
        // Borrow the sample content, keeping its identity in the requested test folder.
        const query = { ...q, folder: source };
        if (q.kind === "cachedPage") {
          const page = await api<{ messages: object[] }>(query);
          return { ...page, messages: page.messages.map(item => ({ ...item, folder: q.folder })) };
        }
        const body = await api<{ summary: object } | null>(query);
        return body && { ...body, folder: q.folder, summary: { ...body.summary, folder: q.folder } };
      }
    }
    return api(q);
  });
  render(<Mail isolated invoke={invoke as Invoke} transport={gmail ? provider(false, local) : transport as Invoke}
    gmailTransport={gmail ? transport as Invoke : provider(true, local)} />);
  await screen.findByRole("button", { name: "Collapse Work" });
  selected("Work/Team");
  const writes = () => invoke.mock.calls.map(([q]) => q).filter(q => q.kind === "writeDirectoryPreferences");
  const requests = (kind: string) => transport.mock.calls.map(([q]) => q).filter(q => q.kind === kind);
  return { id, account, writes, requests };
}

it.each([false, true])("reveals a moved subtree and preserves unrelated collapsed branches (Gmail %s)", async gmail => {
  const { id, account, writes, requests } = await open(gmail);
  if (!gmail) {
    const message = await screen.findByText("Editorial calendar");
    await act(async () => { fireEvent.click(message); });
    await screen.findByText(/The next newsletter goes out on Thursday/, { selector: ".mail-read-body" });
  }
  await click("Manage folders");
  field("Folder action", "move");
  field("Folder to edit", id("Work"));
  field("Parent folder", id("Mail"));
  await click("Save folder");
  selected("Mail/Work/Team");
  expect(screen.getByRole("button", { name: "Expand Workshop" })).toBeTruthy();
  expect(writes()).toEqual([{ kind: "writeDirectoryPreferences", account, generation: 7, collapsed: [id("Workshop")],
    ...(!gmail && { current: "Mail/Work/Team" }) }]);
  if (gmail) {
    expect(requests("cachedPage")).toHaveLength(1);
  } else {
    expect(requests("cachedPage").at(-1)).toMatchObject({ accountId: account, folder: "Mail/Work/Team", cursor: null });
    expect(screen.getByText("Archived note")).toBeTruthy();
    expect(screen.queryByText(/The next newsletter goes out on Thursday/)).toBeNull();
    expect(requests("cachedBody")).toHaveLength(1);
  }
});

it.each([false, true])("keeps the active leaf on direct rename (Gmail %s)", async gmail => {
  const { id, account, writes } = await open(gmail);
  await click("Manage folders");
  field("Folder action", "rename");
  field("Folder to edit", id("Work/Team"));
  field("New folder name", "New");
  await click("Save folder");
  selected("Work/New");
  expect(writes()).toEqual(gmail ? [] : [{ kind: "writeDirectoryPreferences", account, generation: 7, current: "Work/New" }]);
});

it("does not move or reveal an unconfirmed subtree", async () => {
  const { id, writes, requests } = await open(false, "stale");
  await click("Manage folders");
  field("Folder action", "move");
  field("Folder to edit", id("Work"));
  field("Parent folder", id("Mail"));
  await click("Save folder");
  selected("Work/Team");
  expect(screen.getByRole("button", { name: "Expand Mail" })).toBeTruthy();
  expect(screen.getByText(/Folder change not confirmed/)).toBeTruthy();
  expect(writes()).toEqual([]);
  expect(requests("cachedPage")).toHaveLength(1);
});

it.each([false, true])("distinguishes a confirmed deletion from a subsequent cache read failure (Gmail %s)", async gmail => {
  const { id, requests } = await open(gmail, "unreadable");
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await click("Manage folders");
  field("Folder action", "delete");
  field("Folder to edit", id("Work/Team"));
  await click("Delete folder");
  selected("Inbox");
  expect(screen.queryByText(/Folder change not confirmed/)).toBeNull();
  expect(screen.getByText(/Folder change saved/)).toBeTruthy();
  expect(screen.getByLabelText("Folder to edit")).toHaveProperty("value", "");
  expect(screen.queryByText(/No inbox has been saved/)).toBeNull();
  const list = screen.getByRole("region", { name: "Message list" });
  const retry = screen.getByRole("button", { name: "Retry local messages" });
  retry.focus();
  await click("Retry local messages");
  expect(document.activeElement).toBe(list);
  expect(screen.getByRole("button", { name: "Retry local messages" })).toBeTruthy();
  expect(requests("cachedPage")).toHaveLength(3);
  expect(requests("changeFolderV1")).toHaveLength(1);
});

it("remaps collapsed IMAP paths without moving an unrelated selection with a similar prefix", async () => {
  const { id, account, writes, requests } = await open(false);
  await click("Manage folders");
  field("Folder action", "rename");
  field("Folder to edit", id("Workshop"));
  field("New folder name", "Personal");
  await click("Save folder");
  selected("Work/Team");
  expect(screen.getByRole("button", { name: "Expand Personal" })).toBeTruthy();
  expect(writes()).toEqual([{ kind: "writeDirectoryPreferences", account, generation: 7, collapsed: ["Mail", "Personal"] }]);
  expect(requests("cachedPage")).toHaveLength(1);
});

it("keeps the confirmed IMAP path if its first local read fails", async () => {
  const { id, requests } = await open(false, "unreadable");
  await click("Manage folders");
  field("Folder action", "rename");
  field("Folder to edit", id("Work"));
  field("New folder name", "New");
  await click("Save folder");
  selected("New/Team");
  expect(screen.queryByText(/Folder change not confirmed/)).toBeNull();
  expect(screen.getByText(/Folder change saved/)).toBeTruthy();
  expect(screen.getByLabelText("New folder name")).toHaveProperty("value", "");
  expect(screen.queryByText("Editorial calendar")).toBeNull();
  expect(screen.queryByText(/No inbox has been saved/)).toBeNull();
  const other = screen.getByRole("button", { name: "Manage folders" });
  other.focus();
  await click("Retry local messages");
  expect(document.activeElement).toBe(other);
  expect(requests("changeFolderV1")).toHaveLength(1);
  expect(requests("cachedPage").at(-1)).toMatchObject({ folder: "New/Team" });
});

it("reveals the renamed current label in a scrolled directory without taking focus", async () => {
  const { id } = await open(true);
  const button = screen.getByRole("button", { name: "Work/Team" });
  const reveal = vi.fn();
  button.scrollIntoView = reveal;
  await click("Manage folders");
  field("Folder action", "rename");
  field("Folder to edit", id("Work/Team"));
  field("New folder name", "Later");
  expect(reveal).not.toHaveBeenCalled();
  await click("Save folder");
  selected("Work/Later");
  expect(reveal).toHaveBeenCalledTimes(1);
  expect(reveal).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  expect(document.activeElement).not.toBe(button);
});

it("waits for the new path's page before declaring it empty", async () => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const { id, requests } = await open(false, pending);
  await click("Manage folders");
  field("Folder action", "rename");
  field("Folder to edit", id("Work"));
  field("New folder name", "New");
  await click("Save folder");
  selected("New/Team");
  expect(screen.queryByText(/No inbox has been saved/)).toBeNull();
  expect(screen.queryByText("Editorial calendar")).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry local messages" })).toBeNull();
  await act(async () => { finish(); });
  await screen.findByText("No messages on this page.");
  expect(requests("changeFolderV1")).toHaveLength(1);
});
