import {act,cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {Mail,type Invoke} from "./index";
import { AlibabaInbox } from "./AlibabaInbox";
import {setLocale} from "@zicode/studio-sdk";
afterEach(()=>{cleanup();vi.restoreAllMocks()});
const summary={uid:30,subject:"Inbox fixture",sender:"from@example.test",replyTo:"reply@example.test"};
function setup(provider="alibaba",initiallyConfigured=true,backlog=0,archiveBody?:string,openMailLink?: (url: string) => Promise<void>){
  setLocale("en");let configured=initiallyConfigured,delivery:string|null=null;
  let draft={id:"draft",revision:2,subject:"Prepared",recipient:"receiver@example.test",body:"Draft body "+"x".repeat(480)+"<img src=fixture>"};
  const local=vi.fn(async (r:Record<string,unknown>)=>{
    if(r.kind==="accounts")return [{id:"a",address:"me@example.test",provider}];
    if(r.kind==="drafts")return [draft];throw Error("unexpected local write");
  });
  const remote=vi.fn(async (r:Record<string,unknown>): Promise<unknown> =>{
    expect(r.accountId).toBe("a");
    switch(r.kind){
    case "credentialStatus":return {enabled:true,configured};
    case "setPassword":configured=true;return {configured};
    case "forgetPassword":configured=false;return {configured};
    case "cachedFolders":return [{id:"Archive",name:"Archive"}];
    case "cachedPage":return {uidValidity:7,messages:[r.folder==="Archive"?{...summary,subject:"Archive fixture"}:summary],next:null};
    case "catchUp":return --backlog>0;
    case "sync":return r.cursor
      ?{uidValidity:7,messages:[{...summary,uid:10,subject:"Older fixture"}],next:null}
      :{uidValidity:7,messages:[summary],pending:backlog>0,next:{uidValidity:7,before:30}};
    case "cachedBody":if(archiveBody && r.folder==="Archive")return {summary,text:archiveBody};throw Error("mail_cache_empty");
    case "read":return {summary,text:"<img src='https://invalid.test/x'>"};
    case "replyDraft":draft={id:"reply",revision:1,subject:"Re: Inbox fixture",recipient:summary.replyTo,body:""};return draft;
    case "delivery":return {status:delivery};
    case "send":expect(r).toMatchObject({draftId:"draft",revision:2,confirmed:true});delivery="unknown";return {status:delivery};
    default:throw Error("unexpected remote operation");
    }
  });
  const view=render(<Mail invoke={local as Invoke} transport={remote as Invoke} openMailLink={openMailLink}/>);
  return {remote,local,view,kinds:()=>remote.mock.calls.map(c=>c[0].kind)};
}
const button=(name:string)=>screen.getByRole("button",{name});

it("reviews a plain-text link from the Alibaba cache without visiting its destination before confirmation", async () => {
  const open = vi.fn(async (_url: string) => {});
  const { kinds } = setup("alibaba", true, 0,
    "See (https://example.test/story). file:///C:/secret https://name:secret@bad.invalid/path", open);
  const folder = await screen.findByLabelText("IMAP folder");
  await screen.findByText("Inbox fixture");
  fireEvent.change(folder, { target: { value: "Archive" } });
  fireEvent.click(await screen.findByRole("button", { name: /Archive fixture/ }));
  const link = await screen.findByRole("button", { name: "https://example.test/story" });
  expect(screen.queryByRole("button", { name: /secret/ })).toBeNull();
  expect(link.tabIndex).toBe(0);
  fireEvent.click(link);
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("example.test")).toBeTruthy();
  expect(dialog.queryByText("The link text differs from the destination.")).toBeNull();
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Open in Studio browser" }));
  expect(open).toHaveBeenCalledExactlyOnceWith("https://example.test/story");
  expect(kinds()).not.toContain("read");
  expect(kinds()).not.toContain("send");
});

it("uses advertised IMAP move support and the declared Trash, with scoped rereads after partial failure", async () => {
  setLocale("en");
  const other = { ...summary, uid: 20, subject: "Second fixture", unread: true };
  const first = { ...summary, unread: true, hasAttachments: true };
  const folders = [
    { id: "server-archive", name: "Server archive", specialUse: "archive", moveSupported: true },
    { id: "server-bin", name: "Wastebasket", specialUse: "trash", moveSupported: true },
    { id: "Project", name: "Project", moveSupported: true },
  ];
  let rows = [first, other];
  let writable = true;
  const local = vi.fn(async (request: Record<string, unknown>) => request.kind === "accounts"
    ? ["a", "b"].map(id => ({ id, address: `${id}@example.test`, provider: "alibaba" }))
    : []);
  const transport = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedFolders": return folders;
      case "cachedPage": return { uidValidity: 7, messages: request.accountId === "a" ? rows : [first], next: null };
      case "cachedBody": return { summary: first, text: "Saved body" };
      case "forwardDraft": return { id: "new-forward", revision: 1, subject: "Fwd: Inbox fixture", recipient: "", body: "> Saved body" };
      case "delivery": return { status: null };
      case "setRead":
        rows = rows.map(row => (request.uids as number[]).includes(row.uid) ? { ...row, unread: !request.read } : row);
        return { completed: request.uids, incomplete: [], unknown: [], error: null };
      case "moveMessages":
        if (!writable) throw Error("mail_move_unsupported");
        rows = rows.filter(row => row.uid !== 20);
        return { completed: [], incomplete: [30], unknown: [20], error: "mail_move_uncertain" };
      case "sync":
        throw Error("mail_connect");
      case "trashMessages":
        rows = [];
        return { completed: [30], incomplete: [], unknown: [], error: null };
      default: throw Error("unexpected request");
    }
  });
  render(<Mail invoke={local as Invoke} transport={transport as Invoke} />);
  const firstRow = await screen.findByRole("button", { name: /Inbox fixture/ });
  expect(within(firstRow).getByText("Has attachments")).toBeTruthy();
  fireEvent.click(firstRow);
  await screen.findByText("Saved body");
  fireEvent.click(button("Forward email"));
  await waitFor(() => expect(screen.getByLabelText("Message body")).toHaveProperty("value", "> Saved body"));
  expect(transport).toHaveBeenCalledWith({ kind: "forwardDraft", accountId: "a", uidValidity: 7, uid: 30 });
  const select = (subject: string) => fireEvent.click(screen.getByRole("checkbox", { name: `Select message: ${subject}` }));
  const batch = (count: number) => within(screen.getByRole("region", { name: `Selected messages: ${count}` }));
  select("Inbox fixture");
  fireEvent.click(batch(1).getByRole("button", { name: "Mark as read" }));
  await waitFor(() => expect(within(firstRow).getByText("Read")).toBeTruthy());
  fireEvent.click(within(screen.getByRole("region", { name: "Manage this message" })).getByRole("button", { name: "Mark as unread" }));
  await waitFor(() => expect(within(firstRow).getByText("Unread")).toBeTruthy());
  expect(within(screen.getByRole("article", { name: "Selected message" })).getByText("Unread")).toBeTruthy();
  expect(transport).toHaveBeenCalledWith({ kind: "setRead", accountId: "a", folder: "INBOX", uidValidity: 7, uids: [30], read: false });
  select("Second fixture"); select("Inbox fixture");
  fireEvent.click(batch(2).getByRole("button", { name: "Archive messages" }));
  await screen.findByText(/Completed: 0; not completed: 1; unknown: 1/);
  expect(transport).toHaveBeenCalledWith({
    kind: "moveMessages", accountId: "a", folder: "INBOX", uidValidity: 7, uids: [20, 30], targetFolder: "server-archive",
  });
  expect(screen.queryByRole("button", { name: /Second fixture/ })).toBeNull();
  expect(transport.mock.calls.filter(([request]) => request.kind === "moveMessages")).toHaveLength(1);

  writable = false;
  select("Inbox fixture");
  fireEvent.change(batch(1).getByRole("combobox", { name: "Move to folder" }), { target: { value: "Project" } });
  await screen.findByText("The IMAP server does not advertise message moves.");
  expect(transport).toHaveBeenCalledWith({
    kind: "moveMessages", accountId: "a", folder: "INBOX", uidValidity: 7, uids: [30], targetFolder: "Project",
  });
  select("Inbox fixture");
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  await act(async () => fireEvent.click(batch(1).getByRole("button", { name: "Move to Trash" })));
  expect(transport.mock.calls.some(([request]) => request.kind === "trashMessages")).toBe(false);
  fireEvent.click(batch(1).getByRole("button", { name: "Move to Trash" }));
  await screen.findByText("No messages on this page.");
  expect(confirm).toHaveBeenCalledWith("Move 1 message(s) to Trash?");
  expect(transport).toHaveBeenCalledWith({ kind: "trashMessages", accountId: "a", folder: "INBOX", uidValidity: 7, uids: [30] });
  fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: "b" } });
  const sameUid = await screen.findByRole("checkbox", { name: "Select message: Inbox fixture" });
  expect(sameUid).toHaveProperty("checked", false);
  expect(transport.mock.calls.some(([request]) => request.kind === "send")).toBe(false);
});

