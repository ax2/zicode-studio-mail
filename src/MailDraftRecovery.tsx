import { useContext, useId, useLayoutEffect, useRef } from "react";
import { DraftRecoveryAutoFocus } from "./use-draft-save-shortcut";
import { t } from "@zicode/studio-sdk";

export type DraftState = "clean" | "dirty" | "save-unknown" | "checked" | "checked-dirty" | "update-missing"
  | "conflict" | "delete-unknown" | "delete-missing" | "delete-present" | "delete-present-dirty" | "copied" | "recovered";

export function isDraftConflict(reason: unknown) {
  return String(reason).replace(/^Error:\s*/, "") === "mail_conflict";
}

export function needsDraftCopy(state: DraftState) {
  return state === "conflict" || state === "delete-unknown" || state === "delete-missing";
}

export function hasDraftChanges(state: DraftState) {
  return state === "dirty" || state === "save-unknown" || state === "checked-dirty" ||
    state === "update-missing" || state === "delete-present-dirty" || needsDraftCopy(state);
}

const checkedMessages: Partial<Record<DraftState, string>> = {
  "delete-present": "The original draft is still there. Your text matches it.",
  "delete-present-dirty": "The original draft is still there. You have unsaved changes.",
  checked: "Your text matches the saved version.",
  "checked-dirty": "The last update was saved. Your later edits still need saving.",
  "update-missing": "The saved version is unchanged. Save again to keep your edits.",
};

const copyWarnings = {
  "delete-unknown": "Could not confirm whether the draft was deleted. Check the original without losing edits, or save a new draft without attachments or reply links.",
  "delete-missing": "The original draft was not found. Your edits are still here. You can save a new draft without attachments or reply links.",
  conflict: "This draft was changed or deleted elsewhere. You can save the recipient, subject and message in a new draft without attachments or reply links.",
};

export function MailDraftRecovery({ state, busy, hasError, onCopy, onCheckVersion }: {
  state: DraftState;
  busy: boolean;
  hasError: boolean;
  onCopy: () => void;
  onCheckVersion?: () => void;
}) {
  const warningId = useId();
  const autoFocus = useContext(DraftRecoveryAutoFocus);
  const copy = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const checking = useRef<"pending" | "interrupted" | null>(null);
  // A read may finish while Mail is hidden or after a round trip to another app.
  useLayoutEffect(() => {
    if (!autoFocus && checking.current) checking.current = "interrupted";
  }, [autoFocus]);
  useLayoutEffect(() => {
    if (busy) return;
    const pending = checking.current;
    checking.current = null;
    if (pending === "interrupted") return;
    const fallback = needsDraftCopy(state) ? copy.current : null;
    const target = pending ? result.current ?? retry.current ?? fallback : fallback;
    if (target && target.ownerDocument.activeElement === target.ownerDocument.body) target.focus();
  }, [state, busy]);

  const checkingDeletion = state === "delete-unknown";
  const check = onCheckVersion && <button type="button" className="ui-button" ref={retry}
    aria-describedby={checkingDeletion ? warningId : undefined}
    onClick={() => { checking.current = "pending"; onCheckVersion(); }}>
    {t(checkingDeletion ? "Check original draft" : "Check saved version")}
  </button>;
  if (needsDraftCopy(state)) return <>
    <p role="alert" id={warningId}>{t(copyWarnings[state])}</p>
    {check}
    <button className="ui-button" type="button" ref={autoFocus ? copy : undefined} aria-describedby={warningId} onClick={onCopy}>{t("Save as a new draft")}</button>
  </>;
  if (check) return check;
  const message = checkedMessages[state];
  if (!hasError && message) return <p role="status" tabIndex={-1} ref={result}>{t(message)}</p>;
  if (hasError || (state !== "copied" && state !== "recovered")) return null;
  return <p role="status">{t(state === "recovered"
    ? "Saved as a new draft."
    : "Saved as a new draft. The original was left unchanged.")}</p>;
}

const saveWarnings = {
  found: "A new draft has the same recipient, subject and message. You can open it without saving again.",
  edited: "A draft matches your last save. You can continue in that draft and save your later edits when ready.",
  ambiguous: "No single new draft could be identified safely. Your edits are still here.",
  unavailable: "Could not check saved drafts. Your edits are still here.",
  changed: "The matching draft changed or disappeared. Your edits are still here.",
};

export function DraftSaveCheck({ status, busy, onCheck, onSeparate }: {
  status: keyof typeof saveWarnings;
  busy: boolean;
  onCheck: () => void;
  onSeparate: () => void;
}) {
  const warningId = useId();
  const autoFocus = useContext(DraftRecoveryAutoFocus);
  const primary = useRef<HTMLButtonElement>(null);
  const lastPrompt = useRef<typeof status | null>(null);
  useLayoutEffect(() => {
    if (busy) {
      lastPrompt.current = null;
      return;
    }
    if (lastPrompt.current === status) return;
    lastPrompt.current = status;
    const button = primary.current;
    if (button && button.ownerDocument.activeElement === button.ownerDocument.body) button.focus();
  }, [status, busy]);
  return <>
    <p role="alert" id={warningId}>{t(saveWarnings[status])}{" "}
      {t("Saving separately may create a duplicate without attachments or reply links.")}</p>
    <button type="button" className="ui-button" ref={autoFocus ? primary : undefined} onClick={onCheck} aria-describedby={warningId}>
      {t(status === "edited" ? "Use matching draft and keep edits"
        : status === "found" ? "Open matching draft" : "Check saved drafts")}
    </button>
    <button type="button" className="ui-button" onClick={onSeparate} aria-describedby={warningId}>
      {t("Save a separate draft")}
    </button>
  </>;
}
