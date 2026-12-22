import type { Invoke } from "../src";

export const accounts = [
  { id: "demo-a", address: "editor@example.test", provider: "alibaba" },
  { id: "demo-g", address: "writer@example.test", provider: "gmail" },
];

const samples = [
  ["Lin", "Editorial calendar", "The next newsletter goes out on Thursday. Please review the outline and add your comments."],
  ["Jun", "设计评审安排", "本周五下午三点讨论邮件阅读体验。请先在本地保存一封草稿，确认内容和签名。"],
  ["Sam", "Offline workspace", "These sample messages are stored locally. Nothing you write here will be sent."],
];

function messages(account: string) {
  const owner = accounts.find(row => row.id === account);
  if (!owner) return [];
  return samples.map(([name, title, text], index) => ({
    account, provider: owner.provider, address: owner.address, id: String(index + 1), uid: index + 1,
    sender: name + "@example.test", from: name + "@example.test", senderName: name,
    to: owner.address, subject: title, text, snippet: text, plainText: text,
    date: "2026-12-" + (21 - index), unread: index === 0, folder: "INBOX", epoch: 1,
  }));
}

// Only fixed, local samples are readable. No provider credentials or network transport.
export function provider(gmail: boolean): Invoke {
  return (async (r: Record<string, unknown>) => {
    const rows = messages(String(r.accountId));
    switch (r.kind) {
      case "status": return { connected: false, read: false, send: false, modify: false };
      case "credentialStatus": return { enabled: false, configured: false };
      case "cachedFolders": case "cachedLabels": return [{ id: "INBOX", name: "Inbox" }];
      case "cachedPage": return gmail ? { items: rows, nextCursor: null } : { uidValidity: 1, messages: rows, next: null };
      case "cachedBody": {
        const message = rows.find(row => row.id === String(r.id ?? r.uid));
        return message ? { ...message, summary: message, attachments: [] } : null;
      }
      default: throw Error("Offline demo");
    }
  }) as Invoke;
}

export function withSamples(local: Invoke): Invoke {
  return (async (r: Record<string, unknown>) => {
    if (r.kind === "search") {
      const term = String(r.query ?? "").trim().toLowerCase();
      const items = accounts.filter(row => !r.account || row.id === r.account)
        .flatMap(row => messages(row.id))
        .filter(row => [row.sender, row.subject, row.text].join(" ").toLowerCase().includes(term));
      return { items, more: false };
    }
    if (r.kind === "stars" && (r.action as {kind:string})?.kind === "list") return [];
    if (r.kind === "searchViews" && (r.action as {kind:string})?.kind === "list") return { views: [], selected: null };
    return local(r);
  }) as Invoke;
}
