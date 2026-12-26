import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type FocusEvent, type Ref } from "react";
import { t } from "@zicode/studio-sdk";
import { MailActionIcon } from "./MailActionIcon";

export type SearchTargets = { list: HTMLElement; reader: HTMLElement; refresh?: HTMLElement | null };
export const MailSearchSurface = createContext<{
  active: boolean;
  hasResult: boolean;
  toggle: () => void;
  setTargets: (targets: SearchTargets | null) => void;
  setRefreshTarget?: (node: HTMLSpanElement | null) => void;
} | null>(null);

function observeConnection(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

export function MailListActions({ name, refresh, refreshing, cached, refreshRef }: {
  name: string; refresh: (origin: HTMLButtonElement) => void;
  refreshing: boolean; cached: boolean; refreshRef?: Ref<HTMLButtonElement>;
}) {
  const search = useContext(MailSearchSurface);
  const online = useSyncExternalStore(observeConnection, () => navigator.onLine);
  // A refresh can disable the entire inbox fieldset, including the search toggle.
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
  const refreshLabel = t(online ? "Refresh from server" : "Refresh saved messages");
  const searchLabel = t(search?.active ? "Close mail search" : "Search");
  function onFocus(event: FocusEvent<HTMLButtonElement>) {
    focusedAction.current = event.currentTarget;
  }
  function onBlur(event: FocusEvent<HTMLButtonElement>) {
    if (event.relatedTarget || !event.currentTarget.matches(":disabled")) focusedAction.current = null;
  }
  return <div className="ui-toolbar mail-list-actions">
    <h3 translate="no">{search?.active ? t("Search results") : name}</h3>
    {search && <button className="ui-icon-button ui-icon-button--sm ui-icon-button--ghost" type="button"
      onFocus={onFocus} onBlur={onBlur}
      aria-label={searchLabel} title={searchLabel} aria-expanded={search.active} onClick={search.toggle}>
      <MailActionIcon kind={search.active ? "close" : "search"} />
    </button>}
    {search?.active ? <span className="ui-toolbar" ref={search.setRefreshTarget} /> : <>
      <button ref={refreshRef} className="ui-icon-button ui-icon-button--sm ui-icon-button--ghost" type="button"
        onFocus={onFocus} onBlur={onBlur}
        aria-label={refreshLabel} title={refreshing ? t("Refreshing mail…") : refreshLabel}
        aria-busy={refreshing} disabled={refreshing || (online && cached)} onClick={event => refresh(event.currentTarget)}>
        <MailActionIcon kind="refresh" />
      </button>
      {refreshing && <span role="status">{t("Refreshing mail…")}</span>}
    </>}
  </div>;
}
