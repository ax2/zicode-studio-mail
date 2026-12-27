import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const stored = {
  id: "existing", revision: 3, subject: "Existing draft", recipient: "friend@example.test", body: "Saved text",
  attachments: [{ id: "file", name: "keep.txt", size: 4 }], gmailReply: true,
};

function draftHost(save: () => unknown, reload?: () => unknown, remove?: () => unknown) {
  let initial = true;
  const invoke = vi.fn(async request => {
    if (request.kind === "accounts") return [{ id: "local", provider: "gmail", address: "owner@example.test" }];
    if (request.kind === "drafts") {
      if (!initial && reload) return reload();
      initial = false;
      return [stored];
    }
    if (request.kind === "save") return save();
    if (request.kind === "delete" && remove) return remove();
    throw Error("Unexpected request");
  });
  const gmail = vi.fn(async request => {
    switch (request.kind) {
      case "status": return { connected: true, read: true, send: true };
      case "cachedLabels": return [];
      case "cachedPage": return { items: [], nextCursor: null };
      case "delivery": return { status: null };
      default: throw Error("Unexpected Gmail request");
    }
  });
  const view = render(<Mail invoke={invoke as Invoke} gmailTransport={gmail as Invoke} />);
  return { invoke, gmail, view };
}

const click = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  await act(async () => fireEvent.click(button));
};

it.each([
  ["missing receipt", null, false],
  ["wrong ID", { id: "other", revision: 4 }, false],
  ["old revision", { id: "existing", revision: 3, body: "Stale" }, false],
  ["skipped revision", { id: "existing", revision: 5 }, false],
  ["empty new ID", { id: "  ", revision: 1 }, true],
  ["duplicate new ID", { id: "existing", revision: 1 }, true],
  ["invalid new revision", { id: "new", revision: "1" }, true],
] as const)("preserves unsaved changes after a %s and only trusts a valid retry", async (_, receipt, fresh) => {
  setLocale("en");
  const valid = fresh ? { id: "new", revision: 1 } : { id: stored.id, revision: 4 };
  const save = vi.fn().mockReturnValueOnce(receipt).mockReturnValue({
    ...valid, subject: "Unexpected override", body: "Stale", attachments: [], gmailReply: false,
  });
  const { invoke, gmail } = draftHost(save);
  if (!fresh) await click(stored.subject);
  else fireEvent.change(await screen.findByLabelText("Recipient"), { target: { value: stored.recipient } });
  fireEvent.change(await screen.findByLabelText("Mail subject"), { target: { value: "My edits" } });
  fireEvent.change(screen.getByLabelText("Message body"), { target: { value: "Keep this text" } });
  await click("Save draft");
  expect(screen.getByRole("alert").textContent).toMatch(/Could not confirm the draft save/);
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "Keep this text");
  expect(screen.queryByRole("button", { name: "My edits" })).toBeNull();
  expect(screen.getByRole("button", { name: stored.subject })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Review before sending" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Add attachment" })?.matches(":enabled")).toBeFalsy();
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  await click("Save draft");
  expect(save).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenLastCalledWith(expect.objectContaining({
    kind: "save", account: "local", id: fresh ? undefined : stored.id, revision: fresh ? 0 : 3,
    subject: "My edits", body: "Keep this text",
  }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "My edits", pressed: true })).toBeTruthy();
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "Keep this text");
  expect(screen.getByRole("button", { name: "Save draft" }).matches(":disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Review before sending" }).matches(":disabled")).toBe(false);
  expect(gmail).toHaveBeenCalledWith({ kind: "delivery", accountId: "local", draftId: valid.id, revision: valid.revision });
  expect(gmail).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "send" }));
  if (!fresh) {
    expect(screen.getByText(/keep\.txt/)).toBeTruthy();
    expect(screen.getByText(/Changing the recipient or subject/)).toBeTruthy();
  }
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
});

it("retains the draft selection without reloading the same profile", async () => {
  setLocale("en");
  const { invoke, gmail, view } = draftHost(vi.fn());
  await click(stored.subject);
  const editor = screen.getByLabelText<HTMLTextAreaElement>("Message body");
  fireEvent.change(editor, { target: { value: "Unsent edits" } });
  editor.focus();
  editor.setSelectionRange(2, 7);
  const requests = invoke.mock.calls.length;
  view.rerender(<Mail invoke={invoke as Invoke} gmailTransport={gmail as Invoke} />);
  expect(document.activeElement).toBe(editor);
  expect(editor.value).toBe("Unsent edits");
  expect([editor.selectionStart, editor.selectionEnd]).toEqual([2, 7]);
  expect(invoke).toHaveBeenCalledTimes(requests);
});

