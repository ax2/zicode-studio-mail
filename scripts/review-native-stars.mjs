import assert from "node:assert/strict";
import { createElement as h } from "react";
import { installMailDom } from "./mail-dom.mjs";

// The smoke fixture already has UID 1 queued in two folders and in Gmail.
// Lose the response only after the native host commits the new choice.
export async function reviewNativeStars(session) {
  const list = async (call, account) => (await call({ kind: "stars", account, action: { kind: "list" } })).data;
  const restore = installMailDom();
  const revisions = new Map();
  let archive;
  try {
    await session(async (call, server) => {
      const { createRoot } = await import("react-dom/client");
      const { configure, fireEvent, waitFor, within } = await import("@testing-library/dom");
      configure({ asyncUtilTimeout: 8000 });
      const { setLocale } = await server.ssrLoadModule("/sdk/dev.ts");
      const { MailStar, MailStars } = await server.ssrLoadModule("/src/MailStars.tsx");
      const { accounts } = await server.ssrLoadModule("/dev/fixtures.ts");
      setLocale("en");
      archive = (await list(call, "demo-a")).find(row => row.folder === "Archive");
      const requests = [];
      let loseRead = false;
      const local = async request => {
        const { account, action } = request;
        requests.push([account, action.kind]);
        const result = await call(request);
        if (result.error) throw Error(result.error);
        if (action.kind === "stage") {
          revisions.set(account, result.data.revision);
          if (account === "demo-g") return { revision: "" };
          loseRead = true;
          throw Error("mail_storage");
        }
        if (loseRead && account === "demo-a" && action.kind === "list") {
          loseRead = false;
          throw Error("mail_storage");
        }
        return result.data;
      };
      const remote = async request => { requests.push(["provider", request.kind]); };
      const inbox = { accountId: "demo-a", uid: 1, uidValidity: 1, folder: "INBOX" };
      const root = createRoot(document.getElementById("mail"));
      const ui = within(document.body);
      const control = (subject, message) => h("div", { "data-testid": subject }, h(MailStar, { subject, message }));
      const button = (slot, name) => within(ui.getByTestId(slot)).getByRole("button", { name });
      try {
        root.render(h(MailStars, { local, accounts, alibaba: remote, gmail: remote },
          control("List", inbox), control("Reader", inbox),
          control("Archive", { ...inbox, folder: "Archive" }),
          control("Gmail", { accountId: "demo-g", id: "1" })));
        const retry = "Star not synced · Retry";
        await waitFor(() => assert.equal(ui.queryAllByText(retry).length, 4));
        assert.deepEqual(requests, [["demo-a", "list"], ["demo-g", "list"]]);
        requests.length = 0;
        fireEvent.click(button("Reader", "Remove star"));
        await waitFor(() => assert.equal(ui.queryAllByText("Check local star").length, 2));
        assert.equal(ui.getAllByText(retry).length, 2);
        assert(button("List", "Remove star").disabled);
        assert(!button("Archive", "Star message").disabled);
        // Gmail can still cancel and re-star while the IMAP choice is unknown.
        fireEvent.click(button("Gmail", "Remove star"));
        await waitFor(() => assert(!button("Gmail", "Star message").disabled));
        const cancelled = revisions.get("demo-g");
        fireEvent.click(button("Gmail", "Star message"));
        await waitFor(() => assert(!button("Gmail", "Remove star").disabled));
        assert.notEqual(revisions.get("demo-g"), cancelled);
        fireEvent.click(button("List", "Check local star"));
        await waitFor(() => assert.equal(ui.queryAllByText(retry).length, 4));
        for (const slot of ["List", "Reader", "Archive"]) {
          assert.equal(button(slot, "Star message").getAttribute("aria-pressed"), "false");
        }
        assert.equal(button("Gmail", "Remove star").getAttribute("aria-pressed"), "true");
        assert.deepEqual(requests, [["demo-a", "stage"], ["demo-a", "list"],
          ["demo-g", "stage"], ["demo-g", "list"],
          ["demo-g", "stage"], ["demo-g", "list"], ["demo-a", "list"]]);
      } finally {
        root.unmount();
      }
    });
  } finally {
    await restore();
  }
  await session(async call => {
    const imap = await list(call, "demo-a");
    assert.equal(imap.length, 2);
    assert.deepEqual(imap.find(row => row.folder === "Archive"), archive);
    assert.deepEqual(imap.find(row => row.folder === "INBOX"),
      { folder: "INBOX", epoch: 1, id: "1", starred: false, revision: revisions.get("demo-a") });
    assert.deepEqual(await list(call, "demo-g"),
      [{ folder: "", epoch: 0, id: "1", starred: true, revision: revisions.get("demo-g") }]);
  });
  console.log("Verified lost star receipts, read-only recovery and exact SQLite revisions after restart");
}
