import { useRef } from "react";
import { t } from "@zicode/studio-sdk";
import type { MailAccount } from "./MailAccountManagement";
import type { useSignatureEdit } from "./mail-signature-edit";
import { signaturesFor } from "./mail-signature-snapshot";
import { useSignatureActionFocus } from "./use-signature-action-focus";

export type { MailSignatures } from "./mail-signature-snapshot";

// Only seed newly created drafts. Once inserted this is ordinary editable message text.
export function initialSignature(account: MailAccount | undefined, kind: "newMessage" | "reply") {
  const signatures = signaturesFor(account);
  if (signatures.pendingCheck) return "";
  const value = signatures[kind];
  return value?.trim() ? "\n\n-- \n" + value : "";
}

function SignaturePreview({ owner, compare = false }: { owner: MailAccount; compare?: boolean }) {
  const label = t(compare ? "Latest saved signatures" : "Signature preview");
  return <section aria-label={label}>
    {compare && <strong>{label}</strong>}
    <div className="mail-signature-fields">
      {(["newMessage", "reply"] as const).map(kind => <div key={kind}>
        <strong>{t(kind === "newMessage" ? "New message signature" : "Reply signature")}</strong>
        <pre translate="no">{(compare ? signaturesFor(owner)[kind] : initialSignature(owner, kind).trimStart()) || t("No signature")}</pre>
      </div>)}
    </div>
  </section>;
}

export function MailSignatureEditor({ owner, state }: {
  state: ReturnType<typeof useSignatureEdit>;
  owner: MailAccount;
}) {
  const { edit, saved, setEdit, changed, review } = state;
  const value = edit ?? saved;
  const compare = review === "compare";
  const paused = saved.pendingCheck !== undefined;
  const { button, remember } = useSignatureActionFocus();
  function submit() {
    remember();
    if (paused) state.retry();
    else state.save();
  }
  const retry = paused && <>
    <p role="alert">{t(edit ? "Could not check the latest signatures. Your edits are still here."
      : "Reload saved signatures before using them in new messages or replies.")}</p>
    <button type="button" className="ui-button" ref={button} onClick={submit}>{t("Reload saved signatures")}</button>
  </>;
  const first = useRef<HTMLTextAreaElement>(null);
  const reply = useRef<HTMLTextAreaElement>(null);
  return <details className="mail-signature-editor">
    <summary>{t("Email signatures")} <span translate="no">· {owner.address}</span>
      {paused && <span role="status"> · {t("Automatic signatures paused")}</span>}
      {changed && <span role="status"> · {t("Unsaved signature changes")}</span>}
    </summary>
    {compare ? <>
      <p role="alert">{t("Signatures changed in another window. Review the saved version and your changes.")}</p>
      <SignaturePreview owner={owner} compare />
      <p>{t("Your edits are below. Fields you did not change use the latest saved text.")}</p>
    </> : !paused && <p>{t("Save for future drafts on this account. Existing text stays unchanged. Leave a signature blank to turn it off.")}</p>}
    {paused && !edit ? retry : edit || !saved.revision ? <>
      <div className="mail-signature-fields">
        <label>{t("New message signature")}
          <textarea className="ui-textarea" rows={3} maxLength={2000} value={value.newMessage} readOnly={compare} ref={first}
            onChange={event => setEdit({ ...value, newMessage: event.target.value })} />
        </label>
        <label>{t("Reply signature")}
          <textarea className="ui-textarea" rows={3} maxLength={2000} value={value.reply} readOnly={compare} ref={reply}
            onChange={event => setEdit({ ...value, reply: event.target.value })} />
        </label>
      </div>
      {compare ? <>
        <button type="button" className="ui-button ui-button--secondary" ref={button} onClick={() => {
          state.resume();
          (value.newMessage !== saved.newMessage ? first : reply).current?.focus();
        }}>{t("Continue editing")}</button>
        <button type="button" className="ui-button" onClick={state.reset}>{t("Use saved signatures")}</button>
      </> : <>
        {review === "unchanged" && <p role="alert">{t("Signatures were not saved. Review your edits and save again.")}</p>}
        {retry || <button type="button" className="ui-button ui-button--secondary" disabled={!changed}
          ref={button} onClick={submit}>{t("Save signatures")}</button>}
        {(edit || saved.revision > 0) && <button type="button" className="ui-button" onClick={state.reset}>{t("Cancel")}</button>}
      </>}
    </> : <>
      {review === "matched" && <p role="status">{t("Your edits match the latest saved signatures.")}</p>}
      <SignaturePreview owner={owner} />
      <button type="button" className="ui-button ui-button--secondary" ref={button} onClick={state.resume}>{t("Edit signatures")}</button>
    </>}
  </details>;
}
