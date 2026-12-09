import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode, RefObject } from "react";
import type { PreviewMap, PreviewProps } from "../types";
import { Frame } from "./Frame";
import "./previews-scrolling.css";
import "../recipes/parallax/style.css";
import "../recipes/scroll-reveal/style.css";
import "../recipes/scroll-snap/style.css";
import "../recipes/scroll-driven-animation/style.css";
import "../recipes/sticky-scroll/style.css";
import "../recipes/horizontal-scroll/style.css";
import "../recipes/scroll-progress/style.css";
import "../recipes/scroll-scrubbing/style.css";
import "../recipes/scrollytelling/style.css";
import "../recipes/infinite-scroll/style.css";
import "../recipes/hide-on-scroll-header/style.css";
import "../recipes/back-to-top/style.css";
import "../recipes/pull-to-refresh/style.css";
import { attach as attachStory } from "../recipes/scrollytelling/behavior.js";
import { attach as attachInfinite } from "../recipes/infinite-scroll/behavior.js";
import { attach as attachHeader } from "../recipes/hide-on-scroll-header/behavior.js";
import { attach as attachTop } from "../recipes/back-to-top/behavior.js";
import { attach as attachPull } from "../recipes/pull-to-refresh/behavior.js";
import { useId } from "react";
import { useAutoScroll } from "./demoHooks";
import "../recipes/stuck-header-shadow/style.css";
import "../recipes/scroll-edge-fade/style.css";
import "../recipes/scroll-spy-nav/style.css";
import "../recipes/stacked-cards/style.css";
import { attach as attachSpy } from "../recipes/scroll-spy-nav/behavior.js";

type State = { pos: number; dir: number; hold: number; n: number; t: number };
/** One frame of the automatic demo. dt is in seconds. */
type Step = (el: HTMLElement, dt: number, st: State) => void;
type Behavior = (area: HTMLElement, wrap: HTMLElement) => (() => void) | void;

interface AutoProps {
  id: string;
  p: PreviewProps;
  cls?: string;
  step?: Step;
  behavior?: Behavior;
  /** Run the recipe's behavior.js also under reduced motion (it keeps working there, with no animation of its own). */
  calm?: boolean;
  areaRef?: RefObject<HTMLDivElement | null>;
  after?: ReactNode;
  children: ReactNode;
}

/** A small scrolling box that scrolls itself gently, stops as soon as the person hovers or touches it, and stops for good with reduced motion. */
function Auto({ id, p, cls = "", step, behavior, calm, areaRef, after, children }: AutoProps): ReactElement {
  const ownRef = useRef<HTMLDivElement>(null);
  const ref = areaRef ?? ownRef;
  const wrapRef = useRef<HTMLDivElement>(null);
  const reduced = p.reducedMotion;
  useEffect(() => {
    const el = ref.current;
    const wrap = wrapRef.current;
    if (!el || !wrap || typeof matchMedia !== "function") return;
    const detach = !reduced || calm ? behavior?.(el, wrap) : undefined;
    if (reduced || !step || typeof requestAnimationFrame !== "function") return () => detach?.();
    const st: State = { pos: 0, dir: 1, hold: 0.8, n: 0, t: 0 };
    let inside = false;
    let raf = 0;
    let last = -1;
    const onEnter = () => {
      inside = true;
    };
    const onLeave = () => {
      inside = false;
      st.pos = el.scrollTop; // carry on from where the person left it
    };
    wrap.addEventListener("pointerenter", onEnter);
    wrap.addEventListener("pointerleave", onLeave);
    const loop = (now: number) => {
      const dt = last < 0 ? 0 : Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!inside) step(el, dt, st);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      wrap.removeEventListener("pointerenter", onEnter);
      wrap.removeEventListener("pointerleave", onLeave);
      detach?.();
    };
  }, [reduced, calm, behavior, step, ref]);
  return (
    <Frame id={id} {...p}>
      <div className="se-pv-scrolling-wrap" ref={wrapRef}>
        <div className={`se-pv-scrolling-area ${cls}`} ref={ref} tabIndex={0} aria-label="Preview, scrollable">
          {children}
        </div>
        {after}
      </div>
    </Frame>
  );
}

