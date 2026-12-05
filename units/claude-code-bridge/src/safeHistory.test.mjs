// @vitest-environment node
// GitHubSync Step 2 (Step.SafeHistory): readable commit messages and the full secret scan.
// These tests call the built bridge's saveTurnToGit / gitCommitMessage / scanForSecret directly (no HTTP port is needed).
// Key-like literals come from safeHistory.fixtures.mjs, which builds them from parts.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gitCommitMessage, personWords, redactSecrets, saveTurnToGit, scanForSecret } from "../bridge/bridge.mjs";
import { commitCount, committedFiles, lastMessage, plainGit } from "./gitTestKit.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { NEAR_MISSES, PEM, WIDER13 } from "./safeHistory.fixtures.mjs";

const posix = process.platform !== "win32";
const f1 = (n = 1) => Array.from({ length: n }, (_, i) => ({ status: "A", path: `f${i}.txt` }));
const subjectOf = (m) => m.split("\n")[0];

let dirs = [];
afterEach(async () => {
  for (const d of dirs) await removeTestDir(d);
  dirs = [];
});

/** A project folder that already has one commit, plus a bridge-private folder; `save` runs the real save. */
async function repo() {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-safehist-")));
  dirs.push(dir);
  const folder = path.join(dir, "proj");
  const priv = path.join(dir, "priv");
  fs.mkdirSync(folder);
  let n = 0;
  const runs = [];
  const save = (o = {}) => saveTurnToGit({ folder, summary: "s", turnId: `t${++n}`, env: process.env, privateDir: priv, onGitRun: (a) => runs.push([...a]), ...o });
  const w = (rel, c = "x") => {
    fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
    fs.writeFileSync(path.join(folder, rel), c);
  };
  w("a.txt", "a");
  expect((await save()).ok).toBe(true);
  return { dir, folder, priv, save, w, runs };
}
/** Every file under a folder, read as latin1 text, joined: for "this text is nowhere on disk" checks. */
function allText(root) {
  let out = "";
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out += fs.readFileSync(p).toString("latin1") + "\n";
    }
  };
  if (fs.existsSync(root)) walk(root);
  return out;
}
const logP = (folder) => plainGit(folder, ["log", "-p", "--all", "--format=%B"]);

describe("S.CommitMessage.FromTurn: the subject", () => {
  // Spec: Step.SafeHistory / S.CommitMessage.FromTurn - the subject joins the prompt's first sentence and the summary's first sentence, in code only.
  it("is built from the prompt's first sentence and the summary's first sentence", () => {
    const m = gitCommitMessage("I added login.html with an email field. It also has a button.", f1(), "t1", "Add a login page. Make it blue and nice.");
    expect(subjectOf(m)).toBe("Add a login page - I added login.html with an email field");
  });
  // Spec: Step.SafeHistory / S.CommitMessage.FromTurn - one source alone still gives a subject.
  it("uses the summary alone, or the prompt alone, when the other is empty", () => {
    expect(subjectOf(gitCommitMessage("Fixed the typo in README.", f1(), "t", ""))).toBe("Fixed the typo in README");
    expect(subjectOf(gitCommitMessage("", f1(), "t", "Fix the typo in README? Thanks"))).toBe("Fix the typo in README?");
  });
  // Spec: Step.SafeHistory / S.CommitMessage.FromTurn - at most 72 characters, cut on a word, and the summary keeps room.
  it("is at most 72 characters, cut on a word, and the long prompt does not push the summary out", () => {
    const prompt = "Please could you add a really long and detailed login page with all the usual fields";
    const summary = "I added login.html with the email field, the code field and a submit button, plus styles";
    const subject = subjectOf(gitCommitMessage(summary, f1(), "t", prompt));
    expect(subject.length).toBeLessThanOrEqual(72);
    expect(subject.endsWith("…")).toBe(true);
    expect(subject).toMatch(/ - I added login\.html with/);
    // the cut is at a space of the summary, not inside a word
    const cutSummary = subject.split(" - ")[1].slice(0, -1);
    expect(summary.startsWith(cutSummary)).toBe(true);
    expect(summary[cutSummary.length]).toBe(" ");
    const lone = subjectOf(gitCommitMessage("x".repeat(100), f1(), "t", ""));
    expect(lone).toHaveLength(72);
  });
  // Spec: Step.SafeHistory / S.CommitMessage.FromTurn - with no prompt and no summary the subject still names how many files changed.
  it("falls back to a subject that names the count of changed files", () => {
    expect(subjectOf(gitCommitMessage("", f1(3), "t", ""))).toBe("Update 3 files");
    expect(subjectOf(gitCommitMessage("  \n\t ", f1(1), "t", "\u0007 \n"))).toBe("Update 1 file");
  });
  // Spec: Step.SafeHistory / S.CommitMessage.FromTurn - whitespace squashed, control characters and newlines gone from the subject.
  it("squashes whitespace and removes control characters and newlines", () => {
    const m = gitCommitMessage("Did\tthe\u001b[31m   thing\u0000 now", f1(), "t", "Fix\n  the\r\nbug");
    expect(subjectOf(m)).toBe("Fix the bug - Did the[31m thing now");
    // eslint-disable-next-line no-control-regex
    expect(subjectOf(m)).not.toMatch(/[\u0000-\u001f\u007f]/);
  });
});

