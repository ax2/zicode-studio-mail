import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { MailAttachmentBatch, MailAttachmentBatchButton } from "./MailAttachmentBatch";
import { MailAttachments } from "./MailAttachments";
import type { Invoke } from "./index";
import { setLocale } from "@zicode/studio-sdk";

afterEach(cleanup);

it.each(["prepare", "review", "commit", "download"])(
  "retires the previous batch source during %s without remounting the editor", async phase => {
    setLocale("en");
    const items = ["left.txt", "right.txt"].map((name, id) => ({
      id, name, size: 4, selection: (id ? "b" : "a").repeat(64),
    }));
    const plan = { batchId: "shared", rows: items.map(item => ({ fileName: item.name, conflict: false })) };
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    const original = vi.fn(async request => request.kind === phase ? pending : request.kind === "prepare" ? plan : null);
    const originalFile = vi.fn(async () => phase === "download" ? pending : { saved: true });
    const replacement = vi.fn(async request => request.kind === "prepare" ? { ...plan, rows: plan.rows.slice(0, 1) } : null);
    const replacementFile = vi.fn(async () => ({ saved: true }));
    const app = (batch: Invoke, download: Invoke) => <MailAttachmentBatch invoke={batch}>
      <input aria-label="Draft"/>
      <MailAttachmentBatchButton/>
      <MailAttachments message={{ accountId: "a", id: "same" }} items={items} invoke={download}/>
    </MailAttachmentBatch>;
    const view = render(app(original as Invoke, originalFile as Invoke));
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    fireEvent.change(screen.getByLabelText("Draft"), { target: { value: "Keep my edit" } });
    click("Queue attachment left.txt");
    click("Queue attachment right.txt");
    click("Review queued attachments (2)");
    if (phase !== "prepare") {
      await screen.findByRole("dialog");
      if (phase !== "review") click("Save selected attachments");
      if (phase === "download") await waitFor(() => expect(originalFile).toHaveBeenCalledOnce());
    }
    view.rerender(app(replacement as Invoke, replacementFile as Invoke));
    expect(screen.getByLabelText("Draft")).toHaveProperty("value", "Keep my edit");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: /Review queued/ })).toBeNull();
    expect(replacement).not.toHaveBeenCalled();
    click("Queue attachment left.txt");
    click("Review queued attachments (1)");
    const dialog = within(await screen.findByRole("dialog"));
    await act(async () => finish(phase === "prepare" ? plan : { saved: true }));
    expect(original).toHaveBeenLastCalledWith({ kind: "cancel", batchId: plan.batchId });
    expect(original.mock.calls.filter(([request]) => request.kind === "cancel")).toHaveLength(1);
    expect(originalFile).toHaveBeenCalledTimes(phase === "download" ? 1 : 0);
    expect(dialog.getAllByRole("listitem")).toHaveLength(1);
    expect(dialog.queryByRole("alert")).toBeNull();
    expect(replacement).toHaveBeenCalledOnce();
    click("Save selected attachments");
    await dialog.findByText("Attachment saved.");
    expect(replacementFile).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ part: 0 }));
    click("Done");
  },
);

it("ignores an old picker error while a new picker is pending after returning to the same source", async () => {
  setLocale("en");
  let fail!: (reason: Error) => void, finish!: () => void;
  const first = new Promise((_resolve, reject) => { fail = reject; });
  const second = new Promise<null>(resolve => { finish = () => resolve(null); });
  const batch = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
  const download = vi.fn();
  const app = (invoke: Invoke) => <MailAttachmentBatch invoke={invoke}>
    <MailAttachmentBatchButton/>
    <MailAttachments invoke={download} message={{ accountId: "a", id: "same" }}
      items={[{ id: 1, name: "sample", size: 4, selection: "c".repeat(64) }]}/>
  </MailAttachmentBatch>;
  const view = render(app(batch));
  const open = () => {
    fireEvent.click(screen.getByRole("button", { name: "Queue attachment sample" }));
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Review queued attachments (1)" });
    fireEvent.click(button);
    return button;
  };
  open();
  view.rerender(app(vi.fn()));
  view.rerender(app(batch));
  const current = open();
  await act(async () => fail(Error("mail_storage")));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(current.disabled).toBe(true);
  await act(async () => finish());
  expect(current.disabled).toBe(false);
  expect(batch).toHaveBeenCalledTimes(2);
  expect(download).not.toHaveBeenCalled();
});

