import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { CachedMailSearch } from "./CachedMailSearch";
import { Mail, type Invoke } from "./index";

afterEach(cleanup);

function inbox(gmail: boolean) {
  setLocale("en");
  const local = vi.fn(async (request: Record<string, unknown>) => request.kind === "accounts"
    ? ["first", "second"].map(id => ({ id, provider: gmail ? "gmail" : "alibaba", address: id + "@example.test" })) : []);
  const row = (uid: number, subject: string, unread: boolean, hasAttachments?: boolean) => ({
    uid, id: String(uid), subject, unread, hasAttachments, sender: "", from: "", date: "", snippet: "",
  });
  const transport = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "status": return { connected: false };
      case "credentialStatus": return { enabled: false, configured: false };
      case "cachedLabels": case "cachedFolders": return [{ id: "Archive", name: "Archive" }];
      case "cachedPage": {
        const other = request.accountId === "second" || request.folder === "Archive" || request.label === "Archive";
        const rows = request.cursor ? [row(1, "Older report", true, true)] : other
          ? [row(5, "Other account or folder", false, false)]
          : [row(5, "Report", true, true), row(4, "Agenda", false, true), row(3, "Notice", true, false), row(2, "Legacy", true)];
        return gmail ? { items: rows, nextCursor: request.cursor ? null : "older" }
          : { messages: rows, uidValidity: 3, next: request.cursor ? null : { uidValidity: 3, before: 2 } };
      }
      case "cachedBody": return { id: request.id, summary: { uid: request.uid }, text: "Original body", plainText: "Original body" };
      default: throw Error("Unexpected provider operation");
    }
  });
  render(<Mail invoke={local as Invoke} transport={gmail ? undefined : transport as Invoke}
    gmailTransport={gmail ? transport as Invoke : undefined} />);
  return { transport, local };
}

const attachments = "With attachments";
const results = "With attachments on this page";
const checkbox = (name: string) => screen.getByRole("checkbox", { name });
const button = (name: string | RegExp) => screen.getByRole("button", { name });

it.each(["gmail", "alibaba"])("combines loaded %s attachment and unread flags without opening or reselecting hidden rows", async provider => {
  const { transport, local } = inbox(provider === "gmail");
  const toggle = await screen.findByRole("checkbox", { name: attachments });
  fireEvent.click(button(/^Notice /));
  await screen.findByText("Original body");
  fireEvent.click(checkbox("Select message: Notice"));
  expect(checkbox("Select message: Notice")).toHaveProperty("checked", true);
  const calls = [transport.mock.calls.length, local.mock.calls.length];
  toggle.focus();
  fireEvent.click(toggle);
  expect(document.activeElement).toBe(toggle);
  expect(screen.getByText("2 of 4 loaded")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Notice / })).toBeNull();
  expect(screen.queryByText("Legacy")).toBeNull();
  expect(button(/^Agenda /)).toBeTruthy();
  expect(button(/^Report /)).toBeTruthy();
  expect(screen.getByText("Original body")).toBeTruthy();
  fireEvent.click(checkbox("Unread only"));
  expect(screen.getByText("1 of 4 loaded")).toBeTruthy();
  expect(screen.queryByText("Agenda")).toBeNull();
  expect(button(/^Report /)).toBeTruthy();
  fireEvent.click(toggle);
  expect(checkbox("Select message: Notice")).toHaveProperty("checked", false);
  expect(button(/^Legacy /)).toBeTruthy();
  expect([transport.mock.calls.length, local.mock.calls.length]).toEqual(calls);
});

it.each(["gmail", "alibaba"])("isolates %s filters, handles zero matches and retains the filter while loading older mail", async provider => {
  const { transport } = inbox(provider === "gmail");
  fireEvent.click(await screen.findByRole("checkbox", { name: attachments }));
  fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: "second" } });
  await screen.findByText("Other account or folder");
  expect(checkbox(attachments)).toHaveProperty("checked", false);
  fireEvent.click(checkbox(attachments));
  expect(screen.getByText("0 of 1 loaded")).toBeTruthy();
  expect(screen.getByText("No loaded messages match. Clear the filters to see all loaded mail.")).toBeTruthy();
  expect(screen.queryByText("Other account or folder")).toBeNull();
  fireEvent.click(button("Load older messages"));
  await screen.findByText("Older report");
  expect(checkbox(attachments)).toHaveProperty("checked", true);
  expect(screen.getByText("1 of 2 loaded")).toBeTruthy();
  expect(transport.mock.calls.filter(([request]) => request.kind === "cachedPage")).toHaveLength(3);
  fireEvent.click(checkbox(attachments));
  expect(screen.getByText("Other account or folder")).toBeTruthy();
});

