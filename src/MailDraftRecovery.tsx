import { useContext, useId, useLayoutEffect, useRef } from "react";
import { DraftRecoveryAutoFocus } from "./use-draft-save-shortcut";
import { t } from "@zicode/studio-sdk";

export type DraftState = "clean" | "dirty" | "conflict" | "delete-unknown" | "copied" | "recovered";

export function isDraftConflict(reason: unknown) {
  return String(reason).replace(/^Error:\s*/, "") === "mail_conflict";
}

export function needsDraftCopy(state: DraftState) {
  return state === "conflict" || state === "delete-unknown";
}

export function MailDraftRecovery({ state, busy, hasError, onCopy }: {
  state: DraftState;
  busy: boolean;
  hasError: boolean;
  onCopy: () => void;
}) {
  const warningId = useId();
  const autoFocus = useContext(DraftRecoveryAutoFocus);
  const copy = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (busy || !needsDraftCopy(state)) return;
    const button = copy.current;
    if (button && button.ownerDocument.activeElement === button.ownerDocument.body) button.focus();
  }, [state, busy]);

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
