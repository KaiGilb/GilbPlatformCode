/**
 * The contact form's script, plain TypeScript with no framework. Without it the form posts the normal
 * way; with it the form sends as JSON and answers in place. The React component calls it too, so a web
 * app and a built page run the same code. Every word it writes comes from the form's data attributes.
 */
import { postJson } from "./send";
import type { ContactMessage } from "./labels";

export interface EnhanceOptions {
  /** Replaces the default sender: it resolves with the answer and throws on failure. */
  send?: (body: ContactMessage) => Promise<unknown>;
}

interface State {
  send: EnhanceOptions["send"];
  off: () => void;
}

// A mark on the element itself, shared by every copy of this module on the page.
const KEY = Symbol.for("gw-contact-form");
type Marked = HTMLFormElement & { [KEY]?: State };
type Turnstile = { reset: (widget: HTMLElement) => void };

/**
 * Makes one form send in place. A second call on the same form adds no second listener (it only takes
 * over a given `send`). Returns a function that takes everything off again.
 */
export function enhanceContactForm(form: HTMLFormElement, options: EnhanceOptions = {}): () => void {
  const marked = form as Marked;
  const had = marked[KEY];
  if (had) {
    if (options.send) had.send = options.send;
    return had.off;
  }

  const onSubmit = async (event: Event) => {
    const button = form.querySelector<HTMLButtonElement>(".gw-contact-button");
    const live = form.querySelector(".gw-contact-status");
    // Not this unit's markup, or already handled by someone else: leave the event alone.
    if (!button || !live || event.defaultPrevented) return;
    event.preventDefault();
    // A disabled button means a send is on its way.
    if (button.disabled || !form.reportValidity()) return;

    const words = form.dataset;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? "");
    const body: ContactMessage & { website?: string } = {
      name: text("name"),
      email: text("email"),
      message: text("message"),
      ...(data.has("company") ? { company: text("company") } : {}),
      // Turnstile writes its token into a hidden input inside its widget, which sits inside this form.
      turnstileToken: form.querySelector<HTMLInputElement>('[name="cf-turnstile-response"]')?.value,
      ...(text("website") ? { website: text("website") } : {}),
    };

    button.disabled = true;
    button.textContent = words.sending ?? "";
    live.textContent = "";
    let sent = false;
    try {
      const send = state.send ?? ((b) => postJson(form.getAttribute("action") || "/api/contact", b));
      // An empty or falsy answer ("", false, 0, null) is not a confirmation.
      sent = Boolean(await send(body));
    } catch {
      // Shown as failed below.
    }

    const note = document.createElement("p");
    note.className = `gw-contact-note gw-contact-${sent ? "ok" : "error"}`;
    note.textContent = (sent ? words.sent : words.failed) ?? "";
    live.append(note);
    button.disabled = false;
    button.textContent = words.send ?? "";

    // A Turnstile token works once, so every finished send asks THIS form's widget for a new one.
    const widget = form.querySelector<HTMLElement>(".cf-turnstile");
    if (widget) {
      try {
        (window as unknown as { turnstile?: Turnstile }).turnstile?.reset(widget);
      } catch {
        // The widget is not drawn yet: nothing to refresh.
      }
    }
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

/** Does the same for every contact form under `root` that does not have the script yet. */
export function enhanceContactForms(root: ParentNode = document): () => void {
  const offs = Array.from(root.querySelectorAll<HTMLFormElement>('form[data-enhance="contact-form"]'))
    .filter((form) => !(form as Marked)[KEY])
    .map((form) => enhanceContactForm(form));
  return () => offs.forEach((off) => off());
}