/** Scroll back and forth along one axis, with a pause at each end. */
const sweep = (axis: "y" | "x", speed = 38): Step => (el, dt, st) => {
  const max = axis === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
  if (max <= 0) return;
  if (st.hold > 0) {
    st.hold -= dt;
    return;
  }
  st.pos = Math.max(0, Math.min(max, st.pos + st.dir * speed * dt));
  if (st.pos <= 0 || st.pos >= max) {
    st.dir *= -1;
    st.hold = 1;
  }
  if (axis === "y") el.scrollTop = st.pos;
  else el.scrollLeft = st.pos;
};

const Lines = ({ n = 2 }: { n?: number }) => (
  <>
    {Array.from({ length: n }, (_, i) => (
      <span key={i} className={i % 2 ? "se-pv-line se-pv-line--short" : "se-pv-line"} />
    ))}
  </>
);
const Fill = ({ n = 3 }: { n?: number }) => (
  <div className="se-pv-scrolling-fill" aria-hidden="true">
    {Array.from({ length: n }, (_, i) => (
      <Lines key={i} n={2} />
    ))}
  </div>
);
const Title = () => <h3 className="se-pv-title">Plan your week</h3>;

/* ---------- parallax ---------- */
function parallax(p: PreviewProps): ReactElement {
  return (
    <Auto id="parallax" p={p} step={sweep("y", 42)}>
      <Fill n={3} />
      <div className="se-parallax se-pv-scrolling-hero">
        <div className="se-parallax__back se-pv-scrolling-back" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <div className="se-parallax__front se-pv-scrolling-front">
          <Title />
        </div>
      </div>
      <Fill n={3} />
    </Auto>
  );
}

/* ---------- scroll-reveal ---------- */
function scrollReveal(p: PreviewProps): ReactElement {
  return (
    <Auto id="scroll-reveal" p={p} step={sweep("y", 46)}>
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
        <div key={d} className="se-scroll-reveal se-pv-scrolling-card">
          <b>{d}</b>
          <Lines />
        </div>
      ))}
    </Auto>
  );
}

/* ---------- scroll-snap ---------- */
const snapStep: Step = (el, dt, st) => {
  const items = el.querySelectorAll<HTMLElement>(".se-scroll-snap__item");
  st.hold -= dt;
  if (st.hold > 0 || items.length === 0) return;
  st.hold = 1.8;
  st.n = (st.n + 1) % items.length;
  el.scrollTo({ top: items[st.n]!.offsetTop, behavior: "smooth" });
};
function scrollSnap(p: PreviewProps): ReactElement {
  return (
    <Auto id="scroll-snap" p={p} cls="se-scroll-snap" step={snapStep}>
      {["Mon", "Tue", "Wed", "Thu"].map((d) => (
        <section key={d} className="se-scroll-snap__item se-pv-scrolling-card se-pv-scrolling-card--tall">
          <b>{d}</b>
          <Lines />
        </section>
      ))}
    </Auto>
  );
}

/* ---------- scroll-driven-animation ---------- */
function scrollDrivenAnimation(p: PreviewProps): ReactElement {
  return (
    <Auto id="scroll-driven-animation" p={p} step={sweep("y", 44)}>
      <Fill n={2} />
      <div className="se-scroll-driven-animation se-pv-scrolling-badge" aria-hidden="true">
        Aa
      </div>
      <Fill n={3} />
      <div className="se-scroll-driven-animation se-pv-scrolling-badge" aria-hidden="true">
        Bb
      </div>
      <Fill n={2} />
    </Auto>
  );
}

/* ---------- sticky-scroll ---------- */
function stickyScroll(p: PreviewProps): ReactElement {
  return (
    <Auto id="sticky-scroll" p={p} cls="se-pv-scrolling-pad" step={sweep("y", 40)}>
      <div className="se-sticky-scroll">
        <div className="se-sticky-scroll__pin se-pv-scrolling-pic" aria-hidden="true">
          Aa
        </div>
        <div className="se-sticky-scroll__story">
          <Title />
          <Fill n={11} />
        </div>
      </div>
    </Auto>
  );
}

