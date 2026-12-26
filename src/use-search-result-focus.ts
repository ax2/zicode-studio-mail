import { type RefObject, useLayoutEffect, useRef } from "react";

export function useSearchResultFocus(reading: boolean) {
  const activeFilter = useRef<HTMLInputElement>(null);
  const queryInput = useRef<HTMLInputElement>(null);
  const readingHeading = useRef<HTMLHeadingElement>(null);
  const focusOnRemoval = useRef<Element | null>(null);
  const firstResult = useRef<HTMLButtonElement>(null);
  const resultToRestore = useRef<{ button?: HTMLButtonElement } | null>(null);
  const openedResult = useRef<{ button: HTMLButtonElement; focusPending: boolean } | null>(null);

  // React detaches the ref before removing a focused control. Only recover focus
  // if that element actually disappears and nothing else has taken its place.
  function track<T extends HTMLElement>(node: T | null, target?: RefObject<T | null>) {
    if (!node) return;
    if (target) target.current = node;
    return () => {
      if (target?.current === node) target.current = null;
      if (node.ownerDocument.activeElement === node) focusOnRemoval.current = node;
    };
  }
  const filterRef = (node: HTMLInputElement | null) => track(node, activeFilter);

  function resultProps(index: number, selected: boolean) {
    return {
      "aria-pressed": selected,
      ref(button: HTMLButtonElement | null) {
        if (!button) return;
        // Marking a filtered message unread again mounts a new button for the same hit.
        if (selected && openedResult.current) openedResult.current.button = button;
        return track(button, index === 0 ? firstResult : undefined);
      },
    };
  }

  useLayoutEffect(() => {
    const previous = focusOnRemoval.current;
    focusOnRemoval.current = null;
    const restore = resultToRestore.current;
    const fallback = firstResult.current ?? activeFilter.current ?? queryInput.current;
    if (!reading && restore) {
      resultToRestore.current = null;
      (restore.button?.isConnected ? restore.button : fallback)?.focus();
      return;
    }
    // A late receipt may remove the focused hit after returning from the reader.
    if (previous && !previous.isConnected && previous.ownerDocument.activeElement === previous.ownerDocument.body) {
      fallback?.focus();
    }
    const result = openedResult.current;
    if (!reading || !result?.focusPending) return;
    result.focusPending = false;
    if (result.button.ownerDocument.activeElement === result.button) readingHeading.current?.focus();
  });

  return { queryInput, readingHeading, focusOnRemoval, openedResult, resultToRestore, resultProps, filterRef };
}
