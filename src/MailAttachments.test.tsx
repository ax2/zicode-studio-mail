import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Invoke } from "./index";
import { setLocale } from "@zicode/studio-sdk";
import { MailAttachments } from "./MailAttachments";

afterEach(cleanup);
it("clears an old result when the message changes and does not restore it on return", async () => {
  setLocale("en");
  const items = [{id: 0, name: "receipt.bin", size: 8}];
  const invoke = vi.fn().mockResolvedValue({saved: true}) as Invoke;
  const first = {accountId: "first", id: "42"};
  const second = {accountId: "second", id: "42"};
  const view = render(<MailAttachments items={items} invoke={invoke} message={first}/>);
  fireEvent.click(screen.getByRole("button", {name: "Download attachment receipt.bin"}));
  await screen.findByText("Attachment saved.");
  view.rerender(<MailAttachments items={items} invoke={invoke} message={second}/>);
  expect(screen.queryByText("Attachment saved.")).toBeNull();
  view.rerender(<MailAttachments items={items} invoke={invoke} message={first}/>);
  expect(screen.queryByText("Attachment saved.")).toBeNull();
});
it.each(["saved", "changed", "reauthorize"])("ignores a late %s response after the attachment list is refreshed", async outcome => {
  setLocale("en");
  let finish!: (value: { saved: boolean }) => void;
  let fail!: (reason: Error) => void;
  const pending = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  const invoke = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce({ saved: true });
  const onStale = vi.fn();
  const onReauthorize = vi.fn();
  const message = { accountId: "gmail", id: "42" };
  const view = render(<MailAttachments items={[{id: 0, name: "old.bin", size: 1}]}
    invoke={invoke as Invoke} message={message} onStale={onStale} onReauthorize={onReauthorize}/>);
  fireEvent.click(screen.getByRole("button", {name: "Download attachment old.bin"}));
  view.rerender(<MailAttachments items={[{id: 0, name: "new.bin", size: 2}]}
    invoke={invoke as Invoke} message={message} onStale={onStale} onReauthorize={onReauthorize}/>);
  const next = screen.getByRole("button", {name: "Download attachment new.bin"});
  expect(next.getAttribute("aria-disabled")).toBe("true");
  await act(async () => {
    if (outcome === "saved") finish({saved: true});
    else fail(Error(outcome === "changed" ? "mail_attachment_changed" : "gmail_reauthorize"));
  });
  await waitFor(() => expect(next.hasAttribute("aria-disabled")).toBe(false));
  expect(screen.queryByRole("status")).toBeNull();
  expect(onStale).not.toHaveBeenCalled();
  expect(onReauthorize).not.toHaveBeenCalled();
  fireEvent.click(next);
  await screen.findByText("Attachment saved.");
  expect(invoke).toHaveBeenCalledTimes(2);
});
it("does not report an old authorization failure after leaving the message", async () => {
  let fail!: (reason: Error) => void;
  const pending = new Promise((_resolve, reject) => { fail = reject; });
  const onReauthorize = vi.fn();
  const view = render(<MailAttachments items={[{id: 0, name: "old.bin", size: 1}]}
    invoke={vi.fn().mockReturnValue(pending) as Invoke} message={{accountId: "gmail", id: "42"}}
    onReauthorize={onReauthorize}/>);
  fireEvent.click(screen.getByRole("button", {name: "Download attachment old.bin"}));
  view.unmount();
  await act(async () => fail(Error("gmail_reauthorize")));
  expect(onReauthorize).not.toHaveBeenCalled();
});
it("requests only the selected attachment and preserves its source account, message and epoch", async () => {
  setLocale("en");
  const items=[{id:0,name:"first.bin",size:32},{id:1,name:"second.bin",size:17}];
  const invoke=vi.fn().mockResolvedValueOnce({saved:false}).mockResolvedValueOnce({saved:true});
  const view=render(<MailAttachments items={items} invoke={invoke as Invoke} message={{accountId:"ali",uidValidity:7,uid:42}}/>);
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Download attachment second.bin"}));
  await screen.findByText("Download canceled.");
  expect(invoke).toHaveBeenLastCalledWith({kind:"downloadAttachment",accountId:"ali",uidValidity:7,uid:42,part:1});
  view.rerender(<MailAttachments key="gmail" items={items} invoke={invoke as Invoke} message={{accountId:"gmail",id:"42"}}/>);
  fireEvent.click(screen.getByRole("button",{name:"Download attachment first.bin"}));
  await screen.findByText("Attachment saved.");
  expect(invoke).toHaveBeenLastCalledWith({kind:"downloadAttachment",accountId:"gmail",id:"42",part:0});
});

