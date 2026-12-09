/* Pull to Refresh: pulling the list down while it is at the top (touch or mouse) calls options.onRefresh(), which may return a promise.
   Wrap the list's content in .se-pull-to-refresh__body and add an empty .se-pull-to-refresh__spinner next to it. */
export function attach(root, options = {}) {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches; // the CSS stops the easing and the spin; the refresh still works
  if (calm) root.classList.add("se-pull-to-refresh--calm");
  const limit = options.limit ?? 64; // px of pull that starts a refresh
  let startY = null;
  let pull = 0;
  let loading = false;
  const show = (px) => {
    pull = px;
    root.style.setProperty("--se-pull-to-refresh-pull", px + "px");
    root.style.setProperty("--se-pull-to-refresh-ratio", String(Math.min(1, px / limit)));
  };
  const y = (e) => e.touches?.[0]?.clientY ?? e.clientY;
  const onStart = (e) => {
    if (!loading && root.scrollTop <= 0) startY = y(e);
  };
  const onMove = (e) => {
    if (startY === null) return;
    const d = y(e) - startY;
    if (d <= 0) return show(0);
    root.classList.add("se-pull-to-refresh--pulling");
    if (e.cancelable) e.preventDefault();
    show(Math.min(limit * 1.5, d * 0.5)); // a pull feels heavier the further it goes
  };
  const onEnd = async () => {
    if (startY === null) return;
    startY = null;
    root.classList.remove("se-pull-to-refresh--pulling");
    if (pull < limit) return show(0);
    loading = true;
    root.classList.add("se-pull-to-refresh--loading");
    show(limit * 0.75);
    try {
      await options.onRefresh?.();
    } finally {
      loading = false;
      root.classList.remove("se-pull-to-refresh--loading");
      show(0);
    }
  };
  const ev = [
    ["touchstart", onStart, { passive: true }],
    ["touchmove", onMove, { passive: false }],
    ["touchend", onEnd],
    ["touchcancel", onEnd],
    ["mousedown", onStart],
    ["mousemove", onMove],
    ["mouseup", onEnd],
    ["mouseleave", onEnd],
  ];
  for (const [t, f, o] of ev) root.addEventListener(t, f, o);
  return () => {
    for (const [t, f, o] of ev) root.removeEventListener(t, f, o);
    root.classList.remove("se-pull-to-refresh--pulling", "se-pull-to-refresh--loading", "se-pull-to-refresh--calm");
    root.style.removeProperty("--se-pull-to-refresh-pull");
    root.style.removeProperty("--se-pull-to-refresh-ratio");
  };
}
