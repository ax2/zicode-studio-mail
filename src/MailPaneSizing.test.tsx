import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";
import { MailPaneDivider, MailPaneSizing, ResetMailPaneSizes } from "./MailPaneSizing";
import { useMailPanePreferences } from "./mail-pane-preferences";

function SizingFixture({ transport }: { transport?: Invoke }) {
  const preferences = useMailPanePreferences(transport);
  return <MailPaneSizing preferences={preferences}>
    <div><MailPaneDivider pane={preferences.value.layout} /></div>
    <button type="button" onClick={() => preferences.change({ layout: "rows" })}>Stack panes</button>
    <ResetMailPaneSizes />
  </MailPaneSizing>;
}

const storage = "studio.mail.paneSizes";
const layout = "studio.mail.readingLayout";

beforeEach(() => setLocale("en"));
afterEach(() => {
  cleanup();
  localStorage.removeItem(storage);
  localStorage.removeItem(layout);
});

function pointer(element: HTMLElement, type: string, coordinate: number, pointerId = 1) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: coordinate, clientY: coordinate });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  fireEvent(element, event);
}

function dragFixture() {
  render(<SizingFixture />);
  const divider = screen.getByRole("separator", { name: "Resize message list width" });
  Object.defineProperty(divider, "setPointerCapture", { value: vi.fn() });
  const parent = divider.parentElement;
  if (!parent) throw new Error("Missing resize surface");
  vi.spyOn(parent, "getBoundingClientRect").mockReturnValue({ width: 1000 } as DOMRect);
  return divider;
}

it("clamps captured drag, restores on cancel, and persists only the completed resize", () => {
  const divider = dragFixture();
  const value = () => Number(divider.getAttribute("aria-valuenow"));
  pointer(divider, "pointerdown", 390);
  pointer(divider, "pointermove", 440, 2);
  expect(value()).toBe(39);
  pointer(divider, "pointermove", 990);
  expect(value()).toBe(63);
  expect(localStorage.getItem(storage)).toBeNull();
  pointer(divider, "pointercancel", 990);
  expect(value()).toBe(39);
  pointer(divider, "pointerdown", 390);
  pointer(divider, "pointermove", 460);
  expect(value()).toBe(46);
  pointer(divider, "pointerup", 460);
  expect(JSON.parse(localStorage.getItem(storage) ?? "{}").columns).toBe(46);
  fireEvent.keyDown(divider, { key: "Home" });
  expect(value()).toBe(30);
  fireEvent.keyDown(divider, { key: "End" });
  expect(value()).toBe(63);
  fireEvent.keyDown(divider, { key: "Enter" });
  expect(value()).toBe(39);
});

it.each(["Escape", "blur", "hidden", "lostpointercapture"])("discards an interrupted drag on %s before a late pointerup", reason => {
  const divider = dragFixture();
  const release = vi.fn();
  Object.defineProperty(divider, "hasPointerCapture", { value: () => true });
  Object.defineProperty(divider, "releasePointerCapture", { value: release });
  fireEvent.keyDown(divider, { key: "ArrowRight" });
  const saved = localStorage.getItem(storage);
  pointer(divider, "pointerdown", 420);
  pointer(divider, "pointermove", 490);
  pointer(divider, "lostpointercapture", 490, 2);
  expect(divider.getAttribute("aria-valuenow")).toBe("49");
  if (reason === "Escape") fireEvent.keyDown(divider, { key: "Escape" });
  else if (reason === "blur") fireEvent.blur(divider);
  else if (reason === "hidden") divider.style.display = "none";
  else pointer(divider, "lostpointercapture", 490);
  pointer(divider, "pointerup", 490);
  expect(release).toHaveBeenCalledWith(1);
  expect(divider.getAttribute("aria-valuenow")).toBe("42");
  expect(localStorage.getItem(storage)).toBe(saved);
});

it("round-trips both pane sizes and reading mode through the local Host after origin storage is cleared", async () => {
  let saved = { directory: 272, columns: 39, rows: 44, layout: "columns" };
  let migrated = false;
  const host = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "readPanePreferences" && !migrated) {
      saved = { ...saved, ...(request.legacy as Partial<typeof saved>) };
      migrated = true;
    }
    if (request.kind === "writePanePreferences") saved = { ...saved, ...(request.patch as Partial<typeof saved>) };
    return saved;
  });
  localStorage.setItem(storage, JSON.stringify({ directory: 304, columns: 45 }));
  const first = render(<SizingFixture transport={host as Invoke} />);
  await waitFor(() => expect(host).toHaveBeenCalledWith({ kind: "readPanePreferences", legacy: { directory: 304, columns: 45 } }));
  fireEvent.click(screen.getByRole("button", { name: "Stack panes" }));
  fireEvent.keyDown(screen.getByRole("separator", { name: "Resize message list height" }), { key: "ArrowDown" });
  await waitFor(() => expect(saved).toEqual({ directory: 304, columns: 45, rows: 47, layout: "rows" }));
  first.unmount();
  localStorage.removeItem(storage);
  localStorage.removeItem(layout);
  render(<SizingFixture transport={host as Invoke} />);
  const separator = await screen.findByRole("separator", { name: "Resize message list height" });
  expect(separator.getAttribute("aria-valuenow")).toBe("47");
  expect(host).toHaveBeenLastCalledWith({ kind: "readPanePreferences" });
});

