/**
 * The waiting-list form's script, plain TypeScript with no framework. Without it the form posts the normal
 * way; with it the form checks the answers, sends them as JSON and answers in place. The React component
 * calls it too. It reads the questions from the form's own markup and its words from data attributes, and
 * checks with the same `validate` the server runs.
 */
import { buildBody, validate, type FieldError } from "./fields";
import { postJson } from "./send";
import { turnstile } from "./turnstile";
import type { WaitlistField } from "./types";

export interface EnhanceOptions {
  /** Replaces the default sender: a truthy answer is sent; a falsy answer or a throw is a failure. */
  send?: (body: Record<string, string>) => Promise<unknown>;
  onSent?: (body: Record<string, string>) => void;
  onFailed?: (error: unknown) => void;
}

interface State {
  options: EnhanceOptions;
  off: () => void;
}

// A mark on the element itself, shared by every copy of this module on the page.
const KEY = Symbol.for("gw-waitlist-form");
type Marked = HTMLElement & { [KEY]?: State };
type Control = HTMLInputElement | HTMLTextAreaElement;

/**
 * Turns one waiting-list part (the element with data-enhance) on. A second call adds no listener (it only
 * takes over given options). Returns a function that takes it off again.
 */
export function enhanceWaitlistForm(root: HTMLElement, options: EnhanceOptions = {}): () => void {
  const marked = root as Marked;
  const had = marked[KEY];
  if (had) {
    Object.assign(had.options, options);
    return had.off;
  }
  const form = root.querySelector("form");
  if (!form) return () => {};
  const words = root.dataset;
  const box = form.querySelector<HTMLElement>(".gw-wait-turnstile");
  const check = box && turnstile(box);
  let gone = false;

  /** The rows as question lists and answers, in page order. */
  const read = () => {
    const fields: WaitlistField[] = [];
    const values: Record<string, string> = {};
    const rows = new Map<string, HTMLElement>();
    for (const row of form.querySelectorAll<HTMLElement>(".gw-wait-row")) {
      const controls = [...row.querySelectorAll<Control>("input, textarea")];
      const first = controls[0];
      if (!first) continue;
      const { name } = first;
      rows.set(name, row);
      const choice = first.type === "radio";
      values[name] = (choice ? controls.find((c) => (c as HTMLInputElement).checked)?.value : first.value) ?? "";
      const max = Number(first.getAttribute("maxlength")) || undefined;
      fields.push(
        choice
          ? { name, label: "", kind: "choice", required: first.required, options: controls.map((c) => ({ value: c.value, label: "" })) }
          : { name, label: "", kind: first.type === "email" ? "email" : "text", required: first.required, maxLength: max },
      );
    }
    return { fields, values, rows };
  };

  const text = (e: FieldError) =>
    e.code === "invalidEmail" ? words.invalidEmail! : e.code === "tooLong" ? words.tooLong!.replaceAll("{max}", String(e.max)) : words.required!;

  /** Writes or removes one row's problem. */
  const mark = (row: HTMLElement, error?: FieldError) => {
    const group = row.querySelector("fieldset");
    const targets = [...row.querySelectorAll<HTMLElement>("input, textarea"), ...(group ? [group] : [])];
    const id = `${(group ?? targets[0]!).id}-error`;
    let note = row.querySelector(".gw-wait-field-error");
    if (error) {
      if (!note) {
        note = Object.assign(document.createElement("p"), { id, className: "gw-wait-field-error" });
        (group ?? row).append(note);
      }
      note.textContent = text(error);
    } else {
      note?.remove();
    }
    for (const t of targets) {
      const ids = (t.getAttribute("aria-describedby") ?? "").split(" ").filter((x) => x && x !== id);
      if (error) ids.push(id);
      if (ids.length) t.setAttribute("aria-describedby", ids.join(" "));
      else t.removeAttribute("aria-describedby");
      if (error) t.setAttribute("aria-invalid", "true");
      else t.removeAttribute("aria-invalid");
    }
  };

  // A problem goes as soon as that answer passes. A new one is never added while typing.
  const typed = (event: Event) => {
    const { name } = event.target as Control;
    const { fields, values, rows } = read();
    const row = rows.get(name);
    const field = fields.find((f) => f.name === name);
    if (row?.querySelector(".gw-wait-field-error") && field && !validate([field], values).length) mark(row);
  };

  const submit = async (event: Event) => {
    const button = form.querySelector<HTMLButtonElement>(".gw-wait-button");
    const live = form.querySelector(".gw-wait-live");
    const sent = root.querySelector<HTMLElement>(".gw-wait-sent");
    // Not this unit's markup, or already handled by someone else: leave the event alone.
    if (!button || !live || !sent || event.defaultPrevented) return;
    event.preventDefault();
    // A disabled button means a send is on its way.
    if (button.disabled) return;

    const { fields, values, rows } = read();
    const errors = validate(fields, values);
    for (const [name, row] of rows) mark(row, errors.find((e) => e.name === name));
    if (errors.length) {
      live.textContent = "";
      rows.get(errors[0]!.name)?.querySelector<Control>("input, textarea")?.focus();
      return;
    }

    button.disabled = true;
    button.textContent = words.sending!;
    live.textContent = "";
    // Read by a screen reader, not drawn.
    live.append(Object.assign(document.createElement("span"), { className: "gw-wait-sr", textContent: words.sending }));
    let token = "";
    try {
      if (check) token = await check.token(Number(words.tokenWait));
      const extra = (name: string) => form.querySelector<HTMLInputElement>(`input[type=hidden][name="${name}"]`)?.value;
      const trap = form.querySelector<HTMLInputElement>(".gw-wait-trap input");
      const body = buildBody(fields, values, {
        page: extra("page"),
        notice: extra("notice"),
        ...(token ? { turnstileToken: token } : {}),
        ...(trap ? { honeypot: { name: trap.name, value: trap.value } } : {}),
      });
      const send = state.options.send ?? ((b) => postJson(words.url!, b));
      const answer = await send(body);
      if (gone) return;
      if (!answer) throw new Error("not sent");
      live.textContent = "";
      check?.remove();
      form.hidden = true;
      sent.hidden = false;
      (sent.querySelector<HTMLElement>("h1, h2, h3, h4, h5, h6, [tabindex='-1']") ?? sent).focus();
      state.options.onSent?.(body);
    } catch (error) {
      if (gone) return;
      live.textContent = "";
      live.append(Object.assign(document.createElement("p"), { className: "gw-wait-fail", textContent: words.failed }));
      if (token) check?.reset();
      state.options.onFailed?.(error);
    } finally {
      button.disabled = false;
      button.textContent = words.submit!;
    }
  };

  // Turnstile is fetched when the visitor first touches the form, not before.
  const touched = () => check?.load();
  const events = [["submit", submit], ["input", typed], ["change", typed], ["focusin", touched], ["pointerdown", touched]] as const;
  for (const [type, fn] of events) form.addEventListener(type, fn);
  // The browser's own bubbles are off only while the script shows the problems itself.
  form.noValidate = true;

  const state: State = {
    options: { ...options },
    off: () => {
      if (marked[KEY] !== state) return;
      gone = true;
      for (const [type, fn] of events) form.removeEventListener(type, fn);
      check?.remove();
      form.noValidate = false;
      delete marked[KEY];
    },
  };
  marked[KEY] = state;
  return state.off;
}

/** Does the same for every waiting-list form under `scope` that does not have the script yet. */
export function enhanceWaitlistForms(scope: ParentNode = document): () => void {
  const offs = Array.from(scope.querySelectorAll<HTMLElement>('[data-enhance="waitlist-form"]'))
    .filter((el) => !(el as Marked)[KEY])
    .map((el) => enhanceWaitlistForm(el));
  return () => offs.forEach((off) => off());
}
