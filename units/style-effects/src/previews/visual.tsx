import type { ReactElement } from "react";
import type { PreviewMap, PreviewProps } from "../types";
import { Frame } from "./Frame";
import "../recipes/bento-grid/style.css";
import "../recipes/glassmorphism/style.css";
import "../recipes/neumorphism/style.css";
import "../recipes/claymorphism/style.css";
import "../recipes/neobrutalism/style.css";
import "../recipes/mesh-gradient/style.css";
import "../recipes/aurora-gradient/style.css";
import "../recipes/film-grain/style.css";
import "../recipes/halftone/style.css";
import "../recipes/duotone/style.css";
import "../recipes/minimal-swiss/style.css";
import "../recipes/dot-grid-background/style.css";
import "../recipes/dark-mode-switch/style.css";

/** The same small piece of text on every scene, so the eye compares the styles and not the words. */
function Copy({ title = "Plan your week", button = "Add task" }: { title?: string; button?: string }) {
  return (
    <>
      <span className="se-pv-eyebrow">This week</span>
      <h3 className="se-pv-title">{title}</h3>
      <p className="se-pv-text">Pick a day, add a task and see it here.</p>
      <button type="button" className="se-pv-button">
        {button}
      </button>
    </>
  );
}

function bento(p: PreviewProps): ReactElement {
  return (
    <Frame id="bento-grid" {...p}>
      <div className="se-pv-scene se-pv-bento-wrap">
        <div className="se-bento-grid se-pv-bento">
          <div className="se-bento-grid__big se-bento-grid__accent">
            <span className="se-pv-tile-label">Today</span>
            <span className="se-pv-tile-num">8 tasks</span>
            <div className="se-pv-bars" aria-hidden="true">
              <i style={{ height: "40%" }} />
              <i style={{ height: "70%" }} />
              <i style={{ height: "55%" }} />
              <i style={{ height: "90%" }} />
              <i style={{ height: "65%" }} />
            </div>
          </div>
          <div className="se-bento-grid__wide">
            <span className="se-pv-tile-label">Focus</span>
            <span className="se-pv-tile-num">2 h 10 m</span>
          </div>
          <div className="se-bento-grid__tall">
            <span className="se-pv-tile-label">Team</span>
            <div className="se-pv-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
          </div>
          <div>
            <span className="se-pv-tile-label">Done</span>
            <span className="se-pv-tile-num">24</span>
          </div>
          <div className="se-bento-grid__wide">
            <span className="se-pv-tile-label">Notes</span>
            <span className="se-pv-text">Call Anna on Friday.</span>
          </div>
          <div>
            <span className="se-pv-tile-label">Streak</span>
            <span className="se-pv-tile-num">6 d</span>
          </div>
        </div>
      </div>
    </Frame>
  );
}

function glassmorphism(p: PreviewProps): ReactElement {
  return (
    <Frame id="glassmorphism" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <span className="se-pv-blob se-pv-blob--a" />
        <span className="se-pv-blob se-pv-blob--b" />
        <div className="se-glassmorphism se-pv-card">
          <Copy />
        </div>
      </div>
    </Frame>
  );
}

function neumorphism(p: PreviewProps): ReactElement {
  return (
    <Frame id="neumorphism" {...p}>
      <div className="se-pv-stage se-pv-stage--neu">
        <div className="se-neumorphism se-pv-card">
          <span className="se-pv-eyebrow">This week</span>
          <h3 className="se-pv-title">Plan your week</h3>
          <input className="se-pv-field se-neumorphism__pressed" aria-label="Task" placeholder="New task" readOnly />
          <button type="button" className="se-pv-button">
            Add task
          </button>
        </div>
      </div>
    </Frame>
  );
}

function claymorphism(p: PreviewProps): ReactElement {
  return (
    <Frame id="claymorphism" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-claymorphism se-pv-card">
          <Copy />
        </div>
      </div>
    </Frame>
  );
}

function neobrutalism(p: PreviewProps): ReactElement {
  return (
    <Frame id="neobrutalism" {...p}>
      <div className="se-pv-stage se-pv-stage--paper">
        <div className="se-neobrutalism se-pv-card">
          <Copy />
        </div>
      </div>
    </Frame>
  );
}

