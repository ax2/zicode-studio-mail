import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { CachedMailSearch } from "./CachedMailSearch";
import type { Invoke } from "./index";

beforeEach(() => setLocale("en"));
afterEach(cleanup);
const first = { id: "one", address: "first@example.test", provider: "gmail" };
const second = { id: "two", address: "other@example.test", provider: "alibaba" };
const filters = { sender: "Team", folder: "Archive", start: "2026-11-01", end: "2026-11-30" };
const view = { id: "key", name: "November", filters };
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const props = { current: first.id, accounts: [first, second], observedReadAccess: new Map(), splitPanes: true,
  gmail: vi.fn(async () => [{ id: "Archive", name: "Archive" }]) as Invoke };

it("saves only structured filters, reopens, renames, runs and deletes a local view", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [] })
    .mockResolvedValueOnce({ views: [view], selected: view.id })
    .mockResolvedValueOnce({ views: [view] })
    .mockResolvedValueOnce({ views: [view] })
    .mockResolvedValueOnce({ views: [{ ...view, name: "Receipts" }], selected: view.id })
    .mockResolvedValueOnce({ items: [], more: false })
    .mockResolvedValueOnce({ views: [{ ...view, name: "Receipts" }] })
    .mockResolvedValueOnce({ views: [{ ...view, name: "Receipts" }] })
    .mockResolvedValueOnce({ views: [] });
  const { unmount } = render(<CachedMailSearch {...props} invoke={invoke} />);
  await screen.findByText("Archive");
  change("Search cached mail", "private keyword");
  change("Search Gmail label", "Archive");
  click("Filters and saved searches");
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
  change("Filter by sender", "Team");
  change("From date", filters.start);
  change("Through date", filters.end);
  click("Save as view");
  expect(document.activeElement).toBe(screen.getByLabelText("View name"));
  change("View name", view.name);
  click("Save");
  await screen.findByText(view.name);
  expect(invoke).toHaveBeenLastCalledWith({ kind: "searchViews", account: first.id,
    action: { kind: "save", name: view.name, filters } });
  expect(JSON.stringify(invoke.mock.calls)).not.toContain("private keyword");
  unmount();
  render(<CachedMailSearch {...props} invoke={invoke} />);
  click("Filters and saved searches");
  await screen.findByText(view.name);
  change("Saved searches", view.id);
  click("Rename view");
  expect(document.activeElement).toBe(screen.getByLabelText("View name"));
  change("View name", "Receipts");
  click("Save");
  await screen.findByText("Receipts");
  expect(invoke).toHaveBeenLastCalledWith({ kind: "searchViews", account: first.id,
    action: { kind: "rename", name: "Receipts", id: view.id } });
  change("Search cached mail", "unrelated text");
  click("Run saved search");
  await screen.findByText("No matching cached messages.");
  expect(invoke).toHaveBeenLastCalledWith({ kind: "filteredSearch", account: first.id, filters, query: "", offset: 0 });
  click("Filters and saved searches");
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
  change("Saved searches", view.id);
  click("Delete view");
  const confirmation = screen.getByRole("button", { name: "Confirm deletion" });
  const prompt = document.getElementById(confirmation.getAttribute("aria-describedby")!);
  expect(prompt?.textContent).toContain("Receipts");
  expect(prompt?.textContent).not.toContain(view.name);
  click("Confirm deletion");
  await waitFor(() => expect(screen.queryByText("Receipts")).toBeNull());
  expect(invoke).toHaveBeenCalledTimes(9);
  expect(invoke).toHaveBeenLastCalledWith({ kind: "searchViews", account: first.id,
    action: { kind: "delete", id: view.id } });
  expect(screen.getByText("No matching cached messages.")).toBeTruthy();
});

it("previews stored conditions independently of pending input without running a search", async () => {
  const other = { id: "second", name: "Recent", filters: { sender: "", folder: "", start: filters.end, end: "" } };
  const invoke = vi.fn().mockResolvedValue({ views: [view, other] });
  const gmail = vi.fn().mockResolvedValue([{ id: "Archive", name: "Team archive" }]);
  render(<CachedMailSearch {...props} gmail={gmail} invoke={invoke} />);
  await screen.findByText("Team archive");
  change("Search cached mail", "private keyword");
  click("Filters and saved searches");
  await screen.findByText(view.name);
  change("Filter by sender", "Different sender");
  change("Saved searches", view.id);
  const preview = () => screen.getByRole("region", { name: "Saved mail filters" });
  for (const text of ["Gmail label", "Team archive", "Team", filters.start, filters.end]) {
    expect(within(preview()).getByText(text)).toBeTruthy();
  }
  expect(preview().textContent).not.toMatch(/private keyword|Different sender/);
  expect(screen.getByLabelText<HTMLInputElement>("Filter by sender").value).toBe("Different sender");
  change("Saved searches", other.id);
  expect(preview().textContent).toContain("All Gmail labels");
  expect(preview().textContent).not.toMatch(/Team|Through date/);
  change("Search scope", second.id);
  expect(screen.queryByRole("region", { name: "Saved mail filters" })).toBeNull();
  expect(invoke).toHaveBeenCalledOnce();
});

