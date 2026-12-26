import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { MailSettings, useMailPreferences } from "./MailSettings";
import type { Invoke } from "./index";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const enabled = { autoDownloadMessageBody: true, autoMarkRead: true, showMessageSnippet: true, pageSize: 20 };
const patch = { autoDownloadMessageBody: false, showMessageSnippet: false };
const stored = { ...enabled, ...patch };
const download = "Automatically download the message body";
const snippets = "Show message snippets in the list";
const save = "Save mail settings";
const reload = "Reload saved settings";
const read = { kind: "readPreferences" };
const write = { kind: "writePreferences", ...patch };

function Panel({ local, open = true }: { local: Invoke; open?: boolean }) {
  const settings = useMailPreferences(local);
  return <>
    <div data-testid="active">{JSON.stringify({ ...settings.inbox, autoMarkRead: settings.autoMarkRead })}</div>
    {open && <MailSettings preferences={settings} />}
  </>;
}

const active = () => JSON.parse(screen.getByTestId("active").textContent!);
const button = (name: string) => screen.getByRole("button", { name });
const checkbox = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const click = (name: string) => act(async () => { fireEvent.click(button(name)); });

async function trySave(local: Invoke) {
  const view = render(<Panel local={local} />);
  fireEvent.click(await screen.findByRole("checkbox", { name: download }));
  fireEvent.click(checkbox(snippets));
  await click(save);
  return view;
}

function paused() {
  expect(active()).toEqual({ ...stored, autoMarkRead: false });
}

it.each(["lost", "incomplete"])("keeps the attempted switches on return after a %s receipt and retries only that patch", async reason => {
  const local = vi.fn().mockResolvedValueOnce(enabled);
  if (reason === "lost") local.mockRejectedValueOnce(Error("mail_storage"));
  else local.mockResolvedValueOnce(patch);
  local.mockResolvedValueOnce({ ...stored, pageSize: 30 });
  const view = await trySave(local);
  paused();
  view.rerender(<Panel local={local} open={false} />);
  paused();
  view.rerender(<Panel local={local} />);
  expect(screen.getByRole("alert").textContent).toContain("Could not confirm");
  for (const name of [download, snippets]) expect(checkbox(name).checked).toBe(false);
  expect(checkbox(download).closest("fieldset")?.disabled).toBe(true);
  expect(local.mock.calls).toEqual([[read], [write]]);
  await click(save);
  expect(local.mock.calls).toEqual([[read], [write], [write]]);
  expect(active()).toEqual({ ...stored, pageSize: 30 });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(checkbox(download).closest("fieldset")?.disabled).toBe(false);
});

it.each([stored, enabled])("uses the actual saved values after a read-only recovery %j", async actual => {
  const local = vi.fn().mockResolvedValueOnce(enabled).mockRejectedValueOnce(Error("mail_storage"))
    .mockResolvedValueOnce(actual);
  await trySave(local);
  await click(reload);
  expect(local.mock.calls).toEqual([[read], [write], [read]]);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("Saved mail settings reloaded.");
  expect(active()).toEqual(actual);
  expect(checkbox(snippets).checked).toBe(actual.showMessageSnippet);
  expect(button(save).getAttribute("aria-disabled")).toBe("true");
});

it("keeps the list private while waiting, during a failed reload and after an incomplete reload", async () => {
  let finish!: (result: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  const local = vi.fn().mockResolvedValueOnce(enabled).mockRejectedValueOnce(Error("mail_storage"))
    .mockReturnValueOnce(pending).mockRejectedValueOnce(Error("mail_storage")).mockResolvedValueOnce(stored);
  await trySave(local);
  await click(reload);
  paused();
  expect(button(save).getAttribute("aria-disabled")).toBe("true");
  await click(save);
  await click(reload);
  expect(local).toHaveBeenCalledTimes(3);
  await act(async () => finish({ autoDownloadMessageBody: true }));
  for (let attempt = 0; attempt < 2; attempt++) {
    paused();
    expect(screen.getByRole("alert").textContent).toContain("Could not reload");
    expect(checkbox(download).checked).toBe(false);
    await click(reload);
  }
  expect(local.mock.calls).toEqual([[read], [write], [read], [read], [read]]);
  expect(active()).toEqual(stored);
});

it.each(["save", "reload"])("isolates a late %s result and the pending choices from the new profile", async stage => {
  let finish!: (result: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  const local = vi.fn().mockResolvedValueOnce(enabled);
  if (stage === "reload") local.mockRejectedValueOnce(Error("mail_storage"));
  local.mockReturnValueOnce(pending);
  const next = vi.fn().mockResolvedValue({ ...enabled, pageSize: 10 });
  const view = await trySave(local);
  if (stage === "reload") await click(reload);
  paused();
  view.rerender(<Panel local={next} />);
  await screen.findByRole("checkbox", { name: snippets });
  await act(async () => finish(stored));
  expect(active()).toEqual({ ...enabled, pageSize: 10 });
  expect(checkbox(snippets).checked).toBe(true);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(next.mock.calls).toEqual([[read]]);
});
