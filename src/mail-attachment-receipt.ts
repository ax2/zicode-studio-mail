import type { MessageRef } from "./MailAttachments";
import { isMailRecord, matchesMessage } from "./mail-message-scope";

type Target = { message: MessageRef; part: number; selection?: string };
type Slot = { batchId: string; index: number };

function matchesSlot(row: Record<string, unknown>, slot?: Slot) {
  return (!("batchId" in row) || row.batchId === slot?.batchId) &&
    (!("index" in row) || row.index === slot?.index);
}

// The host may return just preview content or a saved flag. Never use an
// explicit identifier from a different operation, even on a successful reply.
export function matchesAttachment(
  row: unknown, target: Target, { requestId, batch }: { requestId?: string; batch?: Slot } = {},
): row is Record<string, unknown> {
  if (!matchesMessage(row, target.message)) return false;
  if ("message" in row && !matchesMessage(row.message, target.message)) return false;
  if ("batch" in row && (!batch || !isMailRecord(row.batch) || !matchesSlot(row.batch, batch))) return false;
  return matchesSlot(row, batch) &&
    (!("part" in row) || row.part === target.part) &&
    (!("selection" in row) || row.selection === target.selection) &&
    (!("preview" in row) || row.preview === (requestId !== undefined)) &&
    (!("requestId" in row) || row.requestId === requestId);
}

export function savedAttachment(receipt: unknown, target: Target, batch?: Slot, fileName?: string) {
  if (!matchesAttachment(receipt, target, { batch })) return undefined;
  if (batch && "fileName" in receipt && receipt.fileName !== fileName) return undefined;
  return typeof receipt.saved === "boolean" ? receipt.saved : undefined;
}

export function matchesApproval(reply: unknown, batchId: string, indices: number[]) {
  // The existing host acknowledges commit with no payload.
  if (reply == null || reply === true) return true;
  if (!isMailRecord(reply) || ("committed" in reply && reply.committed !== true) ||
      ("batchId" in reply && reply.batchId !== batchId)) return false;
  if (!("indices" in reply)) return true;
  const approved = reply.indices;
  return Array.isArray(approved) && approved.length === indices.length &&
    indices.every((index, position) => approved[position] === index);
}
