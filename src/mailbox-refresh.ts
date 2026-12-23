import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { Invoke } from "./index";

const minute = 60_000;
const idleRetry = 1000;
const maximumFailureDelay = 30 * minute;
export const folderRefreshIntervals = [0, 1, 5, 15] as const;
export type FolderRefreshInterval = (typeof folderRefreshIntervals)[number];
const refreshKey = "studio.mail.folderRefreshMinutes";
// The active provider can remount when the selected account changes.
let refreshInFlight = false;
// The inbox remounts on account changes. Keep failed folders with this mail profile.
export type MailboxRetries = Map<string, { due: number; failures: number }>;
export const MailboxRetryContext = createContext<MailboxRetries | null>(null);

function readLegacyFolderRefresh(): FolderRefreshInterval | undefined {
  try {
    const value = localStorage.getItem(refreshKey);
    return folderRefreshIntervals.find(interval => String(interval) === value);
  } catch { return undefined; }
}

function saveLegacyFolderRefresh(value: FolderRefreshInterval) {
  try { localStorage.setItem(refreshKey, String(value)); }
  catch { /* Mail can still refresh for the current window when storage is unavailable. */ }
}

export function useFolderRefreshPreference(transport?: Invoke) {
  const [localValue, setLocalValue] = useState(() => readLegacyFolderRefresh() ?? 5);
  type Snapshot = { transport: Invoke; value: FolderRefreshInterval | null; phase: "ready" | "saving" | "error" };
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const state = snapshot?.transport === transport ? snapshot : null;

  useEffect(() => {
    if (!transport) return;
    let current = true;
    const read = async () => {
      const legacyMinutes = readLegacyFolderRefresh();
      try {
        const stored = await transport<{ minutes: FolderRefreshInterval }>({ kind: "readFolderRefresh", legacyMinutes });
        if (!folderRefreshIntervals.includes(stored?.minutes)) throw Error("mail_invalid");
        if (current) setSnapshot({ transport, value: stored.minutes, phase: "ready" });
      } catch {
        if (current) setSnapshot({ transport, value: null, phase: "error" });
      }
    };
    void read();
    return () => { current = false; };
  }, [transport]);

  async function change(value: FolderRefreshInterval) {
    if (!transport) {
      setLocalValue(value);
      saveLegacyFolderRefresh(value);
      return;
    }
    if (!state || state.phase === "saving") return;
    const pending: Snapshot = { ...state, phase: "saving" };
    setSnapshot(pending);
    try {
      const stored = await transport<{ minutes: FolderRefreshInterval }>({ kind: "writeFolderRefresh", minutes: value });
      if (stored?.minutes !== value) throw Error("mail_invalid");
      setSnapshot(previous => previous === pending ? { ...pending, value, phase: "ready" } : previous);
    } catch {
      setSnapshot(previous => previous === pending ? { ...pending, phase: "error" } : previous);
    }
  }

  return {
    value: state?.value ?? localValue,
    scheduledInterval: transport ? state?.value ?? undefined : localValue,
    loading: Boolean(transport && !state),
    saving: state?.phase === "saving",
    error: state?.phase === "error",
    change,
  };
}


export function useMailboxRefresh(scope: string, interval: FolderRefreshInterval | undefined, busy: boolean,
  refresh: (isCurrent: () => boolean) => Promise<boolean>) {
  const latest = useRef({ scope, interval, busy, refresh });
  latest.current = { scope, interval, busy, refresh };
  const request = useRef<() => void>(() => {});
  const [localRetries] = useState<MailboxRetries>(() => new Map());
  const retries = useContext(MailboxRetryContext) ?? localRetries;

  useEffect(() => {
    if (interval === undefined) return;
    const now = Date.now();
    for (const [key, retry] of retries) {
      if (key !== scope && retry.due <= now) retries.delete(key);
    }
    const retry = retries.get(scope);
    const minutes = interval;
    let live = true;
    let pending = true;
    let running = false;
    let due = retry?.due ?? 0;
    let failures = retry?.failures ?? 0;
    let timer: number | undefined;
    let availabilityRevision = 0;
    const active = () => live && latest.current.scope === scope && latest.current.interval === interval;
    const available = () => document.visibilityState !== "hidden" && navigator.onLine;
    function schedule(delay: number) {
      window.clearTimeout(timer);
      if (active() && available() && pending && !running) timer = window.setTimeout(() => void tick(), delay);
    }
    async function tick() {
      if (!active() || !available() || running) return;
      if (latest.current.busy || refreshInFlight) { schedule(idleRetry); return; }
      const revision = availabilityRevision;
      const isCurrent = () => active() && available() && availabilityRevision === revision;
      running = true;
      refreshInFlight = true;
      pending = false;
      let success = false;
      try { success = await latest.current.refresh(isCurrent); }
      catch { /* Leave cached messages in place and retry at the failure interval. */ }
      finally {
        running = false;
        refreshInFlight = false;
        if (active()) {
          if (isCurrent()) {
            failures = success ? 0 : failures + 1;
            pending ||= minutes > 0;
            const delay = success ? minutes * minute : Math.min(maximumFailureDelay, Math.max(5, minutes) * minute * (2 ** Math.min(failures - 1, 3)));
            due = Date.now() + delay;
            if (success) retries.delete(scope);
            else retries.set(scope, { due, failures });
          } else { pending = true; }
          schedule(Math.max(0, due - Date.now()));
        }
      }
    }
    function onAvailability() {
      availabilityRevision++;
      schedule(Math.max(0, due - Date.now()));
    }
    request.current = () => {
      pending = true;
      if (!failures) due = 0;
      schedule(Math.max(0, due - Date.now()));
    };
    document.addEventListener("visibilitychange", onAvailability);
    window.addEventListener("offline", onAvailability);
    window.addEventListener("online", onAvailability);
    schedule(Math.max(0, due - Date.now()));
    return () => {
      live = false;
      request.current = () => {};
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onAvailability);
      window.removeEventListener("offline", onAvailability);
      window.removeEventListener("online", onAvailability);
    };
  }, [scope, interval, retries]);

  return () => request.current();
}

export function retainLoadedMessages<T, K>(fresh: readonly T[], old: readonly T[], id: (entry: T) => K): T[] | null {
  // New arrivals shift the page boundary. Only reuse the old cursor if the pages still join.
  if (!fresh.length) return null;
  const boundary = id(fresh[fresh.length - 1]);
  const index = old.findIndex(entry => id(entry) === boundary);
  if (index < 0) return null;
  const loaded = new Set(fresh.map(id));
  return [...fresh, ...old.slice(index + 1).filter(entry => !loaded.has(id(entry)))];
}
