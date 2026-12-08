import type { Registry } from "./jarcontent.ts";

const ITEM_ORDER = ["layer0", "front", "side", "all", "top", "cross", "texture", "particle", "end", "bottom", "plant", "wall", "north", "south"];

export function nsId(id: string, fallbackNs = "minecraft"): string {
  return id.includes(":") ? id : `${fallbackNs}:${id}`;
}

/** Merge a model's textures with its parents (child wins), following only parents present in the jars. */
export function modelTextures(reg: Registry, modelId: string, depth = 0): Record<string, string> {
  const model = reg.models.get(nsId(modelId));
  if (!model || depth > 6) return {};
  const parent = typeof model.parent === "string" ? modelTextures(reg, model.parent, depth + 1) : {};
  return { ...parent, ...(model.textures ?? {}) };
}

function resolveRef(map: Record<string, string>, value: string): string | null {
  let current = value;
  for (let i = 0; i < 6 && current.startsWith("#"); i += 1) {
    const next = map[current.slice(1)];
    if (!next) return null;
    current = next;
  }
  return current.startsWith("#") ? null : current;
}

/** The first texture the model names that exists in the jars. Vanilla textures are not in the jars: skipped. */
export function pickFromTextures(reg: Registry, map: Record<string, string>): string | null {
  const keys = [...ITEM_ORDER.filter((k) => k in map), ...Object.keys(map).filter((k) => !ITEM_ORDER.includes(k))];
  for (const key of keys) {
    const ref = resolveRef(map, map[key]!);
    if (!ref) continue;
    const id = nsId(ref);
    if (reg.textures.has(id)) return id;
  }
  return null;
}

function blockstateModels(reg: Registry, id: string): string[] {
  const state = reg.blockstates.get(id);
  if (!state) return [];
  const out: string[] = [];
  const take = (v: any) => {
    if (Array.isArray(v)) return v.forEach(take);
    if (v && typeof v.model === "string") out.push(v.model);
  };
  if (state.variants) Object.values(state.variants).forEach(take);
  if (Array.isArray(state.multipart)) state.multipart.forEach((p: any) => take(p.apply));
  return out;
}

/** The texture that shows an item or block, found through the models the jar ships. Never guessed from names. */
export function textureFor(reg: Registry, kind: "item" | "block", ns: string, path: string): string | null {
  const candidates: string[] = [];
  if (kind === "item") candidates.push(`${ns}:item/${path}`, `${ns}:block/${path}`);
  else candidates.push(`${ns}:item/${path}`, `${ns}:block/${path}`, ...blockstateModels(reg, `${ns}:${path}`));
  for (const model of candidates) {
    const found = pickFromTextures(reg, modelTextures(reg, model));
    if (found) return found;
  }
  // No model files: the exact texture name for this id is still unambiguous.
  for (const exact of kind === "item" ? [`${ns}:item/${path}`, `${ns}:block/${path}`] : [`${ns}:block/${path}`, `${ns}:item/${path}`]) {
    if (reg.textures.has(exact)) return exact;
  }
  return null;
}

/** A mob's own spawn egg texture when the mod ships one, else its exact entity texture sheet. */
export function entityImages(reg: Registry, ns: string, path: string): { egg: string | null; sheet: string | null } {
  const egg = textureFor(reg, "item", ns, `${path}_spawn_egg`);
  const sheet = [`${ns}:entity/${path}`, `${ns}:entity/${path}/${path}`].find((id) => reg.textures.has(id)) ?? null;
  return { egg, sheet };
}

