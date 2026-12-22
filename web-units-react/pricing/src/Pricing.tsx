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
}

export function Pricing({ heading, plans, linkComponent = "a" }: PricingProps) {
  // A plain <a> takes the route as href; a router link component (React Router's Link) takes it as `to`.
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const linkProps = (to: string) => (linkComponent === "a" ? { href: to } : { to });

  return (
    <section className="gw-pricing">
      {heading ? <h2 className="gw-pricing-heading">{heading}</h2> : null}
      <div className="gw-pricing-grid">
        {/* Keyed by position: two plans, or two features, may have the same words. */}
        {plans.map((p, i) => (
          <div key={i} className={p.featured ? "gw-pricing-plan gw-pricing-featured" : "gw-pricing-plan"}>
            <h3 className="gw-pricing-name">{p.name}</h3>
            <p className="gw-pricing-price-line">
              <span className="gw-pricing-price">{p.price}</span>
              {p.period ? <span className="gw-pricing-period">{`/${p.period}`}</span> : null}
            </p>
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
