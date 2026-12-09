/* Previews of the ux category. Only this category's scene classes (se-pv-ux-*) go in previews-ux.css.
   Every scene is drawn with the recipe's own style.css; the behaviours also run its behavior.js.
   The habits (debounce, coyote time, optimistic UI, perceived latency, undo) show a small before/after that plays by itself. */
import { useEffect, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import type { PreviewMap, PreviewProps } from "../types";
import { Frame } from "./Frame";
import "./previews-ux.css";
import "../recipes/command-palette/style.css";
import "../recipes/drag-and-drop/style.css";
import "../recipes/autocomplete/style.css";
import "../recipes/debounce/style.css";
import "../recipes/inline-editing/style.css";
import "../recipes/progressive-disclosure/style.css";
import "../recipes/undo-pattern/style.css";
import "../recipes/long-press/style.css";
import "../recipes/swipe-actions/style.css";
import "../recipes/rubber-banding/style.css";
import "../recipes/coyote-time/style.css";
import "../recipes/optimistic-ui/style.css";
import "../recipes/perceived-latency/style.css";
import "../recipes/skeleton-loading/style.css";
import "../recipes/empty-state/style.css";
import "../recipes/keyboard-shortcuts/style.css";
import { attach as attachPalette } from "../recipes/command-palette/behavior.js";
import { attach as attachDrag } from "../recipes/drag-and-drop/behavior.js";
import { attach as attachAutocomplete } from "../recipes/autocomplete/behavior.js";
import { attach as attachDebounce } from "../recipes/debounce/behavior.js";
import { attach as attachInline } from "../recipes/inline-editing/behavior.js";
import { attach as attachUndo } from "../recipes/undo-pattern/behavior.js";
import { attach as attachLongPress } from "../recipes/long-press/behavior.js";
import { attach as attachRubber } from "../recipes/rubber-banding/behavior.js";
import { attach as attachCoyote } from "../recipes/coyote-time/behavior.js";
import { attach as attachShortcuts } from "../recipes/keyboard-shortcuts/behavior.js";
import { useId } from "react";
import { useCycle } from "./demoHooks";
import "../recipes/auto-grow-textarea/style.css";
import "../recipes/anchor-menu/style.css";
import "../recipes/branded-controls/style.css";
import "../recipes/copy-feedback/style.css";
import "../recipes/inline-validation/style.css";
import "../recipes/segmented-control/style.css";
import { attach as attachCopy } from "../recipes/copy-feedback/behavior.js";

type Attach = (root: Element, options?: Record<string, unknown>) => () => void;
type Later = (fn: () => void, ms: number) => void;

/** Run the recipe's behavior.js on the element for as long as the preview is mounted (and, if `skip`, not at all). */
function useAttach(ref: RefObject<HTMLElement | null>, fn: Attach, options?: Record<string, unknown>, skip = false) {
  useEffect(() => {
    const el = ref.current;
    return el && !skip ? fn(el, options) : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skip]);
}

/** A gentle automatic demo: step() runs every `ms` (and may schedule `later` work). It stops at the first touch of the pointer or keyboard; reset() then puts the scene back. */
function useDemo(ref: RefObject<HTMLElement | null>, still: boolean, ms: number, step: (el: HTMLElement, n: number, later: Later) => void, reset?: (el: HTMLElement) => void) {
  useEffect(() => {
    const el = ref.current;
    if (!el || still) return;
    let n = 0;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later: Later = (fn, d) => { timers.add(setTimeout(fn, d)); };
    const t = setInterval(() => step(el, n++, later), ms);
    const clear = () => {
      clearInterval(t);
      timers.forEach(clearTimeout);
      timers.clear();
      el.removeEventListener("pointerdown", stop);
      el.removeEventListener("keydown", stop);
    };
    // Only a real person's touch stops the demo; the scene's own pretend events (dispatched below) must not.
    const stop = (e: Event) => { if (!e.isTrusted) return; clear(); reset?.(el); };
    el.addEventListener("pointerdown", stop);
    el.addEventListener("keydown", stop);
    step(el, n++, later);
    return clear;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still]);
}

const $ = (el: ParentNode, sel: string) => el.querySelector<HTMLElement>(sel);
const type = (input: HTMLInputElement, value: string) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
/** A preview that uses hooks must be a component: the studio and the tests may call the function directly. */
const comp = (C: (p: PreviewProps) => ReactElement) => (p: PreviewProps): ReactElement => <C {...p} />;

function Page() {
  return (
    <div className="se-pv-ux-page" aria-hidden="true">
      <b className="se-pv-ux-h">Plan your week</b>
      <i className="se-pv-ux-line" />
      <i className="se-pv-ux-line se-pv-ux-line--short" />
    </div>
  );
}

function commandPalette(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  // Ctrl or Cmd + K is kept off in the preview so it never takes a key from the app around it; the button opens it.
  useAttach(ref, attachPalette as Attach, { global: false }, p.reducedMotion);
  useDemo(
    ref,
    p.reducedMotion,
    1300,
    (el, n) => {
      const input = $(el, "input") as HTMLInputElement;
      const step = n % 4;
      el.toggleAttribute("data-open", step !== 3);
      if (step === 0) type(input, "");
      if (step === 1) type(input, "ne");
      if (step === 2) type(input, "new");
    },
    (el) => { el.removeAttribute("data-open"); type($(el, "input") as HTMLInputElement, ""); },
  );
  useEffect(() => {
    if (!p.reducedMotion) return;
    const el = ref.current!;
    el.setAttribute("data-open", "");
    ($(el, "input") as HTMLInputElement).value = "ne";
    const all = [...el.querySelectorAll<HTMLElement>(".se-command-palette__item")];
    all.forEach((x) => { x.hidden = !x.textContent!.toLowerCase().includes("ne"); });
    all.find((x) => !x.hidden)?.setAttribute("aria-selected", "true");
  }, [p.reducedMotion]);
  const items = ["Go to Plan", "New task", "New note", "Settings"];
  return (
    <Frame id="command-palette" {...p}>
      <div className="se-pv-ux-stage">
        <div className="se-command-palette se-pv-ux-root" ref={ref}>
          <Page />
          <button type="button" className="se-pv-button" data-se-open>Search  Ctrl K</button>
          <div className="se-command-palette__scrim" />
          <div className="se-command-palette__panel" role="dialog" aria-modal="true" aria-label="Commands">
            <input className="se-command-palette__input" aria-label="Search commands" placeholder="Type a command" />
            <ul className="se-command-palette__list">
              {items.map((t) => <li className="se-command-palette__item" key={t}>{t}</li>)}
            </ul>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function dragAndDrop(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLUListElement>(null);
  useAttach(ref, attachDrag as Attach, undefined, p.reducedMotion);
  const sort = (el: HTMLElement) => {
    const list = el as HTMLElement;
    const all = [...list.querySelectorAll<HTMLElement>(".se-drag-and-drop__item")].sort((a, b) => Number(a.dataset.n) - Number(b.dataset.n));
    all.forEach((x) => { x.removeAttribute("data-grabbed"); list.insertBefore(x, list.querySelector(".se-drag-and-drop__status")); });
  };
  // Demo: grab the first task, carry it down one place, drop it, and start again.
  useDemo(
    ref,
    p.reducedMotion,
    1100,
    (el, n) => {
      const items = [...el.querySelectorAll<HTMLElement>(".se-drag-and-drop__item")];
      const step = n % 4;
      if (step === 0) { sort(el); items.find((x) => x.dataset.n === "1")?.setAttribute("data-grabbed", ""); }
      if (step === 1) { const a = el.querySelector<HTMLElement>('[data-n="1"]')!; const b = a.nextElementSibling; if (b) el.insertBefore(a, b.nextSibling); }
      if (step === 2) el.querySelector('[data-n="1"]')?.removeAttribute("data-grabbed");
    },
    sort,
  );
  useEffect(() => { if (p.reducedMotion && ref.current) { const a = ref.current.querySelector<HTMLElement>('[data-n="1"]')!; ref.current.insertBefore(a, a.nextElementSibling!.nextSibling); } }, [p.reducedMotion]);
  const names = ["Call Anna", "Buy milk", "Water plants"];
  return (
    <Frame id="drag-and-drop" {...p}>
      <div className="se-pv-ux-stage">
        <ul className="se-drag-and-drop" ref={ref} aria-label="Tasks">
          {names.map((t, i) => <li className="se-drag-and-drop__item" data-n={i + 1} key={t}>{t}</li>)}
          <li className="se-drag-and-drop__status" aria-live="polite" />
        </ul>
      </div>
    </Frame>
  );
}

function autocomplete(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const items = ["Monday", "Tuesday", "Wednesday", "Thursday", "Saturday", "Sunday"];
  useAttach(ref, attachAutocomplete as Attach, { items });
  const input = (el: HTMLElement) => $(el, "input") as HTMLInputElement;
  // Demo: type "s", move down once, clear. The field is not focused, so the app around it keeps the keyboard.
  useDemo(
    ref,
    p.reducedMotion,
    1100,
    (el, n) => {
      const step = n % 4;
      if (step === 0) type(input(el), "");
      if (step === 1) type(input(el), "s");
      if (step === 2) input(el).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    },
    (el) => type(input(el), ""),
  );
  useEffect(() => { if (p.reducedMotion && ref.current) type(input(ref.current), "s"); }, [p.reducedMotion]);
  return (
    <Frame id="autocomplete" {...p}>
      <div className="se-pv-ux-stage se-pv-ux-stage--top">
        <b className="se-pv-ux-h">Add to day</b>
        <div className="se-autocomplete" ref={ref}>
          <input className="se-autocomplete__input" aria-label="Day" placeholder="Type a day" />
          <ul className="se-autocomplete__list" hidden />
        </div>
      </div>
    </Frame>
  );
}

function debounce(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const [keys, setKeys] = useState(p.reducedMotion ? 4 : 0);
  const [searches, setSearches] = useState(p.reducedMotion ? 1 : 0);
  useAttach(ref, attachDebounce as Attach);
  useEffect(() => {
    if (!p.reducedMotion || !ref.current) return;
    ref.current.setAttribute("data-waiting", "");
    const st = $(ref.current, ".se-debounce__status");
    if (st) st.textContent = "Waiting for you to stop typing";
  }, [p.reducedMotion]);
  useEffect(() => {
    const el = ref.current!;
    const k = () => setKeys((v) => v + 1);
    const s = () => setSearches((v) => v + 1);
    el.addEventListener("input", k);
    el.addEventListener("se-debounce", s);
    return () => { el.removeEventListener("input", k); el.removeEventListener("se-debounce", s); };
  }, []);
  // Demo: type "plan" key by key, then wait; the bar shows the wait and only one search follows.
  useDemo(
    ref,
    p.reducedMotion,
    220,
    (el, n) => {
      const input = $(el, "input") as HTMLInputElement;
      const step = n % 16;
      if (step < 4) type(input, "plan".slice(0, step + 1));
      if (step === 12) { input.value = ""; setKeys(0); setSearches(0); const st = $(el, ".se-debounce__status"); if (st) st.textContent = "Type to search"; }
    },
    (el) => { ($(el, "input") as HTMLInputElement).value = ""; el.removeAttribute("data-waiting"); setKeys(0); setSearches(0); },
  );
  const ticks = (n: number) => Array.from({ length: Math.min(n, 12) }, (_, i) => <i className="se-pv-ux-tick" key={i} />);
  return (
    <Frame id="debounce" {...p}>
      <div className="se-pv-ux-stage">
        <div className="se-debounce" ref={ref}>
          <input className="se-debounce__input" aria-label="Search tasks" placeholder="Search tasks" />
          <div className="se-debounce__bar" />
          <div className="se-debounce__status" aria-live="polite">Type to search</div>
        </div>
        <div className="se-pv-ux-lane"><span>Without a wait</span><span className="se-pv-ux-ticks">{ticks(keys)}</span><b>{keys}</b></div>
        <div className="se-pv-ux-lane"><span>With the wait</span><span className="se-pv-ux-ticks se-pv-ux-ticks--accent">{ticks(searches)}</span><b>{searches}</b></div>
      </div>
    </Frame>
  );
}

function inlineEditing(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useAttach(ref, attachInline as Attach, undefined, p.reducedMotion);
  const view = (el: HTMLElement, editing: boolean, text?: string) => {
    const t = $(el, ".se-inline-editing__text")!, i = $(el, ".se-inline-editing__input") as HTMLInputElement;
    if (text !== undefined) { t.textContent = text; i.value = text; }
    t.hidden = editing;
    i.hidden = !editing;
  };
  // Demo: open the field, change the name, save, and start again.
  useDemo(
    ref,
    p.reducedMotion,
    1200,
    (el, n) => {
      const step = n % 4;
      if (step === 0) view(el, false, "Spring plan");
      if (step === 1) view(el, true, "Spring plan");
      if (step === 2) ($(el, ".se-inline-editing__input") as HTMLInputElement).value = "Spring plan 2";
      if (step === 3) view(el, false, "Spring plan 2");
    },
    (el) => view(el, false, "Spring plan"),
  );
  return (
    <Frame id="inline-editing" {...p}>
      <div className="se-pv-ux-stage">
        <span className="se-pv-ux-eyebrow">Plan name</span>
        <div className="se-inline-editing se-pv-ux-big" ref={ref}>
          <span className="se-inline-editing__text">Spring plan</span>
          <input className="se-inline-editing__input" aria-label="Plan name" hidden />
        </div>
        <span className="se-pv-ux-hint">Click the name. Enter saves, Escape cancels.</span>
      </div>
    </Frame>
  );
}

function progressiveDisclosure(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useDemo(ref, p.reducedMotion, 1800, (el, n) => { const d = el.querySelector("details"); if (d) d.open = n % 2 === 1; }, (el) => { const d = el.querySelector("details"); if (d) d.open = false; });
  return (
    <Frame id="progressive-disclosure" {...p}>
      <div className="se-pv-ux-stage" ref={ref}>
        <b className="se-pv-ux-h">Add task</b>
        <span className="se-pv-field" />
        <details className="se-progressive-disclosure" open={p.reducedMotion}>
          <summary>More options</summary>
          <div className="se-progressive-disclosure__more">
            <span className="se-pv-field" />
            <span className="se-pv-field" />
          </div>
        </details>
      </div>
    </Frame>
  );
}

function undoPattern(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useAttach(ref, attachUndo as Attach);
  // Demo: delete a row, see the bar, press Undo, and the row is back. (The same buttons a person would press.)
  useDemo(ref, p.reducedMotion, 1500, (el, n) => { const s = n % 4; if (s === 0) $(el, '[data-se-delete]')?.click(); if (s === 2) $(el, "[data-se-undo]")?.click(); }, (el) => { if (!$(el, ".se-undo-pattern__bar")?.hidden) $(el, "[data-se-undo]")?.click(); });
  return (
    <Frame id="undo-pattern" {...p}>
      <div className="se-pv-ux-stage">
        <div className="se-undo-pattern" ref={ref}>
          {["Call Anna", "Buy milk", "Water plants"].map((t) => (
            <div className="se-undo-pattern__item" key={t}><span>{t}</span><button type="button" data-se-delete aria-label={`Delete ${t}`}>Delete</button></div>
          ))}
          <div className="se-undo-pattern__bar" hidden><span className="se-undo-pattern__message">Deleted</span><button type="button" data-se-undo>Undo</button></div>
        </div>
        <span className="se-pv-ux-hint">No "Are you sure?". Undo stays for 5 seconds.</span>
      </div>
    </Frame>
  );
}

function longPress(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLButtonElement>(null);
  useAttach(ref, attachLongPress as Attach, undefined, p.reducedMotion);
  // Demo: press (the real handler runs the hold timer), let go after the ring is full, reset.
  useDemo(
    ref,
    p.reducedMotion,
    1200,
    (el, n) => {
      const s = n % 3;
      if (s === 0) { el.removeAttribute("data-done"); el.dispatchEvent(new Event("pointerdown")); }
      if (s === 2) { el.dispatchEvent(new Event("pointerup")); el.removeAttribute("data-done"); }
    },
    (el) => { el.dispatchEvent(new Event("pointerup")); el.removeAttribute("data-done"); },
  );
  useEffect(() => { if (p.reducedMotion) ref.current?.setAttribute("data-holding", ""); }, [p.reducedMotion]);
  return (
    <Frame id="long-press" {...p}>
      <div className="se-pv-ux-stage se-pv-ux-stage--center">
        <button type="button" className="se-long-press" ref={ref}>Hold to delete</button>
        <span className="se-pv-ux-hint">Press and hold. Let go early to cancel.</span>
      </div>
    </Frame>
  );
}

function swipeActions(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const row = (el: HTMLElement) => el.querySelector<HTMLElement>(".se-swipe-actions__row")!;
  // Demo: the first row is swiped open and closed again.
  useDemo(ref, p.reducedMotion, 1700, (el, n) => row(el).scrollTo?.({ left: n % 2 ? 0 : 400, behavior: "smooth" }), (el) => row(el).scrollTo?.({ left: 0, behavior: "instant" }));
  useEffect(() => { if (p.reducedMotion && ref.current) row(ref.current).scrollTo?.({ left: 400, behavior: "instant" }); }, [p.reducedMotion]);
  return (
    <Frame id="swipe-actions" {...p}>
      <div className="se-pv-ux-stage se-pv-ux-stage--flush" ref={ref}>
        {["Call Anna", "Buy milk", "Water plants"].map((t) => (
          <div className="se-swipe-actions__row" tabIndex={0} key={t} aria-label={`${t}. Arrow keys show the actions.`}>
            <div className="se-swipe-actions__content">{t}</div>
            <div className="se-swipe-actions__actions">
              <button type="button" className="se-swipe-actions__action">Archive</button>
              <button type="button" className="se-swipe-actions__action">Delete</button>
            </div>
          </div>
        ))}
      </div>
    </Frame>
  );
}

function rubberBanding(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useAttach(ref, attachRubber as Attach, undefined, p.reducedMotion);
  // Demo: the list is pulled down past its top and springs back (the same custom property the script writes).
  useDemo(
    ref,
    p.reducedMotion,
    1100,
    (el, n) => {
      const pulled = n % 2 === 0;
      el.toggleAttribute("data-pulling", false);
      el.style.setProperty("--se-rubber-banding-pull", pulled ? "28px" : "0px");
    },
    (el) => el.style.setProperty("--se-rubber-banding-pull", "0px"),
  );
  return (
    <Frame id="rubber-banding" {...p}>
      <div className="se-pv-ux-stage se-pv-ux-stage--flush se-pv-ux-rubber">
        <div className="se-rubber-banding se-pv-ux-scroller" ref={ref} tabIndex={0} aria-label="Tasks">
          <div className="se-rubber-banding__inner">
            {["Call Anna", "Buy milk", "Water plants", "Pay rent", "Book flights", "Clean desk"].map((t) => <div className="se-pv-ux-row" key={t}>{t}</div>)}
          </div>
        </div>
      </div>
    </Frame>
  );
}

function coyoteTime(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const [res, setRes] = useState<{ strict: string; coyote: string }>({ strict: p.reducedMotion ? "Missed" : "", coyote: p.reducedMotion ? "Counted" : "" });
  useAttach(ref, attachCoyote as Attach);
  useEffect(() => {
    const el = ref.current!;
    const late = () => setRes((r) => ({ ...r, coyote: "Counted" }));
    el.addEventListener("se-coyote-late", late);
    return () => el.removeEventListener("se-coyote-late", late);
  }, []);
  // Demo: both buttons turn off at once; a click lands 100 ms later. The strict one misses it, the forgiving one counts it.
  useDemo(
    ref,
    p.reducedMotion,
    2600,
    (el, _n, later) => {
      const [a, b] = [$(el, "[data-strict]") as HTMLButtonElement, $(el, ".se-coyote-time") as HTMLButtonElement];
      a.disabled = false; b.disabled = false;
      setRes({ strict: "", coyote: "" });
      later(() => { a.disabled = true; b.disabled = true; }, 1000);
      later(() => {
        for (const x of [a, b]) x.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        setRes((r) => ({ ...r, strict: "Missed" }));
      }, 1100);
    },
    () => { setRes({ strict: "", coyote: "" }); },
  );
  return (
    <Frame id="coyote-time" {...p}>
      <div className="se-pv-ux-stage">
        <span className="se-pv-ux-hint">The offer ends. A click arrives 0.1 s late.</span>
        <div className="se-pv-ux-wrap" ref={ref}>
          <div className="se-pv-ux-lane se-pv-ux-lane--btn">
            <button type="button" className="se-pv-button" data-strict>Take it</button>
            <b>{res.strict || "Strict"}</b>
          </div>
          <div className="se-pv-ux-lane se-pv-ux-lane--btn se-pv-ux-reach">
            <button type="button" className="se-pv-button se-coyote-time">Take it</button>
            <b>{res.coyote || "Forgiving"}</b>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function optimisticUi(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const li = (text: string, state: string) => {
    const e = document.createElement("li");
    e.className = "se-optimistic-ui__item";
    e.dataset.state = state;
    e.dataset.added = "";
    e.textContent = text;
    return e;
  };
  const clear = (el: HTMLElement) => { el.querySelectorAll("[data-added]").forEach((x) => x.remove()); el.querySelectorAll<HTMLElement>("[data-clock]").forEach((c) => { c.textContent = "0.0 s"; }); };
  const lists = (el: HTMLElement): [HTMLElement, HTMLElement] => [$(el, "[data-wait]")!, $(el, "[data-opt]")!];
  const clock = (el: HTMLElement, t: string) => el.querySelectorAll<HTMLElement>("[data-clock]").forEach((c) => { c.textContent = t; });
  // Demo: two runs of "Add Buy milk". Left waits for the server. Right shows it at once; first run saves, second run fails and says so.
  useDemo(
    ref,
    p.reducedMotion,
    700,
    (el, n) => {
      const [wait, opt] = lists(el);
      const s = n % 10;
      if (s === 0) { clear(el); opt.appendChild(li("Buy milk", "pending")); }
      if (s === 1) clock(el, "0.7 s");
      if (s === 2) { clock(el, "1.4 s"); wait.appendChild(li("Buy milk", "saved")); opt.querySelector<HTMLElement>("[data-added]")!.dataset.state = "saved"; }
      if (s === 4) { clear(el); opt.appendChild(li("Buy milk", "pending")); }
      if (s === 5) clock(el, "0.7 s");
      if (s === 6) {
        clock(el, "1.4 s");
        const f = opt.querySelector<HTMLElement>("[data-added]")!;
        f.dataset.state = "failed";
        const note = document.createElement("span");
        note.className = "se-optimistic-ui__note";
        note.textContent = "Not saved. Retry";
        f.appendChild(note);
      }
    },
    clear,
  );
  useEffect(() => {
    if (!p.reducedMotion || !ref.current) return;
    const [wait, opt] = lists(ref.current);
    wait.appendChild(li("Buy milk", "saved"));
    opt.appendChild(li("Buy milk", "pending"));
  }, [p.reducedMotion]);
  return (
    <Frame id="optimistic-ui" {...p}>
      <div className="se-pv-ux-stage se-pv-ux-two" ref={ref}>
        <div className="se-pv-ux-col">
          <b className="se-pv-ux-cap">Waits for the server <span data-clock>0.0 s</span></b>
          <ul className="se-optimistic-ui" data-wait aria-label="Without optimistic UI"><li className="se-optimistic-ui__item" data-state="saved">Call Anna</li></ul>
        </div>
        <div className="se-pv-ux-col">
          <b className="se-pv-ux-cap">Shows it now <span data-clock>0.0 s</span></b>
          <ul className="se-optimistic-ui" data-opt aria-label="With optimistic UI"><li className="se-optimistic-ui__item" data-state="saved">Call Anna</li></ul>
        </div>
      </div>
    </Frame>
  );
}

function perceivedLatency(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const show = (el: HTMLElement, loaded: boolean) => {
    const set = (sel: string, hidden: boolean) => { const x = $(el, sel); if (x) x.hidden = hidden; };
    set("[data-a-title]", !loaded);
    set("[data-a-content]", !loaded);
    set("[data-b-content]", !loaded);
    set("[data-b-progress]", loaded);
  };
  // Demo: the same 1.6 s load twice. Left stays blank, then shows everything. Right shows the frame and a moving bar at once.
  useDemo(ref, p.reducedMotion, 800, (el, n) => show(el, n % 5 >= 3), (el) => show(el, true));
  useEffect(() => { if (p.reducedMotion && ref.current) show(ref.current, false); }, [p.reducedMotion]);
  return (
    <Frame id="perceived-latency" {...p}>
      <div className="se-pv-ux-stage se-pv-ux-two" ref={ref}>
        <div className="se-pv-ux-col">
          <b className="se-pv-ux-cap">Blank, then all at once</b>
          <div className="se-pv-ux-card">
            <b className="se-pv-ux-h" data-a-title hidden>Plan your week</b>
            <p className="se-pv-text" data-a-content hidden>Pick a day, add a task and see it here.</p>
          </div>
        </div>
        <div className="se-pv-ux-col">
          <b className="se-pv-ux-cap">Frame now, content fades in</b>
          <div className="se-pv-ux-card se-perceived-latency">
            <div className="se-perceived-latency__progress" data-b-progress role="progressbar" aria-label="Loading" />
            <b className="se-pv-ux-h">Plan your week</b>
            <div className="se-perceived-latency__content" data-b-content hidden>
              <p className="se-pv-text">Pick a day, add a task and see it here.</p>
            </div>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function skeletonLoading(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const show = (el: HTMLElement, loaded: boolean) => { const s = $(el, ".se-skeleton-loading"), c = $(el, "[data-loaded]"); if (s) s.hidden = loaded; if (c) c.hidden = !loaded; };
  useDemo(ref, p.reducedMotion, 2000, (el, n) => show(el, n % 2 === 1), (el) => show(el, false));
  return (
    <Frame id="skeleton-loading" {...p}>
      <div className="se-pv-ux-stage se-pv-ux-stage--center" ref={ref}>
        <div className="se-pv-ux-card se-pv-ux-card--wide">
          <div className="se-skeleton-loading" aria-busy="true">
            <div className="se-pv-ux-media"><i className="se-skeleton-loading__circle" /><div className="se-pv-ux-grow"><i className="se-skeleton-loading__line" /><i className="se-skeleton-loading__line se-skeleton-loading__line--short" /></div></div>
            <i className="se-skeleton-loading__block" />
          </div>
          <div data-loaded hidden>
            <div className="se-pv-ux-media"><i className="se-pv-ux-avatar" /><div className="se-pv-ux-grow"><b className="se-pv-ux-h">Plan your week</b><span className="se-pv-text">Pick a day, add a task.</span></div></div>
            <span className="se-pv-picture se-pv-ux-pic" />
          </div>
        </div>
      </div>
    </Frame>
  );
}

function emptyStateScene(p: PreviewProps): ReactElement {
  const [added, setAdded] = useState(false);
  return (
    <Frame id="empty-state" {...p}>
      <div className="se-pv-ux-stage se-pv-ux-stage--center">
        {added ? (
          <div className="se-pv-ux-card se-pv-ux-card--wide">
            <b className="se-pv-ux-h">Plan your week</b>
            <div className="se-pv-ux-row">Call Anna</div>
            <button type="button" className="se-pv-button" onClick={() => setAdded(false)}>Clear</button>
          </div>
        ) : (
          <div className="se-empty-state">
            <span className="se-empty-state__icon" aria-hidden="true" />
            <h3 className="se-empty-state__title">No tasks yet</h3>
            <p className="se-empty-state__text">Add your first task and it will show here.</p>
            <button type="button" className="se-empty-state__action" onClick={() => setAdded(true)}>Add task</button>
          </div>
        )}
      </div>
    </Frame>
  );
}

function keyboardShortcuts(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const [tasks, setTasks] = useState(2);
  const sheet = useRef<HTMLDivElement>(null);
  // The keys work inside this scene only, so the studio around it keeps its own keys.
  useEffect(() => (ref.current && sheet.current && !p.reducedMotion ? attachShortcuts(sheet.current, { scope: ref.current, focus: false }) : undefined), [p.reducedMotion]);
  useEffect(() => {
    if (!p.reducedMotion || !sheet.current || !ref.current) return;
    const d = attachShortcuts(sheet.current, { scope: ref.current, focus: false });
    ref.current.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    return d;
  }, [p.reducedMotion]);
  // Demo: press N twice (a task is added each time), open the sheet with ?, close it with Escape.
  useDemo(
    ref,
    p.reducedMotion,
    1000,
    (el, n) => {
      const s = n % 6;
      const key = s === 0 || s === 1 ? "n" : s === 2 ? "?" : s === 4 ? "Escape" : "";
      if (key) el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      if (s === 5) setTasks(2);
    },
    (el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
  );
  return (
    <Frame id="keyboard-shortcuts" {...p}>
      <div className="se-pv-ux-stage" ref={ref} tabIndex={0} aria-label="Scene where the keys N, / and ? work">
        <Page />
        <div className="se-pv-ux-actions">
          <button type="button" className="se-pv-button" data-se-key="n" onClick={() => setTasks((t) => t + 1)}>New task</button>
          <button type="button" className="se-pv-button" data-se-key="/">Search</button>
          <span className="se-pv-ux-hint">{tasks} tasks</span>
        </div>
        <div className="se-keyboard-shortcuts" ref={sheet} hidden>
          <h4 className="se-keyboard-shortcuts__title">Keyboard shortcuts</h4>
          <ul className="se-keyboard-shortcuts__list" />
        </div>
      </div>
    </Frame>
  );
}

/** The live previews of the "ux" category, keyed by style id. See src/recipes/RECIPE-GUIDE.md. */
/* ---------- the six new UX patterns ---------- */
const NOTE = "Pick a day, add a task and see it here. Then share the plan with the team and check things off as they are done.";

function AutoGrowTextareaPv(p: PreviewProps): ReactElement {
  const [text, setText] = useState(p.reducedMotion ? NOTE : "");
  const [mine, setMine] = useState(false);
  useEffect(() => {
    if (p.reducedMotion || mine) return;
    const t = setInterval(() => setText((v) => (v.length >= NOTE.length + 12 ? "" : NOTE.slice(0, v.length + 2))), 120);
    return () => clearInterval(t);
  }, [p.reducedMotion, mine]);
  return (
    <Frame id="auto-grow-textarea" {...p}>
      <div className="se-pv-stage se-pv-stage--paper se-pv-ux-n-top">
        <textarea
          className="se-auto-grow-textarea"
          aria-label="Note"
          placeholder="Write a note"
          value={text}
          onFocus={() => setMine(true)}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
    </Frame>
  );
}

function AnchorMenuPv(p: PreviewProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const shown = p.reducedMotion ? true : open;
  const id = useId().replace(/:/g, "");
  const i = useCycle(2, 1800, p.reducedMotion || mine, 1);
  useEffect(() => {
    if (!p.reducedMotion && !mine) setOpen(i === 1);
  }, [i, p.reducedMotion, mine]);
  useEffect(() => {
    if (!open) return;
    const out = (e: Event) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", out);
    return () => document.removeEventListener("pointerdown", out);
  }, [open]);
  const side = p.values.side ?? "bottom";
  return (
    <Frame id="anchor-menu" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div
          className="se-anchor-menu se-pv-ux-n-menuwrap"
          ref={wrap}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
          }}
        >
          <button type="button" className="se-pv-button se-pv-ux-n-anchor" aria-haspopup="menu" aria-expanded={shown} aria-controls={id} onClick={() => (setMine(true), setOpen((v) => !v))}>
            Share
          </button>
          <div id={id} role="menu" aria-label="Share" hidden={!shown} className={`se-anchor-menu__panel se-pv-ux-n-panel se-pv-ux-n-panel--${side}`}>
            <button type="button" role="menuitem">Copy link</button>
            <button type="button" role="menuitem">Send by mail</button>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function BrandedControlsPv(p: PreviewProps): ReactElement {
  const uid = useId().replace(/:/g, "");
  return (
    <Frame id="branded-controls" {...p}>
      <div className="se-pv-stage se-pv-stage--paper se-branded-controls se-pv-ux-n-form">
        <label className="se-pv-ux-n-opt">
          <input type="checkbox" defaultChecked /> Remind me
        </label>
        <label className="se-pv-ux-n-opt">
          <input type="radio" name={uid} defaultChecked /> Daily
          <input type="radio" name={uid} /> Weekly
        </label>
        <input type="range" defaultValue={60} aria-label="Volume" />
        <progress value={70} max={100} aria-label="Progress" />
        <span className="se-pv-text">Select this line to see the colour.</span>
      </div>
    </Frame>
  );
}

function CopyFeedbackPv(p: PreviewProps): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const i = useCycle(2, 1700, p.reducedMotion, 1);
  useEffect(() => {
    const el = root.current;
    return el ? attachCopy(el, { write: () => Promise.resolve() }) : undefined;
  }, []);
  return (
    <Frame id="copy-feedback" {...p}>
      <div className="se-pv-stage se-pv-stage--paper" ref={root}>
        <button type="button" className="se-copy-feedback" data-se-copy="PLAN-2026" data-se-state={i === 1 ? "copied" : undefined}>
          <span className="se-copy-feedback__idle">Copy code</span>
          <span className="se-copy-feedback__done">
            <span className="se-copy-feedback__tick" aria-hidden="true">✓</span>
            <span className="se-copy-feedback__text">Copied</span>
          </span>
        </button>
      </div>
    </Frame>
  );
}

function InlineValidationPv(p: PreviewProps): ReactElement {
  const uid = useId().replace(/:/g, "");
  const i = useCycle(2, 2200, p.reducedMotion, 1);
  const checked = i === 1;
  return (
    <Frame id="inline-validation" {...p}>
      <div className="se-pv-stage se-pv-stage--paper se-pv-ux-n-top">
        <form className="se-inline-validation" noValidate onSubmit={(e) => e.preventDefault()}>
          <div className="se-pv-ux-n-grp">
            <label htmlFor={`${uid}n`}>Name</label>
            <input id={`${uid}n`} className={checked ? "se-inline-validation__field se-inline-validation__field--good" : "se-inline-validation__field"} required placeholder=" " defaultValue="Ana" aria-describedby={`${uid}nm`} />
            <small id={`${uid}nm`} className="se-inline-validation__msg">Enter your name</small>
            <span className="se-inline-validation__ok" aria-hidden="true">✓ Looks good</span>
          </div>
          <div className="se-pv-ux-n-grp">
            <label htmlFor={`${uid}e`}>Email</label>
            <input id={`${uid}e`} type="email" className={checked ? "se-inline-validation__field se-inline-validation__field--bad" : "se-inline-validation__field"} required placeholder=" " defaultValue="ana@" aria-describedby={`${uid}em`} />
            <small id={`${uid}em`} className="se-inline-validation__msg">Enter an email like ana@site.com</small>
            <span className="se-inline-validation__ok" aria-hidden="true">✓ Looks good</span>
          </div>
        </form>
      </div>
    </Frame>
  );
}

const SEG = ["Day", "Week", "Month"];
function SegmentedControlPv(p: PreviewProps): ReactElement {
  const uid = useId().replace(/:/g, "");
  const [mine, setMine] = useState<number | null>(null);
  const auto = useCycle(SEG.length, 1500, p.reducedMotion || mine !== null, 1);
  const sel = mine ?? auto;
  return (
    <Frame id="segmented-control" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-segmented-control" role="radiogroup" aria-label="View">
          {SEG.map((s, k) => (
            <label key={s}>
              <input type="radio" name={uid} checked={sel === k} onChange={() => setMine(k)} />
              <span>{s}</span>
            </label>
          ))}
        </div>
      </div>
    </Frame>
  );
}

export const previews: PreviewMap = {
  "command-palette": comp(commandPalette),
  "drag-and-drop": comp(dragAndDrop),
  autocomplete: comp(autocomplete),
  debounce: comp(debounce),
  "inline-editing": comp(inlineEditing),
  "progressive-disclosure": comp(progressiveDisclosure),
  "undo-pattern": comp(undoPattern),
  "long-press": comp(longPress),
  "swipe-actions": comp(swipeActions),
  "rubber-banding": comp(rubberBanding),
  "coyote-time": comp(coyoteTime),
  "optimistic-ui": comp(optimisticUi),
  "perceived-latency": comp(perceivedLatency),
  "skeleton-loading": comp(skeletonLoading),
  "empty-state": comp(emptyStateScene),
  "keyboard-shortcuts": comp(keyboardShortcuts),
  "auto-grow-textarea": comp(AutoGrowTextareaPv),
  "anchor-menu": comp(AnchorMenuPv),
  "branded-controls": comp(BrandedControlsPv),
  "copy-feedback": comp(CopyFeedbackPv),
  "inline-validation": comp(InlineValidationPv),
  "segmented-control": comp(SegmentedControlPv),
};