it("recognizes a legacy Archive but does not guess IMAP Trash from its display name", async () => {
  setLocale("en");
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "credentialStatus") return { enabled: true, configured: true };
    if (request.kind === "moveMessages") return { completed: [30], incomplete: [], unknown: [] };
    if (request.kind === "cachedFolders") return [
      { id: "Trash", name: "Trash", moveSupported: true },
      { id: "LegacyArchive", name: "归档", moveSupported: true },
    ];
    if (request.kind === "cachedPage") return { uidValidity: 7, messages: [summary], next: null };
    throw Error("unexpected request");
  });
  render(<AlibabaInbox id="a" folder="INBOX" invoke={remote as Invoke} setFolder={vi.fn()} discard={() => true}
    onReply={vi.fn()} onConfigured={vi.fn()} onBusy={vi.fn()} />);
  fireEvent.click(await screen.findByRole("checkbox", { name: "Select message: Inbox fixture" }));
  expect(screen.queryByText("The IMAP server has not declared an available Trash folder.")).toBeNull();
  expect(button("Archive messages")).toHaveProperty("disabled", false);
  const trash = button("Move to Trash");
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  fireEvent.click(trash);
  const choose = screen.getByRole("combobox", { name: "Choose a Trash folder for this move" });
  expect(choose).toHaveProperty("value", "");
  const select = () => fireEvent.change(choose, { target: { value: "Trash" } });
  await act(async () => { select(); });
  expect(confirm).toHaveBeenCalledWith("Move 1 message(s) to “Trash” as Trash?");
  expect(remote.mock.calls.some(([r]) => r.kind === "moveMessages")).toBe(false);
  await act(async () => { select(); });
  expect(remote).toHaveBeenCalledWith({ kind: "moveMessages", accountId: "a", folder: "INBOX",
    uidValidity: 7, uids: [30], targetFolder: "Trash" });
  expect(remote.mock.calls.some(([r]) => r.kind === "trashMessages")).toBe(false);
});

it("shows saved Alibaba headers without carrying metadata across equal folder UIDs", async () => {
  setLocale("en");
  const actual = {
    ...summary, senderName: "Shipping", sentAtMs: Date.parse("2026-12-10T05:00:00Z"),
    to: "Operations <ops@example.test>", cc: "archive@example.test",
  };
  const legacy = { ...summary, subject: "Legacy archive message" };
  const local = vi.fn(async (request: Record<string, unknown>) => request.kind === "accounts"
    ? [{ id: "a", address: "me@example.test", provider: "alibaba" }] : []);
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "credentialStatus") return { enabled: true, configured: false };
    if (request.kind === "cachedFolders") return [{ id: "Archive", name: "Archive" }];
    if (request.kind === "cachedPage") return { uidValidity: 7, messages: [request.folder === "Archive" ? legacy : actual], next: null };
    if (request.kind === "cachedBody") return { summary: request.folder === "Archive" ? legacy : actual, text: "Saved body" };
    throw Error("Unexpected request");
  });
  render(<Mail invoke={local as Invoke} transport={remote as Invoke} />);
  const row = await screen.findByRole("button", { name: /Inbox fixture/ });
  expect(within(row).getByText("Shipping <from@example.test>")).toBeTruthy();
  expect(row.querySelector("time")?.dateTime).toBe("2026-12-10T05:00:00.000Z");
  fireEvent.click(row);
  let reader = await screen.findByRole("article", { name: "Selected message" });
  expect(within(reader).getByText("Mail to").nextElementSibling?.textContent).toBe(actual.to);
  expect(within(reader).getByText("Mail cc").nextElementSibling?.textContent).toBe(actual.cc);
  await within(reader).findByText("Saved body");
  fireEvent.click(screen.getByRole("button", { name: "Archive" }));
  fireEvent.click(await screen.findByRole("button", { name: /Legacy archive message/ }));
  reader = await screen.findByRole("article", { name: "Selected message" });
  const reading = within(reader);
  expect(reading.getByRole("heading", { name: legacy.subject })).toBeTruthy();
  expect(reading.getByText("Mail from").nextElementSibling?.textContent).toBe(legacy.sender);
  expect(reading.queryByText("Mail to")).toBeNull();
  expect(reading.queryByText("Mail cc")).toBeNull();
  expect(reader.querySelector("time")).toBeNull();
  await reading.findByText("Saved body");
  expect(remote.mock.calls.map(([request]) => request.kind)).not.toContain("read");
});

it("opens saved Alibaba folders and drafts while the first account's credential check is pending", async () => {
  setLocale("en");
  const archive = { ...summary, subject: "Saved Archive message" };
  let finish!: (status: {enabled: boolean; configured: boolean}) => void;
  const pending = new Promise<{enabled: boolean; configured: boolean}>(resolve => { finish = resolve; });
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return ["a", "b"].map(id => ({id, provider: "alibaba", address: `${id}@example.test`}));
    if (request.kind === "drafts") return request.account === "a"
      ? [{id: "draft", revision: 4, subject: "Offline saved draft", body: "Draft stored on this device", recipient: "to@example.test"}]
      : [];
    throw Error("Unexpected write");
  });
  const provider = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "credentialStatus") return request.accountId === "a" ? pending : {enabled: false, configured: false};
    if (request.kind === "cachedFolders") return request.accountId === "a" ? [{id: "Archive", name: "Saved Archive"}] : [];
    if (request.kind === "cachedPage") return {
      uidValidity: 7, next: null,
      messages: [request.accountId === "b" ? {...summary, subject: "Other account inbox"} : request.folder === "Archive" ? archive : summary],
    };
    if (request.kind === "cachedBody" && request.accountId === "a" && request.folder === "Archive") {
      return {summary: archive, text: "Archive body stored on this device", attachments: [{id: 0, name: "saved.pdf", size: 12}]};
    }
    if (request.kind === "delivery") return {status: null};
    throw Error("Unexpected network operation");
  });
  render(<Mail invoke={local as Invoke} transport={provider as Invoke}/>);
  await screen.findByRole("button", {name: /Inbox fixture/});
  expect(screen.getByText("Checking saved mail connection…")).toBeTruthy();
  expect(button("Refresh from server").matches(":disabled")).toBe(true);
  fireEvent.change(screen.getByLabelText("IMAP folder"), {target: {value: "Archive"}});
  fireEvent.click(await screen.findByRole("button", {name: /Saved Archive message/}));
  await screen.findByText("Archive body stored on this device");
  expect(button("Download attachment saved.pdf").getAttribute("aria-disabled")).toBe("true");
  await act(async () => fireEvent.click(button("Offline saved draft")));
  const review = await screen.findByRole("button", {name: "Review before sending"});
  expect(review.matches(":disabled")).toBe(true);
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "Draft stored on this device");

  const switchAccount = await screen.findByRole("combobox", {name: "Mail account"});
  fireEvent.change(switchAccount, {target: {value: "b"}});
  await screen.findByText("Other account inbox");
  const before = provider.mock.calls.length;
  await act(async () => finish({enabled: true, configured: true}));
  expect(screen.getByText("System credentials are disabled in this profile.")).toBeTruthy();
  expect(button("Refresh from server").matches(":disabled")).toBe(true);
  expect(screen.queryByText("Client password saved on this device.")).toBeNull();
  expect(provider.mock.calls).toHaveLength(before);
  expect(provider.mock.calls.map(([request]) => request).filter(request => request.kind === "cachedBody")).toEqual([
    {kind: "cachedBody", accountId: "a", folder: "Archive", uidValidity: 7, uid: 30},
  ]);
  expect(provider.mock.calls.every(([request]) => ["credentialStatus", "cachedFolders", "cachedPage", "cachedBody", "delivery"].includes(String(request.kind)))).toBe(true);
});

it.each([
  ["sync", "mail_password_missing", "Save an Alibaba Mail client password first."],
  ["catchUp", "mail_password_missing", "Save an Alibaba Mail client password first."],
  ["folders", "mail_vault_unavailable", "Windows credential storage is unavailable."],
  ["sync", "mail_credentials_disabled", "System credentials are disabled in this profile."],
] as const)("keeps cached Alibaba mail when %s loses local credentials (%s)", async (operation, failure, message) => {
  const a = setup();
  const initial = a.remote.getMockImplementation();
  if (!initial) throw Error("Missing transport fixture");
  const latest = { ...summary, uid: 31, subject: "Committed latest inbox message" };
  let unavailable = false;
  a.remote.mockImplementation(async request => {
    if (request.kind === "cachedBody") {
      return {summary, text: "Saved offline body", attachments: [{id: 0, name: "saved.pdf", size: 12}]};
    }
    if (unavailable && request.kind === operation) throw Error(failure);
    if (request.kind === "sync" && unavailable && operation === "catchUp") {
      return {uidValidity: 7, messages: [latest, summary], next: null, pending: true};
    }
    if (request.kind === "setPassword") unavailable = false;
    return initial(request);
  });
  fireEvent.click(await screen.findByRole("button", {name: /Inbox fixture/}));
  await screen.findByText("Saved offline body");
  await act(async () => fireEvent.click(button("Prepared")));
  const review = await screen.findByRole("button", {name: "Review before sending"});
  await waitFor(() => expect(review.matches(":disabled")).toBe(false));
  const connection = within(screen.getByRole("group", {name: "Mail connection"}));
  unavailable = true;
  fireEvent.click(button(operation === "folders" ? "Refresh folder list" : "Refresh from server"));
  expect((await connection.findByRole("alert")).textContent).toBe(message);
  expect(screen.getByText("Saved offline body")).toBeTruthy();
  expect(button("Download attachment saved.pdf").getAttribute("aria-disabled")).toBe("true");
  expect(button("Refresh from server").matches(":disabled")).toBe(true);
  expect(review.matches(":disabled")).toBe(true);
  expect(screen.getByLabelText("Recipient")).toHaveProperty("value", "receiver@example.test");
  if (operation === "catchUp") {
    expect(screen.getByText(latest.subject)).toBeTruthy();
    expect(screen.getByText("Newer messages were refreshed. Some older messages could not be synced. Refresh from server to try again.")).toBeTruthy();
  }

  const beforeRecovery = a.kinds().length;
  if (failure === "mail_password_missing") {
    fireEvent.change(connection.getByLabelText("Client password"), {target: {value: "synthetic replacement"}});
    fireEvent.click(button("Save client password"));
  } else {
    unavailable = false;
    fireEvent.click(connection.getByRole("button", {name: "Retry"}));
  }
  await connection.findByText("Client password saved on this device.");
  expect(connection.queryByRole("alert")).toBeNull();
  expect(screen.getByText("Saved offline body")).toBeTruthy();
  expect(button("Download attachment saved.pdf").getAttribute("aria-disabled")).toBeNull();
  await waitFor(() => expect(review.matches(":disabled")).toBe(false));
  expect(a.kinds().slice(beforeRecovery)).toEqual([failure === "mail_password_missing" ? "setPassword" : "credentialStatus"]);
  expect(a.kinds()).not.toContain("send");
});

