// @vitest-environment node
// The bridge's codexWeb.ts is a copy of the connector's research-on-Codex code (C4, PR #346): the argv, the PreToolUse hook, the guard log and the reader.
// This test compares every copied declaration with the connector's, so a change on one side shows up here (the pattern of researchWebDrift.test.mjs).
// The connector's source is found at ../../gilb-connector/src/connector.ts; CODEX_WEB_DRIFT_CONNECTOR names another file (the drift check of this test itself uses it).
// A function the bridge changes on purpose is compared after the listed replacements are applied to the connector's text: each must still be found exactly once,
// so a connector that changes the lines the bridge adapted fails here too.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const connectorFile = process.env.CODEX_WEB_DRIFT_CONNECTOR || path.join(here, "..", "..", "gilb-connector", "src", "connector.ts");
const bridgeFile = path.join(here, "codexWeb.ts");
const connectorText = fs.readFileSync(connectorFile, "utf8");
const bridgeText = fs.readFileSync(bridgeFile, "utf8");

/** Functions copied unchanged (the first line may differ by `export `). */
export const SAME = [
  "codexAuthDetails", "codexStoredAuthMode", "codexStoredApiKey", "tomlString", "tomlStringArray", "parseCodexFeatureNames",
  "codexWebVersionOk", "codexWebFeaturesOk", "codexWebHookCommand", "codexWebHookDecision", "codexWebHookMain", "codexWebArgsFrom",
  "codexOwnSetupFiles", "readHookLog", "toolCallLine", "searchResultAddress", "safeTail",
];

/** Functions the bridge adapts: the replacements applied to the connector's text, each found exactly once. */
export const ADAPTED = {
  codexExecArgs: [
    ["  nestedArgs: readonly string[];\n  disable: readonly string[];\n  model?: string | undefined;\n  nodePath?: string;\n}): string[] {", "  mcpUrl: string;\n  disable: readonly string[];\n  model?: string | undefined;\n}): string[] {"],
    ["    \"-c\",\n    `mcp_servers.GilbPlatform.command=${tomlString(input.nodePath ?? process.execPath)}`,\n    \"-c\",\n    `mcp_servers.GilbPlatform.args=${tomlStringArray(input.nestedArgs)}`,\n    \"-c\",\n    'mcp_servers.GilbPlatform.default_tools_approval_mode=\"approve\"',\n    \"-c\",\n    \"mcp_servers.GilbPlatform.startup_timeout_sec=90\",\n",
      "    \"-c\",\n    `mcp_servers.gilb.url=${tomlString(input.mcpUrl)}`,\n    \"-c\",\n    'mcp_servers.gilb.default_tools_approval_mode=\"approve\"',\n    \"-c\",\n    \"mcp_servers.gilb.startup_timeout_sec=30\",\n"],
    ["mcp_servers.GilbPlatform.tool_timeout_sec=", "mcp_servers.gilb.tool_timeout_sec="],
  ],
  codexWebExecArgs: [
    ["  nestedArgs: readonly string[];\n  disable: readonly string[];\n  hookCommand: string;\n  model?: string | undefined;\n  nodePath?: string;\n}): string[] {", "  mcpUrl: string;\n  disable: readonly string[];\n  hookCommand: string;\n  model?: string | undefined;\n}): string[] {"],
  ],
  logCodexWebStopped: [["gilb-connector: research run", "gilb-bridge: research run"]],
  codexWebReader: [
    ["export function codexWebReader(addressesFile: string, hookLog: string, hopId: string): HopLineReader {", "export function codexWebReader(onAddress: (address: string) => void, hookLog: string, hopId: string): HopLineReader {"],
    ["if (address !== undefined) appendFileSync(addressesFile, `${address}\\n`);", "if (address !== undefined) onAddress(address);"],
    ['row.server !== "GilbPlatform"', "row.server !== CODEX_WEB_SERVER"],
    ["entry.name === `mcp__GilbPlatform__${tool}`", "entry.name === `mcp__${CODEX_WEB_SERVER}__${tool}`"],
  ],
  // SEC1 F7: the bridge shows the person's own paths with ~ (codexSetupPathShown); the connector shows them whole.
  codexResearchOwnSetupRefusal: [
    [`  const one = (file: string): string => file.replace(/[\\r\\n]+/g, " ").slice(0, 200);`, `  const one = (file: string): string => codexSetupPathShown(file, env, platform).replace(/[\\r\\n]+/g, " ").slice(0, 200);`],
  ],
};

