import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import type { Invoke } from "./index";
import { MailSearchViews } from "./MailSearchViews";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const filters = { folder: "INBOX", sender: "Lin", start: "2026-12-01", end: "2026-12-23" };
const view = { id: "saved", name: "Weekly notes", filters };
const different = { ...view, id: "other", filters: { ...filters, sender: "Kim" } };
const list = { kind: "searchViews", account: "a", action: { kind: "list" } };
const save = { ...list, action: { kind: "save", name: view.name, filters } };
const panel = "Filters and saved searches";
const check = "Check saved view";
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const click = async (name: string) => { await act(async () => { fireEvent.click(button(name)); }); };
const field = () => screen.getByLabelText<HTMLInputElement>("View name");
const type = (value: string) => fireEvent.change(field(), { target: { value } });

async function setup(invoke: Invoke, gmail = false) {
  const onApply = vi.fn();
  const form = (source: Invoke, account = "a") =>
    <MailSearchViews account={account} gmail={gmail} invoke={source} onApply={onApply} blocked={false}
      filters={{ ...filters, sender: " Lin " }} folders={[]} onEdit={vi.fn()} />;
  const app = render(form(invoke));
  await click(panel);
  await click("Save as view");
  type("  Weekly notes  ");
  return { app, onApply, form };
}

function keptInput() {
  expect(field().value).toBe("  Weekly notes  ");
  expect(field().disabled).toBe(false);
  expect(field().getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  expect(screen.queryByRole("button", { name: "Run saved search" })).toBeNull();
}

it.each([true, false])("recovers a lost save receipt from the same account without replay (Gmail %s)", async gmail => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockRejectedValueOnce(Error("mail_storage"))
    .mockResolvedValueOnce({ views: [view], selected: null, supportsExpectedName: true });
  const { onApply } = await setup(invoke, gmail);
  await click("Save");
  expect(invoke.mock.calls).toEqual([[list], [save], [list]]);
  expect(screen.getByLabelText<HTMLSelectElement>("Saved searches").value).toBe(view.id);
  expect(screen.getByRole("status").textContent).toContain("same name and filters");
  const preview = within(screen.getByRole("region", { name: /^Saved (?:mail )?filters$/ }));
  for (const text of ["Inbox", filters.sender, filters.start, filters.end]) {
    expect(preview.getByText(text)).toBeTruthy();
  }
  expect(onApply).not.toHaveBeenCalled();
  await click("Run saved search");
  expect(onApply).toHaveBeenCalledExactlyOnceWith(filters);
});

const invalidReceipts: [string, unknown][] = [
  ["empty", { views: [], selected: null }],
  ["missing selection", { views: [view] }],
  ["wrong selection", { views: [view, { ...different, name: "Another" }], selected: "other" }],
  ["wrong account", { views: [view], selected: view.id, account: "b" }],
  ["wrong accountId", { views: [view], selected: view.id, accountId: "b" }],
  ["conflicting row owners", { views: [{ ...view, account: "a", accountId: "b" }], selected: view.id }],
  ["foreign row", { views: [{ ...view, account: "b" }], selected: view.id }],
  ["other name", { views: [{ ...view, name: "Other" }], selected: view.id }],
  ["sender", { views: [different], selected: different.id }],
  ...["start", "end", "folder"].map((key): [string, unknown] => [key, {
    views: [{ ...view, filters: { ...filters, [key]: "" } }], selected: view.id,
  }]),
];
it.each(invalidReceipts)("rejects an unconfirmed %s receipt and waits for an explicit save if absent", async (_, receipt) => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockResolvedValueOnce(receipt)
    .mockResolvedValueOnce({ views: [] }).mockResolvedValueOnce({ views: [view], selected: view.id });
  const { onApply } = await setup(invoke);
  await click("Save");
  expect(invoke.mock.calls).toEqual([[list], [save], [list]]);
  keptInput();
  expect(screen.getByRole("alert").textContent).toContain("not found");
  await click("Save");
  expect(invoke.mock.calls[3]).toEqual([save]);
  expect(screen.getByLabelText<HTMLSelectElement>("Saved searches").value).toBe(view.id);
  expect(onApply).not.toHaveBeenCalled();
});

it("does not adopt another window's same-named view with other filters", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockRejectedValueOnce(Error("mail_storage"))
    .mockResolvedValueOnce({ views: [different] });
  await setup(invoke);
  await click("Save");
  keptInput();
  expect(screen.getByRole("alert").textContent).toContain("already exists");
  expect(invoke.mock.calls).toEqual([[list], [save], [list]]);
});

it("keeps an explicit duplicate rejection local without using another view as confirmation", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [view] }).mockRejectedValueOnce(Error("mail_view_duplicate"));
  await setup(invoke);
  await click("Save");
  keptInput();
  expect(screen.getByRole("alert").textContent).toContain("already exists");
  expect(invoke.mock.calls).toEqual([[list], [save]]);
});

