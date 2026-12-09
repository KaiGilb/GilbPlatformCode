/**
 * Confetti: a short burst of paper bits next to an element. It starts on a click on `options.selector` (default
 * "[data-se-confetti]"), or when your code dispatches a "se-confetti" event on an element inside `root`.
 * @param {Element} root the element that has the class se-confetti
 * @param {{ selector?: string, count?: number }} [options]
 * @returns {() => void} detach
 */
export function attach(root, options = {}) {
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const selector = options.selector ?? "[data-se-confetti]";
  const count = Math.max(4, Math.min(options.count ?? 28, 60));
  const bursts = new Map();
  const burst = (from) => {
    if (!from || bursts.size >= 4) return;
    const r = root.getBoundingClientRect();
    const b = from.getBoundingClientRect();
    const layer = document.createElement("span");
    layer.className = "se-confetti__burst";
    layer.setAttribute("aria-hidden", "true");
    layer.style.left = `${b.left + b.width / 2 - r.left + root.scrollLeft}px`;
    layer.style.top = `${b.top + b.height / 2 - r.top + root.scrollTop}px`;
    for (let i = 0; i < count; i++) {
      const bit = document.createElement("span");
      bit.className = `se-confetti__bit se-confetti__bit--${i % 4}`;
      bit.style.setProperty("--se-confetti-dx", `${Math.round((Math.random() - 0.5) * 240)}px`);
      bit.style.setProperty("--se-confetti-dy", `${-Math.round(50 + Math.random() * 100)}px`);
      bit.style.setProperty("--se-confetti-rot", `${Math.round((Math.random() - 0.5) * 720)}deg`);
      bit.style.animationDelay = `${Math.round(Math.random() * 90)}ms`;
      layer.appendChild(bit);
    }
    root.appendChild(layer);
    bursts.set(layer, setTimeout(() => {
      layer.remove();
      bursts.delete(layer);
    }, 1400));
  };
  const onClick = (e) => {
    const hit = e.target instanceof Element ? e.target.closest(selector) : null;
    if (hit && root.contains(hit)) burst(hit);
  };
  const onEvent = (e) => burst(e.target instanceof Element ? e.target : root);
  root.addEventListener("click", onClick);
  root.addEventListener("se-confetti", onEvent);
  return () => {
    root.removeEventListener("click", onClick);
    root.removeEventListener("se-confetti", onEvent);
    for (const [layer, t] of bursts) {
      clearTimeout(t);
      layer.remove();
    }
    bursts.clear();
  };
}
