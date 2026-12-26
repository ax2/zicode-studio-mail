import { useCallback, useState } from "react";
import { t } from "@zicode/studio-sdk";

type List = "search" | [account: string, folder: string];

export function useMailListFilters<T extends { unread?: boolean }>(
  rows: T[] = [], list: List, attachmentFlag: (row: T) => boolean | undefined,
) {
  const search = list === "search";
  const key = JSON.stringify(list);
  const [selected, setSelected] = useState<{ key: string; unread: boolean; attachments: boolean }>();
  const reset = useCallback(() => setSelected(undefined), []);
  const unread = selected?.key === key && selected.unread;
  const attachments = selected?.key === key && selected.attachments;

  // Use the same evidence for the badge and the filter. An absent flag never triggers a body fetch.
  const hasFiles = (row: T) => attachmentFlag(row) === true;
  const visible = unread || attachments ? rows.filter(row =>
    (!unread || row.unread === true) && (!attachments || hasFiles(row))
  ) : rows;
  const showUnread = !search && (unread || rows.some(row => typeof row.unread === "boolean"));
  const showFiles = attachments || rows.some(row => typeof attachmentFlag(row) === "boolean");
  const controls = <>
    {(showUnread || showFiles) && <div className="mail-list-filters">
      {showUnread && <label>
        <input type="checkbox" checked={unread}
          onChange={event => setSelected({ key, unread: event.target.checked, attachments })} />
        {t("Unread only")}
      </label>}
      {showFiles && <label>
        <input type="checkbox" checked={attachments}
          onChange={event => setSelected({ key, unread, attachments: event.target.checked })} />
        {t(search ? "With attachments on this page" : "With attachments")}
      </label>}
      {attachments && <span role="status">{t(search ? "Showing {shown} of {total}" : "{shown} of {total} loaded")
        .replace("{shown}", String(visible.length)).replace("{total}", String(rows.length))}</span>}
    </div>}
    {attachments && !visible.length && rows.length > 0 && <p>{t(search
      ? "No known attachments on this page. Uncheck the filter to see the full page."
      : "No loaded messages match. Clear the filters to see all loaded mail.")}</p>}
    {!visible.length && (!attachments || !rows.length) && <p role={search || unread ? "status" : undefined}>
      {t(search ? "No matching cached messages." : unread ? "No known unread messages loaded." : "No messages on this page.")}
    </p>}
  </>;
  return { visible, controls, hasFiles, reset, unread, attachments };
}
