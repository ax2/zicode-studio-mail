import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, expect, it, vi } from "vitest";
import { Mail, type Invoke } from "../src";
import { memoryMail } from "./memory";
import { sampleDraftControl } from "./sample-draft-actions";

const save = { kind: "save", account: "demo-a", revision: 0, recipient: "", subject: "Offline fixture", body: "Local" };
const add = "Add sample attachment";
const remove = "Remove sample attachment";
const button = (name: string) => screen.getByRole("button", { name });

afterEach(() => { cleanup(); setLocale("en"); });

async function open(invoke: Invoke, { isolated = true, enabled = true, zh = false } = {}) {
  setLocale(zh ? "zh-CN" : "en");
  const draft = await invoke<{ id: string; revision: number }>(save);
  render(<Mail isolated={isolated} invoke={invoke} sampleDraftFile={enabled ? sampleDraftControl(invoke, zh) : undefined} />);
  const row = await screen.findByRole("button", { name: save.subject });
  expect(screen.queryByRole("button", { name: /sample attachment|样例附件/ })).toBeNull();
  await act(async () => { fireEvent.click(row); });
  return draft;
}

it.each([false, true])("shows the name and size, suppresses repeated activation and keeps focus (zh=%s)", async zh => {
  const local = vi.fn(memoryMail());
  const saved = await open(local as Invoke, { zh });
  const attach = button(zh ? "添加样例附件" : add);
  const body = screen.getByLabelText(zh ? "邮件正文" : "Message body");
  expect(screen.getByRole("button", { description: (zh ? "本地样例" : "Local sample") + " · sample-note.txt · 28 B" })).toBe(attach);
  expect(screen.queryByRole("button", { name: /^(Send|发送|Add attachment|添加附件)$/ })).toBeNull();
  fireEvent.change(body, { target: { value: "Editing" } });
  expect(attach.matches(":disabled")).toBe(true);
  const hint = zh ? "请先保存草稿" : "Save the draft first";
  expect(screen.getByText(new RegExp(hint))).toBeTruthy();
  await act(async () => { fireEvent.click(button(zh ? "保存草稿" : "Save draft")); });
  expect(attach.matches(":disabled")).toBe(false);
  expect(screen.queryByText(new RegExp(hint))).toBeNull();
  attach.focus();
  await act(async () => { fireEvent.click(attach, { detail: 1 }); });
  const detach = button(zh ? "移除样例附件" : remove);
  expect(screen.getByRole("button", { description: (zh ? "已附加" : "Attached") + " · sample-note.txt · 28 B" })).toBe(detach);
  expect(document.activeElement).toBe(detach);
  await act(async () => { fireEvent.click(detach, { detail: 2 }); });
  expect(fireEvent.keyDown(detach, { key: "Enter", repeat: true })).toBe(false);
  expect(fireEvent.keyDown(detach, { key: " ", repeat: true })).toBe(false);
  const changes = () => local.mock.calls.flat().filter(request => request.kind === "sampleDraftAttachment");
  const target = { kind: "sampleDraftAttachment", account: save.account, id: saved.id, revision: saved.revision + 1 };
  expect(changes()).toEqual([{ ...target, action: "add" }]);
  await act(async () => { fireEvent.click(detach); });
  expect(changes()).toEqual([{ ...target, action: "add" }, { ...target, action: "remove", revision: 3 }]);
  expect(document.activeElement).toBe(button(zh ? "添加样例附件" : add));
});

it.each([true, false])("keeps a missing receipt or read failure read-only until recovery (lost=%s)", async lost => {
  const local = memoryMail();
  let writes = 0;
  let reads = 0;
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const invoke = (async (request: Record<string, unknown>) => {
    if (request.kind === "sampleDraftAttachment") {
      writes++;
      await pending;
      const result = await local(request);
      if (lost) throw Error("mail_storage");
      return result;
    }
    if (writes && request.kind === "drafts" && ++reads === 1) throw Error("mail_storage");
    return local(request);
  }) as Invoke;
  await open(invoke);
  const attach = button(add);
  attach.focus();
  fireEvent.click(attach);
  expect(attach.matches(":disabled")).toBe(true);
  expect(button("Delete draft").matches(":disabled")).toBe(true);
  await act(async () => { finish(); });
  const reload = button("Reload draft attachments");
  expect(document.activeElement).toBe(reload);
  expect(screen.queryByRole("button", { name: /sample attachment/ })).toBeNull();
  expect(screen.getByLabelText("Message body").matches(":disabled")).toBe(true);
  await act(async () => { fireEvent.click(reload); });
  expect(button(remove).matches(":disabled")).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();
  expect([writes, reads]).toEqual([1, 2]);
});

it.each([[false, true], [true, false]])("requires isolation and explicit support (isolated=%s, enabled=%s)", async (isolated, enabled) => {
  await open(memoryMail(), { isolated, enabled });
  expect(screen.queryByRole("button", { name: add })).toBeNull();
  expect(!!screen.queryByRole("button", { name: "Add attachment" })).toBe(!isolated);
});

it.each(["add", "remove"])("keeps the sample action available after a conflicting %s changed only another file", async action => {
  const local = memoryMail();
  const other = { id: "another-file", name: "sample-note.txt", size: 28 };
  let writes = 0;
  const invoke = (async (request: Record<string, unknown>) => {
    if (request.kind === "sampleDraftAttachment") {
      writes++;
      throw Error("mail_conflict");
    }
    if (request.kind === "drafts") {
      const rows = await local<{ revision: number }[]>(request);
      const sample = { ...other, id: "sample-note-v1" };
      return rows.map(row => ({ ...row, revision: row.revision + writes,
        attachments: [...(action === "remove" ? [sample] : []), ...(writes ? [other] : [])] }));
    }
    return local(request);
  }) as Invoke;
  await open(invoke);
  const label = action === "remove" ? remove : add;
  await act(async () => { fireEvent.click(button(label)); });
  expect(screen.getByRole("alert").textContent).toContain(action === "add" ? "was not added" : "is still in");
  expect(button(label).matches(":disabled")).toBe(false);
  expect(writes).toBe(1);
});
