// The take script: what it asks for, what it refuses, what it copies, renames and never touches.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FAILURE_LINE, STARTER_NAME, TakeError, checkLibraryCurrent, checkName, libraryKind, mergeGitignore, parseArgs, slugOf, take } from "../scripts/take.mjs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TAKE = join(APP, "scripts", "take.mjs");
const scratch = mkdtempSync(join(tmpdir(), "website-starter-take-"));
let n = 0;
const fresh = () => join(scratch, `p${++n}`);
const read = (d, f) => readFileSync(join(d, f), "utf8");
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const snapshot = (dir) => { const o = {}; const walk = (d, p = "") => { for (const e of readdirSync(d, { withFileTypes: true })) { const r = p + e.name; if (e.isDirectory()) walk(join(d, e.name), r + "/"); else o[r] = readFileSync(join(d, e.name)).toString("base64"); } }; walk(dir); return o; };

test("checkName and slugOf", () => {
  assert.equal(checkName("  Hilltop   Bakery "), "Hilltop Bakery");
  for (const bad of ["", "   ", 'a"b', "a\\b", "a<b", "a>b", "a\nb", "x".repeat(81)]) assert.throws(() => checkName(bad), TakeError, JSON.stringify(bad));
  assert.equal(slugOf("Hilltop Bakery"), "hilltop-bakery");
  assert.equal(slugOf("Café Åse & Sønn"), "cafe-ase-s-nn");
  assert.equal(slugOf("123 Plumbing"), "site-123-plumbing");
  assert.equal(slugOf("!!!"), "site");
  assert.match(slugOf("a".repeat(200)), /^[a-z][a-z0-9-]{0,49}$/);
});

test("parseArgs", () => {
  assert.deepEqual(parseArgs(["p", "--name", "N", "--no-update-check"]), { target: "p", name: "N", noUpdateCheck: true });
  assert.equal(parseArgs([]), null);
  assert.equal(parseArgs(["p", "--name"]), null);
  assert.equal(parseArgs(["p", "--id", "x"]), null);
  assert.equal(parseArgs(["p", "q"]), null);
});

test("takes into a folder GilbApp prepared: dot-items stay, the site is renamed, the licence is copied, the licence field is gone", () => {
  const dest = fresh();
  mkdirSync(join(dest, ".git"), { recursive: true }); writeFileSync(join(dest, ".git", "HEAD"), "ref: refs/heads/main\n");
  mkdirSync(join(dest, ".npm-cache")); writeFileSync(join(dest, ".npm-cache", "x"), "cache");
  mkdirSync(join(dest, ".claude")); writeFileSync(join(dest, ".claude", "s.json"), "{}");
  writeFileSync(join(dest, ".npmrc"), "cache=.npm-cache\n");
  writeFileSync(join(dest, ".gitignore"), "node_modules\nmy-own-line\n");
  const before = snapshot(dest);
  const done = take(dest, { name: "Hilltop Bakery" }, { libraryCommit: "a".repeat(40) });
  assert.equal(done.slug, "hilltop-bakery");
  const after = snapshot(dest);
  for (const f of [".git/HEAD", ".npm-cache/x", ".claude/s.json", ".npmrc"]) assert.equal(after[f], before[f], `${f} untouched`);
  const pkg = JSON.parse(read(dest, "package.json"));
  assert.equal(pkg.name, "hilltop-bakery");
  assert.ok(!("license" in pkg));
  assert.ok(!("packageManager" in pkg));
  const tokens = JSON.parse(read(dest, "design-tokens.json"));
  assert.equal(tokens.brand.name, "Hilltop Bakery");
  assert.equal(tokens.brand.identity.siteName, "Hilltop Bakery");
  assert.equal(tokens.brand.identity.logoAlt, "Hilltop Bakery logo");
  assert.match(read(dest, "wrangler.toml"), /^name = "hilltop-bakery"$/m);
  assert.match(read(dest, "public/logo.svg"), /aria-label="Hilltop Bakery logo"/);
  assert.match(read(dest, "content/index.md"), /Welcome to the \*\*Hilltop Bakery\*\*/);
  for (const f of ["design-tokens.json", "public/logo.svg", "content/index.md", "wrangler.toml", "package.json", "scripts/hydration/__tests__/hydration.test.ts"]) assert.ok(!read(dest, f).includes(STARTER_NAME), `${f} still names the starter`);
  assert.ok(!existsSync(join(dest, "STARTER-FILES.sha256")));
  assert.equal(read(dest, "LICENSE-GilbPlatformCode.txt"), readFileSync(join(APP, "LICENSE"), "utf8"));
  assert.ok(!existsSync(join(dest, "LICENSE")));
  const src = JSON.parse(read(dest, "STARTER-SOURCE.json"));
  assert.equal(src.libraryCommit, "a".repeat(40));
  assert.match(src.commit, /^[0-9a-f]{40}$/);
  for (const f of ["AGENTS.md", "CLAUDE.md", "package-lock.json", "nuxt.config.ts", "vendor/gilbwebsitecode-hero/SOURCE"]) assert.ok(existsSync(join(dest, f)), f);
  assert.ok(!existsSync(join(dest, "tools/pictures/operator.private.mjs")));
});

