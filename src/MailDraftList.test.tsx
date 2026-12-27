import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Draft, type Invoke } from "./index";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const first = { id: "d1", revision: 2, subject: "校对", recipient: "Lin@example.test", body: "第一章" };
const second = { ...first, id: "d2", recipient: "Jun@example.test", body: "第二章 [Review].*" };
const other = { ...first, id: "d3", recipient: "", subject: "Offline", body: "Notes" };

function host(drafts: Draft[] = [first, second, other]) {
  return vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [
      { id: "a", address: "editor@example.test", provider: "alibaba" },
      { id: "b", address: "writer@example.test", provider: "gmail" },
    ];
    if (request.kind === "drafts") return request.account === "a" ? drafts : [other];
    if (request.kind === "save") return { id: request.id ?? "saved", revision: Number(request.revision) + 1 };
    if (request.kind === "delete") return null;
    throw Error("Unexpected request");
  });
}

async function setup() {
  setLocale("en");
  const local = host();
  const view = render(<Mail isolated invoke={local as Invoke} />);
  const input = await screen.findByRole<HTMLInputElement>("searchbox", { name: "Search local drafts" });
  const change = (value: string) => fireEvent.change(input, { target: { value } });
  const list = within(screen.getByRole("group", { name: "Mail drafts" }));
  return { local, view, input, change, list };
}

it("filters saved fields literally, distinguishes same-subject drafts and never previews the body", async () => {
  const { local, list, input, change } = await setup();
  const before = local.mock.calls.length;
  const found = () => list.queryAllByRole("button", { name: "校对" });
  expect(found()).toHaveLength(2);
  expect(found().map(button => within(button).getByText(/@example.test/).textContent))
    .toEqual([first.recipient, second.recipient]);
  change("   JUN@  ");
  expect(list.getByRole("status").textContent).toBe("Matching drafts · 1 / 3");
  expect(found()).toEqual([list.getByRole("button", { name: "校对", description: second.recipient })]);
  change("第一章");
  expect(found()).toEqual([list.getByRole("button", { name: "校对", description: first.recipient })]);
  change("[review].*");
  expect(found()).toHaveLength(1);
  expect(list.queryByText(/第二章/)).toBeNull();
  change("校对");
  expect(found()).toHaveLength(2);
  expect(list.queryByRole("button", { name: other.subject })).toBeNull();
  change("missing");
  expect(list.getByText("No matching drafts.")).toBeTruthy();
  fireEvent.click(list.getByRole("button", { name: "Clear draft search" }));
  expect(input.value).toBe("");
  expect(document.activeElement).toBe(input);
  expect(found()).toHaveLength(2);
  expect(local.mock.calls).toHaveLength(before);
});

it("keeps composing and unsaved text intact until the user switches drafts", async () => {
  const { list, input, change } = await setup();
  const click = async (button: HTMLElement) => { await act(async () => { fireEvent.click(button); }); };
  await click(list.getByRole("button", { name: other.subject }));
  const body = list.getByRole<HTMLTextAreaElement>("textbox", { name: "Message body" });
  fireEvent.change(body, { target: { value: "work in progress" } });
  change("work in progress");
  expect(list.getByText("No matching drafts.")).toBeTruthy();
  fireEvent.keyDown(input, { key: "Escape", isComposing: true });
  fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
  expect(input.value).toBe("work in progress");
  fireEvent.keyDown(input, { key: "Escape" });
  expect(input.value).toBe("");
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  change("第二章");
  const row = list.getByRole("button", { name: "校对" });
  expect(confirm).not.toHaveBeenCalled();
  input.focus();
  fireEvent.keyDown(input, { key: "ArrowDown", isComposing: true });
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(document.activeElement).toBe(row);
  await click(row);
  expect(body.value).toBe("work in progress");
  expect(row.getAttribute("aria-pressed")).toBe("false");
  await click(row);
  expect(body.value).toBe(second.body);
  expect(row.getAttribute("aria-pressed")).toBe("true");
  expect(confirm).toHaveBeenCalledTimes(2);
});

it.each(["第一章", "no results"])("reveals the current draft without opening it again after searching for %s", async term => {
  const { list, input, change, local } = await setup();
  const current = () => list.getByRole("button", { name: "校对", description: second.recipient });
  const reveal = () => list.queryByRole("button", { name: "Show current draft" });
  const message = "The draft you’re editing is outside the search results.";
  change(term);
  expect(reveal()).toBeNull();
  change("");
  await act(async () => { fireEvent.click(current()); });
  const body = list.getByRole<HTMLTextAreaElement>("textbox", { name: "Message body" });
  fireEvent.change(body, { target: { value: "In progress" } });
  body.setSelectionRange(1, 5);
  body.scrollTop = 120;
  const before = local.mock.calls.length;
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  change("第二章");
  expect(reveal()).toBeNull();
  input.focus();
  change(term);
  expect(input.value).toBe(term);
  expect(document.activeElement).toBe(input);
  expect(list.getByRole("status").textContent).toContain(message);
  const action = list.getByRole("button", { name: "Show current draft", description: message });
  action.focus();
  fireEvent.click(action);
  expect(input.value).toBe("");
  expect(current().getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement).toBe(current());
  expect(reveal()).toBeNull();
  expect(list.queryByText(message)).toBeNull();
  expect(body.value).toBe("In progress");
  expect([body.selectionStart, body.selectionEnd, body.scrollTop]).toEqual([1, 5, 120]);
  expect(confirm).not.toHaveBeenCalled();
  expect(local.mock.calls).toHaveLength(before);
  change(term);
  fireEvent.click(list.getByRole("button", { name: "Clear draft search" }));
  expect(document.activeElement).toBe(input);
  expect(reveal()).toBeNull();
});

