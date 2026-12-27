import { createContext, useCallback, useContext, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode, type RefObject } from "react";
import { t } from "@zicode/studio-sdk";
import type { GmailAccess, GmailGrantLoss } from "./GmailInbox";
import type { MessageRef } from "./MailAttachments";
import { requireMailConfirmation, type MailManagementReceipt } from "./mail-management-receipt";
import type { MailSource } from "./mail-directory-state";
import { applySearchReads, type LoadedReadPage, type ReadHit, sameReadPage } from "./mail-search-read-snapshot";
import type { Invoke } from "./index";

type Listener = (message: MessageRef, unread: boolean) => void;
type Grants = ReadonlyMap<string, GmailAccess & { loss?: GmailGrantLoss }>;
type SyncProps = { gmail: Grants; source: RefObject<MailSource | null> };
const Inbox = createContext<(SyncProps & { target: RefObject<Listener | null>; loaded: RefObject<LoadedReadPage | null> }) | null>(null);

export function SearchReadSync({ children, gmail, source }: SyncProps & { children: ReactNode }) {
  const target = useRef<Listener | null>(null);
  const loaded = useRef<LoadedReadPage | null>(null);
  return <Inbox.Provider value={{ target, loaded, gmail, source }}>{children}</Inbox.Provider>;
}

// Keep already mounted inboxes in sync without reloading their current page.
export function useSearchReadChange(listener: Listener, page: LoadedReadPage | null) {
  const { target, loaded } = useContext(Inbox) ?? {};
  useLayoutEffect(() => {
    if (!target || !loaded) return;
    target.current = listener;
    loaded.current = page;
    return () => { target.current = null; loaded.current = null; };
  }, [target, loaded, listener, page]);
}

// A local read is weaker than a confirmed edit or a newer folder load. Bind
// its result to the active search, profile and exact folder page it started on.
export function useSearchReadSnapshot(active: boolean) {
  const { target, loaded, source } = useContext(Inbox) ?? {};
  const session = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    session.current = active ? Symbol() : null;
    return () => { session.current = null; };
  }, [active]);
  return useCallback((scope: string) => {
    const owner = session.current;
    const profile = source?.current;
    const page = loaded?.current;
    if (!owner || !profile || !page || (scope && page.account !== scope)) return;
    return (hits: readonly ReadHit[]) => {
      if (owner !== session.current || profile !== source.current || !target?.current || !sameReadPage(page, loaded.current)) return;
      applySearchReads(page, hits, target.current);
    };
  }, [loaded, source, target]);
}

export type SampleReadControl = ComponentType<{
  messages: MessageRef[];
  unread?: boolean;
  blocked: boolean;
  onSaved: (unread: boolean) => void;
}>;
export const MailSampleRead = createContext<SampleReadControl | undefined>(undefined);

export function useSampleRead() {
  const Control = useContext(MailSampleRead);
  const target = useContext(Inbox)?.target;
  return { Control, target };
}

type ReadActionProps = {
  writing: boolean; onWriting: (writing: boolean) => void;
  markRead: RefObject<((signal: AbortSignal) => void) | null>; cancelAutoRead: () => void;
  message: MessageRef; invoke: Invoke; describe: (reason: unknown) => string;
  unread: boolean; blocked: boolean; onConfirmed: (unread: boolean) => void; onUncertain: () => void;
};

export function SearchReadAction(props: ReadActionProps) {
  const { Control, target } = useSampleRead();
  if (!Control) return <ProviderReadAction {...props} />;
  return <Control messages={[props.message]} unread={props.unread} blocked={props.blocked}
    onSaved={unread => {
      target?.current?.(props.message, unread);
      props.onConfirmed(unread);
    }} />;
}

