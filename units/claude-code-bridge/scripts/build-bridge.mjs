#!/usr/bin/env node
/**
 * Builds bridge/bridge.mjs and bridge/vite-plugin.mjs from src/bridge.ts and src/vitePlugin.ts.
 * Type annotations are removed and nothing else is changed (ts.transpileModule, ES2022, comments kept),
 * with ONE exception, for bridge.mjs: the Time line reader.
 *
 * What is inlined, from where, and why: src/bridge.ts has one line, `import { extractTimeLines } from "@kaigilb/gilbplatformcode-time-line";`
 * (so tsc and the tests see the real unit units/time-line). The built bridge.mjs is ONE file that runs on a person's computer and cannot resolve
 * a package there, so this build replaces that import line with the unit's own code: src/timeValues.ts and src/timeLine.ts of ../time-line,
 * transpiled with the same options, their relative imports and `export` keywords taken off, wrapped in one block that exposes only
 * extractTimeLines. The reader therefore exists once as source (the unit) and the built file always holds its current code. The build FAILS
 * (throws) when the import line is not found exactly once, a unit file is missing, the unit's src/index.ts exports a file this build does not
 * inline, an import or export is left at the start of a line, or the block does not parse. A test (src/build.test.mjs) runs the built block
 * on every case of the unit's fixtures.
 *   node scripts/build-bridge.mjs           writes the two files
 *   import { buildAll } from "./build-bridge.mjs"   returns { "bridge.mjs": text, "vite-plugin.mjs": text } without writing
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const sha256Text = (t) => createHash("sha256").update(t, "utf8").digest("hex");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const COMPILER_OPTIONS = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022, removeComments: false };

/** The one import line of src/bridge.ts that the build replaces by the unit's code. */
export const TIME_LINE_IMPORT = 'import { extractTimeLines } from "@kaigilb/gilbplatformcode-time-line";';
/** The unit's source files that are inlined, in this order (timeValues first: timeLine uses it), and nothing else may be exported by its index. */
const TIME_LINE_FILES = ["timeValues", "timeLine"];
const TIME_LINE_DIR = join(root, "..", "time-line");
export const TIME_LINE_MARKER = "/* inlined from units/time-line (timeValues.ts, timeLine.ts) by build-bridge.mjs; do not edit */";
export const TIME_LINE_OPEN = "const { extractTimeLines } = (() => { " + TIME_LINE_MARKER;
export const TIME_LINE_CLOSE = "return { extractTimeLines };\n})();";

/** The text of one unit source file, as the bridge needs it: transpiled, without its relative imports and without `export `. */
function unitCode(name) {
  const file = join(TIME_LINE_DIR, "src", `${name}.ts`);
  if (!existsSync(file)) throw new Error(`time-line inline: the unit file ${file} is missing`);
  let js = ts.transpileModule(readFileSync(file, "utf8"), { fileName: `units/time-line/src/${name}.ts`, compilerOptions: COMPILER_OPTIONS }).outputText;
  js = js.replace(/^import\s[^;]*?from\s+"\.\/[^"]*";[ \t]*\n/gm, ""); // import ... from "./x";
  js = js.replace(/^export\s*\{[^}]*\}\s*;?[ \t]*\n/gm, ""); // export { a, b };
  js = js.replace(/^export (?=(?:async |const |let |var |function|class |enum ))/gm, "");
  const left = /^(import|export) /m.exec(js);
  if (left) throw new Error(`time-line inline: ${name}.ts still has "${left[1]} " at the start of a line after stripping; the build cannot inline it`);
  return js;
}

