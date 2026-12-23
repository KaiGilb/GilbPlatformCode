import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ScoreScaleCard, pct, scaleSentence, statGrid, type ScoreStat } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node);
  return el;
};
const SCALE = { min: "0", max: "100", typical: "Most sites: under 50", typicalAt: 40, ours: "Ours: 95+", oursAt: 95 };
const STATS: ScoreStat[] = [
  { value: "95+", title: "Speed", what: "How fast it loads.", scale: SCALE },
  { value: "A", title: "Security", what: "How well it is protected.", scale: { ...SCALE, min: "F", max: "A+" } },
  { value: "AI", title: "Blog", what: "Post in minutes." },
  { value: "4+", title: "Languages", what: "Four so far." },
  { value: "0", label: "Monthly fee" },
];
const card = (scored: boolean): ScoreStat => ({ value: "1", ...(scored ? { scale: SCALE } : {}) });

describe("statGrid", () => {
  test("every arrangement of 1 to 8 scored and plain cards fills its rows at all three widths", () => {
    for (let n = 1; n <= 8; n++) {
      for (let mask = 0; mask < 1 << n; mask++) {
        const stats = Array.from({ length: n }, (_, i) => card(Boolean(mask & (1 << i))));
        const { lgCols, cells } = statGrid(stats);
        expect(cells).toHaveLength(n);
        cells.forEach((c, i) => {
          const scored = Boolean(stats[i]!.scale);
          const plain = stats.filter((s) => !s.scale).length;
          const oddLast = !scored && plain % 2 === 1 && stats.map((s) => !s.scale).lastIndexOf(true) === i;
          expect(c.base).toBe(scored || oddLast ? 2 : 1);
          expect(c.sm).toBe(i === n - 1 && n % 2 === 1 ? 2 : 1);
          expect(c.lg).toBe(lgCols === 6 ? (scored ? 3 : 2) : 1);
        });
      }
    }
  });
  test("two scored and three plain cards is the 6-column grid; no cards is an empty grid", () => {
    expect(statGrid(STATS)).toEqual({ lgCols: 6, cells: [{ base: 2, sm: 1, lg: 3 }, { base: 2, sm: 1, lg: 3 }, { base: 1, sm: 1, lg: 2 }, { base: 1, sm: 1, lg: 2 }, { base: 2, sm: 2, lg: 2 }] });
    expect(statGrid([])).toEqual({ lgCols: 2, cells: [] });
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => statGrid(Array.from({ length: n }, () => card(false))).lgCols)).toEqual([2, 2, 3, 4, 5, 3, 3]);
  });
});

describe("pct and scaleSentence", () => {
  test.each([[50, "50%"], [-4, "0%"], [140, "100%"], [Number.NaN, "0%"]])("pct(%s) is %s", (n, out) => {
    expect(pct(n)).toBe(out);
  });
  test("the sentence reads the end labels and both lines, each ending with a full stop", () => {
    expect(scaleSentence(SCALE)).toBe("Scale 0 to 100. Most sites: under 50. Ours: 95+.");
    expect(scaleSentence(SCALE, (a, b) => `Von ${a} bis ${b}.`)).toBe("Von 0 bis 100. Most sites: under 50. Ours: 95+.");
  });
});

describe("ScoreScaleCard", () => {
  test("a list of cards: value, then title and line, or the short label", () => {
    const el = draw(<ScoreScaleCard items={STATS} />);
    expect(el.querySelectorAll("ul[role=list] > li")).toHaveLength(5);
    expect(el.querySelector("li")!.textContent).toContain("95+SpeedHow fast it loads.");
    expect(el.querySelector("li:last-child .gw-score-label")!.textContent).toBe("Monthly fee");
  });
  test("only a scored card has a bar; the bar is hidden and a sentence replaces it", () => {
    const el = draw(<ScoreScaleCard items={STATS} />);
    expect(el.querySelectorAll(".gw-score-track")).toHaveLength(2);
    expect(el.querySelector(".gw-score-scale")!.getAttribute("aria-hidden")).toBe("true");
    expect(el.querySelector(".gw-score-sr")!.textContent).toBe("Scale 0 to 100. Most sites: under 50. Ours: 95+.");
  });
  test("the marks sit at their percent; spans are on each card; level and attributes are the host's", () => {
    const el = draw(<ScoreScaleCard items={[{ value: "1", title: "t", scale: { ...SCALE, oursAt: 500 } }]} headingLevel={2} cardAttrs={{ "data-reveal": "" }} rangeText={() => "R."} />);
    expect(el.querySelector<HTMLElement>(".gw-score-ours")!.style.left).toBe("100%");
    expect(el.querySelector<HTMLElement>(".gw-score-typical")!.style.left).toBe("40%");
    expect(el.querySelector<HTMLElement>("li")!.style.getPropertyValue("--gw-score-span")).toBe("2");
    expect(el.querySelector("h2")).not.toBeNull();
    expect(el.querySelector("li")!.hasAttribute("data-reveal")).toBe(true);
    expect(el.querySelector(".gw-score-sr")!.textContent).toMatch(/^R\./);
  });
  test("an empty list draws an empty list", () => {
    expect(draw(<ScoreScaleCard items={[]} />).querySelectorAll("li")).toHaveLength(0);
  });
});
