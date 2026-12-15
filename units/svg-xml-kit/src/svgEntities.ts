// The XML entities of an SVG, read before the drawing library sees the file (it expands them: a short file can mean gigabytes).
// Plain internal entities (<!ENTITY name "...">; Illustrator writes these) stay allowed. Parameter and external entities are refused.
// What the file expands to is counted: every `&name;` in the document, times the expanded length of that entity. ATTLIST defaults are NOT
// counted: measured with resvg 2.6.2 (roxmltree), a default in <!ATTLIST> is never applied to an element, so it cannot expand to anything drawn.
export const MAX_ENTITY_EXPANSION = 8 * 1024 * 1024;

export type EntityCheck = { error: "too-big" | "unreadable" } | { error?: undefined; text: string };

const PREDEFINED = new Set(["lt", "gt", "amp", "quot", "apos"]);
const REF = /&(#x[0-9a-fA-F]+|#[0-9]+|[^\s;&<#"'][^\s;&<"']*);/g;
type Doctype = { entities: Map<string, string>; end: number };

/** The index after `close`, or -1. */
const skipPast = (t: string, i: number, close: string): number => {
  const e = t.indexOf(close, i);
  return e < 0 ? -1 : e + close.length;
};

/** The end of a declaration that starts at i: the `>` outside quotes. -1 when there is none. */
function declEnd(t: string, i: number): number {
  for (let k = i; k < t.length; k++) {
    const c = t[k];
    if (c === ">") return k + 1;
    if (c === '"' || c === "'") {
      k = t.indexOf(c, k + 1);
      if (k < 0) return -1;
    }
  }
  return -1;
}

/** Past the prolog's byte-order mark, white space, `<?...?>` and comments. */
function afterProlog(t: string): number {
  let i = 0;
  for (;;) {
    while (i < t.length && /[\s﻿]/.test(t[i]!)) i++;
    if (t.startsWith("<?", i)) i = skipPast(t, i, "?>");
    else if (t.startsWith("<!--", i)) i = skipPast(t, i, "-->");
    else return i;
    if (i < 0) return t.length;
  }
}

const ENTITY_DECL = /^<!ENTITY\s+([^\s"'>%]+)\s+(?:"([^"]*)"|'([^']*)')\s*>$/;

/** One declaration of the internal subset at i; where it ends. Null: refused (a parameter or external entity, or damaged). */
function readDecl(t: string, i: number, entities: Map<string, string>): number | null {
  if (t.startsWith("<!--", i)) return skipPast(t, i, "-->") < 0 ? null : skipPast(t, i, "-->");
  if (t.startsWith("<?", i)) return skipPast(t, i, "?>") < 0 ? null : skipPast(t, i, "?>");
  const end = declEnd(t, i);
  if (end < 0) return null;
  if (/^<!(?:ELEMENT|ATTLIST|NOTATION)\b/.test(t.slice(i, i + 12))) return end;
  const m = ENTITY_DECL.exec(t.slice(i, end));
  if (!m) return null;
  entities.set(m[1]!, m[2] ?? m[3] ?? "");
  return end;
}

/** Past the DOCTYPE's name and external id, to its `[` or `>`: the index, or -1 when it is damaged. */
function subsetStart(t: string, from: number): number {
  for (let i = from; i < t.length; i++) {
    if (t[i] === "[" || t[i] === ">") return i;
    if (t[i] === '"' || t[i] === "'") {
      i = t.indexOf(t[i]!, i + 1);
      if (i < 0) return -1;
    }
  }
  return -1;
}

/** The DOCTYPE's internal subset. Undefined: there is no DOCTYPE or no subset. Null: refused or damaged. */
function readDoctype(t: string): Doctype | null | undefined {
  const start = afterProlog(t);
  if (!t.startsWith("<!DOCTYPE", start)) return undefined;
  const open = subsetStart(t, start + 9);
  if (open < 0) return null;
  if (t[open] === ">") return undefined;
  const entities = new Map<string, string>();
  for (let i = open + 1; i < t.length; ) {
    if (/\s/.test(t[i]!)) i++;
    else if (t[i] === "]") {
      const end = declEnd(t, i);
      return end < 0 ? null : { entities, end };
    }
    else {
      const next = readDecl(t, i, entities);
      if (next === null) return null;
      i = next;
    }
  }
  return null;
}

/** The expanded length of every entity; null when entities refer to each other in a circle. */
function expandedLengths(entities: Map<string, string>): Map<string, number> | null {
  const done = new Map<string, number>();
  const busy = new Set<string>();
  const lengthOf = (name: string): number | null => {
    const known = done.get(name);
    if (known !== undefined) return known;
    if (busy.has(name)) return null;
    busy.add(name);
    const value = entities.get(name)!;
    let total = value.length;
    for (const m of value.matchAll(REF)) {
      const ref = m[1]!;
      const inner = ref[0] === "#" || PREDEFINED.has(ref) || !entities.has(ref) ? 1 : lengthOf(ref);
      if (inner === null) return null;
      total += inner - m[0].length;
    }
    busy.delete(name);
    done.set(name, total);
    return total;
  };
  for (const name of entities.keys()) if (lengthOf(name) === null) return null;
  return done;
}

/** The sum of (references x expanded length) over the document body; it stops counting once it is past `limit`. */
function expansionOf(body: string, lengths: Map<string, number>, limit: number): number {
  let sum = 0;
  for (const m of body.matchAll(REF)) {
    sum += lengths.get(m[1]!) ?? 0;
    if (sum > limit) return sum;
  }
  return sum;
}

/** The text with its entities expanded, so an address that an entity holds whole or in pieces (`&a;ta:image/png`) can be found. Null: nested too deep. */
function expandedText(body: string, entities: Map<string, string>, depth = 0): string | null {
  if (depth > MAX_ENTITY_DEPTH) return null;
  let tooDeep = false;
  const out = body.replace(REF, (all, ref: string) => {
    if (!entities.has(ref)) return all;
    const inner = expandedText(entities.get(ref)!, entities, depth + 1);
    if (inner === null) tooDeep = true;
    return inner ?? all;
  });
  return tooDeep ? null : out;
}

/** Entities that name entities may go this deep (a real file has one level). */
const MAX_ENTITY_DEPTH = 20;

/** Counts what the entities expand to. `text` is the document with its entities expanded (the DOCTYPE is left out), to look through for pictures. */
export function checkEntities(text: string, limit: number = MAX_ENTITY_EXPANSION): EntityCheck {
  try {
    const doc = readDoctype(text);
    if (doc === null) return { error: "unreadable" };
    if (doc === undefined || doc.entities.size === 0) return { text };
    const lengths = expandedLengths(doc.entities);
    if (!lengths) return { error: "unreadable" };
    const body = doc.end > 0 ? text.slice(doc.end) : "";
    if (expansionOf(body, lengths, limit) > limit) return { error: "too-big" };
    const expanded = expandedText(body, doc.entities);
    return expanded === null ? { error: "unreadable" } : { text: expanded };
  } catch {
    return { error: "unreadable" };
  }
}
