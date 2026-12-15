// Run an agent that lives in the app's own AppResource vault, by NAME. The app asks the vault for its Procedures (the same LWS list any reader
// can do, as the signed-in person), picks the one with the name, and gives its record address to `sendTurn` as `agentEntry`. The platform then
// loads the agent's steps as that person, or refuses with a reason in plain words (`agentRefusalOf` reads it).

import { ClaudeCodePlatformError } from "./client";

/** The error code (the body's `error`) the platform answers a pick it refuses with, on `/base/ai/claude-code/context` and `/base/ai/chat`. */
export const NOT_YOUR_AGENT = "NotYourAgent";

/** The most pages of the vault's Procedure list that `findAppAgent` reads. A vault with more Procedures than this is not an app's agent vault. */
export const APP_AGENT_MAX_PAGES = 20;

/** An authenticated fetch: a URL and an init in, a response out (the app's `platformFetch()`, which signs each request as the person). */
export type AppAgentFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface FindAppAgentOpts {
  /** The person's authenticated fetch, e.g. `platformFetch()` from the platform-fetch unit. An unsigned fetch is refused by the vault (403). */
  fetch: AppAgentFetch;
  /** The app's AppResource vault address, as the owner's publish printed it (`https://<host>/vault`). */
  appVault: string;
  /** The agent's name: the tag on its Procedure (for example `Agent.MyApp`), or its title when it has no tag. Matched as written, then ignoring case. */
  name: string;
  /** Aborts the reads. */
  signal?: AbortSignal;
}

export type AppAgentFailure =
  /** The person may not read the vault: the owner has not made the agents available to them. */
  | "forbidden"
  /** The vault answered with another error, or the list was not read to its end. */
  | "unreadable"
  /** No Procedure of that name is in the vault. */
  | "not-found"
  /** More than one Procedure carries that name. */
  | "ambiguous";

/** Why `findAppAgent` found no agent. `message` is a sentence for the person, `status` the vault's HTTP status when it answered one. */
export class AppAgentError extends Error {
  readonly reason: AppAgentFailure;
  readonly status: number | undefined;
  constructor(reason: AppAgentFailure, message: string, status?: number) {
    super(message);
    this.name = "AppAgentError";
    this.reason = reason;
    this.status = status;
  }
}

/** The fields a Procedure may carry its name in, in the order the platform reads them: the tag first, then the title. Each with or without the `a:` prefix. */
const NAME_FIELDS = ["unitTag", "tag", "title", "name"];

function nameOf(body: unknown): string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "";
  const b = body as Record<string, unknown>;
  for (const f of NAME_FIELDS) {
    for (const key of [f, `a:${f}`]) {
      const v = b[key];
      if (typeof v === "string" && v.trim() !== "") return v.trim();
    }
  }
  return "";
}

function sentenceOf(body: unknown): string {
  if (body && typeof body === "object") {
    const b = body as { message?: unknown; error?: unknown };
    for (const v of [b.message, b.error]) if (typeof v === "string" && /\s/.test(v.trim())) return v.trim();
  }
  return "";
}

/** The list address of the vault's Procedures. A plain string build: the app's fetch moves it under the platform's host rule and signs it. */
function listUrl(appVault: string, offset: number): string {
  const u = new URL(appVault);
  const q = new URLSearchParams({ type: "Procedure", include: "body" });
  if (offset > 0) q.set("offset", String(offset));
  return `${u.origin}/lws/vault/${encodeURIComponent(appVault)}/records?${q.toString()}`;
}

interface Row {
  entity: string;
  name: string;
}

/**
 * The record address of the app's agent called `name`, ready for `sendTurn(messages, { agentEntry })`.
 *
 * Lists the `t:Procedure` records of the app's AppResource vault as the signed-in person (every page), and returns the address of the one whose
 * tag (else title) is `name`. It reads only; it never writes. The person must be able to read the WHOLE vault: the owner makes that so with
 * `set_app_agent_access` (public, signed-in, or named people).
 *
 * @throws AppAgentError `forbidden` (the owner has not made the agents available to this person), `unreadable`, `not-found` (the message lists the
 *   agent names the person can see) or `ambiguous`
 */
