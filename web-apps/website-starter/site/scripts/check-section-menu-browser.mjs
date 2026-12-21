#!/usr/bin/env node
/**
 * check-section-menu-browser.mjs — the header's section menu, before and after hydration, in real browsers.
 *
 * Why a real browser: the menu works before the page's script runs (a native <details> whose <summary> opens
 * the panel) and the script takes over later. Whether a panel the visitor opened survives the takeover, and
 * whether a menu nobody touched stays shut, depends on the browser engine and on the site's router; jsdom
 * cannot show either (found in tester rounds 9-10). So this check serves the built site, holds the
 * page's scripts back where a case needs "before hydration", acts as a visitor does, lets the scripts run,
 * and reads the panel three times (about 0.5 s, 2 s and 3.5 s after takeover), on 3 pages, in Chromium, Firefox
 * and WebKit.
 *
 * Cases, each on every page and engine:
 *   - untouched: nobody touches the menu; it must stay closed at every reading.
 *   - desktop Enter before hydration: it must stay open, focus inside the panel, at every reading.
 *   - phone tap before hydration: the same.
 *   - reload after opening (scripts running): the reloaded page has the menu closed.
 *   - back after opening: open the menu, follow a page link in it, go Back; the menu is closed there.
 *   - open then close by Close, by Esc and by the button: closed each time, the address unchanged.
 *   - the engine opens <details> itself after takeover (a link to the panel's id, then an outside open, as
 *     find-in-page does): the menu did not open, so it must stay closed and the button collapsed (D26, D31).
 *   At every reading, the button's state agrees with the menu's: aria-expanded (after takeover), <details>.open
 *   and, in Chromium, the accessibility tree's expanded state of the button (D29).
 *   And in every case the whole address (path, query and fragment) is what the visitor's own navigation made
 *   it: opening and closing the menu never changes it (D25).
 *
 * Usage: node scripts/check-section-menu-browser.mjs [distDir=dist] [port=5288]
 *   Build first (`npm run build`). Browsers: Playwright's (`npx playwright install chromium firefox webkit`,
 *   into the folder PLAYWRIGHT_BROWSERS_PATH names).
 * Exit 0 PASS (every engine x page x case), 1 FAIL, 2 could not run.
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { chromium, firefox, webkit, devices } from "playwright";

const dist = resolve(process.argv[2] ?? "dist");
const port = Number(process.argv[3] ?? 5288);
const PAGES = ["/", "/about/", "/blog/"];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".avif": "image/avif" };

// A plain static server for dist/ (no extra dependency): /about/ -> about/index.html.
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  for (const f of [join(dist, path), join(dist, path, "index.html"), join(dist, `${path}.html`)]) {
    try {
      if ((await stat(f)).isFile()) {
        res.writeHead(200, { "content-type": TYPES[extname(f)] ?? "application/octet-stream" });
        return res.end(await readFile(f));
      }
    } catch {}
  }
  res.writeHead(404).end();
});
await new Promise((ok, no) => server.once("error", no).listen(port, "127.0.0.1", ok)).catch((e) => {
  console.error(`could not serve ${dist} on ${port}: ${e.message}`);
  process.exit(2);
});
const base = `http://127.0.0.1:${port}`;
const PANEL = "[data-testid='section-menu-panel']";
const TRIGGER = "[data-testid='section-menu-trigger']";

/** In Chromium, the accessibility tree's expanded state of the menu's button; null elsewhere. */
async function axExpanded(page) {
  if (page.context().browser()?.browserType().name() !== "chromium") return null;
  const cdp = await page.context().newCDPSession(page);
  try {
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    const n = nodes.find((x) => String(x.name?.value ?? "").startsWith("Go to — you are on") || String(x.name?.value ?? "").startsWith("Go to — you are in"));
    const p = (n?.properties ?? []).find((q) => q.name === "expanded");
    return p ? Boolean(p.value?.value) : false;
  } finally {
    await cdp.detach();
  }
}