it.each([false, true])("reports a pending attachment and allows the same button to retry (failed: %s)", async fails => {
  setLocale("en");
  const items = [{ id: 0, name: "first.bin", size: 32 }, { id: 1, name: "second.bin", size: 17 }];
  let finish!: (value: { saved: boolean }) => void;
  let fail!: (reason: Error) => void;
  const pending = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  const invoke = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce({ saved: true });
  render(<MailAttachments items={items} invoke={invoke as Invoke} message={{ accountId: "gmail", id: "42" }} />);
  const first = screen.getByRole("button", { name: "Download attachment first.bin" });
  const chosen = screen.getByRole("button", { name: "Download attachment second.bin" });
  chosen.focus();
  fireEvent.click(chosen);
  expect(screen.getByRole("status").textContent).toBe("Saving attachment…");
  expect(chosen.getAttribute("aria-disabled")).toBe("true");
  expect(chosen.matches(":disabled")).toBe(false);
  expect(document.activeElement).toBe(chosen);
  fireEvent.click(chosen);
  fireEvent.click(first);
  expect(invoke).toHaveBeenCalledTimes(1);
  if (fails) fail(Error("mail_attachment_exists"));
  else finish({ saved: false });
  const outcome = fails ? "A file with that name already exists. Choose another name." : "Download canceled.";
  await screen.findByText(outcome);
  expect(chosen.hasAttribute("aria-disabled")).toBe(false);
  expect(document.activeElement).toBe(chosen);
  fireEvent.click(chosen);
  await screen.findByText("Attachment saved.");
  const request = { kind: "downloadAttachment", accountId: "gmail", id: "42", part: 1 };
  expect(invoke.mock.calls).toEqual([[request], [request]]);
});

it.each([null, {}, { saved: "false" }, { saved: 1 }])("keeps an unconfirmed single download distinct from cancellation (%j)", async receipt => {
  setLocale("en");
  const invoke = vi.fn().mockResolvedValueOnce(receipt).mockResolvedValueOnce({ saved: true });
  render(<MailAttachments message={{ accountId: "demo", id: "mail" }} invoke={invoke as Invoke}
    items={[{ id: 2, name: "report.txt", size: 14, selection: "part" }]}/>);
  const download = screen.getByRole("button", { name: "Download attachment report.txt" });
  fireEvent.click(download);
  await screen.findByText("Could not confirm the attachment was saved. Check the destination before retrying.");
  expect(invoke).toHaveBeenCalledOnce();
  expect(download.getAttribute("aria-disabled")).toBeNull();
  fireEvent.click(download);
  await screen.findByText("Attachment saved.");
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke.mock.calls[0]).toEqual(invoke.mock.calls[1]);
});

it("preserves cached attachment details and resumes downloads after reconnection", async () => {
  setLocale("en");
  const items = [{ id: 0, name: "evidence.bin", size: 27 }];
  const invoke = vi.fn().mockResolvedValue({ saved: false });
  const props = { items, invoke: invoke as Invoke, message: { accountId: "gmail", id: "42" } };
  const view = render(<MailAttachments {...props} canDownload={false} />);
  const button = screen.getByRole("button", { name: "Download attachment evidence.bin" });
  expect(button.closest("li")?.textContent).toContain("evidence.bin 27 B");
  const hint = screen.getByText("Connect this mail account to download attachments.");
  expect(button.getAttribute("aria-describedby")).toBe(hint.id);
  expect(button.getAttribute("aria-disabled")).toBe("true");
  button.focus();
  fireEvent.click(button);
  expect(document.activeElement).toBe(button);
  expect(invoke).not.toHaveBeenCalled();

  view.rerender(<MailAttachments {...props} canDownload />);
  expect(button.hasAttribute("aria-disabled")).toBe(false);
  expect(button.hasAttribute("aria-describedby")).toBe(false);
  fireEvent.click(button);
  await screen.findByText("Download canceled.");
  expect(invoke).toHaveBeenCalledExactlyOnceWith({
    kind: "downloadAttachment", accountId: "gmail", id: "42", part: 0,
  });
});

