import { t } from "@zicode/studio-sdk";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MailPreviewActive } from "./MailAttachments";
import { MailBody } from "./MailBody";
import { MailLinkContext } from "./MailLinkReview";
import { MailImageContext } from "./mail-body-images";
import { useMailBodyPrefetch } from "./mail-body-prefetch";
import type { Invoke } from "./index";

afterEach(cleanup);

it("keeps Chinese wrappers and following prose out of plain text destinations", () => {
  const open = vi.fn(async (_url: string) => {});
  const text = "请查看（https://photo.example.test/春游（上午））和【https://library.example.test/list】。";
  const { container } = render(<MailLinkContext.Provider value={open}><MailBody text={text} /></MailLinkContext.Provider>);
  expect(container.querySelector(".mail-read-body")?.textContent).toBe(text);
  const links = screen.getAllByRole("button");
  expect(links.map(link => link.textContent)).toEqual(["https://photo.example.test/春游（上午）", "https://library.example.test/list"]);
  fireEvent.click(links[0]);
  expect(screen.getByText(new URL("https://photo.example.test/春游（上午）").href)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: t("Cancel") }));
  expect(open).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(links[0]);
  fireEvent.click(links[1]);
  fireEvent.click(screen.getByRole("button", { name: t("Open in Studio browser") }));
  expect(open).toHaveBeenCalledExactlyOnceWith("https://library.example.test/list");
});

it("reviews the displayed fallback text of a blocked linked image without hidden sender markup", () => {
  const open = vi.fn(async (_url: string) => {});
  const html = '<a href="https://actual.test/"><style>ignored</style><strong><img src="https://pixel.test/" alt="other.test"></strong></a>';
  render(<MailLinkContext.Provider value={open}><MailBody text={null} html={html} /></MailLinkContext.Provider>);
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "other.test" }));
  expect(screen.getByText(t("The link text differs from the destination."))).toBeTruthy();
  expect(open).not.toHaveBeenCalled();
});

