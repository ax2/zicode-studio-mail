import { useEffect, useRef, type FocusEvent } from "react";

// Chromium drops focus when a mail operation disables a button or its fieldset.
// Only restore it when the operation has not already moved focus elsewhere.
export function useMailActionFocus() {
  const focusedAction = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const button = focusedAction.current;
    if (!button || button.matches(":disabled")) return;
    const doc = button.ownerDocument;
    if (doc.activeElement === button) return;
    focusedAction.current = null;
    if (button.isConnected && doc.activeElement === doc.body && !button.closest("[hidden]")) {
      button.focus({ preventScroll: true });
    }
  });
  function onFocus(event: FocusEvent<HTMLButtonElement>) {
    focusedAction.current = event.currentTarget;
  }
  function onBlur(event: FocusEvent<HTMLButtonElement>) {
    if (event.relatedTarget || !event.currentTarget.matches(":disabled")) focusedAction.current = null;
  }
  return { onFocus, onBlur };
}