describe("S.CommitMessage.FromTurn: the body", () => {
  // Spec: Step.SafeHistory / S.CommitMessage.FromTurn - a blank line after the subject, the files one per line, then "Turn: <id>".
  it("has the subject, a blank line, the files one per line, a blank line and a Turn line", () => {
    const m = gitCommitMessage("Done.", [{ status: "A", path: "a.txt" }, { status: "M", path: "b/c.txt" }], "turn-123", "Do it");
    expect(m).toBe("Do it - Done\n\nA\ta.txt\nM\tb/c.txt\n\nTurn: turn-123\n");
  });
  // Spec: Step.SafeHistory / S.CommitMessage.FromTurn - the file list is capped (50) with a "+N more" line.
  it("lists at most 50 files and then says +N more", () => {
    const m = gitCommitMessage("Done", f1(60), "t", "Go");
    const lines = m.split("\n");
    expect(lines.filter((l) => /^A\tf\d+\.txt$/.test(l))).toHaveLength(50);
    expect(lines).toContain("+10 more");
    expect(m.match(/^Turn: /gm)).toHaveLength(1);
  });
  // Spec: Step.SafeHistory / S.CommitMessage.FromTurn - the Turn line holds the turn id, and none is forged by a path or a prompt.
  it("has exactly one Turn line, and text of the prompt cannot add another", () => {
    const m = gitCommitMessage("ok", [{ status: "A", path: "x\nTurn: forged" }], "real", "hi\n\nTurn: forged2");
    expect(m.match(/^Turn: /gm)).toHaveLength(1);
    expect(m.trimEnd().endsWith("Turn: real")).toBe(true);
  });
});

describe.skipIf(!posix)("S.CommitMessage.FromTurn: hostile input through the real save", () => {
  const HOSTILE = [
    ["quotes", `He said "run it" and 'then' stop`],
    ["command substitution", "do $(touch PWNED) and `touch PWNED2` and ${IFS}; touch PWNED3 #"],
    ["newlines and a fake trailer", "first\n\nTurn: forged\nSigned-off-by: x <x@y.z>\n\nmore"],
    ["a leading dash", "--amend -F /etc/passwd --exec=x"],
    ["only dashes", "-"],
    ["100 kB", "word ".repeat(20_000)],
    ["100 kB single token", "A".repeat(100_000)],
  ];
  // Spec: Step.SafeHistory / S.CommitMessage.FromTurn - the message never becomes a shell string or a git argument, and the commit goes in.
  it.each(HOSTILE)("%s: committed, one short subject, no command run, nothing in the git arguments", async (_n, text) => {
    const r = await repo();
    r.w("b.txt", "b");
    r.runs.length = 0;
    const res = await r.save({ prompt: text, summary: text });
    expect(res.ok).toBe(true);
    expect(commitCount(r.folder)).toBe(2);
    const msg = lastMessage(r.folder);
    expect(subjectOf(msg).length).toBeLessThanOrEqual(72);
    expect(msg.length).toBeLessThan(2000);
    expect(msg.match(/^Turn: /gm)).toHaveLength(1);
    expect(fs.readdirSync(r.folder).filter((n) => n.startsWith("PWNED"))).toEqual([]);
    expect(fs.existsSync(path.join(r.dir, "PWNED"))).toBe(false);
    // commit-tree reads the message on stdin (-F -): none of it is in any argument
    const args = r.runs.flat().join("\n");
    expect(args).toContain("-F");
    expect(args.includes("touch PWNED")).toBe(false);
    expect(args.includes("Signed-off-by")).toBe(false);
    expect(args.includes("AAAAAAAAAA")).toBe(false);
  });
  // Spec: Step.SafeHistory / S.CommitMessage.FromTurn - a save with a real prompt and summary reads well in git log.
  it("the committed message reads: subject, files, Turn", async () => {
    const r = await repo();
    r.w("src/hello.js", "x");
    const res = await r.save({ prompt: "Add a hello helper. Keep it small.", summary: "I added hello() to src/hello.js. Run it with node.", turnId: "T9" });
    expect(res.ok).toBe(true);
    expect(lastMessage(r.folder)).toBe("Add a hello helper - I added hello() to src/hello.js\n\nA\tsrc/hello.js\n\nTurn: T9\n\n");
  });
});

