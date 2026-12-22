// The Vue unit's v2.test.ts, for the React part: token reset after send, optional fields, compact.
// The forms are filled here first, because the script checks the browser's validity before it sends.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import axe from "axe-core";
import { ContactForm } from "./index";
import { $, $$, answer, axeOptions, fill, flush, sentBody, submit, type } from "../test/helpers";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  delete (window as unknown as { turnstile?: unknown }).turnstile;
});
const send = async (form?: Element) => { submit(form); await act(flush); };
const axeIds = async () => (await axe.run(document.body, axeOptions)).violations.map((v) => v.id);
const ok = () => answer(200, '{"ok":true}');
const stubTurnstile = (reset: (widget: unknown) => void) => { (window as unknown as { turnstile: unknown }).turnstile = { reset }; };
const labels = () => $$("label").map((l) => l.textContent);

describe("Turnstile token reset", () => {
  test.each([
    ["a good answer", ok()],
    ["a failing answer", answer(500, "")],
    ["a dropped request", vi.fn(async () => { throw new Error("net"); })],
  ])("after %s the form's own widget is reset once", async (_n, fetchMock) => {
    vi.stubGlobal("fetch", fetchMock);
    const reset = vi.fn();
    stubTurnstile(reset);
    render(<ContactForm turnstileSiteKey="k" />);
    fill();
    await send();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(reset.mock.calls[0]![0]).toBe($(".cf-turnstile"));
  });
  test("two forms on a page: only the sending form's widget is reset", async () => {
    const reset = vi.fn();
    stubTurnstile(reset);
    render(<><ContactForm turnstileSiteKey="k" send={async () => true} /><ContactForm turnstileSiteKey="k" send={async () => true} /></>);
    const second = $$("form")[1]!;
    fill("form:nth-of-type(2)");
    await send(second);
    expect(reset.mock.calls).toEqual([[second.querySelector(".cf-turnstile")]]);
  });
  test("a custom sender that throws also resets", async () => {
    const reset = vi.fn();
    stubTurnstile(reset);
    render(<ContactForm turnstileSiteKey="k" send={async () => { throw new Error("x"); }} />);
    fill();
    await send();
    expect(reset).toHaveBeenCalledTimes(1);
  });
  test("no widget, no Turnstile script, or a reset that throws: the send still ends normally", async () => {
    vi.stubGlobal("fetch", ok());
    render(<ContactForm />);
    fill();
    await send();
    expect($(".gw-contact-ok")).not.toBeNull();
    cleanup();
    stubTurnstile(() => { throw new Error("not rendered"); });
    render(<ContactForm turnstileSiteKey="k" />);
    fill();
    await send();
    expect($(".gw-contact-ok")).not.toBeNull();
    expect($<HTMLButtonElement>("button")!.disabled).toBe(false);
  });
});

describe("optional fields", () => {
  test("by default there is no Company field and the body has no company and no website", async () => {
    const f = ok();
    vi.stubGlobal("fetch", f);
    render(<ContactForm />);
    expect($$("input:not([name=website])")).toHaveLength(2);
    fill();
    await send();
    expect(Object.keys(sentBody(f))).toEqual(["name", "email", "message"]);
  });
  test("the trap field is hidden from people, and is sent only when something filled it", async () => {
    const f = ok();
    vi.stubGlobal("fetch", f);
    render(<ContactForm />);
    const trap = $<HTMLInputElement>('input[name="website"]')!;
    expect(trap.tabIndex).toBe(-1);
    expect(trap.getAttribute("autocomplete")).toBe("off");
    expect(trap.parentElement!.getAttribute("aria-hidden")).toBe("true");
    fill();
    type('input[name="website"]', "http://spam.example.test");
    await send();
    expect(sentBody(f).website).toBe("http://spam.example.test");
  });
  test("showCompany adds an optional Company field that is sent", async () => {
    const f = ok();
    vi.stubGlobal("fetch", f);
    render(<ContactForm showCompany />);
    const company = $<HTMLInputElement>('input[autocomplete="organization"]')!;
    expect(company.required).toBe(false);
    expect($(`label[for="${company.id}"]`)!.textContent).toBe("Company (optional)");
    fill();
    type('[name="company"]', "Acme");
    await send();
    expect(sentBody(f).company).toBe("Acme");
  });
  test("requireName=false and requireMessage=false make those fields optional and say so; Email stays required", () => {
    render(<ContactForm requireName={false} requireMessage={false} />);
    expect($<HTMLInputElement>('input[autocomplete="name"]')!.required).toBe(false);
    expect($<HTMLTextAreaElement>("textarea")!.required).toBe(false);
    expect($<HTMLInputElement>('input[type="email"]')!.required).toBe(true);
    expect(labels()).toEqual(["Name (optional)", "Email", "Message (optional)"]);
  });
  test("the words are replaceable", () => {
    render(<ContactForm showCompany requireName={false} labels={{ company: "Firma", optional: "(valgfritt)" }} />);
    expect(labels()).toContain("Firma (valgfritt)");
  });
});

describe("compact", () => {
  test("Name and Email only, a full-width button, a compact widget; Company is not drawn even if asked", async () => {
    const f = ok();
    vi.stubGlobal("fetch", f);
    render(<ContactForm compact showCompany turnstileSiteKey="k" />);
    expect($$("input:not([name=website])")).toHaveLength(2);
    expect($("textarea")).toBeNull();
    expect($("form")!.classList.contains("gw-contact-compact")).toBe(true);
    expect($(".cf-turnstile")!.getAttribute("data-size")).toBe("compact");
    fill();
    await send();
    expect(sentBody(f)).toEqual({ name: "Ana", email: "ana@example.test", message: "" });
  });
  test("the normal widget has no size attribute", () => {
    render(<ContactForm turnstileSiteKey="k" />);
    expect($(".cf-turnstile")!.hasAttribute("data-size")).toBe(false);
  });
  test("axe: no violations for compact, and for all optional fields", async () => {
    render(<ContactForm compact />);
    expect(await axeIds()).toEqual([]);
    cleanup();
    render(<ContactForm showCompany requireName={false} requireMessage={false} />);
    expect(await axeIds()).toEqual([]);
  });
});