/** The block that replaces the import line. Throws when the unit is not what the build expects. */
function timeLineBlock() {
  const indexFile = join(TIME_LINE_DIR, "src", "index.ts");
  if (!existsSync(indexFile)) throw new Error(`time-line inline: ${indexFile} is missing`);
  const named = new Set([...readFileSync(indexFile, "utf8").matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]));
  const want = new Set(TIME_LINE_FILES.map((f) => `./${f}`));
  const extra = [...named].filter((n) => !want.has(n));
  const missing = [...want].filter((n) => !named.has(n));
  if (extra.length > 0 || missing.length > 0) {
    throw new Error(`time-line inline: units/time-line/src/index.ts exports from [${[...named].join(", ")}] but this build inlines [${[...want].join(", ")}]; change TIME_LINE_FILES in scripts/build-bridge.mjs (extra: ${extra.join(", ") || "none"}; missing: ${missing.join(", ") || "none"})`);
  }
  const block = `${TIME_LINE_OPEN}\n${TIME_LINE_FILES.map(unitCode).join("\n")}\n${TIME_LINE_CLOSE}`;
  // Two unit files must not declare the same name: a duplicate would stop the built file at start-up. Say it here, not on a person's computer.
  try {
    new Function(block.slice(block.indexOf("=> {") + 4, block.lastIndexOf(TIME_LINE_CLOSE)) + "\nreturn { extractTimeLines };");
  } catch (e) {
    throw new Error(`time-line inline: the inlined block does not parse: ${e instanceof Error ? e.message : e}`);
  }
  return block;
}

/**
 * src/settingGrants.ts is inlined the same way (the built bridge is one file). bridge.ts imports its names with ONE line,
 * `import { a, b } from "./settingGrants.js";`; the build replaces it with `const { a, b } = (() => { <file>; return { a, b }; })();`.
 * The file's own imports (fs, path, crypto) are dropped because bridge.ts already has them in scope; any other import fails the build.
 */
export const SETTING_GRANTS_MARKER = "/* inlined from src/settingGrants.ts by build-bridge.mjs; do not edit */";
const SETTING_GRANTS_IMPORT = /^import \{([^}]*)\} from "\.\/settingGrants\.js";[ \t]*\n/m;
// zlib joined the list for signCommit.ts (it unpacks the vendored tarball in memory with gunzipSync); bridge.ts imports it, so it is in scope in the built file.
const SETTING_GRANTS_KEEP = new Set(["node:fs", "node:path", "node:crypto", "node:zlib", "node:http", "node:child_process", "node:dns", "node:https", "node:net", "node:os", "node:string_decoder"]); // http and child_process: renderPdf.ts (0.5.2); bridge.ts has both in scope. dns, https, net (and zlib, crypto): researchWeb.ts, whose named imports are rewritten to destructuring of hoisted default imports (see settingGrantsBlock); its type-only imports are dropped by the transpile. os and string_decoder: grokEngine.ts; bridge.ts has both in scope.

/**
 * src/approvedActions.ts is inlined the same way, right after settingGrants (it uses plainFileCheck, which is then already in the built file's scope, so its
 * `import ... from "./settingGrants.js"` line is dropped; bridge.ts must import that name too, and the build fails if it does not).
 */
export const APPROVED_ACTIONS_MARKER = "/* inlined from src/approvedActions.ts by build-bridge.mjs; do not edit */";
const APPROVED_ACTIONS_IMPORT = /^import \{([^}]*)\} from "\.\/approvedActions\.js";[ \t]*\n/m;

/**
 * The signing modules (bridge.sign, 0.4.3) are inlined the same way, in this order, each by ONE `import { a, b } from "./<name>.js";` line of bridge.ts. They import
 * nothing from each other or from the bridge at run time (signBook.ts is handed the others' functions; its imports of them are `import type`, which the transpile drops),
 * and their own imports may only be fs, path, crypto and zlib (child_process is injected, so it stays off the list).
 */
export const SIGN_MODULES = ["signCommit", "signConfirm", "signer", "signBook"];
/** Small one-job files inlined the same way as the signing modules (one import line each in bridge.ts, only fs and path of their own). */
export const SMALL_MODULES = ["gitSweep"];

/**
 * The injector (src/bridgeInject.ts) is inlined into BOTH built files, as the same block, so the running bridge and the Vite plugin run the same injector code.
 * Its one import, `normalizeOrigin` from bridge.ts, is in scope in bridge.mjs, and vite-plugin.mjs imports it from bridge.mjs. The block's sha256 is written into
 * bridge.mjs as INJECTOR_SHA256: that is what signCommit.ts compares a pull request's vendored vite-plugin.mjs against (the injector skew rule).
 */
