// Shared by this part's tests.
import { fireEvent } from "@testing-library/react";
import { vi } from "vitest";

export const $ = <T extends Element = Element>(selector: string) => document.querySelector<T>(selector);
export const $$ = <T extends Element = Element>(selector: string) => [...document.querySelectorAll<T>(selector)];
export const type = (selector: string, value: string) => fireEvent.change($(selector)!, { target: { value } });
export function fill(form = "form") {
  if ($(`${form} [name="name"]`)) type(`${form} [name="name"]`, "Ana");
  type(`${form} [name="email"]`, "ana@example.test");
  if ($(`${form} [name="message"]`)) type(`${form} [name="message"]`, "Hello there");
}
/** Fires submit. Returns false when the normal send was stopped. */
export const submit = (form: Element = $("form")!) => fireEvent.submit(form);
export const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((ok) => setTimeout(ok, 0));
};
export const answer = (status: number, body = "") =>
  vi.fn(async (_url: string, _init?: RequestInit) => new Response(body, { status }));
export const sentBody = (mock: ReturnType<typeof answer>) => JSON.parse(String(mock.mock.calls[0]![1]!.body));
export const axeOptions = { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } };
