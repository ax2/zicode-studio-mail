import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { setupMailApp, type Invoke } from "../src";
import { provider, withSamples } from "./fixtures";
import { memoryMail } from "./memory";
import { sampleReadControl } from "./sample-read-actions";
import { previewSampleText } from "./sample-attachments";

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.restoreAllMocks();
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const select = (title: string) => screen.getByRole<HTMLInputElement>("checkbox", { name: "Select message: " + title });
const count = () => button(/^Inbox/).getAttribute("aria-description");
const click = async (name: string | RegExp) => {
  const target = await screen.findByRole("button", { name });
  await act(async () => { fireEvent.click(target); });
};

async function launch(local: Invoke, isolated = true, enabled = true) {
  setLocale("en");
  const requests: string[] = [];
  const adapter = (gmail: boolean): Invoke => {
    const next = provider(gmail, local);
    return request => {
      requests.push(String(request.kind));
      return next(request);
    };
  };
  const nav = document.createElement("aside");
  const main = document.createElement("main");
  document.body.append(nav, main);
  const app = setupMailApp(withSamples(local), adapter(false), adapter(true), undefined, undefined, undefined,
    { isolated, previewSampleText, sampleRead: enabled ? sampleReadControl(local, false) : undefined });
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
  return requests;
}

it("updates selection, counts and unread filters only after an explicit successful write", async () => {
  const local = memoryMail();
  const requests = await launch(local);
  const before = requests.length;
  for (const title of ["设计评审安排", "Offline workspace"]) fireEvent.click(select(title));
  await click("Mark samples as unread");
  expect(select("Offline workspace").checked).toBe(false);
  expect(count()).toBe("3 confirmed unread in loaded messages");
  fireEvent.click(screen.getByRole("checkbox", { name: "Unread only" }));
  await click(/^Editorial calendar/);
  expect(screen.queryByRole("button", { name: "Mark sample as unread" })).toBeNull();
  await click("Mark sample as read");
  expect(screen.queryByLabelText("Select message: Editorial calendar")).toBeNull();
  expect(count()).toBe("2 confirmed unread in loaded messages");
  await click("Mark sample as unread");
  expect(select("Editorial calendar").checked).toBe(false);
  expect(requests.slice(before)).toEqual(["cachedBody"]);
});

it("applies offline cross-account search changes without checking providers or changing the other inbox", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const local = memoryMail();
  const requests = await launch(local);
  await click("Search");
  fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "Editorial" } });
  await click("Search");
  const before = requests.length;
  await click(/^Editorial calendar.*writer@/);
  await click("Mark sample as read");
  expect(within(button(/^Editorial calendar.*writer@/)).getByText("Read")).toBeTruthy();
  expect(within(button(/^Editorial calendar.*editor@/)).getByText("Unread")).toBeTruthy();
  expect(count()).toBe("1 confirmed unread in loaded messages");
  await click(/^Editorial calendar.*editor@/);
  await click("Mark sample as read");
  expect(count()).toBe("0 confirmed unread in loaded messages");
  await click("Close mail search");
  expect(within(button(/^Editorial calendar/)).getByText("Read")).toBeTruthy();
  expect(requests.slice(before)).toEqual(["cachedBody", "cachedBody"]);
});

it("blocks overlapping reader and batch writes, keeps failed selection and allows a deliberate retry", async () => {
  const memory = memoryMail();
  let fail!: () => void;
  const pending = new Promise<void>(resolve => { fail = resolve; });
  let writes = 0;
  const local: Invoke = request => {
    if (request.kind === "sampleRead" && (request.action as { kind: string }).kind === "set" && ++writes === 1) {
      return pending.then(() => { throw Error("mail_storage"); });
    }
    return memory(request);
  };
  await launch(local);
  await click(/^Editorial calendar/);
  fireEvent.click(select("Editorial calendar"));
  const batch = within(screen.getByRole("region", { name: "Selected messages: 1" }));
  fireEvent.click(batch.getByRole("button", { name: "Mark sample as read" }));
  fireEvent.click(within(screen.getByRole("region", { name: "Manage this message" }))
    .getByRole("button", { name: "Mark sample as read" }));
  expect(writes).toBe(1);
  await act(async () => fail());
  expect(batch.getByRole("alert").textContent).toContain("Could not confirm");
  expect(select("Editorial calendar").checked).toBe(true);
  expect(count()).toBe("1 confirmed unread in loaded messages");
  await act(async () => { fireEvent.click(batch.getByRole("button", { name: "Mark sample as read" })); });
  expect(writes).toBe(2);
  expect(count()).toBe("0 confirmed unread in loaded messages");
  expect(select("Editorial calendar").checked).toBe(false);
});

it.each([false, true])("needs both explicit isolation and a local control (isolated: %s)", async isolated => {
  await launch(memoryMail(), isolated, !isolated);
  await click(/^Editorial calendar/);
  expect(screen.queryByRole("button", { name: /Mark sample/ })).toBeNull();
  expect(button("Mark as read").hasAttribute("disabled")).toBe(true);
});

const check = "Check local read status";

it.each(["selection", "search", "reader"])("recovers a committed %s change with just one explicit local read", async source => {
  const memory = memoryMail();
  const calls: string[] = [];
  const local = (async (request: Record<string, unknown>) => {
    const result = await memory(request);
    if (request.kind === "sampleRead") {
      const action = (request.action as { kind: string }).kind;
      calls.push(action);
      if (action === "set") throw Error("mail_storage");
    }
    return result;
  }) as Invoke;
  const providerCalls = await launch(local);
  if (source === "selection") {
    for (const title of ["设计评审安排", "Offline workspace"]) fireEvent.click(select(title));
  } else if (source === "reader") {
    await click(/^Editorial calendar/);
  } else {
    await click("Search");
    fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "Editorial" } });
    await click("Search");
    await click(/^Editorial calendar/);
    await screen.findByRole("button", { name: "Mark sample as read" });
  }
  providerCalls.length = 0;
  calls.length = 0;
  await click(source === "selection" ? "Mark samples as unread" : "Mark sample as read");
  expect(count()).toBe("1 confirmed unread in loaded messages");
  expect(screen.getByRole("alert").textContent).toMatch(/Could not confirm/);
  if (source === "selection") expect(select("Offline workspace").checked).toBe(true);
  expect(calls).toEqual(["set"]);
  const trigger = button(check);
  const destination = source === "search"
    ? within(screen.getByRole("article", { name: "Cached message" })).getByRole("heading", { name: "Editorial calendar" })
    : screen.getByRole("region", { name: source === "selection" ? "Message list" : "Reading pane" });
  trigger.focus();
  await click(check);
  expect(screen.queryByRole("button", { name: check })).toBeNull();
  expect(document.activeElement).toBe(destination);
  expect(count()).toBe((source === "selection" ? "3" : "0") + " confirmed unread in loaded messages");
  if (source === "selection") expect(select("Offline workspace").checked).toBe(false);
  else expect(within(button(/^Editorial calendar/)).getByText("Read")).toBeTruthy();
  expect(calls).toEqual(["set", "list"]);
  expect(providerCalls).toEqual([]);
});