/** The panel's state: data-open, computed visibility, focus, the address, and the button's expanded state. */
async function reading(page) {
  const r = await page.evaluate(([sel, trig]) => {
    const el = document.querySelector(sel);
    const t = document.querySelector(trig);
    return {
      ariaExpanded: t?.getAttribute("aria-expanded") ?? null,
      detailsOpen: !!t?.closest("details")?.open,
      open: el?.getAttribute("data-open"),
      vis: el ? getComputedStyle(el).visibility : "none",
      focusIn: !!document.activeElement?.closest(sel),
      hash: location.hash,
      href: location.href,
      enhanced: !!document.querySelector(".sm-root.is-enhanced"),
    };
  }, [PANEL, TRIGGER]);
  r.axExpanded = await axExpanded(page);
  return r;
}
/** The button says the same as the menu: <details>.open, aria-expanded (after takeover) and the AX tree (Chromium). */
const agrees = (r, want) =>
  r.detailsOpen === want && (!r.enhanced || r.ariaExpanded === String(want)) && (r.axExpanded === null || r.axExpanded === want);
const isOpen = (r) => r.open === "true" && r.vis === "visible" && agrees(r, true);
const isClosed = (r) => r.open !== "true" && r.vis !== "visible" && agrees(r, false);

/** Loads `path` with every script held until `release()`; resolves once the server HTML's button is visible. */
async function loadHeld(page, path) {
  let release;
  const gate = new Promise((ok) => (release = ok));
  await page.route("**/*.js", async (route) => { await gate; await route.continue(); });
  await page.goto(base + path, { waitUntil: "commit" });
  await page.waitForSelector(TRIGGER, { state: "visible" });
  return async () => {
    release();
    await page.waitForSelector(".sm-root.is-enhanced", { timeout: 20000 });
    await page.unroute("**/*.js");
  };
}

/** Three readings after takeover: about 0.5 s, 2 s and 3.5 s. Returns [a, b], where b is the latest of the
 * later two that disagrees with a (or the 3.5 s one), so a late change shows up in b. */
async function twoReadings(page) {
  await page.waitForTimeout(500);
  const a = await reading(page);
  await page.waitForTimeout(1500);
  const b2 = await reading(page);
  await page.waitForTimeout(1500);
  const b35 = await reading(page);
  const same = (x, y) => x.open === y.open && x.vis === y.vis && x.href === y.href && x.detailsOpen === y.detailsOpen && x.ariaExpanded === y.ariaExpanded && x.axExpanded === y.axExpanded;
  return [a, same(a, b2) ? b35 : b2];
}
/** The address the visitor's own navigation made: path, query and fragment. */
const at = (path) => `${base}${path}`;

const DESKTOP = { viewport: { width: 1280, height: 800 } };
const PHONE = (engine) => {
  const d = { ...devices["iPhone 13"] };
  delete d.defaultBrowserType;
  if (engine === "firefox") delete d.isMobile; // Firefox does not emulate isMobile; touch stays.
  return d;
};

