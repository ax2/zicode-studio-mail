import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Mail, type Invoke } from "./index";

const original = { id: "a", revision: 4, subject: "Draft A", recipient: "reader@example.test", body: "Original" };
const other = { ...original, id: "b", subject: "Draft B" };
const review = "Review before sending";
const confirm = "Confirm and send email";
const check = "Check local delivery status";
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => act(async () => { fireEvent.click(button(name)); });
const edit = (value: string) => act(async () => {
  fireEvent.change(screen.getByLabelText("Message body"), { target: { value } });
});
beforeEach(() => setLocale("en"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function workspace(provider: string) {
  const accounts = ["first", "second"].map(id => ({ id, address: id + "@example.test", provider }));
  const local = vi.fn(async request => {
    if (request.kind === "accounts") return accounts;
    if (request.kind === "drafts") return [original, other];
    if (request.kind === "save") return { id: request.id, revision: request.revision + 1 };
    return [];
  });
  const journal = vi.fn().mockResolvedValue(null);
  const submit = vi.fn().mockRejectedValue(Error("Interrupted fixture"));
  const remote = vi.fn(async request => {
    switch (request.kind) {
      case "status": return { connected: true, read: true, send: true };
      case "credentialStatus": return { configured: true, enabled: true };
      case "cachedLabels": case "cachedFolders": return [];
      case "cachedPage": return null;
      case "delivery": return journal(request);
      case "send": return submit(request);
      default: throw Error("Unexpected operation");
    }
  });
  const mail = (invoke = local as Invoke) => <Mail invoke={invoke} transport={remote as Invoke} gmailTransport={remote as Invoke} />;
  let view!: ReturnType<typeof render>;
  await act(async () => { view = render(mail()); });
  await click("Draft A");
  expect(button(review).matches(":disabled")).toBe(false);
  return { journal, submit, local, replace: (invoke: Invoke) => act(async () => view.rerender(mail(invoke))) };
}

async function confirmOnce() {
  await click(review);
  await click(confirm);
}

function expectGuarded() {
  expect(screen.queryByRole("button", { name: review })).toBeNull();
  expect(screen.queryByRole("button", { name: confirm })).toBeNull();
  expect(screen.getByText(/Delivery is unknown/)).toBeTruthy();
  expect(button(check)).toBeTruthy();
}

async function returnToDraft() {
  await click("Draft B");
  expect(button(review).matches(":disabled")).toBe(false);
  await click("Draft A");
}

for (const provider of ["gmail", "alibaba"]) {
  it.each(["switch", "undo"])(provider + " protects the same revision after %s when delivery was interrupted", async how => {
    const { submit, journal } = await workspace(provider);
    await confirmOnce();
    expectGuarded();
    if (how === "switch") await returnToDraft();
    else {
      await edit("Edited");
      await edit("Original");
    }
    expectGuarded();
    await click(check);
    expectGuarded();
    expect(journal).toHaveBeenLastCalledWith({ kind: "delivery", accountId: "first", draftId: "a", revision: 4 });
    expect(submit).toHaveBeenCalledExactlyOnceWith({ kind: "send", accountId: "first", draftId: "a", revision: 4, confirmed: true });
  });

  it(provider + " holds an in-flight submission across a draft switch until the original result arrives", async () => {
    const { submit } = await workspace(provider);
    let finish!: (value: unknown) => void;
    submit.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await confirmOnce();
    await returnToDraft();
    expect(button(review)).toHaveProperty("disabled", true);
    expect(screen.queryByRole("button", { name: confirm })).toBeNull();
    expect(screen.getByText("Sending saved draft…")).toBeTruthy();
    await act(async () => finish({ status: "unknown" }));
    expectGuarded();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it(provider + " does not accept an outcome for another draft after a lost response", async () => {
    const { submit, journal } = await workspace(provider);
    journal.mockResolvedValueOnce({ status: "accepted", draftId: "b" });
    await confirmOnce();
    expectGuarded();
    expect(screen.queryByText("The mail server accepted this message.")).toBeNull();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it(provider + " keeps a different revision's immediate receipt from confirming this one", async () => {
    const { submit } = await workspace(provider);
    submit.mockResolvedValueOnce({ status: "accepted", revision: 5 });
    await confirmOnce();
    expectGuarded();
    expect(submit).toHaveBeenCalledTimes(1);
  });
}

const selectAccount = (value: string) => act(async () => {
  fireEvent.change(screen.getByRole("combobox", { name: "Mail account" }), { target: { value } });
});

for (const provider of ["gmail", "alibaba"]) {
  it(provider + " scopes the result by account, saved version and local profile", async () => {
    const { submit, local, replace, journal } = await workspace(provider);
    await confirmOnce();
    await selectAccount("second");
    await click("Draft A");
    expect(button(review)).toHaveProperty("disabled", false);
    expect(journal).toHaveBeenLastCalledWith({ kind: "delivery", accountId: "second", draftId: "a", revision: 4 });
    await selectAccount("first");
    await click("Draft A");
    expectGuarded();
    await edit("Revised");
    await click("Save draft");
    expect(button(review)).toHaveProperty("disabled", false);
    expect(journal).toHaveBeenLastCalledWith({ kind: "delivery", accountId: "first", draftId: "a", revision: 5 });
    await replace(vi.fn(local) as Invoke);
    await click("Draft A");
    expect(button(review)).toHaveProperty("disabled", false);
    expect(journal).toHaveBeenLastCalledWith({ kind: "delivery", accountId: "first", draftId: "a", revision: 4 });
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it(provider + " keeps the guard after a failed check and an empty legacy record", async () => {
    const { submit, journal } = await workspace(provider);
    await confirmOnce();
    await click("Draft B");
    journal.mockRejectedValueOnce(Error("fixture unavailable")).mockResolvedValueOnce({ status: null });
    await click("Draft A");
    expect(screen.getByText("Could not check local delivery status.")).toBeTruthy();
    expectGuarded();
    await click(check);
    expectGuarded();
    expect(screen.queryByText("Could not check local delivery status.")).toBeNull();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it(provider + " settles a delayed response only on the original draft", async () => {
    const { submit, journal } = await workspace(provider);
    let resolve!: (value: unknown) => void;
    submit.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    await confirmOnce();
    await click("Draft B");
    await act(async () => resolve({ status: "rejected", accountId: "first", draftId: "a", provider, revision: 4 }));
    expect(button(review)).toHaveProperty("disabled", false);
    expect(screen.queryByText(/The server rejected/)).toBeNull();
    journal.mockResolvedValueOnce({ status: "not_submitted" });
    await click("Draft A");
    expect(screen.getByText(/The server rejected/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: review })).toBeNull();
    expect(submit).toHaveBeenCalledTimes(1);
  });
}

it.each([
  { accountId: "second" }, { account: "second" }, { provider: "gmail" },
  { draftId: "b" }, { revision: 3 }, { revision: "4" }, { accountId: null },
])("does not unlock Alibaba for a mismatched not-submitted record %j", async mismatch => {
  const { submit, journal } = await workspace("alibaba");
  await confirmOnce();
  journal.mockResolvedValueOnce({ status: "not_submitted", ...mismatch });
  await click(check);
  expectGuarded();
  journal.mockResolvedValueOnce({ provider: "alibaba", accountId: "first", draftId: "a", revision: 4, status: "not_submitted" });
  await click(check);
  expect(button(review)).toHaveProperty("disabled", false);
  expect(screen.queryByRole("button", { name: confirm })).toBeNull();
  expect(submit).toHaveBeenCalledTimes(1);
});

it("keeps a Gmail preflight ambiguity locked when the empty record is for another account", async () => {
  const { submit, journal } = await workspace("gmail");
  submit.mockRejectedValueOnce(Error("gmail_permission_denied"));
  journal.mockResolvedValueOnce({ status: null, accountId: "second" });
  await confirmOnce();
  expectGuarded();
});

it("does not reuse a previous not-submitted result when a new confirmation is interrupted", async () => {
  const { submit } = await workspace("alibaba");
  submit.mockResolvedValueOnce({ status: "not_submitted" });
  const originalButton = button(review);
  await confirmOnce();
  expect(button(review)).toBe(originalButton);
  expect(originalButton).toHaveProperty("disabled", false);
  await confirmOnce();
  await returnToDraft();
  expectGuarded();
  expect(submit).toHaveBeenCalledTimes(2);
});
