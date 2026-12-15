// The srcdoc of a sealed viewer frame. The frame runs in an iframe with sandbox="allow-scripts"
// (an opaque origin), and this page's CSP lets it run only the one nonce'd bootstrap below and the
// viewer code the app hands in as bytes. It can reach no address: connect, image, font, frame,
// form and base are all closed, and the viewer's own bytes arrive by postMessage.

import lockdownSource from "./frame/frameLockdown.js?raw";
import themeSource from "./frame/frameTheme.js?raw";
import talkSource from "./frame/frameTalk.js?raw";
import needSource from "./frame/frameNeed.js?raw";
import hostSource from "./frame/frameHost.js?raw";
import startSource from "./frame/frameBootstrap.js?raw";

const NONCE_SHAPE = /^[0-9a-f]{32}$/;

/** 128 random bits as 32 hex digits. */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function frameCsp(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' blob: 'wasm-unsafe-eval'`,
    "worker-src blob:",
    "style-src 'unsafe-inline'",
    "img-src blob: data:",
    "font-src blob: data:",
    "connect-src blob: data:",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "webrtc 'block'",
  ].join("; ");
}

// Plain and small on purpose: this is the one script the frame trusts before the viewer starts. It is a .js file read as text (see frameBootstrap.js, which is the last of six).
const BOOTSTRAP = [lockdownSource, themeSource, talkSource, needSource, hostSource, startSource].join("\n");

const BASE_STYLE =
  "html,body{margin:0;padding:0;height:100%}" +
  "body{background:var(--paper,#fff);color:var(--ink,#111);font-size:15px;line-height:1.6}" +
  "#root{height:100%;overflow:auto}";

export function frameHtml(nonce: string): string {
  if (!NONCE_SHAPE.test(nonce)) throw new Error("frameHtml: the nonce must be 32 hex digits");
  return (
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${frameCsp(nonce)}">` +
    `<meta name="referrer" content="no-referrer">` +
    `<style>${BASE_STYLE}</style></head>` +
    `<body><div id="root"></div><script nonce="${nonce}">${BOOTSTRAP}</script></body></html>`
  );
}
