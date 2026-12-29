import { useLayoutEffect, useRef } from "react";

// A write disables the fieldset. Restore the next action only if focus stayed here.
export function useSignatureActionFocus() {
  const button = useRef<HTMLButtonElement>(null);
  const pending = useRef<{ panel: Element | null; top?: number } | null>(null);
  useLayoutEffect(() => {
    const action = button.current;
    const from = pending.current;
    if (!from || !action || action.matches(":disabled")) return;
    pending.current = null;
    const doc = action.ownerDocument;
    if (doc.activeElement !== doc.body && doc.activeElement !== action) return;
    if (action.closest("[hidden]") || !action.closest("details[open]") || from.panel?.scrollTop !== from.top) return;
    action.focus({ preventScroll: true });
    const bounds = action.getBoundingClientRect();
    const view = from.panel?.getBoundingClientRect();
    const alert = action.closest("details")?.querySelector('[role="alert"]');
    const start = alert?.getBoundingClientRect().top ?? bounds.top;
    if (start < Math.max(0, view?.top ?? 0) ||
      bounds.bottom > Math.min(doc.documentElement.clientHeight, view?.bottom ?? Infinity)) {
      action.scrollIntoView?.({ block: "center", inline: "nearest" });
    }
  });
  function remember() {
    const action = button.current;
    if (!action || action.ownerDocument.activeElement !== action) return;
    const panel = action.closest(".mail-workspace-body");
    pending.current = { panel, top: panel?.scrollTop };
  }
  return { button, remember };
}
