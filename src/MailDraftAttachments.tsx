import { type ComponentType, type Ref, useId, useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { Draft, Invoke } from "./index";
import type { AttachmentIntent } from "./mail-draft-attachment-check";
import { draftAttachmentLabels } from "./mail-attachment-names";

export type DraftAttachmentChange = {
  intent: AttachmentIntent;
  run(target: { account: string; id: string; revision: number }): Promise<{ changed: boolean; revision?: number }>;
};

type Controls = {
  draft: Draft;
  disabled: boolean;
  actionRef: Ref<HTMLButtonElement>;
  onChange: (button: HTMLButtonElement, change: DraftAttachmentChange) => void;
};

export type SampleDraftControl = ComponentType<Controls & { account: string }>;

export function MailDraftAttachments({ draft, actionRef, disabled, onChange, invoke }: Controls & { invoke: Invoke }) {
  const groupId = useId();
  const remove = t("Remove attachment");
  const files = draftAttachmentLabels(draft.attachments);
  const multiple = files.length > 1;
  return <>
    <button className="ui-button" type="button" ref={actionRef} disabled={disabled}
      onClick={event => onChange(event.currentTarget, {
        intent: { kind: "pick" }, run: target => invoke({ kind: "pickAttachment", ...target }),
      })}>
      {t("Add attachment")}
    </button>
    {files.map((file, index) => {
      const detail = groupId + "-" + index;
      return <div key={file.id}>
        <span id={detail}><bdi translate="no">{file.name}</bdi>{file.suffix} <span id={detail + "-size"}>({file.size} B)</span></span>{" "}
        <button className="ui-button" type="button" disabled={disabled}
          aria-label={multiple ? remove + " " + file.name + file.suffix : undefined}
          aria-describedby={multiple ? detail + "-size" : detail}
          onClick={event => onChange(event.currentTarget, {
            intent: { kind: "remove", id: file.id },
            run: target => invoke({ kind: "removeAttachment", ...target, attachment: file.id }),
          })}>{remove}</button>
      </div>;
    })}
  </>;
}

export function SampleDraftFiles({ files }: { files: NonNullable<Draft["attachments"]> }) {
  const [open, setOpen] = useState(false);
  return <div>
    <button type="button" className="ui-button" aria-expanded={open} onClick={() => setOpen(!open)}>
      {t("Draft attachments ({count})").replace("{count}", String(files.length))}
    </button>
    {open && draftAttachmentLabels(files).map(file => <div key={file.id} translate="no">
      {file.name}{file.suffix} ({file.size} B)
    </div>)}
  </div>;
}
