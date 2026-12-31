import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { t } from "@zicode/studio-sdk";
import { MailPreviewActive } from "./MailAttachments";
import { MailActionIcon } from "./MailActionIcon";
import { MailPaneDivider, useMailPaneStyle } from "./MailPaneSizing";
import { MailSearchSurface } from "./MailListActions";
import type { MailPane } from "./index";

export type DirectoryEntry = { id: string; name: string; delimiter?: string | null; type?: string; specialUse?: string;
  folderVersion?: 1; revision?: string; editable?: boolean; empty?: boolean;
};
export type MailReadingLayout = "columns" | "rows";
type DirectoryProvider = "gmail" | "imap";
type DirectoryNode = { row: DirectoryEntry; index: number; caption: string; children: DirectoryNode[] };
export const MailDirectoryContext = createContext<{ target: HTMLElement | null; activePane: MailPane } | undefined>(undefined);

function folderIcon(row: DirectoryEntry, provider: DirectoryProvider) {
  if (row.id === "INBOX") return "inbox";
  if (provider === "gmail") {
    if (row.type === "system") {
      switch (row.id) {
        case "SENT": return "sent";
        case "DRAFT": return "drafts";
        case "ALL": return "archive";
        case "SPAM": return "junk";
        case "TRASH": return "trash";
      }
    }
    return "label";
  }
  switch (row.specialUse) {
    case "sent": return "sent";
    case "drafts": return "drafts";
    case "archive": return "archive";
    case "junk": return "junk";
    case "trash": return "trash";
    default: return "folder";
  }
}

function shortcutRank(row: DirectoryEntry, provider: DirectoryProvider) {
  if (row.id === "INBOX") return 0;
  const role = provider === "imap" ? row.specialUse : row.type === "system"
    ? { SENT: "sent", DRAFT: "drafts", TRASH: "trash" }[row.id as "SENT" | "DRAFT" | "TRASH"] : undefined;
  const index = ["sent", "drafts", "archive", "trash"].indexOf(role ?? "");
  if (index !== -1) return index + 1;
  return Infinity;
}

export function loadedUnreadCount(messages: readonly { unread?: boolean }[] | undefined) {
  if (!messages?.length) return undefined;
  const count = messages.filter(message => message.unread === true).length;
  return count > 0 || messages.every(message => message.unread === false) ? count : undefined;
}

function buildDirectoryTree(options: DirectoryEntry[], provider: DirectoryProvider) {
  const nodes = options.map((row, index): DirectoryNode => ({ row, index, caption: row.name, children: [] }));
  const roots: DirectoryNode[] = [];
  const byPath = new Map<string, DirectoryNode | null>();
  const parents = new Map<string, string>();
  // Gmail labels expose paths in the names of user labels, without a separate parent ID.
  const separator = (row: DirectoryEntry) => provider === "gmail"
    ? row.type === "user" ? "/" : undefined
    : row.delimiter || undefined;
  const path = (row: DirectoryEntry) => provider === "gmail" ? row.name : row.id;
  const key = (dir: string, delimiter: string) => JSON.stringify([dir, delimiter]);

  for (const node of nodes) {
    const delimiter = separator(node.row);
    if (!delimiter) continue;
    const index = key(path(node.row), delimiter);
    byPath.set(index, byPath.has(index) ? null : node);
  }
  for (const node of nodes) {
    const delimiter = separator(node.row);
    const address = path(node.row);
    const split = delimiter ? address.lastIndexOf(delimiter) : -1;
    const parent = delimiter && split > 0 && split + delimiter.length < address.length
      ? byPath.get(key(address.slice(0, split), delimiter)) : undefined;
    if (!parent || !delimiter) {
      roots.push(node);
      continue;
    }
    const prefix = parent.row.name + delimiter;
    if (node.row.name.startsWith(prefix)) node.caption = node.row.name.slice(prefix.length);
    parent.children.push(node);
    parents.set(node.row.id, parent.row.id);
  }
  roots.sort((a, b) => shortcutRank(a.row, provider) - shortcutRank(b.row, provider));
  return { roots, parents };
}

