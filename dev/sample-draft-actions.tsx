import { useId } from "react";
import type { Invoke } from "../src";
import type { SampleDraftControl } from "../src/MailDraftAttachments";
import { sampleFile, supportsSampleFile } from "./sample-draft-file";

export function sampleDraftControl(local: Invoke, zh: boolean): SampleDraftControl {
  return function SampleDraftFile({ draft, account, disabled, actionRef, onChange }) {
    const detail = useId();
    if (!supportsSampleFile(account)) return null;
    const file = draft.attachments?.find(row => row.id === sampleFile.id);
    if (file && (file.name !== sampleFile.name || file.size !== sampleFile.size)) return null;
    const label = file ? (zh ? "移除样例附件" : "Remove sample attachment")
      : (zh ? "添加样例附件" : "Add sample attachment");
    const status = file ? (zh ? "已附加" : "Attached") : (zh ? "本地样例" : "Local sample");
    return <div className="ui-toolbar">
      <button className="ui-button" type="button" ref={actionRef} disabled={disabled} aria-describedby={detail}
        onKeyDown={event => {
          if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
        }}
        onClick={event => {
          if (event.detail > 1) return;
          onChange(event.currentTarget, {
            intent: file ? { kind: "remove", id: file.id } : { kind: "add", file: sampleFile },
            run: target => local({ kind: "sampleDraftAttachment", ...target, action: file ? "remove" : "add" }),
          });
        }}>{label}</button>
      <small id={detail} role="status">
        {status} · <bdi translate="no">{sampleFile.name}</bdi> · {sampleFile.size} B
        {disabled && (zh ? " · 请先保存草稿" : " · Save the draft first")}
      </small>
    </div>;
  };
}
