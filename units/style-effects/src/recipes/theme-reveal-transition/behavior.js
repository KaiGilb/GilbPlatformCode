// Theme Reveal: a click on the toggle runs the theme change inside a view transition. The new theme wipes out from the button
// (circle or diagonal) or fades in. Under reduced motion, or where view transitions are missing, the theme just switches.
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const flip = () => {
  const html = document.documentElement;
  html.setAttribute("data-theme", html.getAttribute("data-theme") === "dark" ? "light" : "dark");
};

/**
 * @param {Element} root the element that has the class se-theme-reveal-transition
 * @param {{ toggle?: string, apply?: () => void }} [options] toggle: selector of the button; apply: switches the theme (default: flips data-theme on <html>)
 * @returns {() => void} detach
 */
export function attach(root, options = {}) {
  const sel = options.toggle ?? ".se-theme-reveal-transition__toggle";
  const apply = options.apply ?? flip;
  const html = document.documentElement;
  const classes = ["se-theme-reveal-transition--wipe", "se-theme-reveal-transition--fade"];
  const tidy = () => {
    html.classList.remove(...classes);
    html.style.removeProperty("--se-theme-reveal-transition-time");
  };
  const onClick = (e) => {
    const btn = e.target instanceof Element ? e.target.closest(sel) : null;
    if (!btn || !root.contains(btn)) return;
    if (reduced() || typeof document.startViewTransition !== "function") return void apply();
    const cs = getComputedStyle(root);
    const shape = cs.getPropertyValue("--se-theme-reveal-transition-now").trim() || "circle";
    const raw = cs.getPropertyValue("--se-theme-reveal-transition-time").trim();
    const ms = (parseFloat(raw) || 500) * (raw.endsWith("ms") || !raw.endsWith("s") ? 1 : 1000);
    const wipe = shape !== "fade";
    const box = btn.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    html.classList.add(classes[wipe ? 0 : 1]);
    html.style.setProperty("--se-theme-reveal-transition-time", `${ms}ms`);
    const t = document.startViewTransition(apply);
    t.ready
      .then(() => {
        if (!wipe) return;
        const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
        const circle = shape === "circle";
        html.animate(
          { clipPath: circle ? [`circle(0px at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] : ["polygon(0 0, 0 0, 0 0)", "polygon(0 0, 220% 0, 0 220%)"] },
          { duration: ms, easing: "ease-in-out", pseudoElement: "::view-transition-new(root)" },
        );
      })
      .catch(() => {});
    t.finished.then(tidy, tidy);
  };
  root.addEventListener("click", onClick);
  return () => {
    root.removeEventListener("click", onClick);
    tidy();
  };
}
