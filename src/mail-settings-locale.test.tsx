import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, expect, it, vi } from "vitest";
import { type Invoke, Mail } from "./index";
import { MailFolderEditor } from "./MailFolderEditor";

afterEach(() => {
  cleanup();
  setLocale("en");
  vi.restoreAllMocks();
});

it.each([
  ["zh-CN", "en", "设置", "模型设置"],
  ["en", "zh-CN", "Settings", "Model settings"],
])("uses the %s mail locale for the model shortcut inside a %s host", async (locale, host, settings, label) => {
  setLocale(locale);
  vi.spyOn(document.documentElement, "lang", "get").mockReturnValue(host);
  const invoke = vi.fn(async request => request.kind === "accounts" ? [] : {}) as Invoke;
  const openSettings = vi.fn();
  render(<Mail invoke={invoke} models={{ openSettings }} />);
  fireEvent.click(await screen.findByRole("button", { name: settings }));
  expect(openSettings).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: label }));
  expect(openSettings.mock.calls).toEqual([[]]);
});

it("labels the Chinese folder root consistently with Studio", () => {
  setLocale("zh-CN");
  const rows = [{ id: "INBOX", name: "Inbox", folderVersion: 1 as const, revision: "v1", delimiter: "/" }];
  render(<MailFolderEditor rows={rows} save={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "管理文件夹" }));
  expect(screen.getByRole<HTMLOptionElement>("option", { name: "顶级" }).value).toBe("");
});