it("leaves unsafe sender hyperlinks inert and retires a review on a message change", () => {
  const open = vi.fn(async (_url: string) => {});
  const invalid = ["javascript:alert(1)", "file:///C:/fixture", "data:text/plain,a", "mailto:a@b.test", "//example.test",
    "https://user:password@example.test", "https://@example.test", "https://safe.test\\@bad.test", "https://safe.test&#9;bad.test"];
  const body = invalid.map((href, index) => `<a href="${href}">Blocked ${index}</a>`).join(" ");
  const renderBody = (key: string) => <MailLinkContext.Provider value={open}>
    <MailBody key={key} text={null} html={body + ' <a href="https://good.test/">Continue</a>'}/>
  </MailLinkContext.Provider>;
  const view = render(renderBody("before"));
  expect(screen.getAllByRole("button").map(item => item.textContent)).toEqual(["Continue"]);
  expect(view.container.querySelector("[href]")).toBeNull();
  const trigger = screen.getByRole("button", { name: "Continue" });
  fireEvent.click(trigger);
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  expect(screen.getByRole("dialog")).toBeTruthy();
  view.rerender(renderBody("after"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(open).not.toHaveBeenCalled();
});

it("retains reading structure and image descriptions without live resources or sender attributes", () => {
  const html = '<style>.x{color:red}</style><h2 id="sender">Heading</h2><p class="x" style="color:red"><strong>Body</strong><a href="https://example.invalid/">Link label</a><img alt="Chart" src="https://example.invalid/pixel"></p><table><tr><td>12</td></tr></table><form><input></form><svg><text>hidden</text></svg>';
  const { container } = render(<MailBody text="fallback" html={html}/>);
  expect(screen.getByRole("heading", { name: "Heading" }).tagName).toBe("H2");
  expect(screen.getByText("Body").tagName).toBe("STRONG");
  expect(screen.getByRole("cell").textContent).toBe("12");
  expect(container.textContent).toContain("Link labelChart");
  expect(container.textContent).not.toContain("hidden");
  expect(container.querySelector(".mail-read-body")?.querySelector("style,a,img,svg,form,input,[src],[href],[style],[class],[id]")).toBeNull();
});

it.each(["<style>hidden</style>", "<div><p>   <br></p></div>", "<img src='https://example.invalid/pixel'>"])(
  "falls back to the readable plain body when formatting leaves no sender text: %s", (html) => {
    const { container } = render(<MailBody html={html} text="Readable alternative"/>);
    expect(container.querySelector("pre")?.textContent).toBe("Readable alternative");
  }
);

it("keeps a standalone image description", () => {
  const { container } = render(<MailBody html='<img alt="Delivery map">' text="Fallback"/>);
  expect(container.textContent).toBe("Delivery map");
  expect(container.querySelector("img,pre")).toBeNull();
});

it("keeps old cached plain text literal and uses it when the HTML exceeds the depth limit", () => {
  const text = "<b>literal</b>";
  const { container, rerender } = render(<MailBody text={text}/>);
  expect(container.querySelector("pre")?.textContent).toBe(text);
  rerender(<MailBody html={"<div>".repeat(80)+"deep"+"</div>".repeat(80)} text={text}/>);
  expect(container.querySelector("pre")?.textContent).toBe(text);
});

const gif = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

it("renders matching local CID and data images while keeping active HTML and remote URLs inert", () => {
  const { container } = render(<MailBody text="正文" inlineImages={[{ cid: "photo@example.test", src: gif }]}
    html={`<p>简讯</p><img src="cid:photo%40example.test" alt="内嵌照片" onerror="alert(1)">
      <img src="${gif}" alt="本地图片"><img src="data:image/svg+xml;base64,PHN2Zy8+" alt="SVG blocked">
      <img src="https://mail.invalid/unused" alt="远程图片"><img srcset="https://mail.invalid/not-loaded" alt="Alternate source">`}/>);
  expect(screen.getByText("简讯")).toBeTruthy();
  expect(screen.getByRole("img", { name: "内嵌照片" }).getAttribute("src")).toBe(gif);
  expect(screen.getByRole("img", { name: "本地图片" }).getAttribute("src")).toBe(gif);
  expect(container.textContent).toContain("SVG blocked");
  expect(container.textContent).toContain("远程图片");
  expect(container.querySelector("[srcset],[onerror],img[src^='https:']")).toBeNull();
});

it("only requests the opted-in account's bounded external images and discards revoked results", async () => {
  const url = "https://media.invalid/a";
  const html = `<p>Message</p><img src="${url}" alt="Remote chart"><img src="http://unsafe.invalid/blocked">
    <img src="https://user@credentials.invalid/blocked"><form><img src="https://hidden.invalid/blocked"></form>`;
  let finish = (_rows: { url: string; src: string }[]) => {};
  const invoke = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const view = (enabled: boolean, account: string) => <MailImageContext.Provider
    value={{ accounts: [{ id: "one", remoteImages: enabled }, { id: "two" }], invoke: invoke as Invoke }}>
    <MailBody account={account} text="Message" html={html}/>
  </MailImageContext.Provider>;
  const rendered = render(view(false, "one"));
  expect(invoke).not.toHaveBeenCalled();
  rendered.rerender(view(true, "two"));
  expect(invoke).not.toHaveBeenCalled();
  rendered.rerender(view(true, "one"));
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
  expect(invoke).toHaveBeenCalledWith({ kind: "fetchRemoteImages", account: "one", urls: [url] });
  await act(async () => { finish([{ url, src: gif }, { url: "https://unrequested.invalid/", src: gif }]); });
  expect(screen.getByRole("img", { name: "Remote chart" }).getAttribute("src")).toBe(gif);
  rendered.rerender(view(false, "one"));
  expect(screen.queryByRole("img")).toBeNull();
  rendered.rerender(view(true, "one"));
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  rendered.rerender(view(true, "two"));
  await act(async () => { finish([{ url, src: gif }]); });
  expect(screen.queryByRole("img")).toBeNull();
});

it.each([true, false])("requires an account decision and never treats a failed save as permission (%s)", async enabled => {
  const url = "https://images.invalid/demo";
  const invoke = vi.fn(async () => [{ url, src: gif }]);
  const choose = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const view = (remoteImages?: boolean) => <MailImageContext.Provider
    value={{ accounts: [{ id: "one", remoteImages }], choose, invoke: invoke as Invoke }}>
    <MailBody account="one" text="Message" html={'<img src="' + url + '" alt="Delivery"/>'}/>
  </MailImageContext.Provider>;
  const reader = render(view());
  const button = screen.getByRole("button", { name: t(enabled ? "Show for this account" : "Block for this account") });
  fireEvent.click(button);
  await screen.findByRole("alert");
  expect(invoke).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(button); });
  expect(choose).toHaveBeenLastCalledWith("one", enabled);
  expect(invoke).not.toHaveBeenCalled();
  reader.rerender(view(enabled));
  expect(screen.queryByRole("group")).toBeNull();
  if (enabled) await screen.findByRole("img", { name: "Delivery" });
  expect(invoke).toHaveBeenCalledTimes(enabled ? 1 : 0);
  reader.rerender(view(false));
  expect(screen.queryByRole("img")).toBeNull();
});

