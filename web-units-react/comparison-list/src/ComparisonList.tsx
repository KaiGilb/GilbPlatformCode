/**
 * "Typical against us" per topic, as a list: each row has the topic as a heading and the two answers as
 * paragraphs. From 768 px it is three columns under a column header, with the right column tinted; under
 * that, one card per row. A plain function, so a built page needs no script.
 *
 * Every answer carries a screen-reader label with the full column name, so the visible column header and
 * the short labels are hidden from screen readers.
 */
import type { ComparisonRow } from "./types";
import "./comparison-list.css";

export interface ComparisonListProps {
  rows: ComparisonRow[];
  /** The left column's full name, shown over the column and read before each left answer. */
  themLabel: string;
  /** The right column's full name. */
  usLabel: string;
  /** A short form drawn before the left answer on phones. */
  themShort?: string;
  /** A short form drawn before the right answer on phones. */
  usShort?: string;
  /** The topic's heading level. Default 3. */
  headingLevel?: 2 | 3 | 4 | 5 | 6;
  /** Attributes put on the column header and on every row. */
  rowAttrs?: Record<string, string | undefined>;
}

export function ComparisonList({ rows, themLabel, usLabel, themShort, usShort, headingLevel = 3, rowAttrs = {} }: ComparisonListProps) {
  const Topic = `h${headingLevel}` as "h2" | "h3";
  if (!rows.length) return null;
  return (
    <div className="gw-compare">
      <div {...rowAttrs} className="gw-compare-head" aria-hidden="true">
        <span />
        <span className="gw-compare-head-them">{themLabel}</span>
        <span className="gw-compare-head-us">{usLabel}</span>
      </div>
      <ul role="list" className="gw-compare-rows">
        {rows.map((row, i) => (
          <li key={i} {...rowAttrs} className="gw-compare-row">
            <Topic className="gw-compare-topic">{row.topic}</Topic>
            <p className="gw-compare-them">
              {themShort ? <span className="gw-compare-short gw-compare-short-them" aria-hidden="true">{themShort}</span> : null}
              <span className="gw-compare-sr">{`${themLabel}: `}</span>
              {row.them}
            </p>
            <p className="gw-compare-us">
              {usShort ? <span className="gw-compare-short gw-compare-short-us" aria-hidden="true">{usShort}</span> : null}
              <svg className="gw-compare-check" aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 8.5l3.2 3L13 4.5" />
              </svg>
              <span className="gw-compare-sr">{`${usLabel}: `}</span>
              {row.us}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
