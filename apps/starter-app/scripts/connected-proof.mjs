// Headless Chrome proof that the app follows its style file on a reload, with no prompt run: fonts, buttons, windows and headings.
// Usage: node scripts/connected-proof.mjs <out-dir> [url-base]     Needs `npm run dev:fake` running (the port is read from vite.config.mjs).
// It writes a Caveat + pill + glass style into public/style.tokens.json, opens the app and measures it (before); then writes an
// Inter + square + bordered style (as the bridge does after "Use this style"), reloads, and measures again (after). It puts
// ssp-s9-before.png and ssp-s9-after.png in <out-dir>, and puts public/style.tokens.json back as it found it.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startBrowser } from "@kaigilb/gilbplatformcode-browser-proof";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(process.argv[2] ?? "proof-out");
const port = /server:\s*\{\s*port:\s*(\d+)/.exec(readFileSync(join(root, "vite.config.mjs"), "utf8"))?.[1] ?? "5262";
const base = process.argv[3] ?? `http://localhost:${port}`;
const tokens = join(root, "public", "style.tokens.json");
const original = readFileSync(tokens, "utf8");
const sheet = JSON.parse(original);
const font = (family) => ({ family, source: "bundled" });
const before = { ...sheet, fonts: { ...sheet.fonts, sans: font("Caveat"), serif: font("Abril Fatface") }, button: "pill", window: "glass" };
const after = { ...sheet, fonts: { ...sheet.fonts, sans: font("Inter"), serif: font("Inter") }, shape: { ...sheet.shape, radius: 0 }, button: "filled", window: "bordered" };

const text = (sel) => `(document.querySelector(${JSON.stringify(sel)})?.textContent ?? "")`;
const MEASURE = `JSON.stringify((() => {
  const cs = (s) => getComputedStyle(document.querySelector(s));
  const h = cs('[data-testid="records-home"] h1'), b = cs(".sa-button--main"), w = cs(".ms-panel");
  const width = (family) => { const e = document.createElement("span"); e.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;font-size:40px;font-family:" + family; e.textContent = "Hamburgefonstiv 0123"; document.body.appendChild(e); const w = e.offsetWidth; e.remove(); return w; };
  return { headingVar: getComputedStyle(document.documentElement).getPropertyValue("--gs-font-heading").trim(), sansVar: getComputedStyle(document.documentElement).getPropertyValue("--sans").trim(), headingWidth: width(h.fontFamily), bodyWidth: width(cs("body").fontFamily), heading: h.fontFamily, body: cs("body").fontFamily, headingLoaded: document.fonts.check("20px " + h.fontFamily.split(",")[0]), buttonRadius: b.borderTopLeftRadius, windowBg: w.backgroundColor, windowBackdrop: w.backdropFilter, windowBorder: w.borderTopWidth, windowRadius: w.borderTopLeftRadius };
})())`;

function expect(ok, what, got) {
  if (!ok) throw new Error(`FAIL ${what}: ${JSON.stringify(got)}`);
  console.log(`PASS ${what}`);
}

async function open(page) {
  await page.goto(`${base}/`, { ready: `!!document.querySelector('[data-testid="sign-in-email"], [data-stage="ready"]')` });
  if (await page.eval(`!!document.querySelector('[data-testid="sign-in-email"]')`)) {
    await page.eval(`(() => { const set = (s, v) => { const e = document.querySelector(s); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, v); e.dispatchEvent(new Event("input", { bubbles: true })); }; set('[data-testid="sign-in-email"]', "ann@example.test"); })()`);
    await page.eval(`document.querySelector('[data-testid="sign-in-send-code"]').click()`);
    await page.waitFor(`!!document.querySelector('[data-testid="sign-in-code"]')`);
    await page.eval(`(() => { const e = document.querySelector('[data-testid="sign-in-code"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, "000000"); e.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  }
  await page.waitFor(`!!document.querySelector('[data-stage="ready"]') && !!document.querySelector('[data-testid="records-home"] h1')`);
  await page.eval(`void [...document.querySelectorAll("header button")].find((b) => b.textContent.trim() === "Share").click()`);
  await page.waitFor(`!!document.querySelector(".ms-panel")`);
  await page.eval("document.fonts.ready.then(() => true)");
  await page.sleep(500);
  return JSON.parse(await page.eval(MEASURE));
}

mkdirSync(out, { recursive: true });
const { page, close } = await startBrowser({ profileDir: join(out, ".chrome-profile"), width: 1280, height: 800 });
let failed = false;
try {
  // The default style: headings must draw as the body does (a new app does not switch to serif headings).
  const d = await open(page);
  console.log("default", d);
  expect(d.headingWidth === d.bodyWidth, "default: the heading draws like the body (same text, same width)", [d.headingWidth, d.bodyWidth]);

  expect(d.headingVar !== "" && d.headingVar === d.sansVar, "default: --gs-font-heading is the same stack as --sans", [d.headingVar, d.sansVar]);

  writeFileSync(tokens, JSON.stringify(before, null, 2));
  await page.sleep(1200); // the dev server's watcher exports the fonts
  const a = await open(page);
  await page.screenshot(join(out, "ssp-s9-before.png"));
  console.log("before", a);
  expect(/Abril Fatface/.test(a.heading), "before: the heading uses the serif (Abril Fatface)", a.heading);
  expect(/Caveat/.test(a.body), "before: the body uses Caveat", a.body);
  expect(a.headingLoaded, "before: the heading font file loaded", a.headingLoaded);
  expect(a.buttonRadius === "999px", "before: the main button is a pill", a.buttonRadius);
  expect(a.windowBackdrop.includes("blur"), "before: the sheet is glass (blur)", a.windowBackdrop);
  expect(/rgba?\(.*,\s*0?\.\d+\)|color\(/.test(a.windowBg), "before: the sheet background is see-through", a.windowBg);

  writeFileSync(tokens, JSON.stringify(after, null, 2)); // what the bridge writes after "Use this style"
  await page.sleep(1200);
  const b = await open(page); // a reload
  await page.screenshot(join(out, "ssp-s9-after.png"));
  console.log("after", b);
  expect(/Inter/.test(b.heading) && !/Abril/.test(b.heading), "after: the heading uses Inter", b.heading);
  expect(/Inter/.test(b.body) && !/Caveat/.test(b.body), "after: the body uses Inter", b.body);
  expect(b.headingLoaded, "after: the Inter file loaded", b.headingLoaded);
  expect(b.buttonRadius === "0px", "after: the main button is square", b.buttonRadius);
  expect(b.windowBackdrop === "none", "after: the sheet is no longer glass", b.windowBackdrop);
  expect(b.windowBg !== a.windowBg && b.windowBorder !== "0px", "after: the sheet background and border follow the sheet", [a.windowBg, b.windowBg, b.windowBorder]);
  const errors = page.consoleErrors();
  expect(errors.length === 0, "no console errors", errors);
} catch (e) {
  failed = true;
  console.error(String(e.message ?? e));
} finally {
  writeFileSync(tokens, original);
  await close();
  rmSync(join(out, ".chrome-profile"), { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
