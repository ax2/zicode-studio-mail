import {act,cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {Mail,type Invoke} from "./index";
import {setLocale} from "@zicode/studio-sdk";
type Input=Record<string,unknown>;
const account=(id:string)=>({id,provider:"gmail",address:id+"@example.test"});
const draft={id:"d",revision:4,recipient:"recipient@example.test",subject:"Saved subject",body:"Body checked before sending"};
const entry={id:"abc",from:"News <sender@example.test>",subject:"Inbox fixture",date:"today",snippet:"preview"};
afterEach(()=>{cleanup();vi.restoreAllMocks();setLocale("en")});
function fixture(remote:(r:Input)=>Promise<unknown>,accounts=[account("one")],prepare?: (request: Input) => Promise<unknown>, openDefaultBrowserSettings?: () => Promise<void>, openMailLink?: (url: string) => Promise<void>){
  setLocale("en");
  const local=vi.fn(async(r:Input)=>r.kind==="accounts"?accounts:[draft]);
  let attempts = 0;
  const transport = vi.fn(async (request: Input) => request.kind === "prepareConnect"
    ? prepare?.(request) ?? { attemptId: `attempt-${++attempts}` }
    : remote(request));
  const view=render(<Mail openDefaultBrowserSettings={openDefaultBrowserSettings} openMailLink={openMailLink} invoke={local as Invoke} gmailTransport={transport as Invoke} transport={vi.fn(()=>{throw Error("Wrong provider")}) as Invoke}/>);
  return {...view,calls:transport};
}

it("reviews the real destination in a Gmail HTML link and opens only the confirmed canonical URL", async () => {
  const open = vi.fn(async (_url: string) => {});
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") return { items: [entry], nextCursor: null };
    if (request.kind === "cachedBody") return {
      ...entry, plainText: null, html: '<a href="HTTPS://different.example.test:443/check?from=mail" target="_blank" ping="https://example.invalid">https://example.test/check</a><img src="https://example.invalid/pixel">',
    };
    throw Error("unexpected request");
  }, undefined, undefined, undefined, open);
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  const link = await screen.findByRole("button", { name: "https://example.test/check" });
  const requestsBeforeReview = calls.mock.calls.length;
  expect(link.hasAttribute("href") || link.hasAttribute("ping")).toBe(false);
  expect(screen.queryByRole("img")).toBeNull();
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(link);
  const dialog = within(screen.getByRole("dialog", { name: "Open email link?" }));
  expect(dialog.getByText("different.example.test")).toBeTruthy();
  expect(dialog.getByText("https://different.example.test/check?from=mail")).toBeTruthy();
  expect(dialog.getByText("The link text differs from the destination.")).toBeTruthy();
  expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Cancel" }));
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(document.activeElement).toBe(link);
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(link);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Open in Studio browser" }));
  expect(open).toHaveBeenCalledExactlyOnceWith("https://different.example.test/check?from=mail");
  expect(calls).toHaveBeenCalledTimes(requestsBeforeReview);
});

it("asks for Gmail management permission without sending or crossing equal account message IDs", async () => {
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: true, send: request.accountId === "one" };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") return { items: [{ ...entry, hasAttachments: true }], nextCursor: null };
    if (request.kind === "connect") return { connected: true, read: true, send: true, modify: true };
    throw Error("unexpected request");
  }, [account("one"), account("two")]);
  await screen.findByText("Gmail requires permission to mark, move, or trash messages.");
  await screen.findByText("Has attachments");
  const checkbox = () => screen.getByRole("checkbox", { name: "Select message: Inbox fixture" });
  fireEvent.click(checkbox());
  expect(screen.getByRole("button", { name: "Mark as read" })).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByRole("button", { name: "Authorize mail management" }));
  await waitFor(() => expect(calls).toHaveBeenCalledWith({ kind: "connect", send: true, modify: true, accountId: "one", attemptId: "attempt-1" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Mark as read" })).toHaveProperty("disabled", false));
  fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: "two" } });
  await waitFor(() => expect(checkbox()).toHaveProperty("checked", false));
  expect(screen.queryByRole("region", { name: /Selected messages/ })).toBeNull();
  expect(calls.mock.calls.some(([request]) => request.kind === "send" || request.kind === "modifyMessages")).toBe(false);
});

it("scopes Gmail actions, reloads partial failures, and creates a forward without sending", async () => {
  const second = { ...entry, id: "two", subject: "Second fixture", unread: true };
  const first = { ...entry, unread: true };
  let items = [first, second];
  const forward = { ...draft, id: "forward", revision: 1, subject: "Fwd: Inbox fixture", recipient: "", body: "> fixture" };
  const { calls } = fixture(async request => {
    switch (request.kind) {
      case "status": return { connected: true, read: true, modify: true };
      case "cachedLabels": return [{ id: "Label_Move", name: "Project", type: "user" }];
      case "cachedPage": case "list": return { items, nextCursor: null };
      case "cachedBody": return { ...first, plainText: "Saved body" };
      case "delivery": return { status: null };
      case "forwardDraft": return forward;
      case "modifyMessages": {
        if ((request.removeLabels as string[]).includes("UNREAD")) {
          items = [{ ...first, unread: false }, second];
          return { completed: ["abc"], incomplete: [], unknown: ["two"], error: "gmail_network" };
        }
        if ((request.removeLabels as string[]).includes("INBOX")) items = items.filter(item => !(request.ids as string[]).includes(item.id));
        else items = [{ ...first, unread: true }, second];
        return { completed: request.ids, incomplete: [], unknown: [], error: null };
      }
      case "trashMessages":
        items = [];
        return { completed: request.ids, incomplete: [], unknown: [], error: null };
      default: throw Error("unexpected request");
    }
  });
  const row = await screen.findByRole("button", { name: /Inbox fixture/ });
  fireEvent.click(row);
  await screen.findByText("Saved body");
  fireEvent.click(screen.getByRole("button", { name: "Forward email" }));
  await waitFor(() => expect(screen.getByLabelText("Message body")).toHaveProperty("value", forward.body));
  const select = (subject: string) => fireEvent.click(screen.getByRole("checkbox", { name: `Select message: ${subject}` }));
  select("Inbox fixture"); select("Second fixture");
  const batch = (count: number) => within(screen.getByRole("region", { name: `Selected messages: ${count}` }));
  fireEvent.click(batch(2).getByRole("button", { name: "Mark as read" }));
  await screen.findByText(/Completed: 1; not completed: 0; unknown: 1/);
  expect(calls).toHaveBeenCalledWith({ kind: "modifyMessages", accountId: "one", ids: ["abc", "two"], addLabels: [], removeLabels: ["UNREAD"] });
  expect(calls).toHaveBeenCalledWith({ kind: "list", accountId: "one", label: "INBOX", cursor: null, limit: 20 });
  expect(within(row).getByText("Read")).toBeTruthy();
  const reader = within(screen.getByRole("region", { name: "Manage this message" }));
  const cachedReads = calls.mock.calls.filter(([request]) => request.kind === "cachedPage").length;
  fireEvent.click(reader.getByRole("button", { name: "Mark as unread" }));
  await waitFor(() => expect(within(row).getByText("Unread")).toBeTruthy());
  expect(within(screen.getByRole("article", { name: "Selected message" })).getByText("Unread")).toBeTruthy();
  expect(calls.mock.calls.filter(([request]) => request.kind === "cachedPage")).toHaveLength(cachedReads);
  fireEvent.change(reader.getByRole("combobox", { name: "Move to folder" }), { target: { value: "Label_Move" } });
  await waitFor(() => expect(row.isConnected).toBe(false));
  expect(calls).toHaveBeenCalledWith({ kind: "modifyMessages", accountId: "one", ids: ["abc"], addLabels: ["Label_Move"], removeLabels: ["INBOX"] });
  select("Second fixture");
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  fireEvent.click(batch(1).getByRole("button", { name: "Move to Trash" }));
  await screen.findByText("No messages on this page.");
  expect(confirm).toHaveBeenCalledWith("Move 1 message(s) to Trash?");
  expect(calls).toHaveBeenCalledWith({ kind: "trashMessages", accountId: "one", ids: ["two"] });
  expect(calls).toHaveBeenCalledWith({ kind: "forwardDraft", accountId: "one", id: "abc" });
  expect(calls.mock.calls.some(([request]) => request.kind === "send")).toBe(false);
});
it("shows cached Gmail senders and dates with recipients from the same saved message", async () => {
  const actual = { ...entry, sentAtMs: Date.parse("2026-12-10T05:00:00Z"), internalDate: 1, to: "Inbox Team <team@example.test>" };
  const legacy = { ...entry, id: "legacy", subject: "Legacy message", date: "Thu, 10 Dec 2026 13:00:00 +0800" };
  const undated = { ...entry, id: "unknown", subject: "Undated message", date: "Dec 2026 GMT", internalDate: 0 };
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") return { items: [actual, legacy, undated], nextCursor: null };
    if (request.kind === "cachedBody") return request.id === actual.id
      ? { ...actual, cc: "reviewer@example.test <img src=fixture>", plainText: "Cached body" } : null;
    throw Error("Unexpected request");
  });
  const row = await screen.findByRole("button", { name: /Inbox fixture/ });
  expect(within(row).getByText(actual.from)).toBeTruthy();
  expect(row.querySelector("time")?.dateTime).toBe("2026-12-10T05:00:00.000Z");
  expect(screen.getByRole("button", { name: /Legacy message/ }).querySelector("time")?.dateTime).toBe("2026-12-10T05:00:00.000Z");
  fireEvent.click(row);
  const reader = await screen.findByRole("article", { name: "Selected message" });
  const reading = within(reader);
  expect(reading.getByRole("heading", { name: actual.subject })).toBeTruthy();
  expect(reading.getByText("Mail from").nextElementSibling?.textContent).toBe(actual.from);
  expect(reading.getByText("Mail to").nextElementSibling?.textContent).toBe(actual.to);
  expect(await reading.findByText("reviewer@example.test <img src=fixture>")).toBeTruthy();
  expect(reader.querySelector("header img")).toBeNull();
  expect(reader.querySelector("time")?.dateTime).toBe("2026-12-10T05:00:00.000Z");
  fireEvent.click(screen.getByRole("button", { name: /Undated message/ }));
  await reading.findByRole("heading", { name: "Undated message" });
  expect(reading.queryByText("Mail to")).toBeNull();
  expect(reading.queryByText("Mail cc")).toBeNull();
  expect(reader.querySelector("time")).toBeNull();
  expect(calls.mock.calls.map(([request]) => request.kind)).not.toContain("read");
});

it("binds a late account-switch cancellation to the original Gmail sign-in", async () => {
  const pending = new Map<unknown, (result: unknown) => void>();
  let deliverCancel!: () => void;
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedPage" || request.kind === "cachedLabels") return null;
    if (request.kind === "connect") return new Promise(resolve => pending.set(request.attemptId, resolve));
    if (request.kind === "cancelConnect") return new Promise(resolve => {
      deliverCancel = () => { pending.delete(request.attemptId); resolve(null); };
    });
    throw Error("Unexpected Gmail request");
  }, [account("one"), account("two")]);
  const select = await screen.findByRole("combobox", { name: "Mail account" });
  async function start() {
    const button = await screen.findByRole("button", { name: "Sign in to read Gmail" });
    await waitFor(() => expect(button.matches(":disabled")).toBe(false));
    fireEvent.click(button);
  }
  await start();
  await waitFor(() => expect(pending.has("attempt-1")).toBe(true));
  fireEvent.change(select, { target: { value: "two" } });
  await waitFor(() => expect(select).toHaveProperty("value", "two"));
  await waitFor(() => expect(deliverCancel).toBeTypeOf("function"));
  fireEvent.change(select, { target: { value: "one" } });
  await waitFor(() => expect(select).toHaveProperty("value", "one"));
  await start();
  await waitFor(() => expect(pending.has("attempt-2")).toBe(true));
  await act(async () => deliverCancel());
  expect(pending.has("attempt-1")).toBe(false);
  expect(calls.mock.calls.map(([request]) => request).filter(request => request.kind === "cancelConnect"))
    .toEqual([{ kind: "cancelConnect", accountId: "one", attemptId: "attempt-1" }]);
  await act(async () => pending.get("attempt-2")?.({ connected: true, read: true }));
  await screen.findByText("Gmail is connected for reading.");
});

