import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CachedMailSearch } from "./CachedMailSearch";
import { setLocale } from "@zicode/studio-sdk";
import type { Invoke } from "./index";

const observedReadAccess = new Map<string, boolean>();

afterEach(cleanup);
it("filters the cached Gmail labels of another account without changing the active mailbox", async () => {
  setLocale("en");
  const accounts = [
    { id: "a", address: "first@example.test", provider: "alibaba" },
    { id: "b", address: "second@example.test", provider: "gmail" },
  ];
  const local = vi.fn(async (_request: Record<string, unknown>) => ({ items: [], more: false }));
  const gmail = vi.fn(async (_request: Record<string, unknown>) => [{ id: "Label_42", name: "Invoices" }]);
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={accounts} current="a" invoke={local as Invoke} gmail={gmail as Invoke} />);
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "invoice" } });
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "b" } });
  await screen.findByRole("option", { name: "Invoices" });
  expect(gmail).toHaveBeenCalledExactlyOnceWith({ kind: "cachedLabels", accountId: "b" });
  fireEvent.change(screen.getByLabelText("Search Gmail label"), { target: { value: "Label_42" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  await screen.findByText("No matching cached messages.");
  expect(local).toHaveBeenLastCalledWith({ kind: "search", account: "b", label: "Label_42", query: "invoice", offset: 0 });
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  expect(screen.queryByLabelText("Search Gmail label")).toBeNull();
  expect(screen.queryByText("No matching cached messages.")).toBeNull();
  expect(screen.getByDisplayValue("invoice")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  await screen.findByText("No matching cached messages.");
  expect(local).toHaveBeenLastCalledWith({ kind: "search", account: null, query: "invoice", offset: 0 });
});

it("falls back to the active mailbox when the selected search account is removed", async () => {
  setLocale("en");
  const first = { id: "a", address: "first@example.test", provider: "alibaba" };
  const second = { id: "b", address: "second@example.test", provider: "gmail" };
  const hit = { account: "b", address: second.address, provider: "gmail", id: "7", epoch: null,
    subject: "Invoice from the removed account", sender: "Fixture" };
  const page = { items: [hit], more: false };
  const labels = [{ id: "Label_42", name: "Invoices" }];
  let finishSearch!: (value: typeof page) => void;
  let finishDirectory!: (value: typeof labels) => void;
  const pendingSearch = new Promise<typeof page>(resolve => { finishSearch = resolve; });
  const pendingDirectory = new Promise<typeof labels>(resolve => { finishDirectory = resolve; });
  const invoke = vi.fn((_request: Record<string, unknown>) => Promise.resolve({ items: [] as typeof hit[], more: false }))
    .mockResolvedValueOnce(page).mockReturnValueOnce(pendingSearch);
  let labelReads = 0;
  const gmail = vi.fn((request: Record<string, unknown>) => request.kind === "cachedLabels"
    ? ++labelReads === 1 ? Promise.resolve(labels) : pendingDirectory
    : Promise.resolve({ plainText: "Body from the removed account" }));
  const alibaba = vi.fn(async (_request: Record<string, unknown>) => [{ id: "Archive", name: "Archive" }]);
  const props = { current: "a", observedReadAccess, invoke: invoke as Invoke, gmail: gmail as Invoke, alibaba: alibaba as Invoke };
  const { rerender } = render(<CachedMailSearch {...props} accounts={[first, second]} />);
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "b" } });
  await screen.findByRole("option", { name: "Invoices" });
  fireEvent.change(screen.getByLabelText("Search Gmail label"), { target: { value: "Label_42" } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "invoice" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /Invoice from the removed account/ }));
  await screen.findByText("Body from the removed account");
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ kind: "search", account: "b", label: "Label_42", query: "invoice", offset: 0 });

  await act(async () => {
    window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "b" }));
    window.dispatchEvent(new CustomEvent("studio-mail-directory-updated", { detail: "b" }));
  });
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(labelReads).toBe(2);
  rerender(<CachedMailSearch {...props} accounts={[first]} />);
  expect((screen.getByLabelText("Search scope") as HTMLSelectElement).value).toBe("a");
  expect(screen.queryByText("Body from the removed account")).toBeNull();
  expect(screen.queryByLabelText("Search Gmail label")).toBeNull();
  expect(screen.getByDisplayValue("invoice")).toBeTruthy();

  await act(async () => {
    finishSearch(page);
    finishDirectory(labels);
  });
  expect(screen.queryByRole("button", { name: /Invoice from the removed account/ })).toBeNull();
  expect(screen.queryByRole("option", { name: "Invoices" })).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  await screen.findByText("No matching cached messages.");
  expect(invoke).toHaveBeenLastCalledWith({ kind: "search", account: "a", query: "invoice", offset: 0 });
});

it("shows which IMAP folder each match belongs to and searches only the chosen folder", async () => {
  setLocale("en");
  const account = { id: "a", address: "first@example.test", provider: "alibaba" };
  const hit = { account: account.id, address: account.address, provider: account.provider, id: "42", epoch: 7, subject: "Invoice", sender: "Fixture" };
  const local = vi.fn(async (request: Record<string, unknown>) => ({
    items: [{ ...hit, folder: "Archive" }, { ...hit, folder: "INBOX" }].filter(item => !request.label || request.label === item.folder),
    more: false,
  }));
  const alibaba = vi.fn(async (request: Record<string, unknown>) => request.kind === "cachedFolders"
    ? [{ id: "Archive", name: "Archive" }, { id: "INBOX", name: "INBOX" }] : { text: "Archived invoice" });
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={[account]} current="a" invoke={local as Invoke} alibaba={alibaba as Invoke} />);
  await screen.findByRole("option", { name: "Archive" });
  expect(alibaba).toHaveBeenLastCalledWith({ kind: "cachedFolders", accountId: "a" });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "invoice" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  const archived = await screen.findByRole("button", { name: /Invoice.*Archive/ });
  expect(screen.getByRole("button", { name: /Invoice.*Inbox/ })).toBeTruthy();
  fireEvent.click(archived);
  await screen.findByText("Archived invoice");
  expect(archived.getAttribute("aria-pressed")).toBe("true");
  expect(alibaba).toHaveBeenLastCalledWith({ kind: "cachedBody", accountId: "a", folder: "Archive", uidValidity: 7, uid: 42 });
  fireEvent.change(screen.getByLabelText("Search IMAP folder"), { target: { value: "Archive" } });
  expect(screen.queryByText("Archived invoice")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  await screen.findByRole("button", { name: /Invoice.*Archive/ });
  expect(local).toHaveBeenLastCalledWith({ kind: "search", account: "a", label: "Archive", query: "invoice", offset: 0 });
  expect(screen.queryByRole("button", { name: /Invoice.*Inbox/ })).toBeNull();
});

it("shows only confirmed attachment metadata on its own cached search result", async () => {
  setLocale("en");
  const gmailAccount = { id: "a", address: "confirmed@example.test", provider: "gmail" };
  const alibabaAccount = { id: "b", address: "offline@example.test", provider: "alibaba" };
  const sameMessage = { id: "42", subject: "Invoice", sender: "Fixture" };
  const hit = (account: typeof gmailAccount, folder: string | null, epoch: number | null) => ({
    ...sameMessage, folder, epoch, account: account.id, address: account.address, provider: account.provider,
  });
  const invoke = vi.fn(async () => ({ items: [
    { ...hit(gmailAccount, null, null), hasAttachment: true },
    { ...hit(alibabaAccount, "Archive", 9), hasAttachment: true },
    hit(alibabaAccount, "INBOX", 9),
  ], more: true }));
  const gmail = vi.fn(async (_request: Record<string, unknown>) => []);
  const alibaba = vi.fn(async (_request: Record<string, unknown>) => []);
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={[gmailAccount, alibabaAccount]}
    current="a" invoke={invoke as Invoke} gmail={gmail as Invoke} alibaba={alibaba as Invoke} />);
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "invoice" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  const matches = await screen.findAllByRole("button", { name: /Invoice/ });
  expect(matches).toHaveLength(3);
  expect(within(matches[0]).getByText(/Attachments/)).toBeTruthy();
  expect(within(matches[1]).getByText(/Archive/)).toBeTruthy();
  expect(within(matches[1]).getByText(/Attachments/)).toBeTruthy();
  expect(within(matches[2]).queryByText(/Attachments/)).toBeNull();
  expect(screen.getByRole("button", { name: "Next" })).toBeTruthy();
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ kind: "search", account: null, query: "invoice", offset: 0 });
  expect([...gmail.mock.calls, ...alibaba.mock.calls]
    .every(([request]) => ["cachedLabels", "cachedFolders"].includes(String(request.kind)))).toBe(true);
});

it("discards stale label lists and resets a removed folder without replaying a wider search", async () => {
  setLocale("en");
  const accounts = [
    { id: "a", address: "first@example.test", provider: "gmail" },
    { id: "b", address: "second@example.test", provider: "alibaba" },
  ];
  const local = vi.fn(async (_request: Record<string, unknown>) => ({ items: [], more: false }));
  let resolveLabels!: (labels: Array<{ id: string; name: string }>) => void;
  const gmail = vi.fn(() => new Promise(resolve => { resolveLabels = resolve; }));
  const alibaba = vi.fn().mockResolvedValueOnce([{ id: "Archive", name: "Archive" }]).mockResolvedValueOnce([]);
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={accounts} current="a" invoke={local as Invoke} gmail={gmail as Invoke} alibaba={alibaba as Invoke} />);
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "b" } });
  await screen.findByRole("option", { name: "Archive" });
  await act(async () => resolveLabels([{ id: "Late_Gmail", name: "Late Gmail label" }]));
  expect(screen.queryByRole("option", { name: "Late Gmail label" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Search IMAP folder"), { target: { value: "Archive" } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "invoice" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  await screen.findByText("No matching cached messages.");
  await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-directory-updated", { detail: "b" })));
  expect((screen.getByLabelText("Search IMAP folder") as HTMLSelectElement).value).toBe("");
  expect(screen.queryByText("No matching cached messages.")).toBeNull();
  expect(screen.getByDisplayValue("invoice")).toBeTruthy();
  expect(local).toHaveBeenCalledExactlyOnceWith({ kind: "search", account: "b", label: "Archive", query: "invoice", offset: 0 });
});

const directoryFailure = "Could not read saved labels or folders.";
const directoryRetry = "Retry saved labels or folders";

it.each([
  ["gmail", "cachedLabels", "Search Gmail label"],
  ["alibaba", "cachedFolders", "Search IMAP folder"],
])("recovers a missing initial %s search directory without a server request", async (provider, kind, filter) => {
  setLocale("en");
  const account = { id: "one", address: "first@example.test", provider };
  let available = false;
  const directory = vi.fn(async () => {
    if (!available) throw Error("local directory unavailable");
    return [{ id: "Archive", name: "Recovered archive" }];
  });
  const local = vi.fn(async () => ({ items: [], more: false }));
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={[account]} current="one" invoke={local as Invoke}
    gmail={provider === "gmail" ? directory as Invoke : undefined} alibaba={provider === "alibaba" ? directory as Invoke : undefined} />);
  await screen.findByText(directoryFailure);
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "saved invoice" } });
  const retry = screen.getByRole("button", { name: directoryRetry });
  await act(async () => fireEvent.click(retry));
  expect(retry.matches(":disabled")).toBe(false);
  expect(screen.getByText(directoryFailure)).toBeTruthy();

  available = true;
  fireEvent.click(retry);
  await screen.findByRole("option", { name: "Recovered archive" });
  expect(screen.queryByText(directoryFailure)).toBeNull();
  expect(screen.queryByRole("button", { name: directoryRetry })).toBeNull();
  expect(screen.getByDisplayValue("saved invoice")).toBeTruthy();
  expect(directory.mock.calls).toEqual([[{ kind, accountId: "one" }], [{ kind, accountId: "one" }], [{ kind, accountId: "one" }]]);
  expect(local).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(filter), { target: { value: "Archive" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  await screen.findByText("No matching cached messages.");
  expect(local).toHaveBeenCalledExactlyOnceWith({ kind: "search", account: "one", label: "Archive", query: "saved invoice", offset: 0 });
});

