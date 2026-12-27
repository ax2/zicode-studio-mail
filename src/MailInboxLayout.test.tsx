import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale, t } from "@zicode/studio-sdk";
import { Mail, type Draft, type Invoke } from "./index";
import type { MailAccount } from "./MailAccountManagement";
import { defaultDirectory, type MailDirectory } from "./mail-directory-state";
import { MailboxDirectory, MailInboxLayout } from "./MailInboxLayout";

afterEach(() => { cleanup(); setLocale("en"); });

it.each(["gmail", "alibaba"] as const)("opens duplicate-named %s folders by stable ID and returns focus to the message list", async provider => {
  const isGmail = provider === "gmail";
  setLocale(isGmail ? "en" : "zh-CN");
  const ids = isGmail ? ["Label_42", "Label_71"] : ["Projects/2025/Archive", "Reference/Archive"];
  const directories = ids.map(id => ({ id, name: "Archive" }));
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [{ id: "mailbox", provider, address: "mailbox@example.test" }];
    if (request.kind === "drafts") return [];
    throw Error("Unexpected local request");
  });
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    const directory = String(request[isGmail ? "label" : "folder"] ?? "INBOX");
    const subject = directory === ids[0] ? "First archive message" : directory === ids[1] ? "Second archive message" : "Inbox question";
    const entry = { id: "same-message-id", uid: 8, subject, from: "sender", sender: "sender", replyTo: "sender@example.test", date: "", snippet: "" };
    switch (request.kind) {
      case "status": return { connected: false };
      case "credentialStatus": return { enabled: true, configured: false };
      case "cachedLabels":
      case "cachedFolders": return directories;
      case "cachedPage": return isGmail ? { items: [entry], nextCursor: null } : { uidValidity: 2, messages: [entry], next: null };
      case "cachedBody": return { plainText: "Cached message body", text: "Cached message body" };
      default: throw Error("Unexpected provider operation");
    }
  });
  render(<Mail invoke={local as Invoke} gmailTransport={isGmail ? remote as Invoke : undefined} transport={isGmail ? undefined : remote as Invoke} />);

  const navigation = within(await screen.findByRole("navigation", { name: isGmail ? "Mailbox folders" : "邮箱文件夹" }));
  const first = await navigation.findByRole("button", { name: `Archive ${ids[0]}` });
  const second = await navigation.findByRole("button", { name: `Archive ${ids[1]}` });
  const list = within(screen.getByRole("region", { name: isGmail ? "Message list" : "邮件列表" }));
  await act(async () => fireEvent.click(first));
  const firstMessage = await list.findByRole("button", { name: /First archive message/ });
  expect(first.getAttribute("aria-current")).toBe("page");
  fireEvent.click(firstMessage);
  const reader = within(screen.getByRole("region", { name: isGmail ? "Reading pane" : "阅读区" }));
  await reader.findByText("Cached message body");
  const back = reader.getByRole("button", { name: isGmail ? "Back to message list" : "返回邮件列表" });
  expect(back.closest(".mail-inbox-layout")?.hasAttribute("data-reading")).toBe(true);
  fireEvent.click(back);
  expect(back.closest(".mail-inbox-layout")?.hasAttribute("data-reading")).toBe(false);
  expect(document.activeElement).toBe(firstMessage);

  fireEvent.click(second);
  await list.findByRole("button", { name: /Second archive message/ });
  expect(first.getAttribute("aria-current")).toBeNull();
  expect(second.getAttribute("aria-current")).toBe("page");
  expect(reader.queryByText("Cached message body")).toBeNull();
  expect(remote).toHaveBeenCalledWith(expect.objectContaining({ kind: "cachedPage", [isGmail ? "label" : "folder"]: ids[0] }));
  expect(remote).toHaveBeenCalledWith(expect.objectContaining({ kind: "cachedPage", [isGmail ? "label" : "folder"]: ids[1] }));
  expect(remote.mock.calls.every(([request]) =>
    ["status", "credentialStatus", "cachedLabels", "cachedFolders", "cachedPage", "cachedBody"].includes(String(request.kind)))).toBe(true);
});

