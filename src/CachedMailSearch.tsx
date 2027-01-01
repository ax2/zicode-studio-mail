import { MailStar } from "./MailStars";
import { MailSearchRefresh } from "./MailSearchRefresh";
import { captureSearchPosition, MailSearchFailure, type SearchFailure } from "./MailSearchFailure";
import { emptyFilters, MailSearchViews, type SearchFilters } from "./MailSearchViews";
import { MailReadStatus } from "./MailMessageHeader";
import { SearchReadAction, useSearchReadSnapshot } from "./SearchReadAction";
import { useAutomaticBodyDownload } from "./mail-body-download";
import { useAutoRead } from "./mail-auto-read";
import { useSearchDraft } from "./use-search-draft";
import { needsInlineImages } from "./mail-body-images";
import { cachedBodyFailure } from "./mail-body-scope";
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { t } from "@zicode/studio-sdk";
import { MailAttachments, MailAttachmentReturn, MailSamplePreview } from "./MailAttachments";
import type { CreateMailReply } from "./GmailInbox";
import { MailBody } from "./MailBody";
import { MailDraftWarning } from "./MailMessageActions";
import { MailPaneDivider, useMailPaneStyle } from "./MailPaneSizing";
import { readMailDirectory } from "./mail-directory-read";
import type { MailReadingLayout } from "./MailInboxLayout";
import type { SearchTargets } from "./MailListActions";
import { useMailListFilters } from "./use-mail-list-filters";
import { useSearchResultFocus } from "./use-search-result-focus";
import { searchBodyAccess, type SearchMailBody } from "./mail-search-body";
import {
  hasSearchOwner, InvalidSearchPage, searchPage,
  type SearchAccount as Account, type SearchHit as Hit, type SearchPage as Page,
} from "./mail-search-page";
import { useRefreshMailStars } from "./mail-star-snapshots";
import type { Invoke } from "./index";

