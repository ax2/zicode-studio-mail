import { type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isImeComposing } from "@zicode/studio-sdk";
import { t } from "@zicode/studio-sdk";
import { MailActionIcon } from "./MailActionIcon";
import { type MailAccount, type MailConnection, mailConnectionCopy, providerName, readConnection } from "./MailAccountManagement";
import { readMailDirectory } from "./mail-directory-read";
import { type DirectoryEntry, MailboxDirectory, MailDirectoryContext } from "./MailInboxLayout";
import { defaultDirectory, type MailDirectoryChange } from "./mail-directory-state";
import type { Invoke, MailPane } from "./index";
import { MailPaneDivider, useMailPaneStyle } from "./MailPaneSizing";

type MailProvider = "gmail" | "alibaba";
type SelectAccount = (account: string, change?: MailDirectoryChange) => Promise<boolean>;

function navigateTree(event: KeyboardEvent<HTMLElement>, navigationTarget?: HTMLElement) {
  if (isImeComposing(event.nativeEvent) || !(event.target instanceof HTMLButtonElement)) return;
  const tree = event.target.closest(".mail-account-nodes");
  if (!tree || !event.currentTarget.contains(tree) && !navigationTarget?.contains(tree)) return;
  const controls = [...tree.querySelectorAll<HTMLButtonElement>(
    ".mail-directory-open, .mail-directory-toggle",
  )].filter(button => !button.matches(":disabled, [aria-disabled=true]") &&
    !button.closest("[hidden], [data-collapsed]"));
  const index = controls.indexOf(event.target);
  if (index === -1) return;
  const next = event.key === "ArrowDown" ? controls[index + 1] : event.key === "ArrowUp" ? controls[index - 1]
    : event.key === "Home" ? controls[0] : event.key === "End" ? controls.at(-1) : undefined;
  if (next) {
    event.preventDefault();
    next.focus();
  }
  const toggle = event.target.closest(".mail-directory-item")?.querySelector<HTMLButtonElement>("[aria-expanded]");
  if (toggle && !toggle.disabled &&
    (event.key === "ArrowRight" && toggle.ariaExpanded === "false" || event.key === "ArrowLeft" && toggle.ariaExpanded === "true")) {
    event.preventDefault();
    toggle.click();
  }
}

function CachedAccountFolders({ account, provider, invoke, blocked, onSelect, onChange }: {
  account: MailAccount;
  provider: MailProvider;
  invoke: Invoke;
  blocked: boolean;
  onSelect: (change: MailDirectoryChange) => void;
  onChange: (change: MailDirectoryChange) => void;
}) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ invoke: Invoke; retry: number; entries: DirectoryEntry[] | null }>();
  useEffect(() => {
    let live = true;
    const kind = provider === "gmail" ? "cachedLabels" : "cachedFolders";
    void readMailDirectory(invoke, account.id, kind).then(rows => {
      if (live) setResult({ invoke, retry, entries: rows ?? [] });
    }, () => {
      if (live) setResult({ invoke, retry, entries: null });
    });
    return () => { live = false; };
  }, [account.id, invoke, provider, retry]);
  const entries = result?.retry === retry && result.invoke === invoke ? result.entries : undefined;
  if (entries === undefined) return <p role="status">{t("Loading saved mail folders…")}</p>;
  if (entries === null) return <>
    <p role="status">{t("Could not read saved labels or folders.")}</p>
    <button className="ui-button ui-button--sm" type="button" data-keep-function-area-open onClick={() => setRetry(value => value + 1)}>
      {t("Retry saved labels or folders")}
    </button>
  </>;
  if (!entries.length) return <p>{t("No saved folders for this mailbox.")}</p>;
  const directory = account.directory ?? defaultDirectory;
  return <MailboxDirectory inactive disabled={blocked} directories={entries} provider={provider === "gmail" ? "gmail" : "imap"}
    label="" current={directory.current} collapsedBranches={directory.collapsed}
    onCollapsedChange={collapsed => onChange({ collapsed })}
    onSelect={(current, collapsed) => onSelect({ current, ...(collapsed && { collapsed }) })} />;
}

function directoryRows(accounts: MailAccount[]) {
  const counts = new Map<string, number>();
  const rows = accounts.map(account => {
    const name = account.displayName?.trim() || account.address;
    // Compare the rendered names without changing the original text.
    const key = name.normalize().replace(/\s+/gu, " ").toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { account, name, key };
  });
  return rows.map(({ account, name, key }) => ({ account, name, shared: counts.get(key) !== 1 }));
}

