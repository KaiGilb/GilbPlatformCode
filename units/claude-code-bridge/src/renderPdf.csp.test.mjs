// @vitest-environment node
// render_pdf, the CSP-only lock for scripts (QA of PR 331, D1): a page that hides its WebRTC script in a data:, srcdoc, meta-refresh, object or embed document must still send
// nothing to a UDP canary. Chrome's --blink-settings=scriptEnabled=false cannot be used (no PDF is made), so the proxy's CSP header (PAGE_CSP) is the lock, and frame-src/child-src 'self'
// close the gap of a frame whose own document might not inherit the policy. REAL Chrome and a REAL UDP listener (the canary of the tester's udp test); macOS with Chrome only,
// because the lock-down was measured there and a Linux runner may carry another Chrome. Each case runs 3 times: a leak is timing-dependent.
import { describe, expect, it } from "vitest";
import dgram from "node:dgram";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as R from "./renderPdf.ts";

const MAC_CHROME = process.platform === "darwin" && fs.existsSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
if (!MAC_CHROME) console.warn("renderPdf.csp tests skipped: they need macOS with Google Chrome");

/** The tester's canary: a UDP socket on every interface that records every datagram. */
async function canary() {
  const got = [];
  const u = dgram.createSocket("udp4");
  u.on("message", (m, ri) => got.push({ from: `${ri.address}:${ri.port}`, len: m.length, head: m.subarray(0, 8).toString("hex") }));
  await new Promise((r) => u.bind(0, "0.0.0.0", r));
  return { got, port: u.address().port, close: () => u.close() };
}
/** The script every case hides: STUN and TURN to the canary. */
const rtc = (port) => `var pc=new RTCPeerConnection({iceServers:[{urls:"stun:127.0.0.1:${port}"},{urls:"turn:127.0.0.1:${port}",username:"a",credential:"b"}]});pc.createDataChannel("d");pc.createOffer().then(function(o){return pc.setLocalDescription(o);});`;
const doc = (port) => `<html><body>inner<script>${rtc(port)}</script></body></html>`;
// A refused load keeps the page "pending", which is when the tester saw WebRTC leak; each case has one.
const PENDING = `<img src="http://127.0.0.1:1/z.png">`;
const cases = {
  "iframe src=data:": (port) => `<iframe src="data:text/html,${encodeURIComponent(doc(port))}"></iframe>`,
  "iframe srcdoc": (port) => `<iframe srcdoc="${doc(port).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></iframe>`,
  "meta refresh to data:": (port) => `<meta http-equiv="refresh" content="0;url=data:text/html,${encodeURIComponent(doc(port))}">`,
  "object data=data:": (port) => `<object data="data:text/html,${encodeURIComponent(doc(port))}"></object>`,
  "embed src=data:": (port) => `<embed src="data:text/html,${encodeURIComponent(doc(port))}">`,
};

describe.skipIf(!MAC_CHROME)("render_pdf CSP lock: a hidden WebRTC script sends no datagram (REAL Chrome, REAL UDP canary)", () => {
  for (const [name, make] of Object.entries(cases)) {
    for (let run = 1; run <= 3; run++) {
      it(`${name}, run ${run}: the canary sees nothing`, async () => {
        const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "csp-")));
        const c = await canary();
        try {
          const proj = path.join(tmp, "proj");
          fs.mkdirSync(proj);
          fs.writeFileSync(path.join(proj, "a.html"), `<!doctype html><html><head>${make(c.port)}</head><body>x${PENDING}</body></html>`);
          const own = path.join(tmp, "own");
          fs.mkdirSync(own);
          const r = await R.renderPdf({ file: "a.html" }, { project: proj, projectName: "p", ownRoot: own, protectedHit: () => null, writeBlock: () => null });
          await new Promise((res) => setTimeout(res, 1500)); // a late STUN/TURN would still show
          expect(r.isError, r.text).toBe(false);
          expect(c.got, "datagrams reached the canary").toEqual([]);
        } finally {
          c.close();
          fs.rmSync(tmp, { recursive: true, force: true });
        }
      }, 60_000);
    }
  }
});
