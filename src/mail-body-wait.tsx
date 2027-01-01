import { useContext, useLayoutEffect, useRef, useState } from "react";
import { t } from "@zicode/studio-sdk";
import type { Invoke } from "./index";
import { MailDirectoryContext } from "./MailInboxLayout";

export const cancelledBodyLookup = Symbol("cancelledBodyLookup");
const noticeDelay = 350;

export function useMailBodyWait(invoke: Invoke, account: string) {
  const [waiting, setWaiting] = useState<{ cancel: () => void } | null>(null);
  const active = useRef<{ invoke: Invoke; account: string; cancel: () => void } | null>(null);
  const draftsOpen = useContext(MailDirectoryContext)?.activePane === "drafts";
  useLayoutEffect(() => {
    // The cancel button is hidden in Drafts. Release only the local lookup,
    // leaving submitted downloads and unrelated actions alone.
    if (draftsOpen) active.current?.cancel();
  }, [draftsOpen]);
  useLayoutEffect(() => () => {
    const request = active.current;
    if (request?.invoke === invoke && request.account === account) request.cancel();
  }, [invoke, account]);

  // Only race the local lookup. The original promise may still finish after
  // the reader has moved on, but cannot resume the provider or update the UI.
  async function read<T>(lookup: Promise<T>) {
    let stop!: () => void;
    const cancelled = new Promise<typeof cancelledBodyLookup>(resolve => {
      stop = () => resolve(cancelledBodyLookup);
    });
    const request = { invoke, account, cancel: stop };
    active.current = request;
    const timer = window.setTimeout(() => {
      if (active.current === request) setWaiting(request);
    }, noticeDelay);
    try {
      return await Promise.race([lookup, cancelled]);
    } finally {
      window.clearTimeout(timer);
      if (active.current === request) active.current = null;
      setWaiting(previous => previous === request ? null : previous);
    }
  }

  // The first legend stays interactive while the fieldset locks other actions.
  const notice = waiting && <legend className="mail-body-wait">
    <span role="status">{t("Opening saved message…")}</span>
    <button className="ui-button ui-button--secondary" type="button" onClick={waiting.cancel}>
      {t("Cancel opening")}
    </button>
  </legend>;

  return { read, notice, cancel: () => active.current?.cancel() };
}