it("keeps the selected search folder and open body until a successful directory read removes that folder", async () => {
  setLocale("en");
  const account = { id: "one", address: "first@example.test", provider: "gmail" };
  const archive = { id: "Archive", name: "Saved archive" };
  const hit = { account: account.id, address: account.address, provider: account.provider, id: "42",
    folder: archive.id, epoch: null, subject: "Saved search hit", sender: "Fixture" };
  let rows: typeof archive[] | null = [archive], failed = false;
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedBody") return { plainText: "Still reading this body" };
    if (request.kind !== "cachedLabels" || failed) throw Error("local directory unavailable");
    return rows;
  });
  const local = vi.fn(async () => ({ items: [hit], more: false }));
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={[account]} current="one" invoke={local as Invoke} gmail={gmail as Invoke} />);
  await screen.findByRole("option", { name: archive.name });
  const filter = screen.getByLabelText<HTMLSelectElement>("Search Gmail label");
  fireEvent.change(filter, { target: { value: archive.id } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "invoice" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /^Saved search hit/ }));
  await screen.findByText("Still reading this body");
  const directoryChanged = () => window.dispatchEvent(new CustomEvent("studio-mail-directory-updated", { detail: account.id }));

  failed = true;
  await act(async () => directoryChanged());
  await screen.findByText(directoryFailure);
  expect(filter.value).toBe(archive.id);
  expect(screen.getByText("Still reading this body")).toBeTruthy();
  failed = false;
  rows = [archive, { id: "Receipts", name: "Recovered receipts" }];
  fireEvent.click(screen.getByRole("button", { name: directoryRetry }));
  await screen.findByRole("option", { name: "Recovered receipts" });
  expect(filter.value).toBe(archive.id);
  expect(screen.getByText("Still reading this body")).toBeTruthy();

  failed = true;
  await act(async () => directoryChanged());
  await screen.findByText(directoryFailure);
  failed = false;
  rows = null;
  await act(async () => fireEvent.click(screen.getByRole("button", { name: directoryRetry })));
  expect(filter.value).toBe("");
  expect(screen.queryByText("Still reading this body")).toBeNull();
  expect(screen.queryByRole("button", { name: /^Saved search hit/ })).toBeNull();
  expect(screen.getByDisplayValue("invoice")).toBeTruthy();
  expect(local).toHaveBeenCalledExactlyOnceWith({ kind: "search", account: "one", label: archive.id, query: "invoice", offset: 0 });
  expect(gmail.mock.calls.filter(([request]) => request.kind !== "cachedLabels")).toEqual([[{ kind: "cachedBody", accountId: "one", id: "42" }]]);
});

it.each(["changing account", "reading a newer directory"])("ignores a late search directory retry after %s", async change => {
  setLocale("en");
  const accounts = ["one", "two"].map(id => ({ id, address: id + "@example.test", provider: "gmail" }));
  let status: "failed" | "held" | "fresh" = "failed";
  let resolveOld!: (folders: { id: string; name: string }[]) => void;
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.accountId === "two" || status === "fresh") return [{ id: "Fresh", name: "Fresh label" }];
    if (status === "held") return new Promise(resolve => { resolveOld = resolve; });
    throw Error("local directory unavailable");
  });
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={accounts} current="one" invoke={vi.fn() as Invoke} gmail={gmail as Invoke} />);
  const retry = await screen.findByRole("button", { name: directoryRetry });
  status = "held";
  fireEvent.click(retry);
  expect(retry.matches(":disabled")).toBe(true);
  if (change === "changing account") {
    fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "two" } });
  } else {
    status = "fresh";
    await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-directory-updated", { detail: "one" })));
  }
  await screen.findByRole("option", { name: "Fresh label" });
  await act(async () => resolveOld([{ id: "Late", name: "Late label" }]));
  expect(screen.getByRole("option", { name: "Fresh label" })).toBeTruthy();
  expect(screen.queryByRole("option", { name: "Late label" })).toBeNull();
  expect(screen.queryByText(directoryFailure)).toBeNull();
});

function emptyDirectory(invoke: Invoke): Invoke {
  return async <T,>(request: Record<string, unknown>) => {
    if (request.kind === "cachedFolders" || request.kind === "cachedLabels") return [] as T;
    return invoke<T>(request);
  };
}

it("opens an identically numbered result through its owning account without requesting mail from a server", async () => {
  setLocale("en");
  const accounts = [
    {id:"a",address:"first@example.test",provider:"alibaba"},
    {id:"b",address:"second@example.test",provider:"gmail"},
  ];
  const local = vi.fn(async () => ({items:accounts.map(a=>({account:a.id,address:a.address,provider:a.provider,id:"42",epoch:a.id==="a"?7:null,subject:"Shared subject",sender:a.address})),more:false}));
  const gmail = vi.fn(async()=>({plainText:"Gmail offline fixture"}));
  const ali = vi.fn(async()=>({text:"Alibaba offline fixture"}));
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={accounts} current="a" invoke={local as Invoke} gmail={emptyDirectory(gmail as Invoke)} alibaba={emptyDirectory(ali as Invoke)}/>);
  expect((screen.getByLabelText("Search scope") as HTMLSelectElement).value).toBe("a");
  fireEvent.change(screen.getByLabelText("Search scope"),{target:{value:""}});
  fireEvent.change(screen.getByLabelText("Search cached mail"),{target:{value:"fixture"}});
  fireEvent.click(screen.getByRole("button",{name:"Search"}));
  const hits=await screen.findAllByRole("button",{name:/Shared subject/});
  expect(local).toHaveBeenCalledWith({kind:"search",account:null,query:"fixture",offset:0});
  fireEvent.click(hits[1]);
  await screen.findByText("Gmail offline fixture");
  expect(gmail).toHaveBeenCalledWith({kind:"cachedBody",accountId:"b",id:"42"});
  fireEvent.click(hits[0]);
  await screen.findByText("Alibaba offline fixture");
  expect(ali).toHaveBeenCalledWith({kind:"cachedBody",accountId:"a",uidValidity:7,uid:42});
  expect(screen.queryByText("Gmail offline fixture")).toBeNull();
  fireEvent.change(screen.getByLabelText("Search scope"),{target:{value:"b"}});
  expect(screen.queryByText("Alibaba offline fixture")).toBeNull();
});

it.each(["studio-mail-cache-cleared","studio-mail-cache-updated"])("refreshes changed account results and rejects a late body after %s",async(event)=>{
  setLocale("en");
  const accounts=[{id:"a",address:"first@example.test",provider:"gmail"},{id:"b",address:"second@example.test",provider:"gmail"}];
  const items=accounts.map(a=>({account:a.id,address:a.address,provider:"gmail",id:"42",epoch:null,subject:a.address,sender:"synthetic"}));
  const invoke=vi.fn().mockResolvedValueOnce({items,more:true}).mockResolvedValueOnce({items:items.slice(1),more:false});
  let finish:(value:unknown)=>void=()=>{};
  const gmail=vi.fn(()=>new Promise(resolve=>{finish=resolve}));
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={accounts} current="a" invoke={invoke as Invoke} gmail={emptyDirectory(gmail as Invoke)}/>);
  fireEvent.change(screen.getByLabelText("Search scope"),{target:{value:""}});
  fireEvent.change(screen.getByLabelText("Search cached mail"),{target:{value:"fixture"}});
  fireEvent.click(screen.getByRole("button",{name:"Search"}));
  fireEvent.click(await screen.findByRole("button",{name:/first@example/}));
  await act(async()=>window.dispatchEvent(new CustomEvent(event,{detail:"a"})));
  expect(screen.queryByRole("button",{name:/first@example/})).toBeNull();
  expect(screen.queryByRole("button",{name:/second@example/})).toBeTruthy();
  await act(async()=>finish({plainText:"stale content"}));
  expect(screen.queryByText("stale content")).toBeNull();
  expect(screen.queryByRole("article")).toBeNull();
  expect(screen.queryByRole("button",{name:"Next"})).toBeNull();
});

function beginAllAccountSearch(invoke: Invoke, gmail: Invoke) {
  setLocale("en");
  const accounts = [
    { id: "a", address: "first@example.test", provider: "gmail" },
    { id: "b", address: "second@example.test", provider: "gmail" },
  ];
  render(<CachedMailSearch observedReadAccess={new Map([["b", true]])} accounts={accounts} current="a" invoke={invoke} gmail={emptyDirectory(gmail)} />);
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "fixture" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
}

const firstHit = { account: "a", address: "first@example.test", provider: "gmail", id: "42", epoch: null, subject: "First fixture", sender: "Example" };
const secondHit = { ...firstHit, account: "b", address: "second@example.test", subject: "Second fixture" };

