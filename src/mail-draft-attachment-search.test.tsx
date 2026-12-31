import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Draft, type Invoke, Mail } from "./index";
import { MailDraftList } from "./MailDraftList";

beforeEach(() => setLocale("en"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const file = (name: string, id = "private-file-id") => ({ id, name, size: 19 });
const notes = { id: "private-a", revision: 1, subject: "Review", recipient: "lin@example.test", body: "Body only" };
const travel = { ...notes, id: "private-b", attachments: [file("Cafe\u0301 [final].PDF"), file("明日行程.txt", "other-id")] };
const plain = { ...notes, id: "private-c", subject: "News", recipient: "", body: "Travel plans", attachments: [file("Notes.txt")] };
const first = "Review · Draft 1 of 2";
const second = "Review · Draft 2 of 2";
const list = (drafts: Draft[], onSelect = vi.fn()) =>
  <MailDraftList drafts={drafts} selected={notes.id} disabled={false} onSelect={onSelect}>{null}</MailDraftList>;
const search = () => screen.getByRole<HTMLInputElement>("searchbox", { name: "Search local drafts" });
const input = (value: string) => fireEvent.change(search(), { target: { value } });
const button = (name: string) => screen.getByRole("button", { name });
const toggle = () => screen.getByRole<HTMLInputElement>("checkbox", { name: "Drafts with attachments" });
const results = () => within(screen.getByRole("list", { name: "Local drafts folder" }));
const rows = () => results().getAllByRole("button");

it("finds any saved filename literally, keeping duplicate numbers and only showing the count", () => {
  const onSelect = vi.fn();
  render(list([notes, travel, plain], onSelect));
  expect(results().getByRole("button", { name: first, description: notes.recipient })).toBeTruthy();
  expect(results().getByRole("button", { name: second, description: /lin@example\.test.*2 attachments/ })).toBeTruthy();
  expect(results().getByRole("button", { name: "News", description: "1 attachment" })).toBeTruthy();
  for (const term of ["  CAFÉ [FINAL].pdf  ", "日行", ".PDF", "[final]"]) {
    input(term);
    expect(rows()).toEqual([button(second)]);
    expect(screen.getByText("Matching drafts · 1 / 3")).toBeTruthy();
    expect(rows()[0].outerHTML).not.toMatch(/final|行程|private-|Body only|other-id/);
  }
  for (const term of ["private-file-id", "private-b", ".*"]) {
    input(term);
    expect(screen.getByText("No matching drafts.")).toBeTruthy();
  }
  expect(onSelect).not.toHaveBeenCalled();
});

it("combines text and file filters, restores the current row without selecting it and handles Escape", () => {
  const onSelect = vi.fn();
  render(list([plain, travel, notes], onSelect));
  fireEvent.click(toggle());
  expect(rows()).toEqual([button("News"), button(second)]);
  for (const term of ["Review", "lin@example", "Only", "行程"]) {
    input(term);
    expect(rows()).toEqual([button(second)]);
  }
  fireEvent.click(button("Show current draft"));
  expect(toggle().checked).toBe(false);
  expect(search().value).toBe("");
  expect(document.activeElement).toBe(button(first));
  fireEvent.click(toggle());
  expect(button("Show current draft")).toBeTruthy();
  fireEvent.click(button("Show current draft"));
  expect(document.activeElement).toBe(button(first));
  fireEvent.click(toggle());
  fireEvent.keyDown(toggle(), { key: "Escape" });
  expect(document.activeElement).toBe(search());
  expect(toggle().checked).toBe(false);
  fireEvent.click(toggle());
  input("café");
  fireEvent.keyDown(search(), { key: "Escape", isComposing: true });
  expect(toggle().checked).toBe(true);
  expect(search().value).toBe("café");
  fireEvent.keyDown(search(), { key: "ArrowDown" });
  expect(document.activeElement).toBe(button(second));
  fireEvent.keyDown(search(), { key: "Escape" });
  expect(rows()).toHaveLength(3);
  expect(toggle().checked).toBe(false);
  expect(onSelect).not.toHaveBeenCalled();
});

it("clears both filters from a keyboard-focused result without opening it", () => {
  const onSelect = vi.fn();
  render(list([notes, travel], onSelect));
  fireEvent.click(toggle());
  input("café");
  fireEvent.keyDown(search(), { key: "ArrowDown" });
  expect(document.activeElement).toBe(button(second));
  fireEvent.keyDown(button(second), { key: "Escape", isComposing: true });
  expect(search().value).toBe("café");
  expect(fireEvent.keyDown(button(second), { key: "Escape" })).toBe(false);
  expect(search().value).toBe("");
  expect(toggle().checked).toBe(false);
  expect(rows()).toHaveLength(2);
  expect(document.activeElement).toBe(search());
  expect(onSelect).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(button(second), { key: "Escape" })).toBe(true);
});

it("matches both the saved and displayed labels while filtering numbered drafts", () => {
  const saved = { ...travel, subject: "Re\u200bview", recipient: "lin@\u2060example.test" };
  render(list([notes, saved]));
  fireEvent.click(toggle());
  for (const term of [notes.subject, notes.recipient, saved.subject, saved.recipient]) {
    input(term);
    expect(rows()).toEqual([button(second)]);
  }
});

it("keeps the filter clearable after the last file is removed and uses the newest metadata", () => {
  const view = render(list([notes, travel]));
  fireEvent.click(toggle());
  view.rerender(list([notes, { ...travel, attachments: [], revision: 2 }]));
  expect(screen.getByText("No matching drafts.")).toBeTruthy();
  expect(toggle().checked).toBe(true);
  fireEvent.click(button("Clear draft search"));
  expect(rows()).toHaveLength(2);
  expect(document.activeElement).toBe(search());
  input("行程");
  expect(screen.getByText("No matching drafts.")).toBeTruthy();
  view.rerender(list([notes, { ...travel, revision: 3 }]));
  expect(rows()).toEqual([button(second)]);
});

it("uses the filename only, never directory fragments or internal IDs", () => {
  render(list([{ ...plain, attachments: [file("C:\\example-only\\report.txt"), file("/test-dir/item.txt", "two")] }]));
  for (const term of ["example-only", "test-dir", "private-file-id"]) {
    input(term);
    expect(screen.getByText("No matching drafts.")).toBeTruthy();
  }
  for (const term of ["report", "ITEM"]) {
    input(term);
    expect(rows()).toEqual([button("News")]);
    expect(rows()[0].outerHTML).not.toMatch(/example-only|test-dir|item\.txt|report\.txt/);
  }
});

it("counts duplicate filenames in Chinese without duplicating the draft or showing its contents", () => {
  setLocale("zh-CN");
  render(list([{ ...plain, attachments: [file("资料.zip"), file("资料.zip", "two")] }]));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "资料" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "只看带附件的草稿" }));
  const matches = within(screen.getByRole("list")).getAllByRole("button");
  expect(matches).toEqual([screen.getByRole("button", { name: "News", description: "2 个附件" })]);
  expect(matches[0].textContent).not.toContain("资料.zip");
});

