// @vitest-environment jsdom
import {act,cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {Mail,setupMailApp,type Invoke} from "./index";
import {setLocale} from "@zicode/studio-sdk";
afterEach(()=>{cleanup();vi.restoreAllMocks()});

it.each([
  ["gmail", "attachment"], ["alibaba", "attachment"],
  ["gmail", "body"], ["alibaba", "body"],
] as const)("blocks only the %s search account after a %s rejects its credentials", async (provider, action) => {
  setLocale("en");
  const isGmail = provider === "gmail";
  const accounts = [
    { id: "owner", address: "owner@example.test", provider },
    { id: "peer", address: "peer@example.test", provider },
  ];
  const items = accounts.map(account => ({
    account: account.id, address: account.address, provider,
    id: "42", epoch: isGmail ? null : 7, folder: isGmail ? null : "INBOX",
    subject: account.id + " fixture", sender: "sender@example.test",
  }));
  const invoke = vi.fn(async (request: Parameters<Invoke>[0]) => {
    switch (request.kind) {
      case "accounts": return accounts;
      case "drafts": return [];
      case "search": return {items, more: false};
      case "status": return {connected: true, read: true, send: true};
      case "credentialStatus": return {enabled: true, configured: true};
      case "cachedPage": return isGmail ? {items: [], nextCursor: null} : {uidValidity: 7, messages: [], next: null};
      case "cachedLabels":
      case "cachedFolders": return [];
      case "cachedBody":
        if (request.accountId === "peer" && action === "body") {
          if (!isGmail) throw Error("mail_cache_empty");
          return null;
        }
        return {plainText: "Cached body", text: "Cached body", attachments: [{id: 0, name: "receipt.txt", size: 8}]};
      case "read": throw Error(isGmail ? "gmail_reauthorize" : "mail_client_password_or_admin_policy");
      case "downloadAttachment":
        if (request.accountId === "peer") throw Error(isGmail ? "gmail_reauthorize" : "mail_client_password_or_admin_policy");
        return {saved: true};
      case "prepareConnect": return { attemptId: "test-sign-in" };
      case "connect": return {connected: true, read: true, send: false};
      case "setPassword": return {configured: true};
      case "delivery": return {status: null};
      default: throw Error("Unexpected invocation " + request.kind);
    }
  });
  const gateway = invoke as Invoke;
  render(<Mail invoke={gateway} gmailTransport={gateway} transport={gateway}/>);
  await screen.findByRole("button", {name: isGmail ? "Disconnect Gmail" : "Remove client password"});
  fireEvent.change(screen.getByRole("combobox", {name: "Search scope"}), {target: {value: ""}});
  fireEvent.change(screen.getByRole("searchbox", {name: "Search cached mail"}), {target: {value: "fixture"}});
  fireEvent.click(screen.getByRole("button", {name: "Search"}));
  fireEvent.click(await screen.findByRole("button", {name: /peer fixture/}));
  const reading = within(screen.getByRole("article", {name: "Cached message"}));
  const peerName = action === "attachment" ? "Download attachment receipt.txt" : "Download message body";
  const peer = await reading.findByRole("button", {name: peerName});
  await waitFor(() => expect(peer.getAttribute("aria-disabled")).toBeNull());
  await act(async () => fireEvent.click(peer));
  expect(reading.getByRole("button", {name: peerName}).getAttribute("aria-disabled")).toBe("true");
  if (action === "attachment") expect(reading.getByText("Cached body")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", {name: /owner fixture/}));
  const owner = await reading.findByRole("button", {name: "Download attachment receipt.txt"});
  expect(owner.getAttribute("aria-disabled")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: /peer fixture/}));
  const reopened = await reading.findByRole("button", {name: peerName});
  expect(reopened.getAttribute("aria-disabled")).toBe("true");
  expect(invoke.mock.calls.filter(([request]) => request.kind === (action === "attachment" ? "downloadAttachment" : "read"))).toHaveLength(1);
  await act(async () => fireEvent.change(screen.getByRole("combobox", {name: "Mail account"}), {target: {value: "peer"}}));
  if (isGmail) {
    fireEvent.click(await screen.findByRole("button", {name: "Sign in to read Gmail"}));
  } else {
    fireEvent.change(await screen.findByLabelText("Client password"), {target: {value: "fixture-only"}});
    fireEvent.click(screen.getByRole("button", {name: "Save client password"}));
  }
  await waitFor(() => expect(invoke).toHaveBeenCalledWith(
    expect.objectContaining({kind: isGmail ? "connect" : "setPassword", accountId: "peer"}),
  ));
  fireEvent.change(screen.getByRole("combobox", {name: "Search scope"}), {target: {value: ""}});
  fireEvent.change(screen.getByRole("searchbox", {name: "Search cached mail"}), {target: {value: "fixture"}});
  fireEvent.click(screen.getByRole("button", {name: "Search"}));
  fireEvent.click(await screen.findByRole("button", {name: /peer fixture/}));
  const restored = await within(screen.getByRole("article", {name: "Cached message"})).findByRole("button", {name: peerName});
  await waitFor(() => expect(restored.getAttribute("aria-disabled")).toBeNull());
  expect(invoke.mock.calls.filter(([request]) => request.kind === (action === "attachment" ? "downloadAttachment" : "read"))).toHaveLength(1);
});

it("ignores an old search-body rejection after the account is reauthorized", async () => {
  setLocale("en");
  vi.spyOn(window, "confirm").mockReturnValue(true);
  let rejectRead!: (reason: Error) => void;
  const pending = new Promise((_, reject) => { rejectRead = reject; });
  const account = {id: "owner", address: "owner@example.test", provider: "gmail"};
  const hit = {account: "owner", address: account.address, provider: "gmail", id: "42",
    epoch: null, folder: null, subject: "Owner fixture", sender: "sender@example.test"};
  const invoke = vi.fn(async (request: Parameters<Invoke>[0]) => {
    switch (request.kind) {
      case "accounts": return [account];
      case "drafts": return [];
      case "search": return {items: [hit], more: false};
      case "status": return {connected: true, read: true, send: true};
      case "cachedPage": return {items: [], nextCursor: null};
      case "cachedLabels": return [];
      case "cachedBody": return null;
      case "read": return pending;
      case "disconnect": return {connected: false, revoked: true};
      case "prepareConnect": return { attemptId: "test-sign-in" };
      case "connect": return {connected: true, read: true, send: true};
      case "delivery": return {status: null};
      default: throw Error("Unexpected invocation " + request.kind);
    }
  });
  const gateway = invoke as Invoke;
  render(<Mail invoke={gateway} gmailTransport={gateway}/>);
  const disconnect = await screen.findByRole("button", {name: "Disconnect Gmail"});
  fireEvent.change(screen.getByRole("searchbox", {name: "Search cached mail"}), {target: {value: "fixture"}});
  fireEvent.click(screen.getByRole("button", {name: "Search"}));
  fireEvent.click(await screen.findByRole("button", {name: /Owner fixture/}));
  const reading = within(screen.getByRole("article", {name: "Cached message"}));
  fireEvent.click(await reading.findByRole("button", {name: "Download message body"}));
  await act(async () => fireEvent.click(disconnect));
  await act(async () => fireEvent.click(await screen.findByRole("button", {name: "Sign in to read Gmail"})));
  await act(async () => rejectRead(Error("gmail_reauthorize")));
  expect(reading.getByRole("button", {name: "Download message body"}).getAttribute("aria-disabled")).toBeNull();
  expect(screen.queryByRole("button", {name: "Sign in to read Gmail"})).toBeNull();
  expect(reading.queryByText("Reconnect Gmail with the permission needed for this action.")).toBeNull();
});
it("keeps composing local, saves explicitly, reopens and deletes without sending",async()=>{
  setLocale("en");
  let stored:Record<string,unknown>[]=[];
  const calls:string[]=[];
  const invoke=async <T,>(request:Record<string,unknown>):Promise<T>=>{
    calls.push(String(request.kind));
    switch(request.kind){
      case "accounts":return [{id:"a",provider:"gmail",address:"me@example.test"}] as T;
      case "drafts":return stored as T;
      case "save":stored=[{...request,id:"d",revision:1}];return {id:"d",revision:1} as T;
      case "delete":stored=[];return null as T;
      default:throw Error("unexpected operation");
    }
  };
  const view=render(<Mail invoke={invoke}/>);
  fireEvent.change(await screen.findByLabelText("Mail subject"),{target:{value:"New idea"}});
  fireEvent.change(screen.getByLabelText("Message body"),{target:{value:"正文"}});
  expect(calls).not.toContain("save");
  fireEvent.click(screen.getByRole("button",{name:"Save draft"}));
  await screen.findByRole("button",{name:"New idea"});
  view.unmount();render(<Mail invoke={invoke}/>);
  const reopened=await screen.findByRole("button",{name:"New idea"});await act(async()=>fireEvent.click(reopened));
  expect((screen.getByLabelText("Message body") as HTMLTextAreaElement).value).toBe("正文");
  expect(screen.getAllByRole("searchbox",{name:"Search cached mail"})).toHaveLength(1);
  const confirmation=vi.spyOn(window,"confirm").mockReturnValue(Promise.resolve(false) as unknown as boolean);
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"Delete draft"})));expect(calls).not.toContain("delete");
  confirmation.mockReturnValue(true);fireEvent.click(screen.getByRole("button",{name:"Delete draft"}));
  await waitFor(()=>expect(screen.queryByRole("button",{name:"New idea"})).toBe(null));
  expect(calls).toEqual(["accounts","drafts","save","accounts","drafts","delete"]);
});

it("reloads the same selected draft at its current revision or clears it if removed", async () => {
  setLocale("en");
  const current = { id: "draft", revision: 1, recipient: "me@example.test", subject: "Draft in use", body: "Original text" };
  const another = { ...current, id: "another", subject: "Another saved draft" };
  let stored = [current, another];
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "accounts": return [{ id: "a", provider: "gmail", address: "me@example.test" }];
      case "drafts": return stored;
      case "save": return { id: current.id, revision: 3 };
      default: throw Error("Unexpected local operation");
    }
  });
  render(<Mail invoke={invoke as Invoke} />);
  const currentButton = await screen.findByRole("button", { name: current.subject });
  await act(async () => fireEvent.click(currentButton));
  const body = screen.getByLabelText<HTMLTextAreaElement>("Message body");
  expect(body.value).toBe(current.body);
  stored = [{ ...current, revision: 2, body: "Updated text" }, another];
  const reload = screen.getByRole("button", { name: "Reload drafts" });
  await act(async () => fireEvent.click(reload));
  expect(currentButton.getAttribute("aria-pressed")).toBe("true");
  expect(body.value).toBe("Updated text");
  fireEvent.change(body, { target: { value: "New local edit" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save draft" })));
  expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ kind: "save", account: "a", id: current.id, revision: 2 }));
  stored = [another];
  await act(async () => fireEvent.click(reload));
  expect(screen.queryByRole("button", { name: current.subject })).toBeNull();
  expect(screen.getByRole("button", { name: another.subject }).getAttribute("aria-pressed")).toBe("false");
  expect(body.value).toBe("");
});

