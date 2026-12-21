// @vitest-environment node
// The take script: what it asks for, what it copies and what it renames. It runs against this folder's own files, so a
// change to the starter that the script does not follow fails here. This file is not copied into a new app.
import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error a plain Node script with JSDoc types, not a module of the app
import { checkLibraryCurrent, checkOptions, GIT_ENV, parseArgs, take, TakeError } from "../scripts/take.mjs";

const app = process.cwd();
// Outside the library, as a new app must be: beside the clone, under a name no project uses.
const scratch = resolve(app, "..", "..", "..", `.starter-app-take-test-${process.pid}`);
const read = (dir: string, rel: string) => readFileSync(join(dir, rel), "utf8");
let n = 0;
const fresh = () => join(scratch, `app-${++n}`);

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("checkOptions", () => {
  it("takes an id and a name; the vault suffix defaults to the id without hyphens, and no port is asked for", () => {
    expect(checkOptions({ id: "plant-diary", name: " Plant Diary " })).toEqual({ id: "plant-diary", name: "Plant Diary", suffix: "plantdiary", port: null });
    expect(checkOptions({ id: "plants", name: "Plants", suffix: "garden", port: "5301" })).toEqual({ id: "plants", name: "Plants", suffix: "garden", port: 5301 });
  });

  it.each([
    [{ name: "Plants" }, "--id must start with a letter"],
    [{ id: "Plants", name: "Plants" }, "--id must start with a letter"],
    [{ id: "plants" }, "--name is missing"],
    [{ id: "plants", name: 'Pla"nts' }, "--name must not hold a quote"],
    [{ id: "plants", name: "Plants", suffix: "my-plants" }, "--suffix must hold only lower-case letters and digits."],
    [{ id: "plants", name: "Plants", port: "80" }, "--port must be a whole number from 1024 to 65535."],
    [{ id: "plants", name: "Plants", port: "5251" }, "--port 5251 is not free to take"],
    [{ id: "plants", name: "Plants", port: "5173" }, "--port 5173 is not free to take"],
  ])("refuses %j", (options, sentence) => {
    expect(() => checkOptions(options)).toThrow(TakeError);
    expect(() => checkOptions(options)).toThrow(sentence);
  });
});