it.each(["sync", "folders", "read", "catchUp"] as const)(
  "retains cached mail and marks only IMAP as rejected after %s denies the client password",
  async operation => {
    const a = setup();
    await screen.findByRole("button", {name: /Inbox fixture/});
    const initial = a.remote.getMockImplementation();
    if (!initial) throw Error("Missing transport fixture");
    let denied = false;
    a.remote.mockImplementation(async request => {
      if (request.kind === "cachedBody") {
        if (operation === "read") throw Error("mail_cache_empty");
        return {summary, text: "Saved offline body", attachments: [{id: 0, name: "saved.pdf", size: 12}]};
      }
      if (request.kind === "sync" && operation === "catchUp" && !denied)
        return {uidValidity: 7, messages: [{...summary, subject: "Committed latest message"}], next: null, pending: true};
      if (request.kind === operation && !denied) {
        denied = true;
        throw Error("mail_client_password_or_admin_policy");
      }
      return initial(request);
    });
    fireEvent.click(screen.getByRole("button", {name: /Inbox fixture/}));
    if (operation === "read") {
      fireEvent.click(await screen.findByRole("button", {name: "Download message body"}));
    } else {
      await screen.findByText("Saved offline body");
      fireEvent.click(button(operation === "folders" ? "Refresh folder list" : "Refresh from server"));
    }
    await screen.findAllByText("Sign-in was refused. Check the client password and your administrator’s IMAP permissions.");
    await waitFor(() => expect(button("Refresh from server").matches(":disabled")).toBe(false));
    expect(button("Refresh folder list").matches(":disabled")).toBe(true);
    if (operation !== "read") {
      expect(screen.getByText("Saved offline body")).toBeTruthy();
      expect(screen.getByRole("button", {name: "Download attachment saved.pdf"}).getAttribute("aria-disabled")).toBe("true");
    }
    if (operation === "catchUp") {
      expect(screen.getByRole("button", {name: /Committed latest message/})).toBeTruthy();
      expect(screen.getByText("Newer messages were refreshed. Some older messages could not be synced. Refresh from server to try again.")).toBeTruthy();
    }
    fireEvent.click(button("Prepared"));
    const review = await screen.findByRole("button", {name: "Review before sending"});
    await waitFor(() => expect(review.matches(":disabled")).toBe(false));
    fireEvent.click(button("Refresh from server"));
    await waitFor(() => expect(button("Refresh folder list").matches(":disabled")).toBe(false));
  },
);
it.each(["automatic body read", "attachment refresh"] as const)(
  "keeps the saved draft and stops online reading when %s loses IMAP access",
  async operation => {
    const a = setup();
    await screen.findByRole("button", {name: /Inbox fixture/});
    const initial = a.remote.getMockImplementation();
    if (!initial) throw Error("Missing transport fixture");
    a.remote.mockImplementation(async request => {
      if (request.kind === "cachedBody") {
        if (operation === "automatic body read") throw Error("mail_cache_empty");
        return {summary, text: "Saved offline body", attachments: [{id: 0, name: "saved.pdf", size: 12}]};
      }
      if (request.kind === "downloadAttachment") throw Error("mail_attachment_changed");
      if (request.kind === "read") throw Error("mail_client_password_or_admin_policy");
      return initial(request);
    });
    if (operation === "automatic body read") {
      fireEvent.click(button("Refresh from server"));
      await waitFor(() => expect(screen.getByRole("button", { name: "Refresh from server" }).getAttribute("aria-busy")).toBe("false"));
    }
    fireEvent.click(screen.getByRole("button", {name: /Inbox fixture/}));
    if (operation === "attachment refresh") {
      fireEvent.click(await screen.findByRole("button", {name: "Download attachment saved.pdf"}));
      fireEvent.click(await screen.findByRole("button", {name: "Refresh message for attachments"}));
    }
    await screen.findAllByText("Sign-in was refused. Check the client password and your administrator’s IMAP permissions.");
    await waitFor(() => expect(button("Refresh from server").matches(":disabled")).toBe(false));
    expect(button("Refresh folder list").matches(":disabled")).toBe(true);
    if (operation === "attachment refresh") {
      expect(screen.getByText("Saved offline body")).toBeTruthy();
      expect(button("Refresh message for attachments").matches(":disabled")).toBe(true);
    }
    fireEvent.click(button("Prepared"));
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Recipient").value).toBe("receiver@example.test"));
  },
);

