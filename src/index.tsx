import { initialSignature, MailSignatureEditor } from "./MailSignatureEditor";
import { useSignatureEdit } from "./mail-signature-edit";
import { MailImageContext } from "./mail-body-images";
import { MailLinkContext } from "./MailLinkReview";
import { MailPaneSizing, MailSidebarDivider, ResetMailPaneSizes } from "./MailPaneSizing";
import { MailWorkspaceActions } from "./MailWorkspaceActions";
import { useDraftAlertScroll } from "./use-draft-alert-scroll";
import { MailPreviewActive, MailSamplePreview, type SampleTextPreview } from "./MailAttachments";
import { MailSearchSurface, type SearchTargets } from "./MailListActions";
import { useMailPanePreferences } from "./mail-pane-preferences";
import { watchDraftFocus } from "./mail-draft-focus";
import { MailboxRetryContext, type MailboxRetries, useFolderRefreshPreference } from "./mailbox-refresh";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MailReadingLayout } from "./MailInboxLayout";
import { t, type Invoke as StudioInvoke } from "@zicode/studio-sdk";
import {AlibabaInbox, type AlibabaActivity} from "./AlibabaInbox";
import {GmailInbox, type GmailAccess, type GmailGrantLoss} from "./GmailInbox";
import {CachedMailSearch} from './CachedMailSearch';
import { type DraftState, DraftSaveCheck, hasDraftChanges, isDraftConflict, MailDraftRecovery, needsDraftCopy } from "./MailDraftRecovery";
import { useDraftSave } from "./use-draft-save";
import { checkNewDraft, readDrafts } from "./mail-draft-list";
import { draftDeletePrompt } from "./mail-draft-delete";
import { MailDraftDeleteButton } from "./MailDraftDeleteButton";
import {MailDelivery} from "./MailDelivery";
import { MailDeliverySession } from "./mail-delivery-session";
import { DraftRecoveryAutoFocus, useDraftSaveShortcut } from "./use-draft-save-shortcut";
import { MailDraftList } from "./MailDraftList";
import { MailDraftAttachments, SampleDraftFiles, type DraftAttachmentChange, type SampleDraftControl } from "./MailDraftAttachments";
import { type AttachmentRefresh, reviewAttachmentChange } from "./mail-draft-attachment-check";
import { MailAccountManagement, type MailAccount, type MailConnection } from "./MailAccountManagement";
import { MailAccountTree } from "./MailAccountTree";
import { MailStars } from "./MailStars";
import { MailSampleRead, SearchReadSync, type SampleReadControl } from "./SearchReadAction";
import { mailAccountActions, preferredAccount } from "./mail-account-lifecycle";
import { MailAttachmentBatch, MailAttachmentBatchNotice } from "./MailAttachmentBatch";
import { MailSettings, useMailPreferences } from "./MailSettings";
import { defaultDirectory, type MailDirectory, type MailDirectoryChange, type MailSource, updateDirectoryPreference } from "./mail-directory-state";
export type Draft={id?:string,revision:number,recipient:string,subject:string,body:string,gmailReply?:boolean,attachments?:{id:string,name:string,size:number}[]};
export type Invoke = StudioInvoke<Record<string, unknown>>;
type GmailAuthorization = GmailAccess & { revision: number; loss?: GmailGrantLoss };
type AlibabaAuthorization = { configured?: boolean; revision: number; readRejected: boolean; connection?: MailConnection };
export type MailPane = "inbox" | "search" | "drafts";
const blank=():Draft=>({revision:0,recipient:"",subject:"",body:""});
const localMailErrors: Record<string,string> = {
  mail_attachment_read: "Could not read the selected file. Check its location and permissions.",
  mail_attachment_too_large: "Attachments in one draft can total up to 16 MiB.",
  mail_attachment_missing: "This attachment is no longer in the draft. Reload the draft.",
  mail_conflict: "Draft changed in another window. Reload before editing.",
  mail_duplicate: "This account is already listed.",
  mail_account_credentials_not_cleared: "Could not clear saved credentials. The account was kept so you can retry.",
  mail_account_not_found: "This mail account is no longer available.",
  mail_account_has_drafts: "This account has unsent drafts. Review them before removing the account.",
  mail_invalid: "Check the address or shorten the draft.",
};
const attachmentPreWriteErrors = new Set(["mail_attachment_read", "mail_attachment_too_large", "mail_invalid", "mail_unavailable"]);
function localMailError(reason: unknown) {
  const message = String(reason);
  const code = Object.keys(localMailErrors).find(key => message.includes(key));
  return t(code ? localMailErrors[code] : "Could not access local mail data.");
}

