import { expect, it, vi } from "vitest";
import type { Draft, Invoke } from "../src";
import { accounts, provider } from "./fixtures";
import { memoryMail } from "./memory";

const inbox = { accountId: "demo-a", uidValidity: 1, uid: 1 };
const archive = { ...inbox, folder: "Archive" };
const gmail = { accountId: "demo-g", id: "2" };
const list = (local: Invoke, account: string) => local<Draft[]>({ kind: "drafts", account });

it("derives editable local replies from the original account, folder and message", async () => {
  const local = memoryMail();
  const imap = provider(false, local);
  const google = provider(true, local);
  const fake = { recipient: "wrong@example.test", subject: "Other", body: "Other", gmailReply: true };
  const first = await imap<Draft>({ kind: "replyDraft", ...inbox, ...fake });
  const second = await imap<Draft>({ kind: "replyDraft", ...archive });
  const third = await google<Draft>({ kind: "replyDraft", ...gmail });
  expect(first).toEqual({ id: expect.any(String), revision: 1, recipient: "Lin@example.test", subject: "Re: Editorial calendar", body: "" });
  expect(second).toEqual({ ...first, id: expect.any(String), subject: "Re: Archived note" });
  expect(third).toEqual({ id: expect.any(String), revision: 1, recipient: "Jun@example.test", subject: "Re: 设计评审安排", body: "" });
  expect(new Set([first.id, second.id, third.id]).size).toBe(3);
  expect(await list(local, inbox.accountId)).toEqual([second, first]);
  expect(await list(local, gmail.accountId)).toEqual([third]);
  await local({ kind: "save", account: gmail.accountId, ...third, body: "收到，谢谢" });
  expect(await list(local, gmail.accountId)).toEqual([{ ...third, revision: 2, body: "收到，谢谢" }]);
});

it("rejects stale attachment selections instead of silently creating a text-only forward", async () => {
  const local = memoryMail();
  const imap = provider(false, local);
  const parts = [{ id: 0, selection: "editor-outline" }, { id: 1, selection: "editor-checklist" }];
  for (const invalid of [undefined, [], parts.slice(1), [parts[0], parts[0]]]) {
    await expect(imap({ ...inbox, kind: "forwardWithAttachmentsV1", parts: invalid })).rejects.toThrow();
  }
  await expect(imap({ ...archive, kind: "forwardWithAttachmentsV1", parts: parts.slice(0, 1) })).rejects.toThrow();
  expect(await list(local, inbox.accountId)).toEqual([]);
});

it.each([archive, gmail])("quotes only the fixed message text on forwarding from $accountId", async source => {
  const local = memoryMail();
  const invoke = provider(source === gmail, local);
  const before = await invoke<{ sender: string; subject: string; date: string; text: string }>({ kind: "cachedBody", ...source });
  const draft = await invoke<Draft>({ kind: "forwardDraft", ...source, attachments: ["extra"], text: "spoofed" });
  expect(draft).toEqual({ id: expect.any(String), revision: 1, recipient: "", subject: "Fwd: " + before.subject,
    body: ["", "", "---------- Forwarded message ----------", "From: " + before.sender,
      "Date: " + before.date, "Subject: " + before.subject, "", "> " + before.text, ""].join("\n") });
  expect(await list(local, source.accountId)).toEqual([draft]);
  expect(await invoke({ kind: "cachedBody", ...source })).toEqual(before);
  await expect(invoke({ kind: "send", ...source, draftId: draft.id })).rejects.toThrow("Offline demo");
});

it.each(["replyDraft", "forwardDraft"])("rejects stale or mismatched %s sources before writing", async kind => {
  const local = memoryMail();
  const imap = provider(false, local);
  const google = provider(true, local);
  for (const invalid of [{ uidValidity: 2 }, { folder: "unknown" }, { uid: "1" }, { uid: 4 },
    { accountId: "demo-g" }, { accountId: "missing" }, { accountId: ["demo-a"] }]) {
    await expect(imap({ kind, ...inbox, ...invalid })).rejects.toThrow();
  }
  for (const invalid of [{ id: 2 }, { id: "" }, { id: "20" }, { accountId: "demo-a" }]) {
    await expect(google({ kind, ...gmail, ...invalid })).rejects.toThrow();
  }
  const removed = vi.fn(async () => [accounts[0]]);
  await expect(provider(true, removed as Invoke)({ kind, ...gmail })).rejects.toThrow("mail_account_not_found");
  expect(removed.mock.calls).toEqual([[{ kind: "accounts" }]]);
  await expect(provider(false)({ kind, ...inbox })).rejects.toThrow();
  expect(await list(local, inbox.accountId)).toEqual([]);
  expect(await list(local, gmail.accountId)).toEqual([]);
});

it("surfaces an unreadable save receipt and does not retry implicitly", async () => {
  const local = vi.fn(async (r: Record<string, unknown>) => r.kind === "accounts" ? accounts : { revision: 1 });
  await expect(provider(true, local as Invoke)({ kind: "replyDraft", ...gmail })).rejects.toThrow("mail_storage");
  expect(local.mock.calls.map(([r]) => r.kind)).toEqual(["accounts", "save"]);
});