it("recovers stale Alibaba inbox attachments without losing the open message", async () => {
  const a = setup();
  const initial = a.remote.getMockImplementation();
  if (!initial) throw Error("Missing transport fixture");
  const original = { ...summary, subject: "Archive fixture" };
  const ref = { accountId: "a", folder: "Archive", uidValidity: 7, uid: summary.uid };
  let reads = 0;
  a.remote.mockImplementation(async request => {
    if (request.kind === "cachedBody") {
      expect(request).toEqual({ kind: "cachedBody", ...ref });
      return { summary: original, text: "Existing archived body", attachments: [{ id: 0, name: "old.txt", size: 8 }] };
    }
    if (request.kind === "sync") return { uidValidity: 7, messages: [original], next: null };
    if (request.kind === "read") {
      expect(request).toEqual({ kind: "read", ...ref });
      if (++reads === 1) throw Error("mail_connect");
      return { summary: original, text: "Refreshed archived body", attachments: [{ id: 2, name: "new.txt", size: 12 }] };
    }
    if (request.kind === "downloadAttachment") {
      if (request.part === 0) throw Error("mail_attachment_changed");
      return { saved: true };
    }
    return initial(request);
  });

  await screen.findByText("Inbox fixture");
  fireEvent.change(screen.getByLabelText("IMAP folder"), { target: { value: "Archive" } });
  const message = await screen.findByRole("button", { name: /Archive fixture/ });
  fireEvent.click(message);
  const reading = within(await screen.findByRole("article", { name: "Selected message" }));
  const old = await reading.findByRole("button", { name: "Download attachment old.txt" });
  fireEvent.click(old);
  const refresh = await reading.findByRole("button", { name: "Refresh message for attachments" });
  expect(reading.getByText("The message changed. Refresh it before downloading attachments.")).toBeTruthy();
  expect(old.getAttribute("aria-disabled")).toBe("true");

  fireEvent.click(button("Refresh from server"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh from server" }).getAttribute("aria-busy")).toBe("false"));
  expect(reads).toBe(0);
  fireEvent.click(message);
  fireEvent.click(old);
  expect(a.kinds().filter(kind => kind === "cachedBody")).toHaveLength(1);
  expect(a.kinds().filter(kind => kind === "downloadAttachment")).toHaveLength(1);
  expect(reading.getByText("Existing archived body")).toBeTruthy();

  fireEvent.click(refresh);
  await screen.findByText("Could not connect to the mail server. Your local data is unchanged.");
  expect(reading.getByText("Existing archived body")).toBeTruthy();
  expect(old.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(refresh);
  const replacement = await reading.findByRole("button", { name: "Download attachment new.txt" });
  expect(reading.getByText("Refreshed archived body")).toBeTruthy();
  expect(reading.queryByRole("button", { name: "Download attachment old.txt" })).toBeNull();
  expect(a.kinds().filter(kind => kind === "downloadAttachment")).toHaveLength(1);
  fireEvent.click(replacement);
  await reading.findByText("Attachment saved.");
  expect(a.remote.mock.calls.map(([request]) => request).filter(request => request.kind === "downloadAttachment")).toEqual([
    { kind: "downloadAttachment", ...ref, part: 0 },
    { kind: "downloadAttachment", ...ref, part: 2 },
  ]);
});

it("ignores an old Alibaba attachment rejection after opening the same UID in another folder", async () => {
  const a = setup();
  const initial = a.remote.getMockImplementation();
  if (!initial) throw Error("Missing transport fixture");
  let rejectOld!: (reason: Error) => void;
  a.remote.mockImplementation(async request => {
    if (request.kind === "cachedBody") {
      return { summary, text: `${request.folder ?? "Inbox"} body`, attachments: [{ id: 0, name: "same.txt", size: 8 }] };
    }
    if (request.kind === "downloadAttachment") {
      if (request.folder === "Archive") return { saved: true };
      return new Promise((_, reject) => { rejectOld = reject; });
    }
    return initial(request);
  });
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Download attachment same.txt" }));
  fireEvent.change(screen.getByLabelText("IMAP folder"), { target: { value: "Archive" } });
  fireEvent.click(await screen.findByRole("button", { name: /Archive fixture/ }));
  await screen.findByText("Archive body");
  await act(async () => rejectOld(Error("mail_attachment_changed")));
  expect(screen.queryByRole("button", { name: "Refresh message for attachments" })).toBeNull();
  const current = button("Download attachment same.txt");
  expect(current.getAttribute("aria-disabled")).toBeNull();
  fireEvent.click(current);
  await screen.findByText("Attachment saved.");
  expect(a.remote).toHaveBeenLastCalledWith({ kind: "downloadAttachment", accountId: "a", folder: "Archive", uidValidity: 7, uid: 30, part: 0 });
});

it.each([
  { folder: "INBOX", subject: "Inbox fixture" },
  { folder: "Archive", subject: "Archive fixture" },
])("keeps reading the same message when refreshing the offline $folder", async ({ folder, subject }) => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const refresh = "Refresh saved messages";
  const a = setup("alibaba", false);
  const initial = a.remote.getMockImplementation();
  if (!initial) throw Error("Missing transport fixture");
  const folderArg = folder === "INBOX" ? {} : { folder };
  const open = { ...summary, subject };
  let snapshot: { title: string; uidValidity: number } | undefined;
  a.remote.mockImplementation(request => {
    if (request.kind === "cachedPage" && snapshot) {
      expect(request).toEqual({ kind: "cachedPage", accountId: "a", cursor: null, limit: 20, ...folderArg });
      return Promise.resolve({ ...snapshot, messages: [{ ...open, subject: snapshot.title }], next: null });
    }
    if (request.kind === "cachedBody") {
      expect(request).toEqual({ kind: "cachedBody", accountId: "a", uidValidity: 7, uid: open.uid, ...folderArg });
      return Promise.resolve({ summary: open, text: "Body already saved", attachments: [{ id: 0, name: "fixture.txt", size: 8 }] });
    }
    return initial(request);
  });

  await screen.findByText("Inbox fixture");
  if (folder !== "INBOX") fireEvent.change(screen.getByLabelText("IMAP folder"), { target: { value: folder } });
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(subject) }));
  await screen.findByText("Body already saved");

  snapshot = { title: "Fresh cached subject", uidValidity: 7 };
  fireEvent.click(button(refresh));
  const updated = await screen.findByRole("button", { name: /Fresh cached subject/ });
  expect(updated.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("Body already saved")).toBeTruthy();
  expect(button("Download attachment fixture.txt")).toBeTruthy();

  snapshot = { title: "Same UID in a newer cache", uidValidity: 8 };
  fireEvent.click(button(refresh));
  const newer = await screen.findByRole("button", { name: /Same UID in a newer cache/ });
  expect(newer.getAttribute("aria-pressed")).toBe("false");
  expect(screen.queryByText("Body already saved")).toBeNull();
  expect(a.kinds().filter(kind => kind === "cachedBody")).toHaveLength(1);
  expect(a.kinds().some(kind => kind === "sync" || kind === "read")).toBe(false);
});

it.each([
  { cacheError: "mail_cache_empty", action: "Download message body", requestKind: "read" },
  { cacheError: "mail_storage", action: "Try again", requestKind: "cachedBody" },
])("keeps $action available after refreshing the same offline message", async ({ cacheError, action, requestKind }) => {
  const a = setup("alibaba", true);
  const initial = a.remote.getMockImplementation();
  if (!initial) throw Error("Missing transport fixture");
  const cachedHeader = { ...summary, subject: "Refreshed cached header" };
  let refreshed = false;
  let cachedReads = 0;
  a.remote.mockImplementation(async request => {
    if (request.kind === "cachedPage" && refreshed) return { uidValidity: 7, messages: [cachedHeader], next: null };
    if (request.kind === "cachedBody") {
      if (cachedReads++ === 0) throw Error(cacheError);
      return { summary: cachedHeader, text: "Body after explicit recovery" };
    }
    if (request.kind === "read") return { summary: cachedHeader, text: "Body after explicit recovery" };
    return initial(request);
  });

  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  const reading = () => within(screen.getByRole("article", { name: "Selected message" }));
  await waitFor(() => expect(reading().getByRole("button", { name: action }).matches(":disabled")).toBe(false));
  const beforeRefresh = a.remote.mock.calls.length;
  refreshed = true;
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fireEvent(window, new Event("offline"));
  fireEvent.click(button("Refresh saved messages"));
  const updated = await screen.findByRole("button", { name: /Refreshed cached header/ });
  expect(updated.getAttribute("aria-pressed")).toBe("true");
  expect(a.kinds().slice(beforeRefresh)).toEqual(["cachedPage"]);

  fireEvent.click(reading().getByRole("button", { name: action }));
  await reading().findByText("Body after explicit recovery");
  expect(a.remote).toHaveBeenLastCalledWith({ kind: requestKind, accountId: "a", uidValidity: 7, uid: summary.uid });
});

it("explains why a clipped header cannot be used to create a reply", async () => {
  setLocale("en");
  const clipped = { ...summary, headerLimited: true };
  const read = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "credentialStatus": return { configured: true, enabled: true };
      case "cachedFolders": return [];
      case "cachedPage": return { uidValidity: 7, messages: [clipped], next: null };
      case "cachedBody": return { summary: clipped, text: "Clipped message body" };
      default: throw Error("unexpected operation");
    }
  });
  render(<AlibabaInbox id="a" folder="INBOX" setFolder={vi.fn()} invoke={read as Invoke}
    discard={() => true} onReply={vi.fn()} onConfigured={vi.fn()} onBusy={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  await screen.findByText("Clipped message body");
  expect(screen.getByText("Only part of the message header could be read. Reply is unavailable.")).toBeTruthy();
  const reply = button("Reply to email") as HTMLButtonElement;
  expect(reply.disabled).toBe(true);
  fireEvent.click(reply);
  expect(read.mock.calls.map(([request]) => request.kind)).not.toContain("replyDraft");
});
it("automatically finishes pending refresh pages without waiting for manual pagination",async()=>{
  const a=setup("alibaba",true,2);
  await screen.findByText("Inbox fixture");
  fireEvent.click(button("Refresh from server"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh from server" }).getAttribute("aria-busy")).toBe("false"));
  expect(a.kinds().filter(kind=>kind==="catchUp")).toHaveLength(2);
});
it.each(["mail_connect", "mail_tls", "mail_protocol", "mail_inbox_unavailable", "mail_list_failed"])(
  "keeps the committed first page visible after a catch-up %s error", async failure => {
  setLocale("en");
  const newer = { ...summary, uid: 52, subject: "Newly synced message" };
  const interrupted = "Newer messages were refreshed. Some older messages could not be synced. Refresh from server to try again.";
  let catchUpCalls = 0;
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "credentialStatus": return { configured: true, enabled: true };
      case "cachedFolders": return [];
      case "cachedPage": return { uidValidity: 7, messages: [summary], next: null };
      case "cachedBody": return { summary: newer, text: "Newly synced body" };
      case "sync": return { uidValidity: 7, messages: [newer], next: null, pending: true };
      case "catchUp": {
        if (++catchUpCalls === 1) throw Error(failure);
        return false;
      }
      default: throw Error("unexpected operation");
    }
  });
  render(<AlibabaInbox id="a" folder="INBOX" setFolder={vi.fn()} invoke={remote as Invoke}
    discard={() => true} onReply={vi.fn()} onConfigured={vi.fn()} onBusy={vi.fn()} />);
  await screen.findByRole("button", { name: /Inbox fixture/ });
  fireEvent.click(button("Refresh from server"));
  await screen.findByText(interrupted);
  fireEvent.click(await screen.findByRole("button", { name: /Newly synced message/ }));
  await screen.findByText("Newly synced body");
  expect(screen.getByText(interrupted)).toBeTruthy();
  expect(screen.queryByText(/local data is unchanged/)).toBeNull();
  expect(catchUpCalls).toBe(1);
  expect(remote.mock.calls.map(([request]) => request.kind)).not.toContain("read");
  fireEvent.click(button("Refresh from server"));
  await waitFor(() => expect(screen.queryByText(interrupted)).toBeNull());
  expect(catchUpCalls).toBe(2);
  expect(remote.mock.calls.filter(([request]) => request.kind === "catchUp").map(([request]) => request))
    .toEqual(Array(2).fill({ kind: "catchUp", accountId: "a", limit: 20 }));
});
it("does not show a committed page as current if the mailbox changed during catch-up", async () => {
  setLocale("en");
  const newer = { ...summary, uid: 52, subject: "Stale mailbox page" };
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "credentialStatus": return { configured: true, enabled: true };
      case "cachedFolders": return [];
      case "cachedPage": return { uidValidity: 7, messages: [summary], next: null };
      case "sync": return { uidValidity: 7, messages: [newer], next: null, pending: true };
      case "catchUp": throw Error("mail_inbox_changed");
      default: throw Error("unexpected operation");
    }
  });
  render(<AlibabaInbox id="a" folder="INBOX" setFolder={vi.fn()} invoke={remote as Invoke}
    discard={() => true} onReply={vi.fn()} onConfigured={vi.fn()} onBusy={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Refresh from server" }));
  await screen.findByText("The inbox changed. Refresh it before continuing.");
  expect(screen.queryByRole("button", { name: /Stale mailbox page/ })).toBeNull();
  expect(screen.getByRole("button", { name: /Inbox fixture/ })).toBeTruthy();
});
it("keeps the open message through a same-folder refresh and catch-up retry", async () => {
  setLocale("en");
  const titles = ["After successful refresh", "After interrupted catch-up", "After reconnecting", "Same UID in a new mailbox", "Another message remains"];
  const interrupted = "Newer messages were refreshed. Some older messages could not be synced. Refresh from server to try again.";
  let refreshes = 0;
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "credentialStatus": return { configured: true, enabled: true };
      case "cachedFolders": return [];
      case "cachedPage": return { uidValidity: 7, messages: [summary], next: null };
      case "cachedBody": return {
        summary,
        text: request.uidValidity === 7 ? "Cached invoice body" : "Different message body",
        attachments: [{ id: 0, name: "invoice.pdf", size: 18 }],
      };
      case "sync": {
        const step = refreshes++;
        const messages = [{ ...summary, subject: titles[step], uid: step === 4 ? summary.uid + 1 : summary.uid }];
        return { uidValidity: step >= 3 ? 8 : 7, messages, next: null, pending: step === 1 };
      }
      case "catchUp": throw Error("mail_connect");
      default: throw Error("unexpected operation");
    }
  });
  render(<AlibabaInbox id="a" folder="INBOX" setFolder={vi.fn()} invoke={remote as Invoke}
    discard={() => true} onReply={vi.fn()} onConfigured={vi.fn()} onBusy={vi.fn()}/>);
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  const reading = within(screen.getByRole("article", { name: "Selected message" }));
  await reading.findByText("Cached invoice body");
  const refresh = button("Refresh from server");
  for (const title of titles.slice(0, 3)) {
    fireEvent.click(refresh);
    const row = await screen.findByRole("button", { name: new RegExp(title) });
    expect(row.getAttribute("aria-pressed")).toBe("true");
    expect(reading.getByRole("heading", { name: title })).toBeTruthy();
    expect(reading.getByText("Cached invoice body")).toBeTruthy();
    expect(reading.getByRole("button", { name: "Download attachment invoice.pdf" })).toBeTruthy();
    expect(Boolean(screen.queryByText(interrupted))).toBe(title === titles[1]);
  }
  const cachedReads = () => remote.mock.calls.filter(([request]) => request.kind === "cachedBody");
  expect(cachedReads()).toHaveLength(1);
  fireEvent.click(refresh);
  const newMailbox = await screen.findByRole("button", { name: /Same UID in a new mailbox/ });
  expect(screen.queryByRole("article", { name: "Selected message" })).toBeNull();
  fireEvent.click(newMailbox);
  await screen.findByText("Different message body");
  fireEvent.click(refresh);
  await screen.findByRole("button", { name: /Another message remains/ });
  expect(screen.queryByRole("article", { name: "Selected message" })).toBeNull();
  expect(cachedReads().map(([request]) => request.uidValidity)).toEqual([7, 8]);
  expect(remote.mock.calls.some(([request]) => request.kind === "read")).toBe(false);
});

