import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { PreviewMap, PreviewProps } from "../types";
import { Frame } from "./Frame";
import { attach as attachTypewriter } from "../recipes/typewriter/behavior.js";
import { attach as attachScramble } from "../recipes/text-scramble/behavior.js";
import { attach as attachCountUp } from "../recipes/count-up/behavior.js";
import "../recipes/kinetic/style.css";
import "../recipes/typewriter/style.css";
import "../recipes/text-scramble/style.css";
import "../recipes/gradient-text/style.css";
import "../recipes/text-reveal/style.css";
import "../recipes/marquee/style.css";
import "../recipes/count-up/style.css";
import "../recipes/variable-font-animation/style.css";
import "../recipes/text-stroke/style.css";
import "../recipes/glitch/style.css";
import "../recipes/fluid-type-scale/style.css";
import "../recipes/highlight-marker/style.css";
import "./previews-typography.css";
import "../recipes/balanced-text/style.css";
import "../recipes/drop-cap/style.css";
import "../recipes/odometer/style.css";
import "../recipes/pull-quote/style.css";
import "../recipes/wavy-underline/style.css";
import { attach as attachOdometer } from "../recipes/odometer/behavior.js";

/** The live previews of the "typography" category, keyed by style id. See src/recipes/RECIPE-GUIDE.md. */

type Attach = (root: Element, options?: Record<string, unknown>) => () => void;

/** A counter that ticks every `ms` while `on`; used as a React key so a scene replays now and then. */
function useReplay(ms: number, on: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setN((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms, on]);
  return n;
}

/** Runs a recipe's attach() on the element while the scene is on screen; does nothing under reduced motion. */
function Live({ attach, reducedMotion, className, children, as: Tag = "p" }: { attach: Attach; reducedMotion: boolean; className: string; children: string; as?: "p" | "h3" | "div" }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion) return;
    return attach(el);
  }, [attach, reducedMotion]);
  const Any = Tag as "p";
  return (
    <Any ref={ref as React.RefObject<HTMLParagraphElement>} className={className}>
      {children}
    </Any>
  );
}

function Replay({ ms, p, children }: { ms: number; p: PreviewProps; children: (key: number) => ReactElement }) {
  const n = useReplay(ms, !p.reducedMotion);
  return children(n);
}

function kinetic(p: PreviewProps): ReactElement {
  return (
    <Frame id="kinetic" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <h3 className="se-pv-title se-pv-typography-big se-kinetic" aria-label="Plan your week">
          {["Plan", "your", "week"].map((w, i) => (
            <span key={w} className="se-kinetic__word" style={{ "--i": i } as React.CSSProperties} aria-hidden="true">
              {w}&nbsp;
            </span>
          ))}
        </h3>
      </div>
    </Frame>
  );
}

function typewriter(p: PreviewProps): ReactElement {
  return (
    <Frame id="typewriter" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <Replay ms={4200} p={p}>
          {(n) => (
            <div key={n} className="se-pv-typography-block">
              <span className="se-pv-eyebrow">This week</span>
              <Live attach={attachTypewriter} reducedMotion={p.reducedMotion} className="se-typewriter se-pv-title se-pv-typography-big" as="h3">
                Plan your week
              </Live>
              <p className="se-pv-text">Pick a day, add a task and see it here.</p>
            </div>
          )}
        </Replay>
      </div>
    </Frame>
  );
}

function scramble(p: PreviewProps): ReactElement {
  return (
    <Frame id="text-scramble" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <Replay ms={4200} p={p}>
          {(n) => (
            <div key={n} className="se-pv-typography-block">
              <span className="se-pv-eyebrow">This week</span>
              <Live attach={attachScramble} reducedMotion={p.reducedMotion} className="se-text-scramble se-pv-title se-pv-typography-big" as="h3">
                Plan your week
              </Live>
              <p className="se-pv-text">Pick a day, add a task and see it here.</p>
            </div>
          )}
        </Replay>
      </div>
    </Frame>
  );
}

