import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { Invoke } from "./index";
import { cancelledBodyLookup, useMailBodyWait } from "./mail-body-wait";

// An automatic list refresh owns the provider lock. A concurrent cache lookup
// owns only the reader, and neither request can release the other's controls.
export function useInboxBodyWait<T>(invoke: Invoke, account: string, folder: string) {
  const wait = useMailBodyWait(invoke, account);
  const current = useRef<{ invoke: Invoke; account: string; folder: string; cancel: () => void } | null>(null);
  const [mode, setMode] = useState<"opening" | "preview">();

  const abandon = useCallback(() => {
    current.current?.cancel();
    current.current = null;
    setMode(undefined);
  }, []);
  useLayoutEffect(() => () => {
    const request = current.current;
    // Retire a completed preview too, but never cancel a newer reader's lookup.
    if (!request || (request.invoke === invoke && request.account === account && request.folder === folder)) abandon();
  }, [invoke, account, folder, abandon]);

  function read(lookup: Promise<T | null>) {
    setMode(undefined);
    return wait.read(lookup);
  }

  async function preview(lookup: () => Promise<T | null>, show: (body: T | null) => void,
    cancel: () => void, fail: (error: unknown) => void) {
    if (current.current) return;
    const request = { invoke, account, folder, cancel: wait.cancel };
    current.current = request;
    setMode("opening");
    try {
      const result = await wait.read(lookup());
      if (current.current !== request) return;
      if (result === cancelledBodyLookup) cancel();
      else show(result);
    } catch (error) {
      if (current.current !== request) return;
      if (String(error).replace(/^Error:\s*/, "") === "mail_cache_empty") show(null);
      else fail(error);
    } finally {
      if (current.current === request) {
        current.current = null;
        setMode("preview");
      }
    }
  }

  // Only an ordinary open may schedule a neighbor prefetch, even if the
  // automatic refresh finishes while the cached message stays on screen.
  return { read, notice: wait.notice, opening: mode === "opening", cacheOnly: !!mode, preview, abandon };
}