it("switches to an offline folder and reads the same UID in that folder",async()=>{
  const a=setup();
  const select=await screen.findByLabelText("IMAP folder");
  await screen.findByText("Inbox fixture");
  fireEvent.change(select,{target:{value:"Archive"}});
  fireEvent.click(await screen.findByRole("button",{name:/Archive fixture/}));
  expect(a.remote).toHaveBeenCalledWith({kind:"cachedBody",accountId:"a",folder:"Archive",uid:30,uidValidity:7});
  expect(screen.queryByText("Inbox fixture")).toBeNull();
  expect(a.kinds()).not.toContain("sync");
});
it("reads cached headers without network, paginates only on demand, and creates an offline reply",async()=>{
  const a=setup();await screen.findByRole("button",{name:/Inbox fixture/});
  expect(a.kinds()).toEqual(["cachedFolders","credentialStatus","cachedPage","cachedFolders"]);
  fireEvent.click(screen.getByRole("button",{name:/Inbox fixture/}));
  await screen.findByText(/not available offline/);
  expect(a.kinds()).not.toContain("read");
  fireEvent.click(button("Download message body"));await screen.findByText("<img src='https://invalid.test/x'>");
  fireEvent.click(button("Refresh from server"));await screen.findByRole("button",{name:"Load older messages"});
  fireEvent.click(button("Load older messages"));await screen.findByRole("button",{name:/Older fixture/});
  fireEvent.click(screen.getByRole("button",{name:/Inbox fixture/}));await screen.findByText("<img src='https://invalid.test/x'>");expect(document.querySelector("article img")).toBeNull();
  expect(a.kinds().filter(k=>k==="read")).toHaveLength(2);
  fireEvent.change(screen.getByLabelText("Message body"),{target:{value:"Keep editing"}});
  const confirm=vi.spyOn(window,"confirm").mockReturnValue(Promise.resolve(false) as unknown as boolean);
  await act(async()=>fireEvent.click(button("Reply to email")));expect(a.kinds()).not.toContain("replyDraft");
  confirm.mockReturnValue(true);fireEvent.click(button("Reply to email"));await waitFor(()=>expect((screen.getByLabelText("Recipient") as HTMLInputElement).value).toBe("reply@example.test"));
  expect(a.kinds()).not.toContain("send");
});
it("reviews the saved recipient and blocks resubmission after an unknown delivery outcome",async()=>{
  const a=setup();fireEvent.click(await screen.findByRole("button",{name:"Prepared"}));
  const review=await screen.findByRole("button",{name:"Review before sending"});
  await waitFor(()=>expect(review.matches(":disabled")).toBe(false));
  fireEvent.click(review);const confirmation=within(screen.getByRole("region",{name:"Confirm sending email"}));expect(confirmation.getByText("receiver@example.test")).toBeTruthy();expect(confirmation.getByText("me@example.test")).toBeTruthy();
  const preview=within(confirmation.getByRole("region",{name:"Message body preview"}));expect(preview.getByText(/^Draft body/).textContent?.endsWith("…")).toBe(true);
  fireEvent.click(preview.getByRole("button",{name:"Show full message body"}));expect(preview.getByText(/^Draft body/).textContent).toBe("Draft body "+"x".repeat(480)+"<img src=fixture>");expect(document.querySelector(".mail-send-review img")).toBeNull();
  fireEvent.click(button("Cancel"));expect(a.kinds()).not.toContain("send");
  fireEvent.click(review);fireEvent.click(button("Confirm and send email"));
  await screen.findByText(/Delivery is unknown/);
  expect(screen.queryByRole("button",{name:"Confirm and send email"})).toBeNull();
  fireEvent.click(button("New draft"));fireEvent.click(button("Prepared"));await screen.findByText(/Delivery is unknown/);
  expect(a.kinds().filter(k=>k==="send")).toHaveLength(1);
});
it("saves client credentials explicitly and hides provider actions for a Gmail draft",async()=>{
  const a=setup("alibaba",false);await screen.findByRole("button",{name:/Inbox fixture/});
  const secret=screen.getByLabelText("Client password") as HTMLInputElement;
  fireEvent.change(secret,{target:{value:"synthetic-only"}});expect(a.kinds()).not.toContain("setPassword");
  fireEvent.click(button("Save client password"));await screen.findByText(/Client password saved/);expect(secret.value).toBe("");
  const confirm=vi.spyOn(window,"confirm").mockReturnValue(Promise.resolve(false) as unknown as boolean);
  await act(async()=>fireEvent.click(button("Remove client password")));expect(a.kinds()).not.toContain("forgetPassword");
  confirm.mockReturnValue(true);fireEvent.click(button("Remove client password"));await waitFor(()=>expect(button("Refresh from server").matches(":disabled")).toBe(true));
  a.view.unmount();const gmail=setup("gmail");await screen.findByRole("button",{name:"Prepared"});
  expect(gmail.kinds()).toHaveLength(0);expect(screen.queryByRole("button",{name:"Refresh from server"})).toBeNull();
});

