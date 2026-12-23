#!/usr/bin/env node
/**
 * The section menu in a real browser, before and after its script, on a small page built here from the part.
 *
 * Why a real browser: the menu works before the script runs (a native <details> whose <summary> opens the panel)
 * and the script takes over later. Whether a panel the visitor opened survives the takeover, whether a hover
 * already on the button counts, what Tab does and what the panel looks like at each width depend on the browser.
 * The scripts are held back where a case needs "before the script", the visitor's acts are real mouse, touch
 * and key events (sent through the DevTools protocol), and the takeover cases are read three times (about
 * 0.5 s, 2 s and 3.5 s after).
 *
 * Uses the Chrome on the machine (CHROME=<path> to name another). ENGINES=chromium,firefox,webkit also runs
 * the takeover cases with Playwright's own browsers, where they are already installed. Nothing is downloaded.
 *
 * Usage: node scripts/check-browser.mjs [port=5289]    Exit 0 PASS, 1 FAIL, 2 could not run.
 */
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { chromium, firefox, webkit, devices } from "playwright-core";

const unit = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(unit, "node_modules", ".cache", "check-browser");
const port = Number(process.argv[2] ?? 5289);
const base = `http://127.0.0.1:${port}`;
const PAGES = ["/", "/about/", "/blog/"];
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!existsSync(chrome)) {
  console.error(`no Chrome at ${chrome}; set CHROME=<path>`);
  process.exit(2);
}