describe("S.SecretScan gap: the wider set of 13 in files", () => {
  // Spec: Step.SafeHistory / S.SecretScan - the scanner flags all 13 shapes of the wider set (the 3 Step 1 missed included).
  it.each(WIDER13)("%s %s is flagged", (_id, file, content, what) => {
    expect(scanForSecret(file, Buffer.from(content)), what).not.toBeNull();
  });
  // Spec: Step.SafeHistory / S.SecretScan - the 16 brief patterns stay green (the R6 regression floor lives in gitSave.review.test.mjs, run with this file).
  it("still flags the brief's content shapes", () => {
    const akia = "AK" + "IA" + "IOSFODNN7EXAMPLE";
    for (const c of [PEM, `key=${akia}`, "ghp_" + "a".repeat(36), "github_pat_" + "A1_".repeat(20), "sk-" + "a".repeat(40), "xo" + "xb-1234567890-abcdefghij", "sk-ant-api03-" + "a".repeat(40)]) {
      expect(scanForSecret("x.txt", Buffer.from(c))).not.toBeNull();
    }
  });
  // Spec: Step.SafeHistory / S.SecretScan - near-misses are not blocked, so a whole file is not kept out by mistake.
  it.each(NEAR_MISSES)("near-miss: %s is not flagged", (_n, s) => {
    expect(scanForSecret("x.txt", Buffer.from(s))).toBeNull();
    expect(redactSecrets(s)).toBe(s);
  });
  // Spec: Step.SafeHistory / S.SecretScan - 13/13 of the wider set are kept out of the commit by the real save; no secret is in git log -p or in the bridge's private folder.
  it.skipIf(!posix)("the real save keeps all 13 out of the commit and leaves no secret text in git or on disk", async () => {
    const r = await repo();
    // the bridge's own excludes already hide some names; un-ignore them so it is the scanner that decides
    r.w(".gitignore", "!.env*\n!*.pem\n!*.key\n!*.p12\n!*.pfx\n!.npmrc\n");
    for (const [, file, content] of WIDER13) r.w(file, content);
    r.w("clean.txt", "nothing secret here");
    const res = await r.save();
    expect(res.ok).toBe(true);
    const committed = new Set(committedFiles(r.folder));
    const kept = WIDER13.filter(([, file]) => !committed.has(file));
    expect(`${kept.length}/13`).toBe("13/13");
    expect(committed.has("clean.txt")).toBe(true);
    expect(res.skipped.map((s) => s.path).sort()).toEqual(WIDER13.map((x) => x[1]).sort());
    const hist = logP(r.folder);
    for (const [id, , , , , needle] of WIDER13) if (needle) expect(hist.includes(needle), id).toBe(false);
    const priv = allText(r.priv);
    for (const [id, , , , , needle] of WIDER13) if (needle) expect(priv.includes(needle), id).toBe(false);
  });
});

describe.skipIf(!posix)("S.SecretScan gap: secrets in the prompt or the summary", () => {
  const texts = WIDER13.filter((x) => x[5]).map((x) => [x[0], x[3], Buffer.isBuffer(x[2]) ? PEM : x[2], x[5]]);
  // Spec: Step.SafeHistory / S.SecretScan - a secret in the prompt is replaced by [redacted]; the commit still goes in (P.Commit.Coverage).
  it.each(texts)("%s (%s): redacted from the prompt side", async (_id, _what, text, needle) => {
    const r = await repo();
    r.w("b.txt", "b");
    const res = await r.save({ prompt: `${text} is what to use`, summary: "Done" });
    expect(res.ok).toBe(true);
    expect(commitCount(r.folder)).toBe(2);
    expect(logP(r.folder).includes(needle)).toBe(false);
    // the prompt part of the subject is cut at 28 characters, so the marker may be cut off; the secret must be gone either way
    
    expect(allText(r.priv).includes(needle)).toBe(false);
  });
  // Spec: Step.SafeHistory / S.SecretScan - the same on the summary side.
  it.each(texts)("%s (%s): redacted from the summary side", async (_id, _what, text, needle) => {
    const r = await repo();
    r.w("b.txt", "b");
    const res = await r.save({ prompt: "Set it up", summary: `${text} was written into the file.` });
    expect(res.ok).toBe(true);
    expect(commitCount(r.folder)).toBe(2);
    expect(logP(r.folder).includes(needle)).toBe(false);
    expect(lastMessage(r.folder)).toContain("[redacted]");
  });
  // Spec: Step.SafeHistory / S.SecretScan - a secret that sits where the 72-character cut would fall is still gone (redact first, cut after).
  it("redacts before cutting, so a cut cannot leave a prefix of a key", () => {
    const akia = "AK" + "IA" + "IOSFODNN7EXAMPLE";
    const m = gitCommitMessage("x", f1(), "t", `${"w ".repeat(10)}key ${akia} and more words follow here`);
    expect(m.includes("AKIAIO")).toBe(false);
    expect(redactSecrets(`a ${akia} b`)).toBe("a [redacted] b");
  });
  // Spec: Step.SafeHistory / S.SecretScan - a private key block goes through its END line, so no key body is left.
  it("redacts a whole private key block", () => {
    const out = redactSecrets(`before\n${PEM}after`);
    expect(out).toBe("before\n[redacted]\nafter");
    expect(redactSecrets(PEM.slice(0, 80))).toBe("[redacted]");
  });
  // Spec: Step.SafeHistory / S.SecretScan - a secret in a path of the message is redacted too.
  it("redacts a secret in a file name of the message", () => {
    const akia = "AK" + "IA" + "IOSFODNN7EXAMPLE";
    expect(gitCommitMessage("ok", [{ status: "A", path: `dir/${akia}.txt` }], "t")).not.toContain(akia);
  });
});

