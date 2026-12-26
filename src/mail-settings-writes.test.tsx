import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { MailSettings, useMailPreferences } from "./MailSettings";
import type { Invoke } from "./index";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const enabled = { autoMarkRead: true, autoDownloadMessageBody: true, showMessageSnippet: true, pageSize: 20 };
const disabled = { autoMarkRead: false, autoDownloadMessageBody: false, showMessageSnippet: false, pageSize: 30 };
const savedWithChanges = "Mail settings saved. Changes from another window were kept.";
const mark = "Mark messages as read after 2 seconds of viewing";
const download = "Automatically download the message body";
const snippets = "Show message snippets in the list";

function Settings({ local }: { local: Invoke }) {
  return <MailSettings preferences={useMailPreferences(local)} />;
}

async function open(local: Invoke) {
  render(<Settings local={local} />);
  return screen.findByRole<HTMLSelectElement>("combobox", { name: "Messages to load per page" });
}
const checkbox = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const save = () => act(async () => { click("Save mail settings"); });

it("does not restore old reading choices when only the page size was edited", async () => {
  const local = vi.fn().mockResolvedValueOnce(enabled).mockResolvedValueOnce(disabled)
    .mockResolvedValueOnce({ ...disabled, pageSize: 10, showMessageSnippet: true });
  const size = await open(local);
  fireEvent.click(checkbox(mark));
  fireEvent.click(checkbox(mark));
  fireEvent.change(size, { target: { value: "30" } });
  await save();
  expect(local).toHaveBeenLastCalledWith({ kind: "writePreferences", pageSize: 30 });
  expect(screen.getByRole("status").textContent).toBe(savedWithChanges);
  for (const name of [mark, snippets, download]) expect(checkbox(name).checked).toBe(false);
  expect(size.value).toBe("30");
  fireEvent.click(checkbox(snippets));
  await save();
  expect(local).toHaveBeenLastCalledWith({ kind: "writePreferences", showMessageSnippet: true });
  expect(size.value).toBe("10");
  expect(checkbox(snippets).checked).toBe(true);
  expect(local).toHaveBeenCalledTimes(3);
});

it("does not overwrite a newer page size on cancel or restore defaults", async () => {
  const local = vi.fn().mockResolvedValueOnce(enabled)
    .mockResolvedValueOnce({ ...enabled, autoMarkRead: false, pageSize: 10 });
  const size = await open(local);
  fireEvent.click(checkbox(download));
  click("Cancel changes");
  expect(local).toHaveBeenCalledOnce();
  click("Restore defaults");
  await save();
  expect(local).toHaveBeenLastCalledWith({ kind: "writePreferences", autoMarkRead: false });
  expect(checkbox(mark).checked).toBe(false);
  expect(size.value).toBe("10");
  expect(screen.getByRole("status").textContent).toBe(savedWithChanges);
});

it.each([
  ["a missing read switch", { ...enabled, autoMarkRead: undefined }],
  ["a malformed read switch", { ...enabled, autoMarkRead: "false" }],
  ["an unchanged write target", enabled],
  ["an incomplete setting", { ...enabled, autoMarkRead: false, pageSize: undefined }],
] as const)("retains explicit false for retry after %s", async (_, receipt) => {
  const local = vi.fn().mockResolvedValueOnce(enabled).mockResolvedValueOnce(receipt).mockResolvedValueOnce(disabled);
  const size = await open(local);
  fireEvent.click(checkbox(mark));
  await save();
  expect(screen.getByRole("alert").textContent).toContain("Could not confirm");
  expect(checkbox(mark).checked).toBe(false);
  expect(size.value).toBe("20");
  await save();
  const request = { kind: "writePreferences", autoMarkRead: false };
  expect(local.mock.calls).toEqual([[{ kind: "readPreferences" }], [request], [request]]);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(size.value).toBe("30");
  expect(checkbox(download).checked).toBe(false);
  expect(checkbox(snippets).checked).toBe(false);
});
