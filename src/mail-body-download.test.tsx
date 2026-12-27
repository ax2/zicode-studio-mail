import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { AlibabaInbox } from "./AlibabaInbox";
import { CachedMailSearch } from "./CachedMailSearch";
import { GmailInbox } from "./GmailInbox";
import { MailPreviewActive } from "./MailAttachments";
import type { Invoke } from "./index";

beforeEach(() => {
  vi.useFakeTimers();
  setLocale("en");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const row = { id: "1", uid: 1, from: "Sender", sender: "Sender", subject: "Calendar", date: "", unread: true };
const click = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

function source(gmail: boolean, inline = false) {
  let complete!: () => void;
  const pending = new Promise<void>(resolve => { complete = resolve; });
  const page = gmail ? { items: [row], nextCursor: null } : { messages: [row], uidValidity: 7, next: null };
  const calls = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "status": return { connected: true, read: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedLabels": case "cachedFolders": return [];
      case "cachedPage": case "sync": case "list": return page;
      case "cachedBody":
        await pending;
        if (inline) return { ...row, summary: row, html: '<p>Cached note</p><img src="cid:local@example.test">' };
        if (gmail) return null;
        throw Error("mail_cache_empty");
      case "read": return { ...row, summary: row, text: "Downloaded note", plainText: "Downloaded note" };
      default: throw Error("Unexpected operation");
    }
  });
  return {
    invoke: calls as Invoke,
    requests: (kind: string) => calls.mock.calls.filter(([r]) => r.kind === kind).map(([r]) => r),
    resolve: () => act(async () => { complete(); }),
  };
}

const noop = () => {};
const manual = "Download message body";
const conditions = ["disabled", "disabled then enabled", "inactive", "revoked", "offline", "hidden", "reopened",
  "enabled afterwards", "disabled with inline images", "allowed", "allowed with inline images"] as const;

for (const provider of ["gmail", "alibaba"]) {
  it.each(conditions)(provider + " checks permission after a slow cache lookup when %s", async change => {
    const gmail = provider === "gmail";
    const inline = change.endsWith("with inline images");
    const { invoke, requests, resolve } = source(gmail, inline);
    const common = { invoke, id: "a", folderRefreshInterval: 0, isolated: true } as const;
    function inbox(enabled = true, active = true, revoked = false) {
      return <MailPreviewActive.Provider value={active}>
        {gmail ? <GmailInbox {...common} address="a@example.test" label="INBOX" setLabel={noop}
          onGrant={noop} onGrantLost={noop} grantLoss={revoked ? "connection" : undefined} autoDownloadMessageBody={enabled} /> :
          <AlibabaInbox {...common} folder="INBOX" setFolder={noop} onConfigured={noop} onBusy={noop}
            discard={() => true} onReply={noop} readRejected={revoked} autoDownloadMessageBody={enabled} />}
      </MailPreviewActive.Provider>;
    }
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(inbox(change !== "enabled afterwards")); });
    await click(/Calendar/);
    expect(requests("cachedBody")).toHaveLength(1);
    if (change.startsWith("disabled")) view.rerender(inbox(false));
    if (change === "enabled afterwards" || change === "disabled then enabled") view.rerender(inbox());
    if (change === "inactive") view.rerender(inbox(true, false));
    if (change === "revoked") view.rerender(inbox(true, true, true));
    if (change === "offline") vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    if (change === "hidden") vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    if (change === "reopened") {
      view.rerender(inbox(true, false));
      view.rerender(inbox());
    }
    await resolve();
    if (!change.startsWith("allowed")) {
      expect(requests("read")).toEqual([]);
      if (inline) expect(screen.getByText("Cached note")).toBeTruthy();
      if (change !== "disabled") return;
      await click(manual);
    }
    expect(requests("read")).toEqual([{ kind: "read", accountId: "a", ...(gmail ? { id: "1" } : { uid: 1, uidValidity: 7 }) }]);
    expect(screen.getByText("Downloaded note")).toBeTruthy();
  });
}

it.each(["enable", "reopen", "reconnect", "grant"])("does not revive an old search selection on %s", async change => {
  const { invoke, requests, resolve } = source(true);
  const account = { provider: "gmail", id: "a", address: "a@example.test" };
  const local = vi.fn(async () => ({
    items: [{ ...row, provider: "gmail", account: "a", address: account.address, epoch: null }], more: false,
  }));
  const search = (enabled = true, active = true, access = true) => <CachedMailSearch invoke={local as Invoke} gmail={invoke}
    canDownloadFromCurrent={access}
    accounts={[account]} current="a" autoDownloadMessageBody={enabled} active={active} observedReadAccess={new Map()} />;
  const view = render(search(change !== "enable", true, change !== "grant"));
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "calendar" } });
  await click("Search");
  await click(/Calendar/);
  expect(requests("cachedBody")).toHaveLength(1);
  if (change === "reopen") view.rerender(search(true, false));
  if (change === "reconnect") fireEvent(window, new Event("offline"));
  view.rerender(search());
  await resolve();
  expect(requests("read")).toEqual([]);
  await click(manual);
  expect(requests("read")).toHaveLength(1);
  expect(screen.getByText("Downloaded note")).toBeTruthy();
});
