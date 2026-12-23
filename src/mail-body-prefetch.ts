import { useEffect, useRef } from "react";

export function nextMessage<T>(messages: readonly T[] | undefined, selected: T | undefined, equals: (a: T, b: T) => boolean): T | undefined {
  if (!messages || selected === undefined) return;
  const index = messages.findIndex(message => equals(message, selected));
  return index < 0 ? undefined : messages[index + 1];
}

// Warm at most one neighbor after opening a body. Foreground reading always takes priority.
export function useMailBodyPrefetch(key: string | undefined, load: (current: () => boolean) => Promise<void>) {
  const latest = useRef({ key, load });
  latest.current = { key, load };
  const seen = useRef(new Set<string>());
  const previous = useRef(Promise.resolve());
  useEffect(() => {
    if (!key || seen.current.has(key)) return;
    const available = () => document.visibilityState !== "hidden" && navigator.onLine;
    let timer: number | undefined;
    let revision = 0;
    let ready: boolean | undefined;
    const schedule = () => {
      const next = available();
      if (ready === next) return;
      ready = next;
      const attempt = ++revision;
      window.clearTimeout(timer);
      if (!ready || seen.current.has(key)) return;
      const current = () => attempt === revision && latest.current.key === key && available();
      timer = window.setTimeout(() => {
        // A slow cache lookup may outlive a disconnect or a change of selection.
        previous.current = previous.current.then(async () => {
          if (!current()) return;
          try { await latest.current.load(current); }
          catch { /* Opening the message retries a missing body on demand. */ }
          if (!current()) return;
          if (seen.current.size >= 128) seen.current.clear();
          seen.current.add(key);
        });
      }, 2000);
    };
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("offline", schedule);
    window.addEventListener("online", schedule);
    schedule();
    return () => {
      revision++;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("offline", schedule);
      window.removeEventListener("online", schedule);
    };
  }, [key]);
}
