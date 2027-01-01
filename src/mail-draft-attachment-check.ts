import { t } from "@zicode/studio-sdk";
import type { Draft } from "./index";
import { draftTextCopy } from "./use-draft-change";

type FileInfo = NonNullable<Draft["attachments"]>[number];
export type AttachmentIntent = { kind: "pick" } | { kind: "add"; file: FileInfo } | { kind: "remove"; id: string };
export type AttachmentRefresh = {
  account: string;
  id: string;
  revision: number;
  intent: AttachmentIntent;
  receiptError?: string;
  conflict?: boolean;
};

export function reviewAttachmentChange(target: AttachmentRefresh, before: Draft, rows: Draft[]) {
  const latest = rows.find(row => row.id === target.id);
  if (!latest) return { draft: draftTextCopy(before), state: "delete-missing", notice: "" } as const;
  if (latest.revision < target.revision) throw Error("mail_conflict");
  return { draft: latest, state: "clean", notice: attachmentWarning(target, before, latest) } as const;
}

function attachmentWarning(target: AttachmentRefresh, before: Draft, latest: Draft) {
  if (latest.revision === before.revision && target.receiptError) return target.receiptError;

  // A newer revision may reflect an unrelated edit in another window.
  const files = latest.attachments ?? [];
  const { intent } = target;
  if (intent.kind === "remove") {
    return files.some(file => file.id === intent.id)
      ? t("The attachment is still in the latest draft. Check the file before removing it.") : "";
  }
  if (intent.kind === "add") {
    const expected = intent.file;
    if (files.some(file => file.id === expected.id && file.name === expected.name && file.size === expected.size)) return "";
    return t("The attachment was not added. Review the latest draft before trying again.");
  }

  // The native picker does not expose the chosen file's id. A conflict
  // rejects this operation even if another window just added a file.
  const previous = new Map((before.attachments ?? []).map(file => [file.id, file]));
  const added = files.filter(file => !previous.has(file.id));
  if (target.conflict || !added.length) return t("The attachment was not added. Review the latest draft before trying again.");
  if (!target.receiptError) return "";
  const preserved = files.every(file => {
    const old = previous.get(file.id);
    return !old || (file.name === old.name && file.size === old.size);
  });
  const onlyAddition = latest.revision === before.revision + 1 && added.length === 1 &&
    files.length === previous.size + 1 && preserved && latest.recipient === before.recipient &&
    latest.subject === before.subject && latest.body === before.body && !!latest.gmailReply === !!before.gmailReply;
  return onlyAddition ? "" : t("Could not confirm which attachment was added. Check the latest draft.");
}