it("keeps a late read confirmation from enabling downloads in another cached message", async () => {
  setLocale("en");
  let confirmRead!: (grant: { connected: boolean; read: boolean }) => void;
  const checking = new Promise(resolve => { confirmRead = resolve; });
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "status" && request.accountId === "b") return checking;
    if (request.kind === "cachedBody") return {
      plainText: `Cached ${request.accountId}`, attachments: [{ id: 0, name: `${request.accountId}.pdf`, size: 10 }],
    };
    throw Error("Unexpected mail operation");
  });
  const accounts = [firstHit, secondHit].map(hit => ({ id: hit.account, address: hit.address, provider: hit.provider }));
  const local = vi.fn(async () => ({ items: [firstHit, secondHit], more: false }));
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={accounts} current="a"
    canDownloadFromCurrent={false} invoke={local as Invoke} gmail={emptyDirectory(gmail as Invoke)} />);
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "fixture" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
  const pendingDownload = await screen.findByRole("button", { name: "Download attachment b.pdf" });
  expect(pendingDownload.getAttribute("aria-disabled")).toBe("true");
  await waitFor(() => expect(gmail).toHaveBeenCalledWith({ kind: "status", accountId: "b" }));
  fireEvent.click(screen.getByRole("button", { name: /First fixture/ }));
  const otherDownload = await screen.findByRole("button", { name: "Download attachment a.pdf" });
  await act(async () => confirmRead({ connected: true, read: true }));
  expect(otherDownload.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(otherDownload);
  expect(gmail.mock.calls.some(([request]) => request.kind === "downloadAttachment")).toBe(false);
});

it.each([
  ["studio-mail-cache-updated", "a", [firstHit, secondHit]],
  ["studio-mail-cache-updated", "b", [firstHit, secondHit]],
  ["studio-mail-cache-cleared", "b", [firstHit]],
] as const)("keeps the pending body when %s for account %s leaves that message available", async (event, account, items) => {
  const invoke = vi.fn().mockResolvedValueOnce({ items: [firstHit, secondHit], more: false }).mockResolvedValueOnce({ items, more: false });
  let finish!: (body: { plainText: string }) => void;
  const gmail = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: /First fixture/ }));
  await act(async () => window.dispatchEvent(new CustomEvent(event, { detail: account })));
  await act(async () => finish({ plainText: "Pending body from the first account" }));
  expect(screen.getByText("Pending body from the first account")).toBeTruthy();
  expect(gmail).toHaveBeenCalledExactlyOnceWith({ kind: "cachedBody", accountId: "a", id: "42" });
});

it("checks the selected message against the latest refresh when two accounts update together", async () => {
  const replies: Array<(page: unknown) => void> = [];
  const invoke = vi.fn().mockResolvedValueOnce({ items: [firstHit, secondHit], more: false })
    .mockImplementation(() => new Promise(resolve => { replies.push(resolve); }));
  let finish!: (body: { plainText: string }) => void;
  const gmail = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: /First fixture/ }));
  await act(async () => {
    window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "a" }));
    window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "b" }));
  });
  await act(async () => replies[1]({ items: [secondHit], more: false }));
  await act(async () => replies[0]({ items: [firstHit, secondHit], more: false }));
  await act(async () => finish({ plainText: "Old message must stay closed" }));
  expect(screen.queryByRole("article")).toBeNull();
  expect(screen.queryByRole("button", { name: /First fixture/ })).toBeNull();
  expect(screen.getByRole("button", { name: /Second fixture/ })).toBeTruthy();
});

it("closes an old IMAP body when a refresh replaces the same message number with a new UID validity", async () => {
  setLocale("en");
  const account = { id: "a", address: "first@example.test", provider: "alibaba" };
  const oldHit = { ...firstHit, provider: account.provider, folder: "INBOX", epoch: 7 };
  const newHit = { ...oldHit, epoch: 8 };
  const invoke = vi.fn().mockResolvedValueOnce({ items: [oldHit], more: false }).mockResolvedValueOnce({ items: [newHit], more: false });
  let finish!: (body: { text: string }) => void;
  const alibaba = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={[account]} current="a" invoke={invoke as Invoke} alibaba={emptyDirectory(alibaba as Invoke)} />);
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "fixture" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /First fixture/ }));
  expect(alibaba).toHaveBeenCalledExactlyOnceWith({ kind: "cachedBody", accountId: "a", folder: "INBOX", uidValidity: 7, uid: 42 });
  await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "a" })));
  await act(async () => finish({ text: "Body for the original mailbox" }));
  expect(screen.queryByRole("article")).toBeNull();
  expect(screen.getByRole("button", { name: /First fixture/ })).toBeTruthy();
});

it("keeps unrelated results and their open body when refresh fails after one account is cleared", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ items: [firstHit, secondHit], more: false }).mockRejectedValueOnce(new Error("local read failed"));
  const gmail = vi.fn(async () => ({ plainText: "Unrelated cached body" }));
  beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: /First fixture/ }));
  await screen.findByText("Unrelated cached body");
  await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-cleared", { detail: "b" })));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.getByText("Unrelated cached body")).toBeTruthy();
  expect(screen.getByRole("button", { name: /First fixture/ })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Second fixture/ })).toBeNull();
});

const firstPage = { items: Array.from({ length: 40 }, (_, index) => ({
  ...firstHit, id: `first-${index}`, subject: `First page hit ${index}`,
})), more: true };
const secondPage = { items: [secondHit], more: false };

it("retries the same search page after clearing another account without closing the open body", async () => {
  let finishRetry!: (value: unknown) => void;
  const cached = { items: [firstHit], more: false };
  const invoke = vi.fn().mockResolvedValueOnce(firstPage).mockResolvedValueOnce({ items: [firstHit, secondHit], more: false })
    .mockRejectedValueOnce(new Error("local read failed"))
    .mockImplementationOnce(() => new Promise(resolve => { finishRetry = resolve; }));
  const gmail = vi.fn(async () => ({ plainText: "Unrelated cached body on page two" }));
  beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  const result = await screen.findByRole("button", { name: /First fixture/ });
  fireEvent.click(result);
  await screen.findByText("Unrelated cached body on page two");
  await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-cleared", { detail: "b" })));
  expect(screen.queryByRole("button", { name: /Second fixture/ })).toBeNull();
  const retry = await screen.findByRole("button", { name: "Retry cached search" });
  retry.focus();
  fireEvent.click(retry);
  fireEvent.click(retry);
  expect(invoke.mock.calls.map(([request]) => request.offset)).toEqual([0, 40, 40, 40]);
  expect(document.activeElement).toBe(retry);
  await act(async () => finishRetry(cached));
  expect(screen.queryByRole("button", { name: "Retry cached search" })).toBeNull();
  expect(screen.getByText("Unrelated cached body on page two")).toBeTruthy();
  expect(document.activeElement).toBe(result);
  expect(gmail).toHaveBeenCalledExactlyOnceWith({ kind: "cachedBody", accountId: "a", id: "42" });
});

it.each(["query", "account", "application"])("drops a pending cache refresh retry after changing the %s", async (change) => {
  let finishRetry!: (value: unknown) => void;
  const invoke = vi.fn().mockResolvedValueOnce({ items: [firstHit], more: false })
    .mockRejectedValueOnce(new Error("local read failed"))
    .mockImplementationOnce(() => new Promise(resolve => { finishRetry = resolve; }));
  beginAllAccountSearch(invoke as Invoke, vi.fn(async () => null) as Invoke);
  await screen.findByRole("button", { name: /First fixture/ });
  await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "a" })));
  fireEvent.click(await screen.findByRole("button", { name: "Retry cached search" }));
  if (change === "query") {
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "different" } });
  } else if (change === "account") {
    fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "b" } });
  } else {
    await act(async () => document.dispatchEvent(new CustomEvent("zicode:active-plugin-changed", { detail: { pluginId: "core.chat" } })));
  }
  await act(async () => finishRetry({ items: [{ ...firstHit, subject: "Obsolete read" }], more: false }));
  expect(screen.queryByRole("button", { name: /Obsolete read/ })).toBeNull();
  expect(Boolean(screen.queryByRole("button", { name: /First fixture/ }))).toBe(change === "application");
  expect(Boolean(screen.queryByRole("button", { name: "Retry cached search" }))).toBe(change === "application");
  expect(invoke).toHaveBeenCalledTimes(3);
});

it("confirms only the selected Gmail account's read state once and keeps the cached body", async () => {
  const invoke = vi.fn().mockResolvedValue({ items: [firstHit, secondHit].map(hit => ({ ...hit, unread: true })), more: false });
  let confirm!: () => void;
  const receipt = new Promise<void>(resolve => { confirm = resolve; });
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedBody") return { plainText: "Cached invoice" };
    if (request.kind === "status") return { connected: true, modify: true };
    await receipt;
    return { completed: ["42"], incomplete: [], unknown: [], error: null };
  });
  beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
  const mark = await screen.findByRole("button", { name: "Mark as read" });
  expect(gmail).toHaveBeenCalledTimes(1);
  fireEvent.click(mark);
  fireEvent.click(mark);
  await waitFor(() => expect(gmail).toHaveBeenLastCalledWith({
    kind: "modifyMessages", accountId: "b", ids: ["42"], addLabels: [], removeLabels: ["UNREAD"],
  }));
  expect(gmail).toHaveBeenCalledTimes(3);
  expect(screen.getAllByText("Unread")).toHaveLength(3);
  await act(async () => confirm());
  expect(screen.getByText("Cached invoice")).toBeTruthy();
  expect(screen.getAllByText("Read")).toHaveLength(2);
  expect(screen.getByRole("button", { name: /First fixture.*Unread/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Mark as unread" }));
  await waitFor(() => expect(screen.getAllByText("Unread")).toHaveLength(3));
  expect(gmail).toHaveBeenLastCalledWith({
    kind: "modifyMessages", accountId: "b", ids: ["42"], addLabels: ["UNREAD"], removeLabels: [],
  });
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("does not attempt Gmail management while offline and allows a fresh check after reconnect", async () => {
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  try {
    const invoke = vi.fn().mockResolvedValue({ items: [{ ...secondHit, unread: true }], more: false });
    const gmail = vi.fn(async (request: Record<string, unknown>) => request.kind === "cachedBody"
      ? { plainText: "Saved invoice" } : { connected: false });
    beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
    fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
    const mark = await screen.findByRole("button", { name: "Mark as read" });
    expect(mark.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(mark);
    expect(gmail).toHaveBeenCalledTimes(1);
    online.mockReturnValue(true);
    fireEvent(window, new Event("online"));
    fireEvent.click(mark);
    await screen.findByRole("alert");
    expect(gmail).toHaveBeenLastCalledWith({ kind: "status", accountId: "b" });
    expect(screen.getAllByText("Unread")).toHaveLength(2);
  } finally {
    online.mockRestore();
  }
});

it.each(["denied", "left", "unknown"] as const)("keeps Gmail search state safe when the request is %s", async scenario => {
  const invoke = vi.fn().mockResolvedValue({ items: [{ ...secondHit, unread: true }], more: false });
  let resolveGrant!: () => void;
  const grant = new Promise<void>(resolve => { resolveGrant = resolve; });
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedBody") return { plainText: "Cached invoice" };
    if (request.kind === "status") {
      await grant;
      return { connected: true, modify: scenario !== "denied" };
    }
    return { completed: [], incomplete: [], unknown: ["42"], error: null };
  });
  beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Mark as read" }));
  if (scenario === "left") fireEvent.click(screen.getByRole("button", { name: "Back to search results" }));
  await act(async () => resolveGrant());
  expect(gmail.mock.calls.filter(([request]) => request.kind === "modifyMessages")).toHaveLength(scenario === "unknown" ? 1 : 0);
  if (scenario !== "left") expect(screen.getByRole("alert").textContent).toMatch(scenario === "unknown" ? /could not be confirmed/ : /Reconnect Gmail/);
  expect(invoke).toHaveBeenCalledTimes(scenario === "unknown" ? 2 : 1);
  expect(screen.getByRole("button", { name: /Second fixture.*Unread/ })).toBeTruthy();
});

it("marks only the matching Alibaba folder and UID validity unread", async () => {
  setLocale("en");
  const account = { id: "a", provider: "alibaba", address: firstHit.address };
  const hit = { ...firstHit, provider: "alibaba", epoch: 71, folder: "Orders", unread: false };
  const local = vi.fn().mockResolvedValue({ items: [hit, { ...hit, folder: "INBOX", subject: "Inbox fixture" }], more: false });
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedFolders") return [];
    if (request.kind === "cachedBody") return { text: "Cached order" };
    if (request.kind === "credentialStatus") return { enabled: true, configured: true };
    return { completed: [42], incomplete: [], unknown: [], error: null };
  });
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={[account]} current="a" invoke={local as Invoke} alibaba={remote as Invoke} />);
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "fixture" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /First fixture/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Mark as unread" }));
  await waitFor(() => expect(screen.getAllByText("Unread")).toHaveLength(2));
  expect(remote).toHaveBeenLastCalledWith({ kind: "setRead", accountId: "a", folder: "Orders", uidValidity: 71, uids: [42], read: false });
  expect(screen.getByRole("button", { name: /Inbox fixture.*Read/ })).toBeTruthy();
});

