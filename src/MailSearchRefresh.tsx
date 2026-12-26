import { t } from "@zicode/studio-sdk";
import { MailActionIcon } from "./MailActionIcon";

// The shared toolbar belongs to the inbox, but requests and progress belong
// to the search pane. Keeping the button mounted also preserves keyboard focus.
export function MailSearchRefresh({ available, blocked, busy, onRefresh }: {
  available: boolean;
  blocked: boolean;
  busy: boolean;
  onRefresh: (button: HTMLButtonElement) => void;
}) {
  const label = t("Refresh cached results");
  const progress = t("Refreshing cached results…");
  return <>
    <button className="ui-icon-button ui-icon-button--sm ui-icon-button--ghost" type="button"
      aria-label={label} title={busy ? progress : label}
      disabled={!available} aria-disabled={blocked || undefined} aria-busy={busy}
      onClick={event => { if (available && !blocked) onRefresh(event.currentTarget); }}>
      <MailActionIcon kind="refresh" />
    </button>
    {busy && <span role="status">{progress}</span>}
  </>;
}
