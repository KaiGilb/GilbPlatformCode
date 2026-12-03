// @vitest-environment node
// Batch X2: a Chrome run that makes no PDF (seen on a starved Mac: qa331 failed in full suites, exit code 0 after 3.7 s) says why in the bridge log and in one short sentence. MOCK: the "chrome" is a shell script; the real-Chrome evidence is in .sonnet-runs/bg-live/x2.
// Spec: Kai-Zen batch X2 item 3: when the PDF cannot be made the person gets a short reason they can act on, and the bridge log gets the detail (exit code, signal, time, end of stderr) with no secret and no page content.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as R from "./renderPdf.ts";
import { removeTestDir } from "./testTeardown.mjs";

let tmp;
const root = () => (tmp ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "x2nopdf-"))));
afterEach(async () => { if (tmp) await removeTestDir(tmp); tmp = undefined; });
const WIN = process.platform === "win32";
function setup(chromeBody) {
  const p = path.join(root(), "proj");
  fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(p, "a.html"), "<p>x</p>");
  const ownRoot = path.join(root(), "own");
  fs.mkdirSync(ownRoot, { recursive: true });
  const count = path.join(root(), "count");
  const f = path.join(root(), "fake.sh");
  fs.writeFileSync(f, `#!/bin/bash\nfor a in "$@"; do case "$a" in --print-to-pdf=*) OUT="\${a#--print-to-pdf=}";; esac; done\necho x >> "${count}"\nN=$(($(wc -l < "${count}")))\n${chromeBody}\n`, { mode: 0o755 });
  const logs = [];
  return { p, count, logs, d: { project: fs.realpathSync.native(p), projectName: "proj", ownRoot, protectedHit: () => null, writeBlock: () => null, chrome: f, platform: "linux", log: (l) => logs.push(l) } };
}
const runs = (count) => (fs.existsSync(count) ? fs.readFileSync(count, "utf8").trim().split("\n").length : 0);

describe.skipIf(WIN)("render_pdf: a Chrome run with no PDF", () => {
  it("no PDF: a short sentence to the person with the exit code, and one log line each with code, signal, time and the end of stderr; the token and the run folder are not in it", async () => {
    const s = setup(`echo "url \${@: -1}" >&2\necho "boom in $PWD" >&2\nexit 3`);
    const r = await R.renderPdf({ file: "a.html" }, s.d);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/^Chrome did not make a PDF \(it quit with code 3\)\./);
    expect(r.text.length).toBeLessThan(160);
    expect(runs(s.count)).toBe(1); // one run, no retry (see renderPdf.ts)
    const lines = s.logs.filter((l) => l.includes("no-pdf"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/no-pdf code=3 signal=none ran-ms=\d+ profile=\S+ stderr=.*boom in <run>/);
    expect(lines[0]).not.toContain(path.join(root(), "own"));
    expect(lines[0]).toContain("url http://report.invalid/<token>/");
    expect(lines[0]).not.toMatch(/[0-9a-f]{32}/); // the run's token
  });
});