export function prettyId(id: string): string {
  const path = id.split(":").pop() ?? id;
  return path
    .split(/[/_]/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
}

export type RecipeIng = { id: string; title: string; icon: string | null; tag?: string; alts?: number };
export type Recipe = {
  type: "shaped" | "shapeless" | "smelting" | "blasting" | "smoking" | "campfire" | "stonecutting" | "smithing";
  label: string;
  grid: (RecipeIng | null)[] | null; // 3x3, row-major, for crafting
  inputs: RecipeIng[]; // for other types
  count: number;
  note: string | null;
};

type Titler = (id: string) => string;
type Iconer = (id: string) => string | null;

export function expandTag(reg: Registry, tag: string, seen = new Set<string>()): string[] {
  const id = nsId(tag.replace(/^#/, ""));
  if (seen.has(id)) return [];
  seen.add(id);
  const out: string[] = [];
  for (const v of reg.tags.get(id) ?? []) {
    if (v.startsWith("#")) out.push(...expandTag(reg, v, seen));
    else out.push(nsId(v));
  }
  return out;
}

function ingredient(reg: Registry, node: any, title: Titler, icon: Iconer): RecipeIng | null {
  if (!node) return null;
  if (Array.isArray(node)) {
    const parts = node.map((n) => ingredient(reg, n, title, icon)).filter(Boolean) as RecipeIng[];
    if (!parts.length) return null;
    const pick = parts.find((p) => p.icon) ?? parts[0]!;
    return { ...pick, alts: parts.length > 1 ? parts.length : pick.alts };
  }
  if (typeof node.item === "string") {
    const id = nsId(node.item);
    return { id, title: title(id), icon: icon(id) };
  }
  if (typeof node.tag === "string") {
    const members = expandTag(reg, node.tag);
    const withIcon = members.find((m) => icon(m));
    const first = withIcon ?? members[0];
    return {
      id: first ?? nsId(node.tag),
      title: first ? title(first) : prettyId(node.tag),
      icon: first ? icon(first) : null,
      tag: nsId(node.tag),
      alts: members.length > 1 ? members.length : undefined,
    };
  }
  return null;
}

function resultOf(node: any): { id: string; count: number } | null {
  if (!node) return null;
  if (typeof node === "string") return { id: nsId(node), count: 1 };
  const id = node.item ?? node.id;
  if (typeof id !== "string") return null;
  return { id: nsId(id), count: Number(node.count ?? 1) || 1 };
}

/** Parse one recipe JSON into something drawable. Unknown or conditional-only shapes return null. */
export function parseRecipe(reg: Registry, raw: any, title: Titler, icon: Iconer): { result: { id: string; count: number }; recipe: Recipe } | null {
  let r = raw;
  if (r?.type === "forge:conditional" && Array.isArray(r.recipes)) r = r.recipes[0]?.recipe ?? r.recipes[0];
  if (!r || typeof r.type !== "string") return null;
  const type = r.type.replace(/^[a-z_]+:/, "");
  const ing = (n: any) => ingredient(reg, n, title, icon);
  if (type === "crafting_shaped" && Array.isArray(r.pattern) && r.key) {
    const rows: string[] = r.pattern;
    const grid: (RecipeIng | null)[] = Array(9).fill(null);
    for (let y = 0; y < Math.min(3, rows.length); y += 1)
      for (let x = 0; x < Math.min(3, rows[y]!.length); x += 1) {
        const ch = rows[y]![x]!;
        if (ch !== " " && r.key[ch]) grid[y * 3 + x] = ing(r.key[ch]);
      }
    const res = resultOf(r.result);
    if (!res) return null;
    return { result: res, recipe: { type: "shaped", label: "Établi", grid, inputs: [], count: res.count, note: null } };
  }
  if (type === "crafting_shapeless" && Array.isArray(r.ingredients)) {
    const grid: (RecipeIng | null)[] = Array(9).fill(null);
    r.ingredients.slice(0, 9).forEach((n: any, i: number) => (grid[i] = ing(n)));
    const res = resultOf(r.result);
    if (!res) return null;
    return { result: res, recipe: { type: "shapeless", label: "Établi (sans forme)", grid, inputs: [], count: res.count, note: null } };
  }
  const cooking: Record<string, [Recipe["type"], string]> = {
    smelting: ["smelting", "Four"],
    blasting: ["blasting", "Haut fourneau"],
    smoking: ["smoking", "Fumoir"],
    campfire_cooking: ["campfire", "Feu de camp"],
  };
  if (cooking[type] && r.ingredient) {
    const res = resultOf(r.result);
    const i = ing(r.ingredient);
    if (!res || !i) return null;
    const secs = r.cookingtime ? Math.round(Number(r.cookingtime) / 20) : null;
    const note = [secs ? `${secs} s` : null, r.experience ? `${r.experience} XP` : null].filter(Boolean).join(" · ") || null;
    return { result: res, recipe: { type: cooking[type]![0], label: cooking[type]![1], grid: null, inputs: [i], count: res.count, note } };
  }
  if (type === "stonecutting" && r.ingredient) {
    const res = resultOf({ item: r.result, count: r.count });
    const i = ing(r.ingredient);
    if (!res || !i) return null;
    return { result: res, recipe: { type: "stonecutting", label: "Tailleur de pierre", grid: null, inputs: [i], count: res.count, note: null } };
  }
  if ((type === "smithing_transform" || type === "smithing") && r.base) {
    const res = resultOf(r.result);
    const inputs = [ing(r.template), ing(r.base), ing(r.addition)].filter(Boolean) as RecipeIng[];
    if (!res || !inputs.length) return null;
    return { result: res, recipe: { type: "smithing", label: "Table de forge", grid: null, inputs, count: res.count, note: null } };
  }
  return null;
}
