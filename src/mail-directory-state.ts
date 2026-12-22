import type { Invoke } from "./index";

export type MailDirectory = { current: string; collapsed: readonly string[]; generation: number; expanded?: boolean };
export type MailDirectoryChange = Partial<Pick<MailDirectory, "current" | "collapsed" | "expanded">>;

export const defaultDirectory: MailDirectory = { current: "INBOX", collapsed: [], generation: 0 };

export type MailSource = {
  invoke: Invoke;
  directories: Map<string, MailDirectory>;
  pendingDirectories: Map<string, Promise<unknown>>;
};

export function updateDirectoryPreference(source: MailSource, id: string, change: MailDirectoryChange, clearedGeneration?: number | null) {
  const current = source.directories.get(id) ?? defaultDirectory;
  const next = clearedGeneration === undefined
    ? { ...current, ...change }
    : { ...defaultDirectory, ...(current.expanded !== undefined && { expanded: current.expanded }),
      generation: clearedGeneration ?? current.generation + 1 };
  source.directories.set(id, next);
  if (clearedGeneration !== undefined) return next;
  const previous = source.pendingDirectories.get(id) ?? Promise.resolve();
  const saved = previous.then(() => {
    if (source.directories.get(id)?.generation !== next.generation) return;
    return source.invoke({ kind: "writeDirectoryPreferences", account: id, generation: next.generation, ...change });
  }).catch(() => { /* Keep the selected directory usable even if its preference cannot be saved. */ });
  source.pendingDirectories.set(id, saved);
  void saved.then(() => {
    if (source.pendingDirectories.get(id) === saved) source.pendingDirectories.delete(id);
  });
  return next;
}
