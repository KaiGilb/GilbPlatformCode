// Third of the frame's six trusted scripts: the talk with the app (send, fail) and the handlers the viewer registers (theme, commands).
(function () {
  var c = window.__fvChannel;
  var parentWin = window.parent;
  var shown = false;
  var themeHandlers = [];
  var cmdHandlers = [];
  function eachHandler(list, a, b) { list.forEach(function (f) { try { f(a, b); } catch (x) {} }); }
  c.parentWin = parentWin;
  c.send = function (m) { try { parentWin.postMessage(m, "*"); } catch (e) {} };
  c.fail = function (code) { if (!shown) c.send({ type: "error", code: code || "failed" }); };
  c.markShown = function () { shown = true; };
  c.onTheme = function (f) { themeHandlers.push(f); };
  c.onCmd = function (f) { cmdHandlers.push(f); };
  c.theme = function (t) { c.applyTheme(t); eachHandler(themeHandlers, t); };
  c.cmd = function (d) { eachHandler(cmdHandlers, d.name, d.value); };
})();
