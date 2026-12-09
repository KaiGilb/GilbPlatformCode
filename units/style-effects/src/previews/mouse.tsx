import { useEffect, useRef } from "react";
import type { ReactElement, ReactNode } from "react";
import type { PreviewMap, PreviewProps } from "../types";
import { Frame } from "./Frame";
import "./previews-mouse.css";
import "../recipes/magnetic-button/style.css";
import "../recipes/3d-tilt/style.css";
import "../recipes/hover-reveal/style.css";
import "../recipes/hover-lift/style.css";
import "../recipes/cursor-trail/style.css";
import "../recipes/custom-cursor/style.css";
import "../recipes/image-magnifier/style.css";
import "../recipes/ripple/style.css";
import "../recipes/particle-trail/style.css";
import "../recipes/cursor-following-gradient/style.css";
import "../recipes/tooltip/style.css";
import "../recipes/focus-ring/style.css";
import { attach as attachMagnetic } from "../recipes/magnetic-button/behavior.js";
import { attach as attachTilt } from "../recipes/3d-tilt/behavior.js";
import { attach as attachTrail } from "../recipes/cursor-trail/behavior.js";
import { attach as attachCursor } from "../recipes/custom-cursor/behavior.js";
import { attach as attachMagnifier } from "../recipes/image-magnifier/behavior.js";
import { attach as attachRipple } from "../recipes/ripple/behavior.js";
import { attach as attachParticles } from "../recipes/particle-trail/behavior.js";
import { attach as attachGradient } from "../recipes/cursor-following-gradient/behavior.js";
import { useCycle } from "./demoHooks";
import "../recipes/link-underline-grow/style.css";
import "../recipes/fill-sweep-button/style.css";
import "../recipes/dim-siblings-hover/style.css";
import "../recipes/press-squish/style.css";

/** What a demo script can do with the fake pointer. Every call sends the same events a real pointer would, so the recipe's own code runs. */
interface Api {
  root: HTMLElement;
  at(fx: number, fy: number): void;
  atEl(el: Element | null | undefined, dx?: number, dy?: number): void;
  away(): void;
  down(): void;
}
type Script = (t: number, api: Api) => void; // t is seconds; t < 0 means "a real pointer arrived: clear what you set"
type Attach = (root: HTMLElement) => () => void;

interface LiveProps {
  id: string;
  p: PreviewProps;
  cls?: string;
  behavior?: Attach;
  script: Script;
  hidePtr?: boolean;
  children: ReactNode;
}

const ev = (type: string, x: number, y: number, bubbles = true, related: EventTarget | null = null) =>
  new MouseEvent(type, { bubbles, clientX: x, clientY: y, relatedTarget: related });