it("clears applied filters while preserving the saved view and search scope", async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ views: [view] }).mockResolvedValueOnce({ items: [], more: false })
    .mockResolvedValueOnce({ views: [view] });
  render(<CachedMailSearch {...props} invoke={invoke} />);
  await screen.findByText("Archive");
  const value = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value;
  click("Filters and saved searches");
  await screen.findByText(view.name);
  change("Saved searches", view.id);
  click("Run saved search");
  await screen.findByText("No matching cached messages.");
  click("Clear search");
  expect(document.activeElement).toBe(screen.getByLabelText("Search cached mail"));
  expect(value("Search scope")).toBe(first.id);
  expect(value("Search Gmail label")).toBe("Archive");
  click("Filters and saved searches");
  await screen.findByText(view.name);
  for (const label of ["Filter by sender", "From date", "Through date"]) expect(value(label)).toBe("");
  expect(invoke.mock.calls.map(([request]) => request.action?.kind ?? request.kind)).toEqual(["list", "filteredSearch", "list"]);
});

it("discards a late folder-only search after clearing it", async () => {
  let finish!: (result: unknown) => void;
  const invoke = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  render(<CachedMailSearch {...props} invoke={invoke as Invoke} />);
  await screen.findByText("Archive");
  change("Search Gmail label", "Archive");
  click("Search");
  expect(invoke).toHaveBeenCalledOnce();
  click("Clear search");
  await act(async () => finish({ items: [{ account: first.id, id: "old", subject: "Late result" }], more: false }));
  expect(screen.queryByText("Late result")).toBeNull();
  expect(screen.getByLabelText<HTMLSelectElement>("Search Gmail label").value).toBe("Archive");
  expect(document.activeElement).toBe(screen.getByLabelText("Search cached mail"));
});

it.each(["Search", "Starred across folders"])("clears a failed %s without a keyword", async action => {
  const invoke = vi.fn().mockRejectedValue(Error("mail_storage"));
  render(<CachedMailSearch {...props} invoke={invoke} />);
  await screen.findByText("Archive");
  change("Search Gmail label", "Archive");
  click(action);
  await screen.findByRole("alert");
  click("Clear search");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText("Retry search")).toBeNull();
  expect(invoke).toHaveBeenCalledOnce();
});

it("never replays a removed account's view against another account or all mail", async () => {
  let resolve!: (value: unknown) => void;
  const pending = new Promise(done => { resolve = done; });
  const invoke = vi.fn().mockResolvedValueOnce({ views: [view] }).mockReturnValueOnce(pending);
  const { rerender } = render(<CachedMailSearch {...props} invoke={invoke} />);
  click("Filters and saved searches");
  await screen.findByText(view.name);
  change("Saved searches", view.id);
  click("Run saved search");
  expect(invoke).toHaveBeenCalledTimes(2);
  rerender(<CachedMailSearch {...props} current={second.id} accounts={[second]} invoke={invoke} />);
  await act(async () => {
    resolve({ items: [{ account: first.id, id: "old", subject: "Retired mail" }] });
    window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: second.id }));
  });
  expect(screen.queryByText("Retired mail")).toBeNull();
  expect(screen.queryByText(/Team/)).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Search" }).disabled).toBe(true);
  expect(invoke).toHaveBeenCalledTimes(2);
  change("Search scope", "");
  expect(screen.queryByText("Filters and saved searches")).toBeNull();
});

it("explains a disabled search when filters are collapsed and returns focus to the invalid date", async () => {
  const invoke = vi.fn().mockResolvedValue({ views: [] });
  render(<CachedMailSearch {...props} invoke={invoke} />);
  await screen.findByText("Archive");
  const toggle = "Filters and saved searches";
  const search = screen.getByRole<HTMLButtonElement>("button", { name: "Search" });
  click(toggle);
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
  change("Through date", filters.start);
  expect(search.disabled).toBe(false);
  const start = screen.getByLabelText("From date");
  start.focus();
  change("From date", filters.end);
  expect(document.activeElement).toBe(start);
  const end = screen.getByLabelText("Through date");
  expect(end.getAttribute("aria-invalid")).toBe("true");
  expect(end.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  click(toggle);
  expect(screen.getByRole("alert").textContent).toContain("The end date cannot be earlier");
  expect(search.disabled).toBe(true);
  fireEvent.submit(search.form!);
  expect(invoke).toHaveBeenCalledOnce();
  click("Edit dates");
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
  expect(document.activeElement).toBe(screen.getByLabelText("Through date"));
  change("Through date", filters.end);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByLabelText("Through date").hasAttribute("aria-invalid")).toBe(false);
  expect(search.disabled).toBe(false);
  change("Through date", filters.start);
  click(toggle);
  click("Clear search");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText("Edit dates")).toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText("Search cached mail"));
});

it("does not widen a missing folder to the whole account and rejects reversed dates", async () => {
  const invoke = vi.fn().mockResolvedValue({ views: [view] });
  render(<CachedMailSearch {...props} current={second.id} invoke={invoke} />);
  click("Filters and saved searches");
  await screen.findByText(view.name);
  change("Saved searches", view.id);
  const preview = screen.getByRole("region", { name: "Saved mail filters" });
  expect(preview.textContent).toContain("IMAP folder");
  expect(preview.textContent).toContain("Archive");
  click("Run saved search");
  change("From date", filters.end);
  change("Through date", filters.start);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save as view" }).disabled).toBe(true);
  click("Search");
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ kind: "searchViews", account: second.id, action: { kind: "list" } });
});