it("keeps the full cached search page and cursor intact when viewing only attachment hits", async () => {
  setLocale("en");
  const accounts = [
    { id: "g", provider: "gmail", address: "writer@example.test" },
    { id: "a", provider: "alibaba", address: "editor@example.test" },
  ];
  const hit = (index: number, folder: string | null, hasAttachment?: boolean) => ({
    ...accounts[index], account: accounts[index].id, id: "7", subject: "Receipt", sender: "Lin",
    folder, epoch: folder ? 9 : null, hasAttachment,
  });
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    const items = request.offset === 40 ? [hit(1, "Sent", false)]
      : [hit(0, null, true), hit(1, "INBOX"), hit(1, "Archive", true)];
    return { items: items.filter(row => !request.account || row.account === request.account), more: request.offset !== 40 };
  });
  render(<CachedMailSearch accounts={accounts} current="g" observedReadAccess={new Map()} invoke={invoke as Invoke} />);
  const scope = screen.getByLabelText("Search scope");
  const input = screen.getByLabelText("Search cached mail");
  fireEvent.change(scope, { target: { value: "" } });
  fireEvent.change(input, { target: { value: "Receipt" } });
  fireEvent.click(button("Search"));
  const toggle = await screen.findByRole("checkbox", { name: results });
  fireEvent.click(toggle);
  expect(screen.getByText("Showing 2 of 3")).toBeTruthy();
  expect(button(/Receipt.*writer/)).toBeTruthy();
  expect(button(/Receipt.*Archive/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Receipt.*Inbox/ })).toBeNull();
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ kind: "search", account: null, query: "Receipt", offset: 0 });
  await act(async () => { fireEvent.click(button("Next")); });
  expect(screen.getByText("Showing 0 of 1")).toBeTruthy();
  expect(screen.getByText("No known attachments on this page. Uncheck the filter to see the full page.")).toBeTruthy();
  expect(screen.queryByText("No matching cached messages.")).toBeNull();
  expect(checkbox(results)).toHaveProperty("checked", true);
  fireEvent.click(checkbox(results));
  expect(button(/Receipt.*Sent/)).toBeTruthy();
  expect(invoke.mock.calls.map(([request]) => request.offset)).toEqual([0, 40]);
  fireEvent.click(checkbox(results));
  fireEvent.click(button("Previous"));
  await screen.findByText("Showing 2 of 3");
  fireEvent.change(scope, { target: { value: "a" } });
  fireEvent.click(button("Search"));
  expect(await screen.findByRole("checkbox", { name: results })).toHaveProperty("checked", false);
  expect(input).toHaveProperty("value", "Receipt");
  expect(screen.queryByRole("button", { name: /Receipt.*writer/ })).toBeNull();
  expect(invoke).toHaveBeenLastCalledWith({ kind: "search", account: "a", query: "Receipt", offset: 0 });
});

it.each(["gmail", "alibaba"])("keeps %s folder filtering local and includes a previously unknown attachment after reading", async provider => {
  const { transport } = inbox(provider === "gmail");
  const original = transport.getMockImplementation()!;
  transport.mockImplementation(async request => {
    const result = await original(request);
    if (request.kind !== "cachedBody") return result;
    return { ...result, attachments: [{ id: 0, name: "record.txt", size: 3, selection: "fixture" }] };
  });
  fireEvent.click(await screen.findByRole("button", { name: /^Legacy / }));
  await screen.findByText("Original body");
  fireEvent.click(checkbox(attachments));
  expect(button(/^Legacy .*Has attachments/)).toBeTruthy();
  expect(screen.getByText("3 of 4 loaded")).toBeTruthy();
  fireEvent.click(button("Archive"));
  await screen.findByText("Other account or folder");
  expect(checkbox(attachments)).toHaveProperty("checked", false);
  expect(screen.queryByText("Original body")).toBeNull();
  expect(transport.mock.calls.filter(([r]) => r.kind === "cachedBody")).toHaveLength(1);
});

