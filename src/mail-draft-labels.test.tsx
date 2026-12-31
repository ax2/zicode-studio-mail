import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Draft, type Invoke } from "./index";
import { MailDraftList } from "./MailDraftList";
import { draftDeletePrompt } from "./mail-draft-delete";

beforeEach(() => setLocale("en"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const first = { id: "private-a", revision: 3, subject: "Weekly notes", recipient: "lin@example.test", body: "Monday" };
const second = { ...first, id: "private-b", body: "Friday" };
const different = { ...first, id: "private-c", recipient: "kim@example.test" };
const one = "Weekly notes · Draft 1 of 2";
const two = "Weekly notes · Draft 2 of 2";
const button = (name: string) => screen.getByRole("button", { name });
const change = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
function list(drafts: Draft[], onSelect = vi.fn()) {
  return <MailDraftList drafts={drafts} selected={second.id} onSelect={onSelect} disabled={false}>{null}</MailDraftList>;
}

it("keeps numbers across ordering, filtering, updates and reveal without exposing the message", () => {
  const select = vi.fn();
  const app = render(list([second, different, first], select));
  const input = screen.getByRole("searchbox");
  expect(screen.getByRole("button", { name: first.subject, description: different.recipient })).toBeTruthy();
  expect(screen.getByRole("button", { name: one, description: first.recipient })).toBeTruthy();
  expect(within(button(two)).getByText("Draft 2 of 2")).toBeTruthy();
  expect(screen.getByRole("list").innerHTML).not.toMatch(/private-|Monday|Friday/);
  expect(button(two).getAttribute("aria-pressed")).toBe("true");
  change(input, "friday");
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(document.activeElement).toBe(button(two));
  fireEvent.click(button(two));
  expect(select).toHaveBeenCalledExactlyOnceWith(second);
  change(input, "monday");
  fireEvent.click(button("Show current draft"));
  expect(document.activeElement).toBe(button(two));
  expect(select).toHaveBeenCalledTimes(1);
  const revised = { ...second, revision: 4, body: "Revised" };
  app.rerender(list([first, revised]));
  expect(button(two).getAttribute("aria-pressed")).toBe("true");
  expect(draftDeletePrompt([revised, first], revised)).toContain("Draft 2 of 2");
  app.rerender(list([revised]));
  expect(button(first.subject).getAttribute("aria-pressed")).toBe("true");
  expect(draftDeletePrompt([revised], revised)).not.toContain(" of ");
});

it.each([
  ["", "", "未命名草稿"],
  ["", "lin@example.test", "lin@example.test"],
  ["中文主题", "", "中文主题"],
  ["中文主题", "lin@example.test", "中文主题"],
])("numbers indistinguishable Chinese draft labels with subject '%s' and recipient '%s'", (subject, recipient, title) => {
  setLocale("zh-CN");
  const a = { ...first, subject, recipient };
  const b = { ...second, subject: ` ${subject}`, recipient: `${recipient} ` };
  render(list([a, b]));
  expect(button(`${title} · 同名草稿 1/2`)).toBeTruthy();
  expect(button(`${title} · 同名草稿 2/2`)).toBeTruthy();
  expect(draftDeletePrompt([b, a], b)).toContain("同名草稿 2/2");
});

it("uses the displayed pair for grouping, including collapsed whitespace and a recipient fallback", () => {
  const a = { ...first, subject: "Café  notes" };
  const b = { ...second, subject: "Cafe\u0301\tnotes" };
  const c = { ...different, subject: "", recipient: "Notes" };
  const d = { ...different, id: "private-d", subject: "Notes", recipient: "" };
  render(list([a, b, c, d]));
  expect(button("Café notes · Draft 1 of 2")).toBeTruthy();
  expect(button("Cafe\u0301 notes · Draft 2 of 2")).toBeTruthy();
  expect(button("Notes · Draft 1 of 2")).toBeTruthy();
  expect(button("Notes · Draft 2 of 2")).toBeTruthy();
});

it.each([
  ["subject", "\u200b"],
  ["recipient", "\u2060"],
  ["subject", "\ufeff"],
] as const)("distinguishes visually identical drafts with an invisible separator in the %s (%j)", (field, mark) => {
  const original = second[field];
  const value = original.slice(0, 2) + mark + original.slice(2);
  const other = { ...second, [field]: value };
  const drafts = [other, first];
  render(list(drafts));
  expect(button(one)).toBeTruthy();
  expect(button(two).getAttribute("aria-pressed")).toBe("true");
  const prompt = draftDeletePrompt(drafts, other);
  expect(prompt).toContain("Draft 2 of 2");
  expect(prompt).toContain(original);
  expect(other[field]).toBe(value);
});

it("keeps meaningful joiners in visible titles and deletion prompts", () => {
  const joined = { ...first, subject: "👩\u200d💻" };
  const separate = { ...second, subject: "👩💻" };
  const drafts = [joined, separate];
  render(list(drafts));
  expect(button(joined.subject)).toBeTruthy();
  expect(button(separate.subject)).toBeTruthy();
  expect(draftDeletePrompt(drafts, joined)).toContain(joined.subject);
});

it("confirms the same saved row after filtering and unsaved edits, then deletes only that revision", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const invoke = vi.fn(async request => {
    if (request.kind === "accounts") return [{ id: "a", address: "owner@example.test", provider: "gmail" }];
    if (request.kind === "drafts") return [second, first];
    if (request.kind === "delete") return null;
    throw Error("Unexpected request");
  });
  render(<Mail isolated invoke={invoke as Invoke} />);
  const click = async (name: string) => { await act(async () => { fireEvent.click(button(name)); }); };
  const input = await screen.findByRole("searchbox", { name: "Search local drafts" });
  change(input, "Friday");
  await click(two);
  change(screen.getByLabelText("Mail subject"), "Not saved");
  change(screen.getByLabelText("Recipient"), "another@example.test");
  const before = invoke.mock.calls.length;
  await click("Delete draft");
  const prompt = confirm.mock.calls[0][0];
  expect(prompt).toContain("Draft 2 of 2");
  expect(prompt).toContain("Unsaved changes");
  expect(prompt).toContain(first.recipient);
  expect(prompt).toContain(first.subject);
  expect(prompt).not.toMatch(/Not saved|another|private-|Friday|Monday/);
  expect(invoke.mock.calls).toHaveLength(before);
  expect(screen.getByLabelText("Mail subject")).toHaveProperty("value", "Not saved");
  confirm.mockReturnValueOnce(true);
  await click("Delete draft");
  expect(confirm).toHaveBeenLastCalledWith(prompt);
  expect(invoke.mock.calls.slice(before)).toEqual([[{ kind: "delete", account: "a", id: second.id, revision: 3 }]]);
  change(input, "");
  await click(first.subject);
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", first.body);
});

it.each(["subject", "recipient"] as const)("numbers rows whose saved %s differs only inside the omitted middle", field => {
  const head = "📧".repeat(48);
  const tail = "尾".repeat(47);
  const a = { ...first, [field]: head + "Monday" + tail };
  const b = { ...second, [field]: head + "Friday" + tail };
  const literal = { ...first, id: "private-c", [field]: head + "…" + tail };
  const visible = { ...first, id: "private-d", [field]: head + "Z" + tail };
  const drafts = [visible, b, literal, a];
  render(list(drafts));
  for (const [index, draft] of [a, b, literal].entries()) {
    const number = "Draft " + (index + 1) + " of 3";
    const row = screen.getByRole("button", { name: draft.subject + " · " + number, description: draft.recipient });
    expect(within(row).getByText(number)).toBeTruthy();
    const prompt = draftDeletePrompt(drafts, draft);
    expect(prompt).toContain(head + "…" + tail);
    expect(prompt).toContain(number);
    expect(prompt).not.toMatch(/Monday|Friday|private-/);
  }
  expect(draftDeletePrompt(drafts, visible)).not.toContain(" of ");
  expect(screen.getByRole("button", { name: visible.subject, description: visible.recipient })).toBeTruthy();
});

it("normalizes composed characters before shortening the saved label", () => {
  const a = { ...first, subject: "é".repeat(48) + "Monday" + "t".repeat(47) };
  const b = { ...second, subject: "e\u0301".repeat(48) + "Friday" + "t".repeat(47) };
  const prompt = draftDeletePrompt([b, a], b);
  expect(prompt).toContain("Draft 2 of 2");
  expect(prompt).toContain("é".repeat(48) + "…" + "t".repeat(47));
});
