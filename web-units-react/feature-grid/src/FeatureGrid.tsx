/**
 * One tile per point an offering makes: a short title, a line or two, an optional icon and picture. A plain
 * function with no state and no effect, so a built page needs no script.
 */
import type { Feature } from "./types";
import "./feature-grid.css";

export interface FeatureGridProps {
  heading?: string;
  features: Feature[];
  /** The heading's level; tile titles are one lower. Without `heading`, tile titles use this level. Default 2. */
  headingLevel?: 2 | 3;
  /** The heading's alignment. Default `center`. */
  align?: "center" | "start";
  /** `tiles`: bordered boxes. `plain`: no borders. `rows`: title left, text right, one per line. Default `tiles`. */
  layout?: "tiles" | "plain" | "rows";
  /** `auto`: the columns follow the number of points, so none is left alone on a row. Not for `rows`. */
  columns?: "auto";
  /** For the grid that opens a page: the first row's pictures (`image`) load at once, the first of them first. */
  priority?: boolean;
}

/** The classes that lay out this many tiles with none alone on a row. */
function autoClass(count: number) {
  if (count < 2) return " gw-features-one";
  const tail = count % 3 === 2 ? " gw-features-tail-2" : count % 3 === 1 ? " gw-features-tail-4" : "";
  return ` gw-features-thirds${count % 2 ? "" : " gw-features-even"}${tail}`;
}

export function FeatureGrid({ heading, features, headingLevel = 2, align = "center", layout = "tiles", columns, priority }: FeatureGridProps) {
  const Heading = `h${headingLevel}` as "h2" | "h3";
  const Title = `h${heading ? headingLevel + 1 : headingLevel}` as "h2" | "h3" | "h4";
  const classes = [
    "gw-features",
    layout !== "tiles" && `gw-features-${layout}`,
    align === "start" && "gw-features-align-start",
  ].filter(Boolean).join(" ");
  const grid = `gw-features-grid${columns === "auto" && layout !== "rows" ? ` gw-features-auto${autoClass(features.length)}` : ""}`;
  const firstRow = priority ? (layout === "rows" ? 1 : 3) : 0;
  return (
    <section className={classes}>
      {heading ? <Heading className="gw-features-heading">{heading}</Heading> : null}
      <div className={grid}>
        {features.map((f, i) => (
          <div key={i} className="gw-features-tile">
            {f.picture ? (
              <div className="gw-features-picture">{f.picture}</div>
            ) : f.image ? (
              <img className="gw-features-image" src={f.image} alt={f.imageAlt ?? ""} width={f.imageWidth} height={f.imageHeight} loading={i < firstRow ? "eager" : "lazy"} fetchPriority={priority && i === 0 ? "high" : undefined} />
            ) : null}
            <div className="gw-features-head">
              {f.icon ? <div className="gw-features-icon" aria-hidden="true">{f.icon}</div> : null}
              <Title className="gw-features-title">{f.title}</Title>
            </div>
            <p className="gw-features-text">{f.description}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
