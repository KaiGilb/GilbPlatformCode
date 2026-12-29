/**
 * The HTTP helpers through their entry file.
 */
import { describe, expect, it } from "vitest";
import { bodyFields, errorResponse, HttpError, ifFound, json, jsonFields } from "./index";

const post = (body: string, type: string) => new Request("https://x.example.test/", { method: "POST", headers: { "content-type": type }, body });

describe("http", () => {
  it("answers JSON, and an error with its status, sentence and headers only", async () => {
    expect(await json(201, { a: 1 }).json()).toEqual({ a: 1 });
    const res = errorResponse(new HttpError(429, "Slow down.", { headers: { "retry-after": "1" }, rule: "cap" }));
    expect([res.status, res.headers.get("retry-after"), res.headers.get("content-type")]).toEqual([429, "1", "application/json"]);
    expect(await res.json()).toEqual({ error: "Slow down." });
  });

  it("turns a 404 into null and lets another refusal through", async () => {
    expect(await ifFound(Promise.reject(new HttpError(404, "Gone.")))).toBeNull();
    await expect(ifFound(Promise.reject(new HttpError(500, "Broken.")))).rejects.toMatchObject({ status: 500 });
  });

  it("reads the fields of a JSON or form body, and answers 400 for a bad one", async () => {
    expect((await jsonFields(post('{"a":"1"}', "application/json")))("a")).toBe("1");
    expect((await bodyFields(post("a=2", "application/x-www-form-urlencoded")))("a")).toBe("2");
    await expect(bodyFields(post("{", "application/json"))).rejects.toMatchObject({ status: 400 });
  });
});
