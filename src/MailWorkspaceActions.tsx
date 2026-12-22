import type { Ref } from "react";
import { t } from "@zicode/studio-sdk";
import { PageHeaderActions } from "@zicode/studio-sdk";
import { MailActionIcon } from "./MailActionIcon";
import { MailAttachmentBatchButton } from "./MailAttachmentBatch";

export function MailWorkspaceActions({ active, settings, settingsBlocked, settingsButton, showMailboxActions, composeBlocked,
  fallbackSearch, searchActive, onSettings, onCompose, onSearch }: {
  active: boolean; settings: boolean; settingsBlocked: boolean; settingsButton: Ref<HTMLButtonElement>;
  showMailboxActions: boolean; composeBlocked: boolean; fallbackSearch: boolean; searchActive: boolean;
  onSettings: () => void; onCompose: () => void; onSearch: () => void;
}) {
  if (!active) return null;
  return <PageHeaderActions owner="com.zicode.mail">
    <div className="ui-toolbar mail-workspace-actions">
      {showMailboxActions && <>
        <button className="ui-button ui-button--primary ui-button--sm" type="button" disabled={composeBlocked}
          title={t("New")} aria-label={t("New")} onClick={onCompose}>
          <MailActionIcon kind="compose" /><span className="mail-workspace-action-label">{t("New")}</span>
        </button>
        {fallbackSearch && <button className="ui-button ui-button--secondary ui-button--sm" type="button" aria-pressed={searchActive}
          title={t("Search")} aria-label={t("Search")} onClick={onSearch}>
          <MailActionIcon kind="search" /><span className="mail-workspace-action-label">{t("Search")}</span>
        </button>}
      </>}
      {!settings && <MailAttachmentBatchButton compact />}
      <button className="ui-button ui-button--secondary ui-button--sm mail-workspace-settings" type="button"
        ref={settingsButton} disabled={settingsBlocked} aria-pressed={settings} title={t("Mail settings")} onClick={onSettings}>
        <MailActionIcon kind="settings" /><span>{t("Settings")}</span>
      </button>
    </div>
  </PageHeaderActions>;
}
