import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import type { Invoke } from "./index";
import { MailStar, MailStars } from "./MailStars";
import { useRefreshMailStars } from "./mail-star-snapshots";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const accounts = [{ id: "a", provider: "alibaba" }, { id: "g", provider: "gmail" }];
const archive = { accountId: "a", uid: 42, uidValidity: 8, folder: "Archive" };
const row = { id: "42", folder: "Archive", epoch: 8, starred: true, revision: "new" };
const gmail = { ...row, folder: "", epoch: 0 };
const retry = "Star not synced · Retry";
const check = "Check local star";
const control = (slot: string) => within(screen.getByTestId(slot));
const star = (slot: string) => screen.getByTestId(slot).querySelector<HTMLButtonElement>(".mail-star")!;
const pressed = (slot: string) => star(slot).getAttribute("aria-pressed");
const click = (node: HTMLElement) => act(async () => { fireEvent.click(node); });
function Refresh() {
  const refresh = useRefreshMailStars();
  return <button type="button" onClick={() => refresh?.(["a"])}>Refresh</button>;
}
function app(local: Invoke, remote: Invoke, active = accounts) {
  return <MailStars local={local} alibaba={remote} gmail={remote} accounts={active}>
    <Refresh />
    {active.includes(accounts[0]) && <>
      <div data-testid="list"><MailStar subject="Subject" message={archive} /></div>
      <div data-testid="reader"><MailStar subject="Subject" message={archive} /></div>
      <div data-testid="inbox"><MailStar subject="Inbox" message={{ ...archive, folder: "INBOX" }} /></div>
      <div data-testid="older"><MailStar subject="Older" message={{ ...archive, uidValidity: 7 }} /></div>
    </>}
    <div data-testid="gmail"><MailStar subject="Gmail" message={{ accountId: "g", id: "42" }} /></div>
  </MailStars>;
}
const ready = () => waitFor(() => expect(star("list").disabled || star("gmail").disabled).toBe(false));
const store = (initial: object[] = []) => vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce([]);
const actions = (local: ReturnType<typeof vi.fn>) => local.mock.calls.slice(2).map(([r]) => [r.account, r.action.kind]);

it.each([null, {}, { revision: " " }, { revision: 9 }])("recovers a local Gmail star after invalid stage reply %j", async reply => {
  const local = store().mockResolvedValueOnce(reply).mockResolvedValue([gmail]);
  const remote = vi.fn();
  render(app(local, remote));
  await ready();
  await click(star("gmail"));
  expect(pressed("gmail")).toBe("true");
  expect(pressed("list")).toBe("false");
  expect(control("gmail").getByText(retry)).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(actions(local)).toEqual([["g", "stage"], ["g", "list"]]);
  expect(remote).not.toHaveBeenCalled();
});

it("recovers a lost cancellation in both views and retries only the verified revision on request", async () => {
  const saved = { ...row, starred: false };
  const local = store([{ ...row, revision: "old" }]).mockRejectedValueOnce(Error("lost"))
    .mockResolvedValueOnce([saved]).mockResolvedValueOnce([saved]).mockResolvedValueOnce({ confirmed: true }).mockResolvedValue([]);
  const remote = vi.fn().mockResolvedValueOnce({ enabled: true, configured: true })
    .mockResolvedValue({ completed: [42], unknown: [], incomplete: [] });
  render(app(local, remote));
  await ready();
  await click(star("reader"));
  expect(["list", "reader"].map(pressed)).toEqual(["false", "false"]);
  expect(screen.getAllByText(retry)).toHaveLength(2);
  expect(actions(local)).toEqual([["a", "stage"], ["a", "list"]]);
  expect(remote).not.toHaveBeenCalled();
  await click(control("list").getByText(retry));
  expect(remote).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "setStar", starred: false, folder: "Archive" }));
  expect(local).toHaveBeenCalledWith({ kind: "stars", account: "a", action: { kind: "confirm", revision: "new" } });
  expect(screen.queryByText(retry)).toBeNull();
});

