import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";
import type { MailAccount } from "./MailAccountManagement";
import { defaultDirectory, type MailDirectory } from "./mail-directory-state";

beforeEach(() => setLocale("en"));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLocale("en");
});

function fixture(unreadFlags?: readonly (boolean | undefined)[]) {
  const accounts: MailAccount[] = [
    { id: "personal", provider: "gmail", displayName: "Personal", address: "me@example.test", isDefault: true },
    { id: "team", provider: "alibaba", address: "team@example.test" },
  ];
  const archive = "Reference/Archive";
  const preferences = new Map<string, MailDirectory>();
  const local = vi.fn(async (request: Record<string, unknown>): Promise<unknown> => {
    if (request.kind === "accounts") return accounts.map(row => ({ ...row, directory: preferences.get(row.id) }));
    if (request.kind === "drafts") return [];
    if (request.kind === "readPreferences") return { autoDownloadMessageBody: true, pageSize: 20, showMessageSnippet: true };
    if (request.kind === "writeDirectoryPreferences") {
      const id = String(request.account);
      const saved = preferences.get(id) ?? defaultDirectory;
      preferences.set(id, {
        ...saved,
        ...(typeof request.current === "string" && { current: request.current }),
        ...(typeof request.expanded === "boolean" && { expanded: request.expanded }),
        ...(Array.isArray(request.collapsed) && { collapsed: request.collapsed }),
      });
      return { saved: true };
    }
    throw Error(`Unexpected local request: ${request.kind}`);
  });
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "status") return { connected: true, needsReconnect: true };
    if (request.kind === "cachedLabels") return [
      { id: "projects", name: "Projects", type: "user" },
      { id: "nested", name: "Projects/Client", type: "user" },
      { id: "TRASH", name: "Trash", type: "system" },
      { id: "SENT", name: "Sent", type: "system" },
    ];
    if (request.kind === "cachedPage") return {
      items: unreadFlags?.map((unread, index) => ({
        id: "same-" + index, subject: "Gmail fixture " + index, ...(unread !== undefined && { unread }),
      })) ?? [{ id: "same", subject: "Personal mail", unread: true }],
      nextCursor: null,
    };
    throw Error(`Unexpected Gmail request: ${request.kind}`);
  });
  const alibaba = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "credentialStatus") return { enabled: true, configured: false };
    if (request.kind === "cachedFolders") return [
      { id: "Projects", name: "Projects", delimiter: "/" },
      { id: "Projects/Archive", name: "Archive", delimiter: "/" },
      { id: archive, name: "Archive", delimiter: "/", specialUse: "archive" },
    ];
    if (request.kind === "cachedPage") return {
      uidValidity: 1,
      messages: unreadFlags?.map((unread, index) => ({
        uid: index + 1, subject: "Alibaba fixture " + index, ...(unread !== undefined && { unread }),
      })) ?? [{ uid: 1, subject: request.folder === archive ? "Team archive mail" : "Team inbox mail", unread: false }],
      next: null,
    };
    throw Error(`Unexpected Alibaba request: ${request.kind}`);
  });
  const mount = (navigationTarget?: HTMLElement) => render(<Mail invoke={local as Invoke}
    gmailTransport={gmail as Invoke} transport={alibaba as Invoke} navigationTarget={navigationTarget} />);
  return { mount, local, gmail, alibaba, preferences, archive };
}

