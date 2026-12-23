/**
 * The website newsletter signup unit (React): one email field posted to the site's subscribe address,
 * with an in-place answer. The script for a page without React is the `./enhance` entry.
 */
export { NewsletterSignup, type NewsletterSignupProps } from "./NewsletterSignup";
export { DEFAULT_NEWSLETTER_LABELS, type NewsletterLabels, type NewsletterMessage } from "./labels";
export { postJson } from "./send";
export { enhanceNewsletterSignup, enhanceNewsletterSignups, type EnhanceOptions } from "./enhance";