it.each(["alibaba", "gmail"])("keeps %s demo accounts offline while allowing settings", async provider => {
  setLocale("en");
  const local = vi.fn(async (request: Record<string, unknown>) =>
    request.kind === "accounts" ? [{ id: "demo", address: "demo@example.test", provider }] : []);
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "credentialStatus") return { enabled: false, configured: false };
    if (request.kind === "cachedPage") return provider === "gmail"
      ? { items: [], nextCursor: null } : { messages: [], uidValidity: 1, next: null };
    return [];
  });
  render(<Mail isolated invoke={local as Invoke} gmailTransport={remote as Invoke} transport={remote as Invoke} />);
  await waitFor(() => expect(remote).toHaveBeenCalledWith(expect.objectContaining({ kind: "cachedPage" })));
  expect(screen.queryByRole("group", { name: "Mail connection" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.getByRole("button", { name: "Back to mail" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Manage mail accounts" })).toBeNull();
});

it("lists three local accounts and retries only the selected authorization status", async () => {
  setLocale("en");
  const accounts = [
    { id: "gmail-a", address: "shared@example.test", provider: "gmail" },
    { id: "gmail-b", address: "second@example.test", provider: "gmail" },
    { id: "ali-a", address: "shared@example.test", provider: "alibaba" },
  ];
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return accounts;
    if (request.kind === "drafts") return [];
    throw Error("Unexpected local mail operation");
  });
  let peerStatusReads = 0;
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") return { items: [], nextCursor: null };
    if (request.kind === "status" && request.accountId === "gmail-a") return { connected: true, read: true, send: true };
    if (request.kind === "status" && request.accountId === "gmail-b") {
      if (++peerStatusReads === 1) throw Error("gmail_credentials_unavailable");
      return { connected: true, needsReconnect: true };
    }
    throw Error("Unexpected Gmail operation");
  });
  const alibaba = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "credentialStatus" && request.accountId === "ali-a") return { enabled: true, configured: true };
    throw Error("Unexpected Alibaba operation");
  });
  render(<Mail invoke={local as Invoke} gmailTransport={gmail as Invoke} transport={alibaba as Invoke} />);
  await screen.findByRole("button", { name: "Disconnect Gmail" });
  expect(gmail).not.toHaveBeenCalledWith({ kind: "status", accountId: "gmail-b" });
  expect(alibaba).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Manage mail accounts" }));
  const management = within(screen.getByRole("region", { name: "Mail account management" }));
  expect(management.getAllByRole("listitem")).toHaveLength(3);
  const first = management.getByRole("button", { name: "Open mailbox shared@example.test (Gmail)" });
  expect(first.getAttribute("aria-current")).toBe("true");
  expect(management.getByRole("button", { name: "Open mailbox shared@example.test (Alibaba Mail)" })).toBeTruthy();
  expect(await management.findByText("Reading and sending authorized")).toBeTruthy();
  expect(await management.findByText("Client password saved")).toBeTruthy();
  fireEvent.click(await management.findByRole("button", { name: "Retry mail authorization check" }));
  expect(await management.findByText("Mail authorization needs attention")).toBeTruthy();
  expect(peerStatusReads).toBe(2);
  expect(alibaba.mock.calls).toEqual([[{ kind: "credentialStatus", accountId: "ali-a" }]]);
  expect(gmail.mock.calls.every(([request]) => ["status", "cachedLabels", "cachedPage"].includes(String(request.kind)))).toBe(true);

  fireEvent.click(first);
  expect(screen.queryByRole("region", { name: "Mail account management" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Settings" }));
  expect(local.mock.calls.filter(([request]) => request.kind === "drafts")).toEqual([
    [{ kind: "drafts", account: "gmail-a" }],
  ]);
});

it("adds an account without touching a draft, confirms switching, and keeps each saved draft scoped", async () => {
  setLocale("en");
  const accounts = [{ id: "first", address: "first@example.test", provider: "gmail" }];
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [...accounts];
    if (request.kind === "drafts") {
      const subject = request.account === "second" ? "Second private draft" : "First private draft";
      return [{ id: "shared-draft-id", revision: 1, recipient: "", subject, body: subject }];
    }
    if (request.kind === "add") {
      accounts.push({ id: "second", address: String(request.address), provider: String(request.provider) });
      return { id: "second" };
    }
    throw Error("Unexpected account or draft mutation");
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<Mail invoke={local as Invoke} />);
  const first = await screen.findByRole("button", { name: "First private draft" });
  await act(async () => fireEvent.click(first));
  fireEvent.change(screen.getByLabelText("Message body"), { target: { value: "First draft with unsaved edits" } });
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Manage mail accounts" }));
  const manager = within(screen.getByRole("region", { name: "Mail account management" }));
  fireEvent.change(manager.getByLabelText("Mail provider"), { target: { value: "alibaba" } });
  fireEvent.change(manager.getByLabelText("Email address"), { target: { value: "second@example.test" } });
  await act(async () => fireEvent.click(manager.getByRole("button", { name: "Add local account" })));
  const second = await manager.findByRole("button", { name: "Open mailbox second@example.test (Alibaba Mail)" });
  expect(confirm).not.toHaveBeenCalled();
  expect(local.mock.calls.filter(([request]) => request.kind === "drafts")).toHaveLength(1);

  await act(async () => fireEvent.click(second));
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByRole("region", { name: "Mail account management" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Back to mail" }));
  expect(screen.getByLabelText<HTMLTextAreaElement>("Message body").value).toBe("First draft with unsaved edits");

  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Manage mail accounts" }));
  fireEvent.click(screen.getByRole("button", { name: "Open mailbox second@example.test (Alibaba Mail)" }));
  fireEvent.click(await screen.findByRole("button", { name: "Second private draft" }));
  await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>("Message body").value).toBe("Second private draft"));
  expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Mail account" }).value).toBe("second");
  expect(screen.queryByRole("button", { name: "First private draft" })).toBeNull();
  expect(local.mock.calls.filter(([request]) => request.kind === "drafts")).toEqual([
    [{ kind: "drafts", account: "first" }], [{ kind: "drafts", account: "second" }],
  ]);
});

it("keeps an added account available after a list failure and retains the first known row for its stable ID", async () => {
  setLocale("en");
  const before = { id: "first", address: "first@example.test", provider: "gmail" };
  let listReads = 0;
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") {
      if (++listReads === 1) return [before];
      throw Error("mail_storage");
    }
    if (request.kind === "drafts") return [];
    // The second success deliberately simulates an adapter returning an already-known ID.
    if (request.kind === "add") return { id: "recovered" };
    throw Error("Unexpected local mail operation");
  });
  render(<Mail invoke={invoke as Invoke} />);
  await screen.findByRole("combobox", { name: "Mail account" });
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Manage mail accounts" }));
  const manager = within(screen.getByRole("region", { name: "Mail account management" }));
  const address = manager.getByLabelText<HTMLInputElement>("Email address");
  const add = manager.getByRole("button", { name: "Add local account" });

  fireEvent.change(address, { target: { value: "NEW@example.test" } });
  await act(async () => fireEvent.click(add));
  const recovered = await manager.findByRole("button", { name: "Open mailbox new@example.test (Gmail)" });
  expect(screen.getByRole("alert").textContent).toBe("The account was added. Reopen Mail to refresh the local account list.");
  expect(address.value).toBe("");

  fireEvent.change(address, { target: { value: "stale@example.test" } });
  await act(async () => fireEvent.click(add));
  expect(manager.getAllByRole("listitem")).toHaveLength(2);
  expect(manager.queryByRole("button", { name: /stale@example.test/ })).toBeNull();
  await act(async () => fireEvent.click(recovered));
  expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Mail account" }).value).toBe("recovered");
  expect(invoke).toHaveBeenCalledWith({ kind: "drafts", account: "recovered" });
});

it("shows a legacy provider as local-only even when supported mail transports are available", async () => {
  setLocale("en");
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [{ id: "legacy", address: "legacy@example.test", provider: "legacy" }];
    if (request.kind === "drafts") return [];
    throw Error("Unexpected local mail operation");
  });
  const transport = vi.fn(async () => { throw Error("Unexpected provider mail operation"); });
  render(<Mail invoke={local as Invoke} transport={transport as Invoke} gmailTransport={transport as Invoke} />);
  await screen.findByRole("combobox", { name: "Mail account" });
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Manage mail accounts" }));
  const manager = within(screen.getByRole("region", { name: "Mail account management" }));
  expect(manager.getByText("Only local mail data is available.")).toBeTruthy();
  expect(manager.queryByText("Checking saved mail authorization…")).toBeNull();
  expect(transport).not.toHaveBeenCalled();
});

it("locks account creation until the initial mailbox and drafts have both loaded",async()=>{
  setLocale("en");
  let finishAccounts:(v:unknown)=>void=()=>{},finishDrafts:(v:unknown)=>void=()=>{};
  const invoke=vi.fn((req:Record<string,unknown>)=> new Promise(resolve=>{
    if(req.kind==="accounts")finishAccounts=resolve;
    else if(req.kind==="drafts")finishDrafts=resolve;
    else throw Error("unexpected mutation during initialization");
  }));
  render(<Mail invoke={invoke as Parameters<typeof Mail>[0]["invoke"]}/>);
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Manage mail accounts" }));
  const add=screen.getByRole("button",{name:"Add local account"});
  expect(add.matches(":disabled")).toBe(true);
  await act(async()=>finishAccounts([{id:"old",address:"old@example.test",provider:"gmail"}]));
  expect(add.matches(":disabled")).toBe(true);fireEvent.click(add);
  await act(async()=>finishDrafts([]));
  expect(add.matches(":disabled")).toBe(false);
  expect(invoke.mock.calls.map(([r])=>r.kind)).toEqual(["accounts","drafts"]);
});

it.each(["success", "failure"] as const)("switches accounts during a local Alibaba body read and discards its late %s", async outcome => {
  setLocale("en");
  const accounts = [
    { id: "ali", provider: "alibaba", address: "ali@example.test" },
    { id: "gmail", provider: "gmail", address: "gmail@example.test" },
  ];
  const aliMessage = { uid: 42, subject: "Alibaba result", sender: "sender@example.test" };
  const gmailMessage = { id: "42", subject: "Gmail result", from: "sender@example.test" };
  const local = vi.fn(async (request: Record<string, unknown>) => request.kind === "accounts" ? accounts : []);
  let complete!: () => void;
  const ali = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "credentialStatus": return { configured: true, enabled: true };
      case "cachedFolders": return [];
      case "cachedPage": return { uidValidity: 7, messages: [aliMessage], next: null };
      case "cachedBody": return new Promise((resolve, reject) => {
        complete = () => outcome === "success" ? resolve({ summary: aliMessage, text: "Stale body" }) : reject(Error("mail_storage"));
      });
      default: throw Error("Unexpected Alibaba operation");
    }
  });
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "status": return { connected: false };
      case "cachedLabels": return [];
      case "cachedPage": return { items: [gmailMessage], nextCursor: null };
      case "cachedBody": return { ...gmailMessage, plainText: "Current cached body" };
      default: throw Error("Unexpected Gmail operation");
    }
  });
  render(<Mail invoke={local as Invoke} transport={ali as Invoke} gmailTransport={gmail as Invoke} />);
  fireEvent.click(await screen.findByRole("button", { name: /Alibaba result/ }));
  await screen.findByText("Loading…");
  const account = screen.getByLabelText<HTMLSelectElement>("Mail account");
  expect(account.matches(":disabled")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Manage mail accounts" }));
  expect(screen.getByRole("button", { name: "Add local account" }).matches(":disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Back to mail" }));
  fireEvent.change(account, { target: { value: "gmail" } });
  fireEvent.click(await screen.findByRole("button", { name: /Gmail result/ }));
  await screen.findByText("Current cached body");
  await act(async () => complete());
  expect(screen.getByText("Current cached body")).toBeTruthy();
  expect(screen.queryByText("Stale body")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(ali.mock.calls.map(([request]) => request.kind)).not.toContain("read");
  expect(gmail).toHaveBeenCalledWith({ kind: "cachedBody", accountId: "gmail", id: "42" });
});

