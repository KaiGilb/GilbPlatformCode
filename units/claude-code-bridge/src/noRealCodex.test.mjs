// @vitest-environment node
// SEC1 F10: no test may start the developer's real Codex or the developer's real Grok. An in-process createBridge without `codexBin` or `grokBin` never looks for them, but the built bridge run as a program does
// (the command line's default is the name "codex" and the name "grok", found on PATH). So every test that starts the built bridge with `--port` must also say `--codex` and `--grok` (the stand-in, or /no/such).
// The runs that refuse before any engine starts (a bad flag or origin, --selftest) are listed by what makes them refuse.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** A line with one of these is a run that exits before an engine starts. */
const REFUSED_BEFORE_START = ['"--allow-origin", "*"', '"--allow-orgin"', "--codex-instructions=other", "...flags, \"--claude\"", "--selftest", "...flags,"];

describe("SEC1 F10 tests never start the developer's real Codex", () => {
  it("every test line that runs the built bridge with --port names --codex and --grok, or is a run that refuses before any engine", () => {
    const bad = [];
    for (const f of fs.readdirSync(HERE).filter((n) => n.endsWith(".test.mjs") && n !== path.basename(fileURLToPath(import.meta.url)))) {
      fs.readFileSync(path.join(HERE, f), "utf8").split("\n").forEach((line, i) => {
        const runsBuilt = /(?:spawn|spawnSync|execFileSync|execFile)\(/.test(line) && /\bBUILT\b|bridge\/bridge\.mjs/.test(line) && line.includes('"--port"');
        if (!runsBuilt || (line.includes("--codex") && line.includes("--grok")) || REFUSED_BEFORE_START.some((s) => line.includes(s))) return;
        bad.push(`${f}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });

  it("the scan sees the two runs this step fixed (it is not an empty loop)", () => {
    const text = (n) => fs.readFileSync(path.join(HERE, n), "utf8");
    expect(text("bgLong.test.mjs")).toMatch(/BUILT, "--port".*"--codex", "\/no\/such", "--grok", "\/no\/such"/);
    expect(text("pairingHardening.test.mjs")).toMatch(/BUILT, "--claude", FAKE, "--codex", "\/no\/such", "--port".*"--grok", "\/no\/such"/);
  });
});
