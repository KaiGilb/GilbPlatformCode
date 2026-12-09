import type { CSSProperties, ReactElement, ReactNode } from "react";
import type { PreviewMap, PreviewProps } from "../types";
import { Frame } from "./Frame";
import "./previews-backgrounds.css";
import "../recipes/diagonal-stripes/style.css";
import "../recipes/masked-grid-fade/style.css";
import "../recipes/blob-float/style.css";
import "../recipes/sunburst-rays/style.css";
import "../recipes/wavy-divider/style.css";

/** One full-frame scene. The recipe class goes on the scene itself, as an app would put it on a block. */
function Scene({ cls, children, style }: { cls: string; children: ReactNode; style?: CSSProperties }) {
  return (
    <div className={`se-pv-scene se-pv-bg-scene ${cls}`} style={style}>
      {children}
    </div>
  );
}

function diagonalStripes(p: PreviewProps): ReactElement {
  return (
    <Frame id="diagonal-stripes" {...p}>
      <Scene cls="se-diagonal-stripes">
        <div className="se-pv-bg-label">
          <span className="se-pv-eyebrow">Draft</span>
          <h3 className="se-pv-title">Plan your week</h3>
          <p className="se-pv-text">Not saved yet.</p>
        </div>
      </Scene>
    </Frame>
  );
}

function maskedGridFade(p: PreviewProps): ReactElement {
  return (
    <Frame id="masked-grid-fade" {...p}>
      <Scene cls="se-masked-grid-fade">
        <div className="se-pv-bg-label">
          <span className="se-pv-eyebrow">This week</span>
          <h3 className="se-pv-title">Plan your week</h3>
          <button type="button" className="se-pv-button">
            Add task
          </button>
        </div>
      </Scene>
    </Frame>
  );
}

function blobFloat(p: PreviewProps): ReactElement {
  return (
    <Frame id="blob-float" {...p}>
      <Scene cls="se-blob-float">
        <div className="se-pv-bg-label">
          <span className="se-pv-eyebrow">Welcome back</span>
          <h3 className="se-pv-title">Sign in</h3>
          <button type="button" className="se-pv-button">
            Continue
          </button>
        </div>
      </Scene>
    </Frame>
  );
}

function sunburstRays(p: PreviewProps): ReactElement {
  return (
    <Frame id="sunburst-rays" {...p}>
      <Scene cls="se-sunburst-rays">
        <div className="se-pv-bg-label">
          <span className="se-pv-eyebrow">New</span>
          <h3 className="se-pv-title">You won!</h3>
          <button type="button" className="se-pv-button">
            Claim
          </button>
        </div>
      </Scene>
    </Frame>
  );
}

function wavyDivider(p: PreviewProps): ReactElement {
  return (
    <Frame id="wavy-divider" {...p}>
      <div className="se-pv-scene se-pv-bg-bands">
        <div className="se-wavy-divider se-pv-bg-band-top" style={{ "--se-wavy-divider-fill": "var(--paper, #ffffff)" } as CSSProperties}>
          <span className="se-pv-eyebrow">This week</span>
          <h3 className="se-pv-title">Plan your week</h3>
        </div>
        <div className="se-pv-bg-band-bottom">
          <p className="se-pv-text">Pick a day, add a task and see it here.</p>
        </div>
      </div>
    </Frame>
  );
}

export const previews: PreviewMap = {
  "diagonal-stripes": diagonalStripes,
  "masked-grid-fade": maskedGridFade,
  "blob-float": blobFloat,
  "sunburst-rays": sunburstRays,
  "wavy-divider": wavyDivider,
};
