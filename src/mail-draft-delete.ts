import { t } from "@zicode/studio-sdk";
import type { Draft } from "./index";
import { draftNumber, draftPositions, draftText, shortDraftField } from "./mail-draft-labels";

// Native confirmations are plain text. Keep both ends of long labels on one line.
function field(text: string, empty: string) {
  return shortDraftField(draftText(text)) || empty;
}

export function draftDeletePrompt(drafts: Draft[], edit: Draft) {
  const saved = drafts.find(row => row.id === edit.id && row.revision === edit.revision);
  if (!saved?.id) return null;
  const changed = saved.subject !== edit.subject || saved.recipient !== edit.recipient || saved.body !== edit.body;
  const lines = [t("Delete this local draft?")];
  if (changed) lines.push(t("Unsaved changes to this draft will also be lost."));
  const number = draftNumber(draftPositions(drafts, t("Untitled draft")).get(saved));
  if (number) lines.push(number);
  lines.push("",
    t("Saved subject") + " · " + field(saved.subject, t("No subject")),
    t("Saved recipient") + " · " + field(saved.recipient, t("No recipient")),
  );
  return lines.join("\n");
}
