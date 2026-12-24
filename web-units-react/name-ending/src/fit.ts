/**
 * How wide a piece of a name is, in average letters, counted while drawing. The name is then drawn to exactly the
 * width it is given, so this count only has to be close enough that the letters keep their shape.
 */
export function width(text: string): number {
  let sum = 0;
  for (const c of text.normalize("NFC")) {
    if ("MWÆŒ%@—".includes(c)) sum += 1.7;
    else if ("mwæœ".includes(c)) sum += 1.5;
    else if (" ijlIíìîï.,:;'’|!".includes(c)) sum += 0.55;
    else if ("frt-()1".includes(c)) sum += 0.75;
    else if (c !== c.toLowerCase()) sum += 1.3;
    else sum += 1;
  }
  return Math.round(sum * 100) / 100;
}

/** A name of more than eight letters and several words becomes two lines of about the same width. */
export function halve(name: string): string[] {
  const words = name.split(/\s+/).filter(Boolean);
  const whole = words.join(" ");
  if (words.length < 2 || whole.replace(/ /g, "").length <= 8) return whole ? [whole] : [];
  let best: string[] = [whole];
  let size = Infinity;
  for (let i = 1; i < words.length; i++) {
    const pair = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const long = Math.max(...pair.map(width));
    if (long < size) [best, size] = [pair, long];
  }
  return best;
}

/** Room a line needs above and below its baseline, in em: marks over letters and tails under it are not cut. */
export function room(lines: readonly string[]): { up: number; down: number } {
  const all = lines.join("").normalize("NFD");
  return {
    up: /[\u0300-\u036f]/.test(all) ? 1.02 : 0.82,
    down: /[gjpqyQJ,;()\u0327\u0328]/.test(all) ? 0.25 : 0.03,
  };
}
