import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, expect, it, vi } from "vitest";
import { Mail, type Draft, type Invoke } from "./index";

const first = { id: "first", name: "notes.txt", size: 14 };
const second = { ...first, id: "second" };
const original = { id: "draft", subject: "Planning", body: "Original", recipient: "", revision: 4, attachments: [first, second] };
const latest = { ...original, revision: 5, body: "Edited elsewhere" };
const remove = "Remove attachment notes.txt · 2 of 2";
const add = "Add attachment";
const missing = "The attachment was not added. Review the latest draft before trying again.";
const retained = "The attachment is still in the latest draft. Check the file before removing it.";
const ambiguous = "Could not confirm which attachment was added. Check the latest draft.";
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const click = (name: string) => act(async () => { fireEvent.click(button(name)); });
afterEach(() => { cleanup(); setLocale("en"); });

async function open(saved: Draft, error = "mail_conflict", failRead = false) {
  setLocale("en");
  let attempted = false;
  const invoke = vi.fn(async request => {
    if (request.kind === "accounts") return [{ id: "a", provider: "gmail", address: "writer@example.test" }];
    if (request.kind === "drafts") {
      if (!attempted) return [original];
      if (failRead) { failRead = false; throw Error("mail_storage"); }
      return [saved];
    }
    if (request.kind !== "pickAttachment" && request.kind !== "removeAttachment") throw Error("unexpected");
    attempted = true;
    if (error) throw Error(error);
    return { changed: true, revision: 5 };
  });
  render(<Mail invoke={invoke as Invoke} />);
  await screen.findByText(original.subject);
  await click(original.subject);
  return invoke;
}

it.each([add, remove])("does not treat a text-only update as a successful %s", async name => {
  const invoke = await open(latest);
  await click(name);
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", latest.body);
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toBe(name === add ? missing : retained);
  expect(alert.closest("fieldset")).toBe(button(name).closest("fieldset"));
  expect(button(name).matches(":disabled")).toBe(false);
  expect(invoke.mock.calls.map(([r]) => r.kind)).toEqual(["accounts", "drafts", name === add ? "pickAttachment" : "removeAttachment", "drafts"]);
});

it.each(["mail_storage", "mail_conflict", ""])("notices that a different duplicate was removed after %s", async error => {
  const invoke = await open({ ...latest, attachments: [second] }, error, true);
  await click(remove);
  await click("Reload draft attachments");
  expect(screen.getByRole("alert").textContent).toBe(retained);
  expect(button("Remove attachment").matches(":disabled")).toBe(false);
  expect(invoke.mock.calls[2][0]).toEqual({ kind: "removeAttachment", id: "draft", revision: 4, account: "a", attachment: "second" });
  expect(invoke.mock.calls.map(([r]) => r.kind)).toEqual(["accounts", "drafts", "removeAttachment", "drafts", "drafts"]);
});

it("never assumes another window's new file came from a rejected picker", async () => {
  await open({ ...latest, attachments: [...original.attachments, { ...first, id: "other" }] });
  await click(add);
  expect(screen.getByRole("alert").textContent).toBe(missing);
  expect(button("Remove attachment notes.txt · 3 of 3")).toBeTruthy();
});

it.each(["replaced", "several", "later", "edited"])("flags an ambiguous picker result after a lost receipt (%s)", async kind => {
  const added = { ...first, id: "other" };
  const attachments = kind === "replaced" ? [first, added] : [...original.attachments, added];
  if (kind === "several") attachments.push({ ...first, id: "extra" });
  const invoke = await open({ ...original, revision: kind === "later" ? 7 : 5, attachments,
    body: kind === "edited" ? "Different text" : original.body }, "mail_storage");
  await click(add);
  expect(screen.getByRole("alert").textContent).toBe(ambiguous);
  expect(invoke.mock.calls.map(([r]) => r.kind)).toEqual(["accounts", "drafts", "pickAttachment", "drafts"]);
});

it("keeps a confirmed removal quiet even if another same-name file remains", async () => {
  await open({ ...latest, attachments: [first] }, "mail_storage");
  await click(remove);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(button("Remove attachment").matches(":disabled")).toBe(false);
});

it("binds a manual retry to the refreshed revision, with no automatic second mutation", async () => {
  const invoke = await open(latest);
  await click(remove);
  expect(screen.getByRole("alert").textContent).toBe(retained);
  expect(invoke).toHaveBeenCalledTimes(4);
  await click(remove);
  expect(invoke.mock.calls[4][0]).toEqual({ kind: "removeAttachment", id: "draft", revision: 5, account: "a", attachment: "second" });
  await click("New draft");
  expect(screen.queryByRole("alert")).toBeNull();
});