const CASES = [
  { name: "untouched (stays closed)", ctx: () => DESKTOP, run: async (page, path) => {
    const go = await loadHeld(page, path);
    await go();
    const [a, b] = await twoReadings(page);
    return { ok: isClosed(a) && isClosed(b) && a.href === at(path) && b.href === at(path), detail: [a, b] };
  } },
  { name: "desktop Enter before hydration", ctx: () => DESKTOP, run: async (page, path) => {
    const go = await loadHeld(page, path);
    await page.focus(TRIGGER);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    const before = await reading(page);
    await go();
    const [a, b] = await twoReadings(page);
    return { ok: !before.enhanced && before.vis === "visible" && isOpen(a) && isOpen(b) && a.focusIn && b.focusIn && before.href === at(path) && a.href === at(path) && b.href === at(path), detail: [before, a, b] };
  } },
  { name: "phone tap before hydration", ctx: PHONE, run: async (page, path) => {
    const go = await loadHeld(page, path);
    await page.tap(TRIGGER);
    await page.waitForTimeout(200);
    const before = await reading(page);
    await go();
    const [a, b] = await twoReadings(page);
    return { ok: !before.enhanced && before.vis === "visible" && isOpen(a) && isOpen(b) && a.focusIn && b.focusIn && before.href === at(path) && a.href === at(path) && b.href === at(path), detail: [before, a, b] };
  } },
  { name: "reload after opening", ctx: () => DESKTOP, run: async (page, path) => {
    await page.goto(base + path);
    await page.waitForSelector(".sm-root.is-enhanced", { timeout: 20000 });
    await page.click(TRIGGER);
    await page.waitForTimeout(300);
    const opened = await reading(page);
    // Move the pointer off the button first: a pointer resting on the button opens the menu at takeover by
    // design (a hover carried over), which is not what this case asks about.
    await page.mouse.move(5, 700);
    await page.reload();
    await page.waitForSelector(".sm-root.is-enhanced", { timeout: 20000 });
    const [a, b] = await twoReadings(page);
    return { ok: isOpen(opened) && opened.href === at(path) && isClosed(a) && isClosed(b) && b.href === at(path), detail: [opened, a, b] };
  } },
  { name: "open then close by Close, by Esc and by the button: the address never changes", ctx: () => DESKTOP, run: async (page, path) => {
    await page.goto(at(path) + "?q=1");
    await page.waitForSelector(".sm-root.is-enhanced", { timeout: 20000 });
    const want = at(path) + "?q=1";
    const seen = [];
    for (const shut of ["close", "esc", "button"]) {
      await page.mouse.move(5, 700);
      await page.click(TRIGGER);
      await page.waitForTimeout(300);
      const o = await reading(page);
      if (shut === "close") await page.click("[data-testid='section-menu-close']");
      if (shut === "esc") await page.keyboard.press("Escape");
      if (shut === "button") { await page.waitForTimeout(700); await page.click(TRIGGER); }
      await page.waitForTimeout(300);
      const c = await reading(page);
      seen.push([shut, isOpen(o), isClosed(c), o.href, c.href]);
    }
    const [a, b] = await twoReadings(page);
    const ok = seen.every(([, op, cl, h1, h2]) => op && cl && h1 === want && h2 === want) && isClosed(a) && isClosed(b) && b.href === want;
    return { ok, detail: seen };
  } },
  { name: "the engine opens <details> after takeover (link to the panel id, outside open)", ctx: () => DESKTOP, run: async (page, path) => {
    await page.goto(at(path));
    await page.waitForSelector(".sm-root.is-enhanced", { timeout: 20000 });
    await page.mouse.move(5, 700);
    const id = await page.getAttribute(TRIGGER, "aria-controls");
    // A link to the panel's own id: the visitor's navigation, so the fragment is theirs, not the menu's.
    await page.evaluate((x) => { location.hash = x; }, id);
    await page.waitForTimeout(300);
    const afterLink = await reading(page);
    // An outside open, as find-in-page does.
    await page.evaluate((sel) => { const d = document.querySelector(sel)?.closest("details"); if (d) d.open = true; }, TRIGGER);
    const [a, b] = await twoReadings(page);
    const want = `${at(path)}#${id}`;
    return { ok: isClosed(afterLink) && isClosed(a) && isClosed(b) && b.href === want, detail: [afterLink, a, b] };
  } },
  { name: "back after opening and following a link", ctx: () => DESKTOP, run: async (page, path) => {
    await page.goto(base + path);
    await page.waitForSelector(".sm-root.is-enhanced", { timeout: 20000 });
    await page.click(TRIGGER);
    await page.waitForTimeout(300);
    const opened = await reading(page);
    // Follow a section link to another page, then go Back.
    const target = path === "/about/" ? "blog" : "about";
    await page.click(`${PANEL} [data-section='${target}']`);
    await page.waitForURL((u) => u.pathname.startsWith(`/${target}`), { timeout: 10000 });
    await page.goBack();
    await page.waitForSelector(".sm-root.is-enhanced", { timeout: 20000 });
    const [a, b] = await twoReadings(page);
    return { ok: isOpen(opened) && opened.href === at(path) && isClosed(a) && isClosed(b) && b.href === at(path), detail: [opened, a, b] };
  } },
];

let failed = 0;
let total = 0;
for (const [engineName, engine] of [["chromium", chromium], ["firefox", firefox], ["webkit", webkit]]) {
  let browser;
  try {
    browser = await engine.launch();
  } catch (e) {
    console.error(`${engineName}: cannot launch (${e.message.split("\n")[0]})`);
    server.close();
    process.exit(2);
  }
  for (const path of PAGES) {
    for (const c of CASES) {
      const ctx = await browser.newContext(c.ctx(engineName));
      const page = await ctx.newPage();
      let result;
      try {
        result = await c.run(page, path);
      } catch (e) {
        result = { ok: false, detail: e.message.split("\n")[0] };
      }
      total++;
      if (!result.ok) failed++;
      console.log(`${result.ok ? "PASS" : "FAIL"} ${engineName} | ${path} | ${c.name}${result.ok ? "" : ` | ${JSON.stringify(result.detail)}`}`);
      await ctx.close();
    }
  }
  await browser.close();
}
server.close();
console.log(failed ? `FAIL ${failed} of ${total}` : `PASS all ${total} (3 engines x ${PAGES.length} pages x ${CASES.length} cases)`);
process.exit(failed ? 1 : 0);
