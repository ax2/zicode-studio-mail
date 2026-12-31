import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, expect, it, vi } from "vitest";
import { Mail, type Draft, type Invoke } from "./index";

const saved = {
  id: "d", revision: 3, recipient: "lin@example.test", subject: "Agenda", body: "Original",
  gmailReply: true, attachments: [{ id: "a", name: "note.txt", size: 28 }, { id: "b", name: "note.txt", size: 28 }],
};
const next = { ...saved, revision: 4, subject: "Tomorrow", body: "First edit" };
const check = "Check saved version";
const save = "Save draft";
const copy = "Save as a new draft";
const body = "Message body";
const button = (name: string) => screen.getByRole("button", { name });
const click = async (name: string) => { await act(async () => { fireEvent.click(button(name)); }); };
const input = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const canLeave = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function source(rows: Draft[]) {
  const read = vi.fn<() => Promise<unknown>>().mockResolvedValueOnce(rows);
  const write = vi.fn<(r: Record<string, unknown>) => Promise<unknown>>()
    .mockImplementation(async r => ({ id: r.id ?? "copy", revision: Number(r.revision) + 1 }));
  const invoke = vi.fn(async request => {
    if (request.kind === "accounts") return [{ id: "one", provider: "gmail", address: "one@example.test" }];
    if (request.kind === "drafts") return read();
    if (request.kind === "save") return write(request);
    throw Error("Unexpected local request");
  });
  return { invoke: invoke as Invoke, read, write, calls: invoke.mock.calls };
}

async function open(failed = false) {
  setLocale("en");
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const host = source([saved]);
  if (failed) host.write.mockRejectedValueOnce(Error("mail_storage"));
  else host.write.mockResolvedValueOnce({ id: "wrong", revision: 4 });
  const view = render(<Mail invoke={host.invoke} />);
  await screen.findByRole("button", { name: saved.subject });
  await click(saved.subject);
  input("Mail subject", next.subject);
  input(body, next.body);
  await click(save);
  expect(canLeave()).toBe(false);
  expect(host.read).toHaveBeenCalledTimes(1);
  return { ...host, confirm, view };
}

it("checks the submitted text, keeps later edits and saves against the confirmed revision", async () => {
  const { read, write, calls, confirm } = await open();
  input(body, "Still editing");
  input("Recipient", "pat@example.test");
  read.mockResolvedValueOnce([{ ...next, account: "one" }]);
  await click(check);
  expect(calls.slice(3)).toEqual([[{ kind: "drafts", account: "one" }]]);
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.getByText(/later edits still need saving/)).toBeTruthy();
  expect(screen.getByLabelText(body)).toHaveProperty("value", "Still editing");
  expect(screen.getByLabelText("Recipient")).toHaveProperty("value", "pat@example.test");
  expect(button(next.subject).getAttribute("aria-pressed")).toBe("true");
  expect(canLeave()).toBe(false);
  expect(button("Add attachment").matches(":disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: check })).toBeNull();
  await click(save);
  expect(write).toHaveBeenLastCalledWith({ kind: "save", account: "one", id: saved.id, revision: 4,
    recipient: "pat@example.test", subject: next.subject, body: "Still editing" });
  expect(write).toHaveBeenCalledTimes(2);
  expect(canLeave()).toBe(true);
  expect(screen.queryByText(/later edits/)).toBeNull();
});

it.each([
  { account: "other" }, { accountId: "other" }, { account: "one", accountId: "other" },
  { account: "other", accountId: "one" }, { accountId: null },
])("rejects a matching draft id and next revision with invalid ownership (%#)", async owner => {
  setLocale("en");
  const { invoke, read, write } = source([saved]);
  write.mockResolvedValueOnce({ id: saved.id, revision: next.revision, ...owner });
  render(<Mail invoke={invoke} />);
  await screen.findByRole("button", { name: saved.subject });
  await click(saved.subject);
  input(body, next.body);
  await click(save);
  expect(canLeave()).toBe(false);
  expect(button("Add attachment").matches(":disabled")).toBe(true);
  read.mockResolvedValueOnce([saved]);
  await click(check);
  expect(screen.getByText(/saved version is unchanged/)).toBeTruthy();
  expect(screen.getByLabelText(body)).toHaveProperty("value", next.body);
  expect(write).toHaveBeenCalledOnce();
});

it.each(["confirmed", "retry", "switched back", "conflict"])("does not focus a late version check after leaving Mail (%s)", async outcome => {
  const { read, view, invoke, write } = await open();
  let finish!: (value: unknown) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await click(check);
  view.rerender(<Mail invoke={invoke} workspaceActive={false} />);
  if (outcome === "switched back" || outcome === "conflict") view.rerender(<Mail invoke={invoke} />);
  await act(async () => finish(outcome === "retry" ? null : outcome === "conflict" ? [] : [next]));
  expect(document.activeElement).toBe(document.body);
  view.rerender(<Mail invoke={invoke} />);
  expect(document.activeElement).toBe(document.body);
  if (outcome === "conflict") expect(button(copy)).toBeTruthy();
  expect(canLeave()).toBe(outcome === "confirmed" || outcome === "switched back");
  expect(write).toHaveBeenCalledOnce();
});

it("confirms a lost response without writing again and updates the undo baseline", async () => {
  const { read, write } = await open(true);
  read.mockResolvedValueOnce([next]);
  await click(check);
  expect(screen.getByText("Your text matches the saved version.")).toBeTruthy();
  expect(canLeave()).toBe(true);
  expect(button(save).matches(":disabled")).toBe(true);
  expect(button("Add attachment").matches(":disabled")).toBe(false);
  expect(screen.getByText(/Changing the recipient or subject/)).toBeTruthy();
  input(body, saved.body);
  expect(canLeave()).toBe(false);
  expect(screen.queryByText(/matches the saved version/)).toBeNull();
  input(body, next.body);
  expect(canLeave()).toBe(true);
  expect(write).toHaveBeenCalledTimes(1);
});

it("keeps the original revision for manual retry when nothing was written", async () => {
  const { read, write } = await open();
  read.mockResolvedValueOnce([saved]);
  await click(check);
  expect(screen.getByText(/saved version is unchanged/)).toBeTruthy();
  expect(canLeave()).toBe(false);
  expect(button(save).matches(":enabled")).toBe(true);
  expect(write).toHaveBeenCalledTimes(1);
  await click(save);
  expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ id: saved.id, revision: 3 }));
  expect(canLeave()).toBe(true);
});

