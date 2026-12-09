import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import type { PreviewMap, PreviewProps } from "../types";
import { Frame } from "./Frame";
import { attach as attachSpotlight } from "../recipes/spotlight/behavior.js";
import "../recipes/glow/style.css";
import "../recipes/inner-shadow/style.css";
import "../recipes/layered-shadows/style.css";
import "../recipes/ambient-shadow/style.css";
import "../recipes/backdrop-blur/style.css";
import "../recipes/spotlight/style.css";
import "../recipes/gradient-border/style.css";
import "../recipes/specular-highlight/style.css";
import "../recipes/chromatic-aberration/style.css";
import "../recipes/liquid-glass/style.css";
import "../recipes/shimmer/style.css";
import "./previews-lighting.css";
import "../recipes/scanlines/style.css";
import "../recipes/neon-sign/style.css";
import "../recipes/border-beam/style.css";

/** The live previews of the "lighting" category, keyed by style id. See src/recipes/RECIPE-GUIDE.md. */

function Lines() {
  return (
    <>
      <span className="se-pv-line" />
      <span className="se-pv-line se-pv-line--short" />
    </>
  );
}

function glow(p: PreviewProps): ReactElement {
  return (
    <Frame id="glow" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-card se-pv-surface se-pv-lighting-card">
          <h3 className="se-pv-title">Plan your week</h3>
          <p className="se-pv-text">Pick a day, add a task and see it here.</p>
          <button type="button" className="se-pv-button se-glow">
            Add task
          </button>
        </div>
      </div>
    </Frame>
  );
}

function innerShadow(p: PreviewProps): ReactElement {
  return (
    <Frame id="inner-shadow" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-card se-pv-lighting-card">
          <span className="se-pv-eyebrow">Task</span>
          <div className="se-pv-field se-inner-shadow se-pv-lighting-input">Call Anna on Friday</div>
          <div className="se-pv-lighting-row">
            <button type="button" className="se-pv-lighting-plain se-inner-shadow" aria-pressed="true">
              Pressed
            </button>
            <button type="button" className="se-pv-lighting-plain">
              Add task
            </button>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function layered(p: PreviewProps): ReactElement {
  return (
    <Frame id="layered-shadows" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-lighting-pair">
          <div className="se-pv-card se-pv-surface se-layered-shadows">
            <span className="se-pv-eyebrow">This week</span>
            <h3 className="se-pv-title">Plan your week</h3>
            <Lines />
          </div>
        </div>
      </div>
    </Frame>
  );
}

function ambient(p: PreviewProps): ReactElement {
  return (
    <Frame id="ambient-shadow" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-lighting-pair">
          <div className="se-pv-card se-pv-surface se-ambient-shadow">
            <span className="se-pv-eyebrow">This week</span>
            <h3 className="se-pv-title">Plan your week</h3>
            <Lines />
          </div>
        </div>
      </div>
    </Frame>
  );
}

function backdropBlur(p: PreviewProps): ReactElement {
  return (
    <Frame id="backdrop-blur" {...p}>
      <div className="se-pv-stage se-pv-lighting-behind">
        <i className="se-pv-lighting-shape se-pv-lighting-shape--a" />
        <i className="se-pv-lighting-shape se-pv-lighting-shape--b" />
        <i className="se-pv-lighting-shape se-pv-lighting-shape--c" />
        <div className="se-backdrop-blur se-pv-lighting-bar">
          <strong>Plan your week</strong>
          <span>Add task</span>
        </div>
      </div>
    </Frame>
  );
}

function Spot({ reducedMotion }: { reducedMotion: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion) return;
    const detach = attachSpotlight(el);
    // Until the person points at it, a fake pointer walks a slow loop so the light is visible at a glance.
    let real = false;
    let t = 0;
    const cards = [...el.querySelectorAll<HTMLElement>(".se-spotlight")];
    const timer = setInterval(() => {
      if (real) return;
      t += 0.035;
      const box = el.getBoundingClientRect();
      const x = box.left + box.width * (0.5 + 0.42 * Math.cos(t));
      const y = box.top + box.height * (0.5 + 0.3 * Math.sin(t * 1.3));
      for (const c of cards) {
        const r = c.getBoundingClientRect();
        c.style.setProperty("--se-spotlight-x", `${x - r.left}px`);
        c.style.setProperty("--se-spotlight-y", `${y - r.top}px`);
      }
    }, 40);
    const onIn = () => {
      real = true;
    };
    const onOut = () => {
      real = false;
    };
    el.addEventListener("pointerenter", onIn);
    el.addEventListener("pointerleave", onOut);
    return () => {
      clearInterval(timer);
      el.removeEventListener("pointerenter", onIn);
      el.removeEventListener("pointerleave", onOut);
      detach();
    };
  }, [reducedMotion]);
  return (
    <div className="se-pv-lighting-grid" ref={ref}>
      {["Today", "Focus", "Team", "Notes"].map((t) => (
        <div key={t} className="se-spotlight se-pv-surface se-pv-lighting-tile">
          <span className="se-pv-eyebrow">{t}</span>
          <Lines />
        </div>
      ))}
    </div>
  );
}

