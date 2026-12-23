/**
 * An offering's plans side by side: each column has the plan's name, its price, an optional period, the
 * list of what it includes and an optional button to choose it. A plan marked `featured` gets the accent
 * border and a filled button. A plain function with no state and no effect, so a built page needs no
 * script in the browser.
 */
import type { ElementType } from "react";
import type { Plan } from "./types";
import "./pricing.css";

export interface PricingProps {
  heading?: string;
  plans: Plan[];
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  /** The heading's alignment. Default `center`. */
  align?: "center" | "start";
  /** The heading's level; plan names are one lower. Without `heading`, plan names use this level. */
  headingLevel?: 2 | 3;
  /** `grid`: plans side by side. `rows`: one plan per line on wide screens. Default `grid`. */
  layout?: "grid" | "rows";
  /** `auto`: the columns follow the number of plans, so none is left alone on a row. Grid only. */
  columns?: "auto";
  /** Text size. Default `md`. */
  size?: "md" | "lg";
  /** Words shown on a `featured` plan, for example "Most chosen". */
  featuredLabel?: string;
}

/** The class that sets the columns for this many plans. */
function autoColumns(count: number) {
  if (count <= 4) return `gw-pricing-auto-${Math.max(count, 1)}`;
  return count % 3 === 1 ? "gw-pricing-auto-many gw-pricing-auto-fours" : "gw-pricing-auto-many";
}

export function Pricing({
  heading,
  plans,
  linkComponent = "a",
  align = "center",
  headingLevel,
  layout = "grid",
  columns,
  size = "md",
  featuredLabel,
}: PricingProps) {
  const level = headingLevel ?? 2;
  const Heading = `h${level}` as "h2" | "h3";
  // Plan names are one level under the heading; without one they take its place, so no level is skipped.
  const Name = `h${heading ? level + 1 : level}` as "h2" | "h3" | "h4";
  const classes = [
    "gw-pricing",
    layout === "rows" && "gw-pricing-rows",
    align === "start" && "gw-pricing-align-start",
    size === "lg" && "gw-pricing-size-lg",
  ].filter(Boolean).join(" ");
  const grid = columns === "auto" && layout === "grid" ? `gw-pricing-grid ${autoColumns(plans.length)}` : "gw-pricing-grid";

  // A plain <a> takes the route as href; a router link component (React Router's Link) takes it as `to`.
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const linkProps = (to: string) => (linkComponent === "a" ? { href: to } : { to });

  return (
    <section className={classes}>
      {heading ? <Heading className="gw-pricing-heading">{heading}</Heading> : null}
      <div className={grid}>
        {/* Keyed by position: two plans, or two features, may have the same words. */}
        {plans.map((p, i) => (
          <div key={i} className={p.featured ? "gw-pricing-plan gw-pricing-featured" : "gw-pricing-plan"}>
            <Name className="gw-pricing-name">{p.name}</Name>
            {/* After the name in the page, drawn on the top edge: names stay level across columns. */}
            {p.featured && featuredLabel ? <p className="gw-pricing-badge">{featuredLabel}</p> : null}
            <p className="gw-pricing-price-line">
              <span className="gw-pricing-price">{p.price}</span>
              {p.period ? <span className="gw-pricing-period">{`/${p.period}`}</span> : null}
            </p>
            {p.note ? <p className="gw-pricing-note">{p.note}</p> : null}
            <ul className="gw-pricing-list">
              {p.features.map((feature, j) => (
                <li key={j} className="gw-pricing-item">
                  <span className="gw-pricing-check" aria-hidden="true">✓</span>
                  {feature}
                </li>
              ))}
            </ul>
            {p.ctaLabel ? (
              <Link {...linkProps(p.ctaTo || "/contact/")} className="gw-pricing-cta">
                {p.ctaLabel}
              </Link>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}
