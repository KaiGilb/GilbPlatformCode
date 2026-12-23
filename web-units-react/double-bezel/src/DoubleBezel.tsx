/**
 * A two-shell mount for a picture, a screenshot or a device frame: a tinted outer face with a hairline ring,
 * and an inner window that clips what is inside. A device-frame browser window inside drops its own corner,
 * border and shadow. Static paint, so a built page needs no script.
 */
import type { CSSProperties } from "react";
import type { DoubleBezelProps } from "./types";
import "./double-bezel.css";

export function DoubleBezel({ tint = "", tintAlpha = 0.16, onDark = false, children }: DoubleBezelProps) {
  const style = { "--gw-bezel-tint": tint || "transparent", "--gw-bezel-tint-a": String(tintAlpha) } as CSSProperties;
  return (
    <div className={onDark ? "gw-bezel gw-bezel-dark" : "gw-bezel"} style={style}>
      <div className="gw-bezel-core">{children}</div>
    </div>
  );
}
