// @vitest-environment node
// Spec: Grok.Chat PASS (7), Grok cannot touch files by its own tools.
// Wrong reading: `file` is caught because such a call has no tool name. Right: it is refused also when it names a gilb tool.
import { expect, it } from "vitest";
import { grokToolAllowed } from "./grokEngine.ts";

it("a gilb call that carries `file` is refused, pending or completed", () => {
  for (const status of [undefined, "completed"]) {
    const d = grokToolAllowed({ toolCallId: "f", title: "use_tool", ...(status ? { status } : {}), rawInput: { tool_name: "gilb__echo_word", file: "a.json" }, _meta: { "x.ai/tool": { name: "use_tool" } } });
    expect(d.ok).toBe(false);
  }
});
