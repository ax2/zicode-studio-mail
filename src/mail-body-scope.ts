import type { Invoke } from "./index";
import type { MessageRef } from "./MailAttachments";

type Fields = Record<string, unknown>;
type Operation = "cachedBody" | "read";

export const unverifiableMessage = "Could not verify this message. Try again.";

export function cachedBodyFailure(reason: unknown) {
  return String(reason).replace(/^Error:\s*/, "") === "mail_body_invalid"
    ? unverifiableMessage : "Could not access local mail data.";
}

function record(value: unknown): value is Fields {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Older search adapters return only the text. Check every identity they do
// supply, including the nested summary, before reading any display fields.
function matches(row: Fields, message: MessageRef, kind: "message" | "part" = "message") {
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

function nonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function validBody(body: unknown, message: MessageRef) {
  if (!record(body) || !matches(body, message)) return false;
  const { summary, attachments, inlineImages, html } = body;
  if (summary !== undefined && (!record(summary) || !matches(summary, message))) return false;
  const text = "id" in message ? body.plainText : body.text;
  if ((text === undefined && html === undefined) ||
    (text != null && typeof text !== "string") || (html != null && typeof html !== "string")) return false;
  if (inlineImages !== undefined) {
    if (!Array.isArray(inlineImages)) return false;
    for (const image of inlineImages) {
      if (!record(image) || !matches(image, message, "part") ||
        typeof image.cid !== "string" || typeof image.src !== "string") return false;
    }
  }
  if (attachments !== undefined) {
    if (!Array.isArray(attachments)) return false;
    const seen = new Set<number>();
    for (const item of attachments) {
      if (!record(item) || !matches(item, message, "part") || !nonnegativeInteger(item.id) || seen.has(item.id) ||
        typeof item.name !== "string" || !nonnegativeInteger(item.size) ||
        (item.selection != null && typeof item.selection !== "string")) return false;
      seen.add(item.id);
    }
  }
  return true;
}

export function readMailBody<T>(invoke: Invoke, message: MessageRef, kind: "read"): Promise<T>;
export function readMailBody<T>(invoke: Invoke, message: MessageRef, kind: Operation): Promise<T | null>;
export async function readMailBody<T>(invoke: Invoke, message: MessageRef, kind: Operation) {
  const body = await invoke<T | null>({ kind, ...message });
  if (body === null && kind === "cachedBody") return null;
  // A bad cache response is not a cache miss. Never auto-download on this error.
  if (!validBody(body, message)) throw Error("mail_body_invalid");
  return body;
}
