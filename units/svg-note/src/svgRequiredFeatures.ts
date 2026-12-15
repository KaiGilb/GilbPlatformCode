// draw.io's `<switch>`. Measured with resvg 2.6.2: resvg decides a `<switch>` child by its conditions, and a
// `requiredFeatures` that names a feature it does not support (the Extensibility feature, any made-up address, or an empty value) makes the child "false", while
// the browsers treat `requiredFeatures` as always true (the attribute is gone from SVG 2). draw.io writes
//   <switch><g requiredFeatures="…#Extensibility"/><a><text>Text is not SVG - cannot display</text></a></switch>
// at the end of every export: a browser picks the empty <g> and shows nothing; resvg skipped it and drew the sentence.
// So the attribute is taken off every element except <foreignObject> (which resvg cannot draw: its sibling `<text>` is meant to be picked, and is).
// Only the attribute, only inside a well-formed start tag, never in a comment, CDATA or processing instruction; no element is added, no text changed.
// Pure; the bytes are returned as they are (the same array) when nothing is taken off.

const MARK = "requiredFeatures";
/** Start tags with a name and well-formed attributes (the attribute list is unambiguous, so the match is linear). */
const START_TAG = /<([A-Za-z_][\w.-]*(?::[\w.-]+)?)((?:\s+[^\s=<>"'/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)(\s*\/?>)/y;
const ATTR = /\s+([^\s=<>"'/]+)\s*=\s*(?:"[^"]*"|'[^']*')/g;
/** At most this many start tags are rewritten in one file (a flood of them costs time, and changes nothing a person sees). */
const MAX_TAGS = 50_000;
const CHUNK = 8192;

const toText = (b: Uint8Array): string => {
  const parts: string[] = [];
  for (let i = 0; i < b.length; i += CHUNK) parts.push(String.fromCharCode.apply(null, b.subarray(i, i + CHUNK) as unknown as number[]));
  return parts.join("");
};

/** The index after the construct that starts at `at` and cannot hold a start tag (a comment, CDATA, processing instruction or declaration); -1 when it is a tag. */
function skipOther(s: string, at: number): number {
  const jump = (end: string) => {
    const e = s.indexOf(end, at);
    return e < 0 ? s.length : e + end.length;
  };
  if (s.startsWith("<!--", at)) return jump("-->");
  if (s.startsWith("<![CDATA[", at)) return jump("]]>");
  if (s.startsWith("<?", at)) return jump("?>");
  if (s.startsWith("<!", at)) return jump(">");
  return -1;
}

/** The file's bytes with `requiredFeatures` taken off every start tag that is not a `foreignObject`. Bytes are read one to one as characters, so any encoding survives. */
export function dropRequiredFeatures(bytes: Uint8Array): Uint8Array {
  const s = toText(bytes);
  if (!s.includes(MARK)) return bytes;
  const out: string[] = [];
  let copied = 0;
  let tags = 0;
  for (let i = s.indexOf("<"); i >= 0 && tags < MAX_TAGS; i = s.indexOf("<", i + 1)) {
    const past = skipOther(s, i);
    if (past >= 0) {
      i = past - 1;
      continue;
    }
    START_TAG.lastIndex = i;
    const m = START_TAG.exec(s);
    if (!m || !m[2]!.includes(MARK) || /(^|:)foreignObject$/.test(m[1]!)) continue;
    // Attributes are read one by one, so a value that holds the word is never mistaken for the attribute.
    const attrs = m[2]!.replace(ATTR, (all, name: string) => (name === MARK ? "" : all));
    if (attrs === m[2]) continue;
    tags++;
    out.push(s.slice(copied, i), "<", m[1]!, attrs, m[3]!);
    copied = i + m[0].length;
    i = copied - 1;
  }
  if (copied === 0) return bytes;
  const text = out.join("") + s.slice(copied);
  const result = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) result[i] = text.charCodeAt(i);
  return result;
}
