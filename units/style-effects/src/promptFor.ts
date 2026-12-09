import type { ChoiceSpec, PromptContext, StyleEntry } from "./types";

const HEX = /^#[0-9a-fA-F]{6}$/;

/** A full map of choice values: missing ids get the default. Throws an Error naming the choice when a value is not valid. */
export function validateChoices(entry: StyleEntry, values: Readonly<Record<string, string>>): Record<string, string> {
  const known = new Map(entry.choices.map((c) => [c.id, c] as const));
  for (const id of Object.keys(values)) {
    if (!known.has(id)) throw new Error(`Unknown choice "${id}" for style "${entry.id}"`);
  }
  const out: Record<string, string> = {};
  for (const c of entry.choices) {
    const v = Object.prototype.hasOwnProperty.call(values, c.id) ? values[c.id] : undefined;
    out[c.id] = v === undefined ? c.default : checkOne(c, v);
  }
  return out;
}

function checkOne(c: ChoiceSpec, v: string): string {
  if (typeof v !== "string") throw new Error(`Choice "${c.id}" must be a string`);
  switch (c.kind) {
    case "select":
      if (!c.options.some((o) => o.value === v)) throw new Error(`Choice "${c.id}": "${v}" is not one of the options`);
      return v;
    case "range": {
      const n = v.trim() === "" ? NaN : Number(v);
      if (!Number.isFinite(n) || n < c.min || n > c.max) throw new Error(`Choice "${c.id}": "${v}" is not a number from ${c.min} to ${c.max}`);
      return v;
    }
    case "color":
      if (!HEX.test(v)) throw new Error(`Choice "${c.id}": "${v}" is not a colour like #1a2b3c`);
      return v;
  }
}

/** Newlines, backticks and angle brackets out; cut to 200; empty means none. */
function cleanPlace(place: string | null): string | null {
  if (place === null) return null;
  const t = place.replace(/[\r\n\u2028\u2029]+/g, " ").replace(/[`<>]/g, "").trim().slice(0, 200).trim();
  return t === "" ? null : t;
}

const LAST = "Change nothing else. Run the app's build and tests, then tell me what changed and how to take it back.";

/** The exact chat prompt that tells an AI coder to build this style into the person's app. */
export function promptFor(entry: StyleEntry, values: Readonly<Record<string, string>>, place: string | null, _ctx?: PromptContext): string {
  const chosen = validateChoices(entry, values);
  const where = cleanPlace(place);
  const label = `"${entry.name}" (${entry.short})`;
  const choiceLine = entry.choices.length
    ? `Choices: ${entry.choices.map((c) => `${c.id} = ${chosen[c.id]}${c.kind === "range" ? c.unit : ""}`).join("; ")}.`
    : null;

  if (entry.via === "style-runtime") {
    return [
      `Change the app's ${entry.name.toLowerCase()} in its style record (style-runtime): ${entry.short.toLowerCase()}.`,
      "Make the change in the style record the app loads at start (style.tokens.json or the saved style record), not in component code.",
      ...(choiceLine ? [choiceLine] : []),
      LAST,
    ].join("\n");
  }

  let first: string;
  if (entry.scope === "app") first = `Add the style ${label} to the whole app.`;
  else if (entry.scope === "place" || where !== null) {
    first = `Add the style ${label} to this place in my app: ${where ?? '[say where, for example "the Save button on the Settings page"]'}.`;
  } else first = `Add the style ${label} to [the whole app, or say where].`;

  return [
    first,
    `Take it from the GilbPlatformCode library this app already uses (the "file:" path of its @kaigilb units in package.json); update that library to its latest main first. Folder units/style-effects/src/recipes/${entry.id}: read its README.md first; it says what to copy and where.`,
    ...(entry.hasBehavior ? ["Copy behavior.js too and call attach() as the README says."] : []),
    ...(choiceLine ? [choiceLine] : []),
    "Use the app's own style tokens (--accent, --paper, --ink, --surface, --lines) and keep the recipe's reduced-motion rule.",
    LAST,
  ].join("\n");
}
