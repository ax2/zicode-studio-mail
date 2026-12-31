import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { CachedMailSearch } from "./CachedMailSearch";
import type { Invoke } from "./index";

afterEach(cleanup);

const imap = { id: "a", address: "editor@example.test", provider: "alibaba" };
const gmail = { id: "g", address: "writer@example.test", provider: "gmail" };
const inbox = { ...imap, account: imap.id, folder: "INBOX", id: "7", epoch: 8, subject: "Calendar", sender: "Lin", unread: true };
const peer = { ...gmail, account: gmail.id, id: "7", epoch: null, subject: "Peer mail", sender: "Sam" };
const good = { items: [inbox], more: false };
const mixed = { items: [inbox, peer], more: false };
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const scope = (value: string) => fireEvent.change(screen.getByLabelText("Search scope"), { target: { value } });

async function setup() {
  setLocale("en");
  const local = vi.fn<(request: Record<string, unknown>) => Promise<unknown>>().mockResolvedValue(good);
  const provider = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "cachedLabels" || r.kind === "cachedFolders") return [{ id: "Archive", name: "Saved archive" }];
    if (r.kind === "cachedBody") return { text: "Reading calendar", plainText: "Reading peer" };
    throw Error("Unexpected provider request");
  });
  const invoke = async (r: Record<string, unknown>) => r.kind === "searchViews" ? { views: [] } : local(r);
  const app = (accounts: typeof imap[]) => <CachedMailSearch accounts={accounts} current="a" splitPanes
    observedReadAccess={new Map()} invoke={invoke as Invoke} alibaba={provider as Invoke} gmail={provider as Invoke} />;
  const { rerender } = render(app([imap, gmail]));
  await screen.findByRole("option", { name: "Saved archive" });
  const query = screen.getByRole<HTMLInputElement>("searchbox");
  fireEvent.change(query, { target: { value: "calendar" } });
  return { local, provider, query, removePeer: () => rerender(app([imap])) };
}

it("rejects a mixed page before any result becomes actionable and retries the same scoped query", async () => {
  const { local, provider, query } = await setup();
  local.mockResolvedValueOnce(mixed);
  click("Search");
  await screen.findByRole("alert");
  expect(screen.queryByText("Calendar")).toBeNull();
  expect(screen.queryByText("Peer mail")).toBeNull();
  expect(provider.mock.calls.map(([r]) => r.kind)).toEqual(["cachedFolders"]);
  expect(query.value).toBe("calendar");
  click("Retry search");
  await screen.findByText("Calendar");
  expect(local.mock.calls).toEqual(Array(2).fill([{ kind: "search", account: "a", query: "calendar", offset: 0 }]));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps the selected folder when a malformed cache update arrives with the same UID in another folder", async () => {
  const { local, provider } = await setup();
  fireEvent.change(screen.getByLabelText("Search IMAP folder"), { target: { value: "INBOX" } });
  click("Search");
  fireEvent.click(await screen.findByRole("button", { name: /^Calendar/ }));
  await screen.findByText("Reading calendar");
  const wrong = { ...inbox, folder: "Archive", subject: "Archived" };
  local.mockResolvedValueOnce({ items: [wrong], more: false });
  await act(async () => { window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "a" })); });
  await screen.findByRole("alert");
  expect(screen.queryByText("Archived")).toBeNull();
  expect(screen.getByText("Reading calendar")).toBeTruthy();
  expect(within(button(/^Calendar/)).getByText("Unread")).toBeTruthy();
  click("Retry cached search");
  await screen.findByText("Reading calendar");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(provider.mock.calls.map(([r]) => r.kind)).toEqual(["cachedFolders", "cachedBody"]);
  expect(local.mock.calls).toEqual(Array(3).fill([{ kind: "search", account: "a", query: "calendar", label: "INBOX", offset: 0 }]));
});

it.each(["Starred across folders", "Unsynced stars"])("checks both page reads when %s falls back after a cache change", async name => {
  const { local } = await setup();
  local.mockResolvedValueOnce({ ...good, more: true })
    .mockResolvedValueOnce({ items: [{ ...inbox, id: "8", subject: "Second" }], more: false })
    .mockResolvedValueOnce({ items: [], more: false }).mockResolvedValueOnce(mixed);
  click(name);
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  await screen.findByText("Second");
  await act(async () => { window.dispatchEvent(new CustomEvent("studio-mail-stars-updated", { detail: "a" })); });
  await screen.findByRole("alert");
  expect(screen.getByText("Second")).toBeTruthy();
  expect(screen.queryByText("Peer mail")).toBeNull();
  click("Retry cached search");
  await screen.findByText("Calendar");
  expect(local.mock.calls).toEqual([0, 40, 40, 0, 40].map(offset => [{
    kind: "starredSearch", pending: name === "Unsynced stars", account: "a", offset,
  }]));
});