function spotlight(p: PreviewProps): ReactElement {
  return (
    <Frame id="spotlight" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <Spot reducedMotion={p.reducedMotion} />
      </div>
    </Frame>
  );
}

function gradientBorder(p: PreviewProps): ReactElement {
  return (
    <Frame id="gradient-border" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-card se-gradient-border se-pv-lighting-card">
          <span className="se-pv-eyebrow">Featured</span>
          <h3 className="se-pv-title">Plan your week</h3>
          <p className="se-pv-text">Pick a day, add a task and see it here.</p>
          <button type="button" className="se-pv-lighting-plain se-gradient-border">
            Add task
          </button>
        </div>
      </div>
    </Frame>
  );
}

function specular(p: PreviewProps): ReactElement {
  return (
    <Frame id="specular-highlight" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-lighting-row">
          <button type="button" className="se-pv-button se-pv-lighting-big se-specular-highlight">
            Add task
          </button>
          <span className="se-pv-lighting-badge se-specular-highlight">New</span>
          <span className="se-pv-lighting-badge se-specular-highlight">Done</span>
        </div>
      </div>
    </Frame>
  );
}

function chromatic(p: PreviewProps): ReactElement {
  return (
    <Frame id="chromatic-aberration" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-lighting-split">
          <h3 className="se-pv-title se-pv-lighting-display se-chromatic-aberration">Plan your week</h3>
          <div className="se-chromatic-aberration se-pv-lighting-pic">
            <span className="se-pv-picture" />
          </div>
        </div>
      </div>
    </Frame>
  );
}

function liquid(p: PreviewProps): ReactElement {
  return (
    <Frame id="liquid-glass" {...p}>
      <div className="se-pv-stage se-pv-wash">
        <i className="se-pv-blob se-pv-blob--a" />
        <i className="se-pv-blob se-pv-blob--b" />
        <div className="se-liquid-glass se-pv-lighting-glass">
          <strong>Plan your week</strong>
          <span>Add task</span>
        </div>
      </div>
    </Frame>
  );
}

function shimmer(p: PreviewProps): ReactElement {
  return (
    <Frame id="shimmer" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-card se-pv-surface se-pv-lighting-card">
          <div className="se-pv-lighting-skel se-shimmer" />
          <div className="se-pv-lighting-skel se-pv-lighting-skel--short se-shimmer" />
          <span className="se-pv-lighting-badge se-pv-lighting-badge--solid se-shimmer">Loading</span>
        </div>
      </div>
    </Frame>
  );
}

function scanlines(p: PreviewProps): ReactElement {
  return (
    <Frame id="scanlines" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-scanlines se-pv-lighting-hero">
          <span className="se-pv-picture" />
          <h3 className="se-pv-title se-pv-lighting-hero-title">Plan your week</h3>
        </div>
      </div>
    </Frame>
  );
}

function neonSign(p: PreviewProps): ReactElement {
  return (
    <Frame id="neon-sign" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-neon-sign">
          <h3 className="se-pv-title se-neon-sign__text">Plan your week</h3>
        </div>
      </div>
    </Frame>
  );
}

function borderBeam(p: PreviewProps): ReactElement {
  return (
    <Frame id="border-beam" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-pv-card se-pv-surface se-pv-lighting-card se-border-beam">
          <span className="se-pv-eyebrow">Pro plan</span>
          <h3 className="se-pv-title">Plan your week</h3>
          <p className="se-pv-text">Pick a day, add a task and see it here.</p>
          <button type="button" className="se-pv-button">
            Add task
          </button>
        </div>
      </div>
    </Frame>
  );
}

export const previews: PreviewMap = {
  glow,
  "inner-shadow": innerShadow,
  "layered-shadows": layered,
  "ambient-shadow": ambient,
  "backdrop-blur": backdropBlur,
  spotlight,
  "gradient-border": gradientBorder,
  "specular-highlight": specular,
  "chromatic-aberration": chromatic,
  "liquid-glass": liquid,
  shimmer,
  scanlines,
  "neon-sign": neonSign,
  "border-beam": borderBeam,
};