it.each([true, false])("retries credential status without losing cached mail (credentials enabled: %s)", async enabled => {
  const a = setup("alibaba", false);
  const backend = a.remote.getMockImplementation();
  let credentialChecks = 0;
  a.remote.mockImplementation(request => {
    if (request.kind === "credentialStatus") {
      if (++credentialChecks <= 2) return Promise.reject(Error("mail_vault_unavailable"));
      return Promise.resolve({ enabled, configured: false });
    }
    if (request.kind === "cachedBody") return Promise.resolve({ summary, text: "Saved offline body" });
    return backend?.(request) ?? Promise.reject(Error("Missing fixture"));
  });
  const failure = "Windows credential storage is unavailable.";
  await screen.findByText(failure);
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  await screen.findByText("Saved offline body");
  expect(screen.getByText(failure)).toBeTruthy();
  expect(screen.queryByText("System credentials are disabled in this profile.")).toBeNull();
  expect(screen.getByLabelText("Client password").matches(":disabled")).toBe(true);
  expect(button("Refresh from server").matches(":disabled")).toBe(true);

  const before = a.kinds().length;
  fireEvent.click(button("Retry"));
  await waitFor(() => expect(button("Retry").matches(":disabled")).toBe(false));
  expect(screen.getByText("Saved offline body")).toBeTruthy();
  expect(screen.getByText(failure)).toBeTruthy();
  fireEvent.click(button("Retry"));
  await waitFor(() => expect(screen.queryByText(failure)).toBeNull());
  expect(screen.getByText("Saved offline body")).toBeTruthy();
  expect(screen.getByLabelText("Client password").matches(":disabled")).toBe(!enabled);
  expect(Boolean(screen.queryByText("System credentials are disabled in this profile."))).toBe(!enabled);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(button("Refresh from server").matches(":disabled")).toBe(true);
  expect(a.kinds().slice(before)).toEqual(["credentialStatus", "credentialStatus"]);
});

