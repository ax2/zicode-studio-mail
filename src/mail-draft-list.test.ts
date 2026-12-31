import { expect, it } from "vitest";
import type { Invoke } from "./index";
import { readDrafts } from "./mail-draft-list";

const draft = { id: "a", revision: 1, recipient: "", subject: "", body: "" };
const file = { id: "one", name: "Notes.txt", size: 0 };

function read(value: unknown) {
  const invoke = (async () => value) as Invoke;
  return readDrafts(invoke, "account");
}

it("accepts empty drafts, optional metadata and same-name files with distinct IDs", async () => {
  const rows = [
    draft,
    { ...draft, id: "b", gmailReply: false, attachments: [file, { ...file, id: "two" }] },
    { ...draft, id: "c", account: "account", accountId: "account", gmailReply: true, attachments: [file] },
  ];
  await expect(read([])).resolves.toEqual([]);
  await expect(read(rows)).resolves.toEqual(rows);
});

it.each([
  ["missing list", undefined],
  ["not a list", { drafts: [] }],
  ["null draft", [draft, null]],
  ["blank ID", [{ ...draft, id: "  " }]],
  ["non-string ID", [{ ...draft, id: 1 }]],
  ["reused ID", [draft, { ...draft, revision: 2 }]],
  ["other owner", [{ ...draft, account: "other" }]],
  ["other account ID", [{ ...draft, accountId: "other" }]],
  ["conflicting account fields", [{ ...draft, account: "account", accountId: "other" }]],
  ["missing revision", [{ ...draft, revision: undefined }]],
  ["unsaved revision", [{ ...draft, revision: 0 }]],
  ["unsafe revision", [{ ...draft, revision: Number.MAX_SAFE_INTEGER + 1 }]],
  ["invalid recipient", [{ ...draft, recipient: {} }]],
  ["invalid subject", [{ ...draft, subject: 42 }]],
  ["missing body", [{ ...draft, body: undefined }]],
  ["invalid reply marker", [{ ...draft, gmailReply: "false" }]],
  ["not a file list", [{ ...draft, attachments: null }]],
  ["missing file", [{ ...draft, attachments: [file, null] }]],
  ["reused file ID", [{ ...draft, attachments: [file, file] }]],
  ["missing file ID", [{ ...draft, attachments: [{ ...file, id: "" }] }]],
  ["invalid filename", [{ ...draft, attachments: [{ ...file, name: {} }] }]],
  ["invalid byte count", [{ ...draft, attachments: [{ ...file, size: -1 }] }]],
] as const)("rejects the full draft list on %s", async (_, value) => {
  await expect(read(value)).rejects.toThrow("mail_storage");
});
