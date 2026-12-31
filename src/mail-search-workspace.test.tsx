import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

const gmailAccount = { id: "gmail", provider: "gmail", address: "gmail@example.test" };
const alibabaAccount = { id: "alibaba", provider: "alibaba", address: "ali@example.test" };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("reads same-titled Gmail and Alibaba search results in the right pane and restores the original inbox", async () => {
  setLocale("en");
  const navigation = document.body.appendChild(document.createElement("aside"));
  const gmailEntry = { id: "original", from: "Sender", subject: "Original inbox selection", date: "Today", snippet: "", unread: true };
  const hits = [
    { account: gmailAccount.id, provider: "gmail", address: gmailAccount.address, sender: "Gmail owner",
      folder: "INBOX", id: "42", epoch: null, subject: "Shared subject" },
    { account: alibabaAccount.id, provider: "alibaba", address: alibabaAccount.address, sender: "Ali owner",
      folder: "Archive", id: "42", epoch: 7, subject: "Shared subject" },
  ];
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [gmailAccount, alibabaAccount];
    if (request.kind === "search") return { items: hits, more: false };
    return [];
  });
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "status": return { connected: false };
      case "cachedLabels": return [{ id: "Label_Saved", name: "Saved", type: "user" }];
      case "cachedPage": return { items: [gmailEntry], nextCursor: null };
      case "cachedBody": return { ...gmailEntry, id: request.id, plainText: request.id === "42" ? "Gmail search text" : "Original reading text" };
      default: throw Error("Unexpected Gmail request");
    }
  });
  const alibaba = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "credentialStatus") return { configured: false, enabled: true };
    if (request.kind === "cachedFolders") return [{ id: "Archive", name: "Archive" }];
    if (request.kind === "cachedPage") return { uidValidity: 7, messages: [{ uid: 42, subject: "Team inbox", sender: "Ali owner" }], next: null };
    if (request.kind === "cachedBody" && request.uid === 42) return { text: "Alibaba search text" };
    throw Error("Unexpected IMAP request");
  });
  const view = render(<Mail invoke={invoke as Invoke} gmailTransport={gmail as Invoke}
    transport={alibaba as Invoke} navigationTarget={navigation} />);
  try {
    const original = await screen.findByRole("button", { name: /Original inbox selection/ });
    const filter = screen.getByRole("checkbox", { name: "Unread only" });
    fireEvent.click(filter);
    fireEvent.click(original);
    await screen.findByText("Original reading text");
    const inbox = screen.getByRole("region", { name: "Message list" });
    const list = original.closest<HTMLElement>(".mail-list-mode");
    if (!list) throw Error("Missing directory scroll container");
    const originalReader = screen.getByRole("region", { name: "Reading pane" });
    fireEvent.scroll(list, { target: { scrollTop: 137 } });
    fireEvent.scroll(originalReader, { target: { scrollTop: 53 } });

    const openSearch = screen.getByRole("button", { name: "Search" });
    fireEvent.click(openSearch);
    const results = screen.getByRole("region", { name: "Search results" });
    const reader = screen.getByRole("region", { name: "Reading pane" });
    expect(reader).toBe(originalReader);
    expect(reader.scrollTop).toBe(0);
    expect(list.hidden).toBe(true);
    list.scrollTop = 0; // A hidden scroll box can lose its offset.
    fireEvent.scroll(reader, { target: { scrollTop: 99 } });
    expect(results.parentElement).toBe(reader.parentElement);
    const field = within(results).getByRole("searchbox", { name: "Search cached mail" }) as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    fireEvent.change(within(results).getByRole("combobox", { name: "Search scope" }), { target: { value: "" } });
    fireEvent.change(field, { target: { value: "Shared" } });
    fireEvent.submit(field.form!);
    const gmailHit = await within(results).findByRole("button", { name: /Shared subject Gmail owner/ });
    const aliHit = within(results).getByRole("button", { name: /Shared subject Ali owner/ });

    gmailHit.focus();
    fireEvent.click(gmailHit);
    await within(reader).findByText("Gmail search text");
    expect(document.activeElement).toBe(within(reader).getByRole("heading", { name: "Shared subject" }));
    expect(gmailHit.getAttribute("aria-pressed")).toBe("true");
    expect(aliHit.getAttribute("aria-pressed")).toBe("false");
    expect(within(results).queryByText("Gmail search text")).toBeNull();

    fireEvent.click(aliHit);
    await within(reader).findByText("Alibaba search text");
    expect(gmailHit.getAttribute("aria-pressed")).toBe("false");
    expect(aliHit.getAttribute("aria-pressed")).toBe("true");
    expect(alibaba).toHaveBeenCalledWith({ kind: "cachedBody", accountId: "alibaba", folder: "Archive", uidValidity: 7, uid: 42 });
    expect(gmail).toHaveBeenCalledWith({ kind: "cachedBody", accountId: "gmail", id: "42" });
    expect(reader.parentElement?.hasAttribute("data-reading")).toBe(true);
    fireEvent.click(within(reader).getByRole("button", { name: "Back to search results" }));
    expect(document.activeElement).toBe(aliHit);
    expect(reader.parentElement?.hasAttribute("data-reading")).toBe(false);
    expect(field.value).toBe("Shared");

    fireEvent.click(openSearch);
    expect(screen.getByRole("region", { name: "Message list" })).toBe(inbox);
    expect(list.scrollTop).toBe(137);
    expect(reader.scrollTop).toBe(53);
    expect(filter).toHaveProperty("checked", true);
    expect(original.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Original reading text")).toBeTruthy();

    fireEvent.click(openSearch);
    fireEvent.change(within(navigation).getByLabelText("Mail account"), { target: { value: "alibaba" } });
    const teamRow = await screen.findByRole("button", { name: /Team inbox/ });
    expect(teamRow.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByText("Original reading text")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("searchbox")).toHaveProperty("value", "");
    expect(screen.getByLabelText("Search scope")).toHaveProperty("value", "alibaba");
    fireEvent.click(screen.getByRole("button", { name: "Close mail search" }));

    fireEvent.click(within(navigation).getByRole("button", { name: "Local drafts folder" }));
    const subject = screen.getByLabelText("Mail subject");
    fireEvent.change(subject, { target: { value: "Unsent draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(screen.getByRole("button", { name: "Close mail search" }));
    expect(screen.getByLabelText("Mail subject")).toBe(subject);
    expect(subject).toHaveProperty("value", "Unsent draft");
  } finally {
    view.unmount();
    navigation.remove();
  }
});

it("shares account and folder scope with search and keeps clear, offline, empty and retry states in the result pane", async () => {
  setLocale("en");
  const navigation = document.body.appendChild(document.createElement("aside"));
  let fail: (reason: unknown) => void = () => {};
  let attempts = 0;
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [alibabaAccount];
    if (request.kind !== "search") return [];
    if (++attempts === 1) return new Promise((_resolve, reject) => { fail = reject; });
    return { items: [], more: false };
  });
  const alibaba = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "credentialStatus") return { configured: false, enabled: true };
    if (request.kind === "cachedFolders") return [{ id: "Archive", name: "Archive" }];
    if (request.kind === "cachedPage") return { uidValidity: 7, messages: [], next: null };
    throw Error("Unexpected IMAP request");
  });
  const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const view = render(<Mail invoke={invoke as Invoke} transport={alibaba as Invoke} navigationTarget={navigation} />);
  try {
    fireEvent.click(await screen.findByRole("button", { name: "Search" }));
    const results = within(screen.getByRole("region", { name: "Search results" }));
    const label = results.getByRole("combobox", { name: "Search IMAP folder" });
    await results.findByRole("option", { name: "Archive" });
    fireEvent.change(label, { target: { value: "Archive" } });
    const field = results.getByRole("searchbox", { name: "Search cached mail" }) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "  invoice  " } });
    fireEvent.submit(field.form!);
    expect(results.getByText("Searching messages…")).toBeTruthy();
    expect(invoke).toHaveBeenCalledWith({ kind: "search", query: "invoice", offset: 0, account: "alibaba", label: "Archive" });
    await act(async () => { fail(Error("cache temporarily unavailable")); });
    expect((await results.findByRole("alert")).textContent).toBe("Could not access local mail data.");

    onLine.mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event("offline")); });
    expect(results.getByText("Offline. Showing mail saved on this device.")).toBeTruthy();
    fireEvent.click(results.getByRole("button", { name: "Retry search" }));
    expect(await results.findByText("No matching cached messages.")).toBeTruthy();
    expect(document.activeElement).toBe(field);
    expect(attempts).toBe(2);
    fireEvent.click(results.getByRole("button", { name: "Clear search" }));
    expect(field.value).toBe("");
    expect(document.activeElement).toBe(field);
    expect(results.queryByText("No matching cached messages.")).toBeNull();
    expect(label).toHaveProperty("value", "Archive");
  } finally {
    view.unmount();
    navigation.remove();
  }
});

