/**
 * A deck of cards that pin one over another as the page scrolls; a covered card shrinks a little and is
 * veiled, and on wide screens a rail of numbered links marks the active step. Pinning is `position: sticky`
 * and the rest is CSS view timelines, so a built page needs no script. On paper, with reduced motion and on
 * screens too low to pin, the cards are a plain list.
 */
import { useId, type CSSProperties, type ElementType, type ReactNode } from "react";
import "./deck.css";

export interface DeckStep {
  title: string;
  body?: string;
  /** A small phase label drawn top-left by the default card. */
  tag?: string;
}

export interface StickyCardDeckProps {
  /** The cards, in order. Keep titles distinct. */
  steps: DeckStep[];
  /** How much a covered card shrinks at full cover. Default 0.045 (4.5 %). */
  scaleBack?: number;
  /** The veil's opacity on a card at full cover. Default 0.12, so the text under it stays readable. */
  veil?: number;
  /** Attributes put on the default card's tag row, title row and paragraph. */
  contentAttrs?: Record<string, string | undefined>;
  /** Your own card content, instead of the tag, number, title and paragraph. */
  card?: (slot: { step: DeckStep; index: number; number: string }) => ReactNode;
  /** The level of the default card's title. Default 3. */
  headingLevel?: 2 | 3 | 4 | 5 | 6;
  /** The rail's accessible name. Default "Steps". */
  railLabel?: string;
}

const num = (i: number) => String(i + 1).padStart(2, "0");
const name = (i: number) => `--gw-deck-${i}`;

export function StickyCardDeck({
  steps,
  scaleBack = 0.045,
  veil = 0.12,
  contentAttrs = {},
  card,
  headingLevel = 3,
  railLabel = "Steps",
}: StickyCardDeckProps) {
  const Title = `h${headingLevel}` as ElementType;
  const id = `gw-deck-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const last = steps.length - 1;
  const deckStyle = {
    // Lets a card be animated by the position of a card that is not its ancestor.
    timelineScope: steps.map((_, i) => name(i)).join(", ") || undefined,
    "--gw-deck-scale": 1 - scaleBack,
    "--gw-deck-veil": veil,
  } as CSSProperties;

  return (
    <div className="gw-deck" style={deckStyle}>
      {steps.length > 1 ? (
        <nav className="gw-deck-rail" aria-label={railLabel}>
          <div className="gw-deck-rail-inner">
            {steps.map((step, i) => (
              <a
                key={step.title}
                href={`#${id}-${i + 1}`}
                className={i === 0 ? "gw-deck-tick gw-deck-tick-first" : i === last ? "gw-deck-tick gw-deck-tick-last" : "gw-deck-tick"}
                aria-label={`${num(i)} ${step.title}`}
                style={{ "--gw-deck-own": name(i), "--gw-deck-next": name(i + 1) } as CSSProperties}
              >
                {num(i)}
              </a>
            ))}
          </div>
        </nav>
      ) : null}
      {steps.map((step, i) => (
        <Card key={step.title} index={i} id={`${id}-${i + 1}`} covered={i < last}>
          {card ? (
            card({ step, index: i, number: num(i) })
          ) : (
            <>
              {step.tag ? (
                <div {...contentAttrs} className="gw-deck-tag-row">
                  <span className="gw-deck-pill">
                    <span className="gw-deck-dot" aria-hidden="true" />
                    {step.tag}
                  </span>
                </div>
              ) : null}
              <div {...contentAttrs} className="gw-deck-head">
                <span className="gw-deck-num" aria-hidden="true">
                  {num(i)}
                </span>
                <Title className="gw-deck-title">{step.title}</Title>
              </div>
              <div className="gw-deck-keyline" aria-hidden="true" />
              {step.body ? (
                <p {...contentAttrs} className="gw-deck-body">
                  {step.body}
                </p>
              ) : null}
            </>
          )}
        </Card>
      ))}
    </div>
  );
}

function Card({ index, id, covered, children }: { index: number; id: string; covered: boolean; children: ReactNode }) {
  const style = {
    "--gw-deck-i": index,
    viewTimelineName: name(index),
    "--gw-deck-next": name(index + 1),
  } as CSSProperties;
  return (
    <>
      {/* The link target stays in the flow: a pinned card itself cannot be scrolled to. */}
      <span id={id} className="gw-deck-anchor" style={{ "--gw-deck-i": index } as CSSProperties} />
      <article className={covered ? "gw-deck-card gw-deck-covered" : "gw-deck-card"} style={style}>
        {children}
        {covered ? <div className="gw-deck-veil" aria-hidden="true" /> : null}
      </article>
    </>
  );
}
