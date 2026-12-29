import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Mail, type Draft, type Invoke } from "./index";

const original = {
  id: "draft-a", revision: 3, recipient: "writer@example.test", subject: "Travel", body: "Original",
  gmailReply: true, attachments: [{ id: "file-a", name: "notes.txt", size: 15 }],
};
const other = { ...original, id: "draft-b", subject: "Other project" };
const check = "Check original draft";
const copy = "Save as a new draft";
const body = "Message body";
const del = "Delete draft";
const save = "Save draft";
const action = (name: string) => screen.getByRole("button", { name });
const absent = (name: string) => expect(screen.queryByRole("button", { name })).toBeNull();
const click = async (name: string) => { await act(async () => { fireEvent.click(action(name)); }); };
const edit = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const canLeave = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
beforeEach(() => setLocale("en"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function host(initial: Draft[] = [original]) {
  const read = vi.fn<() => Promise<unknown>>().mockResolvedValueOnce(initial);
  const remove = vi.fn<() => Promise<unknown>>().mockResolvedValue({ unconfirmed: true });
  const write = vi.fn<() => Promise<unknown>>();
  const handle = vi.fn(async request => {
    switch (request.kind) {
      case "accounts": return [{ id: "one", address: "editor@example.test", provider: "gmail" }];
      case "drafts": return read();
      case "save": return write();
      case "delete": return remove();
      default: throw Error("Unexpected request");
    }
  });
  return { invoke: handle as Invoke, calls: handle.mock.calls, read, write, remove };
}

async function attempt(failure?: string, dirty = false) {
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true).mockReturnValue(false);
  const api = host();
  if (failure) api.remove.mockRejectedValueOnce(Error(failure));
  const view = render(<Mail invoke={api.invoke} />);
  await screen.findByRole("button", { name: original.subject });
  await click(original.subject);
  if (dirty) edit(body, "Edited before deletion");
  await click(del);
  expect(api.calls.at(-1)).toEqual([{ kind: "delete", account: "one", id: original.id, revision: 3 }]);
  expect(action(copy)).toBeTruthy();
  expect(canLeave()).toBe(false);
  absent(del);
  return { ...api, confirm, view };
}

it("keeps earlier and later edits, restores the saved baseline, and only writes on explicit save", async () => {
  const { calls, read, write, confirm, remove } = await attempt("mail_storage", true);
  edit("Mail subject", "Tickets");
  edit("Recipient", "new@example.test");
  read.mockResolvedValueOnce([other, { ...original, account: "one" }]);
  await click(check);
  expect(calls.slice(3)).toEqual([[{ kind: "drafts", account: "one" }]]);
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByText(/original draft is still there.*unsaved/i)).toBeTruthy();
  expect(action(other.subject)).toBeTruthy();
  expect(screen.getByLabelText(body)).toHaveProperty("value", "Edited before deletion");
  expect(screen.getByLabelText("Mail subject")).toHaveProperty("value", "Tickets");
  expect(screen.getByLabelText("Recipient")).toHaveProperty("value", "new@example.test");
  expect(canLeave()).toBe(false);
  expect(action("Add attachment").matches(":disabled")).toBe(true);
  expect(action(save).matches(":disabled")).toBe(false);
  absent(copy);
  absent(check);
  write.mockResolvedValueOnce({ id: original.id, revision: 4 });
  await click(save);
  expect(calls.at(-1)).toEqual([{ kind: "save", account: "one", id: original.id, revision: 3,
    recipient: "new@example.test", subject: "Tickets", body: "Edited before deletion" }]);
  expect(remove).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledOnce();
  expect(canLeave()).toBe(true);
});

it("recognizes unchanged text and requires a fresh confirmation for a new delete", async () => {
  const { read, remove, confirm } = await attempt();
  read.mockResolvedValueOnce([original]);
  await click(check);
  expect(screen.getByText(/original draft is still there.*matches/i)).toBeTruthy();
  expect(action("Add attachment").matches(":disabled")).toBe(false);
  expect(action(save).matches(":disabled")).toBe(true);
  expect(canLeave()).toBe(true);
  edit(body, "Later");
  expect(canLeave()).toBe(false);
  edit(body, original.body);
  expect(canLeave()).toBe(true);
  await click(del);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledOnce();
  expect(action(del)).toBeTruthy();
});

it("keeps only the editor text when the original is missing even if an identical draft exists", async () => {
  const { read, calls, write, confirm } = await attempt();
  edit(body, "Keep the notes");
  const twin = { ...original, id: "twin" };
  read.mockResolvedValueOnce([twin]);
  await click(check);
  expect(calls.slice(3)).toEqual([[{ kind: "drafts", account: "one" }]]);
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByRole("alert").textContent).toMatch(/original draft was not found/i);
  expect(screen.getByLabelText(body)).toHaveProperty("value", "Keep the notes");
  expect(action(original.subject).getAttribute("aria-pressed")).toBe("false");
  expect(screen.queryByText(/notes\.txt|Changing the recipient or subject/)).toBeNull();
  expect(canLeave()).toBe(false);
  expect(action(save).matches(":disabled")).toBe(true);
  absent(del);
  absent(check);
  absent("Add attachment");
  edit("Mail subject", "Later");
  await click("Reload drafts");
  expect(confirm).toHaveBeenLastCalledWith("Discard unsaved draft changes?");
  expect(read).toHaveBeenCalledTimes(2);
  write.mockResolvedValueOnce({ id: "copy", revision: 1 });
  read.mockResolvedValueOnce([twin]);
  await click(copy);
  expect(calls.at(-2)).toEqual([{ kind: "save", account: "one", id: undefined, revision: 0,
    subject: "Later", recipient: original.recipient, body: "Keep the notes" }]);
  expect(write).toHaveBeenCalledOnce();
  expect(screen.getByText("Saved as a new draft.")).toBeTruthy();
  expect(canLeave()).toBe(true);
});

