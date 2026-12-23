import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Mail, setupMailApp, type Invoke } from "./index";
import { setLocale } from "@zicode/studio-sdk";
import { useFolderRefreshPreference, useMailboxRefresh } from "./mailbox-refresh";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("keeps the refresh interval across Host origins without overwriting saved preferences with legacy values", async () => {
  const key = "studio.mail.folderRefreshMinutes";
  let stored: number | undefined;
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "readFolderRefresh" && stored === undefined && typeof request.legacyMinutes === "number") {
      stored = request.legacyMinutes;
    }
    if (request.kind === "writeFolderRefresh") {
      if (request.minutes === 1) throw Error("mail_storage");
      stored = Number(request.minutes);
    }
    return { minutes: stored ?? 5 };
  }) as Invoke;
  localStorage.setItem(key, "0");
  try {
    const before = renderHook(() => useFolderRefreshPreference(invoke));
    await waitFor(() => expect(before.result.current.loading).toBe(false));
    expect(before.result.current.value).toBe(0);
    await act(() => before.result.current.change(15));
    before.unmount();

    // An occupied preferred Host port loads a fresh origin with no local storage.
    localStorage.removeItem(key);
    const after = renderHook(() => useFolderRefreshPreference(invoke));
    await waitFor(() => expect(after.result.current.value).toBe(15));
    await act(() => after.result.current.change(1));
    expect(after.result.current.value).toBe(15);
    expect(after.result.current.error).toBe(true);
    after.unmount();

    localStorage.setItem(key, "5");
    const stale = renderHook(() => useFolderRefreshPreference(invoke));
    await waitFor(() => expect(stale.result.current.value).toBe(15));
    expect(stored).toBe(15);
  } finally {
    localStorage.removeItem(key);
  }
});

