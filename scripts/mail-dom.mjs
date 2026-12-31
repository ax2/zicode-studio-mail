import { JSDOM } from "jsdom";

export function installMailDom() {
  const dom = new JSDOM("<body><div id='nav'></div><div id='mail'></div></body>", { url: "http://127.0.0.1/" });
  const restore = [];
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLButtonElement", "Element",
    "Node", "CustomEvent", "Event", "localStorage", "getComputedStyle"]) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true });
    restore.push(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  return async () => {
    // React may finish scheduler work on the following turn after unmount.
    await new Promise(resolve => setImmediate(resolve));
    dom.window.close();
    for (const reset of restore.reverse()) reset();
  };
}
