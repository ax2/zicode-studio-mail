import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

afterEach(() => { cleanup(); setLocale("en"); vi.restoreAllMocks(); });

const original = { id: "existing", revision: 3, subject: "Saved note", recipient: "editor@example.test", body: "Old text" };
const ctrl = { key: "s", ctrlKey: true };
const meta = { key: "S", metaKey: true };
const unload = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const saved = "Draft saved locally.";
const hint = "Save locally with Ctrl+S or ⌘S";

function host(save = vi.fn().mockResolvedValue({ id: "new", revision: 1 }), drafts = () => [original]) {
  const invoke = vi.fn(async request => {
    if (request.kind === "accounts") return [{ id: "local", provider: "gmail", address: "author@example.test" }];
    if (request.kind === "drafts") return drafts();
    if (request.kind === "save") return save(request);
    throw Error("Unexpected request");
  });
  return { save, invoke: invoke as Invoke };
}

async function edit(label = "Message body", value = "Local draft") {
  const field = await screen.findByLabelText<HTMLInputElement | HTMLTextAreaElement>(label);
  field.focus();
  fireEvent.change(field, { target: { value } });
  field.setSelectionRange(1, 4, "backward");
  return field;
}

function loseFocus(field: HTMLInputElement | HTMLTextAreaElement) {
  // Simulate Chromium dropping focus. JSDOM ignores blur() on disabled controls.
  const group = field.closest("fieldset")!;
  group.disabled = false;
  field.blur();
  group.disabled = true;
  field.setSelectionRange(0, 0);
  expect(document.activeElement).toBe(document.body);
}

it.each([
  ["Recipient", "to@example.test", "recipient", ctrl],
  ["Mail subject", "Hello", "subject", meta],
  ["Message body", "Local draft", "body", ctrl],
] as const)("saves only %s edits locally and leaves the selection in place", async (label, value, key, shortcut) => {
  const { invoke, save } = host();
  const outer = vi.fn();
  render(<Mail invoke={invoke} />);
  document.addEventListener("keydown", outer);
  onTestFinished(() => document.removeEventListener("keydown", outer));
  const field = await edit(label, value);
  expect(unload()).toBe(false);
  expect(fireEvent.keyDown(field, { ...shortcut, repeat: true })).toBe(false);
  expect(save).not.toHaveBeenCalled();
  await act(async () => { expect(fireEvent.keyDown(field, shortcut)).toBe(false); });
  expect(outer).not.toHaveBeenCalled();
  expect(save).toHaveBeenCalledWith({ kind: "save", account: "local", revision: 0, id: undefined,
    recipient: "", subject: "", body: "", [key]: value });
  expect(screen.getByText(saved).closest('[role="status"]')).toBeTruthy();
  expect(document.activeElement).toBe(field);
  expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([1, 4, "backward"]);
  expect(unload()).toBe(true);
  expect(fireEvent.keyDown(field, meta)).toBe(false);
  expect(save).toHaveBeenCalledOnce();
  fireEvent.change(field, { target: { value: "Next edit" } });
  expect(screen.queryByText(saved)).toBeNull();
  expect(unload()).toBe(false);
});

it("does not consume other controls, inactive views, IME, or modified shortcuts", async () => {
  const { invoke, save } = host();
  const view = render(<Mail invoke={invoke} />);
  const field = await edit();
  expect(screen.getByText(hint)).toBeTruthy();
  expect(field.closest('[aria-keyshortcuts="Control+S Meta+S"]')).toBeTruthy();
  for (const event of [{ key: "s" }, { ...ctrl, key: "x" }, { ...meta, ctrlKey: true }, { ...ctrl, altKey: true },
    { ...ctrl, shiftKey: true }, { ...meta, isComposing: true }, { ...ctrl, keyCode: 229 }]) {
    expect(fireEvent.keyDown(field, event)).toBe(true);
  }
  fireEvent.compositionStart(field);
  expect(fireEvent.keyDown(field, ctrl)).toBe(true);
  fireEvent.compositionEnd(field);
  for (const input of [screen.getByLabelText("Search local drafts"), screen.getByLabelText("New message signature"),
    screen.getByRole("button", { name: "Save draft" })]) {
    input.focus();
    expect(fireEvent.keyDown(input, ctrl)).toBe(true);
  }
  field.focus();
  view.rerender(<Mail invoke={invoke} workspaceActive={false} />);
  expect(fireEvent.keyDown(field, ctrl)).toBe(true);
  view.rerender(<Mail invoke={invoke} />);
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  field.focus();
  expect(fireEvent.keyDown(field, meta)).toBe(true);
  expect(save).not.toHaveBeenCalled();
  expect(unload()).toBe(false);
});

it.each(["blur", "other focus", "deactivate", "replace profile"] as const)(
  "guards a pending save and restores only the original active editor after %s", async mode => {
    let finish!: () => void;
    const { save, invoke } = host(vi.fn(() => new Promise(resolve => {
      finish = () => resolve({ id: "new", revision: 1 });
    })));
    const view = render(<Mail invoke={invoke} />);
    const field = await edit();
    fireEvent.keyDown(field, ctrl);
    fireEvent.keyDown(field, meta);
    expect(field.matches(":disabled")).toBe(true);
    expect(save).toHaveBeenCalledOnce();
    expect(unload()).toBe(false);
    loseFocus(field);
    if (mode === "other focus") {
      const action = screen.getByRole("button", { name: "Settings" });
      action.focus();
      action.blur();
    }
    if (mode === "deactivate") {
      view.rerender(<Mail invoke={invoke} workspaceActive={false} />);
      view.rerender(<Mail invoke={invoke} />);
    }
    if (mode === "replace profile") view.rerender(<Mail invoke={host().invoke} />);
    await act(async () => finish());
    if (mode === "blur") {
      expect(document.activeElement).toBe(field);
      expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([1, 4, "backward"]);
    } else expect(document.activeElement).toBe(document.body);
    if (mode === "replace profile") {
      expect(screen.getByLabelText("Message body")).toHaveProperty("value", "");
      expect(screen.queryByText(saved)).toBeNull();
    }
    expect(unload()).toBe(true);
  },
);

