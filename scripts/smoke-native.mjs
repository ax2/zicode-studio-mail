import { reviewDrafts } from "./review-native-drafts.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

const directory = mkdtempSync(join(tmpdir(), "studio-mail-"));
process.env.STUDIO_MAIL_DEV_DIR = directory;
async function session(check) {
  const server = await createServer({ mode: "native", optimizeDeps: { noDiscovery: true, include: [] }, server: { port: 0 } });
  try {
    await server.listen();
    const origin = server.resolvedUrls.local[0].replace(/\/$/, "");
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
try {
  let saved;
  await session(async call => {
    assert.equal(await call(draft, "https://example.invalid"), 403);
    assert.equal((await call({ kind: "accounts" })).data.length, 2);
    saved = (await call(draft)).data;
    assert.equal(saved.revision, 1);
    assert.equal((await call({ kind: "send" })).error, "mail_invalid");
    assert.equal((await call({ ...draft, scope: "other" })).error, "mail_invalid");
    assert.equal((await call({ kind: "writeFolderRefresh", minutes: 5 })).data.minutes, 5);
  });
  await session(async call => {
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
  await session((call, server) => reviewDrafts(server, call, directory));
  console.log("Verified isolated SQLite drafts, restart, conflict, preferences and offline restrictions");
} finally {
  rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
}
