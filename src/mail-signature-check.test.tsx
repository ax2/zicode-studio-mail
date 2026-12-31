import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const original = { revision: 1, newMessage: "Old", reply: "Original" };
const saved = { revision: 2, newMessage: "", reply: "Current" };
const owner = { id: "a", provider: "gmail", address: "a@example.test", signatures: original };
const other = { id: "b", provider: "alibaba", address: "b@example.test", signatures: { ...original, newMessage: "Other" } };
const fresh = { ...owner, signatures: saved };
const input = (name: string) => screen.getByRole<HTMLTextAreaElement>("textbox", { name });
const fill = (name: string, value: string) => fireEvent.change(input(name), { target: { value } });
const click = async (name: string) => {
  const button = screen.getByRole("button", { name });
  await act(async () => { fireEvent.click(button); });
};
const guarded = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const open = () => fireEvent.click(screen.getByText("Email signatures", { exact: false, selector: "summary" }));

async function begin(snapshot: unknown, response: unknown = null, first = false) {
  setLocale("en");
  const requests: Record<string, unknown>[] = [];
  const reads = [snapshot];
  const initial = first ? { ...owner, signatures: undefined } : owner;
  let initialized = false;
  let attempted = false;
  const invoke = (async (request: Record<string, unknown>) => {
    if (!initialized && request.kind === "accounts") {
      initialized = true;
      return [initial, other];
    }
    requests.push(request);
    if (request.kind === "drafts") return [];
    if (request.kind === "accounts") {
      const row = reads.shift();
      if (row instanceof Error) throw row;
      return row;
    }
    if (request.kind === "writeSignatures") {
      if (attempted) return { revision: Number(request.revision) + 1 };
      attempted = true;
      if (response instanceof Error) throw response;
      return response;
    }
    throw Error("Unexpected request");
  }) as Invoke;
  const view = render(<Mail isolated invoke={invoke} />);
  await screen.findByLabelText("Message body");
  open();
  if (!first) await click("Edit signatures");
  fill("New message signature", "");
  fill("Reply signature", saved.reply);
  requests.length = 0;
  return { requests, reads, view, calls: () => requests.map(r => r.kind) };
}

it.each([null, { revision: 9 }, { revision: 2, account: "b" }, { revision: 2, accountId: "b" },
  { revision: 2, account: "a", accountId: "b" }, { revision: 2, reply: "Other" },
  { revision: 2, newMessage: "Old" }, new Error("mail_storage")])(
  "checks a missing or inconsistent save response without replacing the draft (%j)", async response => {
    const { calls } = await begin([other, fresh], response);
    fill("Message body", "Keep my text");
    await click("Save signatures");
    expect(calls()).toEqual(["writeSignatures", "accounts"]);
    expect(screen.getByRole("region", { name: "Signature preview" }).textContent).toContain("Current");
    expect(screen.queryByText(/Unsaved signature changes/)).toBeNull();
    expect(input("Message body").value).toBe("Keep my text");
    expect(guarded()).toBe(true);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await click("New draft");
    expect(input("Message body").value).toBe("");
    expect(guarded()).toBe(false);
    expect(calls()).toEqual(["writeSignatures", "accounts"]);
  });

it.each([true, false])("keeps the edit and waits for an explicit retry if not written (first=%s)", async first => {
  const { calls, requests } = await begin([first ? { ...owner, signatures: undefined } : owner], null, first);
  await click("Save signatures");
  expect(screen.getByText("Signatures were not saved. Review your edits and save again.")).toBeTruthy();
  expect(calls()).toEqual(["writeSignatures", "accounts"]);
  expect(guarded()).toBe(true);
  expect(input("Reply signature").value).toBe(saved.reply);
  fill("Reply signature", "Revised");
  await click("Save signatures");
  expect(calls()).toEqual(["writeSignatures", "accounts", "writeSignatures"]);
  expect(requests.at(-1)).toEqual({ kind: "writeSignatures", account: owner.id,
    revision: first ? 0 : 1, newMessage: "", reply: "Revised" });
  expect(guarded()).toBe(false);
});