it("does not carry one-message permission to another message or a hidden pane", async () => {
  const invoke = vi.fn(async () => []);
  const choose = vi.fn();
  const view = (id: string, active = true) => <MailPreviewActive.Provider value={active}>
    <MailImageContext.Provider value={{ accounts: [{ id: "one" }], choose, invoke: invoke as Invoke }}>
      <MailBody key={id} account="one" text="Message" html='<img src="https://images.invalid/same" alt="Logo"/>'/>
    </MailImageContext.Provider>
  </MailPreviewActive.Provider>;
  const reader = render(view("first"));
  const once = () => screen.getByRole("button", { name: t("Only this message") });
  await act(async () => { fireEvent.click(once()); });
  expect(invoke).toHaveBeenCalledTimes(1);
  reader.rerender(view("second"));
  expect(once()).toBeTruthy();
  expect(invoke).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.click(once()); });
  reader.rerender(view("second", false));
  reader.rerender(view("second"));
  window.dispatchEvent(new Event("online"));
  expect(once()).toBeTruthy();
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(choose).not.toHaveBeenCalled();
});

it("keeps background readers quiet and resumes missing images only while visible", async () => {
  const url = "https://media.invalid/visible";
  const invoke = vi.fn(async () => [{ url, src: gif }]);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const view = (active: boolean, enabled = true) => <MailPreviewActive.Provider value={active}>
    <MailImageContext.Provider value={{ accounts: [{ id: "one", remoteImages: enabled }], invoke: invoke as Invoke }}>
      <MailBody account="one" text="Message" html={'<img src="' + url + '" alt="Preview"/>'}/>
    </MailImageContext.Provider>
  </MailPreviewActive.Provider>;
  const visibility = (value: boolean) => {
    hidden.mockReturnValue(value);
    document.dispatchEvent(new Event("visibilitychange"));
  };
  try {
    const reader = render(view(true));
    window.dispatchEvent(new Event("online"));
    expect(invoke).not.toHaveBeenCalled();
    reader.rerender(view(false));
    visibility(false);
    window.dispatchEvent(new Event("online"));
    expect(invoke).not.toHaveBeenCalled();
    reader.rerender(view(true));
    await screen.findByRole("img", { name: "Preview" });
    reader.rerender(view(false));
    visibility(true);
    reader.rerender(view(true));
    visibility(false);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("img", { name: "Preview" }).getAttribute("src")).toBe(gif);
    reader.rerender(view(false, false));
    reader.rerender(view(true, false));
    window.dispatchEvent(new Event("online"));
    expect(screen.queryByRole("img")).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
  } finally {
    hidden.mockRestore();
  }
});

