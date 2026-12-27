import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { MailListActions, MailSearchSurface } from "./MailListActions";
import { MailDraftActionButton } from "./MailActionIcon";

afterEach(cleanup);

function actions(refreshing: boolean) {
  return <>
    <button type="button">Other control</button>
    <fieldset disabled={refreshing}>
      <MailSearchSurface.Provider value={{ active: false, hasResult: false, toggle: vi.fn(), setTargets: vi.fn() }}>
        <MailListActions name="Inbox" refresh={vi.fn()} refreshing={refreshing} cached={false} />
      </MailSearchSurface.Provider>
    </fieldset>
    <MailDraftActionButton action="reply" disabled={refreshing} onClick={vi.fn()} />
    <MailDraftActionButton action="forward" disabled={refreshing} onClick={vi.fn()} />
  </>;
}

it.each(["Search", "Refresh from server", "Reply to email", "Forward email"])("returns focus to %s after the action is enabled again", name => {
  setLocale("en");
  const view = render(actions(false));
  const action = screen.getByRole("button", { name });
  fireEvent.focus(action);
  view.rerender(actions(true));
  // Chromium blurs the focused button when it or its enclosing fieldset is disabled.
  fireEvent.blur(action);
  expect(document.activeElement).toBe(document.body);
  view.rerender(actions(false));
  expect(document.activeElement).toBe(action);
});

it.each(["Search", "Forward email"])("does not steal focus after the user leaves a disabled %s button", name => {
  setLocale("en");
  const view = render(actions(false));
  const action = screen.getByRole("button", { name });
  const other = screen.getByRole("button", { name: "Other control" });
  fireEvent.focus(action);
  view.rerender(actions(true));
  fireEvent.blur(action);
  other.focus();
  view.rerender(actions(false));
  expect(document.activeElement).toBe(other);
});
