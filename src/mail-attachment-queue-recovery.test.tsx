import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MailAttachmentBatch, MailAttachmentBatchButton } from "./MailAttachmentBatch";
import { MailAttachments } from "./MailAttachments";
import { type Invoke, Mail } from "./index";

beforeEach(() => setLocale("en"));
afterEach(() => { cleanup(); setLocale("en"); });

const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const fileName = "notes.txt";
const row = { fileName, conflict: false };
const invalid = { batchId: "untrusted-plan", rows: [] };
const valid = { batchId: "retry-plan", rows: [row] };
const editor = "editor@example.test";
const writer = "writer@example.test";
const removeLabel = "Remove attachment from queue";
const manage = "Manage queued attachments (2)";
const retry = "Choose folder";

function setup() {
  const plan = vi.fn().mockResolvedValueOnce(invalid).mockResolvedValue(valid);
  const batch = vi.fn(async request => request.kind === "prepare" ? plan() : null);
  const download = vi.fn(async () => ({ saved: true }));
  const app = (source: Invoke, account: string) => <MailAttachmentBatch invoke={source}>
    <MailAttachmentBatchButton />
    <MailAttachments message={{ accountId: account, id: "internal-message" }} messageTitle="Weekly notes"
      origin={{ address: account, directory: "INBOX" }} invoke={download as Invoke}
      items={[{ id: 9, name: fileName, size: 8, selection: "internal-" + account }]} />
  </MailAttachmentBatch>;
  const view = render(app(batch as Invoke, editor));
  click("Queue attachment notes.txt");
  view.rerender(app(batch as Invoke, writer));
  click("Queue attachment notes.txt");
  return { plan, batch, download, replace: () => view.rerender(app(vi.fn() as Invoke, editor)) };
}

async function failPreview() {
  click("Review queued attachments (2)");
  expect((await screen.findByRole("alert")).textContent).toContain("Could not verify attachment filenames");
  expect(screen.queryByRole("dialog")).toBeNull();
  click("Edit queue (2)");
  return within(await screen.findByRole("dialog", { name: manage }));
}

it("removes a file from a different reader and requests only the remaining selection on explicit retry", async () => {
  const { batch, download } = setup();
  const queue = await failPreview();
  expect(queue.getAllByRole("listitem")).toHaveLength(2);
  expect(screen.getByRole("dialog").innerHTML).not.toMatch(/internal-|untrusted-plan/);
  const first = queue.getByRole("button", { name: removeLabel, description: /editor@example\.test.*notes\.txt/ });
  const second = queue.getByRole("button", { name: removeLabel, description: /writer@example\.test.*notes\.txt/ });
  first.focus();
  fireEvent.click(first);
  expect(document.activeElement).toBe(second);
  expect(queue.getAllByRole("listitem")).toHaveLength(1);
  click("Done");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(button("Edit queue (1)")).toBeTruthy();
  expect(batch).toHaveBeenCalledTimes(2);
  expect(batch).toHaveBeenLastCalledWith({ kind: "cancel", batchId: invalid.batchId });
  expect(download).not.toHaveBeenCalled();

  click(retry);
  const preview = within(await screen.findByRole("dialog", { name: "Preview attachment filenames" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(batch).toHaveBeenLastCalledWith({ kind: "prepare", items: [{ name: fileName, selection: "internal-" + writer }] });
  expect(download).not.toHaveBeenCalled();
  fireEvent.click(preview.getByRole("button", { name: "Save selected attachments" }));
  await preview.findByText("Attachment saved.");
  expect(download).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    accountId: writer, selection: "internal-" + writer, batch: { batchId: valid.batchId, index: 0 },
  }));
});

it("lets the user edit and retry while the host is still releasing an invalid plan", async () => {
  let finish!: () => void;
  const release = new Promise<void>(resolve => { finish = resolve; });
  const { batch, download } = setup();
  batch.mockResolvedValueOnce(invalid).mockImplementationOnce(() => release).mockResolvedValueOnce(valid);
  await act(async () => { click("Review queued attachments (2)"); });
  expect(batch).toHaveBeenLastCalledWith({ kind: "cancel", batchId: invalid.batchId });
  expect(screen.getByRole("alert").textContent).toContain("Could not verify");
  click("Edit queue (2)");
  const queue = screen.getByRole("dialog");
  fireEvent.click(within(queue).getByRole("button", { name: removeLabel, description: /writer@example/ }));
  fireEvent(queue, new Event("cancel", { cancelable: true }));
  expect(document.activeElement).toBe(button("Edit queue (1)"));
  expect(batch).toHaveBeenCalledTimes(2);
  click(retry);
  await screen.findByRole("dialog", { name: "Preview attachment filenames" });
  await act(async () => finish());
  expect(screen.getByRole("dialog").textContent).toContain(editor);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(batch).toHaveBeenCalledTimes(3);
  expect(download).not.toHaveBeenCalled();
});

