import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { isImeComposing, t } from "@zicode/studio-sdk";
import type { Draft } from "./index";
import { MailActionIcon } from "./MailActionIcon";
import { filterDrafts } from "./mail-draft-search";
import { draftLabel, draftNumber, draftPositions } from "./mail-draft-labels";

export function MailDraftList({ drafts, selected, disabled, onSelect, children }: {
  drafts: Draft[];
  selected?: string;
  disabled: boolean;
  onSelect: (draft: Draft) => void;
  children: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [withFiles, setWithFiles] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const reveal = useRef<string | undefined>(undefined);
  const id = useId();
  const untitled = t("Untitled draft");
  const positions = useMemo(() => draftPositions(drafts, untitled), [drafts, untitled]);
  const term = query.trim();
  const filtering = Boolean(term || withFiles);
  const showFiles = withFiles || drafts.some(row => row.attachments?.length);
  const results = useMemo(() => filterDrafts(drafts, term, withFiles), [drafts, term, withFiles]);
  const outsideResults = Boolean(filtering && selected && !results.some(row => row.id === selected) &&
    drafts.some(row => row.id === selected));

  // Restore focus only after an explicit reveal. Selecting the draft again could discard unsaved text.
  useLayoutEffect(() => {
    const target = reveal.current;
    reveal.current = undefined;
    if (target && target === selected && !query && !withFiles && !disabled) {
      list.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
    }
  }, [query, withFiles, selected, disabled]);

  function reset() {
    setQuery("");
    setWithFiles(false);
  }

  function clear() {
    reset();
    input.current?.focus();
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (isImeComposing(event.nativeEvent)) return;
    if (event.key === "ArrowDown" && event.currentTarget === input.current && list.current && !disabled) {
      event.preventDefault();
      list.current.querySelector("button")?.focus();
    }
    if (event.key === "Escape" && (query || withFiles)) {
      event.preventDefault();
      event.stopPropagation();
      clear();
    }
  }

  const hint = t(showFiles ? "Search subject, recipient, body or filename" : "Search subject, recipient or body");

  return <>
    <div className="mail-draft-tools">
      {drafts.length > 0 && <div className="mail-draft-query">
        <input type="search" className="ui-input" ref={input} autoComplete="off" spellCheck={false}
          aria-label={t("Search local drafts")} aria-keyshortcuts="ArrowDown Escape"
          title={hint} aria-description={hint} placeholder={showFiles ? t("Draft text or filename") : hint}
          value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={handleKey} />
        {(query || withFiles) && <button type="button" className="ui-button" onClick={clear}
          aria-label={t("Clear draft search")}>{t("Clear")}</button>}
      </div>}
      {showFiles && <label className="mail-draft-file-filter">
        <input type="checkbox" checked={withFiles} aria-keyshortcuts="Escape"
          onChange={event => setWithFiles(event.target.checked)}
          onKeyDown={handleKey} />
        {t("Drafts with attachments")}
      </label>}
      {children}
    </div>
    {filtering && drafts.length > 0 && <div className="mail-draft-status">
      <div role="status">
        <span>{results.length ? t("Matching drafts · {matches} / {total}")
          .replace("{matches}", String(results.length)).replace("{total}", String(drafts.length))
          : t("No matching drafts.")}</span>
        {outsideResults && <span id={id + "-hidden"}>{t("The draft you’re editing is outside the search results.")}</span>}
      </div>
      {outsideResults && <button type="button" className="ui-button ui-button--sm" disabled={disabled}
        aria-describedby={id + "-hidden"} onClick={() => {
          reveal.current = selected;
          reset();
        }}>{t("Show current draft")}</button>}
    </div>}
    {results.length > 0 && <ul ref={list} className="mail-draft-results" aria-label={t("Local drafts folder")}>
      {results.map((draft, index) => {
        const { title, detail } = draftLabel(draft, untitled);
        const number = draftNumber(positions.get(draft));
        const count = draft.attachments?.length ?? 0;
        const description = detail || count ? `${id}-${index}` : undefined;
        return <li key={draft.id}>
          <button type="button" className="ui-button" disabled={disabled} aria-pressed={selected === draft.id}
            aria-label={number ? `${title} · ${number}` : title} aria-describedby={description}
            onKeyDown={handleKey} onClick={() => onSelect(draft)}>
            <span className="mail-draft-title">
              <bdi translate="no" title={title}>{title}</bdi>
              {number && <span className="mail-draft-number">{number}</span>}
            </span>
            {description && <span className="mail-draft-detail" id={description}>
              {detail && <bdi translate="no" title={detail}>{detail}</bdi>}
              {count > 0 && <span className="mail-draft-file-count">
                <MailActionIcon kind="attachments" />
                {count === 1 ? t("1 attachment") : t("{count} attachments").replace("{count}", String(count))}
              </span>}
            </span>}
          </button>
        </li>;
      })}
    </ul>}
  </>;
}
