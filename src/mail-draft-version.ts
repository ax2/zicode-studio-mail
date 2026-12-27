import type { Draft } from "./index";
import { sameDraftText } from "./use-draft-change";

function sameLinks(left: Draft, right: Draft) {
  const files = left.attachments ?? [];
  const other = right.attachments ?? [];
  return Boolean(left.gmailReply) === Boolean(right.gmailReply) && files.length === other.length &&
    files.every(({ id, name, size }, i) => id === other[i].id && name === other[i].name && size === other[i].size);
}

// A text update increments the revision exactly once, without replacing links or files.
// An older or internally contradictory snapshot cannot establish the outcome.
export function checkDraftUpdate(previous: Draft[], attempted: Draft, rows: Draft[]) {
  const before = previous.find(row => row.id === attempted.id);
  const stored = rows.find(row => row.id === attempted.id);
  if (!before || before.revision !== attempted.revision || !sameLinks(before, attempted)) throw Error("mail_storage");
  if (!stored) return null;
  if (stored.revision === before.revision + 1) {
    return sameDraftText(stored, attempted) && sameLinks(stored, attempted) ? stored : null;
  }
  if (stored.revision > before.revision) return null;
  if (stored.revision !== before.revision || !sameDraftText(stored, before) || !sameLinks(stored, before)) {
    throw Error("mail_storage");
  }
  return stored;
}
