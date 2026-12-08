import { createHash } from "node:crypto";
import { deflateSync, crc32 } from "node:zlib";

export function sha1(buf: Buffer | Uint8Array): string {
  return createHash("sha1").update(buf).digest("hex");
}

export function sha512(buf: Buffer | Uint8Array): string {
  return createHash("sha512").update(buf).digest("hex");
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(iso));
}

export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "a little while";
  if (seconds < 90) return "about a minute";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (rem === 0) return hours === 1 ? "about 1 hour" : `about ${hours} hours`;
  return `about ${hours} hour ${rem} minutes`;
}

export function formatSpeed(bytesPerSecond: number): string {
  return `${(bytesPerSecond / 1_000_000).toFixed(1)} MB/s`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/** Glob with `*` (one path segment) and `**` (anything). */
export function matchGlob(pattern: string, path: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\u0000/g, ".*");
  return new RegExp(`^${escaped}$`).test(path);
}

export function includedPath(path: string, include: string[], exclude: string[]): boolean {
  const ok = include.length === 0 || include.some((p) => matchGlob(p, path));
  if (!ok) return false;
  return !exclude.some((p) => matchGlob(p, path));
}

export function pngSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const start = y * (1 + width * 4);
    raw[start] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, start + 1);
  }
  const idat = deflateSync(raw);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = crc32(Buffer.concat([head.subarray(4), data]));
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc >>> 0, 0);
  return Buffer.concat([head, data, tail]);
}

/** Original 32×32 grass-and-dirt mark. Not a Mojang texture. */
export function faviconPng(): Buffer {
  const w = 32;
  const rgba = new Uint8Array(w * w * 4);
  const set = (x: number, y: number, hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const i = (y * w + x) * 4;
    rgba[i] = (n >> 16) & 255;
    rgba[i + 1] = (n >> 8) & 255;
    rgba[i + 2] = n & 255;
    rgba[i + 3] = 255;
  };
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const edge = x < 2 || y < 2 || x > 29 || y > 29;
      if (edge) set(x, y, "#2A2A2A");
      else if (y < 12) set(x, y, (x + y) % 5 === 0 ? "#3E6B1C" : "#5B8C2A");
      else if (y === 12) set(x, y, "#2F6A16");
      else set(x, y, (x * 3 + y) % 7 === 0 ? "#5A3A22" : "#6B4423");
    }
  }
  return encodePng(w, w, rgba);
}

/** Generic mob mark used when a mob has no spawn egg or texture. */
export function genericMobPng(): Buffer {
  const w = 16;
  const rgba = new Uint8Array(w * w * 4);
  const set = (x: number, y: number, hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const i = (y * w + x) * 4;
    rgba[i] = (n >> 16) & 255;
    rgba[i + 1] = (n >> 8) & 255;
    rgba[i + 2] = n & 255;
    rgba[i + 3] = 255;
  };
  for (let y = 2; y < 14; y++) {
    for (let x = 3; x < 13; x++) set(x, y, "#C6C6C6");
  }
  for (const [x, y] of [
    [5, 6],
    [6, 6],
    [9, 6],
    [10, 6],
    [6, 10],
    [7, 10],
    [8, 10],
    [9, 10],
  ]) {
    set(x, y, "#1A1A1A");
  }
  return encodePng(w, w, rgba);
}
