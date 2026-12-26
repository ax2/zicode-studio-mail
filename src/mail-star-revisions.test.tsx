import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import type { Invoke } from "./index";
import { MailStar, MailStars } from "./MailStars";

beforeEach(() => setLocale("en"));
afterEach(cleanup);
const retry = "Star not synced · Retry";
const star = () => screen.getByRole<HTMLButtonElement>("button", { name: "Star message" });

async function pendingClick(gmail: boolean, pause: "grant" | "remote" | "confirm", fail = false, result: unknown = { confirmed: false }) {
  const target = { id: "9", folder: gmail ? "" : "Archive", epoch: gmail ? 0 : 2 };
  const message = gmail ? { accountId: "a", id: "9" } : { accountId: "a", folder: "Archive", uid: 9, uidValidity: 2 };
  const accounts = [{ id: "a", provider: gmail ? "gmail" : "alibaba" }];
  const original = { ...target, starred: true, revision: "original" };
  const replacement = { ...target, starred: false, revision: "newer" };
  const sibling = { ...target, folder: "INBOX", epoch: 2, starred: false, revision: "other" };
  let pending: unknown[] = gmail ? [] : [sibling];
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let paused = false;
  let stars = 0;
  const writes: unknown[] = [];
  const confirms: string[] = [];
  const local = vi.fn(async ({ action }) => {
    if (action.kind === "list") return pending;
    if (action.kind === "stage") {
      stars++;
      pending = [...pending, original];
      return { revision: original.revision };
    }
    if (action.kind === "confirm") {
      confirms.push(action.revision);
      if (pause === "confirm") { paused = true; await hold; }
      if (fail && pause === "confirm") throw Error("mail_storage");
      return result;
    }
    throw Error("Unexpected local operation");
  });
  const remote = vi.fn(async request => {
    if (request.kind === "status" || request.kind === "credentialStatus") {
      if (pause === "grant") { paused = true; await hold; }
      return gmail ? { connected: true, modify: true } : { enabled: true, configured: true };
    }
    writes.push(request);
    if (pause === "remote") { paused = true; await hold; }
    if (fail && pause === "remote") throw Error("mail_connect");
    return { completed: [gmail ? "9" : 9], incomplete: [], unknown: [] };
  });
  render(<MailStars accounts={accounts} local={local as Invoke} gmail={remote as Invoke} alibaba={remote as Invoke}>
    <MailStar subject="Invoice" message={message} />
  </MailStars>);
  await waitFor(() => expect(star().disabled).toBe(false));
  fireEvent.click(star());
  await waitFor(() => expect(paused).toBe(true));
  return {
    writes, confirms, original, replacement,
    finish: async (next: unknown[]) => {
      pending = gmail ? next : [sibling, ...next];
      await act(async () => release());
      expect(stars).toBe(1);
    },
  };
}

it.each([{ result: { confirmed: true } }, { result: null }])("keeps a new revision when an earlier confirmation returns $result", async ({ result }) => {
  const flow = await pendingClick(true, "confirm", false, result);
  await flow.finish([flow.replacement]);
  expect(flow.writes).toHaveLength(1);
  expect(flow.confirms).toEqual(["original"]);
  expect(star().disabled).toBe(false);
  expect(screen.getByText(retry)).toBeTruthy();
});

it("accepts an empty successful confirmation only after observing the cleared revision", async () => {
  const flow = await pendingClick(false, "confirm", false, null);
  await flow.finish([]);
  expect(flow.writes).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Remove star" })).toBeTruthy();
  expect(screen.queryByText(retry)).toBeNull();
});

it.each([true, false])("adopts a cancellation during first authorization without sending the old intent (gmail %s)", async gmail => {
  const flow = await pendingClick(gmail, "grant");
  await flow.finish([flow.replacement]);
  expect(flow.writes).toHaveLength(0);
  expect(flow.confirms).toHaveLength(0);
  expect(star().disabled).toBe(false);
  expect(screen.getByText(retry)).toBeTruthy();
});

it("drops a first change already cleared during authorization, ignoring equal UIDs in other folders", async () => {
  const flow = await pendingClick(false, "grant");
  await flow.finish([]);
  expect(flow.writes).toHaveLength(0);
  expect(star().disabled).toBe(false);
  expect(screen.queryByText(retry)).toBeNull();
});

it.each(["duplicate", "blank revision", "wrong account", "invalid flag"])("does not send from a %s snapshot", async problem => {
  const flow = await pendingClick(true, "grant");
  const extra = problem === "blank revision" ? { revision: " " } : problem === "wrong account" ? { account: "b" } : { starred: 1 };
  await flow.finish(problem === "duplicate" ? [flow.original, flow.replacement] : [{ ...flow.original, ...extra }]);
  expect(flow.writes).toHaveLength(0);
  expect(flow.confirms).toHaveLength(0);
  expect(screen.getByText(retry)).toBeTruthy();
});

it.each([
  { pause: "remote", gmail: true, fail: true }, { pause: "remote", gmail: false, fail: false },
  { pause: "confirm", gmail: false, fail: true }, { pause: "confirm", gmail: true, fail: false },
] as const)("adopts a new intent during $pause (gmail $gmail, throws $fail) without resubmitting", async ({ pause, gmail, fail }) => {
  const flow = await pendingClick(gmail, pause, fail);
  await flow.finish([flow.replacement]);
  expect(flow.writes).toHaveLength(1);
  expect(flow.confirms).toEqual(pause === "remote" && fail ? [] : ["original"]);
  expect(star().disabled).toBe(false);
  expect(screen.getByText(retry)).toBeTruthy();
});
