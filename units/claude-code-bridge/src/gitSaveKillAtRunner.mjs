// Used by gitSave.indexLockRecovery.test.mjs: writes a file, saves it with the bridge's own saveTurnToGit, and SIGKILLs itself at the
// named point of the bridge's write of .git/index (a stand-in for a kill at exactly that moment). Arguments: <repo> <privateDir> <point>.
//   beforeIndexLockRename: the empty index.lock exists (made, closed), the checked index not yet renamed onto it
//   beforeIndexRename:     the checked index was renamed onto index.lock; not yet onto .git/index
//   beforeRefRename:       .git/index is replaced; the branch lock is not yet renamed onto the branch
import fs from "node:fs";
import path from "node:path";
import { saveTurnToGit } from "../bridge/bridge.mjs";

const [repo, priv, point] = process.argv.slice(2);
const gd = path.join(repo, ".git");
const real = fs.renameSync;
fs.renameSync = (from, to) => {
  const dest = String(to);
  const hit =
    (point === "beforeIndexLockRename" && dest === path.join(gd, "index.lock")) ||
    (point === "beforeIndexRename" && dest === path.join(gd, "index")) ||
    (point === "beforeRefRename" && dest.startsWith(path.join(gd, "refs", "heads") + path.sep) && !dest.endsWith(".lock"));
  if (hit) process.kill(process.pid, "SIGKILL");
  return real(from, to);
};
fs.writeFileSync(path.join(repo, "killed.txt"), "x");
const r = await saveTurnToGit({ folder: repo, summary: "killed save", turnId: "k", env: process.env, privateDir: priv });
process.stdout.write(`finished ${r.ok ? "ok" : r.reason}\n`);
