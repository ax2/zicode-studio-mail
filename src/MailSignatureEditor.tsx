import { useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { MailAccount } from "./MailAccountManagement";

export type MailSignatures = { revision: number; newMessage: string; reply: string };
const empty: MailSignatures = { revision: 0, newMessage: "", reply: "" };

// Only seed newly created drafts. Once inserted this is ordinary editable message text.
export function initialSignature(account: MailAccount | undefined, kind: "newMessage" | "reply") {
  const value = account?.signatures?.[kind];
  return value?.trim() ? "\n\n-- \n" + value : "";
}

export function MailSignatureEditor({ owner, onSave }: {
  owner: MailAccount;
  onSave: (value: MailSignatures) => void;
}) {
  const saved = owner.signatures ?? empty;
  const [editingRevision, setEditingRevision] = useState<number | null>(saved.revision ? null : 0);
  const editing = editingRevision === saved.revision;
  const [newMessage, setNewMessage] = useState(saved.newMessage);
  const [reply, setReply] = useState(saved.reply);
  const changed = newMessage !== saved.newMessage || reply !== saved.reply;
  return <details className="mail-signature-editor">
    <summary>{t("Email signatures")} <span translate="no">· {owner.address}</span></summary>
    <p>{t("Save for future drafts on this account. Existing text stays unchanged. Leave a signature blank to turn it off.")}</p>
    {editing ? <>
    <div className="mail-signature-fields">
      <label>{t("New message signature")}
        <textarea className="ui-textarea" rows={3} maxLength={2000} value={newMessage}
          onChange={event => setNewMessage(event.target.value)} />
      </label>
      <label>{t("Reply signature")}
        <textarea className="ui-textarea" rows={3} maxLength={2000} value={reply}
          onChange={event => setReply(event.target.value)} />
      </label>
    </div>
    <button type="button" className="ui-button ui-button--secondary" disabled={!changed}
      onClick={() => onSave({ newMessage, reply, revision: saved.revision })}>{t("Save signatures")}</button>
    {(changed || saved.revision > 0) && <button type="button" className="ui-button" onClick={() => {
      setNewMessage(saved.newMessage);
      setReply(saved.reply);
      setEditingRevision(saved.revision ? null : 0);
    }}>{t("Cancel")}</button>}
    </> : <>
      <section className="mail-signature-fields" aria-label={t("Signature preview")}>
        {(["newMessage", "reply"] as const).map(kind => <div key={kind}>
          <strong>{t(kind === "newMessage" ? "New message signature" : "Reply signature")}</strong>
          <pre translate="no">{initialSignature(owner, kind).trimStart() || t("No signature")}</pre>
        </div>)}
      </section>
      <button type="button" className="ui-button ui-button--secondary" onClick={() => {
        setNewMessage(saved.newMessage);
        setReply(saved.reply);
        setEditingRevision(saved.revision);
      }}>{t("Edit signatures")}</button>
    </>}
  </details>;
}
