/**
 * Batch 8: every PowerShell child of the bridge on Windows gets the system module folders only as `PSModulePath` (without any, current Windows spends 17 to 31 s scanning for modules, measured by the cim-probe).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
import { dialogEnv, listProcs, ownProcStart, powerShellModulePath } from "../bridge/bridge.mjs";

const SYS = "C:\\Windows\\system32\\WindowsPowerShell\\v1.0\\Modules;C:\\Program Files\\WindowsPowerShell\\Modules";
const HOSTILE = "C:\\Users\\x\\Documents\\WindowsPowerShell\\Modules;\\\\evil\\share";

describe("powerShellModulePath and the environment of a PowerShell child", () => {
  it("is exactly the system folder and Program Files' folder, built from the bridge's own SystemRoot and ProgramFiles", () => {
    expect(powerShellModulePath({ SystemRoot: "C:\\Windows", ProgramFiles: "C:\\Program Files" })).toBe(SYS);
    expect(powerShellModulePath({ SystemRoot: "D:\\Win", ProgramFiles: "D:\\Apps\\" })).toBe("D:\\Win\\system32\\WindowsPowerShell\\v1.0\\Modules;D:\\Apps\\WindowsPowerShell\\Modules");
    expect(powerShellModulePath({ windir: "E:\\W", ProgramFiles: "E:\\P" })).toBe("E:\\W\\system32\\WindowsPowerShell\\v1.0\\Modules;E:\\P\\WindowsPowerShell\\Modules");
  });
  it("a missing, relative, network or list-carrying SystemRoot or ProgramFiles gives the defaults", () => {
    expect(powerShellModulePath({})).toBe(SYS);
    for (const bad of ["Windows", "\\\\srv\\share", "C:\\a;C:\\b", "", "..\\x"]) {
      expect(powerShellModulePath({ SystemRoot: bad, ProgramFiles: bad })).toBe(SYS);
    }
  });
  it("a hostile PSModulePath in the bridge's environment never reaches the child", () => {
    const e = dialogEnv("win32", { SystemRoot: "C:\\Windows", ProgramFiles: "C:\\Program Files", PSModulePath: HOSTILE, psmodulepath: HOSTILE, USERNAME: "u" });
    expect(e.PSModulePath).toBe(SYS);
    expect(Object.keys(e).filter((k) => k.toLowerCase() === "psmodulepath")).toEqual(["PSModulePath"]);
    expect(JSON.stringify(e)).not.toContain("evil");
    expect(JSON.stringify(e)).not.toContain("Documents");
  });
  it("the win32 child environment holds the system-only PSModulePath; macOS and Linux are unchanged (no PSModulePath)", () => {
    expect(dialogEnv("win32", { SystemRoot: "C:\\Windows" }).PSModulePath).toBe(SYS);
    expect(dialogEnv("darwin", { HOME: "/h", PSModulePath: HOSTILE })).not.toHaveProperty("PSModulePath");
    expect(dialogEnv("linux", { HOME: "/h", PSModulePath: HOSTILE })).not.toHaveProperty("PSModulePath");
  });
  it("the process list and the own-start query run PowerShell with that environment", async () => {
    const seen = [];
    const run = async (file, args, env) => { seen.push(env); return "[]"; };
    await listProcs("win32", { SystemRoot: "C:\\Windows", PSModulePath: HOSTILE }, run);
    await ownProcStart("win32", { SystemRoot: "C:\\Windows", PSModulePath: HOSTILE }, run, 4242);
    expect(seen).toHaveLength(2);
    for (const e of seen) expect(e.PSModulePath).toBe(SYS);
  });
  it("every place that starts PowerShell on Windows builds its environment with it: dialogEnv, or the process-ending helper's own env option", () => {
    const text = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    const helper = text.slice(text.indexOf("const codexRunPowerShell ="), text.indexOf("export async function endCodexTurnLeftovers"));
    expect(helper).toContain("env: { ...process.env, PSModulePath: powerShellModulePath(env) }");
    // every call of a PowerShell program passes dialogEnv (the folder dialog, the access dialog, the lists), except that helper
    const lines = text.split("\n").filter((l) => /execFile(Sync)?\(|run\(windowsPowerShell|run\(c\.file/.test(l) && /windowsPowerShell|powershell\.exe|c\.file|\bps\b|\bfile\b/.test(l));
    for (const l of lines.filter((x) => !x.includes("codexRunPowerShell") && /windowsPowerShell|powershell\.exe|execFileSync\(ps,/.test(x))) expect(l, l).toContain("dialogEnv(");
  });
});
