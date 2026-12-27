import assert from "node:assert/strict";

export async function reviewSampleRead(session) {
  const account = "demo-a";
  const inbox = { accountId: account, uidValidity: 1, uid: 1 };
  const archive = { ...inbox, folder: "Archive" };
  const gmail = { accountId: "demo-g", id: "1" };
  const list = { kind: "sampleRead", account, action: { kind: "list" } };
  await session(async (call, server) => {
    const { setSampleRead } = await server.ssrLoadModule("/dev/sample-read.ts");
    const action = { kind: "set", folder: "INBOX", epoch: 1, ids: ["1"], unread: false };
    for (const change of [{ ids: [] }, { ids: ["1", "4"] }, { ids: ["1", "1"] }, { epoch: 2 },
      { folder: "Archive", ids: ["1", "2"] }, { folder: "", epoch: 0 }, { extra: "invalid" }]) {
      assert.equal((await call({ ...list, action: { ...action, ...change } })).error, "mail_invalid");
    }
    assert.equal((await call({ ...list, account: "demo-g", action })).error, "mail_invalid");
    assert.deepEqual((await call(list)).data, []);
    const local = async request => (await call(request)).data;
    await setSampleRead(local, [inbox], false);
    await setSampleRead(local, [archive], true);
    await setSampleRead(local, [gmail, { ...gmail, id: "2" }], true);
    await setSampleRead(local, [gmail], false);
  });
  await session(async (call, server) => {
    const { provider, withSamples } = await server.ssrLoadModule("/dev/fixtures.ts");
    const local = async request => (await call(request)).data;
    const imap = provider(false, local);
    assert.equal((await imap({ kind: "cachedBody", ...inbox })).summary.unread, false);
    assert.equal((await imap({ kind: "cachedBody", ...archive })).summary.unread, true);
    const gmailPage = await provider(true, local)({ kind: "cachedPage", accountId: "demo-g" });
    assert.deepEqual(gmailPage.items.map(row => row.unread), [false, true, false]);
    const all = await withSamples(local)({ kind: "search", query: "Lin@" });
    assert.deepEqual(all.items.map(row => [row.account, row.folder, row.unread]).sort(), [
      ["demo-a", "Archive", true], ["demo-a", "INBOX", false], ["demo-g", "INBOX", false],
    ]);
  });
  console.log("Verified local read flags, rejected batches, same-UID folders, cross-account search and restart");
}