it("loads only missing authorized images when an offline reader reconnects", async () => {
  const chart = "https://media.invalid/chart";
  const logo = "https://media.invalid/logo";
  const responses: ((rows: { url: string; src: string }[]) => void)[] = [];
  const invoke = vi.fn(() => new Promise(resolve => { responses.push(resolve); }));
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const connection = (connected: boolean) => {
    online.mockReturnValue(connected);
    window.dispatchEvent(new Event(connected ? "online" : "offline"));
  };

  try {
    render(<MailImageContext.Provider value={{ accounts: [{ id: "one", remoteImages: true }], invoke: invoke as Invoke }}>
      <MailBody account="one" text="Message" html={
        '<p>Cached message</p><img src="' + chart + '" alt="Delivery chart"><img src="' + logo + '" alt="Sender logo">'
      } />
    </MailImageContext.Provider>);
    expect(screen.getByText("Cached message")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    expect(invoke).not.toHaveBeenCalled();

    await act(async () => connection(true));
    expect(invoke).toHaveBeenCalledExactlyOnceWith({ kind: "fetchRemoteImages", account: "one", urls: [chart, logo] });
    await act(async () => { connection(false); connection(true); });
    expect(invoke).toHaveBeenCalledTimes(1);

    await act(async () => responses[0]([{ url: chart, src: gif }]));
    expect(screen.getByRole("img", { name: "Delivery chart" }).getAttribute("src")).toBe(gif);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith({ kind: "fetchRemoteImages", account: "one", urls: [logo] });
    await act(async () => responses[1]([{ url: logo, src: gif }]));
    expect(screen.getByRole("img", { name: "Sender logo" }).getAttribute("src")).toBe(gif);
    expect(screen.getByRole("img", { name: "Delivery chart" }).getAttribute("src")).toBe(gif);

    await act(async () => { connection(false); connection(true); });
    expect(invoke).toHaveBeenCalledTimes(2);
  } finally {
    online.mockRestore();
  }
});

it("does not spend the external image budget on sender markup discarded by the reader", async () => {
  const visibleUrl = "https://media.invalid/visible";
  const hidden = Array.from({ length: 4 }, (_, index) =>
    `<button><img src="https://media.invalid/ignored-${index}" alt="Ignored sender image"></button>`
  ).join("");
  const invoke = vi.fn(async () => [{ url: visibleUrl, src: gif }]);
  render(<MailImageContext.Provider value={{ accounts: [{ id: "one", remoteImages: true }], invoke: invoke as Invoke }}>
    <MailBody account="one" text="Message" html={`${hidden}<p><img src="${visibleUrl}" alt="Delivery chart"></p>`} />
  </MailImageContext.Provider>);

  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
  expect(invoke).toHaveBeenCalledWith({ kind: "fetchRemoteImages", account: "one", urls: [visibleUrl] });
  expect((await screen.findByRole("img", { name: "Delivery chart" })).getAttribute("src")).toBe(gif);
  expect(screen.queryByText("Ignored sender image")).toBeNull();
});

it.each(["depth", "unreadable", "full", "last slot"])(
  "only asks for external images that fit in the rendered body (%s)", async mode => {
    const first = "https://images.invalid/first";
    const second = "https://images.invalid/second";
    const local = `<img src="${gif}" alt="Local">`;
    const external = `<img src="${first}" alt="First"><img src="${second}" alt="Second">`;
    const html = mode === "depth" ? external + "<div>".repeat(72) + "deep" + "</div>".repeat(72)
      : mode === "unreadable" ? `<img src="${first}">`
      : local.repeat(mode === "full" ? 8 : 7) + external;
    const invoke = vi.fn(async () => [{ url: first, src: gif }, { url: second, src: gif }]);
    const view = (allowed?: boolean) => <MailImageContext.Provider value={{
      accounts: [{ id: "one", remoteImages: allowed }], invoke: invoke as Invoke, choose: vi.fn(),
    }}>
      <MailBody account="one" text="Fallback" html={html}/>
    </MailImageContext.Provider>;
    const reader = render(view(true));
    if (mode === "last slot") {
      await screen.findByRole("img", { name: "First" });
      expect(invoke).toHaveBeenCalledExactlyOnceWith({ kind: "fetchRemoteImages", account: "one", urls: [first] });
      expect(screen.getAllByRole("img")).toHaveLength(8);
      expect(screen.queryByRole("img", { name: "Second" })).toBeNull();
      return;
    }
    expect(invoke).not.toHaveBeenCalled();
    if (mode === "full") expect(screen.getAllByRole("img")).toHaveLength(8);
    else expect(screen.getByText("Fallback").tagName).toBe("PRE");
    reader.rerender(view());
    expect(screen.queryByRole("button", { name: t("Only this message") })).toBeNull();
    window.dispatchEvent(new Event("online"));
    expect(invoke).not.toHaveBeenCalled();
  },
);

it("deduplicates requests while counting every occurrence toward the image limit", async () => {
  const url = "https://images.invalid/repeated";
  const html = `<img src="${url}" alt="Logo">`.repeat(8) + '<img src="https://images.invalid/extra" alt="Extra">';
  const invoke = vi.fn(async () => [{ url, src: gif }]);
  render(<MailImageContext.Provider value={{ accounts: [{ id: "one", remoteImages: true }], invoke: invoke as Invoke }}>
    <MailBody account="one" text="Fallback" html={html}/>
  </MailImageContext.Provider>);
  expect(await screen.findAllByRole("img", { name: "Logo" })).toHaveLength(8);
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ kind: "fetchRemoteImages", account: "one", urls: [url] });
});

