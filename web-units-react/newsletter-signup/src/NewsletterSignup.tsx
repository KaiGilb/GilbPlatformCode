/**
 * A newsletter signup band: one labelled email field and a button. It is a real form that posts to
 * `actionUrl`, so it sends with scripts off; `enhance.ts` makes it answer in place. This component only
 * draws the band and, where React runs, calls that same script on its form.
 */
import { useEffect, useId, useRef } from "react";
import { enhanceNewsletterSignup } from "./enhance";
import { DEFAULT_NEWSLETTER_LABELS, type NewsletterLabels, type NewsletterMessage } from "./labels";
import "./newsletter-signup.css";

export interface NewsletterSignupProps {
  heading?: string;
  subtitle?: string;
  /** Where the address is posted. Default `/api/newsletter`. */
  actionUrl?: string;
  buttonLabel?: string;
  labels?: Partial<NewsletterLabels>;
  /** Replaces the default sender (only where React runs): resolves on success, throws on failure. */
  send?: (body: NewsletterMessage) => Promise<unknown>;
  /** The heading's level. Default 2. */
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
  /** Heading, line and form centred (default) or at the start. */
  align?: "center" | "start";
}

export function NewsletterSignup({
  heading,
  subtitle,
  actionUrl = "/api/newsletter",
  buttonLabel = "Subscribe",
  labels,
  send,
  headingLevel = 2,
  align = "center",
}: NewsletterSignupProps) {
  const words = { ...DEFAULT_NEWSLETTER_LABELS, ...labels };
  // useId gives the same id on the server and in the browser, and a different one for each signup on a page.
  const fieldId = `nl-email-${useId()}`;
  const form = useRef<HTMLFormElement>(null);
  const Heading = `h${headingLevel}` as "h2";

  useEffect(() => (form.current ? enhanceNewsletterSignup(form.current, { send }) : undefined), [send]);

  return (
    <section className={align === "start" ? "gw-news gw-news-start" : "gw-news"}>
      <div className="gw-news-inner">
        {heading ? <Heading className="gw-news-heading">{heading}</Heading> : null}
        {subtitle ? <p className="gw-news-subtitle">{subtitle}</p> : null}
        <form
          ref={form}
          className="gw-news-form"
          method="post"
          action={actionUrl}
          data-enhance="newsletter-signup"
          data-subscribed={words.subscribed}
          data-failed={words.failed}
        >
          <div className="gw-news-row">
            <label className="gw-news-sr" htmlFor={fieldId}>{words.email}</label>
            <input id={fieldId} name="email" className="gw-news-input" type="email" required autoComplete="email" placeholder={words.placeholder} />
            <button className="gw-news-button" type="submit">{buttonLabel}</button>
          </div>
          {/* A trap for robots: people never see or reach it; the server refuses a signup that fills it. */}
          <div className="gw-news-trap" aria-hidden="true">
            <input name="website" tabIndex={-1} autoComplete="off" />
          </div>
          {/* The live region is in the form from the start, so a screen reader hears the answer when the
              script writes it there. Empty, it takes no space. */}
          <div className="gw-news-status" role="status" aria-live="polite" />
        </form>
      </div>
    </section>
  );
}
