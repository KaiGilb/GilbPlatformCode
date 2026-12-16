/**
 * The sweep, at the start of a git save, of what a dead bridge process left at the top of the git folder
 * (its temporary ref file, its quarantine folders and index files). One job: remove each such entry whose
 * named process is proved gone. The bridge passes in what it knows (the name test, the pid proof), so this
 * file imports nothing of the bridge and the build can inline it.
 */
import fs from "node:fs";
import path from "node:path";

/** What the sweep needs. `listNames` and `remove` default to the real file system; a test passes its own. */
export interface SweepDeadLeftovers {
  /** The git folder to sweep. */
  gitDir: string;
  /** True when the name is one the bridge makes (ref temp, quarantine folder, index file or its lock). */
  isOwnName: (name: string) => boolean;
  /** True only when the process with this pid is proved gone. */
  pidGone: (pid: number) => boolean;
  /** The pid of this process; its own leftovers are not swept here. */
  ownPid: number;
  /** Where a failure is told. */
  log?: ((line: string) => void) | undefined;
  /** The names in gitDir. */
  listNames?: (dir: string) => string[];
  /** Removes one path; a link is removed itself and never followed. */
  remove?: (full: string) => void;
}

const errCode = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? "error");

/**
 * Removes the bridge-made entries of `gitDir` that were named by a process proved dead.
 * Each entry is tried on its own: one that cannot be removed is logged with its error and the sweep goes on,
 * because a leftover that stays (a dead process's index lock) makes the next save refuse. Entries named by this
 * process or by a live one are left alone.
 */
export function sweepDeadLeftovers(a: SweepDeadLeftovers): void {
  const list = a.listNames ?? ((d: string) => fs.readdirSync(d));
  const remove = a.remove ?? ((full: string) => fs.rmSync(full, { force: true, recursive: true })); // rmSync recursive removes a link itself and never follows it
  let names: string[];
  try {
    names = list(a.gitDir);
  } catch (e) {
    a.log?.(`git save: could not list the git folder for leftovers (${errCode(e)}); the next save tries again`);
    return;
  }
  for (const n of names) {
    if (!a.isOwnName(n)) continue;
    const pid = Number(n.split("-")[3]);
    if (pid === a.ownPid || !a.pidGone(pid)) continue;
    try {
      remove(path.join(a.gitDir, n));
    } catch (e) {
      // Said, never told as removed (the name only: the path holds the person's folder names).
      a.log?.(`git save: could not remove ${n} (${errCode(e)}); the next save tries again`);
    }
  }
}
