import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

afterEach(cleanup);

function fixture() {
  setLocale("en");
  const accounts = ["alpha", "beta"].map((id, index) => ({
    id, address: id + "@example.test", provider: index ? "alibaba" : "gmail",
    signatures: { revision: 1, newMessage: id + " new", reply: id + " reply" },
  }));
  const invoke = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.kind) {
      case "accounts": return accounts;
      case "drafts": return [{id:"old", subject:"Saved message", revision:2, recipient:"", body:"Handwritten"}];
      case "writeSignatures": return { revision: 2 };
      case "search": return { items: [{account:"beta",address:accounts[1].address,provider:"alibaba",folder:"Archive",
        epoch:9,id:"42",subject:"Supplier message",sender:"supplier@example.test"}], more:false };
      case "cachedFolders": return [];
      case "cachedPage": return null;
      case "credentialStatus": return { configured:false, enabled:false };
      case "cachedBody": throw Error("mail_cache_empty");
      case "replyDraft": return { id:"reply", revision:1, subject:"Re: Supplier message", recipient:"supplier@example.test", body:"" };
      default: throw Error("unexpected action");
    }
  });
  render(<Mail invoke={invoke as Invoke} transport={invoke as Invoke}/>);
  return invoke;
}

const body = () => screen.getByLabelText<HTMLTextAreaElement>("Message body");
const click = async (name: string) => {
  const button = await screen.findByRole("button",{name});
  await act(async () => fireEvent.click(button));
};

it("starts each new message once and never appends to reopened or edited text", async () => {
  const invoke = fixture();
  await screen.findByLabelText("Message body");
  expect(body().value).toBe("\n\n-- \nalpha new");
  await click("New draft");
  await click("New draft");
  expect(body().value).toBe("\n\n-- \nalpha new");
  await click("Saved message");
  expect(body().value).toBe("Handwritten");
  fireEvent.change(body(), { target: {value:"My changes"} });
  fireEvent.click(screen.getByText("Email signatures", {exact:false, selector:"summary"}));
  await click("Edit signatures");
  fireEvent.change(screen.getByLabelText("New message signature"), { target:{value:"Revision 2"} });
  await click("Save signatures");
  expect(body().value).toBe("My changes");
  expect(invoke).toHaveBeenCalledWith({kind:"writeSignatures", account:"alpha", revision:1, newMessage:"Revision 2", reply:"alpha reply"});
  expect(invoke.mock.calls.some(([q])=>q.kind==="send" || q.kind==="save")).toBe(false);
});

it("previews the selected account only and honors a disabled reply or new signature", async () => {
  const invoke = fixture();
  const select = await screen.findByRole("combobox",{name:"Mail account"});
  await act(async () => fireEvent.change(select, {target:{value:"beta"}}));
  expect(body().value).toBe("\n\n-- \nbeta new");
  fireEvent.click(screen.getByText("Email signatures", {exact:false,selector:"summary"}));
  const preview=screen.getByRole("region",{name:"Signature preview"});
  expect(preview.textContent).toContain("beta reply");
  expect(preview.textContent).not.toContain("alpha");
  await click("Edit signatures");
  fireEvent.change(screen.getByLabelText("New message signature"), {target:{value:""}});
  await click("Save signatures");
  await click("New draft");
  expect(body().value).toBe("");
  expect(invoke.mock.calls.some(([q]) => q.kind==="send")).toBe(false);
});

it("selects the source signature on a cross-account reply and leaves the caret above it", async () => {
  const invoke = fixture();
  fireEvent.change(await screen.findByLabelText("Search scope"), {target:{value:""}});
  fireEvent.change(screen.getByRole("searchbox",{name:"Search cached mail"}), {target:{value:"message"}});
  await click("Search");
  fireEvent.click(await screen.findByRole("button",{name:/Supplier message/}));
  const reader=within(await screen.findByRole("article",{name:"Cached message"}));
  await reader.findByRole("button",{name:"Download message body"});
  await click("Reply to email");
  await waitFor(()=>expect(document.activeElement).toBe(body()));
  expect(body().value).toBe("\n\n-- \nbeta reply");
  expect(body().selectionStart).toBe(0);
  expect(invoke.mock.calls.some(([q])=>q.kind==="send" || q.kind==="save")).toBe(false);
});
