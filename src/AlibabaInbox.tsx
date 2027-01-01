import { MailFolderEditor } from "./MailFolderEditor";
import { type InboxFeedback, MailFolderPlaceholder, useFolderPage } from "./MailFolderPage";
import { readInboxPage } from "./mail-inbox-page";
import { readMailDirectory } from "./mail-directory-read";
import { changeFolder, type FolderChange, UnconfirmedFolderChange } from "./mail-folder-change";
import { MailStar } from "./MailStars";
import { useMailBodyPrefetch } from "./mail-body-prefetch";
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
import { type MailHeaderFields, MailMessageHeader, MailMessageListHeading } from "./MailMessageHeader";
import { useMailListFilters } from "./use-mail-list-filters";
import { type DirectoryEntry, directoryAfterChange, loadedUnreadCount, MailboxDirectory, MailInboxLayout, MailInboxReader, type MailReadingLayout } from "./MailInboxLayout";
import type { MailConnection } from "./MailAccountManagement";
import {MailDisconnect} from "./MailDisconnect";
import { forwardMessage, MailDraftActions, MailDraftWarning, MailMessageActions, MailMessageCheckbox, type MailManagementAction, type MailManagementReceipt, mailManagementError, reconcileMailMutation, useMailMessageSelection } from "./MailMessageActions";
import {useCallback,useEffect,useRef,useState} from "react";
import {t} from "@zicode/studio-sdk";
import type {Draft,Invoke} from "./index";

export type MessageRef={folder?:string;uidValidity:number,uid:number};
type Cursor={folder?:string;uidValidity:number,before:number};
type Summary=MailHeaderFields & {uid:number,subject:string,sender:string,senderName?:string,replyTo:string,headerLimited?:boolean,unread?:boolean,starred?:boolean,snippet?:string,hasAttachments?:boolean};
type Page={pending?:boolean;uidValidity:number,messages:Summary[],next:Cursor|null};
type Body={summary:Summary,text:string,html?:string|null;inlineImages?: InlineMailImage[];bodyLimited?:boolean;attachments?:Attachment[]};
type Folder = DirectoryEntry & { moveSupported?: boolean };

function specialFolder(folders: Folder[], role: "archive" | "trash") {
  const matches = folders.filter(item => item.specialUse === role);
  if (matches.length === 1) return matches[0].id;
  if (matches.length || role === "trash") return undefined;
  // Some servers omit SPECIAL-USE for their default Archive folder.
  const names = ["archive", t("Archive", "zh-CN")];
  const named = folders.filter(item => !item.specialUse && names.includes(item.name.toLowerCase()));
  return named.length === 1 ? named[0].id : undefined;
}

function alibabaHeader(summary: Summary, body?: Summary) {
  const current = body?.uid === summary.uid ? body : undefined;
  return {
    subject: summary.subject || current?.subject,
    sender: summary.sender || current?.sender,
    senderName: summary.senderName || current?.senderName,
    sentAtMs: summary.sentAtMs ?? current?.sentAtMs,
    to: summary.to || current?.to,
    cc: summary.cc || current?.cc,
  };
}
type CredentialStatus = { configured: boolean; enabled: boolean };
export type AlibabaActivity = "blocking" | "offline-body" | "background-sync" | null;

