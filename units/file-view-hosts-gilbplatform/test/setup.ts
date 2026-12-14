// What these tests need from the page: every test leaves the page empty and its spies and stubs put back, and the platform's origin and
// session are set fresh (they are module state of the units this host reads).
import { afterEach, beforeEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { resetBaseOrigin, resetSystemVaultHosts, setBaseOrigin, setSystemVaultHosts } from "@kaigilb/gilbplatformcode-base-origin";
import { resetLwsAuth } from "@kaigilb/gilbplatformcode-lws-session-bridge";

beforeEach(() => {
  setBaseOrigin("https://example.test");
  setSystemVaultHosts([]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetLwsAuth();
  resetBaseOrigin();
  resetSystemVaultHosts();
});

// jsdom 25 has no `Blob.prototype.arrayBuffer` (the viewer reads a file's bytes with it). Test-infra only.
if (typeof Blob !== "undefined" && typeof Blob.prototype.arrayBuffer !== "function") {
  Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

// jsdom has no `URL.createObjectURL`; the tests that look at it stub the two functions themselves.
if (typeof URL.createObjectURL !== "function") {
  let made = 0;
  URL.createObjectURL = () => `blob:setup/${++made}`;
  URL.revokeObjectURL = () => undefined;
}
