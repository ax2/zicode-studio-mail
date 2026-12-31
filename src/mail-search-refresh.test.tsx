import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

const fixtures = [
  { id: "a", provider: "alibaba", address: "editor@example.test" },
  { id: "g", provider: "gmail", address: "writer@example.test" },
];
function hit(index: number, subject: string) {
  const account = fixtures[index];
  return { ...account, account: account.id, id: "7", sender: "Lin", folder: "INBOX", epoch: index ? null : 9, subject };
}
const original = { items: [hit(0, "First result")], more: false };
const changed = { items: [hit(1, "Updated result")], more: false };
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const refresh = () => button("Refresh cached results");
const query = (value: string) => fireEvent.change(screen.getByRole("searchbox"), { target: { value } });
const submit = () => fireEvent.click(button("Search"));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function workspace(gmail = false, connected = false) {
  setLocale("en");
  const search = vi.fn<(request: Record<string, unknown>) => Promise<unknown>>().mockResolvedValue(original);
  const invoke = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "accounts") return gmail ? [...fixtures].reverse() : fixtures;
    if (r.kind === "searchViews") return { views: [] };
    if (["search", "filteredSearch", "starredSearch"].includes(String(r.kind))) return search(r);
    return [];
  });
  const cached = vi.fn(async () => ({ text: "Kept body", plainText: "Kept body" }));
  const provider = vi.fn(async (r: Record<string, unknown>) => {
    const row = { uid: 7, id: "7", subject: "Folder mail", sender: "Lin", from: "Lin", snippet: "", date: "" };
    switch (r.kind) {
      case "status": return { connected, read: connected };
      case "credentialStatus": return { enabled: connected, configured: connected };
      case "cachedLabels": case "cachedFolders": return [{ id: "Archive", name: "Archive" }];
      case "cachedBody": return cached();
      case "cachedPage": case "list": case "sync":
        return gmail ? { items: [row], nextCursor: null } : { messages: [row], uidValidity: 9, next: null };
      default: throw Error("Unexpected provider call");
    }
  });
  const navigation = document.createElement("aside");
  render(<Mail invoke={invoke as Invoke} gmailTransport={provider as Invoke} transport={provider as Invoke} navigationTarget={navigation} />);
  await screen.findByRole("button", { name: /^Folder mail/ });
  const toggle = button("Search");
  await waitFor(() => expect(toggle.matches(":disabled")).toBe(false));
  fireEvent.click(toggle);
  return { provider, search, cached, toggle };
}

