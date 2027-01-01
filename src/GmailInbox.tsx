import { MailFolderEditor } from "./MailFolderEditor";
import { type InboxFeedback, MailFolderPlaceholder, useFolderPage } from "./MailFolderPage";
import { readInboxPage } from "./mail-inbox-page";
import { readMailDirectory } from "./mail-directory-read";
import { changeFolder, type FolderChange, UnconfirmedFolderChange } from "./mail-folder-change";
import { MailStar } from "./MailStars";
import { nextMessage, useMailBodyPrefetch } from "./mail-body-prefetch";
import { useSearchReadChange } from "./SearchReadAction";
import { useAutoRead } from "./mail-auto-read";
import { useAutomaticBodyDownload } from "./mail-body-download";
import { cancelledBodyLookup } from "./mail-body-wait";
import { useInboxBodyWait } from "./use-inbox-body-wait";
import { cachedBodyFailure, readMailBody, unverifiableMessage } from "./mail-body-scope";
import { type InlineMailImage, needsInlineImages } from "./mail-body-images";
import { MailDraftActionButton } from "./MailActionIcon";
import { unconfirmedDraft } from "./mail-draft-list";
import { type FolderRefreshInterval, retainLoadedMessages, useMailboxRefresh } from "./mailbox-refresh";
import { MailAttachments, MailAttachmentReturn, type Attachment } from "./MailAttachments";
import { MailBody } from "./MailBody";
import { MailListActions } from "./MailListActions";
import { legacyMailSentAt, type MailHeaderFields, MailMessageHeader, MailMessageListHeading } from "./MailMessageHeader";
import { useMailListFilters } from "./use-mail-list-filters";
import { directoryAfterChange, loadedUnreadCount, MailboxDirectory, MailInboxLayout, MailInboxReader, type MailReadingLayout } from "./MailInboxLayout";
import {MailDisconnect} from "./MailDisconnect";
import { forwardMessage, MailDraftActions, MailDraftWarning, MailMessageActions, MailMessageCheckbox, type MailManagementAction, type MailManagementReceipt, mailManagementError, reconcileMailMutation, useMailMessageSelection } from "./MailMessageActions";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { Draft, Invoke } from "./index";
import type { MailConnection } from "./MailAccountManagement";

export type CreateMailReply = (account: string, create: () => Promise<Draft>, isCurrent: () => boolean) => Promise<void>;
export type GmailGrantLoss = "connection" | "sending";
export type GmailAccess = { read?: boolean; send: boolean; modify?: boolean; connection?: MailConnection };

const gmailErrorCode = (error: unknown) => String(error).replace(/^Error:\s*/, "");
const retryableAuthorization = new Set([
  "gmail_browser_unavailable", "gmail_authorization_denied", "gmail_authorization_timeout",
]);

export function gmailReplyNeedsRefresh(reason: unknown): boolean {
  return gmailErrorCode(reason) === "gmail_reply_metadata_missing";
}

type Grant = { connected: boolean; read?: boolean; send?: boolean; modify?: boolean; needsReconnect?: boolean };
type Message = MailHeaderFields & { id: string; from: string; subject: string; date: string; internalDate?: number; snippet: string; unread?: boolean; starred?: boolean; hasAttachments?: boolean };

function gmailHeader(message: Message, body?: Message | null) {
  const current = body?.id === message.id ? body : undefined;
  return {
    subject: message.subject || current?.subject,
    sender: message.from || current?.from,
    sentAtMs: message.sentAtMs ?? current?.sentAtMs ?? legacyMailSentAt(message.date || current?.date),
    mailboxDateMs: message.internalDate || current?.internalDate,
    to: message.to || current?.to,
    cc: message.cc || current?.cc,
  };
}
type Page = { items: Message[]; nextCursor: string | null };
type Label = {id:string; name:string; type?:string};
type Body = Message & { plainText: string | null; html?: string | null;inlineImages?: InlineMailImage[]; attachments?: Attachment[] };
const none: Grant = { connected: false };

