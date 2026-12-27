import { t } from "@zicode/studio-sdk";
import type { Attachment } from "./MailAttachments";

export type AttachmentPosition = { index: number; total: number };

// Number files in message order, independently of MIME part IDs and queue order.
export function attachmentPositions(items: Attachment[]) {
  const groups = new Map<string, Attachment[]>();
  for (const item of items) {
    const name = item.name.normalize("NFC").trim().replace(/[\t\n\r ]+/g, " ");
    const group = groups.get(name);
    if (group) group.push(item);
    else groups.set(name, [item]);
  }

  const positions = new Map<Attachment, AttachmentPosition>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const [index, item] of group.entries()) {
      positions.set(item, { index: index + 1, total: group.length });
    }
  }
  return positions;
}

export function positionSuffix(position?: AttachmentPosition) {
  if (!position) return "";
  return " · " + t("{index} of {total}")
    .replace("{index}", String(position.index))
    .replace("{total}", String(position.total));
}
