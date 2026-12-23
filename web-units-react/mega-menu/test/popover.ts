// jsdom 25 has no popover. This stands in for the part of it the script uses: open state, the toggle event and
// the popovertarget buttons. What the browser does itself is checked in a real one.
export {};
const open = new WeakSet<Element>();
const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
const toggle = (el: HTMLElement, next: boolean) => {
  if (open.has(el) === next) return;
  if (next) open.add(el);
  else open.delete(el);
  el.dispatchEvent(Object.assign(new Event("toggle"), { newState: next ? "open" : "closed" }));
};
proto.showPopover = function (this: HTMLElement) { toggle(this, true); };
proto.hidePopover = function (this: HTMLElement) { toggle(this, false); };
proto.togglePopover = function (this: HTMLElement, force?: boolean) { toggle(this, force ?? !open.has(this)); };
const matches = Element.prototype.matches;
Element.prototype.matches = function (this: Element, selector: string) {
  return selector === ":popover-open" ? open.has(this) : matches.call(this, selector);
} as typeof matches;
document.addEventListener("click", (e) => {
  const button = (e.target as Element).closest?.("button[popovertarget]");
  const target = button && document.getElementById(button.getAttribute("popovertarget")!);
  if (!target) return;
  const action = button.getAttribute("popovertargetaction");
  toggle(target, action === "hide" ? false : action === "show" ? true : !open.has(target));
});