it("retains unsaved mail when its tool tab closes and the surface is reattached",async()=>{
  setLocale("en");
  const invoke=async<T,>(r:Record<string,unknown>)=>(r.kind==="accounts"?[{id:"a",provider:"alibaba",address:"a@example.test"}]:[]) as T;
  const app=setupMailApp(invoke),one=document.createElement("div"),two=document.createElement("div");
  document.body.append(one,two);
  try{
    await act(async()=>app.renderContent(one));
    fireEvent.change(await screen.findByLabelText("Message body"),{target:{value:"unsaved text"}});
    app.deactivate();one.replaceChildren();
    await act(async()=>app.renderContent(two));
    expect((screen.getByLabelText("Message body") as HTMLTextAreaElement).value).toBe("unsaved text");
    expect(screen.getByRole("button",{name:"Save draft"}).matches(":disabled")).toBe(false);
  }finally{await act(async()=>app.destroy());one.remove();two.remove()}
});

it("keeps attachments on picker cancellation and removes only the selected saved attachment",async()=>{
  setLocale("en");
  const calls:Record<string,unknown>[]=[];
  let files=[{id:"first",name:"first.bin",size:3},{id:"second",name:"second.bin",size:7}];
  const invoke=async <T,>(request:Record<string,unknown>):Promise<T>=>{
    calls.push(request);
    switch(request.kind){
      case "accounts": return [{id:"a",provider:"gmail",address:"me@example.test"}] as T;
      case "drafts": return [{id:"d",subject:"Files",recipient:"",body:"",revision:files.length===2?4:5,attachments:files}] as T;
      case "pickAttachment": return {changed:false} as T;
      case "removeAttachment":
        files=files.filter(file=>file.id!==request.attachment);
        return {changed:true,revision:5} as T;
      default: throw Error("unexpected operation");
    }
  };
  render(<Mail invoke={invoke}/>);
  const draftButton = await screen.findByRole("button",{name:"Files"});
  await act(async()=>fireEvent.click(draftButton));
  const add = screen.getByRole("button", { name: "Add attachment" });
  add.focus();
  await act(async()=>fireEvent.click(add));
  expect(document.activeElement).toBe(add);
  expect(screen.getByRole("button", { name: "Remove attachment first.bin" })).toBeTruthy();
  expect(calls.map(request => request.kind)).toEqual(["accounts", "drafts", "pickAttachment"]);
  const remove = screen.getByRole("button", { name: "Remove attachment second.bin" });
  remove.focus();
  await act(async()=>fireEvent.click(remove));
  expect(calls.find(request=>request.kind==="removeAttachment")).toEqual({kind:"removeAttachment",account:"a",id:"d",revision:4,attachment:"second"});
  expect(screen.queryByText(/second\.bin/)).toBeNull();
  expect(screen.getByText(/first\.bin/)).toBeTruthy();
  expect(document.activeElement).toBe(add);
});

it("keeps deliberate focus movement and does not replay attachment focus after opening another draft", async () => {
  setLocale("en");
  const drafts = [
    { id: "first", revision: 4, subject: "Draft one", recipient: "", body: "Previous draft" },
    { id: "second", revision: 7, subject: "Draft two", recipient: "", body: "Current draft" },
  ];
  let finish!: () => void;
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [{ id: "a", provider: "gmail", address: "one@example.test" }];
    if (request.kind === "drafts") return drafts;
    if (request.kind === "pickAttachment") return new Promise(resolve => {
      finish = () => resolve({ changed: false });
    });
    throw Error("Unexpected local request");
  });
  render(<Mail invoke={invoke as Invoke} />);
  const first = await screen.findByRole("button", { name: "Draft one" });
  await act(async () => fireEvent.click(first));
  const add = screen.getByRole("button", { name: "Add attachment" });
  add.focus();
  fireEvent.click(add);
  const second = screen.getByRole("button", { name: "Draft two" });
  expect(second.matches(":disabled")).toBe(true);
  const search = screen.getByRole("searchbox", { name: "Search cached mail" });
  search.focus();
  search.blur();
  await act(async () => finish());
  expect(document.activeElement).toBe(document.body);
  await act(async () => fireEvent.click(second));
  expect((screen.getByLabelText("Message body") as HTMLTextAreaElement).value).toBe("Current draft");
  expect(document.activeElement).not.toBe(add);
  expect(invoke.mock.calls.filter(([request]) => request.kind === "pickAttachment")).toEqual([
    [{ kind: "pickAttachment", account: "a", id: "first", revision: 4 }],
  ]);
});

it.each([
  ["gmail", "pickAttachment", "unavailable"],
  ["alibaba", "removeAttachment", "unavailable"],
  ["gmail", "pickAttachment", "malformed"],
])(
  "reloads the saved %s draft after %s when the first list is %s",
  async (provider, operation, failure) => {
    setLocale("en");
    const original = { id: "d", revision: 4, subject: "Saved fixture", recipient: "to@example.test", body: "Saved content",
      attachments: [{ id: "a", name: "initial.bin", size: 3 }] };
    const updated = { ...original, revision: 5, attachments: operation === "pickAttachment"
      ? [...original.attachments, { id: "b", name: "added.bin", size: 7 }] : [] };
    let changed = false;
    let readAfterChange = 0;
    const invoke = vi.fn(async (request: Record<string, unknown>) => {
      if (request.kind === "accounts") return [{ id: "one", provider, address: "one@example.test" }];
      if (request.kind === operation) { changed = true; return { changed: true, revision: 5 }; }
      if (request.kind === "drafts" && request.account === "one") {
        if (!changed) return [original];
        if (++readAfterChange === 1) {
          if (failure === "malformed") return [updated, { ...original, id: "other", attachments: [null] }];
          throw Error("mail_storage");
        }
        return [readAfterChange === 2 ? original : updated];
      }
      throw Error("unexpected request");
    });
    const adapter = vi.fn(async (request: Record<string, unknown>) => {
      switch (request.kind) {
        case "status": return { connected: true, send: true };
        case "credentialStatus": return { configured: true, enabled: true };
        case "cachedPage": return provider === "gmail" ? null : { messages: [], next: null };
        case "cachedLabels":
        case "cachedFolders": return [];
        case "delivery": return provider === "gmail" ? null : { status: null };
        default: throw Error("unexpected provider operation");
      }
    });
    render(<Mail invoke={invoke as Invoke} gmailTransport={provider === "gmail" ? adapter as Invoke : undefined}
      transport={provider === "alibaba" ? adapter as Invoke : undefined}/>);
    const selected = await screen.findByRole("button", { name: "Saved fixture" });
    await act(async () => fireEvent.click(selected));
    await screen.findByRole("region", { name: "Send saved draft" });
    const control = operation === "pickAttachment" ? "Add attachment" : "Remove attachment";
    const action = screen.getByRole("button", { name: control });
    action.focus();
    await act(async () => fireEvent.click(action));
    expect((await screen.findByRole("alert")).textContent).toContain("Attachment change saved");
    expect(screen.queryByRole("region", { name: "Send saved draft" })).toBeNull();
    expect(screen.queryByRole("button", { name: control })).toBeNull();
    const retry = screen.getByRole("button", { name: "Reload draft attachments" });
    expect(document.activeElement).toBe(retry);
    await act(async () => fireEvent.click(retry));
    expect(screen.queryByRole("region", { name: "Send saved draft" })).toBeNull();
    await act(async () => fireEvent.click(retry));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Saved fixture" }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByLabelText("Message body") as HTMLTextAreaElement).value).toBe("Saved content");
    expect(screen.queryByText(operation === "pickAttachment" ? /added\.bin/ : /initial\.bin/) !== null)
      .toBe(operation === "pickAttachment");
    expect(invoke.mock.calls.map(([request]) => request)).toEqual([
      { kind: "accounts" }, { kind: "drafts", account: "one" },
      { kind: operation, account: "one", id: "d", revision: 4, ...(operation === "removeAttachment" && { attachment: "a" }) },
      ...Array.from({ length: 3 }, () => ({ kind: "drafts", account: "one" })),
    ]);
    const delivery = adapter.mock.calls.map(([request]) => request).filter(request => request.kind === "delivery");
    expect(delivery.map(request => request.revision)).toEqual([4, 5]);
    expect(adapter.mock.calls.some(([request]) => request.kind === "send")).toBe(false);
  },
);

it.each([["gmail", "pickAttachment"], ["alibaba", "removeAttachment"]])(
  "reconciles the %s draft after an attachment write loses its receipt",
  async (provider, operation) => {
    setLocale("en");
    const original = { id: "d", revision: 4, subject: "Saved fixture", recipient: "to@example.test", body: "Saved content",
      attachments: [{ id: "a", name: "initial.bin", size: 3 }] };
    const updated = { ...original, revision: 5, attachments: operation === "pickAttachment"
      ? [...original.attachments, { id: "b", name: "added.bin", size: 7 }] : [] };
    let persisted = original;
    let failRead = false;
    const invoke = vi.fn(async (request: Record<string, unknown>) => {
      if (request.kind === "accounts") return [{ id: "one", provider, address: "one@example.test" }];
      if (request.kind === "drafts" && request.account === "one") {
        if (failRead) throw Error("mail_storage");
        return [persisted];
      }
      if (request.kind === operation) {
        persisted = updated;
        failRead = true;
        throw Error("mail_storage");
      }
      throw Error("Unexpected local request");
    });
    render(<Mail invoke={invoke as Invoke}/>);
    const selected = await screen.findByRole("button", {name: original.subject});
    await act(async () => fireEvent.click(selected));
    const action = screen.getByRole("button", {name: operation === "pickAttachment" ? "Add attachment" : "Remove attachment"});
    action.focus();
    await act(async () => fireEvent.click(action));
    const recovery = screen.getByRole("button", {name: "Reload draft attachments"});
    expect(screen.getByRole("alert").textContent).toBe("Could not confirm the attachment change. Reload the draft attachments to continue.");
    expect(document.activeElement).toBe(recovery);
    expect(screen.getByLabelText("Message body").matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", {name: "Add attachment"})).toBeNull();
    expect(screen.queryByRole("button", {name: "Delete draft"})).toBeNull();
    failRead = false;
    await act(async () => fireEvent.click(recovery));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Message body")).toHaveProperty("value", original.body);
    expect(Boolean(screen.queryByText(/added\.bin/))).toBe(operation === "pickAttachment");
    expect(Boolean(screen.queryByText(/initial\.bin/))).toBe(operation === "pickAttachment");
    expect(invoke.mock.calls.map(([request]) => request)).toEqual([
      {kind: "accounts"}, {kind: "drafts", account: "one"},
      {kind: operation, account: "one", id: "d", revision: 4, ...(operation === "removeAttachment" && {attachment: "a"})},
      {kind: "drafts", account: "one"}, {kind: "drafts", account: "one"},
    ]);
  },
);

it("preserves a failed attachment write error when the local draft is unchanged", async () => {
  setLocale("en");
  const draft = { id: "d", revision: 4, subject: "Saved fixture", recipient: "", body: "Saved content" };
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [{ id: "one", provider: "gmail", address: "one@example.test" }];
    if (request.kind === "drafts") return [draft];
    if (request.kind === "pickAttachment") throw Error("mail_storage");
    throw Error("Unexpected local request");
  });
  render(<Mail invoke={invoke as Invoke}/>);
  const selected = await screen.findByRole("button", {name: draft.subject});
  await act(async () => fireEvent.click(selected));
  await act(async () => fireEvent.click(screen.getByRole("button", {name: "Add attachment"})));
  expect(screen.getByRole("alert").textContent).toBe("Could not access local mail data.");
  expect(screen.getByRole("button", {name: "Add attachment"}).matches(":disabled")).toBe(false);
  expect(invoke.mock.calls.map(([request]) => request)).toEqual([
    {kind: "accounts"}, {kind: "drafts", account: "one"},
    {kind: "pickAttachment", account: "one", id: "d", revision: 4}, {kind: "drafts", account: "one"},
  ]);
});