it("shares normal inbox and search sizes, preserves the selected mail, and restores sizes after restart", async () => {
  const sidebar = document.createElement("aside");
  sidebar.className = "sidebar";
  const navigation = document.createElement("div");
  navigation.id = "fixture-directory";
  sidebar.append(navigation);
  document.body.append(sidebar);
  const entry = { id: "fixture-message", from: "sender@example.test", subject: "Saved fixture message", date: "", snippet: "" };
  const local = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "accounts") return [{ id: "fixture", provider: "gmail", address: "fixture@example.test" }];
    if (request.kind === "drafts") return [];
    if (request.kind === "search") return { items: [{
      ...entry, provider: "gmail", account: "fixture", address: "fixture@example.test", sender: entry.from, epoch: null,
    }], more: false };
    throw Error("Unexpected local operation");
  });
  const gmail = vi.fn(async (request: Record<string, unknown>) => {
    if (request.kind === "status") return { connected: false };
    if (request.kind === "cachedLabels") return [{ id: "archive", name: "Archive fixture", type: "user" }];
    if (request.kind === "cachedPage") return { items: [entry], nextCursor: null };
    if (request.kind === "cachedBody") return { ...entry, plainText: "Cached fixture body" };
    throw Error("Unexpected mail operation");
  });
  const mail = <Mail invoke={local as Invoke} gmailTransport={gmail as Invoke} navigationTarget={navigation} />;
  const width = () => screen.getByRole("separator", { name: "Resize message list width" });
  const height = () => screen.getByRole("separator", { name: "Resize message list height" });
  const directory = () => within(sidebar).getByRole("separator", { name: "Resize mailbox directory" });
  try {
    const first = render(mail);
    const message = await screen.findByRole("button", { name: /Saved fixture message/ });
    fireEvent.click(message);
    await screen.findByText("Cached fixture body");
    fireEvent.keyDown(directory(), { key: "ArrowRight" });
    expect(sidebar.style.getPropertyValue("--mail-directory-width")).toBe("288px");
    fireEvent.keyDown(width(), { key: "ArrowRight" });
    expect(width().getAttribute("aria-valuenow")).toBe("42");
    expect(message.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(await within(navigation).findByRole("button", { name: "Archive fixture" }));
    expect(width().getAttribute("aria-valuenow")).toBe("42");
    const listDivider = width();
    fireEvent.click(await screen.findByRole("button", { name: "Search" }));
    expect(width()).toBe(listDivider);
    expect(width().closest("[data-shared-mail-search]")).toBeTruthy();
    expect(width().getAttribute("aria-valuenow")).toBe("42");
    const results = within(screen.getByRole("region", { name: "Search results" }));
    fireEvent.change(results.getByRole("searchbox"), { target: { value: "fixture" } });
    fireEvent.click(results.getByRole("button", { name: "Search" }));
    const result = await results.findByRole("button", { name: /Saved fixture message/ });
    fireEvent.click(result);
    await screen.findByText("Cached fixture body");
    fireEvent.click(screen.getByRole("button", { name: "Stacked mail panes" }));
    fireEvent.keyDown(height(), { key: "ArrowDown" });
    expect(height().getAttribute("aria-valuenow")).toBe("47");
    expect(result.getAttribute("aria-pressed")).toBe("true");
    first.unmount();

    render(mail);
    expect((await screen.findByRole("separator", { name: "Resize message list height" })).getAttribute("aria-valuenow")).toBe("47");
    expect(directory().getAttribute("aria-valuenow")).toBe("288");
    fireEvent.click(screen.getByRole("button", { name: "Reset mail pane sizes" }));
    expect(height().getAttribute("aria-valuenow")).toBe("44");
    expect(directory().getAttribute("aria-valuenow")).toBe("272");
    expect(localStorage.getItem(storage)).toBeNull();
  } finally { sidebar.remove(); }
});
