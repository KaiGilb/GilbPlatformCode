import "./studio.css";
import { useEffect, useReducer, useRef, useState, type ReactElement, type ReactNode } from "react";
import { validateStyleSheet, type StyleSheet } from "@kaigilb/gilbplatformcode-style-runtime";
import type { Harmony } from "@kaigilb/gilbplatformcode-style-runtime";
import { loadFont } from "./fonts";
import { ModeButton } from "../ThemeToggle";
import { BACKGROUND_OPTIONS, contrastReport, currentPaper, defaultSheet, withBackground, type Mode } from "./model";
import { Preview } from "./Preview";
import { dataUrlToBlob } from "./logo";
import { saveStyle, type SavedIds, type StoreDeps } from "../save/styleStore";
import { studioSections, type StudioSection, type StudioSectionId } from "./sections";
import { ButtonsTab, FontsTab, LogoTab, ManyTab, PalettesTab, SaveTab, SeedTab, WebsiteTab, WindowsTab, type ExtractResult, type SaveStatus, type TabCtx } from "./tabs";

export interface StyleStudioProps {
  initial?: StyleSheet;
  /** Called only with a sheet that validateStyleSheet accepted. */
  onSave?: (sheet: StyleSheet) => void | Promise<void>;
  /** Supplied by the host (Batch 3). When absent the website tab shows "Not connected". */
  extractFromUrl?: (url: string) => Promise<ExtractResult>;
  /** Default true (Kai, 2026-11-11). Pass false to hide the Wada palettes. */
  includeWada?: boolean;
  appName?: string;
  /** When set, Save writes the style into the app's resource vault (see README) instead of calling onSave. */
  vault?: { vaultBase: string; vaultId: string; publicGrantee: string; auth: StoreDeps["auth"]; fetch?: typeof fetch; toFetchUrl?: (identityUrl: string) => string; toEntityUri?: (resourceUrl: string) => string };
  /** Ids from an earlier save, so Save updates the same records. */
  savedIds?: SavedIds;
  onSaved?: (ids: SavedIds) => void;
}

export interface UseStyleStudioOptions extends StyleStudioProps {
  /** Called after every accepted change (never with an invalid sheet). For drafts. */
  onChange?: (sheet: StyleSheet) => void;
  /** Starting section; default "palettes". */
  startSection?: StudioSectionId;
}

export interface StudioController {
  sheet: StyleSheet;
  sections: StudioSection[];
  section: StudioSectionId;
  /** Clears the peek, like a tab change in <StyleStudio>. */
  select: (id: StudioSectionId) => void;
  /** The chosen section's controls, scoped in <div className="gs-studio gs-studio--embedded">. */
  panel: ReactElement;
  /** The "Live preview" bar (background picker + light/dark) and the Preview, scoped the same way. */
  preview: ReactElement;
  errors: string[];
  /** valid, every contrast row passes, and not saving. */
  canSave: boolean;
  whyNoSave: string | null;
  saving: boolean;
  saveStatus: SaveStatus;
  saveMessage: string;
  save: () => Promise<void>;
}

type Action = { type: "replace"; sheet: StyleSheet };
const reducer = (_s: StyleSheet, a: Action): StyleSheet => a.sheet;

function initialSheet(initial?: StyleSheet): { sheet: StyleSheet; errors: string[] } {
  if (!initial) return { sheet: defaultSheet(), errors: [] };
  const r = validateStyleSheet(initial);
  return r.ok ? { sheet: r.value, errors: [] } : { sheet: defaultSheet(), errors: ["The starting style was not accepted, so the default is shown:", ...r.errors] };
}