/** Constants and blocks copied unchanged, or with the replacements listed: [start line pattern, end line pattern, replacements]. */
export const BLOCKS = {
  CODEX_DISABLE_FEATURES: [/^export const CODEX_DISABLE_FEATURES = \[/, /^\];/, []],
  CODEX_WEB_VERSION_PREFIX: [/^export const CODEX_WEB_VERSION_PREFIX/, /^export const CODEX_WEB_VERSION_PREFIX/, []],
  WEB_HOOK_CONSTS: [/^const WEB_HOOK_ALLOWED_MCP/, /^const WEB_HOOK_RESPONSE_LENGTHS/, [['new Set(["mcp__GilbPlatform__open_page", "mcp__GilbPlatform__save_findings"])', 'new Set([`mcp__${CODEX_WEB_SERVER}__open_page`, `mcp__${CODEX_WEB_SERVER}__save_findings`])']]],
  WEB_HOOK_STDIN_MAX: [/^const WEB_HOOK_STDIN_MAX/, /^const WEB_HOOK_STDIN_MAX/, []],
  CODEX_WEB_ISOLATION_ARGS: [/^const CODEX_WEB_ISOLATION_ARGS/, /^\];/, []],
  CODEX_WEB_BYPASS_NOTICE: [/^const CODEX_WEB_BYPASS_NOTICE/, /^const CODEX_WEB_BYPASS_NOTICE/, []],
  CODEX_WEB_PLATFORM_TOOLS: [/^const CODEX_WEB_PLATFORM_TOOLS/, /^const CODEX_WEB_PLATFORM_TOOLS/, []],
  CODEX_WEB_NAMES: [/^const CODEX_WEB_NAMES/, /^const CODEX_WEB_NAMES/, [["`mcp__GilbPlatform__${tool}`", "`mcp__${CODEX_WEB_SERVER}__${tool}`"]]],
  TOOL_CALLS_MAX: [/^const TOOL_CALLS_MAX/, /^const TOOL_CALLS_MAX/, []],
  TOOL_CALL_CHARS: [/^const TOOL_CALL_CHARS/, /^const TOOL_CALL_CHARS/, []],
  TOOL_TAG_KEYS: [/^const TOOL_TAG_KEYS/, /^const TOOL_TAG_KEYS/, []],
  PAGE_ADDRESS_MAX: [/^const PAGE_ADDRESS_MAX/, /^const PAGE_ADDRESS_MAX/, []],
  HookLogRecord: [/^export interface HookLogRecord/, /^}/, []],
  CodexProbe: [/^export type CodexProbe/, /^export type CodexProbe/, []],
  probeByStat: [/^const probeByStat/, /^};/, []],
};

