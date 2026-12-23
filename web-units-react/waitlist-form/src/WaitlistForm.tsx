/**
 * A waiting-list form. Only a field marked required (email, in the default list) is required; every other
 * label ends with the muted optional word. Choice questions are radio groups. A collection notice, when
 * passed, sits above the button and is not a checkbox: its words go in the body as `notice`.
 *
 * It is a real form that posts with scripts off; `enhance.ts` makes it check and send in place. This
 * component only draws the form and, where React runs, calls that same script on it.
 */
import { useEffect, useId, useRef, type CSSProperties, type ElementType, type ReactNode } from "react";
import { enhanceWaitlistForm } from "./enhance";
import { defaultWaitlistFields, DEFAULT_WAITLIST_LABELS, type WaitlistField, type WaitlistLabels, type WaitlistNotice } from "./types";
import "./waitlist-form.css";

export const DEFAULT_TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export interface WaitlistFormProps {
  fields?: WaitlistField[];
  /** Where the answers are sent. Default `/api/waitlist`. */
  actionUrl?: string;
  /** Where a post without script goes. Empty (the default): the same address as `actionUrl`. */
  noScriptAction?: string;
  turnstileSiteKey?: string;
  turnstileScriptUrl?: string;
  page?: string;
  labels?: Partial<WaitlistLabels>;
  notice?: WaitlistNotice | null;
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  /** The trap field for robots. Default `website`; `null` draws none. */
  honeypot?: { name: string; label: string } | null;
  /** Replaces the default sender (only where React runs): a truthy answer is sent. */
  send?: (body: Record<string, string>) => Promise<unknown>;
  tokenWaitMs?: number;
  /** The form's max width, a CSS length. `"none"` removes the cap. */
  maxWidth?: string;
  /** Replaces the thank-you block. Put a heading in it: that is where focus goes. */
  sentContent?: ReactNode;
  /** Only where React runs. */
  onSent?: (body: Record<string, string>) => void;
  onFailed?: (error: unknown) => void;
  /** The thank-you heading's level. Default 2. */
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
}

/** A name or value as an id part: everything but a letter or digit becomes `_<hex>_`. */
const idPart = (value: string) => value.replace(/[^A-Za-z0-9]/g, (c) => `_${(c.codePointAt(0) ?? 0).toString(16)}_`);

