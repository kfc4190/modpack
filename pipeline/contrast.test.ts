import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

function channel(hex: string, index: number): number {
  const value = parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function contrast(a: string, b: string): number {
  const lum = (hex: string) => 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
  const lighter = Math.max(lum(a), lum(b));
  const darker = Math.min(lum(a), lum(b));
  return (lighter + 0.05) / (darker + 0.05);
}

describe("skin contrast", () => {
  const css = readFileSync(new URL("../src/styles/skins.css", import.meta.url), "utf8");
  const blocks = [...css.matchAll(/\[data-skin="([^"]+)"\]\s*\{([^}]+)\}/g)];

  it("gives every skin readable text, links, buttons, and banners", () => {
    assert.ok(blocks.length >= 7);
    for (const match of blocks) {
      const name = match[1];
      const body = match[2] ?? "";
      const token = (key: string) => {
        const found = body.match(new RegExp(`${key}:\\s*(#[0-9a-fA-F]{6})`));
        assert.ok(found?.[1], `${name} missing ${key}`);
        return found[1].toLowerCase();
      };
      const pairs: Array<[string, string, string]> = [
        ["text", token("--text"), token("--bg")],
        ["muted", token("--muted"), token("--bg")],
        ["link", token("--link"), token("--bg")],
        ["button", token("--button-text"), token("--button-bg")],
        ["card", token("--text"), token("--card")],
        ["header", token("--header-text"), token("--header-bg")],
        ["banner", token("--banner-text"), token("--banner-bg")],
      ];
      for (const [label, foreground, background] of pairs) {
        const ratio = contrast(foreground, background);
        assert.ok(ratio >= 4.5, `${name} ${label} contrast ${ratio.toFixed(2)} (${foreground} on ${background})`);
      }
    }
  });
});
