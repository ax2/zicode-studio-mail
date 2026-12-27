import type { Invoke } from "./index";
import type { MailAccount } from "./MailAccountManagement";
import { preserveImageBlock, saveImagePreference } from "./mail-image-preference";
import type { Dispatch, SetStateAction } from "react";
import { t } from "@zicode/studio-sdk";
import { defaultDirectory, type MailDirectoryChange, type MailSource } from "./mail-directory-state";

export type AccountAction =
  | { kind: "updateAccount"; displayName: string }
  | { kind: "setDefaultAccount" }
  | { kind: "setRemoteImages"; enabled: boolean }
  | { kind: "disconnect"; clearCache: boolean }
  | { kind: "removeAccount"; confirmDrafts: boolean };

export function preferredAccount(accounts: MailAccount[]): string {
  return accounts.find(account => account.isDefault)?.id ?? accounts[0]?.id ?? "";
}

export function disconnectAccount(invoke: Invoke, account: MailAccount, clearCache: boolean) {
  return invoke<{ revoked?: boolean; directoryGeneration?: number | null }>({
    kind: account.provider === "gmail" ? "disconnect" : "forgetPassword",
    accountId: account.id,
    clearCache,
  });
}

export async function removeManagedAccount({
  invoke, provider, target, confirmDrafts, isCurrent, onDraftCount, onDisconnect,
}: {
  invoke: Invoke;
  provider?: Invoke;
  target: MailAccount;
  confirmDrafts: boolean;
  isCurrent: () => boolean;
  onDraftCount: (count: number) => void;
  onDisconnect: () => void;
}) {
  async function refreshDraftCount() {
    const rows = await invoke<MailAccount[]>({ kind: "accounts" });
    const row = rows.find(row => row.id === target.id);
    if (!row) throw Error("mail_account_not_found");
    const count = row.draftCount ?? 0;
    if (isCurrent()) onDraftCount(count);
    return count;
  }
  // Check the draft count before touching credentials. The transaction
  // checks again in case another window saves a draft in the meantime.
  if (!confirmDrafts && await refreshDraftCount()) throw Error("mail_account_has_drafts");
  if (!isCurrent()) return false;
  let revocationUnconfirmed = false;
  try {
    if (provider) {
      try {
        const receipt = await disconnectAccount(provider, target, false);
        if (!isCurrent()) return false;
        if (target.provider === "gmail") {
          revocationUnconfirmed = receipt.revoked === false;
          await provider({ kind: "clearClient", accountId: target.id }).catch(error => {
            if (String(error).replace(/^Error:\s*/, "") !== "gmail_credentials_disabled") throw error;
          });
        }
      } catch {
        // Keep the account ID available to retry cleanup of its saved credentials.
        throw Error("mail_account_credentials_not_cleared");
      }
    }
    if (!isCurrent()) return false;
    await invoke({ kind: "removeAccount", account: target.id, confirmDrafts });
  } catch (reason) {
    if (isCurrent() && String(reason).includes("mail_account_has_drafts")) {
      await refreshDraftCount().catch(() => {});
    }
    throw reason;
  } finally {
    if (provider && isCurrent()) onDisconnect();
  }
  return revocationUnconfirmed;
}

