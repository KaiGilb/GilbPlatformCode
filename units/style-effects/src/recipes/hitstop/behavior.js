/**
 * Hitstop: a very short freeze when a button is clicked. Running CSS animations inside `root` pause for `options.ms`
 * (default 100) and the button gets a small press.
 * @param {Element} root the element that has the class se-hitstop
 * @param {{ selector?: string, ms?: number }} [options]
 * @returns {() => void} detach
 */
export function attach(root, options = {}) {
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const selector = options.selector ?? "button, [data-se-hit]";
  const ms = Math.max(30, Math.min(options.ms ?? 100, 250));
  let timer = 0;
  let hit = null;
  const end = () => {
    root.classList.remove("se-hitstop--frozen");
    if (hit) hit.classList.remove("se-hitstop--hit");
    hit = null;
    timer = 0;
  };
  const onClick = (e) => {
    const el = e.target instanceof Element ? e.target.closest(selector) : null;
    if (!el || !root.contains(el)) return;
    clearTimeout(timer);
    if (hit) hit.classList.remove("se-hitstop--hit");
    hit = el;
    root.classList.add("se-hitstop--frozen");
    el.classList.add("se-hitstop--hit");
    timer = setTimeout(end, ms);
  };
  root.addEventListener("click", onClick);
  return () => {
    root.removeEventListener("click", onClick);
    clearTimeout(timer);
    end();
  };
}
