// Ported from web-units/newsletter-signup's tests, plus the no-script form, the trap field and the script.
import { cleanup, render } from "@testing-library/react";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { $, $$, answer, axeOptions, flush, sentBody, submit, type } from "../test/helpers";
import { enhanceNewsletterSignups } from "./enhance";
import { NewsletterSignup } from "./NewsletterSignup";
import { postJson } from "./send";

afterEach(() => { cleanup(); document.body.innerHTML = ""; vi.unstubAllGlobals(); });
const send = async (email = "a@example.test") => {
  type('[name="email"]', email);
  submit();
  await flush();
};
const input = () => $<HTMLInputElement>('[name="email"]')!;
const button = () => $<HTMLButtonElement>("button")!;
/** A built page: the server's HTML, then only the script. */
const built = (el = <NewsletterSignup />) => {
  document.body.innerHTML = renderToString(el);
  return enhanceNewsletterSignups();
};

describe.each([["in a React app", (el = <NewsletterSignup />) => { render(el); }], ["on a built page", (el = <NewsletterSignup />) => { built(el); }]] as const)("sending, %s", (_n, show) => {
  test("posts { email } as JSON to /api/newsletter by default, then thanks and clears the field", async () => {
    const fetchMock = answer(200, "");
    vi.stubGlobal("fetch", fetchMock);
    show();
    await send();
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/newsletter");
    expect(fetchMock.mock.calls[0]![1]!.method).toBe("POST");
    expect(sentBody(fetchMock)).toEqual({ email: "a@example.test" });
    expect($(".gw-news-ok")!.textContent).toBe("You're subscribed — thanks!");
    expect(input().value).toBe("");
  });
  test("actionUrl changes the address", async () => {
    const fetchMock = answer(200);
    vi.stubGlobal("fetch", fetchMock);
    show(<NewsletterSignup actionUrl="/subscribe" />);
    await send();
    expect(fetchMock.mock.calls[0]![0]).toBe("/subscribe");
  });
  test.each([["a non-2xx answer", answer(500)], ["a network failure", vi.fn(async () => { throw new TypeError("offline"); })]])("%s shows the error line and keeps the address", async (_m, fetchMock) => {
    vi.stubGlobal("fetch", fetchMock);
    show();
    await send();
    expect($(".gw-news-error")!.textContent).toBe("Something went wrong. Try again.");
    expect(input().value).toBe("a@example.test");
    expect(button().disabled).toBe(false);
  });
});

