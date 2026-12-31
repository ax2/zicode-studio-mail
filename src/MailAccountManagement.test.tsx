import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Draft, type Invoke, Mail } from "./index";
import type { MailAccount } from "./MailAccountManagement";
import { MailAttachmentBatch } from "./MailAttachmentBatch";
import { MailAttachments } from "./MailAttachments";

const first = "shared@example.test (Gmail)";
const second = "peer@example.test (Gmail)";
const alibaba = "shared@example.test (Alibaba Mail)";

function fixture(firstAddress = "shared@example.test") {
  let accounts: MailAccount[] = [
    { id: "gmail-a", address: firstAddress, provider: "gmail" },
    { id: "gmail-b", address: "peer@example.test", provider: "gmail", isDefault: true },
    { id: "ali-a", address: "shared@example.test", provider: "alibaba" },
  ];
  const drafts = new Map(accounts.map(({ id }) => [id, [{
    id: "same-draft", revision: 1, recipient: "", subject: `${id} draft`, body: "",
  }] as Draft[]]));
  const cache = new Map(accounts.map(({ id }) => [id, `${id} message`]));
  const connected = new Set(accounts.map(({ id }) => id));
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    const id = String(request.account);
    switch (request.kind) {
      case "accounts": return accounts.map(row => ({ ...row, draftCount: drafts.get(row.id)?.length ?? 0 }));
      case "drafts": return drafts.get(id) ?? [];
      case "updateAccount": {
        const displayName = String(request.displayName).trim();
        accounts = accounts.map(row => row.id === id ? { ...row, displayName } : row);
        return { displayName };
      }
      case "setDefaultAccount":
        accounts = accounts.map(row => ({ ...row, isDefault: row.id === id }));
        return null;
      case "removeAccount":
        if (drafts.get(id)?.length && !request.confirmDrafts) throw Error("mail_account_has_drafts");
        accounts = accounts.filter(row => row.id !== id);
        drafts.delete(id);
        cache.delete(id);
        return null;
      default: throw Error(`Unexpected local request ${request.kind}`);
    }
  });
  const provider = vi.fn(async (request: Record<string, unknown>): Promise<unknown> => {
    const id = String(request.accountId);
    switch (request.kind) {
      case "status": return { connected: connected.has(id), read: true, send: true };
      case "credentialStatus": return { enabled: true, configured: connected.has(id) };
      case "cachedLabels":
      case "cachedFolders": return [];
      case "cachedPage": {
        const subject = cache.get(id);
        return id === "ali-a"
          ? { uidValidity: 7, messages: subject ? [{ uid: 42, subject }] : [], next: null }
          : { items: subject ? [{ id: "42", subject }] : [], nextCursor: null };
      }
      case "disconnect":
      case "forgetPassword":
        connected.delete(id);
        if (request.clearCache) cache.delete(id);
        return { revoked: true, directoryGeneration: request.clearCache ? 1 : null };
      case "clearClient": return null;
      case "setPassword":
        connected.add(id);
        return { configured: true };
      default: throw Error(`Unexpected provider request ${request.kind}`);
    }
  });
  const props = { invoke: invoke as Invoke, gmailTransport: provider as Invoke, transport: provider as Invoke };
  return { props, invoke, provider, drafts, cache, connected };
}

function accountRow(name: string) {
  const row = screen.getByRole("button", { name: `Open mailbox ${name}` }).closest("li");
  if (!row) throw Error(`Missing account row ${name}`);
  return within(row);
}

function openOptions(row: ReturnType<typeof within>, label: "Account preferences" | "Disconnect or remove account") {
  const summary = row.getByText(label, { selector: "summary" });
  if (!summary.closest("details")?.open) fireEvent.click(summary);
  return summary;
}

async function manage() {
  await screen.findByRole("combobox", { name: "Mail account" });
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Manage mail accounts" }));
}

it("returns focus after a different mailbox loads and the settings button is enabled again", async () => {
  const mail = fixture();
  render(<Mail {...mail.props} />);
  await manage();
  const settings = screen.getByRole("button", { name: "Settings" });
  const open = accountRow(first).getByRole("button", { name: `Open mailbox ${first}` });
  open.focus();
  fireEvent.click(open);
  expect(settings.hasAttribute("disabled")).toBe(true);
  await screen.findByRole("button", { name: "gmail-a draft" });
  expect(document.activeElement).toBe(settings);
});