function meshGradient(p: PreviewProps): ReactElement {
  return (
    <Frame id="mesh-gradient" {...p}>
      <div className="se-mesh-gradient se-pv-stage">
        <div className="card se-pv-card">
          <Copy />
        </div>
      </div>
    </Frame>
  );
}

function auroraGradient(p: PreviewProps): ReactElement {
  return (
    <Frame id="aurora-gradient" {...p}>
      <div className="se-aurora-gradient se-pv-stage">
        <div className="se-pv-card">
          <span className="se-pv-eyebrow">Welcome back</span>
          <h3 className="se-pv-title">Plan your week</h3>
          <p className="se-pv-text">Pick a day, add a task and see it here.</p>
          <button type="button" className="se-pv-button">
            Sign in
          </button>
        </div>
      </div>
    </Frame>
  );
}

function filmGrain(p: PreviewProps): ReactElement {
  return (
    <Frame id="film-grain" {...p}>
      <div className="se-film-grain se-pv-stage se-pv-wash">
        <div className="se-pv-card se-pv-surface">
          <Copy />
        </div>
      </div>
    </Frame>
  );
}

function halftone(p: PreviewProps): ReactElement {
  return (
    <Frame id="halftone" {...p}>
      <div className="se-halftone se-pv-photo">
        <span className="se-pv-picture" />
      </div>
    </Frame>
  );
}

function duotone(p: PreviewProps): ReactElement {
  return (
    <Frame id="duotone" {...p}>
      <div className="se-duotone se-pv-photo">
        <span className="se-pv-picture" />
      </div>
    </Frame>
  );
}

function minimalSwiss(p: PreviewProps): ReactElement {
  return (
    <Frame id="minimal-swiss" {...p}>
      <div className="se-minimal-swiss se-pv-scene se-pv-page">
        <div className="se-pv-bar">
          <span className="se-minimal-swiss__label">Weekly</span>
          <span className="se-minimal-swiss__label">04</span>
        </div>
        <h3 className="se-pv-swiss-big">Plan your week</h3>
        <div className="se-pv-swiss-grid">
          <div className="card">
            <span className="se-minimal-swiss__label">Today</span>
            <p className="se-pv-text">Eight tasks, two done.</p>
          </div>
          <div className="card">
            <span className="se-minimal-swiss__label">Next</span>
            <p className="se-pv-text">Call Anna on Friday.</p>
          </div>
        </div>
        <div>
          <button type="button" className="se-pv-button">
            Add task
          </button>
        </div>
      </div>
    </Frame>
  );
}

function dotGrid(p: PreviewProps): ReactElement {
  return (
    <Frame id="dot-grid-background" {...p}>
      <div className="se-dot-grid-background se-pv-stage">
        <div className="se-pv-card se-pv-surface">
          <Copy title="Board notes" button="Add note" />
        </div>
      </div>
    </Frame>
  );
}

function darkModeSwitch(p: PreviewProps): ReactElement {
  return (
    <Frame id="dark-mode-switch" {...p}>
      <div className="se-dark-mode-switch se-pv-scene se-pv-modes">
        <div className="se-pv-mode">
          <span className="se-pv-switch">
            <i />
            Light
          </span>
          <span className="se-pv-line" />
          <span className="se-pv-line se-pv-line--short" />
        </div>
        <div className="se-pv-mode se-pv-mode--dark">
          <span className="se-pv-switch">
            <i />
            Dark
          </span>
          <span className="se-pv-line" />
          <span className="se-pv-line se-pv-line--short" />
        </div>
      </div>
    </Frame>
  );
}

export const visualPreviews: PreviewMap = {
  "bento-grid": bento,
  glassmorphism,
  neumorphism,
  claymorphism,
  neobrutalism,
  "mesh-gradient": meshGradient,
  "aurora-gradient": auroraGradient,
  "film-grain": filmGrain,
  halftone,
  duotone,
  "minimal-swiss": minimalSwiss,
  "dot-grid-background": dotGrid,
  "dark-mode-switch": darkModeSwitch,
};
