import { expect, it } from "vitest";
import { InvalidSearchPage, searchPage } from "./mail-search-page";

const editor = { id: "first", address: "editor@example.test", provider: "alibaba" };
const writer = { id: "second", address: "writer@example.test", provider: "gmail" };
const accounts = [editor, writer];
const inbox = { ...editor, account: editor.id, id: "42", folder: "INBOX", epoch: 7, sender: "Sam", subject: "News" };
const archive = { ...inbox, folder: "Archive" };
const peer = { ...writer, account: writer.id, id: "42", epoch: null, sender: "Lin", subject: "Newsletter" };
const page = (...items: unknown[]) => ({ items, more: false });

it.each([
  null, [], {}, { items: {} }, { items: [], more: "false" }, { more: false }, { items: [], more: true },
  { ...page(inbox), account: editor.id, accountId: writer.id }, { ...page(inbox), account: null },
  page(inbox, null), page(inbox, peer), page(inbox, { ...inbox, folder: null }),
])("refuses an invalid or mixed response as a whole (%#)", response => {
  expect(() => searchPage(response, accounts, editor.id, "")).toThrow(InvalidSearchPage);
});

it.each([
  { subject: {} }, { sender: [] }, { address: writer.address }, { accountId: null }, { accountId: writer.id },
  { provider: writer.provider }, { account: "retired" }, { folder: " " }, { folder: 3 }, { starred: 1 },
  { unread: "false" }, { hasAttachment: {} }, { id: "" }, { id: 3 }, { id: "0042" }, { id: "4e1" },
  { id: "0" }, { id: "4294967296" }, { epoch: null }, { epoch: 0 }, { epoch: 1.5 }, { epoch: "7" },
])("rejects unusable or inconsistent metadata in a later row (%#)", patch => {
  expect(() => searchPage(page(inbox, { ...archive, ...patch }), accounts, "", "")).toThrow(InvalidSearchPage);
});

it("uses the IMAP folder and generation, including the legacy inbox default", () => {
  const legacy = { ...inbox, folder: undefined };
  expect(searchPage(page(legacy), accounts, editor.id, "INBOX").items).toEqual([legacy]);
  expect(() => searchPage(page(legacy), accounts, editor.id, "Archive")).toThrow(InvalidSearchPage);
  expect(() => searchPage(page(archive), accounts, editor.id, "INBOX")).toThrow(InvalidSearchPage);
  const all = [inbox, archive, { ...inbox, epoch: 8 }, peer];
  expect(searchPage(page(...all), accounts, "", "").items).toEqual(all);
});

it("accepts Gmail's opaque message ID without a label, but rejects explicit conflicts or duplicate identities", () => {
  const legacy = { id: "opaque-7", account: writer.id, address: writer.address, provider: writer.provider, subject: "", sender: "" };
  expect(searchPage(page(legacy), accounts, writer.id, "Label_7").items).toEqual([{ ...legacy, epoch: null }]);
  const labeled = { ...peer, accountId: writer.id, folder: "Label_7", epoch: 1 };
  expect(searchPage(page(labeled), accounts, writer.id, "Label_7").items).toEqual([labeled]);
  expect(() => searchPage(page(labeled), accounts, writer.id, "Archive")).toThrow(InvalidSearchPage);
  expect(() => searchPage(page(peer, labeled), accounts, "", "")).toThrow(InvalidSearchPage);
});

it("keeps same-named accounts separate and allows empty matches and optional flags", () => {
  const twin = { ...editor, id: "twin" };
  const copy = { ...inbox, account: twin.id, unread: undefined, hasAttachment: true, starred: false };
  expect(searchPage(page(copy, inbox), [editor, twin], "", "").items).toEqual([copy, inbox]);
  expect(() => searchPage(page(copy), [editor, twin], editor.id, "")).toThrow(InvalidSearchPage);
  expect(searchPage({ ...page(), account: editor.id, accountId: editor.id }, accounts, editor.id, "")).toEqual(page());
});

it("normalizes the local Gmail star key without accepting incomplete IMAP keys", () => {
  const star = { ...peer, folder: "", epoch: 0, starred: true };
  const input = page(star);
  expect(searchPage(input, accounts, writer.id, "").items).toEqual([{ ...star, folder: null, epoch: null }]);
  expect(star.folder).toBe("");
  expect(star.epoch).toBe(0);
  expect(() => searchPage(page({ ...inbox, folder: "", epoch: 0 }), accounts, editor.id, "")).toThrow(InvalidSearchPage);
});
