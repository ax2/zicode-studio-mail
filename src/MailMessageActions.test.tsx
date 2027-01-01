import { act as actReact, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { forwardMessage, MailDraftActions, MailMessageActions, MailMessageCheckbox, type MailManagementAction, useMailMessageSelection } from "./MailMessageActions";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function List({ scope, act }: { scope: string; act: (action: MailManagementAction, ids: number[]) => void }) {
  const selection = useMailMessageSelection(scope, [7, 9]);
  return <>
    {selection.selectAll}
    <MailMessageCheckbox subject="First" {...selection.checkbox(7)} />
    <MailMessageCheckbox subject="Second" {...selection.checkbox(9)} />
    <MailMessageActions batch ids={selection.ids} scope={selection.scope} confirmingTrash={selection.confirmingTrash}
      onAction={act} archive trash targets={[{ id: "opaque", name: "Target" }]} />
    <MailMessageActions ids={[7]} scope={selection.scope} confirmingTrash={selection.confirmingTrash}
      onAction={act} archive trash targets={[]} />
  </>;
}

it("keeps older hosts on the text path and rejects a forward receipt missing a duplicate file", async () => {
  setLocale("en");
  const files = [0, 1].map(id => ({ id, selection: "part-" + id, name: "same.txt", size: 8 }));
  const forward = vi.fn();
  render(<MailDraftActions files={files} forward={forward} />);
  const option = screen.getByLabelText("Include attachments (2)");
  expect(option).toHaveProperty("disabled", true);
  expect(option.getAttribute("aria-description")).toContain("Save them");
  fireEvent.click(screen.getByRole("button", { name: "Forward email" }));
  expect(forward).toHaveBeenCalledExactlyOnceWith(undefined);
  const invoke = vi.fn().mockResolvedValue({ id: "draft", revision: 1, recipient: "", subject: "Fwd: Sample", body: "> Text",
    attachments: [{ id: "only-copy", name: files[0].name, size: files[0].size }] });
  const supported = files.map(file => ({ ...file, forwardVersion: 1 as const }));
  await expect(forwardMessage(invoke, { accountId: "one", id: "original" }, supported)).rejects.toThrow("mail_draft_unconfirmed");
  expect(invoke).toHaveBeenCalledOnce();
});

it("selects the loaded scope and keeps compact icon actions labelled", () => {
  setLocale("en");
  const act = vi.fn();
  const { rerender } = render(<List scope="Inbox" act={act} />);
  const all = screen.getByRole("checkbox", { name: "Select all" });
  fireEvent.click(screen.getByRole("checkbox", { name: "Select message: First" }));
  expect(all).toHaveProperty("indeterminate", true);
  fireEvent.click(all);
  expect(all).toHaveProperty("checked", true);
  const bar = within(screen.getByRole("region", { name: "Selected messages: 2" }));
  const archive = bar.getByRole("button", { name: "Archive messages" });
  const trash = bar.getByRole("button", { name: "Move to Trash" });
  expect(archive.nextElementSibling).toBe(trash);
  for (const button of [archive, trash]) {
    expect(button.textContent).toBe("");
    expect(button.title).toBe(button.getAttribute("aria-label"));
    expect(button.querySelector("svg")).toBeTruthy();
  }
  expect(bar.getByRole("option", { name: "Move to" })).toBeTruthy();
  fireEvent.click(archive);
  expect(act).toHaveBeenCalledExactlyOnceWith({ kind: "archive" }, [7, 9]);
  fireEvent.click(all);
  expect(screen.queryByRole("region", { name: /Selected messages/ })).toBeNull();
  fireEvent.click(all);
  rerender(<List scope="Unread" act={act} />);
  expect(all).toHaveProperty("checked", false);
});

it("batches checked messages, confirms the exact trash count, and clears equal IDs on scope change", async () => {
  setLocale("en");
  const act = vi.fn();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  const { rerender } = render(<List scope="account/INBOX" act={act} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Select message: First" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Select message: Second" }));
  const controls = within(screen.getByRole("region", { name: "Selected messages: 2" }));
  await actReact(async () => fireEvent.click(controls.getByRole("button", { name: "Move to Trash" })));
  expect(confirm).toHaveBeenLastCalledWith("Move 2 message(s) to Trash?");
  expect(act).not.toHaveBeenCalled();
  fireEvent.click(controls.getByRole("button", { name: "Move to Trash" }));
  await waitFor(() => expect(act).toHaveBeenLastCalledWith({ kind: "trash" }, [7, 9]));
  fireEvent.change(controls.getByRole("combobox", { name: "Move to folder" }), { target: { value: "opaque" } });
  expect(act).toHaveBeenLastCalledWith({ kind: "move", target: "opaque" }, [7, 9]);
  rerender(<List scope="account/Folder" act={act} />);
  expect(screen.queryByRole("region", { name: /Selected messages/ })).toBeNull();
  rerender(<List scope="account/INBOX" act={act} />);
  expect(screen.getByRole("checkbox", { name: "Select message: First" })).toHaveProperty("checked", false);
});

it("awaits the desktop dialog across reader and batch controls and discards a stale acceptance", async () => {
  setLocale("en");
  const dispatch = vi.fn();
  let answer: (accepted: boolean) => void = () => {};
  const confirm = vi.spyOn(window, "confirm").mockImplementation(() =>
    new Promise<boolean>(resolve => { answer = resolve; }) as unknown as boolean);
  const { rerender } = render(<List scope="account/INBOX" act={dispatch} />);
  const trash = (region: string) => within(screen.getByRole("region", { name: region })).getByRole("button", { name: "Move to Trash" });
  fireEvent.click(screen.getByRole("checkbox", { name: "Select message: First" }));
  fireEvent.click(trash("Manage this message"));
  fireEvent.click(trash("Selected messages: 1"));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(dispatch).not.toHaveBeenCalled();
  await actReact(async () => answer(false));
  expect(dispatch).not.toHaveBeenCalled();

  fireEvent.click(trash("Selected messages: 1"));
  rerender(<List scope="account/Archive" act={dispatch} />);
  await actReact(async () => answer(true));
  expect(dispatch).not.toHaveBeenCalled();

  fireEvent.click(trash("Manage this message"));
  await actReact(async () => answer(true));
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ kind: "trash" }, [7]);
});
