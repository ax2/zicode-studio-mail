import { expect, it } from "vitest";
import type { Draft } from "../src";
import { memoryMail } from "./memory";
import { withSamples } from "./fixtures";

const save = { kind: "save", account: "demo-a", revision: 0, subject: "Sample", body: "First", recipient: "" };
const add = { kind: "sampleDraftAttachment", action: "add" };
const row = { kind: "drafts", account: "demo-a" };

it.each(["demo-a", "demo-g"])("keeps a fixed attachment scoped to one saved draft in %s", async account => {
  const local = withSamples(memoryMail());
  const draft = await local<{ id: string; revision: number }>({ ...save, account });
  const request = { ...add, account, ...draft };
  const other = await local<{ id: string; revision: number }>({ ...save, account });
  const list = () => local<Draft[]>({ ...row, account });
  await expect(local(request)).resolves.toEqual({ changed: true, revision: 2 });
  const original = (await list()).find(item => item.id === draft.id);
  expect(original?.revision).toBe(2);
  expect(original?.attachments).toEqual([{ id: "sample-note-v1", name: "sample-note.txt",
    size: new TextEncoder().encode("Studio Mail · 离线样例\n").byteLength }]);
  const saved = structuredClone(original?.attachments);
  expect((await list()).find(item => item.id === other.id)?.attachments ?? []).toEqual([]);
  expect(await local({ ...row, account: account === "demo-a" ? "demo-g" : "demo-a" })).toEqual([]);
  await expect(local(request)).rejects.toThrow("mail_conflict");
  await expect(local({ ...request, revision: 2 })).rejects.toThrow("mail_conflict");
  await expect(local({ ...request, revision: 2, account: account === "demo-a" ? "demo-g" : "demo-a",
    action: "remove" })).rejects.toThrow("mail_conflict");
  if (original?.attachments) original.attachments[0].name = "mutated";
  const update = await local({ ...save, account, id: draft.id, body: "Second", revision: 2 });
  expect(update).toEqual({ id: draft.id, revision: 3 });
  expect((await list()).find(item => item.id === draft.id)?.attachments).toEqual(saved);
  const remove = { ...request, action: "remove", revision: 3 };
  expect(await local(remove)).toEqual({ changed: true, revision: 4 });
  await expect(local({ ...remove, revision: 4 })).rejects.toThrow("mail_conflict");
  expect((await list()).find(item => item.id === draft.id)).toMatchObject({ body: "Second", revision: 4, attachments: [] });
  expect(await memoryMail()({ ...row, account })).toEqual([]);
});

it("rejects extra file input and stale or malformed operations without a partial write", async () => {
  const local = memoryMail();
  const draft = await local<{ id: string; revision: number }>(save);
  const request = { ...add, ...draft, account: save.account };
  for (const extra of [{ path: "not-a-file" }, { name: "another" }, { content: "extra" },
    { attachment: "another" }, { action: "replace" }, { action: ["add"] }, { account: [save.account] },
    { revision: "1" }, { revision: 0 }, { id: "" }]) {
    await expect(local({ ...request, ...extra })).rejects.toThrow("mail_invalid");
  }
  await expect(local({ ...request, account: "other" })).rejects.toThrow();
  expect(await local(row)).toEqual([{ ...draft, body: save.body, subject: save.subject, recipient: "" }]);
});