it("retires a preparation that arrives after the user canceled without opening Google sign-in", async () => {
  let prepared!: (result: unknown) => void;
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: false };
    if (["cachedPage", "cachedLabels", "cancelConnect"].includes(String(request.kind))) return null;
    throw Error("Unexpected Gmail request");
  }, [account("one")], () => new Promise(resolve => { prepared = resolve; }));
  const signIn = await screen.findByRole("button", { name: "Sign in to read Gmail" });
  await waitFor(() => expect(signIn.matches(":disabled")).toBe(false));
  fireEvent.click(signIn);
  fireEvent.click(await screen.findByRole("button", { name: "Cancel sign-in" }));
  await screen.findByText("Sign-in canceled.");
  await act(async () => prepared({ attemptId: "old" }));
  expect(calls).toHaveBeenCalledWith({ kind: "cancelConnect", accountId: "one", attemptId: "old" });
  expect(calls.mock.calls.some(([request]) => request.kind === "connect" || request.kind === "cancel")).toBe(false);
});

it.each([false, true])("rechecks Gmail read access after attachment permission denial: %s", async readAllowed => {
  let statusReads = 0;
  const { calls } = fixture(async request => {
    if (request.kind === "status") return ++statusReads === 1
      ? { connected:true, read:true, send:true } : { connected:true, read:readAllowed, send:true };
    if (request.kind === "cachedPage") return { items:[entry], nextCursor:null };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedBody") return { ...entry, plainText:"Cached body", attachments:[{ id:0, name:"fixture.txt", size:10 }] };
    if (request.kind === "downloadAttachment") throw Error("gmail_permission_denied");
    throw Error("unexpected request");
  });
  const inbox = within(await screen.findByRole("region", { name:"Gmail inbox" }));
  fireEvent.click(await inbox.findByRole("button", { name:/Inbox fixture/ }));
  const download = await inbox.findByRole("button", { name:"Download attachment fixture.txt" });
  expect(download.getAttribute("aria-disabled")).toBeNull();
  fireEvent.click(download);
  await waitFor(() => expect(calls.mock.calls.filter(([request]) => request.kind === "status")).toHaveLength(2));
  await inbox.findByText(readAllowed ? "Gmail is connected for reading and sending." : "Gmail is connected for sending only.");
  expect(download.getAttribute("aria-disabled")).toBe(readAllowed ? null : "true");
  expect((inbox.getByRole("button", { name:"Refresh from server" }) as HTMLButtonElement).disabled).toBe(!readAllowed);
  expect(inbox.getByText("Cached body")).toBeTruthy();
  expect(calls.mock.calls.filter(([request]) => request.kind === "downloadAttachment")).toHaveLength(1);
  expect(calls.mock.calls.filter(([request]) => request.kind === "status")).toHaveLength(2);
});
it.each(["account", "message"] as const)("isolates the next attachment preview after changing %s", async change => {
  const next = { ...entry, id: "other", subject: "Neighbor fixture" };
  let rejectOld!: (reason: Error) => void;
  const pending = new Promise((_resolve, reject) => { rejectOld = reject; });
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: true };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") return { items: [entry, next], nextCursor: null };
    if (request.kind === "cachedBody") return {
      ...(request.id === entry.id ? entry : next), plainText: "Body",
      attachments: [{ id: 0, name: "report.txt", size: 10, selection: String(request.accountId) + request.id }],
    };
    if (request.kind === "cancelAttachmentPreview") return {};
    if (request.kind === "downloadAttachment" && request.preview) {
      return request.accountId === "one" && request.id === entry.id ? pending : { kind: "text", text: "Current content" };
    }
    throw Error("Unexpected Gmail request");
  }, [account("one"), account("two")]);
  const preview = () => screen.findByRole("button", { name: "Preview attachment report.txt" });
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  fireEvent.click(await preview());
  await screen.findByText("Loading attachment preview…");
  const old = calls.mock.calls.find(([r]) => r.kind === "downloadAttachment")?.[0];
  if (change === "account") {
    fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: "two" } });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Mail account" })).toHaveProperty("value", "two"));
    await screen.findByText("Gmail is connected for reading.");
    fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  } else {
    fireEvent.click(screen.getByRole("button", { name: /Neighbor fixture/ }));
  }
  expect(calls).toHaveBeenCalledWith({ kind: "cancelAttachmentPreview", accountId: "one", requestId: old?.requestId });
  const origin = await preview();
  fireEvent.click(origin);
  await screen.findByText("Current content");
  const close = screen.getByRole("button", { name: "Close preview" });
  calls.mockClear();
  await act(async () => rejectOld(Error("gmail_permission_denied")));
  expect(screen.getByText("Current content")).toBeTruthy();
  expect(document.activeElement).toBe(close);
  fireEvent.keyDown(close, { key: "Escape" });
  expect(document.activeElement).toBe(origin);
  expect(calls).not.toHaveBeenCalledWith({ kind: "status", accountId: "one" });
});
it.each(["before", "during"] as const)("isolates a replaced text preview %s its Gmail permission check", async timing => {
  let deny!: (error: Error) => void, resolveGrant!: (value: unknown) => void;
  const text = new Promise((_resolve, reject) => { deny = reject; });
  const recheck = new Promise(resolve => { resolveGrant = resolve; });
  let reads = 0;
  const { calls } = fixture(async request => {
    if (request.kind === "status") return ++reads === 1 ? { connected: true, read: true } : recheck;
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") return { items: [entry], nextCursor: null };
    if (request.kind === "cachedBody") return { ...entry, plainText: "Body", attachments: [
      { id: 0, name: "report.txt", size: 10, selection: "report" },
      { id: 1, name: "chart.png", size: 10, selection: "image" },
    ] };
    if (request.kind === "cancelAttachmentPreview") return {};
    if (request.kind === "downloadAttachment" && request.preview) {
      return request.part === 0 ? text : { kind: "image", png: "iVBORw0KGgo=" };
    }
    throw Error("Unexpected Gmail request");
  });
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Preview attachment report.txt" }));
  const old = calls.mock.calls.find(([r]) => r.kind === "downloadAttachment")?.[0];
  if (timing === "during") {
    await act(async () => deny(Error("gmail_permission_denied")));
    expect(reads).toBe(2);
  }
  fireEvent.click(screen.getByRole("button", { name: "Preview attachment chart.png" }));
  await screen.findByRole("img", { name: "chart.png" });
  expect(calls).toHaveBeenCalledWith({ kind: "cancelAttachmentPreview", accountId: "one", requestId: old?.requestId });
  if (timing === "before") await act(async () => deny(Error("gmail_permission_denied")));
  await act(async () => resolveGrant({ connected: true, read: false }));
  expect(reads).toBe(timing === "before" ? 1 : 2);
  expect(screen.getByRole("img", { name: "chart.png" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Download attachment chart.png" }).getAttribute("aria-disabled")).toBeNull();
});
it("ignores a late attachment permission read after switching Gmail accounts", async () => {
  let ownerChecks = 0;
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  const { calls } = fixture(async request => {
    if (request.kind === "status") {
      if (request.accountId === "one" && ++ownerChecks === 2) return pending;
      return { connected:true, read:true, send:true };
    }
    if (request.kind === "cachedPage") return { items:[entry], nextCursor:null };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedBody") return { ...entry, plainText:"Cached body", attachments:[{ id:0, name:"fixture.txt", size:10 }] };
    if (request.kind === "downloadAttachment") throw Error("gmail_permission_denied");
    throw Error("unexpected request");
  }, [account("one"), account("two")]);
  const inbox = within(await screen.findByRole("region", { name:"Gmail inbox" }));
  fireEvent.click(await inbox.findByRole("button", { name:/Inbox fixture/ }));
  fireEvent.click(await inbox.findByRole("button", { name:"Download attachment fixture.txt" }));
  await waitFor(() => expect(ownerChecks).toBe(2));
  fireEvent.change(screen.getByRole("combobox", { name:"Mail account" }), { target:{value:"two"} });
  await waitFor(() => expect(screen.getByRole("combobox", { name:"Mail account" })).toHaveProperty("value", "two"));
  await act(async () => finish({ connected:true, read:false, send:true }));
  const current = within(screen.getByRole("region", { name:"Gmail inbox" }));
  await current.findByText("Gmail is connected for reading and sending.");
  expect((current.getByRole("button", { name:"Refresh from server" }) as HTMLButtonElement).disabled).toBe(false);
  expect(calls.mock.calls.filter(([request]) => request.kind === "downloadAttachment")).toHaveLength(1);
});
it.each(["configureClient", "clearClient"] as const)(
  "restores the Gmail connection view after %s succeeds following a temporary vault failure",
  async operation => {
    const { calls } = fixture(async request => {
      if (request.kind === "status") throw Error("gmail_credentials_unavailable");
      if (request.kind === "cachedLabels") return [];
      if (request.kind === "cachedPage") return null;
      if (request.kind === operation) return operation === "configureClient"
        ? {connected: false} : {connected: true, read: true, send: false};
      throw Error("Unexpected Gmail request");
    });
    const inbox = within(await screen.findByRole("region", {name: "Gmail inbox"}));
    await inbox.findByRole("button", {name: "Retry saved Gmail connection"});
    fireEvent.click(inbox.getByText("Gmail OAuth client settings"));
    if (operation === "configureClient") {
      fireEvent.change(inbox.getByLabelText("Google OAuth client ID"), {target: {value: "fixture.apps.googleusercontent.com"}});
      fireEvent.change(inbox.getByLabelText("Google OAuth client secret"), {target: {value: "fixture-only-secret"}});
      fireEvent.click(inbox.getByRole("button", {name: "Save Gmail client settings"}));
      await inbox.findByText("Gmail client settings saved. Sign in to authorize this account.");
      expect(inbox.getByRole("button", {name: "Sign in to read Gmail"})).toBeTruthy();
    } else {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      fireEvent.click(inbox.getByRole("button", {name: "Remove Gmail client settings"}));
      await inbox.findByText("Saved Gmail client settings removed. Environment settings, if present, still apply.");
      expect(inbox.getByRole("button", {name: "Reconnect Gmail"})).toBeTruthy();
    }
    expect(inbox.queryByRole("button", {name: "Retry saved Gmail connection"})).toBeNull();
    expect(inbox.queryByText("Could not read the saved Gmail connection.")).toBeNull();
    expect(calls.mock.calls.map(([request]) => request.kind)).not.toContain("connect");
  },
);
it("saves a Gmail client for the selected account without starting authorization", async () => {
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") return null;
    if (request.kind === "configureClient") return { connected: true, read: false, send: false, needsReconnect: true };
    throw Error("Unexpected Gmail request");
  });
  const inbox = within(await screen.findByRole("region", { name: "Gmail inbox" }));
  await inbox.findByText("Gmail is not connected. Local drafts are still available.");
  fireEvent.click(inbox.getByText("Gmail OAuth client settings"));
  const client = inbox.getByLabelText("Google OAuth client ID") as HTMLInputElement;
  const secret = inbox.getByLabelText("Google OAuth client secret") as HTMLInputElement;
  fireEvent.change(client, { target: { value: "example.apps.googleusercontent.com" } });
  fireEvent.change(secret, { target: { value: "fixture-only-secret" } });
  calls.mockClear();
  fireEvent.click(inbox.getByRole("button", { name: "Save Gmail client settings" }));
  await inbox.findByText("Gmail client settings saved. Sign in to authorize this account.");
  expect(calls.mock.calls.map(([request]) => request)).toEqual([{
    kind: "configureClient", accountId: "one",
    clientId: "example.apps.googleusercontent.com", clientSecret: "fixture-only-secret",
  }]);
  expect(client.value).toBe("");
  expect(secret.value).toBe("");
  expect(inbox.getByText("Reconnect Gmail with the permission needed for this action.")).toBeTruthy();
});
it("removes only the selected Gmail client's stored configuration after confirmation", async () => {
  let decide!: (allow: boolean) => void;
  const decision = new Promise<boolean>(resolve => { decide = resolve; });
  const confirmation = vi.spyOn(window, "confirm")
    .mockReturnValueOnce(decision as unknown as boolean).mockReturnValueOnce(true);
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: true };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") return null;
    if (request.kind === "clearClient") return { connected: true, read: false, send: false, needsReconnect: true };
    throw Error("Unexpected Gmail request");
  });
  const inbox = within(await screen.findByRole("region", { name: "Gmail inbox" }));
  await inbox.findByText("Gmail is connected for reading.");
  fireEvent.click(inbox.getByText("Gmail OAuth client settings"));
  calls.mockClear();
  const remove = inbox.getByRole("button", { name: "Remove Gmail client settings" });
  fireEvent.click(remove);
  fireEvent.click(remove);
  expect(confirmation).toHaveBeenCalledTimes(1);
  expect(calls).not.toHaveBeenCalled();
  await act(async () => decide(false));
  expect(calls).not.toHaveBeenCalled();
  fireEvent.click(remove);
  await inbox.findByText("Saved Gmail client settings removed. Environment settings, if present, still apply.");
  expect(confirmation).toHaveBeenCalledTimes(2);
  expect(calls.mock.calls.map(([request]) => request)).toEqual([{kind: "clearClient", accountId: "one"}]);
  expect(inbox.getByText("Reconnect Gmail with the permission needed for this action.")).toBeTruthy();
});
it("recovers stale Gmail inbox attachments without discarding the saved body", async () => {
  const archived = { ...entry, subject: "Archived fixture" };
  let refreshes = 0;
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: true };
    if (request.kind === "cachedLabels") return [{ id: "Archive", name: "Archive" }];
    if (request.kind === "cachedPage") return { items: [archived], nextCursor: null };
    if (request.kind === "cachedBody") return {
      ...archived,
      plainText: "Saved Gmail message",
      attachments: [{ id: 0, name: "stale.txt", size: 10 }],
    };
    if (request.kind === "read") {
      if (++refreshes === 1) throw Error("gmail_network");
      return { ...archived, plainText: "Updated Gmail message", attachments: [{ id: 2, name: "current.txt", size: 12 }] };
    }
    if (request.kind === "downloadAttachment") {
      if (request.part === 0) throw Error("mail_attachment_changed");
      return { saved: true };
    }
    throw Error("Unexpected Gmail request");
  });
  const inbox = within(await screen.findByRole("region", { name: "Gmail inbox" }));
  await inbox.findByText("Gmail is connected for reading.");
  const label = inbox.getByLabelText("Gmail label");
  fireEvent.change(label, { target: { value: "Archive" } });
  await waitFor(() => expect(label).toHaveProperty("value", "Archive"));
  const row = inbox.getByRole("button", { name: /Archived fixture/ });
  fireEvent.click(row);
  const old = await inbox.findByRole("button", { name: "Download attachment stale.txt" });
  calls.mockClear();
  fireEvent.click(old);
  const refresh = await inbox.findByRole("button", { name: "Refresh message for attachments" });
  expect(old.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(row);
  fireEvent.click(old);
  expect(calls.mock.calls.map(([request]) => request)).toEqual([
    { kind: "downloadAttachment", accountId: "one", id: entry.id, part: 0 },
  ]);

  fireEvent.click(refresh);
  await inbox.findByText("Could not connect to the mail server. Your local data is unchanged.");
  expect(inbox.getByText("Saved Gmail message")).toBeTruthy();
  expect(old.getAttribute("aria-disabled")).toBe("true");
  expect(refresh.matches(":disabled")).toBe(false);
  fireEvent.click(refresh);
  const current = await inbox.findByRole("button", { name: "Download attachment current.txt" });
  expect(inbox.getByText("Updated Gmail message")).toBeTruthy();
  expect(inbox.queryByRole("button", { name: "Refresh message for attachments" })).toBeNull();
  expect(label).toHaveProperty("value", "Archive");
  expect(calls.mock.calls.map(([request]) => request)).toEqual([
    { kind: "downloadAttachment", accountId: "one", id: entry.id, part: 0 },
    { kind: "read", accountId: "one", id: entry.id },
    { kind: "read", accountId: "one", id: entry.id },
  ]);
  fireEvent.click(current);
  await inbox.findByText("Attachment saved.");
  expect(calls).toHaveBeenLastCalledWith({ kind: "downloadAttachment", accountId: "one", id: entry.id, part: 2 });
});