export const INJECTOR_MARKER = "/* inlined from src/bridgeInject.ts by build-bridge.mjs; do not edit */";
export const INJECTOR_NAMES = ["injectBridge", "injectDefaultAllowedOrigins", "normalizeOrigin"];
const INJECTOR_IMPORT = /^import \{([^}]*)\} from "\.\/bridgeInject\.js";[ \t]*\n/m;
const INJECTOR_SHA_LINE = 'export const INJECTOR_SHA256 = "";';
/** The injector block exactly as it appears in both built files. */
export function injectorBlock() {
  return settingGrantsBlock(INJECTOR_NAMES, "bridgeInject", INJECTOR_MARKER, []);
}
/**
 * src/releaseAuthority.ts (0.5.0, the one place that decides who may approve a ship or a signing) is inlined BEFORE the books that use it. The block is always built with
 * ALL its runtime names, so approvedActions.ts and signBook.ts may `import { ... } from "./releaseAuthority.js"`: that line is dropped there, the names being in scope.
 */
export const RELEASE_AUTHORITY_MARKER = "/* inlined from src/releaseAuthority.ts by build-bridge.mjs; do not edit */";
export const RELEASE_AUTHORITY_NAMES = ["isReleaseAuthority", "relayProof", "relayWindowCheck", "relayMac", "relayMacInput", "createNonceCache", "releaseFor", "reasonSentence", "RELAY_TS_WINDOW_MS", "RELAY_TS_FUTURE_MS", "NONCE_TTL_MS"];
const RELEASE_AUTHORITY_IMPORT = /^import \{([^}]*)\} from "\.\/releaseAuthority\.js";[ \t]*\n/m;
export const signMarker = (name) => `/* inlined from src/${name}.ts by build-bridge.mjs; do not edit */`;

function settingGrantsBlock(names, srcName = "settingGrants", marker = SETTING_GRANTS_MARKER, scopeNames = [], scopeFrom = "./settingGrants.js") {
  const file = join(root, "src", `${srcName}.ts`);
  if (!existsSync(file)) throw new Error(`setting grants inline: ${file} is missing`);
  let js = ts.transpileModule(readFileSync(file, "utf8"), { fileName: `src/${srcName}.ts`, compilerOptions: COMPILER_OPTIONS }).outputText;
  const hoisted = new Set();
  js = js.replace(/^import\s*(?:\{([^}]*)\}\s*)?[^;]*?from\s+"([^"]+)";[ \t]*\n/gm, (all, imported, from) => {
    if (from === "./releaseAuthority.js" && srcName !== "releaseAuthority") {
      const missing = (imported ?? "").split(",").map((x) => x.trim()).filter(Boolean).filter((n) => !RELEASE_AUTHORITY_NAMES.includes(n));
      if (missing.length > 0) throw new Error(`inline: ${srcName}.ts uses ${missing.join(", ")} from ./releaseAuthority.js, which is not in scope in the built file`);
      return "";
    }
    if (from === scopeFrom && srcName !== "settingGrants") {
      const missing = (imported ?? "").split(",").map((x) => x.trim()).filter(Boolean).filter((n) => !scopeNames.includes(n));
      if (missing.length > 0) throw new Error(`inline: ${srcName}.ts uses ${missing.join(", ")} from ${scopeFrom}, which is not in scope in the built file`);
      return "";
    }
    if (!SETTING_GRANTS_KEEP.has(from)) throw new Error(`setting grants inline: ${srcName}.ts imports "${from}", which the build cannot inline (only fs, path, crypto, zlib, http, child_process, dns, https, net, os, string_decoder)`);
    if (srcName === "researchWeb" || srcName === "codexWeb" || srcName === "codeBox") {
      // researchWeb.ts and codexWeb.ts use named imports (createHash, request as httpRequest, appendFileSync, ...) that bridge.ts does not have in scope. codeBox.ts does too
      // (spawnSync, createHash, randomBytes, the fs names, createServer, homedir, release, tmpdir). Each becomes a destructuring of a hoisted default import with a private
      // name, so no name leaks into the bridge's scope. A default import (codeBox's `path`) is dropped: bridge.mjs already has `path`. Each file has its own alias prefix.
      const prefix = srcName === "codexWeb" ? "__cw_" : srcName === "codeBox" ? "__cb_" : "__rw_";
      const alias = prefix + from.replace(/^node:/, "").replace(/\W/g, "_");
      hoisted.add(`import ${alias} from "${from}";`);
      const parts = (imported ?? "").split(",").map((x) => x.trim()).filter(Boolean).map((x) => x.replace(/^(\S+)\s+as\s+(\S+)$/, "$1: $2"));
      return parts.length ? `const { ${parts.join(", ")} } = ${alias};\n` : "";
    }
    return "";
  });
  js = js.replace(/^export (?=(?:async |const |let |var |function|class |enum ))/gm, "");
  const left = /^(import|export) /m.exec(js);
  if (left) throw new Error(`setting grants inline: ${srcName}.ts still has "${left[1]} " at the start of a line after stripping`);
  // `realPath as boxRealPath` destructures as `{ realPath: boxRealPath }` and the block returns `{ realPath }`. A plain name is both.
  const outer = [];
  const inner = [];
  for (const raw of names) {
    const name = raw.trim();
    if (!name) continue;
    const alias = /^(\S+)\s+as\s+(\S+)$/.exec(name);
    if (alias) { outer.push(`${alias[1]}: ${alias[2]}`); inner.push(alias[1]); }
    else { outer.push(name); inner.push(name); }
  }
  const outList = outer.join(", ");
  const inList = inner.join(", ");
  const block = `${[...hoisted].map((h) => h + "\n").join("")}const { ${outList} } = (() => { ${marker}\n${js}\nreturn { ${inList} };\n})();`;
  try {
    new Function("fs", "path", "crypto", block.slice(block.indexOf("=> {") + 4, block.lastIndexOf("\nreturn {")) + `\nreturn { ${inList} };`);
    new Function(`const { ${outList} } = {};`);
  } catch (e) {
    throw new Error(`setting grants inline: the inlined block does not parse or a name is missing: ${e instanceof Error ? e.message : e}`);
  }
  return block;
}

