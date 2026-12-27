import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { setupMailApp, type Invoke } from "../src";
import type { Attachment, MessageRef } from "../src/MailAttachments";
import { provider, withSamples } from "./fixtures";
import { memoryMail } from "./memory";
import { previewSampleText, sampleAttachments } from "./sample-attachments";

const inbox = { accountId: "demo-a", uidValidity: 1, uid: 1 };
const archive = { ...inbox, folder: "Archive" };
const gmail = { accountId: "demo-g", id: "1" };

it.each([
  { message: inbox, expected: "Thursday newsletter" },
  { message: archive, expected: "Last issue" },
  { message: gmail, expected: "Writer’s outline" },
  { message: { ...gmail, id: "2" }, expected: "设计评审" },
])("binds $expected to a specific offline message and a byte count", async ({ message, expected }) => {
  const source = provider("id" in message);
  const body = await source<{ attachments: Attachment[] }>({ kind: "cachedBody", ...message });
  const [file] = body.attachments;
  const text = previewSampleText(message, file);
  expect(text).toContain(expected);
  expect(file.size).toBe(new TextEncoder().encode(text).byteLength);
  expect(file).not.toHaveProperty("text");
  expect(previewSampleText(message, { ...file, id: 1 })).toBeUndefined();
  expect(previewSampleText(message, { ...file, selection: "other" })).toBeUndefined();
  expect(previewSampleText(message, { ...file, size: 4 })).toBeUndefined();
  expect(previewSampleText(message, { ...file, name: "other.txt" })).toBeUndefined();
  await expect(source({ kind: "downloadAttachment", ...message, part: file.id, selection: file.selection }))
    .rejects.toThrow("Offline demo");
});

it("does not share identical filenames or UIDs across messages, accounts, folders or revisions", async () => {
  const [original] = sampleAttachments(inbox);
  for (const other of [archive, gmail, { ...inbox, uid: 2 }, { ...inbox, uidValidity: 2 }, { ...inbox, accountId: "removed" }]) {
    expect(previewSampleText(other, original)).toBeUndefined();
  }
  expect(sampleAttachments({ ...gmail, id: "3" })).toEqual([]);
  expect(sampleAttachments({ ...inbox, uid: 3 })).toEqual([]);
  await expect(provider(false)({ kind: "cachedBody", ...gmail })).resolves.toBeNull();
  await expect(provider(true)({ kind: "cachedBody", ...inbox })).resolves.toBeNull();
  await expect(provider(false)({ kind: "cachedBody", ...inbox, uidValidity: 2 })).resolves.toBeNull();
});

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
});

async function launch(isolated: boolean, preview?: (message: MessageRef, item: Attachment) => string | undefined) {
  setLocale("en");
  const local = memoryMail();
  const calls: Record<string, unknown>[] = [];
  const adapter = (gmail: boolean): Invoke => {
    const next = provider(gmail, local);
    return request => {
      calls.push(request);
      return next(request);
    };
  };
  const nav = document.createElement("aside");
  const main = document.createElement("main");
  document.body.append(nav, main);
  const app = setupMailApp(withSamples(local), adapter(false), adapter(true), undefined, undefined, undefined,
    { isolated, previewSampleText: preview });
  dispose = () => {
    act(() => app.destroy());
    nav.remove();
    main.remove();
  };
  await act(async () => {
    app.renderNavigation(nav);
    app.renderContent(main);
  });
  await screen.findByText("Editorial calendar");
  return calls;
}

const click = async (name: string | RegExp) => {
  const button = await screen.findByRole("button", { name });
  await act(async () => fireEvent.click(button));
  return button;
};

it("previews different local parts, returns focus on Escape and drops the preview on navigation", async () => {
  const calls = await launch(true, previewSampleText);
  await click(/^Editorial calendar.*Has attachments/);
  const group = within(screen.getByRole("region", { name: "Attachments" }));
  expect(group.getByText("Offline samples are available for preview only.")).toBeTruthy();
  expect(group.queryByRole("button", { name: /Download|Queue/ })).toBeNull();
  const before = calls.length;
  await click("Preview attachment outline.txt");
  expect(group.getByText(/Thursday newsletter/)).toBeTruthy();
  const origin = await click("Preview attachment checklist.txt");
  expect(group.queryByText(/Thursday newsletter/)).toBeNull();
  expect(group.getByText(/Before Thursday/)).toBeTruthy();
  const close = group.getByRole("button", { name: "Close preview" });
  expect(document.activeElement).toBe(close);
  fireEvent.keyDown(close, { key: "Escape" });
  expect(document.activeElement).toBe(origin);
  await click("Preview attachment checklist.txt");
  expect(calls.slice(before)).toEqual([]);
  await click(/^Offline workspace/);
  expect(screen.queryByText(/Before Thursday/)).toBeNull();
  expect(screen.queryByRole("region", { name: "Attachments" })).toBeNull();
});

it("previews search hits on the owning account without a grant check or provider download", async () => {
  const calls = await launch(true, previewSampleText);
  await click("Search");
  fireEvent.change(await screen.findByLabelText("Search scope"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "Editorial" } });
  await click("Search");
  const before = calls.length;
  await click(/^Editorial calendar.*writer@.*Attachments/);
  await click("Preview attachment outline.txt");
  expect(screen.getByText(/Writer’s outline/)).toBeTruthy();
  await click(/^Editorial calendar.*editor@.*Attachments/);
  expect(screen.queryByText(/Writer’s outline/)).toBeNull();
  await click("Preview attachment outline.txt");
  expect(screen.getByText(/Thursday newsletter/)).toBeTruthy();
  expect(calls.slice(before).map(r => r.kind)).toEqual(["cachedBody", "cachedBody"]);
});

it.each([false, true])("requires both isolation and the sample resolver (isolated: %s)", async isolated => {
  const preview = vi.fn(previewSampleText);
  const calls = await launch(isolated, isolated ? undefined : preview);
  await click(/^Editorial calendar/);
  const origin = await screen.findByRole("button", { name: "Preview attachment outline.txt" });
  expect(origin.matches(":disabled")).toBe(true);
  fireEvent.click(origin);
  expect(preview).not.toHaveBeenCalled();
  expect(calls.some(r => r.kind === "downloadAttachment")).toBe(false);
  expect(screen.getByText("Connect this mail account to download attachments.")).toBeTruthy();
});

it("renders sample markup only as plain text", async () => {
  const text = "<strong>Example markup</strong>";
  const calls = await launch(true, () => text);
  await click(/^Editorial calendar/);
  const before = calls.length;
  await click("Preview attachment outline.txt");
  expect(screen.getByText(text).tagName).toBe("PRE");
  expect(calls.slice(before)).toEqual([]);
});

it("shows a missing sample without falling back to a provider request", async () => {
  const calls = await launch(true, () => undefined);
  await click(/^Editorial calendar/);
  const before = calls.length;
  await click("Preview attachment outline.txt");
  expect(screen.getByText("This sample attachment is unavailable.")).toBeTruthy();
  await click("Close preview");
  expect(calls.slice(before)).toEqual([]);
});
