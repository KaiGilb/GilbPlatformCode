/**
 * Impact Frame: one short flash of strong contrast over `root`. It starts on a click on `options.selector`
 * (default "[data-se-impact]"), or when your code dispatches an "se-impact" event on `root`. At most one flash a second.
 * @param {Element} root the element that has the class se-impact-frame (or document.body)
 * @param {{ selector?: string }} [options]
 * @returns {() => void} detach
 */
export function attach(root, options = {}) {
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const selector = options.selector ?? "[data-se-impact]";
  let last = -Infinity;
  let timer = 0;
  const off = () => {
    root.classList.remove("se-impact-frame--flash");
    timer = 0;
  };
  const flash = () => {
    const now = Date.now();
    if (now - last < 1000) return;
    last = now;
    clearTimeout(timer);
    root.classList.remove("se-impact-frame--flash");
    void root.offsetWidth;
    root.classList.add("se-impact-frame--flash");
    timer = setTimeout(off, 200);
  };
  const onClick = (e) => {
    const el = e.target instanceof Element ? e.target.closest(selector) : null;
    if (el && root.contains(el)) flash();
  };
  root.addEventListener("click", onClick);
  root.addEventListener("se-impact", flash);
  return () => {
    root.removeEventListener("click", onClick);
    root.removeEventListener("se-impact", flash);
    clearTimeout(timer);
    off();
  };
}
