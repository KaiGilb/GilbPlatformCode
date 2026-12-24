/**
 * Four to eight names, each on its own line in large type, with a line of text and a picture. The built page
 * shows every name with its text and picture. The script (`./enhance`) holds the pictures on one side and
 * shows the one of the name you are at.
 */
import { useEffect, useId, useRef, type CSSProperties, type ElementType, type ReactNode } from "react";
import { enhanceShowList } from "./enhance";
import "./list.css";

export interface ShowListItem {
  name: string;
  /** One line, about 12 words. */
  text?: string;
  to?: string;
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
}

export interface ShowListProps {
  /** Four to eight names. More than eight are not drawn. */
  items: ShowListItem[];
  heading?: string;
  /** The heading's level; names are one below it. Without a heading the names take this level. Default 2. */
  headingLevel?: 1 | 2 | 3 | 4 | 5;
  /** The side the names stand on, on a wide screen. Default `start`. */
  side?: "start" | "end";
  /** `page` (default), `ink`, `accent`, or any CSS color. */
  ground?: "page" | "ink" | "accent" | (string & {});
  /** The text color. Set it with your own `ground` color. */
  ink?: string;
  /** The first picture loads at once. Set it when this is the first scene on the page. */
  priority?: boolean;
  linkComponent?: ElementType;
}

/** Letters, wide ones counted wider, for the size that keeps a line from breaking. */
function letters(text: string): number {
  return Math.ceil([...text].reduce((n, c) => n + (/[MWmwÆæŒœ@%]/.test(c) ? 1.5 : c !== c.toLowerCase() ? 1.2 : 1), 0));
}
const longestWord = (text: string) => Math.max(1, ...text.split(/[\s\u00ad]+/).map(letters));

export function ShowList({
  items,
  heading,
  headingLevel = 2,
  side = "start",
  ground = "page",
  ink,
  priority = false,
  linkComponent = "a",
}: ShowListProps) {
  const root = useRef<HTMLElement>(null);
  const id = `gw-list-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const Heading = `h${headingLevel}` as ElementType;
  const Name = `h${Math.min(6, headingLevel + (heading ? 1 : 0))}` as ElementType;
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const list = items.slice(0, 8);
  const pictured = list.some((item) => item.image || item.picture);
  const named = ground === "page" || ground === "ink" || ground === "accent";
  useEffect(() => (root.current ? enhanceShowList(root.current) : undefined), [list.length, pictured]);

  const own: Record<string, string> = {
    "--gw-letters": String(Math.max(1, ...list.map((item) => letters(item.name)))),
  };
  if (heading) own["--gw-head"] = String(longestWord(heading));
  if (!named) own["--gw-list-bg"] = ground;
  if (ink) own["--gw-list-fg"] = own["--gw-list-muted"] = ink;

  return (
    <section
      ref={root}
      className={`gw-list${pictured ? " gw-list-pictured" : ""}${side === "end" ? " gw-list-end" : ""}${named ? ` gw-list-on-${ground}` : ""}`}
      style={own as CSSProperties}
      data-enhance="show-list"
      aria-labelledby={heading ? id : undefined}
    >
      {heading ? (
        <Heading className="gw-list-heading" id={id}>
          {heading}
        </Heading>
      ) : null}
      <ol className="gw-list-items" role="list" style={{ "--gw-count": list.length } as CSSProperties}>
        {list.map((item, i) => {
          const eager = priority && i === 0;
          return (
            <li key={i} className="gw-list-item" role="listitem" style={{ "--gw-row": i + 1, "--gw-own": longestWord(item.name) } as CSSProperties}>
              <div className="gw-list-words">
                <Name className="gw-list-name">
                  {item.to ? (
                    <Link {...(linkComponent === "a" ? { href: item.to } : { to: item.to })} className="gw-list-link">
                      {item.name}
                    </Link>
                  ) : (
                    item.name
                  )}
                </Name>
                {item.text ? <p className="gw-list-text">{item.text}</p> : null}
              </div>
              {item.picture || item.image ? (
                <figure className="gw-list-figure">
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
                </figure>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
