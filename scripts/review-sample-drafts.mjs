import assert from "node:assert/strict";
import { reviewMixedAttachments } from "./review-sample-draft-file.mjs";

// Exercise the same offline adapters that the dev entry point connects to SQLite.
export async function reviewSampleDrafts(session, directory) {
  const expected = new Map();
  await session(async (call, server) => {
    const { provider } = await server.ssrLoadModule("/dev/fixtures.ts");
    const local = async request => {
      const result = await call(request);
      if (result.error) throw Error(result.error);
      return result.data;
    };
    const imap = provider(false, local);
    const gmail = provider(true, local);
    const archived = { accountId: "demo-a", folder: "Archive", uid: 1, uidValidity: 1 };
    const inbox = { accountId: "demo-g", id: "2" };
    await assert.rejects(imap({ kind: "replyDraft", ...archived, uidValidity: 2 }), /mail_cache_empty/);
    for (const [invoke, source, subject, sender, quote] of [
      [imap, archived, "Archived note", "Lin@example.test", "> This archived note shares a UID"],
      [gmail, inbox, "设计评审安排", "Jun@example.test", "> 本周五下午三点讨论邮件阅读体验。"],
    ]) {
      const account = source.accountId;
      const reply = await invoke({ kind: "replyDraft", ...source });
      const forward = await invoke({ kind: "forwardDraft", ...source });
      assert.equal(reply.recipient, sender);
      assert.equal(reply.subject, "Re: " + subject);
      assert.equal(reply.body, "");
      assert.equal(forward.recipient, "");
      assert.equal(forward.subject, "Fwd: " + subject);
      assert.ok(forward.body.includes(quote));
      assert.notEqual(reply.id, forward.id);
      const { attachments } = await invoke({ kind: "cachedBody", ...source });
      const parts = attachments.map(({ id, selection }) => ({ id, selection }));
      const copy = await invoke({ kind: "forwardWithAttachmentsV1", ...source, parts });
      assert.deepEqual(copy.attachments.map(({ name, size }) => ({ name, size })),
        attachments.map(({ name, size }) => ({ name, size })));
      assert.equal(copy.body, forward.body);
      expected.set(copy.id, { account, draft: copy });
      for (const draft of [reply, forward]) {
        const edit = { ...draft, body: "已核对" + draft.body };
        const saved = await local({ kind: "save", account, ...edit });
        assert.equal(saved.revision, 2);
        expected.set(draft.id, { account, draft: { ...edit, ...saved, attachments: [] } });
      }
    }
  });
  await session(async call => {
    for (const account of ["demo-a", "demo-g"]) {
      const drafts = (await call({ kind: "drafts", account })).data;
      const matches = drafts.filter(row => expected.has(row.id));
      assert.equal(matches.length, 3);
      for (const row of matches) assert.deepEqual({ account, draft: row }, expected.get(row.id));
      await reviewMixedAttachments(call, directory, account, matches.find(row => row.attachments.length));
    }
  });
  console.log("Verified offline sample replies and quoted forwards, edits, account isolation and restart");
}