it("keeps the active editor and local account isolated without new requests or a discard prompt", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const invoke = vi.fn(async request => {
    if (request.kind === "accounts") return ["a", "b"].map(id => ({ id, address: id + "@example.test", provider: "gmail" }));
    if (request.kind === "drafts") return request.account === "a" ? [notes, travel] : [plain];
    throw Error("Unexpected request");
  });
  const view = render(<Mail isolated invoke={invoke as Invoke} />);
  await screen.findByRole("button", { name: first });
  await act(async () => { fireEvent.click(button(first)); });
  const body = screen.getByLabelText("Message body");
  fireEvent.change(body, { target: { value: "Not saved yet" } });
  fireEvent.click(toggle());
  input("Not saved yet");
  expect(screen.getByText("No matching drafts.")).toBeTruthy();
  input("行程");
  fireEvent.click(button("Show current draft"));
  expect(body).toHaveProperty("value", "Not saved yet");
  expect(confirm).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenCalledTimes(2);
  fireEvent.click(toggle());
  input("明日");
  await act(async () => { fireEvent.click(button(second)); });
  expect(confirm).toHaveBeenCalledOnce();
  expect(body).toHaveProperty("value", "Not saved yet");
  expect(invoke).toHaveBeenCalledTimes(2);
  confirm.mockReturnValue(true);
  fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: "b" } });
  await screen.findByRole("button", { name: "News" });
  expect(toggle().checked).toBe(false);
  expect(search().value).toBe("");
  input("行程");
  expect(screen.getByText("No matching drafts.")).toBeTruthy();
  fireEvent.click(toggle());
  const replacement = vi.fn(async request => request.kind === "accounts"
    ? [{ id: "b", address: "b@example.test", provider: "gmail" }]
    : [{ ...travel, subject: "Another profile" }]);
  view.rerender(<Mail isolated invoke={replacement as Invoke} />);
  await screen.findByRole("button", { name: "Another profile" });
  expect(toggle().checked).toBe(false);
  expect(search().value).toBe("");
  expect(replacement).toHaveBeenCalledTimes(2);
});
