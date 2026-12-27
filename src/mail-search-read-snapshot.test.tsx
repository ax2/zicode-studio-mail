import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { Invoke } from "./index";
import { SearchReadSync, useSearchReadChange, useSearchReadSnapshot } from "./SearchReadAction";
import { applySearchReads, type LoadedReadPage, type ReadHit } from "./mail-search-read-snapshot";

const imap = { account: "one", provider: "alibaba", folder: "Archive", epoch: 12,
  items: [{ uid: 1, unread: true }, { uid: 2 }, { uid: 3, unread: false }] } as const;
const hit = { account: imap.account, provider: imap.provider, folder: imap.folder, epoch: imap.epoch, id: "1", unread: false };
afterEach(cleanup);

it("matches IMAP flags by the exact mailbox, folder, UID validity and UID and excludes contradictory rows", () => {
  const update = vi.fn();
  const unrelated: ReadHit[] = [{ ...hit, account: "two" }, { ...hit, folder: "INBOX" }, { ...hit, folder: null },
    { ...hit, provider: "gmail" }, { ...hit, epoch: 11 }, { ...hit, epoch: null }, { ...hit, id: "01" },
    { ...hit, id: "1.0" }, { ...hit, id: "4" }, { ...hit, unread: undefined }, { ...hit, id: "3" }];
  applySearchReads(imap, unrelated, update);
  expect(update).not.toHaveBeenCalled();
  applySearchReads(imap, [hit, { ...hit, unread: true }, hit, { ...hit, id: "2" }, { ...hit, id: "2" }], update);
  expect(update).toHaveBeenCalledExactlyOnceWith({ accountId: "one", folder: "Archive", uidValidity: 12, uid: 2 }, false);
  update.mockClear();
  applySearchReads(imap, [hit, { ...hit, id: "3", unread: true }], update);
  expect(update.mock.calls).toEqual([
    [{ accountId: "one", folder: "Archive", uidValidity: 12, uid: 1 }, false],
    [{ accountId: "one", folder: "Archive", uidValidity: 12, uid: 3 }, true],
  ]);
});

it("uses opaque Gmail IDs across labels and never treats an unknown flag as read", () => {
  const row = { ...hit, provider: "gmail", epoch: null, id: "0007" };
  const page = { account: "one", provider: "gmail", folder: "INBOX",
    items: [{ id: row.id, unread: true }, { id: "7", unread: true }, { id: "different", unread: false }] } as const;
  const update = vi.fn();
  applySearchReads(page, [row, { ...row, folder: "INBOX" }, { ...row, id: "7", unread: undefined },
    { ...row, id: "7", account: "two" }, { ...hit, id: "7" }], update);
  expect(update).toHaveBeenCalledExactlyOnceWith({ accountId: "one", id: "0007" }, false);
});

function scope() {
  const profile = () => ({ invoke: vi.fn() as Invoke, directories: new Map(), pendingDirectories: new Map() });
  const source = { current: profile() };
  const receive = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) =>
    <SearchReadSync gmail={new Map()} source={source}>{children}</SearchReadSync>;
  const hook = renderHook(({ active, page }: { active: boolean; page: LoadedReadPage | null }) => {
    useSearchReadChange(receive, page);
    return useSearchReadSnapshot(active);
  }, { initialProps: { active: true, page: imap } as { active: boolean; page: LoadedReadPage | null }, wrapper });
  return { ...hook, receive, replaceProfile: () => { source.current = profile(); } };
}

it("keeps a live capture across harmless renders, but drops old profiles, hidden searches and other scopes", () => {
  const { result, rerender, receive, replaceProfile } = scope();
  expect(result.current("two")).toBeUndefined();
  const first = result.current("one");
  rerender({ active: true, page: { ...imap } });
  first?.([hit]);
  expect(receive).toHaveBeenCalledTimes(1);
  receive.mockClear();
  const stale = result.current("");
  replaceProfile();
  stale?.([hit]);
  const hidden = result.current("");
  rerender({ active: false, page: imap });
  expect(result.current("")).toBeUndefined();
  rerender({ active: true, page: imap });
  hidden?.([hit]);
  expect(receive).not.toHaveBeenCalled();
});

it("ignores a response during a write, after another folder load, or after a new local state was committed", () => {
  const { result, rerender, receive } = scope();
  for (const page of [null, { ...imap, folder: "INBOX" }, { ...imap, epoch: 13 }, { ...imap, account: "two" },
    { ...imap, items: [...imap.items] }, { ...imap, items: [{ uid: 1, unread: false }] }] as const) {
    rerender({ active: true, page: imap });
    const late = result.current("");
    rerender({ active: true, page });
    if (!page) expect(result.current("")).toBeUndefined();
    late?.([hit]);
  }
  expect(receive).not.toHaveBeenCalled();
});
