import { useState, type ComponentType, type Ref } from "react";
import { t } from "@zicode/studio-sdk";
import type { Draft, Invoke } from "./index";

export type DraftAttachmentChange = (target: { account: string; id: string; revision: number }) =>
  Promise<{ changed: boolean; revision?: number }>;

type Controls = {
  draft: Draft;
  disabled: boolean;
  actionRef: Ref<HTMLButtonElement>;
  onChange: (button: HTMLButtonElement, change: DraftAttachmentChange) => void;
};

export type SampleDraftControl = ComponentType<Controls & { account: string }>;

export function MailDraftAttachments({ draft, actionRef, disabled, onChange, invoke }: Controls & { invoke: Invoke }) {
  return <>
    <button className="ui-button" type="button" ref={actionRef} disabled={disabled}
      onClick={event => onChange(event.currentTarget, target => invoke({ kind: "pickAttachment", ...target }))}>
      {t("Add attachment")}
    </button>
    {draft.attachments?.map(file => <div key={file.id}>
      {file.name} ({file.size} B) <button className="ui-button" type="button" disabled={disabled}
        onClick={event => onChange(event.currentTarget, target => invoke({
          kind: "removeAttachment", ...target, attachment: file.id,
        }))}>{t("Remove attachment")}</button>
    </div>)}
  </>;
}

export function SampleDraftFiles({ files }: { files: NonNullable<Draft["attachments"]> }) {
  const [open, setOpen] = useState(false);
  return <div>
    <button type="button" className="ui-button" aria-expanded={open} onClick={() => setOpen(!open)}>
      {t("Draft attachments ({count})").replace("{count}", String(files.length))}
    </button>
    {open && files.map(file => <div key={file.id} translate="no">{file.name} ({file.size} B)</div>)}
  </div>;
}