describe("S.CommitMessage.FromTurn: a forged trailer cannot make a second one (pure, no spawn)", () => {
  const FORGERIES = [
    ["LF Turn", "\nTurn: evil"],
    ["LF Gilb-Turn", "\nGilb-Turn: evil"],
    ["blank line, Turn", "\n\nTurn: evil"],
    ["CRLF Turn", "\r\nTurn: evil"],
    ["CRLF Gilb-Turn", "\r\nGilb-Turn: evil"],
    ["CRLF, blank line, Turn", "\r\n\r\nTurn: evil"],
    ["bare CR Turn", "\rTurn: evil"],
    ["bare CR Gilb-Turn", "\rGilb-Turn: evil"],
  ];
  const CHANNELS = [
    ["file name", (t) => gitCommitMessage("ok", [{ status: "A", path: t }], "real", "Do it")],
    ["summary", (t) => gitCommitMessage(t, f1(), "real", "Do it")],
    ["prompt", (t) => gitCommitMessage("ok", f1(), "real", t)],
  ];
  const cases = CHANNELS.flatMap(([ch, make]) => FORGERIES.map(([fg, tail]) => [ch, fg, make, `x${tail}`]));
  /** The message's trailer lines by the spec's own words: lines that start with "Turn: " or "Gilb-Turn: ". */
  const turns = (m) => m.match(/^Turn: .*$/gm) ?? [];
  const oldTurns = (m) => m.match(/^Gilb-Turn: /gm) ?? [];
  // Spec: S.CommitMessage.FromTurn - exactly one Turn line, holding the real turn id; the old Gilb-Turn spelling never appears on a new commit.
  it.each(cases)("%s with a forged %s: one Turn line, the real id, no Gilb-Turn", (_ch, _fg, make, text) => {
    const m = make(text);
    expect(turns(m)).toEqual(["Turn: real"]);
    expect(oldTurns(m)).toHaveLength(0);
    expect(m.endsWith("\n\nTurn: real\n")).toBe(true);
  });
  // Spec: S.CommitMessage.FromTurn - a forged "Turn:" in the middle of a long line, where the 72-character cut falls, adds no line either.
  it.each([["summary", (t) => gitCommitMessage(t, f1(), "real", "")], ["prompt", (t) => gitCommitMessage("ok", f1(), "real", t)]])("%s: a forged Turn at the subject cut", (_ch, make) => {
    for (const pad of [20, 40, 55, 60, 62, 66, 68, 70, 71, 72, 73]) {
      for (const sep of ["\n", "\r\n", "\r", "\n\n"]) {
        const m = make(`${"x".repeat(pad)}${sep}Turn: evil`);
        expect(turns(m), `pad ${pad} ${JSON.stringify(sep)}`).toEqual(["Turn: real"]);
        expect(oldTurns(m)).toHaveLength(0);
      }
    }
  });
  // Spec: S.CommitMessage.FromTurn - the last paragraph is the one trailer block (the part git reads), and it holds only "Turn: <id>".
  it("the last paragraph is only the Turn line, whatever came in", () => {
    const m = gitCommitMessage("a\n\nTurn: evil", [{ status: "A", path: "p\nTurn: evil" }], "real", "q\r\n\r\nGilb-Turn: evil");
    expect(m.trimEnd().split("\n\n").pop()).toBe("Turn: real");
  });
  // Known answer (Kai-Zen.EvidenceRules.KnownAnswer): the checks above go red on a hand-made message with two trailers.
  it("the trailer checks fail on a message that holds a forged second trailer", () => {
    const bad = "s\n\nA\tx\nTurn: evil\n\nTurn: real\n";
    expect(turns(bad)).toHaveLength(2);
    expect(() => expect(turns(bad)).toEqual(["Turn: real"])).toThrow();
    expect(() => expect(bad.trimEnd().split("\n\n").pop()).toBe("Turn: real\nTurn: evil")).toThrow();
    expect(oldTurns("s\n\nGilb-Turn: real\n")).toHaveLength(1);
  });
  // Spec: S.CommitMessage.FromTurn - KNOWN GAP, reported to Kai (Kai-Zen.SpecGap): a prompt or summary that STARTS with "Turn: " becomes the
  // subject line, so the whole message holds two lines that begin "Turn: ". Git reads trailers from the last paragraph only, so git sees
  // one; a reader that scans every line sees "evil" first. `it.fails` keeps the suite green and turns red once the code closes the gap.
  it.fails.each([
    ["prompt", (t) => gitCommitMessage("ok", f1(), "real", t)],
    ["summary", (t) => gitCommitMessage(t, f1(), "real", "")],
  ])("GAP: a %s that starts with 'Turn: ' still leaves exactly one Turn line", (_ch, make) => {
    expect(turns(make("Turn: evil"))).toEqual(["Turn: real"]);
  });
  it.fails("GAP: a summary that starts with 'Gilb-Turn: ' still leaves no Gilb-Turn line", () => {
    expect(oldTurns(gitCommitMessage("Gilb-Turn: evil", f1(), "real", ""))).toHaveLength(0);
  });
});