it.each(["inactive", "toolbar"] as const)("keeps focus outside mail on a late account authorization response (%s)", async mode => {
  const mail = fixture();
  mail.connected.delete("ali-a");
  let release!: () => void;
  const invoke: Invoke = async <T,>(request: Record<string, unknown>) => {
    if (request.kind === "drafts" && request.account === "ali-a") {
      await new Promise<void>(resolve => { release = resolve; });
    }
    return mail.props.invoke<T>(request);
  };
  const shell = (active: boolean) => <>
    <button type="button">Shell action</button>
    <Mail {...mail.props} invoke={invoke} workspaceActive={active} />
  </>;
  const view = render(shell(true));
  await manage();
  const authorize = await accountRow(alibaba).findByRole("button", { name: "Restore mail authorization" });
  authorize.focus();
  fireEvent.click(authorize);
  await waitFor(() => expect(release).toBeTypeOf("function"));
  expect(screen.getByRole("button", { name: "Back to mail" }).matches(":disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Settings" }).matches(":disabled")).toBe(true);
  view.rerender(shell(mode !== "inactive"));
  const external = screen.getByRole("button", { name: "Shell action" });
  external.focus();
  await act(async () => release());
  await screen.findByLabelText("Client password");
  expect(document.activeElement).toBe(external);
  if (mode === "inactive") expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
  view.rerender(shell(true));
  expect(screen.getAllByRole("button", { name: "Settings" })).toHaveLength(1);
  expect(document.activeElement).toBe(external);
});

beforeEach(() => setLocale("en"));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("edits the correct row, persists a different default and opens it on restart", async () => {
  const mail = fixture();
  const view = render(<Mail {...mail.props} />);
  expect((await screen.findByRole<HTMLSelectElement>("combobox", { name: "Mail account" })).value).toBe("gmail-b");
  expect(await screen.findByRole("button", { name: /gmail-b message/ })).toBeTruthy();
  await manage();
  const peer = accountRow(second);
  openOptions(peer, "Account preferences");
  expect(peer.getByText("Default sender")).toBeTruthy();
  expect(peer.getByRole<HTMLButtonElement>("button", { name: "Set as default" }).disabled).toBe(true);
  const shared = accountRow(first);
  expect(shared.getByText("shared@example.test").getAttribute("translate")).toBe("no");
  expect(await accountRow(alibaba).findByText("Client password saved")).toBeTruthy();
  expect(shared.getByText("1 unsent draft(s)")).toBeTruthy();

  openOptions(shared, "Account preferences");
  fireEvent.click(shared.getByRole("button", { name: "Edit display name" }));
  fireEvent.change(shared.getByLabelText("Account display name"), { target: { value: "  Work mail  " } });
  fireEvent.click(shared.getByRole("button", { name: "Save display name" }));
  await shared.findByText("Work mail");
  expect(accountRow(alibaba).queryByText("Work mail")).toBeNull();
  expect(mail.invoke).toHaveBeenCalledWith({ kind: "updateAccount", account: "gmail-a", displayName: "  Work mail  " });

  fireEvent.click(shared.getByRole("button", { name: "Set as default" }));
  await shared.findByText("Default sender");
  expect(peer.queryByText("Default sender")).toBeNull();
  expect(peer.getByRole("button", { name: `Open mailbox ${second}` }).getAttribute("aria-current")).toBe("true");
  view.unmount();
  render(<Mail {...mail.props} />);
  expect((await screen.findByRole<HTMLSelectElement>("combobox", { name: "Mail account" })).value).toBe("gmail-a");
  expect(screen.getByRole("button", { name: "gmail-a draft" })).toBeTruthy();
  expect(await screen.findByRole("button", { name: /gmail-a message/ })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /gmail-b message/ })).toBeNull();
});

it.each(["Remove account", "Disconnect and clear cache"])("waits for native confirmation before %s", async action => {
  const mail = fixture();
  let decide!: (value: boolean) => void;
  const decision = new Promise<boolean>(resolve => { decide = resolve; });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(decision as unknown as boolean);
  render(<Mail {...mail.props} />);
  await manage();
  const gmail = accountRow(first);
  const options = openOptions(gmail, "Disconnect or remove account");
  const button = gmail.getByRole("button", { name: action });
  button.focus();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(mail.provider.mock.calls.some(([request]) => request.kind === "disconnect")).toBe(false);
  await act(async () => decide(false));
  expect(document.activeElement).toBe(button);
  expect(options.closest("details")?.open).toBe(true);
  expect(mail.connected.has("gmail-a")).toBe(true);
  expect(gmail.getByText("1 unsent draft(s)")).toBeTruthy();
  expect(mail.provider.mock.calls.some(([request]) => request.kind === "disconnect")).toBe(false);
  expect(mail.invoke.mock.calls.some(([request]) => request.kind === "removeAccount")).toBe(false);
  expect(mail.cache.has("gmail-a")).toBe(true);
  expect(mail.drafts.has("gmail-a")).toBe(true);
});

