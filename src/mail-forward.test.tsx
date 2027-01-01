import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { forwardMessage, MailDraftActions } from "./MailMessageActions";

afterEach(cleanup);

const source = { accountId: "one", folder: "Archive", uid: 1, uidValidity: 2 };
const files = [0, 1].map(id => ({ id, name: "report.txt", size: 10, selection: "v-" + id, forwardVersion: 1 as const }));
const draft = { id: "draft", recipient: "", body: "> Welcome", subject: "Fwd: Report", revision: 1 };
const attachments = files.map(file => ({ id: "copy-" + file.id, name: file.name, size: file.size }));

it.each([
  { selection: "   " }, { id: 0 }, { id: -1 }, { id: 1.5 }, { size: -1 }, { size: 1.5 }, { forwardVersion: undefined },
])("keeps an unusable selection on the text-only path (%#)", async invalid => {
  setLocale("en");
  const parts = [files[0], { ...files[1], ...invalid }];
  const forward = vi.fn();
  render(<MailDraftActions files={parts} forward={forward} />);
  const option = screen.getByLabelText("Include attachments (2)");
  expect(option).toHaveProperty("disabled", true);
  expect(option.getAttribute("aria-description")).toContain("Save them");
  fireEvent.click(screen.getByRole("button", { name: "Forward email" }));
  expect(forward).toHaveBeenCalledExactlyOnceWith(undefined);
  const invoke = vi.fn();
  await expect(forwardMessage(invoke, source, parts)).rejects.toThrow("mail_inbox_changed");
  expect(invoke).not.toHaveBeenCalled();
});

it.each([
  { recipient: "someone@example.test" }, { gmailReply: true }, { account: "two" },
  { accountId: "two" }, { account: "one", accountId: "two" },
  { attachments: [attachments[0], attachments[0]] }, { attachments: [attachments[0]] },
  { attachments: [attachments[0], { ...attachments[1], size: 11 }] },
  { attachments: [attachments[0], { ...attachments[1], name: "other.txt" }] },
])("does not open an unexpected draft or retry after forwarding (%#)", async mismatch => {
  const invoke = vi.fn().mockResolvedValue({ ...draft, attachments, ...mismatch });
  await expect(forwardMessage(invoke, source, files)).rejects.toThrow("mail_draft_unconfirmed");
  expect(invoke).toHaveBeenCalledOnce();
});

it("checks that an unchecked forward did not add attachments", async () => {
  const invoke = vi.fn().mockResolvedValue({ ...draft, attachments });
  await expect(forwardMessage(invoke, source)).rejects.toThrow("mail_draft_unconfirmed");
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ kind: "forwardDraft", ...source });
});

it("allows equal display names with distinct identities and unchanged legacy receipts", async () => {
  const saved = { ...draft, attachments, account: source.accountId, accountId: source.accountId };
  const invoke = vi.fn().mockResolvedValueOnce(saved).mockResolvedValueOnce(draft);
  expect(await forwardMessage(invoke, source, files)).toEqual(saved);
  expect(invoke.mock.calls[0]).toEqual([{ kind: "forwardWithAttachmentsV1", ...source,
    parts: [{ id: 0, selection: "v-0" }, { id: 1, selection: "v-1" }] }]);
  expect(await forwardMessage(invoke, source)).toEqual(draft);
});
