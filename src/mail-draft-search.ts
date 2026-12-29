import type { Draft } from "./index";
import { draftText } from "./mail-draft-labels";

function fold(value: string) {
  return value.normalize("NFC").toLowerCase();
}

// Use only the saved snapshot. A file's display name is searchable, never its path or contents.
export function filterDrafts(drafts: Draft[], term: string, withFiles: boolean) {
  if (!term && !withFiles) return drafts;
  const value = fold(term);
  const matches = (text: string) => fold(text).includes(value);
  const matchesLabel = (text: string) => {
    if (matches(text)) return true;
    const label = draftText(text);
    return label !== text && matches(label);
  };
  return drafts.filter(draft => {
    if (withFiles && !draft.attachments?.length) return false;
    if (!value || matchesLabel(draft.subject) || matchesLabel(draft.recipient) || matches(draft.body)) return true;
    return draft.attachments?.some(({ name }) => {
      const separator = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
      return matches(name.slice(separator + 1));
    });
  });
}
