/**
 * Questions a site's visitors often ask, each a native `<details>`: its `<summary>` is the question and
 * opens the answer in place below it. It needs no script; with JavaScript off it works the same.
 */
import type { FaqGroup, FaqItem } from "./types";
import "./faq.css";

export interface FaqProps {
  heading?: string;
  /** The questions. Leave out when `groups` is given. */
  items?: FaqItem[];
  /** Questions under headings of their own, drawn after `items`. */
  groups?: FaqGroup[];
  /** "plus-minus" draws two bars that turn from + to minus when open, instead of the + that turns to a cross. */
  icon?: "plus-cross" | "plus-minus";
  /** A CSS length put on each summary, so a question reached by Tab stops clear of a fixed header. */
  scrollMarginTop?: string;
  /** The first question is open when the page is drawn. */
  openFirst?: boolean;
  /** The heading's level; group headings are one lower. Without `heading`, group headings use this level. Default 2. */
  headingLevel?: 2 | 3;
  /** The headings' alignment. Default `start`. */
  align?: "center" | "start";
}

export function Faq({ heading, items = [], groups = [], icon = "plus-cross", scrollMarginTop, openFirst, headingLevel = 2, align = "start" }: FaqProps) {
  const Heading = `h${headingLevel}` as "h2" | "h3";
  const Group = `h${heading ? headingLevel + 1 : headingLevel}` as "h2" | "h3" | "h4";
  const list = (questions: FaqItem[], first: boolean) => (
    <div className="gw-faq-list">
      {questions.map((item, i) => (
        <details key={i} className="gw-faq-item" open={(openFirst && first && i === 0) || undefined}>
          <summary className="gw-faq-q" style={scrollMarginTop ? { scrollMarginTop } : undefined}>
            {item.q}
            {icon === "plus-minus" ? (
              <span className="gw-faq-sign gw-faq-bars" aria-hidden="true" />
            ) : (
              <span className="gw-faq-sign" aria-hidden="true">+</span>
            )}
          </summary>
          <p className="gw-faq-a">{item.a}</p>
        </details>
      ))}
    </div>
  );
  return (
    <section className={align === "center" ? "gw-faq gw-faq-align-center" : "gw-faq"}>
      {heading ? <Heading className="gw-faq-heading">{heading}</Heading> : null}
      {items.length || !groups.length ? list(items, true) : null}
      {groups.map((group, i) => (
        <div key={i} className="gw-faq-group">
          <Group className="gw-faq-group-heading">{group.heading}</Group>
          {list(group.items, i === 0 && items.length === 0)}
        </div>
      ))}
    </section>
  );
}
