export type SearchAccount = { id: string; address: string; provider: string };
export type SearchHit = {
  account: string;
  address: string;
  provider: string;
  id: string;
  epoch: number | null;
  folder?: string | null;
  subject: string;
  sender: string;
  starred?: boolean;
  hasAttachment?: boolean;
  unread?: boolean;
};
export type SearchPage = { items: SearchHit[]; more: boolean };

export class InvalidSearchPage extends Error {}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function positiveUid(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 0xffffffff;
}

function validHit(row: Record<string, unknown>, folder: string): row is SearchHit {
  if (typeof row.account !== "string" || !row.account.trim() ||
    ("accountId" in row && row.accountId !== row.account) ||
    typeof row.id !== "string" || !row.id.trim() || typeof row.address !== "string" ||
    typeof row.subject !== "string" || typeof row.sender !== "string" ||
    (row.folder != null && (typeof row.folder !== "string" || !row.folder.trim())) ||
    [row.starred, row.unread, row.hasAttachment].some(value => value !== undefined && typeof value !== "boolean")) return false;

  // A Gmail hit can span labels and the host may omit the label even on a scoped query.
  if (row.provider === "gmail") {
    return (row.epoch === null || positiveUid(row.epoch)) && (!folder || row.folder == null || row.folder === folder);
  }
  // Older IMAP hosts omitted the folder only for INBOX. Never coerce another UID to this one.
  const uid = Number(row.id);
  return row.provider === "alibaba" && positiveUid(row.epoch) && positiveUid(uid) &&
    String(uid) === row.id && (!folder || (row.folder ?? "INBOX") === folder);
}

export function hasSearchOwner(hit: SearchHit, accounts: readonly SearchAccount[]) {
  return accounts.some(owner => owner.id === hit.account && owner.provider === hit.provider && owner.address === hit.address);
}

// Validate the entire response before a page can drive navigation, stars or read state.
// A broken page is not evidence that the cache shrank or that a message disappeared.
export function searchPage(value: unknown, accounts: readonly SearchAccount[], scope: string, folder: string): SearchPage {
  if (!record(value) || !Array.isArray(value.items) || typeof value.more !== "boolean" ||
    (value.more && !value.items.length) || ("account" in value && value.account !== (scope || null)) ||
    ("accountId" in value && value.accountId !== (scope || null))) throw new InvalidSearchPage();

  const items: SearchHit[] = [];
  const keys = new Set<string>();
  for (const item of value.items) {
    if (!record(item)) throw new InvalidSearchPage();
    const hit: Record<string, unknown> = { epoch: null, ...item };
    // The local Gmail star index uses an empty folder and epoch zero for an unscoped message.
    if (hit.provider === "gmail" && hit.folder === "" && hit.epoch === 0) {
      hit.folder = null;
      hit.epoch = null;
    }
    if (!validHit(hit, folder) || (scope && hit.account !== scope) || !hasSearchOwner(hit, accounts)) {
      throw new InvalidSearchPage();
    }
    const key = hit.provider === "gmail" ? [hit.account, hit.id] : [hit.account, hit.folder ?? "INBOX", hit.epoch, hit.id];
    const id = JSON.stringify(key);
    if (keys.has(id)) throw new InvalidSearchPage();
    keys.add(id);
    items.push(hit);
  }
  return { items, more: value.more };
}