it("cannot apply a late previous-account folder page to the new mailbox", async () => {
  const label = { id: "Label_42", name: "Archive" };
  let finishPage: (value: unknown) => void = () => {};
  const pending = new Promise(resolve => { finishPage = resolve; });
  const mailbox = (id: string) => ({ id, provider: "gmail", address: `${id}@example.test` });
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [mailbox("first"), mailbox("second")];
    if (request.kind === "drafts") return [];
    throw Error("Unexpected local request");
  });
  const result = (subject: string) => ({ items: [{ id: "same-id", subject, from: "sender", date: "", snippet: "" }], nextCursor: null });
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedLabels") return [label];
    if (request.kind === "cachedPage") {
      if (request.accountId === "first" && request.label === label.id) return pending;
      return result(request.accountId === "first" ? "First mailbox inbox" : "Second mailbox inbox");
    }
    throw Error("Unexpected Gmail request");
  });
  render(<Mail invoke={local as Invoke} gmailTransport={gmail as Invoke} />);
  const first = await screen.findByRole("button", { name: "Archive" });
  await act(async () => fireEvent.click(first));
  await waitFor(() => expect(gmail).toHaveBeenCalledWith(expect.objectContaining({
    kind: "cachedPage", accountId: "first", label: label.id,
  })));
  const account = screen.getByRole("button", { name: "Open mailbox second@example.test (Gmail)" });
  await act(async () => fireEvent.click(account));
  const list = within(screen.getByRole("region", { name: "Message list" }));
  await list.findByRole("button", { name: /Second mailbox inbox/ });
  await act(async () => finishPage(result("Late first-account archive")));
  expect(list.queryByRole("button", { name: /Late first-account archive/ })).toBeNull();
  expect(list.getByRole("button", { name: /Second mailbox inbox/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Inbox", current: "page" })).toBeTruthy();
});

it("focuses the compact reading pane, then returns to the message using its back control", () => {
  const layout = (reader: React.ReactNode) => <MailInboxLayout directory={<button type="button">Select folder</button>}
    messages={open => <button type="button" onClick={event => open(event.currentTarget)}>Read message</button>} reader={reader} />;
  const app = render(layout(<p>Saved body</p>));
  const message = screen.getByRole("button", { name: "Read message" });
  const back = screen.getByRole("button", { name: "Back to message list" });
  // jsdom has no layout. A layout box on Back is how the existing UI detects the compact reader.
  const boxes = vi.spyOn(back, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  message.focus();
  fireEvent.click(message);
  const reader = screen.getByRole("region", { name: "Reading pane" });
  expect(reader.parentElement?.hasAttribute("data-reading")).toBe(true);
  expect(document.activeElement).toBe(reader);
  fireEvent.click(back);
  expect(reader.parentElement?.hasAttribute("data-reading")).toBe(false);
  expect(document.activeElement).toBe(message);
  boxes.mockRestore();
  app.unmount();
});

it.each(["gmail", "alibaba"] as const)("opens only declared %s folder branches and preserves selectable legacy folders offline", async provider => {
  const isGmail = provider === "gmail";
  const separator = isGmail ? "/" : ".";
  const row = (id: string, parts: string[]) => {
    const name = parts.join(separator);
    return isGmail ? { id, name, type: "user" } : { id: name, name, delimiter: separator };
  };
  const root = row("Label_10", ["Projects"]);
  const nested = row("Label_20", ["Projects", "Archive"]);
  const deeper = row("Label_30", ["Projects", "Archive", "Invoices"]);
  const orphan = row("Label_40", ["Projects", "Missing", "Standalone"]);
  const legacy = { id: isGmail ? "Label_50" : "Projects.Legacy", name: ["Projects", "Legacy"].join(separator) };
  const unlinked = isGmail ? { id: "SENT", name: "Projects/Sent", type: "system" }
    : { id: "Projects/Reference", name: "Projects/Reference", delimiter: "/" };
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [{ id: "mailbox", provider, address: "mailbox@example.test" }];
    if (request.kind === "drafts") return [];
    throw Error("Unexpected local request");
  });
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedLabels" || request.kind === "cachedFolders") return [orphan, nested, root, legacy, unlinked, deeper];
    if (request.kind === "status") return { connected: false };
    if (request.kind === "credentialStatus") return { enabled: true, configured: false };
    if (request.kind === "cachedPage") return isGmail ? { items: [], nextCursor: null }
      : { uidValidity: 2, messages: [], next: null };
    throw Error("Unexpected provider request");
  });
  render(<Mail invoke={local as Invoke} gmailTransport={isGmail ? remote as Invoke : undefined} transport={isGmail ? undefined : remote as Invoke} />);
  const nav = within(await screen.findByRole("navigation", { name: "Mailbox folders" }));
  const collapse = await nav.findByRole("button", { name: "Collapse Projects" });
  const nestedButton = nav.getByRole("button", { name: nested.name });
  const rootItem = collapse.closest("li");
  const orphanButton = nav.getByRole("button", { name: orphan.name });
  expect(rootItem?.contains(nestedButton)).toBe(true);
  expect(rootItem?.contains(orphanButton)).toBe(false);
  expect(rootItem?.contains(nav.getByRole("button", { name: legacy.name }))).toBe(false);
  expect(rootItem?.contains(nav.getByRole("button", { name: unlinked.name }))).toBe(false);
  expect(nav.queryByRole("button", { name: "Missing" })).toBeNull();

  fireEvent.click(collapse);
  expect(nav.getByRole("button", { name: "Expand Projects" }).getAttribute("aria-expanded")).toBe("false");
  expect(nav.queryByRole("button", { name: nested.name })).toBeNull();
  const picker = nav.getByRole("combobox", { name: isGmail ? "Gmail label" : "IMAP folder" });
  await act(async () => fireEvent.change(picker, { target: { value: deeper.id } }));
  expect(nav.getByRole("button", { name: "Collapse Projects" }).getAttribute("aria-expanded")).toBe("true");
  expect(nav.getByRole("button", { name: deeper.name, current: "page" })).toBeTruthy();

  await act(async () => fireEvent.click(nav.getByRole("button", { name: "Projects" })));
  expect(nav.getByRole("button", { name: "Projects", current: "page" })).toBeTruthy();
  await act(async () => fireEvent.click(nav.getByRole("button", { name: legacy.name })));
  expect(nav.getByRole("button", { name: legacy.name, current: "page" })).toBeTruthy();
  for (const id of [deeper.id, root.id, legacy.id]) {
    expect(remote).toHaveBeenCalledWith(expect.objectContaining({
      accountId: "mailbox", kind: "cachedPage", [isGmail ? "label" : "folder"]: id,
    }));
  }
});