it("queues same-named attachments across messages, cancels without writes, skips and only retries the failed row", async () => {
  setLocale("en");
  const a = "a".repeat(64), b = "b".repeat(64), skip = "c".repeat(64);
  const plan = { batchId: "preview-id", rows: [
    { fileName: "invoice (2).pdf", conflict: true },
    { fileName: "invoice (3).pdf", conflict: true },
    { fileName: "skip.pdf", conflict: false },
  ] };
  const batch = vi.fn(async (request: Record<string, unknown>) => request.kind === "prepare" ? plan : null);
  let shouldFail = true;
  const download = vi.fn(async (request: Record<string, unknown>) => {
    if (request.selection === b && shouldFail) {
      shouldFail = false;
      throw new Error("mail_attachment_save_failed");
    }
    return { saved: true };
  });
  function Harness() {
    const [second, showSecond] = useState(false);
    return <MailAttachmentBatch invoke={batch as Invoke}>
      <button type="button" onClick={() => showSecond(true)}>Read second email</button>
      <MailAttachmentBatchButton />
      {second
        ? <MailAttachments key="second" message={{ accountId: "alibaba", uidValidity: 7, uid: 44 }} messageTitle="Second email"
            invoke={download as Invoke} items={[
              { id: 0, name: "invoice.pdf", size: 13, selection: b },
              { id: 1, name: "skip.pdf", size: 13, selection: skip },
            ]} />
        : <MailAttachments key="first" message={{ accountId: "gmail", id: "mail-one" }} messageTitle="First email"
            invoke={download as Invoke} items={[{ id: 0, name: "invoice.pdf", size: 13, selection: a }]} />}
    </MailAttachmentBatch>;
  }
  render(<Harness />);
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  click("Queue attachment invoice.pdf");
  click("Read second email");
  click("Queue attachment invoice.pdf");
  click("Queue attachment skip.pdf");
  click("Review queued attachments (3)");
  let dialog = await screen.findByRole("dialog", { name: "Preview attachment filenames" });
  expect(dialog.textContent).toContain("First email");
  expect(dialog.textContent).toContain("Second email");
  expect(dialog.textContent).toContain("invoice (2).pdf");
  expect(dialog.textContent).toContain("invoice (3).pdf");
  expect(within(dialog).getAllByText("Name conflict")).toHaveLength(2);
  expect(download).not.toHaveBeenCalled();
  click("Cancel");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(batch).toHaveBeenLastCalledWith({ kind: "cancel", batchId: "preview-id" });
  expect(download).not.toHaveBeenCalled();

  click("Review queued attachments (3)");
  dialog = await screen.findByRole("dialog", { name: "Preview attachment filenames" });
  fireEvent.click(within(dialog).getAllByRole("checkbox", { name: "Skip attachment" })[2]);
  click("Save selected attachments");
  await within(dialog).findByRole("alert");
  expect(batch).toHaveBeenLastCalledWith({ kind: "commit", batchId: "preview-id", indices: [0, 1] });
  expect(download.mock.calls.map(([request]) => request.selection)).toEqual([a, b]);
  expect(download.mock.calls[0][0]).toMatchObject({ accountId: "gmail", id: "mail-one", batch: { index: 0 } });
  expect(download.mock.calls[1][0]).toMatchObject({ accountId: "alibaba", uid: 44, batch: { index: 1 } });
  expect(within(dialog).getByText("Attachment skipped.")).toBeTruthy();

  click("Retry failed attachments");
  await waitFor(() => expect(within(dialog).getAllByText("Attachment saved.")).toHaveLength(2));
  expect(download.mock.calls.map(([request]) => request.selection)).toEqual([a, b, b]);
  click("Done");
  expect(screen.queryByRole("button", { name: "Review queued attachments (3)" })).toBeNull();
});

