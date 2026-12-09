// Typewriter Effect: types the element's text one letter at a time. Screen readers get the full text at once.
// Under reduced motion it does nothing, so the full text stays as it is.
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function attach(root, options = {}) {
  const full = root.textContent || "";
  if (reduced() || !full) return () => {};
  const speed = Number(options.speed) || parseFloat(getComputedStyle(root).getPropertyValue("--se-typewriter-speed")) || 50;
  const saved = [...root.childNodes];
  const sr = document.createElement("span");
  sr.className = "se-typewriter__sr";
  sr.textContent = full;
  const text = document.createElement("span");
  text.className = "se-typewriter__text";
  text.setAttribute("aria-hidden", "true");
  root.replaceChildren(sr, text);
  let n = 0;
  let timer = 0;
  const step = () => {
    n += 1;
    text.textContent = full.slice(0, n);
    if (n < full.length) timer = setTimeout(step, speed);
  };
  timer = setTimeout(step, speed);
  return () => {
    clearTimeout(timer);
    root.replaceChildren(...saved);
  };
}
