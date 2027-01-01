
import { useEffect, useId, useRef, useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { Invoke } from "./index";
import { MailAccountActions } from "./MailAccountActions";
import type { AccountAction } from "./mail-account-lifecycle";
import type { MailDirectory } from "./mail-directory-state";

export type MailAccount = {
  id: string;
  address: string;
  provider: string;
  directory?: MailDirectory;
  displayName?: string;
  isDefault?: boolean;
  remoteImages?: boolean;
  imageBlock?: import("./mail-image-preference").ImageBlock;
  signatures?: import("./MailSignatureEditor").MailSignatures;
  draftCount?: number;
};
type SupportedProvider = "gmail" | "alibaba";
type GrantLoss = "connection" | "sending";
export type MailConnection = "checking" | "disabled" | "local-only" | "unavailable" | "not-authorized" |
  "reconnect" | "read" | "send" | "read-send" | "password-saved";

export const mailConnectionCopy: Record<MailConnection, string> = {
  checking: "Checking saved mail authorization…",
  disabled: "System credentials are disabled in this profile.",
  "local-only": "Only local mail data is available.",
  unavailable: "Could not read this account’s saved authorization.",
  "not-authorized": "Mail authorization required",
  reconnect: "Mail authorization needs attention",
  read: "Reading authorized",
  send: "Sending authorized",
  "read-send": "Reading and sending authorized",
  "password-saved": "Client password saved",
};

export function providerName(provider: string): string {
  if (provider === "gmail") return t("Gmail");
  if (provider === "alibaba") return t("Alibaba Mail");
  return provider;
}

export async function readConnection(invoke: Invoke, account: string, provider: SupportedProvider): Promise<MailConnection> {
  try {
    if (provider === "gmail") {
      const status = await invoke<{ connected: boolean; read?: boolean; send?: boolean; needsReconnect?: boolean }>({
        kind: "status", accountId: account,
      });
      if (status.needsReconnect) return "reconnect";
      if (!status.connected) return "not-authorized";
      if (status.read) return status.send ? "read-send" : "read";
      return status.send ? "send" : "reconnect";
    }
    const status = await invoke<{ configured: boolean; enabled: boolean }>({
      kind: "credentialStatus", accountId: account,
    });
    if (!status.enabled) return "disabled";
    return status.configured ? "password-saved" : "not-authorized";
  } catch (error) {
    const code = String(error).replace(/^Error:\s*/, "");
    if (code === "gmail_credentials_disabled") return "disabled";
    if (code === "gmail_reauthorize") return "reconnect";
    return "unavailable";
  }
}

function AccountConnection({ account, provider, invoke, loss, disabled, onAuthorize }: {
  account: string;
  provider: string;
  invoke?: Invoke;
  loss?: GrantLoss;
  disabled: boolean;
  onAuthorize: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; invoke: Invoke; connection: MailConnection } | null>(null);
  const supported = provider === "gmail" || provider === "alibaba";
  useEffect(() => {
    if (!invoke || !supported) return;
    let current = true;
    void readConnection(invoke, account, provider).then(connection => {
      if (current) setResult({ attempt, invoke, connection });
    });
    return () => { current = false; };
  }, [account, attempt, invoke, provider, supported]);

  let connection: MailConnection = !invoke || !supported ? "local-only"
    : result?.attempt === attempt && result.invoke === invoke ? result.connection : "checking";
  // A provider can still report a saved key after a foreground operation rejected it.
  if (loss && (connection === "read" || connection === "read-send" ||
    connection === "send" || connection === "password-saved")) {
    connection = loss === "sending" && connection === "read-send" ? "read" : "reconnect";
  }
  const recovery = connection === "not-authorized" || connection === "reconnect";
  const offline = recovery || connection === "disabled" || connection === "unavailable";
  return (
    <div className="mail-account-connection">
      <div className="mail-account-status">
        <span className="ui-badge">{t(mailConnectionCopy[connection])}</span>
        {connection === "unavailable" && (
          <button className="ui-button ui-button--secondary ui-button--sm" type="button" disabled={disabled}
            onClick={() => setAttempt(value => value + 1)}>
            {t("Retry mail authorization check")}
          </button>
        )}
        {invoke && supported && <button className="ui-button ui-button--secondary ui-button--sm" type="button"
          disabled={disabled} onClick={onAuthorize}>
          {t(recovery ? "Restore mail authorization" : "Manage authorization")}
        </button>}
      </div>
      {offline && (
        <p>{t("Open the mailbox to access any cached messages and unsent drafts on this device.")}</p>
      )}
    </div>
  );
}

export function MailAccountManagement({ accounts, current, gmail, alibaba, gmailLoss, alibabaReadRejected,
  connectionRevision, feedback, workspaceActive, busy, addingBlocked, onOpen, onAdd, onAction }: {
  accounts: MailAccount[];
  current: string;
  gmail?: Invoke;
  alibaba?: Invoke;
  gmailLoss: (id: string) => GrantLoss | undefined;
  alibabaReadRejected: (id: string) => boolean;
  connectionRevision: (id: string) => number;
  feedback: { id: string; message: string; error: boolean } | null;
  workspaceActive: boolean;
  busy: boolean;
  addingBlocked: boolean;
  onOpen: (id: string, authorization?: boolean) => void;
  onAdd: (provider: SupportedProvider, address: string) => Promise<boolean>;
  onAction: (account: MailAccount, action: AccountAction) => Promise<boolean>;
}) {
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [provider, setProvider] = useState<SupportedProvider>("gmail");
  const [address, setAddress] = useState("");
  return (
    <section className="mail-account-management" aria-labelledby={title}>
      <h3 id={title} ref={heading} tabIndex={-1}>{t("Mail account management")}</h3>
      {accounts.length === 0 ? <p>{t("No local mail accounts.")}</p> : (
        <ul className="mail-account-list">
          {accounts.map(account => {
            const name = providerName(account.provider);
            const providerTransport = account.provider === "gmail" ? gmail : account.provider === "alibaba" ? alibaba : undefined;
            return (
              <li className="ui-panel mail-account-entry" key={account.id}>
                <div className="mail-account-heading">
                  <div className="mail-account-identity">
                    <bdi className="mail-account-address" translate="no">{account.address}</bdi>
                    <div className="mail-account-meta">
                      <span>{name}</span>
                      {account.displayName && <bdi translate="no">{account.displayName}</bdi>}
                      {account.isDefault && <span className="ui-badge">{t("Default sender")}</span>}
                      {!!account.draftCount && <span>{t("{count} unsent draft(s)").replace("{count}", String(account.draftCount))}</span>}
                    </div>
                  </div>
                  <button
                    className="ui-button ui-button--primary"
                    type="button"
                    disabled={busy}
                    aria-current={account.id === current ? "true" : undefined}
                    aria-label={t("Open mailbox {address} ({provider})").replace("{address}", () => account.address).replace("{provider}", () => name)}
                    onClick={() => onOpen(account.id)}
                  >
                    {t("Open mailbox")}
                  </button>
                </div>
                <AccountConnection
                  key={connectionRevision(account.id)}
                  account={account.id}
                  provider={account.provider}
                  invoke={providerTransport}
                  loss={account.provider === "gmail" ? gmailLoss(account.id) : alibabaReadRejected(account.id) ? "connection" : undefined}
                  disabled={busy}
                  onAuthorize={() => onOpen(account.id, true)}
                />
                <MailAccountActions account={account} provider={name} workspaceActive={workspaceActive}
                  busy={addingBlocked} canDisconnect={!!providerTransport}
                  onAction={onAction} onRemoved={() => heading.current?.focus()} />
                {feedback?.id === account.id && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
              </li>
            );
          })}
        </ul>
      )}
      <fieldset disabled={addingBlocked}>
        <legend>{t("Add local account")}</legend>
        <form onSubmit={event => {
          event.preventDefault();
          void onAdd(provider, address).then(added => { if (added) setAddress(""); });
        }}>
          <label>
            {t("Mail provider")}
            <select className="ui-select" value={provider} onChange={event => setProvider(event.target.value === "alibaba" ? "alibaba" : "gmail")}>
              <option value="gmail">{t("Gmail")}</option>
              <option value="alibaba">{t("Alibaba Mail")}</option>
            </select>
          </label>
          <label>
            {t("Email address")}
            <input className="ui-input" required type="email" value={address} onChange={event => setAddress(event.target.value)} />
          </label>
          <button className="ui-button ui-button--primary" type="submit">{t("Add local account")}</button>
        </form>
      </fieldset>
    </section>
  );
}
