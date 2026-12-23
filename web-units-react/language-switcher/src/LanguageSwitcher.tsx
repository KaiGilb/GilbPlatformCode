/**
 * A language switcher: a button with the current language's name opens a short list of plain links to the other
 * languages. A native <details>, so it works with no script; the plain script in `./enhance` adds closing with
 * Escape or a press outside, and this component calls it in one effect. No React state.
 */
import { useEffect, useRef, type ElementType, type ReactNode } from "react";
import { enhanceLanguageSwitcher } from "./enhance";
import { Flag } from "./flags";
import type { LanguageOption } from "./types";
import "./language-switcher.css";

export interface LanguageSwitcherProps {
  languages: LanguageOption[];
  /** The code of the language the page is in now. */
  current: string;
  /** The address of this page in another language. Default `/<code>/`, that language's front page. */
  hrefFor?: (code: string) => string;
  /** A language was chosen. Only where React runs. Given without `hrefFor`, the items are buttons. */
  onSelect?: (code: string) => void;
  /** The button's name for screen readers; `{name}` is replaced by the current language's name. */
  buttonLabel?: string;
  /** The list's name for screen readers. */
  listLabel?: string;
  /** Which side of the button the list lines up with. */
  placement?: "end" | "start";
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  /** The site's own picture for a language, instead of the built-in flag. */
  renderFlag?: (language: LanguageOption) => ReactNode;
}

export function LanguageSwitcher({
  languages,
  current,
  hrefFor,
  onSelect,
  buttonLabel = "Language: {name}. Change language",
  listLabel = "Languages",
  placement = "end",
  linkComponent = "a",
  renderFlag = (l) => <Flag flag={l.flag} />,
}: LanguageSwitcherProps) {
  const root = useRef<HTMLDivElement>(null);
  const now = languages.find((l) => l.code === current) ?? languages[0];
  useEffect(() => (root.current ? enhanceLanguageSwitcher(root.current) : undefined), [!now]);
  // A change of language in a web app closes the list.
  useEffect(() => {
    root.current?.querySelector("details")?.removeAttribute("open");
  }, [now?.code]);
  if (!now) return null;

  const Route = linkComponent;
  const href = hrefFor ?? (onSelect ? undefined : (code: string) => `/${code}/`);
  return (
    <div ref={root} className="gw-lang" data-enhance="language-switcher">
      <details className="gw-lang-details">
        {/* A function replacer, so $& and friends in a language's name are kept as typed. */}
        <summary className="gw-lang-button" aria-label={buttonLabel.replace("{name}", () => now.name)}>
          {renderFlag(now)}
          <span className="gw-lang-name" lang={now.code}>{now.name}</span>
          <svg className="gw-lang-caret" width="10" height="10" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" focusable="false">
            <path d="M5.5 7.5 10 12l4.5-4.5z" />
          </svg>
        </summary>
        <ul className={`gw-lang-list gw-lang-${placement}`} aria-label={listLabel}>
          {languages.filter((l) => l.code !== now.code).map((l) => {
            const inside = (
              <>
                {renderFlag(l)}
                <span>{l.name}</span>
              </>
            );
            const select = onSelect ? () => onSelect(l.code) : undefined;
            return (
              <li key={l.code}>
                {href ? (
                  <Route className="gw-lang-item" {...(linkComponent === "a" ? { href: href(l.code) } : { to: href(l.code) })} lang={l.code} hrefLang={l.code} onClick={select}>
                    {inside}
                  </Route>
                ) : (
                  <button type="button" className="gw-lang-item" lang={l.code} onClick={select}>{inside}</button>
                )}
              </li>
            );
          })}
        </ul>
      </details>
    </div>
  );
}