function localMailWithPreferences(readAccounts: () => MailAccount[]) {
  const preferences = new Map<string, MailDirectory>();
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return readAccounts().map(account => ({ ...account, directory: preferences.get(account.id) }));
    if (request.kind === "drafts") return [];
    if (request.kind === "writeDirectoryPreferences") {
      const id = String(request.account);
      const current = preferences.get(id) ?? defaultDirectory;
      if (request.generation !== current.generation) throw Error("mail_directory_changed");
      preferences.set(id, {
        current: typeof request.current === "string" ? request.current : current.current,
        collapsed: Array.isArray(request.collapsed) ? request.collapsed : current.collapsed,
        generation: current.generation,
      });
      return { saved: true };
    }
    throw Error("Unexpected local request");
  });
  return { invoke, preferences };
}

it.each(["gmail", "alibaba"] as const)("restores the %s directory and collapsed branches independently per saved account", async provider => {
  const isGmail = provider === "gmail";
  const directoryType = isGmail ? "Gmail label" : "IMAP folder";
  const entry = (id: string, path: string) => isGmail
    ? { id, name: path, type: "user" }
    : { id: path, name: path, delimiter: "/" };
  const root = entry("Label_12", "Projects");
  const archive = entry("Label_23", "Projects/Archive");
  const secondArchive = entry("Label_24", "Other/Archive");
  const account = (id: string, name: string) => ({ id, provider, address: name + "@example.test" });
  const first = account("first", "same");
  const second = account("second", "spare");
  let accounts = [first, second];
  const { invoke: local, preferences } = localMailWithPreferences(() => accounts);
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "credentialStatus") return { enabled: true, configured: false };
    if (request.kind === "cachedLabels" || request.kind === "cachedFolders") return [root, archive, secondArchive];
    if (request.kind === "cachedPage") {
      const directory = request[isGmail ? "label" : "folder"] ?? "INBOX";
      const msg = { id: "same-message", uid: 8, subject: directory + " for " + request.accountId, from: "", date: "", snippet: "", sender: "", replyTo: "" };
      return isGmail ? { items: [msg], nextCursor: null } : { uidValidity: 2, messages: [msg], next: null };
    }
    if (request.kind === "cachedBody") return { id: "same-message", summary: { uid: 8 }, plainText: "Offline mail", text: "Offline mail" };
    throw Error("Unexpected provider operation");
  });
  const mount = () => render(<Mail invoke={local as Invoke}
    gmailTransport={isGmail ? remote as Invoke : undefined} transport={isGmail ? undefined : remote as Invoke} />);
  const button = (name: string) => screen.findByRole("button", { name });
  const target = () => screen.getByRole("combobox", { name: directoryType });
  const choose = (id: string) => fireEvent.change(target(), { target: { value: id } });
  const activate = (id: string) => fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: id } });

  let app = mount();
  await button("INBOX for first");
  choose(archive.id);
  await button(archive.id + " for first");
  const close = await button("Collapse Projects");
  close.focus();
  fireEvent.click(close);
  expect(await button("Expand Projects")).toBe(close);
  expect(document.activeElement).toBe(close);

  activate(second.id);
  await button("INBOX for second");
  expect(await button("Collapse Projects")).toBeTruthy();
  choose(secondArchive.id);
  await button(secondArchive.id + " for second");
  await waitFor(() => expect(preferences.get(first.id)).toEqual({ current: archive.id, collapsed: [root.id], generation: 0 }));
  await waitFor(() => expect(preferences.get(second.id)?.current).toBe(secondArchive.id));

  app.unmount();
  app = mount();
  const restored = await button(archive.id + " for first");
  expect(target()).toHaveProperty("value", archive.id);
  expect(await button("Expand Projects")).toHaveProperty("ariaExpanded", "false");
  fireEvent.click(await button("Expand Projects"));
  expect(screen.getByRole("button", { name: archive.name, current: "page" })).toBeTruthy();
  fireEvent.click(restored);
  await screen.findByText("Offline mail");
  fireEvent.click(screen.getByRole("button", { name: "Back to message list" }));
  expect(document.activeElement).toBe(restored);

  activate(second.id);
  await button(secondArchive.id + " for second");
  expect(target()).toHaveProperty("value", secondArchive.id);
  expect(await button("Collapse Projects")).toBeTruthy();

  // Removing an account and re-adding the same address yields a different host ID.
  accounts = [account("replacement", "same"), second];
  app.unmount();
  mount();
  await button("INBOX for replacement");
  expect(await button("Collapse Projects")).toBeTruthy();
  expect(target()).toHaveProperty("value", "INBOX");
  expect(remote.mock.calls.every(([request]) =>
    ["status", "credentialStatus", "cachedLabels", "cachedFolders", "cachedPage", "cachedBody"].includes(String(request.kind)))).toBe(true);
});

