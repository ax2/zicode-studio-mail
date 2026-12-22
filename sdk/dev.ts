import mail from "../zh-CN.js";
import shared from "./shared.json";
export * from "./index";
export * from "./ime";
export * from "./PageHeaderActions";
const dictionary: Record<string, string> = { ...shared, ...mail };
let language = "en";
export function setLocale(locale: string) { language = locale; }
export function getLocale() { return language; }
export function t(text: string, locale = language) {
  return locale === "zh-CN" ? dictionary[text.trim().replace(/\s+/g, " ")] ?? text : text;
}
