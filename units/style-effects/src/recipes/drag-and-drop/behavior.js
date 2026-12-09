/* Drag and Drop behavior: reorder the items of a list. Mouse: drag an item over another. Keyboard: Space grabs,
   Up and Down move it, Space or Enter drops, Escape puts it back. A "se-reorder" event is sent after each drop. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) root.setAttribute("data-se-still", ""); // the lift effect is not animated
  const items = () => [...root.querySelectorAll(".se-drag-and-drop__item")];
  const status = root.querySelector(".se-drag-and-drop__status");
  const say = (t) => { if (status) status.textContent = t; };
  let held = null, from = -1, drag = null;
  const place = (el) => items().indexOf(el) + 1 + " of " + items().length;
  const sync = () => items().forEach((el) => { el.draggable = true; if (!el.hasAttribute("tabindex")) el.tabIndex = 0; });
  const drop = (ok) => {
    if (!held) return;
    const el = held;
    held = null;
    el.removeAttribute("data-grabbed");
    if (!ok) root.insertBefore(el, items()[from] || null);
    say(ok ? "Dropped, position " + place(el) : "Cancelled");
    if (ok) root.dispatchEvent(new CustomEvent("se-reorder", { detail: { order: items().map((n) => n.textContent) } }));
  };
  const onKey = (e) => {
    const el = e.target.closest && e.target.closest(".se-drag-and-drop__item");
    if (!el || !root.contains(el)) return;
    if (!held && (e.key === " " || e.key === "Enter")) { e.preventDefault(); held = el; from = items().indexOf(el); el.setAttribute("data-grabbed", ""); say("Grabbed, position " + place(el) + ". Use Up and Down."); }
    else if (held === el && (e.key === " " || e.key === "Enter")) { e.preventDefault(); drop(true); }
    else if (held === el && e.key === "Escape") { e.preventDefault(); drop(false); el.focus(); }
    else if (held === el && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const all = items(), i = all.indexOf(el), j = i + (e.key === "ArrowUp" ? -1 : 1);
      if (j < 0 || j >= all.length) return;
      root.insertBefore(el, e.key === "ArrowUp" ? all[j] : all[j].nextSibling);
      el.focus();
      say("Position " + place(el));
    }
  };
  const onStart = (e) => { const el = e.target.closest && e.target.closest(".se-drag-and-drop__item"); if (!el) return; drag = el; el.setAttribute("data-dragging", ""); if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", el.textContent); } };
  const onOver = (e) => {
    if (!drag) return;
    e.preventDefault();
    const over = e.target.closest && e.target.closest(".se-drag-and-drop__item");
    if (!over || over === drag) return;
    const all = items();
    root.insertBefore(drag, all.indexOf(drag) < all.indexOf(over) ? over.nextSibling : over);
  };
  const onEnd = () => {
    if (!drag) return;
    drag.removeAttribute("data-dragging");
    drag = null;
    root.dispatchEvent(new CustomEvent("se-reorder", { detail: { order: items().map((n) => n.textContent) } }));
  };
  sync();
  root.addEventListener("keydown", onKey);
  root.addEventListener("dragstart", onStart);
  root.addEventListener("dragover", onOver);
  root.addEventListener("dragend", onEnd);
  root.addEventListener("drop", onEnd);
  return () => {
    for (const [n, f] of [["keydown", onKey], ["dragstart", onStart], ["dragover", onOver], ["dragend", onEnd], ["drop", onEnd]]) root.removeEventListener(n, f);
    root.removeAttribute("data-se-still");
  };
}