it("refreshes unread state on the current search page and in its open reader", async () => {
  const invoke = vi.fn().mockResolvedValueOnce(firstPage)
    .mockResolvedValueOnce({ ...secondPage, items: [{ ...secondHit, unread: true }] })
    .mockResolvedValueOnce({ ...secondPage, items: [{ ...secondHit, unread: false }] });
  const gmail = vi.fn(async () => ({ plainText: "The page-two cached body" }));
  beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
  await screen.findByText("The page-two cached body");
  expect(screen.getAllByText("Unread")).toHaveLength(2);
  await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "b" })));
  expect(invoke.mock.calls.map(([request]) => request.offset)).toEqual([0, 40, 40]);
  expect(screen.getByText("The page-two cached body")).toBeTruthy();
  expect(screen.getAllByText("Read")).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Previous" })).toBeTruthy();
});

it("refreshes a requested page even when navigation has not finished yet", async () => {
  let finishEarlierRead!: (value: unknown) => void;
  const invoke = vi.fn().mockResolvedValueOnce(firstPage)
    .mockImplementationOnce(() => new Promise(resolve => { finishEarlierRead = resolve; }))
    .mockResolvedValueOnce(secondPage);
  beginAllAccountSearch(invoke as Invoke, vi.fn(async () => ({ plainText: "Opened first-page body" })) as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: /^First page hit 0/ }));
  await screen.findByText("Opened first-page body");
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  expect(screen.queryByText("Opened first-page body")).toBeTruthy();
  await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "b" })));
  expect(invoke.mock.calls.map(([request]) => request.offset)).toEqual([0, 40, 40]);
  expect(await screen.findByRole("button", { name: /Second fixture/ })).toBeTruthy();
  expect(screen.queryByText("Opened first-page body")).toBeNull();
  await act(async () => finishEarlierRead({ items: [{ ...secondHit, subject: "Stale second page" }], more: false }));
  expect(screen.queryByText("Stale second page")).toBeNull();
});

it("returns to the first search page if clearing a cache removes the current page", async () => {
  const invoke = vi.fn().mockResolvedValueOnce(firstPage).mockResolvedValueOnce(secondPage)
    .mockResolvedValueOnce({ items: [], more: false }).mockResolvedValueOnce({ items: [firstHit], more: false });
  const gmail = vi.fn(async () => ({ plainText: "Offline cached message to remove" }));
  beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
  await screen.findByText("Offline cached message to remove");
  await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-cleared", { detail: "b" })));
  expect(invoke.mock.calls.map(([request]) => request.offset)).toEqual([0, 40, 40, 0]);
  expect(await screen.findByRole("button", { name: /First fixture/ })).toBeTruthy();
  expect(screen.queryByText("Offline cached message to remove")).toBeNull();
  expect(screen.queryByRole("button", { name: "Previous" })).toBeNull();
});

it("downloads an uncached Gmail body from the selected search hit only after explicit action", async () => {
  const local = vi.fn(async () => ({ items: [firstHit, secondHit], more: false }));
  const gmail = vi.fn(async (request: Record<string, unknown>) => request.kind === "cachedBody" ? null : {
    plainText: "Downloaded fixture", html: '<strong>Downloaded fixture</strong><img src="https://example.invalid/remote">',
    attachments: [{ id: 0, name: "fixture.pdf", size: 20 }],
  });
  beginAllAccountSearch(local as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
  const download = await screen.findByRole("button", { name: "Download message body" });
  expect(gmail).toHaveBeenCalledExactlyOnceWith({ kind: "cachedBody", accountId: "b", id: "42" });
  fireEvent.click(download);
  fireEvent.click(download);
  await screen.findByText("Downloaded fixture");
  expect(gmail.mock.calls.map(([request]) => request)).toEqual([
    { kind: "cachedBody", accountId: "b", id: "42" },
    { kind: "read", accountId: "b", id: "42" },
  ]);
  expect(screen.getByRole("button", { name: "Download attachment fixture.pdf" })).toBeTruthy();
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByDisplayValue("fixture")).toBeTruthy();
  expect(screen.getByRole("button", { name: /First fixture/ })).toBeTruthy();
});

it("uses the Alibaba search hit's folder and UID validity and allows retry after a read error", async () => {
  setLocale("en");
  const account = { id: "a", address: "first@example.test", provider: "alibaba" };
  const hit = { ...firstHit, provider: "alibaba", folder: "Archive", epoch: 7 };
  const local = vi.fn(async () => ({ items: [hit], more: false }));
  const alibaba = vi.fn().mockRejectedValueOnce(Error("mail_cache_empty"))
    .mockRejectedValueOnce(Error("mail_connect"))
    .mockResolvedValueOnce({ text: "Downloaded from the matching IMAP folder", bodyLimited: true });
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={[account]} current="a" invoke={local as Invoke} alibaba={emptyDirectory(alibaba as Invoke)} />);
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "fixture" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /First fixture/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Download message body" }));
  await screen.findByText("Could not connect to the mail server. Your local data is unchanged.");
  fireEvent.click(screen.getByRole("button", { name: "Download message body" }));
  await screen.findByText("Downloaded from the matching IMAP folder");
  const ref = { accountId: "a", folder: "Archive", uidValidity: 7, uid: 42 };
  expect(alibaba.mock.calls.map(([request]) => request)).toEqual([
    { kind: "cachedBody", ...ref }, { kind: "read", ...ref }, { kind: "read", ...ref },
  ]);
  expect(screen.getByText("Some message text exceeds the reading limit.")).toBeTruthy();
});

it.each(["switch scope", "clear the downloaded account"])("ignores a late download if users %s", async change => {
  const local = vi.fn().mockResolvedValueOnce({ items: [firstHit, secondHit], more: false })
    .mockResolvedValue({ items: [firstHit], more: false });
  let finish!: (body: { plainText: string }) => void;
  const gmail = vi.fn(async (request: Record<string, unknown>) => request.kind === "cachedBody" ? null :
    new Promise(resolve => { finish = resolve; }));
  beginAllAccountSearch(local as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Download message body" }));
  expect(gmail).toHaveBeenLastCalledWith({ kind: "read", accountId: "b", id: "42" });
  if (change === "switch scope") {
    fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "a" } });
  } else {
    await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-cleared", { detail: "b" })));
  }
  await act(async () => finish({ plainText: "This late body must stay closed" }));
  expect(screen.queryByText("This late body must stay closed")).toBeNull();
  expect(screen.queryByRole("article")).toBeNull();
});

it.each(["gmail", "alibaba"])("retries a failed offline read through its original %s account", async provider => {
  setLocale("en");
  const isGmail = provider === "gmail";
  const hit = isGmail ? secondHit : { ...secondHit, provider, folder: "Archive", epoch: 7 };
  const local = vi.fn(async () => ({ items: [firstHit, hit], more: false }));
  const read = vi.fn().mockRejectedValueOnce(Error("mail_storage")).mockResolvedValueOnce(
    isGmail ? { plainText: "Recovered offline fixture" } : { text: "Recovered offline fixture" },
  );
  const accounts = [
    { id: "a", address: firstHit.address, provider: "gmail" },
    { id: "b", address: hit.address, provider },
  ];
  const other = vi.fn();
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={accounts} current="a" invoke={local as Invoke}
    gmail={emptyDirectory((isGmail ? read : other) as Invoke)}
    alibaba={emptyDirectory((isGmail ? other : read) as Invoke)} />);
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "fixture" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: "Download message body" })).toBeNull();
  const retry = screen.getByRole("button", { name: "Try again" });
  fireEvent.click(retry);
  fireEvent.click(retry);
  await screen.findByText("Recovered offline fixture");
  const source = isGmail ? { id: "42" } : { folder: "Archive", uidValidity: 7, uid: 42 };
  const request = { kind: "cachedBody", accountId: "b", ...source };
  expect(read.mock.calls).toEqual([[request], [request]]);
  expect(other).not.toHaveBeenCalled();
  expect(local).toHaveBeenCalledExactlyOnceWith({ kind: "search", account: null, query: "fixture", offset: 0 });
  expect(screen.getByDisplayValue("fixture")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Download message body" })).toBeNull();
});

