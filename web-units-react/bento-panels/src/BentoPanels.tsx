/**
 * Four to seven panels of clearly different size and ground, each with a small label, a short bold line and one
 * sentence, optionally a picture that fills the panel or stands at its foot. The first panel is what a visitor
 * sees first, the second next, the third after that. No row has a hole, for any count. A plain function with
 * no state and no effect, so a built page needs no script.
 */
import type { ElementType, ReactNode } from "react";
import "./bento.css";

export type BentoTone = "brand" | "ink" | "tint" | "deep" | "soft" | "outline";

export interface BentoPanel {
  /** A short word or two, small, over the title. */
  label?: string;
  title: string;
  text?: string;
  /** The panel's ground. Default by its place. */
  tone?: BentoTone;
  /** The picture's address. */
  image?: string;
  /** What the picture shows. Default `""`: the words say what the panel is. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture element, drawn instead of `image`. */
  picture?: ReactNode;
  /** `fill`: the picture covers the panel, the words lie on a shade over it. `foot`: it stands at the panel's foot, like an object. Default `foot`. */
  place?: "fill" | "foot";
  /** A route: the whole panel becomes one link, named by the title. */
  to?: string;
}

export interface BentoPanelsProps {
  /** Made for four to seven; other counts are drawn as even rows. */
  panels: BentoPanel[];
  title?: string;
  eyebrow?: string;
  intro?: string;
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  /** For a part that opens a page: the first panel's picture loads at once, with high priority. */
  priority?: boolean;
  /** The heading's level; panel titles are one lower (this level without a heading). Default 2. */
  headingLevel?: 1 | 2 | 3 | 4 | 5;
  align?: "center" | "start";
}

/** The grounds by place, for each count: one in the brand colour, one near black, tints, one outlined. */
const TONES: Record<number, BentoTone[]> = {
  4: ["brand", "tint", "ink", "outline"],
  5: ["brand", "tint", "ink", "deep", "outline"],
  6: ["brand", "tint", "ink", "deep", "soft", "outline"],
  7: ["brand", "tint", "ink", "deep", "soft", "outline", "tint"],
};

export function BentoPanels({
  panels,
  title,
  eyebrow,
  intro,
  linkComponent = "a",
  priority = false,
  headingLevel = 2,
  align = "start",
}: BentoPanelsProps) {
  const Heading = `h${headingLevel}` as ElementType;
  const Sub = `h${title ? headingLevel + 1 : headingLevel}` as ElementType;
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const tones = TONES[panels.length];

  return (
    <section className={align === "center" ? "gw-bento gw-bento-center" : "gw-bento"}>
      {title || eyebrow || intro ? (
        <div className="gw-bento-head">
          {eyebrow ? <p className="gw-bento-eyebrow">{eyebrow}</p> : null}
          {title ? <Heading className="gw-bento-heading">{title}</Heading> : null}
          {intro ? <p className="gw-bento-intro">{intro}</p> : null}
        </div>
      ) : null}
      <ul className={tones ? `gw-bento-grid gw-bento-of-${panels.length}` : "gw-bento-grid gw-bento-even"} role="list">
        {panels.map((panel, i) => {
          const tone = panel.tone ?? (tones ?? TONES[6]!)[i % (tones?.length ?? 6)]!;
          const has = Boolean(panel.picture || panel.image);
          const place = panel.place ?? "foot";
          const first = priority && i === 0;
          const picture = has ? (
            <div className="gw-bento-picture">
              {panel.picture ?? (
                <img
                  src={panel.image}
                  alt={panel.imageAlt ?? ""}
                  width={panel.imageWidth}
                  height={panel.imageHeight}
                  loading={first ? "eager" : "lazy"}
                  fetchPriority={first ? "high" : undefined}
                  decoding="async"
                />
              )}
            </div>
          ) : null;
          return (
            <li key={panel.title} className={["gw-bento-panel", `gw-bento-${tone}`, has && `gw-bento-${place}`].filter(Boolean).join(" ")}>
              <div className="gw-bento-body">
                {place === "fill" ? picture : null}
                <div className="gw-bento-words">
                  {panel.label ? <p className="gw-bento-label">{panel.label}</p> : null}
                  <Sub className="gw-bento-title">
                    {panel.to ? (
                      <Link {...(linkComponent === "a" ? { href: panel.to } : { to: panel.to })} className="gw-bento-link">
                        {panel.title}
                      </Link>
                    ) : (
                      panel.title
                    )}
                  </Sub>
                  {panel.text ? <p className="gw-bento-text">{panel.text}</p> : null}
                </div>
                {place === "foot" ? picture : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
