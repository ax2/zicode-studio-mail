import { createContext, useContext, useSyncExternalStore, type Ref } from "react";
import { useMailActionFocus } from "./use-mail-action-focus";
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
  const { onFocus, onBlur } = useMailActionFocus();
  const refreshLabel = t(online ? "Refresh from server" : "Refresh saved messages");
  const searchLabel = t(search?.active ? "Close mail search" : "Search");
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
