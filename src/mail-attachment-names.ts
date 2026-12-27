import { t } from "@zicode/studio-sdk";
import type { Draft } from "./index";

export type AttachmentPosition = { index: number; total: number };

// Number files in display order, independently of message part IDs or draft file IDs.
export function attachmentPositions<T extends { name: string }>(items: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const name = item.name.normalize("NFC").trim().replace(/[\t\n\r ]+/g, " ");
    const group = groups.get(name);
    if (group) group.push(item);
    else groups.set(name, [item]);
  }

  const positions = new Map<T, AttachmentPosition>();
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

export function draftAttachmentLabels(attachments: Draft["attachments"]) {
  const files = (attachments ?? []).map(file => file.name.trim() ? file : { ...file, name: t("Unnamed attachment") });
  const positions = attachmentPositions(files);
  return files.map(file => ({ ...file, suffix: positionSuffix(positions.get(file)) }));
}