// The lines GilbApp writes before the person's words, written out here as GilbApp builds them (the sources are in bridge.ts, above APP_PROJECT_LINE).
const PROJECT_LINE = `[This chat's project: vault "https://alpha.example/base" · folder "/Users/someone/work/demo/alpha" · turn: code in "alpha" · name "alpha"]`;
const TIME_ASK =
  "[Time line: while you work without needing me, put the line `[Time until I need you: <value>]` alone as the first line of your first message, " +
  "with <value> one of 1 min, 5 min, 10 min, 30 min, 1 hour, 3 hours, 5 hours +, your estimate for the whole run. Write it again when your estimate changes. " +
  "Leave it out of a message that asks me a question or ends the work. The app hides it and shows a bar (Kai-Zen.AskRules.TimeLeft).]";
const FOCUS_LINE = `[Focus: Product Function "Login › Button" · rec-123]`;
const WORDS = "Fix the login button. It is too small.";
const subjectFor = (prompt, summary = "") => subjectOf(gitCommitMessage(summary, f1(), "t", prompt));

describe("D-S2-1: personWords", () => {
  // Spec: Step.SafeHistory — commit subject is the person's words (project line, Time line ask and Focus line removed)
  it("a GilbApp-shaped prompt (project line, time ask, Focus line, blank line, words) gives the person's first sentence", () => {
    const prompt = [PROJECT_LINE, TIME_ASK, FOCUS_LINE, "", WORDS].join("\n");
    expect(personWords(prompt)).toBe(WORDS);
    expect(subjectFor(prompt)).toBe("Fix the login button");
  });
  // Spec: Step.SafeHistory — commit subject is the person's words (project line only)
  it("the same with only the project line", () => {
    expect(subjectFor(`${PROJECT_LINE}\n${WORDS}`)).toBe("Fix the login button");
    expect(subjectFor([PROJECT_LINE, "", WORDS].join("\n"))).toBe("Fix the login button");
  });
  // Spec: Step.SafeHistory — commit subject is the person's words (the order GilbApp writes: Focus line may come before the ask)
  it("the Focus line and the ask in either order, and the Focus line without an address", () => {
    expect(subjectFor([PROJECT_LINE, FOCUS_LINE, TIME_ASK, WORDS].join("\n"))).toBe("Fix the login button");
    expect(subjectFor([`[Focus: Solution "Plan"]`, PROJECT_LINE, WORDS].join("\n"))).toBe("Fix the login button");
  });
  // Spec: Step.SafeHistory — a prompt with no app-written line is unchanged
  it("a prompt with no app-written lines is unchanged", () => {
    expect(personWords(WORDS)).toBe(WORDS);
    expect(personWords("\n\n  hi\n")).toBe("\n\n  hi\n");
    expect(subjectFor(WORDS)).toBe("Fix the login button");
  });
  // Spec: Step.SafeHistory — an unknown line in [...] is the person's own text and is kept
  it("the person's own [draft] fix x is kept", () => {
    expect(personWords("[draft] fix x")).toBe("[draft] fix x");
    expect(subjectFor("[draft] fix x")).toBe("[draft] fix x");
    expect(subjectFor(`${PROJECT_LINE}\n[draft] fix x`)).toBe("[draft] fix x");
    expect(personWords(`[Focus: Nothing "x"]\nhi`)).toBe(`[Focus: Nothing "x"]\nhi`);
  });
  // Spec: Step.SafeHistory — only the top lines are removed; a project line in the middle of the person's text stays
  it("a project line in the middle of the person's text is kept", () => {
    const mid = `Please look at this:\n${PROJECT_LINE}\nthanks`;
    expect(personWords(mid)).toBe(mid);
    const after = `${PROJECT_LINE}\nPaste follows\n${PROJECT_LINE}`;
    expect(personWords(after)).toBe(`Paste follows\n${PROJECT_LINE}`);
  });
  // Spec: Step.SafeHistory — nothing left after the app lines: the existing fallback subject (Update N files)
  it("a prompt with only app-written lines gives the fallback subject", () => {
    const only = [PROJECT_LINE, TIME_ASK, FOCUS_LINE, ""].join("\n");
    expect(personWords(only)).toBe("");
    expect(subjectOf(gitCommitMessage("", f1(2), "t", only))).toBe("Update 2 files");
  });
  // Spec: Step.SafeHistory — CRLF line ends work
  it("CRLF line ends work", () => {
    const prompt = [PROJECT_LINE, TIME_ASK, FOCUS_LINE, "", WORDS].join("\r\n");
    expect(personWords(prompt)).toBe(WORDS);
    expect(subjectFor(prompt)).toBe("Fix the login button");
  });
  // Spec: Step.SafeHistory — a secret in the person's words is still redacted after the app lines are removed
  it("still redacts a secret in the person's words", () => {
    const akia = "AK" + "IA" + "IOSFODNN7EXAMPLE";
    expect(subjectFor(`${PROJECT_LINE}\nUse ${akia} here`)).not.toContain(akia);
  });
});

