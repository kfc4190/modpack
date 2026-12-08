import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { resolveIdentity } from "./identity.ts";
import { applyIdentity, detectionFromScores } from "./theme.ts";

const routes = (map: Record<string, unknown>) =>
  (async (url: string | URL) => {
    const hit = Object.entries(map).find(([key]) => String(url).startsWith(key));
    return hit ? new Response(JSON.stringify(hit[1]), { status: 200 }) : new Response("no", { status: 404 });
  }) as typeof fetch;

describe("declared identity", () => {
  const close = detectionFromScores({ horror: 149, chill: 124, pvp: 65, adventure: 47, magic: 40, tech: 16 }, "test");
  it("decides a close race when the name and description carry theme words", () => {
    assert.equal(close.ambiguous, true);
    const result = applyIdentity(close, "Cave Horror Project 1. Best horror modpack with quests and story!");
    assert.equal(result.dominant, "horror");
    assert.equal(result.ambiguous, false);
    assert.equal(result.identity?.used, true);
    assert.ok((result.identity?.modOnlySharePercent.horror ?? 0) < 45);
  });
  it("leaves the mod scores alone when the identity has no theme words", () => {
    const result = applyIdentity(close, "Project Alpha. A pack.");
    assert.equal(result.identity?.used, false);
    assert.equal(result.dominant, close.dominant);
  });
  it("only records the identity when the mods were already clear", () => {
    const clear = detectionFromScores({ horror: 300, chill: 20 }, "test");
    assert.equal(applyIdentity(clear, "A cozy farming pack").identity?.used, false);
  });
  it("accepts a page only when its title matches, and falls back to config otherwise", async () => {
    const dir = mkdtempSync(join(tmpdir(), "identity-"));
    const found = await resolveIdentity(
      { name: "Cave Horror Project 1", modrinthSlug: "chp" },
      new Date(),
      join(dir, "a.json"),
      routes({ "https://api.modrinth.com/v2/project/chp": { slug: "chp", title: "Cave Horror Project 1", description: "Best horror modpack", project_type: "modpack" } }),
    );
    assert.equal(found.source, "modrinth");
    assert.equal(found.pageUrl, "https://modrinth.com/modpack/chp");
    const wrong = await resolveIdentity(
      { name: "Cave Horror Project 1", description: "Owner text", lookup: true },
      new Date(),
      join(dir, "b.json"),
      routes({ "https://api.modrinth.com/v2/search": { hits: [{ slug: "other", title: "Something else", description: "x", project_type: "modpack" }] } }),
    );
    assert.equal(wrong.source, "config");
    assert.equal(wrong.verified, false);
    assert.equal(wrong.description, "Owner text");
  });
});