it.each(["gmail", "alibaba"] as const)("falls back to Inbox when the saved %s folder has no directory entry or cached page", async provider => {
  const isGmail = provider === "gmail";
  const folderField = isGmail ? "label" : "folder";
  const id = "mailbox";
  const folder = { id: isGmail ? "Label_12" : "Archive", name: "Archive" };
  let removed = false;
  const { invoke: local, preferences } = localMailWithPreferences(() => [{ id, provider, address: "synthetic@example.test" }]);
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "credentialStatus") return { configured: false, enabled: true };
    if (request.kind === "cachedLabels" || request.kind === "cachedFolders") return removed ? [] : [folder];
    if (request.kind === "cachedPage") {
      const archive = request[folderField] === folder.id;
      if (removed && archive) {
        if (isGmail) return null;
        throw Error("mail_cache_empty");
      }
      const message = { id: "mail", uid: 1, subject: archive ? "Archived mail" : "Inbox mail" };
      return isGmail ? { items: [message], nextCursor: null } : { uidValidity: 1, messages: [message], next: null };
    }
    throw Error("Unexpected provider operation");
  });
  const mount = () => render(<Mail invoke={local as Invoke}
    gmailTransport={isGmail ? remote as Invoke : undefined} transport={isGmail ? undefined : remote as Invoke} />);
  const app = mount();
  await screen.findByRole("button", { name: "Inbox mail" });
  fireEvent.click(screen.getByRole("button", { name: "Archive" }));
  await screen.findByRole("button", { name: "Archived mail" });
  await waitFor(() => expect(preferences.get(id)?.current).toBe(folder.id));
  app.unmount();

  removed = true;
  const reopened = mount();
  await screen.findByRole("button", { name: "Inbox mail" });
  expect(screen.getByRole("button", { name: "Inbox", current: "page" })).toBeTruthy();
  await waitFor(() => expect(preferences.get(id)?.current).toBe("INBOX"));
  reopened.unmount();

  remote.mockClear();
  mount();
  await screen.findByRole("button", { name: "Inbox mail" });
  expect(remote.mock.calls.filter(([request]) => request.kind === "cachedPage").map(([request]) => request[folderField] ?? "INBOX")).toEqual(["INBOX"]);
});