it.each(["switch scope", "clear account cache"])("drops an offline retry that finishes after users %s", async change => {
  const local = vi.fn().mockResolvedValueOnce({ items: [firstHit, secondHit], more: false })
    .mockResolvedValue({ items: [firstHit], more: false });
  let finish!: (body: { plainText: string }) => void;
  const gmail = vi.fn().mockRejectedValueOnce(Error("mail_storage"))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  beginAllAccountSearch(local as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(gmail).toHaveBeenLastCalledWith({ kind: "cachedBody", accountId: "b", id: "42" });
  if (change === "switch scope") {
    fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "a" } });
  } else {
    await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-cleared", { detail: "b" })));
  }
  await act(async () => finish({ plainText: "Late local body" }));
  expect(screen.queryByText("Late local body")).toBeNull();
  expect(screen.queryByRole("article")).toBeNull();
  expect(gmail).toHaveBeenCalledTimes(2);
});

it("shows cached attachments without offering to download an already cached body with no text", async () => {
  const local = vi.fn(async () => ({ items: [firstHit], more: false }));
  const gmail = vi.fn(async () => ({ plainText: null, html: null, attachments: [{ id: 0, name: "data.zip", size: 18 }] }));
  beginAllAccountSearch(local as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: /First fixture/ }));
  await screen.findByRole("button", { name: "Download attachment data.zip" });
  expect(screen.queryByText("This message is not available offline. Download it explicitly to read it.")).toBeNull();
  expect(screen.queryByRole("button", { name: "Download message body" })).toBeNull();
  expect(gmail).toHaveBeenCalledExactlyOnceWith({ kind: "cachedBody", accountId: "a", id: "42" });
});

it.each(["gmail", "alibaba"] as const)("updates a stale %s attachment only after an explicit message refresh", async provider => {
  setLocale("en");
  const account = { id: "a", address: "first@example.test", provider };
  const gmail = provider === "gmail";
  const hit = { ...firstHit, provider, epoch: gmail ? null : 7, folder: gmail ? null : "Archive" };
  const local = vi.fn(async () => ({ items: [hit], more: false }));
  let refreshes = 0;
  const transport = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedLabels" || request.kind === "cachedFolders") return [];
    if (request.kind === "cachedBody") {
      return { text: "Cached invoice body", plainText: "Cached invoice body", attachments: [{ id: 0, name: "old.pdf", size: 18 }] };
    }
    if (request.kind === "read") {
      if (++refreshes === 1) throw Error(gmail ? "gmail_network" : "mail_connect");
      return { text: "Updated invoice body", plainText: "Updated invoice body", attachments: [{ id: 2, name: "updated.pdf", size: 29 }] };
    }
    if (request.kind === "downloadAttachment" && request.part === 0) throw Error("mail_attachment_changed");
    if (request.kind === "downloadAttachment" && request.part === 2) return { saved: true };
    throw Error("Unexpected request");
  });
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={[account]} current="a" invoke={local as Invoke}
    gmail={gmail ? transport as Invoke : undefined} alibaba={gmail ? undefined : transport as Invoke} />);
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "fixture" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /First fixture/ }));
  const old = await screen.findByRole("button", { name: "Download attachment old.pdf" });
  const ops = () => transport.mock.calls.map(([request]) => request).filter(request => request.kind !== "cachedLabels" && request.kind !== "cachedFolders");
  const ref = gmail ? { accountId: "a", id: "42" } : { accountId: "a", folder: "Archive", uid: 42, uidValidity: 7 };
  await act(async () => fireEvent.click(old));
  await act(async () => fireEvent.click(old));
  expect(ops()).toEqual([{ kind: "cachedBody", ...ref }, { kind: "downloadAttachment", ...ref, part: 0 }]);
  expect(old.getAttribute("aria-disabled")).toBe("true");
  expect(screen.getByText("Cached invoice body")).toBeTruthy();

  const refresh = screen.getByRole("button", { name: "Refresh message for attachments" });
  fireEvent.click(refresh);
  await screen.findByText("Could not connect to the mail server. Your local data is unchanged.");
  expect(screen.getByText("Cached invoice body")).toBeTruthy();
  expect(old.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(refresh);
  const updated = await screen.findByRole("button", { name: "Download attachment updated.pdf" });
  expect(screen.getByText("Updated invoice body")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Download attachment old.pdf" })).toBeNull();
  expect(ops().filter(request => request.kind === "downloadAttachment")).toHaveLength(1);
  expect(ops().filter(request => request.kind === "read")).toEqual([
    { kind: "read", ...ref }, { kind: "read", ...ref },
  ]);
  fireEvent.click(updated);
  await screen.findByText("Attachment saved.");
  expect(ops().at(-1)).toEqual({ kind: "downloadAttachment", ...ref, part: 2 });
});

it.each(["gmail", "alibaba"] as const)("keeps the verified %s read grant during a same-message attachment refresh", async provider => {
  setLocale("en");
  const gmail = provider === "gmail";
  const hit = { ...secondHit, provider, epoch: gmail ? null : 7, folder: gmail ? null : "Archive" };
  const accounts = [firstHit, hit].map(item => ({ id: item.account, address: item.address, provider: item.provider }));
  const local = vi.fn(async () => ({ items: [hit], more: false }));
  const statusKind = gmail ? "status" : "credentialStatus";
  let statusChecks = 0;
  let refreshes = 0;
  const transport = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedLabels") return [];
    if (request.kind === statusKind) {
      if (++statusChecks !== 1) throw Error(gmail ? "gmail_credentials_unavailable" : "mail_vault_unavailable");
      return gmail ? { connected: true, read: true } : { enabled: true, configured: true };
    }
    if (request.kind === "cachedBody") {
      return { text: "Previously opened body", plainText: "Previously opened body", attachments: [{ id: 0, name: "old.pdf", size: 18 }] };
    }
    if (request.kind === "read") {
      if (++refreshes === 1) throw Error(gmail ? "gmail_network" : "mail_connect");
      return { text: "Freshly read body", plainText: "Freshly read body", attachments: [{ id: 2, name: "updated.pdf", size: 29 }] };
    }
    if (request.kind === "downloadAttachment" && request.part === 0) throw Error("mail_attachment_changed");
    if (request.kind === "downloadAttachment" && request.part === 2) return { saved: true };
    throw Error("Unexpected mail request");
  });
  const props = {
    accounts, current: "a", invoke: local as Invoke,
    gmail: gmail ? transport as Invoke : undefined, alibaba: gmail ? undefined : transport as Invoke,
  };
  const { rerender } = render(<CachedMailSearch {...props} observedReadAccess={observedReadAccess} />);
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "fixture" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
  const old = await screen.findByRole("button", { name: "Download attachment old.pdf" });
  await waitFor(() => expect(old.getAttribute("aria-disabled")).toBeNull());
  fireEvent.click(old);
  const refresh = await screen.findByRole("button", { name: "Refresh message for attachments" });
  fireEvent.click(refresh);
  await screen.findByText("Could not connect to the mail server. Your local data is unchanged.");
  expect(screen.getByText("Previously opened body")).toBeTruthy();
  expect(refresh.getAttribute("aria-disabled")).toBeNull();
  expect(statusChecks).toBe(1);

  fireEvent.click(refresh);
  const replacement = await screen.findByRole("button", { name: "Download attachment updated.pdf" });
  expect(screen.getByText("Freshly read body")).toBeTruthy();
  expect(replacement.getAttribute("aria-disabled")).toBeNull();
  fireEvent.click(replacement);
  await screen.findByText("Attachment saved.");
  rerender(<CachedMailSearch {...props} observedReadAccess={new Map([["b", false]])} />);
  expect(replacement.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(replacement);
  const ref = gmail ? { accountId: "b", id: "42" } : { accountId: "b", folder: "Archive", uid: 42, uidValidity: 7 };
  expect(transport.mock.calls.map(([request]) => request).filter(request => request.kind !== "cachedLabels")).toEqual([
    { kind: "cachedBody", ...ref },
    { kind: statusKind, accountId: "b" },
    { kind: "downloadAttachment", ...ref, part: 0 },
    { kind: "read", ...ref },
    { kind: "read", ...ref },
    { kind: "downloadAttachment", ...ref, part: 2 },
  ]);
});

it.each(["gmail", "alibaba"] as const)("retries the other %s account's local connection status without leaving the cached message", async provider => {
  setLocale("en");
  const isGmail = provider === "gmail";
  const hit = { ...secondHit, provider, epoch: isGmail ? null : 7, folder: isGmail ? null : "Archive" };
  const accounts = [firstHit, hit].map(item => ({ id: item.account, address: item.address, provider: item.provider }));
  const local = vi.fn(async () => ({ items: [hit], more: false }));
  const statusKind = isGmail ? "status" : "credentialStatus";
  let checks = 0;
  const transport = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === statusKind) {
      if (++checks === 1) throw Error("temporary credential-store failure");
      return isGmail ? { connected: true, read: true } : { enabled: true, configured: true };
    }
    if (request.kind === "cachedBody")
      return { text: "Cached receipt", plainText: "Cached receipt", attachments: [{id: 0, name: "receipt.pdf", size: 18}] };
    if (request.kind === "downloadAttachment") return { saved: false };
    throw Error("Unexpected mail request");
  });
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={accounts} current="a"
    invoke={local as Invoke} gmail={isGmail ? emptyDirectory(transport as Invoke) : undefined}
    alibaba={isGmail ? undefined : emptyDirectory(transport as Invoke)}/>);
  fireEvent.change(screen.getByLabelText("Search scope"), {target: {value: ""}});
  fireEvent.change(screen.getByLabelText("Search cached mail"), {target: {value: "receipt"}});
  fireEvent.click(screen.getByRole("button", {name: "Search"}));
  fireEvent.click(await screen.findByRole("button", {name: /Second fixture/}));
  const attachment = await screen.findByRole("button", {name: "Download attachment receipt.pdf"});
  const retry = await screen.findByRole("button", {name: "Retry saved mail connection"});
  expect(attachment.getAttribute("aria-disabled")).toBe("true");
  expect(screen.getByText("Cached receipt")).toBeTruthy();
  fireEvent.click(retry);
  await waitFor(() => expect(attachment.hasAttribute("aria-disabled")).toBe(false));
  expect(screen.getByText("Cached receipt")).toBeTruthy();
  expect(transport.mock.calls.map(([request]) => request.kind)).toEqual(["cachedBody", statusKind, statusKind]);
  fireEvent.click(attachment);
  await screen.findByText("Download canceled.");
  expect(transport.mock.calls.at(-1)?.[0]).toMatchObject({kind: "downloadAttachment", accountId: "b", part: 0});
});

