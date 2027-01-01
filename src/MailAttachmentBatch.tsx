import { createContext, type ReactNode, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { t } from "@zicode/studio-sdk";
import { useAttachmentBatchSource } from "./use-attachment-batch-source";
import { MailActionIcon } from "./MailActionIcon";
import type { Invoke } from "./index";
import type { MessageRef } from "./MailAttachments";
import { type AttachmentSource, MailAttachmentOrigin } from "./MailAttachmentOrigin";
import { MailAttachmentQueueRecovery } from "./MailAttachmentQueueRecovery";
import { positionSuffix } from "./mail-attachment-names";
import { matchesApproval, matchesAttachment, savedAttachment } from "./mail-attachment-receipt";

const LIMIT = 20;
type Item = AttachmentSource & {
  selection: string;
  part: number;
  message: MessageRef;
  invoke: Invoke;
};
type BatchPlan = {
  batchId: string;
  rows: { fileName: string; conflict: boolean }[];
};
type Status = "pending" | "skipped" | "saved" | "failed";
type Review = {
  plan: BatchPlan;
  items: Item[];
  rows: { status: Status; error?: string; reselect?: boolean }[];
  committed: boolean;
  error?: string;
};
const QueueContext = createContext<{
  items: Item[];
  busy: boolean;
  limit: number;
  recovery: ReactNode;
  toggle(item: Item): void;
  prepare(): Promise<void>;
} | null>(null);

export const useMailAttachmentBatch = () => useContext(QueueContext);

function needsSave(review: Review, index: number) {
  return review.rows[index].status === (review.committed ? "failed" : "pending");
}

function batchError(error: unknown): string {
  switch (String(error).replace(/^Error:\s*/, "")) {
    case "mail_attachment_invalid_plan":
      return t("Could not verify attachment filenames. Choose the destination again.");
    case "mail_attachment_exists":
      return t("This filename is now taken. Choose a folder to preview a new name.");
    case "mail_attachment_batch_changed":
      return t("This attachment preview expired. Choose the destination again.");
    case "mail_attachment_changed":
    case "mail_attachment_missing":
      return t("The inbox changed. Refresh it before continuing.");
    case "gmail_permission_denied":
    case "gmail_reauthorize":
    case "mail_client_password_or_admin_policy":
    case "mail_password_missing":
    case "mail_credentials_disabled":
    case "gmail_credentials_disabled":
      return t("Connect this mail account to download attachments.");
    default:
      return t("Could not download the attachment.");
  }
}

export function MailAttachmentBatch({ invoke, children, workspaceActive = true }: {
  invoke: Invoke;
  children: ReactNode;
  workspaceActive?: boolean;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [review, setReview] = useState<Review>();
  const [warning, setWarning] = useState<{ text: string; accounts: Set<string> }>();
  const { source, busy, begin } = useAttachmentBatchSource(invoke, items, review?.items, account => {
    setItems(previous => previous.filter(item => item.message.accountId !== account));
    setReview(undefined);
    // Attachments added after a failed preview did not cause its warning.
    setWarning(previous => previous?.accounts.has(account) ? undefined : previous);
  });
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const reviewHeading = useRef<HTMLHeadingElement>(null);

  const queueOwner = useRef(invoke);
  useLayoutEffect(() => {
    if (queueOwner.current === invoke) return;
    queueOwner.current = invoke;
    // Retire only the queue. Remounting its children would discard an open editor.
    setItems(previous => previous.length ? [] : previous);
    setReview(undefined);
    setWarning(undefined);
  }, [invoke]);

  useEffect(() => {
    if (!workspaceActive || !review || !dialog.current || dialog.current.open) return;
    if (typeof dialog.current.showModal === "function") dialog.current.showModal();
    else dialog.current.setAttribute("open", "");
  }, [review, workspaceActive]);

  async function prepare(replace?: Review) {
    if (!source.active || source.locked || source.batchId !== replace?.plan.batchId) return;
    const snapshot = replace ? replace.items.filter((_, i) => needsSave(replace, i)) : items;
    if (!snapshot.length) return;
    const task = begin();
    setWarning(undefined);
    try {
      const plan = await source.invoke<BatchPlan | null>({
        kind: "prepare", items: snapshot.map(({ name, selection }) => ({ name, selection })),
      });
      if (plan === null) return;
      if (typeof plan?.batchId !== "string" || !plan.batchId.trim()) throw Error("mail_attachment_invalid_plan");
      const obsolete = !task.current() || source.batchId !== replace?.plan.batchId;
      if (obsolete || !Array.isArray(plan.rows) || plan.rows.length !== snapshot.length ||
          snapshot.some((item, index) => {
            const row = plan.rows[index];
            return !matchesAttachment(row, item, { batch: { batchId: plan.batchId, index } }) ||
              typeof row.fileName !== "string" || !row.fileName.trim() || /[\\/]/.test(row.fileName) ||
              typeof row.conflict !== "boolean";
          })) {
        // A stalled release must not keep the user locked out of the local queue.
        void source.invoke({ kind: "cancel", batchId: plan.batchId }).catch(() => {});
        if (!obsolete) throw Error("mail_attachment_invalid_plan");
        return;
      }
      if (replace) {
        void source.invoke({ kind: "cancel", batchId: replace.plan.batchId }).catch(() => {});
        setItems(snapshot);
        reviewHeading.current?.focus();
      }
      source.batchId = plan.batchId;
      setReview({ plan, items: snapshot, rows: snapshot.map(() => ({ status: "pending" })), committed: false });
    } catch (reason) {
      if (!task.current()) return;
      if (replace) setReview({ ...replace, error: batchError(reason) });
      else setWarning({ text: batchError(reason), accounts: new Set(snapshot.map(item => item.message.accountId)) });
    } finally {
      task.finish();
    }
  }

  function close() {
    if (!source.active || !review || source.locked) return;
    const batchId = review.plan.batchId;
    source.batchId = undefined;
    setReview(undefined);
    void source.invoke({ kind: "cancel", batchId }).catch(() => {});
  }

  function discardFailed(index: number, button: HTMLButtonElement) {
    if (!source.active || source.locked || review?.rows[index].status !== "failed") return;
    if (document.activeElement === button) reviewHeading.current?.focus();
    const { selection } = review.items[index];
    setItems(previous => previous.filter(item => item.selection !== selection));
    setReview(current => current && {
      ...current,
      rows: current.rows.map((row, rowIndex) => rowIndex === index ? { status: "skipped" } : row),
    });
  }

  async function save() {
    if (!source.active || !review || source.locked || source.batchId !== review.plan.batchId) return;
    const { items: sources, plan, committed } = review;
    const indices = review.rows.flatMap((_, index) => needsSave(review, index) ? [index] : []);
    if (!indices.length) return;
    const task = begin();
    try {
      if (!committed) {
        const approval = await source.invoke({ kind: "commit", batchId: plan.batchId, indices });
        if (!task.current() || source.batchId !== plan.batchId) return;
        if (!matchesApproval(approval, plan.batchId, indices)) throw Error("mail_attachment_invalid_plan");
        const skipped = new Set(sources.filter((_, index) => review.rows[index].status === "skipped"));
        if (skipped.size) setItems(previous => previous.filter(item => !skipped.has(item)));
        setReview({ ...review, committed: true, error: undefined });
      }
      for (const index of indices) {
        if (!task.current() || source.batchId !== plan.batchId) break;
        const item = sources[index];
        task.operation.downloading = item.message.accountId;
        let result: Review["rows"][number] = { status: "saved" };
        try {
          const batch = { batchId: plan.batchId, index };
          const receipt = await item.invoke({
            kind: "downloadAttachment", ...item.message, part: item.part, selection: item.selection, batch,
          });
          const saved = savedAttachment(receipt, item, batch, plan.rows[index].fileName);
          if (saved !== true) {
            result = { status: "failed", error: t(saved === false ? "Could not download the attachment."
              : "Could not confirm the attachment was saved. Check the destination before retrying.") };
          }
        } catch (reason) {
          const code = String(reason).replace(/^Error:\s*/, "");
          result = { status: "failed", error: batchError(reason),
            reselect: code === "mail_attachment_exists" || code === "mail_attachment_batch_changed" };
        }
        if (!task.current()) return;
        task.operation.downloading = undefined;
        if (result.status === "saved") setItems(previous => previous.filter(entry => entry !== item));
        if (source.batchId !== plan.batchId) break;
        setReview(current => current?.plan === plan ? {
          ...current, rows: current.rows.map((row, rowIndex) => rowIndex === index ? result : row),
        } : current);
      }
    } catch (reason) {
      if (task.current()) setReview(current => current?.plan === plan
        ? { ...current, error: batchError(reason) } : current);
    } finally {
      task.finish();
    }
  }

  const reselect = review?.error || review?.rows.some(row => row.reselect);
  function remove(selection: string) {
    if (!source.active || source.locked || source.batchId) return;
    setItems(previous => previous.filter(item => item.selection !== selection));
    if (items.length === 1) setWarning(undefined);
  }

  const recovery = workspaceActive && warning && items.length > 0 ? <MailAttachmentQueueRecovery error={warning.text} items={items}
    onRemove={remove} onRetry={() => void prepare()} onDismiss={() => setWarning(undefined)} /> : null;
  return <QueueContext.Provider value={{
    items, busy: busy || Boolean(review), limit: LIMIT, recovery,
    toggle: item => {
      if (!source.active || source.locked || source.batchId) return;
      if (!items.length) setWarning(undefined);
      setItems(previous => previous.some(existing => existing.selection === item.selection)
        ? previous.filter(existing => existing.selection !== item.selection)
        : previous.length < LIMIT ? [...previous, item] : previous);
    },
    prepare,
  }}>
    {children}
    {workspaceActive && review && <dialog ref={dialog} aria-labelledby={heading} className="ui-card mail-attachment-batch"
      onCancel={event => { event.preventDefault(); close(); }}>
      <h2 id={heading} ref={reviewHeading} tabIndex={-1}>{t("Preview attachment filenames")}</h2>
      {review.error && <p role="alert">{review.error}</p>}
      <p>{t("Attachments use the displayed filenames. Existing files are preserved.")}</p>
      <ul>
        {review.plan.rows.map((plan, index) => {
          const item = review.items[index];
          const row = review.rows[index];
          const suffix = positionSuffix(item.position);
          const actionLabel = (action: string) => suffix ? `${action} ${item.name}${suffix}` : undefined;
          const details = `${heading}-item-${index}`;
          return <li key={item.selection}>
            <div id={details}>
              <MailAttachmentOrigin item={item}>
                {" → "}<strong translate="no"><bdi>{plan.fileName}</bdi></strong>
                {plan.conflict && <>{" "}<span className="ui-badge">{t("Name conflict")}</span></>}
              </MailAttachmentOrigin>
            </div>
            {!review.committed ? <label>
              <input type="checkbox" checked={row.status === "skipped"} disabled={busy}
                aria-label={actionLabel(t("Skip attachment"))} aria-describedby={details}
                onChange={event => {
                  const status = event.currentTarget.checked ? "skipped" : "pending";
                  setReview(current => current && { ...current, rows: current.rows.map((entry, i) => i === index ? { status } : entry) });
                }} />
              {" "}{t("Skip attachment")}
            </label> : <p role={row.status === "failed" ? "alert" : "status"}>
              {row.status === "saved" ? t("Attachment saved.") : row.status === "skipped" ? t("Attachment skipped.")
                : row.status === "failed" ? row.error : t("Saving attachment…")}
            </p>}
            {row.status === "failed" && <button className="ui-button ui-button--ghost" type="button" disabled={busy}
              aria-label={actionLabel(t("Remove attachment from queue"))} aria-describedby={details}
              onClick={event => discardFailed(index, event.currentTarget)}>{t("Remove attachment from queue")}</button>}
          </li>;
        })}
      </ul>
      <div className="ui-toolbar">
        <button className="ui-button ui-button--primary" type="button" disabled={busy ||
          !review.rows.some((_, index) => needsSave(review, index))}
          onClick={() => void (reselect ? prepare(review) : save())}>
          {t(reselect ? "Choose destination again" : review.committed ? "Retry failed attachments" : "Save selected attachments")}
        </button>
        <button className="ui-button" type="button" disabled={busy}
          onClick={close}>{t(review.committed ? "Done" : "Cancel")}</button>
      </div>
    </dialog>}
  </QueueContext.Provider>;
}

// Compact actions live in the host toolbar. Keep their warning inside the mail workspace.
export function MailAttachmentBatchNotice() {
  return useMailAttachmentBatch()?.recovery ?? null;
}

export function MailAttachmentBatchButton({ compact = false }: { compact?: boolean }) {
  const batch = useMailAttachmentBatch();
  if (!batch?.items.length) return null;
  const label = t("Review queued attachments ({count})").replace("{count}", String(batch.items.length));
  return <><button className={compact ? "ui-button ui-button--secondary ui-button--sm" : "ui-button ui-button--secondary"}
    type="button" disabled={batch.busy} aria-label={label} title={label}
    onClick={() => void batch.prepare()}>
    {compact ? <><MailActionIcon kind="attachments" /><span>{batch.items.length}</span></> : label}
  </button>{!compact && batch.recovery}</>;
}
