import { MailDraftActionButton } from "./MailActionIcon";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { t } from "@zicode/studio-sdk";
import type { MessageRef } from "./MailAttachments";
import { useSampleRead } from "./SearchReadAction";

const MAX_SELECTION = 50;
type MailId = string | number;
type Destination = { id: string; name: string };
export type MailManagementAction =
  | { kind: "read"; read: boolean }
  | { kind: "move"; target: string }
  | { kind: "archive" }
  | { kind: "trash" };

export type MailManagementReceipt = {
  completed: MailId[];
  incomplete: MailId[];
  unknown: MailId[];
  error: string | null;
};

class MailManagementFailure extends Error {
  constructor(readonly receipt: MailManagementReceipt) {
    super(receipt.error ?? "mail_management_failed");
  }
}

export function mailManagementError(error: unknown, describe: (reason: unknown) => string) {
  const message = describe(error);
  if (!(error instanceof MailManagementFailure)) return message;
  const { completed, incomplete, unknown } = error.receipt;
  const progress = t("Completed: {completed}; not completed: {incomplete}; unknown: {unknown}.")
    .replace("{completed}", String(completed.length))
    .replace("{incomplete}", String(incomplete.length))
    .replace("{unknown}", String(unknown.length));
  return `${message} ${progress}`;
}

export function useMailMessageSelection<T extends MailId>(scope: string, visible: T[]) {
  const confirmingTrash = useRef(false);
  const [state, setState] = useState<{ scope: string; ids: T[] }>({ scope, ids: [] });
  const ids = scope === state.scope ? state.ids.filter(id => visible.includes(id)) : [];
  // A message filtered out by a refresh must not rejoin a later batch without a new selection.
  if (scope !== state.scope || ids.length !== state.ids.length) setState({ scope, ids });
  return {
    ids,
    scope,
    confirmingTrash,
    clear: (completed?: T[]) => setState(current => current.scope !== scope ? current : {
      scope, ids: completed ? current.ids.filter(id => !completed.includes(id)) : [],
    }),
    checkbox: (id: T) => ({
      checked: ids.includes(id),
      disabled: !ids.includes(id) && ids.length >= MAX_SELECTION,
      onToggle: (checked: boolean) => setState({ scope, ids: checked ? [...ids, id] : ids.filter(value => value !== id) }),
    }),
  };
}

export function MailMessageCheckbox({ subject, checked, disabled, onToggle }: {
  subject: string;
  checked: boolean;
  disabled: boolean;
  onToggle: (checked: boolean) => void;
}) {
  return <input
    className="mail-message-checkbox"
    type="checkbox"
    aria-label={t("Select message: {subject}").replace("{subject}", () => subject || t("No subject"))}
    checked={checked}
    disabled={disabled}
    onChange={event => onToggle(event.target.checked)}
  />;
}

export type MailActionOptions = {
  scope: string;
  confirmingTrash: RefObject<boolean>;
  disabled?: boolean;
  archive: boolean;
  trash: boolean;
  targets: Destination[];
};

