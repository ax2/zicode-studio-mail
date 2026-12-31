import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { CachedMailSearch } from "./CachedMailSearch";
import type { Invoke } from "./index";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const accounts = [
  { id: "g", provider: "gmail", address: "writer@example.test" },
  { id: "a", provider: "alibaba", address: "editor@example.test" },
];
function hit(subject: string, unread?: boolean, hasAttachment?: boolean, folder?: string) {
  const account = accounts[folder ? 1 : 0];
  return { ...account, account: account.id, id: "7", subject, sender: "Lin", unread, hasAttachment, folder, epoch: folder ? 9 : null };
}
const page = [
  hit("Report", true, true), hit("Review", true, false, "INBOX"),
  hit("Old", false, true, "Archive"), hit("Legacy", undefined, true, "Sent"),
];
const unread = "Unread on this page";
const files = "With attachments on this page";
const checkbox = (name: string) => screen.getByRole("checkbox", { name });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const submit = () => fireEvent.click(button("Search"));
const back = () => {
  const target = button("Back to search results");
  target.focus();
  fireEvent.click(target);
};

function search(invoke: Invoke, provider?: Invoke, all = true) {
  render(<CachedMailSearch accounts={accounts} current="g" observedReadAccess={new Map()} splitPanes
    invoke={invoke} gmail={provider} alibaba={provider} />);
  if (all) change("Search scope", "");
  change("Search cached mail", "fixture");
  submit();
}

it("combines known unread and file flags locally without changing the page cursor or search request", async () => {
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    if (request.account === "g") return { items: [page[0]], more: false };
    return request.offset === 40 ? { items: [page[2], page[3]], more: false } : { items: page, more: true };
  });
  search(invoke as Invoke);
  const toggle = await screen.findByRole("checkbox", { name: unread });
  toggle.focus();
  fireEvent.click(toggle);
  expect(document.activeElement).toBe(toggle);
  expect(screen.getByText("Showing 2 of 4")).toBeTruthy();
  expect(button(/^Report /)).toBeTruthy();
  expect(button(/^Review /)).toBeTruthy();
  expect(screen.queryByText("Legacy")).toBeNull();
  expect(screen.queryByText("Old")).toBeNull();
  fireEvent.click(checkbox(files));
  expect(screen.getByText("Showing 1 of 4")).toBeTruthy();
  expect(screen.queryByText("Review")).toBeNull();
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ kind: "search", account: null, query: "fixture", offset: 0 });
  fireEvent.click(button("Next"));
  await screen.findByText("Showing 0 of 2");
  expect(screen.getByText("No unread messages with attachments on this page. Clear the filters to see all.")).toBeTruthy();
  expect(screen.queryByText("No matching cached messages.")).toBeNull();
  fireEvent.click(checkbox(files));
  expect(screen.getByText("No known unread messages on this page. Uncheck the filter to see all.")).toBeTruthy();
  fireEvent.click(button("Previous"));
  await screen.findByText("Showing 2 of 4");
  expect(invoke.mock.calls.map(([r]) => r.offset)).toEqual([0, 40, 0]);
  change("Search scope", "g");
  submit();
  expect(await screen.findByRole("checkbox", { name: unread })).toHaveProperty("checked", false);
  fireEvent.click(checkbox(unread));
  change("Search cached mail", "new");
  submit();
  expect(await screen.findByRole("checkbox", { name: unread })).toHaveProperty("checked", false);
});

it("keeps unknown-only pages recoverable when a cache refresh no longer provides read status", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ items: [page[3]], more: false })
    .mockResolvedValueOnce({ items: page, more: false }).mockResolvedValueOnce({ items: [page[3]], more: false });
  search(invoke);
  await screen.findByText("Legacy");
  expect(screen.queryByRole("checkbox", { name: unread })).toBeNull();
  submit();
  fireEvent.click(await screen.findByRole("checkbox", { name: unread }));
  await act(async () => { window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "a" })); });
  expect(screen.getByText("Showing 0 of 1")).toBeTruthy();
  expect(checkbox(unread)).toHaveProperty("checked", true);
  checkbox(unread).focus();
  fireEvent.click(checkbox(unread));
  expect(document.activeElement).toBe(button(/^Legacy /));
  expect(screen.queryByRole("checkbox", { name: unread })).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(3);
});