it("expands accounts independently, exposes only cached folders and restores expansion on reopen", async () => {
  const mail = fixture();
  const app = mail.mount();
  const tree = within(await screen.findByRole("navigation", { name: "Mailbox accounts" }));
  const personal = await tree.findByRole("button", { name: "Open mailbox Personal (Gmail)", current: true });
  expect(within(personal).getByText("Default sender")).toBeTruthy();
  const inbox = tree.getByRole("button", { name: "Inbox", current: "page" });
  await waitFor(() => expect(inbox.getAttribute("aria-description")).toBe("1 confirmed unread in loaded messages"));
  expect(tree.getByText("Mail authorization needs attention")).toBeTruthy();
  const activeFolders = within(tree.getByRole("navigation", { name: "Mailbox folders" }));
  expect(activeFolders.getAllByRole("button").slice(0, 3).map(button => button.querySelector("span")?.textContent))
    .toEqual(["Inbox", "Sent", "Trash"]);
  expect(activeFolders.queryByRole("button", { name: "Drafts" })).toBeNull();
  expect(activeFolders.getByRole("button", { name: "Projects/Client" }).closest("ul")?.parentElement?.textContent).toContain("Projects");

  const team = tree.getByRole("button", { name: "Expand account team@example.test" });
  team.focus();
  fireEvent.keyDown(team, { key: "ArrowRight" });
  expect(team.ariaExpanded).toBe("true");
  await tree.findByRole("button", { name: `Archive ${mail.archive}` });
  await tree.findByText("Mail authorization required");
  expect(mail.alibaba).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "cachedPage" }));
  await waitFor(() => expect(mail.preferences.get("team")?.expanded).toBe(true));
  fireEvent.keyDown(team, { key: "ArrowDown" });
  expect(document.activeElement).toBe(tree.getByRole("button", { name: "Open mailbox team@example.test (Alibaba Mail)" }));
  fireEvent.keyDown(team, { key: "ArrowLeft" });
  expect(team.ariaExpanded).toBe("false");
  expect(tree.queryByRole("button", { name: `Archive ${mail.archive}` })).toBeNull();
  await waitFor(() => expect(mail.preferences.get("team")?.expanded).toBe(false));
  fireEvent.click(team);
  await waitFor(() => expect(mail.preferences.get("team")?.expanded).toBe(true));
  app.unmount();

  mail.mount();
  const restored = within(await screen.findByRole("navigation", { name: "Mailbox accounts" }));
  expect(restored.getByRole("button", { name: "Collapse account team@example.test" }).ariaExpanded).toBe("true");
  await restored.findByRole("button", { name: `Archive ${mail.archive}` });
});

it("navigates active Portal folders and saved inactive folders with the same keyboard controls", async () => {
  const mail = fixture();
  const app = mail.mount();
  const tree = within(await screen.findByRole("navigation", { name: "Mailbox accounts" }));
  fireEvent.click(await tree.findByRole("button", { name: "Open mailbox team@example.test (Alibaba Mail)" }));
  const teamMessage = await screen.findByRole("button", { name: "Team inbox mail Read" });
  const active = within(tree.getByRole("navigation", { name: "Mailbox folders" }));
  const projectsToggle = await active.findByRole("button", { name: "Collapse Projects" });
  const projects = active.getByRole("button", { name: "Projects" });
  projectsToggle.focus();
  fireEvent.keyDown(projectsToggle, { key: "ArrowLeft" });
  expect(projectsToggle.ariaExpanded).toBe("false");
  expect(active.queryByRole("button", { name: "Archive Projects/Archive" })).toBeNull();
  await waitFor(() => expect(mail.preferences.get("team")?.collapsed).toEqual(["Projects"]));

  fireEvent.keyDown(projectsToggle, { key: "ArrowDown" });
  expect(document.activeElement).toBe(projects);
  fireEvent.keyDown(projects, { key: "ArrowUp" });
  expect(document.activeElement).toBe(projectsToggle);
  fireEvent.keyDown(projectsToggle, { key: "Home" });
  const first = tree.getByRole("button", { name: /account Personal$/ });
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: "End" });
  expect(document.activeElement).toBe(projects);

  const nonTreeControls = [teamMessage, screen.getByRole("textbox", { name: "Mail subject" }),
    tree.getByRole("combobox", { name: "Mail account" }), active.getByRole("combobox", { name: "IMAP folder" })];
  for (const control of nonTreeControls) {
    control.focus();
    expect(fireEvent.keyDown(control, { key: "Home" })).toBe(true);
    expect(document.activeElement).toBe(control);
  }
  expect(fireEvent.keyDown(projectsToggle, { key: "Enter" })).toBe(true);

  app.unmount();
  mail.mount();
  const restoredTree = within(await screen.findByRole("navigation", { name: "Mailbox accounts" }));
  const team = await restoredTree.findByRole("button", { name: "Open mailbox team@example.test (Alibaba Mail)" });
  fireEvent.click(team);
  await screen.findByRole("button", { name: "Team inbox mail Read" });
  const restoredFolders = within(restoredTree.getByRole("navigation", { name: "Mailbox folders" }));
  const restored = await restoredFolders.findByRole("button", { name: "Expand Projects" });
  restored.focus();
  fireEvent.keyDown(restored, { key: "ArrowRight" });
  expect(restored.ariaExpanded).toBe("true");
  expect(restoredFolders.getByRole("button", { name: "Archive Projects/Archive" })).toBeTruthy();

  fireEvent.click(restoredTree.getByRole("button", { name: "Open mailbox Personal (Gmail)" }));
  await screen.findByRole("button", { name: "Personal mail Unread" });
  const teamRow = team.closest("li");
  if (!teamRow) throw new Error("Missing team mailbox row");
  const inactive = within(teamRow);
  fireEvent.click(inactive.getByRole("button", { name: "Expand account team@example.test" }));
  const inactiveToggle = await inactive.findByRole("button", { name: "Collapse Projects" });
  const clicked = vi.spyOn(inactiveToggle, "click");
  inactiveToggle.focus();
  fireEvent.keyDown(inactiveToggle, { key: "ArrowLeft" });
  expect(inactiveToggle.ariaExpanded).toBe("false");
  expect(clicked).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(inactiveToggle, { key: "ArrowRight" });
  expect(inactiveToggle.ariaExpanded).toBe("true");
  expect(clicked).toHaveBeenCalledTimes(2);
});

