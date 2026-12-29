import type { MailAccount } from "./MailAccountManagement";

export type SignatureCheck = "conflict" | "uncertain";
export type MailSignatures = {
  revision: number;
  newMessage: string;
  reply: string;
  pendingCheck?: SignatureCheck; // Local cache only. Never part of the stored signature.
};

export const emptySignatures: MailSignatures = { revision: 0, newMessage: "", reply: "" };

export function different(a: MailSignatures, b: MailSignatures) {
  return a.newMessage !== b.newMessage || a.reply !== b.reply;
}

function validText(text: unknown) {
  return typeof text === "string" && text.length <= 2000 && !/\p{Cc}/u.test(text.replace(/[\n\t]/g, ""));
}

export function signatureSnapshot(rows: MailAccount[], owner: MailAccount, check: SignatureCheck) {
  if (!Array.isArray(rows)) return;
  const matches = rows.filter(row => row?.id === owner.id);
  const row = matches[0];
  if (matches.length !== 1 || row.address !== owner.address || row.provider !== owner.provider) return;

  const previous = owner.signatures ?? emptySignatures;
  const saved = row.signatures;
  if (saved == null) {
    return check === "uncertain" && previous.revision === 0 ? emptySignatures : undefined;
  }
  if (!Number.isSafeInteger(saved.revision) || saved.revision < 1 || saved.revision < previous.revision ||
    !validText(saved.newMessage) || !validText(saved.reply)) return;
  // A conflict requires a newer row. A lost receipt may also mean the write never happened.
  if (saved.revision === previous.revision && (check === "conflict" || different(saved, previous))) return;
  return { revision: saved.revision, newMessage: saved.newMessage, reply: saved.reply };
}

export function confirmsSignature(receipt: unknown, account: string, edit: MailSignatures) {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return false;
  const row = receipt as Record<string, unknown>;
  return Number.isSafeInteger(row.revision) && row.revision === edit.revision + 1 &&
    (row.account === undefined || row.account === account) &&
    (row.newMessage === undefined || row.newMessage === edit.newMessage) &&
    (row.reply === undefined || row.reply === edit.reply);
}