/** A scene with a gentle automatic demo: a fake pointer drives the recipe, and it hands over to the real pointer as soon as that comes in. */
function Live({ id, p, cls = "", behavior, script, hidePtr, children }: LiveProps): ReactElement {
  const wrapRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const ptrRef = useRef<HTMLElement>(null);
  const reduced = p.reducedMotion;
  useEffect(() => {
    const wrap = wrapRef.current;
    const el = areaRef.current;
    const ptr = ptrRef.current;
    if (!wrap || !el || !ptr || reduced || typeof matchMedia !== "function") return;
    const detach = behavior?.(el);
    if (typeof requestAnimationFrame !== "function") return () => detach?.();
    let inside = false;
    let raf = 0;
    let t0 = -1;
    let last: Element | null = null;
    let cx = 0;
    let cy = 0;
    const show = (x: number, y: number) => {
      const w = wrap.getBoundingClientRect();
      cx = w.left + x;
      cy = w.top + y;
      ptr.style.opacity = hidePtr ? "0" : "1";
      ptr.style.transform = `translate(${x}px, ${y}px)`;
      const hit = typeof document.elementFromPoint === "function" ? document.elementFromPoint(cx, cy) : null;
      const tgt = hit && el.contains(hit) ? hit : el;
      if (last && last !== tgt) last.dispatchEvent(ev("pointerout", cx, cy, true, tgt));
      tgt.dispatchEvent(ev("pointermove", cx, cy));
      last = tgt;
    };
    const api: Api = {
      root: el,
      at: (fx, fy) => {
        const w = wrap.getBoundingClientRect();
        show(fx * w.width, fy * w.height);
      },
      atEl: (target, dx = 0, dy = 0) => {
        if (!target) return;
        const w = wrap.getBoundingClientRect();
        const r = target.getBoundingClientRect();
        show(r.left - w.left + r.width / 2 + dx, r.top - w.top + r.height / 2 + dy);
      },
      away: () => {
        ptr.style.opacity = "0";
        last?.dispatchEvent(ev("pointerout", cx, cy, true, null));
        el.dispatchEvent(ev("pointerleave", cx, cy, false));
        last = null;
      },
      down: () => (last ?? el).dispatchEvent(ev("pointerdown", cx, cy)),
    };
    const onEnter = () => {
      inside = true;
      api.away();
      script(-1, api);
    };
    const onLeave = () => {
      inside = false;
    };
    wrap.addEventListener("pointerenter", onEnter);
    wrap.addEventListener("pointerleave", onLeave);
    const loop = (now: number) => {
      if (t0 < 0) t0 = now;
      if (!inside) script((now - t0) / 1000, api);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      wrap.removeEventListener("pointerenter", onEnter);
      wrap.removeEventListener("pointerleave", onLeave);
      api.away();
      script(-1, api);
      detach?.();
    };
  }, [reduced, behavior, script, hidePtr]);
  return (
    <Frame id={id} {...p}>
      <div className="se-pv-mouse-wrap" ref={wrapRef}>
        <div className={`se-pv-mouse-area ${cls}`} ref={areaRef}>
          {children}
        </div>
        <i className="se-pv-mouse-ptr" ref={ptrRef} aria-hidden="true" />
      </div>
    </Frame>
  );
}

const orbit = (t: number, rx: number, ry: number, speed = 1): [number, number] => [0.5 + rx * Math.cos(t * speed), 0.5 + ry * Math.sin(t * speed * 1.2)];
const all = (root: HTMLElement, sel: string) => Array.from(root.querySelectorAll(sel));
/** Sets the state class on exactly one element of a list (or on none). */
const only = (items: Element[], cls: string, index: number) => items.forEach((e, i) => e.classList.toggle(cls, i === index));

function Copy(): ReactElement {
  return (
    <>
      <span className="se-pv-eyebrow">This week</span>
      <h3 className="se-pv-title">Plan your week</h3>
      <p className="se-pv-text">Pick a day, add a task and see it here.</p>
    </>
  );
}

/* ---------- magnetic-button ---------- */
const magneticScript: Script = (t, api) => {
  if (t < 0) return;
  const r = 0.12 + 0.18 * (0.5 + 0.5 * Math.sin(t * 0.7));
  api.at(0.5 + r * 1.3 * Math.cos(t * 1.4), 0.5 + r * 1.5 * Math.sin(t * 1.4));
};
function magneticButton(p: PreviewProps): ReactElement {
  return (
    <Live id="magnetic-button" p={p} cls="se-pv-stage se-pv-stage--paper" behavior={attachMagnetic} script={magneticScript}>
      <button type="button" className="se-pv-button se-magnetic-button">
        Add task
      </button>
    </Live>
  );
}

/* ---------- 3d-tilt ---------- */
const tiltScript: Script = (t, api) => {
  if (t < 0) return;
  const phase = t % 7;
  if (phase > 5.6) return api.away();
  const [x, y] = orbit(t, 0.2, 0.22, 1.1);
  api.at(x, y);
};
function tilt(p: PreviewProps): ReactElement {
  return (
    <Live id="3d-tilt" p={p} cls="se-pv-stage se-pv-stage--paper" behavior={attachTilt} script={tiltScript}>
      <div className="se-pv-card se-pv-surface se-3d-tilt">
        <Copy />
      </div>
    </Live>
  );
}

