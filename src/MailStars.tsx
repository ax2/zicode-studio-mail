import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { MessageRef } from "./MailAttachments";
import type { MailManagementReceipt } from "./MailMessageActions";
import type { Invoke } from "./index";

type Identity = { id: string; folder: string; epoch: number };
type State = { starred: boolean; revision?: string; busy?: boolean; failure?: "local" | "sync" };
type Pending = Identity & State;
type Options = { local: Invoke; gmail?: Invoke; alibaba?: Invoke; accounts: { id: string; provider: string }[] };

function identity(message: MessageRef): Identity {
  return "id" in message ? { id: message.id, folder: "", epoch: 0 }
    : { id: String(message.uid), folder: message.folder ?? "INBOX", epoch: message.uidValidity };
}

function key(account: string, row: Identity) {
  return JSON.stringify([account, row.folder, row.epoch, row.id]);
}

const Context = createContext<{
  states: Map<string, State>;
  ready: Map<string, boolean>;
  load(account: string): void;
  change(message: MessageRef, previous: State, retry: boolean): void;
} | null>(null);

export function MailStars({ local, gmail, alibaba, accounts, children }: Options & { children: ReactNode }) {
  const [states, setStates] = useState(new Map<string, State>());
  const [ready, setReady] = useState(new Map<string, boolean>());
  const loading = useRef(new Set<string>());
  const writing = useRef(new Set<string>());
  const current = useRef(accounts);
  current.current = accounts;
  const load = useCallback(async (account: string) => {
    if (loading.current.has(account)) return;
    loading.current.add(account);
    try {
      const rows = await local<Pending[]>({ kind: "stars", account, action: { kind: "list" } });
      if (!Array.isArray(rows)) throw Error("mail_storage");
      setStates(previous => {
        const next = new Map(previous);
        for (const row of rows) next.set(key(account, row), row);
        return next;
      });
      setReady(previous => new Map(previous).set(account, true));
    } catch {
      loading.current.delete(account);
      setReady(previous => new Map(previous).set(account, false));
    }
  }, [local]);

  async function change(message: MessageRef, previous: State, retry: boolean) {
    const account = message.accountId;
    const row = identity(message);
    const id = key(account, row);
    const isGmail = "id" in message;
    const valid = () => current.current.some(item => item.id === account && item.provider === (isGmail ? "gmail" : "alibaba"));
    if (!valid() || writing.current.has(id) || (retry && !previous.revision)) return;
    writing.current.add(id);
    const publish = (state: State) => setStates(items => new Map(items).set(id, state));
    publish({ ...previous, busy: true });
    const starred = retry ? previous.starred : !previous.starred;
    let revision = retry ? previous.revision : undefined;
    try {
      if (!revision) {
        const staged = await local<{ revision: string }>({ kind: "stars", account, action: { kind: "stage", ...row, starred } });
        if (!staged?.revision) throw Error("mail_storage");
        revision = staged.revision;
      }
      publish({ starred, revision, busy: true });
      const remote = isGmail ? gmail : alibaba;
      if (!remote || !navigator.onLine || !valid()) throw Error("mail_offline");
      const grant = isGmail
        ? await remote<{ connected: boolean; modify: boolean }>({ kind: "status", accountId: account }).then(r => r.connected && r.modify)
        : await remote<{ enabled: boolean; configured: boolean }>({ kind: "credentialStatus", accountId: account }).then(r => r.enabled && r.configured);
      // Authorization may outlive the pending change. Re-read just before
      // retrying so a newer intent remains visible and requires its own click.
      if (retry) {
        const rows = await local<Pending[]>({ kind: "stars", account, action: { kind: "list" } });
        const latest = rows.find(item => key(account, item) === id);
        if (!latest) {
          setStates(items => {
            const next = new Map(items);
            next.delete(id);
            return next;
          });
          return;
        }
        if (latest.revision !== revision || latest.starred !== starred) {
          publish(latest);
          return;
        }
      }
      if (!grant || !valid() || !navigator.onLine) throw Error("mail_unavailable");
      const receipt = await remote<MailManagementReceipt>(isGmail
        ? { kind: "modifyMessages", accountId: account, ids: [message.id],
            addLabels: starred ? ["STARRED"] : [], removeLabels: starred ? [] : ["STARRED"] }
        : { kind: "setStar", ...message, folder: row.folder, starred });
      if (receipt.error || receipt.incomplete.length || receipt.unknown.length ||
        !receipt.completed.includes(isGmail ? message.id : message.uid)) throw Error("mail_unconfirmed");
      await local({ kind: "stars", account, action: { kind: "confirm", revision } });
      publish({ starred });
    } catch {
      publish(revision ? { starred, revision, failure: "sync" } : { ...previous, busy: false, failure: "local" });
    } finally {
      writing.current.delete(id);
      window.dispatchEvent(new CustomEvent("studio-mail-stars-updated", { detail: account }));
    }
  }

  return <Context.Provider value={{ states, ready, load, change }}>{children}</Context.Provider>;
}

export function MailStar({ message, starred = false, subject }: {
  message: MessageRef; starred?: boolean; subject: string;
}) {
  const store = useContext(Context);
  const load = store?.load;
  const account = message.accountId;
  useEffect(() => { load?.(account); }, [load, account]);
  if (!store) return null;
  const state: State = store.states.get(key(account, identity(message))) ?? { starred };
  const ready = store.ready.get(account);
  const label = t(state.starred ? "Remove star" : "Star message");
  return <span className="mail-star-control">
    <button type="button" className="ui-button ui-button--ghost mail-star" aria-label={label}
      aria-description={subject} title={label} aria-pressed={state.starred} disabled={!ready || state.busy}
      onClick={() => store.change(message, state, false)}>
      <span aria-hidden="true">{state.starred ? "★" : "☆"}</span>
    </button>
    {ready === false && <button type="button" className="ui-button ui-button--sm"
      onClick={() => store.load(account)}>{t("Reload stars")}</button>}
    {state.failure === "local" && <small role="alert">{t("Could not save star on this device.")}</small>}
    {state.revision && !state.busy && <button type="button" className="ui-button ui-button--sm mail-star-retry"
      onClick={() => store.change(message, state, true)}>{t("Star not synced · Retry")}</button>}
  </span>;
}
