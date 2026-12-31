import { t } from "@zicode/studio-sdk";
import { useCallback, useState, type SetStateAction } from "react";
import type { Invoke } from "./index";
import { readInboxPage } from "./mail-inbox-page";

export type InboxFeedback = string | { draft: string } | { body: string };
type Failure = "unavailable" | "folder" | "messages";
type LocalRead = Failure | "pending" | null;

// The local read state belongs to the list, independent of transient notices
// about authorization or folder refreshes. An unrelated action cannot clear it.
export function useFolderPage<Page>(invoke: Invoke, accountId: string, provider: "gmail" | "imap", limit: number) {
  const [page, show] = useState<Page | null>(null);
  const [localRead, report] = useState<LocalRead>(null);
  const setPage = useCallback((value: SetStateAction<Page | null>) => {
    if (typeof value !== "function") report(null);
    show(value);
  }, []);
  const failPage = useCallback((reason: Failure = "unavailable") => {
    show(null);
    report(reason);
  }, []);

  async function readFolderPage(current: string, isCurrent: () => boolean, reason: Failure) {
    const target = provider === "gmail" ? { label: current } : current === "INBOX" ? {} : { folder: current };
    report("pending");
    try {
      const next = await readInboxPage<Page>(invoke, provider, { kind: "cachedPage", accountId, cursor: null, limit, ...target });
      if (isCurrent()) setPage(next);
    } catch (error) {
      if (!isCurrent()) return;
      if (provider === "imap" && String(error).replace(/^Error:\s*/, "") === "mail_cache_empty") setPage(null);
      else failPage(reason);
    }
  }
  return { page, setPage, localRead, failPage, readFolderPage };
}

export function MailFolderPlaceholder({ state, retry }: { state: LocalRead; retry: (reason: Failure) => void }) {
  if (!state) return <p>{t("No inbox has been saved on this device yet.")}</p>;
  if (state === "pending") return <p role="status">{t("Loading…")}</p>;
  return <div>
    <p role="alert">{state === "folder" ? t("Folder change saved. Could not load local messages.")
      : state === "messages" ? t("Messages updated. Could not load local messages.") : t("Could not load local messages.")}</p>
    <button className="ui-button" type="button" onClick={event => {
      const button = event.currentTarget;
      if (button.ownerDocument.activeElement === button) {
        button.closest<HTMLElement>(".mail-inbox-messages")?.focus({ preventScroll: true });
      }
      retry(state);
    }}>{t("Retry local messages")}</button>
  </div>;
}
