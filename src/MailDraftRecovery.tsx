import { useContext, useId, useLayoutEffect, useRef } from "react";
import { DraftRecoveryAutoFocus } from "./use-draft-save-shortcut";
import { t } from "@zicode/studio-sdk";

export type DraftState = "clean" | "dirty" | "save-unknown" | "checked" | "checked-dirty" | "update-missing"
  | "conflict" | "delete-unknown" | "copied" | "recovered";

export function isDraftConflict(reason: unknown) {
  return String(reason).replace(/^Error:\s*/, "") === "mail_conflict";
}

export function needsDraftCopy(state: DraftState) {
  return state === "conflict" || state === "delete-unknown";
}

export function hasDraftChanges(state: DraftState) {
  return state === "dirty" || state === "save-unknown" || state === "checked-dirty" ||
    state === "update-missing" || needsDraftCopy(state);
}

const checkedMessages = {
  checked: "Your text matches the saved version.",
  "checked-dirty": "The last update was saved. Your later edits still need saving.",
  "update-missing": "The saved version is unchanged. Save again to keep your edits.",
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
    const check = checking.current;
    checking.current = null;
    if (check === "interrupted") return;
    const target = needsDraftCopy(state) ? copy.current : check ? result.current ?? retry.current : null;
    if (target && target.ownerDocument.activeElement === target.ownerDocument.body) target.focus();
  }, [state, busy]);

  if (onCheckVersion) return <button type="button" className="ui-button" ref={retry}
    onClick={() => { checking.current = "pending"; onCheckVersion(); }}>{t("Check saved version")}</button>;
  if (!hasError && (state === "checked" || state === "checked-dirty" || state === "update-missing")) {
    return <p role="status" tabIndex={-1} ref={result}>{t(checkedMessages[state])}</p>;
  }
  if (needsDraftCopy(state)) return <>
    <p role="alert" id={warningId}>{t(state === "delete-unknown"
      ? "Could not confirm whether the draft was deleted. Reload drafts to check, or save the recipient, subject and message in a new draft without attachments or reply links."
      : "This draft was changed or deleted elsewhere. You can save the recipient, subject and message in a new draft without attachments or reply links.")}</p>
    <button className="ui-button" type="button" ref={autoFocus ? copy : undefined} aria-describedby={warningId} onClick={onCopy}>{t("Save as a new draft")}</button>
  </>;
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
  useLayoutEffect(() => {
    const button = primary.current;
    if (!busy && button && button.ownerDocument.activeElement === button.ownerDocument.body) button.focus();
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
