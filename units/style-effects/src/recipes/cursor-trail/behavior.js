/* Cursor Trail: a chain of dots that follows the pointer with a little delay, inside root. */
export function attach(root, options = {}) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const layer = document.createElement("div");
  layer.className = "se-cursor-trail__layer";
  layer.setAttribute("aria-hidden", "true");
  const n = options.count ?? 8;
  const dots = Array.from({ length: n }, (_, i) => {
    const el = document.createElement("span");
    el.className = "se-cursor-trail__dot";
    el.style.setProperty("--se-cursor-trail-i", String(i / n));
    layer.append(el);
    return { el, x: 0, y: 0 };
  });
  layer.style.opacity = "0";
  root.append(layer);
  let tx = 0;
  let ty = 0;
  let frame = 0;
  const tick = () => {
    let px = tx;
    let py = ty;
    for (const d of dots) {
      d.x += (px - d.x) * 0.35;
      d.y += (py - d.y) * 0.35;
      d.el.style.transform = "translate(" + d.x + "px," + d.y + "px)";
      px = d.x;
      py = d.y;
    }
    frame = requestAnimationFrame(tick);
  };
  const onMove = (e) => {
    const r = root.getBoundingClientRect();
    tx = e.clientX - r.left;
    ty = e.clientY - r.top;
    if (!frame) {
      for (const d of dots) { d.x = tx; d.y = ty; }
      layer.style.opacity = "1";
      frame = requestAnimationFrame(tick);
    }
  };
  const onLeave = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    layer.style.opacity = "0";
  };
  root.addEventListener("pointermove", onMove);
  root.addEventListener("pointerleave", onLeave);
  return () => {
    root.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerleave", onLeave);
    cancelAnimationFrame(frame);
    layer.remove();
  };
}
