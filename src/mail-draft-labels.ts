import { t } from "@zicode/studio-sdk";
import type { Draft } from "./index";

export function draftText(value: string) {
  // Ignore invisible separators in labels only. Keep joiners used in scripts and emoji.
  return value.replace(/[\u200b\u2060\ufeff]/gu, "").replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, " ").trim();
}

export function draftLabel(draft: Draft, untitled: string) {
  const subject = draftText(draft.subject);
  const recipient = draftText(draft.recipient);
  return { title: subject || recipient || untitled, detail: subject ? recipient : "" };
}

// Group on the same bounded text shown by native confirmations, even for a literal ellipsis.
export function shortDraftField(text: string) {
  const value = text.normalize("NFC");
  if (value.length <= 96) return value;
  const chars = Array.from(value);
  return chars.length <= 96 ? value : chars.slice(0, 48).join("") + "…" + chars.slice(-47).join("");
}

type Position = { index: number; total: number };

// Use the full snapshot. Search, saving and reload can all change the row order.
export function draftPositions(drafts: Draft[], untitled: string) {
  const groups = new Map<string, Draft[]>();
  for (const draft of drafts) {
    const { title, detail } = draftLabel(draft, untitled);
    const key = JSON.stringify([shortDraftField(title), shortDraftField(detail)]);
    const group = groups.get(key);
    if (group) group.push(draft);
    else groups.set(key, [draft]);
  }

  const positions = new Map<Draft, Position>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // The saved IDs are unique and stable. Only the position is shown to the user.
    group.sort(({ id: left = "" }, { id: right = "" }) => left === right ? 0 : left < right ? -1 : 1);
    for (const [index, draft] of group.entries()) {
      positions.set(draft, { index: index + 1, total: group.length });
    }
  }
  return positions;
}

export function draftNumber(position?: Position) {
  return position ? t("Draft {index} of {total}")
    .replace("{index}", String(position.index))
    .replace("{total}", String(position.total)) : "";
}