it("returns to the previous remove button and clears the failure when the last item is removed", async () => {
  const { batch, download } = setup();
  const queue = await failPreview();
  const [first, second] = queue.getAllByRole("button", { name: removeLabel });
  second.focus();
  fireEvent.click(second);
  expect(document.activeElement).toBe(first);
  fireEvent.click(first);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: /Review queued/ })).toBeNull();
  click("Queue attachment notes.txt");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(batch).toHaveBeenCalledTimes(2);
  expect(download).not.toHaveBeenCalled();
});

it("retires both the warning and open list when the workspace changes", async () => {
  const { batch, download, replace } = setup();
  await failPreview();
  replace();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: /Review queued/ })).toBeNull();
  expect(batch).toHaveBeenCalledTimes(2);
  expect(download).not.toHaveBeenCalled();
});

it("releases a late retry plan once and leaves the replacement workspace alone", async () => {
  const { batch, download, plan, replace } = setup();
  await failPreview();
  click("Done");
  let finish!: (value: unknown) => void;
  plan.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  click(retry);
  expect(button("Review queued attachments (2)")).toHaveProperty("disabled", true);
  replace();
  click("Queue attachment notes.txt");
  await act(async () => finish({ batchId: "old-retry", rows: [row, row] }));
  expect(batch.mock.calls.map(([request]) => request.kind)).toEqual(["prepare", "cancel", "prepare", "cancel"]);
  expect(batch).toHaveBeenLastCalledWith({ kind: "cancel", batchId: "old-retry" });
  expect(button("Review queued attachments (1)")).toHaveProperty("disabled", false);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(download).not.toHaveBeenCalled();
});

it("can dismiss a picker failure without losing the queue and treats a cancelled picker as normal", async () => {
  const { batch, plan, download } = setup();
  plan.mockReset().mockRejectedValueOnce(Error("mail_attachment_changed")).mockResolvedValueOnce(null);
  click("Review queued attachments (2)");
  expect((await screen.findByRole("alert")).textContent).toContain("inbox changed");
  click("Dismiss attachment warning");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(batch).toHaveBeenCalledOnce();
  await act(async () => { click("Review queued attachments (2)"); });
  expect(button("Review queued attachments (2)")).toHaveProperty("disabled", false);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(batch).toHaveBeenCalledTimes(2);
  expect(download).not.toHaveBeenCalled();
});

it("keeps the compact toolbar warning inside the mail workspace and clears it on removal from the reader", async () => {
  const batch = vi.fn().mockRejectedValue(Error("mail_attachment_invalid_plan"));
  const local = vi.fn().mockResolvedValue([]);
  const navigationTarget = document.createElement("div");
  await act(async () => {
    render(<MailAttachmentBatch invoke={batch}>
      <MailAttachmentBatchButton compact />
      <Mail invoke={local} navigationTarget={navigationTarget} workspaceActive={false} />
      <MailAttachments invoke={vi.fn()} message={{ accountId: editor, id: "mail" }}
        items={[{ id: 9, name: fileName, size: 8, selection: "item-a" }]} />
    </MailAttachmentBatch>);
  });
  click("Queue attachment notes.txt");
  click("Review queued attachments (1)");
  const warning = await screen.findByRole("alert");
  const workspace = warning.closest("[data-mail-workspace]");
  expect(workspace).toBeTruthy();
  expect(workspace?.querySelector(".mail-workspace-body")?.contains(warning)).toBe(false);
  click("Remove attachment from queue notes.txt");
  expect(screen.queryByRole("alert")).toBeNull();
  click("Queue attachment notes.txt");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(batch).toHaveBeenCalledOnce();
});

it("recovers capacity at the queue limit and keeps original order and same-name numbers", async () => {
  const batch = vi.fn().mockRejectedValueOnce(Error("mail_attachment_invalid_plan")).mockResolvedValueOnce(null);
  const download = vi.fn();
  const items = Array.from({ length: 21 }, (_, id) => ({ id, name: fileName, size: 8, selection: "file-" + id }));
  render(<MailAttachmentBatch invoke={batch}>
    <MailAttachmentBatchButton />
    <MailAttachments invoke={download} message={{ accountId: editor, id: "mail" }} items={items} />
  </MailAttachmentBatch>);
  const actions = screen.getAllByRole("button", { name: /^Queue attachment/ });
  for (const action of actions.slice(0, 20)) fireEvent.click(action);
  expect(actions[20]).toHaveProperty("disabled", true);
  click("Review queued attachments (20)");
  await screen.findByRole("alert");
  click("Edit queue (20)");
  const queue = within(await screen.findByRole("dialog"));
  const buttons = queue.getAllByRole("button", { name: /^Remove attachment from queue/ });
  expect(buttons).toHaveLength(20);
  expect(buttons[9].getAttribute("aria-label")).toContain("10 of 21");
  fireEvent.click(buttons[9]);
  expect(buttons[10].getAttribute("aria-label")).toContain("11 of 21");
  click("Done");
  expect(actions[20]).toHaveProperty("disabled", false);
  fireEvent.click(actions[20]);
  expect(batch).toHaveBeenCalledOnce();
  await act(async () => { click(retry); });
  expect(batch).toHaveBeenLastCalledWith({ kind: "prepare", items: items
    .filter(item => item.id !== 9).map(({ name, selection }) => ({ name, selection })) });
  expect(download).not.toHaveBeenCalled();
});
