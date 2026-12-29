/** The parts of each helper the other tests do not reach. */
import { describe, expect, it } from "vitest";
import { bodyFields, HttpError, jsonFields } from "./index";

const post = (body: string, type: string) => new Request("https://x.example.test/", { method: "POST", headers: { "content-type": type }, body });

describe("HttpError", () => {
  it("has no headers, rule or cause unless given", () => {
    const bare = new HttpError(400, "No.");
    expect([bare.name, bare.headers, bare.rule, "cause" in bare]).toEqual(["HttpError", {}, null, false]);
    const cause = new Error("why");
    const full = new HttpError(409, "No.", { rule: "once", cause });
    expect([full.rule, full.cause]).toEqual(["once", cause]);
  });
});

describe("body fields", () => {
  it("reads the content type whatever its case", async () => {
    expect((await bodyFields(post('{"a":"1"}', "Application/JSON; charset=utf-8")))("a")).toBe("1");
  });

  it("answers undefined for a field that is not there, and for a body that is not an object", async () => {
    expect((await bodyFields(post("a=2", "application/x-www-form-urlencoded")))("b")).toBeUndefined();
    expect((await jsonFields(post("null", "application/json")))("a")).toBeUndefined();
    expect((await jsonFields(post("7", "application/json")))("a")).toBeUndefined();
  });

  it("says which kind of body it wanted", async () => {
    await expect(jsonFields(post("{", "application/json"))).rejects.toThrow("The body must be JSON.");
    await expect(bodyFields(post("x", "text/plain"))).rejects.toThrow("The body must be JSON or a form.");
  });
});
