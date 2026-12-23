/**
 * The signup's script, plain TypeScript with no framework. Without it the form posts the normal way;
 * with it the form sends as JSON and answers in place. The React component calls it too. Every word it
 * writes comes from the form's data attributes.
 */
import { postJson } from "./send";
import type { NewsletterMessage } from "./labels";

export interface EnhanceOptions {
  /** Replaces the default sender: it resolves on success and throws on failure. */
  send?: (body: NewsletterMessage) => Promise<unknown>;
}

interface State {
  send: EnhanceOptions["send"];
  off: () => void;
}

// A mark on the element itself, shared by every copy of this module on the page.
const KEY = Symbol.for("gw-newsletter-signup");
type Marked = HTMLFormElement & { [KEY]?: State };

/**
 * Makes one signup send in place. A second call on the same form adds no second listener (it only takes
 * over a given `send`). Returns a function that takes everything off again.
 */
export function enhanceNewsletterSignup(form: HTMLFormElement, options: EnhanceOptions = {}): () => void {
  const marked = form as Marked;
  const had = marked[KEY];
  if (had) {
    if (options.send) had.send = options.send;
    return had.off;
  }

  const onSubmit = async (event: Event) => {
    const button = form.querySelector<HTMLButtonElement>(".gw-news-button");
    const field = form.querySelector<HTMLInputElement>('[name="email"]');
    const live = form.querySelector(".gw-news-status");
    // Not this unit's markup, or already handled by someone else: leave the event alone.
    if (!button || !field || !live || event.defaultPrevented) return;
    event.preventDefault();
    // A disabled button means a send is on its way.
    if (button.disabled || !form.reportValidity()) return;

    const trap = String(new FormData(form).get("website") ?? "");
    button.disabled = true;
    live.textContent = "";
    let sent = false;
    try {
      const send = state.send ?? ((b) => postJson(form.getAttribute("action") || "/api/newsletter", b));
      await send({ email: field.value, ...(trap ? { website: trap } : {}) });
      sent = true;
    } catch {
      // Shown as failed below.
    }

    const note = document.createElement("p");
    note.className = `gw-news-note gw-news-${sent ? "ok" : "error"}`;
    note.textContent = (sent ? form.dataset.subscribed : form.dataset.failed) ?? "";
    live.append(note);
    button.disabled = false;
    if (sent) field.value = "";
  };

  const state: State = {
    send: options.send,
    off: () => {
      if (marked[KEY] !== state) return;
      form.removeEventListener("submit", onSubmit);
      delete marked[KEY];
    },
  };
  marked[KEY] = state;
  form.addEventListener("submit", onSubmit);
  return state.off;
}

/** Does the same for every newsletter signup under `root` that does not have the script yet. */
export function enhanceNewsletterSignups(root: ParentNode = document): () => void {
  const offs = Array.from(root.querySelectorAll<HTMLFormElement>('form[data-enhance="newsletter-signup"]'))
    .filter((form) => !(form as Marked)[KEY])
    .map((form) => enhanceNewsletterSignup(form));
  return () => offs.forEach((off) => off());
}
