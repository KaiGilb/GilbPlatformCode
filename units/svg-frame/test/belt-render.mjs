// The belt's child (src/lib/fileview/svgBounds.belt.test.ts): draws ONE svg file with the real resvg in Node and prints how many MB the wasm memory grew
// (the decoded pictures live there; measured B20: a 40,000 x 40,000 PNG header makes it grow 1,524 MB). One file per process: wasm memory never shrinks.
// It uses resvg's UNCAPPED library (index_bg.wasm as the package ships it), on purpose: the belt tests OUR bounds on their own, so a hole in boundSvg still shows
// here as growth. The viewer ships the same wasm with a memory maximum (scripts/resvg-memory-cap.mjs), which is a second wall behind the bounds, not a replacement.
//   node scripts/meter/fileview-belt-render.mjs <svg file>      prints "growth-mb <n>" or "error <why>"
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(ROOT, "node_modules/@resvg/resvg-wasm");
const { initWasm, Resvg } = await import(pathToFileURL(join(dir, "index.mjs")).href);
await initWasm(readFileSync(join(dir, "index_bg.wasm")));
const used = () => { const m = process.memoryUsage(); return m.external + m.arrayBuffers; };
const before = used();
let note = "";
try {
  new Resvg(readFileSync(process.argv[2]), { fitTo: { mode: "width", value: 100 } }).render();
} catch (e) {
  note = ` (library said: ${String(e).slice(0, 60)})`;
}
console.log(`growth-mb ${Math.round((used() - before) / 1048576)}${note}`);
