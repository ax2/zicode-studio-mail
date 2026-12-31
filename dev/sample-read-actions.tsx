import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Invoke } from "../src";
import type { SampleReadControl } from "../src/SearchReadAction";
import { checkSampleRead, setSampleRead } from "./sample-read";

type Failure = { next: boolean; reason: "uncertain" | "different" | "unavailable" };

function feedback(zh: boolean, { next, reason }: Failure) {
  if (reason === "unavailable") {
    return zh ? "暂时无法读取本地记录，请再次核对。" : "Could not check local read status. Try checking again.";
  }
  if (reason === "different") {
    return zh ? "本地记录与这次标记不符。可再次核对或重新标记。" : "Saved statuses do not match the change. Check again or retry.";
  }
  if (zh) return next ? "未能确认样例已标为未读。可先核对本地记录。" : "未能确认样例已标为已读。可先核对本地记录。";
  return next ? "Could not confirm marking as unread. Check the local status before retrying."
    : "Could not confirm marking as read. Check the local status before retrying.";
}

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
    const note = useId();
    const [failure, setFailure] = useState<Failure>();
    const scope = JSON.stringify([messages, unread]);
    const checking = useRef<Promise<boolean | null> | null>(null);
    useLayoutEffect(() => { setFailure(undefined); }, [scope]);
    useLayoutEffect(() => () => {
      if (checking.current) {
        checking.current = null;
        setSaving(false);
      }
    }, [scope, blocked]);

    async function save(next: boolean) {
      if (blocked || saving) return;
      setSaving(true);
      setFailure(undefined);
      try {
        await setSampleRead(local, messages, next);
        onSaved(next);
      } catch {
        setFailure({ next, reason: "uncertain" });
      } finally {
        setSaving(false);
      }
    }

    async function check(button: HTMLButtonElement) {
      if (blocked || saving || !failure) return;
      const { next } = failure;
      setSaving(true);
      const attempt = checkSampleRead(local, messages, next).catch(() => null);
      checking.current = attempt;
      const confirmed = await attempt;
      if (checking.current !== attempt) return;
      checking.current = null;
      setSaving(false);
      if (button.closest("[hidden]")) return;
      if (!confirmed) {
        setFailure({ next, reason: confirmed === null ? "unavailable" : "different" });
        return;
      }
      // The check button disappears on success. Keep keyboard users in the same pane.
      if (button.ownerDocument.activeElement === button) {
        const subject = button.closest("article")?.querySelector<HTMLElement>("h3[tabindex]");
        const pane = button.closest<HTMLElement>(".mail-inbox-reader, .mail-inbox-messages");
        (subject ?? pane)?.focus({ preventScroll: true });
      }
      setFailure(undefined);
      onSaved(next);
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
      {failure && <>
        <span role="alert" id={note}>{feedback(zh, failure)}</span>
        <button type="button" className="ui-button ui-button--sm" aria-describedby={note}
          disabled={blocked} aria-disabled={pending || undefined} onClick={event => void check(event.currentTarget)}>
          {zh ? "核对本地已读状态" : "Check local read status"}
        </button>
      </>}
    </>;
  };
}
