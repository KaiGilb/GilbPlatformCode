// The model rule for runs that write ontology (W1, S.OntologyWriterModel.RunnerRule). Pure functions, no I/O.
// The connector keeps its own copy of the same rule (the two units import nothing from each other).

/** The tools only Agent.Concept is offered, and the only test of "this run writes ontology": the tool list, never a role name. */
export const ONTOLOGY_WRITE_TOOLS: readonly string[] = ["mint_term", "mint_taxa", "change_term", "refuse_term"];
/** Claude: the alias, whatever the turn, `roleModels` or a hand-off setting says. */
export const ONTOLOGY_CLAUDE_MODEL = "opus";
/** Said, before anything is started, when Codex lists no Sol model. */
export const ONTOLOGY_NO_SOL = "Ontology is written only with Codex's Sol model, and your Codex does not list one. Nothing was written.";
/** Said, before the bridge is asked to start, when the turn is on Grok. Ontology is refused there, whatever the model. */
export const ONTOLOGY_NOT_ON_GROK = "Ontology is written only on Claude Opus or the newest Codex model. Switch the engine for this job.";

const SOL = /^gpt-(\d+(?:\.\d+)*)-sol$/;

/** The name of one offered tool: `name`, or `function.name` (the shape of a chat-completions tool). Anything else has none. */
function toolName(entry: unknown): string | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const e = entry as { name?: unknown; function?: unknown };
  if (typeof e.name === "string") return e.name;
  if (typeof e.function === "object" && e.function !== null) {
    const n = (e.function as { name?: unknown }).name;
    if (typeof n === "string") return n;
  }
  return undefined;
}

/** True when the offered tool list holds any ontology-writing tool. */
export function writesOntology(tools: unknown): boolean {
  if (!Array.isArray(tools)) return false;
  return tools.some((t) => {
    const n = toolName(t);
    return n !== undefined && ONTOLOGY_WRITE_TOOLS.includes(n);
  });
}

/** True when version `a` is higher than `b`, compared number by number (6.10 > 6.2 > 6). */
function higher(a: number[], b: number[]): boolean {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

/** The newest `gpt-<version>-sol` id of a model list, or undefined when there is none. Other ids and non-strings are ignored. */
export function newestSol(ids: readonly unknown[]): string | undefined {
  let best: string | undefined;
  let bestV: number[] = [];
  for (const id of ids) {
    if (typeof id !== "string") continue;
    const m = SOL.exec(id);
    if (!m) continue;
    const v = m[1]!.split(".").map(Number);
    if (v.some((n) => !Number.isSafeInteger(n))) continue;
    if (best === undefined || higher(v, bestV)) {
      best = id;
      bestV = v;
    }
  }
  return best;
}