const copyLabel = "Save as a new draft";
const draftChange = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const newer = { ...stored, revision: 4, subject: "Other window", body: "Their edit" };
const text = { subject: "Local notes", recipient: "new@example.test", body: "My unsaved text" };
const copy = { ...text, id: "copy", revision: 1 };
const refuseUpdate = () => { throw Error("mail_conflict"); };

it.each<[string, () => unknown]>([
  ["conflict", refuseUpdate],
  ["rejected", () => Promise.reject(Error("mail_storage"))],
  ["missing", () => undefined],
  ["false", () => false],
  ["unexpected object", () => ({ ok: false })],
])("keeps local text and offers a text-only copy after a delete result of %s", async (kind, remove) => {
  setLocale("en");
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true).mockReturnValueOnce(false);
  const { invoke, gmail } = draftHost(() => copy, () => kind === "conflict" ? [newer, copy] : [copy], remove);
  await click(stored.subject);
  draftChange("Recipient", text.recipient);
  draftChange("Mail subject", text.subject);
  draftChange("Message body", text.body);
  await click("Delete draft");
  expect(invoke).toHaveBeenLastCalledWith({ kind: "delete", account: "local", id: stored.id, revision: stored.revision });
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", text.body);
  expect(screen.getByRole("button", { name: stored.subject, pressed: true })).toBeTruthy();
  const warning = screen.getByRole("alert");
  expect(warning.textContent).toMatch(kind === "conflict" ? /changed or deleted elsewhere/ : /confirm whether the draft was deleted/);
  expect(warning.textContent).toMatch(/attachments or reply links/);
  expect(screen.getByRole("button", { name: copyLabel }).getAttribute("aria-describedby")).toBe(warning.id);
  expect(screen.queryByRole("button", { name: "Delete draft" })).toBeNull();
  expect(screen.getByRole("button", { name: "Save draft" }).matches(":disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Add attachment" }).matches(":disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: "Review before sending" })).toBeNull();
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  await click("Reload drafts");
  expect(confirm).toHaveBeenLastCalledWith("Discard unsaved draft changes?");
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", text.body);
  await click(copyLabel);
  expect(invoke).toHaveBeenCalledWith({ kind: "save", account: "local", id: undefined, revision: 0, ...text });
  expect(screen.queryByText(/keep\.txt|Changing the recipient or subject/)).toBeNull();
  expect(screen.queryByRole("button", { name: stored.subject })).toBeNull();
  expect(screen.getByRole("button", { name: text.subject, pressed: true })).toBeTruthy();
  expect(screen.getByText(/^Saved as a new draft\./).textContent).toBe(kind === "conflict"
    ? "Saved as a new draft. The original was left unchanged." : "Saved as a new draft.");
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  expect(gmail).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "send" }));
});

it("keeps the edited draft when a malformed row follows the selected row", async () => {
  setLocale("en");
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const reload = vi.fn().mockReturnValueOnce([newer, null]).mockReturnValueOnce([newer]);
  const { invoke } = draftHost(vi.fn(), reload);
  await click(stored.subject);
  draftChange("Message body", text.body);
  await click("Reload drafts");
  expect(screen.getByText("Could not access local mail data.")).toBeTruthy();
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", text.body);
  expect(screen.getByRole("button", { name: stored.subject, pressed: true })).toBeTruthy();
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  await click("Reload drafts");
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", newer.body);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(invoke.mock.calls.map(([request]) => request.kind)).toEqual(["accounts", "drafts", "drafts", "drafts"]);
});

it.each([{ result: undefined }, { result: [newer, newer] }])("keeps recovery available until the draft list is valid (%#)", async ({ result }) => {
  setLocale("en");
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const reload = vi.fn().mockReturnValueOnce(result).mockReturnValueOnce([newer]);
  draftHost(vi.fn(), reload, () => undefined);
  await click(stored.subject);
  await click("Delete draft");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: copyLabel }));
  draftChange("Message body", text.body);
  await click("Reload drafts");
  expect(screen.getByText("Could not access local mail data.")).toBeTruthy();
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", text.body);
  expect(screen.getByRole("button", { name: copyLabel })).toBeTruthy();
  await click("Reload drafts");
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", newer.body);
  expect(screen.queryByRole("alert")).toBeNull();
});