it.each(["gmail", "alibaba"] as const)("filters only known unread %s rows in the current account and still opens cached mail", async provider => {
  const isGmail = provider === "gmail";
  const local = vi.fn(async (request: Record<string, unknown>) => request.kind === "accounts"
    ? ["first", "second"].map(id => ({ id, provider, address: id + "@example.test" })) : []);
  const entry = (number: number, subject: string, unread?: boolean) => ({
    id: "same-" + number, uid: number, subject, unread, from: "", sender: "", date: "", snippet: "",
  });
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "credentialStatus") return { enabled: true, configured: false };
    if (request.kind === "cachedLabels" || request.kind === "cachedFolders") return [];
    if (request.kind === "cachedPage") {
      const first = request.accountId === "first";
      const tail = Boolean(request.cursor);
      const messages = tail ? [entry(1, "Older confirmed unread", true)] : first
        ? [entry(8, "New subject", true), entry(7, "Prior subject", false), entry(6, "Legacy subject")]
        : [entry(8, "Same ID, different account", false), entry(6, "Other legacy subject")];
      return isGmail ? { items: messages, nextCursor: first || tail ? null : "older" }
        : { uidValidity: 2, messages, next: first || tail ? null : { uidValidity: 2, before: 6 } };
    }
    if (request.kind === "cachedBody") return { id: "same-8", summary: { uid: 8 }, plainText: "Saved unread body", text: "Saved unread body" };
    throw Error("Unexpected provider operation");
  });
  render(<Mail invoke={local as Invoke}
    gmailTransport={isGmail ? remote as Invoke : undefined} transport={isGmail ? undefined : remote as Invoke} />);
  const filter = await screen.findByRole("checkbox", { name: "Unread only" });
  const unread = screen.getByRole("button", { name: "New subject Unread" });
  expect(screen.getByRole("button", { name: "Prior subject Read" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Legacy subject" })).toBeTruthy();
  filter.focus();
  fireEvent.click(filter);
  expect(document.activeElement).toBe(filter);
  expect(screen.queryByRole("button", { name: "Prior subject Read" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Legacy subject" })).toBeNull();
  fireEvent.click(unread);
  await screen.findByText("Saved unread body");
  fireEvent.click(screen.getByRole("button", { name: "Back to message list" }));
  expect(document.activeElement).toBe(unread);
  expect(unread.textContent).toContain("Unread");

  fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: "second" } });
  await screen.findByRole("button", { name: "Same ID, different account Read" });
  const second = screen.getByRole("checkbox", { name: "Unread only" });
  expect(second).toHaveProperty("checked", false);
  fireEvent.click(second);
  await screen.findByText("No known unread messages loaded.");
  fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));
  await screen.findByRole("button", { name: "Older confirmed unread Unread" });
  expect(screen.queryByRole("button", { name: "Other legacy subject" })).toBeNull();
  expect(remote.mock.calls.every(([request]) =>
    ["status", "credentialStatus", "cachedLabels", "cachedFolders", "cachedPage", "cachedBody"].includes(String(request.kind)))).toBe(true);
});