/**
 * src/winPush/ (Step.WinInProcessPush) is inlined as ONE block, by the ONE line `import { a, b } from "./winPush/index.js";` of bridge.ts (the line is optional until the bridge calls the module).
 * The files run in the order of WIN_PUSH_FILES (a file after the ones it uses); each file's relative imports and `export` keywords are taken off, and a file of the folder that
 * is not in the list fails the build. The names of the line must be exported by src/winPush/index.ts.
 * A node: import of a winPush file becomes a hoisted default import with a private name (`import __wp_fs from "node:fs"`) and a destructuring inside the block, so the module
 * needs no name that bridge.ts happens to have in scope. Any other import fails the build.
 */
export const WIN_PUSH_MARKER = "/* inlined from src/winPush/ by build-bridge.mjs; do not edit */";
export const WIN_PUSH_FILES = ["fail", "wire", "proxy", "http", "pack", "push"];
const WIN_PUSH_IMPORT = /^import \{([^}]*)\} from "\.\/winPush\/index\.js";[ \t]*\n/m;

/** One transpiled winPush file without imports and exports; the node: imports it had are added to `decls` (a Set, so two files that need `fs` declare it once) and `hoist`. */
function winPushCode(file, name, decls, hoist) {
  let js = ts.transpileModule(readFileSync(file, "utf8"), { fileName: `src/winPush/${name}.ts`, compilerOptions: COMPILER_OPTIONS }).outputText;
  js = js.replace(/^import\s*(?:([\w$]+)\s*|\*\s+as\s+([\w$]+)\s*|\{([^}]*)\}\s*)from\s+"([^"]+)";[ \t]*\n/gm, (all, def, ns, named, from) => {
    if (from.startsWith("./")) return "";
    if (!from.startsWith("node:")) throw new Error(`win push inline: ${name}.ts imports "${from}"; only node: modules and ./ files can be inlined`);
    const alias = "__wp_" + from.slice(5).replace(/\W/g, "_");
    hoist.add(`import ${alias} from "${from}";`);
    const parts = (named ?? "").split(",").map((x) => x.trim()).filter(Boolean).map((x) => x.replace(/^(\S+)\s+as\s+(\S+)$/, "$1: $2"));
    decls.add(def ?? ns ? `const ${def ?? ns} = ${alias};` : `const { ${parts.join(", ")} } = ${alias};`);
    return "";
  });
  js = js.replace(/^export\s*\{[^}]*\}\s*;?[ \t]*\n/gm, "").replace(/^export (?=(?:async |const |let |var |function|class |enum ))/gm, "");
  const left = /^(import|export) /m.exec(js);
  if (left) throw new Error(`win push inline: ${name}.ts still has "${left[1]} " at the start of a line after stripping`);
  return js;
}