it.each(["gmail", "alibaba"] as const)("leaves %s search for the chosen directory and resets just the old list offset", async provider => {
  setLocale("en");
  const gmail = provider === "gmail";
  const account = gmail ? gmailAccount : alibabaAccount;
  const local = vi.fn(async (r: Record<string, unknown>) => r.kind === "accounts" ? [account] : []);
  const remote = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "status") return { connected: false };
    if (r.kind === "credentialStatus") return { configured: false, enabled: true };
    if (r.kind === "cachedLabels" || r.kind === "cachedFolders") return [{ id: "Work", name: "Projects" }];
    if (r.kind === "cachedPage") {
      const subject = (r.label ?? r.folder) === "Work" ? "Project post" : "Incoming post";
      const row = { id: "7", uid: 7, subject, unread: true, from: "", sender: "", date: "", snippet: "" };
      return gmail ? { items: [row], nextCursor: null } : { uidValidity: 1, messages: [row], next: null };
    }
    if (r.kind === "cachedBody") return { id: "7", summary: { uid: 7 }, text: "Old content", plainText: "Old content" };
    throw Error("Unexpected provider request");
  });
  const navigation = document.body.appendChild(document.createElement("aside"));
  try {
    render(<Mail invoke={local as Invoke} transport={gmail ? undefined : remote as Invoke}
      gmailTransport={gmail ? remote as Invoke : undefined} navigationTarget={navigation} />);
    const original = await screen.findByRole("button", { name: /Incoming post/ });
    fireEvent.click(original);
    await screen.findByText("Old content");
    const list = original.closest<HTMLElement>(".mail-list-mode");
    if (!list) throw Error("Missing list container");
    fireEvent.scroll(list, { target: { scrollTop: 128 } });
    const toggle = screen.getByRole("button", { name: "Search" });
    expect(toggle.title).toBe("Search");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(within(navigation).getByRole("button", { name: "Projects" }));
    const next = await screen.findByRole("button", { name: /Project post/ });
    expect(next.getAttribute("aria-pressed")).toBe("false");
    expect(next.closest(".mail-list-mode")).toBe(list);
    expect(list.scrollTop).toBe(0);
    expect(screen.queryByText("Old content")).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByRole("heading", { name: "Projects" })).toBeTruthy();
    expect(within(navigation).getByRole("button", { name: "Projects", current: "page" })).toBeTruthy();
    expect(remote).toHaveBeenCalledWith(expect.objectContaining({ kind: "cachedPage", [gmail ? "label" : "folder"]: "Work" }));
  } finally { navigation.remove(); }
});