async function conflict() {
  await click(stored.subject);
  draftChange("Recipient", text.recipient);
  draftChange("Mail subject", text.subject);
  draftChange("Message body", text.body);
  await click("Save draft");
}

it.each(["edited", "removed", "unavailable", "malformed"])("saves only local text after the original is %s", async state => {
  setLocale("en");
  const save = vi.fn().mockImplementationOnce(refuseUpdate).mockReturnValue(copy);
  const { invoke, gmail } = draftHost(save, () => {
    if (state === "unavailable") throw Error("mail_storage");
    const updated = { ...copy, body: "More recent text" };
    if (state === "malformed") return [updated, null];
    return state === "edited" ? [updated, newer] : [updated];
  });
  await conflict();
  expect(save).toHaveBeenCalledOnce();
  expect(screen.getByRole("alert").textContent).toMatch(/attachments or reply/i);
  expect(screen.getByRole("button", { name: "Save draft" }).matches(":disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: "Delete draft" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Review before sending" })).toBeNull();
  draftChange("Message body", "More recent text");
  await click(copyLabel);
  expect(invoke).toHaveBeenCalledWith({
    kind: "save", account: "local", id: undefined, revision: 0, ...text, body: "More recent text",
  });
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "More recent text");
  expect(screen.getByRole("button", { name: text.subject, pressed: true })).toBeTruthy();
  expect(screen.queryByRole("button", { name: copyLabel })).toBeNull();
  expect(screen.queryByText(/keep\.txt/)).toBeNull();
  expect(screen.queryByText(/Changing the recipient or subject/)).toBeNull();
  expect(screen.queryByRole("button", { name: stored.subject })).toBeNull();
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  expect(gmail).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "send" }));
  expect(invoke).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "delete" }));
  if (state === "edited") {
    await click(newer.subject);
    expect(screen.getByLabelText("Message body")).toHaveProperty("value", newer.body);
    expect(screen.getByText(/keep\.txt/)).toBeTruthy();
  } else {
    expect(screen.queryByRole("button", { name: newer.subject })).toBeNull();
  }
  if (state === "unavailable" || state === "malformed") expect(screen.getByRole("alert").textContent).toMatch(/copy was saved/i);
  else expect(screen.queryByRole("alert")).toBeNull();
});

it("explains a conflict in Chinese and rejects a copy receipt that reuses the original ID", async () => {
  setLocale("zh-CN");
  const save = vi.fn().mockImplementationOnce(refuseUpdate).mockReturnValueOnce({ id: stored.id, revision: 1 });
  draftHost(save);
  await click(stored.subject);
  draftChange("邮件正文", "保留此处的修改");
  await click("保存草稿");
  const warning = screen.getByRole("alert");
  const button = screen.getByRole("button", { name: "另存为新草稿" });
  expect(button.getAttribute("aria-describedby")).toBe(warning.id);
  expect(warning.textContent).toContain("新草稿不包含附件，也不关联原邮件");
  await click("另存为新草稿");
  expect(screen.getByText(/无法确认草稿是否已保存/)).toBeTruthy();
  expect(screen.getByLabelText("邮件正文")).toHaveProperty("value", "保留此处的修改");
  expect(button.matches(":disabled")).toBe(false);
});

