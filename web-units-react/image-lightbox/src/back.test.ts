// Back closes the picture: by one history entry where the browser does not send Back to a dialog, and by
// nothing where it does. jsdom traverses history for real; scroll positions are proven in Chrome.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { $, button, dialog, key, stubBrowser, until } from "../test/helpers";
import { enhanceImageLightboxes } from "./enhance";
import * as viewer from "./viewer";

const wait = () => new Promise((ok) => setTimeout(ok, 40));
let off = () => {};
let backs: ReturnType<typeof vi.spyOn>;
let pushes: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  stubBrowser();
  history.pushState({ router: "kept" }, "", "/article");
  history.scrollRestoration = "auto";
  document.body.innerHTML = `<article data-enhance="image-lightbox"><img id="one" src="/one.jpg" alt="One"><img id="two" src="/two.jpg" alt="Two"></article>`;
  off = enhanceImageLightboxes();
  backs = vi.spyOn(history, "back");
  pushes = vi.spyOn(history, "pushState");
});
afterEach(async () => {
  off();
  viewer.close();
  await wait();
  vi.restoreAllMocks();
});

const click = () => $("#one")!.click();
const open = async () => {
  click();
  await until(dialog);
};
const closed = () => until(() => !dialog());
/** The visitor's Back. */
const pressBack = async () => {
  const popped = new Promise((ok) => window.addEventListener("popstate", ok, { once: true }));
  window.history.go(-1);
  await popped;
};
const ways: [string, () => void][] = [
  ["the Close button", () => button("Close")!.click()],
  ["Escape", () => key("Escape")],
  ["a close request", () => dialog()!.dispatchEvent(new Event("cancel", { cancelable: true }))],
  ["the browser closing it", () => dialog()!.close()],
  ["the page taking the script off", () => off()],
  ["the page calling close", () => viewer.close()],
];

describe("without CloseWatcher", () => {
  beforeEach(() => { delete (window as { CloseWatcher?: unknown }).CloseWatcher; });

  test("opening adds one entry, same address, the page's state kept, scroll restoration off", async () => {
    await open();
    expect(pushes).toHaveBeenCalledTimes(1);
    expect(history.state).toEqual({ router: "kept", gwBox: 1 });
    expect(location.pathname).toBe("/article");
    expect(history.scrollRestoration).toBe("manual");
  });
  test("Back closes it, does not go back a second time, and puts scroll restoration back", async () => {
    await open();
    await pressBack();
    await closed();
    await wait();
    expect(backs).not.toHaveBeenCalled();
    expect(history.state).toEqual({ router: "kept" });
    expect(history.scrollRestoration).toBe("auto");
  });
  test.each(ways)("%s takes our entry away, once", async (_n, act) => {
    await open();
    act();
    await closed();
    await wait();
    expect(backs).toHaveBeenCalledTimes(1);
    expect(history.state).toEqual({ router: "kept" });
    expect(history.scrollRestoration).toBe("auto");
    expect(dialog()).toBeNull();
  });
  test("an entry of someone else's on top is left alone", async () => {
    await open();
    history.replaceState({ other: 1 }, "");
    viewer.close();
    await wait();
    expect(backs).not.toHaveBeenCalled();
    expect(history.scrollRestoration).toBe("auto");
  });
  test("closed and opened again before the popstate has come: still open, on one entry, and Back closes it", async () => {
    await open();
    viewer.close();
    viewer.open($("#two")!, $("article")!);
    expect(dialog()).not.toBeNull();
    expect(pushes).toHaveBeenCalledTimes(1);
    await wait();
    expect(dialog()).not.toBeNull();
    expect(pushes).toHaveBeenCalledTimes(2);
    expect(history.state.gwBox).toBe(1);
    expect(history.scrollRestoration).toBe("manual");
    await pressBack();
    await closed();
    await wait();
    expect(history.state).toEqual({ router: "kept" });
    expect(history.scrollRestoration).toBe("auto");
  });
  test("opened, closed and opened and closed again at once: one Back of ours for the one entry", async () => {
    await open();
    viewer.close();
    viewer.open($("#one")!, $("article")!);
    viewer.close();
    await wait();
    expect(backs).toHaveBeenCalledTimes(1);
    expect(pushes).toHaveBeenCalledTimes(1);
    expect(history.state).toEqual({ router: "kept" });
    expect(history.scrollRestoration).toBe("auto");
  });
  test("after a reload while open, the entry that was left is used, and closing goes back once", async () => {
    history.pushState({ router: "kept", gwBox: 1 }, "");
    history.scrollRestoration = "manual";
    pushes.mockClear();
    await open();
    expect(pushes).not.toHaveBeenCalled();
    viewer.close();
    await wait();
    expect(backs).toHaveBeenCalledTimes(1);
    expect(history.state).toEqual({ router: "kept" });
    expect(history.scrollRestoration).toBe("auto");
  });
  test("pagehide gives the page its scroll restoration, without going back; a return takes it again", async () => {
    await open();
    window.dispatchEvent(new Event("pagehide"));
    expect(history.scrollRestoration).toBe("auto");
    expect(backs).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("pageshow"));
    expect(history.scrollRestoration).toBe("manual");
    expect(dialog()).not.toBeNull();
  });
});

describe("with CloseWatcher", () => {
  test("no entry, no Back of ours, scroll restoration untouched, however it closes", async () => {
    for (const [, act] of ways) {
      off();
      off = enhanceImageLightboxes();
      await open();
      expect(history.scrollRestoration).toBe("auto");
      act();
      await closed();
    }
    expect(pushes).not.toHaveBeenCalled();
    expect(backs).not.toHaveBeenCalled();
  });
  test("a popstate does not close it: Back is the dialog's", async () => {
    await open();
    window.dispatchEvent(new PopStateEvent("popstate"));
    await wait();
    expect(dialog()).not.toBeNull();
  });
});