it("keeps a late stale-attachment response out of another Gmail inbox message", async () => {
  const neighbor = { ...entry, id: "def", subject: "Neighbor fixture" };
  let rejectDownload!: (reason: Error) => void;
  const pending = new Promise<never>((_resolve, reject) => { rejectDownload = reject; });
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: true };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") return { items: [entry, neighbor], nextCursor: null };
    if (request.kind === "cachedBody") {
      const selected = request.id === entry.id ? entry : neighbor;
      return { ...selected, plainText: `${selected.subject} body`, attachments: [{ id: 0, name: "report.txt", size: 10 }] };
    }
    if (request.kind === "downloadAttachment") return request.id === entry.id ? pending : { saved: true };
    throw Error("Unexpected Gmail request");
  });
  const inbox = within(await screen.findByRole("region", { name: "Gmail inbox" }));
  await inbox.findByText("Gmail is connected for reading.");
  fireEvent.click(inbox.getByRole("button", { name: /Inbox fixture/ }));
  fireEvent.click(await inbox.findByRole("button", { name: "Download attachment report.txt" }));
  fireEvent.click(inbox.getByRole("button", { name: /Neighbor fixture/ }));
  await inbox.findByText("Neighbor fixture body");
  await act(async () => rejectDownload(Error("mail_attachment_changed")));
  expect(inbox.queryByRole("button", { name: "Refresh message for attachments" })).toBeNull();
  const attachment = inbox.getByRole("button", { name: "Download attachment report.txt" });
  expect(attachment.getAttribute("aria-disabled")).toBeNull();
  fireEvent.click(attachment);
  await inbox.findByText("Attachment saved.");
  expect(calls.mock.calls.filter(([request]) => request.kind === "downloadAttachment")).toEqual([
    [{ kind: "downloadAttachment", accountId: "one", id: entry.id, part: 0 }],
    [{ kind: "downloadAttachment", accountId: "one", id: neighbor.id, part: 0 }],
  ]);
});

it.each([false, true])("rechecks the saved Gmail grant after a read permission error (reading still allowed: %s)", async readAllowed => {
  let denied = false;
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: !denied || readAllowed, send: true };
    if (request.kind === "cachedLabels") return [{ id: "Archive", name: "Archive" }];
    if (request.kind === "cachedPage") return { items: [entry], nextCursor: null };
    if (request.kind === "cachedBody") {
      return { ...entry, plainText: "Cached body after rejection", attachments: [{ id: "part", name: "saved.txt", size: 10 }] };
    }
    if (request.kind === "delivery") return null;
    if (request.kind === "list") {
      denied = true;
      throw Error("gmail_permission_denied");
    }
    throw Error("Unexpected Gmail request");
  });
  const inbox = within(await screen.findByRole("region", { name: "Gmail inbox" }));
  await inbox.findByText("Gmail is connected for reading and sending.");
  fireEvent.change(inbox.getByLabelText("Gmail label"), { target: { value: "Archive" } });
  const message = inbox.getByRole("button", { name: /Inbox fixture/ });
  await waitFor(() => expect(message.matches(":disabled")).toBe(false));
  fireEvent.click(message);
  await inbox.findByText("Cached body after rejection");
  fireEvent.click(screen.getByRole("button", { name: "Saved subject" }));
  const send = await screen.findByRole("button", { name: "Review before sending" });
  await waitFor(() => expect(send.matches(":disabled")).toBe(false));
  calls.mockClear();

  const refresh = inbox.getByRole("button", { name: "Refresh from server" });
  fireEvent.click(refresh);
  await inbox.findByText("Reconnect Gmail with the permission needed for this action.");
  await waitFor(() => expect(calls.mock.calls.map(([request]) => request)).toEqual([
    { kind: "list", accountId: "one", label: "Archive", cursor: null, limit: 20 },
    { kind: "status", accountId: "one" },
  ]));
  await waitFor(() => expect(refresh.matches(":disabled")).toBe(!readAllowed));
  expect(inbox.getByRole("button", { name: "Download attachment saved.txt" }).getAttribute("aria-disabled")).toBe(readAllowed ? null : "true");
  expect(inbox.getByRole("button", { name: "Refresh Gmail labels" }).matches(":disabled")).toBe(!readAllowed);
  expect(inbox.getByLabelText("Gmail label")).toHaveProperty("value", "Archive");
  expect(inbox.getByText("Cached body after rejection")).toBeTruthy();
  expect(inbox.getByText(readAllowed ? "Gmail is connected for reading and sending." : "Gmail is connected for sending only.")).toBeTruthy();
  expect(send.matches(":disabled")).toBe(false);
  expect(screen.getByLabelText("Mail subject")).toHaveProperty("value", draft.subject);
});

