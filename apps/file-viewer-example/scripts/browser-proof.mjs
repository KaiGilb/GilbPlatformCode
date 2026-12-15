// Headless Chrome proof of dev:fake. Usage: node scripts/browser-proof.mjs <out-dir> [url-base]
// Starts its own Chrome (throwaway profile inside <out-dir>, removed at the end), opens each sample file, checks it,
// takes a screenshot of each, stops that Chrome. Needs `npm run dev:fake` running (default http://localhost:5283).
// Talks to localhost only: Chrome is told to refuse every other host name, so a request that leaves the page fails and is logged.
// Chrome and the protocol client are the browser-proof unit (this repo has no Playwright).
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { startBrowser } from "@kaigilb/gilbplatformcode-browser-proof";

const out = process.argv[2] ? resolve(process.argv[2]) : "";
const base = process.argv[3] ?? "http://localhost:5283";
if (!out) throw new Error("usage: browser-proof.mjs <out-dir> [url-base]");
mkdirSync(out, { recursive: true });

const ready = "document.querySelectorAll('[data-testid=file-row]').length > 0";
const { page, close } = await startBrowser({
  profileDir: join(out, ".chrome-profile"),
  width: 1200,
  height: 900,
  domains: ["Runtime", "Page", "Log"],
  args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost"],
});

// How each sample must look. "text": the file-view section holds the words. "image": an <img> that has drawn.
// "frame": a sealed iframe (sandbox allow-scripts, nothing else) that is not an error line, with a screenshot to look at.
const samples = [
  { name: "hello.txt", kind: "text", words: "hello" },
  { name: "notes.md", kind: "frame" },
  { name: "shapes.svg", kind: "frame" },
  { name: "photo.png", kind: "image" },
  { name: "report.pdf", kind: "frame" },
  { name: "letter.docx", kind: "frame" },
  { name: "budget.xlsx", kind: "frame" },
  { name: "slides.pptx", kind: "frame" },
];
const REFUSALS = /can't show|can't read|too large|couldn't|could not|isn't there|not allowed/i;
const results = [];

try {
  for (const s of samples) {
    const row = { name: s.name, ok: false, why: "" };
    try {
      await page.goto(`${base}/`, { ready });
      await page.eval(`[...document.querySelectorAll('[data-testid=file-row]')].find((r) => r.dataset.file === ${JSON.stringify(s.name)}).click()`);
      await page.waitFor(`!!document.querySelector('[data-testid=file-view]')`, 15000);
      if (s.kind === "text") {
        await page.waitFor(`document.querySelector('[data-testid=file-view]').innerText.toLowerCase().includes(${JSON.stringify(s.words)})`, 15000);
      } else if (s.kind === "image") {
        await page.waitFor(`(() => { const i = document.querySelector('[data-testid=file-view] img'); return !!i && i.complete && i.naturalWidth > 0; })()`, 15000);
      } else {
        await page.waitFor(`!!document.querySelector('[data-testid=file-view] iframe')`, 15000);
        await page.sleep(3500); // the frame draws on its own; its inside is sealed away from this page
        const sandbox = await page.eval(`document.querySelector('[data-testid=file-view] iframe').getAttribute('sandbox')`);
        if (sandbox !== "allow-scripts") throw new Error(`sandbox is ${JSON.stringify(sandbox)}, not "allow-scripts"`);
        const box = await page.eval(`JSON.stringify(document.querySelector('[data-testid=file-view] iframe').getBoundingClientRect())`);
        const r = JSON.parse(box);
        if (r.width < 100 || r.height < 100) throw new Error(`the frame is ${r.width}x${r.height}`);
      }
      const text = await page.eval(`document.querySelector('[data-testid=file-view]').innerText`);
      if (REFUSALS.test(text)) throw new Error(`the view says: ${text.slice(0, 120)}`);
      await page.screenshot(join(out, `${s.name}.png`));
      row.ok = true;
    } catch (e) {
      row.why = String(e.message ?? e);
      await page.screenshot(join(out, `${s.name}.FAIL.png`)).catch(() => undefined);
    }
    results.push(row);
    console.log(`${row.ok ? "PASS" : "FAIL"}  ${s.name}${row.why ? "  " + row.why : ""}`);
  }
  // Nothing may have left the page: every resource the top page loaded is from the base address.
  const outside = JSON.parse(await page.eval(`JSON.stringify(performance.getEntriesByType('resource').map((e) => e.name).filter((n) => !n.startsWith(${JSON.stringify(base)}) && !n.startsWith('blob:') && !n.startsWith('data:')))`));
  const errors = page.consoleErrors().filter((e) => !/favicon\.ico/.test(e));
  writeFileSync(join(out, "errors.txt"), errors.join("\n") + "\n");
  const netOk = outside.length === 0;
  console.log(`${netOk ? "PASS" : "FAIL"}  no resource outside ${base}${netOk ? "" : ": " + outside.join(", ")}`);
  console.log(`${errors.length === 0 ? "PASS" : "FAIL"}  no console errors (favicon.ico 404 left out)${errors.length ? ": " + errors.join(" | ") : ""}`);
  const failed = results.filter((r) => !r.ok).length + (netOk ? 0 : 1) + (errors.length ? 1 : 0);
  console.log(`${failed === 0 ? "ALL PASS" : failed + " FAILED"}`);
  if (failed) process.exitCode = 1;
} finally {
  await close();
}