it.each([
  {accountId: "gmail", id: "same"},
  {accountId: "ali", folder: "Invoices", uidValidity: 8, uid: 42},
])("previews the explicitly chosen same-name part and renders markup only as text", async message => {
  setLocale("en");
  const items = [
    {id: 0, name: "invoice.txt", size: 100, selection: "original"},
    {id: 1, name: "invoice.txt", size: 100, selection: "other"},
    {id: 2, name: "invoice.pdf", size: 100, selection: "pdf"},
    {id: 3, name: "invoice.html", size: 100, selection: "html"},
    {id: 4, name: "large.png", size: 2_000_000, selection: "large"},
  ];
  const markup = '<a href="https://example.invalid">example</a>';
  const invoke = vi.fn().mockResolvedValue({kind: "text", text: markup});
  const view = render(<MailAttachments items={items} invoke={invoke as Invoke} message={message} />);
  expect(invoke).not.toHaveBeenCalled();
  expect(view.queryByRole("button", {name: "Preview attachment invoice.pdf"})).toBeNull();
  expect(view.getByRole("button", {name: "Download attachment invoice.pdf"})).toBeTruthy();
  expect(view.queryByRole("button", {name: "Preview attachment invoice.html"})).toBeNull();
  expect(view.queryByRole("button", {name: "Preview attachment large.png"})).toBeNull();
  fireEvent.click(view.getByRole("button", {name: "Preview attachment invoice.txt · 2 of 2"}));
  await view.findByText(markup);
  expect(view.getByLabelText("Attachment preview").querySelector("strong")?.textContent).toBe("invoice.txt · 2 of 2");
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ kind: "downloadAttachment", ...message, part: 1, selection: "other", preview: true, requestId: expect.any(String) });
  expect(view.queryByRole("link")).toBeNull();
});

it("does not steal focus from a new preview of a same-named attachment", async () => {
  setLocale("en");
  const items = [1, 2].map(id => ({ id, name: "note.txt", size: 12, selection: String(id) }));
  const invoke = vi.fn().mockResolvedValue({ kind: "text", text: "Sample" });
  const view = render(<MailAttachments items={items} invoke={invoke as Invoke} message={{accountId: "a", id: "mail"}} />);
  const first = view.getByRole("button", { name: "Preview attachment note.txt · 1 of 2" });
  const second = view.getByRole("button", { name: "Preview attachment note.txt · 2 of 2" });
  fireEvent.click(first);
  await view.findByText("Sample");
  fireEvent.click(view.getByRole("button", { name: "Close preview" }));
  fireEvent.click(second);
  await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  const close = view.getByRole("button", { name: "Close preview" });
  expect(document.activeElement).toBe(close);
  fireEvent.keyDown(close, { key: "Escape" });
  expect(view.queryByLabelText("Attachment preview")).toBeNull();
  expect(document.activeElement).toBe(second);
});

it.each(["escape", "close", "account", "permission", "stale", "unmount"] as const)("discards a pending preview after %s", async change => {
  setLocale("en");
  const item = [{id: 0, name: "proof.jpg", size: 10, selection: "part"}];
  const message = {accountId: "a", id: "same"};
  let finish!: (value: unknown) => void;
  const invoke = vi.fn((action: Record<string, unknown>) => action.kind === "cancelAttachmentPreview"
    ? Promise.resolve() : new Promise(resolve => { finish = resolve; }));
  const view = render(<MailAttachments items={item} invoke={invoke as Invoke} message={message} />);
  fireEvent.click(view.getByRole("button", {name: "Preview attachment proof.jpg"}));
  await view.findByText("Loading attachment preview…");
  if (change === "escape") fireEvent.keyDown(view.getByRole("button", {name: "Close preview"}), {key: "Escape"});
  else if (change === "close") fireEvent.click(view.getByRole("button", {name: "Close preview"}));
  else if (change === "unmount") view.unmount();
  else view.rerender(<MailAttachments items={item} invoke={invoke as Invoke}
    message={change === "account" ? {...message, accountId: "b"} : message}
    canDownload={change !== "permission"} stale={change === "stale"} />);
  expect(invoke).toHaveBeenLastCalledWith({kind: "cancelAttachmentPreview", accountId: "a", requestId: invoke.mock.calls[0][0].requestId});
  await act(async () => finish({kind: "image", png: "iVBORw0KGgo="}));
  expect(view.queryByRole("img")).toBeNull();
  expect(view.queryByLabelText("Attachment preview")).toBeNull();
});

