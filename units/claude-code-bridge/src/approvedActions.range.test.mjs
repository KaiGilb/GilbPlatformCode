// @vitest-environment node
// Approved actions (0.4.2, fix round 2, batch 2): the prechecks are COMPLETE (every page, every commit has a reviewed PR) and run AT THE MOMENT OF ACTION (L1).
// Findings: M2 (only the first 100 commits and the first page of each list were read), M1 (a commit with no pull request passed), L1 (checks ran at the request only).
//
// LABELS (the brief's rule): every `gh` here is a FAKE (MOCK). Nothing was measured on real GitHub: no gh, no network, no GitHub write was made. The fake imitates these
// endpoints and every shape below is a GUESS, not a measured call:
//   GET repos/{o}/{r}/compare/{base}...{head}?per_page&page   -> { status, ahead_by, merge_base_commit: { sha }, commits: [{ sha }] }  (guess: ahead_by equals `git rev-list --count base..head`; commits are paged)
//   GET repos/{o}/{r}/commits/{sha}/pulls                       -> [{ number, title }]   (guess: also answers for a merge commit made by "Merge pull request", with that PR)
//   GET repos/{o}/{r}/pulls/{n}                                 -> { merged, merged_by, base: { ref }, user: { login }, head: { sha } }
//   GET repos/{o}/{r}/pulls/{n}/reviews                         -> [{ state, user: { login }, commit_id }]   (guess: oldest first; states APPROVED, CHANGES_REQUESTED, DISMISSED, COMMENTED)
//   GET repos/{o}/{r}/collaborators/{u}/permission              -> { permission, role_name }   (guess: role_name is one of admin, maintain, write, triage, read; 404 for a non-collaborator)
//   GET repos/{o}/{r}/commits/{sha}/check-runs                  -> { total_count, check_runs: [{ status, conclusion }] }
// The ssh to the gate, /version and the key file are stand-ins too. So every result here is MOCK; real GitHub paging is UNPROVEN.
// No POSIX mode bit is asserted; the key file helper is the same as approvedActions.test.mjs (plainFileCheck does the platform part).
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as A from "./approvedActions.ts";
import { plainFileCheck } from "./settingGrants.ts";
import { removeTestDir } from "./testTeardown.mjs";
import { makeOpenSshKey } from "./shipKeyFixture.mjs";

const LIVE = "a".repeat(40);
const TARGET = "b".repeat(40);
const OWNER = "1".repeat(64);
const SHIP_ORIGIN = "https://gilb.com";
const SESSION = { projectId: "p1", sessionId: "turn-1", owner: OWNER, pairingOrigin: "https://gilb.com" };
const who = () => ({ pairingOrigin: SHIP_ORIGIN, owner: OWNER });
const PR_OK = { number: 7, title: "Fix a thing", mergedBy: "kai", merged: true, review: "approved" };
/** The n-th commit SHA of a made-up range (40 hex, unique). */
const HEAD = "e".repeat(40);
const sha = (n) => n.toString(16).padStart(40, "0");

let tmp;
const root = () => (tmp ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "approved-range-"))));
afterEach(async () => { if (tmp) await removeTestDir(tmp); tmp = undefined; });
const stateOf = () => path.join(root(), "state");
function putKey() {
  fs.mkdirSync(path.join(stateOf(), "ship"), { recursive: true });
  const k = path.join(stateOf(), "ship", A.SHIP_KEY_NAME);
  if (!fs.existsSync(k)) fs.writeFileSync(k, makeOpenSshKey().text, { mode: 0o600 }); // once: a different key is refused by the pin
  fs.chmodSync(k, 0o600);
}

/**
 * A fake GitHub (MOCK, all shapes GUESSED, see the header). `world.commits` is [{ sha, pulls: [prNumber] }]; `world.prs` maps a number to
 * { merged, base, reviews }; `world.runs` is the list of check runs. `world.pageCap` simulates a server that never serves a second page of commits.
 * Honours per_page and page; records every call in `calls`.
 */
