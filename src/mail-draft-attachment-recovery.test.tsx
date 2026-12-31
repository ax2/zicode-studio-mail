import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Mail, type Invoke } from "./index";

const original = {
  id: "old", revision: 3, recipient: "editor@example.test", subject: "Travel", body: "Original text",
  gmailReply: true, attachments: [{ id: "file", name: "notes.txt", size: 15 }],
};
const twin = { ...original, id: "other", gmailReply: false, attachments: [] };
const copy = "Save as a new draft";
const pick = "Add attachment";
const remove = "Remove attachment";
const button = (name: string) => screen.getByRole("button", { name });
const absent = (name: string) => expect(screen.queryByRole("button", { name })).toBeNull();
const click = async (name: string) => { await act(async () => { fireEvent.click(button(name)); }); };
const canLeave = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

beforeEach(() => setLocale("en"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function host() {
  const read = vi.fn<() => Promise<unknown>>().mockResolvedValueOnce([original]).mockResolvedValue([twin]);
  const change = vi.fn<() => Promise<unknown>>().mockRejectedValue(Error("mail_conflict"));
  const save = vi.fn<() => Promise<unknown>>().mockResolvedValue({ id: "new", revision: 1 });
  const invoke = vi.fn(async request => {
    switch (request.kind) {
      case "accounts": return [{ id: "one", provider: "gmail", address: "writer@example.test" }];
      case "drafts": return read();
      case "pickAttachment":
      case "removeAttachment": return change();
      case "save": return save();
      default: throw Error("unexpected");
    }
  });
  return { invoke: invoke as Invoke, calls: invoke.mock.calls, read, change, save };
}

async function open() {
  const api = host();
  const app = render(<Mail invoke={api.invoke} />);
  await screen.findByRole("button", { name: original.subject });
  await click(original.subject);
  return { ...api, app };
}

function expectTextOnly() {
  expect(screen.getByLabelText("Recipient")).toHaveProperty("value", original.recipient);
  expect(screen.getByLabelText("Mail subject")).toHaveProperty("value", original.subject);
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", original.body);
  expect(screen.getByRole("alert").textContent).toMatch(/original draft was not found.*without attachments or reply links/i);
  expect(screen.queryByText(/notes\.txt|Changing the recipient or subject/)).toBeNull();
  expect(canLeave()).toBe(false);
  expect(button("Save draft").matches(":disabled")).toBe(true);
  for (const name of [pick, remove, "Delete draft", "Send", "Check original draft"]) absent(name);
}

it.each([pick, remove])("keeps the editor detached from an identical draft after %s", async action => {
  const { calls, read } = await open();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  await click(action);
  expectTextOnly();
  expect(button(original.subject).getAttribute("aria-pressed")).toBe("false");
  expect(document.activeElement).toBe(button(copy));
  fireEvent.change(screen.getByLabelText("Message body"), { target: { value: "Later text" } });
  await click("Reload drafts");
  expect(confirm).toHaveBeenCalledExactlyOnceWith("Discard unsaved draft changes?");
  expect(read).toHaveBeenCalledTimes(2);
  await click(copy);
  expect(calls.map(([request]) => request.kind)).toEqual([
    "accounts", "drafts", action === pick ? "pickAttachment" : "removeAttachment", "drafts", "save", "drafts",
  ]);
  expect(calls[4][0]).toEqual({ kind: "save", id: undefined, revision: 0, account: "one",
    subject: original.subject, recipient: original.recipient, body: "Later text" });
  expect(screen.getByText("Saved as a new draft.")).toBeTruthy();
  expect(canLeave()).toBe(true);
  absent(remove);
});

it("keeps text if the draft disappears after a successful update and allows explicit discard", async () => {
  const { calls, change, read } = await open();
  change.mockResolvedValueOnce({ changed: true, revision: 4 });
  read.mockResolvedValue([]);
  await click(remove);
  expectTextOnly();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await click("New draft");
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "");
  expect(canLeave()).toBe(true);
  absent(copy);
  expect(calls.map(([request]) => request.kind)).toEqual(["accounts", "drafts", "removeAttachment", "drafts"]);
});

it.each(["unavailable", "malformed", "wrong account"])("waits for a complete read after %s without replay", async failure => {
  const { change, read, calls } = await open();
  if (failure === "unavailable") read.mockRejectedValueOnce(Error("mail_storage"));
  else read.mockResolvedValueOnce(failure === "malformed" ? [twin, null] : [{ ...twin, account: "two" }]);
  await click(pick);
  absent(copy);
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", original.body);
  await click("Reload draft attachments");
  expectTextOnly();
  expect(change).toHaveBeenCalledOnce();
  expect(calls.slice(3)).toEqual([[{ kind: "drafts", account: "one" }], [{ kind: "drafts", account: "one" }]]);
});

it("leaves the original selection intact on picker cancellation", async () => {
  const { read, change } = await open();
  change.mockResolvedValueOnce({ changed: false });
  await click(pick);
  absent(copy);
  expect(button(remove).matches(":disabled")).toBe(false);
  expect(read).toHaveBeenCalledOnce();
  expect(canLeave()).toBe(true);
});

it("ignores a missing draft reported after a profile switch", async () => {
  const { app, read } = await open();
  let finish!: () => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve([]); }));
  await click(remove);
  const next = host();
  app.rerender(<Mail invoke={next.invoke} />);
  await screen.findByRole("button", { name: original.subject });
  await act(async () => { finish(); });
  absent(copy);
  expect(canLeave()).toBe(true);
  expect(next.change).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "");
});

it("reconciles a lost text-copy receipt without writing twice or replacing later edits", async () => {
  const { read, change, save } = await open();
  await click(remove);
  expectTextOnly();
  save.mockRejectedValueOnce(Error("mail_storage"));
  read.mockResolvedValue([twin, { ...twin, id: "copy", revision: 1 }]);
  await click(copy);
  expect(button("Open matching draft")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Message body"), { target: { value: "Later notes" } });
  await click("Use matching draft and keep edits");
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "Later notes");
  expect(button("Save draft").matches(":disabled")).toBe(false);
  expect(canLeave()).toBe(false);
  expect(save).toHaveBeenCalledOnce();
  expect(change).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledTimes(4);
  absent(remove);
});
