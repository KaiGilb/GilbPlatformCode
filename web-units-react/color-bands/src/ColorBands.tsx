/**
 * Full-width bands, each its own flat colour: a top line with a number or name in large type and a second word at
 * the right, and below it rows (time, title, note) or two to three columns of short text, divided by thin lines.
 * The top line stays at the top of the screen while the next band slides over it. CSS only, so no script.
 */
import type { CSSProperties, ElementType, ReactNode } from "react";
import { letters } from "./fit";
import "./bands.css";

export interface BandRow {
  /** A time, a day, a price or a step number. */
  time?: string;
  title: string;
  note?: string;
}

export interface BandColumn {
  title: string;
  text?: string;
}

export interface ColorBand {
  /** The large number or name at the left of the top line. */
  mark: string;
  /** A second word at the right of the top line. */
  second?: string;
  /** `page`, `ink`, `accent`, `tint` (a pale mix of the accent) or any CSS colour. By default the bands take
   * accent, tint, ink and page in turn. */
  ground?: "page" | "ink" | "accent" | "tint" | (string & {});
  /** The text colour. Set it whenever `ground` is a colour of your own. */
  ink?: string;
  rows?: BandRow[];
  /** Two or three columns of short text. */
  columns?: BandColumn[];
  /** Anything of the site's own, under the rows or columns. */
  children?: ReactNode;
}

export interface ColorBandsProps {
  /** Two to five bands. */
  bands: ColorBand[];
  /** The level of each band's top line. Default 2; column titles are one level lower. */
  headingLevel?: 1 | 2 | 3;
  /** Keep the top line at the top of the screen. Default true. */
  stick?: boolean;
}

const TURN = ["accent", "tint", "ink", "page"] as const;
const NAMED = new Set<string>(["page", "ink", "accent", "tint"]);

export function ColorBands({ bands, headingLevel = 2, stick = true }: ColorBandsProps) {
  const Head = `h${headingLevel}` as ElementType;
  const Sub = `h${headingLevel + 1}` as ElementType;
  return (
    <div className={stick ? "gw-bands gw-bands-stick" : "gw-bands"}>
      {bands.map((band, i) => {
        const ground = band.ground ?? TURN[i % TURN.length]!;
        const named = NAMED.has(ground);
        // Each top line is sized from its own words. On a narrow screen a long pair takes two lines.
        const mark = letters(band.mark);
        const second = band.second ? letters(band.second) : 0;
        const pair = mark + (second ? second + 1 : 0);
        const long = second > 0 && pair > 14;
        const style = {
          "--gw-letters": Math.max(1, pair),
          "--gw-word": Math.max(1, mark, second),
          ...(named ? null : { "--gw-band-ground": ground }),
          ...(band.ink ? { "--gw-band-ink": band.ink } : null),
        } as CSSProperties;
        const timed = band.rows?.some((r) => r.time);
        const columns = band.columns?.slice(0, 3) ?? [];
        return (
          <section key={i} className={["gw-bands-band", named && `gw-bands-ground-${ground}`, long && "gw-bands-long"].filter(Boolean).join(" ")} style={style}>
            <Head className="gw-bands-head">
              <span className="gw-bands-mark">{band.mark}</span>
              {band.second ? (
                <>
                  {" "}
                  <span className="gw-bands-second">{band.second}</span>
                </>
              ) : null}
            </Head>
            <div className="gw-bands-body">
              {band.rows?.length ? (
                <ul className={timed ? "gw-bands-rows" : "gw-bands-rows gw-bands-untimed"}>
                  {band.rows.map((row, k) => (
                    <li key={k} className="gw-bands-row">
                      {timed ? <span className="gw-bands-time">{row.time}</span> : null}{" "}
                      <span className="gw-bands-title">{row.title}</span>{" "}
                      {row.note ? <span className="gw-bands-note">{row.note}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {columns.length ? (
                <div className="gw-bands-columns" style={{ "--gw-cols": columns.length } as CSSProperties}>
                  {columns.map((column, k) => (
                    <div key={k} className="gw-bands-column">
                      <Sub className="gw-bands-sub">{column.title}</Sub>
                      {column.text ? <p>{column.text}</p> : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {band.children}
            </div>
          </section>
        );
      })}
    </div>
  );
}