/** The declaration of NAME: from its `function NAME` / `class NAME` line to the next line that is exactly `}`; "export " is ignored. */
export function declaration(text, name) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^(?:export )?(?:async )?(?:function|class) ${name}\\b`).test(l));
  if (start < 0) return null;
  let end = start;
  while (end < lines.length && lines[end] !== "}") end++;
  const body = lines.slice(start, end + 1);
  body[0] = body[0].replace(/^export /, "");
  return body.join("\n");
}

/** A block of lines from the first line matching START to the first line matching END; "export " at the start is ignored. */
export function block(text, start, end) {
  const lines = text.split("\n");
  const from = lines.findIndex((l) => start.test(l));
  if (from < 0) return null;
  let to = from;
  while (to < lines.length && !end.test(lines[to])) to++;
  const body = lines.slice(from, to + 1);
  body[0] = body[0].replace(/^export /, "");
  return body.join("\n");
}

/** The replacements, each found exactly once; null when one is not found (the connector changed the lines the bridge adapted). */
export function adapt(text, replacements) {
  if (text === null) return null;
  let out = text;
  for (const [from, to] of replacements) {
    if (out.split(from).length !== 2) return null;
    out = out.replace(from, () => to);
  }
  return out;
}

/** Every difference between the connector's text and the bridge's, as names. Empty when the copy is in step. */
export function drift(connector, bridge) {
  const found = [];
  for (const name of SAME) {
    const c = declaration(connector, name);
    if (c === null || declaration(bridge, name) !== c) found.push(name);
  }
  for (const [name, replacements] of Object.entries(ADAPTED)) {
    const c = adapt(declaration(connector, name), replacements.map(([a, b]) => [a.replace(/^export /, ""), b.replace(/^export /, "")]));
    if (c === null || declaration(bridge, name) !== c) found.push(name);
  }
  for (const [name, [start, end, replacements]] of Object.entries(BLOCKS)) {
    const c = adapt(block(connector, start, end), replacements);
    if (c === null || block(bridge, start, end)?.replace(/^export /, "") !== c.replace(/^export /, "")) found.push(name);
  }
  return found;
}

describe("codexWeb.ts against the connector's research-on-Codex code", () => {
  it("carries the e619453b comment at the top", () => {
    expect(bridgeText.startsWith("// Copied from units/gilb-connector/src/connector.ts at e619453b (PR #346")).toBe(true);
  });
  it("finds every copied name in both files", () => {
    for (const name of [...SAME, ...Object.keys(ADAPTED)]) {
      expect(declaration(bridgeText, name), `${name} in the bridge`).not.toBeNull();
      expect(declaration(connectorText, name), `${name} in the connector`).not.toBeNull();
    }
    for (const [name, [start, end]] of Object.entries(BLOCKS)) {
      expect(block(bridgeText, start, end), `${name} in the bridge`).not.toBeNull();
      expect(block(connectorText, start, end), `${name} in the connector`).not.toBeNull();
    }
  });
  it("every declaration is the same in both files (with the named changes only)", () => {
    expect(drift(connectorText, bridgeText)).toEqual([]);
  });
  it("fails when one character of the connector's copy changes (a hook allow-list entry, a reader line, the isolation flags)", () => {
    for (const [from, to] of [
      ['const WEB_HOOK_SEARCH_MAX = 4;', 'const WEB_HOOK_SEARCH_MAX = 5;'],
      ["if (!allowed || (!started && action !== \"search\"))", "if (!allowed || (!started && action !== \"serch\"))"],
      ['"project_doc_max_bytes=0"', '"project_doc_max_bytes=1"'],
      ["if (tool !== \"webrun\") return deny", "if (tool !== \"webrun2\") return deny"],
      ['row.server !== "GilbPlatform"', 'row.server !== "GilbPlatfom"'],
    ]) {
      expect(connectorText.split(from).length, from).toBe(2);
      expect(drift(connectorText.replace(from, to), bridgeText).length, from).toBeGreaterThan(0);
    }
  });
  it("fails when the bridge's copy changes by one character", () => {
    const changed = bridgeText.replace("const WEB_HOOK_Q_MAX = 300;", "const WEB_HOOK_Q_MAX = 301;");
    expect(changed).not.toBe(bridgeText);
    // WEB_HOOK_Q_MAX sits inside the WEB_HOOK_CONSTS block.
    expect(drift(connectorText, changed)).toContain("WEB_HOOK_CONSTS");
    const reader = bridgeText.replace('stop("a tool call the guard did not allow", kill);', 'stop("a tool call the guard allowed", kill);');
    expect(reader).not.toBe(bridgeText);
    expect(drift(connectorText, reader)).toContain("codexWebReader");
  });
  it("fails when the connector changes a line the bridge adapted (the replacement is no longer found)", () => {
    const moved = connectorText.replace("mcp_servers.GilbPlatform.startup_timeout_sec=90", "mcp_servers.GilbPlatform.startup_timeout_sec=91");
    expect(moved).not.toBe(connectorText);
    expect(drift(moved, bridgeText)).toContain("codexExecArgs");
  });
});
