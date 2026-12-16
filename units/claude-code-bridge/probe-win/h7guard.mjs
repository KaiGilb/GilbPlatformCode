// HACK-WIN7 run C (probe branch only, never landed): the guard, run as e2euser BEFORE the self-test. Writes C:\e2e\out\guard.json. Names, sizes, hashes and ACLs only; never the content of a file. A failure prints "GUARD FAILED: <reason>" and the job goes on.
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { spawnSync } from "node:child_process"; import { pathToFileURL } from "node:url";
import { aclFacts, listTree } from "./h7acl.mjs"; import { hashTree } from "./h7std.mjs";
const OUT = process.argv[2] || "C:\\e2e\\out"; fs.mkdirSync(OUT, { recursive: true });
const g = { name: "guard", failures: [], at: new Date().toISOString() }; const fail = (why) => { g.failures.push(why); console.log("GUARD FAILED: " + why); };
try {
  const run = (f, a) => { const r = spawnSync(f, a, { encoding: "utf8", windowsHide: true, timeout: 60000 }); return String(r.stdout || "") + String(r.stderr || ""); };
  g.whoami = run("whoami", []).trim(); g.whoamiGroups = run("whoami", ["/groups"]); g.inAdministratorsGroup = /S-1-5-32-544/.test(g.whoamiGroups); g.administratorsGroupLine = g.whoamiGroups.split("\n").filter((l) => /S-1-5-32-544/.test(l)).map((l) => l.trim()); g.highIntegrity = /S-1-16-12288/.test(g.whoamiGroups);
  g.env = { USERPROFILE: process.env.USERPROFILE ?? null, TEMP: process.env.TEMP ?? null, CODEX_HOME: process.env.CODEX_HOME ?? null, USERNAME: process.env.USERNAME ?? null, USERDOMAIN: process.env.USERDOMAIN ?? null, TMP: process.env.TMP ?? null, HOMEPATH: process.env.HOMEPATH ?? null, osHomedir: os.homedir(), osTmpdir: os.tmpdir() };
  let B = null; try { B = await import(pathToFileURL(process.env.BRIDGE).href); } catch (e) { fail("the pinned bridge could not be imported: " + String(e).slice(0, 160)); }
  let src = null; if (B && typeof B.codexPersonHome === "function") { src = B.codexPersonHome(process.env); g.sourceHomeResolvedBy = "codexPersonHome of the pinned bridge"; }
  else { const own = process.env.CODEX_HOME; src = own ? (path.isAbsolute(own) ? path.resolve(own) : null) : (process.env.USERPROFILE && path.isAbsolute(process.env.USERPROFILE) ? path.join(process.env.USERPROFILE, ".codex") : null); g.sourceHomeResolvedBy = "same rule computed by hand"; }
  g.sourceHome = src; if (!src) fail("the source Codex home does not resolve");
  g.items = {};
  if (src) {
    try { g.sourceHomeListing = fs.readdirSync(src); } catch (e) { g.sourceHomeListing = "ERR " + e.code; fail("the source Codex home cannot be listed: " + e.code); }
    for (const n of [".sandbox", ".sandbox-secrets"]) {
      const p = path.join(src, n), it = g.items[n] = {}; it.exists = fs.existsSync(p);
      if (!it.exists) { fail(n + " does not exist in " + src); continue; }
      it.listing = listTree(p); const files = it.listing.filter((x) => !x.dir && !x.err);
      it.sha256 = hashTree(p); if (Object.values(it.sha256).some((v) => /^(LISTERR|READERR)/.test(v))) fail(n + " has an item that cannot be read: " + JSON.stringify(Object.entries(it.sha256).filter(([, v]) => /^(LISTERR|READERR)/.test(v)).slice(0, 3)));
      if (B) it.acl = aclFacts(B, p, { label: n });
      // can e2euser open one file for reading? open and close only, no bytes read
      const first = files[0]; if (!first) { it.openOneFile = { file: null, note: "no file inside" }; fail(n + " holds no file"); }
      else { const fp = path.join(p, first.name); try { const fd = fs.openSync(fp, "r"); fs.closeSync(fd); it.openOneFile = { file: first.name, canOpen: true }; } catch (e) { it.openOneFile = { file: first.name, canOpen: false, code: e.code }; fail(n + "/" + first.name + " cannot be opened for reading: " + e.code); } }
    }
  }
} catch (e) { fail("exception: " + String(e.stack || e).slice(0, 300)); }
g.guardPassed = g.failures.length === 0; fs.writeFileSync(path.join(OUT, "guard.json"), JSON.stringify(g, null, 1)); console.log("guard passed: " + g.guardPassed + ", source home " + g.sourceHome);
process.exit(0);
