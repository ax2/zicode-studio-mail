import type { Invoke } from "./index";
import type { SearchFilters } from "./MailSearchViews";
import { sameView, saveView } from "./mail-view-save";

export type SavedView = { id: string; name: string; filters: SearchFilters };
export type ViewList = { views: SavedView[]; selected?: string | null; supportsExpectedName?: boolean };
export type ViewAction = { kind: "list" } | { kind: "save"; name: string; filters: SearchFilters }
  | { kind: "rename"; id: string; name: string; expectedName?: string }
  | { kind: "delete"; id: string; expectedName?: string };

export async function requestViews(invoke: Invoke, account: string, previous: ViewList,
  action: ViewAction, isCurrent: () => boolean, checkOnly = false) {
  // Older hosts omit the owner. Check every supplied field before using even one view.
  const belongsToAccount = (value: object) =>
    (!("account" in value) || value.account === account) && (!("accountId" in value) || value.accountId === account);

  async function send(action: ViewAction) {
    const result = await invoke<ViewList>({ kind: "searchViews", account, action });
    const ids = new Set<string>();
    const names = new Set<string>();
    if (!Array.isArray(result?.views) || !belongsToAccount(result)) throw Error("mail_storage");
    for (const row of result.views) {
      if (typeof row?.id !== "string" || !row.id.trim() || ids.has(row.id) || typeof row.name !== "string" ||
        !belongsToAccount(row) || names.has(row.name) ||
        !row.name.trim() || !row.filters || ![row.filters.sender, row.filters.folder, row.filters.start, row.filters.end]
          .every(field => typeof field === "string")) throw Error("mail_storage");
      ids.add(row.id);
      names.add(row.name);
    }
    if (result.selected != null && !ids.has(result.selected)) throw Error("mail_storage");
    return result;
  }

  if (action.kind === "save") return saveView(action, previous, send, isCurrent, checkOnly);
  if (action.kind === "list") return { result: await send(action), conflict: false };
  const original = previous.views.find(row => row.id === action.id);
  if (!original) throw Error("mail_view_missing");

  // Older hosts reject extra fields. Check the displayed target again before sending their original command.
  const atomic = previous.supportsExpectedName === true;
  if (!atomic) {
    const result = await send({ kind: "list" });
    if (!isCurrent()) return;
    const current = result.views.find(row => row.id === action.id);
    if (!current || !sameView(original, current)) return { result, conflict: true };
  }

  try {
    const result = await send(atomic ? { ...action, expectedName: original.name } : action);
    const updated = result.views.find(row => row.id === action.id);
    if (action.kind === "delete" ? updated : updated?.name !== action.name) throw Error("mail_storage");
    return { result, conflict: false };
  } catch (cause) {
    if (!isCurrent()) return;
    if (!/mail_view_(missing|changed)\b/.test(String(cause))) throw cause;
    return { result: await send({ kind: "list" }), conflict: true };
  }
}