it.each([
  { accountId: "same", id: "mail" },
  { accountId: "same", folder: "Archive", uidValidity: 7, uid: 9 },
])("retires pending and loaded previews when only the connection changes for %o", async message => {
  setLocale("en");
  const items = [{ id: 1, name: "note.txt", size: 14, selection: "same-selection" }];
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  const original = vi.fn().mockReturnValueOnce(pending).mockResolvedValue({});
  const current = vi.fn().mockResolvedValue({ kind: "text", text: "Current preview" });
  const last = vi.fn().mockResolvedValue({ kind: "text", text: "Last preview" });
  const view = (invoke: Invoke) => <MailAttachments message={message} items={items} invoke={invoke}/>;
  const reader = render(view(original as Invoke));
  const open = () => fireEvent.click(screen.getByRole("button", { name: "Preview attachment note.txt" }));
  open();
  const { requestId } = original.mock.calls[0][0];
  reader.rerender(view(current as Invoke));
  expect(original).toHaveBeenLastCalledWith({ kind: "cancelAttachmentPreview", accountId: "same", requestId });
  expect(current).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("Attachment preview")).toBeNull();
  open();
  await screen.findByText("Current preview");
  await act(async () => finish({ kind: "text", text: "Private old preview" }));
  expect(screen.queryByText("Private old preview")).toBeNull();
  expect(screen.getByText("Current preview")).toBeTruthy();
  reader.rerender(view(last as Invoke));
  expect(screen.queryByText("Current preview")).toBeNull();
  open();
  await screen.findByText("Last preview");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close preview" }));
  expect(last).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    kind: "downloadAttachment", ...message, part: 1, selection: items[0].selection, preview: true,
  }));
});

it.each(["saved", "gmail_reauthorize", "mail_attachment_changed"])(
  "ignores a late attachment result on a replaced connection (%s)", async outcome => {
    setLocale("en");
    const items = [{ id: 1, name: "letter.txt", size: 4, selection: "part" }];
    let finish!: () => void;
    const original = vi.fn(() => new Promise((resolve, reject) => {
      finish = () => outcome === "saved" ? resolve({ saved: true }) : reject(Error(outcome));
    }));
    const current = vi.fn().mockResolvedValue({ saved: false });
    const onReauthorize = vi.fn(), onStale = vi.fn();
    const view = (invoke: Invoke) => <MailAttachments items={items} invoke={invoke} message={{accountId: "a", id: "same"}}
      onReauthorize={onReauthorize} onStale={onStale}/>;
    const reader = render(view(original as Invoke));
    const download = () => fireEvent.click(screen.getByRole("button", { name: "Download attachment letter.txt" }));
    download();
    reader.rerender(view(current as Invoke));
    await act(async () => { finish(); });
    expect(onReauthorize).not.toHaveBeenCalled();
    expect(onStale).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
    expect(current).not.toHaveBeenCalled();
    download();
    await screen.findByText("Download canceled.");
    expect(current).toHaveBeenCalledOnce();
  },
);

it("reports a failed image decode, allows saving and resets on reopening", async () => {
  setLocale("en");
  const items = [{ id: 0, name: "chart.png", size: 8, selection: "image" }];
  const message = { accountId: "ali", folder: "Archive", uidValidity: 8, uid: 42 };
  const invoke = vi.fn().mockResolvedValueOnce({ kind: "image", png: "iVBORw0KGgo=" })
    .mockResolvedValueOnce({ saved: true }).mockResolvedValueOnce({ kind: "image", png: "iVBORw0KGgoA" });
  const view = render(<MailAttachments items={items} invoke={invoke} message={message} />);
  const open = view.getByRole("button", { name: "Preview attachment chart.png" });
  fireEvent.click(open);
  fireEvent.error(await view.findByRole("img"));
  expect(view.getByRole("alert").textContent).toContain("You can still save it");
  expect(view.queryByRole("img")).toBeNull();
  expect(invoke).toHaveBeenCalledOnce();
  fireEvent.click(view.getByRole("button", { name: "Download attachment chart.png" }));
  await view.findByText("Attachment saved.");
  expect(invoke).toHaveBeenLastCalledWith({ kind: "downloadAttachment", ...message, part: 0, selection: "image" });
  fireEvent.click(view.getByRole("button", { name: "Close preview" }));
  fireEvent.click(open);
  await view.findByRole("img");
  expect(view.queryByRole("alert")).toBeNull();
});

