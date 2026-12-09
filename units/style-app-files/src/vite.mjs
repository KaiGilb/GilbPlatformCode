// A Vite plugin: exports the sheet's chosen fonts at start and whenever the sheet changes. It does not import vite.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { exportFonts } from "./fonts.mjs";
import { stylePlacePicker } from "./place.mjs";

export { stylePlacePicker };

/**
 * `styleAppFonts({ tokensPath = "public/style.tokens.json" })`
 * - buildStart (serve and build): reads the sheet and runs exportFonts, so `public/fonts/` and `public/fonts.css` always exist.
 * - configureServer: watches the sheet; on a change runs exportFonts again. The page is not reloaded: the person reloads.
 * A sheet that does not parse is a console warning. This never throws and never stops the dev server.
 *
 * It returns an array, [fontsPlugin, ...stylePlacePicker()], which Vite flattens, so the starter app and every connected app get the
 * dev-only place picker with no config change; `styleAppFonts({ placePicker: false })` leaves it out. The fonts plugin's own members
 * (name, configResolved, buildStart, configureServer) are also on the array itself, so a call that used the result as one plugin still works.
 */
export function styleAppFonts(opts = {}) {
  const tokensPath = opts.tokensPath ?? "public/style.tokens.json";
  let root = process.cwd();
  const warn = (message) => console.warn(`[style-app-fonts] ${message}`);

  async function run() {
    let sheet;
    try {
      sheet = JSON.parse(await readFile(path.resolve(root, tokensPath), "utf8"));
    } catch {
      warn(`${tokensPath} could not be read as JSON; the fonts were not exported.`);
      return;
    }
    try {
      const r = await exportFonts(sheet, { appRoot: root });
      for (const w of r.warnings) warn(w);
    } catch (e) {
      warn(`the fonts were not exported: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const fontsPlugin = {
    name: "style-app-fonts",
    configResolved(config) {
      root = config.root ?? root;
    },
    buildStart: run,
    configureServer(server) {
      const file = path.resolve(root, tokensPath);
      server.watcher.add(file);
      const onChange = (changed) => {
        if (path.resolve(changed) === file) void run();
      };
      server.watcher.on("change", onChange);
      server.watcher.on("add", onChange);
    },
  };
  const list = [fontsPlugin, ...(opts.placePicker === false ? [] : stylePlacePicker(typeof opts.placePicker === "object" ? opts.placePicker : {}))];
  return Object.assign(list, fontsPlugin);
}
