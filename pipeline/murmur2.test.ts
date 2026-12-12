import { test } from "node:test";
import assert from "node:assert/strict";
import { curseforgeFingerprint, murmur2, stripWhitespace } from "./murmur2.ts";

test("murmur2 passes the SMHasher verification value (0x27864C1E)", () => {
  // SMHasher VerificationTest: hash keys {}, {0}, {0,1}, ... {0..254} with seed 256 - i,
  // concatenate the little-endian hashes, hash that with seed 0.
  const hashes = new Uint8Array(256 * 4);
  const key = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    key[i] = i;
    const h = murmur2(key.subarray(0, i), 256 - i);
    hashes[i * 4] = h & 0xff;
    hashes[i * 4 + 1] = (h >>> 8) & 0xff;
    hashes[i * 4 + 2] = (h >>> 16) & 0xff;
    hashes[i * 4 + 3] = (h >>> 24) & 0xff;
  }
  assert.equal(murmur2(hashes, 0), 0x27864c1e);
});

test("murmur2 known vectors", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  assert.equal(murmur2(new Uint8Array(0), 0), 0);
  assert.equal(murmur2(new Uint8Array(0), 1), 0x5bd15e36);
  // Cross-checked against the independent C implementation in the "murmurhash2" Python package.
  assert.equal(murmur2(enc("a"), 1), 626045324);
  assert.equal(murmur2(enc("abc"), 1), 1621425345);
  assert.equal(murmur2(enc("abcd"), 1), 3376380438);
  assert.equal(murmur2(enc("hello world"), 1), 2213174766);
  assert.equal(murmur2(Uint8Array.from({ length: 200 }, (_, i) => i), 1), 4222264510);
});

test("CurseForge fingerprint ignores tabs, newlines, carriage returns and spaces", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  assert.deepEqual([...stripWhitespace(enc("a b\tc\r\nd"))], [...enc("abcd")]);
  assert.equal(curseforgeFingerprint(enc("a b\tc\r\nd")), murmur2(enc("abcd"), 1));
  assert.equal(curseforgeFingerprint(enc(" \n\t\r")), murmur2(new Uint8Array(0), 1));
  // Other control bytes (e.g. 11, 12) are kept.
  assert.notEqual(curseforgeFingerprint(new Uint8Array([11, 12])), curseforgeFingerprint(new Uint8Array(0)));
});
