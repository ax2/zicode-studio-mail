import { useId, useRef } from "react";
import { t } from "@zicode/studio-sdk";
import { MailActionIcon } from "./MailActionIcon";
import { type AttachmentSource, MailAttachmentOrigin } from "./MailAttachmentOrigin";
import { positionSuffix } from "./mail-attachment-names";

export function MailAttachmentQueueRecovery({ error, items, onRemove, onRetry, onDismiss }: {
  error: string;
  items: (AttachmentSource & { selection: string })[];
  onRemove: (selection: string) => void;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const manage = useRef<HTMLButtonElement>(null);
  const label = t("Manage queued attachments ({count})").replace("{count}", String(items.length));
  const edit = t("Edit queue ({count})").replace("{count}", String(items.length));

  function open() {
    const list = dialog.current;
    if (!list || list.open) return;
    if (typeof list.showModal === "function") list.showModal();
    else list.setAttribute("open", "");
    list.querySelector("h2")?.focus();
  }

  function close() {
    const list = dialog.current;
    if (typeof list?.close === "function") list.close();
    else list?.removeAttribute("open");
    manage.current?.focus();
  }

  function focusMail() {
    manage.current?.closest(".mail-local")?.querySelector<HTMLElement>(".mail-header h2")?.focus();
  }

  function remove(index: number, button: HTMLButtonElement) {
    if (items.length === 1) {
      close();
      focusMail();
    } else if (button.ownerDocument.activeElement === button) {
      const actions = dialog.current?.querySelectorAll<HTMLButtonElement>("li button");
      (actions?.[index + 1] ?? actions?.[index - 1])?.focus();
    }
    onRemove(items[index].selection);
  }

  return <div className="mail-attachment-warning">
    <p role="alert">{error}</p>
    <div className="ui-toolbar">
      <button className="ui-button ui-button--secondary ui-button--sm" type="button"
        ref={manage} aria-haspopup="dialog" title={label} onClick={open}>{edit}</button>
      <button className="ui-button ui-button--secondary ui-button--sm" type="button"
        title={t("Choose destination again")} onClick={onRetry}>{t("Choose folder")}</button>
      <button className="ui-icon-button" type="button" title={t("Dismiss attachment warning")}
        aria-label={t("Dismiss attachment warning")} onClick={() => { focusMail(); onDismiss(); }}>
        <MailActionIcon kind="close" />
      </button>
    </div>
    <dialog ref={dialog} className="ui-card mail-attachment-batch" aria-labelledby={heading}
      onCancel={event => { event.preventDefault(); close(); }}>
      <h2 id={heading} tabIndex={-1}>{label}</h2>
      <p>{t("Removing an attachment here only takes it off the list. The original email stays unchanged.")}</p>
      <ul>
        {items.map((item, index) => {
          const details = `${heading}-item-${index}`;
          const suffix = positionSuffix(item.position);
          return <li key={item.selection}>
            <div id={details}><MailAttachmentOrigin item={item} /></div>
            <button className="ui-button ui-button--secondary ui-button--sm" type="button"
              aria-label={suffix ? `${t("Remove attachment from queue")} ${item.name}${suffix}` : undefined}
              aria-describedby={details} onClick={event => remove(index, event.currentTarget)}>
              {t("Remove attachment from queue")}
            </button>
          </li>;
        })}
      </ul>
      <button className="ui-button ui-button--secondary" type="button" onClick={close}>{t("Done")}</button>
    </dialog>
  </div>;
}