it("drops a hidden selection notice on a new draft or account change", async () => {
  const { change, list } = await setup();
  const reveal = () => list.queryByRole("button", { name: "Show current draft" });
  await act(async () => { fireEvent.click(list.getByRole("button", { name: other.subject })); });
  change("第二章");
  expect(reveal()).toBeTruthy();
  await act(async () => { fireEvent.click(list.getByRole("button", { name: "New draft" })); });
  expect(reveal()).toBeNull();
  await act(async () => { fireEvent.click(list.getByRole("button", { name: "校对" })); });
  change("第一章");
  expect(reveal()).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: "b" } });
  await screen.findByRole("button", { name: other.subject });
  expect(screen.queryByRole("button", { name: "Show current draft" })).toBeNull();
});

it("clears queries on account and source replacement even when account IDs repeat", async () => {
  const { view, change } = await setup();
  const search = () => screen.findByRole<HTMLInputElement>("searchbox", { name: "Search local drafts" });
  change("Lin");
  fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: "b" } });
  await screen.findByRole("button", { name: "Offline" });
  expect((await search()).value).toBe("");
  fireEvent.change(await search(), { target: { value: "Notes" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value: "a" } });
  await screen.findByText(first.recipient);
  fireEvent.change(await search(), { target: { value: "Lin" } });
  const next = host([{ ...first, subject: "Another profile" }]);
  view.rerender(<Mail isolated invoke={next as Invoke} />);
  await screen.findByRole("button", { name: "Another profile" });
  expect((await search()).value).toBe("");
});

it("searches the next saved revision and handles blank subjects and missing recipients", async () => {
  const { list, change, view } = await setup();
  await act(async () => { fireEvent.click(list.getByRole("button", { name: other.subject })); });
  change("Notes");
  fireEvent.change(list.getByRole("textbox", { name: "Message body" }), { target: { value: "Updated" } });
  expect(list.getByRole("button", { name: "Offline" })).toBeTruthy();
  fireEvent.click(list.getByRole("button", { name: "Save draft" }));
  await list.findByText("No matching drafts.");
  expect(list.getByRole("button", { name: "Show current draft" })).toBeTruthy();
  change("updated");
  expect(list.queryByRole("button", { name: "Show current draft" })).toBeNull();
  expect(list.getByRole("button", { name: other.subject }).getAttribute("aria-pressed")).toBe("true");
  const next = host([{ ...first, subject: "" }, { ...other, subject: "", recipient: "" }]);
  view.rerender(<Mail isolated invoke={next as Invoke} />);
  await screen.findByRole("button", { name: "Untitled draft" });
  expect(screen.getByRole("button", { name: first.recipient })).toBeTruthy();
});

it("forgets the filter when deleting the last saved draft", async () => {
  setLocale("en");
  vi.spyOn(window, "confirm").mockReturnValue(true);
  render(<Mail isolated invoke={host([other]) as Invoke} />);
  const search = () => screen.findByRole<HTMLInputElement>("searchbox", { name: "Search local drafts" });
  fireEvent.change(await search(), { target: { value: "Offline" } });
  fireEvent.click(screen.getByRole("button", { name: "Offline" }));
  const remove = await screen.findByRole("button", { name: "Delete draft" });
  await act(async () => { fireEvent.click(remove); });
  expect(screen.queryByRole("searchbox", { name: "Search local drafts" })).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Mail subject" }), { target: { value: "Fresh" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await screen.findByRole("button", { name: "Fresh" });
  expect((await search()).value).toBe("");
});

it("returns keyboard focus to the editor after opening or cancelling a workspace selection", async () => {
  setLocale("en");
  const nav = document.createElement("div");
  render(<Mail isolated invoke={host() as Invoke} navigationTarget={nav} />);
  fireEvent.click(await within(nav).findByRole("button", { name: "Local drafts folder" }));
  const body = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message body" });
  const search = screen.getByRole("searchbox", { name: "Search local drafts" });
  const choose = async (value: string) => {
    search.focus();
    fireEvent.change(search, { target: { value } });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    const result = screen.getByRole("button", { name: "校对" });
    expect(document.activeElement).toBe(result);
    await act(async () => { fireEvent.click(result); });
    expect(document.activeElement).toBe(body);
  };
  body.scrollTop = 640;
  await choose("Lin");
  expect(body.value).toBe(first.body);
  expect([body.scrollTop, body.selectionStart, body.selectionEnd]).toEqual([0, 0, 0]);
  fireEvent.change(body, { target: { value: "still editing" } });
  body.setSelectionRange(2, 5);
  body.scrollTop = 120;
  vi.spyOn(window, "confirm").mockReturnValue(false);
  await choose("Jun");
  expect(body.value).toBe("still editing");
  expect([body.scrollTop, body.selectionStart, body.selectionEnd]).toEqual([120, 2, 5]);
});