it("only clears an undo to the original after reading back that exact version", async () => {
  const { read, write } = await open();
  input(body, saved.body);
  input("Mail subject", saved.subject);
  expect(canLeave()).toBe(false);
  read.mockResolvedValueOnce([saved]);
  await click(check);
  expect(canLeave()).toBe(true);
  expect(button(save).matches(":disabled")).toBe(true);
  expect(write).toHaveBeenCalledTimes(1);
});


it.each([
  ["deleted", []],
  ["only a different draft", [{ ...next, id: "other" }]],
  ["newer", [{ ...next, revision: 5 }]],
  ["recipient", [{ ...next, recipient: "other@example.test" }]],
  ["subject", [{ ...next, subject: "Other" }]],
  ["body", [{ ...next, body: next.body + " " }]],
  ["reply", [{ ...next, gmailReply: false }]],
  ["files", [{ ...next, attachments: [] }]],
  ["same-name file order", [{ ...next, attachments: [...next.attachments].reverse() }]],
  ["file name", [{ ...next, attachments: next.attachments.map(file => ({ ...file, name: "new.txt" })) }]],
  ["file size", [{ ...next, attachments: next.attachments.map(file => ({ ...file, size: 29 })) }]],
] as const)("uses conflict recovery for an independent change (%s)", async (_, snapshot) => {
  const { read, write } = await open();
  read.mockResolvedValueOnce(snapshot);
  input(body, "Later text");
  await click(check);
  expect(screen.getByRole("alert").textContent).toMatch(/changed or deleted/);
  expect(button(copy).matches(":enabled")).toBe(true);
  expect(button(save).matches(":disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: check })).toBeNull();
  expect(screen.getByLabelText(body)).toHaveProperty("value", "Later text");
  expect(canLeave()).toBe(false);
  expect(write).toHaveBeenCalledTimes(1);
});

it("keeps the editor protected until the complete snapshot is trustworthy", async () => {
  const { read, write } = await open();
  read.mockRejectedValueOnce(Error("mail_storage"));
  const unsafe = [null, [next, next], [null, next], [{ ...next, account: "other" }],
    [next, { ...saved, id: "other", account: "other" }], [{ ...saved, revision: 2 }],
    [{ ...next, revision: saved.revision }], [{ ...saved, attachments: [] }]];
  for (const rows of unsafe) read.mockResolvedValueOnce(rows);
  for (let attempt = 0; attempt <= unsafe.length; attempt++) {
    await click(check);
    expect(screen.getByRole("alert").textContent).toMatch(/Could not check saved drafts/);
    expect(screen.getByLabelText(body)).toHaveProperty("value", next.body);
    expect(button(saved.subject)).toBeTruthy();
    expect(button("Add attachment").matches(":disabled")).toBe(true);
    expect(canLeave()).toBe(false);
  }
  read.mockResolvedValueOnce([next]);
  await click(check);
  expect(canLeave()).toBe(true);
  expect(write).toHaveBeenCalledTimes(1);
});

it("takes the most recent update as the candidate after a second uncertain write", async () => {
  const { read, write } = await open();
  input(body, "Second edit");
  write.mockResolvedValueOnce(null);
  await click(save);
  read.mockResolvedValueOnce([{ ...next, body: "Second edit" }]);
  await click(check);
  expect(canLeave()).toBe(true);
  expect(screen.queryByRole("button", { name: copy })).toBeNull();
  expect(write).toHaveBeenCalledTimes(2);
});

it("ignores a late check from another profile even when the account and draft IDs coincide", async () => {
  const { read, write, view } = await open();
  const other = source([{ ...saved, subject: "Different profile" }]);
  let finish!: (value: unknown) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await click(check);
  expect(button(check).matches(":disabled")).toBe(true);
  expect(screen.getByLabelText(body).matches(":disabled")).toBe(true);
  await click(check);
  expect(read).toHaveBeenCalledTimes(2);
  view.rerender(<Mail invoke={other.invoke} />);
  await screen.findByRole("button", { name: "Different profile" });
  await click("Different profile");
  input(body, "Protected");
  await act(async () => { finish([next]); });
  expect(screen.getByLabelText(body)).toHaveProperty("value", "Protected");
  expect(screen.queryByRole("button", { name: check })).toBeNull();
  expect(screen.queryByText(/saved version/)).toBeNull();
  expect(canLeave()).toBe(false);
  expect(write).toHaveBeenCalledTimes(1);
  expect(other.write).not.toHaveBeenCalled();
});


it.each(["mail_invalid", "mail_account_not_found"])("does not suggest checking a rejected update (%s)", async reason => {
  setLocale("en");
  const host = source([saved]);
  host.write.mockRejectedValueOnce(Error(reason));
  render(<Mail invoke={host.invoke} />);
  await screen.findByRole("button", { name: saved.subject });
  await click(saved.subject);
  input(body, next.body);
  await click(save);
  expect(screen.queryByRole("button", { name: check })).toBeNull();
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(canLeave()).toBe(false);
  expect(host.read).toHaveBeenCalledTimes(1);
});

it("compares the submitted body exactly even if the editor displays normalized line endings", async () => {
  setLocale("en");
  const original = { ...saved, body: "First\r\nSecond" };
  const host = source([original]);
  host.write.mockResolvedValueOnce(null);
  host.read.mockResolvedValueOnce([{ ...original, subject: next.subject, revision: 4 }]);
  render(<Mail invoke={host.invoke} />);
  await screen.findByRole("button", { name: saved.subject });
  await click(saved.subject);
  input("Mail subject", next.subject);
  await click(save);
  input(body, "More");
  await click(check);
  expect(canLeave()).toBe(false);
  input(body, "First\nSecond");
  expect(canLeave()).toBe(true);
  expect(host.write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: original.body }));
});