it.each(["gmail", "alibaba"] as const)("updates the loaded %s inbox count and filter from the search reader", async provider => {
  setLocale("en");
  const gmail = provider === "gmail";
  const account = { id: "a", provider, address: "a@example.test" };
  const row = { id: "7", uid: 7, subject: "Incoming invoice", unread: true, sender: "", from: "", snippet: "", date: "" };
  const local = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "accounts") return [account];
    if (r.kind === "search") return { items: [{ ...row, account: "a", address: account.address, provider, epoch: gmail ? null : 8 }], more: false };
    return [];
  });
  const remote = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "cachedPage") return gmail ? { items: [row], nextCursor: null } : { uidValidity: 8, messages: [row], next: null };
    if (r.kind === "cachedLabels" || r.kind === "cachedFolders") return [];
    if (r.kind === "status") return { connected: true, read: true, modify: true };
    if (r.kind === "credentialStatus") return { enabled: true, configured: true };
    if (r.kind === "cachedBody") return { plainText: "Invoice text", text: "Invoice text" };
    if (r.kind === "modifyMessages" || r.kind === "setRead") return { completed: [gmail ? "7" : 7], incomplete: [], unknown: [], error: null };
    throw Error("Unexpected provider operation");
  });
  render(<Mail invoke={local as Invoke} gmailTransport={gmail ? remote as Invoke : undefined} transport={gmail ? undefined : remote as Invoke} />);
  fireEvent.click(await screen.findByRole("checkbox", { name: "Unread only" }));
  const inbox = screen.getByRole("button", { name: "Inbox", current: "page" });
  expect(inbox.getAttribute("aria-description")).toBe("1 confirmed unread in loaded messages");
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "invoice" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  const search = within(screen.getByRole("group", { name: "Search cached inboxes" }));
  fireEvent.click(await search.findByRole("button", { name: /Incoming invoice/ }));
  fireEvent.click(await search.findByRole("button", { name: "Mark as read" }));
  await screen.findByText("No known unread messages loaded.");
  expect(inbox.getAttribute("aria-description")).toBe("0 confirmed unread in loaded messages");
  expect(search.getByText("Invoice text")).toBeTruthy();
  expect(remote.mock.calls.filter(([r]) => r.kind === "cachedPage")).toHaveLength(1);
});

it("keeps the sidebar outside the inbox and remembers the reading split after reopening", async () => {
  const navigation = document.createElement("aside");
  document.body.append(navigation);
  const layoutKey = "studio.mail.readingLayout";
  const previousLayout = localStorage.getItem(layoutKey);
  localStorage.removeItem(layoutKey);
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [{ id: "fixture", provider: "gmail", address: "fixture@example.test" }];
    if (request.kind === "drafts") return [];
    if (request.kind === "readPreferences") return { autoDownloadMessageBody: false, pageSize: 20, showMessageSnippet: true };
    throw Error("Unexpected fixture request");
  });
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedLabels") return [{ id: "Label_5", name: "Reference", type: "user" }];
    if (request.kind === "cachedPage") return { items: [], nextCursor: null };
    throw Error("Unexpected fixture request");
  });
  const view = <Mail invoke={local as Invoke} preferencesTransport={local as Invoke}
    gmailTransport={gmail as Invoke} navigationTarget={navigation} />;
  try {
    const first = render(view);
    const tree = within(navigation);
    const reference = await tree.findByRole("button", { name: "Reference" });
    const inbox = await within(navigation).findByRole("button", { name: "Inbox" });
    expect(tree.getByRole("navigation", { name: "Mailbox accounts" })).toBeTruthy();
    expect(first.container.querySelector(".mail-account-tree")).toBeNull();
    inbox.focus();
    fireEvent.keyDown(inbox, { key: "ArrowDown" });
    expect(document.activeElement).toBe(reference);

    const layout = first.container.querySelector(".mail-workspace-inbox .mail-inbox-layout");
    fireEvent.click(await first.findByRole("button", { name: "Stacked mail panes" }));
    expect(layout?.getAttribute("data-reading-layout")).toBe("rows");
    expect(first.container.querySelector(".mail-workspace-inbox .mail-inbox-layout")).toBe(layout);
    expect(localStorage.getItem(layoutKey)).toBe("rows");
    first.unmount();

    const next = render(view);
    expect((await next.findByRole("button", { name: "Stacked mail panes" })).getAttribute("aria-pressed")).toBe("true");
    expect(next.container.querySelector(".mail-workspace-inbox .mail-inbox-layout")?.getAttribute("data-reading-layout")).toBe("rows");
    next.unmount();
  } finally {
    navigation.remove();
    if (previousLayout === null) localStorage.removeItem(layoutKey);
    else localStorage.setItem(layoutKey, previousLayout);
  }
});

