import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Mail, type Invoke } from "./index";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const providers = [
  { provider: "alibaba", select: "IMAP folder", write: "moveMessages", server: "sync" },
  { provider: "gmail", select: "Gmail label", write: "modifyMessages", server: "list" },
];
const retry = "Retry local messages";
const invalid = "Could not verify the message list. Try again.";
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = async (name: string | RegExp) => { await act(async () => { fireEvent.click(button(name)); }); };
const mail = { id: "seven", uid: 7, subject: "Local meeting", unread: true };
const other = { ...mail, accountId: "b", subject: "Incorrect account" };

function mailbox(provider: string, unavailable = false) {
  const gmail = provider === "gmail";
  const page = (rows: unknown[], more = false) => gmail
    ? { items: rows, nextCursor: more ? "older" : null }
    : { messages: rows, uidValidity: 6, next: more ? { uidValidity: 6, before: 7 } : null };
  const read = vi.fn<() => Promise<unknown>>().mockResolvedValue(page([mail], true));
  if (unavailable) read.mockRejectedValueOnce(Error("mail_storage"));
  const local = vi.fn(async request => request.kind === "accounts"
    ? [{ id: "a", address: "one@example.test", provider }] : []);
  const remote = vi.fn(async request => {
    switch (request.kind) {
      case "status": return { connected: true, read: true, modify: true };
      case "credentialStatus": return { enabled: true, configured: true };
      case "cachedFolders":
      case "cachedLabels": return [{ id: "Archive", name: "Archive", type: "user", moveSupported: true }];
      case "list":
      case "sync":
      case "cachedPage": return read();
      case "cachedBody": return { id: mail.id, summary: mail, text: "Local body", plainText: "Local body" };
      case "moveMessages":
      case "modifyMessages": return { completed: [gmail ? mail.id : mail.uid], incomplete: [], unknown: [] };
      default: throw Error("Unexpected operation");
    }
  });
  render(<Mail invoke={local as Invoke} transport={remote as Invoke} gmailTransport={remote as Invoke} />);
  return { read, page, local, remote, kinds: () => remote.mock.calls.map(([r]) => r.kind) };
}

it.each(providers)("keeps the draft and retries only the $provider cache when opening fails", async ({ provider }) => {
  const { page, read, local, remote, kinds } = mailbox(provider, true);
  await screen.findByRole("button", { name: retry });
  expect(screen.queryByText("No inbox has been saved on this device yet.")).toBeNull();
  const body = screen.getByLabelText("Message body");
  fireEvent.change(body, { target: { value: "Unsaved agenda" } });
  const count = kinds().length;
  read.mockResolvedValueOnce(page([mail, null]));
  await click(retry);
  expect(screen.queryByText(mail.subject)).toBeNull();
  expect(screen.getByText("Could not load local messages.")).toBeTruthy();
  button(retry).focus();
  await click(retry);
  expect(document.activeElement).toBe(screen.getByRole("region", { name: "Message list" }));
  expect(button(/Local meeting/)).toBeTruthy();
  expect(screen.getByLabelText("Message body")).toBe(body);
  expect(body).toHaveProperty("value", "Unsaved agenda");
  expect(kinds().slice(count)).toEqual(["cachedPage", "cachedPage"]);
  expect(remote).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: "a", limit: 20, cursor: null }));
  expect(local.mock.calls.some(([request]) => request.kind === "save")).toBe(false);
});

