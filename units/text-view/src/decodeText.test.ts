import { describe, expect, it } from "vitest";
import { decodeText } from "./decodeText";

const buf = (bytes: number[]): ArrayBuffer => new Uint8Array(bytes).buffer;

describe("decodeText", () => {
  it("reads UTF-8", () => {
    expect(decodeText(new TextEncoder().encode("héllo €").buffer as ArrayBuffer)).toEqual({ text: "héllo €", encoding: "utf-8" });
  });
  it("drops a UTF-8 BOM", () => {
    expect(decodeText(buf([0xef, 0xbb, 0xbf, 0x68, 0x69]))).toEqual({ text: "hi", encoding: "utf-8" });
  });
  it("reads UTF-16 little and big endian by BOM", () => {
    expect(decodeText(buf([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]))).toEqual({ text: "hi", encoding: "utf-16le" });
    expect(decodeText(buf([0xfe, 0xff, 0x00, 0x68, 0x00, 0x69]))).toEqual({ text: "hi", encoding: "utf-16be" });
  });
  it("falls back to windows-1252 when the bytes are not UTF-8", () => {
    expect(decodeText(buf([0x63, 0x61, 0x66, 0xe9]))).toEqual({ text: "café", encoding: "windows-1252" });
  });
  it("refuses binary: a NUL in the first 8 KB without a UTF-16 BOM", () => {
    expect(decodeText(buf([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01]))).toBeNull();
  });
  it("accepts an empty file as empty text", () => {
    expect(decodeText(buf([]))).toEqual({ text: "", encoding: "utf-8" });
  });
});
