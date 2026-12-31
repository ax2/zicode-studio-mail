import type { Draft, Invoke } from "./index";

function validRows<T extends { id?: string }>(rows: T[], valid: (row: T) => boolean) {
  if (!Array.isArray(rows)) return false;
  const ids = new Set<string>();
  for (const row of rows) {
    if (typeof row?.id !== "string" || !row.id.trim() || ids.has(row.id) || !valid(row)) return false;
    ids.add(row.id);
  }
  return true;
}

function validDraft(draft: Draft) {
  return Number.isSafeInteger(draft.revision) && draft.revision > 0 &&
    typeof draft.recipient === "string" && typeof draft.subject === "string" && typeof draft.body === "string" &&
    (draft.gmailReply === undefined || typeof draft.gmailReply === "boolean") &&
    (draft.attachments === undefined || validRows(draft.attachments, file =>
      typeof file.name === "string" && Number.isSafeInteger(file.size) && file.size >= 0
    ));
}

export const unconfirmedDraft = "Could not confirm the new draft. Save any current edits, then reload drafts in the original message’s account before trying again.";

// Reply and forward create a full new draft. A partial receipt can follow a successful write.
export function checkNewDraft(draft: Draft, existing: Draft[], account: string) {
  if (!validDraftList([draft], account) || existing.some(row => row.id === draft.id)) {
    throw Error("mail_draft_unconfirmed");
  }
}

// Older hosts omit the owner. An explicit owner must always match the requested account.
export function matchesDraftAccount(row: object, account: string) {
  return (!("account" in row) || row.account === account) && (!("accountId" in row) || row.accountId === account);
}

export function validDraftList(rows: Draft[], account: string) {
  return validRows(rows, validDraft) && rows.every(row => matchesDraftAccount(row, account));
}

// Validate the entire snapshot before replacing editor state. Dropping a bad
// row would make a saved draft or an attachment appear to have been deleted.
export async function readDrafts(invoke: Invoke, account: string) {
  const rows = await invoke<Draft[]>({ kind: "drafts", account });
  if (!validDraftList(rows, account)) {
    throw Error("mail_storage");
  }
  return rows;
}