it("disconnects either provider with the chosen cache policy and keeps drafts and peer authorization", async () => {
  const mail = fixture();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  render(<Mail {...mail.props} />);
  await manage();
  const gmail = accountRow(first);
  const options = openOptions(gmail, "Disconnect or remove account");
  await act(async () => { fireEvent.click(gmail.getByRole("button", { name: "Disconnect and clear cache" })); });
  expect(mail.provider.mock.calls.some(([request]) => request.kind === "disconnect")).toBe(false);
  fireEvent.click(gmail.getByRole("button", { name: "Disconnect and keep cache" }));
  await gmail.findByText("Mail authorization required");
  expect(mail.provider).toHaveBeenCalledWith({ kind: "disconnect", accountId: "gmail-a", clearCache: false });
  expect(mail.cache.has("gmail-a")).toBe(true);
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining(first));
  expect(options.closest("details")?.open).toBe(false);
  expect(gmail.getByText("Open the mailbox to access any cached messages and unsent drafts on this device.")).toBeTruthy();
  expect(gmail.getByRole("button", { name: "Restore mail authorization" })).toBeTruthy();

  const ali = accountRow(alibaba);
  openOptions(ali, "Disconnect or remove account");
  fireEvent.click(ali.getByRole("button", { name: "Disconnect and clear cache" }));
  await ali.findByText("Mail authorization required");
  expect(mail.provider).toHaveBeenCalledWith({ kind: "forgetPassword", accountId: "ali-a", clearCache: true });
  expect([...mail.cache.keys()]).toEqual(["gmail-a", "gmail-b"]);
  expect([...mail.drafts.keys()]).toEqual(["gmail-a", "gmail-b", "ali-a"]);
  expect(await accountRow(second).findByText("Reading and sending authorized")).toBeTruthy();
  fireEvent.click(ali.getByRole("button", { name: "Restore mail authorization" }));
  const password = await screen.findByLabelText("Client password");
  await waitFor(() => expect(document.activeElement?.hasAttribute("data-mail-authorization")).toBe(true));
  await waitFor(() => expect((password as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(password, { target: { value: "replacement-fixture-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Save client password" }));
  await screen.findByText("Client password saved on this device.");
  await manage();
  expect(await accountRow(alibaba).findByText("Client password saved")).toBeTruthy();
  expect(accountRow(first).getByText("Mail authorization required")).toBeTruthy();
});

it.each(["Disconnect and keep cache", "Disconnect and clear cache", "Remove account"])(
  "updates a failed attachment queue through account settings after %s", async action => {
    const mail = fixture();
    const keep = action === "Disconnect and keep cache";
    const batch = vi.fn().mockRejectedValueOnce(Error("mail_attachment_changed")).mockResolvedValue(null);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const ids = ["gmail-a", "ali-a"];
    render(<MailAttachmentBatch invoke={batch}>
      <Mail {...mail.props} />
      {ids.map(accountId => <MailAttachments key={accountId}
        message={accountId === "ali-a" ? { accountId, uidValidity: 7, uid: 42 } : { accountId, id: "42" }}
        invoke={mail.props.transport} items={[{ id: 1, name: "same.txt", size: 5, selection: accountId }]} />)}
    </MailAttachmentBatch>);
    await screen.findByRole("button", { name: "gmail-b draft" });
    for (const button of screen.getAllByRole("button", { name: "Queue attachment same.txt" })) fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Review queued attachments (2)" }));
    await screen.findByRole("button", { name: "Edit queue (2)" });
    await manage();
    const row = accountRow(first);
    openOptions(row, "Disconnect or remove account");
    await act(async () => { fireEvent.click(row.getByRole("button", { name: action })); });
    expect(mail.cache.has("gmail-a")).toBe(keep);
    fireEvent.click(screen.getByRole("button", { name: "Back to mail" }));
    expect(!!screen.queryByRole("button", { name: /Edit queue/ })).toBe(keep);
    expect(batch).toHaveBeenCalledTimes(1);
    const retry = keep ? "Choose folder" : "Review queued attachments (1)";
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: retry })); });
    expect(batch).toHaveBeenLastCalledWith({ kind: "prepare",
      items: (keep ? ids : ["ali-a"]).map(selection => ({ name: "same.txt", selection })) });
    expect(mail.provider.mock.calls.some(([r]) => r.kind === "downloadAttachment")).toBe(false);
  });