/* ---------- horizontal-scroll ---------- */
function horizontalScroll(p: PreviewProps): ReactElement {
  return (
    <Auto id="horizontal-scroll" p={p} cls="se-horizontal-scroll se-pv-scrolling-area--x" step={sweep("x", 55)}>
      {["Mon", "Tue", "Wed", "Thu", "Fri"].map((d) => (
        <div key={d} className="se-horizontal-scroll__item se-pv-scrolling-card">
          <b>{d}</b>
          <Lines />
        </div>
      ))}
    </Auto>
  );
}

/* ---------- scroll-progress ---------- */
function scrollProgress(p: PreviewProps): ReactElement {
  return (
    <Auto id="scroll-progress" p={p} step={sweep("y", 46)}>
      <div className="se-scroll-progress" aria-hidden="true" />
      <div className="se-pv-scrolling-pad">
        <Title />
        <Fill n={11} />
      </div>
    </Auto>
  );
}

/* ---------- scroll-scrubbing ---------- */
function scrollScrubbing(p: PreviewProps): ReactElement {
  return (
    <Auto id="scroll-scrubbing" p={p} cls="se-pv-scrolling-cq" step={sweep("y", 70)}>
      <div className="se-scroll-scrubbing">
        <div className="se-scroll-scrubbing__stage">
          <div className="se-scroll-scrubbing__frame se-pv-scrolling-shape" aria-hidden="true" />
        </div>
      </div>
    </Auto>
  );
}

/* ---------- scrollytelling ---------- */
const STORY = ["Pick a day", "Add a task", "See it here", "Done"];
const storyBehavior: Behavior = (area) => attachStory(area, { scroller: area });
function scrollytelling(p: PreviewProps): ReactElement {
  return (
    <Auto id="scrollytelling" p={p} cls="se-pv-scrolling-pad" behavior={storyBehavior} calm step={sweep("y", 36)}>
      <div className="se-scrollytelling">
        <div className="se-scrollytelling__figure" aria-hidden="true">
          <i />
        </div>
        <div>
          {STORY.map((s) => (
            <div key={s} className="se-scrollytelling__step se-pv-scrolling-step">
              <b>{s}</b>
              <Lines n={1} />
            </div>
          ))}
        </div>
      </div>
    </Auto>
  );
}

/* ---------- infinite-scroll ---------- */
const Row = ({ n }: { n: number }) => (
  <div className="se-infinite-scroll__item se-pv-scrolling-row">
    <b>Task {n}</b>
    <Lines n={1} />
  </div>
);
const feedStep: Step = (el, dt) => {
  el.scrollTop += 46 * dt;
};
function InfiniteDemo(p: PreviewProps): ReactElement {
  const [count, setCount] = useState(6);
  const areaRef = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const behavior = useCallback<Behavior>(
    (area) =>
      attachInfinite(area, {
        scroller: area,
        loadMore: () =>
          new Promise<void>((resolve) => {
            timers.current.push(
              window.setTimeout(() => {
                setCount((c) => c + 4);
                resolve();
              }, 450),
            );
          }),
      }),
    [],
  );
  useEffect(() => {
    if (count < 22) return;
    const id = window.setTimeout(() => {
      setCount(6);
      if (areaRef.current) areaRef.current.scrollTop = 0;
    }, 1200);
    return () => window.clearTimeout(id);
  }, [count]);
  useEffect(
    () => () => {
      timers.current.forEach((t) => window.clearTimeout(t));
    },
    [],
  );
  return (
    <Auto id="infinite-scroll" p={p} cls="se-infinite-scroll se-pv-scrolling-pad" areaRef={areaRef} behavior={behavior} calm step={feedStep}>
      {Array.from({ length: count }, (_, i) => (
        <Row key={i} n={i + 1} />
      ))}
      <span className="se-infinite-scroll__sentinel" />
    </Auto>
  );
}

