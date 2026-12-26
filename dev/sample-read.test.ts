import { expect, it, vi } from "vitest";
import type { Invoke } from "../src";
import { provider, withSamples } from "./fixtures";
import { memoryMail } from "./memory";
import { setSampleRead } from "./sample-read";

const inbox = { accountId: "demo-a", uidValidity: 1, uid: 1 };
const archive = { ...inbox, folder: "Archive" };
const gmail = { accountId: "demo-g", id: "1" };
const saved = { account: "demo-a", folder: "INBOX", epoch: 1, id: "1", unread: false };
type Results = { items: { account: string; folder: string; unread: boolean }[] };
const find = (local: Invoke) => withSamples(local)<Results>({ kind: "search", query: "Lin@" })
  .then(page => page.items.map(row => [row.account, row.folder, row.unread]));

it("keeps inbox, cached body, filtered results and starred samples scoped to the original message", async () => {
  const local = memoryMail();
  const original = await find(local);
  await setSampleRead(local, [inbox], false);
  await setSampleRead(local, [archive], true);
  await setSampleRead(local, [gmail], false);
  expect(await find(local)).toEqual([["demo-a", "INBOX", false], ["demo-a", "Archive", true], ["demo-g", "INBOX", false]]);
  expect(await find(memoryMail())).toEqual(original);
  const imap = provider(false, local);
  expect(await imap({ kind: "cachedBody", ...archive })).toMatchObject({ unread: true, summary: { unread: true } });
  expect(await imap({ kind: "cachedPage", accountId: "demo-a" })).toMatchObject({
    messages: [{ unread: false }, { unread: false }, { unread: false }],
  });
  const search = withSamples(local);
  const filters = { folder: "Archive", sender: "", start: "", end: "" };
  expect(await search({ kind: "filteredSearch", account: "demo-a", filters })).toMatchObject({ items: [{ unread: true }] });
  const star = { kind: "stage", folder: "", epoch: 0, id: "1", starred: true };
  await local({ kind: "stars", account: "demo-g", action: star });
  expect(await search({ kind: "starredSearch", account: "demo-g", offset: 0 })).toMatchObject({ items: [{ unread: false }] });
  await setSampleRead(local, [gmail, { ...gmail, id: "2" }], true);
  const google = provider(true, local);
  expect(await google({ kind: "cachedPage", accountId: "demo-g" })).toMatchObject({
    items: [{ unread: true }, { unread: true }, { unread: false }],
  });
  await expect(google({ kind: "modifyMessages", accountId: "demo-g" })).rejects.toThrow("Offline demo");
  await expect(imap({ kind: "setRead", ...inbox })).rejects.toThrow("Offline demo");
});

it("refuses a whole batch before changing a valid member", async () => {
  const local = memoryMail();
  const original = await find(local);
  for (const messages of [[], [inbox, gmail], [inbox, archive], [inbox, inbox], [{ ...inbox, uidValidity: 2 }],
    [inbox, { ...inbox, uid: 4 }], [{ ...gmail, accountId: "demo-a" }], [{ ...inbox, accountId: "demo-g" }],
    [{ ...gmail, accountId: "other" }], [{ ...archive, uid: 2 }]]) {
    await expect(setSampleRead(local, messages, false)).rejects.toThrow("mail_invalid");
  }
  for (const ids of [[], ["1", "4"], ["1", "1"], ["01"], [1]]) {
    await expect(local({ kind: "sampleRead", account: "demo-a", action: {
      kind: "set", folder: "INBOX", epoch: 1, ids, unread: false,
    } })).rejects.toThrow("mail_invalid");
  }
  expect(await find(local)).toEqual(original);
});

it("rejects ambiguous snapshots instead of showing stale or wrong-account read flags", async () => {
  const local = memoryMail();
  const page = { kind: "cachedPage", accountId: inbox.accountId };
  for (const flags of [null, [saved, { ...saved, unread: true }], [{ ...saved, account: "demo-g" }],
    [{ ...saved, id: "4" }], [{ ...saved, unread: 0 }], [{ ...saved, epoch: 2 }]]) {
    const read = provider(false, (async () => flags) as Invoke);
    await expect(read(page)).rejects.toThrow("mail_storage");
  }
  await expect(local({ kind: "sampleRead", account: ["demo-a"], action: { kind: "list" } })).rejects.toThrow("mail_invalid");
  await expect(local({ kind: "sampleRead", account: "demo-a" })).rejects.toThrow("mail_invalid");
});

it("requires confirmation of every exact target, account, generation and flag without automatic retries", async () => {
  for (const receipt of [null, {}, [], [saved], [saved, saved], [saved, { ...saved, id: "2", folder: "Archive" }],
    ...[{ unread: true }, { account: "demo-g" }, { epoch: 2 }, { id: 2 }].map(change => [saved, { ...saved, id: "2", ...change }])]) {
    const store = vi.fn(async () => receipt);
    await expect(setSampleRead(store as Invoke, [inbox, { ...inbox, uid: 2 }], false)).rejects.toThrow("mail_storage");
    expect(store).toHaveBeenCalledTimes(1);
  }
});
