/* Coyote Time behavior: when a .se-coyote-time button turns off (disabled or aria-disabled) because a moment has passed,
   a click that comes within the grace time (default 150ms) still counts: the button gets one "se-coyote-late" event
   and then a normal click(). Without script the CSS hit area (a few pixels wider than the look) still helps. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) root.setAttribute("data-se-still", ""); // nothing here animates; the grace is about time, not motion
  const grace = options.grace || 150;
  const until = new WeakMap();
  const off = (el) => el.disabled === true || el.getAttribute("aria-disabled") === "true";
  const mo = new MutationObserver((list) => {
    for (const m of list) {
      const el = m.target;
      if (el.nodeType === 1 && el.classList.contains("se-coyote-time") && off(el)) {
        until.set(el, performance.now() + grace);
        el.setAttribute("data-se-grace", "");
        setTimeout(() => el.removeAttribute("data-se-grace"), grace);
      }
    }
  });
  const onDown = (e) => {
    const el = e.target.closest && e.target.closest(".se-coyote-time");
    if (!el || !off(el) || !((until.get(el) || 0) > performance.now())) return;
    until.delete(el);
    el.removeAttribute("data-se-grace");
    el.dispatchEvent(new CustomEvent("se-coyote-late", { bubbles: true }));
  };
  mo.observe(root, { subtree: true, attributes: true, attributeFilter: ["disabled", "aria-disabled"] });
  root.addEventListener("pointerdown", onDown);
  return () => {
    mo.disconnect();
    root.removeEventListener("pointerdown", onDown);
    root.removeAttribute("data-se-still");
  };
}