it("does not reuse one-message permission when a profile has the same account ID and message", async () => {
  const url = "https://images.invalid/one";
  const original = vi.fn(async () => [{ url, src: gif }]);
  const replacement = vi.fn(async () => []);
  const choose = vi.fn();
  const view = (invoke: Invoke) => <MailImageContext.Provider value={{ accounts: [{ id: "one" }], invoke, choose }}>
    <MailBody account="one" text="Fallback" html={`<img src="${url}" alt="Chart">`}/>
  </MailImageContext.Provider>;
  const reader = render(view(original as Invoke));
  const allow = () => fireEvent.click(screen.getByRole("button", { name: t("Only this message") }));
  await act(async () => { allow(); });
  expect(screen.getByRole("img", { name: "Chart" })).toBeTruthy();
  reader.rerender(view(replacement as Invoke));
  window.dispatchEvent(new Event("online"));
  expect(replacement).not.toHaveBeenCalled();
  expect(screen.queryByRole("img")).toBeNull();
  await act(async () => { allow(); });
  expect(replacement).toHaveBeenCalledExactlyOnceWith({ kind: "fetchRemoteImagesOnce", account: "one", urls: [url] });
  expect(screen.queryByRole("img")).toBeNull();
  expect(choose).not.toHaveBeenCalled();
});

it("keeps pending image preferences and old failures out of another profile", async () => {
  let finish!: (saved: boolean) => void;
  const pending = new Promise<boolean>(resolve => { finish = resolve; });
  const view = (invoke: Invoke, choose: () => Promise<boolean>) => <MailImageContext.Provider value={{
    accounts: [{ id: "one" }], invoke, choose,
  }}>
    <MailBody account="one" text="Message" html='<img alt="Logo" src="https://images.invalid/logo">'/>
  </MailImageContext.Provider>;
  const reader = render(view(vi.fn() as Invoke, () => pending));
  const remember = () => screen.getByRole<HTMLButtonElement>("button", { name: t("Block for this account") });
  fireEvent.click(remember());
  expect(remember().disabled).toBe(true);
  const choose = vi.fn(async () => true);
  reader.rerender(view(vi.fn() as Invoke, choose));
  expect(remember().disabled).toBe(false);
  await act(async () => finish(false));
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => { fireEvent.click(remember()); });
  expect(choose).toHaveBeenCalledWith("one", false);
});