it("cancels account removal before disconnecting when a signature edit is kept", async () => {
  const mail = fixture();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true).mockReturnValue(false);
  render(<Mail {...mail.props} />);
  fireEvent.click(await screen.findByText("Email signatures", { exact: false, selector: "summary" }));
  fireEvent.change(screen.getByLabelText("New message signature"), { target: { value: "Pending edit" } });
  await manage();
  const peer = accountRow(second);
  openOptions(peer, "Disconnect or remove account");
  await act(async () => { fireEvent.click(peer.getByRole("button", { name: "Remove account" })); });
  expect(confirm).toHaveBeenLastCalledWith("Discard unsaved signature changes?");
  expect(mail.connected.has("gmail-b")).toBe(true);
  expect(mail.invoke.mock.calls.some(([request]) => request.kind === "removeAccount")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Back to mail" }));
  expect(screen.getByDisplayValue("Pending edit")).toBeTruthy();
});

it("keeps drafts and the account when removal cannot clear credentials, and allows a scoped retry", async () => {
  const mail = fixture();
  mail.drafts.set("gmail-b", []);
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true).mockReturnValueOnce(false).mockReturnValue(true);
  render(<Mail {...mail.props} />);
  await manage();
  const peer = accountRow(second);
  openOptions(peer, "Disconnect or remove account");
  mail.drafts.set("gmail-b", [{ id: "same-draft", revision: 1, body: "", recipient: "", subject: "Other window" }]);
  fireEvent.click(peer.getByRole("button", { name: "Remove account" }));
  await peer.findByText("This account has unsent drafts. Review them before removing the account.");
  expect(mail.provider.mock.calls.some(([request]) => request.kind === "disconnect")).toBe(false);
  expect(peer.getByText("1 unsent draft(s)")).toBeTruthy();
  await act(async () => { fireEvent.click(peer.getByRole("button", { name: "Remove account" })); });
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("permanently deletes 1 unsent local draft(s)"));
  expect(mail.cache.size).toBe(3);

  const original = mail.provider.getMockImplementation();
  mail.provider.mockImplementation(request => request.kind === "disconnect" && request.accountId === "gmail-b"
    ? Promise.reject(Error("gmail_credentials_unavailable")) : original?.(request) ?? Promise.resolve(null));
  fireEvent.click(peer.getByRole("button", { name: "Remove account" }));
  await peer.findByText("Could not clear saved credentials. The account was kept so you can retry.");
  expect(mail.provider).toHaveBeenCalledWith({ kind: "disconnect", accountId: "gmail-b", clearCache: false });
  expect(mail.provider).not.toHaveBeenCalledWith({ kind: "clearClient", accountId: "gmail-b" });
  expect(mail.invoke).not.toHaveBeenCalledWith({ kind: "removeAccount", account: "gmail-b", confirmDrafts: true });
  expect(mail.cache.size).toBe(3);
  expect(mail.drafts.get("gmail-b")).toHaveLength(1);

  if (!original) throw Error("Missing provider fixture");
  mail.provider.mockImplementation(original);
  fireEvent.click(peer.getByRole("button", { name: "Remove account" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: `Open mailbox ${second}` })).toBeNull());
  expect(mail.provider).toHaveBeenCalledWith({ kind: "clearClient", accountId: "gmail-b" });
  expect(mail.invoke).toHaveBeenCalledWith({ kind: "removeAccount", account: "gmail-b", confirmDrafts: true });
  expect(await screen.findByRole("heading", { name: "Mail account management" })).toBe(document.activeElement);
  expect([...mail.drafts.keys()]).toEqual(["gmail-a", "ali-a"]);
  expect([...mail.cache.keys()]).toEqual(["gmail-a", "ali-a"]);
  fireEvent.click(screen.getByRole("button", { name: "Back to mail" }));
  expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Mail account" }).value).toBe("gmail-a");
});

