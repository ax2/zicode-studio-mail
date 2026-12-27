import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MailAttachmentBatch, MailAttachmentBatchButton } from "./MailAttachmentBatch";
import { MailAttachments } from "./MailAttachments";
import type { Invoke } from "./index";

beforeEach(() => setLocale("en"));
afterEach(() => { cleanup(); setLocale("en"); });

const first = { accountId: "private-a", uidValidity: 78, uid: 123456, folder: "INBOX" };
const second = { accountId: "private-b", id: "opaque-gmail-id" };
const filename = "outline.txt";
const file = (selection: string) => ({ name: filename, size: 34, selection, id: 1 });
const destination = (fileName: string) => ({ fileName, conflict: fileName !== filename });
const pair = { batchId: "test-plan", rows: [destination(filename), destination("outline (1).txt")] };
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const details = (item: HTMLElement) => document.getElementById(item.getAttribute("aria-describedby") ?? "")?.textContent;
const editor = { address: "editor@example.test", directory: "INBOX", sender: "lin@example.test" };
const writer = { address: "writer@example.test", directory: "Review", sender: "jun@example.test" };

function queue() {
  const batch = vi.fn(async (request: Record<string, unknown>): Promise<unknown> =>
    request.kind === "prepare" ? pair : null);
  const download = vi.fn(async (_request: Record<string, unknown>) => ({ saved: true }));
  const app = (account: "editor" | "writer") => <MailAttachmentBatch invoke={batch as Invoke}>
    <MailAttachmentBatchButton />
    <MailAttachments messageTitle="Editorial calendar" message={account === "editor" ? first : second}
      origin={account === "editor" ? editor : writer}
      items={[file("part-" + account)]} invoke={download as Invoke} />
  </MailAttachmentBatch>;
  const view = render(app("writer"));
  click("Queue attachment outline.txt");
  view.rerender(app("editor"));
  click("Queue attachment outline.txt");
  click("Review queued attachments (2)");
  return { batch, download };
}

it("identifies the account and message behind each destination, in queue order, without changing the request", async () => {
  const { batch, download } = queue();
  const dialog = within(await screen.findByRole("dialog"));
  const rows = dialog.getAllByRole("listitem");
  const skips = dialog.getAllByRole("checkbox", { name: "Skip attachment" });
  expect(dialog.getByRole("checkbox", { name: "Skip attachment", description: /writer@example\.test.*jun@example\.test.*outline\.txt/ })).toBe(skips[0]);
  expect(details(skips[0])).toContain("Review");
  expect(details(skips[0])).toContain("jun@example.test");
  expect(details(skips[1])).toContain("editor@example.test");
  expect(details(skips[1])).toContain("Inbox");
  expect(details(skips[1])).toContain("outline (1).txt");
  expect(rows[0].textContent).not.toContain(editor.address);
  expect(rows[1].textContent).not.toContain(writer.address);
  expect(rows[0].textContent).toContain("Editorial calendar");
  expect(batch).toHaveBeenCalledExactlyOnceWith({ kind: "prepare", items: [
    { name: filename, selection: "part-writer" }, { name: filename, selection: "part-editor" },
  ] });
  fireEvent.click(skips[1]);
  click("Save selected attachments");
  await dialog.findByText("Attachment saved.");
  expect(batch).toHaveBeenLastCalledWith({ kind: "commit", batchId: pair.batchId, indices: [0] });
  expect(download).toHaveBeenCalledExactlyOnceWith({ kind: "downloadAttachment", ...second, part: 1,
    selection: "part-writer", batch: { batchId: pair.batchId, index: 0 } });
});

it("keeps the failed item's source when removing it or selecting a new destination", async () => {
  const { batch, download } = queue();
  const dialog = within(await screen.findByRole("dialog"));
  download.mockResolvedValueOnce({ saved: true }).mockRejectedValueOnce(Error("mail_attachment_exists"));
  click("Save selected attachments");
  const remove = await dialog.findByRole("button", { name: "Remove attachment from queue" });
  expect(dialog.getByRole("button", { name: "Remove attachment from queue", description: /editor@example\.test.*outline \(1\)\.txt/ })).toBe(remove);
  expect(details(remove)).not.toContain(writer.address);
  batch.mockResolvedValueOnce({ batchId: "second", rows: [destination("outline (2).txt")] });
  click("Choose destination again");
  const skip = await dialog.findByRole("checkbox", { name: "Skip attachment" });
  expect(details(skip)).toContain(editor.address);
  expect(details(skip)).toContain("outline (2).txt");
  expect(details(skip)).not.toContain(writer.address);
  expect(batch).toHaveBeenCalledWith({ kind: "prepare", items: [{ name: filename, selection: "part-editor" }] });
  expect(download).toHaveBeenCalledTimes(2);
});

it.each([first, second])("uses localized fallback text without exposing internal IDs for $accountId", async message => {
  setLocale("zh-CN");
  const batch = vi.fn(async () => ({ batchId: "hidden-plan", rows: [destination(filename)] }));
  render(<MailAttachmentBatch invoke={batch as Invoke}>
    <MailAttachmentBatchButton />
    <MailAttachments message={message} messageTitle={"  "} origin={{ directory: "INBOX", address: editor.address }}
      items={[file("hidden-selection")]} invoke={vi.fn() as Invoke} />
  </MailAttachmentBatch>);
  click("加入批量保存 outline.txt");
  click("预览待保存附件（1）");
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("无主题");
  expect(dialog.textContent).toContain("收件箱");
  expect(dialog.innerHTML).not.toMatch(/hidden-(selection|plan)|opaque-gmail-id|123456|private-[ab]/);
});

it("omits unavailable sender metadata without hiding the filename or failing review", async () => {
  const batch = vi.fn(async () => ({ batchId: "test", rows: [destination(filename)] }));
  render(<MailAttachmentBatch invoke={batch as Invoke}>
    <MailAttachmentBatchButton />
    <MailAttachments message={second} origin={{ sender: 42 as unknown as string, directory: null }}
      items={[file("item")]} invoke={vi.fn() as Invoke} />
  </MailAttachmentBatch>);
  click("Queue attachment outline.txt");
  click("Review queued attachments (1)");
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByRole("checkbox", { description: /No subject.*outline\.txt/ })).toBeTruthy();
  expect(dialog.queryByText(/Mail from/)).toBeNull();
});

it("can distinguish the same IMAP UID in two folders of one account", async () => {
  const batch = vi.fn(async () => pair);
  render(<MailAttachmentBatch invoke={batch as Invoke}>
    <MailAttachmentBatchButton />
    {["INBOX", "Archive"].map(directory => <MailAttachments key={directory} messageTitle="Notes"
      message={{ ...first, folder: directory }} origin={{ ...editor, directory }}
      items={[file("part-" + directory)]} invoke={vi.fn() as Invoke} />)}
  </MailAttachmentBatch>);
  const files = screen.getAllByRole("button", { name: "Queue attachment outline.txt" });
  fireEvent.click(files[1]);
  fireEvent.click(files[0]);
  click("Review queued attachments (2)");
  const skips = within(await screen.findByRole("dialog")).getAllByRole("checkbox");
  expect(details(skips[0])).toContain("Archive");
  expect(details(skips[1])).toContain("Inbox");
});