export function MailMessageActions<T extends MailId>({ ids, batch, onAction, scope, confirmingTrash, disabled, archive, trash, targets, sample, unread }: MailActionOptions & {
  ids: T[];
  unread?: boolean;
  sample?: { message: (id: T) => MessageRef; clear: (ids: T[]) => void };
  batch?: boolean;
  onAction: (action: MailManagementAction, ids: T[]) => void;
}) {
  const { Control, target } = useSampleRead();
  if (!ids.length) return null;
  const blocked = disabled || ids.length > MAX_SELECTION;
  const label = batch ? t("Selected messages: {count}").replace("{count}", String(ids.length)) : t("Manage this message");
  if (Control && sample) {
    const messages = ids.map(sample.message);
    return <section className="ui-toolbar mail-message-actions" aria-label={label}>
      {batch && <span>{label}</span>}
      <Control key={JSON.stringify([scope, ids])} messages={messages} unread={unread} blocked={ids.length > MAX_SELECTION}
        onSaved={unread => {
          for (const message of messages) target?.current?.(message, unread);
          sample.clear(ids);
          window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: messages[0].accountId }));
        }} />
    </section>;
  }
  async function confirmTrash(trigger: HTMLButtonElement) {
    if (confirmingTrash.current) return;
    confirmingTrash.current = true;
    let accepted: boolean;
    try {
      accepted = await window.confirm(t("Move {count} message(s) to Trash?").replace("{count}", String(ids.length)));
    } catch {
      return;
    } finally {
      confirmingTrash.current = false;
    }
    // The button is replaced when its mailbox or message selection changes.
    if (accepted === true && trigger.isConnected && !trigger.matches(":disabled") &&
      !trigger.closest("[hidden], .plugin-surface-hidden")) {
      onAction({ kind: "trash" }, ids);
    }
  }

  const button = (caption: string, action: MailManagementAction, available = true) =>
    <button className="ui-button ui-button--sm" type="button" disabled={blocked || !available}
      key={action.kind === "trash" ? JSON.stringify([scope, ids]) : undefined}
      onClick={event => {
        if (action.kind === "trash") return void confirmTrash(event.currentTarget);
        onAction(action, ids);
      }}>{caption}</button>;
  return <section className="ui-toolbar mail-message-actions" aria-label={label}>
    {batch && <span>{label}</span>}
    {button(t("Mark as read"), { kind: "read", read: true })}
    {button(t("Mark as unread"), { kind: "read", read: false })}
    {button(t("Archive messages"), { kind: "archive" }, archive)}
    <select aria-label={t("Move to folder")} className="ui-select ui-select--sm" value="" disabled={blocked || !targets.length}
      onChange={event => {
        const target = event.target.value;
        if (targets.some(folder => folder.id === target)) onAction({ kind: "move", target }, ids);
      }}>
      <option value="" disabled>{t("Move to folder")}</option>
      {targets.map(folder => <option key={folder.id} value={folder.id} translate="no">{folder.name}</option>)}
    </select>
    {button(t("Move to Trash"), { kind: "trash" }, trash)}
  </section>;
}

export function MailDraftWarning({ message }: { message: string }) {
  const warning = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    warning.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [message]);
  return <p className="mail-draft-warning" role="alert" ref={warning}>{message}</p>;
}

export function MailDraftActions({ children, disabled, forward }: { children?: ReactNode; disabled?: boolean; forward: () => void }) {
  return <section className="ui-toolbar mail-message-actions" aria-label={t("Draft actions")}>
    {children}
    <MailDraftActionButton action="forward" disabled={disabled} onClick={forward} />
    <span>{t("The forward draft quotes saved text. Attachments are not included.")}</span>
  </section>;
}

// A failed batch may have changed only some UIDs. Read back without issuing
// another mutation, and keep its error visible after applying the result.
export async function reconcileMailMutation<T>(
  write: () => Promise<MailManagementReceipt | null>,
  readServer: () => Promise<T>,
  readCache: () => Promise<T>,
  isCurrent: () => boolean,
  apply: (data: T, server: boolean) => void,
  applyConfirmed?: (receipt: MailManagementReceipt) => boolean,
) {
  let receipt: MailManagementReceipt | null;
  try {
    receipt = await write();
    if (receipt?.error || receipt?.incomplete.length || receipt?.unknown.length) {
      throw new MailManagementFailure(receipt);
    }
  } catch (error) {
    if (isCurrent()) {
      const server = await readServer().then(value => ({ value }), () => null);
      if (isCurrent()) {
        if (server) apply(server.value, true);
        else {
          const cached = await readCache().then(value => ({ value }), () => null);
          if (cached && isCurrent()) apply(cached.value, false);
        }
      }
    }
    throw error;
  }
  if (!isCurrent()) return;
  if (receipt && applyConfirmed?.(receipt)) return;
  const cached = await readCache();
  if (isCurrent()) apply(cached, false);
}
