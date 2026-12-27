import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { MailStar, MailStars } from "./MailStars";
import { CachedMailSearch } from "./CachedMailSearch";
import type { Invoke } from "./index";

beforeEach(() => setLocale("en"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const accounts = [{ id: "g", provider: "gmail", address: "one@example.test" },
  { id: "a", provider: "alibaba", address: "two@example.test" }];
const message = { accountId: "g", id: "42" };
const imap = { accountId: "a", folder: "Archive", uidValidity: 8, uid: 42 };
const buttons = (name: string) => screen.getAllByRole<HTMLButtonElement>("button", { name });
const click = (name: string) => fireEvent.click(buttons(name)[0]);

function stagedStore(revision: string) {
  let rows: object[] = [];
  return vi.fn(async ({ action }) => {
    if (action.kind === "list") return rows;
    if (action.kind !== "stage") throw Error("Unexpected local operation");
    rows = [{ ...action, revision }];
    return { revision };
  });
}

it("persists an offline intent shared by the list and reader, and retries only once after reopening", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  let rows: object[] = [];
  const local = vi.fn(async ({ action }) => {
    if (action.kind === "list") return rows;
    if (action.kind === "stage") {
      rows = [{ ...action, revision: "r" }];
      return { revision: "r" };
    }
    if (action.kind === "confirm") { rows = []; return { confirmed: true }; }
  });
  const gmail = vi.fn(async ({ kind }) => kind === "status" ? { connected: true, modify: true }
    : { completed: ["42"], incomplete: [], unknown: [], error: null });
  const element = <MailStars local={local as Invoke} gmail={gmail as Invoke} accounts={accounts}>
    <MailStar message={message} subject="List" /><MailStar message={message} subject="Reader" />
  </MailStars>;
  const first = render(element);
  await waitFor(() => expect(buttons("Star message")[0].disabled).toBe(false));
  click("Star message");
  await waitFor(() => expect(buttons("Star not synced · Retry")).toHaveLength(2));
  expect(gmail).not.toHaveBeenCalled();
  expect(local).toHaveBeenLastCalledWith({ kind: "stars", account: "g", action:
    { kind: "stage", id: "42", epoch: 0, folder: "", starred: true } });
  first.unmount();
  online.mockReturnValue(true);
  render(element);
  await waitFor(() => expect(buttons("Remove star")).toHaveLength(2));
  expect(gmail).not.toHaveBeenCalled();
  const retry = buttons("Star not synced · Retry");
  fireEvent.click(retry[0]);
  fireEvent.click(retry[1]);
  await waitFor(() => expect(screen.queryByText("Star not synced · Retry")).toBeNull());
  expect(gmail).toHaveBeenCalledTimes(2);
  expect(gmail).toHaveBeenLastCalledWith({ kind: "modifyMessages", accountId: "g", ids: ["42"],
    addLabels: ["STARRED"], removeLabels: [] });
  fireEvent.click(buttons("Remove star")[1]);
  await waitFor(() => expect(buttons("Star message")[1].disabled).toBe(false));
  expect(gmail).toHaveBeenLastCalledWith({ kind: "modifyMessages", accountId: "g", ids: ["42"],
    addLabels: [], removeLabels: ["STARRED"] });
});

it("isolates IMAP folders, UID validity and account; uncertain receipts remain retryable", async () => {
  const local = stagedStore("pending");
  const remote = vi.fn(async ({ kind }) => kind === "credentialStatus" ? { enabled: true, configured: true }
    : { completed: [], unknown: [42], incomplete: [], error: "mail_management_failed" });
  render(<MailStars local={local as Invoke} alibaba={remote as Invoke} accounts={accounts}>
    <MailStar message={imap} subject="Current" />
    <MailStar message={{ ...imap, folder: "INBOX" }} subject="Other folder" />
    <MailStar message={{ ...imap, uidValidity: 7 }} subject="Old epoch" />
    <MailStar message={message} subject="Other account" />
  </MailStars>);
  await waitFor(() => expect(buttons("Star message")[0].disabled).toBe(false));
  click("Star message");
  await screen.findByText("Star not synced · Retry");
  expect(buttons("Remove star")).toHaveLength(1);
  expect(buttons("Star message")).toHaveLength(3);
  expect(remote).toHaveBeenLastCalledWith({ kind: "setStar", ...imap, starred: true });
  expect(local.mock.calls.map(([r]) => [r.account, r.action.kind])).toEqual([
    ["a", "list"], ["g", "list"], ["a", "stage"], ["a", "list"], ["a", "list"],
  ]);
  expect(local).toHaveBeenCalledWith({ kind: "stars", account: "a",
    action: { kind: "stage", folder: "Archive", epoch: 8, id: "42", starred: true } });
});

it("adopts an offline cancellation that superseded a retry during authorization", async () => {
  let pending = { id: "42", folder: "", epoch: 0, starred: true, revision: "original" };
  let cleared = false;
  const local = vi.fn(async ({ action }) => {
    if (action.kind === "list") return cleared ? [] : [pending];
    cleared = action.kind === "confirm" && action.revision === pending.revision;
    return { confirmed: cleared };
  });
  let authorize!: () => void;
  const grant = new Promise(resolve => { authorize = () => resolve({ connected: true, modify: true }); });
  const gmail = vi.fn(async ({ kind }) => kind === "status" ? grant
    : { completed: ["42"], incomplete: [], unknown: [], error: null });
  render(<MailStars accounts={accounts} local={local as Invoke} gmail={gmail as Invoke}>
    <MailStar subject="Current" message={message} />
  </MailStars>);
  fireEvent.click(await screen.findByText("Star not synced · Retry"));
  await waitFor(() => expect(gmail).toHaveBeenCalledTimes(1));
  pending = { ...pending, revision: "cancel", starred: false };
  await act(async () => authorize());
  expect(gmail).toHaveBeenCalledTimes(1);
  expect(buttons("Star message")[0].disabled).toBe(false);
  click("Star not synced · Retry");
  await waitFor(() => expect(screen.queryByText("Star not synced · Retry")).toBeNull());
  expect(gmail).toHaveBeenLastCalledWith({ kind: "modifyMessages", accountId: "g", ids: ["42"],
    addLabels: [], removeLabels: ["STARRED"] });
  expect(local).toHaveBeenCalledWith({ kind: "stars", account: "g", action: { kind: "confirm", revision: "cancel" } });
  expect(local.mock.calls.map(([r]) => r.action.kind)).toEqual(["list", "list", "list", "confirm", "list"]);
});

it("drops a retry already cleared elsewhere without writing or confirming again", async () => {
  const row = { id: "42", folder: "", epoch: 0, starred: true, revision: "old" };
  const local = vi.fn().mockResolvedValueOnce([row]).mockResolvedValue([]);
  const gmail = vi.fn(async () => ({ connected: true, modify: true }));
  render(<MailStars accounts={accounts} local={local as Invoke} gmail={gmail as Invoke}>
    <MailStar subject="Current" message={message} starred />
  </MailStars>);
  fireEvent.click(await screen.findByText("Star not synced · Retry"));
  await waitFor(() => expect(buttons("Remove star")[0].disabled).toBe(false));
  expect(screen.queryByText("Star not synced · Retry")).toBeNull();
  expect(gmail).toHaveBeenCalledTimes(1);
  expect(gmail).toHaveBeenCalledWith({ kind: "status", accountId: "g" });
  expect(local.mock.calls.map(([request]) => request.action.kind)).toEqual(["list", "list"]);
});

it.each([false, true])("loads the replacement profile even with matching message IDs (late list: %s)", async late => {
  const row = { id: "42", folder: "", epoch: 0, starred: true, revision: "old" };
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  const old = vi.fn(async () => late ? pending : [row]);
  const replacement = vi.fn().mockResolvedValue([]);
  const stars = (local: Invoke) => <MailStars accounts={accounts} local={local}>
    <MailStar subject="Same message" message={message} />
  </MailStars>;
  const app = render(stars(old as Invoke));
  if (!late) await screen.findByText("Star not synced · Retry");
  app.rerender(stars(replacement));
  await act(async () => finish([row]));
  expect(replacement).toHaveBeenCalledExactlyOnceWith({ kind: "stars", account: "g", action: { kind: "list" } });
  expect(buttons("Star message")[0].disabled).toBe(false);
  expect(screen.queryByText("Star not synced · Retry")).toBeNull();
});

it.each(["unmount", "replace local", "replace transport"])("stops a star write after %s during authorization", async action => {
  let finish!: (grant: unknown) => void;
  const remote = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const local = vi.fn(async ({ action }) => action.kind === "stage" ? { revision: "staged" } : []);
  const stars = (store: Invoke, transport: Invoke) => <MailStars accounts={accounts} local={store} alibaba={transport}>
    <MailStar message={imap} subject="Archive" />
  </MailStars>;
  const app = render(stars(local as Invoke, remote as Invoke));
  await waitFor(() => expect(buttons("Star message")[0].disabled).toBe(false));
  click("Star message");
  await waitFor(() => expect(remote).toHaveBeenCalledOnce());
  if (action === "unmount") app.unmount();
  else if (action === "replace local") app.rerender(stars(vi.fn().mockResolvedValue([]), remote as Invoke));
  else app.rerender(stars(local as Invoke, vi.fn()));
  await act(async () => finish({ enabled: true, configured: true }));
  expect(remote).toHaveBeenCalledOnce();
  if (action === "replace transport") expect(screen.getByText("Star not synced · Retry")).toBeTruthy();
});

it("does not confirm or broadcast an old receipt into the replacement profile", async () => {
  const updated = vi.fn();
  window.addEventListener("studio-mail-stars-updated", updated);
  try {
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    const remote = vi.fn(async ({ kind }) => kind === "status" ? { connected: true, modify: true } : pending);
    const old = stagedStore("original");
    const replacement = vi.fn().mockResolvedValue([]);
    const stars = (local: Invoke) => <MailStars accounts={accounts} local={local} gmail={remote as Invoke}>
      <MailStar subject="Shared" message={message} />
    </MailStars>;
    const app = render(stars(old as Invoke));
    await waitFor(() => expect(buttons("Star message")[0].disabled).toBe(false));
    click("Star message");
    await waitFor(() => expect(remote).toHaveBeenCalledTimes(2));
    app.rerender(stars(replacement));
    await act(async () => finish({ completed: ["42"], incomplete: [], unknown: [] }));
    expect(old.mock.calls.map(([r]) => r.action.kind)).toEqual(["list", "stage", "list"]);
    expect(replacement).toHaveBeenCalledOnce();
    expect(buttons("Star message")[0].disabled).toBe(false);
    expect(updated).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("studio-mail-stars-updated", updated);
  }
});

it("does not send a write when the account disappears during authorization", async () => {
  let resolve!: (grant: object) => void;
  const remote = vi.fn(() => new Promise(done => { resolve = done; }));
  const local = vi.fn(async ({ action }) => action.kind === "stage" ? { revision: "staged" } : []);
  const renderStars = (active: typeof accounts) => <MailStars accounts={active} local={local as Invoke} gmail={remote as Invoke}>
    {active.length ? <MailStar subject="Current" message={message} /> : null}
  </MailStars>;
  const { rerender } = render(renderStars(accounts));
  await waitFor(() => expect(buttons("Star message")[0].disabled).toBe(false));
  click("Star message");
  await waitFor(() => expect(remote).toHaveBeenCalledTimes(1));
  rerender(renderStars([]));
  await act(async () => resolve({ connected: true, modify: true }));
  expect(remote).toHaveBeenCalledTimes(1);
});

it("filters all folders only for the selected account and never broadens to all mail", async () => {
  const invoke = vi.fn(async () => ({ items: [], more: false }));
  render(<CachedMailSearch current="a" accounts={accounts} observedReadAccess={new Map()} invoke={invoke as Invoke} />);
  fireEvent.change(screen.getByLabelText("Search IMAP folder"), { target: { value: "INBOX" } });
  click("Starred across folders");
  await screen.findByText("No matching cached messages.");
  expect(invoke).toHaveBeenLastCalledWith({ kind: "starredSearch", account: "a", pending: false, offset: 0 });
  click("Unsynced stars");
  await screen.findByText("No matching cached messages.");
  expect(invoke).toHaveBeenLastCalledWith({ kind: "starredSearch", account: "a", pending: true, offset: 0 });
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  expect(screen.queryByText("Unsynced stars")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(2);
});
