import type { MessageRef } from "./MailAttachments";

type Fields = Record<string, unknown>;

export function isMailRecord(value: unknown): value is Fields {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Older hosts omit some identifiers. Every field they do return must match
// the message selected by the caller.
export function matchesMessage(row: unknown, message: MessageRef, kind: "message" | "part" = "message"): row is Fields {
  if (!isMailRecord(row)) return false;
  if (("account" in row && row.account !== message.accountId) ||
      ("accountId" in row && row.accountId !== message.accountId)) return false;
  if ("id" in message) {
    // Labels can differ. An attachment id identifies a MIME part, not a message.
    return (!("provider" in row) || row.provider === "gmail") &&
      (kind === "part" || !("id" in row) || row.id === message.id);
  }
  return (!("provider" in row) || row.provider === "alibaba") &&
    (!("folder" in row) || row.folder === (message.folder ?? "INBOX")) &&
    (!("uid" in row) || row.uid === message.uid) &&
    (!("uidValidity" in row) || row.uidValidity === message.uidValidity) &&
    (!("epoch" in row) || row.epoch === message.uidValidity);
}
