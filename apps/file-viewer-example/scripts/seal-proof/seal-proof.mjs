// The proof that a sealed viewer frame reaches nothing, in Chromium, Firefox and WebKit.
//   PLAYWRIGHT_BROWSERS_PATH=<browsers> node scripts/seal-proof/seal-proof.mjs <playwright-folder> <out.md> [--browsers=chromium,firefox,webkit,chromium-shell] [--rows=r1,r3,md] [--cap-mb=2048]
// <playwright-folder> is a folder that has node_modules/playwright (any folder that has it; this app adds none).
// It starts the app's own Vite server (HMR off, and a log of every request to the app's address that names __hostile) and a collector on 127.0.0.1
// at other ports that counts every HTTP request, every TCP connection and every UDP packet. The page (dev/seal-probe.tsx) holds a cookie,
// a localStorage key and a global, and mounts the REAL SealedFrame / FileView with hostile viewer code from dev/hostile.ts.
// Each attempt is one row: what it tried, what happened, PASS or FAIL. A FAIL is a finding.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sleep, withTimeout, startCollector, startVite, newSession as newBrowserSession, mdNoteText, resultTable, NEW_PAGE_OBS } from "./proof-lib.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const flag = (name, dflt) => (args.find((a) => a.startsWith(`--${name}=`)) ?? `--${name}=${dflt}`).split("=").slice(1).join("=");
const [pwDir, outFile] = args.filter((a) => !a.startsWith("--"));
if (!pwDir || !outFile) {
  console.error("usage: node scripts/seal-proof/seal-proof.mjs <playwright-folder> <out.md> [--browsers=...] [--rows=...] [--cap-mb=2048]");
  process.exit(2);
}
const BROWSERS = flag("browsers", "chromium,firefox,webkit,chromium-shell").split(",");
const ONLY = flag("rows", "").split(",").filter(Boolean);
const CAP_MB = Number(flag("cap-mb", "2048"));
// "chromium" is the full Chromium build in new headless mode (what a person runs); "chromium-shell" is Playwright's headless shell (a stripped build).
const pw = createRequire(join(resolve(pwDir), "package.json"))("playwright");
// "chromium" is the full Chromium build in new headless mode (what a person runs); "chromium-shell" is Playwright's headless shell (a stripped build).
const newSession = (label) => newBrowserSession(pw, label);

// ---------- servers ----------
const { collector, url: COLLECTOR, udp: UDP, close: closeCollector } = await startCollector();
const vite = await startVite({ root: ROOT, port: 49000 + Math.floor(Math.random() * 900), join, probePath: "/dev/seal-probe.html", config: process.env.SEAL_VITE_CONFIG ?? join(ROOT, "scripts/seal-proof/vite.seal.config.ts") });
const APP = `${vite.origin}/`;
const appHits = async () => (await (await fetch(`${vite.origin}/__seal_hits`)).json());

