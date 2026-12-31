import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "../src";
import type { DirectoryEntry } from "../src/MailInboxLayout";
import { accounts, provider, withSamples } from "./fixtures";
import { memoryMail } from "./memory";

afterEach(cleanup);

it.each([false, true])("distinguishes an empty sample directory from one that disappeared (Gmail %s)", async gmail => {
  const accountId = gmail ? "demo-g" : "demo-a";
  const local = memoryMail();
  const open = provider(gmail, local);
  const { directories } = await open<{ directories: DirectoryEntry[] }>({
    kind: "changeFolderV1", accountId, revision: "1", change: { kind: "create", name: "Work", parent: null },
  });
  const id = directories.find(row => row.name === "Work")!.id;
  const query = { kind: "cachedPage", accountId, ...(gmail ? { label: id } : { folder: id }) };
  expect(await open(query)).toMatchObject(gmail ? { items: [] } : { messages: [] });
  expect(await provider(gmail, local)(query)).toBeNull();
  await open({ kind: "changeFolderV1", accountId, revision: "2", change: { kind: "delete", id } });
  expect(await open(query)).toBeNull();
});

it.each([false, true])("restores only the affected account's inbox after sample folders reset (Gmail %s)", async gmail => {
  setLocale("en");
  const account = gmail ? "demo-g" : "demo-a";
  const local = memoryMail();
  const samples = withSamples(local);
  const invoke = vi.fn(async (request: Record<string, unknown>) => request.kind === "accounts"
    ? accounts.map(row => row.id === account
      ? { ...row, isDefault: true, directory: { current: "gone", collapsed: [], generation: 7 } } : row)
    : samples(request));
  render(<Mail isolated invoke={invoke as Invoke} transport={provider(false, local)} gmailTransport={provider(true, local)} />);
  await screen.findByText("Editorial calendar");
  expect(screen.getByRole("button", { name: "Inbox" }).getAttribute("aria-current")).toBe("page");
  expect(screen.queryByRole("button", { name: "gone" })).toBeNull();
  expect(invoke.mock.calls.filter(([q]) => q.kind === "writeDirectoryPreferences")).toEqual([
    [{ kind: "writeDirectoryPreferences", account, current: "INBOX", generation: 7 }],
  ]);
});