it("keeps a one-message choice across equivalent inline image lists", async () => {
  const url = "https://images.invalid/same";
  const invoke = vi.fn(async () => [{ url, src: gif }]);
  const view = () => <MailImageContext.Provider value={{ accounts: [{ id: "one" }], invoke: invoke as Invoke, choose: vi.fn() }}>
    <MailBody account="one" text="Message" inlineImages={[]} html={`<img alt="Logo" src="${url}">`}/>
  </MailImageContext.Provider>;
  const reader = render(view());
  fireEvent.click(screen.getByRole("button", { name: t("Only this message") }));
  await screen.findByRole("img", { name: "Logo" });
  reader.rerender(view());
  expect(screen.getByRole("img", { name: "Logo" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: t("Only this message") })).toBeNull();
  expect(invoke).toHaveBeenCalledOnce();
});

it("prefetches the one current neighbor once and retires the prior selection", async () => {
  vi.useFakeTimers();
  const latest = vi.fn(async (_current: () => boolean) => {});
  try {
    const { rerender, unmount } = renderHook(({ key }) => useMailBodyPrefetch(key, latest),
      { initialProps: { key: "mailbox-one:next" } });
    const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    await advance(1000);
    expect(latest).not.toHaveBeenCalled();
    rerender({ key: "mailbox-two:next" });
    await advance(2000);
    expect(latest).toHaveBeenCalledTimes(1);
    const current = latest.mock.calls[0][0];
    expect(current()).toBe(true);
    rerender({ key: "mailbox-one:next" });
    expect(current()).toBe(false);
    await advance(2000);
    expect(latest).toHaveBeenCalledTimes(2);
    rerender({ key: "mailbox-two:next" });
    await advance(2000);
    expect(latest).toHaveBeenCalledTimes(2);
    unmount();
  } finally {
    vi.useRealTimers();
  }
});

it.each(["account policy", "one-message permission", "account switch"])(
  "drops previously displayed bytes when a new request after a change of %s returns nothing",
  async change => {
    const url = "https://media.invalid/chart";
    const invoke = vi.fn().mockResolvedValueOnce([{ url, src: gif }]).mockResolvedValue([]);
    const once = change === "one-message permission";
    const choose = vi.fn();
    const view = (away = false) => {
      const account = away && change === "account switch" ? "two" : "one";
      const accounts = [
        { id: "one", remoteImages: once ? undefined : !(away && change === "account policy") },
        { id: "two", remoteImages: false },
      ];
      return <MailPreviewActive.Provider value={!once || !away}>
        <MailImageContext.Provider value={{ accounts, invoke: invoke as Invoke, choose }}>
          <MailBody account={account} text="Message" html={`<img src="${url}" alt="Chart">`}/>
        </MailImageContext.Provider>
      </MailPreviewActive.Provider>;
    };
    function allowOnce() {
      if (once) fireEvent.click(screen.getByRole("button", { name: t("Only this message") }));
    }
    const reader = render(view());
    allowOnce();
    await screen.findByRole("img", { name: "Chart" });
    reader.rerender(view(true));
    window.dispatchEvent(new Event("online"));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("img")).toBeNull();

    await act(async () => { reader.rerender(view()); });
    await act(async () => { allowOnce(); });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith({
      kind: once ? "fetchRemoteImagesOnce" : "fetchRemoteImages", account: "one", urls: [url],
    });
    expect(screen.queryByRole("img")).toBeNull();
  },
);
