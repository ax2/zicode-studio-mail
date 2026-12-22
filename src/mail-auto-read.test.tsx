import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

let visible: (value: boolean) => void;
beforeEach(() => {
  setLocale("en");
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private readonly report: (entries: unknown[]) => void) {}
    observe() {
      visible = value => this.report([{ isIntersecting: value, intersectionRect: { height: 48, width: 240 } }]);
      visible(true);
    }
    disconnect() {}
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const click = (button: HTMLElement) => act(async () => { fireEvent.click(button); });

async function fixture(provider: "gmail" | "alibaba", autoMarkRead = true, modify = true, credentialsDisabled = false) {
  const gmail = provider === "gmail";
  const account = { id: "test", provider, address: "owner@example.test" };
  const rows = ["First", "Next", "Failed", "Empty"].map((subject, index) => ({
    id: String(index + 1), uid: index + 1, subject, unread: true, date: "", from: "", sender: "", snippet: "",
  }));
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [account];
    if (request.kind === "readPreferences") return { autoDownloadMessageBody: false, autoMarkRead };
    if (request.kind === "search") return { items: [{ ...rows[0], provider, account: account.id, address: account.address, epoch: gmail ? null : 17 }], more: false };
    return [];
  });
  let deferred: Promise<void> | undefined;
  let pendingBody: Promise<void> | undefined;
  let release!: () => void;
  const remote = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "cachedPage") return gmail ? { items: rows, nextCursor: null } : { messages: rows, uidValidity: 17, next: null };
    if (r.kind === "cachedLabels" || r.kind === "cachedFolders") return [];
    if (r.kind === "status" || r.kind === "credentialStatus") {
      await deferred;
      if (credentialsDisabled) throw Error("gmail_credentials_disabled");
      return { connected: true, modify, read: true, enabled: true, configured: true };
    }
    if (r.kind === "cachedBody") {
      await pendingBody;
      const row = rows.find(item => gmail ? item.id === r.id : item.uid === r.uid);
      if (!row || row.subject === "Failed") throw Error("mail_storage");
      const text = row.subject === "Empty" ? " " : `${row.subject} body`;
      return { ...row, summary: row, plainText: text, text };
    }
    if (r.kind === "modifyMessages" || r.kind === "setRead") {
      return { completed: r.ids ?? r.uids, incomplete: [], unknown: [], error: null };
    }
    throw Error("Unexpected request");
  });
  const view = (workspaceActive: boolean) => <Mail invoke={local as Invoke} preferencesTransport={local as Invoke}
    gmailTransport={gmail ? remote as Invoke : undefined} transport={gmail ? undefined : remote as Invoke} workspaceActive={workspaceActive} />;
  const { rerender } = render(view(true));
  await screen.findByRole("button", { name: "First Unread" });
  vi.useFakeTimers();
  return {
    checks: () => remote.mock.calls.filter(([r]) => r.kind === "status").length,
    writes: () => remote.mock.calls.map(([r]) => r).filter(r => r.kind === "modifyMessages" || r.kind === "setRead"),
    open: (subject: string) => click(screen.getByRole("button", { name: `${subject} Unread` })),
    switchApp: () => rerender(view(false)),
    holdGrant: () => { deferred = new Promise(resolve => { release = resolve; }); },
    holdBody: () => { pendingBody = new Promise(resolve => { release = resolve; }); },
    finish: () => act(async () => { release(); }),
  };
}

it.each(["gmail", "alibaba"] as const)("keeps the latest %s scroll offset and unrelated checks when marking from the reader", async provider => {
  const { open, writes } = await fixture(provider, false);
  const first = screen.getByRole("button", { name: "First Unread" });
  const list = first.closest<HTMLElement>(".mail-list-mode")!;
  // The click can arrive before the latest scroll event.
  list.scrollTop = 840;
  await open("First");
  expect(list.scrollTop).toBe(840);
  const next = screen.getByRole("checkbox", { name: "Select message: Next" });
  const other = screen.getByRole("checkbox", { name: "Select message: Empty" });
  await click(next);
  await click(other);
  const reader = within(screen.getByRole("region", { name: "Manage this message" }));
  await click(reader.getByRole("button", { name: "Mark as read" }));
  expect(next).toHaveProperty("checked", true);
  expect(other).toHaveProperty("checked", true);
  expect(first.getAttribute("aria-pressed")).toBe("true");
  await click(reader.getByRole("button", { name: "Mark as unread" }));
  const batch = within(screen.getByRole("region", { name: "Selected messages: 2" }));
  await click(batch.getByRole("button", { name: "Mark as read" }));
  expect(writes().map(r => r.ids ?? r.uids)).toEqual(provider === "gmail"
    ? [["1"], ["1"], ["2", "4"]] : [[1], [1], [2, 4]]);
  expect(next).toHaveProperty("checked", false);
  expect(other).toHaveProperty("checked", false);
  expect(list.scrollTop).toBe(840);
  expect(first.textContent).toContain("Unread");
  await click(screen.getByRole("checkbox", { name: "Unread only" }));
  expect(next.isConnected).toBe(false);
  await click(reader.getByRole("button", { name: "Mark as read" }));
  expect(first.isConnected).toBe(false);
  await click(reader.getByRole("button", { name: "Mark as unread" }));
  expect(screen.getByRole("button", { name: "First Unread" }).getAttribute("aria-pressed")).toBe("true");
  expect(list.scrollTop).toBe(840);
});