it.each(["click", "Enter"])("rechecks read-only after a failed recovery by %s, including after collapsing", async method => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockRejectedValueOnce(Error("mail_storage"))
    .mockRejectedValueOnce(Error("mail_storage")).mockResolvedValueOnce({ views: [view] });
  await setup(invoke);
  await click("Save");
  keptInput();
  await click(panel);
  await click(panel);
  keptInput();
  expect(invoke.mock.calls).toEqual([[list], [save], [list]]);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  type("Weekly notes");
  if (method === "click") await click(check);
  else await act(async () => { fireEvent.keyDown(field(), { key: "Enter" }); });
  expect(invoke.mock.calls).toEqual([[list], [save], [list], [list]]);
  expect(screen.getByLabelText<HTMLSelectElement>("Saved searches").value).toBe(view.id);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("never confirms another window's filters even if the live search now matches them", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockRejectedValueOnce(Error("mail_storage"))
    .mockRejectedValueOnce(Error("mail_storage")).mockResolvedValueOnce({ views: [different] });
  const { app, onApply } = await setup(invoke);
  await click("Save");
  app.rerender(<MailSearchViews account="a" gmail={false} invoke={invoke} onApply={onApply} blocked={false}
    filters={different.filters} folders={[]} onEdit={vi.fn()} />);
  await click(check);
  expect(invoke.mock.calls).toEqual([[list], [save], [list], [list]]);
  keptInput();
  expect(screen.getByRole("alert").textContent).toContain("already exists");
  expect(onApply).not.toHaveBeenCalled();
});

it("does not pull focus away from later search edits when a recovery finishes", async () => {
  let finish!: (value: unknown) => void;
  const waiting = new Promise(resolve => { finish = resolve; });
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockResolvedValueOnce(null).mockReturnValueOnce(waiting);
  await setup(invoke);
  await click("Save");
  const sender = screen.getByLabelText("Filter by sender");
  sender.focus();
  await act(async () => finish({ views: [view] }));
  expect(screen.getByLabelText<HTMLSelectElement>("Saved searches").value).toBe(view.id);
  expect(document.activeElement === sender).toBe(true);
});

it("keeps an ambiguous or foreign recovery list out of the view picker", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ views: [view, different] })
    .mockResolvedValueOnce({ views: [{ ...view, account: "b" }] })
    .mockResolvedValueOnce({ views: [], selected: "missing" });
  await setup(invoke);
  await click("Save");
  await click(check);
  await click(check);
  keptInput();
  expect(invoke.mock.calls).toEqual([[list], [save], [list], [list], [list]]);
  expect(screen.queryByLabelText("Saved searches")).toBeNull();
  type("Other title");
  expect(button("Save").disabled).toBe(false);
});

it.each(["saving", "checking"])("ignores a late response after switching accounts while %s", async stage => {
  let finish!: (response: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] });
  if (stage === "checking") invoke.mockRejectedValueOnce(Error("mail_storage"));
  invoke.mockReturnValueOnce(pending).mockResolvedValue({ views: [] });
  const { app, form } = await setup(invoke);
  await click("Save");
  expect(invoke).toHaveBeenCalledTimes(stage === "checking" ? 3 : 2);
  app.rerender(form(invoke, "b"));
  await act(async () => finish(stage === "saving" ? {} : { views: [view] }));
  await click(panel);
  expect(invoke).toHaveBeenLastCalledWith({ ...list, account: "b" });
  expect(invoke).toHaveBeenCalledTimes(stage === "checking" ? 4 : 3);
  expect(screen.queryByLabelText("View name")).toBeNull();
  expect(screen.queryByText(view.name)).toBeNull();
});

it("keeps a later check active when returning to the same host and account", async () => {
  let finishOld!: (response: unknown) => void;
  let finishNew!: (response: unknown) => void;
  const old = new Promise(resolve => { finishOld = resolve; });
  const current = new Promise(resolve => { finishNew = resolve; });
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockRejectedValueOnce(Error("mail_storage"))
    .mockReturnValueOnce(old).mockResolvedValueOnce({ views: [] })
    .mockRejectedValueOnce(Error("mail_storage")).mockReturnValueOnce(current);
  const alternate = vi.fn().mockResolvedValue({ views: [] });
  const { app, form, onApply } = await setup(invoke);
  await click("Save");
  app.rerender(form(alternate));
  await click(panel);
  expect(alternate.mock.calls).toEqual([[list]]);
  expect(screen.queryByLabelText("View name")).toBeNull();
  app.rerender(form(invoke));
  await click(panel);
  await click("Save as view");
  type("Current notes");
  await click("Save");
  expect(invoke).toHaveBeenCalledTimes(6);
  await act(async () => finishOld({ views: [view] }));
  expect(field().value).toBe("Current notes");
  expect(field().disabled).toBe(true);
  expect(screen.queryByText(view.name)).toBeNull();
  const latest = { ...view, name: "Current notes", id: "new" };
  await act(async () => finishNew({ views: [latest] }));
  expect(screen.getByLabelText<HTMLSelectElement>("Saved searches").value).toBe(latest.id);
  expect(screen.getByRole("status").textContent).toContain("same name and filters");
  expect(onApply).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenCalledTimes(6);
});

it("keeps a pending name through conflicting list and row owners until a valid read-only check", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] }).mockRejectedValueOnce(Error("mail_storage"))
    .mockResolvedValueOnce({ views: [view], account: "a", accountId: "b" })
    .mockResolvedValueOnce({ views: [{ ...view, accountId: "b" }] })
    .mockResolvedValueOnce({ views: [{ ...view, account: "a", accountId: "a" }], accountId: "a" });
  const { onApply } = await setup(invoke, true);
  await click("Save");
  keptInput();
  await click(check);
  keptInput();
  await click(check);
  expect(screen.getByLabelText<HTMLSelectElement>("Saved searches").value).toBe(view.id);
  expect(invoke.mock.calls).toEqual([[list], [save], [list], [list], [list]]);
  expect(onApply).not.toHaveBeenCalled();
});
