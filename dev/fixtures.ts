import type { Invoke } from "../src";
import type { SearchFilters } from "../src/MailSearchViews";
import { previewSampleText, sampleAttachments } from "./sample-attachments";
import { sampleFolders } from "./sample-folders";
import { applySampleRead } from "./sample-read";

export const accounts = [
  { id: "demo-a", address: "editor@example.test", provider: "alibaba" },
  { id: "demo-g", address: "writer@example.test", provider: "gmail" },
];

const samples = [
  ["Lin", "Editorial calendar", "The next newsletter goes out on Thursday. Please review the outline and add your comments."],
  ["Jun", "设计评审安排", "本周五下午三点讨论邮件阅读体验。请先在本地保存一封草稿，确认内容和签名。"],
  ["Sam", "Offline workspace", "These sample messages are stored locally. Nothing you write here will be sent."],
];

export type PendingStar = { id: string; folder: string; epoch: number; starred: boolean; revision: string };

function messages(account: string) {
  const owner = accounts.find(row => row.id === account);
  if (!owner) return [];
  const inbox = samples.map(([name, title, text], index) => ({
    account, provider: owner.provider, address: owner.address, id: String(index + 1), uid: index + 1,
    sender: name + "@example.test", replyTo: name + "@example.test", from: name + "@example.test", senderName: name,
    to: owner.address, subject: title, text, snippet: text, plainText: text,
    date: "2026-12-" + (21 - index), unread: index === 0, folder: "INBOX", epoch: 1,
  }));
  // Reuse UID 1 in another IMAP folder so a lookup by UID alone is observable.
  if (owner.provider === "alibaba") {
    const text = "This archived note shares a UID with a different inbox message.";
    inbox.push({ ...inbox[0], folder: "Archive", subject: "Archived note", unread: false,
      text, snippet: text, plainText: text });
  }
  return inbox.map(row => {
    const attachments = sampleAttachments(row.provider === "gmail" ? { accountId: account, id: row.id }
      : { accountId: account, folder: row.folder, uidValidity: row.epoch, uid: row.uid });
    return { ...row, attachments, hasAttachments: attachments.length > 0, hasAttachment: attachments.length > 0 };
  });
}

async function sampleDraft(local: Invoke, message: ReturnType<typeof messages>[number], forward: boolean, parts?: unknown) {
  const { account, provider, address, subject, sender, date, replyTo, text } = message;
  const active = await local<typeof accounts>({ kind: "accounts" });
  if (!active.some(row => row.id === account && row.provider === provider && row.address === address)) {
    throw Error("mail_account_not_found");
  }

  const prefix = forward ? "Fwd: " : "Re: ";
  const draft = {
    recipient: forward ? "" : replyTo,
    subject: subject.toLowerCase().startsWith(prefix.trim().toLowerCase()) ? subject : prefix + subject,
    body: forward ? ["", "", "---------- Forwarded message ----------", "From: " + sender, "Date: " + date,
      "Subject: " + subject, "", ...text.split(/\r\n?|\n/).map(line => "> " + line), ""].join("\n") : "",
  };
  if (parts !== undefined) {
    const source = provider === "gmail" ? { accountId: account, id: message.id }
      : { accountId: account, folder: message.folder, uidValidity: message.epoch, uid: message.uid };
    if (!Array.isArray(parts) || !parts.length || parts.length !== message.attachments.length) throw Error("mail_inbox_changed");
    const files = message.attachments.map((item, i) => {
      const text = previewSampleText(source, item);
      if (text === undefined || item.id !== parts[i]?.id || item.selection !== parts[i]?.selection) throw Error("mail_inbox_changed");
      return { name: item.name, text };
    });
    const receipt = await local({ kind: "sampleForward", account, subject: draft.subject, body: draft.body, files });
    return { ...draft, ...receipt as object };
  }
  const receipt = await local<{ id: string; revision: number }>({ kind: "save", account, revision: 0, ...draft });
  if (typeof receipt?.id !== "string" || !receipt.id.trim() || receipt.revision !== 1) throw Error("mail_storage");
  return { id: receipt.id, revision: receipt.revision, ...draft };
}