describe("N-S2-1: where a sentence ends", () => {
  // Spec: Step.SafeHistory — "e.g.", "i.e.", "etc.", "vs." and "cf." never end a sentence
  it("e.g. i.e. etc. vs. cf. do not end the sentence", () => {
    expect(subjectFor("Use e.g. a map")).toBe("Use e.g. a map");
    expect(subjectFor("Use i.e. this")).toBe("Use i.e. this");
    expect(subjectFor("Use E.G. a Map")).toBe("Use E.G. a Map");
    expect(subjectFor("Add apples, etc. Then pears")).toBe("Add apples, etc. Then pears");
    expect(subjectFor("Compare vs. Other things")).toBe("Compare vs. Other things");
    expect(subjectFor("See cf. Section 4")).toBe("See cf. Section 4");
  });
  // Spec: Step.SafeHistory — a sentence ends at . ! ? plus a space and an upper-case letter or a digit, or at the end
  it("ends at an upper-case letter or a digit after the stop, or at the end", () => {
    expect(subjectFor("Done. Next part")).toBe("Done");
    expect(subjectFor("Version 2. 3 files")).toBe("Version 2");
    expect(subjectFor("Why? Because")).toBe("Why?");
    expect(subjectFor("Stop! Now")).toBe("Stop!");
    expect(subjectFor("Fix the bug.")).toBe("Fix the bug");
    expect(subjectFor("Fix v2. then more")).toBe("Fix v2. then more");
    expect(subjectFor("Edit a.txt and b.txt. Thanks")).toBe("Edit a.txt and b.txt");
  });
  // Spec: Step.SafeHistory — the length cap (72) is unchanged
  it("keeps the 72 character cap", () => {
    expect(subjectFor("word ".repeat(40)).length).toBeLessThanOrEqual(72);
  });
});

describe.skipIf(!posix)("Q-S2-1: a skipped file is named, its secret is not", () => {
  // Spec: S.SecretScan — a test fixture with a password is kept out of the commit, named in skipped, and its text is nowhere
  it("test/login.test.ts with a password is skipped with its path and a reason, the clean file is committed, the value is nowhere", async () => {
    const r = await repo();
    const pw = "test" + "pass123";
    r.w("test/login.test.ts", `const cfg = { password: "${pw}" };\n`);
    r.w("src/clean.ts", "export const ok = 1;\n");
    const res = await r.save();
    expect(res.ok).toBe(true);
    const committed = committedFiles(r.folder);
    expect(committed).not.toContain("test/login.test.ts");
    expect(committed).toContain("src/clean.ts");
    expect(res.skipped).toHaveLength(1);
    expect(res.skipped[0].path).toBe("test/login.test.ts");
    expect(res.skipped[0].reason).toMatch(/\S/);
    expect(JSON.stringify(res)).not.toContain(pw);
    expect(logP(r.folder)).not.toContain(pw);
    expect(allText(r.priv)).not.toContain(pw);
    expect(r.runs.flat().join("\n")).not.toContain(pw);
    expect(fs.readFileSync(path.join(r.folder, "test/login.test.ts"), "utf8")).toContain(pw);
  });
});