it("learns the attachment flag only for the opened search hit, even with reused IMAP UIDs", async () => {
  setLocale("en");
  const account = { id: "one", provider: "alibaba", address: "one@example.test" };
  const row = { ...account, account: "one", id: "1", epoch: 7, subject: "Receipt", sender: "Lin" };
  const invoke = vi.fn(async () => ({ items: [
    { ...row, folder: "INBOX" }, { ...row, folder: "Archive" },
  ], more: false }));
  const transport = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "cachedFolders") return [{ id: "Archive", name: "Archive" }];
    if (r.kind === "cachedBody") return { text: "Saved body", attachments: [{ id: 0, name: "report.txt", size: 1 }] };
    throw Error("Unexpected operation");
  });
  render(<CachedMailSearch accounts={[account]} current={account.id} observedReadAccess={new Map()}
    invoke={invoke as Invoke} alibaba={transport as Invoke} />);
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "Receipt" } });
  fireEvent.click(button("Search"));
  const archived = await screen.findByRole("button", { name: /Receipt.*Archive/ });
  expect(screen.queryByRole("checkbox", { name: results })).toBeNull();
  fireEvent.click(archived);
  await screen.findByText("Saved body");
  fireEvent.click(checkbox(results));
  expect(screen.getByText("Showing 1 of 2")).toBeTruthy();
  expect(button(/Receipt.*Archive.*Attachments/)).toBe(archived);
  expect(screen.queryByRole("button", { name: /Receipt.*Inbox/ })).toBeNull();
  expect(screen.getByText("Saved body")).toBeTruthy();
  expect(invoke).toHaveBeenCalledOnce();
  await act(async () => { window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "one" })); });
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(screen.getByText("Showing 1 of 2")).toBeTruthy();
  expect(button(/Receipt.*Archive.*Attachments/)).toBe(archived);
  expect(transport.mock.calls.map(([request]) => request.kind)).toEqual(["cachedFolders", "cachedBody"]);
});

it.each(["gmail", "alibaba"])("uses the open %s body's attachments if a refreshed summary omits the flag", async provider => {
  setLocale("en");
  const gmail = provider === "gmail";
  const row = { id: "9", uid: 9, subject: "Report", from: "Lin", sender: "Lin", snippet: "", date: "" };
  const local = async (r: Record<string, unknown>) => r.kind === "accounts"
    ? [{ id: "fixture", provider, address: "fixture@example.test" }] : [];
  const transport = vi.fn(async (r: Record<string, unknown>) => {
    switch (r.kind) {
      case "status": return { connected: true, read: true, modify: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedLabels": case "cachedFolders": return [];
      case "cachedPage": case "list": case "sync":
        return gmail ? { items: [row], nextCursor: null } : { uidValidity: 8, messages: [row], next: null };
      case "cachedBody": return { ...row, summary: row, plainText: "Report body", text: "Report body",
        attachments: [{ id: 0, name: "report.txt", size: 3, selection: "fixture" }] };
      default: throw Error("Unexpected provider operation");
    }
  });
  render(<Mail invoke={local as Invoke} gmailTransport={gmail ? transport as Invoke : undefined}
    transport={gmail ? undefined : transport as Invoke} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Report / }));
  fireEvent.click(await screen.findByRole("checkbox", { name: attachments }));
  expect(screen.getByText("1 of 1 loaded")).toBeTruthy();
  fireEvent.click(checkbox("Select message: Report"));
  await act(async () => { fireEvent.click(button("Refresh from server")); });
  expect(transport.mock.calls.some(([r]) => r.kind === (gmail ? "list" : "sync"))).toBe(true);
  expect(screen.getByText("Report body")).toBeTruthy();
  expect(screen.getByText("1 of 1 loaded")).toBeTruthy();
  expect(checkbox("Select message: Report")).toHaveProperty("checked", true);
  expect(transport.mock.calls.filter(([r]) => r.kind === "cachedBody")).toHaveLength(1);
});
