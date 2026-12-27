import { expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { MailManagementFailure, requireMailConfirmation, type MailManagementReceipt } from "./mail-management-receipt";
import { mailManagementError, reconcileMailMutation } from "./MailMessageActions";

const success = { completed: ["1", "2"], incomplete: [], unknown: [] };

it("accepts exactly the same message IDs in any order with or without a null error", () => {
  requireMailConfirmation(["2", "1"], success);
  requireMailConfirmation([1, 2], { ...success, completed: [2, 1], error: null });
});

it("rejects invalid groups, substring matches, missing, duplicate or unrelated IDs and erroneous results", () => {
  for (const invalid of [null, undefined, {}, { ...success, completed: "21" }, { ...success, unknown: "" },
    { ...success, incomplete: { length: 0 } }, { ...success, completed: ["1"] },
    { ...success, completed: ["1", "1"] }, { ...success, completed: ["1", "2", "3"] },
    { ...success, completed: [1, 2] }, { ...success, unknown: ["1"] },
    { ...success, incomplete: ["3"] }, { ...success, error: false }, { ...success, error: " " },
    { ...success, error: "gmail_network" }]) {
    expect(() => requireMailConfirmation(["1", "2"], invalid as MailManagementReceipt)).toThrow(MailManagementFailure);
  }
  expect(() => requireMailConfirmation(["1", "1"], { ...success, completed: ["1"] })).toThrow(MailManagementFailure);
  expect(() => requireMailConfirmation([1], { ...success, completed: ["1"] })).toThrow(MailManagementFailure);
  expect(() => requireMailConfirmation([], { ...success, completed: [] })).toThrow(MailManagementFailure);
});

it("reports counts only when the partial receipt accounts for every requested ID once", () => {
  setLocale("en");
  const message = (unknown: number[]) => {
    try {
      requireMailConfirmation([1, 2, 3], { completed: [2], incomplete: [1], unknown, error: "mail_move_uncertain" });
    } catch (error) {
      return mailManagementError(error, () => "Move failed.");
    }
  };
  expect(message([3])).toBe("Move failed. Completed: 1; not completed: 1; unknown: 1.");
  for (const ids of [[2], [4], [], [3, 3]]) {
    expect(message(ids)).toBe("The mail action could not be confirmed. Check the refreshed list before retrying.");
  }
});

it("reads back once without applying a fabricated success or issuing a second mutation", async () => {
  const write = vi.fn().mockResolvedValue(null);
  const server = vi.fn().mockRejectedValue(Error("offline"));
  const cache = vi.fn().mockResolvedValue("cache");
  const apply = vi.fn();
  const confirm = vi.fn();
  await expect(reconcileMailMutation(["1"], write, server, cache, () => true, apply, confirm))
    .rejects.toThrow("mail_management_failed");
  for (const call of [write, server, cache, apply]) expect(call).toHaveBeenCalledOnce();
  expect(apply).toHaveBeenCalledWith("cache", false);
  expect(confirm).not.toHaveBeenCalled();
});
