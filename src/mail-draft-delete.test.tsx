import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Draft, type Invoke } from "./index";
import { draftDeletePrompt } from "./mail-draft-delete";

const saved = {
  id: "jun-id", subject: "Weekly update", recipient: "jun@example.test", revision: 3, body: "Local body",
  attachments: [{ id: "file-id", name: "private.txt", size: 40 }],
};
const other = { ...saved, id: "lin-id", recipient: "lin@example.test", body: "Different text" };
const warning = "Unsaved changes to this draft will also be lost.";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function setup(drafts: Draft[], locale = "en") {
  setLocale(locale);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const local = vi.fn(async request => {
    if (request.kind === "accounts") return [{ id: "a", address: "owner@example.test", provider: "gmail" }];
    if (request.kind === "drafts") return drafts;
    if (request.kind === "save") return { id: request.id, revision: request.revision + 1 };
    if (request.kind === "delete") return null;
    throw Error("Unexpected request");
  });
  render(<Mail isolated invoke={local as Invoke} />);
  await screen.findByRole("button", { name: locale === "en" ? "Reload drafts" : "重新载入草稿" });
  return { local, confirm };
}

const click = async (name: string, index = 0) => {
  const buttons = await screen.findAllByRole("button", { name });
  await act(async () => { fireEvent.click(buttons[index]); });
};
const set = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

it("does not identify a missing, unrelated or different revision as the deletion target", () => {
  expect(draftDeletePrompt([], saved)).toBeNull();
  expect(draftDeletePrompt([other], saved)).toBeNull();
  expect(draftDeletePrompt([{ ...saved, revision: 4 }], saved)).toBeNull();
  const fresh = { ...saved, id: undefined, revision: 0 };
  expect(draftDeletePrompt([fresh], fresh)).toBeNull();
});

it("confirms the saved draft even after all editable fields change, and only deletes that revision", async () => {
  const { local, confirm } = await setup([other, saved]);
  await click(saved.subject, 1);
  set("Recipient", "new@example.test");
  set("Mail subject", "Unsaved title");
  set("Message body", "Unsaved body");
  const before = local.mock.calls.length;
  await click("Delete draft");
  const message = "Delete this local draft?\n" + warning + "\n\nSaved subject · Weekly update\nSaved recipient · jun@example.test";
  expect(confirm).toHaveBeenCalledExactlyOnceWith(message);
  expect(local.mock.calls).toHaveLength(before);
  expect(screen.getByLabelText("Recipient")).toHaveProperty("value", "new@example.test");
  expect(screen.getByLabelText("Mail subject")).toHaveProperty("value", "Unsaved title");
  expect(screen.getByLabelText("Message body")).toHaveProperty("value", "Unsaved body");
  expect(screen.getByRole("button", { name: "Save draft" }).matches(":disabled")).toBe(false);
  confirm.mockReturnValueOnce(true);
  await click("Delete draft");
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(confirm).toHaveBeenLastCalledWith(message);
  expect(local.mock.calls.slice(before)).toEqual([[{ kind: "delete", account: "a", id: "jun-id", revision: 3 }]]);
  await click(other.subject);
  expect(screen.getByLabelText("Recipient")).toHaveProperty("value", other.recipient);
});

it("uses the most recently saved version, without warning for identical values", async () => {
  const { confirm } = await setup([saved]);
  await click(saved.subject);
  set("Mail subject", "New saved title");
  set("Recipient", "updated@example.test");
  await click("Save draft");
  set("Message body", "Changed");
  set("Message body", saved.body);
  await click("Delete draft");
  expect(confirm).toHaveBeenCalledExactlyOnceWith(
    "Delete this local draft?\n\nSaved subject · New saved title\nSaved recipient · updated@example.test");
  set("Message body", "Body-only change");
  await click("Delete draft");
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining(warning));
});

it("describes missing saved fields in Chinese and omits the draft body and attachments", async () => {
  const { confirm } = await setup([{ ...saved, subject: "", recipient: "" }], "zh-CN");
  await click("未命名草稿");
  set("邮件正文", "未保存的正文");
  await click("删除草稿");
  expect(confirm).toHaveBeenCalledExactlyOnceWith(
    "删除这封本地草稿？\n这封草稿未保存的修改也会丢失。\n\n已保存的主题 · 无主题\n已保存的收件人 · 未填写");
});

it("keeps long or direction-changing fields on their own lines without hiding the warning", async () => {
  const draft = { ...saved, subject: "A\t\n\u202e" + "📧".repeat(300) + "Z", recipient: "甲\u2028\u2066乙@example.test" };
  const { confirm } = await setup([draft]);
  const first = screen.getByRole("button", { name: /^A/ });
  await act(async () => { fireEvent.click(first); });
  set("Message body", "Changed");
  await click("Delete draft");
  const text = String(confirm.mock.calls[0][0]);
  expect(text.split("\n")).toEqual(["Delete this local draft?", warning, "",
    expect.stringMatching(/^Saved subject · A 📧+…📧+Z$/u), "Saved recipient · 甲 乙@example.test"]);
  expect(Array.from(text).length).toBeLessThan(250);
});
