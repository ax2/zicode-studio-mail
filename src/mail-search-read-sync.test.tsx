import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { setLocale } from "@zicode/studio-sdk";
import { afterEach, expect, it, vi } from "vitest";
import { Mail, type Invoke } from "./index";

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = async (name: string | RegExp) => {
  const control = button(name);
  control.focus();
  await act(async () => { fireEvent.click(control); });
};
const refresh = "Refresh cached results";
const count = () => button(/^Inbox/).getAttribute("aria-description");
const status = (subject: RegExp, unread: boolean) => within(button(subject)).getByText(unread ? "Unread" : "Read");
const navigation = document.createElement("aside");
afterEach(() => { cleanup(); navigation.remove(); });

async function workspace(gmail: boolean) {
  setLocale("en");
  const account = { id: "one", address: "first@example.test", provider: gmail ? "gmail" : "alibaba" };
  const other = { ...account, id: "two", address: "second@example.test" };
  const hit = { account: account.id, address: account.address, provider: account.provider, folder: "INBOX",
    epoch: gmail ? null : 9, id: "7", subject: "Search hit", sender: "Lin", unread: true };
  const otherHit = { ...hit, address: other.address, account: other.id, subject: "Other mailbox", unread: false };
  const search = vi.fn<(r: Record<string, unknown>) => Promise<unknown>>().mockResolvedValue({ items: [hit, otherHit], more: false });
  const invoke = vi.fn(async (r: Record<string, unknown>) => {
    if (r.kind === "accounts") return [account, other];
    if (r.kind === "searchViews") return { views: [] };
    if (r.kind === "search" || r.kind === "filteredSearch" || r.kind === "starredSearch") return search(r);
    return [];
  });
  const messages = [7, 8].map(uid => ({ id: String(uid), uid, subject: "Local " + uid,
    sender: "Lin", from: "Lin", date: "", snippet: "", unread: true }));
  const provider = vi.fn(async (r: Record<string, unknown>) => {
    switch (r.kind) {
      case "status": return { connected: false };
      case "credentialStatus": return { enabled: false, configured: false };
      case "cachedLabels": case "cachedFolders": return [];
      case "cachedBody": return { plainText: "Body on disk", text: "Body on disk" };
      case "cachedPage": return gmail ? { items: messages, nextCursor: null } : { messages, uidValidity: 9, next: null };
      default: throw Error("Unexpected provider request");
    }
  });
  document.body.append(navigation);
  render(<Mail invoke={invoke as Invoke} gmailTransport={provider as Invoke} transport={provider as Invoke} navigationTarget={navigation} />);
  await screen.findByRole("button", { name: /^Local 7/ });
  await waitFor(() => expect(count()).toBe("2 confirmed unread in loaded messages"));
  async function openSearch() {
    await click("Search");
    fireEvent.change(screen.getByLabelText("Search scope"), { target: { value: "" } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Lin" } });
    await click("Search");
    await screen.findByRole("button", { name: /^Search hit/ });
  }
  return { hit, otherHit, search, provider, openSearch };
}

it.each([false, true])("reconciles the loaded folder, open reader and unread filter without extra provider traffic (Gmail %s)", async gmail => {
  const { hit, otherHit, search, provider, openSearch } = await workspace(gmail);
  fireEvent.click(screen.getByRole("checkbox", { name: "Unread only" }));
  await click(/^Local 7/);
  expect(await screen.findByText("Body on disk")).toBeTruthy();
  await openSearch();
  expect(count()).toBe("2 confirmed unread in loaded messages");
  const before = provider.mock.calls.length;
  search.mockResolvedValueOnce({ items: [{ ...hit, unread: false }, otherHit], more: false });
  await click(refresh);
  expect(document.activeElement).toBe(button(refresh));
  expect(status(/^Search hit/, false)).toBeTruthy();
  expect(count()).toBe("1 confirmed unread in loaded messages");
  await click("Close mail search");
  expect(screen.queryByRole("button", { name: /^Local 7/ })).toBeNull();
  expect(status(/^Local 8/, true)).toBeTruthy();
  expect(screen.getByText("Body on disk")).toBeTruthy();
  const article = screen.getByRole("article", { name: "Selected message" });
  expect(within(article).getByText("Read")).toBeTruthy();
  expect(provider.mock.calls).toHaveLength(before);
});

it.each([false, true])("applies page changes in both directions, ignoring late, unknown and unrelated hits (Gmail %s)", async gmail => {
  const { hit, otherHit, search, openSearch, provider } = await workspace(gmail);
  const read = { ...hit, unread: false };
  search.mockResolvedValueOnce({ items: [read], more: true });
  await openSearch();
  expect(count()).toBe("1 confirmed unread in loaded messages");
  const before = provider.mock.calls.length;
  search.mockResolvedValueOnce({ items: [hit], more: false });
  await click("Next");
  expect(count()).toBe("2 confirmed unread in loaded messages");
  const unrelated = [otherHit, { ...read, unread: undefined }, { ...read, id: "9" },
    { ...read, provider: gmail ? "alibaba" : "gmail" }];
  if (!gmail) unrelated.push({ ...read, folder: "Archive" }, { ...read, epoch: 8 });
  search.mockResolvedValueOnce({ items: unrelated, more: false });
  await click(refresh);
  expect(count()).toBe("2 confirmed unread in loaded messages");
  let finish!: (result: unknown) => void;
  search.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.click(button(refresh));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Other query" } });
  await act(async () => { finish({ items: [read], more: false }); });
  expect(count()).toBe("2 confirmed unread in loaded messages");
  await click("Close mail search");
  expect(status(/^Local 7/, true)).toBeTruthy();
  expect(provider.mock.calls).toHaveLength(before);
});
