// The take script: what it asks for, what it refuses, what it copies, renames and never touches.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FAILURE_LINE, STARTER_NAME, TakeError, archiveSource, checkLibraryCurrent, checkName, libraryKind, mergeGitignore, parseArgs, removeLibrary, slugOf, take } from "../scripts/take.mjs";

import { madeYours } from "../site/scripts/gates/made-yours.mjs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TAKE = join(APP, "scripts", "take.mjs");
const scratch = mkdtempSync(join(tmpdir(), "website-starter-react-take-"));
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
  assert.deepEqual(parseArgs(["p", "--name", "N", "--no-update-check"]), { target: "p", name: "N", noUpdateCheck: true, removeLibrary: false });
  assert.equal(parseArgs(["p", "--name", "N", "--remove-library"]).removeLibrary, true);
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
  const done = take(dest, { name: "Hilltop Bakery" }, { libraryCommit: "a".repeat(40), libraryDate: "2026-01-02T03:04:05+01:00" });
  assert.equal(done.slug, "hilltop-bakery");
  const after = snapshot(dest);
  for (const f of [".git/HEAD", ".npm-cache/x", ".claude/s.json", ".npmrc"]) assert.equal(after[f], before[f], `${f} untouched`);
  const pkg = JSON.parse(read(dest, "package.json"));
  assert.equal(pkg.name, "hilltop-bakery");
  assert.ok(!("license" in pkg));
  const lock = JSON.parse(read(dest, "package-lock.json"));
  assert.equal(lock.name, "hilltop-bakery");
  assert.equal(lock.packages[""].name, "hilltop-bakery");
  const tokens = JSON.parse(read(dest, "design-tokens.json"));
  assert.equal(tokens.brand.name, "Hilltop Bakery");
  assert.equal(tokens.brand.identity.siteName, "Hilltop Bakery");
  assert.equal(tokens.brand.identity.logoAlt, "Hilltop Bakery logo");
  assert.match(read(dest, "wrangler.toml"), /^name = "hilltop-bakery"$/m);
  assert.match(read(dest, "public/logo.svg"), /aria-label="Hilltop Bakery logo"/);
  assert.equal(read(dest, "LICENSE-GilbPlatformCode.txt"), readFileSync(join(APP, "LICENSE"), "utf8"));
  assert.ok(!existsSync(join(dest, "LICENSE")));
  assert.deepEqual(JSON.parse(read(dest, "STARTER-SOURCE.json")), { commit: "a".repeat(40), date: "2026-01-02T03:04:05+01:00", starter: "website-starter-react" });
  for (const f of ["AGENTS.md", "package-lock.json", "vite.config.ts", "functions/_middleware.ts", "docs/PUBLISH.md", "docs/OWN-DOMAIN.md", "vendor/gilbwebsitecode-react-hero/SOURCE"]) assert.ok(existsSync(join(dest, f)), f);
  for (const f of ["node_modules", "dist", "build", "app/generated", "public/_img", "tools/kz-see/node_modules"]) assert.ok(!existsSync(join(dest, f)), f);
});

test("no file of a taken site still shows the starter's name (the list gate G7 compares with keeps it)", () => {
  const dest = fresh(); take(dest, { name: "Hilltop Bakery" });
  const found = [];
  const walk = (d, p = "") => { for (const e of readdirSync(d, { withFileTypes: true })) { const r = p + e.name; if (e.isDirectory()) walk(join(d, e.name), r + "/"); else if (r !== "scripts/gates/starter-hashes.json" && !r.endsWith(".tgz") && read(d, e.name).includes(STARTER_NAME)) found.push(r); } };
  walk(dest);
  assert.deepEqual(found, []);
});

test("gate G7 after a take: nothing about the name, the starter's pictures, texts and logo are still found", () => {
  const dest = fresh(); take(dest, { name: "Hilltop Bakery" });
  const starter = JSON.parse(read(dest, "scripts/gates/starter-hashes.json"));
  const { problems } = madeYours(dest, { siteUrl: "https://hilltop.test", starter });
  assert.ok(!problems.some((p) => /brand name/.test(p)), problems.join("\n"));
  for (const f of ["public/logo.svg", "pictures/sample-hills.jpg", "content/index.mdx"]) assert.ok(problems.some((p) => p.startsWith(f)), f);
});