it("reads a cached body from the same IMAP folder and epoch after an inbox refresh", async () => {
  const a = setup("alibaba", true, 0, "Saved Archive body");
  const folder = await screen.findByLabelText("IMAP folder");
  await screen.findByText("Inbox fixture");
  fireEvent.change(folder, { target: { value: "Archive" } });
  await screen.findByText("Archive fixture");
  fireEvent.click(button("Refresh from server"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh from server" }).getAttribute("aria-busy")).toBe("false"));
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  await screen.findByText("Saved Archive body");
  expect(a.remote).toHaveBeenCalledWith({
    kind: "cachedBody", accountId: "a", folder: "Archive", uidValidity: 7, uid: 30,
  });
  expect(a.kinds()).not.toContain("read");
});

it.each([false, true])("refreshes IMAP directories with the current folder present: %s", async present => {
  const a = setup("alibaba", true, 0, "Archive cached body");
  const backend = a.remote.getMockImplementation();
  a.remote.mockImplementation(request => request.kind === "folders"
    ? Promise.resolve(present ? [{ id: "Archive", name: "Archive" }] : [])
    : backend?.(request) ?? Promise.reject(Error("Missing fixture")));
  const folder = await screen.findByLabelText<HTMLSelectElement>("IMAP folder");
  await screen.findByRole("button", { name: /Inbox fixture/ });
  fireEvent.change(folder, { target: { value: "Archive" } });
  fireEvent.click(await screen.findByRole("button", { name: /Archive fixture/ }));
  await screen.findByText("Archive cached body");
  const before = a.remote.mock.calls.length;
  fireEvent.click(button("Refresh folder list"));
  await waitFor(() => expect(folder.matches(":disabled")).toBe(false));
  const cached = a.remote.mock.calls.slice(before).map(([r]) => r).filter(r => r.kind === "cachedPage");
  expect(a.kinds()).not.toContain("sync");
  expect(a.kinds()).not.toContain("read");
  if (present) {
    expect(folder.value).toBe("Archive");
    expect(screen.getByText("Archive cached body")).toBeTruthy();
    expect(cached).toEqual([]);
  } else {
    expect(folder.value).toBe("INBOX");
    expect(screen.queryByRole("article", { name: "Selected message" })).toBeNull();
    expect(screen.getByRole("button", { name: /Inbox fixture/ })).toBeTruthy();
    expect(cached).toEqual([{ kind: "cachedPage", accountId: "a", cursor: null, limit: 20 }]);
  }
});

it("retries an unreadable cached Alibaba message with its original folder and UID validity", async () => {
  const a = setup();
  const initial = a.remote.getMockImplementation();
  if (!initial) throw Error('Expected original transport fixture');
  let reads = 0;
  a.remote.mockImplementation(async request => {
    if (request.kind !== "cachedBody") return initial(request);
    if (reads++ === 0) throw Error("mail_storage");
    return { summary, text: "Recovered local IMAP body" };
  });
  await screen.findByText("Inbox fixture");
  fireEvent.change(screen.getByLabelText("IMAP folder"), { target: { value: "Archive" } });
  fireEvent.click(await screen.findByRole("button", { name: /Archive fixture/ }));
  const pane = () => within(screen.getByRole("article", { name: "Selected message" }));
  expect(await pane().findByRole("alert")).toHaveProperty("textContent", "Could not access local mail data.");
  expect(pane().queryByRole("button", { name: "Download message body" })).toBeNull();
  fireEvent.click(pane().getByRole("button", { name: "Try again" }));
  await pane().findByText("Recovered local IMAP body");
  const request = { kind: "cachedBody", accountId: "a", folder: "Archive", uidValidity: 7, uid: 30 };
  expect(a.remote.mock.calls.map(([r]) => r).filter(r => r.kind === "cachedBody" || r.kind === "read")).toEqual([request, request]);
  expect(screen.getByLabelText("IMAP folder")).toHaveProperty("value", "Archive");
});

it("drops the old Alibaba selection when the same UID appears in a new mailbox generation", async () => {
  const a = setup();
  const initial = a.remote.getMockImplementation();
  if (!initial) throw Error("Expected original transport fixture");
  a.remote.mockImplementation(async request => {
    if (request.kind === "cachedBody") throw Error("mail_storage");
    if (request.kind === "sync" && request.cursor) {
      return { uidValidity: 8, messages: [{ ...summary, subject: "New generation fixture" }], next: null };
    }
    return initial(request);
  });
  await screen.findByText("Inbox fixture");
  fireEvent.click(button("Refresh from server"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh from server" }).getAttribute("aria-busy")).toBe("false"));
  fireEvent.click(screen.getByRole("button", { name: /Inbox fixture/ }));
  await screen.findByRole("button", { name: "Try again" });
  fireEvent.click(button("Load older messages"));
  const replacement = await screen.findByRole("button", { name: /New generation fixture/ });
  expect(replacement).toHaveProperty("ariaPressed", "false");
  expect(screen.queryByRole("article", { name: "Selected message" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(a.remote.mock.calls.map(([r]) => r).filter(r => r.kind === "cachedBody")).toEqual([
    { kind: "cachedBody", accountId: "a", uidValidity: 7, uid: summary.uid },
  ]);
});

it("keeps the active IMAP message when another cached folder fails to open", async () => {
  setLocale("en");
  const accounts = [{ id: "a", provider: "alibaba", address: "local@example.test" }];
  const local = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "accounts") return accounts;
    if (r.kind === "drafts") return [];
    throw Error("Unexpected local operation");
  });
  const inbox = { uidValidity: 7, messages: [summary], next: null };
  const archive = { ...summary, subject: "Archive same UID" };
  let failFolder!: (reason: Error) => void;
  const pending = new Promise<never>((_resolve, reject) => { failFolder = reject; });
  let archiveReads = 0;
  const remote = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "credentialStatus") return { enabled: true, configured: true };
    if (r.kind === "cachedFolders") return ["Archive", "Empty", "Uncached"].map(id => ({ id, name: id }));
    if (r.kind === "cachedPage") {
      if (r.folder === "Archive") return ++archiveReads === 1 ? pending : { ...inbox, uidValidity: 9, messages: [archive] };
      if (r.folder === "Empty") return { ...inbox, messages: [] };
      if (r.folder === "Uncached") throw Error("mail_cache_empty");
      return inbox;
    }
    if (r.kind === "cachedBody") return r.folder === "Archive"
      ? { summary: archive, text: "Archive fixture body" }
      : { summary, text: "Original inbox body" };
    throw Error("Unexpected provider operation");
  });
  render(<Mail invoke={local as Invoke} transport={remote as Invoke}/>);
  const select = await screen.findByLabelText<HTMLSelectElement>("IMAP folder");
  fireEvent.click(await screen.findByRole("button", { name: /Inbox fixture/ }));
  await screen.findByText("Original inbox body");
  const set = (value: string) => fireEvent.change(select, { target: { value } });
  set("Archive");
  expect(select.value).toBe("INBOX");
  expect(screen.queryByText("Original inbox body")).toBeTruthy();
  await act(async () => failFolder(Error("mail_storage")));
  await screen.findByText("Could not access local mail data.");
  expect(select.value).toBe("INBOX");
  expect(screen.queryByText("Original inbox body")).toBeTruthy();

  set("Archive");
  fireEvent.click(await screen.findByRole("button", { name: /Archive same UID/ }));
  await screen.findByText("Archive fixture body");
  expect(select.value).toBe("Archive");
  expect(screen.queryByText("Original inbox body")).toBeNull();
  expect(remote.mock.calls.filter(([r]) => r.kind === "cachedBody").map(([r]) => r)).toEqual([
    { kind: "cachedBody", accountId: "a", uid: 30, uidValidity: 7 },
    { kind: "cachedBody", accountId: "a", folder: "Archive", uid: 30, uidValidity: 9 },
  ]);
  set("Empty");
  await screen.findByText("No messages on this page.");
  expect(select.value).toBe("Empty");
  expect(screen.queryByRole("article", { name: "Selected message" })).toBeNull();
  set("Uncached");
  await screen.findByText("No inbox has been saved on this device yet.");
  expect(select.value).toBe("Uncached");
  expect(remote.mock.calls.some(([r]) => ["read", "sync", "send", "replyDraft"].includes(String(r.kind)))).toBe(false);
});

const archivedCursor = { folder: "Archive", uidValidity: 7, before: summary.uid };
const replacementCursor = { folder: "Archive", uidValidity: 8, before: summary.uid };
const activeArchive = { ...summary, subject: "Archived generation seven" };
const replacementArchive = { ...summary, subject: "Archived generation eight" };

function offlineCursorFixture() {
  const a = setup();
  const initial = a.remote.getMockImplementation();
  if (!initial) throw Error("Missing transport fixture");
  let stale = false, report = "mail_inbox_changed", arrival = "ready";
  a.remote.mockImplementation(async request => {
    if (request.kind === "cachedPage" && request.folder === "Archive") {
      if (request.cursor && (request.cursor as typeof archivedCursor).uidValidity === 7) throw Error(report);
      if (request.cursor) {
        return { uidValidity: 8, messages: [{ ...summary, uid: 10, subject: "Older generation eight" }], next: null };
      }
      if (!stale) return { uidValidity: 7, messages: [activeArchive], next: archivedCursor };
      if (arrival !== "ready") throw Error(arrival);
      return { uidValidity: 8, messages: [replacementArchive], next: replacementCursor };
    }
    if (request.kind === "cachedBody" && request.folder === "Archive") {
      if (request.uidValidity === 7) {
        return { summary: activeArchive, text: "Old archive body", attachments: [{ id: 0, name: "old.bin", size: 8 }] };
      }
      return { summary: replacementArchive, text: "Current archive body" };
    }
    if (request.kind === "sync" && request.cursor) throw Error("mail_inbox_changed");
    return initial(request);
  });
  return {
    ...a,
    expire(error = "mail_inbox_changed", firstPage = "ready") { stale = true; report = error; arrival = firstPage; },
    pagesSince(start: number) {
      return a.remote.mock.calls.slice(start).map(([r]) => r).filter(r => r.kind === "cachedPage");
    },
  };
}

async function openOfflineArchive() {
  const a = offlineCursorFixture();
  await screen.findByText("Inbox fixture");
  fireEvent.change(screen.getByLabelText("IMAP folder"), { target: { value: "Archive" } });
  fireEvent.click(await screen.findByRole("button", { name: /Archived generation seven/ }));
  await screen.findByText("Old archive body");
  await screen.findByRole("button", { name: "Download attachment old.bin" });
  return a;
}

it("recovers an expired offline cursor from the same folder and discards the old message", async () => {
  const a = await openOfflineArchive();
  const start = a.remote.mock.calls.length;
  a.expire();
  fireEvent.click(button("Load older messages"));
  const replacement = await screen.findByRole("button", { name: /Archived generation eight/ });
  expect(screen.getByLabelText("IMAP folder")).toHaveProperty("value", "Archive");
  expect(replacement).toHaveProperty("ariaPressed", "false");
  expect(screen.queryByRole("article", { name: "Selected message" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Download attachment old.bin" })).toBeNull();
  expect(a.pagesSince(start)).toEqual([
    { kind: "cachedPage", accountId: "a", folder: "Archive", cursor: archivedCursor, limit: 20 },
    { kind: "cachedPage", accountId: "a", folder: "Archive", cursor: null, limit: 20 },
  ]);

  fireEvent.click(button("Load older messages"));
  await screen.findByRole("button", { name: /Older generation eight/ });
  expect(a.pagesSince(start).at(-1)).toMatchObject({ cursor: replacementCursor });
  fireEvent.click(replacement);
  await screen.findByText("Current archive body");
  expect(a.remote).toHaveBeenLastCalledWith({ kind: "cachedBody", accountId: "a", folder: "Archive", uid: summary.uid, uidValidity: 8 });
  expect(a.kinds()).not.toContain("sync");
  expect(a.kinds()).not.toContain("read");
});

it("shows the uncached state when the expired folder no longer has a local first page", async () => {
  const a = await openOfflineArchive();
  a.expire("mail_inbox_changed", "mail_cache_empty");
  fireEvent.click(button("Load older messages"));
  await screen.findByText("No inbox has been saved on this device yet.");
  expect(screen.getByLabelText("IMAP folder")).toHaveProperty("value", "Archive");
  expect(screen.queryByRole("article", { name: "Selected message" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Load older messages" })).toBeNull();
  expect(a.kinds()).not.toContain("sync");
});

it("preserves the cached reading and cursor after an ordinary offline pagination error", async () => {
  const a = await openOfflineArchive();
  const start = a.remote.mock.calls.length;
  a.expire("mail_storage");
  fireEvent.click(button("Load older messages"));
  await screen.findByText("Could not access local mail data.");
  expect(screen.getByText("Old archive body")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Download attachment old.bin" })).toBeTruthy();
  expect(a.pagesSince(start)).toEqual([
    { kind: "cachedPage", accountId: "a", folder: "Archive", cursor: archivedCursor, limit: 20 },
  ]);
});

it("keeps an expired online cursor on the existing explicit refresh path", async () => {
  const a = offlineCursorFixture();
  await screen.findByText("Inbox fixture");
  fireEvent.click(button("Refresh from server"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh from server" }).getAttribute("aria-busy")).toBe("false"));
  const start = a.remote.mock.calls.length;
  fireEvent.click(button("Load older messages"));
  await screen.findByText("The inbox changed. Refresh it before continuing.");
  expect(button("Load older messages")).toBeTruthy();
  expect(a.pagesSince(start)).toEqual([]);
});

it.each(["mail_connect", "mail_client_password_or_admin_policy"])("continues the exact offline IMAP page after %s", async failure => {
  const a = setup();
  const initial = a.remote.getMockImplementation();
  if (!initial) throw Error("Missing transport fixture");
  const older = { ...summary, uid: 10, subject: "Older cached Archive mail" };
  const oldest = { ...summary, uid: 5, subject: "Oldest cached Archive mail" };
  const olderCursor = { ...archivedCursor, before: older.uid };
  const synced = { ...summary, uid: 9, subject: "Older server Archive mail" };
  let networkOlderAttempts = 0;
  a.remote.mockImplementation(async request => {
    if (request.folder !== "Archive") return initial(request);
    if (request.kind === "sync" && request.cursor) {
      if (++networkOlderAttempts === 1) throw Error(failure);
      return { uidValidity: 7, messages: [synced], next: null };
    }
    if (request.kind === "cachedPage" && request.cursor) {
      return (request.cursor as typeof archivedCursor).before === olderCursor.before
        ? { uidValidity: 7, messages: [oldest], next: null }
        : { uidValidity: 7, messages: [older], next: olderCursor };
    }
    if (request.kind === "sync" || request.kind === "cachedPage") {
      return { uidValidity: 7, messages: [activeArchive], next: archivedCursor };
    }
    if (request.kind === "cachedBody") return { summary: activeArchive, text: "Currently reading in Archive" };
    throw Error("Unexpected Archive operation");
  });
  await screen.findByText("Inbox fixture");
  fireEvent.change(screen.getByLabelText("IMAP folder"), { target: { value: "Archive" } });
  await screen.findByText(activeArchive.subject);
  fireEvent.click(button("Refresh from server"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh from server" }).getAttribute("aria-busy")).toBe("false"));
  fireEvent.click(screen.getByRole("button", { name: /Archived generation seven/ }));
  await screen.findByText("Currently reading in Archive");
  const start = a.remote.mock.calls.length;
  fireEvent.click(button("Load older messages"));
  const offline = await screen.findByRole("button", { name: "Load older saved messages" });
  expect(screen.getByText("Currently reading in Archive")).toBeTruthy();
  expect(a.kinds().slice(start)).toEqual(["sync"]);
  fireEvent.click(offline);
  await screen.findByRole("button", { name: /Older cached Archive mail/ });
  fireEvent.click(button("Load older saved messages"));
  await screen.findByRole("button", { name: /Oldest cached Archive mail/ });
  expect(screen.getByText("Currently reading in Archive")).toBeTruthy();
  expect(screen.getByLabelText("IMAP folder")).toHaveProperty("value", "Archive");
  const request = { accountId: "a", folder: "Archive", cursor: archivedCursor, limit: 20 };
  expect(a.remote.mock.calls.slice(start).map(([r]) => r)).toEqual([
    { kind: "sync", ...request }, { kind: "cachedPage", ...request },
    { kind: "cachedPage", ...request, cursor: olderCursor },
  ]);
  fireEvent.click(button("Refresh from server"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh from server" }).getAttribute("aria-busy")).toBe("false"));
  fireEvent.click(button("Load older messages"));
  await screen.findByRole("button", { name: /Older server Archive mail/ });
  expect(a.remote).toHaveBeenLastCalledWith({ kind: "sync", ...request });
  expect(a.kinds()).not.toContain("read");
});

it.each(["refresh", "body"])("keeps Alibaba mailbox navigation local after a disconnected %s", async failedAction => {
  const a = setup();
  const initial = a.remote.getMockImplementation();
  if (!initial) throw Error("Missing transport fixture");
  const missing = { ...summary, uid: 31, subject: "Uncached Archive message" };
  const older = { ...summary, uid: 10, subject: "Older cached Archive message" };
  const firstPage = { uidValidity: 7, messages: [missing, activeArchive], next: archivedCursor };
  let connected = true;
  a.remote.mockImplementation(async request => {
    if (request.folder !== "Archive") return initial(request);
    if (request.kind === "sync") {
      if (!connected) throw Error("mail_connect");
      return firstPage;
    }
    if (request.kind === "cachedPage") {
      return request.cursor ? { uidValidity: 7, messages: [older], next: null } : firstPage;
    }
    if (request.kind === "cachedBody" && request.uid === summary.uid) {
      return {summary: activeArchive, text: "Saved Archive body"};
    }
    if (request.kind === "cachedBody") throw Error("mail_cache_empty");
    if (request.kind === "read") {
      if (!connected) throw Error("mail_connect");
      return {summary: missing, text: "Recovered server body"};
    }
    throw Error("Unexpected Archive operation");
  });
  await screen.findByText("Inbox fixture");
  fireEvent.change(screen.getByLabelText("IMAP folder"), {target: {value: "Archive"}});
  await screen.findByText(activeArchive.subject);
  fireEvent.click(button("Refresh from server"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh from server" }).getAttribute("aria-busy")).toBe("false"));
  fireEvent.click(screen.getByRole("button", {name: /Archived generation seven/}));
  await screen.findByText("Saved Archive body");

  connected = false;
  const openMissing = () => fireEvent.click(screen.getByRole("button", {name: /Uncached Archive message/}));
  if (failedAction === "refresh") fireEvent.click(button("Refresh from server"));
  else openMissing();
  await screen.findByText("Could not connect to the mail server. Your local data is unchanged.");
  if (failedAction === "refresh") expect(screen.getByText("Saved Archive body")).toBeTruthy();
  const afterFailure = a.remote.mock.calls.length;
  openMissing();
  await screen.findByText("This message is not available offline. Download it explicitly to read it.");
  expect(button("Download message body").matches(":disabled")).toBe(false);
  fireEvent.click(button("Load older saved messages"));
  await screen.findByText(older.subject);
  expect(a.remote.mock.calls.slice(afterFailure).map(([r]) => r)).toEqual([
    {kind: "cachedBody", accountId: "a", folder: "Archive", uidValidity: 7, uid: missing.uid},
    {kind: "cachedPage", accountId: "a", folder: "Archive", cursor: archivedCursor, limit: 20},
  ]);

  connected = true;
  fireEvent.click(button("Refresh from server"));
  await screen.findByRole("button", {name: "Load older messages"});
  openMissing();
  await screen.findByText("Recovered server body");
  expect(a.remote).toHaveBeenLastCalledWith({kind: "read", accountId: "a", folder: "Archive", uidValidity: 7, uid: missing.uid});
});

it.each(["account", "folder"])("drops an expired-cursor recovery after changing the %s", async change => {
  setLocale("en");
  let stale = false, finish!: (value: unknown) => void;
  const recovering = new Promise<unknown>(resolve => { finish = resolve; });
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "credentialStatus") return { enabled: true, configured: false };
    if (request.kind === "cachedFolders") return [{ id: "Archive", name: "Archive" }];
    if (request.kind === "cachedPage") {
      if (request.accountId === "b") return { uidValidity: 3, messages: [{ ...summary, subject: "Other account mail" }], next: null };
      if (request.cursor) throw Error("mail_inbox_changed");
      if (stale) return recovering;
      return { uidValidity: 7, messages: [activeArchive], next: archivedCursor };
    }
    throw Error("Unexpected provider request");
  });
  const props = {
    folder: "Archive", setFolder: vi.fn(), invoke: remote as Invoke, discard: () => true,
    onBusy: vi.fn(), onConfigured: vi.fn(), onReply: vi.fn(),
  };
  const view = render(<AlibabaInbox id="a" {...props}/>);
  await screen.findByText("Archived generation seven");
  stale = true;
  fireEvent.click(button("Load older messages"));
  await waitFor(() => expect(remote).toHaveBeenLastCalledWith({
    kind: "cachedPage", accountId: "a", folder: "Archive", cursor: null, limit: 20,
  }));
  if (change === "account") {
    view.rerender(<AlibabaInbox id="b" {...props}/>);
    await screen.findByText("Other account mail");
  } else {
    view.rerender(<AlibabaInbox id="a" {...props} folder="INBOX"/>);
  }
  await act(async () => finish({ uidValidity: 8, messages: [replacementArchive], next: null }));
  expect(screen.queryByText("Archived generation eight")).toBeNull();
  expect(props.setFolder).not.toHaveBeenCalled();
  if (change === "account") expect(screen.getByText("Other account mail")).toBeTruthy();
});

it.each([false, true])("retries only the local IMAP directory while preserving the current email (cached folders: %s)", async hasFolders => {
  const a = setup("alibaba", false);
  const backend = a.remote.getMockImplementation();
  if (!backend) throw Error("Missing transport fixture");
  let retries = 0;
  const cursor = { uidValidity: 7, before: summary.uid };
  a.remote.mockImplementation(async request => {
    if (request.kind === "cachedFolders") {
      if (retries < 2) throw Error("mail_storage");
      return hasFolders ? [{ id: "Archive", name: "Saved archive" }] : [];
    }
    if (request.kind === "cachedPage") {
      if (request.cursor) return { uidValidity: 7, messages: [{ ...summary, uid: 20, subject: "Earlier saved mail" }], next: null };
      return { uidValidity: 7, messages: [summary], next: cursor };
    }
    if (request.kind === "cachedBody") {
      return { summary, text: "Currently reading offline", attachments: [{ id: 0, name: "retained.pdf", size: 10 }] };
    }
    return backend(request);
  });
  const inbox = within(await screen.findByRole("region", { name: "Alibaba Mail inbox" }));
  const error = "Could not read saved IMAP folders.";
  await inbox.findByText(error);
  const retry = () => inbox.getByRole("button", { name: "Retry saved IMAP folders" });
  expect(inbox.getByRole("button", { name: "Refresh folder list" }).matches(":disabled")).toBe(true);

  fireEvent.click(await inbox.findByRole("button", { name: /Inbox fixture/ }));
  await inbox.findByText("Currently reading offline");
  fireEvent.change(inbox.getByLabelText("Client password"), { target: { value: "synthetic unsaved input" } });
  const before = a.remote.mock.calls.length;
  ++retries;
  await act(async () => fireEvent.click(retry()));
  expect(inbox.getByText(error)).toBeTruthy();
  expect(inbox.getByText("Currently reading offline")).toBeTruthy();

  ++retries;
  await act(async () => fireEvent.click(retry()));
  expect(inbox.queryByText(error)).toBeNull();
  expect(inbox.queryByRole("button", { name: "Retry saved IMAP folders" })).toBeNull();
  expect(inbox.getByText("Currently reading offline")).toBeTruthy();
  expect(inbox.getByRole("button", { name: "Download attachment retained.pdf" })).toBeTruthy();
  expect(inbox.getByLabelText("Client password")).toHaveProperty("value", "synthetic unsaved input");
  expect(inbox.getByLabelText("IMAP folder")).toHaveProperty("value", "INBOX");
  expect(Boolean(inbox.queryByRole("option", { name: "Saved archive" }))).toBe(hasFolders);
  expect(Boolean(inbox.queryByText("No additional IMAP folders are saved on this device."))).toBe(!hasFolders);
  expect(a.remote.mock.calls.slice(before).map(([request]) => request)).toEqual([
    { kind: "cachedFolders", accountId: "a" }, { kind: "cachedFolders", accountId: "a" },
  ]);
  fireEvent.click(inbox.getByRole("button", { name: "Load older messages" }));
  await inbox.findByRole("button", { name: /Earlier saved mail/ });
  expect(a.remote).toHaveBeenLastCalledWith({ kind: "cachedPage", accountId: "a", cursor, limit: 20 });
});

it("ignores a late saved directory response from a previous IMAP account", async () => {
  setLocale("en");
  let retry = false, finish!: (value: unknown) => void;
  const pending = new Promise<unknown>(resolve => { finish = resolve; });
  const remote = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "credentialStatus") return { enabled: false, configured: false };
    if (request.kind === "cachedPage") return { uidValidity: 7, messages: [summary], next: null };
    if (request.kind === "cachedFolders" && request.accountId === "b") return [{ id: "Other", name: "Other account folder" }];
    if (request.kind === "cachedFolders" && retry) return pending;
    throw Error("mail_storage");
  });
  const props = {
    folder: "INBOX", setFolder: vi.fn(), invoke: remote as Invoke, discard: () => true,
    onBusy: vi.fn(), onConfigured: vi.fn(), onReply: vi.fn(),
  };
  const view = render(<AlibabaInbox id="a" {...props}/>);
  const button = await screen.findByRole("button", { name: "Retry saved IMAP folders" });
  retry = true;
  fireEvent.click(button);
  expect(remote).toHaveBeenLastCalledWith({ kind: "cachedFolders", accountId: "a" });
  view.rerender(<AlibabaInbox id="b" {...props}/>);
  await screen.findByRole("option", { name: "Other account folder" });
  await act(async () => finish([{ id: "Old", name: "Old account folder" }]));
  expect(screen.queryByRole("option", { name: "Old account folder" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry saved IMAP folders" })).toBeNull();
});
