import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Invoke } from "../src";
import { sampleReadControl } from "./sample-read-actions";

const first = { accountId: "demo-a", uidValidity: 1, uid: 1 };
const second = { ...first, uid: 2 };
const flag = { account: "demo-a", folder: "INBOX", epoch: 1, id: "1", unread: false };
const check = "Check local read status";
const button = (name: string) => screen.getByRole("button", { name });
const click = async (name: string) => { await act(async () => { fireEvent.click(button(name)); }); };

afterEach(cleanup);

it("keeps the batch unresolved on partial, malformed and failed checks without repeating a write", async () => {
  const local = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce([flag])
    .mockResolvedValueOnce([flag, flag]).mockRejectedValueOnce(Error("mail_storage"))
    .mockResolvedValueOnce([{ ...flag, id: "2" }, flag]);
  const Control = sampleReadControl(local, false);
  const done = vi.fn();
  render(<Control messages={[first, second]} blocked={false} onSaved={done} />);
  await click("Mark samples as read");
  expect(button(check).getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  for (const message of [/not all|not match/i, /could not check/i, /could not check/i]) {
    await click(check);
    expect(screen.getByRole("alert").textContent).toMatch(message);
    expect(done).not.toHaveBeenCalled();
  }
  await click(check);
  expect(done).toHaveBeenCalledExactlyOnceWith(false);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(local.mock.calls.map(([request]) => request.action.kind)).toEqual(["set", "list", "list", "list", "list"]);
});

it.each(["selection", "blocked", "unmounted", "same"])("ignores duplicate checks and stale results (%s)", async mode => {
  let release!: (rows: unknown[]) => void;
  const reading = new Promise(resolve => { release = resolve; });
  const local = vi.fn().mockResolvedValueOnce(null).mockReturnValueOnce(reading);
  const Control = sampleReadControl(local as Invoke, false);
  const done = vi.fn();
  const single = <Control messages={[first]} unread blocked={false} onSaved={done} />;
  const view = render(single);
  await click("Mark sample as read");
  const trigger = button(check);
  fireEvent.click(trigger);
  expect(trigger.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(trigger);
  fireEvent.click(button("Mark sample as read"));
  expect(local).toHaveBeenCalledTimes(2);
  if (mode === "unmounted") view.unmount();
  if (mode === "selection") {
    view.rerender(<Control messages={[second]} unread blocked={false} onSaved={done} />);
    expect(screen.queryByRole("alert")).toBeNull();
    view.rerender(single);
  }
  if (mode === "blocked") {
    view.rerender(<Control messages={[first]} unread blocked onSaved={done} />);
    view.rerender(single);
  }
  await act(async () => { release([flag]); });
  expect(done).toHaveBeenCalledTimes(mode === "same" ? 1 : 0);
  expect(local).toHaveBeenCalledTimes(2);
});

it("does not release a newer check when an older check of the same button finishes", async () => {
  let resolveOld!: (rows: unknown[]) => void;
  let resolveNew!: (rows: unknown[]) => void;
  const oldRead = new Promise(resolve => { resolveOld = resolve; });
  const newRead = new Promise(resolve => { resolveNew = resolve; });
  const local = vi.fn().mockResolvedValueOnce(null).mockReturnValueOnce(oldRead).mockReturnValueOnce(newRead);
  const Control = sampleReadControl(local, false);
  const done = vi.fn();
  const current = (blocked: boolean) => <Control messages={[first]} unread blocked={blocked} onSaved={done} />;
  const view = render(current(false));
  await click("Mark sample as read");
  fireEvent.click(button(check));
  view.rerender(current(true));
  view.rerender(current(false));
  fireEvent.click(button(check));
  expect(local).toHaveBeenCalledTimes(3);
  await act(async () => { resolveOld([flag]); });
  expect(button(check).getAttribute("aria-disabled")).toBe("true");
  expect(done).not.toHaveBeenCalled();
  await act(async () => { resolveNew([]); });
  expect(screen.getByRole("alert").textContent).toMatch(/do not match/i);
  expect(done).not.toHaveBeenCalled();
});

it("does not clear a hidden selection or show success when a local check arrives late", async () => {
  let release!: (rows: unknown[]) => void;
  const result = new Promise(resolve => { release = resolve; });
  const local = vi.fn().mockResolvedValueOnce(null).mockReturnValueOnce(result);
  const Control = sampleReadControl(local, true);
  const done = vi.fn();
  const item = (hidden: boolean) => <section hidden={hidden}>
    <Control messages={[first, second]} blocked={false} onSaved={done} />
  </section>;
  const view = render(item(false));
  await click("样例标为未读");
  expect(screen.getByRole("alert").textContent).toContain("标为未读");
  fireEvent.click(button("核对本地已读状态"));
  view.rerender(item(true));
  await act(async () => { release([{ ...flag, unread: true }, { ...flag, unread: true, id: "2" }]); });
  view.rerender(item(false));
  expect(done).not.toHaveBeenCalled();
  expect(button("核对本地已读状态").getAttribute("aria-disabled")).toBeNull();
});

it("leaves focus alone when the user has moved during a local check", async () => {
  let finish!: (rows: unknown[]) => void;
  const result = new Promise(resolve => { finish = resolve; });
  const local = vi.fn().mockResolvedValueOnce(null).mockReturnValueOnce(result);
  const Control = sampleReadControl(local, false);
  const done = vi.fn();
  render(<section className="mail-inbox-reader" tabIndex={-1}>
    <Control messages={[first]} unread blocked={false} onSaved={done} />
    <button type="button">Elsewhere</button>
  </section>);
  await click("Mark sample as read");
  button(check).focus();
  fireEvent.click(button(check));
  const other = button("Elsewhere");
  other.focus();
  await act(async () => { finish([flag]); });
  expect(document.activeElement).toBe(other);
  expect(done).toHaveBeenCalledExactlyOnceWith(false);
});