/* ---------- hover-reveal ---------- */
const ROWS = ["Write the report", "Call the studio", "Book the train"];
const revealScript: Script = (t, api) => {
  const rows = all(api.root, ".se-hover-reveal");
  if (t < 0) return only(rows, "se-hover-reveal--on", -1);
  const i = Math.floor(t / 1.6) % 4;
  only(rows, "se-hover-reveal--on", i === 3 ? -1 : i);
  if (i === 3) api.away();
  else api.atEl(rows[i], 40, 0);
};
function hoverReveal(p: PreviewProps): ReactElement {
  return (
    <Live id="hover-reveal" p={p} cls="se-pv-page" script={revealScript}>
      <span className="se-pv-eyebrow">This week</span>
      {ROWS.map((r, i) => (
        <div key={r} className={`se-hover-reveal se-pv-mouse-row${p.reducedMotion && i === 0 ? " se-hover-reveal--on" : ""}`} tabIndex={0}>
          <span>{r}</span>
          <span className="se-hover-reveal__more">
            <span className="se-pv-mouse-chip">Edit</span>
            <span className="se-pv-mouse-chip">Done</span>
          </span>
        </div>
      ))}
    </Live>
  );
}

/* ---------- hover-lift ---------- */
const liftScript: Script = (t, api) => {
  const cards = all(api.root, ".se-hover-lift");
  if (t < 0) return only(cards, "se-hover-lift--on", -1);
  const i = Math.floor(t / 1.5) % 4;
  only(cards, "se-hover-lift--on", i === 3 ? -1 : i);
  if (i === 3) api.away();
  else api.atEl(cards[i]);
};
function hoverLift(p: PreviewProps): ReactElement {
  return (
    <Live id="hover-lift" p={p} cls="se-pv-stage se-pv-stage--paper se-pv-mouse-cards" script={liftScript}>
      {["Mon", "Tue", "Wed"].map((d, i) => (
        <div key={d} className={`se-hover-lift se-pv-mouse-mini${p.reducedMotion && i === 1 ? " se-hover-lift--on" : ""}`} tabIndex={0}>
          <b>{d}</b>
          <span>{i + 2} tasks</span>
        </div>
      ))}
    </Live>
  );
}

/* ---------- cursor-trail ---------- */
const trailScript: Script = (t, api) => {
  if (t < 0) return;
  const [x, y] = orbit(t, 0.36, 0.32, 1.5);
  api.at(x, y);
};
function cursorTrail(p: PreviewProps): ReactElement {
  return (
    <Live id="cursor-trail" p={p} cls="se-pv-stage se-pv-stage--paper se-cursor-trail" behavior={attachTrail} script={trailScript}>
      <div>
        <Copy />
      </div>
    </Live>
  );
}

/* ---------- custom-cursor ---------- */
const cursorScript: Script = (t, api) => {
  if (t < 0) return;
  const btn = api.root.querySelector(".se-pv-button");
  if (t % 6 < 3) api.atEl(btn, 4 * Math.sin(t * 3), 3);
  else {
    const [x, y] = orbit(t, 0.3, 0.25, 1.2);
    api.at(x, y);
  }
};
function customCursor(p: PreviewProps): ReactElement {
  return (
    <Live id="custom-cursor" p={p} cls="se-pv-stage se-pv-stage--paper se-custom-cursor" behavior={attachCursor} script={cursorScript} hidePtr>
      <div>
        <Copy />
        <button type="button" className="se-pv-button">
          Add task
        </button>
      </div>
    </Live>
  );
}

/* ---------- image-magnifier ---------- */
const magnifierScript: Script = (t, api) => {
  if (t < 0) return;
  const [x, y] = orbit(t, 0.3, 0.28, 0.9);
  api.at(x, y);
};
function imageMagnifier(p: PreviewProps): ReactElement {
  return (
    <Live id="image-magnifier" p={p} cls="se-image-magnifier" behavior={attachMagnifier} script={magnifierScript}>
      <div className="se-pv-mouse-art" aria-hidden="true">
        <i />
        <i />
        <b>Aa</b>
      </div>
    </Live>
  );
}

