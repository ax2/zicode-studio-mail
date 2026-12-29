import { createContext, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { isImeComposing, t } from "@zicode/studio-sdk";
import type { Draft } from "./index";

type Editor = HTMLInputElement | HTMLTextAreaElement;
type PendingSave = {
  account: string;
  field: Editor | null;
  start: number;
  end: number;
  direction: Editor["selectionDirection"];
  revision: number;
};

// Keyboard saves own their focus even when the result arrives after leaving Mail.
export const DraftRecoveryAutoFocus = createContext(true);

export function useDraftSaveShortcut({ account, active, busy, dirty, needsReview, edit, onSave }: {
  account: string;
  active: boolean;
  busy: boolean;
  dirty: boolean;
  needsReview: boolean;
  edit: Draft;
  onSave: () => void;
}) {
  const composing = useRef<string | null>(null);
  const pending = useRef<PendingSave | null>(null);
  const [status, setStatus] = useState<"saving" | "saved">();
  useLayoutEffect(() => {
    if (!active || composing.current !== account) composing.current = null;
  }, [account, active]);

  function onKeyDown(event: KeyboardEvent<HTMLFieldSetElement>) {
    if (!active || event.defaultPrevented || event.ctrlKey === event.metaKey || event.altKey || event.shiftKey ||
      event.key.toLowerCase() !== "s" || isImeComposing(event.nativeEvent, composing.current === account)) return;
    // Only the three composer labels are direct children. Search, signatures
    // and any controls within the delivery review have their own shortcuts.
    const field = (event.target as HTMLElement).closest<Editor>("input, textarea");
    if (!field || field.closest("label")?.parentElement !== event.currentTarget ||
      field.ownerDocument.activeElement !== field || field.closest("[hidden], [inert]")) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || busy || !dirty || needsReview || field.matches(":disabled")) return;
    pending.current = {
      account, field, start: field.selectionStart ?? 0, end: field.selectionEnd ?? 0,
      direction: field.selectionDirection, revision: edit.revision,
    };
    setStatus("saving");
    onSave();
  }

  useLayoutEffect(() => {
    const request = pending.current;
    if (!active || !request || request.account !== account) {
      pending.current = null;
      if (!busy) setStatus(undefined);
      return;
    }
    const { field } = request;
    if (busy) {
      // A disabled fieldset can drop focus onto the document. A deliberate move
      // elsewhere, even if followed by another blur, must win over restoration.
      if (!field) return;
      const doc = field.ownerDocument;
      const moved = () => { request.field = null; };
      doc.addEventListener("focusin", moved);
      doc.addEventListener("pointerdown", moved);
      doc.defaultView?.addEventListener("blur", moved);
      return () => {
        doc.removeEventListener("focusin", moved);
        doc.removeEventListener("pointerdown", moved);
        doc.defaultView?.removeEventListener("blur", moved);
      };
    }
    pending.current = null;
    setStatus(!dirty && edit.id && edit.revision === request.revision + 1 ? "saved" : undefined);
    if (!field?.isConnected || field.matches(":disabled") || field.closest("[hidden], [inert]")) return;
    const doc = field.ownerDocument;
    if (doc.activeElement !== doc.body) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(request.start, request.end, request.direction ?? undefined);
  }, [account, active, busy, dirty, edit]);

  return {
    handlers: {
      "aria-keyshortcuts": needsReview ? undefined : "Control+S Meta+S",
      onKeyDown,
      onCompositionStart() { if (active) composing.current = account; },
      onCompositionEnd() { composing.current = null; },
      onBlur() { composing.current = null; },
    },
    autoFocusRecovery: active && status !== "saving",
    feedback: <div className="mail-draft-save-hint" aria-live="polite" role={status === "saved" ? "status" : undefined}>
      {needsReview ? t("Review the draft warning below before saving.") :
        status === "saved" ? t("Draft saved locally.") : t("Save locally with Ctrl+S or ⌘S")}
    </div>,
  };
}