it.each([4, 5])("blocks overwriting a newer revision %i even if its text matches the editor", async revision => {
  const { read, calls } = await attempt();
  edit(body, "Later");
  read.mockResolvedValueOnce([{ ...original, revision, body: "Later" }]);
  await click(check);
  expect(screen.getByRole("alert").textContent).toMatch(/changed or deleted elsewhere/);
  expect(action(copy)).toBeTruthy();
  expect(screen.getByLabelText(body)).toHaveProperty("value", "Later");
  expect(action(save).matches(":disabled")).toBe(true);
  expect(canLeave()).toBe(false);
  absent(del);
  absent(check);
  expect(calls).toHaveLength(4);
});

it.each([
  ["a different account", [{ ...original, account: "two" }]],
  ["an earlier revision", [{ ...original, revision: 2 }]],
  ["a changed recipient", [{ ...original, recipient: "other@example.test" }]],
  ["a changed subject", [{ ...original, subject: "Edited" }]],
  ["a changed body", [{ ...original, body: "Changed" }]],
  ["a changed reply", [{ ...original, gmailReply: false }]],
  ["missing files", [{ ...original, attachments: [] }]],
  ["a different file", [{ ...original, attachments: [{ ...original.attachments[0], id: "file-b" }] }]],
  ["a changed file size", [{ ...original, attachments: [{ ...original.attachments[0], size: 10 }] }]],
  ["a duplicate draft", [original, original]],
  ["a malformed neighbor", [original, { ...other, body: null }]],
  ["a partial list", [null]],
  ["an unavailable host", null],
] as const)("preserves recovery after %s and allows a read-only retry", async (_, snapshot) => {
  const { read, calls, confirm } = await attempt();
  if (snapshot === null) read.mockRejectedValueOnce(Error("mail_storage"));
  else read.mockResolvedValueOnce(snapshot);
  edit(body, "Later");
  await click(check);
  expect(screen.getByText(/Could not check saved drafts/)).toBeTruthy();
  expect(action(copy)).toBeTruthy();
  expect(action(save).matches(":disabled")).toBe(true);
  expect(screen.getByLabelText(body)).toHaveProperty("value", "Later");
  expect(canLeave()).toBe(false);
  absent(del);
  read.mockResolvedValueOnce([original]);
  await click(check);
  expect(calls.slice(3)).toEqual(Array(2).fill([{ kind: "drafts", account: "one" }]));
  expect(confirm).toHaveBeenCalledOnce();
  expect(action(save).matches(":disabled")).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(canLeave()).toBe(false);
});

it.each(["profile", "unmount"])("serializes checks and ignores a late result after %s", async mode => {
  const { read, calls, view } = await attempt();
  let done!: (rows: Draft[]) => void;
  read.mockReturnValueOnce(new Promise(resolve => { done = resolve; }));
  await click(check);
  expect(action(check).matches(":disabled")).toBe(true);
  expect(screen.getByLabelText(body).matches(":disabled")).toBe(true);
  await click(check);
  await click(copy);
  expect(read).toHaveBeenCalledTimes(2);
  if (mode === "unmount") view.unmount();
  else {
    const next = host([{ ...original, subject: "Other workspace" }]);
    view.rerender(<Mail invoke={next.invoke} />);
    await screen.findByRole("button", { name: "Other workspace" });
    await click("Other workspace");
    edit(body, "Protected text");
  }
  await act(async () => { done([]); });
  expect(calls.slice(3)).toEqual([[{ kind: "drafts", account: "one" }]]);
  expect(screen.queryByText(/original draft was not found/i)).toBeNull();
  if (mode === "profile") {
    expect(screen.getByLabelText(body)).toHaveProperty("value", "Protected text");
    expect(canLeave()).toBe(false);
  }
});

it.each(["present", "missing", "conflict", "retry"])("never takes focus back after leaving during a deletion check (%s)", async outcome => {
  const { read, view, invoke, remove, write } = await attempt();
  let finish!: (value: unknown) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  edit(body, "Keep this text");
  const field = screen.getByLabelText(body);
  field.focus();
  expect(fireEvent.keyDown(field, { key: "s", ctrlKey: true })).toBe(false);
  field.blur();
  await click(check);
  view.rerender(<Mail invoke={invoke} workspaceActive={false} />);
  view.rerender(<Mail invoke={invoke} />);
  await act(async () => finish(outcome === "retry" ? null : outcome === "missing" ? []
    : outcome === "conflict" ? [{ ...original, revision: original.revision + 1 }] : [original]));
  expect(document.activeElement).toBe(document.body);
  expect(field).toHaveProperty("value", "Keep this text");
  expect(canLeave()).toBe(false);
  expect(action(save).matches(":disabled")).toBe(outcome !== "present");
  expect(screen.queryByRole("button", { name: check }) !== null).toBe(outcome === "retry");
  expect(read).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledOnce();
  expect(write).not.toHaveBeenCalled();
});

it("does not offer a presence check for a confirmed conflict", async () => {
  const { read } = await attempt("mail_conflict");
  expect(screen.getByRole("alert").textContent).toMatch(/changed or deleted elsewhere/);
  absent(check);
  expect(read).toHaveBeenCalledOnce();
});