it("ignores a retried connection check after leaving the cached search result", async () => {
  setLocale("en");
  let finish!: (value: {connected: boolean; read: boolean}) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  let checks = 0;
  const local = vi.fn(async () => ({items: [secondHit], more: false}));
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedBody") return {plainText: "Cached receipt", attachments: [{id: 0, name: "receipt.pdf", size: 18}]};
    if (request.kind === "status") {
      if (++checks === 1) throw Error("temporary credential-store failure");
      return pending;
    }
    throw Error("Unexpected mail request");
  });
  const accounts = [firstHit, secondHit].map(item => ({id: item.account, address: item.address, provider: item.provider}));
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={accounts} current="a"
    invoke={local as Invoke} gmail={emptyDirectory(gmail as Invoke)}/>);
  fireEvent.change(screen.getByLabelText("Search scope"), {target: {value: ""}});
  fireEvent.change(screen.getByLabelText("Search cached mail"), {target: {value: "receipt"}});
  fireEvent.click(screen.getByRole("button", {name: "Search"}));
  fireEvent.click(await screen.findByRole("button", {name: /Second fixture/}));
  fireEvent.click(await screen.findByRole("button", {name: "Retry saved mail connection"}));
  fireEvent.click(screen.getByRole("button", {name: "Back to search results"}));
  await act(async () => finish({connected: true, read: true}));
  expect(screen.queryByRole("article", {name: "Cached message"})).toBeNull();
  expect(screen.queryByRole("button", {name: "Download attachment receipt.pdf"})).toBeNull();
});

it("retries an unconnected account before explicitly downloading its missing body", async () => {
  setLocale("en");
  let checks = 0;
  const local = vi.fn(async () => ({items: [secondHit], more: false}));
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedBody") return null;
    if (request.kind === "status") return {connected: ++checks > 1, read: checks > 1};
    if (request.kind === "read") return {plainText: "Explicitly downloaded body"};
    throw Error("Unexpected mail request");
  });
  const accounts = [firstHit, secondHit].map(item => ({id: item.account, address: item.address, provider: item.provider}));
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={accounts} current="a"
    invoke={local as Invoke} gmail={emptyDirectory(gmail as Invoke)}/>);
  fireEvent.change(screen.getByLabelText("Search scope"), {target: {value: ""}});
  fireEvent.change(screen.getByLabelText("Search cached mail"), {target: {value: "receipt"}});
  fireEvent.click(screen.getByRole("button", {name: "Search"}));
  fireEvent.click(await screen.findByRole("button", {name: /Second fixture/}));
  const download = await screen.findByRole("button", {name: "Download message body"});
  const retry = await screen.findByRole("button", {name: "Retry saved mail connection"});
  expect(download.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(retry);
  await waitFor(() => expect(download.hasAttribute("aria-disabled")).toBe(false));
  expect(gmail.mock.calls.map(([request]) => request.kind)).toEqual(["cachedBody", "status", "status"]);
  fireEvent.click(download);
  await screen.findByText("Explicitly downloaded body");
  expect(gmail.mock.calls.at(-1)?.[0]).toEqual({kind: "read", accountId: "b", id: "42"});
});

it.each(["gmail", "alibaba"] as const)("refreshes the identified %s message after its cached attachment disappears", async provider => {
  setLocale("en");
  const gmail = provider === "gmail";
  const hit = { ...secondHit, provider, epoch: gmail ? null : 7, folder: gmail ? null : "Archive" };
  const accounts = [firstHit, hit].map(item => ({ id: item.account, address: item.address, provider: item.provider }));
  const local = vi.fn(async () => ({ items: [firstHit, hit], more: false }));
  const available = { id: 0, name: "retained.pdf", size: 18 };
  const missing = { id: 1, name: "removed.pdf", size: 29 };
  const onReadRejected = vi.fn();
  const transport = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedBody") {
      return { text: "Existing cached body", plainText: "Existing cached body", attachments: [available, missing] };
    }
    if (request.kind === "read") {
      return { text: "Refreshed cached body", plainText: "Refreshed cached body", attachments: [available] };
    }
    if (request.kind === "downloadAttachment") {
      if (request.part === missing.id) throw Error("mail_attachment_missing");
      if (request.part === available.id) return { saved: true };
    }
    throw Error("Unexpected mail operation");
  });
  render(<CachedMailSearch accounts={accounts} current="a" invoke={local as Invoke} observedReadAccess={new Map([["b", true]])}
    gmail={gmail ? transport as Invoke : undefined} alibaba={gmail ? undefined : transport as Invoke} onReadRejected={onReadRejected} />);
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "fixture" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
  const removed = await screen.findByRole("button", { name: "Download attachment removed.pdf" });
  fireEvent.click(removed);
  const refresh = await screen.findByRole("button", { name: "Refresh message for attachments" });
  expect(screen.getByText("Existing cached body")).toBeTruthy();
  expect(removed.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(removed);

  const calls = () => transport.mock.calls.map(([request]) => request).filter(request => request.kind !== "cachedLabels");
  const ref = gmail ? { accountId: "b", id: "42" } : { accountId: "b", folder: "Archive", uid: 42, uidValidity: 7 };
  const attempted = { kind: "downloadAttachment", ...ref, part: 1 };
  expect(calls()).toEqual([{ kind: "cachedBody", ...ref }, attempted]);
  fireEvent.click(refresh);
  await screen.findByText("Refreshed cached body");
  expect(screen.queryByRole("button", { name: "Download attachment removed.pdf" })).toBeNull();
  expect(calls()).toEqual([{ kind: "cachedBody", ...ref }, attempted, { kind: "read", ...ref }]);
  fireEvent.click(screen.getByRole("button", { name: "Download attachment retained.pdf" }));
  await screen.findByText("Attachment saved.");
  expect(calls().at(-1)).toEqual({ kind: "downloadAttachment", ...ref, part: 0 });
  expect(onReadRejected).not.toHaveBeenCalled();
});

it.each(["gmail", "alibaba"] as const)("keeps the clicked %s attachment selection through an explicit reread", async provider => {
  setLocale("en");
  const gmail = provider === "gmail";
  const hit = { ...secondHit, provider, epoch: gmail ? null : 7, folder: gmail ? null : "Archive" };
  const accounts = [firstHit, hit].map(item => ({id: item.account, address: item.address, provider: item.provider}));
  const local = vi.fn(async () => ({items: [firstHit, hit], more: false}));
  const attachment = {id: 0, name: "same.pdf", size: 4};
  const ref = gmail ? {accountId: "b", id: "42"} : {accountId: "b", folder: "Archive", uid: 42, uidValidity: 7};
  const transport = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedLabels") return [];
    if (request.kind === "cachedBody" || request.kind === "read") {
      const cached = request.kind === "cachedBody";
      const body = cached ? "Originally opened message" : "Explicitly refreshed message";
      return {text: body, plainText: body, attachments: [{...attachment, selection: cached ? "original" : "updated"}]};
    }
    if (request.kind === "downloadAttachment") {
      if (request.selection === "original") throw Error("mail_attachment_changed");
      if (request.selection === "updated") return {saved: true};
    }
    throw Error("Unexpected mail operation");
  });
  render(<CachedMailSearch accounts={accounts} current="a" invoke={local as Invoke} observedReadAccess={new Map([["b", true]])}
    gmail={gmail ? transport as Invoke : undefined} alibaba={gmail ? undefined : transport as Invoke}/>);
  fireEvent.change(screen.getByLabelText("Search scope"), {target: {value: ""}});
  fireEvent.change(screen.getByLabelText("Search cached mail"), {target: {value: "fixture"}});
  fireEvent.click(screen.getByRole("button", {name: "Search"}));
  fireEvent.click(await screen.findByRole("button", {name: /Second fixture/}));
  fireEvent.click(await screen.findByRole("button", {name: "Download attachment same.pdf"}));
  const refresh = await screen.findByRole("button", {name: "Refresh message for attachments"});
  expect(screen.getByText("Originally opened message")).toBeTruthy();
  fireEvent.click(refresh);
  await screen.findByText("Explicitly refreshed message");
  const calls = () => transport.mock.calls.map(([request]) => request).filter(request => request.kind !== "cachedLabels");
  const originalDownload = {kind: "downloadAttachment", ...ref, part: 0, selection: "original"};
  expect(calls()).toEqual([{kind: "cachedBody", ...ref}, originalDownload, {kind: "read", ...ref}]);
  fireEvent.click(screen.getByRole("button", {name: "Download attachment same.pdf"}));
  await screen.findByText("Attachment saved.");
  expect(calls().at(-1)).toEqual({...originalDownload, selection: "updated"});
});

it("keeps a late stale attachment response out of the new search reader", async () => {
  let finishDownload!: (error: Error) => void;
  const pending = new Promise<never>((_resolve, reject) => { finishDownload = reject; });
  const local = vi.fn(async () => ({ items: [firstHit, secondHit], more: false }));
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedBody") {
      const name = request.accountId === "a" ? "first.pdf" : "second.pdf";
      return { plainText: "Body " + request.accountId, attachments: [{ id: 0, name, size: 10 }] };
    }
    if (request.kind === "downloadAttachment" && request.accountId === "a") return pending;
    if (request.kind === "downloadAttachment" && request.accountId === "b") return { saved: true };
    throw Error("Unexpected request");
  });
  beginAllAccountSearch(local as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: /First fixture/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Download attachment first.pdf" }));
  fireEvent.click(screen.getByRole("button", { name: /Second fixture/ }));
  await screen.findByText("Body b");
  await act(async () => finishDownload(Error("mail_attachment_changed")));
  expect(screen.queryByRole("button", { name: "Refresh message for attachments" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Download attachment second.pdf" }));
  await screen.findByText("Attachment saved.");
  expect(gmail).toHaveBeenLastCalledWith({ kind: "downloadAttachment", accountId: "b", id: "42", part: 0 });
});

it("keeps the last valid search page and its opened mail when navigation fails", async () => {
  let rejectNext!: (error: Error) => void;
  const nextPage = new Promise<never>((_resolve, reject) => { rejectNext = reject; });
  const invoke = vi.fn().mockResolvedValueOnce(firstPage).mockReturnValueOnce(nextPage)
    .mockResolvedValueOnce(firstPage).mockResolvedValueOnce(secondPage);
  const gmail = vi.fn(async () => ({ plainText: "Current page remains readable" }));
  beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: /^First page hit 0/ }));
  await screen.findByText("Current page remains readable");
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.queryByText("Current page remains readable")).toBeTruthy();
  await act(async () => rejectNext(Error("mail_storage")));
  await screen.findByRole("alert");
  expect(screen.queryByText("Current page remains readable")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Next" }).matches(":disabled")).toBe(false);
  expect(screen.queryByRole("button", { name: "Previous" })).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>("Search cached mail").value).toBe("fixture");

  await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "b" })));
  expect(screen.queryByText("Current page remains readable")).toBeTruthy();
  expect(invoke.mock.calls.map(([r]) => r.offset)).toEqual([0, 40, 0]);
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await screen.findByRole("button", { name: /Second fixture/ });
  expect(screen.queryByText("Current page remains readable")).toBeNull();
  expect(screen.getByRole("button", { name: "Previous" })).toBeTruthy();
  expect(invoke.mock.calls.map(([r]) => r.offset)).toEqual([0, 40, 0, 40]);
  expect(gmail.mock.calls).toEqual([[{ kind: "cachedBody", accountId: "a", id: "first-0" }]]);
});

