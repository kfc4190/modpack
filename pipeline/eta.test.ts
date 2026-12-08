import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { estimateEta, historyFromDownloadStats } from "./eta.ts";
import { formatEta } from "./util.ts";

describe("eta", () => {
  const history = historyFromDownloadStats(
    JSON.parse(readFileSync(new URL("../fixtures/export/download-stats.json", import.meta.url), "utf8")),
  );

  it("seeds both measured DatHost runs", () => {
    assert.equal(history.samples.length, 2);
    const average = (history.samples[0]!.bytesPerSecond! + history.samples[1]!.bytesPerSecond!) / 2;
    assert.ok(average > 17_000_000 && average < 17_500_000);
    assert.equal(history.samples[0]!.overheadSeconds, null);
  });

  it("estimates a full refresh of this pack from the measured speed", () => {
    const eta = estimateEta({ source: "dathost", bytes: 57_629_131, mods: 8, history });
    assert.ok(eta.bytesPerSecond > 17_000_000);
    assert.ok(eta.seconds > 90 && eta.seconds < 120, `expected about 1.5-2 min, got ${eta.seconds}`);
    assert.match(formatEta(eta.seconds), /minute/);
  });

  it("scales a 300-mod download with the same speed", () => {
    const bytes = Math.round((58_080_151 / 8) * 300);
    const eta = estimateEta({ source: "dathost", bytes, mods: 300, history });
    assert.ok(eta.seconds > 5 * 60 && eta.seconds < 20 * 60, `got ${eta.seconds}`);
  });

  it("is slower on the SSH default when nothing has been measured", () => {
    const fast = estimateEta({ source: "dathost", bytes: 600_000_000, mods: 300, history });
    const slow = estimateEta({ source: "ssh", bytes: 600_000_000, mods: 300, history: { samples: [] } });
    assert.ok(slow.seconds > fast.seconds);
  });
});