export function mailAccountActions({ source, accounts, setAccounts, account, gmail, alibaba, run, discard,
  load, changeDirectory, invalidateConnection, setFeedback, setError, localMailError }: {
  source: () => MailSource | null;
  accounts: MailAccount[];
  setAccounts: Dispatch<SetStateAction<MailAccount[]>>;
  account: string;
  gmail?: Invoke;
  alibaba?: Invoke;
  run: (work: (isCurrent: () => boolean) => Promise<void>, onError?: (error: unknown) => void) => Promise<void>;
  discard: () => Promise<boolean>;
  load: (id: string, isCurrent: () => boolean) => Promise<void>;
  changeDirectory: (change: MailDirectoryChange, clearedGeneration: number | null, id: string) => void;
  invalidateConnection: (target: MailAccount) => void;
  setFeedback: (feedback: { id: string; message: string; error: boolean } | null) => void;
  setError: (message: string) => void;
  localMailError: (error: unknown) => string;
}) {
  async function manageAccount(target: MailAccount, action: AccountAction): Promise<boolean> {
    let completed = false;
    const id = target.id;
    const invoke = source()?.invoke;
    if (!invoke) return false;
    const provider = target.provider === "gmail" ? gmail : target.provider === "alibaba" ? alibaba : undefined;
    const cacheCleared = () => window.dispatchEvent(new CustomEvent("studio-mail-cache-cleared", { detail: id }));
    await run(async isCurrent => {
      setFeedback(null);
      if (action.kind === "disconnect") {
        if (!provider) return;
        const receipt = await disconnectAccount(provider, target, action.clearCache).catch(async reason => {
          if (!isCurrent()) throw reason;
          invalidateConnection(target);
          if (action.clearCache) {
            // The provider may have cleared the cache before a vault error.
            const rows = await invoke<MailAccount[]>({ kind: "accounts" }).catch(() => []);
            const saved = rows.find(row => row.id === id)?.directory;
            if (isCurrent() && saved && saved.generation !== (target.directory ?? defaultDirectory).generation) {
              changeDirectory({}, saved.generation, id);
              cacheCleared();
            }
          }
          throw reason;
        });
        if (!isCurrent()) return;
        invalidateConnection(target);
        if (action.clearCache) {
          changeDirectory({}, receipt.directoryGeneration ?? null, id);
          cacheCleared();
        }
        const message = target.provider === "gmail" && receipt.revoked === false
          ? t("Disconnected on this device. Review Google account permissions to confirm revocation.")
          : t("Account disconnected on this device.");
        setFeedback({ id, message, error: false });
      } else if (action.kind === "removeAccount") {
        if ((id === account && !await discard()) || !isCurrent()) return;
        const revocationUnconfirmed = await removeManagedAccount({
          invoke, provider, target, confirmDrafts: action.confirmDrafts, isCurrent,
          onDraftCount: draftCount => setAccounts(old => old.map(row => row.id === id ? { ...row, draftCount } : row)),
          onDisconnect: () => invalidateConnection(target),
        });
        if (!isCurrent()) return;
        source()?.directories.delete(id);
        const remaining = accounts.filter(row => row.id !== id);
        setAccounts(rows => rows.filter(row => row.id !== id));
        cacheCleared();
        if (id === account) await load(preferredAccount(remaining), isCurrent);
        if (isCurrent() && revocationUnconfirmed) setError(t("Disconnected on this device. Review Google account permissions to confirm revocation."));
      } else if (action.kind === "setRemoteImages") {
        completed = await saveImagePreference(invoke, target, action.enabled, isCurrent, (remoteImages, imageBlock) => {
          setAccounts(rows => rows.map(row => row.id === id ? { ...row, remoteImages, imageBlock } : row));
        });
        return;
      } else if (action.kind === "updateAccount") {
        const { displayName } = await invoke<{ displayName: string }>({ ...action, account: id });
        if (!isCurrent()) return;
        setAccounts(rows => rows.map(row => row.id === id ? { ...row, displayName } : row));
      } else {
        await invoke({ ...action, account: id });
        if (!isCurrent()) return;
        setAccounts(rows => rows.map(row => ({ ...row, isDefault: row.id === id })));
      }
      completed = isCurrent();
    }, reason => {
      const message = action.kind === "disconnect" ? t("Could not disconnect this account.") : localMailError(reason);
      setFeedback({ id, message, error: true });
    });
    return completed;
  }

  async function addManagedAccount(provider: "gmail" | "alibaba", address: string): Promise<boolean> {
    let added = false;
    const invoke = source()?.invoke;
    if (!invoke) return false;
    await run(async isCurrent => {
      const { id } = await invoke<{ id: string }>({ kind: "add", provider, address });
      if (!isCurrent()) return;
      if (!id) throw Error("mail_storage");
      added = true;
      try {
        const rows = await invoke<MailAccount[]>({ kind: "accounts" });
        const binding = source();
        if (isCurrent() && binding) {
          const refreshed = rows.map(row => {
            const directory = binding.directories.get(row.id) ?? row.directory;
            if (directory) binding.directories.set(row.id, directory);
            return { ...preserveImageBlock(row, accounts), directory };
          });
          setAccounts(refreshed);
        }
      } catch {
        if (!isCurrent()) return;
        const normalized = address.trim().replace(/[A-Z]/g, letter => letter.toLowerCase());
        setAccounts(rows => rows.some(row => row.id === id)
          ? rows : [...rows, { id, provider, address: normalized }]);
        setError(t("The account was added. Reopen Mail to refresh the local account list."));
      }
    });
    return added;
  }

  return { manageAccount, addManagedAccount };
}
