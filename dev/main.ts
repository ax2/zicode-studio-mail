import { loadStudioSettings, addStudioSettingsButton } from "../sdk/standalone-settings";
import { setupMailApp, type Invoke } from "../src";
import { setLocale } from "@zicode/studio-sdk";
import { provider, withSamples } from "./fixtures";
import { memoryMail } from "./memory";
import { previewSampleText } from "./sample-attachments";
import { sampleReadControl } from "./sample-read-actions";
import { sampleDraftControl } from "./sample-draft-actions";

const studio = await loadStudioSettings();
if (studio.theme) {
  document.documentElement.dataset.theme = studio.theme;
  document.documentElement.style.colorScheme = ["night", "midnight", "dawn"].includes(studio.theme) ? "dark" : "light";
}
const native = import.meta.env.MODE === "native";
const zh = (new URLSearchParams(location.search).get("lang") ?? studio.locale) !== "en";
setLocale(zh ? "zh-CN" : "en");
document.documentElement.lang = zh ? "zh-CN" : "en";
const link = document.querySelector<HTMLAnchorElement>("#language")!;
link.href = zh ? "?lang=en" : "?lang=zh-CN";
link.textContent = zh ? "English" : "简体中文";
document.querySelector("#mode")!.textContent = [
  native ? "Rust · SQLite" : "Memory",
  zh ? "离线样例 · 不会收发邮件" : "Offline samples · Sending disabled",
].join(" / ");
const local: Invoke = native ? async request => {
  const response = await fetch("/__studio/mail", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
  });
  if (!response.ok) throw Error("Native mail host unavailable");
  const result = await response.json();
  if (result.error) throw Error(result.error);
  return result.data;
} : memoryMail();

const app = setupMailApp(withSamples(local), provider(false, local), provider(true, local),
  undefined, undefined, undefined, {
    isolated: true, previewSampleText, sampleRead: sampleReadControl(local, zh),
    sampleDraftFile: sampleDraftControl(local, zh),
  });
app.renderNavigation(document.getElementById("directory")!);
app.renderContent(document.getElementById("app")!);
import.meta.hot?.dispose(() => app.destroy());

const removeSettings = addStudioSettingsButton(document.querySelector("#shell")!);
import.meta.hot?.dispose(removeSettings);
