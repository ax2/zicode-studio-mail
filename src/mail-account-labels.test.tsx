import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import type { MailAccount } from "./MailAccountManagement";
import { MailAccountTree } from "./MailAccountTree";

const first = { id: "first-id", address: "writer@example.test", provider: "gmail", displayName: "Desk" };
const second = { id: "second-id", address: "reports@example.test", provider: "gmail", displayName: "Desk" };

beforeEach(() => setLocale("en"));
afterEach(() => {
  cleanup();
  setLocale("en");
});

function tree(accounts: MailAccount[], select = vi.fn(), change = vi.fn()) {
  return <MailAccountTree accounts={accounts} current={first.id} blocked={false}
    connection={() => undefined} onSelect={select} onChange={change} />;
}

it("distinguishes the visible rows, open actions and both toggles without exposing IDs", () => {
  const select = vi.fn();
  const change = vi.fn();
  render(tree([first, second], select, change));
  const active = screen.getByRole("button", { name: "Open mailbox Desk · writer@example.test (Gmail)", current: true });
  const other = screen.getByRole("button", { name: "Open mailbox Desk · reports@example.test (Gmail)" });
  expect(within(active).getByText(first.address).getAttribute("translate")).toBe("no");
  expect(within(other).getByText(second.address).getAttribute("dir")).toBe("ltr");
  expect(document.body.textContent).not.toContain(second.id);
  fireEvent.click(screen.getByRole("button", { name: "Collapse account Desk · writer@example.test · Gmail" }));
  expect(change).toHaveBeenCalledWith(first.id, { expanded: false });
  const expand = screen.getByRole("button", { name: "Expand account Desk · reports@example.test · Gmail" });
  fireEvent.click(expand);
  expect(change).toHaveBeenCalledWith(second.id, { expanded: true });
  expand.focus();
  fireEvent.keyDown(expand, { key: "ArrowDown" });
  expect(document.activeElement).toBe(other);
  fireEvent.click(other);
  expect(select).toHaveBeenCalledExactlyOnceWith(second.id);
});

it("keeps unique labels compact and updates them after an addition, reorder or rename", () => {
  const { rerender } = render(tree([first]));
  const active = screen.getByRole("button", { name: "Open mailbox Desk (Gmail)" });
  active.focus();
  expect(active.textContent).not.toContain(first.address);
  rerender(tree([second, first]));
  expect(active.textContent).toContain(first.address);
  expect(document.activeElement).toBe(active);
  rerender(tree([first, { ...second, displayName: "Field" }]));
  expect(active.textContent).not.toContain(first.address);
  expect(screen.getByRole("button", { name: "Collapse account Desk" })).toBeTruthy();
  expect(document.activeElement).toBe(active);
});

it("names both providers when an address is shared without repeating it", () => {
  setLocale("zh-CN");
  const mailbox = { ...first, displayName: undefined };
  render(tree([mailbox, { ...mailbox, id: second.id, provider: "alibaba" }]));
  const active = screen.getByRole("button", { name: "打开邮箱 writer@example.test（Gmail 邮箱）" });
  expect(within(active).getAllByText(first.address)).toHaveLength(1);
  expect(screen.getByRole("button", { name: "折叠账号 writer@example.test · Gmail 邮箱" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "展开账号 writer@example.test · 阿里邮箱" })).toBeTruthy();
});

it("does not repeat an address used as a display name in the compact account picker", () => {
  const mailbox = { ...first, displayName: first.address };
  const select = vi.fn();
  render(tree([mailbox, { ...mailbox, id: "other", provider: "alibaba" }, second], select));
  const picker = screen.getByRole("combobox", { name: "Mail account" });
  const options = within(picker).getAllByRole("option");
  expect(options.map(option => option.textContent)).toEqual([
    "writer@example.test · Gmail",
    "writer@example.test · Alibaba Mail",
    "Desk · reports@example.test · Gmail",
  ]);
  fireEvent.change(picker, { target: { value: "other" } });
  expect(select).toHaveBeenCalledExactlyOnceWith("other");
});

it.each([
  ["Shared  desk", "Shared desk"],
  ["Cafe\u0301", "Café"],
  ["{provider} $&", "{provider} $&"],
  ["reports@example.test", undefined],
])("matches visible names without rewriting user text (%s)", (displayName, other) => {
  render(tree([{ ...first, displayName }, { ...second, displayName: other }]));
  const active = screen.getByRole("button", { current: true });
  expect(active.ariaLabel).toBe(`Open mailbox ${displayName} · ${first.address} (Gmail)`);
  expect(active.textContent).toContain(first.address);
  if (!other) expect(screen.getByRole("button", { name: "Open mailbox reports@example.test (Gmail)" })).toBeTruthy();
});
