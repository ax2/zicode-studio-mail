import { getLocale, t } from "@zicode/studio-sdk";

export interface MailHeaderFields {
  sentAtMs?: number;
  to?: string;
  cc?: string;
}

type MessageDetails = MailHeaderFields & {
  subject?: string;
  sender?: string;
  senderName?: string;
  mailboxDateMs?: number;
};

function headerText(value: string | undefined) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function senderText({ senderName, sender }: MessageDetails) {
  const name = headerText(senderName);
  const address = headerText(sender);
  return name && address ? `${name} <${address}>` : name || address;
}

function messageTime({ sentAtMs, mailboxDateMs }: MessageDetails) {
  for (const value of [sentAtMs, mailboxDateMs === 0 ? undefined : mailboxDateMs]) {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) continue;
    const date = new Date(value);
    if (Number.isFinite(date.getTime())) return date;
  }
  return null;
}

export function legacyMailSentAt(value: string | undefined) {
  if (typeof value !== "string" || value.length > 128 ||
      !/^(?:[a-z]{3},\s+)?\d{1,2}\s+[a-z]{3}\s+\d{4}\s+\d{2}:\d{2}(?::\d{2})?\s+(?:[+-]\d{4}|GMT|UT)(?:\s+\([-\w ]+\))?\s*$/i.test(value)) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function HeaderSubject({ subject }: { subject?: string }) {
  const text = headerText(subject);
  return text ? <bdi translate="no">{text}</bdi> : t("No subject");
}

function HeaderTime({ date, compact = false }: { date: Date; compact?: boolean }) {
  const text = new Intl.DateTimeFormat(getLocale(), {
    dateStyle: compact ? "short" : "medium",
    timeStyle: "short",
  }).format(date);
  return <time dateTime={date.toISOString()}>{text}</time>;
}

export function MailUnreadFilter({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="mail-unread-filter">
    <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} />
    {t("Unread only")}
  </label>;
}

export function MailReadStatus({ unread }: { unread?: boolean }) {
  if (typeof unread !== "boolean") return null;
  return <span className={unread ? "mail-message-unread" : "mail-message-read"}>{t(unread ? "Unread" : "Read")}</span>;
}

export function MailMessageListHeading({ details, unread, snippet, hasAttachments }: {
  details: MessageDetails; unread?: boolean; snippet?: string; hasAttachments?: boolean;
}) {
  const sender = senderText(details);
  const date = messageTime(details);
  const preview = headerText(snippet);
  return <>
    <strong><HeaderSubject subject={details.subject} /></strong>
    {(sender || date || typeof unread === "boolean" || hasAttachments) && <small className="mail-message-list-meta">
      {sender && <bdi translate="no">{sender}</bdi>}
      {date && <HeaderTime date={date} compact />}
      <MailReadStatus unread={unread} />
      {hasAttachments && <span>{t("Has attachments")}</span>}
    </small>}
    {preview && <bdi className="mail-message-list-snippet" translate="no">{preview}</bdi>}
  </>;
}

export function MailMessageHeader({ details, unread }: { details: MessageDetails; unread?: boolean }) {
  const sender = senderText(details);
  const to = headerText(details.to);
  const cc = headerText(details.cc);
  const date = messageTime(details);
  return <header className="mail-message-header">
    <h3><HeaderSubject subject={details.subject} /></h3>
    <MailReadStatus unread={unread} />
    {(sender || to || cc || date) && <dl>
      {sender && <><dt>{t("Mail from")}</dt><dd><bdi translate="no">{sender}</bdi></dd></>}
      {to && <><dt>{t("Mail to")}</dt><dd><bdi translate="no">{to}</bdi></dd></>}
      {cc && <><dt>{t("Mail cc")}</dt><dd><bdi translate="no">{cc}</bdi></dd></>}
      {date && <><dt>{t("Message date")}</dt><dd><HeaderTime date={date} /></dd></>}
    </dl>}
  </header>;
}