/* ---------- hide-on-scroll-header ---------- */
const headerBehavior: Behavior = (area) => attachHeader(area, { after: 40 });
function hideOnScrollHeader(p: PreviewProps): ReactElement {
  return (
    <Auto id="hide-on-scroll-header" p={p} behavior={headerBehavior} calm step={sweep("y", 50)}>
      <header className="se-hide-on-scroll-header se-pv-scrolling-header">
        <b>Plan your week</b>
        <span>Menu</span>
      </header>
      <div className="se-pv-scrolling-pad">
        <Fill n={12} />
      </div>
    </Auto>
  );
}

/* ---------- back-to-top ---------- */
const topBehavior: Behavior = (area, wrap) => attachTop(wrap, { scroller: area, after: 80 });
function backToTop(p: PreviewProps): ReactElement {
  return (
    <Auto
      id="back-to-top"
      p={p}
      behavior={topBehavior}
      calm
      step={sweep("y", 50)}
      after={
        <button type="button" className="se-back-to-top se-pv-scrolling-top" aria-label="Back to top">
          Top
        </button>
      }
    >
      <div className="se-pv-scrolling-pad">
        <Title />
        <Fill n={14} />
      </div>
    </Auto>
  );
}

/* ---------- pull-to-refresh ---------- */
/** The automatic demo drags the list down with the mouse events the recipe listens for, then lets go. */
const pullStep: Step = (el, dt, st) => {
  st.t = (st.t + dt) % 5;
  const fire = (type: string, y: number) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY: y }));
  if (st.t < 0.3) st.n = 0;
  if (st.t >= 0.3 && st.n === 0) {
    st.n = 1;
    fire("mousedown", 100);
  } else if (st.n === 1 && st.t < 1.3) fire("mousemove", 100 + 190 * ((st.t - 0.3) / 1));
  else if (st.n === 1) {
    st.n = 2;
    fire("mouseup", 300);
  }
};
function PullDemo(p: PreviewProps): ReactElement {
  const [n, setN] = useState(1);
  const timers = useRef<number[]>([]);
  const behavior = useCallback<Behavior>(
    (area) =>
      attachPull(area, {
        limit: 64,
        onRefresh: () =>
          new Promise<void>((resolve) => {
            timers.current.push(
              window.setTimeout(() => {
                setN((v) => v + 1);
                resolve();
              }, 900),
            );
          }),
      }),
    [],
  );
  useEffect(
    () => () => {
      timers.current.forEach((t) => window.clearTimeout(t));
    },
    [],
  );
  return (
    <Auto id="pull-to-refresh" p={p} cls="se-pull-to-refresh se-pv-scrolling-pad" behavior={behavior} calm step={pullStep}>
      <span className="se-pull-to-refresh__spinner" aria-hidden="true" />
      <div className="se-pull-to-refresh__body">
        <Row n={n + 2} />
        <Row n={n + 1} />
        <Row n={n} />
        <Row n={n - 1 || 99} />
      </div>
    </Auto>
  );
}

/** A preview is called as a plain function, so the two scenes that hold state are components it returns. */
const infiniteScroll = (p: PreviewProps): ReactElement => <InfiniteDemo {...p} />;
const pullToRefresh = (p: PreviewProps): ReactElement => <PullDemo {...p} />;

/* ---------- the four new scrolling styles: each scene is a small box that scrolls itself, and answers a real scroll ---------- */
const asScene = (C: (p: PreviewProps) => ReactElement) => (p: PreviewProps): ReactElement => <C {...p} />;
const LINES = ["Write the report", "Call the studio", "Book the train", "Send the invoice", "Water the plants", "Plan the week", "Read the notes", "Pack the bag"];

function StuckHeaderShadowPv(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useAutoScroll(ref, p.reducedMotion, 0.3);
  return (
    <Frame id="stuck-header-shadow" {...p}>
      <div className="se-pv-scrolling-n-box" ref={ref} tabIndex={0} aria-label="Scrolling list">
        <header className="se-stuck-header-shadow se-pv-scrolling-n-head">Plan your week</header>
        {LINES.map((l) => (
          <p key={l} className="se-pv-scrolling-n-row">
            {l}
          </p>
        ))}
      </div>
    </Frame>
  );
}

