// Ported from web-units/plan-picker's tests. The pick's look is CSS (:checked) and is checked in Chrome.
import { cleanup, fireEvent, render } from "@testing-library/react";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { $, $$, axeOptions } from "../test/helpers";
import { readPick } from "./pick";
import { PlanPicker } from "./PlanPicker";

afterEach(() => { cleanup(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const PLANS = [
  { name: "Start", price: "From 1 000", features: ["One page", "Contact form"] },
  { name: "Grow", price: "From 3 000", features: ["Ten pages", "Blog"], featured: true, featuredNote: "Most chosen" },
  { name: "Scale", price: "From 6 000", features: ["Unlimited pages"] },
];
const EXTRAS = { heading: "Extras", teaser: "One-off add-ons", fromPrice: "From 100", openLabel: "See all extras", closeLabel: "Hide extras", body: "Priced once.", items: [{ name: "Logo", price: "400", body: "A mark." }, { name: "Photos", price: "100" }] };
const PROPS = { plans: PLANS, label: "Pricing", extras: EXTRAS };
const radios = () => $$<HTMLInputElement>("input[type=radio]");
const checked = () => radios().map((r) => r.checked);

describe("the cards", () => {
  test("a radio group named by its label, one radio and one card per plan, the featured one picked", () => {
    render(<PlanPicker {...PROPS} />);
    expect($("[role=radiogroup]")!.getAttribute("aria-label")).toBe("Pricing");
    expect($$("article")).toHaveLength(3);
    expect(checked()).toEqual([false, true, false]);
    cleanup();
    render(<PlanPicker {...PROPS} plans={PLANS.map((p) => ({ ...p, featured: false }))} />);
    expect(checked()).toEqual([false, false, false]);
  });
  test("the choice posts with the form around it, as `plan` unless named", () => {
    document.body.innerHTML = `<form>${renderToString(<PlanPicker {...PROPS} />)}</form>`;
    const data = () => [...new FormData($<HTMLFormElement>("form")!)];
    expect(data()).toEqual([["plan", "Grow"]]);
    radios()[2]!.click();
    expect(data()).toEqual([["plan", "Scale"]]);
    cleanup();
    document.body.innerHTML = "";
    render(<PlanPicker {...PROPS} name="tier" />);
    expect(radios().every((r) => r.name === "tier")).toBe(true);
  });
  test("each radio is named by its plan and described by price and features; the click target is a hidden label", () => {
    render(<PlanPicker {...PROPS} />);
    const r = radios()[0]!;
    expect(document.getElementById(r.getAttribute("aria-labelledby")!)!.textContent).toBe("Start");
    expect(r.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent)).toEqual(["From 1 000", "One pageContact form"]);
    const l = $("label")!;
    expect([l.getAttribute("for"), l.getAttribute("aria-hidden"), l.textContent]).toEqual([r.id, "true", ""]);
    expect($$(".gw-plan-note")).toHaveLength(1);
  });
  test("two pickers share no id", () => {
    render(<><PlanPicker {...PROPS} name="a" /><PlanPicker {...PROPS} name="b" /></>);
    const ids = $$("[id]").map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  test("headingLevel, itemAttrs and align", () => {
    render(<PlanPicker {...PROPS} headingLevel={4} itemAttrs={{ "data-reveal": "" }} align="start" />);
    expect($$("h4")).toHaveLength(4);
    expect($("h3")).toBeNull();
    expect($$("[data-reveal]")).toHaveLength(4);
    expect($(".gw-plan")!.className).toBe("gw-plan gw-plan-start");
  });
});

describe("the pick, where React runs", () => {
  test("at the start it reports the default, not by the visitor", () => {
    const onPick = vi.fn(), onChange = vi.fn();
    render(<PlanPicker {...PROPS} onPick={onPick} onModelValueChange={onChange} />);
    expect(onPick.mock.calls).toEqual([[{ plan: "Grow", byVisitor: false }]]);
    expect(onChange).not.toHaveBeenCalled();
  });
  test("a click reports the pick by the visitor; it stays 'by visitor' back on the default", () => {
    const onPick = vi.fn(), onChange = vi.fn();
    render(<PlanPicker {...PROPS} onPick={onPick} onModelValueChange={onChange} />);
    fireEvent.click(radios()[2]!);
    expect(onChange).toHaveBeenLastCalledWith("Scale");
    expect(onPick).toHaveBeenLastCalledWith({ plan: "Scale", byVisitor: true });
    fireEvent.click(radios()[1]!);
    expect(onPick).toHaveBeenLastCalledWith({ plan: "Grow", byVisitor: true });
  });
  test("a pick made before React started is kept and counts as the visitor's", async () => {
    const onPick = vi.fn();
    const el = <PlanPicker {...PROPS} onPick={onPick} />;
    const host = document.createElement("div");
    host.innerHTML = renderToString(el);
    document.body.appendChild(host);
    radios()[0]!.click();
    const errors: unknown[] = [];
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(console, "error").mockImplementation((...a) => { errors.push(a); });
    const root = await act(async () => hydrateRoot(host, el, { onRecoverableError: (e) => errors.push(e) }));
    expect(errors).toEqual([]);
    expect(onPick).toHaveBeenCalledWith({ plan: "Start", byVisitor: true });
    expect(checked()).toEqual([true, false, false]);
    await act(async () => root.unmount());
  });
  test("modelValue sets and moves the check", () => {
    const r = render(<PlanPicker {...PROPS} modelValue="Start" />);
    expect(checked()).toEqual([true, false, false]);
    r.rerender(<PlanPicker {...PROPS} modelValue="Scale" />);
    expect(checked()).toEqual([false, false, true]);
  });
  test("readPick reads the checked radio of the named group only", () => {
    document.body.innerHTML = `<div id="g"><input type="radio" name="a" value="x"><input type="radio" name="b" value="y" checked></div>`;
    const g = $<HTMLElement>("#g")!;
    expect(readPick(g, "a", "x", false, false)).toEqual({ plan: "", byVisitor: false });
    expect(readPick(g, "b", "x", false, false)).toEqual({ plan: "y", byVisitor: true });
    expect(readPick(g, "b", "y", true, false).byVisitor).toBe(true);
  });
});

describe("the extras", () => {
  test("a closed native details with heading, teaser, lowest price and both cues in the summary", () => {
    render(<PlanPicker {...PROPS} />);
    expect($<HTMLDetailsElement>("details")!.open).toBe(false);
    for (const t of ["Extras", "One-off add-ons", "From 100", "See all extras", "Hide extras"]) expect($("summary")!.textContent).toContain(t);
    expect($(".gw-plan-icon")!.getAttribute("aria-hidden")).toBe("true");
    const list = $(".gw-plan-ex-list")!;
    expect(document.getElementById(list.getAttribute("aria-labelledby")!)!.textContent).toBe("Extras");
    expect($$(".gw-plan-ex-item")).toHaveLength(2);
    expect($$(".gw-plan-ex-line").map((e) => e.textContent)).toEqual(["A mark."]);
  });
  test("no extras, or an empty list, draws none; without a heading the list has no label reference", () => {
    render(<PlanPicker plans={PLANS} label="P" extras={{ items: [] }} />);
    expect($("details")).toBeNull();
    cleanup();
    render(<PlanPicker plans={PLANS} label="P" extras={{ items: EXTRAS.items }} />);
    expect($(".gw-plan-ex-list")!.hasAttribute("aria-labelledby")).toBe(false);
  });
});

test("the server's HTML holds every plan and extra, one checked, no handler", () => {
  const html = renderToString(<PlanPicker {...PROPS} />);
  for (const t of ["Start", "Grow", "Scale", "Blog", "Logo", "Photos"]) expect(html).toContain(t);
  expect(html.match(/checked=""/g)).toHaveLength(1);
  expect(html).not.toMatch(/\son[a-z]+=/);
});

test("axe: none with the extras closed and open", async () => {
  render(<main><PlanPicker {...PROPS} headingLevel={2} /></main>);
  expect((await axe.run(document.body, axeOptions)).violations).toEqual([]);
  $<HTMLDetailsElement>("details")!.open = true;
  expect((await axe.run(document.body, axeOptions)).violations).toEqual([]);
});

test("style: the pick is CSS only, motion only without a reduce wish, colours in variables", () => {
  const style = readFileSync(join(process.cwd(), "src", "plan-picker.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(style).toContain(".gw-plan-input:checked + .gw-plan-card {");
  expect(style).toContain(".gw-plan-input:focus-visible + .gw-plan-card");
  expect(style.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}\n/g, "")).not.toContain("transition");
  const bad = [...style.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/g)].filter((m) => !/var\(--site-block-[a-z-]+,\s*$/.test(style.slice(Math.max(0, m.index - 80), m.index)));
  // The drop shadow's black is the one literal.
  expect(bad.map((m) => style.slice(m.index, m.index + 18))).toEqual(["rgb(0 0 0 / 0.35)"].map((s) => expect.stringContaining(s)));
  expect(style).toContain(".gw-plan, .gw-plan * { box-sizing: border-box; }");
});
