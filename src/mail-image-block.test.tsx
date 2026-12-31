import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const gif = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const url = "https://images.invalid/report";
const summary = { id: "4", uid: 4, from: "Sender", sender: "Sender", subject: "Delivery report", date: "Today" };
const owner = { id: "first", address: "first@example.test", provider: "gmail", remoteImages: true };
const other = { id: "second", address: "second@example.test", provider: "alibaba", remoteImages: true };
const blocked = { ...owner, remoteImages: false };
const toggle = "Automatically show external images";
const retry = "Retry saving block";
const warning = "External images are blocked in this window. Could not confirm that the setting was saved.";
const button = (name: string) => screen.getByRole("button", { name });
const click = async (name: string) => { await act(async () => { fireEvent.click(button(name)); }); };
const reconnect = async () => { await act(async () => {
  window.dispatchEvent(new Event("online"));
  document.dispatchEvent(new Event("visibilitychange"));
}); };

async function setup(provider: string, preference: boolean | undefined, result: unknown, readback: unknown,
  image: unknown = []) {
  setLocale("en");
  const nav = document.body.appendChild(document.createElement("aside"));
  const accounts = [{ ...owner, provider, remoteImages: preference }, other];
  const requests: Record<string, unknown>[] = [];
  const replies = [result];
  let opened = false;
  const invoke = (async (r: Record<string, unknown>) => {
    if (r.kind === "add") return { id: "third" };
    if (r.kind === "readFolderRefresh") return { minutes: 0 };
    if (!opened && r.kind === "accounts") {
      opened = true;
      return accounts;
    }
    if (["setRemoteImages", "fetchRemoteImages", "fetchRemoteImagesOnce", "accounts"].includes(String(r.kind))) {
      requests.push(r);
      const response = r.kind === "accounts" ? readback : r.kind === "setRemoteImages"
        ? replies.length ? replies.shift() : { remoteImages: r.enabled } : image;
      if (response instanceof Error) throw response;
      return response;
    }
    return [];
  }) as Invoke;
  const transport = (async (r: Record<string, unknown>) => {
    if (r.kind === "status") return { connected: true, read: true };
    if (r.kind === "credentialStatus") return { enabled: true, configured: true };
    if (["cachedPage", "sync", "list"].includes(String(r.kind))) return provider === "gmail"
      ? { items: [summary], nextCursor: null } : { uidValidity: 7, messages: [summary], next: null };
    if (r.kind === "cachedBody") return { ...summary, summary, inlineImages: [{ cid: "logo", src: gif }],
      html: '<p>Offline report</p><img src="cid:logo" alt="Inline logo"><img src="' + url + '" alt="Chart">' };
    return [];
  }) as Invoke;
  const props = { invoke, navigationTarget: nav, gmailTransport: transport, transport };
  const view = render(<Mail {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: /Delivery report/ }));
  await screen.findByText("Offline report");
  const calls = () => requests.map(r => r.kind);
  const settings = async () => {
    await click("Settings");
    await click("Manage mail accounts");
    const entries = screen.getAllByText("Account preferences");
    for (const summary of entries) if (summary.parentElement instanceof HTMLDetailsElement) summary.parentElement.open = true;
    return screen.getAllByRole<HTMLInputElement>("checkbox", { name: toggle });
  };
  return { view, props, requests, calls, settings, dispose: () => { view.unmount(); nav.remove(); } };
}

it.each(["gmail", "alibaba"])("keeps a failed %s block across the reader, retry, and reconnect", async provider => {
  const local = await setup(provider, true, new Error("mail_storage"), [{ ...owner, provider }, other]);
  try {
    await waitFor(() => expect(local.calls()).toEqual(["fetchRemoteImages"]));
    const [target, independent] = await local.settings();
    await act(async () => { fireEvent.click(target); });
    expect(target.checked).toBe(false);
    expect(independent.checked).toBe(true);
    expect(screen.getByText(warning)).toBeTruthy();
    await click("Back to mail");
    await reconnect();
    expect(screen.getByRole("img", { name: "Inline logo" }).getAttribute("src")).toBe(gif);
    expect(screen.queryByRole("img", { name: "Chart" })).toBeNull();
    expect(local.calls()).toEqual(["fetchRemoteImages", "setRemoteImages", "accounts"]);
    await click(retry);
    await reconnect();
    expect(local.calls()).toEqual(["fetchRemoteImages", "setRemoteImages", "accounts", "setRemoteImages"]);
    expect(local.requests.at(-1)).toEqual({ kind: "setRemoteImages", account: owner.id, enabled: false });
    expect(screen.queryByText(warning)).toBeNull();
    expect(screen.queryByRole("button", { name: "Only this message" })).toBeNull();
    const [again] = await local.settings();
    await act(async () => { fireEvent.click(again); });
    expect(again.checked).toBe(true);
    await click("Back to mail");
    await waitFor(() => expect(local.calls().at(-1)).toBe("fetchRemoteImages"));
  } finally { local.dispose(); }
});

