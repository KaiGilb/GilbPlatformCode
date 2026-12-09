/* Previews of the layout category. Only this category's scene classes (se-pv-layout-*) go in previews-layout.css.
   Every scene is drawn with the recipe's own style.css; the interactive ones also run its behavior.js. */
import { useEffect, useRef } from "react";
import type { ReactElement, RefObject } from "react";
import type { PreviewMap, PreviewProps } from "../types";
import { Frame } from "./Frame";
import "./previews-layout.css";
import "../recipes/masonry/style.css";
import "../recipes/split-screen/style.css";
import "../recipes/asymmetric/style.css";
import "../recipes/hero-section/style.css";
import "../recipes/sticky-navigation/style.css";
import "../recipes/responsive-grid/style.css";
import "../recipes/floating-action-button/style.css";
import "../recipes/bottom-sheet/style.css";
import "../recipes/drawer/style.css";
import "../recipes/lightbox/style.css";
import "../recipes/tabs/style.css";
import "../recipes/accordion/style.css";
import "../recipes/carousel/style.css";
import "../recipes/toast-notifications/style.css";
import { attach as attachBottomSheet } from "../recipes/bottom-sheet/behavior.js";
import { attach as attachDrawer } from "../recipes/drawer/behavior.js";
import { attach as attachLightbox } from "../recipes/lightbox/behavior.js";
import { attach as attachTabs } from "../recipes/tabs/behavior.js";
import { attach as attachCarousel } from "../recipes/carousel/behavior.js";
import { attach as attachToast } from "../recipes/toast-notifications/behavior.js";
import { useId } from "react";
import { useCycle, useFit } from "./demoHooks";
import "../recipes/container-query-cards/style.css";
import "../recipes/subgrid-rows/style.css";
import "../recipes/app-shell-sidebar/style.css";
import "../recipes/overlap-collage/style.css";

type Attach = (root: Element, options?: Record<string, unknown>) => () => void;

