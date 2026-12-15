// Every test leaves the page empty and its stubs put back. jsdom 25 lacks two things the viewer uses; test-infra only.
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { clearFileBytes } from "@kaigilb/gilbplatformcode-file-viewer";

afterEach(() => {
  cleanup();
  clearFileBytes();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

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
if (typeof URL.createObjectURL !== "function") {
  let made = 0;
  URL.createObjectURL = () => `blob:setup/${++made}`;
  URL.revokeObjectURL = () => undefined;
}