describe("take", () => {
  it("copies the starter, renames it, points its units at this library, and leaves out what a new app must not inherit", () => {
    const dest = fresh();
    const done = take(dest, { id: "plant-diary", name: "Plant Diary", port: 5301 });

    const pkg = JSON.parse(read(dest, "package.json"));
    expect(pkg.name).toBe("plant-diary");
    const units = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies }).filter(([name]) => name.startsWith("@kaigilb/"));
    expect(units.length).toBeGreaterThan(15);
    for (const [name, value] of units) {
      const folder = resolve(dest, String(value).replace(/^file:/, ""));
      expect(folder, name).toBe(resolve(app, "..", "..", "units", name.replace("@kaigilb/gilbplatformcode-", "")));
      expect(existsSync(join(folder, "package.json")), name).toBe(true);
    }

    const settings = read(dest, "src/settings.ts");
    expect(settings).toContain('appId: "plant-diary"');
    expect(settings).toContain('appName: "Plant Diary"');
    expect(settings).toContain('vaultNameSuffix: "plantdiary"');
    expect(settings).toContain('vaultType: ""'); // the new app's own type is still to be set
    expect(read(dest, "index.html")).toContain("<title>Plant Diary</title>");
    expect(read(dest, "vite.config.mjs")).toContain("server: { port: 5301, strictPort: true");
    expect(read(dest, "vite.config.mjs")).not.toContain("5262");
    expect(read(dest, "scripts/browser-proof.mjs")).toContain("http://localhost:5301");
    expect(read(dest, "scripts/browser-proof.mjs")).not.toContain("5262"); // the comment and the default both name the new port

    // The README is the new app's own: its name, where it came from, and not how to take the starter.
    const readme = read(dest, "README.md");
    expect(readme.startsWith("# Plant Diary\n")).toBe(true);
    expect(readme).toContain("## Where this app came from");
    expect(readme).not.toContain("Take it for a new app");
    expect(readme).not.toContain("<!-- take:");
    expect(readme).not.toContain("git clone");
    expect(readme).not.toContain("5262");
    for (const kept of ["## What you still set by hand", "## Run it", "## Run its tests", "## Add your records", "## Not yet proven live"]) expect(readme, kept).toContain(kept);

    // The library's licence travels as its own file; the taken app does not call itself ours.
    expect(existsSync(join(dest, "LICENSE"))).toBe(false);
    expect(readFileSync(join(dest, "LICENSE-GilbPlatformCode.txt"))).toEqual(readFileSync(join(app, "LICENSE")));
    expect(readFileSync(join(dest, "LICENSE-GilbPlatformCode.txt"))).toEqual(readFileSync(join(app, "..", "..", "LICENSE")));
    expect(done.files).toContain("LICENSE-GilbPlatformCode.txt");
    expect("license" in pkg).toBe(false);
    expect(readme).toContain("The code taken from the library is under the GilbPlatformCode Licence, in `LICENSE-GilbPlatformCode.txt`; the app and the changes made to it are the owner's.");

    expect(read(dest, ".npmrc")).toBe(read(app, ".npmrc")); // units are installed as copies
    expect(read(dest, "public/style.tokens.json")).toBe(read(app, "public/style.tokens.json"));
    for (const left of ["node_modules", "dist", "package-lock.json", "scripts/take.mjs", "test/take.test.ts"]) expect(existsSync(join(dest, left)), left).toBe(false);
    for (const kept of ["README.md", "src/main.tsx", "src/App.tsx", "src/fake.tsx", "src/sections.tsx", "src/records/RecordsHome.tsx", "styles/app.css", "test/app.test.tsx", "test/setup.ts", "scripts/check-build.mjs", ".gitignore", "tsconfig.json"]) {
      expect(done.files, kept).toContain(kept);
      expect(existsSync(join(dest, kept)), kept).toBe(true);
    }
  });

  it("without a port it keeps the starter's", () => {
    const dest = fresh();
    take(dest, { id: "plants", name: "Plants" });
    expect(read(dest, "vite.config.mjs")).toBe(read(app, "vite.config.mjs"));
    expect(read(dest, "scripts/browser-proof.mjs")).toBe(read(app, "scripts/browser-proof.mjs"));
    expect(read(dest, "README.md")).toContain("It still has the starter's own dev port, 5262."); // and says so, with what to do
  });

  it("refuses a folder that holds something, and a folder inside the library, and writes nothing", () => {
    const full = fresh();
    mkdirSync(full, { recursive: true });
    take(full, { id: "plants", name: "Plants" });
    const before = readdirSync(full).sort();
    expect(() => take(full, { id: "other", name: "Other" })).toThrow("is not empty");
    expect(readdirSync(full).sort()).toEqual(before);
    expect(read(full, "src/settings.ts")).toContain('appId: "plants"');

    const inside = resolve(app, "..", "taken-app");
    expect(() => take(inside, { id: "plants", name: "Plants" })).toThrow("must be outside the library's folder");
    expect(existsSync(inside)).toBe(false);
  });

  it("as a command: exit 2 when called wrong, exit 1 with the sentence when refused, exit 0 and the next steps when taken", () => {
    const script = join(app, "scripts", "take.mjs");
    const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    expect(run().status).toBe(2);
    expect(run(fresh(), "--id").status).toBe(2);
    const refused = run(fresh(), "--id", "Bad Id", "--name", "X", "--no-update-check");
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("--id must start with a letter");
    const dest = fresh();
    const taken = run(dest, "--id", "plants", "--name", "Plants", "--no-update-check");
    expect(taken.status, taken.stderr).toBe(0);
    expect(taken.stdout).toContain(`Took the starter as "Plants" (plants) into ${dest}`);
    expect(taken.stdout).toContain("The dev port is still the starter's, 5262.");
    expect(taken.stdout).toContain("npm install, then npm test, then npm run dev:fake");
  });
});