it("keeps unconfirmed downloads in the queue and retries only the uncertain row", async () => {
  setLocale("en");
  const items = ["left", "right"].map((name, id) => ({ id, name, selection: (id ? "b" : "a").repeat(64), size: 42 }));
  const plan = { batchId: "demo", rows: items.map(item => ({ fileName: item.name, conflict: false })) };
  const batch = vi.fn(async request => request.kind === "prepare" ? plan : null);
  const download = vi.fn().mockResolvedValueOnce({ saved: true }).mockResolvedValueOnce({ saved: "false" })
    .mockResolvedValueOnce({ saved: true });
  render(<MailAttachmentBatch invoke={batch as Invoke}>
    <MailAttachmentBatchButton/>
    <MailAttachments message={{ accountId: "demo", uid: 3, uidValidity: 1 }} items={items} invoke={download as Invoke} />
  </MailAttachmentBatch>);
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  click("Queue attachment left");
  click("Queue attachment right");
  click("Review queued attachments (2)");
  const dialog = within(await screen.findByRole("dialog", { name: "Preview attachment filenames" }));
  click("Save selected attachments");
  await dialog.findByText("Could not confirm the attachment was saved. Check the destination before retrying.");
  expect(dialog.getAllByText("Attachment saved.")).toHaveLength(1);
  expect(download).toHaveBeenCalledTimes(2);
  click("Retry failed attachments");
  await waitFor(() => expect(dialog.getAllByText("Attachment saved.")).toHaveLength(2));
  expect(download.mock.calls.map(([request]) => request.part)).toEqual([0, 1, 1]);
  expect(download.mock.calls[2]).toEqual(download.mock.calls[1]);
  expect(batch.mock.calls.filter(([request]) => request.kind === "commit")).toHaveLength(1);
});

it("removes an inaccessible failed attachment without losing other queued retries", async () => {
  setLocale("en");
  const stale = "a".repeat(64);
  const retry = "b".repeat(64);
  const batchId = "preview-id";
  const batch = vi.fn(async (request: Record<string, unknown>) => request.kind === "prepare" ? {
    batchId,
    rows: [{ fileName: "stale.pdf", conflict: false }, { fileName: "retry.pdf", conflict: false }],
  } : null);
  const staleDownload = vi.fn(async () => { throw Error("mail_attachment_changed"); });
  const retryDownload = vi.fn()
    .mockRejectedValueOnce(Error("mail_attachment_save_failed"))
    .mockResolvedValueOnce({ saved: true });

  function attachments(second: boolean) {
    return <MailAttachmentBatch invoke={batch as Invoke}>
      <MailAttachmentBatchButton />
      {second
        ? <MailAttachments key="retry" message={{ accountId: "alibaba", uid: 4, uidValidity: 9 }}
            invoke={retryDownload as Invoke} items={[{ id: 0, name: "retry.pdf", size: 2, selection: retry }]} />
        : <MailAttachments key="stale" message={{ accountId: "gmail", id: "stale-message" }}
            invoke={staleDownload as Invoke} items={[{ id: 0, name: "stale.pdf", size: 1, selection: stale }]} />}
    </MailAttachmentBatch>;
  }
  const { rerender } = render(attachments(false));
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  click("Queue attachment stale.pdf");
  rerender(attachments(true));
  expect(screen.queryByRole("button", { name: "Remove attachment from queue stale.pdf" })).toBeNull();
  click("Queue attachment retry.pdf");
  click("Review queued attachments (2)");
  const dialog = await screen.findByRole("dialog", { name: "Preview attachment filenames" });
  click("Save selected attachments");
  await waitFor(() => expect(within(dialog).getAllByRole("alert")).toHaveLength(2));

  const failedRows = within(dialog).getAllByRole("listitem");
  const remove = within(failedRows[0]).getByRole("button", { name: "Remove attachment from queue" });
  remove.focus();
  fireEvent.click(remove);
  expect(document.activeElement).toBe(within(dialog).getByRole("heading", { name: "Preview attachment filenames" }));
  expect(within(failedRows[0]).getByText("Attachment skipped.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Review queued attachments (1)" })).toBeTruthy();
  click("Retry failed attachments");
  await within(failedRows[1]).findByText("Attachment saved.");
  expect(staleDownload).toHaveBeenCalledTimes(1);
  expect(retryDownload).toHaveBeenCalledTimes(2);
  expect(retryDownload).toHaveBeenLastCalledWith(expect.objectContaining({ selection: retry, batch: { batchId, index: 1 } }));
  click("Done");
  expect(screen.queryByRole("button", { name: /Review queued attachments/ })).toBeNull();
});

