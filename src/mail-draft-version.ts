import type { Draft } from "./index";
import { sameDraftText } from "./use-draft-change";

function sameLinks(left: Draft, right: Draft) {
  const files = left.attachments ?? [];
  const other = right.attachments ?? [];
  return Boolean(left.gmailReply) === Boolean(right.gmailReply) && files.length === other.length &&
    files.every(({ id, name, size }, i) => id === other[i].id && name === other[i].name && size === other[i].size);
}

// An unchanged revision must still describe the saved draft, even if the editor has moved on.
function readVersion(previous: Draft[], edit: Draft, rows: Draft[]) {
  const before = previous.find(row => row.id === edit.id);
  if (!before || before.revision !== edit.revision || !sameLinks(before, edit)) throw Error("mail_storage");
  const stored = rows.find(row => row.id === edit.id);
  if (!stored) return null;
  if (stored.revision < before.revision || (stored.revision === before.revision &&
    (!sameDraftText(stored, before) || !sameLinks(stored, before)))) throw Error("mail_storage");
  return stored;
}

// A text update increments the revision exactly once, without replacing links or files.
export function checkDraftUpdate(previous: Draft[], attempted: Draft, rows: Draft[]) {
  const stored = readVersion(previous, attempted, rows);
  if (!stored || stored.revision === attempted.revision) return stored;
  return stored.revision === attempted.revision + 1 && sameDraftText(stored, attempted) && sameLinks(stored, attempted)
    ? stored : null;
}

// A deletion never advances a revision. A later version belongs to another edit.
export function checkDraftDeletion(previous: Draft[], edit: Draft, rows: Draft[]) {
  const stored = readVersion(previous, edit, rows);
  if (!stored) return "delete-missing";
  if (stored.revision !== edit.revision) return "conflict";
  return sameDraftText(stored, edit) ? "delete-present" : "delete-present-dirty";
}