function fakeGh(world) {
  const calls = [];
  const slice = (list, q) => { const per = Number(q.get("per_page") ?? 30); const page = Number(q.get("page") ?? 1); return list.slice((page - 1) * per, page * per); };
  const sshExec = (file, args, _opts, cb) => {
    const u = new URL(`https://x/${args[1]}`);
    const p = u.pathname.replace(/^\//, "").replace(/^repos\/[^/]+\/[^/]+\//, "");
    calls.push(p + u.search);
    let out;
    let m;
    if ((m = p.match(/^compare\/(.+)\.\.\.(.+)$/))) {
      if (m[2] === "main") out = { status: world.mainStatus ?? "behind" };
      else out = { status: world.status ?? "ahead", ahead_by: world.aheadBy ?? world.commits.length, merge_base_commit: { sha: world.mergeBase ?? m[1] }, commits: slice((world.listed ?? world.commits).map((c) => ({ sha: c.sha })), u.searchParams).slice(0, world.pageCap ?? Infinity) };
      if (world.pageCap && Number(u.searchParams.get("page") ?? 1) > 1) out.commits = [];
    } else if ((m = p.match(/^commits\/([0-9a-f]{40})\/pulls$/))) {
      const c = world.commits.find((x) => x.sha === m[1]);
      out = slice((c?.pulls ?? []).map((n) => ({ number: n, title: `PR ${n}` })), u.searchParams);
    } else if ((m = p.match(/^pulls\/(\d+)\/reviews$/))) out = slice(world.prs[m[1]]?.reviews ?? [], u.searchParams);
    else if ((m = p.match(/^pulls\/(\d+)$/))) { const x = world.prs[m[1]]; out = { merged: !!x?.merged, merged_by: { login: "kai" }, base: { ref: x?.base ?? "main" }, user: { login: x?.author ?? "author" }, head: { sha: x?.head ?? HEAD } }; }
    else if ((m = p.match(/^collaborators\/([^/]+)\/permission$/))) {
      const role = world.perms?.[m[1]] ?? "write";
      if (role === "404") return cb(new Error("HTTP 404: Not Found"));
      out = { permission: role === "maintain" ? "write" : role, role_name: role };
    }
    else if ((m = p.match(/^commits\/([0-9a-f]{40})\/check-runs$/))) out = { total_count: world.runs.length, check_runs: slice(world.runs, u.searchParams) };
    else return cb(new Error(`fake gh: no such endpoint ${p}`));
    cb(null, JSON.stringify(out));
  };
  return { sshExec, calls };
}
const APPROVED = [{ state: "APPROVED", user: { login: "rev" }, commit_id: HEAD }];
/** A world of `n` commits, each in merged+approved PR number (i+1) unless `over` says otherwise. */
function world(n, over = {}) {
  // The last commit is the target (the range ends at the SHA that is asked for).
  const commits = Array.from({ length: n }, (_v, i) => ({ sha: i === n - 1 ? TARGET : sha(i + 1), pulls: [i + 1] }));
  const prs = Object.fromEntries(commits.map((c, i) => [i + 1, { merged: true, base: "main", reviews: APPROVED }]));
  return { commits, prs, runs: [{ status: "completed", conclusion: "success" }], ...over };
}
/** The REAL realShipDeps code over the fake gh; /version, the change-log step and the ship itself are stand-ins. */
function depsOver(w, o = {}, realOpts = {}) {
  const g = fakeGh(w);
  const real = A.realShipDeps({ repo: "o/r", versionUrl: "x", ghPath: "gh", sshExec: g.sshExec, spawnImpl: () => { throw new Error("no spawn in this test"); }, ...realOpts });
  const d = { ...real, isMock: true, runs: [], async fetchVersion() { return LIVE; }, async changelogDryRun() { return { available: true, uncovered: [] }; }, async run(argv, env, onLine) { d.runs.push(argv); onLine("ok"); return 0; }, async gather() { return { pr: 1 }; }, ...o };
  return { d, calls: g.calls };
}
const mkBook = (deps, o = {}) => A.createActionBook({ stateDir: stateOf(), fileCheck: plainFileCheck, deps, sshPath: "/usr/bin/ssh", shipOrigin: SHIP_ORIGIN, shipProjects: ["p1"], ...o });
async function ask(deps, o = {}) {
  putKey();
  const book = mkBook(deps, o);
  const r = book.request("ship.backend", { sha: TARGET }, SESSION, "turn-1");
  await book.settled(r.requestId);
  return { book, id: r.requestId, card: book.cards(OWNER)[0]?.card, status: book.status(r.requestId, OWNER) };
}
/** A book-level MOCK deps set: everything passes, every check is counted. */
function counting(over = {}) {
  const d = {
    isMock: true, runs: [], n: { version: 0, onMain: 0, range: 0, ci: 0 },
    async fetchVersion() { d.n.version++; return LIVE; },
    async onMain() { d.n.onMain++; return true; },
    async range(live, head) { d.n.range++; return { relation: "ahead", prs: [PR_OK], aheadBy: 1, commits: [head], noPr: [], mergeBase: live }; },
    async ci() { d.n.ci++; return "success"; },
    async changelogDryRun() { return { available: true, uncovered: [] }; },
    async run(argv, _env, onLine) { d.runs.push(argv); onLine("ok"); return 0; },
    async gather() { return { pr: 1 }; },
    ...over,
  };
  return d;
}

describe("M2: the whole range is read (MOCK, gh shapes GUESSED)", () => {
  // Spec: M2 — a 101-commit range whose only bad commit is number 101 is refused (before: only the first 100 commits were read).
  it("a 101-commit range with the unmerged PR on commit 101 is refused", async () => {
    const w = world(101);
    w.commits[100].pulls = [999];
    w.prs[999] = { merged: false, base: "main", reviews: APPROVED };
    const { d, calls } = depsOver(w);
    const { status } = await ask(d);
    expect(status.status).toBe("refused");
    expect(status.reason).toMatch(/#999.*not merged/);
    expect(calls.filter((c) => c.startsWith("compare/") && !c.includes("...main")).length).toBeGreaterThanOrEqual(2); // two pages of the range were read
  });
  // Spec: M2 — control: the same range with every commit good is accepted and its card counts 101 commits.
  it("control: 101 good commits make a card that counts them", async () => {
    const { d } = depsOver(world(101));
    const { card, status } = await ask(d);
    expect(status.status).toBe("ready");
    expect(card.commits).toBe(101);
  });
  // Spec: M2 — GitHub lists fewer commits than git counts (a page never served) -> refused, never read as complete.
  it("a list shorter than the git count (a page never served) is refused", async () => {
    const { d } = depsOver(world(150, { pageCap: 100 }));
    const { status } = await ask(d);
    expect(status.status).toBe("refused");
    expect(status.reason).toMatch(/listed 100 commits but the range has 150/);
  });
  // Spec: M2 — more than 1000 commits is refused with a plain reason, and the 1001 commits are not walked one by one.
  it("more than 1000 commits is refused with the reason, after a single compare call", async () => {
    const { d, calls } = depsOver(world(5, { aheadBy: 1001 }));
    const { status } = await ask(d);
    expect(status.status).toBe("refused");
    expect(status.reason).toMatch(/1001 commits, more than the 1000/);
    expect(calls.filter((c) => c.includes("/pulls") || c.startsWith("pulls/"))).toEqual([]);
  });
  // Spec: M2 — exactly 1000 is allowed (the edge), an unreadable count is refused (fails closed).
  it("1000 commits is the limit, not over it; a missing ahead_by is refused", async () => {
    const book = (await ask(counting({ async range(live, head) { return { relation: "ahead", prs: [PR_OK], aheadBy: 1000, commits: [...Array.from({ length: 999 }, (_v, i) => sha(i + 1)), head], noPr: [], mergeBase: live }; } }))).status;
    expect(book.status).toBe("ready");
    await removeTestDir(tmp); tmp = undefined;
    const r = await ask(counting({ async range() { return { relation: "ahead", prs: [PR_OK], aheadBy: -1, commits: [], noPr: [], mergeBase: LIVE }; } }));
    expect(r.status.reason).toMatch(/could not be read/);
  });
  // Spec: M2 — the review and check-run lists are paged too (the hacker's four lists): a CHANGES_REQUESTED review past page 1, a failed run past page 1.
  it("a CHANGES_REQUESTED review on page 2 of the reviews, and a failed check run on page 2, are seen", async () => {
    const w = world(1);
    w.prs[1].reviews = [...Array.from({ length: 100 }, (_v, i) => ({ state: "APPROVED", user: { login: `a${i}` } })), { state: "CHANGES_REQUESTED", user: { login: "late" } }];
    const first = await ask(depsOver(w).d);
    expect(first.status.reason).toMatch(/#1.*not approved/);
    await removeTestDir(tmp); tmp = undefined;
    const w2 = world(1, { runs: [...Array.from({ length: 100 }, () => ({ status: "completed", conclusion: "success" })), { status: "completed", conclusion: "failure" }] });
    const second = await ask(depsOver(w2).d);
    expect(second.status.reason).toMatch(/CI for that SHA is failure/);
  });
});

describe("M1: every commit has a merged pull request into main (MOCK, gh shapes GUESSED)", () => {
  // Spec: M1 — a direct push (commit with no PR) is refused and the SHA is named.
  it("a direct-push commit with no pull request is refused, naming its SHA", async () => {
    const w = world(3);
    w.commits[1].pulls = [];
    const { status } = await ask(depsOver(w).d);
    expect(status.status).toBe("refused");
    expect(status.reason).toContain(sha(2));
    expect(status.reason).toMatch(/no merged pull request into main/);
  });
  // Spec: M1 — a PR that was merged into some other branch does not cover the commit.
  it("a commit whose only PR was merged into another branch is not covered", async () => {
    const w = world(2);
    w.prs[2].base = "release";
    const { status } = await ask(depsOver(w).d);
    expect(status.reason).toContain(TARGET);
  });
  // Spec: M1 — a merge commit made by GitHub ("Merge pull request #N") counts through its PR (guess) and an EMPTY answer for it refuses (fails closed).
  it("a merge commit counts through its PR when GitHub gives it; an empty answer for it is refused", async () => {
    const w = world(2);
    w.commits.splice(1, 0, { sha: sha(3), pulls: [1] }); // a merge commit of PR 1 (GUESS: GitHub links it to the PR)
    expect((await ask(depsOver(w).d)).status.status).toBe("ready");
    await removeTestDir(tmp); tmp = undefined;
    w.commits[1].pulls = [];
    expect((await ask(depsOver(w).d)).status.reason).toContain(sha(3));
  });
  // Spec: M1 — at the book: a noPr list from any deps refuses (the check is not only in the real gh code).
  it("the book refuses when the deps name a commit with no PR", async () => {
    const { status } = await ask(counting({ async range(live, head) { return { relation: "ahead", prs: [PR_OK], aheadBy: 1, commits: [head], noPr: [head], mergeBase: live }; } }));
    expect(status.reason).toContain(TARGET);
  });
});

describe("L1: the checks run three times, and the card is bound to the range (MOCK)", () => {
  // Spec: L1 — request, approval and just before the act each run every check.
  it("CI, main, range and live are each read 3 times by one approved ship", async () => {
    const d = counting();
    const { book, id, card } = await ask(d);
    expect(card.range).toBe(`${LIVE}..${sha(1) === card.sha ? card.sha : TARGET}`);
    expect(await book.approve(id, card.hash, who())).toEqual({ ok: true, status: "running" });
    await book.settled(id);
    expect(d.runs).toHaveLength(1);
    expect(d.n).toMatchObject({ onMain: 3, range: 3, ci: 3 });
    expect(d.n.version).toBe(4); // three prechecks and the read after the run
  });
  // Spec: L1 — CI turns red after the card: refused AT APPROVAL, nothing runs, the request is dead and the same card cannot be approved again.
  it("CI turns red after the card: the approval is refused and nothing is shipped", async () => {
    let n = 0;
    const d = counting({ async ci() { return ++n === 1 ? "success" : "failure"; } });
    const { book, id, card } = await ask(d);
    const r = await book.approve(id, card.hash, who());
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(r.error).toMatch(/CI for that SHA is failure.*approval.*new request/s);
    expect(d.runs).toEqual([]);
    expect(book.status(id, OWNER).status).toBe("refused");
    expect(book.cards(OWNER)).toEqual([]);
    expect((await book.approve(id, card.hash, who())).ok).toBe(false);
  });
  // Spec: L1 — main moves so the SHA is off main after the approval: refused BEFORE THE SHIP ACT (the 3rd check), nothing runs.
  it("the SHA leaves main after the approval: refused just before the ship act, no ssh run", async () => {
    let n = 0;
    const d = counting({ async onMain() { return ++n < 3; } });
    const { book, id, card } = await ask(d);
    expect(await book.approve(id, card.hash, who())).toEqual({ ok: true, status: "running" }); // check 2 passed
    await book.settled(id);
    expect(d.runs).toEqual([]);
    const s = book.status(id, OWNER);
    expect(s.status).toBe("refused");
    expect(s.reason).toMatch(/not on origin\/main.*just before the ship act/);
    expect(s.result).toBeUndefined();
  });
  // Spec: L1 — the live SHA moved (someone else shipped) between the card and the click.
  it("the live version moves after the card: refused at approval", async () => {
    let n = 0;
    const d = counting({ async fetchVersion() { return ++n === 1 ? LIVE : "d".repeat(40); } });
    const { book, id, card } = await ask(d);
    const r = await book.approve(id, card.hash, who());
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(r.error).toMatch(/live version changed/);
    expect(d.runs).toEqual([]);
  });
  // Spec: L1 — "range unchanged": a new commit in the range, or a review that flipped, between the card and the click is a refusal.
  it("the commits of the range change after the card: refused at approval", async () => {
    let n = 0;
    const d = counting({ async range(live, head) { return { relation: "ahead", prs: [PR_OK], aheadBy: 2, commits: ++n === 1 ? [sha(1), head] : [sha(3), head], noPr: [], mergeBase: live }; } });
    const { book, id, card } = await ask(d);
    const r = await book.approve(id, card.hash, who());
    expect(r.error).toMatch(/range changed/);
    expect(d.runs).toEqual([]);
  });
  // Spec: L1 — the card's hash covers the range, its commits and its PRs: two requests for the same SHA over different ranges have different hashes.
  it("the hash is bound to the range and what is in it", async () => {
    const a = await ask(counting());
    const hashA = a.card.hash;
    await removeTestDir(tmp); tmp = undefined;
    const b = await ask(counting({ async range(live, head) { return { relation: "ahead", prs: [{ ...PR_OK, number: 8 }], aheadBy: 2, commits: [sha(9), head], noPr: [], mergeBase: live }; } }), { newId: () => "2".repeat(24) });
    expect(b.card.hash).not.toBe(hashA);
    expect(b.card.range).toBe(`${LIVE}..${TARGET}`);
  });
  // Spec: L1 — a check that throws at approval refuses (fails closed) and ships nothing.
  it("a check that throws at approval refuses", async () => {
    let n = 0;
    const d = counting({ async ci() { if (++n > 1) throw new Error("gh down"); return "success"; } });
    const { book, id, card } = await ask(d);
    expect(await book.approve(id, card.hash, who())).toMatchObject({ ok: false, status: 409 });
    expect(d.runs).toEqual([]);
  });
  // Spec: L1 — two clicks at once still run one ship, although the checks now wait on the network.
  it("two approvals at once run one ship (the nonce is spent before the checks are awaited)", async () => {
    const d = counting();
    const { book, id, card } = await ask(d);
    const [x, y] = await Promise.all([book.approve(id, card.hash, who()), book.approve(id, card.hash, who())]);
    expect([x.ok, y.ok].sort()).toEqual([false, true]);
    await book.settled(id);
    expect(d.runs).toHaveLength(1);
  });
});

describe("L2: an approval counts only from the right person, on the final commit (MOCK, gh shapes GUESSED)", () => {
  const refusedFor = async (reviews, perms) => {
    const w = world(1, perms ? { perms } : {});
    w.prs[1].reviews = reviews;
    const r = await ask(depsOver(w).d);
    await removeTestDir(tmp); tmp = undefined;
    return r.status;
  };
  const ok = { state: "APPROVED", user: { login: "rev" }, commit_id: HEAD };
  // Spec: L2 — all four conditions true: the approval counts.
  it("an APPROVED, latest review by a non-author with write access on the final head counts", async () => {
    expect((await refusedFor([ok])).status).toBe("ready");
    for (const role of ["write", "maintain", "admin"]) expect((await refusedFor([ok], { rev: role })).status, role).toBe("ready");
  });
  // Spec: L2 condition 1 — state must be APPROVED.
  it("a COMMENTED review is not an approval", async () => {
    expect((await refusedFor([{ ...ok, state: "COMMENTED" }])).reason).toMatch(/#1.*not approved/);
  });
  // Spec: L2 condition 1 — it must be the reviewer's LATEST review: a later CHANGES_REQUESTED or DISMISSED cancels it; a later COMMENTED does not.
  it("a later CHANGES_REQUESTED or DISMISSED by the same reviewer cancels the approval; a later COMMENTED does not", async () => {
    expect((await refusedFor([ok, { ...ok, state: "CHANGES_REQUESTED" }])).reason).toMatch(/#1.*not approved/);
    expect((await refusedFor([ok, { ...ok, state: "DISMISSED" }])).reason).toMatch(/#1.*not approved/);
    expect((await refusedFor([ok, { ...ok, state: "COMMENTED" }])).status).toBe("ready");
  });
  // Spec: L2 condition 2 — the reviewer is not the PR author.
  it("the PR author approving their own PR does not count", async () => {
    expect((await refusedFor([{ ...ok, user: { login: "author" } }])).reason).toMatch(/#1.*not approved/);
  });
  // Spec: L2 condition 3 — write, maintain or admin; read, triage, none and an error from GitHub do not (fail closed).
  it("a reviewer with read or triage access, or whose permission cannot be read, does not count", async () => {
    for (const role of ["read", "triage", "none", "404"]) expect((await refusedFor([ok], { rev: role })).reason, role).toMatch(/#1.*not approved/);
  });
  // Spec: L2 condition 4 — the review is on the PR's final head SHA.
  it("an approval of an earlier commit (code pushed after it) does not count", async () => {
    expect((await refusedFor([{ ...ok, commit_id: "f".repeat(40) }])).reason).toMatch(/#1.*not approved/);
  });
  // Spec: L2 — a second, valid reviewer carries the PR even when the first approval fails a condition.
  it("one failing approval and one good approval: counts", async () => {
    expect((await refusedFor([{ ...ok, user: { login: "author" } }, { ...ok, user: { login: "rev2" } }])).status).toBe("ready");
  });
  // Spec: L2 — a CHANGES_REQUESTED from a reviewer without write access still blocks (the safe side).
  it("changes requested by anyone blocks, even over a good approval", async () => {
    expect((await refusedFor([ok, { state: "CHANGES_REQUESTED", user: { login: "other" }, commit_id: HEAD }], { other: "read" })).reason).toMatch(/#1.*not approved/);
  });
  // Spec: L2 — permission is asked once per reviewer in one range check, and again in the next check (never kept across checks).
  it("the permission of a reviewer is asked once per range check, not kept across checks", async () => {
    const w = world(2);
    w.commits[1].pulls = [2];
    const { d, calls } = depsOver(w);
    const perm = () => calls.filter((c) => c.includes("/permission")).length;
    await d.range(LIVE, TARGET);
    expect(perm()).toBe(1);
    await d.range(LIVE, TARGET);
    expect(perm()).toBe(2);
  });
});

describe("R2-3: the commit list is the right LIST, not only the right length (MOCK, gh shapes GUESSED)", () => {
  const refusedFor = async (w) => { const { d } = depsOver(w); const r = await ask(d); await removeTestDir(tmp); tmp = undefined; return r.status; };
  // Spec: R2-3 — page 2 repeats commits 1..50, so 150 are listed for ahead_by 150 and commit 120 (which has the bad PR) is never listed: refused as a repeat.
  it("overlapping pages (a repeated page) are refused", async () => {
    const w = world(150);
    w.commits[119].pulls = [999];
    w.prs[999] = { merged: false, base: "main", reviews: APPROVED };
    w.listed = [...w.commits.slice(0, 100), ...w.commits.slice(0, 50)]; // 150 entries: commits 1..100, then commits 1..50 again
    const st = await refusedFor(w);
    expect(st.status).toBe("refused");
    expect(st.reason).toMatch(/same commit more than once/);
  });
  // Spec: R2-3 — one commit three times for ahead_by 3 (commits 2 and 3 never checked).
  it("a list that repeats one commit for the whole range is refused", async () => {
    const w = world(3);
    w.listed = [w.commits[0], w.commits[0], w.commits[0]];
    expect((await refusedFor(w)).reason).toMatch(/same commit more than once/);
  });
  // Spec: R2-3 — ahead_by lower than the real list: the whole list is read, the lengths differ, refused (and the card never counts a cut-off 100).
  it("ahead_by lower than the commits GitHub lists is refused", async () => {
    const st = await refusedFor(world(150, { aheadBy: 100 }));
    expect(st.status).toBe("refused");
    expect(st.reason).toMatch(/listed 150 commits but the range has 100/);
  });
  // Spec: R2-3 — a list that does not contain the target SHA (it must be the last one) is refused, even when its length and SHAs are all fine.
  it("a list that does not end with the target SHA is refused", async () => {
    const w = world(3);
    w.commits[2] = { sha: sha(99), pulls: [3] };
    expect((await refusedFor(w)).reason).toMatch(/do not end with the target SHA/);
    const w2 = world(3);
    w2.listed = [w2.commits[2], w2.commits[0], w2.commits[1]]; // the target is listed, but first
    expect((await refusedFor(w2)).reason).toMatch(/do not end with the target SHA/);
  });
  // Spec: R2-3 — the range must start at the live SHA: the compare's base commit is not it -> refused.
  it("a comparison whose base commit is not the live SHA is refused", async () => {
    expect((await refusedFor(world(2, { mergeBase: "d".repeat(40) }))).reason).toMatch(/does not start at the live SHA/);
  });
  // Spec: R2-3 — `ahead` with ahead_by 0 and an empty list (nothing to ship) is refused, not shipped.
  it("an 'ahead' range with no commits is refused", async () => {
    expect((await refusedFor(world(0))).reason).toMatch(/no commits/);
  });
  // Spec: R2-3 — the same checks at the book, for any deps (not only the real gh code): repeat, wrong end, wrong base.
  it("the book refuses a repeated commit, a wrong last commit and a wrong base from any deps", async () => {
    const mk = (over) => counting({ async range(live, head) { return { relation: "ahead", prs: [PR_OK], aheadBy: 2, commits: [sha(1), head], noPr: [], mergeBase: live, ...over(head) }; } });
    expect((await ask(mk((h) => ({ commits: [h, h] })))).status.reason).toMatch(/same commit more than once/);
    expect((await ask(mk(() => ({ commits: [sha(1), sha(2)] })))).status.reason).toMatch(/do not end with the target/);
    expect((await ask(mk(() => ({ mergeBase: "e".repeat(40) })))).status.reason).toMatch(/does not start at the live/);
    expect((await ask(mk(() => ({ aheadBy: 0, commits: [] })))).status.reason).toMatch(/no commits/);
    expect((await ask(mk(() => ({ aheadBy: 3 })))).status.reason).toMatch(/listed 2 commits but the range has 3/);
  });
});

describe("F4: a hard cap on the lookups one range check may make (MOCK, gh shapes GUESSED)", () => {
  // Every GitHub call of the check except the three that are not "lookups per commit or PR": the on-main compare, and the check runs (read once, at the end).
  const lookupCalls = (calls) => calls.filter((c) => !c.includes("...main") && !c.includes("/check-runs")).length;
  // Spec: F4, R3-4 — more than MAX_LOOKUPS GitHub calls (each commit's PR list counts too): refused with a plain sentence, and the calls stop at the cap.
  it("a range that needs more than 1200 GitHub lookups is refused and the lookups stop; a normal 100-commit range and one of 300 pass", async () => {
    const { d, calls } = depsOver(world(450)); // 450 commits x (PR list + PR + reviews) = 1350
    const { status } = await ask(d);
    expect(status.status).toBe("refused");
    expect(status.reason).toMatch(/too large to check.*1200.*ship a smaller range/);
    expect(A.MAX_LOOKUPS).toBe(1200);
    expect(lookupCalls(calls)).toBeLessThanOrEqual(A.MAX_LOOKUPS);
    for (const n of [100, 300]) {
      await removeTestDir(tmp); tmp = undefined;
      expect((await ask(depsOver(world(n)).d)).status.status, `${n} commits`).toBe("ready"); // about 3 per commit + the compare pages
    }
  });
  // Spec: R3-4 — the per-commit pull request list is counted: many commits under ONE PR cost one call each and are refused past the cap (before: 1017 calls and a pass).
  it("1000 commits, 200 of them in their own pull request, are refused: the per-commit lookups are counted", async () => {
    const w = world(1000);
    w.commits.forEach((c, i) => { c.pulls = [i < 200 ? i + 1 : 1]; }); // 1000 PR lists + 200 x (PR + reviews) = about 1400 calls; without the PR lists only about 400
    const { d, calls } = depsOver(w);
    const { status } = await ask(d);
    expect(status.status).toBe("refused");
    expect(status.reason).toMatch(/too large to check/);
    expect(calls.filter((c) => /\/pulls\?/.test(c) && c.startsWith("commits/")).length).toBeLessThan(A.MAX_LOOKUPS);
  });
  // Spec: F4 — permission lookups count too (many reviewers on one PR, none with write access).
  it("many reviewer permission lookups count towards the cap", async () => {
    const w = world(1);
    w.prs[1].reviews = Array.from({ length: 1300 }, (_v, i) => ({ state: "APPROVED", user: { login: `r${i}` }, commit_id: HEAD }));
    w.perms = Object.fromEntries(Array.from({ length: 1300 }, (_v, i) => [`r${i}`, "read"]));
    const { d, calls } = depsOver(w);
    await expect(d.range(LIVE, TARGET)).rejects.toBeInstanceOf(A.RangeTooLarge);
    expect(calls.filter((c) => c.includes("/permission")).length).toBeLessThanOrEqual(A.MAX_LOOKUPS);
  });
  // Spec: F4 — the real runner's error is the book's plain refusal, and it is not flagged as a connection problem.
  it("the refusal is plain and is not couldNotConnect", async () => {
    const { status } = await ask(counting({ async range() { throw new A.RangeTooLarge(); } }));
    expect(status.status).toBe("refused");
    expect(status.reason).toMatch(/ship a smaller range/);
    expect(status.couldNotConnect).toBeUndefined();
  });
});

describe("tester F1b: the digest of the pull requests is compared at the click (MOCK)", () => {
  // Spec: L1 — a reviewed, approved PR that joins the range between the card and the click (the commits are the same) refuses the click.
  it("a reviewed PR that joins the range after the card refuses the click, and nothing runs", async () => {
    let n = 0;
    const d = counting({ async range(live, head) { n++; return { relation: "ahead", prs: n === 1 ? [PR_OK] : [PR_OK, { ...PR_OK, number: 8, title: "joined later" }], aheadBy: 1, commits: [head], noPr: [], mergeBase: live }; } });
    const { book, id, card } = await ask(d);
    const r = await book.approve(id, card.hash, who());
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(r.error).toMatch(/range changed/);
    expect(d.runs).toEqual([]);
  });
});

describe("R3-5: a list that fills its last allowed page is refused, never read as complete (MOCK, gh shapes GUESSED)", () => {
  const reviewsOf = (n, last) => [{ state: "APPROVED", user: { login: "rev" }, commit_id: HEAD }, ...Array.from({ length: n - 2 }, (_v, i) => ({ state: "COMMENTED", user: { login: `c${i}` }, commit_id: HEAD })), last];
  // Spec: R3-5 — one APPROVED, 4998 comments and a CHANGES_REQUESTED at position 5000 is read to the end (the last page is short at 4999? no: exactly 5000 fills page 50): refused. 5001 entries too.
  it("5000 reviews (a full 50th page) and 5001 are refused as too many to read; 4999 are read and pass", async () => {
    for (const [n, want] of [[5000, "refused"], [5001, "refused"], [4999, "ready"]]) {
      const w = world(1);
      w.prs[1].reviews = reviewsOf(n, { state: "COMMENTED", user: { login: "late" }, commit_id: HEAD });
      const { status } = await ask(depsOver(w).d);
      expect(status.status, `${n} reviews`).toBe(want);
      if (want === "refused") expect(status.reason).toMatch(/too large to check.*too many to read.*ship a smaller range/);
      await removeTestDir(tmp); tmp = undefined;
    }
  });
  // Spec: R3-5 — the hacker's TR1: a CHANGES_REQUESTED beyond the 50th page is never read, so the ship used to go through; now the range is refused.
  it("a CHANGES_REQUESTED on page 51 can no longer be missed", async () => {
    const w = world(1);
    w.prs[1].reviews = [...reviewsOf(5000, { state: "COMMENTED", user: { login: "x" }, commit_id: HEAD }), { state: "CHANGES_REQUESTED", user: { login: "late" }, commit_id: HEAD }];
    expect((await ask(depsOver(w).d)).status.status).toBe("refused");
  });
  // Spec: R3-5 — the same for the check runs: 5000 runs fill the last page, so CI is not called green.
  it("5000 check runs are refused, 4999 pass", async () => {
    for (const [n, want] of [[5000, "refused"], [4999, "ready"]]) {
      const w = world(1, { runs: Array.from({ length: n }, () => ({ status: "completed", conclusion: "success" })) });
      expect((await ask(depsOver(w).d)).status.status, `${n} runs`).toBe(want);
      await removeTestDir(tmp); tmp = undefined;
    }
  });
});

describe("R3-4: GitHub is not asked again and again (MOCK)", () => {
  const T0 = Date.parse("2026-11-29T10:00:00Z");
  // `now` is the wall clock (it can be stepped, see R4-8), `mono` the monotonic one the book uses for the reuse and the per-minute window; `t` moves both.
  const clock = () => { const c = { t: T0, now: () => new Date(c.t), mono: () => c.t - T0 }; return c; };
  const sha40 = (n) => n.toString(16).padStart(40, "0");
  const askSha = async (book, n, session = SESSION) => { const r = book.request("ship.backend", { sha: sha40(n) }, session, `c${n}-${Math.random()}`); if (!r.ok) return r; await book.settled(r.requestId); return { ...r, status: book.status(r.requestId, OWNER) }; };
  // Spec: R3-4 — the same kind and arguments within 60 s reuse the last request-time check (GitHub is read once); after 60 s it is read again.
  it("the same request within 60 s does not ask GitHub again; after 60 s it does", async () => {
    putKey();
    const c = clock();
    const d = counting();
    const book = mkBook(d, { now: c.now, monotonic: c.mono });
    const first = await askSha(book, 1);
    expect(first.status.status).toBe("ready");
    expect(book.decline(first.requestId, OWNER)).toBe(true);
    c.t += 30_000;
    const again = await askSha(book, 1);
    expect(again.status.status).toBe("ready"); // a fresh card (new nonce, new hash) from the reused check
    expect(d.n).toMatchObject({ onMain: 1, range: 1, ci: 1 });
    expect(book.cards(OWNER)[0].card.hash).not.toBe(undefined);
    expect(book.decline(again.requestId, OWNER)).toBe(true);
    c.t += 31_000; // 61 s since the check
    expect((await askSha(book, 1)).status.status).toBe("ready");
    expect(d.n).toMatchObject({ onMain: 2, range: 2, ci: 2 });
  });
  // Spec: R3-4 — only the REQUEST is throttled: the click and the act re-read GitHub fresh even when the request reused a check (L1 stays whole).
  it("a click after a reused request still re-checks fresh: the approval and the act read GitHub again", async () => {
    putKey();
    const c = clock();
    const d = counting();
    const book = mkBook(d, { now: c.now, monotonic: c.mono });
    const first = await askSha(book, 1);
    book.decline(first.requestId, OWNER);
    c.t += 10_000;
    const second = await askSha(book, 1);
    const card = book.cards(OWNER).find((x) => x.card.requestId === second.requestId).card;
    expect((await book.approve(second.requestId, card.hash, who())).ok).toBe(true);
    await book.settled(second.requestId);
    expect(d.n.onMain).toBe(3); // one request-time check (reused once), then the click and the act
    expect(d.runs).toHaveLength(1);
  });
  // Spec: R3-4 — at most 3 request-time range checks per minute per bridge; the 4th is refused with a plain sentence, a reuse costs nothing, and a minute later it works.
  it("a 4th different request within a minute is refused as checked too often; reuse is free; a minute later it passes", async () => {
    putKey();
    const c = clock();
    const d = counting();
    const book = mkBook(d, { now: c.now, monotonic: c.mono });
    for (const n of [1, 2, 3]) { const r = await askSha(book, n); expect(r.status.status).toBe("ready"); book.decline(r.requestId, OWNER); c.t += 5_000; }
    const fourth = await askSha(book, 4);
    expect(fourth.status).toMatchObject({ status: "refused" });
    expect(fourth.status.reason).toMatch(/checked too often; try again in a minute/);
    expect(d.n.onMain).toBe(3);
    const reuse = await askSha(book, 2); // checked 10 s ago: reused, so not counted
    expect(reuse.status.status).toBe("ready");
    expect(d.n.onMain).toBe(3);
    book.decline(reuse.requestId, OWNER);
    c.t += 50_000; // 60+ s since the first check
    const later = await askSha(book, 4);
    expect(later.status.status).toBe("ready");
    expect(d.n.onMain).toBe(4);
  });
  // Spec: R4-5 — only a READY result is reused: a refusal (CI pending, then green 10 s later) and an error (GitHub blip) are checked again at once, so a fixed problem is not replayed for a minute.
  it("a refusal and an error are NOT reused: when the cause is fixed 10 s later the next request gets its card", async () => {
    putKey();
    const c = clock();
    let ciNow = "pending";
    const d = counting({ async ci() { d.n.ci++; return ciNow; } });
    const book = mkBook(d, { now: c.now, monotonic: c.mono });
    expect((await askSha(book, 1)).status.reason).toMatch(/CI for that SHA is pending/);
    ciNow = "success"; c.t += 10_000;
    expect((await askSha(book, 1)).status.status).toBe("ready");
    expect(d.n.ci).toBe(2);
    let down = true;
    const d2 = counting({ async onMain() { if (down) throw new A.CouldNotConnect("down"); return true; } });
    const b2 = mkBook(d2, { now: c.now, monotonic: c.mono });
    expect((await askSha(b2, 2)).status.couldNotConnect).toBe(true);
    down = false; c.t += 5_000;
    expect((await askSha(b2, 2)).status.status).toBe("ready");
  });
});

describe("R4-7: an hourly budget of GitHub calls per bridge (MOCK, gh shapes GUESSED)", () => {
  // Spec: R4-7 — about 3000 calls an hour across all checks; the check that would cross it is refused with a plain sentence, and a new hour starts the count again.
  it("after 3000 calls in an hour a check is refused ('GitHub budget for this hour is used; try later') and the next hour works", async () => {
    const clk = { t: 0 };
    const { d, calls } = depsOver(world(100), {}, { clock: () => clk.t }); // one range check of this world: about 306 calls
    let n = 0;
    let first;
    for (; n < 12; n++) { try { await d.range(LIVE, TARGET); } catch (e) { first = e; break; } }
    expect(first).toBeInstanceOf(A.BudgetUsed);
    expect(A.MAX_CALLS_PER_HOUR).toBe(3000);
    expect(calls.length).toBeLessThanOrEqual(A.MAX_CALLS_PER_HOUR + 5); // the calls stop at the budget (the on-main compare and CI are not counted)
    expect(n).toBeGreaterThanOrEqual(9);
    // the book says it plainly, and it is not a connection problem
    const { status } = await ask(d);
    expect(status.status).toBe("refused");
    expect(status.reason).toMatch(/GitHub budget for this hour is used; try later/);
    expect(status.couldNotConnect).toBeUndefined();
    clk.t += 59 * 60_000;
    await expect(d.range(LIVE, TARGET)).rejects.toBeInstanceOf(A.BudgetUsed); // not yet an hour
    clk.t += 61_000;
    await expect(d.range(LIVE, TARGET)).resolves.toMatchObject({ relation: "ahead" }); // a new hour
  });
});

describe("R4-8: the reuse, the minute window and the hour budget run on a monotonic clock (MOCK)", () => {
  const T0 = Date.parse("2026-11-29T10:00:00Z");
  const sha40 = (n) => n.toString(16).padStart(40, "0");
  const askSha = async (book, n) => { const r = book.request("ship.backend", { sha: sha40(n) }, SESSION, `c${n}-${Math.random()}`); if (!r.ok) return r; await book.settled(r.requestId); return { ...r, status: book.status(r.requestId, OWNER) }; };
  // Spec: R4-8 — the wall clock is stepped back 3 days after three checks: the minute window still ends after 61 s of REAL (monotonic) time, and the reuse still expires; before, the window stayed shut until the wall clock caught up.
  it("stepping the wall clock back neither keeps the window shut nor keeps a cached result fresh", async () => {
    putKey();
    const c = { wall: T0, mono: 0 };
    const d = counting();
    const book = mkBook(d, { now: () => new Date(c.wall), monotonic: () => c.mono });
    for (const n of [1, 2, 3]) { const r = await askSha(book, n); expect(r.status.status).toBe("ready"); book.decline(r.requestId, OWNER); c.wall += 5_000; c.mono += 5_000; }
    c.wall -= 3 * 24 * 3600_000; // a person sets the clock back three days
    expect((await askSha(book, 4)).status.reason).toMatch(/checked too often/); // still inside the real minute
    c.mono += 61_000; c.wall += 61_000;
    const r4 = await askSha(book, 4);
    expect(r4.status.status).toBe("ready"); // the real minute is over, whatever the wall clock says
    book.decline(r4.requestId, OWNER);
    const before = d.n.onMain;
    c.mono += 61_000; // the cached check for sha 4 is now 61 s old in real time...
    c.wall -= 7 * 24 * 3600_000; // ...though the wall clock says it is a week in the past
    const again = await askSha(book, 4);
    expect(again.status.status).toBe("ready");
    expect(d.n.onMain).toBe(before + 1); // so it was checked again, not reused
  });
  // Spec: R4-8 — the hourly budget uses its own monotonic clock too (a stepped wall clock cannot reopen or close it); the default clock is performance.now.
  it("realShipDeps' budget ignores the wall clock: with its default clock, a wall clock set ten hours ahead does not reopen the hour", async () => {
    const { d } = depsOver(world(100)); // the default clock: performance.now
    for (let i = 0; i < 9; i++) await d.range(LIVE, TARGET);
    const realNow = Date.now;
    try { Date.now = () => realNow() + 10 * 3600_000; await expect(d.range(LIVE, TARGET)).rejects.toBeInstanceOf(A.BudgetUsed); } finally { Date.now = realNow; }
  });
});