it.each(["gmail", "alibaba"] as const)("marks only the %s body visible for two continuous seconds and respects manual unread", async provider => {
  const { open, writes } = await fixture(provider);
  await open("First");
  await advance(1500);
  await open("Next");
  await advance(1500);
  visible(false);
  await advance(2500);
  visible(true);
  await advance(1999);
  expect(writes()).toEqual([]);
  await advance(1);
  expect(writes()).toEqual([provider === "gmail"
    ? { kind: "modifyMessages", accountId: "test", ids: ["2"], addLabels: [], removeLabels: ["UNREAD"] }
    : { kind: "setRead", accountId: "test", folder: "INBOX", uidValidity: 17, uids: [2], read: true }]);
  const reader = within(screen.getByRole("region", { name: "Manage this message" }));
  await click(reader.getByRole("button", { name: "Mark as unread" }));
  await advance(5000);
  expect(writes()).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Next Unread" })).toBeTruthy();
});

it.each(["off", "blur", "offline", "back", "switch", "selection", "failed", "empty"])("does not mark after %s", async scenario => {
  const { open, writes, switchApp } = await fixture("gmail", scenario !== "off");
  await open(scenario === "failed" ? "Failed" : scenario === "empty" ? "Empty" : "First");
  await advance(1000);
  if (scenario === "blur" || scenario === "offline") fireEvent(window, new Event(scenario));
  if (scenario === "back") await click(screen.getByRole("button", { name: "Back to message list" }));
  if (scenario === "selection") await click(screen.getByRole("checkbox", { name: "Select message: Next" }));
  if (scenario === "switch") switchApp();
  await advance(4000);
  expect(writes()).toEqual([]);
});

it.each([true, false])("rechecks search visibility while waiting for permissions (blur: %s)", async blur => {
  const { holdGrant, finish, writes } = await fixture("gmail");
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "first" } });
  await click(screen.getByRole("button", { name: "Search" }));
  const search = within(screen.getByRole("group", { name: "Search cached inboxes" }));
  await click(search.getByRole("button", { name: /First/ }));
  holdGrant();
  await advance(2000);
  expect(search.getByRole("button", { name: "Mark as read" }).getAttribute("aria-busy")).toBe("true");
  if (blur) fireEvent(window, new Event("blur"));
  await finish();
  expect(writes()).toHaveLength(blur ? 0 : 1);
});

it.each(["gmail", "alibaba"] as const)("never counts pending %s loading time or a late body after blur", async provider => {
  const { open, writes, holdBody, finish } = await fixture(provider);
  holdBody();
  await open("First");
  await advance(5000);
  expect(writes()).toEqual([]);
  fireEvent(window, new Event("blur"));
  await finish();
  await advance(3000);
  expect(screen.getByText("First body")).toBeTruthy();
  expect(writes()).toEqual([]);
  holdBody();
  await open("Next");
  await advance(3000);
  await finish();
  await advance(1999);
  expect(writes()).toEqual([]);
  await advance(1);
  expect(writes()).toHaveLength(1);
});

it.each([
  [true, "System credentials are disabled in this profile."],
  [false, "Reconnect Gmail with the permission needed for this action."],
] as const)("keeps the cached search readable without Gmail management access (credentials disabled: %s)", async (disabled, reason) => {
  const { checks, writes } = await fixture("gmail", true, false, disabled);
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "first" } });
  await click(screen.getByRole("button", { name: "Search" }));
  const search = within(screen.getByRole("group", { name: "Search cached inboxes" }));
  await click(search.getByRole("button", { name: /First/ }));
  const mark = search.getByRole("button", { name: "Mark as read" });
  expect(mark.matches(":disabled")).toBe(true);
  expect(document.getElementById(mark.getAttribute("aria-describedby") ?? "")?.textContent).toBe(reason);
  await click(mark);
  await advance(3000);
  expect(checks()).toBe(1);
  expect(writes()).toEqual([]);
  expect(search.getByText("First body")).toBeTruthy();
  expect(search.getAllByText("Unread")).toHaveLength(2);
});

it("does not mark Gmail after opening a cached body without management permission", async () => {
  const { open, writes } = await fixture("gmail", true, false);
  await open("First");
  await advance(3000);
  expect(screen.getByText("First body")).toBeTruthy();
  expect(writes()).toEqual([]);
});
