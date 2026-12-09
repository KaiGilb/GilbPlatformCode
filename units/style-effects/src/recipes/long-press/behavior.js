/* Long Press behavior: hold the button (pointer, or Space or Enter) for the hold time. The ring fills while held
   (CSS, data-holding). When it is full the button gets data-done and sends "se-long-press". Let go early to cancel.
   The hold time is --se-long-press-hold (default 700ms) or options.hold in ms. Reduced motion: same time, no sweep. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) root.setAttribute("data-se-still", ""); // a steady ring instead of the sweep (CSS)
  let timer = 0;
  const hold = () => {
    const n = parseFloat(options.hold || (typeof getComputedStyle === "function" ? getComputedStyle(root).getPropertyValue("--se-long-press-hold") : ""));
    return n > 0 ? n : 700;
  };
  const start = () => {
    if (timer) return;
    root.removeAttribute("data-done");
    root.setAttribute("data-holding", "");
    timer = setTimeout(() => {
      timer = 0;
      root.removeAttribute("data-holding");
      root.setAttribute("data-done", "");
      root.dispatchEvent(new CustomEvent("se-long-press"));
    }, hold());
  };
  const cancel = () => {
    clearTimeout(timer);
    timer = 0;
    root.removeAttribute("data-holding");
  };
  const onKeyDown = (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); start(); } };
  const onKeyUp = (e) => { if (e.key === " " || e.key === "Enter") cancel(); };
  const noMenu = (e) => e.preventDefault();
  root.addEventListener("pointerdown", start);
  root.addEventListener("pointerup", cancel);
  root.addEventListener("pointerleave", cancel);
  root.addEventListener("pointercancel", cancel);
  root.addEventListener("keydown", onKeyDown);
  root.addEventListener("keyup", onKeyUp);
  root.addEventListener("blur", cancel);
  root.addEventListener("contextmenu", noMenu);
  return () => {
    cancel();
    for (const [n, f] of [["pointerdown", start], ["pointerup", cancel], ["pointerleave", cancel], ["pointercancel", cancel], ["keydown", onKeyDown], ["keyup", onKeyUp], ["blur", cancel], ["contextmenu", noMenu]]) root.removeEventListener(n, f);
    root.removeAttribute("data-se-still");
    root.removeAttribute("data-done");
  };
}
