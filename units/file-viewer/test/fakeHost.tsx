// A fake host for the tests: it stands where the app's file calls stood. `outcomeMock` is the host's `readFile` and `diskMock` is its
// `saveFile`: each test sets what they answer, as the tests of the source set what the app's two file calls answered.
// `fetchMessage` is the sentence-maker of the source's `fileFetchMessage` (src/lib/base/files.ts lines 372-393), copied for the tests.
import type { ReactElement, ReactNode } from "react";
import { render as renderIn, type RenderOptions } from "@testing-library/react";
import { vi } from "vitest";
import { FILE_EMPTY_BODY, FileViewHostContext, type FileFetchOutcome, type FileViewHost } from "../src/host";

export const outcomeMock = vi.fn();
export const diskMock = vi.fn();

function fileFetchMessage(outcome: FileFetchOutcome, name?: string | null): string {
  // A name is quoted wherever it falls; with no name the words are "This file" at the start of a sentence and "this file" inside one.
  const subject = name ? `"${name}"` : "This file";
  const inside = name ? `"${name}"` : "this file";
  switch (outcome.kind) {
    case "ok":
      return `${subject} downloaded.`;
    case "gone":
      return `${subject} is no longer in your vault.`;
    case "unaddressed":
      // We do not know which vault holds it, so we may not say it is absent.
      return `Couldn't tell which vault holds ${inside} — nothing was read, so its bytes may still be there.`;
    case "forbidden":
      // ⛔ NEVER "no longer in your vault": a denial is not an absence.
      return `You're not allowed to read ${inside} right now (${outcome.status}). Sign in, or ask the vault's owner for access.`;
    case "failed":
      if (outcome.detail === FILE_EMPTY_BODY) return `Couldn't download ${inside} — the vault sent no bytes.`;
      return outcome.status === null
        ? `Couldn't reach the vault to download ${inside} — check your connection and try again.`
        : `Couldn't download ${inside} — the vault answered ${outcome.status}.`;
  }
}

export const fakeHost: FileViewHost = {
  readFile: (...a) => outcomeMock(...a),
  saveFile: (...a) => diskMock(...a),
  fetchMessage: fileFetchMessage,
};

export function HostProvider({ children }: { children: ReactNode }) {
  return <FileViewHostContext.Provider value={fakeHost}>{children}</FileViewHostContext.Provider>;
}

/** testing-library's `render`, with the fake host around what is drawn (and around what `rerender` draws). */
export function render(ui: ReactElement, options?: Omit<RenderOptions, "wrapper">) {
  return renderIn(ui, { wrapper: HostProvider, ...options });
}
