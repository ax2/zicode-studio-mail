import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";
import { useMailBodyPrefetch } from "./mail-body-prefetch";

const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  vi.useFakeTimers();
  setLocale("en");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each(["gmail", "alibaba"])("warms just the next %s body after reconnect, without changing the reader", async provider => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const navigation = document.body.appendChild(document.createElement("aside"));
  const account = "fixture";
  const local = vi.fn(async r => r.kind === "accounts" ? [{ id: account, provider, remoteImages: true, address: "fixture@example.test" }] : []);
  const messages = [3, 2, 1].map(uid => ({
    uid, id: String(uid), from: "Sender", sender: "Sender", subject: "Mail " + uid, date: "", snippet: "", unread: false,
  }));
  const page = provider === "gmail" ? { items: messages, nextCursor: null } : { messages, uidValidity: 7, next: null };
  const remote = vi.fn(async r => {
    switch (r.kind) {
      case "status": return { connected: true, read: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedPage": case "list": case "sync": return page;
      case "cachedBody":
        if (Number(r.id ?? r.uid) === 3) return { ...messages[0], summary: messages[0], text: "Open body", plainText: "Open body" };
        if (provider === "gmail") return null;
        throw Error("mail_cache_empty");
      case "read": return { ...messages[1], summary: messages[1], text: "Next body", plainText: "Next body",
        html: '<img alt="External" src="https://images.invalid/next">' };
      default: return [];
    }
  });
  const downloads = () => remote.mock.calls.filter(([request]) => request.kind === "read").map(([request]) => request);
  try {
    await act(async () => { render(<Mail invoke={local as Invoke} gmailTransport={remote as Invoke}
      transport={remote as Invoke} navigationTarget={navigation} />); });
    await advance(1_000);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Mail 3/ })));
    expect(screen.getByText("Open body")).toBeTruthy();
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await advance(4_000);
    expect(downloads()).toEqual([]);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await advance(1_999);
    expect(downloads()).toEqual([]);
    await advance(1);
    expect(downloads()).toEqual([{ kind: "read", accountId: account,
      ...(provider === "gmail" ? { id: "2" } : { uidValidity: 7, uid: 2 }) }]);
    await advance(10_000);
    expect(downloads()).toHaveLength(1);
    expect(screen.getByText("Open body")).toBeTruthy();
    expect(screen.queryByText("Next body")).toBeNull();
    expect(local.mock.calls.some(([request]) => request.kind.startsWith("fetchRemoteImages"))).toBe(false);
  } finally {
    navigation.remove();
  }
});

it.each(["offline", "hidden"])("requires two available seconds before prefetching after being %s", async reason => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(reason !== "offline");
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue(reason === "hidden" ? "hidden" : "visible");
  const load = vi.fn(async () => {});
  renderHook(() => useMailBodyPrefetch("account:next", load));
  const available = (active: boolean) => {
    if (reason === "offline") {
      online.mockReturnValue(active);
      window.dispatchEvent(new Event(active ? "online" : "offline"));
    } else {
      visibility.mockReturnValue(active ? "visible" : "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    }
  };
  await advance(5_000);
  expect(load).not.toHaveBeenCalled();
  available(true);
  await advance(1_999);
  available(false);
  await advance(2_000);
  available(true);
  await advance(1_500);
  available(true);
  await advance(499);
  expect(load).not.toHaveBeenCalled();
  await advance(1);
  expect(load).toHaveBeenCalledOnce();
  available(false);
  available(true);
  await advance(5_000);
  expect(load).toHaveBeenCalledOnce();
});

it("retires pending cache reads on disconnect and warms only the latest neighbor after reconnect", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const reads: string[] = [];
  const check = vi.fn(async (key: string, current: () => boolean) => {
    if (key === "first") await pending;
    if (current()) reads.push(key);
  });
  const view = renderHook(({ key }) => useMailBodyPrefetch(key, current => check(key, current)),
    { initialProps: { key: "first" } });
  try {
    await advance(2_000);
    const before = check.mock.calls[0][1];
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    expect(before()).toBe(false);
    await advance(2_000);
    view.rerender({ key: "second" });
    await advance(2_000);
    expect(check).toHaveBeenCalledOnce();
    await act(async () => { finish(); });
    expect(reads).toEqual(["second"]);
    expect(check).toHaveBeenCalledTimes(2);
    view.rerender({ key: "third" });
    view.unmount();
    window.dispatchEvent(new Event("online"));
    await advance(5_000);
    expect(check).toHaveBeenCalledTimes(2);
  } finally {
    finish();
  }
});

it("rechecks the same neighbor after an interrupted lookup and leaves a failed read to the foreground", async () => {
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const load = vi.fn().mockReturnValueOnce(pending).mockRejectedValueOnce(Error("mail_connect")).mockResolvedValue(undefined);
  const view = renderHook(({ key }) => useMailBodyPrefetch(key, load), { initialProps: { key: "one" } });
  await advance(2_000);
  visibility.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  await act(async () => { finish(); });
  await advance(2_000);
  expect(load).toHaveBeenCalledTimes(2);
  window.dispatchEvent(new Event("online"));
  await advance(5_000);
  expect(load).toHaveBeenCalledTimes(2);
  view.rerender({ key: "two" });
  await advance(2_000);
  expect(load).toHaveBeenCalledTimes(3);
});
