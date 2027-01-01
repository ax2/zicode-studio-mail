import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

beforeEach(() => setLocale("en"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const fields = { recipient: "person@example.test", subject: "Weekly", body: "My unchanged text" };
const match = { id: "possible", revision: 1, ...fields };
const original = { ...match, id: "original", subject: "Original", revision: 4, gmailReply: true,
  attachments: [{ id: "file", name: "original.txt", size: 12 }] };
const open = "Open matching draft";
const check = "Check saved drafts";
const separate = "Save a separate draft";
const copy = "Save as a new draft";
const save = "Save draft";
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const click = async (label: string) => { await act(async () => { fireEvent.click(button(label)); }); };
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const unload = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const accounts = [{ id: "a", address: "local@example.test", provider: "gmail" }];
function held() {
  let finish!: (reply: unknown) => void;
  const promise = new Promise(resolve => { finish = resolve; });
  return { promise, release: (value: unknown) => act(async () => finish(value)) };
}

async function setup(initial: unknown[] = [], create: () => unknown = () => null) {
  const read = vi.fn().mockResolvedValueOnce(initial);
  const write = vi.fn(create);
  const local = vi.fn(async request => {
    if (request.kind === "accounts") return accounts;
    if (request.account !== "a") throw Error("Wrong account");
    if (request.kind === "drafts") return read();
    if (request.kind === "save") {
      if (request.id) throw Error("mail_conflict");
      return write();
    }
    throw Error("Unexpected operation");
  });
  const view = render(<Mail invoke={local as Invoke} />);
  await screen.findByLabelText("Mail subject");
  if (initial.includes(original)) await click(original.subject);
  change("Recipient", fields.recipient);
  change("Mail subject", fields.subject);
  change("Message body", fields.body);
  if (initial.includes(original)) await click(save);
  return { view, local, read, write };
}

function kept() {
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", fields.body);
  expect(screen.getByLabelText("Recipient")).toHaveProperty("value", fields.recipient);
  expect(screen.getByLabelText("Mail subject")).toHaveProperty("value", fields.subject);
  expect(unload()).toBe(false);
  expect(screen.queryByRole("button", { name: "Review before sending" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete draft" })).toBeNull();
}

it.each(["missing receipt", "lost response"])("keeps the edit after a %s until the user opens a rechecked match", async failure => {
  const { local, read, write } = await setup([], () => {
    if (failure === "lost response") throw Error("mail_storage");
    return {};
  });
  read.mockResolvedValue([match]);
  await click(save);
  kept();
  expect(button(open).getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  expect(screen.queryByRole("button", { name: save })).toBeNull();
  expect(write).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
  await click(open);
  expect(button(fields.subject).getAttribute("aria-pressed")).toBe("true");
  expect(button(save).disabled).toBe(true);
  expect(unload()).toBe(true);
  expect(local.mock.calls.map(([r]) => r.kind)).toEqual(["accounts", "drafts", "save", "drafts", "drafts"]);
});

it("suspends ordinary save shortcuts until the author resolves an uncertain new draft", async () => {
  const { read, write } = await setup();
  read.mockRejectedValueOnce(Error("mail_storage")).mockResolvedValue([match]);
  const field = screen.getByLabelText<HTMLTextAreaElement>("Message body");
  const group = field.closest("fieldset")!;
  await click(save);
  function paused(action: string, reads: number) {
    expect(button(action)).toBeTruthy();
    expect(group.hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(screen.getByText("Review the draft warning below before saving.")).toBeTruthy();
    field.focus();
    for (const key of [{ ctrlKey: true }, { metaKey: true }]) {
      expect(fireEvent.keyDown(field, { key: "s", ...key })).toBe(false);
    }
    expect(write).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledTimes(reads);
  }
  paused(check, 2);
  await click(check);
  paused(open, 3);
  change("Message body", "Later edits");
  paused(keep, 3);
  await click(keep);
  expect(group.getAttribute("aria-keyshortcuts")).toBe("Control+S Meta+S");
  expect(field.value).toBe("Later edits");
  expect(unload()).toBe(false);
  expect(write).toHaveBeenCalledOnce();
});

it("checks the plain copy of a conflict without linking the original attachments or reply", async () => {
  const { local, read, write } = await setup([original]);
  read.mockResolvedValue([match, { ...original, revision: 5 }]);
  await click(copy);
  kept();
  expect(screen.getByRole("alert").textContent).toMatch(/attachments or reply links/);
  expect(local).toHaveBeenCalledWith({ kind: "save", account: "a", id: undefined, revision: 0, ...fields });
  await click(open);
  expect(button(fields.subject).getAttribute("aria-pressed")).toBe("true");
  expect(button(original.subject).getAttribute("aria-pressed")).toBe("false");
  expect(screen.queryByText(/original\.txt|Changing the recipient/)).toBeNull();
  expect(write).toHaveBeenCalledOnce();
});

it.each([
  [match, { ...match, id: "second" }],
  [{ ...match, revision: 2 }],
  [{ ...match, gmailReply: true }],
  [{ ...match, attachments: original.attachments }],
  [{ ...match, account: "b" }],
  [match, null],
])("never opens an ambiguous or unsafe local match (%#)", async (...rows) => {
  const { read, write } = await setup();
  read.mockResolvedValue(rows);
  await click(save);
  kept();
  expect(screen.queryByRole("button", { name: open })).toBeNull();
  expect(button(check).disabled).toBe(false);
  expect(write).toHaveBeenCalledOnce();
});

it("ignores previously known drafts and a partial text match", async () => {
  const { read, write } = await setup([match]);
  read.mockResolvedValue([match, { ...match, id: "other", body: fields.body + "!" }]);
  await click(save);
  kept();
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("button", { name: open })).toBeNull();
  expect(button(save).disabled).toBe(false);
  expect(write).toHaveBeenCalledOnce();
});

it("reads again after a failed check without discarding, replaying, or submitting on a double click", async () => {
  const { read, write } = await setup();
  const later = held();
  read.mockRejectedValueOnce(Error("mail_storage")).mockReturnValueOnce(later.promise).mockResolvedValue([match]);
  await click(save);
  kept();
  const retry = button(check);
  fireEvent.click(retry);
  fireEvent.click(retry);
  expect(read).toHaveBeenCalledTimes(3);
  await later.release([match]);
  kept();
  await click(open);
  expect(unload()).toBe(true);
  expect(write).toHaveBeenCalledOnce();
});

it.each([[], [{ ...match, id: "replacement" }], [{ ...match, revision: 2 }]])(
  "does not open a replaced or modified match (%#)", async (...rows) => {
    const { read, write } = await setup();
    read.mockResolvedValueOnce([match]).mockResolvedValueOnce(rows);
    await click(save);
    await click(open);
    kept();
    expect(screen.queryByRole("button", { name: open })).toBeNull();
    expect(button(check)).toBeTruthy();
    expect(write).toHaveBeenCalledOnce();
  });

it.each(["new", "copy", "separate"])("checks a %s receipt for another account without replaying the write", async kind => {
  const copying = kind === "copy";
  const { read, write, local } = await setup(copying ? [original] : []);
  read.mockResolvedValue(copying ? [match, original] : [match]);
  if (kind === "separate") {
    await click(save);
    expect(button(open)).toBeTruthy();
  }
  write.mockReturnValueOnce({ id: "wrong-owner", revision: 1, account: "a", accountId: "b" });
  await click(copying ? copy : kind === "separate" ? separate : save);
  kept();
  expect(local).toHaveBeenLastCalledWith({ kind: "drafts", account: "a" });
  await click(open);
  expect(button(fields.subject).getAttribute("aria-pressed")).toBe("true");
  expect(unload()).toBe(true);
  expect(write).toHaveBeenCalledTimes(kind === "separate" ? 2 : 1);
});

it.each([{}, { account: "a", accountId: "a" }])("allows a separate new draft only when expressly chosen (%#)", async owner => {
  const { read, write, local } = await setup();
  read.mockResolvedValue([match]);
  write.mockReturnValueOnce(null).mockReturnValueOnce({ id: "separate", revision: 1, ...owner });
  await click(save);
  await click(separate);
  expect(write).toHaveBeenCalledTimes(2);
  expect(local).toHaveBeenCalledWith({ kind: "save", account: "a", id: undefined, revision: 0, ...fields });
  expect(button(save).disabled).toBe(true);
  expect(unload()).toBe(true);
});

const keep = "Use matching draft and keep edits";

it.each(["new", "copy"])("continues a verified %s without discarding later edits or writing a duplicate", async kind => {
  const copying = kind === "copy";
  const { read, write, local } = await setup(copying ? [original] : []);
  read.mockResolvedValue(copying ? [match, original] : [match]);
  await click(copying ? copy : save);
  expect(button(open)).toBeTruthy();
  change("Message body", "Revised");
  change("Recipient", "second@example.test");
  change("Mail subject", "Updated");
  expect(screen.queryByRole("button", { name: open })).toBeNull();
  expect(screen.queryByRole("button", { name: save })).toBeNull();
  expect(screen.queryByRole("button", { name: copy })).toBeNull();
  expect(button(keep).getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  expect(button(separate)).toBeTruthy();
  expect(unload()).toBe(false);
  expect(read).toHaveBeenCalledTimes(2);
  await click(keep);
  expect(read).toHaveBeenCalledTimes(3);
  expect(button(fields.subject).getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByText(/original\.txt|Changing the recipient/)).toBeNull();
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "Revised");
  expect(screen.getByLabelText("Recipient")).toHaveProperty("value", "second@example.test");
  expect(screen.getByLabelText("Mail subject")).toHaveProperty("value", "Updated");
  expect(unload()).toBe(false);
  expect(write).toHaveBeenCalledOnce();
  expect(local.mock.calls.at(-1)?.[0]).toEqual({ kind: "drafts", account: "a" });
  local.mockResolvedValueOnce({ id: match.id, revision: 2 });
  await click(save);
  expect(local).toHaveBeenLastCalledWith({ kind: "save", account: "a", id: match.id, revision: 1,
    body: "Revised", subject: "Updated", recipient: "second@example.test" });
  expect(unload()).toBe(true);
  expect(button(save).disabled).toBe(true);
});

it("keeps checking the original submission after a read failure and further edits", async () => {
  const { read, write } = await setup();
  read.mockRejectedValueOnce(Error("mail_storage")).mockResolvedValue([match]);
  await click(save);
  change("Message body", "Later");
  expect(screen.queryByRole("button", { name: save })).toBeNull();
  await click(check);
  expect(button(keep)).toBeTruthy();
  change("Message body", "Latest");
  await click(keep);
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "Latest");
  expect(button(fields.subject).getAttribute("aria-pressed")).toBe("true");
  expect(read).toHaveBeenCalledTimes(4);
  expect(write).toHaveBeenCalledOnce();
  expect(unload()).toBe(false);
});

it.each([
  ["missing", []],
  ["changed", [{ ...match, revision: 2 }]],
  ["replaced", [{ ...match, id: "another" }]],
  ["later text", [{ ...match, body: "Later" }]],
  ["ambiguous", [match, { ...match, id: "another" }]],
  ["attachment", [{ ...match, attachments: original.attachments }]],
] as const)("cannot attach later edits to a %s match", async (_, rows) => {
  const { read, write } = await setup();
  read.mockResolvedValueOnce([match]).mockResolvedValueOnce(rows);
  await click(save);
  change("Message body", "Later");
  await click(keep);
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "Later");
  expect(screen.queryByRole("button", { name: save })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete draft" })).toBeNull();
  expect(button(check)).toBeTruthy();
  expect(button(separate)).toBeTruthy();
  expect(unload()).toBe(false);
  expect(write).toHaveBeenCalledOnce();
});

it("saves the later text separately only on explicit selection and shows both drafts", async () => {
  const { read, write, local } = await setup();
  read.mockResolvedValueOnce([match]).mockResolvedValueOnce([match, { ...match, body: "Later", id: "separate" }]);
  write.mockReturnValueOnce(null).mockReturnValueOnce({ id: "separate", revision: 1 });
  await click(save);
  change("Message body", "Later");
  await click(separate);
  expect(local).toHaveBeenCalledWith({ kind: "save", account: "a", id: undefined, revision: 0, ...fields, body: "Later" });
  expect(screen.getAllByRole("button", { pressed: false, name: /Weekly/ })).toHaveLength(1);
  expect(screen.getAllByRole("button", { pressed: true, name: /Weekly/ })).toHaveLength(1);
  expect(write).toHaveBeenCalledTimes(2);
  expect(unload()).toBe(true);
});

it("clears a pending new draft after explicit discard even if the author writes the same text", async () => {
  const { read, write } = await setup();
  read.mockResolvedValue([match]);
  await click(save);
  change("Message body", "Later");
  vi.spyOn(window, "confirm").mockReturnValueOnce(true);
  await click("New draft");
  change("Message body", "Later");
  expect(screen.queryByRole("button", { name: keep })).toBeNull();
  expect(button(save).disabled).toBe(false);
  expect(write).toHaveBeenCalledOnce();
});

it.each(["first read", "opening"])("ignores another profile's delayed result during %s", async phase => {
  const { read, write, view } = await setup();
  const late = held();
  if (phase === "opening") read.mockResolvedValueOnce([match]);
  read.mockReturnValueOnce(late.promise);
  await click(save);
  if (phase === "opening") await click(open);
  const next = vi.fn(async request => request.kind === "accounts" ? accounts : []);
  view.rerender(<Mail invoke={next as Invoke} />);
  await waitFor(() => expect(screen.getByLabelText("Message body")).toHaveProperty("value", ""));
  change("Message body", "Other profile");
  await late.release([match]);
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "Other profile");
  expect(screen.queryByRole("button", { name: open })).toBeNull();
  expect(screen.queryByRole("button", { name: fields.subject })).toBeNull();
  expect(next).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenCalledOnce();
});

it.each(["new", "copy"])("restores the read-only check after undoing edits to an unconfirmed %s", async kind => {
  const copying = kind === "copy";
  const { write, read } = await setup(copying ? [original] : []);
  read.mockResolvedValue([match]);
  await click(copying ? copy : save);
  expect(button(open)).toBeTruthy();
  change("Message body", fields.body + "!");
  change("Recipient", "other@example.test");
  change("Message body", fields.body);
  expect(screen.queryByRole("button", { name: open })).toBeNull();
  expect(button(keep)).toBeTruthy();
  expect(screen.queryByRole("button", { name: copying ? copy : save })).toBeNull();
  change("Recipient", fields.recipient);
  kept();
  expect(screen.queryByRole("button", { name: copying ? copy : save })).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
  read.mockResolvedValueOnce([{ ...match, id: "different" }]);
  await click(open);
  kept();
  expect(button(check)).toBeTruthy();
  expect(write).toHaveBeenCalledOnce();
});

it("forgets the uncertain save when the user discards the edit and starts over", async () => {
  const { write, read } = await setup();
  read.mockResolvedValue([match]);
  await click(save);
  expect(button(open)).toBeTruthy();
  vi.spyOn(window, "confirm").mockReturnValueOnce(true);
  await click("New draft");
  change("Recipient", fields.recipient);
  change("Mail subject", fields.subject);
  change("Message body", fields.body);
  expect(screen.queryByRole("button", { name: open })).toBeNull();
  expect(button(save).disabled).toBe(false);
  expect(write).toHaveBeenCalledOnce();
});
