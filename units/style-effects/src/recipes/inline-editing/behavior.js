/* Inline Editing behavior: click, Enter or F2 on the text turns it into a field. Enter or leaving the field saves
   and sends "se-inline-save" with the new text; Escape puts the old text back. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) root.setAttribute("data-se-still", ""); // nothing here animates
  const text = root.querySelector(".se-inline-editing__text");
  const input = root.querySelector(".se-inline-editing__input");
  let editing = false;
  const start = () => {
    editing = true;
    input.value = text.textContent;
    text.hidden = true;
    input.hidden = false;
    input.focus();
    input.select();
  };
  const stop = (save) => {
    if (!editing) return;
    editing = false;
    const next = input.value.trim();
    if (save && next && next !== text.textContent) {
      text.textContent = next;
      text.setAttribute("aria-label", next + ", press Enter to edit");
      root.dispatchEvent(new CustomEvent("se-inline-save", { detail: { value: next } }));
    }
    input.hidden = true;
    text.hidden = false;
    text.focus();
  };
  const onKeyText = (e) => { if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); start(); } };
  const onKeyInput = (e) => {
    if (e.key === "Enter") { e.preventDefault(); stop(true); }
    else if (e.key === "Escape") { e.preventDefault(); stop(false); }
  };
  const onBlur = () => stop(true);
  text.setAttribute("role", "button");
  text.tabIndex = 0;
  text.setAttribute("aria-label", text.textContent + ", press Enter to edit");
  text.addEventListener("click", start);
  text.addEventListener("keydown", onKeyText);
  input.addEventListener("keydown", onKeyInput);
  input.addEventListener("blur", onBlur);
  return () => {
    text.removeEventListener("click", start);
    text.removeEventListener("keydown", onKeyText);
    input.removeEventListener("keydown", onKeyInput);
    input.removeEventListener("blur", onBlur);
    root.removeAttribute("data-se-still");
  };
}
