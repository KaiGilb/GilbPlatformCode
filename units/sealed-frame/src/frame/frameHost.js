// Fifth of the frame's six trusted scripts: the object the viewer is given as its host.
(function () {
  var c = window.__fvChannel;
  c.host = function (d) {
    return {
      file: d.file,
      name: d.name,
      assets: d.assets,
      theme: d.theme,
      root: document.getElementById("root"),
      send: function (m) {
        if (m && m.type === "shown") c.markShown();
        c.send(m);
      },
      onTheme: c.onTheme,
      onCmd: c.onCmd,
      need: c.need
    };
  };
})();
