// First of the frame's six trusted scripts (frameHtml.ts puts them into the one nonce'd script, in this order): it closes what the viewer must never reach.
(function () {
  // The CSP "webrtc" directive is not honoured everywhere (Chromium ignores it), and a STUN or TURN server is an address the frame could reach.
  ["RTCPeerConnection", "webkitRTCPeerConnection", "mozRTCPeerConnection", "RTCDataChannel", "RTCSessionDescription", "RTCIceCandidate"].forEach(function (n) {
    try { delete window[n]; Object.defineProperty(window, n, { value: undefined, writable: false, configurable: false }); } catch (e) {}
  });
  // A nonce lets a script load from ANY address, and the viewer's code could read it back (its own element's .nonce, or a violation report).
  // So the first thing this script does is add a second policy: all policies must allow a load, and this one allows blob: only.
  // From here on no script or module can come from an address, nonce or not, and no inline script runs.
  try {
    var tighten = document.createElement("meta");
    tighten.httpEquiv = "Content-Security-Policy";
    tighten.content = "script-src blob: 'wasm-unsafe-eval'";
    document.head.appendChild(tighten);
  } catch (e) {}
  // history.back() and go() from a sandboxed frame move the whole page's history in Firefox and WebKit, so the viewer gets no history object.
  ["history", "navigation"].forEach(function (n) {
    try { Object.defineProperty(window, n, { value: undefined, writable: false, configurable: false }); } catch (e) {}
  });
})();