it.each(["stay", "before switch", "before paint", "deactivate", "switch back", "unmount"])("reveals the active account after the folder portal mounts (focus: %s)", async move => {
  const mail = fixture();
  const navigation = document.createElement("aside");
  document.body.append(navigation);
  try {
    const view = mail.mount(navigation);
    await screen.findByRole("button", { name: "Personal mail Unread" });
    const tree = within(navigation);
    const account = tree.getByRole("button", { name: "Open mailbox team@example.test (Alibaba Mail)" });
    const drafts = tree.getByRole("button", { name: "Local drafts folder" });
    const reveal = vi.fn();
    account.scrollIntoView = reveal;
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    account.focus();
    await act(async () => {
      fireEvent.click(account);
      if (move === "before switch") drafts.focus();
    });
    expect(account.ariaCurrent).toBe("true");
    expect(reveal).not.toHaveBeenCalled();
    if (move === "before paint") drafts.focus();
    if (move === "deactivate" || move === "switch back") {
      const props = { invoke: mail.local as Invoke, gmailTransport: mail.gmail as Invoke,
        transport: mail.alibaba as Invoke, navigationTarget: navigation };
      view.rerender(<Mail {...props} workspaceActive={false} />);
      if (move === "switch back") view.rerender(<Mail {...props} />);
    }
    if (move === "unmount") view.unmount();
    act(() => { vi.advanceTimersToNextFrame(); });
    if (move === "stay") expect(document.activeElement).toBe(account);
    if (move.startsWith("before")) expect(document.activeElement).toBe(drafts);
    if (move === "stay") expect(reveal).toHaveBeenCalledExactlyOnceWith({ block: "nearest", inline: "nearest" });
    else expect(reveal).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    navigation.remove();
  }
});

it("honors draft confirmation on either account or folder switch and keeps the stable folder ID", async () => {
  const mail = fixture();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  mail.mount();
  await screen.findByRole("button", { name: "Personal mail Unread" });
  const tree = within(screen.getByRole("navigation", { name: "Mailbox accounts" }));
  const team = tree.getByRole("button", { name: "Open mailbox team@example.test (Alibaba Mail)" });
  const subject = screen.getByRole("textbox", { name: "Mail subject" });
  fireEvent.change(subject, { target: { value: "Unsaved subject" } });
  const reveal = vi.fn();
  team.scrollIntoView = reveal;
  team.focus();
  await act(async () => fireEvent.click(team));
  expect(reveal).not.toHaveBeenCalled();
  expect(confirm).toHaveBeenCalledWith("Discard unsaved draft changes?");
  expect(subject).toHaveProperty("value", "Unsaved subject");
  expect(document.activeElement).toBe(team);
  expect(mail.local).not.toHaveBeenCalledWith({ kind: "drafts", account: "team" });

  fireEvent.click(tree.getByRole("button", { name: "Expand account team@example.test" }));
  const folder = await tree.findByRole("button", { name: `Archive ${mail.archive}` });
  folder.focus();
  await act(async () => fireEvent.click(folder));
  await screen.findByRole("button", { name: "Team archive mail Read" });
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(team.ariaCurrent).toBe("true");
  expect(document.activeElement).toBe(team);
  expect(subject).toHaveProperty("value", "");
  expect(mail.preferences.get("team")?.current).toBe(mail.archive);
  expect(tree.getByRole("button", { name: `Archive ${mail.archive}`, current: "page" }).getAttribute("aria-description"))
    .toBe("0 confirmed unread in loaded messages");
});

