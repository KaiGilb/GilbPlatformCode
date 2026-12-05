/**
 * growthGate: a timing helper for the speed tests. It measures how the run time of `fn` grows from a small input to a large one,
 * and it stays stable when the machine is busy. Test code only; the bridge does not import it.
 *
 * Decision (why this shape): load only ever adds time, so the fastest of several interleaved rounds is the closest to the true cost.
 * One timed run lasts at least 20 ms, which drowns timer resolution (a 1 ms run has a noise of tens of percent). The caller limits the ratio to
 * (large / small) ^ 1.5: a linear pattern leaves about 4x room for noise at 16x the size, while a quadratic pattern grows 256x and still fails by 4x.
 *
 * Decision (run time): the large size repeats R / (large / small) times, not R times. A linear `fn` then runs about 20 ms at both sizes. With R repeats the
 * large leg would run 16 x 20 ms in every round, and the speed file (about 270 gates) would take about 10 minutes instead of about one.
 * Each time is still run time / repeats of its own size, so the ratio is the same.
 *
 * Decision (floor, Agent.Coder 2026-12-04): the growth ratio counts only when the large-size time is at least 5 ms (10% of the 100 ms that the
 * 50 ms per MB mark allows at 2 MB). Below that floor a pattern cannot be harmfully super-linear: a harmful growth costs seconds at 2 MB
 * (the old D-S2-2 bug took 27 s at 256 KB). Very fast patterns (under 1 ms at 2 MB, about 10 GB/s) showed ratios of 65 to 79 from a CPU-cache
 * effect, so below the floor the ratio measures the cache, not the pattern. The absolute mark applies on every run, with no exception.
 * See judgeGrowth.
 */
import os from "node:os";

const WARMUPS = 3;
const ROUNDS = 7;
const MB = 1024 * 1024;
const MIN_RUN_MS = 20;
/** A guard for a `fn` that costs nothing: stop doubling here instead of looping for ever. */
const MAX_REPEATS = 1 << 24;

/**
 * Times `fn` on a small and a large input and returns the fastest per-call time of each, with their ratio.
 *
 * Steps: build both inputs once; warm up; double the repeat count R until one run on the small input lasts MIN_RUN_MS (the same R then serves both sizes);
 * run ROUNDS rounds, each timing the small size and then the large size (the large size with R / (large / small) repeats, at least 1); keep the fastest per-call time per size.
 *
 * @param {(input: any) => unknown} fn The code under test.
 * @param {(size: number) => any} makeInput Builds the input for a size. It is called once per size.
 * @param {{ small: number, large: number }} opts The two sizes. Runs last at least 20 ms and there are 7 rounds (constants, not options).
 * @returns {{ small: number, large: number, ratio: number, load: number, repeats: number, repeatsLarge: number, sizes: { small: number, large: number } }}
 *   `small` and `large` are the fastest ms per call, `repeats` and `repeatsLarge` the repeat counts, `load` the one-minute load average at the end.
 */
export function growthGate(fn, makeInput, { small, large }) {
  const inSmall = makeInput(small);
  const inLarge = makeInput(large);
  for (let i = 0; i < WARMUPS; i++) {
    fn(inSmall);
    fn(inLarge);
  }
  const run = (input, repeats) => {
    const start = performance.now();
    for (let i = 0; i < repeats; i++) fn(input);
    return (performance.now() - start) / repeats;
  };
  let repeats = 1;
  while (run(inSmall, repeats) * repeats < MIN_RUN_MS && repeats < MAX_REPEATS) repeats *= 2;
  const repeatsLarge = Math.max(1, Math.round(repeats / (large / small)));
  let bestSmall = Infinity;
  let bestLarge = Infinity;
  for (let r = 0; r < ROUNDS; r++) {
    bestSmall = Math.min(bestSmall, run(inSmall, repeats));
    bestLarge = Math.min(bestLarge, run(inLarge, repeatsLarge));
  }
  return { small: bestSmall, large: bestLarge, ratio: bestLarge / bestSmall, load: os.loadavg()[0] ?? 0, repeats, repeatsLarge, sizes: { small, large } };
}

/**
 * Judges one growthGate result: the absolute mark always, the growth ratio only at or above the floor.
 *
 * Why a floor: see "Decision (floor)" at the top of this file. The ratio limit is (large / small) ^ 1.5 of the two sizes (64 for a 16x step).
 * The mark is the large-size time scaled to 1 MB. A skipped ratio is reported in `skippedRatio` so the caller can record it.
 *
 * @param {{ small: number, large: number, ratio: number, sizes: { small: number, large: number }, floorMs?: number, markMsPerMB?: number }} r
 *   `small` and `large` are ms per call, `sizes` are bytes. `floorMs` defaults to 5, `markMsPerMB` to 50.
 * @returns {{ ok: boolean, skippedRatio: boolean, reasons: string[] }} `reasons` is empty when `ok`.
 */
export function judgeGrowth({ small, large, ratio, sizes, floorMs = 5, markMsPerMB = 50 }) {
  const reasons = [];
  const perMb = large / (sizes.large / MB);
  if (perMb > markMsPerMB) reasons.push(`${perMb.toFixed(1)} ms per 1 MB > mark ${markMsPerMB}`);
  const skippedRatio = large < floorMs;
  const limit = (sizes.large / sizes.small) ** 1.5;
  if (!skippedRatio && ratio > limit) reasons.push(`ratio ${ratio.toFixed(1)} > limit ${limit} (${small} -> ${large} ms)`);
  return { ok: reasons.length === 0, skippedRatio, reasons };
}