it.each([false, true])("refreshes all-account results locally and restores the folder action (Gmail %s)", async gmail => {
  const { provider, search, toggle } = await workspace(gmail, true);
  expect(screen.getByRole("heading", { name: "Search results" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Refresh from server" })).toBeNull();
  expect(refresh().matches(":disabled")).toBe(true);
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  query("Lin");
  submit();
  fireEvent.click(await screen.findByRole("button", { name: /^First result/ }));
  await screen.findByText("Kept body");
  const calls = provider.mock.calls.length;
  const action = refresh();
  action.focus();
  await act(async () => { fireEvent.click(action); });
  expect(document.activeElement).toBe(action);
  expect(screen.getByText("Kept body")).toBeTruthy();
  search.mockResolvedValueOnce(changed);
  fireEvent.click(action);
  await screen.findByText("Updated result");
  expect(screen.queryByText("Kept body")).toBeNull();
  expect(search.mock.calls).toEqual(Array(3).fill([{ kind: "search", query: "Lin", account: null, offset: 0 }]));
  expect(provider.mock.calls).toHaveLength(calls);
  fireEvent.click(toggle);
  expect(screen.getByRole("heading", { name: "Inbox" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Refresh cached results" })).toBeNull();
  await act(async () => { fireEvent.click(button("Refresh from server")); });
  expect(provider.mock.calls.slice(calls).some(([r]) => r.kind === (gmail ? "list" : "sync"))).toBe(true);
});

it("refreshes even an empty result set without credentials, ignores repeated clicks and recovers from failure", async () => {
  const { search, provider } = await workspace();
  search.mockResolvedValueOnce({ items: [], more: false });
  query("before");
  submit();
  await screen.findByText("No matching cached messages.");
  const previous = provider.mock.calls.length;
  let fail!: (error: Error) => void;
  search.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  const action = refresh();
  action.focus();
  fireEvent.click(action);
  fireEvent.click(action);
  expect(search).toHaveBeenCalledTimes(2);
  expect(action.getAttribute("aria-busy")).toBe("true");
  expect(action.getAttribute("aria-disabled")).toBe("true");
  expect(action.title).toBe("Refreshing cached results…");
  await act(async () => fail(Error("mail_storage")));
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(document.activeElement).toBe(action);
  expect(action.getAttribute("aria-busy")).toBe("false");
  expect(screen.getByText("No matching cached messages.")).toBeTruthy();
  fireEvent.click(button("Retry cached search"));
  await screen.findByText("First result");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(provider.mock.calls).toHaveLength(previous);
  query("after");
  expect(refresh().matches(":disabled")).toBe(true);
  expect(search).toHaveBeenCalledTimes(3);
});

it("retains a starred page offset and falls back to the first page only if the cache shrank", async () => {
  const { search } = await workspace(true);
  const first = { items: [hit(1, "First result")], more: false };
  search.mockResolvedValueOnce({ ...first, more: true }).mockResolvedValueOnce(changed)
    .mockResolvedValueOnce({ items: [], more: false }).mockResolvedValueOnce(first);
  fireEvent.click(button("Unsynced stars"));
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  await screen.findByText("Updated result");
  fireEvent.click(refresh());
  await screen.findByText("First result");
  expect(search.mock.calls.map(([r]) => r)).toEqual([0, 40, 40, 0].map(offset => ({
    kind: "starredSearch", pending: true, account: "g", offset,
  })));
  expect(screen.queryByRole("button", { name: "Previous" })).toBeNull();
});

it("retains folder, filters and keyword during a cache-only refresh", async () => {
  const { search } = await workspace();
  search.mockResolvedValue({ items: [{ ...hit(0, "First result"), folder: "Archive" }], more: false });
  fireEvent.change(screen.getByLabelText("Search IMAP folder"), { target: { value: "Archive" } });
  fireEvent.click(button("Filters and saved searches"));
  fireEvent.change(screen.getByLabelText("Filter by sender"), { target: { value: "Lin" } });
  query("status");
  submit();
  await screen.findByText("First result");
  await act(async () => { fireEvent.click(refresh()); });
  expect(search.mock.calls).toEqual(Array(2).fill([{
    kind: "filteredSearch", account: "a", filters: { sender: "Lin", start: "", end: "", folder: "Archive" },
    query: "status", offset: 0,
  }]));
});

it.each(["query", "scope", "close", "application"])("ignores a late toolbar refresh after changing %s", async change => {
  const { search, toggle } = await workspace();
  query("before");
  submit();
  await screen.findByText("First result");
  let finish!: (result: unknown) => void;
  search.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.click(refresh());
  if (change === "query") query("different");
  if (change === "scope") fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  if (change === "close") fireEvent.click(toggle);
  if (change === "application") {
    await act(async () => document.dispatchEvent(new CustomEvent("zicode:active-plugin-changed", { detail: { pluginId: "core.chat" } })));
  }
  await act(async () => finish(changed));
  expect(screen.queryByText("Updated result")).toBeNull();
  expect(search).toHaveBeenCalledTimes(2);
  if (change === "close") {
    await act(async () => { fireEvent.click(toggle); });
    expect(screen.getByText("First result")).toBeTruthy();
    expect(search).toHaveBeenCalledTimes(3);
  }
});

it("does not refresh while the selected cached body is still loading", async () => {
  const { search, cached } = await workspace();
  let finish!: () => void;
  cached.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ text: "Ready", plainText: "Ready" }); }));
  query("fixture");
  submit();
  fireEvent.click(await screen.findByRole("button", { name: /^First result/ }));
  expect(refresh().getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(refresh());
  expect(search).toHaveBeenCalledOnce();
  await act(async () => finish());
  expect(refresh().getAttribute("aria-disabled")).not.toBe("true");
});