function subscribeConnectionChange(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

type Folder = { id: string; name: string };
type Reading = { hit: Hit; refreshing?: boolean } & (
  { status: "loading" } | { status: "missing"; error?: string } |
  { status: "failed"; error: string } | { status: "ready"; body: SearchMailBody }
);
type ReadingRequest = { hit: Hit; pending: boolean; canDownload: boolean };

function isSameMessage(left: Hit, right: Hit): boolean {
  return left.account === right.account && left.provider === right.provider && left.folder === right.folder &&
    left.epoch === right.epoch && left.id === right.id;
}

type SearchProps = {
  autoMarkRead?: boolean;
  accounts: Account[]; current: string; invoke: Invoke; gmail?: Invoke; alibaba?: Invoke;
  canDownloadFromCurrent?: boolean;
  observedReadAccess: ReadonlyMap<string, boolean>;
  onReadRejected?: (account: string, provider: string) => boolean;
  onReply?: CreateMailReply;
  replyBlocked?: boolean;
  splitPanes?: boolean;
  readingLayout?: MailReadingLayout;
  sharedSurface?: SearchTargets | null;
  onReadingChange?: (reading: boolean) => void;
  active?: boolean;
  autoDownloadMessageBody?: boolean;
};

// Switching accounts resets the search pane. Keep submitted writes above that
// boundary and route receipts to the current page, matching the full hit.
function useSearchWrites() {
  const [pendingWrites, setPendingWrites] = useState(() => new Set<string>());
  const confirm = useRef<((hit: Hit, unread: boolean) => void) | null>(null);
  return { pendingWrites, setPendingWrites, confirm };
}

export function CachedMailSearch({ searchVersion, ...props }: SearchProps & { searchVersion?: number }) {
  const writes = useSearchWrites();
  return <SearchPane key={searchVersion} {...props} writes={writes} />;
}

function SearchPane({writes: { pendingWrites, setPendingWrites, confirm }, autoMarkRead = false, accounts, current, invoke, gmail, alibaba, canDownloadFromCurrent, observedReadAccess, onReadRejected, onReply, replyBlocked = false, splitPanes = false, readingLayout = "columns", active = true, autoDownloadMessageBody = false, sharedSurface, onReadingChange}: SearchProps & { writes: ReturnType<typeof useSearchWrites> }) {
  const listId = useId();
  const sizing = useMailPaneStyle(readingLayout);
  const online = useSyncExternalStore(subscribeConnectionChange, () => navigator.onLine);
  const autoDownload = useAutomaticBodyDownload(active && autoDownloadMessageBody);
  const automaticRead = useRef({ current, canDownloadFromCurrent, observedReadAccess });
  const markRead = useRef<((signal: AbortSignal) => void) | null>(null);
  const autoRead = useAutoRead(active && autoMarkRead, current, signal => markRead.current?.(signal));
  automaticRead.current = { current, canDownloadFromCurrent, observedReadAccess };
  const [stars, setStars] = useState<"starred" | "pending" | null>(null);
  const [scope, setScope] = useState(current);
  const [folder, setFolder] = useState("");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(emptyFilters);
  const filtered = Boolean(filters.sender.trim() || filters.start || filters.end);
  const canSearch = Boolean(query.trim() || (scope && (folder || filtered))) &&
    !(filters.start && filters.end && filters.start > filters.end);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [directoryFailed, setDirectoryFailed] = useState(false);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const directoryGeneration = useRef(0);
  const provider = accounts.find(account => account.id === scope)?.provider;
  const directoryInvoke = provider === "gmail" ? gmail : provider === "alibaba" ? alibaba : undefined;
  const directoryKind = provider === "gmail" ? "cachedLabels" : "cachedFolders";
  const [page, setPage] = useState<Page | null>(null);
  const receipts = useRef<{ selected: Hit; unread: boolean }[] | null>(null);
  useLayoutEffect(() => {
    confirm.current = (selected, unread) => {
      receipts.current?.unshift({ selected, unread });
      setPage(current => current && { ...current, items: current.items.map(hit =>
        isSameMessage(hit, selected) ? { ...hit, unread } : hit) });
    };
    return () => { confirm.current = null; };
  }, [confirm]);
  const [offset, setOffset] = useState(0);
  const [reading, setReading] = useState<Reading | null>(null);
  const { queryInput, readingHeading, focusOnRemoval, openedResult, resultToRestore, resultProps, filterRef } =
    useSearchResultFocus(Boolean(reading));
  const { visible, controls, hasFiles, reset: resetListFilters } = useMailListFilters(page?.items, "search", row =>
    reading?.status === "ready" && reading.body.attachments?.length && isSameMessage(row, reading.hit) ? true : row.hasAttachment, filterRef);
  useLayoutEffect(() => () => onReadingChange?.(false), [onReadingChange]);
  const [attachmentRefresh, setAttachmentRefresh] = useState<{ error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SearchFailure | null>(null);
  const [failedRefresh, setFailedRefresh] = useState<number | null>(null);
  const searchGeneration = useRef(0);
  const readingRequest = useRef<ReadingRequest | null>(null);
  const readingOwner = readingRequest.current;
  const readingAccess = reading && searchBodyAccess(reading.hit, gmail, alibaba);
  const loadingBody = reading?.status === "loading" || reading?.refreshing === true;
  const { draftActions, savingDraft, draftError, setDraftError } = useSearchDraft({
    source: readingRequest, access: readingAccess, onCreate: onReply, blocked: replyBlocked || loadingBody,
    hit: reading?.status === "ready" || reading?.status === "missing" ? reading.hit : undefined,
    files: reading?.status === "ready" ? reading.body.attachments : undefined,
    canForward: reading?.status === "ready" && Boolean(reading.body.text?.trim()) && !attachmentRefresh,
  });
  const readKey = JSON.stringify(readingAccess?.message);
  const [verifiedReadAccess, setVerifiedReadAccess] = useState<ReadingRequest | null>(null);
  const [failedReadAccess, setFailedReadAccess] = useState<{ owner: ReadingRequest; attempt: number } | null>(null);
  const [readAccessAttempt, setReadAccessAttempt] = useState(0);
  const previewSample = useContext(MailSamplePreview);
  const needsRemoteAccess = reading?.status === "missing" || Boolean(draftError?.refresh) ||
    Boolean(!previewSample && reading?.status === "ready" && reading.body.attachments?.length);
  const unknownSource = Boolean(readingOwner && readingOwner.hit.account !== current &&
    !observedReadAccess.has(readingOwner.hit.account));
  useEffect(() => {
    if (!unknownSource || !needsRemoteAccess || !readingOwner || verifiedReadAccess === readingOwner) return;
    let active = true;
    const access = searchBodyAccess(readingOwner.hit, gmail, alibaba);
    void access?.canReadRemotely().then(allowed => {
      if (!active || readingRequest.current !== readingOwner) return;
      if (allowed) {
        setFailedReadAccess(null);
        setVerifiedReadAccess(readingOwner);
      } else setFailedReadAccess({ owner: readingOwner, attempt: readAccessAttempt });
    }).catch(() => {
      if (active && readingRequest.current === readingOwner) setFailedReadAccess({ owner: readingOwner, attempt: readAccessAttempt });
    });
    return () => { active = false; };
  }, [unknownSource, needsRemoteAccess, readingOwner, verifiedReadAccess, gmail, alibaba, readAccessAttempt]);
  function canDownloadFrom(account: string): boolean {
    if (account === current) return canDownloadFromCurrent !== false;
    return observedReadAccess.get(account) ?? (verifiedReadAccess?.hit.account === account && verifiedReadAccess === readingOwner);
  }
  const canDownloadReading = reading ? canDownloadFrom(reading.hit.account) : false;
  function attachmentDirectory(hit: Hit) {
    // A Gmail hit may omit the label that scoped the search. Directory IDs are local to one account.
    if (hit.account !== scope) return hit.folder;
    const id = hit.folder || (hit.provider === "gmail" ? folder : undefined);
    if (!id || id === "INBOX") return id;
    return folders.find(item => item.id === id)?.name ?? hit.folder;
  }
  const needsConnection = readingAccess && !canDownloadReading && (reading?.status === "missing" || draftError?.refresh || attachmentRefresh);
  const connectionHint = useId();
  const searchBlocked = busy || loadingBody;
  const updatedAccounts = useRef(new Set<string>());
  const requestedOffset = useRef<number | null>(null);
  const wasActive = useRef(active);
  const displayedOffset = useRef<number | null>(null);
  const refreshRetry = useRef<HTMLButtonElement>(null);
  const refreshRetryInFlight = useRef(false);
  const pendingPageControl = useRef<HTMLButtonElement | null>(null);
  const readingArticle = useRef<HTMLElement>(null);
  useEffect(() => () => {
    ++searchGeneration.current;
    readingRequest.current = null;
  }, []);

  const abandonRefresh = useCallback(() => {
    if (!refreshRetryInFlight.current) return;
    refreshRetryInFlight.current = false;
    ++searchGeneration.current;
    receipts.current = null;
    requestedOffset.current = displayedOffset.current;
    setBusy(false);
    setError(failedRefresh !== null ? { unverified: false } : null);
  }, [failedRefresh]);
  useLayoutEffect(() => {
    if (!active) abandonRefresh();
  }, [active, abandonRefresh]);
  useEffect(() => {
    // Mail keeps its view mounted when switching applications.
    function onSwitch(event: Event) {
      const { pluginId } = (event as CustomEvent<{ pluginId: string }>).detail;
      if (pluginId !== "com.zicode.mail") abandonRefresh();
    }
    document.addEventListener("zicode:active-plugin-changed", onSwitch);
    return () => document.removeEventListener("zicode:active-plugin-changed", onSwitch);
  }, [abandonRefresh]);

  const closeReading = useCallback((account?: string) => {
    if (account && readingRequest.current?.hit.account !== account) return;
    const article = readingArticle.current;
    const active = article?.ownerDocument.activeElement;
    if (active && article?.contains(active)) focusOnRemoval.current = active;
    readingRequest.current = null;
    openedResult.current = null;
    onReadingChange?.(false);
    setReading(null);
    setAttachmentRefresh(null);
    setDraftError(null);
  }, [focusOnRemoval, openedResult, onReadingChange, setDraftError]);
  const clear=useCallback(()=>{
    resetListFilters();
    setStars(null);
    requestedOffset.current = null;
    displayedOffset.current = null;
    pendingPageControl.current = null;
    focusOnRemoval.current = null;
    ++searchGeneration.current;
    receipts.current = null;
    updatedAccounts.current.clear();
    refreshRetryInFlight.current = false;
    setBusy(false);
    setPage(null);
    closeReading();
    setError(null);
    setFailedRefresh(null);
  }, [closeReading, focusOnRemoval, resetListFilters]);
  const readDirectory = useCallback(async () => {
    if (!directoryInvoke) return;
    const request = ++directoryGeneration.current;
    setDirectoryLoading(true);
    try {
      const rows = await readMailDirectory(directoryInvoke, scope, directoryKind);
      if (request !== directoryGeneration.current) return;
      setFolders(rows ?? []);
      setDirectoryFailed(false);
    } catch {
      if (request === directoryGeneration.current) setDirectoryFailed(true);
    } finally {
      if (request === directoryGeneration.current) setDirectoryLoading(false);
    }
  }, [directoryInvoke, directoryKind, scope]);
  useEffect(() => {
    if (!directoryInvoke) return;
    function directoryChanged(event: Event) {
      if ((event as CustomEvent<string>).detail !== scope) return;
      if (event.type === "studio-mail-cache-cleared") setFolders([]);
      void readDirectory();
    }
    void readDirectory();
    window.addEventListener("studio-mail-directory-updated", directoryChanged);
    window.addEventListener("studio-mail-cache-cleared", directoryChanged);
    return () => {
      ++directoryGeneration.current;
      window.removeEventListener("studio-mail-directory-updated", directoryChanged);
      window.removeEventListener("studio-mail-cache-cleared", directoryChanged);
    };
  }, [scope, directoryInvoke, readDirectory]);
  const changeScope = useCallback((next: string) => {
    ++directoryGeneration.current;
    clear();
    setFilters(emptyFilters);
    setFolder("");
    setFolders([]);
    setDirectoryFailed(false);
    setDirectoryLoading(false);
    setScope(next);
  }, [clear]);
  const availableAccounts = useRef(accounts);
  useLayoutEffect(() => {
    availableAccounts.current = accounts;
    if (scope && !accounts.some(account => account.id === scope)) {
      changeScope(accounts.some(account => account.id === current) ? current : "");
    } else if (page?.items.some(hit => !hasSearchOwner(hit, accounts))) {
      clear();
    }
  }, [accounts, current, scope, changeScope, page, clear]);
  useEffect(() => {
    if (folder && folder !== "INBOX" && !folders.some(item => item.id === folder)) {
      setFolder("");
      setFilters(emptyFilters);
      clear();
    }
  }, [folder, folders, clear]);
  const refreshStars = useRefreshMailStars();
  const captureReads = useSearchReadSnapshot(active);
  const search = useCallback(async (start: number, background = false, button?: HTMLButtonElement, view?: SearchFilters, starMode = stars) => {
    const criteria = view ?? (filtered || (!query.trim() && folder) ? { ...filters, folder } : null);
    if ((criteria || starMode) && !scope) return;
    requestedOffset.current = start;
    const version = ++searchGeneration.current;
    const applyReads = captureReads(scope);
    refreshRetryInFlight.current = background && Boolean(button);
    const reveal = !background || button ? captureSearchPosition(queryInput.current, button) : undefined;
    setBusy(true);
    setError(null);
    if (!background) {
      pendingPageControl.current = button ?? null;
      updatedAccounts.current.clear();
      setFailedRefresh(null);
    }
    try {
      // A cache snapshot may predate a write confirmed while this page was in flight.
      // A new request (including a fallback to page one) reads a fresh snapshot.
      const readPage = (position: number) => {
        receipts.current = [];
        if (starMode) {
          return invoke<unknown>({ kind: "starredSearch", account: scope, pending: starMode === "pending", offset: position });
        }
        if (criteria) {
          return invoke<unknown>({ kind: "filteredSearch", account: scope, filters: criteria,
            query: view ? "" : query.trim(), offset: position });
        }
        return invoke<unknown>({
          kind: "search", account: scope || null, ...(folder ? { label: folder } : {}),
          query: query.trim(), offset: position,
        });
      };
      const checkPage = (value: unknown) =>
        searchPage(value, availableAccounts.current, scope, starMode ? "" : criteria?.folder ?? folder);
      let results = checkPage(await readPage(start));
      if (version !== searchGeneration.current) return;
      let nextOffset = start;
      if (start > 0 && !results.items.length) {
        // A cache change can remove all results from the requested page.
        nextOffset = 0;
        results = checkPage(await readPage(nextOffset));
        if (version !== searchGeneration.current) return;
      }
      if (!background || button) refreshStars?.(scope ? [scope] : results.items.map(hit => hit.account));
      const selected = readingRequest.current?.hit;
      const changedPage = nextOffset !== displayedOffset.current;
      const selectedWasRemoved = selected && (refreshRetryInFlight.current || updatedAccounts.current.has(selected.account)) &&
        !results.items.some(hit => isSameMessage(hit, selected));
      if (!background || changedPage || selectedWasRemoved) closeReading();
      updatedAccounts.current.clear();
      displayedOffset.current = nextOffset;
      requestedOffset.current = nextOffset;
      const focusOwner = pendingPageControl.current ?? button ?? refreshRetry.current;
      if (focusOwner && focusOwner.ownerDocument.activeElement === focusOwner) focusOnRemoval.current = focusOwner;
      setFailedRefresh(null);
      const confirmed = receipts.current;
      const accepted = confirmed?.length ? { ...results, items: results.items.map(hit => {
        const receipt = confirmed.find(row => isSameMessage(row.selected, hit));
        return receipt ? { ...hit, unread: receipt.unread } : hit;
      }) } : results;
      setPage(accepted);
      applyReads?.(accepted.items);
      setOffset(nextOffset);
    } catch (reason) {
      if (version === searchGeneration.current) {
        requestedOffset.current = displayedOffset.current;
        setError({ unverified: reason instanceof InvalidSearchPage, reveal: reveal?.() });
        if (background) setFailedRefresh(start);
      }
    } finally {
      if (version === searchGeneration.current) {
        receipts.current = null;
        pendingPageControl.current = null;
        refreshRetryInFlight.current = false;
        setBusy(false);
      }
    }
  }, [invoke, scope, query, folder, filtered, filters, stars, closeReading, focusOnRemoval, refreshStars, captureReads, queryInput]);
  useEffect(() => {
    const resumed = active && !wasActive.current;
    wasActive.current = active;
    const offset = requestedOffset.current;
    if (!resumed || offset === null) return;
    // A body can enter the cache while the search pane is hidden.
    const selectedAccount = readingRequest.current?.hit.account;
    if (selectedAccount) updatedAccounts.current.add(selectedAccount);
    void search(offset, true);
  }, [active, search]);
  function refreshResults(button: HTMLButtonElement) {
    const start = displayedOffset.current;
    if (!active || searchBlocked || refreshRetryInFlight.current || start === null || requestedOffset.current !== start) return;
    void search(start, true, button);
  }
  function navigatePage(start: number, button: HTMLButtonElement) {
    if (searchBlocked || requestedOffset.current !== displayedOffset.current) return;
    void search(start, false, button);
  }
  useEffect(()=>{
    function cacheChanged(event:Event) {
      const account=(event as CustomEvent<string>).detail;
      const pageOffset = requestedOffset.current;
      if (pageOffset === null || !account || (scope && scope !== account)) return;
      if (event.type === "studio-mail-cache-cleared") {
        setPage(previous => previous && { ...previous, items: previous.items.filter(hit => hit.account !== account) });
        closeReading(account);
      } else {
        updatedAccounts.current.add(account);
      }
      void search(pageOffset, true);
    }
    if (stars) window.addEventListener("studio-mail-stars-updated",cacheChanged);
    window.addEventListener("studio-mail-cache-cleared",cacheChanged);
    window.addEventListener("studio-mail-cache-updated",cacheChanged);
    return ()=>{
      window.removeEventListener("studio-mail-stars-updated",cacheChanged);
      window.removeEventListener("studio-mail-cache-cleared",cacheChanged);
      window.removeEventListener("studio-mail-cache-updated",cacheChanged);
    };
  },[scope,search,closeReading,stars]);
  async function open(
    hit: Hit,
    action: "cache" | "download" | "reply-refresh" | "attachment-refresh" = "cache",
    resultButton?: HTMLButtonElement,
  ) {
    const previous = readingRequest.current;
    const download = action !== "cache";
    const replyRefresh = action === "reply-refresh";
    const refreshingAttachments = action === "attachment-refresh";
    const original = (replyRefresh || refreshingAttachments) && reading?.hit === hit ? reading : null;
    const mayDownload = replyRefresh ? original && draftError?.refresh
      : refreshingAttachments ? original?.status === "ready" && attachmentRefresh
      : previous?.canDownload;
    if (download && (!canDownloadFrom(hit.account) || previous?.hit !== hit || !mayDownload)) return;
    if (previous?.pending && isSameMessage(previous.hit, hit)) return;
    if (action === "cache" && attachmentRefresh && previous && isSameMessage(previous.hit, hit)) return;
    if (resultButton || action === "download") autoRead.begin(hit.unread);
    else autoRead.cancel();
    const request = { hit, pending: true, canDownload: false };
    // Reveal the compact pane in the same commit as the heading, before focus moves.
    onReadingChange?.(true);
    if (resultButton) openedResult.current = { button: resultButton, focusPending: true };
    readingRequest.current = request;
    // An explicit online action keeps the selected message but replaces the pending read request.
    if (download && previous && verifiedReadAccess === previous) setVerifiedReadAccess(request);
    if (!original) {
      setAttachmentRefresh(null);
      setDraftError(null);
    }
    const access = searchBodyAccess(hit, gmail, alibaba);
    if (!access) {
      request.pending = false;
      setReading({ hit, status: "missing" });
      return;
    }
    setReading(original ? { ...original, refreshing: true } : { hit, status: "loading" });
    const mayDownloadBody = resultButton && !download ? autoDownload.begin() : undefined;
    function mayDownloadAutomatically() {
      const policy = automaticRead.current;
      const knownDenied = hit.account === policy.current ? policy.canDownloadFromCurrent === false
        : policy.observedReadAccess.get(hit.account) === false;
      return mayDownloadBody?.() && !knownDenied && readingRequest.current === request;
    }
    const allowedAtOpen = mayDownloadAutomatically();
    let remoteRead = download;
    try {
      let body = await access.read(download);
      if (allowedAtOpen && (!body || needsInlineImages(body)) && mayDownloadAutomatically()) {
        const allowed = canDownloadFrom(hit.account) ||
          (hit.account !== current && !observedReadAccess.has(hit.account) && await access.canReadRemotely().catch(() => false));
        if (allowed && mayDownloadAutomatically()) {
          remoteRead = true;
          const cached = body;
          body = await access.read(true).catch(error => {
            if (cached) return cached;
            throw error;
          });
        }
      }
      if (readingRequest.current !== request) return;
      if (original && !body) throw Error(replyRefresh ? "gmail_reply_metadata_missing" : "mail_cache_empty");
      request.canDownload = !body;
      if (original) {
        setAttachmentRefresh(null);
        setDraftError(null);
      }
      if (body?.attachments?.length && hit.hasAttachment !== true) {
        setPage(current => current && { ...current, items: current.items.map(row =>
          isSameMessage(row, hit) ? { ...row, hasAttachment: true } : row) });
      }
      setReading(body ? { hit, status: "ready", body } : { hit, status: "missing" });
    } catch (reason) {
      if (readingRequest.current !== request) return;
      if (remoteRead && /^(?:Error:\s*)?(?:gmail_reauthorize|mail_client_password_or_admin_policy)$/.test(String(reason))) {
        if (onReadRejected && !onReadRejected(hit.account, hit.provider)) {
          request.canDownload = previous?.canDownload ?? false;
          setReading(original ?? { hit, status: "missing" });
          return;
        }
      }
      const message = remoteRead ? access.error(reason) : t(cachedBodyFailure(reason));
      if (original) {
        request.canDownload = previous?.canDownload ?? false;
        setReading(original);
        if (refreshingAttachments) setAttachmentRefresh({ error: message });
        else setDraftError({ message, refresh: true });
      } else {
        request.canDownload = remoteRead;
        setReading({ hit, status: remoteRead ? "missing" : "failed", error: message });
      }
    } finally {
      request.pending = false;
    }
  }
  function returnToResults() {
    resultToRestore.current = { button: openedResult.current?.button };
    closeReading();
  }
  const results = <>
    <form className={splitPanes ? "mail-search-form" : undefined} onSubmit={event => {
      event.preventDefault();
      if (!searchBlocked && canSearch) void search(0);
    }}>
      <div className="mail-search-query">
        <label>{t("Search cached mail")}
          <input ref={queryInput} className="ui-input" type="search" maxLength={128} value={query}
            onChange={event => { clear(); setQuery(event.target.value); }} />
        </label>
        <button className={splitPanes ? "ui-button ui-button--primary" : "ui-button"} type="submit"
          disabled={!canSearch} aria-disabled={searchBlocked || undefined}>{t("Search")}</button>
        {splitPanes && <button className="ui-button ui-button--ghost" type="button" disabled={!query && !filtered && !stars && !busy && !error && !page}
          onClick={() => { clear(); setQuery(""); setFilters(emptyFilters); queryInput.current?.focus(); }}>{t("Clear search")}</button>}
      </div>
      {(error || failedRefresh !== null) && <MailSearchFailure error={error}>
        {splitPanes && error && failedRefresh === null && !page && <button className="ui-button" type="button"
          aria-disabled={searchBlocked || undefined} onClick={() => {
            if (!searchBlocked) { queryInput.current?.focus(); void search(0); }
          }}>{t("Retry search")}</button>}
        {failedRefresh !== null && <button ref={refreshRetry} className="ui-button" type="button"
          aria-disabled={searchBlocked || undefined} onClick={event => {
            if (!searchBlocked) void search(failedRefresh, true, event.currentTarget);
          }}>{t("Retry cached search")}</button>}
      </MailSearchFailure>}
      <div className="mail-search-filters">
      <label>{t("Search scope")}<select className="ui-select" value={scope} onChange={e => changeScope(e.target.value)}>
        {accounts.map(a=><option key={a.id} value={a.id}>{a.address} · {a.provider==="gmail"?t("Gmail"):t("Alibaba Mail")}</option>)}
        <option value="">{t("All local mail accounts")}</option>
      </select></label>
      {scope && <label>{t(provider === "gmail" ? "Search Gmail label" : "Search IMAP folder")}
        <select className="ui-select" value={folder} onChange={e => { clear(); setFolder(e.target.value); }}>
          <option value="">{t(provider === "gmail" ? "All Gmail labels" : "All folders")}</option>
          <option value="INBOX">{t("Inbox")}</option>
          {folders.filter(item => item.id !== "INBOX").map(item =>
            <option key={item.id} value={item.id} translate="no">{item.name}</option>)}
        </select>
      </label>}
      </div>
      {scope && provider && <div className="mail-star-filters">
        {(["starred", "pending"] as const).map(mode => <button key={mode} type="button"
          className="ui-button ui-button--sm" aria-pressed={stars === mode} disabled={searchBlocked}
          onClick={() => {
            clear();
            if (stars === mode) return;
            setStars(mode);
            setFolder("");
            setQuery("");
            setFilters(emptyFilters);
            void search(0, false, undefined, undefined, mode);
          }}>{t(mode === "starred" ? "Starred across folders" : "Unsynced stars")}</button>)}
      </div>}
      {scope && provider && <MailSearchViews key={scope} account={scope} gmail={provider === "gmail"} invoke={invoke}
        filters={{ ...filters, folder }} folders={folders} blocked={searchBlocked}
        onEdit={next => { clear(); setFilters(next); }}
        onApply={view => {
          clear();
          setQuery("");
          setFilters({ sender: view.sender, start: view.start, end: view.end });
          setFolder(view.folder);
          void search(0, false, undefined, view, null);
        }} />}
      {directoryFailed && <>
        <p role="status">{t("Could not read saved labels or folders.")}</p>
        <button className="ui-button" type="button" disabled={directoryLoading} onClick={() => void readDirectory()}>
          {t("Retry saved labels or folders")}
        </button>
      </>}
    </form>
    {splitPanes && <p className="mail-search-cache-scope" role={online ? undefined : "status"}>
      {t(online ? "Search covers mail saved on this device." : "Offline. Showing mail saved on this device.")}
    </p>}
    {busy && !(page && sharedSurface?.refresh) && <p role="status">{t("Searching messages…")}</p>}
    {page && <>
      {controls()}
      <ul className="mail-inbox-list">{visible.map((hit, index)=><li className="mail-search-star-row" key={JSON.stringify([hit.account,hit.provider,hit.folder,hit.epoch,hit.id])}>
        <button className="ui-button" type="button" {...resultProps(index, Boolean(reading && isSameMessage(reading.hit, hit)))}
          onClick={event => void open(hit, "cache", event.currentTarget)}><strong translate="no">{hit.subject || t("No subject")}</strong>
          <small className="mail-message-list-meta">
            <span translate="no">{hit.sender} · {hit.address}{hit.folder && <> · {hit.folder === "INBOX" ? t("Inbox") : hit.folder}</>}</span>
            <MailReadStatus unread={hit.unread} />
            {hasFiles(hit) && <> · {t("Attachments")}</>}
          </small>
        </button>
        {hit.provider === "gmail" ? <MailStar message={{ accountId: hit.account, id: hit.id }} starred={hit.starred} subject={hit.subject} />
          : hit.epoch && hit.folder ? <MailStar message={{ accountId: hit.account, folder: hit.folder, uidValidity: hit.epoch, uid: Number(hit.id) }} starred={hit.starred} subject={hit.subject} /> : null}
      </li>)}</ul>
      {offset>0 && <button className="ui-button" type="button" aria-disabled={searchBlocked || undefined} onClick={event => navigatePage(offset - 40, event.currentTarget)}>{t("Previous")}</button>}
      {page.more && <button className="ui-button" type="button" aria-disabled={searchBlocked || undefined} onClick={event => navigatePage(offset + 40, event.currentTarget)}>{t("Next")}</button>}
    </>}
  </>;
  const selectedHit = reading && page?.items.find(hit => isSameMessage(hit, reading.hit));
  const reader = reading && <article ref={readingArticle} aria-label={t("Cached message")} aria-busy={loadingBody || savingDraft}>
      <MailReadStatus unread={selectedHit?.unread} />
      <h3 ref={readingHeading} tabIndex={-1} translate="no">{reading.hit.subject||t("No subject")}</h3>
      <div className="ui-toolbar mail-message-actions">
        <button className="ui-button ui-button--sm" type="button" onClick={returnToResults}>{t("Back to search results")}</button>
        {readingAccess && selectedHit && <MailStar message={readingAccess.message} starred={selectedHit.starred} subject={selectedHit.subject} />}
        {readingAccess && selectedHit && typeof selectedHit.unread === "boolean" && reading.status === "ready" &&
          <SearchReadAction key={readKey} message={readingAccess.message} invoke={readingAccess.invoke}
            writing={pendingWrites.has(readKey)}
            onWriting={writing => setPendingWrites(current => {
              const next = new Set(current);
              if (writing) next.add(readKey);
              else next.delete(readKey);
              return next;
            })}
            markRead={markRead} cancelAutoRead={autoRead.cancel}
            describe={readingAccess.error} unread={selectedHit.unread} blocked={!active || searchBlocked}
            onConfirmed={unread => confirm.current?.(selectedHit, unread)}
            onUncertain={() => window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: selectedHit.account }))} />}
      </div>
      <p translate="no">{reading.hit.sender} · {reading.hit.address}</p>
      {reading.status === "loading" && <p role="status">{t("Loading…")}</p>}
      {(reading.status === "failed" || reading.status === "missing") && reading.error && <p role="alert">{reading.error}</p>}
      {reading.status === "failed" && readingAccess && <button className="ui-button" type="button" onClick={() => {
        if (readingRequest.current?.hit === reading.hit) void open(reading.hit);
      }}>{t("Try again")}</button>}
      {needsConnection && <p id={connectionHint}>{t("Connect this mail account to download the message body.")}</p>}
      {unknownSource && readingOwner && failedReadAccess?.owner === readingOwner && failedReadAccess.attempt === readAccessAttempt && <button className="ui-button" type="button" onClick={() => {
        setFailedReadAccess(null);
        setReadAccessAttempt(attempt => attempt + 1);
      }}>{t("Retry saved mail connection")}</button>}
      {reading.status === "missing" && <>
        {!needsConnection && !reading.error && <p>{t(readingAccess ? "This message is not available offline. Download it explicitly to read it." : "No message body is saved on this device.")}</p>}
        {readingAccess && !draftError?.refresh && <button className="ui-button" type="button"
          aria-disabled={!canDownloadReading || undefined} aria-describedby={needsConnection ? connectionHint : undefined}
          onClick={() => void open(reading.hit, "download")}>
          {t("Download message body")}
        </button>}
      </>}
      {reading.status === "ready" && <>
        {reading.body.bodyLimited && <p>{t("Some message text exceeds the reading limit.")}</p>}

        {readingAccess && <MailAttachments key={JSON.stringify(readingAccess.message)} items={reading.body.attachments}
          invoke={readingAccess.invoke} message={readingAccess.message} messageTitle={reading.hit.subject}
          origin={{ address: reading.hit.address, directory: attachmentDirectory(reading.hit), sender: reading.hit.sender }}
          canDownload={canDownloadReading} stale={attachmentRefresh !== null}
          onReauthorize={onReadRejected && (() => { onReadRejected(reading.hit.account, reading.hit.provider); })}
          onStale={() => {
            if (readingOwner && readingRequest.current === readingOwner) setAttachmentRefresh({});
          }}/>}
        <MailBody key={JSON.stringify([reading.hit.provider, reading.hit.folder, reading.hit.epoch, reading.hit.id])}
          observe={autoRead.observe}
          text={reading.body.text} html={reading.body.html} inlineImages={reading.body.inlineImages} account={reading.hit.account}/>
        {readingAccess && Boolean(reading.body.attachments?.length) && <MailAttachmentReturn />}
      </>}
      {attachmentRefresh && <>
        <p role="status">{t("The message changed. Refresh it before downloading attachments.")}</p>
        {attachmentRefresh.error && <p role="alert">{attachmentRefresh.error}</p>}
        <button className="ui-button" type="button" aria-disabled={loadingBody || !canDownloadReading || undefined}
          aria-describedby={needsConnection ? connectionHint : undefined}
          onClick={() => void open(reading.hit, "attachment-refresh")}>{t("Refresh message for attachments")}</button>
      </>}
      {draftActions}
      {savingDraft && <p role="status">{t("Saving…")}</p>}
      {draftError && <MailDraftWarning message={draftError.message} />}
      {draftError?.refresh && readingAccess && <button className="ui-button" type="button"
        disabled={loadingBody || savingDraft || replyBlocked}
        aria-disabled={!canDownloadReading || undefined} aria-describedby={needsConnection ? connectionHint : undefined}
        onClick={() => void open(reading.hit, "reply-refresh")}>
        {t("Refresh message to reply")}
      </button>}
    </article>;

  if (!splitPanes) return <fieldset><legend>{t("Search cached inboxes")}</legend>{results}{reader}</fieldset>;
  if (sharedSurface !== undefined) return sharedSurface && <>
    {sharedSurface.refresh && createPortal(<MailSearchRefresh available={active && Boolean(page)}
      blocked={searchBlocked} busy={busy && Boolean(page)} onRefresh={refreshResults} />, sharedSurface.refresh)}
    {createPortal(results, sharedSurface.list)}
    {createPortal(reader ?? <p>{t("Choose a search result to read.")}</p>, sharedSurface.reader)}
  </>;
  return <div className="mail-inbox-layout mail-search-layout" style={sizing} data-resizable={sizing ? "" : undefined}
    data-external-directory="" data-reading-layout={readingLayout} data-reading={reading ? "" : undefined}>
    <section id={listId} className="mail-inbox-messages" aria-label={t("Search results")}>{results}</section>
    <MailPaneDivider key={readingLayout} pane={readingLayout} controls={listId} />
    <section className="mail-inbox-reader" aria-label={t("Reading pane")}>
      {reader ?? <p>{t("Choose a search result to read.")}</p>}
    </section>
  </div>;
}
