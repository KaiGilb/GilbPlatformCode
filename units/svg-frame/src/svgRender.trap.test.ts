// @vitest-environment node
// The REAL resvg with a SMALL memory maximum: what the worker sees when resvg passes it (a trap), and what render() makes of it.
// The shipped maximum is 896 MiB; a small one here makes the trap cheap. One instance per file: the trap is the last test.
import { Resvg } from "@resvg/resvg-wasm";
import { beforeAll, describe, expect, it } from "vitest";
import { ab, FONT_FILES, smallCapWasm, svg } from "../test/svgTrap.testkit";
import { init, isTrap, render } from "./svgRender.resvg";

beforeAll(async () => {
  await init(smallCapWasm(), FONT_FILES.map(ab));
});

describe("resvg at its memory maximum", () => {
  it("a plain parse error stays 'unreadable' (it is not a trap)", async () => {
    expect(await render(new TextEncoder().encode("<svg"), 100, 100)).toEqual({ error: "unreadable" });
    expect(isTrap(new Error("x"))).toBe(false);
  });

  it("a picture that needs more than the maximum traps with a WebAssembly.RuntimeError ('unreachable'), and render() says too-big without throwing", async () => {
    expect(await render(svg(100, 100), 100, 100)).toMatchObject({ width: 100, height: 100 });
    // What the worker sees, first hand:
    const r = new Resvg(svg(3000, 3000), { fitTo: { mode: "width", value: 3000 } });
    let seen: unknown = null;
    try {
      r.render();
    } catch (e) {
      seen = e;
    }
    expect(seen).toBeInstanceOf(WebAssembly.RuntimeError);
    expect(String(seen)).toMatch(/unreachable/);
    expect(isTrap(seen)).toBe(true);
    // `free` after a trap throws too ("recursive use of an object"): that is why the worker is never reused after one.
    expect(() => r.free()).toThrow(/recursive use/);
    // render() takes the same trap and the same throwing `free` and gives the line:
    expect(await render(svg(3000, 3000), 3000, 3000)).toEqual({ error: "too-big" });
  });
});