it("keeps page filters out of pending-star queries and resets both on running a saved view", async () => {
  const filters = { sender: "Lin", start: "", end: "", folder: "" };
  const invoke = vi.fn(async (r: Record<string, unknown>) => r.kind === "searchViews"
    ? { views: [{ id: "local", name: "Letters", filters }] } : { items: [page[0]], more: false });
  search(invoke as Invoke, undefined, false);
  fireEvent.click(await screen.findByRole("checkbox", { name: unread }));
  fireEvent.click(button("Unsynced stars"));
  expect(await screen.findByRole("checkbox", { name: unread })).toHaveProperty("checked", false);
  expect(invoke).toHaveBeenLastCalledWith({ kind: "starredSearch", pending: true, offset: 0, account: "g" });
  fireEvent.click(checkbox(unread));
  fireEvent.click(checkbox(files));
  await act(async () => { window.dispatchEvent(new CustomEvent("studio-mail-stars-updated", { detail: "g" })); });
  expect(invoke).toHaveBeenCalledTimes(3);
  expect(screen.getByText("Showing 1 of 1")).toBeTruthy();
  fireEvent.click(button("Filters and saved searches"));
  await screen.findByText("Letters");
  change("Saved searches", "local");
  fireEvent.click(button("Run saved search"));
  expect(await screen.findByRole("checkbox", { name: unread })).toHaveProperty("checked", false);
  expect(checkbox(files)).toHaveProperty("checked", false);
  expect(invoke).toHaveBeenLastCalledWith({ kind: "filteredSearch", query: "", offset: 0, account: "g", filters });
});

function mailbox(items = page, receipt?: Promise<unknown>) {
  const invoke = vi.fn(async () => ({ items, more: false }));
  const provider = vi.fn(async (r: Record<string, unknown>) => {
    switch (r.kind) {
      case "cachedLabels": return [];
      case "cachedBody": return { text: "Cached body", plainText: "Cached body" };
      case "status": return { connected: true, modify: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "modifyMessages": case "setRead": return receipt ?? {
        completed: r.ids ?? r.uids, incomplete: [], unknown: [], error: null,
      };
      default: throw Error("Unexpected provider operation");
    }
  });
  search(invoke as Invoke, provider as Invoke);
  return { invoke, provider };
}

it.each([0, 1])("keeps the reader when the last unread result disappears, then returns to the filter (%i)", async index => {
  const { invoke, provider } = mailbox([page[index], page[2]]);
  fireEvent.click(await screen.findByRole("checkbox", { name: unread }));
  fireEvent.click(button(index ? /^Review / : /^Report /));
  fireEvent.click(await screen.findByRole("button", { name: "Mark as read" }));
  await screen.findByText("Showing 0 of 2");
  expect(screen.getByText("Cached body")).toBeTruthy();
  expect(button("Mark as unread")).toBeTruthy();
  back();
  expect(document.activeElement).toBe(checkbox(unread));
  fireEvent.click(checkbox(unread));
  expect(button(index ? /^Review .*Read/ : /^Report .*Read/)).toBeTruthy();
  expect(invoke).toHaveBeenCalledOnce();
  expect(provider.mock.calls.map(([r]) => r.kind).filter(k => k !== "cachedLabels")).toEqual(
    ["cachedBody", index ? "credentialStatus" : "status", index ? "setRead" : "modifyMessages"]);
});

it("returns to the same account and folder if the opened result becomes unread again", async () => {
  mailbox();
  fireEvent.click(await screen.findByRole("checkbox", { name: unread }));
  fireEvent.click(button(/^Review /));
  fireEvent.click(await screen.findByRole("button", { name: "Mark as read" }));
  await screen.findByText("Showing 1 of 4");
  expect(button(/^Report /)).toBeTruthy();
  fireEvent.click(button("Mark as unread"));
  await screen.findByText("Showing 2 of 4");
  const restored = button(/^Review /);
  expect(restored.getAttribute("aria-pressed")).toBe("true");
  back();
  expect(document.activeElement).toBe(restored);
});

it("keeps the unread hit and reader if the provider cannot confirm the change", async () => {
  const { invoke, provider } = mailbox(page, Promise.resolve({ completed: [], incomplete: [], unknown: ["7"], error: null }));
  fireEvent.click(await screen.findByRole("checkbox", { name: unread }));
  fireEvent.click(button(/^Report /));
  fireEvent.click(await screen.findByRole("button", { name: "Mark as read" }));
  await screen.findByRole("alert");
  expect(screen.getByText("Showing 2 of 4")).toBeTruthy();
  expect(button("Mark as read")).toBeTruthy();
  expect(screen.getByText("Cached body")).toBeTruthy();
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(provider.mock.calls.filter(([r]) => r.kind === "modifyMessages")).toHaveLength(1);
  back();
  expect(document.activeElement).toBe(button(/^Report /));
});

it.each([true, false])("handles a late write after going back without stealing moved focus (moved %s)", async moved => {
  let resolve!: (value: unknown) => void;
  const receipt = new Promise(done => { resolve = done; });
  const { provider } = mailbox(page, receipt);
  fireEvent.click(await screen.findByRole("checkbox", { name: unread }));
  const original = button(/^Report /);
  fireEvent.click(original);
  const mark = await screen.findByRole("button", { name: "Mark as read" });
  await act(async () => { fireEvent.click(mark); });
  expect(provider).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "modifyMessages" }));
  back();
  expect(document.activeElement).toBe(original);
  const query = screen.getByRole("searchbox");
  if (moved) query.focus();
  await act(async () => resolve({ completed: ["7"], incomplete: [], unknown: [], error: null }));
  expect(screen.getByText("Showing 1 of 4")).toBeTruthy();
  expect(document.activeElement).toBe(moved ? query : button(/^Review /));
});
