#!/usr/bin/env node
// `npm run build` and `npm test` run through this script: it loads vite.config.mjs with Node's own import and hands the result to
// Vite's build() and Vitest's startVitest() with their own config-file loading switched off (configFile: false, config: false).
// WHY: Vite and Vitest load a config file by bundling it with esbuild, and esbuild reads EVERY parent folder of the file. In Codex's Windows
// sandbox the sandbox user may not list the top of the user folder ("Cannot read directory ... Access is denied"), esbuild stops there,
// and the build fails before it starts. Node's import reads only the file. Everything else (flags, exit codes, output) is Vite's and Vitest's own.
// Usage: node scripts/with-config.mjs build [--mode <m>] [--base <b>] [--outDir <d>] [--minify <m>] [--sourcemap] [--emptyOutDir|--no-emptyOutDir] [--logLevel <l>]
//        node scripts/with-config.mjs test [<vitest run flags and file names>]      (`npm test -- src/x.test.ts` passes the names on)
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIGS = ["vite.config.mjs", "vite.config.js", "vite.config.mts", "vite.config.ts"]; // only the first can load in Node 20 with no type stripping; the app has exactly one
const file = CONFIGS.map((n) => join(root, n)).find((p) => existsSync(p));
if (!file) {
  console.error(`with-config ERROR: no vite.config.mjs in ${root}`);
  process.exit(2);
}

/** The config as Node loads it. A function or promise (what Vite accepts) is resolved with the same env Vite would give it. */
async function loadConfig(command, mode) {
  const mod = await import(pathToFileURL(file).href);
  const c = mod.default ?? {};
  return typeof c === "function" ? await c({ command, mode, isSsrBuild: false, isPreview: false }) : await c;
}

const [command, ...rest] = process.argv.slice(2);

if (command === "build") {
  const { values } = parseArgs({
    args: rest,
    options: {
      mode: { type: "string", short: "m" },
      base: { type: "string" },
      outDir: { type: "string" },
      minify: { type: "string" },
      sourcemap: { type: "boolean" },
      emptyOutDir: { type: "boolean" },
      "no-emptyOutDir": { type: "boolean" },
      logLevel: { type: "string", short: "l" },
    },
  });
  try {
    const mode = values.mode ?? "production";
    const config = await loadConfig("build", mode);
    const build = { ...(config.build ?? {}) };
    if (values.outDir !== undefined) build.outDir = values.outDir;
    if (values.minify !== undefined) build.minify = values.minify === "false" ? false : values.minify;
    if (values.sourcemap) build.sourcemap = true;
    if (values.emptyOutDir) build.emptyOutDir = true;
    if (values["no-emptyOutDir"]) build.emptyOutDir = false;
    const inline = { ...config, root, configFile: false, mode, build };
    if (values.base !== undefined) inline.base = values.base;
    if (values.logLevel !== undefined) inline.logLevel = values.logLevel;
    const { build: viteBuild } = await import("vite");
    await viteBuild(inline);
  } catch (e) {
    console.error(`error during build:\n${e?.stack ?? e}`);
    process.exit(1);
  }
} else if (command === "test") {
  // Vitest's own parser reads the flags and file names, so they mean what they mean in `vitest run`.
  const { parseCLI, startVitest } = await import("vitest/node");
  try {
    const { filter, options } = parseCLI(["vitest", "run", ...rest]);
    if (options.exclude) {
      options.cliExclude = [].concat(options.exclude);
      delete options.exclude;
    }
    options.config = false;
    const config = await loadConfig("serve", options.mode ?? "test");
    const ctx = await startVitest("test", filter.map((f) => String(f).replace(/\\/g, "/")), options, { ...config, root });
    if (!ctx?.shouldKeepServer()) await ctx?.exit();
  } catch (e) {
    console.error(`\n Startup Error \n`);
    console.error(e);
    console.error("\n\n");
    if (process.exitCode == null) process.exitCode = 1;
    process.exit();
  }
} else {
  console.error("with-config: usage: node scripts/with-config.mjs build|test [flags]");
  process.exit(2);
}