it.each(["mail_attachment_exists", "mail_attachment_batch_changed"])(
  "previews only failed rows again after %s and requires fresh approval",
  async reason => {
    setLocale("en");
    const selections = ["a", "b", "c"].map(letter => letter.repeat(64));
    const batch = vi.fn(async (request: Record<string, unknown>) => {
      if (request.kind !== "prepare") return null;
      if (Array.isArray(request.items) && request.items.length === 3)
        return { batchId: "first", rows: [1, 2, 3].map(n => ({ fileName: "invoice-" + n, conflict: true })) };
      return { batchId: "again", rows: [{ fileName: "invoice (4).pdf", conflict: true }] };
    });
    const download = vi.fn().mockResolvedValueOnce({ saved: true })
      .mockRejectedValueOnce(new Error(reason)).mockResolvedValueOnce({ saved: true });
    render(<MailAttachmentBatch invoke={batch as Invoke}>
      <MailAttachmentBatchButton />
      {selections.map((selection, i) => <MailAttachments key={selection}
        message={{ accountId: "gmail", id: String(i) }} messageTitle={"Email " + i}
        invoke={download as Invoke} items={[{ id: 0, name: "invoice.pdf", size: 13, selection }]} />)}
    </MailAttachmentBatch>);
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    for (const button of screen.getAllByRole("button", { name: "Queue attachment invoice.pdf" })) fireEvent.click(button);
    click("Review queued attachments (3)");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getAllByRole("checkbox")[2]);
    click("Save selected attachments");
    await within(dialog).findByRole("alert");
    batch.mockResolvedValueOnce(null);
    click("Choose destination again");
    await waitFor(() => expect(screen.getByRole("button", { name: "Choose destination again" }).hasAttribute("disabled")).toBe(false));
    expect(download).toHaveBeenCalledTimes(2);
    click("Choose destination again");
    await within(dialog).findByText("invoice (4).pdf");
    expect(batch).toHaveBeenLastCalledWith({ kind: "cancel", batchId: "first" });
    expect(batch).toHaveBeenCalledWith({ kind: "prepare", items: [{ name: "invoice.pdf", selection: selections[1] }] });
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(1);
    expect(download).toHaveBeenCalledTimes(2);
    click("Save selected attachments");
    await within(dialog).findByText("Attachment saved.");
    expect(batch).toHaveBeenLastCalledWith({ kind: "commit", batchId: "again", indices: [0] });
    expect(download).toHaveBeenCalledTimes(3);
    expect(download).toHaveBeenLastCalledWith(expect.objectContaining({ selection: selections[1], batch: { batchId: "again", index: 0 } }));
  },
);

