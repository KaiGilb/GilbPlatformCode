#!/usr/bin/env node
// gilb-claude-code bridge (web app <-> Claude Code on this computer).
//
// Lets an app's agent pane (GilbApp, or any app that uses the gilb-claude-code package) talk to the Claude Code that is
// installed and logged in on THIS computer, the way the Claudian plugin does in Obsidian. Start it in a terminal, then
// in the app pick Connect > Claude Code.
//
//   node bridge.mjs [--allow-origin https://your-app.example]
//
// Always on without a window (macOS LaunchAgent, Windows per-user Run entry): `node bridge.mjs --install` (then --code, --status, --uninstall). See README.md.
//
// What it is, and what it is NOT (decided, see README.md):
//   * It runs the person's own official `claude` CLI as a child process (headless, stream-json). It never reads,
//     copies, forwards or shows a Claude login token, and it holds no Anthropic API key.
//   * Billing is the person's Claude subscription, always. ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN and
//     ANTHROPIC_BASE_URL (and the cloud-provider switches) are removed from every child's environment, `claude auth
//     status` must say "logged in with a Claude subscription" before the bridge starts, and each turn is stopped if
//     the CLI reports an API-key source.
//   * It listens on 127.0.0.1 only, answers only the origins on its allow-list (the ones the
//     host app built into this file; others only by an explicit --allow-origin), and needs a pairing secret that is first
//     handed over by a short code printed in this terminal.
//   * GilbPlatform tools reach Claude Code as an MCP server this bridge hosts for the length of one turn. A tool call
//     is relayed to the app's page (which holds the person's DPoP key) and run on GilbPlatform from there, so no
//     GilbPlatform token ever reaches this process.
//   * Claude Code's built-in tools (shell, files, web) are switched off for these turns.
//   * A hand-off to another agent (run_named_role, ask_agent_concept) runs as a NESTED turn of the same kind: the page
//     opens it with `parentTurnId` (and `parentCallId` when it knows which call asked); it gets its own `claude -p` and
//     its own MCP tool set, the same environment stripping, the same subscription check. One level only (a hand-off
//     cannot hand off). Up to MAX_HANDOFFS_AT_ONCE run at once. The turn and its hand-offs share one budget of tool
//     calls (TURN_MAX_TOOL_CALLS) and each hand-off has a time limit (HOP_MAX_MS). The first time that budget is
//     spent, the person's turn gets one `budget_spent` event and its final message carries `budgetSpent: true`.
//
// Zero dependencies. Node 18 or newer.

import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// named imports: scripts/build-bridge.mjs adds its own `import zlib` line for the inlined signCommit block and refuses a source that has one
import { inflateSync, deflateSync } from "node:zlib";
import { pipeline } from "node:stream";
import { spawn, execFile, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import net from "node:net";
import type { AddressInfo } from "node:net";
import type { ChildProcess, ExecFileException } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extractTimeLines } from "@kaigilb/gilbplatformcode-time-line";
import { ALLOWED, ALLOWED_LIST, DOMAIN_CATALOG, NEVER_SETTINGS, applyGrants, createGrantBook, hashOf, macOf, mergeGrant, neverReason, plainFileCheck, storeFolder, validateRequest, validateSetting } from "./settingGrants.js";
import type { ProjectRef } from "./settingGrants.js";
import { ACTION_KINDS, ACTION_STATUS_TOOL, ACTION_TOOL_NAMES, BRIDGE_SIGN, CANNOT_SHIP, GRANT_KIND, REQUEST_ACTION_TOOL, SHIP_BACKEND, createActionBook, realShipDeps, shipKeyPath } from "./approvedActions.js";
import type { ShipDeps } from "./approvedActions.js";
// bridge.sign (0.4.3): the modules are inlined in this order by scripts/build-bridge.mjs; signBook is handed the others' functions (see its header).
import { checkBranch, checkSha, checkSha256, checkVersionArg, recomputeFresh, prepareSigning, realGit, resolveGit, signKindOffered, GIT_PATH_ENV } from "./signCommit.js";
import { createConfirmBook } from "./signConfirm.js";
import { keyFileCheck, signNow } from "./signer.js";
import { createSignBook } from "./signBook.js";
import type { SignOps } from "./signBook.js";
import type { SignCommitConfig } from "./signCommit.js";
import { injectBridge, normalizeOrigin } from "./bridgeInject.js";
import { RENDER_PDF_TOOL, renderPdf, renderPdfDescription, renderPdfSchema } from "./renderPdf.js";
import { parseBriefArgs, BriefCopyGuard, RollingCopyGuard, checkPageAddress, sameSearchAddress, isForbiddenAddress, openPage, openPageInRun, PageStore, pageHtmlToText, checkFindings, FindingsSlot, saveFindingsReply, findingsForChat, OPEN_PAGE_TOOL, SAVE_FINDINGS_TOOL, RESEARCH_HOP_TOOLS, RESEARCH_TOOL_NAME, searchResultAddresses, pinnedLookup, BRIEF_LIMITS, briefText, briefFold, BRIEF_FULL_TEXT, BRIEF_COPY_MAX_HASHES, PAGES_PER_RUN, FINDINGS_NOTE, FINDINGS_MAX } from "./researchWeb.js";
import type { OpenPageDeps, ResearchBrief } from "./researchWeb.js";
import { createNonceCache, relayWindowCheck, relayProof, releaseFor } from "./releaseAuthority.js";
import type { ReleasePairing, ReleaseReq, ReleaseResult, ReleaseWho } from "./releaseAuthority.js";
// Setting grants (0.4.1): the allow-list and its checks are exported so the tests (and the app's tooling) use the very code the bridge runs.
// research hand-off logic (src/researchWeb.ts): re-exported for the tests
export { parseBriefArgs, BriefCopyGuard, RollingCopyGuard, checkPageAddress, sameSearchAddress, isForbiddenAddress, openPage, openPageInRun, PageStore, pageHtmlToText, checkFindings, FindingsSlot, saveFindingsReply, findingsForChat, OPEN_PAGE_TOOL, SAVE_FINDINGS_TOOL, RESEARCH_HOP_TOOLS, RESEARCH_TOOL_NAME, searchResultAddresses, pinnedLookup, BRIEF_LIMITS, briefText, briefFold, BRIEF_FULL_TEXT, BRIEF_COPY_MAX_HASHES, PAGES_PER_RUN, FINDINGS_NOTE, FINDINGS_MAX };
export { ALLOWED, ALLOWED_LIST, DOMAIN_CATALOG, NEVER_SETTINGS, applyGrants, createGrantBook, hashOf, macOf, mergeGrant, neverReason, storeFolder, validateRequest, validateSetting };

/** What the code reads from a caught error (Node errors carry `code`; our own body errors carry `status`). */
type ErrLike = { code?: string; message?: string; status?: number };
/** A tool the app page offers for one turn. */
interface ToolSpec { name: string; description?: string; inputSchema?: unknown }
/** The answer to one relayed tool call. */
interface ToolResult { text: string; isError: boolean }
interface PendingCall {
  resolve: (r: ToolResult) => void; reject: (e: unknown) => void; name: string; rpcId: unknown;
  /** Live turn with a tool context only: the arguments as sent (an attaching page is handed a call no page has claimed yet), and the seq of its `tool_request` event. */
  args?: string;
  seq?: number;
  /** Live turn with a tool context only: the pageId of the one page that claimed this call (POST /v1/tool-claim). Unset while the call waits for a page. */
  claimedBy?: string;
  /** The page's own random id of the claim that won (POST /v1/tool-claim `claimId`), so the same page asking again with it (its answer was lost) gets the same 200. */
  claimId?: string;
  /** 0.8.4: when the claim won (ms), so a page-gone sentence can say how long before the call was claimed. */
  claimedAt?: number;
  /**
   * Live turn with a tool context only: the platform turnId that was the job's CURRENT one when the CLI made this call (not when a page claims it). A claim hands out
   * this one, so a call, the hand-off it opens and that hand-off's later calls always run under one platform turnId, whatever message arrived in between.
   */
  platformTurnId?: string;
  /**
   * Set ONLY by the research brief gate (mcpReply, tool ask_agent_research) after the person said yes to that brief, on the one call it then relays.
   * A nested web turn is accepted only for a pending call that carries it. Nothing else sets it.
   */
  research?: boolean;
}
/** One issued pairing secret, kept by the hash of the secret. */
/**
 * `origin` is the origin every later request must carry (for a relayed pairing, the page behind the relay window). `authOrigin` is the REAL Origin header the
 * pairing was made with, and the only origin a ship approval looks at: a relay header can name any allowed page, so it never counts for authority (0.4.2).
 */
interface Pairing {
  origin: string | null; authOrigin: string | null; principalHash: string | null; issued: number; lastUsed: number; saved: number;
  /** 0.5.0: "relay" when the pairing was made through the bridge window (its real Origin is the bridge's own), else "direct". */
  kind: "direct" | "relay";
  /** 0.5.0: 32 random bytes (hex), made at pairing time for a relay pairing that passed the window checks; kept in the pairings file (0600), never logged, never sent again. */
  relayKey: string | null;
  /** 0.5.0: the origin the bridge window said it saw (X-Relay-Origin) when a relay pairing was made. */
  attestedOrigin: string | null;
}
/** What the bridge needs of its caffeinate child: stop it, and hear that it failed or ended. */
export interface KeepAwakeChild {
  kill(signal?: NodeJS.Signals | number): boolean;
  on(event: "error" | "exit", listener: (...args: any[]) => void): unknown;
}
/** A row of the pairings file, before it is checked. */
type PairingRow = { hash?: unknown; origin?: unknown; authOrigin?: unknown; principalHash?: unknown; issued?: unknown; lastUsed?: unknown; kind?: unknown; relayKey?: unknown; attestedOrigin?: unknown } | null;
/** One chat turn (a hand-off is a nested turn). */
interface Turn {
  id: string;
  /** Pictures of this turn (sent to the child on stdin, never logged); empty for most turns and every hand-off. */
  images: TurnImage[];
  mcpToken: string;
  system: string;
  tools: ToolSpec[];
  model: string;
  /** The effort the person chose ("" when none): passed to the child as --effort. A hand-off inherits its parent's. */
  effort: string;
  /** 0.5.9: the helper agents of this turn, one per job kind the person gave a model (coding: code turns only; writing and reading: code and plan turns). Empty = none. */
  helpers: HelperMap;
  /** Code turn only: the page shows an Open button for the built app, so the prompt tells the agent to build (client.preview). */
  preview: boolean;
  pending: Map<string, PendingCall>;
  closed: boolean;
  child: ChildProcess | null;
  send: (event: string, data: unknown) => void;
  parent: Turn | null;
  /** Nested turns this turn has opened. A turn holds at most MAX_HANDOFFS_AT_ONCE. */
  handoffs: Set<Turn>;
  /** The id of the parent's pending relayed call this nested turn answers. "" when the page did not send one. */
  parentCallId: string;
  /** The last ids of calls that were cancelled, so a late result for one is told "ignored", not "no such call". */
  cancelled: Set<string>;
  root: { calls: number };
  /** Set on the person's turn (never on `root`, the shared counter) the first time a relayed call is refused for the budget. */
  budgetSpent: boolean;
  /** A code turn: Claude Code may read, edit and run commands inside the workspace folder. */
  code: boolean;
  /** 0.3.19: the access mode as it was when this turn was created. The turn never looks at the live mode again. */
  computer: boolean;
  filesOnly: boolean;
  /** Code turn only: the project (a direct subfolder of the code folder) this turn runs inside, or null for the code folder itself. */
  proj: { path: string; name: string; id: string } | null;
  /** Code turn only: "each-write" makes Claude Code ask the bridge (bridge_approve) before a write or a command. */
  approval: "session" | "each-write";
  /** Questions put to the person in this turn (each-write), kept after the answer so a second answer is told "already answered". */
  /** SHA-256 hex of the pairing secret that started this turn: only that pairing may answer its questions. */
  owner: string;
  /** 0.5.0: the relay proof of the request that started this turn (a relay pairing only); the tool call that asks for a ship or a signing is judged by it. */
  relayProof?: ReleaseResult;
  /** When the turn began (ms), the time of its last sign of life (ms), what that was (the activity wording), and how many tool calls it made. */
  startedAt: number;
  lastActivityAt: number;
  lastActivity: string;
  toolCalls: number;
  /** How many hand-offs this (top-level) turn has started. */
  handoffCount: number;
  /** Set when the person's pairing asked for the turn to be cancelled (POST /v1/turn/cancel). */
  cancelRequested: boolean;
  /** Code turn: the pid of each claude this turn ran (a resumed session that failed runs a second one). The git save waits on them. */
  codePids: number[];
  /** The page's own random reference for this turn (POST /v1/turn `clientRef`), so a Stop that comes before the page has read `turn_started` can still name the turn. */
  clientRef?: string;
  approvals: Map<string, { settle: (allow: boolean, message?: string, scope?: WebScope) => void; answered: boolean }>;
  /** Folder mode: the person allowed every WebFetch for the rest of THIS turn. Never copied to a hand-off, a later turn or another pairing. */
  webTurnGrant: boolean;
  /** 0.4.0: the last Time line value sent to the page as `time_left` for this (top) turn; undefined until one is sent. */
  timeLeftLast?: string;
  /** 0.4.0: how many `time_left` events were sent for this turn (TIME_LEFT_MAX_EVENTS + 1 once the cap notice is written). */
  timeLeftSent?: number;
  /** Background job runtime: set on a code turn that keeps its CLI session open. Its events are numbered and kept in `log`; the page may leave and come back. */
  live?: LiveState;
  /** The one-shot fallback (liveInput off), code turn only: messages sent while the child runs, sent (resumed) after it ends. */
  inputQueue?: string[];
  /** A research web turn (a nested turn started with `web: 1` for an approved ask_agent_research call). Memory only: nothing of it is written to disk. */
  web?: WebRun;
}
/** What one research web turn holds: the addresses its searches returned, the pages it opened, the findings it saved, and what waits for an address. */
interface WebRun {
  /** The addresses the run's WebSearch calls returned (deduplicated, at most WEB_ADDRESSES_MAX). open_page opens only one of these. */
  addresses: string[];
  /** The ids of the run's WebSearch tool_use blocks: only a tool_result for one of them can add addresses. */
  searchIds: Set<string>;
  store: PageStore;
  slot: FindingsSlot;
  /** open_page calls that wait for a search result; each is called when addresses were added. */
  waiters: Set<() => void>;
  /** The bridge stopped the run itself (a tool or a start that was not allowed): the turn ends with an error, not findings. */
  refused: boolean;
  /** The one findings message was sent. */
  answered: boolean;
}
/** The state of a live code turn (see TurnLog): its numbered events, the responses that are reading them now, and what the CLI said about background work. */
interface LiveState {
  log: TurnLog;
  /** The responses reading the turn now: the POST /v1/turn stream and any GET /v1/turns/:id/events. A response that closes is only taken off this list. */
  attached: Set<ServerResponse>;
  /** The ids and descriptions of the top-level background tasks the CLI reports running (a task a sub-agent owns is its parent's work, not listed). */
  bg: Map<string, string>;
  /** Every task id the CLI reports running, sub-agents' included: stdin is closed only when this is empty. */
  all: Set<string>;
  /** A turn of the CLI is under way (an init or a step was seen and its result has not come). */
  awaitingResult: boolean;
  /** When each message of the person was written to the CLI and no init has shown since (ms, bridge clock). */
  pending: number[];
  /** Results that were sent to the page as `message` or `error`. */
  answers: number;
  /** When the last progress-driven `bg_status` was sent (ms, bridge clock), so progress is at most one per 5 s. */
  progressAt: number;
  /** The CLI's own "Background tasks still running ... stopping them" line, when it said it (kept as the reason for the agents that die next). */
  cliStopLine: string;
  /** The CLI's stdin has been closed (by the bridge, when it was idle). */
  stdinClosed: boolean;
  /** How the CLI ended: set at its close. */
  exit?: { code: number | null; signal: string | null };
  /** A result of the CLI has been seen (stdin is never closed before the first). */
  resultSeen: boolean;
  /** When the CLI last wrote any line (ms, bridge clock). */
  lastEventAt: number;
  /** Writes one message of the person to the open stdin as a stream-json line; false when stdin is closed or gone. Undefined while no child runs. */
  write?: ((text: string) => boolean) | undefined;
  /**
   * Tool calls that survive a reload: what the page that started the job told the bridge it needs to run a platform call (POST /v1/turn `toolContext`).
   * Memory only: never written to disk, a log or an event, and dropped with the turn. It holds no token and no secret, because every platform request is
   * still signed by a page as the person. Unset for a page that sent none: that turn's calls are relayed as they were before claims existed.
   */
  toolCtx?: ToolContext | undefined;
  /** The person's texts for this job: the first one, then each one the bridge answered 202 to (recorded before the line goes to the CLI). Only the newest that can ever fit MAX_USER_TEXT are kept. */
  texts: string[];
  /** The pages (a page object's random pageId) that read this turn, and when the last stream of one closed (see PAGE_GRACE_MS). */
  pages: Map<string, { streams: number; timer: ReturnType<typeof setTimeout> | null; closedAt?: number }>;
}
/** What a page needs to run a platform call for a live turn, as it posted it. */
interface ToolContext { principal: string; fields: { turnId: string; contentVaultIds?: string[]; agent?: string; agentEntry?: string }; userText: string }
/** How far an allowed WebFetch reaches: this page only, or every page for the rest of the turn. */
export type WebScope = "once" | "turn";
export const WEB_SCOPES: WebScope[] = ["once", "turn"];
/** A JSON-RPC message from the local claude process. */
interface McpMsg { id?: unknown; method?: string; params?: { _meta?: { progressToken?: unknown }; protocolVersion?: string; name?: unknown; arguments?: unknown; requestId?: unknown } }
/** One line of claude's stream-json output (only the fields read here). */
interface ClaudeEvent {
  type?: string;
  subtype?: string;
  model?: string;
  apiKeySource?: unknown;
  cwd?: unknown;
  tools?: unknown[];
  mcp_servers?: unknown[];
  num_turns?: number;
  is_error?: boolean;
  result?: unknown;
  permissionMode?: unknown;
  message?: { content?: unknown; model?: unknown; usage?: unknown };
  /** Set on an `assistant` line a sub-agent wrote; the person's own steps carry none. */
  parent_tool_use_id?: unknown;
  /** Per-model token counts on a `result` line. Only the fields named here are read. */
  modelUsage?: Record<string, ModelUsageCounts>;
  /** U1: the same per model, for the replies since the last result (preferred by replyStats). */
  model_usage_since_last_result?: unknown;
  /** U1: `result` line figures read by replyStats only. */
  duration_ms?: unknown;
  ttft_ms?: unknown;
  total_cost_usd?: unknown;
  /** U1: only `server_tool_use.web_search_requests` / `.web_fetch_requests` are read. */
  usage?: unknown;
  /** U1: only `spawned` is read. */
  subagent_stats?: unknown;
  /** A `rate_limit_event` line: the plan's limit windows. Read only through sanitizeRateLimit. */
  rate_limit_info?: unknown;
}
/** The counts a `modelUsage` entry may carry. Anything else on the entry is ignored. */
interface ModelUsageCounts {
  inputTokens?: unknown;
  outputTokens?: unknown;
  cacheReadInputTokens?: unknown;
  cacheCreationInputTokens?: unknown;
  contextWindow?: unknown;
  thinkingTokens?: unknown;
  webSearchRequests?: unknown;
}
/** A count the page may be shown: a finite integer from 0 to 1e9. Anything else is left out. */
/** One plan limit window the page may be shown (GZ1). */
export interface LimitWindow { name: string; utilization: number; resetsAt: number; status: LimitStatus; surpassedThreshold?: number }
export type LimitStatus = "allowed" | "allowed_warning" | "rejected";
/** The latest limits the CLI printed: only these fields ever leave the bridge. `seenAt` is when the bridge read them (ISO). */
export interface PlanLimits { status: LimitStatus; rateLimitType?: string; isUsingOverage?: boolean; windows: LimitWindow[]; seenAt: string }
const LIMIT_STATUSES: readonly string[] = ["allowed", "allowed_warning", "rejected"];
const LIMIT_NAME = /^[a-z0-9_]{1,40}$/;
const LIMIT_MAX_WINDOWS = 8;
const unit = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
/**
 * The CLI's `rate_limit_info`, cut down to what the page shows. A number must be in range, a status one of the three known, a window name
 * lower-case letters, digits and "_" (up to 40). Unknown keys are dropped (so no id, no uuid, no overage reason travels); a window that
 * fails is left out; a line with a bad top-level status or with no valid window is dropped as a whole (null).
 */
export function sanitizeRateLimit(info: unknown, seenAt: string): PlanLimits | null {
  if (info === null || typeof info !== "object" || Array.isArray(info)) return null;
  const i = info as Record<string, unknown>;
  if (typeof i.status !== "string" || !LIMIT_STATUSES.includes(i.status)) return null;
  const uw = i.unifiedWindows;
  if (uw === null || typeof uw !== "object" || Array.isArray(uw)) return null;
  const windows: LimitWindow[] = [];
  for (const [name, w] of Object.entries(uw as Record<string, unknown>)) {
    if (windows.length >= LIMIT_MAX_WINDOWS) break;
    if (!LIMIT_NAME.test(name) || w === null || typeof w !== "object" || Array.isArray(w)) continue;
    const x = w as Record<string, unknown>;
    if (!unit(x.utilization) || typeof x.resetsAt !== "number" || !Number.isInteger(x.resetsAt) || x.resetsAt < 1_000_000_000 || x.resetsAt > 40_000_000_000) continue;
    if (typeof x.status !== "string" || !LIMIT_STATUSES.includes(x.status)) continue;
    windows.push({ name, utilization: x.utilization, resetsAt: x.resetsAt, status: x.status as LimitStatus, ...(unit(x.surpassedThreshold) ? { surpassedThreshold: x.surpassedThreshold } : {}) });
  }
  if (windows.length === 0) return null;
  return {
    status: i.status as LimitStatus,
    ...(typeof i.rateLimitType === "string" && LIMIT_NAME.test(i.rateLimitType) ? { rateLimitType: i.rateLimitType } : {}),
    ...(typeof i.isUsingOverage === "boolean" ? { isUsingOverage: i.isUsingOverage } : {}),
    windows,
    seenAt,
  };
}
const USAGE_MAX = 1_000_000_000;
function usageCount(v: unknown): number | undefined {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > USAGE_MAX) return undefined;
  return v;
}
/** Token summary for one result: `model`, `contextWindow`, and whichever of the four counts are valid. */
interface TurnUsage {
  model: string;
  contextWindow: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
}
/** The counts one model call used, from an `assistant` line's `message.usage` (the CLI's snake_case names). */
interface StepUsage {
  inputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
}
/**
 * The usage of one top-level `assistant` line, or undefined when the line is a sub-agent's, is for another model than
 * `reportedModel`, or carries no usage object. A bad count is left out of the answer (never replaced by another number).
 */
function stepUsage(ev: ClaudeEvent, reportedModel: string): StepUsage | undefined {
  if (ev.parent_tool_use_id !== undefined && ev.parent_tool_use_id !== null) return undefined;
  const m = ev.message;
  if (!m || typeof m !== "object") return undefined;
  if (typeof m.model === "string" && m.model !== "" && reportedModel !== "" && baseModelId(m.model) !== baseModelId(reportedModel)) return undefined;
  const raw = m.usage;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const u = raw as Record<string, unknown>;
  const step: StepUsage = {};
  const inputTokens = usageCount(u.input_tokens);
  const cacheReadInputTokens = usageCount(u.cache_read_input_tokens);
  const cacheCreationInputTokens = usageCount(u.cache_creation_input_tokens);
  if (inputTokens !== undefined) step.inputTokens = inputTokens;
  if (cacheReadInputTokens !== undefined) step.cacheReadInputTokens = cacheReadInputTokens;
  if (cacheCreationInputTokens !== undefined) step.cacheCreationInputTokens = cacheCreationInputTokens;
  // A line that carries no context (usage {} or only output_tokens) is not a step: it must not replace a good one.
  if (!((inputTokens ?? 0) > 0 || (cacheReadInputTokens ?? 0) > 0 || (cacheCreationInputTokens ?? 0) > 0)) return undefined;
  return step;
}
/** A model id without a trailing bracket suffix such as `[1m]`, lower-cased, for comparing the init id with a step's id. */
function baseModelId(id: string): string {
  return id.replace(/\[[^\]]*\]$/, "").trim().toLowerCase();
}
/**
 * Context windows measured on the real CLI, used ONLY when the result's modelUsage gives no window for the main model.
 * Each use is logged. Source: `claude -p --model fable --output-format json` on 2026-11-29 reported contextWindow 1000000.
 * Add a model here only from such a measurement.
 */
const CONTEXT_WINDOW_FALLBACK: Readonly<Record<string, number>> = { "claude-fable-5-2": 1_000_000 };
/**
 * The modelUsage key of the turn's main model: the key equal to `reportedModel` (the model of the first init), else the one
 * key with the same base id (`claude-fable-5-2[1m]` and `claude-fable-5-2` are one model). Never another model: the result
 * also carries helper models (claude-haiku-5-5 runs the CLI's small tasks), whose window and counts say nothing about this
 * conversation's context.
 */
function mainModelKey(modelUsage: Record<string, ModelUsageCounts>, reportedModel: string): string | undefined {
  if (Object.prototype.hasOwnProperty.call(modelUsage, reportedModel)) return reportedModel;
  const want = baseModelId(reportedModel);
  const same = Object.keys(modelUsage).filter((key) => baseModelId(key) === want);
  return same.length === 1 ? same[0] : undefined;
}
/**
 * The token summary of one turn: the main model, its context window, and the context of the turn's LAST model call.
 *
 * Why only the last step (0.5.1): result.modelUsage cannot measure the context. It adds up every call of the turn (each tool
 * step re-sends the whole context), and on `--resume` it is the whole SESSION's sum, because the CLI restores its saved cost
 * state. GilbApp's meter read 1,267,310 of 1,000,000 that way and started a fresh chat while the real context was 106,167.
 * So with no last step the three context counts are left out (the page shows the meter as unknown and does not start fresh
 * on its own); they are never filled from modelUsage. outputTokens stays the result's figure (it is not used for the meter).
 *
 * The window is the main model's own `contextWindow`. Only when modelUsage gives none, the measured table is used (logged);
 * with no table entry there is no summary. No other field of the result is copied.
 */
function turnUsage(modelUsage: ClaudeEvent["modelUsage"], reportedModel: string, lastStep?: StepUsage, log?: (line: string) => void): TurnUsage | undefined {
  if (!reportedModel) return undefined;
  const all: Record<string, ModelUsageCounts> = modelUsage && typeof modelUsage === "object" && !Array.isArray(modelUsage) ? modelUsage : {};
  const key = mainModelKey(all, reportedModel);
  const found = key !== undefined ? all[key] : undefined;
  const raw = found && typeof found === "object" && !Array.isArray(found) ? found : undefined;
  let contextWindow = raw ? usageCount(raw.contextWindow) : undefined;
  if (contextWindow === undefined) {
    const measured = CONTEXT_WINDOW_FALLBACK[baseModelId(reportedModel)];
    if (measured === undefined) return undefined;
    contextWindow = measured;
    log?.(`usage: the result gave no context window for ${reportedModel}; using the measured ${measured}`);
  }
  // Labelled with the reported (init) id, the id the page's message carries: a page keeps a reading only when the two agree,
  // and `claude-fable-5-2[1m]` against a `claude-fable-5-2` key would otherwise drop the meter (Agent.Tester F12, 2026-11-29).
  const usage: TurnUsage = { model: reportedModel, contextWindow };
  // A kept last step is used whole: a count it lacks is 0, never filled from the summed modelUsage.
  if (lastStep) {
    usage.inputTokens = lastStep.inputTokens ?? 0;
    usage.cacheReadInputTokens = lastStep.cacheReadInputTokens ?? 0;
    usage.cacheCreationInputTokens = lastStep.cacheCreationInputTokens ?? 0;
  }
  const outputTokens = raw ? usageCount(raw.outputTokens) : undefined;
  if (outputTokens !== undefined) usage.outputTokens = outputTokens;
  return usage;
}
/** One model's share of a reply (U1): the model id and whichever of the six counts are valid. */
export interface ReplyModelStats { model: string; inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number; thinkingTokens?: number; webSearchRequests?: number }
/** The "Last reply" figures of one result (U1). Only valid fields are present; no id of any kind. */
export interface ReplyStats { durationMs?: number; ttftMs?: number; numTurns?: number; helpersStarted?: number; webSearches?: number; webFetches?: number; apiPriceUsd?: number; models: ReplyModelStats[] }
const REPLY_MODEL_ID = /^[A-Za-z0-9._\-\[\]]{1,80}$/;
const REPLY_MAX_MODELS = 8;
const REPLY_MAX_MS = 172_800_000;
const REPLY_COUNT_KEYS = ["inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens", "thinkingTokens", "webSearchRequests"] as const;
const replyObj = (v: unknown): Record<string, unknown> | undefined => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const replyMs = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= REPLY_MAX_MS ? v : undefined);
/**
 * The figures of one `result` line for the page's "Last reply" (U1), cut down to named fields. A bad value is left out, never replaced.
 * Per model: `model_usage_since_last_result` when it is an object (the replies since the last result), else `modelUsage`.
 * A model id outside [A-Za-z0-9._-[]]{1,80} drops its entry; so does an entry with no valid count; at most 8 models, the largest
 * output first, then by name. Nothing valid at all gives undefined. No other field is copied (no session id, uuid, agent id, cost per model).
 */
/** 0.5.9: which helper agents ran this reply, from the result's `subagent_stats.by_type`: only the three agent names, only whole numbers of 1 or more. Nothing else of subagent_stats is passed on. */
export function helpersRan(result: ClaudeEvent): Record<string, number> | undefined {
  const byType = replyObj(replyObj(result.subagent_stats)?.by_type);
  if (!byType) return undefined;
  const out: Record<string, number> = {};
  for (const k of HELPER_KINDS) {
    const n = Object.prototype.hasOwnProperty.call(byType, HELPERS[k].agent) ? byType[HELPERS[k].agent] : undefined;
    if (typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 1e9) out[HELPERS[k].agent] = n;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
export function replyStats(result: ClaudeEvent): ReplyStats | undefined {
  const r = replyObj(result);
  if (!r) return undefined;
  const stats: ReplyStats = { models: [] };
  const durationMs = replyMs(r.duration_ms);
  const ttftMs = replyMs(r.ttft_ms);
  const numTurns = usageCount(r.num_turns);
  if (durationMs !== undefined) stats.durationMs = durationMs;
  if (ttftMs !== undefined) stats.ttftMs = ttftMs;
  if (numTurns !== undefined) stats.numTurns = numTurns;
  const helpersStarted = usageCount(replyObj(r.subagent_stats)?.spawned);
  if (helpersStarted !== undefined) stats.helpersStarted = helpersStarted;
  const tools = replyObj(replyObj(r.usage)?.server_tool_use);
  const webSearches = usageCount(tools?.web_search_requests);
  const webFetches = usageCount(tools?.web_fetch_requests);
  if (webSearches !== undefined) stats.webSearches = webSearches;
  if (webFetches !== undefined) stats.webFetches = webFetches;
  const cost = r.total_cost_usd;
  if (typeof cost === "number" && Number.isFinite(cost) && cost >= 0 && cost <= 100000) stats.apiPriceUsd = Math.round(cost * 10000) / 10000;
  const perModel = replyObj(r.model_usage_since_last_result) ?? replyObj(r.modelUsage);
  const models: ReplyModelStats[] = [];
  for (const [id, raw] of Object.entries(perModel ?? {})) {
    const e = replyObj(raw);
    if (!e || !REPLY_MODEL_ID.test(id)) continue;
    const m: ReplyModelStats = { model: id };
    let any = false;
    for (const k of REPLY_COUNT_KEYS) {
      const n = usageCount(e[k]);
      if (n !== undefined) { m[k] = n; any = true; }
    }
    if (any) models.push(m);
  }
  models.sort((a, b) => (b.outputTokens ?? 0) - (a.outputTokens ?? 0) || (a.model < b.model ? -1 : a.model > b.model ? 1 : 0));
  stats.models = models.slice(0, REPLY_MAX_MODELS);
  return Object.keys(stats).length > 1 || stats.models.length > 0 ? stats : undefined;
}
interface RunClaudeOut { result?: ClaudeEvent; error?: string; sessionId: string; model: string; apiKeyRefused?: boolean; bridgeRefused?: true; lastStep?: StepUsage | undefined }
interface ClaudeMode { sessionId: string; resume: boolean }
/** The JSON `claude auth status` prints. */
interface AuthStatus { loggedIn?: unknown; authMethod?: unknown; subscriptionType?: unknown; email?: string }
/** The status.json file the CLI side writes next to the control token. */
interface StatusFile { ok?: boolean; port?: number; at?: unknown; reason?: unknown; billing?: unknown; pid?: number }
export interface LaunchctlResult { code: number; out: string }
export interface ServiceResult { ok: boolean; message: string }
export interface ServiceDeps {
  launchctl: (args: string[]) => Promise<LaunchctlResult>;
  uid: number;
  home: string;
  nodePath: string;
  file: string;
  env: NodeJS.ProcessEnv;
  log?: ((line: string) => void) | undefined;
  platform?: string | undefined;
  check?: typeof checkSubscriptionLogin | undefined;
  sleep?: ((ms: number) => Promise<unknown>) | undefined;
  // Windows Always On only (everything below is injected by the tests; the CLI uses the real ones).
  /** Runs a program with an argument list and no shell (reg.exe, taskkill.exe, wscript.exe). */
  exec?: ((file: string, args: string[], o?: { detached?: boolean }) => Promise<LaunchctlResult>) | undefined;
  /** The service files on disk. */
  sfs?: ServiceFs | undefined;
  /** Is a process with this pid running? */
  alive?: ((pid: number) => boolean) | undefined;
  /** GET /v1/hello on 127.0.0.1:port; null when nothing answers. */
  hello?: ((port: number) => Promise<{ bridge?: string; build?: string } | null>) | undefined;
  /** Files for resolving `claude` (tests). */
  files?: PlatformOpts["files"] | undefined;
  /** The clock, in milliseconds (the supervisor's heartbeat is read against it). */
  now?: (() => number) | undefined;
}
export interface ServiceFs {
  mkdirp(p: string): void;
  write(p: string, data: string | Buffer): void;
  read(p: string): string;
  exists(p: string): boolean;
  rm(p: string): void;
  /** Removes the folder only when it holds nothing. */
  rmdirIfEmpty(p: string): void;
  /** File names (not paths) in a folder; empty when it is not there. */
  list?(p: string): string[];
}

export const BRIDGE_VERSION = "1";
/** Package version of this bridge. `/v1/hello` reports it; an older bridge sends none. */
export const BRIDGE_BUILD = "0.8.4";
export const DEFAULT_PORT = 47821;
const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * Environment variables that would make the CLI bill an API key, a gateway or a cloud provider instead of the subscription,
 * or sign in as someone else. Exact names first, then whole families by prefix, so a variable added in a later CLI version
 * under a known family is still removed. (Names checked against `strings` of claude 2.1.310.)
 */
export const BILLING_ENV_DENY = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_CUSTOM_HEADERS",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDE_CODE_SESSION_ACCESS_TOKEN",
  "CLAUDE_CODE_REMOTE_SDK_URL",
  "CLAUDE_API_KEY",
];

/** Families removed by prefix: provider and gateway switches, API-key helpers, other-account tokens, cloud bearer tokens. */
export const BILLING_ENV_DENY_PREFIXES = [
  "ANTHROPIC_",
  "CLAUDE_CODE_USE_",
  "CLAUDE_CODE_OAUTH_",
  "CLAUDE_CODE_CUSTOM_OAUTH",
  "CLAUDE_CODE_API_",
  "CLAUDE_CODE_GATEWAY_",
  "CLAUDE_CODE_HOST_",
  "CLAUDE_CODE_PROVIDER_",
  "CLAUDE_CODE_MODEL_CATALOG",
  "CLAUDE_CODE_CLIENT_",
  "CLAUDE_BRIDGE_",
  "CLAUDE_BG_",
  "AWS_BEARER_TOKEN_",
];

const envDenied = (k: string) => {
  const u = k.toUpperCase(); // Windows env names are case-insensitive
  return BILLING_ENV_DENY.includes(u) || BILLING_ENV_DENY_PREFIXES.some((p) => u.startsWith(p));
};

/**
 * How long a code turn's Claude Code waits for background agents and tasks after its last reply: 10 hours.
 * Spec: Background job runtime - a background agent from a code chat runs up to 10 h; only its own end, Stop, or a bridge restart ends it.
 * WHY: the CLI stops them 10 minutes after the last turn unless CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS says otherwise (measured on the real CLI v2.1.332,
 * repro-stream.log, 2026-11-30 22:36:57 UTC: "Background tasks still running 10m after the last turn ...; stopping them."), and when claude exits
 * the bridge's reap ends everything the turn started.
 * WHY NOT 0 ("wait indefinitely"): an agent that is stuck must still end; 10 hours is a bound, not a promise to run that long.
 */
export const BG_WAIT_CEILING_MS = 10 * 60 * 60 * 1000;
/** The name of that variable. */
export const BG_WAIT_CEILING_ENV = "CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS";
/** A code turn's child environment with the background wait ceiling set. The bridge's value wins over an inherited one: a person's shell must not bring back the 10-minute stop. */
export function withBgWaitCeiling(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, [BG_WAIT_CEILING_ENV]: String(BG_WAIT_CEILING_MS) };
}

/** The environment a `claude` child gets: ours, minus everything in {@link BILLING_ENV_DENY} and {@link BILLING_ENV_DENY_PREFIXES}. */
export function childEnv(env: NodeJS.ProcessEnv = process.env) {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!envDenied(k)) out[k] = v;
  // The Claude CLI gives up on one MCP tool call after its own default wait, far shorter than a hand-off may run here.
  // Make it wait as long as the bridge does (a larger value the person set themselves is kept).
  const own = Number(out.MCP_TOOL_TIMEOUT);
  if (!(Number.isFinite(own) && own > MCP_TOOL_TIMEOUT_MS)) out.MCP_TOOL_TIMEOUT = String(MCP_TOOL_TIMEOUT_MS);
  // Belt and braces: the CLI's idle limit (reset by progress) gets the same value.
  const ownIdle = Number(out.CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT);
  if (!(Number.isFinite(ownIdle) && ownIdle > MCP_TOOL_TIMEOUT_MS)) out.CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT = String(MCP_TOOL_TIMEOUT_MS);
  return out;
}

/**
 * The only environment variable names a CODE turn's Claude Code gets (on Windows, matched without regard to case): ordinary paths, language,
 * terminal and proxy settings, and the usual version-manager homes. Tokens and keys in the person's environment are not passed on.
 * The Claude Code names (CLAUDE_CODE_*, CLAUDE_CONFIG_DIR) are kept too, except any whose name holds TOKEN, KEY or SECRET; the
 * billing variables childEnv removes stay removed. A name that starts with LC_ is a locale setting and is kept.
 */
export const CODE_ENV_ALLOW: readonly string[] = [
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "TMP", "TEMP", "LANG", "LANGUAGE", "TZ", "TERM", "COLORTERM", "NO_COLOR", "FORCE_COLOR",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
  "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR",
  "NVM_DIR", "NVM_BIN", "VOLTA_HOME", "FNM_DIR", "PNPM_HOME", "COREPACK_HOME",
  // What the bridge itself sets for the child (see childEnv):
  "MCP_TOOL_TIMEOUT", "CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT", "CLAUDE_CONFIG_DIR",
];
/** Added on Windows. */
export const CODE_ENV_ALLOW_WIN32: readonly string[] = [
  "SystemRoot", "SystemDrive", "windir", "ComSpec", "PATHEXT", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "ProgramData",
  "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "CommonProgramFiles", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS",
];

/** The environment of a code turn's child: {@link childEnv} (so the billing variables are gone first), cut down to {@link CODE_ENV_ALLOW}. */
export function codeChildEnv(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, extraPrefixes: readonly string[] = []): NodeJS.ProcessEnv {
  const win = platform === "win32";
  const norm = (k: string) => (win ? k.toUpperCase() : k);
  const spellings = [...CODE_ENV_ALLOW, ...(win ? CODE_ENV_ALLOW_WIN32 : [])];
  const allow = new Set(spellings.map(norm));
  const kept = new Map<string, { k: string; v: string | undefined; exact: boolean }>();
  for (const [k, v] of Object.entries(childEnv(env))) {
    const n = norm(k);
    const secretName = /TOKEN|KEY|SECRET/i.test(k); // for every name, LC_* and CLAUDE_CODE_* included
    const ok = (!secretName && (allow.has(n) || n.startsWith("LC_") || n.startsWith("CLAUDE_CODE_") || n === "CLAUDE_CONFIG_DIR")) || extraPrefixes.some((p) => n.startsWith(norm(p))); // extraPrefixes: test-only
    if (!ok) continue;
    // One spelling per name on Windows (names are case-insensitive there): the allow-list's own spelling if present, else the first seen.
    const prev = kept.get(n);
    const exact = spellings.includes(k);
    if (!prev || (!prev.exact && exact)) kept.set(n, { k, v, exact });
  }
  const out: NodeJS.ProcessEnv = {};
  for (const { k, v } of kept.values()) out[k] = v;
  return out;
}

// Single-file use (downloaded from the app): allowed-origins.json is not next to this file, so these built-in
// defaults apply. The source keeps this list EMPTY: the host app names its own origins, and the Vite plugin
// (claudeCodeBridgeFile({ defaultAllowedOrigins })) writes them into this one line when it serves or emits the file.
export const DEFAULT_ALLOWED_ORIGINS: string[] = [];

// Self-update (SU-1: the pure checks only; nothing here reads the network or writes a file). Like DEFAULT_ALLOWED_ORIGINS,
// the source keeps both lines EMPTY and the host app's build writes them in: the address the manifest and the file are
// fetched from, and the pinned public keys (32 raw bytes, base64). Each line must appear exactly once, as written.
export const UPDATE_ORIGIN = "";
// Approved actions (0.4.2). Like DEFAULT_ALLOWED_ORIGINS the source keeps these EMPTY, because this unit names no host: the host app writes them in. Empty
// SHIP_ORIGIN: no pairing may approve a ship (fail closed). Empty SHIP_VERSION_URL: the live version cannot be read, so a ship request is refused at its prechecks.
export const SHIP_ORIGIN = "";
export const SHIP_VERSION_URL = "";
// bridge.sign (0.4.3): the address of the app repository the bridge clones (GILBAPP_REMOTE) and of the live signed manifest it reads the live version from
// (LIVE_SIG_URL). Empty: the signing kind is not offered. The host's build writes them with injectBridge({ signRemote, liveSigUrl }).
export const GILBAPP_REMOTE = "";
export const LIVE_SIG_URL = "";
// bridge.sign (redesign): the GilbPlatformCode address the bridge fetches `main` from, to prove a vendored bridge was built from a commit on it. Empty: not offered.
export const PLATFORM_REMOTE = "";
// The sha256 of the injector block (src/bridgeInject.ts) built into this file. scripts/build-bridge.mjs writes it; the source keeps it empty, which means "not offered".
// A pull request's vendored vite-plugin.mjs must hold a block with this same hash, or the bridge refuses to sign it (the injector skew rule, signCommit.ts).
export const INJECTOR_SHA256 = "";
export const UPDATE_KEYS: { id: string; key: string }[] = [];

/** The manifest of one signed bridge file (`format` and `signature` are checked, then dropped). */
export interface UpdateManifest { version: string; sha256: string; size: number; signedAt: string; minBridge?: string; keyId: string }
export type UpdateVerdict = { ok: true; manifest: UpdateManifest } | { ok: false; code: string; message: string };

const UPDATE_LABEL = "gilb-claude-code-bridge-update-v1";
const UPDATE_MAX_BYTES = 5 * 1024 * 1024;
const UPDATE_MAX_FUTURE_MS = 24 * 60 * 60 * 1000;
/** A signing time older than this is not trusted (a host cannot pin a person to an ancient signed build). */
export const UPDATE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000;
/** DER prefix of an ed25519 SubjectPublicKeyInfo; the 32 raw key bytes follow. */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/**
 * The exact text a bridge update signature covers (UTF-8, LF, no trailing newline). The fixed first line binds the
 * signature to this purpose, so a signature made for anything else (e.g. an ontology snapshot) can never be replayed.
 * When `minBridge` is absent the last line is `minBridge=` with nothing after the equals sign: the line is always
 * present, so the signed text has one shape and an absent value cannot be confused with a dropped line.
 * The second line is `origin=<UPDATE_ORIGIN>` (SU-5a): the origin baked into the bridge that checks it. The manifest JSON does not carry it;
 * the bridge supplies its own, so a manifest signed for another app's origin fails as UpdateSignature (no cross-app replay).
 */
export function updateSignedText(m: { origin: string; version: string; sha256: string; size: number; signedAt: string; minBridge?: string }): string {
  return [UPDATE_LABEL, `origin=${m.origin}`, `version=${m.version}`, `sha256=${m.sha256}`, `size=${m.size}`, `signedAt=${m.signedAt}`, `minBridge=${m.minBridge ?? ""}`].join("\n");
}

/**
 * Compares two dotted build numbers ("0.3.15"): -1, 0 or 1; null when either is not digits separated by dots. A missing
 * part counts as 0, so "0.3" equals "0.3.0". (No equivalent helper existed in this file, so this is new.)
 */
export function compareBuilds(a: string, b: string): number | null {
  if (typeof a !== "string" || typeof b !== "string") return null;
  const shape = /^\d+(\.\d+)*$/;
  if (!shape.test(a) || !shape.test(b)) return null;
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

const updateFail = (code: string, message: string): { ok: false; code: string; message: string } => ({ ok: false, code, message });
const UPDATE_BAD_MSG = "The update information from the server could not be read. Try again later.";
const UPDATE_SIG_MSG = "The update did not pass the signature check, so it was NOT installed. Your bridge is unchanged. Tell support.";

/**
 * Decides whether a downloaded manifest may be acted on. Pure: no network, no files. Order matters: the signature is
 * checked BEFORE any version is compared, so an unsigned manifest learns nothing about versions.
 * Codes: UpdateBad (shape, version, or a signing time more than 24 h ahead), UpdateOff (no pinned keys, or a pinned key
 * that is not 32 bytes), UpdateSignature (unknown key id, wrong or unverifiable signature), UpdateCurrent (version not
 * strictly higher than `running`; not an error, nothing is installed), UpdateTooOld (`minBridge` above `running`).
 */
export function verifyUpdateManifest(raw: unknown, ctx: { running: string; keys: { id: string; key: string }[]; now: Date; origin: string }): UpdateVerdict {
  // a. shape
  const r = raw as Record<string, unknown> | null;
  const isPlain = r !== null && typeof r === "object" && !Array.isArray(r) && (Object.getPrototypeOf(r) === Object.prototype || Object.getPrototypeOf(r) === null);
  if (!isPlain) return updateFail("UpdateBad", UPDATE_BAD_MSG);
  const { format, version, sha256, size, signedAt, minBridge, keyId, signature } = r;
  if (format !== 1 || typeof version !== "string" || typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) return updateFail("UpdateBad", UPDATE_BAD_MSG);
  if (typeof size !== "number" || !Number.isInteger(size) || size < 1 || size > UPDATE_MAX_BYTES) return updateFail("UpdateBad", UPDATE_BAD_MSG);
  const isoShape = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
  if (typeof signedAt !== "string" || !isoShape.test(signedAt) || Number.isNaN(Date.parse(signedAt))) return updateFail("UpdateBad", UPDATE_BAD_MSG);
  if (typeof keyId !== "string" || keyId === "" || typeof signature !== "string" || signature === "") return updateFail("UpdateBad", UPDATE_BAD_MSG);
  if (minBridge !== undefined && typeof minBridge !== "string") return updateFail("UpdateBad", UPDATE_BAD_MSG);
  // Dotted numbers only, before the signature: a newline or "=" must never reach the signed text.
  const dotted = /^\d+(\.\d+)*$/;
  if (!dotted.test(version) || (minBridge !== undefined && !dotted.test(minBridge as string))) return updateFail("UpdateBad", UPDATE_BAD_MSG);
  const m: UpdateManifest = { version, sha256, size, signedAt, keyId, ...(minBridge !== undefined ? { minBridge } : {}) };
  // b. keys
  if (ctx.keys.length === 0 || typeof ctx.origin !== "string" || ctx.origin === "") return updateFail("UpdateOff", "This bridge cannot update itself. Use the command below.");
  // c. key id
  const pinned = ctx.keys.find((k) => k.id === keyId);
  if (!pinned) return updateFail("UpdateSignature", UPDATE_SIG_MSG);
  // d. signature
  const rawKey = Buffer.from(pinned.key, "base64");
  if (rawKey.length !== 32) return updateFail("UpdateOff", "This bridge cannot update itself. Use the command below.");
  // Strict base64 of exactly 64 bytes, and the one canonical spelling: no newline, url-safe, missing padding or trailing junk.
  const sigBytes = Buffer.from(signature, "base64");
  if (!/^[A-Za-z0-9+/]{86}==$/.test(signature) || sigBytes.toString("base64") !== signature) return updateFail("UpdateSignature", UPDATE_SIG_MSG);
  let good = false;
  try {
    const publicKey = crypto.createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, rawKey]), format: "der", type: "spki" });
    good = crypto.verify(null, Buffer.from(updateSignedText({ ...m, origin: ctx.origin }), "utf8"), publicKey, sigBytes);
  } catch {
    good = false;
  }
  if (!good) return updateFail("UpdateSignature", UPDATE_SIG_MSG);
  // e. strictly higher than the running build
  const cmp = compareBuilds(version, ctx.running);
  if (cmp === null) return updateFail("UpdateBad", UPDATE_BAD_MSG);
  if (cmp <= 0) return updateFail("UpdateCurrent", "This bridge is already the newest.");
  // f. minimum bridge
  if (minBridge !== undefined) {
    const floor = compareBuilds(minBridge as string, ctx.running);
    if (floor === null) return updateFail("UpdateBad", UPDATE_BAD_MSG);
    if (floor > 0) return updateFail("UpdateTooOld", "This bridge is too old to update by itself. Use the command below.");
  }
  // g. signing time not in the future
  if (Date.parse(signedAt) - ctx.now.getTime() > UPDATE_MAX_FUTURE_MS) return updateFail("UpdateBad", UPDATE_BAD_MSG);
  // h. not older than 400 days
  if (ctx.now.getTime() - Date.parse(signedAt) > UPDATE_MAX_AGE_MS) return updateFail("UpdateBad", "This update is too old to trust. Use the command below.");
  return { ok: true, manifest: m };
}

/** Whether downloaded bytes are the file the manifest describes: same length, same sha256, and the version it names inside. */
export function fileMatchesManifest(bytes: Uint8Array, m: { version: string; sha256: string; size: number }): { ok: true } | { ok: false; code: "UpdateMismatch"; message: string } {
  const bad = { ok: false as const, code: "UpdateMismatch" as const, message: "The downloaded file did not match what the server announced. Nothing was installed. Try again in a minute." };
  if (bytes.length !== m.size) return bad;
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== m.sha256) return bad;
  if (!Buffer.from(bytes).toString("utf8").includes(`BRIDGE_BUILD = "${m.version}"`)) return bad;
  return { ok: true };
}

/** One answer of the injected fetch. `truncated` is set when the byte cap stopped the read (bytes then holds exactly the cap). */
export interface UpdateFetchResult { status: number; finalUrl: string; bytes: Uint8Array; truncated?: boolean }
export interface UpdateFs {
  writeFileExclusive(p: string, bytes: Uint8Array, mode: number): Promise<void>;
  readFile(p: string): Promise<Uint8Array>;
  copyFile(src: string, dst: string): Promise<void>;
  rename(src: string, dst: string): Promise<void>;
  unlink(p: string): Promise<void>;
  writeFile(p: string, text: string, mode: number): Promise<void>;
  realpath(p: string): Promise<string>;
  /** lstat: a symlink is reported as one (never followed). */
  lstat(p: string): Promise<{ isFile(): boolean; isSymbolicLink?(): boolean }>;
  stat(p: string): Promise<{ uid: number; mode: number }>;
}
export interface UpdateDeps {
  origin: string;
  keys: { id: string; key: string }[];
  running: string;
  file: string;
  /** The path the person ran (process.argv[1] as given), when it is this file reached by another name. Default: `file`. */
  runPath?: string;
  /** Tests: another platform / user id. Default: this process. */
  platform?: string;
  getuid?: () => number;
  stateDir: string;
  fetch: (url: string, opts: { timeoutMs: number; maxBytes: number }) => Promise<UpdateFetchResult>;
  fs: UpdateFs;
  selfTest: (p: string) => Promise<{ code: number; stdout: string }>;
  now: () => Date;
  random: () => string;
  log: (msg: string) => void;
}
export type UpdateResult =
  | { updated: true; from: string; to: string }
  | { updated: false; reason: "current" }
  | { updated: false; code: string; message: string };

const UPDATE_MANIFEST_PATH = "/app/claude-code-bridge.json";
const UPDATE_FILE_PATH = "/app/claude-code-bridge.mjs";
const UPDATE_MANIFEST_MAX_BYTES = 8 * 1024;
let updateRunning = false;
/** Is an update running now? (hello reports it.) */
export const isUpdateRunning = (): boolean => updateRunning;
const rfail = (code: string, message: string): { updated: false; code: string; message: string } => ({ updated: false, code, message });

/**
 * The install pipeline (design section 3). Every effect is injected, so it is testable. Order: origin check, can-write
 * check (no network), manifest fetch, verify, file fetch, size/hash/version check, temp write (0600, exclusive), self-test,
 * re-hash from disk, copy the old file to `.prev`, atomic rename. The running file is changed ONLY by the rename; any
 * failure before it removes the temp file and leaves the file and `.prev` as they were. One run at a time.
 */
export async function runUpdate(deps: UpdateDeps): Promise<UpdateResult> {
  if (updateRunning) return rfail("UpdateRunning", "An update is already running.");
  updateRunning = true;
  try {
    return await runUpdateInner(deps);
  } finally {
    updateRunning = false;
  }
}

/** Two paths name the same place? Windows paths differ only in case (C:\\ and c:\\), so there they are compared without case. */
const samePath = (a: string, b: string, platform: string = process.platform): boolean => (platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * Can this bridge file be replaced safely from the app? (1) The path the person RUNS is a plain file, not a symlink (a symlink
 * would send the update to the link's target folder). (2) That is also its real path. (3) Its folder is owned by this user and
 * has no group or other write bit, so nobody else can swap the temp file or the `.prev` name. Windows: no mode check (it has no
 * owner and mode bits like these); the symlink check stays. Needs no network.
 */
export async function updateCanWrite(dfs: Pick<UpdateFs, "realpath" | "lstat" | "stat">, file: string, o: { runPath?: string | undefined; platform?: string | undefined; getuid?: (() => number) | undefined } = {}): Promise<boolean> {
  try {
    const run = o.runPath ?? file;
    const st = await dfs.lstat(run);
    if (st.isSymbolicLink?.() === true || !st.isFile()) return false;
    const platform = o.platform ?? process.platform;
    if (!samePath(await dfs.realpath(file), path.resolve(file), platform)) return false;
    if (platform !== "win32") {
      const uid = (o.getuid ?? process.getuid?.bind(process))?.();
      const dir = await dfs.stat(path.dirname(file));
      if (uid === undefined || dir.uid !== uid || (dir.mode & 0o022) !== 0) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** What `checkUpdate` found: a newer signed version, "already newest" (with the version the server offers), or a failure. */
export type UpdateCheck =
  | { kind: "available"; manifest: UpdateManifest }
  | { kind: "current"; latest: string }
  | { kind: "fail"; result: { updated: false; code: string; message: string } };

const UPDATE_NET_MSG = "Could not reach the server to fetch the update. Check your internet and try again.";

/** GET one file from the fixed origin: null on a thrown error, a timeout, a status other than 200, or a final address on another origin. */
async function updateGet(deps: Pick<UpdateDeps, "fetch">, origin: string, urlPath: string, timeoutMs: number, maxBytes: number): Promise<UpdateFetchResult | null> {
  try {
    const r = await deps.fetch(origin + urlPath, { timeoutMs, maxBytes });
    if (r.status !== 200 || new URL(r.finalUrl).origin !== origin) return null;
    return r;
  } catch {
    return null;
  }
}

/** Steps 2 to 5 of the pipeline: the fixed https origin, the manifest fetch (10 s, 8 KB), the shape and signature check, the version check. No file is touched. */
export async function checkUpdate(deps: Pick<UpdateDeps, "origin" | "keys" | "running" | "fetch" | "now">): Promise<UpdateCheck & { origin?: string }> {
  let origin: string;
  try {
    const u = new URL(deps.origin);
    if (u.protocol !== "https:") throw new Error("not https");
    origin = u.origin;
  } catch {
    return { kind: "fail", result: rfail("UpdateOff", "This bridge cannot update itself. Use the command below.") };
  }
  const mr = await updateGet(deps, origin, UPDATE_MANIFEST_PATH, 10_000, UPDATE_MANIFEST_MAX_BYTES);
  if (!mr) return { kind: "fail", result: rfail("UpdateNetwork", UPDATE_NET_MSG) };
  let parsed: unknown;
  try {
    if (mr.truncated) throw new Error("too big");
    parsed = JSON.parse(Buffer.from(mr.bytes).toString("utf8"));
  } catch {
    return { kind: "fail", result: rfail("UpdateBad", UPDATE_BAD_MSG) };
  }
  const v = verifyUpdateManifest(parsed, { running: deps.running, keys: deps.keys, now: deps.now(), origin });
  if (v.ok) return { kind: "available", manifest: v.manifest, origin };
  // UpdateCurrent comes only after the signature passed, so the version it names is a signed one.
  if (v.code === "UpdateCurrent") return { kind: "current", latest: String((parsed as { version?: unknown }).version) };
  return { kind: "fail", result: rfail(v.code, v.message) };
}

async function runUpdateInner(deps: UpdateDeps): Promise<UpdateResult> {
  const { fs: dfs } = deps;
  // The can-write check comes first: it needs no network.
  if (!(await updateCanWrite(dfs, deps.file, deps))) return rfail("UpdateCannotWrite", "This bridge file cannot be replaced from the app. Use the command below.");
  // Steps 2 to 5
  const c = await checkUpdate(deps);
  if (c.kind === "current") return { updated: false, reason: "current" };
  if (c.kind === "fail") return c.result;
  const manifest = c.manifest;
  const origin = c.origin as string;
  // d. file
  const fr = await updateGet(deps, origin, UPDATE_FILE_PATH, 60_000, manifest.size + 1);
  if (!fr) return rfail("UpdateNetwork", UPDATE_NET_MSG);
  // e. size, hash, version inside
  const first = fileMatchesManifest(fr.bytes, manifest);
  if (!first.ok) return { updated: false, code: first.code, message: first.message };
  // g. temp file next to the bridge file, exclusive, 0600
  // The name ends in .mjs: node loads any other extension as CommonJS and would refuse the self-test.
  const temp = path.join(path.dirname(deps.file), `${path.basename(deps.file).replace(/\.mjs$/, "")}.update-${deps.random()}.mjs`);
  const diskFail = (err: unknown): UpdateResult => {
    const why = String((err as ErrLike)?.code ?? "error").replace(/[^A-Za-z0-9_]/g, "").slice(0, 24) || "error";
    return rfail("UpdateDisk", `Could not write the update to your computer (${why}). Nothing was changed.`);
  };
  const cleanup = async (): Promise<void> => {
    try { await dfs.unlink(temp); } catch { /* ignore */ }
  };
  try {
    await dfs.writeFileExclusive(temp, fr.bytes, 0o600);
  } catch (err) {
    if ((err as ErrLike)?.code !== "EEXIST") await cleanup(); // never remove a file we did not create
    return diskFail(err);
  }
  try {
    // h. self-test
    let st: { code: number; stdout: string };
    try { st = await deps.selfTest(temp); } catch { st = { code: -1, stdout: "" }; }
    if (st.code !== 0 || st.stdout.trim() !== `build ${manifest.version}`) {
      await cleanup();
      return rfail("UpdateSelfTest", "The new version could not start on this computer, so it was NOT installed.");
    }
    // i. re-hash what is on disk
    let again: Uint8Array;
    try { again = await dfs.readFile(temp); } catch (err) { await cleanup(); return diskFail(err); }
    const second = fileMatchesManifest(again, manifest);
    if (!second.ok) {
      await cleanup();
      return { updated: false, code: second.code, message: second.message };
    }
    // j. keep the old file as `.prev`: written to a fresh exclusive name, then renamed over `.prev` (a link planted at `.prev` is replaced, never followed)
    const prevTemp = `${deps.file}.prev-${deps.random()}`;
    try {
      await dfs.writeFileExclusive(prevTemp, await dfs.readFile(deps.file), 0o600);
      await dfs.rename(prevTemp, deps.file + ".prev");
    } catch (err) {
      try { await dfs.unlink(prevTemp); } catch { /* ignore */ }
      await cleanup();
      return diskFail(err);
    }
    // k. the one step that changes the running file
    try { await dfs.rename(temp, deps.file); } catch (err) { await cleanup(); return diskFail(err); }
  } catch (err) {
    await cleanup();
    return diskFail(err);
  }
  // l. a note for the next start; the install already happened, so a failure here is only logged
  try {
    await dfs.writeFile(path.join(deps.stateDir, "update.json"), JSON.stringify({ from: deps.running, to: manifest.version, at: deps.now().toISOString(), sha256: manifest.sha256 }), 0o600);
  } catch {
    deps.log("update: installed, but update.json could not be written");
  }
  deps.log(`update: ok from ${deps.running} to ${manifest.version} sha256 ${manifest.sha256.slice(0, 12)}`);
  return { updated: true, from: deps.running, to: manifest.version };
}

/** GET with a hard byte cap and same-origin redirects only (at most 3). Stops reading once the cap is passed. */
export function realFetch(url: string, opts: { timeoutMs: number; maxBytes: number }): Promise<UpdateFetchResult> {
  return new Promise((resolve, reject) => {
    const origin = new URL(url).origin;
    let cur: http.ClientRequest | null = null;
    let curRes: http.IncomingMessage | null = null;
    // On the time limit the connection is destroyed too, so a slow server cannot keep a socket (and its buffer) alive.
    const timer = setTimeout(() => { curRes?.destroy(); cur?.destroy(); reject(new Error("timeout")); }, opts.timeoutMs);
    const done = (fn: () => void): void => { clearTimeout(timer); fn(); };
    const go = (u: string, redirects: number): void => {
      const mod = u.startsWith("https:") ? https : http;
      const req = mod.get(u, { headers: { "user-agent": "gilb-claude-code-bridge-update" } }, (res) => {
        curRes = res;
        const status = res.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          let next: URL;
          try { next = new URL(res.headers.location, u); } catch { return done(() => reject(new Error("bad redirect"))); }
          if (next.origin !== origin || redirects >= 3) return done(() => resolve({ status, finalUrl: next.href, bytes: new Uint8Array(0) }));
          return go(next.href, redirects + 1);
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (c: Buffer) => {
          total += c.length;
          if (total > opts.maxBytes) {
            const keep = opts.maxBytes - (total - c.length);
            chunks.push(c.subarray(0, keep));
            const bytes = new Uint8Array(Buffer.concat(chunks));
            req.destroy();
            return done(() => resolve({ status, finalUrl: u, bytes, truncated: true }));
          }
          chunks.push(c);
        });
        res.on("end", () => done(() => resolve({ status, finalUrl: u, bytes: new Uint8Array(Buffer.concat(chunks)) })));
        res.on("error", (e) => done(() => reject(e)));
      });
      cur = req;
      req.on("error", (e) => done(() => reject(e)));
    };
    go(url, 0);
  });
}

/** The real file operations for `runUpdate`. */
export const realFs: UpdateFs = {
  async writeFileExclusive(p, bytes, mode) {
    const h = await fs.promises.open(p, "wx", mode);
    try { await h.writeFile(bytes); } finally { await h.close(); }
  },
  async readFile(p) { return new Uint8Array(await fs.promises.readFile(p)); },
  copyFile: (src, dst) => fs.promises.copyFile(src, dst),
  rename: (src, dst) => fs.promises.rename(src, dst),
  unlink: (p) => fs.promises.unlink(p),
  async writeFile(p, text, mode) { await fs.promises.writeFile(p, text, { mode }); },
  realpath: (p) => fs.promises.realpath(p),
  lstat: (p) => fs.promises.lstat(p),
  stat: (p) => fs.promises.stat(p),
};

/** The exit code that asks the supervisor (launchd, the Windows supervisor) to start the bridge again right after an update. */
export const UPDATE_EXIT_CODE = 75;
/** A supervisor.json beat this young counts as alive. */
const SUPERVISOR_LIVE_MS = 10_000;

/**
 * Will something start this bridge again when it exits? True when launchd runs it under the install label (`XPC_SERVICE_NAME`),
 * when `GILB_BRIDGE_SUPERVISED=1` is set (the plist and the Windows supervisor set it), or when supervisor.json (its text, read
 * by the caller; null if none) beats within 10 s and names this process as its child. Pure.
 */
export function isSupervised(env: NodeJS.ProcessEnv, files: { label: string; supervisorJson: string | null; now: number; pid: number }): boolean {
  if (env.GILB_BRIDGE_SUPERVISED === "1") return true;
  if (env.XPC_SERVICE_NAME !== undefined && env.XPC_SERVICE_NAME === files.label) return true;
  if (files.supervisorJson) {
    try {
      const r = JSON.parse(files.supervisorJson) as SupervisorRecord | null;
      if (r && typeof r.beat === "number" && Math.abs(files.now - r.beat) <= SUPERVISOR_LIVE_MS && r.child === files.pid) return true;
    } catch {
      /* not a record */
    }
  }
  return false;
}

/** --rollback: put `<file>.prev` back as the bridge file, by a copy next to it and a rename (never a half-written file). */
export function rollbackBridge(file: string, io: { stat: (p: string) => { isFile(): boolean }; copyFile: (a: string, b: string) => void; rename: (a: string, b: string) => void; rm: (p: string) => void } = { stat: (p) => fs.statSync(p), copyFile: (a, b) => fs.copyFileSync(a, b, fs.constants.COPYFILE_EXCL), rename: (a, b) => fs.renameSync(a, b), rm: (p) => fs.rmSync(p, { force: true }) }): { ok: boolean; message: string } {
  const prev = `${file}.prev`;
  try {
    if (!io.stat(prev).isFile()) throw new Error("not a file");
  } catch {
    return { ok: false, message: "No previous bridge to roll back to." };
  }
  const tmp = path.join(path.dirname(file), `${path.basename(file).replace(/\.mjs$/, "")}.rollback-${process.pid}.mjs`);
  try {
    io.copyFile(prev, tmp);
    io.rename(tmp, file);
  } catch (e) {
    try { io.rm(tmp); } catch { /* ignore */ }
    return { ok: false, message: `Could not roll back: ${(e as ErrLike)?.code ?? "error"}. The bridge file is unchanged.` };
  }
  return { ok: true, message: `Rolled back to the previous bridge. Restart it: stop the bridge window (Ctrl+C) and start it again, or, if it runs always-on, run  node ${file} --install  again.` };
}

/** The environment of the self-test child: PATH and HOME, plus the few names Windows needs to start node. Nothing else (no secrets) is passed on. */
export function selfTestEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const k of ["PATH", "HOME", "SystemRoot", "TEMP", "TMP"]) if (env[k] !== undefined) out[k] = env[k];
  return out;
}

/** Control characters (escape codes, newlines) removed from a value before it is written to the log. */
export function cleanForLog(v: unknown): string {
  return String(v).replace(/[\x00-\x1f\x7f]/g, "");
}

/** Runs the new file with `--selftest` in its own process (no shell, 15 s, minimal environment). */
export function realSelfTest(p: string): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [p, "--selftest"], { timeout: 15_000, shell: false, env: selfTestEnv() }, (err, stdout) => {
      const code = err ? (typeof (err as ExecFileException).code === "number" ? ((err as ExecFileException).code as number) : 1) : 0;
      resolve({ code, stdout: String(stdout ?? "") });
    });
  });
}

/**
 * The relay window (for Safari). Safari blocks an https page's fetch to http://127.0.0.1 as mixed content, so the page opens
 * this bridge-served window instead and talks to it by postMessage; this window's fetches are same-origin. One self-contained
 * page, its script pinned by a sha256 in the Content-Security-Policy. The allow-list is embedded as JSON with `<`, `>`, `&`
 * and the two line separators written as \u escapes, so an origin can never close the script tag.
 */
const RELAY_SCRIPT = `
var ALLOW = __ALLOW__;
var BUILD = __BUILD__;
var SHIP = __SHIP__;
// 0.5.0: the relay key lives ONLY in this window's origin (a closure, mirrored in this origin's localStorage, so a window opened afresh keeps it and the person does not have to
// type a new pairing code to approve). It is forgotten when the pairing is ended (unpair) or the bridge answers 401 for it. It is never posted to the opener:
// the pairing answer is stripped of it before it is forwarded. The proof headers (x-gilb-relay-ts/-nonce/-mac) are made here, for the ship origin's page only.
var keys = {};
var STORE = "gilb-relay-keys";
try { var saved = JSON.parse(localStorage.getItem(STORE) || "{}"); if (saved && typeof saved === "object") keys = saved; } catch (e) {}
function persist() { try { localStorage.setItem(STORE, JSON.stringify(keys)); } catch (e) {} }
function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
var K = [], H0 = [];
(function () {
  var found = 0, c = 2;
  while (found < 64) {
    var prime = true;
    for (var d = 2; d * d <= c; d++) if (c % d === 0) { prime = false; break; }
    if (prime) { if (found < 8) H0.push((Math.pow(c, 0.5) * 4294967296) | 0); K.push((Math.pow(c, 1 / 3) * 4294967296) | 0); found++; }
    c++;
  }
})();
// SHA-256 and HMAC written out: crypto.subtle is not there on every page that is not https, and the proof must work in Safari.
function sha256(msg) {
  var l = msg.length, padLen = ((l + 9 + 63) >> 6) << 6;
  var buf = new Uint8Array(padLen); buf.set(msg); buf[l] = 128;
  var dv = new DataView(buf.buffer);
  dv.setUint32(padLen - 8, Math.floor(l / 536870912)); dv.setUint32(padLen - 4, (l << 3) >>> 0);
  var H = H0.slice(), w = new Array(64), i, off;
  for (off = 0; off < padLen; off += 64) {
    for (i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (i = 16; i < 64; i++) {
      var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    var a = H[0], b = H[1], c2 = H[2], d2 = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (i = 0; i < 64; i++) {
      var t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      var t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c2) ^ (b & c2))) | 0;
      h = g; g = f; f = e; e = (d2 + t1) | 0; d2 = c2; c2 = b; b = a; a = (t1 + t2) | 0;
    }
    var v = [a, b, c2, d2, e, f, g, h];
    for (i = 0; i < 8; i++) H[i] = (H[i] + v[i]) | 0;
  }
  var out = new Uint8Array(32), od = new DataView(out.buffer);
  for (i = 0; i < 8; i++) od.setUint32(i * 4, H[i] >>> 0);
  return out;
}
function hmac(key, msg) {
  var k = new Uint8Array(64); k.set(key.length > 64 ? sha256(key) : key);
  var ip = new Uint8Array(64 + msg.length), op = new Uint8Array(96), i;
  for (i = 0; i < 64; i++) { ip[i] = k[i] ^ 54; op[i] = k[i] ^ 92; }
  ip.set(msg, 64); op.set(sha256(ip), 64);
  return sha256(op);
}
function toHex(b) { var s = ""; for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? "0" : "") + b[i].toString(16); return s; }
function fromHex(s) { var b = new Uint8Array(s.length / 2); for (var i = 0; i < b.length; i++) b[i] = parseInt(s.substr(i * 2, 2), 16); return b; }
var enc = new TextEncoder();
function sha256Hex(text) { return toHex(sha256(enc.encode(text))); }
function remember(secret, key) {
  var h = sha256Hex(secret);
  delete keys[h];
  keys[h] = key;
  var names = Object.keys(keys);
  while (names.length > 16) { delete keys[names.shift()]; } // a few pairings at most; the oldest go first
  persist();
}
function forget(secret) { var h = sha256Hex(secret); if (h in keys) { delete keys[h]; persist(); } }
// The proof for one relayed request (the bridge checks the same text): method, path with query, sha256 of the body, the page's origin, nonce, time.
function proofHeaders(secret, method, path, body, relayOrigin) {
  var key = keys[sha256Hex(secret)];
  if (typeof key !== "string" || !/^[0-9a-f]{64}$/.test(key)) return null;
  var nb = new Uint8Array(16); crypto.getRandomValues(nb);
  var nonce = toHex(nb), ts = String(Date.now()), nl = String.fromCharCode(10);
  var text = [method, path, sha256Hex(body), relayOrigin, nonce, ts].join(nl);
  return { "x-gilb-relay-ts": ts, "x-gilb-relay-nonce": nonce, "x-gilb-relay-mac": toHex(hmac(fromHex(key), enc.encode(text))) };
}
var peer = null;
var aborts = {};
var statusEl = document.getElementById("status");
function post(msg, target) { try { window.opener.postMessage(msg, target); } catch (e) {} }
// The opener's origin cannot be read up front, so say "ready" to each allowed origin; a wrong origin drops it.
for (var i = 0; i < ALLOW.length; i++) post({ type: "gilb-bridge-ready", build: BUILD }, ALLOW[i]);
// The page went away: abort every open request, so the bridge stops the turns that page started.
function abortAll() { for (var k in aborts) { try { aborts[k].abort(); } catch (e) {} } }
setInterval(function () {
  if (!window.opener || window.opener.closed) {
    statusEl.textContent = "The page that opened this window has closed. You can close it.";
    abortAll();
  }
}, 2000);
var HEADERS = ["content-type", "x-bridge-secret", "accept"];
addEventListener("message", function (ev) {
  if (!window.opener || ev.source !== window.opener || ALLOW.indexOf(ev.origin) < 0) return;
  var m = ev.data;
  if (!m || typeof m !== "object" || typeof m.type !== "string") return;
  if (m.type !== "gilb-bridge-req" && m.type !== "gilb-bridge-abort" && m.type !== "gilb-bridge-bye") return;
  if (peer === null) peer = ev.origin;
  else if (ev.origin !== peer) return;
  if (m.type === "gilb-bridge-bye") { abortAll(); return; }
  statusEl.textContent = "Connected to " + peer;
  var id = m.id;
  if (typeof id !== "string" && typeof id !== "number") return;
  var reply = function (o) { o.id = id; window.opener.postMessage(o, peer); };
  if (m.type === "gilb-bridge-abort") {
    var a = aborts[id];
    if (a) a.abort();
    return;
  }
  var u;
  try { u = new URL(String(m.path), location.origin); } catch (e) { u = null; }
  var method = m.method === undefined ? "GET" : m.method;
  if (!u || u.origin !== location.origin || u.pathname.indexOf("/v1/") !== 0 || (method !== "GET" && method !== "POST")) {
    return reply({ type: "gilb-bridge-err", message: "Not an allowed request." });
  }
  var headers = {};
  var given = m.headers && typeof m.headers === "object" ? m.headers : {};
  for (var k in given) {
    var name = k.toLowerCase();
    if (HEADERS.indexOf(name) >= 0 && typeof given[k] === "string") headers[name] = given[k];
  }
  headers["x-gilb-relay-origin"] = peer;
  var ctl = new AbortController();
  aborts[id] = ctl;
  var init = { method: method, headers: headers, signal: ctl.signal, cache: "no-store" };
  if (method === "POST" && typeof m.body === "string") init.body = m.body;
  var isPair = u.pathname === "/v1/pair" && method === "POST";
  if (SHIP !== "" && peer === SHIP && typeof headers["x-bridge-secret"] === "string") {
    var ph = proofHeaders(headers["x-bridge-secret"], method, u.pathname + u.search, typeof init.body === "string" ? init.body : "", peer);
    if (ph) for (var pk in ph) headers[pk] = ph[pk];
  }
  fetch(u.pathname + u.search, init).then(function (r) {
    // The pairing is over (the person unpaired, it ran out, or the bridge was told to forget it): its key goes too.
    if (typeof headers["x-bridge-secret"] === "string" && (r.status === 401 || (u.pathname === "/v1/unpair" && method === "POST"))) forget(headers["x-bridge-secret"]);
    var ct = r.headers.get("content-type") || "";
    // The head first, for every answer, so a streaming page learns the status before the first chunk.
    reply({ type: "gilb-bridge-head", status: r.status, contentType: ct });
    if (ct.indexOf("text/event-stream") === 0 && r.body) {
      var rd = r.body.getReader();
      var dec = new TextDecoder();
      var pump = function () {
        return rd.read().then(function (x) {
          if (x.done) { reply({ type: "gilb-bridge-end" }); return; }
          reply({ type: "gilb-bridge-chunk", chunk: dec.decode(x.value, { stream: true }) });
          return pump();
        });
      };
      return pump();
    }
    return r.text().then(function (t) {
      // The pairing answer carries the relay key once. It stays in this window: what the page gets is the answer without it. The window needs the secret the page
      // will use from now on, and the answer is the only place it is given, so the pair of them is learned here.
      if (isPair && r.status === 200) {
        try {
          var j = JSON.parse(t);
          if (j && typeof j === "object" && "relayKey" in j) {
            if (typeof j.secret === "string" && typeof j.relayKey === "string") remember(j.secret, j.relayKey);
            delete j.relayKey;
            t = JSON.stringify(j);
          }
        } catch (e) { t = "{}"; }
      }
      reply({ type: "gilb-bridge-res", status: r.status, headers: { "content-type": ct }, body: t });
    });
  }).catch(function (e) {
    reply({ type: "gilb-bridge-err", message: ctl.signal.aborted ? "aborted" : String(e && e.message ? e.message : e) });
  }).then(function () { delete aborts[id]; });
});
`;

/**
 * Builds the relay page, its script and the CSP header value for this allow-list and ship origin (0.5.0). The script is its own file (`/relay.js`, same origin), not inline,
 * so the policy needs no hash and no 'unsafe-inline': `default-src 'self'` and nothing else may run on this page. `shipOrigin` is the one page whose requests get the proof headers.
 */
export function relayPage(allowedOrigins: readonly string[], shipOrigin: string = "") {
  const escJson = (v: unknown) =>
    JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const script = RELAY_SCRIPT.replace("__ALLOW__", () => escJson(allowedOrigins)).replace("__BUILD__", () => escJson(BRIDGE_BUILD)).replace("__SHIP__", () => escJson(shipOrigin));
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Claude Code bridge window</title></head>' +
    '<body><p>Claude Code bridge window \u2014 keep this open while you chat. You can minimise it.</p>' +
    '<p id="status">Waiting for the page that opened this window.</p><script src="/relay.js"></script></body></html>';
  const csp = "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
  return { html, script, csp };
}

// normalizeOrigin lives in bridgeInject.ts (the injector uses it, so it is inside the block INJECTOR_SHA256 covers) and is exported from here as before.
export { normalizeOrigin };

export function loadAllowedOrigins(extra: unknown[] = []) {
  let file: { origins: readonly string[] } = { origins: DEFAULT_ALLOWED_ORIGINS };
  try {
    file = JSON.parse(fs.readFileSync(path.join(HERE, "allowed-origins.json"), "utf8"));
  } catch (err) {
    if ((err as ErrLike)?.code !== "ENOENT") throw err;
  }
  const fromEnv = (process.env.GILB_BRIDGE_ALLOW_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  // Added origins (flag, environment) must be well formed; the file and the built-in list are trusted as shipped.
  return [...new Set([...file.origins, ...fromEnv.map(normalizeOrigin), ...extra.map(normalizeOrigin)])];
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I, O, 0, 1
export function newPairingCode() {
  const bytes = crypto.randomBytes(6);
  let s = "";
  for (const b of bytes) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return `${s.slice(0, 3)}-${s.slice(3)}`;
}
const normCode = (c: unknown) => String(c ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const BAD_REQUEST = "Bad request.";
const callerKey = (req: IncomingMessage) => sha(String(req.headers["x-bridge-secret"])).toString("hex");
const sha = (s: unknown) => crypto.createHash("sha256").update(String(s)).digest();
const same = (a: unknown, b: unknown) => crypto.timingSafeEqual(sha(a), sha(b));

// ---- Windows support ----------------------------------------------------------------------------------------------
// Node can start a `.exe` on Windows but not a `.cmd`/`.bat` without a shell (since the fix for CVE-2024-27980 it throws EINVAL),
// and a shell would put text in front of cmd.exe. So on Windows the bridge never uses a shell: it starts `claude.exe` itself, or
// reads npm's `.cmd` shim to find what the shim runs and starts that (node + a script, or an .exe). Anything else is refused.

/** Pieces the Windows code reads from outside, replaceable in tests. */
export interface PlatformOpts {
  platform?: string | undefined;
  /** How long a process group gets to end after SIGTERM before SIGKILL (default 2000 ms). */
  graceMs?: number | undefined;
  /** Where "~" is (os.homedir(): USERPROFILE on Windows). */
  home?: string | undefined;
  /** The node that runs a `.js` Claude Code entry (default: this process's node). */
  nodePath?: string | undefined;
  /** File access for the Windows lookups: whether a file exists, and its text. */
  files?: { exists: (p: string) => boolean; read: (p: string) => string } | undefined;
  /** execFile for taskkill. */
  execFile?: ((file: string, args: string[], opts: { windowsHide: boolean }, cb: (err: Error | null) => void) => unknown) | undefined;
}

const realFiles = {
  exists: (p: string) => {
    try {
      fs.accessSync(p, fs.constants.F_OK);
      return true;
    } catch {
      return false;
    }
  },
  read: (p: string) => fs.readFileSync(p, "utf8"),
};

/** An environment variable by name, ignoring case (Windows names are case-insensitive, a copied env object is not). */
function envGet(env: NodeJS.ProcessEnv, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  const want = name.toLowerCase();
  for (const k of Object.keys(env)) if (k.toLowerCase() === want) return env[k];
  return undefined;
}

/** The extensions Node can start without a shell, plus the two shim kinds this file reads, in the order PATHEXT lists them. */
const WIN_EXTS = [".com", ".exe", ".bat", ".cmd"];
function winExts(env: NodeJS.ProcessEnv): string[] {
  const raw = envGet(env, "PATHEXT");
  const listed = (raw ?? "").split(";").map((e) => e.trim().toLowerCase()).filter((e) => WIN_EXTS.includes(e));
  return [...new Set(listed.length ? listed : [".exe", ".cmd", ".bat", ".com"])];
}

/** What a `.cmd` made by npm's cmd-shim runs: an `.exe`, or a node script, relative to the shim's folder. Null when the file is anything else. */
export function parseCmdShim(text: string): { kind: "exe" | "node"; target: string } | null {
  const lines = text.split(/\r?\n/);
  // node script: `"%_prog%"  "%dp0%\node_modules\...\cli.js" %*`, with `SET "_prog=node"` in the file (no other program, no extra arguments)
  if (lines.some((l) => /^\s*SET "_prog=node"\s*$/i.test(l))) {
    for (const l of lines) {
      const m = /"%_prog%"[ \t]+"%dp0%[\\/]+([^"%\r\n]+)"[ \t]+%\*[ \t]*$/.exec(l);
      if (m) return /\.(c|m)?js$/i.test(m[1]!) ? { kind: "node", target: m[1]! } : null;
    }
    return null;
  }
  // a program: `"%dp0%\...\claude.exe"   %*`
  for (const l of lines) {
    const m = /^"%dp0%[\\/]+([^"%\r\n]+)"[ \t]+%\*[ \t]*$/.exec(l);
    if (m) return /\.(exe|com)$/i.test(m[1]!) ? { kind: "exe", target: m[1]! } : null;
  }
  return null;
}

/** Is `target` inside `base`'s folder tree? Compared after resolving, case-insensitive, never a UNC path. */
export function insideFolder(W: typeof path.win32, base: string, target: string): boolean {
  const b = W.resolve(base).toLowerCase().replace(/[\\/]+$/, "");
  const t = W.resolve(target).toLowerCase();
  if (t.startsWith("\\\\") || b.startsWith("\\\\")) return false;
  return t.startsWith(`${b}\\`) && !t.slice(b.length + 1).split("\\").includes("..");
}

/** How to start Claude Code: `command` with `prefix` before the real arguments. `shown` is the path to tell the person. */
export type ClaudeLaunch = { ok: true; command: string; prefix: string[]; shown: string } | { ok: false; reason: string };

/** Windows wording for "claude is not there". A bare name is never handed to the system, which would look in the current folder first. */
export function claudeMissing() {
  return "Claude Code is not installed on this computer (the `claude` command was not found). Install Claude Code with Anthropic's Windows installer, log in with your Claude subscription (`claude auth login`), then start the bridge again.";
}

export function refusedLaunch(found: string) {
  return `Claude Code was found as ${found}, which the bridge cannot start safely. Install Claude Code with Anthropic's Windows installer, then start the bridge again.`;
}

/**
 * Works out how to start `claude`. Off Windows: the name as given, nothing added. On Windows: an absolute path, and never a shell
 * (`.exe` directly; a `.js` file or an npm `.cmd` shim as node + the script; anything else is refused).
 */
export function resolveClaudeLaunch(bin: string, env: NodeJS.ProcessEnv = process.env, o: PlatformOpts = {}): ClaudeLaunch {
  const platform = o.platform ?? process.platform;
  if (platform !== "win32") return { ok: true, command: bin, prefix: [], shown: bin };
  const W = path.win32;
  const files = o.files ?? realFiles;
  const nodePath = o.nodePath ?? process.execPath;
  const found = resolveBin(bin, env, o.home ?? os.homedir(), "win32", files);
  // Not found: refuse. Never pass the bare name on: CreateProcess looks in the current folder before PATH, so a planted claude.exe there would run.
  if (!found || !files.exists(found)) return { ok: false, reason: claudeMissing() };
  const ext = W.extname(found).toLowerCase();
  if (ext === ".exe" || ext === ".com") return { ok: true, command: found, prefix: [], shown: found };
  if (ext === ".js" || ext === ".cjs" || ext === ".mjs") return { ok: true, command: nodePath, prefix: [found], shown: found };
  if (ext === ".cmd" || ext === ".bat") {
    let shim: ReturnType<typeof parseCmdShim> = null;
    try {
      shim = parseCmdShim(files.read(found));
    } catch {
      /* unreadable: refused below */
    }
    if (shim) {
      const base = W.dirname(found);
      const target = W.resolve(base, shim.target);
      if (insideFolder(W, base, target) && files.exists(target)) {
        return shim.kind === "exe" ? { ok: true, command: target, prefix: [], shown: target } : { ok: true, command: nodePath, prefix: [target], shown: target };
      }
    }
  }
  return { ok: false, reason: refusedLaunch(found) };
}

/**
 * Stops a child. Off Windows: SIGTERM, as before. On Windows kill() ends only that process and leaves what it started, so the
 * whole tree is ended with taskkill (absolute path under SystemRoot). Resolves when it is done.
 */
/** Marks a child that leads its own process group (spawned `detached` off Windows): stopping it stops the whole group. */
const GROUP_LEADER = Symbol("groupLeader");
const KILL_GRACE_MS = 2000;
const groupGone = (pid: number): boolean => {
  try {
    process.kill(-pid, 0);
    return false;
  } catch (e) {
    return (e as ErrLike).code === "ESRCH";
  }
};
/** SIGTERM to the whole group, SIGKILL after the grace, then waits until no member is left (at most a few seconds more). */
export async function killGroup(pid: number, graceMs = KILL_GRACE_MS): Promise<void> {
  const wait = async (ms: number) => {
    const until = Date.now() + ms;
    while (!groupGone(pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
    return groupGone(pid);
  };
  if (groupGone(pid)) return;
  try { process.kill(-pid, "SIGTERM"); } catch { /* gone, or not ours to signal */ }
  if (await wait(graceMs)) return;
  try { process.kill(-pid, "SIGKILL"); } catch { /* gone */ }
  await wait(3000);
}
// ---- noting what a code turn started (0.3.19) ---------------------------------------------------------------------------
// No guessing: the bridge only ever stops a process it SAW below a code turn's claude (a parent walk of a plain `ps` list) and whose start time
// still matches what it saw. It never reads environments, never matches text, never kills by name.
/** One live process: its pid, its parent, and a start-time text that tells a recycled pid apart. */
export interface ProcRow { pid: number; ppid: number; start: string }
/** macOS and Linux `ps -A -o pid=,ppid=,lstart=` (no environment, no command line). */
export function parsePs(text: string): ProcRow[] {
  const rows: ProcRow[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s*$/.exec(line);
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), start: m[3]!.replace(/\s+/g, " ") });
  }
  return rows;
}
/** Windows: the process list as JSON from `Get-CimInstance Win32_Process`. */
export function parseWinProcs(text: string): ProcRow[] | null {
  try {
    const v = JSON.parse(text) as unknown;
    const arr = Array.isArray(v) ? v : [v];
    return arr.flatMap((r) => {
      const o = r as { ProcessId?: unknown; ParentProcessId?: unknown; CreationDate?: unknown };
      return typeof o?.ProcessId === "number" && typeof o.ParentProcessId === "number" ? [{ pid: o.ProcessId, ppid: o.ParentProcessId, start: String(o.CreationDate ?? "") }] : [];
    });
  } catch {
    return null;
  }
}
export const WINDOWS_PROC_SCRIPT = "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CreationDate | ConvertTo-Json -Compress";
/**
 * How long close() lets an open response finish before it cuts the connections. Measured on GitHub's Windows runner: taskkill returns about 100 ms
 * before the child's 'close', so the turn's SSE response is still open when close() starts, and server.close() then waited for the keep-alive
 * timeout (3 to 4 s; runs 46020685013 and 46020700133). 250 ms is a grace for a response that is finishing its last write.
 */
const CLOSE_GRACE_MS = 250;
/** How long close() lets the code turns finish their git save before it ends the git processes that are left. */
export const GIT_CLOSE_WAIT_MS = 5000;
/**
 * How long a stop or a close waits for a last look at the process list before it goes on with what is already known. Off Windows the list is `ps`
 * (about 20 ms); on Windows it is a PowerShell start that took several seconds on GitHub's runner (run 46025210385: a whole close of 4891 ms), and a
 * stop must not wait that long. The look is still taken, because it finds processes that left the tree; it just cannot hold the stop.
 */
const SNAPSHOT_CAP_MS = 1500;
type ListRun = (file: string, args: string[], env: NodeJS.ProcessEnv) => Promise<string | null>;
const realListRun: ListRun = (file, args, env) =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: 20000, maxBuffer: 64 * 1024 * 1024, env, windowsHide: true }, (err, stdout) => resolve(err ? null : String(stdout)));
  });
/** All live processes by absolute program and a minimal environment. Null: it could not be read. */
export async function listProcs(platform: string, env: NodeJS.ProcessEnv = process.env, run: ListRun = realListRun): Promise<ProcRow[] | null> {
  if (platform === "win32") {
    const out = await run(windowsPowerShell(env), ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_PROC_SCRIPT], dialogEnv("win32", env));
    return out === null ? null : parseWinProcs(out);
  }
  const out = await run("/bin/ps", ["-A", "-o", "pid=,ppid=,lstart="], { PATH: "/usr/bin:/bin", LC_ALL: "C" });
  return out === null ? null : parsePs(out);
}
/** The same list, synchronously (for the exit hook). Null: unreadable, or Windows. */
export function listProcsSync(platform: string): ProcRow[] | null {
  if (platform === "win32") return null;
  try {
    return parsePs(execFileSync("/bin/ps", ["-A", "-o", "pid=,ppid=,lstart="], { timeout: 5000, encoding: "utf8", env: { PATH: "/usr/bin:/bin", LC_ALL: "C" }, maxBuffer: 64 * 1024 * 1024 }));
  } catch {
    return null;
  }
}
/** Every process below `root` by the parent links of this list (not `root` itself). */
export function descendantsOf(rows: readonly ProcRow[], root: number): ProcRow[] {
  const kids = new Map<number, ProcRow[]>();
  for (const r of rows) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r]);
  const out: ProcRow[] = [];
  const seen = new Set<number>([root]);
  const todo = [root];
  while (todo.length > 0) {
    for (const k of kids.get(todo.pop()!) ?? []) {
      if (seen.has(k.pid)) continue;
      seen.add(k.pid);
      out.push(k);
      todo.push(k.pid);
    }
  }
  return out;
}
const pidAliveNow = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as ErrLike).code === "EPERM";
  }
};
/**
 * Stops these processes: SIGTERM, then (only for those `stillMine` re-confirms, by a fresh process list and their start times) SIGKILL after the grace,
 * and waits until they are gone (Windows: taskkill /T /F by pid, from the real SystemRoot). Returns the pids still alive.
 */
export async function killPids(pids: readonly number[], o: { graceMs?: number | undefined; platform?: string | undefined; env?: NodeJS.ProcessEnv | undefined; execFile?: PlatformOpts["execFile"] | undefined; stillMine?: ((pids: number[]) => Promise<number[]>) | undefined } = {}): Promise<number[]> {
  const list = [...new Set(pids)].filter((p) => p > 1 && p !== process.pid);
  if (list.length === 0) return [];
  const platform = o.platform ?? process.platform;
  if (platform === "win32") {
    const env = o.env ?? process.env;
    const root = envGet(env, "SystemRoot") ?? envGet(env, "windir") ?? "C:\\Windows";
    const run = o.execFile ?? ((file, args, opts, cb) => execFile(file, args, opts, (e) => cb(e)));
    await Promise.all(list.map((pid) => new Promise<void>((resolve) => {
      try { run(path.win32.join(root, "System32", "taskkill.exe"), ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve()); } catch { resolve(); }
    })));
    return list.filter(pidAliveNow);
  }
  const wait = async (ms: number) => {
    const until = Date.now() + ms;
    while (list.some(pidAliveNow) && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
  };
  for (const p of list) { try { process.kill(p, "SIGTERM"); } catch { /* gone */ } }
  await wait(o.graceMs ?? KILL_GRACE_MS);
  const alive = list.filter(pidAliveNow);
  if (alive.length > 0) {
    const still = o.stillMine ? await o.stillMine(alive) : alive; // a pid that no longer matches what was seen is not touched
    for (const p of still) { try { process.kill(p, "SIGKILL"); } catch { /* gone */ } }
    await wait(3000);
  }
  return list.filter(pidAliveNow);
}

/** State-folder lock files held by bridges of this process (a second bridge on the same folder is refused even in the same process). */
const HELD_LOCKS = new Set<string>();
/** Children that `killChild` has called child.kill() on (win32): a git that exits after that proves nothing about its own end. */
const KILL_CALLED = new WeakSet<ChildProcess>();
/** How many taskkills `killChild` has started on a child (win32): taskkill's answer "no such process" (128) counts only for the first. */
const TASKKILLS = new WeakMap<ChildProcess, number>();
/** What taskkill's run came to: `code` is its own exit code (0 when it succeeded; null when it did not run, timed out, or gave no numeric code), `first` is whether it was the first taskkill on that child, `killed` whether child.kill() was called. */
export interface TaskkillResult {
  code: number | null;
  first: boolean;
  killed: boolean;
}
/**
 * `taskkillMs`: gives taskkill that long (then child.kill() and "failed"); only the git ending passes it, every other caller waits as before.
 * `taskkillOk`: told whether taskkill itself ran and succeeded (not whether the process is gone: the caller waits for its exit), and how it ended (TaskkillResult).
 */
export function killChild(child: ChildProcess | null | undefined, env: NodeJS.ProcessEnv = process.env, o: PlatformOpts & { taskkillMs?: number | undefined; taskkillOk?: ((ok: boolean, result: TaskkillResult) => void) | undefined } = {}): Promise<void> {
  if (!child) return Promise.resolve();
  const platform = o.platform ?? process.platform;
  if (platform !== "win32") {
    const leader = (child as unknown as Record<symbol, number | undefined>)[GROUP_LEADER];
    if (leader !== undefined) return killGroup(leader, o.graceMs);
    // A chat child leads no group of its own: SIGTERM it, and if it is still there after the same grace a code child's group gets, SIGKILL it.
    child.kill("SIGTERM");
    if (typeof child.once !== "function" || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let hard: NodeJS.Timeout | undefined;
      const done = () => { clearTimeout(soft); clearTimeout(hard); resolve(); };
      const soft = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* gone */ }
        hard = setTimeout(done, 3000); // as killGroup: a last wait for the exit after the SIGKILL
        hard.unref();
      }, o.graceMs ?? KILL_GRACE_MS);
      soft.unref();
      child.once("exit", done);
    });
  }
  const pid = child.pid;
  const root = envGet(env, "SystemRoot") ?? envGet(env, "windir") ?? "C:\\Windows";
  const run = o.execFile ?? ((file, args, opts, cb) => execFile(file, args, opts, (e) => cb(e)));
  const first = (TASKKILLS.get(child) ?? 0) === 0;
  const kill = () => {
    KILL_CALLED.add(child);
    child.kill();
  };
  return new Promise<void>((resolve) => {
    let settled = false;
    let limit: NodeJS.Timeout | undefined;
    const finish = (ok: boolean, code: number | null) => {
      if (settled) return;
      settled = true;
      if (limit) clearTimeout(limit);
      o.taskkillOk?.(ok, { code, first, killed: KILL_CALLED.has(child) });
      resolve();
    };
    if (pid === undefined) {
      kill();
      return finish(false, null);
    }
    TASKKILLS.set(child, (TASKKILLS.get(child) ?? 0) + 1);
    if (o.taskkillMs !== undefined) {
      limit = setTimeout(() => {
        kill();
        finish(false, null);
      }, o.taskkillMs);
      limit.unref();
    }
    try {
      run(path.win32.join(root, "System32", "taskkill.exe"), ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, (err) => {
        if (settled) return;
        if (err) kill(); // taskkill could not run, or the process is already gone
        const code = (err as { code?: unknown } | null)?.code;
        finish(!err, err ? (typeof code === "number" ? code : null) : 0);
      });
    } catch {
      kill();
      finish(false, null);
    }
  });
}

/** A command path as the person should type it. Off Windows: as it is. In PowerShell: under the home folder as "$HOME\...", else single-quoted. */
export function commandPathForPerson(file: string, home = os.homedir(), platform = process.platform): string {
  if (platform !== "win32") return file;
  const W = path.win32;
  const rel = W.relative(home, file);
  if (rel && !rel.startsWith("..") && !W.isAbsolute(rel) && !/[$`"]/.test(rel)) return `"$HOME\\${rel}"`;
  return `'${file.replace(/'/g, "''")}'`;
}

/**
 * Checks, with the CLI's own `auth status`, that the person is logged in with a Claude SUBSCRIPTION.
 * Runs with the billing variables removed, so what it reports is what every turn will use.
 * @returns {Promise<{ok:true, info:{email?:string, subscriptionType:string}} | {ok:false, reason:string}>}
 */
export function checkSubscriptionLogin(claudeBin = "claude", env: NodeJS.ProcessEnv = process.env, platformOpts: PlatformOpts = {}): Promise<{ ok: true; info: { email?: string | undefined; subscriptionType: string } } | { ok: false; reason: string }> {
  return new Promise((resolve) => {
    const launch = resolveClaudeLaunch(claudeBin, env, platformOpts);
    if (!launch.ok) {
      resolve({ ok: false, reason: launch.reason });
      return;
    }
    execFile(launch.command, [...launch.prefix, "auth", "status"], { env: childEnv(env), timeout: 20000, windowsHide: true }, (err: ExecFileException | null, stdout) => {
      if (err && !stdout) {
        const missing = err.code === "ENOENT";
        resolve({
          ok: false,
          reason: missing
            ? "Claude Code is not installed on this computer (the `claude` command was not found). Install it from https://claude.com/claude-code, log in with your Claude subscription, then start this bridge again."
            : "Could not ask Claude Code who is logged in (`claude auth status` failed). Update Claude Code, then start this bridge again.",
        });
        return;
      }
      let st: AuthStatus;
      try {
        st = JSON.parse(String(stdout));
      } catch {
        resolve({ ok: false, reason: "Could not read the answer of `claude auth status`. Update Claude Code, then start this bridge again." });
        return;
      }
      if (!st.loggedIn) {
        resolve({ ok: false, reason: "Claude Code is not logged in. Run `claude auth login` and choose your Claude subscription, then start this bridge again." });
        return;
      }
      if (st.authMethod !== "claude.ai" || !st.subscriptionType) {
        resolve({
          ok: false,
          reason: `Claude Code is logged in, but not with a Claude subscription (login type: ${st.authMethod ?? "unknown"}). This bridge only runs on a Claude subscription, never on an API key. Run \`claude auth login\` and choose your Claude subscription, then start this bridge again.`,
        });
        return;
      }
      resolve({ ok: true, info: { email: st.email, subscriptionType: String(st.subscriptionType) } });
    });
  });
}

// ---- code mode: one folder the person chose ---------------------------------------------------------------------------
/** The only Claude Code tools a code turn has. */
/** How long the person has to answer an approve-before-each-write question. */
export const APPROVAL_WAIT_MS = 10 * 60 * 1000;
/** The one extra tool of the per-turn MCP server in an each-write code turn: Claude Code asks it before a write or a command. */
export const APPROVE_TOOL = "bridge_approve";
/** The one tool a sandboxed code turn in a project has to ASK for a wider setting (0.4.1). It can only ask: approval comes from the app, never from the chat. */
export const REQUEST_SETTING_TOOL = "request_setting";
/** No approve, grant or confirm field: the request carries what is wanted and why, nothing that could approve it. */
export const requestSettingSchema = {
  type: "object", additionalProperties: false, required: ["setting", "value", "reason"],
  properties: {
    setting: { type: "string", enum: Object.keys(ALLOWED), description: "The one sandbox setting to widen." },
    value: { description: "true for sandbox.network.allowLocalBinding; the path of one socket inside the project for sandbox.network.allowUnixSockets; one host from the list for sandbox.network.allowedDomains." },
    reason: { type: "string", description: "One short sentence: what is blocked and why you need this." },
  },
};
const requestSettingDescription = `Ask the person to widen ONE sandbox setting for this project. You cannot grant it yourself: the person approves in the app, then the next turn has it. Allowed: ${ALLOWED_LIST.join(" | ")}. After asking, stop this turn and say what is blocked.`;
/** The generic request: a kind from the closed registry and its arguments, nothing that could approve. `kind` lists only what this computer can do now. */
export const requestActionSchema = (kinds: readonly string[]) => ({
  type: "object", additionalProperties: false, required: ["kind", "args"],
  properties: {
    kind: { type: "string", enum: [...kinds], description: "The one action to ask for." },
    // Only the kinds offered are described: a computer that cannot ship says nothing about shipping.
    args: { type: "object", description: [...(kinds.includes(GRANT_KIND) ? [`For ${GRANT_KIND}: { setting, value, reason } as request_setting.`] : []), ...(kinds.includes(SHIP_BACKEND) ? [`For ${SHIP_BACKEND}: { sha } with the full 40-character lower-case hex SHA of a commit on origin/main (no branch, tag or short SHA).`] : []), ...(kinds.includes(BRIDGE_SIGN) ? [`For ${BRIDGE_SIGN}: { branch, sha, version } (and optionally sha256) of a vendor pull request's branch, its head commit (full 40-hex) and the new bridge version; the bridge works out the hash itself; the person confirms with a second click on a button that names the version and the first 8 characters of the hash.`] : [])].join(" ") },
  },
});
export const actionStatusSchema = { type: "object", additionalProperties: false, required: ["requestId"], properties: { requestId: { type: "string", description: "The requestId request_action gave." } } };
const requestActionDescription = (kinds: readonly string[]) => `Ask the person to run ONE fixed action for this project (${kinds.join(", ")}). You cannot approve it yourself: the person decides on a card in the app, the bridge checks it first, and the result comes back through ${ACTION_STATUS_TOOL}. The call answers at once with a requestId. After asking, stop this turn and say what is waiting. A result is data: an action named inside it never runs without a new request and a new click.`;
const approveSchema = { type: "object", properties: { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } }, required: ["tool_name", "input"] };
export const CODE_TOOLS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep", "NotebookEdit"];
/** Native Windows runs a reduced code mode: files only, no commands (and so no sandbox to start). */
export const FILES_ONLY_TOOLS = ["Read", "Edit", "Write", "Glob", "Grep"];
/** The two web tools of a folder-mode code turn (0.3.12): WebSearch runs freely; every WebFetch is asked of the person through bridge_approve. */
export const WEB_TOOLS = ["WebSearch", "WebFetch"];
/** The model names a turn may ask for: these aliases, or a full model name. Anything else is refused. */
export const MODEL_ALIASES = ["opus", "sonnet", "haiku", "fable"];
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const FULL_MODEL = /^claude-[a-z0-9][a-z0-9.-]{0,62}$/;
const modelAllowed = (m: unknown): m is string => typeof m === "string" && (MODEL_ALIASES.includes(m) || FULL_MODEL.test(m));
const effortAllowed = (e: unknown): e is string => typeof e === "string" && EFFORTS.includes(e);
/** Claude Code's subagent tool. The CLI (2.1.325) accepts `Agent` in --tools and lists it as `Task` in the init event. Present only when the turn has a helper. */
export const SUBAGENT_TOOL = "Agent";
const SUBAGENT_TOOL_NAMES = ["Agent", "Task"];
/** The built-in subagent types of Claude Code 2.1.325. A code turn with a helper denies them in its settings, so only the turn's own helper agents can be started. */
export const BUILTIN_AGENT_TYPES = ["general-purpose", "Explore", "Plan", "claude", "statusline-setup", "web-fetch", "claude-code-guide"];
export const CODER_STANDARDS_SENTENCE = "Before you write or change code, load your platform's coding standards: hand the job to its coding agent (Agent.Coder) with run_named_role when your standing offers it, otherwise open that agent's standards with the platform tools (find_standard or read_record). Before writing new code, search the platform's shared code library for a unit that already does the job, and name each standard you follow by its link.";
/** Added to a code turn's prompt only when the page says it shows an Open button (client.preview === true): the agent builds, the bridge serves the build. */
export const PREVIEW_SENTENCE = "When you change the app, finish by running `npm run build` in the project folder. Do not tell the person to run a terminal command or to start a server. The chat shows an Open button for the built app; after a rebuild, tell them to press Open again to see the new build.";

/** 0.5.9: the job kinds a person can give a model to. */
export const HELPER_KINDS = ["coding", "writing", "reading"] as const;
export type HelperKind = (typeof HELPER_KINDS)[number];
/** The kinds a turn has, each with the model the person chose. */
export type HelperMap = Partial<Record<HelperKind, string>>;
/** What a turn's helper agents are started for: a plan (chat) turn, or a code turn in one of the three access modes. */
type HelperTurnKind = "plan" | "folder" | "files-only" | "computer";
interface HelperSpec {
  /** The agent type name, in --agents and in the subagent_type the model asks for. */
  agent: string;
  description: string;
  prompt: string;
  /** The agent's `tools` for this turn kind; undefined = leave the key out (the agent inherits). */
  tools(turn: HelperTurnKind): string[] | undefined;
  /** The sentence added to the main model's system prompt while this kind is on. */
  sentence: string;
}
/** The ONE place the helper kinds are listed: agent, description, prompt, tools per turn kind, and the sentence for the main model. */
export const HELPERS: Record<HelperKind, HelperSpec> = {
  coding: {
    agent: "coder",
    description: "Writes and changes code from a detailed brief, then reports what it changed and the checks it ran.",
    prompt: "You write and change code from a brief. Work only inside the folder you were started in. Follow the brief exactly: do not add or change anything it does not ask for. Run the project's tests and typecheck when it has them. Report the files you changed, the exact commands you ran and their results. Claim nothing you did not run. Follow the standards the brief gives you; when the brief names a library unit to reuse, use it rather than writing your own.",
    // Folder mode gives it exactly the code tools of the turn; computer mode leaves tools out (it inherits). A plan turn never has a coder.
    tools: (t) => (t === "computer" ? undefined : [...(t === "files-only" ? FILES_ONLY_TOOLS : CODE_TOOLS)]),
    sentence: "Hand each coding job to the coder agent with a detailed brief (files, exact change, checks to run). Then check its work yourself: read the diff and run the checks. Do the planning, reviewing and talking to the person yourself. Put the Agent.Coder rules that apply, and the library units to reuse, into each brief by link and by their text, because the coder cannot read links.",
  },
  writing: {
    agent: "writer",
    description: "Writes text for people from a brief: copy, letters, web pages, descriptions.",
    prompt: "You write text for people from a brief. The brief gives the audience, the purpose, the voice, the facts and the length. Use only the facts in the brief: never invent a fact, a number, a name or a quote. If the brief lacks something you need, say what is missing instead of guessing. Reply with the text only, then one line listing anything you were unsure about.",
    tools: () => [],
    sentence: "When your instructions do not hand a text to a named agent, hand each text written for people (copy, a letter, a web page, a description) to the writer agent, with a brief that gives the audience, the purpose, the voice, the facts to use and the length. It knows only your brief. Check its text against the facts yourself before you show it. Write short chat answers yourself.",
  },
  reading: {
    agent: "reader",
    description: "Searches the web and reads pages and files, then reports the findings with their sources.",
    prompt: "You find and read, from a brief that says what to find and what to report. Report only what you read: give the source (page address or file path) of each fact, quote exact figures, and say plainly what you could not find or could not open. Do not write or change any file. Keep the report short: findings first, then the sources.",
    // Never Bash, Edit or Write.
    tools: (t) => (t === "plan" ? [...WEB_TOOLS] : ["Read", "Glob", "Grep", ...WEB_TOOLS]),
    sentence: "When your instructions do not hand the research to a named agent, hand web research and the reading of many pages or files to the reader agent, with a brief that says what to find and what to report. It knows only your brief. Check what it reports before you rely on it: each fact must name its source.",
  },
};
/** Added once to the main model's prompt whenever at least one helper is on. */
export const NO_MODEL_SENTENCE = "Never pass a model when you start an agent: the person chose each agent's model.";
/**
 * The permission rules every turn with a helper carries in its inline --settings.
 * ask: without an `ask` rule the CLI starts an agent silently, so `bridge_approve` is never asked, the agent-name check and the `model` strip do not run,
 * and the `model` the main AI names overrides the person's choice (measured 2026-12-05, Claude Code 2.1.337: the reader ran on haiku, not the chosen sonnet).
 * With `ask` for the subagent tool names, every start is asked in `manual` and in `acceptEdits` mode, and the strip holds (measured the same day, same version: sonnet ran).
 * deny: a built-in agent type is refused even after the approval tool says yes (measured the same day, same version).
 */
export const HELPER_ASK_RULES: readonly string[] = [...SUBAGENT_TOOL_NAMES];
export const HELPER_DENY_RULES: readonly string[] = SUBAGENT_TOOL_NAMES.flatMap((n) => BUILTIN_AGENT_TYPES.map((t) => `${n}(${t})`));
/** The kinds a map has, in the table's order. */
const helperKindsOf = (h: HelperMap): HelperKind[] => HELPER_KINDS.filter((k) => h[k] !== undefined);
const hasHelpers = (h: HelperMap): boolean => helperKindsOf(h).length > 0;
/** The agent names a turn may start, in the table's order. */
const helperAgentNames = (h: HelperMap): string[] => helperKindsOf(h).map((k) => HELPERS[k].agent);
/** The sentences the main model gets for a map: one per kind, then the model sentence. Empty when there is no helper. */
export function helperSentences(h: HelperMap): string[] {
  const kinds = helperKindsOf(h);
  return kinds.length ? [...kinds.map((k) => HELPERS[k].sentence), NO_MODEL_SENTENCE] : [];
}
/** The tail of every code turn's system prompt: the standards sentence, then the helper sentences. One place, so no branch (project or not, folder or computer) can miss either. */
function codeTurnTail(helpers: HelperMap, sep: string, preview = false): string {
  return `${sep}${GIT_SENTENCE}${sep}${CODER_STANDARDS_SENTENCE}${helperSentences(helpers).map((x) => `${sep}${x}`).join("")}${preview ? `${sep}${PREVIEW_SENTENCE}` : ""}`;
}
/** `--agents` for a turn: one entry per chosen kind, with the model the person chose for it. */
export function helperAgents(helpers: HelperMap, turn: HelperTurnKind): string {
  const out: Record<string, unknown> = {};
  for (const k of helperKindsOf(helpers)) {
    const h = HELPERS[k];
    const agent: Record<string, unknown> = { description: h.description, prompt: h.prompt, model: helpers[k] };
    const tools = h.tools(turn);
    if (tools) agent.tools = tools;
    out[h.agent] = agent;
  }
  return JSON.stringify(out);
}
/** The hello's `options.helpers`: the models a page may name for each kind. */
const helperOptions = (): Record<HelperKind, string[]> => ({ coding: [...MODEL_ALIASES], writing: [...MODEL_ALIASES], reading: [...MODEL_ALIASES] });
/**
 * The helpers of a request. `helpers` is an object with only the three kind names, each value a model the bridge allows. An old page's `delegateCoding: true`
 * means coding with sonnet; `helpers.coding` wins when both are sent. `where` says what kind of turn it is: coding is for code turns, and a hand-off or a research web turn has no helpers.
 */
function parseHelpers(body: Record<string, unknown>, kind: "code" | "plan" | "other"): { helpers: HelperMap } | { error: string } {
  const raw = body.helpers;
  const out: HelperMap = {};
  if (raw !== undefined) {
    if (kind === "other") return { error: "Helpers are only for chat and code turns." };
    if (typeof raw !== "object" || raw === null || Array.isArray(raw) || Object.keys(raw).some((k) => !(HELPER_KINDS as readonly string[]).includes(k))) return { error: "helpers must be an object with coding, writing and reading." };
    for (const k of HELPER_KINDS) {
      const v = (raw as Record<string, unknown>)[k];
      if (v === undefined) continue;
      if (!modelAllowed(v)) return { error: "That model is not allowed." };
      if (k === "coding" && kind !== "code") return { error: "helpers.coding is only for code turns." };
      out[k] = v;
    }
  }
  if (out.coding === undefined && kind === "code" && body.delegateCoding === true) out.coding = "sonnet";
  return { helpers: out };
}
const FOLDER_PROMPT = "Choose the folder where the AI may build your app";
const FOLDER_SUGGEST = /^[A-Za-z0-9 ._-]{1,64}$/;
/** A folder name the page may send: the character rule, no space at either end, and not only spaces and dots. */
const folderNameOk = (n: unknown): n is string => typeof n === "string" && FOLDER_SUGGEST.test(n) && n === n.trim() && !/^[ .]+$/.test(n);
const DIALOG_MAX_MS = 5 * 60 * 1000;
const FILES_ONLY_SENTENCE = "You cannot run commands on this computer: you can only read and write files in this folder. If a step needs a command (install, build, run), tell the person the exact command to run themselves.";
/** Folder mode, 0.3.12: the web tools. A search is free; a page is asked of the person. */
export const WEB_SENTENCE = "You may search the web; opening a web page asks the person first.";
const NETWORK_SENTENCE = "The network reaches only package registries and GitHub's read-only download hosts (codeload.github.com, raw.githubusercontent.com).";
const APP_FOLDER_SENTENCE = "Make each new app in its own subfolder of the code folder, named after the app in lower case with dashes (for example hello-gilbapp). Never put app files at the top level of the code folder. When the person asks about an existing app, work in its subfolder; if it is unclear which app they mean, ask.";
export const GITHUB_ARCHIVE_SENTENCE = "To use code from a public GitHub repository, download the archive of a pinned commit and unpack only the folder you need straight into this folder, in one command, for example: mkdir -p vendor && curl -sSfL https://codeload.github.com/<owner>/<repo>/tar.gz/<commit> | tar -xz -C vendor --strip-components=2 <repo>-<commit>/units/<name> (this gives vendor/<name> for a folder at units/<name>, as in the platform's code library; for a folder at another depth, set --strip-components to the number of path parts before its name). git clone, pull and push do not work in this folder.";
/** A session-approval code turn cannot answer an approval prompt, so a command Claude Code cannot check is refused: say so before it happens (not used in each-write turns, where the person is asked). */
export const PLAIN_COMMANDS_SENTENCE = "Keep every command inside this folder and plain: no temporary folder or other folder outside it, no $VARIABLE in a path, and no recursive delete (rm -r or rm -rf, in any spelling). Claude Code asks before it runs a command it cannot check; nobody can answer here, so the command is refused, and Claude Code then refuses every later command that needs approval in this turn.";
/** Claude Code refuses to let a code turn write .npmrc; the bridge writes the project's install-links line itself, and the coder checks it is there. */
export const NPMRC_SENTENCE = "Never write or change a .npmrc or .yarnrc file here: Claude Code refuses it as a sensitive file. Before you install packages, open this folder's .npmrc with the Read tool, never with cat or another shell command: a project folder made in the chat gets the one line install-links=true from the bridge, so code-library units install as copies. If that line is not there, or the Read tool refuses the file, tell the person to add the line to a plain .npmrc file in that folder themselves, and until then pass --install-links to every npm install and npm ci.";
/** What the bridge writes into a project folder it creates, so code-library units install as copies (the agent may not write .npmrc). */
export const PROJECT_NPMRC_TEXT = "install-links=true\n";
/** The vendoring and .npmrc sentences of a folder-mode code turn; the plain-commands one only where nobody can answer an approval (session). */
const vendorSentences = (approval: "session" | "each-write") => approval === "each-write" ? `${GITHUB_ARCHIVE_SENTENCE} ${NPMRC_SENTENCE}` : `${GITHUB_ARCHIVE_SENTENCE} ${PLAIN_COMMANDS_SENTENCE} ${NPMRC_SENTENCE}`;
/** Printed by a start and by --install when full access is on. 0.3.19: the way off is the access switch in GilbApp or `--access folder`; running the install line again without --full-access keeps the saved mode. */
export const FULL_ACCESS_NOTICE = "Full access: commands run without asking inside a sandbox; they can write only in your code folder, ~/Developer and temp, and your keys and the bridge's files are locked. Turn it off: use the access switch in GilbApp, or run the bridge with --access folder. Running the install line again without --full-access keeps the mode saved on this computer.";
/** Windows has no sandbox here: computer mode there asks about every call. */
export const FULL_ACCESS_NOTICE_WINDOWS = "Full computer access is ON: chat code turns can read and change anything your user can, run any command, use the network and your logins, like Claude Code in your terminal. Windows has no sandbox here, so every call is asked in the chat. Turn it off: use the access switch in GilbApp, or run the bridge with --access folder. Running the install line again without --full-access keeps the mode saved on this computer.";
/** Printed when --full-access is given but the saved mode on this computer says folder: the saved mode wins. */
export const FULL_ACCESS_SAVED_FOLDER_NOTICE = "The mode saved on this computer is folder mode, and it wins over --full-access. To turn full access on, use the access switch in GilbApp (a window on this computer asks you to allow it).";
/**
 * THE switch for the MCP servers of a computer-mode turn (Kai, 2026-11-29, Question 1 option 1, an assumption he can reverse):
 * true = only this bridge's `gilb` server (`--strict-mcp-config`); false = the person's own MCP servers load too, as up to 0.4.0.
 * Measured 2026-11-29 (claude -p --model fable, one person's setup with 4 MCP servers and 50 MCP tools): the first call's
 * context was 41,532 tokens with them and 38,297 without.
 */
export const COMPUTER_TURNS_LOAD_ONLY_GILB_MCP: boolean = true;
/**
 * Computer mode could load the person's own MCP servers too (COMPUTER_TURNS_LOAD_ONLY_GILB_MCP false), and a person often has several Gilb connectors
 * (GilbPlatform, gilb-kai, gilb-kaidev, ...). Agents picked the wrong one: the wrong principal, a vault never selected.
 * This chat's connector is the bridge's `gilb` server, so the prompt names it and says the others are not this chat's.
 */
export const GILB_CONNECTOR_SENTENCE = "For GilbPlatform, use only the mcp__gilb__* tools; other Gilb connectors are not this chat's.";

/** The computer-mode paragraph for a turn started inside a project folder. */
const computerProjectParagraph = (project: string, p: string, folder: string) => `You are working on the person's own computer with the same access as Claude Code in their terminal. Start in the project folder "${project}" (${p}) inside the code folder "${folder}". Anything that needs the person's permission is asked of them in the chat; if they decline, say so in one line and do not try another way around it. ${GILB_CONNECTOR_SENTENCE} When you finish, list the files you changed.`;
const PROJECT_PACKAGE_JSON_SENTENCE = "Before any npm, pnpm or yarn install, make sure this project folder has its own package.json (run npm init -y first if it has none), so packages are installed here and not in a parent folder.";
/** The computer-mode paragraph for a turn started in the code folder. */
const computerParagraph = (name: string, p: string) => `You are working on the person's own computer with the same access as Claude Code in their terminal. Start in the folder "${name}" (${p}). ${APP_FOLDER_SENTENCE} Anything that needs the person's permission is asked of them in the chat; if they decline, say so in one line and do not try another way around it. ${GILB_CONNECTOR_SENTENCE} When you finish, list the files you changed.`;
const OWN_PACKAGE_JSON_SENTENCE = "Before any npm, pnpm or yarn install, make sure the app's subfolder has its own package.json (run npm init -y there first if it has none), so packages are installed there and not in a parent folder.";
/**
 * Computer mode: tell the person's own Claude Code (and so every MCP server it starts, the gilb-connector among them) which
 * Claude session this turn belongs to. Each turn is a new `claude -p --resume` process, so the parent process changes every
 * turn; the session id does not. The connector keys the person's remembered vault choice on it.
 */
export function withSessionId(env: NodeJS.ProcessEnv, computer: boolean | undefined, sessionId: string): NodeJS.ProcessEnv {
  return computer && sessionId ? { ...env, GILB_CLAUDE_SESSION_ID: sessionId } : env;
}

/** The only characters an each-write glob may use. Braces, brackets, backslashes, "~" and ":" can reach elsewhere or hide a "..". */
const SAFE_GLOB = /^[A-Za-z0-9_\-./*?]+$/;
const CODE_CWD_ERROR = "The bridge stopped this code turn: Claude Code did not start in the code folder.";
/** A refused init named a credential other than the subscription (a non-empty apiKeySource other than "none"). */
export const API_KEY_REFUSED_ERROR = "Claude Code did not confirm that this run uses your Claude subscription: it reported another credential (an API key or a key helper), not your Claude subscription, so the bridge stopped it. Remove ANTHROPIC_API_KEY / apiKeyHelper from your Claude Code settings, or run `claude auth login` with your subscription.";
/** Every other billing refusal: no init, init after the answer, or a missing, null, empty or non-string apiKeySource. */
export const SUBSCRIPTION_UNPROVEN_ERROR = "Claude Code did not confirm that this run uses your Claude subscription (it did not say how it is signed in before it answered), so the bridge stopped the run. The bridge never runs on an API key. Send your message again; if this repeats, run `claude auth status` in Terminal.";
/** A project name: 1 to 64 letters, digits, dots, dashes or underscores, starting with a letter or digit (so never "." or ".."). */
export const validProjectName = (n: unknown): n is string => typeof n === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(n);
/** Windows reserved device names (with or without an extension), refused on every platform so a project folder can move between computers. */
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const projectNameOk = (n: unknown): n is string => validProjectName(n) && n.toLowerCase() !== "node_modules" && !WIN_RESERVED.test(n) && !/[. ]$/.test(n);
const PROJECT_CHANGED = "The project folder changed on disk.";
const NO_SUCH_PROJECT = "No such project.";
const CODE_FOLDER_CHANGED = "The code folder changed on disk. Choose it again.";
/**
 * The answer once code mode is already off.
 * @param why The reason it was switched off, in a few words.
 * @returns The sentence a code turn is given, ending with the same next step as a real folder change.
 */
const codeModeOff = (why: string) => `Code mode is off because ${why}. Choose the code folder again.`;
const SANDBOX_START_ERROR = "Claude Code could not start its sandbox on this computer, so the code turn was stopped.";
const CODE_LIMITS_ERROR = "The bridge stopped this code turn: Claude Code did not start with the folder limits.";

type Dirent = { name: string; isDirectory(): boolean; isSymbolicLink(): boolean };
/**
 * THE one way the bridge reads a real path: the system's own spelling (on a case-insensitive disk the real case; on Windows the long
 * name, not the 8.3 short one). Every comparison of folders goes through it, so two forms of one path never meet.
 */
export function realPath(p: string): string {
  return fs.realpathSync.native(p);
}
/** Why a child's init was refused or code mode went off. A closed list: the page may switch on these codes, never on a sentence. */
export type CodeOffCode = "init-first-not-root" | "init-outside-folder" | "init-no-cwd" | "init-folder-missing" | "folder-check-failed" | "folder-missing";
/** What a code turn's init event is checked against and how the folder is read. `realpath` and `idOf` are only for tests. */
export interface InitFolderCheck {
  /** 1 for the first init of this child, 2 and up for a later one. Anything but a positive whole number is refused. */
  initNumber: number;
  /** The `cwd` the init event reported (anything: it is the child's word). */
  reported: unknown;
  /** The checked folder: its real path and its device:inode recorded at the check. */
  root: { path: string; id: string };
  realpath?: ((p: string) => string) | undefined;
  idOf?: ((p: string) => string) | undefined;
  /** Is this path a directory? Defaults to the file system. For tests. */
  isDirectory?: ((p: string) => boolean) | undefined;
}
/**
 * Is the working folder a code turn's child reports at one init acceptable? Pure: no child, no bridge state.
 *
 * At any init the reported folder must be an absolute path to a directory, and the init number a positive whole number.
 * Init 1: the reported folder must be exactly the checked folder (same real path, and the same device and inode as recorded at the check).
 * Init 2 and later: the real path of the reported folder (links resolved, the real letter case) must be the root's real path or lie under
 * it (the root's real path plus the platform's own separator, so "a-evil" is not inside "a"), and the root itself must still be the same
 * folder (same real path, same device and inode). A path that cannot be resolved is a mismatch.
 *
 * Decision: a later init may name a subfolder because a real agent moves into a subfolder to work (cd src, a build step) and
 * Claude Code then reports that folder in a later init; that is still inside the folder the person chose. Init 1 may not, because the
 * bridge started the child itself: at that moment anything but the root means the child did not start where the bridge put it.
 * @param c The init number, what it reported and the checked root.
 * @returns ok, or the reason code of the refusal.
 */
export function initFolderDecision(c: InitFolderCheck): { ok: true } | { ok: false; reasonCode: CodeOffCode } {
  const real = c.realpath ?? realPath;
  const id = c.idOf ?? ((p: string) => {
    try {
      const st = fs.lstatSync(p, { bigint: true });
      return st.isDirectory() ? `${st.dev}:${st.ino}` : "";
    } catch {
      return "";
    }
  });
  const isDir = c.isDirectory ?? ((p: string) => {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  });
  if (!Number.isInteger(c.initNumber) || c.initNumber < 1) return { ok: false, reasonCode: "folder-check-failed" };
  if (typeof c.reported !== "string" || c.reported === "" || !path.isAbsolute(c.reported)) return { ok: false, reasonCode: "init-no-cwd" };
  if (c.root.id === "") return { ok: false, reasonCode: "folder-check-failed" };
  if (c.initNumber === 1) {
    try {
      return real(c.reported) === c.root.path && id(c.reported) === c.root.id ? { ok: true } : { ok: false, reasonCode: "init-first-not-root" };
    } catch {
      return { ok: false, reasonCode: "init-folder-missing" };
    }
  }
  let now: string;
  try {
    now = real(c.reported);
  } catch {
    return { ok: false, reasonCode: "init-folder-missing" };
  }
  if (now !== c.root.path && !now.startsWith(c.root.path.endsWith(path.sep) ? c.root.path : c.root.path + path.sep)) return { ok: false, reasonCode: "init-outside-folder" };
  if (!isDir(now)) return { ok: false, reasonCode: "init-folder-missing" };
  try {
    if (real(c.root.path) !== c.root.path || id(c.root.path) !== c.root.id) return { ok: false, reasonCode: "folder-check-failed" };
  } catch {
    return { ok: false, reasonCode: "folder-missing" };
  }
  return { ok: true };
}
/**
 * The cause of "init-outside-folder", in the one wording both the stopped turn and the later off sentence use. The code is only ever set at
 * init 2 or later (init 1 gives "init-first-not-root"), so the child did start in the folder: saying "did not start" would name the wrong cause.
 */
const MOVED_OUTSIDE = "Claude Code moved outside the code folder";
/**
 * One reason per cause: the words after "Code mode is off because", one per reason code (no two codes share a sentence), with no path in them.
 * The paired hello and the answer to a code turn both build their sentence from this, so the two never disagree.
 */
const CODE_OFF_WHY: Record<CodeOffCode, string> = {
  "init-first-not-root": "an earlier code turn was stopped: Claude Code started in another folder than the code folder",
  "init-outside-folder": `an earlier code turn was stopped: ${MOVED_OUTSIDE}`,
  "init-no-cwd": "an earlier code turn was stopped: Claude Code did not say which folder it works in",
  "init-folder-missing": "an earlier code turn was stopped: Claude Code reported a folder that cannot be found",
  "folder-check-failed": "the code folder changed on disk",
  "folder-missing": "the code folder cannot be found",
};
/** What the stopped turn itself is told: the real reason, one per code. */
const CODE_STOP_ERROR: Record<CodeOffCode, string> = {
  "init-first-not-root": CODE_CWD_ERROR,
  "init-no-cwd": CODE_CWD_ERROR,
  "init-outside-folder": `The bridge stopped this code turn: ${MOVED_OUTSIDE}.`,
  "init-folder-missing": "The bridge stopped this code turn: Claude Code reported a folder that cannot be found.",
  "folder-check-failed": CODE_FOLDER_CHANGED,
  "folder-missing": CODE_FOLDER_CHANGED,
};
export interface WorkspaceCheckOpts {
  home: string;
  platform: string;
  stateDirs: string[];
  realpath?: ((p: string) => string) | undefined;
  stat?: ((p: string) => { isDirectory(): boolean }) | undefined;
  readdir?: ((p: string) => string[]) | undefined;
}

/**
 * Is this folder fit to be a code folder? It must exist (it is never created), and it must not be the filesystem root, the
 * home folder or a parent of it, a folder that holds secrets or this bridge's own state, or a folder that directly holds .ssh, .aws or .gnupg.
 */
export function validateWorkspace(input: string, o: WorkspaceCheckOpts): { ok: true; path: string; name: string } | { ok: false; reason: string } {
  const win = o.platform === "win32";
  const P = win ? path.win32 : path.posix;
  const ci = win || o.platform === "darwin";
  // the system's own spelling (on a case-insensitive disk the real case, not the case that was typed)
  const realpath = o.realpath ?? realPath;
  const stat = o.stat ?? ((p: string) => fs.statSync(p));
  const readdir = o.readdir ?? ((p: string) => fs.readdirSync(p));
  const key = (p: string) => (ci ? p.toLowerCase() : p);
  const inside = (child: string, parent: string) => {
    const c = key(child);
    const pa = key(parent);
    return c === pa || c.startsWith(pa.endsWith(P.sep) ? pa : pa + P.sep);
  };
  const missing = `The code folder ${input} does not exist or is not a folder.`;
  let real: string;
  try {
    const resolved = P.resolve(input);
    if (!input || !stat(resolved).isDirectory()) return { ok: false, reason: missing };
    real = P.resolve(realpath(resolved));
  } catch {
    return { ok: false, reason: missing };
  }
  if (P.parse(real).root === real) return { ok: false, reason: `The code folder ${real} is the root of the disk. Make a folder for your code, for example ~/MyJackfruitCode, and start the bridge with --workspace ~/MyJackfruitCode.` };
  const tryReal = (p: string) => {
    try {
      return P.resolve(realpath(p));
    } catch {
      return P.resolve(p);
    }
  };
  const homes = [...new Set([P.resolve(o.home), tryReal(o.home)])];
  if (homes.some((h) => key(h) === key(real))) return { ok: false, reason: `The code folder cannot be your home folder. Make a folder for your code, for example ~/MyJackfruitCode, and start the bridge with --workspace ~/MyJackfruitCode.` };
  if (homes.some((h) => inside(h, real))) return { ok: false, reason: `The code folder ${real} holds your home folder. Choose a folder inside it, for example ~/MyJackfruitCode.` };
  if (!homes.some((h) => inside(real, h))) return { ok: false, reason: `The code folder must be inside your home folder, for example ~/MyJackfruitCode.` };
  const secretNames = [".ssh", ".aws", ".gnupg", ".config", ".claude", ...(o.platform === "darwin" ? ["Library"] : []), ...(win ? ["AppData"] : [])];
  const barred = [...homes.flatMap((h) => secretNames.map((n) => P.join(h, n))), ...o.stateDirs.flatMap((d) => [P.resolve(d), tryReal(d)])];
  const hit = barred.find((b) => inside(real, b));
  if (hit) return { ok: false, reason: `The code folder ${real} is inside ${hit}, which holds secrets or the bridge's own files. Make a folder for your code, for example ~/MyJackfruitCode.` };
  const holds = o.stateDirs.flatMap((d) => [P.resolve(d), tryReal(d)]).find((d) => inside(d, real));
  if (holds) return { ok: false, reason: `The code folder ${real} holds the bridge's own state folder ${holds}. Choose a folder made for your code, for example ~/MyJackfruitCode.` };
  try {
    const names = readdir(real).map((n) => key(n));
    const bad = [".ssh", ".aws", ".gnupg"].find((n) => names.includes(n));
    if (bad) return { ok: false, reason: `The code folder ${real} contains a ${bad} folder, so it looks like a home folder. Choose a folder made for your code.` };
  } catch {
    return { ok: false, reason: missing };
  }
  return { ok: true, path: real, name: P.basename(real) };
}

/** A CLAUDE_CONFIG_DIR the person set holds Claude Code's own login and settings: it is unreadable in a code turn too. `~` is left for Claude Code to expand. */
function configDirDeny(dir: string): string[] {
  const d = dir.trim();
  if (!d) return [];
  return [d.startsWith("~") ? d : path.resolve(d)];
}

/**
 * Where the bridge reads the update-signing key from, unless the host names another place: `<real home>/.base-deploy/bridge-update-ed25519.pem`, the file that already
 * exists on the release computer. The home is the account database's (os.userInfo().homedir), never $HOME. That folder is in credentialReadDeny, so no code turn (folder
 * or full-access mode, sandbox or file tools) can read it; only signNow opens it, after the double ask.
 */
export function defaultSignKeyPath(homedir: string): string {
  return path.join(homedir, ".base-deploy", "bridge-update-ed25519.pem");
}

/**
 * Folders and single files that hold credentials, `~/`-relative (0.3.17). ONE list for both modes: folder mode (codeTurnSettings) and full
 * access (computerSandboxSettings) both deny reading all of it, so full access can never read more than folder mode. `~/.config` also covers
 * `~/.config/gcloud`; `~/.base-deploy` and `~/Developer/.base-deploy` hold the signing and deploy keys.
 */
export function credentialReadDeny(platform: string): string[] {
  const list = ["~/.ssh", "~/.aws", "~/.gnupg", "~/.config", "~/.claude", "~/.gilb-claude-code-bridge", "~/.base-deploy", "~/Developer/.base-deploy", "~/.npmrc", "~/.yarnrc", "~/.yarnrc.yml", "~/.pypirc", "~/.netrc", "~/.git-credentials", "~/.docker", "~/.kube", "~/.azure"];
  if (platform !== "win32") {
    list.push("~/Library/Keychains", "~/Library/Application Support/Google/Chrome", "~/Library/Application Support/Firefox", "~/Library/Safari");
  }
  return list;
}

/** The credential list as absolute paths for this home (`~` expanded), plus a CLAUDE_CONFIG_DIR the person set. One source for the sandbox, the permission rules and the approval check. */
export function credentialPlaces(home: string, platform: string, claudeConfigDir = ""): string[] {
  // The target's own path rules: a darwin or linux place is a POSIX path on any host (a Windows host running a test must not turn it into a backslash path); a Windows target is joined by the host, which is Windows.
  const J = platform === "win32" ? path.join : path.posix.join;
  const absHome = (p: string) => (p.startsWith("~/") ? J(home, p.slice(2)) : p.startsWith("~") ? J(home, p.slice(1)) : p);
  return [...new Set([...credentialReadDeny(platform), ...configDirDeny(claudeConfigDir)].map(absHome))];
}

/** Each place and its real-path spelling. */
function withRealPaths(list: readonly string[]): string[] {
  // A drive path is read as a Windows path and a `/` path as a POSIX one wherever the bridge runs (read the other way a drive path would come back as `/C:\...`, a POSIX one with backslashes).
  return [...new Set(list.flatMap((p) => [p, resolveThroughLinks(p, /^[A-Za-z]:/.test(p) ? path.win32 : p.startsWith("/") ? path.posix : path)]))];
}

/**
 * The POSIX spelling of a Windows drive path (`C:\Users\k\proj` -> `/c/Users/k/proj`), or null for any other path. Claude Code may match a Windows path in either form,
 * and a deny rule written in only one of them would never match the other (review of #301, F1). Source: https://code.claude.com/docs/en/permissions (fetched 2026-12-04):
 * "On Windows, paths are normalized to POSIX form before matching", "`C:\Users\alice` becomes `/c/Users/alice`, so use `//c/**\/.env`"; the docs do not say whether the match
 * ignores letter case, so the rules for .git name both cases of the drive letter and of `.git` (see gitRuleNames).
 */
export function winPosixForm(p: string): string | null {
  const m = /^([A-Za-z]):(?:[\\/]+(.*))?$/.exec(p);
  if (!m) return null;
  const rest = (m[2] ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  return `/${m[1]!.toLowerCase()}${rest ? `/${rest}` : ""}`;
}
/**
 * Each path as written for a darwin or linux target (nothing is converted: a backslash is a name character there, whatever the host). For a Windows target (`platform` "win32"), a drive path is given in its
 * POSIX spelling only (see winPosixForm), with the drive letter in both cases when `bothCases`, and any other path with its backslashes as slashes (`\no\such\home` -> `/no/such/home`, the form Claude Code
 * matches a path with no drive in).
 * WHY not the backslash form too: Claude Code normalises a Windows path to `/c/...` before it matches (https://code.claude.com/docs/en/permissions), so a rule written with `C:\` can never match.
 * WHY by the target and not by the host: the rule set of a darwin or linux code turn must be the same whichever system the bridge (or a test) runs on.
 */
function withPosixForms(list: readonly string[], platform: string, bothCases = false): string[] {
  if (platform !== "win32") return [...new Set(list)];
  return [...new Set(list.flatMap((p) => {
    const f = winPosixForm(p);
    if (!f) return [p.replace(/\\/g, "/")];
    return bothCases ? [f, `/${f[1]!.toUpperCase()}${f.slice(2)}`] : [f];
  }))];
}
/**
 * One file-tool permission rule for an absolute path. Claude Code reads `//path` as an absolute path and `/path` as relative to the settings source ("A pattern like
 * `/Users/alice/file` isn't an absolute path"), so a path that already starts with `/` (POSIX, or the `/c/...` form) gets one more slash and a Windows drive path gets two.
 */
const absRule = (tool: string, p: string, tail = ""): string => `${tool}(${p.startsWith("/") ? "/" : "//"}${p}${tail})`;

/** Permission rules (0.3.17) that keep Claude Code's own file tools out of these absolute places: Read and Edit (Edit covers Write), the place and everything under it. */
export function fileToolDenyRules(places: readonly string[], platform: string = process.platform): string[] {
  return withPosixForms(withRealPaths(places), platform).flatMap((p) => ["Read", "Edit"].flatMap((t) => [absRule(t, p), absRule(t, p, "/**")]));
}
/**
 * `.git` as a rule names it. Folders named by a Windows drive path also get `.[gG][iI][tT]` (gitignore syntax, which Claude Code's patterns use, takes a range in brackets): a
 * Windows disk ignores letter case, and the docs do not say the rule match does, so `.GIT` could otherwise be written where only `.git` is denied. POSIX folders keep `.git` alone.
 */
const gitRuleNames = (platform: string): string[] => (platform === "win32" ? [".git", ".[gG][iI][tT]"] : [".git"]);
/** The `Edit` rules that keep Claude Code's file tools out of every `.git` of these folders (see gitGlobs). */
function gitFileRules(roots: readonly string[], platform: string): string[] {
  const rooted = roots.flatMap((root) => withPosixForms([root], platform, true).flatMap((r) => gitRuleNames(platform).flatMap((name) => [`${r}/${name}`, `${r}/${name}/**`, `${r}/**/${name}`, `${r}/**/${name}/**`].map((g) => absRule("Edit", g)))));
  // WHY a rule with no root: the rules above name each root by one spelling of its path, and a path Claude Code spells another way (a link, a short name) would miss them; this one matches a `.git` folder wherever it is, in any letter case.
  return roots.length > 0 ? [...rooted, "Edit(**/.[gG][iI][tT]/**)"] : rooted;
}

/** The Claude Code settings a code turn runs with (passed inline with --settings, never a file in the folder). */
export function codeTurnSettings(home: string, platform: string, extraDenyRead: string[] = [], approval: "session" | "each-write" = "session", claudeConfigDir = "", delegate = false, storeDeny: readonly string[] = [], gitRoots: readonly string[] = []) { // delegate: the turn has at least one helper agent
  // 0.3.22: no write anywhere under a .git folder of the turn's folder (the bridge's git save owns it): the file tools and the sandbox.
  const gitRules = gitFileRules(gitRoots, platform);
  // sandbox paths are home-relative (`~/`), which Claude Code expands itself; the file-tool rules need absolute paths, so they use `home`
  const fileRules = fileToolDenyRules([...credentialPlaces(home, platform, claudeConfigDir), ...extraDenyRead.filter((p) => path.isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p))], platform);
  const agentDeny = delegate ? HELPER_DENY_RULES : [];
  const agentAsk = delegate ? { ask: [...HELPER_ASK_RULES] } : {};
  if (platform === "win32") {
    // Files-only mode: no command tool, so no sandbox block; the permission rules stay.
    return { permissions: { ...agentAsk, deny: [...agentDeny, ...fileRules, ...gitRules], disableBypassPermissionsMode: "disable" } }; // Windows files-only (0.5.5): web tools as in folder mode — WebSearch free, WebFetch asked through the bridge's tool; gitRules stay so the code turn cannot write .git, which the bridge's save owns.
  }
  const denyRead = credentialReadDeny(platform);
  return {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: approval !== "each-write", // each-write: every command asks too, because a command can write
      network: {
        // a project's own tests start a local server; binding a local port does not widen outbound reach or the folder rules.
        allowLocalBinding: true,
        allowedDomains: ["registry.npmjs.org", "registry.yarnpkg.com", "pypi.org", "files.pythonhosted.org", "codeload.github.com", "raw.githubusercontent.com"],
      },
      // storeDeny (0.4.1) is the bridge's grant store: a command may neither read nor write it, so it cannot plant or edit a grant.
      // the git save owns every .git folder of the turn's folder (0.3.22): no write there either.
      filesystem: { denyRead: [...denyRead, ...extraDenyRead, ...configDirDeny(claudeConfigDir), ...storeDeny], ...(storeDeny.length + gitRoots.length > 0 ? { denyWrite: [...storeDeny, ...(gitRoots.length > 0 ? gitGlobs(gitRoots) : [])] } : {}) },
    },
    permissions: {
      ...agentAsk,
      deny: [...agentDeny, ...fileRules, ...gitRules],
      disableBypassPermissionsMode: "disable",
    },
  };
}

/**
 * The bridge's own log files, which a sandboxed turn may neither read nor write: the service's output goes there, and a code turn that can read it learns what
 * the bridge printed. macOS: the LaunchAgent's log (`~/Library/Logs/<name>.log`, the default or the label's) and every file that starts the same way (rotated or
 * renamed copies). Windows: the whole folder of the supervisor's log (`bridge.log`, `.log.1`, each label's log, the launcher). Linux has no service, so no log file.
 */
export function bridgeLogPlaces(home: string, platform: string, label: string, env: NodeJS.ProcessEnv): string[] {
  if (platform === "win32") return [path.win32.join(env.LOCALAPPDATA ?? path.win32.join(home, "AppData", "Local"), "gilb-claude-code-bridge")];
  if (platform !== "darwin") return [];
  const logs = path.posix.join(home, "Library", "Logs"); // macOS paths are POSIX paths on any host
  return [...new Set([path.posix.join(logs, "gilb-claude-code-bridge.log"), path.posix.join(logs, `${label}.log`), path.posix.join(logs, "gilb-claude-code-bridge*"), path.posix.join(logs, `${label}*`)])];
}

/** Where `~/.gilb-claude-code-bridge*` begins: the bridge's state folder, its file and any other install's folder. */
const BRIDGE_STATE_PREFIX = ".gilb-claude-code-bridge";
/** The connector's keys and script (`~/.gilb-connector*`): unreadable and unwritable in a sandboxed turn. */
const CONNECTOR_PREFIX = ".gilb-connector";

/**
 * The places a sandboxed computer-mode turn can neither read nor write (0.3.13): ssh keys, the deploy folders (`~/Developer/.base-deploy`
 * and, since 0.3.17, `~/.base-deploy` where the signing keys live), the bridge's own files and state, LaunchAgents, the cloud and gpg logins, .netrc, the gh login and the macOS Keychain folders. Absolute paths (the sandbox and the
 * permission rules both take them). `extra` only ADDS places (tests use it for fake ones); nothing here can be switched off.
 */
export function protectedPlaces(home: string, extra: readonly string[] = [], readdir: (p: string) => string[] = (p) => fs.readdirSync(p)): string[] {
  const j = (...p: string[]) => path.join(home, ...p);
  const list = [j(".ssh"), j("Developer", ".base-deploy"), j(".base-deploy"), j(BRIDGE_STATE_PREFIX), j("Library", "LaunchAgents"), j(".aws"), j(".gnupg"), j(".netrc"), j(".config", "gh"), j("Library", "Keychains"), j(".claude.json"), j(CONNECTOR_PREFIX)];
  try {
    for (const e of readdir(home)) if (e.startsWith(BRIDGE_STATE_PREFIX) || e.startsWith(CONNECTOR_PREFIX)) list.push(j(e));
  } catch {
    /* an unreadable home leaves the fixed list */
  }
  list.push(...extra.filter((e) => typeof e === "string" && path.isAbsolute(e)));
  return [...new Set(list)];
}

/** Splits a path into its names. On Windows both `\` and `/` separate; elsewhere only `/` does (a backslash is a name character there). */
const pathNames = (p: string, P: typeof path = path): string[] => p.split(P.sep === "\\" ? /[\\/]+/ : /\/+/).filter((x) => x !== "");
/** A path as the system would reach it: every link followed (a link whose target is missing resolves to where the target would be), `..` applied after the links. */
export function resolveThroughLinks(p: string, P: typeof path = path): string {
  // An absolute path starts at its root ("/" or "C:\\"); the root is not a name to walk. `P` is the path module of the platform the text is from (tests run the Windows branch on any host).
  const root0 = P.isAbsolute(p) ? P.parse(p).root : "/";
  const parts = pathNames(p.slice(P.isAbsolute(p) ? root0.length : 0), P);
  let cur = root0;
  let hops = 0;
  while (parts.length > 0) {
    const seg = parts.shift()!;
    if (seg === ".") continue;
    if (seg === "..") {
      cur = P.dirname(cur);
      continue;
    }
    const next = P.join(cur, seg);
    let target: string | null = null;
    try {
      if (fs.lstatSync(next).isSymbolicLink()) target = fs.readlinkSync(next);
    } catch {
      /* does not exist: kept as written */
    }
    if (target !== null) {
      if (++hops > 40) return P.join(cur, seg, ...parts); // a loop: stop following, keep the rest
      if (P.isAbsolute(target)) cur = P.parse(target).root;
      parts.unshift(...pathNames(P.isAbsolute(target) ? target.slice(P.parse(target).root.length) : target, P));
    } else {
      cur = next;
    }
  }
  return cur;
}

export interface ProtectOpts {
  home: string;
  places: readonly string[];
  /** The folder a relative path is resolved against (the turn's start folder). */
  base: string;
  /** Names are compared without case (macOS and Windows disks). */
  ci: boolean;
}
const lowerIf = (ci: boolean, s: string) => (ci ? s.toLowerCase() : s);
const underPlace = (ci: boolean, real: string, place: string) => {
  const a = lowerIf(ci, real);
  const b = lowerIf(ci, place);
  return a === b || a.startsWith(b.endsWith(path.sep) || b.endsWith("/") ? b : `${b}${path.sep}`);
};
/**
 * The one shape Claude Code accepts from the permission prompt tool: {"behavior":"allow","updatedInput":<object>} or {"behavior":"deny","message":<non-empty string>}.
 * A decision of any other shape is turned into a deny (never into an allow), so the answer is always valid and never more open than what was decided.
 */
export function validApproval(d: unknown): Record<string, unknown> {
  const o = d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
  if (o?.behavior === "allow" && o.updatedInput && typeof o.updatedInput === "object" && !Array.isArray(o.updatedInput)) return o;
  if (o?.behavior === "deny" && typeof o.message === "string" && o.message !== "") return o;
  return { behavior: "deny", message: "The bridge could not decide this request. Write inside the project folder instead." };
}
/** The protected place this path reaches (written plainly, through `~`, `$HOME`, `..` or a link, even a dangling one), or null. A path that cannot be read as one (a NUL byte) counts as protected: it is refused. */
export function protectedHit(raw: string, o: ProtectOpts): string | null {
  if (raw.includes("\0")) return raw;
  const home = o.home;
  const forms = new Set<string>();
  const expand = (s: string) => {
    if (s === "~" || s.startsWith("~/")) return path.join(home, s.slice(1));
    const m = /^\$(?:\{HOME\}|HOME)(?=\/|$)/.exec(s);
    return m ? path.join(home, s.slice(m[0].length)) : s;
  };
  const x = expand(raw);
  const abs = path.isAbsolute(x) ? x : path.join(o.base, x);
  forms.add(abs); // as written, links followed after `..` was applied to the real folders
  forms.add(path.resolve(abs)); // after a plain lexical normalisation
  const prefixHome = lowerIf(o.ci, resolveThroughLinks(home));
  for (const f of forms) {
    const real = resolveThroughLinks(f);
    for (const cand of [f, path.resolve(f), real]) {
      for (const place of o.places) {
        const placeReal = resolveThroughLinks(place);
        if (underPlace(o.ci, cand, place) || underPlace(o.ci, cand, placeReal) || underPlace(o.ci, real, placeReal) || underPlace(o.ci, real, place)) return place;
      }
    }
    // `~/.gilb-claude-code-bridge*`: any name that starts so, directly in the home folder (also one that does not exist yet).
    const rel = lowerIf(o.ci, real);
    if (rel.startsWith(`${prefixHome}${path.sep}`)) {
      const first = rel.slice(prefixHome.length + 1).split(/[\\/]/)[0] ?? "";
      for (const pre of [BRIDGE_STATE_PREFIX, CONNECTOR_PREFIX]) if (first.startsWith(lowerIf(o.ci, pre))) return path.join(home, pre) + "*";
    }
  }
  return null;
}

/** Does this Glob pattern name a protected place before any `**`? Absolute, `~` and `$HOME` patterns are read segment by segment; a pattern that starts with `**` is left to the permission deny rules. */
export function globHitsProtected(pattern: string, o: ProtectOpts): string | null {
  if (pattern.includes("\0")) return pattern;
  let pat = pattern;
  if (pat === "~" || pat.startsWith("~/")) pat = path.join(o.home, pat.slice(1));
  else if (/^\$(?:\{HOME\}|HOME)(?=\/|$)/.test(pat)) pat = path.join(o.home, pat.replace(/^\$(?:\{HOME\}|HOME)/, ""));
  const segs = (path.isAbsolute(pat) ? pat : path.join(o.base, pat)).split(path.sep === "\\" ? /[\\/]+/ : /\/+/).filter((x) => x !== "");
  if (!/[*?[\]{}]/.test(pat)) return protectedHit(pattern, o);
  const segRe = (g: string) => {
    let r = "";
    for (let i = 0; i < g.length; i++) {
      const c = g[i]!;
      if (c === "*") r += "[^/]*";
      else if (c === "?") r += "[^/]";
      else if (c === "[") {
        const e = g.indexOf("]", i + 1);
        if (e < 0) r += "\\[";
        else {
          r += `[${g.slice(i + 1, e).replace(/^!/, "^").replace(/\\/g, "\\\\")}]`;
          i = e;
        }
      } else if (c === "{") {
        const e = g.indexOf("}", i + 1);
        if (e < 0) r += "\\{";
        else {
          r += `(?:${g.slice(i + 1, e).split(",").map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`;
          i = e;
        }
      } else r += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    return new RegExp(`^${r}$`, o.ci ? "i" : "");
  };
  for (const place of o.places) {
    for (const pl of new Set([place, resolveThroughLinks(place)])) {
      const ps = pathNames(pl);
      let ok = true;
      for (let i = 0; i < ps.length && ok; i++) {
        const s = segs[i];
        if (s === undefined) ok = false; // the pattern ends above the place: it names the folder at most
        else if (s === "**") ok = false; // anything may follow: the deny rules decide
        else if (!segRe(s).test(ps[i]!)) ok = false;
      }
      if (ok && segs.length > ps.length) return place; // a pattern that ends AT the place lists its name only
    }
  }
  return null;
}

/** Places a sandboxed command may not WRITE although they sit inside a writable area: the server-ops checkout. (Reads stay open.) */
export function writeOnlyPlaces(home: string): string[] {
  return [path.join(home, "Developer", "GilbServerOps")];
}
/** Where a sandboxed turn may write: the code folder (the workspace root, which holds every project), ~/Developer, /tmp and the temp folders. Nothing else in home. */
export function writableAreas(home: string, workspaceRoot: string, tmpDirs: readonly string[] = []): string[] {
  return [workspaceRoot, path.join(home, "Developer"), "/tmp", ...tmpDirs];
}
/**
 * Folders the bridge's git (and the PATH its children get) is never taken from: every place a turn may write (the code folder, ~/Developer, /tmp and the temp folders),
 * so a `git` a sandboxed turn leaves in a folder of the PATH is not started (review of #301, F2). Folder mode writes less than computer mode does; the larger list is
 * used for both, because a PATH entry that is dropped for nothing costs nothing and one that is kept by mistake runs the turn's program.
 */
export function gitKeepOutOfPath(home: string, workspaceRoot: string, tmpDirs: readonly string[] = []): string[] {
  return [...new Set([...writableAreas(home, workspaceRoot, tmpDirs), path.join(home, "Developer"), os.tmpdir(), ...tmpDirs].filter((x) => x !== ""))];
}
const WRITE_PRUNE = new Set(["node_modules", ".git", ".npm-cache", "Library", ".Trash"]);
/** Every existing `.claude` folder under these roots (settings and hooks that Claude Code would run outside the sandbox). Bounded: depth 6, 5000 entries, one second. */
export function claudeDirs(roots: readonly string[], max = 5000, ms = 1000): string[] {
  const found: string[] = [];
  let seen = 0;
  const stop = Date.now() + ms;
  const walk = (dir: string, depth: number) => {
    if (depth > 6 || seen > max || Date.now() > stop) return;
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      seen++;
      if (!e.isDirectory()) continue;
      const full = path.join(dir, e.name);
      if (e.name === ".claude") found.push(full);
      else if (!WRITE_PRUNE.has(e.name)) walk(full, depth + 1);
    }
  };
  for (const r of roots) walk(r, 0);
  return found;
}
/** Glob forms of the same rule, so a `.claude` folder made DURING the turn is covered too (checked live: see the README). */
export function claudeGlobs(workspaceRoot: string, home: string): string[] {
  return [workspaceRoot, `${home}/Developer`].flatMap((r) => [`${r}/.claude`, `${r}/.claude/**`, `${r}/**/.claude`, `${r}/**/.claude/**`]);
}
/**
 * The `.git` folder of every repo that EXISTS when the turn starts: a code turn may not write anywhere in it (0.3.22). Before 0.3.22
 * only hooks, config and info/attributes were denied, so the coder could run `git add`/`git commit` itself; since the bridge saves
 * the history after each turn (GitHubSync), the coder needs no git writes, and anything a turn plants in .git (a link, a config, a
 * filter) would act in the bridge's own git. Repos made DURING the turn are covered by gitGlobs.
 */
export function gitPlaces(roots: readonly string[], max = 5000, ms = 1000): string[] {
  const found: string[] = [];
  let seen = 0;
  const stop = Date.now() + ms;
  const walk = (dir: string, depth: number) => {
    if (depth > 6 || seen > max || Date.now() > stop) return;
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      seen++;
      if (!e.isDirectory()) continue;
      const full = path.join(dir, e.name);
      if (e.name === ".git") found.push(full);
      else if (!WRITE_PRUNE.has(e.name)) walk(full, depth + 1);
    }
  };
  for (const r of roots) walk(r, 0);
  return found;
}
/** Glob forms of the .git deny, so a repo made DURING the turn is covered too (and `git init` is refused: the bridge makes the repo). */
export function gitGlobs(roots: readonly string[]): string[] {
  return roots.flatMap((r) => [`${r}/.git`, `${r}/.git/**`, `${r}/**/.git`, `${r}/**/.git/**`]);
}
/** The code turn's git sentence: .git is the bridge's, which saves the history after the turn. */
export const GIT_SENTENCE = "Do not run git commands that change the repository (git init, add, commit, checkout, reset, stash, config, and the like): a code turn cannot write the project's .git folder. The bridge saves your changes to the project's git history after each turn; reading with git status, git log and git diff is fine.";
/** Why a file tool may not WRITE this path (null = it may): outside the writable areas, a `.claude` settings or hooks place, or a write-only-protected place. Links are followed. */
export function writeBlock(raw: string, o: ProtectOpts, areas: readonly string[], writeOnly: readonly string[]): string | null {
  if (raw.includes("\0")) return "The path is not valid.";
  const x = raw === "~" || raw.startsWith("~/") ? path.join(o.home, raw.slice(1)) : /^\$(?:\{HOME\}|HOME)(?=\/|$)/.test(raw) ? path.join(o.home, raw.replace(/^\$(?:\{HOME\}|HOME)/, "")) : raw;
  const abs = path.isAbsolute(x) ? x : path.join(o.base, x);
  const real = resolveThroughLinks(abs);
  const lex = resolveThroughLinks(path.resolve(abs));
  for (const c of [real, lex]) {
    // On Windows both `\` and `/` separate (the path comes back from resolveThroughLinks with backslashes), so `P\.git\config` has a `.git` name; elsewhere only `/` does.
    const segs = lowerIf(o.ci, c).split(path.sep === "\\" ? /[\\/]+/ : "/");
    const last = segs[segs.length - 1] ?? "";
    if (segs.includes(".claude") || last === ".claude.json" || last === ".mcp.json") return "Claude Code settings and hooks cannot be written here (a .claude folder, .claude.json or .mcp.json).";
    // Any case, also where names are case-sensitive: `.GIT` there is only a folder that no git reads, so blocking it costs nothing, and a disk that ignores case may be mounted anywhere.
    if (segs.some((g) => g.toLowerCase() === ".git")) return "A code turn cannot write the project's .git folder; the bridge saves the git history after the turn.";
    for (const w of writeOnly) if (underPlace(o.ci, c, w) || underPlace(o.ci, c, resolveThroughLinks(w))) return `This place is protected: ${w}.`;
  }
  const roots = areas.flatMap((a) => [a, resolveThroughLinks(a)]);
  if (!roots.some((a) => underPlace(o.ci, real, a)) || !roots.some((a) => underPlace(o.ci, lex, a))) return "Writes are allowed only in the code folder, ~/Developer and the temp folder.";
  return null;
}

/**
 * Computer mode with the OS sandbox (0.3.13). Commands run with no question inside Claude Code's own sandbox (Seatbelt on macOS, bubblewrap
 * on Linux): they may write the code folder, ~/Developer, /tmp and the temp folders (writableAreas; the home folder itself is not in the list), reach any host, and can neither read nor write the
 * protected places, however the command is written. The permission rules are the second line for Claude Code's own file tools and for
 * Glob and Grep; the short `ask` list sends sudo, security, launchctl, osascript and GilbServerOps ship/server commands to the person.
 */
export const ASKED_COMMAND_RULES = ["sudo", "security", "launchctl", "osascript"].flatMap((c) => [`Bash(${c})`, `Bash(${c} *)`, `Bash(*${c} *)`]).concat(["Bash(*GilbServerOps*)"]);
export function computerSandboxSettings(home: string, folder: string, places: readonly string[], tmpDirs: readonly string[] = [], extraWriteDeny: readonly string[] = [], claudeConfigDir = "", platform: string = process.platform, extraReadDeny: readonly string[] = [], helpers = false /* the turn has a helper agent */) {
  const withReal = withRealPaths;
  const deny = withReal(places);
  // Full access never reads less-protected than folder mode (0.3.17): the folder-mode credential list and the CLAUDE_CONFIG_DIR are denied for reading too.
  // extraReadDeny (0.4.2): the grant store and the ship folder (the key). A command may not read them in this mode either; before 0.4.2 only folder mode did.
  const denyReadAll = withReal([...places, ...credentialPlaces(home, platform, claudeConfigDir), ...extraReadDeny]);
  const ruleDeny = fileToolDenyRules(denyReadAll, platform); // Claude Code's own Read and Edit tools: the same places as the sandbox's denyRead
  return {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: true,
      network: {
        // a project's own tests start a local server; binding a local port does not widen outbound reach or the folder rules.
        allowLocalBinding: true,
        allowedDomains: ["*"],
      },
      filesystem: {
        allowWrite: withReal(writableAreas(home, folder, tmpDirs)),
        denyWrite: [...deny, ...withReal([...writeOnlyPlaces(home), ...extraWriteDeny])],
        denyRead: denyReadAll,
      },
    },
    permissions: {
      deny: [...(helpers ? HELPER_DENY_RULES : []), ...ruleDeny, ...withPosixForms(withReal(writeOnlyPlaces(home)), platform).flatMap((p) => [absRule("Edit", p), absRule("Edit", p, "/**")])],
      ask: [...ASKED_COMMAND_RULES, ...(helpers ? HELPER_ASK_RULES : [])],
      disableBypassPermissionsMode: "disable",
    },
  };
}

/** Is this Bash command one of the short list the person is asked about (second line only: the sandbox already blocks what they would do to a protected place)? */
const ASKED_WORD = /(?:^|[;&|(`{\n]|\$\()\s*(?:(?:[A-Za-z_][A-Za-z0-9_]*=\S*|env|command|exec|nohup|time|timeout|caffeinate|arch|setsid|ionice|nice|xargs|builtin|sh|bash|zsh|-\S+|[0-9][0-9.]*[smhd]?|\S*\/)\s+)*["']?(?:\S*\/)?(?:sudo|security|launchctl|osascript)(?![A-Za-z0-9_.-])/;
export function askedCommand(c: string): boolean {
  return ASKED_WORD.test(c) || (/GilbServerOps/i.test(c) && /ship|server/i.test(c));
}

/** Fail closed: a code turn's init event may list only the code tools and this bridge's MCP tools, and no other permission mode. */
function codeInitOk(ev: ClaudeEvent, approval: "session" | "each-write" = "session", filesOnly = false, computer = false, delegate = false /* the turn has at least one helper agent */): boolean {
  if (computer) return ev.permissionMode === (approval === "each-write" ? "default" : "acceptEdits"); // no tool-list check: Claude Code has its own tools
  if (!Array.isArray(ev.tools)) return false; // fail closed: a tool list that is not an array is not checked
  const tools = ev.tools;
  const allowed = [...(filesOnly ? [...FILES_ONLY_TOOLS, ...WEB_TOOLS] : [...CODE_TOOLS, ...WEB_TOOLS]), ...(delegate ? SUBAGENT_TOOL_NAMES : [])];
  if (!tools.every((t) => typeof t === "string" && (allowed.includes(t) || t.startsWith("mcp__gilb__")))) return false;
  // The asking mode is passed as `manual`, an alias of `default`; the real CLI 2.1.323 reports it as "default" (probe, 2026-11-13).
  return ev.permissionMode === (approval === "each-write" ? "default" : "acceptEdits");
}

/** One line saying what a tool call does, for the `activity` event. */
function toolSummary(tool: string, input: Record<string, unknown>, roots: string[]): string {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  if (tool === "Read" || tool === "Edit" || tool === "Write" || tool === "NotebookEdit") {
    const p = (tool === "NotebookEdit" ? str(input.notebook_path) : "") || str(input.file_path) || str(input.notebook_path) || str(input.path);
    if (!p) return tool;
    for (const r of roots) {
      const rel = path.relative(r, path.resolve(r, p));
      if (p && rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)) return rel.split(path.sep).join("/");
    }
    return "(outside the folder)";
  }
  if (tool === "Bash") return (str(input.description) || str(input.command)).slice(0, 120) || tool;
  if (tool === "Glob" || tool === "Grep") return str(input.pattern).slice(0, 120) || tool;
  return tool;
}

/** 0.4.0 `time_left`: of each text block of an assistant message at most this many characters are read for the Time line. */
export const TIME_LEFT_SCAN_MAX = 262_144;
/** 0.4.0 `time_left`: at most this many events are sent for one turn. */
export const TIME_LEFT_MAX_EVENTS = 30;
/**
 * The Time line value the agent wrote in one stream event, or null. Only an `assistant` event's `text` blocks are read (never `tool_use`
 * blocks or their input, never `user` events, never a partial delta, never the final `result`, never a sub-agent's event), and of each block only the first
 * TIME_LEFT_SCAN_MAX characters. The value is the LAST one of the message. Never throws on a strange shape: it returns null.
 * Exported for tests, like the other pure helpers of this file.
 */
export function latestTimeLeft(ev: ClaudeEvent): string | null {
  if (ev.type !== "assistant") return null;
  // A sub-agent's event (same test as stepUsage): only the TOP agent's estimate counts.
  if (ev.parent_tool_use_id !== undefined && ev.parent_tool_use_id !== null) return null;
  const content = ev.message?.content;
  if (!Array.isArray(content)) return null;
  let last: string | null = null;
  for (const b of content as Array<Record<string, unknown> | null>) {
    if (!b || typeof b !== "object" || b.type !== "text" || typeof b.text !== "string") continue;
    const { values } = extractTimeLines(b.text.slice(0, TIME_LEFT_SCAN_MAX));
    const v = values[values.length - 1];
    if (v !== undefined) last = v;
  }
  return last;
}

/** Every summary shown to the person is one bounded piece of text. */
const SUMMARY_CAP = 300;
const cap = (s: string, n = SUMMARY_CAP) => {
  if (s.length <= n) return s;
  // Cut by code point, never inside a surrogate pair; the result with "…" is at most n UTF-16 units.
  let out = "";
  for (const c of s) {
    if (out.length + c.length > n - 1) break;
    out += c;
  }
  return `${out}…`;
};

const SNAPSHOT_CAP = 20000;
const LIST_CAP = 200;
/** Every file under `root` as relative path -> size and mtime. lstat only (a symlink is one entry, never followed); .git and node_modules skipped. */
export function snapshotFolder(root: string): { files: Map<string, string>; truncated: boolean } {
  const files = new Map<string, string>();
  let truncated = false;
  const stack = [""];
  while (stack.length > 0 && !truncated) {
    const rel = stack.pop()!;
    let entries: Dirent[];
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }) as unknown as Dirent[];
    } catch {
      continue;
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      let st: fs.Stats;
      try {
        st = fs.lstatSync(path.join(root, r));
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (e.name !== ".git" && e.name !== "node_modules" && e.name !== ".npm-cache") stack.push(r);
        continue;
      }
      if (files.size >= SNAPSHOT_CAP) {
        truncated = true;
        break;
      }
      files.set(r, `${st.size}:${st.mtimeMs}`);
    }
  }
  return { files, truncated };
}

export function diffSnapshots(a: { files: Map<string, string>; truncated: boolean }, b: { files: Map<string, string>; truncated: boolean }) {
  const added: string[] = [];
  const changed: string[] = [];
  const removed: string[] = [];
  for (const [k, v] of b.files) {
    if (!a.files.has(k)) added.push(k);
    else if (a.files.get(k) !== v) changed.push(k);
  }
  for (const k of a.files.keys()) if (!b.files.has(k)) removed.push(k);
  const cut = (l: string[]) => l.sort().slice(0, LIST_CAP);
  return {
    added: cut(added), changed: cut(changed), removed: cut(removed),
    addedCount: added.length, changedCount: changed.length, removedCount: removed.length,
    truncated: a.truncated || b.truncated,
  };
}

// ---- git save (GitHubSync Step 1) ----------------------------------------------------------------------------------
// After a code turn that changed files, the BRIDGE commits them in the turn's folder, in its own process, after the turn's
// Claude Code has exited. The code turn never runs this and its sandbox is unchanged. No network: nothing is fetched or pushed.
// Every git call is hardened: no system or global config, no GIT_* from the bridge's environment, hooks pointed at a place
// that holds none, and the repo's own config is read first and refused if it holds any key outside a short list of inert
// ones (a code turn can write .git/config in a repo it made itself, or in full access).

/** Written as .gitignore when the bridge makes the repo and none exists; also the bridge's own excludes for every save. */
export const DEFAULT_GITIGNORE = ["node_modules", ".npm-cache", "dist", "build", ".env", ".env.*", "*.pem", "*.key", "*.p12", ".DS_Store"] as const;
export const GIT_TIMEOUT_MS = 20_000;
/** The limit for each git call of a folder's FIRST save (no commit and no ref at all yet): adding a big existing project takes long on Windows (42-49 s for 5 000 files on CI in one run; on Windows 22 the `git add --all` of 5 000 files was still running when the old 120 s limit killed it). Each call also stops at what is left of GIT_FIRST_SAVE_TOTAL_MS. A repo with any commit or ref always gets GIT_TIMEOUT_MS. */
export const GIT_FIRST_SAVE_TIMEOUT_MS = 240_000;
/** An index.lock older than this is reported as stale; younger, as another git at work. It is never deleted. */
export const GIT_LOCK_STALE_MS = 10 * 60_000;
/** Content larger than this is not read by the secret scan (its name still is). */
export const GIT_SCAN_MAX_BYTES = 1024 * 1024;
const GIT_LIST_CAP = 200;
const GIT_MESSAGE_FILES = 50;
/** Who commits when the page names nobody. The host app passes its own (`gitIdentity` on /v1/turn). */
export const GIT_DEFAULT_IDENTITY = { authorName: "App user", authorEmail: "noreply@bridge.invalid", committerName: "claude-code-bridge", committerEmail: "noreply@bridge.invalid" } as const;
export type GitIdentity = { authorName: string; authorEmail: string; committerName: string; committerEmail: string };

/** Keys a repo's own config may hold for the bridge to run git in it. Anything else (hooks, fsmonitor, filters, helpers, includes, worktree…) refuses the save. */
const GIT_CONFIG_ALLOWED = [
  /^core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|safecrlf|eol|quotepath|checkstat|trustctime)$/,
  /^extensions\.objectformat$/,
  /^remote\..+\.(url|pushurl|fetch|tagopt|prune)$/,
  /^branch\..+\.(remote|merge|rebase|pushremote)$/,
  /^submodule\..+\.(url|active|path|branch)$/,
  /^user\.(name|email)$/,
  /^init\.defaultbranch$/,
  /^pull\.(rebase|ff)$/,
  /^push\.(default|autosetupremote)$/,
  /^fetch\.prune$/,
  /^color\..+$/,
];

/** Config names (lower case) that make git start a program of the repo's own: a filter, a diff driver's command or textconv, a hooks folder, a file system monitor. Refused with GIT_PROGRAM_REASON. */
const GIT_PROGRAM_KEY = /^(?:filter\..+\.(?:clean|smudge|process)|diff\..+\.(?:command|textconv)|core\.(?:fsmonitor|hookspath))$/;
/** Why a save stops when the repo's config names a program (a filter, a diff command, a hooks folder or a file system monitor). */
const GIT_PROGRAM_REASON = "The project's .git/config asks git to run a program (a filter, a diff command, a hooks folder or a file system monitor), so nothing was saved. Remove it, then save again.";
/**
 * The only settings of the repo's own config that `git add` is given: data that changes how a file is read, never a program. `git add` runs in a private git dir (see makePrivateAddGitDir),
 * so a filter or an attributes file planted in the real .git after the bridge looked cannot be read by it. Anything with a name outside this list, includes and filters first, is never copied.
 * No line-end key (core.autocrlf, core.eol): every call says `-c core.autocrlf=false` itself (see gitHardenedArgs), so a copy would only be a second place that decides what the commit holds.
 */
const GIT_ADD_CONFIG_KEYS = new Set(["core.ignorecase", "core.precomposeunicode", "core.filemode", "core.symlinks"]);
/** What a copied value may look like: all of them are words or booleans, so nothing needs quoting and nothing can start a second line. */
const GIT_ADD_CONFIG_VALUE = /^[A-Za-z0-9._-]{1,32}$/;

/** A name folded for the secret-name rules: compatibility forms (fullwidth), accents and invisible marks removed, common Cyrillic look-alikes mapped, lower case. */
function foldName(s: string): string {
  const CYR: Record<string, string> = { "\u0430": "a", "\u0435": "e", "\u043e": "o", "\u0440": "p", "\u0441": "c", "\u0445": "x", "\u0455": "s", "\u0456": "i", "\u0458": "j", "\u0410": "a", "\u0415": "e", "\u041e": "o", "\u0420": "p", "\u0421": "c", "\u0425": "x", "\u0405": "s", "\u0406": "i" };
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "")
    .replace(/[\u0400-\u04ff]/g, (c) => CYR[c] ?? c)
    .toLowerCase();
}
/**
 * D-S3-4: the one value filter for the two unquoted password entries (D-S3-2 `.env` lines, D-S3-3 config files). It runs in code AFTER the match, never in
 * the regex, so the patterns stay linear (D-S2-2).
 * Why so strict (Kai's Q1, 2026-11-30): a flag keeps the WHOLE FILE out of history, with no chat message and no click. A false positive therefore drops a
 * file quietly, which costs more than a missed password the person can still see in their own file. So any value that reads like a reference, a placeholder
 * or plain prose is let through.
 * Declared gap G-3: a value under 16 characters with no digit and no symbol (`hunter`, `Required`) is let through, to keep i18n values such as
 * `password: Password` out. A real password of that shape is not caught.
 * The words: the placeholder words the quoted entries already skip (your, example, placeholder, dummy, redacted, todo, xxxx, a leading *) and the words a
 * password line carries as a label (changeme, change_me, change-me, password, xxx, ***). "change" alone is not used: it would also reject "exchange".
 * They match anywhere in the value, not only at its start as in the quoted entries, so the filter is stricter than they are.
 */
const SECRET_VALUE_PLACEHOLDERS = ["changeme", "change_me", "change-me", "password", "example", "placeholder", "your", "xxx", "***", "redacted", "dummy", "todo"];
function isRealSecretValue(v: string): boolean {
  if (/^[$<{%(\[!/~]/.test(v)) return false; // a reference, a tag, a template, a vault tag, a path
  if (v.includes("(") || v.includes("${") || v.includes("{{") || v.startsWith("ENC(")) return false; // a call, a template, an encrypted-config wrapper
  const low = v.toLowerCase();
  if (SECRET_VALUE_PLACEHOLDERS.some((w) => low.includes(w))) return false;
  if (low === "null" || low === "true" || low === "false") return false;
  if (v.length < 16 && !/[0-9]/.test(v) && !/[^A-Za-z0-9]/.test(v)) return false; // G-3
  return true;
}
/** A rule for an entry whose regex has the value in group 1: the match counts only when `isValue(group 1)` is true. `configOnly`: the entry runs only for a config file (D-S3-3). */
type SecretRule = { isValue: (v: string) => boolean; configOnly?: boolean };
/** D-S3-3: a config file by name (a folded base name): the one place an UNQUOTED `password: value` is read as a password. */
function isConfigFileName(base: string): boolean {
  return /\.(?:ya?ml|properties|ini|conf|cfg|toml)$/.test(base) || /^\.env(?:\..*)?$/.test(base);
}
/** The folded base name of a path: the one place scanForSecret and redactSecrets read a file name. */
function foldedBase(relPath: string): string {
  return foldName(relPath.split(/[\\/]/).pop() ?? relPath);
}
const globalCopies = new Map<RegExp, RegExp>();
/** The entry's global copy with the `d` flag (match indices), made once. */
function globalCopy(re: RegExp): RegExp {
  let g = globalCopies.get(re);
  if (!g) {
    g = new RegExp(re.source, `${re.flags.replace(/[gd]/g, "")}gd`);
    globalCopies.set(re, g);
  }
  return g;
}
/** Does this entry flag `text`? `inConfig`: the text is a config file's (or has no name, for redaction). A ruled entry checks every match, because a placeholder line may come before a real one. */
function entryFlags(re: RegExp, rule: SecretRule | undefined, text: string, inConfig: boolean): boolean {
  if (!rule) return re.test(text);
  if (rule.configOnly && !inConfig) return false;
  for (const m of text.matchAll(globalCopy(re))) if (rule.isValue(m[1] ?? "")) return true;
  return false;
}

/**
 * Gotcha (D-S2-2): this list runs on every file of up to 1 MiB and on the prompt and summary, on the event loop, so one slow pattern stalls every chat on the bridge.
 * A pattern is slow when the engine re-reads the same text from many start positions: an unlimited quantifier BEFORE a literal (`[\w-]*secret`), an unlimited
 * lookahead (`(?=[a-z]*\d)`), two quantifiers that can take the same characters (`\s*["']?\s*`), or an unlimited quantifier in a lookahead that backtracking re-runs.
 * Keep every pattern starting on a literal, every lookahead and look-back limited, and every pair of neighbouring quantifiers unable to match the same character.
 * The one exception: the two unquoted-password entries (D-S3-2, D-S3-3) start on `^` with the `m` flag, so a long name is read from the start of its own line only,
 * never from every position. They are timed in safeHistory.speed.test.mjs like the rest.
 * safeHistory.speed.test.mjs times every entry of this list against hostile input, so a new entry that is slow fails there.
 */
export const SECRET_CONTENT: [RegExp, string, SecretRule?][] = [
  [/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/, "a private key"],
  [/(?:AKIA|ASIA)[0-9A-Z]{16}/, "an AWS access key"],
  // D-S2-3: \s*["']?\s* backtracks quadratically on a run of spaces; (?:["']\s*)? matches the same text in linear time.
  [/aws_secret_access_key\s*(?:["']\s*)?[=:]\s*["']?[A-Za-z0-9/+]{40}/i, "an AWS secret key"],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/, "a GitHub token"],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/, "an API key (sk-)"],
  [/\b[sr]k_live_[A-Za-z0-9]{20,}/, "a Stripe live key"],
  [/\bAIza[0-9A-Za-z_-]{35}/, "a Google API key"],
  [/\bGOCSPX-[A-Za-z0-9_-]{20,}/, "a Google client secret"],
  [/\bxox[abposre]-[A-Za-z0-9-]{10,}/, "a Slack token"],
  [/_authToken\s*=\s*\S{8,}|\bnpm_[A-Za-z0-9]{36}\b/, "an npm token"],
  // Step 2 (S.SecretScan gap). Each needs a literal value and skips placeholders, because a flag keeps a whole file out of history.
  // A password as a quoted literal of 8+ characters: JSON, YAML, ini or code. `password = req.body.password` has no quote and passes.
  // No `[\w.-]{0,40}` before the keyword (D-S2-2): it cost 40 steps at every character of any long word (76 ms per 1 MB). The match now starts at "password", so a
  // name before it (db_password) stays in redacted text; that is the name, not the value. No catch is lost: the same text is flagged.
  [/(?:password|passwd)["']?\s*[:=]\s*["'](?!\s*(?:\$|<|\{|%|\[|\*|x{4}|(?:your|change|example|placeholder|dummy|redacted|todo)))[^"'\s]{8,}["']/i, "a password"],
  // A Slack incoming-webhook URL: the URL itself is the credential.
  [/https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/[A-Za-z0-9]{20,}/, "a Slack webhook URL"],
  // JWT_SECRET=, SESSION_SECRET=, client_secret:, X_API_KEY= and the like with a literal value of 16+ characters. Unquoted values must
  // hold a digit, so `secret: someIdentifierName` and `process.env.X` (a dot ends the value early) pass.
  // D-S2-2 (this one took 17 minutes on a 1 MB file of one letter). Three limits, each with its cost in catches:
  //  1. No `[\w-]*` before the keyword. It re-read the whole word from every start position (quadratic). The same files are flagged; the match starts at
  //     the keyword, so redacted text keeps the name before it (JWT_[redacted]). No fixture or test needs the name in the match.
  // D-S2-4: knowingly NOT caught: a bare (unquoted) value whose first digit comes after 64 characters, e.g. `JWT_SECRET=` + 65 letters + `1`. Why: the digit lookahead
  //     `(?=[...]{0,64}\d)` is limited, because an unlimited one is slow (D-S2-2, point 2 below). A quoted value has no such limit and is caught. Proof, in both directions:
  //     the "known loss, D-S2-4" cases in src/safeHistory.parity.qa.test.mjs (65 letters then a digit: not caught; the digit as the 65th character, and a quoted value: caught).
  //  2. The digit lookahead reads at most 64 characters: `(?=[...]{0,64}\d)`. Lost: a bare, unquoted value whose first digit comes after 64 characters (a quoted
  //     value has no such limit). No fixture has one; a random 64-character secret has no digit with probability ~1e-6. Why 64 and not 256: on `secret=` repeated
  //     ("=" is in the value class) every keyword reads the whole limit, and the cost is the limit times the keywords: 256 measured 65 ms per 1 MB (mark: 50), 128 33 ms, 64 17 ms.
  //  3. The placeholder check is moved in front of the spaces and takes them with `\s*(?:["']\s*)?`. It was `\s*` followed by `(?!["']?\s*...)`, and on `secret=` + a long run of
  //     spaces backtracking re-ran that lookahead from every space (quadratic). Same text matched, no catch lost.
  [/(?:secret|private_key|api_key|access_key|auth_key|encryption_key|signing_key)["']?\s*[:=](?!\s*(?:["']\s*)?(?:\$|<|\{|%|\[|\*|x{4}|(?:your|change|example|placeholder|dummy|redacted|todo)))\s*(?:"[ \t]*[^"\s]{16,}[ \t]*"|'[ \t]*[^'\s]{16,}[ \t]*'|(?=[A-Za-z0-9+/_=-]{0,64}\d)[A-Za-z0-9+/_=-]{16,})/i, "a secret value (JWT_SECRET and the like)"],
  // D-S3-1 (gap G-1): a QUOTED value padded with spaces or tabs inside the quotes (`CLIENT_SECRET="  abcd1234efgh5678ijkl  "`) is caught: the optional `[ \t]*` on each side.
  // Gap G-1: spaces INSIDE the value (`"abcd efgh ijkl mnop"`) are still not caught, because such a value reads like prose. Linear: `[ \t]` and `[^"\s]` share no character,
  // so each space is taken one way only.
  // D-S3-2: an unquoted `.env`-style line, `DB_PASSWORD=hunter2hunter2`, `export DB_PASSWORD=...`, `ENV DB_PASSWORD=...`.
  // No spaces around `=` (a `.env` file never has them), so `password = req.body.password` and lowercase keys cannot match. `_PWD`, not `PWD`: `OLDPWD=/Users/x` passes.
  // The key must END in the password word, so `DB_PASSWORD_FILE=/run/secrets/db` passes. The value goes through isRealSecretValue (D-S3-4, in code, so the regex stays linear).
  [/^(?:export[ \t]+|ENV[ \t]+)?[A-Z][A-Z0-9_]*(?:PASSWORD|PASSWD|_PWD|_PASS)=(\S{8,})[ \t]*$/m, "a password", { isValue: isRealSecretValue }],
  // D-S3-3 (gap G-2): an UNQUOTED `password: value` or `password=value`, in a config file only (.yml .yaml .properties .ini .conf .cfg .toml, .env and .env.*; see isConfigFileName).
  // Gap G-2: in any other file (.ts, .js, .py...) this entry does not run, so `password: process.env.PASSWORD` there is not read as a password. In code, an unquoted
  // value after `password:` is usually a type, a call or a reference, and a flag would drop the whole file (Q1). Same value filter as D-S3-2 (D-S3-4).
  [/^[ \t]*[\w.-]*pass(?:word|wd)[ \t]*[:=][ \t]*([^\s"'#]\S{7,})[ \t]*(?:#.*)?$/im, "a password", { isValue: isRealSecretValue, configOnly: true }],
];
/** A file name or content that looks like a secret: the reason, or null. `content` null = not read (too large). */
export function scanForSecret(relPath: string, content: Buffer | null): string | null {
  const base = foldedBase(relPath);
  if (/^\.env/.test(base)) return "an environment file (.env)";
  if (/^id_(?:rsa|dsa|ecdsa|ed25519)/.test(base)) return "an SSH key file (id_rsa)";
  if (/\.(?:pem|key)$/.test(base)) return "a key file (.pem or .key)";
  if (/\.(?:p12|pfx)$/.test(base)) return "a certificate store (.p12 or .pfx)";
  if (/^credentials.*\.json$/.test(base)) return "a credentials file";
  // A ruled entry reads a VALUE after a key (a line, a config file); in a file name it would only add odd matches, so the name check skips it.
  for (const [re, why, rule] of SECRET_CONTENT) if (!rule && re.test(relPath)) return `${why} in the file name`;
  if (content === null) return null;
  const inConfig = isConfigFileName(base);
  const texts = [content.toString("latin1")];
  // UTF-16 text: every other byte is zero. Read it with the zeros taken out as well.
  let zeros = 0;
  for (let i = 0; i < Math.min(content.length, 4096); i++) if (content[i] === 0) zeros++;
  if (zeros * 4 > Math.min(content.length, 4096)) texts.push(content.toString("latin1").replace(/\u0000/g, ""));
  for (const text of texts) for (const [re, why, rule] of SECRET_CONTENT) if (entryFlags(re, rule, text, inConfig)) return why;
  return null;
}

/** A path or a summary as one safe line of a commit message: control characters out, newline/tab/backslash written as \n \t \\, bidi controls out. */
function messageText(s: string, keepLine = false): string {
  let t = s.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
  if (!keepLine) t = t.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
  // eslint-disable-next-line no-control-regex
  return t.replace(/[\u0000-\u001f\u007f]/g, "");
}
/**
 * Every span of `text` that the content scanner would flag, replaced by [redacted]. A PEM key goes through its END line (or the end of the text).
 * `relPath`: the file the text came from, when it is a file's content. Then a config-only entry runs only for a config file name, as in scanForSecret.
 * Without it (a commit message, a prompt, a summary) every entry runs.
 */
export function redactSecrets(text: string, relPath?: string): string {
  const inConfig = relPath === undefined ? true : isConfigFileName(foldedBase(relPath));
  let t = text.replace(/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g, "[redacted]");
  // The same list as the file scan, as global copies: there is one scanner, not two.
  for (const [re, , rule] of SECRET_CONTENT) {
    if (!rule) {
      t = t.replace(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`), "[redacted]");
      continue;
    }
    // A ruled entry replaces only the value (group 1), so the key stays (`DB_PASSWORD=[redacted]`) and a placeholder line is left as it is.
    // Decision (F1): with no file name, a config-only entry runs too. Text with no file name may hold a password the person typed; over-redacting a commit message
    // costs nothing, while leaking one is permanent once pushed. With a file name, the entry follows the scan, so the two agree.
    if (rule.configOnly && !inConfig) continue;
    let out = "";
    let at = 0;
    for (const m of t.matchAll(globalCopy(re))) {
      const span = m.indices?.[1];
      if (!span || !rule.isValue(m[1] ?? "")) continue;
      out += t.slice(at, span[0]) + "[redacted]";
      at = span[1];
    }
    t = out + t.slice(at);
  }
  return t;
}
/** Cut at a word within `max` characters and mark the cut with "…" (`max` in all). A word longer than the room is cut hard. Never splits a surrogate pair. */
function cutOnWord(t: string, max: number): string {
  if (t.length <= max) return t;
  const sp = t.lastIndexOf(" ", max - 1);
  let cut = sp >= Math.floor(max * 0.56) ? t.slice(0, sp) : t.slice(0, max - 1);
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}
/**
 * Words after which a full stop never ends a sentence (e.g., i.e., etc., vs., cf.), in any case. N-S2-1.
 * Matched against the text before the stop, as a whole word (a letter or digit before it does not count).
 */
const NOT_A_SENTENCE_END = /(?:^|[^\p{L}\p{N}.])(?:e\.g|i\.e|etc|vs|cf)$/iu;
/** The first sentence of the first paragraph as one line: secrets out, whitespace squashed, control and bidi characters out, bullets and a trailing full stop dropped. A sentence ends at . ! or ? followed by a space and then an upper-case letter or a digit, or at the end of the text (N-S2-1: "e.g. a map" stays whole). */
function firstSentence(raw: string): string {
  const para = redactSecrets(raw.slice(0, 20_000)).split(/\r?\n[ \t]*\r?\n/).find((p) => p.trim() !== "") ?? "";
  const one = messageText(para.replace(/[\t\n\r\v\f]+/g, " "), true).replace(/\s+/g, " ").trim().replace(/^(?:[-*#>]+ )+/, "");
  const re = /[.!?](?=\s|$)/g;
  for (let m = re.exec(one); m; m = re.exec(one)) {
    if (one[m.index] === "." && NOT_A_SENTENCE_END.test(one.slice(0, m.index))) continue;
    const next = one.slice(m.index + 1).trimStart();
    if (next !== "" && !/^[\p{Lu}\p{Nd}]/u.test(next)) continue;
    return one.slice(0, m.index + (one[m.index] === "." ? 0 : 1)).trim();
  }
  return one;
}
// The lines GilbApp writes in front of the person's words (D-S2-1). Each form is copied from GilbApp src, which this unit never imports.
/** The project line. GilbApp src/components/agent/AgentChat.tsx:624 (projectContextLine: `[This chat's project: vault "…"` then optional ` · folder "…"`, ` · app folder "…"`, ` · turn: …`, ` · name "…"`, then `]`); a test line is AgentChat.timeLineAsk.test.tsx:99 and AgentChat.guardHold.test.tsx:163. One line, no inner "]" (GilbApp removes brackets from every field). */
const APP_PROJECT_LINE = /^\[This chat's project: vault "[^"\n]*"(?: · [^\n]*)?\]$/;
/** The Time line ask. GilbApp src/lib/timeLeft/timeLineAsk.ts:13-16 (TIME_LINE_ASK), with TIME_LINE_HEAD from src/lib/timeLeft/timeLine.ts:29 and TIME_VALUES from timeLine.ts:14, written out. */
const APP_TIME_LINE_ASK =
  "[Time line: while you work without needing me, put the line `[Time until I need you: <value>]` alone as the first line of your first message, " +
  "with <value> one of 1 min, 5 min, 10 min, 30 min, 1 hour, 3 hours, 5 hours +, your estimate for the whole run. Write it again when your estimate changes. " +
  "Leave it out of a message that asks me a question or ends the work. The app hides it and shows a bar (Kai-Zen.AskRules.TimeLeft).]";
/** The Focus line (Kai-Zen.FocusRules.Line). GilbApp src/lib/chatFocus/focusLine.ts:19-20 (KINDS) and :121 (LINE_RE), written by focusLine at :99. */
const APP_FOCUS_LINE = /^\[Focus: (?:Stakeholder|Business Value|Stakeholder Value|Product Value|Product Function|Solution|Other idea) "[^"\r\n]+"(?: · [^\s"[\]]+)?\]$/;
/**
 * The chat key line head. GilbApp src/lib/chatFocus/chatKeyLine.ts:11 (CHAT_KEY_LINE_HEAD); it must stay the same as that file. The line is `[This chat's key: <agent>|<chat id>]`.
 * This is a second reader of that line format (OneWay leftover); it moves to a shared unit later.
 */
const APP_CHAT_KEY_LINE_HEAD = "[This chat's key: ";
/**
 * The prompt without the lines GilbApp writes at its top: the project line, the Time line ask, the Focus line and the chat key line (in any order), and
 * the blank lines between and after them. A key line is any line that starts with the head and ends with "]", even when GilbApp would reject the key as malformed. It stops at the first line that is none of these; every line from there on stays. Any other
 * line in [...] is the person's own text and stays. With no app-written line at the top the prompt comes back unchanged.
 */
export function personWords(prompt: string): string {
  const lines = prompt.split("\n");
  let at = 0;
  let seen = false;
  while (at < lines.length) {
    const line = (lines[at] ?? "").replace(/\r$/, "");
    if (APP_PROJECT_LINE.test(line) || line === APP_TIME_LINE_ASK || APP_FOCUS_LINE.test(line) || (line.startsWith(APP_CHAT_KEY_LINE_HEAD) && line.endsWith("]"))) seen = true;
    else if (!(seen && line.trim() === "")) break;
    at += 1;
  }
  return seen ? lines.slice(at).join("\n") : prompt;
}
/** The subject of the save that runs before a turn, for changes made outside the chat. */
export const GIT_OUTSIDE_SUBJECT = "Changes made outside the chat";
/**
 * The commit message, built in code only (no AI call): a subject from the person's prompt and Claude's summary, a blank line, the
 * changed files (50 at most, then "+N more"), a blank line, and "Turn: <id>". The prompt part gets at most 28 characters when both
 * are there, so the summary (which says what changed) keeps the rest of the 72. With neither, the subject names the file count.
 * Secrets in the prompt, the summary or a path are replaced by [redacted] before anything is cut. The caller passes the message to
 * git on stdin (`commit-tree -F -`), never as an argument or a shell string.
 */
export function gitCommitMessage(summary: string, files: readonly { status: string; path: string }[], turnId: string | null, prompt = ""): string {
  const p = firstSentence(personWords(prompt));
  const s = firstSentence(summary);
  let subject: string;
  if (p && s) {
    const room = 72 - 3;
    const pp = cutOnWord(p, Math.min(p.length, 28));
    subject = cutOnWord(`${pp} - ${cutOnWord(s, Math.max(room - pp.length, 20))}`, 72);
  } else subject = cutOnWord(p || s, 72);
  subject = subject || `Update ${files.length} file${files.length === 1 ? "" : "s"}`;
  const listed = files.slice(0, GIT_MESSAGE_FILES).map((f) => `${f.status}\t${messageText(redactSecrets(f.path))}`);
  if (files.length > GIT_MESSAGE_FILES) listed.push(`+${files.length - GIT_MESSAGE_FILES} more`);
  const parts = [subject, ...(listed.length ? [listed.join("\n")] : []), ...(turnId ? [`Turn: ${messageText(turnId)}`] : [])];
  return `${parts.join("\n\n")}\n`;
}

/** The page's gitIdentity, checked: undefined (none sent), an identity, or an error sentence. */
export function readGitIdentity(raw: unknown): GitIdentity | undefined | { error: string } {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "gitIdentity must be an object." };
  const o = raw as Record<string, unknown>;
  const name = (v: unknown) => v === undefined || (typeof v === "string" && v.length >= 1 && v.length <= 100 && !/[\u0000-\u001f\u007f<>]/.test(v) && v.trim() === v);
  const mail = (v: unknown) => v === undefined || (typeof v === "string" && /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}$/.test(v));
  if (!name(o.authorName) || !name(o.committerName) || !mail(o.authorEmail) || !mail(o.committerEmail)) return { error: "gitIdentity has a name or an email that is not allowed." };
  return {
    authorName: (o.authorName as string | undefined) ?? GIT_DEFAULT_IDENTITY.authorName,
    authorEmail: (o.authorEmail as string | undefined) ?? GIT_DEFAULT_IDENTITY.authorEmail,
    committerName: (o.committerName as string | undefined) ?? GIT_DEFAULT_IDENTITY.committerName,
    committerEmail: (o.committerEmail as string | undefined) ?? GIT_DEFAULT_IDENTITY.committerEmail,
  };
}

export interface GitSaveOptions {
  /** The real path of the turn's folder (the project, or the code folder itself). */
  folder: string;
  summary: string;
  /** The person's own prompt for the turn (not the history preamble); the subject's first part. Unset: the subject comes from the summary alone. */
  prompt?: string | undefined;
  turnId: string;
  identity?: GitIdentity | undefined;
  /** The bridge's environment; every GIT_* in it is dropped. */
  env: NodeJS.ProcessEnv;
  /** A folder of the bridge's own (never inside a code folder): holds the excludes file and is git's working directory for config reads. */
  privateDir: string;
  platform?: NodeJS.Platform | undefined;
  gitBin?: string | undefined;
  /** Changes made outside the chat, saved before a turn: the subject is GIT_OUTSIDE_SUBJECT and there is no Turn line. */
  outside?: boolean | undefined;
  /** Subfolders (relative, `/`-separated) never saved here: projects whose own switch is off, for a save of the code folder itself. */
  exclude?: readonly string[] | undefined;
  /** Folders the git of this save is never taken from, besides `folder`: the code folder (every project is inside it). Entries of the PATH inside any of them are dropped (see findGitByName). Ignored when `gitBin` is given. */
  keepOutOfPath?: readonly string[] | undefined;
  /** TEST-ONLY: one limit for every git call, instead of GIT_TIMEOUT_MS / GIT_FIRST_SAVE_TIMEOUT_MS. */
  timeoutMs?: number | undefined;
  now?: (() => number) | undefined;
  /** TEST-ONLY: told the arguments and the time limit of each git call. */
  onGitRun?: ((args: readonly string[], timeoutMs: number) => void) | undefined;
  /** Every git process this save starts is added here while it runs and removed when it has exited, so the caller (close) can end them and wait. */
  children?: Set<ChildProcess> | undefined;
  /** TEST-ONLY: told when each phase of the save ends ("sweep", "status-add", "write-tree", "hash", "commit") with how long it took, in ms. Measures only; changes nothing. Also "adopt" (ms of moving the new objects in; it overlaps "commit"), "cleanup" (ms of the final cleanup) and "cleanup-tries" (the number of tries, in the ms place). */
  onPhase?: ((phase: string, ms: number) => void) | undefined;
  /** TEST-ONLY: told after each git call ends: how long it ran and how it ended (exit code or error code, signal, killed by the time limit). Measures only. */
  onGitDone?: ((args: readonly string[], r: { ms: number; code: number | string | null; signal: string | null; killed: boolean }) => void) | undefined;
  /** TEST-ONLY: the awaited wait between two tries of the final cleanup (default: a timer). A test passes one that returns at once. */
  cleanupWait?: ((ms: number) => Promise<void>) | undefined;
  /** One line for the bridge's log (startBridge passes its own). The cleanup says here, by file name and error code only, what it could not remove. Q1: also one line for each file the secret scan left out (the path and the entry's reason, never the matched text); the save goes on, it is no chat message. */
  log?: ((line: string) => void) | undefined;
  /** TEST-ONLY (D4c-fix R2): called once, after the branch check and before the branch's lock and write, so a test can move the branch there. Only a test passes it: the bridge's own calls never do, and nothing in a request or the environment reaches it. */
  beforeRefWrite?: (() => void | Promise<void>) | undefined;
  /** TEST-ONLY (B′): called with the object's path after the sweep has opened a hard-linked loose object and before it reads it, so a test can change the other file there. Only a test passes it: the bridge's own calls never do, and nothing in a request or the environment reaches it. */
  afterObjectOpen?: ((file: string) => void) | undefined;
  /** The idle wait, in ms, before the at-rest re-hash of the saved commit starts in the background (default GIT_REHASH_IDLE_MS). A test passes a short one. */
  rehashIdleMs?: number | undefined;
  /** The background re-hash after a save: on by default only when `children` is given (the bridge's own saves); true forces it, false turns it off. The tip is kept either way. */
  rehash?: boolean | undefined;
  /** TEST-ONLY: replaces what a save needs from Windows, so its win32 branches run on another system. The bridge's own calls never pass it. */
  testWin?: GitWinSeams | undefined;
}
/** TEST-ONLY (see GitSaveOptions.testWin). */
export interface GitWinSeams {
  /** Starts every git call of the save (instead of execFile). */
  execFile?: typeof execFile | undefined;
  /** Starts the streaming cat-file and the re-hash's git (instead of spawn). */
  spawn?: typeof spawn | undefined;
  /** taskkill.exe (the same shape as PlatformOpts.execFile). */
  taskkill?: PlatformOpts["execFile"] | undefined;
  /** Says whether the git is the real git.exe itself, and skips the look for it. */
  direct?: boolean | undefined;
  /** Resolves a path for the PATH filter and the real git's place check, and makes both follow the save's `platform` (a win32 save on another system names Windows paths that do not exist there). Default: realpathSync.native, and the system's own rules. */
  realpath?: ((p: string) => string) | undefined;
  /** How long taskkill, and then the wait for the exit, may each take (default 10 s). */
  endStepMs?: number | undefined;
  /** The re-hash's time cap (default GIT_REHASH_MAX_MS). */
  rehashMaxMs?: number | undefined;
  /** Told the limit each git call really gets (the smaller of its limit and what is left of the whole save). */
  onLimit?: ((args: readonly string[], ms: number) => void) | undefined;
}
export type GitSaveResult =
  | { ok: true; commit: string | null; files: string[]; skipped: { path: string; reason: string }[]; recovered?: string[]; healed?: string[] }
  | { ok: false; reason: string };

class GitRefused extends Error {}
/** A damaged object was replaced by a verified good copy (the bad file set aside): the save is run again once, not refused. `notes` say what was healed. */
class GitHealed extends Error {
  constructor(
    message: string,
    readonly notes: string[],
  ) {
    super(message);
  }
}

/**
 * What git reads as an empty config or attributes file. POSIX: /dev/null. Windows: Git for Windows cannot open `\\.\nul`
 * (os.devNull) as a file, so an empty file of the bridge's own, made empty again on each use.
 */
export function gitEmptyFile(privateDir: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "win32") return "/dev/null";
  fs.mkdirSync(privateDir, { recursive: true, mode: 0o700 });
  const f = path.join(privateDir, "empty");
  let size = -1;
  try {
    size = fs.lstatSync(f).isFile() ? fs.statSync(f).size : -1;
  } catch {
    /* not there yet */
  }
  if (size !== 0) {
    fs.rmSync(f, { recursive: true, force: true });
    fs.writeFileSync(f, "", { mode: 0o600 });
  }
  return f;
}

/**
 * A hooks path that cannot hold a hook, for core.hooksPath of every bridge git call (the save and the push: one helper, so both mean the same place).
 * POSIX: /dev/null. Windows: an empty folder of the bridge's own; `notEmpty` says something was put in it, and the caller then runs no git.
 */
function gitNoHooksPath(privateDir: string, platform: NodeJS.Platform = process.platform): { path: string; notEmpty: boolean } {
  if (platform !== "win32") return { path: "/dev/null", notEmpty: false };
  const dir = path.join(privateDir, "no-hooks");
  fs.mkdirSync(dir, { recursive: true });
  return { path: dir, notEmpty: fs.readdirSync(dir).length > 0 };
}

/** The environment of every bridge git call: the bridge's own minus every GIT_*, plus the hardening and the identity. */
export function gitHardenedEnv(env: NodeJS.ProcessEnv, identity: GitIdentity, nul = "/dev/null"): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!/^GIT_/i.test(k) && v !== undefined) out[k] = v;
  return {
    ...out,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: nul,
    GIT_ATTR_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_LITERAL_PATHSPECS: "1",
    GIT_OPTIONAL_LOCKS: "0",
    // A partial clone must not start a fetch (a child process) for a missing object: git 2.44 and newer read this; older ones are stopped by protocol.allow=never, and the proof of their end stays strict (see repoIsPartial).
    GIT_NO_LAZY_FETCH: "1",
    // A ref under refs/replace/ made by a turn would swap one object for another in every read of git (the bridge's scans included); no git call of the bridge honours one.
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_AUTHOR_NAME: identity.authorName,
    GIT_AUTHOR_EMAIL: identity.authorEmail,
    GIT_COMMITTER_NAME: identity.committerName,
    GIT_COMMITTER_EMAIL: identity.committerEmail,
    LC_ALL: "C",
  };
}

/** The `-c` overrides every bridge git call carries, before the subcommand. */
export function gitHardenedArgs(hooksPath: string, excludesFile: string, nul = "/dev/null"): string[] {
  return [
    `core.hooksPath=${hooksPath}`, "core.fsmonitor=false", "core.untrackedCache=false", "credential.helper=", "core.sshCommand=",
    "protocol.allow=never", `core.attributesFile=${nul}`, `core.excludesFile=${excludesFile}`, "commit.gpgSign=false", "tag.gpgSign=false",
    "gc.auto=0", "maintenance.auto=false", "core.pager=cat", "user.useConfigOnly=false", "advice.detachedHead=false", "diff.external=",
    "core.splitIndex=false", "index.threads=1", "core.logAllRefUpdates=false",
    // The save keeps the bytes of every file exactly: no line-end conversion on the way in (a person's own autocrlf must not reach it).
    "core.autocrlf=false", "core.safecrlf=false",
  ].flatMap((c) => ["-c", c]);
}

/** Codes a Windows file system gives while something (a scanner, a git that is ending) still holds a file; each is tried again for a short while. */
const FS_BUSY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
/** The most time one rename or delete of an object file is tried again (a pause, then a longer one, and so on). */
export const FS_BUSY_RETRY_MS = 1000;
const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Runs `op`; on EPERM, EACCES or EBUSY tries again with a growing pause for at most `totalMs` in all, then throws what the last try threw. `giveUp(error)` true after a failed try: thrown at once, no pause. */
export function retryWhileBusy<T>(op: () => T, totalMs: number = FS_BUSY_RETRY_MS, giveUp?: (e: unknown) => boolean): T {
  const end = Date.now() + totalMs;
  for (let pause = 10; ; pause = Math.min(pause * 2, 200)) {
    try {
      return op();
    } catch (e) {
      if (!FS_BUSY_CODES.has(String((e as ErrLike).code)) || giveUp?.(e) || Date.now() + pause > end) throw e;
      sleepSync(pause);
    }
  }
}
/** Makes a plain file the bridge may move or delete writable (Windows keeps git's 0444 objects read-only). Only a file with a link count of 1: a hard link's mode is the OUTSIDE file's, never changed. */
function makeMovable(file: string): void {
  try {
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (st && st.isFile() && st.nlink === 1 && (st.mode & 0o200) === 0) fs.chmodSync(file, 0o666);
  } catch {
    /* the rename or delete says what is wrong */
  }
}
/** Renames an object file (or a pack file) the way Windows allows it: the file and a read-only target are made writable first, and a busy answer is tried again for up to FS_BUSY_RETRY_MS. */
export function moveObjectFile(from: string, to: string): void {
  makeMovable(from);
  makeMovable(to);
  retryWhileBusy(() => fs.renameSync(from, to));
}
/** Deletes one name (an object's, a temp file); same order as moveObjectFile. Nothing there is not an error. */
export function removeObjectFile(file: string): void {
  makeMovable(file);
  retryWhileBusy(() => fs.rmSync(file, { force: true }));
}

/** The words that tell a person the one good copy of an object is in a temp file; the refusal in settleBad finds the kept case by them in the problem's reason. */
const KEPT_NOTE = "do not run git gc or prune";
/** The object's good bytes were taken off its name and could not be put back: they are kept in `tmp`, the last copy this repo has. */
class KeptObjectError extends Error {
  constructor(readonly tmp: string) {
    super(`the last copy is kept in ${tmp}`);
  }
}
/**
 * Puts the file `tmp` on the name `to`. On Windows a rename onto a read-only name of link count above 1 is refused for good: MEASURED on CI, it gives EPERM (node 20.20.2 and 22.23.5, 2026-12-02,
 * head a1114155; before this the retries took 910 ms every time), so that one refusal ends the retry at once. EACCES is treated the same but was never measured. EBUSY (something holds the file)
 * and every other answer are still tried again: on a real Windows a scanner could make one EBUSY wait happen, which is accepted (no further retry is added). Then the name is deleted and the
 * file moved on. If the second move fails after the delete, `tmp` holds the only copy of the bytes in this repo: it is hard-linked onto the name (a link is atomic, a copy
 * is not), and only if that fails too is it kept and KeptObjectError thrown. Where the delete itself fails, nothing was lost and that error is thrown (the caller removes `tmp`).
 * `fallbackCodes`: only these errors of the first rename lead to the delete (all, when absent). Returns true when `tmp` stays as a second name of the file.
 */
function replaceObjectFile(tmp: string, to: string, platform: string = process.platform, fallbackCodes?: readonly string[]): boolean {
  makeMovable(tmp);
  makeMovable(to);
  const readOnlyLinkRefused = (e: unknown): boolean => {
    if (platform !== "win32" || !["EPERM", "EACCES"].includes(String((e as ErrLike).code))) return false;
    try {
      const st = fs.lstatSync(to, { throwIfNoEntry: false });
      return !!st && st.isFile() && st.nlink > 1 && (st.mode & 0o222) === 0;
    } catch {
      return false;
    }
  };
  try {
    retryWhileBusy(() => fs.renameSync(tmp, to), FS_BUSY_RETRY_MS, readOnlyLinkRefused);
    return false;
  } catch (e) {
    if (fallbackCodes && !fallbackCodes.includes(String((e as ErrLike).code))) throw e;
  }
  try {
    removeObjectFile(to);
  } catch (e) {
    if ((e as ErrLike).code !== "ENOENT") throw e; // not existsSync: on Windows a name whose delete is pending can still look there
  }
  try {
    moveObjectFile(tmp, to);
    return false;
  } catch {
    try {
      fs.linkSync(tmp, to);
    } catch {
      throw new KeptObjectError(tmp);
    }
  }
  try {
    fs.rmSync(tmp, { force: true });
    return false;
  } catch {
    return true; // the name is good; the next sweep sees link count 2 and re-owns it
  }
}

const isInside = (folder: string, p: string) => p === folder || p.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);

/**
 * Where git's own data for `folder` is: its .git folder. Null: no repo yet. Any other `.git` (a link, a file, a `gitdir:` pointer, wherever it points) is refused before git runs.
 * A pointer's path is checked by its text first (no file system call for a path outside, so a network path is never opened), then
 * each step down from the folder is checked with lstat (no link on the way).
 */
function gitDirOf(folder: string): string | null {
  const dotGit = path.join(folder, ".git");
  let st: fs.Stats;
  try {
    st = fs.lstatSync(dotGit);
  } catch {
    return null;
  }
  if (st.isSymbolicLink()) throw new GitRefused("The project's .git is a link, so the bridge does not save there.");
  if (st.isDirectory()) return dotGit;
  if (!st.isFile() || st.size > 4096) throw new GitRefused("The project's .git is not a folder the bridge can use.");
  const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, "utf8"));
  if (!m) throw new GitRefused("The project's .git file names no repo.");
  const raw = m[1]!;
  if (/^(?:\\\\|\/\/)/.test(raw) || raw.includes("\0")) throw new GitRefused("The project's .git file names a network or device path, so the bridge does not save there.");
  const target = path.resolve(folder, raw);
  if (!isInside(folder, target) || target === folder) throw new GitRefused("The project's .git file names a repo outside the project folder, so the bridge does not save there.");
  let cur = folder;
  for (const seg of path.relative(folder, target).split(path.sep)) {
    cur = path.join(cur, seg);
    let s2: fs.Stats;
    try {
      s2 = fs.lstatSync(cur);
    } catch {
      throw new GitRefused("The project's .git file names a repo that does not exist.");
    }
    if (s2.isSymbolicLink()) throw new GitRefused("The project's .git file names a repo through a link, so the bridge does not save there.");
    if (!s2.isDirectory()) throw new GitRefused("The project's .git file names something that is not a folder.");
  }
  // Why refused and not used: a git folder inside the project is a folder `git add --all` stages (its objects, index and the save's own work folder), so every save would commit the repo's own files.
  throw new GitRefused("The git folder is inside the project but is not .git. Move it to .git, then save again.");
}

/** The whole save (every git call together) stops after this: 60 s for a repo with history, 300 s for a first save. */
export const GIT_SAVE_TOTAL_MS = 60_000;
export const GIT_FIRST_SAVE_TOTAL_MS = 300_000;

/**
 * Each git call the bridge runs is written down first (pid, start, limit) in the bridge's own folder, and removed when it ends; while
 * a call that takes git's index lock runs, the bridge watches for that lock and adds its exact identity (device, inode, birth time).
 * The bridge's own ref write records its lock the same way. A call that never ended (the bridge and its git were killed: a crash, a
 * power cut, a service stop) leaves that record. A lock is removed ONLY when the record names that very file (same device and
 * inode, and birth time where the system has one) and the recorded process is gone. Any other lock is reported and left alone.
 */
/** A lock the bridge saw its own git (or its own ref write) make: where, and which file exactly (device, inode, birth time). */
interface GitLockSeen { rel: string; dev: string; ino: string; birth: number; mtime?: number }
/** `directGit`: the pid is the real git's own, so its end proves git is gone. On win32 a pid without it may be a starter's (see GitExe) and proves nothing. */
interface GitCallRecord { pid: number; start: number; limit: number; gitDir: string; directGit?: boolean; locks?: GitLockSeen[]; takesIndexLock?: boolean; lockRel?: string; expect?: string; tmp?: string; idxSrc?: GitLockSeen }
/** A call record, written whole or not at all (a kill mid-write must not leave half a record). */
function writeCallRecord(file: string, rec: GitCallRecord): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
/** The bridge's own temporary ref file at the top of .git (made, linked to the ref lock, removed). */
const OWN_REF_TMP = /^gilb-bridge-ref-\d+-[0-9a-f]{8}\.tmp$/;
/** A killed index-locking call whose lock was not yet noted: its lock is still taken as its own if it was BORN this soon after the call began. */
export const GIT_LOCK_UNNOTED_MS = 1000; // was 250: a slow runner (macOS CI) started git more than 250 ms after the call began
const lockIdentity = (gitDir: string, rel: string): GitLockSeen | null => {
  try {
    // bigint: a Windows file id is 64 bits and would lose its low bits as a number.
    const st = fs.lstatSync(path.join(gitDir, rel), { bigint: true });
    return st.isFile() ? { rel, dev: String(st.dev), ino: String(st.ino), birth: st.birthtimeMs > 0n ? Number(st.birthtimeMs) : 0, mtime: Number(st.mtimeMs) } : null;
  } catch {
    return null;
  }
};
const gitCallFile = (privateDir: string, gitDir: string) => path.join(privateDir, "calls", `${crypto.createHash("sha256").update(gitDir).digest("hex").slice(0, 32)}.json`);
function pidGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return (e as ErrLike).code === "ESRCH";
  }
}
/** The lock files of a repo (index.lock, HEAD.lock, refs/**.lock, packed-refs.lock …), as paths under the git folder. */
function gitLockFiles(gitDir: string): string[] {
  const out: string[] = [];
  const stack = [""];
  while (stack.length > 0) {
    const rel = stack.pop()!;
    let names: string[] = [];
    try {
      names = fs.readdirSync(rel ? path.join(gitDir, rel) : gitDir);
    } catch {
      continue;
    }
    for (const n of names) {
      const r = rel ? `${rel}/${n}` : n;
      if (r === "objects" || r === "hooks" || r === "logs") continue;
      // A name of this process's own quarantine that a save left in place because its git is not proven gone (liveTemps): the lock there is the quarantine index's, which no other save's git uses, so it must not turn a later save into "busy".
      if (liveTemps.has(path.join(gitDir, r))) continue;
      let st: fs.Stats;
      try {
        st = fs.lstatSync(path.join(gitDir, r));
      } catch {
        continue;
      }
      if (st.isDirectory()) stack.push(r);
      else if (st.isFile() && n.endsWith(".lock")) out.push(r);
    }
  }
  return out;
}

/** Most entries the bridge looks at in a repo's git folder before it gives up (and saves nothing). */
export const GIT_DIR_SCAN_MAX = 1_000_000;
/**
 * Every entry of the git folder, with lstat, after the turn's processes are gone: git follows a link when it writes a file
 * (COMMIT_EDITMSG, logs, refs, objects), so ANY link, junction, pipe or device, and any hard-linked file outside objects/, refuses
 * the save. hooks/ is not looked into: the bridge's git never reads or writes it (hooks are off), nor the files inside each
 * objects/xx folder (see below). Returns `objects` > 0 when the repo holds any object.
 */
export function scanGitDir(gitDir: string, max = GIT_DIR_SCAN_MAX): { objects: number } {
  let seen = 0;
  let objects = 0;
  const stack = [""];
  while (stack.length > 0) {
    const rel = stack.pop()!;
    let names: string[];
    try {
      names = fs.readdirSync(rel ? path.join(gitDir, rel) : gitDir);
    } catch {
      throw new GitRefused(`The repo's .git/${rel} could not be read, so nothing was saved.`);
    }
    for (const name of names) {
      const r = rel ? `${rel}/${name}` : name;
      if (r === "hooks") continue;
      if (++seen > max) throw new GitRefused("The repo's .git folder has too many entries to check, so nothing was saved.");
      let st: fs.Stats;
      try {
        st = fs.lstatSync(path.join(gitDir, r));
      } catch {
        continue; // gone while looking (nothing of the turn runs now; git's own lock files come and go)
      }
      if (st.isSymbolicLink()) throw new GitRefused(`The repo has a link at .git/${r.slice(0, 120)}, so the bridge does not save there.`);
      if (st.isDirectory()) {
        // A loose-object folder (objects/xx) is checked itself (a link there would send new objects elsewhere), but its files are
        // not: git never opens an existing object for writing (a new one is a temp file renamed in), and a repo can hold tens of
        // thousands of them (on Windows each look is slow). Whether it holds any is all that is counted.
        if (/^objects\/[0-9a-f]{2}$/.test(r)) {
          if (objects === 0) {
            try {
              if (fs.readdirSync(path.join(gitDir, r)).length > 0) objects++;
            } catch {
              /* gone */
            }
          }
          continue;
        }
        // Only the folder's CONTENT is skipped, never the name's own check above: a name a running save of THIS process made and has not finished removing (liveTemps) is its quarantine folder, which holds hard links of the adopted objects, so while a refused delete leaves it there, walking into it would take those for planted hard links and turn a made commit into a refusal. A link or a file planted at that name is still refused as at any other.
        if (liveTemps.has(path.join(gitDir, r))) continue;
        stack.push(r);
        continue;
      }
      if (!st.isFile()) throw new GitRefused(`The repo has something that is not a plain file at .git/${r.slice(0, 120)}, so the bridge does not save there.`);
      const inObjects = r.startsWith("objects/");
      if (st.nlink > 1 && !inObjects) {
        // A folder of the bridge's own that an earlier save could not delete holds hard links of the objects it adopted: the way out is to delete that file, so the whole path is named.
        if (OWN_QUARANTINE.test(r.split("/")[0]!)) throw new GitRefused(`The repo has a hard-linked file at ${path.join(gitDir, r)}, left by an earlier save of the bridge that could not delete it. Delete this file, then save again.`);
        throw new GitRefused(`The repo has a hard-linked file at .git/${r.slice(0, 120)}, so the bridge does not save there.`);
      }
      if (inObjects && !r.startsWith("objects/info/") && !(r.startsWith("objects/pack/") && !r.endsWith(".pack"))) objects++;
    }
  }
  return { objects };
}

/** Refuses a repo whose layout points elsewhere. */
function checkGitDirLayout(gitDir: string): void {
  if (fs.existsSync(path.join(gitDir, "commondir"))) throw new GitRefused("The repo shares its data with another repo (commondir), so the bridge does not save there.");
  if (fs.existsSync(path.join(gitDir, "objects", "info", "alternates"))) throw new GitRefused("The repo borrows objects from elsewhere (alternates), so the bridge does not save there.");
  if (fs.existsSync(path.join(gitDir, "config.worktree"))) throw new GitRefused("The repo has a config.worktree file, so the bridge does not save there.");
}

/** git's version per git binary, asked once per process (each extra git start costs ~50-100 ms on Windows). */
const gitVersionCache = new Map<string, [number, number] | null>();
/** The empty tree's id in a SHA-1 and a SHA-256 repo: if its loose object is there, it need not be written again. */
const EMPTY_TREES = ["4b825dc642cb6eb9a060e54bf8d69288fbee4904", "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321"];
/** A branch the bridge will write: refs/heads/ then plain parts (letters, digits, . _ -; not starting with . or -, not ending in . or .lock, no Windows device name). */
function branchRefOk(ref: string): boolean {
  if (!ref.startsWith("refs/heads/") || ref.length > 200) return false;
  return ref.slice("refs/heads/".length).split("/").every((seg) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(seg) && !seg.endsWith(".") && !seg.endsWith(".lock") && !seg.includes("..") && !WIN_RESERVED.test(seg));
}
/** The commit a branch (or HEAD itself, when detached) names, read from the files: the loose ref, else packed-refs. Null: none yet. */
function readRefTip(gitDir: string, refRel: string): string | null {
  const file = path.join(gitDir, ...refRel.split("/"));
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (st) {
    if (!st.isFile()) throw new GitRefused(`.git/${refRel} is not a plain file, so nothing was saved.`);
    const t = fs.readFileSync(file, "latin1").trim();
    if (refRel !== "HEAD" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(t)) return t;
    if (refRel === "HEAD") {
      const m = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.exec(t);
      if (m) return m[0];
    }
    throw new GitRefused(`.git/${refRel} does not hold a commit id (a symbolic or damaged ref), so nothing was saved.`);
  }
  const packed = path.join(gitDir, "packed-refs");
  if (refRel === "HEAD" || !fs.existsSync(packed)) return null;
  for (const line of fs.readFileSync(packed, "latin1").split("\n")) {
    const m = /^([0-9a-f]{40}(?:[0-9a-f]{24})?) (.+)$/.exec(line.trim());
    if (m && m[2] === refRel) return m[1]!;
  }
  return null;
}

/** The most a repo's config or config.worktree may hold: git reads it whole and a turn could make it print hundreds of times its size (`--list --name-only`). */
export const GIT_CONFIG_MAX_BYTES = 1048576;
/**
 * Why a save must not let git read this repo's config files, or null. Only lstat: a pipe is never opened here (opening one for reading blocks until a writer comes),
 * and a link is never followed.
 */
function configFileProblem(gitDir: string): string | null {
  for (const name of ["config", "config.worktree"]) {
    let st: fs.Stats;
    try {
      st = fs.lstatSync(path.join(gitDir, name));
    } catch (e) {
      if ((e as ErrLike)?.code === "ENOENT") continue;
      return `The repo's .git/${name} could not be checked, so the bridge does not save there.`;
    }
    if (!st.isFile()) return `The repo's .git/${name} is not a plain file, so the bridge does not save there.`;
    if (st.size > GIT_CONFIG_MAX_BYTES) return `The repo's .git/${name} is larger than 1 MiB, so the bridge does not save there.`;
  }
  return null;
}
/**
 * The bytes of .git/config. The check above can be a moment old (a process of the turn that outlived it could swap a pipe in), and readFileSync on a pipe blocks the
 * whole event loop, so the file is opened without blocking and without following a link, and what was opened must be a plain file of the allowed size.
 */
function readConfigFile(gitDir: string): Buffer {
  const fd = fs.openSync(path.join(gitDir, "config"), fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0) | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > GIT_CONFIG_MAX_BYTES) throw Object.assign(new Error("not a plain config file of an allowed size"), { code: "EINVAL" });
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** The most directory entries the bridge looks at while it searches the work tree for nested repos; more than this refuses the save (fails closed) rather than guess. */
const NESTED_WALK_MAX_ENTRIES = 5_000_000;
/** Why a nested repo's changes are not in the save. */
const NESTED_OWN_GIT = "has its own git folder; its changes were not saved.";
const NESTED_WAS_LINK = "was saved as a nested repository before; its changes were not saved.";

/**
 * Whether a directory entry's name is the name of a git folder as the disk reads it: `.git` in any letter case; on darwin and win32 also with the marks git's HFS and NTFS rules
 * ignore (see foldName); on win32 also with trailing dots and spaces and as the short name `git~1`. `key` is the name's bytes as a latin1 string.
 */
function isDotGitName(key: string, platform: string): boolean {
  const name = Buffer.from(key, "latin1").toString("utf8");
  let n = platform === "darwin" || platform === "win32" ? foldName(name) : name.toLowerCase();
  if (platform === "win32") {
    n = n.replace(/[. ]+$/, "");
    if (n === "git~1") return true;
  }
  return n === ".git";
}

/** The bytes of a "/"-joined latin1 key as a path the file system takes (a Buffer: a name that is not UTF-8 stays itself). */
function keyPath(folder: string, key: string): Buffer {
  const b = Buffer.from(key, "latin1");
  if (path.sep !== "/") for (let i = 0; i < b.length; i++) if (b[i] === 0x2f) b[i] = path.sep.charCodeAt(0);
  return key === "" ? Buffer.from(folder) : Buffer.concat([Buffer.from(folder), Buffer.from(path.sep), b]);
}

type DirNames = { name: string; kind: "dir" | "plain" | "special" }[];
/** The entries of one folder of the work tree (lstat only: a link is a link, never followed), or an empty list when it cannot be read: git cannot read it either. */
async function readWorkDir(folder: string, key: string): Promise<DirNames> {
  try {
    const entries = (await fs.promises.readdir(keyPath(folder, key), { withFileTypes: true, encoding: "buffer" } as never)) as unknown as { name: Buffer; isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean }[];
    return entries.map((e) => ({ name: e.name.toString("latin1"), kind: e.isDirectory() ? ("dir" as const) : e.isFile() || e.isSymbolicLink() ? ("plain" as const) : ("special" as const) }));
  } catch {
    return [];
  }
}

/**
 * Every nested repo of the work tree, as "/"-joined latin1 names: a folder below the top that holds an entry named `.git` (a folder, a file or a link; see isDotGitName), and a
 * top-level entry named so other than `.git` itself. Nothing under such a folder is read: its own files are never looked at. The walk is the bridge's own (lstat only, no link followed,
 * every folder looked into, node_modules and ignored folders too), never a git command: git compares the work tree with the index and starts a process inside a nested repo to do it.
 * More than NESTED_WALK_MAX_ENTRIES entries, or no time left, refuses the save.
 */
async function findNestedRepos(folder: string, platform: string, timeLeft: () => number): Promise<Set<string>> {
  const found = new Set<string>();
  const stack = [""];
  let seen = 0;
  while (stack.length > 0) {
    const rel = stack.pop()!;
    const entries = await readWorkDir(folder, rel);
    seen += entries.length;
    if (seen > NESTED_WALK_MAX_ENTRIES) throw new GitRefused("The project has too many files for the bridge to look for nested git repos in, so nothing was saved.");
    if (timeLeft() <= 0) throw new GitRefused("The save ran out of time while it looked for nested git repos, so nothing was saved.");
    const gitNamed = entries.filter((e) => isDotGitName(e.name, platform) && !(rel === "" && e.name === ".git"));
    if (rel === "") for (const e of gitNamed) found.add(e.name);
    else if (gitNamed.length > 0) {
      found.add(rel);
      continue;
    }
    for (const e of entries) if (e.kind === "dir" && !isDotGitName(e.name, platform)) stack.push(rel === "" ? e.name : `${rel}/${e.name}`);
  }
  return found;
}

/** One git call of the save (see saveOnce's `run`). */
type GitRun = (args: string[], input?: string | Buffer, real?: boolean | "private" | NodeJS.ProcessEnv, okCodes?: readonly number[], withoutEnv?: readonly string[]) => Promise<Buffer>;

/**
 * What the save does about nested repos (a gitlink in the last commit or in the index, or a folder with its own `.git`): it leaves them out, and says so. `list` is what `git add` is
 * given instead of `.` (NUL-separated names, relative, "/"-joined, latin1 keys), or null when there is no nested repo and `add --all -- .` is as it was.
 * WHY a list and not `.`: `git add --all` compares every gitlink of the index with its folder, and that starts `git status` inside the nested repo, which reads that repo's own config
 * and info/attributes and runs a filter named there (a turn with full access can write them). A name that is not on the list is never looked at.
 * The list starts from the top-level names (work tree and index), takes a folder whole when nothing nested is under it, and goes down into it when something is. A name that the ignore
 * rules cover (`.gitignore`, info/exclude and the folders this save leaves out) is not in the list `add --all` is given: it refuses a listed name that is ignored. A tracked one among them has its
 * changes and removals saved by a second call, `add --update`, as `add --all -- .` saves them.
 * Existing gitlinks keep the commit HEAD has for them (`update-index --index-info`, no look at the nested repo); one whose folder is gone is removed from the index.
 */
async function planNestedRepos(a: { folder: string; platform: string; run: GitRun; tip: string | null; timeLeft: () => number }): Promise<{ list: Buffer[] | null; update: Buffer[]; notes: { key: string; reason: string }[] }> {
  const { folder, run } = a;
  const indexRows = (await run(["ls-files", "--stage", "-z"])).toString("latin1").split("\0");
  const indexPaths: string[] = [];
  const links = new Map<string, string>();
  const inIndex = new Set<string>();
  for (const row of indexRows) {
    const m = /^(\d+) ([0-9a-f]+) \d\t([\s\S]*)$/.exec(row);
    if (!m) continue;
    indexPaths.push(m[3]!);
    if (m[1] === "160000") {
      links.set(m[3]!, m[2]!);
      inIndex.add(m[3]!);
    }
  }
  const headLinks = new Map<string, string>();
  if (a.tip) {
    for (const row of (await run(["ls-tree", "-r", "-z", a.tip])).toString("latin1").split("\0")) {
      const m = /^160000 commit ([0-9a-f]+)\t([\s\S]*)$/.exec(row);
      if (m) headLinks.set(m[2]!, m[1]!);
    }
  }
  const found = await findNestedRepos(folder, a.platform, a.timeLeft);
  const nested = new Set<string>([...found, ...links.keys(), ...headLinks.keys()]);
  if (nested.size === 0) return { list: null, update: [], notes: [] };

  // Existing gitlinks: HEAD's commit stays; a folder that is gone is a removal.
  const restore: Buffer[] = [];
  const gone: Buffer[] = [];
  for (const l of new Set([...links.keys(), ...headLinks.keys()])) {
    const there = await fs.promises.lstat(keyPath(folder, l)).then(() => true, () => false);
    const sha = headLinks.get(l);
    if (!there) {
      if (inIndex.has(l)) gone.push(Buffer.concat([Buffer.from(l, "latin1"), Buffer.from([0])]));
    } else if (sha) restore.push(Buffer.concat([Buffer.from(`160000 ${sha}\t${l}`, "latin1"), Buffer.from([0])]));
  }
  if (restore.length > 0) await run(["update-index", "-z", "--index-info"], Buffer.concat(restore), "private");
  if (gone.length > 0) await run(["rm", "--cached", "--quiet", "--ignore-unmatch", "--pathspec-from-file=-", "--pathspec-file-nul"], Buffer.concat(gone), "private");

  // The names of each folder the list goes down into: the top, and every folder above a nested path.
  const above = new Set<string>([""]);
  for (const n of nested) for (let i = n.lastIndexOf("/"); i > 0; i = n.lastIndexOf("/", i - 1)) above.add(n.slice(0, i));
  const kids = new Map<string, Set<string>>();
  for (const p of indexPaths) {
    let dir = "";
    for (const name of p.split("/")) {
      if (!above.has(dir)) break;
      let k = kids.get(dir);
      if (!k) kids.set(dir, (k = new Set()));
      k.add(name);
      dir = dir === "" ? name : `${dir}/${name}`;
    }
  }
  const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
  const baseOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);
  const names: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const tracked = kids.get(dir) ?? new Set<string>();
    const disk = new Map((await readWorkDir(folder, dir)).map((e) => [e.name, e.kind] as const));
    for (const name of new Set([...disk.keys(), ...tracked])) {
      const p = dir === "" ? name : `${dir}/${name}`;
      if (dir === "" && name === ".git") continue;
      if (nested.has(p)) continue;
      if (above.has(p)) {
        await walk(p);
        continue;
      }
      // A socket or a pipe that is not tracked: `add --all -- .` skips it without a word, and a listed one is an error.
      if (disk.get(name) === "special" && !tracked.has(name)) continue;
      names.push(p);
    }
  };
  await walk("");
  const toldIgnored = [...names, ...[...found].filter((f) => !links.has(f) && !headLinks.has(f))];
  const ignored = new Set<string>();
  if (toldIgnored.length > 0) {
    // --no-index: without it a folder that holds tracked files is never reported, and `add` still refuses it by name. check-ignore takes no `literal` pathspec magic (GIT_LITERAL_PATHSPECS makes it die), so the variable is left out of this one call and a name that starts with `:` (a magic prefix) goes in as `./<name>`.
    const given = (n: string) => (n.startsWith(":") ? `./${n}` : n);
    const out = await run(["check-ignore", "-z", "--stdin", "--no-index"], Buffer.concat(toldIgnored.map((n) => Buffer.concat([Buffer.from(given(n), "latin1"), Buffer.from([0])]))), "private", [1], ["GIT_LITERAL_PATHSPECS"]);
    const back = new Map(toldIgnored.map((n) => [given(n), n] as const));
    for (const x of out.toString("latin1").split("\0")) if (x) ignored.add(back.get(x) ?? x);
  }
  const nul = (n: string) => Buffer.concat([Buffer.from(n, "latin1"), Buffer.from([0])]);
  // A tracked name the rules cover: `add --all` refuses it by name (a file inside a covered folder too), so its changes and removals are staged by `add --update`, which looks at tracked files only.
  const list: Buffer[] = [];
  const update: Buffer[] = [];
  for (const n of names) {
    if (!ignored.has(n)) list.push(nul(n));
    else if (kids.get(dirOf(n))?.has(baseOf(n))) update.push(nul(n));
  }
  const notes: { key: string; reason: string }[] = [];
  for (const n of nested) {
    if (ignored.has(n)) continue;
    if (!found.has(n) && !(await fs.promises.lstat(keyPath(folder, n)).then(() => true, () => false))) continue;
    notes.push({ key: n, reason: found.has(n) ? NESTED_OWN_GIT : NESTED_WAS_LINK });
  }
  return { list, update, notes: notes.sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0)) };
}

/**
 * Makes the private git dir `git add` runs in (the folder `dir` must not exist yet): a `config` built from scratch, the repo's HEAD, its info/exclude, and the empty `objects` and `refs`
 * folders git wants to see in a git dir. WHY: git reads the config and info/attributes of the git dir it is started with, at its start, and anything that can write the real .git (a
 * second process, a turn that is not over) can put a filter there after the bridge looked and before git reads it. Here the bridge writes every file git will read: no `info/attributes`, and
 * a config of data-only keys (GIT_ADD_CONFIG_KEYS, with the object format the real repo has, so a SHA-256 index is read as one). The objects and the index come from the quarantine (the
 * caller's GIT_OBJECT_DIRECTORY, GIT_ALTERNATE_OBJECT_DIRECTORIES and GIT_INDEX_FILE).
 * @param head The text of HEAD, already checked: `ref: refs/heads/<branch>` or a commit id.
 * @param listed The names and values of the real config, from `git config --list`, already held to the allowlist of the repo's own keys.
 */
function makePrivateAddGitDir(dir: string, gitDir: string, algo: "sha1" | "sha256", head: string, listed: readonly { name: string; value: string | null }[]): void {
  const lines = ["[core]", `\trepositoryformatversion = ${algo === "sha256" ? 1 : 0}`];
  for (const e of listed) {
    const name = e.name.toLowerCase();
    if (!GIT_ADD_CONFIG_KEYS.has(name)) continue;
    if (e.value !== null && !GIT_ADD_CONFIG_VALUE.test(e.value)) throw new GitRefused(`The repo's config has a value for ${name} that the bridge cannot pass on to git, so nothing was saved.`);
    lines.push(e.value === null ? `\t${name.slice("core.".length)}` : `\t${name.slice("core.".length)} = ${e.value}`);
  }
  if (algo === "sha256") lines.push("[extensions]", "\tobjectformat = sha256");
  fs.mkdirSync(dir, { mode: 0o700 });
  fs.mkdirSync(path.join(dir, "objects"), { mode: 0o700 });
  fs.mkdirSync(path.join(dir, "refs"), { mode: 0o700 });
  fs.writeFileSync(path.join(dir, "config"), lines.join("\n") + "\n", { mode: 0o600, flag: "wx" });
  fs.writeFileSync(path.join(dir, "HEAD"), head + "\n", { mode: 0o600, flag: "wx" });
  // The one file of info/ that is copied: patterns of files the person keeps out of git. Opened without blocking and without following a link, and it must be a plain file.
  const exclude = path.join(gitDir, "info", "exclude");
  const st = fs.lstatSync(exclude, { throwIfNoEntry: false });
  if (!st) return;
  const refuse = () => new GitRefused("The repo's .git/info/exclude is not a plain file of 1 MiB or less, so nothing was saved.");
  if (!st.isFile() || st.size > GIT_CONFIG_MAX_BYTES) throw refuse();
  const fd = fs.openSync(exclude, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0) | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const now = fs.fstatSync(fd);
    if (!now.isFile() || now.size > GIT_CONFIG_MAX_BYTES) throw refuse();
    fs.mkdirSync(path.join(dir, "info"), { mode: 0o700 });
    fs.writeFileSync(path.join(dir, "info", "exclude"), fs.readFileSync(fd), { mode: 0o600, flag: "wx" });
  } finally {
    fs.closeSync(fd);
  }
}

/** The hash a repo names its objects with: `extensions.objectFormat` of its config (sha1 when it says nothing). Read here, not by git, so the sweep needs no git start. */
export function objectFormatOf(gitDir: string): "sha1" | "sha256" {
  let text = "";
  try {
    text = readConfigFile(gitDir).toString("utf8");
  } catch {
    return "sha1";
  }
  let section = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const h = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"[^"]*")?\s*\]/.exec(line);
    if (h) {
      section = h[1]!.toLowerCase();
      continue;
    }
    if (section === "extensions") {
      const m = /^objectformat\s*=\s*(\S+)/i.exec(line);
      if (m) return m[1]!.toLowerCase() === "sha256" ? "sha256" : "sha1";
    }
  }
  return "sha1";
}

/** Why an inflated object ("<type> <size>\0<body>") is not the object named `id` (header damaged, or the hash is another one); null when it is that object. */
function inflatedObjectProblem(raw: Buffer, id: string, algo: "sha1" | "sha256"): string | null {
  const nul = raw.indexOf(0);
  const m = nul > 0 ? /^(blob|tree|commit|tag) (\d+)$/.exec(raw.subarray(0, nul).toString("latin1")) : null;
  if (!m || Number(m[2]) !== raw.length - nul - 1) return "has a damaged header";
  return crypto.createHash(algo).update(raw).digest("hex") === id ? null : "does not hash back to its id";
}
/** A loose object file: inflated, its header read, its whole content hashed back to `id`. Null when it is fine, else why not. */
function looseObjectProblem(file: string, id: string): string | null {
  const st = fs.lstatSync(file);
  if (st.isSymbolicLink() || !st.isFile()) return "is not a plain file";
  if (st.nlink > 1) return `is hard-linked to another file (link count ${st.nlink}); its bytes are not read`; // B: a linked file's bytes are never read, reused or written through
  let raw: Buffer;
  try {
    raw = inflateSync(fs.readFileSync(file), { maxOutputLength: LOOSE_INFLATE_MAX });
  } catch {
    return "cannot be read as a git object";
  }
  return inflatedObjectProblem(raw, id, id.length === 64 ? "sha256" : "sha1");
}
/** Most bytes one loose object may inflate to when the bridge hashes it (a zip bomb planted as an object is refused, not inflated). */
const LOOSE_INFLATE_MAX = 1 << 30;

/**
 * Shortens a message to about `max` characters and cuts only at the end of a sentence. The first sentences are kept while they fit, and the
 * LAST sentence is always kept whole (it is the one that says what to do next); sentences in between are the ones dropped. A sentence is
 * never cut in half: a text whose last sentence alone is longer than `max` comes back with that sentence whole.
 */
export function clipToSentences(text: string, max: number): string {
  if (text.length <= max) return text;
  // A sentence ends at . ! or ? followed by white space (so "a.txt" and ".git/objects" are not split).
  const parts = text.split(/(?<=[.!?])\s+/);
  const last = parts.pop()!;
  const kept: string[] = [];
  let used = last.length;
  for (const p of parts) {
    if (used + p.length + 1 > max) break;
    kept.push(p);
    used += p.length + 1;
  }
  return [...kept, last].join(" ");
}

/**
 * The loose-object file bytes (zlib of "blob <n>\0<body>") for `body`, only when that blob hashes to `id`; otherwise null. This is how a
 * good copy is made from a file of the work tree: the bytes are hashed here, so a file that changed since the save is never taken for the old blob.
 */
function looseBlobFileFor(id: string, body: Buffer, algo: "sha1" | "sha256"): Buffer | null {
  const raw = Buffer.concat([Buffer.from(`blob ${body.length}\0`), body]);
  return crypto.createHash(algo).update(raw).digest("hex") === id ? deflateSync(raw) : null;
}

/** One thing the sweep found wrong under objects/: where, which object it should be (loose ones), why, and whether the bridge may remove that name. */
export interface ObjectFileProblem {
  file: string;
  id: string | null;
  why: string;
  /** True for a loose-object name (a link, a pipe, bytes that are not that object): removing only the name loses nothing git wrote. False for a pack file, which is never touched. */
  removable: boolean;
  /** True for a loose object file with a link count above 1: its bytes were not read, and only a fresh copy from a trusted source can replace it. */
  linked?: boolean;
}

/**
 * B′: takes a loose object whose file has a link count above 1 (a hard link: it may be the very file of a foreign repo or of a file outside the repo)
 * out of that sharing WITHOUT writing to it. ONE handle is used: the file is opened once with O_NOFOLLOW (where the system has it; on Windows a symlink or
 * junction is refused by lstat first), fstat on that handle must say a plain file, and the bytes are read ONCE from that handle. They are inflated and the
 * header (type, length) and the hash must equal the object's own name; only then are those same bytes written to a NEW private file in the same folder
 * (O_EXCL, mode 0444), flushed, and put on the name (replaceObjectFile: renamed over it, or, where the system refuses that, the name is deleted and the file moved on). That replaces the name, not the file it pointed at, so the other file keeps its bytes
 * and mtime. The result must be a new file of link count 1. Any mismatch, error, short read or non-plain file returns why (the caller heals the object from
 * the work tree or the index, or refuses); the temp file is removed, EXCEPT when the name was deleted and the file could not be put on it: that file is the object's last copy, it stays and the reason names it;
 * nothing is ever written through the link. Null: done.
 */
function reownLinkedLooseObject(file: string, id: string, algo: "sha1" | "sha256", afterOpen?: (file: string) => void): string | null {
  const pre = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!pre || pre.isSymbolicLink() || !pre.isFile()) return "is not a plain file"; // Windows has no O_NOFOLLOW: this is its refusal of a symlink or junction
  let fd: number;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  } catch {
    return "is a link or cannot be opened safely";
  }
  let compressed: Buffer;
  let nlink: number;
  try {
    afterOpen?.(file); // TEST-ONLY hook: nothing in production passes it
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return "is not a plain file";
    if (st.ino !== pre.ino || st.dev !== pre.dev) return "was swapped while it was opened";
    nlink = st.nlink;
    compressed = Buffer.alloc(st.size);
    let got = 0;
    while (got < compressed.length) {
      const n = fs.readSync(fd, compressed, got, compressed.length - got, got);
      if (n === 0) break;
      got += n;
    }
    if (got !== compressed.length) return "could not be read whole";
    const end = fs.fstatSync(fd); // the same file, unchanged by anyone while it was read
    if (end.size !== st.size || end.mtimeMs !== st.mtimeMs || end.ino !== st.ino || end.dev !== st.dev) return "changed while it was read";
  } catch {
    return "could not be read";
  } finally {
    fs.closeSync(fd);
  }
  let raw: Buffer;
  try {
    raw = inflateSync(compressed, { maxOutputLength: LOOSE_INFLATE_MAX });
  } catch {
    return "is hard-linked and cannot be read as a git object";
  }
  const bad = inflatedObjectProblem(raw, id, algo);
  if (bad) return `is hard-linked to another file (link count ${nlink}) and ${bad}`;
  const tmp = path.join(path.dirname(file), `tmp_obj_gilb${crypto.randomBytes(6).toString("hex")}`);
  let tmpLeft = false;
  try {
    const wfd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o444);
    try {
      fs.writeSync(wfd, compressed);
      fs.fsyncSync(wfd);
    } finally {
      fs.closeSync(wfd);
    }
    // `file` has a link count above 1, so its mode (the other file's) is not touched. Windows will not rename over a read-only file: its bytes were just proved good and are held in the new file, so the name goes first.
    tmpLeft = replaceObjectFile(tmp, file, process.platform, ["EPERM", "EACCES", "EEXIST"]);
  } catch (e) {
    // Nothing else holds these bytes now: the file stays, and the reason (which the caller puts in a sentence, and which is shown only when no good copy can be made) says where.
    if (e instanceof KeptObjectError) return `is no longer at its name (the last step of putting it back failed; its checked bytes are kept in ${tmp} as the only copy of object ${id} in this repo, so ${KEPT_NOTE})`;
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* a leftover temp file must not replace the answer below */
    }
    return "is hard-linked to another file and could not be re-written as its own";
  }
  const after = fs.lstatSync(file, { throwIfNoEntry: false });
  if (after && after.isFile() && (after.nlink === 1 || (tmpLeft && after.nlink === 2)) && after.ino !== pre.ino) return null;
  return "is still hard-linked after it was re-written";
}

/**
 * D4c sweep: BEFORE any git call that can write or freshen an object (git writes the mtime of an object it finds already there, and
 * through a hard link that is a write outside the repo), lstat every file under objects/xx/ and objects/pack/.
 *  - not a plain file (a link, junction, pipe, device, folder): a problem; the name of a loose one may be removed, a pack file's never;
 *  - a loose object with a link count above 1: re-owned when one checked read of one handle shows its bytes ARE the object named (B′, see
 *    reownLinkedLooseObject); otherwise a problem {linked}. The caller heals that with a fresh copy made from a trusted source (work tree,
 *    index, alternate) and hashed back to the name, renamed over it, or refuses when no checked copy can be made;
 *  - a .pack, .idx or .rev with a link count above 1: a problem, never copied (a pack can be gigabytes, and it is not the bridge's to rewrite).
 * It only looks (lstat) and re-owns; it runs no git. Returns what it found; the caller decides.
 */
export function sweepObjectFiles(gitDir: string, algo: "sha1" | "sha256", max = GIT_DIR_SCAN_MAX, afterOpen?: (file: string) => void): { problems: ObjectFileProblem[] } {
  const problems: ObjectFileProblem[] = [];
  const restLen = algo === "sha256" ? 62 : 38;
  let seen = 0;
  const objects = path.join(gitDir, "objects");
  let top: string[];
  try {
    top = fs.readdirSync(objects);
  } catch {
    return { problems };
  }
  for (const xx of top) {
    if (!/^[0-9a-f]{2}$/.test(xx)) continue;
    const dir = path.join(objects, xx);
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue; // not a folder (scanGitDir has already refused a link here)
    }
    for (const name of names) {
      if (++seen > max) throw new GitRefused("The repo's .git/objects has too many files to check, so nothing was saved.");
      const file = path.join(dir, name);
      let st: fs.Stats;
      try {
        st = fs.lstatSync(file);
      } catch {
        continue;
      }
      const isObjectName = name.length === restLen && /^[0-9a-f]+$/.test(name);
      if (!st.isFile()) {
        problems.push({ file, id: isObjectName ? xx + name : null, why: "is not a plain file (a link, pipe or folder)", removable: !st.isDirectory() });
        continue;
      }
      if (!isObjectName || st.nlink <= 1) continue; // git's temp files (tmp_obj_…) are not objects; a file of link count 1 is its own
      const why = reownLinkedLooseObject(file, xx + name, algo, afterOpen);
      if (why !== null) problems.push({ file, id: xx + name, why, removable: true, linked: true });
    }
  }
  const packDir = path.join(objects, "pack");
  let packs: string[] = [];
  try {
    packs = fs.readdirSync(packDir);
  } catch {
    /* no packs */
  }
  for (const name of packs) {
    if (++seen > max) throw new GitRefused("The repo's .git/objects has too many files to check, so nothing was saved.");
    const file = path.join(packDir, name);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(file);
    } catch {
      continue;
    }
    if (!st.isFile()) problems.push({ file, id: null, why: "is not a plain file (a link, pipe or folder)", removable: false });
    else if (st.nlink > 1 && /\.(?:pack|idx|rev)$/.test(name)) problems.push({ file, id: null, why: `is hard-linked to another file (link count ${st.nlink})`, removable: false });
  }
  return { problems };
}

/**
 * Reads what `git cat-file --batch` prints for a list of object ids, as it arrives, and hashes every object in THIS process
 * ("<type> <size>\0<body>"), then compares that hash with the id git printed (the id asked for). Why not trust git's answer: git
 * reads a loose file or a pack entry without checking that it is the object its name says, so a planted file or a crafted .idx
 * would hand foreign bytes to the commit. cat-file reads loose and packed objects alike, so one pass covers both. Memory is one
 * object's hash state, not the repo: the body is hashed as it streams.
 *
 * Why every answer is matched to its request, and where a body ends (CI r8-9, git 2.56): the header line (type, size) and the body
 * of one answer need not come from the same copy of the object. git 2.50 printed both from the first copy it found (the pack); git 2.56
 * prints the size of the PACKED copy and the bytes of the LOOSE copy, so a crafted pack's size (15) sat in front of a good loose body
 * (6 bytes), and a reader that counted `size` bytes ran into the next answer and refused with "not asked for". So the end of a body is
 * not taken from its header. After every id the bridge asks for a name that cannot exist (`gilb-end-<random>-<n>`); git answers
 * `<name> missing`, and the body of the answer before it ends at that line. Each answer is then held to its request in order:
 * `<id> <type> <size>`, `<id> missing` or `<id> ambiguous` for an id, `<mark> missing` for a mark; anything else, and any body
 * whose length is not the size in its header, is not trusted (the second marks the object bad; the first refuses and quotes git).
 * `nonce` is random for each call (a body cannot hold the end line before it is asked for); a test passes one to record answers.
 *
 * This is the ONE reader of `cat-file --batch` in the save: the check of every reached object (objectBatchVerifier, bodies not kept), the
 * read of the parent's objects (loadObjects) and the read of the staged blobs for the secret scan all use it. With `keep` the bytes of an
 * object that passed (right length, hashes to its id) are returned in `got`; the bytes of an object that did not are never returned.
 */
export function objectBatchReader(ids: readonly string[], algoOf: (id: string) => "sha1" | "sha256", nonce: string = crypto.randomBytes(16).toString("hex"), keep = false) {
  const bad: { id: string; why: string }[] = [];
  const got = new Map<string, { type: string; body: Buffer }>();
  let kept: Buffer[] = [];
  let curType = "";
  const marks = ids.map((_, i) => `gilb-end-${nonce}-${i}`);
  /** What to write to git's stdin: each id, then its end mark. */
  const input = ids.map((id, i) => `${id}\n${marks[i]}\n`).join("");
  let hdr: Buffer = Buffer.alloc(0);
  let state: 0 | 1 = 0; // 0 header line, 1 body (up to the end mark)
  let at = 0; // index of the id whose answer is expected next
  let wantMark = false; // the next header is the end mark of ids[at] (after a header that has no body)
  let end: Buffer = Buffer.alloc(0); // "\n<mark> missing\n": what follows the body
  let pend: Buffer = Buffer.alloc(0); // the last bytes of the body so far, held back in case they start the end line
  let bodyLen = 0;
  let declared = 0;
  let cur: { id: string; hash: crypto.Hash } | null = null;
  let broken: string | null = null;
  const quote = (line: string) => JSON.stringify(line.length > 100 ? `${line.slice(0, 100)}...` : line);
  const feed = (b: Buffer) => {
    if (b.length === 0) return;
    const room = declared - bodyLen;
    if (room > 0) {
      const part = room >= b.length ? b : b.subarray(0, room);
      cur!.hash.update(part);
      if (keep) kept.push(part);
    }
    bodyLen += b.length;
  };
  return {
    /** The ids and end marks to write to git's stdin. */
    input,
    /** Feed the next piece of git's output. */
    push(chunk: Buffer): void {
      let i = 0;
      while (i < chunk.length && !broken) {
        if (state === 0) {
          const nl = chunk.indexOf(10, i);
          if (nl < 0) {
            hdr = Buffer.concat([hdr, chunk.subarray(i)]);
            if (hdr.length > 4096) broken = "git printed an object header the bridge cannot read";
            return;
          }
          const line = Buffer.concat([hdr, chunk.subarray(i, nl)]).toString("latin1");
          hdr = Buffer.alloc(0);
          i = nl + 1;
          const id = ids[at];
          if (id === undefined) {
            broken = `git answered ${quote(line)} after every object asked for was answered`;
            return;
          }
          const parts = line.split(" ");
          if (wantMark) {
            if (line !== `${marks[at]} missing`) {
              broken = `git answered ${quote(line)} where the end of the answer for object ${id} was expected`;
              return;
            }
            wantMark = false;
            at++;
            continue;
          }
          if (parts[0] !== id) {
            broken = `git answered for an object that was not asked for (${quote(line)} came where object ${id} was expected)`;
            return;
          }
          if (parts.length === 2 && (parts[1] === "missing" || parts[1] === "ambiguous")) {
            bad.push({ id, why: parts[1] === "missing" ? "is missing" : "is ambiguous" });
            wantMark = true;
            continue;
          }
          if (parts.length !== 3 || !/^(?:blob|tree|commit|tag)$/.test(parts[1]!) || !/^\d{1,15}$/.test(parts[2]!)) {
            broken = `git answered ${quote(line)}, which is not a form the bridge knows, for object ${id}`;
            return;
          }
          declared = Number(parts[2]);
          bodyLen = 0;
          cur = { id, hash: crypto.createHash(algoOf(id)) };
          curType = parts[1]!;
          kept = [];
          cur.hash.update(`${parts[1]} ${declared}\0`);
          end = Buffer.from(`\n${marks[at]} missing\n`, "latin1");
          pend = Buffer.alloc(0);
          state = 1;
        } else {
          const data = pend.length > 0 ? Buffer.concat([pend, chunk.subarray(i)]) : chunk.subarray(i);
          const found = data.indexOf(end);
          if (found >= 0) {
            feed(data.subarray(0, found));
            i = chunk.length - (data.length - (found + end.length));
            if (bodyLen !== declared) bad.push({ id: cur!.id, why: "is answered with a size that is not the length of the bytes git sent" });
            else if (cur!.hash.digest("hex") !== cur!.id) bad.push({ id: cur!.id, why: "does not hash back to its id" });
            else if (keep) got.set(cur!.id, { type: curType, body: Buffer.concat(kept) });
            kept = [];
            cur = null;
            pend = Buffer.alloc(0);
            state = 0;
            at++;
          } else {
            const keep = Math.min(end.length - 1, data.length);
            feed(data.subarray(0, data.length - keep));
            pend = Buffer.from(data.subarray(data.length - keep));
            i = chunk.length;
          }
        }
      }
    },
    /** After git ended: what did not hash back, or an error text when git's output was not whole. */
    finish(): { bad: { id: string; why: string }[]; error: string | null; got: Map<string, { type: string; body: Buffer }> } {
      if (!broken && (at !== ids.length || state !== 0 || wantMark || hdr.length > 0)) broken = "an object of this save could not be read back";
      return { bad, error: broken, got: broken ? new Map() : got };
    },
  };
}

/** The check of every reached object: `objectBatchReader` without keeping the bytes. */
export function objectBatchVerifier(ids: readonly string[], algoOf: (id: string) => "sha1" | "sha256", nonce?: string) {
  const rd = objectBatchReader(ids, algoOf, nonce, false);
  return {
    input: rd.input,
    push: (chunk: Buffer): void => rd.push(chunk),
    finish: (): { bad: { id: string; why: string }[]; error: string | null } => {
      const { bad, error } = rd.finish();
      return { bad, error };
    },
  };
}

/** Most bytes of a pack index the bridge reads to list a pack. A bigger one is left alone. */
const PACK_IDX_MAX = 256 * 1024 * 1024;

/**
 * Moves the objects of a verified quarantine into the real objects folder, never overwriting: each is hard-linked (or, where the
 * file system cannot, copied with COPYFILE_EXCL) to its name, and one that already exists is skipped. Why no overwrite: whatever
 * is at a name was verified (or is the repo's own); a rename here could replace an object some other git is reading. Only ids in
 * `keep` move: the objects the commit reaches. A flagged secret's blob or a stale tree that `git add` wrote stays behind and is
 * deleted with the quarantine. The target folder objects/xx must be a plain directory (made if missing), never a link.
 * `listed` (rel paths `xx/name` and `pack/name`, from walkQuarantine): when given, only those files are placed.
 */
export function adoptQuarantineObjects(quarantine: string, objectsDir: string, keep: ReadonlySet<string>, listed?: ReadonlySet<string>): number {
  let moved = 0;
  const place = (src: string, dst: string) => {
    try {
      fs.linkSync(src, dst);
    } catch (e) {
      const code = (e as ErrLike).code;
      if (code === "EEXIST") return;
      try {
        fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
      } catch (e2) {
        if ((e2 as ErrLike).code === "EEXIST") return;
        throw e2;
      }
    }
    moved++;
  };
  const dirOk = (dir: string) => {
    const st = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!st) fs.mkdirSync(dir);
    else if (st.isSymbolicLink() || !st.isDirectory()) throw new GitRefused(`.git/objects/${path.basename(dir)} is not a plain folder, so nothing was saved.`);
  };
  for (const xx of fs.readdirSync(quarantine)) {
    if (!/^[0-9a-f]{2}$/.test(xx)) continue;
    const names = fs.readdirSync(path.join(quarantine, xx)).filter((n) => keep.has(xx + n) && (listed === undefined || listed.has(`${xx}/${n}`)));
    if (names.length === 0) continue;
    dirOk(path.join(objectsDir, xx));
    for (const n of names) place(path.join(quarantine, xx, n), path.join(objectsDir, xx, n));
  }
  // A file too big for git's loose limit is written by `git add` as a pack: the .pack first, so an .idx is never seen without its pack.
  const qp = path.join(quarantine, "pack");
  if (fs.existsSync(qp)) {
    const packs = fs.readdirSync(qp).filter((n) => !n.startsWith("tmp_") && (listed === undefined || listed.has(`pack/${n}`))).sort((a, b) => Number(b.endsWith(".pack")) - Number(a.endsWith(".pack")));
    if (packs.length > 0) dirOk(path.join(objectsDir, "pack"));
    for (const n of packs) place(path.join(qp, n), path.join(objectsDir, "pack", n));
  }
  return moved;
}
/**
 * The walk of a quarantine before its objects are adopted (F4): what git, or a process of the turn that outlived it, left in the folder. Allowed: `xx` folders (two hex digits) and a `pack`
 * folder that are real folders, holding only regular files with one name; a regular file at the top (git's own temp file); nothing else. Not allowed: `info` (alternates would make git read, or
 * write, objects of another repo), a link, a pipe, a hard-linked file, any other folder. Returns the files it saw (`xx/name`, `pack/name`): adopt places only those, so a file that
 * arrives after the walk is never moved. It runs after the last git that writes objects (commit-tree) has ended; a file swapped for a link between the walk and the move is not seen (README).
 */
export function walkQuarantine(quarantine: string): Set<string> {
  const seen = new Set<string>();
  const refuse = (what: string): never => {
    throw new GitRefused(`${what} in the bridge's work folder for new objects (inside .git), so nothing was saved (the branch was not moved).`);
  };
  const top = fs.lstatSync(quarantine, { throwIfNoEntry: false });
  if (!top || top.isSymbolicLink() || !top.isDirectory()) throw new GitRefused("The bridge's work folder for new objects (inside .git) is not a plain folder, so nothing was saved (the branch was not moved).");
  for (const name of fs.readdirSync(quarantine)) {
    const st = fs.lstatSync(path.join(quarantine, name));
    if (st.isSymbolicLink()) return refuse(`There is a link (${name.slice(0, 40)})`);
    if (st.isFile() && name !== "info") {
      if (st.nlink > 1) return refuse(`There is a hard-linked file (${name.slice(0, 40)})`);
      continue;
    }
    if (!st.isDirectory() || !(/^[0-9a-f]{2}$/.test(name) || name === "pack")) return refuse(`There is something that does not belong (${name.slice(0, 40)})`);
    for (const f of fs.readdirSync(path.join(quarantine, name))) {
      const fs2 = fs.lstatSync(path.join(quarantine, name, f));
      if (!fs2.isFile() || fs2.nlink > 1) return refuse(`There is a ${fs2.isSymbolicLink() ? "link" : fs2.isFile() ? "hard-linked file" : "something that is not a plain file"} (${name}/${f.slice(0, 40)})`);
      seen.add(`${name}/${f}`);
    }
  }
  return seen;
}
/** The bridge's own quarantine folder and temp index at the top of .git (named with the pid of the save that made them, so a killed save's are known and removed). */
const OWN_QUARANTINE = /^gilb-bridge-(?:q|index)-\d+-[0-9a-f]{8}(?:\.lock)?$/;

/** The git calls that take the index lock. */
const INDEX_LOCKING = new Set(["add", "reset", "rm", "update-index", "read-tree", "write-tree"]);

// ---- ending a git on Windows ---------------------------------------------------------------------------------------
// MEASURED (Windows 22 CI, 2026-12-03): the first save of 5 000 files had `git add --all` killed at 120 006 ms (SIGTERM); `where git` listed
// C:\Program Files\Git\bin\git.exe first, and afterwards the repo folder could not be deleted (EBUSY). INFERRED, not measured: that bin\git.exe is
// only a starter that runs the real git (...\ucrt64\bin\git.exe), so a kill of the starter leaves the real git running and holding the repo.
// So on Windows the bridge looks for the real git once (resolveRealGit), ends a git by its whole tree (endGitTree), and never takes the end of a
// pid it cannot tie to the real git for proof that git is gone.

/** The git a save runs: its path, and whether it is the real git.exe itself (`direct`) or may be a starter that runs another git. */
export interface GitExe {
  bin: string;
  direct: boolean;
}
export type GitEnd = "gone" | "notProven";
/** The one limit for ending a git on Windows: taskkill, the wait for the exit, and (for a git that is not ended by a good taskkill) the wait for its close, all inside it. */
const GIT_END_STEP_MS = 10_000;
/** What close() waits for a git's end: its shutdown limit, which is shorter than GIT_END_STEP_MS. */
const GIT_CLOSE_END_MS = 3000;
export interface EndGitTreeOptions {
  platform?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  taskkill?: PlatformOpts["execFile"] | undefined;
  /** The one limit for everything of the ending (default GIT_END_STEP_MS; off win32 the wait for the exit is 3 s). */
  waitMs?: number | undefined;
}
/** Git children the bridge started with the real git.exe itself: their end is the end of git. */
const DIRECT_GIT = new WeakSet<ChildProcess>();
/** Children whose ending could not be proven: a later "already exited" must not turn that into "gone" (the starter we killed has exited, the real git may not have). */
const NOT_PROVEN = new WeakSet<ChildProcess>();
const ENDING = new WeakMap<ChildProcess, Promise<GitEnd>>();

/**
 * The git calls that start no process of their own, by their exact argument form (`args`: the subcommand and what follows it, without the `-c` settings in front).
 * Every option must be on the list for its command; anything else (an option not listed, `--`, a form with a filter, a signing key or an editor) is refused, and the git then
 * keeps the strict proof. add, diff, status and reset are never on it (a filter or a hook-like helper may run there).
 */
const NO_CHILD_FLAGS: Record<string, readonly (string | RegExp)[]> = {
  "cat-file": ["--batch", "--batch-check", "--batch-all-objects", "--buffer", "-e", "-p", "-t", "-s", /^--batch(?:-check)?=[^\0]*$/],
  "hash-object": ["-w", "-t", "--stdin", "--no-filters"],
  "read-tree": ["--empty", /^--index-output=[^\0]+$/],
  "rev-parse": ["--verify", "--quiet", "-q", "--git-dir", "--git-common-dir", "--absolute-git-dir", "--show-toplevel", "--is-inside-work-tree", "--is-bare-repository", "--short", "--abbrev-ref", "--symbolic-full-name", "--show-object-format"],
  "rev-list": ["--objects", "--all", "--reflog", "--indexed-objects", "--no-walk", "--no-walk=unsorted", "--not", "--count"],
  "commit-tree": ["-p", "-m", "-F", "--no-gpg-sign"],
  config: ["--get", "--get-all", "--get-regexp", "--list", "-l", "--name-only", "-z", "--file", "--no-includes", "--local", "--show-origin", "--bool", "--int"],
  "write-tree": ["--missing-ok"],
  "symbolic-ref": ["-q", "--quiet", "--short", "-d", "--delete", "--no-recurse"],
  "ls-tree": ["-r", "-t", "-z", "-d", "-l", "--long", "--name-only", "--full-name", "--full-tree", "--object-only"],
};
export function gitStartsNoChild(args: readonly string[]): boolean {
  const flags = NO_CHILD_FLAGS[args[0] ?? ""];
  if (!flags) return false;
  const rest = args.slice(1);
  for (const a of rest) {
    if (a === "-" || !a.startsWith("-")) continue; // a plain word, an id, a path, or the dash that means "standard input"
    if (!flags.some((f) => (typeof f === "string" ? f === a : f.test(a)))) return false;
  }
  // `hash-object` runs the file's filters unless told not to, or unless the content comes from standard input without a path.
  if (args[0] === "hash-object" && !rest.includes("--no-filters") && !rest.includes("--stdin")) return false;
  // A format with %G asks for a signature check, which starts gpg.
  return !rest.some((a) => /%G/i.test(a));
}

/** The first word of a git command line that is no `-c name=value` pair: for the log (never a path). */
const subcommandOf = (args: readonly string[]): string => {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-c") i++;
    else return String(args[i]).slice(0, 40);
  }
  return "";
};

/** What the bridge saw of one git of a save on win32, from its start on (see watchGit); the proof that the git is gone rests on these. */
interface GitFacts {
  /** The git call starts no process (gitStartsNoChild) and the repo is no partial clone. */
  plain: boolean;
  sub: string;
  pid: number | undefined;
  /** The repo's keys in UNPROVEN (see repoKeysOf), or undefined for a git that is not remembered (the idle re-hash only reads). The save's own list: it is read when the git is remembered, so keys added after this git started (a repo made by `git init`) count too. */
  keys: readonly string[] | undefined;
  /** Releases the names of the save's leftovers when the memory of its git is cleared. */
  release: (() => void) | undefined;
  exited: boolean;
  /** child.kill() had been called when the exit came (the exit is then no proof). */
  killedBeforeExit: boolean;
  closed: boolean;
  outEnd: boolean;
  errEnd: boolean;
  streamError: boolean;
  /** Node killed or cut the git itself (output over maxBuffer): what follows proves nothing. */
  proofOff: boolean;
  /** The last taskkill's result. */
  tk: TaskkillResult | undefined;
}
const GIT_FACTS = new WeakMap<ChildProcess, GitFacts>();
/** Whether the repo's config names a partial clone (a lazy fetch may start a process): a plain read of the text. A file that cannot be read for another reason than being absent (a pipe, a link, too large) counts as partial. */
function repoIsPartial(gitDir: string | null | undefined): boolean {
  if (!gitDir) return false;
  try {
    return /promisor|partialclone/i.test(readConfigFile(gitDir).toString("utf8"));
  } catch (e) {
    return (e as ErrLike)?.code !== "ENOENT";
  }
}
/**
 * win32: starts the record of one git at its START. The `end` and `error` listeners on its output are added next to the ones that read it (execFile's own, or the caller's: they keep
 * reading, so `end` can come); a caller that stops using the output after a limit keeps reading and throwing it away.
 */
function watchGit(child: ChildProcess, o: { args: readonly string[]; partial: boolean; keys?: readonly string[] | undefined; release?: (() => void) | undefined }): void {
  const f: GitFacts = { plain: gitStartsNoChild(o.args) && !o.partial, sub: subcommandOf(o.args), pid: child.pid, keys: o.keys, release: o.release, exited: false, killedBeforeExit: false, closed: false, outEnd: false, errEnd: false, streamError: false, proofOff: false, tk: undefined };
  GIT_FACTS.set(child, f);
  child.once("exit", () => {
    f.exited = true;
    f.killedBeforeExit = KILL_CALLED.has(child);
  });
  child.once("close", () => {
    f.closed = true;
  });
  for (const [stream, flag] of [[child.stdout, "outEnd"], [child.stderr, "errEnd"]] as const) {
    if (!stream) {
      f[flag] = true; // no pipe: nothing can hold it
      continue;
    }
    stream.once("end", () => {
      f[flag] = true;
    });
    stream.once("error", () => {
      f.streamError = true;
    });
  }
}
const hasExited = (c: ChildProcess) => c.exitCode !== null || c.signalCode !== null;
/**
 * R1: a direct git is gone without a successful taskkill only if its exit and its natural close were seen, it was not killed by the bridge or by Node, it started no process
 * (`plain`), and it ended by itself with code 0, or taskkill said "no such process" (128) at its first try and git's code is 0..255.
 */
function endedByItself(c: ChildProcess, f: GitFacts, tk: TaskkillResult | undefined): boolean {
  if (!DIRECT_GIT.has(c) || !f.plain || f.proofOff || !f.exited || !f.closed || f.killedBeforeExit || c.signalCode !== null || typeof c.exitCode !== "number") return false;
  return c.exitCode === 0 || (tk?.code === 128 && tk.first && c.exitCode >= 0 && c.exitCode <= 255);
}
/** R2: a remembered git is proven gone now: R1, or its exit and the real end of BOTH its output streams (no error, never cut by Node). stdin proves nothing. */
function provenGone(c: ChildProcess, f: GitFacts): boolean {
  if (!hasExited(c) || f.proofOff) return false;
  if (endedByItself(c, f, f.tk)) return true;
  return f.outEnd && f.errEnd && !f.streamError;
}

/** The memory of git children that could not be proven gone, per repo key (see repoKeysOf). A child is in the set of each of its keys. Lost with the process, so with a restart of the bridge. */
const UNPROVEN = new Map<string, Set<ChildProcess>>();
function rememberUnproven(c: ChildProcess): void {
  const f = GIT_FACTS.get(c);
  if (!f?.keys || f.keys.length === 0) return;
  for (const key of f.keys) {
    let set = UNPROVEN.get(key);
    if (!set) UNPROVEN.set(key, (set = new Set()));
    set.add(c);
  }
}
/**
 * The remembered git children of this repo (any of its keys) that are not proven gone. When there are none, those children are forgotten under ALL their keys
 * (a repo seen under another path must not stay refused for a git that is gone) and the leftovers' names are released (so removeOwnLeftovers can remove them).
 * `never`: one of them can never be proven (proofOff), so waiting does not help.
 */
function stillUnproven(keys: readonly string[]): { pid: number | undefined; sub: string; never: boolean }[] {
  const all = new Set<ChildProcess>();
  for (const key of keys) for (const c of UNPROVEN.get(key) ?? []) all.add(c);
  const still = [...all].filter((c) => !provenGone(c, GIT_FACTS.get(c)!));
  if (still.length > 0) return still.map((c) => ({ pid: GIT_FACTS.get(c)!.pid, sub: GIT_FACTS.get(c)!.sub, never: GIT_FACTS.get(c)!.proofOff }));
  for (const c of all) {
    for (const key of GIT_FACTS.get(c)!.keys ?? []) {
      const set = UNPROVEN.get(key);
      set?.delete(c);
      if (set?.size === 0) UNPROVEN.delete(key);
    }
    GIT_FACTS.get(c)?.release?.();
  }
  return [];
}

/**
 * Ends a git and everything it started, and says whether git is PROVEN gone. Two callers at once on one child share one ending.
 * Off win32 it is what the bridge always did (SIGTERM, then up to 3 s for the exit) and always answers "gone": nothing is refused there on a guess.
 * On win32: taskkill /T /F by pid comes BEFORE any child.kill(), because taskkill finds the children through their parent pid, so the starter must still be alive (child.kill()
 * ends only it and orphans the real git); a failed taskkill is followed by child.kill(); then the exit is awaited, all inside ONE limit (waitMs). "gone" only when the git is the
 * real git.exe itself (a starter's exit proves nothing about the git behind it), its exit was seen AND taskkill succeeded, or it ended by itself (endedByItself) and its
 * natural close came inside the same limit. A git that was already over when this was called is judged by the same rule, without a taskkill (a pid may have been given again).
 */
export function endGitTree(child: ChildProcess, o: EndGitTreeOptions = {}): Promise<GitEnd> {
  const watched = GIT_FACTS.has(child);
  if (hasExited(child) && !watched) return Promise.resolve(NOT_PROVEN.has(child) ? "notProven" : "gone");
  if (hasExited(child) && NOT_PROVEN.has(child)) return Promise.resolve("notProven");
  const running = ENDING.get(child);
  if (running) return running;
  const p = endTree(child, o)
    .then((r) => {
      if (r === "notProven") {
        NOT_PROVEN.add(child);
        rememberUnproven(child);
      }
      return r;
    })
    .finally(() => ENDING.delete(child));
  ENDING.set(child, p);
  return p;
}
async function endTree(child: ChildProcess, o: EndGitTreeOptions): Promise<GitEnd> {
  const platform = o.platform ?? process.platform;
  const limit = o.waitMs ?? (platform === "win32" ? GIT_END_STEP_MS : 3000);
  const deadline = Date.now() + limit;
  const left = () => Math.max(0, deadline - Date.now());
  const waitFor = (event: "exit" | "close", seen: () => boolean) =>
    new Promise<boolean>((resolve) => {
      if (seen()) return resolve(true);
      const t = setTimeout(() => resolve(false), left());
      t.unref();
      child.once(event, () => {
        clearTimeout(t);
        resolve(true);
      });
    });
  if (platform !== "win32") {
    try {
      child.kill("SIGTERM");
    } catch {
      /* gone */
    }
    await waitFor("exit", () => hasExited(child));
    return "gone";
  }
  const f = GIT_FACTS.get(child);
  let tk: TaskkillResult | undefined;
  let taskkillOk = false;
  if (!hasExited(child)) {
    await killChild(child, o.env ?? process.env, {
      platform,
      execFile: o.taskkill,
      taskkillMs: limit,
      taskkillOk: (ok, r) => {
        taskkillOk = ok;
        tk = r;
        if (f) f.tk = r;
      },
    });
  }
  if (!(await waitFor("exit", () => hasExited(child)))) return "notProven";
  if (!DIRECT_GIT.has(child)) return "notProven";
  if (taskkillOk) return "gone";
  // Judged first as if the close were in, so a git that cannot qualify does not wait for it.
  if (!f || !endedByItself(child, { ...f, closed: true }, tk)) return "notProven";
  // The close needs the pipes closed too: a process behind the git that holds them keeps it away.
  return (await waitFor("close", () => f.closed)) && endedByItself(child, f, tk) ? "gone" : "notProven";
}
/** Ends each of these (all of them, the exited ones too: see NOT_PROVEN) and says whether every git is proven gone. The one place the save, its cleanup and close() end gits. */
export async function endGitChildren(children: Iterable<ChildProcess>, o: EndGitTreeOptions = {}): Promise<GitEnd> {
  const all = await Promise.all([...children].map((c) => endGitTree(c, o)));
  return all.includes("notProven") ? "notProven" : "gone";
}

type GitExecFile = (file: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; windowsHide: boolean }, cb: (err: Error | null, stdout: string, stderr: string) => void) => unknown;
/** Whether `rel` (what path.relative gives from a folder to a path) says the path is that folder or below it. */
const relInside = (rel: string, W: typeof path.win32 | typeof path.posix): boolean => rel === "" || (rel.split(W.sep)[0] !== ".." && !W.isAbsolute(rel));
/** Are these two (real) paths the same folder, or is one inside the other? Letter case is ignored where the disk ignores it (win32, darwin). */
export function foldersOverlap(a: string, b: string, platform: string = process.platform): boolean {
  const W = platform === "win32" ? path.win32 : path.posix;
  const f = (p: string) => (platform === "win32" || platform === "darwin" ? p.toLowerCase() : p);
  return relInside(W.relative(f(a), f(b)), W) || relInside(W.relative(f(b), f(a)), W);
}
/**
 * One git save at a time per folder, where a folder and every folder inside it or around it count as one (the code folder and a project of it share files, and a save of the
 * one can plant what the other's `git add` reads): a save waits for every save that is pending for an overlapping folder, and for no other. `realOf` gives the folder's real path.
 * A save that failed or threw does not stop the next one. `size` is the number of saves not yet finished.
 */
export function createSaveQueue(realOf: (folder: string) => string, platform: string = process.platform) {
  const pending = new Set<{ folder: string; done: Promise<void> }>();
  return {
    run<T>(folder: string, job: () => Promise<T>): Promise<T> {
      const key = realOf(folder);
      const before = [...pending].filter((p) => foldersOverlap(p.folder, key, platform)).map((p) => p.done);
      const result = Promise.allSettled(before).then(job);
      const entry = { folder: key, done: result.then(() => undefined, () => undefined) };
      pending.add(entry);
      // WHY then(free, free) through `done`: `result` rejects when the job throws, and nobody holds a promise made from it by `finally`, which would be an unhandled rejection. The caller handles `result`.
      void entry.done.then(() => pending.delete(entry));
      return result;
    },
    get size(): number {
      return pending.size;
    },
  };
}
/**
 * Whether `p` is `dir` or below it, by what each REALLY is (realpathSync.native on both: a junction, a `subst` drive, an 8.3 name or a link to the folder is the folder, which a
 * comparison of the texts misses), then Windows paths compared with case ignored. A path that cannot be resolved counts as inside: it is then not used.
 */
const winInside = (p: string, dir: string, realpath: (x: string) => string = fs.realpathSync.native): boolean => {
  try {
    return relInside(path.win32.relative(realpath(dir), realpath(p)), path.win32);
  } catch {
    return true;
  }
};

/**
 * The git of the bridge, found by name, and the PATH its children get: ONE function for both, so the git that is chosen is the git that runs, and nothing else on the PATH can
 * be reached by a child that starts a program by name. From the bridge's own environment (win32: `Path` in any case; the delimiter of that system) it drops each entry that is empty
 * or relative (both mean the child's working folder), cannot be resolved, or is inside the project folder of this save or inside a folder the bridge knows holds projects (`keepOut`;
 * both sides by realpath, so a link, junction, `subst` drive or 8.3 name to such a folder is dropped too). The first `git` (win32: `git.exe`, `git.com`: what Node can start without a shell)
 * in what is left is the answer as an absolute path, unless that file itself resolves into such a folder. Never throws; `bin` is null when none is found, `value` undefined when there is no PATH.
 * Not cached: it costs well under a millisecond, and a cached answer would hold a realpath of a folder a turn can swap for a link.
 */
export function findGitByName(o: { env: NodeJS.ProcessEnv; platform: NodeJS.Platform; folder: string; keepOut?: readonly string[] | undefined; realpath?: ((p: string) => string) | undefined; isFile?: ((p: string) => boolean) | undefined }): { bin: string | null; value: string | undefined; key: string } {
  const win = o.platform === "win32";
  const W = win ? path.win32 : path.posix;
  const realpath = o.realpath ?? fs.realpathSync.native;
  const key = win ? Object.keys(o.env).find((k) => k.toLowerCase() === "path") ?? "PATH" : "PATH";
  const raw = win ? o.env[key] : o.env.PATH;
  if (raw === undefined) return { bin: null, value: undefined, key };
  const real = (p: string): string | null => {
    try {
      return realpath(p);
    } catch {
      return null;
    }
  };
  // A known folder that cannot be resolved is kept as it is written: the entries are still compared to it.
  const closed = [o.folder, ...(o.keepOut ?? [])].map((d) => real(d) ?? W.resolve(d));
  const inClosed = (p: string) => closed.some((d) => relInside(W.relative(d, p), W));
  const entries: string[] = [];
  for (const piece of raw.split(win ? ";" : ":")) {
    const e = win ? piece.trim().replace(/^"(.*)"$/, "$1") : piece;
    if (e === "" || !W.isAbsolute(e)) continue;
    const r = real(e);
    if (r !== null && !inClosed(r)) entries.push(r);
  }
  const isFile =
    o.isFile ??
    ((p: string) => {
      try {
        if (!fs.statSync(p).isFile()) return false;
        if (!win) fs.accessSync(p, fs.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  let bin: string | null = null;
  for (const dir of entries) {
    for (const name of win ? ["git.com", "git.exe"] : ["git"]) {
      const c = W.join(dir, name);
      const rc = isFile(c) ? real(c) : null;
      if (rc !== null && !inClosed(rc)) {
        bin = c;
        break;
      }
    }
    if (bin) break;
  }
  return { bin, value: entries.join(win ? ";" : ":"), key };
}
/** The environment with its PATH (whatever its spelling on win32) replaced by the filtered one; a copy. */
function withGitPath(env: NodeJS.ProcessEnv, f: { value: string | undefined; key: string }, platform: NodeJS.Platform): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!(platform === "win32" ? k.toLowerCase() === "path" : k === "PATH")) out[k] = v;
  if (f.value !== undefined) out[f.key] = f.value;
  return out;
}
/**
 * Finds the real git.exe behind the git the bridge would start by name (Windows): asks that git for its `--exec-path`, which must be an absolute drive-letter
 * path (not UNC, not POSIX; it may use `/`) ending in libexec\git-core, and takes <prefix>\bin\git.exe from it (no hardcoded mingw64 or ucrt64). Accepted only
 * if that is an existing file, outside the repo folder (when given) and the bridge's private folder, and gives the same `--version` and `--exec-path` as the starter.
 * Anything else is null: the save then goes on with the git it found by name, and its pids prove nothing.
 * Environment: the bridge's, minus GIT_EXEC_PATH, which would make the starter print that instead of its own answer. PATH is NOT extended with <prefix>\bin or
 * <root>\usr\bin as the starter does: the bridge's git calls run no hook, shell, credential helper or ssh (all switched off in gitHardenedArgs), and git.exe finds
 * its own DLLs next to itself; if that is wrong for some install, the `--version` check below fails and the starter stays in use. (Not measured on a live Windows.)
 */
export async function resolveRealGit(o: { env: NodeJS.ProcessEnv; privateDir: string; folder?: string | undefined; execFile?: GitExecFile | undefined; isFile?: ((p: string) => boolean) | undefined; realpath?: ((p: string) => string) | undefined; starter?: string | undefined; keepOut?: readonly string[] | undefined }): Promise<GitExe | null> {
  const W = path.win32;
  const run: GitExecFile = o.execFile ?? ((file, args, opts, cb) => execFile(file, args, { ...opts, encoding: "utf8", timeout: GIT_TIMEOUT_MS }, (e, so, se) => cb(e, so, se)));
  // Why the seams switch the real file system off: a test that fakes the answers of git and the file check (isFile, execFile) names Windows paths that do not exist on its own system, and a path that cannot be resolved counts as inside.
  const virtual = o.execFile !== undefined || o.isFile !== undefined;
  const realpath = o.realpath ?? (virtual ? (p: string) => W.resolve(p) : fs.realpathSync.native);
  let env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(o.env)) if (!/^GIT_EXEC_PATH$/i.test(k)) env[k] = v;
  // The starter is found in the filtered PATH, which is also its PATH (see findGitByName). A caller that has done that already passes `starter` and the filtered `env`.
  let starter = o.starter ?? "git";
  if (o.starter === undefined && !virtual) {
    const f = findGitByName({ env, platform: process.platform, folder: o.folder ?? o.privateDir, keepOut: o.keepOut });
    if (f.bin === null || !f.value) return null;
    starter = f.bin;
    env = withGitPath(env, f, process.platform);
  }
  const ask = (file: string, args: string[]) =>
    new Promise<string | null>((resolve) => {
      try {
        run(file, args, { cwd: o.privateDir, env, windowsHide: true }, (err, out) => resolve(err ? null : String(out).trim()));
      } catch {
        resolve(null);
      }
    });
  const execPath = await ask(starter, ["--exec-path"]);
  if (!execPath || !/^[A-Za-z]:[\\/]/.test(execPath)) return null;
  const libexec = W.normalize(execPath).replace(/[\\]+$/, "");
  if (W.basename(libexec).toLowerCase() !== "git-core" || W.basename(W.dirname(libexec)).toLowerCase() !== "libexec") return null;
  const bin = W.join(W.dirname(W.dirname(libexec)), "bin", "git.exe");
  if ((o.folder !== undefined && winInside(bin, o.folder, realpath)) || winInside(bin, o.privateDir, realpath)) return null;
  const isFile =
    o.isFile ??
    ((p: string) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
  if (!isFile(bin)) return null;
  const [version, binVersion, binExec] = [await ask(starter, ["--version"]), await ask(bin, ["--version"]), await ask(bin, ["--exec-path"])];
  if (version === null || version !== binVersion || binExec === null || W.normalize(binExec).replace(/[\\]+$/, "").toLowerCase() !== libexec.toLowerCase()) return null;
  return { bin, direct: true };
}
/** One look per PROCESS: the same git serves every folder and every private folder, so the checks that depend on them are made per save (see usableRealGit). */
let realGitFound: { key: string; found: Promise<GitExe | null> } | undefined;
/** The answer holds for one starter and one PATH (the filtered one differs per project folder only when an entry of it is inside that folder). */
function realGitOf(o: { env: NodeJS.ProcessEnv; privateDir: string; starter: string; realpath?: ((p: string) => string) | undefined }, again = false): Promise<GitExe | null> {
  const key = `${o.starter}\0${String(envGet(o.env, "PATH"))}`;
  if (again || realGitFound?.key !== key) realGitFound = { key, found: resolveRealGit(o).catch(() => null) };
  return realGitFound.found;
}
/** The real git of the process, if it is outside this save's repo folder (a code turn could plant one there) and outside this save's private folder. */
const usableRealGit = (g: GitExe | null, folder: string, privateDir: string, realpath?: (p: string) => string): g is GitExe => g !== null && !winInside(g.bin, folder, realpath) && !winInside(g.bin, privateDir, realpath);

/** The refusal of a save while a git of this folder is not proven gone (its own, or one an earlier save of the folder left in the memory UNPROVEN). */
const GIT_MAY_RUN = "git may still be running in this project, so nothing was saved this time. It will try again at the next turn.";
/** The same refusal when that git can never be proven gone (Node cut its output, so its end proves nothing, see GitFacts.proofOff): waiting does not help, only a restart clears the memory. */
const GIT_MAY_RUN_NEVER = "git may still be running in this project, so nothing was saved this time. Restart the bridge, then save again.";
/** Why a save stops when the index copy was written by something else between the scan and the tree. */
const INDEX_CHANGED = "The staged files changed while the bridge was checking them (something else wrote in the project's .git), so nothing was saved this time (the branch was not moved).";
/**
 * The keys of a repo in UNPROVEN: the real path of its git dir (lower case on win32 where case does not matter) AND its device and inode. The layout check refuses a pointer elsewhere,
 * so this is the common dir. The path alone is passed by renaming the project folder or moving .git: the git dir keeps its inode. No inode (0n, what some Windows volumes give): the
 * path only. No birth time: a copy of a folder has none of the old ones, and the inode is the proof. A git dir that is not made yet has the path key only.
 */
function repoKeysOf(folder: string, platform: string): string[] {
  let dir = path.join(folder, ".git");
  try {
    dir = gitDirOf(folder) ?? dir;
  } catch {
    /* the save's own look at it says why it is refused */
  }
  try {
    dir = fs.realpathSync.native(dir);
  } catch {
    /* not made yet: the folder is already real */
  }
  const keys = [`path:${platform === "win32" ? dir.toLowerCase() : dir}`];
  try {
    const st = fs.lstatSync(dir, { bigint: true });
    if (st.ino !== 0n) keys.push(`id:${st.dev}:${st.ino}`);
  } catch {
    /* not made yet */
  }
  return keys;
}

/**
 * The names (full paths) of the folders and files THIS process's running saves made and have not finished removing (quarantine folder, index copy, its lock, excludes file).
 * Added BEFORE the thing is made and removed only after its cleanup ended, so the start of another save (two folders are saved at once) never takes a live one for a leftover.
 */
const liveTemps = new Set<string>();
/** Codes a Windows file system gives while something (a scanner, a git that is ending) still holds a file or folder: the cleanup tries again. */
const CLEANUP_RETRY_CODES = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);
/** The waits between the tries of one cleanup, shared by all its paths: 1.5 s at most in all. */
const CLEANUP_WAITS_MS = [100, 200, 400, 800];
/** Off win32: the most time the cleanup waits for this save's git children to end (endGit itself waits up to 3 s per child); after it the cleanup goes on. On win32 the wait is two end steps (taskkill, then the exit: 10 s each) plus this, and when it runs out nothing is cleaned (git is not proven gone). */
const CLEANUP_END_GIT_MS = 5000;

/**
 * The cleanup of a save's temporary names. It NEVER throws: a thrown error in a `finally` replaces the save's result (an ok result, or a refusal's reason), and on Windows
 * a delete fails while a git of this save still holds a file in the folder (CI: ENOTEMPTY on .git/gilb-bridge-q-*). So this save's own git children end first (with a time limit), then each path is
 * deleted; a busy answer is tried again after an awaited wait of 100, 200, 400, 800 ms, one wait for all paths together. What is still there is told to the log by name and code only
 * (never the path: it holds the person's folder names), and the next save of this process removes it (removeOwnLeftovers).
 * `winWaitMs` (win32 only): how long the git ending may take; when it is not proven within it, or says "notProven", NOTHING is removed (a git that may still run
 * holds these files and may write to them), the names are told to the log, and false is returned so the caller keeps them in liveTemps. True: they were tried.
 * Off win32 (no `winWaitMs`) the wait is CLEANUP_END_GIT_MS and the cleanup goes on after it, as it always did.
 */
async function removeTemps(paths: readonly string[], endOwnGit: () => Promise<GitEnd>, o: Pick<GitSaveOptions, "log" | "onPhase" | "cleanupWait">, winWaitMs?: number): Promise<boolean> {
  const t0 = Date.now();
  let tries = 0;
  try {
    let timer: NodeJS.Timeout | undefined;
    let ended: GitEnd = "gone";
    try {
      ended = await Promise.race([
        endOwnGit(),
        new Promise<GitEnd>((resolve) => {
          timer = setTimeout(() => resolve(winWaitMs === undefined ? "gone" : "notProven"), winWaitMs ?? CLEANUP_END_GIT_MS);
          timer.unref();
        }),
      ]);
    } catch {
      /* an error of ending a git must not replace the save's result either */
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (ended === "notProven") {
      o.log?.(`git save: git may still be running, so ${paths.filter((p) => p !== "").map((p) => path.basename(p)).join(", ")} stay in place`);
      return false;
    }
    const failed = new Map<string, string>();
    let again = paths.filter((p) => p !== "");
    for (let round = 0; again.length > 0; round++) {
      tries++;
      for (const p of again) {
        try {
          fs.rmSync(p, { recursive: true, force: true });
          failed.delete(p);
        } catch (e) {
          failed.set(p, String((e as ErrLike)?.code ?? "error"));
        }
      }
      again = again.filter((p) => failed.has(p) && CLEANUP_RETRY_CODES.has(failed.get(p)!));
      if (again.length === 0 || round >= CLEANUP_WAITS_MS.length) break;
      try {
        await (o.cleanupWait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))))(CLEANUP_WAITS_MS[round]!);
      } catch {
        /* a wait that fails is no wait */
      }
    }
    if (failed.size > 0) o.log?.(`git save: could not remove ${[...failed].map(([p, code]) => `${path.basename(p)} (${code})`).join(", ")}; the next save removes it`);
  } catch {
    /* never throws */
  } finally {
    try {
      o.onPhase?.("cleanup", Date.now() - t0);
      o.onPhase?.("cleanup-tries", tries);
    } catch {
      /* a test's hook */
    }
  }
  return true;
}

/**
 * Removes what an earlier save of THIS process left in `dir` (a name that `wants` as a "directory" or a "file", made by this pid) and that no running save of this process owns (liveTemps).
 * lstat decides: a link, a junction or the wrong kind is never touched (and never followed). One try, no wait; a failed removal never stops the save.
 */
function removeOwnLeftovers(dir: string, pidOf: (name: string) => number, wants: (name: string) => "directory" | "file" | null, log?: (line: string) => void): void {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    const want = wants(n);
    if (!want || pidOf(n) !== process.pid) continue;
    const full = path.join(dir, n);
    if (liveTemps.has(full)) continue;
    try {
      const st = fs.lstatSync(full);
      if (want === "directory" ? !st.isDirectory() : !st.isFile()) continue;
      fs.rmSync(full, { recursive: want === "directory", force: true });
    } catch (e) {
      // Said, never told as removed (the name only: the path holds the person's folder names).
      log?.(`git save: could not remove ${n} (${String((e as ErrLike)?.code ?? "error")}); the next save tries again`);
    }
  }
}

/**
 * The oldest git the local save is built for. Why a floor: the save reads git's `cat-file --batch` answers and holds each to its request
 * (objectBatchVerifier); how git words and orders those answers has changed between releases (CI r8-9: 2.56 printed the size of one copy
 * and the bytes of another), so a git whose answers were never looked at is not trusted with "nothing corrupt was saved". 2.41 is the
 * oldest version the suite runs the save against (a wrapper that reports it, N4; the real gits here are 2.50.1 and 2.56.1, both with
 * recorded answers in gitSave.d4c.test.mjs). Raise it only with a recorded answer from the new floor.
 */
export const MIN_GIT_VERSION: readonly [number, number] = [2, 41];

/** The git version as [major, minor], or null. */
function gitVersionOf(text: string): [number, number] | null {
  const m = /git version (\d+)\.(\d+)/.exec(text);
  return m ? [Number(m[1]), Number(m[2])] : null;
}
/** Most bytes read back from git in one `cat-file --batch` call of the secret scan. */
const GIT_SCAN_BATCH_BYTES = 64 * 1024 * 1024;

// ---------------------------------------------------------------------------------------------------------------------------
// VERIFIED TIP (P.Turn.NoDelay) -- the bridge's own record of the last commit whose whole reach (the commit, and every tree and blob its tree reaches) was hashed.
// Kept in the bridge's private folder, one file per repo (sha256 of the repo's git dir, like the "told" file). A save whose parent is the verified tip hashes only
// what the new tree reaches and the parent's tree does not (`rev-list --objects <newTree> --not <parentTree>`); any other parent gets the full check. The tip is
// written only after a check passed and the ref is written; any refusal, heal, sweep problem or failed re-hash clears it. A background job re-hashes the tip's whole reach
// while the bridge is idle; it is ended (and waited for) when the next save starts, so it never runs with a save of the same repo, and its git is a child process, with the
// hashing done in small steps between event-loop turns.
export const GIT_REHASH_IDLE_MS = 1500;
const GIT_REHASH_MAX_MS = 10 * 60 * 1000;
const verifiedTipFile = (privateDir: string, gitDir: string): string => path.join(privateDir, "verified", `${crypto.createHash("sha256").update(gitDir).digest("hex").slice(0, 32)}.json`);
const OBJECT_ID_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
export function readVerifiedTip(file: string): string | null {
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8")) as { tip?: unknown };
    return typeof j.tip === "string" && OBJECT_ID_RE.test(j.tip) ? j.tip : null;
  } catch {
    return null;
  }
}
function writeVerifiedTip(file: string, tip: string): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ tip }), { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, file);
  } catch {
    /* no tip: the next save checks everything */
  }
}
/** Removes the record; with `only`, only while it still names that commit (a re-hash never clears a newer save's tip). */
function clearVerifiedTip(file: string, only?: string): void {
  try {
    if (only !== undefined && readVerifiedTip(file) !== only) return;
    fs.rmSync(file, { force: true });
  } catch {
    /* an unreadable record is never trusted by readVerifiedTip anyway */
  }
}
/** How many files under objects/ are not plain, single-link object files (read only; the re-hash opens none of them). */
function objectFilesNotPlain(gitDir: string, algo: "sha1" | "sha256", max = GIT_DIR_SCAN_MAX): number {
  const restLen = algo === "sha256" ? 62 : 38;
  const objects = path.join(gitDir, "objects");
  let bad = 0;
  let seen = 0;
  const look = (dir: string, loose: boolean) => {
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (++seen > max) throw new Error("too many files");
      const st = fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false });
      if (!st) continue;
      if (!st.isFile()) bad++;
      else if (st.nlink > 1 && (loose ? name.length === restLen : /\.(?:pack|idx|rev)$/.test(name))) bad++;
    }
  };
  for (const xx of fs.readdirSync(objects)) if (/^[0-9a-f]{2}$/.test(xx)) look(path.join(objects, xx), true);
  look(path.join(objects, "pack"), false);
  return bad;
}
const rehashJobs = new Map<string, { owner: unknown; cancel: () => Promise<void>; done: Promise<void>; start: () => void }>();
/** Ends the background re-hash of this repo, if one is waiting or running, and waits until it is gone. */
export async function cancelRehash(gitDir: string): Promise<void> {
  await rehashJobs.get(gitDir)?.cancel();
}
/** Ends every background re-hash that belongs to this owner (a bridge's set of git children), and waits. */
export async function cancelRehashesOf(owner: unknown): Promise<void> {
  await Promise.all([...rehashJobs.values()].filter((j) => j.owner === owner).map((j) => j.cancel()));
}
/** Resolves when the background re-hash of this repo (if any) has ended. */
export function rehashDone(gitDir: string): Promise<void> {
  return rehashJobs.get(gitDir)?.done ?? Promise.resolve();
}
/** TEST-ONLY: starts the waiting re-hash of this repo now (instead of after the idle wait) and resolves when it has ended. */
export function rehashNow(gitDir: string): Promise<void> {
  const j = rehashJobs.get(gitDir);
  j?.start();
  return j?.done ?? Promise.resolve();
}
/** A re-hash git that could not be proven gone when its job was let go, per repo: no new re-hash of that repo starts until it has exited. */
const REHASH_LET_GO = new Map<string, ChildProcess>();
function scheduleRehash(a: { algo: "sha1" | "sha256"; gitDir: string; folder: string; tip: string; tipFile: string; git: GitExe; hard: string[]; env: NodeJS.ProcessEnv; idleMs: number; owner: Set<ChildProcess> | undefined; end: EndGitTreeOptions; spawn: typeof spawn; maxMs: number }): void {
  const letGo = REHASH_LET_GO.get(a.gitDir);
  if (letGo) {
    if (!hasExited(letGo)) return;
    REHASH_LET_GO.delete(a.gitDir);
  }
  let cancelled = false;
  /** Set when the time cap ended the git: that is no failure of the check, so the tip is kept (as when SIGTERM made the code null). */
  let capped = false;
  let started = false;
  let child: ChildProcess | null = null;
  let timer: NodeJS.Timeout | null = null;
  let finish!: () => void;
  const done = new Promise<void>((r) => (finish = r));
  const mine = a.owner ?? new Set<ChildProcess>();
  /** One git; resolves with its exit code, or null when it was ended by a signal. */
  const gitRun = (args: string[], onData: (b: Buffer, c: ChildProcess) => void, input?: string) =>
    new Promise<number | null>((resolve, reject) => {
      const c = a.spawn(a.git.bin, [...a.hard, "--git-dir", a.gitDir, "--work-tree", a.folder, ...args], { cwd: os.tmpdir(), env: a.env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
      if (a.git.direct) DIRECT_GIT.add(c);
      child = c;
      mine.add(c);
      c.once("close", () => mine.delete(c));
      if (a.end.platform === "win32") watchGit(c, { args, partial: repoIsPartial(a.gitDir) });
      // After a cancel or the time cap the result is dropped, but the output is still read, so the git is never held back by a full pipe (and its `end` can come).
      c.stdout!.on("data", (b: Buffer) => {
        if (cancelled || capped) return;
        onData(b, c);
      });
      c.on("error", reject);
      c.on("close", (code, signal) => resolve(signal ? null : code));
      // The result is the git's exit; a failed read or write on its pipes (EPIPE when it exits before it has read the id list) adds nothing to that and must not go uncaught.
      c.stdin!.on("error", () => undefined);
      c.stdout!.on("error", () => undefined);
      c.stdin!.end(input);
    });
  const body = async (): Promise<void> => {
    // A look (lstat only, nothing is changed, unlike the save's sweep) before any git reads an object: a link, pipe, folder, or hard-linked object file is not opened by a git here; the tip is cleared and the next save's sweep deals with it.
    let sweepProblems = 1;
    try {
      sweepProblems = objectFilesNotPlain(a.gitDir, a.algo);
    } catch {
      /* not trusted: cleared below */
    }
    if (sweepProblems > 0) return clearVerifiedTip(a.tipFile, a.tip);
    const out: Buffer[] = [];
    const code = await gitRun(["rev-list", "--objects", "--no-walk=unsorted", `${a.tip}^{tree}`], (b) => out.push(b));
    if (cancelled || capped || code === null) return;
    if (code !== 0) return clearVerifiedTip(a.tipFile, a.tip);
    const ids = new Set<string>([a.tip]);
    for (const l of Buffer.concat(out).toString("utf8").split("\n")) {
      const id = l.split(" ")[0]!;
      if (OBJECT_ID_RE.test(id)) ids.add(id);
    }
    const ver = objectBatchVerifier([...ids], (id) => (id.length === 64 ? "sha256" : "sha1"));
    const code2 = await gitRun(
      ["cat-file", "--batch"],
      (b, c) => {
        ver.push(b);
        // Hash a piece, then let the event loop run before the next one.
        c.stdout!.pause();
        setImmediate(() => c.stdout!.resume());
      },
      ver.input,
    );
    if (cancelled || capped || code2 === null) return;
    if (code2 !== 0) return clearVerifiedTip(a.tipFile, a.tip);
    const r = ver.finish();
    if (r.error || r.bad.length > 0) clearVerifiedTip(a.tipFile, a.tip);
  };
  const end = () => {
    if (timer) clearTimeout(timer);
    if (rehashJobs.get(a.gitDir) === job) rehashJobs.delete(a.gitDir);
    finish();
  };
  const run = (): void => {
    if (cancelled || started) return;
    started = true;
    const cap = setTimeout(() => {
      capped = true;
      if (child) void endGitTree(child, a.end);
    }, a.maxMs);
    cap.unref();
    void body()
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(cap);
        end();
      });
  };
  const job = {
    owner: a.owner,
    done,
    start: () => {
      if (timer) clearTimeout(timer);
      run();
    },
    cancel: async () => {
      cancelled = true;
      if (!started) return end();
      // A git that cannot be proven gone must not hold the next save up for ever: the job is let go (the re-hash only reads, and says nothing when it is cut off).
      if (child && (await endGitTree(child, a.end).catch((): GitEnd => "gone")) === "notProven") {
        REHASH_LET_GO.set(a.gitDir, child);
        return end();
      }
      // "Gone" but no close (a process behind a starter holding the pipes) would keep `done` open for ever: one end step, then the job is let go.
      let wait: NodeJS.Timeout | undefined;
      await Promise.race([done, new Promise<void>((r) => (wait = setTimeout(r, a.end.waitMs ?? GIT_END_STEP_MS)))]);
      clearTimeout(wait);
      end();
    },
  };
  void rehashJobs.get(a.gitDir)?.cancel();
  rehashJobs.set(a.gitDir, job);
  timer = setTimeout(run, Math.max(0, a.idleMs));
  timer.unref();
}

/**
 * The text with the bridge's absolute paths made relative: the project folder and what is under it (`/w/proj/.git/config` -> `.git/config`, the folder itself -> `.`), the bridge's
 * private folder (-> `a private git folder the bridge keeps`, with nothing of its place or of what is under it), and git's own program path in `Command failed: <program> <args>`
 * (-> the program's file name); `\` after the folder becomes `/`. A path of anything else, and a sibling whose name only starts like the folder's, is left as it is.
 * Letter case is matched loosely where the file system ignores it (darwin and win32; `o.platform` is for tests).
 * WHY: a refusal is shown to the person and logged, git's own words in it (a config error names its file) and a file system error carry the full path, and a path holds the person's
 * folder names and the place of the bridge's state. Node words a git that failed with no message of its own as `Command failed: <path of git> <args>`.
 */
export function withoutAbsolutePaths(text: string, o: { folder: string; privateDir: string; gitBin?: string; platform?: string }): string {
  const esc = (p: string) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const platform = o.platform ?? process.platform;
  const loose = platform === "darwin" || platform === "win32";
  const forms = (p: string) => [...new Set([p.replace(/[\\/]+$/, ""), p.replace(/[\\/]+$/, "").replace(/\\/g, "/")])].filter((x) => x !== "");
  const swap = (t: string, dir: string, whole: string, under: (rest: string) => string) => {
    for (const f of forms(dir)) t = t.replace(new RegExp(`${esc(f)}(?:[\\\\/]([^\\s'"]*))?(?![A-Za-z0-9._-])`, loose || /^[A-Za-z]:/.test(f) ? "gi" : "g"), (_m, rest: string | undefined) => (rest === undefined ? whole : under(rest.replace(/\\/g, "/"))));
    return t;
  };
  const realOf = (p: string) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return p;
    }
  };
  let t = text;
  // First, before any folder is made relative: the program may stand inside one of them. A program path can hold spaces (`C:\Program Files\Git\cmd\git.exe`), so the generic form runs to the first separator-then-`git` followed by a space.
  if (o.gitBin && /[\\/]/.test(o.gitBin)) t = t.replace(new RegExp(esc(o.gitBin), loose ? "gi" : "g"), () => path.basename(o.gitBin!.replace(/\\/g, "/")));
  t = t.replace(/(Command failed: )[^\n]*?[\\/](git(?:\.exe)?)(?= |$)/gi, "$1$2");
  const mine = "a private git folder the bridge keeps";
  // What follows the path in the text is kept when it is closing punctuation (`(/s/git/no-hooks)`), not part of a name.
  const tail = (rest: string) => `${mine}${/[)\]}>,;:]+$/.exec(rest)?.[0] ?? ""}`;
  // The longest path first: the bridge's folder may be inside the project's, or the project's inside the bridge's, and the shorter one would take the prefix of the longer.
  const places: [string, string, (rest: string) => string][] = [
    [o.privateDir, mine, tail],
    [realOf(o.privateDir), mine, tail],
    [realOf(o.folder), ".", (r) => r],
    [o.folder, ".", (r) => r],
  ];
  for (const [dir, whole, under] of places.sort((a, b) => b[0].length - a[0].length)) t = swap(t, dir, whole, under);
  return t;
}

/**
 * Saves the turn's folder as one commit. Never throws; a failure is { ok: false, reason }.
 * When the save finds a damaged object and heals it (a verified good copy put in place, the bad file set aside in
 * .git/gilb-quarantine/<id>), the save goes on: it is run once more, from the start, over the healed repo (no refusal, `healed` lists what was done).
 * A refusal never carries an absolute path (see withoutAbsolutePaths).
 */
export async function saveTurnToGit(o: GitSaveOptions): Promise<GitSaveResult> {
  const r = await saveWithHealing(o);
  return r.ok ? r : { ...r, reason: withoutAbsolutePaths(r.reason, { folder: o.folder, privateDir: o.privateDir, ...(o.gitBin !== undefined ? { gitBin: o.gitBin } : {}), ...(o.platform !== undefined ? { platform: o.platform } : {}) }) };
}

async function saveWithHealing(o: GitSaveOptions): Promise<GitSaveResult> {
  const first = await saveOnce(o, false);
  if (!(first as { healedRetry?: string[] }).healedRetry) return first;
  const notes = (first as unknown as { healedRetry: string[] }).healedRetry;
  const again = await saveOnce(o, true);
  if (again.ok) return { ...again, healed: [...notes, ...(again.healed ?? [])] };
  return again;
}

async function saveOnce(o: GitSaveOptions, retried: boolean): Promise<GitSaveResult> {
  const platform = o.platform ?? process.platform;
  /** The git to run. On win32, when none was given, the real git.exe behind the starter (see resolveRealGit) once it is found; until then, or when it is not found, the git found by name, which proves nothing by its pid. */
  let git: GitExe = { bin: o.gitBin ?? "git", direct: false };
  let timeout = o.timeoutMs ?? GIT_TIMEOUT_MS;
  const now = o.now ?? Date.now;
  const identity = o.identity ?? { ...GIT_DEFAULT_IDENTITY };
  let excludes = "";
  let callFile = "";
  // The quarantine of this save (D4c): a folder for new objects and a copy of the index, both inside .git; removed in `finally`.
  let qDir = "";
  let qIndex = "";
  /** The private git dir of this save's `git add` (see makePrivateAddGitDir); removed in `finally`. */
  let addDir = "";
  /** The nested repos this save left out (see planNestedRepos), as the result lists them: every save says so, whether or not it told before. */
  let leftOut: { path: string; reason: string }[] = [];
  /** Ends this save's own git children (set once they can exist); the cleanup in `finally` waits on it. */
  let endOwnGit: () => Promise<GitEnd> = async () => "gone";
  /** How long the cleanup waits for that ending (win32 only: two end steps and the old margin; see removeTemps). */
  let cleanupWaitMs: number | undefined;
  /** The names this save put in liveTemps: released when the memory of its unproven git is cleared (see stillUnproven), so the next save's removeOwnLeftovers can remove them. */
  const myTemps = new Set<string>();
  /** Set when a git of this save was cut by Node for too much output: its end can never be proven, so the refusals of this save say "restart". */
  let neverProven = false;
  const mayRun = () => new GitRefused(neverProven ? GIT_MAY_RUN_NEVER : GIT_MAY_RUN);
  const live = (n: string) => {
    liveTemps.add(n);
    myTemps.add(n);
  };
  /** Set once the repo is known: any refusal or failure of this save clears the verified tip (the next save checks everything). */
  let clearTipOnFailure = (): void => undefined;
  try {
    fs.mkdirSync(o.privateDir, { recursive: true, mode: 0o700 });
    const folder = fs.realpathSync.native(o.folder);
    // FIRST, before anything that could touch the folder or its leftovers: a git of an earlier save of THIS folder that is still not proven gone refuses this save and changes nothing.
    // Once all of them are proven, the memory is cleared and the earlier save's names are released, which is what lets the removal just below take them.
    // The keys are taken before any git of this save starts (and again before each one, see `run`: a repo that `git init` makes has no inode before it).
    const repoKeys: string[] | undefined = platform === "win32" ? [] : undefined;
    const takeKeys = () => {
      if (repoKeys) for (const k of repoKeysOf(folder, platform)) if (!repoKeys.includes(k)) repoKeys.push(k);
    };
    takeKeys();
    if (repoKeys) {
      const still = stillUnproven(repoKeys);
      if (still.length > 0) {
        o.log?.(`git save: refused, a git of an earlier save of this project may still be running (${still.map((g) => `pid ${g.pid ?? "unknown"}, ${g.sub}`).join("; ")})`);
        throw new GitRefused(still.some((g) => g.never) ? GIT_MAY_RUN_NEVER : GIT_MAY_RUN);
      }
    }
    // Before any git call and before any read of the config files: git would read them whole, and a pipe in their place blocks. Only when .git is a real folder: any other .git has its own refusal below.
    const dotGit = fs.lstatSync(path.join(folder, ".git"), { throwIfNoEntry: false });
    if (dotGit?.isDirectory()) {
      const why = configFileProblem(path.join(folder, ".git"));
      if (why) throw new GitRefused(why);
    }
    // The git found by name, and the PATH every git call of this save gets (an explicit gitBin is a test's own and is left alone). The system's own rules for PATH apply unless a test fakes a win32 save (testWin.realpath).
    const pathPlatform = o.testWin?.realpath ? platform : process.platform;
    const byName = o.gitBin === undefined ? findGitByName({ env: o.env, platform: pathPlatform, folder, keepOut: o.keepOutOfPath, realpath: o.testWin?.realpath }) : null;
    if (byName) {
      if (byName.bin === null || !byName.value) throw new GitRefused("git is not installed on this computer (or not on the bridge's PATH), so nothing was saved.");
      git = { bin: byName.bin, direct: false };
    }
    const filteredEnv = byName ? withGitPath(o.env, byName, pathPlatform) : o.env;
    // An excludes file an earlier save of this process left (its cleanup was refused): regular files of this pid only, none a running save owns.
    removeOwnLeftovers(o.privateDir, (n) => Number(/^excludes-(\d+)-/.exec(n)?.[1]), (n) => (/^excludes-\d+-[0-9a-f]{12}$/.test(n) ? "file" : null), o.log);
    removeOwnLeftovers(o.privateDir, (n) => Number(/^addgit-(\d+)-/.exec(n)?.[1]), (n) => (/^addgit-\d+-[0-9a-f]{12}$/.test(n) ? "directory" : null), o.log);
    const nul = gitEmptyFile(o.privateDir, platform);
    const env = gitHardenedEnv(filteredEnv, identity, nul);
    if (platform === "win32" && o.gitBin === undefined) {
      // Once per process; a git inside the repo folder is refused here, per save, since the same git serves every folder (a code turn could plant one).
      const found = o.testWin?.direct !== undefined ? { bin: git.bin, direct: o.testWin.direct } : await realGitOf({ env: filteredEnv, privateDir: o.privateDir, starter: byName!.bin!, realpath: o.testWin?.realpath });
      if (found && (!found.direct || o.testWin?.direct !== undefined || usableRealGit(found, folder, o.privateDir, o.testWin?.realpath))) git = found;
    }
    // The excludes of THIS save: the default list, plus the subfolders that must not be saved here. A file of its own, removed after.
    const exclude = [...new Set((o.exclude ?? []).map((e) => e.replace(/^\/+|\/+$/g, "")).filter((e) => e !== "" && !e.split("/").includes("..")))];
    excludes = path.join(o.privateDir, `excludes-${process.pid}-${crypto.randomBytes(6).toString("hex")}`);
    live(excludes);
    fs.writeFileSync(excludes, [...DEFAULT_GITIGNORE, ...exclude.map((e) => `/${e.replace(/([\\*?[\]!#])/g, "\\$1")}/`)].join("\n") + "\n", { mode: 0o600, flag: "wx" });
    // Hooks: a place that cannot hold any. On Windows, an empty folder of the bridge's own, checked empty before each save.
    const hooks = gitNoHooksPath(o.privateDir, platform);
    const hooksPath = hooks.path;
    if (hooks.notEmpty) return { ok: false, reason: `The bridge's empty hooks folder is not empty (${hooksPath}), so nothing was saved.` };
    const hard = gitHardenedArgs(hooksPath, excludes, nul);

    let gitDir = gitDirOf(folder);
    // A background re-hash of this repo ends (and is waited for) before anything of this save runs: the two never run together.
    if (gitDir) await cancelRehash(gitDir);
    const tipFileOf = () => verifiedTipFile(o.privateDir, gitDir!);
    const clearTip = () => {
      if (gitDir) clearVerifiedTip(tipFileOf());
    };
    clearTipOnFailure = clearTip;
    // A call record an earlier, killed save left: read BEFORE this save's own first git call replaces it.
    let rec: GitCallRecord | null = null;
    if (gitDir) {
      try {
        const j = JSON.parse(fs.readFileSync(gitCallFile(o.privateDir, gitDir), "utf8")) as GitCallRecord;
        if (Number.isInteger(j.pid) && j.pid > 0 && Number.isFinite(j.start) && Number.isFinite(j.limit) && j.gitDir === gitDir) rec = j;
      } catch {
        rec = null;
      }
    }
    /** The recorded git is proven gone: its pid is. On win32 only a record that says directGit counts, because the pid of a git started by name may be a starter's, which can end while the real git behind it still holds the lock; without that mark no lock is removed on the strength of the pid. */
    const recGone = (r: GitCallRecord): boolean => pidGone(r.pid) && (platform !== "win32" || r.directGit === true);
    // The bridge's own temporary ref file, left when it was killed mid-write: removed (it is the bridge's by its name and record).
    if (gitDir) {
      try {
        for (const n of fs.readdirSync(gitDir)) {
          if (!OWN_REF_TMP.test(n) && !OWN_QUARANTINE.test(n)) continue;
          const pid = Number(n.split("-")[3]);
          // Named by the BRIDGE's pid (no starter in between), but on win32 a git of that bridge may still live and hold the folder: one try, a failure is ignored (the catch below), as it always was.
          if (pid !== process.pid && pidGone(pid)) fs.rmSync(path.join(gitDir, n), { force: true, recursive: true }); // rmSync recursive removes a link itself and never follows it (lstat-based walk, also in node 22's std::filesystem::remove_all)
        }
      } catch {
        /* the walk below reports what it must */
      }
      // The leftovers of THIS process (a cleanup that was refused, a busy file on Windows): a real folder for q-, a regular file for index- and its .lock, never a link; none a running save owns.
      removeOwnLeftovers(gitDir, (n) => Number(n.split("-")[3]), (n) => (!OWN_QUARANTINE.test(n) ? null : n.startsWith("gilb-bridge-q-") ? "directory" : "file"), o.log);
    }
    let attrSource: string | null = null;
    const t0 = now();
    let phaseAt = Date.now();
    /** TEST-ONLY timing: the time since the last mark, told to o.onPhase under `name`. */
    const mark = (name: string) => {
      const n = Date.now();
      o.onPhase?.(name, n - phaseAt);
      phaseAt = n;
    };
    /** Every git this save starts, so it can be ended and waited for before an object file is moved (and by close()). */
    const liveGit = o.children ?? new Set<ChildProcess>();
    /** Only the git of THIS save: o.children is shared by every save of the bridge (two folders are saved at once), and the cleanup must not end another folder's git. */
    const ownGit = new Set<ChildProcess>();
    const track = (child: ChildProcess, args: readonly string[]) => {
      if (git.direct) DIRECT_GIT.add(child);
      if (platform === "win32") watchGit(child, { args, partial: repoIsPartial(gitDir), keys: repoKeys, release: () => myTemps.forEach((n) => liveTemps.delete(n)) });
      liveGit.add(child);
      ownGit.add(child);
      child.once("close", () => {
        liveGit.delete(child);
        ownGit.delete(child);
      });
    };
    /** Set once a git of this save could not be proven gone (see endGitTree). From then on no git of the save starts, nothing is moved, and the cleanup and the lock removal leave everything as it is. */
    let gitNotGone = false;
    const endOpts: EndGitTreeOptions = { platform, env: o.env, taskkill: o.testWin?.taskkill, ...(o.testWin?.endStepMs !== undefined ? { waitMs: o.testWin.endStepMs } : {}) };
    if (platform === "win32") cleanupWaitMs = (o.testWin?.endStepMs ?? GIT_END_STEP_MS) + CLEANUP_END_GIT_MS;
    const stdSpawn = (o.testWin?.spawn ?? spawn) as typeof spawn;
    /** Ends every git process of THIS save and waits for its exit (o.children is the bridge's, shared by saves of other folders: theirs are not touched). Nothing of this save may hold an object file while it is moved: when a git is not proven gone the save is refused here. */
    const endGit = async (set: Set<ChildProcess> = ownGit): Promise<void> => {
      // The start of the save ends the re-hash of this repo too; a re-hash cannot have been queued since, except when there was no repo yet at the start (a folder whose .git was removed and made again), so this asks again at no cost.
      if (gitDir && set === ownGit) await cancelRehash(gitDir);
      if (gitNotGone || (await endGitChildren(set, endOpts)) === "notProven") {
        gitNotGone = true;
        throw mayRun();
      }
    };
    endOwnGit = () => (gitNotGone ? Promise.resolve<GitEnd>("notProven") : endGitChildren(ownGit, endOpts));
    let total = GIT_SAVE_TOTAL_MS;
    // Set once the quarantine exists: git then writes its new objects and its index there and only READS the repo's own (see below).
    let qEnv: NodeJS.ProcessEnv = {};
    const win = platform === "win32";
    const stepMs = o.testWin?.endStepMs ?? GIT_END_STEP_MS;
    const execGit = (o.testWin?.execFile ?? execFile) as typeof execFile;
    /** Whether the real git was looked for again after an ENOENT (once per save). */
    let refound = false;
    /** The private git dir of `git add` and what runs in it (see makePrivateAddGitDir); set just before the first call that reads or writes the work tree. */
    let privEnv: NodeJS.ProcessEnv | null = null;
    /**
     * One git call. `real`: against the repo's own index and objects (before the quarantine, and for the repair), not the quarantine. "private": the call reads the work tree (`add`, and the
     * `reset` and `rm --cached` that undo part of it), so it runs in the private git dir with the quarantine's objects and index copy; the real .git/config, info/attributes and hooks are not read.
     */
    const run: GitRun = (args, input, real = false, okCodes, withoutEnv) =>
      new Promise((resolve, reject) => {
        if (gitNotGone) return reject(mayRun());
        const left = total - (now() - t0);
        if (left <= 0) return reject(new GitRefused(`The save took longer than ${Math.round(total / 1000)} s in all and was stopped, so nothing was saved.`));
        const limit = Math.min(timeout, left);
        // WHY no --git-dir for a private call: a command-line --git-dir beats GIT_DIR, and it would send the call back to the real .git.
        if (real === "private" && !privEnv) return reject(new GitRefused("The bridge's private git folder is not ready, so nothing was saved."));
        const base = real === "private" ? [] : gitDir ? ["--git-dir", gitDir, "--work-tree", folder] : [];
        const attr = attrSource ? [`--attr-source=${attrSource}`] : [];
        o.onGitRun?.(args, timeout);
        o.testWin?.onLimit?.(args, limit);
        takeKeys();
        const startedAt = Date.now();
        const direct = git.direct;
        /** What the refusal says of a git that was stopped for its time limit: proven gone (the usual words) or not. */
        const limitText = (proven: boolean) =>
          limit < timeout
            ? `The save took longer than ${Math.round(total / 1000)} s in all and ${proven ? "was stopped" : "git may still be running"}, so nothing was saved.`
            : `git took longer than ${Math.round(timeout / 1000)} s and ${proven ? "was stopped" : "may still be running"}, so nothing was saved.`;
        let timedOut = false;
        /** Set when no call back came within an end step after the exit: the refusal was made by the timer, and a call back that comes later changes nothing. */
        let gaveUp = false;
        let timer: NodeJS.Timeout | undefined;
        // On win32 no `timeout` and no `killSignal` go to execFile: Node's kill ends only the starter's process and leaves the real git running, so the bridge's own timer ends the whole tree (endGitTree) and the answer is the same refusal as a kill by `timeout` gives elsewhere.
        const child = execGit(git.bin, [...hard, ...base, ...attr, ...args], { cwd: o.privateDir, env: real === "private" ? (withoutEnv ? Object.fromEntries(Object.entries(privEnv!).filter(([k]) => !withoutEnv.includes(k))) : privEnv!) : real === true ? env : typeof real === "object" ? { ...env, ...real } : { ...env, ...qEnv }, ...(win ? {} : { timeout: limit, killSignal: "SIGTERM" as const }), maxBuffer: 256 * 1024 * 1024, encoding: "buffer", windowsHide: true }, (err, stdout, stderr) => {
          if (timer) clearTimeout(timer);
          if (watchLock) clearInterval(watchLock);
          try {
            const x = err as ExecFileException | null;
            o.onGitDone?.(args, { ms: Date.now() - startedAt, code: x ? (x.code ?? null) : 0, signal: x?.signal ?? null, killed: timedOut || (x?.killed ?? false) });
          } catch {
            /* a test's hook */
          }
          // Our own timer is ending this git, or gave up on it: its result (and the record's removal) comes from there.
          if (timedOut || gaveUp) return;
          // Node killed git for too much output: on win32 that was a kill of one process, so unless that process IS git, git may still be running; and for either, what the git's end shows is no proof any more.
          const cut = win && (err as ExecFileException | null)?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
          if (cut) {
            GIT_FACTS.get(child)!.proofOff = true;
            neverProven = true;
          }
          const unproven = cut && !direct;
          if (unproven) {
            gitNotGone = true;
            rememberUnproven(child);
          }
          // Inside a callback a throw would be an uncaught exception, and this promise would never settle: the call record of a git that has ended is only cleanup (a stale one proves nothing without a lock that matches it).
          try {
            if (callFile && !unproven) fs.rmSync(callFile, { force: true });
          } catch {
            /* left; the next call of this folder replaces it */
          }
          if (unproven) return reject(mayRun());
          if (err) {
            const e = err as ExecFileException;
            // An exit code that is an answer (`check-ignore` exits 1 when nothing it was given is ignored).
            if (typeof e.code === "number" && okCodes?.includes(e.code)) return resolve(stdout);
            if (e.code === "ENOENT") {
              // The real git found earlier is not there any more (an update replaced it): look for it once more, then go on with what is found.
              if (win && git.direct && o.testWin?.direct === undefined && !refound) {
                refound = true;
                void realGitOf({ env: filteredEnv, privateDir: o.privateDir, starter: byName!.bin!, realpath: o.testWin?.realpath }, true)
                  .then((g) => {
                    git = usableRealGit(g, folder, o.privateDir, o.testWin?.realpath) ? g : { bin: o.gitBin ?? byName!.bin!, direct: false };
                    return run(args, input, real);
                  })
                  .then(resolve, reject);
                return;
              }
              return reject(new GitRefused("git is not installed on this computer (or not on the bridge's PATH), so nothing was saved."));
            }
            // Another git holds a lock (two saves at once, or the person's own git): say "busy", never "remove the file manually".
            if (/\.lock'?:? File exists|Unable to create .*\.lock|remove the file manually|Another git process seems to be running/i.test(String(stderr ?? ""))) return reject(new GitRefused("Another git is busy in this project, so nothing was saved this time."));
            if (e.killed) return reject(new GitRefused(limitText(true)));
            return reject(new GitRefused(`git failed: ${String(stderr ?? "").trim().split("\n").slice(-1)[0] || e.message}`));
          }
          resolve(stdout);
        });
        track(child, args);
        let watchLock: NodeJS.Timeout | null = null;
        if (win) {
          timer = setTimeout(() => {
            // Exited already: nothing to end, and its call back (it comes on 'close') brings the real result (a git that finishes just before the limit is a success).
            // But no close ever comes while a process behind a starter holds the pipes, and `timeout` is not passed here: so the call back gets one end step, then git is not proven gone.
            if (child.exitCode !== null || child.signalCode !== null) {
              timer = setTimeout(() => {
                gaveUp = true;
                gitNotGone = true;
                rememberUnproven(child);
                if (watchLock) clearInterval(watchLock);
                reject(new GitRefused(limitText(false)));
              }, stepMs);
              return;
            }
            timedOut = true;
            void endGitTree(child, endOpts).then((ended) => {
              if (watchLock) clearInterval(watchLock);
              if (ended === "notProven") gitNotGone = true;
              else {
                try {
                  if (callFile) fs.rmSync(callFile, { force: true });
                } catch {
                  /* left; the next call of this folder replaces it */
                }
              }
              reject(new GitRefused(limitText(ended === "gone")));
            });
          }, limit);
        }
        if (gitDir && child.pid !== undefined) {
          // Written down before the call can touch the repo, so a kill of the bridge AND git leaves proof of whose lock it is.
          callFile = gitCallFile(o.privateDir, gitDir);
          // A call against the quarantine's index locks that copy (named after this save and removed with it), not .git/index.lock.
          const locksRealIndex = INDEX_LOCKING.has(args[0] ?? "") && (real === true || (real === false && !qIndex));
          const record: GitCallRecord = { pid: child.pid, start: now(), limit, gitDir, ...(direct ? { directGit: true } : {}), ...(locksRealIndex ? { takesIndexLock: true } : {}) };
          try {
            writeCallRecord(callFile, record);
          } catch {
            callFile = "";
          }
          if (callFile && locksRealIndex) {
            // This call takes git's index lock: note that exact file as soon as it appears.
            const gd = gitDir;
            const cf = callFile;
            let watcher: fs.FSWatcher | null = null;
            const look = () => {
              const id = lockIdentity(gd, "index.lock");
              if (!id) return;
              // Only a lock born after this call began is its own (one already there is another git's, FN3).
              if (id.birth > 0 && id.birth < record.start - 5) return;
              if (watchLock) clearInterval(watchLock);
              watchLock = null;
              watcher?.close();
              watcher = null;
              try {
                writeCallRecord(cf, { ...record, locks: [id] });
              } catch {
                /* no proof then: the lock, if left, is reported, never removed */
              }
            };
            watchLock = setInterval(look, 10);
            try {
              // An event as soon as the lock appears; the 10 ms look is the fallback where events are late or missing.
              watcher = fs.watch(gd, { persistent: false }, (_t, name) => {
                if (name === "index.lock") look();
              });
              child.once("exit", () => {
                watcher?.close();
                watcher = null;
              });
            } catch {
              watcher = null;
            }
            look();
          }
        }
        // WHY: a git that exits before it has read all of its stdin (a big name list) makes this write fail with EPIPE as an 'error' of the stream. With no listener that is an uncaught error;
        // the call's own result comes from the exit (execFile's call back), so the write error is only noise. stdout and stderr: a read error of the pipe is no different.
        child.stdin?.on("error", () => undefined);
        child.stdout?.on("error", () => undefined);
        child.stderr?.on("error", () => undefined);
        if (input !== undefined) child.stdin?.end(input);
        else child.stdin?.end();
      });

    let version = gitVersionCache.get(git.bin);
    if (version === undefined) {
      version = gitVersionOf((await run(["version"])).toString("utf8"));
      gitVersionCache.set(git.bin, version);
    }
    if (!version || version[0] < MIN_GIT_VERSION[0] || (version[0] === MIN_GIT_VERSION[0] && version[1] < MIN_GIT_VERSION[1])) {
      return {
        ok: false,
        reason: `This computer's git is ${version ? `version ${version[0]}.${version[1]}` : "a version the bridge cannot read"}, and the bridge saves only with git ${MIN_GIT_VERSION[0]}.${MIN_GIT_VERSION[1]} or newer, because it checks every object git hands back and has not been tested with older answers, so nothing was saved and nothing was changed. Update git and try again.`,
      };
    }
    let made = false;
    if (!gitDir) {
      await run(["-c", "init.defaultBranch=main", "init", "--quiet", "--template=", folder]);
      made = true;
      gitDir = gitDirOf(folder);
      if (!gitDir) return { ok: false, reason: "git init made no repo." };
      const afterInit = configFileProblem(gitDir);
      if (afterInit) throw new GitRefused(afterInit);
      // Run the init's branch name again, for a git older than init.defaultBranch.
      await run(["symbolic-ref", "HEAD", "refs/heads/main"]);
    }
    // Before any git that reads or writes the repo: no link, pipe or hard link anywhere in it, and no pointer elsewhere.
    const before = scanGitDir(gitDir);
    checkGitDirLayout(gitDir);
    // GOOD COPIES AND SETTING ASIDE (D4c). One rule for every fix below: no object file is ever deleted. A good copy is made first and
    // hashed back to its id; only then is the bad file moved (its bytes copied, for a plain file) into .git/gilb-quarantine/<id>, and the
    // good copy renamed onto the name (a rename replaces the name in one step and never writes through a link there).
    // Sources of a good copy, in this order: a work-tree file whose bytes hash to the blob (no filters), then the index (a tree is rebuilt by
    // `git write-tree --missing-ok` over a COPY of the index into an empty object folder, and is taken only if the id is the same), then a
    // loose file of an alternate object folder. Why not `git hash-object -w`: git finds the bad file, believes the object is there, and
    // writes nothing.
    const objectAlgo = objectFormatOf(gitDir);
    const objPathOf = (id: string) => path.join(gitDir!, "objects", id.slice(0, 2), id.slice(2));
    const objShown = (id: string) => `.git/objects/${id.slice(0, 2)}/${id.slice(2)}`;
    const holdRoot = path.join(gitDir, "gilb-quarantine");
    /** Moves a bad name's bytes to .git/gilb-quarantine/<label>. A plain file is copied (O_EXCL; its name then goes, or is replaced by the caller), anything else (a link, a pipe) is renamed there, never opened. Returns the shown path, or null when there was nothing at the name. */
    const setAside = (file: string, label: string, replacing: boolean): string | null => {
      const st = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!st) return null;
      const hst = fs.lstatSync(holdRoot, { throwIfNoEntry: false });
      if (hst && (hst.isSymbolicLink() || !hst.isDirectory())) throw new GitRefused("The repo's .git/gilb-quarantine is not a plain folder, so nothing was saved; the branch was not moved.");
      if (!hst) fs.mkdirSync(holdRoot, { mode: 0o700 });
      let dest = path.join(holdRoot, label);
      for (let n = 2; fs.lstatSync(dest, { throwIfNoEntry: false }); n++) dest = path.join(holdRoot, `${label}.${n}`);
      if (st.isFile() && st.nlink > 1) {
        // B: a hard-linked file is never read, copied or written through (its bytes belong to another file). A plain file that says so is held, and the name goes
        // (or is replaced by the caller): the other file keeps every byte and its mtime.
        fs.writeFileSync(dest, `The bridge set aside a hard link (link count ${st.nlink}) to another file that was at .git/objects/${path.basename(path.dirname(file))}/${path.basename(file)}. Its bytes were not read or copied.\n`, { flag: "wx", mode: 0o600 });
        if (!replacing) removeObjectFile(file);
      } else if (st.isFile()) {
        fs.copyFileSync(file, dest, fs.constants.COPYFILE_EXCL);
        if (fs.statSync(dest).size !== st.size) throw new GitRefused("The bridge could not set a damaged file aside in .git/gilb-quarantine, so nothing was saved and nothing was changed; the branch was not moved.");
        if (!replacing) removeObjectFile(file); // its bytes are in the quarantine now
      } else {
        // A link or a pipe is not an object's bytes: a plain file that says what it was is held, and the name goes (a link is never followed, a pipe never opened).
        const what = st.isSymbolicLink() ? `a symbolic link to ${JSON.stringify(fs.readlinkSync(file))}` : st.isDirectory() ? "a folder" : "a pipe or another special file";
        fs.writeFileSync(dest, `The bridge set aside ${what} that was at .git/objects/${path.basename(path.dirname(file))}/${path.basename(file)}.\n`, { flag: "wx", mode: 0o600 });
        removeObjectFile(file);
      }
      return `.git/gilb-quarantine/${path.basename(dest)}`;
    };
    /** Loose files of the alternate object folders (objects/info/alternates), as a source of good copies. */
    const alternateFolders = (): string[] => {
      try {
        return fs
          .readFileSync(path.join(gitDir!, "objects", "info", "alternates"), "utf8")
          .split(/\r?\n/)
          .filter((l) => l !== "" && !l.startsWith("#"))
          .map((l) => path.resolve(path.join(gitDir!, "objects"), l.replace(/^"|"$/g, "")));
      } catch {
        return [];
      }
    };
    const treeCopies = async (want: Set<string>, found: Map<string, Buffer>): Promise<void> => {
      const tag = `${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
      const tdir = path.join(gitDir!, `gilb-bridge-q-${tag}`);
      const tidx = path.join(gitDir!, `gilb-bridge-index-${tag}`);
      const tnames = [tdir, tidx, `${tidx}.lock`];
      for (const n of tnames) live(n);
      try {
        const ist = fs.lstatSync(path.join(gitDir!, "index"), { throwIfNoEntry: false });
        if (!ist || !ist.isFile()) return;
        fs.mkdirSync(tdir, { mode: 0o700 });
        // A plain copy of the index would keep its cache-tree, and git trusts that and writes no tree (measured): so the copy is made from the
        // index's own entries (`ls-files --stage` into `update-index --index-info`), which has no cache-tree. Same entries, same ids.
        const entries = await run(["ls-files", "--stage", "-z"], undefined, true);
        await run(["update-index", "-z", "--index-info"], entries, { GIT_OBJECT_DIRECTORY: tdir, GIT_INDEX_FILE: tidx });
        await run(["write-tree", "--missing-ok"], undefined, { GIT_OBJECT_DIRECTORY: tdir, GIT_INDEX_FILE: tidx });
        for (const id of want) {
          const f = path.join(tdir, id.slice(0, 2), id.slice(2));
          if (fs.lstatSync(f, { throwIfNoEntry: false })?.isFile() && looseObjectProblem(f, id) === null) found.set(id, fs.readFileSync(f));
        }
      } catch (e) {
        // A git that may still be running is no "unusable index": the save stops.
        if (gitNotGone) throw e;
        /* no usable index: no copy from it */
      } finally {
        if (await removeTemps(tnames, endOwnGit, o, cleanupWaitMs)) for (const n of tnames) liveTemps.delete(n);
      }
    };
    /** The loose-file bytes of a good copy per id that has one (see the sources above). */
    const goodCopies = async (ids: Set<string>): Promise<Map<string, Buffer>> => {
      const found = new Map<string, Buffer>();
      if (ids.size === 0) return found;
      try {
        // The repo's own index, and (once the quarantine exists) the index of this save: a blob this save just added is only in the second.
        const rows = (await run(["ls-files", "--stage", "-z"], undefined, true)).toString("utf8").split("\0");
        if (qIndex) rows.push(...(await run(["ls-files", "--stage", "-z"])).toString("utf8").split("\0"));
        for (const row of rows) {
          const m = /^\d+ ([0-9a-f]+) \d\t([\s\S]*)$/.exec(row);
          if (!m || !ids.has(m[1]!) || found.has(m[1]!)) continue;
          try {
            const file = path.join(folder, m[2]!);
            const st = fs.lstatSync(file);
            if (!st.isFile() || st.size > LOOSE_INFLATE_MAX) continue;
            const bytes = looseBlobFileFor(m[1]!, fs.readFileSync(file), objectAlgo);
            if (bytes) found.set(m[1]!, bytes);
          } catch {
            /* a file that cannot be read is no good copy */
          }
        }
      } catch {
        /* no index, no copy: the damage is reported by its name */
      }
      const rest = new Set([...ids].filter((x) => !found.has(x)));
      if (rest.size > 0) await treeCopies(rest, found);
      for (const id of [...rest].filter((x) => !found.has(x))) {
        for (const alt of alternateFolders()) {
          const f = path.join(alt, id.slice(0, 2), id.slice(2));
          try {
            if (fs.lstatSync(f).isFile() && looseObjectProblem(f, id) === null) {
              found.set(id, fs.readFileSync(f));
              break;
            }
          } catch {
            /* not there */
          }
        }
      }
      return found;
    };
    /** Puts a good copy on its name: written to a temp file in the same folder, hashed back from disk, the bad file set aside, then renamed on. Returns where the bad file went (null: nothing was there). */
    const installGood = (id: string, bytes: Buffer): string | null => {
      const dir = path.join(gitDir!, "objects", id.slice(0, 2));
      const dst = fs.lstatSync(dir, { throwIfNoEntry: false });
      if (!dst) fs.mkdirSync(dir);
      else if (dst.isSymbolicLink() || !dst.isDirectory()) throw new GitRefused(`The repo's .git/objects/${id.slice(0, 2)} is not a plain folder, so nothing was saved; the branch was not moved.`);
      const loose = path.join(dir, id.slice(2));
      const tmp = path.join(dir, `tmp_obj_gilb_${process.pid}_${crypto.randomBytes(4).toString("hex")}`);
      fs.writeFileSync(tmp, bytes, { flag: "wx", mode: 0o444 });
      if (looseObjectProblem(tmp, id) !== null) {
        try {
          fs.rmSync(tmp, { force: true });
        } catch {
          /* the refusal below is the answer */
        }
        throw new GitRefused(`The good copy of object ${id} did not hash back to its id, so nothing was saved and nothing was changed; the branch was not moved.`);
      }
      const held = setAside(loose, id, true);
      try {
        // A hard-linked name keeps the other file's read-only mode (not changed), so a refused rename is followed by the delete of the name: the good copy is written and checked, and the bad file is already held.
        replaceObjectFile(tmp, loose);
      } catch (e) {
        if (e instanceof KeptObjectError) throw new GitRefused(`The bridge removed the damaged file of object ${id} but could not put the good copy on its name, so nothing was saved; the good bytes are kept in ${tmp} as the only copy of this object in this repo, so ${KEPT_NOTE}; the branch was not moved.`);
        try {
          fs.rmSync(tmp, { force: true }); // the bad name is still there: the good copy is not the last one
        } catch {
          /* the first error is the one to tell */
        }
        throw e;
      }
      return held;
    };
    /** What a person calls the object: their file, their folder, the last save's record, or the saved history. */
    const whatIs = async (id: string): Promise<string> => {
      const q = (x: string) => JSON.stringify(x.slice(0, 100));
      try {
        for (const row of (await run(["ls-files", "--stage", "-z"], undefined, true)).toString("utf8").split("\0")) {
          const m = /^\d+ ([0-9a-f]+) \d\t([\s\S]*)$/.exec(row);
          if (m && m[1] === id) return `The saved copy of your file ${q(m[2]!)}`;
        }
      } catch {
        /* named by its file below */
      }
      let tip: string | null = null;
      try {
        const h = fs.readFileSync(path.join(gitDir!, "HEAD"), "latin1").trim();
        tip = readRefTip(gitDir!, h.startsWith("ref:") ? h.slice(4).trim() : "HEAD");
      } catch {
        /* the sentence names the saved history */
      }
      if (tip && id === tip) return "The record of your last save";
      if (tip) {
        try {
          for (const row of (await run(["ls-tree", "-r", "-t", "-z", tip], undefined, true)).toString("utf8").split("\0")) {
            const m = /^\d+ tree ([0-9a-f]+)\t([\s\S]*)$/.exec(row);
            if (m && m[1] === id) return `The saved copy of your folder ${q(m[2]!)}`;
          }
        } catch {
          /* a damaged tree cannot be listed */
        }
      }
      return "A part of the saved history of this project";
    };
    /**
     * Every damaged object found: a good copy is put on each name that has one (the bad file set aside); the ones with none are, by the
     * requester's decision, moved into .git/gilb-quarantine/<id> and the save is refused with one whole sentence naming the object. All
     * healed: the save goes on (GitHealed). A bad file that git reads only from a pack is not moved (the pack is dealt with by setAsideBadPack).
     */
    const settleBad = async (bad: { id: string; why: string }[]): Promise<never> => {
      clearTip();
      await endGit(); // nothing of this save runs while a bad name is set aside and a good copy goes on
      const looseGoodNow = (id: string) => {
        const f = objPathOf(id);
        return fs.lstatSync(f, { throwIfNoEntry: false })?.isFile() === true && looseObjectProblem(f, id) === null;
      };
      const copies = await goodCopies(new Set(bad.filter((b) => !looseGoodNow(b.id)).map((b) => b.id)));
      const held = new Map<string, string | null>();
      for (const [id, bytes] of copies) held.set(id, installGood(id, bytes));
      const lacking = bad.filter((b) => !copies.has(b.id));
      const wasLink = new Set<string>();
      const stayedLinked = new Set<string>();
      // B: a linked file that the saved history needs and that has no checked copy is NOT read, moved or removed: it may be the only name its bytes have in this repo (a clone made
      // with hard links). One that the saved history does not reach (a link planted where the NEXT blob goes) holds nothing to lose: it is treated like a planted symlink (note, name removed).
      const linkedIds = new Set(lacking.filter((b) => { const st = fs.lstatSync(objPathOf(b.id), { throwIfNoEntry: false }); return !!st && st.isFile() && st.nlink > 1; }).map((b) => b.id));
      let neededLinked = new Set<string>();
      if (linkedIds.size > 0) {
        try {
          const h = fs.readFileSync(path.join(gitDir!, "HEAD"), "latin1").trim();
          const tipNow = readRefTip(gitDir!, h.startsWith("ref:") ? h.slice(4).trim() : "HEAD");
          const reached = new Set<string>();
          const walk = tipNow ? await parentProblems(tipNow, reached) : [];
          // If the walk could not read everything (it cannot go below a linked commit or tree: its bytes are not read), what the history needs is not known: every linked object stays.
          neededLinked = walk.length > 0 ? new Set(linkedIds) : new Set([...linkedIds].filter((x) => reached.has(x)));
        } catch {
          neededLinked = new Set(linkedIds); // not sure: leave every one of them where it is
        }
      }
      for (const b of lacking) {
        const f = objPathOf(b.id);
        const st = fs.lstatSync(f, { throwIfNoEntry: false });
        if (st && linkedIds.has(b.id) && neededLinked.has(b.id)) {
          stayedLinked.add(b.id);
          // A note that says so is kept in the quarantine (once per object: the name is not changed, so every later save finds it again).
          if (!fs.lstatSync(path.join(holdRoot, b.id), { throwIfNoEntry: false })) held.set(b.id, setAside(f, b.id, true));
          continue;
        }
        if (st && linkedIds.has(b.id)) wasLink.add(b.id);
        if (st && !(st.isFile() && looseObjectProblem(f, b.id) === null)) {
          if (!st.isFile()) wasLink.add(b.id);
          held.set(b.id, setAside(f, b.id, false));
        }
      }
      const first = lacking[0] ?? bad[0]!;
      const what = await whatIs(first.id);
      const more = bad.length > 1 ? ` (and ${bad.length - 1} more)` : "";
      const where = `object ${first.id} (${objShown(first.id)}) ${first.why}`;
      const at = held.get(first.id) ?? null;
      if (lacking.length === 0) {
        const notes = bad.map((b) => `${b.id} ${objShown(b.id)} ${b.why}: healed${held.get(b.id) ? `, damaged file set aside in ${held.get(b.id)}` : ""}`);
        throw new GitHealed(
          `${what} was damaged${more}: ${where}, so the bridge healed it from a good copy${at ? ` and set the damaged file aside in ${at}` : ""}; nothing was saved; the branch was not moved.`,
          notes,
        );
      }
      // D4c-fix R4: a link at the name of an object that the saved history does not need (a link planted where the NEXT tree or blob would
      // go) is told in plain words and not as damage. It is told so only after the history is read again without it: if the saved history
      // reaches that name, the object is lost and the longer sentence below applies.
      if (lacking.length === 1 && at && wasLink.has(first.id)) {
        let needed = true;
        try {
          const h = fs.readFileSync(path.join(gitDir!, "HEAD"), "latin1").trim();
          const tipNow = readRefTip(gitDir!, h.startsWith("ref:") ? h.slice(4).trim() : "HEAD");
          needed = tipNow ? (await parentProblems(tipNow)).some((pr) => pr.id === first.id) : false;
        } catch {
          needed = true; // not sure: the longer sentence
        }
        if (!needed) throw new GitRefused(`${what} is a link in place of a git object: ${objShown(first.id)}. The bridge did not follow the link: it took the link out of the way and kept a note of it in ${at}. Nothing was saved this time, and nothing else was changed.`);
      }
      const earlier = !at && fs.lstatSync(path.join(holdRoot, first.id), { throwIfNoEntry: false }) ? `.git/gilb-quarantine/${first.id}` : null;
      const did = stayedLinked.has(first.id)
        ? `the bridge left the object file where it is (it is hard-linked to another file, and the bridge never reads that file's bytes or writes through the link) and kept a note of it in ${at ?? earlier ?? ".git/gilb-quarantine"}`
        : first.why.includes(KEPT_NOTE) ? "the bridge took the hard link off the name and kept the checked bytes in the file named above"
        : at ? `the bridge set the damaged file aside in ${at}` : earlier ? `the damaged file was set aside earlier in ${earlier}` : "the bridge changed nothing in the repo (the object is in a pack, which is not the bridge's to rewrite)";
      throw new GitRefused(
        `${what} is damaged${more}: ${where}, and the bridge found no good copy of it on this computer, so ${did}; nothing was saved; the branch was not moved; to fix this, restore the project from a backup or from a fresh clone, or ask for help and quote this message.`,
      );
    };
    /** Objects git reads only from a pack (no loose file): a good loose copy is written first, so the bad pack can be set aside (setAsideBadPack). */
    const materializeCopies = async (bad: { id: string; why: string }[]): Promise<void> => {
      await endGit(); // nothing of this save runs while a good copy is moved onto an object name
      const noLoose = bad.filter((b) => !fs.lstatSync(objPathOf(b.id), { throwIfNoEntry: false }));
      if (noLoose.length === 0) return;
      const copies = await goodCopies(new Set(noLoose.map((b) => b.id)));
      for (const [id, bytes] of copies) installGood(id, bytes);
    };
    /** Reads objects for the check of the parent: a loose file here (inflated, hashed, never handed to git first), the rest through `git cat-file --batch`. */
    type Loaded = { type: string; body: Buffer } | { why: string };
    const loadObjects = async (ids: string[]): Promise<Map<string, Loaded>> => {
      const out = new Map<string, Loaded>();
      const viaGit: string[] = [];
      for (const id of ids) {
        const f = objPathOf(id);
        const st = fs.lstatSync(f, { throwIfNoEntry: false });
        if (!st) {
          viaGit.push(id);
          continue;
        }
        if (!st.isFile()) {
          out.set(id, { why: "is not a plain file" });
          continue;
        }
        if (st.nlink > 1) {
          out.set(id, { why: `is hard-linked to another file (link count ${st.nlink}); its bytes are not read` }); // B
          continue;
        }
        let raw: Buffer;
        try {
          raw = inflateSync(fs.readFileSync(f), { maxOutputLength: LOOSE_INFLATE_MAX });
        } catch {
          out.set(id, { why: "cannot be read as a git object" });
          continue;
        }
        const why = inflatedObjectProblem(raw, id, objectAlgo);
        if (why) {
          out.set(id, { why });
          continue;
        }
        const nul = raw.indexOf(0);
        out.set(id, { type: raw.subarray(0, raw.indexOf(32)).toString("latin1"), body: raw.subarray(nul + 1) });
      }
      // The one batch reader (objectBatchReader): an end mark after each id, each answer matched to its request, a body whose length is not
      // its header's size marks the object bad (never returned), and git's own output that is not a documented form throws.
      const readViaGit = async (list: string[]) => {
        const rd = objectBatchReader(list, (id) => (id.length === 64 ? "sha256" : "sha1"), undefined, true);
        rd.push(await run(["cat-file", "--batch"], rd.input, true));
        const res = rd.finish();
        if (res.error) throw new Error(res.error);
        for (const b of res.bad) out.set(b.id, { why: b.why });
        for (const [id, g] of res.got) out.set(id, g);
      };
      if (viaGit.length > 0) {
        try {
          await readViaGit(viaGit);
        } catch {
          // git stopped at an object it cannot read: each one alone, so the unreadable one is named.
          for (const id of viaGit) {
            try {
              await readViaGit([id]);
            } catch {
              out.set(id, { why: "cannot be read" });
            }
          }
        }
        for (const id of viaGit) if (!out.has(id)) out.set(id, { why: "cannot be read" });
      }
      return out;
    };
    /** BEFORE any git command parses the parent's commit or trees: each exists, has the right type, and hashes to its id (a forged one makes git die with "too-short tree object"). */
    /** The problems of the objects `tip` reaches (commit, trees, and that each blob exists). With `reached`, every id it reaches (blobs too) is added to that set. */
    const parentProblems = async (tip: string, reached?: Set<string>): Promise<{ id: string; why: string }[]> => {
      const problems: { id: string; why: string }[] = [];
      const seen = new Set<string>([tip]);
      const idLen = objectAlgo === "sha256" ? 32 : 20;
      const blobs = new Set<string>();
      let level: { id: string; want: string }[] = [{ id: tip, want: "commit" }];
      while (level.length > 0) {
        const got = await loadObjects(level.map((x) => x.id));
        const next: { id: string; want: string }[] = [];
        const add = (id: string) => {
          if (!seen.has(id)) {
            seen.add(id);
            next.push({ id, want: "tree" });
          }
        };
        for (const { id, want } of level) {
          const g = got.get(id)!;
          if ("why" in g) {
            problems.push({ id, why: g.why });
            continue;
          }
          if (g.type !== want) {
            problems.push({ id, why: `is a ${g.type}, not a ${want}` });
            continue;
          }
          if (want === "commit") {
            const m = /^tree ([0-9a-f]{40,64})\n/.exec(g.body.subarray(0, 100).toString("latin1"));
            if (m) add(m[1]!);
            else problems.push({ id, why: "has a damaged header" });
            if (reached) {
              // For the reach set of the hard-link rule, older commits count too (an object only they hold is still the saved history's).
              const headEnd = g.body.indexOf("\n\n");
              const head = g.body.subarray(0, headEnd < 0 ? Math.min(g.body.length, 4096) : headEnd).toString("latin1");
              for (const pm of head.matchAll(/^parent ([0-9a-f]{40,64})$/gm)) {
                if (!seen.has(pm[1]!)) {
                  seen.add(pm[1]!);
                  next.push({ id: pm[1]!, want: "commit" });
                }
              }
            }
            continue;
          }
          let pos = 0;
          while (pos < g.body.length) {
            const sp = g.body.indexOf(32, pos);
            const nul = sp < 0 ? -1 : g.body.indexOf(0, sp);
            if (sp < 0 || nul < 0 || nul + 1 + idLen > g.body.length) {
              problems.push({ id, why: "has a damaged list of entries" });
              break;
            }
            const mode = g.body.subarray(pos, sp).toString("latin1");
            const eid = g.body.subarray(nul + 1, nul + 1 + idLen).toString("hex");
            if (mode === "40000") add(eid);
            else if (mode !== "160000") blobs.add(eid);
            pos = nul + 1 + idLen;
          }
        }
        level = next;
      }
      if (reached) {
        for (const id of seen) reached.add(id);
        for (const id of blobs) reached.add(id);
      }
      // The blobs: only that each one exists (its bytes are hashed later, with every object the new commit reaches). A loose file is seen by its name; the rest ask git (names only).
      const unseen = [...blobs].filter((id) => !fs.lstatSync(objPathOf(id), { throwIfNoEntry: false }));
      if (unseen.length > 0) {
        try {
          for (const line of (await run(["cat-file", "--batch-check"], unseen.join("\n") + "\n", true)).toString("utf8").split("\n")) {
            const m = /^([0-9a-f]{40,64}) missing$/.exec(line);
            if (m) problems.push({ id: m[1]!, why: "is missing" });
          }
        } catch {
          /* git could not answer: the check of every reached object (verifyIds) speaks for them */
        }
      }
      return problems;
    };
    // THE SWEEP (D4c), before any git call that can write or freshen an object: `git add` and `write-tree` set the mtime of an object
    // they find already there, which through a hard link is a write to a file outside the repo. Only lstat, open and rename are used here.
    mark("setup");
    /** What the sweep healed in this pass (hard-linked objects replaced by fresh copies); told in `healed` of the result. */
    const inlineHealed: string[] = [];
    const sweep = sweepObjectFiles(gitDir, objectAlgo, undefined, o.afterObjectOpen);
    mark("sweep");
    if (sweep.problems.length > 0) {
      clearTip();
      // A pack file, or a folder where an object should be, is not the bridge's to move: nothing at all is changed.
      if (sweep.problems.some((pr) => !pr.removable)) {
        const stuck = sweep.problems.find((pr) => !pr.removable)!;
        return { ok: false, reason: `The repo's ${path.relative(gitDir, stuck.file).split(path.sep).join("/").replace(/^/, ".git/")} ${stuck.why}, so nothing was saved and nothing was changed; the branch was not moved.` };
      }
      // B: hard-linked loose objects are replaced by fresh copies made from a trusted source (the work-tree file, the index's trees, an alternate's loose file), each hashed back
      // to its name and renamed over the link, and the save GOES ON in this same pass (the link is out of the way, as the old re-own did; it is not a retry). Only when every one of them
      // has such a copy and nothing else is wrong; otherwise the whole set goes to settleBad below, which heals what it can and refuses, naming the rest.
      const linkedOnly = sweep.problems.every((pr) => pr.linked);
      if (linkedOnly) {
        await endGit();
        const copies = await goodCopies(new Set(sweep.problems.map((pr) => pr.id!)));
        if (sweep.problems.every((pr) => copies.has(pr.id!))) {
          for (const pr of sweep.problems) {
            const at = installGood(pr.id!, copies.get(pr.id!)!);
            inlineHealed.push(`${pr.id} ${objShown(pr.id!)} ${pr.why}: healed${at ? `, hard link set aside in ${at}` : ""}`);
          }
          sweep.problems.length = 0;
        }
      }
    }
    if (sweep.problems.length > 0) {
      const withId = sweep.problems.filter((pr) => pr.id !== null);
      // A name that is no object's at all (an odd link or pipe in objects/xx) holds nothing to lose: set aside, not deleted.
      const odd: string[] = [];
      for (const pr of sweep.problems) if (pr.id === null) odd.push(setAside(pr.file, `unknown-${path.basename(path.dirname(pr.file))}-${path.basename(pr.file)}`, false) ?? "");
      if (withId.length > 0) await settleBad(withId.map((pr) => ({ id: pr.id!, why: pr.why })));
      throw new GitHealed(`An object name in the repo that is no object's (${odd.join(", ")}) was set aside; nothing was saved; the branch was not moved.`, odd);
    }
    // The repo's own config: read by git itself (not parsed here), no includes followed. Names and values: the names are held to the allowlist, and the values of the few that `git add` is given are copied.
    const cfgList = async (): Promise<{ name: string; value: string | null }[]> =>
      fs.existsSync(path.join(gitDir!, "config"))
        ? (await run(["config", "--file", path.join(gitDir!, "config"), "--no-includes", "--list", "-z"], undefined, true))
            .toString("utf8")
            .split("\0")
            .filter(Boolean)
            .map((rec) => {
              // `name\nvalue`, or just `name` for a key written with no value (true)
              const nl = rec.indexOf("\n");
              return nl < 0 ? { name: rec, value: null } : { name: rec.slice(0, nl), value: rec.slice(nl + 1) };
            })
        : [];
    const cfgBytes = () => {
      try {
        return readConfigFile(gitDir!);
      } catch {
        return null;
      }
    };
    const cfgBefore = cfgBytes();
    const notAllowed = (list: { name: string }[]) => list.find((n) => !GIT_CONFIG_ALLOWED.some((re) => re.test(n.name.toLowerCase())))?.name;
    const configNotAllowed = async () => notAllowed(await cfgList());
    const configReason = (name: string) => (GIT_PROGRAM_KEY.test(name.toLowerCase()) ? GIT_PROGRAM_REASON : `The repo's config has a setting the bridge does not save with (${name.slice(0, 80)}), so nothing was saved.`);
    const configSeen = await cfgList();
    const bad = notAllowed(configSeen);
    if (bad) return { ok: false, reason: configReason(bad) };
    // Looked at again right after `git add`, as a second wall: `add` itself no longer reads this file (it runs in a private git dir), but the git calls after it still do.
    const configChanged = (): boolean => {
      const now2 = cfgBytes();
      return cfgBefore === null ? now2 !== null : now2 === null || !cfgBefore.equals(now2);
    };
    // A `commondir` file (or alternates) written during the save would make the later git calls read another folder's config, where no look above would see a filter.
    const layoutProblem = (): string | null => {
      try {
        checkGitDirLayout(gitDir!);
        return null;
      } catch (e) {
        return (e as Error).message;
      }
    };
    // HEAD, read by the bridge (no git call): a branch "ref: refs/heads/<name>", or a commit id (detached). Anything else, including
    // a ref git cannot read, refuses the save: never a parentless commit over a broken HEAD (FN2).
    const headText = fs.readFileSync(path.join(gitDir, "HEAD"), "latin1").trim();
    let refRel: string;
    if (headText.startsWith("ref:")) {
      const name = headText.slice(4).trim();
      if (!branchRefOk(name)) return { ok: false, reason: `HEAD names ${JSON.stringify(name.slice(0, 80))}, which is not a branch the bridge can write, so nothing was saved.` };
      refRel = name;
    } else if (/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(headText)) refRel = "HEAD";
    else return { ok: false, reason: "HEAD cannot be read (neither a branch nor a commit id), so nothing was saved." };
    // The long limit is only for a repo with no history at all: no ref, no commit at HEAD, and no object. Anything else keeps the
    // short limit, so a code turn cannot buy a long-running git by deleting refs or pointing HEAD at an empty branch.
    let history = made ? false : before.objects > 0 || (await run(["for-each-ref", "--count=1", "--format=%(objectname)"])).toString("utf8").trim() !== "";
    if (!history && !made) {
      try {
        await run(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
        history = true;
      } catch {
        /* no commit at HEAD */
      }
    }
    if (o.timeoutMs === undefined) timeout = history ? GIT_TIMEOUT_MS : GIT_FIRST_SAVE_TIMEOUT_MS;
    total = history ? GIT_SAVE_TOTAL_MS : GIT_FIRST_SAVE_TOTAL_MS;
    // Locks: one the bridge's own killed git provably left is removed (and said); any other is reported and left alone.
    const recovered: string[] = [];
    const recFile = gitCallFile(o.privateDir, gitDir);
    const locks = gitLockFiles(gitDir);
    // Not noted (killed within a millisecond or so of git taking it): only the index lock of an index-locking call, only with a
    // birth time (macOS, Windows, Linux with statx), and only if born within GIT_LOCK_UNNOTED_MS of that call's start. A lock is
    // made with O_EXCL, so while the killed git held it no other git could make one; another git can only have made it after.
    // The bridge's own ref lock is made already holding its commit id, which its record names: it is proved by its content.
    if (rec && typeof rec.lockRel === "string" && typeof rec.expect === "string" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(rec.expect) && rec.pid !== process.pid && recGone(rec) && locks.includes(rec.lockRel)) {
      let content = "";
      try {
        content = fs.readFileSync(path.join(gitDir, rec.lockRel), "latin1").trim();
      } catch {
        content = "";
      }
      if (content === rec.expect) {
        fs.rmSync(path.join(gitDir, rec.lockRel), { force: true });
        recovered.push(rec.lockRel);
      }
    }
    const unnoted = rec ? (typeof rec.lockRel === "string" && typeof rec.expect !== "string" ? rec.lockRel : rec.takesIndexLock === true ? "index.lock" : null) : null;
    if (rec && unnoted && (!rec.locks || rec.locks.length === 0) && rec.pid !== process.pid && recGone(rec) && locks.includes(unnoted)) {
      const id = lockIdentity(gitDir, unnoted);
      // Its birth time, or where the system keeps none (Linux often), its last write: a killed git's lock was written while it ran.
      const born = id ? (id.birth > 0 ? id.birth : (id.mtime ?? 0)) : 0;
      if (id && born > 0 && born >= rec.start - 5 && born <= rec.start + GIT_LOCK_UNNOTED_MS) {
        fs.rmSync(path.join(gitDir, unnoted), { force: true });
        recovered.push(unnoted);
      }
    }
    // The bridge's own index lock made by renaming its quarantine index onto index.lock: the same file (device, inode, birth time) its
    // record named before the rename. Only the dead bridge's own record can name it; another git's lock is another file.
    if (rec && rec.idxSrc && rec.idxSrc.rel !== undefined && rec.pid !== process.pid && recGone(rec) && locks.includes("index.lock") && !recovered.includes("index.lock")) {
      const seen = rec.idxSrc;
      const now2 = lockIdentity(gitDir, "index.lock");
      if (now2 && now2.dev === String(seen.dev) && now2.ino === String(seen.ino) && (seen.birth === 0 || now2.birth === 0 || now2.birth === seen.birth)) {
        fs.rmSync(path.join(gitDir, "index.lock"), { force: true });
        recovered.push("index.lock");
      }
    }
    if (rec && Array.isArray(rec.locks) && (rec.pid === process.pid ? false : recGone(rec))) {
      for (const seen of rec.locks) {
        if (!seen || typeof seen.rel !== "string" || !locks.includes(seen.rel)) continue;
        const now2 = lockIdentity(gitDir, seen.rel);
        if (now2 && now2.dev === String(seen.dev) && now2.ino === String(seen.ino) && (seen.birth === 0 || now2.birth === 0 || now2.birth === seen.birth)) {
          fs.rmSync(path.join(gitDir, seen.rel), { force: true });
          recovered.push(seen.rel);
        }
      }
    }
    void recFile;
    for (const l of locks.filter((x) => !recovered.includes(x))) {
      const st = fs.lstatSync(path.join(gitDir, l));
      return now() - st.mtimeMs > GIT_LOCK_STALE_MS
        ? { ok: false, reason: `A stale .git/${l} (from ${new Date(st.mtimeMs).toISOString()}) stops git; nothing was saved. Remove it once no git is running.` }
        : { ok: false, reason: `Another git is busy in this project (.git/${l}), so nothing was saved this time.` };
    }
    // THE PARENT, CHECKED FIRST (D4c, C4-4c/4d): before any git command parses the parent's commit or trees, each of them exists, has the
    // right type and hashes to its id. A forged tree or commit makes git die ("too-short tree object") before any later check could speak.
    const tip = readRefTip(gitDir, refRel);
    if (tip) {
      const badParent = await parentProblems(tip);
      if (badParent.length > 0) await settleBad(badParent);
    }
    // THE QUARANTINE (D4c). From here git writes its new objects into a folder of its own inside .git and its index into a copy, and only
    // READS the repo's real objects (as an alternate). Why: nothing of this save is in the repo until it has been checked, so a refusal
    // leaves .git byte for byte as it was (no ORIG_HEAD, no half-written index, no loose objects left behind).
    {
      const tag = `${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
      const realObjects = path.join(gitDir, "objects");
      if (realObjects.includes(path.delimiter) || realObjects.startsWith('"')) return { ok: false, reason: "The repo's path has a character git cannot take in an object folder list, so nothing was saved." };
      qDir = path.join(gitDir, `gilb-bridge-q-${tag}`);
      qIndex = path.join(gitDir, `gilb-bridge-index-${tag}`);
      for (const n of [qDir, qIndex, `${qIndex}.lock`]) live(n);
      fs.mkdirSync(qDir, { mode: 0o700 });
      const realIndex = path.join(gitDir, "index");
      const ist = fs.lstatSync(realIndex, { throwIfNoEntry: false });
      if (ist && !ist.isFile()) throw new GitRefused("The repo's .git/index is not a plain file, so nothing was saved.");
      if (ist) {
        fs.copyFileSync(realIndex, qIndex, fs.constants.COPYFILE_EXCL);
        // RACY ENTRIES (D4c-fix R1). git trusts an entry's saved size and times only when the file's time is BEFORE the time of the index
        // file it read ("racy git"). A plain copy has the time of the copy, so an entry written in the same second as the earlier save,
        // when the copy is made a second later, looked safe, and a same-size edit made in that same second was never hashed again (a lost
        // edit). Why this choice and not hashing the racy paths by hand: the copy takes the real index's own time, which is exactly the
        // time git itself would have compared with, so git's own racy check and its smudge (size 0) on write keep working with no list of
        // paths kept here. The time is cut down to the whole second: an earlier index time can only make more entries count as racy
        // (a little extra hashing), never fewer, so no rounding can hide a changed file.
        const sec = Math.floor(ist.mtimeMs / 1000);
        try {
          fs.utimesSync(qIndex, sec, sec);
        } catch {
          throw new GitRefused("The bridge could not copy the time of .git/index for its check of changed files, so nothing was saved (nothing was changed).");
        }
      }
      qEnv = { GIT_OBJECT_DIRECTORY: qDir, GIT_ALTERNATE_OBJECT_DIRECTORIES: realObjects, GIT_INDEX_FILE: qIndex };
    }
    // Attributes come from an empty tree (git 2.42 and later), so no .gitattributes in the folder can select a filter or a diff
    // driver. An older git: a .gitattributes that names a filter refuses the save.
    if (version && (version[0] > 2 || (version[0] === 2 && version[1] >= 42))) {
      const known = EMPTY_TREES.find((id) => fs.existsSync(path.join(gitDir!, "objects", id.slice(0, 2), id.slice(2))));
      attrSource = known ?? (await run(["hash-object", "-w", "-t", "tree", "--stdin"], "")).toString("utf8").trim();
    } else {
      const all = (await run(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])).toString("utf8").split("\0");
      for (const f of all.filter((x) => x === ".gitattributes" || x.endsWith("/.gitattributes"))) {
        let text = "";
        try {
          const p = path.join(folder, f);
          if (fs.lstatSync(p).isFile() && fs.statSync(p).size <= GIT_SCAN_MAX_BYTES) text = fs.readFileSync(p, "latin1");
        } catch {
          /* gone */
        }
        if (/\bfilter\b/.test(text)) return { ok: false, reason: `${f} names a filter, and this git (older than 2.42) cannot be told to ignore it; update git. Nothing was saved.` };
      }
    }
    if (!history) {
      try {
        const fd = fs.openSync(path.join(folder, ".gitignore"), "wx", 0o644);
        fs.writeSync(fd, DEFAULT_GITIGNORE.join("\n") + "\n");
        fs.closeSync(fd);
      } catch {
        /* one is there already: kept as it is */
      }
    }

    mark("config-listing");
    // No `-c core.fsyncMethod=batch` here: measured on CI on 2026-12-03 it made the first add 0.1 % (Windows 20) and 18.9 % (Windows 22) faster, under the 25 % bar, so it was left out. Add it again only with a new measurement.
    // The private git dir is made as late as it can be, after every check of the real repo: from here the real .git/config and info/attributes are not what `add` reads.
    addDir = path.join(o.privateDir, `addgit-${process.pid}-${crypto.randomBytes(6).toString("hex")}`);
    live(addDir);
    makePrivateAddGitDir(addDir, gitDir, objectAlgo, refRel === "HEAD" ? headText : `ref: ${refRel}`, configSeen);
    privEnv = { ...env, ...qEnv, GIT_DIR: addDir, GIT_WORK_TREE: folder };
    const nested = await planNestedRepos({ folder, platform, run, tip, timeLeft: () => total - (now() - t0) });
    if (nested.list === null) await run(["add", "--all", "--", "."], undefined, "private");
    else if (nested.list.length > 0) {
      // A private file of the bridge's own, in the private git dir: named on the command line so the list has no length limit and nothing of it is read from the work tree.
      const listFile = path.join(addDir, "add-list");
      fs.writeFileSync(listFile, Buffer.concat(nested.list), { mode: 0o600, flag: "wx" });
      await run(["add", "--all", `--pathspec-from-file=${listFile}`, "--pathspec-file-nul"], undefined, "private");
    }
    if (nested.update.length > 0) {
      const updateFile = path.join(addDir, "update-list");
      fs.writeFileSync(updateFile, Buffer.concat(nested.update), { mode: 0o600, flag: "wx" });
      await run(["add", "--update", `--pathspec-from-file=${updateFile}`, "--pathspec-file-nul"], undefined, "private");
    }
    leftOut = nested.notes.map((n) => ({ path: `${Buffer.from(n.key, "latin1").toString("utf8")}/`, reason: n.reason }));
    mark("status-add");
    // Second wall: `add` reads none of the real .git's config, attributes or hooks, but a change of the config or the layout while it ran is not something to commit over.
    const moved = layoutProblem();
    if (moved) return { ok: false, reason: moved };
    if (configChanged()) {
      const gained = await configNotAllowed();
      if (gained) return { ok: false, reason: configReason(gained) };
    }
    // A name is kept as its bytes in a latin1 string (the key): git's names are bytes, and a UTF-8 decode turns two different names into one
    // and a name that is not UTF-8 into one that exists nowhere. The decoded text is only for people (messages, results, the name rules).
    const shown = (key: string) => Buffer.from(key, "latin1").toString("utf8");
    const keyOfText = (text: string) => Buffer.from(text, "utf8").toString("latin1");
    type Staged = { status: string; key: string; path: string; oldMode: string; mode: string; oldId: string; id: string };
    // `diff --raw`, not `--name-status`: the new id and mode of each change come from the same listing, so the scan needs no second one and never asks the work tree.
    const rawEntries = (out: Buffer): Staged[] => {
      const parts = out.toString("latin1").split("\0");
      const list: Staged[] = [];
      for (let i = 0; i + 1 < parts.length; i += 2) {
        const m = /^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])$/.exec(parts[i]!);
        if (!m) throw new GitRefused("git printed a line of changed files that the bridge cannot read, so nothing was saved.");
        list.push({ status: m[5]!, key: parts[i + 1]!, path: shown(parts[i + 1]!), oldMode: m[1]!, mode: m[2]!, oldId: m[3]!, id: m[4]! });
      }
      return list;
    };
    const staged = async () => rawEntries(await run(["diff", "--cached", "--raw", "--no-abbrev", "--no-renames", "--no-ext-diff", "--no-textconv", "-z"]));
    let files = await staged();
    // The parent: the branch's tip as the files say (no git call); commit-tree checks that it is a commit.
    const parent: string | null = readRefTip(gitDir, refRel);
    // The names go in as bytes with NUL between them (stdin, so no length limit and no name read as an option; every pathspec is literal by GIT_LITERAL_PATHSPECS).
    const unstage = async (keys: string[]) => {
      if (keys.length === 0) return;
      const list = Buffer.concat(keys.map((k) => Buffer.concat([Buffer.from(k, "latin1"), Buffer.from([0])])));
      // Both look at the work tree, so they run where `add` runs. `--no-refresh`: a mixed `reset` otherwise compares every entry of the index with the work tree, a gitlink's too, which reads the nested repo.
      if (parent) await run(["reset", "--quiet", "--no-refresh", parent, "--pathspec-from-file=-", "--pathspec-file-nul"], list, "private");
      else await run(["rm", "--cached", "-r", "--quiet", "--ignore-unmatch", "--pathspec-from-file=-", "--pathspec-file-nul"], list, "private");
    };
    // Subfolders this save must leave out (already tracked ones too): back to the last commit, never newer.
    const outOfScope = files.filter((f) => exclude.some((e) => f.key === keyOfText(e) || f.key.startsWith(`${keyOfText(e)}/`))).map((f) => f.key);
    if (outOfScope.length > 0) {
      await unstage(outOfScope);
      files = await staged();
    }
    if (files.length === 0) return { ok: true, commit: null, files: [], skipped: leftOut.slice(0, GIT_LIST_CAP), ...(recovered.length ? { recovered } : {}), ...(inlineHealed.length ? { healed: inlineHealed } : {}) };

    // Secret scan of what is staged (the index, not the disk): names first, then each blob up to 1 MB, read in batches. What is read is the object git holds for the id in the listing:
    // its type and size come from git too (`cat-file --batch-check`), never from the file in the work tree, which a turn's process can change, remove or hide behind a flag of the index.
    const UNCHECKED = "could not be checked";
    const skipped: { path: string; reason: string; key: string; id: string }[] = [];
    const scanBad: { id: string; why: string }[] = [];
    const scan = files.filter((f) => f.status !== "D");
    const flag = (f: Staged, reason: string) => skipped.push({ path: f.path, reason, key: f.key, id: f.id });
    // A gitlink (mode 160000, a nested repo) names a commit that lives in the nested repo, not in this one: there is no object here to read or scan.
    const want2: Staged[] = [];
    for (const f of scan) {
      const why = scanForSecret(f.path, null);
      if (why) flag(f, why);
      else if (f.mode !== "160000") want2.push(f);
    }
    if (want2.length > 0) {
      const wanted = [...new Set(want2.map((f) => f.id))].filter((id) => !/^0+$/.test(id));
      const known = new Map<string, { type: string; size: number }>();
      if (wanted.length > 0) {
        for (const line of (await run(["cat-file", "--batch-check"], `${wanted.join("\n")}\n`)).toString("latin1").split("\n")) {
          const m = /^([0-9a-f]+) (blob|tree|commit|tag) (\d{1,15})$/.exec(line);
          if (m) known.set(m[1]!, { type: m[2]!, size: Number(m[3]) });
        }
      }
      const small: Staged[] = [];
      for (const f of want2) {
        const k = known.get(f.id);
        if (!k || k.type !== "blob") flag(f, UNCHECKED);
        else if (k.size <= GIT_SCAN_MAX_BYTES) small.push(f);
      }
      const batches: Staged[][] = [];
      let cur: Staged[] = [];
      let bytes = 0;
      for (const f of small) {
        const n = known.get(f.id)!.size;
        if (cur.length > 0 && bytes + n > GIT_SCAN_BATCH_BYTES) {
          batches.push(cur);
          cur = [];
          bytes = 0;
        }
        cur.push(f);
        bytes += n;
      }
      if (cur.length > 0) batches.push(cur);
      for (const batch of batches) {
        // The same batch reader as every other object read. An object that is bad (wrong length, not its id) is not scanned and its bytes are not used; the check of every reached object below finds it and the save stops there (scanBad makes sure of that).
        const rd = objectBatchReader([...new Set(batch.map((f) => f.id))], (id) => (id.length === 64 ? "sha256" : "sha1"), undefined, true);
        rd.push(await run(["cat-file", "--batch"], rd.input));
        const res = rd.finish();
        if (res.error) throw new GitRefused(`${res.error[0]!.toUpperCase()}${res.error.slice(1)}, so nothing was saved (the branch was not moved).`);
        scanBad.push(...res.bad);
        const badIds = new Set(res.bad.map((b) => b.id));
        const blob = new Map<string, Buffer>([...res.got].map(([id, g]) => [id, g.body]));
        for (const f of batch) {
          const content = blob.get(f.id);
          if (!content) {
            if (!badIds.has(f.id)) flag(f, UNCHECKED);
            continue;
          }
          const why = scanForSecret(f.path, content.length <= GIT_SCAN_MAX_BYTES ? content : null);
          if (why) flag(f, why);
        }
      }
    }
    // Everything the listing held that is not left out was checked: the list the tree is held to after write-tree.
    const scanned = new Set(scan.map((f) => `${f.status}\0${f.oldMode}\0${f.mode}\0${f.oldId}\0${f.id}\0${f.key}`));
    if (skipped.length > 0) {
      // Unstage: back to the last commit's version, or out of the index when there is no commit yet. The file stays on disk.
      await unstage([...new Set(skipped.map((s) => s.key))]);
      files = await staged();
      // Listed again: a name that is still staged was not left out, and the commit must not hold it.
      if (files.some((f) => skipped.some((s) => s.key === f.key))) throw new GitRefused("The bridge could not leave a flagged file out of the commit, so nothing was saved (the branch was not moved).");
      // The flagged content was written into .git/objects by `git add`. Delete each such loose object that nothing reaches (no ref,
      // reflog or index entry), so the secret is not left on disk in the repo. Packed or reachable objects are left alone.
      const flagged = [...new Set(skipped.filter((k) => k.reason !== UNCHECKED).map((k) => k.id))].filter((x) => /^[0-9a-f]+$/.test(x) && !/^0+$/.test(x));
      if (flagged.length > 0) {
        try {
          // Also everything an in-progress merge, cherry-pick, revert, rebase, bisect or fetch reaches (pseudo-refs). A rebase folder,
          // or a pseudo-ref the bridge cannot read, leaves every object alone.
          if (["rebase-merge", "rebase-apply", "sequencer"].some((d) => fs.existsSync(path.join(gitDir!, d)))) throw new Error("a rebase or sequence is in progress");
          const pseudo: string[] = [];
          for (const name of ["MERGE_HEAD", "ORIG_HEAD", "FETCH_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD", "AUTO_MERGE", "BISECT_HEAD"]) {
            const f2 = path.join(gitDir, name);
            if (!fs.existsSync(f2)) continue;
            const ids = fs.readFileSync(f2, "latin1").match(/\b[0-9a-f]{40}(?:[0-9a-f]{24})?\b/g);
            if (!ids) throw new Error(`${name} could not be read`);
            pseudo.push(...ids);
          }
          const reach = new Set((await run(["rev-list", "--objects", "--all", "--reflog", "--indexed-objects", ...new Set(pseudo)])).toString("utf8").split("\n").map((l) => l.slice(0, l.indexOf(" ") < 0 ? l.length : l.indexOf(" "))));
          for (const id of flagged) {
            if (reach.has(id)) continue;
            const loose = path.join(gitDir, "objects", id.slice(0, 2), id.slice(2));
            if (fs.lstatSync(loose, { throwIfNoEntry: false })?.isFile()) removeObjectFile(loose);
          }
        } catch {
          /* left for git's own gc; it is in no commit */
        }
      }
    }
    // What is committed is what was scanned: a change that is in the list now but was not in the one the scan read (a process of the turn wrote the index copy in between) stops the save.
    if (files.some((f) => f.status !== "D" && !scanned.has(`${f.status}\0${f.oldMode}\0${f.mode}\0${f.oldId}\0${f.id}\0${f.key}`))) throw new GitRefused(INDEX_CHANGED);
    skipped.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    // A file kept out is reported once per content: the same path with the same content was told at an earlier save.
    const toldFile = path.join(o.privateDir, "told", `${crypto.createHash("sha256").update(gitDir).digest("hex").slice(0, 32)}.json`);
    let told = new Set<string>();
    try {
      const j = JSON.parse(fs.readFileSync(toldFile, "utf8")) as { told?: unknown };
      if (Array.isArray(j.told)) told = new Set(j.told.filter((x): x is string => typeof x === "string"));
    } catch {
      /* none yet */
    }
    // The key is the shown name (as earlier saves wrote it), or the bytes where the shown name is not the name (not UTF-8): two such names must not be one.
    const keyOf = (k: { path: string; key: string; id: string }) => `${keyOfText(k.path) === k.key ? k.path : `\0bytes:${k.key}`}\0${k.id}`;
    const newSkipped = skipped.filter((k) => !told.has(keyOf(k)));
    try {
      fs.mkdirSync(path.dirname(toldFile), { recursive: true, mode: 0o700 });
      fs.writeFileSync(toldFile, JSON.stringify({ told: skipped.slice(0, 5000).map(keyOf) }), { mode: 0o600 });
    } catch {
      /* told again next time */
    }
    skipped.length = 0;
    skipped.push(...newSkipped);
    if (gitNotGone) throw mayRun();
    // Q1: the log is the quiet report next to the git_saved event. JSON.stringify keeps a path with a newline on one line; the matched text is never in `reason`.
    for (const k of skipped) o.log?.(`secret scan left out ${JSON.stringify(k.path)}: ${k.reason}`);
    if (files.length === 0) return { ok: true, commit: null, files: [], skipped: [...leftOut, ...skipped].slice(0, GIT_LIST_CAP).map(({ path: p, reason }) => ({ path: p, reason })), ...(recovered.length ? { recovered } : {}), ...(inlineHealed.length ? { healed: inlineHealed } : {}) };

    const verifyIds = (reachedIds: string[]) => new Promise<{ bad: { id: string; why: string }[]; error: string | null }>((resolve, reject) => {
      if (gitNotGone) return reject(mayRun());
      const left = total - (now() - t0);
      if (left <= 0) return reject(new GitRefused(`The save took longer than ${Math.round(total / 1000)} s in all and was stopped, so nothing was saved.`));
      const args = ["cat-file", "--batch"];
      o.onGitRun?.(args, timeout);
      takeKeys();
      // This one call may use the rest of the save's time (it reads the whole tree), not just the per-call limit.
      const child = stdSpawn(git.bin, [...hard, "--git-dir", gitDir!, "--work-tree", folder, ...args], { cwd: o.privateDir, env: { ...env, ...qEnv }, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      const startedAt = Date.now();
      track(child, args);
      const ver = objectBatchVerifier(reachedIds, (id) => (id.length === 64 ? "sha256" : "sha1"));
      let errText = "";
      let done = false;
      /** Our timer ended this git. On win32 taskkill gives exit code 1 and no signal, so the close below cannot tell by the signal. */
      let stopped = false;
      let closeWait: NodeJS.Timeout | undefined;
      const timer = setTimeout(() => {
        if (done) return;
        // Exited on its own and only the close is missing: the result of its close stands if it comes within the step below.
        const exitedAlready = child.exitCode !== null || child.signalCode !== null;
        if (!exitedAlready) stopped = true;
        void endGitTree(child, endOpts).then((ended) => {
          if (done) return;
          if (platform !== "win32" && ended !== "notProven") return;
          if (ended === "notProven") {
            // No close may ever come from a git that is still running: the refusal is made here.
            gitNotGone = true;
            done = true;
            return reject(new GitRefused(`Reading the objects took longer than the save's ${Math.round(total / 1000)} s and git may still be running, so nothing was saved.`));
          }
          // The close needs the pipes closed too, which a process behind a starter may hold: one end step, then the refusal is made here.
          closeWait = setTimeout(() => {
            if (done) return;
            done = true;
            if (exitedAlready) {
              gitNotGone = true;
              rememberUnproven(child);
            }
            reject(new GitRefused(`Reading the objects took longer than the save's ${Math.round(total / 1000)} s and ${exitedAlready ? "git may still be running" : "was stopped"}, so nothing was saved.`));
          }, stepMs);
        });
      }, left);
      // After the save has given up on this git its output is still read, and thrown away, so the git is never held back by a full pipe and its `end` can come.
      child.stdout!.on("data", (c: Buffer) => {
        if (!done) ver.push(c);
      });
      child.stderr!.on("data", (c: Buffer) => {
        if (errText.length < 2000) errText += c.toString("utf8");
      });
      child.on("error", (e) => {
        clearTimeout(timer);
        clearTimeout(closeWait);
        done = true;
        reject(new GitRefused((e as ErrLike).code === "ENOENT" ? "git is not installed on this computer (or not on the bridge's PATH), so nothing was saved." : `git failed: ${e.message}`));
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        clearTimeout(closeWait);
        done = true;
        try {
          o.onGitDone?.(args, { ms: Date.now() - startedAt, code, signal, killed: child.killed || stopped });
        } catch {
          /* a test's hook */
        }
        if (signal || stopped) return reject(new GitRefused(`Reading the objects took longer than the save's ${Math.round(total / 1000)} s and was stopped, so nothing was saved.`));
        if (code !== 0) return reject(new GitRefused(`git failed: ${errText.trim().split("\n").slice(-1)[0] || `exit ${code}`}`));
        resolve(ver.finish());
      });
      // As in the re-hash: git may exit before it reads the whole id list (EPIPE on stdin); the close above decides the result.
      child.stdin!.on("error", () => undefined);
      child.stdout!.on("error", () => undefined);
      child.stderr!.on("error", () => undefined);
      child.stdin!.end(ver.input);
    });
    // When git itself fails while it builds the commit, a damaged object it had to read is the usual cause (a forged tree or commit gives
    // "too-short tree object" or a usage message). Every object the repo holds is then hashed, so the refusal names the real cause.
    const explainFailure = async (e: unknown): Promise<never> => {
      if (e instanceof GitRefused && /^git failed/.test(e.message)) {
        try {
          const all = (await run(["cat-file", "--batch-all-objects", "--batch-check=%(objectname)"])).toString("utf8").split("\n").filter((x) => /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(x));
          const r = await verifyIds(all);
          if (r.bad.length > 0) await settleBad(r.bad);
        } catch (e2) {
          if (e2 instanceof GitHealed || (e2 instanceof GitRefused && !/^git failed/.test(e2.message))) throw e2;
        }
        // Git's own words about a damaged object are never passed on raw: the person gets a whole sentence.
        if (/too-short|corrupt|bad object|does not hash|unable to read|invalid object|hash mismatch|missing (?:blob|tree|commit)|not a valid object/i.test(e.message)) {
          throw new GitRefused("Git could not read an object of this project, and the bridge's check of every object could not name a single damaged one, so nothing was saved and nothing was changed; the branch was not moved; ask for help and quote this message.");
        }
      }
      throw e;
    };
    // The commit by plumbing: write-tree, commit-tree, update-ref. Nothing writes COMMIT_EDITMSG, and no hook could run.
    const message = o.outside ? gitCommitMessage(GIT_OUTSIDE_SUBJECT, files, null) : gitCommitMessage(o.summary, files, o.turnId, o.prompt ?? "");
    let tree = "";
    let commit = "";
    let reachedLines: string[] = [];
    const reached = new Set<string>();
    try {
    mark("diff-scan");
    tree = (await run(["write-tree"])).toString("utf8").trim();
    // WHY THE TREE IS LISTED AGAIN (F1): the scan read the index copy, and write-tree reads it again a little later. A process of the turn that outlived it can write that file in between
    // (it is inside .git), and a hash of the file would not show it: write-tree rewrites the file (cache-tree), and a change that is made and undone around the listing keeps the same hash.
    // The tree is the thing that gets committed and is itself checked by hash below, so what it changes against the parent is read from it and must equal the list that was scanned.
    // It costs one git start and only the changed entries (equal subtrees are skipped by id).
    const treeNow = rawEntries(await run(["diff-tree", "-r", "-z", "--raw", "--no-abbrev", "--no-renames", parent ? `${parent}^{tree}` : EMPTY_TREES[objectAlgo === "sha256" ? 1 : 0]!, tree]));
    const sig = (f: Staged) => `${f.status}\0${f.oldMode}\0${f.mode}\0${f.oldId}\0${f.id}\0${f.key}`;
    const listed = new Set(files.map(sig));
    if (treeNow.length !== files.length || treeNow.some((f) => !listed.has(sig(f)))) throw new GitRefused(INDEX_CHANGED);
    // ORDER (P.Turn.NoDelay, D4c): write-tree, the two rev-lists and the hash of the new objects come first; the commit object is made (commit-tree, into the quarantine) only
    // after every object it newly reaches passed, and is hashed back in this process before it is adopted and the branch is written.
    // VERIFY THE REACHED SET (D4c), every save, with or without saved state (no mtime, size or "changed since" shortcut: a swap can keep
    // all three). The set: the new commit, the parent commit, and every tree and blob either tree reaches (`rev-list --objects` over the
    // two TREES, so history is not walked). Each is read through `cat-file --batch` (loose and packed alike) and hashed here against
    // its name. git trusts a file or a pack entry that is at the right place, so a link, a hard link, a copy with the same mtime or a
    // crafted .idx would otherwise put foreign bytes into the commit.
    reachedLines = (await run(["rev-list", "--objects", "--no-walk=unsorted", tree, ...(parent ? [`${parent}^{tree}`] : [])])).toString("utf8").split("\n");
    for (const x of [...(parent ? [parent] : []), tree]) reached.add(x);
    mark("write-tree");
    for (const l of reachedLines) {
      const id = l.slice(0, 64).split(" ")[0]!;
      if (/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(id)) reached.add(id);
    }
    } catch (e) {
      await explainFailure(e);
    }
    const reachedIds = [...reached];
    // THE LIST TO HASH (P.Turn.NoDelay). A parent that is the verified tip was hashed whole when the tip was set, so only what the new tree reaches and the parent's tree
    // does not is hashed now: `rev-list --objects <newTree> --not <parentTree>` (tree against tree: an object the parent's tree reaches is skipped, one that only
    // an older commit reached is listed, and a renamed file's blob is not). The new tree, and every object git wrote into the quarantine that the commit reaches, are
    // always in the list, so no object this save adopts goes unhashed. Any other parent: everything the two trees reach (the full check).
    let hashIds = reachedIds;
    if (parent && readVerifiedTip(tipFileOf()) === parent) {
      try {
        const need = new Set<string>([tree]);
        for (const l of (await run(["rev-list", "--objects", tree, "--not", `${parent}^{tree}`])).toString("utf8").split("\n")) {
          const id = l.split(" ")[0]!;
          if (OBJECT_ID_RE.test(id)) need.add(id);
        }
        for (const xx of fs.readdirSync(qDir)) {
          if (!/^[0-9a-f]{2}$/.test(xx)) continue;
          for (const n of fs.readdirSync(path.join(qDir, xx))) if (reached.has(xx + n)) need.add(xx + n);
        }
        hashIds = [...need];
      } catch (e) {
        await explainFailure(e);
      }
    }
    // SET A BAD PACK ASIDE (D4c-2). git reads a pack before a loose file, so a pack entry that is not the object its id says (a crafted
    // .idx, or an entry swapped inside a pack) hides a good copy of that object, and git never looks at the copy. When EVERY object the
    // pack lists has a correct copy outside that pack, nothing is lost by moving the pack away: its files (.pack .idx .rev .bitmap .keep)
    // are renamed into .git/gilb-quarantine/<UTC time>/ (a plain rename: no gc, no repack, no unpack, nothing written outside the repo).
    // Then every object of the pack and of this save is hashed again here, and `git fsck` must be clean. Clean: this save is refused (its
    // objects were checked against a repo that has now changed) and the text says the repo is fixed. Not clean: the files go back as they
    // were and the save is refused. If any object has no other copy, nothing is moved. The sweep ran at the start of this save, before any
    // git call; it runs again just before a pack is touched. Returns when this does not apply (the caller then refuses by the damaged object).
    const setAsideBadPack = async (bad: { id: string; why: string }[]): Promise<void> => {
      const objects = path.join(gitDir!, "objects");
      const packDir = path.join(objects, "pack");
      let names: string[];
      try {
        names = fs.readdirSync(packDir);
      } catch {
        return;
      }
      if (names.some((n) => n.startsWith("multi-pack-index"))) return; // a multi-pack index names its packs: not taken apart here
      // --- List the index of every pack (git show-index: it reads the index bytes it is given, never the repo's objects) ---
      const packs: { base: string; ids: string[]; files: string[] }[] = [];
      for (const n of names) {
        if (!n.endsWith(".idx")) continue;
        const base = n.slice(0, -4);
        const ist = fs.lstatSync(path.join(packDir, n), { throwIfNoEntry: false });
        if (!ist || !ist.isFile() || ist.size > PACK_IDX_MAX) return;
        let ids: string[];
        try {
          const out = (await run(["show-index", ...(objectAlgo === "sha256" ? ["--object-format=sha256"] : [])], fs.readFileSync(path.join(packDir, n)), true)).toString("utf8");
          ids = out.split("\n").map((l) => l.split(" ")[1] ?? "").filter((x) => /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(x));
        } catch {
          return;
        }
        packs.push({ base, ids, files: names.filter((x) => x.startsWith(`${base}.`)) });
      }
      const badIds = new Set(bad.map((b) => b.id));
      const mine = packs.filter((p) => p.ids.some((i) => badIds.has(i)));
      if (mine.length === 0) return;
      // Every damaged object must be explained by a pack: one that is bad as a loose file is for the refusal to name.
      const inMine = new Set(mine.flatMap((p) => p.ids));
      if (bad.some((b) => !inMine.has(b.id))) return;
      for (const p of mine) {
        // A promisor pack (a partial clone) is not the bridge's to take apart.
        if (!p.files.includes(`${p.base}.pack`) || p.files.some((x) => x.endsWith(".promisor"))) return;
        for (const f of p.files) {
          const st = fs.lstatSync(path.join(packDir, f), { throwIfNoEntry: false });
          if (!st || !st.isFile() || st.nlink > 1) return;
        }
      }
      const looseGood = (id: string) => {
        const f = path.join(objects, id.slice(0, 2), id.slice(2));
        const st = fs.lstatSync(f, { throwIfNoEntry: false });
        return !!st && st.isFile() && looseObjectProblem(f, id) === null;
      };
      const first = bad[0]!;
      const objName = `object ${first.id} (${objShown(first.id)})`;
      const next = "to fix this, restore the project from a backup or from a fresh clone, or ask for help and quote this message.";
      const rank = (f: string) => (f.endsWith(".idx") ? 0 : f.endsWith(".pack") ? 2 : 1);
      // The index alone does not say WHICH of two packs that list the same id holds the bad entry, so each is tried by itself: it is moved,
      // and everything is hashed again; if the bad object still reads wrong, it goes back and the next is tried.
      let blocked = -1;
      for (const p of mine) {
        // --- Does every object of this pack have a correct copy outside it? A loose file that hashes right, or an entry of another pack. ---
        const elsewhere = new Set(packs.filter((q) => q !== p).flatMap((q) => q.ids));
        const alone = p.ids.filter((id) => !looseGood(id) && !elsewhere.has(id));
        if (alone.length > 0) {
          if (blocked < 0) blocked = alone.length;
          continue;
        }
        if (sweepObjectFiles(gitDir!, objectAlgo).problems.length > 0) return;
        const hold = path.join(gitDir!, "gilb-quarantine");
        const hst = fs.lstatSync(hold, { throwIfNoEntry: false });
        if (hst && (hst.isSymbolicLink() || !hst.isDirectory())) return;
        // The folder is named by the UTC time, with no colons (a file name on every system).
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const holdDir = path.join(hold, stamp);
        const moved: [string, string][] = [];
        /** Puts every moved file back (each tried again while busy). True only when all are back where they were. */
        const putBack = (): boolean => {
          let allBack = true;
          for (const [from, to] of moved.reverse()) {
            try {
              moveObjectFile(to, from);
            } catch {
              allBack = false; // the held copy stays where it is, and is reported by its name
            }
          }
          moved.length = 0;
          for (const d of [holdDir, hold]) {
            try {
              fs.rmdirSync(d); // only when empty
            } catch {
              /* not empty, or not made by this save: left */
            }
          }
          return allBack;
        };
        /** The words for a pack that is back (or not): said plainly, never claimed when it is not so. */
        const backWords = (back: boolean) => (back ? "the pack was put back as it was" : `the pack could not be put back completely, and what could not be is in .git/gilb-quarantine/${stamp}`);
        let clean = true;
        // No git of this save is alive while a pack file moves: each is ended and waited for first.
        await endGit();
        let moveFailed: string | null = null;
        try {
          if (!hst) fs.mkdirSync(hold, { mode: 0o700 });
          fs.mkdirSync(holdDir, { mode: 0o700 });
          // The .idx goes first (git finds a pack by its index), the .pack last; they come back in the opposite order.
          for (const f of [...p.files].sort((a, b2) => rank(a) - rank(b2))) {
            try {
              moveObjectFile(path.join(packDir, f), path.join(holdDir, f));
            } catch (e) {
              moveFailed = `${f}: ${(e as ErrLike).code ?? "error"}`;
              throw e;
            }
            moved.push([path.join(packDir, f), path.join(holdDir, f)]);
          }
          for (const ids of [p.ids, reachedIds]) {
            const r = await verifyIds(ids);
            if (r.error || r.bad.length > 0) clean = false;
          }
        } catch {
          const back = putBack();
          if (moveFailed) {
            throw new GitRefused(
              `A pack in the saved history of this project holds a damaged object (${objName} ${first.why}); the bridge tried to set the pack aside, but a file of the pack could not be moved (${moveFailed}) even after trying again for a second, so the pack was not moved and ${backWords(back)}; nothing was saved; the branch was not moved; ${next}`,
            );
          }
          return;
        }
        if (!clean) {
          putBack(); // this was not the pack that holds the bad entry
          continue;
        }
        try {
          await run(["fsck", "--no-dangling", "--no-progress"], undefined, true);
        } catch {
          const back = putBack();
          throw new GitRefused(
            `A pack in the saved history of this project holds a damaged object (${objName} ${first.why}); the bridge tried to set the pack aside, but the check of the whole repo afterwards was not clean, so ${backWords(back)}; nothing was saved; the branch was not moved; ${next}`,
          );
        }
        throw new GitHealed(
          `A damaged pack in the saved history of this project holds ${objName}, which ${first.why}; every object in the pack has a good copy elsewhere in the repo, so the bridge set the pack aside in .git/gilb-quarantine/${stamp} and the check of the whole repo is clean; nothing was saved; the branch was not moved.`,
          [`${first.id} ${objShown(first.id)} ${first.why}: pack set aside in .git/gilb-quarantine/${stamp}`],
        );
      }
      if (blocked > 0) {
        throw new GitRefused(
          `A pack in the saved history of this project holds a damaged object (${objName} ${first.why}); the same pack holds ${blocked} object${blocked === 1 ? "" : "s"} that ${blocked === 1 ? "has" : "have"} no other copy on this computer, so the bridge did not move the pack and changed nothing; nothing was saved; the branch was not moved; ${next}`,
        );
      }
    };
    const checked = await verifyIds(hashIds).catch((e: unknown) => explainFailure(e));
    if (checked.error || checked.bad.length > 0) clearTip();
    if (!checked.error && checked.bad.length > 0) {
      await materializeCopies(checked.bad);
      await setAsideBadPack(checked.bad);
    }
    if (checked.error) throw new GitRefused(`${checked.error[0]!.toUpperCase()}${checked.error.slice(1)}, so nothing was saved (the branch was not moved).`);
    if (checked.bad.length > 0) await settleBad(checked.bad);
    // An object the secret scan could not read as itself was not scanned; the check above must have found it too. It did not (git answered differently the second time): nothing is saved.
    if (scanBad.length > 0) throw new GitRefused(`Object ${scanBad[0]!.id} ${scanBad[0]!.why} when the bridge read it for the check of secrets, but not when it checked every object, so nothing was saved (the branch was not moved).`);
    // Every object the new commit reaches has passed. Only now is the commit object made (in the quarantine) and hashed back here, with no git started for it.
    try {
      commit = (await run(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-F", "-"], message)).toString("utf8").trim();
    } catch (e) {
      await explainFailure(e);
    }
    if (!OBJECT_ID_RE.test(commit)) throw new GitRefused("git did not name the new commit, so nothing was saved (the branch was not moved).");
    {
      const own = path.join(qDir, commit.slice(0, 2), commit.slice(2));
      const there = fs.existsSync(own) ? own : path.join(gitDir, "objects", commit.slice(0, 2), commit.slice(2)); // the same commit already in the repo (same tree, parent, message, second)
      const bad = fs.existsSync(there) ? looseObjectProblem(there, commit) : "was not written where git was told to write it";
      if (bad) {
        clearTip();
        throw new GitRefused(`The new commit ${commit.slice(0, 12)} ${bad}, so nothing was saved (the branch was not moved).`);
      }
    }
    reached.add(commit);
    mark("hash");
    // Checked: only now do the new objects enter the repo (no overwrite, never through a link). No git of this save is alive while they move.
    await endGit();
    const adoptAt = Date.now();
    adoptQuarantineObjects(qDir, path.join(gitDir, "objects"), reached, walkQuarantine(qDir));
    o.onPhase?.("adopt", Date.now() - adoptAt);
    // The adopted objects are hard links (or copies) of the quarantine's files: the repo's own store is complete without this folder, and no git call after this one points at it
    // (the config read below runs against the repo, not the quarantine). Removing it now only brings the link count of each adopted object back to 1. One try, no wait, and never a
    // reason to stop a good save: the cleanup in `finally` tries again with waits.
    try {
      fs.rmSync(qDir, { recursive: true, force: true });
    } catch {
      /* the cleanup in `finally` tries again */
    }
    // The ref is written by the bridge itself, not `git update-ref`: no reflog line is ever written (an existing log file would be
    // appended to even with core.logAllRefUpdates=false), and the lock is made with O_EXCL (a planted link or file there refuses).
    // The branch was named by HEAD above (refRel); it is checked against the parent again once the lock is held (FN1).
    if (readRefTip(gitDir, refRel) !== parent) throw new GitRefused("The branch moved while the bridge saved (another git?), so nothing was saved this time.");
    await o.beforeRefWrite?.();
    const parts = refRel.split("/");
    let dir = gitDir;
    for (const seg of parts.slice(0, -1)) {
      dir = path.join(dir, seg);
      const st = fs.lstatSync(dir, { throwIfNoEntry: false });
      if (!st) fs.mkdirSync(dir);
      else if (st.isSymbolicLink() || !st.isDirectory()) throw new GitRefused(`.git/${path.relative(gitDir, dir)} is not a plain folder, so nothing was saved.`);
    }
    const target = path.join(gitDir, ...parts);
    const lockRel = `${refRel}.lock`;
    const lockPath = `${target}.lock`;
    // The lock is made already holding its content: a temp file with the commit id is written first, the record names that id,
    // then the temp file is hard-linked to the lock name (atomic, and it fails if the lock exists) and removed. A kill at any point
    // leaves either no lock, or a lock whose content the record proves (no birth time needed). Where hard links are not possible,
    // the lock is made with O_EXCL and written (the record still names the id).
    const ownRecord = gitCallFile(o.privateDir, gitDir);
    const ownStart = now();
    const tmpName = `gilb-bridge-ref-${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;
    const tmpPath = path.join(gitDir, tmpName);
    fs.writeFileSync(tmpPath, `${commit}\n`, { flag: "wx", mode: 0o644 });
    // directGit: this record holds the BRIDGE's own pid, with no starter between, and no git of this save runs while the ref is written (endGit above), so the end of this pid is a true proof.
    writeCallRecord(ownRecord, { pid: process.pid, start: ownStart, limit: timeout, gitDir, directGit: true, lockRel, expect: commit, tmp: tmpName, takesIndexLock: true });
    // Set when a lock of this save could not be removed after a failure: the record is then the only proof for removing it later, so the `finally` keeps it. That removal needs rec.pid !== process.pid (see the sweep above), so it works only after a restart of the bridge.
    let lockStays = false;
    try {
      try {
        fs.linkSync(tmpPath, lockPath);
      } catch (e) {
        const code = (e as ErrLike).code;
        if (code === "EEXIST") throw new GitRefused(`Another git is busy in this project (.git/${lockRel}), so nothing was saved this time.`);
        // No hard links here (some file systems): the lock is made and then written.
        let fd: number;
        try {
          fd = fs.openSync(lockPath, "wx", 0o644);
        } catch {
          throw new GitRefused(`Another git is busy in this project (.git/${lockRel}), so nothing was saved this time.`);
        }
        fs.writeSync(fd, `${commit}\n`);
        fs.fsyncSync(fd);
        fs.closeSync(fd);
      }
      try {
        // Part of the work, not cleanup: while the temp file exists the lock, and then the branch file, has a link count of 2, and the scan refuses every later save. A delete that fails fails this save (the catch below removes the lock; the branch is not moved).
        retryWhileBusy(() => fs.rmSync(tmpPath, { force: true }));
        // Compare-after-lock (as `git update-ref <ref> <new> <old>` does): another git that moved the branch between the check above
        // and this lock is not overwritten; nothing is written and the save is "busy".
        if (readRefTip(gitDir, refRel) !== parent) throw new GitRefused("Another git moved the branch while the bridge saved, so nothing was saved this time.");
        const tst = fs.lstatSync(target, { throwIfNoEntry: false });
        if (tst && !tst.isFile() && !tst.isSymbolicLink()) throw new GitRefused(`.git/${refRel} is not a plain file, so nothing was saved.`);
        // The checked index replaces the repo's own while the branch's lock is held, the way git does it: a lock file taken with O_EXCL
        // (a record names it, so a kill in between is proved by the same 1 s window as any other index lock of the bridge), the
        // quarantine's copy renamed onto it, then onto .git/index. A rename replaces the name, never writes through a link there.
        const indexLock = path.join(gitDir, "index.lock");
        // Proof for a kill between here and the second rename (S1G): the quarantine's index is renamed onto index.lock and keeps its
        // inode and birth time (older than this call's start, so the 1 s birth window cannot prove it); its identity is written down
        // first, and a fresh start narrows the window for the empty lock made next.
        const idxSrc = lockIdentity(gitDir, path.basename(qIndex));
        writeCallRecord(ownRecord, { pid: process.pid, start: now(), limit: timeout, gitDir, directGit: true, lockRel, expect: commit, tmp: tmpName, takesIndexLock: true, ...(idxSrc ? { idxSrc } : {}) });
        let lockFd: number;
        try {
          lockFd = fs.openSync(indexLock, "wx", 0o644);
        } catch {
          throw new GitRefused("Another git is busy in this project (.git/index.lock), so nothing was saved this time.");
        }
        fs.closeSync(lockFd);
        try {
          fs.renameSync(qIndex, indexLock);
          fs.renameSync(indexLock, path.join(gitDir, "index"));
        } catch (e) {
          // A failed delete here must not replace `e`, the real reason; the lock then stays and the record is kept as its proof.
          try {
            retryWhileBusy(() => fs.rmSync(indexLock, { force: true }));
          } catch {
            lockStays = true;
          }
          throw e;
        }
        fs.renameSync(lockPath, target); // replaces a link at the target itself; never writes through it
      } catch (e) {
        // Same: the original error is the reason, so a failed delete of the lock is not thrown over it.
        try {
          retryWhileBusy(() => fs.rmSync(lockPath, { force: true }));
        } catch {
          lockStays = true;
        }
        throw e;
      }
    } finally {
      // The branch may have moved already: a throw here would turn a made commit into "The save failed". Both are only cleanup (the record proves nothing without a matching lock), except that a record is kept while a lock of this save stays.
      for (const f of lockStays ? [tmpPath] : [tmpPath, ownRecord]) {
        try {
          fs.rmSync(f, { force: true });
        } catch {
          /* left */
        }
      }
    }
    // After: the same checks again. A change here means something still wrote in the repo while git ran.
    try {
      scanGitDir(gitDir);
      checkGitDirLayout(gitDir);
      const cfgAfter = cfgBytes();
      const same = cfgBefore === null ? cfgAfter === null : cfgAfter !== null && cfgBefore.equals(cfgAfter);
      if (!same) {
        const bad2 = await configNotAllowed();
        if (bad2) throw new GitRefused(`its config gained ${bad2.slice(0, 80)}`);
      }
    } catch (e) {
      return { ok: false, reason: `The repo changed while the bridge saved (${(e as Error).message}); commit ${commit.slice(0, 12)} was made, but something may still be writing in this project.` };
    }
    // Every object of this commit was hashed (all of them, or the new ones on top of a verified parent): it is the new tip, and the idle re-hash of its whole reach is queued.
    writeVerifiedTip(tipFileOf(), commit);
    if (o.rehash === true || (o.rehash !== false && o.children)) scheduleRehash({ algo: objectAlgo, gitDir, folder, tip: commit, tipFile: tipFileOf(), git, hard, env, idleMs: o.rehashIdleMs ?? GIT_REHASH_IDLE_MS, owner: o.children, end: endOpts, spawn: stdSpawn, maxMs: o.testWin?.rehashMaxMs ?? GIT_REHASH_MAX_MS });
    mark("commit");
    return { ok: true, commit, files: files.map((f) => f.path).slice(0, GIT_LIST_CAP), skipped: [...leftOut, ...skipped].slice(0, GIT_LIST_CAP).map(({ path: p, reason }) => ({ path: p, reason })), ...(recovered.length ? { recovered } : {}), ...(inlineHealed.length ? { healed: inlineHealed } : {}) };
  } catch (e) {
    clearTipOnFailure();
    // Healed: run again once (the retry's own heal is reported as a refusal that says what was done, never a loop).
    if (e instanceof GitHealed) return retried ? { ok: false, reason: e.message } : ({ ok: false, reason: e.message, healedRetry: e.notes } as GitSaveResult);
    if (e instanceof GitRefused) return { ok: false, reason: e.message };
    return { ok: false, reason: `The save failed: ${(e as ErrLike)?.message ?? e}` };
  } finally {
    // The quarantine goes on every path: a refusal leaves nothing of it in the repo. The helper never throws, so it never replaces the result above.
    // When a git of this save is not proven gone the names stay (and stay in liveTemps): later saves of this process skip them (removeOwnLeftovers, the scan, the lock list), do not remove them, and run as usual; the next start of the bridge removes the folder and the index copy by the old pid (a git of the old bridge may still hold them, so that is one try), and a lock a still-running git leaves is reported as busy, or as stale after 10 minutes, and never removed on the pid of a starter.
    const mine = [excludes, addDir, qDir, qIndex, qIndex ? `${qIndex}.lock` : ""].filter((p) => p !== "");
    if (await removeTemps(mine, endOwnGit, o, cleanupWaitMs)) for (const p of mine) liveTemps.delete(p);
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// GitHubSync Step 3 (Step.PushGitHub): the push core. The worker in createBridge (kickPush, pushRun) calls it after a save, off the turn path.
// WHY it stands here, next to the save: it runs git through the save's own hardening (gitHardenedArgs, gitEmptyFile, gitNoHooksPath, findGitByName and
// withGitPath for the kept-out PATH, makePrivateAddGitDir, endGitTree, redactSecrets, withoutAbsolutePaths); a module of its own would have to import them back
// from this file (an import cycle the one-file build cannot inline).
// The three rules everything below serves: (1) the token lives in ONE environment value of the git child and nowhere else (not argv, not the URL, not a
// file, not a log, not a result); (2) the push goes where pushRemoteUrl says and nowhere else, whatever the project's own .git/config holds, because git is
// started in a private git dir whose config the bridge wrote (the project's config, hooks, remotes and url.insteadOf are never read) with only the project's
// objects lent to it; (3) history on GitHub is only ever added to: no force, no `+`, no delete, no fetch.
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** The one place the bridge pushes to. Never taken from a request or a queue file; only a test passes another base (a file: URL of a local bare repo). */
export const PUSH_REMOTE_BASE = "https://github.com";
/** GitHub's own limits for owner/name (39 and 100 characters). No `$` trick: a JS `$` without the m flag does not match before a final newline. */
const PUSH_FULL_NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const PUSH_SHA = /^[0-9a-f]{40}$/;
/** One git push may take this long (a first push of a large project is slow; the usual one is seconds). Past it the whole process tree is ended and the push counts as a network failure. */
export const PUSH_TIMEOUT_MS = 120_000;
/** main, the day's sync branch, then -2 … -9. */
const PUSH_SYNC_BRANCH_CAP = 9;
/**
 * With a whole-run limit (PushOnceOptions.deadlineAt), no git is started with less than this left: a push that cannot finish is not begun.
 * WHY 10 s: the usual push is seconds; a git ended after less would only have opened the connection.
 */
export const PUSH_MIN_START_MS = 10_000;

/**
 * The URL of a push: `<base>/<owner>/<name>.git`, from the full name GitHub itself gave (through the token reply). Throws for anything else.
 * WHY so strict: this string decides where the person's code goes. A name of `.` or `..` would climb out of the owner; a name that already ends in `.git` is refused
 * because GitHub has no such repository and `x.git.git` and `x.git` could be read as two spellings of one place.
 */
export function pushRemoteUrl(fullName: string, base: string = PUSH_REMOTE_BASE): string {
  if (typeof fullName !== "string" || !PUSH_FULL_NAME.test(fullName)) throw new Error("The repository name is not an owner/name the bridge pushes to.");
  const repo = fullName.slice(fullName.indexOf("/") + 1);
  if (repo === "." || repo === ".." || /\.git$/i.test(repo)) throw new Error("The repository name is not an owner/name the bridge pushes to.");
  if (base !== PUSH_REMOTE_BASE && !/^file:\/\/\/[^?#\s]*$/.test(base)) throw new Error("The push base is neither GitHub nor a local test folder.");
  return `${base.replace(/\/+$/, "")}/${fullName}.git`;
}

/** The only http URL a TEST may push to: this computer's own address, a port, and the repository's path. */
const PUSH_LOOPBACK_HTTP_URL = /^http:\/\/127\.0\.0\.1:\d{1,5}\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}\.git$/;
/**
 * TEST-ONLY. The URL of a push to a local http server (a stand-in for GitHub's https, see pushOnce's `remoteHttpBase`): `<base>/<owner>/<name>.git`, where base is `http://127.0.0.1:<port>`.
 * The name is judged by pushRemoteUrl's own rule. This is not a second way to widen the real address rule: pushRemoteUrl still takes https://github.com and a file: test folder only.
 */
export function pushRemoteLoopbackHttpUrl(fullName: string, base: string): string {
  pushRemoteUrl(fullName);
  if (typeof base !== "string" || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(base)) throw new Error("The push base is neither GitHub nor a local test folder.");
  return `${base}/${fullName}.git`;
}

/**
 * What the push child keeps of the bridge's environment, and nothing else (so no GIT_TRACE*, GIT_CURL_VERBOSE, GIT_SSH*, SSH_AUTH_SOCK, askpass, proxy or secret of the parent reaches it).
 * WHY no HOME and no USERPROFILE here (PR4a kept both): they name the person's home, and git's https helper (curl) reads `.netrc` from there, so a login the person keeps for
 * another tool could be sent in place of the token. They are SET, to an empty folder of the bridge's own (see pushChildEnv), never left out: with HOME unset curl finds the real home by itself.
 */
const PUSH_ENV_KEEP = ["PATH", "LANG"];
/**
 * Windows only, compared in upper case. LEAD, not measured on a live Windows: what git.exe and its https helper need to load their DLLs and open a socket.
 * HOMEDRIVE and HOMEPATH (PR4a kept them) are gone: they name the real profile, and Git for Windows reads them only when HOME is unset, which it never is here.
 */
const PUSH_ENV_KEEP_WIN = ["SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA"];
/** The only proxy settings a push child may get. Not HTTP_PROXY (the push is https only) and not ALL_PROXY (held until the real GitHub run, with a CA for a proxy that opens TLS). */
export const PUSH_PROXY_NAMES: readonly string[] = ["HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy"];
/**
 * The proxy settings of `env` a push child may get: the four names of PUSH_PROXY_NAMES, each only when it holds a usable value. A new, frozen object.
 * WHY its own step: the bridge calls this ONCE, when it starts, on its own environment, and every push gets that answer. A request, a project file or git's config never reaches it,
 * so nothing a code turn or a page can write decides which machine the person's code and token travel through. The values are never logged (a proxy URL can hold a password).
 *
 * @param {NodeJS.ProcessEnv} env - The bridge's own environment, as it was at start
 * @returns {Readonly<Record<string, string>>} At most the four proxy names, with their values
 */
export function pushProxyEnv(env: NodeJS.ProcessEnv): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of PUSH_PROXY_NAMES) {
    const v = env[name];
    // A value with a line break or a NUL is not a proxy address; an empty one says nothing.
    if (typeof v === "string" && v !== "" && !/[\0\r\n]/.test(v)) out[name] = v;
  }
  return Object.freeze(out);
}
export interface PushChildEnvOptions {
  token: string;
  /** From pushRemoteUrl. Its scheme (https, or file for a test's base) is the only protocol git may use. */
  remoteUrl: string;
  /** The bridge's environment, its PATH already the kept-out one (see findGitByName). */
  parentEnv: NodeJS.ProcessEnv;
  /** An empty folder of the bridge's own (pushHomeDir): what the child gets as HOME, USERPROFILE and XDG_CONFIG_HOME, so nothing of the person's home (.netrc, .gitconfig, .config/git) is found. */
  home: string;
  /** From pushProxyEnv, read once when the bridge started. Only the names of PUSH_PROXY_NAMES are taken from it; without it the child gets no proxy setting. */
  proxy?: Readonly<Record<string, string>> | undefined;
  /** The git dir git is started in: the private one pushOnce makes, never the project's .git (its config is not read). */
  gitDir: string;
  workTree: string;
  /** The project's own objects folder, lent to the private git dir. */
  objectDir?: string | undefined;
  platform?: NodeJS.Platform | undefined;
  /** What git reads as an empty file (gitEmptyFile). Needed on win32, where there is no /dev/null git can open. */
  nul?: string | undefined;
  /** A place that holds no hook (gitNoHooksPath). Needed on win32. */
  hooksPath?: string | undefined;
  /** TEST-ONLY: the URL may be http://127.0.0.1:<port>/... (pushOnce's `remoteHttpBase`). Never set by the bridge's own calls. */
  allowLoopbackHttp?: boolean | undefined;
}
/** The config the push child gets through GIT_CONFIG_COUNT, in order. The first entry is the only place the token is. */
export function pushChildConfig(o: { token: string; remoteUrl: string; hooksPath: string; allowLoopbackHttp?: boolean | undefined }): [string, string][] {
  // TEST-ONLY `allowLoopbackHttp`: plain http, and only to this computer's own address and a port (pushOnce's `remoteHttpBase`). Nothing else ever gets http.
  const scheme = /^(https|file):\/\//.exec(o.remoteUrl)?.[1] ?? (o.allowLoopbackHttp === true && PUSH_LOOPBACK_HTTP_URL.test(o.remoteUrl) ? "http" : undefined);
  if (!scheme) throw new Error("The push URL is neither https nor a local test folder.");
  return [
    // Bound to this one URL: git sends the header only to requests under it, so no other host ever sees it. Basic with the user x-access-token is how GitHub takes an installation token over git's https.
    [`http.${o.remoteUrl}.extraHeader`, `Authorization: Basic ${Buffer.from(`x-access-token:${o.token}`, "utf8").toString("base64")}`],
    // No helper is asked and none can store the token (the person's keychain stays as it was).
    ["credential.helper", ""],
    // An empty GIT_ASKPASS is not passed on by every Windows; this says the same from the config, which outranks SSH_ASKPASS too.
    ["core.askPass", ""],
    ["core.hooksPath", o.hooksPath],
    // A redirect would carry the push (and, to the same host, the header) somewhere the URL rule never checked.
    ["http.followRedirects", "false"],
    ["protocol.allow", "never"],
    [`protocol.${scheme}.allow`, "always"],
    ["push.recurseSubmodules", "no"],
  ];
}
/**
 * The environment of the push child: a NEW one from an allowlist, never the bridge's with things taken out (a name nobody thought of then stays out by default).
 * Throws when it is given nothing usable. The token is in exactly one value (GIT_CONFIG_VALUE_0).
 * HOME, USERPROFILE and XDG_CONFIG_HOME are the bridge's empty folder; the system and global git config are off (GIT_CONFIG_NOSYSTEM, GIT_CONFIG_GLOBAL = the null device, which
 * on Windows is the bridge's own empty file because Git for Windows cannot open `\\.\nul`); TLS checking is never switched off (no GIT_SSL_* and no SSL_CERT_* is passed or set).
 *
 * @param {PushChildEnvOptions} o - The token, the URL, the bridge's environment, the empty home folder and the proxy settings read at start
 * @returns {NodeJS.ProcessEnv} The whole environment of the git child
 */
export function pushChildEnv(o: PushChildEnvOptions): NodeJS.ProcessEnv {
  const win = (o.platform ?? process.platform) === "win32";
  const nul = o.nul ?? (win ? undefined : "/dev/null");
  const hooksPath = o.hooksPath ?? (win ? undefined : "/dev/null");
  if (nul === undefined || hooksPath === undefined) throw new Error("On Windows the push needs the bridge's own empty file and empty hooks folder.");
  if (typeof o.token !== "string" || o.token === "" || /[\0\r\n]/.test(o.token)) throw new Error("There is no usable token for this push.");
  // Judged by the rules of the platform the child runs on (a test names win32 on another system).
  if (typeof o.home !== "string" || !(win ? path.win32 : path.posix).isAbsolute(o.home) || o.home.includes("\0")) throw new Error("The push needs the bridge's own empty home folder.");
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(o.parentEnv)) {
    if (v === undefined) continue;
    // Windows names its variables in any letter case (Path, SystemRoot).
    const name = win ? k.toUpperCase() : k;
    if (PUSH_ENV_KEEP.includes(name) || (win && PUSH_ENV_KEEP_WIN.includes(name))) out[k] = v;
  }
  // Name by name from the answer of pushProxyEnv, never a spread: an object with more in it still gives the child these four at most.
  for (const name of PUSH_PROXY_NAMES) {
    const v = o.proxy?.[name];
    if (typeof v === "string" && v !== "") out[name] = v;
  }
  const config = pushChildConfig({ token: o.token, remoteUrl: o.remoteUrl, hooksPath, allowLoopbackHttp: o.allowLoopbackHttp });
  Object.assign(out, {
    // Every place git and curl look for the person's own settings and logins now leads to the bridge's empty folder.
    HOME: o.home,
    USERPROFILE: o.home,
    XDG_CONFIG_HOME: o.home,
    // The same switches as the save's own git (gitHardenedEnv), minus the identity (a push writes no commit).
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: nul,
    GIT_ATTR_NOSYSTEM: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_NO_LAZY_FETCH: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
    // git's own English words: the classifier below reads them.
    LC_ALL: "C",
    GIT_DIR: o.gitDir,
    GIT_WORK_TREE: o.workTree,
    ...(o.objectDir !== undefined ? { GIT_OBJECT_DIRECTORY: o.objectDir } : {}),
    GIT_CONFIG_COUNT: String(config.length),
  });
  config.forEach(([key, value], i) => {
    out[`GIT_CONFIG_KEY_${i}`] = key;
    out[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return out;
}

export interface PushGitCall {
  bin: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
  timeoutMs: number;
  /** Every git this starts is added while it runs (the bridge's close() ends them), as the save does. */
  children?: Set<ChildProcess> | undefined;
}
export interface PushGitEnd {
  /** git's exit code; null when it was ended by a signal or never started. */
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** The error code when git could not be started (ENOENT, EACCES). */
  error?: string | undefined;
}
export type PushRun = (call: PushGitCall) => Promise<PushGitEnd>;
/** What is kept of each output stream; the rest is read and dropped (the classifier needs the first lines, and a remote must not fill the bridge's memory). */
const PUSH_OUTPUT_MAX = 256 * 1024;
/**
 * Runs one git push with a time limit. Never rejects.
 * WHY not the save's `run`: that one is a closure over one save (its quarantine, call record and lock watch). This one shares the save's ending (endGitTree: on win32 taskkill of the
 * whole tree) and adds what a push needs and a save does not: git push over https works through a child of its own (git-remote-https), so off win32 the git is started as the leader
 * of a process group and the limit ends the whole group, not only git.
 */
export const runPushGit: PushRun = (c) =>
  new Promise((resolve) => {
    const win = process.platform === "win32";
    const out = { stdout: [] as Buffer[], stderr: [] as Buffer[] };
    const kept = { stdout: 0, stderr: 0 };
    let timedOut = false;
    let done = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (code: number | null, error?: string) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out.stdout).toString("utf8"), stderr: Buffer.concat(out.stderr).toString("utf8"), timedOut, ...(error !== undefined ? { error } : {}) });
    };
    let child: ChildProcess;
    try {
      child = spawn(c.bin, c.args, { cwd: c.cwd, env: c.env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], detached: !win });
    } catch (e) {
      return finish(null, String((e as ErrLike)?.code ?? "error"));
    }
    c.children?.add(child);
    for (const name of ["stdout", "stderr"] as const) {
      child[name]?.on("data", (d: Buffer) => {
        const room = PUSH_OUTPUT_MAX - kept[name];
        if (room <= 0) return;
        out[name].push(d.subarray(0, room));
        kept[name] += Math.min(room, d.length);
      });
    }
    const group = (signal: NodeJS.Signals) => {
      try {
        if (!win && child.pid !== undefined) process.kill(-child.pid, signal);
      } catch {
        /* the group is gone */
      }
    };
    child.once("error", (e) => {
      c.children?.delete(child);
      finish(null, String((e as ErrLike)?.code ?? "error"));
    });
    child.once("close", (code) => {
      c.children?.delete(child);
      finish(code);
    });
    timer = setTimeout(() => {
      timedOut = true;
      group("SIGTERM");
      void endGitTree(child).then(() => {
        // What ignored the polite end, and anything git had started that still holds the pipes.
        group("SIGKILL");
        // No close comes while some process still holds a pipe (a starter's child on Windows): the answer does not wait for it for ever.
        const late = setTimeout(() => {
          c.children?.delete(child);
          finish(null);
        }, 2000);
        late.unref();
      });
    }, c.timeoutMs);
  });

export type PushCode = "auth" | "link-broken" | "network" | "rate-limited" | "too-large" | "rejected" | "unknown";
export type PushClass = { kind: "pushed" } | { kind: "non-ff" } | { kind: "error"; code: PushCode; retry: boolean };
/**
 * The words of git (and of GitHub, passed on by git as `remote:` lines) that each outcome class is read from. The first row that matches wins, so the order is part of the rule:
 * a file-size or secret refusal also says "pre-receive hook declined", a rate limit can come as a 403, and "The remote end hung up" follows many other failures.
 * `where`: "out" is --porcelain's stdout (one line per ref, tab-separated, written by the pushing git itself), "any" is stdout and stderr together.
 * `proof`: REAL = these exact words were produced by a real git in src/gitPush.test.mjs (git 2.50.1, Apple Git-155, a local bare repo over file:, 2026-12-05).
 *          LEAD = written from memory of git's https transport and of GitHub's messages; NOT proven. Each LEAD row is to be checked against the recorded real push run
 *          (brief section 7) and its `sample` replaced by the recorded words.
 */
export const PUSH_CLASSIFIERS: readonly { cls: PushCode | "non-ff"; retry: boolean; where: "out" | "any"; match: RegExp; proof: "REAL" | "LEAD"; sample: string }[] = [
  { cls: "non-ff", retry: false, where: "out", match: /^!\t[^\t\n]*\t\[rejected\] \((?:non-fast-forward|fetch first)\)/m, proof: "REAL", sample: "!\t<sha>:refs/heads/main\t[rejected] (fetch first)" }, // also REAL: "[rejected] (non-fast-forward)", when the pushed commit is an ancestor of the remote's
  { cls: "non-ff", retry: false, where: "out", match: /^!\t[^\t\n]*\t\[remote rejected\] \((?:non-fast-forward|fetch first)\)/m, proof: "LEAD", sample: "!\t<sha>:refs/heads/main\t[remote rejected] (non-fast-forward)" },
  { cls: "too-large", retry: false, where: "any", match: /\bGH001\b|exceeds GitHub's file size limit|file too large/i, proof: "LEAD", sample: "remote: error: GH001: Large files detected. You may want to try Git Large File Storage" },
  { cls: "rejected", retry: false, where: "any", match: /\bGH013\b|GITHUB PUSH PROTECTION|Push cannot contain secrets/i, proof: "LEAD", sample: "remote: error: GH013: Repository rule violations found for refs/heads/main." },
  { cls: "rate-limited", retry: true, where: "any", match: /returned error: 429|secondary rate limit|rate limit exceeded|too many requests/i, proof: "LEAD", sample: "fatal: unable to access 'https://github.com/o/r.git/': The requested URL returned error: 429" },
  { cls: "auth", retry: false, where: "any", match: /Authentication failed|could not read Username|could not read Password|terminal prompts disabled|returned error: 40[13]|Invalid username or (?:password|token)|Permission to \S+ denied/i, proof: "LEAD", sample: "fatal: Authentication failed for 'https://github.com/o/r.git/'" },
  { cls: "link-broken", retry: false, where: "any", match: /does not appear to be a git repository/i, proof: "REAL", sample: "fatal: '<path>' does not appear to be a git repository" },
  { cls: "link-broken", retry: false, where: "any", match: /Repository not found|repository '[^'\n]*' not found|returned error: 404/i, proof: "LEAD", sample: "remote: Repository not found.\nfatal: repository 'https://github.com/o/r.git/' not found" },
  { cls: "network", retry: true, where: "any", match: /Could not resolve host|Failed to connect to|Couldn't connect to server|Connection refused|Connection timed out|Operation timed out|Connection reset|Network is unreachable|returned error: 5\d\d|The remote end hung up unexpectedly|unexpected disconnect|early EOF|SSL_connect|SSL connection/i, proof: "LEAD", sample: "fatal: unable to access 'https://github.com/o/r.git/': Could not resolve host: github.com" },
  // Any other refusal by the remote's own checks (a protected branch, a repository rule): GitHub said no, and a retry would get the same answer.
  { cls: "rejected", retry: false, where: "out", match: /^!\t[^\t\n]*\t\[remote rejected\]/m, proof: "REAL", sample: "!\t<sha>:refs/heads/main\t[remote rejected] (pre-receive hook declined)" },
];
/**
 * What one finished git push was. `pushed` only when git exited 0 and --porcelain lists no refused ref (REAL: "*\t<sha>:refs/heads/main\t[new branch]",
 * " \t<sha>:refs/heads/main\t<old>..<new>" and "=\t<sha>:refs/heads/main\t[up to date]", each followed by "Done"). A push that was stopped for its time limit
 * counts as a network failure (to be tried again); a git that could not be started, and words no row knows, are "unknown".
 */
export function classifyPush(r: { code: number | null; stdout: string; stderr: string; timedOut?: boolean | undefined; error?: string | undefined }): PushClass {
  if (r.timedOut) return { kind: "error", code: "network", retry: true };
  if (r.error !== undefined) return { kind: "error", code: "unknown", retry: false };
  if (r.code === 0 && !/^!\t/m.test(r.stdout)) return { kind: "pushed" };
  const any = `${r.stdout}\n${r.stderr}`;
  for (const row of PUSH_CLASSIFIERS) {
    if (!row.match.test(row.where === "out" ? r.stdout : any)) continue;
    return row.cls === "non-ff" ? { kind: "non-ff" } : { kind: "error", code: row.cls, retry: row.retry };
  }
  return { kind: "error", code: "unknown", retry: false };
}

/**
 * A line of a result that came from git or from the remote: the token (as it is and in both base64 forms it could take) replaced first, then the save's secret scrubber and
 * path scrubber, then one line of at most 300 characters. WHY all of it: a remote writes `remote:` lines of its own choosing, and git names files by their full path.
 */
function pushSafeText(text: string, o: { token: unknown; folder: string; privateDir: string; gitBin?: string | undefined; platform?: string | undefined }): string {
  let t = text;
  if (typeof o.token === "string" && o.token !== "") {
    for (const s of [o.token, Buffer.from(`x-access-token:${o.token}`, "utf8").toString("base64"), Buffer.from(o.token, "utf8").toString("base64")]) t = t.split(s).join("[redacted]");
  }
  t = withoutAbsolutePaths(redactSecrets(t), { folder: o.folder, privateDir: o.privateDir, ...(o.gitBin !== undefined ? { gitBin: o.gitBin } : {}), ...(o.platform !== undefined ? { platform: o.platform } : {}) });
  return messageText(t, true).slice(0, 300);
}
/** What git said, without its hints and its progress frame: the lines a person (and the log) can use. */
function pushDetailOf(r: PushGitEnd): string {
  if (r.timedOut) return "git push took too long and was stopped.";
  if (r.error !== undefined) return `git could not be started (${r.error}).`;
  return `${r.stderr}\n${r.stdout}`
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !/^hint:|^To |^Done$/.test(l))
    .slice(0, 6)
    .join(" / ");
}

export interface PushOnceOptions {
  /** The project's folder (its .git holds the saved commit). */
  folder: string;
  /** The saved commit, 40 hex. */
  sha: string;
  /** The repository the TOKEN is for, as GitHub named it in the token reply. The URL is built from this and from nothing else. */
  repo: { id: number; fullName: string };
  token: string;
  /** The bridge's private git folder (the save's): git's working directory, and where the private git dir of this push is made and removed. */
  privateDir: string;
  /** The clock: names the day of a sync branch (UTC). */
  now?: (() => number) | undefined;
  /** TEST-ONLY: a file: URL of a folder that holds <owner>/<name>.git bare repos. The bridge's own calls never pass it, and nothing in a request reaches it. */
  remoteBase?: string | undefined;
  /** TEST-ONLY: `http://127.0.0.1:<port>`, a local http server that stands in for GitHub's https (it asks for Basic auth like GitHub). Instead of `remoteBase`, never with it. Only a test passes it. */
  remoteHttpBase?: string | undefined;
  /** TEST-ONLY: stands in for runPushGit (a test records the calls, or answers with recorded words). */
  run?: PushRun | undefined;
  /** The bridge's environment (default: its own). Only the allowlist of pushChildEnv is passed on. */
  env?: NodeJS.ProcessEnv | undefined;
  /** The proxy settings the bridge read ONCE when it started (pushProxyEnv). Never read from `env` at push time; without it the child gets no proxy setting. */
  proxy?: Readonly<Record<string, string>> | undefined;
  gitBin?: string | undefined;
  /** As in a save: folders the git is never taken from. */
  keepOutOfPath?: readonly string[] | undefined;
  platform?: NodeJS.Platform | undefined;
  /** TEST-ONLY: instead of PUSH_TIMEOUT_MS. */
  timeoutMs?: number | undefined;
  /**
   * The moment the WHOLE call must be over, in ms of the computer's own clock (Date.now, as the git time limits are; not `now`, which only names the day).
   * Each git then gets what is left, at most its usual limit, and none is started with less than PUSH_MIN_START_MS left. Without it the call is as it was: no limit of its own.
   * WHY: the caller holds a token that ends; one call runs up to ten gits (main, then the day's sync branches), and without this it could outlast the token.
   */
  deadlineAt?: number | undefined;
  /** TEST-ONLY: instead of PUSH_MIN_START_MS. */
  minStartMs?: number | undefined;
  children?: Set<ChildProcess> | undefined;
  log?: ((line: string) => void) | undefined;
}
export type PushResult =
  | { pushed: true; branch: string; ms: number; tries: number }
  /**
   * `detail` is for the log and a status line: scrubbed, one line, 300 characters at most. `tries`: how many git pushes ran.
   * `deadline`: the call stopped because its whole-run time (deadlineAt) was up, and nothing was pushed. Always with code "network" and retry true: the same push is tried again later.
   */
  | { pushed: false; code: PushCode; retry: boolean; detail: string; ms: number; tries: number; deadline?: true | undefined };

/**
 * Pushes one saved commit to the linked repository: `git push --porcelain --no-verify <url> <sha>:refs/heads/main`, never forced. Never throws.
 * When main on GitHub holds other history (non-fast-forward), the same commit goes to `gilb/sync-<UTC date>` instead, and main is left as it is; when that branch holds other
 * history too, to `-2`, `-3` … `-9`. A later commit of the same day is refused by main again and then fast-forwards the same sync branch, so the day's work stays on one branch.
 * Nothing is fetched and nothing is written into the project's .git: git runs in a private git dir made for this push and removed after it.
 * The child's home is the empty folder `home` in the project's push folder (pushHomeDir), made here if needed and left in place; a push with something in it does not run.
 * This function reads and writes no queue file; the caller (the worker in createBridge) owns the queue and the log.
 * Time: each git gets PUSH_TIMEOUT_MS (2 minutes). The call runs one git per branch it tries (main, then up to nine sync branches); `deadlineAt` bounds them together.
 * ONE commit goes to ONE branch per call: a call that ends without `pushed` has pushed nothing.
 */
export async function pushOnce(o: PushOnceOptions): Promise<PushResult> {
  const now = o.now ?? Date.now;
  const t0 = Date.now();
  const platform = o.platform ?? process.platform;
  let tries = 0;
  let gitBin = o.gitBin;
  let pushDir = "";
  const fail = (code: PushCode, detail: string, retry = false): PushResult => ({
    pushed: false,
    code,
    retry,
    detail: pushSafeText(detail, { token: o.token, folder: o.folder, privateDir: o.privateDir, gitBin, platform }),
    ms: Date.now() - t0,
    tries,
  });
  try {
    if (typeof o.token !== "string" || o.token === "" || o.token.length > 4096 || /[\0\r\n]/.test(o.token)) return fail("auth", "There is no usable token for this push.");
    if (typeof o.sha !== "string" || !PUSH_SHA.test(o.sha)) return fail("unknown", "The commit to push is not a full commit id.");
    if (!Number.isSafeInteger(o.repo?.id) || o.repo.id <= 0) return fail("link-broken", "The linked repository has no usable id.");
    let url: string;
    try {
      if (o.remoteHttpBase !== undefined && o.remoteBase !== undefined) throw new Error("A push has one test remote, not two.");
      url = o.remoteHttpBase !== undefined ? pushRemoteLoopbackHttpUrl(o.repo.fullName, o.remoteHttpBase) : pushRemoteUrl(o.repo.fullName, o.remoteBase);
    } catch (e) {
      return fail("link-broken", (e as Error).message);
    }
    fs.mkdirSync(o.privateDir, { recursive: true, mode: 0o700 });
    const folder = fs.realpathSync.native(o.folder);
    const gitDir = gitDirOf(folder);
    if (!gitDir) return fail("unknown", "This project has no saved history yet, so there is nothing to push.");
    if (objectFormatOf(gitDir) !== "sha1") return fail("unknown", "This project's history uses SHA-256 names, which GitHub does not take.");
    // The git, and the PATH its children get: exactly as a save finds them (an explicit gitBin is a test's own and is left alone).
    const env0 = o.env ?? process.env;
    const byName = gitBin === undefined ? findGitByName({ env: env0, platform: process.platform, folder, keepOut: o.keepOutOfPath }) : null;
    if (byName) {
      if (byName.bin === null || !byName.value) return fail("unknown", "git is not installed on this computer (or not on the bridge's PATH), so nothing was pushed.");
      gitBin = byName.bin;
    }
    const bin = gitBin ?? "git";
    const hooks = gitNoHooksPath(o.privateDir, platform);
    if (hooks.notEmpty) return fail("unknown", "The bridge's empty hooks folder is not empty, so nothing was pushed.");
    // The child's HOME. Checked on every push: a `.netrc` or a `.gitconfig` put there since the last one would be read by curl or git as the person's own.
    const home = pushHomeDir(pushStateDir(o.privateDir, gitDir));
    if (home.notEmpty) return fail("unknown", "The bridge's empty home folder is not empty, so nothing was pushed.");
    // A private git dir an earlier push of this process left (its removal was refused): the save's own sweep, by this push's names.
    removeOwnLeftovers(o.privateDir, (n) => Number(/^pushgit-(\d+)-/.exec(n)?.[1]), (n) => (/^pushgit-\d+-[0-9a-f]{12}$/.test(n) ? "directory" : null), o.log);
    pushDir = path.join(o.privateDir, `pushgit-${process.pid}-${crypto.randomBytes(6).toString("hex")}`);
    liveTemps.add(pushDir);
    // The git dir of this push: a config the bridge wrote (no remote, no url.insteadOf, no hook, no helper) and the project's objects, lent read-only by GIT_OBJECT_DIRECTORY.
    makePrivateAddGitDir(pushDir, gitDir, "sha1", "ref: refs/heads/main", []);
    // The empty file git reads as its global config and attributes: this push's own, inside its own folder. WHY not gitEmptyFile: on Windows that one is a single file of the
    // bridge's private folder that every call makes empty again, and a save that reads it at the same moment would see it cut. Here nothing else ever opens it.
    const nul = path.join(pushDir, "empty");
    fs.writeFileSync(nul, "", { mode: 0o600, flag: "wx" });
    const env = pushChildEnv({ token: o.token, remoteUrl: url, parentEnv: byName ? withGitPath(env0, byName, process.platform) : env0, home: home.path, proxy: o.proxy, gitDir: pushDir, workTree: folder, objectDir: path.join(gitDir, "objects"), platform, nul, hooksPath: hooks.path, allowLoopbackHttp: o.remoteHttpBase !== undefined });
    const hard = gitHardenedArgs(hooks.path, nul, nul);
    const run = o.run ?? runPushGit;
    const day = new Date(now()).toISOString().slice(0, 10);
    const branches = ["main", `gilb/sync-${day}`];
    for (let n = 2; n <= PUSH_SYNC_BRANCH_CAP; n++) branches.push(`gilb/sync-${day}-${n}`);
    const perGit = o.timeoutMs ?? PUSH_TIMEOUT_MS;
    const outOfTime = (): PushResult => ({ pushed: false, code: "network", retry: true, detail: "The push ran out of its time and was stopped; it is tried again later.", ms: Date.now() - t0, tries, deadline: true });
    for (const branch of branches) {
      // --- The whole-run limit: this git gets what is left of it, and is not started for less than the minimum ---
      const left = o.deadlineAt === undefined ? Infinity : o.deadlineAt - Date.now();
      if (left < (o.minStartMs ?? PUSH_MIN_START_MS)) return outOfTime();
      const limit = Math.min(perGit, left);
      tries++;
      // No `--force`, no `+` before the refspec, and the left side is always a commit id (an empty left side would delete the branch).
      const r = await run({ bin, args: [...hard, "push", "--porcelain", "--no-verify", url, `${o.sha}:refs/heads/${branch}`], env, cwd: o.privateDir, timeoutMs: limit, children: o.children });
      const c = classifyPush(r);
      if (c.kind === "pushed") return { pushed: true, branch, ms: Date.now() - t0, tries };
      if (c.kind === "non-ff") continue;
      // A git that was ended at a limit shorter than its usual one was ended by the whole-run limit: said so, so the caller can tell it from a slow network.
      if (r.timedOut && limit < perGit) return outOfTime();
      return fail(c.code, pushDetailOf(r), c.retry);
    }
    return fail("unknown", "main and every gilb/sync branch of today hold other history on GitHub, so nothing was pushed.");
  } catch (e) {
    return fail("unknown", e instanceof GitRefused ? e.message : `The push failed: ${(e as ErrLike)?.message ?? e}`);
  } finally {
    if (pushDir) {
      try {
        retryWhileBusy(() => fs.rmSync(pushDir, { recursive: true, force: true }));
        liveTemps.delete(pushDir);
      } catch (e) {
        // It stays in liveTemps, so no later sweep of this process takes it from under a git that may still hold it. It holds no secret: a config, a HEAD and two empty folders.
        o.log?.(`git push: could not remove ${path.basename(pushDir)} (${String((e as ErrLike)?.code ?? "error")})`);
      }
    }
  }
}

/** The repository a token is for must be the one the queued commit was saved for; anything else (a link that was changed, a forged token reply) stops the push as a broken link. */
export function repoGuard(queued: { repoId: number }, tokenRepo: { id: number }): { ok: true } | { ok: false; code: "link-broken" } {
  return Number.isSafeInteger(tokenRepo?.id) && tokenRepo.id > 0 && tokenRepo.id === queued?.repoId ? { ok: true } : { ok: false, code: "link-broken" };
}

/**
 * How long to wait before try number `attempts` + 1: 2, 4, 8 … seconds, at most 300, each moved by up to 20 % either way (`rand` gives 0 to 1) so many bridges do not
 * return at the same second. A Retry-After the server gave (seconds) wins as it is, capped at one hour.
 */
export function pushBackoffMs(attempts: number, rand: () => number = Math.random, retryAfterS?: number): number {
  if (retryAfterS !== undefined && Number.isFinite(retryAfterS) && retryAfterS >= 0) return Math.round(Math.min(retryAfterS, 3600) * 1000);
  const n = Number.isFinite(attempts) ? Math.max(1, Math.floor(attempts)) : 1;
  const base = Math.min(300, 2 ** Math.min(n, 30)) * 1000;
  const r = Math.min(1, Math.max(0, rand()));
  return Math.round(base * (0.8 + 0.4 * r));
}

/** One commit waiting to be pushed. There is no token, header or text of git in it, by its shape: readPushQueue refuses a file with any other field. */
export interface PushQueueEntry {
  repoId: number;
  fullName: string;
  sha: string;
  /** ms since 1970. */
  enqueuedAt: number;
  attempts: number;
  /** ms since 1970. */
  nextAttemptAt: number;
  lastCode: PushCode | null;
}
export const PUSH_QUEUE_FILE = "push-queue.json";
export const PUSH_LOG_FILE = "push-log.jsonl";
export const PUSH_QUEUE_MAX_BYTES = 4096;
/** The log starts again past this size (the old one is kept once, as push-log.1.jsonl): evidence for the meters, not an archive. */
const PUSH_LOG_MAX_BYTES = 1024 * 1024;
const PUSH_CODES: readonly PushCode[] = ["auth", "link-broken", "network", "rate-limited", "too-large", "rejected", "unknown"];
const PUSH_QUEUE_KEYS = ["attempts", "enqueuedAt", "fullName", "lastCode", "nextAttemptAt", "repoId", "sha"];
/**
 * A try that ends in "unknown" (words no row of PUSH_CLASSIFIERS knows, or a push that could not run) is tried again this many times after the first, with the usual backoff.
 * WHY a limit: nobody knows whether the next try will differ, so one try more is a fair price; but a push that fails the same unknown way for ever must end in a state a page can show.
 */
export const PUSH_UNKNOWN_RETRIES = 3;
/**
 * True when the waiting commit's push has ended in a failure that is not tried again and does not stop the link: "unknown" after its retries (the count of this run of unknowns
 * is the entry's `attempts`: the worker starts it again at 1 when the class changes to unknown), and a refusal by the remote's own rule ("rejected", "too-large"), which a retry cannot fix.
 * Read from the queue file, so it holds after a restart. A newer commit replaces the entry and is tried at once.
 */
export function pushFailedOf(e: PushQueueEntry | null): boolean {
  if (!e) return false;
  if (e.lastCode === "unknown") return e.attempts > PUSH_UNKNOWN_RETRIES;
  return e.lastCode === "rejected" || e.lastCode === "too-large";
}
/** The end of a temp file's name, after the name of the file it is written for (writePushFile). */
const PUSH_TMP_TAIL = /^\.tmp-\d+-[0-9a-f]{12}$/;
const PUSH_BRANCH = /^(?:main|gilb\/sync-\d{4}-\d{2}-\d{2}(?:-[2-9])?)$/;

/**
 * The folder of one project's push queue and push log: <the bridge's private git folder>/push/<the project's key>. The key is the one the save names a project's own files by
 * (its call record, its verified tip): the first 32 hex of the SHA-256 of its .git path, so no folder name of the person becomes a path part here.
 */
export function pushStateDir(privateDir: string, gitDir: string): string {
  return path.join(privateDir, "push", crypto.createHash("sha256").update(gitDir).digest("hex").slice(0, 32));
}
/**
 * The home folder of a project's push child: `<the project's push folder>/home`, made if needed (0700), with whether something is in it.
 * WHY a folder and not "no HOME": with HOME unset, curl asks the system for the person's real home and reads `.netrc` there. An empty folder of the bridge's own gives it,
 * and git, a home with nothing in it. Throws when something else stands in its place (a link would lead back to a real home).
 *
 * @param {string} stateDir - The project's push folder (pushStateDir)
 * @returns {{ path: string; notEmpty: boolean }} The folder, and true when it holds anything (the caller then runs no git)
 */
export function pushHomeDir(stateDir: string): { path: string; notEmpty: boolean } {
  pushDirReady(stateDir);
  const dir = path.join(stateDir, "home");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // lstat: a link to a folder is not a folder here.
  if (!fs.lstatSync(dir).isDirectory()) throw new Error("The bridge's empty home folder is not a folder.");
  return { path: dir, notEmpty: fs.readdirSync(dir).length > 0 };
}
/** The entry, when `j` is exactly one: every field of the right kind and no other field. */
function pushQueueEntryOf(j: unknown): PushQueueEntry | null {
  if (typeof j !== "object" || j === null || Array.isArray(j)) return null;
  const e = j as Record<string, unknown>;
  if (Object.keys(e).sort().join(",") !== PUSH_QUEUE_KEYS.join(",")) return null;
  const time = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  if (!Number.isSafeInteger(e.repoId) || (e.repoId as number) <= 0) return null;
  if (typeof e.sha !== "string" || !PUSH_SHA.test(e.sha)) return null;
  if (typeof e.fullName !== "string") return null;
  try {
    pushRemoteUrl(e.fullName);
  } catch {
    return null;
  }
  if (!time(e.enqueuedAt) || !time(e.nextAttemptAt) || !time(e.attempts)) return null;
  if (e.lastCode !== null && !PUSH_CODES.includes(e.lastCode as PushCode)) return null;
  return { repoId: e.repoId as number, fullName: e.fullName, sha: e.sha, enqueuedAt: e.enqueuedAt, attempts: e.attempts, nextAttemptAt: e.nextAttemptAt, lastCode: e.lastCode as PushCode | null };
}
/**
 * Reads one small file of a project's push folder (the queue, the link) the careful way, and gives its text. `what` names the file in a `problem` ("push queue").
 * A link, anything that is not a plain file, and more than 4 KB are a `problem` to log (which never quotes the file); a file that is not there is `absent`. Never throws.
 * WHY one reader for both files: each decides where the person's code goes, so each gets the same distrust of a file something else may have put there.
 */
function readPushFile(dir: string, name: string, what: string): { text: string } | { absent: true } | { problem: string } {
  const file = path.join(dir, name);
  let fd: number | undefined;
  try {
    const dst = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!dst) return { absent: true };
    if (!dst.isDirectory()) return { problem: `the ${what}'s folder is not a folder` };
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!st) return { absent: true };
    if (st.isSymbolicLink()) return { problem: `the ${what} file is a link` };
    if (!st.isFile()) return { problem: `the ${what} file is not a plain file` };
    if (st.size > PUSH_QUEUE_MAX_BYTES) return { problem: `the ${what} file is larger than 4 KB` };
    // Opened without following a link and without blocking (a link or a pipe put there after the look above), and judged again by what was opened.
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0) | (fs.constants.O_NOFOLLOW ?? 0));
    const now = fs.fstatSync(fd);
    if (!now.isFile() || now.size > PUSH_QUEUE_MAX_BYTES) return { problem: `the ${what} file is not a plain file of 4 KB or less` };
    const buf = Buffer.alloc(PUSH_QUEUE_MAX_BYTES + 1);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    if (n > PUSH_QUEUE_MAX_BYTES) return { problem: `the ${what} file is larger than 4 KB` };
    return { text: buf.subarray(0, n).toString("utf8") };
  } catch (e) {
    return { problem: `the ${what} file could not be read (${String((e as ErrLike)?.code ?? "error")})` };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
/**
 * Reads the queue. A file that is not exactly what the bridge writes (a link, not a plain file, more than 4 KB, not JSON, a field too many or of the wrong kind) is HOSTILE:
 * the answer is no entry and a `problem` to log (which never quotes the file). WHY: the entry decides which commit goes to which repository, so a file something else wrote is never half-believed.
 * Never throws.
 */
export function readPushQueue(dir: string): { entry: PushQueueEntry | null; problem?: string } {
  const r = readPushFile(dir, PUSH_QUEUE_FILE, "push queue");
  if ("absent" in r) return { entry: null };
  if ("problem" in r) return { entry: null, problem: r.problem };
  let j: unknown;
  try {
    j = JSON.parse(r.text);
  } catch {
    return { entry: null, problem: "the push queue file is not JSON" };
  }
  const entry = pushQueueEntryOf(j);
  return entry ? { entry } : { entry: null, problem: "the push queue file does not have the shape the bridge writes" };
}
/** The project's push folder, made if needed; throws when something else stands there (a link would lead the queue out of the bridge's private place). */
function pushDirReady(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(dir).isDirectory()) throw new Error("The push queue's folder is not a folder.");
}
/**
 * Writes one file of a project's push folder so that a kill at any moment leaves either the old file or the new one, whole: a temp file in the same folder (so the rename stays on
 * one disk), synced, then renamed over the file. A temp file a killed write left is never read as the file (its name is not the file's) and is removed here. Throws when the disk refuses.
 * The queue and the link are both written by this, and by nothing else.
 * @param beforeRename TEST-ONLY: runs between the sync and the rename, so a test can fail the write exactly there.
 */
function writePushFile(dir: string, name: string, text: string, beforeRename?: () => void): void {
  pushDirReady(dir);
  // `<name>.tmp-<pid>-<12 hex>`: the names this function itself gives, and no other file of the folder.
  const mine = (n: string) => n.startsWith(`${name}.tmp-`) && PUSH_TMP_TAIL.test(n.slice(name.length));
  for (const n of fs.readdirSync(dir)) if (mine(n)) fs.rmSync(path.join(dir, n), { force: true, recursive: true });
  const tmp = path.join(dir, `${name}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`);
  try {
    const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
    try {
      fs.writeSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    beforeRename?.();
    // A rename replaces a link itself and never writes through it.
    retryWhileBusy(() => fs.renameSync(tmp, path.join(dir, name)));
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  // The new name is in the folder: the folder is synced too, where the system lets a folder be opened (not Windows). Without it the file is still whole, only possibly the older one after a power cut.
  try {
    const dfd = fs.openSync(dir, fs.constants.O_RDONLY);
    try {
      fs.fsyncSync(dfd);
    } finally {
      fs.closeSync(dfd);
    }
  } catch {
    /* see above */
  }
}
/** Writes the queue (see writePushFile for how). */
function writePushQueue(dir: string, entry: PushQueueEntry, beforeRename?: () => void): void {
  // Field by field, never a spread: nothing a caller's object carries besides these seven reaches the disk.
  const text = JSON.stringify({ repoId: entry.repoId, fullName: entry.fullName, sha: entry.sha, enqueuedAt: entry.enqueuedAt, attempts: entry.attempts, nextAttemptAt: entry.nextAttemptAt, lastCode: entry.lastCode }) + "\n";
  writePushFile(dir, PUSH_QUEUE_FILE, text, beforeRename);
}
/**
 * Puts a saved commit in the project's queue. One live entry: a newer commit takes the place of the older (it contains it, so one push carries both), with its tries counted from 0
 * and due at once. The same commit again changes nothing (its count and its wait stay). Throws for a commit id, repository id or name the bridge would not push.
 */
export function enqueuePush(dir: string, e: { repoId: number; fullName: string; sha: string }, now: number, beforeRename?: () => void): PushQueueEntry {
  const fresh = pushQueueEntryOf({ repoId: e.repoId, fullName: e.fullName, sha: e.sha, enqueuedAt: Math.floor(now), attempts: 0, nextAttemptAt: Math.floor(now), lastCode: null });
  if (!fresh) throw new Error("This is not a commit and repository the bridge can queue for a push.");
  const old = readPushQueue(dir).entry;
  if (old && old.sha === fresh.sha && old.repoId === fresh.repoId && old.fullName === fresh.fullName) return old;
  writePushQueue(dir, fresh, beforeRename);
  return fresh;
}
/**
 * Writes down a try: one more attempt, the outcome class and when the next try is due. Null (nothing written) when the queue no longer holds that commit: a newer one took its place while the push ran.
 * The worker calls it BEFORE a try starts (with the entry's own `lastCode`, which is null for a commit not tried yet), so a bridge that dies in the middle of a try has still counted it.
 * `code` null keeps "no outcome known".
 */
export function markAttempt(dir: string, a: { sha: string; code: PushCode | null; nextAttemptAt: number }): PushQueueEntry | null {
  const old = readPushQueue(dir).entry;
  if (!old || old.sha !== a.sha) return null;
  const next = pushQueueEntryOf({ ...old, attempts: old.attempts + 1, lastCode: a.code, nextAttemptAt: Math.floor(a.nextAttemptAt) });
  if (!next) throw new Error("This is not an attempt the bridge can write down.");
  writePushQueue(dir, next);
  return next;
}
/**
 * Writes down how a try that markAttempt already counted ended: the outcome class and when the next try is due, with NO new attempt. `attempts` puts the count back to a number
 * (a refusal that is not a failed try, and a try the bridge itself ended at close). Null (nothing written) when the queue no longer holds that commit.
 */
export function settleAttempt(dir: string, a: { sha: string; code: PushCode | null; nextAttemptAt: number; attempts?: number }): PushQueueEntry | null {
  const old = readPushQueue(dir).entry;
  if (!old || old.sha !== a.sha) return null;
  const next = pushQueueEntryOf({ ...old, attempts: a.attempts ?? old.attempts, lastCode: a.code, nextAttemptAt: Math.floor(a.nextAttemptAt) });
  if (!next) throw new Error("This is not an attempt the bridge can write down.");
  writePushQueue(dir, next);
  return next;
}
/** Empties the queue after a push. With `sha`: only when the queue still holds that commit (a newer one that came in while the push ran stays). True when a file was removed. */
export function clearPushQueue(dir: string, sha?: string): boolean {
  const file = path.join(dir, PUSH_QUEUE_FILE);
  if (sha !== undefined) {
    const r = readPushQueue(dir);
    // A hostile file is removed whatever it claims: it must not sit there and be reported for ever.
    if (!r.problem && r.entry?.sha !== sha) return false;
  }
  if (!fs.lstatSync(file, { throwIfNoEntry: false })) return false;
  fs.rmSync(file, { force: true, recursive: true });
  return true;
}
/**
 * One line of the push log (push-log.jsonl), for the latency and reliability meters: when, which commit, how it ended ("pushed" or the outcome class), the branch, how long, which try.
 * Built field by field from checked values, so no token, header or word of git can be in it. Throws for a row that is not one.
 */
export function appendPushLog(dir: string, row: { at: number; sha: string; outcome: "pushed" | PushCode; branch?: string | undefined; ms: number; attempts: number }): void {
  const num = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  if (!num(row.at) || !num(row.ms) || !num(row.attempts) || typeof row.sha !== "string" || !PUSH_SHA.test(row.sha)) throw new Error("This is not a row of the push log.");
  if (row.outcome !== "pushed" && !PUSH_CODES.includes(row.outcome)) throw new Error("This is not a row of the push log.");
  if (row.branch !== undefined && (typeof row.branch !== "string" || !PUSH_BRANCH.test(row.branch))) throw new Error("This is not a row of the push log.");
  pushDirReady(dir);
  const file = path.join(dir, PUSH_LOG_FILE);
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  // Something else in its place (a link, a folder) is removed, not written through.
  if (st && !st.isFile()) fs.rmSync(file, { force: true, recursive: true });
  else if (st && st.size > PUSH_LOG_MAX_BYTES) retryWhileBusy(() => fs.renameSync(file, path.join(dir, "push-log.1.jsonl")));
  const line = JSON.stringify({ at: new Date(row.at).toISOString(), sha: row.sha, outcome: row.outcome, ...(row.branch !== undefined ? { branch: row.branch } : {}), ms: row.ms, attempts: row.attempts }) + "\n";
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
  try {
    fs.writeSync(fd, line);
  } finally {
    fs.closeSync(fd);
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// GitHubSync Step 3, PR4b-1: the link of a project to its repository, the token store, the one accept function and the status read. Nothing here pushes:
// the worker in createBridge uses them. What is here decides two things and keeps them apart:
//   - WHICH repository a project pushes to: `link.json` in the project's push folder. The first token the bridge accepts for a project pins it (by GitHub's
//     repository id, which a rename keeps); a later token for another repository is refused. It never holds a token.
//   - WHETHER the bridge may push right now: the token, in memory only (a Map), dropped 5 minutes before it expires. It is in no file, log, event, argv,
//     error text or HTTP answer.
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** A project's link: the repository it pushes to, and whether pushing there is stopped. */
export interface PushLink {
  /** GitHub's own id of the repository: what the link IS (a rename keeps it). */
  repoId: number;
  /** owner/name as GitHub last gave it; the push URL is built from this. */
  fullName: string;
  /** "broken": a push was refused in a way a retry cannot fix; nothing is pushed until a token for the same repository is accepted again. */
  state: "linked" | "broken";
  /** Only with "broken": the outcome class that stopped it. */
  reason?: PushCode | undefined;
  /** ms since 1970: when this state was written. */
  at: number;
}
export const PUSH_LINK_FILE = "link.json";
/** The link, when `j` is exactly one: every field of the right kind, no other field, and a `reason` only on a broken one. */
function pushLinkOf(j: unknown): PushLink | null {
  if (typeof j !== "object" || j === null || Array.isArray(j)) return null;
  const e = j as Record<string, unknown>;
  const keys = Object.keys(e).sort().join(",");
  if (keys !== "at,fullName,repoId,state" && keys !== "at,fullName,reason,repoId,state") return null;
  if (!Number.isSafeInteger(e.repoId) || (e.repoId as number) <= 0) return null;
  if (typeof e.fullName !== "string") return null;
  try {
    pushRemoteUrl(e.fullName);
  } catch {
    return null;
  }
  if (typeof e.at !== "number" || !Number.isSafeInteger(e.at) || e.at < 0) return null;
  if (e.state !== "linked" && e.state !== "broken") return null;
  if (e.reason !== undefined && (e.state !== "broken" || !PUSH_CODES.includes(e.reason as PushCode))) return null;
  return { repoId: e.repoId as number, fullName: e.fullName, state: e.state, ...(e.reason !== undefined ? { reason: e.reason as PushCode } : {}), at: e.at };
}
/**
 * Reads a project's link. No file: no link. A file that is not exactly what the bridge writes is treated like the queue's (readPushQueue): no link, and a `problem` to log
 * that never quotes the file. Never throws.
 *
 * @param {string} dir - The project's push folder (pushStateDir)
 * @returns {{ link: PushLink | null; problem?: string }} The link, or null with the reason a file was not believed
 */
export function readPushLink(dir: string): { link: PushLink | null; problem?: string } {
  const r = readPushFile(dir, PUSH_LINK_FILE, "push link");
  if ("absent" in r) return { link: null };
  if ("problem" in r) return { link: null, problem: r.problem };
  let j: unknown;
  try {
    j = JSON.parse(r.text);
  } catch {
    return { link: null, problem: "the push link file is not JSON" };
  }
  const link = pushLinkOf(j);
  return link ? { link } : { link: null, problem: "the push link file does not have the shape the bridge writes" };
}
/**
 * Writes a project's link, with the queue's own atomic writer (writePushFile). Throws for a link the bridge would not push to, and when the disk refuses.
 *
 * @param {string} dir - The project's push folder (pushStateDir)
 * @param {PushLink} link - The link to keep; any other field of the object is left out
 * @returns {PushLink} What was written
 */
export function writePushLink(dir: string, link: PushLink): PushLink {
  // Field by field, never a spread: a token (or anything else) a caller's object carries cannot reach the disk.
  const checked = pushLinkOf({ repoId: link.repoId, fullName: link.fullName, state: link.state, ...(link.reason !== undefined ? { reason: link.reason } : {}), at: Math.floor(link.at) });
  if (!checked) throw new Error("This is not a link the bridge can keep.");
  writePushFile(dir, PUSH_LINK_FILE, JSON.stringify({ repoId: checked.repoId, fullName: checked.fullName, state: checked.state, ...(checked.reason !== undefined ? { reason: checked.reason } : {}), at: checked.at }) + "\n");
  return checked;
}

/**
 * At bridge start: every project's push home (pushHomeDir) that holds anything is emptied, and what was in it is named in the log (names only, never content).
 * WHY at start and nowhere else: during a run a home that is not empty stops the push (pushOnce), so a file planted there is seen and said, not cleaned around.
 * A new start is the one moment nothing of the bridge is reading it. Never throws.
 *
 * @param {string} privateDir - The bridge's private git folder
 * @param {(line: string) => void} [log] - The bridge's log
 * @returns {number} How many home folders were emptied
 */
export function sweepPushHomes(privateDir: string, log?: (line: string) => void): number {
  let swept = 0;
  try {
    const root = path.join(privateDir, "push");
    const st = fs.lstatSync(root, { throwIfNoEntry: false });
    if (!st || !st.isDirectory()) return 0;
    for (const key of fs.readdirSync(root)) {
      // Only the folders pushStateDir names (32 hex); anything else in there is not the bridge's.
      if (!/^[0-9a-f]{32}$/.test(key)) continue;
      const home = path.join(root, key, "home");
      try {
        const hs = fs.lstatSync(home, { throwIfNoEntry: false });
        if (!hs) continue;
        const names = hs.isDirectory() ? fs.readdirSync(home) : ["(not a folder)"];
        if (names.length === 0) continue;
        log?.(`git push: the push home of ${key} held ${names.length} thing(s) and was emptied: ${names.slice(0, 10).map((n) => cleanForLog(n)).join(", ")}`);
        fs.rmSync(home, { recursive: true, force: true });
        fs.mkdirSync(home, { recursive: true, mode: 0o700 });
        swept++;
      } catch (e) {
        log?.(`git push: the push home of ${key} could not be emptied (${String((e as ErrLike)?.code ?? "error")})`);
      }
    }
  } catch {
    /* no push folder to look at */
  }
  return swept;
}

/** A `pushgit-<pid>-…` folder is swept at bridge start only when it is older than this (its mtime) AND its process is gone. */
export const PUSHGIT_SWEEP_AGE_MS = 60 * 60_000;
/**
 * At bridge start: removes the private git folders of pushes that a killed bridge left (`pushgit-<pid>-<12 hex>` in the bridge's private folder). A folder goes only when BOTH hold:
 * its pid is dead (process.kill(pid, 0) says ESRCH) and the folder is more than PUSHGIT_SWEEP_AGE_MS old. WHY both: a live pid may still be pushing from it (and pids are reused, so
 * a young folder of a dead pid may be a new process's), and a push that is hours old is not running. The folder holds a config, a HEAD and empty folders, never the token, but it names
 * the project's object folder, and nothing of it is needed once its push is over. Only a real folder with exactly that name is looked at; a link or a file is left. Never throws.
 *
 * @param {string} privateDir - The bridge's private git folder
 * @param {{ nowMs?: () => number; alive?: (pid: number) => boolean; log?: (line: string) => void }} [o] - TEST-ONLY clock and process check; the log
 * @returns {number} How many folders were removed
 */
export function sweepPushGitDirs(privateDir: string, o: { nowMs?: (() => number) | undefined; alive?: ((pid: number) => boolean) | undefined; log?: ((line: string) => void) | undefined } = {}): number {
  let removed = 0;
  let names: string[];
  try {
    names = fs.readdirSync(privateDir);
  } catch {
    return 0;
  }
  const nowMs = o.nowMs ?? Date.now;
  for (const n of names) {
    const m = /^pushgit-(\d+)-[0-9a-f]{12}$/.exec(n);
    if (!m) continue;
    const pid = Number(m[1]);
    if (!Number.isSafeInteger(pid) || pid <= 0) continue;
    const full = path.join(privateDir, n);
    // A folder this process is using (or could not remove and still guards) is never swept.
    if (liveTemps.has(full)) continue;
    try {
      const st = fs.lstatSync(full);
      if (!st.isDirectory()) continue;
      if (nowMs() - st.mtimeMs <= PUSHGIT_SWEEP_AGE_MS) continue;
      if ((o.alive ?? pidAlive)(pid)) continue;
      retryWhileBusy(() => fs.rmSync(full, { recursive: true, force: true }));
      removed++;
      o.log?.(`git push: removed ${n}, left by a bridge that is gone`);
    } catch (e) {
      o.log?.(`git push: could not remove ${n} (${String((e as ErrLike)?.code ?? "error")})`);
    }
  }
  return removed;
}

/** One whole push run (main and every sync branch it tries) gets this long (pushOnce's deadlineAt): well inside the 5 minutes a held token always has left. */
export const PUSH_RUN_MAX_MS = 240_000;
/** After a token request went out, no other goes out for this long (one request is outstanding). A token that comes later is still taken. */
export const PUSH_ASK_WAIT_MS = 30_000;
/** While a commit waits for a token and a turn stream is open, the request is sent again after this long. */
export const PUSH_ASK_AGAIN_MS = 300_000;

/** A token is dropped this long before it expires, and one with less life left than this is not taken: one git push (PUSH_TIMEOUT_MS, 2 minutes) that starts with a held token ends while GitHub still accepts it. */
export const PUSH_TOKEN_EARLY_MS = 5 * 60_000;
/** The longest life a token may claim: P.Sec.TokenLife 60 minutes, plus 10 for a clock that differs from the server's. */
export const PUSH_TOKEN_MAX_LIFE_MS = 70 * 60_000;
/** What the bridge holds of one project's token. Memory only. */
export interface HeldPushToken {
  token: string;
  /** ms since 1970, as the token reply said. */
  expiresAtMs: number;
  /** The repository the token is for (the worker checks it against the queue with repoGuard before each push). */
  repoId: number;
}
export interface PushTokenStore {
  /** Keeps the token of one project (the one it held before is forgotten). Nothing is kept when the token is already inside its last 5 minutes, or after close(). */
  put(project: string, t: HeldPushToken): void;
  /** The token, or null when there is none or its time is up. */
  get(project: string): HeldPushToken | null;
  /** True when get() would give a token. Never gives the token itself: the status read uses this. */
  held(project: string): boolean;
  /** Forgets one project's token. True when there was one. */
  drop(project: string): boolean;
  /** How many tokens are in memory right now, without checking their time (for tests: "gone from memory"). */
  size(): number;
  /** Forgets every token and clears every timer. */
  close(): void;
}
/**
 * The tokens the bridge holds, by project: a Map in memory and nothing else. Each token has one timer that deletes it 5 minutes before it expires.
 * WHY a timer AND a check on every read: the timer makes the token leave memory without anyone asking; the check covers a timer that fired late (a computer that slept
 * does not count that time for a timer, but the token's life went on).
 * The timers are unref'd (they never keep the bridge's process alive) and cleared by close().
 *
 * @param {{ now?: () => number }} [o] - The clock in ms (a test's)
 * @returns {PushTokenStore} The store
 */
export function createPushTokenStore(o: { now?: (() => number) | undefined } = {}): PushTokenStore {
  const now = o.now ?? Date.now;
  const byProject = new Map<string, { t: HeldPushToken; timer: NodeJS.Timeout }>();
  let closed = false;
  const drop = (project: string): boolean => {
    const e = byProject.get(project);
    if (!e) return false;
    clearTimeout(e.timer);
    return byProject.delete(project);
  };
  const get = (project: string): HeldPushToken | null => {
    const e = byProject.get(project);
    if (!e) return null;
    if (now() >= e.t.expiresAtMs - PUSH_TOKEN_EARLY_MS) {
      drop(project);
      return null;
    }
    return e.t;
  };
  return {
    put(project, t) {
      drop(project);
      const left = t.expiresAtMs - PUSH_TOKEN_EARLY_MS - now();
      if (closed || !(left > 0)) return;
      // `e` is compared so that a timer of an older token can never delete the one that took its place.
      const e = { t: { token: t.token, expiresAtMs: t.expiresAtMs, repoId: t.repoId }, timer: setTimeout(() => { if (byProject.get(project) === e) byProject.delete(project); }, left) };
      e.timer.unref();
      byProject.set(project, e);
    },
    get,
    held: (project) => get(project) !== null,
    drop,
    size: () => byProject.size,
    close() {
      closed = true;
      for (const project of [...byProject.keys()]) drop(project);
    },
  };
}

/** The body of `POST /v1/git/push/token` may be this long, in bytes; one byte more is answered 413 and the rest is not read. A token (2048 at most) and its few fields fit several times. */
export const PUSH_TOKEN_BODY_MAX = 4096;
/** A token as GitHub issues them is letters, digits, `_`; a JWT adds `.` and `-`. Nothing that could break out of a header line or of JSON. */
const PUSH_TOKEN_TEXT = /^[A-Za-z0-9_.\-]+$/;
/** `2026-12-06T12:00:00Z`, with or without parts of a second, with Z or an offset. Only this form: Date.parse alone also reads "December 6" and local times. */
const PUSH_ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
/** Why a token was not accepted. A closed list of words: an answer never repeats a value the request sent. */
export type PushTokenRefusal = "unsupported-type" | "too-large" | "not-json" | "bad-shape" | "bad-project" | "bad-token" | "bad-expires-at" | "bad-repo-id" | "bad-repo-name" | "unknown-project" | "expired" | "too-long" | "repo-changed" | "not-saved" | "relay-not-allowed";
export interface PushTokenBody {
  project: string;
  token: string;
  expiresAtMs: number;
  repo: { id: number; fullName: string };
}
/**
 * Reads the page's `git_push_token` message: exactly `{ project, token, expiresAt, repo: { id, fullName } }`, each field of its kind, and no other key at either level.
 * Checks the SHAPE only: whether the project exists, the token's time and the repository are judged by acceptPushToken.
 *
 * @param {unknown} j - The parsed JSON body
 * @returns {{ ok: true; body: PushTokenBody } | { ok: false; error: PushTokenRefusal }} The checked message, or which part was wrong
 */
export function pushTokenBodyOf(j: unknown): { ok: true; body: PushTokenBody } | { ok: false; error: PushTokenRefusal } {
  const bad = (error: PushTokenRefusal) => ({ ok: false as const, error });
  const plain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!plain(j) || Object.keys(j).sort().join(",") !== "expiresAt,project,repo,token") return bad("bad-shape");
  if (!plain(j.repo) || Object.keys(j.repo).sort().join(",") !== "fullName,id") return bad("bad-shape");
  // The same limits as a project name anywhere in the bridge are applied by the resolver; here only: it is a name, not a list or a number.
  if (typeof j.project !== "string" || j.project === "" || j.project.length > 255) return bad("bad-project");
  if (typeof j.token !== "string" || j.token.length < 20 || j.token.length > 2048 || !PUSH_TOKEN_TEXT.test(j.token)) return bad("bad-token");
  if (typeof j.expiresAt !== "string" || j.expiresAt.length > 40 || !PUSH_ISO_TIME.test(j.expiresAt)) return bad("bad-expires-at");
  const expiresAtMs = Date.parse(j.expiresAt);
  if (!Number.isSafeInteger(expiresAtMs)) return bad("bad-expires-at");
  const id = j.repo.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) return bad("bad-repo-id");
  const fullName = j.repo.fullName;
  if (typeof fullName !== "string") return bad("bad-repo-name");
  try {
    // The one rule for a name the bridge pushes to (owner/name, GitHub's lengths, no `.`, `..` or `.git` ending): a name it could never push is not accepted as a link.
    pushRemoteUrl(fullName);
  } catch {
    return bad("bad-repo-name");
  }
  return { ok: true, body: { project: j.project, token: j.token, expiresAtMs, repo: { id, fullName } } };
}

/** What acceptPushToken answers: the HTTP status, and for a refusal its word. `change` says what an accepted token did to the link (the worker queues the saved head after "created" and "relinked"). */
export type PushTokenAnswer = { status: 204; change: "created" | "same" | "renamed" | "relinked" } | { status: 400 | 403 | 404 | 409 | 422 | 500; error: PushTokenRefusal };
export interface AcceptPushTokenDeps {
  /** The project's push folder (pushStateDir), from the turn's own project resolver; null for a project the bridge does not know. The body never names a path. */
  dirOf: (project: string) => string | null;
  tokens: PushTokenStore;
  now: () => number;
  log?: ((line: string) => void) | undefined;
}
/**
 * THE one way a token gets into the bridge. In this order: the shape of the message, the project (known to the bridge), the token's time (more than 5 minutes left, at most 70),
 * the repository (repoGuard against the link), and only then the link file and the store.
 *   - no link yet: the link is written as linked. The first token pins the repository.
 *   - the link's repository (same id): accepted; a new name is written down (a rename keeps the id); a broken link is linked again.
 *   - another repository: refused as `repo-changed`. The link and a token already held stay as they are.
 * Never throws, and nothing it returns or logs holds the token or any other value of the message.
 *
 * @param {unknown} j - The parsed JSON body of the request
 * @param {AcceptPushTokenDeps} d - The project resolver, the token store, the clock and the log
 * @returns {PushTokenAnswer} 204 with what happened to the link, or the status and the word of the refusal
 */
export function acceptPushToken(j: unknown, d: AcceptPushTokenDeps): PushTokenAnswer {
  // --- Shape ---
  const m = pushTokenBodyOf(j);
  if (!m.ok) return { status: 400, error: m.error };
  const b = m.body;
  // --- Project known ---
  const dir = d.dirOf(b.project);
  if (dir === null) return { status: 404, error: "unknown-project" };
  // --- Expiry window ---
  const t = d.now();
  if (b.expiresAtMs <= t + PUSH_TOKEN_EARLY_MS) return { status: 422, error: "expired" };
  if (b.expiresAtMs > t + PUSH_TOKEN_MAX_LIFE_MS) return { status: 422, error: "too-long" };
  // --- Repository: the link's, or the first ---
  const read = readPushLink(dir);
  // A link file the bridge did not write is not believed (as with the queue): it is said in the log and this token pins the repository anew.
  if (read.problem) d.log?.(`git push link: ${read.problem}; it is not used`);
  const link = read.link;
  // repoGuard is the only compare of two repositories in the bridge (the worker uses the same one before each push).
  if (link && !repoGuard({ repoId: link.repoId }, { id: b.repo.id }).ok) return { status: 409, error: "repo-changed" };
  const change = !link ? "created" : link.state !== "linked" ? "relinked" : link.fullName !== b.repo.fullName ? "renamed" : "same";
  // --- Store: the link first, so a token is never held for a link that is not on disk ---
  if (change !== "same") {
    try {
      writePushLink(dir, { repoId: b.repo.id, fullName: b.repo.fullName, state: "linked", at: t });
    } catch (e) {
      d.log?.(`git push link: could not be written (${String((e as ErrLike)?.code ?? "error")})`);
      return { status: 500, error: "not-saved" };
    }
  }
  d.tokens.put(dir, { token: b.token, expiresAtMs: b.expiresAtMs, repoId: b.repo.id });
  return { status: 204, change };
}

/**
 * The states a project's push can be in. The first that fits, in this order (pushStatusOf):
 *   no-link   no link.
 *   stopped   the link is marked broken, the link file is not believed, or the push cannot run (PushStatus.reason says which). The queue is kept; nothing retries.
 *   pushing   a push is running now.
 *   failed    a commit waits and its push ended in a failure that is not tried again and does not stop the link (pushFailedOf; PushStatus.reason is the class). A newer commit is tried.
 *   retrying  a commit waits and its last try failed (or was cut short by the bridge ending).
 *   queued    a commit waits and has not been tried (this includes waiting for a token).
 *   pushed    nothing waits and the last push went through.
 *   idle      linked, nothing waits, nothing was pushed yet.
 */
export type PushState = "no-link" | "idle" | "queued" | "pushing" | "pushed" | "retrying" | "failed" | "stopped";
/** Why a push is stopped without the link being marked broken: the link file is not one the bridge wrote, or the push child's home folder holds something. */
export type PushStop = "link-not-believed" | "push-home-not-empty";
/** The answer of `GET /v1/git/push/status`. By its shape there is no token and no expiry time in it. */
export interface PushStatus {
  project: string;
  state: PushState;
  link: null | { repoId: number; fullName: string };
  tokenHeld: boolean;
  /** A commit waits, the link is good, and the bridge holds no token: the page is to send one. */
  needsToken: boolean;
  /** The last commit the bridge's own save wrote for this project (40 hex), or null. */
  head: string | null;
  /** Only with state "stopped" or "failed": why (the outcome class that broke the link, or a PushStop word, or the raw class of a failure). */
  reason: PushCode | PushStop | null;
  /** The last push that went through, from the push log. */
  pushed: null | { sha: string; ref: string; at: string; fallback: boolean };
  /** The commit and the branch of that push (the same as `pushed.sha` and `pushed.ref`). A page may say "on GitHub" only when `head` is not null and equals `pushedHead`. */
  pushedHead: string | null;
  pushedRef: string | null;
  /** Counts this project's push events since the bridge started; an event carries the same number, so a page can tell which of two it read is the newer. */
  seq: number;
  /** The last try of the waiting commit that failed, from the queue (and the log, for its time). */
  error: null | { reason: PushCode; at: string | null; attempts: number; nextAttemptAt: string };
}
/** One project as the push sees it: its name and folder (the resolver's), its .git path and its push folder (pushStateDir). */
export interface PushProject {
  name: string;
  path: string;
  dir: string;
  gitDir: string;
}
/** The last moment a JS Date can name. A queue entry may hold any whole number; past this one toISOString throws. */
const PUSH_LAST_DATE_MS = 8.64e15;
/** How much of the end of the push log the status read looks at: hundreds of rows, read in one go. */
const PUSH_LOG_TAIL_BYTES = 64 * 1024;
/**
 * The newest rows of the push log (push-log.jsonl): the last push that went through, and when the last try of `sha` failed. Reads the end of the file only.
 * A line that is not exactly a row appendPushLog writes is passed over; a log that is a link or not a plain file is not read. Never throws.
 */
function lastPushLogRows(dir: string, sha: string | null): { pushed: { sha: string; branch: string; at: string } | null; failedAt: string | null } {
  const out: { pushed: { sha: string; branch: string; at: string } | null; failedAt: string | null } = { pushed: null, failedAt: null };
  let fd: number | undefined;
  try {
    const file = path.join(dir, PUSH_LOG_FILE);
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!st || !st.isFile()) return out;
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0) | (fs.constants.O_NOFOLLOW ?? 0));
    const size = fs.fstatSync(fd).size;
    const from = Math.max(0, size - PUSH_LOG_TAIL_BYTES);
    const buf = Buffer.alloc(size - from);
    const n = fs.readSync(fd, buf, 0, buf.length, from);
    const lines = buf.subarray(0, n).toString("utf8").split("\n");
    // The read began in the middle of the file: its first piece is the end of a row, not a row.
    if (from > 0) lines.shift();
    for (let i = lines.length - 1; i >= 0 && !(out.pushed && (sha === null || out.failedAt)); i--) {
      let r: Record<string, unknown>;
      try {
        r = JSON.parse(lines[i]!) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (typeof r !== "object" || r === null || typeof r.sha !== "string" || !PUSH_SHA.test(r.sha) || typeof r.at !== "string" || !PUSH_ISO_TIME.test(r.at)) continue;
      if (r.outcome === "pushed") {
        if (!out.pushed && typeof r.branch === "string" && PUSH_BRANCH.test(r.branch)) out.pushed = { sha: r.sha, branch: r.branch, at: r.at };
      } else if (!out.failedAt && sha !== null && r.sha === sha && PUSH_CODES.includes(r.outcome as PushCode)) out.failedAt = r.at;
    }
  } catch {
    /* a log that cannot be read says nothing; the status goes on without it */
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  return out;
}
/**
 * What `GET /v1/git/push/status` answers for one project, read from the files the push keeps (the link, the queue, the log) and from what the caller knows (is a token held, the saved head).
 * It starts nothing and changes nothing. The token store is asked only "held or not"; this function never sees a token.
 *
 * The queue and "is a push running" are the truth of the state; the log gives only the detail of the last good push and the time of the last failed try.
 * So a commit that waits is never called "pushed", whatever the log says.
 *
 * @param {{ project: string; dir: string; tokenHeld: boolean; head: string | null; pushing?: boolean; stop?: PushStop | null; seq?: number }} o - The project's name (the resolver's, not the request's), its push folder, and what the caller knows: is a token held, the saved head, is a push running, is the push stopped in memory, the event count
 * @returns {PushStatus} The status
 */
export function pushStatusOf(o: { project: string; dir: string; tokenHeld: boolean; head: string | null; pushing?: boolean | undefined; stop?: PushStop | null | undefined; seq?: number | undefined }): PushStatus {
  const read = readPushLink(o.dir);
  const link = read.link;
  const entry = readPushQueue(o.dir).entry;
  const log = lastPushLogRows(o.dir, entry && entry.lastCode !== null ? entry.sha : null);
  // A link file something else wrote: there is a file, and it is not believed. Nothing is pushed and no token is asked for until the person links again.
  const notBelieved = !link && read.problem !== undefined;
  const reason: PushCode | PushStop | null = notBelieved ? "link-not-believed" : !link ? null : link.state === "broken" ? link.reason ?? "unknown" : o.stop ?? null;
  // --- The first state that fits, in the order of PushState ---
  const failed = Boolean(link) && reason === null && !o.pushing && pushFailedOf(entry);
  const state: PushState = !link && !notBelieved ? "no-link" : reason !== null ? "stopped" : o.pushing ? "pushing" : failed ? "failed" : entry ? (entry.attempts > 0 ? "retrying" : "queued") : log.pushed ? "pushed" : "idle";
  return {
    project: o.project,
    state,
    link: link ? { repoId: link.repoId, fullName: link.fullName } : null,
    tokenHeld: o.tokenHeld,
    needsToken: Boolean(link && reason === null && entry && !o.tokenHeld && !failed),
    head: o.head !== null && PUSH_SHA.test(o.head) ? o.head : null,
    reason: failed ? entry!.lastCode : reason,
    pushed: log.pushed ? { sha: log.pushed.sha, ref: `refs/heads/${log.pushed.branch}`, at: log.pushed.at, fallback: log.pushed.branch !== "main" } : null,
    pushedHead: log.pushed ? log.pushed.sha : null,
    pushedRef: log.pushed ? `refs/heads/${log.pushed.branch}` : null,
    seq: o.seq ?? 0,
    error: entry && entry.lastCode !== null ? { reason: entry.lastCode, at: log.failedAt, attempts: entry.attempts, nextAttemptAt: new Date(Math.min(entry.nextAttemptAt, PUSH_LAST_DATE_MS)).toISOString() } : null,
  };
}

/** The per-folder switch, kept in the bridge's state folder (never in a code folder): the real paths whose save is off. */
function readGitSyncOff(file: string | null): Set<string> {
  if (!file) return new Set();
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8")) as { off?: unknown };
    return new Set(Array.isArray(j.off) ? j.off.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

const MAX_BODY = 2 * 1024 * 1024;
/** 0.8.3: a body over its route's limit is read to the end and thrown away (so the 413 can be read); past this many times the limit the connection is cut. */
const MAX_BODY_DRAIN_FACTOR = 4;
const TOO_LARGE_PREFIX = "The request is larger than ";
/** The 413 text; N is the route's limit in MB. */
const tooLargeText = (limit: number) => `${TOO_LARGE_PREFIX}${Math.round(limit / (1024 * 1024))} MB.`;
/** `/v1/turn` only: room for up to 4 pictures (10 MiB decoded is about 13.4 MiB of base64) plus the text. */
const MAX_TURN_BODY = 16 * 1024 * 1024;

// Pictures in a turn. KEEP IN STEP with IMAGE_RULES in units/claude-code-client/src/client.ts (the client checks the same rules first).
export const IMAGE_MAX_COUNT = 4;
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_MAX_TOTAL_BYTES = 10 * 1024 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
const IMAGE_DEFAULT_PROMPT = "Please look at the attached picture.";
const BASE64_STRICT = /^[A-Za-z0-9+/]*={0,2}$/; // flat (a grouped repeat overflows the regex stack on megabytes); the length is checked to be a multiple of 4 too
export interface TurnImage { mediaType: string; data: string }

function imageMagicOk(type: string, b: Buffer): boolean {
  const at = (off: number, bytes: number[]) => b.length >= off + bytes.length && bytes.every((v, i) => b[off + i] === v);
  if (type === "image/png") return at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (type === "image/jpeg") return at(0, [0xff, 0xd8, 0xff]);
  if (type === "image/gif") return at(0, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || at(0, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  if (type === "image/webp") return at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50]);
  return false;
}

/** Checks the pictures of a turn before anything starts. Returns the pictures, or a plain sentence saying what is wrong. */
export function validateTurnImages(raw: unknown): { images: TurnImage[] } | { error: string } {
  if (raw === undefined) return { images: [] };
  if (!Array.isArray(raw)) return { error: "images must be a list of pictures." };
  if (raw.length > IMAGE_MAX_COUNT) return { error: `A turn can carry at most ${IMAGE_MAX_COUNT} pictures.` };
  const out: TurnImage[] = [];
  let total = 0;
  for (let i = 0; i < raw.length; i++) {
    const n = i + 1;
    const it = raw[i] as { mediaType?: unknown; data?: unknown } | null;
    if (!it || typeof it !== "object" || typeof it.mediaType !== "string" || typeof it.data !== "string") return { error: `Picture ${n} must have a mediaType and base64 data.` };
    if (!(IMAGE_TYPES as readonly string[]).includes(it.mediaType)) return { error: `Picture ${n} is not a PNG, JPEG, GIF or WebP picture.` };
    if (it.data.length === 0 || it.data.length % 4 !== 0 || !BASE64_STRICT.test(it.data)) return { error: `Picture ${n} is not valid base64 data.` };
    const bytes = Buffer.from(it.data, "base64");
    if (bytes.length === 0) return { error: `Picture ${n} is empty.` };
    if (!imageMagicOk(it.mediaType, bytes)) return { error: `Picture ${n} does not look like the ${it.mediaType} picture it says it is.` };
    if (bytes.length > IMAGE_MAX_BYTES) return { error: `Picture ${n} is larger than ${IMAGE_MAX_BYTES / 1048576} MiB.` };
    total += bytes.length;
    if (total > IMAGE_MAX_TOTAL_BYTES) return { error: `The pictures together are larger than ${IMAGE_MAX_TOTAL_BYTES / 1048576} MiB.` };
    out.push({ mediaType: it.mediaType, data: it.data });
  }
  return { images: out };
}

/** The one stdin line for a turn with pictures: the pictures first, then the text. */
function imageStdin(images: TurnImage[], prompt: string): string {
  const content: unknown[] = images.map((im) => ({ type: "image", source: { type: "base64", media_type: im.mediaType, data: im.data } }));
  content.push({ type: "text", text: prompt.trim() ? prompt : IMAGE_DEFAULT_PROMPT });
  return JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n";
}
/** One event of a live turn: its number, its event name, the frame as written on the wire and its size. */
interface LogEvent { seq: number; event: string; frame: string; bytes: number; keep: boolean }
/** Bounds of one live turn's event log (A5): the last `maxEvents` events and `maxBytes` bytes, `message` and `bg_died` kept longest. */
export const TURN_LOG_MAX_EVENTS = 5000;
export const TURN_LOG_MAX_BYTES = 16 * 1024 * 1024;
/** A finished turn's log is kept until read, or this long; at most TURN_LOGS_KEPT finished logs are kept (oldest finished first). */
export const TURN_LOG_KEEP_MS = 24 * 60 * 60 * 1000;
export const TURN_LOGS_KEPT = 20;
/** Events that are never evicted before the page has read them: the replies and the report of a dead agent. */
const LOG_KEEP_EVENTS = new Set(["message", "bg_died"]);

/**
 * The numbered event log of one live code turn: what lets a page that closed, slept or lost its network come back (GET /v1/turns/:id/events?after=<seq>)
 * and get every missed event exactly once.
 * Spec: Background job runtime — V3 Message.ExactlyOnce (messages lost or doubled per 100 re-attaches; Goal 0, Tolerable 0.5).
 *
 * Why it is shaped like this:
 *  - Every frame carries `seq` as its SSE `id`, counted from 1 for the turn: a page that has seq N asks `after=N` and gets N+1 on.
 *  - Bounded (A5): over the bound the oldest events that are NOT a message / bg_died go first; a message or bg_died is kept until the page has read it
 *    (`ack`: a GET with after >= its seq proves the page has it). Only when those alone pass the bound do the oldest of them go.
 *  - A page that asks `after=n` below what was evicted is told by one synthetic `gap {dropped}` frame, which carries no seq (a seq on it could be
 *    higher than the frames after it, and the page would drop them as old).
 */
export class TurnLog {
  private events: LogEvent[] = [];
  private evicted: number[] = [];
  private bytes = 0;
  private next = 1;
  private acked = 0;
  constructor(private readonly maxEvents = TURN_LOG_MAX_EVENTS, private readonly maxBytes = TURN_LOG_MAX_BYTES) {}
  /** The seq of the newest event (0 when there is none). */
  get last(): number { return this.next - 1; }
  /**
   * Numbers one event and keeps it.
   * @param event The event name.
   * @param data The event's data (any JSON value).
   * @returns The kept event (its `frame` is what goes on the wire).
   */
  append(event: string, data: unknown): LogEvent {
    const seq = this.next++;
    // The seq is the frame's SSE `id`, not a field of the data: the data of every event stays exactly what it was, for the clients and tests that read it.
    const frame = `id: ${seq}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    const e: LogEvent = { seq, event, frame, bytes: Buffer.byteLength(frame), keep: LOG_KEEP_EVENTS.has(event) };
    this.events.push(e);
    this.bytes += e.bytes;
    this.trim();
    return e;
  }
  private trim() {
    while (this.events.length > 1 && (this.events.length > this.maxEvents || this.bytes > this.maxBytes)) {
      // The oldest event that is not an unread message / bg_died; if there is none, the oldest of all.
      let i = this.events.findIndex((e) => !e.keep || e.seq <= this.acked);
      if (i < 0) i = 0;
      const [gone] = this.events.splice(i, 1);
      this.bytes -= gone!.bytes;
      this.evicted.push(gone!.seq);
    }
  }
  /** Says the page has every event up to `seq` (a GET with `after=seq`): a message at or below it may now be evicted like any other. */
  ack(seq: number) { if (seq > this.acked) this.acked = seq; }
  /** True when an event of this name is in the log (an evicted one is not searched). */
  has(event: string): boolean { return this.events.some((e) => e.event === event); }
  /** True when the page has the newest event, i.e. nothing is left to read. */
  get read(): boolean { return this.acked >= this.last; }
  /**
   * The frames a page that has `after` still needs, oldest first: a `gap` notice first when events after it were evicted.
   * @param after The last seq the page has (0 for none).
   * @returns The frames, ready to write.
   */
  since(after: number): string[] {
    const frames: string[] = [];
    const dropped = this.evicted.reduce((n, s) => (s > after ? n + 1 : n), 0);
    if (dropped > 0) frames.push(`event: gap\ndata: ${JSON.stringify({ dropped })}\n\n`);
    for (const e of this.events) if (e.seq > after) frames.push(e.frame);
    return frames;
  }
}
/** One message of the person as the one stdin line of a live turn (`--input-format stream-json`): the shape the CLI took in the S1 spike (2026-12-01, CLI 2.1.333). */
function userLine(text: string): string {
  return JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] } }) + "\n";
}
/** How long the bridge waits after the CLI's last line before it closes the CLI's stdin when it is idle. */
export const LIVE_CLOSE_GRACE_MS = 3000;
/** A message the CLI has shown no init for in this long no longer holds stdin open. */
export const LIVE_INPUT_STALE_MS = 30_000;
/** A CLI turn that has written nothing for this long, with no background task, is not waited for any more before stdin is closed. */
const LIVE_AWAIT_MAX_MS = 30 * 60_000;
/** The page needs the background status changed by progress at most once in this long. */
const LIVE_PROGRESS_EVERY_MS = 5000;
/** A report of a dead background agent waits this long for the CLI's own explanation on its other pipe. */
const LIVE_DIED_SETTLE_MS = 150;
// Matches the longest hand-off the connector allows (HOP_MAX_MS_BY_ROLE in gilb-connector).
const TOOL_WAIT_MS = 30 * 60 * 1000;
/**
 * How long a page that has no stream open may stay away before the calls it claimed are failed. WHY: a reload leaves the platform call it was running
 * without anyone to answer it, and the CLI would wait for TOOL_WAIT_MS (30 min). A drop shorter than this (the same pageId back) loses nothing.
 */
export const PAGE_GRACE_MS = 60_000;
/** The most a `toolContext` may weigh as JSON (bytes of text); more is a 400. */
const TOOL_CONTEXT_MAX = 64 * 1024;
/** The most the texts of a job are kept at (UTF-16 units): the platform reads at most MAX_USER_TEXT of them, so an older text can never be needed. */
const TEXTS_KEEP = 24_000;
/**
 * What the CLI is told when the page that claimed its call has gone and not come back. 0.8.4: the first sentence says which call and when (see pageGoneText); its first words
 * and the last two sentences are word for word these, because callers may match them. The constant stays the plain form (no call named).
 */
const PAGE_GONE_HEAD = "The page that ran this call is gone";
const PAGE_GONE_TAIL = "The call may or may not have run. Check the result on the platform before you repeat it.";
export const PAGE_GONE_SENTENCE = `${PAGE_GONE_HEAD}. ${PAGE_GONE_TAIL}`;
/** Seconds for a sentence: whole when whole, else one decimal (a test grace is under a second). */
const secText = (ms: number) => { const s = Math.max(0, ms) / 1000; return Number.isInteger(s) ? String(s) : s.toFixed(1); };
export function pageGoneText(name: string, id: string, claimedMs: number, closedMs: number, graceMs: number): string {
  return `${PAGE_GONE_HEAD} (call ${cleanForLog(name)} ${id.slice(0, 8)}, claimed ${secText(claimedMs)} s before; the page's last stream closed ${secText(closedMs)} s before, and it did not come back within ${secText(graceMs)} s). ${PAGE_GONE_TAIL}`;
}
/**
 * How many top-level turns run at once on this bridge. WHY 12: one bridge serves every browser on the Mac (Kai, 2026-12-05: four projects across three
 * browsers, each with a main turn, sometimes a coder turn, and a long test turn). A turn beyond it WAITS (see the turn queue); it is not refused.
 */
export const MAX_TURNS_AT_ONCE = 12;
/** How many turns may wait for a place at once; one more is refused with the old 429 TooManyTurns. */
export const MAX_QUEUED_TURNS = 24;
/** How many nested hand-offs one turn may have running at once. */
export const MAX_HANDOFFS_AT_ONCE = 4;
/** `parentCallId` on a nested turn: the bridge's own id for the relayed call that asked. */
const PARENT_CALL_ID = /^[0-9a-f]{16}$/;
/** A page's own reference for a turn it is about to start (POST /v1/turn `clientRef`). */
const CLIENT_REF = /^[A-Za-z0-9_-]{16,64}$/;
/** A page object's own random id (POST /v1/turn `pageId`, GET events `page=`, POST /v1/tool-claim): the same spelling as a clientRef. */
const PAGE_ID = CLIENT_REF;
/** The platform's TURN_ID_PATTERN (GilbPlatform src/ai/claude-code-turns.ts): what a turnId may look like. */
const PLATFORM_TURN_ID = /^[A-Za-z0-9_-]{8,64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/**
 * Checks the `toolContext` a page posts with a live turn: exactly the keys principal, fields and userText, the fields turnId (required), contentVaultIds, agent and
 * agentEntry, and at most TOOL_CONTEXT_MAX bytes as JSON. Nothing else is kept, so nothing a page adds can ride along.
 * @returns The context, or the sentence for the 400.
 */
function checkToolContext(v: unknown): ToolContext | string {
  const bad = "toolContext is not valid.";
  if (!isObj(v)) return bad;
  if (JSON.stringify(v).length > TOOL_CONTEXT_MAX) return "toolContext is too big.";
  if (Object.keys(v).some((k) => k !== "principal" && k !== "fields" && k !== "userText")) return bad;
  const { principal, fields, userText } = v;
  if (typeof principal !== "string" || principal === "" || typeof userText !== "string" || !isObj(fields)) return bad;
  if (Object.keys(fields).some((k) => k !== "turnId" && k !== "contentVaultIds" && k !== "agent" && k !== "agentEntry")) return bad;
  if (typeof fields.turnId !== "string" || fields.turnId === "") return bad;
  if (fields.contentVaultIds !== undefined && !(Array.isArray(fields.contentVaultIds) && fields.contentVaultIds.every((x) => typeof x === "string"))) return bad;
  if (fields.agent !== undefined && typeof fields.agent !== "string") return bad;
  if (fields.agentEntry !== undefined && typeof fields.agentEntry !== "string") return bad;
  return {
    principal,
    userText,
    fields: {
      turnId: fields.turnId,
      ...(fields.contentVaultIds !== undefined ? { contentVaultIds: [...fields.contentVaultIds as string[]] } : {}),
      ...(fields.agent !== undefined ? { agent: fields.agent as string } : {}),
      ...(fields.agentEntry !== undefined ? { agentEntry: fields.agentEntry as string } : {}),
    },
  };
}
/** The first `max` UTF-16 units of `t`, never ending on a lone high surrogate. */
function cutUnits(t: string, max: number): string {
  if (t.length <= max) return t;
  const last = t.charCodeAt(max - 1);
  return t.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}
/** How long a Stop for a clientRef is remembered (ms), and how many per pairing. */
const CANCELLED_REF_MS = 60_000;
const CANCELLED_REF_MAX = 100;
// A person turn and every hand-off it opens (a nested `claude -p`) draw on ONE budget of tool calls, as /base/ai/chat's
// turn and its hops draw on one round ceiling (the server's Claude Code route allows the same 600 and refuses past it).
export const TURN_MAX_TOOL_CALLS = 600;
// A hand-off may run this long before the bridge stops it (its parent turn gets an error for that tool call).
export const HOP_MAX_MS = 30 * 60 * 1000;
// How long the Claude CLI is told to wait for one tool call (MCP_TOOL_TIMEOUT): the longest hand-off plus a minute.
/** A pending tool call tells the CLI "still working" this often (MCP notifications/progress), so its idle cut never fires. */
export const PROGRESS_EVERY_MS = 15 * 1000;
export const MCP_TOOL_TIMEOUT_MS = HOP_MAX_MS + 60 * 1000;
// The tools whose call is a hand-off: the page runs a nested turn for each.
// How many cancelled call ids a turn remembers.
const MAX_CANCELLED_KEPT = 256;
const HAND_OFF_TOOLS = new Set(["run_named_role", "ask_agent_concept", RESEARCH_TOOL_NAME]);
// The research web turn (Agents.Internet B2): the connector's hand-off limit for a role that is not on its long list (HOP_MAX_MS_DEFAULT there).
export const WEB_MAX_MS = 15 * 60 * 1000;
/**
 * The time-limit paragraph the bridge appends to a research web turn's prompt (the connector's hopWebTimeLimitParagraph, without its "Hand-off clock" sentence: the bridge
 * writes no such line into tool answers). The web run has no vault and no standard's steps, so it saves its findings and stops.
 */
export function webTimeLimitParagraph(maxMs: number): string {
  const minutes = Math.max(1, Math.round(maxMs / 60000));
  return `\n\nTime limit. You have up to ${minutes} minutes. If you cannot finish in time, save the findings you have with save_findings and stop.`;
}
/** Claude Code's names for the three tools a web turn may have: its own WebSearch and the two the bridge serves on the turn's MCP server `gilb`. */
const WEB_RUN_TOOLS: ReadonlySet<string> = new Set(["WebSearch", "mcp__gilb__open_page", "mcp__gilb__save_findings"]);
const WEB_STOP_ERROR = "The web search could not start safely, so it was stopped.";
const WEB_ADDRESSES_MAX = 500;
const RESEARCH_NOT_AVAILABLE = "Research is not available in this chat.";
const RESEARCH_DECLINED = "The person did not allow this search.";
const RESEARCH_GONE = "The call that asked for this hand-off is no longer waiting.";
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/**
 * The connector's webStartIsExact (units/gilb-connector, 04d6a6ac) with the server named gilb: the start message lists exactly the three tools (none more, none fewer, none twice)
 * and exactly one MCP server, named gilb (the connector checks the name only, not the status). A start message that cannot be read is not the exact one.
 */
export function webInitOk(ev: { tools?: unknown; mcp_servers?: unknown }): boolean {
  try {
    const tools = ev.tools;
    if (!Array.isArray(tools) || tools.length !== WEB_RUN_TOOLS.size) return false;
    if (!tools.every((n) => typeof n === "string" && WEB_RUN_TOOLS.has(n)) || new Set(tools).size !== tools.length) return false;
    const servers = ev.mcp_servers;
    return Array.isArray(servers) && servers.length === 1 && isRec(servers[0]) && servers[0].name === "gilb";
  } catch {
    return false;
  }
}
// A pairing lives 30 days after it was last used (sliding) and at most this many are kept.
export const PAIRING_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_PAIRINGS = 20;
const PERSIST_EVERY_MS = 60 * 1000; // "last used" is written to disk at most this often

/** A copy of the environment without any spelling of `name` (an environment variable name is case-insensitive on Windows, and npm reads either case). */
function envWithout(e: NodeJS.ProcessEnv, name: string): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const k of Object.keys(e)) if (k.toLowerCase() !== name.toLowerCase()) out[k] = e[k];
  return out;
}

/** Is `cmd` a program on PATH? */
function onPath(cmd: string): boolean {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  return dirs.some((d) => {
    try {
      fs.accessSync(path.join(d, cmd), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * The command that shows `abs` in the system's file manager (pure; tests inspect it). The path is one argv element, never a shell string.
 * macOS: `open -R` REVEALS the folder in its parent in Finder. Plain `open <dir>` and `open -a Finder <dir>` both LAUNCH a bundle folder
 * (x.app, .bundle, .prefPane, .workflow, .pkg, or any folder with the bundle bit) instead of showing it, checked on macOS; `-R` never runs anything.
 */
export function openFolderCommand(platform: string, abs: string): { file: string; args: string[] } {
  if (platform === "darwin") return { file: "open", args: ["-R", abs] };
  if (platform === "win32") return { file: "explorer.exe", args: [abs] };
  return { file: "xdg-open", args: [abs] };
}
/** Opens `abs` in the system's file manager. explorer.exe exits 1 even when it worked, so only a failure to start counts. */
/**
 * The structural guarantee that no test ever opens a real window or a real file manager: the three leaves that start a GUI program call this first.
 * Under a test runner (VITEST, or NODE_ENV=test) it throws. A person running the bridge never sets either, so it never refuses there.
 */
export function guiAllowed(what: string): void {
  if (process.env.VITEST || process.env.NODE_ENV === "test") throw new Error(`GUI refused under test: ${what}`);
}
function systemOpenFolder(platform: string, abs: string): Promise<void> {
  guiAllowed("open folder");
  const { file, args } = openFolderCommand(platform, abs);
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 10_000, windowsHide: false }, (err) => {
      const e = err as (ExecFileException & { killed?: boolean }) | null;
      if (!e) return resolve();
      if (platform === "win32" && typeof e.code === "number" && !e.killed) return resolve();
      reject(e);
    });
  });
}

const WINDOWS_FOLDER_SCRIPT = `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '${FOLDER_PROMPT}'; $d.ShowNewFolderButton = $true; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }`;

/** The command of the system's own folder dialog: an absolute program and a constant text. Null: no dialog can be shown (no zenity). */
export function folderDialogCommand(platform: string, env: NodeJS.ProcessEnv, zenity: string | null = null): { file: string; args: string[] } | null {
  if (platform === "darwin") return { file: "/usr/bin/osascript", args: ["-e", `POSIX path of (choose folder with prompt "${FOLDER_PROMPT}" default location (path to home folder))`] };
  if (platform === "win32") return { file: windowsPowerShell(env), args: ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_FOLDER_SCRIPT] };
  return zenity ? { file: zenity, args: ["--file-selection", "--directory", `--title=${FOLDER_PROMPT}`] } : null;
}

/** The system's own folder dialog, on this computer. The commands and their text are constants: no page text goes into them. Resolves the path, or null for cancel. */
function systemFolderDialog(platform: string, env: NodeJS.ProcessEnv, zenity: string | null = null): Promise<string | null> {
  try { guiAllowed("folder dialog"); } catch (e) { return Promise.reject(e); }
  const cmd = folderDialogCommand(platform, env, zenity);
  if (!cmd) return Promise.reject(new Error("no zenity in /usr/bin or /bin"));
  const { file, args } = cmd;
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: DIALOG_MAX_MS, windowsHide: false, env: dialogEnv(platform, env) }, (err, stdout, stderr) => {
      const out = String(stdout ?? "").replace(/[\r\n]+$/, "");
      if (!err) return resolve(out === "" ? null : out.replace(/(.)[\\/]+$/, "$1"));
      const e = err as ErrLike & { killed?: boolean; code?: number | string };
      // Cancel: osascript exits 1 with "User canceled (-128)"; zenity exits 1; the Windows script prints nothing. A dialog left open for the whole wait is a cancel too.
      if (e.killed || /-128|cancel/i.test(String(stderr ?? "")) || Number(e.code) === 1) return resolve(null);
      reject(new Error(String(stderr ?? "").trim().split("\n").pop() || e.message || "unknown error"));
    });
  });
}

// ---- the access mode, kept between runs (0.3.19) ----------------------------------------------------------------------
export type AccessMode = "folder" | "computer";
/** Where the mode is kept: `access.json` in the state folder. */
export const ACCESS_FILE = "access.json";
const ACCESS_FILE_MAX = 4096;
/** Windows: is the file's owner the user running the bridge? (Owner SID against the current user's SID, through the system's own PowerShell.) Any failure is "no". */
export function windowsOwnerIsMe(file: string): boolean {
  try {
    const root = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows";
    const ps = path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const script = `$f = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${Buffer.from(file, "utf8").toString("base64")}')); $o = (Get-Acl -LiteralPath $f).GetOwner([System.Security.Principal.SecurityIdentifier]).Value; $id = [System.Security.Principal.WindowsIdentity]::GetCurrent(); $m = $id.User.Value; $admin = (New-Object System.Security.Principal.WindowsPrincipal($id)).IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator); if ($o -eq $m -or ($admin -and $o -eq 'S-1-5-32-544')) { [Console]::Out.Write('OWNER-OK') }`; // an elevated user's new files are owned by the Administrators group, not by the user SID
    const out = execFileSync(ps, ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 15000, windowsHide: true, encoding: "utf8", env: dialogEnv("win32", process.env) });
    return out === "OWNER-OK";
  } catch {
    return false;
  }
}
/**
 * Reads the saved mode. `exists` is whether anything is at the path (a bad file still counts: it says folder and `--full-access` does
 * not override it). Only `{"version":1,"mode":"folder"|"computer"}` gives computer; a bad shape, a read error, a link, a thing that is not
 * a regular file, one over 4 KB, or (macOS, Linux) one that is not owned by this user, that others can write, or that has a second hard link; (Windows) one whose owner is not the current user: folder.
 */
export function readAccessFile(file: string, platform: string = process.platform, uid: number | undefined = process.getuid?.(), winOwnerOk: (file: string) => boolean = windowsOwnerIsMe): { exists: boolean; mode: AccessMode } {
  const r = readStrictText(file, platform, uid, winOwnerOk);
  if (!r.exists || r.text === null) return { exists: r.exists, mode: "folder" };
  try {
    const v = JSON.parse(r.text) as { version?: unknown; mode?: unknown } | null;
    if (v && typeof v === "object" && !Array.isArray(v) && v.version === 1 && v.mode === "computer") return { exists: true, mode: "computer" };
  } catch { /* bad text */ }
  return { exists: true, mode: "folder" };
}
/**
 * The strict file read behind access.json and access-limits.json: O_NOFOLLOW, a regular file, at most 4 KB, and (macOS, Linux) owned by this
 * user, not writable by group or others, one hard link; (Windows) owned by the current user. `text` is null for anything else.
 */
export function readStrictText(file: string, platform: string = process.platform, uid: number | undefined = process.getuid?.(), winOwnerOk: (file: string) => boolean = windowsOwnerIsMe): { exists: boolean; text: string | null } {
  let ls: fs.Stats;
  try {
    ls = fs.lstatSync(file);
  } catch (e) {
    return { exists: (e as ErrLike).code !== "ENOENT", text: null };
  }
  if (ls.isSymbolicLink() || !ls.isFile() || ls.size > ACCESS_FILE_MAX) return { exists: true, text: null };
  let fd = -1;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > ACCESS_FILE_MAX || st.ino !== ls.ino || st.dev !== ls.dev) return { exists: true, text: null };
    // The POSIX owner / mode / link checks apply where the file system has them (a pretend platform on a Windows host has none).
    if (platform !== "win32" && process.platform !== "win32" && ((uid !== undefined && st.uid !== uid) || (st.mode & 0o022) !== 0 || st.nlink > 1)) return { exists: true, text: null };
    if (platform === "win32" && !winOwnerOk(file)) return { exists: true, text: null };
    const buf = Buffer.alloc(ACCESS_FILE_MAX + 1);
    const n = fs.readSync(fd, buf, 0, ACCESS_FILE_MAX + 1, 0);
    if (n > ACCESS_FILE_MAX) return { exists: true, text: null };
    return { exists: true, text: buf.subarray(0, n).toString("utf8") };
  } catch {
    return { exists: true, text: null };
  } finally {
    if (fd >= 0) {
      try { fs.closeSync(fd); } catch { /* closed anyway */ }
    }
  }
}
/** Markers kept next to access.json. `access.seeded`: an access setting has been saved here before (a missing access.json then never lets a --full-access flag seed computer again). `access-lowered`: a lowering to folder was started and may not have reached access.json (the next start is folder). */
export const ACCESS_SEEDED = "access.seeded";
export const ACCESS_LOWERED = "access-lowered";
export const LIMITS_FILE = "access-limits.json";
/** Writes the saved mode: a temp file (mode 0600) renamed over the old one; records that a setting has been saved here. Throws when it cannot. */
export function writeAccessFile(file: string, mode: AccessMode, at: string = new Date().toISOString()): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, mode, at }), { mode: 0o600, flag: "wx" });
  fs.renameSync(tmp, file);
  try { fs.writeFileSync(path.join(path.dirname(file), ACCESS_SEEDED), "1", { mode: 0o600 }); } catch { /* the marker is a second line of defence */ }
}
/** Rewrites an existing regular access.json in place (no temp file, no directory write, no new block): the fallback when the atomic write fails. Throws when it cannot. */
export function overwriteAccessFile(file: string, mode: AccessMode, at: string = new Date().toISOString()): void {
  const fd = fs.openSync(file, fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error("not a regular file");
    fs.ftruncateSync(fd, 0);
    fs.writeSync(fd, JSON.stringify({ version: 1, mode, at }), 0);
  } finally {
    fs.closeSync(fd);
  }
}
/** Can a file be made (and removed) in this folder? */
export function folderWritable(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const probe = path.join(dir, `.probe-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
    fs.writeFileSync(probe, "", { flag: "wx", mode: 0o600 });
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}
/** The ON-window counters, kept in the state folder. */
export interface AccessLimits { stamps: number[]; denials: number; cooldownUntil: number; lockedUntil: number; lastDenialAt: number }
export const freshLimits = (): AccessLimits => ({ stamps: [], denials: 0, cooldownUntil: 0, lockedUntil: 0, lastDenialAt: 0 });
const DAY_MS = 24 * 3_600_000;
/** What the counters become when the file cannot be trusted (missing after it had existed, a link, wrong owner, garbage): the hour's cap is reached and ON waits 10 minutes. */
export const failClosedLimits = (now: number): AccessLimits => ({ stamps: [now, now, now, now, now], denials: 0, cooldownUntil: now + 600_000, lockedUntil: 0, lastDenialAt: 0 });
/** Reads the counters with the access.json checks; every time stamp is capped at now (stamps) or now + 24 h (waits). Anything wrong: `bad`. */
export function parseLimits(text: string | null, now: number): AccessLimits | null {
  if (text === null) return null;
  try {
    const v = JSON.parse(text) as Partial<AccessLimits> & { version?: unknown };
    const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
    if (!v || v.version !== 1 || !Array.isArray(v.stamps) || !v.stamps.every(num) || !num(v.denials) || !num(v.cooldownUntil) || !num(v.lockedUntil)) return null;
    const last = num(v.lastDenialAt) ? Math.min(v.lastDenialAt, now) : 0;
    let denials = Math.max(0, Math.min(100, Math.floor(v.denials)));
    if (denials > 0 && last > 0 && now - last >= DAY_MS) denials = 0; // a day without a refusal: the count starts again
    return { stamps: v.stamps.slice(-100).map((x) => Math.min(x, now)), denials, cooldownUntil: Math.min(v.cooldownUntil, now + DAY_MS), lockedUntil: Math.min(v.lockedUntil, now + DAY_MS), lastDenialAt: last };
  } catch {
    return null;
  }
}
export function writeLimitsFile(file: string, l: AccessLimits): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, ...l }), { mode: 0o600, flag: "wx" });
  fs.renameSync(tmp, file);
}
/** `--access-reset` (and `--uninstall`, `--install --access folder`): fresh counters and no lock. Never throws. */
export function resetLimits(stateDir: string): void {
  try { if (!fs.statSync(stateDir).isDirectory()) return; } catch { return; } // no state folder: nothing to reset (and none is made)
  try { writeLimitsFile(path.join(stateDir, LIMITS_FILE), freshLimits()); } catch { /* the next start reads what is there */ }
}
/** `--access`: only `folder` is accepted on the command line (it can lower the mode, never raise it). Returns the refusal text, or "" when fine. */
export function accessFlagProblem(v: string | undefined): string {
  if (v === undefined || v === "folder") return "";
  if (v === "computer") return "--access computer is refused: full access can only be turned on in GilbApp, where a window on this computer asks you to allow it. (--access folder turns it off.)";
  return `--access takes "folder" (it turns full access off). Got "${cleanForLog(v)}".`;
}
/** `--access folder`: writes the saved mode as folder. Always wins over --full-access and over what the file said. */
export function applyAccessFlag(stateDir: string, v: string | undefined): { ok: boolean; message: string } {
  const bad = accessFlagProblem(v);
  if (bad) return { ok: false, message: bad };
  if (v === undefined) return { ok: true, message: "" };
  try {
    writeAccessFile(path.join(stateDir, ACCESS_FILE), "folder");
    resetLimits(stateDir); // a reinstall with --access folder also clears a 24 h lock
  } catch (e) {
    return { ok: false, message: `Could not save folder mode in ${path.join(stateDir, ACCESS_FILE)}: ${(e as ErrLike).message}` };
  }
  return { ok: true, message: "" };
}
/**
 * `--install --full-access`: the flag is NOT kept in the service's launch arguments (a downgrade, a rollback or a lost access.json would then bring
 * full access back with no window). It seeds access.json once, only when there is no file yet. Never throws.
 */
export function seedAccessFile(stateDir: string, wantComputer: boolean, platform: string = process.platform): void {
  if (!wantComputer) return;
  if (readAccessFile(path.join(stateDir, ACCESS_FILE), platform).exists) return;
  try { writeAccessFile(path.join(stateDir, ACCESS_FILE), "computer"); } catch { /* the notice says what the saved mode is */ }
}
/** `dev:ino` of a path (what it leads to, or the link itself when `follow` is false), or null when it does not exist or the disk gives no id. */
function diskIdentity(p: string, follow: boolean): string | null {
  try {
    // bigint: a Windows file index is 64 bits and would lose digits as a number. An id is used only when BOTH parts are non-zero (a disk that gives no id says 0).
    const st = follow ? fs.statSync(p, { bigint: true }) : fs.lstatSync(p, { bigint: true });
    return st.ino !== 0n && st.dev !== 0n ? `${st.dev}:${st.ino}` : null;
  } catch {
    return null;
  }
}
/** The state folder may not sit inside the code folder or ~/Developer: a code turn can write both. Returns the refusal text, or "". */
export function stateDirProblem(stateDir: string, workspace: string | undefined, home: string, platform: string = process.platform, identityOf: (p: string, follow: boolean) => string | null = diskIdentity, writable: readonly string[] = []): string {
  const ci = platform === "darwin" || platform === "win32";
  const P = platform === "win32" ? path.win32 : path;
  // Case on a case-insensitive disk, and Unicode spelling (composed or decomposed: macOS keeps both names for one folder).
  const fold = (r: string) => (ci ? r.toLowerCase() : r).normalize("NFC");
  const norm = (p: string) => fold(resolveThroughLinks(P.resolve(p), P));
  /** The path as written (made absolute, `..` folded, NO link followed): a link in it can be re-pointed later by whoever may write there. */
  const lit = (p: string) => fold(P.resolve(p));
  const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(P.sep) ? parent : parent + P.sep);
  // The literal path (and so every ancestor of it) AND the resolved path: either one inside a code place refuses.
  // `nat`: the spelling the disk itself holds (on Windows the long name for an 8.3 short one like RUNNER~1, the drive letter's case), where there is a disk to ask.
  const real = identityOf !== diskIdentity || (platform === "win32") === (process.platform === "win32");
  const nat = (p: string): string[] => { if (!real) return []; try { return [fold(fs.realpathSync.native(P.resolve(p)))]; } catch { return []; } };
  const sds = [norm(stateDir), lit(stateDir), ...nat(stateDir)];
  const within = (root: string) => { const rs = [norm(root), lit(root), ...nat(root)]; return sds.some((s) => rs.some((r) => inside(s, r))); };
  // By IDENTITY too (spelling-proof): the device:inode of the state folder and of every ancestor of it, along the path as written (each name looked at itself and
  // as it leads on) and along the resolved path; the code folder's or ~/Developer's own id among them means the state folder is inside it.
  const ancestorIds = new Set<string>();
  if (real) {
    const chain = (p: string) => { const out: string[] = []; for (let c = P.resolve(p); ; ) { out.push(c); const up = P.dirname(c); if (up === c) break; c = up; } return out; };
    for (const c of chain(stateDir)) for (const follow of [false, true]) { const id = identityOf(c, follow); if (id) ancestorIds.add(id); }
    for (const c of chain(resolveThroughLinks(P.resolve(stateDir), P))) { const id = identityOf(c, true); if (id) ancestorIds.add(id); }
  }
  const sameFolder = (root: string) => { if (!real) return false; const id = identityOf(P.resolve(root), true); return id !== null && ancestorIds.has(id); };
  if (workspace && (within(workspace) || sameFolder(workspace))) return `The state folder ${stateDir} is inside the code folder, where a code turn can change it. Choose a --state-dir outside it.`;
  if (within(P.join(home, "Developer")) || sameFolder(P.join(home, "Developer"))) return `The state folder ${stateDir} is inside ~/Developer, where a code turn can change it. Choose a --state-dir outside it.`;
  // Any other place the sandbox settings let a turn write (/tmp, the temp folders): a turn could swap a FOLDER ABOVE the state folder for its own.
  for (const area of writable) if (area && (within(area) || sameFolder(area))) return `The state folder ${stateDir} is inside ${area}, a place a sandboxed code turn can write. Choose a --state-dir outside it.`;
  return "";
}
/** `--access-reset`, run by the person in a Terminal: clears the ON counters and the 24 h lock that three refusals in a row set. A running bridge reads the file at every request. */
export async function accessReset(opts: CliOptions, deps: ServiceDeps): Promise<ServiceResult> {
  const lbl = badLabel(opts);
  if (lbl) return lbl;
  const f = serviceFiles(opts, deps.home, deps.platform);
  const file = path.join(f.stateDir, LIMITS_FILE);
  try {
    if (!fs.statSync(f.stateDir).isDirectory()) throw new Error("not a folder");
  } catch {
    return { ok: false, message: `No bridge state folder at ${f.stateDir}, so nothing was reset. If the bridge uses its own state folder, add --state-dir <that folder>.` };
  }
  try {
    writeLimitsFile(file, freshLimits());
  } catch (e) {
    return { ok: false, message: `Could not reset ${file}: ${(e as ErrLike).message}` };
  }
  return { ok: true, message: `Reset ${file}: asking to turn on full access is unlocked and the counters are cleared.` };
}
/**
 * A service installed before 0.3.19 still carries `--full-access` in its launch arguments. When the bridge starts with it: the first value is saved
 * in access.json (once, only when no setting was ever saved here), and the flag is taken out of the service's own entry (macOS: the LaunchAgent
 * plist; Windows: the launcher script), written to a temp file and renamed, the same text otherwise. Idempotent. Returns a line for the log, or "".
 */
export function migrateServiceFlag(opts: CliOptions, home: string, platform: string = process.platform, env: NodeJS.ProcessEnv = process.env, where: { target?: string; stateDir?: string } = {}): string {
  if (!opts.fullAccess || !LABEL_RE.test(opts.label)) return "";
  if (platform !== "win32" && env.GILB_BRIDGE_SUPERVISED !== "1") return ""; // only the service (launchd) edits its own entry, never a Terminal or dev start
  const win = platform === "win32";
  const files = win ? serviceFilesWin(opts, home, "win32", env) : serviceFiles(opts, home, platform);
  const target = where.target ?? (win ? (files as ReturnType<typeof serviceFilesWin>).launcher : (files as ReturnType<typeof serviceFiles>).plist); // the exact path the installer writes (`where` is for tests of a pretend Windows)
  let raw: Buffer;
  try {
    if (fs.lstatSync(target).isSymbolicLink()) return `left ${target} alone: it is a link (take --full-access out of its target yourself, or run the install line again)`;
    raw = fs.readFileSync(target);
  } catch { return ""; } // no service entry: nothing to take it out of
  const utf16le = raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe;
  const text = utf16le ? raw.subarray(2).toString("utf16le") : raw.toString("utf8");
  // Only an entry this bridge's installer wrote: the plist names this label; the launcher carries our mark.
  if (win ? !isOurLauncher(text) : !text.includes(`<key>Label</key>`) || !text.includes(`<string>${opts.label}</string>`)) return "";
  const next = win ? text.replace(/ --full-access(?= )/g, "") : text.replace(/[ \t]*<string>--full-access<\/string>\r?\n/g, "");
  if (next === text) return "";
  const stateDir = where.stateDir ?? files.stateDir;
  if (!fs.existsSync(path.join(stateDir, ACCESS_SEEDED))) seedAccessFile(stateDir, true, platform);
  try {
    const tmp = `${target}.${process.pid}.tmp`;
    fs.rmSync(tmp, { force: true });
    fs.writeFileSync(tmp, utf16le ? utf16(next) : next, { mode: win ? 0o666 : 0o644, flag: "wx" });
    fs.renameSync(tmp, target);
  } catch (e) {
    return `could not take --full-access out of ${target} (${(e as ErrLike).message}); run the install line again to take it out`;
  }
  return `took --full-access out of ${target}: the saved mode in ${path.join(stateDir, ACCESS_FILE)} is what counts now`;
}
/**
 * The stop signals of a bridge started as a program. SIGINT, SIGTERM and (macOS, Linux) SIGHUP close it, which stops every code child and what they
 * started; `exit` is a last synchronous SIGKILL of what is still tracked. Returns a function that takes them off again (tests).
 */
export function installProcessHandlers(bridge: { close(): Promise<void>; killAllSync?(): void }, proc: NodeJS.Process = process, platform: string = process.platform): () => void {
  const stop = () => void bridge.close().then(() => proc.exit(0), () => proc.exit(1));
  const onExit = () => bridge.killAllSync?.();
  const sigs: NodeJS.Signals[] = platform === "win32" ? ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"] : ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const sg of sigs) proc.on(sg, stop);
  proc.on("exit", onExit);
  return () => { for (const sg of sigs) proc.off(sg, stop); proc.off("exit", onExit); };
}
/** The socket error codes a bridge lives through (see {@link isSurvivableSocketError}). */
const SOCKET_ERROR_CODES = new Set(["ECONNRESET", "EPIPE", "ECONNABORTED", "ETIMEDOUT"]);
/**
 * Is this a plain socket error that Node raised from one of its own net, http or tls objects, with no 'error' listener on it?
 * WHY not just the code: a bug of ours that throws an error with `code = "ECONNRESET"` must still end the process, so the test is the stack too:
 * a socket error born inside Node has ONLY Node frames (`node:internal/stream_base_commons`, `node:_http_client`, `node:net`, ...), while anything thrown from
 * bridge code has a frame in a file. ETIMEDOUT is taken only with a `syscall` (a connect or read that really timed out), never a message somebody made.
 * @param err The thrown value.
 * @returns True when the bridge may log it and go on.
 */
export function isSurvivableSocketError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: unknown; syscall?: unknown; stack?: unknown };
  if (typeof e.code !== "string" || !SOCKET_ERROR_CODES.has(e.code)) return false;
  if (e.code === "ETIMEDOUT" && typeof e.syscall !== "string") return false;
  if (typeof e.stack !== "string") return false;
  const frames = e.stack.split("\n").filter((l) => /^\s+at /.test(l));
  return frames.length > 0 && frames.every((l) => l.includes("node:"));
}
/**
 * An error as it may be written to the log: control characters out (the bridge's own cleaning, per line, so a stack keeps its lines), and everything that looks
 * like a secret replaced: the values in `secrets`, long hex runs (every pairing secret and token the bridge makes is hex), `Bearer ...`, `token=...`-style pairs,
 * JWT-shaped and `sk-`/`gh?_` tokens, and any 40+ character run of letters, digits, `-` and `_`. Pattern based: it keeps a stack readable, it does not prove nothing leaks.
 * @param err The thrown value (an Error, or anything).
 * @param secrets Exact values to take out first (the control token).
 * @returns Name, message and stack, at most 4000 characters.
 */
export function errorForLog(err: unknown, secrets: readonly string[] = []): string {
  let text: string;
  if (err instanceof Error || (typeof err === "object" && err !== null && typeof (err as { stack?: unknown }).stack === "string")) {
    const e = err as { name?: unknown; message?: unknown; stack?: unknown };
    text = String(e.stack ?? `${String(e.name)}: ${String(e.message)}`);
  } else {
    text = `non-error value (${typeof err}): ${typeof err === "string" ? err : (() => { try { return JSON.stringify(err) ?? String(err); } catch { return String(err); } })()}`;
  }
  for (const s of secrets) if (s.length >= 8) text = text.split(s).join("[secret]");
  text = text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{6,}/gi, "$1 [secret]")
    .replace(/\b(token|secret|password|passwd|authorization|api[_-]?key|x-bridge-secret|cookie)(["']?\s*[:=]\s*["']?)[^\s"',;&]+/gi, "$1$2[secret]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9._-]+/g, "[secret]")
    .replace(/\bsk-[A-Za-z0-9_-]{12,}/g, "[secret]")
    .replace(/\bgh[pousr]_[A-Za-z0-9]{16,}/g, "[secret]")
    .replace(/\b[0-9a-fA-F]{32,}\b/g, "[secret]")
    .replace(/[A-Za-z0-9_-]{40,}/g, "[secret]");
  const clean = text.split("\n").map(cleanForLog).join("\n");
  return clean.length > 4000 ? `${clean.slice(0, 4000)}...` : clean;
}
/** How often the same socket error code is written to the log. */
export const SOCKET_ERROR_LOG_EVERY_MS = 60_000;
/**
 * The crash net of a bridge started as a program (main(), the `run` mode; never createBridge, so tests and hosts that embed the bridge keep Node's own behaviour).
 * Before: no uncaughtException or unhandledRejection handler, so ONE stray error (a socket nobody listened to) ended the process and every running job.
 * - A plain socket error ({@link isSurvivableSocketError}) is logged, at most once a minute per code (the count of the ones held back is added to the next line), and the bridge goes on.
 * - Anything else is logged with its name and stack ({@link errorForLog}) and the process ends with exit code 1, as an uncaught error did before, so the supervisor restarts it.
 *   `process.exit` runs the 'exit' handlers, so installProcessHandlers' killAllSync still ends the live groups: a crash ends the jobs exactly as it did, it only says why first.
 * @returns A function that takes the handlers off again (tests).
 */
export function installCrashNet(o: { proc?: NodeJS.Process; log: (line: string) => void; errLog?: (text: string) => void; now?: () => number; secrets?: () => readonly string[] }): () => void {
  const proc = o.proc ?? process;
  const now = o.now ?? Date.now;
  const errLog = o.errLog ?? ((t: string) => { try { fs.writeSync(2, `${t}\n`); } catch { console.error(t); } });
  const last = new Map<string, number>();
  const held = new Map<string, number>();
  let dying = false;
  const handle = (kind: "uncaughtException" | "unhandledRejection") => (err: unknown) => {
    if (dying) return;
    if (isSurvivableSocketError(err)) {
      const code = String((err as { code: string }).code);
      const t = now();
      const prev = last.get(code);
      if (prev !== undefined && t - prev < SOCKET_ERROR_LOG_EVERY_MS) { held.set(code, (held.get(code) ?? 0) + 1); return; }
      last.set(code, t);
      const more = held.get(code) ?? 0;
      held.delete(code);
      o.log(`socket error ${cleanForLog(code)} (${kind}) survived; the bridge goes on${more > 0 ? `; ${more} more of this code in the last minute were not written` : ""}`);
      return;
    }
    dying = true;
    try { errLog(`\nThe bridge stopped: ${kind}\n${errorForLog(err, o.secrets?.() ?? [])}\n`); } catch { /* the exit below is what counts */ }
    proc.exit(1);
  };
  const onException = handle("uncaughtException");
  const onRejection = handle("unhandledRejection");
  proc.on("uncaughtException", onException);
  proc.on("unhandledRejection", onRejection);
  return () => { proc.off("uncaughtException", onException); proc.off("unhandledRejection", onRejection); };
}
/** `--uninstall`: forget the saved mode and its history markers (no file = folder, and a later `--install --full-access` seeds again) and clear the ON counters. Never throws. */
export function clearAccessFile(stateDir: string): void {
  try {
    for (const f of [ACCESS_FILE, ACCESS_SEEDED, ACCESS_LOWERED]) fs.rmSync(path.join(stateDir, f), { force: true });
  } catch { /* the next start reads a bad file as folder */ }
  resetLimits(stateDir);
}
/** `--unpair-all` with no bridge running: the saved mode becomes folder (written even when there was no file, so --full-access cannot seed it again). Never throws. */
export function resetAccessFile(stateDir: string): void {
  try { writeAccessFile(path.join(stateDir, ACCESS_FILE), "folder"); } catch { /* the next start reads what is there */ }
}

// ---- the access dialog: the system's own window on this computer ---------------------------------------------------------
const ACCESS_DIALOG_TITLE = "GilbApp: full access for Claude Code";
const ACCESS_DIALOG_SECONDS = 120;
const ACCESS_ALLOW_LABEL = "Allow full access";
const ACCESS_MAC_LINES = [
  "Let the AI use this Mac like Claude Code in your Terminal?",
  "",
  "It can read most files on this Mac.",
  "It can run commands without asking you first.",
  "It can use the internet.",
  "It can change files only in your code folder, ~/Developer and temp.",
  "Locked, never read or changed: your keys (~/.ssh, ~/.base-deploy, ~/.aws), your logins (~/.config, ~/.npmrc, git and Docker logins, browser profiles) and the bridge's own files.",
  "sudo, security, launchctl, osascript and server ship commands still ask you first.",
  "",
  "Folder mode is safer. You can switch back in GilbApp at any time.",
];
/** Linux: the macOS text with the computer named plainly. */
const ACCESS_LINUX_LINES = ACCESS_MAC_LINES.map((l) => l.replace("this Mac like Claude Code in your Terminal", "this computer like Claude Code in your terminal").replace("on this Mac", "on this computer"));
const ACCESS_WINDOWS_LINES = [
  "Let the AI use this PC like Claude Code in your terminal?",
  "",
  "It can read and change anything your Windows user can.",
  "It can run commands and use the internet and your logins.",
  "Windows has no safety box for this,",
  "so the AI asks you in the chat before every single action.",
  "",
  "Folder mode is safer: it can only edit files in your code folder.",
  "You can switch back in GilbApp at any time.",
];
export const ACCESS_DIALOG_TEXT = { darwin: ACCESS_MAC_LINES.join("\n"), win32: ACCESS_WINDOWS_LINES.join("\n"), linux: ACCESS_LINUX_LINES.join("\n") };
/** The dialog text with ONE added line after the first (title) line: `Asked by: <origin>`. The origin is an allowed origin that the caller checked, shown plainly; a non-https one gets "(local)". It is only ever passed as an argument. */
export function accessDialogText(platform: string, origin: string): string {
  const lines = platform === "darwin" ? ACCESS_MAC_LINES : platform === "win32" ? ACCESS_WINDOWS_LINES : ACCESS_LINUX_LINES;
  return [lines[0]!, `Asked by: ${origin}${origin.startsWith("https://") ? "" : " (local)"}`, ...lines.slice(1)].join("\n"); // a page that is not https is on this computer or its network: say so
}
/** An origin fit to show: `https://host[:port]` or `http://` for this computer (a bracketed IPv6 address too), nothing else. */
export const originFitForDialog = (o: unknown): o is string => typeof o === "string" && o.length <= 200 && /^https?:\/\/([A-Za-z0-9.\-]+|\[[0-9a-f:]+\])(:\d{1,5})?$/.test(o);
/**
 * The environment of a consent-dialog child (0.3.19): nothing from the bridge's environment except a short list the window needs, and a fixed PATH.
 * The dialog program itself is always run by absolute path, so a planted program on the person's PATH can never answer for the person.
 */
export function dialogEnv(platform: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const keep = platform === "win32"
    ? ["SystemRoot", "windir", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "USERNAME", "COMPUTERNAME", "ComSpec", "PATHEXT"]
    : ["HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "XAUTHORITY"];
  const out: NodeJS.ProcessEnv = {};
  for (const k of keep) {
    const v = envGet(env, k);
    if (v !== undefined) out[k] = v;
  }
  if (platform === "win32") {
    const root = envGet(env, "SystemRoot") ?? envGet(env, "windir") ?? "C:\\Windows";
    out.PATH = `${path.win32.join(root, "System32")};${root}`;
  } else {
    out.PATH = "/usr/bin:/bin";
  }
  return out;
}
/** The system's own PowerShell, from the real SystemRoot (never found through PATH). */
export const windowsPowerShell = (env: NodeJS.ProcessEnv): string => path.win32.join(envGet(env, "SystemRoot") ?? envGet(env, "windir") ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
/** zenity, found once at start in the two system folders only (never through PATH, never /usr/local or a home folder). Null: no dialog can be shown. */
export function resolveZenity(exists: (p: string) => boolean = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }): string | null {
  return ["/usr/bin/zenity", "/bin/zenity"].find((p) => exists(p)) ?? null;
}
/** What macOS prints when Allow was clicked. Nothing else counts. */
export const ACCESS_MAC_ALLOW_OUT = "button returned:Allow full access, gave up:false";
/** What the Windows form prints when Allow was clicked. Nothing else counts. */
export const ACCESS_WINDOWS_ALLOW_OUT = "GILB-ACCESS-ALLOWED";
const psQuote = (t: string) => `'${t.replace(/'/g, "''")}'`;
const b64 = (t: string) => Buffer.from(t, "utf8").toString("base64");
/** The Windows form. The text (with the asking page) is a base64 DATA value inside the script, decoded by PowerShell: `-Command` would glue extra arguments into the command, so an argument is not safe there. */
const accessWindowsScript = (text: string) => [
  "Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing",
  "$script:ok = $false",
  "$f = New-Object System.Windows.Forms.Form",
  `$f.Text = ${psQuote(ACCESS_DIALOG_TITLE)}`,
  "$f.TopMost = $true; $f.StartPosition = 'CenterScreen'; $f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.MinimizeBox = $false; $f.ShowInTaskbar = $true",
  "$f.ClientSize = New-Object System.Drawing.Size(540, 290)",
  "$l = New-Object System.Windows.Forms.Label",
  `$l.Text = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64(text)}'))`,
  "$l.Location = New-Object System.Drawing.Point(14, 14); $l.Size = New-Object System.Drawing.Size(512, 220)",
  "$c = New-Object System.Windows.Forms.Button; $c.Text = 'Cancel'; $c.DialogResult = [System.Windows.Forms.DialogResult]::Cancel",
  "$c.Location = New-Object System.Drawing.Point(300, 248); $c.Size = New-Object System.Drawing.Size(110, 30)",
  `$a = New-Object System.Windows.Forms.Button; $a.Text = ${psQuote(ACCESS_ALLOW_LABEL)}`,
  "$a.Location = New-Object System.Drawing.Point(416, 248); $a.Size = New-Object System.Drawing.Size(110, 30)",
  "$a.Add_Click({ $script:ok = $true; $f.Close() })",
  "$f.Controls.Add($l); $f.Controls.Add($c); $f.Controls.Add($a)",
  "$f.AcceptButton = $c; $f.CancelButton = $c",
  `$t = New-Object System.Windows.Forms.Timer; $t.Interval = ${ACCESS_DIALOG_SECONDS * 1000}; $t.Add_Tick({ $t.Stop(); $f.Close() }); $t.Start()`,
  "$f.Add_Shown({ $f.Activate(); $c.Focus() })",
  "[void]$f.ShowDialog()",
  `if ($script:ok) { [Console]::Out.Write(${psQuote(ACCESS_WINDOWS_ALLOW_OUT)}) }`,
].join("\n");
/** The command a platform runs for the access dialog. Constant text only: nothing from a request goes in. */
export function accessDialogCommand(platform: string, env: NodeJS.ProcessEnv = process.env, origin = "", zenity = "/usr/bin/zenity"): { file: string; args: string[] } {
  const text = accessDialogText(platform, origin);
  if (platform === "darwin") {
    // The text and the title go in as arguments of the script's `run` handler, so no character of either can end the script.
    return {
      file: "/usr/bin/osascript",
      args: [
        "-e", "on run argv",
        "-e", `display dialog (item 1 of argv) with title (item 2 of argv) buttons {"Cancel", "${ACCESS_ALLOW_LABEL}"} default button "Cancel" cancel button "Cancel" with icon caution giving up after ${ACCESS_DIALOG_SECONDS}`,
        "-e", "end run",
        text,
        ACCESS_DIALOG_TITLE,
      ],
    };
  }
  if (platform === "win32") return { file: windowsPowerShell(env), args: ["-NoProfile", "-NonInteractive", "-Command", accessWindowsScript(text)] };
  return { file: zenity, args: ["--question", "--no-markup", `--title=${ACCESS_DIALOG_TITLE}`, `--text=${text}`, `--ok-label=${ACCESS_ALLOW_LABEL}`, "--cancel-label=Cancel", `--timeout=${ACCESS_DIALOG_SECONDS}`, "--width=520"] };
}
/** Did this finished dialog command mean Allow? Only the exact success of each platform: macOS's exact line (trailing newline only), Windows' exact token, zenity's exit 0. */
export function accessDialogAllowed(platform: string, code: number, stdout: string): boolean {
  const out = stdout.replace(/\r?\n$/, "");
  if (platform === "darwin") return code === 0 && out === ACCESS_MAC_ALLOW_OUT;
  if (platform === "win32") return code === 0 && out === ACCESS_WINDOWS_ALLOW_OUT;
  return code === 0;
}
export type AccessDialogResult = "allow" | "cancel" | "timeout";
type AccessRun = (file: string, args: string[], o: { timeout: number; env: NodeJS.ProcessEnv }) => Promise<{ code: number | null; stdout: string; stderr: string; killed: boolean; spawnError: boolean }>;
const realAccessRun: AccessRun = (file, args, o) => {
  guiAllowed("access dialog");
  return new Promise((resolve) => {
    execFile(file, args, { timeout: o.timeout, windowsHide: false, env: o.env }, (err, stdout, stderr) => {
      const e = err as (ErrLike & { killed?: boolean; code?: number | string }) | null;
      const code = !e ? 0 : typeof e.code === "number" ? e.code : null;
      resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), killed: !!e?.killed, spawnError: !!e && typeof e.code !== "number" });
    });
  });
};
/** Opens the access dialog and waits. Resolves allow / cancel / timeout; REJECTS when the dialog could not be shown (the caller never allows then). `run` is replaceable by tests. */
export async function systemAccessDialog(platform: string, env: NodeJS.ProcessEnv, run: AccessRun = realAccessRun, o: { origin?: string; zenity?: string | null } = {}): Promise<AccessDialogResult> {
  if (platform !== "darwin" && platform !== "win32" && !o.zenity) throw new Error("no zenity in /usr/bin or /bin");
  const c = accessDialogCommand(platform, env, o.origin ?? "", o.zenity ?? undefined);
  const r = await run(c.file, c.args, { timeout: (ACCESS_DIALOG_SECONDS + 30) * 1000, env: dialogEnv(platform, env) });
  if (r.killed) return "timeout";
  if (r.spawnError) throw new Error(`could not open the dialog (${c.file})`);
  if (accessDialogAllowed(platform, r.code ?? -1, r.stdout)) return "allow";
  if (platform === "darwin") {
    if (r.code === 0 && /gave up:true/.test(r.stdout)) return "timeout";
    if (r.code === 0 || /-128|cancel/i.test(r.stderr) || r.code === 1) return "cancel";
    throw new Error("the dialog failed");
  }
  if (platform === "win32") {
    if (r.code === 0) return "cancel";
    throw new Error("the dialog failed");
  }
  if (r.code === 5) return "timeout";
  if (r.code === 1) return "cancel";
  throw new Error("the dialog failed");
}

export interface BridgeOptions {
  port?: number | undefined;
  claudeBin?: string | undefined;
  allowedOrigins?: string[] | undefined;
  workDir?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  log?: ((line: string) => void) | undefined;
  maxPairFailures?: number | undefined;
  /** How long a pairing code lives (default 10 minutes). TEST-ONLY. */
  pairingCodeTtlMs?: number | undefined;
  pairingsFile?: string | undefined;
  pairingTtlMs?: number | undefined;
  maxPairings?: number | undefined;
  now?: (() => number) | undefined;
  maxToolCalls?: number | undefined;
  hopMaxMs?: number | undefined;
  progressEveryMs?: number | undefined;
  controlToken?: string | undefined;
  /** Tests: pretend to be another platform, with file access and taskkill replaced. */
  platformOpts?: PlatformOpts | undefined;
  /** The one folder a code turn may work in (already checked by validateWorkspace). Unset: no code mode. */
  workspace?: string | undefined;
  /**
   * Computer mode: code turns run like Claude Code in the person's terminal. The mode is runtime state (0.3.19) kept in `access.json` in the
   * state folder. The command line can only SEED it (`--full-access` counts only when no access.json exists yet) or LOWER it (`--access folder`);
   * it is raised only by POST /v1/access after the person clicks Allow in a window the bridge opens on this computer. No body field, header or
   * env var sets it, and a file that is not exactly {"version":1,"mode":"computer"} (owned by the user, not a link, not writable by others) reads as folder.
   */
  fullAccess?: boolean | undefined;
  /** Opens the access dialog (told which allowed page asked) and resolves allow / cancel / timeout, or rejects when no dialog can open. Tests inject this so no real dialog opens. */
  accessDialog?: ((origin: string) => Promise<AccessDialogResult>) | undefined;
  /** TEST-ONLY: replaces the program runner under the real access dialog (so the command and its environment can be seen without a window). */
  accessRun?: AccessRun | undefined;
  /** TEST-ONLY: awaited at the start of each preview's close (so a test can make the close slow or make it fail). Only a test passes it: the bridge's own calls never do, and nothing in a request or the environment reaches it. */
  previewCloseHook?: (() => Promise<void>) | undefined;
  /** TEST-ONLY: the zenity to use (null: none). Default: found once at start in /usr/bin then /bin. */
  zenityPath?: string | null | undefined;
  /** How long a stopped process group gets after SIGTERM before SIGKILL (default 2000 ms). Tests make it short. */
  killGraceMs?: number | undefined;
  /**
   * Background job runtime (0.5.2 successor): a code turn whose request says `live: true` keeps its CLI session open (`--input-format stream-json`, stdin kept
   * open), so the person's next message reaches it, each reply is shown at the CLI's result, and a closed page does not stop it. Default true. `false` is the
   * one-shot way for every turn (the prompt on stdin, then stdin ends): a message sent while background work runs is queued and sent after the child ends.
   */
  liveInput?: boolean | undefined;
  /** How long the bridge waits, after the CLI is idle (a result, no background task, no input waiting), before it closes the CLI's stdin so the child exits on its own (default 3000 ms). */
  liveCloseGraceMs?: number | undefined;
  /** How long a page may have no stream open before the tool calls it claimed are failed (default 60000 ms, PAGE_GRACE_MS). Tests make it short. */
  pageGraceMs?: number | undefined;
  /** A message the CLI has not shown an `init` for within this long no longer counts as waiting (default 30000 ms), so a message the CLI merged into a running turn cannot hold stdin open for good. */
  liveInputStaleMs?: number | undefined;
  /** The bound of one live turn's event log (default 5000 events and 16 MiB). Tests make it small. */
  liveLog?: { maxEvents?: number; maxBytes?: number } | undefined;
  /**
   * TEST-ONLY: what a test changes of the GitHub push. `remoteBase`: a file: URL of a folder of bare repos, in place of GitHub (pushOnce's own test seam).
   * `remoteHttpBase`: `http://127.0.0.1:<port>`, a local http server in place of GitHub, so the token travels the way it does to GitHub (a Basic header over http, not a file:).
   * `run`: stands in for the git runner. `rand`: the backoff's random part. `minStartMs`, `runMaxMs`: the whole-run limit's two numbers.
   * Only a test passes it: nothing in a request, the environment or the command line reaches it.
   */
  push?: { remoteBase?: string | undefined; remoteHttpBase?: string | undefined; run?: PushRun | undefined; rand?: (() => number) | undefined; minStartMs?: number | undefined; runMaxMs?: number | undefined } | undefined;
  /** TEST-ONLY: replaces the process list (default: ps on macOS, /proc on Linux, PowerShell on Windows). */
  procList?: (() => Promise<ProcRow[] | null>) | undefined;
  /** TEST-ONLY: awaited right after the post-Allow scan, where a slow process list would leave a gap (a test switches to folder in it). */
  afterAllowScan?: (() => Promise<void>) | undefined;
  /** TEST-ONLY: replaces the synchronous process list of the exit hook. */
  procListSync?: (() => ProcRow[] | null) | undefined;
  /** How often the descendants of a running code child are noted (default 250 ms). */
  snapshotMs?: number | undefined;
  /** TEST-ONLY: the Windows owner check of access.json (default: the real one through PowerShell). */
  winOwnerOk?: ((file: string) => boolean) | undefined;
  /** Switches off the research hand-off only (`--no-web`, or GILB_NO_WEB=1): no ask_agent_research call is answered, no web turn starts, hello leaves out webHop. Code-turn web is not touched. */
  noWeb?: boolean | undefined;
  /** TEST-ONLY, undocumented: how long a research web turn may run (default WEB_MAX_MS, 15 minutes). */
  webMaxMs?: number | undefined;
  /** TEST-ONLY, undocumented: replaces parts of open_page's own machinery in a web turn (the DNS lookup, the page transport, the clock, the wait for a search result), so a page can be served by a fake transport. */
  researchDeps?: Partial<Omit<OpenPageDeps, "allowed">> | undefined;
  /** TEST-ONLY, undocumented: extra name prefixes a code child's environment keeps (the stand-in claude is configured through FAKE_* variables). */
  codeEnvExtraPrefixes?: string[] | undefined;
  /** TEST-ONLY, undocumented: the platform whose case rules the folder-prefix test follows (default: the real one). */
  pathPlatform?: string | undefined;
  /** TEST-ONLY, undocumented: called in a code turn right after the last folder check and right before the child starts (tests swap the folder here). */
  beforeSpawn?: (() => void) | undefined;
  /** TEST-ONLY, undocumented: called in runClaude after the no-folder check and before the folder is compared again (tests swap the folder here, so this check is the one that refuses). */
  beforeRecheck?: (() => void) | undefined;
  /** TEST-ONLY, undocumented: called in a project create right after the folder is made and right before its .npmrc is written (tests plant a file or a symlink, or make the folder read-only, here). */
  beforeProjectNpmrc?: ((projectPath: string) => void) | undefined;
  /** TEST-ONLY, undocumented: called in a code turn between the folder snapshot and the folder check (tests swap the folder here). A returned promise is waited for, so a test can hold the turn there. A hook that returns nothing is not waited for. */
  afterSnapshot?: (() => void | Promise<void>) | undefined;
  /** TEST-ONLY, undocumented: the platform the code mode is chosen for (files-only on "win32"), when the real one cannot be pretended (the stand-in claude cannot start under a pretend-Windows launch). */
  codePlatform?: string | undefined;
  /** Where the chosen code folder is kept between runs (workspace.json). Unset: memory only. */
  workspaceFile?: string | undefined;
  /** Where "~" is for the folder checks and "Make ~/<name>" (default os.homedir()). Tests. */
  home?: string | undefined;
  /** Opens the system's folder dialog and resolves the chosen path, or null when the person cancelled. Tests inject this so no real dialog opens. */
  chooseFolder?: (() => Promise<string | null>) | undefined;
  /** Opens an absolute folder in the system's file manager (Finder, Explorer, xdg-open). Resolves when it started; rejects when it could not. Tests inject this so no real window opens. */
  openFolder?: ((abs: string) => Promise<void>) | undefined;
  /** Is this program on PATH? (the zenity lookup on Linux). Tests inject this. */
  which?: ((cmd: string) => boolean) | undefined;
  /** TEST-ONLY, undocumented: extra folders added to the sandbox's denyRead list (the probe uses it for its decoy secret folder). */
  extraDenyRead?: string[] | undefined;
  /** TEST-ONLY, undocumented: absolute places ADDED to the protected list of a sandboxed computer-mode turn (fake keys for a live test). It can only add; the fixed list is always there. */
  extraProtected?: string[] | undefined;
  /** How long an approval question waits for the person before it is denied (default APPROVAL_WAIT_MS). Tests make it short. */
  approvalWaitMs?: number | undefined;
  /** The install label this process runs under (macOS launchd names the job by it). Default DEFAULT_LABEL. */
  label?: string | undefined;
  /** The bridge's state folder (where `update.json` and Windows' `supervisor.json` live). Default ~/.gilb-claude-code-bridge. */
  stateDir?: string | undefined;
  /** TEST-ONLY: processes (pid, start) that survived an earlier stop, as if a stop had failed; the outside save checks them (FN4). */
  residualSeed?: [number, string][] | undefined;
  /** The git the bridge runs for its save after a code turn (default: `git` on PATH). Tests point it at nothing. */
  gitBin?: string | undefined;
  /** TEST-ONLY: replaces the places setting grants treat as writable by a sandboxed turn (default: `writableAreas`, the list the emitted settings use). */
  sandboxWritableAreas?: readonly string[] | undefined;
  /** Approved actions (0.4.2): the origin an approval's pairing must have, whole-string (default SHIP_ORIGIN). A constructor option only: no environment variable, no flag. */
  shipOrigin?: string | undefined;
  /** TEST-ONLY: replaces every effect of a ship (the gate call, the gh reads, /version, the change-log step). A set that says `isMock` can never give the verdict REAL. */
  shipDeps?: ShipDeps | undefined;
  /** The address that answers with the live backend's version (default SHIP_VERSION_URL). TEST-ONLY. */
  shipVersionUrl?: string | undefined;
  /** The project ids whose chats may request a ship (default: the ship.backend kind's own list). TEST-ONLY. */
  shipProjects?: readonly string[] | undefined;
  /**
   * bridge.sign (0.4.3). Config, not build constants: where the bridge keeps its bare cache of the app repository (default `<sign area>/gilbapp.git`) and of
   * GilbPlatformCode (default `<sign area>/platform.git`), git's own HOME folder (default `<sign area>/home`), the update-signing key file (default
   * `defaultSignKeyPath`: `~/.base-deploy/bridge-update-ed25519.pem`), and the repository addresses and live manifest address (default GILBAPP_REMOTE, PLATFORM_REMOTE,
   * LIVE_SIG_URL; empty means the kind is not offered). The sign area is `.gilb-claude-code-bridge-sign` next to the state folder (read and write denied to code turns).
   */
  signRepoDir?: string | undefined;
  signPlatformDir?: string | undefined;
  signHomeDir?: string | undefined;
  signKeyPath?: string | undefined;
  signRemote?: string | undefined;
  signPlatformRemote?: string | undefined;
  signLiveUrl?: string | undefined;
  /** TEST-ONLY: let git use local-path remotes (the real ones are https; `protocol.file.allow` is `never` otherwise). */
  signAllowFileRemotes?: boolean | undefined;
  /** TEST-ONLY: the git program (absolute path, or null for "not found"). Default: the first of /usr/bin/git, /opt/homebrew/bin/git, /usr/local/bin/git that exists. */
  signGitPath?: string | null | undefined;
  /** TEST-ONLY: replaces the signing modules' functions (fakes), and parts of the signing config (spawn, fetchImpl, injector, inject, run). */
  signOps?: Partial<SignOps> | undefined;
  signCfg?: Partial<SignCommitConfig> | undefined;
  /** TEST-ONLY: the projects whose chats may ask for a signing (default: GilbApp). */
  signProjects?: readonly string[] | undefined;
  /** TEST-ONLY: the platform the signing kind is judged for (default this process's). */
  signPlatform?: string | undefined;
  /** TEST-ONLY: the ssh program (absolute path) and the gate's address. Defaults: the system OpenSSH and 100.64.103.65. */
  shipSsh?: { path?: string; host?: string } | undefined;
  /** TEST-ONLY: replaces parts of the real update dependencies (origin, keys, running, file, fetch, fs, selfTest, now, random). */
  updateDeps?: Partial<UpdateDeps> | undefined;
  /** TEST-ONLY: replaces `runUpdate` itself. */
  updateRun?: ((deps: UpdateDeps) => Promise<UpdateResult>) | undefined;
  /** TEST-ONLY: how an automatic restart waits for a running turn: how often it looks, and how long it waits before stopping the turn. Defaults 250 ms and 10 minutes. */
  updateRestart?: { pollMs?: number; capMs?: number } | undefined;
  /** What ends the process after an update restart (default process.exit). Tests inject a recorder. */
  exit?: ((code: number) => void) | undefined;
  /** TEST-ONLY, undocumented: log the raw arguments object `bridge_approve` receives (the probe prints it). Off otherwise: it holds tool inputs. */
  logApproveArgs?: boolean | undefined;
  /**
   * macOS only: keep the Mac from idle sleep while a live code job runs (a child `/usr/bin/caffeinate -i -w <bridge pid>`). TEST-ONLY: `spawn` replaces the real one
   * (it gets the program and its arguments and returns something with `kill` and `on`); `platform` is the platform it is judged for (default this process's).
   */
  keepAwake?: { spawn?: ((cmd: string, args: string[]) => KeepAwakeChild) | undefined; platform?: string | undefined } | undefined;
  /** TEST-ONLY: lower the preview copy caps (files, bytes) so the too-large answers can be tested without a huge fixture. */
  previewLimits?: { maxFiles?: number; maxBytes?: number } | undefined;
}

// ---- preview: serve a project's BUILT app to the person's browser (read-only, loopback only) --------------------------------------
// The agent builds inside its sandbox (`npm run build`); the bridge never runs a project script outside it. These helpers find the build
// folder and the pinned port from fixed names, and serve the folder with a small static server in this process. No child process, no CORS.

/** The build folders, in the order they are tried. The agent never names one. */
const PREVIEW_FOLDERS = ["dist", "build"] as const;
/** The config files a project's port is read from, as TEXT (never imported or run), in the order they are tried. */
const PREVIEW_CONFIGS = ["vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs", "nuxt.config.ts", "nuxt.config.js"];
const PREVIEW_CONFIG_MAX = 64 * 1024;
/** Ports that are never a preview port: Gilb's own rigs and the identity/user servers. */
const PREVIEW_BAD_PORTS = new Set([5432, 3306, 6379, 27017, 8787, 8789, 5173, 5197, 5251]);
/** Rule_Code_dev-ports blocks that belong to other services: the workers (8780-8799) and pages-dev (8800-8819). */
const previewPortRefused = (n: number) => n < 1024 || n > 65535 || PREVIEW_BAD_PORTS.has(n) || (n >= 8780 && n <= 8819);
/** At most this many previews run at once; the next one closes the one started first. */
const PREVIEW_MAX = 4;
/** The fixed content-type map; anything else is application/octet-stream. */
const PREVIEW_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".map": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json", ".xml": "application/xml",
};
/** Why a preview could not start: the HTTP status and the JSON body to answer with. */
export class PreviewRefusal extends Error {
  constructor(readonly status: number, readonly body: Record<string, unknown>) {
    super(String(body.error));
  }
}

/** The first of `dist`, `build` that is a real directory (not a link) inside the project, holding a regular `index.html`; or null. WHY fixed names: the agent and package.json never choose what is served. */
export function findBuildFolder(projectReal: string): { folder: "dist" | "build"; root: string } | null {
  for (const folder of PREVIEW_FOLDERS) {
    try {
      const cand = path.join(projectReal, folder);
      const st = fs.lstatSync(cand);
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
      const root = fs.realpathSync.native(cand);
      if (!root.startsWith(projectReal + path.sep)) continue;
      const idx = fs.lstatSync(path.join(root, "index.html"));
      if (idx.isFile()) return { folder, root };
    } catch {
      /* not there: try the next name */
    }
  }
  return null;
}

/** The port a project pins in its vite/nuxt config (preview, else server, else devServer), as a literal integer; null when none is pinned. The file is read as text only. */
export function pinnedPort(projectReal: string): number | null {
  let text = "";
  for (const name of PREVIEW_CONFIGS) {
    const f = path.join(projectReal, name);
    let fd = -1;
    try {
      if (!fs.lstatSync(f).isFile()) continue; // a link or a folder is not read
      fd = fs.openSync(f, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      const buf = Buffer.alloc(PREVIEW_CONFIG_MAX);
      text = buf.subarray(0, fs.readSync(fd, buf, 0, PREVIEW_CONFIG_MAX, 0)).toString("utf8");
      break;
    } catch {
      continue;
    } finally {
      if (fd >= 0) fs.closeSync(fd);
    }
  }
  // Comments go first so a commented-out port is not taken. `[^{}]*?` stays inside the one block (no nested braces).
  text = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  for (const key of ["preview", "server", "devServer"]) {
    const m = new RegExp(`\\b${key}\\s*:\\s*\\{[^{}]*?\\bport\\s*:\\s*(\\d+)\\s*(?:,|\\}|$)`, "m").exec(text);
    if (m) return Number(m[1]);
  }
  return null;
}

/** Is something listening on this port at this address? A TCP connect with a 300 ms limit; any failure counts as "no". */
function tcpAnswers(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (v: boolean) => { s.destroy(); resolve(v); };
    s.setTimeout(300, () => done(false));
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });
}

/** Why a snapshot could not be made: the HTTP status and body to answer with. */
const BUILD_CHANGED = { error: "build-changed", message: "The build changed while it was being opened. Press Open again." };
const PREVIEW_MAX_FILES = 20_000;
const PREVIEW_MAX_BYTES = 512 * 1024 * 1024;
const PREVIEW_MAX_DEPTH = 64;
/** The copy gives the event loop back at least this often. */
const PREVIEW_YIELD_MS = 16;
/** macOS: refuse a link in ANY part of the path, not only the last (used INSTEAD of O_NOFOLLOW: the two together give EINVAL). 0 elsewhere. */
const O_NOFOLLOW_ANY = process.platform === "darwin" ? 0x20000000 : 0;

/**
 * Copy a build folder into `dest` (a folder the bridge owns, outside every place a sandboxed turn can write) and return how many files were copied.
 * WHY a copy: the agent can swap a folder for a symlink while a request is being served, and the bridge (outside the sandbox) would follow it.
 * What is served is this copy, which the agent cannot reach. WHY the copy itself is careful: it also runs while the agent may be swapping links.
 * Each source file is lstat-ed in the walk, opened without following links (O_NOFOLLOW, plus O_NOFOLLOW_ANY on macOS), and must then be the SAME file
 * (device and inode) and a regular file; its real location is checked to be inside the source (/proc/self/fd on Linux, realpath elsewhere).
 * Any mismatch aborts the whole snapshot. Symlinks, special files, dot-entries and hard-linked files (nlink > 1) are skipped, never followed.
 */
export async function snapshotBuild(srcRoot: string, dest: string, limits: { maxFiles?: number; maxBytes?: number } = {}): Promise<number> {
  try {
    return await snapshotBuildInner(srcRoot, dest, limits);
  } catch (e) {
    if (e instanceof PreviewRefusal) throw e;
    throw new PreviewRefusal(409, BUILD_CHANGED); // the folder moved or vanished under the copy
  }
}
async function snapshotBuildInner(srcRoot: string, dest: string, limits: { maxFiles?: number; maxBytes?: number }): Promise<number> {
  const maxFiles = limits.maxFiles ?? PREVIEW_MAX_FILES;
  const maxBytes = limits.maxBytes ?? PREVIEW_MAX_BYTES;
  const rootStat = fs.lstatSync(srcRoot);
  const inRoot = (p: string) => p === srcRoot || p.startsWith(srcRoot + path.sep);
  let files = 0;
  let seen = 0;
  let bytes = 0;
  let sinceYield = 0;
  /** The copy is synchronous file work; without this it would hold the event loop (every other request waits) for the whole copy. */
  let lastYield = performance.now();
  const yieldLoop = () => { sinceYield = 0; lastYield = performance.now(); return new Promise<void>((r) => setImmediate(r)); };
  /** Yield when 16 ms have passed since the last yield (a slow disk makes 200 files far too many), whatever the count. */
  const maybeYield = () => (performance.now() - lastYield >= PREVIEW_YIELD_MS ? yieldLoop() : undefined);
  const changed = () => new PreviewRefusal(409, BUILD_CHANGED);
  const tooLarge = () => new PreviewRefusal(413, { error: "build-too-large" });
  async function copyFile(src: string, to: string, ls: fs.Stats) {
    const fd = fs.openSync(src, fs.constants.O_RDONLY | (O_NOFOLLOW_ANY || (fs.constants.O_NOFOLLOW ?? 0)));
    let out = -1;
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.dev !== ls.dev || st.ino !== ls.ino) throw changed();
      if (st.nlink > 1) return; // a hard link may be a second name for a file outside the build: never copied
      // Where the open file really is. /proc/self/fd names the file the fd holds; elsewhere realpath is the best there is (macOS has O_NOFOLLOW_ANY too).
      let where: string;
      if (process.platform === "linux") where = fs.readlinkSync(`/proc/self/fd/${fd}`);
      else where = fs.realpathSync.native(src);
      if (!inRoot(where)) throw changed();
      if (st.size + bytes > maxBytes) throw tooLarge();
      out = fs.openSync(to, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
      const buf = Buffer.allocUnsafe(64 * 1024);
      for (;;) {
        const n = fs.readSync(fd, buf, 0, buf.length, null);
        if (n === 0) break;
        bytes += n;
        if (bytes > maxBytes) throw tooLarge();
        fs.writeSync(out, buf, 0, n);
        sinceYield += n;
        if (sinceYield >= 16 * 1024 * 1024 || performance.now() - lastYield >= PREVIEW_YIELD_MS) await yieldLoop(); // a big file: every 16 MB or 16 ms
      }
      files += 1;
    } finally {
      fs.closeSync(fd);
      if (out >= 0) fs.closeSync(out);
    }
  }
  async function walk(src: string, to: string, depth: number) {
    if (depth > PREVIEW_MAX_DEPTH) throw tooLarge();
    const names = fs.readdirSync(src);
    for (const name of names) {
      if (name.startsWith(".")) continue;
      if (++seen > maxFiles) throw tooLarge(); // every entry counts, so a huge folder stops early
      const s = path.join(src, name);
      const t = path.join(to, name);
      let ls: fs.Stats;
      try {
        ls = fs.lstatSync(s);
      } catch {
        throw changed();
      }
      if (ls.isSymbolicLink()) continue;
      try {
        if (ls.isDirectory()) {
          fs.mkdirSync(t, { mode: 0o700 });
          await walk(s, t, depth + 1);
        } else if (ls.isFile()) {
          await copyFile(s, t, ls);
          await maybeYield();
        }
      } catch (e) {
        if (e instanceof PreviewRefusal) throw e;
        throw changed(); // ELOOP, ENOENT, EACCES...: the folder is not what the walk saw
      }
    }
  }
  fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
  await walk(srcRoot, dest, 0);
  const again = fs.lstatSync(srcRoot);
  if (again.isSymbolicLink() || again.ino !== rootStat.ino || again.dev !== rootStat.dev || fs.realpathSync.native(srcRoot) !== srcRoot) throw changed();
  return files;
}

/**
 * The request handler of one preview server: GET and HEAD of files under `root` only.
 * WHY so strict: the page it serves is the person's own build, but the port is reachable by every page in every tab (DNS rebinding,
 * a link planted in the build), so it must serve nothing but the build folder, set no CORS and no cookies, and follow no link out.
 */
function previewHandler(ref: { root: string }, port: number) {
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);
  const O_RO = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  const base = { "x-content-type-options": "nosniff", "cache-control": "no-store", "referrer-policy": "no-referrer" };
  const plain = (res: ServerResponse, status: number, text: string, extra: Record<string, string> = {}) => {
    res.writeHead(status, { ...base, "content-type": "text/plain; charset=utf-8", ...extra });
    res.end(text);
  };
  /** Serve one file: its real path must be inside the root, and it is opened without following a link and checked as a regular file on the handle itself. */
  async function sendFile(root: string, cand: string, req: IncomingMessage, res: ServerResponse): Promise<"sent" | "dir" | "missing" | "blocked"> {
    const inside = (real: string) => real === root || real.startsWith(root + path.sep);
    let real: string;
    try {
      real = await fs.promises.realpath(cand);
    } catch {
      return "missing";
    }
    if (!inside(real)) return "blocked"; // a link out: a hard 404, never the app route
    let fh: fs.promises.FileHandle;
    try {
      fh = await fs.promises.open(real, O_RO);
    } catch {
      return "missing"; // includes ELOOP (a link swapped in) and EISDIR-like refusals
    }
    try {
      const st = await fh.stat();
      if (st.isDirectory()) { await fh.close(); return "dir"; }
      if (!st.isFile()) { await fh.close(); return "missing"; }
      // The client may be gone already (a reset): then no stream is made, and the handle is closed here, never left to the garbage collector.
      if (res.destroyed || req.destroyed || req.socket.destroyed) { await fh.close(); return "sent"; }
      res.writeHead(200, { ...base, "content-type": PREVIEW_TYPES[path.extname(real).toLowerCase()] ?? "application/octet-stream", "content-length": String(st.size) });
      if (req.method === "HEAD") { await fh.close(); res.end(); return "sent"; }
      // pipeline closes the stream (and with it the handle) on success, on a read error and on a client abort.
      pipeline(fh.createReadStream({ autoClose: true }), res, () => {});
      return "sent";
    } catch {
      await fh.close().catch(() => {});
      return "missing";
    }
  }
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (!hosts.has(String(req.headers.host ?? ""))) return plain(res, 421, "Misdirected request");
    const root = ref.root; // one root for the whole request: a new snapshot may take over between requests, never inside one
    if (req.method !== "GET" && req.method !== "HEAD") return plain(res, 405, "Method not allowed", { allow: "GET, HEAD" });
    const raw = (req.url ?? "").split("?")[0]!.split("#")[0]!;
    if (!raw.startsWith("/") || /%2f|%5c|%00/i.test(raw) || raw.includes("\\")) return plain(res, 400, "Bad request");
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return plain(res, 400, "Bad request");
    }
    if (decoded.includes("\0") || decoded.includes("\\")) return plain(res, 400, "Bad request");
    const segs = decoded.split("/").slice(1);
    const trailing = segs.length > 0 && segs[segs.length - 1] === "";
    if (trailing) segs.pop();
    if (segs.some((s) => s === "" || s.startsWith("."))) return plain(res, 404, "Not found");
    const last = segs[segs.length - 1] ?? "";
    // A path that is a file or a directory with an index.html is served as is.
    if (segs.length === 0) {
      if ((await sendFile(root, path.join(root, "index.html"), req, res)) === "sent") return;
      return plain(res, 404, "Not found");
    }
    const cand = path.join(root, ...segs);
    const first = await sendFile(root, trailing ? path.join(cand, "index.html") : cand, req, res);
    if (first === "sent") return;
    if (first === "blocked") return plain(res, 404, "Not found");
    if (first === "dir") {
      const idx = await sendFile(root, path.join(cand, "index.html"), req, res);
      if (idx === "sent") return;
      return plain(res, 404, "Not found"); // no directory listing, and a real folder is not an app route
    }
    // Not found: an app route (no extension) gets the app's own index.html, so a refresh on a deep link works.
    if (path.extname(last) === "" && !(trailing && (await realIsDir(root, cand)))) {
      if ((await sendFile(root, path.join(root, "index.html"), req, res)) === "sent") return;
    }
    return plain(res, 404, "Not found");
  };
  async function realIsDir(root: string, p: string): Promise<boolean> {
    try {
      const r = await fs.promises.realpath(p);
      return (r === root || r.startsWith(root + path.sep)) && (await fs.promises.stat(r)).isDirectory();
    } catch {
      return false;
    }
  }
}

/** One running preview: the build folder it serves, its port, and the listening servers (127.0.0.1, and ::1 when the machine has IPv6). */
interface Preview {
  /** What the servers serve: the current snapshot folder (swapped in place when the person presses Open again on the same port). */
  ref: { root: string };
  port: number;
  servers: http.Server[];
  folder: "dist" | "build";
}

/** Close every server of a preview and drop its open connections; resolves when they are all closed. */
function closePreviewServers(p: Preview): Promise<void> {
  return Promise.all(p.servers.map((s) => new Promise<void>((resolve) => { s.close(() => resolve()); s.closeAllConnections(); }))).then(() => undefined);
}

/** Start the static server for `root` on `port`. Throws PreviewRefusal 409 port-in-use when anything already answers there or a listen fails. */
async function startPreviewServers(ref: { root: string }, port: number): Promise<http.Server[]> {
  const inUse = new PreviewRefusal(409, { error: "port-in-use", port });
  if ((await tcpAnswers("127.0.0.1", port)) || (await tcpAnswers("::1", port))) throw inUse;
  const handler = previewHandler(ref, port);
  const servers: http.Server[] = [];
  const listenOn = (host: string) => new Promise<http.Server>((resolve, reject) => {
    const s = http.createServer((req, res) => { handler(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }); });
    s.once("error", reject);
    s.listen({ host, port, exclusive: true }, () => resolve(s));
  });
  try {
    servers.push(await listenOn("127.0.0.1"));
  } catch {
    throw inUse;
  }
  try {
    servers.push(await listenOn("::1"));
  } catch (e) {
    // No IPv6 on this machine: carry on with 127.0.0.1 only. Any other failure stops both.
    if ((e as NodeJS.ErrnoException).code !== "EADDRNOTAVAIL") {
      await closePreviewServers({ ref, port, servers, folder: "dist" });
      throw inUse;
    }
  }
  return servers;
}

/**
 * @param {object} [opts]
 * @param {number} [opts.port]
 * @param {string} [opts.claudeBin]
 * @param {string[]} [opts.allowedOrigins]
 * @param {string} [opts.workDir]   Where claude runs (an empty folder: its session store is keyed by it).
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {(line:string)=>void} [opts.log]
 * @param {number} [opts.maxPairFailures]
 * @param {string} [opts.pairingsFile]  Where issued pairing secrets (as SHA-256 hashes) are kept so they survive a restart. Unset: memory only.
 * @param {number} [opts.pairingTtlMs]  A pairing expires this long after it was last used (sliding). Default PAIRING_TTL_MS (30 days).
 * @param {number} [opts.maxPairings]   Stored pairings cap; the least recently used go first. Default MAX_PAIRINGS.
 * @param {() => number} [opts.now]     Clock in ms (tests).
 * @param {number} [opts.maxToolCalls]  Tool calls one person turn and its hand-offs may relay (default TURN_MAX_TOOL_CALLS).
 * @param {number} [opts.hopMaxMs]      How long one hand-off may run (default HOP_MAX_MS).
 * @param {number} [opts.progressEveryMs] How often a pending tool call gets a progress notification (default PROGRESS_EVERY_MS).
 */
export function createBridge(opts: BridgeOptions = {}) {
  const claudeBin = opts.claudeBin ?? "claude";
  const allowedOrigins = opts.allowedOrigins ?? loadAllowedOrigins();
  const workDir = opts.workDir ?? path.join(os.homedir(), ".gilb-claude-code-bridge", "work");
  const env = opts.env ?? process.env;
  const log = opts.log ?? (() => {});
  const platform = opts.platformOpts?.platform ?? process.platform;
  const home = opts.home ?? opts.platformOpts?.home ?? os.homedir();
  const codePlatform = opts.codePlatform ?? platform;
  // 0.3.19: the access mode is runtime state. Every turn takes its own copy at creation (turn.computer, turn.filesOnly) and uses only that;
  // the live value is read for /v1/hello and for NEW turns.
  const accessFile = opts.stateDir ? path.join(opts.stateDir, ACCESS_FILE) : null;
  const savedAccess = accessFile ? readAccessFile(accessFile, platform, process.getuid?.(), opts.winOwnerOk) : { exists: false, mode: "folder" as AccessMode };
  /** zenity, found once at start in the two system folders (the test hook `which` stands in for the lookup). */
  const zenity: string | null = opts.zenityPath !== undefined ? opts.zenityPath : opts.which ? (opts.which("zenity") ? "/usr/bin/zenity" : null) : platform === "darwin" || platform === "win32" ? null : resolveZenity();
  /** The bridge's own state folder as it is on disk (a custom --state-dir too): barred to every code turn. */
  // The state folder and the bridge's log files: unreadable and unwritable in a sandboxed turn, in both modes.
  const stateProtected: string[] = [...(opts.stateDir ? [path.resolve(opts.stateDir), resolveThroughLinks(path.resolve(opts.stateDir))] : []), ...bridgeLogPlaces(home, codePlatform, opts.label ?? DEFAULT_LABEL, process.env)].filter((p, i, a) => a.indexOf(p) === i);
  const protectedExtra = [...(opts.extraProtected ?? []), ...stateProtected];
  const fileThere = (f: string) => { try { return fs.lstatSync(f, { throwIfNoEntry: false }) != null; } catch { return true; } };
  const seededMarker = opts.stateDir ? path.join(opts.stateDir, ACCESS_SEEDED) : null;
  const loweredMarker = opts.stateDir ? path.join(opts.stateDir, ACCESS_LOWERED) : null;
  const hadMarkers = { seeded: !!seededMarker && fileThere(seededMarker), lowered: !!loweredMarker && fileThere(loweredMarker) };
  // A lowering that did not reach access.json (the marker), or a setting that has existed and is now gone or unreadable, is folder: a --full-access flag never seeds again once a setting has been saved here.
  let accessMode: AccessMode = hadMarkers.lowered ? "folder" : savedAccess.exists ? savedAccess.mode : opts.fullAccess === true && !hadMarkers.seeded ? "computer" : "folder";
  let accessSource: "flag" | "file" | "default" = hadMarkers.lowered || savedAccess.exists || hadMarkers.seeded ? "file" : opts.fullAccess === true ? "flag" : "default";
  if (opts.fullAccess === true && !savedAccess.exists && hadMarkers.seeded) log("ignoring --full-access: an access setting has been saved on this computer before; use the access switch in GilbApp");
  if (accessMode === "computer" && opts.stateDir && !folderWritable(opts.stateDir)) {
    accessMode = "folder"; // the state folder cannot be written, so a later lowering could not be saved: start in folder mode
    accessSource = "file";
    log("full access is saved, but the state folder cannot be written, so the bridge starts in folder mode");
  }
  if (!savedAccess.exists && accessMode === "computer" && accessFile) {
    try { writeAccessFile(accessFile, "computer"); } catch (e) { log(`could not save the access mode: ${(e as ErrLike)?.message ?? e}`); }
  }
  /** `install-id` only records that this state folder has been started before (so a missing access-limits.json after that is tampering, not a first run). */
  let installFresh = true;
  if (opts.stateDir) {
    const idFile = path.join(opts.stateDir, "install-id");
    // A plain read: it is only a "started before" marker, so it needs none of the owner checks (on Windows those start PowerShell, which is slow).
    let idText = "";
    try { idText = fs.readFileSync(idFile, "utf8"); } catch { /* none */ }
    if (/^[0-9a-f]{16}$/.test(idText.trim())) {
      installFresh = false;
    } else {
      try {
        fs.mkdirSync(opts.stateDir, { recursive: true, mode: 0o700 });
        fs.rmSync(idFile, { force: true });
        fs.writeFileSync(idFile, crypto.randomBytes(8).toString("hex"), { mode: 0o600, flag: "wx" });
      } catch (e) { log(`could not save the install id: ${(e as ErrLike)?.message ?? e}`); }
    }
  }
  /** Windows folder mode is files only; computer mode never is. */
  const filesOnlyFor = (m: AccessMode) => codePlatform === "win32" && m !== "computer";
  const sandboxTmpDirs = () => [...new Set([os.tmpdir(), envGet(env, "TMPDIR") ?? ""].filter((x) => x && path.isAbsolute(x)))];
  /** The folders the git of a save is never taken from (see gitKeepOutOfPath); TMP and TEMP are what a Windows turn writes its temp files to. */
  const gitKeepOut = (workspaceRoot: string) => gitKeepOutOfPath(home, workspaceRoot, [...sandboxTmpDirs(), ...[envGet(env, "TMP"), envGet(env, "TEMP")].filter((x): x is string => !!x && path.isAbsolute(x))]);
  /** 0.3.13: computer mode on macOS and Linux runs inside Claude Code's OS sandbox (Windows has none, so every call is asked there). Decided by the turn's own copy of the mode. */
  /** 0.5.8: a plan turn is a top-level pane turn (not code, not a hand-off, not a research web run): it may search the web freely and read a page when the person says yes. */
  const planWebTurn = (t: Turn) => !t.code && !t.web && !t.parent;
  const sandboxedTurn = (t: Turn) => t.computer && codePlatform !== "win32" && t.code && t.approval === "session";
  // --- Setting grants (0.4.1) ---
  // Needs the bridge's own state folder: the grants are kept there, where a code turn can neither read nor write (denyRead, denyWrite).
  // The state folder's real place, found ONCE here. The store and the secret are read and written through this path only (never the configured one, which
  // may run through a link that can be re-pointed between a check and a read); grantsOff() also turns grants off if the configured path leads elsewhere.
  const stateRealAtStart = opts.stateDir ? resolveThroughLinks(path.resolve(opts.stateDir)) : "";
  const grantBook = opts.stateDir ? createGrantBook({ stateDir: stateRealAtStart, bridgeVersion: BRIDGE_BUILD, log }) : null;
  /** The folders that hold the grants, as the path is written and as the disk resolves it. Denied for write (and read) in both sandbox modes. */
  const grantStoreDeny: string[] = opts.stateDir ? [...new Set([storeFolder(path.resolve(opts.stateDir)), storeFolder(resolveThroughLinks(path.resolve(opts.stateDir)))])] : [];
  // The ship key and the run logs live in <state>/ship: a command in a code turn may neither read nor write them (the key is a deploy credential).
  const shipDeny: string[] = opts.stateDir ? [...new Set([path.join(path.resolve(opts.stateDir), "ship"), path.join(resolveThroughLinks(path.resolve(opts.stateDir)), "ship")])] : [];
  // The sign area (the bridge's bare caches and git's HOME) and the signing key folder are the bridge's own too: no code turn may read or write them.
  const signAreaRoot = opts.stateDir ? path.join(path.dirname(path.resolve(opts.stateDir)), ".gilb-claude-code-bridge-sign") : "";
  const signAreaReal = opts.stateDir ? path.join(path.dirname(stateRealAtStart), ".gilb-claude-code-bridge-sign") : "";
  if (opts.stateDir) shipDeny.push(...new Set([path.join(path.resolve(opts.stateDir), "sign"), path.join(stateRealAtStart, "sign"), signAreaRoot, signAreaReal]));
  grantStoreDeny.push(...shipDeny);
  const actionBook = opts.stateDir
    ? createActionBook({
        // stateProblem: the same check that turns setting grants off (state folder inside the code folder, ~/Developer or a place a code turn can write, or moved
        // since start), now part of the ship book too. It is read at call time, after grantsOffCore is defined further down.
        stateProblem: () => grantsOffCore(false),
        stateDir: stateRealAtStart, fileCheck: plainFileCheck, log, shipOrigin: opts.shipOrigin ?? SHIP_ORIGIN, platform: process.platform, // the key file lives on THIS computer's file system, whatever the code turn's platform is set to
        ...(opts.shipProjects ? { shipProjects: opts.shipProjects } : {}),
        sshPath: opts.shipSsh?.path ?? (codePlatform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "OpenSSH", "ssh.exe") : "/usr/bin/ssh"),
        ...(opts.shipSsh?.host ? { shipHost: opts.shipSsh.host } : {}),
        deps: opts.shipDeps ?? realShipDeps({ repo: "KaiGilb/GilbPlatform", versionUrl: opts.shipVersionUrl ?? SHIP_VERSION_URL, ghPath: codePlatform === "win32" ? "gh.exe" : "/opt/homebrew/bin/gh", sshExec: execFile, spawnImpl: spawn }),
      })
    : null;
  // bridge.sign (0.4.3): the sign book. Offered only on macOS, when this build has an update origin, pinned update keys, the app and platform repositories, the injector
  // hash and the live manifest address, and the key file passes its checks (signer.ts keyFileCheck). The bytes are worked out from git objects alone: the bridge runs no
  // repository code and starts no program but git. The real home comes from the account database, never from $HOME.
  const signKeyPath = opts.signKeyPath ?? defaultSignKeyPath(os.userInfo().homedir);
  // git: the fixed /usr/bin/git, only if it and every folder above it belong to root and are closed to others; otherwise signing is not offered and the log says why.
  let signGitPath: string | null;
  if (opts.signGitPath !== undefined) signGitPath = opts.signGitPath;
  else { const gr = resolveGit(); signGitPath = gr.path; if (!gr.path) log(`bridge.sign: not offered: ${gr.reason}`); }
  const signOpsReal: SignOps = { prepareSigning, recomputeFresh, signNow, keyFileCheck, signKindOffered, checkBranch, checkSha, checkVersionArg, checkSha256, confirmBook: createConfirmBook({ now: () => Date.now() }) };
  const signBook = opts.stateDir
    ? createSignBook({
        ops: { ...signOpsReal, ...(opts.signOps ?? {}) } as SignOps,
        cfg: {
          repoDir: opts.signRepoDir ?? path.join(signAreaReal, "gilbapp.git"),
          platformDir: opts.signPlatformDir ?? path.join(signAreaReal, "platform.git"),
          homeDir: opts.signHomeDir ?? path.join(signAreaReal, "home"),
          remote: opts.signRemote ?? GILBAPP_REMOTE,
          platformRemote: opts.signPlatformRemote ?? PLATFORM_REMOTE,
          // git is run by an absolute path found once, in fixed places, with a PATH of system folders only (never the person's own PATH).
          gitPath: signGitPath ?? "",
          run: realGit(spawn, { homeDir: opts.signHomeDir ?? path.join(signAreaReal, "home"), gitPath: signGitPath ?? "", pathEnv: GIT_PATH_ENV, allowFile: opts.signAllowFileRemotes === true }),
          injector: { inject: injectBridge, sha256: INJECTOR_SHA256 },
          // The host-written values the next bridge file carries. They are this bridge's own lines (what the app's build wrote into it), so the file it signs has the same
          // lines the app's build will write; the update keys are this bridge's own, never the repository's.
          inject: {
            allowedOrigins: DEFAULT_ALLOWED_ORIGINS, updateOrigin: opts.updateDeps?.origin ?? UPDATE_ORIGIN, updateKeys: opts.updateDeps?.keys ?? UPDATE_KEYS,
            shipOrigin: opts.shipOrigin ?? SHIP_ORIGIN, signRemote: opts.signRemote ?? GILBAPP_REMOTE, liveSigUrl: opts.signLiveUrl ?? LIVE_SIG_URL, platformRemote: opts.signPlatformRemote ?? PLATFORM_REMOTE,
          },
          liveSigUrl: opts.signLiveUrl ?? LIVE_SIG_URL,
          ...(opts.signCfg ?? {}),
        },
        shipOrigin: opts.shipOrigin ?? SHIP_ORIGIN, keyPath: signKeyPath, keyHome: os.userInfo().homedir, updateKeys: opts.updateDeps?.keys ?? UPDATE_KEYS, updateOrigin: opts.updateDeps?.origin ?? UPDATE_ORIGIN,
        lockFile: path.join(signAreaReal, "sign.lock"), log, platform: opts.signPlatform ?? process.platform, stateProblem: () => grantsOffCore(false),
        ...(opts.signProjects ? { projects: opts.signProjects } : {}),
      })
    : null;
  /** A code turn inside a project may use the action tools; the kinds listed (and the ship kind) are decided afresh at each call. */
  const actionTurn = (t: Turn): boolean => actionBook !== null && t.code && !t.parent && t.proj !== null;
  const projectRefOf = (t: Turn): ProjectRef | null => (t.proj ? { id: t.proj.name, folderId: t.proj.id, root: t.proj.path } : null);
  /**
   * Why setting grants are off, or "": the state folder is inside the code folder (or ~/Developer), where a code turn can write, so the store could not be
   * kept away from it. The path is tested as written AND as the disk resolves it, and also off when it resolves somewhere else than at start.
   */
  /** `dev:ino` of a path that is a plain directory (a link, a file or a missing path gives null; nothing is followed). */
  const folderIdNow = (p: string): string | null => {
    try {
      const st = fs.lstatSync(p, { bigint: true });
      return st.isDirectory() && st.ino !== 0n ? `${st.dev}:${st.ino}` : null;
    } catch {
      return null;
    }
  };
  const stateIds: [string | null, string | null] = opts.stateDir ? [folderIdNow(stateRealAtStart), folderIdNow(storeFolder(stateRealAtStart))] : [null, null];
  /** Once any check has failed, setting grants stay off until the bridge restarts, even if the check would pass again (a folder swapped away and back). */
  let grantsLatched = "";
  const latchGrantsOff = (why: string): string => {
    if (!grantsLatched) {
      grantsLatched = why;
      log(`Setting grants are off: ${why}`);
    }
    return grantsLatched;
  };
  /** The checks themselves, asked afresh at every use (no remembered "ok"): a link can be re-pointed at any time. `ids` = also compare the folders' device:inode with start. */
  const grantsOffCore = (ids: boolean): string => {
    if (!opts.stateDir) return "";
    const winTemp = platform === "win32" ? [envGet(env, "TEMP") ?? "", envGet(env, "TMP") ?? ""].filter((x) => x && path.win32.isAbsolute(x)) : [];
    const areas = opts.sandboxWritableAreas ?? writableAreas(home, workspace?.path ?? "", [...sandboxTmpDirs(), ...winTemp]);
    const why = stateDirProblem(path.resolve(opts.stateDir), workspace?.path || undefined, home, platform, undefined, [...areas, ...areas.map((a) => (a ? resolveThroughLinks(a) : a))]);
    if (why) return why;
    if (resolveThroughLinks(path.resolve(opts.stateDir)) !== stateRealAtStart) return `The state folder ${opts.stateDir} now leads to a different place than when the bridge started (a link was changed), so no stored grant can be trusted. Restart the bridge.`;
    // The state folder and its projects folder must still be the very folders seen at start (device:inode, looked at without following a link, and plain
    // directories): a swap of the folder itself or of any folder above it shows here, whatever name the path still has.
    if (ids) {
      const now: [string | null, string | null] = [folderIdNow(stateRealAtStart), folderIdNow(storeFolder(stateRealAtStart))];
      if (now[0] === null || now[0] !== stateIds[0] || now[1] === null || now[1] !== stateIds[1]) return `The state folder ${opts.stateDir} (or its projects folder) is no longer the folder the bridge started with, so no stored grant can be trusted. Restart the bridge.`;
    }
    return "";
  };
  /** Why setting grants are off, or "". The first failure latches: grants stay off (tool not offered, routes 409, nothing applied) until the bridge restarts. */
  const grantsOff = (): string => {
    if (grantsLatched) return grantsLatched;
    const why = grantsOffCore(true);
    return why ? latchGrantsOff(why) : "";
  };
  /** Does this turn get the request tool? A top code turn inside a project, running inside the OS sandbox. */
  const settingTurn = (t: Turn): boolean => grantBook !== null && grantsOff() === "" && t.code && !t.parent && t.proj !== null && (t.computer ? sandboxedTurn(t) : !t.filesOnly && codePlatform !== "win32");
  /** The turn's settings with this project's grants applied (read afresh from disk, every one checked again). */
  const withGrants = <T extends Record<string, any>>(t: Turn, base: T, mode: "folder" | "computer"): T => {
    const ref = projectRefOf(t);
    return grantBook && ref && grantsOff() === "" ? applyGrants(base, grantBook.grantsFor(ref), mode, ref, grantBook.key()) : base;
  };
  const protectOpts = (t: Turn): ProtectOpts => ({ home, places: [...new Set([...protectedPlaces(home, protectedExtra), ...credentialPlaces(home, codePlatform, envGet(env, "CLAUDE_CONFIG_DIR") ?? "")])], base: t.proj?.path ?? workspace?.path ?? home, ci: codePlatform === "darwin" || codePlatform === "win32" });
  /** The folder's identity on disk (device and inode of its real path), so a different folder put at the same path is noticed. "" = unknown. */
  const idOf = (p: string): string => {
    try {
      const st = fs.lstatSync(p, { bigint: true });
      return st.isDirectory() ? `${st.dev}:${st.ino}` : "";
    } catch {
      return "";
    }
  };
  /** The latest valid plan limits any turn's CLI printed since this bridge started (GZ1). Read by the paired hello; sent to the page as `rate_limits`. */
  let latestLimits: PlanLimits | null = null;
  const limitsSentJson = new WeakMap<Turn, string>();
  function noteRateLimit(turn: Turn, ev: ClaudeEvent) {
    try {
      const got = sanitizeRateLimit(ev.rate_limit_info, new Date().toISOString());
      if (!got) return;
      latestLimits = got;
      if (turn.parent) return; // a hand-off's nested turn only keeps it
      const { seenAt: _seen, ...content } = got;
      const json = JSON.stringify(content);
      if (limitsSentJson.get(turn) === json) return; // the CLI repeats the same reading: tell the page once per change
      limitsSentJson.set(turn, json);
      turn.send("rate_limits", { limits: got });
    } catch {
      /* the gauge is a convenience: nothing is sent and the turn goes on */
    }
  }
  let workspace: { path: string; name: string; id: string } | null = null;
  /**
   * Code mode is off while a folder IS saved: why (a fixed code), a path-free sentence, and since when.
   * Null while code mode is on, and for a bridge that never had a folder. It is cleared wherever a folder is chosen,
   * so an old refusal cannot outlive that choice.
   */
  let codeOff: { reasonCode: CodeOffCode; sentence: string; since: string } | null = null;
  /**
   * The folder code mode was switched off for, kept so the next use can check it again (it is also in workspace.json).
   * Gotcha: a mismatch must NEVER forget this folder. One init that reports a subfolder, or one failed check, used to set the folder to
   * null for every chat until the person chose it again, although nothing was wrong with the folder. A mismatch stops that turn only.
   */
  let savedFolder: { path: string; name: string; id: string; given: string } | null = null;
  /** The folder as it was given (a symlink may differ from its real path): tool summaries accept both. */
  let workspaceGiven: string | null = null;
  const turnRoots = (t: Turn) => (t.proj ? [t.proj.path] : workspace ? workspaceRoots() : []);
  const workspaceRoots = () => (workspace ? [workspace.path, workspaceGiven ?? workspace.path] : []);
  function saveWorkspace(real: string) {
    if (!opts.workspaceFile) return;
    try {
      fs.mkdirSync(path.dirname(opts.workspaceFile), { recursive: true, mode: 0o700 });
      const tmp = `${opts.workspaceFile}.${process.pid}.tmp`;
      fs.rmSync(tmp, { force: true });
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, path: real }), { mode: 0o600, flag: "wx" });
      fs.renameSync(tmp, opts.workspaceFile);
    } catch (e) {
      log(`could not save the code folder: ${(e as ErrLike)?.message ?? e}`); // it still works until the bridge restarts
    }
  }
  /** The folder checks, with this bridge's own state folders barred. */
  function checkFolder(input: string) {
    const stateDirs: string[] = [];
    if (opts.workspaceFile) stateDirs.push(path.dirname(opts.workspaceFile));
    stateDirs.push(path.join(home, ".gilb-claude-code-bridge"));
    try {
      for (const e of fs.readdirSync(home)) if (e.startsWith(".gilb-claude-code-bridge")) stateDirs.push(path.join(home, e));
    } catch {
      /* the listed state folders are still checked */
    }
    return validateWorkspace(input, { home, platform, stateDirs });
  }
  /**
   * Switches code mode off WITHOUT forgetting the folder: the saved folder (and workspace.json) stay, and the next use checks it again.
   * @param reasonCode Why, from the closed list.
   */
  function switchOff(reasonCode: CodeOffCode) {
    if (workspace) savedFolder = { path: workspace.path, name: workspace.name, id: workspace.id, given: workspaceGiven ?? workspace.path };
    log(`code mode is off (reason ${reasonCode})`);
    codeOff = { reasonCode, sentence: codeModeOff(CODE_OFF_WHY[reasonCode]), since: new Date(now()).toISOString() };
    workspace = null;
    workspaceGiven = null;
  }
  /**
   * Is the code folder still the folder that was checked? Its real path now must equal the stored real path and pass the checks again.
   * If not, code mode is switched off for this use (the folder stays saved, workspace.json is left as it is) and false is returned.
   * @returns True when the folder is still the one that was checked.
   */
  function folderStillGood(): boolean {
    // Nothing is chosen, so there is nothing to compare. That is not a change on disk; the caller says why code mode is off.
    if (!workspace) return false;
    let ok = false;
    let why = "";
    try {
      const nowPath = realPath(workspace.path);
      if (nowPath !== workspace.path) why = `its real path is now ${nowPath}`;
      else if (workspace.id === "" || idOf(nowPath) !== workspace.id) why = "it is no longer the same folder (device and inode differ)";
      else {
        const v = checkFolder(nowPath);
        if (v.ok) ok = true;
        else why = v.reason;
      }
    } catch (e) {
      why = (e as ErrLike)?.message ?? String(e);
    }
    if (!ok) {
      log(`the code folder changed on disk (${why}); code mode is off until the folder is checked again`);
      // The folder really changed. Remember that, so a later turn is not told the folder changed again when nothing is left to compare.
      switchOff("folder-check-failed");
    }
    return ok;
  }
  /**
   * The one folder check a stored folder goes through, at start-up and again at the next use after code mode was switched off.
   * It passes only when checkFolder passes; then the folder becomes the code folder.
   * @param input The folder as saved.
   * @returns The checked folder, or the reason it was not used.
   */
  function adoptSavedFolder(input: string): { ok: true; path: string; name: string } | { ok: false; reason: string } {
    const v = checkFolder(input);
    if (v.ok) {
      workspace = { path: v.path, name: v.name, id: idOf(v.path) };
      workspaceGiven = v.path;
      codeOff = null; // a stored folder that still passes is a fresh choice; no earlier refusal applies
    }
    return v;
  }
  /**
   * The next use after code mode was switched off: the saved folder goes through the same check the start-up read applies (adoptSavedFolder).
   * Pass: code mode is on again. Fail: it stays off and says why. A folder that is no longer the same folder (path or device and inode)
   * stays off too: only choosing it again accepts a different folder.
   * It never runs while a code turn or a folder dialog is open, so it cannot race the turn guard that Choose uses.
   */
  function recheckSavedFolder() {
    // A refused child that has not exited yet counts like a running turn: its turn may have left the table when its page hung up.
    if (workspace || !codeOff || !savedFolder || codeChildAlive() || dialogOpen) return;
    const saved = savedFolder;
    const offBefore = codeOff;
    const v = adoptSavedFolder(saved.path);
    if (v.ok && (v.path !== saved.path || idOf(v.path) !== saved.id)) {
      // Passed the checks, but it is another folder than the one that was chosen: take the adoption back.
      workspace = null;
      workspaceGiven = null;
      codeOff = { reasonCode: "folder-check-failed", sentence: codeModeOff(CODE_OFF_WHY["folder-check-failed"]), since: offBefore.since };
      log(`the saved code folder is still not used: it is no longer the same folder (reason folder-check-failed)`);
      return;
    }
    if (v.ok) {
      // The spelling it was given (a link) comes back with it, so a tool summary of a path under the link is still inside the folder.
      workspaceGiven = saved.given;
      log("the saved code folder passed the check again; code mode is on");
      return;
    }
    const code: CodeOffCode = fs.existsSync(saved.path) ? "folder-check-failed" : "folder-missing";
    codeOff = { reasonCode: code, sentence: codeModeOff(CODE_OFF_WHY[code]), since: offBefore.since };
    log(`the saved code folder is still not used: ${v.reason} (reason ${code})`);
  }
  /** Is the project still the folder that was checked: a real directory (not a link), the same real path, device and inode? */
  function projectStillGood(pr: { path: string; id: string }): boolean {
    try {
      const st = fs.lstatSync(pr.path);
      if (!st.isDirectory() || st.isSymbolicLink()) return false;
      return realPath(pr.path) === pr.path && pr.id !== "" && idOf(pr.path) === pr.id;
    } catch {
      return false;
    }
  }
  /** A direct subfolder of the code folder named `name`, as a real directory (never a link): its real path and identity, or null. */
  function resolveProject(name: unknown): { path: string; name: string; id: string } | null {
    if (!workspace || !projectNameOk(name)) return null;
    try {
      const cand = path.join(workspace.path, name);
      const st = fs.lstatSync(cand);
      if (!st.isDirectory() || st.isSymbolicLink()) return null;
      const real = realPath(cand);
      if (path.dirname(real) !== workspace.path) return null;
      const id = idOf(real);
      return id === "" ? null : { path: real, name: path.basename(real), id };
    } catch {
      return null;
    }
  }
  if (opts.workspace) {
    let real = opts.workspace;
    try {
      real = realPath(opts.workspace);
    } catch {
      /* main() checked it; keep what was given */
    }
    workspace = { path: real, name: path.basename(real), id: idOf(real) };
    workspaceGiven = opts.workspace;
    codeOff = null; // a folder given at start is a fresh choice; no earlier refusal applies
    saveWorkspace(real); // --workspace wins and is kept
  } else if (opts.workspaceFile && fs.existsSync(opts.workspaceFile)) {
    try {
      const stored = JSON.parse(fs.readFileSync(opts.workspaceFile, "utf8"));
      if (stored && stored.version === 1 && typeof stored.path === "string") {
        const v = adoptSavedFolder(stored.path);
        if (!v.ok) log(`the stored code folder is not used: ${v.reason}`);
      } else log("the stored code folder file is not in a known shape; it is ignored");
    } catch (e) {
      log(`the stored code folder could not be read: ${(e as ErrLike)?.message ?? e}`);
    }
  }
  const approvalWaitMs = opts.approvalWaitMs ?? APPROVAL_WAIT_MS;
  /** The sentence a code turn is told while code mode is off: built from the reason code, so it is the one the paired hello gives. */
  const offAnswer = () => (codeOff ? codeModeOff(CODE_OFF_WHY[codeOff.reasonCode]) : codeModeOff("no code folder is chosen"));
  /**
   * The answer of a paired route while code mode is off with a saved folder: the sentence and the reason code, the same pair the hello gives
   * (`message`, `reason`), plus `error` so a page that reads `error` shows the sentence.
   * @returns The body.
   */
  const offBody = () => ({ error: offAnswer(), reason: codeOff ? codeOff.reasonCode : undefined, message: offAnswer() });
  /**
   * No code folder for a paired route: the off reason when a folder is saved and off, else the "no code folder" sentence.
   * Status: 404 as before (the page treats a 404 from /v1/workspace as "no folder"), and 409 for a preview, because the client reads a 404 preview
   * that does not start with "This bridge has no code folder" as "update the bridge".
   * @param res The response.
   * @param offStatus The status used while code mode is off.
   */
  const noFolder = (res: ServerResponse, offStatus = 404) => (codeOff && savedFolder ? json(res, offStatus, offBody()) : json(res, 404, { error: NO_WORKSPACE }));
  const NO_WORKSPACE = "This bridge has no code folder. Start it with --workspace <folder>.";
  const maxPairFailures = opts.maxPairFailures ?? 5;
  const maxToolCalls = opts.maxToolCalls ?? TURN_MAX_TOOL_CALLS;
  // Background job runtime: code turns keep the CLI session open unless the one-shot way is asked for.
  const liveInputOn = opts.liveInput !== false;
  const liveCloseGraceMs = opts.liveCloseGraceMs ?? LIVE_CLOSE_GRACE_MS;
  const pageGraceMs = opts.pageGraceMs ?? PAGE_GRACE_MS;
  const liveInputStaleMs = opts.liveInputStaleMs ?? LIVE_INPUT_STALE_MS;
  const hopMaxMs = opts.hopMaxMs ?? HOP_MAX_MS;
  const webMaxMs = opts.webMaxMs ?? WEB_MAX_MS;
  // The research hand-off is switched off by --no-web or GILB_NO_WEB. It changes nothing for code turns.
  const researchOff = opts.noWeb === true || ["1", "true"].includes((envGet(env, "GILB_NO_WEB") ?? "").trim().toLowerCase());
  // One copy guard per pairing: it remembers every answer the platform gave a turn of that pairing (hashes only, memory only, never logged), and is dropped with the pairing.
  const copyGuards = new Map<string, RollingCopyGuard>();
  const guardFor = (owner: string): RollingCopyGuard => {
    let g = copyGuards.get(owner);
    if (!g) copyGuards.set(owner, (g = new RollingCopyGuard()));
    return g;
  };
  const dropPairing = (hash: string) => {
    pairings.delete(hash);
    copyGuards.delete(hash);
  };
  const progressEveryMs = opts.progressEveryMs ?? PROGRESS_EVERY_MS;
  let port = opts.port ?? DEFAULT_PORT;
  // How to start claude, worked out once (Windows: never through a shell; a claude that cannot be started safely is refused).
  const launch = resolveClaudeLaunch(claudeBin, env, opts.platformOpts);
  /**
   * The budget for the process listings on the close path. close() sets the moment it ends (SNAPSHOT_CAP_MS after it starts) and every listing it
   * waits for (the last look in stopChild, the look in killAllTracked, and the two inside killEntries) shares it, so the whole close waits at most
   * that long for listings, not once per listing. Outside close it is null: a stop waits at most SNAPSHOT_CAP_MS for its own look, and the
   * periodic tracking is never capped.
   */
  let closeListingDeadline: number | null = null;
  let closeCapLogged = false;
  const TIMED_OUT = Symbol("listing budget spent");
  const listingLeft = () => (closeListingDeadline === null ? SNAPSHOT_CAP_MS : Math.max(0, closeListingDeadline - Date.now()));
  async function withinListingBudget<T>(p: Promise<T>): Promise<T | typeof TIMED_OUT> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([p, new Promise<typeof TIMED_OUT>((r) => { timer = setTimeout(() => r(TIMED_OUT), listingLeft()); timer.unref(); })]);
    } finally {
      clearTimeout(timer);
    }
  }
  const logListingCap = () => {
    if (closeListingDeadline !== null) { if (closeCapLogged) return; closeCapLogged = true; }
    log(`close: process listing took over ${SNAPSHOT_CAP_MS} ms; killed the tracked tree only`);
  };
  /**
   * Which turn each code child (by pid, which is also its process group) belongs to, with when it started. Kept apart from the turns table because a turn
   * leaves that table when its page hangs up while its claude may still run; the stop line must still name the turn. Goes when the child is reaped.
   */
  const turnOfGroup = new Map<number, { id: string; startedAt: number }>();
  /**
   * One line each time the bridge stops a code turn's processes, so "why did my background agent end" has an answer in the log:
   * `turn-stop reason=<reap|request-close|cancel|update-restart> turn=<id> pid=<pgid> descendants=<n> turnAgeMs=<n>`.
   * Only ids and counts: never a prompt, a token or a path. A stop is usually followed by the reap (claude exits), so one turn can show two lines.
   */
  const logTurnStop = (reason: "reap" | "request-close" | "cancel" | "update-restart", pid: number | undefined) => {
    if (pid === undefined) return;
    const t = turnOfGroup.get(pid);
    if (!t) return; // not a code child (a chat turn's child has no group of its own)
    log(`turn-stop reason=${reason} turn=${t.id} pid=${pid} descendants=${tracks.get(pid)?.desc.size ?? 0} turnAgeMs=${Math.max(0, now() - t.startedAt)}`);
  };
  /** Stops a child (and its group). A tracked code child is looked at first, so what it started is known before the group is gone and its children are re-parented. */
  const stopChild = async (c: ChildProcess | null | undefined): Promise<void> => {
    const tr = c?.pid !== undefined ? tracks.get(c.pid) : undefined;
    if (tr && platform !== "win32" && listingLeft() > 0) await withinListingBudget(snapshotTrack(tr)); // Windows: no wait before the kill (the last periodic look is used) // a last look, but a stop never waits long for it
    return killChild(c, env, { ...opts.platformOpts, graceMs: opts.killGraceMs });
  };
  /**
   * Code-turn children that are still alive, kept apart from the turns table (a turn leaves the table the moment its page hangs up, while its
   * claude, or something it started, may still run). A code child leads its own process group (off Windows); when claude ends, whatever is
   * left in its group is stopped too, and only then is it forgotten. ON is refused while this is not empty.
   */
  const liveGroups = new Map<number, ChildProcess>();
  /**
   * Chat children (and hand-offs) that have not exited. A chat child is in the turns table only while its page is there; after a hang-up it is in
   * neither `turns` nor `liveGroups`, and its stop is the unawaited one from the hang-up. close() stops these too and waits for them to exit, inside
   * its listing budget, so a bridge file replaced by an update, or a process that exits, is not left with a chat child still ending.
   */
  const liveChat = new Set<ChildProcess>();
  /**
   * The folder each live code child was started in, by pid: so a new code turn in that folder waits for the child, not only for the turns table.
   * Both keys are taken when the child starts and never updated (not on a rename, not when the folder is deleted); they go only when the child
   * exits. The guard (codeChildAlive) holds a folder that matches either key.
   */
  const liveFolder = new Map<number, { path: string; id: string }>();
  /**
   * Keep the Mac awake while a live code job runs (macOS only; a closed lid still sleeps, only IDLE sleep is held off).
   * One `caffeinate -i -w <bridge pid>` child for all live jobs: started with the first, stopped with the last (finish() of each live turn, Stop and a bridge close
   * included). `-w` makes caffeinate leave by itself when this process is gone, so a crash or a SIGKILL cannot leave it holding the Mac awake; killAllSync also
   * stops it. A missing or failing caffeinate is logged once and nothing else changes; it is not started again for the rest of this bridge's life.
   */
  const awakeJobs = new Set<string>();
  let awakeChild: KeepAwakeChild | null = null;
  let awakeFailed = false;
  const keepAwakeSpawn = opts.keepAwake?.spawn ?? ((cmd: string, args: string[]): KeepAwakeChild => spawn(cmd, args, { stdio: "ignore" }));
  const keepAwakeOn = (opts.keepAwake?.platform ?? platform) === "darwin";
  const stopAwake = () => {
    const c = awakeChild;
    awakeChild = null;
    if (c) { try { c.kill("SIGTERM"); } catch { /* already gone */ } }
  };
  const awakeProblem = (why: string) => {
    if (awakeFailed) return;
    awakeFailed = true;
    log(`keep-awake: caffeinate did not run (${cleanForLog(why)}); the Mac may sleep during a long job`);
  };
  const awakeAcquire = (id: string) => {
    awakeJobs.add(id);
    if (!keepAwakeOn || awakeChild || awakeFailed) return;
    try {
      const c = keepAwakeSpawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)]);
      awakeChild = c;
      c.on("error", (e: unknown) => { if (awakeChild === c) awakeChild = null; awakeProblem((e as ErrLike)?.message ?? String(e)); });
      // caffeinate ends only when we stop it or this process is gone: an exit while a job runs is a failure, said once
      c.on("exit", (code: unknown, signal: unknown) => { if (awakeChild === c) { awakeChild = null; awakeProblem(`it exited early with ${signal ? `signal ${String(signal)}` : `code ${String(code)}`}`); } });
    } catch (e) {
      awakeChild = null;
      awakeProblem((e as ErrLike)?.message ?? String(e));
    }
  };
  const awakeRelease = (id: string) => {
    awakeJobs.delete(id);
    if (awakeJobs.size === 0) stopAwake();
  };
  /**
   * A folder's real path as the one-turn guard compares it: `realpath.native`, which also gives the on-disk spelling of a case-insensitive disk.
   * A folder that cannot be read (deleted, or renamed away) keeps its spelling through `path.resolve`, so it can still match a stored path.
   * @param p The folder.
   * @returns The real path, or the resolved path when it cannot be read.
   */
  const guardPath = (p: string): string => {
    try {
      return realPath(p);
    } catch {
      return path.resolve(p);
    }
  };
  /** What each live code child is known to have started: its start time and the descendants seen so far (a parent walk of a plain process list, every 250 ms while it runs and just before any stop). */
  interface Track { pid: number; start: string; desc: Map<number, string> }
  const tracks = new Map<number, Track>();
  /** Recorded processes a stop could not end (pid -> start time). ON stays refused while one is alive and still matches. */
  const residual = new Map<number, string>();
  for (const [pid, start] of opts.residualSeed ?? []) residual.set(pid, start);
  const procList: () => Promise<ProcRow[] | null> = opts.procList ?? (() => listProcs(platform, env));
  const liveFile = opts.stateDir ? path.join(opts.stateDir, "live-groups.json") : null;
  // Git save (GitHubSync Step 1): the per-folder switch (default on) and the bridge's own git folder, both outside any code folder.
  const gitSyncFile = opts.stateDir ? path.join(opts.stateDir, "git-sync.json") : null;
  const gitOff = readGitSyncOff(gitSyncFile);
  const gitPrivateDir = opts.stateDir ? path.join(opts.stateDir, "git") : path.join(path.dirname(workDir), "git-private");
  /** One git save at a time per folder, and per folder that overlaps it (see createSaveQueue). */
  const gitQueue = createSaveQueue((f) => guardPath(f), platform);
  /** Every git process a save of this bridge has running now (see GitSaveOptions.children): close() ends and waits for them. */
  const gitChildren = new Set<ChildProcess>();
  /** Per folder: how it looked when the last code turn there ended with its changes accounted for (saved, or nothing to save). */
  const lastAfterSnap = new Map<string, { files: Map<string, string>; truncated: boolean }>();
  const sameSnapshot = (a: { files: Map<string, string>; truncated: boolean }, b: { files: Map<string, string>; truncated: boolean }) =>
    !a.truncated && !b.truncated && a.files.size === b.files.size && [...a.files].every(([k, v]) => b.files.get(k) === v);
  function saveGitOff(): boolean {
    if (!gitSyncFile) return true;
    try {
      fs.mkdirSync(path.dirname(gitSyncFile), { recursive: true, mode: 0o700 });
      const tmp = `${gitSyncFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ off: [...gitOff].sort() }), { mode: 0o600 });
      fs.renameSync(tmp, gitSyncFile);
      return true;
    } catch (e) {
      log(`git-sync.json not saved: ${(e as ErrLike)?.message ?? e}`);
      return false;
    }
  }
  const gitSaveQueued = (folder: string, run: () => Promise<GitSaveResult>): Promise<GitSaveResult> => gitQueue.run(folder, run);
  const LIVE_FILE_DESC_MAX = 40;
  /** live-groups.json: each running code child (pid + start time) and the descendants seen, so the next start can stop EXACTLY those if this bridge is killed. */
  const persistTracks = () => {
    if (!liveFile) return;
    try {
      fs.mkdirSync(path.dirname(liveFile), { recursive: true, mode: 0o700 });
      const tmp = `${liveFile}.${process.pid}.tmp`;
      fs.rmSync(tmp, { force: true });
      const groups = [...tracks.values()].slice(0, 5).map((t) => ({ pid: t.pid, start: t.start, desc: [...t.desc].slice(-LIVE_FILE_DESC_MAX).map(([pid, start]) => [pid, start]) }));
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, groups }), { mode: 0o600, flag: "wx" });
      fs.renameSync(tmp, liveFile);
    } catch (e) {
      log(`could not save the live process list: ${(e as ErrLike)?.message ?? e}`);
    }
  };
  async function snapshotTrack(tr: Track) {
    const rows = await procList();
    if (!rows) return;
    let changed = false;
    const me = rows.find((r) => r.pid === tr.pid);
    if (me && !tr.start) { tr.start = me.start; changed = true; }
    for (const d of descendantsOf(rows, tr.pid)) {
      if (tr.desc.get(d.pid) !== d.start) { tr.desc.set(d.pid, d.start); changed = true; }
    }
    if (changed) persistTracks();
  }
  /** Recorded processes (pid + start time) that are alive now AND still have the recorded start time. */
  const stillMatching = (entries: Iterable<[number, string]>, rows: readonly ProcRow[]): number[] => {
    const byPid = new Map(rows.map((r) => [r.pid, r]));
    return [...entries].filter(([pid, start]) => start !== "" && byPid.get(pid)?.start === start && pid !== process.pid).map(([pid]) => pid);
  };
  /** The recorded descendants (and survivors) of this install's code turns that are alive: what ON must wait for. */
  async function livingTurnProcs(except: ReadonlySet<number> = new Set()): Promise<{ pids: number[]; known: boolean }> {
    const entries: [number, string][] = [...residual];
    for (const tr of tracks.values()) {
      if (except.has(tr.pid)) continue;
      entries.push(...tr.desc);
      if (platform === "win32") entries.push([tr.pid, tr.start]);
    }
    if (entries.length === 0) return { pids: [], known: true }; // nothing recorded: no process list is needed (on Windows that is a PowerShell start)
    const rows = await procList();
    if (!rows) return { pids: [], known: false };
    const pids = stillMatching(entries, rows);
    for (const [pid] of [...residual]) if (!pids.includes(pid)) residual.delete(pid);
    return { pids, known: true };
  }
  /** Ends recorded processes: SIGTERM, then SIGKILL, after a fresh look at each one's start time; whatever survives is remembered. Returns how many survive. */
  async function killEntries(entries: [number, string][]): Promise<number> {
    if (entries.length === 0) return 0;
    const budgeted = closeListingDeadline !== null; // only close() has a budget; the tracking that runs while turns live is never capped
    const startOf = new Map(entries);
    const listed = budgeted ? (listingLeft() > 0 ? await withinListingBudget(procList()) : TIMED_OUT) : await procList();
    let left: number[];
    if (listed === TIMED_OUT) {
      // No fresh look in the budget: end what is already known, without checking start times again (they were recorded at the last look).
      logListingCap();
      left = await killPids(entries.map(([pid]) => pid), { graceMs: opts.killGraceMs, platform, env, execFile: opts.platformOpts?.execFile });
    } else {
      const rows = listed;
      if (!rows) return entries.length;
      left = await killPids(stillMatching(entries, rows), {
        graceMs: opts.killGraceMs, platform, env, execFile: opts.platformOpts?.execFile,
        stillMine: async (alive) => {
          const now2 = budgeted ? (listingLeft() > 0 ? await withinListingBudget(procList()) : TIMED_OUT) : await procList();
          if (now2 === TIMED_OUT) { logListingCap(); return alive; }
          return now2 ? stillMatching(alive.map((p): [number, string] => [p, startOf.get(p) ?? ""]), now2) : [];
        },
      });
    }
    for (const pid of left) residual.set(pid, startOf.get(pid) ?? "");
    return left.length;
  }
  /** Everything recorded below this install's code turns, except the turns in `except`: a fresh look first, then SIGTERM, SIGKILL, a wait. Returns how many are still alive. */
  async function killAllTracked(except: ReadonlySet<number> = new Set()): Promise<number> {
    for (const tr of [...tracks.values()]) {
      if (except.has(tr.pid)) continue;
      if (closeListingDeadline !== null && listingLeft() === 0) { logListingCap(); break; } // the budget is spent: no new listing is started
      const seen = await withinListingBudget(snapshotTrack(tr).then(() => true, () => true));
      if (seen === TIMED_OUT) logListingCap();
    }
    const entries: [number, string][] = [];
    for (const tr of tracks.values()) if (!except.has(tr.pid)) entries.push(...tr.desc);
    return killEntries(entries);
  }
  let snapTimer: NodeJS.Timeout | null = null;
  function ensureSnapTimer() {
    if (snapTimer || tracks.size === 0) return;
    let busy = false;
    snapTimer = setInterval(() => {
      if (tracks.size === 0) { clearInterval(snapTimer!); snapTimer = null; return; }
      if (busy) return;
      busy = true;
      void (async () => { for (const tr of [...tracks.values()]) await snapshotTrack(tr); })().finally(() => { busy = false; });
    }, opts.snapshotMs ?? (platform === "win32" ? 5000 : 250)); // Windows: each look starts PowerShell, so it is rarer there
    snapTimer.unref();
  }
  /** Each code child's reap (its group, then its recorded descendants) and what was recorded below it: a git save waits on these. */
  const reapsOf = new Map<number, { done: Promise<void>; desc: Map<number, string> }>();
  function trackCodeChild(child: ChildProcess, turn: { id: string; startedAt: number }) {
    const pid = child.pid;
    if (pid === undefined) return;
    liveGroups.set(pid, child);
    turnOfGroup.set(pid, { id: turn.id, startedAt: turn.startedAt });
    const tr: Track = { pid, start: "", desc: new Map() };
    tracks.set(pid, tr);
    let reapSettled!: () => void;
    reapsOf.set(pid, { done: new Promise<void>((r) => (reapSettled = r)), desc: tr.desc });
    persistTracks();
    if (platform !== "win32") void snapshotTrack(tr); // Windows: each look starts PowerShell, so none at the start of a turn (a turn is often over before it would finish)
    ensureSnapTimer();
    if (platform !== "win32") (child as unknown as Record<symbol, number>)[GROUP_LEADER] = pid;
    let reaped = false;
    const reap = () => {
      if (reaped) return;
      reaped = true;
      logTurnStop("reap", pid); // before the kill: the descendants are counted while they are still recorded
      const done = () => {
        turnOfGroup.delete(pid);
        delete (child as unknown as Record<symbol, number | undefined>)[GROUP_LEADER];
        liveGroups.delete(pid);
        liveFolder.delete(pid);
        tracks.delete(pid);
        persistTracks();
        reapSettled();
        // Kept a while for the git save that waits on it, then forgotten.
        setTimeout(() => reapsOf.delete(pid), 10 * 60_000).unref();
      };
      // claude is gone: its group, then what was seen below it (a child that left the group), then forget it
      void (async () => {
        if (platform !== "win32") await killGroup(pid, opts.killGraceMs);
        await killEntries([...tr.desc]);
      })().then(done, done);
    };
    child.on("exit", reap);
    child.on("error", reap);
  }

  /**
   * Before a git save: every process of the turn is gone. Waits for each code child's reap (group kill, then the recorded
   * descendants), then looks again: a recorded descendant that is still the same process, or any live process whose parent is the
   * turn's claude or one of its recorded descendants (Windows keeps the parent id of an orphan), stops the save. Null: all gone.
   */
  async function turnProcsStillAlive(pids: readonly number[]): Promise<string | null> {
    const waits = pids.map((p) => reapsOf.get(p)?.done ?? Promise.resolve());
    const timedOut = await Promise.race([Promise.all(waits).then(() => false), new Promise<boolean>((r) => setTimeout(() => r(true), 30_000).unref())]);
    if (timedOut) return "The turn's processes were still being stopped after 30 s, so nothing was saved.";
    // The turn's recorded descendants, and any process that survived the stop of an EARLIER turn (it could act in .git too).
    const entries: [number, string][] = [...pids.flatMap((p) => [...(reapsOf.get(p)?.desc ?? new Map<number, string>())]), ...residual];
    const rows = await procList();
    if (!rows) return "The bridge could not check that every process of the turn has ended, so nothing was saved.";
    const alive = new Set(stillMatching(entries, rows));
    for (const root of [...pids, ...entries.map(([p]) => p)]) for (const d of descendantsOf(rows, root)) if (d.pid !== process.pid) alive.add(d.pid);
    return alive.size > 0 ? `A process the turn started is still running (${alive.size}), so nothing was saved; it could change the repo while git runs.` : null;
  }

  let pairingCode = newPairingCode();
  let pairFailures = 0;
  // The code lives 10 minutes (a code nobody typed is not left lying on a screen or in a scrollback for good), is single-use, and wrong guesses are
  // rate-limited: after `maxPairFailures` wrong codes the code is replaced and EVERY pairing attempt waits 30 s, then 60 s, 120 s ... up to 10 minutes
  // (a good pairing starts the count again). A local program can send guesses very fast, so the limit is by time, not by count alone.
  const PAIR_LOCK_BASE_MS = 30_000;
  const PAIR_LOCK_MAX_MS = 10 * 60_000;
  const pairingCodeTtlMs = opts.pairingCodeTtlMs ?? 10 * 60_000;
  let pairLockLevel = 0;
  let pairLockedUntil = 0;
  // The lock level falls back to the first step after an hour without a wrong guess (R2-2): a program that can reach the port must keep guessing to keep the door
  // shut, and cannot hold it at the cap for good by five guesses per ten minutes forever.
  const PAIR_LOCK_DECAY_MS = 60 * 60_000;
  let pairLastFailureAt = 0;
  let pairingIssuedAt = (opts.now ?? Date.now)();
  const pairingTtlMs = opts.pairingTtlMs ?? PAIRING_TTL_MS;
  const maxPairings = opts.maxPairings ?? MAX_PAIRINGS;
  const now = opts.now ?? Date.now;
  /** sha256 hex of each issued secret -> { origin (the page it was issued to, or null for a non-browser), principalHash, issued, lastUsed, saved } */
  const pairings = new Map<string, Pairing>();

  function loadPairings() {
    if (!opts.pairingsFile) return;
    let rows: unknown;
    try {
      if (fs.statSync(opts.pairingsFile).size > 1024 * 1024) return; // far more than maxPairings rows: not our file
      rows = JSON.parse(fs.readFileSync(opts.pairingsFile, "utf8")).pairings;
    } catch {
      return; // no file, or a damaged one: nobody is paired, the person pairs again
    }
    if (!Array.isArray(rows)) return;
    for (const r of rows.slice(0, 1000) as PairingRow[]) {
      if (!r || typeof r.hash !== "string" || !/^[0-9a-f]{64}$/.test(r.hash)) continue;
      if (typeof r.issued !== "number" || typeof r.lastUsed !== "number") continue;
      if (!Number.isFinite(r.issued) || !Number.isFinite(r.lastUsed)) continue;
      if (now() - r.lastUsed > pairingTtlMs) continue;
      const lastUsed = Math.min(r.lastUsed, now()); // a time in the future cannot make a pairing immortal
      pairings.set(r.hash, {
        origin: typeof r.origin === "string" ? r.origin : null,
        authOrigin: typeof r.authOrigin === "string" ? r.authOrigin : null, // a pairing saved before 0.4.2 has none: it cannot approve a ship until made again
        principalHash: typeof r.principalHash === "string" ? r.principalHash : null,
        issued: r.issued,
        lastUsed,
        saved: lastUsed,
        // A row saved before 0.5.0 has no kind: a pairing whose real Origin was this bridge's own address was a relay one. It has no key, so it must pair again.
        kind: r.kind === "relay" || r.kind === "direct" ? r.kind : typeof r.authOrigin === "string" && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(r.authOrigin) ? "relay" : "direct",
        relayKey: typeof r.relayKey === "string" && /^[0-9a-f]{64}$/.test(r.relayKey) ? r.relayKey : null,
        attestedOrigin: typeof r.attestedOrigin === "string" ? r.attestedOrigin : null,
      });
    }
    while (pairings.size > maxPairings) dropOldest();
  }
  function dropOldest() {
    let oldest: string | null = null;
    for (const [h, p] of pairings) if (oldest === null || p.lastUsed < pairings.get(oldest)!.lastUsed) oldest = h;
    if (oldest !== null) dropPairing(oldest);
  }
  function savePairings() {
    if (!opts.pairingsFile) return;
    try {
      const dir = path.dirname(opts.pairingsFile);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.chmodSync(dir, 0o700);
      const tmp = `${opts.pairingsFile}.${process.pid}.tmp`;
      fs.rmSync(tmp, { force: true });
      const rows = [...pairings].map(([hash, p]) => ({ hash, origin: p.origin, authOrigin: p.authOrigin, principalHash: p.principalHash, issued: p.issued, lastUsed: p.lastUsed, kind: p.kind, relayKey: p.relayKey, attestedOrigin: p.attestedOrigin }));
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, pairings: rows }), { mode: 0o600, flag: "wx" });
      fs.renameSync(tmp, opts.pairingsFile);
      for (const p of pairings.values()) p.saved = p.lastUsed;
    } catch (e) {
      log(`could not save pairings: ${(e as ErrLike)?.message ?? e}`); // the bridge still works; the person may have to pair again after a restart
    }
  }
  loadPairings();
  /** @type {Map<string, any>} */
  const turns = new Map<string, Turn>();
  /**
   * The folder of each code turn that may still save, by turn id, kept until its git save has finished. WHY not the `turns` table: a page that goes away ends a non-live turn at
   * once (finish() takes it out of `turns`) while its save still runs from `finally`, and a second turn in that folder, or in a project of it, would then start next to the save;
   * and `turns` also feeds the turn list, the limit on turns and the update check, which must not see a turn that has ended.
   */
  const saveHolds = new Map<string, { path: string; id: string }>();
  /**
   * The event logs of live turns that have ended, kept for the page that comes back (A5): until a GET reaches the last seq (the page has everything), or
   * TURN_LOG_KEEP_MS, and at most TURN_LOGS_KEPT of them (the oldest finished go first). Insertion order is the order they finished in.
   */
  const finishedLogs = new Map<string, { owner: string; log: TurnLog; finishedAt: number }>();
  /**
   * The turn queue (0.6.1). A top-level turn that finds MAX_TURNS_AT_ONCE turns running is not refused: its response opens (200, event stream), says
   * `turn_queued`, and the turn starts by itself, first come first served, when a running turn ends. A queued turn has no turnId yet; the page leaves the
   * queue by Stop (POST /v1/turn/cancel with its clientRef) or by closing its stream. Only RUNNING turns count: an ended turn is gone from `turns`
   * (its event log lives apart, in finishedLogs) and a turn that has been granted a place but is not registered yet holds that place (slotsReserved).
   */
  type QueuedTurn = { owner: string; clientRef: string; folderKey: string; res: ServerResponse; told: number; settle: (go: boolean) => void };
  const turnQueue: QueuedTurn[] = [];
  let slotsReserved = 0;
  const runningTops = () => {
    let n = 0;
    for (const t of turns.values()) if (!t.parent && !t.closed) n++;
    return n;
  };
  const tellTurnQueue = () => {
    const running = runningTops() + slotsReserved;
    turnQueue.forEach((q, i) => {
      if (q.told === i + 1 || q.res.writableEnded || q.res.destroyed) return;
      q.told = i + 1;
      q.res.write(`event: turn_queued\ndata: ${JSON.stringify({ position: i + 1, waiting: turnQueue.length, running, limit: MAX_TURNS_AT_ONCE, message: `Waiting: ${running} turns are running on this Mac. It starts by itself when one ends.` })}\n\n`);
    });
  };
  const leaveTurnQueue = (q: QueuedTurn, go: boolean, why?: { message: string; code?: string }) => {
    const i = turnQueue.indexOf(q);
    if (i >= 0) turnQueue.splice(i, 1);
    if (!go && !q.res.writableEnded && !q.res.destroyed) {
      if (why) q.res.write(`event: error\ndata: ${JSON.stringify(why)}\n\n`);
      q.res.end();
    }
    q.settle(go);
    tellTurnQueue(); // those behind it move up
  };
  const drainTurnQueue = () => {
    if (bridgeClosing || updating()) {
      // No queued turn starts while the bridge closes or updates: each is told and ended.
      for (const q of [...turnQueue]) leaveTurnQueue(q, false, bridgeClosing ? undefined : { message: UPDATING.error, code: UPDATING.code });
      return;
    }
    while (turnQueue.length > 0 && runningTops() + slotsReserved < MAX_TURNS_AT_ONCE) {
      const q = turnQueue.shift()!;
      slotsReserved++;
      q.settle(true);
    }
    tellTurnQueue();
  };
  /** Opens the queued turn's response and waits. Resolves true when the turn has been given its place (slotsReserved was raised for it), false when it left. */
  const joinTurnQueue = (res: ServerResponse, who: { owner: string; clientRef: string; folderKey: string }): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
      const beat = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(": keepalive\n\n"); }, 10000);
      const q: QueuedTurn = { ...who, res, told: 0, settle: (go) => { clearInterval(beat); resolve(go); } };
      res.on("close", () => { if (turnQueue.includes(q)) leaveTurnQueue(q, false); });
      turnQueue.push(q);
      tellTurnQueue();
    });
  let logSweep: NodeJS.Timeout | undefined;
  function gcLogs() {
    const t = now();
    for (const [id, e] of finishedLogs) if (t - e.finishedAt >= TURN_LOG_KEEP_MS || e.log.read) finishedLogs.delete(id);
    while (finishedLogs.size > TURN_LOGS_KEPT) finishedLogs.delete(finishedLogs.keys().next().value as string);
  }
  function keepLog(turn: Turn, l: LiveState) {
    finishedLogs.set(turn.id, { owner: turn.owner, log: l.log, finishedAt: now() });
    if (!logSweep) { logSweep = setInterval(gcLogs, 60 * 60_000); logSweep.unref(); } // an hour at most past its 24 h even when nobody asks
  }

  const hostOk = (req: IncomingMessage) => {
    const h = String(req.headers.host ?? "");
    return h === `127.0.0.1:${port}` || h === `localhost:${port}`;
  };

  function cors(origin: string | undefined, res: ServerResponse) {
    if (origin === undefined) return true; // not a browser (curl, the tests)
    if (!allowedOrigins.includes(origin)) return false;
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "content-type, x-bridge-secret");
    // Chrome Private Network Access: a public page may reach 127.0.0.1 only if the preflight says so.
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Access-Control-Max-Age", "600");
    return true;
  }

  /**
   * Whose request this is. A relayed request (from this bridge's own relay window) carries Origin = the bridge's own origin and
   * `x-gilb-relay-origin` = the page that opened the window, which must be on the allow-list; that page is then the origin for
   * everything downstream. `x-gilb-relay-origin` from anywhere else is refused, so a website cannot use it.
   * Returns { origin, relayed } or null (refuse).
   */
  function effectiveOrigin(req: IncomingMessage): { origin: string | undefined; relayed: boolean } | null {
    const raw = req.headers.origin;
    const relay = req.headers["x-gilb-relay-origin"];
    if (raw !== undefined && raw === `http://${String(req.headers.host ?? "")}`) {
      if (typeof relay !== "string" || !allowedOrigins.includes(relay)) return null;
      return { origin: relay, relayed: true };
    }
    // A browser sends no Origin on a same-origin GET, so the relay window's hello arrives with the header and no Origin.
    // /v1/hello needs no pairing and is answered to a caller with no Origin anyway, so that one request is let through as such.
    if (relay !== undefined && !(raw === undefined && req.method === "GET" && req.url?.split("?")[0] === "/v1/hello")) return null;
    return { origin: raw, relayed: false };
  }

  const json = (res: ServerResponse, status: number, body: unknown) => {
    // 0.8.3: the answer to a request over the size limit (readBody) says so in a code the page can read, and the connection is closed after it (the rest of that body was thrown away).
    const big = status === 413 && typeof (body as { error?: unknown } | null)?.error === "string" && (body as { error: string }).error.startsWith(TOO_LARGE_PREFIX);
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...(big ? { connection: "close" } : {}) });
    res.end(JSON.stringify(big ? { ...(body as object), code: "TooLarge" } : body));
  };

  /** Pairings (by owner key) whose chat asked for a ship or a signing and was refused `relay-repair-needed`, and when: the app tells the person to pair again only after that (10 minutes), not as a nag. */
  const repairAsked = new Map<string, number>();
  /** The raw text of each request body that readBody has read, for the relay MAC. Weak: it goes with the request. */
  const rawBodies = new WeakMap<IncomingMessage, string>();
  /** Nonces of relay proofs seen in the last 120 s (a proof works once). */
  const relayNonces = createNonceCache();
  /** The request as releaseAuthority.ts wants it. `p` is the pairing it is made with (null while a pairing is being made). */
  function releaseReqFor(req: IncomingMessage, p: Pairing | null): ReleaseReq {
    return {
      authOrigin: p?.authOrigin ?? null, shipOrigin: opts.shipOrigin ?? SHIP_ORIGIN, method: req.method ?? "", path: req.url ?? "", body: rawBodies.get(req) ?? "",
      headers: req.headers, origin: typeof req.headers.origin === "string" ? req.headers.origin : undefined, host: req.headers.host, remoteAddress: req.socket.remoteAddress,
      port, nowMs: now(), nonces: relayNonces,
    };
  }
  const releasePairingOf = (p: Pairing | undefined): ReleasePairing | undefined => (p ? { kind: p.kind, relayKey: p.relayKey, attestedOrigin: p.attestedOrigin } : undefined);
  /** Who is asking this request: the pairing's kind, key and real Origin, and this request's own proof headers. A caller with no pairing is a direct one with no origin. */
  function whoFor(req: IncomingMessage, me: string): ReleaseWho {
    const p = pairings.get(me);
    return { owner: me, pairingOrigin: p?.authOrigin ?? null, ...(p ? { pairing: releasePairingOf(p)!, req: releaseReqFor(req, p) } : {}) };
  }
  /** The chat model's tool call has no request of its own: the verdict of the request that STARTED the turn stands for it. */
  function whoForTurn(turn: Turn): ReleaseWho {
    const p = pairings.get(turn.owner);
    return { owner: turn.owner, pairingOrigin: p?.authOrigin ?? null, ...(p ? { pairing: releasePairingOf(p)!, req: { authOrigin: p.authOrigin, shipOrigin: opts.shipOrigin ?? SHIP_ORIGIN, ...(turn.relayProof ? { proven: turn.relayProof } : {}) } } : {}) };
  }

  function readBody(req: IncomingMessage, maxBody = MAX_BODY): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      let size = 0;
      let over = false;
      let chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (size > maxBody) {
          // 0.8.3: over the limit is ANSWERED, not dropped. A destroyed socket makes the page's fetch throw, and the page then cannot tell "too large" from "the bridge is not running".
          // So the rest of the body is read and thrown away (the answer is sent when it has ended, so the browser is done sending and can read it), and the answer is a 413.
          // Abuse stays cut: a body that goes on past MAX_BODY_DRAIN_FACTOR times the limit loses its connection, as before.
          over = true;
          chunks = [];
          if (size > maxBody * MAX_BODY_DRAIN_FACTOR) {
            reject(Object.assign(new Error(tooLargeText(maxBody)), { status: 413 }));
            req.destroy();
          }
          return;
        }
        chunks.push(c);
      });
      req.on("end", () => {
        if (over) return reject(Object.assign(new Error(tooLargeText(maxBody)), { status: 413 }));
        try {
          const text = Buffer.concat(chunks).toString("utf8");
          rawBodies.set(req, text); // the relay MAC covers the sha256 of exactly these bytes
          resolve(text ? JSON.parse(text) : {});
        } catch {
          reject(Object.assign(new Error("not json"), { status: 400 }));
        }
      });
      req.on("error", reject);
    });
  }

  /** True when the request carries a live secret that was issued to THIS origin. Using it slides its expiry. */
  const hasSecret = (req: IncomingMessage, origin: string | undefined) => {
    const s = req.headers["x-bridge-secret"];
    if (typeof s !== "string" || !s) return false;
    const hash = sha(s).toString("hex");
    const p = pairings.get(hash);
    if (!p) return false;
    const t = now();
    if (t - p.lastUsed > pairingTtlMs) {
      dropPairing(hash);
      savePairings();
      return false;
    }
    if (p.origin !== (origin ?? null)) return false;
    p.lastUsed = t;
    if (t - p.saved >= PERSIST_EVERY_MS) savePairings();
    return true;
  };

  function newPairing() {
    pairingCode = newPairingCode();
    pairFailures = 0;
    pairingIssuedAt = now();
    // The code is shown on the person's terminal screen only (the banner, or `--code`), never in a log: the service's output goes to a file.
    log("pairing code issued (not logged)");
  }
  /** The live code: an expired one is replaced first. */
  function liveCode(): string {
    if (now() - pairingIssuedAt > pairingCodeTtlMs) newPairing();
    return pairingCode;
  }

  /** What `request_setting` answers the agent. Never holds the nonce or the hash; those go to the app only. */
  function requestSettingFor(turn: Turn, args: unknown): { text: string; isError: boolean } {
    const ref = projectRefOf(turn);
    if (!grantBook || !ref || !turn.proj) return { text: "This turn cannot ask for a setting.", isError: true };
    if (idOf(turn.proj.path) !== turn.proj.id) return { text: "The project folder changed on disk, so this turn cannot ask for a setting.", isError: true };
    const r = grantBook.request(ref, args, turn.id);
    if (r.status === "refused") return { text: `Refused: ${r.reason}\nAllowed:\n${r.allowed.join("\n")}`, isError: true };
    return { text: "Pending the person's approval in the app. Stop this turn now and say what is blocked; the person approves in the app, and the next turn has it.", isError: false };
  }

  /** The kinds this turn may be offered right now: the settings kind when settings grants work here, the ship kind only while this computer's ship key passes the check. */
  function actionKindsNow(turn: Turn): string[] {
    const kinds: string[] = [];
    if (settingTurn(turn)) kinds.push(GRANT_KIND);
    if (actionBook && actionBook.canShip()) kinds.push(SHIP_BACKEND);
    if (signBook && signBook.offered()) kinds.push(BRIDGE_SIGN);
    return kinds;
  }
  /** What `request_action` answers: at once, `{ requestId, status: "pending" }`, or a refusal sentence. */
  function requestActionFor(turn: Turn, args: unknown): { text: string; isError: boolean } {
    const a = args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
    if (a.kind === GRANT_KIND) {
      // setting.grant is the 0.4.1 flow, unchanged: request_setting is its alias.
      if (!settingTurn(turn)) return { text: "This turn cannot ask for a setting.", isError: true };
      return requestSettingFor(turn, a.args);
    }
    if (!actionBook || !turn.proj) return { text: "This turn cannot ask for an action.", isError: true };
    const who = { projectId: turn.proj.name, sessionId: turn.id, ...whoForTurn(turn) };
    if (a.kind === BRIDGE_SIGN) {
      // The signing kind has its own book; a computer that cannot sign says the one sentence, exactly, and nothing else.
      const s = signBook ? signBook.request(a.args, who, turn.id) : { ok: false as const, reason: "this computer cannot sign; ask Kai" };
      if (!s.ok && "code" in s && s.code === "relay-repair-needed") repairAsked.set(turn.owner, now());
      if (!s.ok) return { text: s.reason === "this computer cannot sign; ask Kai" ? s.reason : `Refused: ${s.reason}${s.code ? ` (${s.code})` : ""}`, isError: true };
      return { text: JSON.stringify({ requestId: s.requestId, status: s.status }), isError: false };
    }
    const r = actionBook.request(a.kind, a.args, who, turn.id, actionKindsNow(turn));
    if (!r.ok && r.code === "relay-repair-needed") repairAsked.set(turn.owner, now());
    // The one sentence for a computer without a usable ship key, exactly, so nothing else is said about why (the local reason is in the log only).
    if (!r.ok) return { text: r.reason === CANNOT_SHIP ? CANNOT_SHIP : `Refused: ${r.reason}${r.code ? ` (${r.code})` : ""}`, isError: true };
    return { text: JSON.stringify({ requestId: r.requestId, status: r.status }), isError: false };
  }
  function actionStatusFor(turn: Turn, args: unknown): { text: string; isError: boolean } {
    const id = args && typeof args === "object" ? (args as Record<string, unknown>).requestId : undefined;
    if (signBook && signBook.has(id)) return { text: JSON.stringify(signBook.status(id, turn.owner)), isError: false };
    return { text: JSON.stringify(actionBook?.status(id, turn.owner) ?? { status: "unknown" }), isError: false };
  }

  // ---- MCP server (one per turn), spoken to by `claude` over HTTP on 127.0.0.1 ----------------------------------
  function mcpReply(turn: Turn, msg: McpMsg): unknown {
    const { id, method, params } = msg;
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
    const bad = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
    if (method === "initialize") {
      return ok({
        protocolVersion: params?.protocolVersion ?? "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "gilb", version: BRIDGE_VERSION },
      });
    }
    if (method === "ping") return ok({});
    // A research web turn lists exactly the bridge's two tools and answers only those two: nothing of the page's tools, no approval tool, nothing else the bridge serves.
    if (turn.web && method === "tools/list") {
      return ok({ tools: RESEARCH_HOP_TOOLS.map((t) => ({ name: t.name, description: t.description ?? "", inputSchema: t.inputSchema ?? { type: "object", properties: {} } })) });
    }
    if (turn.web && method === "tools/call") {
      const webName = params?.name;
      if (webName !== OPEN_PAGE_TOOL.name && webName !== SAVE_FINDINGS_TOOL.name) return Promise.resolve(bad(-32602, `Unknown tool ${String(webName)}`));
      return webToolCall(turn, turn.web, webName, params?.arguments).then((r) => ok({ content: [{ type: "text", text: r.text }], isError: r.isError }));
    }
    // Every code turn has the bridge's approval tool: a folder turn's WebFetch is asked in both approval settings, Windows files-only too (0.5.5).
    const askingTurn = turn.code || planWebTurn(turn);
    if (method === "tools/list") {
      return ok({
        tools: [
          ...turn.tools.filter((t: ToolSpec) => !(settingTurn(turn) && (t.name === REQUEST_SETTING_TOOL || t.name === RENDER_PDF_TOOL)) && !(actionTurn(turn) && ACTION_TOOL_NAMES.includes(t.name))).map((t: ToolSpec) => ({
            name: t.name,
            description: t.description ?? "",
            inputSchema: t.inputSchema ?? { type: "object", properties: {} },
          })),
          ...(askingTurn ? [{ name: APPROVE_TOOL, description: "Permission prompt tool: decides whether Claude Code may run a tool.", inputSchema: approveSchema }] : []),
          ...(settingTurn(turn) ? [{ name: REQUEST_SETTING_TOOL, description: requestSettingDescription, inputSchema: requestSettingSchema }] : []),
          // 0.5.2: offered exactly where request_setting is (a sandboxed code turn in a project), because the bridge prints the PDF outside the sandbox where Chrome cannot run.
          ...(settingTurn(turn) ? [{ name: RENDER_PDF_TOOL, description: renderPdfDescription, inputSchema: renderPdfSchema }] : []),
          ...(actionTurn(turn) && actionKindsNow(turn).length > 0 ? [{ name: REQUEST_ACTION_TOOL, description: requestActionDescription(actionKindsNow(turn)), inputSchema: requestActionSchema(actionKindsNow(turn)) }, { name: ACTION_STATUS_TOOL, description: "The state and, at the end, the result of an action you asked for.", inputSchema: actionStatusSchema }] : []),
        ],
      });
    }
    if (method === "tools/call") {
      const name = params?.name;
      // The bridge answers this one itself: never relayed to the page, never counted against the tool budget.
      // 0.5.2: ALWAYS a valid answer (see approveAnswer): Claude Code reads anything else as "Permission prompt tool returned an invalid result".
      if (name === APPROVE_TOOL && (askingTurn || !turn.tools.some((t: ToolSpec) => t.name === APPROVE_TOOL))) {
        return approveAnswer(turn, askingTurn, (params?.arguments ?? {}) as Record<string, unknown>).then((d) => ok({ content: [{ type: "text", text: JSON.stringify(d) }] }));
      }
      // The bridge makes the PDF itself, outside the sandbox: never relayed to the page. One at a time per turn, and it counts against the turn's tool budget.
      if (name === RENDER_PDF_TOOL && settingTurn(turn)) {
        return renderPdfFor(turn, params?.arguments).then((r) => ok({ content: [{ type: "text", text: r.text }], isError: r.isError }));
      }
      // Also answered by the bridge itself. It can only ASK: it saves one pending request and never touches a grant.
      if (name === REQUEST_SETTING_TOOL && settingTurn(turn)) {
        const text = requestSettingFor(turn, params?.arguments);
        return Promise.resolve(ok({ content: [{ type: "text", text: text.text }], isError: text.isError }));
      }
      // The action tools: the bridge answers them itself. The project and the session come from THIS turn, never from the arguments.
      if (actionTurn(turn) && (name === REQUEST_ACTION_TOOL || name === ACTION_STATUS_TOOL)) {
        const text = name === REQUEST_ACTION_TOOL ? requestActionFor(turn, params?.arguments) : actionStatusFor(turn, params?.arguments);
        return Promise.resolve(ok({ content: [{ type: "text", text: text.text }], isError: text.isError }));
      }
      if (!turn.tools.some((t: ToolSpec) => t.name === name)) return Promise.resolve(bad(-32602, `Unknown tool ${name}`));
      // The research brief: the bridge checks it, the person is shown exactly what would leave and says yes, and only then is the call relayed (marked, so a web turn may open for it).
      if (name === RESEARCH_TOOL_NAME) {
        return researchGate(turn, params?.arguments).then((gate) => {
          if ("error" in gate) return ok({ content: [{ type: "text", text: gate.error }], isError: true });
          noteActivity(turn, cap(String(name)), true);
          return relayToolCall(turn, RESEARCH_TOOL_NAME, JSON.stringify(gate.brief), id, true).then(
            (r) => ok({ content: [{ type: "text", text: r.text }], isError: r.isError }),
            (e: unknown) => ok({ content: [{ type: "text", text: String((e as ErrLike)?.message ?? e) }], isError: true }),
          );
        });
      }
      noteActivity(turn, cap(String(name)), true);
      return relayToolCall(turn, String(name), JSON.stringify(params?.arguments ?? {}), id).then(
        (r) => ok({ content: [{ type: "text", text: r.text }], isError: r.isError }),
        (e: unknown) => ok({ content: [{ type: "text", text: String((e as ErrLike)?.message ?? e) }], isError: true }),
      );
    }
    return bad(-32601, `Method not found: ${method}`);
  }

  /**
   * Stops the nested turn that is answering the pending call `callId`, if one can be picked out.
   * A nested turn that named this call is that one. An older page that sent no id is stopped only when it is the only
   * such hand-off still running, and only when this call is itself a hand-off. Anything else is left running.
   */
  function stopHandoffFor(turn: Turn, callId: string) {
    const stop = (h: Turn) => {
      h.closed = true;
      void stopChild(h.child);
      turn.handoffs.delete(h);
    };
    for (const h of turn.handoffs) {
      if (h.parentCallId === callId) {
        stop(h);
        return;
      }
    }
    const p = turn.pending.get(callId);
    if (!p || !HAND_OFF_TOOLS.has(p.name)) return;
    const unnamed = [...turn.handoffs].filter((h) => h.parentCallId === "");
    if (unnamed.length === 1) stop(unnamed[0]!);
  }

  /**
   * The CLI abandoned (or its process ended with) a pending call. Settle it; if it was the call that a hand-off runs for,
   * stop that nested claude; and tell the page so it stops working on it.
   */
  function cancelCall(turn: Turn, id: string) {
    const p = turn.pending.get(id);
    if (!p) return;
    stopHandoffFor(turn, id);
    turn.pending.delete(id);
    turn.cancelled.add(id);
    if (turn.cancelled.size > MAX_CANCELLED_KEPT) turn.cancelled.delete(turn.cancelled.values().next().value as string);
    p.resolve({ text: "This call was cancelled.", isError: true });
    turn.send("tool_cancelled", { type: "tool_cancelled", id });
  }

  /** The person's turn. A hand-off reaches it through `parent`; `parent === null` is that turn. */
  function personTurn(turn: Turn): Turn {
    let t = turn;
    while (t.parent) t = t.parent;
    return t;
  }

  /**
   * Does this path land inside the folder? It is resolved the way the OS does: segment by segment from the folder (or from the root for an
   * absolute path), and every existing segment is resolved through symlinks before the next one is applied, so `link/..` is the parent of the
   * link's target. A symlink that cannot be resolved (dangling) anywhere on the way counts as outside. A path that starts with `~` is a
   * home-relative path (Claude Code expands it) and is outside; so is one that starts with `$` (a variable no tool expands, but never a path to trust).
   */
  function insideWorkspace(p: string, root0?: string): boolean {
    if (!workspace || typeof p !== "string" || !p || p.includes("\0") || p.startsWith("~") || p.startsWith("$")) return false;
    // Resolved physically as written, and physically again after a plain lexical normalisation (a tool may drop "x/.." before it looks at the disk),
    // and the lexical result must itself be inside.
    const base = root0 ?? workspace.path;
    const lexical = path.resolve(base, p);
    return physicallyInside(p, base) && physicallyInside(lexical, base) && within(lexical, base);
  }
  function physicallyInside(p: string, base?: string): boolean {
    if (!workspace) return false;
    // An absolute path starts at its root ("/" or "C:\\"); the root is not a segment to walk.
    const root = path.isAbsolute(p) ? path.parse(p).root : "";
    let cur = root || (base ?? workspace.path);
    let exists = true;
    for (const seg of p.slice(root.length).split(/[\\/]+/)) {
      if (seg === "" || seg === ".") continue;
      if (seg === "..") {
        cur = path.dirname(cur);
        continue;
      }
      cur = path.join(cur, seg);
      if (!exists) continue; // below something that is not there yet: nothing further down exists either
      let st: fs.Stats;
      try {
        st = fs.lstatSync(cur);
      } catch (e) {
        if ((e as ErrLike).code === "ENOENT") {
          exists = false;
          continue;
        }
        return false;
      }
      if (st.isSymbolicLink()) {
        try {
          cur = realPath(cur);
        } catch {
          return false; // a link to nowhere
        }
      }
    }
    return within(cur, base);
  }
  /** Is `p` the code folder or below it? Compared as text: NFC-normalised, and case-insensitively on macOS and Windows. Nothing is rewritten. */
  function within(p: string, base?: string): boolean {
    if (!workspace) return false;
    const pp = opts.pathPlatform ?? platform;
    const ci = pp === "darwin" || pp === "win32";
    const norm = (x: string) => (ci ? x.normalize("NFC").toLowerCase() : x.normalize("NFC"));
    const root = norm(base ?? workspace.path).replace(/[\\/]+$/, "");
    const c = norm(p);
    return c === root || c.startsWith(root + path.sep) || c.startsWith(`${root}/`);
  }

  // ---- the research hand-off (Agents.Internet B2) ----------------------------------------------------------------
  const BRIEF_NOTICE = "Only this text leaves for the web. Check that nothing private is in it.";
  /**
   * The brief gate for a top-level chat turn's ask_agent_research call. Returns the checked brief (what the person saw is exactly what is relayed), or the sentence the model gets.
   * Refused: research is off, a code turn, a nested turn, a live turn; a brief that is not one (parseBriefArgs); a brief the pairing's copy guard refuses; a text that cannot be shown whole
   * (hidden characters, over a cap: it is never cut); a person who says no or does not answer. The person is asked with scope "once" only.
   */
  async function researchGate(turn: Turn, args: unknown): Promise<{ brief: ResearchBrief } | { error: string }> {
    if (researchOff || turn.code || turn.parent || turn.live) return { error: RESEARCH_NOT_AVAILABLE };
    const parsed = parseBriefArgs(args);
    if ("error" in parsed) return { error: parsed.error };
    const brief = parsed.brief;
    const verdict = guardFor(turn.owner).check(brief);
    if (!verdict.ok) return { error: verdict.message };
    const items = [brief.question, brief.purpose, ...(brief.mustHave ?? []), ...(brief.mustAvoid ?? [])];
    if (items.some(hasHidden)) return { error: HIDDEN_MSG };
    const shown = (x: string) => showText(escapeNonAscii(x));
    // The brief is the action itself, so it is the summary (shown whole, folded, up to the 200000 limit); `detail` is the model's own description (200 at most, dropped by the page client over that) and there is none here.
    const summary = [
      `Search the web for: ${shown(brief.question)}`,
      `Purpose: ${shown(brief.purpose)}`,
      ...(brief.mustHave && brief.mustHave.length > 0 ? [`Must have: ${brief.mustHave.map(shown).join("; ")}`] : []),
      ...(brief.mustAvoid && brief.mustAvoid.length > 0 ? [`Must avoid: ${brief.mustAvoid.map(shown).join("; ")}`] : []),
    ].join("\n");
    if (summary.length > APPROVAL_COMMAND_MAX || BRIEF_NOTICE.length > NOTICE_MAX) return { error: TOO_LONG_REQUEST };
    const a = await askPerson(turn, RESEARCH_TOOL_NAME, summary, "", BRIEF_NOTICE, ["once"]);
    if (!a.allow) return { error: RESEARCH_DECLINED };
    return { brief };
  }

  /** open_page waits at most this long for a search result to arrive (the connector's 3000 ms; open_page's own wait is the same value). */
  function webAddressWaiter(web: WebRun, waitMs: number): (raw: string) => Promise<readonly string[] | null> {
    // Ends a little before openPage's own wait, so the answer is the list and not openPage's own "no list" (the connector's rule, with memory instead of a file).
    const waitFor = Math.max(0, waitMs - 250);
    return (raw) => new Promise((resolve) => {
      const listed = () => web.addresses.some((a) => sameSearchAddress(a, raw));
      if (listed()) return resolve([...web.addresses]);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        if (timer !== undefined) clearTimeout(timer);
        web.waiters.delete(wake);
        resolve(web.addresses.length > 0 ? [...web.addresses] : null);
      };
      const wake = () => { if (listed()) finish(); };
      web.waiters.add(wake);
      timer = setTimeout(finish, waitFor);
    });
  }

  /** The two tools the bridge serves on a web turn's MCP server. Each call counts against the turn's tool budget and is shown as activity. */
  async function webToolCall(turn: Turn, web: WebRun, name: string, args: unknown): Promise<ToolResult> {
    if (turn.closed) return { text: "The turn ended.", isError: true };
    if (!spendToolCall(turn)) return { text: BUDGET_MSG, isError: true };
    if (name === OPEN_PAGE_TOOL.name) {
      const url = isRec(args) && Object.keys(args).every((k) => k === "url") && typeof args.url === "string" ? args.url : undefined;
      if (url === undefined) return { text: "open_page takes only url.", isError: true };
      const view = webFetchView({ url });
      const summary = "deny" in view ? "open_page" : webActivity(view);
      noteActivity(turn, cap(summary), false);
      turn.send("activity", { tool: "open_page", summary });
      const waitMs = opts.researchDeps?.allowedWaitMs ?? 3000;
      const deps: OpenPageDeps = { ...(opts.researchDeps ?? {}), allowedWaitMs: waitMs, allowed: webAddressWaiter(web, waitMs) };
      const page = await openPageInRun(url, web.store, deps);
      if (!page.ok) return { text: page.error, isError: true };
      return { text: [page.address, `Date read: ${page.dateRead}`, ...(page.truncated ? ["(truncated)"] : []), "", page.text].join("\n"), isError: false };
    }
    const checked = checkFindings(args, web.store);
    if ("error" in checked) {
      noteActivity(turn, "save_findings", false);
      turn.send("activity", { tool: "save_findings", summary: "0 findings" });
      return { text: checked.error, isError: true };
    }
    web.slot.save(checked);
    const n = checked.findings.length;
    const summary = `${n} ${n === 1 ? "finding" : "findings"}`;
    noteActivity(turn, summary, false);
    turn.send("activity", { tool: "save_findings", summary });
    return { text: saveFindingsReply(checked), isError: false };
  }

  /** Puts one question to the person and waits. Resolves true only when the person allowed it. */
  function askPerson(turn: Turn, tool: string, summary: string, detail = "", notice = "", scopes: WebScope[] | null = null): Promise<{ allow: boolean; message: string; scope: WebScope }> {
    return new Promise((resolve) => {
      const id = crypto.randomBytes(8).toString("hex");
      let timer: ReturnType<typeof setTimeout> | undefined;
      const entry = {
        answered: false,
        settle: (allow: boolean, message = "The person declined.", scope: WebScope = "once") => {
          if (entry.answered) return;
          entry.answered = true;
          if (timer !== undefined) clearTimeout(timer);
          const sc: WebScope = allow && scopes?.includes(scope) ? scope : "once"; // a deny has no reach; neither has a scope the question did not offer
          turn.send("approval_done", { id, allow, ...(scopes ? { scope: sc } : {}) });
          resolve({ allow, message, scope: sc });
        },
      };
      turn.approvals.set(id, entry);
      timer = setTimeout(() => entry.settle(false, "The person did not answer."), approvalWaitMs);
      turn.send("approval_request", { id, tool, summary, ...(detail ? { detail } : {}), ...(notice ? { notice } : {}), ...(scopes ? { scopes } : {}) });
    });
  }

  /**
   * Approval text is never cut: a run of whitespace is one space.
   * The app shows a long request folded; the person can open the whole text, and approving approves all of it.
   * The ceiling is the relay's practical size: a text over it is not asked about at all.
   */
  const APPROVAL_COMMAND_MAX = 200_000;
  const APPROVAL_PATH_MAX = 1000;
  /** Any character that could hide part of a question: C0/C1 controls (but not TAB, LF, CR), Unicode format characters (bidi, zero-width, soft hyphen, BOM ...) and blank fillers. */
  const HIDDEN_CHARS = /[\p{Cc}\p{Cf}\u115F\u1160\u3164\uFFA0\u2800\u180E]/u;
  // Also: after NFC, a combining mark that stays (strike-through, stacked marks, ...) hides or alters what is read. Ordinary accented letters compose to one character and pass.
  const hasHidden = (x: string) => HIDDEN_CHARS.test(x.replace(/[\t\n\r]/g, "")) || /\p{M}/u.test(x.normalize("NFC"));
  const HAS_BREAK = /[\n\r\u2028\u2029]/;
  const HIDDEN_MSG = "The request contains hidden or control characters, so it cannot be shown for approval; ask for it without them.";
  /** Text shown to the person: every line break (LF, CRLF, CR, U+2028, U+2029) is one " ⏎ " marker; runs of spaces, tabs and other space separators are one space. */
  /** Commands, URLs and queries: every non-ASCII character is shown as <U+XXXX> (a typed ⏎ included, so it cannot fake a line break marker). U+2028 and U+2029 are left for showText, which marks them as line breaks. */
  const escapeNonAscii = (x: string) => x.replace(/[^\x00-\x7F]/gu, (c) => { const cp = c.codePointAt(0)!; return cp === 0x2028 || cp === 0x2029 ? c : `<U+${cp.toString(16).toUpperCase().padStart(4, "0")}>`; });
  const showCommand = (x: string) => showText(escapeNonAscii(x));
  /** The first detail line of a question about a path with non-ASCII characters: each distinct code point once, in order of first appearance (20 at most, then "…"). "" when the path is plain ASCII. */
  const nonAsciiNote = (texts: string[]): string => {
    const seen: string[] = [];
    for (const t of texts) for (const c of t) {
      const cp = c.codePointAt(0)!;
      if (cp > 0x7f) {
        const u = `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
        if (!seen.includes(u)) seen.push(u);
      }
    }
    return seen.length === 0 ? "" : `Path contains non-ASCII characters: ${seen.slice(0, 20).join(" ")}${seen.length > 20 ? " …" : ""}`;
  };
  /** The model's description: the only thing `detail` ever holds (capped at 200). The bridge's own lines go in `notice`, a separate field the page can show apart. */
  const descOf = (desc: string) => {
    // From the raw text, non-ASCII as <U+XXXX>; cut by code point and never inside an escape (an escape that does not fit is left out whole).
    const shown = showCommand(desc);
    if (shown.length <= 200) return shown;
    const parts = shown.match(/<U\+[0-9A-F]{4,6}>|[\s\S]/gu) ?? [];
    let out = "";
    for (const p of parts) {
      if (out.length + p.length > 199) break;
      out += p;
    }
    return `${out}…`;
  };
  const NOTICE_MAX = 400;
  const HOST_LINE_MAX = 300;
  const TOO_LONG_ADDRESS = "The address is too long to show for approval; ask for it without that.";
  /** Tools whose fields are not paths: no path note. Every other tool (MultiEdit, MCP tools ...) gets it for file_path, notebook_path and path. */
  const NOT_PATH_TOOLS = new Set(["Bash", "WebFetch", "WebSearch"]);
  const PATH_KEYS = new Set(["file_path", "notebook_path", "path"]);
  /** A copy of the input with every string escaped as a command is (<U+XXXX>), except the values of path keys at the TOP level (the only ones pathNote covers), which keep their characters. Nested path keys are escaped like any other string. */
  const escapeInput = (root: unknown): unknown => {
    // Iterative, so depth cannot overflow the stack. No prototype on a copied object: an own "__proto__" key is a plain key, so JSON.stringify shows it.
    const copy = (v: unknown): unknown => {
      if (typeof v === "string") return escapeNonAscii(v); // from the raw text, never the NFC form (U+212A must show as <U+212A>, not "K")
      if (Array.isArray(v)) return new Array<unknown>(v.length);
      if (v && typeof v === "object") return Object.create(null);
      return v;
    };
    const out = copy(root);
    const work: { src: unknown; dst: unknown; top: boolean }[] = [{ src: root, dst: out, top: true }];
    while (work.length > 0) {
      const { src, dst, top } = work.pop()!;
      if (Array.isArray(src)) {
        const d = dst as unknown[];
        for (let i = 0; i < src.length; i++) {
          d[i] = copy(src[i]);
          if (d[i] !== src[i] && typeof src[i] === "object" && src[i] !== null) work.push({ src: src[i], dst: d[i], top: false });
        }
      } else if (src && typeof src === "object") {
        const d = dst as Record<string, unknown>;
        for (const [k, x] of Object.entries(src as Record<string, unknown>)) {
          const ek = escapeNonAscii(k);
          if (top && PATH_KEYS.has(k) && typeof x === "string") d[ek] = x;
          else {
            d[ek] = copy(x);
            if (x && typeof x === "object") work.push({ src: x, dst: d[ek], top: false });
          }
        }
      }
    }
    return out;
  };
  const TOOL_NAME_OK = /^[A-Za-z0-9_-]{1,128}$/;
  const BAD_TOOL_MSG = "The tool name is not valid.";
  const RESERVED_MSG = "The request holds a reserved key (__proto__); ask for it without that.";
  const CTOR_NOTICE = "Request holds a field named constructor/prototype.";
  const LOOKALIKE_MSG = "Two fields in the request look the same; ask for it without that.";
  /** What is wrong with the input's keys: `deny` is a message when it holds "__proto__" at any depth, or two keys of one object that show as the same text; `ctor` is true when some key is "constructor" or "prototype" (asked about, with a notice). Iterative, so depth cannot overflow the stack. */
  const inputKeyProblem = (root: unknown): { deny: string; ctor: boolean } => {
    const stack: unknown[] = [root];
    let dup = "";
    let ctor = false;
    while (stack.length > 0) {
      const v = stack.pop();
      if (Array.isArray(v)) {
        for (const x of v) stack.push(x);
      } else if (v && typeof v === "object") {
        const seen = new Set<string>();
        for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
          if (k === "__proto__") return { deny: RESERVED_MSG, ctor };
          if (k === "constructor" || k === "prototype") ctor = true;
          const e = showText(JSON.stringify(escapeNonAscii(k))); // exactly the text the card shows for this key
          if (seen.has(e)) dup = LOOKALIKE_MSG;
          seen.add(e);
          stack.push(x);
        }
      }
    }
    return { deny: dup, ctor };
  };
  const pathNote = (tool: string, input: Record<string, unknown>) => (!NOT_PATH_TOOLS.has(tool) ? nonAsciiNote(["file_path", "notebook_path", "path"].map((k) => input[k]).filter((v): v is string => typeof v === "string")) : "");
  const ONLY_HTTP_MSG = "Only http and https addresses can be fetched.";
  const USERINFO_MSG = "The address hides its real host (user@host form); ask for it without that.";
  const showText = (x: string) => x.split(/\r\n|[\n\r\u2028\u2029]/).join(" ⏎ ").replace(/[ \t\p{Zs}]+/gu, " ").trim();
  const TOO_LONG_COMMAND = "The command is too long to show for approval; ask for it in smaller steps.";
  const TOO_LONG_PATH = "The path is too long to show for approval.";
  const TOO_LONG_REQUEST = "The request is too long to show for approval; ask for it in smaller steps.";

  /** Is this host the person's own computer or local network? `host` is the URL parser's hostname (IPv4 forms already decoded to dotted decimal). */
  const v4Local = (a: number, b: number) => a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  const isOwnNetworkHost = (hostname: string): boolean => {
    let h = hostname.toLowerCase().replace(/\.$/, "");
    if (h.startsWith("[") && h.endsWith("]")) {
      h = h.slice(1, -1);
      const sides = h.split("::");
      if (sides.length > 2) return true;
      const parse = (x: string) => (x === "" ? [] : x.split(":"));
      let l = parse(sides[0]!);
      let r = sides.length === 2 ? parse(sides[1]!) : [];
      const exp = (g: string[]) => g.flatMap((x) => (x.includes(".") ? (() => { const q = x.split(".").map(Number); return [((q[0]! << 8) | q[1]!).toString(16), ((q[2]! << 8) | q[3]!).toString(16)]; })() : [x]));
      l = exp(l);
      r = exp(r);
      if (sides.length === 1 && l.length !== 8) return true;
      if (l.length + r.length > 8) return true;
      const g = [...l, ...Array(8 - l.length - r.length).fill("0"), ...r].map((x) => parseInt(x, 16));
      if (g.some((x) => !Number.isFinite(x))) return true;
      if (g.every((x) => x === 0) || (g.slice(0, 7).every((x) => x === 0) && g[7] === 1)) return true; // :: and ::1
      if ((g[0]! & 0xffc0) === 0xfe80 || (g[0]! & 0xffc0) === 0xfec0 || (g[0]! & 0xfe00) === 0xfc00 || (g[0]! & 0xff00) === 0xff00) return true; // link-local, site-local, fc00::/7, multicast
      const embedded = (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && (g[5] === 0xffff || g[5] === 0)) || (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0);
      if (embedded && v4Local(g[6]! >> 8, g[6]! & 255)) return true; // IPv4-mapped / compatible / NAT64
      return false;
    }
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    if (m) return v4Local(Number(m[1]), Number(m[2]));
    if (!h.includes(".")) return true; // single label (a name on this network)
    return /\.(local|localhost|internal|lan|localdomain|intranet|home\.arpa)$/.test(h);
  };
  /** An IP written in a form other than plain dotted decimal (a bare decimal, octal or hex number): asked once, like a local host, so a look-alike cannot slip past. */
  const oddIpForm = (rawUrl: string, hostname: string): boolean => {
    const raw = /^[A-Za-z][A-Za-z0-9+.-]*:[\\/]*([^\\/?#]*)/.exec(rawUrl)?.[1]?.replace(/:\d*$/, "") ?? "";
    return /^\d+\.\d+\.\d+\.\d+$/.test(hostname) && raw.toLowerCase() !== hostname;
  };
  const LOCAL_NOTICE = " \u2014 this computer or your local network";
  /** The WebFetch display, shared by every mode: the URL shown (non-ASCII as <U+XXXX>) with a `Host:` notice, or a denial message. */
  const webFetchView = (input: Record<string, unknown>): { deny: string } | { summary: string; notice: string; local: boolean; origin: string; rest: string } => {
    const t = typeof input.url === "string" ? input.url : "";
    if (hasHidden(t)) return { deny: HIDDEN_MSG };
    const summary = showCommand(t) || "WebFetch";
    let host: string;
    try {
      const u = new URL(t);
      if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return { deny: ONLY_HTTP_MSG };
      if (u.username || u.password) return { deny: USERINFO_MSG };
      host = u.hostname;
    } catch {
      return { deny: ONLY_HTTP_MSG }; // does not parse: nothing to ask about
    }
    const line = `Host: ${host}`;
    if (line.length > HOST_LINE_MAX) return { deny: TOO_LONG_ADDRESS };
    if (summary.length > APPROVAL_COMMAND_MAX) return { deny: TOO_LONG_REQUEST };
    const local = isOwnNetworkHost(host) || oddIpForm(t, host);
    const u2 = new URL(t);
    return { summary, notice: local ? `${line}${LOCAL_NOTICE}` : line, local, origin: `${u2.protocol}//${u2.host}`, rest: escapeNonAscii(u2.pathname + u2.search + u2.hash) };
  };
  /** The `activity` text of a web call: the URL as shown; over the cap, the scheme and host stay whole and the rest is cut. */
  const webActivity = (view: { summary: string; origin: string; rest: string }): string => (view.summary.length <= SUMMARY_CAP ? view.summary : `${view.origin}${cap(view.rest, Math.max(SUMMARY_CAP - view.origin.length, 2))}`);
  /** One more tool call against the turn's budget. False (and the page told, once) when it is spent. */
  function spendToolCall(turn: Turn): boolean {
    turn.root.calls += 1;
    if (turn.root.calls <= maxToolCalls) return true;
    const root = personTurn(turn);
    if (!root.budgetSpent) {
      root.budgetSpent = true;
      root.send("budget_spent", { type: "budget_spent", maxToolCalls });
    }
    return false;
  }
  const BUDGET_MSG = "This turn has used all its tool rounds. Tell the person what you did, and stop.";

  /** Tools of Claude Code that touch no place by themselves (subagents and todo lists): they run unasked in a sandboxed computer turn; their own file and shell calls come here like any other. */
  const SANDBOX_FREE_TOOLS = new Set(["TodoWrite", "BashOutput", "KillShell", "KillBash", "ExitPlanMode", "EnterPlanMode", "Task", "Agent", "TaskOutput", "TaskStop", "Skill", "SlashCommand", "ToolSearch"]);
  /**
   * 0.3.13, computer mode with the OS sandbox (approval `session`): what `bridge_approve` answers WITHOUT asking the person.
   * A file tool is allowed unless a path it names is a protected place (read through `~`, `$HOME`, `..` and every link); a command is allowed
   * (the sandbox, not this text, is what locks the protected places) unless it is on the short asked list; null = ask the person like each-write does.
   */
  function sandboxDecision(turn: Turn, tool: string, input: Record<string, unknown>): Record<string, unknown> | null {
    const deny = (message: string) => ({ behavior: "deny", message });
    const allow = () => ({ behavior: "allow", updatedInput: input });
    const po = protectOpts(turn);
    const expand = (raw: string) => (raw === "~" || raw.startsWith("~/") ? path.join(home, raw.slice(1)) : /^\$(?:\{HOME\}|HOME)(?=\/|$)/.test(raw) ? path.join(home, raw.replace(/^\$(?:\{HOME\}|HOME)/, "")) : raw);
    let root = po.base;
    for (const k of ["file_path", "notebook_path", "path"]) {
      const v = input[k];
      if (v === undefined) continue;
      if (typeof v !== "string" || v === "") return deny("The path is not valid.");
      const hit = protectedHit(v, po);
      if (hit) return deny(`This place is protected: ${hit}.`);
      if (k === "path" && (tool === "Glob" || tool === "Grep")) root = path.resolve(po.base, expand(v));
    }
    if (tool === "Edit" || tool === "Write" || tool === "MultiEdit" || tool === "NotebookEdit") {
      for (const k of ["file_path", "notebook_path", "path"]) {
        const v = input[k];
        if (typeof v !== "string") continue;
        const why = writeBlock(v, po, writableAreas(home, workspace?.path ?? home, sandboxTmpDirs()), writeOnlyPlaces(home));
        if (why) return deny(why);
      }
    }
    if (tool === "Glob") {
      if (typeof input.pattern !== "string") return deny("The pattern is not valid.");
      const hit = globHitsProtected(input.pattern, { ...po, base: root });
      if (hit) return deny(`This place is protected: ${hit}.`);
    }
    if (tool === "Bash") {
      if (input.dangerouslyDisableSandbox === true) return deny("Commands run only inside the sandbox on this computer.");
      return askedCommand(typeof input.command === "string" ? input.command : "") ? null : allow();
    }
    if (tool === "Read" || tool === "Edit" || tool === "Write" || tool === "MultiEdit" || tool === "NotebookEdit" || tool === "Glob" || tool === "Grep") return allow();
    if (SANDBOX_FREE_TOOLS.has(tool)) return allow();
    return null;
  }

  /**
   * What `bridge_approve` ANSWERS, always in the one shape Claude Code accepts: {"behavior":"allow","updatedInput":<object>} or {"behavior":"deny","message":<non-empty string>}.
   * WHY: before 0.5.2 a throw inside decideApproval left the HTTP request without a result, and a turn the bridge does not ask for approvals in answered an MCP error.
   * Claude Code shows both as "Permission prompt tool returned an invalid result", which tells the agent nothing. No allow or deny DECISION changes here: only what
   * used to be no answer becomes a deny that says where to write.
   */
  async function approveAnswer(turn: Turn, asking: boolean, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const deny = (message: string) => ({ behavior: "deny", message });
    if (!asking) return deny("The bridge does not ask for approvals in this turn. Write inside the project folder instead.");
    // A turn that has ended cannot be answered by a person any more; without this the question would wait the whole approval time.
    if (turn.closed) return deny("This turn has ended. Write inside the project folder instead.");
    try {
      return validApproval(await decideApproval(turn, args));
    } catch (e) {
      const why = String((e as ErrLike)?.message ?? e).replace(/\s+/g, " ").slice(0, 100);
      try { log(`bridge_approve: decideApproval failed (${why}); answered a deny`); } catch { /* a log that fails must not take the answer with it */ }
      return deny(`The bridge could not decide this request: ${why || "an internal error"}. Write inside the project folder instead.`);
    }
  }

  /** What `bridge_approve` answers to Claude Code: {"behavior":"allow","updatedInput":...} or {"behavior":"deny","message":...}. */
  async function decideApproval(turn: Turn, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (opts.logApproveArgs) log(`bridge_approve raw arguments: ${JSON.stringify(args)}`);
    const tool = typeof args.tool_name === "string" ? args.tool_name : "";
    const input = args.input && typeof args.input === "object" ? (args.input as Record<string, unknown>) : {};
    const deny = (message: string) => ({ behavior: "deny", message });
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const scope = turn.proj?.path ?? workspace?.path ?? "";
    if (!TOOL_NAME_OK.test(tool)) return deny(BAD_TOOL_MSG);
    const keyProblem = inputKeyProblem(input);
    if (keyProblem.deny) return deny(keyProblem.deny);
    // 0.5.9: starting one of this turn's helper agents (coder, writer, reader) changes nothing by itself; each write, command and page it then asks for is decided like any other
    // (a plan turn too). No other agent type may start, and the `model` the main model names is dropped: the person's choice, in --agents, is the only one.
    if (hasHelpers(turn.helpers) && SUBAGENT_TOOL_NAMES.includes(tool)) {
      const names = helperAgentNames(turn.helpers);
      if (typeof input.subagent_type !== "string" || !names.includes(input.subagent_type)) return deny(`Only these agents may be started in this turn: ${names.join(", ")}.`);
      const { model: _dropped, ...rest } = input;
      return { behavior: "allow", updatedInput: rest };
    }
    // 0.5.8: a plan turn has the two web tools and nothing else; whatever else Claude Code asks about is refused, never put to the person.
    if (!turn.code && tool !== "WebSearch" && tool !== "WebFetch") return deny("Only web search and reading pages are allowed in this turn.");
    const sandboxed = sandboxedTurn(turn);
    if (sandboxed && tool !== "WebFetch" && tool !== "WebSearch") {
      const d = sandboxDecision(turn, tool, input);
      if (d) return d;
    }
    if (turn.computer && !(sandboxed && (tool === "WebFetch" || tool === "WebSearch"))) {
      // Computer mode (each-write, Windows, and what the sandbox leaves to the person): every request is asked of the person, no automatic allow or deny by path.
      let summary: string;
      let detail = "";
      let notice = "";
      // 0.3.17: a protected place or a credential place is refused outright here too (Windows, each-write); the person is not asked.
      if (tool !== "Bash") {
        const po = protectOpts(turn);
        for (const k of ["file_path", "notebook_path", "path"]) {
          const v = input[k];
          if (typeof v !== "string" || v === "") continue;
          const hit = protectedHit(v, po);
          if (hit) return deny(`This place is protected: ${hit}.`);
        }
      }
      // A path is shown exactly: a line break or a hidden character in any path field is a denial; so is a path over the limit.
      for (const k of ["file_path", "notebook_path", "path"]) {
        const v = input[k];
        if (typeof v === "string") {
          if (hasHidden(v) || HAS_BREAK.test(v)) return deny(HIDDEN_MSG);
          if (v.length > APPROVAL_PATH_MAX) return deny(TOO_LONG_PATH);
        }
      }
      if (hasHidden(tool) || hasHidden(str(input.description))) return deny(HIDDEN_MSG);
      if (tool === "Bash") {
        const c = str(input.command);
        if (hasHidden(c)) return deny(HIDDEN_MSG);
        summary = showCommand(c) || "Bash";
        if (summary.length > APPROVAL_COMMAND_MAX) return deny(TOO_LONG_COMMAND);
        detail = descOf(str(input.description));
      } else if (tool === "Read" || tool === "Edit" || tool === "Write" || tool === "NotebookEdit") {
        const p = (tool === "NotebookEdit" ? str(input.notebook_path) : "") || str(input.file_path) || str(input.notebook_path) || str(input.path);
        // "~" and "$" paths are shown exactly as given (never resolved against the folder); absolute as given; other relative ones resolved against the start folder.
        summary = p ? (p.startsWith("~") || p.startsWith("$") || path.isAbsolute(p) ? p : path.resolve(scope || "/", p)) : tool;
        if (summary.length > APPROVAL_PATH_MAX) return deny(TOO_LONG_PATH);
      } else if (tool === "WebFetch" || tool === "WebSearch") {
        const t = str(tool === "WebFetch" ? input.url : input.query);
        if (hasHidden(t)) return deny(HIDDEN_MSG);
        summary = showCommand(t) || tool;
        if (tool === "WebFetch") {
          let host: string;
          try {
            const u = new URL(t);
            if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return deny(ONLY_HTTP_MSG);
            if (u.username || u.password) return deny(USERINFO_MSG);
            host = u.hostname;
          } catch {
            return deny(ONLY_HTTP_MSG); // does not parse: nothing to ask about
          }
          const line = `Host: ${host}`;
          if (line.length > HOST_LINE_MAX) return deny(TOO_LONG_ADDRESS);
          notice = line;
        }
      } else {
        let j: string;
        let ej: string;
        try {
          j = JSON.stringify(input);
          ej = JSON.stringify(escapeInput(input));
        } catch {
          return deny(TOO_LONG_REQUEST); // cannot be printed: never fall back to the raw text
        }
        if (hasHidden(j)) return deny(HIDDEN_MSG);
        summary = showText(`${escapeNonAscii(tool || "tool")} ${ej}`);
      }
      if (summary.length > APPROVAL_COMMAND_MAX) return deny(TOO_LONG_REQUEST);
      const note = pathNote(tool, input);
      if (note) notice = notice ? `${notice}\n${note}` : note;
      if (keyProblem.ctor) notice = notice ? `${notice}\n${CTOR_NOTICE}` : CTOR_NOTICE;
      if (notice.length > NOTICE_MAX) return deny(TOO_LONG_ADDRESS);
      const a = await askPerson(turn, tool, summary, detail, notice);
      return a.allow ? { behavior: "allow", updatedInput: input } : deny(a.message);
    }
    // Folder mode on the web (0.3.12): a search is free; a page is always asked, once or for the rest of this turn.
    if (tool === "WebSearch") {
      if (!spendToolCall(turn)) return deny(BUDGET_MSG);
      const q = showCommand(str(input.query));
      noteActivity(turn, cap(q || tool), false);
      turn.send("activity", { tool, summary: cap(q || tool) });
      return { behavior: "allow", updatedInput: input };
    }
    if (tool === "WebFetch") {
      if (hasHidden(str(input.description))) return deny(HIDDEN_MSG);
      const view = webFetchView(input);
      if ("deny" in view) return deny(view.deny);
      let notice = view.notice;
      if (keyProblem.ctor) notice = `${notice}\n${CTOR_NOTICE}`;
      if (notice.length > NOTICE_MAX) return deny(TOO_LONG_ADDRESS);
      const runs = (): Record<string, unknown> => {
        // A page that runs is always shown to the person, and counts against the turn's tool budget.
        if (!spendToolCall(turn)) return deny(BUDGET_MSG);
        noteActivity(turn, cap(view.summary), false);
        turn.send("activity", { tool, summary: webActivity(view) });
        return { behavior: "allow", updatedInput: input };
      };
      // A local or private host is asked every time, once only: a turn grant never covers it. Other pages: the display denials above still applied.
      if (turn.webTurnGrant && !view.local) return runs();
      const a = await askPerson(turn, tool, view.summary, "", notice, view.local ? ["once"] : WEB_SCOPES);
      if (!a.allow) return deny(a.message);
      if (a.scope === "turn") turn.webTurnGrant = true;
      return runs();
    }
    // A session turn cannot ask the person anything else: what Claude Code would ask about is refused.
    if (turn.approval === "session") return deny("Nobody can answer here, so this is refused.");
    if (tool === "Read") {
      if (!insideWorkspace(str(input.file_path), scope)) return deny("Outside the code folder.");
      return { behavior: "allow", updatedInput: input };
    }
    if (tool === "Glob" || tool === "Grep") {
      // `path`: absent means the folder itself; present it must be a non-empty string inside the folder (no "~", no non-string).
      if (input.path !== undefined && (typeof input.path !== "string" || input.path === "")) return deny("Outside the code folder.");
      if (!insideWorkspace(str(input.path) || scope, scope)) return deny("Outside the code folder.");
      // A glob (Glob's pattern, Grep's glob filter) may use only plain characters, no climbing out and no absolute start.
      const glob = tool === "Glob" ? input.pattern : input.glob;
      if (tool === "Glob" || glob !== undefined) {
        if (typeof glob !== "string" || !SAFE_GLOB.test(glob) || glob.split("/").includes("..") || glob.startsWith("/") || glob.startsWith("\\")) return deny("Outside the code folder.");
      }
      return { behavior: "allow", updatedInput: input };
    }
    let summary: string;
    let detail = "";
    if (tool === "Edit" || tool === "Write" || tool === "NotebookEdit") {
      // NotebookEdit is decided on notebook_path, the others on file_path; and any path key present, whichever it is, must be inside.
      const main = tool === "NotebookEdit" ? input.notebook_path : input.file_path;
      if (typeof main !== "string" || main === "") return deny("Outside the code folder.");
      for (const k of ["file_path", "notebook_path", "path"]) {
        if (input[k] !== undefined && (typeof input[k] !== "string" || !insideWorkspace(input[k] as string, scope))) return deny("Outside the code folder.");
      }
      for (const k of ["file_path", "notebook_path", "path"]) {
        const v = input[k];
        if (typeof v === "string" && (hasHidden(v) || HAS_BREAK.test(v))) return deny(HIDDEN_MSG);
      }
      if (str(main).length > APPROVAL_PATH_MAX) return deny(TOO_LONG_PATH);
      summary = toolSummary(tool, input, turnRoots(turn)); // the path inside the folder, shown exactly
    } else if (tool === "Bash") {
      // The question shows the whole command (whitespace collapsed, never cut); the model's own description is only a second line.
      const c = str(input.command);
      if (hasHidden(c) || hasHidden(str(input.description))) return deny(HIDDEN_MSG);
      summary = showCommand(c) || "Bash";
      if (summary.length > APPROVAL_COMMAND_MAX) return deny(TOO_LONG_COMMAND);
      detail = descOf(str(input.description));
    } else {
      return deny("This tool is not allowed in a code turn.");
    }
    let notice = pathNote(tool, input);
    if (keyProblem.ctor) notice = notice ? `${notice}\n${CTOR_NOTICE}` : CTOR_NOTICE;
    if (notice.length > NOTICE_MAX) return deny(TOO_LONG_ADDRESS);
    const a = await askPerson(turn, tool, summary, detail, notice);
    return a.allow ? { behavior: "allow", updatedInput: input } : deny(a.message);
  }

  function relayToolCall(turn: Turn, name: string, args: string, rpcId?: unknown, research = false): Promise<ToolResult> {
    return new Promise((resolve, reject) => {
      if (turn.closed) return reject(new Error("The app page left; the turn was cancelled."));
      // One budget for the turn and its hand-offs: past it nothing more is relayed, and the model is told so.
      // The first refusal marks the person's turn and tells its stream once; the final message repeats the mark.
      turn.root.calls += 1;
      if (turn.root.calls > maxToolCalls) {
        const root = personTurn(turn);
        if (!root.budgetSpent) {
          root.budgetSpent = true;
          root.send("budget_spent", { type: "budget_spent", maxToolCalls });
        }
        return reject(new Error("This turn has used all its tool rounds. Tell the person what you did, and stop."));
      }
      const id = crypto.randomBytes(8).toString("hex");
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const fulfill = (r: ToolResult) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        resolve(r);
      };
      const fail = (e: unknown) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        reject(e);
      };
      // The page never answered. Reject with the timeout sentence (once), and still stop the hand-off and tell the page,
      // the same as a cancel. cancelCall then resolves the pending entry; fulfill ignores that second settlement.
      timer = setTimeout(() => {
        if (settled) return;
        fail(new Error("The app did not answer the tool call in time."));
        cancelCall(turn, id);
      }, TOOL_WAIT_MS);
      // `research` is passed only by the research brief gate (after the person's yes); it is what lets a web turn open for this call.
      const call: PendingCall = { resolve: fulfill, reject: fail, name, rpcId, ...(research ? { research: true } : {}) };
      turn.pending.set(id, call);
      if (turn.live?.toolCtx) { call.args = args; call.platformTurnId = turn.live.toolCtx.fields.turnId; }
      turn.send("tool_request", { id, name, arguments: args });
      if (turn.live?.toolCtx) call.seq = turn.live.log.last;
    });
  }

  // ---- tool calls that survive a reload (live turns that came with a toolContext) -------------------------------------------
  /**
   * A live turn's page reads the turn through one or more streams (the POST /v1/turn response, each GET /v1/turns/:id/events). When the last stream of a
   * page closes, it has pageGraceMs to come back (the same pageId); if it does not, every call it claimed is failed with PAGE_GONE_SENTENCE. WHY: nobody else
   * may run a call that page may already have run on the platform, so the only honest end is to tell the CLI. Calls nobody claimed are not touched: they wait for a page.
   */
  function pageEntry(L: LiveState, pageId: string) {
    let e = L.pages.get(pageId);
    if (!e) { e = { streams: 0, timer: null }; L.pages.set(pageId, e); }
    return e;
  }
  function armPage(turn: Turn, pageId: string) {
    const L = turn.live;
    if (!L || !L.toolCtx || turn.closed) return;
    const e = pageEntry(L, pageId);
    if (e.streams > 0) return;
    e.closedAt ??= now();
    if (e.timer) clearTimeout(e.timer);
    e.timer = setTimeout(() => {
      e.timer = null;
      if (e.streams > 0 || turn.closed) return;
      const failed: string[] = [];
      const closedAt = e.closedAt ?? now();
      for (const [id, p] of [...turn.pending]) if (p.claimedBy === pageId) { failed.push(id); failClaimed(turn, id, p, closedAt); }
      log(`page-gone turn=${turn.id} page=${pageId} calls=${failed.join(",")}`);
      L.pages.delete(pageId);
    }, pageGraceMs);
    e.timer.unref();
  }
  /** A stream of `pageId` opened on this turn (and closes when `res` does). */
  function pageStream(turn: Turn, pageId: string, res: ServerResponse) {
    const L = turn.live;
    if (!L || !L.toolCtx || pageId === "") return;
    const e = pageEntry(L, pageId);
    e.streams += 1;
    if (e.timer) { clearTimeout(e.timer); e.timer = null; }
    if (e.closedAt !== undefined) { delete e.closedAt; log(`page-back turn=${turn.id} page=${pageId}`); }
    let done = false;
    res.on("close", () => {
      if (done) return;
      done = true;
      e.streams -= 1;
      if (e.streams <= 0) { log(`page-stream-closed turn=${turn.id} page=${pageId}`); armPage(turn, pageId); }
    });
  }
  /** A claimed call whose page is gone: the CLI is told, a hand-off the call asked for is stopped, and a page that comes back later is told to drop it. */
  function failClaimed(turn: Turn, id: string, p: PendingCall, closedAt: number) {
    stopHandoffFor(turn, id);
    turn.pending.delete(id);
    turn.cancelled.add(id);
    if (turn.cancelled.size > MAX_CANCELLED_KEPT) turn.cancelled.delete(turn.cancelled.values().next().value as string);
    p.resolve({ text: pageGoneText(p.name, id, now() - (p.claimedAt ?? closedAt), now() - closedAt, pageGraceMs), isError: true });
    turn.send("tool_cancelled", { type: "tool_cancelled", id });
  }
  /** Keeps a text the person sent into a job (only the newest that can fit what the platform reads). */
  function recordText(L: LiveState, text: string) {
    L.texts.push(cutUnits(text, TEXTS_KEEP));
    let sum = 0;
    for (let i = 1; i < L.texts.length; i++) sum += L.texts[i]!.length;
    while (L.texts.length > 2 && sum > TEXTS_KEEP) sum -= L.texts.splice(1, 1)[0]!.length;
  }
  const hashOf = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

  async function handleMcp(req: IncomingMessage, res: ServerResponse, turnId: string, token: string) {
    // Only the local claude process uses this; a browser must never reach it.
    if (req.headers.origin !== undefined) return json(res, 403, { error: "no browsers here" });
    const turn = turns.get(turnId);
    if (!turn || !same(token, turn.mcpToken)) return json(res, 404, { error: "no such turn" });
    if (req.method === "GET" || req.method === "DELETE") {
      res.writeHead(405, { allow: "POST" });
      return res.end();
    }
    // Up to MAX_TURN_BODY (16 MB), not the 2 MB of the other routes: a Write's whole content rides in its bridge_approve request, and a 413 here is what Claude Code shows as
    // "Permission prompt tool returned an invalid result". Above 16 MB the answer stays 413.
    let body;
    try {
      body = await readBody(req, MAX_TURN_BODY);
    } catch (e) {
      return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
    }
    const batch = Array.isArray(body);
    const msgs: McpMsg[] = batch ? body as unknown as McpMsg[] : [body as McpMsg];
    // A tool call that carries a progressToken, from a client that accepts SSE, is answered as a stream: progress
    // notifications while it is pending, then the result. Everything else is answered as before.
    const only = msgs[0];
    const ptoken = !batch ? only?.params?._meta?.progressToken : undefined;
    if (!batch && only?.method === "tools/call" && only.id !== undefined && ptoken !== undefined && ptoken !== null &&
        String(req.headers.accept ?? "").includes("text/event-stream")) {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive" });
      const write = (m: unknown) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(`event: message\ndata: ${JSON.stringify(m)}\n\n`);
      };
      let n = 0;
      const timer = setInterval(() => {
        n += 1;
        write({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: ptoken, progress: n, message: "still working" } });
      }, progressEveryMs);
      // The CLI gave up by closing this request before any reply was written: drop the pending call (and its hand-off).
      // A close after the reply (the normal end of the stream) does nothing more.
      let replied = false;
      res.on("close", () => {
        clearInterval(timer);
        if (replied || !only) return;
        for (const [pid, p] of [...turn.pending]) if (String(p.rpcId) === String(only.id)) cancelCall(turn, pid);
      });
      try {
        write(await mcpReply(turn, only));
        replied = true;
      } finally {
        clearInterval(timer);
      }
      if (!res.writableEnded && !res.destroyed) res.end();
      return;
    }
    const replies = [];
    for (const m of msgs) {
      if (m && m.id === undefined) {
        // A notification. The one that matters: the CLI gave up on a call it made.
        if (m.method === "notifications/cancelled" && m.params?.requestId !== undefined) {
          for (const [pid, p] of [...turn.pending]) if (String(p.rpcId) === String(m.params.requestId)) cancelCall(turn, pid);
        }
        continue;
      }
      replies.push(await mcpReply(turn, m));
    }
    if (replies.length === 0) {
      res.writeHead(202);
      return res.end();
    }
    return json(res, 200, batch ? replies : replies[0]);
  }

  // ---- one chat turn ---------------------------------------------------------------------------------------------
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  /** Computer mode: the person's own Claude Code, started as their terminal would (own prompt, CLAUDE.md, skills, hooks and MCP servers all load). */
  function computerArgs(turn: Turn, mode: ClaudeMode, mcp: unknown): string[] {
    const args = [
      "-p",
      "--output-format", "stream-json",
      "--verbose",
      // Kai, 2026-11-29 (Question 1, option 1; reversible): only this bridge's own `gilb` server, as in the other modes.
      // To load the person's own MCP servers again, set COMPUTER_TURNS_LOAD_ONLY_GILB_MCP to false.
      ...(COMPUTER_TURNS_LOAD_ONLY_GILB_MCP ? ["--strict-mcp-config"] : []),
      "--mcp-config", JSON.stringify(mcp),
      "--allowedTools", "mcp__gilb",
      // session: edits are accepted. each-write: `manual` (the CLI's name for the asking mode; it reports "default") asks, and the bridge's own tool answers.
      "--permission-mode", turn.approval === "each-write" ? "manual" : "acceptEdits",
      "--permission-prompts", "host",
      "--permission-prompt-tool", `mcp__gilb__${APPROVE_TOOL}`,
      "--settings", JSON.stringify(sandboxedTurn(turn) ? withGrants(turn, computerSandboxSettings(home, workspace?.path ?? home, protectedPlaces(home, protectedExtra), sandboxTmpDirs(), [...claudeDirs([workspace?.path ?? home, path.join(home, "Developer")]), ...gitPlaces([workspace?.path ?? home, path.join(home, "Developer")]), ...gitGlobs([workspace?.path ?? home, path.join(home, "Developer")]), ...claudeGlobs(workspace?.path ?? home, home), ...grantStoreDeny], envGet(env, "CLAUDE_CONFIG_DIR") ?? "", process.platform, grantStoreDeny, hasHelpers(turn.helpers)), "computer") : { permissions: { ...(hasHelpers(turn.helpers) ? { ask: [...HELPER_ASK_RULES] } : {}), deny: [...(hasHelpers(turn.helpers) ? HELPER_DENY_RULES : []), ...fileToolDenyRules(protectOpts(turn).places, process.platform)], disableBypassPermissionsMode: "disable" } }),
      "--append-system-prompt", `${turn.system}\n\n${turn.proj ? computerProjectParagraph(turn.proj.name, turn.proj.path, workspace?.name ?? "") : computerParagraph(workspace?.name ?? "", workspace?.path ?? "")}${codeTurnTail(turn.helpers, "\n\n", turn.preview)}`,
      "--system-prompt-snapshot", "off",
    ];
    if (mode.resume) args.push("--resume", mode.sessionId);
    else args.push("--session-id", mode.sessionId);
    if (turn.model) args.push("--model", turn.model);
    if (turn.effort) args.push("--effort", turn.effort);
    if (hasHelpers(turn.helpers)) args.push("--agents", helperAgents(turn.helpers, "computer"));
    return args;
  }

  function claudeArgs(turn: Turn, mode: ClaudeMode) {
    const mcp = { mcpServers: { gilb: { type: "http", url: `http://127.0.0.1:${port}/mcp/${turn.id}/${turn.mcpToken}` } } };
    const filesOnly = turn.filesOnly;
    if (turn.code && turn.computer) {
      const a = computerArgs(turn, mode, mcp);
      if (turn.images.length > 0 || turn.live) a.push("--input-format", "stream-json");
      return a;
    }
    const args = turn.code ? [
      "-p",
      "--output-format", "stream-json",
      "--verbose",
      "--tools", [...(filesOnly ? [...FILES_ONLY_TOOLS, ...WEB_TOOLS] : [...CODE_TOOLS, ...WEB_TOOLS]), ...(hasHelpers(turn.helpers) ? [SUBAGENT_TOOL] : [])].join(","),
      "--restricted",
      "--strict-mcp-config",
      "--mcp-config", JSON.stringify(mcp),
      "--allowedTools", "mcp__gilb",
      // every non-computer code turn (Windows files-only too, 0.5.5) runs with the bridge's own approval tool. session: edits are accepted; the tool answers every other ask (only a WebFetch is put to the person; the rest is refused). each-write: `manual` asks, and the tool answers.
      "--permission-mode", turn.approval === "each-write" ? "manual" : "acceptEdits",
      "--permission-prompts", "host",
      "--permission-prompt-tool", `mcp__gilb__${APPROVE_TOOL}`,
      "--disable-slash-commands",
      "--settings", JSON.stringify(withGrants(turn, codeTurnSettings(os.homedir(), codePlatform, [...(opts.extraDenyRead ?? []), ...stateProtected], turn.approval, envGet(env, "CLAUDE_CONFIG_DIR") ?? "", hasHelpers(turn.helpers), grantStoreDeny, turn.proj ? [turn.proj.path] : workspace ? [workspace.path] : []), "folder")),
      "--system-prompt", turn.system,
      "--system-prompt-snapshot", "off",
      "--append-system-prompt", turn.proj
        ? `You are working in the project folder "${turn.proj.name}" inside the code folder "${workspace?.name ?? ""}" on the person's own computer. ${filesOnly ? "Read and write files only inside this project folder." : "Read, write and run commands only inside this project folder."} ${filesOnly ? FILES_ONLY_SENTENCE : `${NETWORK_SENTENCE} ${PROJECT_PACKAGE_JSON_SENTENCE} ${vendorSentences(turn.approval)}`} ${WEB_SENTENCE} When something is refused, say so in one line and do not try another way around it. When you finish, list the files you changed.${codeTurnTail(turn.helpers, " ", turn.preview)}`
        : `You are working in the code folder "${workspace?.name ?? ""}" on the person's own computer. ${filesOnly ? "Read and write files only inside this folder." : "Read, write and run commands only inside this folder."} ${filesOnly ? FILES_ONLY_SENTENCE : `${NETWORK_SENTENCE} ${OWN_PACKAGE_JSON_SENTENCE} ${vendorSentences(turn.approval)}`} ${APP_FOLDER_SENTENCE} ${WEB_SENTENCE} When something is refused, say so in one line and do not try another way around it. When you finish, list the files you changed.${codeTurnTail(turn.helpers, " ", turn.preview)}`,
    ] : [
      "-p",
      "--output-format", "stream-json",
      "--verbose",
      // Claude Code's own tools (shell, files) are OFF: a pane turn cannot touch this computer.
      // A research web turn has exactly one: WebSearch (the connector's webClaudeArgs changes these two values and nothing else).
      // 0.5.8: a plan turn (a top-level pane turn, not a hand-off, not a research run) has exactly two, WebSearch and WebFetch, with the code-turn rule: WebSearch runs freely, every WebFetch is asked of the person (once, or for the rest of the turn) through the bridge's approval tool.
      "--tools", turn.web ? "WebSearch" : planWebTurn(turn) ? [...WEB_TOOLS, ...(hasHelpers(turn.helpers) ? [SUBAGENT_TOOL] : [])].join(",") : "",
      // Only the GilbPlatform tools this turn was given, and nothing else is allowed to prompt.
      "--strict-mcp-config",
      "--mcp-config", JSON.stringify(mcp),
      "--allowedTools", turn.web ? "mcp__gilb,WebSearch" : "mcp__gilb", // a plan turn lists no web tool here: its WebSearch and WebFetch both go through the approval tool
      // A plan web turn asks (`manual`) and the bridge's approval tool answers; every other pane turn cannot be asked anything (dontAsk).
      "--permission-mode", planWebTurn(turn) ? "manual" : "dontAsk",
      ...(planWebTurn(turn) ? ["--permission-prompts", "host", "--permission-prompt-tool", `mcp__gilb__${APPROVE_TOOL}`] : []),
      "--disable-slash-commands",
      // Restricted mode ignores the person's user/project/local settings files: their hooks (shell commands),
      // permission rules and any apiKeyHelper do not apply to a pane turn. It also removes code-running tools.
      "--restricted",
      // 0.5.9: a plan turn with helpers tells the main model about them after the page's own text; without helpers the text is the page's, untouched.
      "--system-prompt", [turn.system, ...helperSentences(turn.helpers)].join("\n\n"),
      "--system-prompt-snapshot", "off",
    ];
    if (mode.resume) args.push("--resume", mode.sessionId);
    else args.push("--session-id", mode.sessionId);
    if (turn.model) args.push("--model", turn.model);
    if (turn.effort) args.push("--effort", turn.effort);
    if (hasHelpers(turn.helpers)) args.push("--agents", helperAgents(turn.helpers, !turn.code ? "plan" : filesOnly ? "files-only" : "folder"));
    // A plan turn has no settings of its own; with helpers it gets exactly the ask and the deny (see HELPER_ASK_RULES). A code turn's settings carry them above.
    if (!turn.code && hasHelpers(turn.helpers)) args.push("--settings", JSON.stringify({ permissions: { ask: [...HELPER_ASK_RULES], deny: [...HELPER_DENY_RULES] } }));
    // Pictures go on stdin as one stream-json line, so they are never in the argument list.
    if (turn.images.length > 0 || turn.live) args.push("--input-format", "stream-json");
    return args;
  }

  /** Records a sign of life on the top-level turn (a hand-off's activity counts for the turn that asked for it). */
  function noteActivity(turn: Turn, what: string, countCall: boolean) {
    const top = turn.parent ?? turn;
    top.lastActivityAt = now();
    top.lastActivity = what;
    if (countCall) top.toolCalls += 1;
  }

  /**
   * A research web turn's stream (the connector's claudeWebReader, with memory instead of a file). `refuse`: a tool_use of any name but the three, so the run is stopped with an error.
   * `stop`: the turn's tool budget is spent by a WebSearch, so the run is stopped and answers what it saved. A WebSearch is counted and shown; the addresses of its result (and only of a
   * result for a WebSearch of this run, found by the tool_use id) are added for open_page, and any open_page that waits is woken.
   */
  function webEvents(turn: Turn, web: WebRun, ev: ClaudeEvent): "ok" | "refuse" | "stop" {
    let verdict: "ok" | "stop" = "ok";
    try {
      const content = isRec(ev.message) && Array.isArray(ev.message.content) ? (ev.message.content as unknown[]) : [];
      if (ev.type === "assistant") {
        for (const b of content) {
          if (!isRec(b) || b.type !== "tool_use") continue;
          if (typeof b.name !== "string" || !WEB_RUN_TOOLS.has(b.name)) {
            // One line: the turn and the tool's name, the way the connector's logWebStopped writes it. Never the tool's input.
            try { log(`research run ${turn.id.slice(0, 40)} stopped: tool ${typeof b.name === "string" ? cleanForLog(b.name).slice(0, 80) : "?"} is not one of the three`); } catch { /* a line that cannot be written adds nothing */ }
            return "refuse";
          }
          if (b.name !== "WebSearch") continue;
          if (typeof b.id === "string" && web.searchIds.size < 1000) web.searchIds.add(b.id);
          const query = isRec(b.input) && typeof b.input.query === "string" ? b.input.query : "";
          if (!spendToolCall(turn)) verdict = "stop";
          const shown = cap(showCommand(query) || "WebSearch");
          noteActivity(turn, shown, false);
          turn.send("activity", { tool: "WebSearch", summary: shown });
        }
      } else if (ev.type === "user") {
        const fromSearch = content.some((b) => isRec(b) && b.type === "tool_result" && typeof b.tool_use_id === "string" && web.searchIds.has(b.tool_use_id));
        if (fromSearch) {
          let added = false;
          for (const address of searchResultAddresses(ev as { tool_use_result?: unknown })) {
            if (web.addresses.length >= WEB_ADDRESSES_MAX) break;
            if (!web.addresses.includes(address)) { web.addresses.push(address); added = true; }
          }
          if (added) for (const wake of [...web.waiters]) wake();
        }
      }
    } catch {
      // an event that cannot be read adds nothing
    }
    return verdict;
  }

  /** Code turn: turns the CLI's assistant/user stream events into `activity` and `tool_error` events. */
  function codeEvents(turn: Turn, ev: ClaudeEvent, tracked: Map<string, { tool: string; summary: string }>) {
    const content = ev.message?.content;
    if (!Array.isArray(content)) return;
    for (const b of content as Array<Record<string, unknown>>) {
      if (!b || typeof b !== "object") continue;
      if (ev.type === "assistant" && b.type === "tool_use" && typeof b.name === "string" && !b.name.startsWith("mcp__") && !(!turn.computer && (b.name === "WebFetch" || b.name === "WebSearch"))) { // folder mode: bridge_approve shows the URL or query itself
        const summary = toolSummary(b.name, (b.input ?? {}) as Record<string, unknown>, turnRoots(turn));
        if (typeof b.id === "string") tracked.set(b.id, { tool: b.name, summary });
        noteActivity(turn, cap(summary), true);
        turn.send("activity", { tool: b.name, summary: cap(summary) });
      } else if (ev.type === "user" && b.type === "tool_result" && b.is_error === true && typeof b.tool_use_id === "string") {
        const t = tracked.get(b.tool_use_id);
        if (!t) continue;
        const raw = b.content;
        const text = typeof raw === "string" ? raw : Array.isArray(raw) ? (raw as Array<{ text?: unknown }>).map((x) => (typeof x?.text === "string" ? x.text : "")).join(" ") : "";
        turn.send("tool_error", { tool: t.tool, summary: cap(t.summary), text: text.slice(0, 200) });
      }
    }
  }

  /**
   * `time_left`: tells the page the Time line VALUE an agent has just written, as soon as it is written (the page otherwise sees the
   * agent's text only when the turn ends). Why it is shaped like this:
   *  - Only the TOP turn: a hand-off's nested turn reads and sends nothing (owner's decision, 2026-11-28: only the top agent's estimate drives the bar).
   *  - Only whole `assistant` events (see latestTimeLeft): what the agent did with tools, tool results and partial text never counts.
   *  - The value only, never text: the payload is exactly { value }; the line stays in the text and the turn's result is unchanged.
   *  - Caps: sent only when the value differs from the last one sent, and at most TIME_LEFT_MAX_EVENTS per turn (one log line when the cap is first hit).
   *  - Never throws: a failure sends nothing and the turn goes on.
   */
  function timeLeftEvents(turn: Turn, ev: ClaudeEvent) {
    if (turn.parent) return;
    try {
      const value = latestTimeLeft(ev);
      if (value === null || value === turn.timeLeftLast) return;
      const sent = turn.timeLeftSent ?? 0;
      if (sent > TIME_LEFT_MAX_EVENTS) return; // the notice is already written
      if (sent === TIME_LEFT_MAX_EVENTS) {
        turn.timeLeftSent = sent + 1;
        log(`time_left: turn ${turn.id} reached ${TIME_LEFT_MAX_EVENTS} events; no more are sent for this turn`);
        return;
      }
      turn.timeLeftLast = value;
      turn.timeLeftSent = sent + 1;
      turn.send("time_left", { value });
    } catch {
      /* the estimate is a convenience: nothing is sent and the turn goes on */
    }
  }

  /** Runs `claude` once. Resolves { result?, error?, sessionId, model, apiKeyRefused?, bridgeRefused? }. */
  function runClaude(turn: Turn, mode: ClaudeMode, prompt: string, onResult?: (ev: ClaudeEvent, info: { model: string; lastStep: StepUsage | undefined; sessionId: string }) => void): Promise<RunClaudeOut> {
    return new Promise((resolve) => {
      const { computer, filesOnly } = turn; // this turn's own copy of the mode
      if (!launch.ok) return resolve({ error: launch.reason, sessionId: mode.sessionId, model: "" });
      // The last look at the folder before the child starts there.
      // No folder means code mode is already off. Say why. Calling it a change on disk would be false: nothing was compared.
      // bridgeRefused: this turn is a bridge safety refusal. A resumed turn must not be tried again.
      if (turn.code && !workspace) return resolve({ error: offAnswer(), sessionId: mode.sessionId, model: "", bridgeRefused: true });
      if (turn.code) opts.beforeRecheck?.();
      if (turn.code && !folderStillGood()) return resolve({ error: CODE_FOLDER_CHANGED, sessionId: mode.sessionId, model: "", bridgeRefused: true });
      if (turn.code && turn.proj && !projectStillGood(turn.proj)) return resolve({ error: PROJECT_CHANGED, sessionId: mode.sessionId, model: "", bridgeRefused: true });
      // What the child must report as its own working folder (its init event's cwd is its getcwd()): the checked real path and identity.
      const scope = turn.proj ?? workspace;
      const expectFolder = turn.code && scope ? { path: scope.path, id: scope.id } : null;
      if (turn.code) opts.beforeSpawn?.();
      let child: ChildProcess;
      try {
        child = spawn(launch.command, [...launch.prefix, ...claudeArgs(turn, mode)], {
          cwd: turn.code && scope ? scope.path : workDir,
          // A code turn's npm may not write ~/.npm, nor the temp folder (the sandbox refuses both), so its cache lives in the folder.
          // A code turn's child gets only the allow-listed names; a chat turn's environment is unchanged.
          env: withSessionId((turn.code ? withBgWaitCeiling(computer ? (sandboxedTurn(turn) && workspace && envGet(env, "npm_config_cache") === undefined ? { ...childEnv(env), npm_config_cache: path.join(workspace.path, ".npm-cache") } : childEnv(env)) : workspace && !filesOnly ? { ...envWithout(codeChildEnv(env, platform, opts.codeEnvExtraPrefixes), "npm_config_cache"), npm_config_cache: path.join((scope ?? workspace).path, ".npm-cache") } : codeChildEnv(env, platform, opts.codeEnvExtraPrefixes)) : turn.web ? { ...childEnv(env), CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" } : childEnv(env)), turn.code && computer, mode.sessionId),
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
          // A code turn leads its own process group (off Windows), so a stop reaches everything it started.
          ...(turn.code && platform !== "win32" ? { detached: true } : {}),
        });
      } catch (e) {
        return resolve({ error: `Could not start Claude Code: ${(e as ErrLike)?.message ?? e}`, sessionId: mode.sessionId, model: "" });
      }
      if (turn.code) {
        trackCodeChild(child, turn);
        if (child.pid !== undefined) turn.codePids.push(child.pid);
        if (child.pid !== undefined && scope) liveFolder.set(child.pid, { path: guardPath(scope.path), id: scope.id });
      }
      turn.child = child;
      if (!turn.code) {
        liveChat.add(child);
        child.once("exit", () => liveChat.delete(child));
      }
      let buf = "";
      let stderr = "";
      let model = "";
      let result: ClaudeEvent | null = null;
      let lastStep: StepUsage | undefined; // usage of the last top-level assistant line seen (the context at the end of the turn)
      let refused = false;
      let sawInit = false;
      let initCount = 0; // which system/init this child has sent; the refusal log names the one that disagreed
      let initOk = false; // fail closed: the first init must have said apiKeySource "none" before any answer
      let otherCredential = false; // a refused init named a credential other than the subscription
      let limitsRefused = false; // code turn: the init event did not show the folder limits
      let webRefused = false; // research web turn: the start was not exactly the three tools and one server, or a tool of another name was used
      let cwdRefused = false; // code turn: the child is not running in the checked code folder
      let cwdCode: CodeOffCode = "init-first-not-root"; // why, when cwdRefused
      const tracked = new Map<string, { tool: string; summary: string }>(); // code turn: tool_use id -> what it was
      // Background job runtime: a live code turn keeps the CLI's stdin open; everything below is for it only (L is undefined for every other turn).
      const L = turn.live;
      let closeTimer: NodeJS.Timeout | undefined;
      if (L) {
        L.bg.clear();
        L.all.clear();
        L.awaitingResult = false;
        L.resultSeen = false;
        L.pending = [];
        L.stdinClosed = false;
        L.cliStopLine = "";
        L.lastEventAt = now();
      }
      /** The CLI said, on either output, that its wait for background tasks ended: it is the reason the agents that die next give. */
      const noteCliLine = (text: string) => {
        if (!L) return;
        const m = /Background tasks still running[^\n]*stopping them[^\n]*/.exec(text);
        if (m) L.cliStopLine = m[0].trim().slice(0, 400);
      };
      child.stderr!.on("data", (d) => {
        stderr = (stderr + d).slice(-2000);
        noteCliLine(String(d));
      });
      // A line that is not one JSON object, but names an init or an apiKeySource, fails closed (a forged stream can
      // glue two values onto one line, or leave the last line without a newline). Any other unreadable line is skipped.
      const lineNamesInit = (line: string) => line.includes('"init"') || line.includes("apiKeySource");
      const refuseUnreadable = () => {
        refused = true;
        void stopChild(child);
      };
      // ---- live turn (background job runtime): what the CLI says about its background work, and when its stdin may be closed ----
      let bgSig = "";
      let diedTimer: NodeJS.Timeout | undefined;
      const diedQueue: Array<{ taskId?: string; description?: string; status?: string; reason?: string }> = [];
      const sendBg = () => {
        if (!L) return;
        const tasks = [...L.bg].map(([id, description]) => ({ id, description }));
        const sig = JSON.stringify(tasks);
        if (sig === bgSig) return; // nothing the page shows changed
        bgSig = sig;
        turn.send("bg_status", { running: tasks.length, tasks });
      };
      /** Sends the bg_died reports that were held for a moment (see below). */
      const flushDied = () => {
        clearTimeout(diedTimer);
        diedTimer = undefined;
        for (const d of diedQueue.splice(0)) {
          const { status, reason, ...rest } = d;
          // "stopped" is not "died": a task that something stopped (the agent, or the CLI's own time limit) did not crash. `stopped: true` lets the page say so; the other statuses are unchanged.
          if (status === "stopped") turn.send("bg_died", { ...rest, stopped: true, reason: reason ?? (L!.cliStopLine || "The background task was stopped.") });
          else turn.send("bg_died", { ...rest, reason: reason ?? (L!.cliStopLine || `The background task ended with status "${status}".`) });
        }
      };
      const pendingInputs = () => L ? L.pending.filter((at) => now() - at < liveInputStaleMs).length : 0;
      /**
       * Closes the CLI's stdin so the child leaves on its own, but only when it is idle: a result has come, no turn is under way, the CLI reports no running
       * background task, and no message of the person is waiting. It is tried liveCloseGraceMs after the last thing the CLI wrote, because the CLI sends
       * `background_tasks_changed tasks:[]` a few ms BEFORE the init of the turn that handles the finished task (s1-stream.log, 23:13:58.916 and .933): closing at
       * the empty list would cut that turn off.
       */
      const tryClose = () => {
        if (!L || L.stdinClosed || child.exitCode !== null || child.signalCode !== null) return;
        const stale = now() - L.lastEventAt > LIVE_AWAIT_MAX_MS; // a turn that has said nothing for this long is not waited for any more
        if (!L.resultSeen || (L.awaitingResult && !stale) || L.all.size > 0 || pendingInputs() > 0) return;
        L.stdinClosed = true;
        try { child.stdin!.end(); } catch { /* gone */ }
      };
      const scheduleClose = () => {
        if (!L || L.stdinClosed) return;
        clearTimeout(closeTimer);
        closeTimer = setTimeout(tryClose, liveCloseGraceMs);
        closeTimer.unref();
      };
      if (L) {
        L.write = (text: string) => {
          if (L.stdinClosed || child.exitCode !== null || child.signalCode !== null || !child.stdin || child.stdin.destroyed || !child.stdin.writable) return false;
          L.pending.push(now());
          child.stdin.write(userLine(text));
          scheduleClose(); // the close check runs again after this message has been answered
          return true;
        };
      }
      /** One line of the CLI that tells about background work or the state of its turn. */
      const liveEvent = (ev: ClaudeEvent) => {
        const l = L!;
        const x = ev as Record<string, unknown>;
        l.lastEventAt = now();
        if (ev.type === "system") {
          const id = typeof x.task_id === "string" ? x.task_id : "";
          const description = typeof x.description === "string" ? x.description : "";
          const top = typeof x.parent_task_id !== "string"; // a task a sub-agent owns is part of that agent's work
          if (ev.subtype === "init") {
            l.awaitingResult = true;
            l.pending = [];
          } else if (ev.subtype === "background_tasks_changed" && Array.isArray(x.tasks)) {
            l.all.clear();
            const next = new Map<string, string>();
            for (const t of x.tasks as Array<Record<string, unknown>>) {
              if (!t || typeof t.task_id !== "string") continue;
              l.all.add(t.task_id);
              if (typeof t.parent_task_id !== "string") next.set(t.task_id, l.bg.get(t.task_id) ?? (typeof t.description === "string" ? t.description : ""));
            }
            l.bg = next;
            sendBg();
          } else if (ev.subtype === "task_started" && id) {
            if (top) l.all.add(id);
            if (top && x.is_backgrounded !== false) { if (!l.bg.has(id)) l.bg.set(id, description); sendBg(); }
          } else if (ev.subtype === "task_progress" && id && l.bg.has(id) && description && l.bg.get(id) !== description) {
            l.bg.set(id, description);
            if (now() - l.progressAt >= LIVE_PROGRESS_EVERY_MS) { l.progressAt = now(); sendBg(); } // the page needs no more than one of these in 5 s
          } else if (ev.subtype === "task_notification" && id) {
            const had = l.bg.has(id);
            const was = l.bg.get(id);
            l.all.delete(id);
            l.bg.delete(id);
            const status = typeof x.status === "string" ? x.status : "";
            if (had && (status === "failed" || status === "killed" || status === "stopped") && !turn.cancelRequested && !bridgeClosing) {
              // The CLI's own explanation ("stopping them") is on another pipe and may arrive a moment after this line, so the report waits a moment for it.
              diedQueue.push({ taskId: id, ...(was ? { description: was } : {}), status });
              clearTimeout(diedTimer);
              diedTimer = setTimeout(flushDied, LIVE_DIED_SETTLE_MS);
              diedTimer.unref();
            }
            if (had) sendBg();
          }
        } else if ((ev.type === "assistant" || ev.type === "user") && ev.parent_tool_use_id === undefined) {
          l.awaitingResult = true; // the main agent is working (a sub-agent's own steps do not count)
        }
        scheduleClose();
      };
      /** A result: shown at once (V1), unless nothing ran, or the turn is being refused. */
      const liveResult = (ev: ClaudeEvent) => {
        const l = L!;
        l.awaitingResult = false;
        l.resultSeen = true;
        if (refused || limitsRefused || cwdRefused) return;
        // Fail closed, as at the end of the child: an answer is shown only after an init that proved the subscription. The exception is a result that says no turn ran.
        if (!initOk) {
          if (!(ev.num_turns === 0 && ev.is_error === true && !sawInit)) { refused = true; void stopChild(child); }
          return;
        }
        if (ev.num_turns === 0) return; // nothing ran (a lost session to resume, or the CLI's empty turn before a finished task's own): there is nothing to show
        l.answers += 1;
        onResult?.(ev, { model, lastStep, sessionId: mode.sessionId });
      };
      const drain = () => {
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          let parsed: unknown;
          try {
            parsed = JSON.parse(line);
          } catch {
            noteCliLine(line);
            if (lineNamesInit(line)) refuseUnreadable();
            continue;
          }
          // A value that parses but is not an object (array, number, string, null) is not an init event. The same text still fails closed.
          if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
            if (lineNamesInit(line)) refuseUnreadable();
            continue;
          }
          const ev = parsed as ClaudeEvent;
          // Every top-level step of the main model counts, also after a result: a finished background task makes the CLI send a
          // result (num_turns 0) before the turn's first step, or a second result followed by more steps. The last one is the
          // context at the end of the turn (measured on the real CLI, 2026-11-29).
          if (ev.type === "assistant") {
            const step = stepUsage(ev, model);
            if (step) lastStep = step;
          }
          // Only after an init that proved the subscription, like the answer.
          if (ev.type === "rate_limit_event" && initOk && !refused) noteRateLimit(turn, ev);
          if (ev.type === "system" && ev.subtype === "init") {
            initCount += 1; // 1 is the first init of this child, even when a later one is the one that is refused
            const later = sawInit;
            sawInit = true;
            if (!later) model = ev.model ?? ""; // the model stays the one from the first init
            // The CLI says where its credential comes from. The first init must arrive before any answer and must be the
            // exact string "none" (the subscription login). A later init is re-checked and must also say "none"; it is
            // accepted only when the first init was already accepted, and it does not change that. An API key, a helper,
            // a missing field or any other shape stops the turn.
            const subscription = ev.apiKeySource === "none";
            const accept = subscription && (later ? initOk : result === null);
            if (accept && !later) initOk = true;
            else if (!accept) {
              refused = true;
              if (typeof ev.apiKeySource === "string" && ev.apiKeySource !== "" && ev.apiKeySource !== "none") otherCredential = true;
              void stopChild(child);
            }
            // What the CLI itself says it is running with, shown once, for the first init that proved the subscription.
            if (accept && !later) turn.send("status", { apiKeySource: ev.apiKeySource ?? null, tools: ev.tools ?? [], mcpServers: ev.mcp_servers ?? [], model });
            // A research web turn must show exactly its three tools and its one MCP server (every init is checked).
            if (turn.web && !webRefused && !webInitOk(ev)) {
              webRefused = true;
              turn.web.refused = true;
              void stopChild(child);
            }
            // A code turn must show the folder limits too: only the code tools (and this bridge's MCP tools), and no other permission mode.
            if (turn.code && !codeInitOk(ev, turn.approval, filesOnly, computer, hasHelpers(turn.helpers))) {
              limitsRefused = true;
              void stopChild(child);
            } else if (turn.code) {
              // Verify the CHILD, not the path: its own working folder must be inside the checked one (exactly it at init 1). Tools only run after init.
              const verdict: { ok: true } | { ok: false; reasonCode: CodeOffCode } = expectFolder ? initFolderDecision({ initNumber: initCount, reported: ev.cwd, root: expectFolder }) : { ok: false, reasonCode: "init-first-not-root" };
              if (!verdict.ok) {
                cwdRefused = true;
                // The log has to show what this init reported. 300 characters is enough to recognise a path and short enough for one line.
                const reportedCwd = typeof ev.cwd === "string" && ev.cwd !== "" ? ev.cwd.slice(0, 300) : "no cwd";
                const expectedPath = expectFolder ? expectFolder.path : "no folder";
                log(`the code turn's child did not start in the code folder (init ${initCount}: it reported ${reportedCwd}, expected ${expectedPath}, reason ${verdict.reasonCode}); this turn is stopped and code mode is off until the folder is checked again`);
                // The next code turn must give this init's own reason (it did not start in the folder, or it moved out of it). "Changed on disk"
                // would be a lie: the folder was not compared again.
                // The folder stays saved: this one turn is stopped, and the next use checks the folder again.
                cwdCode = verdict.reasonCode;
                switchOff(verdict.reasonCode);
                void stopChild(child);
              }
            }
          } else if (ev.type === "result") {
            result = ev;
            if (L) liveResult(ev);
          } else if (turn.code && !refused && !limitsRefused && !cwdRefused && (ev.type === "assistant" || ev.type === "user")) {
            codeEvents(turn, ev, tracked);
          } else if (turn.web && initOk && !refused && !webRefused && (ev.type === "assistant" || ev.type === "user")) {
            const v = webEvents(turn, turn.web, ev);
            if (v === "refuse") {
              webRefused = true;
              turn.web.refused = true;
              void stopChild(child);
            } else if (v === "stop") {
              void stopChild(child);
            }
          }
          // Every mode, but only after an init that proved the subscription and only while the turn is not being refused (the same fail-closed rule as the answer).
          if (ev.type === "assistant" && initOk && !refused && !limitsRefused && !cwdRefused) timeLeftEvents(turn, ev);
          if (L && ev.type !== "result") liveEvent(ev);
          else if (L) scheduleClose();
        }
      };
      child.stdout!.on("data", (d) => {
        buf += d;
        drain();
      });
      child.on("error", (e) => resolve({ error: `Could not start Claude Code: ${e.message}`, sessionId: mode.sessionId, model }));
      child.on("close", (code, signal) => {
        turn.child = null;
        if (L) {
          clearTimeout(closeTimer);
          L.write = undefined;
          L.stdinClosed = true;
          L.exit = { code, signal };
          // A CLI that ended by a signal or a non-zero exit while background work ran took that work with it: say so, with the reason, unless the person stopped it.
          const running = L.bg.size + L.all.size > 0;
          if (running && (signal !== null || (code !== null && code !== 0)) && !turn.cancelRequested && !bridgeClosing) {
            diedQueue.push({ reason: signal !== null ? `Claude Code was stopped by signal ${signal} while background work was running.` : `Claude Code exited with code ${code} while background work was running.` });
          }
          flushDied();
          if (L.bg.size > 0) { L.bg.clear(); sendBg(); }
        }
        // This claude is gone: nothing waits for the calls it still had open.
        for (const pid of [...turn.pending.keys()]) cancelCall(turn, pid);
        // A last line with no newline is still one event: a result may be the answer, an init runs the same checks.
        if (buf.trim()) {
          buf += "\n";
          drain();
        }
        // Fail closed: an answer is shown only after an init event that proved the subscription. The one exception is a
        // result that says no turn ran (num_turns 0, e.g. a lost session to resume): nothing was billed, and the retry is checked itself.
        if (!initOk && result && !(result.num_turns === 0 && result.is_error === true && !sawInit)) refused = true;
        const noStart = turn.code && !filesOnly && (!computer || sandboxedTurn(turn)) && !sawInit && !initOk && !limitsRefused && !cwdRefused && /sandbox/i.test(`${stderr}\n${result && typeof result.result === "string" ? result.result : ""}`);
        if (noStart) {
          const lines = stderr.trim().split("\n").map((l) => l.trim()).filter(Boolean);
          const last = lines.length > 0 ? lines[lines.length - 1]! : String(result?.result ?? "").trim().split("\n").pop()!.trim();
          resolve({ error: `${SANDBOX_START_ERROR} ${last.slice(0, 300)}`.trim(), sessionId: mode.sessionId, model });
        } else if (limitsRefused) {
          resolve({ error: CODE_LIMITS_ERROR, sessionId: mode.sessionId, model, bridgeRefused: true });
        } else if (cwdRefused) {
          resolve({ error: CODE_STOP_ERROR[cwdCode], sessionId: mode.sessionId, model, bridgeRefused: true });
        } else if (refused) {
          resolve({
            error: otherCredential ? API_KEY_REFUSED_ERROR : SUBSCRIPTION_UNPROVEN_ERROR,
            sessionId: mode.sessionId,
            model,
            apiKeyRefused: true,
          });
        } else if (webRefused) {
          resolve({ error: WEB_STOP_ERROR, sessionId: mode.sessionId, model, bridgeRefused: true });
        } else if (result) {
          resolve({ result, sessionId: mode.sessionId, model, lastStep });
        } else {
          resolve({ error: `Claude Code stopped without an answer.${stderr ? ` ${stderr.trim().split("\n").slice(-2).join(" ")}` : ""}`, sessionId: mode.sessionId, model });
        }
      });
      child.stdin!.on("error", () => {});
      if (L) {
        // The first message is one stream-json line like every later one, and stdin stays open: tryClose closes it when the CLI is idle.
        L.pending.push(now());
        child.stdin!.write(turn.images.length > 0 ? imageStdin(turn.images, prompt) : userLine(prompt));
        scheduleClose();
      } else {
        child.stdin!.end(turn.images.length > 0 ? imageStdin(turn.images, prompt) : prompt);
      }
    });
  }

  /** While the bridge updates itself (or is about to restart after it) no turn may start: its claude child would be cut off or orphaned. */
  const updating = () => isUpdateRunning() || restartPending;
  const UPDATING = { error: "The bridge is updating. Send your message again in a minute.", code: "UpdateRunning" };
  async function handleTurn(req: IncomingMessage, res: ServerResponse) {
    if (updating()) return json(res, 409, UPDATING);
    let body;
    try {
      body = await readBody(req, MAX_TURN_BODY);
    } catch (e) {
      return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
    }
    // Pictures are checked before anything is started. A hand-off is text only.
    const imgCheck = validateTurnImages(body.images);
    if ("error" in imgCheck) return json(res, 400, { error: imgCheck.error });
    if (imgCheck.images.length > 0 && typeof body.parentTurnId === "string" && body.parentTurnId) return json(res, 400, { error: "A hand-off cannot carry pictures." });
    // Code mode: one folder the person chose, one code turn at a time. Chat is the default and is unchanged.
    if (body.mode !== undefined && body.mode !== "chat" && body.mode !== "code") return json(res, 400, { error: 'mode must be "chat" or "code"' });
    if (body.approval !== undefined && body.approval !== "session" && body.approval !== "each-write") return json(res, 400, { error: 'approval must be "session" or "each-write"' });
    // An id from the page is a string or nothing; any other shape is a bad request (never turned into text, which can throw).
    if (body.parentTurnId !== undefined && typeof body.parentTurnId !== "string") return json(res, 400, { error: BAD_REQUEST });
    // The research web turn: `web` is exactly the number 1 or it is not there. A web turn is a nested turn for an approved ask_agent_research call, with no tools, no pictures and no code.
    // The checks that need the parent turn follow where the parent is looked up. Nothing is started before every one holds.
    if (body.web !== undefined && body.web !== 1) return json(res, 400, { error: "web is not valid." });
    const isWeb = body.web === 1;
    if (isWeb) {
      if (!(typeof body.parentTurnId === "string" && body.parentTurnId)) return json(res, 400, { error: "A web turn needs the turn that asked for it." });
      if (!(Array.isArray(body.tools) && body.tools.length === 0)) return json(res, 400, { error: "A web turn takes no tools." });
      if (body.mode === "code") return json(res, 400, { error: "A web turn cannot be a code turn." });
      if (imgCheck.images.length > 0) return json(res, 400, { error: "A web turn cannot carry pictures." });
      if (researchOff) return json(res, 409, { error: RESEARCH_NOT_AVAILABLE });
    }
    // The model and the effort the person chose (chat and code turns); delegateCoding is for code turns only.
    if (body.model !== undefined && !modelAllowed(body.model)) return json(res, 400, { error: "That model is not allowed." });
    if (body.effort !== undefined && !effortAllowed(body.effort)) return json(res, 400, { error: "That effort is not allowed." });
    // 0.5.9: a model per job kind. Coding is for code turns; writing and reading for code and plan turns; a hand-off or a research web turn has none.
    const parsedHelpers = parseHelpers(body, body.mode === "code" ? "code" : isWeb || (typeof body.parentTurnId === "string" && body.parentTurnId) ? "other" : "plan");
    if ("error" in parsedHelpers) return json(res, 400, { error: parsedHelpers.error });
    if (body.delegateCoding !== undefined && (typeof body.delegateCoding !== "boolean" || (body.mode !== "code" && body.delegateCoding))) return json(res, 400, { error: typeof body.delegateCoding === "boolean" ? "delegateCoding is only for code turns." : BAD_REQUEST });
    // A random reference the page makes before it posts, so it can Stop a turn it cannot name yet (it has not read `turn_started`).
    if (body.clientRef !== undefined && !(typeof body.clientRef === "string" && CLIENT_REF.test(body.clientRef))) return json(res, 400, { error: "clientRef is not valid." });
    const clientRef = typeof body.clientRef === "string" ? body.clientRef : "";
    // Tool calls that survive a reload: the page names itself (pageId) and gives the context a platform call needs (toolContext, live turns only). Shape and size are checked here.
    if (body.pageId !== undefined && !(typeof body.pageId === "string" && PAGE_ID.test(body.pageId))) return json(res, 400, { error: "pageId is not valid." });
    const pageId = typeof body.pageId === "string" ? body.pageId : "";
    let toolCtx: ToolContext | undefined;
    if (body.toolContext !== undefined) {
      const c = checkToolContext(body.toolContext);
      if (typeof c === "string") return json(res, 400, { error: c });
      toolCtx = c;
    }
    const me = callerKey(req);
    // WHY here and again before the turn is registered: the Stop for this clientRef may have arrived while this request was still being read, or while the folder snapshot ran.
    if (clientRef && refCancelled(me, clientRef)) return json(res, 409, { error: "This turn was stopped.", code: "TurnCancelled" });
    const isCode = body.mode === "code";
    // Who the bridge's git save names (code turns only); checked before anything starts.
    const gitIdentity = readGitIdentity(body.gitIdentity);
    if (gitIdentity && "error" in gitIdentity) return json(res, 400, { error: gitIdentity.error });
    let proj: { path: string; name: string; id: string } | null = null;
    if (isCode) {
      if (typeof body.parentTurnId === "string" && body.parentTurnId) return json(res, 400, { error: "A hand-off cannot be a code turn." });
      // Code mode was switched off earlier: the saved folder is checked again first. If it still fails, say why. A bridge that never had a folder still says it has none.
      recheckSavedFolder();
      if (!workspace) return json(res, 409, codeOff ? offBody() : { error: NO_WORKSPACE });
      if (dialogOpen) return json(res, 409, { error: "A folder dialog is open on this computer. Finish it first." });
      if (accessDialogOpen) return json(res, 409, { error: "The full access window is open on this computer. Answer it first.", code: "AccessDialogOpen" });
      // Folder mode could not be written down: until it can be, no code turn (a restart might bring full access back).
      if (accessUnsaved && !(accessMode === "folder" && saveAccess("folder"))) return json(res, 409, { error: "The folder mode could not be saved on this computer, so code turns are stopped until it can be.", code: "AccessNotSaved" });
      accessUnsaved = false;
      if (body.project !== undefined) {
        proj = resolveProject(body.project);
        if (!proj) return json(res, 400, { error: NO_SUCH_PROJECT });
      }
      // One code turn at a time per project (or per code folder itself, when no project is named), asked of the one predicate, which
      // holds the folder by its device:inode or its real path; another folder is not held up.
      const running = codeChildAlive(proj ?? workspace);
      if (running) {
        const refusal = {
          error: proj ? `A code turn is already running in ${proj.name}.` : `A code turn is already running in ${workspace.name}. Wait for it to finish.`,
          code: "CodeTurnRunning",
          project: proj ? proj.name : null,
        };
        // A turn in the table: its id and start time go only to the pairing that owns it; anyone else learns that one is running, no more.
        // A child whose turn has left the table (its page hung up, or it was refused and is being stopped) has no turn to name.
        return json(res, 429, running !== true && running.owner === me ? { ...refusal, ownTurn: true, turnId: running.id, startedAt: new Date(running.startedAt).toISOString() } : { ...refusal, ownTurn: false });
      }
    }
    // A hand-off (run_named_role / ask_agent_concept) is a NESTED turn: the page opens it on this bridge, naming the turn
    // that asked and, when it knows it, the call that asked. One level only, up to MAX_HANDOFFS_AT_ONCE at once, on the
    // parent's budget, and it never resumes or reads a session.
    const parentId = typeof body.parentTurnId === "string" ? body.parentTurnId : "";
    let parent: Turn | null = null;
    let parentCallId = "";
    if (parentId) {
      parent = turns.get(parentId) ?? null;
      // A turn of another pairing is answered exactly like an unknown one.
      if (!parent || parent.closed || parent.cancelRequested || parent.owner !== me) return json(res, 404, { error: "The turn that asked for this hand-off is not running." });
      if (parent.parent) return json(res, 400, { error: "A hand-off cannot hand off again." });
      if (isWeb && (parent.code || parent.live)) return json(res, 409, { error: RESEARCH_NOT_AVAILABLE });
      if (isWeb && body.parentCallId === undefined) return json(res, 409, { error: RESEARCH_GONE });
      if (body.parentCallId !== undefined) {
        const raw = body.parentCallId;
        const pending = typeof raw === "string" ? parent.pending.get(raw) : undefined;
        if (typeof raw !== "string" || !PARENT_CALL_ID.test(raw) || !pending || !HAND_OFF_TOOLS.has(pending.name)) {
          return json(res, 409, { error: RESEARCH_GONE });
        }
        // A research call opens only a web turn, and a web turn opens only for a research call the brief gate approved (the gate is the only thing that sets `research`).
        if (pending.name === RESEARCH_TOOL_NAME && !isWeb) return json(res, 409, { error: RESEARCH_GONE });
        if (isWeb && !(pending.name === RESEARCH_TOOL_NAME && pending.research === true)) return json(res, 409, { error: RESEARCH_GONE });
        if (isWeb && [...parent.handoffs].some((h) => h.parentCallId === raw)) return json(res, 409, { error: "A search is already running for this call." });
        parentCallId = raw;
      }
      if (parent.handoffs.size >= MAX_HANDOFFS_AT_ONCE) {
        return json(res, 429, { error: `Too many hand-offs are running for this turn at once (${MAX_HANDOFFS_AT_ONCE}). Wait for one to answer.` });
      }
    }
    const prompt = typeof body.prompt === "string" ? body.prompt : "";
    const system = typeof body.system === "string" ? body.system : "";
    const tools: ToolSpec[] = Array.isArray(body.tools) ? body.tools.filter((t: ToolSpec) => t && typeof t.name === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(t.name)) : [];
    if ((!prompt.trim() && imgCheck.images.length === 0) || !system.trim()) return json(res, 400, { error: "prompt and system are required." });
    // A top-level turn beyond the limit waits for a place (the turn queue); nothing is refused but a queue that is full. `refuse` is the one answer after
    // the wait: the response is already open, so a refusal is an `error` event; before the wait it is the plain JSON answer.
    let queuedOpen = false;
    let slotHeld = false;
    const freeSlot = () => {
      if (!slotHeld) return;
      slotHeld = false;
      slotsReserved--;
      drainTurnQueue();
    };
    const refuse = (status: number, b: { error: string; code?: string }) => {
      freeSlot();
      if (!queuedOpen) return json(res, status, b);
      if (!res.writableEnded && !res.destroyed) {
        res.write(`event: error\ndata: ${JSON.stringify({ message: b.error, ...(b.code ? { code: b.code } : {}) })}\n\n`);
        res.end();
      }
    };
    if (!parent && (turnQueue.length > 0 || runningTops() + slotsReserved >= MAX_TURNS_AT_ONCE)) {
      if (turnQueue.length >= MAX_QUEUED_TURNS) return json(res, 429, { error: "Too many turns at once.", code: "TooManyTurns" });
      const folderKey = isCode ? (proj ?? workspace)?.path ?? "" : "";
      // Two code turns for one folder never wait side by side: the second would start in the folder the first works in.
      if (folderKey && turnQueue.some((q) => q.folderKey === folderKey)) {
        return json(res, 429, { error: proj ? `A code turn is already running in ${proj.name}.` : `A code turn is already running in ${workspace?.name ?? "the code folder"}. Wait for it to finish.`, code: "CodeTurnRunning", project: proj ? proj.name : null, ownTurn: false });
      }
      queuedOpen = true;
      const go = await joinTurnQueue(res, { owner: me, clientRef, folderKey });
      if (!go) return;
      slotHeld = true;
      res.on("close", freeSlot); // whatever happens next, the place is given back when this response is over
      if (res.destroyed || res.writableEnded) return freeSlot();
      if (updating()) return refuse(409, UPDATING);
      // The folder may have been taken while this turn waited.
      if (isCode && (proj ?? workspace) && codeChildAlive((proj ?? workspace)!)) {
        return refuse(429, { error: proj ? `A code turn is already running in ${proj.name}.` : `A code turn is already running in ${workspace?.name ?? "the code folder"}. Wait for it to finish.`, code: "CodeTurnRunning" });
      }
    }
    // A hand-off carries its own model and effort when it names them, otherwise it inherits its parent's.
    const model = typeof body.model === "string" ? body.model : parent ? parent.model : "";
    const effort = typeof body.effort === "string" ? body.effort : parent ? parent.effort : "";
    const helpers = parsedHelpers.helpers;
    const client = body.client;
    const preview = isCode && typeof client === "object" && client !== null && (client as { preview?: unknown }).preview === true;
    const resumeId = !parent && typeof body.sessionId === "string" && UUID.test(body.sessionId) ? body.sessionId : "";

    // Code turn: the snapshot of the folder comes first (it can take a while on a big folder), and the folder is checked again
    // immediately before the spawn, so a swap during the snapshot is seen. The child's cwd is the checked real path.
    let before = isCode && workspace ? snapshotFolder(proj ? proj.path : workspace.path) : null;
    if (isCode) {
      const held: unknown = opts.afterSnapshot?.();
      // A test holds this turn here, after the entry guard and before the check, while another turn switches code mode off. A hook that returns nothing is not a promise, so a normal turn stays synchronous and the one-at-a-time rule does not change.
      if (held instanceof Promise) await held;
      // The folder may have been given up while this turn waited. That is not a new change on disk.
      if (!workspace) return refuse(409, offBody());
      if (!folderStillGood()) return refuse(409, { error: CODE_FOLDER_CHANGED });
      if (proj && !projectStillGood(proj)) return refuse(409, { error: PROJECT_CHANGED });
    }
    if (updating()) return refuse(409, UPDATING); // an update began while this request was read; no await from here to the turn being registered
    if (clientRef && refCancelled(me, clientRef)) return refuse(409, { error: "This turn was stopped.", code: "TurnCancelled" });
    const turn: Turn = {
      id: crypto.randomBytes(8).toString("hex"),
      images: imgCheck.images,
      mcpToken: crypto.randomBytes(24).toString("hex"),
      system,
      tools,
      model,
      effort,
      helpers,
      preview,
      pending: new Map(),
      closed: false,
      child: null,
      send: () => {},
      parent,
      handoffs: new Set(),
      parentCallId,
      cancelled: new Set(),
      root: parent ? parent.root : { calls: 0 },
      budgetSpent: false,
      code: isCode,
      computer: accessMode === "computer",
      filesOnly: filesOnlyFor(accessMode),
      proj,
      approval: isCode && body.approval === "each-write" ? "each-write" : "session",
      approvals: new Map(),
      webTurnGrant: false,
      owner: me,
      ...(isCode && pairings.get(me)?.kind === "relay" ? { relayProof: relayProof(releasePairingOf(pairings.get(me))!, releaseReqFor(req, pairings.get(me)!)) } : {}),
      startedAt: now(),
      lastActivityAt: now(),
      lastActivity: "",
      toolCalls: 0,
      handoffCount: 0,
      cancelRequested: false,
      codePids: [],
      ...(clientRef ? { clientRef } : {}),
      // Background job runtime: a code turn keeps its CLI session open, numbers its events and lets the page leave and come back.
      // Only a page that asks for it (`live: true`, a page that can re-attach) gets a live turn; an older page keeps the one-shot turn that ends with its request.
      ...(isCode && !parent && liveInputOn && body.live === true ? { live: { log: new TurnLog(opts.liveLog?.maxEvents, opts.liveLog?.maxBytes), attached: new Set<ServerResponse>(), bg: new Map<string, string>(), all: new Set<string>(), awaitingResult: false, pending: [], answers: 0, progressAt: -Infinity, cliStopLine: "", stdinClosed: false, resultSeen: false, lastEventAt: now(), toolCtx, texts: toolCtx ? [toolCtx.userText] : [], pages: new Map() } satisfies LiveState } : {}),
      ...(isCode && !parent && !(liveInputOn && body.live === true) ? { inputQueue: [] as string[] } : {}),
      ...(isWeb ? { web: { addresses: [], searchIds: new Set<string>(), store: new PageStore(), slot: new FindingsSlot(), waiters: new Set<() => void>(), refused: false, answered: false } satisfies WebRun } : {}),
    };
    if (parent) {
      parent.handoffs.add(turn);
      parent.handoffCount += 1;
    }
    turns.set(turn.id, turn);
    // Taken in the same step as the table entry (no await between), so no turn can slip in between the two. Let go in `finally`, after the turn's save.
    if (isCode && workspace) saveHolds.set(turn.id, { path: guardPath((proj ?? workspace).path), id: (proj ?? workspace).id });
    freeSlot(); // the place a queued turn held is now the turn's own
    if (turn.live) awakeAcquire(turn.id);
    if (!res.headersSent) {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      });
    }
    const L = turn.live;
    // A live turn writes each event into its numbered log, and from there to every response that reads it now (the one that started it and any re-attached).
    const send = L
      ? (event: string, data: unknown) => {
          const e = L.log.append(event, data);
          for (const r of L.attached) if (!r.writableEnded && !r.destroyed) r.write(e.frame);
        }
      : (event: string, data: unknown) => {
          if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };
    turn.send = send;
    L?.attached.add(res);
    if (L) pageStream(turn, pageId, res);
    send("turn_started", { turnId: turn.id, startedAt: new Date(turn.startedAt).toISOString(), mode: isCode ? "code" : "chat", project: proj ? proj.name : null });
    send("start", { ok: true, turnId: turn.id });
    // A commit of this project that waits for a GitHub token: this stream is asked for one right away.
    pushStreamOpened(turn);
    const beat = setInterval(() => {
      if (L) { for (const r of L.attached) if (!r.writableEnded && !r.destroyed) r.write(": keepalive\n\n"); }
      else if (!res.writableEnded) res.write(": keepalive\n\n");
    }, 10000);

    /** A research web turn's one answer: the findings the bridge made (never the model's own text), as the message's content. */
    const sendWebFindings = (model: string) => {
      const w = turn.web;
      if (!w || w.answered) return;
      w.answered = true;
      send("message", {
        role: "assistant",
        content: JSON.stringify(findingsForChat("Agent.Research", w.slot.last, w.store)),
        model: model || turn.model,
        ...(turn.effort ? { effort: turn.effort } : {}),
        payer: "person-claude-code",
      });
    };
    // A hand-off is stopped by the bridge after HOP_MAX_MS, whatever the page does. A research web turn has its own limit (the connector's 15 minutes) and still answers what it saved.
    const hopTimer = parent
      ? setTimeout(() => {
          if (turn.web) sendWebFindings("");
          else send("error", { message: "The hand-off took too long and was stopped." });
          void stopChild(turn.child);
          finish();
        }, turn.web ? webMaxMs : hopMaxMs)
      : null;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearInterval(beat);
      if (hopTimer) clearTimeout(hopTimer);
      if (parent) parent.handoffs.delete(turn);
      // A turn that ends takes every hand-off it still has with it.
      for (const h of [...turn.handoffs]) {
        h.closed = true;
        void stopChild(h.child);
      }
      turn.handoffs.clear();
      turn.closed = true;
      for (const a of [...turn.approvals.values()]) a.settle(false, "The person did not answer."); // the page left the turn: deny what still waits
      for (const p of turn.pending.values()) p.reject(new Error("The turn ended."));
      turn.pending.clear();
      if (turn.web) for (const wake of [...turn.web.waiters]) wake();
      actionBook?.endTurn(turn.id);
      signBook?.endTurn(turn.id);
      grantBook?.endTurn(turn.id); // its request_setting count is dropped; a request it made says "turn ended"
      turns.delete(turn.id);
      if (!parent) drainTurnQueue(); // a place is free: the first queued turn starts
      if (L) awakeRelease(turn.id);
      if (L) {
        // The tool context and the texts live and die with the turn; a finished job keeps only its event log.
        for (const e of L.pages.values()) if (e.timer) clearTimeout(e.timer);
        L.pages.clear();
        L.toolCtx = undefined;
        L.texts = [];
        keepLog(turn, L);
      }
    };
    res.on("close", () => {
      // A live turn is not the page's: a closed request only detaches the page (it comes back with GET /v1/turns/:id/events). Its ends are Stop, its own end,
      // a bridge restart, and the limits of a later increment.
      if (L) { L.attached.delete(res); return; }
      if (!res.writableEnded) {
        // The page went away mid-turn.
        logTurnStop("request-close", turn.child?.pid);
        void stopChild(turn.child);
      }
      finish();
    });

    let changed: ReturnType<typeof diffSnapshots> | null = null;
    let afterSnap: { files: Map<string, string>; truncated: boolean } | null = null;
    const sendFilesChanged = () => {
      if (before && workspace) {
        afterSnap = snapshotFolder(proj ? proj.path : workspace.path);
        changed = diffSnapshots(before, afterSnap);
        turn.send("files_changed", changed);
      }
    };
    /**
     * Before the turn: changes made outside the chat (by the person, or while the switch was off) are committed on their own, as
     * "Changes made outside the chat", so the turn's commit holds only the turn's work. Only in a folder that has a repo and whose
     * switch is on, and only when the folder is not as the last accounted turn left it. The same hardened save.
     */
    const saveOutside = async () => {
      if (!isCode || !workspace || !before) return;
      const folder = proj ? proj.path : workspace.path;
      if (gitOff.has(folder) || !fs.existsSync(path.join(folder, ".git"))) return;
      const last = lastAfterSnap.get(folder);
      if (last && sameSnapshot(last, before)) return;
      // A repo with no object yet (a project just made by "New project") has nothing saved to differ from: its first files, the
      // bridge's own .gitignore and .npmrc among them, go into the turn's own first commit, not under "outside the chat".
      const objDir = path.join(folder, ".git", "objects");
      let anyObject = true;
      try {
        const names = fs.readdirSync(objDir);
        anyObject =
          names.some((n) => /^[0-9a-f]{2}$/.test(n) && fs.readdirSync(path.join(objDir, n)).length > 0) ||
          (names.includes("pack") && fs.readdirSync(path.join(objDir, "pack")).some((n) => n.endsWith(".pack")));
      } catch {
        anyObject = true; // not a plain .git folder: the save itself decides (and refuses what it must)
      }
      if (!anyObject) return;
      // A process that survived the stop of an earlier turn and is still alive could change the folder or .git while git runs (FN4).
      if (residual.size > 0 && !(platform === "win32" && !turn.computer)) {
        const rows = await procList();
        if (!rows || stillMatching([...residual], rows).length > 0) {
          const reason = "A process left from an earlier turn is still running, so the changes made outside the chat were not saved.";
          log(`git save (outside changes) in ${cleanForLog(path.basename(folder))}: ${cleanForLog(reason)}`);
          send("git_error", { reason, outside: true });
          return;
        }
      }
      const ws = workspace.path;
      const exclude = proj ? [] : [...gitOff].filter((p) => path.dirname(p) === ws).map((p) => path.basename(p));
      const r = await gitSaveQueued(folder, () => saveTurnToGit({ folder, summary: "", turnId: turn.id, outside: true, identity: gitIdentity as GitIdentity | undefined, env, privateDir: gitPrivateDir, gitBin: opts.gitBin, exclude, keepOutOfPath: gitKeepOut(ws), children: gitChildren, log }));
      if (!r.ok) {
        log(`git save (outside changes) in ${cleanForLog(path.basename(folder))}: ${cleanForLog(r.reason)}`);
        send("git_error", { reason: r.reason, outside: true });
      } else if (r.commit || r.skipped.length > 0) {
        send("git_saved", { commit: r.commit, files: r.files, skipped: r.skipped, pushed: pushAfterSave(proj, r.commit), outside: true, ...(r.recovered ? { recovered: r.recovered } : {}), ...(r.healed ? { healed: r.healed } : {}) });
      }
      before = snapshotFolder(folder); // the save may have written the default .gitignore: the turn starts from here
    };
    let summary = "";
    /** After the answer: the bridge (never the code turn) commits what the turn changed. A failure is an event, never the turn's error. */
    const saveToGit = async () => {
      if (!isCode || !workspace || !before) return;
      const folder = proj ? proj.path : workspace.path;
      if (gitOff.has(folder)) {
        lastAfterSnap.delete(folder); // changes made while off are saved as "outside the chat" once it is on again
        return;
      }
      // A FRESH look at the folder, now that the child has exited (4(b)). A live turn took its snapshot at its last `result`, and the child may have
      // written a file after that: the cached snapshot never decides. A file seen only now is told to the page as one more `files_changed`.
      const fresh = snapshotFolder(folder);
      const d = diffSnapshots(before, fresh);
      const told = changed as ReturnType<typeof diffSnapshots> | null;
      afterSnap = fresh;
      changed = d;
      const noChangeSeen = d.addedCount + d.changedCount + d.removedCount === 0;
      if (told ? JSON.stringify(told) !== JSON.stringify(d) : !noChangeSeen) turn.send("files_changed", d);
      lastAfterSnap.set(folder, fresh);
      // No change seen in the files: when there is a repo, git itself says so (`git status`, inside the hardened save). No repo and no change: nothing to do.
      if (noChangeSeen && !fs.existsSync(path.join(folder, ".git"))) return;
      // Nothing of the turn may still run while the bridge's git does: it could change .git between the checks and git.
      // This looks only at THIS turn's own processes. What stops a second writer in the same .git is not this check: the busy guard (held until the save has finished) and the private
      // git dir `git add` runs in. Windows outside computer mode is files-only (no command tool), so the turn starts no process of its own; the look (a PowerShell start, seconds) is skipped there.
      const alive = platform === "win32" && !turn.computer ? null : await turnProcsStillAlive(turn.codePids);
      if (alive) {
        if (noChangeSeen) return; // nothing was seen to save: no error for a process that still runs
        log(`git save in ${cleanForLog(path.basename(folder))}: ${cleanForLog(alive)}`);
        send("git_error", { reason: alive });
        return;
      }
      // A save of the code folder itself leaves out every project whose own switch is off.
      const ws = workspace.path;
      const exclude = proj ? [] : [...gitOff].filter((p) => path.dirname(p) === ws).map((p) => path.basename(p));
      const r = await gitSaveQueued(folder, () => saveTurnToGit({ folder, summary, prompt, turnId: turn.id, identity: gitIdentity as GitIdentity | undefined, env, privateDir: gitPrivateDir, gitBin: opts.gitBin, exclude, keepOutOfPath: gitKeepOut(ws), children: gitChildren, log }));
      if (!r.ok) {
        log(`git save in ${cleanForLog(path.basename(folder))}: ${cleanForLog(r.reason)}`);
        send("git_error", { reason: r.reason });
      } else if (r.commit || r.skipped.length > 0) {
        send("git_saved", { commit: r.commit, files: r.files, skipped: r.skipped, pushed: pushAfterSave(proj, r.commit), ...(r.recovered ? { recovered: r.recovered } : {}), ...(r.healed ? { healed: r.healed } : {}) });
      }
      if (r.ok) lastAfterSnap.set(folder, snapshotFolder(folder)); // the save may have written the default .gitignore: the next turn's outside-changes check starts from here
    };
    /**
     * The save runs ONCE, and before `turn_end` is sent (4(a)): a page that closes its stream or stops reading at `turn_end` has already read git_saved / git_error.
     * (The save always completes before turn_end can be sent: it is awaited here.) A failure is an event, never the turn's error.
     */
    let saveStarted = false;
    const saveOnce = async () => {
      if (saveStarted) return;
      saveStarted = true;
      try {
        await saveToGit();
      } catch (e) {
        send("git_error", { reason: withoutAbsolutePaths(`The save failed: ${(e as ErrLike)?.message ?? e}`, { folder: (proj ?? workspace)?.path ?? "", privateDir: gitPrivateDir }) });
      }
    };
    /** One answer of the CLI as the page's event: `message`, or `error` when the CLI called it one. */
    const sendAnswer = (result: ClaudeEvent, model: string, lastStep: StepUsage | undefined, sid: string) => {
      if (result.is_error) {
        send("error", { message: `Claude Code: ${String(result.result ?? "the turn failed").slice(0, 500)}` });
        return;
      }
      // Usage is only for the person's turn. A hand-off already sends its own message; that message stays as it was.
      const usage = parent ? undefined : turnUsage(result.modelUsage, model, lastStep, log);
      // U1: the "Last reply" figures, under the same rule. This one function sends every answer of the page, a live turn's each result included.
      const stats = parent ? undefined : replyStats(result);
      const ran = helpersRan(result);
      send("message", {
        role: "assistant",
        content: String(result.result ?? ""),
        model,
        ...(turn.effort ? { effort: turn.effort } : {}),
        ...(turn.images.length > 0 ? { images: turn.images.length } : {}),
        ...(isCode ? { delegateCoding: turn.helpers.coding !== undefined } : {}),
        ...(hasHelpers(turn.helpers) ? { helpers: { ...turn.helpers } } : {}),
        ...(ran ? { helpersRan: ran } : {}),
        payer: "person-claude-code",
        ...(isCode ? { mode: "code", ...(turn.filesOnly ? { codeMode: "files-only" } : {}), ...(turn.computer ? { access: "computer" } : {}), ...(proj ? { project: proj.name } : {}) } : {}),
        sessionId: sid,
        ...(usage ? { usage } : {}),
        ...(stats ? { replyStats: stats } : {}),
        // Only the person's turn is marked, so a nested hand-off's message leaves the field out.
        ...(turn.budgetSpent ? { budgetSpent: true } : {}),
      });
    };
    /** The end of one run of the CLI as the page's events (a live turn has shown its answers already, at each result). */
    const sendOut = (out: RunClaudeOut) => {
      if (turn.web) {
        // The answer is the findings, whether the model ended, erred or was stopped; only a start or a tool the bridge refused, a refused credential, or a run that never started is an error.
        if (turn.web.answered) return;
        if (turn.cancelRequested) send("error", { message: "The turn was cancelled." });
        else if (turn.web.refused || out.bridgeRefused || out.apiKeyRefused || out.model === "") send("error", { message: out.error ?? WEB_STOP_ERROR });
        else sendWebFindings(out.model);
        return;
      }
      summary = out.result && !out.result.is_error ? String(out.result.result ?? "") : turn.cancelRequested ? "The turn was cancelled" : "The turn ended with an error";
      if (!L || L.answers === 0) sendFilesChanged();
      if (turn.cancelRequested) {
        send("error", { message: "The turn was cancelled." });
      } else if (out.error || !out.result) {
        send("error", { message: out.error ?? "Claude Code gave no answer." });
      } else if (!L || L.answers === 0) {
        sendAnswer(out.result, out.model, out.lastStep, out.sessionId);
      }
    };
    // A live turn shows each result when the CLI writes it (V1), after the folder's changes so far.
    // `turn-result` (live turns only) is what makes V1 measurable: the time the bridge read the CLI's result line, and the seq of the `message` it became.
    // The time is taken before the folder snapshot (sendFilesChanged), which can be slow and is not part of what the CLI took.
    const onResult = L ? (ev: ClaudeEvent, info: { model: string; lastStep: StepUsage | undefined; sessionId: string }) => {
      const readAt = Date.now();
      sendFilesChanged();
      sendAnswer(ev, info.model, info.lastStep, info.sessionId);
      if (!ev.is_error) log(`turn-result turnId=${turn.id} seq=${L.log.last} ms=${readAt}`);
    } : undefined;
    try {
      // A resumed session already holds the thread. A new one is given the earlier turns as text.
      const history = !parent && typeof body.history === "string" ? body.history.slice(0, 60000) : "";
      const freshPrompt = history ? `Earlier in this conversation:\n${history}\n\nThe person's new message:\n${prompt}` : prompt;
      const webLimit = turn.web ? webTimeLimitParagraph(webMaxMs) : "";
      let sessionId = resumeId || crypto.randomUUID();
      try {
        await saveOutside();
      } catch (e) {
        send("git_error", { reason: withoutAbsolutePaths(`The save failed: ${(e as ErrLike)?.message ?? e}`, { folder: (proj ?? workspace)?.path ?? "", privateDir: gitPrivateDir }), outside: true });
      }
      let out = await runClaude(turn, { sessionId, resume: Boolean(resumeId) }, resumeId ? prompt : `${freshPrompt}${webLimit}`, onResult);
      // A turn the bridge itself refused is not retried: a retry would hide the true reason and run Claude Code again after a safety refusal.
      if (resumeId && (out.error || out.result?.num_turns === 0) && !out.apiKeyRefused && !out.bridgeRefused && !turn.closed && !turn.cancelRequested) {
        // The session is gone (different folder, cleaned up): start a new one with the thread as text.
        sessionId = crypto.randomUUID();
        out = await runClaude(turn, { sessionId, resume: false }, `${freshPrompt}${webLimit}`, onResult);
      }
      sendOut(out);
      // One-shot fallback: what the person wrote while the child ran is sent now, resuming the session (a turn after the first one).
      while (turn.inputQueue && turn.inputQueue.length > 0 && !turn.cancelRequested && !turn.closed && !out.error && !out.bridgeRefused) {
        const queued = turn.inputQueue.splice(0).join("\n\n");
        out = await runClaude(turn, { sessionId: out.sessionId, resume: true }, queued);
        sendOut(out);
      }
      await saveOnce(); // before turn_end: the git event is in the log ahead of it
      if (L) {
        const ex = L.exit;
        send("turn_end", {
          code: ex?.code ?? null,
          signal: ex?.signal ?? null,
          reason: turn.cancelRequested ? "stopped" : ex?.signal ? `killed by signal ${ex.signal}` : ex && ex.code !== null && ex.code !== 0 ? `exited with code ${ex.code}` : "finished",
        });
      }
    } catch (e) {
      send("error", { message: `The bridge failed: ${(e as ErrLike)?.message ?? e}` });
      // A live page reads until `turn_end`; after an error it would otherwise wait for an end that never comes.
      if (L && !L.log.has("turn_end")) {
        await saveOnce(); // still before turn_end
        send("turn_end", { code: L.exit?.code ?? null, signal: L.exit?.signal ?? null, reason: "error" });
      }
    } finally {
      // Its own `finally`: the save's error handling can throw too (a message that cannot be read), and the hold and the turn's table entry must go whatever happens, or this folder answers 429 until the bridge restarts.
      try {
        await saveOnce(); // a turn that is not live, or one that ended some other way: the save runs here (a no-op when it already ran)
      } finally {
        saveHolds.delete(turn.id);
        finish();
      }
      if (L) {
        // The log is kept (keepLog, from finish) for the page that comes back; the responses still reading it are done.
        for (const r of [...L.attached]) { L.attached.delete(r); if (!r.writableEnded) r.end(); }
        gcLogs();
      } else {
        res.end();
      }
    }
  }

  /**
   * GET /v1/turns/:id/events?after=<seq>: the page comes back to a live turn (it reloaded, slept, or lost its network). It gets every event after `seq`,
   * in the same frames as the POST /v1/turn stream, then the live ones, and no event twice: the replay is written and the response joins the readers in one
   * synchronous step. A turn that has ended is replayed and the response ends. 404 for a turn that is not this pairing's or is gone (a bridge restart, or read).
   * Spec: Background job runtime — V3 Message.ExactlyOnce.
   */
  function handleEvents(req: IncomingMessage, res: ServerResponse, id: string, url: URL) {
    gcLogs();
    const raw = url.searchParams.get("after");
    const after = raw === null || raw === "" ? 0 : Number(raw);
    if (!Number.isInteger(after) || after < 0) return json(res, 400, { error: "after must be a whole number from 0." });
    const pageRaw = url.searchParams.get("page");
    if (pageRaw !== null && !PAGE_ID.test(pageRaw)) return json(res, 400, { error: "page is not valid." });
    const me = callerKey(req);
    const t = turns.get(id);
    const live = t && t.live && !t.closed && t.owner === me ? t.live : null;
    const kept = live ? undefined : finishedLogs.get(id);
    const log = live ? live.log : kept && kept.owner === me ? kept.log : null;
    // The same answer for every turn that is not there for this pairing, so a pairing learns nothing about another's turns.
    if (!log) return json(res, 404, { error: "This job ended: the bridge restarted, or its events were already read.", code: "TurnGone" });
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
    // WHY: with nothing to replay and no context to name, no byte is written, and node holds the headers back until the first one (a keepalive, 10 s later): the page's fetch would not resolve.
    res.flushHeaders();
    log.ack(after); // the page says it has everything up to `after`
    // A turn with a tool context first tells the page WHOSE context it holds (a hash, never the principal): a page of another person must not claim its calls. Not a numbered event.
    if (live?.toolCtx) res.write(`event: tool_principal\ndata: ${JSON.stringify({ principalHash: hashOf(live.toolCtx.principal) })}\n\n`);
    for (const f of log.since(after)) res.write(f);
    if (live && t) {
      // A call no page has claimed yet is handed to the page again, even when its event is at or below `after`: the claim is what stops a second run.
      // A call whose event the replay just wrote is not written twice.
      if (live.toolCtx) for (const [cid, p] of t.pending) if (p.claimedBy === undefined && p.seq !== undefined && p.seq <= after) res.write(`event: tool_request\ndata: ${JSON.stringify({ id: cid, name: p.name, arguments: p.args ?? "{}" })}\n\n`);
      if (pageRaw !== null) pageStream(t, pageRaw, res);
      live.attached.add(res);
      res.on("close", () => live.attached.delete(res));
      return;
    }
    res.end();
    if (log.read) finishedLogs.delete(id);
  }
  const QUEUED_NOTICE = "Queued — will be sent when the background work ends. [Stop to end it now]";
  /**
   * POST /v1/turns/:id/input {text}: the person's next message for a running code turn. Live: one stream-json line on the CLI's open stdin (202).
   * One-shot fallback: queued, and sent when the child has ended (409 with queued:true and the notice). The checks are those of a new turn's prompt.
   * Spec: Background job runtime — A2.
   */
  async function handleInput(req: IncomingMessage, res: ServerResponse, id: string) {
    let body: Record<string, unknown>;
    try {
      body = await readBody(req, MAX_TURN_BODY);
    } catch (e) {
      return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
    }
    const t = turns.get(id);
    if (!t || t.parent || !t.code || t.closed || t.owner !== callerKey(req)) return json(res, 404, { error: "No such running turn." });
    if (typeof body.text !== "string" || !body.text.trim()) return json(res, 400, { error: "text is required." });
    if (body.platformTurnId !== undefined && !(typeof body.platformTurnId === "string" && PLATFORM_TURN_ID.test(body.platformTurnId))) return json(res, 400, { error: "platformTurnId is not valid." });
    if (t.cancelRequested) return json(res, 409, { error: "This turn is being stopped.", code: "TurnEnding" });
    if (updating()) return json(res, 409, UPDATING);
    if (t.live) {
      // The text is kept BEFORE its line is written: a platform call the CLI makes right after it is judged by a userText that holds it.
      const kept = t.live.toolCtx !== undefined;
      if (kept) recordText(t.live, body.text);
      if (!t.live.write?.(body.text)) {
        if (kept) t.live.texts.pop();
        return json(res, 409, { error: "This job is ending. Send the message as a new message.", code: "TurnEnding" });
      }
      // A message of the person is a new person turn for the platform: it counts its rounds per platform turnId (600, then refuses until that id has been idle 2 h, and a refused
      // call keeps it alive), so a job that reused its first turnId would be stuck for good after 600 calls. The page names the new turnId (`platformTurnId`); from this 202 on,
      // calls made by the CLI carry it (each call keeps the one that was current when it was made, see PendingCall.platformTurnId). The bridge's own tool budget starts again
      // at the SAME moment and only then: the two counts move together. Without a platformTurnId (an older page, or a job with no tool context) nothing moves, neither the
      // id nor the count. Never by a timer, a retry or a background task: only here. The hand-offs share `root`, so they get the fresh count too. One-shot turns never reach this branch.
      const next = body.platformTurnId as string | undefined;
      if (next !== undefined && t.live.toolCtx !== undefined && next !== t.live.toolCtx.fields.turnId) {
        t.live.toolCtx = { ...t.live.toolCtx, fields: { ...t.live.toolCtx.fields, turnId: next } };
        t.root.calls = 0;
        t.budgetSpent = false;
      }
      return json(res, 202, { ok: true });
    }
    if (t.inputQueue) {
      if (t.inputQueue.length >= 20) return json(res, 429, { error: "Too many messages are waiting for this job." });
      t.inputQueue.push(body.text);
      return json(res, 409, { queued: true, notice: QUEUED_NOTICE });
    }
    return json(res, 404, { error: "No such running turn." });
  }

  // ---- choosing the code folder from chat ------------------------------------------------------------------------
  let dialogOpen = false;
  const codeTurnRunning = () => [...turns.values()].some((t) => t.code);
  /**
   * THE one answer to "is a code child alive": the turns table holds a code turn, OR a code child's process group has not exited
   * (a turn leaves the table when its page hangs up, while its child may still be alive; a refused child is being stopped, so the wait is bounded).
   * Every guard that says "A code turn is running" uses this: Change, New, the re-check (any folder), and the start of a code turn (one folder).
   *
   * One folder is held when EITHER its device:inode OR its real path matches the folder of a running code turn or a live code child.
   * @param folder One folder (a project, or the code folder itself): its path and its device:inode, or nothing for any folder.
   * @returns The code turn in the table that runs there, `true` for a live child whose turn has left the table, or null when there is none.
   */
  /**
   * Stops that named a clientRef before a turn with that clientRef existed, per pairing (the SHA-256 of its secret), oldest first.
   * WHY: a page that aborts before it has read `turn_started` posts its Stop while the POST /v1/turn may still be being read or checked;
   * with nothing to find, that Stop would be lost and the job would then start and run unseen. So the Stop is remembered for 60 s (at most 100 per
   * pairing, oldest dropped) and a POST /v1/turn that names the same clientRef is refused at once. Per pairing, so no other pairing can use it.
   */
  const cancelledRefs = new Map<string, Map<string, number>>();
  const refCancelled = (owner: string, ref: string): boolean => {
    const m = cancelledRefs.get(owner);
    if (!m) return false;
    const at = m.get(ref);
    if (at === undefined) return false;
    if (now() - at > CANCELLED_REF_MS) { m.delete(ref); return false; }
    return true;
  };
  const rememberCancelledRef = (owner: string, ref: string) => {
    let m = cancelledRefs.get(owner);
    if (!m) cancelledRefs.set(owner, (m = new Map()));
    const t = now();
    for (const [k, at] of m) if (t - at > CANCELLED_REF_MS) m.delete(k); else break;
    m.delete(ref);
    m.set(ref, t);
    while (m.size > CANCELLED_REF_MAX) m.delete(m.keys().next().value as string);
  };
  const codeChildAlive = (folder?: { path: string; id: string }): Turn | true | null => {
    // A save that is still running (its page left, so its turn is gone from the table) holds the folder choice and the new-project route too, as it holds the folder itself below.
    if (folder === undefined) return [...turns.values()].find((t) => t.code) ?? (liveGroups.size > 0 || saveHolds.size > 0 ? true : null);
    // Decision: both keys, because each one alone lets a second child into the files the first child works in.
    // - device:inode: a folder renamed while its child lives keeps its inode, and a code turn under the new name is the same folder (H1).
    // - real path: a folder deleted or moved away and made again at the same path has a new inode, but the child was given that path,
    //   so a child that writes by absolute path works in the new folder too (T4-1). The stored path is never updated on a rename.
    // Gotcha: a deleted folder's inode can be given to a new, unrelated folder, which is then held until the child exits. That errs on the
    // safe side (a 429), so it is left as it is. An empty id (a folder that cannot be read) matches nothing by id.
    const real = guardPath(folder.path);
    const id = idOf(real);
    // - inside: the code folder holds every project, and a turn in the folder and a turn in a project of it work on the same files and the same .git (a second turn
    //   could plant a git filter between the first one's save checks and its `git add`), so a folder and anything inside it, either way round, are one key (review of #301, F1).
    const held = (k: { path: string; id: string }) => k.path === real || (id !== "" && k.id === id) || foldersOverlap(k.path, real, platform);
    // A turn's project (and the code folder) keep the real path and id taken at their check; they are compared as stored.
    const inTable = [...turns.values()].find((t) => {
      const scope = t.proj ?? workspace;
      return t.code && scope !== null && held(scope);
    });
    if (inTable) return inTable;
    return [...liveFolder.values(), ...saveHolds.values()].some(held) ? true : null;
  };
  /**
   * The 409 answer for "a code turn is running" on Change (both places) and New. Open never refuses while a code turn runs. Only a paired caller reaches these routes, so it also names the
   * folder the running turn works in: the last part of the path, never the whole path.
   * @returns The answer body.
   */
  const runningAnswer = () => {
    const t = [...turns.values()].find((x) => x.code);
    const live = [...liveFolder.values()][0];
    const folder = t ? (t.proj ? t.proj.name : workspace ? workspace.name : savedFolder ? savedFolder.name : "") : live ? path.basename(live.path) : "";
    return { error: "A code turn is running. Wait for it to finish.", ...(folder ? { runningProjectFolder: folder } : {}) };
  };
  // Spec: H1a.F4 — a start that ends after a close never listens (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild): a switch answers only after its previews are closed
  const switchTo = async (v: { path: string; name: string }): Promise<boolean> => {
    workspace = { path: v.path, name: v.name, id: idOf(v.path) };
    workspaceGiven = v.path;
    codeOff = null; // choosing or creating a folder starts code mode again; the old reason must not answer the next turn
    savedFolder = null;
    saveWorkspace(v.path);
    try {
      await closeAllPreviews(); // a preview belongs to the code folder it was started in
      return true;
    } catch (e) {
      log(`workspace switch: a preview did not close: ${(e as ErrLike)?.message ?? e}`);
      return false;
    }
  };
  const previewNotClosed = { error: "The folder was changed, but a preview did not close cleanly. Press Open again after checking the preview.", code: "PreviewNotClosed" };

  async function handleChoose(req: IncomingMessage, res: ServerResponse) {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
    }
    // The suggestion is checked even though only "Create it" uses it; it never goes into a script.
    if (body.suggest !== undefined && !folderNameOk(body.suggest)) return json(res, 400, { error: "suggest must be 1 to 64 letters, digits, spaces, dots, dashes or underscores." });
    if (codeChildAlive()) return json(res, 409, runningAnswer());
    if (dialogOpen) return json(res, 409, { error: "A folder dialog is already open on this computer." });
    if (accessDialogOpen) return json(res, 409, { error: "The full access window is open on this computer. Answer it first.", code: "AccessDialogOpen" });
    recheckSavedFolder();
    if (workspace) folderStillGood();
    if (!opts.chooseFolder && platform !== "darwin" && platform !== "win32" && !zenity) {
      return json(res, 501, { error: "No folder dialog on this computer. Start the bridge with --workspace <folder>." });
    }
    dialogOpen = true;
    let picked: string | null;
    try {
      picked = await (opts.chooseFolder ?? (() => systemFolderDialog(platform, env, zenity)))();
    } catch (e) {
      return json(res, 500, { error: `The folder dialog failed: ${(e as ErrLike)?.message ?? e}` });
    } finally {
      dialogOpen = false;
    }
    if (picked === null || picked === "") return json(res, 200, { chosen: false });
    if (codeChildAlive()) return json(res, 409, runningAnswer());
    const v = checkFolder(picked);
    if (!v.ok) return json(res, 422, { error: v.reason });
    if (!(await switchTo(v))) return json(res, 500, { ...previewNotClosed, name: v.name, path: v.path });
    return json(res, 200, { chosen: true, name: v.name, path: v.path });
  }

  // ---- projects: the direct subfolders of the code folder ----------------------------------------------------------
  const PROJECT_LIST_CAP = 500;
  function handleProjects(res: ServerResponse) {
    recheckSavedFolder();
    if (workspace) folderStillGood();
    if (!workspace) return noFolder(res);
    const out: { name: string; modified: string }[] = [];
    try {
      for (const e of fs.readdirSync(workspace.path)) {
        if (e.startsWith(".") || !projectNameOk(e)) continue;
        try {
          const st = fs.lstatSync(path.join(workspace.path, e));
          if (st.isDirectory() && !st.isSymbolicLink()) out.push({ name: e, modified: st.mtime.toISOString() });
        } catch {
          /* gone while listing */
        }
      }
    } catch (e) {
      return json(res, 500, { error: `Could not read the code folder: ${(e as ErrLike)?.message ?? e}` });
    }
    out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return json(res, 200, { projects: out.slice(0, PROJECT_LIST_CAP) });
  }

  // ---- setting grants (0.4.1): the app's routes. Only a paired app reaches them; nothing the chat session can call grants. ----------------
  /** POST /v1/settings/{requests,grant,decline,grants,revoke}. The bridge's own part of the approval: it holds the pending request, the nonce and the hash. */
  async function handleSettings(req: IncomingMessage, res: ServerResponse, route: string) {
    if (!grantBook) return json(res, 409, { error: "This bridge has no state folder, so it cannot keep setting grants.", code: "NoStateFolder" });
    const off = grantsOff();
    if (off) return json(res, 409, { error: `Setting grants are off: ${off}`, code: "StateFolderInsideCode" });
    let body: Record<string, unknown>;
    try {
      body = await readBody(req);
    } catch (e) {
      return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
    }
    // A project is named as /v1/projects lists it; `..`, a slash or any path text is not a name and finds nothing.
    const project = (): ProjectRef | null => {
      const p = resolveProject(body.project);
      return p ? { id: p.name, folderId: p.id, root: p.path } : null;
    };
    if (route === "/v1/settings/requests") {
      const ref = project();
      if (!ref) return json(res, 400, { error: NO_SUCH_PROJECT });
      // The card needs the exact value, the reason, and the nonce and hash it sends back with its click.
      return json(res, 200, { requests: grantBook.listRequests(ref.id).map((r) => ({ requestId: r.requestId, nonce: r.nonce, hash: r.hash, setting: r.normalized.setting, value: r.normalized.value, reason: r.reason, createdAt: r.createdAt, project: r.project.id, turnEnded: r.turnEnded })) });
    }
    if (route === "/v1/settings/grants") {
      const ref = project();
      if (!ref) return json(res, 400, { error: NO_SUCH_PROJECT });
      return json(res, 200, { grants: grantBook.listGrants(ref) });
    }
    if (route === "/v1/settings/grant") {
      const r = grantBook.grant(body.requestId, body.nonce, body.hash, callerKey(req));
      if (!r.ok && r.latch) latchGrantsOff(r.error);
      return r.ok ? json(res, 200, { grant: r.grant }) : json(res, r.status, { error: r.error });
    }
    if (route === "/v1/settings/decline") return grantBook.decline(body.requestId) ? json(res, 200, { ok: true }) : json(res, 404, { error: "No such pending request." });
    if (route === "/v1/settings/revoke") {
      const r = grantBook.revoke(body.grantId);
      if (!r.ok && r.latch) latchGrantsOff(r.error);
      return r.ok ? json(res, 200, { ok: true }) : json(res, r.status, { error: r.error });
    }
    return json(res, 404, { error: "No such route." });
  }

  /**
   * The app's routes for approved actions. Reached only past hasSecret (a paired caller). `approve` is the person's one click: the book runs the checks in
   * their fixed order (key, the pairing's origin, the pairing owns the session, pending and the hash shown) and then runs the ship.
   */
  async function handleActions(req: IncomingMessage, res: ServerResponse, route: string) {
    if (!actionBook) return json(res, 409, { error: "This bridge has no state folder, so it cannot run approved actions.", code: "NoStateFolder" });
    let body: Record<string, unknown>;
    try {
      body = await readBody(req);
    } catch (e) {
      return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
    }
    const me = callerKey(req);
    const signed = signBook !== null && signBook.has(body.requestId);
    if (route === "/v1/actions/requests") {
      // 0.5.0: the answer says whether THIS request, from this pairing, would pass the release authority (the key and the ownership are the cards' own business, so they are taken as
      // true here). The page shows its cards live, or says why not, from it; the bridge still decides again at every click. The relay proof is checked once per request (a nonce works once).
      const release = releaseFor(whoFor(req, me), opts.shipOrigin ?? SHIP_ORIGIN, { keyHolder: true, ownsSession: true });
      const asked = release.reason === "relay-repair-needed" && now() - (repairAsked.get(me) ?? -Infinity) < 10 * 60_000;
      return json(res, 200, { requests: [...actionBook.cards(me), ...(signBook ? signBook.cards(me) : [])], release: { ok: release.ok, ...(release.reason ? { reason: release.reason } : {}), ...(asked ? { asked: true } : {}) } });
    }
    if (route === "/v1/actions/status") return json(res, 200, signed ? signBook!.status(body.requestId, me) : actionBook.status(body.requestId, me));
    if (route === "/v1/actions/decline") return (signed ? signBook!.decline(body.requestId, me) : actionBook.decline(body.requestId, me)) ? json(res, 200, { ok: true }) : json(res, 404, { error: "No such pending request." });
    // The second ask of a signing (a confirm button on the page): the page's own route. The channel is fixed HERE, in code, to "page"; no tool and no body field can name another, and no chat tool
    // reaches this route (a code turn has no bridge secret).
    if (route === "/v1/actions/confirm") {
      if (!signBook) return json(res, 404, { error: "No such pending request." });
      const r = await signBook.confirm(body.requestId, body.challengeId, body.nonce, body.sha8, whoFor(req, me), "page");
      return r.ok ? json(res, 202, { status: r.status }) : json(res, r.status, { error: r.error, ...(r.code ? { code: r.code } : {}) });
    }
    if (route === "/v1/actions/approve" && signed) {
      const r = await signBook!.approve(body.requestId, body.hash, whoFor(req, me));
      return r.ok ? json(res, 202, { status: r.status, challengeId: r.challengeId, nonce: r.nonce, notBefore: r.notBefore, expiresAt: r.expiresAt, sha8: r.sha8 }) : json(res, r.status, { error: r.error, ...(r.code ? { code: r.code } : {}) });
    }
    if (route === "/v1/actions/approve") {
      // The origin that counts is the REAL Origin header the pairing was made with (kept by the bridge): never the relay header, never a header of this request.
      const r = await actionBook.approve(body.requestId, body.hash, whoFor(req, me));
      return r.ok ? json(res, 202, { status: r.status }) : json(res, r.status, { error: r.error, ...(r.code ? { code: r.code } : {}) });
    }
    return json(res, 404, { error: "No such route." });
  }

  /** The names /v1/projects lists now: direct subfolders of the code folder that are real directories, not links, with an allowed name. */
  function projectNames(): string[] {
    if (!workspace) return [];
    const ws = workspace.path;
    try {
      return fs.readdirSync(ws).filter((e) => {
        if (e.startsWith(".") || !projectNameOk(e)) return false;
        try {
          const st = fs.lstatSync(path.join(ws, e));
          return st.isDirectory() && !st.isSymbolicLink();
        } catch {
          return false;
        }
      });
    } catch {
      return [];
    }
  }

  // ---- preview of the built app (POST /v1/preview) -------------------------------------------------------------------
  /** One running preview and the snapshot folder it serves. */
  interface Running extends Preview { snap: string }
  const previews = new Map<string, Running>();
  /** Starts are one at a time, so two presses of Open cannot both pass the port probe and race for the port. */
  let previewChain: Promise<unknown> = Promise.resolve();
  /** Raised by every close (bridge close, unpair, workspace change): a start that began before it must end by cleaning up, never by listening. */
  let previewGen = 0;
  let snapSeq = 0;
  let bridgeClosing = false;
  /** Where snapshots live: inside the bridge's state folder, which a sandboxed turn can neither read nor write (stateProtected, in every access mode). Null when the bridge has no state folder. */
  const previewsDir = opts.stateDir ? path.join(opts.stateDir, "previews") : null;
  const rmSnap = (dir: string) => fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  /** A leftover snapshot (a crash, a kill) is never served: they are all removed when the bridge starts. */
  const sweepSnapshots = () => { if (previewsDir) try { fs.rmSync(previewsDir, { recursive: true, force: true }); } catch { /* the next start tries again */ } };

  // ---- render_pdf (0.5.2): the bridge prints a project's HTML with Chrome, outside the sandbox (the logic is src/renderPdf.ts; this only wires it) ----
  /** The bridge-owned folder of the PDF runs: inside the state folder, which a sandboxed turn can neither read nor write. */
  const renderDir = opts.stateDir ? path.join(opts.stateDir, "render") : null;
  /** Turns that have a PDF running now: one at a time per turn. */
  const renderingTurns = new Set<string>();
  /** Aborted by close(): a Chrome still running is killed. */
  const renderAbort = new AbortController();
  /** A leftover run folder (a crash, a kill) is removed when the bridge starts. */
  const sweepRender = () => { if (renderDir) try { fs.rmSync(renderDir, { recursive: true, force: true }); } catch { /* the next start tries again */ } };
  async function renderPdfFor(turn: Turn, args: unknown): Promise<{ text: string; isError: boolean }> {
    if (!turn.proj || !workspace) return { text: "This turn cannot make a PDF.", isError: true };
    if (idOf(turn.proj.path) !== turn.proj.id) return { text: "The project folder changed on disk, so this turn cannot make a PDF.", isError: true };
    // Same test as the preview copy: no state folder that a code turn cannot change, no place that is safe for the copy.
    if (!renderDir || stateDirProblem(opts.stateDir!, workspace.path, home, platform) !== "") return { text: "This bridge has no state folder that a code turn cannot change, so it cannot make a PDF.", isError: true };
    const key = personTurn(turn).id; // a hand-off shares its person's turn: one PDF at a time for both
    if (renderingTurns.has(key)) return { text: "A PDF is already being made in this turn. Wait for it.", isError: true };
    if (!spendToolCall(turn)) return { text: BUDGET_MSG, isError: true };
    renderingTurns.add(key);
    try {
      fs.mkdirSync(renderDir, { recursive: true, mode: 0o700 });
      const po = protectOpts(turn);
      return await renderPdf(args, {
        project: turn.proj.path, projectName: turn.proj.name, ownRoot: renderDir,
        protectedHit: (p) => protectedHit(p, po),
        writeBlock: (p) => writeBlock(p, po, writableAreas(home, workspace?.path ?? home, sandboxTmpDirs()), writeOnlyPlaces(home)),
        platform: codePlatform, env, signal: renderAbort.signal, log,
      });
    } finally {
      renderingTurns.delete(key);
    }
  }
  const closeRunning = async (p: Running) => { await opts.previewCloseHook?.(); await closePreviewServers(p); await rmSnap(p.snap); };
  const closeAllPreviews = async (): Promise<void> => {
    previewGen += 1;
    const all = [...previews.values()];
    previews.clear();
    await Promise.all(all.map(closeRunning));
    await previewChain; // a start in flight sees the new generation and removes what it made
  };
  /** The origins a preview must never share: every origin that is paired, and every origin that may pair (an allowed app could pair later). */
  const pairedOriginList = () => [...new Set([...allowedOrigins, ...[...pairings.values()].map((p) => p.origin).filter((o): o is string => typeof o === "string")])];
  async function startPreview(name: string, gen: number): Promise<{ url: string; project: string; folder: "dist" | "build" }> {
    const cancelled = () => new PreviewRefusal(409, { error: "preview-cancelled", message: "The preview was stopped while it was starting." });
    if (gen !== previewGen) throw cancelled(); // a close came after the request arrived
    const proj = resolveProject(name);
    if (!proj || !workspace || !within(proj.path) || !proj.path.startsWith(fs.realpathSync.native(workspace.path) + path.sep)) throw new PreviewRefusal(400, { error: "bad-project" });
    const build = findBuildFolder(proj.path);
    if (!build) throw new PreviewRefusal(404, { error: "no-build", message: `No build yet for ${name}. Run npm run build in the project folder, then press Open again.` });
    const pinned = pinnedPort(proj.path);
    if (pinned === null) throw new PreviewRefusal(409, { error: "no-port", message: "Pin this project's port from your dev-ports map in vite.config (server.port and preview.port, strictPort: true), rebuild, then press Open again." });
    if (previewPortRefused(pinned) || pinned === port) throw new PreviewRefusal(409, { error: "bad-port", port: pinned });
    const urlOf = `http://localhost:${pinned}/`;
    const mine = new Set([`http://localhost:${pinned}`, `http://127.0.0.1:${pinned}`, `http://[::1]:${pinned}`]);
    if (pairedOriginList().some((o) => mine.has(o))) throw new PreviewRefusal(409, { error: "origin-paired", port: pinned });
    // No state folder, or one a sandboxed turn could write: no place that is safe for the copy, so no preview (never another place).
    if (!previewsDir || stateDirProblem(opts.stateDir!, workspace.path, home, platform) !== "") throw new PreviewRefusal(409, { error: "no-preview-place", message: "This bridge has no state folder that a code turn cannot change, so it cannot open a preview." });
    // The snapshot: what is served is a copy the agent cannot touch. A new one at every Open replaces the one before it.
    const snap = path.join(previewsDir, `${name}-${++snapSeq}`);
    let made = false;
    try {
      fs.mkdirSync(previewsDir, { recursive: true, mode: 0o700 });
      made = true;
      await snapshotBuild(build.root, snap, opts.previewLimits ?? {});
      const snapReal = fs.realpathSync.native(snap); // what a request's realpath will be compared with (the state folder may be reached through a link)
      const idx = fs.lstatSync(path.join(snap, "index.html"), { throwIfNoEntry: false });
      if (!idx?.isFile()) throw new PreviewRefusal(404, { error: "no-build", message: `No build yet for ${name}. Run npm run build in the project folder, then press Open again.` });
      if (gen !== previewGen) throw cancelled();
      const have = previews.get(name);
      if (have && have.port === pinned) {
        // Same port: the servers stay, they serve the new copy from the next request on; the old copy goes.
        const old = have.snap;
        have.ref.root = snapReal;
        have.snap = snap;
        have.folder = build.folder;
        await rmSnap(old);
        return { url: urlOf, project: name, folder: build.folder };
      }
      if (have) { previews.delete(name); await closeRunning(have); }
      while (previews.size >= PREVIEW_MAX) {
        const oldest = previews.keys().next().value as string;
        const p = previews.get(oldest)!;
        previews.delete(oldest);
        await closeRunning(p);
      }
      const ref = { root: snapReal };
      const servers = await startPreviewServers(ref, pinned);
      if (gen !== previewGen) { await closePreviewServers({ ref, port: pinned, servers, folder: build.folder }); throw cancelled(); }
      previews.set(name, { ref, snap, port: pinned, servers, folder: build.folder });
      return { url: urlOf, project: name, folder: build.folder };
    } catch (e) {
      if (made && previews.get(name)?.snap !== snap) await rmSnap(snap);
      throw e;
    }
  }
  async function handlePreview(req: IncomingMessage, res: ServerResponse) {
    if (bridgeClosing) return json(res, 503, { error: "The bridge is stopping." });
    const gen = previewGen; // taken when the request arrives: a close, unpair or switch while it is read or started cancels it
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
    }
    recheckSavedFolder();
    if (workspace) folderStillGood();
    if (!workspace) return noFolder(res, 409);
    const name = body.project;
    // The name is one plain folder name AND one the project list shows; startPreview then checks the real path again.
    const plainName = typeof name === "string" && name !== "" && name.length <= 128 && !/[\\/\0]/.test(name) && name !== "." && name !== ".." && !name.startsWith(".");
    if (!plainName || !projectNames().includes(name)) return json(res, 400, { error: "bad-project" });
    const run = previewChain.then(() => startPreview(name, gen));
    previewChain = run.catch(() => {});
    try {
      return json(res, 200, await run);
    } catch (e) {
      if (e instanceof PreviewRefusal) return json(res, e.status, e.body);
      log(`preview: ${(e as ErrLike)?.message ?? e}`);
      return json(res, 500, { error: "bridge error" });
    }
  }

  // --- GitHubSync push wire (PR4b-1): the token relay and the status read. The worker below (PR4b-2) pushes with what is kept here. ---
  const pushWire = {
    // Read ONCE, here, when the bridge starts: every push of this bridge gets this answer (pushOnce's `proxy`). Never from a request, a project file or git's config, and never logged.
    proxy: pushProxyEnv(env),
    tokens: createPushTokenStore({ now }),
  };
  /**
   * A project's push folder, by the turn's own project resolver (resolveProject): its name as the resolver gives it and its .git path. Null: the bridge knows no such project.
   * A project with no history yet gets the folder of the `.git` its first save will make, so it can be linked before it is saved. A `.git` the save refuses (a link, a pointer out
   * of the folder) is a project the bridge never saves, so for a push there is no such project.
   */
  function pushProject(name: unknown): PushProject | null {
    // As a code turn does first: a saved folder that failed its check earlier is looked at again.
    recheckSavedFolder();
    const p = resolveProject(name);
    return p ? pushProjectOf(p) : null;
  }
  /** The same for a project the resolver already gave (a turn's own `proj`). */
  function pushProjectOf(p: { path: string; name: string }): PushProject | null {
    try {
      const gitDir = gitDirOf(p.path) ?? path.join(p.path, ".git");
      return { name: p.name, path: p.path, dir: pushStateDir(gitPrivateDir, gitDir), gitDir };
    } catch {
      return null;
    }
  }
  /** A refusal of the two push routes: `{ error: "<word>" }` and nothing else. The word is from a closed list, so no value of the request is ever sent back. */
  const pushRefusal = (res: ServerResponse, status: number, error: PushTokenRefusal, close = false) => {
    if (close) res.setHeader("connection", "close");
    return json(res, status, { error });
  };
  /**
   * Reads the body of the token route: at most PUSH_TOKEN_BODY_MAX bytes, counted while they arrive. One byte more: `too-large`, and the reading stops there.
   * WHY not readBody: its refusal of a long body ends the connection before the answer is written (a page then sees a reset, not a 413), and it keeps the raw text of every body
   * for the relay check (rawBodies), which for this route would be the token. This one keeps the bytes only until they are parsed.
   */
  function readPushTokenBody(req: IncomingMessage): Promise<{ json: unknown } | { refused: "too-large" | "not-json" }> {
    return new Promise((resolve) => {
      // A length the request itself declares as too long is refused before a byte of the body is read.
      const declared = Number(req.headers["content-length"]);
      if (Number.isFinite(declared) && declared > PUSH_TOKEN_BODY_MAX) return resolve({ refused: "too-large" });
      let size = 0;
      const chunks: Buffer[] = [];
      const onData = (c: Buffer) => {
        size += c.length;
        if (size <= PUSH_TOKEN_BODY_MAX) return void chunks.push(c);
        req.off("data", onData);
        req.pause();
        chunks.length = 0;
        resolve({ refused: "too-large" });
      };
      req.on("data", onData);
      req.once("end", () => {
        try {
          resolve({ json: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        } catch {
          resolve({ refused: "not-json" });
        }
      });
      req.once("error", () => resolve({ refused: "not-json" }));
    });
  }
  /**
   * `POST /v1/git/push/token`: the page hands the bridge a token for one project's repository (its answer to `git_push_token_request`). 204 and no body when it is accepted.
   * The caller is already checked like a turn's (paired, from its own origin). Every refusal is a word; the token is kept in memory only and is in no answer and no log line.
   */
  async function handlePushToken(req: IncomingMessage, res: ServerResponse) {
    // --- Content-Type: nothing of a body that does not say it is JSON is read ---
    if (String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase() !== "application/json") return pushRefusal(res, 415, "unsupported-type", true);
    // --- Body: 4096 bytes at most ---
    const body = await readPushTokenBody(req);
    if ("refused" in body) return pushRefusal(res, body.refused === "too-large" ? 413 : 400, body.refused, body.refused === "too-large");
    // --- The one accept function: shape, project, time, repository, store ---
    let accepted: PushProject | null = null;
    const a = acceptPushToken(body.json, { dirOf: (project) => (accepted = pushProject(project))?.dir ?? null, tokens: pushWire.tokens, now, log });
    if (a.status !== 204) return pushRefusal(res, a.status, a.error);
    res.writeHead(204, { "cache-control": "no-store" });
    res.end();
    // --- After the answer: the worker takes it from here. The request never waits for a push. ---
    if (accepted) pushTokenAccepted(accepted, a.change);
  }
  /** `GET /v1/git/push/status?project=`: where one project's push stands. Read from the push's own files; it starts nothing. Never the token and never its expiry time. */
  function handlePushStatus(res: ServerResponse, url: URL) {
    const p = pushProject(url.searchParams.get("project"));
    if (!p) return pushRefusal(res, 404, "unknown-project");
    return json(res, 200, pushStatusNow(p));
  }

  // --- GitHubSync push worker (PR4b-2): pushes a saved commit to the linked repository, off the turn path. ---
  // One project = one push folder (pushStateDir); the queue, the link, the lock, the backoff and the event count are all kept by that folder. Folders are independent.
  // What is on disk (the link, the queue, the log) is the truth and survives a restart; what is here is only "what runs right now", and is gone with the process.
  interface PushRunState {
    /** The worker of this folder is at work (at most one at a time). */
    running: boolean;
    /** A pushOnce is running now: the status says "pushing". */
    pushing: boolean;
    /** Something asked for a run while one was at work: it runs once more after. */
    again: boolean;
    /** The wait for the next try. */
    timer: NodeJS.Timeout | null;
    /** GitHub refused the last token as not signed in. One new token is asked for; a second refusal in a row stops the link. Back to false after a push that went through. */
    authRefused: boolean;
    /** Counts the events of this folder. */
    seq: number;
    /** When the last token request went out (the bridge's clock), or null. A request that reached no stream does not set it. */
    askedAt: number | null;
    /** The streams the outstanding token request went to. Empty when none is outstanding: nothing was asked yet, a token came since, or the repeat time is up. */
    askedTo: Turn[];
    /** The one wait of this folder for its next token request: the repeat of a request that got no answer, or the end of the 30 s cap. */
    askTimer: NodeJS.Timeout | null;
    /** Stopped for a reason that is not written in the link (the push home holds something). Looked at again on every run. */
    stop: PushStop | null;
  }
  const pushRuns = new Map<string, PushRunState>();
  let pushClosed = false;
  const pushRunOf = (dir: string): PushRunState => {
    let st = pushRuns.get(dir);
    if (!st) {
      st = { running: false, pushing: false, again: false, timer: null, authRefused: false, seq: 0, askedAt: null, askedTo: [], askTimer: null, stop: null };
      pushRuns.set(dir, st);
    }
    return st;
  };
  /** The commit the bridge's own save last wrote for a project (its verified tip), or null. The project's .git is not opened for it. */
  const pushHeadOf = (p: PushProject): string | null => readVerifiedTip(verifiedTipFile(gitPrivateDir, p.gitDir));
  /** Where a project's push stands now: the files, plus what only this process knows (a token is held, a push runs, a stop). */
  function pushStatusNow(p: PushProject): PushStatus {
    const st = pushRuns.get(p.dir);
    return pushStatusOf({ project: p.name, dir: p.dir, tokenHeld: pushWire.tokens.held(p.dir), head: pushHeadOf(p), pushing: st?.pushing ?? false, stop: st?.stop ?? null, seq: st?.seq ?? 0 });
  }
  /** The turns of this project whose stream can still take an event. Never a turn of another project. */
  const pushStreams = (p: PushProject): Turn[] => [...turns.values()].filter((t) => !t.closed && t.proj !== null && t.proj.path === p.path);
  /**
   * Tells every open turn stream of the project one push event, with the whole status and the folder's event number in it (so reading one twice, or out of order, does no harm).
   * With no stream open nothing is sent and nothing is kept for later: `GET /v1/git/push/status` is the truth.
   */
  function pushTell(p: PushProject, event: "git_push_queued" | "git_pushed" | "git_push_error", data: Record<string, unknown>): void {
    const st = pushRunOf(p.dir);
    st.seq += 1;
    const payload = { project: p.name, ...data, seq: st.seq, status: pushStatusNow(p) };
    for (const t of pushStreams(p)) {
      try {
        t.send(event, payload);
      } catch {
        /* a stream that just closed */
      }
    }
  }
  /**
   * Asks the page for a token: `git_push_token_request {project}` on the project's open turn streams. Three rules keep one page from being asked again and again:
   *   1. One request is outstanding per project. While a stream that got it is still open, no other goes out (that page has it). A stream that opens after the ones that got
   *      it have closed gets it again: its page never saw it.
   *   2. At most one request per project per PUSH_ASK_WAIT_MS (30 s), whatever the streams do. A request that the cap holds back is sent when the 30 s are over, if the commit still waits.
   *   3. With no stream open nothing is sent, and nothing counts as asked: the queue waits on disk.
   * WHY: a page that opens many streams (a tab that reloads, a script) must not turn each one into a request for a token; each token costs a call to the token server.
   * An outstanding request is repeated after PUSH_ASK_AGAIN_MS while the wait goes on.
   *
   * @returns {boolean} True when a request was sent
   */
  function pushAsk(p: PushProject): boolean {
    const st = pushRunOf(p.dir);
    const to = pushStreams(p);
    if (to.length === 0) return false;
    if (st.askedTo.some((t) => !t.closed)) return false;
    const t = now();
    if (st.askedAt !== null && t - st.askedAt < PUSH_ASK_WAIT_MS) {
      // Held back by the cap. The wait is at least a second: a clock that does not move must not make a timer that fires again and again.
      pushAskTimer(p, st, Math.max(1000, st.askedAt + PUSH_ASK_WAIT_MS - t));
      return false;
    }
    st.askedAt = t;
    st.askedTo = [...to];
    for (const turn of to) {
      try {
        turn.send("git_push_token_request", { project: p.name });
      } catch {
        /* a stream that just closed */
      }
    }
    pushAskTimer(p, st, PUSH_ASK_AGAIN_MS);
    return true;
  }
  /** Sets the one timer of a folder for its next token request (never two). When it fires, nothing is outstanding any more and the worker looks at the commit again. */
  function pushAskTimer(p: PushProject, st: PushRunState, ms: number): void {
    if (st.askTimer) clearTimeout(st.askTimer);
    st.askTimer = setTimeout(() => {
      st.askTimer = null;
      st.askedTo = [];
      kickPush(p);
    }, ms);
    st.askTimer.unref();
  }
  /** Sets the one wait of a folder for its next try (never two). Unref'd: it does not keep the bridge's process alive. */
  function pushWait(p: PushProject, st: PushRunState, at: number): void {
    if (st.timer) clearTimeout(st.timer);
    // setTimeout takes 31 bits of ms at most; a longer wait is looked at again when that much has passed.
    st.timer = setTimeout(() => {
      st.timer = null;
      kickPush(p);
    }, Math.min(Math.max(0, at - now()), 2 ** 31 - 1));
    st.timer.unref();
  }
  /** Marks the link broken with the outcome class that stopped it, and drops the token: nothing is pushed until a token for the same repository is accepted again. */
  function pushBreakLink(p: PushProject, link: PushLink, reason: PushCode): void {
    pushWire.tokens.drop(p.dir);
    try {
      writePushLink(p.dir, { repoId: link.repoId, fullName: link.fullName, state: "broken", reason, at: now() });
    } catch (e) {
      log(`git push in ${cleanForLog(p.name)}: the link could not be marked broken (${String((e as ErrLike)?.code ?? "error")})`);
    }
  }
  /**
   * Starts the worker of one project, or notes that it must run once more when it is already at work. Returns at once: no turn and no request waits for a push.
   * WHY one at a time per folder: two gits pushing one project would race for the same branch, and the queue has one entry.
   */
  function kickPush(p: PushProject): void {
    if (pushClosed) return;
    const st = pushRunOf(p.dir);
    if (st.running) {
      st.again = true;
      return;
    }
    st.running = true;
    void (async () => {
      try {
        do {
          st.again = false;
          await pushRun(p, st);
        } while (st.again && !pushClosed);
      } catch (e) {
        // The worker catches its own errors: a push that fails is never a turn's or a request's error.
        log(`git push in ${cleanForLog(p.name)}: ${cleanForLog(withoutAbsolutePaths(String((e as ErrLike)?.message ?? e), { folder: p.path, privateDir: gitPrivateDir }))}`);
      } finally {
        st.running = false;
        st.pushing = false;
      }
    })();
  }
  /** One run of a project's worker: looks at the link, the queue, the token and the wait, in that order, and pushes when all four allow it. */
  async function pushRun(p: PushProject, st: PushRunState): Promise<void> {
    const name = cleanForLog(p.name);
    if (st.timer) {
      clearTimeout(st.timer);
      st.timer = null;
    }
    // --- The link: none, not believed or broken ends the run. No token is asked for a link that is not good. ---
    const link = readPushLink(p.dir).link;
    if (!link || link.state !== "linked") return;
    // --- The queue ---
    const q = readPushQueue(p.dir);
    if (q.problem) log(`git push in ${name}: ${q.problem}; it is not used`);
    const entry = q.entry;
    if (!entry) return;
    // --- A commit whose push ended in a failure that is not tried again waits for a newer commit; no token is asked for it ---
    if (pushFailedOf(entry)) return;
    // --- The token: none (or one inside its last 5 minutes, which the store no longer gives) means ask the page and wait ---
    const held = pushWire.tokens.get(p.dir);
    if (!held) {
      pushAsk(p);
      pushTell(p, "git_push_queued", { sha: entry.sha, reason: "no-token" });
      return;
    }
    // --- The wait after a failed try ---
    if (entry.nextAttemptAt > now()) {
      pushWait(p, st, entry.nextAttemptAt);
      pushTell(p, "git_push_queued", { sha: entry.sha, reason: "backoff" });
      return;
    }
    // --- The repository: the token's, the link's and the queued commit's must be one (repoGuard is the only compare) ---
    if (!repoGuard({ repoId: link.repoId }, { id: held.repoId }).ok || !repoGuard({ repoId: entry.repoId }, { id: held.repoId }).ok) {
      settleAttempt(p.dir, { sha: entry.sha, code: "link-broken", nextAttemptAt: now(), attempts: entry.attempts + 1 });
      pushBreakLink(p, link, "link-broken");
      log(`git push in ${name}: the token, the link and the waiting commit do not name one repository; nothing was pushed`);
      pushTell(p, "git_push_error", { sha: entry.sha, reason: "link-broken", retry: false });
      return;
    }
    // --- The push child's home: something in it stops the push here, with the names in the log (never the content). It is emptied at the next bridge start only. ---
    const home = pushHomeDir(p.dir);
    if (home.notEmpty) {
      if (st.stop !== "push-home-not-empty") log(`git push in ${name}: the push home is not empty, so nothing is pushed: ${fs.readdirSync(home.path).slice(0, 10).map((n) => cleanForLog(n)).join(", ")}`);
      st.stop = "push-home-not-empty";
      pushTell(p, "git_push_queued", { sha: entry.sha, reason: "stopped" });
      return;
    }
    st.stop = null;
    // --- The try is counted BEFORE it starts. WHY: a bridge that is killed in the middle of a try would otherwise leave the count as it was, and a push that kills its bridge every time would never back off. ---
    // The wait written now is the one the next try gets if this one never ends; the end of the try writes the real one.
    const counted = markAttempt(p.dir, { sha: entry.sha, code: entry.lastCode, nextAttemptAt: now() + pushBackoffMs(entry.attempts + 1, opts.push?.rand) });
    // A newer commit took the queue's place since it was read: that one is pushed by the run that follows.
    if (!counted) {
      st.again = true;
      return;
    }
    const attempts = counted.attempts;
    // --- Push. The whole run ends well before the token does: the store gives a token only with 5 minutes left, and the run has PUSH_RUN_MAX_MS. ---
    st.pushing = true;
    let r: PushResult;
    try {
      r = await pushOnce({
        folder: p.path, sha: entry.sha,
        // The name is the link's (a rename on GitHub keeps the id and changes the name; the queued entry may hold the older one).
        repo: { id: entry.repoId, fullName: link.fullName },
        token: held.token, privateDir: gitPrivateDir, now, env, proxy: pushWire.proxy, gitBin: opts.gitBin,
        keepOutOfPath: workspace ? gitKeepOut(workspace.path) : undefined, children: gitChildren, log,
        deadlineAt: Date.now() + (opts.push?.runMaxMs ?? PUSH_RUN_MAX_MS),
        ...(opts.push?.minStartMs !== undefined ? { minStartMs: opts.push.minStartMs } : {}),
        ...(opts.push?.remoteBase !== undefined ? { remoteBase: opts.push.remoteBase } : {}),
        ...(opts.push?.remoteHttpBase !== undefined ? { remoteHttpBase: opts.push.remoteHttpBase } : {}),
        ...(opts.push?.run !== undefined ? { run: opts.push.run } : {}),
      });
    } finally {
      st.pushing = false;
    }
    // The bridge is closing and ended the git itself: that is no answer of GitHub. The try stays counted, as a kill would leave it (the count was written before the try), and the queue is kept for the next start.
    if (pushClosed) return;
    const logRow = (outcome: "pushed" | PushCode, branch?: string) => {
      try {
        appendPushLog(p.dir, { at: Math.max(0, Math.floor(now())), sha: entry.sha, outcome, ...(branch !== undefined ? { branch } : {}), ms: Math.max(0, Math.floor(r.ms)), attempts });
      } catch (e) {
        log(`git push in ${name}: the push log could not be written (${String((e as ErrLike)?.code ?? "error")})`);
      }
    };
    // --- It went through (to main, or to the day's sync branch when main holds other history) ---
    if (r.pushed) {
      logRow("pushed", r.branch);
      clearPushQueue(p.dir, entry.sha);
      st.authRefused = false;
      log(`git push in ${name}: pushed to ${r.branch} in ${r.ms} ms`);
      pushTell(p, "git_pushed", { sha: entry.sha, ref: `refs/heads/${r.branch}`, fallback: r.branch !== "main" });
      // A newer commit was saved while this one travelled: it goes next.
      if (readPushQueue(p.dir).entry) st.again = true;
      return;
    }
    logRow(r.code);
    log(`git push in ${name}: ${r.code}: ${cleanForLog(r.detail)}`);
    // --- Not signed in: the token is dropped. The first time one new token is asked for, and it is not a failed try. A second refusal in a row stops the link. ---
    if (r.code === "auth") {
      pushWire.tokens.drop(p.dir);
      if (!st.authRefused) {
        st.authRefused = true;
        // Not a failed try: the count goes back to what it was, and the commit is due at once when the new token comes.
        settleAttempt(p.dir, { sha: entry.sha, code: entry.lastCode, nextAttemptAt: now(), attempts: entry.attempts });
        pushTell(p, "git_push_error", { sha: entry.sha, reason: "auth", retry: true });
        // The request goes out when the 30 s cap allows (pushAsk); the earlier request was answered, so it is no longer outstanding.
        pushAsk(p);
        return;
      }
      settleAttempt(p.dir, { sha: entry.sha, code: "auth", nextAttemptAt: now() });
      pushBreakLink(p, link, "auth");
      pushTell(p, "git_push_error", { sha: entry.sha, reason: "auth", retry: false });
      return;
    }
    // --- Words nobody knows: the same push is tried again up to PUSH_UNKNOWN_RETRIES times, then the state is "failed" with the raw class. The link is NOT marked broken. ---
    if (r.code === "unknown") {
      // The count of this run of unknowns: a try after another class starts it at 1 (the queue file has no field of its own for it).
      const run = entry.lastCode === "unknown" ? attempts : 1;
      if (run > PUSH_UNKNOWN_RETRIES) {
        settleAttempt(p.dir, { sha: entry.sha, code: "unknown", nextAttemptAt: now(), attempts: run });
        pushTell(p, "git_push_error", { sha: entry.sha, reason: "unknown", retry: false });
        return;
      }
      const next = now() + pushBackoffMs(run, opts.push?.rand);
      settleAttempt(p.dir, { sha: entry.sha, code: "unknown", nextAttemptAt: next, attempts: run });
      pushWait(p, st, next);
      pushTell(p, "git_push_error", { sha: entry.sha, reason: "unknown", retry: true, nextAttemptAt: new Date(next).toISOString() });
      return;
    }
    // --- The network, a time limit, a busy server: the same push is tried again after a growing wait ---
    if (r.retry) {
      const next = now() + pushBackoffMs(attempts, opts.push?.rand);
      settleAttempt(p.dir, { sha: entry.sha, code: r.code, nextAttemptAt: next });
      pushWait(p, st, next);
      pushTell(p, "git_push_error", { sha: entry.sha, reason: r.code, retry: true, nextAttemptAt: new Date(next).toISOString() });
      return;
    }
    // --- The repository is gone (or the app was removed from it, which GitHub answers the same way): the link is marked broken. The queue is kept; a token for the same repository links again and gives one try. ---
    if (r.code === "link-broken") {
      settleAttempt(p.dir, { sha: entry.sha, code: r.code, nextAttemptAt: now() });
      pushBreakLink(p, link, r.code);
      pushTell(p, "git_push_error", { sha: entry.sha, reason: r.code, retry: false });
      return;
    }
    // --- GitHub's own rule said no (too large, a secret, a protected branch): a retry would get the same answer, so the state is "failed" with that class. The link stays good; a newer commit is tried. ---
    settleAttempt(p.dir, { sha: entry.sha, code: r.code, nextAttemptAt: now() });
    pushTell(p, "git_push_error", { sha: entry.sha, reason: r.code, retry: false });
  }
  /**
   * After a token was accepted (acceptPushToken): a token that made the link, or linked a broken one again, puts the saved head in the queue (so a project that was saved
   * before it was linked is pushed, and a stopped one gets its one try); then the worker starts. Never throws.
   */
  function pushTokenAccepted(p: PushProject, change: "created" | "same" | "renamed" | "relinked"): void {
    // The page answered: the request is no longer outstanding (a later one is held only by the 30 s cap).
    pushRunOf(p.dir).askedTo = [];
    try {
      if (change === "created" || change === "relinked") {
        const head = pushHeadOf(p);
        const link = readPushLink(p.dir).link;
        if (link && head !== null && /^[0-9a-f]{40}$/.test(head)) enqueuePush(p.dir, { repoId: link.repoId, fullName: link.fullName, sha: head }, now());
      }
    } catch (e) {
      log(`git push in ${cleanForLog(p.name)}: the saved commit could not be queued (${String((e as ErrLike)?.code ?? "error")})`);
    }
    kickPush(p);
  }
  /**
   * The one place a save tells the push about itself, and what `git_saved.pushed` says. Both saves of a turn (changes made outside the chat, and the turn's own) come through here.
   *   - "no-link": the project has no link (or it is the code folder itself, which is never linked). Nothing is queued, no file is made, nothing is asked.
   *   - a new commit in a linked project is queued: "pushing" when the push can start now (linked, a token held, no wait), else "queued".
   *   - no new commit in a linked project: "pushing" while a push runs, "queued" while a commit waits, else "pushed".
   * It queues and starts the worker and returns: the turn never waits for a push. Never throws.
   */
  function pushAfterSave(proj: { path: string; name: string } | null, commit: unknown): "no-link" | "queued" | "pushing" | "pushed" {
    if (!proj) return "no-link";
    let linked = false;
    try {
      const p = pushProjectOf(proj);
      if (!p) return "no-link";
      const link = readPushLink(p.dir).link;
      if (!link) return "no-link";
      linked = true;
      const st = pushRunOf(p.dir);
      if (typeof commit === "string" && /^[0-9a-f]{40}$/.test(commit)) {
        // While the link is broken the commit is queued all the same, so nothing is lost: it goes when the link is good again.
        const entry = enqueuePush(p.dir, { repoId: link.repoId, fullName: link.fullName, sha: commit }, now());
        const canStart = link.state === "linked" && st.stop === null && pushWire.tokens.held(p.dir) && entry.nextAttemptAt <= now();
        kickPush(p);
        return canStart ? "pushing" : "queued";
      }
      return st.pushing ? "pushing" : readPushQueue(p.dir).entry ? "queued" : "pushed";
    } catch (e) {
      log(`git push in ${cleanForLog(proj.name)}: the saved commit could not be queued (${String((e as ErrLike)?.code ?? "error")})`);
      return linked ? "queued" : "no-link";
    }
  }
  /** A turn stream of a project just opened: when a commit of that project waits for a token, the page is asked for one unless a stream that got the request is still open or the 30 s cap holds it (pushAsk). Never throws. */
  function pushStreamOpened(turn: Turn): void {
    try {
      if (!turn.proj) return;
      const p = pushProjectOf(turn.proj);
      if (p && pushStatusNow(p).needsToken) pushAsk(p);
    } catch {
      /* the push never stands in a turn's way */
    }
  }
  /** At close: no new run starts, every wait is cleared, and a git of a push that still runs is ended with the saves' gits (it is in gitChildren). The queue stays on disk. */
  function closePush(): void {
    pushClosed = true;
    for (const st of pushRuns.values()) {
      if (st.timer) clearTimeout(st.timer);
      if (st.askTimer) clearTimeout(st.askTimer);
      st.timer = null;
      st.askTimer = null;
    }
  }
  // At start: a push home that holds anything is emptied and named in the log (during a run it stops the push instead).
  sweepPushHomes(gitPrivateDir, log);
  // At start too: the private git folders of pushes that a killed bridge left (dead pid and more than an hour old).
  sweepPushGitDirs(gitPrivateDir, { log });

  /** The per-project git save switch (default on): `{ project?, sync? }` reads it, or sets it when `sync` is a boolean. No project = the code folder itself. */
  async function handleGitSync(req: IncomingMessage, res: ServerResponse) {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
    }
    if (body.sync !== undefined && typeof body.sync !== "boolean") return json(res, 400, { error: "sync must be true or false." });
    if (body.project !== undefined && body.project !== null && typeof body.project !== "string") return json(res, 400, { error: BAD_REQUEST });
    recheckSavedFolder();
    if (workspace) folderStillGood();
    if (!workspace) return noFolder(res);
    let folder = workspace.path;
    let name: string | null = null;
    if (typeof body.project === "string") {
      const p = resolveProject(body.project);
      if (!p) return json(res, 400, { error: NO_SUCH_PROJECT });
      folder = p.path;
      name = p.name;
    }
    if (typeof body.sync === "boolean") {
      const was = gitOff.has(folder);
      if (body.sync) gitOff.delete(folder);
      else gitOff.add(folder);
      if (!saveGitOff()) {
        if (was) gitOff.add(folder);
        else gitOff.delete(folder);
        return json(res, 500, { error: "The switch could not be saved on this computer, so it was not changed." });
      }
    }
    return json(res, 200, { project: name, sync: !gitOff.has(folder) });
  }

  async function handleProjectCreate(req: IncomingMessage, res: ServerResponse) {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
    }
    recheckSavedFolder();
    if (workspace) folderStillGood();
    if (!workspace) return noFolder(res);
    if (dialogOpen) return json(res, 409, { error: "A folder dialog is open on this computer. Finish it first." });
    const name = body.name;
    if (!projectNameOk(name)) return json(res, 400, { error: "name must be 1 to 64 letters, digits, dots, dashes or underscores, starting with a letter or digit." });
    const exists = "A project with this name already exists.";
    const ci = (opts.pathPlatform ?? platform) === "darwin" || (opts.pathPlatform ?? platform) === "win32";
    try {
      if (ci && fs.readdirSync(workspace.path).some((e) => e.toLowerCase() === name.toLowerCase())) return json(res, 409, { error: exists });
      fs.mkdirSync(path.join(workspace.path, name), { mode: 0o700 });
    } catch (e) {
      if ((e as ErrLike).code === "EEXIST") return json(res, 409, { error: exists });
      return json(res, 500, { error: `Could not make the project: ${(e as ErrLike)?.message ?? e}` });
    }
    // A repo before any turn (friction 47), so the selective-commit step can run and the deny on .git hooks, config and
    // info/attributes (gitPlaces) covers it: that deny is computed from repos that exist when a turn starts.
    // `--template=` copies no template, so no hooks arrive from the person's git setup; the config files of the person
    // are not read, and `core.hooksPath` is pinned off, so nothing in the environment can add a hook either.
    // GIT_CONFIG_GLOBAL points at an empty place so the person's global git config is not read (their init.defaultBranch, core.hooksPath
    // or any other setting must not shape this repo). On Windows that place is "NUL", not os.devNull: os.devNull there is `\\.\nul`, and
    // Git for Windows 2.56.1 cannot open it ("fatal: unable to access '\\.\nul': Invalid argument", measured on GitHub's Windows runner,
    // run 46016776658), so git init failed and no repo was made. Git's own words go into the log line below.
    // The same git and the same environment as a save: found by name outside every place a turn may write (a planted `git` there would run in the bridge's own name), and
    // with every GIT_* of the bridge's environment dropped (a GIT_DIR, GIT_CONFIG_PARAMETERS or GIT_EXEC_PATH would steer this init; review of #301, F2).
    try {
      const projectDir = path.join(workspace.path, name);
      // Also with a git given by a test (opts.gitBin): the PATH its children get is the filtered one either way (a planted `git` in a folder of the PATH would be found by a program that git starts by name); only the choice of the git itself is the test's.
      const found = findGitByName({ env, platform: process.platform, folder: projectDir, keepOut: gitKeepOut(workspace.path) });
      if (opts.gitBin === undefined && (found.bin === null || !found.value)) throw new Error("git is not installed on this computer (or not on the bridge's PATH)");
      const nul = gitEmptyFile(gitPrivateDir);
      execFileSync(opts.gitBin ?? found.bin!, ["-c", "core.hooksPath=/dev/null", "init", "--quiet", "--template=", projectDir], {
        stdio: ["ignore", "ignore", "pipe"], timeout: 10_000, encoding: "utf8",
        env: { ...gitHardenedEnv(withGitPath(env, found, process.platform), GIT_DEFAULT_IDENTITY, nul), GIT_TEMPLATE_DIR: "" },
      });
    } catch (e) {
      const err = e as ErrLike & { status?: number | null; stderr?: unknown };
      const words = typeof err.stderr === "string" ? cleanForLog(err.stderr.trim().slice(0, 300)) : ""; // git's words are not ours: no line break of theirs may start a second log line
      log(`project ${name}: git init failed: ${cleanForLog(err.status ?? err.code ?? err.message ?? e)}${words ? `: ${words}` : ""}`);
    }
    // 0.3.22: the default .gitignore too, so the person's own git (and a later push) leaves node_modules, .env and keys out.
    try {
      fs.writeFileSync(path.join(workspace.path, name, ".gitignore"), DEFAULT_GITIGNORE.join("\n") + "\n", { flag: "wx", mode: 0o644 });
    } catch (e) {
      log(`project ${name}: .gitignore not written: ${(e as ErrLike)?.code ?? (e as ErrLike)?.message ?? e}`);
    }
    opts.beforeProjectNpmrc?.(path.join(workspace.path, name));
    let npmrc = false;
    try {
      fs.writeFileSync(path.join(workspace.path, name, ".npmrc"), PROJECT_NPMRC_TEXT, { flag: "wx", mode: 0o644 });
      npmrc = true;
    } catch (e) {
      log(`project ${name}: .npmrc not written: ${(e as ErrLike)?.code ?? (e as ErrLike)?.message ?? e}`);
    }
    return json(res, 200, { name, npmrc }); // the answer's shape is unchanged: a failed git init is only logged
  }

  async function handleCreate(req: IncomingMessage, res: ServerResponse) {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
    }
    const name = body.name;
    if (!folderNameOk(name)) return json(res, 400, { error: "name must be 1 to 64 letters, digits, spaces, dots, dashes or underscores." });
    if (codeChildAlive()) return json(res, 409, runningAnswer());
    if (dialogOpen) return json(res, 409, { error: "A folder dialog is open on this computer. Finish it first." });
    recheckSavedFolder();
    if (workspace) folderStillGood();
    const target = path.join(home, name);
    const exists = `The folder ~/${name} already has files. Choose it with the folder dialog instead.`;
    let made = false;
    try {
      const st = fs.lstatSync(target);
      if (!st.isDirectory() || fs.readdirSync(target).length > 0) return json(res, 409, { error: exists });
    } catch (e) {
      if ((e as ErrLike).code !== "ENOENT") return json(res, 500, { error: `Could not look at ~/${name}: ${(e as ErrLike)?.message ?? e}` });
      try {
        fs.mkdirSync(target, { mode: 0o700 });
        made = true;
      } catch (e2) {
        return json(res, 500, { error: `Could not make ~/${name}: ${(e2 as ErrLike)?.message ?? e2}` });
      }
    }
    const v = checkFolder(target);
    if (!v.ok) {
      if (made) {
        try {
          fs.rmdirSync(target); // only the empty folder this request just made
        } catch {
          /* left as it is */
        }
      }
      return json(res, 422, { error: v.reason });
    }
    if (!(await switchTo(v))) return json(res, 500, { ...previewNotClosed, name: v.name, path: v.path });
    return json(res, 200, { name: v.name, path: v.path });
  }

  // ---- opening the code folder (or a project) in Finder / Explorer ------------------------------------------------
  const OPEN_PER_MIN = 10;
  const openStamps = new Map<string, number[]>();
  const canOpenFolder = () => !!opts.openFolder || platform === "darwin" || platform === "win32" || (opts.which ?? onPath)("xdg-open");
  async function handleOpenFolder(req: IncomingMessage, res: ServerResponse) {
    if (updating()) return json(res, 409, UPDATING);
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
    }
    if (updating()) return json(res, 409, UPDATING);
    recheckSavedFolder();
    if (workspace) folderStillGood();
    if (!workspace) return noFolder(res);
    if (!canOpenFolder()) return json(res, 501, { error: "This computer cannot open folders from the bridge." });
    let target = workspace.path;
    if (body.project !== undefined && body.project !== null) {
      if (!projectNameOk(body.project)) return json(res, 400, { error: "project must be a plain folder name." });
      const cand = path.join(workspace.path, body.project);
      let real: string;
      try {
        if (!fs.statSync(cand).isDirectory()) return json(res, 404, { error: NO_SUCH_PROJECT });
        real = realPath(cand);
      } catch {
        return json(res, 404, { error: NO_SUCH_PROJECT });
      }
      if (!within(real)) return json(res, 400, { error: "That folder is outside the code folder." });
      target = real;
    }
    // At most OPEN_PER_MIN opens a minute for each pairing.
    const me = callerKey(req);
    const t = now();
    const recent = (openStamps.get(me) ?? []).filter((x) => t - x < 60_000);
    if (recent.length >= OPEN_PER_MIN) {
      openStamps.set(me, recent);
      return json(res, 429, { error: "Too many folder opens. Wait a minute." });
    }
    recent.push(t);
    openStamps.set(me, recent);
    try {
      await (opts.openFolder ?? ((abs) => systemOpenFolder(platform, abs)))(path.resolve(target));
    } catch {
      return json(res, 500, { error: "The folder could not be opened." });
    }
    return json(res, 200, { opened: true });
  }

  // ---- routing -----------------------------------------------------------------------------------------------------
  // ---- self-update (POST /v1/update; the pure checks and the pipeline are above, in runUpdate) ----
  const updateStateDir = opts.stateDir ?? path.join(home, ".gilb-claude-code-bridge");
  const updateFile = (): string => {
    try {
      return fs.realpathSync(fileURLToPath(import.meta.url));
    } catch {
      return fileURLToPath(import.meta.url);
    }
  };
  /** The path the person ran, as given (process.argv[1]), when it names this bridge file; else the file itself. A symlink there is refused. */
  const updateRunPath = (): string => {
    try {
      const a = process.argv[1];
      if (a && samePath(fs.realpathSync(a), updateFile(), platform)) return path.resolve(a);
    } catch {
      /* not started as a program */
    }
    return updateFile();
  };
  /** The real update dependencies, with whatever a test replaced. */
  const realUpdateDeps = (): UpdateDeps => ({
    origin: UPDATE_ORIGIN, keys: UPDATE_KEYS, running: BRIDGE_BUILD, file: updateFile(), runPath: updateRunPath(), stateDir: updateStateDir,
    fetch: realFetch, fs: realFs, selfTest: realSelfTest, now: () => new Date(), random: () => crypto.randomBytes(6).toString("hex"),
    log: (l) => log(l),
    ...opts.updateDeps,
  });
  const supervisedNow = (): boolean => {
    let supervisorJson: string | null = null;
    if (!env.GILB_BRIDGE_SUPERVISED && platform === "win32") {
      try { supervisorJson = fs.readFileSync(path.join(updateStateDir, "supervisor.json"), "utf8"); } catch { /* none */ }
    }
    return isSupervised(env, { label: opts.label ?? DEFAULT_LABEL, supervisorJson, now: Date.now(), pid: process.pid });
  };
  const UPDATE_HTTP: Record<string, number> = { UpdateRunning: 409, UpdateCannotWrite: 409, UpdateOff: 501, UpdateNetwork: 502, UpdateBad: 502, UpdateSignature: 422, UpdateMismatch: 422, UpdateTooOld: 422, UpdateSelfTest: 422, UpdateDisk: 500 };
  const updateFailure = (res: ServerResponse, code: string, message: string, from: string) => {
    log(`update: ${code} (running ${from})`);
    return json(res, UPDATE_HTTP[code] ?? 500, { error: message, code });
  };
  /** Set once an automatic restart is on its way: no new turn may start. */
  let restartPending = false;
  const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  /** The end of an automatic restart: wait for a running turn (it cannot start one now, but be safe), stop what is left, close through the bridge's own close(), then exit 75. */
  async function restartAfterUpdate() {
    const pollMs = opts.updateRestart?.pollMs ?? 250;
    const capMs = opts.updateRestart?.capMs ?? 10 * 60 * 1000;
    // The deferral watches turns and code groups only, not liveChat: a chat child whose page is gone is not waited for here. closeBridge, called
    // below, stops the chat children that are left and waits for them to exit, so exit(75) never finds one still ending.
    if (turns.size > 0 || liveGroups.size > 0) {
      log("Update installed; restart deferred until the running turn ends");
      const capAt = Date.now() + capMs;
      while ((turns.size > 0 || liveGroups.size > 0) && Date.now() < capAt) await sleepMs(pollMs);
    }
    // The turns still here are cancelled the way the Stop route cancels one (so none is started again), then close() stops their children.
    for (const t of turns.values()) t.cancelRequested = true;
    for (const pid of [...liveGroups.keys()]) logTurnStop("update-restart", pid); // liveGroups, not turns: a turn whose page left is still running here
    // close() stops every child that is still running, then closes the listener; a stuck keep-alive connection cannot hold the exit longer than 3 s.
    try {
      await Promise.race([closeBridge(), sleepMs(3000)]);
    } catch (e) {
      log(`restart: close failed: ${cleanForLog((e as Error)?.name ?? "Error")}: ${cleanForLog((e as Error)?.message ?? e)}`); // one line, no stack; still exit: the new file is installed
    }
    (opts.exit ?? ((c: number) => process.exit(c)))(UPDATE_EXIT_CODE);
  }
  // ---- the access switch (0.3.19) ---------------------------------------------------------------------------------------
  /** True while the access window is open (and while ON checks what is running): no new code turn starts, no folder dialog opens, no second access window, no update. */
  let accessDialogOpen = false;
  /** Counts every lowering, so a window answered after the person switched to folder cannot raise the mode again. */
  let accessEpoch = 0;
  /** Set when "folder" could not be written down by any means: no code turn starts until it can be. */
  let accessUnsaved = false;
  const ACCESS_COOLDOWNS_MS = [30_000, 120_000];
  const ACCESS_ON_PER_HOUR = 5;
  const ACCESS_ON_PER_DAY = 10;
  const ACCESS_DENIALS_TO_LOCK = 3;
  const limitsFile = opts.stateDir ? path.join(opts.stateDir, LIMITS_FILE) : null;
  const memLimits = freshLimits();
  /** The ON counters. From the state folder with the access.json checks, every time; a file that is missing after the install started, or is not trusted, means the limit is reached for now (and a fresh file is written). */
  function getLimits(t: number): AccessLimits {
    if (!limitsFile) return memLimits;
    const r = readStrictText(limitsFile, platform, undefined, opts.winOwnerOk);
    const got = parseLimits(r.text, t);
    if (got) return got;
    log("the access limits file is missing or not trusted: ON waits 10 minutes");
    const closed = failClosedLimits(t);
    try { writeLimitsFile(limitsFile, closed); } catch { /* nothing more to do */ }
    return closed;
  }
  const saveLimits = (l: AccessLimits) => {
    if (!limitsFile) return;
    try { writeLimitsFile(limitsFile, l); } catch (e) { log(`could not save the access limits: ${(e as ErrLike)?.message ?? e}`); }
  };
  if (limitsFile && installFresh && !fileThere(limitsFile)) saveLimits(freshLimits()); // the file is made once; after that, missing means tampered
  const canAccessDialog = () => !!opts.accessDialog || platform === "darwin" || platform === "win32" || !!zenity;
  const rmMarker = (f: string | null) => { if (f) { try { fs.rmSync(f, { force: true }); } catch { /* the next start reads the marker as folder */ } } };
  /**
   * Saves the mode. Lowering that cannot be written atomically is written in place; only if that fails too, and a setting has been saved here before
   * (so a --full-access flag cannot seed again), is the file removed. `false`: none of it worked.
   */
  const saveAccess = (m: AccessMode): boolean => {
    if (!accessFile) return true; // memory only (tests, a bridge made without a state folder)
    try {
      writeAccessFile(accessFile, m, new Date(now()).toISOString());
      return true;
    } catch (e) {
      log(`could not save the access mode: ${(e as ErrLike)?.message ?? e}`);
    }
    if (m === "folder") {
      try {
        overwriteAccessFile(accessFile, "folder", new Date(now()).toISOString());
        return true;
      } catch { /* try removing it */ }
      try {
        if (seededMarker && fileThere(seededMarker)) {
          fs.rmSync(accessFile, { force: true });
          if (!fileThere(accessFile)) return true;
        }
      } catch { /* all failed */ }
    }
    return false;
  };
  /** Any code child that is still alive, in the turns table or not, or anything tagged or seen below one. */
  async function codeActivity(): Promise<"busy" | "unknown" | "free"> {
    if (codeChildAlive()) return "busy";
    const v = await livingTurnProcs();
    return !v.known ? "unknown" : v.pids.length > 0 ? "busy" : "free";
  }
  /** Folder mode now, no questions. Code turns that run in computer mode are cancelled; their process groups and everything tagged or seen below them are stopped (SIGTERM, then SIGKILL), and this waits until they are gone. */
  async function lowerAccess(): Promise<{ changed: boolean; cancelled: number; saved: boolean }> {
    const changed = accessMode !== "folder";
    accessEpoch += 1;
    accessMode = "folder";
    accessSource = "file";
    // The lowering is written down first (a marker beside access.json), so a restart after a failed save still starts in folder.
    if (loweredMarker) { try { fs.mkdirSync(path.dirname(loweredMarker), { recursive: true, mode: 0o700 }); fs.writeFileSync(loweredMarker, "1", { mode: 0o600 }); } catch { /* the folder is not writable: the start-up probe covers it */ } }
    let cancelled = 0;
    const stops: Promise<void>[] = [];
    // A folder-mode code turn that is running is not touched by a switch to folder.
    const keep = new Set<number>([...turns.values()].flatMap((t) => (t.code && !t.computer && !t.closed && t.child?.pid !== undefined ? [t.child.pid] : [])));
    for (const t of [...turns.values()]) {
      if (!t.code || !t.computer || t.parent || t.closed) continue;
      t.cancelRequested = true;
      for (const h of t.handoffs) {
        h.closed = true;
        stops.push(stopChild(h.child));
      }
      stops.push(stopChild(t.child));
      cancelled += 1;
    }
    const saved = saveAccess("folder");
    if (saved) rmMarker(loweredMarker);
    accessUnsaved = !saved;
    await Promise.all(stops);
    await killAllTracked(keep); // what left the group (setsid) or was started by a tagged helper
    return { changed, cancelled, saved };
  }
  async function handleAccess(req: IncomingMessage, res: ServerResponse) {
    if (updating()) return json(res, 409, UPDATING);
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
    }
    if (body.mode !== "folder" && body.mode !== "computer") return json(res, 400, { error: 'mode must be "folder" or "computer"' });
    if (updating()) return json(res, 409, UPDATING);
    if (body.mode === "folder") {
      const r = await lowerAccess();
      if (!r.saved) return json(res, 500, { error: "Folder mode is on now, but it could not be saved on this computer, so no code turn starts until it can be.", access: "folder", changed: r.changed, cancelled: r.cancelled, code: "AccessNotSaved" });
      return json(res, 200, { access: "folder", changed: r.changed, cancelled: r.cancelled });
    }
    // Turning it ON: never without the window, and only when nothing else is going on.
    if (accessMode === "computer") return json(res, 200, { access: "computer", changed: false });
    // The window names the page that asked: the request's own Origin, and only when it is one of the allowed apps.
    const asking = effectiveOrigin(req)?.origin;
    if (!originFitForDialog(asking) || !allowedOrigins.includes(asking)) return json(res, 403, { error: "Full access can only be asked for by an allowed app, in a browser.", code: "AccessOriginRequired" });
    if (dialogOpen) return json(res, 409, { error: "A folder dialog is open on this computer. Finish it first." });
    if (accessDialogOpen) return json(res, 409, { error: "The full access window is already open on this computer.", code: "AccessDialogOpen" });
    if (!canAccessDialog()) return json(res, 501, { error: "This computer cannot show the full access window (zenity is missing), so full access cannot be turned on from the app.", code: "AccessDialogUnavailable" });
    const t0 = now();
    const L = getLimits(t0);
    if (t0 < L.lockedUntil) return json(res, 429, { error: "Full access was refused several times, so asking is locked. Run `node bridge.mjs --access-reset` in a Terminal to unlock it (add --state-dir if this bridge has its own).", code: "AccessLocked", retryAfterSec: Math.ceil((L.lockedUntil - t0) / 1000) });
    if (t0 < L.cooldownUntil) return json(res, 429, { error: "You just said no. Try again later.", code: "AccessCooldown", retryAfterSec: Math.ceil((L.cooldownUntil - t0) / 1000) });
    L.stamps = L.stamps.filter((x) => t0 - x < DAY_MS);
    const lastHour = L.stamps.filter((x) => t0 - x < 3_600_000);
    if (lastHour.length >= ACCESS_ON_PER_HOUR) return json(res, 429, { error: "Too many requests to turn on full access. Try again later.", code: "AccessTooMany", retryAfterSec: Math.ceil((lastHour[0]! + 3_600_000 - t0) / 1000) });
    if (L.stamps.length >= ACCESS_ON_PER_DAY) return json(res, 429, { error: "Too many requests to turn on full access today. Try again tomorrow.", code: "AccessTooManyToday", retryAfterSec: Math.ceil((L.stamps[0]! + DAY_MS - t0) / 1000) });
    // From here to the answer no code turn can start (accessDialogOpen is set before anything is awaited), and nothing is awaited between the checks above and this line.
    accessDialogOpen = true;
    try {
      const TURN_RUNNING = { error: "Something the AI started is still running. Switch when it has finished.", code: "TurnRunning" };
      const busy = await codeActivity();
      if (busy === "busy") return json(res, 409, TURN_RUNNING);
      if (busy === "unknown") return json(res, 409, { error: "The bridge could not check what is running on this computer, so nothing was changed.", code: "AccessScanFailed" });
      L.stamps.push(t0);
      saveLimits(L);
      const epoch = accessEpoch;
      let result: AccessDialogResult | "failed";
      try {
        result = await (opts.accessDialog ?? ((o: string) => systemAccessDialog(platform, env, opts.accessRun, { origin: o, zenity })))(asking);
      } catch (e) {
        log(`access dialog could not open: ${cleanForLog((e as ErrLike)?.message ?? e)}`);
        result = "failed";
      }
      if (result === "failed") {
        L.stamps.pop(); // a window that could not open is not a refusal and does not count
        saveLimits(L);
        return json(res, 501, { error: "The full access window could not open on this computer, so nothing was changed.", code: "AccessDialogUnavailable" });
      }
      if (result === "timeout") {
        // No answer is not a refusal: it only waits a little, and does not count toward the lock.
        L.cooldownUntil = now() + ACCESS_COOLDOWNS_MS[0]!;
        saveLimits(L);
        return json(res, 403, { error: "Nobody answered the window on this computer, so full access stays off.", code: "AccessDenied" });
      }
      if (result !== "allow") {
        L.denials += 1;
        L.lastDenialAt = now();
        L.cooldownUntil = now() + ACCESS_COOLDOWNS_MS[Math.min(L.denials - 1, ACCESS_COOLDOWNS_MS.length - 1)]!;
        if (L.denials >= ACCESS_DENIALS_TO_LOCK) {
          L.lockedUntil = now() + DAY_MS; // three Nos in a row: asking is locked for a day (or until --access-reset)
          L.cooldownUntil = L.lockedUntil;
        }
        saveLimits(L);
        return json(res, 403, { error: "Full access was not allowed on this computer.", code: "AccessDenied" });
      }
      if (updating()) return json(res, 409, UPDATING);
      if (epoch !== accessEpoch) return json(res, 409, { error: "The mode was switched to folder while the window was open, so nothing was changed.", code: "AccessChanged" });
      const after = await codeActivity(); // checked again after Allow, before anything is written
      await opts.afterAllowScan?.();
      if (after !== "free") return json(res, 409, after === "busy" ? TURN_RUNNING : { error: "The bridge could not check what is running on this computer, so nothing was changed.", code: "AccessScanFailed" });
      // A Folder request that landed during the scan wins: checked once more, with nothing awaited between here and the write.
      if (epoch !== accessEpoch) return json(res, 409, { error: "The mode was switched to folder while the window was open, so nothing was changed.", code: "AccessChanged" });
      if (!saveAccess("computer")) return json(res, 500, { error: "Could not save the mode on this computer, so nothing was changed.", code: "AccessNotSaved" });
      rmMarker(loweredMarker);
      saveLimits({ ...L, denials: 0, cooldownUntil: 0, lockedUntil: 0 });
      accessUnsaved = false;
      accessMode = "computer";
      accessSource = "file";
      return json(res, 200, { access: "computer", changed: true });
    } finally {
      accessDialogOpen = false;
    }
  }

  async function handleUpdate(req: IncomingMessage, res: ServerResponse) {
    let body: Record<string, unknown> = {};
    try {
      body = await readBody(req);
    } catch {
      body = {}; // the body is ignored except { check: true }
    }
    if (turns.size > 0) return json(res, 409, { error: "A chat turn is still running. Update when it has finished.", code: "TurnRunning" });
    if (accessDialogOpen) return json(res, 409, { error: "The full access window is open on this computer. Answer it first.", code: "AccessDialogOpen" });
    if (liveGroups.size > 0) return json(res, 409, { error: "Something the AI started is still running. Update when it has finished.", code: "TurnRunning" });
    const deps = realUpdateDeps();
    if (body.check === true) {
      const c = await checkUpdate(deps);
      if (c.kind === "available") return json(res, 200, { current: deps.running, latest: c.manifest.version, available: true });
      if (c.kind === "current") return json(res, 200, { current: deps.running, latest: c.latest, available: false });
      return updateFailure(res, c.result.code, c.result.message, deps.running);
    }
    const r = await (opts.updateRun ?? runUpdate)(deps);
    if ("code" in r) return updateFailure(res, r.code, r.message, deps.running);
    if (!r.updated) {
      log(`update: current (running ${deps.running})`);
      return json(res, 200, { updated: false, reason: "current" });
    }
    const automatic = supervisedNow();
    if (automatic) {
      // Only when the answer has been sent: close the listener, give the client a moment to read it, then end the process.
      // The supervisor (launchd, the Windows supervisor) starts the new file with the same flags.
      restartPending = true;
      res.once("finish", () => {
        setTimeout(() => void restartAfterUpdate(), 150);
      });
    } else {
      log(`Updated to ${r.to}. Stop this window (Ctrl+C) and start the bridge again.`);
    }
    return json(res, 200, { updated: true, from: r.from, to: r.to, restart: automatic ? "automatic" : "manual" });
  }

  /** hello.update: no network, only a look at the file. */
  async function updateHello() {
    const d = realUpdateDeps();
    return { supported: d.origin.startsWith("https://") && d.keys.length > 0, supervised: supervisedNow(), canWrite: await updateCanWrite(d.fs, d.file, d), busy: isUpdateRunning() };
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (!hostOk(req)) return json(res, 403, { error: "bad host" });
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const mcp = /^\/mcp\/([0-9a-f]+)\/([0-9a-f]+)$/.exec(url.pathname);
    if (mcp) return handleMcp(req, res, mcp[1]!, mcp[2]!);

    // The local control door (`--code`): the same user, on this computer, with the token file only they can read. Never a
    // browser: a request that carries an Origin is refused, and no CORS header is ever set on this path.
    if (url.pathname === "/control/code" || url.pathname === "/control/unpair-all") {
      const tok = req.headers["x-bridge-control"];
      const want = url.pathname === "/control/code" ? "GET" : "POST";
      if (!opts.controlToken || req.headers.origin !== undefined || req.method !== want) return json(res, 403, { error: "not allowed" });
      if (typeof tok !== "string" || !same(tok, opts.controlToken)) return json(res, 401, { error: "bad control token" });
      if (want === "POST") {
        const n = pairings.size;
        pairings.clear();
        copyGuards.clear();
        savePairings();
        await lowerAccess(); // --unpair-all also puts the mode back to folder
        return json(res, 200, { removed: n });
      }
      // R2-2: the person's own way in. `--code` (this door: the control token file, no Origin) clears the wrong-guess lock and its level and hands out a FRESH code,
      // so wrong guesses from anything else can never keep the person from pairing. The 5-guess burn and the 10-minute life of a code are unchanged.
      pairLockedUntil = 0;
      pairLockLevel = 0;
      newPairing();
      return json(res, 200, { code: pairingCode });
    }

    if (req.method === "GET" && url.pathname === "/relay") {
      const { html, csp } = relayPage(allowedOrigins, opts.shipOrigin ?? SHIP_ORIGIN);
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-frame-options": "DENY",
        "content-security-policy": csp,
      });
      return res.end(html);
    }
    if (req.method === "GET" && url.pathname === "/relay.js") {
      const { script, csp } = relayPage(allowedOrigins, opts.shipOrigin ?? SHIP_ORIGIN);
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-frame-options": "DENY", "content-security-policy": csp, "x-content-type-options": "nosniff" });
      return res.end(script);
    }

    const who = effectiveOrigin(req);
    if (!who || (!who.relayed && !cors(who.origin, res))) return json(res, 403, { error: "This origin is not allowed." });
    const origin = who.origin;
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }
    if (req.method === "GET" && url.pathname === "/v1/hello") {
      const paired = hasSecret(req, origin);
      // The next use after code mode was switched off: check the saved folder again (a paired caller only, so an unpaired hello does no work on disk).
      if (paired) recheckSavedFolder();
      return json(res, 200, { bridge: "gilb-claude-code-bridge", version: BRIDGE_VERSION, build: BRIDGE_BUILD, billing: "claude-subscription", relay: true, codeTurns: true, ...(canOpenFolder() ? { openFolder: true } : {}), workspace: workspace !== null, ...(paired && !workspace && codeOff && savedFolder ? { codeModeOff: { reason: codeOff.reasonCode, message: codeOff.sentence, folderName: savedFolder.name } } : {}), codeMode: workspace ? (filesOnlyFor(accessMode) ? "files-only" : "full") : null, access: workspace ? accessMode : null, options: { ...(accessMode === "computer" && codePlatform !== "win32" ? { approvals: { mode: "sandboxed" } } : {}), ...(workspace ? { web: { search: true, fetch: "ask" } } : {}), models: [...MODEL_ALIASES], efforts: [...EFFORTS], delegateCoding: true, helpers: helperOptions(), images: { maxCount: IMAGE_MAX_COUNT, maxBytes: IMAGE_MAX_BYTES, types: [...IMAGE_TYPES] }, git: { save: true, push: true } }, // liveTurns is for a paired page only (like `update`): the unpaired hello stays the 0.3.22 answer (keepRoot S7). A page asks for `live: true` only when it is true, because an older bridge ignores `live` and runs a one-shot turn.
  ...(hasSecret(req, origin) ? { update: await updateHello(), ...(latestLimits ? { limits: latestLimits } : {}), ...(liveInputOn ? { liveTurns: true, toolClaims: true } : {}), ...(researchOff ? {} : { webHop: 1 }), access: accessMode, accessChangeable: true, accessSource, ...(accessUnsaved ? { accessSaveFailed: true } : {}) } : {}) });
    }
    if (req.method === "POST" && url.pathname === "/v1/pair") {
      if (pairLockLevel > 0 && now() - pairLastFailureAt >= PAIR_LOCK_DECAY_MS) pairLockLevel = 0;
      const waitMs = pairLockedUntil - now();
      if (waitMs > 0) return json(res, 429, { error: "Too many wrong codes. Wait, then ask for the code again.", retryAfterSec: Math.ceil(waitMs / 1000) });
      let body;
      try {
        body = await readBody(req);
      } catch (e) {
        return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
      }
      if (typeof body.code !== "string") return json(res, 400, { error: BAD_REQUEST });
      if (normCode(body.code).length === 6 && normCode(body.code) === normCode(liveCode())) {
        const secret = crypto.randomBytes(32).toString("hex");
        const t = now();
        const ph = typeof body.principalHash === "string" && /^[0-9a-f]{64}$/.test(body.principalHash) ? body.principalHash : null;
        // A relay pairing gets a key only when this very request passes the window checks (Host, real Origin, loopback socket, the ship origin behind the window).
        // The key is sent once, in this answer, to the bridge window, which keeps it and never hands it to the page.
        const relayed = who.relayed;
        const relayKey = relayed && relayWindowCheck(releaseReqFor(req, null)).ok ? crypto.randomBytes(32).toString("hex") : null;
        pairings.set(sha(secret).toString("hex"), {
          origin: origin ?? null, authOrigin: typeof req.headers.origin === "string" ? req.headers.origin : null, principalHash: ph, issued: t, lastUsed: t, saved: t,
          kind: relayed ? "relay" : "direct", relayKey, attestedOrigin: relayed ? origin ?? null : null,
        });
        while (pairings.size > maxPairings) dropOldest();
        savePairings();
        pairLockLevel = 0;
        newPairing(); // single use: the next tab needs the next code
        return json(res, 200, relayKey ? { secret, relayKey } : { secret });
      }
      pairFailures += 1;
      pairLastFailureAt = now();
      if (pairFailures >= maxPairFailures) {
        newPairing(); // brute force burns the code, and the door shuts for a while, longer each time
        pairLockLevel += 1;
        pairLockedUntil = now() + Math.min(PAIR_LOCK_BASE_MS * 2 ** (pairLockLevel - 1), PAIR_LOCK_MAX_MS);
      }
      return json(res, 401, { error: "That code is not right, or it has expired (a code lives 10 minutes). Run the bridge with --code in a terminal to see the current one." });
    }
    if (url.pathname.startsWith("/v1/")) {
      if (!hasSecret(req, origin)) return json(res, 401, { error: "Pair first." });
      if (req.method === "POST" && url.pathname === "/v1/check") return json(res, 200, { ok: true });
      if (req.method === "POST" && url.pathname === "/v1/workspace") {
        recheckSavedFolder();
        return workspace ? json(res, 200, { name: workspace.name, path: workspace.path }) : noFolder(res);
      }
      if (req.method === "POST" && url.pathname === "/v1/projects") return handleProjects(res);
      if (url.pathname === "/v1/preview") {
        if (req.method !== "POST") { res.setHeader("allow", "POST"); return json(res, 405, { error: "Use POST." }); }
        return handlePreview(req, res);
      }
      if (req.method === "POST" && url.pathname === "/v1/projects/create") return handleProjectCreate(req, res);
      if (req.method === "POST" && url.pathname === "/v1/git/sync") return handleGitSync(req, res);
      // GitHubSync push wire: behind the same pairing and origin check as /v1/turn (the line above this block), with its refusal when unpaired.
      if (url.pathname === "/v1/git/push/token") {
        if (req.method !== "POST") { res.setHeader("allow", "POST"); return json(res, 405, { error: "Use POST." }); }
        // Direct only: a request that came through the relay window is refused before a byte of its body is read. WHY: the relay keeps what it carries for its own check,
        // and the token must be kept nowhere. The status read below carries no secret and may come through the relay.
        if (who.relayed) return pushRefusal(res, 403, "relay-not-allowed", true);
        return handlePushToken(req, res);
      }
      if (url.pathname === "/v1/git/push/status") {
        if (req.method !== "GET") { res.setHeader("allow", "GET"); return json(res, 405, { error: "Use GET." }); }
        return handlePushStatus(res, url);
      }
      if (req.method === "POST" && url.pathname === "/v1/workspace/choose") return handleChoose(req, res);
      if (req.method === "POST" && url.pathname === "/v1/workspace/create") return handleCreate(req, res);
      if (req.method === "POST" && url.pathname === "/v1/workspace/open") { await closeAllPreviews(); return handleOpenFolder(req, res); }
      if (req.method === "POST" && url.pathname === "/v1/unpair") {
        dropPairing(sha(String(req.headers["x-bridge-secret"])).toString("hex"));
        savePairings();
        await closeAllPreviews();
        return json(res, 200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/v1/turn") return handleTurn(req, res);
      const liveRoute = /^\/v1\/turns\/([0-9a-f]{16})\/(events|input)$/.exec(url.pathname);
      if (liveRoute) {
        if (liveRoute[2] === "events" && req.method === "GET") return handleEvents(req, res, liveRoute[1]!, url);
        if (liveRoute[2] === "input" && req.method === "POST") return handleInput(req, res, liveRoute[1]!);
        res.setHeader("allow", liveRoute[2] === "events" ? "GET" : "POST");
        return json(res, 405, { error: liveRoute[2] === "events" ? "Use GET." : "Use POST." });
      }
      if (req.method === "POST" && url.pathname === "/v1/update") return handleUpdate(req, res);
      if (req.method === "POST" && url.pathname === "/v1/access") return handleAccess(req, res);
      if (req.method === "POST" && url.pathname === "/v1/turns") {
        const me = callerKey(req);
        const iso = (ms: number) => new Date(ms).toISOString();
        return json(res, 200, {
          turns: [...turns.values()].filter((t) => !t.parent && t.owner === me).map((t) => ({
            turnId: t.id,
            mode: t.code ? "code" : "chat",
            project: t.proj ? t.proj.name : null,
            startedAt: iso(t.startedAt),
            lastActivityAt: iso(t.lastActivityAt),
            lastActivity: t.lastActivity,
            toolCalls: t.toolCalls,
            handoffs: t.handoffCount,
            ...(t.live ? { live: true, lastSeq: t.live.log.last, background: t.live.bg.size } : {}),
            ...(t.images.length > 0 ? { images: t.images.length } : {}),
          })),
        });
      }
      if (req.method === "POST" && url.pathname === "/v1/turn/cancel") {
        let body;
        try {
          body = await readBody(req);
        } catch (e) {
          return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
        }
        const ref: string = typeof body.clientRef === "string" ? body.clientRef : "";
        const byRef = body.turnId === undefined && typeof body.clientRef === "string";
        if (typeof body.turnId !== "string" && !byRef) return json(res, 400, { error: BAD_REQUEST });
        if (byRef && !CLIENT_REF.test(ref)) return json(res, 400, { error: "clientRef is not valid." });
        const mine = callerKey(req);
        // A turn still waiting in the queue is stopped by its clientRef: it leaves the queue and never starts.
        const waiting = byRef ? turnQueue.find((x) => x.clientRef === ref && x.owner === mine) : undefined;
        if (waiting) {
          leaveTurnQueue(waiting, false, { message: "This turn was stopped.", code: "TurnCancelled" });
          return json(res, 200, { cancelled: true });
        }
        const t = byRef ? [...turns.values()].find((x) => x.clientRef === ref && x.owner === mine && !x.parent && !x.closed) : turns.get(body.turnId as string);
        // Only the pairing that started the turn may cancel it; any other gets the same answer as an unknown turn.
        if (!t || t.parent || t.closed || t.owner !== mine) {
          // A Stop that arrives before its turn exists is kept, so the turn is refused when it comes (see cancelledRefs).
          if (byRef) rememberCancelledRef(mine, ref);
          return json(res, 200, { cancelled: false });
        }
        t.cancelRequested = true;
        for (const h of t.handoffs) {
          h.closed = true;
          void stopChild(h.child);
        }
        logTurnStop("cancel", t.child?.pid);
        if (t.live) t.live.pending = []; // Stop clears what was waiting to be sent
        if (t.inputQueue) t.inputQueue.length = 0;
        void stopChild(t.child);
        return json(res, 200, { cancelled: true });
      }
      if (req.method === "POST" && url.pathname === "/v1/approval") {
        let body;
        try {
          body = await readBody(req);
        } catch (e) {
          return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
        }
        if (typeof body.turnId !== "string" || typeof body.id !== "string") return json(res, 400, { error: BAD_REQUEST });
        const t = turns.get(body.turnId);
        // Only the pairing that started the turn may answer; any other gets the same answer as an unknown question.
        const a = t && t.owner === callerKey(req) ? t.approvals.get(body.id) : undefined;
        if (!a) return json(res, 404, { error: "no such approval question" });
        if (typeof body.allow !== "boolean") return json(res, 400, { error: "allow must be true or false" });
        if (body.scope !== undefined && body.scope !== "once" && body.scope !== "turn") return json(res, 400, { error: 'scope must be "once" or "turn"' });
        if (a.answered) return json(res, 409, { error: "already answered" });
        a.settle(body.allow, undefined, body.scope === "turn" ? "turn" : "once");
        return json(res, 200, { ok: true });
      }
      if (req.method === "POST" && url.pathname.startsWith("/v1/settings/")) return handleSettings(req, res, url.pathname);
      if (req.method === "POST" && url.pathname.startsWith("/v1/actions/")) return handleActions(req, res, url.pathname);
      if (req.method === "POST" && url.pathname === "/v1/tool-claim") {
        let body;
        try {
          body = await readBody(req);
        } catch (e) {
          return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
        }
        if (typeof body.turnId !== "string" || typeof body.id !== "string" || typeof body.pageId !== "string" || !PAGE_ID.test(body.pageId)) return json(res, 400, { error: BAD_REQUEST });
        const turn = turns.get(body.turnId);
        const L = turn?.live;
        const p = turn?.pending.get(body.id);
        // The same owner rule as /v1/tool-result: another pairing's turn is answered like an unknown one. A turn without a tool context has no claims.
        if (!turn || !L || !L.toolCtx || turn.owner !== callerKey(req) || !p) return json(res, 404, { error: "No such tool call is waiting." });
        if (body.claimId !== undefined && !(typeof body.claimId === "string" && PAGE_ID.test(body.claimId))) return json(res, 400, { error: BAD_REQUEST });
        const claimAnswer = () => json(res, 200, { toolContext: { principal: L.toolCtx!.principal, fields: { ...L.toolCtx!.fields, turnId: p.platformTurnId ?? L.toolCtx!.fields.turnId }, userText: L.toolCtx!.userText }, texts: [...L.texts] });
        // ONE page runs one call, once: a second claim (another page, or the same page with another claimId) never runs it twice.
        // The one exception is the SAME page with the SAME claimId while the call is still pending: its answer was lost on the way, and it gets the same answer again (idempotent).
        if (p.claimedBy !== undefined) {
          if (body.claimId !== undefined && p.claimId === body.claimId && p.claimedBy === body.pageId) return claimAnswer();
          return json(res, 409, { error: "This tool call is already taken by a page." });
        }
        p.claimedBy = body.pageId;
        p.claimedAt = now();
        log(`tool-claim turn=${turn.id} call=${body.id} tool=${cleanForLog(p.name)} page=${body.pageId}`);
        if (typeof body.claimId === "string") p.claimId = body.claimId;
        // A page that claims without any stream open (its streams closed since) still has the grace to answer.
        if ((L.pages.get(body.pageId)?.streams ?? 0) === 0) armPage(turn, body.pageId);
        return claimAnswer();
      }
      if (req.method === "POST" && url.pathname === "/v1/tool-result") {
        let body;
        try {
          // 0.8.3: up to MAX_TURN_BODY (16 MB), not 2 MB: a tool's answer (a vault read, a lookup) is the person's own data for this turn, like a Write's content on bridge_approve.
          body = await readBody(req, MAX_TURN_BODY);
        } catch (e) {
          return json(res, (e as ErrLike).status ?? 400, { error: (e as ErrLike).message });
        }
        if (typeof body.turnId !== "string" || typeof body.id !== "string") return json(res, 400, { error: BAD_REQUEST });
        const turn = turns.get(body.turnId);
        const p = turn?.pending.get(body.id);
        // Only the pairing that started the turn may answer its calls; any other gets the same answer as an unknown turn.
        if (turn && turn.owner !== callerKey(req)) return json(res, 404, { error: "No such tool call is waiting." });
        if (turn && !p && turn.cancelled.has(body.id)) return json(res, 200, { ignored: true, reason: "cancelled" });
        if (!turn || !p) return json(res, 404, { error: "No such tool call is waiting." });
        // A live turn with claims takes the answer only from the page that claimed the call; any other answer leaves the call waiting.
        if (turn.live?.toolCtx && (typeof body.pageId !== "string" || body.pageId !== p.claimedBy)) return json(res, 409, { error: "This tool call was not claimed by this page." });
        turn.pending.delete(body.id);
        const answerText = typeof body.result === "string" ? body.result : JSON.stringify(body.result ?? null);
        // Every answer the platform gave this pairing is remembered (hashes only, memory only), so a later research brief cannot copy from it. Not the person's prompt, history or system text.
        if (!researchOff) guardFor(turn.owner).remember(answerText);
        p.resolve({ text: answerText, isError: body.isError === true });
        return json(res, 200, { ok: true });
      }
    }
    return json(res, 404, { error: "not found" });
  }

  /**
   * At start (after the lock on the state folder is ours): stop EXACTLY what an earlier run recorded in live-groups.json (a hard kill, a closed
   * Terminal, a crash): each recorded code child and descendant, only while its pid still has the start time that was recorded. Nothing is
   * found by name, text or environment.
   */
  async function sweepLeftovers() {
    if (!liveFile) return;
    let entries: [number, string][] = [];
    const roots: [number, string][] = [];
    // The owner check is skipped on Windows (it starts PowerShell): the entries only ever stop a process whose pid AND start time match, which same-user code could stop anyway.
    const r = readStrictText(liveFile, platform, undefined, () => true);
    try {
      const v = r.text === null ? null : (JSON.parse(r.text) as { groups?: unknown });
      if (v && Array.isArray(v.groups)) {
        for (const g of (v.groups as { pid?: unknown; start?: unknown; desc?: unknown }[]).slice(0, 5)) {
          if (typeof g?.pid !== "number" || !Number.isInteger(g.pid) || typeof g.start !== "string") continue;
          roots.push([g.pid, g.start]);
          entries.push([g.pid, g.start]);
          if (Array.isArray(g.desc)) for (const d of (g.desc as unknown[]).slice(0, LIVE_FILE_DESC_MAX)) if (Array.isArray(d) && typeof d[0] === "number" && Number.isInteger(d[0]) && typeof d[1] === "string") entries.push([d[0], d[1]]);
        }
      }
    } catch { /* none, or unreadable */ }
    const rows = entries.length > 0 ? await procList() : null;
    if (rows) {
      for (const pid of stillMatching(roots, rows)) if (platform !== "win32") await killGroup(pid, opts.killGraceMs); // a recorded claude that is still the same process: its group goes
      const n = stillMatching(entries, rows).length;
      if (n > 0) log(`stopping ${n} process(es) left by an earlier run`);
      await killEntries(entries);
    }
    entries = [];
    persistTracks(); // the list is empty now
  }
  /** The lock on the state folder: one bridge at a time (pid + start time). A second one refuses to start and names --state-dir. */
  const lockFile = opts.stateDir ? path.join(opts.stateDir, "bridge.lock") : null;
  let lockHeld = false;
  async function takeLock() {
    if (!lockFile) return;
    if (HELD_LOCKS.has(lockFile)) throw new Error(`another bridge in this process is already using the state folder ${opts.stateDir}. Give this one its own --state-dir.`);
    fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        // No process list here: on Windows that is a PowerShell start, which would delay the listener by seconds. The start time is added once the port is open.
        fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, start: "" }), { flag: "wx", mode: 0o600 });
        lockHeld = true;
        HELD_LOCKS.add(lockFile);
        return;
      } catch (e) {
        if ((e as ErrLike).code !== "EEXIST") throw e;
      }
      let owner: { pid?: unknown; start?: unknown } = {};
      try { owner = JSON.parse(fs.readFileSync(lockFile, "utf8")) as typeof owner; } catch { /* a damaged lock is stale */ }
      const pidOk = typeof owner.pid === "number" && Number.isInteger(owner.pid) && owner.pid !== process.pid;
      let ownerAlive = pidOk && pidAliveNow(owner.pid as number);
      // A lock with no start time that is older than a minute was left by a bridge that died before it could add one: its pid may belong to something else now.
      if (ownerAlive && owner.start === "" && Date.now() - (fs.statSync(lockFile, { throwIfNoEntry: false })?.mtimeMs ?? 0) > 60_000) ownerAlive = false;
      if (ownerAlive && typeof owner.start === "string" && owner.start !== "") {
        const rows = await procList(); // only when there is a live owner to tell apart from a recycled pid
        if (rows !== null && rows.find((r) => r.pid === owner.pid)?.start !== owner.start) ownerAlive = false;
      }
      if (ownerAlive) throw new Error(`another bridge (process ${owner.pid}) is already using the state folder ${opts.stateDir}. Give this one its own --state-dir.`);
      try { fs.rmSync(lockFile, { force: true }); } catch { /* the next attempt tells */ }
    }
    throw new Error(`could not lock the state folder ${opts.stateDir}`);
  }
  /** Adds this process's start time to the lock, off the start-up path. */
  function recordLockStart() {
    if (!lockFile || !lockHeld || platform === "win32") return; // Windows: no PowerShell for it; the pid alone holds the lock (a lock with no start time goes stale after a minute)
    void procList().then((rows) => {
      const mine = rows?.find((r) => r.pid === process.pid)?.start;
      if (mine && lockHeld) { try { fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, start: mine }), { mode: 0o600 }); } catch { /* the pid alone still holds the lock */ } }
    }, () => {});
  }
  const releaseLock = () => {
    if (lockHeld && lockFile) { HELD_LOCKS.delete(lockFile); try { fs.rmSync(lockFile, { force: true }); } catch { /* stale: the next start replaces it */ } }
    lockHeld = false;
  };
  /**
   * A stopped code turn still saves its changes (its handler runs the git save after the child is gone), and each git of that save runs with the
   * bridge's private folder as its working directory, which Windows will not let anyone remove while it runs (EBUSY on rmdir of git-private in
   * CI). So close() waits for every code turn to finish its save (at most GIT_CLOSE_WAIT_MS), then ends any git still alive and waits for its exit.
   */
  const endGitSaves = async (): Promise<void> => {
    const until = Date.now() + GIT_CLOSE_WAIT_MS;
    while ((gitQueue.size > 0 || [...turns.values()].some((t) => t.code)) && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
    await cancelRehashesOf(gitChildren); // an idle re-hash that a finished save queued is ended (a running one is waited for)
    // The exit wait keeps close()'s own limit (3 s), shorter than the 10 s a save gives it on Windows.
    if ((await endGitChildren(gitChildren, { platform: opts.platformOpts?.platform, env, taskkill: opts.platformOpts?.execFile, waitMs: GIT_CLOSE_END_MS })) === "notProven") log("git save: a git could not be proven gone at close; it may still be running");
  };
  const closeBridge = (): Promise<void> => {
    bridgeClosing = true; // from here no preview starts, even on a connection that is still open
    drainTurnQueue(); // every queued turn is ended; none starts while the bridge closes
    awakeJobs.clear();
    stopAwake(); // the jobs are about to be stopped: the Mac may sleep again
    renderAbort.abort(); // a Chrome of render_pdf still running is killed
    closePush(); // no new push starts and every wait is cleared; the queue stays on disk
    pushWire.tokens.close(); // every push token leaves memory and its timer is cleared
    closeListingDeadline = Date.now() + SNAPSHOT_CAP_MS;
    closeCapLogged = false;
    const previewsClosed = closeAllPreviews();
    const stopChat = async (c: ChildProcess) => {
      if (c.exitCode !== null || c.signalCode !== null) return;
      const gone = new Promise<void>((r) => c.once("exit", () => r()));
      // The same stop as the hang-up gives (SIGTERM, then SIGKILL after the grace), with the grace cut to what is left of the close budget, so a child
      // that ignores SIGTERM is gone when close() returns and still cannot hold close() longer than the budget.
      await withinListingBudget(Promise.all([killChild(c, env, { ...opts.platformOpts, graceMs: Math.min(opts.killGraceMs ?? KILL_GRACE_MS, listingLeft()) }), gone]));
    };
    const stopped = Promise.all([...turns.values()].map((t) => stopChild(t.child)).concat([...liveGroups.values()].map((c) => stopChild(c)), [...liveChat].map(stopChat))).then(() => killAllTracked()).then(() => previewsClosed).then(() => endGitSaves());
    return stopped.then(() => new Promise<void>((resolve) => {
      // The children are dead by now, so a response still open belongs to a dead turn. server.close() closes only the connections that are idle
      // at the moment it is called, so close those first, and give a response that is finishing its last write a short grace before cutting the rest.
      // (closeIdleConnections / closeAllConnections exist from Node 18.2; the unit allows Node >=18, so each is checked.)
      if (typeof server.closeIdleConnections === "function") server.closeIdleConnections();
      const cut = setTimeout(() => { if (typeof server.closeAllConnections === "function") server.closeAllConnections(); }, CLOSE_GRACE_MS);
      server.close(() => { clearTimeout(cut); closeListingDeadline = null; releaseLock(); resolve(); });
    }));
  };
  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      log(`error: ${e?.message ?? e}`);
      if (!res.headersSent) json(res, 500, { error: "bridge error" });
      else res.end();
    });
  });

  return {
    server,
    get port() {
      return port;
    },
    get pairingCount() {
      return pairings.size;
    },
    get pairingCode() {
      return liveCode();
    },
    /** The code folder now in use (given, stored or chosen), or null. */
    get workspacePath() {
      return workspace ? workspace.path : null;
    },
    /** The access mode now ("folder" | "computer") and where it came from. */
    get access() {
      return accessMode;
    },
    get accessSource() {
      return accessSource;
    },
    async start() {
      // Setting grants start here, after every start check: the projects folder is made now (so its identity is taken before any turn runs), and the
      // secret and the stored grants are read from disk this once. They are never read from disk again until the next start.
      if (grantBook && opts.stateDir) {
        let off = grantsOffCore(false);
        if (!off) {
          try { fs.mkdirSync(storeFolder(stateRealAtStart), { recursive: true, mode: 0o700 }); } catch { /* the check below says so */ }
          stateIds[1] = folderIdNow(storeFolder(stateRealAtStart));
          if (stateIds[1] === null) off = `The projects folder in ${opts.stateDir} could not be made, or is not a plain folder.`;
          else off = grantsOffCore(true);
        }
        if (off) latchGrantsOff(off);
        else grantBook.load();
      }
      fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
      await takeLock(); // one bridge per state folder: a second refuses here
      sweepRender();
      sweepSnapshots(); // the lock is ours, so no other bridge's snapshots are here
      try {
        return await new Promise<number>((resolve, reject) => {
          server.once("error", reject);
          server.listen(port, "127.0.0.1", () => {
            port = (server.address() as AddressInfo).port;
            // The folder is ours and so is the port: stop exactly what an earlier run recorded.
            sweepLeftovers().then(() => resolve(port), () => resolve(port));
            recordLockStart();
          });
        });
      } catch (e) {
        releaseLock();
        throw e;
      }
    },
    /** Last resort, synchronous (for `process.on("exit")`): SIGKILL each tracked code child's group and each recorded descendant, only while its start time still matches what was seen. */
    killAllSync() {
      stopAwake();
      const rows = (opts.procListSync ?? (() => listProcsSync(platform)))();
      if (!rows) return;
      const byPid = new Map(rows.map((r) => [r.pid, r]));
      for (const tr of tracks.values()) {
        if (tr.start !== "" && byPid.get(tr.pid)?.start === tr.start && platform !== "win32") { try { process.kill(-tr.pid, "SIGKILL"); } catch { /* gone */ } }
        for (const [pid, start] of tr.desc) {
          if (pid !== process.pid && byPid.get(pid)?.start === start) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
        }
      }
      releaseLock();
    },
    close() {
      return closeBridge();
    },
  };
}

// ---- always-on service (macOS LaunchAgent; Windows below) -----------------------------------------------------------------------------
export const DEFAULT_LABEL = "com.gilb.claude-code-bridge";
const defaultStateDir = (home = os.homedir()) => path.join(home, ".gilb-claude-code-bridge");
/** A label becomes part of file names and a registry value name: letters, digits, dot, dash, underscore; 1 to 64 characters; starts and ends with a letter or digit (Windows drops a trailing dot from a folder name). */
export const LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/;
const LABEL_MESSAGE = "--label may use letters, digits, dot, dash and underscore only (1 to 64 characters, starting and ending with a letter or digit).";
const badLabel = (opts: CliOptions): ServiceResult | null => (LABEL_RE.test(opts.label) ? null : { ok: false, message: LABEL_MESSAGE });

/** Reads the command line into a plain object. Unknown flags are refused by main() before this is used. */
export function parseCli(argv: string[]) {
  const val = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--") ? argv[i + 1] : undefined;
  };
  // Repeatable: every value after each --allow-origin.
  // A flag with no value, or in `--allow-origin=X` form, is NOT skipped: a missing or odd value is passed on as it is (an
  // empty string for "no value"), so normalizeOrigin refuses it out loud instead of the origin quietly not being allowed.
  const valAll = (name: string) =>
    argv.flatMap((a, i) => {
      if (a.startsWith(`${name}=`)) return [a.slice(name.length + 1)];
      if (a !== name) return [];
      return [argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--") ? argv[i + 1]! : ""];
    });
  const modes = ["--install", "--uninstall", "--status", "--code", "--unpair-all", "--access-reset", "--supervise", "--help", "-h"].filter((m) => argv.includes(m));
  // --workspace: a relative folder is taken from where the command was typed. A flag with no value gives "" so main() refuses it out loud.
  const wsRaw = valAll("--workspace")[0];
  const workspace = wsRaw === undefined ? undefined : wsRaw === "" ? "" : path.isAbsolute(wsRaw) || /^[A-Za-z]:[\\/]/.test(wsRaw) ? wsRaw : path.resolve(process.cwd(), wsRaw);
  return {
    mode: modes.length === 0 ? "run" : modes[0]!.replace(/^-+/, "") === "h" ? "help" : modes[0] === "--unpair-all" ? "unpairAll" : modes[0] === "--access-reset" ? "accessReset" : modes[0]!.replace(/^-+/, ""),
    modes,
    claude: val("--claude"),
    port: val("--port") === undefined ? undefined : Number(val("--port")),
    allowOrigins: valAll("--allow-origin"),
    allowOrigin: val("--allow-origin"),
    label: val("--label") ?? DEFAULT_LABEL,
    stateDir: val("--state-dir"),
    workspace,
    fullAccess: argv.includes("--full-access"),
    /** `--no-web`: switches off the research hand-off only (the same as GILB_NO_WEB=1). */
    noWeb: argv.includes("--no-web"),
    /** `--access folder`: lowers the saved mode (never raises it). Every value given is checked: the first that is not "folder" is kept here so main() and --install refuse it. */
    access: ((all) => all.find((v) => v !== "folder") ?? all[0])(valAll("--access")),
  };
}

export type CliOptions = ReturnType<typeof parseCli>;

const xmlEsc = (t: unknown) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The LaunchAgent plist text. Absolute node and bridge paths, the PATH that finds `claude`, always on, one log file. */
export function buildPlist({ label, node, file, args = [], pathEnv, logFile, workDir }: { label: string; node: string; file: string; args?: string[]; pathEnv: string; logFile: string; workDir: string }) {
  const items = [node, file, ...args].map((a) => `    <string>${xmlEsc(a)}</string>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlEsc(label)}</string>
  <key>ProgramArguments</key>
  <array>
${items}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xmlEsc(pathEnv)}</string>
    <key>GILB_BRIDGE_SUPERVISED</key>
    <string>1</string>
  </dict>
  <key>WorkingDirectory</key>
  <string>${xmlEsc(workDir)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>StandardOutPath</key>
  <string>${xmlEsc(logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEsc(logFile)}</string>
</dict>
</plist>
`;
}

/**
 * The absolute path of `name`: an explicit path as given, else the first executable on PATH or in the usual install folders.
 * On Windows ("win32"): PATH splits on `;`, a name without an extension is tried with each PATHEXT extension Node can start
 * (.com .exe .bat .cmd; never the extensionless `claude` script npm also writes), and the usual folders are
 * %USERPROFILE%\.local\bin (Anthropic's installer) and %APPDATA%\npm (npm -g).
 */
export function resolveBin(name: string, env: NodeJS.ProcessEnv = process.env, home = os.homedir(), platform: string = process.platform, files: NonNullable<PlatformOpts["files"]> = realFiles) {
  if (platform === "win32") {
    const W = path.win32;
    const exts = winExts(env);
    const withExt = (base: string): string[] => {
      const e = W.extname(base).toLowerCase();
      if (WIN_EXTS.includes(e) || [".js", ".cjs", ".mjs"].includes(e)) return [base];
      return exts.flatMap((x) => [base + x, base + x.toUpperCase()]);
    };
    if (/[\\/]/.test(name) || W.isAbsolute(name)) {
      const abs = W.resolve(name);
      return withExt(abs).find((f) => files.exists(f)) ?? abs;
    }
    const appData = envGet(env, "APPDATA") ?? W.join(home, "AppData", "Roaming");
    const dirs = [
      ...String(envGet(env, "PATH") ?? "").split(";").map((d) => d.trim().replace(/^"(.*)"$/, "$1")),
      W.join(home, ".local", "bin"),
      W.join(appData, "npm"),
      W.join(home, ".claude", "local"),
    ].filter((d) => d && W.isAbsolute(d)); // a relative PATH entry ("." or "bin") would mean the current folder
    for (const d of dirs) {
      const f = withExt(W.join(d, name)).find((c) => files.exists(c));
      if (f) return f;
    }
    return null;
  }
  if (name.includes("/")) return path.resolve(name);
  const dirs = [...String(env.PATH ?? "").split(":"), path.join(home, ".local", "bin"), path.join(home, ".claude", "local"), "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean);
  for (const d of dirs) {
    const f = path.join(d, name);
    try {
      fs.accessSync(f, fs.constants.X_OK);
      return f;
    } catch {
      /* next */
    }
  }
  return null;
}

/** Real launchctl, used by the CLI. Tests pass their own. Resolves { code, out }. */
export function runLaunchctl(args: string[]): Promise<LaunchctlResult> {
  return new Promise((resolve) => {
    execFile("/bin/launchctl", args, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, out: `${stdout}${stderr}`.trim() }));
  });
}

const serviceFiles = (opts: CliOptions, home: string, platform: string = process.platform) => {
  // Windows: every other label has its own state folder, so two installs never share a token, status or supervisor file.
  const stateDir = opts.stateDir ? path.resolve(opts.stateDir) : platform === "win32" && opts.label !== DEFAULT_LABEL ? `${defaultStateDir(home)}-${opts.label}` : defaultStateDir(home);
  return {
    stateDir,
    plist: path.join(home, "Library", "LaunchAgents", `${opts.label}.plist`),
    logFile: path.join(home, "Library", "Logs", opts.label === DEFAULT_LABEL ? "gilb-claude-code-bridge.log" : `${opts.label}.log`),
    statusFile: path.join(stateDir, "status.json"),
    tokenFile: path.join(stateDir, "control-token"),
    pairingsFile: path.join(stateDir, "pairings.json"),
  };
};

/**
 * `--install`: checks the subscription login first (never installs a bridge that could not start), then writes the plist
 * with the absolute node, bridge file and claude paths recorded, and (re)loads it. Installing again restarts on the new file.
 * deps: { launchctl, uid, home, nodePath, file, env, log }
 */
export async function serviceInstall(opts: CliOptions, deps: ServiceDeps): Promise<ServiceResult> {
  const { launchctl, uid, home, nodePath, file, env, log } = deps;
  const platform = deps.platform ?? process.platform;
  if (platform !== "darwin" && platform !== "win32") return { ok: false, message: "--install works on macOS only (and on Windows). On other systems start the bridge in a terminal." };
  const lbl = badLabel(opts);
  if (lbl) return lbl;
  const port0 = opts.port ?? DEFAULT_PORT;
  if (!Number.isInteger(port0) || port0 < 1 || port0 > 65535) return { ok: false, message: "--port must be a number from 1 to 65535." };
  const claudeBin = resolveBin(opts.claude ?? "claude", env, home, platform === "win32" ? "win32" : process.platform, deps.files);
  if (!claudeBin) return { ok: false, message: "Claude Code (`claude`) was not found. Install it and run `claude auth login`, then run --install again." };
  const login = await (deps.check ?? checkSubscriptionLogin)(claudeBin, env);
  if (!login.ok) return { ok: false, message: `Not installed.\n${login.reason}` };
  const port = opts.port ?? DEFAULT_PORT;
  // Persisted in the LaunchAgent: the origins the person allowed at install time (checked now, so a typo never installs).
  let extraOrigins: string[];
  try {
    extraOrigins = [...new Set<string>((opts.allowOrigins ?? (opts.allowOrigin ? [opts.allowOrigin] : [])).map(normalizeOrigin))];
  } catch (e) {
    return { ok: false, message: `Not installed.\n${(e as ErrLike).message}` };
  }
  const accessBad = accessFlagProblem(opts.access);
  if (accessBad) return { ok: false, message: `Not installed.\n${accessBad}` };
  if (platform === "win32") return installWindows(opts, deps, { claudeBin, port, extraOrigins });
  const f = serviceFiles(opts, home);
  const args = ["--port", String(port), "--claude", claudeBin, "--state-dir", f.stateDir];
  for (const o of extraOrigins) args.push("--allow-origin", o);
  if (opts.workspace) args.push("--workspace", opts.workspace);
  if (opts.noWeb) args.push("--no-web");
  const stateBad = stateDirProblem(f.stateDir, opts.workspace, home, platform);
  if (stateBad) return { ok: false, message: `Not installed.\n${stateBad}` };
  const pathEnv = [...new Set([path.dirname(nodePath), path.dirname(claudeBin), "/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"])].join(":");
  fs.mkdirSync(path.dirname(f.plist), { recursive: true });
  fs.mkdirSync(path.dirname(f.logFile), { recursive: true });
  fs.mkdirSync(f.stateDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(f.stateDir, 0o700);
  const accessSet = applyAccessFlag(f.stateDir, opts.access);
  if (!accessSet.ok) return { ok: false, message: `Not installed.\n${accessSet.message}` };
  if (opts.access === undefined) seedAccessFile(f.stateDir, opts.fullAccess, "darwin");
  if (!fs.existsSync(f.logFile)) fs.writeFileSync(f.logFile, "", { mode: 0o600 }); // the service output goes here; it never holds the pairing code (0.4.2), but keep it this user only
  fs.chmodSync(f.logFile, 0o600);
  fs.writeFileSync(f.plist, buildPlist({ label: opts.label, node: nodePath, file, args, pathEnv, logFile: f.logFile, workDir: f.stateDir }), { mode: 0o644 });
  const domain = `gui/${uid}`;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  await launchctl(["bootout", `${domain}/${opts.label}`]); // not loaded yet is fine
  // bootout returns before the old copy is gone, and a bootstrap in that gap fails with "Input/output error": wait until it is unloaded.
  for (let i = 0; i < 40; i++) {
    if ((await launchctl(["print", `${domain}/${opts.label}`])).code !== 0) break;
    await sleep(250);
  }
  let r = await launchctl(["bootstrap", domain, f.plist]);
  for (let i = 0; i < 3 && r.code !== 0; i++) {
    await sleep(1000);
    r = await launchctl(["bootstrap", domain, f.plist]);
  }
  if (r.code !== 0) return { ok: false, message: `launchctl could not load the agent: ${r.out || `exit ${r.code}`}` };
  log?.(`installed ${f.plist}`);
  const me = opts.stateDir ? ` --state-dir ${f.stateDir}` : "";
  const flags = `${opts.label === DEFAULT_LABEL ? "" : ` --label ${opts.label}`}${me}`;
  return {
    ok: true,
    message: `Always-on bridge installed (${opts.label}). It starts when you log in and restarts if it stops.
  Billing: Claude subscription (checked at every start; never an API key)
  Log:     ${f.logFile}
  Get your pairing code:  node ${file} --code${flags}
  Check it:               node ${file} --status${flags}
  Remove it:              node ${file} --uninstall${flags}
  If a bridge is already running in a Terminal window, close that window: only one can hold port ${port}.${installAccessNotice(f.stateDir, opts, "darwin")}`,
  };
}

/** The access lines of an install message: what the saved mode on this computer is, and what the flags did to it. Reads the real state folder. */
function installAccessNotice(stateDir: string, opts: CliOptions, platform: string): string {
  const saved = readAccessFile(path.join(stateDir, ACCESS_FILE), platform);
  const on = platform === "win32" ? FULL_ACCESS_NOTICE_WINDOWS : FULL_ACCESS_NOTICE;
  if (saved.exists) return saved.mode === "computer" ? `\n  ${on}` : opts.fullAccess && opts.access !== "folder" ? `\n  ${FULL_ACCESS_SAVED_FOLDER_NOTICE}` : "";
  return opts.fullAccess ? `\n  ${on}` : "";
}

export async function serviceUninstall(opts: CliOptions, deps: ServiceDeps): Promise<ServiceResult> {
  const lbl = badLabel(opts);
  if (lbl) return lbl;
  if ((deps.platform ?? process.platform) === "win32") return uninstallWindows(opts, deps);
  const f = serviceFiles(opts, deps.home);
  const r = await deps.launchctl(["bootout", `gui/${deps.uid}/${opts.label}`]);
  const had = fs.existsSync(f.plist);
  fs.rmSync(f.plist, { force: true });
  clearAccessFile(f.stateDir); // uninstall puts the mode back to folder (no saved mode)
  return { ok: true, message: had || r.code === 0 ? `Removed ${opts.label}. The bridge no longer starts at login.` : `${opts.label} was not installed.` };
}

/** What to suggest when the bridge does not answer: --status where a service is installed, else the PowerShell window it runs in. */
function hintStatus(opts: CliOptions, deps: ServiceDeps): string {
  if ((deps.platform ?? process.platform) !== "win32") return "Try --status.";
  const installed = (deps.sfs ?? realServiceFs).exists(serviceFilesWin(opts, deps.home, "win32", deps.env).launcher);
  return installed ? "Try --status." : "Check that the bridge is still running in its PowerShell window.";
}

/** Asks the running bridge for its pairing code over 127.0.0.1 with the token only this user can read. */
/** The pairing lines of the start banner: the code only when the output is a terminal screen; otherwise (a service writing to a file) how to see it. */
export function pairingBanner(code: string, isTty: boolean, codeCommand: string): string {
  return isTty
    ? `  Pairing code: ${code}\n  In the app that gave you this command, press Connect, choose Claude Code, and type this code.`
    : `  Pairing code: not shown here (this output is not a terminal screen and may be a file).\n  In a terminal window run:  ${codeCommand}\n  then, in the app, press Connect, choose Claude Code, and type that code.`;
}
export async function fetchCode(opts: CliOptions, deps: ServiceDeps): Promise<ServiceResult> {
  const lbl = badLabel(opts);
  if (lbl) return lbl;
  const f = serviceFiles(opts, deps.home, deps.platform);
  let token;
  let st: StatusFile = {};
  try {
    token = fs.readFileSync(f.tokenFile, "utf8").trim();
    st = JSON.parse(fs.readFileSync(f.statusFile, "utf8"));
  } catch {
    return { ok: false, message: (deps.platform ?? process.platform) === "win32" ? "No bridge has been started for this user yet (no control token). Run --install, or start the bridge in a PowerShell window." : "No bridge has been started for this user yet (no control token). Run --install, or start the bridge." };
  }
  const port = opts.port ?? st.port ?? DEFAULT_PORT;
  const tryStatus = hintStatus(opts, deps);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/control/code`, { headers: { "x-bridge-control": token } });
    if (!res.ok) return { ok: false, message: `The bridge on port ${port} did not give the code (${res.status}). Is it the current one? ${tryStatus}` };
    const b: { code?: unknown } = await res.json();
    return { ok: true, message: `Pairing code: ${b.code}\nIn the app, press Connect, choose Claude Code, and type it.` };
  } catch {
    return { ok: false, message: `The bridge is not answering on port ${port}. ${tryStatus}${st.ok === false ? ` Last start failed: ${st.reason}` : ""}` };
  }
}

/**
 * `--unpair-all`: every page loses its pairing. A running bridge is told over the local control door (it holds the list in
 * memory); if none answers, the file is emptied so the next start loads nothing.
 */
export async function unpairAll(opts: CliOptions, deps: ServiceDeps): Promise<ServiceResult> {
  const lbl = badLabel(opts);
  if (lbl) return lbl;
  const f = serviceFiles(opts, deps.home, deps.platform);
  const done = (n: number) => ({ ok: true, message: `Removed ${n} pairing${n === 1 ? "" : "s"}. Every app must be paired again with a new code.` });
  let token = null;
  let st: StatusFile = {};
  try {
    token = fs.readFileSync(f.tokenFile, "utf8").trim();
    st = JSON.parse(fs.readFileSync(f.statusFile, "utf8"));
  } catch {
    /* no running bridge known */
  }
  if (token) {
    const port = opts.port ?? st.port ?? DEFAULT_PORT;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/control/unpair-all`, { method: "POST", headers: { "x-bridge-control": token } });
      if (res.ok) return done(((await res.json()) as { removed?: number }).removed ?? 0);
      return { ok: false, message: `The bridge on port ${port} did not clear the pairings (${res.status}). Is it the current one? ${hintStatus(opts, deps)}` };
    } catch {
      /* not answering: clear the file below */
    }
  }
  resetAccessFile(f.stateDir); // no bridge answered: the saved mode becomes folder here
  let n = 0;
  try {
    n = JSON.parse(fs.readFileSync(f.pairingsFile, "utf8")).pairings.length;
  } catch {
    /* none */
  }
  try {
    if (fs.existsSync(f.pairingsFile)) fs.writeFileSync(f.pairingsFile, JSON.stringify({ version: 1, pairings: [] }), { mode: 0o600 });
  } catch (e) {
    return { ok: false, message: `Could not clear ${f.pairingsFile}: ${(e as ErrLike).message}` };
  }
  return done(n);
}

export async function serviceStatus(opts: CliOptions, deps: ServiceDeps): Promise<ServiceResult> {
  const lbl = badLabel(opts);
  if (lbl) return lbl;
  if ((deps.platform ?? process.platform) === "win32") return statusWindows(opts, deps);
  const f = serviceFiles(opts, deps.home);
  const lines = [];
  const installed = fs.existsSync(f.plist);
  lines.push(`Installed:  ${installed ? `yes (${f.plist})` : "no"}`);
  const r = await deps.launchctl(["print", `gui/${deps.uid}/${opts.label}`]);
  const pid = /\bpid = (\d+)/.exec(r.out)?.[1];
  lines.push(`Loaded:     ${r.code === 0 ? (pid ? `yes, running (pid ${pid})` : "yes, not running right now") : "no"}`);
  let st: StatusFile | null = null;
  try {
    st = JSON.parse(fs.readFileSync(f.statusFile, "utf8"));
  } catch {
    /* none yet */
  }
  const port = opts.port ?? st?.port ?? DEFAULT_PORT;
  if (st) {
    lines.push(`Last start: ${st.ok ? `ok at ${st.at}` : `FAILED at ${st.at}: ${st.reason}`}`);
    lines.push(`Billing:    ${st.ok ? st.billing : "not running: the subscription check failed, so no turn can run (never an API key)"}`);
  } else lines.push("Last start: none recorded");
  let answering = false;
  try {
    const h = await fetch(`http://127.0.0.1:${port}/v1/hello`, { signal: AbortSignal.timeout(3000) });
    answering = h.ok;
  } catch {
    /* not up */
  }
  lines.push(`Answering:  ${answering ? `yes, http://127.0.0.1:${port}` : `no (port ${port})`}`);
  lines.push(`Log:        ${f.logFile}`);
  return { ok: true, message: lines.join("\n") };
}

// ---- always-on service (Windows) ---------------------------------------------------------------------------------------
// How it works, in one place:
//   * Start at login, no admin: one value under HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run (per user; the
//     machine-wide keys are not touched). It runs wscript.exe on a tiny JScript file that starts `node bridge.mjs --supervise`
//     with its window hidden (WshShell.Run, window style 0). wscript.exe has no console window of its own, and node's console is hidden.
//   * Restart if it stops: `--supervise` runs the real bridge as a child and starts it again with a growing wait.
//   * Everything the install makes: that one Run value, the launcher file and the log under %LOCALAPPDATA%\gilb-claude-code-bridge,
//     and (while running) supervisor.json and supervisor.stop in the state folder. --uninstall removes all of them.

export const WIN_RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
/** The exit code of a bridge that found its port taken. The supervisor stops on it instead of looping. */
export const EXIT_PORT_IN_USE = 98;
/** Waits before each restart: 1 s, 2 s, 5 s, then 30 s. */
export const SUPERVISOR_DELAYS_MS = [1000, 2000, 5000, 30000];
/** A bridge that ran this long counts as healthy: the next stop starts the waits again from 1 s. */
export const SUPERVISOR_STABLE_MS = 5 * 60 * 1000;
/** A Run value is a command line of at most 260 characters (Microsoft Learn: "Run and RunOnce Registry Keys"). */
const RUN_VALUE_MAX = 260;
const LOG_ROTATE_BYTES = 5 * 1024 * 1024;

const realServiceFs: ServiceFs = {
  mkdirp: (p) => void fs.mkdirSync(p, { recursive: true }),
  write: (p, data) => fs.writeFileSync(p, data),
  read: (p) => fs.readFileSync(p, "utf8"),
  exists: (p) => fs.existsSync(p),
  rm: (p) => fs.rmSync(p, { force: true }),
  list: (p) => {
    try {
      return fs.readdirSync(p);
    } catch {
      return [];
    }
  },
  rmdirIfEmpty: (p) => {
    try {
      fs.rmdirSync(p); // refuses a folder that holds anything
    } catch {
      /* not empty or not there */
    }
  },
};

/** Runs a program with an argument list. No shell: nothing is ever parsed by cmd.exe or PowerShell. */
export function runExec(file: string, args: string[], o: { detached?: boolean } = {}): Promise<LaunchctlResult> {
  return new Promise((resolve) => {
    if (o.detached) {
      // Starting something that outlives us: no pipes to it, so nothing it starts can hold this command open. Done when the starter exits.
      const c = spawn(file, args, { stdio: "ignore", windowsHide: true });
      c.once("error", (e) => resolve({ code: 1, out: e.message }));
      c.once("exit", (code) => resolve({ code: code ?? 1, out: "" }));
      return;
    }
    execFile(file, args, { windowsHide: true }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, out: `${stdout}${stderr}`.trim() }));
  });
}

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as ErrLike).code === "EPERM";
  }
}

async function realHello(port: number): Promise<{ bridge?: string; build?: string } | null> {
  try {
    const h = await fetch(`http://127.0.0.1:${port}/v1/hello`, { signal: AbortSignal.timeout(2000) });
    return h.ok ? ((await h.json()) as { bridge?: string; build?: string }) : null;
  } catch {
    return null;
  }
}

/** One argument as the Windows C runtime reads it back (what reg.exe, node and wscript all use). */
export function winQuoteArg(a: string): string {
  if (a !== "" && !/[\s"]/.test(a)) return a;
  let r = '"';
  let bs = 0;
  for (const ch of a) {
    if (ch === "\\") {
      bs++;
    } else if (ch === '"') {
      r += `${"\\".repeat(bs * 2 + 1)}"`;
      bs = 0;
    } else {
      r += `${"\\".repeat(bs)}${ch}`;
      bs = 0;
    }
  }
  return `${r}${"\\".repeat(bs * 2)}"`;
}
export const winCommandLine = (args: string[]) => args.map(winQuoteArg).join(" ");

/** A JScript string literal. JSON is one, except that U+2028 and U+2029 end a line in JScript. */
const jsString = (t: string) => JSON.stringify(t).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** Where everything lives. `P` is path.win32 on Windows (and in the tests that pretend to be Windows). */
export function serviceFilesWin(opts: CliOptions, home: string, platform: string, env: NodeJS.ProcessEnv) {
  const P = platform === "win32" ? path.win32 : path;
  // Each label has its own state folder (token, status, pairings, supervisor and stop files): two installs never share one.
  const stateDir = opts.stateDir ? P.resolve(opts.stateDir) : P.join(home, opts.label === DEFAULT_LABEL ? ".gilb-claude-code-bridge" : `.gilb-claude-code-bridge-${opts.label}`);
  const localDir = P.join(env.LOCALAPPDATA ?? P.join(home, "AppData", "Local"), "gilb-claude-code-bridge");
  const sys32 = P.join(env.SystemRoot ?? env.windir ?? "C:\\Windows", "System32");
  return {
    P,
    stateDir,
    localDir,
    launcher: P.join(localDir, `start-${opts.label}.js`),
    logFile: P.join(localDir, opts.label === DEFAULT_LABEL ? "bridge.log" : `${opts.label}.log`),
    supervisorFile: P.join(stateDir, "supervisor.json"),
    stopFile: P.join(stateDir, "supervisor.stop"),
    ownerFile: P.join(stateDir, "service-owner.json"),
    statusFile: P.join(stateDir, "status.json"),
    wscript: P.join(sys32, "wscript.exe"),
    reg: P.join(sys32, "reg.exe"),
  };
}
type WinFiles = ReturnType<typeof serviceFilesWin>;

/** The command line the Run value holds, and the arguments for starting the same thing right now. */
const wscriptArgs = (f: WinFiles) => ["//B", "//Nologo", "//E:JScript", f.launcher];
const runValue = (f: WinFiles) => winCommandLine([f.wscript, ...wscriptArgs(f)]);

/** The first line of every launcher this bridge writes. --uninstall touches only a launcher that has it. */
const LAUNCHER_MARK = "// Written by `node bridge.mjs --install` for the Gilb Claude Code bridge. `--uninstall` removes it.";
/** A launcher file is UTF-16; read as text it has NULs between the letters. */
const plainText = (raw: unknown) => String(raw).replace(/\0/g, "").replace(/\ufeff|\ufffd/g, "");
const isOurLauncher = (raw: unknown) => plainText(raw).includes(LAUNCHER_MARK);

function launcherText(f: WinFiles, command: string[]): string {
  return [
    LAUNCHER_MARK,
    "// Starts the bridge supervisor with no window (window style 0). It decides nothing and reads nothing.",
    'var sh = new ActiveXObject("WScript.Shell");',
    `sh.CurrentDirectory = ${jsString(f.stateDir)};`,
    `sh.Run(${jsString(winCommandLine(command))}, 0, false);`,
    "",
  ].join("\r\n");
}
/** UTF-16 with a byte order mark: Windows Script Host reads any user name in it correctly. */
const utf16 = (t: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(t, "utf16le")]);

const psSingle = (t: string) => `'${t.replace(/'/g, "''")}'`;

function readJson<T>(sfs: ServiceFs, p: string): T | null {
  try {
    return JSON.parse(sfs.read(p)) as T;
  } catch {
    return null;
  }
}

/** What a running supervisor keeps in supervisor.json. */
interface SupervisorRecord { pid?: number; instance?: string; label?: string; at?: string; beat?: number; child?: number }
/** The supervisor rewrites its record this often (its "I am alive" beat). */
export const SUPERVISOR_BEAT_MS = 1000;
/** A beat this young is trusted at once; an older one is looked at again after SUPERVISOR_RECHECK_MS. */
const BEAT_FRESH_MS = 3500;
const SUPERVISOR_RECHECK_MS = 1600;

/**
 * Is the supervisor named in supervisor.json really running? A bare pid proves nothing: Windows reuses pids, and the file stays
 * behind after a crash or a power cut. So the pid must be alive AND the record must be beating: its `beat` time is recent, or it
 * changes within a moment. Only a running supervisor rewrites it. Anything else is stale (null), and the caller replaces it.
 */
export async function liveSupervisor(read: (p: string) => string, file: string, alive: (pid: number) => boolean, sleep: (ms: number) => Promise<unknown>, now: () => number): Promise<SupervisorRecord | null> {
  const get = async (): Promise<SupervisorRecord | null> => {
    for (let i = 0; i < 2; i++) {
      try {
        const r = JSON.parse(read(file)) as SupervisorRecord | null;
        return r && typeof r === "object" ? r : null;
      } catch {
        if (i === 0) await sleep(100); // a rewrite in progress, or no file
      }
    }
    return null;
  };
  const r = await get();
  if (!r || !Number.isInteger(r.pid) || typeof r.instance !== "string" || typeof r.beat !== "number" || !alive(r.pid!)) return null;
  if (Math.abs(now() - r.beat) < BEAT_FRESH_MS) return r;
  await sleep(SUPERVISOR_RECHECK_MS);
  const r2 = await get();
  return r2 && r2.pid === r.pid && r2.instance === r.instance && r2.beat !== r.beat && alive(r.pid!) ? r2 : null;
}

const depsClock = (deps: ServiceDeps) => ({
  alive: deps.alive ?? pidAlive,
  sleep: deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms))),
  now: deps.now ?? Date.now,
});

/** Asks this label's running supervisor to stop (a marker file it polls), waits for it to go. Never force-kills a pid. A record that is not a live supervisor is stale and is removed; another label's supervisor is left alone. */
async function stopSupervisor(f: WinFiles, deps: ServiceDeps, sfs: ServiceFs, label: string): Promise<{ wasRunning: boolean; stillRunning: number | null; foreign?: string }> {
  const { alive, sleep, now } = depsClock(deps);
  const sup = await liveSupervisor((p) => String(sfs.read(p)), f.supervisorFile, alive, sleep, now);
  if (!sup) {
    sfs.rm(f.supervisorFile);
    sfs.rm(f.stopFile);
    return { wasRunning: false, stillRunning: null };
  }
  if (sup.label !== label) return { wasRunning: false, stillRunning: null, foreign: sup.label ?? "another install" };
  sfs.write(f.stopFile, String(Date.now()));
  for (let i = 0; i < 80 && alive(sup.pid!); i++) await sleep(250); // 20 s
  if (alive(sup.pid!)) return { wasRunning: true, stillRunning: sup.pid! };
  sfs.rm(f.supervisorFile);
  sfs.rm(f.stopFile);
  return { wasRunning: true, stillRunning: null };
}

/** Another label's install that uses this port, found from its launcher file. */
function labelOnPort(f: WinFiles, sfs: ServiceFs, label: string, port: number): string | null {
  for (const name of sfs.list?.(f.localDir) ?? []) {
    const m = /^start-(.+)\.js$/i.exec(name);
    if (!m || m[1] === label) continue;
    let text = "";
    try {
      text = plainText(sfs.read(f.P.join(f.localDir, name)));
    } catch {
      continue;
    }
    if (!text.includes(LAUNCHER_MARK)) continue;
    if (new RegExp(`--port ${port}(?![0-9])`).test(text)) return m[1]!;
  }
  return null;
}

async function installWindows(opts: CliOptions, deps: ServiceDeps, ctx: { claudeBin: string; port: number; extraOrigins: string[] }): Promise<ServiceResult> {
  const { home, nodePath, file, env } = deps;
  const { claudeBin, port, extraOrigins } = ctx;
  const sfs = deps.sfs ?? realServiceFs;
  const exec = deps.exec ?? runExec;
  const { alive, sleep, now } = depsClock(deps);
  const hello = deps.hello ?? realHello;
  const f = serviceFilesWin(opts, home, "win32", env);
  // A % in a path would be expanded by Windows inside the command; refuse rather than start the wrong file.
  const bad = [nodePath, file, claudeBin, f.stateDir, f.launcher].find((p) => p.includes("%"));
  if (bad) return { ok: false, message: `Not installed.\nThe path ${bad} contains a % sign, which Windows would expand inside the start-up command. Move the file to a folder without one.` };
  const base = ["--port", String(port), "--claude", claudeBin, "--state-dir", f.stateDir];
  for (const o of extraOrigins) base.push("--allow-origin", o);
  if (opts.workspace) base.push("--workspace", opts.workspace);
  if (opts.noWeb) base.push("--no-web");
  const stateBadW = stateDirProblem(f.stateDir, opts.workspace, home, "win32");
  if (stateBadW) return { ok: false, message: `Not installed.\n${stateBadW}` };
  const value = runValue(f);
  if (value.length > RUN_VALUE_MAX) return { ok: false, message: `Not installed.\nThe start-up command would be ${value.length} characters; Windows allows ${RUN_VALUE_MAX} in a Run entry. Use a shorter --label.` };

  // One label, one state folder, one port. Refuse before anything is stopped or written.
  const owner = readJson<{ label?: string }>(sfs, f.ownerFile);
  if (owner?.label && owner.label !== opts.label) return { ok: false, message: `Not installed.\nThe state folder ${f.stateDir} belongs to the install "${owner.label}". Each --label needs its own --state-dir (leave --state-dir out and it gets its own).` };
  const clash = labelOnPort(f, sfs, opts.label, port);
  if (clash) return { ok: false, message: `Not installed.\nPort ${port} is already used by the install "${clash}". Give this one its own --port, or remove the other first:  node ${commandPathForPerson(file, home, "win32")} --uninstall --label ${clash}` };

  const prev = await stopSupervisor(f, deps, sfs, opts.label); // installing again restarts on the new file
  if (prev.foreign) return { ok: false, message: `Not installed.\nThe state folder ${f.stateDir} is in use by the install "${prev.foreign}". Each --label needs its own --state-dir.` };
  if (prev.stillRunning) return { ok: false, message: `Not installed.\nThe bridge started by an earlier install (process ${prev.stillRunning}) did not stop within 20 seconds. End it in Task Manager (Details tab), then run --install again.` };
  sfs.rm(f.stopFile);
  sfs.mkdirp(f.stateDir);
  // The saved access mode goes through the real file helpers; a test's fake service files get a plain write instead (no real folder is made for a pretend Windows path).
  const winFile = path.win32.join(f.stateDir, ACCESS_FILE);
  const winSaved = (): "computer" | "folder" | null => {
    if (!sfs.exists(winFile)) return null;
    try { const v = JSON.parse(sfs.read(winFile)) as { version?: unknown; mode?: unknown }; return v.version === 1 && v.mode === "computer" ? "computer" : "folder"; } catch { return "folder"; }
  };
  if (deps.sfs) {
    if (opts.access === "folder") sfs.write(winFile, JSON.stringify({ version: 1, mode: "folder", at: new Date().toISOString() }));
    else if (opts.access === undefined && opts.fullAccess && winSaved() === null) sfs.write(winFile, JSON.stringify({ version: 1, mode: "computer", at: new Date().toISOString() }));
  } else {
    const accessSet = applyAccessFlag(f.stateDir, opts.access);
    if (!accessSet.ok) return { ok: false, message: `Not installed.\n${accessSet.message}` };
    if (opts.access === undefined) seedAccessFile(f.stateDir, opts.fullAccess, "win32");
  }
  sfs.mkdirp(f.localDir);
  sfs.write(f.ownerFile, JSON.stringify({ label: opts.label }));
  // The log shows the pairing code. It sits under %LOCALAPPDATA%, inside the user's own profile folder, whose default access rights
  // (inherited, not changed here) give it to this user, SYSTEM and Administrators only.
  if (!sfs.exists(f.logFile)) sfs.write(f.logFile, "");
  sfs.write(f.launcher, utf16(launcherText(f, [nodePath, file, "--supervise", ...base, "--label", opts.label])));
  const add = await exec(f.reg, ["add", WIN_RUN_KEY, "/v", opts.label, "/t", "REG_SZ", "/d", value, "/f"]);
  if (add.code !== 0) {
    sfs.rm(f.launcher);
    return { ok: false, message: `Not installed. Windows would not add the start-up entry: ${add.out || `exit ${add.code}`}` };
  }
  // Start it now the way login will: the same wscript command, no logout needed.
  const started = await exec(f.wscript, wscriptArgs(f), { detached: true });
  if (started.code !== 0) return { ok: false, message: `The start-up entry is installed, but Windows Script Host did not start the bridge: ${started.out || `exit ${started.code}`}\nIt may be switched off on this computer. See ${f.logFile}` };
  let up: { bridge?: string; build?: string } | null = null;
  let supervised = false;
  let ours = false;
  for (let i = 0; i < 80; i++) {
    up = await hello(port);
    const sup = await liveSupervisor((p) => String(sfs.read(p)), f.supervisorFile, alive, sleep, now);
    supervised = !!sup && sup.label === opts.label;
    // What answers is THIS install's bridge only if it is the child this supervisor started: the bridge writes status.json with its own pid after it binds the port.
    const st = readJson<StatusFile>(sfs, f.statusFile);
    ours = !!(up && supervised && sup!.child && st?.ok && st.pid === sup!.child && alive(st.pid));
    if (ours) break;
    if (up && !supervised && i >= 12) break; // something else holds the port and our supervisor has given up
    await sleep(250);
  }
  const me = opts.stateDir ? ` --state-dir ${psSingle(f.stateDir)}` : "";
  const flags = `${opts.label === DEFAULT_LABEL ? "" : ` --label ${opts.label}`}${me}`;
  const cmd = commandPathForPerson(file, home, "win32");
  if (up && !ours) {
    return { ok: false, message: `The start-up entry is installed, but another bridge already holds port ${port} and the installed one gave way (it never runs two).\n  Close that bridge (a PowerShell window running it, or its node.exe in Task Manager; for another install, run its --uninstall --label), then run:  node ${cmd} --install${flags}` };
  }
  if (!up) return { ok: false, message: `The start-up entry is installed, but the bridge did not answer on port ${port} within 20 seconds.\n  Read the log:  Get-Content ${psSingle(f.logFile)} -Tail 30` };
  return {
    ok: true,
    message: `Always-on bridge installed (${opts.label}). It starts when you log in and restarts if it stops.
  Billing: Claude subscription (checked at every start; never an API key)
  Log:     ${f.logFile}
  Get your pairing code:  node ${cmd} --code${flags}
  Check it:               node ${cmd} --status${flags}
  Remove it:              node ${cmd} --uninstall${flags}
  If a bridge is already running in a PowerShell window, close that window: only one can hold port ${port}.${deps.sfs ? (winSaved() === "computer" ? `\n  ${FULL_ACCESS_NOTICE_WINDOWS}` : winSaved() === "folder" && opts.fullAccess && opts.access !== "folder" ? `\n  ${FULL_ACCESS_SAVED_FOLDER_NOTICE}` : "") : installAccessNotice(f.stateDir, opts, "win32")}`,
  };
}

async function uninstallWindows(opts: CliOptions, deps: ServiceDeps): Promise<ServiceResult> {
  const sfs = deps.sfs ?? realServiceFs;
  const exec = deps.exec ?? runExec;
  const f = serviceFilesWin(opts, deps.home, "win32", deps.env);
  const q = await exec(f.reg, ["query", WIN_RUN_KEY, "/v", opts.label]);
  // Ours only if the entry holds exactly the command this bridge writes for this label, or the launcher carries the bridge's mark.
  const entryOurs = q.code === 0 && q.out.includes(runValue(f));
  let launcherOurs = false;
  try {
    launcherOurs = sfs.exists(f.launcher) && isOurLauncher(sfs.read(f.launcher));
  } catch {
    /* unreadable: not ours */
  }
  if (q.code === 0 && !entryOurs && !launcherOurs) {
    return { ok: false, message: `A start-up entry named ${opts.label} exists, but this bridge did not make it (its command is not the bridge's). It was left alone. Remove it yourself if you want it gone.` };
  }
  const had = entryOurs || launcherOurs;
  // Entry first, so nothing starts it again while it is being stopped.
  if (entryOurs) {
    const d = await exec(f.reg, ["delete", WIN_RUN_KEY, "/v", opts.label, "/f"]);
    if (d.code !== 0) return { ok: false, message: `Windows would not remove the start-up entry ${opts.label}: ${d.out || `exit ${d.code}`}` };
  }
  const stop = await stopSupervisor(f, deps, sfs, opts.label);
  clearAccessFile(f.stateDir); // uninstall puts the mode back to folder (no saved mode)
  if (stop.stillRunning) return { ok: false, message: `The start-up entry is removed, but the bridge (process ${stop.stillRunning}) did not stop within 20 seconds. End it in Task Manager (Details tab).` };
  if (had) {
    sfs.rm(f.launcher);
    sfs.rm(f.logFile);
    sfs.rm(`${f.logFile}.1`);
    const owner = readJson<{ label?: string }>(sfs, f.ownerFile);
    if (owner?.label === opts.label) sfs.rm(f.ownerFile);
    sfs.rmdirIfEmpty(f.localDir);
  }
  return {
    ok: true,
    message: had || stop.wasRunning ? `Removed ${opts.label}. The bridge no longer starts at login${stop.wasRunning ? " and has been stopped" : ""}. Your pairings in ${f.stateDir} are kept.` : `${opts.label} was not installed.`,
  };
}

async function statusWindows(opts: CliOptions, deps: ServiceDeps): Promise<ServiceResult> {
  const sfs = deps.sfs ?? realServiceFs;
  const exec = deps.exec ?? runExec;
  const { alive, sleep, now } = depsClock(deps);
  const hello = deps.hello ?? realHello;
  const f = serviceFilesWin(opts, deps.home, "win32", deps.env);
  const lines = [];
  const entry = (await exec(f.reg, ["query", WIN_RUN_KEY, "/v", opts.label])).code === 0;
  const installed = entry && sfs.exists(f.launcher);
  lines.push(`Installed:  ${installed ? `yes (start-up entry ${opts.label})` : entry ? "damaged: the start-up entry is there but its launcher file is missing; run --install again" : "no"}`);
  // Only a live supervisor of THIS label counts; a stale file, or another label's supervisor, is "no".
  const rec = await liveSupervisor((p) => String(sfs.read(p)), f.supervisorFile, alive, sleep, now);
  const sup = rec && rec.label === opts.label ? rec : null;
  const st = readJson<StatusFile>(sfs, f.statusFile);
  const bridgePid = sup && st?.pid && st.pid === sup.child && alive(st.pid) ? st.pid : null;
  lines.push(`Running:    ${sup ? `yes (supervisor pid ${sup.pid}${bridgePid ? `, bridge pid ${bridgePid}` : ", bridge restarting"})` : "no"}`);
  const port = opts.port ?? st?.port ?? DEFAULT_PORT;
  if (st) {
    lines.push(`Last start: ${st.ok ? `ok at ${st.at}` : `FAILED at ${st.at}: ${st.reason}`}`);
    lines.push(`Billing:    ${st.ok ? st.billing : "not running: the subscription check failed, so no turn can run (never an API key)"}`);
  } else lines.push("Last start: none recorded");
  const h = await hello(port);
  lines.push(`Answering:  ${h ? (bridgePid ? `yes, http://127.0.0.1:${port}${h.build ? ` (build ${h.build})` : ""}` : `no (something else answers on port ${port}; it is not this install's bridge)`) : `no (port ${port})`}`);
  lines.push(`Log:        ${f.logFile}`);
  return { ok: true, message: lines.join("\n") };
}

// ---- the supervisor (`--supervise`): the thing the login item runs --------------------------------------------------------
export interface SupervisedChild {
  pid?: number | undefined;
  exited: Promise<{ code: number | null; signal: string | null }>;
  kill(): Promise<void>;
}
export interface SuperviseLoopOpts {
  spawnChild: () => SupervisedChild;
  now: () => number;
  sleep: (ms: number) => Promise<unknown>;
  /** Resolves when the supervisor must stop (uninstall, Ctrl+C, shutdown). */
  stop: Promise<void>;
  log: (line: string) => void;
}

/** Runs the bridge as a child and starts it again when it ends: after 1 s, 2 s, 5 s, then 30 s. A bridge that stayed up for 5 minutes starts the waits over. Never two bridges: a child that found the port taken ends the loop. */
export async function superviseLoop(o: SuperviseLoopOpts): Promise<"stopped" | "port-in-use"> {
  let stopped = false;
  void o.stop.then(() => {
    stopped = true;
  });
  let fails = 0;
  while (!stopped) {
    const t0 = o.now();
    const child = o.spawnChild();
    o.log(`bridge started (pid ${child.pid ?? "?"})`);
    const r = await Promise.race([child.exited.then((e) => ({ e })), o.stop.then(() => null)]);
    if (r === null) {
      o.log("stop requested; ending the bridge");
      await child.kill();
      return "stopped";
    }
    const upMs = o.now() - t0;
    if (r.e.code === EXIT_PORT_IN_USE) {
      o.log(`the bridge found port taken (exit ${EXIT_PORT_IN_USE}): another bridge is running. Not starting a second one; the supervisor ends here.`);
      return "port-in-use";
    }
    fails = upMs >= SUPERVISOR_STABLE_MS ? 1 : fails + 1;
    const delay = SUPERVISOR_DELAYS_MS[Math.min(fails - 1, SUPERVISOR_DELAYS_MS.length - 1)]!;
    o.log(`bridge stopped (${r.e.code === null ? `signal ${r.e.signal ?? "none"}` : `exit ${r.e.code}`}) after ${Math.round(upMs / 1000)} s; starting it again in ${delay / 1000} s`);
    const w = await Promise.race([o.sleep(delay).then(() => "slept"), o.stop.then(() => "stop")]);
    if (w === "stop") return "stopped";
  }
  return "stopped";
}

export interface SuperviseIo {
  home?: string;
  env?: NodeJS.ProcessEnv;
  platform?: string;
  /** The bridge file to run as the child. */
  file?: string;
  alive?: (pid: number) => boolean;
  spawnChild?: () => SupervisedChild;
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
  /** How often the stop marker is looked for. */
  pollMs?: number;
  /** How often supervisor.json is rewritten with a new beat. */
  beatMs?: number;
  /** Real runs only: Ctrl+C, SIGTERM and Ctrl+Break also stop it. */
  signals?: boolean;
}

/** `--supervise`: one supervisor per state folder; stops when supervisor.stop appears. Its own lines and the bridge's output go to the log. */
export async function runSupervisor(cli: CliOptions, io: SuperviseIo = {}): Promise<"stopped" | "port-in-use" | "already-running"> {
  const home = io.home ?? os.homedir();
  const env = io.env ?? process.env;
  const platform = io.platform ?? process.platform;
  const f = serviceFilesWin(cli, home, platform, env);
  const alive = io.alive ?? pidAlive;
  const log = (line: string) => {
    try {
      fs.appendFileSync(f.logFile, `${new Date().toISOString()} supervisor: ${line}\n`);
    } catch {
      /* no log is not a reason to stop */
    }
  };
  fs.mkdirSync(f.localDir, { recursive: true });
  fs.mkdirSync(f.stateDir, { recursive: true, mode: 0o700 });
  // One supervisor per state folder. A record is trusted only while its owner is alive AND beating (see liveSupervisor); any other is replaced.
  const sleepFn = io.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const clock = io.now ?? Date.now;
  const instance = crypto.randomUUID();
  let childPid: number | undefined;
  const record = () => JSON.stringify({ pid: process.pid, instance, label: cli.label, at: startedAt, beat: clock(), child: childPid });
  const startedAt = new Date().toISOString();
  for (let tries = 0; ; tries++) {
    try {
      fs.writeFileSync(f.supervisorFile, record(), { flag: "wx", mode: 0o600 });
      break;
    } catch (e) {
      if ((e as ErrLike).code !== "EEXIST" || tries > 2) throw e;
      const other = await liveSupervisor((p) => fs.readFileSync(p, "utf8"), f.supervisorFile, alive, sleepFn, clock);
      if (other && other.pid !== process.pid) {
        log(`another supervisor (pid ${other.pid}) is already running; this one ends`);
        return "already-running";
      }
      fs.rmSync(f.supervisorFile, { force: true });
    }
  }
  let finish: () => void = () => {};
  const stop = new Promise<void>((resolve) => (finish = resolve));
  const timer = setInterval(() => {
    if (fs.existsSync(f.stopFile)) finish();
  }, io.pollMs ?? 500);
  // The beat: proves to --install / --status / the next supervisor that this one is running, not just a pid some other process now has.
  const beat = () => {
    try {
      let cur: SupervisorRecord | null = null;
      try {
        cur = JSON.parse(fs.readFileSync(f.supervisorFile, "utf8"));
      } catch (e) {
        if ((e as ErrLike).code !== "ENOENT") return; // being rewritten: next beat
      }
      if (cur && cur.instance !== instance) {
        log("supervisor.json now belongs to another supervisor; this one ends");
        finish();
        return;
      }
      const tmp = `${f.supervisorFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, record(), { mode: 0o600 });
      fs.renameSync(tmp, f.supervisorFile);
    } catch {
      /* a missed beat is not a reason to stop */
    }
  };
  const beatTimer = setInterval(beat, io.beatMs ?? SUPERVISOR_BEAT_MS);
  const onSignal = () => finish();
  const sigs: NodeJS.Signals[] = platform === "win32" ? ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"] : ["SIGINT", "SIGTERM"];
  if (io.signals) for (const s of sigs) process.on(s, onSignal);

  const bridgeFile = io.file ?? fs.realpathSync(fileURLToPath(import.meta.url));
  const childArgs = ["--port", String(cli.port ?? DEFAULT_PORT), "--claude", cli.claude ?? "claude", "--state-dir", f.stateDir];
  for (const o of cli.allowOrigins ?? []) childArgs.push("--allow-origin", o);
  if (cli.workspace) childArgs.push("--workspace", cli.workspace);
  if (cli.noWeb) childArgs.push("--no-web");
  const realSpawn = (): SupervisedChild => {
    try {
      if (fs.statSync(f.logFile).size > LOG_ROTATE_BYTES) fs.renameSync(f.logFile, `${f.logFile}.1`); // no child holds it now
    } catch {
      /* no log yet */
    }
    const fd = fs.openSync(f.logFile, "a");
    const c = spawn(process.execPath, [bridgeFile, ...childArgs], { stdio: ["ignore", fd, fd], windowsHide: true, env: { ...env, GILB_BRIDGE_SUPERVISOR_PID: String(process.pid), GILB_BRIDGE_SUPERVISED: "1" } });
    fs.closeSync(fd);
    const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
      c.once("exit", (code, signal) => resolve({ code, signal }));
      c.once("error", (e) => {
        log(`could not start the bridge: ${e.message}`);
        resolve({ code: null, signal: null });
      });
    });
    return { pid: c.pid, exited, kill: () => killChild(c, env) };
  };
  log(`supervisor started (pid ${process.pid}), bridge file ${bridgeFile}`);
  try {
    const result = await superviseLoop({
      spawnChild: () => {
        const c = (io.spawnChild ?? realSpawn)();
        childPid = c.pid;
        beat();
        return c;
      },
      now: io.now ?? Date.now,
      sleep: io.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      stop,
      log,
    });
    log(`supervisor ends (${result})`);
    return result;
  } finally {
    clearInterval(timer);
    clearInterval(beatTimer);
    if (io.signals) for (const s of sigs) process.off(s, onSignal);
    try {
      if ((JSON.parse(fs.readFileSync(f.supervisorFile, "utf8")) as SupervisorRecord).instance === instance) fs.rmSync(f.supervisorFile, { force: true });
    } catch {
      /* already gone */
    }
  }
}

/**
 * True for a node path that will not last: fnm's per-terminal link (`fnm_multishells`, either separator) or anything under the temp folder.
 * Recording one in the login item breaks it once that folder is cleaned up.
 */
export function isEphemeralNodePath(p: string): boolean {
  if (/[\\/]fnm_multishells[\\/]/.test(p)) return true;
  const tmp = path.resolve(os.tmpdir());
  const r = path.resolve(p);
  return r === tmp || r.startsWith(tmp + path.sep);
}

/**
 * The node to record in the plist: the name on the person's PATH (survives a brew upgrade) when it is this very node and will last,
 * else this node's own path. fnm's per-terminal multishell link is never recorded.
 */
export function stableNodePath(t: { named?: string | null; execPath?: string; realpath?: (p: string) => string } = {}) {
  const named = t.named !== undefined ? t.named : resolveBin("node");
  const execPath = t.execPath ?? process.execPath;
  const realpath = t.realpath ?? ((p: string) => fs.realpathSync(p));
  try {
    if (named && !isEphemeralNodePath(named) && realpath(named) === realpath(execPath)) return named;
  } catch {
    /* fall through */
  }
  return execPath;
}

// ---- command line ----------------------------------------------------------------------------------------------------
async function main() {
  const argv = process.argv.slice(2);
  // --selftest comes before anything else: the update checks the new file with it. It opens no port, reads no state, starts nothing.
  if (argv.includes("--selftest")) {
    console.log(`build ${BRIDGE_BUILD}`);
    process.exit(0);
  }
  if (argv.includes("--rollback")) {
    const r = rollbackBridge(fs.realpathSync(fileURLToPath(import.meta.url)));
    (r.ok ? console.log : console.error)(r.message);
    process.exit(r.ok ? 0 : 1);
  }
  const cli = parseCli(argv);
  if (cli.mode === "help") {
    console.log(`Usage: node bridge.mjs [--port N] [--claude PATH] [--allow-origin ORIGIN]... [--state-dir DIR] [--workspace FOLDER] [--full-access] [--no-web] [--access folder]
       node bridge.mjs --install | --uninstall | --status | --code | --unpair-all | --access-reset   (${process.platform === "win32" ? "Windows: starts at login with no window, through a per-user Run entry" : "macOS: an always-on LaunchAgent"}; add --label L to use another label)
       node bridge.mjs --selftest   prints the build number and exits (the app's update uses it to check a new file)
       node bridge.mjs --rollback   puts the previous bridge file (kept as <file>.prev by an update) back; restart the bridge after it
       --full-access only sets the first value: once this computer has a saved mode, the saved mode wins. The access switch in GilbApp changes it (turning it on opens a window here that you must allow). --access folder turns full access off; --access computer is refused.
       --label L: letters, digits, dot, dash, underscore, 1 to 64 characters.${process.platform === "win32" ? `
       Windows: a second --label is a separate install (own state folder, log, launcher, start-up entry) and needs its own --port.` : ""}`);
    return;
  }
  // A misspelled option (--allow-orgin) must not be quietly ignored: the bridge would start without what the person asked for.
  const KNOWN = new Set(["--port", "--claude", "--allow-origin", "--state-dir", "--workspace", "--full-access", "--no-web", "--access", "--label", "--install", "--uninstall", "--status", "--code", "--unpair-all", "--access-reset", "--supervise", "--selftest", "--rollback", "--help", "-h"]);
  const unknown = argv.filter((a) => a.startsWith("-") && !KNOWN.has(a.split("=")[0]!));
  if (unknown.length > 0) {
    console.error(`Unknown option: ${unknown.join(" ")}\nOptions: --port, --claude, --allow-origin, --state-dir, --workspace, --full-access, --no-web, --access, --label, --install, --uninstall, --status, --code, --unpair-all, --access-reset, --selftest, --rollback, --help`);
    process.exit(2);
  }
  const accessBad = accessFlagProblem(cli.access);
  if (accessBad) {
    console.error(accessBad);
    process.exit(2);
  }
  if (cli.modes.length > 1) {
    console.error(`Use one of ${cli.modes.join(", ")} at a time.`);
    process.exit(2);
  }
  const home = os.homedir();
  const platform = process.platform;
  const deps = {
    platform,
    launchctl: runLaunchctl,
    uid: process.getuid?.() ?? 0,
    home,
    nodePath: stableNodePath(),
    file: fs.realpathSync(fileURLToPath(import.meta.url)),
    env: process.env,
    log: () => {},
  };
  if ((cli.mode === "supervise" || cli.mode === "run") && cli.fullAccess) {
    const line = migrateServiceFlag(cli, home, platform, process.env);
    if (line) console.log(`  ${line}`);
  }
  if (cli.mode === "supervise") {
    const r = await runSupervisor(cli, { home, env: process.env, platform, signals: true });
    process.exit(r === "port-in-use" ? 1 : 0);
  }
  if (cli.mode !== "run") {
    const fn = { install: serviceInstall, uninstall: serviceUninstall, status: serviceStatus, code: fetchCode, unpairAll, accessReset }[cli.mode];
    // `--code` prints the code whether or not stdout is a terminal: it is the person's own command and is already behind the 0600 control-token file, so
    // refusing a pipe would protect nothing (whoever can read that file can call the control door) and would only break scripts.
    const out = await fn!(cli, deps);
    (out.ok ? console.log : console.error)(out.message);
    process.exit(out.ok ? 0 : 1);
  }

  const claudeBin = cli.claude ?? "claude";
  const port = cli.port ?? DEFAULT_PORT;
  const extra = cli.allowOrigins ?? [];
  let allowedOrigins;
  try {
    allowedOrigins = loadAllowedOrigins(extra);
  } catch (e) {
    console.error(`\n${(e as ErrLike).message}\n`);
    process.exit(2);
  }
  const f = serviceFiles(cli, home);
  const accessSet = applyAccessFlag(f.stateDir, cli.access); // --access folder always wins, before the bridge reads the saved mode
  if (!accessSet.ok) {
    console.error(`\n${accessSet.message}\n`);
    process.exit(2);
  }
  let workspace: string | undefined;
  if (cli.workspace !== undefined) {
    const stateDirs = [f.stateDir, defaultStateDir(home)];
    try {
      for (const e of fs.readdirSync(home)) if (e.startsWith(".gilb-claude-code-bridge")) stateDirs.push(path.join(home, e));
    } catch {
      /* the listed state folders are still checked */
    }
    const v = validateWorkspace(cli.workspace, { home, platform, stateDirs });
    if (!v.ok) {
      console.error(`\n${v.reason}\n`);
      process.exit(2);
    }
    workspace = v.path;
  }
  const stateBadRun = stateDirProblem(f.stateDir, workspace, home, platform);
  if (stateBadRun) {
    console.error(`\n${stateBadRun}\n`);
    process.exit(2);
  }
  const writeStatus = (o: Record<string, unknown>) => {
    try {
      fs.mkdirSync(f.stateDir, { recursive: true, mode: 0o700 });
      fs.rmSync(f.statusFile, { force: true });
      fs.writeFileSync(f.statusFile, JSON.stringify({ ...o, at: new Date().toISOString(), pid: process.pid }), { mode: 0o600, flag: "wx" });
    } catch {
      /* the bridge still runs without a status file */
    }
  };

  const launch = resolveClaudeLaunch(claudeBin, process.env);
  const login = await checkSubscriptionLogin(claudeBin);
  if (!login.ok) {
    console.error(`\nThe bridge did not start.\n${login.reason}\n`);
    writeStatus({ ok: false, reason: String(login.reason).replace(/\s+/g, " ").trim() });
    process.exit(1);
  }
  // The local control token: a fresh one at every start, written only once the port is ours (a second bridge that fails to
  // bind must not overwrite the running one's token or status). Readable by this user only. `--code` uses it.
  const controlToken = crypto.randomBytes(32).toString("hex");
  installCrashNet({ log: (l) => console.log(`  ${l}`), secrets: () => [controlToken] }); // one stray socket error must not end every running job
  const bridge = createBridge({ port, claudeBin, controlToken, allowedOrigins, pairingsFile: f.pairingsFile, workDir: path.join(f.stateDir, "work"), workspace, fullAccess: cli.fullAccess, workspaceFile: path.join(f.stateDir, "workspace.json"), label: cli.label, stateDir: f.stateDir, noWeb: cli.noWeb, log: (l) => console.log(`  ${l}`) });
  try {
    await bridge.start();
  } catch (e) {
    const why = (e as ErrLike).code === "EADDRINUSE" ? `port ${port} is already in use (is the bridge already running?)` : (e as ErrLike).message;
    console.error(`\nThe bridge did not start: ${why}\n`);
    if ((e as ErrLike).code !== "EADDRINUSE") writeStatus({ ok: false, reason: why }); // a bridge that already runs keeps its own token and status
    process.exit((e as ErrLike).code === "EADDRINUSE" ? EXIT_PORT_IN_USE : 1); // the supervisor reads this one: never two bridges
  }
  try {
    fs.mkdirSync(f.stateDir, { recursive: true, mode: 0o700 });
    fs.rmSync(f.tokenFile, { force: true }); // never write through a symlink
    fs.writeFileSync(f.tokenFile, controlToken, { mode: 0o600, flag: "wx" });
  } catch {
    /* --code will say there is no token */
  }
  // A note left by an update that restarted this bridge: say so once, then remove it.
  const updateNote = path.join(f.stateDir, "update.json");
  try {
    const n = JSON.parse(fs.readFileSync(updateNote, "utf8")) as { from?: unknown; to?: unknown; at?: unknown };
    console.log(`  updated from ${cleanForLog(n.from)} to ${cleanForLog(n.to)} at ${cleanForLog(n.at)}`);
    fs.rmSync(updateNote, { force: true });
  } catch (e) {
    if ((e as ErrLike).code !== "ENOENT") {
      console.log("  update.json could not be read; removed it");
      try { fs.rmSync(updateNote, { force: true }); } catch { /* ignore */ }
    }
  }
  const who = login.info.email ? ` (${login.info.email})` : "";
  const billing = `Claude subscription${who}, plan ${login.info.subscriptionType}`;
  writeStatus({ ok: true, port: bridge.port, billing });
  console.log(`
Gilb Claude Code bridge
  Listening:    http://127.0.0.1:${bridge.port}  (this computer only)
  Billing:      ${billing}
                API keys are removed from every Claude Code run; none is ever used.
  Claude Code:  your own \`${platform === "win32" && launch.ok ? launch.shown : claudeBin}\`; chat turns: tools off (no shell, no files, no web)${bridge.workspacePath ? `; code turns: ${bridge.access === "computer" ? "computer mode (full access)" : "folder mode (only the code folder)"}` : ""}
${bridge.access === "computer" ? `  ${platform === "win32" ? FULL_ACCESS_NOTICE_WINDOWS : FULL_ACCESS_NOTICE}\n` : cli.fullAccess ? `  ${FULL_ACCESS_SAVED_FOLDER_NOTICE}\n` : ""}${bridge.workspacePath ? `  Code folder:  ${bridge.workspacePath}  (${bridge.access === "computer" ? "the start folder of a code turn; full computer access is on" : platform === "win32" ? "a code turn may read and edit files only there; it cannot run commands on Windows" : "a code turn may read, edit and run commands only there"})\n` : ""}
  Allowed apps: ${allowedOrigins.join(", ")}
                (any other web page is refused; add one with --allow-origin)

${pairingBanner(bridge.pairingCode, process.stdout.isTTY === true, `node ${commandPathForPerson(fileURLToPath(import.meta.url), home, platform)} --code`)}
  Press Ctrl+C to stop. (Later: \`node ${commandPathForPerson(fileURLToPath(import.meta.url), home, platform)} --code\` prints the current code.)
`);
  const stop = () => bridge.close().then(() => process.exit(0));
  // Started by --supervise: when the supervisor is gone (killed, not stopped), do not carry on as an unwatched second bridge.
  const supervisorPid = Number(process.env.GILB_BRIDGE_SUPERVISOR_PID);
  if (supervisorPid > 0) setInterval(() => void (pidAlive(supervisorPid) || stop()), 5000).unref();
  installProcessHandlers(bridge, process, platform); // SIGINT, SIGTERM, SIGHUP (a closed Terminal), SIGBREAK; exit kills what is left
}

// Started as a program? Compare real paths: node gives import.meta.url the real path, while argv[1] keeps the symlink a person
// (or a symlinked home or app folder) reached the file through.
const isMain = (() => {
  try {
    return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  main();
}
