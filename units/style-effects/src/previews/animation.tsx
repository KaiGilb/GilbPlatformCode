import { useEffect, useRef, useState, type ReactElement } from "react";
import type { PreviewMap, PreviewProps } from "../types";
import { Frame } from "./Frame";
import "./previews-animation.css";
import "../recipes/staggered/style.css";
import "../recipes/spring/style.css";
import "../recipes/easing/style.css";
import "../recipes/fade-in/style.css";
import "../recipes/slide-in/style.css";
import "../recipes/scale/style.css";
import "../recipes/morphing/style.css";
import "../recipes/shared-element-transition/style.css";
import "../recipes/flip/style.css";
import "../recipes/overshoot/style.css";
import "../recipes/hitstop/style.css";
import "../recipes/impact-frame/style.css";
import "../recipes/page-transition/style.css";
import "../recipes/confetti/style.css";
import "../recipes/reduced-motion/style.css";
import { attach as attachSharedElement } from "../recipes/shared-element-transition/behavior.js";
import { attach as attachFlip } from "../recipes/flip/behavior.js";
import { attach as attachHitstop } from "../recipes/hitstop/behavior.js";
import { attach as attachImpact } from "../recipes/impact-frame/behavior.js";
import { attach as attachConfetti } from "../recipes/confetti/behavior.js";

/** The live previews of the "animation" category, keyed by style id. See src/recipes/RECIPE-GUIDE.md. */

/** A counter that goes up every `ms` and stays at 0 while motion is reduced. It replays a scene so the effect reads without any interaction. */
function useTick(ms: number, still: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (still) {
      setN(0);
      return;
    }
    const t = setInterval(() => setN((v) => v + 1), ms);
    return () => clearInterval(t);
  }, [ms, still]);
  return n;
}

/** Calls `fn` every `ms` (and once soon after mount) until unmounted; never when motion is reduced. */
function useAuto(fn: () => void, ms: number, still: boolean, first = 700): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (still) return;
    const a = setTimeout(() => ref.current(), first);
    const b = setInterval(() => ref.current(), ms);
    return () => {
      clearTimeout(a);
      clearInterval(b);
    };
  }, [ms, still, first]);
}

const TASKS: readonly [string, string][] = [
  ["Write the brief", "Today"],
  ["Review the draft", "Tue"],
  ["Send the invoice", "Wed"],
  ["Plan the trip", "Fri"],
];

function Staggered(p: PreviewProps): ReactElement {
  const tick = useTick(3000, p.reducedMotion);
  return (
    <Frame id="staggered" {...p}>
      <div className="se-pv-scene se-pv-animation-stage">
        <ul className="se-staggered se-pv-animation-list" key={tick}>
          {TASKS.map(([t, d]) => (
            <li key={t} className="se-pv-animation-row">
              <span>{t}</span>
              <span className="se-pv-animation-tag">{d}</span>
            </li>
          ))}
        </ul>
      </div>
    </Frame>
  );
}

function Spring(p: PreviewProps): ReactElement {
  const tick = useTick(1700, p.reducedMotion);
  const open = p.reducedMotion || tick % 2 === 1;
  return (
    <Frame id="spring" {...p}>
      <div className="se-pv-scene se-pv-animation-stage se-spring">
        <button type="button" className="se-pv-button">
          Add task
        </button>
        <div className="se-spring__pop se-pv-animation-card" data-open={open ? "true" : "false"}>
          <span className="se-pv-animation-label">New task</span>
          <p className="se-pv-text">Pick a day, add a task and see it here.</p>
        </div>
      </div>
    </Frame>
  );
}

function Easing(p: PreviewProps): ReactElement {
  const tick = useTick(1500, p.reducedMotion);
  const end = tick % 2 === 1;
  return (
    <Frame id="easing" {...p}>
      <div className="se-pv-scene se-pv-animation-stage se-easing">
        <span className="se-pv-animation-label">Linear</span>
        <div className="se-pv-animation-track">
          <i className="se-pv-animation-dot se-easing__item" data-end={end} style={{ transitionTimingFunction: "linear" }} />
        </div>
        <span className="se-pv-animation-label">With easing</span>
        <div className="se-pv-animation-track">
          <i className="se-pv-animation-dot se-easing__item" data-end={end} />
        </div>
      </div>
    </Frame>
  );
}

function FadeIn(p: PreviewProps): ReactElement {
  const tick = useTick(2600, p.reducedMotion);
  return (
    <Frame id="fade-in" {...p}>
      <div className="se-pv-scene se-pv-animation-stage">
        <div className="se-fade-in se-pv-animation-card" key={tick}>
          <h3 className="se-pv-title">Plan your week</h3>
          <p className="se-pv-text">Pick a day, add a task and see it here.</p>
        </div>
      </div>
    </Frame>
  );
}

