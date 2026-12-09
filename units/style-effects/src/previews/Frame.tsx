import type { CSSProperties, ReactNode } from "react";
import { styleById } from "../catalogue";
import type { PreviewProps } from "../types";
import "./previews.css";

/** The choices as the recipe's custom properties: --se-<id>-<choiceId>, a range with its unit. Missing values take the default. */
export function choiceVars(id: string, values: Readonly<Record<string, string>>): CSSProperties {
  const vars: Record<string, string> = {};
  for (const c of styleById(id)?.choices ?? []) {
    const v = values[c.id] ?? c.default;
    vars[`--se-${id}-${c.id}`] = c.kind === "range" ? `${v}${c.unit}` : v;
  }
  return vars as CSSProperties;
}

export interface FrameProps extends PreviewProps {
  id: string;
  children: ReactNode;
}

/** The shared preview frame: a 16:10 box, rounded, clipped, with a neutral scene background drawn from the style tokens. */
export function Frame({ id, values, reducedMotion, children }: FrameProps) {
  return (
    <div className={reducedMotion ? "se-preview se-preview--still" : "se-preview"} data-style-id={id} style={choiceVars(id, values)}>
      {children}
    </div>
  );
}
