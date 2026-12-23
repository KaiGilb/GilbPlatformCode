// Ported from web-units/share-buttons' tests; the script's buttons are tried on a built page and in React.
import { cleanup, render } from "@testing-library/react";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { $, $$, axeOptions } from "../test/helpers";
import { enhanceAllShareButtons, enhanceShareButtons } from "./enhance";
import { ShareButtons } from "./ShareButtons";
import { defaultShareTargets, shareHref } from "./targets";

const writeText = vi.fn();
const PROPS = { url: "https://example.test/post?a=1&b=2", title: "Hello & welcome" };
beforeEach(() => {
  vi.useFakeTimers();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (navigator as { share?: unknown }).share;
});
const share = (fn: (data: unknown) => Promise<void>) => Object.defineProperty(navigator, "share", { value: fn, configurable: true });
const buttons = () => $$<HTMLButtonElement>("button");
const status = () => $("[role=status]")!;
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe("shareHref", () => {
  test("fills url, title and text, each URL-encoded, and the default links are the Vue unit's", () => {
    expect(shareHref("https://e.test/?u={url}&t={title}&x={text}", "https://a.test/p?q=1", "A B")).toBe(
      "https://e.test/?u=https%3A%2F%2Fa.test%2Fp%3Fq%3D1&t=A%20B&x=A%20B%20https%3A%2F%2Fa.test%2Fp%3Fq%3D1");
    expect(Object.fromEntries(defaultShareTargets.map((d) => [d.id, shareHref(d.href, "https://a.test/p", "T")]))).toEqual({
      x: "https://twitter.com/intent/tweet?url=https%3A%2F%2Fa.test%2Fp&text=T",
      facebook: "https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fa.test%2Fp",
      whatsapp: "https://wa.me/?text=T%20https%3A%2F%2Fa.test%2Fp",
      reddit: "https://www.reddit.com/submit?url=https%3A%2F%2Fa.test%2Fp&title=T",
      email: "mailto:?subject=T&body=https%3A%2F%2Fa.test%2Fp",
    });
  });
});

describe("the page with scripts off", () => {
  test("five links, the heading, an empty status, and no button at all", () => {
    document.body.innerHTML = renderToString(<ShareButtons {...PROPS} />);
    expect($$("a").map((a) => a.textContent)).toEqual([
      "Share on X (opens in a new tab)", "Share on Facebook (opens in a new tab)", "Share on WhatsApp (opens in a new tab)",
      "Share on Reddit (opens in a new tab)", "Share on email",
    ]);
    expect(buttons()).toEqual([]);
    expect($("input")).toBeNull();
    expect(status().textContent).toBe("");
    expect($(".gw-share-heading")!.textContent).toBe("Share");
    for (const a of $$("a").slice(0, 4)) expect([a.getAttribute("target"), a.getAttribute("rel")]).toEqual(["_blank", "noopener"]);
    expect($$("a")[4]!.hasAttribute("target")).toBe(false);
    expect($$("svg").every((s) => s.getAttribute("aria-hidden") === "true")).toBe(true);
  });
  test("words and targets are the host's, and the row can be centred", () => {
    document.body.innerHTML = renderToString(<ShareButtons {...PROPS} heading="" shareOn="Del på" newTabText="(ny fane)" align="center" targets={[{ id: "x", label: "X", href: "https://e.test/?u={url}", icon: "M0 0h1v1z" }]} />);
    expect($$("a").map((a) => a.textContent)).toEqual(["Del på X (ny fane)"]);
    expect($(".gw-share-heading")).toBeNull();
    expect($(".gw-share")!.className).toBe("gw-share gw-share-center");
  });
});

