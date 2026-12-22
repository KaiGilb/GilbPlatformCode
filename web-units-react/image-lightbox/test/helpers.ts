// Shared by this part's tests. jsdom has no modal dialog, no picture decoding and no layout.
import { vi } from "vitest";

export const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
export const $$ = <T extends Element = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];
export const dialog = () => $<HTMLDialogElement>("dialog");
export const axeOptions = { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } };

/** Which addresses decode: everything does unless it is listed. */
export const broken = new Set<string>();
export const asked: string[] = [];
export function stubBrowser() {
  // As in a browser that sends Back to a dialog; back.test.ts takes it away.
  Object.assign(window, { CloseWatcher: class {} });
  broken.clear();
  asked.length = 0;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event("close")); };
  HTMLImageElement.prototype.decode = async function () {
    const src = this.getAttribute("src")!;
    asked.push(src);
    if ([...broken].some((b) => src.endsWith(b))) throw new Error("no picture");
  };
}
export const button = (name: string) => $<HTMLButtonElement>(`dialog button[aria-label="${name}"]`);
export const key = (k: string, more: KeyboardEventInit = {}) =>
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }));
export const slideImg = () => $<HTMLImageElement>('.gw-box-slide[aria-hidden="false"] img:last-child')!;
export const until = <T>(fn: () => T) => vi.waitFor(() => { const v = fn(); if (!v) throw new Error("not yet"); return v; });
export const tick = () => new Promise((ok) => setTimeout(ok, 30));
