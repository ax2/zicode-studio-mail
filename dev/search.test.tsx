import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { CachedMailSearch } from "../src/CachedMailSearch";
import type { Invoke } from "../src";
import { accounts, provider, withSamples } from "./fixtures";
import { memoryMail } from "./memory";

afterEach(cleanup);

it("excludes removed sample accounts from both scoped and all-account searches", async () => {
  const local = withSamples(async <T,>() => accounts.filter(row => row.id !== "demo-a") as T);
  const filters = { folder: "Archive", sender: "", start: "", end: "" };
  await expect(local({ kind: "filteredSearch", account: "demo-a", filters })).rejects.toThrow("mail_account_not_found");
  expect(await local({ kind: "search", account: null, query: "Archived note" })).toEqual({ items: [], more: false });
});

it("reopens, renames and removes a saved search without storing the keyword or losing mail", async () => {
  setLocale("en");
  const local = withSamples(memoryMail());
  const app = <CachedMailSearch splitPanes current="demo-a" accounts={accounts} observedReadAccess={new Map()}
    invoke={local} alibaba={provider(false)} />;
  const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const panel = "Filters and saved searches";
  const first = render(app);
  await screen.findByText("Archive");
  change("Search IMAP folder", "Archive");
  change("Search cached mail", "Excluded keyword");
  click(panel);
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
  change("Filter by sender", "Lin");
  click("Save as view");
  change("View name", "Reports");
  click("Save");
  const option = await screen.findByRole<HTMLOptionElement>("option", { name: "Reports" });
  const id = option.value;
  const list = (account: string) => local({ kind: "searchViews", account, action: { kind: "list" } });
  expect(await list("demo-a")).toEqual({ supportsExpectedName: true, selected: null, views: [{ id, name: "Reports",
    filters: { sender: "Lin", folder: "Archive", start: "", end: "" } }] });
  expect(await list("demo-g")).toEqual({ supportsExpectedName: true, selected: null, views: [] });
  await expect(local({ kind: "searchViews", account: "demo-a", action: {
    kind: "save", name: " Reports ", filters: { folder: "Archive", sender: "", start: "", end: "" },
  } })).rejects.toThrow("mail_view_duplicate");
  await expect(local({ kind: "searchViews", account: "demo-g", action: { kind: "delete", id } })).rejects.toThrow();
  first.unmount();
  render(app);
  await screen.findByText("Archive");
  click(panel);
  await screen.findByText("Reports");
  change("Saved searches", id);
  click("Rename view");
  change("View name", "Team reports");
  click("Save");
  await screen.findByText("Team reports");
  for (const action of [{ kind: "rename", name: "My notes" }, { kind: "delete" }]) {
    await expect(local({ kind: "searchViews", account: "demo-a", action: { ...action, id, expectedName: "Reports" } }))
      .rejects.toThrow("mail_view_changed");
  }
  expect(await list("demo-a")).toMatchObject({ views: [{ id, name: "Team reports" }] });
  click("Run saved search");
  await screen.findByText("Archived note");
  click(panel);
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
  change("Saved searches", id);
  click("Delete view");
  click("Confirm deletion");
  await waitFor(() => expect(screen.queryByLabelText("Saved searches")).toBeNull());
  expect(await list("demo-a")).toEqual({ supportsExpectedName: true, selected: null, views: [] });
  click("Search");
  await screen.findByText("Archived note");
});

it.each(accounts)("rechecks the submitted view without replacing later $provider search edits", async account => {
  setLocale("en");
  const local = withSamples(memoryMail());
  const requests: unknown[] = [];
  const invoke: Invoke = async <T,>(request: Record<string, unknown>) => {
    requests.push(request);
    const result = await local<T>(request);
    // The save commits, then both its receipt and the first read-back are lost.
    if (requests.length === 2 || requests.length === 3) throw Error("mail_storage");
    return result;
  };
  render(<CachedMailSearch splitPanes current={account.id} accounts={accounts} observedReadAccess={new Map()}
    invoke={invoke} gmail={provider(true)} alibaba={provider(false)} />);
  const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  change("Search cached mail", "Private keyword");
  click("Filters and saved searches");
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
  change("Filter by sender", "Lin");
  click("Save as view");
  change("View name", "Reports");
  click("Save");
  const check = await screen.findByRole<HTMLButtonElement>("button", { name: "Check saved view" });
  change("Filter by sender", account.provider === "gmail" ? "" : "Kim");
  expect(check.disabled).toBe(false);
  fireEvent.keyDown(screen.getByLabelText("View name"), { key: "Enter" });
  await screen.findByText("Lin");
  const list = { kind: "searchViews", account: account.id, action: { kind: "list" } };
  const filters = { sender: "Lin", folder: "", start: "", end: "" };
  expect(requests).toEqual([list, { ...list, action: { kind: "save", name: "Reports", filters } }, list, list]);
  expect(screen.getByLabelText<HTMLInputElement>("Search cached mail").value).toBe("Private keyword");
  expect(screen.getByLabelText<HTMLInputElement>("Filter by sender").value).toBe(account.provider === "gmail" ? "" : "Kim");
});

it.each(accounts)("clears combined filters and searches again within $provider", async account => {
  setLocale("en");
  const imap = account.provider === "alibaba";
  render(<CachedMailSearch splitPanes current={account.id} accounts={accounts} observedReadAccess={new Map()}
    invoke={withSamples(memoryMail())} gmail={provider(true)} alibaba={provider(false)} />);
  const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  if (imap) await screen.findByText("Archive");
  change(imap ? "Search IMAP folder" : "Search Gmail label", imap ? "Archive" : "INBOX");
  click("Filters and saved searches");
  change("Filter by sender", " LIN@ ");
  change("From date", "2026-12-21");
  change("Through date", "2026-12-21");
  click("Search");
  await screen.findByText(imap ? "Archived note" : "Editorial calendar");
  expect(screen.queryByText(imap ? "Editorial calendar" : "Archived note")).toBeNull();
  change("Search cached mail", "设计");
  click("Search");
  await screen.findByText("No matching cached messages.");
  click("Clear search");
  expect(screen.queryByText("No matching cached messages.")).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>("Search cached mail").value).toBe("");
  if (imap) {
    expect(screen.getByLabelText<HTMLSelectElement>("Search IMAP folder").value).toBe("Archive");
    change("Search IMAP folder", "");
  }
  change("Search cached mail", "设计");
  click("Search");
  await screen.findByText("设计评审安排");
  expect(screen.getByRole("button", { name: /设计评审安排/ }).textContent).toContain(account.address);
});
