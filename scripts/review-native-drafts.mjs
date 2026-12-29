import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { installMailDom } from "./mail-dom.mjs";

// Run against the real dev host and its temporary SQLite file. Only the provider
// is test-controlled. The normal offline app never gets a send-capable transport.
export async function reviewDrafts(server, call, directory, deliver) {
  const restore = installMailDom();
  let app;
  try {
    const { configure, fireEvent, within, waitFor } = await import("@testing-library/dom");
    const screen = within(document.body);
    configure({ asyncUtilTimeout: 8000 });
    const { setupMailApp } = await server.ssrLoadModule("/src/index.tsx");
    const { withSamples, provider } = await server.ssrLoadModule("/dev/fixtures.ts");
    const { setLocale } = await server.ssrLoadModule("/sdk/dev.ts");
    setLocale("en");
    let writes = 0;
    let loseReceipt = false;
    const deletions = [];
    let loseDeletion;
    let checks;
    const local = async request => {
      if (request.kind === "save") writes++;
      checks?.push(request);
      if (request.kind === "delete") {
        deletions.push(request);
        if (loseDeletion === "before") throw Error("mail_storage");
      }
      const result = await call(request);
      if (result.error) throw Error(result.error);
      if (request.kind === "delete" && loseDeletion === "after") return undefined;
      if (request.kind === "save" && loseReceipt) {
        loseReceipt = false;
        return null;
      }
      return result.data;
    };
    const account = "demo-g";
    const savedDrafts = () => local({ kind: "drafts", account });
    const samples = provider(true);
    const submissions = [];
    const gmail = async request => {
      if (request.kind === "status") return { connected: true, read: false, modify: false, send: true };
      if (request.kind === "delivery") return deliver ? deliver(request) : null;
      if (request.kind !== "send") return samples(request);
      submissions.push(request);
      const saved = (await savedDrafts()).find(row => row.id === request.draftId);
      assert(saved, "submission requires an existing native draft");
      assert.equal(saved.recipient, "receiver@example.test");
      assert.deepEqual(request, { kind: "send", confirmed: true, accountId: account,
        draftId: saved.id, revision: saved.revision });
      return deliver ? deliver(request) : { status: "accepted" };
    };
    await local({ kind: "setDefaultAccount", account });
    const attachment = await local({ kind: "save", account, recipient: "receiver@example.test",
      subject: "With file", body: "Please see attached.", revision: 0 });
    const db = new DatabaseSync(join(directory, "fixture.sqlite3"));
    try {
      db.prepare("INSERT INTO draft_attachments VALUES ('dev', ?, ?, 'fixture', 'review.txt', ?)")
        .run(account, attachment.id, Buffer.from("test file"));
    } finally { db.close(); }

    app = setupMailApp(withSamples(local), provider(false), gmail);
    app.renderNavigation(document.getElementById("nav"));
    app.renderContent(document.getElementById("mail"));
    const click = async name => {
      const button = await screen.findByRole("button", { name });
      await waitFor(() => assert(!button.matches(":disabled")));
      fireEvent.click(button);
    };
    const input = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const cases = [
      ["Chinese", "请查收附件。", true],
      ["English", "Attached is the report.", true],
      ["Re: Attachment", "OK\n> Attached is the report.", false],
      ["With file", "Please see attached.", false],
    ];
    for (const [subject, body, reminder] of cases) {
      await click("New");
      await waitFor(() => {
        const editor = screen.getByLabelText("Message body");
        assert.equal(editor.value, "");
        assert(!editor.matches(":disabled"));
        assert.equal(screen.getByLabelText("Mail subject").value, "");
      });
      if (subject === "With file") await click(subject);
      else {
        input("Recipient", "receiver@example.test");
        input("Mail subject", subject);
        input("Message body", body);
        await click("Save draft");
      }
      await waitFor(() => assert.equal(screen.getByLabelText("Message body").value, body));
      const before = submissions.length;
      await click("Review before sending");
      if (reminder) {
        await click("Return to editing");
        assert.equal(document.activeElement, screen.getByLabelText("Message body"));
        assert.equal(screen.getByLabelText("Message body").value, body);
        assert.equal(submissions.length, before);
        await click("Review before sending");
      } else {
        await screen.findByText("Confirm and send email");
        assert(!document.querySelector(".mail-attachment-reminder"));
        if (subject === "With file") assert(document.querySelector(".mail-send-review ul").textContent.includes("review.txt"));
      }
      await click("Cancel");
      assert.equal(submissions.length, before);
      if (!reminder) continue;
      await click("Review before sending");
      const confirm = await screen.findByText("Send without attachments");
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      await screen.findByText("The mail server accepted this message.");
      assert.equal(submissions.length, before + 1);
      assert.equal((await savedDrafts()).find(row => row.id === submissions.at(-1).draftId).body, body);
    }
    assert.equal(submissions.length, 2);
    assert.notEqual(submissions[0].draftId, submissions[1].draftId);
    assert.deepEqual((await savedDrafts()).map(row => row.subject).sort(), cases.map(([subject]) => subject).sort());
    console.log("Verified saved Chinese and English drafts, quotes, attachment, cancel, return and single confirmation");

    // A second writer updates the same SQLite row after the composer opened it.
    input("Mail subject", "Window A");
    input("Message body", "我的本地修改");
    const other = await local({ kind: "save", account, ...attachment, recipient: "receiver@example.test",
      subject: "Window B", body: "Saved in another window" });
    await click("Save draft");
    await click("Save as a new draft");
    await screen.findByText("Saved as a new draft. The original was left unchanged.");
    await waitFor(() => assert(!screen.getByRole("button", { name: "Window B" }).matches(":disabled")));
    assert.equal(screen.getByLabelText("Message body").value, "我的本地修改");
    assert.equal(submissions.length, 2);
    const drafts = await savedDrafts();
    assert.equal(drafts.length, cases.length + 1);
    const original = drafts.find(row => row.id === attachment.id);
    const copy = drafts.find(row => row.subject === "Window A");
    assert.equal(original.revision, other.revision);
    assert.equal(original.body, "Saved in another window");
    assert.equal(original.attachments[0].name, "review.txt");
    assert.notEqual(copy.id, original.id);
    assert.equal(copy.revision, 1);
    assert.equal(copy.recipient, "receiver@example.test");
    assert.equal(copy.body, "我的本地修改");
    assert.deepEqual(copy.attachments, []);
    console.log("Verified conflict recovery in SQLite without copying attachments or overwriting the original");

    await click("New");
    const editor = screen.getByLabelText("Message body");
    await waitFor(() => assert.equal(editor.value, ""));
    input("Recipient", "editor@example.test");
    input("Mail subject", "Keyboard draft");
    const before = writes;
    const canLeave = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    for (const [revision, body, key] of [
      [1, "First version", { key: "s", ctrlKey: true }],
      [2, "保存在本机的第二版", { key: "s", metaKey: true }],
    ]) {
      input("Message body", body);
      await waitFor(() => assert.equal(canLeave(), false));
      editor.focus();
      assert.equal(fireEvent.keyDown(editor, key), false);
      fireEvent.keyDown(editor, { ...key, repeat: true });
      fireEvent.keyDown(editor, key);
      await waitFor(() => {
        assert.equal(canLeave(), true);
        assert(!editor.matches(":disabled"));
        assert(screen.getByText("Draft saved locally."));
      });
      assert.equal(document.activeElement, editor);
      fireEvent.keyDown(editor, key);
      assert.equal(writes, before + revision);
      const matches = (await savedDrafts()).filter(row => row.subject === "Keyboard draft");
      assert.equal(matches.length, 1);
      assert.equal(matches[0].revision, revision);
      assert.equal(matches[0].body, body);
      assert.equal(submissions.length, 2);
    }

    // Drop only the response, after SQLite has committed a new draft.
    await click("New");
    await waitFor(() => assert.equal(editor.value, ""));
    input("Mail subject", "Lost receipt");
    input("Message body", "First submission");
    loseReceipt = true;
    const start = writes;
    editor.focus();
    fireEvent.keyDown(editor, { key: "s", ctrlKey: true });
    await screen.findByRole("button", { name: "Open matching draft" });
    assert.equal(document.activeElement, editor);
    input("Message body", "Later edits");
    assert.equal(fireEvent.keyDown(editor, { key: "s", metaKey: true }), false);
    await click("Use matching draft and keep edits");
    await waitFor(() => assert(!screen.getByRole("button", { name: "Save draft" }).matches(":disabled")));
    assert.equal(editor.value, "Later edits");
    assert.equal(canLeave(), false);
    assert.equal(writes, start + 1);

    // Lose the update response on the same draft. Checking revision 2 must
    // neither replay that write nor discard the newer text in the editor.
    loseReceipt = true;
    editor.focus();
    fireEvent.keyDown(editor, { key: "s", ctrlKey: true });
    await screen.findByRole("button", { name: "Check saved version" });
    assert.equal(document.activeElement, editor);
    input("Message body", "Third version");
    await click("Check saved version");
    await screen.findByText("The last update was saved. Your later edits still need saving.");
    assert.equal(editor.value, "Third version");
    assert.equal(canLeave(), false);
    assert.equal(writes, start + 2);
    const stored = (await savedDrafts()).find(row => row.subject === "Lost receipt");
    assert.equal(stored.revision, 2);
    assert.equal(stored.body, "Later edits");
    editor.focus();
    fireEvent.keyDown(editor, { key: "s", metaKey: true });
    await waitFor(() => assert.equal(canLeave(), true));
    assert.equal(writes, start + 3);
    assert.equal(submissions.length, 2);

    // Distinguish a second copy of Window B by filename, then verify the
    // warning and the exact SQLite row affected by a confirmed deletion.
    const target = await local({ kind: "save", account, revision: 0, subject: original.subject,
      recipient: original.recipient, body: original.body });
    const files = new DatabaseSync(join(directory, "fixture.sqlite3"));
    try {
      const insert = files.prepare("INSERT INTO draft_attachments VALUES ('dev', ?, ?, ?, 'extra.txt', ?)");
      for (const id of ["left", "right"]) insert.run(account, target.id, id, Buffer.from("sample"));
    } finally { files.close(); }
    await click("Reload drafts");
    const number = target.id < original.id ? "Draft 1 of 2" : "Draft 2 of 2";
    const row = "Window B · " + number;
    await screen.findByRole("button", { name: row, description: /2 attachments/ });
    input("Search local drafts", "extra.txt");
    await click(row);
    const warning = "Also deletes 2 attachments.";
    await screen.findByRole("button", { name: "Delete draft", description: warning });
    const prompts = [];
    window.confirm = message => {
      prompts.push(message);
      return prompts.length === 2;
    };
    await click("Delete draft");
    await waitFor(() => assert(!screen.getByRole("button", { name: "Delete draft" }).matches(":disabled")));
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].includes(number) && prompts[0].includes(warning));
    assert.ok(!prompts[0].includes("extra.txt") && !prompts[0].includes(target.id));
    assert.deepEqual(deletions, []);
    assert.equal((await savedDrafts()).find(item => item.id === target.id).attachments.length, 2);
    await click("Delete draft");
    await screen.findByText("No matching drafts.");
    assert.deepEqual(prompts, [prompts[0], prompts[0]]);
    assert.deepEqual(deletions, [{ kind: "delete", account, id: target.id, revision: target.revision }]);
    assert.deepEqual((await savedDrafts()).find(item => item.id === original.id), original);

    // Run both outcomes of a lost delete receipt against a real attached draft.
    const sample = await provider(true, local)({ kind: "forwardWithAttachmentsV1", accountId: account,
      id: "2", parts: [{ id: 0, selection: "writer-review" }] });
    input("Search local drafts", "");
    await click("Reload drafts");
    await click(sample.subject);
    await waitFor(() => assert.equal(editor.value, sample.body));
    input("Mail subject", "Edited before deletion");
    const beforeChecks = writes;
    window.confirm = message => {
      assert.match(message, /Delete this local draft/);
      return true;
    };
    for (const stage of ["before", "after"]) {
      loseDeletion = stage;
      await click("Delete draft");
      await screen.findByRole("button", { name: "Check original draft" });
      input("Message body", "Later edits " + stage);
      checks = [];
      await click("Check original draft");
      await screen.findByText(stage === "before" ? /original draft is still there.*unsaved/i : /original draft was not found/i);
      assert.deepEqual(checks, [{ kind: "drafts", account }]);
      checks = undefined;
      assert.equal(screen.getByLabelText("Mail subject").value, "Edited before deletion");
      assert.equal(editor.value, "Later edits " + stage);
      assert.equal(canLeave(), false);
      assert.equal(writes, beforeChecks);
      assert.equal(submissions.length, 2);
      assert.deepEqual((await savedDrafts()).find(row => row.id === sample.id), stage === "before" ? sample : undefined);
    }
    assert.deepEqual(deletions.slice(1), Array(2).fill({ kind: "delete", account, id: sample.id, revision: 1 }));
    await click("Save as a new draft");
    await screen.findByText("Saved as a new draft.");
    assert.equal(writes, beforeChecks + 1);
    return sample.id;
  } finally {
    app?.destroy();
    await restore();
  }
}