it("retries a temporarily unavailable saved Gmail connection while retaining the cached reading and draft", async () => {
  let checks = 0;
  let finishFirstRetry!: () => void;
  const firstRetry = new Promise<void>(resolve => { finishFirstRetry = resolve; });
  const { calls } = fixture(async request => {
    if (request.kind === "status") {
      const attempt = ++checks;
      if (attempt === 2) await firstRetry;
      if (attempt <= 2) throw Error("gmail_credentials_unavailable");
      return { connected: true, read: true, send: false };
    }
    if (request.kind === "cachedLabels") return [{ id: "Archive", name: "Archive" }];
    if (request.kind === "cachedPage") return { items: [entry], nextCursor: null };
    if (request.kind === "cachedBody") return { ...entry, plainText: "Saved Gmail body" };
    if (request.kind === "delivery") return null;
    throw Error("Unexpected Gmail request");
  });
  const inbox = within(await screen.findByRole("region", { name: "Gmail inbox" }));
  await inbox.findByText(entry.subject);
  fireEvent.change(inbox.getByLabelText("Gmail label"), { target: { value: "Archive" } });
  const messageButton = inbox.getByRole("button", { name: /Inbox fixture/ });
  await waitFor(() => expect(messageButton.matches(":disabled")).toBe(false));
  fireEvent.click(messageButton);
  await inbox.findByText("Saved Gmail body");
  fireEvent.click(screen.getByRole("button", { name: "Saved subject" }));
  const send = await screen.findByRole("button", { name: "Review before sending" });

  const retry = inbox.getByRole("button", { name: "Retry saved Gmail connection" });
  expect(inbox.queryByRole("button", { name: "Sign in to read Gmail" })).toBeNull();
  expect(inbox.getByRole("button", { name: "Refresh from server" }).matches(":disabled")).toBe(true);
  expect(send.matches(":disabled")).toBe(true);
  await waitFor(() => expect(screen.queryByText("Checking local delivery status…")).toBeNull());
  expect(calls).toHaveBeenLastCalledWith({ kind: "delivery", accountId: "one", draftId: draft.id, revision: draft.revision });
  expect(checks).toBe(1);
  calls.mockClear();
  retry.focus();
  fireEvent.click(retry);
  expect(retry.matches(":disabled")).toBe(true);
  fireEvent.click(retry);
  expect(calls.mock.calls).toEqual([[{ kind: "status", accountId: "one" }]]);
  await act(async () => finishFirstRetry());
  await waitFor(() => expect(retry.matches(":disabled")).toBe(false));
  expect(calls).toHaveBeenCalledTimes(1);
  expect(inbox.getByText("Could not read the saved Gmail connection.")).toBeTruthy();
  expect(inbox.getByText("Saved Gmail body")).toBeTruthy();
  expect(send.matches(":disabled")).toBe(true);
  fireEvent.click(retry);

  const reconnect = await inbox.findByRole("button", { name: "Reconnect Gmail" });
  expect(document.activeElement).toBe(reconnect);
  expect(inbox.queryByRole("button", { name: "Retry saved Gmail connection" })).toBeNull();
  expect(inbox.getByRole("button", { name: "Refresh from server" }).matches(":disabled")).toBe(false);
  expect(send.matches(":disabled")).toBe(true);
  expect(inbox.getByLabelText("Gmail label")).toHaveProperty("value", "Archive");
  expect(inbox.getByText("Saved Gmail body")).toBeTruthy();
  expect(screen.getByLabelText("Mail subject")).toHaveProperty("value", draft.subject);
  expect(calls.mock.calls.map(([request]) => request)).toEqual([
    { kind: "status", accountId: "one" },
    { kind: "status", accountId: "one" },
  ]);
});

it("starts from cache, requests separate read and send grants, and never sends without review",async()=>{
  let grant={connected:false,read:false,send:false},delivery:string|null=null;
  const view=fixture(async r=>{
    switch(r.kind){
      case "status":return grant;
      case "cachedPage":case "cachedBody":return null;
      case "connect":grant={connected:true,read:true,send:r.send===true};return grant;
      case "list":return r.cursor?{items:[{...entry,id:"ghi",subject:"Older fixture"}],nextCursor:null}:{items:[entry],nextCursor:"p2"};
      case "read":return {...entry,plainText:"<img src='https://invalid.test/tracker'>"};
      case "delivery":return delivery?{status:delivery}:null;
      case "send":expect(r).toEqual({kind:"send",accountId:"one",draftId:"d",revision:4,confirmed:true});delivery="unknown";return {status:delivery};
      default:throw Error("Unexpected request "+String(r.kind));
    }
  });
  const sign=await screen.findByRole("button",{name:"Sign in to read Gmail"});await waitFor(()=>expect(sign.matches(":disabled")).toBe(false));
  expect(view.calls.mock.calls.map(([r])=>r.kind)).toEqual(["cachedLabels","status","cachedPage","cachedLabels"]);
  fireEvent.click(sign);await screen.findByText("Gmail is connected for reading.");
  fireEvent.click(screen.getByRole("button",{name:"Refresh from server"}));fireEvent.click(await screen.findByRole("button",{name:/Inbox fixture/}));
  await screen.findByText("<img src='https://invalid.test/tracker'>");expect(view.container.querySelector("img")).toBe(null);
  fireEvent.click(screen.getByRole("button",{name:"Load older messages"}));await screen.findByText("Older fixture");
  fireEvent.click(screen.getByRole("button",{name:"Saved subject"}));await waitFor(()=>expect(view.calls.mock.calls.some(([r])=>r.kind==="delivery")).toBe(true));
  expect(screen.getByRole("button",{name:"Review before sending"}).matches(":disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button",{name:"Authorize sending with Gmail"}));await screen.findByText("Gmail is connected for reading and sending.");
  expect(view.calls.mock.calls.filter(([r])=>r.kind==="send")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button",{name:"Review before sending"}));await screen.findByText(draft.body,{selector:"pre"});
  expect(view.calls.mock.calls.filter(([r])=>r.kind==="send")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button",{name:"Confirm and send email"}));
  await screen.findByText(/Delivery is unknown. Check Gmail Sent/);expect(screen.queryByRole("button",{name:"Review before sending"})).toBe(null);
  fireEvent.click(screen.getByRole("button",{name:"New draft"}));fireEvent.click(screen.getByRole("button",{name:"Saved subject"}));
  await screen.findByText(/Delivery is unknown. Check Gmail Sent/);expect(view.calls.mock.calls.filter(([r])=>r.kind==="send")).toHaveLength(1);
});

it("keeps an old stored Gmail connection available for disconnect but requires current authorization for server access", async () => {
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: false, send: false, needsReconnect: true };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") return { items: [entry], nextCursor: null };
    if (request.kind === "cachedBody") return { ...entry, plainText: "Cached message with old authorization" };
    if (request.kind === "delivery") return null;
    if (request.kind === "connect") return { connected: true, read: true, send: request.send === true };
    throw Error("Unexpected Gmail request");
  });
  await screen.findByText("Reconnect Gmail with the permission needed for this action.");
  expect(screen.getByRole("button", { name: "Refresh from server" }).matches(":disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Disconnect Gmail" }).matches(":disabled")).toBe(false);
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  await screen.findByText("Cached message with old authorization");
  fireEvent.click(screen.getByRole("button", { name: "Saved subject" }));
  const review = await screen.findByRole("button", { name: "Review before sending" });
  expect(review.matches(":disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Reconnect Gmail" }));
  await screen.findByText("Gmail is connected for reading.");
  expect(review.matches(":disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Authorize sending with Gmail" }));
  await screen.findByText("Gmail is connected for reading and sending.");
  expect(review.matches(":disabled")).toBe(false);
  expect(screen.getByText("Cached message with old authorization")).toBeTruthy();
  expect(calls.mock.calls.filter(([request]) => request.kind === "connect").map(([request]) => request.send)).toEqual([false, true]);
  expect(calls.mock.calls.some(([request]) => request.kind === "send" || request.kind === "disconnect")).toBe(false);
});

it("opens a saved label offline and refreshes only that label on request",async()=>{
  const v=fixture(async r=>{
    if(r.kind==="status")return {connected:true,read:true};
    if(r.kind==="cachedLabels")return [{id:"Label_42",name:"Invoices"}];
    if(r.kind==="cachedPage")return {items:[r.label==="Label_42"?{...entry,subject:"Saved invoice"}:entry],nextCursor:null};
    if(r.kind==="list")return {items:[{...entry,subject:"Updated invoice"}],nextCursor:null};
    throw Error("Unexpected request");
  });
  await screen.findByText("Inbox fixture");
  fireEvent.change(screen.getByLabelText("Gmail label"),{target:{value:"Label_42"}});
  await screen.findByText("Saved invoice");
  expect(screen.queryByText("Inbox fixture")).toBe(null);
  expect(v.calls.mock.calls.some(([r])=>r.kind==="list")).toBe(false);
  fireEvent.click(screen.getByRole("button",{name:"Refresh from server"}));
  await screen.findByText("Updated invoice");
  expect(v.calls).toHaveBeenCalledWith({kind:"list",accountId:"one",label:"Label_42",cursor:null,limit:20});
});
it.each([false, true])("retries an unavailable local Gmail label directory while reading offline (empty: %s)", async empty => {
  let directoryAvailable = false;
  const calls = fixture(async request => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedLabels") {
      if (!directoryAvailable) throw Error("gmail_storage");
      return empty ? null : [{ id: "Archive", name: "Archive" }];
    }
    if (request.kind === "cachedPage") return { items: [entry], nextCursor: "saved-page" };
    if (request.kind === "cachedBody") return { ...entry, plainText: "Saved inbox body" };
    throw Error("Unexpected Gmail request");
  }).calls;
  const inbox = within(await screen.findByRole("region", { name: "Gmail inbox" }));
  await inbox.findByText("Could not read saved Gmail labels.");
  fireEvent.click(await inbox.findByRole("button", { name: /Inbox fixture/ }));
  await inbox.findByText("Saved inbox body");
  const retry = inbox.getByRole("button", { name: "Retry saved Gmail labels" });
  const refresh = inbox.getByRole("button", { name: "Refresh Gmail labels" });
  expect(refresh.matches(":disabled")).toBe(true);

  calls.mockClear();
  fireEvent.click(retry);
  await waitFor(() => expect(retry.matches(":disabled")).toBe(false));
  expect(inbox.getByText("Could not read saved Gmail labels.")).toBeTruthy();
  expect(inbox.getByText("Saved inbox body")).toBeTruthy();

  directoryAvailable = true;
  fireEvent.click(retry);
  await waitFor(() => expect(inbox.queryByRole("button", { name: "Retry saved Gmail labels" })).toBeNull());
  expect(inbox.queryByText("Could not read saved Gmail labels.")).toBeNull();
  const label = inbox.getByLabelText<HTMLSelectElement>("Gmail label");
  expect([...label.options].map(option => option.value)).toEqual(empty ? ["INBOX"] : ["INBOX", "Archive"]);
  expect(label.value).toBe("INBOX");
  expect(inbox.getByText("Saved inbox body")).toBeTruthy();
  expect(inbox.getByRole("button", { name: "Load older messages" })).toBeTruthy();
  expect(refresh.matches(":disabled")).toBe(true);
  expect(calls.mock.calls.map(([request]) => request)).toEqual([
    { kind: "cachedLabels", accountId: "one" }, { kind: "cachedLabels", accountId: "one" },
  ]);
});

it("drops a saved Gmail label retry that finishes after an account switch", async () => {
  let beginRetry = false, finishRetry!: (value: unknown) => void;
  const pending = new Promise(resolve => { finishRetry = resolve; });
  const second = { ...entry, subject: "Other account message" };
  const view = fixture(async request => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedLabels") {
      if (request.accountId === "two") return [{ id: "Other", name: "Other label" }];
      if (beginRetry) return pending;
      throw Error("gmail_storage");
    }
    if (request.kind === "cachedPage") return { items: [request.accountId === "two" ? second : entry], nextCursor: null };
    if (request.kind === "cachedBody") return { ...second, plainText: "Other account body" };
    throw Error("Unexpected Gmail request");
  }, [account("one"), account("two")]);
  const retry = await screen.findByRole("button", { name: "Retry saved Gmail labels" });
  beginRetry = true;
  view.calls.mockClear();
  fireEvent.click(retry);
  expect(view.calls).toHaveBeenCalledWith({ kind: "cachedLabels", accountId: "one" });
  fireEvent.change(screen.getByLabelText("Mail account"), { target: { value: "two" } });
  fireEvent.click(await screen.findByRole("button", { name: /Other account message/ }));
  await screen.findByText("Other account body");
  await act(async () => finishRetry([{ id: "Late", name: "Late label from first account" }]));
  const label = screen.getByLabelText<HTMLSelectElement>("Gmail label");
  expect([...label.options].map(option => option.value)).toEqual(["INBOX", "Other"]);
  expect(screen.getByText("Other account body")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Retry saved Gmail labels" })).toBeNull();
});