describe.each([
  ["in a React app", (props: Record<string, unknown> = {}) => { render(<ShareButtons {...PROPS} {...props} />); }],
  ["on a built page", (props: Record<string, unknown> = {}) => { document.body.innerHTML = renderToString(<ShareButtons {...PROPS} {...props} />); enhanceAllShareButtons(); }],
] as const)("the script's buttons, %s", (_n, show) => {
  test("copy only, when the browser has no share sheet; named from the data attribute", () => {
    show({ copyLabel: "Kopier lenke" });
    expect(buttons().map((b) => [b.type, b.textContent])).toEqual([["button", "Kopier lenke"]]);
  });
  test("copy writes the address, says copied in the same region, and clears after resetMs", async () => {
    show({ resetMs: 1500 });
    buttons()[0]!.click();
    await tick();
    expect(writeText).toHaveBeenCalledWith(PROPS.url);
    expect([status().textContent, status().classList.contains("gw-share-sr")]).toEqual(["Link copied", false]);
    await tick(1499);
    expect(status().textContent).toBe("Link copied");
    await tick(2);
    expect(status().textContent).toBe("");
  });
  test("a second copy restarts the timer", async () => {
    show();
    buttons()[0]!.click();
    await tick(1500);
    buttons()[0]!.click();
    await tick(1500);
    expect(status().textContent).toBe("Link copied");
    await tick(600);
    expect(status().textContent).toBe("");
  });
  test("when the clipboard refuses, it says so and shows the address selected; a later success removes it", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    show();
    buttons()[0]!.click();
    await tick();
    expect(status().textContent).toBe("Could not copy. Select the link below and copy it.");
    const f = $<HTMLInputElement>("input.gw-share-field")!;
    expect([f.readOnly, f.value, f.getAttribute("aria-label")]).toEqual([true, PROPS.url, "Link to copy"]);
    expect(document.activeElement).toBe(f);
    expect([f.selectionStart, f.selectionEnd]).toEqual([0, PROPS.url.length]);
    buttons()[0]!.click();
    await tick();
    expect($("input")).toBeNull();
    expect(status().textContent).toBe("Link copied");
  });
  test("no clipboard at all: the same fallback", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    show();
    buttons()[0]!.click();
    await tick();
    expect($("input.gw-share-field")).not.toBeNull();
  });
  test("the share sheet button where the browser has one; closing the sheet is not an error; empty words draw none", async () => {
    const sheet = vi.fn(async () => { throw new DOMException("closed", "AbortError"); });
    share(sheet);
    show();
    expect(buttons().map((b) => b.textContent)).toEqual(["Copy link", "More ways to share"]);
    buttons()[1]!.click();
    await tick();
    expect(sheet).toHaveBeenCalledWith({ url: PROPS.url, title: PROPS.title });
    expect(status().textContent).toBe("");
    cleanup();
    document.body.innerHTML = "";
    show({ shareSheetLabel: "" });
    expect(buttons()).toHaveLength(1);
  });
});

test("onCopy is told, with the newest callback", async () => {
  const first = vi.fn(), second = vi.fn();
  const r = render(<ShareButtons {...PROPS} onCopy={first} />);
  r.rerender(<ShareButtons {...PROPS} onCopy={second} />);
  buttons()[0]!.click();
  await tick();
  expect([first.mock.calls, second.mock.calls]).toEqual([[], [[true]]]);
  expect(buttons()).toHaveLength(1);
});

test("twice adds one set of buttons; off takes them away", () => {
  document.body.innerHTML = renderToString(<ShareButtons {...PROPS} />);
  const root = $<HTMLElement>(".gw-share")!;
  const off = enhanceShareButtons(root);
  expect(enhanceShareButtons(root)).toBe(off);
  expect(buttons()).toHaveLength(1);
  off();
  expect(buttons()).toEqual([]);
});

test("the server's HTML hydrates with no mismatch", async () => {
  vi.useRealTimers();
  const el = <ShareButtons {...PROPS} />;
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

test("axe: none before and after a failed copy", async () => {
  writeText.mockRejectedValue(new Error("denied"));
  render(<main><ShareButtons {...PROPS} /></main>);
  vi.useRealTimers();
  expect((await axe.run(document.body, axeOptions)).violations).toEqual([]);
  buttons()[0]!.click();
  await new Promise((ok) => setTimeout(ok, 0));
  expect((await axe.run(document.body, axeOptions)).violations).toEqual([]);
});

test("style: colours in variables, border-box, a 44 px target, no transition under reduced motion", () => {
  const style = readFileSync(join(process.cwd(), "src", "share-buttons.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const bad = [...style.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/g)].filter((m) => !/var\(--site-block-[a-z-]+,\s*$/.test(style.slice(Math.max(0, m.index - 80), m.index)));
  expect(bad).toEqual([]);
  expect(style).toContain(".gw-share, .gw-share * { box-sizing: border-box; }");
  expect(style).toContain("width: 2.75rem; height: 2.75rem");
  expect(style).toMatch(/prefers-reduced-motion: reduce\) \{ \.gw-share-btn \{ transition: none; \} \}/);
});
