import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emptyRegistry } from "./jarcontent.ts";
import { infoboxImage, introFromWikitext, norm, parseInfobox } from "./extwiki.ts";
import { packLinks } from "./run.ts";
import { entityImages, parseRecipe, textureFor } from "./wikiresolve.ts";

const png = new Uint8Array([1]);

describe("wiki texture resolution", () => {
  it("follows item models and never guesses from names", () => {
    const reg = emptyRegistry();
    reg.textures.set("m:item/gem_blue", png);
    reg.textures.set("m:item/gem", png);
    reg.models.set("m:item/gem", { parent: "minecraft:item/generated", textures: { layer0: "m:item/gem_blue" } });
    assert.equal(textureFor(reg, "item", "m", "gem"), "m:item/gem_blue");
    // "stone" must not pick "stone_pickaxe" by prefix
    reg.textures.set("m:item/stone_pickaxe", png);
    assert.equal(textureFor(reg, "item", "m", "stone"), null);
  });

  it("resolves block textures through the block item model and skips vanilla textures", () => {
    const reg = emptyRegistry();
    reg.textures.set("m:block/lamp_side", png);
    reg.models.set("m:item/lamp", { parent: "m:block/lamp" });
    reg.models.set("m:block/lamp", { parent: "minecraft:block/cube_column", textures: { end: "minecraft:block/stone", side: "m:block/lamp_side" } });
    assert.equal(textureFor(reg, "block", "m", "lamp"), "m:block/lamp_side");
    reg.models.set("m:item/plain", { parent: "m:block/plain" });
    reg.models.set("m:block/plain", { parent: "minecraft:block/cube_all", textures: { all: "minecraft:block/oak_planks" } });
    assert.equal(textureFor(reg, "block", "m", "plain"), null);
  });

  it("only returns an entity texture sheet on an exact name", () => {
    const reg = emptyRegistry();
    reg.textures.set("m:entity/ghoul/ghoul", png);
    reg.textures.set("m:entity/ghoul_king", png);
    assert.equal(entityImages(reg, "m", "ghoul").sheet, "m:entity/ghoul/ghoul");
    assert.equal(entityImages(reg, "m", "king").sheet, null);
  });
});

describe("recipes", () => {
  const reg = emptyRegistry();
  reg.tags.set("m:planks", ["m:oak", "#m:more"]);
  reg.tags.set("m:more", ["m:birch"]);
  const title = (id: string) => id.split(":")[1]!;
  const icon = (id: string) => (id === "m:birch" ? "wiki-icons/m__item__birch.png" : null);
  it("lays out a shaped recipe on a 3x3 grid", () => {
    const parsed = parseRecipe(reg, { type: "minecraft:crafting_shaped", pattern: ["XX", "X "], key: { X: { item: "m:stick" } }, result: { item: "m:axe", count: 2 } }, title, icon)!;
    assert.equal(parsed.result.id, "m:axe");
    assert.equal(parsed.recipe.count, 2);
    assert.deepEqual(parsed.recipe.grid!.map((s) => Boolean(s)), [true, true, false, true, false, false, false, false, false]);
  });
  it("expands tags and prefers an ingredient with an icon", () => {
    const parsed = parseRecipe(reg, { type: "minecraft:crafting_shapeless", ingredients: [{ tag: "m:planks" }], result: { item: "m:chest" } }, title, icon)!;
    const slot = parsed.recipe.grid![0]!;
    assert.equal(slot.id, "m:birch");
    assert.equal(slot.icon, "wiki-icons/m__item__birch.png");
    assert.equal(slot.alts, 2);
  });
  it("reads cooking recipes and ignores unknown types", () => {
    const smelt = parseRecipe(reg, { type: "minecraft:smelting", ingredient: { item: "m:ore" }, result: "m:ingot", cookingtime: 200, experience: 0.7 }, title, icon)!;
    assert.equal(smelt.recipe.note, "10 s · 0.7 XP");
    assert.equal(parseRecipe(reg, { type: "m:custom_machine" }, title, icon), null);
  });
});

describe("external wiki parsing", () => {
  it("reads infobox facts and strips markup and file names", () => {
    const text = "{{Infobox mob\n|image = Crocodile.png\n|health = 30 [[File:Heart.png|20px]] (x 15)\n|spawn = *River\n*Swamp\n|drops = [[Crocodile Scute|Scutes]]\n}}\nCrocodiles are placatable mobs from the river.";
    const facts = parseInfobox(text);
    assert.equal(facts.find((f) => f.label === "Santé")?.value, "30 (x 15)");
    assert.match(facts.find((f) => f.label === "Apparition")!.value, /River/);
    assert.equal(facts.find((f) => f.label === "Butin")?.value, "Scutes");
    assert.equal(infoboxImage(text), "Crocodile.png");
    assert.match(introFromWikitext(text), /^Crocodiles are placatable mobs/);
  });
  it("normalizes titles for matching", () => {
    assert.equal(norm("Farmer's Delight"), norm("farmers delight"));
  });
});

describe("pack download links", () => {
  const identity = { curseforgeUrl: "https://www.curseforge.com/minecraft/modpacks/x", modrinthUrl: "https://modrinth.com/modpack/x", verified: true };
  it("uses the verified identity pages, CurseForge first, and hides what is not found", () => {
    assert.deepEqual(packLinks({ curseforge: "auto", modrinth: "auto" }, identity), { curseforge: identity.curseforgeUrl, modrinth: identity.modrinthUrl });
    assert.deepEqual(packLinks({ curseforge: "auto", modrinth: "auto" }, { ...identity, modrinthUrl: null }), { curseforge: identity.curseforgeUrl, modrinth: null });
    assert.deepEqual(packLinks({ curseforge: "auto", modrinth: "auto" }, null), { curseforge: null, modrinth: null });
    assert.deepEqual(packLinks({ curseforge: "", modrinth: "https://modrinth.com/modpack/y" }, identity), { curseforge: null, modrinth: "https://modrinth.com/modpack/y" });
    // Custom pack with no public page: both buttons hidden even when an old lookup found pages.
    assert.deepEqual(packLinks({ curseforge: "", modrinth: "" }, identity), { curseforge: null, modrinth: null });
  });
});
