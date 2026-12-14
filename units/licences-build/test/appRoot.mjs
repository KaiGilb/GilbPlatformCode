// A made-up app folder for the tests, laid out as the plugin expects its host:
//   <root>/node_modules/       links to this unit's installed @resvg/resvg-wasm, pdfjs-dist and @silurus/ooxml,
//                              and a made-up package named react (MIT) that the app's entry imports
//   <root>/src/fileview-frames/notices/resvg-MPL-2.0.txt   the MPL-2.0 text (test/fixtures/notices)
//   <root>/vendor/fonts/liberation-2.1.5/                  the Liberation Sans licence (test/fixtures/fonts)
//   <root>/package.json, index.html, src/main.js           a one-page app that Vite can build
//   <root>/public/favicon.ico                              a file of the app's own public folder (a shipped file that needs no row)
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const unitDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scratch = path.join(unitDir, "node_modules/.tmp");

/** Adds a made-up package under the app's node_modules. */
export function addPackage(root, dir, json, files = {}) {
  mkdirSync(path.join(root, "node_modules", dir), { recursive: true });
  writeFileSync(path.join(root, "node_modules", dir, "package.json"), JSON.stringify(json));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(root, "node_modules", dir, name), text);
}

export function makeAppRoot() {
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(path.join(scratch, "app-"));
  cpSync(path.join(unitDir, "test/fixtures/notices"), path.join(root, "src/fileview-frames/notices"), { recursive: true });
  cpSync(path.join(unitDir, "test/fixtures/fonts"), path.join(root, "vendor/fonts/liberation-2.1.5"), { recursive: true });
  mkdirSync(path.join(root, "node_modules/@resvg"), { recursive: true });
  mkdirSync(path.join(root, "node_modules/@silurus"), { recursive: true });
  symlinkSync(path.join(unitDir, "node_modules/@resvg/resvg-wasm"), path.join(root, "node_modules/@resvg/resvg-wasm"));
  symlinkSync(path.join(unitDir, "node_modules/@silurus/ooxml"), path.join(root, "node_modules/@silurus/ooxml"));
  symlinkSync(path.join(unitDir, "node_modules/pdfjs-dist"), path.join(root, "node_modules/pdfjs-dist"));
  addPackage(root, "react", { name: "react", version: "19.0.0", license: "MIT", repository: "github:example/react" }, { LICENSE: "MIT License\n\nCopyright (c) Example\n", "index.js": "export const createElement = () => null;\n" });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "made-up-app", version: "1.0.0", private: true, type: "module", dependencies: { react: "19.0.0" } }));
  writeFileSync(path.join(root, "index.html"), '<!doctype html><html><body><script type="module" src="/src/main.js"></script></body></html>\n');
  mkdirSync(path.join(root, "public"), { recursive: true });
  writeFileSync(path.join(root, "public/favicon.ico"), "made-up icon");
  setEntry(root, ["react"]);
  return { root, remove: () => rmSync(root, { recursive: true, force: true }) };
}

/** Writes the app's one script: it imports these packages. */
export function setEntry(root, packages) {
  mkdirSync(path.join(root, "src"), { recursive: true });
  writeFileSync(path.join(root, "src/main.js"), packages.map((p, i) => `import * as m${i} from ${JSON.stringify(p)};\nconsole.log(m${i});\n`).join(""));
}

/**
 * A real Vite production build of the app, in its own Node process with the plugin from this unit (the plugin does nothing under vitest, so VITEST is taken away).
 * `firstParty` is a RegExp source passed as the plugin's option, or none. Returns what spawnSync returns.
 */
export function buildApp(root, firstParty) {
  const env = { ...process.env };
  delete env.VITEST;
  delete env.VITEST_WORKER_ID;
  delete env.VITEST_POOL_ID;
  return spawnSync(process.execPath, [path.join(unitDir, "test/buildApp.mjs"), root, ...(firstParty ? [firstParty] : [])], { encoding: "utf8", env });
}