function gradientText(p: PreviewProps): ReactElement {
  return (
    <Frame id="gradient-text" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-typography-block">
          <span className="se-pv-eyebrow">This week</span>
          <h3 className="se-pv-title se-pv-typography-big">
            Plan your <span className="se-gradient-text">week</span>
          </h3>
          <p className="se-pv-text">Pick a day, add a task and see it here.</p>
        </div>
      </div>
    </Frame>
  );
}

function textReveal(p: PreviewProps): ReactElement {
  return (
    <Frame id="text-reveal" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <Replay ms={4200} p={p}>
          {(n) => (
            <div key={n} className="se-pv-typography-block">
              <h3 className="se-pv-title se-pv-typography-big se-text-reveal">
                <span className="se-text-reveal__line">
                  <span className="se-text-reveal__inner" style={{ "--i": 0 } as React.CSSProperties}>
                    Plan your week
                  </span>
                </span>
                <span className="se-text-reveal__line">
                  <span className="se-text-reveal__inner se-pv-typography-sub" style={{ "--i": 1 } as React.CSSProperties}>
                    Pick a day, add a task
                  </span>
                </span>
              </h3>
            </div>
          )}
        </Replay>
      </div>
    </Frame>
  );
}

function marquee(p: PreviewProps): ReactElement {
  const items = ["Plan your week", "Add a task", "See it here", "Pick a day"];
  return (
    <Frame id="marquee" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-marquee se-pv-typography-strip" tabIndex={0} aria-label="Plan your week, add a task, see it here, pick a day">
          <div className="se-marquee__track">
            {items.map((t) => (
              <span key={t} className="se-pv-typography-chip">
                {t}
              </span>
            ))}
            <span className="se-marquee__copy" aria-hidden="true">
              {items.map((t) => (
                <span key={t} className="se-pv-typography-chip">
                  {t}
                </span>
              ))}
            </span>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function countUp(p: PreviewProps): ReactElement {
  return (
    <Frame id="count-up" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <Replay ms={5000} p={p}>
          {(n) => <Figures key={n} reducedMotion={p.reducedMotion} />}
        </Replay>
      </div>
    </Frame>
  );
}

function Figures({ reducedMotion }: { reducedMotion: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion) return;
    return attachCountUp(el);
  }, [reducedMotion]);
  return (
    <div className="se-pv-typography-figures" ref={ref}>
      <div>
        <strong className="se-count-up se-pv-typography-num" data-count="1240">
          1,240
        </strong>
        <span className="se-pv-eyebrow">Tasks</span>
      </div>
      <div>
        <strong className="se-count-up se-pv-typography-num" data-count="98">
          98%
        </strong>
        <span className="se-pv-eyebrow">Done</span>
      </div>
      <div>
        <strong className="se-count-up se-pv-typography-num" data-count="24">
          24
        </strong>
        <span className="se-pv-eyebrow">Teams</span>
      </div>
    </div>
  );
}

function variableFont(p: PreviewProps): ReactElement {
  return (
    <Frame id="variable-font-animation" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-typography-block">
          <h3 className="se-pv-title se-pv-typography-big se-variable-font-animation se-variable-font-animation--loop" tabIndex={0}>
            Plan your week
          </h3>
          <p className="se-pv-text se-variable-font-animation" tabIndex={0}>
            Hover or tab to this line.
          </p>
        </div>
      </div>
    </Frame>
  );
}

function textStroke(p: PreviewProps): ReactElement {
  return (
    <Frame id="text-stroke" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <p className="se-text-stroke se-pv-typography-display">Week</p>
      </div>
    </Frame>
  );
}

function glitch(p: PreviewProps): ReactElement {
  return (
    <Frame id="glitch" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <h3 className="se-pv-title se-pv-typography-big se-glitch" data-text="Plan your week">
          Plan your week
        </h3>
      </div>
    </Frame>
  );
}

function fluid(p: PreviewProps): ReactElement {
  return (
    <Frame id="fluid-type-scale" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-fluid-type-scale se-pv-typography-ladder">
          <h2 className="se-pv-typography-reset">Plan</h2>
          <h3 className="se-pv-typography-reset">Plan your week</h3>
          <h4 className="se-pv-typography-reset">Plan your week</h4>
          <p className="se-pv-typography-reset">Pick a day, add a task and see it here.</p>
          <small>Grows with the screen</small>
        </div>
      </div>
    </Frame>
  );
}

