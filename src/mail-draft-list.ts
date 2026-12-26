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

// Validate the entire snapshot before replacing editor state. Dropping a bad
// row would make a saved draft or an attachment appear to have been deleted.
export async function readDrafts(invoke: Invoke, account: string) {
  const rows = await invoke<Draft[]>({ kind: "drafts", account });
  const valid = validRows(rows, draft =>
    Number.isSafeInteger(draft.revision) && draft.revision > 0 &&
    typeof draft.recipient === "string" && typeof draft.subject === "string" && typeof draft.body === "string" &&
    (draft.gmailReply === undefined || typeof draft.gmailReply === "boolean") &&
    (draft.attachments === undefined || validRows(draft.attachments, file =>
      typeof file.name === "string" && Number.isSafeInteger(file.size) && file.size >= 0
    ))
  );
  if (!valid) throw Error("mail_storage");
  return rows;
}
