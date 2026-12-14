import { readFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import type { SampleRow } from "../src/types";

// vitest runs from the app folder.
const dir = join(process.cwd(), "public", "samples");

export const sampleRows = (): SampleRow[] => JSON.parse(readFileSync(join(dir, "index.json"), "utf8")) as SampleRow[];
export const sampleBytes = (name: string): Uint8Array => new Uint8Array(readFileSync(join(dir, name)));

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
          return new Response(sampleBytes(name) as unknown as BodyInit, { status: 200 });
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