it("does not restore a draft from a late attachment reread after the mail source changes", async () => {
  setLocale("en");
  const original = { id: "same-id", revision: 4, subject: "Previous source", recipient: "", body: "Previous source text" };
  const replacement = { ...original, subject: "Current source", body: "Current source text" };
  const account = [{ id: "same-account", provider: "gmail", address: "owner@example.test" }];
  let finish: (rows: unknown) => void = () => {};
  let read = 0;
  const previous = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return account;
    if (request.kind === "pickAttachment") return { changed: true, revision: 5 };
    if (request.kind === "drafts") {
      if (++read === 1) return [original];
      if (read === 2) throw Error("mail_storage");
      return new Promise(resolve => { finish = resolve; });
    }
    throw Error("unexpected request");
  });
  const current = vi.fn(async (request: Record<string, unknown>) => request.kind === "accounts" ? account : [replacement]);
  const view = render(<Mail invoke={previous as Invoke}/>);
  const previousDraft = await screen.findByRole("button", { name: "Previous source" });
  await act(async () => fireEvent.click(previousDraft));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add attachment" })));
  fireEvent.click(await screen.findByRole("button", { name: "Reload draft attachments" }));
  await waitFor(() => expect(read).toBe(3));
  view.rerender(<Mail invoke={current as Invoke}/>);
  const currentDraft = await screen.findByRole("button", { name: "Current source" });
  await act(async () => fireEvent.click(currentDraft));
  await act(async () => finish([{ ...original, revision: 5, attachments: [{ id: "a", name: "old.bin", size: 3 }] }]));
  expect((screen.getByLabelText("Message body") as HTMLTextAreaElement).value).toBe("Current source text");
  expect(screen.queryByText(/old\.bin/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Reload draft attachments" })).toBeNull();
});

it.each(["accounts", "drafts"])("hides a stale draft when the replacement source fails to read %s", async failedRead => {
  setLocale("en");
  const account = [{ id: "same-account", provider: "gmail", address: "owner@example.test" }];
  const draft = { id: "same-draft", revision: 4, subject: "Previous scope draft", recipient: "", body: "Previous scope only" };
  let changed = false;
  const previous = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return account;
    if (request.kind === "pickAttachment") { changed = true; return { changed: true, revision: 5 }; }
    if (request.kind === "drafts" && !changed) return [draft];
    throw Error("mail_storage");
  });
  const replacement = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === failedRead) throw Error("mail_storage");
    if (request.kind === "accounts") return account;
    throw Error("unexpected request");
  });
  const view = render(<Mail invoke={previous as Invoke}/>);
  const old = await screen.findByRole("button", { name: draft.subject });
  await act(async () => fireEvent.click(old));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add attachment" })));
  await screen.findByRole("button", { name: "Reload draft attachments" });
  view.rerender(<Mail invoke={replacement as Invoke}/>);
  await screen.findByText(failedRead === "accounts" ? "Could not access local mail data." : "Could not load this account’s saved drafts.");
  expect(screen.queryByRole("combobox", { name: "Mail account" }) !== null).toBe(failedRead === "drafts");
  expect(screen.queryByRole("button", { name: "Reload drafts" }) !== null).toBe(failedRead === "drafts");
  expect(screen.queryByRole("button", { name: draft.subject })).toBeNull();
  expect(screen.queryByLabelText("Message body")).toBeNull();
  expect(screen.queryByRole("button", { name: "Add attachment" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete draft" })).toBeNull();
  expect(replacement.mock.calls.map(([request]) => request.kind))
    .toEqual(failedRead === "accounts" ? ["accounts"] : ["accounts", "drafts"]);
});

it.each(["unavailable", "malformed"])("keeps cached mail available while the selected account’s drafts are %s", async failure => {
  setLocale("en");
  let recovered = false;
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return ["a", "b"].map(id => ({ id, provider: "gmail", address: id + "@example.test" }));
    if (request.kind !== "drafts") throw Error("unexpected local write");
    if (request.account === "a" && !recovered) {
      if (failure === "malformed") return [{ id: "incomplete", revision: 1, subject: "Incomplete" }];
      throw Error("mail_storage");
    }
    return [{ id: "same-draft", revision: 1, recipient: "", subject: "Draft " + request.account, body: "Text " + request.account }];
  });
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedPage") return { items: [{ id: "42", subject: "Cached " + request.accountId }], nextCursor: null };
    if (request.kind === "cachedBody") return { id: "42", plainText: "Offline body " + request.accountId };
    throw Error("unexpected mail operation");
  });
  render(<Mail invoke={invoke as Invoke} gmailTransport={remote as Invoke} />);
  await screen.findByText("Could not load this account’s saved drafts.");
  fireEvent.click(await screen.findByRole("button", { name: /Cached a/ }));
  await screen.findByText("Offline body a");
  expect(screen.queryByLabelText("Message body")).toBeNull();
  expect(screen.getByRole("button", { name: "Reply to email" }).matches(":disabled")).toBe(true);
  const account = screen.getByRole("combobox", { name: "Mail account" });
  fireEvent.change(account, { target: { value: "b" } });
  await screen.findByRole("button", { name: "Draft b" });
  expect(screen.queryByText("Offline body a")).toBeNull();
  fireEvent.change(account, { target: { value: "a" } });
  await screen.findByText("Could not load this account’s saved drafts.");
  expect(screen.queryByRole("button", { name: "Draft b" })).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: /Cached a/ }));
  await screen.findByText("Offline body a");
  recovered = true;
  fireEvent.click(screen.getByRole("button", { name: "Reload drafts" }));
  await screen.findByRole("button", { name: "Draft a" });
  expect(screen.getByText("Offline body a")).toBeTruthy();
  expect(screen.queryByText("Could not load this account’s saved drafts.")).toBeNull();
  expect(invoke.mock.calls.filter(([request]) => request.kind === "drafts").map(([request]) => request.account)).toEqual(["a", "b", "a", "a"]);
});


function setupCachedReply() {
  setLocale("en");
  const accounts = [
    { id: "current", address: "current@example.test", provider: "gmail" },
    { id: "source", address: "source@example.test", provider: "alibaba" },
  ];
  const hits = [
    { account: "source", address: accounts[1].address, provider: "alibaba", folder: "Archive", epoch: 9, id: "42",
      subject: "Archived supplier message", sender: "supplier@example.test" },
    { account: "current", address: accounts[0].address, provider: "gmail", epoch: null, id: "42",
      subject: "Gmail message with the same ID", sender: "different@example.test" },
  ];
  const reply = { id: "reply", revision: 1, recipient: "reply@example.test", subject: "Re: Archived supplier message", body: "" };
  const original = { id: "existing", revision: 2, recipient: "keep@example.test", subject: "Original source draft", body: "keep" };
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "accounts": return accounts;
      case "drafts": return request.account === "source" ? [original] : [];
      case "search": return { items: hits, more: false };
      default: throw Error("Unexpected local operation");
    }
  });
  const transport = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "credentialStatus": return { configured: false, enabled: false };
      case "cachedPage": return null;
      case "cachedFolders": return [];
      case "cachedBody": throw Error("mail_cache_empty");
      case "replyDraft": return reply;
      default: throw Error("Unexpected Alibaba operation");
    }
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<Mail invoke={invoke as Invoke} transport={transport as Invoke}/>);
  return { invoke, transport, confirm, reply };
}

async function showCachedAlibabaMessage() {
  fireEvent.change(await screen.findByLabelText("Search scope"), { target: { value: "" } });
  fireEvent.change(screen.getByRole("searchbox", { name: "Search cached mail" }), { target: { value: "message" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /Archived supplier message/ }));
  const read = within(screen.getByRole("article", { name: "Cached message" }));
  await read.findByRole("button", { name: "Download message body" });
  return read;
}

it("creates an offline reply on the result's account and opens the saved draft", async () => {
  const { transport, confirm, reply } = setupCachedReply();
  const read = await showCachedAlibabaMessage();
  const edit = screen.getByLabelText<HTMLInputElement>("Mail subject");
  fireEvent.change(edit, { target: { value: "Keep unsaved changes" } });
  const create = read.getByRole("button", { name: "Reply to email" });
  await act(async () => { fireEvent.click(create); });
  expect(confirm).toHaveBeenCalledWith("Discard unsaved draft changes?");
  expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("current");
  expect(edit.value).toBe("Keep unsaved changes");
  expect(transport.mock.calls.filter(([r]) => r.kind === "replyDraft")).toHaveLength(0);

  const backend = transport.getMockImplementation();
  let finishMailbox: (status: { configured: boolean; enabled: boolean }) => void = () => {};
  transport.mockImplementation(request => request.kind === "credentialStatus"
    ? new Promise(resolve => { finishMailbox = resolve; }) : backend?.(request) ?? Promise.reject(Error("Missing fixture")));
  confirm.mockReturnValue(true);
  await act(async () => { fireEvent.click(create); fireEvent.click(create); });
  await waitFor(() => expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("source"));
  expect(screen.getByLabelText<HTMLInputElement>("Mail subject").value).toBe(reply.subject);
  expect(screen.getByLabelText<HTMLInputElement>("Recipient").value).toBe(reply.recipient);
  expect(screen.getByRole("button", { name: "Original source draft" })).toBeTruthy();
  const body = screen.getByLabelText<HTMLTextAreaElement>("Message body");
  expect(body.matches(":disabled")).toBe(false);
  await waitFor(() => expect(document.activeElement).toBe(body));
  await act(async () => finishMailbox({ configured: false, enabled: false }));
  expect(document.activeElement).toBe(body);
  expect(transport.mock.calls.filter(([r]) => r.kind === "replyDraft").map(([r]) => r)).toEqual([
    { kind: "replyDraft", accountId: "source", folder: "Archive", uidValidity: 9, uid: 42 },
  ]);
  expect(transport.mock.calls.some(([r]) => r.kind === "read" || r.kind === "send")).toBe(false);
  expect(screen.getByLabelText<HTMLInputElement>("Search cached mail").value).toBe("message");
  expect(screen.getByLabelText<HTMLSelectElement>("Search scope").value).toBe("");
  expect(screen.getByRole("button", { name: /Gmail message with the same ID/ })).toBeTruthy();
  expect(within(screen.getByRole("article", { name: "Cached message" })).getByText("Archived supplier message")).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Mail account"), { target: { value: "current" } });
  await waitFor(() => expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("current"));
  expect(screen.getByLabelText<HTMLInputElement>("Search cached mail").value).toBe("");
  expect(screen.getByLabelText<HTMLSelectElement>("Search scope").value).toBe("current");
  expect(screen.queryByRole("article", { name: "Cached message" })).toBeNull();
});

it("does not create a cross-account reply with an invalid destination draft list", async () => {
  const { invoke, transport, confirm, reply } = setupCachedReply();
  const read = await showCachedAlibabaMessage();
  const edit = screen.getByLabelText<HTMLInputElement>("Mail subject");
  fireEvent.change(edit, { target: { value: "Still editing" } });
  confirm.mockReturnValue(true);
  invoke.mockResolvedValueOnce([reply, reply]);
  await act(async () => fireEvent.click(read.getByRole("button", { name: "Reply to email" })));
  expect(invoke).toHaveBeenLastCalledWith({ kind: "drafts", account: "source" });
  expect(read.getByText("Could not access local mail data.")).toBeTruthy();
  expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("current");
  expect(edit.value).toBe("Still editing");
  expect(transport.mock.calls.some(([r]) => r.kind === "replyDraft")).toBe(false);
});