it("recovers an expired server page by refreshing the selected label",async()=>{
  let refreshes=0;
  fixture(async r=>{
    if(r.kind==="status")return {connected:true,read:true};
    if(r.kind==="cachedLabels")return [];
    if(r.kind==="cachedPage")return {items:[entry],nextCursor:null};
    if(r.kind==="list" && r.cursor)throw Error("gmail_page_expired");
    if(r.kind==="list")return {items:[{...entry,subject:"Refresh "+(++refreshes)}],nextCursor:"p2"};
    throw Error("Unexpected request");
  });
  await screen.findByText("Inbox fixture");
  const refresh=screen.getByRole("button",{name:"Refresh from server"});
  fireEvent.click(refresh);
  await screen.findByText("Refresh 1");
  fireEvent.click(screen.getByRole("button",{name:"Load older messages"}));
  await screen.findByText("This mail page expired. Refresh from the server to continue.");
  fireEvent.click(refresh);
  await screen.findByText("Refresh 2");
});
it("keeps reading the same Gmail message when its label refresh succeeds", async () => {
  const updated = { ...entry, subject: "Current message after refresh" };
  let removed = false;
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: true };
    if (request.kind === "cachedLabels") return [{ id: "Archive", name: "Archive" }];
    if (request.kind === "cachedPage") return { items: [entry], nextCursor: null };
    if (request.kind === "cachedBody") return { ...entry, plainText: "Keep reading this body" };
    if (request.kind === "list") {
      expect(request.label).toBe("INBOX");
      return { items: removed ? [{ ...entry, id: "other", subject: "Another message" }] : [updated], nextCursor: null };
    }
    throw Error("Unexpected request");
  });
  const inbox = within(await screen.findByRole("region", { name: "Gmail inbox" }));
  fireEvent.click(await inbox.findByRole("button", { name: /Inbox fixture/ }));
  await inbox.findByText("Keep reading this body");

  const refresh = inbox.getByRole("button", { name: "Refresh from server" });
  fireEvent.click(refresh);
  const row = await inbox.findByRole("button", { name: /Current message after refresh/ });
  expect(row.getAttribute("aria-pressed")).toBe("true");
  const reading = within(inbox.getByRole("article", { name: "Selected message" }));
  expect(reading.getByRole("heading", { name: updated.subject })).toBeTruthy();
  expect(reading.getByText("Keep reading this body")).toBeTruthy();
  expect(calls.mock.calls.filter(([request]) => request.kind === "cachedBody")).toHaveLength(1);

  removed = true;
  fireEvent.click(refresh);
  await inbox.findByRole("button", { name: /Another message/ });
  expect(inbox.queryByRole("article", { name: "Selected message" })).toBeNull();
});

it.each(["list", "labels", "read"])("retains confirmed Gmail connection loss from %s when returning to the account", async operation => {
  const remoteOnly = { ...entry, id: "remote", subject: "Uncached mail fixture" };
  const { calls } = fixture(async request => {
    switch (request.kind) {
      // A rejected access token can leave the locally saved grant and client identity intact.
      case "status": return { connected: true, read: true, send: true };
      case "cachedLabels": return [];
      case "cachedPage": return { items: [entry, remoteOnly], nextCursor: null };
      case "cachedBody": return request.id === remoteOnly.id ? null : { ...entry, plainText: `Offline body for ${request.accountId}` };
      case "delivery": return null;
      case "connect": return { connected: true, read: true, send: false };
      default:
        if (request.kind === operation && request.accountId === "one") throw Error("gmail_reauthorize");
        throw Error("Unexpected Gmail request");
    }
  }, [account("one"), account("two")]);

  const inbox = () => within(screen.getByRole("region", { name: "Gmail inbox" }));
  const read = () => inbox().getByRole("button", { name: "Refresh from server" });
  const reconnect = () => inbox().getByRole("button", { name: "Sign in to read Gmail" });
  const openInbox = async (id: string) => {
    await screen.findByText(`${id}@example.test`);
    const cached = await inbox().findByRole("button", { name: /Inbox fixture/ });
    await waitFor(() => expect(cached.matches(":disabled")).toBe(false));
    fireEvent.click(cached);
    await inbox().findByText(`Offline body for ${id}`);
  };

  await screen.findByRole("region", { name: "Gmail inbox" });
  await openInbox("one");
  if (operation === "read") {
    fireEvent.click(inbox().getByRole("button", { name: /Uncached mail fixture/ }));
    await inbox().findByText("This message is not available offline. Download it explicitly to read it.");
    fireEvent.click(inbox().getByRole("button", { name: "Download message body" }));
  } else {
    fireEvent.click(operation === "list" ? read() : inbox().getByRole("button", { name: "Refresh Gmail labels" }));
  }
  await inbox().findByText("Reconnect Gmail with the permission needed for this action.");
  expect(read().matches(":disabled")).toBe(true);
  await openInbox("one");

  const selector = screen.getByRole("combobox", { name: "Mail account" });
  fireEvent.change(selector, { target: { value: "two" } });
  await openInbox("two");
  expect(read().matches(":disabled")).toBe(false);
  fireEvent.change(selector, { target: { value: "one" } });
  await openInbox("one");
  expect(calls.mock.calls.filter(([r]) => r.kind === "status" && r.accountId === "one")).toHaveLength(2);
  expect(read().matches(":disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Saved subject" }));
  const send = await screen.findByRole("button", { name: "Review before sending" });
  expect(send.matches(":disabled")).toBe(true);
  expect(screen.getByLabelText("Mail subject")).toHaveProperty("value", draft.subject);
  expect(inbox().getByText("Offline body for one")).toBeTruthy();

  fireEvent.click(reconnect());
  await inbox().findByText("Gmail is connected for reading.");
  expect(calls).toHaveBeenCalledWith({ kind: "connect", accountId: "one", send: false, attemptId: "attempt-1" });
  expect(read().matches(":disabled")).toBe(false);
  expect(send.matches(":disabled")).toBe(true);
  expect(calls.mock.calls.some(([r]) => r.kind === "send")).toBe(false);
});

it("keeps another Gmail account connected when an old refresh is refused", async () => {
  let rejectOld!: (error: Error) => void;
  const pending = new Promise<never>((_resolve, reject) => { rejectOld = reject; });
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: true, send: true };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") return { items: [entry], nextCursor: null };
    if (request.kind === "list" && request.accountId === "one") return pending;
    throw Error("Unexpected Gmail request");
  }, [account("one"), account("two")]);
  await screen.findByText("Gmail is connected for reading and sending.");
  fireEvent.click(screen.getByRole("button", { name: "Refresh from server" }));
  expect(calls).toHaveBeenCalledWith({ kind: "list", accountId: "one", label: "INBOX", cursor: null, limit: 20 });
  fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: "two" } });
  await screen.findByText("two@example.test");
  await screen.findByText("Gmail is connected for reading and sending.");
  await act(async () => rejectOld(Error("gmail_reauthorize")));
  expect(screen.queryByText("Reconnect Gmail with the permission needed for this action.")).toBeNull();
  expect(screen.getByRole("button", { name: "Refresh from server" }).matches(":disabled")).toBe(false);
});

it("clears Gmail reading when switching labels even when the message ID is shared", async () => {
  fixture(async request => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedLabels") return [{ id: "Archive", name: "Archive" }];
    if (request.kind === "cachedPage") {
      return { items: [{ ...entry, subject: request.label === "Archive" ? "Shared message in Archive" : entry.subject }], nextCursor: null };
    }
    if (request.kind === "cachedBody") return { ...entry, plainText: "Previous label body" };
    throw Error("Unexpected request");
  });
  const inbox = within(await screen.findByRole("region", { name: "Gmail inbox" }));
  fireEvent.click(await inbox.findByRole("button", { name: /Inbox fixture/ }));
  await inbox.findByText("Previous label body");
  fireEvent.change(inbox.getByLabelText("Gmail label"), { target: { value: "Archive" } });
  await inbox.findByRole("button", { name: /Shared message in Archive/ });
  expect(inbox.queryByRole("article", { name: "Selected message" })).toBeNull();
});

it("refreshes the selected Gmail label at the expired pagination action", async () => {
  const labelId = "Label_Work";
  const message = { ...entry, subject: "Current project mail" };
  let initialPages = 0;
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: true };
    if (request.kind === "cachedLabels") return [{ id: labelId, name: "Projects" }];
    if (request.kind === "cachedPage") return { items: [entry], nextCursor: null };
    if (request.kind === "cachedBody") return { ...message, plainText: "Current cached body" };
    if (request.kind === "list") {
      expect(request.label).toBe(labelId);
      if (request.cursor === "expired-token") throw Error("gmail_page_expired");
      if (request.cursor === "fresh-token") {
        return { items: [{ ...message, id: "older", subject: "Older project mail" }], nextCursor: null };
      }
      if (++initialPages === 2) throw Error("gmail_rate_limited");
      return { items: [message], nextCursor: initialPages === 1 ? "expired-token" : "fresh-token" };
    }
    throw Error("Unexpected request");
  });
  const inbox = within(await screen.findByRole("region", { name: "Gmail inbox" }));
  await inbox.findByRole("option", { name: "Projects" });
  const label = inbox.getByLabelText<HTMLSelectElement>("Gmail label");
  fireEvent.change(label, { target: { value: labelId } });
  await waitFor(() => expect(label.value).toBe(labelId));
  fireEvent.click(inbox.getByRole("button", { name: "Refresh from server" }));
  fireEvent.click(await inbox.findByRole("button", { name: /Current project mail/ }));
  await inbox.findByText("Current cached body");

  fireEvent.click(inbox.getByRole("button", { name: "Load older messages" }));
  await inbox.findByText("This mail page expired. Refresh from the server to continue.");
  const recover = inbox.getByRole("button", { name: "Refresh this Gmail label" });
  expect(inbox.queryByRole("button", { name: "Load older messages" })).toBeNull();
  expect(inbox.getByText("Current cached body")).toBeTruthy();
  expect(calls.mock.calls.filter(([request]) => request.kind === "list").map(([request]) => request.cursor))
    .toEqual([null, "expired-token"]);

  fireEvent.click(recover);
  await inbox.findByText("Google has limited requests. Try again later.");
  expect(inbox.getByText("Current cached body")).toBeTruthy();
  expect(label.value).toBe(labelId);
  fireEvent.click(recover);

  fireEvent.click(await inbox.findByRole("button", { name: "Load older messages" }));
  await inbox.findByRole("button", { name: /Older project mail/ });
  expect(calls.mock.calls.filter(([request]) => request.kind === "list").map(([request]) => [request.label, request.cursor]))
    .toEqual([[labelId, null], [labelId, "expired-token"], [labelId, null], [labelId, null], [labelId, "fresh-token"]]);
});

it("cancels browser authorization; a late successful result cannot grant sending",async()=>{
  let done:((v:unknown)=>void)|undefined;
  const v=fixture(async r=>{
    if(r.kind==="status")return {connected:false};
    if(r.kind==="cachedPage"||r.kind==="cancelConnect")return null;
    if(r.kind==="connect")return new Promise(resolve=>{done=resolve});
    throw Error("unexpected");
  });
  const btn=await screen.findByRole("button",{name:"Sign in to read Gmail"});await waitFor(()=>expect(btn.matches(":disabled")).toBe(false));
  fireEvent.click(btn);fireEvent.click(await screen.findByRole("button",{name:"Cancel sign-in"}));
  await screen.findByText("Sign-in canceled.");await act(async()=>done?.({connected:true,read:true,send:true}));
  expect(screen.getByText("Gmail is not connected. Local drafts are still available.")).toBeTruthy();
  expect(v.calls.mock.calls.map(([r])=>r.kind)).not.toContain("send");
});

