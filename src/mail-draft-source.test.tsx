import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const stored = {
  id: "existing", revision: 3, subject: "Existing draft", recipient: "friend@example.test", body: "Saved text",
  attachments: [{ id: "file", name: "keep.txt", size: 4 }], gmailReply: true,
};

function draftHost(save: () => unknown) {
  const invoke = vi.fn(async request => {
    if (request.kind === "accounts") return [{ id: "local", provider: "gmail", address: "owner@example.test" }];
    if (request.kind === "drafts") return [stored];
    if (request.kind === "save") return save();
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
  render(<Mail invoke={invoke as Invoke} gmailTransport={gmail as Invoke} />);
  return { invoke, gmail };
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