it("keeps the same draft when both creation and the next update lose their responses", async () => {
  setLocale("en");
  const host = source([]);
  const first = { id: "new", revision: 1, recipient: saved.recipient, subject: saved.subject, body: saved.body };
  const second = { ...first, revision: 2, body: "Second" };
  host.read.mockResolvedValueOnce([first]).mockResolvedValueOnce([first]).mockResolvedValueOnce([second]);
  host.write.mockResolvedValueOnce(null).mockRejectedValueOnce(Error("mail_storage"));
  render(<Mail invoke={host.invoke} />);
  await screen.findByLabelText(body);
  input("Recipient", first.recipient);
  input("Mail subject", first.subject);
  input(body, first.body);
  await click(save);
  input(body, second.body);
  await click("Use matching draft and keep edits");
  expect(host.write).toHaveBeenCalledOnce();
  expect(screen.getByLabelText(body)).toHaveProperty("value", "Second");
  expect(canLeave()).toBe(false);
  await click(save);
  expect(screen.queryByRole("button", { name: "Save a separate draft" })).toBeNull();
  input(body, "Third");
  await click(check);
  expect(screen.getByLabelText(body)).toHaveProperty("value", "Third");
  expect(canLeave()).toBe(false);
  expect(host.write).toHaveBeenCalledTimes(2);
  await click(save);
  expect(host.write.mock.calls.map(([r]) => [r.id, r.revision, r.body])).toEqual([
    [undefined, 0, first.body], [first.id, 1, "Second"], [first.id, 2, "Third"],
  ]);
  expect(host.read).toHaveBeenCalledTimes(4);
  expect(canLeave()).toBe(true);
});
