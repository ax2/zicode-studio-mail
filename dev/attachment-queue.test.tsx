import { act, fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { setupMailApp, type Invoke } from "../src";
import { provider, withSamples } from "./fixtures";
import { memoryMail } from "./memory";

it("keeps queue recovery and a delayed retry inside the active mail surface", async () => {
  setLocale("en");
  const local = memoryMail();
  const samples = provider(false, local);
  const transport = vi.fn(async request => request.kind === "credentialStatus"
    ? { enabled: true, configured: true } : samples(request));
  let finish!: (value: unknown) => void;
  const retry = new Promise(resolve => { finish = resolve; });
  const batch = vi.fn().mockRejectedValueOnce(Error("mail_attachment_changed"))
    .mockReturnValueOnce(retry).mockResolvedValue(null);
  const app = setupMailApp(withSamples(local), transport as Invoke, provider(true, local),
    { invoke: batch, workspace: () => "fixture" });
  const main = document.createElement("main");
  const nav = document.createElement("aside");
  document.body.append(nav, main);
  const click = async (name: string | RegExp) => {
    const button = await screen.findByRole("button", { name });
    await act(async () => { fireEvent.click(button); });
  };
  try {
    await act(async () => { app.renderNavigation(nav); app.renderContent(main); });
    await click(/^Editorial calendar/);
    await click("Queue attachment outline.txt");
    await click("Review queued attachments (1)");
    await click("Edit queue (1)");
    expect(screen.getByRole("dialog").textContent).toContain("editor@example.test");
    await act(async () => app.deactivate());
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => app.renderContent(main));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(batch).toHaveBeenCalledTimes(1);
    await click("Choose folder");
    await act(async () => app.deactivate());
    await act(async () => finish({ batchId: "retry", rows: [{ fileName: "outline.txt", conflict: false }] }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => app.renderContent(main));
    await screen.findByRole("dialog", { name: "Preview attachment filenames" });
    await click("Cancel");
    expect(batch.mock.calls.map(([request]) => request.kind)).toEqual(["prepare", "prepare", "cancel"]);
    expect(transport.mock.calls.some(([request]) => request.kind === "downloadAttachment")).toBe(false);
  } finally {
    await act(async () => app.destroy());
    main.remove();
    nav.remove();
  }
});
