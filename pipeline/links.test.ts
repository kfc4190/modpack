import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findCurseForge, findWikiLink, resolveLinks, slugCandidates } from "./links.ts";

const fakeFetch = (routes: Record<string, unknown>) =>
  (async (url: string | URL) => {
    const key = String(url);
    if (!(key in routes)) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(routes[key]), { status: 200 });
  }) as typeof fetch;

describe("install links", () => {
  it("derives slug candidates from the name and the jar", () => {
    const slugs = slugCandidates({ sha1: "x", fileName: "the-shooting-star-demo-1.6.1-fabric.jar", name: "The Shooting Star (Demo)", modId: "shooting_star_demo_multi", modrinthSlug: null });
    assert.ok(slugs.includes("the-shooting-star-demo"));
  });

  it("accepts a CurseForge project only when it has the exact jar", async () => {
    const input = { sha1: "a", fileName: "rimulib-1.3.1-fabric.jar", name: "Rimulib", modId: "rimulib_multi", modrinthSlug: null };
    const good = fakeFetch({ "https://api.cfwidget.com/minecraft/mc-mods/rimulib": { urls: { curseforge: "https://www.curseforge.com/minecraft/mc-mods/rimulib" }, files: [{ name: "rimulib-1.3.1-fabric.jar" }] } });
    assert.equal((await findCurseForge(good, input))?.url, "https://www.curseforge.com/minecraft/mc-mods/rimulib");
    const other = fakeFetch({ "https://api.cfwidget.com/minecraft/mc-mods/rimulib": { urls: { curseforge: "https://www.curseforge.com/minecraft/mc-mods/rimulib" }, files: [{ name: "something-else.jar" }] } });
    assert.equal(await findCurseForge(other, input), null);
  });

  it("reuses cached links without network", async () => {
    const cache = { bySha1: { s: { modrinth: "https://modrinth.com/mod/x", curseforge: null, wiki: null, wikiFrom: null, summary: null, iconUrl: null, metaSource: null, checkedAt: "2026-12-08T00:00:00.000Z", v: 3 } } };
    const noNet = (async () => { throw new Error("no network in this test"); }) as typeof fetch;
    const links = await resolveLinks([{ sha1: "s", fileName: "x.jar", name: "X", modId: "x", modrinthSlug: "x" }], cache, new Date(), noNet);
    assert.equal(links.get("s")?.modrinth, "https://modrinth.com/mod/x");
  });

  it("finds a wiki link in a description and ignores platform links", () => {
    const text = "Join https://discord.gg/abc , docs at https://alexsmobs.fandom.com/wiki/Alex%27s_Mobs_Wiki and https://modrinth.com/mod/x";
    assert.equal(findWikiLink(text), "https://alexsmobs.fandom.com/wiki/Alex%27s_Mobs_Wiki");
    assert.equal(findWikiLink("https://github.com/foo/bar and https://modrinth.com/mod/x"), null);
    assert.equal(findWikiLink('<a href="https://example.com/wiki/start">Wiki</a>'), "https://example.com/wiki/start");
  });
});
