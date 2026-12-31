import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CachedMailSearch } from "./CachedMailSearch";
import { Mail, type Invoke } from "./index";

const inbox = { id: "INBOX", name: "Inbox" };
const saved = { id: "work", name: "Work", type: "user" };
const wrong = { id: "elsewhere", name: "Other account folder", account: "a", accountId: "b" };
const updated = { ...saved, name: "Reports" };
const retry = "Retry saved labels or folders";
const canLeave = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const click = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); };
const accounts = [
  { id: "a", address: "one@example.test", provider: "alibaba", isDefault: true },
  { id: "b", address: "two@example.test", provider: "gmail" },
];
const hosts = [
  { provider: "alibaba", cached: "cachedFolders", refresh: "Refresh folder list", filter: "Search IMAP folder" },
  { provider: "gmail", cached: "cachedLabels", refresh: "Refresh Gmail labels", filter: "Search Gmail label" },
];

beforeEach(() => setLocale("en"));
afterEach(cleanup);

function mailbox(provider: string, initial: unknown = [inbox, saved]) {
  const rows = vi.fn<() => Promise<unknown>>().mockResolvedValue(initial);
  const local = vi.fn(async request => request.kind === "accounts"
    ? accounts.map(a => ({ ...a, isDefault: a.provider === provider })) : []);
  const remote = vi.fn(async request => {
    switch (request.kind) {
      case "status": return { connected: false };
      case "credentialStatus": return { enabled: false, configured: false };
      case "cachedPage": return null;
      case "cachedLabels":
      case "cachedFolders":
      case "labels":
      case "folders": return rows();
      default: throw Error("Unexpected request");
    }
  });
  render(<Mail isolated invoke={local as Invoke} transport={remote as Invoke} gmailTransport={remote as Invoke} />);
  return { rows, local, remote };
}

it("isolates an inactive account's directory failure from an unsaved draft", async () => {
  const { rows, local, remote } = mailbox("alibaba");
  const tree = within(await screen.findByRole("navigation", { name: "Mailbox accounts" }));
  await tree.findByRole("button", { name: "Work" });
  const body = screen.getByLabelText("Message body");
  fireEvent.change(body, { target: { value: "Keep my draft" } });
  const before = remote.mock.calls.length;
  rows.mockResolvedValueOnce([inbox, wrong]).mockResolvedValueOnce([inbox, updated]);
  await click("Expand account two@example.test");
  expect(tree.queryByRole("button", { name: wrong.name })).toBeNull();
  await click(retry);
  expect(tree.getByRole("button", { name: "Reports" })).toBeTruthy();
  expect(screen.getByLabelText("Message body")).toBe(body);
  expect(body).toHaveProperty("value", "Keep my draft");
  expect(canLeave()).toBe(false);
  expect(remote.mock.calls.slice(before)).toEqual([
    [{ kind: "cachedLabels", accountId: "b" }], [{ kind: "status", accountId: "b" }],
    [{ kind: "cachedLabels", accountId: "b" }],
  ]);
  expect(local.mock.calls.some(([q]) => q.kind === "save")).toBe(false);
});

it.each(hosts)("preserves the last trusted $provider directory through a rejected refresh", async ({ provider, refresh }) => {
  const { rows } = mailbox(provider);
  const tree = within(await screen.findByRole("navigation", { name: "Mailbox accounts" }));
  await tree.findByRole("button", { name: "Work" });
  rows.mockResolvedValueOnce([inbox, wrong]).mockResolvedValueOnce([inbox, updated]);
  await click(refresh);
  expect(tree.getByRole("button", { name: "Work" })).toBeTruthy();
  expect(tree.queryByRole("button", { name: wrong.name })).toBeNull();
  expect(screen.getByText("The folder list could not be verified. Refresh it again.")).toBeTruthy();
  await click(refresh);
  expect(tree.getByRole("button", { name: "Reports" })).toBeTruthy();
  expect(tree.queryByRole("button", { name: "Work" })).toBeNull();
});

it.each(hosts)("retains the $provider search selection and criteria while retrying locally", async ({ provider, cached, filter }) => {
  const local = vi.fn(async () => ({ views: [] }));
  const directory = vi.fn().mockResolvedValueOnce([saved]).mockResolvedValueOnce([wrong])
    .mockResolvedValueOnce([updated]);
  render(<CachedMailSearch observedReadAccess={new Map()} accounts={[{ ...accounts[0], provider }]} current="a"
    invoke={local as Invoke} gmail={directory} alibaba={directory} />);
  await screen.findByText("Work");
  const select = screen.getByLabelText(filter);
  fireEvent.change(select, { target: { value: saved.id } });
  await click("Filters and saved searches");
  const sender = screen.getByLabelText("Filter by sender");
  fireEvent.change(sender, { target: { value: "Lin" } });
  await act(async () => { window.dispatchEvent(new CustomEvent("studio-mail-directory-updated", { detail: "a" })); });
  expect(select).toHaveProperty("value", saved.id);
  expect(sender).toHaveProperty("value", "Lin");
  expect(screen.queryByText(wrong.name)).toBeNull();
  await click(retry);
  expect(screen.getByText("Reports")).toBeTruthy();
  expect(select).toHaveProperty("value", saved.id);
  expect(directory.mock.calls).toEqual(Array(3).fill([{ kind: cached, accountId: "a" }]));
  expect(local).toHaveBeenCalledExactlyOnceWith({ kind: "searchViews", account: "a", action: { kind: "list" } });
});

it.each(hosts)("retries an invalid initial $provider list without leaving the inbox", async ({ provider, cached }) => {
  const { rows, remote } = mailbox(provider, [inbox, null]);
  const tree = within(await screen.findByRole("navigation", { name: "Mailbox accounts" }));
  const name = provider === "gmail" ? "Retry saved Gmail labels" : "Retry saved IMAP folders";
  const button = await tree.findByRole("button", { name });
  const before = remote.mock.calls.length;
  rows.mockResolvedValue([inbox, updated]);
  await act(async () => { fireEvent.click(button); });
  expect(tree.getByRole("button", { name: "Reports" })).toBeTruthy();
  expect(tree.getByRole("button", { name: "Inbox", current: "page" })).toBeTruthy();
  expect(remote.mock.calls.slice(before)).toEqual([[{ kind: cached, accountId: provider === "gmail" ? "b" : "a" }]]);
});

it("ignores a late invalid search directory after selecting another account", async () => {
  let finish!: (rows: unknown) => void;
  const first = new Promise(resolve => { finish = resolve; });
  const directory = vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce([updated]);
  render(<CachedMailSearch observedReadAccess={new Map()} accounts={accounts} current="a"
    invoke={vi.fn()} gmail={directory} alibaba={directory} />);
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "b" } });
  await screen.findByText("Reports");
  await act(async () => { finish([inbox, null]); });
  expect(screen.queryByRole("button", { name: retry })).toBeNull();
  expect(screen.getByText("Reports")).toBeTruthy();
  expect(directory.mock.calls).toEqual([[{ kind: "cachedFolders", accountId: "a" }], [{ kind: "cachedLabels", accountId: "b" }]]);
});