function ProviderReadAction({ message, invoke, describe, unread, blocked, writing, onWriting, onConfirmed, onUncertain, markRead, cancelAutoRead }: ReadActionProps) {
  const [checking, setChecking] = useState(false);
  const pending = checking || writing;
  const [error, setError] = useState("");
  const locked = useRef(false);
  const sync = useContext(Inbox);
  const target = sync?.target;
  const hintId = useId();
  // All-account search can show a different mailbox. Unknown grants are
  // checked on demand, and even a known grant is rechecked before writing.
  const grant = "id" in message ? sync?.gmail.get(message.accountId) : undefined;
  const hint = !navigator.onLine ? t("Offline. Showing mail saved on this device.")
    : grant?.connection === "disabled" ? t("System credentials are disabled in this profile.")
    : grant?.connection === "unavailable" ? t("Could not read this account’s saved authorization.")
    : grant?.loss === "connection" || grant?.modify === false || grant?.connection === "not-authorized"
      ? t("Reconnect Gmail with the permission needed for this action.")
    : grant && grant.modify === undefined ? t("Checking saved mail authorization…") : "";
  const unavailable = blocked || Boolean(hint);
  const available = useRef<{ unread: boolean; invoke: Invoke } | null>(null);
  useLayoutEffect(() => {
    available.current = unavailable ? null : { unread, invoke };
    return () => { available.current = null; };
  }, [unavailable, unread, invoke]);

  useImperativeHandle(markRead, () => signal => {
    if (unread) void toggle(signal);
  });
  async function toggle(signal?: AbortSignal) {
    const request = available.current;
    // Receipts follow account changes within one profile, even after the
    // search pane remounts. Another profile may reuse all the same IDs.
    const source = sync?.source.current;
    const isCurrent = () => !sync || (source !== null && sync.source.current === source);
    if (!request || !isCurrent() || writing || locked.current || !navigator.onLine) return;
    if (!signal) cancelAutoRead();
    locked.current = true;
    setChecking(true);
    setError("");
    const { accountId } = message;
    const gmail = "id" in message;
    const id = gmail ? message.id : message.uid;
    let submitted = false;
    try {
      if (gmail) {
        const grant = await request.invoke<{ connected: boolean; modify?: boolean }>({ kind: "status", accountId });
        if (!grant?.connected || !grant.modify) throw Error("gmail_permission_denied");
      } else {
        const status = await request.invoke<{ enabled: boolean; configured: boolean }>({ kind: "credentialStatus", accountId });
        if (!status?.enabled) throw Error("mail_credentials_disabled");
        if (!status.configured) throw Error("mail_password_missing");
      }
      // A permission check can outlive the selected reader, status or transport.
      if (!isCurrent() || available.current !== request || signal?.aborted || !navigator.onLine) return;
      submitted = true;
      onWriting(true);
      const receipt = await request.invoke<MailManagementReceipt | null>(gmail
        ? { kind: "modifyMessages", accountId, ids: [id], addLabels: request.unread ? [] : ["UNREAD"], removeLabels: request.unread ? ["UNREAD"] : [] }
        : { kind: "setRead", accountId, folder: message.folder ?? "INBOX", uidValidity: message.uidValidity, uids: [id], read: request.unread });
      if (!isCurrent()) return;
      requireMailConfirmation([id], receipt);
      target?.current?.(message, !request.unread);
      onConfirmed(!request.unread);
    } catch (reason) {
      if (!isCurrent()) return;
      if (submitted) {
        setError(t("The mail action could not be confirmed. Check the refreshed list before retrying."));
        onUncertain();
      } else setError(describe(reason));
    } finally {
      locked.current = false;
      if (submitted) onWriting(false);
      setChecking(false);
    }
  }
  return <>
    <button className="ui-button ui-button--sm" type="button" disabled={Boolean(hint)}
      aria-describedby={hint ? hintId : undefined} aria-disabled={unavailable || pending || undefined}
      aria-busy={pending} onClick={() => void toggle()}>{t(unread ? "Mark as read" : "Mark as unread")}</button>
    {hint ? <p id={hintId}>{hint}</p> : error && <p role="alert">{error}</p>}
  </>;
}