it.each([false, true])("retries a saved Gmail grant when credentials fail after canceling sign-in (existing connection: %s)", async connected => {
  let checks = 0;
  let finishConnect!: (value: unknown) => void;
  const { calls } = fixture(async request => {
    switch (request.kind) {
      case "status":
        if (++checks === 1) return { connected, read: connected, send: connected };
        if (checks === 2) throw Error("gmail_credentials_unavailable");
        return { connected: true, read: true, send: false };
      case "cachedLabels": return [];
      case "cachedPage": return { items: [entry], nextCursor: null };
      case "cachedBody": return { ...entry, plainText: "Keep reading after Gmail cancellation" };
      case "delivery": return null;
      case "connect": return new Promise(resolve => { finishConnect = resolve; });
      case "cancelConnect": return null;
      default: throw Error("Unexpected Gmail request");
    }
  });
  const inbox = within(await screen.findByRole("region", { name: "Gmail inbox" }));
  fireEvent.click(await inbox.findByRole("button", { name: /Inbox fixture/ }));
  await inbox.findByText("Keep reading after Gmail cancellation");
  fireEvent.click(screen.getByRole("button", { name: "Saved subject" }));
  const send = await screen.findByRole("button", { name: "Review before sending" });
  await waitFor(() => expect(send.matches(":disabled")).toBe(!connected));
  calls.mockClear();

  const start = inbox.getByRole("button", { name: connected ? "Reconnect Gmail" : "Sign in to read Gmail" });
  start.focus();
  fireEvent.click(start);
  await waitFor(() => expect(finishConnect).toBeTypeOf("function"));
  fireEvent.click(await inbox.findByRole("button", { name: "Cancel sign-in" }));
  const retry = await inbox.findByRole("button", { name: "Retry saved Gmail connection" });
  expect(inbox.getByText("Sign-in canceled.")).toBeTruthy();
  expect(inbox.getByText("Could not read the saved Gmail connection.")).toBeTruthy();
  expect(retry.ownerDocument.activeElement).toBe(retry);
  expect(inbox.getByRole("button", { name: "Refresh from server" }).matches(":disabled")).toBe(true);
  expect(send.matches(":disabled")).toBe(true);

  await act(async () => finishConnect({ connected: true, read: true, send: true }));
  fireEvent.click(retry);
  await inbox.findByText("Gmail is connected for reading.");
  expect(inbox.getByText("Keep reading after Gmail cancellation")).toBeTruthy();
  expect(screen.getByLabelText("Mail subject")).toHaveProperty("value", draft.subject);
  expect(inbox.getByRole("button", { name: "Refresh from server" }).matches(":disabled")).toBe(false);
  expect(send.matches(":disabled")).toBe(true);
  expect(calls.mock.calls.map(([request]) => request)).toEqual([
    { kind: "prepareConnect", accountId: "one" },
    { kind: "connect", accountId: "one", send: connected, attemptId: "attempt-1" },
    { kind: "cancelConnect", accountId: "one", attemptId: "attempt-1" },
    { kind: "status", accountId: "one" },
    { kind: "status", accountId: "one" },
  ]);
});

it("drops late message bodies from the previously selected account",async()=>{
  let finish:((v:unknown)=>void)|undefined;
  const v=fixture(async r=>{
    if(r.kind==="status")return {connected:true,read:true,send:false};
    if(r.kind==="cachedPage")return {items:r.accountId==="one"?[entry]:[],nextCursor:null};
    if(r.kind==="cachedBody")return new Promise(resolve=>{finish=resolve});
    throw Error("unexpected");
  },[account("one"),account("two")]);
  fireEvent.click(await screen.findByRole("button",{name:/Inbox fixture/}));
  fireEvent.change(screen.getByLabelText("Mail account"),{target:{value:"two"}});
  await screen.findByText("No messages on this page.");await act(async()=>finish?.({...entry,plainText:"OLD ACCOUNT CONTENT"}));
  expect(screen.queryByText("OLD ACCOUNT CONTENT")).toBe(null);
  expect(v.calls.mock.calls.every(([r])=>["cachedBody","cachedPage","status","cachedLabels"].includes(String(r.kind)))).toBe(true);
});

it("recovers an interrupted send from the local journal without posting it twice",async()=>{
  let claimed=false;
  const view=fixture(async r=>{
    if(r.kind==="status")return {connected:true,read:true,send:true};
    if(r.kind==="cachedPage")return null;
    if(r.kind==="delivery")return claimed?{status:"accepted",messageId:"fixture"}:null;
    if(r.kind==="send"){claimed=true;throw Error("lost desktop response")}
    throw Error("unexpected");
  });
  fireEvent.click(await screen.findByRole("button",{name:"Saved subject"}));
  const review=await screen.findByRole("button",{name:"Review before sending"});await waitFor(()=>expect(review.matches(":disabled")).toBe(false));
  fireEvent.click(review);fireEvent.click(screen.getByRole("button",{name:"Confirm and send email"}));
  await screen.findByText("The mail server accepted this message.");
  expect(view.calls.mock.calls.filter(([r])=>r.kind==="send")).toHaveLength(1);
});

it("keeps the Gmail grant when the desktop confirmation resolves to cancel",async()=>{
  const v=fixture(async r=>r.kind==="status"?{connected:true,read:true,send:true}:null);
  const button=await screen.findByRole("button",{name:"Disconnect Gmail"});
  vi.spyOn(window,"confirm").mockReturnValue(Promise.resolve(false) as unknown as boolean);
  await act(async()=>fireEvent.click(button));
  expect(v.calls.mock.calls.some(([r])=>r.kind==="disconnect")).toBe(false);
});
it("offers Gmail sign-out with cache retention by default and account-scoped removal on approval", async()=>{
  const confirm=vi.spyOn(window,"confirm").mockReturnValue(true);
  for(const clearCache of [false,true]){
    const mail=fixture(async r=>r.kind==="status"?{connected:true,read:true}:r.kind==="cachedPage"?{items:[entry]}:{revoked:true});
    const action=await screen.findByRole("button",{name:"Disconnect Gmail"});
    if(clearCache) fireEvent.click(screen.getByRole("checkbox",{name:"Clear cached messages for this account"}));
    fireEvent.click(action);
    await waitFor(()=>expect(mail.calls).toHaveBeenCalledWith({kind:"disconnect",accountId:"one",clearCache}));
    if(clearCache) expect(confirm).toHaveBeenCalledWith("Disconnect this account and clear its cached messages? Drafts and delivery records will be kept.");
    expect(Boolean(screen.queryByRole("button",{name:/Inbox fixture/}))).toBe(!clearCache);
    expect(screen.getByRole("button",{name:"Saved subject"})).toBeTruthy();
    mail.unmount();
  }
});

it.each(["disconnect", "reauthorize"])("continues the selected Gmail label from local pages after %s", async change => {
  const older = { ...entry, id: "older", subject: "Older stored message" };
  const localCursor = "offline:Label_42:10:abc";
  const v = fixture(async request => {
    switch (request.kind) {
      case "status": return { connected: true, read: true };
      case "cachedLabels": return [{ id: "Label_42", name: "Invoices" }];
      case "cachedPage":
        if (request.label !== "Label_42") return null;
        if (request.cursor === null) return { items: [entry], nextCursor: localCursor };
        if (request.cursor === localCursor) return { items: [older], nextCursor: null };
        throw Error("gmail_invalid");
      case "list":
        if (request.cursor) throw Error("gmail_reauthorize");
        return { items: [entry], nextCursor: "remote-token" };
      case "cachedBody": return { ...entry, plainText: "Keep this selected message" };
      case "disconnect": return { revoked: true };
      default: throw Error("Unexpected request " + request.kind);
    }
  });
  const label = await screen.findByLabelText("Gmail label");
  await waitFor(() => expect(label.matches(":disabled")).toBe(false));
  fireEvent.change(label, { target: { value: "Label_42" } });
  const refresh = screen.getByRole("button", { name: "Refresh from server" });
  await waitFor(() => expect(refresh.matches(":disabled")).toBe(false));
  fireEvent.click(refresh);
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh from server" }).getAttribute("aria-busy")).toBe("false"));
  fireEvent.click(screen.getByRole("button", { name: /Inbox fixture/ }));
  await screen.findByText("Keep this selected message");
  if (change === "disconnect") {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect Gmail" }));
  } else {
    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));
  }
  await screen.findByText("Gmail is not connected. Local drafts are still available.");
  const initialCalls = v.calls.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));
  await screen.findByText("Older stored message");
  expect(screen.getAllByRole("button", { name: /Inbox fixture/ })).toHaveLength(1);
  expect(screen.getByText("Keep this selected message")).toBeTruthy();
  expect(screen.queryByText("Showing messages saved on this device.")).toBeNull();
  expect((label as HTMLSelectElement).value).toBe("Label_42");
  expect(v.calls.mock.calls.slice(initialCalls).map(([request]) => request)).toEqual([
    { kind: "cachedPage", accountId: "one", label: "Label_42", cursor: null, limit: 20 },
    { kind: "cachedPage", accountId: "one", label: "Label_42", cursor: localCursor, limit: 20 },
  ]);
});

it("continues a Gmail label from saved pages after a server error", async () => {
  const older = { ...entry, id: "older", subject: "Older saved invoice" };
  const localCursor = "offline:Label_42:10:abc";
  const view = fixture(async request => {
    switch (request.kind) {
      case "status": return { connected: true, read: true };
      case "cachedLabels": return [{ id: "Label_42", name: "Invoices" }];
      case "cachedPage":
        if (request.label !== "Label_42") return null;
        return request.cursor === localCursor
          ? { items: [older], nextCursor: null }
          : { items: [entry], nextCursor: localCursor };
      case "cachedBody": return { ...entry, plainText: "Preserved invoice body" };
      case "list":
        if (request.cursor) throw Error("gmail_api_failed");
        return { items: [entry], nextCursor: "remote-page" };
      default: throw Error(`Unexpected request ${request.kind}`);
    }
  });
  const label = await screen.findByLabelText<HTMLSelectElement>("Gmail label");
  await waitFor(() => expect(label.disabled).toBe(false));
  fireEvent.change(label, { target: { value: "Label_42" } });
  await waitFor(() => expect(label.value).toBe("Label_42"));
  fireEvent.click(screen.getByRole("button", { name: "Refresh from server" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh from server" }).getAttribute("aria-busy")).toBe("false"));
  fireEvent.click(screen.getByRole("button", { name: /Inbox fixture/ }));
  await screen.findByText("Preserved invoice body");
  fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));
  fireEvent.click(await screen.findByRole("button", { name: "Load older saved messages" }));
  await screen.findByRole("button", { name: /Older saved invoice/ });
  expect(screen.getByText("Preserved invoice body")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /Inbox fixture/ })).toHaveLength(1);
  expect(label.value).toBe("Label_42");
  expect(view.calls.mock.calls.filter(([request]) => request.kind === "list" && request.cursor === "remote-page")).toHaveLength(1);
});

it("keeps the messages and dismisses unavailable pagination in a legacy offline Inbox", async () => {
  const v = fixture(async request => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") {
      return request.cursor ? null : { items: [entry], nextCursor: "legacy-saved-token" };
    }
    throw Error("Unexpected request " + request.kind);
  });
  fireEvent.click(await screen.findByRole("button", { name: "Load older messages" }));
  await screen.findByText("No older cached page is available.");
  expect(screen.queryByRole("button", { name: "Load older messages" })).toBeNull();
  expect(screen.getByRole("button", { name: /Inbox fixture/ })).toBeTruthy();
  expect(v.calls).toHaveBeenLastCalledWith({
    kind: "cachedPage", accountId: "one", label: "INBOX", cursor: "legacy-saved-token", limit: 20,
  });
});