function SlideIn(p: PreviewProps): ReactElement {
  const tick = useTick(2800, p.reducedMotion);
  return (
    <Frame id="slide-in" {...p}>
      <div className="se-pv-scene se-pv-animation-stage">
        <div className="se-slide-in se-pv-animation-fill" key={tick}>
          <div className="se-pv-animation-card">
            <h3 className="se-pv-title">Plan your week</h3>
            <p className="se-pv-text">Pick a day, add a task and see it here.</p>
          </div>
          <button type="button" className="se-pv-button">
            Add task
          </button>
        </div>
      </div>
    </Frame>
  );
}

function Scale(p: PreviewProps): ReactElement {
  const tick = useTick(1300, p.reducedMotion);
  const hover = tick % 3 === 1;
  const press = tick % 3 === 2;
  return (
    <Frame id="scale" {...p}>
      <div className="se-pv-scene se-pv-animation-stage">
        <div className="se-scale se-scale--pop se-pv-animation-card" key={Math.floor(tick / 3)}>
          <h3 className="se-pv-title">Plan your week</h3>
          <p className="se-pv-text">Pick a day, add a task and see it here.</p>
        </div>
        <button type="button" className={`se-pv-button se-scale${hover ? " se-scale--on" : ""}`} style={press ? { transform: "scale(calc(100% - var(--se-scale-amount, 6%)))" } : undefined}>
          Add task
        </button>
      </div>
    </Frame>
  );
}

function Morphing(p: PreviewProps): ReactElement {
  const tick = useTick(1700, p.reducedMotion);
  const [clicked, setClicked] = useState(false);
  const open = p.reducedMotion ? clicked : clicked !== (tick % 2 === 1);
  return (
    <Frame id="morphing" {...p}>
      <div className="se-pv-scene se-pv-animation-stage">
        <button type="button" className="se-morphing" aria-expanded={open} aria-label="Add task" onClick={() => setClicked((c) => !c)}>
          <span className="se-morphing__icon" aria-hidden="true" />
        </button>
        <span className="se-pv-animation-label">{open ? "Close" : "Add task"}</span>
      </div>
    </Frame>
  );
}

function SharedElement(p: PreviewProps): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (p.reducedMotion || !root.current) return;
    return attachSharedElement(root.current);
  }, [p.reducedMotion]);
  useAuto(
    () => {
      const el = root.current;
      if (!el) return;
      const target = el.hasAttribute("data-se-open") ? ".se-shared-element-transition__back" : ".se-shared-element-transition__item";
      el.querySelector<HTMLElement>(target)?.click();
    },
    3800,
    p.reducedMotion,
    1200,
  );
  return (
    <Frame id="shared-element-transition" {...p}>
      <div className="se-pv-scene se-pv-animation-stage">
        <div className="se-shared-element-transition se-pv-animation-fill" ref={root}>
          <div className="se-shared-element-transition__list se-pv-animation-tiles">
            {["Mon", "Tue", "Wed"].map((d) => (
              <button key={d} type="button" className="se-shared-element-transition__item se-pv-animation-tile">
                {d}
              </button>
            ))}
          </div>
          <div className="se-shared-element-transition__detail se-pv-animation-detail">
            <strong>Monday</strong>
            <span className="se-pv-text">Pick a day, add a task and see it here.</span>
            <button type="button" className="se-shared-element-transition__back se-pv-animation-back">
              Back
            </button>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function Flip(p: PreviewProps): ReactElement {
  const list = useRef<HTMLUListElement>(null);
  const [order, setOrder] = useState(TASKS.map((t) => t[0]));
  useEffect(() => {
    if (p.reducedMotion || !list.current) return;
    return attachFlip(list.current);
  }, [p.reducedMotion]);
  useAuto(() => setOrder((o) => [...o.slice(1), o[0]!]), 1800, p.reducedMotion, 1000);
  return (
    <Frame id="flip" {...p}>
      <div className="se-pv-scene se-pv-animation-stage">
        <ul className="se-flip se-pv-animation-list" ref={list}>
          {order.map((t) => (
            <li key={t} className="se-pv-animation-row">
              <span>{t}</span>
            </li>
          ))}
        </ul>
      </div>
    </Frame>
  );
}

function Overshoot(p: PreviewProps): ReactElement {
  const tick = useTick(2600, p.reducedMotion);
  return (
    <Frame id="overshoot" {...p}>
      <div className="se-pv-scene se-pv-animation-stage se-overshoot">
        <div className="se-overshoot__pop se-pv-animation-card" key={tick}>
          <h3 className="se-pv-title">Plan your week</h3>
          <p className="se-pv-text">Pick a day, add a task and see it here.</p>
        </div>
      </div>
    </Frame>
  );
}

function Hitstop(p: PreviewProps): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (p.reducedMotion || !root.current) return;
    return attachHitstop(root.current);
  }, [p.reducedMotion]);
  useAuto(() => btn.current?.click(), 2300, p.reducedMotion, 900);
  return (
    <Frame id="hitstop" {...p}>
      <div className="se-pv-scene se-pv-animation-stage se-hitstop" ref={root}>
        <div className="se-pv-animation-run">
          <i className={p.reducedMotion ? "se-pv-animation-ball se-pv-animation-ball--still" : "se-pv-animation-ball"} />
        </div>
        <button type="button" className="se-pv-button" ref={btn}>
          Hit
        </button>
      </div>
    </Frame>
  );
}

