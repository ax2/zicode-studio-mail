import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { t } from "@zicode/studio-sdk";
import type { MessageRef } from "./MailAttachments";
import { requireMailConfirmation, type MailManagementReceipt } from "./mail-management-receipt";
import type { Invoke } from "./index";
import { hasRevision, pendingStars, starKey, type StarIdentity } from "./mail-star-revisions";
import { StarRefresh, type StarState as State, useStarSnapshots } from "./mail-star-snapshots";

type Options = { local: Invoke; gmail?: Invoke; alibaba?: Invoke; accounts: { id: string; provider: string }[] };

function identity(message: MessageRef): StarIdentity {
  return "id" in message ? { id: message.id, folder: "", epoch: 0 }
    : { id: String(message.uid), folder: message.folder ?? "INBOX", epoch: message.uidValidity };
}

const Context = createContext<{
  states: Map<string, Map<string, State>>;
  ready: Map<string, boolean>;
  load(account: string, refresh?: boolean): void;
  change(message: MessageRef, previous: State, retry: boolean): void;
} | null>(null);

export function MailStars({ local, gmail, alibaba, accounts, children }: Options & { children: ReactNode }) {
  const current = useRef({ accounts, gmail, alibaba });
  useLayoutEffect(() => { current.current = { accounts, gmail, alibaba }; }, [accounts, gmail, alibaba]);
  const { source, states, ready, load, refresh, update } = useStarSnapshots(local, current);

  async function change(message: MessageRef, previous: State, retry: boolean) {
    const account = message.accountId;
    const row = identity(message);
    const id = starKey(account, row);
    const isGmail = "id" in message;
    const owner = source.current;
    const remote = isGmail ? gmail : alibaba;
    const valid = () => source.current === owner && remote === (isGmail ? current.current.gmail : current.current.alibaba)
      && current.current.accounts.some(item => item.id === account && item.provider === (isGmail ? "gmail" : "alibaba"));
    if (!owner || owner.local !== local || owner.reads.get(account) !== "ready" || !valid() ||
        owner.writing.has(id) || (retry && !previous.revision)) return;
    owner.writing.add(id);
    const publish = (state: State | undefined) => {
      if (source.current === owner) update(account, id, state);
    };
    publish({ ...previous, busy: true });
    const starred = retry ? previous.starred : !previous.starred;
    let revision = retry ? previous.revision : undefined;
    let submitted = false;
    const reconcile = async (confirmed: boolean) => {
      // Even a successful response can reach this window after a new local choice.
      const pending = valid() ? await pendingStars(local, account).catch(() => null) : null;
      if (pending && valid()) publish(pending.get(id) ?? (confirmed ? { starred } : undefined));
      else publish({ starred, revision, failure: "sync" });
    };
    try {
      if (!revision) {
        const staged = await local<{ revision: string }>({ kind: "stars", account, action: { kind: "stage", ...row, starred } });
        if (!hasRevision(staged?.revision)) throw Error("mail_storage");
        revision = staged.revision;
      }
      publish({ starred, revision, busy: true });
      if (!remote || !navigator.onLine || !valid()) throw Error("mail_offline");
      const grant = isGmail
        ? await remote<{ connected: boolean; modify: boolean }>({ kind: "status", accountId: account }).then(r => r.connected && r.modify)
        : await remote<{ enabled: boolean; configured: boolean }>({ kind: "credentialStatus", accountId: account }).then(r => r.enabled && r.configured);
      if (!valid()) throw Error("mail_unavailable");
      // Another window may replace even a newly staged intent during authorization.
      const latest = (await pendingStars(local, account)).get(id);
      if (!valid()) throw Error("mail_unavailable");
      if (!latest || latest.revision !== revision || latest.starred !== starred) {
        publish(latest);
        return;
      }
      if (!grant || !navigator.onLine) throw Error("mail_unavailable");
      submitted = true;
      const receipt = await remote<MailManagementReceipt>(isGmail
        ? { kind: "modifyMessages", accountId: account, ids: [message.id],
            addLabels: starred ? ["STARRED"] : [], removeLabels: starred ? [] : ["STARRED"] }
        : { kind: "setStar", ...message, folder: row.folder, starred });
      if (!valid()) throw Error("mail_unconfirmed");
      requireMailConfirmation([isGmail ? message.id : message.uid], receipt);
      const result = await local<{ confirmed: boolean } | null>({ kind: "stars", account, action: { kind: "confirm", revision } });
      // Some hosts resolve with no value. A remaining revision always takes precedence.
      await reconcile(result == null || result.confirmed === true);
    } catch {
      if (submitted) await reconcile(false);
      else publish(revision ? { starred, revision, failure: "sync" } : { ...previous, busy: false, failure: "local" });
    } finally {
      owner.writing.delete(id);
      if (source.current === owner) window.dispatchEvent(new CustomEvent("studio-mail-stars-updated", { detail: account }));
    }
  }

  return <StarRefresh.Provider value={refresh}>
    <Context.Provider value={{ states, ready, load, change }}>{children}</Context.Provider>
  </StarRefresh.Provider>;
}

export function MailStar({ message, starred = false, subject }: {
  message: MessageRef; starred?: boolean; subject: string;
}) {
  const store = useContext(Context);
  const load = store?.load;
  const account = message.accountId;
  useEffect(() => { load?.(account); }, [load, account]);
  if (!store) return null;
  const state: State = store.states.get(account)?.get(starKey(account, identity(message))) ?? { starred };
  const ready = store.ready.get(account);
  const label = t(state.starred ? "Remove star" : "Star message");
  return <span className="mail-star-control">
    <button type="button" className="ui-button ui-button--ghost mail-star" aria-label={label}
      aria-description={subject} title={label} aria-pressed={state.starred} disabled={!ready || state.busy}
      onClick={() => store.change(message, state, false)}>
      <span aria-hidden="true">{state.starred ? "★" : "☆"}</span>
    </button>
    {ready === false && <button type="button" className="ui-button ui-button--sm"
      onClick={() => store.load(account, true)}>{t("Reload stars")}</button>}
    {state.failure === "local" && <small role="alert">{t("Could not save star on this device.")}</small>}
    {state.revision && !state.busy && <button type="button" className="ui-button ui-button--sm mail-star-retry" disabled={!ready}
      onClick={() => store.change(message, state, true)}>{t("Star not synced · Retry")}</button>}
  </span>;
}
