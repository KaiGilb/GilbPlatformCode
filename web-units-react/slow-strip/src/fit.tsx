/** Ground colours and the headline that fits its width with no script. */
import type { CSSProperties, ReactNode } from "react";

/** `page`, `ink` (the site's two colours swapped), `accent`, or any CSS colour. */
export type Ground = "page" | "ink" | "accent" | (string & {});

export function groundOf(prefix: string, ground: Ground, ink: string | undefined) {
  const named = ground === "page" || ground === "ink" || ground === "accent";
  const style: Record<string, string> = {};
  if (!named) style["--gw-ground"] = ground;
  if (ink) style["--gw-ink"] = ink;
  return { className: `${prefix}-on-${named ? ground : "own"}`, style: style as CSSProperties };
}

/** The width of the longest line in letters, rounded up. Wide letters and capitals count as more than one. */
export function letters(lines: string[]): number {
  const one = (c: string) => (/[MWmwÆŒæœ@%&]/u.test(c) ? 1.5 : /\p{Lu}/u.test(c) ? 1.2 : 1);
  return Math.max(1, ...lines.map((line) => Math.ceil([...line.normalize("NFC")].reduce((n, c) => n + one(c), 0))));
}

export const linesOf = (title: string | string[]): string[] => (Array.isArray(title) ? title : [title]);

/** The lines of a headline, each on its own row; `phone` lines take their place on a narrow screen. */
export function lineSpans(prefix: string, lines: string[], phone: string[] | undefined): ReactNode {
  const set = (list: string[], kind: string) => (
    <span className={`${prefix}-set${kind}`} style={{ "--gw-letters": letters(list) } as CSSProperties}>
      {list.map((line, i) => (
        <span key={i} className={`${prefix}-line`}>
          {line}
          {i < list.length - 1 ? " " : ""}
        </span>
      ))}
    </span>
  );
  if (!phone?.length) return set(lines, "");
  return (
    <>
      {set(lines, ` ${prefix}-wide`)}
      {set(phone, ` ${prefix}-phone`)}
    </>
  );
}
