/**
 * Plan cards as a radio group: a click, a tap or the arrow keys pick one, and the picked card rises. Each
 * card is preceded by a visually hidden radio and the look follows `:checked`, so it needs no script, and
 * the pick posts with the form around it. Under the cards, an optional collapsed `<details>` list of
 * one-off extras.
 */
import { useEffect, useId, useRef } from "react";
import { readPick } from "./pick";
import type { Extras, Plan, PlanPick } from "./types";
import "./plan-picker.css";

export interface PlanPickerProps {
  plans: Plan[];
  /** The group's accessible name, for example "Pricing". */
  label: string;
  /** The picked plan's name. Without it the featured plan starts picked, and the browser holds the pick. */
  modelValue?: string;
  /** The radios' shared name: the key the form posts. Default `plan`. */
  name?: string;
  extras?: Extras;
  /** The plan names' level, 2 to 6 (default 3). The extras heading uses the same level. */
  headingLevel?: 2 | 3 | 4 | 5 | 6;
  /** Attributes put on each card's wrapper and on the extras wrapper, for example a reveal marker. */
  itemAttrs?: Record<string, string | undefined>;
  /** The extras row centred under the cards (default) or at the start. */
  align?: "center" | "start";
  /** Only where React runs. */
  onModelValueChange?: (plan: string) => void;
  /** Only where React runs: once at the start, then on every change. */
  onPick?: (pick: PlanPick) => void;
}

export function PlanPicker({
  plans, label, modelValue, name = "plan", extras, headingLevel = 3, itemAttrs = {}, align = "center", onModelValueChange, onPick,
}: PlanPickerProps) {
  const uid = useId();
  const idOf = (i: number, part: string) => `${uid}-${i}-${part}`;
  const featured = plans.find((p) => p.featured)?.name ?? "";
  const current = modelValue ?? featured;
  const Heading = `h${headingLevel}` as "h3";
  const group = useRef<HTMLDivElement>(null);
  const byVisitor = useRef(false);

  const report = (changedNow: boolean) => {
    if (!group.current) return;
    const pick = readPick(group.current, name, featured, byVisitor.current, changedNow);
    byVisitor.current = pick.byVisitor;
    onPick?.(pick);
    if (changedNow) onModelValueChange?.(pick.plan);
  };

  // A host that sets `modelValue` moves the check.
  useEffect(() => {
    if (modelValue === undefined) return;
    group.current?.querySelectorAll<HTMLInputElement>("input[type=radio]").forEach((r) => { r.checked = r.value === modelValue; });
  }, [modelValue]);
  useEffect(() => {
    // A card picked before React started counts as the visitor's.
    report(false);
    // Once, at the start.
  }, []);

  return (
    <div className={align === "start" ? "gw-plan gw-plan-start" : "gw-plan"}>
      <div ref={group} className="gw-plan-plans" role="radiogroup" aria-label={label} onChange={() => report(true)}>
        {plans.map((plan, i) => (
          <div key={plan.name} className="gw-plan-item" {...itemAttrs}>
            <input
              id={idOf(i, "in")}
              type="radio"
              name={name}
              value={plan.name}
              defaultChecked={plan.name === current}
              className="gw-plan-input"
              aria-labelledby={idOf(i, "name")}
              aria-describedby={`${idOf(i, "price")} ${idOf(i, "features")}`}
            />
            <article className="gw-plan-card">
              {plan.featuredNote ? <p className="gw-plan-note">{plan.featuredNote}</p> : null}
              <Heading id={idOf(i, "name")} className="gw-plan-name">{plan.name}</Heading>
              <p id={idOf(i, "price")} className="gw-plan-price">{plan.price}</p>
              <ul id={idOf(i, "features")} className="gw-plan-features">
                {plan.features.map((f) => <li key={f}>{f}</li>)}
              </ul>
              <label htmlFor={idOf(i, "in")} className="gw-plan-hit" aria-hidden="true" />
            </article>
          </div>
        ))}
      </div>

      {extras?.items?.length ? (
        <div className="gw-plan-extras-wrap" {...itemAttrs}>
          <details className="gw-plan-extras">
            <summary className="gw-plan-summary">
              {extras.heading ? <Heading id={`${uid}-extras`} className="gw-plan-ex-heading">{extras.heading}</Heading> : null}
              {extras.teaser ? <span className="gw-plan-ex-teaser">{extras.teaser}</span> : null}
              {extras.fromPrice ? <span className="gw-plan-ex-from">{extras.fromPrice}</span> : null}
              <span className="gw-plan-ex-cue">
                {extras.openLabel ? <span className="gw-plan-ex-open">{extras.openLabel}</span> : null}
                {extras.closeLabel ? <span className="gw-plan-ex-close">{extras.closeLabel}</span> : null}
                <span className="gw-plan-icon" aria-hidden="true" />
              </span>
            </summary>
            <div className="gw-plan-ex-body">
              {extras.body ? <p className="gw-plan-ex-intro">{extras.body}</p> : null}
              <ul className="gw-plan-ex-list" aria-labelledby={extras.heading ? `${uid}-extras` : undefined}>
                {extras.items.map((item) => (
                  <li key={item.name} className="gw-plan-ex-item">
                    <p className="gw-plan-ex-name">{item.name}</p>
                    <p className="gw-plan-ex-price">{item.price}</p>
                    {item.body ? <p className="gw-plan-ex-line">{item.body}</p> : null}
                  </li>
                ))}
              </ul>
            </div>
          </details>
        </div>
      ) : null}
    </div>
  );
}
