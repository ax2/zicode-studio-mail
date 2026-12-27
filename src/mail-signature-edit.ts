import { useCallback, useState } from "react";
import type { Invoke } from "./index";
import type { MailAccount } from "./MailAccountManagement";
import type { MailSignatures } from "./MailSignatureEditor";

const empty: MailSignatures = { revision: 0, newMessage: "", reply: "" };
type Current = () => boolean;
type Review = "unavailable" | "compare" | "matched";

function different(a: MailSignatures, b: MailSignatures) {
  return a.newMessage !== b.newMessage || a.reply !== b.reply;
}

function latestFor(rows: MailAccount[], owner: MailAccount, revision: number) {
  if (!Array.isArray(rows)) return;
  const row = rows.find(item => item?.id === owner.id);
  if (!row || row.address !== owner.address || row.provider !== owner.provider) return;
  const saved = row.signatures;
  if (!saved || !Number.isSafeInteger(saved.revision) || saved.revision <= revision ||
    typeof saved.newMessage !== "string" || typeof saved.reply !== "string") return;
  return { revision: saved.revision, newMessage: saved.newMessage, reply: saved.reply };
}

export function useSignatureEdit(owner: MailAccount | undefined, invoke: Invoke,
  run: (work: (current: Current) => Promise<void>) => Promise<void>,
  apply: (saved: MailSignatures) => void) {
  const [edit, setEdit] = useState<MailSignatures | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const saved = owner?.signatures ?? empty;
  const changed = edit !== null && different(edit, saved);

  const reset = useCallback(() => {
    setEdit(null);
    setReview(null);
  }, []);

  async function reload(current: Current) {
    if (!owner || !edit || !current()) return;
    const rows = await invoke<MailAccount[]>({ kind: "accounts" }).catch(() => []);
    if (!current()) return;
    const latest = latestFor(rows, owner, edit.revision);
    if (!latest) {
      setReview("unavailable");
      return;
    }
    // A signature left untouched by this editor follows the other window's version.
    const proposed = {
      revision: latest.revision,
      newMessage: edit.newMessage === saved.newMessage ? latest.newMessage : edit.newMessage,
      reply: edit.reply === saved.reply ? latest.reply : edit.reply,
    };
    apply(latest);
    const needsReview = different(proposed, latest);
    setEdit(needsReview ? proposed : null);
    setReview(needsReview ? "compare" : "matched");
  }

  function save() {
    if (!owner || !edit || !changed || review) return;
    void run(async current => {
      try {
        const { revision, newMessage, reply } = edit;
        const result = await invoke<{ revision: number }>({
          kind: "writeSignatures", account: owner.id, revision, newMessage, reply,
        });
        if (!current()) return;
        if (!Number.isSafeInteger(result?.revision) || result.revision !== edit.revision + 1) throw Error("mail_storage");
        apply({ newMessage, reply, revision: result.revision });
        reset();
      } catch (reason) {
        if (String(reason).replace(/^Error:\s*/, "") !== "mail_signature_conflict") throw reason;
        await reload(current);
      }
    });
  }

  return {
    saved, edit, changed, review, save, reset, setEdit,
    retry: () => { void run(reload); },
    resume: () => { setReview(null); setEdit(edit ?? saved); },
  };
}