describe("Step.SafeHistory round 3: unquoted passwords (D-S3-1 to D-S3-4)", () => {
  const scan = (file, text) => scanForSecret(file, Buffer.from(text));
  const MUST_CATCH = [
    ["a quoted value padded with spaces inside the quotes", "x.txt", 'CLIENT_SECRET="  abcd1234efgh5678ijkl  "', "D-S3-1"],
    ["a single-quoted value padded with spaces inside the quotes", "x.txt", "CLIENT_SECRET='  abcd1234efgh5678ijkl  '", "D-S3-1"],
    ["a .env-style line", "x.txt", "DB_PASSWORD=hunter2hunter2", "D-S3-2"],
    ["a .env-style line with export", "x.txt", "export DB_PASSWORD=hunter2hunter2", "D-S3-2"],
    ["a Dockerfile ENV line", "Dockerfile", "ENV DB_PASSWORD=hunter2hunter2", "D-S3-2"],
    ["a real line after a placeholder line (every match is checked)", "x.txt", "DB_PASSWORD=changeme\nDB_PASSWORD=hunter2hunter2", "D-S3-4"],
    ["an unquoted YAML password in application.yml", "application.yml", "spring.datasource.password: Tr0ub4dor3", "D-S3-3"],
    ["the same line in a .properties file, with =", "application.properties", "spring.datasource.password=Tr0ub4dor3", "D-S3-3"],
  ];
  // Spec: D-S3-1, D-S3-2, D-S3-3, D-S3-4 - each must-catch input of the round-3 brief is flagged, by the built bridge.
  it.each(MUST_CATCH)("catches %s", (_what, file, text) => {
    expect(scan(file, text)).not.toBeNull();
  });

  const MUST_PASS = [
    ["password = req.body.password", "x.txt", "password = req.body.password"],
    ["password: process.env.PASSWORD in .ts", "a.ts", "password: process.env.PASSWORD"],
    ["password: process.env.PASSWORD in .yml", "a.yml", "password: process.env.PASSWORD"],
    ["DB_PASSWORD=${DB_PASSWORD}", "x.txt", "DB_PASSWORD=${DB_PASSWORD}"],
    ["DB_PASSWORD=$SECRET", "x.txt", "DB_PASSWORD=$SECRET"],
    ["DB_PASSWORD=changeme", "x.txt", "DB_PASSWORD=changeme"],
    ["DB_PASSWORD=<your-password>", "x.txt", "DB_PASSWORD=<your-password>"],
    ["DB_PASSWORD_FILE=/run/secrets/db", "x.txt", "DB_PASSWORD_FILE=/run/secrets/db"],
    ["OLDPWD=/Users/kai", "x.txt", "OLDPWD=/Users/kai"],
    ['DB_PASSWORD = os.getenv("DB_PASSWORD") in .py', "a.py", 'DB_PASSWORD = os.getenv("DB_PASSWORD")'],
    ["password: Password in en.yml", "en.yml", "password: Password"],
    ["password_hint: Password must be at least 8 characters in en.yml", "en.yml", "password_hint: Password must be at least 8 characters"],
    ['"Password must be at least 8 characters" in .ts', "a.ts", '"Password must be at least 8 characters"'],
    ["spring.datasource.password: ${DB_PASSWORD} in application.yml", "application.yml", "spring.datasource.password: ${DB_PASSWORD}"],
    ["password: !vault | in .yml", "a.yml", "password: !vault |"],
    ["password: ENC(abc123def456) in .yml", "a.yml", "password: ENC(abc123def456)"],
  ];
  // Spec: D-S3-2, D-S3-3, D-S3-4 - each must-not-catch input of the round-3 brief passes (a flag keeps a whole file out of history, Q1), by the built bridge.
  it.each(MUST_PASS)("does not catch %s", (_what, file, text) => {
    expect(scan(file, text)).toBeNull();
    expect(redactSecrets(text)).toBe(text);
  });

  // Spec: D-S3-3, gap G-2 - the config-file line is NOT caught in a .ts file (the entry runs in config files only); the same line in a .yml IS caught, so the test shows the path decides.
  it("gap G-2: the application.yml line is not caught in a .ts file, and is caught in a .yml file", () => {
    const line = "spring.datasource.password: Tr0ub4dor3";
    expect(scan("config.ts", line)).toBeNull();
    expect(scan("config.js", line)).toBeNull();
    expect(scan("config.yml", line)).not.toBeNull();
  });

  // Spec: D-S3-1, gap G-1 - spaces in the middle of a quoted value are NOT caught (such a value reads like prose).
  it("gap G-1: a quoted value with spaces inside is not caught", () => {
    expect(scan("x.txt", 'CLIENT_SECRET="abcd1234 efgh5678 ijkl9012"')).toBeNull();
  });

  // Spec: D-S3-4, gap G-3 - a value under 16 characters with no digit and no symbol is not caught; with a digit or a symbol it is.
  it("gap G-3: a short plain-letter value passes, a short value with a digit or symbol is caught", () => {
    expect(scan("a.yml", "password: Required")).toBeNull();
    expect(scan("x.txt", "DB_PASSWORD=Longenough")).toBeNull();
    expect(scan("x.txt", "DB_PASSWORD=Longenough1")).not.toBeNull();
    expect(scan("x.txt", "DB_PASSWORD=Long-enough")).not.toBeNull();
    expect(scan("x.txt", "DB_PASSWORD=" + "a".repeat(16))).not.toBeNull();
  });

  // Spec: D-S3-4 - ENC(, a template and a path are not values. (null, true and false are in the filter too, but both regexes need 8+ characters, so no such value reaches it.)
  it("the value filter rejects ENC(, {{ }} templates and paths", () => {
    for (const v of ["ENC(a1b2c3d4)", "{{ db_pass1 }}", "~/secrets1", "/run/secrets/db1"]) expect(scan("x.yml", `DB_PASSWORD=${v}`), v).toBeNull();
  });

  // Spec: S.SecretScan / R2-5 - redaction of the new entries keeps the key and replaces only the value; a second pass changes nothing.
  it("redactSecrets keeps the key, replaces only the value, and is idempotent", () => {
    for (const [text, out] of [
      ["DB_PASSWORD=hunter2hunter2", "DB_PASSWORD=[redacted]"],
      ["spring.datasource.password: Tr0ub4dor3", "spring.datasource.password: [redacted]"],
      ["DB_PASSWORD=changeme\nX_PASS=hunter2hunter2", "DB_PASSWORD=changeme\nX_PASS=[redacted]"],
    ]) {
      expect(redactSecrets(text)).toBe(out);
      expect(redactSecrets(out)).toBe(out);
    }
    expect(redactSecrets('CLIENT_SECRET="  abcd1234efgh5678ijkl  "')).not.toContain("abcd1234");
  });
});

