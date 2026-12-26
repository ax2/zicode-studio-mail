import { useEffect, useState } from "react";
import type { Invoke } from "./index";

export const pageSizes = [10, 20, 30] as const;
export type Preferences = {
  autoMarkRead: boolean;
  autoDownloadMessageBody: boolean;
  pageSize: (typeof pageSizes)[number];
  showMessageSnippet: boolean;
};
export const defaults: Preferences = { autoMarkRead: false, autoDownloadMessageBody: true, pageSize: 20, showMessageSnippet: true };

const preferenceKeys = Object.keys(defaults) as (keyof Preferences)[];

type Snapshot = {
  transport: Invoke;
  loadAttempt: number;
  value: Preferences | null;
  submitted?: Preferences;
  phase: "ready" | "load-error" | "saving" | "saved" | "merged" | "save-error" | "reloading" | "reloaded" | "reload-error";
};

function preferenceValue(response: Partial<Preferences>, legacyRead = false): Preferences {
  // A legacy read may omit newer fields. Explicit null or invalid values are never defaults.
  const fallback = legacyRead ? defaults : undefined;
  const { autoDownloadMessageBody, autoMarkRead = fallback?.autoMarkRead,
    pageSize = fallback?.pageSize, showMessageSnippet = fallback?.showMessageSnippet } = response ?? {};
  if (typeof autoMarkRead !== "boolean" || typeof autoDownloadMessageBody !== "boolean" ||
      typeof showMessageSnippet !== "boolean" || pageSize === undefined || !pageSizes.includes(pageSize)) {
    throw Error("mail_invalid");
  }
  return { autoMarkRead, autoDownloadMessageBody, pageSize, showMessageSnippet };
}

export function samePreferences(a: Preferences, b: Preferences | null) {
  return b !== null && preferenceKeys.every(key => a[key] === b[key]);
}

export function useMailPreferences(transport?: Invoke) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    setSnapshot(previous => previous?.transport === transport ? previous : null);
    if (!transport) return;
    let current = true;
    const read = async () => {
      try {
        const value = preferenceValue(await transport({ kind: "readPreferences" }), true);
        if (current) setSnapshot({ transport, loadAttempt, value, phase: "ready" });
      } catch {
        if (current) setSnapshot({ transport, loadAttempt, value: null, phase: "load-error" });
      }
    };
    void read();
    return () => { current = false; };
  }, [transport, loadAttempt]);

  const state = snapshot?.transport === transport && snapshot?.loadAttempt === loadAttempt ? snapshot : null;
  const busy = state?.phase === "saving" || state?.phase === "reloading";

  async function save(value: Preferences) {
    if (!transport || !state?.value || busy) return;
    const submitted = state.submitted ?? value;
    // Retrying an uncertain write must not include preferences changed in another window.
    const changed = preferenceKeys.filter(key => submitted[key] !== state.value?.[key]);
    if (!changed.length) return;
    const patch = Object.fromEntries(changed.map(key => [key, submitted[key]]));
    const pending: Snapshot = { ...state, submitted, phase: "saving" };
    setSnapshot(pending);
    try {
      const stored = preferenceValue(await transport({ kind: "writePreferences", ...patch }));
      if (changed.some(key => stored[key] !== submitted[key])) throw Error("mail_invalid");
      const phase = samePreferences(stored, submitted) ? "saved" : "merged";
      setSnapshot(previous => previous === pending ? { transport, loadAttempt, value: stored, phase } : previous);
    } catch {
      setSnapshot(previous => previous === pending ? { ...pending, phase: "save-error" } : previous);
    }
  }

  async function reload() {
    if (!transport || !state?.submitted || busy) return;
    const pending: Snapshot = { ...state, phase: "reloading" };
    setSnapshot(pending);
    try {
      // Do not turn a missing field into permission while resolving an uncertain write.
      const value = preferenceValue(await transport({ kind: "readPreferences" }));
      setSnapshot(previous => previous === pending ? { transport, loadAttempt, value, phase: "reloaded" } : previous);
    } catch {
      setSnapshot(previous => previous === pending ? { ...pending, phase: "reload-error" } : previous);
    }
  }

  // The host may have committed a write even if its reply never arrived.
  const verified = state?.submitted ? null : state?.value;
  return {
    value: state?.value ?? null,
    submitted: state?.submitted,
    autoMarkRead: verified?.autoMarkRead === true,
    phase: state?.phase ?? "loading",
    initializing: Boolean(transport && snapshot?.transport !== transport),
    inbox: {
      autoDownloadMessageBody: !transport || verified?.autoDownloadMessageBody === true,
      pageSize: state?.value?.pageSize ?? defaults.pageSize,
      showMessageSnippet: !transport || verified?.showMessageSnippet === true,
    },
    retry: () => {
      if (!transport || state?.phase !== "load-error") return;
      setLoadAttempt(attempt => attempt + 1);
    },
    save,
    reload,
  };
}