it.each(providers)("keeps the $provider folder, reader and cursor across a bad switch, refresh and append", async ({ provider, select, server }) => {
  const { page, read, kinds } = mailbox(provider);
  await screen.findByText(mail.subject);
  await click(/Local meeting/);
  await screen.findByText("Local body");
  const count = kinds().length;
  read.mockResolvedValueOnce(page([other])).mockResolvedValueOnce(page([mail, mail]))
    .mockResolvedValueOnce(page([other, null]))
    .mockResolvedValueOnce(page([{ ...mail, uid: 2, id: "two", subject: "Earlier meeting" }]));
  const folder = screen.getByLabelText(select);
  await act(async () => { fireEvent.change(folder, { target: { value: "Archive" } }); });
  expect(folder).toHaveProperty("value", "INBOX");
  expect(screen.queryByText(other.subject)).toBeNull();
  expect(screen.getByText(invalid)).toBeTruthy();
  await click("Refresh from server");
  expect(screen.getByText(invalid)).toBeTruthy();
  await click("Load older messages");
  expect(screen.getByText(invalid)).toBeTruthy();
  expect(screen.getByText("Local body")).toBeTruthy();
  await click("Load older messages");
  expect(screen.getByText("Earlier meeting")).toBeTruthy();
  expect(screen.queryByText(invalid)).toBeNull();
  expect(kinds().slice(count)).toEqual(["cachedPage", server, "cachedPage", "cachedPage"]);
});

it.each(providers)("never repeats a confirmed $provider move when a local read needs recovery", async ({ provider, write }) => {
  const { page, read, kinds } = mailbox(provider);
  await screen.findByText(mail.subject);
  await click(/Local meeting/);
  await screen.findByText("Local body");
  const count = kinds().length;
  read.mockResolvedValueOnce(page([other])).mockRejectedValueOnce(Error("mail_storage")).mockResolvedValueOnce(page([]));
  await click("Archive messages");
  expect(screen.queryByText(other.subject)).toBeNull();
  expect(screen.queryByText("Local body")).toBeNull();
  expect(screen.queryByRole("button", { name: "Archive messages" })).toBeNull();
  await click(retry);
  expect(screen.getByText("Messages updated. Could not load local messages.")).toBeTruthy();
  await click(retry);
  expect(screen.queryByRole("button", { name: retry })).toBeNull();
  expect(kinds().slice(count)).toEqual([write, "cachedPage", "cachedPage", "cachedPage"]);
});

it.each(providers)("does not abandon a saved $provider folder on corruption or apply its late retry in another profile", async ({ provider }) => {
  const gmail = provider === "gmail";
  const local = vi.fn(async request => request.kind === "accounts"
    ? [{ id: "a", address: "one@example.test", provider, directory: { current: "Work", generation: 5 } }] : []);
  const format = (subject: string) => gmail
    ? { items: [{ ...mail, subject }] } : { messages: [{ ...mail, subject }], uidValidity: 6 };
  let resolve!: (page: unknown) => void;
  const waiting = new Promise<unknown>(done => { resolve = done; });
  const original = vi.fn<() => Promise<unknown>>().mockResolvedValueOnce({ ...format("Do not display"), accountId: "b" })
    .mockReturnValueOnce(waiting);
  const next = vi.fn<() => Promise<unknown>>().mockResolvedValue(format("New profile"));
  const transport = (read: () => Promise<unknown>) => vi.fn(async request => {
    if (request.kind === "cachedPage") return read();
    if (request.kind === "credentialStatus") return { enabled: false, configured: false };
    if (request.kind === "status") return { connected: false };
    return [];
  });
  const first = transport(original);
  const content = (api: Invoke) => <Mail invoke={local as Invoke} transport={api} gmailTransport={api} />;
  const app = render(content(first as Invoke));
  await screen.findByRole("button", { name: retry });
  expect(screen.queryByText("Do not display")).toBeNull();
  await click(retry);
  expect(first.mock.calls.filter(([r]) => r.kind === "cachedPage").map(([r]) => r.folder ?? r.label))
    .toEqual(["Work", "Work"]);
  expect(local.mock.calls.some(([r]) => r.kind === "writeDirectoryPreferences")).toBe(false);
  app.rerender(content(transport(next) as Invoke));
  await screen.findByText("New profile");
  await act(async () => resolve(format("Old profile")));
  expect(screen.queryByText("Old profile")).toBeNull();
  expect(screen.getByText("New profile")).toBeTruthy();
  expect(next).toHaveBeenCalledTimes(1);
});