export function Mail({invoke,transport,gmailTransport,preferencesTransport,navigationTarget,openDefaultBrowserSettings,openMailLink,models,isolated = false,sampleDraftFile: SampleDraftFile,workspaceActive = true}:{
  invoke:Invoke;transport?:Invoke;gmailTransport?:Invoke;preferencesTransport?:Invoke;navigationTarget?:HTMLElement;workspaceActive?:boolean;isolated?:boolean;models?:{openSettings():void};
  openDefaultBrowserSettings?: () => Promise<void>;
  openMailLink?: (url: string) => Promise<void>;
  sampleDraftFile?: SampleDraftControl;
}) {
  const [accounts,setAccounts]=useState<MailAccount[]>([]), [account,setAccount]=useState("");
  // Opening a reply can switch the draft account while the same search stays open.
  const [searchVersion, setSearchVersion] = useState(0);
  const [view, setView] = useState<"mail" | "accounts" | "settings">("mail");
  const [pane, setPane] = useState<MailPane>("inbox");
  const panePreferences = useMailPanePreferences(preferencesTransport);
  const readingLayout = panePreferences.value.layout;
  const folderRefresh = useFolderRefreshPreference(preferencesTransport);
  const profile = useMemo<{ invoke: Invoke; retries: MailboxRetries; deliveries: MailDeliverySession }>(
    () => ({ invoke, retries: new Map(), deliveries: new MailDeliverySession() }), [invoke],
  );
  const searchPane = useRef<HTMLDivElement>(null);
  const [searchTargets, setSearchTargets] = useState<SearchTargets | null>(null);
  const [searchRefresh, setSearchRefresh] = useState<HTMLSpanElement | null>(null);
  const [searchHasResult, setSearchHasResult] = useState(false);
  const focusPane = useRef<MailPane | "draft-start" | null>(null);
  const searchReturnPane = useRef<Exclude<MailPane, "search">>("inbox");
  const preferences = useMailPreferences(preferencesTransport);
  const [drafts,setDrafts]=useState<Draft[]>([]), [edit,setEdit]=useState<Draft>(blank);
  const [draftState, setDraftState] = useState<DraftState>("clean");
  const conflict = needsDraftCopy(draftState);
  const dirty = hasDraftChanges(draftState);
  const [busy,setBusy]=useState(true),[error,setError]=useState("");
  const [draftsUnavailable, setDraftsUnavailable] = useState(false);
  const [attachmentRefresh, setAttachmentRefresh] = useState<AttachmentRefresh | null>(null);
  const [attachmentNotice, setAttachmentNotice] = useState("");
  const lock=useRef(true);
  const source = useRef<MailSource | null>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const settingsReturn = useRef<"settings" | "authorization" | null>(null);
  const settingsHeading = useRef<HTMLHeadingElement>(null);
  const settingsId = useId();
  const accountSettingsId = useId();
  const mailBody = useRef<HTMLDivElement>(null);
  const rememberDraftAction = useDraftAlertScroll(
    workspaceActive && !!navigationTarget && view === "mail" && pane === "drafts", busy, error,
  );
  const [connectionRevisions, setConnectionRevisions] = useState(() => new Map<string, number>());
  const [accountFeedback, setAccountFeedback] = useState<{ id: string; message: string; error: boolean } | null>(null);
  const composeBody=useRef<HTMLTextAreaElement>(null);
  const addAttachmentButton = useRef<HTMLButtonElement>(null);
  const reloadDraftButton = useRef<HTMLButtonElement>(null);
  const attachmentFocus = useRef<{
    account: string; draftId: string; button: HTMLButtonElement;
  } | null>(null);
  const focusReply=useRef<string | undefined>(undefined);
  const [passwordOwner,setPasswordOwner]=useState("");
  const [alibabaAuthorizations, setAlibabaAuthorizations] = useState(() => new Map<string, AlibabaAuthorization>());
  const [mailActivity,setMailActivity]=useState<{account:string;activity:AlibabaActivity}|null>(null);
  const owner=accounts.find(a=>a.id===account), directory = owner?.directory ?? defaultDirectory;
  const signatures = useSignatureEdit(owner, invoke, run, saved => {
    setAccounts(rows => rows.map(row => row.id === account ? { ...row, signatures: saved } : row));
  });
  const unsaved = dirty || signatures.changed;
  const changeDirectory = useCallback((change: MailDirectoryChange, clearedGeneration?: number | null, id = account) => {
    const binding = source.current;
    if (!binding || !id) return;
    const next = updateDirectoryPreference(binding, id, change, clearedGeneration);
    setAccounts(rows => rows.map(row => row.id === id ? { ...row, directory: next } : row));
  }, [account]);
  const setLabel = useCallback((current: string, collapsed?: readonly string[]) =>
    changeDirectory(collapsed ? { current, collapsed } : { current }), [changeDirectory]);
  const setCollapsedBranches = useCallback((collapsed: readonly string[]) => changeDirectory({ collapsed }), [changeDirectory]);
  const resetDirectory = useCallback((generation?: number | null) => changeDirectory({}, generation ?? null), [changeDirectory]);
  const [gmailAuthorizations, setGmailAuthorizations] = useState(() => new Map<string, GmailAuthorization>());
  const latestAuthorizations = useRef({ gmail: gmailAuthorizations, alibaba: alibabaAuthorizations });
  latestAuthorizations.current = { gmail: gmailAuthorizations, alibaba: alibabaAuthorizations };
  const gmailAuthorization = gmailAuthorizations.get(account), alibabaAuthorization = alibabaAuthorizations.get(account);
  const observedReadAccess = useMemo(() => {
    const access = new Map<string, boolean>();
    for (const [id, grant] of alibabaAuthorizations) {
      if (grant.readRejected || grant.configured !== undefined) access.set(id, grant.configured === true && !grant.readRejected);
    }
    for (const [id, grant] of gmailAuthorizations) {
      if (grant.loss === "connection") access.set(id, false);
      else if (grant.read !== undefined) access.set(id, grant.read);
    }
    return access;
  }, [alibabaAuthorizations, gmailAuthorizations]);
  const gmail=owner?.provider==="gmail"&&gmailTransport;
  const alibaba=owner?.provider==="alibaba"&&transport;
  const activity=alibaba ? mailActivity?.account===account ? mailActivity.activity : "blocking" : null;
  const providerBusy = activity !== null;
  // Automatic inbox refresh can outlive its pane. It does not own the local draft.
  const mailBusy = providerBusy && activity !== "background-sync";
  const accountSwitchBlocked=busy||activity==="blocking";
  const reportAlibabaBusy=useCallback((activity:AlibabaActivity)=>setMailActivity({account,activity}),[account]);
  async function run(fn:(isCurrent:()=>boolean)=>Promise<void>, onError?:(error:unknown)=>void) {
    if(lock.current)return;
    rememberDraftAction(mailBody.current);
    const requestSource = source.current;
    const isCurrent = () => source.current === requestSource;
    lock.current=true;setBusy(true);setError("");
    setAttachmentNotice("");
    try{await fn(isCurrent)}catch(e){
      if (!isCurrent()) return;
      if(onError){onError(e);return}
      setError(localMailError(e));
    }finally{if(isCurrent()){lock.current=false;setBusy(false)}}
  }
  function applyAccount(id:string, rows:Draft[] | null, draftId?: string){
    if (id !== account) {
      setPasswordOwner("");
      setMailActivity(null);
      signatures.reset();
    }
    const refreshedDraft = draftId ? rows?.find(draft => draft.id === draftId) : undefined;
    setAccount(id);setDrafts(rows ?? []);setDraftsUnavailable(rows === null);setEdit(refreshedDraft ?? { ...blank(), body: initialSignature(accounts.find(row => row.id === id), "newMessage") });
    setDraftState("clean");setAttachmentRefresh(null);
  }
  async function load(id:string, isCurrent:()=>boolean, draftId?: string, directoryChange?: MailDirectoryChange){
    if (!isCurrent()) return;
    const rows = id ? await readDrafts(invoke, id).catch(() => null) : [];
    if (!isCurrent()) return;
    if (rows === null && id === account) {
      if (!draftsUnavailable) throw Error("mail_storage");
      return;
    }
    if (id !== account) setSearchVersion(version => version + 1);
    if (directoryChange) changeDirectory(directoryChange, undefined, id);
    applyAccount(id,rows,id === account ? draftId : undefined);
  }
  function openReply(draft: Draft, sender = account, rows?: Draft[]) {
    checkNewDraft(draft, rows ?? drafts, sender);
    if (rows) applyAccount(sender, rows);
    setDrafts([draft, ...(rows ?? drafts)]);
    const signature = draft.body === "" ? initialSignature(accounts.find(row => row.id === sender), "reply") : "";
    setEdit(signature ? { ...draft, body: signature } : draft);
    setDraftState(signature ? "dirty" : "clean");
    setPane("drafts");
    focusReply.current=draft.id;
  }
  async function replyFromCache(id:string, create:()=>Promise<Draft>, isCurrent:()=>boolean){
    if(providerBusy || draftsUnavailable || attachmentRefresh || !isCurrent() || !accounts.some(row=>row.id===id && (row.provider==="alibaba"||row.provider==="gmail")))return;
    await run(async()=>{
      if (!await discard(id !== account) || !isCurrent()) return;
      const rows = id === account ? undefined : await readDrafts(invoke, id);
      if(!isCurrent())return;
      const draft=await create();
      if(!isCurrent())return;
      openReply(draft, id, rows);
    }, reason=>{throw reason});
  }
  useLayoutEffect(() => {
    const nextSource = { invoke: profile.invoke, directories: new Map<string, MailDirectory>(), pendingDirectories: new Map<string, Promise<unknown>>() };
    source.current = nextSource;
    lock.current = true;
    setBusy(true);
    setError("");
    setAttachmentNotice("");
    setView("mail");
    setPane("inbox");
    setAccounts([]);
    signatures.reset();
    setAccount("");
    setDrafts([]);
    setEdit(blank());
    setDraftState("clean");
    setAttachmentRefresh(null);
    setDraftsUnavailable(false);
    setPasswordOwner("");
    setAlibabaAuthorizations(new Map());
    setGmailAuthorizations(new Map());
    setConnectionRevisions(new Map());
    settingsReturn.current = null;
    setAccountFeedback(null);
    setMailActivity(null);
    focusReply.current = undefined;
    attachmentFocus.current = null;
    void (async () => {
      try {
        const rows = await nextSource.invoke<MailAccount[]>({ kind: "accounts" });
        if (source.current !== nextSource) return;
        const id = preferredAccount(rows);
        const drafts = id ? await readDrafts(nextSource.invoke, id).catch(() => null) : [];
        if (source.current !== nextSource) return;
        for (const row of rows) {
          if (row.directory) nextSource.directories.set(row.id, row.directory);
        }
        setAccounts(rows);
        setAccount(id);
        setEdit({ ...blank(), body: initialSignature(rows.find(row => row.id === id), "newMessage") });
        setDrafts(drafts ?? []);
        setDraftsUnavailable(drafts === null);
        setSearchVersion(version => version + 1);
      } catch {
        if (source.current === nextSource) setError(t("Could not access local mail data."));
      } finally {
        if (source.current === nextSource) {
          lock.current = false;
          setBusy(false);
        }
      }
    })();
    return () => { source.current = null; };
  }, [profile, signatures.reset]);
  useLayoutEffect(() => {
    if (workspaceActive && view !== "mail") settingsHeading.current?.focus({ preventScroll: true });
    const target = settingsReturn.current;
    settingsReturn.current = null;
    if (!target || !workspaceActive || view !== "mail") return;
    const button = settingsButton.current;
    const doc = button?.ownerDocument;
    // Switching accounts can finish after the user has moved to a different shell control.
    if (!doc || (doc.activeElement !== doc.body && doc.activeElement !== button)) return;
    if (target === "authorization") {
      mailBody.current?.querySelector<HTMLElement>("[data-mail-authorization]")?.focus();
    } else button.focus({ preventScroll: true });
  }, [view, workspaceActive]);
  useEffect(()=>{
    if(!unsaved)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=""};
    window.addEventListener("beforeunload",warn);
    return()=>window.removeEventListener("beforeunload",warn);
  },[unsaved]);
  useEffect(()=>{
    if(busy||mailBusy||!edit.id||focusReply.current!==edit.id)return;
    const timer=setTimeout(()=>{
      const body=composeBody.current;
      if(!body || body.matches(":disabled"))return;
      body.focus();
      body.setSelectionRange(0, 0);
      if(document.activeElement===body)focusReply.current=undefined;
    });
    return()=>clearTimeout(timer);
  },[busy,mailBusy,edit.id]);
  useLayoutEffect(() => {
    const action = attachmentFocus.current;
    if (!action) return;
    if (action.account !== account || action.draftId !== edit.id) {
      attachmentFocus.current = null;
      return;
    }
    const { button } = action;
    const doc = button.ownerDocument;
    if (busy || mailBusy) {
      const focusMoved = (event: FocusEvent) => {
        if (event.target !== button && event.target !== doc.body) attachmentFocus.current = null;
      };
      doc.addEventListener("focusin", focusMoved);
      return () => doc.removeEventListener("focusin", focusMoved);
    }
    attachmentFocus.current = null;
    if (doc.activeElement !== doc.body && doc.activeElement !== button) return;
    const next = attachmentRefresh ? reloadDraftButton.current :
      button.isConnected && !button.matches(":disabled") ? button : addAttachmentButton.current;
    if (next && doc.activeElement !== next) next.focus();
  }, [account, edit.id, attachmentRefresh, busy, mailBusy]);
  useLayoutEffect(() => {
    const opening = focusPane.current === "draft-start";
    if (!workspaceActive || view !== "mail") {
      focusPane.current = null;
      return;
    }
    if (busy || (opening ? "drafts" : focusPane.current) !== pane) return;
    // Wait for the reader to release the fieldset unless the user moves on.
    if (pane === "drafts" && mailBusy && composeBody.current) {
      return watchDraftFocus(composeBody.current, () => { focusPane.current = null; });
    }
    focusPane.current = null;
    if (pane === "search") (searchTargets?.list ?? searchPane.current)?.querySelector<HTMLInputElement>("input[type=search]")?.focus();
    if (pane === "drafts") {
      const body = composeBody.current;
      if (body && (opening || (!edit.id && !dirty))) {
        body.setSelectionRange(0, 0);
        body.scrollTop = 0;
      }
      body?.focus();
    }
  });

  function toggleSearch() {
    if (pane !== "search") searchReturnPane.current = pane;
    const target = pane === "search" ? searchReturnPane.current : "search";
    focusPane.current = target;
    setPane(target);
  }

  function changeReadingLayout(next: MailReadingLayout) {
    panePreferences.change({ layout: next });
  }

  const openInbox = useCallback(() => setPane("inbox"), []);
  async function discard(leavingAccount = false) {
    if (leavingAccount && signatures.changed) {
      return window.confirm(t(dirty
        ? "Discard unsaved draft and signature changes?"
        : "Discard unsaved signature changes?"));
    }
    return !dirty || window.confirm(t("Discard unsaved draft changes?"));
  }
  function startNewDraft() {
    if (draftBlocked || mailBusy) return;
    void run(async isCurrent => {
      if (!await discard() || !isCurrent()) return;
      setEdit({ ...blank(), body: initialSignature(owner, "newMessage") });
      setDraftState("clean");
      focusPane.current = "drafts";
      setPane("drafts");
    });
  }
  async function switchAccount(id: string, change?: MailDirectoryChange) {
    const target = accounts.find(row => row.id === id);
    if (!target || id === account || accountSwitchBlocked) return false;
    let switched = false;
    await run(async isCurrent => {
      if (!await discard(true) || !isCurrent()) return;
      const next = target.directory?.expanded === false ? { ...change, expanded: true } : change;
      await load(id, isCurrent, undefined, next);
      switched = isCurrent();
      if (switched) {
        openInbox();
        navigationTarget?.ownerDocument.dispatchEvent(new CustomEvent("zicode:function-area-request", {
          detail: { open: false },
        }));
      }
    });
    return switched;
  }
  function toggleAccountManagement() {
    setView(view === "accounts" ? "settings" : "accounts");
    const binding = source.current;
    if (view === "accounts" || !binding || lock.current || !accounts.some(row => row.draftCount !== undefined)) return;
    void invoke<MailAccount[]>({ kind: "accounts" }).then(rows => {
      if (source.current !== binding || lock.current) return;
      const counts = new Map(rows.map(row => [row.id, row.draftCount]));
      setAccounts(current => current === accounts
        ? current.map(row => ({ ...row, draftCount: counts.get(row.id) ?? row.draftCount }))
        : current);
    }).catch(() => { /* Account removal will recheck draft counts, even offline. */ });
  }
  function closeMailSettings() {
    settingsReturn.current = "settings";
    setView("mail");
  }
  function openManagedMailbox(id: string, authorization = false) {
    const open = () => {
      closeMailSettings();
      openInbox();
      if (authorization) settingsReturn.current = "authorization";
    };
    if (id === account) {
      open();
      return;
    }
    void run(async isCurrent => {
      if (!await discard(true) || !isCurrent()) return;
      await load(id, isCurrent);
      if (isCurrent()) open();
    });
  }
  function invalidateManagedConnection({ id, provider }: MailAccount) {
    setConnectionRevisions(old => new Map(old).set(id, (old.get(id) ?? 0) + 1));
    if (provider === "gmail") setGmailAuthorizations(old => new Map(old).set(id, {
      read: false, send: false, connection: "not-authorized", revision: (old.get(id)?.revision ?? 0) + 1,
    }));
    if (provider === "alibaba") setAlibabaAuthorizations(old => new Map(old).set(id, {
      configured: false, readRejected: false, connection: "not-authorized", revision: (old.get(id)?.revision ?? 0) + 1,
    }));
    if (id === account) setPasswordOwner("");
  }
  const { manageAccount, addManagedAccount } = mailAccountActions({
    source: () => source.current, accounts, setAccounts, account, gmail: gmailTransport, alibaba: transport,
    run, discard: () => discard(true), load, changeDirectory, invalidateConnection: invalidateManagedConnection,
    setFeedback: setAccountFeedback, setError, localMailError,
  });
  function selectDraft(draft: Draft) {
    void run(async isCurrent => {
      const accepted = await discard();
      if (!isCurrent()) return;
      if (inWorkspace && pane === "drafts") focusPane.current = accepted ? "draft-start" : "drafts";
      if (!accepted) return;
      if (conflict) return load(account, isCurrent, draft.id);
      setEdit(draft);
      setDraftState("clean");
    });
  }
  function deleteDraft() {
    void run(async isCurrent => {
      const prompt = draftDeletePrompt(drafts, edit);
      if (!prompt) return setDraftState("conflict");
      if (!await window.confirm(prompt) || !isCurrent()) return;
      const receipt = await invoke({ kind: "delete", account, id: edit.id, revision: edit.revision });
      if (!isCurrent()) return;
      // Both local hosts return JSON null only after deleting this exact revision.
      if (receipt !== null) return setDraftState("delete-unknown");
      setDrafts(old => old.filter(item => item.id !== edit.id));
      setEdit(blank());
      setDraftState("clean");
    }, reason => setDraftState(isDraftConflict(reason) ? "conflict" : "delete-unknown"));
  }
  async function readDraftAttachments(target: AttachmentRefresh, isCurrent: () => boolean) {
    try {
      const rows = await readDrafts(invoke, target.account);
      if (!isCurrent()) return;
      const result = reviewAttachmentChange(target, edit, rows);
      setDrafts(rows);
      setEdit(result.draft);
      setDraftState(result.state);
      setAttachmentRefresh(null);
      setAttachmentNotice(result.notice);
    } catch {
      if (isCurrent()) setAttachmentRefresh(target);
    }
  }
  async function changeAttachment(isCurrent: () => boolean, changeFile: DraftAttachmentChange) {
    if (!edit.id || attachmentRefresh || dirty) return;
    const target = {account, id: edit.id, revision: edit.revision};
    let result: {changed: boolean; revision?: number};
    try {
      result = await changeFile.run(target);
      if (typeof result?.changed !== "boolean") throw Error("mail_storage");
    } catch (reason) {
      if (!isCurrent()) return;
      if (attachmentPreWriteErrors.has(String(reason).replace(/^Error:\s*/, ""))) throw reason;
      // Recover from the saved draft. Repeating the attachment action could open a second picker or write again.
      await readDraftAttachments({ ...target, intent: changeFile.intent,
        receiptError: localMailError(reason), conflict: isDraftConflict(reason) }, isCurrent);
      return;
    }
    if (result.changed && isCurrent()) {
      await readDraftAttachments({ ...target, intent: changeFile.intent, revision: result.revision ?? target.revision + 1 }, isCurrent);
    }
  }
  function startAttachment(button: HTMLButtonElement, changeFile: DraftAttachmentChange) {
    void run(isCurrent => {
      if (edit.id && button.ownerDocument.activeElement === button) {
        attachmentFocus.current = { account, draftId: edit.id, button };
      }
      return changeAttachment(isCurrent, changeFile);
    });
  }
  function reportGmailGrant(access: GmailAccess, authorized = false) {
    setGmailAuthorizations(current => {
      const previous = current.get(account);
      // Local status may return the stale scope after cancellation or switching accounts.
      if (previous?.loss && !authorized) return new Map(current).set(account, { ...previous, read: access.read, connection: access.connection ?? previous.connection });
      const revision = previous?.revision ?? 0;
      return new Map(current).set(account, { ...access, connection: access.connection ?? previous?.connection, revision: authorized ? revision + 1 : revision });
    });
  }
  function gmailGrantLost(loss: GmailGrantLoss) {
    // A request using an old grant can finish after the account has been reauthorized.
    setGmailAuthorizations(current => {
      const grant = current.get(account);
      if (!grant || grant.revision !== gmailAuthorization?.revision) return current;
      return new Map(current).set(account, { ...grant, send: false, loss: grant.loss === "connection" ? "connection" : loss });
    });
  }
  function reportAlibabaCredential(configured?: boolean, passwordChanged = false, connection?: MailConnection) {
    setPasswordOwner(configured ? account : "");
    setAlibabaAuthorizations(current => {
      const previous = current.get(account);
      if (configured === undefined && (!connection || connection === "checking")) return current;
      const status = connection ?? (configured ? "password-saved" : "not-authorized");
      if (previous && previous.configured === configured && previous.connection === status && !passwordChanged) return current;
      return new Map(current).set(account, {
        configured: configured ?? previous?.configured, connection: status,
        revision: (previous?.revision ?? 0) + (passwordChanged ? 1 : 0),
        readRejected: !passwordChanged && previous?.readRejected === true,
      });
    });
  }
  function reportAlibabaReadRejection(rejected: boolean) {
    setAlibabaAuthorizations(current => {
      const grant = current.get(account);
      if (!grant || grant.readRejected === rejected || grant.revision !== alibabaAuthorization?.revision) return current;
      return new Map(current).set(account, { ...grant, readRejected: rejected });
    });
  }
  function searchReadRejected(id: string, provider: string) {
    if (provider === "gmail") {
      const revision = gmailAuthorizations.get(id)?.revision ?? 0;
      if ((latestAuthorizations.current.gmail.get(id)?.revision ?? 0) !== revision) return false;
      setGmailAuthorizations(current => {
        const previous = current.get(id);
        if ((previous?.revision ?? 0) !== revision) return current;
        return new Map(current).set(id, {
          read: previous?.read ?? false, send: false, revision, loss: "connection",
        });
      });
      return true;
    } else if (provider === "alibaba") {
      const revision = alibabaAuthorizations.get(id)?.revision ?? 0;
      if ((latestAuthorizations.current.alibaba.get(id)?.revision ?? 0) !== revision) return false;
      setAlibabaAuthorizations(current => {
        const previous = current.get(id);
        if ((previous?.revision ?? 0) !== revision) return current;
        return new Map(current).set(id, {
          configured: previous?.configured ?? false, revision, readRejected: true,
        });
      });
      return true;
    }
    return false;
  }
  const recoveringAttachments = attachmentRefresh !== null;
  const draftBlocked = busy || recoveringAttachments || draftsUnavailable;
  const { change, saveDraft, check, checkSaved, saveSeparately, checkVersion } = useDraftSave({
    invoke, account, edit, drafts, draftState, blocked: draftBlocked || mailBusy,
    run, setEdit, setDrafts, setDraftState, setError, localMailError,
  });
  const savedDraftReady = Boolean(edit.id) && !recoveringAttachments;
  const canDownloadFromCurrent = gmail
    ? observedReadAccess.get(account) === true
    : alibaba ? passwordOwner === account && !alibabaAuthorization?.readRejected : undefined;
  const inWorkspace = navigationTarget !== undefined;
  const searchInInbox = inWorkspace && Boolean(gmail || alibaba) && !preferences.initializing;
  const searchActive = searchInInbox && pane === "search";
  const showInbox = !inWorkspace || pane === "inbox";
  const folderRefreshInterval = inWorkspace && workspaceActive && view === "mail" && showInbox ? folderRefresh.scheduledInterval : undefined;
  const settingsBlocked = preferences.phase === "saving" || (view === "accounts" && busy);
  const shortcut = useDraftSaveShortcut({
    account, active: workspaceActive && view === "mail" && (!inWorkspace || pane === "drafts"),
    busy: draftBlocked || mailBusy, dirty, needsReview: conflict || !!check, edit, onSave: saveDraft,
  });
  return <MailPaneSizing preferences={panePreferences}><MailImageContext.Provider value={{ accounts, invoke, choose: (id, enabled) => {
    const target = accounts.find(row => row.id === id);
    return target ? manageAccount(target, { kind: "setRemoteImages", enabled }) : Promise.resolve(false);
  } }}><MailLinkContext.Provider value={workspaceActive ? openMailLink : undefined}>
    <MailSidebarDivider target={navigationTarget} active={workspaceActive && view === "mail" && Boolean(accounts.length)}/>
    <section className="mail-local" data-mail-workspace={inWorkspace ? "" : undefined}>
    <MailWorkspaceActions active={workspaceActive} settings={view !== "mail"} settingsBlocked={settingsBlocked}
      settingsButton={settingsButton} showMailboxActions={inWorkspace && view === "mail" && Boolean(account)}
      composeBlocked={draftBlocked || mailBusy} fallbackSearch={!searchInInbox || pane === "drafts"}
      searchActive={pane === "search"} onSettings={() => view === "mail" ? setView("settings") : closeMailSettings()}
      onCompose={startNewDraft} onSearch={toggleSearch}/>
    {view === "mail" && <header className="ui-toolbar mail-header">
      <h2 tabIndex={-1}>{t("Mail")}</h2>
      <div className="ui-toolbar mail-header-actions">
        {inWorkspace && pane !== "drafts" && (gmail || alibaba) && <>
          <MailLayoutControls layout={readingLayout} onChange={changeReadingLayout} />
          <ResetMailPaneSizes />
        </>}
      </div>
    </header>}
    {view === "mail" && <MailAttachmentBatchNotice />}
    {view !== "mail" && <section className="mail-settings" aria-labelledby={settingsId}>
      <h2 id={settingsId} tabIndex={-1} ref={settingsHeading}>{t("Mail settings")}</h2>
      <div className="ui-toolbar">
        <button className="ui-button ui-button--secondary" type="button" disabled={settingsBlocked}
          onClick={closeMailSettings}>{t("Back to mail")}</button>
        {models && <button className="ui-button ui-button--secondary" type="button" onClick={()=>models.openSettings()}>{document.documentElement.lang.startsWith("zh")?"模型设置":"Model settings"}</button>}
        {!isolated && <button className="ui-button ui-button--secondary" type="button" disabled={settingsBlocked}
          aria-expanded={view === "accounts"} aria-controls={accountSettingsId}
          onClick={toggleAccountManagement}>{t("Manage mail accounts")}</button>}
      </div>
      <div hidden={view === "accounts"}>
        {preferencesTransport && <MailSettings preferences={preferences} folderRefresh={inWorkspace ? folderRefresh : undefined} />}
      </div>
      <div id={accountSettingsId} hidden={view !== "accounts"}>
        {view === "accounts" && <MailAccountManagement workspaceActive={workspaceActive}
      accounts={accounts} current={account} gmail={gmailTransport} alibaba={transport}
      gmailLoss={id => gmailAuthorizations.get(id)?.loss}
      alibabaReadRejected={id => alibabaAuthorizations.get(id)?.readRejected === true}
      connectionRevision={id => connectionRevisions.get(id) ?? 0} feedback={accountFeedback}
      busy={accountSwitchBlocked} addingBlocked={busy || providerBusy} onOpen={openManagedMailbox} onAdd={addManagedAccount} onAction={manageAccount}
        />}
      </div>
    </section>}
    <div className="mail-workspace-body" hidden={view !== "mail"} ref={mailBody}>
    <MailStars accounts={accounts} local={invoke} gmail={gmailTransport} alibaba={transport}>
    <SearchReadSync gmail={gmailAuthorizations} source={source}>
    <div className="mail-workspace-search" ref={searchPane} hidden={searchInInbox || (inWorkspace && pane !== "search")}>
    <MailPreviewActive.Provider value={workspaceActive && view === "mail" && (!inWorkspace || pane === "search")}>
    {account&&<CachedMailSearch searchVersion={searchVersion} accounts={accounts} current={account} invoke={invoke} gmail={gmailTransport} alibaba={transport} canDownloadFromCurrent={canDownloadFromCurrent}
      observedReadAccess={observedReadAccess} onReadRejected={searchReadRejected}
      active={!inWorkspace || (workspaceActive && view === "mail" && pane === "search")}
      autoMarkRead={preferences.autoMarkRead && workspaceActive && view === "mail"}
      autoDownloadMessageBody={inWorkspace && workspaceActive && pane === "search" && preferences.inbox.autoDownloadMessageBody}
      onReply={replyFromCache} replyBlocked={draftBlocked||providerBusy} splitPanes={inWorkspace} readingLayout={readingLayout}
      sharedSurface={searchInInbox ? searchTargets && { ...searchTargets, refresh: searchRefresh } : undefined} onReadingChange={setSearchHasResult}/>}
    </MailPreviewActive.Provider>
    </div>
    <div className="mail-workspace-inbox" hidden={!showInbox && !searchActive}>
    <MailPreviewActive.Provider value={workspaceActive && view === "mail" && showInbox}>
    <MailSearchSurface.Provider value={searchInInbox ? {
      active: searchActive, hasResult: searchHasResult, toggle: toggleSearch, setTargets: setSearchTargets,
      setRefreshTarget: setSearchRefresh,
    } : null}>
    <MailboxRetryContext.Provider value={profile.retries}>
    <MailAccountTree accounts={accounts} current={account} gmail={gmailTransport} alibaba={transport} blocked={accountSwitchBlocked}
      navigationTarget={navigationTarget} navigationHidden={view !== "mail"} workspaceActive={workspaceActive}
      openDrafts={inWorkspace && account ? () => {
        focusPane.current = "drafts";
        setPane("drafts");
        navigationTarget.ownerDocument.dispatchEvent(new CustomEvent("zicode:function-area-request", { detail: { open: false } }));
      } : undefined} activePane={inWorkspace ? pane : "inbox"}
      onSelect={switchAccount} onChange={(id, change) => changeDirectory(change, undefined, id)}
      connection={({ id, provider }) => {
        const grant = gmailAuthorizations.get(id), credential = alibabaAuthorizations.get(id);
        if (provider === "gmail") return grant?.loss ? "reconnect" : grant?.connection;
        return credential?.readRejected ? "reconnect" : credential?.connection;
      }}>
    {!alibaba&&!gmail&&<p>{t("Local drafts only. No mailbox is connected.")}</p>}
    {!preferences.initializing&&gmail&&owner&&<GmailInbox embedded isolated={isolated} key={`${account}:${connectionRevisions.get(account) ?? 0}`} id={account} address={owner.address} label={directory.current} setLabel={setLabel} invoke={gmail} onGrant={reportGmailGrant}
      autoMarkRead={preferences.autoMarkRead && workspaceActive && view === "mail" && showInbox}
      readingLayout={readingLayout} onOpenFolder={openInbox} folderRefreshInterval={folderRefreshInterval}
      collapsedBranches={directory.collapsed} onCollapsedChange={setCollapsedBranches} onDirectoryCleared={resetDirectory}
      openDefaultBrowserSettings={openDefaultBrowserSettings} grantLoss={gmailAuthorization?.loss} onGrantLost={gmailGrantLost} onReply={replyFromCache} draftBusy={draftBlocked} {...preferences.inbox}/>}
    {!preferences.initializing&&alibaba&&<AlibabaInbox embedded isolated={isolated} address={owner?.address} key={`${account}:${connectionRevisions.get(account) ?? 0}`} id={account} folder={directory.current} setFolder={setLabel} invoke={alibaba} discard={discard} onBusy={reportAlibabaBusy}
      autoMarkRead={preferences.autoMarkRead && workspaceActive && view === "mail" && showInbox}
      readingLayout={readingLayout} onOpenFolder={openInbox} folderRefreshInterval={folderRefreshInterval}
      collapsedBranches={directory.collapsed} onCollapsedChange={setCollapsedBranches} onDirectoryCleared={resetDirectory}
      onConfigured={reportAlibabaCredential} readRejected={alibabaAuthorization?.readRejected} onReadRejection={reportAlibabaReadRejection}
      onReply={openReply} draftBusy={draftBlocked} {...preferences.inbox}/>}
    </MailAccountTree>
    </MailboxRetryContext.Provider>
    </MailSearchSurface.Provider>
    </MailPreviewActive.Provider>
    </div>
    </SearchReadSync>
    </MailStars>
    <DraftRecoveryAutoFocus.Provider value={shortcut.autoFocusRecovery}>
    <div className="mail-workspace-drafts" hidden={inWorkspace && pane !== "drafts"}>
    {account&&draftsUnavailable&&<fieldset disabled={busy||mailBusy}><legend>{t("Mail drafts")}</legend>
      <p role="alert">{t("Could not load this account’s saved drafts.")}</p>
      <button className="ui-button" type="button" onClick={()=>void run(isCurrent=>load(account,isCurrent))}>{t("Reload drafts")}</button>
    </fieldset>}
    {account&&!draftsUnavailable&&<fieldset disabled={busy||mailBusy} {...shortcut.handlers}><legend>{t("Mail drafts")}</legend>
    {owner && <MailSignatureEditor key={account} owner={owner} state={signatures} />}
    {edit.gmailReply&&<p>{t("Changing the recipient or subject sends this as a new message.")}</p>}
    <MailDraftList key={drafts.length ? "drafts-" + account : "no-drafts"} drafts={drafts} selected={edit.id} disabled={recoveringAttachments} onSelect={selectDraft}>
    {!inWorkspace && <button className="ui-button" type="button" disabled={recoveringAttachments} onClick={startNewDraft}>{t("New draft")}</button>}
    <button className="ui-button" type="button" ref={reloadDraftButton} onClick={()=>void run(async isCurrent=>{
      if (attachmentRefresh) await readDraftAttachments(attachmentRefresh, isCurrent);
      else if(await discard()) await load(account,isCurrent,edit.id);
    })}>{t(attachmentRefresh ? "Reload draft attachments" : "Reload drafts")}</button>
    </MailDraftList>
    {attachmentRefresh&&<p role="alert">{t(attachmentRefresh.receiptError
      ? "Could not confirm the attachment change. Reload the draft attachments to continue."
      : "Attachment change saved. Reload the draft attachments to continue.")}</p>}
    {shortcut.feedback}
    <label>{t("Recipient")}<input className="ui-input" disabled={recoveringAttachments} value={edit.recipient} onChange={e=>change("recipient",e.target.value)} /></label>
    <label>{t("Mail subject")}<input className="ui-input" disabled={recoveringAttachments} value={edit.subject} onChange={e=>change("subject",e.target.value)} /></label>
    <label>{t("Message body")}<textarea className="ui-textarea" id="studio-mail-compose-body" ref={composeBody} rows={8} disabled={recoveringAttachments} value={edit.body} onChange={e=>change("body",e.target.value)} /></label>
    {check ? <DraftSaveCheck status={check} busy={busy || mailBusy} onCheck={checkSaved} onSeparate={saveSeparately} /> : <>
      <button className="ui-button" type="button" disabled={!dirty || conflict || recoveringAttachments} onClick={() => saveDraft()}>{t("Save draft")}</button>
      <MailDraftRecovery state={draftState} busy={busy || mailBusy} hasError={!!error} onCheckVersion={checkVersion} onCopy={() => saveDraft(true)} />
    </>}
    {isolated && savedDraftReady && edit.attachments && edit.attachments.length > 0 &&
      <SampleDraftFiles key={JSON.stringify([account, edit.id, edit.revision])} files={edit.attachments} />}
    {!isolated && savedDraftReady && <div>
      <MailDraftAttachments draft={edit} disabled={dirty} invoke={invoke}
        actionRef={addAttachmentButton} onChange={startAttachment} />
    </div>}
    {attachmentNotice && <p role="alert">{attachmentNotice}</p>}
    {isolated && savedDraftReady && SampleDraftFile && <SampleDraftFile account={account} draft={edit}
      disabled={dirty} actionRef={addAttachmentButton} onChange={startAttachment} />}
    {!isolated&&gmail&&owner&&savedDraftReady&&!dirty&&<MailDelivery onReturnToEditor={() => composeBody.current?.focus()} key={JSON.stringify([account,edit.id,edit.revision])} provider="gmail" invoke={gmail} id={account} address={owner.address} draft={edit}
      session={profile.deliveries} configured={gmailAuthorization?.send === true} onGmailGrantLost={gmailGrantLost}/>}
    {!isolated&&alibaba&&owner&&savedDraftReady&&!dirty&&<MailDelivery session={profile.deliveries} onReturnToEditor={() => composeBody.current?.focus()} key={JSON.stringify([account,edit.id,edit.revision])} invoke={alibaba} id={account} address={owner.address} draft={edit} configured={passwordOwner===account} blocked={providerBusy}/>}
    {savedDraftReady && !conflict && <MailDraftDeleteButton drafts={drafts} edit={edit} onDelete={deleteDraft} />}</fieldset>}
    </div>
    </DraftRecoveryAutoFocus.Provider>
    </div>
    {error&&<p role="alert">{error}</p>}</section></MailLinkContext.Provider></MailImageContext.Provider></MailPaneSizing>;
}
function MailLayoutControls({ layout, onChange }: {
  layout: MailReadingLayout;
  onChange: (next: MailReadingLayout) => void;
}) {
  return <fieldset className="ui-toolbar mail-layout-controls" aria-label={t("Mail reading layout")}>
    <button className="ui-icon-button" type="button" aria-label={t("Side-by-side mail panes")}
      title={t("Side-by-side mail panes")} aria-pressed={layout === "columns"} onClick={() => onChange("columns")}>
      <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="2.5" y="3.5" width="15" height="13" rx="1.5" /><path d="M8 4v12" />
      </svg>
    </button>
    <button className="ui-icon-button" type="button" aria-label={t("Stacked mail panes")}
      title={t("Stacked mail panes")} aria-pressed={layout === "rows"} onClick={() => onChange("rows")}>
      <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="2.5" y="3.5" width="15" height="13" rx="1.5" /><path d="M3 9h14" />
      </svg>
    </button>
  </fieldset>;
}

