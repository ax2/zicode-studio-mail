import { expect, it } from "vitest";
import { t } from "@zicode/studio-sdk";
import shared from "../sdk/shared.json";
import mail from "../zh-CN.js";

it("keeps shared controls and the tool center's filters out of the mail dictionary", () => {
  expect(Object.keys(mail).filter(key => Object.hasOwn(shared, key))).toEqual([]);
  expect(mail).not.toHaveProperty("Saved filters");
  expect(shared.Clear).toBe("清除");
  expect(t("Clear", "zh-CN")).toBe("清除");
  expect(t("Saved mail filters", "zh-CN")).toBe("已保存的邮件筛选条件");
});