export function gmailError(e: unknown): string {
  switch(gmailErrorCode(e)){
    case "gmail_client_not_configured":return t("Configure a Google OAuth client in Gmail OAuth client settings.");
    case "gmail_client_invalid":return t("Check the Google OAuth client ID and secret.");
    case "gmail_authorization_denied":return t("Google authorization was declined. Your drafts are unchanged.");
    case "gmail_authorization_timeout":return t("Google sign-in timed out. Try signing in again.");
    case "gmail_cancelled":return t("Sign-in expired or was canceled. You can start again.");
    case "gmail_credentials_disabled":return t("System credentials are disabled in this profile.");
    case "gmail_permission_denied":case "gmail_reauthorize":return t("Reconnect Gmail with the permission needed for this action.");
    case "gmail_account_mismatch":return t("Choose the same Google account as this local mail address.");
    case "gmail_browser_unavailable":return t("Could not open your default browser for Google sign-in.");
    case "gmail_identity_unavailable":return t("Could not open Google sign-in.");
    case "gmail_invalid_draft":return t("Check the recipient address and saved draft before sending.");
    case "gmail_reply_metadata_missing":return t("Refresh this Gmail message before replying.");
    case "mail_cache_empty":return t("This cached message is unavailable. Refresh the message list and try again.");
    case "gmail_reply_unavailable":return t("This Gmail message has no valid reply address or thread information.");
    case "gmail_draft_changed":return t("Draft changed in another window. Reload before editing.");
    case "gmail_page_expired":return t("This mail page expired. Refresh from the server to continue.");
    case "gmail_rate_limited":return t("Google has limited requests. Try again later.");
    case "gmail_network":return t("Could not connect to the mail server. Your local data is unchanged.");
    case "mail_draft_unconfirmed":return t(unconfirmedDraft);
    case "mail_directory_invalid":return t("The folder list could not be verified. Refresh it again.");
    case "mail_body_invalid":return t(unverifiableMessage);
    case "mail_page_invalid":return t("Could not verify the message list. Try again.");
    case "mail_storage":
    case "gmail_storage":return t("Could not access local mail data.");
    default:return t("Mail operation failed. Check the account and try again.");
  }
}
export function GmailInbox({autoMarkRead = false, id,address,label,setLabel,invoke,onGrant,onGrantLost,onReply,draftBusy=false,grantLoss,autoDownloadMessageBody=true,pageSize=20,showMessageSnippet=true,collapsedBranches,onCollapsedChange,onDirectoryCleared,embedded,isolated,readingLayout,onOpenFolder,folderRefreshInterval,openDefaultBrowserSettings}:{
  autoMarkRead?: boolean;
  id:string;address:string;label:string;setLabel:(label:string)=>void;invoke:Invoke;onGrant:(access: GmailAccess, authorized?: boolean) => void;
  onGrantLost:(loss:GmailGrantLoss)=>void;onReply?:CreateMailReply;draftBusy?:boolean;grantLoss?:GmailGrantLoss;autoDownloadMessageBody?:boolean;
  pageSize?: number; showMessageSnippet?: boolean;
  collapsedBranches?: readonly string[]; onCollapsedChange?: (collapsed: readonly string[]) => void;
  onDirectoryCleared?: (generation?: number | null) => void;
  embedded?: boolean;
  isolated?: boolean;
  readingLayout?: MailReadingLayout;
  onOpenFolder?: () => void;
  folderRefreshInterval?: FolderRefreshInterval;
  openDefaultBrowserSettings?: () => Promise<void>;
}) {
  const { page, setPage, localRead, failPage, readFolderPage } = useFolderPage<Page>(invoke, id, "gmail", pageSize);
  const [savedGrant,setGrant]=useState<Grant>(none);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const confirmingClientRemoval = useRef(false);
  const [authorizationFailure, setAuthorizationFailure] = useState<{ code: string; send: boolean; modify: boolean } | null>(null);
  const [savedGrantUnavailable, setSavedGrantUnavailable] = useState(false);
  const [browserSettingsUnavailable, setBrowserSettingsUnavailable] = useState(false);
  const openingBrowserSettings = useRef(false);
  const grant = grantLoss === "connection" ? none :
    grantLoss === "sending" ? { ...savedGrant, send: false } : savedGrant;
  const [labels,setLabels]=useState<Label[]>([]);
  const [message,setMessage]=useState<Message|null>(null),[body,setBody]=useState<Body|null>(null);
  const list = useMailListFilters(page?.items, [id, label], row =>
    body?.id === row.id && body.attachments?.length ? true : row.hasAttachments);
  const managementSelection = useMailMessageSelection(
    JSON.stringify([id, label, list.unread, list.attachments]), list.visible.map(item => item.id),
  );
  const manageOptions = {
    scope: managementSelection.scope,
    confirmingTrash: managementSelection.confirmingTrash,
    sample: { message: (messageId: string) => ({ accountId: id, id: messageId }), clear: managementSelection.clear },
    disabled: grant.modify !== true,
    archive: label === "INBOX",
    trash: label !== "TRASH",
    trashReason: !grant.modify ? t("Authorize mail management") : undefined,
    targets: (label === "INBOX" || labels.some(item => item.id === label && item.type === "user"))
      ? labels.filter(item => item.type === "user" && item.id !== label) : [],
  };
  const [cachedLabelsFailed, setCachedLabelsFailed] = useState(false);
  const [staleAttachments, setStaleAttachments] = useState(() => new Set<string>());
  const activeMessage = useRef(message);
  activeMessage.current = message;
  const activeBody = useRef(body);
  activeBody.current = body;
  useEffect(() => {
    if (!body?.attachments?.length) return;
    setPage(current => current && {
      ...current,
      items: current.items.map(item => item.id === body.id ? { ...item, hasAttachments: true } : item),
    });
  }, [body, setPage]);
  const [localBodyError, setLocalBodyError] = useState("");
  const [replyRefresh,setReplyRefresh]=useState(false);
  const [serverPage,setServerPage]=useState(false),[busy,setBusy]=useState("init"),[feedback,setNotice]=useState<InboxFeedback>("");
  const notice = typeof feedback === "string" ? feedback : "";
  const [pageRecovery, setPageRecovery] = useState<{ cursor: string; next: "refresh" | "cache" } | null>(null);
  const cacheWait = useInboxBodyWait<Body>(invoke, id, label);
  const refreshing = busy === "background-sync";
  const bodyError = typeof feedback !== "string" && "body" in feedback ? feedback.body : localBodyError;
  const readerBusy = cacheWait.opening || (Boolean(busy) && !refreshing);
  const epoch=useRef(0),operation=useRef("init"),grantCallback=useRef(onGrant);
  const activeLabel = useRef(label);
  const cachedNavigation = useRef(0);
  activeLabel.current = label;
  const activePageSize = useRef(pageSize);
  activePageSize.current = pageSize;
  const signInAttempt = useRef<string | null>(null);
  grantCallback.current=onGrant;
  const primaryAuthorization = useRef<HTMLButtonElement>(null);
  const clientSettings = useRef<HTMLDetailsElement>(null);
  const clientIdInput = useRef<HTMLInputElement>(null);
  const cancelOperation = useRef<HTMLButtonElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const operationFocus = useRef<{ origin: HTMLButtonElement; kind: string; cancel?: HTMLButtonElement } | undefined>(undefined);
  useLayoutEffect(() => {
    const request = operationFocus.current;
    if (!request) return;
    const { activeElement, body } = request.origin.ownerDocument;
    if (activeElement !== request.origin && activeElement !== request.cancel && activeElement !== body) {
      operationFocus.current = undefined;
      return;
    }
    if (busy === request.kind && cancelOperation.current && !request.cancel) {
      request.cancel = cancelOperation.current;
      request.cancel.focus({ preventScroll: true });
    } else if (!busy) {
      operationFocus.current = undefined;
      if (request.kind === "connect" && authorizationFailure?.code === "gmail_client_not_configured") {
        clientIdInput.current?.focus();
        return;
      }
      const fallback = request.kind === "refresh" ? refreshButton.current : primaryAuthorization.current;
      const action = request.origin.isConnected ? request.origin : fallback;
      if (action && !action.matches(":disabled")) action.focus({ preventScroll: true });
    }
  });
  const saveGrant = useCallback((grant: Grant, authorized?: boolean) => {
    setGrant(grant);
    const read = Boolean(grant.connected && grant.read), send = Boolean(grant.connected && grant.send);
    const connection = grant.needsReconnect ? "reconnect" : !grant.connected ? "not-authorized"
      : read ? send ? "read-send" : "read" : send ? "send" : "reconnect";
    grantCallback.current({ read, send, modify: grant.connected && grant.modify === true, connection }, authorized);
  }, []);
  const previewRequest = useRef<string | null>(null);
  const attachmentInvoke = useCallback<Invoke>(async <T,>(action: Record<string, unknown>) => {
    const generation = epoch.current;
    const previewId = action.preview === true && typeof action.requestId === "string" ? action.requestId : null;
    const cancel = action.kind === "cancelAttachmentPreview";
    if (previewId) previewRequest.current = previewId;
    if (cancel && action.requestId === previewRequest.current) previewRequest.current = null;
    const current = () => epoch.current === generation && !cancel && (!previewId || previewRequest.current === previewId);
    try {
      return await invoke<T>(action);
    } catch (reason) {
      if (current() && gmailErrorCode(reason) === "gmail_permission_denied") {
        const grant = await invoke<Grant>({ kind: "status", accountId: id }).catch(() => null);
        if (grant && current()) saveGrant(grant);
      }
      throw reason;
    } finally {
      if (previewId && previewRequest.current === previewId) previewRequest.current = null;
    }
  }, [id, invoke, saveGrant]);
  useEffect(()=>{
    const gen=++epoch.current;
    operationFocus.current = undefined;
    operation.current="init"; setBusy("init");setGrant(none);setSavedGrantUnavailable(false);
    grantCallback.current({ send: false });
    setPage(null);setMessage(null);setBody(null);setServerPage(false);setNotice("");
    setAuthorizationFailure(null);
    setStaleAttachments(new Set());
    setPageRecovery(null);
    setLabels([]);setCachedLabelsFailed(false);
    const savedLabel = activeLabel.current;
    const limit = activePageSize.current;
    const readCachedPage = (directory: string) => readInboxPage<Page>(invoke, "gmail", {
      kind: "cachedPage", accountId: id, cursor: null, limit,
      ...(directory === "INBOX" ? {} : { label: directory }),
    });
    void Promise.allSettled([
      invoke<Grant>({kind:"status",accountId:id}),
      readCachedPage(savedLabel),
      readMailDirectory(invoke, id, "cachedLabels"),
    ]).then(async ([s,p,l])=>{
      if(epoch.current!==gen)return;
      if(l.status==="fulfilled"&&Array.isArray(l.value))setLabels(l.value);
      setCachedLabelsFailed(l.status === "rejected");
      if (s.status === "fulfilled") saveGrant(s.value);
      else {
        grantCallback.current({ send: false, connection: gmailErrorCode(s.reason) === "gmail_credentials_disabled" ? "disabled" : "unavailable" });
        if (gmailErrorCode(s.reason) === "gmail_credentials_unavailable") setSavedGrantUnavailable(true);
        else setNotice(gmailError(s.reason));
      }
      const savedLabelMissing = savedLabel !== "INBOX" && l.status === "fulfilled" &&
        Array.isArray(l.value) && !l.value.some(item => item.id === savedLabel);
      if (savedLabelMissing && p.status === "fulfilled" && !p.value) {
        setLabel("INBOX");
        try {
          const inbox = await readCachedPage("INBOX");
          if (epoch.current === gen) setPage(inbox);
        } catch {
          if (epoch.current === gen) failPage();
        }
      } else if (p.status === "fulfilled") setPage(p.value);
      else failPage();
      if (epoch.current === gen) { operation.current="";setBusy(""); }
    });
    return () => {
      epoch.current++;
      const attemptId = signInAttempt.current;
      signInAttempt.current = null;
      if (attemptId) void invoke({ kind: "cancelConnect", accountId: id, attemptId }).catch(() => {});
    };
  },[id,invoke,saveGrant,setLabel,setPage,failPage]);
  async function run<T>(
    kind: string,
    task: (isCurrent: () => boolean) => Promise<T>,
    apply: (result: T) => void,
    origin?: HTMLButtonElement,
    onError?: (code: string) => void,
    scopeCurrent?: () => boolean,
  ) {
    if (operation.current) return false;
    if (origin && (origin.ownerDocument.activeElement === origin ||
      (kind === "connect" && origin.ownerDocument.activeElement === origin.ownerDocument.body))) {
      operationFocus.current = { origin, kind };
    }
    const gen = ++epoch.current;
    operation.current = kind;
    setBusy(kind);
    setNotice("");
    setAuthorizationFailure(null);
    const isCurrent = () => epoch.current === gen && (scopeCurrent?.() ?? true);
    try {
      const value = await task(isCurrent);
      if (!isCurrent()) return false;
      apply(value);
      return true;
    } catch (error) {
      if (error instanceof UnconfirmedFolderChange) return false;
      if (isCurrent() && kind !== "cachedLabels") {
        const code = gmailErrorCode(error);
        if (kind === "status") {
          const unavailable = code === "gmail_credentials_unavailable";
          setSavedGrantUnavailable(unavailable);
          if (unavailable) return false;
        }
        if (kind === "read" && code === "mail_body_invalid") setNotice({ body: unverifiableMessage });
        else if (code === "mail_draft_unconfirmed") setNotice({ draft: gmailError(error) });
        else setNotice(kind === "manage" ? mailManagementError(error, reason => gmailErrorCode(reason) === "gmail_network"
          ? t("The mail server could not be reached. Check the refreshed list before retrying.") : gmailError(reason)) : gmailError(error));
        onError?.(code);
        if (kind === "reply") setReplyRefresh(gmailReplyNeedsRefresh(error));
        const remoteRead = kind === "background-sync" || kind === "refresh" || kind === "labels" || kind === "read";
        if (code.includes("gmail_reauthorize")) {
          saveGrant(none);
          if (remoteRead) onGrantLost("connection");
        }
        if (isCurrent() && code === "gmail_permission_denied" && (remoteRead || kind === "manage")) {
          // A refresh may have saved reduced scopes, while a server policy can deny an otherwise valid grant.
          const status = await invoke<Grant>({ kind: "status", accountId: id }).catch(() => null);
          if (status && isCurrent()) saveGrant(status);
        }
      }
      return false;
    }
    finally {if(epoch.current===gen){operation.current="";setBusy("")}}
  }
  async function removeSavedClientSettings() {
    if (confirmingClientRemoval.current || operation.current) return;
    confirmingClientRemoval.current = true;
    const gen = epoch.current;
    try {
      if (!await window.confirm(t("Remove the Gmail client settings saved for this account?")) || epoch.current !== gen) return;
      await run("clearClient", () => invoke<Grant>({ kind: "clearClient", accountId: id }), result => {
        setClientId("");
        setClientSecret("");
        setSavedGrantUnavailable(false);
        saveGrant(result);
        setNotice(t("Saved Gmail client settings removed. Environment settings, if present, still apply."));
      });
    } finally {
      confirmingClientRemoval.current = false;
    }
  }
  function retrySavedConnection(origin: HTMLButtonElement) {
    void run("status", () => invoke<Grant>({ kind: "status", accountId: id }), status => {
      setSavedGrantUnavailable(false);
      saveGrant(status);
    }, origin);
  }
  async function recoverDefaultBrowser() {
    if (!openDefaultBrowserSettings || openingBrowserSettings.current) return;
    openingBrowserSettings.current = true;
    const generation = epoch.current;
    setBrowserSettingsUnavailable(false);
    try {
      await openDefaultBrowserSettings();
    } catch {
      if (epoch.current === generation) setBrowserSettingsUnavailable(true);
    } finally {
      openingBrowserSettings.current = false;
    }
  }

  function connect(send: boolean, origin: HTMLButtonElement, modify = grant.modify === true) {
    setBrowserSettingsUnavailable(false);
    void run("connect", async isCurrent => {
      const { attemptId } = await invoke<{ attemptId: string }>({ kind: "prepareConnect", accountId: id });
      if (!isCurrent()) {
        void invoke({ kind: "cancelConnect", accountId: id, attemptId }).catch(() => {});
        throw Error("gmail_cancelled");
      }
      signInAttempt.current = attemptId;
      try {
        return await invoke<Grant>({ kind: "connect", send, accountId: id, attemptId, ...(modify && { modify }) });
      } finally {
        if (signInAttempt.current === attemptId) signInAttempt.current = null;
      }
    }, g => {
      saveGrant(g,g.connected);
      if (modify && !g.modify) setNotice(t("Google did not grant mail management permission."));
      else if (send && !g.send) setNotice(t("Google did not grant sending permission."));
    }, origin, code => {
      setAuthorizationFailure({ code, send, modify });
      if (code === "gmail_client_not_configured" && clientSettings.current) clientSettings.current.open = true;
    });
  }
  async function cancel() {
    const kind = operation.current;
    if (kind !== "connect" && kind !== "refresh") return;
    const attemptId = signInAttempt.current;
    const gen = ++epoch.current;
    operation.current = "cancel";
    setBusy("cancel");
    try {
      if (kind === "refresh") await invoke({ kind: "cancel", accountId: id });
      else if (attemptId) await invoke({ kind: "cancelConnect", accountId: id, attemptId });
      if (epoch.current !== gen) return;
      setNotice(t(kind === "connect" ? "Sign-in canceled." : "Gmail refresh canceled."));
      if (kind !== "connect") return;
      const fresh = await invoke<Grant>({ kind: "status", accountId: id }).catch(error => {
        if (gmailErrorCode(error) === "gmail_credentials_unavailable") return null;
        throw error;
      });
      if (epoch.current !== gen) return;
      setSavedGrantUnavailable(fresh === null);
      saveGrant(fresh ?? none);
    } catch (error) {
      if (epoch.current === gen) setNotice(gmailError(error));
    } finally {
      if (epoch.current === gen) {
        operation.current = "";
        setBusy("");
      }
    }
  }
  function load(
    server: boolean,
    cursor: string | null = null,
    selected = label,
    append = false,
    origin?: HTMLButtonElement,
    automatic?: () => boolean,
  ) {
    const resumeFromCache = append && serverPage && !server;
    let fallback = "";
    const readPage = (position: string | null) => readInboxPage<Page>(invoke, "gmail", {
      kind: server ? "list" : "cachedPage", accountId: id, label: selected, cursor: position, limit: pageSize,
    });
    const navigation = cachedNavigation.current;
    const work = async (isCurrent: () => boolean) => {
      let result = await readPage(resumeFromCache ? null : cursor).catch(async (error: unknown) => {
        if (isCurrent() && server) {
          const code = gmailErrorCode(error);
          if (cursor && code === "gmail_page_expired") setPageRecovery({ cursor, next: "refresh" });
          else if (code === "gmail_network" || code === "gmail_api_failed") {
            const next = cursor ?? page?.nextCursor;
            if (next) setPageRecovery({ cursor: next, next: "cache" });
            if (!cursor && !page) {
              const cached = await readInboxPage<Page>(invoke, "gmail", { kind: "cachedPage", accountId: id, label: selected, cursor: null, limit: pageSize }).catch(() => null);
              if (cached && isCurrent()) {
                fallback = gmailError(error);
                return cached;
              }
            }
          }
        }
        throw error;
      });
      if (!resumeFromCache) return result;
      // Server tokens cannot advance a cached label. Skip local pages already on screen.
      const visible = new Set(page?.items.map(item => item.id));
      const visited = new Set<string>();
      while (isCurrent() && result?.nextCursor && result.items.length && result.items.every(item => visible.has(item.id))) {
        const next = result.nextCursor;
        if (visited.has(next)) return null;
        visited.add(next);
        result = await readPage(next);
      }
      return result?.items.some(item => !visible.has(item.id)) ? result : null;
    };
    const apply = (p: Page | null) => {
      setPageRecovery(null);
      if (!append) {
        if (selected !== label) setLabel(selected);
        const items = automatic && serverPage && page && page.items.length > pageSize && p?.nextCursor
          ? retainLoadedMessages(p.items, page.items, row => row.id) : null;
        const refreshed = items && page ? { items, nextCursor: page.nextCursor } : p;
        setPage(refreshed);
        const retained = selected === label
          ? refreshed?.items.find(item => item.id === activeMessage.current?.id)
          : undefined;
        setMessage(retained ?? null);
        if (!retained) {
          cacheWait.abandon();
          setBody(null);
        }
      }
      else if (p) {
        setPage(old => {
          const items = old?.items ?? [];
          const visible = new Set(items.map(item => item.id));
          return { ...p, items: [...items, ...p.items.filter(item => !visible.has(item.id))] };
        });
      } else {
        setPage(old => old && { ...old, nextCursor: null });
        setNotice(t("No older cached page is available."));
      }
      if (fallback) setNotice(fallback);
      else if (server) window.dispatchEvent(new CustomEvent("studio-mail-cache-updated",{detail:id}));
      setServerPage(server && !fallback);
    };
    // Cache navigation may proceed while the server finishes the previous folder.
    if (!server && !append && selected !== label && operation.current === "background-sync") {
      const request = ++cachedNavigation.current;
      const generationAtRequest = epoch.current;
      const isCurrent = () => epoch.current === generationAtRequest && cachedNavigation.current === request;
      return work(isCurrent).then(result => {
        if (!isCurrent()) return false;
        setNotice("");
        apply(result);
        return true;
      }, error => {
        if (isCurrent()) setNotice(gmailError(error));
        return false;
      });
    }
    return run(automatic ? "background-sync" : server ? "refresh" : "list", work, apply, server ? origin : undefined, undefined,
      automatic && (() => automatic() && activeLabel.current === selected && cachedNavigation.current === navigation));
  }
  const refreshFolderNow = useMailboxRefresh(JSON.stringify([id, label]),
    grant.connected && grant.read ? folderRefreshInterval : undefined, Boolean(busy) || cacheWait.opening,
    isCurrent => load(true, null, label, false, undefined, isCurrent));
  function retryCachedLabels() {
    void run("cachedLabels", () => readMailDirectory(invoke, id, "cachedLabels"), items => {
      setLabels(items ?? []);
      setCachedLabelsFailed(false);
    });
  }
  function refreshLabels(revision?: string, change?: FolderChange) {
    return run("labels", async isCurrent => {
      const { rows, moved } = revision && change ? await changeFolder<Label>(invoke, id, revision, change, labels, true)
        : { rows: await readMailDirectory(invoke, id, "labels"), moved: undefined };
      if (!isCurrent()) return;
      setLabels(rows);
      setCachedLabelsFailed(false);
      window.dispatchEvent(new CustomEvent("studio-mail-directory-updated", { detail: id }));
      const next = directoryAfterChange(rows, "gmail", label, collapsedBranches, moved);
      if (next.collapsed) onCollapsedChange?.(next.collapsed);
      if (next.current === label) return;
      setLabel(next.current);
      setPage(null);
      setMessage(null);
      setBody(null);
      setReplyRefresh(false);
      setServerPage(false);
      setLocalBodyError("");
      await readFolderPage(next.current, isCurrent, change ? "folder" : "unavailable");
    }, () => {});
  }
  function acceptFreshBody(messageId: string, fresh: Body) {
    setBody(fresh);
    setLocalBodyError("");
    setReplyRefresh(false);
    setStaleAttachments(previous => {
      if (!previous.has(messageId)) return previous;
      const next = new Set(previous);
      next.delete(messageId);
      return next;
    });
  }
  function refreshMessage(m: Message) {
    if (!grant.read) return;
    void run("read", () => readMailBody<Body>(invoke, { accountId: id, id: m.id }, "read"),
      fresh => acceptFreshBody(m.id, fresh));
  }
  const autoRead = useAutoRead(autoMarkRead && grant.connected && grant.modify === true && !managementSelection.ids.length, JSON.stringify([id, label]), () => {
    if (message && body?.id === message.id && page?.items.some(item => item.id === message.id && item.unread)) {
      manage({ kind: "read", read: true }, [message.id]);
    }
  });
  function select(m: Message, mode: "open" | "cache" | "download" = "open") {
    if (cacheWait.opening || (operation.current && (!refreshing || mode === "download")) ||
      (mode === "open" && body && message?.id === m.id && staleAttachments.has(m.id))) return;
    activeMessage.current = m;
    setMessage(m);setBody(null);setReplyRefresh(false);setLocalBodyError("");
    const target = { accountId: id, id: m.id };
    if (refreshing) {
      autoRead.cancel();
      void cacheWait.preview(() => readMailBody<Body>(invoke, target, "cachedBody"), setBody,
        () => setMessage(null), error => setLocalBodyError(cachedBodyFailure(error)));
      return;
    }
    autoRead.begin(m.unread);
    const mayDownload = mode === "open" ? autoDownload.begin() : undefined;
    void run("read", async isCurrent => {
      if (mode !== "download") {
        let cached: Body | null;
        try {
          const result = await cacheWait.read(readMailBody<Body>(invoke, target, "cachedBody"));
          if (result === cancelledBodyLookup) return null;
          cached = result;
        } catch (error) {
          if (isCurrent()) setLocalBodyError(cachedBodyFailure(error));
          return { body: null, fresh: false };
        }
        const canRefresh = mayDownload?.() && isCurrent();
        if (cached) {
          if (!canRefresh || !needsInlineImages(cached)) return { body: cached, fresh: false };
          // Older cached HTML may reference MIME parts that were never collected.
          return readMailBody<Body>(invoke, target, "read").then(body => ({ body, fresh: true }),
            () => ({ body: cached, fresh: false }));
        }
        if (!canRefresh) return { body: null, fresh: false };
      }
      return { body: await readMailBody<Body>(invoke, target, "read"), fresh: true };
    }, result => {
      if (!result) { setMessage(null); return; }
      if (result.fresh && result.body) acceptFreshBody(m.id, result.body);
      else setBody(result.body);
    });
  }
  function applyReadState(ids: string[], unread: boolean) {
    const remove = label === "UNREAD" && !unread;
    const update = (item: Message) => ids.includes(item.id) ? { ...item, unread } : item;
    setPage(current => current && { ...current, items: remove
      ? current.items.filter(item => !ids.includes(item.id)) : current.items.map(update) });
    if (remove && message && ids.includes(message.id)) {
      setMessage(null);
      setBody(null);
    } else setMessage(current => current && update(current));
  }
  useSearchReadChange((ref, unread) => {
    if (ref.accountId === id && "id" in ref) applyReadState([ref.id], unread);
  }, !busy && page ? { account: id, provider: "gmail", folder: label, items: page.items } : null);
  function manage(action: MailManagementAction, ids: string[]) {
    if (!grant.modify || operation.current) return;
    autoRead.cancel();
    async function readManagedPage(kind: "list" | "cachedPage") {
      const limit = activePageSize.current;
      const next = await readInboxPage<Page>(invoke, "gmail", { kind, accountId: id, label, cursor: null, limit });
      return { next, limit };
    }
    const write = action.kind === "trash" ? { kind: "trashMessages", ids }
      : {
        kind: "modifyMessages", ids,
        addLabels: action.kind === "move" ? [action.target] : action.kind === "read" && action.read === false ? ["UNREAD"] : [],
        removeLabels: action.kind === "move" ? [label] : action.kind === "archive" ? ["INBOX"] : action.read ? ["UNREAD"] : [],
      };
    void run("manage", active => reconcileMailMutation(
      ids,
      batch => invoke<MailManagementReceipt | null>({ ...write, ids: batch, accountId: id }),
      () => readManagedPage("list"),
      () => readManagedPage("cachedPage"),
      () => active() && activeLabel.current === label,
      ({ next, limit }, server) => {
        managementSelection.clear();
        window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: id }));
        if (limit !== activePageSize.current) return;
        setPage(next);
        setServerPage(server);
        setPageRecovery(null);
        const retained = next?.items.find(item => item.id === message?.id);
        setMessage(retained ?? null);
        if (!retained) setBody(null);
      },
      () => {
        if (action.kind !== "read") return false;
        applyReadState(ids, !action.read);
        managementSelection.clear(ids);
        window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: id }));
        return true;
      },
      () => {
        managementSelection.clear();
        failPage("messages");
        setMessage(null);
        setBody(null);
        setServerPage(false);
        setPageRecovery(null);
        window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: id }));
      },
    ), () => {});
  }
  const disconnected=!grant.connected;
  const connectionStatus = savedGrantUnavailable ? "Could not read the saved Gmail connection."
    : grant.needsReconnect ? "Reconnect Gmail with the permission needed for this action."
    : disconnected ? "Gmail is not connected. Local drafts are still available."
    : grant.read === false ? (grant.send ? "Gmail is connected for sending only." : "Reconnect Gmail with the permission needed for this action.")
    : grant.send ? "Gmail is connected for reading and sending." : "Gmail is connected for reading.";
  const readFromServer = serverPage && !disconnected && grant.read === true;
  const autoDownload = useAutomaticBodyDownload(autoDownloadMessageBody &&
    (serverPage || folderRefreshInterval !== undefined) && !disconnected && grant.read === true);
  const prefetch = body && message && !cacheWait.cacheOnly && readFromServer && autoDownloadMessageBody && folderRefreshInterval !== undefined && !busy
    ? nextMessage(page?.items, message, (a, b) => a.id === b.id) : undefined;
  useMailBodyPrefetch(prefetch && JSON.stringify([id, label, prefetch.id]), async current => {
    if (!prefetch || operation.current) return;
    const ref = { accountId: id, id: prefetch.id };
    const cached = await readMailBody<Body>(invoke, ref, "cachedBody");
    if (!cached && current() && !operation.current) await readMailBody(invoke, ref, "read");
  });
  const authorizationLabel = (send: boolean, label: string, modify = grant.modify === true) =>
    authorizationFailure?.send === send && authorizationFailure.modify === modify && retryableAuthorization.has(authorizationFailure.code)
      ? t("Retry Gmail sign-in") : label;
  const attachmentsNeedRefresh = message !== null && staleAttachments.has(message.id);
  const recoverPage = readFromServer && pageRecovery?.cursor === page?.nextCursor ? pageRecovery?.next : undefined;
  const authorization = !isolated && <fieldset disabled={Boolean(busy) || cacheWait.opening} tabIndex={-1} data-mail-authorization><legend>{t("Mail connection")}</legend>
      {!embedded && <p translate="no">{address}</p>}
      <p>{t(connectionStatus)}</p>
      {savedGrantUnavailable
        ? <button className="ui-button" type="button" ref={primaryAuthorization} onClick={event => retrySavedConnection(event.currentTarget)}>{t("Retry saved Gmail connection")}</button>
        : disconnected && <button className="ui-button" type="button" ref={primaryAuthorization} onClick={event => connect(false, event.currentTarget)}>{authorizationLabel(false, t("Sign in to read Gmail"))}</button>}
      {!disconnected&&<button className="ui-button" type="button" ref={primaryAuthorization} onClick={event => connect(grant.send === true, event.currentTarget)}>{authorizationLabel(grant.send === true, t("Reconnect Gmail"))}</button>}
      {!disconnected&&!grant.send&&<button className="ui-button" type="button" onClick={event => connect(true, event.currentTarget)}>{authorizationLabel(true, t("Authorize sending with Gmail"))}</button>}
      {!savedGrantUnavailable && !grant.modify && (grant.connected || Boolean(page?.items.length)) && <div>
        <p>{t("Gmail requires permission to mark, move, or trash messages.")}</p>
        <button className="ui-button" type="button" onClick={event => connect(grant.send === true, event.currentTarget, true)}>
          {authorizationLabel(grant.send === true, t("Authorize mail management"), true)}
        </button>
      </div>}
      {authorizationFailure && notice && <p role="status">{notice}</p>}
      {authorizationFailure?.code === "gmail_browser_unavailable" && openDefaultBrowserSettings && <>
        <button className="ui-button ui-button--secondary" type="button" onClick={() => void recoverDefaultBrowser()}>
          {t("Open Windows Default Apps")}
        </button>
        {browserSettingsUnavailable && <p role="alert">
          {t("Could not open Windows Default Apps. Open Settings, then Apps and Default apps, to choose a web browser.")}
        </p>}
      </>}
      <details ref={clientSettings}>
        <summary>{t("Gmail OAuth client settings")}</summary>
        <p>{t("Enter the Desktop app client credentials from Google Cloud. They are saved in this device's credential store.")}</p>
        <form onSubmit={event => {
          event.preventDefault();
          void run("configureClient", () => invoke<Grant>({
            kind: "configureClient", accountId: id, clientId: clientId.trim(), clientSecret,
          }), result => {
            setClientId("");
            setClientSecret("");
            setSavedGrantUnavailable(false);
            saveGrant(result);
            setNotice(t("Gmail client settings saved. Sign in to authorize this account."));
          });
        }}>
          <label>{t("Google OAuth client ID")} <input ref={clientIdInput} className="ui-input" value={clientId} onChange={event => setClientId(event.target.value)} autoComplete="off" required /></label>
          <label>{t("Google OAuth client secret")} <input className="ui-input" type="password" value={clientSecret} onChange={event => setClientSecret(event.target.value)} autoComplete="new-password" required /></label>
          <button className="ui-button" type="submit">{t("Save Gmail client settings")}</button>
        </form>
        <button className="ui-button" type="button" onClick={() => void removeSavedClientSettings()}>{t("Remove Gmail client settings")}</button>
      </details>
      <MailDisconnect connected={!disconnected} label={t("Disconnect Gmail")} prompt={t("Disconnect Gmail on this device? Saved drafts will remain.")}
        disconnect={clear=>run("disconnect",()=>invoke<{revoked:boolean; directoryGeneration?: number | null}>({kind:"disconnect",accountId:id,clearCache:clear}),r=>{
          saveGrant(none);
          if(clear){setServerPage(false);if (onDirectoryCleared) onDirectoryCleared(r.directoryGeneration); else setLabel("INBOX");setLabels([]);setCachedLabelsFailed(false);setPage(null);setMessage(null);setBody(null);setStaleAttachments(new Set());window.dispatchEvent(new CustomEvent("studio-mail-cache-cleared",{detail:id}))}
          setNotice(t(r.revoked?"Gmail disconnected.":"Disconnected on this device. Review Google account permissions to confirm revocation."))
        })}/>
    </fieldset>;
  return <section className={embedded ? "mail-embedded-inbox" : undefined} aria-label={embedded ? undefined : t("Gmail inbox")}>
    {!embedded && authorization}
    {busy==="connect"&&<div role="status"><p>{t("Complete authorization in your browser. No email will be sent.")}</p><button className="ui-button" type="button" ref={cancelOperation} onClick={()=>void cancel()}>{t("Cancel sign-in")}</button></div>}
    {busy === "refresh" && <div role="status">
      <button className="ui-button" type="button" ref={cancelOperation} onClick={() => void cancel()}>{t("Cancel Gmail refresh")}</button>
    </div>}
    <fieldset className="mail-inbox-frame" disabled={readerBusy || (refreshing && !page)}>
      {cacheWait.notice}
      <MailInboxLayout
        onLeaveReader={() => { autoRead.cancel(); autoDownload.cancel(); }}
        layout={readingLayout}
        directoryKey={label}
        header={<MailListActions name={label === "INBOX" ? t("Inbox") : labels.find(item => item.id === label)?.name ?? label}
          refreshRef={refreshButton} cached={!grant.read} refreshing={busy === "refresh" || busy === "background-sync" || busy === "list"}
          refresh={origin => void load(navigator.onLine && grant.read === true, null, label, false, origin)} />}
        directory={<MailboxDirectory key={id} collapsedBranches={collapsedBranches} onCollapsedChange={onCollapsedChange} provider="gmail" label={t("Gmail label")} directories={labels} current={label} onSelect={id => {
          if (cacheWait.opening) {
            cacheWait.abandon();
            setMessage(null);
          }
          onOpenFolder?.();
          void load(false, null, id).then(ok => { if (ok && id === label) refreshFolderNow(); });
        }} keepCurrent={Boolean(page || localRead) || cachedLabelsFailed} disabled={Boolean(busy) && busy !== "background-sync"} unreadCount={loadedUnreadCount(page?.items)}>
          <MailFolderEditor gmail rows={labels} sample={isolated} refreshAvailable={Boolean(isolated || grant.read)} save={refreshLabels} />
          <button className="ui-button" type="button" disabled={!grant.read && !isolated} data-keep-function-area-open onClick={() => void refreshLabels()}>{t("Refresh Gmail labels")}</button>
          {cachedLabelsFailed && <>
            <p role="status">{t("Could not read saved Gmail labels.")}</p>
            <button className="ui-button" type="button" data-keep-function-area-open onClick={retryCachedLabels}>{t("Retry saved Gmail labels")}</button>
          </>}
        </MailboxDirectory>}
        messages={openReader => <>
          {page?<>
            {list.controls(managementSelection.selectAll)}
            <MailMessageActions batch ids={managementSelection.ids} onAction={manage} {...manageOptions} disabled={refreshing || manageOptions.disabled} />
            <ul className="mail-inbox-list">{list.visible.map(m=><li className="mail-message-row" key={m.id}>
              <MailMessageCheckbox subject={m.subject} {...managementSelection.checkbox(m.id)} />
              <button className="ui-button" type="button" aria-pressed={message?.id===m.id} onClick={event => { openReader(event.currentTarget); select(m); }}>
                <MailMessageListHeading details={gmailHeader(m)} unread={m.unread} snippet={showMessageSnippet ? m.snippet : undefined}
                  hasAttachments={list.hasFiles(m)} />
              </button>
              <MailStar disabled={refreshing} message={{ accountId: id, id: m.id }} starred={m.starred} subject={m.subject} />
            </li>)}</ul>
            {page.nextCursor && <button disabled={refreshing} className="ui-button" type="button" onClick={event => {
              if (recoverPage === "refresh") load(true, null, label, false, event.currentTarget);
              else load(readFromServer && recoverPage !== "cache", page.nextCursor, label, true, event.currentTarget);
            }}>{t(recoverPage === "refresh" ? "Refresh this Gmail label" :
              recoverPage === "cache" ? "Load older saved messages" : "Load older messages")}</button>}
          </>:<MailFolderPlaceholder state={localRead}
            retry={reason => void run("labels", isCurrent => readFolderPage(label, isCurrent, reason), () => {})} />}
        </>}
        reader={message && <MailInboxReader refreshing={refreshing} failure={bodyError}
          retry={!body && localBodyError ? () => select(message,"cache") : undefined}
          header={<MailMessageHeader unread={page?.items.find(item => item.id === message.id)?.unread} details={gmailHeader(message, body)} />}>
             <MailStar message={{ accountId: id, id: message.id }} starred={page?.items.find(item => item.id === message.id)?.starred} subject={message.subject} />
             <MailMessageActions ids={[message.id]} unread={message.unread} onAction={manage} {...manageOptions} />
            {body?<>
              <MailAttachments key={message.id} items={body.attachments} invoke={attachmentInvoke} message={{accountId:id,id:message.id}} messageTitle={message.subject}
                origin={{ address, directory: label === "INBOX" ? label : labels.find(item => item.id === label)?.name, sender: message.from }}
                canDownload={!disconnected && grant.read === true} stale={attachmentsNeedRefresh}
                onReauthorize={() => onGrantLost("connection")} onStale={() => {
                  if (activeBody.current === body) setStaleAttachments(previous => new Set(previous).add(message.id));
                }}/>
              <MailBody key={`body-${body.id}`} observe={autoRead.observe} text={body.plainText} html={body.html} inlineImages={body.inlineImages} account={id}/>
              {Boolean(body.attachments?.length) && <MailAttachmentReturn />}
              {attachmentsNeedRefresh && <>
                <p role="status">{t("The message changed. Refresh it before downloading attachments.")}</p>
                <button className="ui-button" type="button" disabled={!grant.read} onClick={() => refreshMessage(message)}>{t("Refresh message for attachments")}</button>
              </>}
            </>:!bodyError&&!readerBusy&&<p>{t("This message is not available offline. Download it explicitly to read it.")}</p>}
            {!body&&!replyRefresh&&!localBodyError&&<button className="ui-button" type="button" disabled={!grant.read} onClick={()=>select(message,"download")}>{t("Download message body")}</button>}
             {onReply && <MailDraftActions key={JSON.stringify([id, message.id, body?.attachments, attachmentsNeedRefresh])}
               files={attachmentsNeedRefresh ? undefined : body?.attachments} disabled={draftBusy} forward={files => {
               void run("forward", active => onReply(id, () => forwardMessage(invoke, { accountId: id, id: message.id }, files), active), () => {});
             }}>
               <MailDraftActionButton action="reply" disabled={draftBusy} onClick={()=>{
                 setReplyRefresh(false);
                 void run("reply",active=>onReply(id,()=>invoke<Draft>({kind:"replyDraft",accountId:id,id:message.id}),active),()=>{});
               }} />
             </MailDraftActions>}
             {typeof feedback !== "string" && "draft" in feedback && <MailDraftWarning message={feedback.draft} />}
            {replyRefresh&&<button className="ui-button" type="button" disabled={!grant.read} onClick={() => refreshMessage(message)}>{t("Refresh message to reply")}</button>}
        </MailInboxReader>}
      />
      {!authorizationFailure && notice && <p role="status">{notice}</p>}
    </fieldset>
    {embedded && authorization}
  </section>
}
