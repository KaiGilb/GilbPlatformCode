/**
 * Scenes side by side: each a tall rounded panel with one large picture that melts into the ground, a
 * headline and a short text. The row is a native sideways scroller with snap points, so it works with no
 * script; the script (enhance.ts) adds only the arrows, the marked dot and the keys. Nothing moves by itself.
 */
import { useEffect, useId, useRef, type CSSProperties, type ElementType, type ReactNode } from "react";
import { enhanceSceneSlides } from "./enhance";
import "./scene-slides.css";

export interface Scene {
  /** The headline. Two strings are drawn as two lines, the second in the accent. */
  title: string | [string, string];
  text?: string;
  eyebrow?: string;
  /** A link under the text; drawn only with both. */
  linkLabel?: string;
  linkTo?: string;
  image?: string;
  /** Default "" (decoration): say what the picture shows when it carries meaning. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture, drawn instead of `image`. */
  picture?: ReactNode;
  /** `dark` (default): a near-black ground. `light`: a quiet ground of the site's own colors. */
  tone?: "dark" | "light";
  /** A color for the soft light behind the picture. Default the site's accent. */
  glow?: string;
  /** `cover` (default) fills the picture's half; `contain` shows all of a cut-out. */
  fit?: "cover" | "contain";
  /** CSS object-position of the picture. */
  focus?: string;
}

export interface SceneSlidesProps {
  scenes: Scene[];
  /** The accessible name of the row. Default "Highlights". */
  label?: string;
  /** The level of the scene headlines. Default 2. */
  headingLevel?: 2 | 3 | 4;
  /** The first scene's picture loads at once. Set it when this is the first scene on the page. */
  priority?: boolean;
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  previousLabel?: string;
  nextLabel?: string;
}

const lines = (title: Scene["title"]) => (Array.isArray(title) ? title : [title]);

export function SceneSlides({
  scenes,
  label = "Highlights",
  headingLevel = 2,
  priority = false,
  linkComponent = "a",
  previousLabel = "Previous",
  nextLabel = "Next",
}: SceneSlidesProps) {
  const Title = `h${headingLevel}` as ElementType;
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const id = `gw-slides-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const root = useRef<HTMLElement>(null);
  const many = scenes.length > 1;
  useEffect(() => (root.current ? enhanceSceneSlides(root.current) : undefined), [scenes.length]);

  return (
    <section ref={root} className={many ? "gw-slides" : "gw-slides gw-slides-one"} aria-label={label} data-enhance="scene-slides">
      <div className="gw-slides-track" tabIndex={many ? 0 : undefined} role="group" aria-label={label}>
        {scenes.map((scene, i) => {
          const words = lines(scene.title);
          const eager = priority && i === 0;
          return (
            <article
              key={i}
              id={`${id}-${i + 1}`}
              className={`gw-slides-scene gw-slides-${scene.tone ?? "dark"}${scene.fit === "contain" ? " gw-slides-contain" : ""}`}
              aria-labelledby={`${id}-t${i + 1}`}
              style={
                scene.glow || scene.focus
                  ? ({ "--gw-slides-glow": scene.glow, "--gw-slides-focus": scene.focus } as CSSProperties)
                  : undefined
              }
            >
              <div className="gw-slides-inner">
                <div className="gw-slides-media">
                  {scene.picture ??
                    (scene.image ? (
                      <img
                        src={scene.image}
                        alt={scene.imageAlt ?? ""}
                        width={scene.imageWidth}
                        height={scene.imageHeight}
                        loading={eager ? "eager" : "lazy"}
                        fetchPriority={eager ? "high" : undefined}
                        decoding="async"
                      />
                    ) : null)}
                </div>
                <div className="gw-slides-words">
                  {scene.eyebrow ? <p className="gw-slides-eyebrow">{scene.eyebrow}</p> : null}
                  <Title className="gw-slides-title" id={`${id}-t${i + 1}`}>
                    <span>{words[0]}</span>
                    {words[1] ? (
                      <>
                        {" "}
                        <span className="gw-slides-second">{words[1]}</span>
                      </>
                    ) : null}
                  </Title>
                  {scene.text ? <p className="gw-slides-text">{scene.text}</p> : null}
                  {scene.linkLabel && scene.linkTo ? (
                    <Link {...(linkComponent === "a" ? { href: scene.linkTo } : { to: scene.linkTo })} className="gw-slides-link">
                      {scene.linkLabel}
                    </Link>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}
      </div>
      {many ? (
        <div className="gw-slides-controls">
          {/* The arrows do nothing without the script, so the script shows them. */}
          <button type="button" className="gw-slides-arrow" data-step="-1" aria-label={previousLabel} hidden />
          <div className="gw-slides-dots">
            {scenes.map((scene, i) => (
              <a key={i} className="gw-slides-dot" href={`#${id}-${i + 1}`} aria-label={`${i + 1}. ${lines(scene.title).join(" ")}`} />
            ))}
          </div>
          <button type="button" className="gw-slides-arrow" data-step="1" aria-label={nextLabel} hidden />
        </div>
      ) : null}
    </section>
  );
}
