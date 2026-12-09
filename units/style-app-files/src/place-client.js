/* The place picker's browser script (dev only). It is read as text by place.mjs and injected into index.html by `vite serve`;
 * it is never imported, and `vite build` never sees it. It is the body of a function: __gsOpts = { button: boolean }, and
 * __gsExport (a function, only in tests) receives the pure helpers. It does nothing at all until the person presses
 * the "Pick a place" button or Alt+Shift+P. No network, no storage.
 *
 * It builds the `gs-place v1` line:
 *   gs-place v1 | page=... | in=... | el=tag "text" | src=file:line | css=a > b > c
 */
var MAX = 80;
var MAX_LINE = 400;
var LANDMARKS = { main: 1, nav: 1, section: 1, form: 1, dialog: 1, header: 1, footer: 1, aside: 1, article: 1 };
var LABELLED = { main: 1, nav: 1, section: 1, form: 1, dialog: 1 };

function cut(s, max) {
  return s.length > max ? s.slice(0, max - 1).replace(/\s+$/, "") + "…" : s;
}
/** A value: `|`, newlines and control characters become a space; whitespace collapses; trimmed; at most 80 characters. */
function clean(v, max) {
  var s = String(v == null ? "" : v).replace(/[|\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
  return cut(s, max == null ? MAX : max);
}
function esc(id) {
  return String(id).replace(/[^\w-]/g, function (c) { return "\\" + c; });
}
function tagOf(el) {
  return el.tagName.toLowerCase();
}
function isHeading(el) {
  return /^h[1-3]$/.test(tagOf(el));
}
function textOf(el) {
  var raw = el.innerText != null ? el.innerText : el.textContent;
  return clean(raw, 1000);
}
function pageOf(loc) {
  var hash = loc.hash && /^#!?\//.test(loc.hash) ? loc.hash : "";
  return clean(loc.pathname + hash);
}
function labelOf(el) {
  var l = el.getAttribute && el.getAttribute("aria-label");
  return l ? clean(l) : "";
}
function landmarkAround(el) {
  for (var a = el.parentElement; a; a = a.parentElement) {
    var t = tagOf(a);
    var role = a.getAttribute("role");
    if ((LABELLED[t] || role === "dialog") && labelOf(a)) return a;
  }
  return null;
}
function headingBefore(el) {
  var all = el.ownerDocument.querySelectorAll("h1,h2,h3");
  var found = null;
  for (var i = 0; i < all.length; i++) {
    var h = all[i];
    if (h === el || el.contains(h)) continue;
    var pos = el.compareDocumentPosition(h);
    // the heading comes before the element, or around it
    if (pos & 2 || pos & 8) found = h;
    else break;
  }
  return found;
}
function inOf(el) {
  var lm = landmarkAround(el);
  var h = headingBefore(el);
  var heading = h ? clean(textOf(h)) : "";
  if (lm && (!h || !lm.contains(h) || !heading)) return labelOf(lm);
  return heading || (lm ? labelOf(lm) : "");
}
function elOf(el) {
  var tag = tagOf(el);
  var text = textOf(el) || labelOf(el) || clean(el.getAttribute("placeholder")) || clean(el.getAttribute("alt")) || clean(el.getAttribute("title"));
  if (!text) return tag;
  text = text.replace(/"/g, "'");
  var room = MAX - tag.length - 3;
  return tag + ' "' + cut(text, room) + '"';
}
function srcOf(el) {
  var s = el.getAttribute("data-gs-src");
  if (!s) return "";
  s = clean(s);
  return /^([\\/]|[A-Za-z]:)/.test(s) ? "" : s;
}
function nth(el) {
  var n = 0;
  var count = 0;
  var p = el.parentElement;
  if (!p) return "";
  for (var c = p.firstElementChild; c; c = c.nextElementSibling) {
    if (c.tagName === el.tagName) {
      count++;
      if (c === el) n = count;
    }
  }
  return count > 1 ? ":nth-of-type(" + n + ")" : "";
}
/** A short CSS path from the nearest element with an id or a landmark, at most 5 steps. */
function cssOf(el) {
  var steps = [];
  for (var a = el; a && a.nodeType === 1; a = a.parentElement) {
    var t = tagOf(a);
    if (t === "body" || t === "html") break;
    if (a.id) {
      steps.unshift("#" + esc(a.id));
      break;
    }
    steps.unshift(t + nth(a));
    if (LANDMARKS[t] && a !== el) break;
  }
  if (!steps.length) steps.push(tagOf(el));
  return clean(steps.slice(-5).join(" > "), 1000);
}
function buildLine(el, loc) {
  loc = loc || window.location;
  var f = [["page", pageOf(loc)], ["in", inOf(el)], ["el", elOf(el)], ["src", srcOf(el)], ["css", cssOf(el)]];
  var lineOf = function (fields) {
    return "gs-place v1 | " + fields.filter(function (x) { return x[1]; }).map(function (x) { return x[0] + "=" + x[1]; }).join(" | ");
  };
  var line = lineOf(f);
  if (line.length > MAX_LINE) {
    f = f.filter(function (x) { return x[0] !== "in"; });
    line = lineOf(f);
  }
  if (line.length > MAX_LINE) {
    var css = f[f.length - 1];
    css[1] = cut(css[1], Math.max(10, css[1].length - (line.length - MAX_LINE)));
    line = lineOf(f);
  }
  return line.length > MAX_LINE ? line.slice(0, MAX_LINE - 1) + "…" : line;
}

if (typeof __gsExport === "function") __gsExport({ buildLine: buildLine, clean: clean, cssOf: cssOf, inOf: inOf, elOf: elOf, srcOf: srcOf, pageOf: pageOf });

(function () {
  if (typeof document === "undefined" || window.__gsPlacePicker) return;
  window.__gsPlacePicker = true;
  var opts = typeof __gsOpts === "object" && __gsOpts ? __gsOpts : {};
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var host = null;
  var root = null;
  var button = null;
  var outline = null;
  var picking = false;
  var toastTimer = 0;

  function make(tag, css, text) {
    var n = document.createElement(tag);
    if (css) n.style.cssText = css;
    if (text) n.textContent = text;
    return n;
  }
  function ensure() {
    if (host) return;
    host = document.createElement("div");
    host.setAttribute("data-gs-place-ui", "");
    host.style.cssText = "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;";
    root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    document.body.appendChild(host);
    var tr = reduce ? "none" : "background-color 120ms, box-shadow 120ms";
    button = make(
      "button",
      "position:fixed;left:12px;bottom:12px;font:600 13px/1 var(--sans, system-ui, sans-serif);padding:9px 12px;cursor:pointer;" +
        "border:1px solid var(--lines, #c9c9c9);border-radius:var(--r-md, 8px);background:var(--surface, #fff);color:var(--ink, #1a1a1a);" +
        "box-shadow:var(--shadow-md, 0 2px 8px rgba(0,0,0,.18));transition:" + tr + ";",
      "Pick a place"
    );
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    button.title = "Point at a spot in this app and copy its place (Alt+Shift+P)";
    button.addEventListener("click", function () { setPicking(!picking); });
    button.addEventListener("focus", function () { button.style.outline = "2px solid var(--accent, #2457d6)"; button.style.outlineOffset = "2px"; });
    button.addEventListener("blur", function () { button.style.outline = "none"; });
    if (opts.button === false) button.style.display = "none";
    outline = make(
      "div",
      "position:fixed;display:none;pointer-events:none;box-sizing:border-box;border:2px solid var(--accent, #2457d6);" +
        "background:rgba(36,87,214,.12);border-radius:2px;z-index:1;"
    );
    root.appendChild(button);
    root.appendChild(outline);
  }
  function setPicking(on) {
    ensure();
    picking = on;
    button.setAttribute("aria-pressed", on ? "true" : "false");
    button.textContent = on ? "Pick a place (Esc to stop)" : "Pick a place";
    if (opts.button === false) button.style.display = on ? "" : "none";
    if (on) {
      document.addEventListener("mousemove", onMove, true);
      document.addEventListener("click", onClick, true);
      document.addEventListener("keydown", onKey, true);
      window.addEventListener("scroll", hideOutline, true);
    } else {
      document.removeEventListener("mousemove", onMove, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", hideOutline, true);
      hideOutline();
    }
  }
  function hideOutline() {
    if (outline) outline.style.display = "none";
  }
  function inUi(t) {
    return !!host && (t === host || host.contains(t));
  }
  function target(e) {
    var t = e.target;
    return t && t.nodeType === 1 ? t : null;
  }
  function onMove(e) {
    var t = target(e);
    if (!t || inUi(t)) return hideOutline();
    var r = t.getBoundingClientRect();
    var st = outline.style;
    st.display = "block";
    st.left = r.left + "px";
    st.top = r.top + "px";
    st.width = r.width + "px";
    st.height = r.height + "px";
  }
  function onKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      setPicking(false);
    }
  }
  function onClick(e) {
    var t = target(e);
    if (!t || inUi(t)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    var line = buildLine(t, window.location);
    setPicking(false);
    copy(line);
  }
  function copy(line) {
    var done = function () { toast("Place copied. Paste it into 'Where in your app?' in GilbApp."); };
    var fail = function () { fallback(line); };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(line).then(done, fail);
      else fail();
    } catch (err) {
      fail();
    }
  }
  function box(css) {
    ensure();
    var old = root.querySelector("[data-gs-box]");
    if (old) old.remove();
    var b = make("div", "position:fixed;left:12px;bottom:60px;max-width:min(560px,calc(100vw - 24px));padding:10px 12px;font:13px/1.4 var(--sans, system-ui, sans-serif);" +
      "background:var(--surface, #fff);color:var(--ink, #1a1a1a);border:1px solid var(--lines, #c9c9c9);border-radius:var(--r-md, 8px);box-shadow:var(--shadow-md, 0 2px 8px rgba(0,0,0,.18));" + (css || ""));
    b.setAttribute("data-gs-box", "");
    root.appendChild(b);
    return b;
  }
  function toast(msg) {
    var b = box("");
    b.setAttribute("role", "status");
    b.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { b.remove(); }, 3000);
  }
  function fallback(line) {
    var b = box("");
    b.setAttribute("role", "dialog");
    b.setAttribute("aria-label", "Copy the place by hand");
    b.appendChild(make("div", "margin-bottom:6px;", "Copy this line by hand (Ctrl/Cmd+C), then paste it into 'Where in your app?' in GilbApp."));
    var ta = make("textarea", "display:block;width:100%;box-sizing:border-box;min-height:70px;font:12px/1.4 ui-monospace, monospace;color:inherit;background:transparent;border:1px solid var(--lines, #c9c9c9);border-radius:4px;");
    ta.readOnly = true;
    ta.value = line;
    var close = make("button", "margin-top:6px;font:inherit;padding:4px 10px;cursor:pointer;", "Close");
    close.type = "button";
    close.addEventListener("click", function () { b.remove(); });
    b.appendChild(ta);
    b.appendChild(close);
    ta.focus();
    ta.select();
  }

  document.addEventListener("keydown", function (e) {
    if (e.altKey && e.shiftKey && (e.code === "KeyP" || e.key === "P" || e.key === "p")) {
      e.preventDefault();
      setPicking(!picking);
    }
  });
  if (opts.button !== false) ensure();
})();
