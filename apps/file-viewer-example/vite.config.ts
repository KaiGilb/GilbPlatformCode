// Ports (Rule_Code_dev-ports, RuleDevportPinConfig): dev:fake is 5283, the next free number of web block 3 (5280-5299), with no network at all.
// dev:live is 5251: the only other origin besides GilbApp's 5197 that the sign-in's list of first-party origins admits for a local app (the
// source of that is the pictures-example app's README, not measured here). 5251 is also MyNetBase's canonical port in the map, so the two do not run together.
import { readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, type UserConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";
import { licencesPlugin, noteBrowserFiles } from "@kaigilb/gilbplatformcode-licences-build";

// Every library unit this app installs (its package.json names them).
const units = Object.keys((JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string> }).dependencies).filter((n) => n.startsWith("@kaigilb/gilbplatformcode-"));

// The six viewers' code is built into one script each for a sealed frame (file-viewer's README, "The sealed frames").
const frame = (name: string, file: string) => path.resolve("node_modules/@kaigilb", `gilbplatformcode-${name}`, "src", file);

// `test` is read by vitest, which has its own copy of Vite, so the config is typed with this app's Vite and the vitest key added.
export default defineConfig(({ mode }) => {
  const port = mode === "live" ? 5251 : 5283;
  const config: UserConfig & { test: Record<string, unknown> } = {
    plugins: [
      tailwindcss(),
      fileviewFrames({
        entries: {
          word: frame("word-frame", "word.ts"),
          excel: frame("excel-frame", "excel.ts"),
          powerpoint: frame("powerpoint-frame", "powerpoint.ts"),
          markdown: frame("markdown-frame", "markdown.ts"),
          pdf: frame("pdf-frame", "pdf.ts"),
          svg: frame("svg-frame", "svg.ts"),
        },
        workers: {
          markdown: frame("markdown-frame", "markdown.worker.ts"),
          svg: frame("svg-frame", "svg.worker.ts"),
        },
        onBrowserFiles: noteBrowserFiles,
      }),
      // Lists every open-source part that reaches the browser, fails the build on a licence outside the allow-list or on a shipped file no row
      // accounts for, and writes licences.json for the /licences page. The default `firstParty` already leaves the library's own units off the list.
      licencesPlugin(),
    ],
    // Vite 8 compiles with Oxc (Rolldown); vitest 2 bundles its own Vite 5, which compiles with esbuild. The units are installed as source under
    // node_modules, where tsconfig.json's jsx setting does not reach, so both are told to use the automatic runtime. The Vite 8 types no longer name `jsx` on `esbuild`.
    oxc: { jsx: { runtime: "automatic" } },
    ...({ esbuild: { jsx: "automatic" } } as object),
    // The units are installed as source. Vite 8's dependency optimizer (Rolldown) cannot load the `?raw` imports of sealed-frame ("Could not load
    // .../frame/frameTheme.js?raw"), so the library's units are served as source instead of pre-bundled; `vite build` and vitest never pre-bundle.
    optimizeDeps: { exclude: units },
    build: { outDir: "dist" },
    server: { port, strictPort: true, host: "localhost" },
    preview: { port, strictPort: true },
    test: { environment: "jsdom", globals: false, setupFiles: ["./test/setup.ts"] },
  };
  return config;
});
