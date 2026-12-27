import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { CachedMailSearch } from "./CachedMailSearch";
import { MailStar, MailStars } from "./MailStars";
import type { Invoke } from "./index";

beforeEach(() => setLocale("en"));
afterEach(cleanup);
const accounts = [
  { id: "a", address: "a@example.test", provider: "alibaba" },
  { id: "g", address: "g@example.test", provider: "gmail" },
];
const imap = { id: "42", folder: "Archive", epoch: 3, revision: "pending", starred: true };
const gmail = { ...imap, folder: "", epoch: 0 };
const hit = { ...imap, account: "a", address: accounts[0].address, provider: "alibaba", sender: "test", subject: "Result" };
const googleHit = { ...hit, ...gmail, account: "g", address: accounts[1].address, provider: "gmail" };
const retry = "Star not synced · Retry";
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const control = (id: string) => within(screen.getByTestId(id));
const pressed = (id: string) => screen.getByTestId(id).querySelector(".mail-star")?.getAttribute("aria-pressed");
const ready = () => waitFor(() =>
  expect(control("archive").getByRole<HTMLButtonElement>("button", { name: "Star message" }).disabled).toBe(false));
const search = () => {
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "test" } });
  click("Search");
};
function pause() {
  let finish!: (result: unknown) => void;
  const waiting = new Promise(resolve => { finish = resolve; });
  return { waiting, finish: (result: unknown) => act(async () => finish(result)) };
}
function app(local: Invoke, items = [hit], remote = vi.fn()) {
  const invoke = vi.fn().mockResolvedValue({ items, more: false });
  return <MailStars local={local} alibaba={remote} gmail={remote} accounts={accounts}>
    <div data-testid="archive"><MailStar subject="Archive" message={{ accountId: "a", folder: "Archive", uid: 42, uidValidity: 3 }} /></div>
    <div data-testid="inbox"><MailStar subject="Inbox" message={{ accountId: "a", folder: "INBOX", uid: 42, uidValidity: 3 }} /></div>
    <div data-testid="old"><MailStar subject="Old" message={{ accountId: "a", folder: "Archive", uid: 42, uidValidity: 2 }} /></div>
    <div data-testid="gmail"><MailStar subject="Gmail" message={{ accountId: "g", id: "42" }} /></div>
    <CachedMailSearch current="a" accounts={accounts} observedReadAccess={new Map()} invoke={invoke} />
  </MailStars>;
}

it("adopts an opposite choice in an idle window and retries only its latest revision", async () => {
  const local = vi.fn().mockResolvedValueOnce([imap]).mockResolvedValueOnce([])
    .mockResolvedValue([{ ...imap, starred: false, revision: "cancelled" }]);
  const remote = vi.fn().mockResolvedValueOnce({ enabled: true, configured: true })
    .mockResolvedValue({ completed: [42], incomplete: [], unknown: [] });
  render(app(local, [{ ...hit, starred: false }], remote));
  await screen.findByText(retry);
  click("Unsynced stars");
  await screen.findByText("Result");
  expect(pressed("archive")).toBe("false");
  expect(screen.queryByRole("button", { name: "Remove star" })).toBeNull();
  expect(screen.getAllByText(retry)).toHaveLength(2);
  expect(local.mock.calls.map(([r]) => [r.account, r.action.kind])).toEqual([["a", "list"], ["g", "list"], ["a", "list"]]);
  expect(remote).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(control("archive").getByText(retry)); });
  expect(remote).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "setStar", starred: false, folder: "Archive" }));
  expect(local).toHaveBeenCalledWith({ kind: "stars", account: "a", action: { kind: "confirm", revision: "cancelled" } });
});

it("retires a cleared revision even when no hits remain and leaves other accounts intact", async () => {
  const local = vi.fn().mockResolvedValueOnce([imap]).mockResolvedValueOnce([gmail]).mockResolvedValue([]);
  render(app(local, []));
  await screen.findAllByText(retry);
  click("Starred across folders");
  await screen.findByText("No matching cached messages.");
  expect(pressed("archive")).toBe("false");
  expect(pressed("gmail")).toBe("true");
  expect(screen.getAllByText(retry)).toHaveLength(1);
});

it("reads each represented account once for a cross-account search and keeps folder and epoch distinct", async () => {
  const local = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([])
    .mockImplementation(async ({ account }) => account === "a" ? [imap] : [gmail]);
  render(app(local, [hit, { ...hit, id: "77", starred: false }, googleHit]));
  await ready();
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  search();
  await screen.findAllByText("Result");
  expect(["archive", "inbox", "old", "gmail"].map(pressed)).toEqual(["true", "false", "false", "true"]);
  expect(screen.getAllByText(retry)).toHaveLength(4);
  expect(local.mock.calls.map(([r]) => r.account).sort()).toEqual(["a", "a", "g", "g"]);
});

it("keeps the last known choice on an invalid snapshot and offers a safe local reload", async () => {
  const local = vi.fn().mockResolvedValueOnce([imap]).mockResolvedValueOnce([]).mockResolvedValueOnce([imap, imap]).mockResolvedValue([]);
  render(app(local));
  await screen.findByText(retry);
  search();
  await screen.findByText("Result");
  expect(pressed("archive")).toBe("true");
  const previous = control("archive");
  expect(previous.getByRole<HTMLButtonElement>("button", { name: retry }).disabled).toBe(true);
  expect(previous.getByRole<HTMLButtonElement>("button", { name: "Remove star" }).disabled).toBe(true);
  await act(async () => { fireEvent.click(previous.getByText("Reload stars")); });
  expect(pressed("archive")).toBe("false");
  expect(screen.queryByText(retry)).toBeNull();
  expect(local.mock.calls.every(([r]) => r.action.kind === "list")).toBe(true);
});

it.each(["new search", "new profile"])("ignores a slow snapshot after a %s", async mode => {
  const held = pause();
  const local = vi.fn().mockResolvedValueOnce([imap]).mockResolvedValueOnce([]).mockReturnValueOnce(held.waiting).mockResolvedValue([]);
  const first = render(app(local));
  await screen.findByText(retry);
  search();
  await screen.findByText("Result");
  expect(local).toHaveBeenCalledTimes(3);
  expect(control("archive").getByRole<HTMLButtonElement>("button", { name: retry }).disabled).toBe(true);
  if (mode === "new search") await act(async () => { click("Search"); });
  else first.rerender(app(vi.fn().mockResolvedValue([])));
  await held.finish([imap]);
  expect(pressed("archive")).toBe("false");
  expect(screen.queryByText(retry)).toBeNull();
});

it("does not replace an in-flight edit even when its older snapshot arrives last", async () => {
  const staged = pause();
  const held = pause();
  const local = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockReturnValueOnce(staged.waiting)
    .mockReturnValueOnce(held.waiting);
  render(app(local));
  await ready();
  fireEvent.click(control("archive").getByRole("button", { name: "Star message" }));
  search();
  await screen.findByText("Result");
  expect(local).toHaveBeenCalledTimes(4);
  await staged.finish({ revision: "new-write" });
  await held.finish([]);
  expect(pressed("archive")).toBe("true");
  expect(screen.getAllByText(retry)).toHaveLength(2);
});
