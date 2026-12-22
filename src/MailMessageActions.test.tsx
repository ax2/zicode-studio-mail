import { act as actReact, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { MailMessageActions, MailMessageCheckbox, type MailManagementAction, useMailMessageSelection } from "./MailMessageActions";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function List({ scope, act }: { scope: string; act: (action: MailManagementAction, ids: number[]) => void }) {
  const selection = useMailMessageSelection(scope, [7, 9]);
  return <>
    <MailMessageCheckbox subject="First" {...selection.checkbox(7)} />
    <MailMessageCheckbox subject="Second" {...selection.checkbox(9)} />
    <MailMessageActions batch ids={selection.ids} scope={selection.scope} confirmingTrash={selection.confirmingTrash}
      onAction={act} archive trash targets={[{ id: "opaque", name: "Target" }]} />
    <MailMessageActions ids={[7]} scope={selection.scope} confirmingTrash={selection.confirmingTrash}
      onAction={act} archive trash targets={[]} />
  </>;
}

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