test("what a working copy of the starter holds besides it is not taken", () => {
  const app = fresh();
  cpSync(join(APP, "site"), join(app, "site"), { recursive: true, filter: (f) => !/node_modules|\/dist$|\/build$/.test(f) });
  cpSync(join(APP, "LICENSE"), join(app, "LICENSE"));
  for (const f of ["node_modules/x/i.js", "public/_og/a.png", "dist/index.html", ".env", ".dev.vars", "app/generated/a.json", "npm-debug.log"]) { mkdirSync(dirname(join(app, "site", f)), { recursive: true }); writeFileSync(join(app, "site", f), "x"); }
  const dest = fresh(); take(dest, { name: "N" }, { starter: app, libraryRoot: app });
  for (const f of ["node_modules", "public/_og", "dist", ".env", ".dev.vars", "app/generated", "npm-debug.log"]) assert.ok(!existsSync(join(dest, f)), f);
  assert.ok(existsSync(join(dest, ".env.example")));
});

test("a starter that no longer matches this script is refused before anything is written", () => {
  const app = fresh();
  cpSync(join(APP, "site"), join(app, "site"), { recursive: true, filter: (f) => !/node_modules/.test(f) });
  cpSync(join(APP, "LICENSE"), join(app, "LICENSE"));
  writeFileSync(join(app, "site", "wrangler.toml"), 'name = "other"\n');
  const dest = fresh();
  assert.throws(() => take(dest, { name: "N" }, { starter: app, libraryRoot: app }), /starter changed/);
  assert.ok(!existsSync(dest));
});

