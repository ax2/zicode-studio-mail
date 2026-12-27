import { useCallback, useState } from "react";
import type { Invoke } from "./index";
import type { MailAccount } from "./MailAccountManagement";
import {
  confirmsSignature, different, emptySignatures, signatureSnapshot, type MailSignatures, type SignatureCheck,
} from "./mail-signature-snapshot";

type Current = () => boolean;
type Review = "unchanged" | "compare" | "matched";

export function useSignatureEdit(owner: MailAccount | undefined, invoke: Invoke,
  run: (work: (current: Current) => Promise<void>) => Promise<void>,
  apply: (saved: MailSignatures) => void) {
  const [edit, setEdit] = useState<MailSignatures | null>(null);
  const [submitted, setSubmitted] = useState<MailSignatures | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const saved = owner?.signatures ?? emptySignatures;
  const changed = edit !== null && (different(edit, saved) || (submitted !== null && different(edit, submitted)));

  const reset = useCallback(() => {
    setEdit(null);
    setSubmitted(null);
    setReview(null);
  }, []);

  async function reload(current: Current, check: SignatureCheck) {
    if (!owner || !current()) return;
    let rows: MailAccount[];
    try {
      rows = await invoke<MailAccount[]>({ kind: "accounts" });
    } catch {
      rows = [];
    }
    if (!current()) return;
    const latest = signatureSnapshot(rows, owner, check);
    if (!latest) {
      // Keep the pause on this account even if the user discards the local edit.
      apply({ ...saved, pendingCheck: check });
      setSubmitted(submitted ?? edit);
      setReview(null);
      return;
    }
    apply(latest);
    setSubmitted(null);
    if (!edit) return;
    if (latest.revision === saved.revision && different(edit, latest)) {
      setReview("unchanged");
      return;
    }
    // Only untouched fields follow the other window. Reverting a submitted change is also an edit.
    const keep = (field: "newMessage" | "reply") =>
      edit[field] !== saved[field] || (submitted && edit[field] !== submitted[field]);
    const proposed = {
      revision: latest.revision,
      newMessage: keep("newMessage") ? edit.newMessage : latest.newMessage,
      reply: keep("reply") ? edit.reply : latest.reply,
    };
    const needsReview = different(proposed, latest);
    setEdit(needsReview ? proposed : null);
    setReview(needsReview ? "compare" : "matched");
  }

  function save() {
    if (!owner || !edit || !changed || saved.pendingCheck || review === "compare") return;
    void run(async current => {
      const { revision, newMessage, reply } = edit;
      try {
        const result = await invoke({
          kind: "writeSignatures", account: owner.id, revision, newMessage, reply,
        });
        if (!current()) return;
        if (confirmsSignature(result, owner.id, edit)) {
          apply({ newMessage, reply, revision: revision + 1 });
          reset();
          return;
        }
      } catch (reason) {
        const code = String(reason).replace(/^Error:\s*/, "");
        if (code === "mail_invalid") throw reason;
        if (code === "mail_signature_conflict") return reload(current, "conflict");
      }
      await reload(current, "uncertain");
    });
  }

  return {
    saved, edit, changed, review, save, reset,
    setEdit: (value: MailSignatures) => { setReview(null); setEdit(value); },
    retry: () => {
      const check = saved.pendingCheck;
      if (check) void run(current => reload(current, check));
    },
    resume: () => { setReview(null); setEdit(edit ?? saved); },
  };
}