it("does not treat a broken second page as an empty page or widen the search", async () => {
  const { local } = await setup();
  local.mockResolvedValueOnce({ ...good, more: true }).mockResolvedValueOnce({ items: {}, more: false });
  click("Search");
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  await screen.findByRole("alert");
  expect(screen.getByText("Calendar")).toBeTruthy();
  expect(local.mock.calls.map(([r]) => r.offset)).toEqual([0, 40]);
  click("Next");
  await screen.findByText("Calendar");
  expect(local.mock.calls.map(([r]) => r.offset)).toEqual([0, 40, 40]);
});

it("rejects a late all-account result for an account removed while refreshing, keeping the scope and query", async () => {
  const { local, removePeer, query } = await setup();
  scope("");
  local.mockResolvedValueOnce(mixed);
  click("Search");
  fireEvent.click(await screen.findByRole("button", { name: /^Peer mail/ }));
  await screen.findByText("Reading peer");
  let finish!: (result: unknown) => void;
  local.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => { window.dispatchEvent(new CustomEvent("studio-mail-cache-cleared", { detail: "g" })); });
  removePeer();
  await act(async () => finish(mixed));
  expect(screen.queryByText("Peer mail")).toBeNull();
  expect(screen.queryByText("Reading peer")).toBeNull();
  expect(screen.getByText("Calendar")).toBeTruthy();
  expect(screen.getByLabelText<HTMLSelectElement>("Search scope").value).toBe("");
  expect(query.value).toBe("calendar");
  expect(local.mock.calls).toHaveLength(2);
});

it("checks the actual folder for filtered searches, then retries with the same criteria", async () => {
  const { local } = await setup();
  local.mockResolvedValueOnce(good).mockResolvedValueOnce({ items: [{ ...inbox, folder: "Archive" }], more: false });
  fireEvent.change(screen.getByLabelText("Search IMAP folder"), { target: { value: "Archive" } });
  click("Filters and saved searches");
  fireEvent.change(screen.getByLabelText("Filter by sender"), { target: { value: "Lin" } });
  click("Search");
  expect((await screen.findByRole("alert")).textContent).toBe("Could not verify these search results. Try again.");
  expect(screen.queryByText("Calendar")).toBeNull();
  click("Retry search");
  await screen.findByText("Calendar");
  expect(local.mock.calls).toEqual(Array(2).fill([{
    kind: "filteredSearch", account: imap.id, query: "calendar", offset: 0,
    filters: { sender: "Lin", start: "", end: "", folder: "Archive" },
  }]));
});

it("closes a removed account's reader even without a cache event, retaining the all-account option", async () => {
  const { local, removePeer, query } = await setup();
  scope("");
  local.mockResolvedValueOnce(mixed);
  click("Search");
  fireEvent.click(await screen.findByRole("button", { name: /^Peer mail/ }));
  await screen.findByText("Reading peer");
  removePeer();
  expect(screen.queryByText("Peer mail")).toBeNull();
  expect(screen.queryByText("Reading peer")).toBeNull();
  expect(screen.getByLabelText<HTMLSelectElement>("Search scope").value).toBe("");
  expect(query.value).toBe("calendar");
  expect(local).toHaveBeenCalledOnce();
});

it("does not show an old error after the user changes scope", async () => {
  const { local } = await setup();
  let finish!: (value: unknown) => void;
  local.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  click("Search");
  scope(gmail.id);
  local.mockResolvedValueOnce({ items: [peer], more: false });
  click("Search");
  await screen.findByText("Peer mail");
  await act(async () => finish({ items: [null], more: false }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("Peer mail")).toBeTruthy();
});

it.each(["unchanged", "focus", "scroll", "hidden"])("only reveals a late search failure at an unchanged position (%s)", async move => {
  const { local, query } = await setup();
  const pane = query.closest<HTMLElement>(".mail-inbox-messages")!;
  const reveal = vi.fn();
  const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: reveal });
  try {
    let finish!: (value: unknown) => void;
    local.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    query.focus();
    fireEvent.submit(query.form!);
    if (move === "scroll") pane.scrollTop += 150;
    if (move === "focus") screen.getByLabelText("Search scope").focus();
    if (move === "hidden") pane.hidden = true;
    const focused = document.activeElement;
    await act(async () => finish(mixed));
    expect(document.activeElement).toBe(focused);
    expect(reveal).toHaveBeenCalledTimes(move === "unchanged" ? 1 : 0);
    if (move === "unchanged") {
      expect(reveal.mock.instances[0]).toBe(button("Retry search").parentElement);
      expect(reveal).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    }
  } finally {
    if (previous) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", previous);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});
