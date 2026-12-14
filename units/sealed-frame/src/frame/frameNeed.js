// Fourth of the frame's six trusted scripts: the viewer's own files. `need(name)` asks the app for one (null when it has none, or says nothing within 20 s);
// `answer` is the app's reply to it: the bytes, or null when the app has no such file.
(function () {
  var c = window.__fvChannel;
  var waiting = Object.create(null);
  c.need = function (name) {
    return new Promise(function (resolve) {
      var list = waiting[name] || (waiting[name] = []);
      var timer = setTimeout(function () { var i = list.indexOf(finish); if (i >= 0) list.splice(i, 1); resolve(null); }, 20000);
      function finish(v) { clearTimeout(timer); resolve(v); }
      list.push(finish);
      if (list.length === 1) c.send({ type: "need", name: name });
    });
  };
  c.answer = function (d) {
    var list = waiting[d.name];
    delete waiting[d.name];
    var bytes = d.missing || !(d.bytes instanceof ArrayBuffer) ? null : d.bytes;
    if (list) list.forEach(function (f) { f(bytes); });
  };
})();
