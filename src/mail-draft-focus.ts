// Disabling a fieldset can move focus to the document without user input.
// A deliberate move, even when followed by blur, cancels deferred restoration.
export function watchDraftFocus(field: HTMLElement, cancel: () => void) {
  const doc = field.ownerDocument;
  doc.addEventListener("focusin", cancel);
  doc.addEventListener("pointerdown", cancel);
  doc.defaultView?.addEventListener("blur", cancel);
  return () => {
    doc.removeEventListener("focusin", cancel);
    doc.removeEventListener("pointerdown", cancel);
    doc.defaultView?.removeEventListener("blur", cancel);
  };
}
