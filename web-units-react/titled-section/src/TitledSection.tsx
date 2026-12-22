/**
 * A section band: an optional ornament, a heading, a short rule, then whatever the site puts in it. A plain
 * function with no state and no effect, so a built page needs no script.
 */
import { useId, type CSSProperties } from "react";
import type { TitledSectionProps } from "./types";
import "./titled-section.css";

export function TitledSection({
  title, headingLevel: Heading = "h2", tone = "bg", padding = "lg", ornamentSrc = "", ornamentWidth = 25,
  ornamentHeight = 29, rule = true, align = "center", maxWidth = "1140px", id, children,
}: TitledSectionProps) {
  const autoId = useId();
  const headingId = id ? `${id}-title` : autoId;
  const classes = [
    "gw-titled",
    tone === "alt" && "gw-titled-alt",
    padding === "sm" && "gw-titled-sm",
    align === "start" && "gw-titled-start",
  ].filter(Boolean).join(" ");
  // An empty `children` (false, null) draws no body, so a title-only band has no empty margin under it.
  const hasBody = children !== undefined && children !== null && typeof children !== "boolean";
  return (
    <section id={id || undefined} className={classes} aria-labelledby={headingId}>
      <div className="gw-titled-inner" style={{ "--gw-titled-max": maxWidth } as CSSProperties}>
        <div className="gw-titled-head">
          {ornamentSrc ? (
            <img className="gw-titled-ornament" src={ornamentSrc} alt="" aria-hidden="true" width={ornamentWidth} height={ornamentHeight}
              loading="lazy" style={{ "--gw-titled-ornament": `${ornamentWidth}px` } as CSSProperties} />
          ) : null}
          <Heading id={headingId} className="gw-titled-title">{title}</Heading>
          {rule ? <div className="gw-titled-rule" aria-hidden="true" /> : null}
        </div>
        {hasBody ? <div className="gw-titled-body">{children}</div> : null}
      </div>
    </section>
  );
}
