import type { MessageRef } from "./MailAttachments";

export type LoadedReadPage = {
  account: string;
  folder: string;
} & (
  | { provider: "gmail"; items: readonly { id: string; unread?: boolean }[] }
  | { provider: "alibaba"; epoch: number; items: readonly { uid: number; unread?: boolean }[] }
);

export type ReadHit = {
  account: string;
  provider: string;
  folder?: string | null;
  epoch: number | null;
  id: string;
  unread?: boolean;
};

export function sameReadPage(start: LoadedReadPage, current?: LoadedReadPage | null) {
  return start.items === current?.items && start.account === current.account && start.folder === current.folder &&
    (start.provider === "gmail" ? current.provider === "gmail" :
      current.provider === "alibaba" && start.epoch === current.epoch);
}

// Only the intersection is authoritative. A search page is neither a folder
// listing nor a total. Missing, unknown or contradictory flags say nothing.
export function applySearchReads(page: LoadedReadPage, hits: readonly ReadHit[],
  update: (message: MessageRef, unread: boolean) => void) {
  const flags = new Map<string, boolean | null>();
  for (const hit of hits) {
    if (hit?.account !== page.account || hit.provider !== page.provider || typeof hit.unread !== "boolean" ||
      typeof hit.id !== "string" || !hit.id.trim()) continue;
    if (page.provider === "alibaba" && ((hit.folder ?? "INBOX") !== page.folder ||
      hit.epoch !== page.epoch || !Number.isSafeInteger(hit.epoch) || hit.epoch <= 0)) continue;
    const prior = flags.get(hit.id);
    flags.set(hit.id, prior === undefined || prior === hit.unread ? hit.unread : null);
  }

  if (page.provider === "gmail") {
    for (const item of page.items) {
      const unread = flags.get(item.id);
      if (typeof unread === "boolean" && item.unread !== unread) update({ accountId: page.account, id: item.id }, unread);
    }
    return;
  }
  for (const { uid, unread: previous } of page.items) {
    const unread = flags.get(String(uid));
    if (typeof unread !== "boolean" || previous === unread || !Number.isSafeInteger(uid) || uid <= 0) continue;
    update({ accountId: page.account, folder: page.folder, uidValidity: page.epoch, uid }, unread);
  }
}
