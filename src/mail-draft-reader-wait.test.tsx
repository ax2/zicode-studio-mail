import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Mail, type Invoke } from "./index";

let nav: HTMLElement;
beforeEach(() => {
  setLocale("en");
  nav = document.body.appendChild(document.createElement("aside"));
});
afterEach(() => {
  cleanup();
  nav.remove();
});

function deferred() {
  let resolve!: (value: unknown) => void, reject!: (reason: Error) => void;
  const promise = new Promise<unknown>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
const byName = (name: string | RegExp) => screen.getByRole("button", { name });
async function click(name: string | RegExp) {
  const target = byName(name);
  expect(target.matches(":disabled")).toBe(false);
  // fireEvent.click alone leaves focus on the previous, now hidden editor.
  await act(async () => {
    target.focus();
    fireEvent.click(target);
  });
}
const shortcut = (editor: HTMLElement) => fireEvent.keyDown(editor, { key: "s", ctrlKey: true });
const message = { uid: 7, id: "seven", subject: "Calendar", unread: true };
const cached = { ...message, summary: message, text: "Stored body", plainText: "Stored body" };
const accounts = ["alibaba", "gmail"];

async function setup(provider: string) {
  const gmail = provider === "gmail";
  const lookup = deferred(), save = deferred(), download = deferred();
  const local = vi.fn(async request => {
    if (request.kind === "accounts") return [{ id: "a", address: "one@example.test", provider }];
    if (request.kind === "save") return save.promise;
    return [];
  });
  const transport = vi.fn(async request => {
    switch (request.kind) {
      case "credentialStatus": return { configured: true, enabled: true };
      case "status": return { connected: true, read: true, modify: true };
      case "cachedLabels": case "cachedFolders": return [];
      case "cachedPage": case "sync": case "list": return gmail ? { items: [message] } : { messages: [message], uidValidity: 1 };
      case "cachedBody": return lookup.promise;
      case "read": return download.promise;
      default: throw Error("Unexpected request");
    }
  });
  const mail = (active: boolean) => <Mail navigationTarget={nav} workspaceActive={active} isolated
    invoke={local as Invoke} transport={transport as Invoke} gmailTransport={transport as Invoke} />;
  const app = render(mail(true));
  await screen.findByRole("button", { name: /Calendar/ });
  await click("Local drafts folder");
  const editor = screen.getByLabelText("Message body") as HTMLTextAreaElement;
  fireEvent.change(editor, { target: { value: "First note" } });
  editor.setSelectionRange(1, 5, "backward");
  await click("Inbox");
  await click(/Calendar/);
  const actions = () => transport.mock.calls.map(([q]) => q.kind)
    .filter(kind => ["cachedBody", "read", "setRead", "modifyMessages"].includes(kind));
  expect(actions()).toEqual(["cachedBody"]);
  return { lookup, download, save, editor, actions, activate: (active: boolean) => app.rerender(mail(active)),
    saves: () => local.mock.calls.map(([q]) => q).filter(q => q.kind === "save") };
}

for (const provider of accounts) {
  it.each(["hit", "miss", "failure"])("resumes editing before a late " + provider + " cache %s, without unlocking a save", async result => {
    const { lookup, save, editor, actions, saves } = await setup(provider);
    await click("Local drafts folder");
    expect(editor.matches(":disabled")).toBe(false);
    expect(document.activeElement).toBe(editor);
    expect([editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection])
      .toEqual(["First note", 1, 5, "backward"]);
    fireEvent.change(editor, { target: { value: "Edited in drafts" } });
    await act(async () => { shortcut(editor); });
    expect(saves()).toEqual([expect.objectContaining({ account: "a", body: "Edited in drafts", revision: 0 })]);
    await act(async () => {
      if (result === "hit") lookup.resolve(cached);
      else if (result === "failure") lookup.reject(Error("mail_storage"));
      else if (provider === "gmail") lookup.resolve(null);
      else lookup.reject(Error("mail_cache_empty"));
    });
    expect(editor.matches(":disabled")).toBe(true);
    expect(screen.queryByText("Stored body")).toBeNull();
    expect(actions()).toEqual(["cachedBody"]);
    await act(async () => save.resolve({ id: "draft", revision: 1 }));
    expect(editor.value).toBe("Edited in drafts");
    expect(editor.matches(":disabled")).toBe(false);
    expect(saves()).toHaveLength(1);
    await click("Inbox");
    expect(byName(/Calendar/)).toHaveProperty("ariaPressed", "false");
    expect(actions()).toEqual(["cachedBody"]);
  });

  it("keeps an already submitted " + provider + " download separate from the cancellable lookup", async () => {
    const { lookup, download, actions } = await setup(provider);
    await act(async () => {
      if (provider === "gmail") lookup.resolve(null);
      else lookup.reject(Error("mail_cache_empty"));
    });
    await waitFor(() => expect(actions()).toEqual(["cachedBody", "read"]));
    await click("Local drafts folder");
    expect(screen.queryByText("Cancel opening")).toBeNull();
    await act(async () => download.resolve(cached));
    await click("Inbox");
    expect(screen.getByText("Stored body")).toBeTruthy();
    expect(actions()).toEqual(["cachedBody", "read"]);
  });
}

it.each(["focus", "pointer", "blur", "deactivate"])("retires pending IMAP editor focus after %s", async interaction => {
  const { lookup, download, actions, editor, activate } = await setup("alibaba");
  await act(async () => lookup.reject(Error("mail_cache_empty")));
  await waitFor(() => expect(actions()).toEqual(["cachedBody", "read"]));
  await click("Local drafts folder");
  expect(editor.matches(":disabled")).toBe(true);
  expect(document.activeElement).toBe(byName("Local drafts folder"));
  const other = document.body.appendChild(document.createElement("button"));
  try {
    if (interaction === "focus") other.focus();
    if (interaction === "pointer") fireEvent.pointerDown(other);
    if (interaction === "blur") fireEvent.blur(window);
    if (interaction === "deactivate") {
      activate(false);
      activate(true);
    }
    await act(async () => download.resolve(cached));
    expect(editor.matches(":disabled")).toBe(false);
    expect(document.activeElement).not.toBe(editor);
    if (interaction === "focus") expect(document.activeElement).toBe(other);
  } finally {
    other.remove();
  }
});