it("does not schedule background refresh when the profile interval cannot be read", async () => {
  vi.useFakeTimers();
  const invoke = (async (request: Record<string, unknown>) => {
    if (request.kind === "readFolderRefresh") throw Error("mail_storage");
    return { minutes: request.minutes };
  }) as Invoke;
  const refresh = vi.fn(async () => true);
  const { result } = renderHook(() => {
    const preference = useFolderRefreshPreference(invoke);
    useMailboxRefresh("inbox", preference.scheduledInterval, false, refresh);
    return preference;
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
  expect(result.current.error).toBe(true);
  expect(refresh).not.toHaveBeenCalled();

  await act(() => result.current.change(1));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(result.current.error).toBe(false);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("waits for the initial cache, never overlaps refreshes, and retries failures conservatively", async () => {
  vi.useFakeTimers();
  let finish = (_: boolean) => {};
  const refresh = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const { rerender, unmount } = renderHook(({ busy }) => useMailboxRefresh("inbox", 1, busy, refresh),
    { initialProps: { busy: true } });
  const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

  await advance(10_000);
  expect(refresh).not.toHaveBeenCalled();
  rerender({ busy: false });
  await advance(1_000);
  expect(refresh).toHaveBeenCalledTimes(1);
  await advance(60_000);
  expect(refresh).toHaveBeenCalledTimes(1);
  finish(true);
  await advance(59_999);
  expect(refresh).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(refresh).toHaveBeenCalledTimes(2);
  finish(false);
  await advance(299_999);
  expect(refresh).toHaveBeenCalledTimes(2);
  await advance(1);
  expect(refresh).toHaveBeenCalledTimes(3);
  unmount();
  finish(true);
  await advance(60_000);
  expect(refresh).toHaveBeenCalledTimes(3);
});

it("keeps selection refresh enabled in manual mode and invalidates in-flight results on scope change", async () => {
  vi.useFakeTimers();
  let finish = (_: boolean) => {};
  const refresh = vi.fn((_isCurrent: () => boolean) => new Promise<boolean>(resolve => { finish = resolve; }));
  const { rerender, unmount } = renderHook(({ scope }) => useMailboxRefresh(scope, 0, false, refresh),
    { initialProps: { scope: "a" } });
  const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

  await advance(0);
  const isA = refresh.mock.calls[0][0];
  rerender({ scope: "b" });
  expect(isA()).toBe(false);
  const finishA = finish;
  await advance(0);
  expect(refresh).toHaveBeenCalledTimes(1);
  finishA(true);
  await advance(1000);
  const isB = refresh.mock.calls[1][0];
  expect(isB()).toBe(true);
  finish(true);
  await advance(600_000);
  expect(refresh).toHaveBeenCalledTimes(2);
  unmount();
  expect(isB()).toBe(false);
});

it("stops publishing results when the window is hidden and refreshes again on return", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  let finish = (_: boolean) => {};
  const refresh = vi.fn((_isCurrent: () => boolean) => new Promise<boolean>(resolve => { finish = resolve; }));
  const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  const { unmount } = renderHook(() => useMailboxRefresh("inbox", 1, false, refresh));
  try {
    await advance(0);
    const beforeHide = refresh.mock.calls[0][0];
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(beforeHide()).toBe(false);
    finish(true);
    await advance(120_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await advance(0);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(refresh.mock.calls[1][0]()).toBe(true);
  } finally {
    unmount();
    finish(true);
    await advance(0);
    visibility.mockRestore();
  }
});

it("waits for connectivity and discards an in-flight refresh across a disconnect", async () => {
  vi.useFakeTimers();
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  let finish = (_: boolean) => {};
  const refresh = vi.fn((_current: () => boolean) => new Promise<boolean>(resolve => { finish = resolve; }));
  const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  const { unmount } = renderHook(() => useMailboxRefresh("inbox", 1, false, refresh));
  try {
    await advance(60_000);
    expect(refresh).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await advance(0);
    expect(refresh).toHaveBeenCalledTimes(1);

    const oldResponse = refresh.mock.calls[0][0];
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    expect(oldResponse()).toBe(false);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await advance(0);
    expect(oldResponse()).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(1);

    finish(true);
    await advance(0);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(refresh.mock.calls[1][0]()).toBe(true);
  } finally {
    unmount();
    finish(true);
    await advance(0);
    online.mockRestore();
  }
});

it("preserves a failed refresh deadline when connectivity changes", async () => {
  vi.useFakeTimers();
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
  const refresh = vi.fn(async () => false);
  const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  const { unmount } = renderHook(() => useMailboxRefresh("inbox", 1, false, refresh));
  try {
    await advance(0);
    expect(refresh).toHaveBeenCalledTimes(1);
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await advance(10_000);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await advance(289_999);
    expect(refresh).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally {
    unmount();
    online.mockRestore();
  }
});

it.each(["gmail", "alibaba"])("keeps the cache visible and applies only the selected %s folder refresh", async provider => {
  setLocale("en");
  const navigation = document.createElement("aside");
  document.body.append(navigation);
  const id = "fixture";
  const gmail = provider === "gmail";
  const archive = gmail ? "Label_Archive" : "Archive";
  const local = vi.fn(async (request: Record<string, unknown>) => request.kind === "accounts"
    ? [{ id, provider, address: "fixture@example.test" }] : []);
  const page = (subject: string, unread: boolean) => gmail
    ? { items: [{ subject, unread, id: "message", from: "Sender", date: "Today", snippet: "" }], nextCursor: null }
    : { uidValidity: 1, messages: [{ subject, unread, uid: 1, sender: "Sender" }], next: null };
  let finishInbox = () => {};
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    const folder = request.label ?? request.folder ?? "INBOX";
    switch (request.kind) {
      case "status": return { connected: true, read: true };
      case "credentialStatus": return { configured: true, enabled: true };
      case "cachedLabels": case "cachedFolders": return [{ id: archive, name: "Archive", type: "user" }];
      case "cachedPage": return page(folder === archive ? "Cached archive" : "Cached inbox", true);
      case "list": case "sync":
        if (folder === archive) return page("Updated archive", false);
        return await new Promise(resolve => { finishInbox = () => resolve(page("Stale inbox", true)); });
      default: throw Error("Unexpected mailbox request");
    }
  });
  const view = render(<Mail invoke={local as Invoke} gmailTransport={remote as Invoke}
    transport={remote as Invoke} navigationTarget={navigation} />);
  const tree = within(navigation);
  try {
    expect(within(await screen.findByRole("button", { name: /Cached inbox/ })).getByText("Unread")).toBeTruthy();
    const syncRequests = () => remote.mock.calls.filter(([r]) => r.kind === "list" || r.kind === "sync");
    await vi.waitFor(() => expect(syncRequests()).toHaveLength(1), { timeout: 2000 });
    fireEvent.click(await tree.findByRole("button", { name: "Archive" }));
    expect(within(await screen.findByRole("button", { name: /Cached archive/ })).getByText("Unread")).toBeTruthy();
    expect(syncRequests()).toHaveLength(1);

    await act(async () => { finishInbox(); });
    const updated = await screen.findByRole("button", { name: /Updated archive/ }, { timeout: 2000 });
    expect(within(updated).getByText("Read")).toBeTruthy();
    expect(syncRequests()).toHaveLength(2);
    expect(syncRequests()[1][0]).toMatchObject({ kind: gmail ? "list" : "sync", accountId: id,
      [gmail ? "label" : "folder"]: archive });
    expect(screen.queryByText("Stale inbox")).toBeNull();
  } finally {
    finishInbox();
    view.unmount();
    navigation.remove();
  }
});

it("does not carry a suspended folder's failure delay into a different folder", async () => {
  vi.useFakeTimers();
  const refresh = vi.fn(async () => false);
  const view = renderHook(({ scope, active }) => useMailboxRefresh(scope, active ? 1 : undefined, false, refresh),
    { initialProps: { scope: "inbox", active: true } });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(refresh).toHaveBeenCalledTimes(1);
  view.rerender({ scope: "inbox", active: false });
  view.rerender({ scope: "archive", active: true });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("keeps separate retry deadlines and failure counts on return to a folder", async () => {
  vi.useFakeTimers();
  const inbox = vi.fn(async () => true).mockResolvedValueOnce(false).mockResolvedValueOnce(false);
  const archive = vi.fn(async () => true);
  const view = renderHook(({ scope }) => useMailboxRefresh(scope, 1, false, scope === "inbox" ? inbox : archive),
    { initialProps: { scope: "inbox" } });
  const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  await advance(0);
  expect(inbox).toHaveBeenCalledTimes(1);
  for (const [count, delay] of [[1, 300_000], [2, 600_000]]) {
    view.rerender({ scope: "archive" });
    await advance(500);
    expect(archive).toHaveBeenCalledTimes(count);
    view.rerender({ scope: "inbox" });
    view.result.current();
    await advance(delay - 501);
    expect(inbox).toHaveBeenCalledTimes(count);
    await advance(1);
    expect(inbox).toHaveBeenCalledTimes(count + 1);
  }
  await advance(60_000);
  expect(inbox).toHaveBeenCalledTimes(4);
  view.rerender({ scope: "archive" });
  view.rerender({ scope: "inbox" });
  await advance(0);
  expect(inbox).toHaveBeenCalledTimes(5);
});

it("does not delay an identically named mailbox in a different local profile", async () => {
  vi.useFakeTimers();
  const navigation = document.body.appendChild(document.createElement("aside"));
  const profile = () => (async (r: Record<string, unknown>) => r.kind === "accounts"
    ? [{ id: "shared", provider: "gmail", address: "shared@example.test" }] : []) as Invoke;
  const list = vi.fn(() => { throw Error("gmail_rate_limited"); });
  const gmail = (async (r: Record<string, unknown>) => {
    if (r.kind === "status") return { connected: true, read: true };
    if (r.kind === "list") return list();
    if (r.kind === "cachedPage") return { items: [], nextCursor: null };
    return [];
  }) as Invoke;
  const app = () => <Mail invoke={profile()} navigationTarget={navigation} gmailTransport={gmail} />;
  const view = render(<></>);
  try {
    for (const count of [1, 2]) {
      await act(async () => { view.rerender(app()); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      expect(list).toHaveBeenCalledTimes(count);
    }
  } finally {
    view.unmount();
    navigation.remove();
  }
});

it.each(["gmail", "alibaba"])("preserves %s retry deadlines through account changes, workspace suspension and reconnect", async provider => {
  vi.useFakeTimers();
  setLocale("en");
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const navigation = document.body.appendChild(document.createElement("aside"));
  const content = document.body.appendChild(document.createElement("main"));
  const local = async (r: Record<string, unknown>) => {
    if (r.kind === "accounts") return ["fixture", "second"].map(id => ({ id, provider, address: id + "@example.test" }));
    if (r.kind === "readFolderRefresh") return { minutes: 1 };
    return [];
  };
  const page = (subject: string) => {
    const row = { id: "1", uid: 1, subject, from: "Sender", sender: "Sender", date: "", snippet: "" };
    return provider === "gmail" ? { items: [row], nextCursor: null } : { uidValidity: 7, messages: [row], next: null };
  };
  const calls: number[] = [];
  const other = vi.fn(() => page("Other account"));
  const remote = async (r: Record<string, unknown>) => {
    switch (r.kind) {
      case "status": return { connected: true, read: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedPage": return page("Cached message");
      case "list": case "sync":
        if (r.accountId === "second") return other();
        calls.push(Date.now());
        if (calls.length <= 2) throw Error(provider === "gmail" ? "gmail_rate_limited" : "mail_connect");
        return page("Current update");
      default: return [];
    }
  };
  const mail = setupMailApp(local as Invoke, remote as Invoke, remote as Invoke);
  const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  const select = async (id: string) => {
    const button = within(navigation).getByRole("button", { name: new RegExp("Open mailbox " + id + "@") });
    await act(async () => { fireEvent.click(button); });
    await advance(1_000);
  };
  try {
    await act(async () => { mail.renderNavigation(navigation); mail.renderContent(content); });
    await advance(1_000);
    expect(calls).toHaveLength(1);
    for (const delay of [300_000, 600_000]) {
      const count = calls.length;
      const due = calls[count - 1] + delay;
      await select("second");
      expect(other).toHaveBeenCalledTimes(count);
      expect(screen.getByText("Other account")).toBeTruthy();
      await select("fixture");
      expect(screen.getByText("Cached message")).toBeTruthy();
      expect(calls).toHaveLength(count);
      await act(async () => { mail.deactivate(); });
      online.mockReturnValue(false);
      fireEvent(window, new Event("offline"));
      await advance(5_000);
      await act(async () => { mail.renderContent(content); });
      online.mockReturnValue(true);
      fireEvent(window, new Event("online"));
      await advance(due - Date.now() - 1);
      expect(screen.getByText("Cached message")).toBeTruthy();
      expect(calls).toHaveLength(count);
      await advance(1);
      expect(calls).toHaveLength(count + 1);
    }
    expect(screen.getByText("Current update")).toBeTruthy();
    await advance(60_000);
    expect(calls).toHaveLength(4);
  } finally {
    await act(async () => { mail.destroy(); });
    online.mockRestore();
    navigation.remove();
    content.remove();
  }
});

it("pauses when the Studio mail application is left mounted in another workspace view", async () => {
  setLocale("en");
  const navigation = document.body.appendChild(document.createElement("aside"));
  const content = document.body.appendChild(document.createElement("main"));
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [{ id: "mail", provider: "gmail", address: "mail@example.test" }];
    if (request.kind === "readPreferences") return { autoDownloadMessageBody: false, pageSize: 20, showMessageSnippet: true };
    if (request.kind === "readFolderRefresh") return { minutes: 5 };
    return [];
  });
  const page = (subject: string) => ({ items: [{ id: "row", from: "Sender", subject, date: "", snippet: "" }], nextCursor: null });
  let finish = () => {};
  let listCalls = 0;
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "status": return { connected: true, read: true };
      case "cachedLabels": return [];
      case "cachedPage": return page("Cached message");
      case "list":
        if (++listCalls > 1) return page("Current update");
        return await new Promise(resolve => { finish = () => resolve(page("Hidden update")); });
      default: throw Error("Unexpected mailbox request");
    }
  });
  const mail = setupMailApp(local as Invoke, undefined, remote as Invoke);
  try {
    await act(async () => { mail.renderNavigation(navigation); mail.renderContent(content); });
    await screen.findByText("Cached message");
    await vi.waitFor(() => expect(listCalls).toBe(1), { timeout: 2000 });
    await act(async () => { mail.deactivate(); });
    await act(async () => { finish(); });
    expect(screen.queryByText("Hidden update")).toBeNull();
    expect(screen.getByText("Cached message")).toBeTruthy();
    expect(listCalls).toBe(1);

    await act(async () => { mail.renderContent(content); });
    await screen.findByText("Current update");
    expect(listCalls).toBe(2);
  } finally {
    await act(async () => { finish(); mail.destroy(); });
    navigation.remove();
    content.remove();
  }
});

it.each(["gmail", "alibaba"])("keeps the %s page boundary, reader and only continuously visible selections across refreshes", async provider => {
  vi.useFakeTimers();
  setLocale("en");
  const navigation = document.body.appendChild(document.createElement("aside"));
  const gmail = provider === "gmail";
  const local = async (r: Record<string, unknown>) => r.kind === "accounts"
    ? [{ id: "fixture", provider, address: "fixture@example.test" }] : [];
  let newest = 40;
  let read35 = false;
  const message = (uid: number) => ({
    id: String(uid), uid, unread: uid !== 35 || !read35, subject: `Message #${uid}.`, from: "Sender", sender: "Sender", snippet: "", date: "",
  });
  const page = (start: number) => {
    const rows = Array.from({ length: 20 }, (_, index) => message(start - index));
    return gmail ? { items: rows, nextCursor: start > 20 ? String(start - 20) : null }
      : { uidValidity: 1, messages: rows, next: start > 20 ? { uidValidity: 1, before: start - 19 } : null };
  };
  const remote = async (r: Record<string, unknown>) => {
    switch (r.kind) {
      case "status": return { connected: true, read: true, modify: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedLabels": case "cachedFolders": return [];
      case "cachedPage": return page(40);
      case "cachedBody": {
        const row = message(Number(r.id ?? r.uid));
        return { ...row, summary: row, plainText: "Reading #15", text: "Reading #15" };
      }
      case "list": case "sync":
        return page(!r.cursor ? newest : gmail ? Number(r.cursor) : (r.cursor as { before: number }).before - 1);
      default: throw Error("Unexpected request");
    }
  };
  const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  try {
    await act(async () => { render(<Mail invoke={local as Invoke} gmailTransport={remote as Invoke}
      transport={remote as Invoke} navigationTarget={navigation} />); });
    await advance(1_000);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Load older messages" })));
    expect(screen.getByText("Message #1.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Unread only" }));
    const checkbox = (uid: number) => screen.getByRole("checkbox", { name: `Select message: Message #${uid}.` });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Message #15\./ })));
    expect(screen.getByText("Reading #15")).toBeTruthy();
    fireEvent.click(checkbox(35));
    fireEvent.click(checkbox(15));
    read35 = true;
    newest = 41;
    await advance(300_000);
    expect(screen.getByText("Message #41.")).toBeTruthy();
    expect(screen.queryByText("Message #21.")).toBeTruthy();
    expect(screen.getByText("Message #1.")).toBeTruthy();

    expect(screen.queryByText("Message #35.")).toBeNull();
    expect(checkbox(15)).toHaveProperty("checked", true);
    read35 = false;
    await advance(300_000);
    expect(screen.getByText("Reading #15")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Message #15\./ }).getAttribute("aria-pressed")).toBe("true");
    expect(checkbox(15)).toHaveProperty("checked", true);
    expect(checkbox(35)).toHaveProperty("checked", false);

    newest = 100;
    await advance(300_000);
    expect(screen.getByText("Message #100.")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Load older messages" })));
    expect(screen.getByText("Message #80.")).toBeTruthy();
  } finally {
    navigation.remove();
  }
});
