// A real site changes what the documents say it may. Its own `npm test`, typecheck and build must
// still pass: that test needs site/node_modules (npm ci in site/). The others are checks of the
// starter's own samples, which a site is free to change; they need no packages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "site");
const read = (file) => readFileSync(join(SITE, file), "utf8");
const json = (file) => JSON.parse(read(file));
const installed = existsSync(join(SITE, "node_modules"));

test("a site with its own menu, name, colors and footer line, no main button and no blog", { skip: !installed && "site/node_modules is not installed" }, (t) => {
  const copy = mkdtempSync(join(tmpdir(), "website-starter-react-real-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  const left = /^(node_modules|dist|build|\.react-router|test\/\.tmp|app\/generated|public\/_img|public\/_og|tools\/kz-see\/node_modules|content\/(blog|services|about\.md)|pictures\/sample-.*)$/;
  cpSync(SITE, copy, { recursive: true, filter: (from) => !left.test(relative(SITE, from)) });
  symlinkSync(join(SITE, "node_modules"), join(copy, "node_modules"), "dir");
  const edit = (file, change) => writeFileSync(join(copy, file), change(readFileSync(join(copy, file), "utf8")));
  edit("site.config.ts", (s) => s.replace("menuButton: 'section' | 'menu' = 'section'", "menuButton: 'section' | 'menu' = 'menu'"));
  // Only the main language gets the footer line.
  edit("words/en.json", (s) => {
    const words = JSON.parse(s);
    words.menu = [{ label: "Start", to: "/" }, { label: "Contact", to: "/contact/" }];
    delete words.menuCta;
    words.footer.tagline = "Lamps made by hand.";
    return JSON.stringify(words, null, 2);
  });
  edit("words/nb.json", (s) => {
    const words = JSON.parse(s);
    delete words.menuCta;
    return JSON.stringify(words, null, 2);
  });
  edit("design-tokens.json", (s) => {
    const tokens = JSON.parse(s);
    const { brand } = tokens;
    brand.name = brand.identity.siteName = "Nordlys Lamps";
    Object.assign(brand.color, { bg: "#14120f", fg: "#f4ecdd", muted: "#b9ad99", primary: "#f0a35e", primaryFg: "#1b0f06", accent: "#e8c07d", accentFg: "#1b0f06", success: "#7fd09a", danger: "#ff8a8a" });
    delete brand.colorDark;
    brand.font.display = { letterSpacing: "-0.05em" };
    return JSON.stringify(tokens, null, 2);
  });
  edit("app/styles/site.css", (s) => `${s}\nh1 { letter-spacing: -0.06em; }\n`);
  edit("content/404.md", (s) => s.replace(" or see [our services](/services/)", ""));
  writeFileSync(join(copy, "content/index.mdx"), "---\ntitle: Nordlys Lamps\ndescription: Lamps made by hand.\n---\n\n# Light for long winters\n\nWe turn oak and blow glass in a small shop by the harbour, and every lamp is wired, tested and signed by the person who made it, so that it can be mended years from now by the same pair of hands.\n");

  for (const command of ["test", "typecheck", "build"]) {
    const run = spawnSync("npm", ["run", command], { cwd: copy, encoding: "utf8", env: { ...process.env, NODE_ENV: command === "build" ? "production" : "test", SITE_URL: "https://example.com" } });
    assert.equal(run.status, 0, `npm run ${command}\n${run.stdout.slice(-4000)}\n${run.stderr.slice(-2000)}`);
  }
});

test("the starter's success color reads as text on the page and on its tinted grounds, light and dark", async () => {
  // The contrast check loads the font reader, which no color needs. Without packages, stand in for it.
  if (!installed) {
    const hook = `export const resolve = (name, context, next) => name === "fontkit" ? { url: "data:text/javascript,export const openSync = null", shortCircuit: true } : next(name, context)`;
    register(`data:text/javascript,${encodeURIComponent(hook)}`);
  }
  const { checkPalette, darkPalette } = await import("../site/scripts/contrast-check.mjs");
  const { brand } = json("design-tokens.json");
  const mix = (a, b, part) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * part + parseInt(b.slice(i, i + 2), 16) * (1 - part)).toString(16).padStart(2, "0")).join("")}`;
  for (const c of [brand.color, darkPalette(brand.color, brand.colorDark)]) {
    const grounds = [c.bg, mix(c.fg, c.bg, 0.07), mix(c.primary, c.bg, 0.08), mix(c.accent, c.bg, 0.16), mix(c.success, c.bg, 0.1)];
    const pairs = grounds.map((bg, i) => ({ name: `success ${i}`, fg: "success", bg }));
    assert.deepEqual(checkPalette(c, pairs).failures.map((f) => f.name), []);
  }
});

test("the starter's two words files have the same keys", () => {
  const keys = (value, path = "") => (value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value).flatMap(([k, v]) => keys(v, `${path}.${k}`)) : [path]);
  assert.deepEqual(keys(json("words/nb.json")).sort(), keys(json("words/en.json")).sort());
});

test("AGENTS.md says the section menu stays, and how to set the header's colors and the page's edge", () => {
  const guide = read("AGENTS.md").replace(/\s+/g, " ");
  assert.match(guide, /The section menu stays on every page and width/);
  assert.match(guide, /`--header-ink` and `--header-ground`/);
  assert.match(guide, /`--gw-edge`/);
});
