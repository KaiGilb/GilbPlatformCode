// @vitest-environment node
// RollingCopyGuard (bridge only): two generations of BriefCopyGuard, so the memory of platform answers is bounded and the guard never says "full".
import { describe, expect, it } from "vitest";
import { RollingCopyGuard } from "../bridge/bridge.mjs";

const brief = (question) => ({ question, purpose: "general background" });
/** The index as letters only (a, b, ... z, ba, bb ...): a word with a digit is a code token to the guard since fffc8f28, and would be refused as "code". */
const letters = (i) => {
  let out = "";
  let n = i;
  do {
    out = String.fromCharCode(97 + (n % 26)) + out;
    n = Math.floor(n / 26);
  } while (n > 0);
  return out;
};
/** n distinct words, <tag>word<letters> ... */
const words = (tag, n) => Array.from({ length: n }, (_, i) => `${tag}word${letters(i)}`).join(" ");

describe("RollingCopyGuard", () => {
  it("refuses a brief that copies 6 words of a remembered 40-word text, rule copied", () => {
    const g = new RollingCopyGuard();
    const text = words("alpha", 40);
    g.remember(text);
    const copied = text.split(" ").slice(10, 16).join(" ");
    const v = g.check(brief(`What is known about ${copied} in general?`));
    expect(v.ok).toBe(false);
    expect(v.rule).toBe("copied");
    expect(g.check(brief("A plain question about public tariffs in Europe")).ok).toBe(true);
  });

  it("keeps the previous generation after one rotation and drops it after two (the stated limit)", () => {
    // A generation's load is its run hashes plus its single-word hashes: a text of w distinct words is (w - 5) + w.
    const g = new RollingCopyGuard(30, 60);
    const a = words("aaa", 8); // 3 runs + 8 words = 11
    g.remember(a);
    const copiedA = a.split(" ").slice(0, 6).join(" ");
    const askA = () => g.check(brief(`Tell me about ${copiedA} please`));
    expect(askA().ok).toBe(false);
    // fill the current generation to the rotation threshold (30), then one more remember rotates once
    g.remember(words("bbb", 14)); // +23 -> 34 in current
    expect(askA().ok).toBe(false);
    g.remember(words("ccc", 8)); // rotation 1: A's generation becomes previous
    expect(askA().ok).toBe(false);
    g.remember(words("ddd", 14)); // current grows past the threshold again
    g.remember(words("eee", 8)); // rotation 2: A's generation is gone
    expect(askA().ok).toBe(true);
  });

  it("never returns rule full, even after 1000 remembers at tiny size", () => {
    const g = new RollingCopyGuard(60, 120);
    for (let i = 0; i < 1000; i++) {
      g.remember(words(`t${i}`, 8));
      const v = g.check(brief(`A question number ${i} about public tariffs`));
      if (!v.ok) expect(v.rule).not.toBe("full");
    }
    expect(g.check(brief("A plain question about public tariffs")).ok).toBe(true);
  });
  it("one huge answer never fills a generation: 200 words at rotateAt 60 / maxHashes 120 never give rule full, and a run from its last 20 words is refused", () => {
    const g = new RollingCopyGuard(60, 120);
    const huge = Array.from({ length: 200 }, (_, i) => `hw${letters(i)}z`).join(" ");
    g.remember(huge);
    const all = huge.split(" ");
    const lastRun = all.slice(194, 200).join(" ");
    const v = g.check(brief(`Tell me about ${lastRun} please`));
    expect(v.ok).toBe(false);
    expect(v.rule).toBe("copied");
    const nearEnd = all.slice(182, 188).join(" "); // inside the last 20 words
    const v2 = g.check(brief(`Tell me about ${nearEnd} please`));
    expect(v2.ok).toBe(false);
    expect(v2.rule).toBe("copied");
    const plain = g.check(brief("A plain question about public tariffs in Europe"));
    expect(plain.ok).toBe(true);
  });
  it("answers made only of code tokens (the most hashes per word) never give rule full", () => {
    const g = new RollingCopyGuard(60, 120);
    for (let i = 0; i < 50; i++) g.remember(Array.from({ length: 40 }, (_, k) => `ab${i}${k}cd${letters(k)}`).join(" "));
    expect(g.check(brief("A plain question about public tariffs in Europe")).ok).toBe(true);
  });
  it("answers made only of hosts, numbers and joined number groups never give rule full (R6 stored forms)", () => {
    const g = new RollingCopyGuard(60, 120);
    for (let i = 0; i < 50; i++) {
      const parts = [];
      for (let k = 0; k < 40; k++) parts.push(k % 3 === 0 ? `https://${letters(i)}${letters(k)}.example.test:8${k}/x` : k % 3 === 1 ? `${4000 + i * 40 + k}-${5000 + k}` : `${1 + (k % 9)}.${100 + k}`);
      g.remember(parts.join(" "));
    }
    const v = g.check(brief("A plain question about public tariffs in Europe"));
    expect(v.ok).toBe(true);
  });
  it("answers made of long numbers across separators never give rule full at tiny sizes (998d7008 long-number hashes)", () => {
    const seps = [" ", ".", "-", " - ", "/", ", ", "\u2013", "\u2212"];
    for (const [rotateAt, maxHashes] of [[20, 40], [30, 60], [60, 120], [200, 400]]) {
      const g = new RollingCopyGuard(rotateAt, maxHashes);
      for (let i = 0; i < 30; i++) {
        const parts = [];
        for (let k = 0; k < 60; k++) parts.push(`${1000000 + i * 977 + k * 31}${seps[k % seps.length]}${100 + ((i + k) % 900)}${seps[(k + 3) % seps.length]}${20 + (k % 70)}`);
        g.remember(parts.join(seps[i % seps.length]));
        g.remember(`${4000000 + i} ${5000 + i} ${600 + i} ${77} ${8}`);
        expect(g.check(brief("A plain question about public tariffs in Europe")).ok, `size ${rotateAt}/${maxHashes} answer ${i}`).toBe(true);
      }
    }
  });
});
