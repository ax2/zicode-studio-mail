import { useId, useMemo } from "react";
import { t } from "@zicode/studio-sdk";
import type { Draft } from "./index";
import { attachmentLoss, draftForDeletion } from "./mail-draft-delete";

export function MailDraftDeleteButton({ drafts, edit, onDelete }: {
  drafts: Draft[];
  edit: Draft;
  onDelete: () => void;
}) {
  const id = useId();
  const { id: draftId, revision } = edit;
  const saved = useMemo(() => draftForDeletion(drafts, draftId, revision), [drafts, draftId, revision]);
  const warning = attachmentLoss(saved);
  return <span className={warning ? "ui-toolbar mail-draft-delete" : undefined}>
    <button className="ui-button" type="button" aria-describedby={warning ? id : undefined}
      onClick={onDelete}>{t("Delete draft")}</button>
    {warning && <span id={id}>{warning}</span>}
  </span>;
}
