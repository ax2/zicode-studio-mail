import { t } from "@zicode/studio-sdk";
import { useMailActionFocus } from "./use-mail-action-focus";

const paths = {
  account: "M3 6h14v10H3z M3 6l7 5 7-5 M7 6V3h6v3",
  inbox: "M3 11l2-6h10l2 6v5H3z M3 11h4l1 2h4l1-2h4",
  sent: "M3 9l14-6-6 14-2-6-6-2Zm6 2 8-8",
  drafts: "M12 3H5v14h10V6l-3-3z M12 3v4h3 M8 10h4 M8 13h4",
  archive: "M3 4h14v4H3z M5 8v8h10V8 M8 11h4",
  junk: "M10 3l7 13H3z M10 7v4 M10 13h.01",
  trash: "M3 5h14 M7 5V3h6v2 M5 5l1 12h8l1-12 M8 8v5 M12 8v5",
  folder: "M3 6h5l2 2h7v8H3z",
  label: "M3 4h7l7 7-6 6-8-8z M7 7h.01",
  chevron: "m8 5 5 5-5 5",
  compose: "M11 4H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9M10 10l1-3 5-5 2 2-5 5-3 1Z",
  search: "M13 13l4 4M15 9a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z",
  close: "m5 5 10 10M15 5 5 15",
  refresh: "M16 7A6 6 0 1 0 16 13M16 3v4h-4",
  settings: "M3 5h14M3 10h14M3 15h14M7 3v4M13 8v4M8 13v4",
  attachments: "M8 12l5-5a2 2 0 0 1 3 3l-6 6a4 4 0 0 1-6-6l6-6",
  reply: "M8 4 3 9l5 5V10h2a7 7 0 0 1 7 6V15a6 6 0 0 0-6-6H3",
  forward: "m12 4 5 5-5 5V10h-2a7 7 0 0 0-7 6v-1a6 6 0 0 1 6-6h8",
};

export function MailActionIcon({ kind }: { kind: keyof typeof paths }) {
  return <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true" data-mail-icon={kind} fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[kind]} />
  </svg>;
}

export function MailDraftActionButton({ action, disabled, onClick }: {
  action: "reply" | "forward";
  disabled?: boolean;
  onClick: () => void;
}) {
  const { onFocus, onBlur } = useMailActionFocus();
  const label = t(action === "reply" ? "Reply to email" : "Forward email");
  return <button className="ui-icon-button" type="button" disabled={disabled} aria-label={label} title={label}
    onFocus={onFocus} onBlur={onBlur} onClick={onClick}>
    <MailActionIcon kind={action} />
  </button>;
}
