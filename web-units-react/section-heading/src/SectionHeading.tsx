/**
 * A section's heading: an optional pill label, a headline of one or two lines (the second starts muted and
 * brightens as it scrolls into place) and a supporting paragraph offset to the right. The brightening is CSS,
 * so a built page needs no script; without it the heading is the still two-tone look.
 */
import type { ElementType } from "react";
import "./heading.css";

export interface SectionHeadingProps {
  /** Headline line 1, bright. */
  line1: string;
  /** Headline line 2, muted and then brightened. Empty gives a one-line headline. */
  line2?: string;
  /** The small label above. Empty draws none. */
  pill?: string;
  /** The paragraph. Empty draws none. */
  body?: string;
  /** The headline's level. Default 2. */
  headingLevel?: 2 | 3 | 4 | 5 | 6;
  /** Unset: label and headline at the start, the paragraph offset right from 768 px. */
  align?: "center" | "start";
  /** Attributes put on the label, the headline and the paragraph. */
  blockAttrs?: Record<string, string | undefined>;
}

export function SectionHeading({
  line1,
  line2 = "",
  pill = "",
  body = "",
  headingLevel = 2,
  align,
  blockAttrs = {},
}: SectionHeadingProps) {
  const Heading = `h${headingLevel}` as ElementType;
  return (
    <div className={align ? `gw-heading gw-heading-align-${align}` : "gw-heading"}>
      {pill ? (
        <span {...blockAttrs} className="gw-heading-pill">
          <span className="gw-heading-dot" aria-hidden="true" />
          {pill}
        </span>
      ) : null}
      <Heading {...blockAttrs} className="gw-heading-title">
        <span className="gw-heading-line">{line1}</span>
        {line2 ? (
          <>
            {/* The space keeps the two lines apart where the styles are not applied. */}{" "}
            <span className="gw-heading-line gw-heading-second">{line2}</span>
          </>
        ) : null}
      </Heading>
      {body ? (
        <p {...blockAttrs} className="gw-heading-body">
          {body}
        </p>
      ) : null}
    </div>
  );
}
