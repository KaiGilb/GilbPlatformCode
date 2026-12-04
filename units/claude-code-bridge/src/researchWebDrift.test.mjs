// @vitest-environment node
// The bridge's researchWeb.ts is a copy of the connector's research code. This test compares the declarations, so a change on one side shows up here.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const connectorFile = path.join(here, "..", "..", "gilb-connector", "src", "connector.ts");
const bridgeFile = path.join(here, "researchWeb.ts");
const connectorText = fs.readFileSync(connectorFile, "utf8");
const bridgeText = fs.readFileSync(bridgeFile, "utf8");

const NAMES = [
  "parseBriefArgs", "BriefCopyGuard", "briefHash", "briefNormalise", "briefFoldLetters", "briefSwapDigits", "briefFold", "briefWordsOf", "briefNumbers", "briefCodeWords", "briefHosts", "briefIsFree", "briefLooksRandom", "briefAnswerHosts", "briefPrivateIp", "briefScriptOf", "briefMixedScript", "briefLongRuns", "isForbiddenAddress", "checkPageAddress", "sameSearchAddress", "pinnedLookup", "openPage",
  "pageHtmlToText", "PageStore", "openPageInRun", "checkOneFinding", "checkFindings", "FindingsSlot", "saveFindingsReply", "findingsForChat", "searchResultAddresses",
];

/** The declaration of NAME: from its `function NAME` / `class NAME` line to the next line that is exactly `}`; "export " is ignored. */
function declaration(text, name) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^(?:export )?(?:async )?(?:function|class) ${name}\\b`).test(l));
  if (start < 0) return null;
  let end = start;
  while (end < lines.length && lines[end] !== "}") end++;
  const body = lines.slice(start, end + 1);
  body[0] = body[0].replace(/^export /, "");
  return body.join("\n");
}

const connectorHasResearch = connectorText.includes("RESEARCH_TOOL_NAME");

describe("researchWeb.ts against the connector", () => {
  it("carries the 998d7008 comment at the top", () => {
    expect(bridgeText.startsWith("// Copied from units/gilb-connector/src/connector.ts at 998d7008 (research hand-off, release A, R6 brief check plus long numbers across separators, dashes and more letters folded). Keep in step: researchWebDrift.test.mjs compares the two.")).toBe(true);
    expect(bridgeText.split("\n")[0]).toContain("998d7008");
    expect(bridgeText.split("\n")[0]).not.toContain("ba529774");
  });
  it("finds every name in the bridge copy", () => {
    for (const name of NAMES) expect(declaration(bridgeText, name), name).not.toBeNull();
  });
  const title = connectorHasResearch ? "declarations are the same in both files" : "skipped until the connector's research code is on main";
  (connectorHasResearch ? it : it.skip)(title, () => {
    for (const name of NAMES) {
      const c = declaration(connectorText, name);
      expect(c, `${name} in the connector`).not.toBeNull();
      expect(declaration(bridgeText, name), name).toBe(c);
    }
  });
});
