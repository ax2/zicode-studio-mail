import { useEffect, useId, useRef, useState } from "react";
import { t } from "@zicode/studio-sdk";
import { isImeComposing } from "@zicode/studio-sdk";
import type { MailAccount } from "./MailAccountManagement";
import type { AccountAction } from "./mail-account-lifecycle";

export function MailAccountActions({ account, provider, busy, canDisconnect, onAction, onRemoved }: {
  account: MailAccount;
  provider: string;
  busy: boolean;
  canDisconnect: boolean;
  onAction: (account: MailAccount, action: AccountAction) => Promise<boolean>;
  onRemoved: () => void;
}) {
  const [name, setName] = useState<string | null>(null);
  const nameForm = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const preferences = useRef<HTMLElement>(null);
  const danger = useRef<HTMLDetailsElement>(null);
  const mounted = useRef(true);
  const confirming = useRef(false);
  const editing = name !== null;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (editing) nameInput.current?.focus();
  }, [editing]);

  const draftCount = account.draftCount ?? 0;
  const identity = `${account.address} (${provider})`;

  function restoreFocus(trigger: HTMLElement, fallback?: HTMLElement | null, useFallback = false) {
    const { activeElement, body } = trigger.ownerDocument;
    if (activeElement !== trigger && activeElement !== body) return;
    if (!useFallback && trigger.isConnected && !trigger.matches(":disabled")) trigger.focus();
    else fallback?.focus();
  }

  async function confirmAction(trigger: HTMLButtonElement, message: string, action: AccountAction) {
    if (confirming.current) return false;
    confirming.current = true;
    try {
      if (!await window.confirm(message) || !mounted.current) return false;
      return await onAction(account, action);
    } finally {
      confirming.current = false;
      if (mounted.current) restoreFocus(trigger, danger.current?.querySelector("summary"));
    }
  }

  async function disconnectAccount(trigger: HTMLButtonElement, clearCache: boolean) {
    const message = clearCache
      ? t("Disconnect {account} and clear its local mail cache? Unsent drafts and server mail will be kept.")
      : t("Disconnect {account} on this device? Cached mail, unsent drafts and server mail will be kept.");
    const done = await confirmAction(trigger, message.replace("{account}", () => identity), { kind: "disconnect", clearCache });
    const disclosure = danger.current;
    if (done && disclosure) {
      const focused = trigger.ownerDocument.activeElement;
      disclosure.open = false;
      if (focused === trigger || focused === trigger.ownerDocument.body) disclosure.querySelector("summary")?.focus();
    }
  }

  async function removeAccount(trigger: HTMLButtonElement) {
    const message = t("Remove {account} from Mail? Its local settings, cached mail and draft copies will be deleted. Other accounts and server mail are unaffected.")
      .replace("{account}", () => identity);
    const warning = draftCount > 0
      ? `\n\n${t("This also permanently deletes {count} unsent local draft(s) and their attachments.").replace("{count}", String(draftCount))}`
      : "";
    if (await confirmAction(trigger, message + warning, { kind: "removeAccount", confirmDrafts: draftCount > 0 })) onRemoved();
  }

  function closeName() {
    setName(null);
    if (editButton.current?.disabled) preferences.current?.focus();
    else editButton.current?.focus();
  }

  return <div className="mail-account-options">
    <details>
      <summary ref={preferences}>{t("Account preferences")}</summary>
      <div className="mail-account-actions">
        <button ref={editButton} className="ui-button ui-button--secondary ui-button--sm" type="button" disabled={busy}
          aria-expanded={editing} aria-controls={editing ? nameForm : undefined}
          onClick={() => editing ? closeName() : setName(account.displayName ?? "")}>
          {t("Edit display name")}
        </button>
        <button className="ui-button ui-button--secondary ui-button--sm" type="button" disabled={busy || account.isDefault}
          onClick={event => {
            const trigger = event.currentTarget;
            void onAction(account, { kind: "setDefaultAccount" }).then(done => {
              if (mounted.current) restoreFocus(trigger, preferences.current, done);
            });
          }}>
          {t("Set as default")}
        </button>
      </div>
      {(account.provider === "gmail" || account.provider === "alibaba") && <label title={t("External images can tell the sender that a message was opened.")}>
        <input type="checkbox" checked={account.remoteImages === true} disabled={busy}
          onChange={event => { void onAction(account, { kind: "setRemoteImages", enabled: event.target.checked }); }} />
        {t("Automatically show external images")}
      </label>}
      {name !== null && <form id={nameForm} onSubmit={event => {
        event.preventDefault();
        void onAction(account, { kind: "updateAccount", displayName: name }).then(done => {
          if (done && mounted.current) closeName();
        });
      }} onKeyDown={event => {
        if (event.key === "Escape" && !busy && !isImeComposing(event.nativeEvent)) {
          event.preventDefault();
          event.stopPropagation();
          closeName();
        }
      }}>
        <label>
          {t("Account display name")}
          <input ref={nameInput} className="ui-input" value={name} disabled={busy} onChange={event => setName(event.target.value)} />
        </label>
        <button className="ui-button ui-button--primary" type="submit" disabled={busy || Array.from(name).length > 120 || /\p{Cc}/u.test(name)}>
          {t("Save display name")}
        </button>
        <button className="ui-button ui-button--secondary" type="button" disabled={busy} onClick={closeName}>
          {t("Cancel")}
        </button>
      </form>}
    </details>
    <details ref={danger}>
      <summary>{t("Disconnect or remove account")}</summary>
      <div className="mail-account-actions">
        {canDisconnect && <>
          <button className="ui-button ui-button--secondary ui-button--sm" type="button" disabled={busy}
            onClick={event => void disconnectAccount(event.currentTarget, false)}>
            {t("Disconnect and keep cache")}
          </button>
          <button className="ui-button ui-button--danger ui-button--sm" type="button" disabled={busy}
            onClick={event => void disconnectAccount(event.currentTarget, true)}>
            {t("Disconnect and clear cache")}
          </button>
        </>}
        <button className="ui-button ui-button--danger ui-button--sm" type="button" disabled={busy}
          onClick={event => void removeAccount(event.currentTarget)}>
          {t("Remove account")}
        </button>
      </div>
    </details>
  </div>;
}