function ImpactFrame(p: PreviewProps): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (p.reducedMotion || !root.current) return;
    return attachImpact(root.current);
  }, [p.reducedMotion]);
  useAuto(() => btn.current?.click(), 3200, p.reducedMotion, 900);
  return (
    <Frame id="impact-frame" {...p}>
      <div className="se-pv-scene se-pv-animation-stage se-impact-frame" ref={root}>
        <span className="se-pv-animation-big">3 of 3 done</span>
        <button type="button" className="se-pv-button" data-se-impact ref={btn}>
          Finish
        </button>
      </div>
    </Frame>
  );
}

function PageTransition(p: PreviewProps): ReactElement {
  const pages = useRef<HTMLDivElement>(null);
  useAuto(
    () => {
      const el = pages.current;
      if (!el) return;
      const flip = () => {
        el.dataset.page = el.dataset.page === "a" ? "b" : "a";
      };
      const start = (document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<unknown> } }).startViewTransition;
      if (typeof start === "function") start.call(document, flip).ready.catch(() => {});
      else flip();
    },
    3000,
    p.reducedMotion,
    1200,
  );
  return (
    <Frame id="page-transition" {...p}>
      <div className="se-pv-scene se-pv-animation-stage se-page-transition">
        <div className="se-pv-animation-pages" data-page="a" ref={pages}>
          <div className="se-pv-animation-page se-pv-animation-page--a">
            <span className="se-pv-animation-label">Page 1</span>
            <div className="se-pv-animation-card">
              <h3 className="se-pv-title">Plan your week</h3>
              <p className="se-pv-text">Pick a day, add a task and see it here.</p>
            </div>
          </div>
          <div className="se-pv-animation-page se-pv-animation-page--b">
            <span className="se-pv-animation-label">Page 2</span>
            <div className="se-pv-animation-card">
              <h3 className="se-pv-title">Add task</h3>
              <button type="button" className="se-pv-button">
                Save
              </button>
            </div>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function Confetti(p: PreviewProps): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (p.reducedMotion || !root.current) return;
    return attachConfetti(root.current);
  }, [p.reducedMotion]);
  useAuto(() => btn.current?.click(), 3200, p.reducedMotion, 500);
  return (
    <Frame id="confetti" {...p}>
      <div className="se-pv-scene se-pv-animation-stage se-confetti" ref={root}>
        <span className="se-pv-animation-big">All done</span>
        <button type="button" className="se-pv-button" data-se-confetti ref={btn}>
          Mark done
        </button>
      </div>
    </Frame>
  );
}

function ReducedMotion(p: PreviewProps): ReactElement {
  return (
    <Frame id="reduced-motion" {...p}>
      <div className="se-pv-scene se-pv-animation-halves">
        <div className="se-pv-animation-half">
          <span className="se-pv-animation-label">Motion on</span>
          <div className="se-pv-animation-slider">
            <i />
          </div>
        </div>
        <div className="se-pv-animation-half se-reduced-motion se-reduced-motion--on">
          <span className="se-pv-animation-label">Reduced</span>
          <div className="se-pv-animation-slider">
            <i />
          </div>
        </div>
      </div>
    </Frame>
  );
}

export const previews: PreviewMap = {
  staggered: (p) => <Staggered {...p} />,
  spring: (p) => <Spring {...p} />,
  easing: (p) => <Easing {...p} />,
  "fade-in": (p) => <FadeIn {...p} />,
  "slide-in": (p) => <SlideIn {...p} />,
  scale: (p) => <Scale {...p} />,
  morphing: (p) => <Morphing {...p} />,
  "shared-element-transition": (p) => <SharedElement {...p} />,
  flip: (p) => <Flip {...p} />,
  overshoot: (p) => <Overshoot {...p} />,
  hitstop: (p) => <Hitstop {...p} />,
  "impact-frame": (p) => <ImpactFrame {...p} />,
  "page-transition": (p) => <PageTransition {...p} />,
  confetti: (p) => <Confetti {...p} />,
  "reduced-motion": (p) => <ReducedMotion {...p} />,
};
