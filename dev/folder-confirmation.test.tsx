import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "../src/index";
import { MailFolderEditor } from "../src/MailFolderEditor";
import { memoryMail } from "./memory";
import { provider, withSamples } from "./fixtures";

afterEach(cleanup);

const click = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  await act(async () => { fireEvent.click(button); });
};
const field = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const saveButton = () => screen.getByRole("button", { name: "Save folder" });
const inbox = { id: "INBOX", name: "Inbox", delimiter: "/", folderVersion: 1 as const, revision: "1" };
const folder = (name: string) => ({ id: name, name, editable: true, empty: true, delimiter: "/" });

it("retains the name and previous directory if only a newer revision is returned", async () => {
  setLocale("en");
  const local = memoryMail();
  const api = provider(false, local);
  const transport = vi.fn(async (q: Record<string, unknown>) => {
    if (q.kind !== "changeFolderV1") return api(q);
    return { accountId: q.accountId, previous: q.revision, directories: [{ ...inbox, revision: "2" }] };
  });
  render(<Mail isolated invoke={withSamples(local)} transport={transport as Invoke} gmailTransport={provider(true, local)} />);
  await screen.findByText("Editorial calendar");
  await click("Manage folders");
  field("New folder name", "Dispatch");
  await click("Save folder");
  expect(screen.getByLabelText("New folder name")).toHaveProperty("value", "Dispatch");
  expect(await screen.findByText(/Folder change not confirmed/)).toBeTruthy();
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Archive" })).toBeTruthy();
  expect(transport.mock.calls.filter(([q]) => q.kind === "changeFolderV1")).toHaveLength(1);
});

it.each([false, true])("reports sibling collisions before writing but allows the same leaf elsewhere (gmail %s)", async gmail => {
  setLocale("en");
  const save = vi.fn().mockResolvedValue(true);
  const rows = [inbox, ...["Café", "Red", "Red/Café", "Blue"].map((name, i) => ({
    ...folder(name), ...(gmail ? { type: "user", id: "user-" + i } : {}),
  }))];
  render(<MailFolderEditor rows={rows} gmail={gmail} save={save} />);
  await click("Manage folders");
  field("New folder name", "  CAFE\u0301  ");
  expect(saveButton()).toHaveProperty("disabled", true);
  expect(screen.getByRole("status").textContent).toContain("already exists");
  await click("Save folder");
  expect(save).not.toHaveBeenCalled();
  field("Parent folder", rows[2].id);
  expect(saveButton()).toHaveProperty("disabled", true);
  field("Parent folder", rows[4].id);
  expect(saveButton()).toHaveProperty("disabled", false);
  await click("Save folder");
  expect(save).toHaveBeenCalledWith("1", { kind: "create", name: "CAFE\u0301", parent: rows[4].id });
  field("Folder action", "rename");
  field("Folder to edit", rows[4].id);
  field("New folder name", "Red");
  expect(saveButton()).toHaveProperty("disabled", true);
  field("New folder name", "Blue");
  expect(saveButton()).toHaveProperty("disabled", true);
  field("New folder name", "Green");
  expect(saveButton()).toHaveProperty("disabled", false);
  field("Folder action", "move");
  field("Folder to edit", rows[1].id);
  field("Parent folder", rows[2].id);
  expect(saveButton()).toHaveProperty("disabled", true);
  expect(screen.getByRole("status").textContent).toContain("already exists");
  field("Parent folder", rows[4].id);
  expect(saveButton()).toHaveProperty("disabled", false);
  expect(within(screen.getByLabelText("Parent folder")).queryByRole("option", { name: "Café" })).toBeNull();
  expect(save).toHaveBeenCalledOnce();
});

it("requires an explicit new destination if a refresh removed the selected parent", async () => {
  setLocale("en");
  const save = vi.fn().mockResolvedValue(false);
  const rows = [inbox, folder("Plans")];
  const view = render(<MailFolderEditor rows={rows} save={save} refreshAvailable={false} />);
  await click("Manage folders");
  field("New folder name", "Draft");
  field("Parent folder", "Plans");
  await click("Save folder");
  expect(screen.getByRole("alert").textContent).toContain("with your mail provider");
  view.rerender(<MailFolderEditor rows={[{ ...inbox, revision: "2" }]} save={save} />);
  expect(screen.getByRole("status").textContent).toContain("parent folder is unavailable");
  expect(screen.getByLabelText("New folder name")).toHaveProperty("value", "Draft");
  expect(screen.getByLabelText("Parent folder")).toHaveProperty("value", "Plans");
  expect(saveButton()).toHaveProperty("disabled", true);
  field("Parent folder", "");
  expect(saveButton()).toHaveProperty("disabled", false);
  expect(save).toHaveBeenCalledOnce();
  await click("Save folder");
  expect(save).toHaveBeenLastCalledWith("2", { kind: "create", name: "Draft", parent: null });
  expect(screen.getByRole("alert").textContent).toContain("Refresh and check");
});
