import { MailManagementFailure, requireMailConfirmation, type MailId, type MailManagementReceipt } from "./mail-management-receipt";
import { MailActionIcon, MailDraftActionButton } from "./MailActionIcon";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { t } from "@zicode/studio-sdk";
import type { Draft, Invoke } from "./index";
import type { Attachment, MessageRef } from "./MailAttachments";
import { useSampleRead } from "./SearchReadAction";

export type { MailManagementReceipt } from "./mail-management-receipt";

const BATCH_SIZE = 50;
type Destination = { id: string; name: string };
export type MailManagementAction =
  | { kind: "read"; read: boolean }
  | { kind: "move"; target: string }
  | { kind: "archive" }
  | { kind: "trash" };

export function mailManagementError(error: unknown, describe: (reason: unknown) => string) {
  if (!(error instanceof MailManagementFailure)) return describe(error);
  const message = error.receipt?.error ? describe(error)
    : t("The mail action could not be confirmed. Check the refreshed list before retrying.");
  if (!error.receipt) return message;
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
  const available = new Set(visible);
  const ids = scope === state.scope ? state.ids.filter(id => available.has(id)) : [];
  const selected = new Set(ids);
  // A message filtered out by a refresh must not rejoin a later batch without a new selection.
  if (scope !== state.scope || ids.length !== state.ids.length) setState({ scope, ids });
  return {
    ids,
    scope,
    confirmingTrash,
    clear: (completed?: T[]) => setState(current => current.scope !== scope ? current : {
      scope, ids: completed ? current.ids.filter(id => !completed.includes(id)) : [],
    }),
    selectAll: available.size > 0 && <label>
      <input type="checkbox" checked={ids.length === available.size}
        ref={node => { if (node) node.indeterminate = ids.length > 0 && ids.length < available.size; }}
        title={t("Select all loaded messages matching the filters")}
        onChange={event => setState({ scope, ids: event.target.checked ? [...available] : [] })} />
      {t("Select all")}
    </label>,
    checkbox: (id: T) => ({
      checked: selected.has(id),
      disabled: false,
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
  trashChoices?: Destination[];
  trashReason?: string;
  targets: Destination[];
};

export function MailMessageActions<T extends MailId>({ ids, batch, onAction, scope, confirmingTrash, disabled, archive, trash, trashChoices, trashReason, targets, sample, unread }: MailActionOptions & {
  ids: T[];
  unread?: boolean;
  sample?: { message: (id: T) => MessageRef; clear: (ids: T[]) => void };
  batch?: boolean;
  onAction: (action: MailManagementAction, ids: T[]) => void;
}) {
  const { Control, target } = useSampleRead();
  const [choosing, setChoosing] = useState("");
  if (!ids.length) return null;
  const trashKey = JSON.stringify([scope, ids, trash, trashChoices?.map(item => [item.id, item.name])]);
  const manual = Boolean(trashChoices?.length);
  const blocked = disabled;
  const label = batch ? t("Selected messages: {count}").replace("{count}", String(ids.length)) : t("Manage this message");
  if (Control && sample) {
    const messages = ids.map(sample.message);
    return <section className="ui-toolbar mail-message-actions" aria-label={label}>
      {batch && <span>{label}</span>}
      <Control key={JSON.stringify([scope, ids])} messages={messages} unread={unread} blocked={ids.length > BATCH_SIZE}
        onSaved={unread => {
          for (const message of messages) target?.current?.(message, unread);
          sample.clear(ids);
          window.dispatchEvent(new CustomEvent("studio-mail-cache-updated", { detail: messages[0].accountId }));
        }} />
    </section>;
  }
  async function confirmTrash(trigger: HTMLButtonElement | HTMLSelectElement, destination?: Destination) {
    if (confirmingTrash.current) return;
    confirmingTrash.current = true;
    let accepted: boolean;
    try {
      const prompt = destination
        ? t("Move {count} message(s) to “{folder}” as Trash?") : t("Move {count} message(s) to Trash?");
      accepted = await window.confirm(prompt.replace("{count}", String(ids.length))
        .replace("{folder}", () => destination?.name ?? ""));
    } catch {
      return;
    } finally {
      confirmingTrash.current = false;
    }
    // The button is replaced when its mailbox or message selection changes.
    if (accepted === true && trigger.isConnected && !trigger.matches(":disabled") &&
      !trigger.closest("[hidden], .plugin-surface-hidden")) {
      setChoosing("");
      onAction(destination ? { kind: "move", target: destination.id } : { kind: "trash" }, ids);
    }
  }

  const button = (caption: string, action: MailManagementAction) =>
    <button className="ui-button ui-button--sm" type="button" disabled={blocked}
      onClick={() => onAction(action, ids)}>{caption}</button>;
  const remove = t("Move to Trash");
  const archiveLabel = t("Archive messages");
  return <section className="ui-toolbar mail-message-actions" aria-label={label}>
    {batch && <span>{label}</span>}
    {button(t("Mark as read"), { kind: "read", read: true })}
    {button(t("Mark as unread"), { kind: "read", read: false })}
    <span className="mail-management-icons">
      <button className="ui-icon-button" type="button" disabled={blocked || !archive}
        title={archiveLabel} aria-label={archiveLabel} onClick={() => onAction({ kind: "archive" }, ids)}>
        <MailActionIcon kind="archive" />
      </button>
      <button className="ui-icon-button" type="button" key={trashKey} disabled={blocked || (!trash && !manual)}
        title={trashReason || remove} aria-label={remove} aria-description={trashReason}
        aria-expanded={manual ? choosing === trashKey : undefined}
        onClick={event => manual ? setChoosing(choosing === trashKey ? "" : trashKey) : void confirmTrash(event.currentTarget)}>
        <MailActionIcon kind="trash" />
      </button>
    </span>
    <select aria-label={t("Move to folder")} className="ui-select ui-select--sm" value="" disabled={blocked || !targets.length}
      onChange={event => {
        const target = event.target.value;
        if (targets.some(folder => folder.id === target)) onAction({ kind: "move", target }, ids);
      }}>
      <option value="" disabled>{t("Move to")}</option>
      {targets.map(folder => <option key={folder.id} value={folder.id} translate="no">{folder.name}</option>)}
    </select>
    {manual && choosing === trashKey && <label>{t("Choose a Trash folder for this move")}
      <select key={trashKey} className="ui-select ui-select--sm" value="" disabled={blocked}
        onChange={event => {
          const choice = trashChoices?.find(row => row.id === event.target.value);
          if (choice) void confirmTrash(event.currentTarget, choice);
        }}>
        <option value="" disabled>{t("Select a folder")}</option>
        {trashChoices?.map(item => <option key={item.id} value={item.id} translate="no">{item.name}</option>)}
      </select>
    </label>}
  </section>;
}

export function MailDraftWarning({ message }: { message: string }) {
  const warning = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (message) warning.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [message]);
  return <p className="mail-draft-warning" role="alert" ref={warning}>{message}</p>;
}

export async function forwardMessage(invoke: Invoke, message: MessageRef, files?: Attachment[]) {
  if (!files?.length) return invoke<Draft>({ kind: "forwardDraft", ...message });
  const parts = files.map(({ id, selection }) => ({ id, selection }));
  const draft = await invoke<Draft>({ kind: "forwardWithAttachmentsV1", ...message, parts });
  if (draft?.attachments?.length !== files.length || files.some((file, index) =>
    draft.attachments?.[index]?.name !== file.name || draft.attachments[index].size !== file.size)) {
    throw Error("mail_draft_unconfirmed");
  }
  return draft;
}

export function MailDraftActions({ children, disabled, files, forward }: {
  children?: ReactNode; disabled?: boolean; files?: Attachment[]; forward: (files?: Attachment[]) => void;
}) {
  const [include, setInclude] = useState(false);
  const supported = files?.every(file => file.forwardVersion === 1 && file.selection);
  const reason = supported ? undefined : t("This host cannot copy attachments. Save them and add them to the draft manually.");
  return <section className="ui-toolbar mail-message-actions" aria-label={t("Draft actions")}>
    {children}
    <MailDraftActionButton action="forward" disabled={disabled} onClick={() => forward(include && supported ? files : undefined)} />
    {files && files.length > 0 && <label title={reason}>
      <input type="checkbox" disabled={disabled || !supported} aria-description={reason}
        checked={Boolean(include && supported)} onChange={event => setInclude(event.target.checked)} />
      {t("Include attachments ({count})").replace("{count}", String(files.length))}
    </label>}
  </section>;
}

// A failed batch may have changed only some UIDs. Read back without issuing
// another mutation, and keep its error visible after applying the result.
export async function reconcileMailMutation<T, Id extends MailId>(
  ids: readonly Id[],
  write: (batch: Id[]) => Promise<MailManagementReceipt | null>,
  readServer: () => Promise<T>,
  readCache: () => Promise<T>,
  isCurrent: () => boolean,
  apply: (data: T, server: boolean) => void,
  applyConfirmed?: () => boolean,
  onConfirmedReadFailure?: () => void,
) {
  const requested = ids.slice();
  try {
    if (!requested.length || new Set(requested).size !== requested.length) throw new MailManagementFailure();
    for (let offset = 0; offset < requested.length; offset += BATCH_SIZE) {
      if (!isCurrent()) return;
      const batch = requested.slice(offset, offset + BATCH_SIZE);
      try {
        requireMailConfirmation(batch, await write(batch));
      } catch (error) {
        if (requested.length <= BATCH_SIZE) throw error;
        const partial = error instanceof MailManagementFailure ? error.receipt : undefined;
        throw new MailManagementFailure({
          completed: [...requested.slice(0, offset), ...(partial?.completed ?? [])],
          incomplete: [...(partial?.incomplete ?? []), ...requested.slice(offset + BATCH_SIZE)],
          unknown: partial?.unknown ?? batch,
          error: partial?.error ?? (error instanceof MailManagementFailure ? undefined : String(error).replace(/^Error:\s*/, "")),
        });
      }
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
  if (applyConfirmed?.()) return;
  let cached: T;
  try {
    cached = await readCache();
  } catch (error) {
    if (!onConfirmedReadFailure) throw error;
    if (isCurrent()) onConfirmedReadFailure();
    return;
  }
  if (isCurrent()) apply(cached, false);
}
