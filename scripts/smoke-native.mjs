import { once } from "node:events";
import { reviewSampleDrafts } from "./review-sample-drafts.mjs";
import { reviewSampleDraftFile } from "./review-sample-draft-file.mjs";
import { reviewSampleRead } from "./review-sample-read.mjs";
import { reviewDrafts } from "./review-native-drafts.mjs";
import { reviewNativeStars } from "./review-native-stars.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

const directory = mkdtempSync(join(tmpdir(), "studio-mail-"));
process.env.STUDIO_MAIL_DEV_DIR = directory;
async function session(check) {
  const server = await createServer({ mode: "native", optimizeDeps: { noDiscovery: true, include: [] }, server: { hmr: false } });
  try {
    // Reserve a loopback socket without competing with interactive dev sessions.
    const listening = once(server.httpServer, "listening");
    server.httpServer.listen(0, "127.0.0.1");
    await listening;
    const origin = "http://127.0.0.1:" + server.httpServer.address().port;
    await check(async (request, from = origin) => {
      const response = await fetch(origin + "/__studio/mail", {
        method: "POST", headers: { origin: from, "content-type": "application/json" },
        body: JSON.stringify(request), signal: AbortSignal.timeout(8000),
      });
      if (from !== origin) return response.status;
      assert.equal(response.status, 200);
      return response.json();
    }, server);
  } finally { await server.close(); }
}
const draft = { kind: "save", account: "demo-a", revision: 0, recipient: "author@example.test",
  subject: "Offline draft", body: "只保存在隔离的 SQLite 中" };
const stars = (account, action = { kind: "list" }) => ({ kind: "stars", account, action });
const inbox = { kind: "stage", folder: "INBOX", epoch: 1, id: "1", starred: true };
const archive = { ...inbox, folder: "Archive" };
const views = (account, action = { kind: "list" }) => ({ kind: "searchViews", account, action });
const filters = { sender: "Lin", folder: "Archive", start: "2026-12-21", end: "2026-12-21" };
const saveView = { kind: "save", name: "归档", filters };
const reports = new Map([
  ["demo-a", { ...filters, sender: "Lin" }],
  ["demo-g", { ...filters, sender: "Kim", folder: "INBOX" }],
]);

