import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { setupMailApp, type Invoke } from "./index";

const disposals: (() => void)[] = [];
afterEach(async () => {
  await act(async () => {
    for (const dispose of disposals.splice(0)) dispose();
  });
  setLocale("en");
  vi.restoreAllMocks();
});

async function openMail(local: Invoke, alibaba?: Invoke, gmail?: Invoke) {
  const app = setupMailApp(local, alibaba, gmail);
  const host = document.body.appendChild(document.createElement("div"));
  const close = () => { app.destroy(); host.remove(); };
  disposals.push(close);
  await act(async () => app.renderContent(host));
  return async () => {
    const index = disposals.indexOf(close);
    if (index >= 0) disposals.splice(index, 1);
    await act(async () => close());
  };
}

const defaults = { autoMarkRead: false, autoDownloadMessageBody: true, pageSize: 20, showMessageSnippet: true };

it.each(["gmail", "alibaba"] as const)("applies saved, restarted and restored settings to %s", async provider => {
  setLocale("en");
  const gmail = provider === "gmail";
  const messages = ["Cached online entry", "Uncached online entry"].map((subject, index) => ({
    uid: index + 1, id: String(index + 1), subject, date: "", snippet: index === 0 ? "Preview from the saved message" : "", from: "sender@example.test",
    sender: "sender@example.test", replyTo: "sender@example.test",
  }));
  const page = gmail ? { items: messages, nextCursor: null } : { uidValidity: 1, messages, next: null, pending: true };
  let savedPreferences = defaults;
  const local = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "accounts": return [{ provider, address: "owner@example.test", id: "owner" }];
      case "drafts": return [];
      case "readPreferences": return savedPreferences;
      case "writePreferences": {
        savedPreferences = { autoMarkRead: request.autoMarkRead === true, autoDownloadMessageBody: request.autoDownloadMessageBody === true,
          pageSize: Number(request.pageSize), showMessageSnippet: request.showMessageSnippet === true };
        return savedPreferences;
      }
      default: throw Error("Unexpected local operation");
    }
  });
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    const selected = messages.find(item => gmail ? item.id === request.id : item.uid === request.uid);
    switch (request.kind) {
      case "status": return { connected: true, read: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedLabels":
      case "cachedFolders": return [];
      case "cachedPage":
      case "list":
      case "sync": return page;
      case "catchUp": return false;
      case "cachedBody":
        if (selected === messages[0]) return { ...selected, summary: selected, text: "Stored body", plainText: "Stored body" };
        if (gmail) return null;
        throw Error("mail_cache_empty");
      case "read": return { ...selected, summary: selected, text: "Downloaded body", plainText: "Downloaded body" };
      default: throw Error("Unexpected provider operation");
    }
  });
  const start = () => openMail(local as Invoke, gmail ? undefined : remote as Invoke, gmail ? remote as Invoke : undefined);
  const close = await start();
  expect(await screen.findByText("Preview from the saved message")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Manage mail accounts" }));
  expect(screen.getByRole("region", { name: "Mail account management" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Manage mail accounts" }));
  const settings = () => within(screen.getByRole("region", { name: "Mail settings" }));
  const checkbox = () => settings().getByRole<HTMLInputElement>("checkbox", { name: "Automatically download the message body" });
  const snippets = () => settings().getByRole<HTMLInputElement>("checkbox", { name: "Show message snippets in the list" });
  const pageSize = () => settings().getByRole<HTMLSelectElement>("combobox", { name: "Messages to load per page" });
  expect(screen.queryByRole("region", { name: "Mail account management" })).toBeNull();
  expect(settings().getByRole("group", { name: "Reading and privacy" }).contains(snippets())).toBe(true);
  expect(settings().getByRole("group", { name: "Sync and offline" }).contains(pageSize())).toBe(true);
  expect(checkbox().checked).toBe(true);
  expect(snippets().checked).toBe(true);
  expect(pageSize().value).toBe("20");
  fireEvent.click(snippets());
  fireEvent.change(pageSize(), { target: { value: "30" } });
  fireEvent.click(settings().getByRole("button", { name: "Cancel changes" }));
  expect(snippets().checked).toBe(true);
  expect(pageSize().value).toBe("20");
  expect(settings().getByRole("status").textContent).toBe("Unsaved changes discarded.");
  fireEvent.click(checkbox());
  fireEvent.click(screen.getByRole("button", { name: "Back to mail" }));
  expect(savedPreferences).toEqual(defaults);
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(checkbox().checked).toBe(true);
  fireEvent.click(checkbox());
  const markRead = () => settings().getByRole<HTMLInputElement>("checkbox", { name: "Mark messages as read after 2 seconds of viewing" });
  expect(markRead().checked).toBe(false);
  fireEvent.click(markRead());
  fireEvent.click(snippets());
  fireEvent.change(pageSize(), { target: { value: "30" } });
  fireEvent.click(settings().getByRole("button", { name: "Save mail settings" }));
  await settings().findByText("Mail settings saved.");
  expect(savedPreferences).toEqual({ autoMarkRead: true, autoDownloadMessageBody: false, pageSize: 30, showMessageSnippet: false });
  fireEvent.click(screen.getByRole("button", { name: "Back to mail" }));
  expect(screen.queryByText("Preview from the saved message")).toBeNull();
  await close();

  remote.mockClear();
  await start();
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(markRead().checked).toBe(true);
  await settings().findByRole("checkbox", { name: "Automatically download the message body" });
  expect(checkbox().checked).toBe(false);
  expect(snippets().checked).toBe(false);
  expect(pageSize().value).toBe("30");
  fireEvent.click(screen.getByRole("button", { name: "Back to mail" }));
  const inbox = within(await screen.findByRole("region", { name: gmail ? "Gmail inbox" : "Alibaba Mail inbox" }));
  await act(async () => fireEvent.click(inbox.getByRole("button", { name: "Refresh from server" })));
  const requestedPages = remote.mock.calls.map(([request]) => request).filter(({ kind }) =>
    ["cachedPage", "list", "sync", "catchUp"].includes(String(kind)));
  expect(requestedPages.map(({ kind, limit }) => [kind, limit])).toEqual(gmail
    ? [["cachedPage", 30], ["list", 30]] : [["cachedPage", 30], ["sync", 30], ["catchUp", 30]]);
  expect(inbox.queryByText("Preview from the saved message")).toBeNull();
  fireEvent.click(await inbox.findByRole("button", { name: /Cached online entry/ }));
  await inbox.findByText("Stored body");
  fireEvent.click(inbox.getByRole("button", { name: /Uncached online entry/ }));
  const manual = await inbox.findByRole("button", { name: "Download message body" });
  expect(remote.mock.calls.some(([request]) => request.kind === "read")).toBe(false);
  fireEvent.click(manual);
  await inbox.findByText("Downloaded body");

  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(settings().getByRole("button", { name: "Restore defaults" }));
  expect(markRead().checked).toBe(false);
  expect(checkbox().checked).toBe(true);
  expect(snippets().checked).toBe(true);
  expect(pageSize().value).toBe("20");
  fireEvent.click(settings().getByRole("button", { name: "Save mail settings" }));
  await settings().findByText("Mail settings saved.");
  fireEvent.click(screen.getByRole("button", { name: "Back to mail" }));
  expect(inbox.getByText("Preview from the saved message")).toBeTruthy();
  await act(async () => fireEvent.click(inbox.getByRole("button", { name: /Uncached online entry/ })));
  expect(remote.mock.calls.filter(([request]) => request.kind === "read")).toHaveLength(2);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fireEvent(window, new Event("offline"));
  await act(async () => fireEvent.click(inbox.getByRole("button", { name: "Refresh saved messages" })));
  expect(remote).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "cachedPage", limit: 20 }));
  expect(local.mock.calls.filter(([request]) => request.kind === "writePreferences")).toEqual([
    [{ kind: "writePreferences", autoMarkRead: true, autoDownloadMessageBody: false, pageSize: 30, showMessageSnippet: false }],
    [{ kind: "writePreferences", ...defaults }],
  ]);
});