export function WaitlistForm({
  fields = defaultWaitlistFields,
  actionUrl = "/api/waitlist",
  noScriptAction = "",
  turnstileSiteKey = "",
  turnstileScriptUrl = DEFAULT_TURNSTILE_SCRIPT_URL,
  page = "",
  labels,
  notice = null,
  linkComponent = "a",
  honeypot = { name: "website", label: "Website" },
  send,
  tokenWaitMs = 8000,
  maxWidth = "40rem",
  sentContent,
  onSent,
  onFailed,
  headingLevel = 2,
}: WaitlistFormProps) {
  const words = { ...DEFAULT_WAITLIST_LABELS, ...labels };
  // useId gives the same ids on the server and in the browser, and different ones for each form on a page.
  const uid = useId();
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef({ send, onSent, onFailed });
  latest.current = { send, onSent, onFailed };
  const hasSend = Boolean(send);
  useEffect(
    () =>
      root.current
        ? enhanceWaitlistForm(root.current, {
            send: hasSend ? (body) => latest.current.send!(body) : undefined,
            onSent: (body) => latest.current.onSent?.(body),
            onFailed: (error) => latest.current.onFailed?.(error),
          })
        : undefined,
    [hasSend, turnstileSiteKey],
  );

  const fieldId = (name: string) => `${uid}-field-${idPart(name)}`;
  const Heading = `h${headingLevel}` as "h2";
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const linked = Boolean(notice?.linkHref && notice.linkLabel);
  // What is stored is what was shown.
  const shown = notice ? `${notice.text}${linked ? ` ${notice.linkLabel}` : ""}${notice.after ?? ""}` : "";
  const taken = new Set(fields.map((f) => f.name));
  const trap = honeypot && !taken.has(honeypot.name) && !["page", "notice", "turnstileToken"].includes(honeypot.name) ? honeypot : null;
  const opt = (required?: boolean) => (required ? null : <span className="gw-wait-opt">{` ${words.optional}`}</span>);

  return (
    <div
      ref={root}
      className="gw-wait"
      style={{ "--gw-wait-max": maxWidth || "none" } as CSSProperties}
      data-enhance="waitlist-form"
      data-url={actionUrl}
      data-submit={words.submit}
      data-sending={words.sending}
      data-failed={words.failed}
      data-required={words.required}
      data-invalid-email={words.invalidEmail}
      data-too-long={words.tooLong}
      data-token-wait={tokenWaitMs}
    >
      <form className="gw-wait-form" method="post" action={noScriptAction || actionUrl}>
        {fields.map((field) => {
          const id = fieldId(field.name);
          if (field.kind === "choice") {
            const pills = field.look === "pills";
            return (
              <div key={field.name} className="gw-wait-row">
                <fieldset id={id} className="gw-wait-choice-group">
                  <legend className="gw-wait-legend">
                    {field.label}
                    {opt(field.required)}
                  </legend>
                  <div className={`gw-wait-options ${pills ? "gw-wait-options-pills" : `gw-wait-options-tiles${field.columns === 2 ? " gw-wait-options-two" : ""}`}`}>
                    {field.options.map((option) => (
                      <label key={option.value} className="gw-wait-option">
                        <input
                          id={`${uid}-option-${idPart(field.name)}-${idPart(option.value)}`}
                          className="gw-wait-choice"
                          type="radio"
                          name={field.name}
                          value={option.value}
                          defaultChecked={field.defaultValue === option.value}
                          required={field.required === true}
                        />
                        {pills ? (
                          <span className="gw-wait-pill">{option.label}</span>
                        ) : (
                          <span className="gw-wait-tile">
                            <span className="gw-wait-dot" aria-hidden="true" />
                            <span className="gw-wait-option-text">
                              <span className="gw-wait-option-label">{option.label}</span>
                              {option.help ? <span className="gw-wait-option-help">{option.help}</span> : null}
                            </span>
                          </span>
                        )}
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
            );
          }
          const help = field.help ? `${uid}-help-${idPart(field.name)}` : undefined;
          const shared = {
            id,
            name: field.name,
            placeholder: field.placeholder || undefined,
            required: field.required === true,
            maxLength: field.maxLength,
            "aria-describedby": help,
          };
          return (
            <div key={field.name} className="gw-wait-row">
              <label className="gw-wait-label" htmlFor={id}>
                {field.label}
                {opt(field.required)}
              </label>
              {field.help ? <p id={help} className="gw-wait-help">{field.help}</p> : null}
              {field.kind === "textarea" ? (
                <textarea {...shared} className="gw-wait-field gw-wait-area" rows={field.rows || 4} />
              ) : (
                <input
                  {...shared}
                  className="gw-wait-field"
                  type={field.kind}
                  autoComplete={field.autocomplete}
                  autoCapitalize={field.kind === "email" ? "none" : undefined}
                  spellCheck={field.kind === "email" ? false : undefined}
                />
              )}
            </div>
          );
        })}

        {/* Sent by the script and by a plain post alike. */}
        {taken.has("page") ? null : <input type="hidden" name="page" value={page} />}
        {shown && !taken.has("notice") ? <input type="hidden" name="notice" value={shown} /> : null}
        {trap ? (
          <div className="gw-wait-trap" aria-hidden="true">
            <label htmlFor={`${uid}-trap`}>{trap.label}</label>
            <input id={`${uid}-trap`} name={trap.name} type="text" tabIndex={-1} autoComplete="off" />
          </div>
        ) : null}

        {/* Turnstile draws its widget here after its script has loaded. No key: no box and no script. */}
        {turnstileSiteKey ? <div className="gw-wait-turnstile" data-sitekey={turnstileSiteKey} data-script={turnstileScriptUrl} /> : null}

        <div className="gw-wait-actions">
          {notice ? (
            <p className="gw-wait-notice">
              {notice.text}
              {linked ? (
                <>
                  {" "}
                  <Link {...(linkComponent === "a" ? { href: notice.linkHref } : { to: notice.linkHref })}>{notice.linkLabel}</Link>
                </>
              ) : null}
              {notice.after ?? ""}
            </p>
          ) : null}
          {/* In the form from the start, so a screen reader hears the answer. Empty, it takes no height. */}
          <div className="gw-wait-live" role="status" aria-live="polite" />
          <button className="gw-wait-button" type="submit">{words.submit}</button>
        </div>
      </form>

      <div className="gw-wait-sent" tabIndex={-1} hidden>
        {sentContent ?? (
          <>
            <Heading className="gw-wait-sent-heading" tabIndex={-1}>{words.sentHeading}</Heading>
            <p className="gw-wait-sent-body">{words.sentBody}</p>
          </>
        )}
      </div>
    </div>
  );
}