it("does not restore automatic signatures after cancelling the edit or switching accounts until readback succeeds", async () => {
  const { calls, reads } = await begin(new Error("mail_storage"));
  await click("Save signatures");
  expect(input("Reply signature").value).toBe(saved.reply);
  expect(screen.queryByRole("button", { name: "Save signatures" })).toBeNull();
  await click("New draft");
  expect(input("Message body").value).toBe("");
  await click("Cancel");
  expect(guarded()).toBe(false);
  await click("New draft");
  expect(input("Message body").value).toBe("");
  const choose = async (value: string) => {
    await act(async () => { fireEvent.change(screen.getByLabelText("Mail account"), { target: { value } }); });
  };
  await choose("b");
  expect(input("Message body").value).toBe("\n\n-- \nOther");
  await choose("a");
  expect(input("Message body").value).toBe("");
  open();
  expect(screen.queryByRole("region", { name: "Signature preview" })).toBeNull();
  expect(screen.queryByDisplayValue(saved.reply)).toBeNull();
  reads.push([owner]);
  await click("Reload saved signatures");
  expect(input("Message body").value).toBe("");
  await click("New draft");
  expect(input("Message body").value).toBe("\n\n-- \nOld");
  expect(calls()).toEqual(["writeSignatures", "accounts", "drafts", "drafts", "accounts"]);
});

