import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { CachedMailSearch } from "../src/CachedMailSearch";
import { accounts, provider, withSamples } from "./fixtures";
import { memoryMail } from "./memory";

afterEach(cleanup);

it.each(accounts)("clears combined filters and searches again within $provider", async account => {
  setLocale("en");
  const imap = account.provider === "alibaba";
  render(<CachedMailSearch splitPanes current={account.id} accounts={accounts} observedReadAccess={new Map()}
    invoke={withSamples(memoryMail())} gmail={provider(true)} alibaba={provider(false)} />);
  const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  if (imap) await screen.findByText("Archive");
  change(imap ? "Search IMAP folder" : "Search Gmail label", imap ? "Archive" : "INBOX");
  click("Filters and saved searches");
  change("Filter by sender", " LIN@ ");
  change("From date", "2026-12-21");
  change("Through date", "2026-12-21");
  click("Search");
  await screen.findByText(imap ? "Archived note" : "Editorial calendar");
  expect(screen.queryByText(imap ? "Editorial calendar" : "Archived note")).toBeNull();
  change("Search cached mail", "设计");
  click("Search");
  await screen.findByText("No matching cached messages.");
  click("Clear search");
  expect(screen.queryByText("No matching cached messages.")).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>("Search cached mail").value).toBe("");
  if (imap) {
    expect(screen.getByLabelText<HTMLSelectElement>("Search IMAP folder").value).toBe("Archive");
    change("Search IMAP folder", "");
  }
  change("Search cached mail", "设计");
  click("Search");
  await screen.findByText("设计评审安排");
  expect(screen.getByRole("button", { name: /设计评审安排/ }).textContent).toContain(account.address);
});
