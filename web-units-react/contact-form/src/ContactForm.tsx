/**
 * A contact form: labelled Name, Email and Message fields and a send button. It is a real form that
 * posts to `actionUrl`, so it sends with scripts off; `enhance.ts` makes it send in place. This
 * component only draws the form and, where React runs, calls that same script on it.
 */
import { useEffect, useId, useRef } from "react";
import { enhanceContactForm } from "./enhance";
import { DEFAULT_CONTACT_LABELS, type ContactLabels, type ContactMessage } from "./labels";
import "./contact-form.css";

export interface ContactFormProps {
  /** Where the message is posted. Default `/api/contact`. */
  actionUrl?: string;
  /** With it, the Cloudflare Turnstile widget's placeholder is drawn and its token sent. */
  turnstileSiteKey?: string;
  labels?: Partial<ContactLabels>;
  /** Replaces the default sender (only where React runs): resolves with the answer, throws on failure. */
  send?: (body: ContactMessage) => Promise<unknown>;
  showCompany?: boolean;
  requireName?: boolean;
  requireMessage?: boolean;
  /** Name and Email only, a full-width button and a compact Turnstile widget. */
  compact?: boolean;
  /** `lg`: larger labels, and fields and button at least 44 px high. Default `md`. */
  size?: "md" | "lg";
  /** The form fills the width it is given instead of stopping at 32rem. */
  fullWidth?: boolean;
}

export function ContactForm({
  actionUrl = "/api/contact",
  turnstileSiteKey,
  labels,
  send,
  showCompany = false,
  requireName = true,
  requireMessage = true,
  compact = false,
  size = "md",
  fullWidth = false,
}: ContactFormProps) {
  const words = { ...DEFAULT_CONTACT_LABELS, ...labels };
  // useId gives the same ids on the server and in the browser, and different ones for each form on a page.
  const id = useId();
  const ids = { name: `cf-name-${id}`, email: `cf-email-${id}`, message: `cf-message-${id}`, company: `cf-company-${id}` };
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => (form.current ? enhanceContactForm(form.current, { send }) : undefined), [send]);

  const classes = [
    "gw-contact",
    compact && "gw-contact-compact",
    size === "lg" && "gw-contact-size-lg",
    fullWidth && "gw-contact-full",
  ].filter(Boolean).join(" ");

  return (
    <form
      ref={form}
      className={classes}
      method="post"
      action={actionUrl}
      data-enhance="contact-form"
      data-send={words.send}
      data-sending={words.sending}
      data-sent={words.sent}
      data-failed={words.failed}
    >
      <div>
        <label className="gw-contact-label" htmlFor={ids.name}>
          {requireName ? words.name : `${words.name} `}
          {requireName ? null : <span className="gw-contact-opt">{words.optional}</span>}
        </label>
        <input id={ids.name} name="name" className="gw-contact-field" required={requireName} autoComplete="name" />
      </div>
      {showCompany && !compact ? (
        <div>
          <label className="gw-contact-label" htmlFor={ids.company}>
            {`${words.company} `}
            <span className="gw-contact-opt">{words.optional}</span>
          </label>
          <input id={ids.company} name="company" className="gw-contact-field" autoComplete="organization" />
        </div>
      ) : null}
      <div>
        <label className="gw-contact-label" htmlFor={ids.email}>{words.email}</label>
        <input id={ids.email} name="email" className="gw-contact-field" type="email" required autoComplete="email" />
      </div>
      {compact ? null : (
        <div>
          <label className="gw-contact-label" htmlFor={ids.message}>
            {requireMessage ? words.message : `${words.message} `}
            {requireMessage ? null : <span className="gw-contact-opt">{words.optional}</span>}
          </label>
          <textarea id={ids.message} name="message" className="gw-contact-field gw-contact-message" rows={5} required={requireMessage} />
        </div>
      )}

      {/* The Cloudflare Turnstile widget's placeholder. Turnstile's script draws it; the server verifies. */}
      {turnstileSiteKey ? (
        <div className="cf-turnstile" data-sitekey={turnstileSiteKey} data-size={compact ? "compact" : undefined} />
      ) : null}

      <button className="gw-contact-button" type="submit">{words.send}</button>

      {/* A trap for robots: people never see or reach it; the server refuses a message that fills it. */}
      <div className="gw-contact-trap" aria-hidden="true">
        <input name="website" tabIndex={-1} autoComplete="off" />
      </div>

      {/* The live region is in the form from the start, so a screen reader hears the answer when the
          script writes it there. Empty, it takes no space. */}
      <div className="gw-contact-status" role="status" aria-live="polite" />
    </form>
  );
}
