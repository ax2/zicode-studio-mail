import type { Attachment, MessageRef } from "../src/MailAttachments";

function file(selection: string, name: string, text: string) {
  return { selection, name, text, size: new TextEncoder().encode(text).byteLength };
}

const samples: { source: MessageRef; files: ReturnType<typeof file>[] }[] = [
  {
    source: { accountId: "demo-a", folder: "INBOX", uidValidity: 1, uid: 1 },
    files: [
      file("editor-outline", "outline.txt", "Thursday newsletter\n\n1. Editor’s note\n2. Design review\n3. Next issue"),
      file("editor-checklist", "checklist.txt", "Before Thursday\n\nCheck the headline.\nReview the outline.\nConfirm the credits."),
    ],
  },
  {
    source: { accountId: "demo-a", folder: "Archive", uidValidity: 1, uid: 1 },
    files: [file("archived-outline", "outline.txt", "Last issue\n\nThe archive contains the original outline from last week.")],
  },
  {
    source: { accountId: "demo-g", id: "1" },
    files: [file("writer-outline", "outline.txt", "Writer’s outline\n\nDraft the opening paragraph.\nAdd two examples.")],
  },
  {
    source: { accountId: "demo-g", id: "2" },
    files: [file("writer-review", "评审议程.txt", "设计评审 · 周五 15:00\n\n一、讨论窄屏下的阅读体验\n二、检查附件预览和键盘操作\n三、记录下一轮修改")],
  },
];

function filesFor(message: MessageRef) {
  return samples.find(({ source }) => source.accountId === message.accountId && ("id" in source
    ? "id" in message && source.id === message.id
    : "uid" in message && source.uid === message.uid && source.uidValidity === message.uidValidity &&
      source.folder === (message.folder ?? "INBOX")))?.files ?? [];
}

export function sampleAttachments(message: MessageRef): Attachment[] {
  return filesFor(message).map(({ selection, name, size }, id) => ({ id, selection, name, size }));
}

export function previewSampleText(message: MessageRef, item: Attachment): string | undefined {
  if (!Number.isSafeInteger(item.id) || item.id < 0) return undefined;
  const file = filesFor(message)[item.id];
  return file && file.selection === item.selection && file.name === item.name && file.size === item.size
    ? file.text : undefined;
}
