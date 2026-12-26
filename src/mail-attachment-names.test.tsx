import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import type { Invoke } from "./index";
import { MailAttachmentBatch, MailAttachmentBatchButton } from "./MailAttachmentBatch";
import { MailAttachments } from "./MailAttachments";

afterEach(cleanup);

const parts = [
  { id: 8, name: "稿件.txt", selection: "original", size: 23 },
  { id: 7, name: "其他.txt", selection: "other", size: 23 },
  { id: 2, name: "稿件.txt", selection: "second", size: 23 },
];
const message = { accountId: "editor", folder: "Archive", uidValidity: 67, uid: 2 };
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));

it("distinguishes canonically equivalent filenames and describes the chosen image without rewriting its name", async () => {
  setLocale("en");
  const original = "re\u0301sume\u0301.png";
  const images = ["résumé.png", original].map((name, id) => ({ id, name, size: 3, selection: "part-" + id }));
  const preview = vi.fn().mockResolvedValue({ kind: "image", png: "iVBORw0KGgo=" });
  render(<MailAttachments message={message} items={images} invoke={preview as Invoke} />);
  expect(button("Preview attachment résumé.png · 1 of 2")).toBeTruthy();
  click("Preview attachment " + original + " · 2 of 2");
  await screen.findByRole("img", { name: original + " · 2 of 2" });
  expect(preview).toHaveBeenCalledExactlyOnceWith({
    kind: "downloadAttachment", ...message, part: 1, selection: "part-1", preview: true, requestId: expect.any(String),
  });
});

it("keeps the original part number and filename in a reversed batch when one duplicate is skipped", async () => {
  setLocale("zh-CN");
  const prepare = vi.fn(async request => request.kind === "prepare" ? { batchId: "preview", rows: [
    { fileName: "稿件.txt", conflict: false }, { fileName: "稿件 (2).txt", conflict: true },
  ] } : null);
  const save = vi.fn().mockResolvedValue({ saved: true });
  render(<MailAttachmentBatch invoke={prepare as Invoke}>
    <MailAttachmentBatchButton />
    <MailAttachments message={message} items={parts} invoke={save as Invoke} />
  </MailAttachmentBatch>);

  expect(button("预览附件 稿件.txt · 同名 2/2").closest("li")?.textContent).toContain("稿件.txt · 同名 2/2");
  expect(button("下载附件 其他.txt")).toBeTruthy();
  click("加入批量保存 稿件.txt · 同名 2/2");
  expect(button("从待保存列表移除 稿件.txt · 同名 2/2").getAttribute("aria-pressed")).toBe("true");
  click("加入批量保存 稿件.txt · 同名 1/2");
  click("预览待保存附件（2）");
  const dialog = within(await screen.findByRole("dialog", { name: "预览附件保存文件名" }));
  expect(prepare).toHaveBeenCalledExactlyOnceWith({ kind: "prepare", items: [
    { name: "稿件.txt", selection: "second" }, { name: "稿件.txt", selection: "original" },
  ] });
  const rows = dialog.getAllByRole("listitem");
  expect(rows[0].textContent).toContain("稿件.txt · 同名 2/2 → 稿件.txt");
  expect(rows[1].textContent).toContain("稿件.txt · 同名 1/2 → 稿件 (2).txt");
  fireEvent.click(dialog.getByRole("checkbox", { name: "跳过附件 稿件.txt · 同名 1/2" }));
  click("保存所选附件");
  await dialog.findByText("附件已保存。");
  expect(prepare).toHaveBeenLastCalledWith({ kind: "commit", batchId: "preview", indices: [0] });
  expect(save).toHaveBeenCalledExactlyOnceWith({
    kind: "downloadAttachment", ...message, part: 2, selection: "second", batch: { batchId: "preview", index: 0 },
  });
});

it("keeps a single queued duplicate identifiable after switching emails and a failed save", async () => {
  setLocale("en");
  const prepare = vi.fn(async request => request.kind === "prepare" ? { batchId: "one", rows: [
    { fileName: "稿件.txt", conflict: false },
  ] } : null);
  const save = vi.fn().mockRejectedValue(Error("mail_attachment_save_failed"));
  const show = (id: string) => <MailAttachmentBatch invoke={prepare as Invoke}>
    <MailAttachmentBatchButton />
    <MailAttachments message={{ accountId: "writer", id }} messageTitle={id}
      items={id === "first" ? parts : [{ ...parts[0], selection: "unrelated" }]} invoke={save as Invoke} />
  </MailAttachmentBatch>;
  const view = render(show("first"));
  click("Queue attachment 稿件.txt · 2 of 2");
  view.rerender(show("next"));
  expect(button("Queue attachment 稿件.txt")).toBeTruthy();
  click("Review queued attachments (1)");
  const dialog = within(await screen.findByRole("dialog", { name: "Preview attachment filenames" }));
  expect(dialog.getByRole("listitem").textContent).toContain("first · 稿件.txt · 2 of 2 → 稿件.txt");
  click("Save selected attachments");
  await dialog.findByRole("alert");
  expect(save).toHaveBeenCalledExactlyOnceWith({
    kind: "downloadAttachment", accountId: "writer", id: "first", part: 2, selection: "second",
    batch: { batchId: "one", index: 0 },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Remove attachment from queue 稿件.txt · 2 of 2" }));
  expect(dialog.getByText("Attachment skipped.")).toBeTruthy();
});
