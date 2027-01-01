import { expect, it, vi } from "vitest";
import type { Invoke } from "./index";
import { readInboxPage } from "./mail-inbox-page";

const base = { kind: "cachedPage", accountId: "one", limit: 20 } as const;
const imap = { ...base, folder: "Work" };
const gmail = { ...base, label: "Work" };
const message = { uid: 7 };
const item = { id: "seven" };
const folder = { messages: [message], uidValidity: 9 };
const label = { items: [item] };
const invalid = "mail_page_invalid";
const host = (value: unknown) => vi.fn(async () => value) as Invoke;

it("allows an omitted legacy scope, an empty cache and supported IMAP generations", async () => {
  const cached = vi.fn(async () => folder);
  expect(await readInboxPage(cached as Invoke, "imap", imap)).toBe(folder);
  expect(cached).toHaveBeenCalledWith(imap);
  expect(await readInboxPage(host(label), "gmail", gmail)).toBe(label);
  const legacy = { items: [{ ...item, folder: null, epoch: null }] };
  expect(await readInboxPage(host(legacy), "gmail", gmail)).toBe(legacy);
  expect(await readInboxPage(host(null), "imap", imap)).toBeNull();
  expect(await readInboxPage(host(null), "gmail", gmail)).toBeNull();
  expect(await readInboxPage(host({ messages: [] }), "imap", imap)).toEqual({ messages: [] });
  const cursor = { uidValidity: 8, before: 3 };
  const next = { ...folder, next: { uidValidity: 9, before: 7, folder: "Work" } };
  expect(await readInboxPage(host(next), "imap", { ...imap, kind: "sync", cursor })).toBe(next);
  await expect(readInboxPage(host(next), "imap", { ...imap, cursor })).rejects.toThrow(invalid);
});

it.each(["gmail", "imap"] as const)("rejects a damaged or ambiguous %s page in full", async provider => {
  const isGmail = provider === "gmail";
  const request = isGmail ? gmail : imap;
  const page = isGmail ? label : folder;
  const row = isGmail ? item : message;
  const rows = (rows: unknown) => ({ ...page, [isGmail ? "items" : "messages"]: rows });
  for (const bad of [undefined, {}, false, [], rows(""), rows(null), rows([row, null]), rows([row, row]),
    rows([{ ...row, unread: "false" }]), rows([{ ...row, starred: 1 }]), rows([{ ...row, subject: {} }]),
    rows([{ ...row, hasAttachments: [] }])]) {
    await expect(readInboxPage(host(bad), provider, request)).rejects.toThrow(invalid);
  }
  for (const scope of [{ accountId: "two" }, { account: "two", accountId: "one" },
    { provider: isGmail ? "alibaba" : "gmail" }, { folder: "INBOX" }, { label: "INBOX" }]) {
    await expect(readInboxPage(host({ ...page, ...scope }), provider, request)).rejects.toThrow(invalid);
    await expect(readInboxPage(host(rows([{ ...row, ...scope }])), provider, request)).rejects.toThrow(invalid);
  }
  await expect(readInboxPage(host(null), provider, { ...request, kind: isGmail ? "list" : "sync" })).rejects.toThrow(invalid);
});

it("checks every IMAP UID, declared generation and cursor before making it actionable", async () => {
  const cursor = { uidValidity: 9, before: 10 };
  const next = { ...cursor, before: 7 };
  const badUid = [undefined, 0, -1, 4.5, "7", Number.NaN, 0x1_0000_0000];
  for (const bad of [
    ...badUid.flatMap(uid => [{ uidValidity: uid }, { messages: [{ uid }] }, { next: { ...next, before: uid } }]),
    { pending: true, messages: [null] }, { pending: "false" }, { messages: [{ ...message, epoch: 2 }] },
    { messages: [{ ...message, uidValidity: 2 }] }, { next: { ...next, folder: "INBOX" } },
    { next: { ...next, accountId: "two" } }, { next: { ...next, uidValidity: 10 } }, { next: cursor },
    { next: { ...cursor, before: 11 } }, { next: "invalid" },
  ]) {
    await expect(readInboxPage(host({ ...folder, ...bad }), "imap", { ...imap, cursor })).rejects.toThrow(invalid);
  }
  await expect(readInboxPage(host(null), "imap", { ...imap, cursor })).rejects.toThrow(invalid);
});

it("rejects invalid Gmail message identifiers and refuses a non-advancing page token", async () => {
  const request = { ...gmail, cursor: "opaque" };
  for (const key of [undefined, null, 4, "", "  ", ["one"]]) {
    await expect(readInboxPage(host({ items: [{ id: key }] }), "gmail", request)).rejects.toThrow(invalid);
  }
  for (const nextCursor of [false, "", "   ", [], "opaque"]) {
    await expect(readInboxPage(host({ ...label, nextCursor }), "gmail", request)).rejects.toThrow(invalid);
  }
});