it("reads the cached body of a refreshed Gmail row and downloads a body only when missing", async () => {
  const missing = { ...entry, id: "missing", subject: "Missing body fixture" };
  const v = fixture(async r => {
    if (r.kind === "status") return { connected: true, read: true };
    if (r.kind === "cachedPage") return null;
    if (r.kind === "cachedLabels") return [];
    if (r.kind === "list") return { items: [entry, missing], nextCursor: null };
    if (r.kind === "cachedBody") return r.id === entry.id ? { ...entry, plainText: "Read the saved Gmail body" } : null;
    if (r.kind === "read" && r.id === missing.id) return { ...missing, plainText: "Downloaded after cache miss" };
    throw Error("gmail_network");
  });
  const refresh = await screen.findByRole("button", { name: "Refresh from server" });
  await waitFor(() => expect(refresh.matches(":disabled")).toBe(false));
  fireEvent.click(refresh);
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  await screen.findByText("Read the saved Gmail body");
  expect(v.calls).toHaveBeenCalledWith({ kind: "cachedBody", accountId: "one", id: entry.id });
  expect(v.calls.mock.calls.some(([r]) => r.kind === "read")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: /Missing body fixture/ }));
  await screen.findByText("Downloaded after cache miss");
  expect(v.calls.mock.calls.slice(-2).map(([r]) => r)).toEqual([
    { kind: "cachedBody", accountId: "one", id: missing.id },
    { kind: "read", accountId: "one", id: missing.id },
  ]);
});

it("does not download a Gmail cache miss after moving to another account", async () => {
  let finish!: (value: null) => void;
  const v = fixture(async r => {
    if (r.kind === "status") return { connected: true, read: true };
    if (r.kind === "cachedLabels") return [];
    if (r.kind === "cachedPage") return { items: [], nextCursor: null };
    if (r.kind === "list") return { items: [entry], nextCursor: null };
    if (r.kind === "cachedBody") return new Promise<null>(resolve => { finish = resolve; });
    if (r.kind === "read") return { ...entry, plainText: "Unexpected fetched body" };
    throw Error("unexpected operation");
  }, [account("one"), account("two")]);
  const refresh = await screen.findByRole("button", { name: "Refresh from server" });
  await waitFor(() => expect(refresh.matches(":disabled")).toBe(false));
  fireEvent.click(refresh);
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  await waitFor(() => expect(typeof finish).toBe("function"));
  fireEvent.change(screen.getByLabelText("Mail account"), { target: { value: "two" } });
  await screen.findByText("two@example.test");
  await act(async () => finish(null));
  expect(v.calls.mock.calls.some(([r]) => r.kind === "read")).toBe(false);
  expect(screen.queryByText("Unexpected fetched body")).toBeNull();
});

it.each([false, true])("refreshes Gmail directories with the current label present: %s", async present => {
  const folder = { id: "Label_42", name: "Archived invoices" };
  const archived = { ...entry, id: "archive", subject: "Archived message" };
  const v = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: true };
    if (request.kind === "cachedLabels") return [folder];
    if (request.kind === "labels") return present ? [folder] : [];
    if (request.kind === "cachedPage") return { items: [request.label === folder.id ? archived : entry], nextCursor: null };
    if (request.kind === "cachedBody") return { ...archived, plainText: "Archive cached body" };
    throw Error("Unexpected operation");
  });
  const label = await screen.findByLabelText<HTMLSelectElement>("Gmail label");
  await screen.findByRole("button", { name: /Inbox fixture/ });
  fireEvent.change(label, { target: { value: folder.id } });
  fireEvent.click(await screen.findByRole("button", { name: /Archived message/ }));
  await screen.findByText("Archive cached body");
  const before = v.calls.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Refresh Gmail labels" }));
  await waitFor(() => expect(label.matches(":disabled")).toBe(false));
  const cached = v.calls.mock.calls.slice(before).map(([r]) => r).filter(r => r.kind === "cachedPage");
  expect(v.calls.mock.calls.some(([r]) => r.kind === "list" || r.kind === "read")).toBe(false);
  if (present) {
    expect(label.value).toBe(folder.id);
    expect(screen.getByText("Archive cached body")).toBeTruthy();
    expect(cached).toEqual([]);
  } else {
    expect(label.value).toBe("INBOX");
    expect(screen.queryByRole("article", { name: "Selected message" })).toBeNull();
    expect(screen.getByRole("button", { name: /Inbox fixture/ })).toBeTruthy();
    expect(cached).toEqual([{ kind: "cachedPage", accountId: "one", label: "INBOX", cursor: null, limit: 20 }]);
  }
});

it.each([
  ["cancel", null, "Sign-in canceled."],
  ["denied", "gmail_authorization_denied", "Google authorization was declined. Your drafts are unchanged."],
  ["moved", "gmail_authorization_denied", "Google authorization was declined. Your drafts are unchanged."],
  ["browser unavailable", "gmail_browser_unavailable", "Could not open your default browser for Google sign-in."],
  ["timed out", "gmail_authorization_timeout", "Google sign-in timed out. Try signing in again."],
] as const)("keeps the Gmail authorization keyboard flow when %s", async (outcome, error, message) => {
  let deny!: (reason: Error) => void;
  const v = fixture(async request => {
    switch (request.kind) {
      case "status": return { connected: false };
      case "cachedPage": case "cachedLabels": case "cancelConnect": return null;
      case "connect": return new Promise((_, reject) => { deny = reject; });
      default: throw Error("Unexpected Gmail request");
    }
  });
  const signIn = await screen.findByRole("button", { name: "Sign in to read Gmail" });
  await waitFor(() => expect(signIn.matches(":disabled")).toBe(false));
  signIn.focus();
  fireEvent.click(signIn);
  const stop = await screen.findByRole("button", { name: "Cancel sign-in" });
  expect(document.activeElement).toBe(stop);

  const subject = screen.getByRole("textbox", { name: "Mail subject" });
  if (error) {
    if (outcome === "moved") subject.focus();
    await act(async () => deny(Error(error)));
  } else {
    fireEvent.click(stop);
  }
  const connection = within(screen.getByRole("group", { name: "Mail connection" }));
  if (error) expect(await connection.findByRole("status")).toHaveProperty("textContent", message);
  else await screen.findByText(message);
  const retry = connection.getByRole("button", { name: error ? "Retry Gmail sign-in" : "Sign in to read Gmail" });
  expect(retry).toBe(signIn);
  expect(signIn.matches(":disabled")).toBe(false);
  expect(document.activeElement).toBe(outcome === "moved" ? subject : signIn);
  expect(v.calls.mock.calls.some(([request]) => request.kind === "send")).toBe(false);
  if (outcome !== "moved") {
    fireEvent.click(retry);
    fireEvent.click(retry);
    await screen.findByRole("button", { name: "Cancel sign-in" });
    expect(v.calls.mock.calls.filter(([request]) => request.kind === "prepareConnect")).toHaveLength(2);
    expect(v.calls.mock.calls.filter(([request]) => request.kind === "connect")).toHaveLength(2);
  }
});

it.each([true, false])("offers explicit Windows browser recovery when settings can open=%s", async settingsOpen => {
  const openDefaultBrowserSettings = vi.fn(async () => {
    if (!settingsOpen) throw Error("Windows Default Apps unavailable");
  });
  let connectionAttempts = 0;
  const { calls } = fixture(async request => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedPage" || request.kind === "cachedLabels") return null;
    if (request.kind === "connect") {
      if (++connectionAttempts === 1) throw Error("gmail_browser_unavailable");
      return { connected: true, read: true };
    }
    throw Error("Unexpected Gmail request");
  }, undefined, undefined, openDefaultBrowserSettings);
  const signIn = await screen.findByRole("button", { name: "Sign in to read Gmail" });
  await waitFor(() => expect(signIn.matches(":disabled")).toBe(false));
  fireEvent.click(signIn);
  const recovery = await screen.findByRole("button", { name: "Open Windows Default Apps" });
  expect(openDefaultBrowserSettings).not.toHaveBeenCalled();
  recovery.focus();
  fireEvent.click(recovery);
  if (!settingsOpen) {
    expect((await screen.findByRole("alert")).textContent).toMatch(/Open Settings, then Apps and Default apps/);
  }
  expect(document.activeElement).toBe(recovery);
  expect(openDefaultBrowserSettings).toHaveBeenCalledExactlyOnceWith();
  expect(connectionAttempts).toBe(1);

  fireEvent.click(screen.getByRole("button", { name: "Retry Gmail sign-in" }));
  await screen.findByText("Gmail is connected for reading.");
  expect(calls.mock.calls.filter(([request]) => request.kind === "connect").map(([request]) => request)).toEqual([
    { kind: "connect", accountId: "one", attemptId: "attempt-1", send: false },
    { kind: "connect", accountId: "one", attemptId: "attempt-2", send: false },
  ]);
});

it("opens and focuses OAuth settings when Gmail has no client, then allows explicit sign-in", async () => {
  let configured = false;
  const v = fixture(async request => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedPage" || request.kind === "cachedLabels") return null;
    if (request.kind === "configureClient") {
      configured = true;
      return { connected: false };
    }
    if (request.kind === "connect") {
      if (!configured) throw Error("gmail_client_not_configured");
      return { connected: true, read: true };
    }
    throw Error("Unexpected Gmail request");
  });
  const signIn = await screen.findByRole("button", { name: "Sign in to read Gmail" });
  await waitFor(() => expect(signIn.matches(":disabled")).toBe(false));
  const details = screen.getByText("Gmail OAuth client settings").closest("details");
  expect(details?.open).toBe(false);
  fireEvent.click(signIn);

  const connection = within(screen.getByRole("group", { name: "Mail connection" }));
  expect(await connection.findByRole("status")).toHaveProperty("textContent", "Configure a Google OAuth client in Gmail OAuth client settings.");
  const clientId = connection.getByLabelText("Google OAuth client ID");
  expect(details?.open).toBe(true);
  expect(document.activeElement).toBe(clientId);
  fireEvent.change(clientId, { target: { value: "fixture.apps.googleusercontent.com" } });
  fireEvent.change(connection.getByLabelText("Google OAuth client secret"), { target: { value: "fixture-secret" } });
  fireEvent.click(connection.getByRole("button", { name: "Save Gmail client settings" }));
  await screen.findByText("Gmail client settings saved. Sign in to authorize this account.");
  expect(v.calls.mock.calls.filter(([request]) => request.kind === "connect")).toHaveLength(1);
  fireEvent.click(signIn);
  await connection.findByText("Gmail is connected for reading.");
  expect(v.calls.mock.calls.filter(([request]) => request.kind === "connect")).toHaveLength(2);
});

it("moves focus to Reconnect when the first Gmail authorization succeeds", async () => {
  let approve!: (grant: { connected: boolean; read: boolean; send: boolean }) => void;
  fixture(async request => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedPage" || request.kind === "cachedLabels") return null;
    if (request.kind === "connect") return new Promise(resolve => { approve = resolve; });
    throw Error("Unexpected Gmail request");
  });
  const signIn = await screen.findByRole("button", { name: "Sign in to read Gmail" });
  await waitFor(() => expect(signIn.matches(":disabled")).toBe(false));
  signIn.focus();
  fireEvent.click(signIn);
  const stop = await screen.findByRole("button", { name: "Cancel sign-in" });
  expect(document.activeElement).toBe(stop);
  await act(async () => approve({ connected: true, read: true, send: false }));
  expect(document.activeElement).toBe(await screen.findByRole("button", { name: "Reconnect Gmail" }));
});