it("moves keyboard focus only when resizing hides the focused mail control", () => {
  let resize: (() => void) | undefined;
  let compact = false;
  const visible = [{}] as unknown as DOMRectList;
  const hidden = [] as unknown as DOMRectList;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  try {
    const view = render(<>
      <button type="button">Outside mail</button>
      <MailInboxLayout directory={null}
        messages={open => <button type="button" onClick={event => open(event.currentTarget)}>Read cached message</button>}
        reader={<p>Unchanged cached body</p>} />
    </>);
    const reader = view.getByRole("region", { name: t("Reading pane") });
    const message = view.getByRole("button", { name: "Read cached message" });
    const back = view.getByRole("button", { name: t("Back to message list") });
    const layout = reader.parentElement as HTMLElement;
    vi.spyOn(layout, "getClientRects").mockReturnValue(visible);
    vi.spyOn(message, "getClientRects").mockImplementation(() => compact ? hidden : visible);
    vi.spyOn(back, "getClientRects").mockImplementation(() => compact ? visible : hidden);

    message.focus();
    fireEvent.click(message);
    expect(document.activeElement).toBe(message);
    compact = true;
    message.blur();
    act(() => resize?.());
    expect(document.activeElement).toBe(reader);
    expect(view.getByText("Unchanged cached body")).toBe(reader.querySelector("p"));

    back.focus();
    compact = false;
    back.blur();
    act(() => resize?.());
    expect(document.activeElement).toBe(reader);

    const outside = view.getByRole("button", { name: "Outside mail" });
    outside.focus();
    compact = true;
    act(() => resize?.());
    expect(document.activeElement).toBe(outside);
  } finally {
    cleanup();
    vi.unstubAllGlobals();
  }
});

it.each(["en", "zh-CN"] as const)("distinguishes the new message and drafts folder controls in %s", async locale => {
  setLocale(locale);
  const navigation = document.createElement("aside");
  document.body.append(navigation);
  const local = (async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [{ id: "fixture", provider: "gmail", address: "fixture@example.test" }];
    if (request.kind === "drafts") return [
      { id: "saved", revision: 1, recipient: "saved@example.test", subject: "Saved subject", body: "Saved text" } satisfies Draft,
    ];
    throw Error("Unexpected fixture request");
  }) as Invoke;
  try {
    const view = render(<Mail invoke={local} navigationTarget={navigation} />);
    const compose = await view.findByRole("button", { name: t("New") });
    const search = view.getByRole("button", { name: t("Search") });
    const folder = within(navigation).getByRole("button", { name: t("Local drafts folder") });
    expect(compose.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
    expect(search.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
    fireEvent.click(folder);
    fireEvent.click(view.getByRole("button", { name: "Saved subject" }));
    await waitFor(() => expect(view.getByLabelText(t("Mail subject"))).toHaveProperty("value", "Saved subject"));
    fireEvent.click(compose);
    await waitFor(() => expect(view.getByLabelText(t("Mail subject"))).toHaveProperty("value", ""));
    expect(document.activeElement).toBe(view.getByLabelText(t("Message body")));
    expect(view.getByRole("button", { name: "Saved subject" })).toBeTruthy();
    fireEvent.click(search);
    expect(document.activeElement).toBe(view.getByRole("searchbox", { name: t("Search cached mail") }));
  } finally {
    navigation.remove();
  }
});

it.each([
  { provider: "gmail", row: { id: "SPAM", name: "Junk mail", type: "system" }, expected: "junk" },
  { provider: "imap", row: { id: "Server-Spam", name: "Junk mail", specialUse: "junk" }, expected: "junk" },
  { provider: "gmail", row: { id: "Label_58", name: "Projects", type: "user" }, expected: "label" },
  { provider: "imap", row: { id: "Projects", name: "Projects" }, expected: "folder" },
] as const)("assigns $expected from $provider metadata without changing the selected folder or unread count", ({ provider, row, expected }) => {
  const choose = vi.fn();
  render(<MailboxDirectory directories={[row]} provider={provider} current={row.id} label="Folders" unreadCount={3} onSelect={choose} />);
  const folder = screen.getByRole("button", { name: row.name });
  expect(folder.querySelector("[data-mail-icon]")?.getAttribute("data-mail-icon")).toBe(expected);
  expect(folder.getAttribute("aria-current")).toBe("page");
  expect(folder.getAttribute("aria-description")).toBe("3 confirmed unread in loaded messages");
  expect(within(folder).getByText("3")).toBeTruthy();
  fireEvent.click(folder);
  expect(choose).toHaveBeenCalledWith(row.id, undefined);
});
