import { createContext, type RefObject, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import type { Invoke } from "./index";
import { pendingStars } from "./mail-star-revisions";

export type StarState = { starred: boolean; revision?: string; busy?: boolean; failure?: "local" | "sync" };
type Binding = {
  local: Invoke;
  reads: Map<string, symbol | "ready" | "failed">;
  writing: Set<string>;
};

export const StarRefresh = createContext<((accounts: Iterable<string>) => void) | null>(null);
export function useRefreshMailStars() {
  return useContext(StarRefresh);
}

export function useStarSnapshots(local: Invoke, current: RefObject<{ accounts: { id: string }[] }>) {
  const [states, setStates] = useState(new Map<string, Map<string, StarState>>());
  const [ready, setReady] = useState(new Map<string, boolean>());
  const source = useRef<Binding | null>(null);
  // Account and message IDs can recur in another profile. The local binding
  // owns all reads and writes, including those still waiting for a response.
  useLayoutEffect(() => {
    source.current = { local, reads: new Map(), writing: new Set() };
    setStates(new Map());
    setReady(new Map());
    return () => { source.current = null; };
  }, [local]);

  const load = useCallback(async (account: string, refresh = false) => {
    const owner = source.current;
    if (!owner || owner.local !== local || (!refresh && owner.reads.has(account))) return;
    const request = Symbol();
    const writing = new Set(owner.writing);
    owner.reads.set(account, request);
    if (refresh) setReady(previous => {
      const next = new Map(previous);
      next.delete(account);
      return next;
    });
    try {
      const pending = await pendingStars(local, account);
      if (source.current !== owner || owner.reads.get(account) !== request) return;
      owner.reads.set(account, "ready");
      setStates(previous => {
        const entries = new Map(previous.get(account));
        // Replace only pending choices. An earlier write can finish before
        // this read and must keep its own confirmation.
        for (const [id, state] of entries) {
          if (state.revision && !writing.has(id)) entries.delete(id);
        }
        for (const [id, state] of pending) {
          if (!writing.has(id)) entries.set(id, state);
        }
        return new Map(previous).set(account, entries);
      });
      setReady(previous => new Map(previous).set(account, true));
    } catch {
      if (source.current !== owner || owner.reads.get(account) !== request) return;
      owner.reads.set(account, "failed");
      setReady(previous => new Map(previous).set(account, false));
    }
  }, [local]);

  const refresh = useCallback((targets: Iterable<string>) => {
    // Unseen accounts load on first mount. Refresh only known accounts
    // represented by this search, at most once per account.
    for (const account of new Set(targets)) {
      if (source.current?.reads.has(account) && current.current.accounts.some(item => item.id === account)) {
        void load(account, true);
      }
    }
  }, [current, load]);

  function update(account: string, id: string, state: StarState | undefined) {
    setStates(items => {
      const entries = new Map(items.get(account));
      if (state) entries.set(id, state);
      else entries.delete(id);
      return new Map(items).set(account, entries);
    });
  }

  return { source, states, ready, load, refresh, update };
}
