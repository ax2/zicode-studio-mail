import type { Invoke } from "./index";
import type { MailAccount } from "./MailAccountManagement";

// Window-local only. A failed write must never restore a previous grant.
export type ImageBlock = "saving" | "unconfirmed";

function sameMailbox(row: MailAccount, target: MailAccount) {
  return row?.id === target.id && row.provider === target.provider && row.address === target.address;
}

export function preserveImageBlock(row: MailAccount, previous: MailAccount[]) {
  if (row.remoteImages === false || !previous.some(item => item.imageBlock && sameMailbox(item, row))) return row;
  return { ...row, remoteImages: false, imageBlock: "unconfirmed" as const };
}

async function confirmedBlock(invoke: Invoke, target: MailAccount) {
  try {
    const rows = await invoke<MailAccount[]>({ kind: "accounts" });
    if (!Array.isArray(rows)) return false;
    const matches = rows.filter(row => row?.id === target.id);
    return matches.length === 1 && sameMailbox(matches[0], target) && matches[0].remoteImages === false;
  } catch {
    return false;
  }
}

export async function saveImagePreference(invoke: Invoke, target: MailAccount, enabled: boolean,
  current: () => boolean, apply: (enabled: boolean, block?: ImageBlock) => void) {
  if (!enabled) apply(false, "saving");
  try {
    const receipt = await invoke<{ account?: string; remoteImages: boolean }>({
      kind: "setRemoteImages", account: target.id, enabled,
    });
    if (!current()) return false;
    if (receipt?.remoteImages === enabled && (receipt.account === undefined || receipt.account === target.id)) {
      apply(enabled);
      return true;
    }
  } catch {
    // Only an explicit, confirmed grant may start automatic loading.
  }
  if (!current()) return false;
  if (enabled) throw Error("mail_storage");
  const confirmed = await confirmedBlock(invoke, target);
  if (!current()) return false;
  apply(false, confirmed ? undefined : "unconfirmed");
  return confirmed;
}
