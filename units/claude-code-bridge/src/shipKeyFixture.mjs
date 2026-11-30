// Test helper (no tests here): builds OpenSSH private-key FILES for the ship-key tests, entirely at run time from random bytes.
// Nothing here is a real credential: the bytes are random, the key was never used anywhere, and no literal in this source looks like a key to a scanner
// (the armor lines are assembled from pieces). The structure is the `openssh-key-v1` layout that ssh-keygen writes for an unencrypted ed25519 key.
import crypto from "node:crypto";

const DASH = "-".repeat(5);
export const KEY_BEGIN = `${DASH}BEGIN OPENSSH PRIVATE ${"KEY"}${DASH}`;
export const KEY_END = `${DASH}END OPENSSH PRIVATE ${"KEY"}${DASH}`;
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const str = (b) => Buffer.concat([u32(b.length), Buffer.isBuffer(b) ? b : Buffer.from(b)]);

/**
 * Builds one key file's text. `cipher` other than "none" makes the file look passphrase-protected; `count` is the number of keys in it.
 * @param {{ cipher?: string, count?: number, pub?: Buffer }} [o]
 * @returns {{ text: string, fingerprint: string, pubBlob: Buffer }} the file text and the fingerprint ssh-keygen -l would print for it
 */
export function makeOpenSshKey(o = {}) {
  const raw = o.pub ?? crypto.randomBytes(32);
  const pubBlob = Buffer.concat([str("ssh-ed25519"), str(raw)]);
  const priv = Buffer.concat([u32(7), u32(7), str("ssh-ed25519"), str(raw), str(crypto.randomBytes(64)), str("test"), Buffer.from([1, 2, 3])]);
  const count = o.count ?? 1;
  const body = Buffer.concat([Buffer.from("openssh-key-v1\0", "latin1"), str(o.cipher ?? "none"), str("none"), str(""), u32(count), ...Array.from({ length: count }, () => str(pubBlob)), str(priv)]);
  const b64 = body.toString("base64").replace(/(.{70})/g, "$1\n").replace(/\n$/, "");
  const fingerprint = "SHA256:" + crypto.createHash("sha256").update(pubBlob).digest("base64").replace(/=+$/, "");
  return { text: `${KEY_BEGIN}\n${b64}\n${KEY_END}\n`, fingerprint, pubBlob };
}
