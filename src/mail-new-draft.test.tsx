import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const original = { id: "current", revision: 2, subject: "Previous draft", body: "Body", recipient: "old@example.test" };
const created = { id: "reply", revision: 1, subject: "Re: Issue", body: "", recipient: "editor@example.test" };
const warning = "Could not confirm the new draft. Save any current edits, then reload drafts in the original message’s account before trying again.";

function setup(gmail: boolean, receipt: unknown) {
  setLocale("en");
  const local = vi.fn(async request => {
    if (request.kind === "accounts") return [{ id: "a", provider: gmail ? "gmail" : "alibaba", address: "writer@example.test" }];
    if (request.kind === "drafts") return [original];
    throw Error("Unexpected local operation");
  });
  const row = {
    id: "12", uid: 12, subject: "Morning meeting", from: "lin@example.test",
    sender: "lin@example.test", replyTo: "lin@example.test", date: "2026-12-20", snippet: "Preview",
  };
  const transport = vi.fn(async request => {
    switch (request.kind) {
      case "credentialStatus": return { enabled: false, configured: false };
      case "status": return { connected: false, read: false, send: false };
      case "cachedLabels": case "cachedFolders": return [];
      case "cachedPage": return gmail ? { items: [row], nextCursor: null } : { messages: [row], uidValidity: 8, next: null };
      case "cachedBody": return { ...row, text: "Saved details", plainText: "Saved details", summary: row };
      case "replyDraft": case "forwardDraft": return receipt;
      default: throw Error("Unexpected adapter operation");
    }
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  render(<Mail isolated invoke={local as Invoke} transport={gmail ? undefined : transport as Invoke}
    gmailTransport={gmail ? transport as Invoke : undefined} />);
  return { local, transport, confirm };
}

it.each([
  ["Gmail", "Reply", { id: "partial", revision: 1 }],
  ["Gmail", "Forward", { ...created, attachments: [null] }],
  ["Alibaba", "Reply", null],
  ["Alibaba", "Forward", { ...created, recipient: undefined }],
  ["Gmail", "Reply", { ...created, id: original.id }],
  ["Gmail", "Reply", { ...created, account: "b" }],
  ["Alibaba", "Reply", { ...created, accountId: "b" }],
  ["Gmail", "Reply", { ...created, account: "a", accountId: "b" }],
  ["Alibaba", "Forward", undefined],
  ["Alibaba", "Forward", { ...created, recipient: "", accountId: "b" }],
  ["Gmail", "Forward", { ...created, recipient: "", attachments: [{ id: "extra", name: "extra.txt", size: 8 }] }],
  ["Gmail", "Forward", created],
] as const)("does not replace unsaved edits with an invalid %s %s result (%#)", async (provider, action, receipt) => {
  const { local, transport, confirm } = setup(provider === "Gmail", receipt);
  fireEvent.click(await screen.findByRole("button", { name: /Morning meeting/ }));
  await screen.findByText("Saved details");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: original.subject })); });
  const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message body" });
  fireEvent.change(input, { target: { value: "My local edits" } });
  const before = local.mock.calls.length;
  const start = screen.getByRole("button", { name: action === "Reply" ? "Reply to email" : "Forward email" });
  await act(async () => { fireEvent.click(start); });
  expect(confirm).toHaveBeenCalledOnce();
  const alert = screen.getByText(warning);
  expect(alert.getAttribute("role")).toBe("alert");
  expect(alert.closest("article")).toBe(start.closest("article"));
  expect(screen.getByRole("button", { name: original.subject, pressed: true })).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Message body" })).toHaveProperty("value", "My local edits");
  expect(screen.getByRole("button", { name: "Save draft" }).matches(":disabled")).toBe(false);
  expect(local.mock.calls).toHaveLength(before);
  expect(transport.mock.calls.filter(([request]) => ["replyDraft", "forwardDraft", "read", "send"].includes(request.kind)))
    .toHaveLength(1);
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
});
