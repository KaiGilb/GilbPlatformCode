// Second of the frame's six trusted scripts: how a theme from the app is put on the frame. It starts window.__fvChannel, which the later scripts add to
// and the last one takes and deletes before anything else can run.
(function () {
  function setOne(root, k, v) {
    if (/^--[a-z0-9-]+$/.test(k)) root.style.setProperty(k, v);
    else if (k === "font") document.body.style.fontFamily = v;
    else if (k === "scheme") root.style.colorScheme = v;
  }
  window.__fvChannel = {
    applyTheme: function (t) {
      if (!t || typeof t !== "object") return;
      for (var k in t) if (typeof t[k] === "string") setOne(document.documentElement, k, t[k]);
    }
  };
})();
