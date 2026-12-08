import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { diffMods } from "./changelog.ts";
import { bump, classifyBump } from "./version.ts";

describe("changelog", () => {
  it("reports added, removed, and updated mods by id", () => {
    const diff = diffMods(
      [
        { id: "a", name: "Alpha", version: "1", slug: "alpha" },
        { id: "b", name: "Beta", version: "1", slug: "beta" },
      ],
      [
        { id: "b", name: "Beta", version: "2", slug: "beta" },
        { id: "c", name: "Gamma", version: "1", slug: "gamma" },
      ],
    );
    assert.equal(diff.added[0]?.id, "c");
    assert.equal(diff.removed[0]?.id, "a");
    assert.equal(diff.updated[0]?.from, "1");
    assert.equal(diff.updated[0]?.version, "2");
  });

  it("bumps major, minor, then patch", () => {
    assert.equal(bump(null, "initial"), "1.0.0");
    assert.equal(
      bump("1.0.0", classifyBump({ hadPrevious: true, minecraftChanged: true, loaderChanged: false, added: 0, removed: 0, updated: 0, configChanged: false })),
      "2.0.0",
    );
    assert.equal(
      bump("1.2.3", classifyBump({ hadPrevious: true, minecraftChanged: false, loaderChanged: false, added: 1, removed: 0, updated: 4, configChanged: false })),
      "1.3.0",
    );
    assert.equal(
      bump("1.3.0", classifyBump({ hadPrevious: true, minecraftChanged: false, loaderChanged: false, added: 0, removed: 0, updated: 1, configChanged: false })),
      "1.3.1",
    );
  });
});