/** The page background for the mode being previewed. Light options in light mode, dark options in dark mode; an imported paper shows as Custom. */
function BackgroundPicker({ sheet, mode, onPick }: { sheet: StyleSheet; mode: Mode; onPick: (hex: string) => void }) {
  const current = currentPaper(sheet, mode).toLowerCase();
  const options = BACKGROUND_OPTIONS[mode];
  const known = options.some((o) => o.hex.toLowerCase() === current);
  return (
    <label className="gs-bgpick" title="Page background">
      <span className="gs-bgpick__swatch" style={{ background: current }} aria-hidden="true" />
      <select aria-label="Background colour" value={known ? current : "custom"} onChange={(e) => e.target.value !== "custom" && onPick(e.target.value)}>
        {!known ? <option value="custom">Custom {current}</option> : null}
        {options.map((o) => <option key={o.id} value={o.hex}>{o.name}</option>)}
      </select>
    </label>
  );
}

/** Internal: everything <StyleStudio> and the public hook share. Not exported from index.ts. */
export function useStudioCore(opts: UseStyleStudioOptions) {
  const { initial, onSave, extractFromUrl, includeWada = true, appName = "Your app", vault, savedIds, onSaved, onChange, startSection = "palettes" } = opts;
  const start = useRef(initialSheet(initial)).current;
  const [sheet, dispatch] = useReducer(reducer, start.sheet);
  const [rejected, setRejected] = useState<string[]>(start.errors);
  const [section, setSection] = useState<StudioSectionId>(startSection === "website" && !extractFromUrl ? "palettes" : startSection);
  const [peek, setPeek] = useState<StyleSheet | null>(null);
  const [harmony, setHarmony] = useState<Harmony>("analogous");
  const [previewMode, setPreviewMode] = useState<Mode>(start.sheet.mode === "dark" ? "dark" : "light");
  const [ids, setIds] = useState<SavedIds | undefined>(savedIds);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [saveMsg, setSaveMsg] = useState("");
  const uploaded = useRef<Record<string, string>>({});

  // Derived each render. Nothing reaches state without passing validateStyleSheet first (see apply).
  const validation = validateStyleSheet(sheet);
  const errors = [...rejected, ...(validation.ok ? [] : validation.errors)];
  const allPass = contrastReport(sheet).every((r) => r.pass);
  const canSave = validation.ok && allPass && status !== "saving";
  const whyNoSave = !allPass ? "Every contrast check must pass first (see Check & export)." : !validation.ok ? (validation.errors[0] ?? "The style is not valid.") : null;

  // Bundled fonts are loaded lazily, only when a sheet uses them.
  const { sans, serif, mono } = sheet.fonts;
  useEffect(() => {
    void loadFont(sans);
    void loadFont(serif);
    void loadFont(mono);
  }, [sans, serif, mono]);

  // onChange: after every accepted change; the first render is skipped by remembering the sheet already seen.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const seen = useRef(sheet);
  useEffect(() => {
    if (seen.current === sheet) return;
    seen.current = sheet;
    onChangeRef.current?.(sheet);
  }, [sheet]);

  const apply: TabCtx["apply"] = (next) => {
    const r = validateStyleSheet(next);
    if (!r.ok) {
      setRejected(r.errors);
      return false;
    }
    setRejected([]);
    dispatch({ type: "replace", sheet: r.value });
    return true;
  };

  const save = async () => {
    const r = validateStyleSheet(sheet);
    if (!r.ok || !allPass) return;
    setStatus("saving");
    setSaveMsg("");
    try {
      if (vault) {
        const roles = [["primary", "logo", "logoPng"], ["mark", "logoMark", "logoMarkPng"], ["favicon", "favicon", "faviconPng"]] as const;
        const blobs: Partial<Record<"logoPng" | "logoMarkPng" | "faviconPng", Blob>> = {};
        let existing = ids ? { ...ids } : undefined;
        const nextUploaded: Record<string, string> = {};
        for (const [role, idKey, blobKey] of roles) {
          const url = r.value.logo?.[role];
          if (!url) {
            if (existing) delete existing[idKey];
          } else if (url.startsWith("data:") && uploaded.current[role] !== url) {
            const b = dataUrlToBlob(url);
            if (b) blobs[blobKey] = b;
            nextUploaded[role] = url;
          } else if (uploaded.current[role]) nextUploaded[role] = uploaded.current[role]!;
        }
        const saved = await saveStyle({ fetch: vault.fetch, auth: vault.auth, toFetchUrl: vault.toFetchUrl, toEntityUri: vault.toEntityUri }, { vaultBase: vault.vaultBase, vaultId: vault.vaultId, publicGrantee: vault.publicGrantee, sheet: r.value, existing, ...blobs });
        uploaded.current = nextUploaded;
        setIds(saved);
        onSaved?.(saved);
      } else await onSave?.(r.value);
      setStatus("saved");
    } catch (e) {
      setStatus("failed");
      if (vault && e instanceof Error) {
        setSaveMsg(e.message);
        const partial = (e as { ids?: Partial<SavedIds> }).ids;
        if (partial?.sheet && partial.palette && partial.brandKit) setIds(partial as SavedIds);
      }
    }
  };

  const ctx: TabCtx = {
    sheet,
    apply,
    showErrors: setRejected,
    setPeek,
    harmony,
    setHarmony,
    previewMode,
    includeWada,
    extractFromUrl,
    onSave,
    vault,
    ids,
    setIds,
    uploaded,
    onSaved,
    saveState: { save, canSave, status, saveMsg },
  };

  /** One section's controls. */
  const renderSection = (id: StudioSectionId, o: { showSave: boolean }): ReactNode => {
    switch (id) {
      case "palettes": return <PalettesTab ctx={ctx} />;
      case "seed": return <SeedTab ctx={ctx} />;
      case "many": return <ManyTab ctx={ctx} />;
      case "website": return <WebsiteTab ctx={ctx} />;
      case "fonts": return <FontsTab ctx={ctx} />;
      case "buttons": return <ButtonsTab ctx={ctx} />;
      case "windows": return <WindowsTab ctx={ctx} />;
      case "logo": return <LogoTab ctx={ctx} />;
      case "save": return <SaveTab ctx={ctx} showSave={o.showSave} />;
    }
  };

  const previewBar = (
    <div className="gs-previewbar">
      <strong>Live preview</strong>
      <div className="gs-previewbar__tools">
        <BackgroundPicker sheet={sheet} mode={previewMode} onPick={(hex) => apply(withBackground(sheet, previewMode, hex))} />
        <ModeButton mode={previewMode} onToggle={() => setPreviewMode((m) => (m === "dark" ? "light" : "dark"))} />
      </div>
    </div>
  );
  const previewBody = <Preview sheet={peek ?? sheet} mode={previewMode} harmony={harmony} appName={appName} />;

  /** Select any section, including "website" when there is no extractFromUrl (<StyleStudio> keeps that tab). */
  const goSection = (id: StudioSectionId) => {
    setPeek(null);
    setSection(id);
  };

  const sections = studioSections({ includeWada, website: !!extractFromUrl });
  const controller: StudioController = {
    sheet,
    sections,
    section,
    select: (id) => {
      if (id === "website" && !extractFromUrl) return;
      goSection(id);
    },
    panel: (
      <div className="gs-studio gs-studio--embedded">
        <div className="gs-embedded-panel" data-section={section}>{renderSection(section, { showSave: false })}</div>
        <div className="gs-live" style={{ padding: "0 12px 12px" }} aria-live="polite" data-testid="gs-errors">
          {errors.length ? (
            <ul>
              {errors.map((e, i) => <li key={i}>{e}</li>)}
            </ul>
          ) : null}
        </div>
      </div>
    ),
    preview: (
      <div className="gs-studio gs-studio--embedded">
        <div className="gs-previewcol gs-previewcol--embedded">
          {previewBar}
          {previewBody}
        </div>
      </div>
    ),
    errors,
    canSave,
    whyNoSave,
    saving: status === "saving",
    saveStatus: status,
    saveMessage: saveMsg,
    save,
  };
  return { controller, renderSection, previewBar, previewBody, goSection };
}

export function useStyleStudio(opts: UseStyleStudioOptions): StudioController {
  return useStudioCore(opts).controller;
}
