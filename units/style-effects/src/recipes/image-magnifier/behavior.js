/* Image Magnifier: a round lens shows a zoomed copy of what is under the pointer. Works on a picture or any block. */
export function attach(root, options = {}) {
  const zoom = options.zoom ?? 2;
  const half = 48; // half of the lens width in style.css
  const lens = document.createElement("div");
  lens.className = "se-image-magnifier__lens";
  lens.setAttribute("aria-hidden", "true");
  const inner = document.createElement("div");
  inner.className = "se-image-magnifier__inner";
  for (const n of Array.from(root.childNodes)) inner.append(n.cloneNode(true));
  inner.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  lens.append(inner);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) lens.style.transition = "none";
  root.append(lens);
  const onMove = (e) => {
    const r = root.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    inner.style.width = r.width + "px";
    inner.style.height = r.height + "px";
    lens.style.transform = "translate(" + x + "px," + y + "px)";
    inner.style.transform = "translate(" + (half - x * zoom) + "px," + (half - y * zoom) + "px) scale(" + zoom + ")";
    root.classList.add("se-image-magnifier--on");
  };
  const onLeave = () => root.classList.remove("se-image-magnifier--on");
  root.addEventListener("pointermove", onMove);
  root.addEventListener("pointerleave", onLeave);
  return () => {
    root.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerleave", onLeave);
    root.classList.remove("se-image-magnifier--on");
    lens.remove();
  };
}
