/**
 * How long a band's top line is, in average letters, counted while drawing so that CSS can size the type without a
 * script. Wide letters and capitals count for more and the total is rounded up.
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
