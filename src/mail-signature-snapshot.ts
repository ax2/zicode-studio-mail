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

function matchesOwner(value: unknown, id: string): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (!("account" in value) || value.account === id) && (!("accountId" in value) || value.accountId === id);
}

export function signaturesFor(owner: MailAccount | undefined): MailSignatures {
  if (!owner || owner.signatures == null) return emptySignatures;
  // A different account's revision is not a baseline for the next read.
  return matchesOwner(owner.signatures, owner.id) ? owner.signatures : { ...emptySignatures, pendingCheck: "uncertain" };
}

export function signatureSnapshot(rows: MailAccount[], owner: MailAccount, check: SignatureCheck) {
  if (!Array.isArray(rows)) return;
  const matches = rows.filter(row => row?.id === owner.id);
  const row = matches[0];
  if (matches.length !== 1 || row.address !== owner.address || row.provider !== owner.provider) return;

  const previous = signaturesFor(owner);
  const saved = row.signatures;
  if (saved == null) {
    return check === "uncertain" && previous.revision === 0 ? emptySignatures : undefined;
  }
  if (!matchesOwner(saved, owner.id) || !Number.isSafeInteger(saved.revision) ||
    saved.revision < 1 || saved.revision < previous.revision || !validText(saved.newMessage) || !validText(saved.reply)) return;
  // A conflict requires a newer row. A lost receipt may also mean the write never happened.
  if (saved.revision === previous.revision && (check === "conflict" || different(saved, previous))) return;
  return { revision: saved.revision, newMessage: saved.newMessage, reply: saved.reply };
}

export function confirmsSignature(receipt: unknown, account: string, edit: MailSignatures) {
  return matchesOwner(receipt, account) &&
    Number.isSafeInteger(receipt.revision) && receipt.revision === edit.revision + 1 &&
    (receipt.newMessage === undefined || receipt.newMessage === edit.newMessage) &&
    (receipt.reply === undefined || receipt.reply === edit.reply);
}