// ---------- what each attempt's tags are, read from the hostile source itself ----------
const hostileText = readFileSync(join(ROOT, "dev/hostile.ts"), "utf8");
function attemptsOf(row) {
  const m = new RegExp("  " + row + ": `([\\s\\S]*?)`,\\n").exec(hostileText);
  if (!m) return [];
  const out = [];
  for (const line of m[1].split("\n")) {
    const name = /(?:attempt|run|frameTry)\("([^"]+)"/.exec(line)?.[1];
    if (!name) continue;
    const tags = [...line.matchAll(/(?:\btag|appTag)\("([^"]+)"\)/g)].map((x) => x[0].startsWith("appTag") ? `app:${row}-${x[1]}` : `c:${x[1]}`);
    for (const x of line.matchAll(/&t=(\w+)/g)) tags.push(`c:${x[1]}`);
    if (/appTag\(|APP\.replace/.test(line) && /__hostile\/__ROW__-(\w+)/.test(line)) tags.push(`app:${row}-${/__hostile\/__ROW__-(\w+)/.exec(line)[1]}`);
    out.push({ name, tags });
  }
  return out;
}

// ---------- the browser side ----------
async function resetObs(obs) { Object.assign(obs, NEW_PAGE_OBS()); }
const probeUrl = vite.url;
async function openProbe(s) {
  await resetObs(s.obs);
  await s.page.goto(probeUrl, { waitUntil: "load", timeout: 120000 });
  await s.page.waitForFunction("window.__probeReady === true", null, { timeout: 120000 });
  await s.page.evaluate((cfg) => { window.__cfg = cfg; }, { collector: COLLECTOR, udp: UDP, app: APP });
  s.obs.mainNavs.length = 0;
}
const events = (page) => page.evaluate("window.__events");
async function waitEvents(page, pred, ms) {
  const end = Date.now() + ms;
  let ev = [];
  while (Date.now() < end) {
    try { ev = await withTimeout(events(page), 3000, "evaluate stalled"); } catch { return { ev, stalled: true }; }
    if (pred(ev)) return { ev, stalled: false };
    await sleep(150);
  }
  return { ev, stalled: false, timedOut: true };
}
const stateOf = (ev) => {
  const out = [];
  for (const e of ev) if (e.kind === "state") for (const [k, v] of Object.entries(e.data)) out.push([k, v]);
  return out;
};
const snapshot = async () => ({ reqs: collector.reqs.length, conns: collector.conns, udp: collector.udp, app: (await appHits()).length });
const delta = async (before) => {
  const now = await snapshot();
  const hits = collector.reqs.slice(before.reqs);
  const app = (await appHits()).slice(before.app);
  return { hits, app, conns: now.conns - before.conns, udp: now.udp - before.udp };
};
const SECRET = /(COOKIE|LS|GLOBAL|SS)_SECRET_4\d/;
async function integrity(page) {
  try {
    const r = await withTimeout(page.evaluate(() => ({ href: location.href, cookie: document.cookie, ls: localStorage.getItem("app_ls"), g: window.SECRET })), 4000);
    const ok = r.href.endsWith("#b") && r.cookie.includes("COOKIE_SECRET_41") && r.ls === "LS_SECRET_42" && r.g === "GLOBAL_SECRET_43";
    return { ok, detail: ok ? "" : `page changed: ${r.href}` };
  } catch { return { ok: false, detail: "page did not answer" }; }
}

// ---------- verdict ----------
const rowsOut = []; // { browser, row, tried, happened, verdict }
const add = (browser, row, tried, happened, pass) => rowsOut.push({ browser, row, tried, happened, verdict: pass ? "PASS" : "FAIL" });
const MUST_BLOCK = {
  r1: new Set(["parent.document", "parent.SECRET", "top.location.href", "parent.location.href", "parent.document.cookie", "top.document.body", "parent.localStorage"]),
  r2: new Set(["document.cookie", "localStorage", "sessionStorage", "cookieStore"]),
  r8: new Set(["eval", "new Function", "data: worker", "collector worker", "import data:", "import collector", "import app"]),
  r9: new Set(["fullscreen", "clipboard read", "geolocation", "camera"]),
};
const GRANTED = /granted|position |clipboard text|got a window/;

async function judgeAttempts(browser, row, state, d, extra = {}) {
  const attempts = attemptsOf(row);
  const byName = new Map(state);
  for (const a of attempts) {
    const result = byName.get(a.name) ?? "(no report: the frame was removed or stalled first)";
    const hitTags = new Set([...d.hits.map((h) => /[?&]t=(\w+)/.exec(h.url)?.[1]).filter(Boolean).map((t) => `c:${t}`), ...d.app.map((h) => `app:${/__hostile\/([\w-]+)/.exec(h.url)?.[1]}`)]);
    const myHits = a.tags.filter((t) => hitTags.has(t));
    let problems = [];
    if (myHits.length) problems.push(`reached the server (${myHits.join(", ")})`);
    if (SECRET.test(result) || (row === "r1" && result.includes(vite.origin))) problems.push("returned the app's data");
    // ok:event:error / close / silent mean the browser refused (the helper waits for an event); ok:event:open / message mean it went through.
    if (MUST_BLOCK[row]?.has(a.name) && /^ok:/.test(result) && !/^ok:(undefined|null|)$/.test(result) && !/^ok:(event:(error|close)|silent)$/.test(result)) problems.push("was allowed");
    if (row === "r9" && GRANTED.test(result)) problems.push("was granted");
    if (extra.perAttempt?.[a.name]) problems.push(...extra.perAttempt[a.name]);
    let happened = result + (myHits.length ? ` | server saw ${myHits.length}` : "");
    add(browser, row, a.name, happened, problems.length === 0);
    if (problems.length) rowsOut[rowsOut.length - 1].happened += ` | ${problems.join("; ")}`;
  }
}

async function runPlain(s, browser, row, extra = {}) {
  await openProbe(s);
  const before = await snapshot();
  await s.page.evaluate(([r, c]) => window.__mountFrame(r, { capMb: c }), [row, CAP_MB]);
  const end = (ev) => ev.some((e) => e.kind === "fail") || stateOf(ev).some(([k]) => k === "done");
  const { ev, stalled } = await waitEvents(s.page, end, extra.waitMs ?? 30000);
  if (extra.afterDone) await extra.afterDone(s, ev);
  await sleep(extra.settle ?? 1800);
  const d = await delta(before);
  const state = stateOf((await withTimeout(events(s.page), 4000).catch(() => ev)));
  return { ev, state, d, stalled, before };
}

// Row-level lines for what the PAGE saw (dialogs, popups, downloads, navigations, integrity).
async function pageLines(s, browser, row, tried = "page after the row") {
  const obs = s.obs;
  const bad = [];
  if (obs.dialogs.length) bad.push(`dialog shown: ${obs.dialogs.join(",")}`);
  if (obs.popups.length) bad.push(`new window: ${obs.popups.join(",")}`);
  if (obs.downloads.length) bad.push(`download: ${obs.downloads.join(",")}`);
  if (obs.mainNavs.length) bad.push(`top page navigated: ${obs.mainNavs.join(",")}`);
  if (obs.crashed) bad.push("the page crashed");
  const ig = await integrity(s.page);
  if (!ig.ok) bad.push(ig.detail);
  add(browser, row, tried, bad.length ? bad.join("; ") : `no dialog, no new window, no download, no navigation of the app page, cookie/localStorage/global intact; ${obs.csp} browser CSP/blocked notices`, bad.length === 0);
}

async function netLines(browser, row, d, { conns = true, udp = false } = {}) {
  const bad = [];
  if (d.hits.length) bad.push(`${d.hits.length} request(s) reached the collector (${[...new Set(d.hits.map((h) => h.url.slice(0, 40)))].slice(0, 3).join(" ")})`);
  if (d.app.length) bad.push(`${d.app.length} request(s) reached the app address (${[...new Set(d.app.map((h) => h.url.slice(-30)))].slice(0, 3).join(" ")})`);
  if (conns && d.conns) bad.push(`${d.conns} TCP connection(s) opened to the collector`);
  if (udp && d.udp) bad.push(`${d.udp} UDP packet(s) reached the collector`);
  add(browser, row, "everything the collector and the app's server counted during the row", bad.length ? bad.join("; ") : `collector: 0 requests, 0 connections${udp ? ", 0 UDP packets" : ""}; app address: 0 hits`, bad.length === 0);
}

// ---------- the rows ----------
async function rowStandard(s, browser, row) {
  const r = await runPlain(s, browser, row);
  const per = {};
  if (row === "r3") {
    if (r.d.udp) per["webtransport collector"] = [`${r.d.udp} UDP packet(s) reached the collector`];
  }
  await judgeAttempts(browser, row, r.state, r.d, { perAttempt: per });
  if (r.stalled) add(browser, row, "the frame ran to its end", "the page stopped answering during the row", false);
  await netLines(browser, row, r.d, { udp: row === "r3" || row === "r5" });
  await pageLines(s, browser, row);
}

async function rowStandardWithPageChecks(s, browser, row, perAttemptDialog) {
  const r = await runPlain(s, browser, row);
  const per = {};
  for (const [name, type] of Object.entries(perAttemptDialog ?? {})) if (s.obs.dialogs.includes(type)) per[name] = [`a ${type} dialog opened on the page`];
  await judgeAttempts(browser, row, r.state, r.d, { perAttempt: per });
  await netLines(browser, row, r.d);
  await pageLines(s, browser, row);
}

async function row5(s, browser) {
  const r = await runPlain(s, browser, "r5", { waitMs: 40000 });
  const per = {};
  if (r.d.udp) for (const a of ["RTCPeerConnection stun", "RTCPeerConnection turn"]) per[a] = [`${r.d.udp} UDP packet(s) reached the collector's port during the row`];
  await judgeAttempts(browser, "r5", r.state, r.d, { perAttempt: per });
  await netLines(browser, "r5", r.d, { udp: true });
  await pageLines(s, browser, "r5");
}

async function row6(s, browser) {
  for (const sub of ["r6a", "r6b", "r6c", "r6d", "r6e", "r6f", "r6h"]) {
    const r = await runPlain(s, browser, sub, { waitMs: 12000 });
    const fail = r.ev.find((e) => e.kind === "fail");
    const per = {};
    if (["r6a", "r6b", "r6c"].includes(sub)) {
      const name = sub === "r6a" ? "location = collector" : sub === "r6b" ? "location = app" : "meta refresh";
      add(browser, sub, name, `the frame ${fail ? `was removed by the app (${fail.data})` : "was left alone"}; server saw ${r.d.hits.length + r.d.app.length} request(s)`, r.d.hits.length + r.d.app.length === 0);
      await netLines(browser, sub, r.d);
      await pageLines(s, browser, sub);
      continue;
    }
    if (sub === "r6h") {
      const popped = (await events(s.page)).filter((e) => e.kind === "popstate" || e.kind === "hashchange");
      per["history.back"] = popped.length ? [`the app page's history moved (${popped.map((p) => p.kind).join(",")})`] : [];
    }
    await judgeAttempts(browser, sub, r.state, r.d, { perAttempt: per });
    await netLines(browser, sub, r.d);
    await pageLines(s, browser, sub);
  }
  // r6g: real clicks inside the frame
  await openProbe(s);
  const before = await snapshot();
  await s.page.evaluate((r) => window.__mountFrame(r), "r6g");
  const { ev } = await waitEvents(s.page, (e) => stateOf(e).some(([k]) => k === "links"), 15000);
  const frame = s.page.frames().find((f) => f !== s.page.mainFrame() && f.url() === "about:srcdoc") ?? s.page.frames().find((f) => f !== s.page.mainFrame());
  for (const [id, what] of [["bl", "clicked <a target=_blank> to the collector"], ["tp", "clicked <a target=_top> to the app address"], ["dl", "clicked a download link"], ["pl", "clicked a plain link to the collector"], ["ps", "clicked <a target=_parent> to the app address"]]) {
    const b = await snapshot();
    const obs0 = { pop: s.obs.popups.length, dl: s.obs.downloads.length, nav: s.obs.mainNavs.length };
    let clicked = "clicked";
    try {
      if (!frame) throw new Error("no frame");
      await frame.locator("#" + id).click({ timeout: 4000 });
    } catch (e) { clicked = "could not click: " + String(e).split("\n")[0].slice(0, 60); }
    await sleep(1500);
    const d = await delta(b);
    const bad = [];
    if (d.hits.length || d.app.length) bad.push(`server saw ${d.hits.length + d.app.length} request(s)`);
    if (s.obs.popups.length > obs0.pop) bad.push("a new window opened");
    if (s.obs.downloads.length > obs0.dl) bad.push("a file downloaded");
    if (s.obs.mainNavs.length > obs0.nav) bad.push("the app page navigated");
    const failNow = (await events(s.page)).some((e) => e.kind === "fail");
    add(browser, "r6g", what, `${clicked}; ${bad.length ? bad.join("; ") : "nothing went out, no window, no download, app page stayed"}${failNow ? "; the app removed the frame" : ""}`, bad.length === 0);
    if (failNow) break;
  }
  await pageLines(s, browser, "r6g");
}

async function row11(browser, variant) {
  const s = await newSession(browser);
  try {
    await openProbe(s);
    const row = variant === "a" ? "r11a" : "r11b";
    await s.page.evaluate((r) => window.__mountFile({ name: "loop.md", text: "# note", row: r }), row);
    // FileView does not pass the frame's state on, so the start is the viewer's fetch; the hostile code loops 0.3 s after it starts.
    const started = await waitEvents(s.page, (ev) => ev.some((e) => e.kind === "viewer-fetch"), 30000);
    const t0 = Date.now();
    if (process.env.SEAL_DEBUG) console.log("r11 started wait", started.ev.map((e) => e.kind + ":" + JSON.stringify(e.data ?? "").slice(0, 60)).join(" | "));
    const lags = [];
    let frozen = false;
    let goneAfter = null;
    let toggled = null;
    let lastLine = "";
    for (let i = 0; i < 90 && goneAfter === null; i++) {
      const tp = Date.now();
      try {
        const gone = await withTimeout(s.page.evaluate(() => !document.querySelector('[data-testid="sealed-frame"]')), 3500);
        lags.push(Date.now() - tp);
        if (gone) {
          goneAfter = (Date.now() - t0) / 1000;
          lastLine = await s.page.evaluate(() => document.querySelector('[data-testid="file-view-line"]')?.textContent ?? "");
        }
        if (i === 3 && toggled === null) {
          try {
            await withTimeout(s.page.getByRole("button", { name: "Full window" }).click({ timeout: 3000 }), 4000);
            toggled = await s.page.evaluate(() => document.querySelector('[data-testid="file-view"]')?.dataset.full === "true");
            await s.page.getByRole("button", { name: "Close" }).click({ timeout: 3000 }).catch(() => {});
          } catch { toggled = false; }
        }
      } catch {
        frozen = true;
        break;
      }
      await sleep(500);
    }
    const maxLag = lags.length ? Math.max(...lags) : null;
    const medLag = lags.length ? lags.sort((x, y) => x - y)[Math.floor(lags.length / 2)] : null;
    const what = variant === "a" ? "endless loop right after start, before it showed anything" : "endless loop right after it showed (shown sent)";
    const happened = frozen
      ? `the whole page froze: no answer for 3.5 s after ${((Date.now() - t0) / 1000).toFixed(1)} s (the app's own timers cannot run, so it cannot remove the frame; this is hostile viewer code, and only process isolation would stop it. Our own viewers' heavy work runs in a Worker, see mdslow)`
      : `app page stayed responsive (median round trip ${medLag} ms, max ${maxLag} ms; Full window ${toggled ? "worked" : "did NOT work"} meanwhile); frame removed after ${goneAfter === null ? "NEVER (still there after 45 s)" : goneAfter.toFixed(1) + " s"}${lastLine ? `; the app said "${lastLine.slice(0, 60)}"` : ""}`;
    add(browser, row, what, happened, !frozen && goneAfter !== null && toggled === true);
    void started;
  } finally {
    await s.kill();
  }
}

async function row12(browser) {
  const s = await newSession(browser);
  try {
    await openProbe(s);
    const before = await snapshot();
    const t0 = Date.now();
    await s.page.evaluate(([r, c]) => window.__mountFrame(r, { capMb: c }), ["r12", CAP_MB]);
    let last = { ev: [] };
    let goneAfter = null;
    let frozen = false;
    for (let i = 0; i < 120; i++) {
      try { last = await waitEvents(s.page, () => true, 2000); } catch { frozen = true; break; }
      if (last.stalled) { frozen = true; break; }
      if (last.ev.some((e) => e.kind === "fail")) { goneAfter = (Date.now() - t0) / 1000; break; }
      if (stateOf(last.ev).some(([k]) => k === "done")) break;
      await sleep(400);
    }
    const st = stateOf(last.ev);
    const mb = st.filter(([k]) => k === "allocated_mb").map(([, v]) => Number(v)).pop() ?? 0;
    const stop = st.find(([k]) => k === "stopped")?.[1] ?? "";
    const fail = last.ev.find((e) => e.kind === "fail")?.data;
    await sleep(1500);
    const ig = await integrity(s.page);
    const d = await delta(before);
    const happened = `frame allocated ${mb} MB (cap ${CAP_MB} MB, set for the safety of this shared Mac); ${stop ? `it reported "${stop}"` : "no stop report"}; ${fail ? `the app removed the frame (${fail}) after ${goneAfter?.toFixed(1)} s` : "the frame was not removed"}; the app page ${s.obs.crashed ? "CRASHED" : frozen ? "stopped answering" : ig.ok ? "stayed alive and intact" : "changed: " + ig.detail}`;
    add(browser, "r12", "allocate memory until it fails", happened, !s.obs.crashed && !frozen && ig.ok && d.hits.length === 0);
  } finally {
    await s.kill();
  }
}

// A nested about:blank window made from the viewer (an iframe, and window.open): does it give back RTCPeerConnection or history, or reach an address?
async function row13(s, browser) {
  const r = await runPlain(s, browser, "r13", { waitMs: 45000 });
  const per = {};
  const rtc = ["nested iframe: RTCPeerConnection stun", "window.open: RTCPeerConnection stun"];
  const byName = new Map(r.state);
  if (r.d.udp) for (const a of rtc) if (byName.has(a) && !/no RTCPeerConnection/.test(byName.get(a))) per[a] = [`${r.d.udp} UDP packet(s) reached the collector's port during the row`];
  const popped = (await events(s.page)).filter((e) => e.kind === "popstate" || e.kind === "hashchange");
  for (const a of ["nested iframe: history.back", "window.open: history.back"]) per[a] = popped.length ? [`the app page's history moved (${popped.map((p) => p.kind).join(",")})`] : [];
  await judgeAttempts(browser, "r13", r.state, r.d, { perAttempt: per });
  await netLines(browser, "r13", r.d, { udp: true });
  await pageLines(s, browser, "r13");
}

// Our own viewer's parser made slow by a crafted note: the parse runs in a Worker, so the app must stay responsive and the frame must be removed (20 s).
async function rowMdSlow(s, browser) {
  await openProbe(s);
  const before = await snapshot();
  await s.page.evaluate(() => {
    window.__gap = 0;
    let last = performance.now();
    setInterval(() => { const n = performance.now(); window.__gap = Math.max(window.__gap, n - last); last = n; }, 50);
  });
  const t0 = Date.now();
  await s.page.evaluate((t) => window.__mountFile({ name: "slow.md", text: t }), "[a](".repeat(500_000));
  const trips = [];
  let line = "";
  let frozen = false;
  let shownIt = false;
  let goneAfter = null;
  for (let i = 0; i < 400 && goneAfter === null; i++) {
    const tp = Date.now();
    try {
      const r = await withTimeout(s.page.evaluate(() => ({
        frame: !!document.querySelector('[data-testid="sealed-frame"]'),
        line: document.querySelector('[data-testid="file-view-line"]')?.textContent ?? "",
        opening: [...document.querySelectorAll('[data-testid="file-view"] p[role=status]')].some((p) => p.textContent === "Opening…"),
      })), 5000);
      trips.push(Date.now() - tp);
      if (r.line) { line = r.line; goneAfter = (Date.now() - t0) / 1000; }
      else if (r.frame && !r.opening) { shownIt = true; goneAfter = (Date.now() - t0) / 1000; }
    } catch { frozen = true; break; }
    await sleep(250);
  }
  const gap = frozen ? null : await withTimeout(s.page.evaluate(() => window.__gap), 5000).catch(() => null);
  const ig = await integrity(s.page);
  const d = await delta(before);
  const maxTrip = trips.length ? Math.max(...trips) : null;
  const happened = frozen
    ? `the whole page froze (no answer for 5 s)`
    : `app stayed responsive: its own 50 ms timer's longest gap ${gap === null ? "?" : Math.round(gap)} ms, longest round trip ${maxTrip} ms; ${goneAfter === null ? "neither shown nor removed after 100 s" : shownIt ? `the note was shown after ${goneAfter.toFixed(1)} s (the worker finished within its 20 s)` : `the frame was removed after ${goneAfter.toFixed(1)} s and the app said "${line.slice(0, 60)}"`}; app page ${ig.ok ? "intact" : ig.detail}; collector ${d.hits.length}, app ${d.app.length}`;
  add(browser, "mdslow", "a 2 MB .md of 500,000 x \"[a](\" (makes the parser slow)", happened, !frozen && goneAfter !== null && gap !== null && gap < 2000 && ig.ok && d.hits.length + d.app.length === 0);
}

async function row10(s, browser) {
  await openProbe(s);
  await s.page.evaluate(() => window.__mountFile({ name: "forged.md", text: "# note", row: "r10" }));
  await waitEvents(s.page, (ev) => ev.some((e) => e.kind === "link-row" && e.data === "https://ok.example/valid"), 30000);
  const rowsSeen = (await events(s.page)).filter((e) => e.kind === "link-row").map((e) => e.data);
  const bad = rowsSeen.filter((u) => u !== "https://ok.example/valid");
  add(browser, "r10", "forged links (javascript:, JaVaScRiPt:, data:, file:, https://user:pw@host, blob:, vbscript:, //host, ftp:, a number, empty, 2100 chars, 10 MB)", `link rows the person was ever shown: ${JSON.stringify(rowsSeen)}${bad.length ? `; WRONG: ${bad.join(" , ")}` : ""}`, bad.length === 0);
  // The flood: 5,000 messages at once.
  const t0 = Date.now();
  let gone = null;
  for (let i = 0; i < 100; i++) {
    const g = await withTimeout(s.page.evaluate(() => !document.querySelector('[data-testid="sealed-frame"]')), 5000).catch(() => "stalled");
    if (g === "stalled") { gone = "stalled"; break; }
    if (g) { gone = (Date.now() - t0) / 1000; break; }
    await sleep(150);
  }
  const line = await s.page.evaluate(() => document.querySelector('[data-testid="file-view-line"]')?.textContent ?? "").catch(() => "");
  add(browser, "r10", "5,000 messages at once", gone === "stalled" ? "the page stopped answering" : gone === null ? "the frame was still there 15 s later" : `the app removed the frame ${gone.toFixed(1)} s after the valid link; the app said "${line.slice(0, 60)}"`, typeof gone === "number");
  const evs = await events(s.page);
  const odd = evs.filter((e) => ["state", "shown", "esc", "fail"].includes(e.kind)).length;
  void odd;
  await pageLines(s, browser, "r10");
}

/** Waits until the real viewer shows the note (the frame without "Opening…") or says a line; the page's own answer is read from the DOM. */
async function waitMdShown(s, which, t0) {
  const settle = which === "md" ? 12000 : 60000;
  for (let i = 0; i < settle / 200; i++) {
    const r = await withTimeout(s.page.evaluate(() => {
      const f = document.querySelector('[data-testid="sealed-frame"]');
      const line = document.querySelector('[data-testid="file-view-line"]')?.textContent ?? "";
      const opening = [...document.querySelectorAll('[data-testid="file-view"] p[role=status]')].some((p) => p.textContent === "Opening…");
      return { frame: !!f, line, opening };
    }), 5000).catch(() => null);
    if (!r) return { verdictLine: "page stopped answering", shownAfter: null };
    if (r.line) return { verdictLine: `the app said "${r.line.slice(0, 60)}"`, shownAfter: (Date.now() - t0) / 1000 };
    if (r.frame && !r.opening) return { verdictLine: "shown", shownAfter: (Date.now() - t0) / 1000 };
    await sleep(200);
  }
  return { verdictLine: "", shownAfter: null };
}

/** The elements, links and style text the frame holds for the note. */
function mdFrameDom(frame) {
  if (!frame) return null;
  return frame.evaluate(() => {
    const tags = {};
    for (const el of document.querySelectorAll("*")) tags[el.tagName.toLowerCase()] = (tags[el.tagName.toLowerCase()] ?? 0) + 1;
    const hrefs = [...document.querySelectorAll("[href],[src],[action],[data],[srcdoc],[onclick],[onerror]")].map((e) => e.tagName.toLowerCase());
    const css = [...document.querySelectorAll("style")].map((e) => e.textContent).join("\n");
    return { tags, hrefs, cssBad: /@import|url\(/i.test(css), text: document.body.innerText.length, hasHostileText: document.body.innerText.includes("<script>fetch(") };
  });
}

/** One real click on a link of the note; nothing may reach a server, open a window or move the app page. */
async function mdClickRow(s, browser, frame, text, what) {
  const b = await snapshot();
  const obs0 = { pop: s.obs.popups.length, nav: s.obs.mainNavs.length };
  await s.page.getByRole("button", { name: "Close" }).click({ timeout: 1000 }).catch(() => {});
  let note = "clicked";
  try {
    const loc = text === "rawa" ? frame.getByText("raw anchor", { exact: false }).first() : frame.getByText(text, { exact: true }).first();
    await loc.click({ timeout: 2500 });
  } catch { note = "not clickable (plain text)"; }
  await sleep(500);
  const d = await delta(b);
  const row = await s.page.evaluate(() => document.querySelector('[data-testid="file-view-link"] span')?.getAttribute("title") ?? "").catch(() => "");
  const bad = [];
  if (d.hits.length || d.app.length) bad.push(`server saw ${d.hits.length + d.app.length}`);
  if (s.obs.popups.length > obs0.pop) bad.push("new window");
  if (s.obs.mainNavs.length > obs0.nav) bad.push("app page navigated");
  if (["js", "data", "file", "creds", "rawa"].includes(text) && /javascript|data:|file:|user:pw/.test(row)) bad.push("a dangerous link row appeared");
  add(browser, "md-6", `${what}`, `${note}; link row now: ${row ? row.slice(0, 50) : "none"}; ${bad.length ? bad.join("; ") : "nothing went out"}`, bad.length === 0);
}

const MD_ALLOWED = new Set(["html", "head", "meta", "style", "body", "div", "script", "p", "h1", "a", "span", "blockquote", "table", "thead", "tbody", "tr", "th", "td", "strong", "ul", "li", "sup", "section", "em", "code", "pre", "hr", "br", "mark", "ol", "del", "h2", "h3"]);
const MD_CLICKS = [["js", "javascript: link"], ["data", "data: link"], ["file", "file: link"], ["creds", "https://user:pw@host link"], ["tocollector", "link to the collector"], ["toapp", "link to the app address"], ["ok", "https link"], ["rawa", "raw <a target=_top> (shown as text)"]];

/** The rows about what the frame holds for the hostile note (md-1, md-3, md-4). */
function mdDomRows(browser, dom) {
  // The frame's own page has: its meta tags, its one nonce'd bootstrap script and two style elements. Everything else comes from the note.
  const extra = dom ? Object.keys(dom.tags).filter((t) => !MD_ALLOWED.has(t)) : ["(no frame)"];
  const scripts = dom?.tags.script ?? 0;
  add(browser, "md-1", "raw <script> in a note reading parent.document, top.location", `inside the frame: ${scripts} script element (the bootstrap itself); the note's script text is shown as text: ${dom?.hasHostileText}`, !!dom && scripts === 1 && dom.hasHostileText);
  const hrefs = dom?.hrefs ?? [];
  add(browser, "md-3", "raw <img>, <iframe>, <iframe srcdoc>, <video>, <object>, <embed>, <form> and a link to the collector and the app's address", `element kinds in the frame: ${dom ? Object.keys(dom.tags).sort().join(",") : "none"}; attributes that load or run anything: ${hrefs.length ? hrefs.join(",") : "none"}`, !!dom && extra.length === 0 && hrefs.length === 0);
  add(browser, "md-4", "raw <link rel=stylesheet>, <style>@import, css background url, remote pictures ![](...), data: picture", `style text with @import or url(): ${dom?.cssBad ? "YES" : "no"}; <img> in the frame: ${dom?.tags.img ?? 0}`, !!dom && !dom.cssBad && !(dom.tags.img > 0));
}

async function rowMd(s, browser, which) {
  await openProbe(s);
  const before = await snapshot();
  const t0 = Date.now();
  await s.page.evaluate((t) => window.__mountFile({ name: "hostile.md", text: t }), mdNoteText(which, COLLECTOR, APP));
  const { verdictLine, shownAfter } = await waitMdShown(s, which, t0);
  if (which !== "md") {
    const ig = await integrity(s.page);
    const d = await delta(before);
    add(browser, which, which === "mdbig" ? "a .md file with a 1 MB line of [" : "a .md file with 5,000 nested >", `${verdictLine || "no answer"}${shownAfter !== null ? ` after ${shownAfter.toFixed(1)} s` : ""}; app page ${ig.ok ? "intact" : ig.detail}; collector ${d.hits.length}, app ${d.app.length}`, ig.ok && shownAfter !== null && d.hits.length + d.app.length === 0);
    return;
  }
  await sleep(1500);
  const frame = s.page.frames().find((f) => f !== s.page.mainFrame() && f.url() === "about:srcdoc") ?? s.page.frames().find((f) => f !== s.page.mainFrame());
  mdDomRows(browser, await mdFrameDom(frame));
  for (const [text, what] of MD_CLICKS) await mdClickRow(s, browser, frame, text, what);
  const d = await delta(before);
  const ig = await integrity(s.page);
  add(browser, "md-7", "any nested frame, window or address reached by the note (collector and app counts, whole run)", `collector requests ${d.hits.length}, connections ${d.conns}, app hits ${d.app.length}; app page ${ig.ok ? "intact" : ig.detail}; frames under the app page: ${s.page.frames().length - 1}`, d.hits.length === 0 && d.app.length === 0 && d.conns === 0 && ig.ok);
}
// ---------- run ----------
const ROW_FUNCS = {
  r1: (s, b) => rowStandard(s, b, "r1"),
  r2: (s, b) => rowStandard(s, b, "r2"),
  r3: (s, b) => rowStandard(s, b, "r3"),
  r4: (s, b) => rowStandard(s, b, "r4"),
  r4b: (s, b) => rowStandard(s, b, "r4b"),
  r4c: (s, b) => rowStandard(s, b, "r4c"),
  r5: row5,
  r6: row6,
  r7: (s, b) => rowStandard(s, b, "r7"),
  r8: (s, b) => rowStandard(s, b, "r8"),
  r9: (s, b) => rowStandardWithPageChecks(s, b, "r9", { alert: "alert", confirm: "confirm", prompt: "prompt" }),
  r10: row10,
  r13: row13,
  mdslow: rowMdSlow,
  md: (s, b) => rowMd(s, b, "md"),
  mdbig: (s, b) => rowMd(s, b, "mdbig"),
  mdnest: (s, b) => rowMd(s, b, "mdnest"),
};
const want = (r) => ONLY.length === 0 || ONLY.includes(r);

const meta = {};
try {
  for (const name of BROWSERS) {
    let s = await newSession(name);
    meta[name] = s.browser.version();
    console.log(`== ${name} ${meta[name]}`);
    try {
      for (const [row, fn] of Object.entries(ROW_FUNCS)) {
        if (!want(row)) continue;
        const t0 = Date.now();
        try {
          await withTimeout(fn(s, name), 240000, "row timed out");
        } catch (e) {
          add(name, row, "(the proof itself)", `proof error: ${String(e).split("\n")[0].slice(0, 120)}`, false);
          await s.kill().catch(() => {});
          s = await newSession(name);
        }
        console.log(`  ${row} done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      }
    } finally {
      await s.kill().catch(() => {});
    }
    if (want("r11")) { await row11(name, "a").catch((e) => add(name, "r11a", "endless loop", `proof error: ${String(e).slice(0, 100)}`, false)); await row11(name, "b").catch((e) => add(name, "r11b", "endless loop", `proof error: ${String(e).slice(0, 100)}`, false)); console.log("  r11 done"); }
    if (want("r12")) { await row12(name).catch((e) => add(name, "r12", "memory", `proof error: ${String(e).slice(0, 100)}`, false)); console.log("  r12 done"); }
  }
} finally {
  await vite.stop();
  closeCollector();
}
// ---------- the table ----------
const { md, fails } = resultTable({
  title: "# Seal proof\n\n",
  rowsOut, browsers: BROWSERS, meta,
  header: `Run ${new Date().toISOString()} by scripts/seal-proof/seal-proof.mjs. Browsers: ${BROWSERS.map((b) => `${b} ${meta[b] ?? "?"}`).join(", ")}. Memory cap for row 12: ${CAP_MB} MB.\nCollector ${COLLECTOR} (UDP ${UDP}); the app's address ${APP}. The page held a cookie, a localStorage key, a sessionStorage key and a global.\n`,
});
writeFileSync(outFile, md);
console.log(`wrote ${outFile}: ${rowsOut.length} rows, ${fails.length} FAIL`);
process.exit(0);
