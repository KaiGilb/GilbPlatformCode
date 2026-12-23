// The Vue unit's ContactForm.test.ts and gaps-answer.test.ts, for the React part (where React runs).
import { afterEach, describe, expect, test, vi } from "vitest";
import { StrictMode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import axe from "axe-core";
import { ContactForm, enhanceContactForms } from "./index";
import { $, $$, answer, axeOptions, fill, flush, sentBody, submit, type } from "../test/helpers";

afterEach(() => { cleanup(); document.body.innerHTML = ""; vi.unstubAllGlobals(); });
const send = async () => { submit(); await act(flush); };
const axeIds = async () => (await axe.run(document.body, axeOptions)).violations.map((v) => v.id);

describe("ContactForm", () => {
  describe("sending", () => {
    test("posts name, email and message as JSON to /api/contact; a 2xx with a body shows the sent line and keeps the fields", async () => {
      const fetchMock = answer(200, '{"ok":true}');
      vi.stubGlobal("fetch", fetchMock);
      render(<ContactForm />);
      fill();
      await send();
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe("/api/contact");
      expect(init!.method).toBe("POST");
      expect(init!.headers).toEqual({ "content-type": "application/json", accept: "application/json" });
      expect(sentBody(fetchMock)).toEqual({ name: "Ana", email: "ana@example.test", message: "Hello there" });
      expect($(".gw-contact-ok")!.textContent).toBe("Thanks — your message was sent.");
      expect($<HTMLInputElement>('[name="name"]')!.value).toBe("Ana");
      expect($<HTMLTextAreaElement>("textarea")!.value).toBe("Hello there");
    });
    test("actionUrl is where it posts", async () => {
      const fetchMock = answer(200, "true");
      vi.stubGlobal("fetch", fetchMock);
      render(<ContactForm actionUrl="/api/other" />);
      fill();
      await send();
      expect(fetchMock.mock.calls[0]![0]).toBe("/api/other");
    });
    test("a 2xx with an empty body is not taken as sent", async () => {
      vi.stubGlobal("fetch", answer(200, ""));
      render(<ContactForm />);
      fill();
      await send();
      expect($(".gw-contact-error")!.textContent).toBe("Something went wrong. Please try again.");
      expect($(".gw-contact-ok")).toBeNull();
    });
    test("a non-2xx answer shows the error line", async () => {
      vi.stubGlobal("fetch", answer(400, '{"error":"bad"}'));
      render(<ContactForm />);
      fill();
      await send();
      expect($(".gw-contact-error")).not.toBeNull();
    });
    test("a network failure shows the error line and the button works again", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("network"); }));
      render(<ContactForm />);
      fill();
      await send();
      expect($(".gw-contact-error")).not.toBeNull();
      expect($<HTMLButtonElement>("button")!.disabled).toBe(false);
    });
    test.each(["false", "0", "null", '""'])("a 2xx with the falsy JSON body %s shows the error line", async (body) => {
      vi.stubGlobal("fetch", answer(200, body));
      render(<ContactForm />);
      fill();
      await send();
      expect($(".gw-contact-error")).not.toBeNull();
    });
    test.each(['{"ok":true}', "true", "1", '"sent"', "plain words"])("a 2xx with the truthy body %s shows the sent line", async (body) => {
      vi.stubGlobal("fetch", answer(200, body));
      render(<ContactForm />);
      fill();
      await send();
      expect($(".gw-contact-ok")).not.toBeNull();
    });
    test("with a Turnstile key it draws the widget placeholder and sends the token Turnstile wrote inside it", async () => {
      const sender = vi.fn(async () => ({ ok: true }));
      render(<ContactForm turnstileSiteKey="0xKEY" send={sender} />);
      const widget = $(".cf-turnstile")!;
      expect(widget.getAttribute("data-sitekey")).toBe("0xKEY");
      // What Turnstile's script does once the visitor passes: a hidden input inside the widget.
      widget.innerHTML = '<input type="hidden" name="cf-turnstile-response" value="tok-123">';
      fill();
      await send();
      expect(sender).toHaveBeenCalledWith({ name: "Ana", email: "ana@example.test", message: "Hello there", turnstileToken: "tok-123" });
    });
    test("without a key there is no widget, and the token is absent", async () => {
      const sender = vi.fn(async () => ({ ok: true }));
      render(<ContactForm send={sender} />);
      expect($(".cf-turnstile")).toBeNull();
      fill();
      await send();
      expect(sender).toHaveBeenCalledWith({ name: "Ana", email: "ana@example.test", message: "Hello there", turnstileToken: undefined });
    });
    test("a token outside this form is not read (another form's widget on the page)", async () => {
      const sender = vi.fn(async (_body: { turnstileToken?: string }) => true);
      document.body.insertAdjacentHTML("afterbegin", '<input type="hidden" name="cf-turnstile-response" value="someone-else">');
      render(<ContactForm send={sender} />);
      fill();
      await send();
      expect(sender.mock.calls[0]![0].turnstileToken).toBeUndefined();
    });
    test("while sending, the button is disabled and reads Sending…, and a second submit sends nothing", async () => {
      let release!: (v: unknown) => void;
      const sender = vi.fn(() => new Promise((ok) => { release = ok; }));
      render(<ContactForm send={sender} />);
      fill();
      submit();
      const button = $<HTMLButtonElement>("button")!;
      expect([button.disabled, button.textContent]).toEqual([true, "Sending…"]);
      expect(submit()).toBe(false);
      expect(sender).toHaveBeenCalledTimes(1);
      release({ ok: true });
      await act(flush);
      expect([button.disabled, button.textContent]).toEqual([false, "Send message"]);
    });
    test("a required field left empty: the browser's own check stops the send", async () => {
      const sender = vi.fn(async () => true);
      render(<ContactForm send={sender} />);
      type('[name="email"]', "ana@example.test");
      expect(submit()).toBe(false);
      await act(flush);
      expect(sender).not.toHaveBeenCalled();
      expect($(".gw-contact-note")).toBeNull();
    });
    test("the old answer is taken away when the next send starts", async () => {
      vi.stubGlobal("fetch", answer(200, "true"));
      render(<ContactForm />);
      fill();
      await send();
      await send();
      expect($$(".gw-contact-note")).toHaveLength(1);
    });
    test("under StrictMode (effects run twice) one submit sends once", async () => {
      const sender = vi.fn(async () => true);
      render(<StrictMode><ContactForm send={sender} /></StrictMode>);
      fill();
      await send();
      expect(sender).toHaveBeenCalledTimes(1);
    });
    test("the site's script and the component on one form send once, with the component's sender", async () => {
      const fetchMock = answer(200, "true");
      vi.stubGlobal("fetch", fetchMock);
      const sender = vi.fn(async () => true);
      render(<ContactForm send={sender} />);
      enhanceContactForms();
      fill();
      await send();
      expect(sender).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
    });
    test("a new sender takes over on the next send", async () => {
      const first = vi.fn(async () => true);
      const second = vi.fn(async () => true);
      const view = render(<ContactForm send={first} />);
      view.rerender(<ContactForm send={second} />);
      fill();
      await send();
      expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1]);
    });
    test("unmounting takes the script off the form", () => {
      const view = render(<ContactForm />);
      const remove = vi.spyOn($<HTMLFormElement>("form")!, "removeEventListener");
      view.unmount();
      expect(remove).toHaveBeenCalledWith("submit", expect.any(Function));
    });
  });

  describe("structure", () => {
    test("three required, labelled fields; two forms on one page get different ids", () => {
      render(<><ContactForm /><ContactForm /></>);
      const fields = $$<HTMLInputElement>("input:not([name=website]), textarea");
      expect(fields).toHaveLength(6);
      expect(new Set(fields.map((f) => f.id)).size).toBe(6);
      for (const f of fields) {
        expect(f.required).toBe(true);
        expect($(`label[for="${f.id}"]`)).not.toBeNull();
      }
      expect(fields[1]!.type).toBe("email");
    });
    test("every word can be replaced, also the ones the script writes; markup in a word stays text", async () => {
      vi.stubGlobal("fetch", answer(200, "true"));
      render(<ContactForm labels={{ name: "Navn", email: "E-post", message: "Melding", send: "Send", sent: "<b>Takk</b>" }} />);
      expect($$("label").map((l) => l.textContent)).toEqual(["Navn", "E-post", "Melding"]);
      expect($("button")!.textContent).toBe("Send");
      fill();
      await send();
      expect($(".gw-contact-ok")!.textContent).toBe("<b>Takk</b>");
      expect($(".gw-contact-ok b")).toBeNull();
      expect($("button")!.textContent).toBe("Send");
    });
    test("the answer appears inside a polite live region that is in the form from the start", async () => {
      render(<ContactForm send={async () => ({ ok: true })} />);
      const live = $('form [role="status"]')!;
      expect(live.getAttribute("aria-live")).toBe("polite");
      expect(live.children).toHaveLength(0);
      fill();
      await send();
      expect(live.querySelector(".gw-contact-ok")).not.toBeNull();
    });
    test("server and browser agree on the ids (useId)", () => {
      const html = renderToString(<ContactForm showCompany />);
      const ids = [...html.matchAll(/<(?:input|textarea)[^>]* id="([^"]+)"/g)].map((m) => m[1]);
      expect(ids).toHaveLength(4);
      for (const id of ids) expect(html).toContain(`for="${id}"`);
    });
  });

  test("axe: no violations, before and after an error (jsdom; colour contrast not measurable here)", async () => {
    render(<ContactForm turnstileSiteKey="k" send={async () => { throw new Error("x"); }} />);
    expect(await axeIds()).toEqual([]);
    fill();
    await send();
    expect($(".gw-contact-error")).not.toBeNull();
    expect(await axeIds()).toEqual([]);
  });
});
