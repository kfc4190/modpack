import { readFileSync } from "node:fs";
import { pngSize, slugify } from "./util.ts";

export type WikiKind = "mod" | "item" | "block" | "mob";

export type WikiEntry = {
  kind: WikiKind;
  slug: string;
  title: string;
  modId: string;
  modName: string;
  modSlug: string;
  description: string;
  icon: string | null;
  sheet: boolean;
  extra: string[];
  /** Set by the jar-based builder. */
  id?: string;
  recipes?: import("./wikiresolve.ts").Recipe[];
  facts?: { label: string; value: string }[];
  image?: { src: string; kind: "render" | "wiki" | "egg"; credit: string | null } | null;
  sheetImage?: string | null;
  wiki?: { url: string; title: string; source: string; sourceId: string; license: string; licenseUrl: string } | null;
};

type Lang = Record<string, string>;

const SKILL_ALIAS: Record<string, string> = {
  "block.shooting_star_demo.star_core": "skill.shooting_star_demo.stellar_remote.the_shooting_star.desc",
  "block.shooting_star_demo.star_trace": "skill.shooting_star_demo.stellar_remote.the_shooting_star.desc",
  "block.shooting_star_demo.gungnir_hull": "skill.shooting_star_demo.stellar_remote.gungnir.desc",
  "block.shooting_star_demo.gungnir_seam": "skill.shooting_star_demo.stellar_remote.gungnir.desc",
  "block.shooting_star_demo.lattice_edge": "skill.shooting_star_demo.stellar_remote.tesseract.desc",
  "block.shooting_star_demo.gravitia_space_block": "skill.shooting_star_demo.stellar_remote.gravitia.desc",
  "block.shooting_star_demo.shield_plate": "item.shooting_star_demo.shield_module.lore",
};

export function clean(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function prose(lang: Lang, key: string): string | null {
  const lore = [lang[`${key}.lore`], lang[`${key}.lore2`]].filter(Boolean).join(" ");
  if (lore) return clean(lore);
  if (lang[`${key}.desc`]) return clean(lang[`${key}.desc`]);
  if (lang[`${key}.tooltip`]) return clean(lang[`${key}.tooltip`]);
  if (SKILL_ALIAS[key] && lang[SKILL_ALIAS[key]]) return clean(lang[SKILL_ALIAS[key]]);
  const cracked = key.replace(/_(cracked|fractured)$/, "");
  if (cracked !== key && lang[`${cracked}.lore`]) return clean(lang[`${cracked}.lore`]);
  return null;
}

export type TextureFile = { name: string; relative: string; bytes: Buffer };

export function pickTexture(pathId: string, textures: TextureFile[]): TextureFile | null {
  const want = [
    `${pathId}_icon.png`,
    `${pathId}.png`,
    `${pathId}_0.png`,
  ];
  for (const name of want) {
    const hit = textures.find((t) => t.name === name);
    if (hit) return hit;
  }
  return textures.find((t) => t.name.startsWith(`${pathId}_`) && t.name.endsWith(".png")) ?? null;
}

export function sheetFromPng(buf: Buffer): boolean {
  const size = pngSize(buf);
  if (!size) return false;
  return size.height >= size.width * 2;
}

export function wikiFromLang(input: {
  lang: Lang;
  modId: string;
  modName: string;
  modSlug: string;
  textures: TextureFile[];
}): WikiEntry[] {
  const entries: WikiEntry[] = [];
  const seen = new Set<string>();
  for (const [key, title] of Object.entries(input.lang)) {
    const match = key.match(/^(item|block|entity)\.([a-z0-9_]+)\.([a-z0-9_]+)$/);
    if (!match) continue;
    const [, kindKey, , pathId] = match;
    if (!kindKey || !pathId) continue;
    const kind: WikiKind = kindKey === "item" ? "item" : kindKey === "block" ? "block" : "mob";
    const slug = slugify(pathId);
    if (seen.has(`${kind}:${slug}`)) continue;
    seen.add(`${kind}:${slug}`);
    const texture = pickTexture(pathId, input.textures);
    const description =
      prose(input.lang, key) ??
      `${title} is added by ${input.modName}.`;
    const extra: string[] = [];
    if (pathId === "stellar_remote") {
      for (const [skillKey, text] of Object.entries(input.lang)) {
        if (skillKey.startsWith("skill.") && skillKey.endsWith(".desc")) extra.push(clean(text));
      }
    }
    entries.push({
      kind,
      slug,
      title,
      modId: input.modId,
      modName: input.modName,
      modSlug: input.modSlug,
      description,
      icon: texture ? texture.relative : null,
      sheet: texture ? sheetFromPng(texture.bytes) : false,
      extra,
    });
  }
  const order: Record<WikiKind, number> = { mod: 0, item: 1, block: 2, mob: 3 };
  entries.sort((a, b) => order[a.kind] - order[b.kind] || a.title.localeCompare(b.title));
  return entries;
}

export function loadLang(path: string): Lang {
  return JSON.parse(readFileSync(path, "utf8")) as Lang;
}

export function paginate<T>(items: T[], page: number, perPage: number): {
  page: number;
  pages: number;
  slice: T[];
} {
  const pages = Math.max(1, Math.ceil(items.length / perPage));
  const current = Math.min(Math.max(page, 1), pages);
  const start = (current - 1) * perPage;
  return { page: current, pages, slice: items.slice(start, start + perPage) };
}
