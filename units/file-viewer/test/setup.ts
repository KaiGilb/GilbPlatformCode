// What these tests need from the page: every test leaves the page empty and its spies and stubs put back.
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// jsdom 25 has no `Blob.prototype.arrayBuffer` (the source app's tests run on jsdom 29, which has it). The viewer reads a file's bytes with it,
// so the tests give jsdom's Blob the same method, read through FileReader. Test-infra only.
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

// jsdom has no `URL.createObjectURL` (the source app's test page has one). The tests that look at the addresses stub the two functions
// themselves; the others only need them to exist.
if (typeof URL.createObjectURL !== "function") {
  let made = 0;
  URL.createObjectURL = () => `blob:setup/${++made}`;
  URL.revokeObjectURL = () => undefined;
}