export function setupMailApp(invoke:Invoke,transport?:Invoke,gmailTransport?:Invoke,
  batch?: { invoke: Invoke; workspace(): string }, openDefaultBrowserSettings?: () => Promise<void>,
  openMailLink?: (url: string) => Promise<void>, options: { models?:{openSettings():void}; isolated?: boolean; previewSampleText?: SampleTextPreview; sampleRead?: SampleReadControl; sampleDraftFile?: SampleDraftControl } = {}) {
  let root:Root|null=null;
  let mount:HTMLElement|null=null;
  let navigationTarget:HTMLElement|undefined;
  let active = false;
  function render() {
    const mail = <Mail invoke={invoke} transport={transport} gmailTransport={gmailTransport} preferencesTransport={invoke} navigationTarget={navigationTarget} openDefaultBrowserSettings={openDefaultBrowserSettings} openMailLink={openMailLink} workspaceActive={active} models={options.models} isolated={options.isolated} sampleDraftFile={options.sampleDraftFile}/>;
    const workspace = batch?.workspace();
    const content = workspace && batch
      ? <MailAttachmentBatch key={workspace} invoke={batch.invoke} workspaceActive={active}>{mail}</MailAttachmentBatch> : mail;
    const preview = options.isolated === true && options.previewSampleText
      ? <MailSamplePreview.Provider value={options.previewSampleText}>{content}</MailSamplePreview.Provider> : content;
    root?.render(options.isolated === true && options.sampleRead
      ? <MailSampleRead.Provider value={options.sampleRead}>{preview}</MailSampleRead.Provider> : preview);
  }
  return {
    renderNavigation(el:HTMLElement){
      navigationTarget ??= document.createElement("div");
      navigationTarget.className = "mail-workspace-navigation";
      navigationTarget.id = "mail-workspace-directory";
      if (navigationTarget.parentElement !== el) el.append(navigationTarget);
    },
    renderContent(el:HTMLElement){
      active = true;
      if(!mount){mount=document.createElement("div");mount.className="plugin-app-mount";root=createRoot(mount)}
      if(mount.parentNode!==el)el.append(mount);
      render();
    },
    deactivate(){active = false;render()},destroy(){active = false;root?.unmount();root=null;mount?.remove();mount=null;navigationTarget?.remove();navigationTarget=undefined},
    handlesCommand(id:string){return id==="mail.open"},executeCommand(){},async refresh(){},async setTarget(){render()}
  };
}
