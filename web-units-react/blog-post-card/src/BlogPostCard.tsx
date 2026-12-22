/**
 * One post of a site's blog in a list: a card with an optional cover, date, title, excerpt, tags and reading
 * time. The title is the one link; it covers the whole card, so the card is clickable and is one tab stop.
 * A plain function, so a built page needs no script.
 */
import type { ElementType, ReactNode } from "react";
import "./blog-post-card.css";

export interface BlogPostCardProps {
  title: string;
  /** The post's route. */
  to: string;
  excerpt?: string;
  /** A date string such as `2026-05-28`. */
  date?: string;
  image?: string;
  /** The cover's text alternative. Default the title; `""` marks it as decoration. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture, drawn instead of `image`. */
  picture?: ReactNode;
  /** How the date is written. Default month/day/year in UTC, the same wherever the page is drawn. */
  formatDate?: (date: string) => string;
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  tags?: string[];
  /** The words to show, for example "3 min read". */
  readingTime?: string;
  /** The title's level. Default 3. */
  headingLevel?: 2 | 3 | 4;
  /** `card`: cover on top. `row`: cover at the side. `featured`: large, cover at the side on wide screens. */
  layout?: "card" | "row" | "featured";
}

/** A fixed language and zone, so the built page and the browser write the same day. */
const usDate = (date: string) => new Date(date).toLocaleDateString("en-US", { timeZone: "UTC" });

export function BlogPostCard({
  title, to, excerpt, date, image, imageAlt, imageWidth, imageHeight, picture, formatDate = usDate,
  linkComponent = "a", tags, readingTime, headingLevel = 3, layout = "card",
}: BlogPostCardProps) {
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const Title = `h${headingLevel}` as "h2" | "h3" | "h4";
  const media = picture ? (
    <div className="gw-post-picture">{picture}</div>
  ) : image ? (
    <img className="gw-post-image" src={image} alt={imageAlt ?? title} width={imageWidth} height={imageHeight} loading="lazy" />
  ) : null;
  const classes = ["gw-post", layout !== "card" && `gw-post-${layout}`, media && "gw-post-has-image"].filter(Boolean).join(" ");
  return (
    <article className={classes}>
      {media}
      <div className="gw-post-body">
        {date || readingTime ? (
          <p className="gw-post-date">
            {date ? <time dateTime={date}>{formatDate(date)}</time> : null}
            {date && readingTime ? <span aria-hidden="true"> · </span> : null}
            {readingTime ? <span>{readingTime}</span> : null}
          </p>
        ) : null}
        <Title className="gw-post-title">
          <Link {...(linkComponent === "a" ? { href: to } : { to })} className="gw-post-link">{title}</Link>
        </Title>
        {excerpt ? <p className="gw-post-excerpt">{excerpt}</p> : null}
        {tags?.length ? (
          <ul className="gw-post-tags">
            {tags.map((tag, i) => <li key={i} className="gw-post-tag">{tag}</li>)}
          </ul>
        ) : null}
      </div>
    </article>
  );
}
