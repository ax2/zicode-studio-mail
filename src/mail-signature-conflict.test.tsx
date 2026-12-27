import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const original = { revision: 1, newMessage: "Hello", reply: "Original" };
const current = { revision: 2, newMessage: "Team", reply: "Updated elsewhere" };
const owner = { id: "a", provider: "gmail", address: "a@example.test", signatures: original };
const other = { id: "b", provider: "alibaba", address: "b@example.test", signatures: original };
const fresh = { ...owner, signatures: current };

const input = (name: string) => screen.getByRole<HTMLTextAreaElement>("textbox", { name });
const change = (name: string, value: string) => fireEvent.change(input(name), { target: { value } });
const click = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  await act(async () => { fireEvent.click(button); });
};
const latest = () => screen.getByRole("region", { name: "Latest saved signatures" });
const writes = (requests: Record<string, unknown>[]) => requests.filter(r => r.kind === "writeSignatures");

function host() {
  const requests: Record<string, unknown>[] = [];
  const versions: unknown[] = [[owner, other], [other, fresh]];
  let conflicts = 1;
  const invoke = (async (request: Record<string, unknown>) => {
    requests.push(request);
    if (request.kind === "accounts") return versions.shift();
    if (request.kind === "drafts") return [];
    if (request.kind === "writeSignatures") {
      if (conflicts-- > 0) throw Error("mail_signature_conflict");
      return { revision: Number(request.revision) + 1 };
    }
    throw Error("Unexpected request");
  }) as Invoke;
  return { invoke, versions, requests, conflict: () => { conflicts++; } };
}

async function begin() {
  setLocale("en");
  const local = host();
  const view = render(<Mail isolated invoke={local.invoke} />);
  await screen.findByLabelText("Message body");
  fireEvent.click(screen.getByText("Email signatures", { exact: false, selector: "summary" }));
  await click("Edit signatures");
  change("Reply signature", "My reply");
  return { ...local, view };
}

it("reviews the latest values and keeps other edits without writing until explicitly saved", async () => {
  const { requests } = await begin();
  change("Message body", "Unfinished message");
  await click("Save signatures");
  expect(latest().textContent).toContain("Updated elsewhere");
  expect(input("New message signature").value).toBe("Team");
  expect(input("Reply signature").value).toBe("My reply");
  expect(screen.queryByRole("button", { name: "Save signatures" })).toBeNull();
  await click("Continue editing");
  expect(writes(requests)).toHaveLength(1);
  expect(document.activeElement).toBe(input("Reply signature"));
  await click("Save signatures");
  expect(writes(requests)).toEqual([
    { kind: "writeSignatures", account: "a", ...original, reply: "My reply" },
    { kind: "writeSignatures", account: "a", ...current, reply: "My reply" },
  ]);
  expect(input("Message body").value).toBe("Unfinished message");
  expect(requests.some(r => r.kind === "save" || r.kind === "send")).toBe(false);
});

it("uses the saved version without retrying the rejected write or rewriting the open message", async () => {
  const { requests } = await begin();
  await click("Save signatures");
  await click("Use saved signatures");
  expect(input("Message body").value).toBe("\n\n-- \nHello");
  expect(screen.getByRole("region", { name: "Signature preview" }).textContent).toContain("Updated elsewhere");
  await click("New draft");
  expect(input("Message body").value).toBe("\n\n-- \nTeam");
  expect(writes(requests)).toHaveLength(1);
});

it("blocks stale, absent and mismatched account results and retries only the read", async () => {
  const { versions, requests } = await begin();
  versions.splice(0, 0, [owner], [], [{ ...fresh, address: other.address }], [{ ...fresh, provider: "alibaba" }],
    [{ ...fresh, signatures: { ...current, newMessage: null } }], null);
  await click("Save signatures");
  for (let i = 0; i < 6; i++) {
    expect(input("Reply signature").value).toBe("My reply");
    expect(screen.queryByRole("button", { name: "Save signatures" })).toBeNull();
    expect(screen.queryByText("Updated elsewhere")).toBeNull();
    await click("Reload saved signatures");
  }
  expect(latest().textContent).toContain("Team");
  expect(writes(requests)).toHaveLength(1);
});

it("honors a deliberate deletion and rechecks on a second conflict", async () => {
  const { requests, conflict, versions } = await begin();
  change("Reply signature", "");
  await click("Save signatures");
  await click("Continue editing");
  conflict();
  versions.push([{ ...owner, signatures: { ...current, revision: 3, newMessage: "Third" } }]);
  await click("Save signatures");
  expect(latest().textContent).toContain("Third");
  expect(input("Reply signature").value).toBe("");
  expect(input("New message signature").value).toBe("Third");
  await click("Continue editing");
  await click("Save signatures");
  expect(writes(requests).at(-1)).toEqual({ kind: "writeSignatures", account: "a", revision: 3,
    newMessage: "Third", reply: "" });
});

it("recognizes matching edits and does not ask for a redundant save", async () => {
  const { requests } = await begin();
  change("Reply signature", "Updated elsewhere");
  await click("Save signatures");
  expect(screen.getByRole("region", { name: "Signature preview" }).textContent).toContain("Team");
  expect(screen.queryByText(/Unsaved signature changes/)).toBeNull();
  expect(writes(requests)).toHaveLength(1);
});

it("does not apply a late signature read across profiles with identical account IDs", async () => {
  const { versions, view, requests } = await begin();
  let finish!: (result: unknown) => void;
  versions[0] = new Promise(resolve => { finish = resolve; });
  await click("Save signatures");
  expect(requests.filter(r => r.kind === "accounts")).toHaveLength(2);
  const replacement = host();
  view.rerender(<Mail isolated invoke={replacement.invoke} />);
  await screen.findByLabelText("Message body");
  await act(async () => { finish([fresh]); });
  fireEvent.click(screen.getByText("Email signatures", { exact: false, selector: "summary" }));
  const preview = screen.getByRole("region", { name: "Signature preview" });
  expect(within(preview).queryByText(/Updated elsewhere/)).toBeNull();
  expect(preview.textContent).toContain("Original");
  expect(screen.queryByDisplayValue("My reply")).toBeNull();
});

it("keeps the reviewed edits on cancellation, then clears them before showing another account", async () => {
  const { requests } = await begin();
  await click("Save signatures");
  const picker = screen.getByLabelText<HTMLSelectElement>("Mail account");
  const choose = async (value: string) => {
    await act(async () => { fireEvent.change(picker, { target: { value } }); });
  };
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  await choose("b");
  expect(confirm).toHaveBeenCalledWith("Discard unsaved signature changes?");
  expect(picker.value).toBe("a");
  expect(latest().textContent).toContain("Team");
  expect(input("Reply signature").value).toBe("My reply");
  await choose("b");
  expect(picker.value).toBe("b");
  expect(screen.queryByText("Continue editing")).toBeNull();
  expect(screen.queryByDisplayValue("My reply")).toBeNull();
  expect(input("Message body").value).toBe("\n\n-- \nHello");
  await choose("a");
  expect(input("Message body").value).toBe("\n\n-- \nTeam");
  expect(writes(requests)).toHaveLength(1);
});
