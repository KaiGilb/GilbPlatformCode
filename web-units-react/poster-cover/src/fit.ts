/**
 * How long a line is, in average letters, counted while drawing so that CSS can size the type without a script.
 * Wide letters and capitals count for more and the total is rounded up, so the estimate errs towards smaller type.
 */
export function letters(line: string): number {
  let sum = 0;
  for (const c of line.normalize("NFC")) {
    if ("MWÆŒ%@—".includes(c)) sum += 1.7;
    else if ("mwæœ".includes(c)) sum += 1.5;
    else if (c !== c.toLowerCase()) sum += 1.3;
    else sum += 1;
  }
  return Math.ceil(sum);
}

export const longest = (lines: readonly string[]) => Math.max(1, ...lines.map(letters));

/** Breaks a long line of several words into two lines of about the same length. A word is never split. */
export function halve(line: string, over = 11): string[] {
  const words = line.split(/ +/).filter(Boolean);
  if (words.length < 2 || letters(line) <= over) return [line];
  let best: [string, string] = [line, ""];
  let size = Infinity;
  for (let i = 1; i < words.length; i++) {
    const pair: [string, string] = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const long = longest(pair);
    if (long < size) [best, size] = [pair, long];
  }
  return best;
}
