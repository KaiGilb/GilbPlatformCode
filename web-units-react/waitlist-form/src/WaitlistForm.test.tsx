// Ported from web-units/waitlist-form's tests, each run where React runs and on a built page (server HTML
// plus the script alone).
import { cleanup, fireEvent, render } from "@testing-library/react";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { $, $$, answer, axeOptions, flush, sentBody, submit, type } from "../test/helpers";
import { enhanceWaitlistForm, enhanceWaitlistForms } from "./enhance";
import { defaultWaitlistFields, type WaitlistField } from "./types";
import { WaitlistForm } from "./WaitlistForm";

let offs: (() => void)[] = [];
afterEach(() => {
  offs.forEach((off) => off());
  offs = [];
  cleanup();
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  delete (window as { turnstile?: unknown }).turnstile;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const built = (el: ReactElement = <WaitlistForm />) => {
  document.body.innerHTML = renderToString(el);
  offs.push(enhanceWaitlistForms());
};
const email = () => $<HTMLInputElement>('[name="email"]')!;
const button = () => $<HTMLButtonElement>("button")!;
const live = () => $(".gw-wait-live")!;
const send = async (address = "a@example.test") => {
  type('[name="email"]', address);
  submit();
  await flush();
};
const text = (ids: string | null) => (ids ?? "").split(" ").filter(Boolean).map((id) => document.getElementById(id)!.textContent);

describe("what is drawn", () => {
  test("only email is required; every other label ends with the optional word; no experience answer is chosen", () => {
    built();
    const labels = $$(".gw-wait-label, .gw-wait-legend").map((l) => l.textContent);
    expect(labels).toEqual(["Name (optional)", "Email", "What would you like to build? (optional)", "Company (optional)", "Team size (optional)", "Experience building apps (optional)"]);
    expect($$("[required]")).toEqual([email()]);
    expect($$<HTMLInputElement>("input[type=radio]").filter((r) => r.checked)).toEqual([]);
  });
  test("the form posts without script, to actionUrl or to noScriptAction, with every control named", () => {
    document.body.innerHTML = renderToString(<WaitlistForm page="pricing" notice={{ text: "We keep it.", linkLabel: "Privacy", linkHref: "/privacy/", after: "." }} />);
    const form = $("form")!;
    expect([form.getAttribute("method"), form.getAttribute("action"), form.hasAttribute("novalidate")]).toEqual(["post", "/api/waitlist", false]);
    for (const c of $$<HTMLInputElement>("form input, form textarea")) expect(c.name).not.toBe("");
    const data = new FormData(form as HTMLFormElement);
    expect([data.get("page"), data.get("notice"), data.get("website")]).toEqual(["pricing", "We keep it. Privacy.", ""]);
    cleanup();
    document.body.innerHTML = renderToString(<WaitlistForm noScriptAction="/plain" />);
    expect($("form")!.getAttribute("action")).toBe("/plain");
  });
  test("choices are radio groups: pills and tiles, two columns, help under a tile and not on a pill", () => {
    const fields: WaitlistField[] = [
      { name: "a", kind: "choice", label: "A", look: "pills", options: [{ value: "1", label: "One", help: "no" }] },
      { name: "b", kind: "choice", label: "B", columns: 2, defaultValue: "2", options: [{ value: "1", label: "One", help: "yes" }, { value: "2", label: "Two" }] },
    ];
    built(<WaitlistForm fields={fields} />);
    expect($$("fieldset legend")).toHaveLength(2);
    expect($$(".gw-wait-options").map((o) => o.className)).toEqual(["gw-wait-options gw-wait-options-pills", "gw-wait-options gw-wait-options-tiles gw-wait-options-two"]);
    expect($$(".gw-wait-option-help").map((h) => h.textContent)).toEqual(["yes"]);
    expect($<HTMLInputElement>('[name="b"]:checked')!.value).toBe("2");
  });
  test("help, placeholder, rows, autocomplete and the email field's attributes", () => {
    built(<WaitlistForm fields={[{ name: "n", kind: "text", label: "N", help: "Help", placeholder: "p", autocomplete: "name" }, { name: "t", kind: "textarea", label: "T" }, { name: "e", kind: "email", label: "E" }]} />);
    expect(text($('[name="n"]')!.getAttribute("aria-describedby"))).toEqual(["Help"]);
    expect([$('[name="n"]')!.getAttribute("placeholder"), $('[name="n"]')!.getAttribute("autocomplete")]).toEqual(["p", "name"]);
    expect($("textarea")!.getAttribute("rows")).toBe("4");
    expect([$('[name="e"]')!.getAttribute("autocapitalize"), $('[name="e"]')!.getAttribute("spellcheck")]).toEqual(["none", "false"]);
  });
  test("names that look like another part's id give no duplicate id, and two forms share none", () => {
    const fields: WaitlistField[] = [
      { name: "email", kind: "email", label: "E", help: "h" }, { name: "email-help", kind: "text", label: "F" }, { name: "help-email", kind: "text", label: "G" },
      { name: "a", kind: "choice", label: "A", options: [{ value: "bc", label: "x" }] }, { name: "ab", kind: "choice", label: "B", options: [{ value: "c", label: "y" }] },
    ];
    render(<><WaitlistForm fields={fields} /><WaitlistForm fields={fields} /></>);
    const ids = $$("[id]").map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  test("maxWidth, the honeypot and its clash, words and the route link", () => {
    const Route = ({ to, children }: { to?: string; children?: React.ReactNode }) => <a data-route={to}>{children}</a>;
    built(<WaitlistForm maxWidth="none" honeypot={{ name: "email", label: "x" }} labels={{ submit: "Join", optional: "(valgfritt)" }} linkComponent={Route} notice={{ text: "T", linkLabel: "L", linkHref: "/p/" }} />);
    expect($(".gw-wait")!.getAttribute("style")).toBe("--gw-wait-max:none");
    expect($(".gw-wait-trap")).toBeNull();
    expect(button().textContent).toBe("Join");
    expect($(".gw-wait-opt")!.textContent).toBe(" (valgfritt)");
    expect($<HTMLElement>("[data-route]")!.dataset.route).toBe("/p/");
    cleanup();
    built(<WaitlistForm honeypot={null} />);
    expect($(".gw-wait-trap")).toBeNull();
  });
  test("a notice with a label but no link stores only what was shown", () => {
    built(<WaitlistForm notice={{ text: "Sentence", linkLabel: "Unused", after: "!" }} />);
    expect($(".gw-wait-notice")!.textContent).toBe("Sentence!");
    expect($<HTMLInputElement>('[name="notice"]')!.value).toBe("Sentence!");
  });
});

describe.each([["in a React app", (el: ReactElement = <WaitlistForm />) => { render(el); }], ["on a built page", built]] as const)("sending, %s", (_n, show) => {
  test("a bad email is marked invalid, described by the error, focused and not sent; fixing it clears it", async () => {
    const fetchMock = answer(200);
    vi.stubGlobal("fetch", fetchMock);
    show();
    await send("nope");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(email().getAttribute("aria-invalid")).toBe("true");
    expect(text(email().getAttribute("aria-describedby"))).toEqual(["Enter an email address like name@example.com."]);
    expect(document.activeElement).toBe(email());
    type('[name="email"]', "a@example.test");
    expect(email().hasAttribute("aria-invalid")).toBe(false);
    expect($(".gw-wait-field-error")).toBeNull();
  });
  test("a good submit sends trimmed answers, then shows the thank-you and moves focus to its heading", async () => {
    const fetchMock = answer(200);
    vi.stubGlobal("fetch", fetchMock);
    const onSent = vi.fn();
    show(<WaitlistForm page="p" onSent={onSent} notice={{ text: "N" }} />);
    type('[name="name"]', "  Ana  ");
    fireEvent.click($<HTMLInputElement>('[name="experience"][value="i-code"]')!);
    await send(" a@example.test ");
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/waitlist");
    expect(sentBody(fetchMock)).toEqual({ name: "Ana", email: "a@example.test", experience: "i-code", page: "p", notice: "N", website: "" });
    expect($<HTMLFormElement>("form")!.hidden).toBe(true);
    expect($<HTMLElement>(".gw-wait-sent")!.hidden).toBe(false);
    expect(document.activeElement).toBe($("h2"));
    expect($("h2")!.textContent).toBe("You're on the list.");
    if (_n === "in a React app") expect(onSent).toHaveBeenCalledWith(sentBody(fetchMock));
  });
  test.each([500, 404])("a %i answer shows the error, keeps the answers", async (status) => {
    vi.stubGlobal("fetch", answer(status));
    show();
    await send();
    expect($(".gw-wait-fail")!.textContent).toBe("That did not go through. Your answers are kept; please try again.");
    expect(email().value).toBe("a@example.test");
    expect($<HTMLFormElement>("form")!.hidden).toBe(false);
    expect(button().disabled).toBe(false);
  });
});

describe("one send, falsy answers, words while sending", () => {
  test.each([false, 0, null, ""])("a falsy answer (%j) is not sent", async (value) => {
    const onFailed = vi.fn();
    render(<WaitlistForm send={async () => value} onFailed={onFailed} />);
    await send();
    expect($(".gw-wait-fail")).not.toBeNull();
    expect(onFailed).toHaveBeenCalledTimes(1);
  });
  test("while sending the button is disabled and the live region holds the word; a second submit sends once", async () => {
    let release!: (v: unknown) => void;
    const sender = vi.fn(() => new Promise((ok) => { release = ok; }));
    render(<WaitlistForm send={sender} />);
    expect(live().getAttribute("aria-live")).toBe("polite");
    expect(live().textContent).toBe("");
    type('[name="email"]', "a@example.test");
    submit();
    expect([button().disabled, button().textContent, live().textContent]).toEqual([true, "Sending…", "Sending…"]);
    submit();
    release(true);
    await flush();
    expect(sender).toHaveBeenCalledTimes(1);
  });
  test("new callbacks on a re-render are used, without taking the script off", async () => {
    const first = vi.fn(), second = vi.fn();
    const r = render(<WaitlistForm send={async () => true} onSent={first} />);
    r.rerender(<WaitlistForm send={async () => true} onSent={second} />);
    await send();
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1]);
  });
});

describe("errors", () => {
  test("every problem at once, on a required choice and a too-long text; typing never adds one", async () => {
    built(<WaitlistForm fields={[
      { name: "t", kind: "textarea", label: "T", maxLength: 3 },
      { name: "c", kind: "choice", label: "C", required: true, options: [{ value: "1", label: "One" }] },
    ]} />);
    type('[name="t"]', "ab");
    expect($(".gw-wait-field-error")).toBeNull();
    type('[name="t"]', "abcdef");
    expect($(".gw-wait-field-error")).toBeNull();
    submit();
    await flush();
    expect($$(".gw-wait-field-error").map((p) => p.textContent)).toEqual(["This is longer than 3 characters.", "This one is needed."]);
    expect($("fieldset")!.getAttribute("aria-invalid")).toBe("true");
    expect($("fieldset .gw-wait-field-error")).not.toBeNull();
    expect($('[type="radio"]')!.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe($("textarea"));
    fireEvent.click($('[type="radio"]')!);
    expect($("fieldset .gw-wait-field-error")).toBeNull();
    expect($$(".gw-wait-field-error")).toHaveLength(1);
  });
  test("an invalid choice as the first problem takes the focus", async () => {
    built(<WaitlistForm fields={[{ name: "c", kind: "choice", label: "C", required: true, options: [{ value: "1", label: "One" }] }]} />);
    submit();
    expect(document.activeElement).toBe($('[type="radio"]'));
  });
});

describe("the thank-you", () => {
  test("content of the site's own with no heading: focus lands on the wrapper; a heading takes it", async () => {
    render(<WaitlistForm send={async () => true} sentContent={<p>Thanks</p>} />);
    await send();
    expect(document.activeElement).toBe($(".gw-wait-sent"));
    cleanup();
    render(<WaitlistForm send={async () => true} sentContent={<h3 tabIndex={-1}>Yes</h3>} />);
    await send();
    expect(document.activeElement).toBe($("h3"));
  });
  test("headingLevel", () => {
    built(<WaitlistForm headingLevel={3} />);
    expect($("h3")!.textContent).toBe("You're on the list.");
  });
});

describe("Turnstile", () => {
  const fake = (token = "tok") => {
    const api = { render: vi.fn(() => "w1"), getResponse: vi.fn(() => token), reset: vi.fn(), remove: vi.fn() };
    (window as { turnstile?: unknown }).turnstile = api;
    return api;
  };
  const scripts = () => $$("script").length;
  test("no key: no box and never a script", () => {
    built();
    fireEvent.focusIn(email());
    fireEvent.pointerDown(email());
    expect($(".gw-wait-turnstile")).toBeNull();
    expect(scripts()).toBe(0);
  });
  test.each(["focusIn", "pointerDown"] as const)("nothing before the form is touched; %s adds the script once", (type) => {
    built(<><WaitlistForm turnstileSiteKey="k" /></>);
    expect(scripts()).toBe(0);
    fireEvent[type](email());
    fireEvent[type](email());
    expect($$<HTMLScriptElement>("script").map((s) => s.getAttribute("src"))).toEqual(["https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"]);
  });
  test("two forms share one script tag", () => {
    built(<><WaitlistForm turnstileSiteKey="k" /><WaitlistForm turnstileSiteKey="k" /></>);
    for (const i of $$('[name="email"]')) fireEvent.focusIn(i);
    expect(scripts()).toBe(1);
  });
  test("a send before the token waits, then sends it; success removes the widget", async () => {
    let token = "";
    built(<WaitlistForm turnstileSiteKey="k" />);
    const api = fake();
    api.getResponse.mockImplementation(() => token);
    const fetchMock = answer(200);
    vi.stubGlobal("fetch", fetchMock);
    type('[name="email"]', "a@example.test");
    submit();
    await new Promise((ok) => setTimeout(ok, 150));
    expect(fetchMock).not.toHaveBeenCalled();
    token = "tok-1";
    await new Promise((ok) => setTimeout(ok, 200));
    expect(sentBody(fetchMock).turnstileToken).toBe("tok-1");
    expect(api.render).toHaveBeenCalledWith($(".gw-wait-turnstile"), { sitekey: "k" });
    expect(api.remove).toHaveBeenCalledWith("w1");
  });
  test("when the token does not arrive the error shows and nothing is sent; a failed send resets the widget", async () => {
    const api = fake("");
    built(<WaitlistForm turnstileSiteKey="k" tokenWaitMs={120} />);
    const fetchMock = answer(500);
    vi.stubGlobal("fetch", fetchMock);
    await send();
    await new Promise((ok) => setTimeout(ok, 300));
    expect($(".gw-wait-fail")).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    api.getResponse.mockReturnValue("t2");
    await send();
    expect(api.reset).toHaveBeenCalledWith("w1");
  });
  test("taking the script off removes the widget", () => {
    const api = fake();
    const r = render(<WaitlistForm turnstileSiteKey="k" />);
    fireEvent.focusIn(email());
    r.unmount();
    expect(api.remove).toHaveBeenCalledWith("w1");
  });
});

test("twice adds no second listener; off puts the browser's own checking back", async () => {
  const fetchMock = answer(200);
  vi.stubGlobal("fetch", fetchMock);
  document.body.innerHTML = renderToString(<WaitlistForm />);
  const root = $(".gw-wait")!;
  const off = enhanceWaitlistForm(root as HTMLElement);
  expect(enhanceWaitlistForm(root as HTMLElement)).toBe(off);
  expect($<HTMLFormElement>("form")!.noValidate).toBe(true);
  off();
  expect($<HTMLFormElement>("form")!.noValidate).toBe(false);
  expect(submit()).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("the server's HTML hydrates with no mismatch", async () => {
  const el = <WaitlistForm turnstileSiteKey="k" notice={{ text: "N" }} fields={defaultWaitlistFields} />;
  const host = document.createElement("div");
  host.innerHTML = renderToString(el);
  document.body.appendChild(host);
  const errors: unknown[] = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const spy = vi.spyOn(console, "error").mockImplementation((...a) => { errors.push(a); });
  const root = await act(async () => hydrateRoot(host, el, { onRecoverableError: (e) => errors.push(e) }));
  expect(errors).toEqual([]);
  await act(async () => root.unmount());
  spy.mockRestore();
});

test("axe: none idle, with errors, after a failed send and on the thank-you", async () => {
  render(<main><WaitlistForm send={async (b) => b.name === "yes"} notice={{ text: "N", linkLabel: "L", linkHref: "/p/" }} /></main>);
  const run = async () => (await axe.run(document.body, axeOptions)).violations.map((v) => v.id);
  expect(await run()).toEqual([]);
  submit();
  expect(await run()).toEqual([]);
  await send();
  expect(await run()).toEqual([]);
  type('[name="name"]', "yes");
  submit();
  await flush();
  expect(await run()).toEqual([]);
});

test("style: colours sit in --site-block variables, and the README names every one the style reads", () => {
  const css = readFileSync(join(process.cwd(), "src", "waitlist-form.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(css).toContain(".gw-wait, .gw-wait * { box-sizing: border-box; }");
  const readme = readFileSync(join(process.cwd(), "README.md"), "utf8");
  for (const name of new Set(css.match(/--site-block-[a-z-]+/g))) expect(readme, name).toContain(name);
});
