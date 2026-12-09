/* Copy Feedback: a click on a .se-copy-feedback button copies its text and shows the "copied" state for a moment.
   attach(parent, { write, hold }) : write(text) -> Promise (default: the browser clipboard), hold in ms (default: the --se-copy-feedback-hold choice). Returns detach. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const doc = root.ownerDocument;
  const timers = new Map();
  const live = doc.createElement("span");
  live.className = "se-copy-feedback__live";
  live.setAttribute("role", "status");
  root.appendChild(live);
  const holdFor = (btn) => {
    if (options.hold) return options.hold;
    const v = (getComputedStyle(btn).getPropertyValue("--se-copy-feedback-held") || "2s").trim();
    const n = parseFloat(v) || 2;
    return v.endsWith("ms") ? n : n * 1000;
  };
  const write = options.write ?? ((t) => navigator.clipboard.writeText(t));
  const onClick = (e) => {
    const btn = e.target instanceof Element ? e.target.closest(".se-copy-feedback") : null;
    if (!btn || !root.contains(btn)) return;
    const from = btn.getAttribute("data-se-copy-from");
    const text = from ? (doc.querySelector(from)?.textContent ?? "") : (btn.getAttribute("data-se-copy") ?? "");
    Promise.resolve()
      .then(() => write(text.trim()))
      .then(() => {
        btn.setAttribute("data-se-state", "copied");
        live.textContent = "Copied";
        clearTimeout(timers.get(btn));
        timers.set(btn, setTimeout(() => {
          btn.removeAttribute("data-se-state");
          live.textContent = "";
          timers.delete(btn);
        }, holdFor(btn)));
      })
      .catch(() => { live.textContent = "Could not copy"; });
  };
  if (reduce) root.setAttribute("data-se-calm", "");
  root.addEventListener("click", onClick);
  return () => {
    root.removeEventListener("click", onClick);
    for (const [btn, t] of timers) { clearTimeout(t); btn.removeAttribute("data-se-state"); }
    timers.clear();
    root.removeAttribute("data-se-calm");
    live.remove();
  };
}
