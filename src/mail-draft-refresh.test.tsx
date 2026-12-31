import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Mail, type Invoke } from "./index";

let nav: HTMLElement;
beforeEach(() => {
  setLocale("en");
  vi.useFakeTimers();
  nav = document.body.appendChild(document.createElement("aside"));
});
afterEach(() => {
  cleanup();
  nav.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function pending() {
  let finish!: () => void;
  const promise = new Promise<void>(resolve => { finish = resolve; });
  return { finish, promise };
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const editor = () => screen.getByLabelText("Message body") as HTMLTextAreaElement;
const advance = async (ms = 1_000) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

async function click(name: string | RegExp) {
  const target = button(name);
  expect(target.matches(":disabled")).toBe(false);
  await act(async () => {
    target.focus();
    fireEvent.click(target);
  });
}

async function mailbox(provider = "alibaba", fail = false, delayAt = 1) {
  const gmail = provider === "gmail";
  const cache = pending(), refresh = pending(), save = pending();
  const saves = vi.fn(async (_request: Record<string, unknown>) => {
    await save.promise;
    return { id: "saved", revision: 1 };
  });
  const local = async (q: Record<string, unknown>) => {
    if (q.kind === "accounts") return [
      { id: "a", address: "one@example.test", provider },
      { id: "b", address: "two@example.test", provider: "alibaba" },
    ];
    if (q.kind === "save") return saves(q);
    return [];
  };
  const page = (subject: string) => {
    const message = { uid: 7, id: "seven", subject, unread: true };
    return gmail ? { items: [message] } : { messages: [message], uidValidity: 1 };
  };
  let attempts = 0;
  const sync = vi.fn(async () => {
    if (++attempts !== delayAt) return page("Current update");
    await refresh.promise;
    if (fail) throw Error("mail_storage");
    return page("Previous update");
  });
  const transport = vi.fn(async request => {
    switch (request.kind) {
      case "credentialStatus": return { configured: true, enabled: true };
      case "status": return { connected: true, read: true, modify: true };
      case "cachedLabels": case "cachedFolders": return [];
      case "cachedPage": await cache.promise; return page("Cached message");
      case "list": case "sync": return sync();
      case "delivery": return null;
      default: throw Error("Unexpected request");
    }
  });
  await act(async () => {
    render(<Mail navigationTarget={nav} invoke={local as Invoke}
      transport={transport as Invoke} gmailTransport={transport as Invoke} />);
  });
  if (!gmail) expect(button("New").matches(":disabled")).toBe(true);
  await act(async () => cache.finish());
  await advance();
  expect(sync).toHaveBeenCalledTimes(1);
  expect(screen.getByText(delayAt === 1 ? "Cached message" : "Current update")).toBeTruthy();
  return { refresh, save, sync, saves, transport };
}

for (const provider of ["alibaba", "gmail"]) {
  it.each([false, true])("keeps the " + provider + " save locked when an old automatic refresh ends (failure=%s)", async fail => {
    const { refresh, save, saves, sync, transport } = await mailbox(provider, fail);
    try {
      await click("New");
      const body = editor();
      expect(document.activeElement).toBe(body);
      fireEvent.change(body, { target: { value: "Draft in progress" } });
      body.setSelectionRange(2, 8, "backward");
      fireEvent.keyDown(body, { key: "s", ctrlKey: true });
      expect(saves).toHaveBeenCalledWith(expect.objectContaining({ account: "a", body: "Draft in progress", revision: 0 }));
      await act(async () => refresh.finish());
      await advance(300_000);
      expect(body.matches(":disabled")).toBe(true);
      expect(button("New").matches(":disabled")).toBe(true);
      expect(sync).toHaveBeenCalledTimes(1);
      await act(async () => save.finish());
      expect(screen.getByText("Draft saved locally.")).toBeTruthy();
      expect([body.value, body.selectionStart, body.selectionEnd, body.selectionDirection])
        .toEqual(["Draft in progress", 2, 8, "backward"]);
      expect(document.activeElement).toBe(body);
      expect(saves).toHaveBeenCalledTimes(1);
      expect(transport.mock.calls.some(([q]) => q.kind === "send")).toBe(false);
      await click("Inbox");
      expect(screen.getByText("Cached message")).toBeTruthy();
      expect(screen.queryByText("Previous update")).toBeNull();
      await advance();
      expect(sync).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Current update")).toBeTruthy();
    } finally {
      await act(async () => { refresh.finish(); save.finish(); });
    }
  });
}

it("keeps editing, local save and discard protection available while delivery waits for the inbox", async () => {
  const { refresh, save, saves, sync, transport } = await mailbox("alibaba", false, 2);
  try {
    await click("New");
    const body = editor();
    fireEvent.change(screen.getByLabelText("Recipient"), { target: { value: "reader@example.test" } });
    fireEvent.change(body, { target: { value: "Already typing" } });
    body.setSelectionRange(3, 6, "backward");
    await click("Inbox");
    await advance();
    expect(sync).toHaveBeenCalledTimes(2);
    const discard = vi.spyOn(window, "confirm").mockReturnValue(false);
    await click("New");
    expect(discard).toHaveBeenCalledOnce();
    await click("Local drafts folder");
    expect(document.activeElement).toBe(body);
    expect([body.value, body.selectionStart, body.selectionEnd, body.selectionDirection])
      .toEqual(["Already typing", 3, 6, "backward"]);
    await click("Save draft");
    await act(async () => save.finish());
    expect(saves).toHaveBeenCalledTimes(1);
    expect(body.matches(":disabled")).toBe(false);
    const review = button("Review before sending");
    expect(review.matches(":disabled")).toBe(true);
    body.focus();
    await act(async () => refresh.finish());
    expect(document.activeElement).toBe(body);
    expect(review.matches(":disabled")).toBe(false);
    expect(transport.mock.calls.some(([q]) => q.kind === "send")).toBe(false);
    expect(sync).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => { refresh.finish(); save.finish(); });
  }
});

it("still waits for manual IMAP operations", async () => {
  const { refresh, save, sync } = await mailbox("alibaba", false, 2);
  try {
    await click("Refresh from server");
    expect(sync).toHaveBeenCalledTimes(2);
    expect(button("New").matches(":disabled")).toBe(true);
    await act(async () => refresh.finish());
    expect(button("New").matches(":disabled")).toBe(false);
  } finally {
    await act(async () => { refresh.finish(); save.finish(); });
  }
});

it("keeps a previously opened send confirmation blocked while a scheduled IMAP refresh finishes", async () => {
  const { refresh, save, sync, transport } = await mailbox("alibaba", false, 3);
  try {
    await click("New");
    fireEvent.change(screen.getByLabelText("Recipient"), { target: { value: "reader@example.test" } });
    fireEvent.change(editor(), { target: { value: "For review" } });
    save.finish();
    await click("Save draft");
    await click("Review before sending");
    const confirm = button("Confirm and send email");
    expect(confirm.matches(":disabled")).toBe(false);
    await click("Inbox");
    await advance();
    expect(sync).toHaveBeenCalledTimes(2);
    await advance(300_000);
    expect(sync).toHaveBeenCalledTimes(3);
    await click("Local drafts folder");
    expect(editor().matches(":disabled")).toBe(false);
    expect(confirm.matches(":disabled")).toBe(true);
    await act(async () => refresh.finish());
    expect(confirm.matches(":disabled")).toBe(false);
    expect(transport.mock.calls.some(([q]) => q.kind === "send")).toBe(false);
  } finally {
    await act(async () => { refresh.finish(); save.finish(); });
  }
});

it("does not let a stale refresh from the first account interfere with the next draft", async () => {
  const { refresh, save, saves, sync } = await mailbox();
  try {
    await click("New");
    fireEvent.change(editor(), { target: { value: "First account" } });
    const other = /Open mailbox two@example\.test/;
    const discard = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await click(other);
    expect(editor().value).toBe("First account");
    await click(other);
    expect(discard).toHaveBeenCalledTimes(2);
    expect(button(other).getAttribute("aria-current")).toBe("true");
    await click("New");
    const body = editor();
    expect(body.value).toBe("");
    fireEvent.change(body, { target: { value: "Second account" } });
    await act(async () => refresh.finish());
    expect(document.activeElement).toBe(body);
    expect(body.value).toBe("Second account");
    save.finish();
    await click("Save draft");
    expect(saves).toHaveBeenCalledTimes(1);
    expect(saves).toHaveBeenCalledWith(expect.objectContaining({ account: "b", body: "Second account", revision: 0 }));
    expect(sync).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { refresh.finish(); save.finish(); });
  }
});