test(".gitignore: the person's lines are kept in place, the starter's missing lines are added, none twice", () => {
  const dest = fresh(); mkdirSync(dest);
  writeFileSync(join(dest, ".gitignore"), "node_modules\r\nmy-own-line");
  take(dest, { name: "A" });
  const gi = read(dest, ".gitignore");
  assert.ok(gi.startsWith("node_modules\r\nmy-own-line\r\n"));
  assert.ok(gi.includes("dist/") && gi.includes("!.env.example"));
  assert.equal(gi.split(/\r?\n/).filter((l) => l.trim() === "node_modules").length, 1);
  assert.equal(mergeGitignore("a\nb\n", "a\nb\n"), "a\nb\n");
  const none = fresh(); mkdirSync(none); take(none, { name: "B" });
  assert.equal(read(none, ".gitignore"), read(join(APP, "site"), ".gitignore"));
});

test("a library copy inside the project is allowed and ignored by git; the site does not need it", () => {
  const dest = fresh();
  const lib = join(dest, ".gilb-library");
  mkdirSync(join(lib, "web-apps"), { recursive: true });
  const done = take(dest, { name: "Inside" }, { libraryRoot: lib });
  assert.equal(done.libraryInside, ".gilb-library");
  assert.match(read(dest, ".gitignore"), /^\/\.gilb-library\/$/m);
  const odd = fresh(); mkdirSync(join(odd, "gilb-lib"), { recursive: true });
  assert.equal(take(odd, { name: "Odd" }, { libraryRoot: join(odd, "gilb-lib") }).libraryInside, "gilb-lib");
  assert.match(read(odd, ".gitignore"), /^\/gilb-lib\/$/m);
});

test("refuses, lists and writes nothing: index.html, AGENTS.md, CLAUDE.md, any other file, a site file", () => {
  const dest = fresh(); mkdirSync(join(dest, ".git"), { recursive: true });
  writeFileSync(join(dest, "index.html"), "<html></html>");
  writeFileSync(join(dest, "AGENTS.md"), "mine");
  writeFileSync(join(dest, "CLAUDE.md"), "mine");
  mkdirSync(join(dest, "src")); writeFileSync(join(dest, "notes.txt"), "x");
  const before = snapshot(dest);
  let err;
  try { take(dest, { name: "N" }); } catch (e) { err = e; }
  assert.ok(err instanceof TakeError);
  for (const f of ["index.html", "AGENTS.md", "CLAUDE.md", "src", "notes.txt"]) assert.ok(err.message.includes(`  ${f}\n`) || err.message.includes(`  ${f}`), f);
  assert.deepEqual(snapshot(dest), before);
  const withEnv = fresh(); mkdirSync(withEnv); writeFileSync(join(withEnv, ".env.example"), "MINE=1\n");
  assert.throws(() => take(withEnv, { name: "N" }), /\.env\.example/);
  assert.equal(read(withEnv, ".env.example"), "MINE=1\n");
  assert.deepEqual(readdirSync(withEnv), [".env.example"]);
});

test("refuses a project that is the library or inside it; a file is not a folder", () => {
  const lib = fresh(); mkdirSync(join(lib, "inner"), { recursive: true });
  assert.throws(() => take(lib, { name: "N" }, { libraryRoot: lib }), /library folder itself/);
  assert.throws(() => take(join(lib, "inner"), { name: "N" }, { libraryRoot: lib }), /inside the library/);
  const f = fresh(); writeFileSync(f, "x");
  assert.throws(() => take(f, { name: "N" }), /is a file/);
});