it("does not switch from the tree while a draft operation blocks account changes", async () => {
  const mail = fixture();
  const local = mail.local.getMockImplementation();
  let finishSave: (draft: unknown) => void = () => {};
  const save = new Promise(resolve => { finishSave = resolve; });
  mail.local.mockImplementation(request => request.kind === "save" ? save : local?.(request) ?? Promise.resolve(null));
  mail.mount();
  await screen.findByRole("button", { name: "Personal mail Unread" });
  fireEvent.change(screen.getByRole("textbox", { name: "Mail subject" }), { target: { value: "Draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  const other = screen.getByRole("button", { name: "Open mailbox team@example.test (Alibaba Mail)" });
  expect(other.ariaDisabled).toBe("true");
  fireEvent.click(other);
  expect(mail.local).not.toHaveBeenCalledWith({ kind: "drafts", account: "team" });
  await act(async () => finishSave({ id: "saved", revision: 1 }));
  fireEvent.click(other);
  await screen.findByRole("button", { name: "Team inbox mail Read" });
});

it.each(["Local drafts folder", "New"])("marks only the visible folder after opening %s", async action => {
  const mail = fixture();
  const navigation = document.createElement("aside");
  document.body.append(navigation);
  try {
    mail.mount(navigation);
    const tree = within(navigation);
    const inbox = await tree.findByRole("button", { name: "Inbox", current: "page" });
    const drafts = tree.getByRole("button", { name: "Local drafts folder" });
    const unread = "1 confirmed unread in loaded messages";
    await waitFor(() => expect(inbox.getAttribute("aria-description")).toBe(unread));
    const reads = () => mail.gmail.mock.calls.filter(([r]) => r.kind === "cachedPage" || r.kind === "list").length;
    const initial = reads();
    await act(async () => fireEvent.click(action === "New" ? screen.getByRole("button", { name: action }) : drafts));
    expect(inbox.hasAttribute("aria-current")).toBe(false);
    expect(inbox.getAttribute("aria-description")).toBe(unread);
    expect(tree.getByRole("button", { current: "page" })).toBe(drafts);
    expect(tree.getByRole("button", { name: "Open mailbox Personal (Gmail)", current: true })).toBeTruthy();
    const body = screen.getByRole("textbox", { name: "Message body" });
    fireEvent.change(body, { target: { value: "In progress" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(tree.queryByRole("button", { current: "page" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close mail search" }));
    expect(tree.getByRole("button", { current: "page" })).toBe(drafts);
    expect(body).toHaveProperty("value", "In progress");
    expect(mail.preferences.size).toBe(0);
    expect(reads()).toBe(initial);
    await act(async () => fireEvent.click(inbox));
    expect(tree.getByRole("button", { current: "page" })).toBe(inbox);
    expect(drafts.hasAttribute("aria-current")).toBe(false);
    fireEvent.click(drafts);
    expect(screen.getByRole("textbox", { name: "Message body" })).toHaveProperty("value", "In progress");
    await act(async () => fireEvent.click(tree.getByRole("button", { name: "Sent" })));
    expect(tree.getByRole("button", { current: "page" })).toBe(tree.getByRole("button", { name: "Sent" }));
  } finally {
    navigation.remove();
  }
});

it("renders account actions and folder badges in Chinese", async () => {
  setLocale("zh-CN");
  fixture().mount();
  const tree = within(await screen.findByRole("navigation", { name: "邮箱账号" }));
  expect(tree.getByRole("button", { name: "折叠账号 Personal" }).ariaExpanded).toBe("true");
  expect(within(tree.getByRole("button", { name: "打开邮箱 Personal（Gmail 邮箱）" })).getByText("默认")).toBeTruthy();
  const inbox = await tree.findByRole("button", { name: "收件箱" });
  await waitFor(() => expect(inbox.getAttribute("aria-description")).toBe("已加载的邮件中已确认 1 封未读"));
  expect(tree.getByRole("combobox", { name: "当前邮箱" })).toHaveProperty("value", "personal");
});

it.each([
  { flags: [undefined, undefined], description: null },
  { flags: [false, undefined], description: null },
  { flags: [false, false], description: "0 confirmed unread in loaded messages" },
  { flags: [true, undefined], description: "1 confirmed unread in loaded messages" },
])("announces only confirmed counts for $flags in both accounts", async ({ flags, description }) => {
  fixture(flags).mount();
  const tree = within(await screen.findByRole("navigation", { name: "Mailbox accounts" }));
  await screen.findByRole("button", { name: /^Gmail fixture 0/ });
  function expectCount(picker: string) {
    const folder = tree.getByRole("button", { name: "Inbox", current: "page" });
    expect(folder.getAttribute("aria-description")).toBe(description);
    expect(folder.querySelector(".mail-directory-unread")?.getAttribute("title") ?? null).toBe(description);
    expect(screen.getByRole("combobox", { name: picker }).getAttribute("aria-description")).toBe(description);
  }
  expectCount("Gmail label");

  fireEvent.click(tree.getByRole("button", { name: "Open mailbox team@example.test (Alibaba Mail)" }));
  await screen.findByRole("button", { name: /^Alibaba fixture 0/ });
  expectCount("IMAP folder");
});
