import { useEffect, useRef } from "react";

export function nextMessage<T>(messages: readonly T[] | undefined, selected: T | undefined, equals: (a: T, b: T) => boolean): T | undefined {
  if (!messages || selected === undefined) return;
  const index = messages.findIndex(message => equals(message, selected));
  return index < 0 ? undefined : messages[index + 1];
}

// Warm at most one neighbor after opening a body. Foreground reading always takes priority.
export function useMailBodyPrefetch(key: string | undefined, load: (current: () => boolean) => Promise<void>) {
  const latest = useRef(load);
  latest.current = load;
  const seen = useRef(new Set<string>());
  useEffect(() => {
    if (!key || seen.current.has(key)) return;
    let active = true;
    const current = () => active && document.visibilityState !== "hidden" && navigator.onLine;
    const timer = window.setTimeout(() => {
      if (!current()) return;
      if (seen.current.size >= 128) seen.current.clear();
      seen.current.add(key);
      void latest.current(current).catch(() => { /* Open will retry a missing body on demand. */ });
    }, 2000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [key]);
}
