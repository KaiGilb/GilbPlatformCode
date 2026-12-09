/* Ripple Effect: a wave grows from the point of a press on any .se-ripple element inside root. */
export function attach(root) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const onDown = (e) => {
    const el = e.target.closest?.(".se-ripple");
    if (!el || !root.contains(el)) return;
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height, 1) * 2;
    const wave = document.createElement("span");
    wave.className = "se-ripple__wave";
    wave.setAttribute("aria-hidden", "true");
    wave.style.width = wave.style.height = size + "px";
    wave.style.left = e.clientX - r.left - size / 2 + "px";
    wave.style.top = e.clientY - r.top - size / 2 + "px";
    wave.addEventListener("animationend", () => wave.remove(), { once: true });
    el.append(wave);
  };
  root.addEventListener("pointerdown", onDown);
  return () => {
    root.removeEventListener("pointerdown", onDown);
    root.querySelectorAll(".se-ripple__wave").forEach((w) => w.remove());
  };
}