it("retries reading settings and makes a failed write visible in the Chinese normal-entry view", async () => {
  setLocale("zh-CN");
  let loads = 0;
  let writes = 0;
  let failRead: () => void = () => {};
  const firstRead = new Promise((_resolve, reject) => {
    failRead = () => reject(Error("mail_storage"));
  });
  const local = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "accounts": return [];
      case "readPreferences":
        if (++loads === 1) return firstRead;
        return defaults;
      case "writePreferences":
        if (++writes === 1) throw Error("mail_storage");
        return { ...defaults, autoDownloadMessageBody: request.autoDownloadMessageBody };
      default: throw Error("Unexpected mailbox operation");
    }
  });
  await openMail(local as Invoke);
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  const settings = within(screen.getByRole("region", { name: "邮箱设置" }));
  expect(settings.getByText("正在加载邮箱设置…").getAttribute("role")).toBe("status");
  failRead();
  expect((await settings.findByRole("alert")).textContent).toContain("无法加载邮箱设置");
  expect(settings.queryByRole("checkbox")).toBeNull();
  fireEvent.click(settings.getByRole("button", { name: "重试" }));
  const control = await settings.findByRole<HTMLInputElement>("checkbox", { name: "打开邮件时自动下载正文" });
  expect(control.checked).toBe(true);
  const pageSize = settings.getByRole<HTMLSelectElement>("combobox", { name: "每页加载邮件数" });
  expect([...pageSize.options].map(option => option.value)).toEqual(["10", "20", "30"]);
  control.focus();
  expect(document.activeElement).toBe(control);
  pageSize.focus();
  expect(document.activeElement).toBe(pageSize);
  fireEvent.click(control);
  const save = settings.getByRole("button", { name: "保存邮箱设置" });
  save.focus();
  expect(document.activeElement).toBe(save);
  fireEvent.click(save);
  expect((await settings.findByRole("alert")).textContent).toContain("无法确认设置已保存");
  expect(control.checked).toBe(false);
  fireEvent.click(save);
  await settings.findByText("邮箱设置已保存。");
  expect(save.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(save);
});

