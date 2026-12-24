/**
 * Large pictures of clearly unequal size, edge to edge. `pair`: one very large picture and one small one.
 * `rooms`: three to six in two columns where no row lines up. `plate`: numbered plates on an empty page.
 * A plain function and CSS, so a built page needs no script.
 */
import { useId, type CSSProperties, type ElementType, type ReactNode } from "react";
import "./pairs.css";

export type PairsLook = "pair" | "rooms" | "plate";

export interface PairsPicture {
  /** The picture's address. */
  image?: string;
  /** Default "": say what the picture shows when it carries meaning. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture, drawn instead of `image`. */
  picture?: ReactNode;
  /** CSS object-position of the picture. */
  focus?: string;
  /** `rooms`: the name under the picture. */
  name?: string;
  /** `rooms`: two or three short facts on the line under the name. */
  facts?: string[];
  /** A short line under the picture (`pair`: under the small one, at most 25 words). */
  caption?: string;
  /** Makes the picture and its name or caption a link. Needs a name, caption or `imageAlt`. */
  to?: string;
}

export interface PicturePairsProps {
  pictures: PairsPicture[];
  look?: PairsLook;
  /** A short heading above the pictures. */
  heading?: string;
  /** The heading's level; names are one below it. Default 2. */
  headingLevel?: 1 | 2 | 3 | 4 | 5;
  /** `pair`: the side the large picture stands on. Following pairs take turns. Default `start`. */
  side?: "start" | "end";
  /** `pair`: the two far apart (default) or touching. */
  gap?: "apart" | "touch";
  /** `pair`: the small picture starts lower than the large one. Default true. */
  step?: boolean;
  /** `plate`: a picture that stands on its own is centred (`alone`), wide, or takes turns. Default `auto`. */
  single?: "auto" | "alone" | "wide";
  /** `plate`: the first plate's number. Default 1. */
  startAt?: number;
  /** `page` (default), `ink`, `accent`, or any CSS color. */
  ground?: "page" | "ink" | "accent" | (string & {});
  /** The text color. Set it with your own `ground` color. */
  ink?: string;
  /** The first picture loads at once. Set it when this is the first scene on the page. */
  priority?: boolean;
  linkComponent?: ElementType;
}

/** Heights in svh per column, chosen so that the two columns end together and no row lines up. */
const ROOMS: Record<number, number[][]> = {
  2: [[86], [86]],
  3: [[57, 64], [128]],
  4: [[86, 57], [57, 86]],
  5: [[57, 72, 57], [100, 86]],
  6: [[86, 64, 57], [57, 86, 64]],
};

/** The plates in rows: threes in a row, and what is left over stands alone, first. */
function plateRows(count: number): number[][] {
  const rows: number[][] = [];
  let at = 0;
  for (; at < count % 3; at++) rows.push([at]);
  for (; at < count; at += 3) rows.push([at, at + 1, at + 2]);
  return rows;
}

/** Letters of the longest word, wide ones counted wider, for the size that keeps it on one line. */
function letters(text: string): number {
  return Math.ceil(
    Math.max(1, ...text.split(/[\s\u00ad]+/).map((word) => [...word].reduce((n, c) => n + (/[MWmwÆæŒœ@%]/.test(c) ? 1.5 : c !== c.toLowerCase() ? 1.2 : 1), 0))),
  );
}

