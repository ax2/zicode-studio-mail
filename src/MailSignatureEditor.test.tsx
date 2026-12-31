import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@zicode/studio-sdk";
import { Mail, type Invoke } from "./index";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function fixture(betaOwner = "beta") {
  setLocale("en");
  const accounts = ["alpha", "beta"].map((id, index) => ({
    id, address: id + "@example.test", provider: index ? "alibaba" : "gmail",
    signatures: { revision: 1, newMessage: id + " new", reply: id + " reply", accountId: index ? betaOwner : id },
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

async function editSignature() {
  await screen.findByLabelText("Message body");
  fireEvent.click(screen.getByText("Email signatures", { exact: false, selector: "summary" }));
  await click("Edit signatures");
  const input = screen.getByLabelText<HTMLTextAreaElement>("Reply signature");
  fireEvent.change(input, { target: { value: "Unfinished" } });
  return input;
}

function warnsBeforeLeaving() {
  return !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}

it("protects signatures on exit and account switch but keeps them across local draft changes", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const invoke = fixture();
  const input = await editSignature();
  expect(warnsBeforeLeaving()).toBe(true);
  await click("Saved message");
  await click("New draft");
  expect(confirm).not.toHaveBeenCalled();
  const account = screen.getByLabelText<HTMLSelectElement>("Mail account");
  const switchToBeta = () => act(async () => { fireEvent.change(account, { target: { value: "beta" } }); });
  await switchToBeta();
  expect(confirm).toHaveBeenCalledWith("Discard unsaved signature changes?");
  expect(account.value).toBe("alpha");
  expect(input.value).toBe("Unfinished");
  fireEvent.change(body(), { target: { value: "Keep draft" } });
  await switchToBeta();
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(confirm).toHaveBeenLastCalledWith("Discard unsaved draft and signature changes?");
  expect(body().value).toBe("Keep draft");
  confirm.mockReturnValue(true);
  await switchToBeta();
  expect(account.value).toBe("beta");
  expect(warnsBeforeLeaving()).toBe(false);
  expect(screen.queryByDisplayValue("Unfinished")).toBeNull();
  expect(invoke.mock.calls.some(([q]) => q.kind === "writeSignatures" || q.kind === "save")).toBe(false);
});

it("keeps guarding a failed save until a signature is saved, reverted or cancelled", async () => {
  const invoke = fixture();
  const input = await editSignature();
  fireEvent.change(input, { target: { value: "alpha reply" } });
  expect(warnsBeforeLeaving()).toBe(false);
  fireEvent.change(input, { target: { value: "Change" } });
  await click("Cancel");
  expect(warnsBeforeLeaving()).toBe(false);
  await click("Edit signatures");
  fireEvent.change(screen.getByLabelText("Reply signature"), { target: { value: "Try again" } });
  invoke.mockRejectedValueOnce(Error("mail_storage"));
  await click("Save signatures");
  expect(warnsBeforeLeaving()).toBe(true);
  expect(screen.getByDisplayValue("Try again")).toBeTruthy();
  await click("Save signatures");
  expect(warnsBeforeLeaving()).toBe(false);
  expect(screen.getByRole("region", { name: "Signature preview" }).textContent).toContain("Try again");
});

async function findBetaMessage() {
  fireEvent.change(await screen.findByLabelText("Search scope"), {target:{value:""}});
  fireEvent.change(screen.getByRole("searchbox",{name:"Search cached mail"}), {target:{value:"message"}});
  await click("Search");
  fireEvent.click(await screen.findByRole("button",{name:/Supplier message/}));
  const reader=within(await screen.findByRole("article",{name:"Cached message"}));
  await reader.findByRole("button",{name:"Download message body"});
}

it("leaves a cross-account reply unsigned when the source signature belongs to a different account", async () => {
  const invoke = fixture("alpha");
  await findBetaMessage();
  await click("Reply to email");
  expect(screen.getByLabelText<HTMLSelectElement>("Mail account").value).toBe("beta");
  expect(body().value).toBe("");
  expect(screen.getByText(/Automatic signatures paused/)).toBeTruthy();
  expect(warnsBeforeLeaving()).toBe(false);
  expect(invoke.mock.calls.some(([q]) => q.kind === "writeSignatures" || q.kind === "save")).toBe(false);
});

it("selects the source signature on a cross-account reply and leaves the caret above it", async () => {
  const invoke = fixture();
  await findBetaMessage();
  const input = await editSignature();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  await click("Reply to email");
  expect(confirm).toHaveBeenCalledWith("Discard unsaved signature changes?");
  expect(input.value).toBe("Unfinished");
  expect(invoke.mock.calls.some(([q]) => q.kind === "replyDraft")).toBe(false);
  await click("Reply to email");
  expect(screen.queryByDisplayValue("Unfinished")).toBeNull();
  // The newly inserted reply signature is itself an unsaved draft change.
  expect(warnsBeforeLeaving()).toBe(true);
  await waitFor(()=>expect(document.activeElement).toBe(body()));
  expect(body().value).toBe("\n\n-- \nbeta reply");
  expect(body().selectionStart).toBe(0);
  fireEvent.change(body(), { target: { value: "Note\n\n-- \nbeta reply" } });
  fireEvent.change(body(), { target: { value: "\n\n-- \nbeta reply" } });
  expect(warnsBeforeLeaving()).toBe(true);
  fireEvent.change(body(), { target: { value: "" } });
  expect(warnsBeforeLeaving()).toBe(false);
  expect(invoke.mock.calls.some(([q])=>q.kind==="send" || q.kind==="save")).toBe(false);
});