it.each([
  { batchId: "", rows: [{ fileName: "file.txt", conflict: false }] },
  { batchId: "invalid", rows: [] },
  { batchId: "invalid", rows: [{ fileName: "  ", conflict: false }] },
  { batchId: "invalid", rows: [{ fileName: "C:\\private\\file.txt", conflict: false }] },
  { batchId: "invalid", rows: [{ fileName: "/private/file.txt", conflict: false }] },
  { batchId: "invalid", rows: [{ fileName: "file.txt", conflict: "false" }] },
])("keeps the queue and rejects a malformed filename preview (%j)", async plan => {
  setLocale("en");
  const valid = { batchId: "valid", rows: [{ fileName: "file (2).txt", conflict: true }] };
  const prepare = vi.fn().mockResolvedValueOnce(plan).mockResolvedValueOnce(valid);
  const batch = vi.fn(async request => request.kind === "prepare" ? prepare() : null);
  const download = vi.fn();
  render(<MailAttachmentBatch invoke={batch as Invoke}>
    <MailAttachmentBatchButton/>
    <MailAttachments invoke={download} message={{ accountId: "a", id: "mail" }}
      items={[{ id: 1, name: "file.txt", size: 5, selection: "a".repeat(64) }]}/>
  </MailAttachmentBatch>);
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  click("Queue attachment file.txt");
  await act(async () => { click("Review queued attachments (1)"); });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("alert").textContent).toBe("Could not verify attachment filenames. Choose the destination again.");
  const cancellations = batch.mock.calls.filter(([request]) => request.kind === "cancel");
  expect(cancellations).toEqual(plan.batchId ? [[{ kind: "cancel", batchId: plan.batchId }]] : []);
  click("Review queued attachments (1)");
  // The filename mounts before the effect opens the dialog.
  const dialog = await screen.findByRole("dialog", { name: "Preview attachment filenames" });
  expect(within(dialog).getByText("file (2).txt")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(batch).toHaveBeenLastCalledWith({ kind: "cancel", batchId: valid.batchId });
  expect(batch).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "commit" }));
  expect(download).not.toHaveBeenCalled();
});

it("excludes skipped items when approval expires before the first download", async () => {
  setLocale("en");
  const a = "a".repeat(64), b = "b".repeat(64);
  const row = { fileName: "invoice.pdf", conflict: false };
  const batch = vi.fn().mockResolvedValue(null).mockResolvedValueOnce({ batchId: "expired", rows: [row, row] })
    .mockRejectedValueOnce(Error("mail_attachment_batch_changed"))
    .mockResolvedValueOnce({ batchId: "new", rows: [row] });
  const download = vi.fn();
  render(<MailAttachmentBatch invoke={batch}>
    <MailAttachmentBatchButton />
    <MailAttachments message={{ accountId: "gmail", id: "message" }} invoke={download}
      items={[a, b].map((selection, id) => ({ id, name: "invoice.pdf", size: 32, selection }))} />
  </MailAttachmentBatch>);
  fireEvent.click(screen.getByRole("button", { name: "Queue attachment invoice.pdf · 1 of 2" }));
  fireEvent.click(screen.getByRole("button", { name: "Queue attachment invoice.pdf · 2 of 2" }));
  fireEvent.click(screen.getByText("Review queued attachments (2)"));
  fireEvent.click(await screen.findByRole("checkbox", { name: "Skip attachment invoice.pdf · 1 of 2" }));
  fireEvent.click(screen.getByText("Save selected attachments"));
  fireEvent.click(await screen.findByText("Choose destination again"));
  await waitFor(() => expect(screen.getAllByRole("checkbox")).toHaveLength(1));
  expect(screen.getByRole("checkbox", { name: "Skip attachment invoice.pdf · 2 of 2" })).toBeTruthy();
  expect(batch).toHaveBeenCalledWith({ kind: "prepare", items: [{ name: "invoice.pdf", selection: b }] });
  fireEvent.click(screen.getByText("Cancel"));
  expect(batch).toHaveBeenLastCalledWith({ kind: "cancel", batchId: "new" });
  expect(download).not.toHaveBeenCalled();
});
