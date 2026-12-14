// The one script a sealed viewer frame trusts before the viewer starts. It runs INSIDE the frame (sandbox=allow-scripts, no origin, a CSP that
// closes every address), never in the app page: its key listener below is the frame's own. It is six plain .js assets (frameLockdown.js, frameTheme.js, frameTalk.js, frameNeed.js, frameHost.js and
// this one, last), read as text by frameHtml.ts (`?raw`) and put into one script, so a test that scans for key listeners on the page
// does not mistake them for a listener on the app.
(function () {
  var c = window.__fvChannel;
  delete window.__fvChannel;
  var started = false;
  window.addEventListener("error", function () { c.fail("failed"); });
  window.addEventListener("unhandledrejection", function () { c.fail("failed"); });
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !e.defaultPrevented) c.send({ type: "esc" });
  });
  function start(d) {
    started = true;
    c.applyTheme(d.theme);
    var url = URL.createObjectURL(new Blob([d.js], { type: "text/javascript" }));
    import(url).then(function (mod) {
      URL.revokeObjectURL(url);
      return mod.default(c.host(d));
    }).catch(function () { c.fail("failed"); });
  }
  window.addEventListener("message", function (e) {
    if (e.source !== c.parentWin) return;
    var d = e.data;
    if (!d || typeof d !== "object") return;
    if (d.type === "theme") c.theme(d.theme);
    else if (d.type === "asset") c.answer(d);
    else if (d.type === "cmd") c.cmd(d);
    else if (d.type === "start" && !started) start(d);
  });
  setInterval(function () { c.send({ type: "beat" }); }, 1000);
  c.send({ type: "ready" });
})();
