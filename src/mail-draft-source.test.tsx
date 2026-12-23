import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// Two profiles can contain the same local IDs. Only the binding that started
// an operation may apply its confirmation or receipt to the editor.
it.each(["save", "delete", "confirm delete", "confirm discard"])(
  "ignores a late %s after replacing the draft source", async action => {
    setLocale("en");
    const accounts = [{ id: "shared", provider: "gmail", address: "owner@example.test" }];
    const old = { id: "same", revision: 1, subject: "Old draft", recipient: "old@example.test", body: "Old body" };
    const current = { ...old, revision: 7, subject: "Current draft", recipient: "new@example.test", body: "New body" };
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(action.startsWith("confirm") ? pending as unknown as boolean : true);
    const original = vi.fn(async request => {
      if (request.kind === "accounts") return accounts;
      if (request.kind === "drafts") return [old];
      if (request.kind === action) return pending;
      throw Error("Unexpected original request");
    });
    const replacement = vi.fn(async request => {
      if (request.kind === "accounts") return accounts;
      if (request.kind === "drafts") return [current];
      if (request.kind === "save") return { id: current.id, revision: current.revision + 1 };
      throw Error("Unexpected replacement request");
    });
    const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
    const edit = (value: string) => fireEvent.change(screen.getByLabelText("Message body"), { target: { value } });
    const app = render(<Mail invoke={original as Invoke} />);
    const previous = await screen.findByRole("button", { name: old.subject });
    await act(async () => fireEvent.click(previous));
    if (action === "save" || action === "confirm discard") edit("Old edit");
    const target = action === "save" ? "Save draft" : action === "confirm discard" ? old.subject : "Delete draft";
    await act(async () => fireEvent.click(button(target)));
    if (action.startsWith("confirm")) expect(confirm).toHaveBeenCalledOnce();
    else expect(original).toHaveBeenLastCalledWith(expect.objectContaining({ kind: action, id: old.id }));

    app.rerender(<Mail invoke={replacement as Invoke} />);
    const next = await screen.findByRole("button", { name: current.subject });
    await act(async () => fireEvent.click(next));
    edit("Keep my unsaved text");
    await act(async () => finish(action === "save" ? { id: old.id, revision: 2 } : true));
    expect(screen.getByLabelText("Message body")).toHaveProperty("value", "Keep my unsaved text");
    expect(screen.getByLabelText("Recipient")).toHaveProperty("value", current.recipient);
    expect(button(current.subject).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: old.subject })).toBeNull();
    if (action.startsWith("confirm")) expect(original).toHaveBeenCalledTimes(2);
    expect(button("Save draft").matches(":disabled")).toBe(false);
    await act(async () => fireEvent.click(button("Save draft")));
    expect(replacement).toHaveBeenLastCalledWith({
      kind: "save", account: "shared", ...current, body: "Keep my unsaved text",
    });
  },
);
