// HACK-WIN6 (probe only): a process that keeps saving the bridge's own record files (real settler / real guard) until the harness kills it, to see what a crash leaves on disk.
import { pathToFileURL } from "node:url";
const [, , bridge, root, mode] = process.argv;
const B = await import(pathToFileURL(bridge).href);
const alive = [{ pid: 4242, created: "639000000000000001" }, { pid: 4243, created: "639000000000000002" }, { pid: 4244, created: "639000000000000003" }];
if (mode === "leftovers") {
  const s = B.createCodexLeftoverSettler({ platform: "win32", running: () => 0, end: async () => ({ answer: "failed", alive }), endAlive: async () => ({ answer: "failed", alive }), block: () => {}, root, log: () => {} });
  console.log("READY");
  for (let i = 0; ; i++) await s.settle("C:\\folder-" + (i % 20), Date.now());
} else {
  const g = B.createCodexFolderGuard({ platform: "win32", log: () => {}, quarantineRoot: root, profileFor: () => ({ refused: "x" }) });
  console.log("READY");
  for (let i = 0; ; i++) g.block("C:\\folder-" + (i % 60), "leftovers " + new Date().toISOString());
}
