import type { Draft } from "./index";

// Match Simplified and Traditional Chinese mail text regardless of the UI locale.
const mention = /\u9644\u4ef6|\u9644\u4e0a|\u968f\u4fe1\u9644|\u96a8\u4fe1\u9644|\u9644\u6a94|\u9644\u6863|\u89c1\u9644\u56fe|\u898b\u9644\u5716|\b(?:attach(?:ed|ing|ments?)?|enclosed|enclosures?)\b/i;
const inheritedSubject = /^(?:re|fw|fwd|\u56de\u590d|\u56de\u8986|\u7b54\u590d|\u8f6c\u53d1|\u8f49\u5bc4)\s*[:：]/i;
const historySeparator = /^(?:[-_]{2,}\s*(?:original message|forwarded message|\u539f\u59cb\u90ae\u4ef6|\u539f\u59cb\u90f5\u4ef6|\u8f6c\u53d1\u90ae\u4ef6|\u8f49\u5bc4\u90f5\u4ef6)\s*[-_]{2,}|begin forwarded message:|\u4ee5\u4e0b\u662f\u8f6c\u53d1\u7684\u90ae\u4ef6[:：])$/i;
const attribution = /^(?:on .+ wrote|.+(?:\u5199\u9053|\u5beb\u9053))[:：]$/i;
const quoted = /^[>＞]/;

// Plain text only. Keep replies between quoted lines, but stop at an unmarked history block.
export function needsAttachmentReminder({ subject, body, attachments }: Pick<Draft, "subject" | "body" | "attachments">) {
  if (attachments?.length) return false;
  if (!inheritedSubject.test(subject.trimStart()) && mention.test(subject)) return true;
  const lines = body.split(/\r\n?|\n/);
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (quoted.test(line)) continue;
    if (historySeparator.test(line)) break;
    if (attribution.test(line)) {
      let next = index + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      if (next === lines.length || !quoted.test(lines[next].trimStart())) break;
      continue;
    }
    if (/^(?:from|\u53d1\u4ef6\u4eba|\u5bc4\u4ef6\u8005)[:：]/i.test(line) &&
      /^(?:sent|date|\u53d1\u9001\u65f6\u95f4|\u65e5\u671f|\u5bc4\u4ef6\u65e5\u671f)[:：]/i.test(lines[index + 1]?.trimStart() ?? "")) break;
    if (mention.test(line)) return true;
  }
  return false;
}