/** Run the recipe's behavior.js on the element for as long as the preview is mounted. */
function useAttach(ref: RefObject<HTMLElement | null>, fn: Attach, options?: Record<string, unknown>, deps: unknown[] = []) {
  useEffect(() => {
    const el = ref.current;
    return el ? fn(el, options) : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** A gentle automatic demo: step() runs every `ms`. It stops at the first touch of the pointer or keyboard, and then reset() puts the scene back. */
function useDemo(ref: RefObject<HTMLElement | null>, still: boolean, ms: number, step: (el: HTMLElement, n: number) => void, reset?: (el: HTMLElement) => void) {
  useEffect(() => {
    const el = ref.current;
    if (!el || still) return;
    let n = 0;
    const t = setInterval(() => step(el, n++), ms);
    const stop = (e: Event) => {
      if (!e.isTrusted) return; // only a real touch stops the demo
      clearInterval(t);
      reset?.(el);
      el.removeEventListener("pointerdown", stop);
      el.removeEventListener("keydown", stop);
    };
    el.addEventListener("pointerdown", stop);
    el.addEventListener("keydown", stop);
    step(el, n++);
    return () => {
      clearInterval(t);
      el.removeEventListener("pointerdown", stop);
      el.removeEventListener("keydown", stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still]);
}

const flip = (el: Element | null, name: string, on: boolean) => el?.toggleAttribute(name, on);

/** The same short page behind every scene. */
function Page({ title = "Plan your week" }: { title?: string }) {
  return (
    <div className="se-pv-layout-page" aria-hidden="true">
      <b className="se-pv-layout-h">{title}</b>
      <i className="se-pv-layout-line" />
      <i className="se-pv-layout-line se-pv-layout-line--short" />
    </div>
  );
}

function Tile({ n }: { n: number }) {
  return (
    <div className="se-pv-layout-tile">
      <b>Task {n}</b>
      <i className="se-pv-layout-line" />
    </div>
  );
}

function masonry(p: PreviewProps): ReactElement {
  const heights = [34, 58, 44, 70, 38, 52];
  return (
    <Frame id="masonry" {...p}>
      <div className="se-pv-layout-stage">
        <div className="se-masonry">
          {heights.map((h, i) => (
            <div key={i} style={{ height: h }}>
              <b className="se-pv-layout-h">Task {i + 1}</b>
            </div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

function splitScreen(p: PreviewProps): ReactElement {
  return (
    <Frame id="split-screen" {...p}>
      <div className="se-pv-layout-stage se-pv-layout-stage--flush">
        <div className="se-split-screen se-pv-layout-split">
          <div className="se-split-screen__media">
            <b>Plan your week</b>
          </div>
          <div className="se-split-screen__main">
            <b className="se-pv-layout-h">Sign in</b>
            <span className="se-pv-field" />
            <button type="button" className="se-pv-button">Add task</button>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function asymmetric(p: PreviewProps): ReactElement {
  return (
    <Frame id="asymmetric" {...p}>
      <div className="se-pv-layout-stage">
        <div className="se-asymmetric">
          <div className="se-asymmetric__lead">
            <b className="se-pv-layout-h">Plan your week</b>
            <p className="se-pv-text">Pick a day, add a task and see it here.</p>
          </div>
          <div className="se-asymmetric__side"><b>Today</b></div>
          <div className="se-asymmetric__side"><b>Focus</b></div>
          <div className="se-asymmetric__side"><b>Team</b></div>
        </div>
      </div>
    </Frame>
  );
}

function heroSection(p: PreviewProps): ReactElement {
  return (
    <Frame id="hero-section" {...p}>
      <div className="se-pv-layout-stage se-pv-layout-stage--flush">
        <div className="se-hero-section se-pv-layout-hero">
          <h3 className="se-hero-section__title">Plan your week</h3>
          <p className="se-hero-section__text">Pick a day, add a task and see it here.</p>
          <button type="button" className="se-hero-section__action">Add task</button>
        </div>
      </div>
    </Frame>
  );
}

function stickyNavigation(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  // The page scrolls under the bar on its own; the person can scroll it too.
  useDemo(ref, p.reducedMotion, 1800, (el, n) => el.scrollTo?.({ top: n % 2 ? 0 : 70, behavior: "smooth" }), (el) => el.scrollTo?.({ top: 0 }));
  useEffect(() => {
    if (p.reducedMotion) ref.current?.scrollTo?.({ top: 60 });
  }, [p.reducedMotion]);
  return (
    <Frame id="sticky-navigation" {...p}>
      <div className="se-pv-layout-stage se-pv-layout-stage--scroll" ref={ref} tabIndex={0} aria-label="Scrolling page">
        <nav className="se-sticky-navigation">
          <b>Tasks</b>
          <a href="#plan" aria-current="page" onClick={(e) => e.preventDefault()}>Plan</a>
          <a href="#team" onClick={(e) => e.preventDefault()}>Team</a>
        </nav>
        <div className="se-pv-layout-longpage">
          {[1, 2, 3, 4, 5, 6].map((n) => <Tile key={n} n={n} />)}
        </div>
      </div>
    </Frame>
  );
}

function responsiveGrid(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  // The page is drawn 600 px wide and scaled down; its width swings so the columns come and go.
  useDemo(ref, p.reducedMotion, 2000, (el, n) => { el.style.width = n % 2 ? "100%" : "52%"; }, (el) => { el.style.width = "100%"; });
  return (
    <Frame id="responsive-grid" {...p}>
      <div className="se-pv-layout-stage se-pv-layout-stage--scaled">
        <div className="se-pv-layout-resizer" ref={ref}>
          <div className="se-responsive-grid">
            {[1, 2, 3, 4, 5, 6].map((n) => <Tile key={n} n={n} />)}
          </div>
        </div>
      </div>
    </Frame>
  );
}

function floatingActionButton(p: PreviewProps): ReactElement {
  return (
    <Frame id="floating-action-button" {...p}>
      <div className="se-pv-layout-stage">
        <Page />
        <div className="se-pv-layout-tiles"><Tile n={1} /><Tile n={2} /></div>
        <button type="button" className="se-floating-action-button" aria-label="Add task">+</button>
      </div>
    </Frame>
  );
}

/** The scene of an overlay: a small page with an opener, the recipe's scrim and panel, and an auto demo that opens and closes it. */
function overlay(id: "bottom-sheet" | "drawer", fn: Attach, p: PreviewProps, extra = ""): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useAttach(ref, fn, undefined, [p.reducedMotion]);
  useDemo(ref, p.reducedMotion, 1700, (el, n) => flip(el, "data-open", n % 2 === 0), (el) => flip(el, "data-open", false));
  useEffect(() => { if (p.reducedMotion) flip(ref.current, "data-open", true); }, [p.reducedMotion]);
  const grip = id === "bottom-sheet" ? <div className="se-bottom-sheet__grip" /> : null;
  return (
    <Frame id={id} {...p}>
      <div className="se-pv-layout-stage">
        <div className={`se-${id}${extra} se-pv-layout-root`} ref={ref}>
          <Page />
          <button type="button" className="se-pv-button" data-se-open>Add task</button>
          <div className={`se-${id}__scrim`} />
          <div className={`se-${id}__panel`} role="dialog" aria-modal="true" aria-label="Add task" tabIndex={-1}>
            {grip}
            <b className="se-pv-layout-h">Add task</b>
            <p className="se-pv-text">Pick a day, add a task and see it here.</p>
            <button type="button" className="se-pv-button" data-se-close>Close</button>
          </div>
        </div>
      </div>
    </Frame>
  );
}

const bottomSheet = (p: PreviewProps) => overlay("bottom-sheet", attachBottomSheet as Attach, p);
const drawer = (p: PreviewProps) => overlay("drawer", attachDrawer as Attach, p);

function lightbox(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useAttach(ref, attachLightbox as Attach, undefined, [p.reducedMotion]);
  // Demo: open, next picture, close. It sets the same attributes the script does, and leaves the focus alone.
  useDemo(
    ref,
    p.reducedMotion,
    1500,
    (el, n) => {
      const slides = [...el.querySelectorAll<HTMLElement>(".se-lightbox__slide")];
      const at = n % 3 === 1 ? 1 : 0;
      slides.forEach((s, i) => { s.hidden = i !== at; });
      const count = el.querySelector(".se-lightbox__count");
      if (count) count.textContent = `${at + 1} / ${slides.length}`;
      flip(el, "data-open", n % 3 !== 2);
    },
    (el) => flip(el, "data-open", false),
  );
  useEffect(() => { if (p.reducedMotion) flip(ref.current, "data-open", true); }, [p.reducedMotion]);
  return (
    <Frame id="lightbox" {...p}>
      <div className="se-pv-layout-stage">
        <div className="se-lightbox se-pv-layout-root" ref={ref}>
          <b className="se-pv-layout-h">Plan your week</b>
          <div className="se-pv-layout-thumbs">
            {[0, 1, 2].map((n) => (
              <button type="button" key={n} className="se-pv-layout-thumb" data-se-open={n} aria-label={`Open picture ${n + 1}`}>
                <span className="se-pv-picture" />
              </button>
            ))}
          </div>
          <div className="se-lightbox__scrim" />
          <div className="se-lightbox__panel" role="dialog" aria-modal="true" aria-label="Pictures" tabIndex={-1}>
            {[0, 1, 2].map((n) => (
              <figure className="se-lightbox__slide" key={n} hidden={n > 0}>
                <span className="se-pv-picture se-pv-layout-big" />
                <figcaption>Picture {n + 1}</figcaption>
              </figure>
            ))}
            <button type="button" className="se-lightbox__btn" data-se-prev aria-label="Previous">&lsaquo;</button>
            <button type="button" className="se-lightbox__btn" data-se-next aria-label="Next">&rsaquo;</button>
            <button type="button" className="se-lightbox__btn" data-se-close aria-label="Close">&times;</button>
            <div className="se-lightbox__count">1 / 3</div>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function tabs(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useAttach(ref, attachTabs as Attach);
  useDemo(ref, p.reducedMotion, 1800, (el, n) => el.querySelectorAll<HTMLElement>('[role="tab"]')[n % 3]?.click(), (el) => el.querySelector<HTMLElement>('[role="tab"]')?.click());
  const names = ["Today", "Week", "Month"];
  return (
    <Frame id="tabs" {...p}>
      <div className="se-pv-layout-stage">
        <div className="se-tabs" ref={ref}>
          <div role="tablist" aria-label="Plan">
            {names.map((t, i) => (
              <button type="button" role="tab" key={t} id={`se-pv-tab-${i}`} aria-controls={`se-pv-panel-${i}`} aria-selected={i === 0}>{t}</button>
            ))}
          </div>
          {names.map((t, i) => (
            <div role="tabpanel" key={t} id={`se-pv-panel-${i}`} aria-labelledby={`se-pv-tab-${i}`} hidden={i > 0}>
              <b className="se-pv-layout-h">{t}</b>
              <p className="se-pv-text">Pick a day, add a task and see it here.</p>
            </div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

function accordion(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useDemo(ref, p.reducedMotion, 1700, (el, n) => { const d = el.querySelectorAll("details"); d.forEach((x, i) => { x.open = i === n % d.length; }); });
  const q = ["How do I add a task?", "Can I share a plan?", "Where are my notes?"];
  return (
    <Frame id="accordion" {...p}>
      <div className="se-pv-layout-stage">
        <div className="se-accordion" ref={ref}>
          {q.map((t, i) => (
            <details className="se-accordion__item" name="se-pv-faq" key={t} open={i === 0}>
              <summary>{t}</summary>
              <div className="se-accordion__body">Pick a day, add a task and see it here.</div>
            </details>
          ))}
        </div>
      </div>
    </Frame>
  );
}

function carousel(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useAttach(ref, attachCarousel as Attach);
  useDemo(
    ref,
    p.reducedMotion,
    1700,
    (el) => {
      const next = el.querySelector<HTMLButtonElement>("[data-se-next]");
      if (next && !next.disabled) next.click();
      else el.querySelector<HTMLElement>(".se-carousel__track")?.scrollTo?.({ left: 0, behavior: "smooth" });
    },
    (el) => el.querySelector<HTMLElement>(".se-carousel__track")?.scrollTo?.({ left: 0 }),
  );
  return (
    <Frame id="carousel" {...p}>
      <div className="se-pv-layout-stage">
        <div className="se-carousel se-pv-layout-carousel" ref={ref}>
          <div className="se-carousel__track" tabIndex={0} role="region" aria-roledescription="carousel" aria-label="Weekly plan">
            {["Monday", "Tuesday", "Wednesday", "Thursday"].map((d) => (
              <div className="se-carousel__slide" key={d}>
                <b className="se-pv-layout-h">{d}</b>
                <p className="se-pv-text">Pick a day, add a task and see it here.</p>
              </div>
            ))}
          </div>
          <div className="se-carousel__bar">
            <button type="button" className="se-carousel__btn" data-se-prev aria-label="Previous">&lsaquo;</button>
            <div className="se-carousel__dots" />
            <span className="se-carousel__count" aria-live="polite">1 / 4</span>
            <button type="button" className="se-carousel__btn" data-se-next aria-label="Next">&rsaquo;</button>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function toastNotifications(p: PreviewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const say = (message: string) => root.current?.dispatchEvent(new CustomEvent("se-toast", { detail: { message } }));
  useAttach(root, attachToast as Attach, { duration: p.reducedMotion ? 600000 : 2600 }, [p.reducedMotion]);
  useDemo(ref, p.reducedMotion, 2200, (_el, n) => say(n % 2 ? "Task added" : "Saved"));
  useEffect(() => { if (p.reducedMotion) say("Saved"); }, [p.reducedMotion]);
  return (
    <Frame id="toast-notifications" {...p}>
      <div className="se-pv-layout-stage" ref={ref}>
        <Page />
        <button type="button" className="se-pv-button se-pv-layout-self" onClick={() => say("Saved")}>Add task</button>
        <div className="se-toast-notifications" ref={root} />
      </div>
    </Frame>
  );
}

/** The live previews of the "layout" category, keyed by style id. See src/recipes/RECIPE-GUIDE.md. */
/** A preview that uses hooks must be a component: the studio and the tests may call the function directly. */
const comp = (C: (p: PreviewProps) => ReactElement) => (p: PreviewProps): ReactElement => <C {...p} />;

/* ---------- the four new layout styles ---------- */
/** A scene drawn at a fixed design width and shrunk to fit the frame, so a 400 px switch point can be shown in a small box. */
function Fit({ width, children }: { width: number; children: (h: number) => React.ReactNode }): ReactElement {
  const { ref, scale, height } = useFit(width);
  return (
    <div className="se-pv-layout-n-fit" ref={ref}>
      <div className="se-pv-layout-n-fit__in" style={{ width, height, transform: `scale(${scale})` }}>
        {children(height)}
      </div>
    </div>
  );
}

function ContainerQueryCardsPv(p: PreviewProps): ReactElement {
  const i = useCycle(2, 2600, p.reducedMotion, 1);
  return (
    <Frame id="container-query-cards" {...p}>
      <Fit width={480}>
        {() => (
          <div className="se-container-query-cards se-pv-layout-n-cqbox" style={{ width: i === 0 ? 460 : 280 }}>
            <div className="se-container-query-cards__card">
              <div className="se-container-query-cards__media" />
              <div className="se-container-query-cards__body">
                <h3 className="se-pv-title">Plan your week</h3>
                <p className="se-pv-text">Pick a day, add a task and see it here.</p>
              </div>
            </div>
            <span className="se-pv-layout-n-cqnote">{i === 0 ? "a box 460 px wide" : "a box 280 px wide"}</span>
          </div>
        )}
      </Fit>
    </Frame>
  );
}

const PLANS: readonly (readonly [string, string])[] = [
  ["Free", "One person."],
  ["Team", "Share plans with your team."],
  ["Studio", "Every plan and file, and a monthly call."],
];
function SubgridRowsPv(p: PreviewProps): ReactElement {
  const n = Number(p.values.columns ?? 3);
  const cards = Array.from({ length: n }, (_, k) => PLANS[k % PLANS.length]!);
  return (
    <Frame id="subgrid-rows" {...p}>
      <div className="se-pv-stage se-pv-stage--paper se-pv-layout-n-top">
        <div className="se-subgrid-rows">
          {cards.map(([t, d], k) => (
            <div key={k}>
              <h3 className="se-pv-layout-n-h">{t}</h3>
              <p className="se-pv-layout-n-p">{d}</p>
              <button type="button" className="se-pv-button">
                Choose
              </button>
            </div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

function AppShellSidebarPv(p: PreviewProps): ReactElement {
  const i = useCycle(2, 2800, p.reducedMotion, 0);
  const uid = useId().replace(/:/g, "");
  return (
    <Frame id="app-shell-sidebar" {...p}>
      <Fit width={600}>
        {() => (
          <div className="se-pv-layout-n-shellwrap" style={{ width: i === 0 ? 600 : 400 }}>
            <div className="se-app-shell-sidebar" style={{ ["--se-app-shell-sidebar-fold-at" as string]: "480px" }}>
              <div className="se-app-shell-sidebar__top">
                <input type="checkbox" id={uid} className="se-app-shell-sidebar__toggle" aria-label="Menu" />
                <label htmlFor={uid}>Menu</label>
                <strong>My plans</strong>
              </div>
              <div className="se-app-shell-sidebar__body">
                <nav className="se-app-shell-sidebar__side" aria-label="Main">
                  {["Today", "Week", "Files"].map((n) => (
                    <div key={n} className="se-pv-layout-n-navrow">
                      <span aria-hidden="true">{n[0]}</span> {n}
                    </div>
                  ))}
                </nav>
                <main className="se-app-shell-sidebar__main">
                  <h3 className="se-pv-title">Plan your week</h3>
                  <p className="se-pv-text">Pick a day, add a task and see it here.</p>
                </main>
              </div>
            </div>
          </div>
        )}
      </Fit>
    </Frame>
  );
}

function OverlapCollagePv(p: PreviewProps): ReactElement {
  const i = useCycle(4, 1500, p.reducedMotion, 3);
  const on = (k: number) => (k === i ? " se-overlap-collage--on" : "");
  return (
    <Frame id="overlap-collage" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-overlap-collage">
          <div className={`se-pv-layout-n-pic${on(0)}`} tabIndex={0} aria-label="Picture" />
          <div className={`se-pv-layout-n-pic se-pv-layout-n-pic--b${on(1)}`} tabIndex={0} aria-label="Picture" />
          <div className={`se-pv-layout-n-note${on(2)}`} tabIndex={0}>
            <strong>Plan your week</strong>
            <span>Pick a day.</span>
          </div>
        </div>
      </div>
    </Frame>
  );
}

export const previews: PreviewMap = {
  masonry,
  "split-screen": splitScreen,
  asymmetric,
  "hero-section": heroSection,
  "sticky-navigation": comp(stickyNavigation),
  "responsive-grid": comp(responsiveGrid),
  "floating-action-button": floatingActionButton,
  "bottom-sheet": comp(bottomSheet),
  drawer: comp(drawer),
  lightbox: comp(lightbox),
  tabs: comp(tabs),
  accordion: comp(accordion),
  carousel: comp(carousel),
  "toast-notifications": comp(toastNotifications),
  "container-query-cards": comp(ContainerQueryCardsPv),
  "subgrid-rows": comp(SubgridRowsPv),
  "app-shell-sidebar": comp(AppShellSidebarPv),
  "overlap-collage": comp(OverlapCollagePv),
};