function AccountNode({ account, name, shared, active, focusEnabled, blocked, invoke, connection, onSelect, onChange, directoryTarget }: {
  account: MailAccount;
  name: string;
  shared: boolean;
  active: boolean;
  focusEnabled: boolean;
  blocked: boolean;
  invoke?: Invoke;
  connection?: MailConnection;
  onSelect: SelectAccount;
  onChange: (change: MailDirectoryChange) => void;
  directoryTarget: (node: HTMLDivElement | null) => void;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const folderFocus = useRef<HTMLElement | null>(null);
  const [savedConnection, setSavedConnection] = useState<MailConnection>();
  const expanded = account.directory?.expanded ?? active;
  const service = providerName(account.provider);
  const showAddress = shared && name !== account.address;
  const identity = showAddress ? `${name} · ${account.address}` : name;
  const toggleName = shared ? `${identity} · ${service}` : name;
  const provider = account.provider === "gmail" || account.provider === "alibaba" ? account.provider : undefined;
  useEffect(() => {
    if (!expanded || active || !invoke || !provider || connection) return;
    let live = true;
    void readConnection(invoke, account.id, provider).then(value => {
      if (live) setSavedConnection(value);
    });
    return () => { live = false; };
  }, [account.id, active, connection, expanded, invoke, provider]);

  // Leaving Mail cancels a pending reveal. Returning is not an account switch.
  const wasActive = useRef(active);
  useLayoutEffect(() => {
    const switched = active && !wasActive.current;
    wasActive.current = active;
    const accountButton = button.current;
    if (!switched || !accountButton) return;
    const doc = accountButton.ownerDocument;
    const restoreFolderFocus = folderFocus.current && doc.activeElement === doc.body;
    folderFocus.current = null;
    if (!focusEnabled) return;
    if (restoreFolderFocus) accountButton.focus();
    if (doc.activeElement !== accountButton) return;
    // The new folder portal mounts after the old branch collapses.
    const frame = requestAnimationFrame(() => {
      if (doc.activeElement === accountButton) {
        accountButton.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [active, focusEnabled]);

  const knownConnection = connection ?? savedConnection;
  const status = !invoke ? t(mailConnectionCopy["local-only"])
    : knownConnection === "disabled" ? t("Credentials disabled")
    : knownConnection === "password-saved" ? t("Client credentials saved")
    : knownConnection ? t(mailConnectionCopy[knownConnection])
    : expanded ? t(mailConnectionCopy.checking) : t("Mail connection not checked");
  return <li className="mail-account-node" data-active={active ? "" : undefined}>
    <div className="mail-directory-item" data-branch="">
      <button className="ui-icon-button ui-icon-button--sm mail-directory-toggle" type="button"
        data-keep-function-area-open aria-expanded={expanded} aria-controls={id}
        aria-label={t(expanded ? "Collapse account {account}" : "Expand account {account}").replace("{account}", () => toggleName)}
        onClick={() => onChange({ expanded: !expanded })}>
        <MailActionIcon kind="chevron" />
      </button>
      <button className="ui-button ui-button--ghost mail-directory-open mail-directory-account" type="button" ref={button}
        data-keep-function-area-open
        aria-current={active ? "true" : undefined} aria-disabled={!active && blocked || undefined}
        aria-label={t("Open mailbox {address} ({provider})").replace("{provider}", () => service).replace("{address}", () => identity)}
        aria-describedby={account.isDefault ? `${id}-default ${id}-status` : `${id}-status`}
        title={account.address}
        onClick={() => {
          if (active) onChange({ expanded: !expanded });
          else if (!blocked) void onSelect(account.id);
        }}>
        <MailActionIcon kind="account" />
        <span className="mail-directory-title">
          <bdi translate="no">{name}</bdi>
          {showAddress && <small><bdi dir="ltr" translate="no">{account.address}</bdi></small>}
          <span className="mail-account-meta"><small>{service}</small>
            {account.isDefault && <span className="ui-badge" id={`${id}-default`}>{t("Default sender")}</span>}
          </span>
        </span>
      </button>
    </div>
    <p className="mail-account-node-status" id={`${id}-status`}>{status}</p>
    <div className="mail-account-folders" data-collapsed={!expanded ? "" : undefined} id={id}>
      {active && <div ref={directoryTarget} />}
      {!active && expanded && invoke && provider &&
        <CachedAccountFolders key={account.directory?.generation ?? 0} account={account} provider={provider} invoke={invoke} blocked={blocked}
          onChange={onChange} onSelect={change => {
            // This cached branch is replaced by the active branch on a successful switch.
            const origin = button.current?.ownerDocument.activeElement;
            if (origin instanceof HTMLElement && origin.closest(".mail-account-folders")) folderFocus.current = origin;
            void onSelect(account.id, change).then(switched => {
              if (!switched) folderFocus.current = null;
            });
          }} />}
    </div>
  </li>;
}

export function MailAccountTree({ accounts, current, gmail, alibaba, blocked, connection, onSelect, onChange, navigationTarget, navigationHidden, workspaceActive = true, openDrafts, activePane = "inbox", children }: {
  accounts: MailAccount[];
  current: string;
  gmail?: Invoke;
  alibaba?: Invoke;
  blocked: boolean;
  connection: (account: MailAccount) => MailConnection | undefined;
  onSelect: SelectAccount;
  onChange: (id: string, change: MailDirectoryChange) => void;
  navigationTarget?: HTMLElement;
  navigationHidden?: boolean;
  workspaceActive?: boolean;
  openDrafts?: () => void;
  activePane?: MailPane;
  children?: ReactNode;
}) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const directoryId = useId();
  const directory = useMemo(() => ({ target, showingFolder: activePane === "inbox" }), [target, activePane]);
  const sizing = useMailPaneStyle("directory");
  const picker = useRef<HTMLSelectElement>(null);
  const returnPickerFocus = useRef(false);
  useLayoutEffect(() => {
    if (blocked || !returnPickerFocus.current) return;
    returnPickerFocus.current = false;
    const doc = picker.current?.ownerDocument;
    if (doc && doc.activeElement === doc.body) picker.current?.focus();
  }, [blocked]);
  const rows = useMemo(() => directoryRows(accounts), [accounts]);
  const owner = accounts.find(account => account.id === current);
  const region = owner?.provider === "gmail" && gmail ? t("Gmail inbox")
    : owner?.provider === "alibaba" && alibaba ? t("Alibaba Mail inbox") : undefined;
  // The active directory portals from the content pane into the tree.
  const navigation = accounts.length > 0 && <nav id={directoryId} className="mail-account-tree" aria-label={t("Mailbox accounts")}
    hidden={navigationHidden}>
      <label className="mail-account-picker">{t("Mail account")}
        <select className="ui-select ui-select--sm" value={current} disabled={blocked} ref={picker} onChange={event => {
          const select = event.currentTarget;
          returnPickerFocus.current = select.ownerDocument.activeElement === select;
          void onSelect(select.value);
        }}>
          {!current && <option value="" disabled>{t("Select a mailbox")}</option>}
          {rows.map(({ account, name }) => <option key={account.id} value={account.id}>
            {name !== account.address ? `${name} · ` : ""}{account.address} · {providerName(account.provider)}
            {account.isDefault ? ` · ${t("Default sender")}` : ""}
          </option>)}
        </select>
      </label>
      <ul className="mail-directory-list mail-account-nodes">
        {rows.map(({ account, name, shared }) => <AccountNode key={account.id} account={account}
          name={name} shared={shared} active={current === account.id} focusEnabled={workspaceActive && !navigationHidden} blocked={blocked}
          connection={connection(account)} invoke={account.provider === "gmail" ? gmail : account.provider === "alibaba" ? alibaba : undefined}
          onSelect={onSelect} onChange={change => onChange(account.id, change)} directoryTarget={setTarget} />)}
        {openDrafts && <li><div className="mail-directory-item">
          <button type="button" className="ui-button ui-button--ghost mail-directory-open mail-directory-folder"
            aria-current={activePane === "drafts" ? "page" : undefined} onClick={openDrafts}>
            <MailActionIcon kind="drafts" />
            <span className="mail-directory-title">{t("Local drafts folder")}</span>
          </button>
        </div></li>}
      </ul>
    </nav>;
  return <section className="mail-account-workspace" aria-label={region} data-has-accounts={accounts.length ? "" : undefined}
    style={navigationTarget ? undefined : sizing} data-resizable={!navigationTarget && sizing ? "" : undefined}
    data-workspace-sidebar={navigationTarget ? "" : undefined} onKeyDown={event => navigateTree(event, navigationTarget)}>
    {navigationTarget ? createPortal(navigation, navigationTarget) : navigation}
    {!navigationTarget && navigation && <MailPaneDivider pane="directory" controls={directoryId} />}
    <div className="mail-account-content"><MailDirectoryContext.Provider value={directory}>{children}</MailDirectoryContext.Provider></div>
  </section>;
}
