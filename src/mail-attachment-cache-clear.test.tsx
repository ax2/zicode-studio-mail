import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { MailAttachmentBatch, MailAttachmentBatchButton } from "./MailAttachmentBatch";
import { MailAttachments } from "./MailAttachments";
import type { Invoke } from "./index";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const click = (name: string) => fireEvent.click(button(name));
const review = (count: number) => click(`Review queued attachments (${count})`);
const save = () => click("Save selected attachments");
const clear = (detail: unknown, type = "studio-mail-cache-cleared") => {
  act(() => { window.dispatchEvent(new CustomEvent(type, { detail })); });
};

function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function plan(id: string, files: string[]) {
  return { batchId: id, rows: files.map(fileName => ({ fileName, conflict: false })) };
}

function setup() {
  let sequence = 0;
  const prepare = vi.fn(async (files: string[]): Promise<unknown> => plan(`plan-${++sequence}`, files));
  const commit = vi.fn(async (): Promise<unknown> => null);
  const batch = vi.fn(async request => {
    if (request.kind === "prepare") return prepare(request.items.map((item: { name: string }) => item.name));
    if (request.kind === "commit") return commit();
    return null;
  });
  const download = vi.fn(async (_request: Record<string, unknown>): Promise<unknown> => ({ saved: true }));
  const file = (name: string, index: number) => ({ id: index, size: 5, name, selection: String(index).repeat(64) });
  render(<MailAttachmentBatch invoke={batch as Invoke}>
    <input aria-label="Draft" />
    <MailAttachmentBatchButton />
    <MailAttachments message={{ accountId: "a", id: "mail" }} messageTitle="Old account"
      invoke={download as Invoke} items={[file("a.txt", 1)]} />
    <MailAttachments message={{ accountId: "b", uid: 7, uidValidity: 2 }} messageTitle="Other account"
      invoke={download as Invoke} items={[file("first.txt", 2), file("last.txt", 3)]} />
  </MailAttachmentBatch>);
  fireEvent.change(screen.getByLabelText("Draft"), { target: { value: "Keep editing" } });
  for (const name of ["first.txt", "a.txt", "last.txt"]) click(`Queue attachment ${name}`);
  return { batch, prepare, commit, download };
}

it("keeps unrelated selections and the editor, and forgets the last attachment after both accounts clear", async () => {
  const { prepare, download } = setup();
  clear("a", "studio-mail-cache-updated");
  clear({ account: "a" });
  clear("unrelated");
  expect(button("Review queued attachments (3)").disabled).toBe(false);
  clear("a");
  review(2);
  const dialog = within(await screen.findByRole("dialog"));
  expect(prepare).toHaveBeenCalledExactlyOnceWith(["first.txt", "last.txt"]);
  expect(dialog.queryByText("Old account")).toBeNull();
  clear("b");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: /Review queued/ })).toBeNull();
  expect(screen.getByLabelText("Draft")).toHaveProperty("value", "Keep editing");
  expect(download).not.toHaveBeenCalled();
});

it("keeps the failed preview editable when clearing an account added after the failure", async () => {
  const { prepare, download } = setup();
  click("Remove attachment from queue a.txt");
  prepare.mockRejectedValueOnce(Error("mail_attachment_changed"));
  review(2);
  await screen.findByRole("alert");
  click("Queue attachment a.txt");
  click("Edit queue (3)");
  clear("a");
  expect(screen.getByRole("alert").textContent).toContain("inbox changed");
  const dialog = screen.getByRole("dialog", { name: "Manage queued attachments (2)" });
  expect(dialog.textContent).not.toContain("Old account");
  expect(prepare).toHaveBeenCalledTimes(1);
  click("Done");
  click("Choose folder");
  await screen.findByRole("dialog", { name: "Preview attachment filenames" });
  expect(prepare).toHaveBeenLastCalledWith(["first.txt", "last.txt"]);
  expect(download).not.toHaveBeenCalled();
});

it.each(["prepare", "preview", "commit", "download"])("retires only a matching plan during %s", async phase => {
  const { batch, prepare, commit, download } = setup();
  const pending = deferred();
  if (phase === "prepare") prepare.mockReturnValueOnce(pending.promise);
  if (phase === "commit") commit.mockReturnValueOnce(pending.promise);
  if (phase === "download") download.mockResolvedValueOnce({ saved: true }).mockReturnValueOnce(pending.promise);
  review(3);
  if (phase !== "prepare") {
    await screen.findByRole("dialog");
    clear("unrelated");
    expect(screen.getByRole("dialog")).toBeTruthy();
    if (phase !== "preview") save();
    if (phase === "download") await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
  }
  clear("a");
  expect(screen.queryByRole("dialog")).toBeNull();
  const remaining = phase === "download" ? ["last.txt"] : ["first.txt", "last.txt"];
  review(remaining.length);
  const next = await screen.findByRole("dialog");
  expect(prepare).toHaveBeenLastCalledWith(remaining);
  await act(async () => pending.resolve(phase === "prepare"
    ? plan("old", ["first.txt", "a.txt", "last.txt"]) : { saved: true }));
  const oldId = phase === "prepare" ? "old" : "plan-1";
  expect(batch.mock.calls.filter(([r]) => r.kind === "cancel")).toEqual([[{ kind: "cancel", batchId: oldId }]]);
  expect(download).toHaveBeenCalledTimes(phase === "download" ? 2 : 0);
  expect(screen.getByRole("dialog")).toBe(next);
  expect(within(next).getAllByRole("listitem")).toHaveLength(remaining.length);
  expect(next.textContent).not.toContain("a.txt");
  expect(screen.getByLabelText("Draft")).toHaveProperty("value", "Keep editing");
});

it.each([true, false])("waits for an unaffected write in progress and queues it only if unconfirmed (saved: %s)", async saved => {
  const { prepare, download } = setup();
  const pending = deferred();
  download.mockReturnValueOnce(pending.promise);
  review(3);
  await screen.findByRole("dialog");
  save();
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  clear("a");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(button("Review queued attachments (2)").disabled).toBe(true);
  await act(async () => pending.resolve({ saved }));
  review(saved ? 1 : 2);
  await screen.findByRole("dialog");
  expect(prepare).toHaveBeenLastCalledWith(saved ? ["last.txt"] : ["first.txt", "last.txt"]);
  expect(download).toHaveBeenCalledOnce();
});

it("does not let an old picker rejection release or replace a new picker", async () => {
  const { prepare } = setup();
  const old = deferred();
  const next = deferred();
  prepare.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
  review(3);
  clear("b");
  review(1);
  await act(async () => old.reject(Error("mail_storage")));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(button("Review queued attachments (1)").disabled).toBe(true);
  await act(async () => next.resolve(plan("next", ["a.txt"])));
  expect(screen.getByRole("dialog").textContent).toContain("a.txt");
});

it("never restores a retired preview on a late destination change or requeues saved and skipped items", async () => {
  const { batch, prepare, download } = setup();
  const pending = deferred();
  download.mockResolvedValueOnce({ saved: true }).mockRejectedValueOnce(Error("mail_attachment_exists"));
  review(3);
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(dialog.getAllByRole("checkbox")[2]);
  save();
  await dialog.findByRole("alert");
  prepare.mockReturnValueOnce(pending.promise);
  click("Choose destination again");
  clear("a");
  await act(async () => pending.reject(Error("mail_storage")));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: /Review queued/ })).toBeNull();
  expect(batch).toHaveBeenLastCalledWith({ kind: "cancel", batchId: "plan-1" });
  expect(download).toHaveBeenCalledTimes(2);
});
