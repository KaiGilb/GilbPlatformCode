/* Bottom sheet behavior: opens and closes the panel, returns focus to the opener, closes on Escape or a click on the scrim,
   and keeps Tab inside the open panel. Markup and attributes: see README.md. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) root.setAttribute("data-se-still", ""); // no slide, no fade: the panel simply appears
  const panel = () => root.querySelector(".se-bottom-sheet__panel");
  const isOpen = () => root.hasAttribute("data-open");
  let back = null;
  const tabbables = () => [...panel().querySelectorAll('a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter((el) => !el.closest("[hidden]"));
  const open = (from) => {
    back = from || document.activeElement;
    root.setAttribute("data-open", "");
    (tabbables()[0] || panel()).focus({ preventScroll: true });
  };
  const close = () => {
    if (!isOpen()) return;
    root.removeAttribute("data-open");
    if (back && back.focus) back.focus({ preventScroll: true });
    back = null;
  };
  const onClick = (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    const opener = t.closest("[data-se-open]");
    if (opener && root.contains(opener)) return open(opener);
    if (t.closest("[data-se-close]") || t.classList.contains("se-bottom-sheet__scrim")) close();
  };
  const onKey = (e) => {
    if (!isOpen()) return;
    if (e.key === "Escape") { e.stopPropagation(); close(); return; }
    if (e.key !== "Tab") return;
    const list = tabbables();
    if (!list.length) { e.preventDefault(); return; }
    const first = list[0], last = list[list.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  root.addEventListener("click", onClick);
  root.addEventListener("keydown", onKey);
  return () => {
    root.removeEventListener("click", onClick);
    root.removeEventListener("keydown", onKey);
    root.removeAttribute("data-se-still");
    root.removeAttribute("data-open");
  };
}
