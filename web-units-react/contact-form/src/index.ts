/**
 * The website contact form unit (React): name, email and message posted to the site's message address,
 * with an in-place answer. The script for a page without React is the `./enhance` entry.
 */
export { ContactForm, type ContactFormProps } from "./ContactForm";
export { DEFAULT_CONTACT_LABELS, type ContactLabels, type ContactMessage } from "./labels";
export { postJson } from "./send";
export { enhanceContactForm, enhanceContactForms, type EnhanceOptions } from "./enhance";
