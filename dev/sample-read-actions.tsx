import { useState, useSyncExternalStore } from "react";
import type { Invoke } from "../src";
import type { SampleReadControl } from "../src/SearchReadAction";
import { setSampleRead } from "./sample-read";

// A selection and an open reader can contain the same message.
export function sampleReadControl(local: Invoke, zh: boolean): SampleReadControl {
  let saving = false;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const busy = () => saving;
  const setSaving = (value: boolean) => {
    saving = value;
    for (const update of listeners) update();
  };

  return function SampleReadActions({ messages, unread, blocked, onSaved }) {
    const pending = useSyncExternalStore(subscribe, busy);
    const [failed, setFailed] = useState(false);

    async function save(next: boolean) {
      if (blocked || saving) return;
      setSaving(true);
      setFailed(false);
      try {
        await setSampleRead(local, messages, next);
        onSaved(next);
      } catch {
        setFailed(true);
      } finally {
        setSaving(false);
      }
    }

    const single = messages.length === 1;
    const markRead = zh ? "样例标为已读" : single ? "Mark sample as read" : "Mark samples as read";
    const markUnread = zh ? "样例标为未读" : single ? "Mark sample as unread" : "Mark samples as unread";
    const button = (next: boolean) => <button className="ui-button ui-button--sm" type="button"
      disabled={blocked} aria-disabled={pending || undefined} onClick={() => void save(next)}>
      {next ? markUnread : markRead}
    </button>;
    return <>
      {unread === undefined ? <>{button(false)}{button(true)}</> : button(!unread)}
      {failed && <span role="alert">{zh ? "未能确认样例的已读状态，请重新打开邮件核对。"
        : "Could not confirm the sample’s read status. Reopen the message to check."}</span>}
    </>;
  };
}
