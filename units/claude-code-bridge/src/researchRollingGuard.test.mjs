// @vitest-environment node
// RollingCopyGuard (bridge only): two generations of BriefCopyGuard, so the memory of platform answers is bounded and the guard never says "full".
import { describe, expect, it } from "vitest";
import { RollingCopyGuard } from "../bridge/bridge.mjs";

const brief = (question) => ({ question, purpose: "general background" });
/** n distinct words, w<tag>x0 ... */
const words = (tag, n) => Array.from({ length: n }, (_, i) => `${tag}word${i}`).join(" ");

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
    const g = new RollingCopyGuard(10, 20);
    const a = words("aaa", 8); // 3 hashes
    g.remember(a);
    const copiedA = a.split(" ").slice(0, 6).join(" ");
    const askA = () => g.check(brief(`Tell me about ${copiedA} please`));
    expect(askA().ok).toBe(false);
    // fill the current generation to the rotation threshold (10 hashes), then one more remember rotates once
    g.remember(words("bbb", 14)); // +9 -> 12 hashes in current
    expect(askA().ok).toBe(false);
    g.remember(words("ccc", 8)); // rotation 1: A's generation becomes previous
    expect(askA().ok).toBe(false);
    g.remember(words("ddd", 14)); // current grows past the threshold again
    g.remember(words("eee", 8)); // rotation 2: A's generation is gone
    expect(askA().ok).toBe(true);
  });

  it("never returns rule full, even after 1000 remembers at tiny size", () => {
    const g = new RollingCopyGuard(10, 20);
    for (let i = 0; i < 1000; i++) {
      g.remember(words(`t${i}`, 8));
      const v = g.check(brief(`A question number ${i} about public tariffs`));
      if (!v.ok) expect(v.rule).not.toBe("full");
    }
    expect(g.check(brief("A plain question about public tariffs")).ok).toBe(true);
  });
  it("one huge answer never fills a generation: 200 words at rotateAt 10 / maxHashes 20 never give rule full, and a run from its last 20 words is refused", () => {
    const g = new RollingCopyGuard(10, 20);
    const huge = Array.from({ length: 200 }, (_, i) => `hw${i}z`).join(" ");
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
});
