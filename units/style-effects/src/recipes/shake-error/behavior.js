// Shake On Error: a field that turns invalid (the "invalid" event, or aria-invalid set to "true") gets the class that shakes it once.
// Under reduced motion it does nothing; the outline and your error text still show.
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const CLS = "se-shake-error--shake";

/**
 * @param {Element} root the form (or any block) that has the class se-shake-error
 * @returns {() => void} detach
 */
export function attach(root) {
  if (reduced()) return () => {};
  const shaken = new Set();
  const shake = (el) => {
    if (!(el instanceof HTMLElement)) return;
    el.classList.remove(CLS);
    void el.offsetWidth;
    el.classList.add(CLS);
    shaken.add(el);
  };
  const onInvalid = (e) => shake(e.target);
  const onEnd = (e) => {
    if (e.target instanceof HTMLElement) e.target.classList.remove(CLS);
  };
  const watcher = new MutationObserver((records) => {
    for (const r of records) if (r.target.getAttribute("aria-invalid") === "true") shake(r.target);
  });
  root.addEventListener("invalid", onInvalid, true);
  root.addEventListener("animationend", onEnd);
  watcher.observe(root, { attributes: true, attributeFilter: ["aria-invalid"], subtree: true });
  return () => {
    root.removeEventListener("invalid", onInvalid, true);
    root.removeEventListener("animationend", onEnd);
    watcher.disconnect();
    for (const el of shaken) el.classList.remove(CLS);
    shaken.clear();
  };
}