it("does not create a reply after the search source changes during confirmation", async () => {
  const { transport, confirm } = setupCachedReply();
  const read = await showCachedAlibabaMessage();
  const edit = screen.getByLabelText<HTMLInputElement>("Mail subject");
  fireEvent.change(edit, { target: { value: "Existing unsaved draft" } });
  let confirmLater: (choice: boolean) => void = () => {};
  confirm.mockReturnValue(new Promise<boolean>(resolve => { confirmLater = resolve; }) as unknown as boolean);
  fireEvent.click(read.getByRole("button", { name: "Reply to email" }));
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: /Gmail message with the same ID/ }));
  await act(async () => confirmLater(true));
  expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("current");
  expect(edit.value).toBe("Existing unsaved draft");
  expect(transport.mock.calls.some(([r]) => r.kind === "replyDraft")).toBe(false);
  const gmail = within(screen.getByRole("article", { name: "Cached message" }));
  expect(gmail.getByText("Gmail message with the same ID")).toBeTruthy();
  expect(gmail.queryByRole("button", { name: "Reply to email" })).toBeNull();
});

it.each([
  { body: undefined }, { account: "current" }, { accountId: "current" }, { accountId: "source", account: "current" },
])("rejects an invalid reply before switching to the search result’s account (%#)", async invalid => {
  const { transport, confirm, reply } = setupCachedReply();
  const read = await showCachedAlibabaMessage();
  const backend = transport.getMockImplementation();
  transport.mockImplementation(request => request.kind === "replyDraft"
    ? Promise.resolve({ ...reply, ...invalid } as unknown as typeof reply) : backend!(request));
  const subject = screen.getByLabelText<HTMLInputElement>("Mail subject");
  fireEvent.change(subject, { target: { value: "Local text to keep" } });
  confirm.mockReturnValue(true);
  await act(async () => { fireEvent.click(read.getByRole("button", { name: "Reply to email" })); });
  expect(read.getByRole("alert").textContent).toBe("Could not confirm the new draft. Save any current edits, then reload drafts in the original message’s account before trying again.");
  expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("current");
  expect(subject.value).toBe("Local text to keep");
  expect(transport.mock.calls.filter(([request]) => request.kind === "replyDraft")).toHaveLength(1);
});

it("reports a stale cached source next to the reply action and permits retry", async () => {
  const { transport, reply } = setupCachedReply();
  const read = await showCachedAlibabaMessage();
  const backend = transport.getMockImplementation();
  transport.mockImplementation(request => request.kind === "replyDraft"
    ? Promise.reject(Error("mail_cache_empty")) : backend?.(request) ?? Promise.reject(Error("Missing fixture")));
  fireEvent.click(read.getByRole("button", { name: "Reply to email" }));
  expect((await read.findByRole("alert")).textContent).toBe("This cached message is unavailable. Search again before replying.");
  expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("current");

  transport.mockImplementation(request => request.kind === "replyDraft"
    ? Promise.resolve({ ...reply, account: "source", accountId: "source" }) : backend?.(request) ?? Promise.reject(Error("Missing fixture")));
  fireEvent.click(read.getByRole("button", { name: "Reply to email" }));
  await waitFor(() => expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("source"));
  expect(transport.mock.calls.filter(([r]) => r.kind === "replyDraft")).toHaveLength(2);
});

function setupSavedGmailReply(legacy = false, beforeRefresh?: (attempt: number) => Promise<void>, peerCanRead = true) {
  setLocale("en");
  const accounts = [
    { id: "primary", address: "primary@example.test", provider: "gmail" },
    { id: "peer", address: "peer@example.test", provider: "gmail" },
  ];
  const hit = { account: "peer", address: accounts[1].address, provider: "gmail", id: "same", epoch: null,
    subject: "Peer customer mail", sender: "sender@example.test" };
  const reply = { id: "gmail-reply", revision: 1, recipient: "reply@example.test", subject: hit.subject, body: "", gmailReply: true };
  const body = { id: "same", from: hit.sender, subject: hit.subject, plainText: "Cached body",
    ...(beforeRefresh && { attachments: [{ id: 0, name: "existing.txt", size: 12 }] }) };
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return accounts;
    if (request.kind === "drafts") return [];
    if (request.kind === "search") return { items: [hit], more: false };
    throw Error("Unexpected local operation");
  });
  let refreshed = !legacy;
  let refreshAttempt = 0;
  const gmail = vi.fn(async (request: Record<string, unknown>): Promise<unknown> => {
    switch (request.kind) {
      case "status": return { connected: true, read: request.accountId !== "peer" || peerCanRead, send: false };
      case "cachedLabels": return [];
      case "cachedPage": return request.accountId === "peer" ? { items: [body], nextCursor: null } : null;
      case "cachedBody": return body;
      case "read":
        await beforeRefresh?.(++refreshAttempt);
        refreshed = true;
        return beforeRefresh ? { ...body, plainText: "Refreshed body", attachments: [{ id: 0, name: "updated.txt", size: 15 }] } : body;
      case "replyDraft":
        if (!refreshed) throw Error("gmail_reply_metadata_missing");
        if (request.accountId !== "peer" || request.id !== "same") throw Error("Wrong source");
        return reply;
      default: throw Error("Unexpected Gmail operation");
    }
  });
  render(<Mail invoke={local as Invoke} gmailTransport={gmail as Invoke}/>);
  return { local, gmail, reply };
}

