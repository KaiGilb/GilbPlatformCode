import { readFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import type { SampleRow } from "../src/types";

// vitest runs from the app folder.
const dir = join(process.cwd(), "public", "samples");

export const sampleRows = (): SampleRow[] => JSON.parse(readFileSync(join(dir, "index.json"), "utf8")) as SampleRow[];
export const sampleBytes = (name: string): Uint8Array => new Uint8Array(readFileSync(join(dir, name)));

/**
 * A Response whose `blob()` gives the page's own (jsdom) Blob. Node's `Response` makes a Node Blob, and jsdom's `new Blob([nodeBlob])` (what the fake
 * host does to set the listed media type) does not take a Node Blob as a part on Node 22: it writes "[object Blob]" as the file's bytes, so the text
 * file read "[object Blob]" and the picture's bytes were no PNG. In a browser both Blobs are one class, so this is test infrastructure only.
 */
function sampleResponse(bytes: Uint8Array): Response {
  const res = new Response(bytes as unknown as BodyInit, { status: 200 });
  res.blob = async () => new Blob([bytes as unknown as BlobPart]);
  return res;
}

/** Every address the page asks for: the samples from disk, the made-up licences file, anything else 404 (and noted). */
export function stubPage(): { asked: string[] } {
  const asked: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      asked.push(url);
      const m = /\/samples\/([^/?#]+)$/.exec(url);
      if (m) {
        const name = decodeURIComponent(m[1]!);
        try {
          return sampleResponse(sampleBytes(name));
        } catch {
          return new Response("", { status: 404 });
        }
      }
      if (url.endsWith("licences.json")) {
        return new Response(JSON.stringify({ packages: [{ name: "made-up-part", version: "1.0.0", license: "MIT", source: "https://example.test/made-up", text: "t1" }], texts: { t1: "Permission is granted, made up for the test." } }), { status: 200 });
      }
      return new Response("", { status: 404 });
    }),
  );
  return { asked };
}