function ScrollEdgeFadePv(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const horizontal = p.values.axis === "horizontal";
  useAutoScroll(ref, p.reducedMotion, 0.4, horizontal ? "x" : "y");
  return (
    <Frame id="scroll-edge-fade" {...p}>
      <div className="se-scroll-edge-fade se-pv-scrolling-n-fade">
        <div className={horizontal ? "se-scroll-edge-fade__box se-pv-scrolling-n-chips" : "se-scroll-edge-fade__box"} ref={ref} tabIndex={0} aria-label="Scrolling list">
          {LINES.map((l) => (
            <p key={l} className="se-pv-scrolling-n-row se-pv-scrolling-n-item">
              {l}
            </p>
          ))}
        </div>
      </div>
    </Frame>
  );
}

const SPY = [
  ["Profile", "Name, photo and the few words about you."],
  ["Alerts", "Which news reaches you, and how often."],
  ["Billing", "Your plan, the card and the receipts."],
];

function ScrollSpyNavPv(p: PreviewProps): ReactElement {
  const uid = useId().replace(/:/g, "");
  const navRef = useRef<HTMLElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useAutoScroll(boxRef, p.reducedMotion, 0.55, "y", 10);
  useEffect(() => {
    const nav = navRef.current;
    const box = boxRef.current;
    return nav && box ? attachSpy(nav, { root: box }) : undefined;
  }, []);
  const go = (e: React.MouseEvent, k: number) => {
    e.preventDefault();
    const sec = boxRef.current?.querySelector<HTMLElement>(`#${uid}-${k}`);
    if (sec && boxRef.current) boxRef.current.scrollTop = sec.offsetTop - boxRef.current.offsetTop;
  };
  return (
    <Frame id="scroll-spy-nav" {...p}>
      <div className="se-pv-scrolling-n-spy">
        <nav className="se-scroll-spy-nav" ref={navRef} aria-label="Sections">
          {SPY.map(([t], k) => (
            <a key={t} href={`#${uid}-${k}`} onClick={(e) => go(e, k)}>
              {t}
            </a>
          ))}
        </nav>
        <div className="se-pv-scrolling-n-spybox" ref={boxRef} tabIndex={0} aria-label="Settings sections">
          {SPY.map(([t, d], k) => (
            <section key={t} id={`${uid}-${k}`} className="se-pv-scrolling-n-sec">
              <h3 className="se-pv-title">{t}</h3>
              <p className="se-pv-text">{d}</p>
            </section>
          ))}
        </div>
      </div>
    </Frame>
  );
}

function StackedCardsPv(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useAutoScroll(ref, p.reducedMotion, 0.7, "y", 10);
  return (
    <Frame id="stacked-cards" {...p}>
      <div className="se-pv-scrolling-n-box se-pv-scrolling-n-pad" ref={ref} tabIndex={0} aria-label="Steps">
        <div className="se-stacked-cards">
          {["Step 1. Pick a day", "Step 2. Add a task", "Step 3. Share the plan", "Step 4. Check it off"].map((t) => (
            <div key={t} className="se-pv-scrolling-n-card">
              {t}
            </div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

export const previews: PreviewMap = {
  parallax,
  "scroll-reveal": scrollReveal,
  "scroll-snap": scrollSnap,
  "scroll-driven-animation": scrollDrivenAnimation,
  "sticky-scroll": stickyScroll,
  "horizontal-scroll": horizontalScroll,
  "scroll-progress": scrollProgress,
  "scroll-scrubbing": scrollScrubbing,
  scrollytelling,
  "infinite-scroll": infiniteScroll,
  "hide-on-scroll-header": hideOnScrollHeader,
  "back-to-top": backToTop,
  "pull-to-refresh": pullToRefresh,
  "stuck-header-shadow": asScene(StuckHeaderShadowPv),
  "scroll-edge-fade": asScene(ScrollEdgeFadePv),
  "scroll-spy-nav": asScene(ScrollSpyNavPv),
  "stacked-cards": asScene(StackedCardsPv),
};
