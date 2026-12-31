import type { InlineMailImage } from "./mail-body-images";
import { mailError } from "./AlibabaInbox";
import { gmailError } from "./GmailInbox";
import type { Attachment, MessageRef } from "./MailAttachments";
import type { Invoke } from "./index";
import { readMailBody } from "./mail-body-scope";

export type SearchMailBody = {
  text: string | null;
  html?: string | null;
  attachments?: Attachment[];
  inlineImages?: InlineMailImage[];
  bodyLimited?: boolean;
};

type SearchMessage = { account: string; provider: string; id: string; epoch: number | null; folder?: string | null };
export type SearchBodyAccess = {
  invoke: Invoke;
  message: MessageRef;
  canReadRemotely(): Promise<boolean>;
  read(download: boolean): Promise<SearchMailBody | null>;
  error(reason: unknown): string;
};

export function searchBodyAccess(hit: SearchMessage, gmail?: Invoke, alibaba?: Invoke): SearchBodyAccess | undefined {
  if (hit.provider === "gmail" && gmail && hit.id) {
    const message = { accountId: hit.account, id: hit.id };
    return {
      invoke: gmail, message, error: gmailError,
      async canReadRemotely() {
        const grant = await gmail<{ connected: boolean; read?: boolean }>({ kind: "status", accountId: hit.account });
        return Boolean(grant?.connected && grant.read);
      },
      async read(download) {
        const body = await readMailBody<Omit<SearchMailBody, "text"> & { plainText: string | null }>(
          gmail, message, download ? "read" : "cachedBody");
        return body ? { text: body.plainText, html: body.html, attachments: body.attachments, inlineImages: body.inlineImages } : null;
      },
    };
  }
  const uid = Number(hit.id);
  if (hit.provider !== "alibaba" || !alibaba || !Number.isSafeInteger(uid) || uid <= 0 ||
      hit.epoch === null || !Number.isSafeInteger(hit.epoch) || hit.epoch <= 0) return undefined;
  const message = { accountId: hit.account, ...(hit.folder && { folder: hit.folder }), uidValidity: hit.epoch, uid };
  return {
    invoke: alibaba, message, error: mailError,
    async canReadRemotely() {
      const status = await alibaba<{ enabled: boolean; configured: boolean }>({ kind: "credentialStatus", accountId: hit.account });
      return Boolean(status?.enabled && status.configured);
    },
    async read(download) {
      try {
        return await readMailBody<SearchMailBody>(alibaba, message, download ? "read" : "cachedBody");
      } catch (reason) {
        if (!download && String(reason).replace(/^Error:\s*/, "") === "mail_cache_empty") return null;
        throw reason;
      }
    },
  };
}
