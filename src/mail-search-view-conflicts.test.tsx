import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { MailSearchViews } from "./MailSearchViews";
import type { Invoke } from "./index";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const filters = { sender: "Lin", folder: "INBOX", start: "", end: "" };
const view = { id: "original", name: "Weekly updates", filters };
const renamed = { ...view, name: "Monthly updates" };
const proposed = { ...view, name: "My notes" };
const props = { account: "a", gmail: false, folders: [], filters, blocked: false, onEdit: vi.fn(), onApply: vi.fn() };
const button = (name: string) => screen.getByRole("button", { name });
const click = async (name: string) => { await act(async () => { fireEvent.click(button(name)); }); };
const select = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Saved searches" });
const startRename = async () => {
  await click("Rename view");
  fireEvent.change(screen.getByLabelText("View name"), { target: { value: proposed.name } });
};
const list = { kind: "searchViews", account: "a", action: { kind: "list" } };

async function open(invoke: Invoke) {
  const app = render(<MailSearchViews {...props} invoke={invoke} />);
  await click("Filters and saved searches");
  fireEvent.change(select(), { target: { value: view.id } });
  return app;
}

it("invalidates an old delete confirmation and asks again for the newly named view", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [view] }).mockResolvedValueOnce({ views: [renamed] })
    .mockResolvedValueOnce({ views: [renamed] }).mockResolvedValueOnce({ views: [], selected: null });
  await open(invoke);
  await click("Delete view");
  await click("Confirm deletion");
  expect(invoke.mock.calls).toEqual([[list], [list]]);
  expect(select().selectedOptions[0].textContent).toBe(renamed.name);
  expect(screen.getByRole("alert").textContent).toContain("changed in another window");
  expect(document.activeElement).toBe(select());
  expect(screen.getByRole("alert").textContent).toContain(renamed.name);
  expect(screen.queryByRole("button", { name: "Confirm deletion" })).toBeNull();
  await click("Delete view");
  expect(screen.getByText(renamed.name, { selector: "bdi" })).toBeTruthy();
  await click("Confirm deletion");
  expect(invoke).toHaveBeenLastCalledWith({ ...list, action: { kind: "delete", id: view.id } });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
});

it("keeps a proposed name and checks the latest name atomically on explicit retry", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [view], supportsExpectedName: true })
    .mockRejectedValueOnce(Error("mail_view_changed"))
    .mockResolvedValueOnce({ views: [renamed], supportsExpectedName: true })
    .mockResolvedValueOnce({ views: [proposed], selected: proposed.id, supportsExpectedName: true });
  await open(invoke);
  await startRename();
  await click("Save");
  const rename = { kind: "rename", name: proposed.name, id: view.id };
  expect(invoke.mock.calls).toEqual([[list], [{ ...list, action: { ...rename, expectedName: view.name } }], [list]]);
  expect(screen.getByRole("alert").textContent).toContain("changed in another window");
  expect(select().selectedOptions[0].textContent).toBe(renamed.name);
  expect(screen.getByLabelText("View name")).toHaveProperty("value", proposed.name);
  expect(document.activeElement).toBe(screen.getByLabelText("View name"));
  expect(document.activeElement?.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  await click("Save");
  expect(invoke).toHaveBeenLastCalledWith({ ...list, action: { ...rename, expectedName: renamed.name } });
  expect(select().selectedOptions[0].textContent).toBe(proposed.name);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("does not select a same-named replacement after the original is removed", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [view], supportsExpectedName: true })
    .mockRejectedValueOnce(Error("mail_view_missing")).mockResolvedValueOnce({ views: [{ ...view, id: "other" }] });
  await open(invoke);
  await click("Delete view");
  await click("Confirm deletion");
  expect(invoke.mock.calls).toEqual([[list], [{ ...list, action: { kind: "delete", id: view.id, expectedName: view.name } }], [list]]);
  expect(select().value).toBe("");
  expect(screen.getByRole("alert").textContent).toContain("no longer exists");
  expect(screen.queryByRole("button", { name: "Delete view" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Saved mail filters" })).toBeNull();
});

it.each(["unmount", "switch", "profile change"])("does not send a late write after %s while checking the old host", async action => {
  let finish!: (response: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  const invoke = vi.fn().mockResolvedValueOnce({ views: [view] }).mockReturnValueOnce(pending);
  const app = await open(invoke);
  await startRename();
  await click("Save");
  expect(invoke).toHaveBeenLastCalledWith(list);
  if (action === "unmount") app.unmount();
  else if (action === "profile change") app.rerender(<MailSearchViews {...props} invoke={vi.fn()} />);
  else app.rerender(<MailSearchViews {...props} account="b" invoke={invoke} />);
  await act(async () => finish({ views: [view] }));
  expect(invoke.mock.calls).toEqual([[list], [list]]);
  expect(screen.queryByText(view.name)).toBeNull();
});

it.each([undefined, {}, { views: [null] }, { views: [view, view] }])("blocks deletion on an invalid list %j", async receipt => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [view] }).mockResolvedValueOnce(receipt);
  await open(invoke);
  await click("Delete view");
  await click("Confirm deletion");
  expect(invoke.mock.calls).toEqual([[list], [list]]);
  expect(screen.getByRole("alert").textContent).toContain("Could not update saved searches");
  expect(select().selectedOptions[0].textContent).toBe(view.name);
});

