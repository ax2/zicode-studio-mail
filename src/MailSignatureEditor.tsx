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

export function useSignatureEdit(owner: MailAccount | undefined) {
  const [edit, setEdit] = useState<MailSignatures | null>(null);
  const saved = owner?.signatures ?? empty;
  const changed = edit !== null && (edit.newMessage !== saved.newMessage || edit.reply !== saved.reply);
  return { edit, setEdit, changed };
}

export function MailSignatureEditor({ owner, state, onSave }: {
  state: ReturnType<typeof useSignatureEdit>;
  owner: MailAccount;
  onSave: (value: MailSignatures) => void;
}) {
  const saved = owner.signatures ?? empty;
  const { edit, setEdit, changed } = state;
  const value = edit ?? saved;
  return <details className="mail-signature-editor">
    <summary>{t("Email signatures")} <span translate="no">· {owner.address}</span>
      {changed && <span role="status"> · {t("Unsaved signature changes")}</span>}
    </summary>
    <p>{t("Save for future drafts on this account. Existing text stays unchanged. Leave a signature blank to turn it off.")}</p>
    {edit || !saved.revision ? <>
    <div className="mail-signature-fields">
      <label>{t("New message signature")}
        <textarea className="ui-textarea" rows={3} maxLength={2000} value={value.newMessage}
          onChange={event => setEdit({ ...value, newMessage: event.target.value })} />
      </label>
      <label>{t("Reply signature")}
        <textarea className="ui-textarea" rows={3} maxLength={2000} value={value.reply}
          onChange={event => setEdit({ ...value, reply: event.target.value })} />
      </label>
    </div>
    <button type="button" className="ui-button ui-button--secondary" disabled={!changed}
      onClick={() => onSave(value)}>{t("Save signatures")}</button>
    {(changed || saved.revision > 0) && <button type="button" className="ui-button" onClick={() => setEdit(null)}>{t("Cancel")}</button>}
    </> : <>
      <section className="mail-signature-fields" aria-label={t("Signature preview")}>
        {(["newMessage", "reply"] as const).map(kind => <div key={kind}>
          <strong>{t(kind === "newMessage" ? "New message signature" : "Reply signature")}</strong>
          <pre translate="no">{initialSignature(owner, kind).trimStart() || t("No signature")}</pre>
        </div>)}
      </section>
      <button type="button" className="ui-button ui-button--secondary" onClick={() => setEdit(saved)}>{t("Edit signatures")}</button>
    </>}
  </details>;
}