function managementFixture(provider: "gmail" | "alibaba", failed = false) {
  const gmail = provider === "gmail";
  const accountId = `${provider}-fixture`;
  const peerId = `${provider}-peer`;
  const message = { uid: 42, id: "42", unread: true, subject: "Selected fixture", date: "", snippet: "", from: "sender@example.test",
    sender: "sender@example.test", replyTo: "sender@example.test" };
  let saved = { ...defaults, pageSize: 10 };
  let changed = false;
  let heldRead: ((value: unknown) => void) | undefined;
  let holdRead = false;
  const hold = () => { holdRead = true; };
  const finish = () => heldRead?.(page([ { ...message, subject: "Stale old-size recovery" } ]));
  const page = (rows: typeof message[]) => gmail ? { items: rows, nextCursor: null } : { uidValidity: 7, messages: rows, next: null };
  const local = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "accounts": return [accountId, peerId].map(id => ({ id, provider, address: `${id}@example.test` }));
      case "drafts": return [];
      case "readPreferences": return saved;
      case "writePreferences":
        saved = { autoMarkRead: Boolean(request.autoMarkRead), autoDownloadMessageBody: Boolean(request.autoDownloadMessageBody),
          showMessageSnippet: Boolean(request.showMessageSnippet), pageSize: Number(request.pageSize) };
        return saved;
      default: throw Error("Unexpected local mail operation");
    }
  });
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "status": return { connected: true, read: true, modify: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedLabels": case "cachedFolders": return [];
      case "modifyMessages": case "setRead": {
        expect(request.accountId).toBe(accountId);
        expect(request.ids ?? request.uids).toEqual([gmail ? "42" : 42]);
        changed = true;
        return failed ? { completed: [], incomplete: [], unknown: request.ids ?? request.uids, error: gmail ? "gmail_network" : "mail_connect" }
          : { completed: request.ids ?? request.uids, incomplete: [], unknown: [], error: null };
      }
      case "list": case "sync": throw Error(gmail ? "gmail_network" : "mail_connect");
      case "cachedPage": {
        if (request.accountId === peerId) return page([{ ...message, subject: "Peer mailbox fixture" }]);
        if (changed && holdRead) {
          holdRead = false;
          return new Promise(resolve => { heldRead = resolve; });
        }
        if (request.limit !== saved.pageSize) return gmail ? null : page([{ ...message, subject: "Unexpected page size" }]);
        return page([{ ...message, unread: !changed }]);
      }
      default: throw Error("Unexpected provider operation");
    }
  });
  const start = () => openMail(local as Invoke, gmail ? undefined : remote as Invoke, gmail ? remote as Invoke : undefined);
  return { start, remote, accountId, peerId, hold, finish, readPending: () => !!heldRead };
}

