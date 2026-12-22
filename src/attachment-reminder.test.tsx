import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { needsAttachmentReminder } from "./attachment-reminder";
import { MailDelivery } from "./MailDelivery";
import type { Invoke } from "./index";

afterEach(cleanup);

const attachment = { id: "file", name: "sample.pdf", size: 20 };
it.each([
  ["", "请查收附件。", true],
  ["", "随信附上样本", true],
  ["", "ATTACHED is a sample.", true],
  ["", "Please check the attachments.", true],
  ["", "unattached or reattachment", false],
  ["Attachment for review", "", true],
  ["回复：附件", "谢谢", false],
  ["Re: Attachment", "Thanks\r\n > Attached\r\n＞附件", false],
  ["", "Thanks\nOn Jan 2, Pat wrote:\nPlease see attachment.", false],
  ["", "收到\n小明 写道：\n附件", false],
  ["", "Thanks\n-----Original Message-----\nAttachments: file", false],
  ["", "Thanks\n---------- Forwarded message ---------\nAttached", false],
  ["", "收到\n发件人：小明\n发送时间：昨天\n附件", false],
  ["", "Thanks\nFrom: Pat\nSent: Monday\nAttached", false],
  ["", "On Monday, Sue wrote:\n> question\nSee attached.\n> next", true],
  ["", "回复如下\n> 资料\n请见附件", true],
] as const)("checks current text in %s / %s", (subject, body, expected) => {
  expect(needsAttachmentReminder({ subject, body })).toBe(expected);
  expect(needsAttachmentReminder({ subject, body, attachments: [attachment] })).toBe(false);
});

it.each(["gmail", "alibaba"] as const)("lets %s return, cancel, then explicitly send once without files", async provider => {
  setLocale("en");
  const onReturnToEditor = vi.fn();
  const invoke = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({status: "accepted"});
  const draft = { id: "draft", revision: 3, recipient: "reader@example.test", subject: "Report",
    body: provider === "gmail" ? "Please see attached" : "请见附件" };
  render(<MailDelivery provider={provider} id="sender" configured draft={draft} address="sender@example.test"
    onReturnToEditor={onReturnToEditor} invoke={invoke as Invoke} />);
  const review = screen.getByRole("button", { name: "Review before sending" });
  await waitFor(() => expect(review.matches(":disabled")).toBe(false));
  fireEvent.click(review);
  expect(screen.getByRole("alert").textContent).toContain("no files");
  expect(screen.queryByText("Confirm and send email")).toBeNull();
  fireEvent.click(screen.getByText("Return to editing"));
  expect(onReturnToEditor).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(review);
  fireEvent.click(screen.getByText("Cancel"));
  expect(invoke.mock.calls).toHaveLength(1);
  fireEvent.click(review);
  const button = screen.getByText("Send without attachments");
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByText("The mail server accepted this message.");
  expect(invoke.mock.calls.slice(1)).toEqual([[{kind: "send", accountId: "sender", draftId: "draft", revision: 3, confirmed: true}]]);
  expect(screen.queryByText("Send without attachments")).toBeNull();
});
