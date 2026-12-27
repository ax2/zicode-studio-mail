import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

afterEach(cleanup);

function setup(provider: "gmail" | "alibaba") {
  setLocale("en");
  const gmail = provider === "gmail";
  const account = { id: "a", address: "test@example.test", provider };
  const rows = [1, 2].map(uid => ({ id: String(uid), uid, subject: "Invoice " + uid,
    unread: true, sender: "Team", from: "Team", snippet: "", date: "" }));
  const hit = { ...rows[0], provider, account: "a", address: account.address, epoch: gmail ? null : 8 };
  const stars: string[] = [];
  let staged: object[] = [];
  let valid = false;
  const local = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "accounts") return [account];
    if (r.kind === "search") return { items: [hit], more: false };
    if (r.kind !== "stars") return [];
    const action = r.action as { kind: string };
    stars.push(action.kind);
    if (action.kind === "list") return staged;
    if (action.kind === "stage") {
      staged = [{ ...action, revision: "pending" }];
      return { revision: "pending" };
    }
    staged = [];
    return { confirmed: true };
  });
  const writes: string[] = [];
  const remote = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "status") return { connected: true, modify: true, read: true };
    if (r.kind === "credentialStatus") return { enabled: true, configured: true };
    if (r.kind === "cachedFolders" || r.kind === "cachedLabels") return [];
    if (r.kind === "cachedPage" || r.kind === "list" || r.kind === "sync") {
      return gmail ? { items: rows, nextCursor: null } : { uidValidity: 8, messages: rows, next: null };
    }
    if (r.kind === "cachedBody") return { plainText: "Text", text: "Text", summary: rows[0] };
    if (r.kind === "modifyMessages" || r.kind === "setRead" || r.kind === "setStar") {
      writes.push(r.kind);
      const ids = r.ids ?? r.uids ?? [r.uid];
      const completed = valid ? ids : gmail ? "21" : [1, 2, 3];
      return { completed, incomplete: [], unknown: [] };
    }
    throw Error("Unexpected operation");
  });
  render(<Mail invoke={local as Invoke} gmailTransport={remote as Invoke} transport={remote as Invoke} />);
  return { stars, writes, remote, accept: () => { valid = true; } };
}

it.each(["gmail", "alibaba"] as const)("refreshes a %s batch without falsely marking either row read", async provider => {
  const { remote, writes } = setup(provider);
  for (const n of [1, 2]) fireEvent.click(await screen.findByRole("checkbox", { name: "Select message: Invoice " + n }));
  const batch = within(screen.getByRole("region", { name: "Selected messages: 2" }));
  fireEvent.click(batch.getByRole("button", { name: "Mark as read" }));
  const notice = await screen.findByText("The mail action could not be confirmed. Check the refreshed list before retrying.");
  expect(notice.closest(".mail-inbox-frame")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /Invoice .*Unread/ })).toHaveLength(2);
  expect(writes).toEqual([provider === "gmail" ? "modifyMessages" : "setRead"]);
  expect(remote.mock.calls.filter(([r]) => r.kind === "list" || r.kind === "sync")).toHaveLength(1);
});

it.each(["gmail", "alibaba"] as const)("keeps %s search unread and star pending until a confirmed manual retry", async provider => {
  const { stars, writes, accept } = setup(provider);
  const first = await screen.findByRole("button", { name: /Invoice 1.*Unread/ });
  const row = within(first.closest("li")!);
  await waitFor(() => expect(row.getByRole<HTMLButtonElement>("button", { name: "Star message" }).disabled).toBe(false));
  expect(stars).toEqual(["list"]);
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "Invoice" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  const search = within(screen.getByRole("group", { name: "Search cached inboxes" }));
  fireEvent.click(await search.findByRole("button", { name: /Invoice 1/ }));
  const reader = within(await screen.findByRole("article", { name: "Cached message" }));
  const click = async (name: string) => {
    const button = await reader.findByRole("button", { name });
    await act(async () => { fireEvent.click(button); });
  };
  await waitFor(() => expect(reader.getByRole<HTMLButtonElement>("button", { name: "Star message" }).disabled).toBe(false));
  expect(stars).toEqual(["list", "list"]);
  expect(writes).toHaveLength(0);
  await click("Mark as read");
  expect(reader.getByRole("alert").textContent).toMatch(/could not be confirmed/);
  expect(reader.getByText("Unread")).toBeTruthy();
  await click("Star message");
  expect(stars).toEqual(["list", "list", "stage", "list", "list"]);
  expect(writes).toHaveLength(2);
  accept();
  await click("Star not synced · Retry");
  await waitFor(() => expect(stars).toEqual(["list", "list", "stage", "list", "list", "list", "confirm", "list"]));
  await click("Mark as read");
  expect(reader.getByText("Read")).toBeTruthy();
  expect(reader.queryByRole("alert")).toBeNull();
  expect(writes).toHaveLength(4);
});