/* ---------- ripple ---------- */
const rippleScript: Script = (t, api) => {
  if (t < 0) {
    delete api.root.dataset.fired;
    return;
  }
  const btns = all(api.root, ".se-ripple");
  const step = Math.floor(t / 1.8);
  api.atEl(btns[step % btns.length], ((step * 17) % 30) - 15, 4);
  if (t - step * 1.8 > 0.8 && api.root.dataset.fired !== String(step)) {
    api.root.dataset.fired = String(step);
    api.down();
  }
};
function ripple(p: PreviewProps): ReactElement {
  return (
    <Live id="ripple" p={p} cls="se-pv-stage se-pv-stage--paper se-pv-mouse-cards" behavior={attachRipple} script={rippleScript}>
      <button type="button" className="se-pv-button se-ripple">
        Add task
      </button>
      <button type="button" className="se-pv-button se-pv-mouse-quiet se-ripple">
        Done
      </button>
    </Live>
  );
}

/* ---------- particle-trail ---------- */
function particleTrail(p: PreviewProps): ReactElement {
  return (
    <Live id="particle-trail" p={p} cls="se-pv-stage se-pv-stage--paper se-particle-trail" behavior={attachParticles} script={trailScript}>
      <div>
        <Copy />
      </div>
    </Live>
  );
}

/* ---------- cursor-following-gradient ---------- */
const gradientScript: Script = (t, api) => {
  if (t < 0) return;
  const [x, y] = orbit(t, 0.28, 0.26, 1);
  api.at(x, y);
};
function cursorFollowingGradient(p: PreviewProps): ReactElement {
  return (
    <Live id="cursor-following-gradient" p={p} cls="se-pv-stage se-pv-stage--paper" behavior={attachGradient} script={gradientScript}>
      <div className="se-pv-card se-pv-surface se-cursor-following-gradient">
        <Copy />
      </div>
    </Live>
  );
}

/* ---------- tooltip ---------- */
const TIPS: [string, string][] = [
  ["Edit", "Rename the task"],
  ["Share", "Copy the link"],
  ["More", "More actions"],
];
const tipScript: Script = (t, api) => {
  const boxes = all(api.root, ".se-tooltip");
  if (t < 0) return only(boxes, "se-tooltip--on", -1);
  const i = Math.floor(t / 1.6) % 4;
  only(boxes, "se-tooltip--on", i === 3 ? -1 : i);
  if (i === 3) api.away();
  else api.atEl(boxes[i]);
};
function tooltip(p: PreviewProps): ReactElement {
  return (
    <Live id="tooltip" p={p} cls="se-pv-stage se-pv-stage--paper se-pv-mouse-cards" script={tipScript}>
      {TIPS.map(([label, tip], i) => (
        <span key={label} className={`se-tooltip${p.reducedMotion && i === 0 ? " se-tooltip--on" : ""}`}>
          <button type="button" className="se-pv-button" aria-describedby={`se-pv-tip-${i}`}>
            {label}
          </button>
          <span id={`se-pv-tip-${i}`} role="tooltip" className="se-tooltip__tip">
            {tip}
          </span>
        </span>
      ))}
    </Live>
  );
}

/* ---------- focus-ring ---------- */
const focusScript: Script = (t, api) => {
  const items = all(api.root, "input, button");
  if (t < 0) return only(items, "se-focus-ring--on", -1);
  only(items, "se-focus-ring--on", Math.floor(t / 1.3) % items.length);
};
function focusRing(p: PreviewProps): ReactElement {
  return (
    <Live id="focus-ring" p={p} cls="se-pv-stage se-pv-stage--paper se-focus-ring se-pv-mouse-form" script={focusScript} hidePtr>
      <input className="se-pv-mouse-input" placeholder="New task" aria-label="New task" />
      <button type="button" className="se-pv-button">
        Add task
      </button>
      <button type="button" className="se-pv-button se-pv-mouse-quiet">
        Cancel
      </button>
    </Live>
  );
}