// ---- build the page -------------------------------------------------------------------------------------
await mkdir(out, { recursive: true });
const common = { bundle: true, jsx: "automatic", logLevel: "warning", loader: { ".css": "empty" }, absWorkingDir: unit };
await build({ ...common, entryPoints: ["scripts/demo.tsx"], platform: "node", format: "esm", outfile: join(out, "demo.mjs"), packages: "external" });
await build({ ...common, entryPoints: ["scripts/demo-app.tsx"], platform: "browser", format: "esm", outfile: join(out, "app.js"), minify: true, define: { "process.env.NODE_ENV": '"production"' } });
await build({ stdin: { contents: 'import { enhanceSectionMenus } from "./src/enhance"; enhanceSectionMenus();', resolveDir: unit }, bundle: true, format: "esm", outfile: join(out, "menu.js"), minify: true });
const demo = await import(pathToFileURL(join(out, "demo.mjs")).href);
const css = await readFile(join(unit, "src", "section-menu.css"), "utf8");
const page = (header, script) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Section menu check</title>
<style>body{margin:0;font-family:system-ui,sans-serif}header{display:flex;align-items:center;height:4rem;padding:0 1rem}
${css}</style></head><body><header>${header}</header><main><h1>Page</h1><a href="/about/">A link in the page</a></main>
<script type="module" src="/${script}"></script></body></html>`;
const html = new Map(PAGES.map((p) => [p, page(demo.builtHtml(p), "menu.js")]));
html.set("/app/", page(demo.appHtml("/blog/"), "app.js"));
for (const [p, body] of html) await writeFile(join(out, `page${p.replaceAll("/", "-")}.html`), body);

const server = createServer(async (req, res) => {
  const path = new URL(req.url, base).pathname;
  if (path.endsWith(".js")) {
    const file = await readFile(join(out, path.slice(1))).catch(() => null);
    res.writeHead(file ? 200 : 404, { "content-type": "text/javascript" });
    return res.end(file ?? "");
  }
  res.writeHead(html.has(path) ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
  res.end(html.get(path) ?? "");
});
await new Promise((ok, no) => server.once("error", no).listen(port, "127.0.0.1", ok)).catch((e) => {
  console.error(`could not serve on ${port}: ${e.message}`);
  process.exit(2);
});

// ---- readings -------------------------------------------------------------------------------------------
const PANEL = "[data-testid='section-menu-panel']";
const TRIGGER = "[data-testid='section-menu-trigger']";
const READY = ".gw-menu[data-enhanced]";
const testid = (n) => `[data-testid='section-menu-${n}']`;

/** In Chromium, the accessibility tree's expanded state of the menu's button; null elsewhere. */
async function axExpanded(page) {
  if (page.context().browser()?.browserType().name() !== "chromium") return null;
  const cdp = await page.context().newCDPSession(page);
  try {
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    const n = nodes.find((x) => String(x.name?.value ?? "").startsWith("Go to — you are on"));
    const p = (n?.properties ?? []).find((q) => q.name === "expanded");
    return p ? Boolean(p.value?.value) : false;
  } finally {
    await cdp.detach();
  }
}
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
      href: location.href,
      enhanced: !!document.querySelector(".gw-menu[data-enhanced]"),
    };
  }, [PANEL, TRIGGER]);
  r.axExpanded = await axExpanded(page);
  return r;
}
const agrees = (r, want) =>
  r.detailsOpen === want && (!r.enhanced || r.ariaExpanded === String(want)) && (r.axExpanded === null || r.axExpanded === want);
const isOpen = (r) => r.open === "true" && r.vis === "visible" && agrees(r, true);
const isClosed = (r) => r.open !== "true" && r.vis !== "visible" && agrees(r, false);

async function loadHeld(page, path) {
  let release;
  const gate = new Promise((ok) => (release = ok));
  await page.route("**/*.js", async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(base + path, { waitUntil: "commit" });
  await page.waitForSelector(TRIGGER, { state: "visible" });
  return async () => {
    release();
    await page.waitForSelector(READY, { timeout: 20000 });
    await page.unroute("**/*.js");
  };
}
/** Three readings after takeover; the second returned is the latest that differs, so a late change shows. */
async function twoReadings(page) {
  await page.waitForTimeout(500);
  const a = await reading(page);
  await page.waitForTimeout(1500);
  const b = await reading(page);
  await page.waitForTimeout(1500);
  const c = await reading(page);
  return [a, JSON.stringify(a) === JSON.stringify(b) ? c : b];
}
const ready = async (page, path = "/blog/") => {
  await page.goto(base + path);
  await page.waitForSelector(READY);
};
const focused = (page) =>
  page.evaluate(() => {
    const e = document.activeElement;
    return e?.getAttribute("data-option") ?? e?.getAttribute("data-section") ?? e?.getAttribute("data-testid") ?? e?.tagName;
  });
const shown = (page) => page.evaluate(() => [...document.querySelectorAll("[data-list-for][data-shown]")].map((g) => g.dataset.listFor).join());
const open = (page) => page.getAttribute(PANEL, "data-open");
const centre = async (page, selector) => {
  const b = await page.locator(selector).boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
};
const must = (checks) => {
  const bad = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  return { ok: bad.length === 0, detail: bad };
};

// ---- cases ----------------------------------------------------------------------------------------------
const DESKTOP = { viewport: { width: 1280, height: 800 } };
const PHONE = (engine) => {
  const d = { ...devices["iPhone 13"] };
  delete d.defaultBrowserType;
  if (engine === "firefox") delete d.isMobile;
  return d;
};
const at = (path) => `${base}${path}`;

/** The takeover cases, each on every page. */
const TAKEOVER = [
  { name: "untouched (stays closed)", run: async (page, path) => {
    const go = await loadHeld(page, path);
    await go();
    const [a, b] = await twoReadings(page);
    return { ok: isClosed(a) && isClosed(b) && b.href === at(path), detail: [a, b] };
  } },
  { name: "Enter before the script: stays open, focus inside", run: async (page, path) => {
    const go = await loadHeld(page, path);
    await page.focus(TRIGGER);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    const before = await reading(page);
    await go();
    const [a, b] = await twoReadings(page);
    return { ok: !before.enhanced && before.vis === "visible" && isOpen(a) && isOpen(b) && a.focusIn && b.focusIn && b.href === at(path), detail: [before, a, b] };
  } },
  { name: "phone tap before the script: stays open", phone: true, run: async (page, path) => {
    const go = await loadHeld(page, path);
    await page.tap(TRIGGER);
    await page.waitForTimeout(200);
    const before = await reading(page);
    await go();
    const [a, b] = await twoReadings(page);
    return { ok: !before.enhanced && before.vis === "visible" && isOpen(a) && isOpen(b) && a.focusIn && b.focusIn && b.href === at(path), detail: [before, a, b] };
  } },
  { name: "a pointer already resting on the button when the script starts: opens", run: async (page, path) => {
    const go = await loadHeld(page, path);
    await page.mouse.move(...(await centre(page, TRIGGER)));
    await page.waitForTimeout(200);
    const before = await reading(page);
    await go();
    const [a, b] = await twoReadings(page);
    return { ok: !before.enhanced && before.vis !== "visible" && isOpen(a) && isOpen(b) && b.href === at(path), detail: [before, a, b] };
  } },
  { name: "reload after opening: closed", run: async (page, path) => {
    await ready(page, path);
    await page.click(TRIGGER);
    await page.waitForTimeout(300);
    const opened = await reading(page);
    await page.mouse.move(5, 700);
    await page.reload();
    await page.waitForSelector(READY);
    const [a, b] = await twoReadings(page);
    return { ok: isOpen(opened) && isClosed(a) && isClosed(b) && b.href === at(path), detail: [opened, a, b] };
  } },
  { name: "open then close three ways: the address never changes", run: async (page, path) => {
    const want = at(path) + "?q=1";
    await page.goto(want);
    await page.waitForSelector(READY);
    const seen = [];
    for (const shut of ["close", "esc", "button"]) {
      await page.mouse.move(5, 700);
      await page.click(TRIGGER);
      await page.waitForTimeout(300);
      const o = await reading(page);
      if (shut === "close") await page.click(testid("close"));
      if (shut === "esc") await page.keyboard.press("Escape");
      if (shut === "button") {
        await page.waitForTimeout(700);
        await page.click(TRIGGER);
      }
      await page.waitForTimeout(300);
      const c = await reading(page);
      seen.push([shut, isOpen(o), isClosed(c), o.href === want, c.href === want]);
    }
    return { ok: seen.every(([, ...v]) => v.every(Boolean)), detail: seen };
  } },
  { name: "the engine opens <details> after takeover: shut again", run: async (page, path) => {
    await ready(page, path);
    await page.mouse.move(5, 700);
    const id = await page.getAttribute(TRIGGER, "aria-controls");
    await page.evaluate((x) => void (location.hash = x), id);
    await page.waitForTimeout(300);
    const afterLink = await reading(page);
    await page.evaluate((sel) => void (document.querySelector(sel).closest("details").open = true), TRIGGER);
    const [a, b] = await twoReadings(page);
    return { ok: isClosed(afterLink) && isClosed(a) && isClosed(b), detail: [afterLink, a, b] };
  } },
  { name: "back after opening and following a link: closed", run: async (page, path) => {
    await ready(page, path);
    await page.click(TRIGGER);
    await page.waitForTimeout(300);
    const opened = await reading(page);
    const target = path === "/about/" ? "blog" : "about";
    await page.click(`${PANEL} [data-section='${target}']`);
    await page.waitForURL((u) => u.pathname.startsWith(`/${target}`));
    await page.mouse.move(5, 700);
    await page.goBack();
    await page.waitForSelector(READY);
    const [a, b] = await twoReadings(page);
    return { ok: isOpen(opened) && isClosed(a) && isClosed(b) && b.href === at(path), detail: [opened, a, b] };
  } },
];

/** The README's behaviour, once each. */
const BEHAVIOUR = [
  { name: "hover opens at once, leaving does not close, a click right after keeps it, a later click closes", run: async (page) => {
    await ready(page);
    const closed = await page.evaluate((s) => { const p = document.querySelector(s); return p.hasAttribute("inert") && p.getAttribute("aria-hidden") === "true"; }, PANEL);
    await page.mouse.move(...(await centre(page, TRIGGER)));
    const atOnce = await open(page);
    await page.mouse.down();
    await page.mouse.up();
    const kept = await open(page);
    await page.mouse.move(640, 500);
    const stays = await open(page);
    await page.waitForTimeout(700);
    await page.click(TRIGGER);
    const later = await open(page);
    return must({ closed, atOnce: atOnce === "true", kept: kept === "true", stays: stays === "true", later: later === "false" });
  } },
  { name: "preview after 120 ms rest, not on a quick pass; each opening starts from where you are", run: async (page) => {
    await ready(page);
    await page.click(TRIGGER);
    const start = await shown(page);
    const s = await centre(page, `${PANEL} [data-section='services']`);
    await page.mouse.move(...s);
    await page.waitForTimeout(40);
    await page.mouse.move(640, 700);
    await page.waitForTimeout(250);
    const quick = await shown(page);
    await page.mouse.move(...s);
    await page.waitForTimeout(250);
    const rested = await shown(page);
    const hint = await page.locator("[data-list-for='services'] .gw-menu-hint").isVisible();
    const places = await page.locator("[data-places-for='services']").isVisible();
    await page.keyboard.press("Escape");
    await page.mouse.move(5, 700);
    await page.click(TRIGGER);
    const again = await shown(page);
    return must({ start: start === "blog", quick: quick === "blog", rested: rested === "services", hint, places, again: again === "blog" });
  } },
  { name: "four ways to close, focus back on the button", run: async (page) => {
    await ready(page);
    await page.evaluate(() => document.addEventListener("click", (e) => e.target.closest("a") && e.preventDefault()));
    const results = {};
    for (const how of ["close", "esc", "scrim", "link"]) {
      await page.mouse.move(5, 795);
      await page.click(TRIGGER);
      await page.waitForTimeout(150);
      if (how === "close") await page.click(testid("close"));
      if (how === "esc") await page.keyboard.press("Escape");
      if (how === "scrim") await page.mouse.click(8, 400);
      if (how === "link") await page.click(testid("cta"));
      await page.waitForTimeout(150);
      results[how] = (await open(page)) === "false" && (await focused(page)) === "section-menu-trigger";
    }
    return must(results);
  } },
  { name: "keyboard: Tab to the button, Enter, arrows, Right and Left, the Tab order, coming entries", run: async (page) => {
    await ready(page, "/about/");
    const press = async (k) => { await page.keyboard.press(k); return focused(page); };
    const start = await press("Tab");
    const onOpen = await press("Enter");
    const moves = [];
    for (const k of ["ArrowDown", "End", "ArrowDown", "Home", "ArrowUp", "Home"]) moves.push(await press(k));
    await press("ArrowDown");
    await press("ArrowDown");
    const inPages = [await press("ArrowRight"), await press("ArrowDown"), await press("Tab"), await press("ArrowUp"), await press("ArrowUp"), await press("ArrowLeft")];
    await page.focus(testid("close"));
    const order = [];
    for (let i = 0; i < 14; i++) order.push(await press("Tab"));
    const back = await press("Shift+Tab");
    await page.focus(`${PANEL} [data-section='services']`);
    const enter = await page.focus("[data-option='planned']").then(async () => { await page.keyboard.press("Enter"); return open(page); });
    // Focusing a section previews it, so each section is followed by its own pages and places.
    const want = ["home", "about", "services", "services.web", "services.apps", "shop", "blog", "blog.tags", "shop", "more", "more.a", "section-menu-cta", "section-menu-close", "home"];
    return must({
      start: start === "section-menu-trigger",
      onOpen: onOpen === "about",
      [`moves ${moves}`]: moves.join() === "services,more,home,home,more,home",
      [`pages ${inPages}`]: inPages.join() === "services.web,services.soon,services.apps,services.soon,services.web,services",
      [`order ${order}`]: order.join() === want.join(),
      back: back === "section-menu-close",
      enter: enter === "true",
    });
  } },
  { name: "three columns, two, one; no sideways scroll at 320", run: async (page) => {
    const columns = {};
    for (const [w, n] of [[1280, 3], [700, 2], [390, 1], [320, 1]]) {
      await page.setViewportSize({ width: w, height: 700 });
      await ready(page, "/blog/");
      await page.mouse.move(5, 690);
      await page.click(TRIGGER);
      await page.waitForTimeout(150);
      const r = await page.evaluate(() => {
        const body = document.querySelector(".gw-menu-body");
        const wide = [...body.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > body.getBoundingClientRect().right + 1).length;
        return { n: getComputedStyle(body).gridTemplateColumns.split(" ").length, side: document.documentElement.scrollWidth - innerWidth, inner: body.scrollWidth - body.clientWidth, wide };
      });
      columns[`${w}px ${JSON.stringify(r)}`] = r.n === n && r.side <= 0 && r.inner <= 0 && r.wide === 0;
    }
    return must(columns);
  } },
  { name: "phone: tap opens, no preview, a section with no page shows its pages, tap outside closes", phone: true, run: async (page) => {
    await ready(page);
    await page.tap(TRIGGER);
    await page.waitForTimeout(150);
    const opened = await open(page);
    const start = await shown(page);
    await page.tap(`${PANEL} [data-section='more']`);
    const more = await shown(page);
    const still = await open(page);
    await page.tap(testid("close"));
    await page.tap(TRIGGER);
    await page.waitForTimeout(150);
    const again = await shown(page);
    await page.touchscreen.tap(3, 300);
    return must({ opened: opened === "true", start: start === "blog", more: more === "more", still: still === "true", again: again === "blog", outside: (await open(page)) === "false" });
  } },
  { name: "a tap never opens by hover: one tap opens, the next closes", phone: true, run: async (page) => {
    await ready(page);
    await page.tap(TRIGGER);
    const one = await open(page);
    await page.tap(TRIGGER);
    return must({ one: one === "true", two: (await open(page)) === "false" });
  } },
  { name: "scripts off: nav landmark, every link, the button opens and closes, Tab skips the coming", off: true, run: async (page) => {
    await page.goto(at("/blog/"));
    const links = await page.evaluate(() => [...document.querySelectorAll("nav a[href]")].map((a) => a.getAttribute("href")));
    const want = ["/", "/about/", "/services/", "/services/websites/", "/services/apps/", "/blog/", "/blog/tag/", "/more/a/", "/contact/", "https://example.test/shop"];
    await page.click(TRIGGER);
    const visible = await page.locator("a[href='/services/websites/']").isVisible();
    const noClose = !(await page.locator(testid("close")).isVisible());
    await page.click(TRIGGER);
    const shut = !(await page.locator("a[href='/services/websites/']").isVisible());
    await page.focus(TRIGGER);
    await page.keyboard.press("Enter");
    const seen = [];
    for (let i = 0; i < 20; i++) { await page.keyboard.press("Tab"); seen.push(await focused(page)); }
    await page.click("a[href='/about/'][data-section]");
    await page.waitForURL(at("/about/"));
    return must({ links: want.every((h) => links.includes(h)), visible, noClose, shut, keys: seen.includes("services.web") && !seen.includes("services.soon") });
  } },
  { name: "reduced motion: closes at once", reduced: true, run: async (page) => {
    await ready(page);
    await page.click(TRIGGER);
    await page.keyboard.press("Escape");
    const r = await reading(page);
    return must({ closed: !r.detailsOpen && r.vis === "hidden" });
  } },
  { name: "React web app: a panel opened before React runs stays open, and works after", run: async (page) => {
    const errors = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const go = await loadHeld(page, "/app/");
    await page.focus(TRIGGER);
    await page.keyboard.press("Enter");
    await go();
    await page.waitForTimeout(500);
    const r = await reading(page);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    const c = await reading(page);
    return must({ open: isOpen(r), closed: isClosed(c), [`no errors ${errors}`]: errors.length === 0 });
  } },
  ...[["desktop", false], ["phone", true]].map(([name, phone]) => ({ name: `axe, ${name}, closed and open`, phone, run: async (page) => {
    await ready(page);
    await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
    const run = () => page.evaluate(async () => (await window.axe.run(document, { rules: { region: { enabled: false } } })).violations.map((v) => v.id + ": " + v.nodes[0].target.join(" ")));
    const closed = await run();
    await page.click(TRIGGER);
    await page.waitForTimeout(300);
    const opened = await run();
    return must({ [`closed ${closed}`]: !closed.length, [`open ${opened}`]: !opened.length });
  } })),
];

// ---- run ------------------------------------------------------------------------------------------------
const engines = (process.env.ENGINES ?? "chromium").split(",");
let failed = 0;
let total = 0;
for (const engineName of engines) {
  const engine = { chromium, firefox, webkit }[engineName];
  let browser;
  try {
    browser = await engine.launch(engineName === "chromium" ? { executablePath: chrome } : {});
  } catch (e) {
    console.error(`${engineName}: cannot launch (${e.message.split("\n")[0]})`);
    server.close();
    process.exit(2);
  }
  const runs = [
    ...PAGES.flatMap((path) => TAKEOVER.map((c) => [path, c])),
    ...(engineName === "chromium" ? BEHAVIOUR.map((c) => ["-", c]) : []),
  ];
  for (const [path, c] of runs) {
    if (process.env.ONLY && !c.name.includes(process.env.ONLY)) continue;
    const ctx = await browser.newContext({
      ...(c.phone ? PHONE(engineName) : DESKTOP),
      ...(c.off ? { javaScriptEnabled: false } : {}),
      ...(c.reduced ? { reducedMotion: "reduce" } : {}),
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    let result;
    try {
      result = await c.run(p, path);
    } catch (e) {
      result = { ok: false, detail: e.message.split("\n")[0] };
    }
    total++;
    if (!result.ok) failed++;
    console.log(`${result.ok ? "PASS" : "FAIL"} ${engineName} | ${path} | ${c.name}${result.ok ? "" : ` | ${JSON.stringify(result.detail)}`}`);
    await ctx.close();
  }
  await browser.close();
}
server.close();
console.log(failed ? `FAIL ${failed} of ${total}` : `PASS all ${total}`);
process.exit(failed ? 1 : 0);
