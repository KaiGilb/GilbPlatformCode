/* Keyboard Shortcuts behavior: a single key presses the element that has data-se-key="n" (when the person is not typing
   in a field and holds no Ctrl, Cmd or Alt). "?" opens the help sheet, which it fills from those elements; Escape closes it.
   root is the help sheet (.se-keyboard-shortcuts); the keys are read from the whole page,
   or from options.scope (an element) to keep them local. options.focus === false leaves focus where it is. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) root.setAttribute("data-se-still", ""); // the sheet has no animation
  const list = root.querySelector(".se-keyboard-shortcuts__list");
  const scope = options.scope || document;
  let back = null;
  const typing = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  const fill = () => {
    list.replaceChildren(...[...scope.querySelectorAll("[data-se-key]")].map((el) => {
      const li = document.createElement("li");
      li.className = "se-keyboard-shortcuts__row";
      const key = document.createElement("kbd");
      key.className = "se-keyboard-shortcuts__key";
      key.textContent = el.getAttribute("data-se-key");
      li.append(el.getAttribute("aria-label") || el.textContent.trim(), key);
      return li;
    }));
  };
  const open = () => { back = document.activeElement; fill(); root.hidden = false; root.setAttribute("tabindex", "-1"); if (options.focus !== false) root.focus({ preventScroll: true }); };
  const close = () => { if (root.hidden) return; root.hidden = true; if (back && back.focus) back.focus({ preventScroll: true }); back = null; };
  const onKey = (e) => {
    if (e.key === "Escape") return close();
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    if (e.key === "?") { e.preventDefault(); root.hidden ? open() : close(); return; }
    if (!root.hidden) return;
    const el = [...scope.querySelectorAll("[data-se-key]")].find((n) => n.getAttribute("data-se-key").toLowerCase() === e.key.toLowerCase());
    if (el) { e.preventDefault(); el.click(); }
  };
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.hidden = true;
  scope.addEventListener("keydown", onKey);
  return () => {
    scope.removeEventListener("keydown", onKey);
    root.hidden = true;
    root.removeAttribute("data-se-still");
  };
}
