// The built page: the server's HTML, no React in the browser, and the plain script.
import { afterEach, describe, expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ContactForm } from "./ContactForm";
import { enhanceContactForm, enhanceContactForms } from "./enhance";
import { $, $$, answer, fill, flush, sentBody, submit } from "../test/helpers";

afterEach(() => { document.body.innerHTML = ""; vi.unstubAllGlobals(); });
const page = (html = renderToStaticMarkup(<ContactForm />)) => {
  document.body.innerHTML = html;
  return $<HTMLFormElement>("form")!;
};

describe("with scripts off", () => {
  test("a real form that posts to the action address, with named fields", () => {
    const form = page(renderToStaticMarkup(<ContactForm actionUrl="/api/x" showCompany />));
    expect(form.getAttribute("method")).toBe("post");
    expect(form.getAttribute("action")).toBe("/api/x");
    expect(form.getAttribute("data-enhance")).toBe("contact-form");
    fill();
    expect([...new FormData(form)]).toEqual([
      ["name", "Ana"], ["company", ""], ["email", "ana@example.test"], ["message", "Hello there"], ["website", ""],
    ]);
    expect($<HTMLButtonElement>("button")!.type).toBe("submit");
    expect(submit()).toBe(true);
  });
  test("a compact form posts no message field", () => {
    const form = page(renderToStaticMarkup(<ContactForm compact />));
    expect([...new FormData(form).keys()]).toEqual(["name", "email", "website"]);
  });
});

describe("with the plain script", () => {
  test("enhanceContactForms makes the built form send in place, once, with the words from the page", async () => {
    const f = answer(200, "true");
    vi.stubGlobal("fetch", f);
    page(renderToStaticMarkup(<ContactForm labels={{ sending: "Sender", sent: "Takk", send: "Send" }} />));
    enhanceContactForms();
    fill();
    expect(submit()).toBe(false);
    expect($("button")!.textContent).toBe("Sender");
    await flush();
    expect(f).toHaveBeenCalledTimes(1);
    expect(sentBody(f)).toEqual({ name: "Ana", email: "ana@example.test", message: "Hello there" });
    expect($(".gw-contact-ok")!.textContent).toBe("Takk");
    expect($("button")!.textContent).toBe("Send");
  });
  test("enhancing twice, by either function, sends once", async () => {
    const f = answer(200, "true");
    vi.stubGlobal("fetch", f);
    const form = page();
    enhanceContactForms();
    enhanceContactForms();
    enhanceContactForm(form);
    fill();
    submit();
    await flush();
    expect(f).toHaveBeenCalledTimes(1);
    expect($$(".gw-contact-note")).toHaveLength(1);
  });
  test("the script first, the component's sender after: still one send, by that sender", async () => {
    const f = answer(200, "true");
    vi.stubGlobal("fetch", f);
    const form = page();
    enhanceContactForms();
    const sender = vi.fn(async () => true);
    enhanceContactForm(form, { send: sender });
    fill();
    submit();
    await flush();
    expect([sender.mock.calls.length, f.mock.calls.length]).toEqual([1, 0]);
  });
  test("the returned function takes the script off: the normal send goes through again", async () => {
    const f = answer(200, "true");
    vi.stubGlobal("fetch", f);
    page();
    const off = enhanceContactForms();
    off();
    fill();
    expect(submit()).toBe(true);
    await flush();
    expect(f).not.toHaveBeenCalled();
  });
  test("an old take-off does not remove a newer enhancement", () => {
    vi.stubGlobal("fetch", answer(200, "true"));
    const form = page();
    const first = enhanceContactForm(form);
    first();
    enhanceContactForm(form);
    first();
    fill();
    expect(submit()).toBe(false);
  });
  test("taken off and put on again while a send is on its way: still one send", async () => {
    let release!: (v: unknown) => void;
    const sender = vi.fn(() => new Promise((ok) => { release = ok; }));
    const form = page();
    const off = enhanceContactForm(form, { send: sender });
    fill();
    submit();
    off();
    enhanceContactForm(form, { send: sender });
    submit();
    expect(sender).toHaveBeenCalledTimes(1);
    release(true);
    await flush();
    expect($<HTMLButtonElement>("button")!.disabled).toBe(false);
  });
  test("two forms on one page each send their own", async () => {
    const f = answer(200, "true");
    vi.stubGlobal("fetch", f);
    page(renderToStaticMarkup(<><ContactForm actionUrl="/a" /><ContactForm actionUrl="/b" /></>));
    enhanceContactForms();
    fill("form:nth-of-type(2)");
    submit($$("form")[1]!);
    await flush();
    expect(f.mock.calls.map((c) => c[0])).toEqual(["/b"]);
    expect($$("form")[0]!.querySelector(".gw-contact-note")).toBeNull();
  });
  test("only contact forms, and only under the given root", () => {
    const one = renderToStaticMarkup(<ContactForm />);
    page(`<div id="a">${one}</div><div id="b">${one}</div><form id="other"></form>`);
    enhanceContactForms($("#a")!);
    expect(submit($("#a form")!)).toBe(false);
    expect(submit($("#b form")!)).toBe(true);
    expect(submit($("#other")!)).toBe(true);
  });
  test("a form that is not this unit's markup, or whose submit was already stopped, is left alone", async () => {
    const f = answer(200, "true");
    vi.stubGlobal("fetch", f);
    page('<form data-enhance="contact-form"></form>');
    enhanceContactForms();
    expect(submit()).toBe(true);
    const form = page();
    form.addEventListener("submit", (e) => e.preventDefault());
    enhanceContactForms();
    fill();
    submit(form);
    await flush();
    expect(f).not.toHaveBeenCalled();
  });
});
