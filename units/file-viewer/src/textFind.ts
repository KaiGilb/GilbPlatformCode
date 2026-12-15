// Find in a text file that is already in the page: where each match starts (case-insensitive), capped so a one-letter search in a huge log stays quick.
export const MAX_TEXT_MATCHES = 10_000;

export function findInText(text: string, query: string): number[] {
  if (query === "") return [];
  const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  const starts: number[] = [];
  let m: RegExpExecArray | null;
  while (starts.length < MAX_TEXT_MATCHES && (m = re.exec(text)) !== null) {
    starts.push(m.index);
    // A match is never empty (the query is not), so the scan always moves on.
    if (m[0].length === 0) re.lastIndex++;
  }
  return starts;
}
