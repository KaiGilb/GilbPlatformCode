// @vitest-environment node
// Spec: Grok.Chat PASS (5), a GilbPlatform tool call works.
// Wrong reading: "a tool call works" holds when Grok happens to guess the tool's name. Right: Grok can look the tool up.
// Measured on grok 1.0.77, 2027-01-01: a bare "Read" in [permission] deny also refuses search_tool ("deny rule on read"), so Grok never
// learns a gilb tool's name or arguments. "Read(/**)" leaves search_tool working and still refuses use_tool's tool_input_file.
import { expect, it } from "vitest";
import { GROK_CONFIG } from "./grokEngine.ts";

it("the deny list does not switch off search_tool, and still refuses reading a file", () => {
  const rules = [...GROK_CONFIG.slice(GROK_CONFIG.indexOf("deny = ["), GROK_CONFIG.indexOf("]", GROK_CONFIG.indexOf("deny = ["))).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  expect(rules).not.toContain("Read");
  expect(rules).toContain("Read(/**)");
});

// Spec: Grok.Chat PASS (7). Wrong reading: only Grok's own tools count. Right: hooks and servers from Claude Code or Cursor on this computer stay off too.
it("every Claude Code and Cursor source is switched off in the child, whatever the parent says", async () => {
  const { grokChildEnv } = await import("./grokEngine.ts");
  const env = grokChildEnv({ HOME: "/h", GROK_CLAUDE_HOOKS_ENABLED: "true" }, { grokHome: "/g", authPath: "/a" });
  for (const who of ["CLAUDE", "CURSOR"]) for (const what of ["MCPS", "SKILLS", "HOOKS", "RULES", "AGENTS"]) expect(env[`GROK_${who}_${what}_ENABLED`]).toBe("false");
});