it("keeps Alibaba attachment downloads offline after IMAP rejects the saved client password", async () => {
  setLocale("en");
  const accounts = ["expired", "peer"].map(id => ({ id, address: `${id}@example.test`, provider: "alibaba" }));
  const summaries = Object.fromEntries(accounts.map(({ id }) => [id, {
    uid: 42, subject: `${id} archived invoice`, sender: "sender@example.test", replyTo: "reply@example.test",
  }]));
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return accounts;
    if (request.kind === "drafts") return [];
    if (request.kind === "search") return { more: false, items: accounts.map(({ id, address }) => ({
      account: id, address, id: "42", provider: "alibaba", folder: "Archive", epoch: 7,
      subject: summaries[id].subject, sender: summaries[id].sender,
    })) };
    throw Error("Unexpected local operation");
  });
  let updated = false;
  let readAllowed = true;
  let lateDownload: Promise<never> | undefined;
  const alibaba = vi.fn(async (request: Record<string, unknown>) => {
    const id = String(request.accountId);
    switch (request.kind) {
      case "credentialStatus": return { configured: true, enabled: true };
      case "cachedFolders": return [{ id: "Archive", name: "Archive" }];
      case "cachedPage": return { messages: request.folder === "Archive" ? [summaries[id]] : [], uidValidity: 7, next: null };
      case "cachedBody": return { summary: summaries[id], text: `${id} saved body`, attachments: [{ id: 0, name: "receipt.txt", size: 12 }] };
      case "downloadAttachment":
        if (id === "expired" && (!updated || !readAllowed)) throw Error("mail_client_password_or_admin_policy");
        if (lateDownload) await lateDownload;
        return { saved: true };
      case "setPassword":
        if (id !== "expired") throw Error("Wrong password owner");
        updated = true;
        return { configured: true };
      case "sync":
        if (!readAllowed) throw Error("mail_client_password_or_admin_policy");
        return { messages: [summaries[id]], uidValidity: 7, next: null };
      default: throw Error("Unexpected Alibaba operation");
    }
  });
  render(<Mail invoke={local as Invoke} transport={alibaba as Invoke} />);
  async function openArchive(id: string) {
    const inbox = within(await screen.findByRole("region", { name: "Alibaba Mail inbox" }));
    await inbox.findByRole("option", { name: "Archive" });
    await act(async () => fireEvent.change(inbox.getByLabelText("IMAP folder"), { target: { value: "Archive" } }));
    await act(async () => fireEvent.click(await inbox.findByRole("button", { name: new RegExp(summaries[id].subject) })));
    const result = within(await inbox.findByRole("article", { name: "Selected message" }));
    await result.findByText(`${id} saved body`);
    return result;
  }
  const downloadButton = (reader: ReturnType<typeof within>) => reader.getByRole("button", { name: "Download attachment receipt.txt" });
  const downloads = () => alibaba.mock.calls.map(([request]) => request).filter(request => request.kind === "downloadAttachment");
  const first = await openArchive("expired");
  const attachment = downloadButton(first);
  expect(attachment.getAttribute("aria-disabled")).toBeNull();
  await act(async () => fireEvent.click(attachment));
  expect(attachment.getAttribute("aria-disabled")).toBe("true");
  expect(first.getByText("expired saved body")).toBeTruthy();
  await act(async () => fireEvent.click(attachment));
  expect(downloads()).toHaveLength(1);

  const account = screen.getByLabelText("Mail account");
  await act(async () => fireEvent.change(account, { target: { value: "peer" } }));
  const peer = await openArchive("peer");
  expect(downloadButton(peer).getAttribute("aria-disabled")).toBeNull();
  await act(async () => fireEvent.click(downloadButton(peer)));
  expect(await peer.findByText("Attachment saved.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "invoice" } });
  const search = within(screen.getByRole("group", { name: "Search cached inboxes" }));
  await act(async () => fireEvent.click(search.getByRole("button", { name: "Search" })));
  fireEvent.click(await search.findByRole("button", { name: /expired archived invoice/ }));
  const cached = within(await search.findByRole("article", { name: "Cached message" }));
  expect((await cached.findByRole("button", { name: "Download attachment receipt.txt" })).getAttribute("aria-disabled")).toBe("true");

  await act(async () => fireEvent.change(account, { target: { value: "expired" } }));
  const reopened = await openArchive("expired");
  expect(downloadButton(reopened).getAttribute("aria-disabled")).toBe("true");
  fireEvent.change(screen.getByLabelText("Client password"), { target: { value: "synthetic-value" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save client password" })));
  expect(downloadButton(reopened).getAttribute("aria-disabled")).toBeNull();
  expect(downloads()).toHaveLength(2);
  await act(async () => fireEvent.click(downloadButton(reopened)));
  expect(await reopened.findByText("Attachment saved.")).toBeTruthy();
  expect(downloads()).toEqual(["expired", "peer", "expired"].map(accountId => ({
    kind: "downloadAttachment", accountId, folder: "Archive", uidValidity: 7, uid: 42, part: 0,
  })));

  let rejectStale!: (reason: Error) => void;
  lateDownload = new Promise<never>((_resolve, reject) => { rejectStale = reject; });
  fireEvent.click(downloadButton(reopened));
  fireEvent.change(screen.getByLabelText("Client password"), { target: { value: "synthetic-replacement" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save client password" })));
  await act(async () => rejectStale(Error("mail_client_password_or_admin_policy")));
  expect(downloadButton(reopened).getAttribute("aria-disabled")).toBeNull();
  expect(screen.queryByText("Sign-in was refused. Check the client password and your administrator’s IMAP permissions.")).toBeNull();
  lateDownload = undefined;
  readAllowed = false;
  await act(async () => fireEvent.click(downloadButton(reopened)));
  expect(downloadButton(reopened).getAttribute("aria-disabled")).toBe("true");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh from server" })));
  expect(downloadButton(reopened).getAttribute("aria-disabled")).toBe("true");
  readAllowed = true;
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh from server" })));
  expect(downloadButton(reopened).getAttribute("aria-disabled")).toBeNull();
  expect(reopened.getByText("expired saved body")).toBeTruthy();
  expect(alibaba.mock.calls.filter(([request]) => request.kind === "sync")).toHaveLength(2);
  expect(alibaba.mock.calls.some(([request]) => ["read", "send", "forgetPassword"].includes(String(request.kind)))).toBe(false);
});

async function showGmailMail(source: "inbox" | "search") {
  const account = await screen.findByLabelText<HTMLSelectElement>("Mail account");
  if (source === "inbox") {
    fireEvent.change(account, { target: { value: "peer" } });
    fireEvent.click(await screen.findByRole("button", { name: /Peer customer mail/ }));
  } else {
    fireEvent.change(await screen.findByLabelText("Search scope"), { target: { value: "" } });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search cached mail" }), { target: { value: "customer" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const search = within(screen.getByRole("group", { name: "Search cached inboxes" }));
    fireEvent.click(await search.findByRole("button", { name: /Peer customer mail/ }));
  }
  return within(screen.getByRole("article", { name: source === "inbox" ? "Selected message" : "Cached message" }));
}

it("identifies a failed local draft read before a Gmail reply and allows retry", async () => {
  const { local, gmail } = setupSavedGmailReply();
  const read = await showGmailMail("search");
  const create = await read.findByRole("button", { name: "Reply to email" });
  local.mockRejectedValueOnce(Error("mail_storage"));
  await act(async () => fireEvent.click(create));
  expect(local).toHaveBeenLastCalledWith({ kind: "drafts", account: "peer" });
  expect(read.getByRole("alert").textContent).toBe("Could not access local mail data.");
  expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("primary");
  expect(gmail.mock.calls.some(([r]) => r.kind === "replyDraft")).toBe(false);
  await act(async () => fireEvent.click(create));
  expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("peer");
  expect(gmail.mock.calls.filter(([r]) => r.kind === "replyDraft")).toHaveLength(1);
});

it("keeps an expired Gmail inbox attachment offline until its own account reconnects", async () => {
  const { gmail } = setupSavedGmailReply(false, async () => {});
  const backend = gmail.getMockImplementation();
  if (!backend) throw Error("Missing Gmail fixture");
  let reconnected = false;
  gmail.mockImplementation(async request => {
    if (request.kind === "prepareConnect") return { attemptId: "test-sign-in" };
    if (request.kind === "connect") {
      reconnected = true;
      return { connected: true, read: true, send: false };
    }
    if (request.kind === "downloadAttachment") {
      if (!reconnected) throw Error("gmail_reauthorize");
      return { saved: true };
    }
    return backend(request);
  });
  const downloads = () => gmail.mock.calls.filter(([request]) => request.kind === "downloadAttachment");
  const reading = await showGmailMail("inbox");
  const attachment = await reading.findByRole("button", { name: "Download attachment existing.txt" });
  await waitFor(() => expect(attachment.getAttribute("aria-disabled")).toBeNull());
  await act(async () => fireEvent.click(attachment));
  expect(attachment.getAttribute("aria-disabled")).toBe("true");
  expect(reading.getByText("Cached body")).toBeTruthy();
  await act(async () => fireEvent.click(attachment));
  expect(downloads()).toHaveLength(1);

  const account = screen.getByLabelText<HTMLSelectElement>("Mail account");
  await act(async () => fireEvent.change(account, { target: { value: "primary" } }));
  expect(await screen.findByRole("button", { name: "Reconnect Gmail" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Sign in to read Gmail" })).toBeNull();
  const searchReading = await showGmailMail("search");
  const searchAttachment = await searchReading.findByRole("button", { name: "Download attachment existing.txt" });
  expect(searchAttachment.getAttribute("aria-disabled")).toBe("true");
  await act(async () => fireEvent.click(searchAttachment));
  expect(downloads()).toHaveLength(1);

  await act(async () => fireEvent.change(account, { target: { value: "peer" } }));
  const inbox = within(screen.getByRole("region", { name: "Gmail inbox" }));
  const result = await inbox.findByRole("button", { name: /Peer customer mail/ });
  await act(async () => fireEvent.click(result));
  const reopened = within(await inbox.findByRole("article", { name: "Selected message" }));
  const reopenAttachment = await reopened.findByRole("button", { name: "Download attachment existing.txt" });
  expect(reopenAttachment.getAttribute("aria-disabled")).toBe("true");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sign in to read Gmail" })));
  expect(reopenAttachment.getAttribute("aria-disabled")).toBeNull();
  expect(downloads()).toHaveLength(1);
  await act(async () => fireEvent.click(reopenAttachment));
  expect(await reopened.findByText("Attachment saved.")).toBeTruthy();
  expect(downloads()).toEqual(Array.from({ length: 2 }, () => [{ kind: "downloadAttachment", accountId: "peer", id: "same", part: 0 }]));
});

it("ignores an expired attachment response from before the Gmail account reconnected", async () => {
  const { gmail } = setupSavedGmailReply(false, async () => {});
  const backend = gmail.getMockImplementation();
  if (!backend) throw Error("Missing Gmail fixture");
  let rejectDownload!: (reason: Error) => void;
  gmail.mockImplementation(async request => {
    if (request.kind === "downloadAttachment") {
      return new Promise((_resolve, reject) => { rejectDownload = reject; });
    }
    if (request.kind === "prepareConnect") return { attemptId: "test-sign-in" };
    if (request.kind === "connect") return { connected: true, read: true, send: false };
    return backend(request);
  });
  const reading = await showGmailMail("inbox");
  const attachment = await reading.findByRole("button", { name: "Download attachment existing.txt" });
  await waitFor(() => expect(attachment.getAttribute("aria-disabled")).toBeNull());
  fireEvent.click(attachment);
  expect(rejectDownload).toBeTypeOf("function");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Reconnect Gmail" })));
  await act(async () => rejectDownload(Error("gmail_reauthorize")));
  expect(screen.queryByRole("button", { name: "Sign in to read Gmail" })).toBeNull();
  expect(attachment.getAttribute("aria-disabled")).toBeNull();
  expect(reading.queryByText("Connect this mail account to download attachments.")).toBeNull();
});

it.each(["inbox", "search"] as const)("opens a Gmail reply from the %s without separate read or send calls", async source => {
  const { gmail, reply } = setupSavedGmailReply();
  const reading = await showGmailMail(source);
  const create = await reading.findByRole("button", { name: "Reply to email" });
  await waitFor(() => expect(create.matches(":disabled")).toBe(false));
  fireEvent.click(create);
  await waitFor(() => expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("peer"));
  expect(await screen.findByText("Changing the recipient or subject sends this as a new message.")).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>("Recipient").value).toBe(reply.recipient);
  expect(screen.getByLabelText<HTMLInputElement>("Mail subject").value).toBe(reply.subject);
  await waitFor(() => expect(screen.getByLabelText("Message body")).toBe(document.activeElement));
  const actions = gmail.mock.calls.map(([request]) => request).filter(request => ["read", "send", "replyDraft"].includes(String(request.kind)));
  expect(actions).toEqual([{ kind: "replyDraft", accountId: "peer", id: "same" }]);
  if (source === "search") {
    expect(screen.getByLabelText<HTMLInputElement>("Search cached mail").value).toBe("customer");
    expect(screen.getByLabelText<HTMLSelectElement>("Search scope").value).toBe("");
    expect(within(screen.getByRole("article", { name: "Cached message" })).getByText("Cached body")).toBeTruthy();
  }
});

it.each(["inbox", "search"] as const)("refreshes a legacy Gmail message from the %s only after an explicit click", async source => {
  const { gmail, reply } = setupSavedGmailReply(true);
  const reading = await showGmailMail(source);
  const create = await reading.findByRole("button", { name: "Reply to email" });
  await waitFor(() => expect(create.matches(":disabled")).toBe(false));
  fireEvent.click(create);
  const refresh = await reading.findByRole("button", { name: "Refresh message to reply" });
  expect(gmail.mock.calls.some(([request]) => request.kind === "read")).toBe(false);
  await waitFor(() => expect(refresh.getAttribute("aria-disabled")).toBeNull());
  fireEvent.click(refresh);
  await waitFor(() => expect(gmail.mock.calls.filter(([request]) => request.kind === "read").map(([request]) => request))
    .toEqual([{ kind: "read", accountId: "peer", id: "same" }]));
  await waitFor(() => expect(reading.getByRole("button", { name: "Reply to email" }).matches(":disabled")).toBe(false));
  fireEvent.click(reading.getByRole("button", { name: "Reply to email" }));
  await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Recipient").value).toBe(reply.recipient));
  expect(gmail.mock.calls.some(([request]) => request.kind === "send")).toBe(false);
});

it("keeps the cached Gmail search body when a legacy reply refresh needs read access", async () => {
  const { gmail } = setupSavedGmailReply(true, undefined, false);
  const account = await screen.findByLabelText<HTMLSelectElement>("Mail account");
  await act(async () => fireEvent.change(account, { target: { value: "peer" } }));
  expect(account.value).toBe("peer");
  const reading = await showGmailMail("search");
  await reading.findByText("Cached body");
  fireEvent.click(reading.getByRole("button", { name: "Reply to email" }));
  const refresh = await reading.findByRole("button", { name: "Refresh message to reply" });
  expect(refresh.getAttribute("aria-disabled")).toBe("true");
  expect(reading.getByText("Connect this mail account to download the message body.")).toBeTruthy();
  await act(async () => fireEvent.click(refresh));
  expect(reading.getByText("Cached body")).toBeTruthy();
  expect(gmail.mock.calls.some(([request]) => request.kind === "read" || request.kind === "send")).toBe(false);
});

it.each(["inbox", "search"] as const)("keeps the cached Gmail %s body and reply refresh after a failed explicit refresh", async source => {
  let rejectRefresh!: (error: Error) => void;
  const first = new Promise<void>((_resolve, reject) => { rejectRefresh = reject; });
  const { gmail, reply } = setupSavedGmailReply(true, async attempt => { if (attempt === 1) await first; });
  const reading = await showGmailMail(source);
  await reading.findByText("Cached body");
  fireEvent.click(reading.getByRole("button", { name: "Reply to email" }));
  const refresh = await reading.findByRole("button", { name: "Refresh message to reply" });
  expect(gmail.mock.calls.some(([request]) => request.kind === "read")).toBe(false);

  fireEvent.click(refresh);
  expect(reading.queryByText("Cached body")).toBeTruthy();
  expect(reading.getByRole("button", { name: "Download attachment existing.txt" })).toBeTruthy();
  expect(refresh.matches(":disabled")).toBe(true);
  await act(async () => rejectRefresh(Error("gmail_network")));
  await screen.findByText("Could not connect to the mail server. Your local data is unchanged.");
  expect(reading.queryByText("Cached body")).toBeTruthy();
  expect(reading.getByRole("button", { name: "Download attachment existing.txt" })).toBeTruthy();
  expect(refresh.matches(":disabled")).toBe(false);
  expect(reading.queryByRole("button", { name: "Download message body" })).toBeNull();

  fireEvent.click(refresh);
  await reading.findByText("Refreshed body");
  expect(reading.queryByRole("button", { name: "Download attachment existing.txt" })).toBeNull();
  expect(reading.getByRole("button", { name: "Download attachment updated.txt" })).toBeTruthy();
  expect(reading.queryByRole("button", { name: "Refresh message to reply" })).toBeNull();
  const readRequests = gmail.mock.calls.map(([r]) => r).filter(r => r.kind === "read");
  expect(readRequests).toEqual(Array.from({ length: 2 }, () => ({ kind: "read", accountId: "peer", id: "same" })));
  fireEvent.click(reading.getByRole("button", { name: "Reply to email" }));
  await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Recipient").value).toBe(reply.recipient));
  expect(gmail.mock.calls.some(([request]) => request.kind === "send")).toBe(false);
});


it.each(["gmail_reauthorize", "gmail_permission_denied"])(
  "applies %s to the affected Gmail attachments after switching accounts",
  async error => {
    setLocale("en");
    const losesReading = error === "gmail_reauthorize";
    const accounts = ["owner", "peer"].map(id => ({ id, provider: "gmail", address: `${id}@example.test` }));
    const items = accounts.map(account => ({
      account: account.id, address: account.address, provider: "gmail", id: "42",
      subject: `${account.id} cached hit`, sender: "sender@example.test",
    }));
    const draft = { id: "saved", revision: 1, recipient: "recipient@example.test", subject: "Owner draft", body: "Unsent synthetic content" };
    const alibaba = vi.fn(async () => { throw Error("Unexpected Alibaba request"); });
    const local = vi.fn(async (request: Parameters<Invoke>[0]) => {
      if (request.kind === "accounts") return accounts;
      if (request.kind === "drafts") return request.account === "owner" ? [draft] : [];
      if (request.kind === "search") return { items, more: false };
      throw Error("Unexpected local request");
    });
    const gmail = vi.fn(async (request: Parameters<Invoke>[0]) => {
      switch (request.kind) {
        case "status": return { connected: true, read: true, send: true };
        case "cachedLabels": return [];
        case "cachedPage": return { items: [], nextCursor: null };
        case "cachedBody": return {
          plainText: `Cached ${request.accountId} body`, attachments: [{ id: 0, name: "receipt.txt", size: 8 }],
        };
        case "delivery": return { status: null };
        case "send": throw Error(error);
        case "prepareConnect": return { attemptId: "test-sign-in" };
        case "connect": return { connected: true, read: true, send: false };
        case "downloadAttachment": return { saved: true };
        default: throw Error("Unexpected Gmail request");
      }
    });
    render(<Mail invoke={local as Invoke} gmailTransport={gmail as Invoke} transport={alibaba as Invoke}/>);

    async function searchAllAccounts() {
      await act(async () => {
        fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
        fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "hit" } });
      });
      fireEvent.click(screen.getByRole("button", { name: "Search" }));
    }

    async function openResult(id: string) {
      fireEvent.click(await screen.findByRole("button", { name: new RegExp(`${id} cached hit`) }));
      const reading = within(await screen.findByRole("article", { name: "Cached message" }));
      await reading.findByText(`Cached ${id} body`);
      return reading.getByRole("button", { name: "Download attachment receipt.txt" });
    }

    fireEvent.click(await screen.findByRole("button", { name: draft.subject }));
    const review = await screen.findByRole("button", { name: "Review before sending" });
    await waitFor(() => expect(review.matches(":disabled")).toBe(false));
    await searchAllAccounts();
    const ownedDownload = await openResult("owner");
    expect(ownedDownload.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(review);
    fireEvent.click(screen.getByRole("button", { name: "Confirm and send email" }));
    await screen.findByRole("button", { name: losesReading ? "Sign in to read Gmail" : "Authorize sending with Gmail" });
    expect(ownedDownload.getAttribute("aria-disabled")).toBe(losesReading ? "true" : null);
    expect(screen.getByLabelText("Mail subject")).toHaveProperty("value", draft.subject);

    fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: "peer" } });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Mail account" })).toHaveProperty("value", "peer"));
    await searchAllAccounts();
    const inactiveDownload = await openResult("owner");
    expect(inactiveDownload.getAttribute("aria-disabled")).toBe(losesReading ? "true" : null);
    await act(async () => fireEvent.click(inactiveDownload));
    const downloads = () => gmail.mock.calls.map(([request]) => request).filter(request => request.kind === "downloadAttachment");
    const attachmentRequest = (id: string) => ({ kind: "downloadAttachment", accountId: id, id: "42", part: 0 });
    expect(downloads()).toEqual(losesReading ? [] : [attachmentRequest("owner")]);
    const peerDownload = await openResult("peer");
    expect(peerDownload.getAttribute("aria-disabled")).toBeNull();
    await act(async () => fireEvent.click(peerDownload));
    expect(downloads()).toContainEqual(attachmentRequest("peer"));

    if (losesReading) {
      fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: "owner" } });
      const reconnect = await screen.findByRole("button", { name: "Sign in to read Gmail" });
      await waitFor(() => expect(reconnect.matches(":disabled")).toBe(false));
      await searchAllAccounts();
      const disconnected = await openResult("owner");
      expect(disconnected.getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(reconnect);
      await waitFor(() => expect(disconnected.getAttribute("aria-disabled")).toBeNull());
      await act(async () => fireEvent.click(disconnected));
      expect(downloads()).toEqual([attachmentRequest("peer"), attachmentRequest("owner")]);
    }
    expect(gmail.mock.calls.filter(([request]) => request.kind === "send")).toHaveLength(1);
    expect(alibaba).not.toHaveBeenCalled();
  },
);

it("drops a pending reply refresh when the Gmail search scope changes", async () => {
  let finish!: () => void;
  const deferred = new Promise<void>(resolve => { finish = resolve; });
  const { gmail } = setupSavedGmailReply(true, () => deferred);
  const reading = await showGmailMail("search");
  await reading.findByText("Cached body");
  fireEvent.click(reading.getByRole("button", { name: "Reply to email" }));
  fireEvent.click(await reading.findByRole("button", { name: "Refresh message to reply" }));
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "primary" } });
  await act(async () => finish());
  expect(screen.queryByRole("article", { name: "Cached message" })).toBeNull();
  expect(screen.queryByText("Refreshed body")).toBeNull();
  expect(screen.getByLabelText<HTMLSelectElement>("Search scope").value).toBe("primary");
  expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("primary");
  expect(gmail.mock.calls.map(([r]) => r).filter(r => r.kind === "read")).toEqual([
    { kind: "read", accountId: "peer", id: "same" },
  ]);
});

