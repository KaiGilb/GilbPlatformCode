// HACK-WIN2 item 6: on a real macOS runner, the darwin guard must not refuse a normal folder that has ordinary hard links (pnpm store, git packs), and darwin must keep its patterns (no exact nested entries, no windows sandbox).
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { pathToFileURL } from "node:url";
const B = await import(pathToFileURL(process.env.BRIDGE).href);
const out = { platform: process.platform };
const root = fs.mkdtempSync(path.join(os.tmpdir(), "hk2-darwin-")); const proj = path.join(root, "proj"); const quar = path.join(root, "quar");
for (const d of ["node_modules/.pnpm/a", "node_modules/b", ".git/objects/pack", "sub/.claude"]) fs.mkdirSync(path.join(proj, d), { recursive: true });
fs.writeFileSync(path.join(proj, "node_modules/.pnpm/a/x.js"), "x"); fs.linkSync(path.join(proj, "node_modules/.pnpm/a/x.js"), path.join(proj, "node_modules/b/x.js"));
fs.writeFileSync(path.join(proj, ".git/objects/pack/p.pack"), "p"); fs.linkSync(path.join(proj, ".git/objects/pack/p.pack"), path.join(proj, "sub/packcopy"));
fs.writeFileSync(path.join(proj, "sub/.claude/settings.json"), "PRE");
const home = path.join(root, "home"); fs.mkdirSync(home);
const pin = { name: "gilb_codex_code_00000000", folder: proj, home: [home], platform: "darwin", codexHome: [path.join(home, ".codex")] };
const prof = B.codexCodeProfile({ ...pin, nestedTools: [] });
out.profile = { refused: prof.refused ?? null, nested: prof.nested ?? "absent", hasWindowsSandbox: !!prof.threadConfig?.windows, nestedGlobCount: Object.keys(prof.filesystem || {}).filter((k) => /\*/.test(k) && /\.claude|\.codex|\.git|\.mcp/.test(k)).length, argsHaveElevated: (prof.args || []).join(" ").includes("elevated") };
const g = B.createCodexFolderGuard({ platform: "darwin", log: () => {}, quarantineRoot: quar, profileFor: (f, n) => B.codexCodeProfile({ ...pin, nestedTools: n }) });
const b = await g.before(proj, prof);
out.guardBefore = b.ok ? { ok: true, nestedListed: b.guard.scan.nested.length, exactNestedInProfile: b.profile.nested ?? "absent" } : { ok: false, error: b.error };
if (b.ok) { b.guard.started = true; fs.mkdirSync(path.join(proj, "new/.claude"), { recursive: true }); fs.writeFileSync(path.join(proj, "new/.claude/m.txt"), "M"); out.afterNotes = await g.after(b.guard); out.newClaudeStillThere = fs.existsSync(path.join(proj, "new/.claude/m.txt")); }
console.log(JSON.stringify(out, null, 1)); fs.mkdirSync(process.argv[2], { recursive: true }); fs.writeFileSync(path.join(process.argv[2], "darwin.json"), JSON.stringify(out, null, 1));