async function checkViewRecovery(call, server) {
  const { requestViews } = await server.ssrLoadModule("/src/mail-view-changes.ts");
  for (const [account, filters] of reports) {
    const submitted = { kind: "save", name: "Reports", filters };
    const requests = [];
    const local = async request => {
      requests.push(request);
      const result = await call(request);
      assert.equal(result.error, undefined);
      // Lose the receipt after SQLite commits. Gmail also loses the first read.
      if (request.action.kind === "save" || (account === "demo-g" && requests.length === 2)) {
        throw Error("mail_storage");
      }
      return result.data;
    };
    const previous = { views: [] };
    let outcome = await requestViews(local, account, previous, submitted, () => true);
    const expected = [views(account, submitted), views(account)];
    if (account === "demo-g") {
      assert.equal(outcome.problem, "unconfirmed");
      outcome = await requestViews(local, account, previous, outcome.submitted, () => true, true);
      expected.push(views(account));
    }
    assert.deepEqual(requests, expected);
    assert.equal(outcome.recovered, true);
    assert.deepEqual(outcome.result.views, [{ id: outcome.result.selected, name: "Reports", filters }]);
  }
}
try {
  let saved, cancellation, viewId, deletedId;
  await session(async call => {
    assert.equal(await call(draft, "https://example.invalid"), 403);
    assert.equal((await call({ kind: "accounts" })).data.length, 2);
    saved = (await call(draft)).data;
    assert.equal(saved.revision, 1);
    assert.equal((await call({ kind: "send" })).error, "mail_invalid");
    assert.equal((await call({ ...draft, scope: "other" })).error, "mail_invalid");
    assert.equal((await call({ kind: "writeFolderRefresh", minutes: 5 })).data.minutes, 5);
    for (const action of [inbox, archive]) {
      assert.ok((await call(stars("demo-a", action))).data.revision);
    }
    assert.deepEqual((await call(stars("demo-g"))).data, []);
    assert.ok((await call(stars("demo-g", { ...inbox, folder: "", epoch: 0 }))).data.revision);
    viewId = (await call(views("demo-a", saveView))).data.selected;
    assert.ok(viewId);
    assert.equal((await call(views("demo-a", saveView))).error, "mail_view_duplicate");
    assert.equal((await call(views("demo-a", { ...saveView, filters: { ...filters, query: "excluded" } }))).error, "mail_invalid");
    assert.deepEqual((await call(views("demo-g"))).data.views, []);
    assert.equal((await call(views("demo-g", { kind: "delete", id: viewId }))).error, "mail_view_missing");
  });
  await session(async (call, server) => {
    const { withSamples } = await server.ssrLoadModule("/dev/fixtures.ts");
    const local = withSamples(async request => (await call(request)).data);
    const { views: savedViews, supportsExpectedName } = await local(views("demo-a"));
    assert.equal(supportsExpectedName, true);
    assert.deepEqual(savedViews, [{ id: viewId, name: saveView.name, filters }]);
    const run = () => local({ kind: "filteredSearch", account: "demo-a", filters: savedViews[0].filters, query: "", offset: 0 });
    assert.deepEqual((await run()).items.map(row => row.subject), ["Archived note"]);
    const renamed = await local(views("demo-a", { kind: "rename", id: viewId, name: "Archive", expectedName: saveView.name }));
    assert.equal(renamed.selected, viewId);
    assert.equal(renamed.views[0].name, "Archive");
    for (const action of [{ kind: "rename", name: "Another name" }, { kind: "delete" }]) {
      const stale = { ...action, id: viewId, expectedName: saveView.name };
      assert.equal((await call(views("demo-a", stale))).error, "mail_view_changed");
      assert.equal((await call(views("demo-g", stale))).error, "mail_view_missing");
    }
    assert.deepEqual((await local(views("demo-a"))).views, renamed.views);
    const remove = { kind: "delete", id: viewId, expectedName: "Archive" };
    assert.deepEqual((await local(views("demo-a", remove))).views, []);
    assert.equal((await call(views("demo-a", remove))).error, "mail_view_missing");
    assert.deepEqual((await run()).items.map(row => row.subject), ["Archived note"]);
    const search = (account, pending = false) => local({ kind: "starredSearch", account, pending, offset: 0 })
      .then(page => page.items.map(row => [row.folder, row.starred]));
    assert.deepEqual(await search("demo-a"), [["INBOX", true], ["Archive", true]]);
    assert.deepEqual(await search("demo-g"), [["INBOX", true]]);
    cancellation = (await call(stars("demo-a", { ...archive, starred: false }))).data;
    assert.ok(cancellation.revision);
    assert.deepEqual(await search("demo-a"), [["INBOX", true]]);
    assert.deepEqual(await search("demo-a", true), [["INBOX", true], ["Archive", false]]);
    assert.equal((await call(stars("demo-a", { kind: "confirm", ...cancellation }))).error, "mail_invalid");
    const list = account => call({ kind: "drafts", account }).then(r => r.data);
    assert.equal((await list("demo-a"))[0].body, draft.body);
    assert.deepEqual(await list("demo-g"), []);
    assert.equal((await call({ kind: "readFolderRefresh" })).data.minutes, 5);
    const edit = { ...draft, ...saved, body: "Updated" };
    assert.equal((await call(edit)).data.revision, 2);
    assert.equal((await call(edit)).error, "mail_conflict");
    assert.equal((await call({ kind: "delete", account: "demo-a", id: saved.id, revision: 2 })).data, null);
    assert.deepEqual(await list("demo-a"), []);
  });
  await session(async (call, server) => {
    assert.deepEqual((await call(views("demo-a"))).data.views, []);
    console.log("Verified isolated saved searches, restart, reuse, rename and deletion");
    const pending = (await call(stars("demo-a"))).data;
    assert.equal(pending.length, 2);
    assert.deepEqual(pending.find(row => row.folder === "Archive"),
      { id: "1", folder: "Archive", epoch: 1, starred: false, revision: cancellation.revision });
    console.log("Verified offline stars across accounts, folders and restarts, including pending removal");
    deletedId = await reviewDrafts(server, call, directory);
    await checkViewRecovery(call, server);
  });
  await session(async call => {
    for (const [account, filters] of reports) {
      const rows = (await call(views(account))).data.views;
      assert.deepEqual(rows.map(({ name, filters }) => ({ name, filters })), [{ name: "Reports", filters }]);
    }
    console.log("Verified one saved view per account after lost receipts, read-only retry and restart");
    const drafts = async account => (await call({ kind: "drafts", account })).data;
    const gmail = await drafts("demo-g");
    assert.ok(deletedId && !gmail.some(row => row.id === deletedId));
    const copies = gmail.filter(row => row.subject === "Edited before deletion");
    assert.equal(copies.length, 1);
    assert.equal(copies[0].body, "Later edits after");
    assert.equal(copies[0].revision, 1);
    assert.deepEqual(copies[0].attachments, []);
    console.log("Verified read-only deletion checks and a text-only copy after restart");
    const retained = gmail.filter(row => row.subject === "Window B");
    assert.equal(retained.length, 1);
    assert.deepEqual(retained[0].attachments.map(file => file.name), ["review.txt"]);
    console.log("Verified attachment deletion warning, cancellation and the surviving duplicate after restart");
    const rows = gmail.filter(row => row.subject === "Keyboard draft");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].recipient, "editor@example.test");
    assert.equal(rows[0].revision, 2);
    assert.equal(rows[0].body, "保存在本机的第二版");
    assert.deepEqual(await drafts("demo-a"), []);
    const recovered = gmail.filter(row => row.subject === "Lost receipt");
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].revision, 3);
    assert.equal(recovered[0].body, "Third version");
    console.log("Verified lost create and update responses, read-only checks and a single third revision after restart");
    console.log("Verified Ctrl+S and Meta+S, repeated keys, unsaved warning, account isolation and SQLite restart");
  });
  console.log("Verified isolated SQLite drafts, restart, conflict, preferences and offline restrictions");
  await reviewSampleDrafts(session, directory);
  await reviewSampleDraftFile(session, directory);
  await reviewSampleRead(session);
  await reviewNativeStars(session);
} finally {
  rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
}
