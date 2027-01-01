import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Invoke } from "./index";
import { MailAttachments } from "./MailAttachments";
import { MailAttachmentBatch, MailAttachmentBatchButton } from "./MailAttachmentBatch";

const gmail = { accountId: "writer", id: "letter" };
const imap = { accountId: "editor", folder: "Notes", uidValidity: 3, uid: 42 };
const files = [
  { id: 7, name: "outline.txt", size: 64, selection: "outline" },
  { id: 8, name: "notes.txt", size: 32, selection: "notes" },
];
const first = { part: 7, selection: "outline" };
const uncertain = "Could not confirm the attachment was saved. Check the destination before retrying.";
const mismatch = "Could not verify this attachment. Close the preview and try again.";
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => act(async () => { fireEvent.click(button(name)); });

beforeEach(() => { setLocale("en"); });
afterEach(cleanup);

it.each([
  [gmail, { accountId: "editor" }], [gmail, { id: "another" }], [gmail, { requestId: "previous" }],
  [imap, { folder: "Archive" }], [imap, { uidValidity: 2 }], [imap, { selection: "notes" }],
] as const)("does not display another preview for %j with %j and allows a fresh request", async (message, conflict) => {
  const download = vi.fn().mockResolvedValueOnce({ kind: "text", text: "Unrelated", ...conflict })
    .mockImplementation(async request => ({ ...request, kind: "text", text: "Correct" }));
  render(<MailAttachments invoke={download} message={message} items={files} />);
  const open = "Preview attachment outline.txt";
  await click(open);
  expect(screen.queryByText("Unrelated")).toBeNull();
  expect(screen.getByRole("alert").textContent).toBe(mismatch);
  const close = button("Close preview");
  expect(document.activeElement).toBe(close);
  fireEvent.keyDown(close, { key: "Escape" });
  expect(document.activeElement).toBe(button(open));
  await click(open);
  expect(screen.getByText("Correct")).toBeTruthy();
  expect(download.mock.calls[0][0].requestId).not.toEqual(download.mock.calls[1][0].requestId);
  expect(download).toHaveBeenCalledTimes(2);
});

it.each([
  [gmail, { saved: true, account: "elsewhere" }], [gmail, { saved: true, provider: "alibaba" }],
  [imap, { saved: false, uid: 41 }], [imap, { saved: true, part: 8 }],
] as const)("does not report saved or canceled for %j with %j", async (message, conflict) => {
  const save = vi.fn().mockResolvedValueOnce(conflict).mockResolvedValueOnce({ ...message, ...first, saved: true });
  render(<MailAttachments invoke={save} message={message} items={files} />);
  const action = "Download attachment outline.txt";
  await click(action);
  expect(screen.getByRole("status").textContent).toBe(uncertain);
  expect(save).toHaveBeenCalledExactlyOnceWith({ kind: "downloadAttachment", ...message, ...first });
  await click(action);
  expect(screen.getByRole("status").textContent).toBe("Attachment saved.");
});

const plan = {
  batchId: "current",
  rows: files.map((item, index) => ({ index, selection: item.selection, fileName: item.name, conflict: false })),
};

async function queued(preview: unknown = plan, approval: unknown = null) {
  const batch = vi.fn(async request => {
    if (request.kind === "prepare") return preview;
    if (request.kind === "commit") return approval;
    return null;
  });
  const download = vi.fn().mockResolvedValue({ saved: true });
  render(<MailAttachmentBatch invoke={batch as Invoke}>
    <MailAttachmentBatchButton />
    <MailAttachments message={imap} items={files} invoke={download} />
  </MailAttachmentBatch>);
  for (const file of files) await click("Queue attachment " + file.name);
  await click("Review queued attachments (2)");
  return { batch, download };
}

it("cancels a valid-looking plan for the wrong attachments before approval", async () => {
  const { batch, download } = await queued({ ...plan, rows: [...plan.rows].reverse() });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("alert").textContent).toMatch(/Could not verify attachment filenames/);
  expect(batch).toHaveBeenLastCalledWith({ kind: "cancel", batchId: plan.batchId });
  expect(button("Review queued attachments (2)")).toHaveProperty("disabled", false);
  expect(download).not.toHaveBeenCalled();
});

it("only removes the verified item and only retries the unconfirmed batch position", async () => {
  const { batch, download } = await queued();
  download.mockResolvedValueOnce({ saved: true, batch: { batchId: plan.batchId, index: 1 } });
  await click("Save selected attachments");
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("alert").textContent).toBe(uncertain);
  expect(dialog.getAllByText("Attachment saved.")).toHaveLength(1);
  expect(button("Review queued attachments (1)")).toBeTruthy();
  expect(download).toHaveBeenCalledTimes(2);
  await click("Retry failed attachments");
  expect(dialog.getAllByText("Attachment saved.")).toHaveLength(2);
  expect(download.mock.calls.map(([request]) => request.batch.index)).toEqual([0, 1, 0]);
  expect(download.mock.calls[0]).toEqual(download.mock.calls[2]);
  expect(batch.mock.calls.map(([request]) => request.kind)).toEqual(["prepare", "commit"]);
});

it("will not download any row on explicit approval of a different batch", async () => {
  const { download } = await queued(plan, { batchId: "previous", indices: [0, 1] });
  await click("Save selected attachments");
  expect(download).not.toHaveBeenCalled();
  expect(button("Choose destination again")).toHaveProperty("disabled", false);
});

it.each([false, { committed: false }, { indices: [1, 0] }, { indices: [0] }, { indices: [0, 0] }])(
  "does not start a partial or unapproved batch (%j)", async approval => {
    const { download } = await queued(plan, approval);
    await click("Save selected attachments");
    expect(download).not.toHaveBeenCalled();
    expect(button("Choose destination again")).toHaveProperty("disabled", false);
    expect(button("Review queued attachments (2)")).toBeTruthy();
  },
);

it.each([
  { batchId: "other" }, { batch: { batchId: "other", index: 0 } }, { index: 1 }, { fileName: "notes.txt" },
  { message: { ...imap, epoch: 9 } }, { accountId: "writer" }, { selection: "notes" }, { part: 8 },
])("retains the failed row when a batch receipt conflicts with %j", async conflict => {
  const { download } = await queued(plan, { committed: true, batchId: "current", indices: [0, 1] });
  download.mockResolvedValueOnce({ saved: true, ...conflict });
  await click("Save selected attachments");
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("alert").textContent).toBe(uncertain);
  expect(dialog.getAllByText("Attachment saved.")).toHaveLength(1);
  expect(download).toHaveBeenCalledTimes(2);
  await click("Done");
  expect(button("Remove attachment from queue outline.txt")).toBeTruthy();
  expect(button("Queue attachment notes.txt")).toBeTruthy();
});
