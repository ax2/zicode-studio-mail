import { type ReactNode, type Ref, useCallback, useState } from "react";
import { t } from "@zicode/studio-sdk";

type List = "search" | [account: string, folder: string];

export function useMailListFilters<T extends { unread?: boolean }>(
  rows: T[] = [], list: List, attachmentFlag: (row: T) => boolean | undefined,
  activeFilter?: Ref<HTMLInputElement>,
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
  const showUnread = unread || rows.some(row => typeof row.unread === "boolean");
  const showFiles = attachments || rows.some(row => typeof attachmentFlag(row) === "boolean");
  const showCount = rows.length > 0 && (attachments || (search && unread));
  const controls = (selectAll?: ReactNode) => <>
    {(selectAll || showUnread || showFiles) && <div className="mail-list-filters">
      {selectAll}
      {showUnread && <label>
        <input type="checkbox" ref={unread ? activeFilter : undefined} checked={unread}
          onChange={event => setSelected({ key, unread: event.target.checked, attachments })} />
        {t(search ? "Unread on this page" : "Unread only")}
      </label>}
      {showFiles && <label>
        <input type="checkbox" ref={attachments && !unread ? activeFilter : undefined} checked={attachments}
          onChange={event => setSelected({ key, unread, attachments: event.target.checked })} />
        {t(search ? "With attachments on this page" : "With attachments")}
      </label>}
      {showCount && <span role="status">{t(search ? "Showing {shown} of {total}" : "{shown} of {total} loaded")
        .replace("{shown}", String(visible.length)).replace("{total}", String(rows.length))}</span>}
    </div>}
    {showCount && !visible.length && <p>{t(!search
      ? "No loaded messages match. Clear the filters to see all loaded mail."
      : unread && attachments ? "No unread messages with attachments on this page. Clear the filters to see all."
      : unread ? "No known unread messages on this page. Uncheck the filter to see all."
      : "No known attachments on this page. Uncheck the filter to see the full page.")}</p>}
    {!visible.length && !showCount && <p role={search || unread ? "status" : undefined}>
      {t(search ? "No matching cached messages." : unread ? "No known unread messages loaded." : "No messages on this page.")}
    </p>}
  </>;
  return { visible, controls, hasFiles, reset, unread, attachments };
}