it("keeps a conflicting edit after a failed copy and prevents duplicate saves while retrying", async () => {
  setLocale("en");
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  const save = vi.fn().mockImplementationOnce(refuseUpdate).mockRejectedValueOnce(Error("mail_storage"))
    .mockReturnValueOnce(pending);
  // The first write really failed: only the successful retry creates a copy.
  const reload = vi.fn().mockReturnValueOnce([newer]).mockReturnValueOnce([copy, newer]);
  const { invoke } = draftHost(save, reload);
  await conflict();
  await click(copyLabel);
  expect(reload).toHaveBeenCalledOnce();
  expect(screen.getByText("Could not access local mail data.")).toBeTruthy();
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", text.body);
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  const button = screen.getByRole("button", { name: copyLabel });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(save).toHaveBeenCalledTimes(3);
  expect(button.matches(":disabled")).toBe(true);
  await act(async () => finish(copy));
  expect(reload).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button", { name: text.subject, pressed: true })).toBeTruthy();
  expect(invoke).toHaveBeenLastCalledWith({ kind: "drafts", account: "local" });
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each(["Reload drafts", stored.subject])("keeps the conflict on cancellation and reloads the latest version via %s", async action => {
  setLocale("en");
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  const save = vi.fn(refuseUpdate);
  draftHost(save, () => [newer]);
  await conflict();
  await click(action);
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", text.body);
  expect(screen.getByRole("button", { name: copyLabel })).toBeTruthy();
  await click(action);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", newer.body);
  expect(screen.queryByRole("button", { name: copyLabel })).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each(["save", "refresh"])("ignores a late conflict copy %s after replacing the local profile", async phase => {
  setLocale("en");
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  const save = vi.fn().mockImplementationOnce(refuseUpdate).mockReturnValueOnce(phase === "save" ? pending : copy);
  const { view, invoke } = draftHost(save, () => pending);
  await conflict();
  await click(copyLabel);
  expect(invoke).toHaveBeenLastCalledWith(expect.objectContaining({ kind: phase === "save" ? "save" : "drafts" }));
  const replacement = vi.fn(async request => request.kind === "accounts"
    ? [{ id: "local", provider: "gmail", address: "other@example.test" }] : [newer]);
  view.rerender(<Mail invoke={replacement as Invoke} />);
  await click(newer.subject);
  draftChange("Message body", "New profile edit");
  await act(async () => finish(phase === "save" ? copy : [copy, stored]));
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "New profile edit");
  expect(screen.queryByRole("button", { name: text.subject })).toBeNull();
  expect(screen.queryByRole("button", { name: copyLabel })).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(replacement).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenCalledTimes(phase === "save" ? 4 : 5);
});

// Two profiles can contain the same local IDs. Only the binding that started
// an operation may apply its confirmation or receipt to the editor.
it.each(["save", "delete", "confirm delete", "confirm discard"])(
  "ignores a late %s after replacing the draft source", async action => {
    setLocale("en");
    const accounts = [{ id: "shared", provider: "gmail", address: "owner@example.test" }];
    const old = { id: "same", revision: 1, subject: "Old draft", recipient: "old@example.test", body: "Old body" };
    const current = { ...old, revision: 7, subject: "Current draft", recipient: "new@example.test", body: "New body" };
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(action.startsWith("confirm") ? pending as unknown as boolean : true);
    const original = vi.fn(async request => {
      if (request.kind === "accounts") return accounts;
      if (request.kind === "drafts") return [old];
      if (request.kind === action) return pending;
      throw Error("Unexpected original request");
    });
    const replacement = vi.fn(async request => {
      if (request.kind === "accounts") return accounts;
      if (request.kind === "drafts") return [current];
      if (request.kind === "save") return { id: current.id, revision: current.revision + 1 };
      throw Error("Unexpected replacement request");
    });
    const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
    const edit = (value: string) => fireEvent.change(screen.getByLabelText("Message body"), { target: { value } });
    const app = render(<Mail invoke={original as Invoke} />);
    const previous = await screen.findByRole("button", { name: old.subject });
    await act(async () => fireEvent.click(previous));
    if (action === "save" || action === "confirm discard") edit("Old edit");
    const target = action === "save" ? "Save draft" : action === "confirm discard" ? old.subject : "Delete draft";
    await act(async () => fireEvent.click(button(target)));
    if (action.startsWith("confirm")) expect(confirm).toHaveBeenCalledOnce();
    else expect(original).toHaveBeenLastCalledWith(expect.objectContaining({ kind: action, id: old.id }));

    app.rerender(<Mail invoke={replacement as Invoke} />);
    const next = await screen.findByRole("button", { name: current.subject });
    await act(async () => fireEvent.click(next));
    edit("Keep my unsaved text");
    await act(async () => finish(action === "save" ? { id: old.id, revision: 2 } : true));
    expect(screen.getByLabelText("Message body")).toHaveProperty("value", "Keep my unsaved text");
    expect(screen.getByLabelText("Recipient")).toHaveProperty("value", current.recipient);
    expect(button(current.subject).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: old.subject })).toBeNull();
    if (action.startsWith("confirm")) expect(original).toHaveBeenCalledTimes(2);
    expect(button("Save draft").matches(":disabled")).toBe(false);
    await act(async () => fireEvent.click(button("Save draft")));
    expect(replacement).toHaveBeenLastCalledWith({
      kind: "save", account: "shared", ...current, body: "Keep my unsaved text",
    });
  },
);
