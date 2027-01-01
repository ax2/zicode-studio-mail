import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Mail, type Invoke } from "./index";

let nav: HTMLElement;
const releases: (() => void)[] = [];
beforeEach(() => {
  setLocale("en");
  vi.useFakeTimers();
  nav = document.body.appendChild(document.createElement("aside"));
});
afterEach(async () => {
  cleanup();
  await act(async () => { for (const release of releases.splice(0)) release(); });
  nav.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function deferred() {
  let finish!: (value: unknown) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<unknown>((resolve, reject) => { finish = resolve; fail = reject; });
  releases.push(() => finish(null));
  return { promise, finish, fail };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const advance = async (ms = 1_000) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
async function click(name: string | RegExp) {
  const origin = button(name);
  expect(origin.matches(":disabled"), String(name)).toBe(false);
  await act(async () => { origin.focus(); fireEvent.click(origin); });
  return origin;
}

const first = { id: "one", uid: 7, subject: "Calendar", unread: true, sender: "A", from: "A" };
const second = { ...first, id: "two", uid: 8, subject: "Other mail" };
const cached = (message = first) => ({
  ...message, summary: message, plainText: "Reading " + message.subject, text: "Reading " + message.subject,
});

async function openMailbox(provider: string) {
  const gmail = provider === "gmail";
  const page = (rows = [first, second], validity = 1) =>
    gmail ? { items: rows } : { messages: rows, uidValidity: validity };
  const sync = deferred(), lookup = deferred();
  const refresh = vi.fn().mockResolvedValue(page()).mockReturnValueOnce(sync.promise);
  const read = vi.fn().mockResolvedValue(cached(second)).mockReturnValueOnce(lookup.promise);
  const local = vi.fn(async q => q.kind === "accounts"
    ? [{ id: "a", provider, address: "first@example.test" }, { id: "b", provider, address: "second@example.test" }] : []);
  const remote = vi.fn(async q => {
    switch (q.kind) {
      case "credentialStatus": return { configured: true, enabled: true };
      case "status": return { connected: true, read: true, modify: true };
      case "cachedFolders": case "cachedLabels":
        return [{ id: gmail ? "Label_Archive" : "Archive", name: "Archive", type: "user" }];
      case "cachedPage": return page();
      case "list": case "sync": return refresh(q);
      case "cachedBody": return read(q);
      default: throw Error("Unexpected request");
    }
  });
  await act(async () => {
    render(<Mail navigationTarget={nav} invoke={local as Invoke}
      transport={remote as Invoke} gmailTransport={remote as Invoke} />);
  });
  await advance();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(button("Refresh from server").matches(":disabled")).toBe(true);
  const noMutations = () => {
    expect(remote.mock.calls.map(([q]) => q.kind).filter(kind =>
      !["credentialStatus", "status", "cachedFolders", "cachedLabels", "cachedPage", "list", "sync", "cachedBody"].includes(kind))).toEqual([]);
    expect(local.mock.calls.some(([q]) => ["setStar", "stageStar", "save"].includes(q.kind))).toBe(false);
  };
  return { page, sync, lookup, read, refresh, noMutations };
}

for (const provider of ["alibaba", "gmail"]) {
  it.each([true, false])("reads " + provider + " cache during automatic refresh (list first=%s)", async listFirst => {
    const { page, lookup, sync, read, noMutations } = await openMailbox(provider);
    await click(/Calendar/);
    expect(read).toHaveBeenCalledWith(expect.objectContaining(provider === "gmail"
      ? { accountId: "a", id: "one" } : { accountId: "a", uid: 7, uidValidity: 1 }));
    if (listFirst) {
      await act(async () => sync.finish(page([second, first])));
      expect(button(/Other mail/).matches(":disabled")).toBe(true);
    }
    await act(async () => lookup.finish(cached()));
    await advance();
    expect(screen.getByText("Reading Calendar")).toBeTruthy();
    if (!listFirst) {
      expect(button("Refresh from server").matches(":disabled")).toBe(true);
      expect(button("Mark as read").matches(":disabled")).toBe(true);
      expect(screen.getAllByRole("button", { name: "Star message" }).every(el => el.matches(":disabled"))).toBe(true);
      await act(async () => sync.finish(page([second, first])));
    }
    expect(screen.getByText("Reading Calendar")).toBeTruthy();
    expect(button(/Calendar/).getAttribute("aria-pressed")).toBe("true");
    expect(button("Refresh from server").matches(":disabled")).toBe(false);
    noMutations();
  });

  it("allows " + provider + " offline reading and local search during a disconnected refresh", async () => {
    const { lookup, sync, page, refresh, noMutations } = await openMailbox(provider);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await act(async () => { window.dispatchEvent(new Event("offline")); });
    await click(/Calendar/);
    await act(async () => lookup.finish(cached()));
    expect(screen.getByText("Reading Calendar")).toBeTruthy();
    await click("Search");
    expect(document.activeElement).toBe(screen.getByRole("searchbox"));
    await click("Close mail search");
    expect(screen.getByText("Reading Calendar")).toBeTruthy();
    online.mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await advance();
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => sync.finish(page([second])));
    expect(screen.getByText("Reading Calendar")).toBeTruthy();
    await advance();
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Reading Calendar")).toBeTruthy();
    noMutations();
  });

  it("abandons a delayed " + provider + " body when the new list removes the row", async () => {
    const { page, lookup, sync, noMutations } = await openMailbox(provider);
    await click(/Calendar/);
    await advance();
    expect(button("Cancel opening")).toBeTruthy();
    await act(async () => sync.finish(page([second])));
    expect(screen.queryByText("Cancel opening")).toBeNull();
    await click(/Other mail/);
    await act(async () => lookup.finish(cached()));
    expect(screen.queryByText("Reading Calendar")).toBeNull();
    expect(screen.getByText("Reading Other mail")).toBeTruthy();
    noMutations();
  });
}

for (const provider of ["alibaba", "gmail"]) {
  it.each(["missing", "failure"])("shows a " + provider + " cache %s without a download during refresh", async reason => {
    const { lookup, sync, page, read, noMutations } = await openMailbox(provider);
    await click(/Calendar/);
    await act(async () => {
      if (reason === "failure") lookup.fail(Error("mail_storage"));
      else if (provider === "gmail") lookup.finish(null);
      else lookup.fail(Error("mail_cache_empty"));
    });
    const action = button(reason === "failure" ? "Try again" : "Download message body");
    expect(action.matches(":disabled")).toBe(reason === "missing");
    expect(screen.getByText(reason === "failure" ? "Could not access local mail data." :
      "This message is not available offline. Download it explicitly to read it.")).toBeTruthy();
    if (reason === "failure") {
      read.mockResolvedValueOnce(cached());
      await click("Try again");
      expect(screen.getByText("Reading Calendar")).toBeTruthy();
      expect(button("Refresh from server").matches(":disabled")).toBe(true);
    }
    await act(async () => sync.finish(page()));
    if (reason === "missing") expect(action.matches(":disabled")).toBe(false);
    expect(read).toHaveBeenCalledTimes(reason === "missing" ? 1 : 2);
    noMutations();
  });

  it("can cancel a " + provider + " cache lookup without releasing refresh or painting a late body", async () => {
    const { sync, lookup, read, noMutations } = await openMailbox(provider);
    await click(/Calendar/);
    await advance();
    await click("Cancel opening");
    expect(document.activeElement).toBe(button(/Calendar/));
    expect(button("Refresh from server").matches(":disabled")).toBe(true);
    await click(/Other mail/);
    await act(async () => lookup.finish(cached()));
    await act(async () => sync.fail(Error("mail_network")));
    expect(screen.getByText("Reading Other mail")).toBeTruthy();
    expect(screen.queryByText("Reading Calendar")).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    noMutations();
  });

  it.each(["account", "folder"])("leaves a pending " + provider + " preview on %s change", async target => {
    const { page, sync, lookup, noMutations } = await openMailbox(provider);
    await click(/Calendar/);
    await advance();
    const next = target === "account" ? /Open mailbox second@example/ : "Archive";
    await click(next);
    expect(button(next).hasAttribute("aria-current")).toBe(true);
    expect(screen.queryByText("Cancel opening")).toBeNull();
    await act(async () => { lookup.finish(cached()); sync.finish(page([first])); });
    expect(screen.queryByText("Reading Calendar")).toBeNull();
    expect(screen.queryByRole("article", { name: "Selected message" })).toBeNull();
    expect(button(next).hasAttribute("aria-current")).toBe(true);
    noMutations();
  });

  it("keeps manual " + provider + " refresh exclusive and restores ordinary prefetch after an explicit open", async () => {
    const { lookup, read, sync, page, refresh, noMutations } = await openMailbox(provider);
    await click(/Calendar/);
    await act(async () => lookup.finish(cached()));
    await act(async () => sync.finish(page()));
    const manual = deferred();
    refresh.mockReturnValueOnce(manual.promise);
    await click("Refresh from server");
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(button(/Calendar/).matches(":disabled")).toBe(true);
    expect(button("Search").matches(":disabled")).toBe(true);
    await act(async () => manual.finish(page()));
    read.mockResolvedValueOnce(cached());
    await click(/Calendar/);
    await advance(3_000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(read.mock.calls[2][0]).toMatchObject(provider === "gmail" ? { id: "two" } : { uid: 8 });
    noMutations();
  });

  it("keeps a canceled " + provider + " selection closed when the same row returns", async () => {
    const { lookup, sync, page, noMutations } = await openMailbox(provider);
    await click(/Calendar/);
    await advance();
    await click("Cancel opening");
    await act(async () => { sync.finish(page()); lookup.finish(cached()); });
    expect(button(/Calendar/).getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("article", { name: "Selected message" })).toBeNull();
    noMutations();
  });

  it("never prefetches a neighbor from a " + provider + " cache-only opening", async () => {
    const { lookup, read, sync, page, noMutations } = await openMailbox(provider);
    await click(/Calendar/);
    await act(async () => lookup.finish(cached()));
    await act(async () => sync.finish(page()));
    await advance(4_000);
    expect(read).toHaveBeenCalledTimes(1);
    noMutations();
  });
}

it("does not keep the same IMAP UID across mailbox generations", async () => {
  const { page, lookup, sync, noMutations } = await openMailbox("alibaba");
  await click(/Calendar/);
  await act(async () => lookup.finish(cached()));
  expect(screen.getByText("Reading Calendar")).toBeTruthy();
  await act(async () => sync.finish(page([{ ...first, subject: "Reused UID" }], 2)));
  expect(screen.queryByText("Reading Calendar")).toBeNull();
  expect(button(/Reused UID/).getAttribute("aria-pressed")).toBe("false");
  noMutations();
});