describe.skipIf(!posix)("Q1: a file the secret scan leaves out is reported quietly", () => {
  // Spec: Q1 (Kai, 2026-11-30) - a save with one secret file still saves the other files; the secret file is in `skipped`; the bridge's log gets one line (path and reason, never the matched text);
  // the result has no new field and nothing is raised, so nothing reaches the chat beyond the git_saved event.
  it("saves the other files, lists the secret file in skipped, logs one line without the value", async () => {
    const r = await repo();
    const secret = "hunter2hunter2";
    r.w("config/app.yml", `spring.datasource.password: ${secret}\n`);
    r.w("ok1.txt", "one");
    r.w("src/ok2.txt", "two");
    const lines = [];
    const res = await r.save({ log: (l) => lines.push(l) });
    expect(res.ok).toBe(true);
    expect(res.files.sort()).toEqual(["ok1.txt", "src/ok2.txt"]);
    expect(res.skipped).toEqual([{ path: "config/app.yml", reason: "a password" }]);
    expect(Object.keys(res).sort()).toEqual(["commit", "files", "ok", "skipped"]);
    expect(committedFiles(r.folder)).toEqual(expect.arrayContaining(["ok1.txt", "src/ok2.txt"]));
    expect(committedFiles(r.folder)).not.toContain("config/app.yml");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("config/app.yml");
    expect(lines[0]).toContain("a password");
    expect(lines.join("\n").includes(secret)).toBe(false);
    expect(logP(r.folder).includes(secret)).toBe(false);
    // The same file again, unchanged: told once, so no second line and no second skipped entry.
    const again = await r.save({ log: (l) => lines.push(l) });
    expect(again.ok).toBe(true);
    expect(lines).toHaveLength(1);
  });
});

describe("fix round 3 finish (D-S2-5, F1)", () => {
  const PROJ = `[This chat's project: vault "https://v.example/vault" · name "x"]`;
  const ASK = TIME_ASK;
  const KEY = "[This chat's key: Kai-Zen|7f354aed-cb79-4b03-ade4-025bd515dc01]";
  const W = "Fix the login button. It is too small.";
  const msg = (prompt) => gitCommitMessage("Made it bigger.", f1(), null, prompt);

  // Spec: D-S2-5 — the chat key line is stripped from the header block, in any place and for any key (meter: message with the line equals message without it)
  it.each([
    ["between the project line and the Time line ask", [PROJ, KEY, ASK, "", W], [PROJ, ASK, "", W]],
    ["after the Time line ask", [PROJ, ASK, KEY, "", W], [PROJ, ASK, "", W]],
    ["after a Focus line", [PROJ, FOCUS_LINE, KEY, "", W], [PROJ, FOCUS_LINE, "", W]],
    ["a chat id with an extra |", [PROJ, "[This chat's key: Kai-Zen|abc|def]", ASK, W], [PROJ, ASK, W]],
    ["a 200-char key", [PROJ, `[This chat's key: ${"a".repeat(200)}]`, ASK, W], [PROJ, ASK, W]],
    ["a malformed key", [PROJ, "[This chat's key: |x]", ASK, W], [PROJ, ASK, W]],
  ])("A3.1: %s", (_what, withKey, without) => {
    expect(msg(withKey.join("\n"))).toBe(msg(without.join("\n")));
  });

  // Spec: D-S2-5 — nothing after the header is stripped: a key line after the person's first line stays (meter: personWords returns it)
  it("A3.2: a key line after the person's first line is kept", () => {
    const prompt = [PROJ, "", "Fix it.", KEY].join("\n");
    expect(personWords(prompt)).toBe(`Fix it.\n${KEY}`);
  });

  const PW = "spring.datasource.password: Tr0ub4dor3";
  // Spec: F1 — redaction agrees with the scan when a file name is known (meter: scanForSecret and redactSecrets on application.yml, x.txt, no path)
  it("A1.2: a config-only password is redacted for a config file, kept for x.txt, and redacted with no path", () => {
    expect(scanForSecret("application.yml", Buffer.from(PW))).not.toBeNull();
    expect(redactSecrets(PW, "application.yml")).not.toBe(PW);
    expect(scanForSecret("x.txt", Buffer.from(PW))).toBeNull();
    expect(redactSecrets(PW, "x.txt")).toBe(PW);
    expect(redactSecrets(PW)).not.toBe(PW);
  });

  // Spec: F1 — for every fixture and path, "the scan lets it pass" equals "redaction leaves it alone" (meter: the equality per pair)
  const TEXTS = [
    ...WIDER13.filter((w) => typeof w[2] === "string").map((w) => w[2]),
    PEM,
    PW,
    "spring.datasource.password=Tr0ub4dor3",
    "DB_PASSWORD=hunter2hunter2",
    'CLIENT_SECRET="  abcd1234efgh5678ijkl  "',
    "password: process.env.PASSWORD",
    "DB_PASSWORD=changeme",
    "nothing secret here",
  ];
  // scanForSecret flags every `.env*` name before it reads content, so a content comparison there would be always "flagged". For `.env.local` the content
  // catch is read through `x.conf`, a name with the same config-ness (isConfigFileName), and the name-based reason is left out.
  const PATHS = [["x.txt", "x.txt"], ["application.yml", "application.yml"], ["application.properties", "application.properties"], [".env.local", "x.conf"]];
  it.each(PATHS)("A1.1: scan and redaction agree for %s", (redactPath, scanPath) => {
    for (const text of TEXTS) {
      expect(scanForSecret(scanPath, Buffer.from(text)) === null, `${redactPath}: ${text.slice(0, 40)}`).toBe(redactSecrets(text, redactPath) === text);
    }
  });
});