export function PicturePairs({
  pictures,
  look = "pair",
  heading,
  headingLevel = 2,
  side = "start",
  gap = "apart",
  step = true,
  single = "auto",
  startAt = 1,
  ground = "page",
  ink,
  priority = false,
  linkComponent = "a",
}: PicturePairsProps) {
  const id = `gw-pairs-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const Heading = `h${headingLevel}` as ElementType;
  const Name = `h${Math.min(6, headingLevel + (heading ? 1 : 0))}` as ElementType;
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const list = look === "rooms" ? pictures.slice(0, 6) : pictures;
  const named = ground === "page" || ground === "ink" || ground === "accent";
  const own: Record<string, string> = {};
  if (!named) own["--gw-pairs-bg"] = ground;
  if (ink) own["--gw-pairs-fg"] = own["--gw-pairs-muted"] = ink;
  if (heading) own["--gw-letters"] = String(letters(heading));

  const figure = (i: number, extra: string, style?: Record<string, string>, label?: string) => {
    const item = list[i]!;
    const eager = priority && i === 0;
    const words = Boolean(item.name || item.caption || item.facts?.length || label);
    const inside = (
      <>
        {item.picture || item.image ? (
          <div className="gw-pairs-media">
            {item.picture ?? (
              <img
                src={item.image}
                alt={item.imageAlt ?? ""}
                width={item.imageWidth}
                height={item.imageHeight}
                loading={eager ? "eager" : "lazy"}
                fetchPriority={eager ? "high" : undefined}
                decoding="async"
                style={item.focus ? { objectPosition: item.focus } : undefined}
              />
            )}
          </div>
        ) : null}
        {words ? (
          <div className="gw-pairs-words">
            {label ? <span className="gw-pairs-number">{label}</span> : null}
            {item.name ? <Name className="gw-pairs-name">{item.name}</Name> : null}
            {item.facts?.length ? <span className="gw-pairs-facts">{item.facts.join(" · ")}</span> : null}
            {item.caption ? <span className="gw-pairs-caption">{item.caption}</span> : null}
          </div>
        ) : null}
      </>
    );
    return (
      <div key={i} className={`gw-pairs-item ${extra}`} style={style as CSSProperties | undefined}>
        {item.to ? (
          <Link {...(linkComponent === "a" ? { href: item.to } : { to: item.to })} className="gw-pairs-link">
            {inside}
          </Link>
        ) : (
          inside
        )}
      </div>
    );
  };

  let body: ReactNode;
  if (look === "rooms") {
    const plan = ROOMS[list.length];
    let at = 0;
    body = plan ? (
      <div className="gw-pairs-rooms" data-count={list.length}>
        {plan.map((heights, c) => (
          <div key={c} className="gw-pairs-column">
            {heights.map((h) => figure(at++, "gw-pairs-room", { "--gw-pairs-h": String(h) }))}
          </div>
        ))}
      </div>
    ) : (
      <div className="gw-pairs-rooms">{list.map((_, i) => figure(i, "gw-pairs-room gw-pairs-only"))}</div>
    );
  } else if (look === "plate") {
    let singles = 0;
    body = plateRows(list.length).map((row) => {
      const kind = row.length === 3 ? "three" : single !== "auto" ? single : singles++ % 2 ? "wide" : "alone";
      return (
        <div key={row[0]} className={`gw-pairs-plates gw-pairs-${kind}`}>
          {row.map((i) => figure(i, "gw-pairs-plate", undefined, String(startAt + i).padStart(2, "0")))}
        </div>
      );
    });
  } else {
    const twos: number[] = [];
    for (let i = 0; i < list.length; i += 2) twos.push(i);
    body = twos.map((i, n) => {
      const end = (side === "end") !== (n % 2 === 1);
      // A last picture without a partner takes the whole width.
      if (i + 1 >= list.length) return (
        <div key={i} className="gw-pairs-full">
          {figure(i, "gw-pairs-whole")}
        </div>
      );
      const classes = ["gw-pairs-two", end && "gw-pairs-end", gap === "touch" && "gw-pairs-touch", step && "gw-pairs-step"];
      return (
        <div key={i} className={classes.filter(Boolean).join(" ")}>
          {figure(i, "gw-pairs-large")}
          {figure(i + 1, "gw-pairs-small")}
        </div>
      );
    });
  }

  return (
    <section
      className={`gw-pairs gw-pairs-look-${look}${named ? ` gw-pairs-on-${ground}` : ""}`}
      style={own as CSSProperties}
      aria-labelledby={heading ? id : undefined}
    >
      {heading ? (
        <Heading className="gw-pairs-heading" id={id}>
          {heading}
        </Heading>
      ) : null}
      {body}
    </section>
  );
}
