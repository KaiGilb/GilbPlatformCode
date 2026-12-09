/* Magnetic Button: the buttons with class se-magnetic-button inside root lean toward the pointer when it is near. */
export function attach(root, options = {}) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const radius = options.radius ?? 90; // px around the button where the pull starts
  const pull = options.pull ?? 0.3; // how far the button follows (0 to 1)
  const buttons = () => Array.from(root.querySelectorAll(".se-magnetic-button"));
  const set = (b, dx, dy) => {
    b.style.setProperty("--se-magnetic-button-dx", dx + "px");
    b.style.setProperty("--se-magnetic-button-dy", dy + "px");
  };
  const onMove = (e) => {
    for (const b of buttons()) {
      const r = b.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const near = Math.hypot(dx, dy) < radius + Math.max(r.width, r.height) / 2;
      set(b, near ? dx * pull : 0, near ? dy * pull : 0);
    }
  };
  const reset = () => buttons().forEach((b) => set(b, 0, 0));
  root.addEventListener("pointermove", onMove);
  root.addEventListener("pointerleave", reset);
  return () => {
    root.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerleave", reset);
    reset();
  };
}
