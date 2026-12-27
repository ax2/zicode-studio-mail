import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, expect, it, vi } from "vitest";
import { Mail, type Draft, type Invoke } from "./index";

const original = { id: "d", revision: 3, subject: "Schedule", recipient: "lin@example.test", body: "Original",
  attachments: [{ id: "a", name: "note.txt", size: 28 }] };
const save = "Save draft";
const body = "Message body";
const add = "Add attachment";
const review = "Review before sending";
const button = (name: string) => screen.getByRole("button", { name });
const click = async (name: string) => { await act(async () => { fireEvent.click(button(name)); }); };
const input = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const safeToLeave = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function open(rows: Draft[] = [original], signature = "") {
  setLocale("en");
  const warn = vi.spyOn(window, "confirm").mockReturnValue(false);
  const write = vi.fn(async (r: Record<string, unknown>): Promise<unknown> => ({ id: r.id ?? "new", revision: Number(r.revision) + 1 }));
  const local = vi.fn(async r => {
    if (r.kind === "accounts") return [{ id: "one", provider: "gmail", address: "one@example.test",
      signatures: { revision: 1, newMessage: signature, reply: "Reply signature" } }];
    if (r.kind === "drafts") return rows;
    if (r.kind === "save") return write(r);
    if (r.kind === "writeSignatures") return { revision: 2 };
    if (r.kind === "delete") throw Error("mail_storage");
    throw Error("Unexpected request");
  });
  const gmail = vi.fn(async r => {
    switch (r.kind) {
      case "status": return { connected: true, send: true, read: true };
      case "cachedLabels": return [];
      case "cachedPage": return { items: [], nextCursor: null };
      case "delivery": return null;
      default: throw Error("Unexpected provider request");
    }
  });
  render(<Mail invoke={local as Invoke} gmailTransport={gmail as Invoke} />);
  await screen.findByRole("button", { name: "New draft" });
  if (rows.length) await click(rows[0].subject);
  return { write, local, gmail, warn };
}

it("only releases the guard after every field matches the current saved revision", async () => {
  const { write, local, gmail, warn } = await open();
  const calls = local.mock.calls.length;
  input("Mail subject", "Edited");
  input("Recipient", "other@example.test");
  input(body, original.body + " ");
  input("Recipient", original.recipient);
  input("Mail subject", original.subject);
  expect(safeToLeave()).toBe(false);
  expect(button(add).matches(":disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: review })).toBeNull();
  input(body, original.body);
  expect(safeToLeave()).toBe(true);
  expect(button(save).matches(":disabled")).toBe(true);
  expect(button(add).matches(":disabled")).toBe(false);
  expect(button("Remove attachment").matches(":disabled")).toBe(false);
  expect(button(review)).toBeTruthy();
  await click("New draft");
  expect(warn).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(local.mock.calls).toHaveLength(calls);
  expect(gmail.mock.calls.some(([r]) => r.kind === "send")).toBe(false);
});

it("tracks the last successful save, then a different draft and its revision", async () => {
  const second = { ...original, id: "next", subject: "Other", body: "Another", revision: 7 };
  const { write, warn } = await open([original, second]);
  input(body, second.body);
  expect(safeToLeave()).toBe(false);
  await click(save);
  input(body, original.body);
  expect(safeToLeave()).toBe(false);
  input(body, second.body);
  expect(safeToLeave()).toBe(true);
  await click(second.subject);
  expect(warn).not.toHaveBeenCalled();
  input("Mail subject", original.subject);
  expect(safeToLeave()).toBe(false);
  input("Mail subject", second.subject);
  expect(safeToLeave()).toBe(true);
  expect(write).toHaveBeenCalledTimes(1);
});

it.each(["", "First signature"])("uses the new draft's initial text, even after changing the signature setting (%s)", async signature => {
  const { write } = await open([], signature);
  const initial = signature ? "\n\n-- \n" + signature : "";
  expect(screen.getByLabelText(body)).toHaveProperty("value", initial);
  input(body, "Notes");
  fireEvent.click(screen.getByText("Email signatures", { exact: false, selector: "summary" }));
  await click("Edit signatures");
  input("New message signature", "Different signature");
  input(body, initial);
  expect(button(save).matches(":disabled")).toBe(true);
  expect(safeToLeave()).toBe(false);
  await click("Save signatures");
  expect(safeToLeave()).toBe(true);
  await click("New draft");
  input(body, initial);
  expect(safeToLeave()).toBe(false);
  input(body, "\n\n-- \nDifferent signature");
  expect(safeToLeave()).toBe(true);
  expect(write).not.toHaveBeenCalled();
});

it.each(["missing", "failure", "conflict", "delete"])("keeps protection after a %s even if the original text is restored", async kind => {
  const { warn, write } = await open();
  input(body, "Text that might have been saved");
  if (kind === "delete") {
    warn.mockReturnValueOnce(true);
    await click("Delete draft");
  } else {
    if (kind === "missing") write.mockResolvedValueOnce({});
    else write.mockRejectedValueOnce(Error(kind === "conflict" ? "mail_conflict" : "mail_storage"));
    await click(save);
  }
  input(body, original.body);
  expect(safeToLeave()).toBe(false);
  expect(button(add).matches(":disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: review })).toBeNull();
  await click("New draft");
  expect(warn).toHaveBeenLastCalledWith("Discard unsaved draft changes?");
  if (kind === "conflict" || kind === "delete") {
    expect(button("Save as a new draft")).toBeTruthy();
    expect(button(save).matches(":disabled")).toBe(true);
  } else {
    await click(save);
    expect(safeToLeave()).toBe(true);
    expect(button(add).matches(":disabled")).toBe(false);
  }
});

it("does not treat an empty draft as confirmed after a lost new draft receipt and a failed recheck", async () => {
  const { write, local } = await open([]);
  input(body, "Unconfirmed");
  write.mockRejectedValueOnce(Error("mail_storage"));
  local.mockImplementationOnce(async r => write(r)).mockRejectedValueOnce(Error("mail_storage"));
  await click(save);
  expect(button("Check saved drafts")).toBeTruthy();
  input(body, "");
  expect(safeToLeave()).toBe(false);
  expect(write).toHaveBeenCalledTimes(1);
});

it("keeps saved CRLF bytes when the textarea returns the equivalent LF text", async () => {
  const row = { ...original, body: "Line one\r\nLine two" };
  const { write } = await open([row]);
  input(body, "Line one\nLine two!");
  input(body, "Line one\nLine two");
  expect(safeToLeave()).toBe(true);
  input("Mail subject", "Rescheduled");
  await click(save);
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ id: row.id, revision: 3, body: row.body }));
});
