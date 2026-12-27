import type { Draft } from "../src";
import content from "./sample-note.txt?raw";

export const sampleFile = {
  id: "sample-note-v1", name: "sample-note.txt", size: new TextEncoder().encode(content).byteLength,
};

export function supportsSampleFile(account: unknown) {
  return account === "demo-a" || account === "demo-g";
}

// No paths, user-supplied bytes, or attachment IDs cross this interface.
export function updateSampleFile(drafts: Draft[], request: Record<string, unknown>) {
  const { account, id, revision, action } = request;
  if (Object.keys(request).length !== 5 || !supportsSampleFile(account) || typeof id !== "string" || !id ||
    typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1 || revision >= Number.MAX_SAFE_INTEGER ||
    (action !== "add" && action !== "remove")) throw Error("mail_invalid");
  const index = drafts.findIndex(draft => draft.id === id && draft.revision === revision);
  if (index < 0) throw Error("mail_conflict");
  const draft = drafts[index];
  const files = draft.attachments ?? [];
  const current = files.find(file => file.id === sampleFile.id);
  if (action === "add" ? current : !current || current.name !== sampleFile.name || current.size !== sampleFile.size) {
    throw Error("mail_conflict");
  }
  const attachments = action === "add" ? [...files, { ...sampleFile }] : files.filter(file => file !== current);
  drafts[index] = { ...draft, revision: revision + 1, attachments };
  return { changed: true, revision: revision + 1 };
}
