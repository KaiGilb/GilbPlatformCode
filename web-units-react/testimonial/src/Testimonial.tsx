/**
 * One quoted statement by a named person, with the person's name, an optional role and picture; and a list
 * of them. Plain functions with no state and no effect, so a built page needs no script.
 */
import type { ReactNode } from "react";
import "./testimonial.css";

export interface TestimonialItem {
  quote: string;
  author: string;
  role?: string;
  /** The picture's address; its text alternative is the author's name. */
  avatar?: string;
  /** The site's own picture (for example a responsive `<picture>`), drawn instead of `avatar`. */
  picture?: ReactNode;
}

export type TestimonialLayout = "quote" | "card" | "side";

export interface TestimonialProps extends TestimonialItem {
  /** `quote`: centred large words. `card`: a bordered box. `side`: a large picture beside a large quote. */
  layout?: TestimonialLayout;
}

function Quote({ quote, author, role, avatar, picture, layout }: TestimonialProps) {
  const media = picture ? (
    <div className="gw-testimonial-picture">{picture}</div>
  ) : avatar ? (
    <img className="gw-testimonial-avatar" src={avatar} alt={author} width={40} height={40} loading="lazy" />
  ) : null;
  // `side` needs a picture to stand beside; without one it is drawn as `quote`.
  const side = layout === "side" && media !== null;
  return (
    <>
      {side ? media : null}
      <blockquote className="gw-testimonial-quote">{`“${quote}”`}</blockquote>
      <div className="gw-testimonial-by">
        {side ? null : media}
        <div className="gw-testimonial-who">
          <p className="gw-testimonial-author">{author}</p>
          {role ? <p className="gw-testimonial-role">{role}</p> : null}
        </div>
      </div>
    </>
  );
}

const classes = (p: TestimonialProps) =>
  p.layout === "card" ? "gw-testimonial gw-testimonial-card"
    : p.layout === "side" && (p.picture || p.avatar) ? "gw-testimonial gw-testimonial-side"
      : "gw-testimonial";

export function Testimonial(props: TestimonialProps) {
  return (
    <section className={classes(props)}>
      <Quote {...props} />
    </section>
  );
}

export interface TestimonialsProps {
  heading?: string;
  /** The heading's level. Default 2. */
  headingLevel?: 2 | 3;
  items: TestimonialItem[];
  /** The most quotes in a row. Default 3. No quote is left alone on a row. */
  columns?: 1 | 2 | 3;
  /** How each quote is drawn. Default `card`. */
  layout?: "quote" | "card";
  /** The heading's alignment. Default `center`. */
  align?: "center" | "start";
}

/** The classes that lay out this many quotes with none alone on a row. */
function gridClass(count: number, most: number) {
  const base = "gw-testimonial-grid";
  if (count < 2 || most === 1) return `${base} gw-testimonial-one`;
  if (most === 2) return count % 2 ? `${base} gw-testimonial-one` : `${base} gw-testimonial-pairs`;
  const tail = count % 3 === 2 ? " gw-testimonial-tail-2" : count % 3 === 1 ? " gw-testimonial-tail-4" : "";
  return `${base} gw-testimonial-thirds${count % 2 ? "" : " gw-testimonial-even"}${tail}`;
}

export function Testimonials({ heading, headingLevel = 2, items, columns = 3, layout = "card", align = "center" }: TestimonialsProps) {
  const Heading = `h${headingLevel}` as "h2" | "h3";
  return (
    <section className={align === "start" ? "gw-testimonial-list gw-testimonial-align-start" : "gw-testimonial-list"}>
      {heading ? <Heading className="gw-testimonial-heading">{heading}</Heading> : null}
      <div className={gridClass(items.length, columns)}>
        {items.map((item, i) => (
          <div key={i} className={classes({ ...item, layout })}>
            <Quote {...item} layout={layout} />
          </div>
        ))}
      </div>
    </section>
  );
}