it.each(["gmail", "alibaba"] as const)("shows %s refresh progress and retries the local cache after a network failure", async provider => {
  setLocale("en");
  const gmail = provider === "gmail";
  const account = gmail ? gmailAccount : alibabaAccount;
  const local = vi.fn(async (r: Record<string, unknown>) => r.kind === "accounts" ? [account] : []);
  let cacheReads = 0;
  let releaseCache!: () => void;
  const initialRead = new Promise<void>(resolve => { releaseCache = resolve; });
  let fail!: (reason: Error) => void;
  const remote = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "status") return { connected: true, read: true };
    if (r.kind === "credentialStatus") return { configured: true, enabled: true };
    if (r.kind === "cachedLabels" || r.kind === "cachedFolders") return [];
    if (r.kind === "cachedPage") {
      if (++cacheReads === 1) {
        await initialRead;
        return null;
      }
      const row = { id: "1", uid: 1, subject: "Recovered post", from: "", sender: "", date: "", snippet: "" };
      return gmail ? { items: [row], nextCursor: null } : { uidValidity: 1, messages: [row], next: null };
    }
    if (r.kind === "list" || r.kind === "sync") return new Promise((_resolve, reject) => { fail = reject; });
    throw Error("Unexpected provider request");
  });
  render(<Mail invoke={local as Invoke} transport={gmail ? undefined : remote as Invoke} gmailTransport={gmail ? remote as Invoke : undefined} />);
  // The empty placeholder is already visible while the initial cache read holds the inbox lock.
  await waitFor(() => expect(cacheReads).toBe(1));
  await act(async () => releaseCache());
  await screen.findByText("No inbox has been saved on this device yet.");
  const refresh = screen.getByRole("button", { name: "Refresh from server" });
  await waitFor(() => expect(refresh.matches(":disabled")).toBe(false));
  expect(refresh.title).toBe("Refresh from server");
  expect(refresh.textContent).toBe("");
  fireEvent.click(refresh);
  expect(refresh.getAttribute("aria-busy")).toBe("true");
  expect(refresh.matches(":disabled")).toBe(true);
  expect(refresh.title).toBe("Refreshing mail…");
  await waitFor(() => expect(fail).toBeTypeOf("function"));
  await act(async () => fail(Error(gmail ? "gmail_network" : "mail_connect")));
  await screen.findByRole("button", { name: /Recovered post/ });
  expect(refresh.getAttribute("aria-busy")).toBe("false");
  expect(cacheReads).toBe(2);
  expect(screen.getByText(/Could not connect to the mail server/)).toBeTruthy();
});