it("never grants first-use access just to block an undecided account in settings", async () => {
  const local = await setup("gmail", undefined, null, [other, blocked]);
  try {
    expect(button("Only this message")).toBeTruthy();
    const [target] = await local.settings();
    expect(target.checked).toBe(false);
    await click("Block for this account");
    expect(local.requests).toEqual([{ kind: "setRemoteImages", account: owner.id, enabled: false }, { kind: "accounts" }]);
    expect(screen.queryByText(warning)).toBeNull();
    await click("Back to mail");
    await reconnect();
    expect(screen.queryByRole("group", { name: "External mail images" })).toBeNull();
    expect(local.calls()).toEqual(["setRemoteImages", "accounts"]);
  } finally { local.dispose(); }
});

it.each([
  ["duplicate account", [blocked, blocked]], ["absent account", [other]], ["different address", [{ ...blocked, address: other.address }]],
  ["different provider", [{ ...blocked, provider: "alibaba" }]], ["missing policy", [{ ...blocked, remoteImages: undefined }]],
  ["malformed", { accounts: [blocked] }], ["unavailable", new Error("mail_storage")],
] as const)("keeps a first-use block local on %s readback", async (_label, rows) => {
  const local = await setup("gmail", undefined, { account: "second", remoteImages: false }, rows);
  try {
    await click("Block for this account");
    expect(screen.getByText(warning)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show for this account" })).toBeNull();
    await reconnect();
    expect(local.calls()).toEqual(["setRemoteImages", "accounts"]);
    const [box] = await local.settings();
    expect(box.checked).toBe(false);
    await click(retry);
    expect(screen.queryByText(warning)).toBeNull();
    await click("Back to mail");
    await reconnect();
    expect(local.calls()).toEqual(["setRemoteImages", "accounts", "setRemoteImages"]);
  } finally { local.dispose(); }
});

it("stops showing late image bytes while a block is being saved", async () => {
  let finish!: (result: unknown) => void;
  let respond!: (result: unknown) => void;
  const local = await setup("gmail", true, new Promise(resolve => { finish = resolve; }), [blocked],
    new Promise(resolve => { respond = resolve; }));
  try {
    const [box] = await local.settings();
    await act(async () => { fireEvent.click(box); });
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(true);
    await act(async () => { respond([{ url, src: gif }]); });
    await act(async () => { finish({ remoteImages: false }); });
    await click("Back to mail");
    await reconnect();
    expect(screen.queryByRole("img", { name: "Chart" })).toBeNull();
    expect(screen.getByRole("img", { name: "Inline logo" })).toBeTruthy();
    expect(local.calls()).toEqual(["fetchRemoteImages", "setRemoteImages"]);
  } finally { local.dispose(); }
});

it("does not accept another account's grant response", async () => {
  const local = await setup("gmail", false, { account: "second", remoteImages: true }, [owner]);
  try {
    const [box] = await local.settings();
    await act(async () => { fireEvent.click(box); });
    expect(box.checked).toBe(false);
    await click("Back to mail");
    await reconnect();
    expect(local.calls()).toEqual(["setRemoteImages"]);
  } finally { local.dispose(); }
});

it("preserves a local block during account refresh without muting the added account", async () => {
  const snapshot = [owner, other];
  const local = await setup("gmail", true, null, snapshot);
  try {
    const [box] = await local.settings();
    box.focus();
    await act(async () => { fireEvent.click(box); });
    expect(document.activeElement).toBe(button(retry));
    snapshot.push({ ...other, id: "third", address: "third@example.test" });
    const input = screen.getByRole("textbox", { name: "Email address" });
    fireEvent.change(input, { target: { value: "third@example.test" } });
    await click("Add local account");
    await screen.findByText("third@example.test", { selector: ".mail-account-address" });
    fireEvent.click(screen.getAllByText("Account preferences")[2]);
    const choices = screen.getAllByRole<HTMLInputElement>("checkbox", { name: toggle });
    expect(choices.map(control => control.checked)).toEqual([false, true, true]);
    expect(screen.getByText(warning)).toBeTruthy();
    await click("Back to mail");
    await reconnect();
    expect(local.calls()).toEqual(["fetchRemoteImages", "setRemoteImages", "accounts", "accounts"]);
  } finally { local.dispose(); }
});

it("ignores a late preference check after a new profile opens with the same account ID", async () => {
  let finish!: (result: unknown) => void;
  const local = await setup("gmail", undefined, null, new Promise(resolve => { finish = resolve; }));
  try {
    await click("Block for this account");
    expect(local.calls()).toEqual(["setRemoteImages", "accounts"]);
    const next = vi.fn(async (q: Record<string, unknown>) => q.kind === "accounts" ? [owner] : []);
    local.view.rerender(<Mail {...local.props} invoke={next as Invoke} />);
    fireEvent.click(await screen.findByRole("button", { name: /Delivery report/ }));
    await waitFor(() => expect(next).toHaveBeenCalledWith({ kind: "fetchRemoteImages", account: owner.id, urls: [url] }));
    await act(async () => { finish([blocked]); });
    const [box] = await local.settings();
    expect(box.checked).toBe(true);
    expect(screen.queryByText(warning)).toBeNull();
    expect(next.mock.calls.some(([r]) => r.kind === "setRemoteImages")).toBe(false);
  } finally { local.dispose(); }
});

it("drops already displayed remote bytes when the block and the readback both fail", async () => {
  const local = await setup("gmail", true, new Error("mail_storage"), null, [{ url, src: gif }]);
  try {
    await screen.findByRole("img", { name: "Chart" });
    const [box] = await local.settings();
    await act(async () => { fireEvent.click(box); });
    await click("Back to mail");
    await reconnect();
    expect(screen.queryByRole("img", { name: "Chart" })).toBeNull();
    expect(screen.getByRole("img", { name: "Inline logo" })).toBeTruthy();
    expect(local.calls()).toEqual(["fetchRemoteImages", "setRemoteImages", "accounts"]);
  } finally { local.dispose(); }
});

it("does not steal focus during delayed readback", async () => {
  let finish!: (result: unknown) => void;
  const local = await setup("gmail", true, null, new Promise(resolve => { finish = resolve; }));
  try {
    const [box] = await local.settings();
    box.focus();
    await act(async () => { fireEvent.click(box); });
    const summary = screen.getAllByText("Account preferences")[1];
    summary.focus();
    await act(async () => { finish([owner, other]); });
    expect(document.activeElement).toBe(summary);
    expect(button(retry)).toBeTruthy();
  } finally { local.dispose(); }
});

it.each([
  { saved: true, resumed: false },
  { saved: false, resumed: false },
  { saved: false, resumed: true },
])("discards the previous focus target after deactivation (saved: $saved, resumed: $resumed)", async ({ saved, resumed }) => {
  let finish!: (result: unknown) => void;
  const local = await setup("gmail", true, null, new Promise(resolve => { finish = resolve; }));
  try {
    const [box] = await local.settings();
    box.focus();
    await act(async () => { fireEvent.click(box); });
    expect(local.calls()).toEqual(["fetchRemoteImages", "setRemoteImages", "accounts"]);
    local.view.rerender(<Mail {...local.props} workspaceActive={false} />);
    if (resumed) local.view.rerender(<Mail {...local.props} workspaceActive />);
    const outside = local.props.navigationTarget;
    outside.tabIndex = -1;
    outside.focus();
    outside.blur();
    expect(document.activeElement === document.body).toBe(true);
    await act(async () => { finish([saved ? blocked : owner, other]); });
    expect(document.activeElement === document.body).toBe(true);
    if (!resumed) local.view.rerender(<Mail {...local.props} workspaceActive />);
    await reconnect();
    expect(box.checked).toBe(false);
    expect(local.calls()).toEqual(["fetchRemoteImages", "setRemoteImages", "accounts"]);
    if (saved) {
      expect(screen.queryByText(warning)).toBeNull();
    } else {
      button(retry).focus();
      await click(retry);
      expect(document.activeElement).toBe(box);
      expect(screen.queryByText(warning)).toBeNull();
    }
  } finally { local.dispose(); }
});
