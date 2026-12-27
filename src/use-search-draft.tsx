import { useRef, useState, type RefObject } from "react";
import { t } from "@zicode/studio-sdk";
import { type CreateMailReply, gmailReplyNeedsRefresh } from "./GmailInbox";
import { MailDraftActionButton } from "./MailActionIcon";
import { MailDraftActions } from "./MailMessageActions";
import type { SearchBodyAccess } from "./mail-search-body";
import type { Draft } from "./index";

type Hit = { account: string; provider: string };
type Source = { hit: Hit; pending: boolean };
type DraftError = { message: string; refresh?: boolean };

export function useSearchDraft({ source, hit, access, onCreate, canForward, blocked }: {
  source: RefObject<Source | null>;
  hit?: Hit;
  access?: SearchBodyAccess | null;
  onCreate?: CreateMailReply;
  canForward: boolean;
  blocked: boolean;
}) {
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftError, setDraftError] = useState<DraftError | null>(null);
  const pending = useRef(false);
  const disabled = blocked || savingDraft;

  async function create(kind: "replyDraft" | "forwardDraft") {
    const request = source.current;
    if (!hit || !access || !onCreate || disabled || pending.current || request?.hit !== hit ||
      request.pending || (kind === "forwardDraft" && !canForward)) return;
    const current = () => source.current === request;
    pending.current = true;
    setSavingDraft(true);
    setDraftError(null);
    try {
      // Use the exact reference that opened the body, including the IMAP folder and generation.
      await onCreate(hit.account, () => access.invoke<Draft>({ kind, ...access.message }), current);
    } catch (reason) {
      if (!current()) return;
      const unavailable = /^(?:Error:\s*)?mail_(?:cache_empty|inbox_changed)$/.test(String(reason));
      setDraftError({
        message: unavailable ? t(kind === "forwardDraft"
          ? "This cached message is unavailable. Search again before forwarding."
          : "This cached message is unavailable. Search again before replying.") : access.error(reason),
        refresh: kind === "replyDraft" && hit.provider === "gmail" && gmailReplyNeedsRefresh(reason),
      });
    } finally {
      pending.current = false;
      setSavingDraft(false);
    }
  }

  const reply = onCreate && hit && access && <MailDraftActionButton action="reply"
    disabled={disabled} onClick={() => void create("replyDraft")} />;
  const draftActions = reply && canForward
    ? <MailDraftActions disabled={disabled} forward={() => void create("forwardDraft")}>{reply}</MailDraftActions>
    : reply;

  return { draftActions, savingDraft, draftError, setDraftError };
}