it("reruns the submitted cache query when returning from the inbox", async () => {
  setLocale("en");
  const navigation = document.body.appendChild(document.createElement("aside"));
  const account = { id: "fixture", provider: "gmail", address: "fixture@example.test" };
  const message = { id: "row", from: "Sender", subject: "Quarterly report", date: "Today", snippet: "" };
  const hit = { id: message.id, account: account.id, provider: account.provider, address: account.address,
    sender: message.from, folder: "INBOX", epoch: null, subject: message.subject };
  let savedText = "";
  const searches: Record<string, unknown>[] = [];
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [account];
    if (request.kind === "search") {
      searches.push(request);
      return { items: savedText.includes(String(request.query)) ? [hit] : [], more: false };
    }
    return [];
  });
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "status": return { connected: false };
      case "cachedLabels": return [];
      case "cachedPage": return { items: [message], nextCursor: null };
      case "cachedBody": return { ...message, plainText: savedText };
      default: throw Error("Unexpected mailbox request");
    }
  });
  const view = render(<Mail invoke={local as Invoke} gmailTransport={gmail as Invoke} navigationTarget={navigation}/>);
  try {
    const inboxRow = await screen.findByRole("button", { name: /Quarterly report/ });
    const toggle = screen.getByRole("button", { name: "Search" });
    fireEvent.click(toggle);
    const controls = within(screen.getByRole("region", { name: "Search results" }));
    const query = controls.getByRole("searchbox", { name: "Search cached mail" });
    fireEvent.change(query, { target: { value: "latest cached text" } });
    fireEvent.click(controls.getByRole("button", { name: "Search" }));
    await screen.findByText("No matching cached messages.");
    expect(searches).toHaveLength(1);

    fireEvent.click(toggle);
    // A local inbox read or another Studio window can populate the cache without a list update.
    savedText = "latest cached text";
    fireEvent.click(inboxRow);
    await screen.findByText(savedText);
    fireEvent.click(toggle);

    const results = within(screen.getByRole("region", { name: "Search results" }));
    await results.findByRole("button", { name: /Quarterly report/ });
    expect(query).toHaveProperty("value", savedText);
    expect(document.activeElement).toBe(query);
    expect(searches).toEqual([
      { kind: "search", account: "fixture", query: savedText, offset: 0 },
      { kind: "search", account: "fixture", query: savedText, offset: 0 },
    ]);
  } finally {
    view.unmount();
    navigation.remove();
  }
});

it("cancels the hidden inbox preview on search without losing the selected message", async () => {
  setLocale("en");
  const navigation = document.body.appendChild(document.createElement("aside"));
  const row = { id: "msg", subject: "Inbox document", from: "Sender", date: "Today", snippet: "" };
  const local = vi.fn(async (r: Record<string, unknown>) => r.kind === "accounts" ? [gmailAccount] : []);
  let finish!: (body: unknown) => void;
  const remote = vi.fn(async (r: Record<string, unknown>) => {
    switch (r.kind) {
      case "status": return { connected: true, read: true };
      case "cachedLabels": return [];
      case "cachedPage": return { items: [row], nextCursor: null };
      case "cachedBody": return { ...row, plainText: "Original document", attachments: [
        {id: 1, name: "report.txt", size: 20, selection: "chosen"},
      ] };
      case "downloadAttachment": return new Promise(resolve => { finish = resolve; });
      case "cancelAttachmentPreview": return {};
      default: throw Error("Unexpected mailbox request");
    }
  });
  const view = render(<Mail invoke={local as Invoke} gmailTransport={remote as Invoke} navigationTarget={navigation} />);
  try {
    fireEvent.click(await screen.findByRole("button", {name: /Inbox document/}));
    fireEvent.click(await screen.findByRole("button", {name: "Preview attachment report.txt"}));
    await screen.findByText("Loading attachment preview…");
    const request = remote.mock.calls.find(([r]) => r.kind === "downloadAttachment")?.[0];
    expect(request?.selection).toBe("chosen");
    fireEvent.click(screen.getByRole("button", {name: "Search"}));
    expect(remote).toHaveBeenCalledWith({kind: "cancelAttachmentPreview", accountId: "gmail", requestId: request?.requestId});
    await act(async () => finish({kind: "text", text: "Late result"}));
    fireEvent.click(screen.getByRole("button", {name: "Close mail search"}));
    expect(screen.getByText("Original document")).toBeTruthy();
    expect(screen.queryByText("Late result")).toBeNull();
    expect(screen.queryByLabelText("Attachment preview")).toBeNull();
  } finally {
    view.unmount();
    navigation.remove();
  }
});
