import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isImeComposing, t } from "@zicode/studio-sdk";
import type { Draft } from "./index";
import { draftLabel, draftNumber, draftPositions } from "./mail-draft-labels";

export function MailDraftList({ drafts, selected, disabled, onSelect, children }: {
  drafts: Draft[];
  selected?: string;
  disabled: boolean;
  onSelect: (draft: Draft) => void;
  children: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const reveal = useRef<string | undefined>(undefined);
  const id = useId();
  const untitled = t("Untitled draft");
  const positions = useMemo(() => draftPositions(drafts, untitled), [drafts, untitled]);
  const term = query.trim().toLowerCase();
  const results = useMemo(() => term ? drafts.filter(draft =>
    [draft.subject, draft.recipient, draft.body].some(text => text.toLowerCase().includes(term))) : drafts,
  [drafts, term]);
  const outsideResults = Boolean(term && selected && !results.some(row => row.id === selected) &&
    drafts.some(row => row.id === selected));

  // Restore focus only after an explicit reveal. Selecting the draft again could discard unsaved text.
  useLayoutEffect(() => {
    const target = reveal.current;
    reveal.current = undefined;
    if (target && target === selected && !query && !disabled) {
      list.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
    }
  }, [query, selected, disabled]);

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
            if (event.key === "ArrowDown" && list.current && !disabled) {
              event.preventDefault();
              list.current.querySelector("button")?.focus();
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
    {term && drafts.length > 0 && <div className="mail-draft-status">
      <div role="status">
        <span>{results.length ? t("Matching drafts · {matches} / {total}")
          .replace("{matches}", String(results.length)).replace("{total}", String(drafts.length))
          : t("No matching drafts.")}</span>
        {outsideResults && <span id={id + "-hidden"}>{t("The draft you’re editing is outside the search results.")}</span>}
      </div>
      {outsideResults && <button type="button" className="ui-button ui-button--sm" disabled={disabled}
        aria-describedby={id + "-hidden"} onClick={() => {
          reveal.current = selected;
          setQuery("");
        }}>{t("Show current draft")}</button>}
    </div>}
    {results.length > 0 && <ul ref={list} className="mail-draft-results" aria-label={t("Local drafts folder")}>
      {results.map((draft, index) => {
        const { title, detail } = draftLabel(draft, untitled);
        const number = draftNumber(positions.get(draft));
        const description = detail ? id + "-" + index : undefined;
        return <li key={draft.id}>
          <button type="button" className="ui-button" disabled={disabled} aria-pressed={selected === draft.id}
            aria-label={number ? title + " · " + number : title} aria-describedby={description} onClick={() => onSelect(draft)}>
            <span className="mail-draft-title">
              <bdi translate="no" title={title}>{title}</bdi>
              {number && <span className="mail-draft-number">{number}</span>}
            </span>
            {description && <bdi translate="no" id={description} title={detail}>{detail}</bdi>}
          </button>
        </li>;
      })}
    </ul>}
  </>;
}