function marker(p: PreviewProps): ReactElement {
  return (
    <Frame id="highlight-marker" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <Replay ms={4200} p={p}>
          {(n) => (
            <div key={n} className="se-pv-typography-block">
              <h3 className="se-pv-title se-pv-typography-big">Plan your week</h3>
              <p className="se-pv-text se-pv-typography-lead">
                Pick a day, <mark className="se-highlight-marker">add a task</mark> and see it here.
              </p>
            </div>
          )}
        </Replay>
      </div>
    </Frame>
  );
}

function balancedText(p: PreviewProps): ReactElement {
  return (
    <Frame id="balanced-text" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-typography-split">
          <div>
            <span className="se-pv-eyebrow">Plain</span>
            <h3 className="se-pv-title se-pv-typography-small">Plan your week and keep every task on track</h3>
            <p className="se-pv-text">Pick a day, add a task and see it here.</p>
          </div>
          <div className="se-balanced-text">
            <span className="se-pv-eyebrow">Balanced</span>
            <h3 className="se-pv-title se-pv-typography-small">Plan your week and keep every task on track</h3>
            <p className="se-pv-text">Pick a day, add a task and see it here.</p>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function dropCap(p: PreviewProps): ReactElement {
  return (
    <Frame id="drop-cap" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-typography-block">
          <p className="se-pv-text se-pv-typography-lead se-drop-cap">Pick a day, add a task and see it here. A calm week starts with one small plan, written down.</p>
        </div>
      </div>
    </Frame>
  );
}

function Odometer(p: PreviewProps): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || p.reducedMotion) return;
    const detach = attachOdometer(el);
    const sets = [["1,240", "$48.20"], ["1,285", "$51.75"], ["1,372", "$49.10"]];
    let i = 0;
    const t = setInterval(() => {
      i = (i + 1) % sets.length;
      el.querySelectorAll("[data-odometer]").forEach((n, k) => n.setAttribute("data-odometer", sets[i]![k]!));
    }, 2200);
    return () => {
      clearInterval(t);
      detach();
    };
  }, [p.reducedMotion]);
  return (
    <Frame id="odometer" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-typography-figures" ref={box}>
          <div>
            <strong className="se-odometer se-pv-typography-num" data-odometer="1,240">
              1,240
            </strong>
            <span className="se-pv-eyebrow">Tasks</span>
          </div>
          <div>
            <strong className="se-odometer se-pv-typography-num" data-odometer="$48.20">
              $48.20
            </strong>
            <span className="se-pv-eyebrow">Price</span>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function pullQuote(p: PreviewProps): ReactElement {
  return (
    <Frame id="pull-quote" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-typography-article">
          <span className="se-pv-line" />
          <span className="se-pv-line se-pv-line--short" />
          <figure className="se-pull-quote">
            <blockquote className="se-pull-quote__text">Plan the week, then enjoy it.</blockquote>
          </figure>
          <span className="se-pv-line" />
          <span className="se-pv-line se-pv-line--short" />
        </div>
      </div>
    </Frame>
  );
}

function wavyUnderline(p: PreviewProps): ReactElement {
  return (
    <Frame id="wavy-underline" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-typography-block">
          <span className="se-pv-eyebrow">This week</span>
          <p className="se-pv-text se-pv-typography-lead">
            Pick a day, <span className="se-wavy-underline">add a task</span> and see it here.
          </p>
        </div>
      </div>
    </Frame>
  );
}

export const previews: PreviewMap = {
  kinetic,
  typewriter,
  "text-scramble": scramble,
  "gradient-text": gradientText,
  "text-reveal": textReveal,
  marquee,
  "count-up": countUp,
  "variable-font-animation": variableFont,
  "text-stroke": textStroke,
  glitch,
  "fluid-type-scale": fluid,
  "highlight-marker": marker,
  "balanced-text": balancedText,
  "drop-cap": dropCap,
  odometer: (p) => <Odometer {...p} />,
  "pull-quote": pullQuote,
  "wavy-underline": wavyUnderline,
};
