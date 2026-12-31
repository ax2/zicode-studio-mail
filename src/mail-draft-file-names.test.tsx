import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, expect, it, vi } from "vitest";
import { Mail, type Draft, type Invoke } from "./index";
import { MailDelivery } from "./MailDelivery";
import { SampleDraftFiles } from "./MailDraftAttachments";

const first = { id: "stored-z", name: "review.txt", size: 28 };
const other = { id: "stored-a", name: "agenda.pdf", size: 96 };
const second = { ...first, id: "stored-b" };
const draft = { id: "draft", revision: 3, subject: "Schedule", recipient: "", body: "Review", attachments: [first, other, second] };
const sibling = { ...draft, id: "sibling", subject: "Next", attachments: [second] };
const button = (name: string) => screen.getByRole("button", { name });
const click = async (name: string) => {
  const action = button(name);
  action.focus();
  await act(async () => { fireEvent.click(action); });
};
afterEach(() => { cleanup(); setLocale("en"); });

async function open(saved: Draft, zh = false, lost = false) {
  setLocale(zh ? "zh-CN" : "en");
  const rows = [saved, sibling];
  let fail = false;
  const invoke = vi.fn(async request => {
    if (request.kind === "accounts") return [{ id: "one", provider: zh ? "gmail" : "alibaba", address: "one@example.test" }];
    if (request.kind === "drafts") {
      if (fail) { fail = false; throw Error("mail_storage"); }
      return [...rows];
    }
    if (request.kind === "pickAttachment") return { changed: false };
    if (request.kind !== "removeAttachment") throw Error("Unexpected request");
    const index = rows.findIndex(row => row.id === request.id && row.revision === request.revision);
    const current = rows[index];
    const attachments = current.attachments?.filter(file => file.id !== request.attachment);
    rows[index] = { ...current, revision: current.revision + 1, attachments };
    if (lost) { fail = true; throw Error("mail_storage"); }
    return { changed: true, revision: rows[index].revision };
  });
  const { container } = render(<Mail invoke={invoke as Invoke} />);
  await screen.findByRole("button", { name: draft.subject });
  await click(draft.subject);
  return { invoke, container };
}

it.each([true, false])("numbers only duplicate names, preserving draft order and original IDs (zh=%s)", async zh => {
  const { invoke, container } = await open(draft, zh);
  const remove = zh ? "移除附件" : "Remove attachment";
  const add = zh ? "添加附件" : "Add attachment";
  const row = (n: number) => "review.txt · " + (zh ? "同名 " + n + "/2" : n + " of 2");
  const target = remove + " " + row(2);
  expect(container.textContent).not.toContain("stored-");
  for (const [name, size] of [[row(1), 28], ["agenda.pdf", 96], [row(2), 28]] as const) {
    const action = button(remove + " " + name);
    expect(action.parentElement?.textContent).toContain(name + " (" + size + " B)");
    expect(screen.getByRole("button", { name: remove + " " + name, description: "(" + size + " B)" })).toBe(action);
  }
  await click(add);
  expect(button(target)).toBeTruthy();
  await click(target);
  expect(invoke.mock.calls.slice(-2)).toEqual([
    [{ kind: "removeAttachment", account: "one", id: "draft", revision: 3, attachment: second.id }],
    [{ kind: "drafts", account: "one" }],
  ]);
  expect(document.activeElement).toBe(button(add));
  expect(button(remove + " review.txt")).toBeTruthy();
  expect(container.textContent).not.toContain(row(1));
  await click(sibling.subject);
  expect(screen.getByRole("button", { name: remove, description: "review.txt (28 B)" })).toBeTruthy();
  await click(remove);
  expect(invoke).toHaveBeenCalledWith({ kind: "removeAttachment", account: "one", id: sibling.id, revision: 3, attachment: second.id });
});

