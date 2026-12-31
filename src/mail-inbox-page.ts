import type { Invoke } from "./index";

type RecordValue = Record<string, unknown>;
type Provider = "imap" | "gmail";
type Request = {
  kind: "cachedPage" | "sync" | "list";
  accountId: string;
  limit: number;
  folder?: string;
  label?: string;
  cursor?: string | { uidValidity: number; before: number } | null;
};

function record(value: unknown): value is RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function uid(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 0xffff_ffff;
}

// Omitted scope is normal for older hosts. Any explicit scope must agree
// with the request used for a later body lookup or management action.
function matches(value: RecordValue, provider: Provider, request: Request) {
  const folder = request.folder ?? request.label ?? "INBOX";
  return (!("account" in value) || value.account === request.accountId) &&
    (!("accountId" in value) || value.accountId === request.accountId) &&
    (!("provider" in value) || value.provider === (provider === "gmail" ? "gmail" : "alibaba")) &&
    (!("folder" in value) || value.folder === folder || (provider === "gmail" && value.folder === null)) &&
    (!("label" in value) || value.label === folder);
}

function validPage(page: unknown, provider: Provider, request: Request) {
  if (!record(page) || !matches(page, provider, request)) return false;
  const gmail = provider === "gmail";
  const rows = gmail ? page.items : page.messages;
  if (!Array.isArray(rows)) return false;
  if (gmail) {
    if (page.nextCursor != null && (!identifier(page.nextCursor) || page.nextCursor === request.cursor)) return false;
  } else {
    const { uidValidity, next, pending } = page;
    const prior = request.cursor;
    if ((rows.length || next != null || uidValidity != null) && !uid(uidValidity)) return false;
    if (pending != null && typeof pending !== "boolean") return false;
    // A server sync may replace an expired UIDVALIDITY generation. It cannot
    // append to the old one, and a cached cursor cannot cross generations.
    if (prior && typeof prior !== "string" && request.kind === "cachedPage" && uidValidity !== prior.uidValidity) return false;
    if (next != null && (!record(next) || !matches(next, provider, request) ||
      next.uidValidity !== uidValidity || !uid(next.before) ||
      (prior && typeof prior !== "string" && uidValidity === prior.uidValidity && next.before >= prior.before))) return false;
  }

  const seen = new Set<string | number>();
  for (const row of rows) {
    if (!record(row) || !matches(row, provider, request)) return false;
    const key = gmail ? row.id : row.uid;
    if (!identifierFor(provider, key) || seen.has(key)) return false;
    if (!gmail && (("uidValidity" in row && row.uidValidity !== page.uidValidity) ||
      ("epoch" in row && row.epoch !== page.uidValidity))) return false;
    if (row.subject != null && typeof row.subject !== "string") return false;
    if ([row.unread, row.starred, row.hasAttachments].some(flag => flag != null && typeof flag !== "boolean")) return false;
    seen.add(key);
  }
  return true;
}

function identifierFor(provider: Provider, key: unknown): key is string | number {
  return provider === "gmail" ? identifier(key) : uid(key);
}

export async function readInboxPage<Page>(invoke: Invoke, provider: Provider, request: Request): Promise<Page | null> {
  const page = await invoke<Page | null>(request);
  if (page === null && request.kind === "cachedPage" && (provider === "gmail" || !request.cursor)) return null;
  if (!validPage(page, provider, request)) throw Error("mail_page_invalid");
  return page;
}
