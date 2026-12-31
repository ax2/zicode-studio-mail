import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each(["clipped", "visible", "scrolled", "focus moved", "inactive", "success"])(
  "only reveals the draft button displaced by a workspace error (%s)", async scenario => {
    setLocale("en");
    const navigation = document.createElement("aside");
    let finish!: (receipt: unknown) => void;
    const saving = new Promise(resolve => { finish = resolve; });
    const invoke = vi.fn(async request => {
      if (request.kind === "accounts") return [{ id: "local", provider: "gmail", address: "lin@example.test" }];
      if (request.kind === "drafts") return [];
      if (request.kind === "save") return saving;
      throw Error("Unexpected operation");
    });
    const mail = (active: boolean) => <Mail invoke={invoke as Invoke} navigationTarget={navigation} workspaceActive={active} />;
    const view = render(mail(true));
    const folder = await within(navigation).findByRole("button", { name: "Local drafts folder" });
    fireEvent.click(folder);
    const input = screen.getByLabelText("Message body");
    fireEvent.change(input, { target: { value: "Unsent edits" } });
    const save = screen.getByRole("button", { name: "Save draft" });
    const region = save.closest<HTMLDivElement>(".mail-workspace-body")!;
    const scroll = vi.fn();
    save.scrollIntoView = scroll;
    vi.spyOn(save, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 180, 90, 32));
    let height = 220;
    vi.spyOn(region, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, 360, height));
    save.focus();
    fireEvent.click(save);
    save.blur();
    if (scenario === "scrolled") region.scrollTop = 60;
    if (scenario === "focus moved") screen.getByRole("button", { name: "Settings" }).focus();
    if (scenario === "inactive") view.rerender(mail(false));
    if (scenario !== "visible") height = 160;
    const prior = document.activeElement;
    await act(async () => { finish(scenario === "success" ? { id: "new", revision: 1 } : null); });
    if (scenario !== "success") expect(screen.getByRole("alert").textContent).toContain("Could not confirm");
    expect(document.activeElement).toBe(prior);
    expect(input).toHaveProperty("value", "Unsent edits");
    expect(scroll).toHaveBeenCalledTimes(scenario === "clipped" ? 1 : 0);
    expect(invoke.mock.calls.filter(([request]) => request.kind === "save")).toHaveLength(1);
  },
);
