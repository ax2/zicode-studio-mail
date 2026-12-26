import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { isImeComposing, t } from "@zicode/studio-sdk";
import type { Draft } from "./index";

export function MailDraftList({ drafts, selected, disabled, onSelect, children }: {
  drafts: Draft[];
  selected?: string;
  disabled: boolean;
  onSelect: (draft: Draft) => void;
  children: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const firstResult = useRef<HTMLButtonElement>(null);
  const id = useId();
  const term = query.trim().toLowerCase();
  const results = useMemo(() => term ? drafts.filter(draft =>
    [draft.subject, draft.recipient, draft.body].some(text => text.toLowerCase().includes(term))) : drafts,
  [drafts, term]);

  function clear() {
    setQuery("");
    input.current?.focus();
  }

  return <>
    <div className="mail-draft-tools">
      {drafts.length > 0 && <div className="mail-draft-query">
        <input type="search" className="ui-input" ref={input} autoComplete="off" spellCheck={false}
          aria-label={t("Search local drafts")} aria-keyshortcuts="ArrowDown Escape"
          placeholder={t("Search subject, recipient or body")}
          value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (isImeComposing(event.nativeEvent)) return;
            if (event.key === "ArrowDown" && firstResult.current && !disabled) {
              event.preventDefault();
              firstResult.current.focus();
            }
            if (event.key === "Escape" && query) {
              event.preventDefault();
              event.stopPropagation();
              clear();
            }
          }} />
        {query && <button type="button" className="ui-button" onClick={clear}
          aria-label={t("Clear draft search")}>{t("Clear")}</button>}
      </div>}
      {children}
    </div>
    {term && drafts.length > 0 && <div className="mail-draft-status" role="status">
      {results.length ? t("Matching drafts · {matches} / {total}")
        .replace("{matches}", String(results.length)).replace("{total}", String(drafts.length))
        : t("No matching drafts.")}
    </div>}
    {results.length > 0 && <ul className="mail-draft-results" aria-label={t("Local drafts folder")}>
      {results.map((draft, index) => {
        const subject = draft.subject.trim();
        const recipient = draft.recipient.trim();
        const title = subject || recipient || t("Untitled draft");
        const description = subject && recipient ? id + "-" + index : undefined;
        return <li key={draft.id}>
          <button type="button" className="ui-button" ref={index === 0 ? firstResult : undefined}
            disabled={disabled} aria-pressed={selected === draft.id}
            aria-label={title} aria-describedby={description} onClick={() => onSelect(draft)}>
            <bdi translate="no" title={title}>{title}</bdi>
            {description && <bdi translate="no" id={description} title={recipient}>{recipient}</bdi>}
          </button>
        </li>;
      })}
    </ul>}
  </>;
}
