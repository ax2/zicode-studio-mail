import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MailPreviewActive } from "./MailAttachments";
import type { Invoke } from "./index";
import type { ImageBlock } from "./mail-image-preference";

export type InlineMailImage = { cid: string; src: string };

export function needsInlineImages(body: { html?: string | null; inlineImages?: InlineMailImage[] }): boolean {
  return body.inlineImages === undefined && Boolean(body.html && /cid:/i.test(body.html));
}
export type MailImagePolicy = { accounts: readonly { id: string; remoteImages?: boolean; imageBlock?: ImageBlock }[]; invoke: Invoke; choose?: (id: string, enabled: boolean) => Promise<boolean> };

export const MailImageContext = createContext<MailImagePolicy | null>(null);
export const maxRemoteImages = 4;

export function allowedImageData(value: string | undefined): string | undefined {
  // Only local raster data reaches img.src. Disallow SVG, external URLs and sender attributes.
  if (!value || value.length > 704_000) return undefined;
  const match = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(value);
  if (!match || match[2].length % 4 !== 0) return undefined;
  try {
    const header = atob(match[2].slice(0, 16));
    const valid = ({
      png: header.startsWith("\x89PNG\r\n\x1a\n"),
      jpeg: header.startsWith("\xff\xd8\xff"),
      gif: header.startsWith("GIF87a") || header.startsWith("GIF89a"),
      webp: header.startsWith("RIFF") && header.slice(8, 12) === "WEBP",
    })[match[1].toLowerCase()];
    return valid ? value : undefined;
  } catch { return undefined; }
}

export function remoteImageUrl(source: string): string | undefined {
  if (source.length > 2048) return undefined;
  try {
    const url = new URL(source.startsWith("//") ? `https:${source}` : source);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return undefined;
    url.hash = "";
    return url.href;
  } catch { return undefined; }
}

export function inlineImageId(source: string): string | undefined {
  if (!/^cid:/i.test(source) || source.length > 1024) return undefined;
  try { return decodeURIComponent(source.slice(4)).toLowerCase(); }
  catch { return undefined; }
}

export function useRemoteMailImages(account: string | undefined, html: string | null | undefined, urls: string[]) {
  const policy = useContext(MailImageContext);
  const active = useContext(MailPreviewActive);
  const paneActive = useRef(active);
  // Keep the per-message results and in-flight request across pane changes.
  const resume = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (active) resume.current?.();
  }, [active]);
  const invoke = policy?.invoke;
  const row = account ? policy?.accounts.find(item => item.id === account) : undefined;
  const undecided = Boolean(row && !row.imageBlock && row.remoteImages === undefined && policy?.choose && urls.length);
  // A render may rebuild the same list. A new profile or message always needs its own decision.
  const urlKey = JSON.stringify(urls);
  const scope = useMemo(() => ({
    invoke, account, html, urls: JSON.parse(urlKey) as string[],
  }), [invoke, account, html, urlKey]);
  const [single, setSingle] = useState<typeof scope>();
  const once = undecided && active && single === scope;
  useEffect(() => {
    if (!once && single) setSingle(undefined);
  }, [once, single]);
  const allowed = (!row?.imageBlock && row?.remoteImages === true) || once;
  useLayoutEffect(() => { paneActive.current = active && allowed; }, [active, allowed]);
  const [images, setImages] = useState<{ scope: typeof scope; sources: Map<string, string> } | null>(null);
  useEffect(() => {
    // Displayed bytes belong to this request scope. Hiding a pane with an
    // account grant keeps the same effect, but revoking a grant retires it.
    const { invoke, account } = scope;
    setImages(null);
    if (!allowed || !invoke || !account || !scope.urls.length) return;
    const sources = new Map<string, string>();
    let current = true;
    let loading = false;
    let retryAfterLoad = false;

    const loadMissingImages = async () => {
      if (!current || !paneActive.current || document.hidden || !navigator.onLine) return;
      if (loading) {
        retryAfterLoad = true;
        return;
      }
      const missing = scope.urls.filter(url => !sources.has(url));
      if (!missing.length) return;
      loading = true;
      try {
        const rows = await invoke<{ url: string; src: string }[]>({
          kind: once ? "fetchRemoteImagesOnce" : "fetchRemoteImages", account, urls: missing,
        });
        if (!current || !Array.isArray(rows)) return;
        const previousCount = sources.size;
        for (const row of rows) {
          const image = allowedImageData(row.src);
          if (image && missing.includes(row.url)) sources.set(row.url, image);
        }
        if (sources.size !== previousCount) setImages({ scope, sources: new Map(sources) });
      } catch {
        // Missing images keep their alternative text until the connection returns.
      } finally {
        loading = false;
        if (retryAfterLoad) {
          retryAfterLoad = false;
          void loadMissingImages();
        }
      }
    };

    const retry = () => { void loadMissingImages(); };
    resume.current = retry;
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", retry);
    retry();
    return () => {
      current = false;
      resume.current = undefined;
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", retry);
    };
  }, [allowed, once, scope]);
  return {
    scope,
    sources: allowed && images?.scope === scope ? images.sources : undefined,
    block: active && urls.length && account && row?.imageBlock && policy?.choose
      ? { status: row.imageBlock, retry: () => { void policy.choose?.(account, false); } } : undefined,
    choose: active && undecided && !once && account && policy?.choose ? policy.choose : undefined,
    showOnce: () => { if (account && active && undecided) setSingle(scope); },
  };
}