/* ---------- the four new pointer styles: CSS only, so each scene steps a state class by itself and still answers a real pointer ---------- */
const asComp = (C: (p: PreviewProps) => ReactElement) => (p: PreviewProps): ReactElement => <C {...p} />;
const NAV = ["Today", "Week", "Month"];
const CARDS = ["Plan", "Notes", "Tasks", "Files"];

function LinkUnderlineGrowPv(p: PreviewProps): ReactElement {
  const i = useCycle(NAV.length, 1400, p.reducedMotion, 0);
  return (
    <Frame id="link-underline-grow" {...p}>
      <div className="se-pv-stage se-pv-stage--paper se-pv-mouse-n-col">
        <nav className="se-pv-mouse-n-nav" aria-label="Views">
          {NAV.map((n, k) => (
            <a key={n} href="#" className={k === i ? "se-link-underline-grow se-link-underline-grow--on" : "se-link-underline-grow"} onClick={(e) => e.preventDefault()}>
              {n}
            </a>
          ))}
        </nav>
        <p className="se-pv-text">
          Read the <a href="#" className="se-link-underline-grow" onClick={(e) => e.preventDefault()}>plan for your week</a> first.
        </p>
      </div>
    </Frame>
  );
}

function FillSweepButtonPv(p: PreviewProps): ReactElement {
  const i = useCycle(2, 1300, p.reducedMotion, 1);
  return (
    <Frame id="fill-sweep-button" {...p}>
      <div className="se-pv-stage se-pv-stage--paper se-pv-mouse-n-col">
        <button type="button" className={i === 1 ? "se-fill-sweep-button se-fill-sweep-button--on" : "se-fill-sweep-button"}>
          Add task
        </button>
        <button type="button" className="se-fill-sweep-button">
          Cancel
        </button>
      </div>
    </Frame>
  );
}

function DimSiblingsHoverPv(p: PreviewProps): ReactElement {
  const i = useCycle(CARDS.length + 1, 1300, p.reducedMotion, 0);
  return (
    <Frame id="dim-siblings-hover" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-dim-siblings-hover se-pv-mouse-n-grid">
          {CARDS.map((c, k) => (
            <div key={c} tabIndex={0} className={k === i ? "se-pv-mouse-n-tile se-dim-siblings-hover--on" : "se-pv-mouse-n-tile"}>
              {c}
            </div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

function PressSquishPv(p: PreviewProps): ReactElement {
  const i = useCycle(3, 1000, p.reducedMotion, 0);
  return (
    <Frame id="press-squish" {...p}>
      <div className="se-pv-stage se-pv-stage--paper se-press-squish se-pv-mouse-n-col">
        <button type="button" className={i === 1 ? "se-pv-button se-press-squish--on" : "se-pv-button"}>
          Add task
        </button>
        <button type="button" className={i === 2 ? "se-pv-button se-press-squish--on" : "se-pv-button"}>
          Done
        </button>
      </div>
    </Frame>
  );
}

export const previews: PreviewMap = {
  "magnetic-button": magneticButton,
  "3d-tilt": tilt,
  "hover-reveal": hoverReveal,
  "hover-lift": hoverLift,
  "cursor-trail": cursorTrail,
  "custom-cursor": customCursor,
  "image-magnifier": imageMagnifier,
  ripple,
  "particle-trail": particleTrail,
  "cursor-following-gradient": cursorFollowingGradient,
  tooltip,
  "focus-ring": focusRing,
  "link-underline-grow": asComp(LinkUnderlineGrowPv),
  "fill-sweep-button": asComp(FillSweepButtonPv),
  "dim-siblings-hover": asComp(DimSiblingsHoverPv),
  "press-squish": asComp(PressSquishPv),
};
