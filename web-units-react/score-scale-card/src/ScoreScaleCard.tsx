/**
 * Stat cards in a grid: a big figure, a title and a line, and on a scored card a bar with a "typical" tick,
 * an "ours" dot, a two-line legend and one plain sentence for screen readers. A plain function, so a built
 * page needs no script.
 */
import type { CSSProperties } from "react";
import { defaultRange, pct, scaleSentence, statGrid } from "./grid";
import type { ScoreStat } from "./types";
import "./score-scale-card.css";

export interface ScoreScaleCardProps {
  items: ScoreStat[];
  /** The title's level. Default 3. */
  headingLevel?: 2 | 3 | 4 | 5 | 6;
  /** Attributes put on every card. */
  cardAttrs?: Record<string, string | undefined>;
  /** The opening words of the screen-reader sentence. */
  rangeText?: (min: string, max: string) => string;
}

export function ScoreScaleCard({ items, headingLevel = 3, cardAttrs = {}, rangeText = defaultRange }: ScoreScaleCardProps) {
  const grid = statGrid(items);
  const Title = `h${headingLevel}` as "h2" | "h3";
  return (
    <ul role="list" className="gw-score" style={{ "--gw-score-lg-cols": grid.lgCols } as CSSProperties}>
      {items.map((stat, i) => {
        const cell = grid.cells[i]!;
        return (
          <li key={i} {...cardAttrs} className="gw-score-card"
            style={{ "--gw-score-span": cell.base, "--gw-score-span-sm": cell.sm, "--gw-score-span-lg": cell.lg } as CSSProperties}>
            <p className="gw-score-value">{stat.value}</p>
            {stat.title || stat.what ? (
              <>
                {stat.title ? <Title className="gw-score-title">{stat.title}</Title> : null}
                {stat.what ? <p className="gw-score-what">{stat.what}</p> : null}
              </>
            ) : stat.label ? (
              <p className="gw-score-label">{stat.label}</p>
            ) : null}
            {stat.scale ? (
              <>
                <div className="gw-score-scale" aria-hidden="true">
                  <div className="gw-score-track">
                    <span className="gw-score-typical" style={{ left: pct(stat.scale.typicalAt) }} />
                    <span className="gw-score-ours" style={{ left: pct(stat.scale.oursAt) }} />
                  </div>
                  <div className="gw-score-ends">
                    <span>{stat.scale.min}</span>
                    <span>{stat.scale.max}</span>
                  </div>
                  <div className="gw-score-legend">
                    <p className="gw-score-legend-typical">
                      <span className="gw-score-swatch"><span className="gw-score-swatch-typical" /></span>
                      <span className="gw-score-legend-text">{stat.scale.typical}</span>
                    </p>
                    <p className="gw-score-legend-ours">
                      <span className="gw-score-swatch"><span className="gw-score-swatch-ours" /></span>
                      <span className="gw-score-legend-text">{stat.scale.ours}</span>
                    </p>
                  </div>
                </div>
                <p className="gw-score-sr">{scaleSentence(stat.scale, rangeText)}</p>
              </>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