it("focuses the opened reader and returns to the exact account result while its offline body is pending", async () => {
  let finish!: (body: { plainText: string }) => void;
  const pending = new Promise<{ plainText: string }>(resolve => { finish = resolve; });
  const invoke = vi.fn().mockResolvedValue({ items: [firstHit, secondHit], more: false });
  const gmail = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce({ plainText: "First account body" });
  beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
  const second = await screen.findByRole("button", { name: /^Second fixture/ });
  second.focus();
  fireEvent.click(second);
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Second fixture" }));
  expect(gmail).toHaveBeenCalledWith({ kind: "cachedBody", accountId: "b", id: "42" });

  const back = screen.getByRole("button", { name: "Back to search results" });
  back.focus();
  fireEvent.click(back);
  expect(document.activeElement).toBe(second);
  expect(screen.queryByRole("article")).toBeNull();
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("fixture");
  expect(invoke).toHaveBeenCalledTimes(1);

  const first = screen.getByRole("button", { name: /^First fixture/ });
  first.focus();
  fireEvent.click(first);
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "First fixture" }));
  await screen.findByText("First account body");
  const query = screen.getByRole("searchbox");
  query.focus();
  await act(async () => finish({ plainText: "Late second account body" }));
  expect(document.activeElement).toBe(query);
  expect(screen.queryByText("Late second account body")).toBeNull();
  expect(screen.getByText("First account body")).toBeTruthy();
});

it.each([
  ["studio-mail-cache-cleared", false],
  ["studio-mail-cache-updated", false],
  ["studio-mail-cache-updated", true],
] as const)("restores focus after %s invalidates an open cross-account reader (focus moved: %s)", async (event, moved) => {
  setLocale("en");
  const original = { ...secondHit, provider: "alibaba", folder: "Archive", epoch: 7 };
  const replacement = { ...original, epoch: 8, subject: "Replacement Archive message" };
  const accounts = [firstHit, original].map(hit => ({id: hit.account, provider: hit.provider, address: hit.address}));
  const invoke = vi.fn().mockResolvedValueOnce({items: [firstHit, original], more: false})
    .mockResolvedValueOnce({items: event === "studio-mail-cache-cleared" ? [firstHit] : [firstHit, replacement], more: false});
  const gmail = vi.fn(async () => ({plainText: "First account cached body"}));
  const alibaba = vi.fn(async (request: Record<string, unknown>) => ({text: request.uidValidity === 7 ? "Old Archive body" : "Replacement Archive body"}));
  render(<CachedMailSearch accounts={accounts} current="a" invoke={invoke as Invoke} observedReadAccess={observedReadAccess}
    gmail={emptyDirectory(gmail as Invoke)} alibaba={alibaba as Invoke}/>);
  fireEvent.change(screen.getByLabelText("Search scope"), {target: {value: ""}});
  fireEvent.change(screen.getByLabelText("Search cached mail"), {target: {value: "fixture"}});
  fireEvent.click(screen.getByRole("button", {name: "Search"}));
  const old = await screen.findByRole("button", {name: /^Second fixture/});
  old.focus();
  fireEvent.click(old);
  await screen.findByText("Old Archive body");
  expect(document.activeElement).toBe(screen.getByRole("heading", {name: "Second fixture"}));
  const input = screen.getByRole("searchbox");
  if (moved) input.focus();
  await act(async () => window.dispatchEvent(new CustomEvent(event, {detail: "b"})));
  expect(screen.queryByRole("article")).toBeNull();
  expect(screen.queryByRole("button", {name: /^Second fixture/})).toBeNull();
  const first = screen.getByRole("button", {name: /^First fixture/});
  expect(document.activeElement).toBe(moved ? input : first);
  expect(input).toHaveProperty("value", "fixture");
  expect(gmail).not.toHaveBeenCalled();
  expect(alibaba).toHaveBeenCalledExactlyOnceWith({kind: "cachedBody", accountId: "b", folder: "Archive", uidValidity: 7, uid: 42});
  if (event === "studio-mail-cache-updated") {
    fireEvent.click(screen.getByRole("button", {name: /^Replacement Archive message/}));
    await screen.findByText("Replacement Archive body");
    expect(alibaba).toHaveBeenLastCalledWith({kind: "cachedBody", accountId: "b", folder: "Archive", uidValidity: 8, uid: 42});
  }
});

it.each(["Next", "Previous"] as const)("keeps the %s pagination control focused through a failed read", async control => {
  let fail!: (reason: Error) => void;
  const pending = new Promise<never>((_resolve, reject) => { fail = reject; });
  const invoke = vi.fn().mockResolvedValueOnce(firstPage);
  const forward = control === "Next";
  if (!forward) invoke.mockResolvedValueOnce(secondPage);
  invoke.mockReturnValueOnce(pending).mockResolvedValueOnce(forward ? secondPage : firstPage);
  const gmail = vi.fn(async () => ({ plainText: "Current search mail remains open" }));
  beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
  if (!forward) fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  fireEvent.click(await screen.findByRole("button", { name: forward ? /^First page hit 0/ : /^Second fixture/ }));
  await screen.findByText("Current search mail remains open");
  const button = screen.getByRole("button", { name: control });
  button.focus();
  fireEvent.click(button);
  await screen.findByText("Searching messages…");
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(button.matches(":disabled")).toBe(false);
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  expect(invoke.mock.calls.map(([request]) => request.offset)).toEqual(forward ? [0, 40] : [0, 40, 0]);
  await act(async () => fail(Error("mail_storage")));
  await screen.findByRole("alert");
  expect(button.hasAttribute("aria-disabled")).toBe(false);
  expect(document.activeElement).toBe(button);
  expect(screen.getByText("Current search mail remains open")).toBeTruthy();
  fireEvent.click(button);
  await screen.findByRole("button", { name: forward ? /^Second fixture/ : /^First page hit 0/ });
  expect(screen.queryByText("Current search mail remains open")).toBeNull();
  expect(invoke.mock.calls.map(([request]) => request.offset)).toEqual(forward ? [0, 40, 40] : [0, 40, 0, 0]);
});

it.each([
  { title: "reaches the last page", control: "Next", page: secondPage, result: /^Second fixture/ },
  { title: "returns to the first page", control: "Previous", page: firstPage, result: /^First page hit 0/ },
  { title: "leaves focus where the user moved it", control: "Next", page: secondPage, moveFocus: true },
  { title: "keeps the current button when paging is still available", control: "Next", page: { ...secondPage, more: true } },
  { title: "returns to the query when the cache has no results", control: "Next", page: { items: [], more: false }, empty: true },
])("$title", async ({ control, page, result, moveFocus, empty }) => {
  let finish!: (value: typeof page) => void;
  const pending = new Promise<typeof page>(resolve => { finish = resolve; });
  const invoke = vi.fn().mockResolvedValueOnce(firstPage);
  if (control === "Previous") invoke.mockResolvedValueOnce(secondPage);
  invoke.mockReturnValueOnce(pending);
  if (empty) invoke.mockResolvedValueOnce(page);
  beginAllAccountSearch(invoke as Invoke, vi.fn() as Invoke);
  if (control === "Previous") fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  const button = await screen.findByRole("button", { name: control });
  const input = screen.getByRole("searchbox");
  button.focus();
  fireEvent.click(button);
  if (moveFocus) input.focus();

  await act(async () => finish(page));
  if (empty) await screen.findByText("No matching cached messages.");
  const expected = result ? screen.getByRole("button", { name: result }) : button;
  expect(document.activeElement).toBe(moveFocus || empty ? input : expected);
});

it.each([false, true])("keeps keyboard focus when inbox sync replaces a pending page read (moved: %s)", async moved => {
  let finishPage!: (page: typeof secondPage) => void;
  let finishRefresh!: (page: typeof secondPage) => void;
  const invoke = vi.fn().mockResolvedValueOnce(firstPage)
    .mockImplementationOnce(() => new Promise(resolve => { finishPage = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { finishRefresh = resolve; }));
  beginAllAccountSearch(invoke as Invoke, vi.fn() as Invoke);
  const next = await screen.findByRole("button", { name: "Next" });
  next.focus();
  fireEvent.click(next);
  await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "b" })));
  const input = screen.getByRole("searchbox");
  if (moved) input.focus();

  await act(async () => finishRefresh(secondPage));
  const result = screen.getByRole("button", { name: /^Second fixture/ });
  expect(document.activeElement).toBe(moved ? input : result);
  await act(async () => finishPage({ items: [], more: false }));
  expect(document.activeElement).toBe(moved ? input : result);
  expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  expect(invoke.mock.calls.map(([request]) => request.offset)).toEqual([0, 40, 40]);
});

it.each(["query", "account", "label"])("ignores a pending search page after changing the %s", async change => {
  setLocale("en");
  const accounts = [
    { id: "a", address: "first@example.test", provider: "gmail" },
    { id: "b", address: "second@example.test", provider: "gmail" },
  ];
  let finish!: (value: unknown) => void;
  const oldPage = new Promise(resolve => { finish = resolve; });
  const invoke = vi.fn().mockResolvedValueOnce(firstPage).mockReturnValueOnce(oldPage);
  const gmail = vi.fn(async () => [{ id: "Archive", name: "Archive" }]);
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={accounts} current="a" invoke={invoke as Invoke} gmail={gmail as Invoke}/>);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "fixture" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  const next = await screen.findByRole("button", { name: "Next" });
  next.focus();
  fireEvent.click(next);
  if (change === "query") fireEvent.change(screen.getByRole("searchbox"), { target: { value: "other" } });
  else if (change === "account") fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "b" } });
  else {
    await screen.findByRole("option", { name: "Archive" });
    fireEvent.change(screen.getByLabelText("Search Gmail label"), { target: { value: "Archive" } });
  }
  const input = screen.getByRole("searchbox");
  input.focus();
  await act(async () => finish(secondPage));
  expect(document.activeElement).toBe(input);
  expect(screen.queryByRole("button", { name: /Second fixture/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Previous" })).toBeNull();
  await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "a" })));
  expect(invoke.mock.calls.map(([r]) => r.offset)).toEqual([0, 40]);
});


