// The Vue unit's Pricing.test.ts, for the React part.
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import axe from "axe-core";
import { Pricing, type Plan } from "./index";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const FakeLink = ({ to, className, children }: { to?: string; className?: string; children?: ReactNode }) => (
  <a href={`#route:${to}`} className={className} data-fake-link="">{children}</a>
);
const PLANS: Plan[] = [
  { name: "Starter", price: "$0", period: "mo", features: ["1 site", "Domain-only cost"], ctaLabel: "Choose" },
  { name: "Growth", price: "$29", period: "mo", features: ["Everything in Starter"], ctaLabel: "Choose", ctaTo: "/buy/growth", featured: true },
  { name: "Custom", price: "Ask", features: [] },
];
const columns = () => [...document.querySelectorAll(".gw-pricing-plan")];

describe("Pricing", () => {
  test("one column per plan with name, price and the period after a slash", () => {
    render(<Pricing plans={PLANS} />);
    const cols = columns();
    expect(cols).toHaveLength(3);
    expect(cols[0]!.querySelector("h2.gw-pricing-name")!.textContent).toBe("Starter");
    expect(cols[0]!.querySelector(".gw-pricing-price")!.textContent).toBe("$0");
    expect(cols[0]!.querySelector(".gw-pricing-period")!.textContent).toBe("/mo");
    expect(cols[2]!.querySelector(".gw-pricing-period")).toBeNull();
  });
  test("the heading is drawn only when given", () => {
    render(<Pricing plans={PLANS} />);
    expect(document.querySelector(".gw-pricing-heading")).toBeNull();
    cleanup();
    render(<Pricing heading="Pricing" plans={PLANS} />);
    expect(document.querySelector("h2.gw-pricing-heading")!.textContent).toBe("Pricing");
  });
  test("each included item is a list item with a check hidden from screen readers", () => {
    render(<Pricing plans={PLANS} />);
    const items = columns()[0]!.querySelectorAll("li");
    expect([...items].map((li) => li.textContent!.trim())).toEqual(["✓1 site", "✓Domain-only cost"]);
    expect(items[0]!.querySelector(".gw-pricing-check")!.getAttribute("aria-hidden")).toBe("true");
  });
  test("only the featured plan is marked; the button goes to ctaTo or else /contact/; no label, no button", () => {
    render(<Pricing plans={PLANS} />);
    const cols = columns();
    expect(cols.map((c) => c.classList.contains("gw-pricing-featured"))).toEqual([false, true, false]);
    expect(cols[0]!.querySelector("a.gw-pricing-cta")!.getAttribute("href")).toBe("/contact/");
    expect(cols[1]!.querySelector("a.gw-pricing-cta")!.getAttribute("href")).toBe("/buy/growth");
    expect(cols[2]!.querySelector(".gw-pricing-cta")).toBeNull();
  });
  test("a host link component gets the route as `to`", () => {
    render(<Pricing plans={PLANS} linkComponent={FakeLink} />);
    expect([...document.querySelectorAll("[data-fake-link].gw-pricing-cta")].map((a) => a.getAttribute("href")))
      .toEqual(["#route:/contact/", "#route:/buy/growth"]);
  });
  test("two plans, or two features, with the same words are all drawn, with no key warning", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const twin: Plan = { name: "Same", price: "$1", features: ["x", "x"] };
    render(<Pricing plans={[twin, { ...twin }]} />);
    expect(columns()).toHaveLength(2);
    expect(document.querySelectorAll("li")).toHaveLength(4);
    expect(error).not.toHaveBeenCalled();
  });
  test("axe: no violations (jsdom; colour contrast not measurable here)", async () => {
    render(<Pricing heading="Pricing" plans={PLANS} />);
    const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});
