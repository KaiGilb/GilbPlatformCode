/**
 * The website waiting-list form (React): mostly optional questions, email required, posted to the site's
 * own address. The script for a page without React is the `./enhance` entry. The field rules are
 * `validate` and `buildBody`: the site's server runs `validate` again.
 */
export { WaitlistForm, DEFAULT_TURNSTILE_SCRIPT_URL, type WaitlistFormProps } from "./WaitlistForm";
export { defaultWaitlistFields, DEFAULT_WAITLIST_LABELS, type WaitlistField, type WaitlistChoiceOption, type WaitlistLabels, type WaitlistNotice } from "./types";
export { validate, buildBody, type FieldError, type FieldErrorCode, type WaitlistExtra, type WaitlistValues } from "./fields";
export { postJson } from "./send";
export { enhanceWaitlistForm, enhanceWaitlistForms, type EnhanceOptions } from "./enhance";
