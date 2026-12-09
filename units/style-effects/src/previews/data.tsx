import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactElement } from "react";
import type { PreviewMap, PreviewProps } from "../types";
import { Frame } from "./Frame";
import "./previews-data.css";
import "../recipes/sparkline-bars/style.css";
import "../recipes/progress-ring/style.css";
import "../recipes/stat-trend-card/style.css";
import "../recipes/sticky-table-head/style.css";
import "../recipes/timeline-rail/style.css";

const vars = (o: Record<string, string | number>) => o as unknown as CSSProperties;

const SERIES = [30, 42, 38, 55, 48, 66, 60, 78, 72, 90];

function sparklineBars(p: PreviewProps): ReactElement {
  return (
    <Frame id="sparkline-bars" {...p}>
      <div className="se-pv-scene se-pv-data-scene">
        <div className="se-pv-data-tile">
          <span className="se-pv-tile-label">Visits</span>
          <span className="se-pv-tile-num">1,284</span>
          <span className="se-sparkline-bars se-pv-data-spark" role="img" aria-label="Visits rise over ten days">
            {SERIES.map((v, i) => (
              <i key={i} style={vars({ "--v": v, "--p": SERIES[Math.max(0, i - 1)]! })} />
            ))}
          </span>
        </div>
      </div>
    </Frame>
  );
}

/** Remounts the ring every few seconds so its fill-in plays again; still when reduced. */
function Ring({ reducedMotion }: { reducedMotion: boolean }) {
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (reducedMotion) return;
    const t = setInterval(() => setRound((r) => r + 1), 3600);
    return () => clearInterval(t);
  }, [reducedMotion]);
  return (
    <div className="se-progress-ring" role="img" aria-label="72 percent done" style={vars({ "--se-progress-ring-value": 72 })}>
      <svg key={round} className="se-progress-ring__svg" viewBox="0 0 100 100" aria-hidden="true">
        <circle className="se-progress-ring__track" cx="50" cy="50" r="42" pathLength="100" />
        <circle className="se-progress-ring__bar" cx="50" cy="50" r="42" pathLength="100" />
      </svg>
      <span>72%</span>
    </div>
  );
}

function progressRing(p: PreviewProps): ReactElement {
  return (
    <Frame id="progress-ring" {...p}>
      <div className="se-pv-scene se-pv-data-scene se-pv-data-row">
        <Ring reducedMotion={p.reducedMotion} />
        <div>
          <span className="se-pv-eyebrow">Goal</span>
          <h3 className="se-pv-title">Weekly tasks</h3>
          <p className="se-pv-text">18 of 25 done.</p>
        </div>
      </div>
    </Frame>
  );
}

function statTrendCard(p: PreviewProps): ReactElement {
  return (
    <Frame id="stat-trend-card" {...p}>
      <div className="se-pv-scene se-pv-data-scene se-pv-data-row">
        <div className="se-stat-trend-card">
          <span className="se-stat-trend-card__label">Revenue</span>
          <span className="se-stat-trend-card__value">$48.2k</span>
          <span className="se-stat-trend-card__delta se-stat-trend-card__delta--up">12.4%</span>
        </div>
        <div className="se-stat-trend-card">
          <span className="se-stat-trend-card__label">Refunds</span>
          <span className="se-stat-trend-card__value">$1.9k</span>
          <span className="se-stat-trend-card__delta se-stat-trend-card__delta--down">3.1%</span>
        </div>
      </div>
    </Frame>
  );
}

const ROWS = ["Anna", "Ben", "Cleo", "Dev", "Eli", "Fay", "Gus", "Hana", "Ivo", "Jo"];

/** Scrolls the table slowly down, across and back, so the pinned header and column are seen at work. The person can still scroll it. */
function useDemoScroll(ref: React.RefObject<HTMLDivElement | null>, reducedMotion: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion) return;
    let t = 0;
    let owned = true;
    const stop = () => {
      owned = false;
    };
    el.addEventListener("wheel", stop, { passive: true });
    el.addEventListener("pointerdown", stop);
    const timer = setInterval(() => {
      if (!owned) return;
      t += 0.035;
      const k = (1 - Math.cos(t)) / 2;
      el.scrollTop = k * (el.scrollHeight - el.clientHeight);
      el.scrollLeft = ((1 - Math.cos(t * 0.5)) / 2) * (el.scrollWidth - el.clientWidth);
    }, 40);
    return () => {
      clearInterval(timer);
      el.removeEventListener("wheel", stop);
      el.removeEventListener("pointerdown", stop);
    };
  }, [ref, reducedMotion]);
}

function StickyTable({ reducedMotion }: { reducedMotion: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useDemoScroll(ref, reducedMotion);
  return (
    <div ref={ref} className="se-sticky-table-head se-pv-data-table" tabIndex={0} role="region" aria-label="People table">
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Team</th>
            <th>Role</th>
            <th>City</th>
            <th>Tasks</th>
            <th>Done</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((n, i) => (
            <tr key={n}>
              <td>{n}</td>
              <td>Team {(i % 3) + 1}</td>
              <td>{i % 2 ? "Designer" : "Engineer"}</td>
              <td>{["Oslo", "Lima", "Pune"][i % 3]}</td>
              <td>{8 + i}</td>
              <td>{4 + (i % 5)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function stickyTableHead(p: PreviewProps): ReactElement {
  return (
    <Frame id="sticky-table-head" {...p}>
      <div className="se-pv-scene se-pv-data-scene">
        <StickyTable reducedMotion={p.reducedMotion} />
      </div>
    </Frame>
  );
}

function timelineRail(p: PreviewProps): ReactElement {
  const events: [string, string][] = [
    ["Today", "Parcel delivered"],
    ["Mon", "Out for delivery"],
    ["Sat", "Left the depot"],
    ["Thu", "Order placed"],
  ];
  return (
    <Frame id="timeline-rail" {...p}>
      <div className="se-pv-scene se-pv-data-scene se-pv-data-timeline">
        <ol className="se-timeline-rail">
          {events.map(([d, t]) => (
            <li key={d}>
              <time>{d}</time>
              {t}
            </li>
          ))}
        </ol>
      </div>
    </Frame>
  );
}

export const previews: PreviewMap = {
  "sparkline-bars": sparklineBars,
  "progress-ring": progressRing,
  "stat-trend-card": statTrendCard,
  "sticky-table-head": stickyTableHead,
  "timeline-rail": timelineRail,
};
