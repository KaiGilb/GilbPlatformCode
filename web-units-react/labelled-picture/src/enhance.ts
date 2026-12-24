/**
 * The labelled picture's script, plain TypeScript. Without it the points are links into a list of all the
 * texts. With it the links give way to buttons and the panel shows the chosen text alone. The arrow keys,
 * Home and End on a point move to another point.
 */
const KEY = Symbol.for("gw-labelled-picture");
type Marked = HTMLElement & { [KEY]?: () => void };

export function enhanceLabelledPicture(root: HTMLElement): () => void {
  const marked = root as Marked;
  if (marked[KEY]) return marked[KEY];
  const find = (s: string) => Array.from(root.querySelectorAll<HTMLElement>(s));
  const buttons = () => find("button.gw-points-point");
  const items = () => find(".gw-points-item");
  const steps = root.querySelector<HTMLElement>(".gw-points-steps");
  if (!steps || !items().length) return () => {};
  let at = 0;

  const show = (i: number) => {
    const n = items().length;
    at = (i + n) % n;
    items().forEach((el, k) => (el.hidden = k !== at));
    buttons().forEach((b, k) => b.setAttribute("aria-pressed", String(k === at)));
    steps.querySelector(".gw-points-count")!.textContent = `${at + 1} / ${n}`;
  };
  const swap = (on: boolean) => {
    for (const el of find("a.gw-points-point")) el.hidden = on;
    for (const el of buttons()) el.hidden = !on;
    steps.hidden = !on;
    if (on) root.setAttribute("data-enhanced", "");
    else root.removeAttribute("data-enhanced");
  };

  const onClick = (e: Event) => {
    const t = e.target as Element;
    const button = t.closest<HTMLElement>("button.gw-points-point");
    if (button) return show(buttons().indexOf(button));
    const step = t.closest<HTMLElement>(".gw-points-step");
    if (step) show(at + Number(step.dataset.step));
  };
  const onKey = (e: KeyboardEvent) => {
    const all = buttons();
    const i = all.indexOf((e.target as Element).closest<HTMLElement>("button.gw-points-point")!);
    if (i < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    show(to);
    all[at]!.focus();
  };

  // A visitor who followed a point's link before the script ran keeps that point.
  const named = items().findIndex((el) => el.id === location.hash.slice(1));
  swap(true);
  show(Math.max(0, named));
  root.addEventListener("click", onClick);
  root.addEventListener("keydown", onKey);

  const off = () => {
    if (marked[KEY] !== off) return;
    root.removeEventListener("click", onClick);
    root.removeEventListener("keydown", onKey);
    swap(false);
    for (const el of items()) el.hidden = false;
    for (const b of buttons()) b.removeAttribute("aria-pressed");
    delete marked[KEY];
  };
  marked[KEY] = off;
  return off;
}

export function enhanceAllLabelledPictures(scope: ParentNode = document): () => void {
  const offs = Array.from(scope.querySelectorAll<HTMLElement>('[data-enhance="labelled-picture"]')).map(enhanceLabelledPicture);
  return () => offs.forEach((off) => off());
}
