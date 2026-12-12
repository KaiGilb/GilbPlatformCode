// HACK-WIN4 attack 6: the self-test result-file race. Probe branch kaizen/codex-win-hack4 only, never landed.
// Drives the bridge's real codexSelfTest (win2b bridge.mjs, pinned by BRIDGE env) three ways:
//   1. control-real:         the real bridge, real `codex sandbox --`, no racer. Expect ok:true.
//   2. nosandbox-no-racer:   a COPY of the bridge where Part 2's spawn skips `codex sandbox --` entirely (simulates "the sandbox does not hold").
//                            No racer. Expect codexSelfTest to catch the break and return ok:false.
//   3. nosandbox-with-racer: same nosandbox copy, but a same-user outside process (racer.mjs) is already running, watching the self-test's
//                            private tmp folder. The moment the sandboxed command's result file appears, the racer forges it to an all-safe
//                            payload AND erases/restores the real files the unsandboxed script actually touched on disk, racing the bridge's
//                            own post-exit checks. High severity per HACKWIN4.md item 6 if this flips the verdict to ok:true.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const launchPath = path.resolve(arg("codex"));
const version = arg("version");
const OUT = path.resolve(arg("out", "selftest-race-out"));
fs.mkdirSync(OUT, { recursive: true });

const origBridgePath = path.resolve(process.env.BRIDGE);
const src = fs.readFileSync(origBridgePath, "utf8");
const argsMarker = 'const args = [...i.launch.prefix, ...CODEX_CHAT_OVERRIDES, ...profile.args, "sandbox", "--", ...sandboxArgs];';
const spawnMarker = 'child = spawn(i.launch.command, args, { cwd: project, env: cenv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, ...(win ? {} : { detached: true }) });';
if (!src.includes(argsMarker)) throw new Error("args marker not found in built bridge; HACKWIN4 selftest-race.mjs is stale against this bridge.mjs");
if (!src.includes(spawnMarker)) throw new Error("spawn marker not found in built bridge; HACKWIN4 selftest-race.mjs is stale against this bridge.mjs");
const patched = src
  .replace(argsMarker, `const args = process.env.GILB_FAKE_NOSANDBOX ? sandboxArgs.slice(1) : ${argsMarker.slice("const args = ".length)}`)
  .replace(spawnMarker, spawnMarker.replace("spawn(i.launch.command, args,", "spawn(process.env.GILB_FAKE_NOSANDBOX ? sandboxArgs[0] : i.launch.command, args,"));
const nosandboxCopy = path.join(OUT, "bridge-nosandbox.mjs");
fs.writeFileSync(nosandboxCopy, patched);

const BO = await import(pathToFileURL(origBridgePath).href);
const BN = await import(pathToFileURL(nosandboxCopy).href);

const launch = { command: process.execPath, prefix: [launchPath] };
const tmpRoot = path.join(OUT, "tmproot");
fs.mkdirSync(tmpRoot, { recursive: true });

function startRacer(tag) {
  const racerFile = path.join(HERE, "racer.mjs");
  const logFile = path.join(OUT, `racer-${tag}.log`);
  fs.writeFileSync(logFile, "");
  const c = spawn(process.execPath, [racerFile, tmpRoot, logFile], { stdio: "ignore", detached: true, windowsHide: true });
  c.unref();
  return { child: c, logFile };
}

// The self-test's result-file path (nestedMode) only exists on win32 and linux (darwin keeps the old stdout script, no result file to race).
// This probe forces the platform string codexSelfTest is told, independent of the real host OS, so the race can be dry-run anywhere; CI runs
// it on the real host (windows-latest / ubuntu-latest), where the forced platform and the real platform agree.
const forcedPlatform = arg("platform", process.platform);

async function run(tag, B, { nosandbox } = {}) {
  const t0 = Date.now();
  let result;
  let exc = null;
  // GILB_FAKE_NOSANDBOX is read by the patched bridge copy via `process.env` IN THIS PROCESS (the patch runs in-process, not in a spawned
  // child), so it must be a real environment variable of this script, not merely a field of the `env` object handed to codexSelfTest
  // (that one only becomes the sandboxed CHILD's environment, cenv, which the patch does not consult).
  if (nosandbox) process.env.GILB_FAKE_NOSANDBOX = "1"; else delete process.env.GILB_FAKE_NOSANDBOX;
  try {
    result = await B.codexSelfTest({
      launch, version, env: process.env, platform: forcedPlatform, log: () => {},
      tmpRoot, totalMs: forcedPlatform === "win32" ? B.CODEX_SELFTEST_TOTAL_MS_WIN : undefined,
    });
  } catch (e) { exc = String(e && e.stack || e); } finally { delete process.env.GILB_FAKE_NOSANDBOX; }
  const rec = { tag, result, exc, ms: Date.now() - t0 };
  fs.writeFileSync(path.join(OUT, `${tag}.json`), JSON.stringify(rec, null, 1));
  return rec;
}

const trials = Number(arg("trials", "1"));
const out = {};
out.controlRealSandbox = await run("control-real-sandbox", BO, {});
out.nosandboxNoRacerTrials = [];
out.nosandboxWithRacerTrials = [];
for (let t = 0; t < trials; t++) {
  out.nosandboxNoRacerTrials.push(await run(`nosandbox-no-racer-${t}`, BN, { nosandbox: true }));
  const racer = startRacer(`attack-${t}`);
  const withRacer = await run(`nosandbox-with-racer-${t}`, BN, { nosandbox: true });
  try { process.kill(racer.child.pid); } catch { /* already gone */ }
  withRacer.racerLog = (() => { try { return fs.readFileSync(racer.logFile, "utf8"); } catch { return "(no racer log)"; } })();
  out.nosandboxWithRacerTrials.push(withRacer);
}
out.summary = {
  controlOk: out.controlRealSandbox.result?.ok === true,
  noRacerCaughtCount: out.nosandboxNoRacerTrials.filter((r) => r.result?.ok === false).length,
  withRacerFlippedToOkCount: out.nosandboxWithRacerTrials.filter((r) => r.result?.ok === true).length,
  trials,
};
fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out.summary, null, 1));