it("retains original spelling and numbers repeated display names, including unnamed files", async () => {
  const files = ["résumé  été", "re\u0301sume\u0301\tété", "  ", "", "Unnamed attachment"]
    .map((name, i) => ({ name, size: i, id: "item-" + i }));
  const { container, invoke } = await open({ ...draft, attachments: files });
  const names = [...container.querySelectorAll("bdi")].map(node => node.textContent);
  expect(names).toEqual(expect.arrayContaining(files.slice(0, 2).map(file => file.name)));
  const actions = screen.getAllByRole("button", { name: /^Remove attachment / });
  expect(actions.map(action => action.getAttribute("aria-label"))).toEqual([
    "Remove attachment " + files[0].name + " · 1 of 2",
    "Remove attachment " + files[1].name + " · 2 of 2",
    ...[1, 2, 3].map(n => "Remove attachment Unnamed attachment · " + n + " of 3"),
  ]);
  fireEvent.change(screen.getByLabelText("Message body"), { target: { value: "Keep editing" } });
  expect(actions.every(action => action.matches(":disabled"))).toBe(true);
  fireEvent.click(actions[1]);
  expect(invoke.mock.calls.map(([r]) => r.kind)).toEqual(["accounts", "drafts"]);
});

it("reconciles a lost receipt using only reads and recalculates the remaining positions", async () => {
  const third = { ...first, id: "stored-c", size: 75 };
  const { invoke } = await open({ ...draft, attachments: [...draft.attachments, third] }, false, true);
  await click("Remove attachment review.txt · 2 of 3");
  expect(document.activeElement).toBe(button("Reload draft attachments"));
  expect(screen.queryByRole("button", { name: /^Remove attachment/ })).toBeNull();
  await click("Reload draft attachments");
  expect(screen.getByRole("button", { name: "Remove attachment review.txt · 2 of 2", description: "(75 B)" })).toBeTruthy();
  expect(invoke.mock.calls.map(([r]) => r.kind)).toEqual(["accounts", "drafts", "removeAttachment", "drafts", "drafts"]);
  await click("Remove attachment review.txt · 2 of 2");
  expect(invoke).toHaveBeenCalledWith({ kind: "removeAttachment", id: draft.id, account: "one", revision: 4, attachment: third.id });
});

it.each(["alibaba", "gmail"] as const)("keeps the same filenames and order when reviewing drafts in %s", async provider => {
  const zh = provider === "gmail";
  setLocale(zh ? "zh-CN" : "en");
  const invoke = vi.fn().mockResolvedValue(provider === "gmail" ? null : { status: null });
  render(<MailDelivery provider={provider} id="one" configured address="one@example.test"
    draft={{ ...draft, recipient: "lin@example.test" }} invoke={invoke as Invoke} />);
  const review = zh ? "核对并发送" : "Review before sending";
  await waitFor(() => expect(button(review).matches(":disabled")).toBe(false));
  await click(review);
  expect(screen.getAllByRole("listitem").map(row => row.textContent)).toEqual([
    "review.txt · " + (zh ? "同名 1/2" : "1 of 2") + " (28 B)",
    "agenda.pdf (96 B)",
    "review.txt · " + (zh ? "同名 2/2" : "2 of 2") + " (28 B)",
  ]);
  await click(zh ? "取消" : "Cancel");
  expect(document.activeElement).toBe(button(review));
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ kind: "delivery", accountId: "one", draftId: draft.id, revision: 3 });
});

it.each(["en", "zh-CN"] as const)("numbers matching draft names only after opening the isolated list in %s", async locale => {
  const zh = locale === "zh-CN";
  setLocale(locale);
  const { container } = render(<SampleDraftFiles files={draft.attachments} />);
  const toggle = zh ? "草稿附件（3）" : "Draft attachments (3)";
  expect(container.textContent).toBe(toggle);
  await click(toggle);
  expect(button(toggle).getAttribute("aria-expanded")).toBe("true");
  expect(Array.from(button(toggle).parentElement?.children ?? []).slice(1).map(row => row.textContent)).toEqual([
    "review.txt · " + (zh ? "同名 1/2" : "1 of 2") + " (28 B)",
    "agenda.pdf (96 B)",
    "review.txt · " + (zh ? "同名 2/2" : "2 of 2") + " (28 B)",
  ]);
  expect(screen.getAllByRole("button")).toHaveLength(1);
  expect(container.textContent).not.toContain("stored-");
  await click(toggle);
  expect(container.textContent).toBe(toggle);
});