function revealFolder(id: string, parents: Map<string, string>, collapsed: Set<string>) {
  let parent = parents.get(id);
  while (parent) {
    collapsed.delete(parent);
    parent = parents.get(parent);
  }
}

export function directoryAfterChange(rows: DirectoryEntry[], provider: DirectoryProvider, current: string,
  collapsed: readonly string[] = [], moved?: ReadonlyMap<string, string>) {
  const destination = moved?.get(current);
  const selected = destination ?? (rows.some(row => row.id === current) ? current : "INBOX");
  if (!moved?.size || !collapsed.length) return { current: selected };
  const next = new Set(collapsed.map(id => moved.get(id) ?? id));
  if (destination) revealFolder(destination, buildDirectoryTree(rows, provider).parents, next);
  const changed = next.size !== collapsed.length || collapsed.some(id => !next.has(id));
  return { current: selected, collapsed: changed ? [...next] : undefined };
}

export function MailboxDirectory({ directories, provider, current, label, onSelect, keepCurrent,
  collapsedBranches, onCollapsedChange, children, disabled, inactive, unreadCount }: {
  directories: DirectoryEntry[];
  provider: DirectoryProvider;
  current: string;
  label: string;
  onSelect: (id: string, expandedBranches?: readonly string[]) => void;
  keepCurrent?: boolean;
  collapsedBranches?: readonly string[];
  onCollapsedChange?: (collapsed: readonly string[]) => void;
  children?: ReactNode;
  disabled?: boolean;
  inactive?: boolean;
  unreadCount?: number;
}) {
  const baseId = useId();
  const showingFolder = (useContext(MailDirectoryContext)?.activePane ?? "inbox") === "inbox";
  const unreadDescription = !inactive && unreadCount !== undefined
    ? t("{count} confirmed unread in loaded messages").replace("{count}", String(unreadCount)) : undefined;
  const collapsed = new Set(collapsedBranches);
  const byId = new Map(directories.map(row => [row.id, row]));
  const inbox = byId.get("INBOX");
  const revision = inbox?.revision;
  const name = byId.get(current)?.name;
  const selectedButton = useRef<HTMLButtonElement>(null);
  const previous = useRef({ revision, current, name });
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { revision, current, name };
    if (!revision || !before.revision || before.revision === revision ||
        (before.current === current && before.name === name)) return;
    // The editor can fill the entire directory pane. Leave keyboard focus where the user put it.
    const target = selectedButton.current;
    if (!target || target.closest("[hidden], .plugin-surface-hidden")) return;
    const doc = target.ownerDocument;
    if (doc.activeElement === doc.body || doc.activeElement === target) {
      target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [revision, current, name]);
  // Both providers have a protocol-defined Inbox, including before directory sync.
  if (inbox || !inactive) {
    byId.set("INBOX", { ...inbox, id: "INBOX", name: t("Inbox") });
  }
  const options = [...byId.values()].sort((a, b) => shortcutRank(a, provider) - shortcutRank(b, provider));
  if (keepCurrent && !options.some(row => row.id === current)) {
    // A cached IMAP folder can still be open when reading its saved directory has failed.
    options.push({ id: current, name: current });
  }
  const { roots, parents } = buildDirectoryTree(options, provider);
  const shortcuts = options.filter(row => parents.has(row.id) && Number.isFinite(shortcutRank(row, provider)));
  const labels = new Map<string, number>();
  for (const row of options) labels.set(row.name, (labels.get(row.name) ?? 0) + 1);
  function folderLabel(row: DirectoryEntry) {
    return labels.get(row.name) === 1 ? row.name
      : t("{name} ({id})").replace("{name}", () => row.name).replace("{id}", () => row.id);
  }
  function chooseFolder(id: string) {
    const next = new Set(collapsed);
    revealFolder(id, parents, next);
    const expandedBranches = next.size !== collapsed.size ? [...next] : undefined;
    if (expandedBranches && !inactive) onCollapsedChange?.(expandedBranches);
    onSelect(id, expandedBranches);
  }
  function toggleBranch(id: string) {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    onCollapsedChange?.([...next]);
  }
  function branch({ row, index, caption, children: entries }: DirectoryNode): ReactNode {
    const group = entries.length > 0;
    const expanded = !collapsed.has(row.id);
    const groupId = `${baseId}-directory-${index}`;
    return (
      <li key={row.id}>
        <div className="mail-directory-item" data-branch={group ? "" : undefined}>
          {group && <button
            className="ui-icon-button ui-icon-button--sm mail-directory-toggle"
            type="button"
            data-keep-function-area-open aria-expanded={expanded}
            aria-controls={groupId}
            aria-label={t(expanded ? "Collapse {folder}" : "Expand {folder}").replace("{folder}", () => folderLabel(row))}
            onClick={() => toggleBranch(row.id)}
          ><MailActionIcon kind="chevron" /></button>}
          <button
            className="ui-button ui-button--ghost mail-directory-open mail-directory-folder"
            type="button"
            data-keep-function-area-open={inactive || undefined}
            aria-label={caption === row.name ? undefined : folderLabel(row)}
            aria-description={current === row.id ? unreadDescription : undefined}
            ref={showingFolder && !inactive && current === row.id ? selectedButton : undefined}
            aria-current={showingFolder && !inactive && current === row.id ? "page" : undefined}
            onClick={() => chooseFolder(row.id)}
          >
            <MailActionIcon kind={folderIcon(row, provider)} />
            <span className="mail-directory-title">
              <span translate={row.id === "INBOX" ? undefined : "no"}>{caption}</span>
              {labels.get(row.name) !== 1 && <small translate="no">{row.id}</small>}
            </span>
            {current === row.id && unreadDescription && (
              <span className="ui-badge mail-directory-unread" title={unreadDescription} aria-hidden="true">{unreadCount}</span>
            )}
          </button>
        </div>
        {group && <ul id={groupId} hidden={!expanded}>{entries.map(branch)}</ul>}
      </li>
    );
  }

  const controls = (
    <fieldset className="mail-directory-controls" disabled={disabled}>
        {!inactive && <label className="mail-directory-picker">{label}
          <select className="ui-select ui-select--sm" value={options.some(row => row.id === current) ? current : ""}
            aria-description={unreadDescription} onChange={event => chooseFolder(event.target.value)}>
            {!options.some(row => row.id === current) && <option value="" disabled>{t("Select a folder")}</option>}
            {options.map(row => <option key={row.id} value={row.id} translate={row.id === "INBOX" ? undefined : "no"}>
              {folderLabel(row)}
            </option>)}
          </select>
        </label>}
        <ul className="mail-directory-list">
          {roots.filter(node => Number.isFinite(shortcutRank(node.row, provider))).map(branch)}
          {shortcuts.map(row =>
            <li key={row.id}><button className="ui-button ui-button--ghost mail-directory-open mail-directory-folder" type="button"
              data-keep-function-area-open={inactive || undefined}
              aria-label={t("Open shortcut to {folder}").replace("{folder}", () => folderLabel(row))}
              onClick={() => chooseFolder(row.id)}>
              <MailActionIcon kind={folderIcon(row, provider)} />
              <span className="mail-directory-title">{folderLabel(row)}</span>
            </button></li>)}
          {roots.filter(node => !Number.isFinite(shortcutRank(node.row, provider))).map(branch)}
        </ul>
        {children}
    </fieldset>
  );
  return inactive ? controls : (
    <nav className="mail-inbox-directory" aria-label={t("Mailbox folders")}>
      {controls}
    </nav>
  );
}

