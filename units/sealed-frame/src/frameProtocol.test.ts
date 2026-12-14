import { describe, expect, it } from "vitest";
import { readFrameMessage, safeLink } from "./frameProtocol";

const good: Array<[string, unknown, unknown]> = [
  ["ready", { type: "ready" }, { type: "ready" }],
  ["beat", { type: "beat", extra: 1 }, { type: "beat" }],
  ["esc", { type: "esc" }, { type: "esc" }],
  ["shown", { type: "shown" }, { type: "shown" }],
  ["shown with state", { type: "shown", state: { page: 2, ok: true, label: "x" } }, { type: "shown", state: { page: 2, ok: true, label: "x" } }],
  ["state", { type: "state", state: { zoom: 1.5 } }, { type: "state", state: { zoom: 1.5 } }],
  ["error", { type: "error", code: "locked" }, { type: "error", code: "locked" }],
  ["error slow", { type: "error", code: "slow" }, { type: "error", code: "slow" }],
  ["link", { type: "link", url: "https://a.example/x" }, { type: "link", url: "https://a.example/x" }],
  ["string of exactly 200", { type: "state", state: { s: "a".repeat(200) } }, { type: "state", state: { s: "a".repeat(200) } }],
  ["need", { type: "need", name: "UniJIS-UTF16-H.bcmap" }, { type: "need", name: "UniJIS-UTF16-H.bcmap" }],
  ["need of exactly 80", { type: "need", name: "a".repeat(80) }, { type: "need", name: "a".repeat(80) }],
  ["wantFind", { type: "wantFind", x: 1 }, { type: "wantFind" }],
  ["wantDownload", { type: "wantDownload", x: 1 }, { type: "wantDownload" }],
  [
    "a PDF state with the find fields",
    { type: "state", state: { page: 3, pages: 12, scale: 1.25, matches: 17, match: 2 } },
    { type: "state", state: { page: 3, pages: 12, scale: 1.25, matches: 17, match: 2 } },
  ],
  ["link of exactly 2000", { type: "link", url: "h".repeat(2000) }, { type: "link", url: "h".repeat(2000) }],
];
const bad: Array<[string, unknown]> = [
  ["null", null],
  ["a string", "ready"],
  ["a number", 5],
  ["an array", [{ type: "ready" }]],
  ["no type", {}],
  ["unknown type", { type: "start" }],
  ["type of the wrong kind", { type: 1 }],
  ["state not an object", { type: "state", state: "x" }],
  ["state missing", { type: "state" }],
  ["state null", { type: "state", state: null }],
  ["state with an object value", { type: "state", state: { a: {} } }],
  ["state with an array value", { type: "state", state: { a: [1] } }],
  ["state with a NaN", { type: "state", state: { a: NaN } }],
  ["state with an Infinity", { type: "state", state: { a: Infinity } }],
  ["state string of 201", { type: "state", state: { s: "a".repeat(201) } }],
  ["state with 25 keys", { type: "state", state: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`k${i}`, i])) }],
  ["state key too long", { type: "state", state: { ["k".repeat(41)]: 1 } }],
  ["shown with a bad state", { type: "shown", state: 5 }],
  ["error code unknown", { type: "error", code: "boom" }],
  ["error code not a string", { type: "error", code: 5 }],
  ["error without a code", { type: "error" }],
  ["need without a name", { type: "need" }],
  ["need name a number", { type: "need", name: 5 }],
  ["need name empty", { type: "need", name: "" }],
  ["need name a path", { type: "need", name: "../secret" }],
  ["need name with a slash", { type: "need", name: "a/b.bcmap" }],
  ["need name starting with a dot", { type: "need", name: ".hidden" }],
  ["need name with a space", { type: "need", name: "a b" }],
  ["need name of 81", { type: "need", name: "a".repeat(81) }],
  ["need name an array", { type: "need", name: ["a"] }],
  ["need name with a newline", { type: "need", name: "a\nb" }],
  ["a PDF state with a non-number page", { type: "state", state: { page: { n: 3 } } }],
  ["link without url", { type: "link" }],
  ["link url a number", { type: "link", url: 5 }],
  ["link empty", { type: "link", url: "" }],
  ["link of 2001", { type: "link", url: "h".repeat(2001) }],
  ["a 10 MB string link", { type: "link", url: "h".repeat(10 * 1024 * 1024) }],
];

describe("readFrameMessage", () => {
  it.each(good)("reads %s", (_n, input, expected) => {
    expect(readFrameMessage(input)).toEqual(expected);
  });
  it.each(bad)("refuses %s", (_n, input) => {
    expect(readFrameMessage(input)).toBeNull();
  });
  it("never throws on a hostile object", () => {
    const evil = new Proxy({}, { get: () => { throw new Error("boom"); }, ownKeys: () => { throw new Error("boom"); } });
    expect(readFrameMessage(evil)).toBeNull();
    const state = { type: "state", state: new Proxy({}, { ownKeys: () => { throw new Error("boom"); } }) };
    expect(readFrameMessage(state)).toBeNull();
  });
  it("does not carry a prototype key into the state", () => {
    const msg = readFrameMessage(JSON.parse('{"type":"state","state":{"__proto__":1}}'));
    expect(msg).toBeNull();
  });
});

describe("safeLink", () => {
  it.each([
    ["https://a.example/p?q=1#h", "https://a.example/p?q=1#h"],
    ["http://a.example/", "http://a.example/"],
    ["mailto:kai@example.com", "mailto:kai@example.com"],
  ])("lets %s through", (url, out) => expect(safeLink(url)).toBe(out));
  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<script>1</script>",
    "file:///etc/passwd",
    "blob:https://a.example/x",
    "https://user:pw@evil.example/",
    "ftp://a.example/",
    "tel:123",
    "/relative",
    "not a url",
    "",
  ])("refuses %s", (url) => expect(safeLink(url)).toBeNull());
});
