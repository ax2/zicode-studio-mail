import { t } from "@zicode/studio-sdk";
import type { Invoke } from "./index";

export type InboxFeedback = string | { draft: string } | { folderRead: "pending" | "failed" };

// The directory mutation is already confirmed. Retries may only repeat the local page read.
export function folderPageReader<Page>(invoke: Invoke, accountId: string, provider: "gmail" | "imap", limit: number,
  show: (page: Page | null) => void, report: (feedback: InboxFeedback) => void) {
  return async (current: string, isCurrent: () => boolean, confirmed: boolean) => {
    const target = provider === "gmail" ? { label: current } : current === "INBOX" ? {} : { folder: current };
    if (confirmed) report({ folderRead: "pending" });
    try {
      const page = await invoke<Page | null>({ kind: "cachedPage", accountId, cursor: null, limit, ...target });
      if (!isCurrent()) return;
      if (confirmed) report("");
      show(page);
    } catch (error) {
      if (!isCurrent()) return;
      if (provider === "imap" && String(error).replace(/^Error:\s*/, "") === "mail_cache_empty") {
        if (confirmed) report("");
        return;
      }
      if (!confirmed) throw error;
      report({ folderRead: "failed" });
    }
  };
}

export function MailFolderPlaceholder({ feedback, retry }: { feedback: InboxFeedback; retry: () => void }) {
  if (typeof feedback === "string" || !("folderRead" in feedback)) {
    return <p>{t("No inbox has been saved on this device yet.")}</p>;
  }
  if (feedback.folderRead === "pending") return <p role="status">{t("Loading…")}</p>;
  return <div>
    <p role="alert">{t("Folder change saved. Could not load local messages.")}</p>
    <button className="ui-button" type="button" onClick={event => {
      const button = event.currentTarget;
      if (button.ownerDocument.activeElement === button) {
        button.closest<HTMLElement>(".mail-inbox-messages")?.focus({ preventScroll: true });
      }
      retry();
    }}>{t("Retry local messages")}</button>
  </div>;
}
