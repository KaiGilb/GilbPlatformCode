// A made-up app folder for the tests, laid out as the plugin's defaults expect it:
//   <root>/src/fileview-frames/    the viewer entries, their workers and notices/ (from test/fixtures/frames)
//   <root>/vendor/fonts/liberation-2.1.5/   the four faces and their licence (from test/fixtures/fonts)
//   <root>/node_modules/           links to this unit's installed @resvg/resvg-wasm, pdfjs-dist and @silurus/ooxml
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const unitDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scratch = path.join(unitDir, "node_modules/.tmp");

export function makeAppRoot() {
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(path.join(scratch, "app-"));
  cpSync(path.join(unitDir, "test/fixtures/frames"), path.join(root, "src/fileview-frames"), { recursive: true });
  cpSync(path.join(unitDir, "test/fixtures/fonts"), path.join(root, "vendor/fonts/liberation-2.1.5"), { recursive: true });
  mkdirSync(path.join(root, "node_modules/@resvg"), { recursive: true });
  mkdirSync(path.join(root, "node_modules/@silurus"), { recursive: true });
  symlinkSync(path.join(unitDir, "node_modules/@resvg/resvg-wasm"), path.join(root, "node_modules/@resvg/resvg-wasm"));
  symlinkSync(path.join(unitDir, "node_modules/@silurus/ooxml"), path.join(root, "node_modules/@silurus/ooxml"));
  symlinkSync(path.join(unitDir, "node_modules/pdfjs-dist"), path.join(root, "node_modules/pdfjs-dist"));
  return { root, remove: () => rmSync(root, { recursive: true, force: true }) };
}
