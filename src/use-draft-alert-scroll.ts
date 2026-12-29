import { useLayoutEffect, useRef } from "react";

type Action = { panel: HTMLElement; button: Element; offset: number };

// Disabling the fieldset during a write can blur the button. Only reveal it
// if the new alert clipped it and the user hasn't moved on in the meantime.
export function useDraftAlertScroll(active: boolean, busy: boolean, error: string) {
  const pending = useRef<Action | null>(null);

  useLayoutEffect(() => {
    const action = pending.current;
    if (!action) return;
    const { button, panel } = action;
    if (active && busy) {
      // A previous alert may have disappeared at the start of this request.
      action.offset = panel.scrollTop;
      return;
    }
    pending.current = null;
    if (!active || !error || panel.scrollTop !== action.offset || !panel.contains(button)) return;
    const doc = button.ownerDocument;
    if (doc.activeElement !== doc.body && doc.activeElement !== button) return;
    if (button.getBoundingClientRect().bottom > panel.getBoundingClientRect().bottom) {
      button.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [active, busy, error]);

  return function rememberAction(panel: HTMLElement | null) {
    pending.current = null;
    if (!active || !panel) return;
    const button = panel.ownerDocument.activeElement;
    if (!button?.matches("button") || !panel.contains(button)) return;
    const bounds = button.getBoundingClientRect();
    const viewport = panel.getBoundingClientRect();
    if (bounds.top < viewport.bottom && bounds.bottom > viewport.top) {
      pending.current = { panel, button, offset: panel.scrollTop };
    }
  };
}
