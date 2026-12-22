import { createContext, useId, useLayoutEffect, useRef } from "react";
import { t } from "@zicode/studio-sdk";
import { mailLinkLabelDiffers } from "./mail-link-url";

export const MailLinkContext = createContext<((url: string) => Promise<void>) | undefined>(undefined);

export function MailLinkReview({ url, label, trigger, onCancel, onConfirm }: {
  url: URL; label: string; trigger: HTMLButtonElement; onCancel: () => void; onConfirm: () => void;
}) {
  const heading = useId();
  const details = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (typeof element?.showModal === "function") element.showModal();
    else element?.setAttribute("open", "");
    cancel.current?.focus();
    return () => {
      if (element?.open && typeof element.close === "function") element.close();
      if (trigger.isConnected) trigger.focus();
    };
  }, [trigger]);

  return <dialog ref={dialog} className="ui-card mail-link-review" aria-labelledby={heading} aria-describedby={details}
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    <h2 id={heading}>{t("Open email link?")}</h2>
    <div id={details} className="mail-link-details">
      <p>{t("Destination domain")} <strong><bdi dir="ltr" translate="no">{url.host}</bdi></strong></p>
      <p>{t("Destination address")} <bdi dir="ltr" translate="no">{url.href}</bdi></p>
      {mailLinkLabelDiffers(label, url) && <p>{t("The link text differs from the destination.")}</p>}
    </div>
    <div className="ui-toolbar">
      <button ref={cancel} type="button" className="ui-button" onClick={onCancel}>{t("Cancel")}</button>
      <button type="button" className="ui-button ui-button--primary" onClick={onConfirm}>{t("Open in Studio browser")}</button>
    </div>
  </dialog>;
}
