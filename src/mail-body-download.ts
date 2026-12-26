import { useCallback, useContext, useLayoutEffect, useRef } from "react";
import { MailPreviewActive } from "./MailAttachments";

const available = () => navigator.onLine && document.visibilityState !== "hidden";

// A cache miss may arrive long after the click. Leaving the reader or losing
// permission retires that click, even if the next selection can download again.
export function useAutomaticBodyDownload(enabled: boolean) {
  const active = useContext(MailPreviewActive);
  const allowed = active && enabled;
  const revision = useRef(0);
  const cancel = useCallback(() => { revision.current++; }, []);

  useLayoutEffect(() => {
    if (!allowed) return;
    window.addEventListener("offline", cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      cancel();
      window.removeEventListener("offline", cancel);
      document.removeEventListener("visibilitychange", cancel);
    };
  }, [allowed, cancel]);

  function begin() {
    if (!allowed || !available()) return;
    const attempt = revision.current;
    return () => attempt === revision.current && available();
  }

  return { begin, cancel };
}
