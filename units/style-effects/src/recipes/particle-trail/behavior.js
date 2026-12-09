/* Particle Trail: small sparks fall from the pointer as it moves inside root. */
export function attach(root, options = {}) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const max = options.max ?? 30;
  const layer = document.createElement("div");
  layer.className = "se-particle-trail__layer";
  layer.setAttribute("aria-hidden", "true");
  root.append(layer);
  let last = 0;
  const onMove = (e) => {
    if (e.timeStamp - last < 30 || layer.childElementCount >= max) return;
    last = e.timeStamp;
    const r = root.getBoundingClientRect();
    const dot = document.createElement("span");
    dot.className = "se-particle-trail__dot";
    dot.style.left = e.clientX - r.left + "px";
    dot.style.top = e.clientY - r.top + "px";
    dot.style.setProperty("--se-particle-trail-dx", (Math.random() * 30 - 15).toFixed(1) + "px");
    dot.style.setProperty("--se-particle-trail-dy", (20 + Math.random() * 30).toFixed(1) + "px");
    dot.addEventListener("animationend", () => dot.remove(), { once: true });
    layer.append(dot);
  };
  root.addEventListener("pointermove", onMove);
  return () => {
    root.removeEventListener("pointermove", onMove);
    layer.remove();
  };
}