export async function findAppAgent(opts: FindAppAgentOpts): Promise<string> {
  const { fetch: doFetch, appVault, name } = opts;
  const wanted = typeof name === "string" ? name.trim() : "";
  if (wanted === "") throw new Error("findAppAgent: name is the agent's name, for example \"Agent.MyApp\".");
  try {
    new URL(appVault);
  } catch {
    throw new Error(`findAppAgent: appVault must be the app's AppResource vault address (https://.../vault); got ${JSON.stringify(appVault)}.`);
  }
  const rows: Row[] = [];
  let offset = 0;
  for (let page = 0; ; page++) {
    if (page >= APP_AGENT_MAX_PAGES) {
      throw new AppAgentError("unreadable", `The agent list of this vault was not read to its end (it has more than ${APP_AGENT_MAX_PAGES} pages of Procedures). Is this the app's own AppResource vault?`);
    }
    let res: Response;
    try {
      res = await doFetch(listUrl(appVault, offset), { method: "GET", headers: { accept: "application/json" }, ...(opts.signal ? { signal: opts.signal } : {}) });
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      throw new AppAgentError("unreadable", `The app's agent vault did not answer: ${e instanceof Error && e.message ? e.message : "the request failed"}.`);
    }
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw new AppAgentError(
          "forbidden",
          `You may not read this app's agent. Its owner has to make the agent available to you (the app's AI sets this with set_app_agent_access).${sentenceOf(body) ? ` The platform says: ${sentenceOf(body)}` : ""}`,
          res.status,
        );
      }
      throw new AppAgentError("unreadable", sentenceOf(body) || `The app's agent vault answered HTTP ${res.status}.`, res.status);
    }
    const list = body && typeof body === "object" ? (body as { records?: unknown; complete?: unknown; nextOffset?: unknown }) : {};
    const records = Array.isArray(list.records) ? list.records : [];
    for (const r of records) {
      if (!r || typeof r !== "object") continue;
      const rec = r as { entity?: unknown; body?: unknown };
      if (typeof rec.entity !== "string" || !rec.entity.startsWith("http")) continue;
      rows.push({ entity: rec.entity, name: nameOf(rec.body) });
    }
    if (list.complete !== false) break;
    const next = typeof list.nextOffset === "number" && Number.isFinite(list.nextOffset) ? list.nextOffset : offset + records.length;
    if (next <= offset) throw new AppAgentError("unreadable", "The agent list of this vault did not reach its end.");
    offset = next;
  }
  const exact = rows.filter((r) => r.name === wanted);
  const found = exact.length > 0 ? exact : rows.filter((r) => r.name !== "" && r.name.toLowerCase() === wanted.toLowerCase());
  if (found.length === 1) return found[0]!.entity;
  if (found.length > 1) throw new AppAgentError("ambiguous", `More than one agent in this vault is called "${wanted}". Give each agent its own name.`);
  const seen = [...new Set(rows.map((r) => r.name).filter((n) => n !== ""))];
  throw new AppAgentError(
    "not-found",
    `No agent called "${wanted}" is in this vault.${seen.length > 0 ? ` The agents you can see are: ${seen.join(", ")}.` : " You can see no agent in it."}`,
  );
}

/**
 * The platform's refusal of a picked agent, as the sentence to show the person, or null when `error` is something else.
 * The platform refuses a pick with a 400 `NotYourAgent` and a reason, for example "that agent's steps could not be read as you: its owner must
 * share the whole vault, not only the agent" or "that record could not be read as you". `sendTurn` already throws that reason as the error's
 * message; this only tells that it is that refusal, so an app can show it as its own line.
 */
export function agentRefusalOf(error: unknown): string | null {
  if (error instanceof ClaudeCodePlatformError && error.code === NOT_YOUR_AGENT && error.message.trim() !== "") return error.message;
  return null;
}
