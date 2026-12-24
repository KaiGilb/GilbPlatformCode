/**
 * A few words very large. `paragraph`: 25 to 45 words that light up while they cross the screen. `number`:
 * one real number with a short sentence and its source. `quote`: one short quote with who said it.
 * A plain function and CSS, so a built page needs no script.
 */
import { Fragment, type CSSProperties, type ElementType, type ReactNode } from "react";
import "./words.css";

export type BigWordsLook = "paragraph" | "number" | "quote";

export interface BigWordsProps {
  look?: BigWordsLook;
  /** `paragraph`: the paragraph. `number`: the sentence beside the number. `quote`: the quote, without quote marks. */
  text?: string;
  /** A short label: in the first line's indent, above the number, or above the quote. */
  label?: string;
  /** Draws the label as a heading of this level. */
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
  /** `paragraph`: a tiny picture at the start of the first lines. */
  image?: string;
  /** Default "": say what the picture shows when it carries meaning. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture, drawn instead of `image`. */
  picture?: ReactNode;
  /** The picture loads at once. Set it when this is the first scene on the page. */
  priority?: boolean;
  /** `number`: the number as it is written, with its sign or unit: "4 200", "38 %". Real numbers only. */
  value?: string;
  /** `number`: where the number comes from. */
  source?: string;
  sourceTo?: string;
  /** `quote`: who said it. */
  who?: string;
  /** `quote`: what they are, or where. */
  role?: string;
  /** `quote`: the quote broken into lines by you, instead of wrapped by the browser. Never broken further. */
  lines?: string[];
  /** `quote`: other lines for a phone. */
  phoneLines?: string[];
  /** `page` (default), `ink`, `accent`, or any CSS color. */
  ground?: "page" | "ink" | "accent" | (string & {});
  /** The text color. Set it with your own `ground` color. */
  ink?: string;
  linkComponent?: ElementType;
}

/** Letters, wide ones and figures counted wider, for the size that keeps a line from breaking. */
function letters(text: string): number {
  return Math.ceil([...text].reduce((n, c) => n + (/[MWmwÆæŒœ@%‰]/.test(c) ? 1.5 : /\d/.test(c) || c !== c.toLowerCase() ? 1.2 : 1), 0));
}
const longest = (parts: string[]) => Math.max(1, ...parts.map(letters));
const words = (text: string) => text.split(/[ \n\t]+/).filter(Boolean);

export function BigWords({
  look = "paragraph",
  text = "",
  label,
  headingLevel,
  image,
  imageAlt = "",
  imageWidth,
  imageHeight,
  picture,
  priority = false,
  value = "",
  source,
  sourceTo,
  who,
  role,
  lines,
  phoneLines,
  ground = "page",
  ink,
  linkComponent = "a",
}: BigWordsProps) {
  const Label = (headingLevel ? `h${headingLevel}` : "p") as ElementType;
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const named = ground === "page" || ground === "ink" || ground === "accent";
  const own: Record<string, string> = {};
  if (!named) own["--gw-words-bg"] = ground;
  if (ink) own["--gw-words-fg"] = own["--gw-words-muted"] = ink;
  const head = label ? <Label className="gw-words-label">{label}</Label> : null;
  const tiny = picture ?? image;

  let body: ReactNode;
  if (look === "number") {
    own["--gw-letters"] = String(longest([value]));
    body = (
      <>
        {head}
        <p className="gw-words-value">{value}</p>
        <div className="gw-words-about">
          {text ? <p className="gw-words-sentence">{text}</p> : null}
          {source ? (
            <p className="gw-words-source">
              {sourceTo ? (
                <Link {...(linkComponent === "a" ? { href: sourceTo } : { to: sourceTo })} className="gw-words-link">
                  {source}
                </Link>
              ) : (
                source
              )}
            </p>
          ) : null}
        </div>
      </>
    );
  } else if (look === "quote") {
    const wide = lines?.length ? lines : undefined;
    const narrow = phoneLines?.length ? phoneLines : wide;
    const whole = text || (wide ?? narrow ?? []).join(" ");
    const size = whole.length <= 45 ? "short" : whole.length <= 95 ? "middle" : "long";
    // The quote marks take room on the first and last line.
    const fit = (set: string[] | undefined) => String(set ? longest(set) + 1 : longest(words(whole)) + 1);
    own["--gw-letters"] = fit(wide);
    own["--gw-phone-letters"] = fit(narrow);
    const set = (list: string[], kind: string) =>
      list.map((line, i) => (
        <Fragment key={kind + i}>
          {i ? " " : null}
          <span className={`gw-words-line ${kind}${i === 0 ? " gw-words-first" : ""}${i === list.length - 1 ? " gw-words-last" : ""}`}>{line}</span>
        </Fragment>
      ));
    body = (
      <figure className={`gw-words-figure gw-words-${size}`}>
        {head}
        <blockquote className="gw-words-quote">
          <p className={wide || narrow ? "gw-words-set" : "gw-words-free"}>
            {wide && narrow !== wide ? (
              <>
                {set(wide, "gw-words-wide")}
                {set(narrow!, "gw-words-narrow")}
              </>
            ) : wide ? (
              set(wide, "gw-words-both")
            ) : narrow ? (
              <>
                <span className="gw-words-wide gw-words-first gw-words-last">{whole}</span>
                {set(narrow, "gw-words-narrow")}
              </>
            ) : (
              whole
            )}
          </p>
        </blockquote>
        {who || role ? (
          <figcaption className="gw-words-who">
            {who ? <span className="gw-words-name">{who}</span> : null}
            {who && role ? ", " : null}
            {role ? <span className="gw-words-role">{role}</span> : null}
          </figcaption>
        ) : null}
      </figure>
    );
  } else {
    const list = words(text);
    own["--gw-letters"] = String(longest(list));
    body = (
      <div className={`gw-words-block${tiny ? " gw-words-pictured" : ""}${label ? " gw-words-labelled" : ""}`}>
        {head}
        <p className="gw-words-text" style={{ "--gw-count": Math.max(1, list.length) } as CSSProperties}>
          {tiny ? (
            <span className="gw-words-picture">
              {picture ?? (
                <img
                  src={image}
                  alt={imageAlt}
                  width={imageWidth}
                  height={imageHeight}
                  loading={priority ? "eager" : "lazy"}
                  fetchPriority={priority ? "high" : undefined}
                  decoding="async"
                />
              )}
            </span>
          ) : null}
          {list.map((word, i) => (
            <span key={i} className="gw-words-word" style={{ "--gw-at": i } as CSSProperties}>
              {word}{" "}
            </span>
          ))}
        </p>
      </div>
    );
  }

  return (
    <section className={`gw-words gw-words-look-${look}${named ? ` gw-words-on-${ground}` : ""}`} style={own as CSSProperties}>
      {body}
    </section>
  );
}