it.each(["gmail", "alibaba"] as const)(
  "checks %s read access for a previously unobserved cached result and preserves known grants",
  async provider => {
    setLocale("en");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const isGmail = provider === "gmail";
    const accounts = [
      { id: "local", address: "owner@example.test", provider },
      { id: "peer", address: "peer@example.test", provider: isGmail ? "alibaba" : "gmail" },
      { id: "unknown", address: "unknown@example.test", provider },
    ];
    const items = accounts.map((account, index) => ({
      account: account.id, address: account.address, provider: account.provider,
      id: "42", epoch: account.provider === "alibaba" ? 7 : null,
      folder: account.provider === "alibaba" ? "INBOX" : null,
      subject: ["Owned search hit", "Peer search hit", "Unobserved search hit"][index], sender: "sender@example.test",
    }));
    const attachment = { id: 0, name: "receipt.txt", size: 8 };
    let connected = true;
    let unknownStatusAvailable = false;
    const invoke = vi.fn(async (request: Parameters<Invoke>[0]) => {
      if (request.accountId === "unknown" && !unknownStatusAvailable &&
          (request.kind === "status" || request.kind === "credentialStatus")) {
        throw Error("fixture_status_unavailable");
      }
      const readable = request.accountId !== "local" || connected;
      const gmailAccount = accounts.find(account => account.id === request.accountId)?.provider === "gmail";
      switch (request.kind) {
        case "accounts": return accounts;
        case "drafts": return isGmail ? [{ id: "saved", revision: 1, recipient: "recipient@example.test", subject: "Local saved draft", body: "" }] : [];
        case "search": return { items, more: false };
        case "status": return { connected: readable, read: readable, send: readable };
        case "credentialStatus": return { enabled: true, configured: readable };
        case "cachedPage": return gmailAccount ? { items: [], nextCursor: null } : { uidValidity: 7, messages: [], next: null };
        case "cachedLabels":
        case "cachedFolders": return [];
        case "cachedBody": return { plainText: "Cached Gmail text", text: "Cached Alibaba text", attachments: [attachment] };
        case "delivery": return { status: null };
        case "send": throw Error("gmail_permission_denied");
        case "disconnect": connected = false; return { connected: false, revoked: true };
        case "forgetPassword": connected = false; return { configured: false };
        case "prepareConnect": return { attemptId: "test-sign-in" };
        case "connect": connected = true; return { connected: true, read: true, send: false };
        case "setPassword": connected = true; return { configured: true };
        case "downloadAttachment": return { saved: true };
        default: throw Error("Unexpected invocation");
      }
    });
    const gateway = invoke as Invoke;
    render(<Mail invoke={gateway} gmailTransport={gateway} transport={gateway}/>);
    const disconnect = await screen.findByRole("button", { name: isGmail ? "Disconnect Gmail" : "Remove client password" });
    function searchAllAccounts() {
      fireEvent.change(screen.getByRole("combobox", { name: "Search scope" }), { target: { value: "" } });
      fireEvent.change(screen.getByRole("searchbox", { name: "Search cached mail" }), { target: { value: "hit" } });
      fireEvent.click(screen.getByRole("button", { name: "Search" }));
    }
    searchAllAccounts();
    fireEvent.click(await screen.findByRole("button", { name: /Owned search hit/ }));
    const reading = within(screen.getByRole("article", { name: "Cached message" }));
    const download = await reading.findByRole("button", { name: "Download attachment receipt.txt" });
    expect(download.getAttribute("aria-disabled")).toBeNull();
    if (isGmail) {
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Local saved draft" })));
      const review = await screen.findByRole("button", { name: "Review before sending" });
      await waitFor(() => expect((review as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(review);
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Confirm and send email" })));
      await screen.findByRole("button", { name: "Authorize sending with Gmail" });
      expect(download.getAttribute("aria-disabled")).toBeNull();
    }
    await act(async () => fireEvent.click(disconnect));
    expect(invoke).toHaveBeenCalledWith({ kind: isGmail ? "disconnect" : "forgetPassword", accountId: "local", clearCache: false });
    expect(download.getAttribute("aria-disabled")).toBe("true");
    expect(reading.getByText(isGmail ? "Cached Gmail text" : "Cached Alibaba text")).toBeTruthy();
    await act(async () => fireEvent.click(download));
    expect(invoke.mock.calls.filter(([request]) => request.kind === "downloadAttachment")).toHaveLength(0);

    const selectedAccount = screen.getByRole<HTMLSelectElement>("combobox", { name: "Mail account" });
    await act(async () => fireEvent.change(selectedAccount, { target: { value: "peer" } }));
    expect(selectedAccount.value).toBe("peer");
    searchAllAccounts();
    fireEvent.click(await screen.findByRole("button", { name: /Owned search hit/ }));
    const stillDisconnected = within(screen.getByRole("article", { name: "Cached message" }));
    const blocked = await stillDisconnected.findByRole("button", { name: "Download attachment receipt.txt" });
    expect(blocked.getAttribute("aria-disabled")).toBe("true");
    await act(async () => fireEvent.click(blocked));
    expect(invoke.mock.calls.filter(([request]) => request.kind === "downloadAttachment")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /Peer search hit/ }));
    const peerDownload = await stillDisconnected.findByRole("button", { name: "Download attachment receipt.txt" });
    expect(peerDownload.getAttribute("aria-disabled")).toBeNull();
    await act(async () => fireEvent.click(peerDownload));
    const expected = isGmail ? { folder: "INBOX", uid: 42, uidValidity: 7 } : { id: "42" };
    expect(invoke).toHaveBeenCalledWith({ kind: "downloadAttachment", accountId: "peer", part: 0, ...expected });

    fireEvent.click(screen.getByRole("button", { name: /Unobserved search hit/ }));
    const unobserved = await stillDisconnected.findByRole("button", { name: "Download attachment receipt.txt" });
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith({ kind: isGmail ? "status" : "credentialStatus", accountId: "unknown" }),
    );
    expect(unobserved.getAttribute("aria-disabled")).toBe("true");
    await act(async () => fireEvent.click(unobserved));
    const original = isGmail ? { id: "42" } : { folder: "INBOX", uid: 42, uidValidity: 7 };
    expect(invoke).not.toHaveBeenCalledWith({ kind: "downloadAttachment", accountId: "unknown", part: 0, ...original });

    await act(async () => fireEvent.change(selectedAccount, { target: { value: "unknown" } }));
    expect(selectedAccount.value).toBe("unknown");
    expect(invoke).toHaveBeenCalledWith({ kind: isGmail ? "status" : "credentialStatus", accountId: "unknown" });

    await act(async () => fireEvent.change(selectedAccount, { target: { value: "local" } }));
    expect(selectedAccount.value).toBe("local");
    if (isGmail) {
      await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Sign in to read Gmail" })));
    } else {
      fireEvent.change(screen.getByLabelText("Client password"), { target: { value: "fixture-only" } });
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save client password" })));
    }
    searchAllAccounts();
    fireEvent.click(await screen.findByRole("button", { name: /Unobserved search hit/ }));
    const unknownAfterFailedStatus = await within(screen.getByRole("article", { name: "Cached message" }))
      .findByRole("button", { name: "Download attachment receipt.txt" });
    expect(unknownAfterFailedStatus.getAttribute("aria-disabled")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: /Peer search hit/ }));
    await screen.findByRole("heading", { name: "Peer search hit" });
    unknownStatusAvailable = true;
    fireEvent.click(screen.getByRole("button", { name: /Unobserved search hit/ }));
    await screen.findByRole("heading", { name: "Unobserved search hit" });
    const verifiedDownload = await within(screen.getByRole("article", { name: "Cached message" }))
      .findByRole("button", { name: "Download attachment receipt.txt" });
    await waitFor(() => expect(verifiedDownload.getAttribute("aria-disabled")).toBeNull());
    await act(async () => fireEvent.click(verifiedDownload));
    expect(invoke).toHaveBeenCalledWith({ kind: "downloadAttachment", accountId: "unknown", part: 0, ...original });

    fireEvent.click(screen.getByRole("button", { name: /Owned search hit/ }));
    const reconnected = await within(screen.getByRole("article", { name: "Cached message" })).findByRole("button", { name: "Download attachment receipt.txt" });
    expect(reconnected.getAttribute("aria-disabled")).toBeNull();
    await act(async () => fireEvent.click(reconnected));
    expect(invoke).toHaveBeenCalledWith({ kind: "downloadAttachment", accountId: "local", part: 0, ...original });
  },
);

