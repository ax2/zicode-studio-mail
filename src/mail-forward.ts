import type { Draft, Invoke } from "./index";
import type { Attachment, MessageRef } from "./MailAttachments";
import { validDraftList } from "./mail-draft-list";

export function canCopyAttachments(files: Attachment[]) {
  const ids = new Set<number>();
  for (const file of files) {
    if (file?.forwardVersion !== 1 || typeof file.selection !== "string" || !file.selection.trim() ||
        !Number.isSafeInteger(file.id) || file.id < 0 || ids.has(file.id) ||
        typeof file.name !== "string" || !Number.isSafeInteger(file.size) || file.size < 0) return false;
    ids.add(file.id);
  }
  return files.length > 0;
}

export async function forwardMessage(invoke: Invoke, message: MessageRef, files: Attachment[] = []) {
  if (files.length && !canCopyAttachments(files)) throw Error("mail_inbox_changed");
  const draft = files.length
    ? await invoke<Draft>({ kind: "forwardWithAttachmentsV1", ...message,
      parts: files.map(({ id, selection }) => ({ id, selection })) })
    : await invoke<Draft>({ kind: "forwardDraft", ...message });

  // A write can succeed even when the receipt belongs to a different operation.
  // Keep the editor untouched and let the user check the original account.
  if (!validDraftList([draft], message.accountId) || draft.recipient !== "" || draft.gmailReply ||
      (draft.attachments?.length ?? 0) !== files.length || files.some((file, index) => {
        const copy = draft.attachments?.[index];
        return copy?.name !== file.name || copy.size !== file.size;
      })) {
    throw Error("mail_draft_unconfirmed");
  }
  return draft;
}
