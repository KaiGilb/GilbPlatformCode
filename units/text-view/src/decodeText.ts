/** Bytes to text: a BOM decides first, then strict UTF-8, then windows-1252. Null when the bytes are not text. */
export function decodeText(bytes: ArrayBuffer): { text: string; encoding: string } | null {
  const u8 = new Uint8Array(bytes);
  if (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
    return { text: new TextDecoder("utf-8").decode(u8.subarray(3)), encoding: "utf-8" };
  }
  if (u8[0] === 0xff && u8[1] === 0xfe) {
    return { text: new TextDecoder("utf-16le").decode(u8.subarray(2)), encoding: "utf-16le" };
  }
  if (u8[0] === 0xfe && u8[1] === 0xff) {
    return { text: new TextDecoder("utf-16be").decode(u8.subarray(2)), encoding: "utf-16be" };
  }
  // A NUL this early means a binary file (UTF-16 without a BOM looks the same, and is also refused).
  const head = Math.min(u8.length, 8192);
  for (let i = 0; i < head; i++) if (u8[i] === 0) return null;
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(u8), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(u8), encoding: "windows-1252" };
  }
}
