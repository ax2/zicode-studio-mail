import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import type { Invoke } from "./index";
import { MailSearchViews } from "./MailSearchViews";

const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
const reveal = vi.fn();
beforeEach(() => {
  setLocale("en");
  reveal.mockClear();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: reveal });
});
afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", original);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

const panel = "Filters and saved searches";
const button = (name: string) => screen.getByRole("button", { name });
const click = async (name: string) => { await act(async () => { fireEvent.click(button(name)); }); };
const filters = { folder: "INBOX", sender: "Lin", start: "", end: "" };
const view = { id: "v", name: "Weekly", filters };
const nearest = { block: "nearest", inline: "nearest" };

async function editor(invoke: Invoke) {
  const onApply = vi.fn();
  const form = (account: string) => <div className="mail-list-mode">
    <MailSearchViews account={account} gmail={false} invoke={invoke} filters={filters} folders={[]}
      blocked={false} onEdit={vi.fn()} onApply={onApply} />
  </div>;
  const { rerender } = render(form("a"));
  await click(panel);
  await click("Save as view");
  const field = screen.getByLabelText("View name");
  fireEvent.change(field, { target: { value: view.name } });
  return { field, onApply, switchAccount: () => rerender(form("b")) };
}

it("reveals a duplicate beside the focused name, then allows one corrected save", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockRejectedValueOnce(Error("mail_view_duplicate"))
    .mockResolvedValueOnce({ views: [{ ...view, name: "Updated" }], selected: view.id });
  const { field, onApply } = await editor(invoke);
  await act(async () => { fireEvent.keyDown(field, { key: "Enter" }); });
  const alert = screen.getByRole("alert");
  expect(reveal).toHaveBeenCalledExactlyOnceWith(nearest);
  expect(reveal.mock.contexts[0]).toBe(alert);
  expect(document.activeElement).toBe(field);
  expect(field.getAttribute("aria-describedby")).toBe(alert.id);
  fireEvent.change(field, { target: { value: "Updated" } });
  expect(screen.queryByRole("alert")).toBeNull();
  await click("Save");
  expect(reveal).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls.map(([q]) => q.action.kind)).toEqual(["list", "save", "save"]);
  expect(onApply).not.toHaveBeenCalled();
});

it("reveals an unconfirmed save and its read-only result without repeating a write", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockRejectedValueOnce(Error("mail_storage"))
    .mockRejectedValueOnce(Error("mail_storage")).mockResolvedValueOnce({ views: [view] });
  const { onApply } = await editor(invoke);
  await click("Save");
  expect(reveal.mock.contexts[0]).toBe(screen.getByRole("alert"));
  await click("Check saved view");
  expect(reveal.mock.contexts[1]).toBe(screen.getByRole("status"));
  expect(reveal).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(button(panel));
  expect(invoke.mock.calls.map(([q]) => q.action.kind)).toEqual(["list", "save", "list", "list"]);
  expect(onApply).not.toHaveBeenCalled();
});

it.each(["sender", "scroll", "close", "reopen", "switch"])("respects a later %s action while saving", async action => {
  let finish!: () => void;
  const waiting = new Promise((_, reject) => { finish = () => reject(Error("mail_view_duplicate")); });
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockReturnValueOnce(waiting);
  const { field, switchAccount } = await editor(invoke);
  field.blur();
  await click("Save");
  if (action === "sender") screen.getByLabelText("Filter by sender").focus();
  if (action === "scroll") field.closest(".mail-list-mode")!.scrollTop = 80;
  if (action === "close" || action === "reopen") await click(panel);
  if (action === "reopen") await click(panel);
  if (action === "switch") switchAccount();
  const focused = document.activeElement;
  await act(async () => { finish(); });
  expect(reveal).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(focused);
  if (["sender", "scroll", "reopen"].includes(action)) expect(screen.getByRole("alert").textContent).toContain("already exists");
  else expect(screen.queryByRole("alert")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("keeps focus and scroll in the new location when a check completes out of sight", async () => {
  let finish!: (result: unknown) => void;
  const waiting = new Promise(resolve => { finish = resolve; });
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockRejectedValueOnce(Error("mail_storage"))
    .mockRejectedValueOnce(Error("mail_storage")).mockReturnValueOnce(waiting);
  const { field } = await editor(invoke);
  await click("Save");
  field.blur();
  await click("Check saved view");
  const pane = field.closest(".mail-list-mode")!;
  pane.scrollTop = 120;
  await act(async () => { finish({ views: [view] }); });
  expect(reveal).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status").textContent).toContain("same name and filters");
  expect(document.activeElement).toBe(document.body);
  expect(pane.scrollTop).toBe(120);
});
