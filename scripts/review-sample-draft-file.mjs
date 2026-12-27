import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const content = readFileSync(new URL("../dev/sample-note.txt", import.meta.url));
const metadata = { id: "sample-note-v1", name: "sample-note.txt", size: content.byteLength };

function checkFile(directory, { account, id }, attached) {
  const db = new DatabaseSync(join(directory, "fixture.sqlite3"), { readOnly: true });
  try {
    const rows = db.prepare("SELECT id,name,content FROM draft_attachments WHERE scope='dev' AND account=? AND draft=?")
      .all(account, id);
    assert.equal(rows.length, attached ? 1 : 0);
    if (attached) {
      assert.equal(rows[0].id, metadata.id);
      assert.equal(rows[0].name, metadata.name);
      assert.deepEqual(Buffer.from(rows[0].content), content);
    }
  } finally { db.close(); }
}

export async function reviewSampleDraftFile(session, directory) {
  const drafts = [];
  const change = (draft, revision, action) => ({ ...draft, kind: "sampleDraftAttachment", revision, action });
  const text = { kind: "save", recipient: "", subject: "Fixed sample", body: "本地样例" };
  await session(async call => {
    for (const account of ["demo-a", "demo-g"]) {
      const { id } = (await call({ ...text, account, revision: 0 })).data;
      const draft = { account, id };
      drafts.push(draft);
      const add = change(draft, 1, "add");
      for (const extra of [{ path: "forbidden" }, { content: "forbidden" }, { action: "replace" }]) {
        assert.equal((await call({ ...add, ...extra })).error, "mail_invalid");
      }
      const other = account === "demo-a" ? "demo-g" : "demo-a";
      assert.equal((await call({ ...add, account: other })).error, "mail_conflict");
      assert.deepEqual((await call(add)).data, { changed: true, revision: 2 });
      assert.equal((await call(change(draft, 1, "remove"))).error, "mail_conflict");
      assert.equal((await call(change(draft, 2, "add"))).error, "mail_conflict");
      assert.deepEqual((await call({ ...text, ...draft, revision: 2, body: "保存正文" })).data, { id, revision: 3 });
    }
  });
  await session(async call => {
    for (const draft of drafts) {
      const rows = (await call({ kind: "drafts", account: draft.account })).data;
      const saved = rows.find(row => row.id === draft.id);
      assert.equal(saved.body, "保存正文");
      assert.equal(saved.revision, 3);
      assert.deepEqual(saved.attachments, [metadata]);
      checkFile(directory, draft, true);
      assert.deepEqual((await call(change(draft, 3, "remove"))).data, { changed: true, revision: 4 });
      checkFile(directory, draft, false);
      assert.deepEqual((await call(change(draft, 4, "add"))).data, { changed: true, revision: 5 });
      checkFile(directory, draft, true);
      assert.equal((await call({ kind: "delete", ...draft, revision: 5 })).data, null);
    }
  });
  await session(async call => {
    for (const draft of drafts) {
      const rows = (await call({ kind: "drafts", account: draft.account })).data;
      assert.ok(!rows.some(row => row.id === draft.id));
      checkFile(directory, draft, false);
    }
  });
  console.log("Verified fixed sample bytes, draft revisions, account isolation, restart and deletion");
}
