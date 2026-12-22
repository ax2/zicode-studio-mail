import { useCallback, useLayoutEffect, useRef, useState } from "react";

function foreground() {
  return navigator.onLine && document.visibilityState === "visible" && document.hasFocus();
}

// Only an explicit open can start a new attempt. Returning to the window,
// a cache update or manually marking unread must never restart the timer.
export function useAutoRead(enabled: boolean, scope: string, mark: (signal: AbortSignal) => void) {
  const [pending, setPending] = useState<{ scope: string; controller: AbortController } | null>(null);
  const attempt = enabled && pending?.scope === scope ? pending.controller : null;
  const latest = useRef(mark);
  useLayoutEffect(() => { latest.current = mark; });
  const cancel = useCallback(() => attempt?.abort(), [attempt]);
  useLayoutEffect(() => cancel, [cancel]);

  function begin(unread: boolean | undefined) {
    cancel();
    if (!enabled || unread !== true || !foreground() || typeof IntersectionObserver === "undefined") return;
    const controller = new AbortController();
    const stop = () => controller.abort();
    const { signal } = controller;
    window.addEventListener("blur", stop, { signal });
    window.addEventListener("offline", stop, { signal });
    document.addEventListener("visibilitychange", stop, { signal });
    setPending({ scope, controller });
  }

  const observe = useCallback((body: HTMLElement | null) => {
    if (!attempt || attempt.signal.aborted) return;
    if (!body?.textContent?.trim() || !foreground()) return attempt.abort();
    let timer: number | undefined;
    let submitted = false;
    const observer = new IntersectionObserver(entries => {
      if (attempt.signal.aborted) return;
      for (const entry of entries) {
        if (!entry.isIntersecting || !entry.intersectionRect.height || !entry.intersectionRect.width) {
          if (submitted) attempt.abort();
          window.clearTimeout(timer);
          timer = undefined;
        } else if (timer === undefined && !submitted) {
          timer = window.setTimeout(() => {
            if (attempt.signal.aborted || !foreground() || !body.isConnected) return;
            submitted = true;
            latest.current(attempt.signal);
          }, 2000);
        }
      }
    });
    attempt.signal.addEventListener("abort", () => {
      window.clearTimeout(timer);
      observer.disconnect();
    }, { once: true });
    observer.observe(body);
  }, [attempt]);

  return { begin, cancel, observe };
}