const mailErrorCode = (error: unknown) => String(error).replace(/^Error:\s*/, "");
const imapAvailabilityErrors = new Set([
  "mail_connect",
  "mail_tls",
  "mail_protocol",
  "mail_inbox_unavailable",
  "mail_list_failed",
]);
const localCredentialErrors = new Set(["mail_password_missing", "mail_credentials_disabled", "mail_vault_unavailable"]);
export function mailError(error:unknown) {
  const code=mailErrorCode(error);
  const messages:Record<string,string>={
    mail_client_password_or_admin_policy:"Sign-in was refused. Check the client password and your administrator’s IMAP permissions.",
    mail_credentials_disabled:"System credentials are disabled in this profile.",
    mail_password_missing:"Save an Alibaba Mail client password first.",
    mail_vault_unavailable:"Windows credential storage is unavailable.",
    mail_tls:"The mail server certificate could not be verified.",
    mail_cache_empty:"This message is not available offline. Download it explicitly to read it.",
    mail_message_too_large:"This message exceeds the 4 MiB reading limit.",
    mail_header_too_large:"This message header is too large to display.",
    mail_inbox_changed:"The inbox changed. Refresh it before continuing.",
    mail_draft_changed:"The saved draft changed. Reload it before sending.",
    mail_invalid_recipient:"Enter one valid recipient, then save the draft.",
    mail_invalid_draft:"Check the draft and save it before sending.",
    mail_account_not_found:"This mail account is no longer available.",
    mail_invalid_reply:"This message has no usable reply address.",
    mail_invalid_folder:"The destination folder is unavailable. Refresh the folder list and choose a folder.",
    mail_move_unsupported:"The IMAP server does not advertise message moves.",
    mail_trash_unavailable:"The IMAP server has not declared an available Trash folder.",
    mail_move_uncertain:"The move may be incomplete. Check both folders before trying again.",
    mail_management_failed:"The mail action could not be confirmed. Check the refreshed list before retrying.",
    mail_connect:"Could not connect to the mail server. Your local data is unchanged.",
    mail_draft_unconfirmed: unconfirmedDraft,
    mail_directory_invalid: "The folder list could not be verified. Refresh it again.",
    mail_body_invalid: unverifiableMessage,
    mail_page_invalid: "Could not verify the message list. Try again.",
    mail_storage:"Could not access local mail data.",
  };
  return t(messages[code]??"Mail operation failed. Check the account and try again.");
}
export function AlibabaInbox({autoMarkRead = false, address, id,folder,setFolder,invoke,discard,onReply,onConfigured,onBusy,draftBusy = false,readRejected = false,onReadRejection,autoDownloadMessageBody = true,pageSize=20,showMessageSnippet=true,collapsedBranches,onCollapsedChange,onDirectoryCleared,embedded,isolated,readingLayout,onOpenFolder,folderRefreshInterval}:{
  autoMarkRead?: boolean;
  address?:string;id:string;folder:string;setFolder:(id:string,collapsed?:readonly string[])=>void;invoke:Invoke;discard:()=>boolean|Promise<boolean>;draftBusy?:boolean;
  onReply:(draft:Draft)=>void;onConfigured:(configured?:boolean,passwordChanged?:boolean,connection?:MailConnection)=>void;onBusy:(activity:AlibabaActivity)=>void;
  readRejected?:boolean;onReadRejection?:(rejected:boolean)=>void;autoDownloadMessageBody?:boolean;
  pageSize?: number; showMessageSnippet?: boolean;
  collapsedBranches?: readonly string[]; onCollapsedChange?: (collapsed: readonly string[]) => void;
  onDirectoryCleared?: (generation?: number | null) => void;
  embedded?: boolean;
  isolated?: boolean;
  readingLayout?: MailReadingLayout;
  onOpenFolder?: () => void;
  folderRefreshInterval?: FolderRefreshInterval;
}) {
  const [folders,setFolders]=useState<Folder[]>([]);
  const [savedFoldersState, setSavedFoldersState] = useState<"failed" | "empty" | null>(null);
  const applySavedFolders = useCallback((items: Folder[] | null) => {
    if (items === null) {
      setSavedFoldersState("failed");
      return;
    }
    setFolders(items);
    setSavedFoldersState(items.some(item => item.id !== "INBOX") ? null : "empty");
  }, []);
  const [configured,setConfigured]=useState(false),[enabled,setEnabled]=useState(false),[secret,setSecret]=useState("");
  const canReadFromServer = configured && !readRejected;
  const [credentialPending, setCredentialPending] = useState(true);
  const [credentialError, setCredentialError] = useState("");
  const { page, setPage, localRead, failPage, readFolderPage } = useFolderPage<Page>(invoke, id, "imap", pageSize);
  const [body,setBody]=useState<Body|null>(null),[selected,setSelected]=useState<MessageRef|null>(null);
  const [attachmentRefresh, setAttachmentRefresh] = useState<MessageRef | null>(null);
  const list = useMailListFilters(page?.messages, [id, folder], row =>
    selected?.uidValidity === page?.uidValidity && (selected?.folder ?? "INBOX") === folder &&
    body?.summary?.uid === row.uid && body.attachments?.length ? true : row.hasAttachments);
  const managementSelection = useMailMessageSelection(
    JSON.stringify([id, folder, page?.uidValidity, list.unread, list.attachments]), list.visible.map(item => item.uid),
  );
  const archive = specialFolder(folders, "archive");
  const trash = specialFolder(folders, "trash");
  const moveSupport = folders.find(item => typeof item.moveSupported === "boolean")?.moveSupported;
  const trashChoices = moveSupport && !trash ? folders.filter(item =>
    item.id !== folder && item.id !== "INBOX" && (!item.specialUse || item.specialUse === "trash")) : undefined;
  const manageOptions = {
    scope: managementSelection.scope,
    confirmingTrash: managementSelection.confirmingTrash,
    sample: page ? {
      message: (uid: number) => ({ accountId: id, folder, uidValidity: page.uidValidity, uid }),
      clear: managementSelection.clear,
    } : undefined,
    disabled: !canReadFromServer,
    archive: moveSupport === true && Boolean(archive && archive !== folder),
    trash: moveSupport === true && Boolean(trash && trash !== folder),
    trashChoices,
    trashReason: !canReadFromServer ? t("Mail connection")
      : moveSupport === undefined ? t("Refresh folder list")
      : !moveSupport ? mailError("mail_move_unsupported")
      : !trash && !trashChoices?.length ? mailError("mail_trash_unavailable") : undefined,
    targets: moveSupport === true
      ? (folders.some(item => item.id === "INBOX") ? folders : [{ id: "INBOX", name: t("Inbox") }, ...folders])
        .filter(item => item.id !== folder && item.specialUse !== "trash")
      : [],
  };
  const [localBodyError, setLocalBodyError] = useState("");
  const [online,setOnline]=useState(false),[error,setError]=useState<InboxFeedback>("");
  const [useCachedInbox, setUseCachedInbox] = useState(false);
  const [catchUpInterrupted, setCatchUpInterrupted] = useState(false);
  const [activity, setActivity] = useState<AlibabaActivity>("blocking");
  const cacheWait = useInboxBodyWait<Body>(invoke, id, folder);
  const refreshing = activity === "background-sync";
  const busy = activity !== null;
  const bodyError = typeof error !== "string" && "body" in error ? error.body : localBodyError;
  const readerBusy = cacheWait.opening || (busy && !refreshing);
  const [refreshingList, setRefreshingList] = useState(false);
  const live=useRef(false),lock=useRef(false),generation=useRef(0),onConfig=useRef(onConfigured);
  const activeFolder = useRef(folder);
  const cachedNavigation = useRef(0);
  const activePageSize = useRef(pageSize);
  activePageSize.current = pageSize;
  const activeMessage = useRef(selected);
  activeFolder.current = folder;
  activeMessage.current = selected;
  onConfig.current=onConfigured;
  const applyCredentialStatus = useCallback((status: CredentialStatus | null, error = "") => {
    const configured = status?.configured ?? false;
    setConfigured(configured);
    setEnabled(status?.enabled ?? false);
    setCredentialError(error);
    const connection = status ? !status.enabled ? "disabled" : configured ? "password-saved" : "not-authorized"
      : error ? "unavailable" : "checking";
    onConfig.current(status ? configured : undefined, false, connection);
  }, []);
  const checkCredentialStatus = useCallback(async (epoch: number) => {
    const isCurrent = () => live.current && generation.current === epoch;
    setCredentialPending(true);
    try {
      const status = await invoke<CredentialStatus>({kind: "credentialStatus", accountId: id});
      if (isCurrent()) applyCredentialStatus(status);
    } catch (error) {
      if (isCurrent()) applyCredentialStatus(null, mailError(error));
    } finally {
      if (isCurrent()) setCredentialPending(false);
    }
  }, [id, invoke, applyCredentialStatus]);
  function markLocalCredentialUnavailable(code: string) {
    applyCredentialStatus({configured: false, enabled: code === "mail_password_missing"}, mailError(code));
    setOnline(false);
  }
  useEffect(()=>{onBusy(activity);return()=>onBusy(null)},[activity,onBusy]);
  const req=<T,>(kind:string,args:Record<string,unknown>={})=>invoke<T>({kind,accountId:id,...args});
  useEffect(()=>{live.current=true;const epoch=++generation.current;lock.current=true;setActivity("blocking");setSavedFoldersState(null);
    setPage(null);setBody(null);setSelected(null);setFolders([]);setOnline(false);setError("");
    applyCredentialStatus(null);
    void checkCredentialStatus(epoch);
    const savedFolder = activeFolder.current;
    const limit = activePageSize.current;
    const readCachedPage = (directory: string) => readInboxPage<Page>(invoke, "imap", {
      kind: "cachedPage", accountId: id, limit,
      ...(directory === "INBOX" ? {} : { folder: directory }),
    });
    const isCurrent = () => live.current && generation.current === epoch;
    void(async()=>{try{
      const [inbox,directory]=await Promise.allSettled([
        readCachedPage(savedFolder),
        readMailDirectory(invoke, id, "cachedFolders")]);
      if (!isCurrent()) return;
      if (directory.status === "fulfilled") applySavedFolders(directory.value);
      else setSavedFoldersState("failed");
      const expiredFolder = savedFolder !== "INBOX" && directory.status === "fulfilled" &&
        Array.isArray(directory.value) && !directory.value.some(item => item.id === savedFolder) &&
        (inbox.status === "fulfilled" ? !inbox.value : mailErrorCode(inbox.reason) === "mail_cache_empty");
      if (expiredFolder) {
        setFolder("INBOX");
        try {
          const restoredInbox = await readCachedPage("INBOX");
          if (isCurrent()) setPage(restoredInbox);
        } catch (error) {
          if (isCurrent() && mailErrorCode(error) !== "mail_cache_empty") failPage();
        }
      } else if (inbox.status === "fulfilled") setPage(inbox.value);
      else if (mailErrorCode(inbox.reason) !== "mail_cache_empty") failPage();
    }finally{if(isCurrent()){lock.current=false;setActivity(null)}}})();
    return()=>{live.current=false;generation.current++}
  },[id,invoke,applyCredentialStatus,applySavedFolders,checkCredentialStatus,setFolder,setPage,failPage]);
  async function run<T>(
    work:(isCurrent:()=>boolean)=>Promise<T>, apply:(value:T)=>void,
    { reportError, scopeCurrent, activity = "blocking", readError = false }: {
      reportError?:(message:string)=>void; scopeCurrent?:()=>boolean; activity?: NonNullable<AlibabaActivity>; readError?: boolean;
    } = {},
  ) {
    if(lock.current)return false;lock.current=true;setActivity(activity);
    if (!reportError) setError("");
    const epoch=generation.current;
    const isCurrent = () => live.current && epoch === generation.current && (scopeCurrent?.() ?? true);
    try {
      const value = await work(isCurrent);
      if (!isCurrent()) return false;
      apply(value);
      return true;
    } catch (error) {
      if (error instanceof UnconfirmedFolderChange) return false;
      if (isCurrent()) {
        if (readError) {
          const code = mailErrorCode(error);
          if (localCredentialErrors.has(code)) {
            markLocalCredentialUnavailable(code);
            return false;
          }
          if (code === "mail_client_password_or_admin_policy") onReadRejection?.(true);
          if (imapAvailabilityErrors.has(code)) setUseCachedInbox(true);
        }
        if (readError && mailErrorCode(error) === "mail_body_invalid") setError({ body: unverifiableMessage });
        else if (mailErrorCode(error) === "mail_draft_unconfirmed") setError({ draft: mailError(error) });
        else (reportError ?? setError)(mailManagementError(error, mailError));
      }
      return false;
    }
    finally{if(live.current&&epoch===generation.current){lock.current=false;setActivity(null)}}
  }
  function load(network:boolean,cursor:Cursor|null=null,target=folder,automatic?:()=>boolean){
    const args={limit:pageSize,...(target==="INBOX"?{}:{folder:target})};
    let fallback = "";
    async function cachedFirstPage() {
      try {
        return await readInboxPage<Page>(invoke, "imap", { kind: "cachedPage", accountId: id, cursor: null, ...args });
      } catch (error) {
        if (mailErrorCode(error) === "mail_cache_empty") return null;
        throw error;
      }
    }
    const navigation = cachedNavigation.current;
    const work = async (isCurrent: () => boolean) => {
      if (!network && !cursor) return {page:await cachedFirstPage(),append:false,interrupted:null};
      let synced: Page;
      try {
        const result = await readInboxPage<Page>(invoke, "imap", { kind: network ? "sync" : "cachedPage", accountId: id, cursor, ...args });
        if (!result) throw Error("mail_page_invalid");
        synced = result;
      } catch (error) {
        const code = mailErrorCode(error);
        if (network && !cursor && !page && imapAvailabilityErrors.has(code) && isCurrent()) {
          const saved = await cachedFirstPage().catch(() => null);
          if (saved && isCurrent()) {
            fallback = mailError(error);
            return {page:saved,append:false,interrupted:null};
          }
        }
        if (network || !cursor || code !== "mail_inbox_changed" || !isCurrent()) throw error;
        return {page:await cachedFirstPage(),append:false,interrupted:null};
      }
      let pending=network&&!cursor&&synced.pending;
      try {
        while(pending&&isCurrent())pending=await req<boolean>("catchUp",args);
      } catch (error) {
        const code = mailErrorCode(error);
        if (code !== "mail_client_password_or_admin_policy" && !imapAvailabilityErrors.has(code) && !localCredentialErrors.has(code)) throw error;
        // The initial sync page is already committed. The older-mail gap is saved for the next refresh.
        return {page:synced,append:false,interrupted:code};
      }
      return {page:synced,append:cursor !== null && cursor.uidValidity === synced.uidValidity,interrupted:null};
    };
    const apply = ({page:p,append,interrupted}: Awaited<ReturnType<typeof work>>) => {
      if (target !== folder) setFolder(target);
      if (target !== folder || (network && !interrupted)) {
        setUseCachedInbox(false);
      } else if (!network && online && cursor) {
        setUseCachedInbox(true);
      }
      if (!append) setCatchUpInterrupted(Boolean(interrupted));
      const messages = automatic && online && !useCachedInbox && page && p?.next && page.uidValidity === p.uidValidity && page.messages.length > pageSize
        ? retainLoadedMessages(p.messages, page.messages, row => row.uid) : null;
      const refreshed = messages && page && p ? { ...p, messages, next: page.next } : p;
      const selected = activeMessage.current;
      const keepReading = (network || !cursor) && target === folder && selected && refreshed &&
        (selected.folder ?? "INBOX") === target && selected.uidValidity === refreshed.uidValidity &&
        refreshed.messages.some(message => message.uid === selected.uid);
      if ((!append || !p) && !keepReading) {
        cacheWait.abandon();
        setSelected(null);
        setBody(null);
        setAttachmentRefresh(null);
        setLocalBodyError("");
      }
      if (!p) {
        setPage(null);
        setOnline(false);
        return;
      }
      setPage(old=>append&&old&&old.uidValidity===p.uidValidity?{...p,messages:[...old.messages,...p.messages.filter(n=>!old.messages.some(m=>m.uid===n.uid))]}:refreshed);
      setOnline(network && !fallback);
      if (fallback) setError(fallback);
      else if (network) {
        if (interrupted && localCredentialErrors.has(interrupted)) markLocalCredentialUnavailable(interrupted);
        else onReadRejection?.(interrupted === "mail_client_password_or_admin_policy");
        window.dispatchEvent(new CustomEvent("studio-mail-cache-updated",{detail:id}));
      }
    };
    // Cache navigation may proceed while the server finishes the previous folder.
    if (!network && !cursor && target !== folder && activity === "background-sync") {
      const request = ++cachedNavigation.current;
      const generationAtRequest = generation.current;
      const isCurrent = () => live.current && generation.current === generationAtRequest && cachedNavigation.current === request;
      return work(isCurrent).then(result => {
        if (!isCurrent()) return false;
        setError("");
        apply(result);
        return true;
      }, error => {
        if (isCurrent()) setError(mailError(error));
        return false;
      });
    }
    return run(work, apply, { scopeCurrent: () => activeFolder.current === folder &&
      (automatic ? automatic() && cachedNavigation.current === navigation : true), readError: network,
      activity: automatic ? "background-sync" : "blocking" });
  }
  const refreshFolderNow = useMailboxRefresh(JSON.stringify([id, folder]),
    canReadFromServer && enabled && !credentialPending ? folderRefreshInterval : undefined, busy || cacheWait.opening,
    isCurrent => load(true, null, folder, isCurrent));
  function retrySavedFolders() {
    void run(() => readMailDirectory(invoke, id, "cachedFolders"), applySavedFolders, { reportError: () => setSavedFoldersState("failed") });
  }
  function refreshFolders(revision?: string, change?: FolderChange) {
    return run(async isCurrent => {
      const { rows, moved } = revision && change ? await changeFolder<Folder>(invoke, id, revision, change, folders)
        : { rows: await readMailDirectory(invoke, id, "folders"), moved: undefined };
      if (!isCurrent()) return;
      applySavedFolders(rows);
      window.dispatchEvent(new CustomEvent("studio-mail-directory-updated", { detail: id }));
      const next = directoryAfterChange(rows, "imap", folder, collapsedBranches, moved);
      if (next.current === folder) {
        if (next.collapsed) onCollapsedChange?.(next.collapsed);
        return;
      }
      setFolder(next.current, next.collapsed);
      setUseCachedInbox(false);
      setPage(null);
      setSelected(null);
      setBody(null);
      setAttachmentRefresh(null);
      setLocalBodyError("");
      setCatchUpInterrupted(false);
      setOnline(false);
      await readFolderPage(next.current, isCurrent, change ? "folder" : "unavailable");
    }, () => {}, { readError: true });
  }
  const autoDownload = useAutomaticBodyDownload(autoDownloadMessageBody &&
    (online || folderRefreshInterval !== undefined) && canReadFromServer && !useCachedInbox);
  const cachedBody = (ref: MessageRef) => readMailBody<Body>(invoke, { accountId: id, ...ref }, "cachedBody");
  const downloadBody = (ref: MessageRef) => readMailBody<Body>(invoke, { accountId: id, ...ref }, "read");
  function pick(m: Summary) {
    // Opening the same cached body would bring back the rejected attachment metadata.
    if (!page || (attachmentRefresh === selected && selected?.uid === m.uid && selected.uidValidity === page.uidValidity)) return;
    readCached({ ...(folder === "INBOX" ? {} : { folder }), uidValidity: page.uidValidity, uid: m.uid },
      refreshing ? undefined : autoDownload.begin());
  }
  function readCached(ref: MessageRef, mayDownload?: () => boolean) {
    if (cacheWait.opening || (lock.current && !refreshing) || ref.uidValidity !== page?.uidValidity || (ref.folder ?? "INBOX") !== folder ||
        !page.messages.some(item => item.uid === ref.uid)) return;
    if (refreshing) autoRead.cancel();
    else autoRead.begin(page.messages.find(item => item.uid === ref.uid)?.unread);
    activeMessage.current = ref;
    setSelected(ref);
    setBody(null);
    setAttachmentRefresh(null);
    setLocalBodyError("");
    if (refreshing) {
      void cacheWait.preview(() => cachedBody(ref), setBody,
        () => setSelected(null), error => setLocalBodyError(cachedBodyFailure(error)));
      return;
    }
    void run(async isCurrent => {
      try {
        const cached = await cacheWait.read(cachedBody(ref));
        if (cached === cancelledBodyLookup) return cached;
        if (cached && mayDownload?.() && isCurrent() && needsInlineImages(cached)) return downloadBody(ref).catch(() => cached);
        return cached;
      } catch (error) {
        if (String(error).replace(/^Error:\s*/, "") === "mail_cache_empty") {
          return mayDownload?.() && isCurrent() ? downloadBody(ref) : null;
        }
        if (isCurrent()) setLocalBodyError(cachedBodyFailure(error));
        return null;
      }
    }, result => {
      if (result === cancelledBodyLookup) setSelected(null);
      else setBody(result);
    }, { activity: mayDownload ? "blocking" : "offline-body", readError: Boolean(mayDownload) });
  }
  const prefetchIndex = body && selected && page && !cacheWait.cacheOnly && online && canReadFromServer && !useCachedInbox &&
    autoDownloadMessageBody && folderRefreshInterval !== undefined && !busy
    ? page.messages.findIndex(item => item.uid === selected.uid) : -1;
  const prefetch = prefetchIndex >= 0 && page?.messages[prefetchIndex + 1];
  useMailBodyPrefetch(prefetch && page ? JSON.stringify([id, folder, page.uidValidity, prefetch.uid]) : undefined, async current => {
    if (!prefetch || !page || lock.current) return;
    const ref = { ...(folder === "INBOX" ? {} : { folder }), uidValidity: page.uidValidity, uid: prefetch.uid };
    try { await cachedBody(ref); }
    catch (error) {
      if (mailErrorCode(error) === "mail_cache_empty" && current() && !lock.current) await downloadBody(ref);
    }
  });
  function createDraft(kind: "replyDraft" | "forwardDraft", target: MessageRef, files?: Attachment[]) {
    void run(async active => {
      if (!await discard() || !active()) return;
      const draft = kind === "forwardDraft" ? await forwardMessage(invoke, { accountId: id, ...target }, files)
        : await req<Draft>(kind, target);
      if (active()) onReply(draft);
    }, () => {}, { scopeCurrent: () => activeFolder.current === folder && activeMessage.current === target });
  }
  function refreshMessageAttachments(ref: MessageRef) {
    if (!canReadFromServer || attachmentRefresh !== ref) return;
    void run(() => downloadBody(ref), fresh => {
      setBody(fresh);
      setAttachmentRefresh(null);
    }, { scopeCurrent: () => activeMessage.current === ref, readError: true });
  }
  useEffect(() => {
    if (!body?.attachments?.length || !selected || (selected.folder ?? "INBOX") !== folder) return;
    setPage(current => current?.uidValidity === selected.uidValidity ? {
      ...current,
      messages: current.messages.map(item => item.uid === selected.uid ? { ...item, hasAttachments: true } : item),
    } : current);
  }, [body, folder, selected, setPage]);
  function applyReadState(uidValidity: number, uids: number[], unread: boolean) {
    setPage(current => current && current.uidValidity === uidValidity ? {
      ...current, messages: current.messages.map(item => uids.includes(item.uid) ? { ...item, unread } : item),
    } : current);
  }
  useSearchReadChange((ref, unread) => {
    if (ref.accountId !== id || !("uid" in ref) || (ref.folder ?? "INBOX") !== folder) return;
    applyReadState(ref.uidValidity, [ref.uid], unread);
  }, !busy && page ? { account: id, provider: "alibaba", folder, epoch: page.uidValidity, items: page.messages } : null);
  function manage(action: MailManagementAction, uids: number[]) {
    if (!page || !canReadFromServer || lock.current) return;
    autoRead.cancel();
    const target = { folder, uidValidity: page.uidValidity };
    const destination = action.kind === "move" ? action.target : archive;
    if (action.kind !== "read" && (moveSupport !== true || (action.kind === "trash" ? !trash : !destination))) return;
    async function readManagedPage(kind: "sync" | "cachedPage") {
      const limit = activePageSize.current;
      const next = await readInboxPage<Page>(invoke, "imap", { kind, accountId: id, folder, limit, cursor: null }).catch(reason => {
        if (kind === "cachedPage" && mailErrorCode(reason) === "mail_cache_empty") return null;
        throw reason;
      });
      return { next, limit };
    }
    const scopeCurrent = () => activeFolder.current === folder;
    void run(active => reconcileMailMutation(
      uids,
      batch => action.kind === "read" ? req<MailManagementReceipt | null>("setRead", { ...target, uids: batch, read: action.read })
        : action.kind === "trash" ? req<MailManagementReceipt | null>("trashMessages", { ...target, uids: batch })
        : req<MailManagementReceipt | null>("moveMessages", { ...target, uids: batch, targetFolder: destination }),
      () => readManagedPage("sync"),
      () => readManagedPage("cachedPage"),
      active,
      ({ next, limit }, server) => {
        managementSelection.clear();
        window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: id }));
        if (limit !== activePageSize.current) return;
        setPage(next);
        setOnline(server);
        if (!next || next.uidValidity !== selected?.uidValidity || !next.messages.some(item => item.uid === selected?.uid)) {
          setSelected(null);
          setBody(null);
          setAttachmentRefresh(null);
          setLocalBodyError("");
        }
      },
      () => {
        if (action.kind !== "read") return false;
        applyReadState(target.uidValidity, uids, !action.read);
        managementSelection.clear(uids);
        window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: id }));
        return true;
      },
      () => {
        managementSelection.clear();
        failPage("messages");
        setSelected(null);
        setBody(null);
        setAttachmentRefresh(null);
        setLocalBodyError("");
        setOnline(false);
        window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: id }));
      },
    ), () => {}, { scopeCurrent, readError: true });
  }
  const chosen=selected && (selected.folder ?? "INBOX") === folder && selected.uidValidity === page?.uidValidity
    ? page.messages.find(m=>m.uid===selected.uid) : undefined;
  const headerLimited = chosen?.headerLimited || body?.summary?.headerLimited;
  const autoRead = useAutoRead(autoMarkRead && canReadFromServer && !managementSelection.ids.length, JSON.stringify([id, folder, page?.uidValidity]), () => {
    if (chosen?.unread && body?.summary?.uid === chosen.uid) manage({ kind: "read", read: true }, [chosen.uid]);
  });
  const olderPageFallback = useCachedInbox || (online && !canReadFromServer);
  const loadOlderFromServer = online && !olderPageFallback;
  const authorization = !isolated && <fieldset disabled={busy || cacheWait.opening} tabIndex={-1} data-mail-authorization><legend>{t("Mail connection")}</legend>
      {credentialPending ? <p role="status">{t("Checking saved mail connection…")}</p> : credentialError ? <>
        <p role="alert">{credentialError}</p>
        <button className="ui-button" type="button" onClick={() => void checkCredentialStatus(generation.current)}>{t("Retry")}</button>
      </> : readRejected ? <p role="alert">{mailError("mail_client_password_or_admin_policy")}</p>
        : <p>{!enabled&&!busy?t("System credentials are disabled in this profile."):configured?t("Client password saved on this device."):t("Use your Alibaba Mail third-party client password. Your administrator must allow IMAP and third-party clients.")}</p>}
      <form onSubmit={e=>{e.preventDefault();const value=secret;setSecret("");void run(()=>req<{configured:boolean}>("setPassword",{password:value}),v=>{setConfigured(v.configured);setCredentialError("");onConfig.current(v.configured,true)})}}>
        <label>{t("Client password")}<input className="ui-input" type="password" autoComplete="new-password" maxLength={1024} disabled={!enabled||credentialPending} value={secret} onChange={e=>setSecret(e.target.value)}/></label>
        <button className="ui-button" disabled={!enabled||credentialPending||!secret}>{t("Save client password")}</button>
        <MailDisconnect connected={configured} label={t("Remove client password")} prompt={t("Remove this account’s saved client password?")}
          disconnect={clear=>run(()=>req<{ directoryGeneration?: number | null }>("forgetPassword",{clearCache:clear}),receipt=>{
            setSecret("");setConfigured(false);setOnline(false);setCatchUpInterrupted(false);onConfig.current(false,true);
            if(clear){applySavedFolders([]);if (onDirectoryCleared) onDirectoryCleared(receipt.directoryGeneration); else setFolder("INBOX");setUseCachedInbox(false);setPage(null);setSelected(null);setBody(null);setAttachmentRefresh(null);window.dispatchEvent(new CustomEvent("studio-mail-cache-cleared",{detail:id}))}
          })}/>
      </form>
    </fieldset>;
  return <section className={embedded ? "mail-embedded-inbox" : undefined} aria-label={embedded ? undefined : t("Alibaba Mail inbox")}>
    {!embedded && authorization}
    <fieldset className="mail-inbox-frame" disabled={readerBusy || (refreshing && !page)}>
      {cacheWait.notice}
      <MailInboxLayout
        onLeaveReader={() => { autoRead.cancel(); autoDownload.cancel(); }}
        layout={readingLayout}
        directoryKey={folder}
        header={<MailListActions name={folder === "INBOX" ? t("Inbox") : folders.find(item => item.id === folder)?.name ?? folder}
          cached={!configured} refreshing={refreshingList || activity === "background-sync"}
          refresh={() => {
            setRefreshingList(true);
            // Allow a deliberate retry after an IMAP rejection. Automatic reads remain blocked.
            void load(navigator.onLine && configured).finally(() => { if (live.current) setRefreshingList(false); });
          }} />}
        directory={<MailboxDirectory key={id} collapsedBranches={collapsedBranches} onCollapsedChange={onCollapsedChange} provider="imap" label={t("IMAP folder")} directories={folders} current={folder} onSelect={id => {
          if (cacheWait.opening) {
            cacheWait.abandon();
            setSelected(null);
          }
          onOpenFolder?.();
          void load(false, null, id).then(ok => { if (ok && id === folder) refreshFolderNow(); });
        }} keepCurrent disabled={busy && activity !== "background-sync"} unreadCount={loadedUnreadCount(page?.messages)}>
          <MailFolderEditor rows={folders} sample={isolated} refreshAvailable={Boolean(isolated || canReadFromServer)} save={refreshFolders} />
          <button className="ui-button" type="button" disabled={!canReadFromServer && !isolated} data-keep-function-area-open onClick={() => void refreshFolders()}>{t("Refresh folder list")}</button>
          {savedFoldersState === "failed" && <>
            <p role="status">{t("Could not read saved IMAP folders.")}</p>
            <button className="ui-button" type="button" data-keep-function-area-open onClick={retrySavedFolders}>{t("Retry saved IMAP folders")}</button>
          </>}
          {savedFoldersState === "empty" && <p role="status">{t("No additional IMAP folders are saved on this device.")}</p>}
        </MailboxDirectory>}
        messages={openReader => <>
          {catchUpInterrupted && <p role="alert">{t("Newer messages were refreshed. Some older messages could not be synced. Refresh from server to try again.")}</p>}
          {page?<>
            {list.controls(managementSelection.selectAll)}
            <MailMessageActions batch ids={managementSelection.ids} onAction={manage} {...manageOptions} disabled={refreshing || manageOptions.disabled} />
            {list.visible.length > 0 && <ul className="mail-inbox-list">{list.visible.map(m=><li className="mail-message-row" key={JSON.stringify([folder,page.uidValidity,m.uid])}>
              <MailMessageCheckbox subject={m.subject} {...managementSelection.checkbox(m.uid)} />
              <button className="ui-button" type="button" aria-pressed={chosen?.uid===m.uid} onClick={event => { openReader(event.currentTarget); pick(m); }}>
                <MailMessageListHeading details={alibabaHeader(m)} unread={m.unread} snippet={showMessageSnippet ? m.snippet : undefined}
                  hasAttachments={list.hasFiles(m)} />
              </button>
              <MailStar disabled={refreshing} message={{ accountId: id, folder, uidValidity: page.uidValidity, uid: m.uid }} starred={m.starred} subject={m.subject} />
            </li>)}</ul>}
            {page.next&&<button disabled={refreshing} className="ui-button" type="button" onClick={()=>load(loadOlderFromServer,page.next)}>
              {t(olderPageFallback ? "Load older saved messages" : "Load older messages")}
            </button>}
          </>:<MailFolderPlaceholder state={localRead}
            retry={reason => void run(isCurrent => readFolderPage(folder, isCurrent, reason), () => {})} />}
        </>}
        reader={selected && chosen && <MailInboxReader refreshing={refreshing} failure={bodyError}
          retry={!body && localBodyError ? () => readCached(selected) : undefined}
          header={<MailMessageHeader unread={chosen.unread} details={alibabaHeader(chosen, body?.summary)} />}>
             <MailStar message={{ accountId: id, ...selected }} starred={chosen.starred} subject={chosen.subject} />
             <MailMessageActions ids={[chosen.uid]} unread={chosen.unread} onAction={manage} {...manageOptions} />
            {headerLimited && <p role="status">{t("Only part of the message header could be read. Reply is unavailable.")}</p>}
            {activity === "offline-body" && !cacheWait.notice && <p role="status">{t("Loading…")}</p>}
            {body?<>{body.bodyLimited && <p>{t("Some message text exceeds the reading limit.")}</p>}
              <MailAttachments key={JSON.stringify(selected)} items={body.attachments} invoke={invoke} message={{accountId:id,...selected}} messageTitle={body.summary?.subject ?? chosen.subject}
                origin={{ address, directory: folder === "INBOX" ? folder : folders.find(item => item.id === folder)?.name,
                  sender: body.summary?.sender ?? chosen.sender }}
                canDownload={canReadFromServer} stale={attachmentRefresh === selected}
                onReauthorize={onReadRejection && (() => { if (live.current) onReadRejection(true); })} onStale={() => {
                  if (live.current && activeMessage.current === selected) setAttachmentRefresh(selected);
                }}/>
              <MailBody key={`body-${JSON.stringify(selected)}`} observe={autoRead.observe} text={body.text} html={body.html} inlineImages={body.inlineImages} account={id}/>
              {Boolean(body.attachments?.length) && <MailAttachmentReturn />}
              {attachmentRefresh === selected && <>
                <p role="status">{t("The message changed. Refresh it before downloading attachments.")}</p>
                <button className="ui-button" type="button" disabled={!canReadFromServer} onClick={() => refreshMessageAttachments(selected)}>{t("Refresh message for attachments")}</button>
              </>}
            </>:!bodyError&&!readerBusy&&<p role="status">{t("This message is not available offline. Download it explicitly to read it.")}</p>}
            {!body&&!localBodyError&&<button className="ui-button" type="button" disabled={!canReadFromServer} onClick={()=>void run(()=>downloadBody(selected),setBody,{readError:true})}>{t("Download message body")}</button>}
             <MailDraftActions key={JSON.stringify([id, selected, body?.attachments, attachmentRefresh === selected])}
               files={attachmentRefresh === selected ? undefined : body?.attachments} disabled={draftBusy}
               forward={files => createDraft("forwardDraft", selected, files)}>
               <MailDraftActionButton action="reply" disabled={headerLimited||!chosen.replyTo||draftBusy}
                 onClick={() => createDraft("replyDraft", selected)} />
             </MailDraftActions>
             {typeof error !== "string" && "draft" in error && <MailDraftWarning message={error.draft} />}
        </MailInboxReader>}
      />
      {typeof error === "string" && error && <p role="alert">{error}</p>}
    </fieldset>
    {embedded && authorization}
  </section>;
}
