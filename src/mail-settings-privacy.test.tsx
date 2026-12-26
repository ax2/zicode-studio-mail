import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";
import { useMailPreferences } from "./MailSettings";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const settings = { autoMarkRead: false, autoDownloadMessageBody: false, pageSize: 20, showMessageSnippet: false };
const row = {
  id: "1", uid: 1, subject: "Local schedule", from: "editor@example.test", sender: "editor@example.test",
  unread: true, sentAtMs: Date.UTC(2026, 11, 21, 9), snippet: "List-only summary",
};
const click = async (control: HTMLElement) => { await act(async () => { fireEvent.click(control); }); };

it.each(["gmail", "alibaba"])("keeps %s headers and cached reading available without exposing snippets on failure or retry", async provider => {
  const gmail = provider === "gmail";
  let retry!: (value: typeof settings) => void;
  const waiting = new Promise<typeof settings>(resolve => { retry = resolve; });
  const read = vi.fn().mockRejectedValueOnce(Error("mail_storage")).mockReturnValueOnce(waiting);
  const local = vi.fn(async request => {
    if (request.kind === "accounts") return [{ id: "a", provider, address: "reader@example.test" }];
    if (request.kind === "readPreferences") return read();
    return [];
  });
  const remote = vi.fn(async request => {
    switch (request.kind) {
      case "status": return { connected: false, read: false };
      case "credentialStatus": return { enabled: false, configured: false };
      case "cachedLabels": case "cachedFolders": return [];
      case "cachedPage": return gmail ? { items: [row], nextCursor: null } : { messages: [row], uidValidity: 1, next: null };
      case "cachedBody": return { ...row, summary: row, text: "Body opened explicitly", plainText: "Body opened explicitly" };
      default: throw Error("No provider access");
    }
  });
  render(<Mail invoke={local as Invoke} preferencesTransport={local as Invoke} isolated
    gmailTransport={gmail ? remote as Invoke : undefined} transport={!gmail ? remote as Invoke : undefined} />);
  const message = await screen.findByRole("button", { name: /Local schedule/ });
  expect(within(message).getByText("Unread")).toBeTruthy();
  expect(within(message).getByText(row.sender)).toBeTruthy();
  expect(message.querySelector("time")?.dateTime).toBe("2026-12-21T09:00:00.000Z");
  expect(screen.queryByText(row.snippet)).toBeNull();
  await click(message);
  await screen.findByText("Body opened explicitly");
  await click(screen.getByRole("button", { name: "Settings" }));
  const panel = within(screen.getByRole("region", { name: "Mail settings" }));
  expect(panel.getByRole("alert").textContent).toContain("Message snippets are hidden");
  await click(panel.getByRole("button", { name: "Retry" }));
  expect(read).toHaveBeenCalledTimes(2);
  await click(panel.getByRole("button", { name: "Back to mail" }));
  expect(screen.queryByText(row.snippet)).toBeNull();
  await act(async () => retry({ ...settings, showMessageSnippet: gmail }));
  expect(Boolean(screen.queryByText(row.snippet))).toBe(gmail);
  expect(local).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "writePreferences" }));
  for (const kind of ["read", "modifyMessages", "setRead"]) {
    expect(remote).not.toHaveBeenCalledWith(expect.objectContaining({ kind }));
  }
});

it.each([
  { ...settings, showMessageSnippet: null },
  { ...settings, showMessageSnippet: "false" },
  { ...settings, pageSize: null, showMessageSnippet: true },
  { ...settings, autoMarkRead: "yes", showMessageSnippet: true },
])("hides snippets when settings are malformed %j", async value => {
  const local = vi.fn().mockResolvedValue(value);
  const { result } = renderHook(() => useMailPreferences(local));
  await waitFor(() => expect(result.current.phase).toBe("load-error"));
  expect(result.current.inbox.showMessageSnippet).toBe(false);
  expect(result.current.inbox.autoDownloadMessageBody).toBe(false);
  expect(result.current.autoMarkRead).toBe(false);
});

it("keeps the documented defaults for an older host only after a successful read", async () => {
  const local = vi.fn().mockResolvedValue({ autoDownloadMessageBody: true });
  const { result } = renderHook(() => useMailPreferences(local));
  expect(result.current.inbox.showMessageSnippet).toBe(false);
  await waitFor(() => expect(result.current.phase).toBe("ready"));
  expect(result.current.inbox).toEqual({ pageSize: 20, autoDownloadMessageBody: true, showMessageSnippet: true });
  expect(result.current.autoMarkRead).toBe(false);
});