it("shows only rasterized PDF pages on Windows and keeps a full download fallback", async () => {
  setLocale("en");
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  try {
    const items = [{id: 2, name: "invoice.PDF", size: 100, selection: "pdf"}];
    const pages = ["iVBORw0KGgoA", "iVBORw0KGgoB"];
    const invoke = vi.fn().mockResolvedValueOnce({kind: "pdf", pages, pageCount: 9})
      .mockResolvedValueOnce({kind: "pdf", pages: ["https://example.invalid"], pageCount: 1});
    const view = render(<MailAttachments items={items} invoke={invoke as Invoke} message={{accountId: "a", id: "mail"}} />);
    const open = view.getByRole("button", {name: "Preview attachment invoice.PDF"});
    fireEvent.click(open);
    await view.findByText("1 / 9");
    const next = view.getByRole("button", {name: "Next page"});
    const previous = view.getByRole("button", {name: "Previous page"});
    next.focus();
    fireEvent.click(next);
    expect(document.activeElement).toBe(previous);
    expect(view.getByRole("img").getAttribute("src")).toBe("data:image/png;base64," + pages[1]);
    expect(view.getByText(/Partial preview/)).toBeTruthy();
    expect(view.container.querySelector("iframe,object,embed,a")).toBeNull();
    fireEvent.error(view.getByRole("img"));
    expect(view.getByRole("alert").textContent).toContain("You can still save it");
    expect(view.queryByRole("img")).toBeNull();
    fireEvent.click(previous);
    expect(view.queryByRole("alert")).toBeNull();
    expect(view.getByRole("img").getAttribute("src")).toBe("data:image/png;base64," + pages[0]);
    expect(document.activeElement).toBe(next);
    expect(invoke).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(next, {key: "Escape"});
    expect(document.activeElement).toBe(open);
    fireEvent.click(open);
    await view.findByRole("alert");
    expect(view.queryByRole("img")).toBeNull();
    expect(view.getByRole("button", {name: "Download attachment invoice.PDF"})).toBeTruthy();
  } finally {
    platform.mockRestore();
  }
});

it("ignores an old Alibaba password rejection after switching formats, but handles a current rejection", async () => {
  setLocale("en");
  let deny!: (error: Error) => void;
  const pending = new Promise((_resolve, reject) => { deny = reject; });
  const items = [{id: 0, name: "chart.png", size: 24, selection: "image"}, {id: 1, name: "report.txt", size: 12, selection: "text"}];
  const invoke = vi.fn(async request => {
    if (request.kind === "cancelAttachmentPreview") return {};
    if (request.part === 0) return pending;
    return {kind: "text", text: "Current report"};
  });
  const onReauthorize = vi.fn();
  const view = render(<MailAttachments items={items} invoke={invoke as Invoke} message={{accountId: "ali", folder: "INBOX", uidValidity: 8, uid: 42}} onReauthorize={onReauthorize}/>);
  const image = view.getByRole("button", {name: "Preview attachment chart.png"});
  fireEvent.click(image);
  fireEvent.click(view.getByRole("button", {name: "Preview attachment report.txt"}));
  await view.findByText("Current report");
  await act(async () => deny(Error("mail_client_password_or_admin_policy")));
  expect(onReauthorize).not.toHaveBeenCalled();
  expect(view.getByText("Current report")).toBeTruthy();
  fireEvent.click(image);
  await view.findByRole("alert");
  expect(onReauthorize).toHaveBeenCalledOnce();
  expect(view.getByRole("button", {name: "Download attachment chart.png"})).toBeTruthy();
});
