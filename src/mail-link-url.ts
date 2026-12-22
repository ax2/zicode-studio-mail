export function mailLinkUrl(value: string): URL | undefined {
  const candidate = value.trim();
  const authority = /^https?:\/\/([^/?#]+)/i.exec(candidate)?.[1];
  if (!authority || authority.includes("@") || candidate.length > 4096 ||
      /[\\\s\p{Cc}\p{Cf}]/u.test(candidate)) return;
  try {
    const url = new URL(candidate);
    if (url.hostname && !url.username && !url.password && url.href.length <= 4096) return url;
  } catch { /* Invalid absolute URL. */ }
}

export function mailLinkLabelDiffers(label: string, destination: URL): boolean {
  const visible = label.trim();
  if (/^https?:/i.test(visible)) return mailLinkUrl(visible)?.href !== destination.href;
  if (mailTextLinks(visible).some(link => link.url?.href !== destination.href)) return true;
  if (!/^(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+\.?(?::\d+)?(?:[/?#]\S*)?$/u.test(visible)) return false;
  const displayed = mailLinkUrl(`https://${visible}`);
  return visible.includes("/") || visible.includes("?") || visible.includes("#")
    ? displayed?.href !== destination.href
    : displayed?.host !== destination.host;
}

const wrappers = new Map([["（", "）"], ["【", "】"], ["《", "》"], ["「", "」"], ["『", "』"]]);

export function mailTextLinks(text: string) {
  const links = [];
  let end = 0;
  for (const match of text.matchAll(/(?<![\w+._:/-])https?:\/\//giu)) {
    if (match.index < end) continue;
    const open = text[match.index - 1];
    const close = wrappers.get(open);
    let depth = 0;
    // An outer wrapper ends the link, but paired punctuation in a path belongs to it.
    const start = match.index + match[0].length;
    for (end = start; end < text.length; end++) {
      const ch = text[end];
      if (/[\s<>"'“”‘’。，！？；、]/u.test(ch)) break;
      if (close && ch === open) depth++;
      if (ch === close) {
        if (depth === 0) break;
        depth--;
      }
    }
    if (end === start) continue;
    let label = text.slice(match.index, end).replace(/[.,!?;:]+$/, "");
    for (const [left, right] of [["(", ")"], ["[", "]"]]) {
      if (!label.endsWith(right)) continue;
      const extra = label.split(right).length - label.split(left).length;
      for (let index = 0; index < extra && label.endsWith(right); index++) label = label.slice(0, -1);
    }
    links.push({ start: match.index, label, url: mailLinkUrl(label) });
  }
  return links;
}
