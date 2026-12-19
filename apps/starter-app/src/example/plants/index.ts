/** A plant that passed checkPlant. name is not empty and has no space at either end; potCm is a whole number, 5 or more. */
export type Plant = { readonly name: string; readonly potCm: number };

/** One thing wrong with typed text: code says what, field says which input. It holds no words for people. */
export type PlantProblem = { readonly code: "required" | "not-a-number" | "too-small"; readonly field: "name" | "potCm" };

/** The answer of checkPlant: the plant, or at least one problem. */
export type PlantCheck = { readonly ok: true; readonly plant: Plant } | { readonly ok: false; readonly problems: readonly PlantProblem[] };

/**
 * Checks the text typed for a new plant. Pass in: name and potCm, both as typed; spaces at either end are ignored.
 * Returns { ok: true, plant } (name trimmed, potCm as a number), or { ok: false, problems }. It never throws.
 * name: empty after trimming gives "required" on field "name".
 * potCm: empty gives "required"; anything but digits (a sign, a decimal point, a letter) gives "not-a-number";
 * a number under 5, 0 included, gives "too-small"; 5 is accepted.
 * Each field gives at most one problem. problems is never empty and lists "name" before "potCm".
 */
export function checkPlant(name: string, potCm: string): PlantCheck {
  const trimmedName = name.trim();
  const pot = potCm.trim();
  const problems: PlantProblem[] = [];
  if (trimmedName === "") problems.push({ code: "required", field: "name" });
  if (pot === "") problems.push({ code: "required", field: "potCm" });
  else if (!/^\d+$/.test(pot)) problems.push({ code: "not-a-number", field: "potCm" });
  else if (Number(pot) < 5) problems.push({ code: "too-small", field: "potCm" });
  return problems.length > 0 ? { ok: false, problems } : { ok: true, plant: { name: trimmedName, potCm: Number(pot) } };
}

/**
 * Finds the plant with the biggest pot. Pass in: the plants, in any order. Returns that plant, the same object.
 * Edge cases: an empty list gives undefined; when several share the biggest pot, the first of them in the list is returned.
 */
export function largestPot(plants: readonly Plant[]): Plant | undefined {
  return plants.reduce<Plant | undefined>((best, p) => (best === undefined || p.potCm > best.potCm ? p : best), undefined);
}