it("never accepts duplicate owners, mismatched identities, broken fields or a changed baseline revision", async () => {
  const { calls, reads } = await begin([owner, fresh]);
  reads.push([], [other], [{ ...fresh, address: other.address }], [{ ...fresh, provider: other.provider }],
    ...[{ revision: 1 }, { revision: 2.5 }, { revision: 0 }, { newMessage: null }, { reply: "X".repeat(2001) },
      { newMessage: "unsafe\u0000text" }, { revision: Number.MAX_SAFE_INTEGER + 1 }].map(patch =>
      [{ ...owner, signatures: { ...saved, ...patch } }]));
  const count = reads.length;
  reads.push([fresh]);
  await click("Save signatures");
  for (let i = 0; i < count; i++) {
    expect(input("Reply signature").value).toBe("Current");
    expect(screen.queryByRole("button", { name: "Save signatures" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Signature preview" })).toBeNull();
    expect(guarded()).toBe(true);
    await click("Reload saved signatures");
  }
  expect(guarded()).toBe(false);
  expect(calls()).toEqual(["writeSignatures", ...Array(count + 1).fill("accounts")]);
});

it("preserves later edits, even a return to the old text, when readback finds a newer version", async () => {
  const { reads, requests } = await begin(null);
  await click("Save signatures");
  fill("New message signature", original.newMessage);
  fill("Reply signature", original.reply);
  expect(guarded()).toBe(true);
  reads.push([fresh]);
  await click("Reload saved signatures");
  expect(input("New message signature").value).toBe("Old");
  expect(input("Reply signature").value).toBe("Original");
  expect(screen.getByRole("region", { name: "Latest saved signatures" }).textContent).toContain("Current");
  await click("Continue editing");
  await click("Save signatures");
  expect(requests.at(-1)).toEqual({ kind: "writeSignatures", account: "a", ...original, revision: 2 });
});

it("shares one in-flight read and ignores its result after a change of profile", async () => {
  let finish!: (rows: unknown) => void;
  const { calls, view } = await begin(new Promise(resolve => { finish = resolve; }));
  const save = screen.getByRole("button", { name: "Save signatures" });
  await act(async () => { fireEvent.click(save); fireEvent.click(save); });
  expect(calls()).toEqual(["writeSignatures", "accounts"]);
  const next = (async (r: Record<string, unknown>) => r.kind === "accounts" ? [owner] : []) as Invoke;
  view.rerender(<Mail isolated invoke={next} />);
  await screen.findByLabelText("Message body");
  await act(async () => { finish([fresh]); });
  open();
  const preview = screen.getByRole("region", { name: "Signature preview" });
  expect(preview.textContent).toContain("Original");
  expect(preview.textContent).not.toContain("Current");
  expect(guarded()).toBe(false);
});

it.each([false, true])("restores the read-only retry action unless the user moved on (moved=%s)", async moved => {
  let finish!: (rows: unknown) => void;
  const { reads } = await begin(new Promise(resolve => { finish = resolve; }));
  const save = screen.getByRole("button", { name: "Save signatures" });
  save.focus();
  await click("Save signatures");
  save.blur();
  const alternate = screen.getByText("Email signatures", { exact: false, selector: "summary" });
  if (moved) alternate.focus();
  await act(async () => { finish([]); });
  const retry = screen.getByRole("button", { name: "Reload saved signatures" });
  expect(document.activeElement).toBe(moved ? alternate : retry);
  reads.push([fresh]);
  retry.focus();
  await click("Reload saved signatures");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit signatures" }));
});

it("leaves an invalid edit available for correction without checking or rewriting signatures", async () => {
  const { calls } = await begin([fresh], new Error("mail_invalid"));
  await click("Save signatures");
  expect(guarded()).toBe(true);
  expect(input("Reply signature").value).toBe("Current");
  expect(calls()).toEqual(["writeSignatures"]);
  expect(screen.queryByRole("button", { name: "Reload saved signatures" })).toBeNull();
});

it.each([{ accountId: "b" }, { account: "a", accountId: "b" }, { account: "b", accountId: "a" }])(
  "pauses a foreign initial signature until a read for the same account succeeds (%j)", async identity => {
    setLocale("en");
    const foreign = { ...owner, signatures: { revision: 8, newMessage: "Foreign", reply: "Not mine", ...identity } };
    const reads = [[foreign, other], [foreign, other], [other, owner]];
    const invoke = vi.fn(async ({ kind }: Record<string, unknown>) => kind === "accounts" ? reads.shift() : []);
    render(<Mail isolated invoke={invoke as Invoke} />);
    await screen.findByLabelText("Message body");
    expect(input("Message body").value).toBe("");
    open();
    expect(screen.queryByText(/Not mine|Foreign/)).toBeNull();
    expect(screen.getByText(/Automatic signatures paused/)).toBeTruthy();
    await click("Reload saved signatures");
    expect(screen.queryByRole("region", { name: "Signature preview" })).toBeNull();
    await click("New draft");
    expect(input("Message body").value).toBe("");
    fill("Message body", "Keep my own words");
    await click("Reload saved signatures");
    expect(input("Message body").value).toBe("Keep my own words");
    expect(screen.getByRole("region", { name: "Signature preview" }).textContent).toContain("Original");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await click("New draft");
    expect(input("Message body").value).toBe("\n\n-- \nOld");
    expect(invoke.mock.calls.map(([q]) => q.kind)).toEqual(["accounts", "drafts", "accounts", "accounts"]);
  });

it.each(["mail_signature_conflict", "mail_storage"])(
  "keeps edits while a %s readback returns another account's signatures", async code => {
    const foreign = { ...fresh, signatures: { ...saved, account: owner.id, accountId: other.id } };
    const { calls, reads } = await begin([foreign], new Error(code));
    await click("Save signatures");
    expect(input("Reply signature").value).toBe("Current");
    expect(guarded()).toBe(true);
    reads.push([fresh]);
    await click("Reload saved signatures");
    expect(guarded()).toBe(false);
    expect(calls()).toEqual(["writeSignatures", "accounts", "accounts"]);
  });

it.each([{ revision: 2 }, { revision: 2, account: "a", accountId: "a" }])(
  "accepts matching or omitted ownership without an extra read (%j)", async receipt => {
    const { calls } = await begin(null, receipt);
    await click("Save signatures");
    expect(calls()).toEqual(["writeSignatures"]);
    expect(guarded()).toBe(false);
  });