it("keeps the original choice when no write is found, ignoring reused ids in another folder and epoch", async () => {
  const local = store().mockRejectedValueOnce(Error("unavailable")).mockResolvedValue([{ ...row, folder: "INBOX" }, { ...row, epoch: 7 }]);
  const remote = vi.fn();
  render(app(local, remote));
  await ready();
  await click(star("list"));
  expect(actions(local)).toEqual([["a", "stage"], ["a", "list"]]);
  expect(pressed("list")).toBe("false");
  expect(star("reader").disabled).toBe(false);
  expect(screen.getAllByText("Could not save star on this device.")).toHaveLength(2);
  expect(screen.queryByText(retry)).toBeNull();
  expect(remote).not.toHaveBeenCalled();
});

it("shows a later opposite choice without sending it or claiming the original change was saved", async () => {
  const local = store().mockRejectedValueOnce(Error("lost")).mockResolvedValue([{ ...row, starred: false }]);
  const remote = vi.fn();
  render(app(local, remote));
  await ready();
  await click(star("list"));
  expect(pressed("reader")).toBe("false");
  expect(screen.getAllByText(retry)).toHaveLength(2);
  expect(screen.getAllByText("A different star choice is saved on this device.")).toHaveLength(2);
  expect(remote).not.toHaveBeenCalled();
});

it.each(["failed", "duplicate", "wrong account"])("blocks only that message after a %s check and offers a read-only retry", async issue => {
  const local = store([{ ...row, revision: "old" }]).mockRejectedValueOnce(Error("lost"));
  if (issue === "failed") local.mockRejectedValueOnce(Error("offline"));
  else local.mockResolvedValueOnce(issue === "duplicate" ? [row, row] : [{ ...row, account: "g" }]);
  const remote = vi.fn();
  render(app(local, remote));
  await ready();
  await click(star("list"));
  expect(pressed("reader")).toBe("true");
  expect(["list", "reader", "inbox", "older", "gmail"].map(slot => star(slot).disabled)).toEqual([true, true, false, false, false]);
  expect(screen.queryByText(retry)).toBeNull();
  local.mockRejectedValueOnce(Error("unavailable")).mockResolvedValue([{ ...row, starred: false }]);
  await click(control("reader").getByText(check));
  expect(screen.getAllByRole("alert")).toHaveLength(2);
  const button = control("list").getByText(check);
  button.focus();
  await act(async () => { fireEvent.click(button); fireEvent.click(control("reader").getByText(check)); });
  expect(actions(local)).toEqual([["a", "stage"], ["a", "list"], ["a", "list"], ["a", "list"]]);
  expect(pressed("reader")).toBe("false");
  expect(document.activeElement).toBe(star("list"));
  expect(screen.queryByText(check)).toBeNull();
  expect(screen.getAllByText(retry)).toHaveLength(2);
  expect(remote).not.toHaveBeenCalled();
});

it("unlocks a verified empty queue on an explicit account refresh", async () => {
  const local = store().mockRejectedValueOnce(Error("lost")).mockResolvedValueOnce(null).mockResolvedValue([]);
  render(app(local, vi.fn()));
  await ready();
  await click(star("list"));
  expect(star("list").disabled).toBe(true);
  await click(screen.getByText("Refresh"));
  expect(star("list").disabled).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(actions(local)).toEqual([["a", "stage"], ["a", "list"], ["a", "list"]]);
});

it.each(["unmount", "new profile", "removed account"])("discards a late local read after %s", async mode => {
  let finish!: (value: unknown) => void;
  const held = new Promise(resolve => { finish = resolve; });
  const local = store().mockRejectedValueOnce(Error("lost")).mockReturnValueOnce(held).mockResolvedValue([]);
  const remote = vi.fn();
  const updated = vi.fn();
  const screenView = render(app(local, remote));
  await ready();
  await click(star("list"));
  expect(actions(local)).toEqual([["a", "stage"], ["a", "list"]]);
  window.addEventListener("studio-mail-stars-updated", updated);
  try {
    if (mode === "unmount") screenView.unmount();
    if (mode === "new profile") screenView.rerender(app(vi.fn().mockResolvedValue([]), remote));
    if (mode === "removed account") {
      screenView.rerender(app(local, remote, accounts.slice(1)));
      screenView.rerender(app(local, remote));
    }
    await act(async () => finish([row]));
    if (mode !== "unmount") {
      expect(pressed("list")).toBe("false");
      expect(star("list").disabled).toBe(false);
    }
    expect(updated).not.toHaveBeenCalled();
    expect(remote).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("studio-mail-stars-updated", updated);
  }
});
