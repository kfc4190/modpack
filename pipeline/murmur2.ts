/**
 * MurmurHash2 (32-bit, Austin Appleby) and the CurseForge file fingerprint built on it.
 * CurseForge hashes a file after removing the whitespace bytes 9 (tab), 10 (LF), 13 (CR) and 32 (space),
 * with seed 1. The result is an unsigned 32-bit integer.
 */
export function murmur2(data: Uint8Array, seed = 0): number {
  const m = 0x5bd1e995;
  let length = data.length;
  let h = (seed ^ length) >>> 0;
  let i = 0;
  while (length >= 4) {
    let k = (data[i]! | (data[i + 1]! << 8) | (data[i + 2]! << 16) | (data[i + 3]! << 24)) >>> 0;
    k = Math.imul(k, m) >>> 0;
    k = (k ^ (k >>> 24)) >>> 0;
    k = Math.imul(k, m) >>> 0;
    h = (Math.imul(h, m) ^ k) >>> 0;
    i += 4;
    length -= 4;
  }
  switch (length) {
    case 3:
      h = (h ^ (data[i + 2]! << 16)) >>> 0;
    // falls through
    case 2:
      h = (h ^ (data[i + 1]! << 8)) >>> 0;
    // falls through
    case 1:
      h = (h ^ data[i]!) >>> 0;
      h = Math.imul(h, m) >>> 0;
  }
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, m) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return h >>> 0;
}

/** The bytes CurseForge drops before hashing. */
export function stripWhitespace(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length);
  let n = 0;
  for (const byte of data) {
    if (byte === 9 || byte === 10 || byte === 13 || byte === 32) continue;
    out[n++] = byte;
  }
  return out.subarray(0, n);
}

/** CurseForge fingerprint of a file (what POST /v1/fingerprints expects). */
export function curseforgeFingerprint(data: Uint8Array): number {
  return murmur2(stripWhitespace(data), 1);
}
