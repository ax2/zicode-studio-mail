import { createElement, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { t } from "@zicode/studio-sdk";
import { allowedImageData, type InlineMailImage, inlineImageId, maxRemoteImages, remoteImageUrl, useRemoteMailImages } from "./mail-body-images";
import { MailLinkContext, MailLinkReview } from "./MailLinkReview";
import { mailLinkUrl, mailTextLinks } from "./mail-link-url";

const formatting = new Set("p div span br hr b strong i em u s small sub sup h1 h2 h3 h4 h5 h6 ul ol li blockquote pre code table thead tbody tfoot tr th td".split(" "));
const skip = new Set("script style template head title noscript iframe object embed form input button select textarea audio video source link meta base".split(" "));
const remoteImageExclusions = [...skip, "svg", "math"].join(",");

type RenderLink = (url: URL, label: string, content: ReactNode, key: number) => ReactNode;

function linkText(text: string, link?: RenderLink): ReactNode {
  if (!link) return text;
  const parts: ReactNode[] = [];
  let start = 0;
  for (const match of mailTextLinks(text)) {
    if (!match.url) continue;
    parts.push(text.slice(start, match.start), link(match.url, match.label, match.label, match.start));
    start = match.start + match.label.length;
  }
  return start ? [...parts, text.slice(start)] : text;
}

function formatBody(template: HTMLTemplateElement, inline: InlineMailImage[], remote: Map<string, string> | undefined, link?: RenderLink): ReactNode {
  const local = new Map(inline.map(image => [image.cid.toLowerCase(), image.src]));
  let images = 0;
  let remaining = 20000;
  let readable = false;
  function children(parent: ParentNode, depth: number, anchorText?: string[]): ReactNode[] {
    const result: ReactNode[] = [];
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (--remaining < 0 || depth > 64) throw new RangeError("mail_body_too_complex");
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent ?? "";
        if (text.trim()) readable = true;
        anchorText?.push(text);
        result.push(linkText(text, anchorText ? undefined : link));
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const element = node as Element;
      const tag = element.localName;
      if (element.namespaceURI !== "http://www.w3.org/1999/xhtml" || skip.has(tag)) continue;
      if (tag === "img") {
        const alt = element.getAttribute("alt") ?? "";
        anchorText?.push(alt);
        const source = element.getAttribute("src")?.trim() ?? "";
        const cid = inlineImageId(source);
        const url = remoteImageUrl(source);
        const src = images < 8 && allowedImageData(cid ? local.get(cid) : url ? remote?.get(url) : source);
        if (src) {
          images++;
          readable = true;
          result.push(<img key={result.length} src={src} alt={alt} loading="lazy" />);
        } else {
          if (alt.trim()) readable = true;
          result.push(alt || t("Image blocked"));
        }
      } else if (tag === "br" || tag === "hr") {
        result.push(createElement(tag, { key: result.length }));
      } else {
        const anchor = tag === "a";
        const labelParts = anchor && !anchorText ? [] : anchorText;
        const content = children(element, depth + 1, labelParts);
        const url = link && anchor && !anchorText ? mailLinkUrl(element.getAttribute("href") ?? "") : undefined;
        if (url && link) {
          const label = labelParts?.join("").trim() || url.href;
          readable = true;
          result.push(link(url, label, content.length ? content : label, result.length));
        } else if (formatting.has(tag)) result.push(createElement(tag, { key: result.length }, content));
        else result.push(content);
      }
    }
    return result;
  }
  try {
    const content = children(template.content, 0);
    return readable ? content : null;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

const noInlineImages: InlineMailImage[] = [];

export function MailBody({ text, html, inlineImages = noInlineImages, account, observe }: {
  observe?: (node: HTMLElement | null) => void;
  text: string | null; html?: string | null; inlineImages?: InlineMailImage[]; account?: string;
}) {
  const template = useMemo(() => {
    if (!html) return null;
    // Sender markup stays in an inert document. Render a small set of new elements.
    const documentTemplate = document.createElement("template");
    documentTemplate.innerHTML = html;
    return documentTemplate;
  }, [html]);
  const remoteUrls = useMemo(() => {
    const urls = new Set<string>();
    for (const element of template?.content.querySelectorAll("img[src]") ?? []) {
      if (element.namespaceURI !== "http://www.w3.org/1999/xhtml" ||
          element.closest(remoteImageExclusions)) continue;
      const url = remoteImageUrl(element.getAttribute("src")?.trim() ?? "");
      if (url) urls.add(url);
      if (urls.size === maxRemoteImages) break;
    }
    return [...urls];
  }, [template]);
  const { sources: remote, choose, showOnce } = useRemoteMailImages(account, html, remoteUrls);
  const openLink = useContext(MailLinkContext);
  const owner = useMemo(() => ({ account, html, text, openLink }), [account, html, text, openLink]);
  const [review, setReview] = useState<{ owner: object; url: URL; label: string; trigger: HTMLButtonElement }>();
  const confirmed = useRef<typeof review>(undefined);
  const request = review?.owner === owner ? review : undefined;
  const link = useMemo<RenderLink | undefined>(() => openLink ? (url, label, content, key) =>
    <button key={key} type="button" className="mail-body-link" aria-haspopup="dialog" title={url.host}
      aria-label={label} onClick={event => setReview({ owner, url, label, trigger: event.currentTarget })}>
      {content}
    </button> : undefined, [openLink, owner]);
  const formatted = useMemo(() => template ? formatBody(template, inlineImages, remote, link) : null, [template, inlineImages, remote, link]);
  const plain = useMemo(() => text ? linkText(text, link) : null, [text, link]);
  if (!formatted && text === null) return <p>{t("This email has no plain-text body. Remote content is not loaded.")}</p>;
  return <>
    {formatted && choose && account && <MailImageChoice key={account} account={account} choose={choose} showOnce={showOnce}/>}
    {formatted ? <div ref={observe} className="mail-read-body" translate="no">{formatted}</div>
      : <pre ref={text?.trim() ? observe : undefined} className="mail-read-body" translate="no">{plain ?? t("Empty message")}</pre>}
    {request && openLink && <MailLinkReview {...request} onCancel={() => setReview(undefined)}
      onConfirm={() => {
        if (confirmed.current === request) return;
        confirmed.current = request;
        setReview(undefined);
        void openLink(request.url.href);
      }}/>}
  </>;
}

function MailImageChoice({ account, choose, showOnce }: {
  account: string;
  choose: (id: string, enabled: boolean) => Promise<boolean>;
  showOnce: () => void;
}) {
  const [status, setStatus] = useState<"ready" | "saving" | "failed">("ready");
  const busy = status === "saving";
  async function remember(enabled: boolean) {
    setStatus("saving");
    try {
      setStatus(await choose(account, enabled) ? "ready" : "failed");
    } catch {
      setStatus("failed");
    }
  }
  return <fieldset className="mail-image-choice" aria-label={t("External mail images")}>
    <p>{t("Loading external images may reveal when you opened this message and your network address to the sender.")}</p>
    <button type="button" className="ui-button ui-button--primary" disabled={busy}
      onClick={() => void remember(true)}>{t("Show for this account")}</button>
    <button type="button" className="ui-button ui-button--secondary" disabled={busy}
      onClick={showOnce}>{t("Only this message")}</button>
    <button type="button" className="ui-button ui-button--secondary" disabled={busy}
      onClick={() => void remember(false)}>{t("Block for this account")}</button>
    {status === "failed" && <p role="alert">{t("Could not save image preferences. Try again.")}</p>}
  </fieldset>;
}
