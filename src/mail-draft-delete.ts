import { t } from "@zicode/studio-sdk";
import type { Draft } from "./index";

// Native confirmations are plain text. Keep both ends of long labels on one line.
function field(text: string, empty: string) {
  const value = text.replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, " ").trim();
  if (!value) return empty;
  const chars = Array.from(value);
  return chars.length <= 96 ? value : chars.slice(0, 48).join("") + "…" + chars.slice(-47).join("");
}

export function draftDeletePrompt(drafts: Draft[], edit: Draft) {
  const saved = drafts.find(row => row.id === edit.id && row.revision === edit.revision);
  if (!saved?.id) return null;
  const changed = saved.subject !== edit.subject || saved.recipient !== edit.recipient || saved.body !== edit.body;
  const lines = [t("Delete this local draft?")];
  if (changed) lines.push(t("Unsaved changes to this draft will also be lost."));
  lines.push("",
    t("Saved subject") + " · " + field(saved.subject, t("No subject")),
    t("Saved recipient") + " · " + field(saved.recipient, t("No recipient")),
  );
  return lines.join("\n");
}
