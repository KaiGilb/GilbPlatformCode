/* Rubber Banding behavior: when the scroller is at its top or bottom and the person keeps pulling (wheel, trackpad or touch),
   the content stretches a little, with growing resistance, and springs back on release. Honours reduced motion by doing nothing. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) return () => {};
  const max = options.max || 60;
  let pull = 0, y0 = 0, idle = 0;
  const set = (v) => {
    pull = Math.max(-max, Math.min(max, v));
    root.style.setProperty("--se-rubber-banding-pull", pull + "px");
    if (pull) root.setAttribute("data-pulling", ""); else root.removeAttribute("data-pulling");
  };
  const release = () => { clearTimeout(idle); root.removeAttribute("data-pulling"); root.style.setProperty("--se-rubber-banding-pull", "0px"); pull = 0; };
  const atTop = () => root.scrollTop <= 0;
  const atEnd = () => root.scrollTop + root.clientHeight >= root.scrollHeight - 1;
  const onWheel = (e) => {
    if ((e.deltaY < 0 && atTop()) || (e.deltaY > 0 && atEnd())) {
      set(pull - e.deltaY * 0.25 * (1 - Math.abs(pull) / max));
      clearTimeout(idle);
      idle = setTimeout(release, 120);
    }
  };
  const onStart = (e) => { y0 = e.touches[0].clientY; };
  const onMove = (e) => {
    const d = e.touches[0].clientY - y0;
    if ((d > 0 && atTop()) || (d < 0 && atEnd())) set(d * 0.4 * (1 - Math.abs(pull) / max));
    else if (pull) release();
  };
  root.addEventListener("wheel", onWheel, { passive: true });
  root.addEventListener("touchstart", onStart, { passive: true });
  root.addEventListener("touchmove", onMove, { passive: true });
  root.addEventListener("touchend", release);
  root.addEventListener("touchcancel", release);
  return () => {
    clearTimeout(idle);
    root.removeEventListener("wheel", onWheel);
    root.removeEventListener("touchstart", onStart);
    root.removeEventListener("touchmove", onMove);
    root.removeEventListener("touchend", release);
    root.removeEventListener("touchcancel", release);
    root.style.removeProperty("--se-rubber-banding-pull");
    root.removeAttribute("data-pulling");
  };
}