it.each([true, false])("retries a local body error without remote fallback, cache recovered=%s", async recovered => {
  let reads = 0;
  const v = fixture(async r => {
    if (r.kind === "status") return { connected: true, read: true };
    if (r.kind === "cachedLabels") return [];
    if (r.kind === "cachedPage" || r.kind === "list") return { items: [entry], nextCursor: null };
    if (r.kind === "cachedBody") {
      if (reads++ === 0) throw Error("mail_storage");
      return recovered ? { ...entry, plainText: "Recovered local Gmail body" } : null;
    }
    if (r.kind === "read") return { ...entry, plainText: "Explicit Gmail download" };
    throw Error("Unexpected request");
  });
  await screen.findByRole("button", { name: /Inbox fixture/ });
  fireEvent.click(screen.getByRole("button", { name: "Refresh from server" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh from server" }).getAttribute("aria-busy")).toBe("false"));
  fireEvent.click(screen.getByRole("button", { name: /Inbox fixture/ }));
  const pane = () => within(screen.getByRole("article", { name: "Selected message" }));
  expect(await pane().findByRole("alert")).toHaveProperty("textContent", "Could not access local mail data.");
  expect(pane().queryByRole("button", { name: "Download message body" })).toBeNull();
  fireEvent.click(pane().getByRole("button", { name: "Try again" }));
  if (recovered) await pane().findByText("Recovered local Gmail body");
  else await pane().findByText(/not available offline/);
  const readsAtRetry = v.calls.mock.calls.map(([r]) => r).filter(r => r.kind === "cachedBody" || r.kind === "read");
  const request = { kind: "cachedBody", accountId: "one", id: entry.id };
  expect(readsAtRetry).toEqual([request, request]);
  if (!recovered) {
    fireEvent.click(pane().getByRole("button", { name: "Download message body" }));
    await pane().findByText("Explicit Gmail download");
    expect(v.calls).toHaveBeenLastCalledWith({ kind: "read", accountId: "one", id: entry.id });
  }
});

it("does not show a late retry after changing the active Gmail account", async () => {
  let reads = 0;
  let finish!: (value: unknown) => void;
  const v = fixture(async r => {
    if (r.kind === "status") return { connected: false };
    if (r.kind === "cachedLabels") return [];
    if (r.kind === "cachedPage") return r.accountId === "one" ? { items: [entry], nextCursor: null } : null;
    if (r.kind === "cachedBody") {
      if (reads++ === 0) throw Error("mail_storage");
      return new Promise(resolve => { finish = resolve; });
    }
    throw Error("Unexpected request");
  }, [account("one"), account("two")]);
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await act(async () => fireEvent.change(screen.getByLabelText(/^Mail account/), { target: { value: "two" } }));
  await screen.findByText("two@example.test");
  await act(async () => finish({ ...entry, plainText: "Old Gmail account body" }));
  expect(screen.queryByText("Old Gmail account body")).toBeNull();
  expect(screen.queryByRole("article", { name: "Selected message" })).toBeNull();
  expect(v.calls.mock.calls.map(([r]) => r).filter(r => r.kind === "cachedBody" || r.kind === "read")).toEqual(
    Array.from({ length: 2 }, () => ({ kind: "cachedBody", accountId: "one", id: entry.id })),
  );
});

it("keeps the current Gmail label and cached body when another label read fails", async () => {
  const archived = { ...entry, id: "archive", subject: "Archive cached message" };
  let archiveReads = 0;
  let failLabel!: (error: Error) => void;
  const pending = new Promise<never>((_resolve, reject) => { failLabel = reject; });
  const view = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: true };
    if (request.kind === "cachedLabels") return ["Archive", "Empty", "Uncached"].map(id => ({ id, name: id }));
    if (request.kind === "cachedPage") {
      if (request.label === "Archive") return ++archiveReads === 1 ? pending : { items: [archived], nextCursor: null };
      if (request.label === "Empty") return { items: [], nextCursor: null };
      if (request.label === "Uncached") return null;
      return { items: [entry], nextCursor: null };
    }
    if (request.kind === "cachedBody") return request.id === archived.id
      ? { ...archived, plainText: "Archive cached body" }
      : { ...entry, plainText: "Original cached body" };
    throw Error("Unexpected Gmail request");
  });
  const label = await screen.findByLabelText<HTMLSelectElement>("Gmail label");
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  await screen.findByText("Original cached body");
  const setLabel = (value: string) => fireEvent.change(label, { target: { value } });
  setLabel("Archive");
  expect(label.value).toBe("INBOX");
  expect(screen.queryByText("Original cached body")).toBeTruthy();
  await act(async () => failLabel(Error("gmail_storage")));
  await screen.findByText("Could not access local mail data.");
  expect(label.value).toBe("INBOX");
  expect(screen.queryByText("Original cached body")).toBeTruthy();

  setLabel("Archive");
  fireEvent.click(await screen.findByRole("button", { name: /Archive cached message/ }));
  await screen.findByText("Archive cached body");
  expect(label.value).toBe("Archive");
  expect(screen.queryByText("Original cached body")).toBeNull();
  setLabel("Empty");
  await screen.findByText("No messages on this page.");
  expect(label.value).toBe("Empty");
  expect(screen.queryByRole("article", { name: "Selected message" })).toBeNull();
  setLabel("Uncached");
  await screen.findByText("No inbox has been saved on this device yet.");
  expect(label.value).toBe("Uncached");
  expect(view.calls.mock.calls.some(([request]) => ["list", "read", "replyDraft", "send"].includes(String(request.kind)))).toBe(false);
});

it("drops a pending Gmail label page after switching to another account", async () => {
  let finishLabel!: (value: unknown) => void;
  const pending = new Promise(resolve => { finishLabel = resolve; });
  const other = { ...entry, subject: "Other account message" };
  const view = fixture(async request => {
    if (request.kind === "status") return { connected: true, read: true };
    if (request.kind === "cachedLabels") return request.accountId === "one" ? [{ id: "Archive", name: "Archive" }] : [];
    if (request.kind === "cachedPage") {
      if (request.accountId === "two") return { items: [other], nextCursor: null };
      return request.label === "Archive" ? pending : { items: [entry], nextCursor: null };
    }
    throw Error("Unexpected Gmail request");
  }, [account("one"), account("two")]);
  await screen.findByText("Inbox fixture");
  fireEvent.change(screen.getByLabelText("Gmail label"), { target: { value: "Archive" } });
  expect(view.calls).toHaveBeenCalledWith({ kind: "cachedPage", accountId: "one", label: "Archive", cursor: null, limit: 20 });
  fireEvent.change(screen.getByLabelText("Mail account"), { target: { value: "two" } });
  await screen.findByText("Other account message");
  await act(async () => finishLabel({ items: [{ ...entry, subject: "Stale archive result" }], nextCursor: null }));
  expect(screen.queryByText("Stale archive result")).toBeNull();
  expect(screen.getByLabelText<HTMLSelectElement>("Gmail label").value).toBe("INBOX");
  expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("two");
});


it("cancels a held Gmail refresh, restores keyboard focus, and ignores the late page", async () => {
  let resolvePrevious!: (page: unknown) => void;
  let refreshes = 0;
  const previousPage = new Promise(resolve => { resolvePrevious = resolve; });
  const view = fixture(async request => {
    switch (request.kind) {
      case "status": return { connected: true, read: true };
      case "cachedLabels": return [];
      case "cachedPage": return { items: [entry], nextCursor: null };
      case "cachedBody": return { ...entry, plainText: "Body saved on this device" };
      case "cancel": return null;
      case "list": return ++refreshes === 1
        ? previousPage
        : { items: [{ ...entry, subject: "Fresh subject" }], nextCursor: null };
      default: throw Error("Unexpected Gmail request");
    }
  });
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  await screen.findByText("Body saved on this device");
  const refresh = screen.getByRole("button", { name: "Refresh from server" });
  refresh.focus();
  fireEvent.click(refresh);
  const cancel = await screen.findByRole("button", { name: "Cancel Gmail refresh" });
  expect(document.activeElement).toBe(cancel);
  fireEvent.click(cancel);
  await screen.findByText("Gmail refresh canceled.");
  expect(document.activeElement).toBe(refresh);
  expect(screen.getByText("Body saved on this device")).toBeTruthy();
  expect(view.calls).toHaveBeenCalledWith({ kind: "cancel", accountId: "one" });
  fireEvent.click(refresh);
  await screen.findByRole("button", { name: /Fresh subject/ });
  await act(async () => resolvePrevious({ items: [{ ...entry, subject: "Late subject" }], nextCursor: null }));
  expect(screen.queryByText("Late subject")).toBeNull();
  expect(screen.getByText("Body saved on this device")).toBeTruthy();
});

it.each([true, false])("uses the saved label after a server pagination connection failure (older mail: %s)", async hasOlder => {
  const labelId = "Label_Invoices";
  const pageTwo = { ...entry, id: "page-two", subject: "Previously loaded invoice" };
  const older = { ...entry, id: "saved-older", subject: "Older saved invoice" };
  const localTwo = "offline:invoices:2";
  const localThree = "offline:invoices:3";
  const serverTwo = "server-two";
  const serverThree = "server-three";
  const { calls } = fixture(async request => {
    switch (request.kind) {
      case "status": return { connected: true, read: true };
      case "cachedLabels": return [{ id: labelId, name: "Invoices" }];
      case "cachedBody": return { ...pageTwo, plainText: "Keep reading this previously loaded invoice" };
      case "cachedPage":
        if (request.label !== labelId) return null;
        if (request.cursor === null) return { items: [entry], nextCursor: localTwo };
        if (request.cursor === localTwo) return { items: [pageTwo], nextCursor: hasOlder ? localThree : null };
        if (request.cursor === localThree && hasOlder) return { items: [older], nextCursor: null };
        throw Error("Unexpected local cursor");
      case "list":
        expect(request.label).toBe(labelId);
        if (request.cursor === null) return { items: [entry], nextCursor: serverTwo };
        if (request.cursor === serverTwo) return { items: [pageTwo], nextCursor: serverThree };
        if (request.cursor === serverThree) throw Error("gmail_network");
        throw Error("Unexpected server cursor");
      default: throw Error("Unexpected Gmail operation");
    }
  });
  const inbox = within(await screen.findByRole("region", { name: "Gmail inbox" }));
  await inbox.findByRole("option", { name: "Invoices" });
  const label = inbox.getByLabelText<HTMLSelectElement>("Gmail label");
  fireEvent.change(label, { target: { value: labelId } });
  await waitFor(() => expect(label.value).toBe(labelId));
  fireEvent.click(inbox.getByRole("button", { name: "Refresh from server" }));
  fireEvent.click(await inbox.findByRole("button", { name: "Load older messages" }));
  fireEvent.click(await inbox.findByRole("button", { name: /Previously loaded invoice/ }));
  await inbox.findByText("Keep reading this previously loaded invoice");
  const checkpoint = calls.mock.calls.length;
  fireEvent.click(inbox.getByRole("button", { name: "Load older messages" }));
  const useCache = await inbox.findByRole("button", { name: "Load older saved messages" });
  const sinceFailure = () => calls.mock.calls.slice(checkpoint).map(([request]) => request);
  const requested = (kind: string, cursor: string | null) => ({ kind, accountId: "one", label: labelId, cursor, limit: 20 });
  expect(sinceFailure()).toEqual([requested("list", serverThree)]);
  fireEvent.click(useCache);
  if (hasOlder) await inbox.findByRole("button", { name: /Older saved invoice/ });
  else await inbox.findByText("No older cached page is available.");
  expect(inbox.getByRole("button", { name: /Previously loaded invoice/ }).getAttribute("aria-pressed")).toBe("true");
  expect(inbox.getByText("Keep reading this previously loaded invoice")).toBeTruthy();
  expect(inbox.queryByRole("button", { name: "Load older saved messages" })).toBeNull();
  expect(sinceFailure()).toEqual([
    requested("list", serverThree), requested("cachedPage", null), requested("cachedPage", localTwo),
    ...(hasOlder ? [requested("cachedPage", localThree)] : []),
  ]);
  expect(label.value).toBe(labelId);
});
