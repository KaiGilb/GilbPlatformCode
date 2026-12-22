// @vitest-environment node
/**
 * S-FREE-6, REAL: the Mac browser words of a Codex code turn, followed literally, inside the real `codex sandbox` with the bridge's own profile and environment. No model call, no sign-in.
 * It installs Playwright and its headless shell from the network (about 100 MB), so it runs ONLY with CODEX_REAL_BROWSER=1, on macOS with `codex` on the PATH.
 * Proves: the words open a page served inside the sandbox, read its text and a console error; without the two arguments the same launch fails.
 */
import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { codexCodeProfile, codexCodeChildEnv, codexCommandTempConfig, prepareCodexCommandTemp, scanCodexFolder, CODEX_CHAT_OVERRIDES, CODEX_MAC_TEMP_BROWSER_SENTENCE } from "../bridge/bridge.mjs";

const which = process.platform === "darwin" && process.env.CODEX_REAL_BROWSER === "1" ? spawnSync("/usr/bin/which", ["codex"], { encoding: "utf8" }) : null;
const HAVE = !!which && which.status === 0;
const scratch = [];
afterAll(() => { for (const d of scratch) fs.rmSync(d, { recursive: true, force: true }); });

/** The page and its server, then the check an agent writes from the sentence: the arguments come from the command line so the same file is also the control. */
const CHECK = `
const http = require("node:http");
const { chromium } = require("playwright");
const server = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end('<h1>Hello from the sandbox</h1><script>console.error("boom-123")</script>'); });
server.listen(0, "127.0.0.1", async () => {
  let code = 0;
  try {
    const browser = await chromium.launch({ args: JSON.parse(process.argv[2]) });
    const page = await browser.newPage();
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    const res = await page.goto("http://127.0.0.1:" + server.address().port + "/");
    console.log("STATUS " + res.status());
    console.log("TEXT " + await page.innerText("body"));
    console.log("CONSOLE " + errors.join(" | "));
    await browser.close();
  } catch (e) { console.log("LAUNCH-FAILED " + String(e.message).split("\\n")[0]); code = 1; }
  server.close();
  process.exit(code);
});
`;

(HAVE ? describe : describe.skip)("S-FREE-6 the browser words through the real codex sandbox (no model call)", () => {
  it("the sentence's words open a served page and read its text and console error; without the two arguments the browser does not start", async () => {
    // The words, taken from the sentence itself.
    const browsers = /PLAYWRIGHT_BROWSERS_PATH="([^"]+)"/.exec(CODEX_MAC_TEMP_BROWSER_SENTENCE)[1];
    const install = /`([^`]*playwright install[^`]*)`/.exec(CODEX_MAC_TEMP_BROWSER_SENTENCE)[1];
    const args = /args (\[[^\]]+\])/.exec(CODEX_MAC_TEMP_BROWSER_SENTENCE)[1];
    expect(JSON.parse(args)).toEqual(["--single-process", "--no-zygote"]);

    const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "free6-")));
    scratch.push(base);
    const home = path.join(base, "home"), codexHome = path.join(base, "codex"), project = path.join(base, "project");
    for (const d of [home, codexHome, project]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(project, "package.json"), '{"name":"p","private":true}\n');
    fs.writeFileSync(path.join(project, "check.cjs"), CHECK);
    const temp = prepareCodexCommandTemp(project);
    const run = async (script) => {
      const sc = await scanCodexFolder({ folder: project, platform: "darwin", deniedIds: new Set() });
      expect(sc.ok).toBe(true);
      const prof = codexCodeProfile({ name: `gilb_codex_code_${crypto.randomBytes(4).toString("hex")}`, folder: project, home: [home], platform: "darwin", codexHome: [codexHome], nestedTools: sc.scan.nested.map((n) => n.rel) });
      expect(prof.refused).toBeUndefined();
      const env = { ...codexCodeChildEnv(process.env, "darwin", [], project), ...codexCommandTempConfig(temp, "darwin").shell_environment_policy.set, HOME: home, CODEX_HOME: codexHome };
      const r = spawnSync("codex", [...CODEX_CHAT_OVERRIDES, ...prof.args, "sandbox", "--", "/bin/zsh", "-c", script], { cwd: project, env, encoding: "utf8", timeout: 600_000 });
      console.log(`$ ${script}\n[exit ${r.status}] ${(r.stdout ?? "").trim().slice(-1500)}${r.status ? `\nSTDERR ${(r.stderr ?? "").trim().slice(-800)}` : ""}`);
      return r;
    };
    const setUp = await run(`export PLAYWRIGHT_BROWSERS_PATH="${browsers}" && npm install -D playwright 2>&1 && ${install} 2>&1`);
    expect(setUp.status).toBe(0);
    expect(fs.readdirSync(path.join(project, "node_modules", ".cache", "ms-playwright")).some((n) => n.startsWith("chromium_headless_shell"))).toBe(true);

    const ok = await run(`export PLAYWRIGHT_BROWSERS_PATH="${browsers}" && node check.cjs '${args}'`);
    expect(ok.stdout).toContain("STATUS 200");
    expect(ok.stdout).toContain("TEXT Hello from the sandbox");
    expect(ok.stdout).toContain("CONSOLE boom-123");
    expect(ok.status).toBe(0);

    const bad = await run(`export PLAYWRIGHT_BROWSERS_PATH="${browsers}" && node check.cjs '[]'`);
    expect(bad.stdout).toContain("LAUNCH-FAILED");
    expect(bad.status).not.toBe(0);
    expect(fs.readdirSync(home)).toEqual([]);
  }, 900_000);
});
