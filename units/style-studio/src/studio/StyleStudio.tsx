import { useId, useRef, type KeyboardEvent } from "react";
import "./studio.css";
import type { StudioSectionId } from "./sections";
import { useStudioCore, type StyleStudioProps } from "./useStyleStudio";

export type { StyleStudioProps };

const TABS: readonly { id: StudioSectionId; label: string }[] = [
  { id: "palettes", label: "Palettes" },
  { id: "seed", label: "One colour" },
  { id: "many", label: "Many colours" },
  { id: "website", label: "From website" },
  { id: "fonts", label: "Fonts" },
  { id: "buttons", label: "Buttons" },
  { id: "windows", label: "Windows" },
  { id: "logo", label: "Logo" },
  { id: "save", label: "Check & export" },
];

export function StyleStudio(props: StyleStudioProps) {
  const uid = useId();
  const { controller, renderSection, previewBar, previewBody, goSection } = useStudioCore(props);
  const { section, errors } = controller;
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const tab = TABS.findIndex((t) => t.id === section);

  const goTab = (i: number) => {
    const n = (i + TABS.length) % TABS.length;
    goSection(TABS[n]!.id);
    tabRefs.current[n]?.focus();
  };
  const onTabKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight") (e.preventDefault(), goTab(tab + 1));
    else if (e.key === "ArrowLeft") (e.preventDefault(), goTab(tab - 1));
    else if (e.key === "Home") (e.preventDefault(), goTab(0));
    else if (e.key === "End") (e.preventDefault(), goTab(TABS.length - 1));
  };

  const id = section;
  return (
    <div className="gs-studio">
      <div className="gs-layout">
        <div className="gs-controls">
          <div className="gs-tablist" role="tablist" aria-label="Style Studio sections" onKeyDown={onTabKey}>
            {TABS.map((t, i) => (
              <button
                key={t.id}
                ref={(el) => { tabRefs.current[i] = el; }}
                id={`${uid}-tab-${t.id}`}
                role="tab"
                type="button"
                aria-selected={tab === i}
                aria-controls={`${uid}-panel-${t.id}`}
                tabIndex={tab === i ? 0 : -1}
                onClick={() => goSection(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`${uid}-panel-${id}`} aria-labelledby={`${uid}-tab-${id}`}>
            {renderSection(id, { showSave: true })}
          </div>
          <div className="gs-live" style={{ padding: "0 14px 12px" }} aria-live="polite" data-testid="gs-errors">
            {errors.length ? (
              <ul>
                {errors.map((e, i) => <li key={i}>{e}</li>)}
              </ul>
            ) : null}
          </div>
        </div>
        <div className="gs-previewcol">
          {previewBar}
          {previewBody}
        </div>
      </div>
    </div>
  );
}