test(".gitignore: the person's lines are kept in place, the starter's missing lines are added, none twice", () => {
  const dest = fresh(); mkdirSync(dest);
  writeFileSync(join(dest, ".gitignore"), "node_modules\r\nmy-own-line");
  take(dest, { name: "A" });
  const gi = read(dest, ".gitignore");
  assert.ok(gi.startsWith("node_modules\r\nmy-own-line\r\n"));
  assert.ok(gi.includes("dist/") && gi.includes("!.env.example"));
  assert.equal(gi.split(/\r?\n/).filter((l) => l.trim() === "node_modules/").length, 1);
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

test("a name with an ampersand, an apostrophe and a colon stays valid in JSON, SVG and TypeScript", () => {
  const dest = fresh(); mkdirSync(dest);
  take(dest, { name: "Joe's: Fish & Chips" });
  JSON.parse(read(dest, "design-tokens.json"));
  JSON.parse(read(dest, "package.json"));
  assert.match(read(dest, "public/logo.svg"), /aria-label="Joe's: Fish &amp; Chips logo"/);
  for (const f of ["public/logo.svg", "pictures/sample-hills.jpg"]) assert.ok(existsSync(join(dest, f)), f);
});

test("a sample page that names the starter is renamed, stays valid YAML and is still recognised by G7", () => {
  const app = fresh();
  cpSync(join(APP, "site"), join(app, "site"), { recursive: true, filter: (f) => !/node_modules/.test(f) });
  cpSync(join(APP, "LICENSE"), join(app, "LICENSE"));
  writeFileSync(join(app, "site", "site.config.ts"), "export const by = 'Sample Studio'\n");
  writeFileSync(join(app, "site", "content", "about.md"), "---\ntitle: About Sample Studio\ndescription: \"Sample Studio, in short.\"\n---\n\n# Sample Studio\n");
  const dest = fresh(); take(dest, { name: "Joe's: Fish" }, { starter: app, libraryRoot: app });
  assert.equal(read(dest, "content/about.md"), "---\ntitle: \"About Joe's: Fish\"\ndescription: \"Joe's: Fish, in short.\"\n---\n\n# Joe's: Fish\n");
  assert.equal(read(dest, "site.config.ts"), "export const by = 'Joe\\'s: Fish'\n");
  assert.ok(madeYours(dest, { siteUrl: "https://x.test", starter: JSON.parse(read(dest, "scripts/gates/starter-hashes.json")) }).problems.some((p) => p.startsWith("content/about.md")));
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

// ---- --remove-library ----
const GIT_ID = ["-c", "user.name=T", "-c", "user.email=t@example.com"];
const git = (cwd, ...a) => { const r = spawnSync("git", [...GIT_ID, ...a], { cwd, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const REAL_REMOTE = "https://github.com/KaiGilb/GilbPlatformCode.git";
/** Writes the files that identify the library into `lib`. */
function identify(lib) {
  mkdirSync(join(lib, "web-apps", "website-starter-react"), { recursive: true });
  writeFileSync(join(lib, "README.md"), "# GilbPlatformCode\n");
  writeFileSync(join(lib, "LICENSE"), "GilbPlatformCode Licence v2\n");
  writeFileSync(join(lib, "web-apps", "website-starter-react", "package.json"), JSON.stringify({ name: "@kaigilb/gilbwebsitecode-website-starter-react" }));
}
/** A project with a fake library clone at project/<top>, committed, origin set. */
function cloneIn(top = ".gilb-library", remote = REAL_REMOTE) {
  const project = fresh(); const lib = join(project, top);
  mkdirSync(lib, { recursive: true }); identify(lib);
  git(lib, "init", "-q"); git(lib, "add", "-A"); git(lib, "commit", "-q", "-m", "x");
  git(lib, "remote", "add", "origin", remote);
  return { project, lib, top: lib, commit: git(lib, "rev-parse", "HEAD") };
}
const rl = (c) => removeLibrary({ project: c.project, libraryRoot: c.lib, libraryCommit: c.commit });

test("--remove-library: a clean clone at the commit taken is removed", () => {
  const c = cloneIn();
  const r = rl(c);
  assert.equal(r.removed, true, r.message); assert.ok(!existsSync(c.top)); assert.ok(existsSync(c.project));
});

test("--remove-library: an archive layout (.name/Library-main/) is removed with its top folder", () => {
  const project = fresh(); const top = join(project, ".gilb-library"); const lib = join(top, "GilbPlatformCode-main");
  mkdirSync(lib, { recursive: true }); identify(lib);
  const r = removeLibrary({ project, libraryRoot: lib });
  assert.equal(r.removed, true, r.message); assert.ok(!existsSync(top));
});

test("--remove-library: kept when something is not as expected, and says why", () => {
  const keepCase = (c, why, opts = {}) => { const r = removeLibrary({ project: c.project, libraryRoot: c.lib, libraryCommit: c.commit, ...opts }); assert.equal(r.removed, false); assert.match(r.message, why); assert.ok(existsSync(c.top), why.source); };
  let c = cloneIn(); writeFileSync(join(c.lib, "README.md"), "# GilbPlatformCode\nchanged\n"); keepCase(c, /changed, untracked or ignored/);
  c = cloneIn(); writeFileSync(join(c.lib, "new.txt"), "x"); keepCase(c, /changed, untracked or ignored/);
  c = cloneIn(); writeFileSync(join(c.lib, ".gitignore"), "ign\n"); git(c.lib, "add", ".gitignore"); git(c.lib, "commit", "-q", "-m", "y"); c.commit = git(c.lib, "rev-parse", "HEAD"); writeFileSync(join(c.lib, "ign"), "x"); keepCase(c, /changed, untracked or ignored/);
  c = cloneIn(".gilb-library", "https://github.com/someone/else.git"); keepCase(c, /remote origin/);
  c = cloneIn(); c.commit = "0".repeat(40); keepCase(c, /HEAD is not the commit/);
  c = cloneIn(); writeFileSync(join(c.lib, "README.md"), "# GilbPlatformCode\ns\n"); git(c.lib, "stash", "-q"); keepCase(c, /stash/);
  c = cloneIn(); git(c.lib, "checkout", "-q", "-b", "other"); writeFileSync(join(c.lib, "o.txt"), "x"); git(c.lib, "add", "o.txt"); git(c.lib, "commit", "-q", "-m", "o"); git(c.lib, "checkout", "-q", "-"); keepCase(c, /local branch/);
  c = cloneIn("library"); keepCase(c, /does not start with a dot/);
  c = cloneIn(); keepCase(c, /not inside the project/, { project: fresh() });
  c = cloneIn(); writeFileSync(join(c.lib, "web-apps", "website-starter-react", "package.json"), "{}"); git(c.lib, "commit", "-aqm", "z"); c.commit = git(c.lib, "rev-parse", "HEAD"); keepCase(c, /do not identify/);
  // archive: top holds more than the library folder
  const project = fresh(); const top = join(project, ".lib"); const lib = join(top, "L-main");
  mkdirSync(lib, { recursive: true }); identify(lib); writeFileSync(join(top, "mine.txt"), "x");
  const r = removeLibrary({ project, libraryRoot: lib }); assert.equal(r.removed, false); assert.match(r.message, /holds more than/); assert.ok(existsSync(top));
});

test("--remove-library: a linked top folder is kept and the link target is untouched", () => {
  const project = fresh(); const real = fresh(); mkdirSync(real, { recursive: true }); identify(real);
  mkdirSync(project, { recursive: true }); symlinkSync(real, join(project, ".gilb-library"));
  const r = removeLibrary({ project, libraryRoot: join(project, ".gilb-library") });
  assert.equal(r.removed, false); assert.ok(existsSync(join(real, "README.md"))); assert.ok(existsSync(join(project, ".gilb-library")));
});

test("--remove-library: read-only files and a failing removal never throw", () => {
  const c = cloneIn();
  const r = removeLibrary({ project: c.project, libraryRoot: c.lib, libraryCommit: c.commit, rm: () => { throw new Error("EBUSY: locked"); } });
  assert.equal(r.removed, false); assert.match(r.message, /Could not remove/); assert.match(r.message, /site is in place/);
});

test("the CLI with --remove-library: archive layout is removed and exits 0; without a SOURCE-COMMIT the commit is unknown", () => {
  const project = fresh(); const top = join(project, ".gilb-library"); const lib = join(top, "GilbPlatformCode-main");
  const app = join(lib, "web-apps", "website-starter-react");
  mkdirSync(app, { recursive: true });
  cpSync(join(APP, "scripts"), join(app, "scripts"), { recursive: true });
  cpSync(join(APP, "site"), join(app, "site"), { recursive: true, filter: (f) => !/node_modules|\/(dist|build)$/.test(f) });
  for (const f of ["package.json", "LICENSE"]) cpSync(join(APP, f), join(app, f));
  writeFileSync(join(lib, "README.md"), "# GilbPlatformCode\n"); writeFileSync(join(lib, "LICENSE"), "GilbPlatformCode Licence v2\n");
  const r = spawnSync(process.execPath, [join(app, "scripts", "take.mjs"), project, "--name", "Rm Site", "--remove-library"], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(!existsSync(top), r.stdout); assert.match(r.stdout, /Removed the library copy/);
  assert.ok(existsSync(join(project, "package.json")));
  assert.equal(r.stdout.trim().split("\n").pop(), "Read AGENTS.md first.");
});

test("the CLI with --remove-library: the real library is not inside the project, so it is kept, the site is in place, exit 0", () => {
  const dest = fresh();
  const r = spawnSync(process.execPath, [TAKE, dest, "--name", "Kept", "--no-update-check", "--remove-library"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(APP, "scripts", "take.mjs"))); assert.ok(existsSync(join(dest, "package.json")));
  assert.match(r.stdout, /Kept the library copy .*not inside the project/);
});

test("the CLI without --remove-library: a library copy inside the project stays and the text says it does no harm", () => {
  const project = fresh(); const top = join(project, ".gilb-library"); const lib = join(top, "L-main"); const app = join(lib, "web-apps", "website-starter-react");
  mkdirSync(app, { recursive: true });
  cpSync(join(APP, "scripts"), join(app, "scripts"), { recursive: true }); cpSync(join(APP, "site"), join(app, "site"), { recursive: true, filter: (f) => !/node_modules|\/(dist|build)$/.test(f) });
  for (const f of ["package.json", "LICENSE"]) cpSync(join(APP, f), join(app, f));
  const r = spawnSync(process.execPath, [join(app, "scripts", "take.mjs"), project, "--name", "Stay"], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  assert.equal(r.status, 0, r.stderr); assert.ok(existsSync(top)); assert.match(r.stdout, /does no harm if it stays/);
});

test("--remove-library is not run when the take refuses", () => {
  const project = fresh(); mkdirSync(project, { recursive: true }); writeFileSync(join(project, "index.html"), "x");
  const top = join(project, ".gilb-library"); const lib = join(top, "L-main"); const app = join(lib, "web-apps", "website-starter-react");
  mkdirSync(app, { recursive: true });
  cpSync(join(APP, "scripts"), join(app, "scripts"), { recursive: true }); cpSync(join(APP, "site"), join(app, "site"), { recursive: true, filter: (f) => !/node_modules|\/(dist|build)$/.test(f) });
  for (const f of ["package.json", "LICENSE"]) cpSync(join(APP, f), join(app, f));
  writeFileSync(join(lib, "README.md"), "# GilbPlatformCode\n"); writeFileSync(join(lib, "LICENSE"), "GilbPlatformCode Licence v2\n");
  const r = spawnSync(process.execPath, [join(app, "scripts", "take.mjs"), project, "--name", "No", "--remove-library"], { encoding: "utf8" });
  assert.equal(r.status, 1); assert.ok(existsSync(top));
});

// ---- STARTER-SOURCE.json: which commit the site came from ----
/** A throwaway library repository holding the starter's files, committed. */
function starterRepo() {
  const lib = fresh(); const app = join(lib, "web-apps", "website-starter-react");
  mkdirSync(app, { recursive: true });
  cpSync(join(APP, "scripts"), join(app, "scripts"), { recursive: true });
  cpSync(join(APP, "site"), join(app, "site"), { recursive: true, filter: (f) => !/node_modules|\/(dist|build)$/.test(f) });
  for (const f of ["package.json", "LICENSE", "SOURCE-COMMIT", ".gitattributes"]) cpSync(join(APP, f), join(app, f));
  writeFileSync(join(lib, "README.md"), "# GilbPlatformCode\n"); writeFileSync(join(lib, "LICENSE"), "GilbPlatformCode Licence v2\n");
  git(lib, "init", "-q"); git(lib, "add", "-A"); git(lib, "commit", "-q", "-m", "x");
  return { lib, app, commit: git(lib, "rev-parse", "HEAD"), date: git(lib, "show", "-s", "--format=%cI", "HEAD") };
}
/** `git archive` of the repository, unpacked into project/.gilb-library/ as the download is. */
function archiveOf(repo) {
  const project = fresh(); const top = join(project, ".gilb-library"); const tar = `${fresh()}.tar`;
  mkdirSync(top, { recursive: true });
  git(repo.lib, "archive", "--format=tar", "--prefix=GilbPlatformCode-main/", "-o", tar, "HEAD");
  const r = spawnSync("tar", ["-xf", tar, "-C", top], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return { project, app: join(top, "GilbPlatformCode-main", "web-apps", "website-starter-react") };
}
const takeFrom = (app, project, ...more) => spawnSync(process.execPath, [join(app, "scripts", "take.mjs"), project, "--name", "Source", ...more], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
const note = (project) => JSON.parse(read(project, "STARTER-SOURCE.json"));

test("STARTER-SOURCE.json from an archive holds the commit and date git wrote into it", () => {
  const repo = starterRepo();
  const a = archiveOf(repo);
  const r = takeFrom(a.app, a.project, "--remove-library");
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.deepEqual(note(a.project), { commit: repo.commit, date: repo.date, starter: "website-starter-react" });
  assert.ok(r.stderr.includes(repo.commit), r.stderr);
  assert.match(r.stdout, /Removed the library copy .*STARTER-SOURCE\.json as commit/);
  assert.doesNotMatch(r.stdout, /could not be told/);
});

test("an archive whose SOURCE-COMMIT is unreplaced gives commit null and says so, exit 0", () => {
  const repo = starterRepo();
  const a = archiveOf(repo);
  cpSync(join(APP, "SOURCE-COMMIT"), join(a.app, "SOURCE-COMMIT"));
  assert.match(read(a.app, "SOURCE-COMMIT"), /^\$Format:/);
  const r = takeFrom(a.app, a.project);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(note(a.project), { commit: null, date: null, starter: "website-starter-react" });
  assert.match(r.stdout, /could not be told/);
});

test("STARTER-SOURCE.json from a clone holds HEAD and its date", () => {
  const repo = starterRepo();
  const project = fresh();
  const r = takeFrom(repo.app, project, "--no-update-check");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(note(project), { commit: repo.commit, date: repo.date, starter: "website-starter-react" });
});

test("anything else in SOURCE-COMMIT is never copied into STARTER-SOURCE.json", () => {
  const c = "a".repeat(40); const d = "2026-01-02T03:04:05Z";
  const app = fresh(); mkdirSync(app);
  assert.deepEqual(archiveSource(app), {});
  for (const bad of ["<script>alert(1)</script>", `${c} <script>`, `${c} ${d} extra`, `${c} ${d}\nmore`, `x${c} ${d}`, `${c.slice(1)} ${d}`, ""]) {
    writeFileSync(join(app, "SOURCE-COMMIT"), bad);
    assert.deepEqual(archiveSource(app), {}, JSON.stringify(bad));
  }
  writeFileSync(join(app, "SOURCE-COMMIT"), `${c} ${d}\n`);
  assert.deepEqual(archiveSource(app), { commit: c, date: d });
  const a = archiveOf(starterRepo());
  writeFileSync(join(a.app, "SOURCE-COMMIT"), '"><script>alert(1)</script>\n');
  const r = takeFrom(a.app, a.project);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(note(a.project), { commit: null, date: null, starter: "website-starter-react" });
  assert.doesNotMatch(r.stdout + r.stderr, /<script>/);
});
