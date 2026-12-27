import { t } from "@zicode/studio-sdk";
import type { Draft } from "./index";
import { draftNumber, draftPositions, draftText } from "./mail-draft-labels";

// Native confirmations are plain text. Keep both ends of long labels on one line.
function field(text: string, empty: string) {
  const value = draftText(text);
  if (!value) return empty;
  const chars = Array.from(value);
  return chars.length <= 96 ? value : chars.slice(0, 48).join("") + "…" + chars.slice(-47).join("");
}

export function draftForDeletion(drafts: Draft[], id: Draft["id"], revision: number) {
  return drafts.find(row => row.id === id && row.revision === revision);
}

export function attachmentLoss(saved?: Draft) {
  const count = saved?.attachments?.length;
  if (!count) return "";
  return count === 1 ? t("Also deletes 1 attachment.")
    : t("Also deletes {count} attachments.").replace("{count}", String(count));
}

export function draftDeletePrompt(drafts: Draft[], edit: Draft) {
  const saved = draftForDeletion(drafts, edit.id, edit.revision);
  if (!saved?.id) return null;
  const changed = saved.subject !== edit.subject || saved.recipient !== edit.recipient || saved.body !== edit.body;
  const lines = [t("Delete this local draft?")];
  const warning = attachmentLoss(saved);
  if (warning) lines.push(warning);
  if (changed) lines.push(t("Unsaved changes to this draft will also be lost."));
  const number = draftNumber(draftPositions(drafts, t("Untitled draft")).get(saved));
  if (number) lines.push(number);
  lines.push("",
    t("Saved subject") + " · " + field(saved.subject, t("No subject")),
    t("Saved recipient") + " · " + field(saved.recipient, t("No recipient")),
  );
  return lines.join("\n");
}
