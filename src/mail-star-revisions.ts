import type { Invoke } from "./index";

export type StarIdentity = { id: string; folder: string; epoch: number };
type Pending = StarIdentity & { starred: boolean; revision: string; account?: string };

export function starKey(account: string, row: StarIdentity) {
  return JSON.stringify([account, row.folder, row.epoch, row.id]);
}

export function hasRevision(revision: unknown): revision is string {
  return typeof revision === "string" && Boolean(revision.trim());
}

// Treat ambiguous replies as unavailable, never as an empty queue. In particular,
// do not overwrite the same message twice while constructing the snapshot.
export async function pendingStars(local: Invoke, account: string) {
  const rows = await local<Pending[]>({ kind: "stars", account, action: { kind: "list" } });
  if (!Array.isArray(rows)) throw Error("mail_storage");
  const entries = new Map<string, { starred: boolean; revision: string }>();
  for (const row of rows) {
    if (!row || (row.account !== undefined && row.account !== account) ||
      typeof row.id !== "string" || !row.id.trim() || typeof row.folder !== "string" ||
      !Number.isSafeInteger(row.epoch) || (row.folder === "" ? row.epoch !== 0 : row.epoch <= 0) ||
      typeof row.starred !== "boolean" || !hasRevision(row.revision)) throw Error("mail_storage");
    const key = starKey(account, row);
    if (entries.has(key)) throw Error("mail_storage");
    entries.set(key, { starred: row.starred, revision: row.revision });
  }
  return entries;
}
