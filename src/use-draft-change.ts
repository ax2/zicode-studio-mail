import { useLayoutEffect, useMemo, useRef } from "react";
import type { Draft } from "./index";
import { type DraftState, needsDraftCopy } from "./MailDraftRecovery";

type Editor = {
  draftState: DraftState;
  edit: Draft;
  drafts: Draft[];
  setEdit: (draft: Draft) => void;
  setDraftState: (state: DraftState) => void;
};

// A text copy has no saved identity, attachment or reply relationship.
export function draftTextCopy({ recipient, subject, body }: Draft): Draft {
  return { revision: 0, recipient, subject, body };
}

export function sameDraftText(left: Draft, right: Draft) {
  return left.recipient === right.recipient && left.subject === right.subject && left.body === right.body;
}

export function useDraftChange({ draftState, edit, drafts, setEdit, setDraftState }: Editor) {
  // A new draft keeps its initial signature even when the account setting changes.
  // A reply already exists on disk; an inserted reply signature is still an edit.
  const initial = useRef<Draft | null>(null);
  useLayoutEffect(() => {
    if (edit.id) initial.current = null;
    else if (draftState === "clean") initial.current = edit;
  }, [edit, draftState]);
  const { id, revision } = edit;
  const saved = useMemo(() => id ? drafts.find(row => row.id === id && row.revision === revision) : null,
    [drafts, id, revision]);

  return function change(field: "recipient" | "subject" | "body", value: string) {
    const next = { ...edit, [field]: value };
    if (needsDraftCopy(draftState) || draftState === "save-unknown") {
      setEdit(next);
      return;
    }
    const base = id ? saved : initial.current;
    // The DOM normalizes line endings. Restore the original when undoing in a textarea.
    if (field === "body" && base?.body.includes("\r") && value === base.body.replace(/\r\n?/g, "\n")) {
      next.body = base.body;
    }
    const same = base && sameDraftText(next, base);
    setEdit(next);
    setDraftState(same ? "clean" : "dirty");
  };
}