it("closes the previous reading when a cache refresh falls back to a different page", async () => {
  const invoke = vi.fn().mockResolvedValueOnce(firstPage).mockResolvedValueOnce(secondPage)
    .mockResolvedValueOnce({ items: [], more: false }).mockResolvedValueOnce(firstPage);
  const gmail = vi.fn(async () => ({ plainText: "Opened before automatic page fallback" }));
  beginAllAccountSearch(invoke as Invoke, gmail as Invoke);
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  fireEvent.click(await screen.findByRole("button", { name: /Second fixture/ }));
  await screen.findByText("Opened before automatic page fallback");
  await act(async () => window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: "a" })));
  await screen.findByRole("button", { name: /First page hit 0/ });
  expect(invoke.mock.calls.map(([request]) => request.offset)).toEqual([0, 40, 40, 0]);
  expect(screen.queryByText("Opened before automatic page fallback")).toBeNull();
  expect(screen.queryByRole("button", { name: "Previous" })).toBeNull();
});

it("keeps the cached search submit action focusable and blocks resubmission while reading", async () => {
  setLocale("en");
  let rejectRead: ((reason: Error) => void) | undefined;
  const local = vi.fn()
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectRead = reject; }))
    .mockResolvedValueOnce({ items: [], more: false });
  const account = { id: "one", address: "first@example.test", provider: "alibaba" };
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={[account]} current="one" invoke={local as Invoke} />);
  const input = screen.getByRole("searchbox", { name: "Search cached mail" });
  const submit = screen.getByRole("button", { name: "Search" });
  if (!(submit instanceof HTMLButtonElement) || !submit.form) throw new Error("Cached search form missing");
  expect(submit.disabled).toBe(true);

  fireEvent.change(input, { target: { value: "invoice" } });
  submit.focus();
  fireEvent.click(submit);
  expect(submit.disabled).toBe(false);
  expect(submit.getAttribute("aria-disabled")).toBe("true");
  expect(screen.getByText("Searching messages…")).toBeTruthy();
  fireEvent.submit(submit.form);
  expect(local).toHaveBeenCalledTimes(1);

  await act(async () => rejectRead?.(new Error("local storage busy")));
  expect(document.activeElement).toBe(submit);
  expect(submit.getAttribute("aria-disabled")).toBeNull();
  expect(screen.getByRole("alert")).toBeTruthy();
  fireEvent.click(submit);
  await screen.findByText("No matching cached messages.");
  expect(local.mock.calls).toEqual([
    [{ kind: "search", account: "one", query: "invoice", offset: 0 }],
    [{ kind: "search", account: "one", query: "invoice", offset: 0 }],
  ]);
});

it.each(["inactive view", "disabled setting", "offline device", "revoked grant", "unchanged access"] as const)(
  "rechecks automatic search-result download after an asynchronous grant check with %s", async change => {
    setLocale("en");
    const first = { id: "a", address: "first@example.test", provider: "gmail" };
    const second = { id: "b", address: "second@example.test", provider: "gmail" };
    const hit = { account: second.id, address: second.address, provider: second.provider, id: "mail", epoch: null,
      subject: "Cached search match", sender: "Fixture" };
    const invoke = vi.fn(async () => ({ items: [hit], more: false }));
    let finishGrant!: (grant: { connected: boolean; read: boolean }) => void;
    const grant = new Promise<{ connected: boolean; read: boolean }>(resolve => { finishGrant = resolve; });
    const gmail = vi.fn(async (request: Record<string, unknown>) => {
      switch (request.kind) {
        case "cachedLabels": return [];
        case "cachedBody": return null;
        case "status": return grant;
        case "read": return { plainText: "Downloaded fixture body" };
        default: throw Error("Unexpected Gmail request");
      }
    });
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    try {
      const props = { accounts: [first, second], current: first.id, observedReadAccess, active: true,
        invoke: invoke as Invoke, gmail: gmail as Invoke, autoDownloadMessageBody: true };
      const view = render(<CachedMailSearch {...props} />);
      fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
      fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "invoice" } });
      fireEvent.click(screen.getByRole("button", { name: "Search" }));
      fireEvent.click(await screen.findByRole("button", { name: /Cached search match/ }));
      await waitFor(() => expect(gmail).toHaveBeenCalledWith({ kind: "status", accountId: second.id }));
      if (change === "inactive view") view.rerender(<CachedMailSearch {...props} active={false} />);
      if (change === "disabled setting") view.rerender(<CachedMailSearch {...props} autoDownloadMessageBody={false} />);
      if (change === "revoked grant") view.rerender(<CachedMailSearch {...props} observedReadAccess={new Map([[second.id, false]])} />);
      if (change === "offline device") online.mockReturnValue(false);
      await act(async () => { finishGrant({ connected: true, read: true }); });
      const providerReads = gmail.mock.calls.filter(([request]) => request.kind === "read");
      if (change === "unchanged access") {
        expect(providerReads).toEqual([[{ kind: "read", accountId: second.id, id: hit.id }]]);
        expect(await screen.findByText("Downloaded fixture body")).toBeTruthy();
      } else {
        expect(providerReads).toEqual([]);
        expect(screen.getByRole("button", { name: "Download message body" })).toBeTruthy();
      }
    } finally {
      online.mockRestore();
    }
  },
);

it.each(["gmail", "alibaba"] as const)("keeps %s cached previews above the body and saves the chosen part only on request", async provider => {
  setLocale("en");
  const gmail = provider === "gmail";
  const account = { id: "a", address: "first@example.test", provider };
  const hit = { ...firstHit, provider, epoch: gmail ? null : 7, folder: gmail ? null : "Archive" };
  const local = vi.fn(async () => ({ items: [hit], more: false }));
  const transport = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "cachedLabels" || request.kind === "cachedFolders") return [];
    if (request.kind === "cachedBody") return {
      text: "Long message body", plainText: "Long message body",
      attachments: ["first", "second"].map((selection, id) => ({ id, name: "invoice.txt", selection, size: 1048576 })),
    };
    if (request.kind === "downloadAttachment") return request.preview ? { kind: "invalid" } : { saved: true };
    throw Error("Unexpected request");
  });
  render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={[account]} current="a" invoke={local as Invoke}
    gmail={gmail ? transport as Invoke : undefined} alibaba={gmail ? undefined : transport as Invoke} />);
  fireEvent.change(screen.getByLabelText("Search cached mail"), {target: {value: "fixture"}});
  fireEvent.click(screen.getByRole("button", {name: "Search"}));
  fireEvent.click(await screen.findByRole("button", {name: /First fixture/}));
  const heading = await screen.findByRole("heading", {name: "Attachments"});
  expect(heading.compareDocumentPosition(screen.getByText("Long message body")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByRole("button", {name: "Back to attachments"}));
  expect(document.activeElement).toBe(heading);
  const operations = () => transport.mock.calls.map(([request]) => request).filter(request => request.kind === "downloadAttachment");
  expect(operations()).toEqual([]);
  fireEvent.click(screen.getByRole("button", {name: "Preview attachment invoice.txt · 2 of 2"}));
  await screen.findByText("Could not preview this attachment. You can still save it.");
  const ref = gmail ? {accountId: "a", id: "42"} : {accountId: "a", folder: "Archive", uid: 42, uidValidity: 7};
  const selected = {kind: "downloadAttachment", ...ref, part: 1, selection: "second"};
  expect(operations()).toEqual([{...selected, preview: true, requestId: expect.any(String)}]);
  fireEvent.click(screen.getByRole("button", {name: "Download attachment invoice.txt · 2 of 2"}));
  await screen.findByText("Attachment saved.");
  expect(operations()).toEqual([{...selected, preview: true, requestId: expect.any(String)}, selected]);
});

it.each(["gmail", "alibaba"])("serializes read changes for a reopened %s result across reconnect", async provider => {
  setLocale("en");
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  try {
    const items = [firstHit, secondHit].map(hit => ({ ...hit, provider, unread: true, epoch: provider === "gmail" ? null : 71 }));
    const accounts = items.map(({ account: id, address }) => ({ id, address, provider }));
    const local = vi.fn().mockResolvedValue({ items, more: false });
    const writes: unknown[] = [];
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const remote = vi.fn(async (request: Record<string, unknown>) => {
      if (request.kind === "cachedBody") return { plainText: "Saved", text: "Saved" };
      if (request.kind === "status") return { connected: true, modify: true };
      if (request.kind === "credentialStatus") return { enabled: true, configured: true };
      if (request.kind !== "modifyMessages" && request.kind !== "setRead") return [];
      writes.push(request.accountId);
      if (writes.length === 1) await pending;
      return { completed: [provider === "gmail" ? "42" : 42], incomplete: [], unknown: [] };
    });
    render(<CachedMailSearch observedReadAccess={observedReadAccess} accounts={accounts} current="a"
      invoke={local as Invoke} gmail={remote as Invoke} alibaba={remote as Invoke} />);
    fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "fixture" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const open = async (name: RegExp) => {
      fireEvent.click(await screen.findByRole("button", { name }));
      return screen.findByRole("button", { name: "Mark as read" });
    };
    fireEvent.click(await open(/First fixture/));
    await waitFor(() => expect(writes).toEqual(["a"]));
    online.mockReturnValue(false);
    fireEvent(window, new Event("offline"));
    const other = await open(/Second fixture/);
    fireEvent.click(other);
    expect(writes).toEqual(["a"]);
    online.mockReturnValue(true);
    fireEvent(window, new Event("online"));
    fireEvent.click(other);
    await screen.findByRole("button", { name: "Mark as unread" });
    const reopened = await open(/First fixture/);
    await act(async () => fireEvent.click(reopened));
    expect(writes).toEqual(["a", "b"]);
    expect(reopened.getAttribute("aria-busy")).toBe("true");
    await act(async () => finish());
    expect(screen.getAllByText("Read")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Mark as unread" }));
    await waitFor(() => expect(screen.getAllByText("Unread")).toHaveLength(2));
    expect(writes).toEqual(["a", "b", "a"]);
  } finally {
    online.mockRestore();
  }
});
