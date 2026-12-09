// Count-up Animation: each [data-count] number counts up from 0 when it scrolls into view. Screen readers get the final number.
// Under reduced motion it does nothing, so the final number stays as it is.
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function attach(root, options = {}) {
  if (reduced()) return () => {};
  const duration = Number(options.duration) || 1200;
  const items = [...root.querySelectorAll("[data-count]"), ...(root.matches("[data-count]") ? [root] : [])];
  const timers = new Set();
  const watchers = [];
  const undo = [];
  for (const el of items) {
    const original = el.textContent || "";
    const target = Number(el.getAttribute("data-count"));
    const at = original.search(/\d/);
    if (!Number.isFinite(target) || at < 0) continue;
    const pre = original.slice(0, at);
    const post = original.slice(original.search(/\d(?!.*\d)/) + 1);
    const grouped = /\d[,.  ]\d{3}/.test(original);
    const sr = document.createElement("span");
    sr.className = "se-count-up__sr";
    sr.textContent = original;
    const live = document.createElement("span");
    live.setAttribute("aria-hidden", "true");
    live.textContent = pre + "0" + post;
    el.replaceChildren(sr, live);
    undo.push(() => {
      el.textContent = original;
    });
    const start = () => {
      const t0 = Date.now();
      const timer = setInterval(() => {
        const p = Math.min(1, (Date.now() - t0) / duration);
        const v = Math.round(target * (1 - Math.pow(1 - p, 3)));
        live.textContent = pre + (grouped ? v.toLocaleString() : String(v)) + post;
        if (p >= 1) {
          clearInterval(timer);
          timers.delete(timer);
        }
      }, 30);
      timers.add(timer);
    };
    if (typeof IntersectionObserver === "function") {
      const io = new IntersectionObserver((entries) => {
        if (entries.some((x) => x.isIntersecting)) {
          io.disconnect();
          start();
        }
      });
      io.observe(el);
      watchers.push(io);
    } else {
      start();
    }
  }
  return () => {
    for (const io of watchers) io.disconnect();
    for (const t of timers) clearInterval(t);
    timers.clear();
    for (const u of undo) u();
  };
}