export function MailInboxLayout({ directory, messages, reader, header, directoryKey, layout = "columns", onLeaveReader }: {
  onLeaveReader?: () => void;
  directory: ReactNode;
  messages: (openReader: (origin: HTMLButtonElement) => void) => ReactNode;
  reader: ReactNode;
  header?: ReactNode;
  directoryKey?: string;
  layout?: MailReadingLayout;
}) {
  const [reading, setReading] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLButtonElement>(null);
  const readerPane = useRef<HTMLElement>(null);
  const listPane = useRef<HTMLElement>(null);
  const compactBack = useRef<HTMLButtonElement>(null);
  const focusTarget = useRef<"reader" | "messages" | null>(null);
  const hasReader = Boolean(reader);
  const target = useContext(MailDirectoryContext)?.target;
  const search = useContext(MailSearchSurface);
  const setSearchTargets = search?.setTargets;
  const searchActive = search?.active === true;
  const previewActive = useContext(MailPreviewActive);
  const [retainedVisible, setRetainedVisible] = useState(false);
  // Back keeps the current message mounted but hides it in compact layouts.
  // It can become visible again without a click when the pane grows wider.
  useLayoutEffect(() => {
    const pane = readerPane.current;
    if (!pane || reading || !hasReader || searchActive || !previewActive) {
      setRetainedVisible(false);
      return;
    }
    const sync = () => setRetainedVisible(pane.getClientRects().length > 0);
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [reading, hasReader, searchActive, previewActive]);
  const searchList = useRef<HTMLDivElement>(null);
  const searchReader = useRef<HTMLDivElement>(null);
  const inboxList = useRef<HTMLDivElement>(null);
  const inboxScroll = useRef(0);
  const readerScroll = useRef({ folder: 0, search: 0 });
  const scrollDirectory = useRef(directoryKey);
  const listId = useId();
  const sizing = useMailPaneStyle(layout);
  useLayoutEffect(() => {
    if (!setSearchTargets || !searchList.current || !searchReader.current) return;
    setSearchTargets({ list: searchList.current, reader: searchReader.current });
    return () => setSearchTargets(null);
  }, [setSearchTargets]);
  useLayoutEffect(() => {
    if (scrollDirectory.current === directoryKey) return;
    scrollDirectory.current = directoryKey;
    inboxScroll.current = 0;
    readerScroll.current.folder = 0;
    if (inboxList.current) inboxList.current.scrollTop = 0;
    if (readerPane.current && !searchActive) readerPane.current.scrollTop = 0;
  }, [directoryKey, searchActive]);
  useLayoutEffect(() => {
    const pane = readerPane.current;
    if (pane) pane.scrollTop = searchActive ? readerScroll.current.search : readerScroll.current.folder;
  }, [searchActive]);
  useLayoutEffect(() => {
    const compactReader = reading && Boolean(compactBack.current?.getClientRects().length);
    if (!searchActive && !compactReader && inboxList.current) inboxList.current.scrollTop = inboxScroll.current;
  }, [searchActive, reading]);

  useLayoutEffect(() => {
    if (reading && !hasReader) {
      focusTarget.current = "messages";
      setReading(false);
      return;
    }
    if (focusTarget.current === "reader" && reading && hasReader) {
      focusTarget.current = null;
      // The back button has a layout box only in the compact reader.
      if (compactBack.current?.getClientRects().length) readerPane.current?.focus();
    } else if (focusTarget.current === "messages" && !reading) {
      focusTarget.current = null;
      if (listPane.current?.closest("[hidden], [inert]")) return;
      const trigger = origin.current;
      if (trigger?.isConnected && !trigger.matches(":disabled")) trigger.focus();
      else listPane.current?.focus();
    }
  }, [hasReader, reading]);

  useLayoutEffect(() => {
    const element = surface.current;
    const back = compactBack.current;
    if (searchActive || !reading || !hasReader || !element || !back || typeof ResizeObserver === "undefined") return;
    const doc = element.ownerDocument;
    let compact = back.getClientRects().length > 0;
    let previousFocus = element.contains(doc.activeElement) ? doc.activeElement : null;
    const rememberFocus = (event: FocusEvent) => {
      if (!(event.target instanceof Element) || event.target === doc.body) return;
      previousFocus = element.contains(event.target) ? event.target : null;
    };
    const releaseOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !element.contains(event.target)) previousFocus = null;
    };
    const observer = new ResizeObserver(() => {
      if (!element.getClientRects().length) return;
      const nextCompact = back.getClientRects().length > 0;
      if (compact === nextCompact) return;
      compact = nextCompact;
      // CSS can hide the focused message or Back button before the resize callback.
      const focused = doc.activeElement === doc.body ? previousFocus : doc.activeElement;
      if (focused && element.contains(focused) && !focused.getClientRects().length) {
        readerPane.current?.focus({ preventScroll: true });
      }
    });
    doc.addEventListener("focusin", rememberFocus);
    doc.addEventListener("pointerdown", releaseOutsidePointer);
    observer.observe(element);
    return () => {
      observer.disconnect();
      doc.removeEventListener("focusin", rememberFocus);
      doc.removeEventListener("pointerdown", releaseOutsidePointer);
    };
  }, [hasReader, reading, searchActive]);

  return (
    <div ref={surface} className="mail-inbox-layout" style={sizing} data-resizable={sizing ? "" : undefined} data-reading-layout={layout}
      data-external-directory={target !== undefined ? "" : undefined} data-shared-mail-search={search ? "" : undefined}
      data-reading={(searchActive ? search?.hasResult : reading && hasReader) ? "" : undefined}>
      {target === undefined ? directory : target && createPortal(directory, target)}
      <section id={listId} className="mail-inbox-messages" aria-label={t(searchActive ? "Search results" : "Message list")} ref={listPane} tabIndex={-1}>
        {header}
        {search && <div ref={searchList} className="mail-list-mode mail-search-layout" hidden={!searchActive}/>}
        <div ref={inboxList} className="mail-list-mode" hidden={searchActive} onScroll={event => {
          if (!searchActive) inboxScroll.current = event.currentTarget.scrollTop;
        }}>
        {messages(button => {
          // Scroll events can still be queued when the reader hides the list.
          if (inboxList.current) inboxScroll.current = inboxList.current.scrollTop;
          origin.current = button;
          focusTarget.current = "reader";
          setReading(true);
        })}
        </div>
      </section>
      {target !== undefined && <MailPaneDivider key={layout} pane={layout} controls={listId} />}
      <section className="mail-inbox-reader" aria-label={t("Reading pane")} ref={readerPane} tabIndex={-1}
        onScroll={event => { readerScroll.current[searchActive ? "search" : "folder"] = event.currentTarget.scrollTop; }}>
        {search && <div ref={searchReader} hidden={!searchActive}/>}
        <div hidden={searchActive}>
        {hasReader ? <>
          <button
            className="ui-button ui-button--secondary mail-inbox-back"
            type="button"
            ref={compactBack}
            onClick={() => {
              focusTarget.current = "messages";
              onLeaveReader?.();
              setReading(false);
            }}
          >{t("Back to message list")}</button>
          <MailPreviewActive.Provider value={previewActive && !searchActive && (reading || retainedVisible)}>
            {reader}
          </MailPreviewActive.Provider>
        </> : <p>{t("Choose a message to read.")}</p>}
        </div>
      </section>
    </div>
  );
}

// Keep local retry and navigation usable while the list refresh owns provider actions.
export function MailInboxReader({ header, refreshing, retry, children }: {
  header: ReactNode;
  refreshing: boolean;
  retry?: () => void;
  children: ReactNode;
}) {
  return <article aria-label={t("Selected message")}>
    {header}
    {retry && <>
      <p role="alert">{t("Could not access local mail data.")}</p>
      <button className="ui-button" type="button" onClick={retry}>{t("Try again")}</button>
    </>}
    <fieldset className="mail-reader-content" disabled={refreshing}>{children}</fieldset>
  </article>;
}
