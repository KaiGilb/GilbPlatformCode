/* 3D Tilt: a card with class se-3d-tilt inside root tilts toward the pointer and settles back when it leaves. */
export function attach(root) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const set = (el, x, y) => {
    el.style.setProperty("--se-3d-tilt-x", String(x));
    el.style.setProperty("--se-3d-tilt-y", String(y));
  };
  const onMove = (e) => {
    const el = e.target.closest?.(".se-3d-tilt");
    if (!el || !root.contains(el)) return;
    const r = el.getBoundingClientRect();
    const clamp = (v) => Math.max(-1, Math.min(1, v));
    set(el, clamp(((e.clientX - r.left) / (r.width || 1)) * 2 - 1), clamp(((e.clientY - r.top) / (r.height || 1)) * 2 - 1));
  };
  const onOut = (e) => {
    const el = e.target.closest?.(".se-3d-tilt");
    if (el && !el.contains(e.relatedTarget)) set(el, 0, 0);
  };
  root.addEventListener("pointermove", onMove);
  root.addEventListener("pointerout", onOut);
  return () => {
    root.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerout", onOut);
    root.querySelectorAll(".se-3d-tilt").forEach((el) => set(el, 0, 0));
  };
}
