import { type ReactNode, useLayoutEffect, useRef } from "react";
import { t } from "@zicode/studio-sdk";

export type SearchFailure = { unverified: boolean; reveal?: boolean };

// The toolbar can be outside the scrollable results pane. Do not follow a slow
// request if the user has moved on to another control or scrolled elsewhere.
export function captureSearchPosition(input: HTMLInputElement | null, button?: HTMLButtonElement) {
  const pane = input?.closest(".mail-list-mode, .mail-inbox-messages");
  const origin = button ?? input?.ownerDocument.activeElement;
  if (!pane || !origin || (!button && !input?.form?.contains(origin))) return;
  const top = pane.scrollTop;
  return () => {
    const doc = pane.ownerDocument;
    return pane.scrollTop === top && !pane.closest("[hidden]") &&
      (doc.activeElement === origin || (doc.activeElement === doc.body && origin.matches(":disabled")));
  };
}

export function MailSearchFailure({ error, children }: { error: SearchFailure | null; children: ReactNode }) {
  const notice = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (error?.reveal) notice.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [error]);
  return <div ref={notice} className="mail-search-error">
    {error && <span role="alert">{t(error.unverified
      ? "Could not verify these search results. Try again." : "Could not access local mail data.")}</span>}
    {children}
  </div>;
}
