import type { Draft, Invoke } from "../src";
import type { MailAccount } from "../src/MailAccountManagement";
import { accounts, type PendingStar } from "./fixtures";

export function memoryMail(): Invoke {
  const rows: MailAccount[] = structuredClone(accounts);
  const drafts = new Map<string, Draft[]>();
  const stars = new Map<string, PendingStar[]>();
  const preferences = { autoMarkRead: false, autoDownloadMessageBody: true, pageSize: 20, showMessageSnippet: true };
  const panes = { directory: 272, layout: "columns", columns: 39, rows: 44 };
  let minutes = 0;
  return (async (r: Record<string, unknown>) => {
    const account = String(r.account);
    const owner = rows.find(row => row.id === account);
    const list = drafts.get(account) ?? [];
    switch (r.kind) {
      case "accounts": return rows.map(row => ({ ...row, draftCount: drafts.get(row.id)?.length ?? 0 }));
      case "readPreferences": return { ...preferences };
      case "writePreferences": {
        for (const key of Object.keys(preferences)) if (r[key] !== undefined) Object.assign(preferences, { [key]: r[key] });
        return { ...preferences };
      }
      case "readFolderRefresh": return { minutes };
      case "writeFolderRefresh": minutes = Number(r.minutes); return { minutes };
      case "readPanePreferences": return { ...panes };
      case "writePanePreferences": Object.assign(panes, r.patch); return { ...panes };
      case "writeDirectoryPreferences": return { saved: true };
      case "drafts": return structuredClone(list);
    }
    if (!owner) throw Error("mail_account_not_found");
    switch (r.kind) {
      case "stars": {
        const action = r.action as { kind: "list" } | ({ kind: "stage" } & Omit<PendingStar, "revision">);
        const pending = stars.get(account) ?? [];
        if (action.kind === "list") return structuredClone(pending);
        if (action.kind !== "stage") throw Error("mail_invalid");
        const { id, folder, epoch, starred } = action;
        const revision = crypto.randomUUID();
        stars.set(account, [{ id, folder, epoch, starred, revision },
          ...pending.filter(row => row.id !== id || row.folder !== folder || row.epoch !== epoch)]);
        return { revision };
      }
      case "save": {
        const previous = list.find(item => item.id === r.id);
        if (r.id ? !previous || previous.revision !== r.revision : r.revision !== 0) throw Error("mail_conflict");
        const id = previous?.id ?? crypto.randomUUID();
        const revision = Number(r.revision) + 1;
        const draft = { id, revision, body: String(r.body), subject: String(r.subject), recipient: String(r.recipient) };
        drafts.set(account, [draft, ...list.filter(item => item.id !== id)]);
        return { id, revision };
      }
      case "delete":
        if (!list.some(item => item.id === r.id && item.revision === r.revision)) throw Error("mail_conflict");
        drafts.set(account, list.filter(item => item.id !== r.id));
        return null;
      case "writeSignatures":
        if ((owner.signatures?.revision ?? 0) !== r.revision) throw Error("mail_signature_conflict");
        owner.signatures = { revision: Number(r.revision) + 1, newMessage: String(r.newMessage), reply: String(r.reply) };
        return { revision: owner.signatures.revision };
      default: throw Error("Use the local Rust host for account changes.");
    }
  }) as Invoke;
}
