import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { detectionFromExport, resolveTheme, scoreThemes } from "./theme.ts";
import type { SiteConfig } from "./types.ts";

const config = { theme: "classic" } as SiteConfig;

describe("theme", () => {
  it("uses the real snapshot scores and keeps them ambiguous", () => {
    const detection = detectionFromExport(JSON.parse(readFileSync(new URL("../fixtures/export/theme.json", import.meta.url), "utf8")));
    assert.equal(detection.ambiguous, true);
    assert.equal(detection.dominant, "pvp");
    assert.equal(detection.sharePercent.pvp, 38.6);
    assert.equal(detection.sharePercent.chill, 0);
    const applied = resolveTheme({ detection, config, previousApplied: null });
    assert.equal(applied.applied, "classic");
    assert.equal(applied.needsConfirmation, false);
    assert.equal(applied.selection, "config");
  });

  it("asks for confirmation when auto is ambiguous and does not switch", () => {
    const detection = detectionFromExport(JSON.parse(readFileSync(new URL("../fixtures/export/theme.json", import.meta.url), "utf8")));
    const applied = resolveTheme({ detection, config: { theme: "auto" } as SiteConfig, previousApplied: null });
    assert.equal(applied.applied, "classic");
    assert.equal(applied.needsConfirmation, true);
  });

  it("still scores a clear chill pack when detection is left on auto", () => {
    const detection = scoreThemes({
      mods: [
        {
          name: "Hearth",
          description: "cozy cooking and farming furniture for a cottage kitchen",
          categories: ["food", "decoration"],
          weight: 3,
        },
        { name: "Tea", description: "calm comfort and another pot of tea", categories: ["food"] },
      ],
    });
    assert.equal(detection.dominant, "chill");
    assert.equal(detection.ambiguous, false);
    const applied = resolveTheme({ detection, config: { theme: "auto" } as SiteConfig, previousApplied: null });
    assert.equal(applied.applied, "chill");
    assert.equal(applied.needsConfirmation, false);
  });

  it("can score cosmic without applying it over a fixed classic config", () => {
    const detection = scoreThemes({
      mods: [
        {
          name: "The Shooting Star",
          description: "stellar orbital constellation in deep space, a shooting star over imaginary space",
          categories: [],
          weight: 3,
        },
      ],
    });
    assert.equal(detection.dominant, "cosmic");
    const applied = resolveTheme({ detection, config, previousApplied: null });
    assert.equal(applied.applied, "classic");
    assert.equal(applied.needsConfirmation, false);
  });
});
