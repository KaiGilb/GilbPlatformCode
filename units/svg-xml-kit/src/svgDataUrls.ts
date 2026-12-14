// The `data:` addresses inside an SVG's text (in attributes, CSS and entities). Pure: the SVG bound looks at what they hold.
// Measured with resvg 2.6.2: it reads an address after XML character references (`data&#58;`) and entities are expanded, it ignores case and
// white space before `data:` and before the comma, it takes no MIME type at all (`data:;base64,`) or `text/plain` as "look at the bytes", and it draws
// no picture from CSS. So this finds EVERY `data:` in the text that has had its character references turned into characters, whatever its MIME type,
// and the kind of each is read from its BYTES (a raster by its size header, an SVG by gzip or a leading `<`), never from the MIME type.

export type DataUrl = { header: string; payload: string };

/** The characters read from the start of an address to tell what its bytes are (the whole payload is decoded only for a picture or an SVG). */
export const HEAD_CHARS = 4096;
/** A header (MIME type and parameters, up to the comma) longer than this is not an address any tool writes. */
export const MAX_HEADER_CHARS = 1024;
const BASE64_JUNK = /[^A-Za-z0-9+/_-]/g;
const DELIMITER = /[\s"'()<>]/g;

/** What a scan found; `hostile` is true when a header was too long to be read (the SVG is then refused). */
export type DataUrlScan = { urls: DataUrl[]; hostile: boolean };

/** Finds the next index of `c` at or after `from`, remembering the last answer: the scan only goes forward, so the whole scan stays linear. */
function finder(text: string) {
  const last = new Map<string, number>();
  return (c: string, from: number): number => {
    const known = last.get(c);
    if (known !== undefined && (known < 0 || known >= from)) return known;
    const at = text.indexOf(c, from);
    last.set(c, at);
    return at;
  };
}

/** Every `data:` address, in the order they stand. `text` has its XML character references and entities already turned into characters. */
export function dataUrlsIn(text: string): DataUrlScan {
  const urls: DataUrl[] = [];
  const next = finder(text);
  let hostile = false;
  let delimiterAt = -1;
  // The scans of headers may not cost more than a few times the text (a flood of `data:` with no comma must not make the work grow by its square).
  let work = 0;
  const workLimit = 8 * text.length + 1_000_000;
  const re = /data:/gi;
  for (let m = re.exec(text); m && !hostile; m = re.exec(text)) {
    const at = m.index;
    const from = at + 5;
    // The header runs to the first comma; a quote or bracket first means this is not an address.
    let comma = -1;
    let k = from;
    for (; k < text.length; k++) {
      const c = text[k]!;
      if (c === ",") {
        comma = k;
        break;
      }
      if (c === '"' || c === "'" || c === "(" || c === ")" || c === "<" || c === ">") break;
      if (k - from >= MAX_HEADER_CHARS) {
        hostile = true;
        break;
      }
    }
    work += k - from;
    if (work > workLimit) hostile = true;
    if (comma < 0) {
      // Every `data:` between here and where the header broke off would break off at the same place.
      if (k > re.lastIndex) re.lastIndex = k;
      continue;
    }
    const header = text.slice(from, comma);
    let o = at - 1;
    while (o >= 0 && /\s/.test(text[o]!)) o--;
    const opener = o >= 0 ? text[o]! : "";
    const start = comma + 1;
    let end: number;
    if (opener === '"' || opener === "'" || opener === "(") {
      const e = next(opener === "(" ? ")" : opener, start);
      end = e < 0 ? text.length : e;
    } else {
      if (delimiterAt < start && delimiterAt !== text.length) {
        DELIMITER.lastIndex = start;
        const d = DELIMITER.exec(text);
        delimiterAt = d ? d.index : text.length;
      }
      end = delimiterAt;
    }
    urls.push({ header, payload: text.slice(start, end) });
  }
  return { urls, hostile };
}

/** The bytes of a base64 text, read more loosely than resvg reads it (measured): percent-escapes are turned into characters first (resvg does that),
 * then anything that is not a letter, digit, `+`, `/`, `-` or `_` is dropped (`=` too, wherever it stands), and URL-safe letters count. Null when it is not base64. */
export function fromBase64(s: string): Uint8Array | null {
  try {
    const text = s.includes("%") ? s.replace(/%([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))) : s;
    const clean = text.replace(BASE64_JUNK, "").replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(clean.slice(0, clean.length - (clean.length % 4 === 1 ? 1 : 0)));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

const XML_REF = /&(lt|gt|amp|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);/g;
const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

/** The text with the XML character references (`&lt;`, `&#10;`, `&#x3A;`) turned into their characters. A number that is no character stays as it is. */
export function unescapeXml(s: string): string {
  return s.replace(XML_REF, (all, r: string) => {
    if (NAMED[r]) return NAMED[r]!;
    const n = r[1] === "x" ? parseInt(r.slice(2), 16) : parseInt(r.slice(1), 10);
    return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

/** The text as resvg's address parser sees it: every tab, line feed and carriage return removed, wherever it stands (measured: in the scheme, the MIME type,
 * `;base64`, before the comma and in the payload; the character references `&#9;` `&#10;` `&#13;` reach it, a literal one inside an attribute is already a space). Linear. */
export const dropUrlWhitespace = (s: string): string => s.replace(/[\t\n\r]+/g, "");

/** How many `data:` the text holds (any case). */
export const countDataUrls = (s: string): number => s.match(/data:/gi)?.length ?? 0;

/** A percent-encoded text as bytes (`%XX` is a byte; any other character is its UTF-8). */
export function fromPercent(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 3);
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x25 && /^[0-9a-fA-F]{2}$/.test(s.slice(i + 1, i + 3))) {
      out[n++] = parseInt(s.slice(i + 1, i + 3), 16);
      i += 2;
    } else if (c < 0x80) out[n++] = c;
    else {
      const cp = s.codePointAt(i)!;
      if (cp > 0xffff) i++;
      const enc = new TextEncoder().encode(String.fromCodePoint(cp));
      out.set(enc, n);
      n += enc.length;
    }
  }
  return out.subarray(0, n);
}

/** How an address's payload may be read. resvg reads `;base64` only at the end of the header; where the word stands anywhere else both ways are tried (looser, never less). */
export type Mode = "base64" | "percent";
export function modesOf(u: DataUrl): Mode[] {
  if (/;\s*base64\s*$/i.test(u.header)) return ["base64"];
  return /base64/i.test(u.header) ? ["percent", "base64"] : ["percent"];
}

/** The data of an address read one way: its first `chars` characters, or all of it. Null when it is not base64. */
export const decodeUrl = (u: DataUrl, mode: Mode, chars = Infinity): Uint8Array | null => {
  const text = chars < u.payload.length ? u.payload.slice(0, chars) : u.payload;
  return mode === "base64" ? fromBase64(text) : fromPercent(text);
};

/** True when the bytes could be an SVG that the library opens: gzip, or text that starts with `<` (after a byte-order mark and white space). */
export function looksLikeSvg(b: Uint8Array): boolean {
  if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) return true;
  let i = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
  while (i < b.length && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d)) i++;
  return b[i] === 0x3c;
}
