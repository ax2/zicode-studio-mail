import { useLayoutEffect, useMemo, useState } from "react";
import type { Invoke } from "./index";

type Operation = { downloading?: string };
type Source = { invoke: Invoke; active: boolean; locked?: Operation; batchId?: string };
type Entry = { message: { accountId: string } };

function cancel(source: Source) {
  const batchId = source.batchId;
  source.batchId = undefined;
  if (batchId) void source.invoke({ kind: "cancel", batchId }).catch(() => {});
}

export function useAttachmentBatchSource(
  invoke: Invoke,
  items: Entry[],
  preview: Entry[] | undefined,
  retire: (account: string) => void,
) {
  const [busy, setBusy] = useState(false);
  const source = useMemo<Source>(() => ({ invoke, active: false }), [invoke]);
  useLayoutEffect(() => {
    source.active = true;
    setBusy(false);
    return () => {
      source.active = false;
      source.locked = undefined;
      cancel(source);
    };
  }, [source]);

  useLayoutEffect(() => {
    function cleared(event: Event) {
      const account = (event as CustomEvent<unknown>).detail;
      if (typeof account !== "string" || !account || !source.active) return;
      const matches = (item: Entry) => item.message.accountId === account;
      if (!items.some(matches) && !preview?.some(matches)) return;
      // An unrelated write already sent to the host must settle before it can be queued again.
      if (!source.locked?.downloading || source.locked.downloading === account) {
        source.locked = undefined;
        setBusy(false);
      }
      retire(account);
      cancel(source);
    }
    window.addEventListener("studio-mail-cache-cleared", cleared);
    return () => window.removeEventListener("studio-mail-cache-cleared", cleared);
  }, [source, items, preview, retire]);

  function begin() {
    const operation: Operation = {};
    source.locked = operation;
    setBusy(true);
    const current = () => source.active && source.locked === operation;
    return {
      operation, current,
      finish() {
        if (!current()) return;
        source.locked = undefined;
        setBusy(false);
      },
    };
  }

  return { source, busy, begin };
}