it.each([
  { accountId: "b" }, { account: "a", accountId: "b" }, { accountId: null }, { accountId: "" },
])("rejects a foreign list or any conflicting row before displaying filters (%j)", async owner => {
  const foreign = { ...view, id: "foreign", name: "Other account", ...owner };
  const invoke = vi.fn().mockResolvedValueOnce({ ...owner, views: [view] })
    .mockResolvedValueOnce({ views: [view, foreign], selected: view.id })
    .mockResolvedValueOnce({ account: "a", accountId: "a", views: [{ ...view, accountId: "a" }] });
  render(<MailSearchViews {...props} invoke={invoke} />);
  const toggle = () => click("Filters and saved searches");
  for (let n = 0; n < 2; n++) {
    await toggle();
    expect(screen.queryByLabelText("Saved searches")).toBeNull();
    expect(screen.queryByRole("button", { name: "Run saved search" })).toBeNull();
    expect(screen.getByRole("alert")).toBeTruthy();
    await toggle();
  }
  await toggle();
  expect(select().options).toHaveLength(2);
  expect(invoke.mock.calls).toEqual([[list], [list], [list]]);
});

it.each(["rename", "delete"])("never uses another account's identical preflight to authorize %s", async operation => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [view] })
    .mockResolvedValueOnce({ views: [{ ...view, accountId: "b" }] });
  await open(invoke);
  if (operation === "rename") {
    await startRename();
    await click("Save");
    expect(screen.getByLabelText("View name")).toHaveProperty("value", proposed.name);
  } else {
    await click("Delete view");
    await click("Confirm deletion");
  }
  expect(invoke.mock.calls).toEqual([[list], [list]]);
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(select().value).toBe(view.id);
});

it("does not adopt a foreign rename response with the expected new name", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [view], supportsExpectedName: true })
    .mockResolvedValueOnce({ views: [proposed], selected: view.id, account: "a", accountId: "b" });
  await open(invoke);
  await startRename();
  await click("Save");
  expect(screen.getByLabelText("View name")).toHaveProperty("value", proposed.name);
  expect(select().selectedOptions[0].textContent).toBe(view.name);
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("does not confirm deletion using a different account's empty list", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [view], supportsExpectedName: true })
    .mockResolvedValueOnce({ views: [], accountId: "b" });
  await open(invoke);
  await click("Delete view");
  await click("Confirm deletion");
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(select().value).toBe(view.id);
  expect(invoke.mock.calls).toEqual([[list], [{ ...list, action: { kind: "delete", id: view.id, expectedName: view.name } }]]);
});
