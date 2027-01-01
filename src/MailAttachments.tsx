import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { Invoke } from "./index";
import { useMailAttachmentBatch } from "./MailAttachmentBatch";
import type { AttachmentOrigin } from "./MailAttachmentOrigin";
import { attachmentPositions, positionSuffix } from "./mail-attachment-names";
import { matchesAttachment, savedAttachment } from "./mail-attachment-receipt";

export const MailPreviewActive = createContext(true);

export type Attachment = { id: number; name: string; size: number; selection?: string; forwardVersion?: 1 };
export type MessageRef = {accountId: string; id: string} | {accountId: string; folder?:string; uidValidity: number; uid: number};

export type SampleTextPreview = (message: MessageRef, item: Attachment) => string | undefined;
export const MailSamplePreview = createContext<SampleTextPreview | undefined>(undefined);

type AttachmentContent = { kind: "text"; text: string } | { kind: "image"; png: string }
  | { kind: "pdf"; pages: string[]; pageCount: number };

function isPng(data: unknown) {
  return typeof data === "string" && data.startsWith("iVBORw0KGgo");
}

function PreviewImage({ png, alt }: { png: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p role="alert">{t("Could not preview this attachment. You can still save it.")}</p>;
  return <img alt={alt} src={"data:image/png;base64," + png} onError={() => setFailed(true)} />;
}

function PdfPreview({ pages, pageCount, name }: { pages: string[]; pageCount: number; name: string }) {
  const [index, setIndex] = useState(0);
  const controls = useRef<HTMLDivElement>(null);
  const previousIndex = useRef(index);
  useLayoutEffect(() => {
    // At either end the page button just used becomes disabled, losing Escape on Windows.
    if (previousIndex.current !== index && (index === 0 || index === pages.length - 1)) {
      controls.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
    }
    previousIndex.current = index;
  }, [index, pages.length]);
  return <>
    <div ref={controls} className="mail-pdf-controls">
      <button type="button" className="ui-button" disabled={!index} onClick={() => setIndex(index - 1)}>{t("Previous page")}</button>
      <span aria-live="polite">{index + 1} / {pageCount}</span>
      <button type="button" className="ui-button" disabled={index + 1 >= pages.length} onClick={() => setIndex(index + 1)}>{t("Next page")}</button>
    </div>
    {pages.length < pageCount && <p>{t("Partial preview. Download the attachment to read all pages.")}</p>}
    <PreviewImage key={index} alt={name + " · " + (index + 1)} png={pages[index]} />
  </>;
}

export function MailAttachmentReturn() {
  return <button type="button" className="ui-button ui-button--ghost mail-attachment-return" onClick={event => {
    event.currentTarget.closest("article")?.querySelector<HTMLElement>("[data-mail-attachment-heading]")?.focus();
  }}>{t("Back to attachments")}</button>;
}

export function MailAttachments({ items, invoke, message, messageTitle, origin, canDownload = true, stale = false, onStale, onReauthorize }: {
  items?: Attachment[];
  invoke?: Invoke;
  message: MessageRef;
  messageTitle?: string;
  origin?: AttachmentOrigin;
  canDownload?: boolean;
  stale?: boolean;
  onStale?: () => void;
  onReauthorize?: () => void;
}) {
  const connectionHint = useId();
  const batch = useMailAttachmentBatch();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const messageKey = JSON.stringify(message);
  const previewSample = useContext(MailSamplePreview);
  const context = useRef({ items, messageKey, invoke, canDownload, stale, previewSample });
  const previewSequence = useRef(0);
  const pending = useRef<(() => void) | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const [preview, setPreview] = useState<{
    context: typeof context.current;
    item: Attachment;
    origin: HTMLButtonElement;
    content?: AttachmentContent;
    error?: string;
  } | null>(null);
  const [status, setStatus] = useState<{ context: typeof context.current; text: string } | null>(null);
  if (context.current.invoke !== invoke || context.current.items !== items || context.current.messageKey !== messageKey ||
      context.current.canDownload !== canDownload || context.current.stale !== stale || context.current.previewSample !== previewSample) {
    context.current = { items, messageKey, invoke, canDownload, stale, previewSample };
  }
  const previewActive = useContext(MailPreviewActive);
  useEffect(() => {
    if (previewActive) return;
    pending.current?.();
    pending.current = null;
    setPreview(null);
  }, [previewActive]);
  const ownerContext = context.current;
  useEffect(() => {
    // Release content from the previous connection even when the message and part IDs match.
    setPreview(previous => previous?.context === ownerContext ? previous : null);
    setStatus(previous => previous?.context === ownerContext ? previous : null);
    return () => {
      if (context.current === ownerContext) context.current = {...ownerContext};
      pending.current?.();
      pending.current = null;
    };
  }, [ownerContext]);
  const visiblePreview = previewActive && preview?.context === ownerContext ? preview : null;
  const previewItem = visiblePreview?.item;
  useLayoutEffect(() => {
    if (previewItem) closeButton.current?.focus();
    else returnFocus.current?.focus();
    returnFocus.current = null;
  }, [previewItem]);
  if (!invoke || !items?.length) return null;
  const positions = attachmentPositions(items);
  const previewSuffix = previewItem ? positionSuffix(positions.get(previewItem)) : "";
  function dismissPreview() {
    pending.current?.();
    pending.current = null;
    returnFocus.current = visiblePreview?.origin ?? null;
    setPreview(null);
  }
  async function openPreview(item: Attachment, origin: HTMLButtonElement) {
    if (!previewActive || !invoke || stale || !item.selection) return;
    const owner = context.current;
    if (previewSample) {
      const text = previewSample(message, item);
      setPreview(typeof text === "string"
        ? { context: owner, item, origin, content: { kind: "text", text } }
        : { context: owner, item, origin, error: t("This sample attachment is unavailable.") });
      return;
    }
    if (!canDownload) return;
    pending.current?.();
    const request = ++previewSequence.current;
    const requestId = crypto.randomUUID();
    const cancel = () => {
      if (previewSequence.current === request) previewSequence.current++;
      void invoke({ kind: "cancelAttachmentPreview", accountId: message.accountId, requestId }).catch(() => {});
    };
    pending.current = cancel;
    const current = () => context.current === owner && previewSequence.current === request;
    const active = { context: owner, item, origin };
    setPreview(active);
    try {
      const content = await invoke<AttachmentContent>({ kind: "downloadAttachment", ...message,
        part: item.id, selection: item.selection, preview: true, requestId });
      if (!current()) return;
      if (!(content?.kind === "text" && typeof content.text === "string") &&
          !(content?.kind === "image" && isPng(content.png)) &&
          !(content?.kind === "pdf" && Array.isArray(content.pages) && content.pages.length > 0 &&
            content.pages.length <= 6 && content.pages.every(isPng) &&
            Number.isSafeInteger(content.pageCount) && content.pageCount >= content.pages.length)) {
        throw new Error("mail_preview_invalid");
      }
      if (!matchesAttachment(content, { message, part: item.id, selection: item.selection }, { requestId })) {
        setPreview({ ...active, error: t("Could not verify this attachment. Close the preview and try again.") });
        return;
      }
      setPreview({ ...active, content });
    } catch (error) {
      if (!current()) return;
      const reason = String(error).replace(/^Error:\s*/, "");
      if (/mail_attachment_changed|mail_attachment_missing/.test(reason)) onStale?.();
      if (/gmail_reauthorize|mail_client_password_or_admin_policy/.test(reason)) onReauthorize?.();
      setPreview({ ...active, error: t(reason === "mail_preview_too_large"
        ? "Attachment exceeds the preview limit." : "Could not preview this attachment. You can still save it.") });
    } finally {
      if (pending.current === cancel) pending.current = null;
    }
  }
  async function save(item: Attachment) {
    if (previewSample || !canDownload || stale || lock.current || !invoke) return;
    const requestContext = context.current;
    lock.current = true;
    setBusy(true);
    setStatus({ context: requestContext, text: t("Saving attachment…") });
    try {
      const result = await invoke({ kind: "downloadAttachment", ...message, part: item.id, selection: item.selection });
      if (context.current !== requestContext) return;
      const outcome = savedAttachment(result, { message, part: item.id, selection: item.selection });
      setStatus({ context: requestContext, text: t(outcome === true ? "Attachment saved." : outcome === false
        ? "Download canceled." : "Could not confirm the attachment was saved. Check the destination before retrying.") });
    } catch (error) {
      if (context.current !== requestContext) return;
      const reason = String(error).replace(/^Error:\s*/, "");
      if (reason === "mail_attachment_changed" || reason === "mail_attachment_missing") {
        onStale?.();
        setStatus(onStale ? null : { context: requestContext, text: t("The inbox changed. Refresh it before continuing.") });
      } else if (onReauthorize && (reason === "gmail_reauthorize" || reason === "mail_client_password_or_admin_policy")) {
        onReauthorize();
        setStatus(null);
      } else {
        setStatus({ context: requestContext, text: t(reason.includes("mail_attachment_exists") ? "A file with that name already exists. Choose another name." :
          /credentials_disabled|password_missing|reauthorize/.test(reason) ? "Connect this mail account to download attachments." : "Could not download the attachment.") });
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return <section className="mail-attachments" aria-label={t("Attachments")}><h4 tabIndex={-1} data-mail-attachment-heading>{t("Attachments")}</h4>
    {previewSample ? <p>{t("Offline samples are available for preview only.")}</p>
      : !canDownload && <p id={connectionHint}>{t("Connect this mail account to download attachments.")}</p>}
    <ul>
    {items.map(item => {
      const selection = item.selection;
      const position = positions.get(item);
      const suffix = positionSuffix(position);
      const queued = batch?.items.some(entry => entry.selection === selection);
      return <li key={item.id}>
        <span className="mail-attachment-name"><bdi translate="no">{item.name}</bdi>{suffix}
          <small> {item.size.toLocaleString()} B{!previewSample && "uid" in message && <> ({t("transfer size")})</>}</small>
        </span>
        {item.size > 1024 * 1024 ? <small>{t("Attachment exceeds the preview limit.")}</small>
          : !/\.(?:txt|png|jpe?g)$/i.test(item.name) &&
            !(navigator.platform.startsWith("Win") && /\.pdf$/i.test(item.name)) ? <small>{t("Preview unavailable for this format.")}</small>
          : item.selection && <button className="ui-button" type="button"
            disabled={(!previewSample && !canDownload) || stale || visiblePreview?.item.id === item.id}
            aria-label={`${t("Preview attachment")} ${item.name}${suffix}`}
            onClick={event => void openPreview(item, event.currentTarget)}>{t("Preview attachment")}</button>}
        {!previewSample && <button className="ui-button" type="button" aria-disabled={busy || stale || !canDownload || undefined}
          aria-describedby={canDownload ? undefined : connectionHint} aria-label={`${t("Download attachment")} ${item.name}${suffix}`}
          onClick={() => void save(item)}>{t("Download attachment")}</button>}
        {!previewSample && batch && selection && <button className="ui-button ui-button--ghost" type="button"
          aria-pressed={queued}
          disabled={batch.busy || (!queued && (stale || !canDownload || batch.items.length >= batch.limit))}
          aria-label={`${t(queued ? "Remove attachment from queue" : "Queue attachment")} ${item.name}${suffix}`}
          onClick={() => batch.toggle({ name: item.name, position, part: item.id, selection, message, invoke,
            subject: messageTitle, origin })}>
          {t(queued ? "Remove attachment from queue" : "Queue attachment")}
        </button>}
      </li>;
    })}
  </ul>
  {visiblePreview && <section key={visiblePreview.item.id} className="mail-attachment-preview" aria-label={t("Attachment preview")}
    onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      dismissPreview();
    }}>
    <strong translate="no"><bdi>{visiblePreview.item.name}</bdi>{previewSuffix}</strong>
    <button type="button" ref={closeButton} className="ui-button" onClick={dismissPreview}>{t("Close preview")}</button>
    {visiblePreview.error ? <p role="alert">{visiblePreview.error}</p>
      : visiblePreview.content?.kind === "text" ? <pre translate="no">{visiblePreview.content.text}</pre>
      : visiblePreview.content?.kind === "pdf" ? <PdfPreview {...visiblePreview.content} name={visiblePreview.item.name + previewSuffix} />
      : visiblePreview.content?.kind === "image" ? <PreviewImage alt={visiblePreview.item.name + previewSuffix} png={visiblePreview.content.png} />
      : <p role="status">{t("Loading attachment preview…")}</p>}
  </section>}
  {status?.context === context.current && <p role="status">{status.text}</p>}</section>;
}
