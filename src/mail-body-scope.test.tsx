import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AlibabaInbox } from "./AlibabaInbox";
import { CachedMailSearch } from "./CachedMailSearch";
import { GmailInbox } from "./GmailInbox";
import type { Invoke } from "./index";
import { readMailBody } from "./mail-body-scope";

beforeEach(() => {
  setLocale("en");
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const row = { id: "7", uid: 7, subject: "Calendar", sender: "Lee", from: "Lee", unread: true, replyTo: "lee@example.test" };
const part = { id: 0, name: "outline.txt", size: 2 };
const good = { ...row, summary: row, text: "My note", plainText: "My note", attachments: [part] };
const other = { ...good, text: "Other note", plainText: "Other note", attachments: [{ ...part, name: "other.txt" }] };
const invalid = "Could not verify this message. Try again.";
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => act(async () => { fireEvent.click(button(name)); });
const advance = (ms = 3_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const noop = () => {};

async function reader(provider: string, search: boolean, auto = true, holdRefresh = false) {
  const gmail = provider === "gmail";
  const account = { id: "a", address: "a@example.test", provider };
  const rows = [row, { ...row, uid: 6, id: "6", subject: "Later" }];
  const page = gmail ? { items: rows, nextCursor: null } : { messages: rows, uidValidity: 19, next: null };
  const hit = { ...row, account: "a", address: account.address, provider, epoch: gmail ? null : 19, folder: "INBOX" };
  const local = vi.fn(async request => request.kind === "search" ? { items: [hit], more: false } : []);
  let release!: () => void;
  const refresh = new Promise<void>(resolve => { release = resolve; });
  const cached = vi.fn().mockResolvedValue(good);
  const download = vi.fn().mockResolvedValue(good);
  const calls = vi.fn(async request => {
    switch (request.kind) {
      case "status": return { connected: true, read: true, modify: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedLabels": case "cachedFolders": return [];
      case "list": case "sync":
        if (holdRefresh) await refresh;
        return page;
      case "cachedPage": return page;
      case "cachedBody": return cached(request);
      case "read": return download(request);
      case "downloadAttachment": throw Error("mail_attachment_changed");
      default: throw Error("Unexpected operation");
    }
  });
  const invoke = calls as Invoke;
  const common = { invoke, id: "a", folderRefreshInterval: 0, isolated: true, autoMarkRead: true, autoDownloadMessageBody: auto } as const;
  await act(async () => {
    render(search
      ? <CachedMailSearch invoke={local as Invoke} gmail={invoke} alibaba={invoke} accounts={[account]} current="a"
        autoMarkRead autoDownloadMessageBody={auto} canDownloadFromCurrent observedReadAccess={new Map()} />
      : gmail ? <GmailInbox {...common} address={account.address} label="INBOX" setLabel={noop} onGrant={noop} onGrantLost={noop} />
      : <AlibabaInbox {...common} folder="INBOX" setFolder={noop} onConfigured={noop} onBusy={noop}
        discard={() => true} onReply={noop} />);
  });
  if (search) {
    fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "calendar" } });
    await click("Search");
  }
  await advance(1_000);
  const miss = () => gmail ? cached.mockResolvedValueOnce(null) : cached.mockRejectedValueOnce(Error("mail_cache_empty"));
  const noWrites = () => {
    const allowed = ["status", "credentialStatus", "cachedLabels", "cachedFolders", "cachedPage", "list", "sync", "cachedBody", "read"];
    expect(calls.mock.calls.filter(([q]) => !allowed.includes(q.kind))).toEqual([]);
    expect(local.mock.calls.filter(([q]) => !["search", "listViews"].includes(q.kind))).toEqual([]);
  };
  return { cached, download, noWrites, miss, release };
}

function expectRejected() {
  expect(screen.queryByText("Other note")).toBeNull();
  expect(screen.queryByText("other.txt")).toBeNull();
  expect(screen.getByText(invalid).closest("article")).not.toBeNull();
  expect(screen.queryByText("This message is not available offline. Download it explicitly to read it.")).toBeNull();
}

for (const provider of ["alibaba", "gmail"]) {
  const wrong = provider === "gmail" ? { ...other, id: "6" } : { ...other, summary: { ...row, folder: "Archive" } };
  for (const search of [false, true]) {
    const where = provider + (search ? " search" : " inbox");

    it(where + " rejects a mismatched cache result before rendering and retries only that message", async () => {
      const { cached, download, noWrites } = await reader(provider, search);
      cached.mockResolvedValueOnce(wrong);
      await click(/Calendar/);
      await advance();
      expectRejected();
      expect(screen.queryByRole("button", { name: "Download message body" })).toBeNull();
      expect(cached).toHaveBeenCalledTimes(1);
      expect(download).not.toHaveBeenCalled();
      noWrites();
      await click("Try again");
      expect(screen.getByText("My note")).toBeTruthy();
      expect(cached.mock.calls[1]).toEqual(cached.mock.calls[0]);
      expect(download).not.toHaveBeenCalled();
    });

    it(where + " ignores an invalid late response after leaving the reader and opening again", async () => {
      const { cached, download } = await reader(provider, search);
      let finish!: (body: unknown) => void;
      cached.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
      await click(/Calendar/);
      await advance(400);
      await click(search ? "Back to search results" : "Cancel opening");
      await click(/Calendar/);
      expect(screen.getByText("My note")).toBeTruthy();
      await act(async () => finish(wrong));
      expect(screen.queryByText(invalid)).toBeNull();
      expect(screen.getByText("My note")).toBeTruthy();
      expect(download).not.toHaveBeenCalled();
    });

    it(where + " handles a cache miss on retry without starting a download", async () => {
      const { cached, miss, download, noWrites } = await reader(provider, search);
      cached.mockResolvedValueOnce({ ...other, attachments: [null] });
      miss();
      await click(/Calendar/);
      expectRejected();
      await click("Try again");
      expect(button("Download message body")).toBeTruthy();
      expect(download).not.toHaveBeenCalled();
      noWrites();
    });

    it(where + " keeps verified content and stale attachment protection on a failed refresh", async () => {
      const { download } = await reader(provider, search);
      await click(/Calendar/);
      await click(/Download attachment outline/);
      download.mockResolvedValueOnce({ ...other, summary: { ...row, accountId: "unrelated" } });
      await click("Refresh message for attachments");
      expectRejected();
      expect(screen.getByText("My note")).toBeTruthy();
      expect(button(/Download attachment outline/).getAttribute("aria-disabled")).toBe("true");
      await click("Refresh message for attachments");
      expect(button(/Download attachment outline/).getAttribute("aria-disabled")).toBeNull();
      expect(screen.queryByText(invalid)).toBeNull();
      expect(download).toHaveBeenCalledTimes(2);
    });

    it(where + " preserves the verified HTML if the inline image update belongs to another message", async () => {
      const { cached, download } = await reader(provider, search);
      cached.mockResolvedValueOnce({ ...good, html: '<p>Saved HTML</p><img src="cid:local">', inlineImages: undefined });
      download.mockResolvedValueOnce(wrong);
      await click(/Calendar/);
      expect(screen.getByText("Saved HTML")).toBeTruthy();
      expect(screen.queryByText("Other note")).toBeNull();
      expect(screen.queryByText("other.txt")).toBeNull();
      expect(download).toHaveBeenCalledTimes(1);
    });

    it(where + " rejects an automatic download for a different account and permits an explicit retry", async () => {
      const { miss, download, noWrites } = await reader(provider, search);
      miss();
      download.mockResolvedValueOnce({ ...other, accountId: "b" });
      await click(/Calendar/);
      await advance();
      expectRejected();
      expect(download).toHaveBeenCalledTimes(1);
      noWrites();
      await click("Download message body");
      expect(screen.getByText("My note")).toBeTruthy();
      expect(download.mock.calls[1]).toEqual(download.mock.calls[0]);
    });
  }

  it(provider + " rejects a wrong account while the automatic list refresh is pending", async () => {
    const { cached, download, noWrites, release } = await reader(provider, false, true, true);
    cached.mockResolvedValueOnce({ ...other, account: "other" });
    try {
      expect(button("Refresh from server").matches(":disabled")).toBe(true);
      await click(/Calendar/);
      expectRejected();
      await click("Try again");
      expect(screen.getByText("My note")).toBeTruthy();
      expect(download).not.toHaveBeenCalled();
      noWrites();
    } finally {
      await act(async () => release());
    }
  });
}

const imapRef = { accountId: "a", uid: 7, uidValidity: 19, folder: "Archive" };
const gmailRef = { accountId: "a", id: "7" };
const lookup = (body: unknown) => vi.fn().mockResolvedValue(body) as Invoke;

it.each([
  ["UID", { uid: 8 }],
  ["summary UID", { summary: { uid: 8 } }],
  ["UIDVALIDITY", { uidValidity: 20 }],
  ["summary epoch", { summary: { epoch: 20 } }],
  ["folder", { folder: "INBOX" }],
  ["summary folder", { summary: { folder: "INBOX" } }],
  ["account alias", { account: "a", accountId: "b" }],
  ["provider", { provider: "gmail" }],
  ["attachment from another generation", { attachments: [{ ...part, uidValidity: 20 }] }],
] as const)("rejects IMAP %s conflicts before exposing the body", async (_name, fields) => {
  await expect(readMailBody(lookup({ text: "Other note", ...fields }), imapRef, "cachedBody")).rejects.toThrow("mail_body_invalid");
});

it.each([
  ["summary ID", { summary: { id: "8" } }],
  ["summary provider", { summary: { provider: "alibaba" } }],
  ["missing ID value", { id: null }],
  ["summary structure", { summary: [] }],
  ["non-text content", { plainText: {} }],
  ["malformed HTML", { html: 42 }],
  ["malformed inline collection", { inlineImages: null }],
  ["malformed inline item", { inlineImages: [null] }],
  ["malformed inline CID", { inlineImages: [{ cid: 9, src: "" }] }],
  ["foreign inline image", { inlineImages: [{ cid: "part", src: "", accountId: "b" }] }],
  ["malformed attachments", { attachments: "file" }],
  ["ambiguous part", { attachments: [part, part] }],
  ["non-numeric part", { attachments: [{ ...part, id: "part" }] }],
  ["negative size", { attachments: [{ ...part, size: -1 }] }],
  ["missing filename", { attachments: [{ ...part, name: null }] }],
  ["malformed selection", { attachments: [{ ...part, selection: [] }] }],
  ["foreign attachment", { attachments: [{ ...part, account: "b" }] }],
] as const)("rejects Gmail %s before exposing the body", async (_name, fields) => {
  await expect(readMailBody(lookup({ plainText: "Other note", ...fields }), gmailRef, "read")).rejects.toThrow("mail_body_invalid");
});

it("accepts old text-only results, legitimate null plain text and multiple Gmail labels", async () => {
  const gmail = { id: "7", label: "Archive", folder: null, plainText: null, html: "<b>News</b>", attachments: [part] };
  await expect(readMailBody(lookup(gmail), gmailRef, "cachedBody")).resolves.toBe(gmail);
  const old = { text: "Old body" };
  await expect(readMailBody(lookup(old), imapRef, "read")).resolves.toBe(old);
  await expect(readMailBody(lookup({ plainText: "" }), gmailRef, "cachedBody")).resolves.toEqual({ plainText: "" });
});

it("recognizes an absent cache entry but rejects absent or empty download records", async () => {
  await expect(readMailBody(lookup(null), gmailRef, "cachedBody")).resolves.toBeNull();
  for (const value of [null, [], {}, undefined]) {
    await expect(readMailBody(lookup(value), imapRef, "read")).rejects.toThrow("mail_body_invalid");
  }
});
