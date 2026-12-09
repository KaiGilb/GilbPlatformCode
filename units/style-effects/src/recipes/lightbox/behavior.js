/* Lightbox behavior: opens and closes the panel, returns focus to the opener, closes on Escape or a click on the scrim,
   and keeps Tab inside the open panel. Markup and attributes: see README.md. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) root.setAttribute("data-se-still", ""); // no slide, no fade: the panel simply appears
  const panel = () => root.querySelector(".se-lightbox__panel");
  const isOpen = () => root.hasAttribute("data-open");
  let back = null;
  let at = 0;
  const slides = () => [...root.querySelectorAll(".se-lightbox__slide")];
  const count = root.querySelector(".se-lightbox__count");
  const tabbables = () => [...panel().querySelectorAll('a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter((el) => !el.closest("[hidden]"));
  const open = (from) => {
    back = from || document.activeElement;
    show(Number(from && from.getAttribute("data-se-open")) || 0);
    root.setAttribute("data-open", "");
    (tabbables()[0] || panel()).focus({ preventScroll: true });
  };
  const close = () => {
    if (!isOpen()) return;
    root.removeAttribute("data-open");
    if (back && back.focus) back.focus({ preventScroll: true });
    back = null;
  };
  const show = (i) => {
    const list = slides();
    if (!list.length) return;
    at = (i + list.length) % list.length;
    list.forEach((el, n) => { el.hidden = n !== at; });
    if (count) count.textContent = (at + 1) + " / " + list.length;
  };
  const onClick = (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    const opener = t.closest("[data-se-open]");
    if (opener && root.contains(opener)) return open(opener);
    if (t.closest("[data-se-close]") || t.classList.contains("se-lightbox__scrim")) close();
    if (t.closest("[data-se-prev]")) show(at - 1);
    if (t.closest("[data-se-next]")) show(at + 1);
  };
  const onKey = (e) => {
    if (!isOpen()) return;
    if (e.key === "Escape") { e.stopPropagation(); close(); return; }
    if (e.key === "ArrowLeft") { show(at - 1); return; }
    if (e.key === "ArrowRight") { show(at + 1); return; }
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
