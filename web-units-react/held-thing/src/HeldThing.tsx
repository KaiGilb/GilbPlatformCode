/**
 * One held moment: the screen stands still while pictures of the same object cross-fade in one place and
 * short texts change beside it. The movement is CSS (a view timeline), so a built page needs no script.
 * Without it, with reduced motion and on paper, the steps stand under each other, each with its picture.
 */
import { type CSSProperties, type ElementType, type ReactNode } from "react";
import { groundOf, lineSpans, linesOf, type Ground } from "./fit";
import "./held-thing.css";

export interface HeldStep {
  image?: string;
  /** What this view shows. Default "". */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture, drawn instead of `image`. */
  picture?: ReactNode;
  /** CSS object-position of the picture. */
  focus?: string;
  /** A few words, large. A step with no title and no text keeps the words of the step before. */
  title?: string | string[];
  /** Other lines for a narrow screen. */
  phoneLines?: string[];
  /** At most 30 words. */
  text?: string;
}

export interface HeldThingProps {
  /** Three to five views of the same object, from the same camera. */
  steps: HeldStep[];
  /** The accessible name of the section. Default "In steps". */
  label?: string;
  ground?: Ground;
  /** The colour of the words on the ground. */
  ink?: string;
  /** `contain` (default) shows a cut-out object whole; `cover` fills the picture's half to the screen edges. */
  fit?: "contain" | "cover";
  /** The side the object stands on. Default `end`. */
  side?: "start" | "end";
  /** The small step counter. Default true. */
  counter?: boolean;
  /** Default 2. */
  headingLevel?: 1 | 2 | 3;
  /** The first picture loads at once. Set it when this is the first scene on the page. */
  priority?: boolean;
}

const two = (n: number) => String(n).padStart(2, "0");

export function HeldThing({
  steps,
  label = "In steps",
  ground = "page",
  ink,
  fit = "contain",
  side = "end",
  counter = true,
  headingLevel = 2,
  priority = false,
}: HeldThingProps) {
  const Title = `h${headingLevel}` as ElementType;
  const colour = groundOf("gw-held", ground, ink);
  const n = steps.length || 1;
  // The steps that bring words; each one's words stay until the next of them.
  const spoken = steps.map((s, i) => (s.title || s.text || i === 0 ? i : -1)).filter((i) => i >= 0);
  const pct = (i: number, shift: number) => `${Math.round((Math.min(1, Math.max(0, i / n + shift)) * 100) * 100) / 100}%`;

  return (
    <section
      className={`gw-held gw-held-${fit} gw-held-object-${side} ${colour.className}`}
      style={{ ...colour.style, "--gw-held-n": n } as CSSProperties}
      aria-label={label}
    >
      <ol className="gw-held-screen" role="list">
        {steps.map((step, i) => {
          const at = spoken.indexOf(i);
          const next = spoken[at + 1];
          const timing = {
            // The picture: in over 15 % of a step's way, out over the same.
            "--gw-held-in-a": pct(i, -0.14 / n),
            "--gw-held-in-b": pct(i, 0.14 / n),
            "--gw-held-out-a": pct(i + 1, -0.14 / n),
            "--gw-held-out-b": pct(i + 1, 0.14 / n),
            // The words: the old ones leave before the new ones come.
            "--gw-held-say-a": pct(i, 0),
            "--gw-held-say-b": pct(i, 0.12 / n),
            "--gw-held-hush-a": pct(next ?? n, -0.12 / n),
            "--gw-held-hush-b": pct(next ?? n, 0),
          } as CSSProperties;
          const classes = [
            "gw-held-step",
            i === 0 && "gw-held-first",
            i === n - 1 && "gw-held-last",
            at >= 0 && at === spoken.length - 1 && "gw-held-final-words",
          ].filter(Boolean).join(" ");
          const lines = step.title ? linesOf(step.title) : [];
          return (
            <li key={i} className={classes} style={timing}>
              <div className="gw-held-media">
                {step.picture ?? (step.image ? (
                  <img
                    src={step.image}
                    alt={step.imageAlt ?? ""}
                    width={step.imageWidth}
                    height={step.imageHeight}
                    // All views of the held screen are needed as soon as it is reached.
                    loading={priority ? "eager" : "lazy"}
                    fetchPriority={priority && i === 0 ? "high" : undefined}
                    decoding="async"
                    style={step.focus ? { objectPosition: step.focus } : undefined}
                  />
                ) : null)}
              </div>
              {at >= 0 ? (
                <div className="gw-held-words">
                  {lines.length ? <Title className="gw-held-title">{lineSpans("gw-held", lines, step.phoneLines)}</Title> : null}
                  {step.text ? <p className="gw-held-text">{step.text}</p> : null}
                  {counter && spoken.length > 1 ? (
                    <p className="gw-held-count" aria-hidden="true">
                      <span>{two(at + 1)}</span>
                      <span className="gw-held-track">
                        {spoken.map((_, k) => (
                          <span key={k} className={k <= at ? "gw-held-tick gw-held-on" : "gw-held-tick"} />
                        ))}
                      </span>
                      <span>{two(spoken.length)}</span>
                    </p>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
