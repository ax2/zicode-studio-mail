import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { MailListActions, MailSearchSurface } from "./MailListActions";

afterEach(cleanup);

function actions(refreshing: boolean) {
  return <>
    <button type="button">Other control</button>
    <fieldset disabled={refreshing}>
      <MailSearchSurface.Provider value={{ active: false, hasResult: false, toggle: vi.fn(), setTargets: vi.fn() }}>
        <MailListActions name="Inbox" refresh={vi.fn()} refreshing={refreshing} cached={false} />
      </MailSearchSurface.Provider>
    </fieldset>
  </>;
}

it.each(["Search", "Refresh from server"])("returns focus to %s after the inbox is enabled again", name => {
  setLocale("en");
  const view = render(actions(false));
  const action = screen.getByRole("button", { name });
  fireEvent.focus(action);
  view.rerender(actions(true));
  // Chromium blurs the focused button when a refresh disables the enclosing fieldset.
  fireEvent.blur(action);
  expect(document.activeElement).toBe(document.body);
  view.rerender(actions(false));
  expect(document.activeElement).toBe(action);
});

it("does not steal focus when the user leaves the list during a refresh", () => {
  setLocale("en");
  const view = render(actions(false));
  const action = screen.getByRole("button", { name: "Search" });
  const other = screen.getByRole("button", { name: "Other control" });
  fireEvent.focus(action);
  view.rerender(actions(true));
  fireEvent.blur(action);
  other.focus();
  view.rerender(actions(false));
  expect(document.activeElement).toBe(other);
});