describe("one send at a time, trap and validity", () => {
  test("while sending, the button is disabled and a second submit sends nothing", async () => {
    let release!: () => void;
    const sender = vi.fn(() => new Promise<void>((ok) => { release = ok; }));
    render(<NewsletterSignup send={sender} />);
    type('[name="email"]', "a@example.test");
    submit();
    expect(button().disabled).toBe(true);
    submit();
    release();
    await flush();
    expect(button().disabled).toBe(false);
    expect(sender).toHaveBeenCalledTimes(1);
    expect(sender).toHaveBeenCalledWith({ email: "a@example.test" });
  });
  test("an invalid address is not sent", async () => {
    const sender = vi.fn(async () => {});
    render(<NewsletterSignup send={sender} />);
    await send("nope");
    expect(sender).not.toHaveBeenCalled();
  });
  test("a filled trap field travels as website", async () => {
    const sender = vi.fn(async () => {});
    render(<NewsletterSignup send={sender} />);
    type('[name="website"]', "http://spam.example.test");
    await send();
    expect(sender).toHaveBeenCalledWith({ email: "a@example.test", website: "http://spam.example.test" });
  });
  test("the script twice adds no second listener, and its return takes it off", async () => {
    const fetchMock = answer(200);
    vi.stubGlobal("fetch", fetchMock);
    const off = built();
    enhanceNewsletterSignups();
    await send();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    off();
    type('[name="email"]', "b@example.test");
    expect(submit()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("words and structure", () => {
  test("heading, line and button label are props; the field's label and messages can be replaced", async () => {
    render(<NewsletterSignup heading="Join" subtitle="Monthly." buttonLabel="Sign up" labels={{ email: "E-post", failed: "Feil." }} send={async () => { throw new Error("x"); }} />);
    expect($("h2")!.textContent).toBe("Join");
    expect($(".gw-news-subtitle")!.textContent).toBe("Monthly.");
    expect(button().textContent).toBe("Sign up");
    expect($("label")!.textContent).toBe("E-post");
    await send();
    expect($(".gw-news-error")!.textContent).toBe("Feil.");
  });
  test("headingLevel and align are options; without a heading none is drawn", () => {
    render(<NewsletterSignup heading="Join" headingLevel={3} align="start" />);
    expect($("h3")!.textContent).toBe("Join");
    expect($("section")!.className).toBe("gw-news gw-news-start");
    cleanup();
    render(<NewsletterSignup />);
    expect($("h2")).toBeNull();
    expect($("section")!.className).toBe("gw-news");
  });
  test("the email field is labelled, and two signups on one page get different ids", () => {
    render(<><NewsletterSignup /><NewsletterSignup /></>);
    const inputs = $$<HTMLInputElement>('[name="email"]');
    expect(new Set(inputs.map((i) => i.id)).size).toBe(2);
    for (const i of inputs) expect($(`label[for="${i.id}"]`)).not.toBeNull();
  });
  test("the answer appears inside a polite live region that is in the page from the start", async () => {
    render(<NewsletterSignup send={async () => undefined} />);
    const live = $('[role="status"]')!;
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(live.children).toHaveLength(0);
    await send();
    expect(live.querySelector(".gw-news-ok")).not.toBeNull();
  });
  test("the server's HTML is a form that posts without script", () => {
    document.body.innerHTML = renderToString(<NewsletterSignup />);
    const form = $("form")!;
    expect(form.getAttribute("method")).toBe("post");
    expect(form.getAttribute("action")).toBe("/api/newsletter");
    expect(input().name).toBe("email");
    expect(input().required).toBe(true);
    expect(document.body.innerHTML).not.toMatch(/\son[a-z]+=/);
  });
  test("the server's HTML hydrates with no mismatch", async () => {
    const el = <NewsletterSignup heading="H" subtitle="S" />;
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
});

test("postJson: parsed JSON, text when not JSON, undefined when empty; throws outside 2xx", async () => {
  vi.stubGlobal("fetch", answer(200, '{"ok":true}'));
  expect(await postJson("/x", {})).toEqual({ ok: true });
  vi.stubGlobal("fetch", answer(200, "fine"));
  expect(await postJson("/x", {})).toBe("fine");
  vi.stubGlobal("fetch", answer(200, ""));
  expect(await postJson("/x", {})).toBeUndefined();
  vi.stubGlobal("fetch", answer(404));
  await expect(postJson("/x", {})).rejects.toThrow("404");
});

test("axe: no violations, before and after an error (jsdom; contrast is measured in Chrome)", async () => {
  render(<main><NewsletterSignup heading="Join" send={async () => { throw new Error("x"); }} /></main>);
  expect((await axe.run(document.body, axeOptions)).violations).toEqual([]);
  await send();
  expect((await axe.run(document.body, axeOptions)).violations).toEqual([]);
});

test("style: colours sit in --site-block variables and every box sizes with border-box", () => {
  const css = readFileSync(join(process.cwd(), "src", "newsletter-signup.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const bad = [...css.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/g)].filter((m) => !/var\(--site-block-[a-z-]+,\s*$/.test(css.slice(Math.max(0, m.index - 80), m.index)));
  expect(bad).toEqual([]);
  expect(css).toContain(".gw-news, .gw-news * { box-sizing: border-box; }");
});