it.each(["stayed", "left mail", "moved focus"])("never focuses the copy action after a shortcut conflict (%s)", async mode => {
  let reject!: (error: Error) => void;
  const { invoke, save } = host(vi.fn(() => new Promise((_, fail) => { reject = fail; })));
  const view = render(<Mail invoke={invoke} />);
  const button = await screen.findByRole("button", { name: original.subject });
  await act(async () => { fireEvent.click(button); });
  const field = await edit();
  fireEvent.keyDown(field, meta);
  loseFocus(field);
  if (mode === "left mail") view.rerender(<Mail invoke={invoke} workspaceActive={false} />);
  if (mode === "moved focus") {
    const settings = screen.getByRole("button", { name: "Settings" });
    settings.focus();
    settings.blur();
  }
  await act(async () => reject(Error("mail_conflict")));
  expect(screen.getByRole("button", { name: "Save as a new draft" })).toBeTruthy();
  if (mode === "stayed") {
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([1, 4]);
  } else expect(document.activeElement).toBe(document.body);
  expect(screen.queryByText(hint)).toBeNull();
  fireEvent.keyDown(field, ctrl);
  expect(save).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: original.id, revision: 3, body: "Local draft" }));
  expect(screen.queryByText(saved)).toBeNull();
  expect(unload()).toBe(false);
});

it.each(["editing", "inactive", "moved focus"])("does not focus a match after a keyboard save (%s)", async mode => {
  const rows: typeof original[] = [];
  let finish!: () => void;
  const { invoke } = host(vi.fn(() => new Promise(resolve => {
    finish = () => resolve(null);
  })), () => [...rows]);
  const view = render(<Mail invoke={invoke} />);
  const field = await edit();
  fireEvent.keyDown(field, ctrl);
  loseFocus(field);
  rows.push({ id: "candidate", revision: 1, recipient: "", subject: "", body: field.value });
  if (mode === "inactive") view.rerender(<Mail invoke={invoke} workspaceActive={false} />);
  if (mode === "moved focus") {
    const settings = screen.getByRole("button", { name: "Settings" });
    settings.focus();
    settings.blur();
  }
  await act(async () => finish());
  expect(screen.getByRole("button", { name: "Open matching draft" })).toBeTruthy();
  expect(document.activeElement).toBe(mode === "editing" ? field : document.body);
  if (mode === "editing") {
    expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([1, 4, "backward"]);
  }
  expect(unload()).toBe(false);
});

it("does not announce success for a receipt belonging to another draft", async () => {
  const { invoke, save } = host(vi.fn().mockResolvedValue({ id: "wrong", revision: original.revision + 1 }));
  render(<Mail invoke={invoke} />);
  const button = await screen.findByRole("button", { name: original.subject });
  await act(async () => { fireEvent.click(button); });
  const field = await edit();
  await act(async () => { fireEvent.keyDown(field, ctrl); });
  expect(screen.getByText(/Could not confirm the draft save/)).toBeTruthy();
  expect(screen.queryByText(saved)).toBeNull();
  expect(field.value).toBe("Local draft");
  expect(save).toHaveBeenCalledOnce();
  expect(unload()).toBe(false);
});

it("releases the editor and its unsaved warning if destroyed during a save", async () => {
  let finish!: () => void;
  const { invoke } = host(vi.fn(() => new Promise(resolve => {
    finish = () => resolve({ id: "new", revision: 1 });
  })));
  const view = render(<Mail invoke={invoke} />);
  const field = await edit();
  fireEvent.keyDown(field, ctrl);
  expect(unload()).toBe(false);
  view.unmount();
  expect(unload()).toBe(true);
  render(<Mail invoke={host().invoke} />);
  const next = await edit("Mail subject", "Next profile");
  await act(async () => finish());
  expect(document.activeElement).toBe(next);
  expect(next.value).toBe("Next profile");
  expect(screen.queryByText(saved)).toBeNull();
  expect(unload()).toBe(false);
});

it("keeps the Chinese error and edits until an explicit successful retry", async () => {
  setLocale("zh-CN");
  const { invoke, save } = host(vi.fn().mockRejectedValueOnce(Error("mail_invalid")).mockResolvedValue({ id: "ok", revision: 1 }));
  render(<Mail invoke={invoke} isolated />);
  const field = await edit("邮件正文", "请查收附件。");
  expect(screen.getByText("按 Ctrl+S 或 ⌘S 保存到本机")).toBeTruthy();
  await act(async () => { fireEvent.keyDown(field, ctrl); });
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.queryByText("草稿已保存到本机。")).toBeNull();
  expect(field.value).toBe("请查收附件。");
  expect(unload()).toBe(false);
  await act(async () => { fireEvent.keyDown(field, meta); });
  expect(screen.getByText("草稿已保存到本机。")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(save).toHaveBeenCalledTimes(2);
  expect(unload()).toBe(true);
});