describe("checkLibraryCurrent", () => {
  const ident = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"];
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync("git", [...ident, ...args], { cwd, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const commit = (dir: string, file: string) => {
    writeFileSync(join(dir, file), file);
    git(dir, "add", file);
    git(dir, "commit", "-q", "-m", file);
    return git(dir, "rev-parse", "HEAD");
  };
  /** An "upstream" with two commits on main, and a clone of it. */
  const world = () => {
    const base = join(scratch, `git-${++n}`);
    const up = join(base, "upstream");
    mkdirSync(up, { recursive: true });
    git(up, "init", "-q", "-b", "main");
    const one = commit(up, "one");
    const two = commit(up, "two");
    const clone = join(base, "clone");
    git(base, "clone", "-q", up, clone);
    return { base, up, one, two, clone };
  };

  it("passes and returns head and main for a clone at main", () => {
    const w = world();
    expect(checkLibraryCurrent(w.clone, { url: w.up })).toEqual({ head: w.two, main: w.two });
  });

  it("refuses a clone behind main, prints the update command, and passes once that command is run", () => {
    const w = world();
    git(w.clone, "reset", "-q", "--hard", w.one);
    let message = "";
    try { checkLibraryCurrent(w.clone, { url: w.up }); } catch (e) { expect(e).toBeInstanceOf(TakeError); message = (e as Error).message; }
    expect(message).toContain("older than GitHub main");
    expect(message).toContain(`it is at ${w.one.slice(0, 8)}, main is at ${w.two.slice(0, 8)}`);
    const command = `git -C "${w.clone}" fetch ${w.up} main && git -C "${w.clone}" merge --ff-only FETCH_HEAD`;
    expect(message).toContain(command);
    const r = spawnSync("sh", ["-c", command], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(checkLibraryCurrent(w.clone, { url: w.up }).head).toBe(w.two);
  });

  it("passes a clone with a local commit on top of main", () => {
    const w = world();
    const mine = commit(w.clone, "mine");
    expect(checkLibraryCurrent(w.clone, { url: w.up })).toEqual({ head: mine, main: w.two });
  });

  it("refuses a clone that diverged from main", () => {
    const w = world();
    git(w.clone, "reset", "-q", "--hard", w.one);
    commit(w.clone, "other");
    expect(() => checkLibraryCurrent(w.clone, { url: w.up })).toThrow("older than GitHub main");
    git(w.clone, "fetch", "-q", w.up, "main"); // now main's commit is here: still diverged
    expect(() => checkLibraryCurrent(w.clone, { url: w.up })).toThrow("older than GitHub main");
  });

  it("refuses a folder that is not a git clone", () => {
    const dir = join(scratch, `plain-${++n}`);
    mkdirSync(dir, { recursive: true });
    expect(() => checkLibraryCurrent(dir, { url: dir })).toThrow("is not a git clone");
  });

  it("refuses when GitHub cannot be reached", () => {
    const w = world();
    expect(() => checkLibraryCurrent(w.clone, { url: join(w.base, "does-not-exist") })).toThrow("Cannot reach GitHub");
  });
});

describe("the default git runner", () => {
  it("never waits on a credential prompt", () => {
    expect(GIT_ENV.GIT_TERMINAL_PROMPT).toBe("0");
  });
});

describe("parseArgs", () => {
  it("accepts --no-update-check before and after the target", () => {
    expect(parseArgs(["--no-update-check", "app", "--id", "a"])).toEqual({ target: "app", options: { id: "a" }, noUpdateCheck: true });
    expect(parseArgs(["app", "--id", "a", "--no-update-check"])?.noUpdateCheck).toBe(true);
    expect(parseArgs(["app", "--id", "a"])?.noUpdateCheck).toBeUndefined();
  });
  it("refuses a value on the flag, an unknown flag and a flag without its value", () => {
    expect(parseArgs(["app", "--no-update-check=1"])).toBeNull();
    expect(parseArgs(["app", "--colour", "x"])).toBeNull();
    expect(parseArgs(["app", "--id"])).toBeNull();
  });
});
