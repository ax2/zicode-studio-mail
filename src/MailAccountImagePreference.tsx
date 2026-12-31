import { useLayoutEffect, useRef } from "react";
import { t } from "@zicode/studio-sdk";
import type { MailAccount } from "./MailAccountManagement";
import { MailImageBlockNotice } from "./MailImageBlockNotice";

export function MailAccountImagePreference({ account, workspaceActive, busy, change }: {
  account: MailAccount;
  workspaceActive: boolean;
  busy: boolean;
  change: (enabled: boolean) => void;
}) {
  const controls = useRef<HTMLDivElement>(null);
  const trigger = useRef<Element | null>(null);
  const checkbox = useRef<HTMLInputElement>(null);
  function choose(enabled: boolean) {
    const panel = controls.current;
    const active = panel?.ownerDocument.activeElement;
    trigger.current = panel && active && panel.contains(active) ? active : null;
    change(enabled);
  }
  useLayoutEffect(() => {
    if (!workspaceActive) {
      trigger.current = null;
      return;
    }
    const panel = controls.current;
    const source = trigger.current;
    if (!source || !panel || busy || account.imageBlock === "saving") return;
    trigger.current = null;
    const doc = panel.ownerDocument;
    if (!panel.closest("details[open]") || (doc.activeElement !== source && doc.activeElement !== doc.body)) return;
    const retry = account.imageBlock === "unconfirmed" && panel.querySelector("button");
    const next = retry || checkbox.current;
    next?.focus({ preventScroll: true });
    if (retry && retry.getBoundingClientRect().bottom > doc.documentElement.clientHeight) {
      retry.scrollIntoView?.({ block: "center", inline: "nearest" });
    }
  });
  return <div ref={controls}>
    <label title={t("External images can tell the sender that a message was opened.")}>
      <input ref={checkbox} type="checkbox" checked={account.remoteImages === true} disabled={busy}
        onChange={event => choose(event.target.checked)} />
      {t("Automatically show external images")}
    </label>
    {account.remoteImages === undefined && <div className="mail-image-choice">
      <p>{t("Loading external images may reveal when you opened this message and your network address to the sender.")}</p>
      <button type="button" className="ui-button ui-button--secondary" disabled={busy}
        onClick={() => choose(false)}>{t("Block for this account")}</button>
    </div>}
    {account.imageBlock && <MailImageBlockNotice status={account.imageBlock} retry={() => choose(false)} disabled={busy} />}
  </div>;
}