it.each(["gmail", "alibaba"] as const)(
  "blocks downloading an uncached %s search result for a disconnected account",
  async provider => {
    setLocale("en");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const isGmail = provider === "gmail";
    const accounts = [
      { id: "owner", address: "owner@example.test", provider },
      { id: "peer", address: "peer@example.test", provider: isGmail ? "alibaba" : "gmail" },
    ];
    const items = accounts.map(account => ({
      account: account.id, address: account.address, provider: account.provider,
      id: "42", epoch: account.provider === "alibaba" ? 7 : null,
      folder: account.provider === "alibaba" ? "Archive" : null,
      subject: account.id + " fixture", sender: "sender@example.test",
    }));
    let connected = true;
    const invoke = vi.fn(async (request: Parameters<Invoke>[0]) => {
      const readable = request.accountId !== "owner" || connected;
      const gmail = accounts.find(account => account.id === request.accountId)?.provider === "gmail";
      switch (request.kind) {
        case "accounts": return accounts;
        case "drafts": case "cachedLabels": case "cachedFolders": return [];
        case "search": return { items, more: false };
        case "status": return { connected: readable, read: readable, send: false };
        case "credentialStatus": return { enabled: true, configured: readable };
        case "cachedPage": return gmail ? { items: [], nextCursor: null } : { uidValidity: 7, messages: [], next: null };
        case "disconnect": connected = false; return { connected: false, revoked: true };
        case "forgetPassword": connected = false; return { configured: false };
        case "prepareConnect": return { attemptId: "test-sign-in" };
        case "connect": connected = true; return { connected: true, read: true, send: false };
        case "setPassword": connected = true; return { configured: true };
        case "cachedBody":
          if (!gmail) throw Error("mail_cache_empty");
          return null;
        case "read":
          if (!readable) throw Error(gmail ? "gmail_reauthorize" : "mail_password_missing");
          if (gmail) return { plainText: "Downloaded " + request.accountId };
          return { text: "Downloaded " + request.accountId };
        default: throw Error("Unexpected invocation");
      }
    });
    const gateway = invoke as Invoke;
    render(<Mail invoke={gateway} gmailTransport={gateway} transport={gateway} />);
    const disconnect = await screen.findByRole("button", { name: isGmail ? "Disconnect Gmail" : "Remove client password" });
    await act(async () => fireEvent.click(disconnect));
    expect(invoke).toHaveBeenCalledWith({
      kind: isGmail ? "disconnect" : "forgetPassword", accountId: "owner", clearCache: false,
    });

    const networkReads = () => invoke.mock.calls.map(([request]) => request).filter(request => request.kind === "read");
    function search() {
      fireEvent.change(screen.getByRole("combobox", { name: "Search scope" }), { target: { value: "" } });
      fireEvent.change(screen.getByRole("searchbox", { name: "Search cached mail" }), { target: { value: "fixture" } });
      fireEvent.click(screen.getByRole("button", { name: "Search" }));
    }
    async function openBody(account: string) {
      fireEvent.click(await screen.findByRole("button", { name: new RegExp(account + " fixture") }));
      return within(screen.getByRole("article", { name: "Cached message" })).findByRole("button", { name: "Download message body" });
    }
    async function checkBlocked() {
      const download = await openBody("owner");
      await act(async () => fireEvent.click(download));
      expect(networkReads()).toEqual([]);
      expect(download.getAttribute("aria-disabled")).toBe("true");
      expect(screen.getByText("Connect this mail account to download the message body.")).toBeTruthy();
    }

    search();
    await checkBlocked();
    const account = screen.getByRole<HTMLSelectElement>("combobox", { name: "Mail account" });
    await act(async () => fireEvent.change(account, { target: { value: "peer" } }));
    expect(account.value).toBe("peer");
    search();
    await checkBlocked();
    const peerDownload = await openBody("peer");
    await act(async () => fireEvent.click(peerDownload));
    await screen.findByText("Downloaded peer");
    expect(networkReads()).toEqual([{
      kind: "read", accountId: "peer", ...(isGmail ? { folder: "Archive", uid: 42, uidValidity: 7 } : { id: "42" }),
    }]);

    await act(async () => fireEvent.change(account, { target: { value: "owner" } }));
    if (isGmail) {
      await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Sign in to read Gmail" })));
    } else {
      fireEvent.change(screen.getByLabelText("Client password"), { target: { value: "fixture-only" } });
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save client password" })));
    }
    search();
    const reconnected = await openBody("owner");
    expect(reconnected.getAttribute("aria-disabled")).toBeNull();
    expect(networkReads()).toHaveLength(1);
    await act(async () => fireEvent.click(reconnected));
    await screen.findByText("Downloaded owner");
    expect(networkReads()[1]).toEqual({
      kind: "read", accountId: "owner", ...(isGmail ? { id: "42" } : { folder: "Archive", uid: 42, uidValidity: 7 }),
    });
  },
);

it.each(["gmail", "alibaba"].flatMap(provider => [true, false].map(confirmed => ({ provider, confirmed }))))(
  "isolates late $provider search read receipts across profiles (confirmed: $confirmed)", async ({ provider, confirmed }) => {
  setLocale("en");
  const gmail = provider === "gmail";
  const accounts = [{ id: "shared", provider, address: "owner@example.test" }];
  const hit = { account: "shared", address: accounts[0].address, provider, id: "42", uid: 42,
    folder: gmail ? null : "INBOX", epoch: gmail ? null : 7, subject: "Search result", sender: "Team", unread: true };
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const writes: string[] = [];
  const source = (title: string) => vi.fn(async (request: Parameters<Invoke>[0]) => {
    switch (request.kind) {
      case "accounts": return accounts;
      case "search": return { items: [hit], more: false };
      case "status": return { connected: true, read: true, modify: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedPage": {
        const items = [{ ...hit, subject: title }];
        return gmail ? { items, nextCursor: null } : { uidValidity: 7, messages: items, next: null };
      }
      case "cachedBody": return { plainText: "Cached body", text: "Cached body" };
      case "setRead":
      case "modifyMessages":
        writes.push(title);
        await pending;
        if (!confirmed) throw Error("mail_management_failed");
        return { completed: [gmail ? "42" : 42], incomplete: [], unknown: [] };
      default: return [];
    }
  });
  const mail = (invoke: Invoke) => <Mail invoke={invoke} gmailTransport={invoke} transport={invoke} />;
  const app = render(mail(source("Previous") as Invoke));
  const search = async () => {
    fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "Team" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    return screen.findByRole("button", { name: /Search result.*Unread/ });
  };
  await screen.findByRole("button", { name: /Previous.*Unread/ });
  fireEvent.click(await search());
  fireEvent.click(await screen.findByRole("button", { name: "Mark as read" }));
  await waitFor(() => expect(writes).toEqual(["Previous"]));
  const next = source("Replacement");
  app.rerender(mail(next as Invoke));
  await screen.findByRole("button", { name: /Replacement.*Unread/ });
  await search();
  await act(async () => finish());
  expect(screen.getByRole("button", { name: /Replacement.*Unread/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Search result.*Unread/ })).toBeTruthy();
  expect(next.mock.calls.filter(([r]) => r.kind === "search")).toHaveLength(1);
  expect(writes).toEqual(["Previous"]);
});

it.each(["gmail", "alibaba"].flatMap(provider => [true, false].map(early => ({ provider, early }))))(
  "keeps a submitted $provider search change through an account remount (early receipt: $early)", async ({ provider, early }) => {
  setLocale("en");
  const gmail = provider === "gmail";
  const accounts = ["owner", "peer"].map(id => ({ id, provider, address: `${id}@example.test` }));
  const hit = { account: "peer", address: accounts[1].address, provider, id: "42", epoch: gmail ? null : 7,
    subject: "Shared invoice", sender: "Example", unread: true };
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  let releaseSearch!: () => void;
  const delayedPage = new Promise<void>(resolve => { releaseSearch = resolve; });
  const writes: unknown[] = [];
  const invoke = vi.fn(async (request: Parameters<Invoke>[0]) => {
    switch (request.kind) {
      case "accounts": return accounts;
      case "search":
        if (early && writes.length) await delayedPage;
        return { items: [hit], more: false };
      case "status": return { connected: true, read: true, modify: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedPage": return gmail ? { items: [], nextCursor: null } : { uidValidity: 7, messages: [], next: null };
      case "cachedBody": return { plainText: "Cached body", text: "Cached body" };
      case "setRead":
      case "modifyMessages":
        writes.push(request.accountId);
        await pending;
        return { completed: [gmail ? "42" : 42], incomplete: [], unknown: [] };
      default: return [];
    }
  }) as Invoke;
  render(<Mail invoke={invoke} gmailTransport={invoke} transport={invoke} />);
  const open = async (reopen = false) => {
    fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "invoice" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    if (early && reopen) {
      await act(async () => finish());
      await act(async () => releaseSearch());
    }
    fireEvent.click(await screen.findByRole("button", { name: /Shared invoice/ }));
    return within(screen.getByRole("article", { name: "Cached message" })).findByRole("button", { name: early && reopen ? "Mark as unread" : "Mark as read" });
  };
  fireEvent.change(await screen.findByLabelText("Search scope"), { target: { value: "" } });
  fireEvent.click(await open());
  await waitFor(() => expect(writes).toEqual(["peer"]));
  fireEvent.click(screen.getByRole("button", { name: /Open mailbox peer@example/ }));
  await waitFor(() => expect(screen.getByLabelText<HTMLSelectElement>("Search scope").value).toBe("peer"));
  expect(screen.getByLabelText<HTMLInputElement>("Search cached mail").value).toBe("");
  const reopened = await open(true);
  if (!early) {
    await act(async () => fireEvent.click(reopened));
    expect(reopened.getAttribute("aria-busy")).toBe("true");
    await act(async () => finish());
  }
  expect(writes).toEqual(["peer"]);
  expect(screen.getByRole("button", { name: /Shared invoice.*Read/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Mark as unread" }).getAttribute("aria-busy")).toBe("false");
});