// Only fixed, local samples are readable. No provider credentials or network transport.
export function provider(gmail: boolean, local?: Invoke): Invoke {
  const directories = sampleFolders(gmail);
  return (async (r: Record<string, unknown>) => {
    const folder = (gmail ? r.label : r.folder) ?? "INBOX";
    const rows = messages(String(r.accountId)).filter(row =>
      row.provider === (gmail ? "gmail" : "alibaba") && row.folder === folder);
    const selected = () => rows.find(row => row.account === r.accountId && (gmail
      ? row.id === r.id : row.epoch === r.uidValidity && row.uid === r.uid));
    switch (r.kind) {
      case "status": return { connected: false, read: false, send: false, modify: false };
      case "credentialStatus": return { enabled: false, configured: false };
      case "folders":
      case "labels":
      case "cachedFolders":
      case "cachedLabels":
      case "changeFolderV1":
        if (!accounts.some(owner => owner.id === r.accountId && owner.provider === (gmail ? "gmail" : "alibaba"))) {
          throw Error("mail_account_not_found");
        }
        return directories(String(r.accountId), r);
      case "cachedPage": {
        // The selected folder can outlive the sample directory when SQLite is reopened.
        if (!rows.length) {
          const current = directories(String(r.accountId), r);
          if (!Array.isArray(current) || !current.some(row => row.id === folder)) return null;
        }
        const items = local ? await applySampleRead(local, rows) : rows;
        return gmail ? { items, nextCursor: null } : { uidValidity: 1, messages: items, next: null };
      }
      case "replyDraft":
      case "forwardDraft":
      case "forwardWithAttachmentsV1": {
        if (!local) throw Error("Offline demo");
        const source = selected();
        if (!source) throw Error("mail_cache_empty");
        return sampleDraft(local, source, r.kind !== "replyDraft", r.kind === "forwardWithAttachmentsV1" ? r.parts ?? null : undefined);
      }
      case "cachedBody": {
        const row = selected();
        if (!row) return null;
        const [message] = local ? await applySampleRead(local, [row]) : [row];
        return { ...message, summary: message, attachments: message.attachments.map(file => ({ ...file, forwardVersion: 1 })) };
      }
      default: throw Error("Offline demo");
    }
  }) as Invoke;
}

export function withSamples(local: Invoke): Invoke {
  return (async (r: Record<string, unknown>) => {
    if (r.kind === "search" || r.kind === "filteredSearch") {
      const filters = r.kind === "filteredSearch" ? r.filters as SearchFilters : undefined;
      if (r.kind === "filteredSearch" && (!r.account || !filters)) throw Error("mail_invalid");
      const folder = filters?.folder ?? r.label;
      const sender = filters?.sender.trim().toLowerCase();
      const term = String(r.query ?? "").trim().toLowerCase();
      const active = await local<{ id: string }[]>({ kind: "accounts" });
      if (r.account && !active.some(row => row.id === r.account)) throw Error("mail_account_not_found");
      const items = active.filter(row => !r.account || row.id === r.account)
        .flatMap(row => messages(row.id))
        .filter(row => !folder || row.folder === folder)
        .filter(row => !sender || row.sender.toLowerCase().includes(sender))
        .filter(row => !filters?.start || row.date >= filters.start)
        .filter(row => !filters?.end || row.date <= filters.end)
        .filter(row => [row.sender, row.subject, row.text].join(" ").toLowerCase().includes(term));
      return { items: await applySampleRead(local, items), more: false };
    }
    if (r.kind === "starredSearch") {
      const account = String(r.account);
      const pending = await local<PendingStar[]>({ kind: "stars", account, action: { kind: "list" } });
      const items = messages(account).flatMap(row => {
        const gmail = row.provider === "gmail";
        const star = pending.find(item => item.id === row.id && item.folder === (gmail ? "" : row.folder)
          && item.epoch === (gmail ? 0 : row.epoch));
        return star && (r.pending || star.starred) ? [{ ...row, starred: star.starred }] : [];
      });
      return { items: await applySampleRead(local, items.slice(Number(r.offset))), more: false };
    }
    return local(r);
  }) as Invoke;
}
