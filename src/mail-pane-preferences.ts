import { useEffect, useRef, useState } from "react";
import type { Invoke } from "./index";
import type { MailReadingLayout } from "./MailInboxLayout";

export type Pane = "directory" | "columns" | "rows";
export const paneRules = {
  directory: { min: 180, max: 384, initial: 272, step: 16, label: "Resize mailbox directory" },
  columns: { min: 30, max: 63, initial: 39, step: 3, label: "Resize message list width" },
  rows: { min: 28, max: 68, initial: 44, step: 3, label: "Resize message list height" },
} as const;
export const paneDefaults = { directory: paneRules.directory.initial, columns: paneRules.columns.initial, rows: paneRules.rows.initial };
type Preferences = Record<Pane, number> & { layout: MailReadingLayout };
const defaults: Preferences = { ...paneDefaults, layout: "columns" };
const sizeKey = "studio.mail.paneSizes";
const layoutKey = "studio.mail.readingLayout";
const panes = Object.keys(paneDefaults) as Pane[];

export function limitPane(pane: Pane, value: number) {
  const { min, max } = paneRules[pane];
  return Math.max(min, Math.min(max, Math.round(value)));
}

function readLocal(): Partial<Preferences> {
  try {
    const raw = JSON.parse(localStorage.getItem(sizeKey) ?? "null");
    const value: Partial<Preferences> = {};
    for (const pane of panes) if (Number.isFinite(raw?.[pane])) value[pane] = limitPane(pane, raw[pane]);
    const layout = localStorage.getItem(layoutKey);
    if (layout === "rows" || layout === "columns") value.layout = layout;
    return value;
  } catch { return {}; }
}

function cache(value: Preferences) {
  try {
    const { layout, ...sizes } = value;
    if (panes.every(pane => sizes[pane] === paneDefaults[pane])) localStorage.removeItem(sizeKey);
    else localStorage.setItem(sizeKey, JSON.stringify(sizes));
    localStorage.setItem(layoutKey, layout);
  } catch { /* Preserve the current session when origin storage is unavailable. */ }
}

function valid(value: Preferences): boolean {
  return (value?.layout === "rows" || value?.layout === "columns") &&
    panes.every(pane => Number.isInteger(value[pane]) && value[pane] === limitPane(pane, value[pane]));
}

export function useMailPanePreferences(transport?: Invoke) {
  const [value, setValue] = useState(() => ({ ...defaults, ...readLocal() }));
  const current = useRef(value);
  const revision = useRef(0);
  const durable = useRef<{ transport: Invoke; tail: Promise<void> }>(undefined);
  function apply(next: Preferences) {
    current.current = next;
    setValue(next);
  }
  useEffect(() => {
    if (!transport) return;
    const legacy = readLocal();
    const original = revision.current;
    const source = { transport, tail: Promise.resolve() };
    durable.current = source;
    source.tail = Promise.resolve().then(() => transport<Preferences>({
      kind: "readPanePreferences", ...(Object.keys(legacy).length ? { legacy } : {}),
    })).then(stored => {
      if (source === durable.current && original === revision.current && valid(stored)) {
        current.current = stored;
        setValue(stored);
        cache(stored);
      }
    }).catch(() => { /* Keep the origin cache or defaults during local Host failures. */ });
    return () => { if (durable.current === source) durable.current = undefined; };
  }, [transport]);

  function change(patch: Partial<Preferences>, save = true) {
    const edition = ++revision.current;
    const next = { ...current.current, ...patch };
    apply(next);
    if (!save) return;
    cache(next);
    const source = durable.current;
    if (!source || source.transport !== transport) return;
    source.tail = source.tail.then(async () => {
      if (source !== durable.current) return;
      const stored = await source.transport<Preferences>({ kind: "writePanePreferences", patch });
      if (source === durable.current && edition === revision.current && valid(stored)) {
        apply(stored);
        cache(stored);
      }
    }).catch(() => { /* The current layout remains usable with the origin cache. */ });
  }
  return { value, change };
}