async function markSelectedRead() {
  const button = await screen.findByRole("checkbox", { name: "Select message: Selected fixture" });
  fireEvent.click(button);
  fireEvent.click(within(screen.getByRole("region", { name: "Selected messages: 1" })).getByRole("button", { name: "Mark as read" }));
}

it.each([
  ["gmail", false], ["gmail", true], ["alibaba", false], ["alibaba", true],
] as const)("preserves the saved page size after %s management (failure %s)", async (provider, failed) => {
  setLocale("en");
  const { start, remote, accountId, peerId } = managementFixture(provider, failed);
  await start();
  await screen.findByRole("button", { name: /Selected fixture/ });
  remote.mockClear();
  await markSelectedRead();
  const row = screen.getByRole("button", { name: /Selected fixture/ });
  await within(row).findByText("Read");
  expect(remote.mock.calls.filter(([request]) => ["list", "sync", "cachedPage"].includes(String(request.kind)))
    .map(([request]) => [request.kind, request.accountId, request.limit])).toEqual(failed ? [[provider === "gmail" ? "list" : "sync", accountId, 10], ["cachedPage", accountId, 10]] : []);

  const picker = screen.getByRole<HTMLSelectElement>("combobox", { name: "Mail account" });
  await waitFor(() => expect(picker.disabled).toBe(false));
  fireEvent.change(picker, { target: { value: peerId } });
  const peer = await screen.findByRole("button", { name: /Peer mailbox fixture/ });
  expect(within(peer).getByText("Unread")).toBeTruthy();
  expect(remote.mock.calls.filter(([request]) => ["modifyMessages", "setRead"].includes(String(request.kind))))
    .toHaveLength(1);
});

it.each(["gmail", "alibaba"] as const)("does not apply the old %s readback when page size changes during recovery", async provider => {
  setLocale("en");
  const { start, remote, accountId, hold, finish, readPending } = managementFixture(provider, true);
  await start();
  await screen.findByRole("button", { name: /Selected fixture/ });
  hold();
  await markSelectedRead();
  await waitFor(() => expect(readPending()).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Messages to load per page" }), { target: { value: "30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save mail settings" }));
  await screen.findByText("Mail settings saved.");
  fireEvent.click(screen.getByRole("button", { name: "Back to mail" }));
  await act(async () => finish());
  expect(screen.queryByText("Stale old-size recovery")).toBeNull();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fireEvent(window, new Event("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Refresh saved messages" }));
  await waitFor(() => expect(remote).toHaveBeenCalledWith(expect.objectContaining({ kind: "cachedPage", accountId, limit: 30 })));
  await within(screen.getByRole("button", { name: /Selected fixture/ })).findByText("Read");
});
