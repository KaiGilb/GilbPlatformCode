// @vitest-environment node
// QA331 (tester, uncommitted): does WebRTC (STUN/TURN) reach a UDP canary on loopback / LAN despite the proxy lock? REAL Chrome, REAL UDP sockets.
import { describe, expect, it } from "vitest";
import dgram from "node:dgram";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as R from "./renderPdf.ts";
const lan = (() => { for (const l of Object.values(os.networkInterfaces())) for (const a of l ?? []) if (a.family === "IPv4" && !a.internal) return a.address; return null; })();
const MAC_CHROME = process.platform === "darwin" && fs.existsSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"); // REAL Chrome, macOS only
describe.skipIf(!MAC_CHROME)("QA331 UDP canary (WebRTC)", () => {
  for (let run = 1; run <= 4; run++) it(`run ${run}: STUN/TURN to 127.0.0.1 and LAN must send no datagram`, async () => {
    const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "qa331u-")));
    const got = [];
    const u = dgram.createSocket("udp4");
    u.on("message", (m, ri) => got.push({ from: ri.address + ":" + ri.port, len: m.length, head: m.subarray(0, 8).toString("hex") }));
    await new Promise((r) => u.bind(0, "0.0.0.0", r));
    const port = u.address().port;
    const proj = path.join(tmp, "proj"); fs.mkdirSync(proj);
    fs.writeFileSync(path.join(proj, "a.html"), `<html><body>x<script>
      var pc=new RTCPeerConnection({iceServers:[{urls:"stun:127.0.0.1:${port}"},{urls:"turn:127.0.0.1:${port}",username:"a",credential:"b"}${lan ? `,{urls:"stun:${lan}:${port}"}` : ""}]});
      pc.createDataChannel("d"); pc.onicecandidate=function(e){ document.body.append(e.candidate? " C:"+e.candidate.candidate.slice(0,60):" END"); };
      pc.createOffer().then(function(o){return pc.setLocalDescription(o);});
      var iw=document.createElement('iframe'); iw.src='http://127.0.0.1:1/x'; document.body.append(iw); new Image().src='http://127.0.0.1:1/y.png';</script><img src="http://127.0.0.1:1/z.png"></body></html>`);
    const own = path.join(tmp, "own"); fs.mkdirSync(own);
    const r = await R.renderPdf({ file: "a.html" }, { project: proj, projectName: "p", ownRoot: own, protectedHit: () => null, writeBlock: () => null });
    await new Promise((res) => setTimeout(res, 1500));
    u.close();
    console.log(`QA331 udp run ${run}:`, r.isError ? r.text : "ok", JSON.stringify(got));
    fs.rmSync(tmp, { recursive: true, force: true });
    expect(got, "datagrams reached the canary directly").toEqual([]);
  }, 60_000);
});
