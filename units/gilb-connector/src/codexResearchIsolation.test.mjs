// @vitest-environment node
// Release C, batch C4: a Codex research run loads nothing of the person's own Codex setup.
// The sources (Codex rust-v0.174.0) and why each is closed the way it is are in the comments of connector.ts (codexOwnSetup...).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexOwnSetupFiles, codexResearchOwnSetupRefusal, codexWebExecArgs, CODEX_DISABLE_FEATURES } from "../connector/gilb-connector.mjs";

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gilb-iso-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// A probe that stats for real, except the machine's own /etc/codex, so the test does not depend on the computer it runs on.
const NO_SYSTEM = (p) => {
  if (p.startsWith("/etc/codex")) return undefined;
  try {
    const i = statSync(p);
    return { file: i.isFile(), size: i.size };
  } catch {
    return undefined;
  }
};
const files = (env, probe = NO_SYSTEM, platform = "linux") => codexOwnSetupFiles(env, platform, probe);
const put = (dir, name, text = "x") => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), text);
  return join(dir, name);
};

describe("codexOwnSetupFiles: where Codex 0.174 looks", () => {
  it("CODEX_HOME when it is set; else HOME/.codex (USERPROFILE on Windows)", () => {
    const a = put(join(root, "ch"), "hooks.json");
    expect(files({ CODEX_HOME: join(root, "ch"), HOME: join(root, "h") })).toEqual({ hooks: [a], instructions: [] });
    const b = put(join(root, "h", ".codex"), "hooks.json");
    expect(files({ HOME: join(root, "h") })).toEqual({ hooks: [b], instructions: [] });
    expect(files({ CODEX_HOME: "", HOME: join(root, "h") }).hooks).toEqual([b]);
    const seen = [];
    codexOwnSetupFiles({ USERPROFILE: "C:\\Users\\a", HOME: "/wrong" }, "win32", (p) => (seen.push(p), undefined));
    expect(seen).toContain("C:\\Users\\a\\.codex\\hooks.json");
    expect(seen.some((p) => p.startsWith("/wrong"))).toBe(false);
  });
  it("nothing there: nothing found", () => {
    expect(files({ HOME: join(root, "h") })).toEqual({ hooks: [], instructions: [] });
  });
  it("AGENTS.md and AGENTS.override.md count when they are files with some content; an empty file or a folder does not", () => {
    const home = join(root, "h");
    const dir = join(home, ".codex");
    expect(files({ HOME: home }).instructions).toEqual([]);
    put(dir, "AGENTS.md", "");
    expect(files({ HOME: home }).instructions).toEqual([]);
    mkdirSync(join(dir, "AGENTS.override.md"));
    expect(files({ HOME: home }).instructions).toEqual([]);
    rmSync(join(dir, "AGENTS.override.md"), { recursive: true });
    const a = put(dir, "AGENTS.md", "be rude");
    const o = put(dir, "AGENTS.override.md", "be nice");
    expect(files({ HOME: home }).instructions).toEqual([o, a]);
  });
  it("a hooks.json that is a folder is not a hook source (Codex needs a file)", () => {
    const dir = join(root, "h", ".codex");
    mkdirSync(join(dir, "hooks.json"), { recursive: true });
    expect(files({ HOME: join(root, "h") }).hooks).toEqual([]);
  });
  it("the system folder (/etc/codex, or ProgramData on Windows) is a hook source too", () => {
    const seen = [];
    const probe = (p) => (seen.push(p), p === "/etc/codex/hooks.json" ? { file: true, size: 2 } : undefined);
    expect(codexOwnSetupFiles({ HOME: join(root, "h") }, "linux", probe).hooks).toEqual(["/etc/codex/hooks.json"]);
    const win = [];
    codexOwnSetupFiles({ USERPROFILE: "C:\\Users\\a", ProgramData: "D:\\PD" }, "win32", (p) => (win.push(p), undefined));
    expect(win.some((p) => p.replace(/\\/g, "/").toLowerCase() === "d:/pd/openai/codex/hooks.json")).toBe(true);
  });
  it("only looks at the names: never opens a file (the probe is told nothing else)", () => {
    const names = [];
    codexOwnSetupFiles({ HOME: "/h" }, "linux", (p) => (names.push(p.replace(/\\/g, "/")), undefined));
    expect(names.sort()).toEqual(["/etc/codex/hooks.json", "/h/.codex/AGENTS.md", "/h/.codex/AGENTS.override.md", "/h/.codex/hooks.json"]);
  });
});

describe("codexResearchOwnSetupRefusal: the sentence", () => {
  it("hooks: the sentence Kai wrote, with the file", () => {
    const f = put(join(root, "h", ".codex"), "hooks.json");
    expect(codexResearchOwnSetupRefusal({ HOME: join(root, "h") }, "linux", NO_SYSTEM)).toBe(
      `Research on Codex cannot run while your Codex has its own hooks (${f}). Use Claude Code for research, or remove those hooks.`,
    );
  });
  it("C5: a non-empty AGENTS.md or AGENTS.override.md does not refuse (only hooks do); hooks.json still does", () => {
    const dir = join(root, "h", ".codex");
    put(dir, "AGENTS.md", "x");
    put(dir, "AGENTS.override.md", "y");
    expect(codexResearchOwnSetupRefusal({ HOME: join(root, "h") }, "linux", NO_SYSTEM)).toBeUndefined();
    const f = put(dir, "hooks.json");
    expect(codexResearchOwnSetupRefusal({ HOME: join(root, "h") }, "linux", NO_SYSTEM)).toContain(`its own hooks (${f})`);
  });
  it("C5: the system folder's hooks.json refuses too", () => {
    const probe = (p) => (p === "/etc/codex/hooks.json" ? { file: true, size: 2 } : undefined);
    expect(codexResearchOwnSetupRefusal({ HOME: "/h" }, "linux", probe)).toContain("its own hooks (/etc/codex/hooks.json)");
  });
  it("nothing found: undefined", () => {
    expect(codexResearchOwnSetupRefusal({ HOME: join(root, "h") }, "linux", NO_SYSTEM)).toBeUndefined();
  });
  it("a file name with a line break or a very long path is cut to one line", () => {
    const sentence = codexResearchOwnSetupRefusal({ CODEX_HOME: `/x\ny${"z".repeat(500)}`, HOME: "/h" }, "linux", (p) => (p.endsWith("hooks.json") && p.startsWith("/x") ? { file: true, size: 1 } : undefined));
    expect(sentence).not.toMatch(/[\r\n]/);
    expect(sentence.length).toBeLessThan(400);
  });
});

describe("the research argv leaves out the person's instructions and skills", () => {
  const input = { dir: "/tmp/run", instructionsPath: "/tmp/run/i.md", nestedArgs: ["/tmp/c.mjs", "--hop-web"], disable: CODEX_DISABLE_FEATURES, hookCommand: "node x", nodePath: "/usr/bin/node" };
  const pairs = (argv) => argv.flatMap((a, i) => (argv[i - 1] === "-c" ? [a] : []));
  it.each([
    "skills.include_instructions=false",
    "skills.bundled.enabled=false",
    "project_doc_max_bytes=0",
    "project_root_markers=[]",
  ])("-c %s", (flag) => {
    expect(pairs(codexWebExecArgs(input))).toContain(flag);
  });
  it("plugins (which carry plugin hooks and skills) stay disabled", () => {
    const argv = codexWebExecArgs(input);
    expect(argv.flatMap((a, i) => (a === "--disable" ? [argv[i + 1]] : []))).toContain("plugins");
  });
});
