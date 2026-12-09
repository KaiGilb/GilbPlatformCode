// Spotlight Effect: while the pointer moves over the group, each .se-spotlight card gets the pointer position
// as --se-spotlight-x and --se-spotlight-y. Under reduced motion it does nothing and the light rests at the top.
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function attach(root, options = {}) {
  if (reduced()) return () => {};
  const selector = options.selector || ".se-spotlight";
  const cards = () => [...root.querySelectorAll(selector), ...(root.matches(selector) ? [root] : [])];
  const onMove = (e) => {
    for (const el of cards()) {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--se-spotlight-x", `${e.clientX - r.left}px`);
      el.style.setProperty("--se-spotlight-y", `${e.clientY - r.top}px`);
    }
  };
  const reset = () => {
    for (const el of cards()) {
      el.style.removeProperty("--se-spotlight-x");
      el.style.removeProperty("--se-spotlight-y");
    }
  };
  root.addEventListener("pointermove", onMove);
  root.addEventListener("pointerleave", reset);
  return () => {
    root.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerleave", reset);
    reset();
  };
}
