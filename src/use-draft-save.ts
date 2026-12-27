import { type Dispatch, type SetStateAction, useLayoutEffect, useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { Draft, Invoke } from "./index";
import { readDrafts } from "./mail-draft-list";
import { checkDraftUpdate } from "./mail-draft-version";
import { type DraftState, hasDraftChanges, isDraftConflict, needsDraftCopy } from "./MailDraftRecovery";
import { sameDraftText, useDraftChange } from "./use-draft-change";

type Scope = {
  invoke: Invoke;
  account: string;
  edit: Draft;
  drafts: Draft[];
  draftState: DraftState;
  blocked: boolean;
  run: (action: (current: () => boolean) => Promise<void>, failed?: (reason: unknown) => void) => Promise<void>;
  setEdit: (draft: Draft) => void;
  setDrafts: Dispatch<SetStateAction<Draft[]>>;
  setDraftState: (state: DraftState) => void;
  setError: (message: string) => void;
  localMailError: (reason: unknown) => string;
};

type Check =
  | { kind: "found"; id: string }
  | { kind: "ambiguous" | "unavailable" | "changed" };
type Receipt = { id: string; revision: number };

function rejectedBeforeSave(reason: unknown) {
  return /\bmail_(invalid|account_not_found|conflict)\b/.test(String(reason));
}

// Text cannot establish who created a draft. Only offer a matching new plain
// draft, and read its identity and contents again after explicit selection.
async function findMatch({ invoke, account, drafts, edit }: Scope) {
  const rows = await readDrafts(invoke, account);
  const known = new Set(drafts.map(row => row.id));
  const matches = rows.filter(row => !known.has(row.id) && sameDraftText(row, edit));
  if (!matches.length) return { kind: "missing" } as const;
  const [match] = matches;
  if (matches.length !== 1 || !match.id || match.revision !== 1 || match.gmailReply || match.attachments?.length) {
    return { kind: "ambiguous" } as const;
  }
  return { kind: "found", id: match.id, rows, match } as const;
}

export function useDraftSave(scope: Scope) {
  const { invoke, account, edit, drafts, draftState, blocked, run,
    setEdit, setDrafts, setDraftState, setError, localMailError } = scope;
  const conflict = needsDraftCopy(draftState);
  const change = useDraftChange(scope);
  const [attemptedUpdate, setAttemptedUpdate] = useState<Draft>();
  const [pending, setPending] = useState<{ attempted: Draft; result: Check }>();
  // Edits hide the check. Undo can offer it again, but opening still verifies the record.
  const check = pending && sameDraftText(pending.attempted, edit) ? pending.result : undefined;
  const unsaved = hasDraftChanges(draftState);
  useLayoutEffect(() => {
    setPending(undefined);
    setAttemptedUpdate(undefined);
  }, [account, edit.id, edit.revision, invoke, unsaved]);

  function setCheck(result: Check) {
    setPending({ attempted: edit, result });
  }

  async function review(current: () => boolean, previous?: Check) {
    if (!current()) return true;
    const result = await findMatch(scope).catch(() => null);
    if (!current()) return true;
    if (!result) setCheck({ kind: "unavailable" });
    else if (result.kind === "missing" && !previous) {
      setPending(undefined);
      return false;
    } else if (result.kind === "ambiguous") setCheck({ kind: "ambiguous" });
    else if (result.kind === "missing" || (previous?.kind === "found" && previous.id !== result.id)) {
      setCheck({ kind: "changed" });
    } else if (previous?.kind === "found") {
      setDrafts(result.rows);
      setEdit(result.match);
      setDraftState("clean");
    } else setCheck({ kind: "found", id: result.id });
    return true;
  }

  function saveDraft(asCopy = false, separate = false) {
    if (blocked || !unsaved || asCopy !== conflict || separate !== Boolean(check)) return;
    void run(async current => {
      const { recipient, subject, body } = edit;
      const candidate: Draft = asCopy ? { revision: 0, recipient, subject, body } : edit;
      const { id, revision } = candidate;
      // Once a write starts, undo alone cannot establish what is on disk.
      if (!separate) setPending(undefined);
      if (!asCopy) setDraftState("save-unknown");
      let saved: Receipt;
      try {
        saved = await invoke<Receipt>({ kind: "save", account, id, revision, recipient, subject, body });
      } catch (reason) {
        if (!id && !rejectedBeforeSave(reason) && await review(current)) return;
        throw reason;
      }
      if (!current()) return;
      if (typeof saved?.id !== "string" || !saved.id.trim() ||
        !Number.isSafeInteger(saved.revision) || saved.revision !== revision + 1 ||
        (id !== undefined ? saved.id !== id : drafts.some(item => item.id === saved.id)) ||
        (check?.kind === "found" && check.id === saved.id)) {
        if (!id && await review(current)) return;
        if (id) setAttemptedUpdate(candidate);
        setError(t("Could not confirm the draft save. Your edits are still here. Check saved drafts before retrying."));
        return;
      }
      const draft = { ...candidate, id: saved.id, revision: saved.revision };
      setEdit(draft);
      setDraftState(!asCopy ? "clean" : draftState === "delete-unknown" ? "recovered" : "copied");
      if (!asCopy && !separate) {
        setDrafts(old => [draft, ...old.filter(item => item.id !== draft.id)]);
        return;
      }
      // A conflict or an earlier uncertain write may have changed the list.
      const rows = await readDrafts(invoke, account).catch(() => null);
      if (!current()) return;
      if (rows !== null) setDrafts([draft, ...rows.filter(item => item.id !== draft.id)]);
      else {
        setDrafts(old => [draft, ...old.filter(item => item.id !== edit.id)]);
        setError(t("The copy was saved. Reload drafts to see other changes."));
      }
    }, reason => {
      if (!asCopy && edit.id && isDraftConflict(reason)) setDraftState("conflict");
      else {
        if (!asCopy && edit.id && !rejectedBeforeSave(reason)) setAttemptedUpdate(edit);
        setError(localMailError(reason));
      }
    });
  }

  function checkVersion() {
    if (blocked || draftState !== "save-unknown" || !attemptedUpdate || !edit.id ||
      edit.id !== attemptedUpdate.id || edit.revision !== attemptedUpdate.revision) return;
    void run(async current => {
      const rows = await readDrafts(invoke, account);
      if (!current()) return;
      const stored = checkDraftUpdate(drafts, attemptedUpdate, rows);
      setAttemptedUpdate(undefined);
      if (!stored) return setDraftState("conflict");
      // The user may have typed more since the lost receipt. Only advance the baseline.
      setDrafts(rows);
      setEdit({ ...edit, revision: stored.revision });
      if (sameDraftText(edit, stored)) setDraftState("checked");
      else setDraftState(stored.revision === edit.revision ? "update-missing" : "checked-dirty");
    }, () => setError(t("Could not check saved drafts. Your edits are still here.")));
  }

  function checkSaved() {
    if (blocked || !check) return;
    void run(async current => { await review(current, check); });
  }

  return { change, saveDraft, check, checkSaved, saveSeparately: () => saveDraft(conflict, true),
    checkVersion: draftState === "save-unknown" && attemptedUpdate ? checkVersion : undefined };
}
