/**
 * The language switcher's script, plain TypeScript with no framework. Without it the switcher already works: a
 * native <details> holding plain links. With it Escape and a press or focus outside close the list, Escape gives
 * the focus back, and the arrow keys, Home and End move between the languages. The React component calls it too.
 */
// A mark on the element itself, shared by every copy of this module on the page.
const KEY = Symbol.for("gw-language-switcher");
type Marked = HTMLElement & { [KEY]?: () => void };

/** Takes over one switcher. A second call adds nothing. Returns a function that takes it off. */
export function enhanceLanguageSwitcher(root: HTMLElement): () => void {
  const marked = root as Marked;
  if (marked[KEY]) return marked[KEY];
  const details = root.querySelector("details");
  const button = root.querySelector("summary");
  if (!details || !button) return () => {};

  const close = (focus: boolean) => {
    if (!details.open) return;
    details.open = false;
    if (focus) button.focus();
  };
  const outside = (e: Event) => {
    if (!root.contains(e.target as Node)) close(false);
  };
  const escape = (e: KeyboardEvent) => {
    if (e.key === "Escape") close(true);
  };
  const keys = (e: KeyboardEvent) => {
    const items = Array.from(root.querySelectorAll<HTMLElement>(".gw-lang-item"));
    const at = items.indexOf(e.target as HTMLElement);
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    let to: number;
    if (e.target === button && step) {
      details.open = true;
      to = step > 0 ? 0 : items.length - 1;
    } else if (at >= 0 && (step || e.key === "Home" || e.key === "End")) {
      to = step ? (at + step + items.length) % items.length : e.key === "Home" ? 0 : items.length - 1;
    } else return;
    e.preventDefault();
    items[to]?.focus();
  };
  const choose = (e: Event) => {
    if ((e.target as Element).closest(".gw-lang-item")) close(true);
  };

  // Heard on the document: Safari does not focus a button on a click, so focus may still be on the page.
  const listen = (on: boolean) => {
    const f = on ? "addEventListener" : "removeEventListener";
    document[f]("pointerdown", outside);
    document[f]("focusin", outside);
    document[f]("keydown", escape as EventListener);
    root[f]("keydown", keys as EventListener);
    root[f]("click", choose);
  };
  const off = () => {
    if (marked[KEY] !== off) return;
    delete marked[KEY];
    listen(false);
  };
  marked[KEY] = off;
  listen(true);
  return off;
}

/** Does the same for every switcher under `root` that does not have the script yet. */
export function enhanceLanguageSwitchers(root: ParentNode = document): () => void {
  const offs = Array.from(root.querySelectorAll<HTMLElement>('[data-enhance="language-switcher"]'))
    .filter((el) => !(el as Marked)[KEY])
    .map((el) => enhanceLanguageSwitcher(el));
  return () => offs.forEach((off) => off());
}
