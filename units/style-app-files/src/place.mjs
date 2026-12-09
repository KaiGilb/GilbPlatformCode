// The place picker, dev only (Vite `serve`): a JSX source transform that stamps `data-gs-src="file:line"` on every host element
// of the app's own .tsx/.jsx files, and a small injected browser script (place-client.js) that copies a `gs-place v1` line.
// It does not import vite and it adds no dependency: the TypeScript compiler is loaded lazily from the APP's own node_modules,
// and the source map is built here (a line-exact map: lines never move, only columns on the lines that got an attribute).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const CLIENT = readFileSync(new URL("./place-client.js", import.meta.url), "utf8");
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function vlq(n) {
  let v = n < 0 ? (-n << 1) | 1 : n << 1;
  let out = "";
  do {
    let d = v & 31;
    v >>>= 5;
    if (v > 0) d |= 32;
    out += B64[d];
  } while (v > 0);
  return out;
}

/** A v3 source map for text that only had `inserts` ([offset, text], ascending) added. Each line starts at its own start; each insertion is a segment. */
export function insertionMap(code, inserts, id) {
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === "\n") starts.push(i + 1);
  const lines = starts.map(() => []);
  let line = 0;
  for (const [offset, text] of inserts) {
    while (line + 1 < starts.length && starts[line + 1] <= offset) line++;
    const oc = offset - (starts[line] ?? 0);
    const lineShift = lines[line].reduce((n, s) => n + s.len, 0);
    lines[line].push({ gen: oc + lineShift + text.length, orig: oc, len: text.length });
  }
  let prevOrigLine = 0;
  let prevOrigCol = 0;
  const mappings = lines
    .map((segs, l) => {
      let prevGen = 0;
      const parts = [];
      const all = [{ gen: 0, orig: 0 }, ...segs];
      for (const s of all) {
        parts.push(vlq(s.gen - prevGen) + vlq(0) + vlq(l - prevOrigLine) + vlq(s.orig - prevOrigCol));
        prevGen = s.gen;
        prevOrigLine = l;
        prevOrigCol = s.orig;
      }
      return parts.join(",");
    })
    .join(";");
  return { version: 3, file: id, sources: [id], sourcesContent: [code], names: [], mappings };
}

/**
 * Stamps data-gs-src on every lowercase (host) JSX element of `code`. `ts` is the TypeScript module.
 * Returns { code, map } or null when nothing changed. Never throws: a file that cannot be parsed is left alone.
 */
export function stampHostElements(ts, code, file, relPath) {
  if (!code.includes("<")) return null;
  let sf;
  try {
    sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TSX);
  } catch {
    return null;
  }
  // Lines are counted by "\n" only (an editor does), not by U+2028 or U+2029, which TypeScript also counts.
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === "\n") starts.push(i + 1);
  const lineAt = (pos) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const inserts = [];
  const visit = (n) => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = n.tagName;
      if (ts.isIdentifier(tag) && /^[a-z]/.test(tag.text)) {
        const has = n.attributes.properties.some((p) => ts.isJsxAttribute(p) && p.name.getText(sf) === "data-gs-src");
        if (!has) {
          const line = lineAt(n.getStart(sf));
          inserts.push([tag.end, ` data-gs-src="${relPath.replace(/"/g, "")}:${line}"`]);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (!inserts.length) return null;
  inserts.sort((a, b) => a[0] - b[0]);
  let out = "";
  let at = 0;
  for (const [offset, text] of inserts) {
    out += code.slice(at, offset) + text;
    at = offset;
  }
  out += code.slice(at);
  return { code: out, map: insertionMap(code, inserts, file) };
}

/** The client script as injected: the body of a function, called with the options. */
export function clientScript(opts = {}) {
  return `(function(__gsOpts,__gsExport){\n${CLIENT}\n})(${JSON.stringify({ button: opts.button !== false })});`;
}
export const clientSource = CLIENT;

/**
 * `stylePlacePicker({ button = true })`: returns two plugins, both `apply: "serve"`, so `vite build` holds nothing of it.
 * - style-place-src (enforce "pre"): the JSX transform. If typescript cannot be loaded from the app, it skips quietly and warns once.
 * - style-place-client: injects the picker's script into index.html (dev only).
 */
export function stylePlacePicker(options = {}) {
  let root = process.cwd();
  let ts;
  let triedTs = false;
  // Never in a test run: vitest runs Vite in serve mode, and a snapshot or innerHTML test must see the app as it is.
  let testMode = false;
  const inTest = () => testMode || Boolean(process.env.VITEST);
  const warn = (m) => console.warn(`[style-place-picker] ${m}`);
  function loadTs() {
    if (triedTs) return ts;
    triedTs = true;
    try {
      const appRequire = createRequire(path.join(root, "package.json"));
      ts = appRequire("typescript");
      if (!ts || typeof ts.createSourceFile !== "function") throw new Error("not the TypeScript compiler");
    } catch {
      ts = undefined;
      warn("typescript was not found in this app, so the picker will not know source lines (it still copies the rest of the place).");
    }
    return ts;
  }
  const src = {
    name: "style-place-src",
    apply: "serve",
    enforce: "pre",
    configResolved(config) {
      root = config.root ?? root;
      testMode = config.mode === "test";
    },
    transform(code, id) {
      if (inTest()) return null;
      const file = id.split("?")[0] ?? id;
      if (!/\.(tsx|jsx)$/.test(file) || file.includes("\0")) return null;
      const rel = path.relative(root, file);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.split(path.sep).includes("node_modules")) return null;
      const t = loadTs();
      if (!t) return null;
      try {
        return stampHostElements(t, code, file, rel.split(path.sep).join("/"));
      } catch {
        return null;
      }
    },
  };
  const client = {
    name: "style-place-client",
    apply: "serve",
    configResolved(config) {
      testMode = config.mode === "test";
    },
    transformIndexHtml() {
      if (inTest()) return [];
      return [{ tag: "script", children: clientScript(options), injectTo: "body" }];
    },
  };
  return [src, client];
}