test("a name with an ampersand, an apostrophe and a colon stays valid in JSON, SVG, TypeScript and YAML", () => {
  const dest = fresh(); mkdirSync(dest);
  take(dest, { name: "Joe's: Fish & Chips" });
  JSON.parse(read(dest, "design-tokens.json"));
  assert.match(read(dest, "public/logo.svg"), /aria-label="Joe's: Fish &amp; Chips logo"/);
  assert.match(read(dest, "scripts/hydration/__tests__/hydration.test.ts"), /'Joe\\'s: Fish & Chips'/);
  assert.match(read(dest, "content/index.md"), /^description: "Joe's: Fish & Chips website starter/m.test(read(dest, "content/index.md")) ? /./ : /^description: "Joe's: Fish & Chips/m);
});

const ok = (stdout) => ({ status: 0, stdout });
const sha = (c) => c.repeat(40);

test("checkLibraryCurrent: current, ahead, stale, unreachable, not a clone", () => {
  const root = fresh(); mkdirSync(root);
  const git = (m) => (args) => {
    if (args.includes("--show-toplevel")) return ok(`${root}\n`);
    if (args.includes("HEAD") && args.includes("rev-parse")) return ok(`${sha("a")}\n`);
    if (args[0] === "ls-remote") return m.remote;
    if (args.includes("cat-file")) return { status: m.have ? 0 : 1 };
    if (args.includes("merge-base")) return { status: m.ancestor ? 0 : 1 };
    return { status: 1 };
  };
  assert.equal(checkLibraryCurrent(root, { git: git({ remote: ok(`${sha("a")}\trefs/heads/main\n`) }) }).head, sha("a"));
  assert.ok(checkLibraryCurrent(root, { git: git({ remote: ok(`${sha("b")}\trefs/heads/main\n`), have: true, ancestor: true }) }));
  assert.throws(() => checkLibraryCurrent(root, { git: git({ remote: ok(`${sha("b")}\trefs/heads/main\n`), have: false }) }), /older than GitHub main/);
  assert.throws(() => checkLibraryCurrent(root, { git: git({ remote: { status: 128, stderr: "fatal: unable to access\n" } }) }), /Cannot reach GitHub/);
  assert.throws(() => checkLibraryCurrent(root, { git: () => ({ status: 128 }) }), /not the top of a git clone/);
});

test("libraryKind: a folder with .git is a clone, one without is an archive", () => {
  const a = fresh(); mkdirSync(a); assert.equal(libraryKind(a), "archive");
  mkdirSync(join(a, ".git")); assert.equal(libraryKind(a), "clone");
});

test("the CLI: every refusal and failure ends with the exact line; --no-update-check and an archive say what was not checked", () => {
  const run = (...args) => spawnSync(process.execPath, [TAKE, ...args], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  const lastLine = (s) => s.trim().split("\n").pop();
  let r = run();
  assert.equal(r.status, 2); assert.equal(lastLine(r.stderr), FAILURE_LINE);
  const busy = fresh(); mkdirSync(busy); writeFileSync(join(busy, "index.html"), "x");
  r = run(busy, "--name", "N", "--no-update-check");
  assert.equal(r.status, 1); assert.equal(lastLine(r.stderr), FAILURE_LINE); assert.match(r.stderr, /index\.html/);
  r = run(fresh(), "--no-update-check");
  assert.equal(r.status, 1); assert.equal(lastLine(r.stderr), FAILURE_LINE); assert.match(r.stderr, /--name is missing/);
  assert.equal(FAILURE_LINE, "Engine A is not in place. Tell the person this in plain words before you build anything else.");
  const good = fresh();
  r = run(good, "--name", "CLI Site", "--no-update-check");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /Not checked against GitHub main/);
  const lines = r.stdout.trim().split("\n");
  assert.equal(lines[lines.length - 1], "Read AGENTS.md first.");
  assert.match(lines[lines.length - 2], /npm ci.*npm run build/);
  assert.ok(existsSync(join(good, "package.json")));
});
