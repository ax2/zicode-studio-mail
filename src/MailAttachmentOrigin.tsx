import { t } from "@zicode/studio-sdk";

// Presentation only. A queued file may outlive its reader or the selected account.
export type AttachmentOrigin = { address?: string; directory?: string | null; sender?: string };

export function attachmentSourceText(value?: string | null) {
  return typeof value === "string" ? value.trim() : "";
}

export function MailAttachmentOrigin({ origin }: { origin?: AttachmentOrigin }) {
  const address = attachmentSourceText(origin?.address);
  const directory = attachmentSourceText(origin?.directory);
  const sender = attachmentSourceText(origin?.sender);
  return <>
    {(address || directory) && <p className="mail-attachment-account">
      {address && <bdi translate="no">{address}</bdi>}
      {address && directory && " · "}
      {directory && <bdi translate="no">{directory === "INBOX" ? t("Inbox") : directory}</bdi>}
    </p>}
    {sender && <p className="mail-attachment-message">{t("Mail from")} <bdi translate="no">{sender}</bdi></p>}
  </>;
}
