import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import type { Invoke } from "../src";
import { CachedMailSearch } from "../src/CachedMailSearch";
import { MailStars } from "../src/MailStars";
import { accounts, provider, withSamples, type PendingStar } from "./fixtures";
import { memoryMail } from "./memory";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("keeps one offline revision across retries and replaces it on removal from the reader", async () => {
  setLocale("en");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const account = "demo-a";
  const local = withSamples(memoryMail());
  const list = () => local<PendingStar[]>({ kind: "stars", account, action: { kind: "list" } });
  const samples = provider(false);
  const calls: unknown[] = [];
  const alibaba: Invoke = request => {
    calls.push(request.kind);
    return samples(request);
  };
  render(<MailStars accounts={accounts} local={local} alibaba={alibaba}>
    <CachedMailSearch current={account} accounts={accounts} invoke={local}
      alibaba={alibaba} observedReadAccess={new Map()} />
  </MailStars>);
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const folder = screen.getByLabelText("Search IMAP folder");
  fireEvent.change(folder, { target: { value: "INBOX" } });
  fireEvent.change(screen.getByLabelText("Search cached mail"), { target: { value: "Archived note" } });
  click("Search");
  await screen.findByText("No matching cached messages.");
  fireEvent.change(folder, { target: { value: "Archive" } });
  click("Search");
  await screen.findByText("Archived note");
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Star message" }).disabled).toBe(false));
  click("Star message");
  const retry = "Star not synced · Retry";
  await screen.findByText(retry);
  const staged = await list();
  expect(staged).toEqual([{ folder: "Archive", epoch: 1, id: "1", starred: true, revision: expect.any(String) }]);
  click(retry);
  click(retry);
  expect(await list()).toEqual(staged);
  fireEvent.change(folder, { target: { value: "INBOX" } });
  click("Starred across folders");
  fireEvent.click(await screen.findByText("Archived note"));
  const reader = within(await screen.findByRole("article", { name: "Cached message" }));
  await reader.findByText(/This archived note shares a UID/);
  fireEvent.click(reader.getByRole("button", { name: "Remove star" }));
  await screen.findByText("No matching cached messages.");
  expect(screen.queryByRole("article")).toBeNull();
  click("Unsynced stars");
  await screen.findByText("Archived note");
  expect(screen.getByText(retry)).toBeTruthy();
  const cancelled = await list();
  expect(cancelled).toEqual([{ ...staged[0], starred: false, revision: expect.any(String) }]);
  expect(cancelled[0].revision).not.toBe(staged[0].revision);
  expect(calls).toEqual(["cachedFolders", "cachedBody"]);
});
