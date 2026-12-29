import type { SavedView, ViewAction, ViewList } from "./mail-view-changes";

export type Save = Extract<ViewAction, { kind: "save" }>;
type Outcome =
  | { result: ViewList; conflict: false; recovered: boolean }
  | { problem: "absent" | "duplicate" }
  | { problem: "unconfirmed"; submitted: Save };

export function sameView(a: Pick<SavedView, "name" | "filters">, b: SavedView) {
  return a.name === b.name && a.filters.folder === b.filters.folder && a.filters.sender === b.filters.sender &&
    a.filters.start === b.filters.start && a.filters.end === b.filters.end;
}

// A successful transport reply can still describe an older selection. Only a
// new id with the submitted name and all four filters confirms this save.
export async function saveView(action: Save, previous: ViewList, send: (action: ViewAction) => Promise<ViewList>,
  isCurrent: () => boolean, checkOnly: boolean): Promise<Outcome | undefined> {
  if (!checkOnly) {
    try {
      const result = await send(action);
      const selected = result.views.find(view => view.id === result.selected);
      if (selected && sameView(action, selected) && !previous.views.some(view => view.id === selected.id)) {
        return { result, conflict: false, recovered: false };
      }
    } catch (cause) {
      if (/mail_view_duplicate\b/.test(String(cause))) return { problem: "duplicate" };
    }
  }

  // Never replay a write to find out whether it committed. An exact match in
  // this account proves the view exists, not which window created it.
  if (!isCurrent()) return;
  try {
    const result = await send({ kind: "list" });
    const found = result.views.find(view => view.name === action.name);
    if (!found) return { problem: "absent" };
    if (!sameView(action, found)) return { problem: "duplicate" };
    return { result: { ...result, selected: found.id }, conflict: false, recovered: true };
  } catch {
    return { problem: "unconfirmed", submitted: action };
  }
}