/**
 * The block that replaces the import line of src/winPush/index.js in the built bridge. Throws when the folder is not what the build expects.
 * @param {string[]} names - The names bridge.ts imports; each must be exported by the folder's index.ts
 * @param {string} dir - The folder (a test passes its own)
 * @param {string[]} files - The files to inline, in order (a test passes its own)
 */
export function winPushBlock(names, dir = join(root, "src", "winPush"), files = WIN_PUSH_FILES) {
  const present = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts") && f !== "index.ts").map((f) => f.slice(0, -3)).sort();
  if (present.join(",") !== [...files].sort().join(",")) throw new Error(`win push inline: ${dir} holds [${present.join(", ")}] but the build inlines [${files.join(", ")}]; change WIN_PUSH_FILES in scripts/build-bridge.mjs`);
  const index = readFileSync(join(dir, "index.ts"), "utf8");
  const exported = new Set([...index.matchAll(/^export\s*\{([^}]*)\}\s*from\s+"\.\/[^"]+";/gm)].flatMap((m) => m[1].split(",").map((x) => x.trim().replace(/^.*\sas\s+/, "")).filter(Boolean)));
  const bad = names.filter((n) => !exported.has(n));
  if (bad.length > 0) throw new Error(`win push inline: bridge.ts imports ${bad.join(", ")} from ./winPush/index.js, which index.ts does not export`);
  const decls = new Set();
  const hoist = new Set();
  const code = files.map((f) => winPushCode(join(dir, `${f}.ts`), f, decls, hoist)).join("\n");
  const list = names.join(", ");
  const body = `${[...decls].join("\n")}\n${code}\nreturn { ${list} };`;
  try {
    new Function(body);
  } catch (e) {
    throw new Error(`win push inline: the inlined block does not parse or a name is declared twice: ${e instanceof Error ? e.message : e}`);
  }
  return `${[...hoist].map((h) => h + "\n").join("")}${names.length > 0 ? `const { ${list} } = ` : ""}(() => { ${WIN_PUSH_MARKER}\n${body}\n})();`;
}

const TARGETS = [
  { from: "src/bridge.ts", to: "bridge/bridge.mjs" },
  // The plugin imports nothing from the bridge any more: the injector (with normalizeOrigin) is inlined into it.
  { from: "src/vitePlugin.ts", to: "bridge/vite-plugin.mjs" },
];

export function buildAll() {
  const out = {};
  for (const t of TARGETS) {
    const text = readFileSync(join(root, t.from), "utf8");
    let js = ts.transpileModule(text, {
      fileName: t.from,
      compilerOptions: COMPILER_OPTIONS,
    }).outputText;
    if (t.from === "src/bridge.ts") {
      if (js.split(TIME_LINE_IMPORT).length !== 2) throw new Error(`${t.from}: expected the line ${TIME_LINE_IMPORT} exactly once`);
      const block = timeLineBlock();
      js = js.replace(TIME_LINE_IMPORT, () => block);
    }
    if (t.from === "src/bridge.ts") {
      const rm = RELEASE_AUTHORITY_IMPORT.exec(js);
      if (!rm || js.split('from "./releaseAuthority.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./releaseAuthority.js"`);
      js = js.replace(RELEASE_AUTHORITY_IMPORT, () => settingGrantsBlock(RELEASE_AUTHORITY_NAMES, "releaseAuthority", RELEASE_AUTHORITY_MARKER, []) + "\n");
      const m = SETTING_GRANTS_IMPORT.exec(js);
      if (!m || js.split('from "./settingGrants.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./settingGrants.js"`);
      const names = m[1].split(",").map((x) => x.trim()).filter(Boolean);
      const block = settingGrantsBlock(names);
      js = js.replace(SETTING_GRANTS_IMPORT, () => block + "\n");
      const am = APPROVED_ACTIONS_IMPORT.exec(js);
      if (!am || js.split('from "./approvedActions.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./approvedActions.js"`);
      const aNames = am[1].split(",").map((x) => x.trim()).filter(Boolean);
      js = js.replace(APPROVED_ACTIONS_IMPORT, () => settingGrantsBlock(aNames, "approvedActions", APPROVED_ACTIONS_MARKER, names) + "\n");
    }
    if (t.from === "src/bridge.ts") {
      for (const name of [...SIGN_MODULES, ...SMALL_MODULES]) {
        const re = new RegExp(`^import \\{([^}]*)\\} from "\\./${name}\\.js";[ \\t]*\\n`, "m");
        const sm = re.exec(js);
        if (!sm || js.split(`from "./${name}.js"`).length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./${name}.js"`);
        const sNames = sm[1].split(",").map((x) => x.trim()).filter(Boolean);
        js = js.replace(re, () => settingGrantsBlock(sNames, name, signMarker(name), []) + "\n");
      }
    }
    if (t.from === "src/bridge.ts") {
      // renderPdf.ts (0.5.2) is inlined the same way as the signing modules: ONE import line in bridge.ts, no import of the bridge or of another unit file.
      const re = /^import \{([^}]*)\} from "\.\/renderPdf\.js";[ \t]*\n/m;
      const rm = re.exec(js);
      if (!rm || js.split('from "./renderPdf.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./renderPdf.js"`);
      const rNames = rm[1].split(",").map((x) => x.trim()).filter(Boolean);
      js = js.replace(re, () => settingGrantsBlock(rNames, "renderPdf", signMarker("renderPdf"), []) + "\n");
      // appleRun.ts (0.5.12): run_apple_app, inlined the same way (node:fs, node:path and node:child_process only).
      const arRe = /^import \{([^}]*)\} from "\.\/appleRun\.js";[ \t]*\n/m;
      const arm = arRe.exec(js);
      if (!arm || js.split('from "./appleRun.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./appleRun.js"`);
      const arNames = arm[1].split(",").map((x) => x.trim()).filter(Boolean);
      js = js.replace(arRe, () => settingGrantsBlock(arNames, "appleRun", signMarker("appleRun"), []) + "\n");
      // researchWeb.ts (Agents.Internet B1): the research hand-off's pure logic, inlined the same way.
      const rwRe = /^import \{([^}]*)\} from "\.\/researchWeb\.js";[ \t]*\n/m;
      const rwm = rwRe.exec(js);
      if (!rwm || js.split('from "./researchWeb.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./researchWeb.js"`);
      const rwNames = rwm[1].split(",").map((x) => x.trim()).filter(Boolean);
      js = js.replace(rwRe, () => settingGrantsBlock(rwNames, "researchWeb", signMarker("researchWeb"), []) + "\n");
      // codexWeb.ts (Chat.CodexConnect step 4, W1a): the Codex research hop's argv, hook, guard log and reader, copied from the connector, inlined the same way.
      const cwRe = /^import \{([^}]*)\} from "\.\/codexWeb\.js";[ \t]*\n/m;
      const cwm = cwRe.exec(js);
      if (!cwm || js.split('from "./codexWeb.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./codexWeb.js"`);
      const cwNames = cwm[1].split(",").map((x) => x.trim()).filter(Boolean);
      js = js.replace(cwRe, () => settingGrantsBlock(cwNames, "codexWeb", signMarker("codexWeb"), []) + "\n");
      // grokEngine.ts: one Grok chat turn. One import line in bridge.ts. fs, path, crypto, os, child_process and string_decoder are already in scope.
      const geRe = /^import \{([^}]*)\} from "\.\/grokEngine\.js";[ \t]*\n/m;
      const gem = geRe.exec(js);
      if (!gem || js.split('from "./grokEngine.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./grokEngine.js"`);
      const geNames = gem[1].split(",").map((x) => x.trim()).filter(Boolean);
      js = js.replace(geRe, () => settingGrantsBlock(geNames, "grokEngine", signMarker("grokEngine"), []) + "\n");
      // codeBox.ts: the locked box. Named node imports are hoisted under __cb_ so they do not collide with bridge.ts (spawn, in particular).
      const cbRe = /^import \{([^}]*)\} from "\.\/codeBox\.js";[ \t]*\n/m;
      const cbm = cbRe.exec(js);
      if (!cbm || js.split('from "./codeBox.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./codeBox.js"`);
      const cbNames = cbm[1].split(",").map((x) => x.trim()).filter(Boolean);
      js = js.replace(cbRe, () => settingGrantsBlock(cbNames, "codeBox", signMarker("codeBox"), []) + "\n");
      // grokCode.ts: pure helpers, no imports. Stripping exports is enough.
      const gcRe = /^import \{([^}]*)\} from "\.\/grokCode\.js";[ \t]*\n/m;
      const gcm = gcRe.exec(js);
      if (!gcm || js.split('from "./grokCode.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./grokCode.js"`);
      const gcNames = gcm[1].split(",").map((x) => x.trim()).filter(Boolean);
      js = js.replace(gcRe, () => settingGrantsBlock(gcNames, "grokCode", signMarker("grokCode"), []) + "\n");
    }
    if (t.from === "src/bridge.ts") {
      // The winPush line is optional: until the bridge calls the module (PR4) the transpile leaves no import of it, and nothing is inlined.
      const wm = WIN_PUSH_IMPORT.exec(js);
      if (wm) {
        if (js.split('from "./winPush/index.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./winPush/index.js"`);
        js = js.replace(WIN_PUSH_IMPORT, () => winPushBlock(wm[1].split(",").map((x) => x.trim()).filter(Boolean)) + "\n");
      }
    }
    if (t.from === "src/bridge.ts") {
      const im = INJECTOR_IMPORT.exec(js);
      if (!im || js.split('from "./bridgeInject.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./bridgeInject.js"`);
      const iNames = im[1].split(",").map((x) => x.trim()).filter(Boolean);
      // bridge.ts needs only injectBridge, but the block is always built with ALL the names so it is the same text in both built files.
      if (iNames.length === 0 || iNames.some((n) => !INJECTOR_NAMES.includes(n))) throw new Error(`${t.from}: the injector import may name only ${INJECTOR_NAMES.join(", ")}`);
      const block = injectorBlock();
      js = js.replace(INJECTOR_IMPORT, () => block + "\n");
      if (js.split(INJECTOR_SHA_LINE).length !== 2) throw new Error(`${t.from}: expected the line ${INJECTOR_SHA_LINE} exactly once`);
      js = js.replace(INJECTOR_SHA_LINE, () => `export const INJECTOR_SHA256 = ${JSON.stringify(sha256Text(block))};`);
    }
    if (t.from === "src/vitePlugin.ts") {
      const im = INJECTOR_IMPORT.exec(js);
      if (!im || js.split('from "./bridgeInject.js"').length !== 2) throw new Error(`${t.from}: expected one import { ... } from "./bridgeInject.js"`);
      const iNames = im[1].split(",").map((x) => x.trim()).filter(Boolean);
      if (iNames.join(",") !== INJECTOR_NAMES.join(",")) throw new Error(`${t.from}: the injector import must name exactly ${INJECTOR_NAMES.join(", ")}`);
            js = js.replace(INJECTOR_IMPORT, () => `${injectorBlock()}\n`);
    }
    if (t.from === "src/bridge.ts") {
      // The inlined signCommit block uses `zlib`. bridge.ts itself never does, and the transpile drops an unused import, so the build adds the import line.
      if (/^import zlib from "node:zlib";/m.test(js)) throw new Error(`${t.from}: it already imports zlib; the build adds that line itself`);
      if (js.split('import crypto from "node:crypto";\n').length !== 2) throw new Error(`${t.from}: expected the line import crypto from "node:crypto"; exactly once`);
      js = js.replace('import crypto from "node:crypto";\n', () => 'import crypto from "node:crypto";\nimport zlib from "node:zlib";\n');
    }
    if (t.swap) {
      if (js.split(t.swap[0]).length !== 2) throw new Error(`${t.from}: expected ${t.swap[0]} exactly once`);
      js = js.replace(t.swap[0], t.swap[1]);
    }
    out[t.to] = js;
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const [to, js] of Object.entries(buildAll())) {
    mkdirSync(dirname(join(root, to)), { recursive: true });
    writeFileSync(join(root, to), js);
    console.log(`built ${to}`);
  }
}
