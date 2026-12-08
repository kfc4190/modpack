import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { emptyRegistry, readJar, type JarContent, type Registry } from "./jarcontent.ts";
import { loadExternal, type ExtLookup, type WikiSource } from "./extwiki.ts";
import { clean, prose, type WikiEntry, type WikiKind } from "./wiki.ts";
import { entityImages, nsId, parseRecipe, prettyId, textureFor, type Recipe } from "./wikiresolve.ts";
import { pngSize, slugify } from "./util.ts";

export type WikiStats = {
  entries: number;
  items: number;
  blocks: number;
  mobs: number;
  withIcon: number;
  placeholders: number;
  recipes: number;
  entriesWithRecipe: number;
  withExternalPage: number;
  iconsFixed: number;
  iconsDropped: number;
  iconsKept: number;
  mobsRender: number;
  mobsWikiImage: number;
  mobsEgg: number;
  mobsNoImage: number;
  externalBySource: Record<string, number>;
};

type ModInput = { name: string; modId: string; bytes?: Uint8Array };

const texFile = (id: string) => `wiki-icons/${id.replace(/[:/]/g, "__")}.png`;

function biomeText(raw: string): string {
  return raw.startsWith("#") ? prettyId(raw.replace(/^#/, "").replace(/^[^:]*:(is_|in_)?/, "")) : prettyId(raw);
}

function lootTitles(reg: Registry, ids: string[], title: (id: string) => string): string {
  return ids.slice(0, 6).map(title).join(", ");
}

export async function buildJarWiki(input: {
  mods: ModInput[];
  minecraft: string;
  publicDir: string;
  dataDir: string;
  sources: WikiSource[];
  extCacheDir: string;
  oldEntries?: WikiEntry[];
  offline?: boolean;
}): Promise<{ entries: WikiEntry[]; modExternal: Map<string, ExtLookup>; stats: WikiStats }> {
  const reg = emptyRegistry();
  const contents: { mod: ModInput; content: JarContent }[] = [];
  for (const mod of input.mods) {
    if (!mod.bytes) continue;
    contents.push({ mod, content: readJar(mod.bytes, input.minecraft, reg) });
  }
  const allLang: Record<string, string> = {};
  for (const { content } of contents) Object.assign(allLang, content.lang);

  const title = (id: string): string => {
    const [ns, ...rest] = nsId(id).split(":");
    const key = rest.join(":").replace(/\//g, ".");
    return allLang[`item.${ns}.${key}`] ?? allLang[`block.${ns}.${key}`] ?? prettyId(id);
  };

  // Textures actually used by the site: id -> crop animation strips or keep as is.
  const used = new Map<string, "crop" | "raw">();
  const texCache = new Map<string, string | null>();
  const iconOf = (kind: "item" | "block", ns: string, path: string): string | null => {
    const key = `${kind}:${ns}:${path}`;
    if (texCache.has(key)) return texCache.get(key)!;
    const tex = textureFor(reg, kind, ns, path);
    const ok = tex && pngSize(Buffer.from(reg.textures.get(tex)!)) ? tex : null;
    if (ok && !used.has(ok)) used.set(ok, "crop");
    const rel = ok ? texFile(ok) : null;
    texCache.set(key, rel);
    return rel;
  };
  const iconForId = (id: string): string | null => {
    const [ns, ...rest] = nsId(id).split(":");
    return iconOf("item", ns!, rest.join(":"));
  };

  // Recipes by result item.
  const recipesBy = new Map<string, Recipe[]>();
  const typeRank: Record<string, number> = { shaped: 0, shapeless: 1, smithing: 2, smelting: 3, blasting: 4, smoking: 5, campfire: 6, stonecutting: 7 };
  for (const raw of reg.recipes.values()) {
    const parsed = parseRecipe(reg, raw, title, iconForId);
    if (!parsed) continue;
    const list = recipesBy.get(parsed.result.id) ?? [];
    if (list.length < 3) list.push(parsed.recipe);
    recipesBy.set(parsed.result.id, list);
  }
  for (const list of recipesBy.values()) list.sort((a, b) => (typeRank[a.type] ?? 9) - (typeRank[b.type] ?? 9));

  const spawnsBy = new Map<string, Set<string>>();
  for (const s of reg.spawns) {
    const set = spawnsBy.get(nsId(s.entity)) ?? new Set<string>();
    for (const b of s.biomes) if (b) set.add(biomeText(b));
    spawnsBy.set(nsId(s.entity), set);
  }

  const entries: WikiEntry[] = [];
  const taken = new Set<string>();
  const entityEggs = new Set<string>();
  const titles = new Set<string>();
  for (const { mod, content } of contents) {
    const modSlug = slugify(mod.name);
    for (const [key, name] of Object.entries(content.lang)) {
      const m = key.match(/^(item|block|entity)\.([a-z0-9_-]+)\.([a-z0-9_]+)$/);
      if (!m) continue;
      const [, kk, ns, path] = m as unknown as [string, string, string, string];
      // Tooltip and description keys ("item.ns.thing.desc") belong to the thing, they are not entries.
      if (/\.(desc|description|lore|lore2|lore1|tooltip|info|name|title|subtitle|text|message)$/.test(path) || /\.\d+$/.test(path)) continue;
      const kind: WikiKind = kk === "item" ? "item" : kk === "block" ? "block" : "mob";
      const pathId = path.replace(/\./g, "/");
      const id = `${ns}:${pathId}`;
      if (typeof name !== "string" || !name.replace(/§./g, "").trim()) continue;
      const shownName = name.replace(/§./g, "").trim();
      if (kind === "mob") {
        const hasEgg = Boolean(content.lang[`item.${ns}.${path}_spawn_egg`]);
        if (!hasEgg && !reg.loot.has(id) && !spawnsBy.has(id)) continue;
        entityEggs.add(id);
      }
      if (kind === "mob") {
        if (titles.has(`${modSlug}|${shownName}`)) continue;
        titles.add(`${modSlug}|${shownName}`);
      }
      let slug = slugify(path);
      if (taken.has(`${kind}:${slug}`)) slug = `${slug}-${modSlug}`;
      if (taken.has(`${kind}:${slug}`)) continue;
      taken.add(`${kind}:${slug}`);
      const entry: WikiEntry = {
        kind, slug, title: shownName, modId: mod.modId, modName: mod.name, modSlug,
        description: prose(content.lang, key) ?? "", icon: null, sheet: false, extra: [], id,
        recipes: [], facts: [], image: null, sheetImage: null, wiki: null,
      };
      if (kind === "item" || kind === "block") {
        entry.icon = iconOf(kind, ns, pathId);
        entry.recipes = recipesBy.get(id) ?? [];
      } else {
        const { egg, sheet } = entityImages(reg, ns, pathId);
        const eggOk = egg && pngSize(Buffer.from(reg.textures.get(egg)!)) ? egg : null;
        if (eggOk) {
          if (!used.has(eggOk)) used.set(eggOk, "crop");
          entry.image = { src: texFile(eggOk), kind: "egg", credit: null };
        }
        if (sheet && pngSize(Buffer.from(reg.textures.get(sheet)!))) {
          used.set(sheet, "raw");
          entry.sheetImage = texFile(sheet);
        }
        const drops = reg.loot.get(id) ?? [];
        if (drops.length) entry.facts!.push({ label: "Butin", value: lootTitles(reg, drops, title) });
        const biomes = [...(spawnsBy.get(id) ?? [])];
        if (biomes.length) entry.facts!.push({ label: "Apparition", value: biomes.slice(0, 8).join(", ") });
      }
      entries.push(entry);
    }
  }

  // External wikis: only the entries of the mods a source documents, matched by title.
  const wanted = new Map<string, { title: string; kind: string }[]>();
  for (const source of input.sources) {
    const list: { title: string; kind: string }[] = [];
    for (const e of entries) if (source.mods.includes(e.modSlug)) list.push({ title: e.title, kind: e.kind });
    for (const mod of input.mods) if (source.mods.includes(slugify(mod.name))) list.push({ title: mod.name, kind: "mod" });
    wanted.set(source.id, list);
  }
  const external = input.offline ? new Map() : await loadExternal({ sources: input.sources, wanted, cacheDir: input.extCacheDir, publicDir: input.publicDir });
  const modExternal = new Map<string, ExtLookup>();
  const externalBySource: Record<string, number> = {};
  for (const source of input.sources) {
    const hits = external.get(source.id);
    if (!hits) continue;
    for (const e of entries) {
      if (!source.mods.includes(e.modSlug)) continue;
      const hit = hits.get(`${e.kind}|${e.title}`);
      if (!hit) continue;
      e.wiki = { url: hit.page.url, title: hit.page.title, source: source.name, sourceId: source.id, license: source.license, licenseUrl: source.licenseUrl };
      externalBySource[source.name] = (externalBySource[source.name] ?? 0) + 1;
      if (!e.description && hit.page.extract) e.description = hit.page.extract;
      const have = new Set((e.facts ?? []).map((f) => f.label));
      const ext = hit.page.facts.filter((f: { label: string }) => !have.has(f.label));
      e.facts = [...ext, ...(e.facts ?? [])];
      const img = hit.page.image;
      if (img && (e.kind === "mob" || !e.icon)) {
        if (e.kind !== "mob" || img.kind === "render" || !e.image || e.image.kind !== "render") {
          e.image = { src: img.local, kind: img.kind, credit: img.credit };
        }
      }
    }
    for (const mod of input.mods) {
      const hit = source.mods.includes(slugify(mod.name)) ? hits.get(`mod|${mod.name}`) : undefined;
      if (hit) modExternal.set(slugify(mod.name), hit);
    }
  }

  // Write the textures the site uses (animation strips cropped to their first frame).
  const iconDir = join(input.publicDir, "wiki-icons");
  const oldHash = new Map<string, string>();
  for (const e of input.oldEntries ?? []) {
    if (!e.icon || oldHash.has(e.icon)) continue;
    const file = join(input.publicDir, e.icon);
    if (existsSync(file)) oldHash.set(e.icon, createHash("sha1").update(readFileSync(file)).digest("hex"));
  }
  rmSync(iconDir, { recursive: true, force: true });
  mkdirSync(iconDir, { recursive: true });
  const finalPath = new Map<string, string | null>();
  for (const [id, mode] of used) {
    const bytes = Buffer.from(reg.textures.get(id)!);
    const size = pngSize(bytes)!;
    let out: Buffer = bytes;
    try {
      if (mode === "crop" && size.height > size.width) out = await sharp(bytes).extract({ left: 0, top: 0, width: size.width, height: size.width }).png().toBuffer() as Buffer;
      writeFileSync(join(input.publicDir, texFile(id)), out);
      finalPath.set(id, texFile(id));
    } catch {
      finalPath.set(id, null);
    }
  }
  // A texture that failed to write must not stay referenced.
  const broken = new Set([...finalPath].filter(([, v]) => v === null).map(([k]) => texFile(k)));
  if (broken.size) {
    for (const e of entries) {
      if (e.icon && broken.has(e.icon)) e.icon = null;
      if (e.image && broken.has(e.image.src)) e.image = null;
      if (e.sheetImage && broken.has(e.sheetImage)) e.sheetImage = null;
    }
  }

  // Compare with the previous wiki: which icons were wrong (changed), dropped, or kept.
  const stats: WikiStats = {
    entries: entries.length, items: 0, blocks: 0, mobs: 0, withIcon: 0, placeholders: 0, recipes: 0, entriesWithRecipe: 0,
    withExternalPage: 0, iconsFixed: 0, iconsDropped: 0, iconsKept: 0, mobsRender: 0, mobsWikiImage: 0, mobsEgg: 0, mobsNoImage: 0, externalBySource,
  };
  const old = new Map((input.oldEntries ?? []).map((e) => [`${e.kind}:${e.slug}`, e]));
  const sha = (b: Buffer) => createHash("sha1").update(b).digest("hex");
  for (const e of entries) {
    if (e.kind === "item") stats.items += 1;
    else if (e.kind === "block") stats.blocks += 1;
    else stats.mobs += 1;
    const shown = e.kind === "mob" ? e.image?.src ?? null : e.icon ?? e.image?.src ?? null;
    if (shown) stats.withIcon += 1;
    else stats.placeholders += 1;
    stats.recipes += e.recipes?.length ?? 0;
    if (e.recipes?.length) stats.entriesWithRecipe += 1;
    if (e.wiki) stats.withExternalPage += 1;
    if (e.kind === "mob") {
      if (e.image?.kind === "render") stats.mobsRender += 1;
      else if (e.image?.kind === "wiki") stats.mobsWikiImage += 1;
      else if (e.image?.kind === "egg") stats.mobsEgg += 1;
      else stats.mobsNoImage += 1;
    }
    const before = old.get(`${e.kind}:${e.slug}`);
    if (before?.icon) {
      const oldSha = oldHash.get(before.icon) ?? null;
      const now = e.icon ?? (e.kind === "mob" ? e.image?.src : null);
      if (!now) stats.iconsDropped += 1;
      else {
        const nowBytes = existsSync(join(input.publicDir, now)) ? readFileSync(join(input.publicDir, now)) : null;
        if (oldSha && nowBytes && oldSha === sha(nowBytes)) stats.iconsKept += 1;
        else stats.iconsFixed += 1;
      }
    }
  }
  const order: Record<WikiKind, number> = { mod: 0, item: 1, block: 2, mob: 3 };
  entries.sort((a, b) => order[a.kind] - order[b.kind] || a.title.localeCompare(b.title));
  void clean;
  return { entries, modExternal, stats };
}
