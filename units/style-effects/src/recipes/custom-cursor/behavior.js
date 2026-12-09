/* Custom Cursor: a ring follows the pointer inside root and grows over links and buttons. Text fields keep the real pointer. */
export function attach(root) {
  const ring = document.createElement("div");
  ring.className = "se-custom-cursor__ring";
  ring.setAttribute("aria-hidden", "true");
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) ring.style.transition = "none"; // follow the pointer with no easing or growing
  root.append(ring);
  const onMove = (e) => {
    const r = root.getBoundingClientRect();
    ring.style.transform = "translate(" + (e.clientX - r.left) + "px," + (e.clientY - r.top) + "px)";
    root.classList.add("se-custom-cursor--on");
    ring.classList.toggle("se-custom-cursor__ring--big", !!e.target.closest?.("a, button, [role='button'], [data-cursor]"));
  };
  const onLeave = () => root.classList.remove("se-custom-cursor--on");
  root.addEventListener("pointermove", onMove);
  root.addEventListener("pointerleave", onLeave);
  return () => {
    root.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerleave", onLeave);
    root.classList.remove("se-custom-cursor--on");
    ring.remove();
  };
}
