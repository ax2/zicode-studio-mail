import type { Invoke } from "../src";
import type { MessageRef } from "../src/MailAttachments";

type Flag = { account: string; folder: string; epoch: number; id: string; unread: boolean };
type Change = { kind: "set"; folder: string; epoch: number; ids: string[]; unread: boolean };
type Sample = Flag & { provider: string };

function isSample(account: string, folder: string, epoch: number, id: string) {
  if (account === "demo-a" && epoch === 1 && folder === "Archive") return id === "1";
  if (!["1", "2", "3"].includes(id)) return false;
  return account === "demo-g" && folder === "" && epoch === 0 ||
    account === "demo-a" && folder === "INBOX" && epoch === 1;
}

function checked(account: string, change: Change): Flag[] {
  const { folder, epoch, ids, unread } = change;
  if (change.kind !== "set" || typeof unread !== "boolean" || !Array.isArray(ids) || !ids.length ||
    new Set(ids).size !== ids.length || !ids.every(id => isSample(account, folder, epoch, id))) {
    throw Error("mail_invalid");
  }
  return ids.map(id => ({ account, folder, epoch, id, unread }));
}

function same(a: Flag, b: Flag) {
  return a.account === b.account && a.folder === b.folder && a.epoch === b.epoch && a.id === b.id;
}

export function memoryReadFlags() {
  let flags: Flag[] = [];
  return (account: string, action: { kind: "list" } | Change) => {
    if (!action) throw Error("mail_invalid");
    if (action.kind === "list") return structuredClone(flags.filter(row => row.account === account));
    const saved = checked(account, action);
    flags = [...saved, ...flags.filter(row => !saved.some(flag => same(flag, row)))];
    return structuredClone(saved);
  };
}

function sampleChange(messages: MessageRef[], unread: boolean) {
  const first = messages[0];
  if (!first) throw Error("mail_invalid");
  const account = first.accountId;
  const folder = "id" in first ? "" : first.folder ?? "INBOX";
  const epoch = "id" in first ? 0 : first.uidValidity;
  const ids = messages.map(message => {
    if (message.accountId !== account) throw Error("mail_invalid");
    if ("id" in first && "id" in message && account === "demo-g") return message.id;
    if ("uid" in first && "uid" in message && account === "demo-a" && (message.folder ?? "INBOX") === folder &&
      message.uidValidity === epoch && Number.isSafeInteger(message.uid)) return String(message.uid);
    throw Error("mail_invalid");
  });
  const action = { kind: "set", folder, epoch, ids, unread } as const;
  return { account, action, expected: checked(account, action) };
}

function confirms(expected: Flag[], saved: Flag[]) {
  return expected.every(row => saved.some(flag => flag && same(flag, row) && flag.unread === row.unread));
}

export async function setSampleRead(local: Invoke, messages: MessageRef[], unread: boolean) {
  const { account, action, expected } = sampleChange(messages, unread);
  const saved = await local<Flag[]>({ kind: "sampleRead", account, action });
  if (!Array.isArray(saved) || saved.length !== expected.length || !confirms(expected, saved)) {
    throw Error("mail_storage");
  }
}

async function readFlags(local: Invoke, account: string) {
  const flags = await local<Flag[]>({ kind: "sampleRead", account, action: { kind: "list" } });
  if (!Array.isArray(flags) || !flags.every((row, i) => row?.account === account &&
    typeof row.unread === "boolean" && isSample(account, row.folder, row.epoch, row.id) &&
    !flags.slice(0, i).some(previous => same(previous, row)))) throw Error("mail_storage");
  return flags;
}

export async function checkSampleRead(local: Invoke, messages: MessageRef[], unread: boolean) {
  // Only stored flags can confirm the state. The fixture defaults are not evidence.
  const { account, expected } = sampleChange(messages, unread);
  return confirms(expected, await readFlags(local, account));
}

export async function applySampleRead<T extends Sample>(local: Invoke, items: T[]) {
  const accounts = [...new Set(items.map(item => item.account))];
  const flags = (await Promise.all(accounts.map(account => readFlags(local, account)))).flat();
  return items.map(item => {
    const key = item.provider === "gmail" ? { ...item, folder: "", epoch: 0 } : item;
    const flag = flags.find(row => same(row, key));
    return flag ? { ...item, unread: flag.unread } : item;
  });
}