it("ignores an old status read after disconnect and a late mutation after the workspace changes", async () => {
  const mail = fixture();
  const next = fixture();
  const original = mail.provider.getMockImplementation();
  let finishStatus: (value: unknown) => void = () => {};
  let finishDisconnect: (value: unknown) => void = () => {};
  let delayedRead = false;
  mail.provider.mockImplementation(request => {
    if (request.kind === "status" && request.accountId === "gmail-a" && !delayedRead) {
      delayedRead = true;
      return new Promise(resolve => { finishStatus = resolve; });
    }
    if (request.kind === "forgetPassword") return new Promise(resolve => { finishDisconnect = resolve; });
    return original?.(request) ?? Promise.resolve(null);
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const view = render(<Mail {...mail.props} />);
  await manage();
  const gmail = accountRow(first);
  expect(gmail.getByText("Checking saved mail authorization…")).toBeTruthy();
  const options = openOptions(gmail, "Disconnect or remove account");
  fireEvent.click(gmail.getByRole("button", { name: "Disconnect and keep cache" }));
  await gmail.findByText("Mail authorization required");
  await act(async () => finishStatus({ connected: true, read: true, send: true }));
  expect(gmail.queryByText("Reading and sending authorized")).toBeNull();
  expect(await accountRow(second).findByText("Reading and sending authorized")).toBeTruthy();
  expect(options.closest("details")?.open).toBe(false);

  const ali = accountRow(alibaba);
  openOptions(ali, "Disconnect or remove account");
  await act(async () => { fireEvent.click(ali.getByRole("button", { name: "Disconnect and clear cache" })); });
  expect(mail.provider).toHaveBeenCalledWith({ kind: "forgetPassword", accountId: "ali-a", clearCache: true });
  view.rerender(<Mail {...next.props} />);
  await manage();
  await act(async () => finishDisconnect({ directoryGeneration: 10 }));
  expect(await accountRow(alibaba).findByText("Client password saved")).toBeTruthy();
  expect(screen.queryByText("Account disconnected on this device.")).toBeNull();
});

it("opens the same Gmail mailbox offline and retains its saved draft and cached message", async () => {
  const mail = fixture();
  mail.connected.delete("gmail-a");
  render(<Mail {...mail.props} />);
  await manage();
  const row = accountRow(first);
  const open = row.getByRole("button", { name: `Open mailbox ${first}` });
  expect(row.getByText("1 unsent draft(s)")).toBeTruthy();
  expect(await row.findByRole("button", { name: "Restore mail authorization" })).toBeTruthy();
  fireEvent.click(open);
  expect(await screen.findByRole("button", { name: /gmail-a message/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: "gmail-a draft" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "gmail-b draft" })).toBeNull();
  expect(mail.provider.mock.calls.some(([request]) => ["list", "sync", "connect", "send"].includes(String(request.kind)))).toBe(false);
});

it("opens the rename field with focus and Escape puts focus back without editing the account", async () => {
  const mail = fixture();
  render(<Mail {...mail.props} />);
  await manage();
  const row = accountRow(first);
  const summary = row.getByText("Account preferences", { selector: "summary" });
  const danger = row.getByText("Disconnect or remove account", { selector: "summary" });
  expect(summary.closest("details")?.open).toBe(false);
  expect(danger.closest("details")?.open).toBe(false);
  openOptions(row, "Account preferences");
  const edit = row.getByRole("button", { name: "Edit display name" });
  edit.focus();
  fireEvent.click(edit);
  const input = await row.findByLabelText("Account display name");
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: "New display name" } });
  for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
    expect(fireEvent.keyDown(input, { key: "Escape", ...ime })).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(row.getByLabelText("Account display name")).toHaveProperty("value", "New display name");
  }
  fireEvent.keyDown(input, { key: "Escape" });
  expect(document.activeElement).toBe(edit);
  expect(row.queryByLabelText("Account display name")).toBeNull();
  expect(mail.invoke.mock.calls.some(([request]) => request.kind === "updateAccount")).toBe(false);
});

it("renders the complete long email address and recovery copy in Chinese for the correct account", async () => {
  setLocale("zh-CN");
  const address = `${"a".repeat(63)}@${"b".repeat(63)}.example.test`;
  const mail = fixture(address);
  mail.connected.delete("gmail-a");
  render(<Mail {...mail.props} />);
  fireEvent.click(await screen.findByRole("button", { name: "设置" }));
  fireEvent.click(screen.getByRole("button", { name: "账号管理" }));
  const identity = await screen.findByText(address, { selector: ".mail-account-address" });
  const row = identity.closest("li");
  if (!row) throw Error("Missing Gmail account row");
  const scoped = within(row);
  expect(identity.getAttribute("translate")).toBe("no");
  expect(identity.textContent).toBe(address);
  expect(scoped.getByRole("button", { name: new RegExp(address.replace(/[.]/g, "\\.")) })).toBeTruthy();
  expect(await scoped.findByRole("button", { name: "恢复邮箱授权" })).toBeTruthy();
  expect(scoped.getByText("打开邮箱可查看本机已有的缓存邮件和未发送草稿。")).toBeTruthy();
});
