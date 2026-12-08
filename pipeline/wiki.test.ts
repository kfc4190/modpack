import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { paginate, wikiFromLang, type TextureFile } from "./wiki.ts";

describe("wiki", () => {
  const root = new URL("../fixtures/export/wiki-content/", import.meta.url);
  const lang = JSON.parse(readFileSync(new URL("shooting-star-lang-en_us.json", root), "utf8")) as Record<string, string>;
  const textureDir = new URL("shooting-star-textures/", root);
  const textures: TextureFile[] = readdirSync(textureDir)
    .filter((name) => name.endsWith(".png"))
    .map((name) => ({ name, relative: name, bytes: readFileSync(join(textureDir.pathname, name)) }));

  const entries = wikiFromLang({
    lang,
    modId: "shooting_star_demo_multi",
    modName: "The Shooting Star (Demo)",
    modSlug: "the-shooting-star-demo",
    textures,
  });

  it("builds items and blocks and no mobs from the real lang file", () => {
    const items = entries.filter((entry) => entry.kind === "item");
    const blocks = entries.filter((entry) => entry.kind === "block");
    const mobs = entries.filter((entry) => entry.kind === "mob");
    assert.ok(items.some((entry) => entry.slug === "stellar-remote"));
    assert.ok(blocks.some((entry) => entry.slug === "gravitia-space-block"));
    assert.equal(mobs.length, 0);
  });

  it("uses the remote lore and a skill line when a block has no tooltip", () => {
    const remote = entries.find((entry) => entry.slug === "stellar-remote");
    assert.match(remote?.description ?? "", /weathered TV remote/);
    assert.ok((remote?.extra.length ?? 0) >= 5);
    const space = entries.find((entry) => entry.slug === "gravitia-space-block");
    assert.match(space?.description ?? "", /Imaginary Space/);
    const cracked = entries.find((entry) => entry.slug === "shield-module-cracked");
    assert.match(cracked?.description ?? "", /Shooting Star protocol/);
  });

  it("picks the item icon and marks tall sheets", () => {
    const remote = entries.find((entry) => entry.slug === "stellar-remote");
    assert.equal(remote?.icon, "stellar_remote_icon.png");
    assert.equal(remote?.sheet, false);
    const lattice = entries.find((entry) => entry.slug === "lattice-edge");
    assert.equal(lattice?.icon, "lattice_edge_0.png");
    assert.equal(lattice?.sheet, true);
  });

  it("paginates a large index", () => {
    const rows = Array.from({ length: 1000 }, (_, index) => index);
    const page = paginate(rows, 3, 24);
    assert.equal(page.pages, 42);
    assert.equal(page.slice[0], 48);
    assert.equal(page.slice.length, 24);
  });
});
