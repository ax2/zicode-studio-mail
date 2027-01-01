import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Draft, type Invoke } from "../src";
import { accounts, provider, withSamples } from "./fixtures";
import { memoryMail } from "./memory";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const read = () => within(screen.getByRole("article", { name: "Cached message" }));
const open = async (name: RegExp) => fireEvent.click(await screen.findByRole("button", { name }));
const subject = () => screen.getByLabelText<HTMLInputElement>("Mail subject");
const button = (name: string) => read().getByRole("button", { name });
const forward = () => read().findByRole("button", { name: "Forward email" });

async function setup(query: string, intercept?: (req: Record<string, unknown>, next: Invoke) => Promise<unknown>) {
  setLocale("en");
  const local = memoryMail();
  const requests: Record<string, unknown>[] = [];
  const transport = (gmail: boolean) => {
    const next = provider(gmail, local);
    return (async (req: Record<string, unknown>) => {
      requests.push(req);
      return intercept ? intercept(req, next) : next(req);
    }) as Invoke;
  };
  render(<Mail isolated invoke={withSamples(local)} transport={transport(false)} gmailTransport={transport(true)} />);
  fireEvent.change(await screen.findByLabelText("Search scope"), { target: { value: "" } });
  fireEvent.change(screen.getByRole("searchbox", { name: "Search cached mail" }), { target: { value: query } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  const list = (account: string) => local<Draft[]>({ kind: "drafts", account });
  return { requests, list };
}

it("copies the two selected source parts to a forward and keeps them through an edit", async () => {
  const { requests, list } = await setup("Editorial");
  await open(/^Editorial calendar.*editor@/);
  const create = await forward();
  fireEvent.click(read().getByLabelText("Include attachments (2)"));
  await act(async () => { fireEvent.click(create); });
  expect(requests.filter(row => row.kind === "forwardWithAttachmentsV1")).toEqual([
    { kind: "forwardWithAttachmentsV1", accountId: "demo-a", uid: 1, uidValidity: 1,
      folder: "INBOX", parts: [{ id: 0, selection: "editor-outline" }, { id: 1, selection: "editor-checklist" }] },
  ]);
  expect(screen.queryByText(/checklist.txt \(/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Draft attachments (2)" }));
  expect(screen.getByText(/checklist.txt \(/)).toBeTruthy();
  fireEvent.change(subject(), { target: { value: "Updated" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save draft" })); });
  const [saved] = await list("demo-a");
  expect(saved.revision).toBe(2);
  expect(saved.attachments?.map(file => file.name)).toEqual(["outline.txt", "checklist.txt"]);
  expect(await list("demo-g")).toEqual([]);
});

it.each([
  { name: /^设计评审安排.*writer@/, query: "设计", title: "设计评审安排", quote: "> 本周五",
    message: { accountId: "demo-g", id: "2" } },
  { name: /^Archived note.*editor@/, query: "Archived", title: "Archived note", quote: "> This archived note",
    message: { accountId: "demo-a", folder: "Archive", uidValidity: 1, uid: 1 } },
])("forwards $title exactly once from its cached search result", async ({ name, query, title, quote, message }) => {
  const { requests, list } = await setup(query);
  await open(name);
  const create = await forward();
  expect(read().queryByText(/The forward draft quotes/)).toBeNull();
  expect(read().getByLabelText("Include attachments (1)")).toHaveProperty("checked", false);
  fireEvent.change(subject(), { target: { value: "Unsaved message" } });
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  await act(async () => { fireEvent.click(create); });
  expect(subject().value).toBe("Unsaved message");
  expect(await list(message.accountId)).toEqual([]);
  await act(async () => {
    fireEvent.click(create);
    fireEvent.click(create);
    fireEvent.click(button("Reply to email"));
  });
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(requests.filter(r => ["forwardDraft", "replyDraft", "read", "send"].includes(String(r.kind))))
    .toEqual([{ kind: "forwardDraft", ...message }]);
  expect(subject().value).toBe("Fwd: " + title);
  const [draft] = await list(message.accountId);
  expect(draft.recipient).toBe("");
  expect(draft.body).toContain(quote);
  expect(draft.attachments).toBeUndefined();
  expect(screen.getByLabelText<HTMLTextAreaElement>("Message body").value).toBe(draft.body);
  expect(await list(accounts.find(row => row.id !== message.accountId)!.id)).toEqual([]);
});

it.each([null, { plainText: "   ", html: "<p>Only HTML</p>" }])("keeps reply without offering an empty forward", async body => {
  const { requests } = await setup("设计", (req, next) => req.kind === "cachedBody" ? Promise.resolve(body) : next(req));
  await open(/^设计评审安排.*writer@/);
  await read().findByRole("button", { name: "Reply to email" });
  expect(read().queryByRole("button", { name: "Forward email" })).toBeNull();
  expect(requests.some(r => r.kind === "read" || r.kind === "forwardDraft")).toBe(false);
});

it("shows a forward-specific stale result and permits an explicit retry without remote reads", async () => {
  let fail = true;
  const { list, requests } = await setup("Archived", async (req, next) => {
    if (fail && req.kind === "forwardDraft") throw Error("mail_inbox_changed");
    return next(req);
  });
  await open(/^Archived note.*editor@/);
  fireEvent.click(await forward());
  expect((await read().findByRole("alert")).textContent)
    .toBe("This cached message is unavailable. Search again before forwarding.");
  expect(await list("demo-a")).toEqual([]);
  expect(read().queryByRole("button", { name: "Refresh message to reply" })).toBeNull();
  fail = false;
  await act(async () => { fireEvent.click(button("Forward email")); });
  expect(subject().value).toBe("Fwd: Archived note");
  expect(requests.some(r => r.kind === "read")).toBe(false);
});

it.each(["saved", "rejected"])("ignores a late %s forward after another account's matching result is selected", async outcome => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  let started!: () => void;
  const writing = new Promise<void>(resolve => { started = resolve; });
  const { list, requests } = await setup("设计", async (req, next) => {
    if (req.kind === "forwardDraft") {
      started();
      await pending;
      if (outcome === "rejected") throw Error("mail_cache_empty");
    }
    return next(req);
  });
  await open(/^设计评审安排.*writer@/);
  fireEvent.click(await forward());
  await act(async () => { await writing; });
  expect(button("Reply to email").matches(":disabled")).toBe(true);
  await open(/^设计评审安排.*editor@/);
  await read().findByText(/Jun@example.test · editor@/);
  await act(async () => { finish(); });
  expect(read().queryByRole("alert")).toBeNull();
  expect(read().getByText(/Jun@example.test · editor@/)).toBeTruthy();
  expect(subject().value).toBe("");
  expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("demo-a");
  expect(await list("demo-a")).toEqual([]);
  expect(await list("demo-g")).toHaveLength(outcome === "saved" ? 1 : 0);
  expect(requests.filter(r => r.kind === "forwardDraft")).toHaveLength(1);
});

it("does not start forwarding if the user switches messages during discard confirmation", async () => {
  const { requests } = await setup("设计");
  await open(/^设计评审安排.*writer@/);
  const create = await forward();
  fireEvent.change(subject(), { target: { value: "Keep my changes" } });
  let answer!: (choice: boolean) => void;
  const pending = new Promise<boolean>(resolve => { answer = resolve; });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(pending as unknown as boolean);
  fireEvent.click(create);
  expect(confirm).toHaveBeenCalledOnce();
  await open(/^设计评审安排.*editor@/);
  await act(async () => { answer(true); });
  expect(requests.some(r => r.kind === "forwardDraft")).toBe(false);
  expect(subject().value).toBe("Keep my changes");
});

it.each(["account", "unexpected files"])("keeps the previous account and edits on a mismatched %s result", async mode => {
  const { list, requests } = await setup("设计", async (req, next) => {
    const result = await next<Draft>(req);
    if (req.kind === "forwardWithAttachmentsV1") return { ...result, account: "demo-a" };
    if (req.kind === "forwardDraft") return { ...result, attachments: [{ id: "extra", name: "extra.txt", size: 6 }] };
    return result;
  });
  await open(/^设计评审安排.*writer@/);
  const create = await forward();
  if (mode === "account") fireEvent.click(read().getByLabelText("Include attachments (1)"));
  fireEvent.change(subject(), { target: { value: "Still editing" } });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await act(async () => { fireEvent.click(create); });
  expect(subject().value).toBe("Still editing");
  expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("demo-a");
  expect(read().getByRole("alert").textContent).toContain("Could not confirm the new draft");
  expect(await list("demo-a")).toEqual([]);
  expect(await list("demo-g")).toHaveLength(1);
  expect(requests.filter(q => ["forwardDraft", "forwardWithAttachmentsV1", "send", "read"].includes(String(q.kind))))
    .toHaveLength(1);
});
