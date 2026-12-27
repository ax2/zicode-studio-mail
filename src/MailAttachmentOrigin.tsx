import type { ReactNode } from "react";
import { t } from "@zicode/studio-sdk";
import { type AttachmentPosition, positionSuffix } from "./mail-attachment-names";

// Presentation only. A queued file may outlive its reader or the selected account.
export type AttachmentOrigin = { address?: string; directory?: string | null; sender?: string };
export type AttachmentSource = {
  name: string;
  position?: AttachmentPosition;
  subject?: string;
  origin?: AttachmentOrigin;
};

function attachmentSourceText(value?: string | null) {
  return typeof value === "string" ? value.trim() : "";
}

export function MailAttachmentOrigin({ item, children }: { item: AttachmentSource; children?: ReactNode }) {
  const { origin } = item;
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
    <p><bdi translate="no">{attachmentSourceText(item.subject) || t("No subject")}</bdi>{" · "}
      <bdi translate="no">{item.name}</bdi>{positionSuffix(item.position)}{children}
    </p>
  </>;
}
