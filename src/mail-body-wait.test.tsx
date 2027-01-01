import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { AlibabaInbox } from "./AlibabaInbox";
import { GmailInbox } from "./GmailInbox";
import type { Invoke } from "./index";
import { useInboxBodyWait } from "./use-inbox-body-wait";
import { cancelledBodyLookup, useMailBodyWait } from "./mail-body-wait";

beforeEach(() => {
  vi.useFakeTimers();
  setLocale("en");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const rows = ["Old choice", "Another message"].map((subject, index) => ({
  id: String(index + 1), uid: index + 1, sender: "Sender", from: "Sender", subject, unread: true,
}));
const body = (index: number, text: string) => ({ ...rows[index], summary: rows[index], plainText: text, text });
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const cancel = "Cancel opening";
const click = (control: HTMLElement) => act(async () => { fireEvent.click(control); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<unknown>((done, fail) => { resolve = done; reject = fail; });
  return { resolve, reject, promise };
}

it.each(["account", "profile", "unmount"])("retires the previous lookup on %s change", async change => {
  const initialProps = { invoke: vi.fn() as Invoke, account: "first" };
  const hook = renderHook(({ invoke, account }) => useMailBodyWait(invoke, account), { initialProps });
  const old = deferred();
  const previous = hook.result.current.read(old.promise);
  await advance(600);
  expect(hook.result.current.notice).toBeTruthy();
  if (change === "unmount") hook.unmount();
  else hook.rerender({
    invoke: change === "profile" ? vi.fn() : initialProps.invoke,
    account: change === "account" ? "second" : initialProps.account,
  });
  await act(async () => { await expect(previous).resolves.toBe(cancelledBodyLookup); });
  if (change === "unmount") return;
  expect(hook.result.current.notice).toBeNull();
  const next = deferred();
  const current = hook.result.current.read(next.promise);
  await advance(600);
  await act(async () => old.resolve("late"));
  expect(hook.result.current.notice).toBeTruthy();
  await act(async () => next.resolve("current"));
  await expect(current).resolves.toBe("current");
  expect(hook.result.current.notice).toBeNull();
});

it.each(["folder", "account", "profile"])("drops a stale inbox preview on %s change", async change => {
  const initialProps = { invoke: vi.fn() as Invoke, account: "one", folder: "INBOX" };
  const hook = renderHook(({ invoke, account, folder }) => useInboxBodyWait(invoke, account, folder), { initialProps });
  const old = deferred(), current = deferred();
  const show = vi.fn(), cancel = vi.fn(), fail = vi.fn();
  act(() => { void hook.result.current.preview(() => old.promise, show, cancel, fail); });
  hook.rerender(initialProps);
  expect(hook.result.current.opening).toBe(true);
  hook.rerender({
    invoke: change === "profile" ? vi.fn() : initialProps.invoke,
    account: change === "account" ? "two" : initialProps.account,
    folder: change === "folder" ? "Archive" : initialProps.folder,
  });
  expect(hook.result.current.cacheOnly).toBe(false);
  act(() => { void hook.result.current.preview(() => current.promise, show, cancel, fail); });
  await act(async () => old.resolve("stale"));
  expect(hook.result.current.opening).toBe(true);
  await act(async () => current.resolve("active"));
  expect(show.mock.calls).toEqual([["active"]]);
  expect(cancel).not.toHaveBeenCalled();
  expect(fail).not.toHaveBeenCalled();
});

const noop = () => {};
async function setup(gmail: boolean) {
  const first = deferred(), second = deferred(), network = deferred();
  const server = vi.fn(async (r: Record<string, unknown>) => {
    switch (r.kind) {
      case "status": return { connected: true, read: true, modify: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedLabels": case "cachedFolders": return [];
      case "cachedPage": case "list": case "sync":
        return gmail ? { items: rows, nextCursor: null } : { messages: rows, uidValidity: 7, next: null };
      case "cachedBody": return Number(r.id ?? r.uid) === 1 ? first.promise : second.promise;
      case "read": return network.promise;
      default: throw Error("Unexpected operation");
    }
  });
  const props = { id: "fixture", invoke: server as Invoke, folderRefreshInterval: 0, autoMarkRead: true, isolated: true } as const;
  await act(async () => {
    render(gmail ? <GmailInbox {...props} address="fixture@example.test" label="INBOX" setLabel={noop}
      onGrant={noop} onGrantLost={noop} /> : <AlibabaInbox {...props} folder="INBOX" setFolder={noop}
      discard={() => true} onConfigured={noop} onReply={noop} onBusy={noop} />);
  });
  const trigger = button(/Old choice/);
  await click(trigger);
  return { first, second, network, trigger, requests: () => server.mock.calls.map(([r]) => r.kind) };
}

for (const provider of ["gmail", "alibaba"]) {
  const gmail = provider === "gmail";
  it.each(["body", "miss", "failure"])("returns from a slow " + provider + " cache lookup and ignores the late %s", async result => {
    const { first, second, trigger, requests } = await setup(gmail);
    await advance(600);
    const stop = button(cancel);
    expect(stop.matches(":disabled")).toBe(false);
    expect(button(/Another message/).matches(":disabled")).toBe(true);
    expect(screen.getByText("Opening saved message…").getAttribute("role")).toBe("status");
    stop.focus();
    await click(stop);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.matches(":disabled")).toBe(false);
    expect(screen.queryByRole("article")).toBeNull();
    await click(button(/Another message/));
    await advance(600);
    const nextCancel = button(cancel);
    await act(async () => {
      if (result === "failure") first.reject(Error("mail_storage"));
      else if (result === "body") first.resolve(body(0, "Old text"));
      else if (gmail) first.resolve(null);
      else first.reject(Error("mail_cache_empty"));
    });
    expect(button(cancel)).toBe(nextCancel);
    expect(trigger.matches(":disabled")).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => second.resolve(body(1, "New text")));
    expect(screen.getByText("New text")).toBeTruthy();
    expect(screen.queryByText("Old text")).toBeNull();
    expect(screen.queryByRole("button", { name: cancel })).toBeNull();
    expect(requests().filter(kind => ["read", "modifyMessages", "setRead"].includes(String(kind)))).toEqual([]);
  });

  it("does not flash a cancel action on a fast " + provider + " cache hit", async () => {
    const { first } = await setup(gmail);
    await advance(50);
    expect(screen.queryByRole("button", { name: cancel })).toBeNull();
    await act(async () => first.resolve(body(0, "Quick read")));
    await advance(600);
    expect(screen.getByText("Quick read")).toBeTruthy();
    expect(screen.queryByRole("button", { name: cancel })).toBeNull();
  });

  it("stops offering local cancellation once " + provider + " begins its provider request", async () => {
    const { first, network, trigger, requests } = await setup(gmail);
    await advance(600);
    expect(button(cancel).matches(":disabled")).toBe(false);
    await act(async () => {
      if (gmail) first.resolve(null);
      else first.reject(Error("mail_cache_empty"));
    });
    expect(requests().filter(kind => kind === "read")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: cancel })).toBeNull();
    expect(trigger.matches(":disabled")).toBe(true);
    await act(async () => network.resolve(body(0, "Explicit result")));
    expect(screen.getByText("Explicit result")).toBeTruthy();
    expect(trigger.matches(":disabled")).toBe(false);
  });
}
