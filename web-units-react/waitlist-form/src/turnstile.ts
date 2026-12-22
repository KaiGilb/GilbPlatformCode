/**
 * Cloudflare Turnstile for one form, loaded late: the script is added when `load` is first called (the
 * form calls it when the visitor first touches it), then the widget is drawn into the form's own box.
 * A send calls `token` and gives up after `waitMs`.
 */
interface TurnstileApi {
  render: (el: HTMLElement, options: { sitekey: string }) => string;
  getResponse: (widgetId: string) => string | undefined;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}

const api = () => (window as unknown as { turnstile?: TurnstileApi }).turnstile;

export function turnstile(box: HTMLElement) {
  const { sitekey = "", script: src = "" } = box.dataset;
  let widget: string | undefined;
  let loading: Promise<void> | undefined;
  let gone = false;

  const load = () =>
    (loading ??= new Promise<void>((ready, failed) => {
      const render = () => {
        const t = api();
        if (!t) return failed(new Error("no Turnstile"));
        if (!gone && widget === undefined) widget = t.render(box, { sitekey });
        ready();
      };
      if (api()) return render();
      // Two forms on a page share the script tag.
      let tag = [...document.scripts].find((s) => s.getAttribute("src") === src);
      const made = !tag;
      tag ??= Object.assign(document.createElement("script"), { src, async: true });
      tag.addEventListener("load", render, { once: true });
      tag.addEventListener("error", () => {
        tag.remove();
        loading = undefined;
        failed(new Error("Turnstile did not load"));
      }, { once: true });
      if (made) document.head.append(tag);
    }));

  return {
    load: () => void load().catch(() => {}),
    /** The widget's token; rejects when none arrives in time. */
    async token(waitMs: number): Promise<string> {
      let failed = false;
      load().catch(() => (failed = true));
      for (const end = Date.now() + waitMs; !gone; ) {
        const token = widget !== undefined && api()?.getResponse(widget);
        if (token) return token;
        if (failed || Date.now() >= end) break;
        await new Promise((ok) => setTimeout(ok, 100));
      }
      throw new Error("no Turnstile token in time");
    },
    /** A token works once. */
    reset() {
      if (widget !== undefined) api()?.reset(widget);
    },
    remove() {
      gone = true;
      if (widget !== undefined) api()?.remove(widget);
      widget = undefined;
    },
  };
}
