type Provider = "gmail" | "alibaba";
export type DeliveryOutcome = "accepted" | "rejected" | "unknown" | "not_submitted" | null;
type DeliveryState = DeliveryOutcome | "sending";

export function deliveryScope(provider: Provider, accountId: string, draftId: string, revision: number) {
  const key = JSON.stringify([provider, accountId, draftId, revision]);
  const request = { accountId, draftId, revision };
  const identity = { provider, account: accountId, ...request };
  function outcome(receipt: unknown): DeliveryOutcome {
    if (receipt === null) return null;
    if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return "unknown";
    // Older hosts only return status. Explicit fields must agree with this request.
    const record = receipt as Record<string, unknown>;
    for (const [name, value] of Object.entries(identity)) {
      if (name in record && record[name] !== value) return "unknown";
    }
    const { status } = record;
    if (status === null || status === "accepted" || status === "rejected") return status;
    if (provider === "alibaba" && status === "not_submitted") return status;
    return "unknown";
  }
  return { key, request, outcome };
}

// Belongs to one Mail profile. A draft editor can unmount while its request is
// pending. Keep only revision keys and states, never draft text or credentials.
export class MailDeliverySession {
  private readonly records = new Map<string, NonNullable<DeliveryState>>();
  private readonly listeners = new Set<() => void>();

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };

  current(key: string): DeliveryState {
    return this.records.get(key) ?? null;
  }

  private update(key: string, state: DeliveryState) {
    if (this.current(key) === state) return;
    if (state === null) this.records.delete(key);
    else this.records.set(key, state);
    for (const notify of this.listeners) notify();
  }

  observe(key: string, outcome: DeliveryOutcome) {
    const prior = this.current(key);
    // Empty reads cannot release an uncertain send. A stale journal must
    // neither settle a live request nor overwrite an observed final result.
    if (outcome === null || prior === "sending" || prior === "accepted" || prior === "rejected") return;
    this.update(key, outcome);
  }

  begin(key: string) {
    const prior = this.current(key);
    if (prior !== null && prior !== "not_submitted") return false;
    this.update(key, "sending");
    return true;
  }

  finish(key: string, outcome: DeliveryOutcome) {
    if (this.current(key) === "sending") this.update(key, outcome);
  }
}
