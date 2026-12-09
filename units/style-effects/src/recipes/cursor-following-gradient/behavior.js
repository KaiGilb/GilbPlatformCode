/* Cursor-following Gradient: the glow of every .se-cursor-following-gradient block inside root follows the pointer. */
export function attach(root) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const onMove = (e) => {
    const el = e.target.closest?.(".se-cursor-following-gradient");
    if (!el || !root.contains(el)) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--se-cursor-following-gradient-x", e.clientX - r.left + "px");
    el.style.setProperty("--se-cursor-following-gradient-y", e.clientY - r.top + "px");
    el.classList.add("se-cursor-following-gradient--on");
  };
  const onOut = (e) => {
    const el = e.target.closest?.(".se-cursor-following-gradient");
    if (el && !el.contains(e.relatedTarget)) el.classList.remove("se-cursor-following-gradient--on");
  };
  root.addEventListener("pointermove", onMove);
  root.addEventListener("pointerout", onOut);
  return () => {
    root.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerout", onOut);
    root.querySelectorAll(".se-cursor-following-gradient--on").forEach((el) => el.classList.remove("se-cursor-following-gradient--on"));
  };
}
