import { strFromU8, unzipSync } from "fflate";

/** Everything the wiki needs from the jars, indexed by resource id ("namespace:path"). */
export type Registry = {
  textures: Map<string, Uint8Array>; // item/block/entity textures, "ns:item/foo"
  models: Map<string, any>; // "ns:item/foo", "ns:block/foo"
  blockstates: Map<string, any>; // "ns:foo"
  recipes: Map<string, any>; // "ns:recipe_id"
  tags: Map<string, string[]>; // item tags, "ns:planks" -> ["ns:a", "#ns:b"]
  loot: Map<string, string[]>; // entity loot, "ns:entity" -> item ids
  spawns: { entity: string; biomes: string[] }[];
};

export type JarContent = { lang: Record<string, string>; ns: Set<string> };

export function emptyRegistry(): Registry {
  return { textures: new Map(), models: new Map(), blockstates: new Map(), recipes: new Map(), tags: new Map(), loot: new Map(), spawns: [] };
}

const WANT = [
  /^assets\/[^/]+\/lang\/en_us\.json$/,
  /^assets\/[^/]+\/textures\/(item|block|entity)\/.+\.png$/,
  /^assets\/[^/]+\/models\/(item|block)\/.+\.json$/,
  /^assets\/[^/]+\/blockstates\/.+\.json$/,
  /^data\/[^/]+\/recipes?\/.+\.json$/,
  /^data\/[^/]+\/tags\/items?\/.+\.json$/,
  /^data\/[^/]+\/loot_tables?\/entities\/.+\.json$/,
  /^data\/[^/]+\/forge\/biome_modifier\/.+\.json$/,
];

function json(body: Uint8Array): any {
  try {
    return JSON.parse(strFromU8(body));
  } catch {
    return null;
  }
}

function lootItems(node: any, out: Set<string>) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach((child) => lootItems(child, out));
  if (node.type === "minecraft:item" && typeof node.name === "string") out.add(node.name);
  for (const key of ["pools", "entries", "children"]) if (node[key]) lootItems(node[key], out);
}

function spawnList(node: any): { entity: string; biomes: string[] }[] {
  if (!node || typeof node !== "object") return [];
  const type = String(node.type ?? "");
  if (!/add_spawns/.test(type)) return [];
  const biomes = Array.isArray(node.biomes) ? node.biomes.map(String) : [String(node.biomes ?? "")];
  const spawners = Array.isArray(node.spawners) ? node.spawners : node.spawners ? [node.spawners] : [];
  return spawners.filter((s: any) => typeof s?.type === "string").map((s: any) => ({ entity: String(s.type), biomes }));
}

/** Read a jar (and the nested jar for this Minecraft version) into the shared registry. Returns this mod's own lang. */
export function readJar(bytes: Uint8Array, minecraft: string, registry: Registry): JarContent {
  const content: JarContent = { lang: {}, ns: new Set() };
  const scan = (data: Uint8Array, depth: number) => {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(data, { filter: (file) => WANT.some((re) => re.test(file.name)) || (depth === 0 && /^META-INF\/jars\/.+\.jar$/.test(file.name)) });
    } catch {
      return;
    }
    for (const [path, body] of Object.entries(files)) {
      let m: RegExpMatchArray | null;
      if ((m = path.match(/^assets\/([^/]+)\/lang\/en_us\.json$/))) {
        Object.assign(content.lang, json(body) ?? {});
        content.ns.add(m[1]!);
      } else if ((m = path.match(/^assets\/([^/]+)\/textures\/(.+)\.png$/))) {
        const id = `${m[1]}:${m[2]}`;
        if (!registry.textures.has(id)) registry.textures.set(id, body);
      } else if ((m = path.match(/^assets\/([^/]+)\/models\/(.+)\.json$/))) {
        const data = json(body);
        if (data) registry.models.set(`${m[1]}:${m[2]}`, data);
      } else if ((m = path.match(/^assets\/([^/]+)\/blockstates\/(.+)\.json$/))) {
        const data = json(body);
        if (data) registry.blockstates.set(`${m[1]}:${m[2]}`, data);
      } else if ((m = path.match(/^data\/([^/]+)\/recipes?\/(.+)\.json$/))) {
        const data = json(body);
        if (data) registry.recipes.set(`${m[1]}:${m[2]}`, data);
      } else if ((m = path.match(/^data\/([^/]+)\/tags\/items?\/(.+)\.json$/))) {
        const data = json(body);
        if (data?.values) registry.tags.set(`${m[1]}:${m[2]}`, data.values.map((v: any) => (typeof v === "string" ? v : String(v?.id ?? ""))).filter(Boolean));
      } else if ((m = path.match(/^data\/([^/]+)\/loot_tables?\/entities\/(.+)\.json$/))) {
        const data = json(body);
        const items = new Set<string>();
        lootItems(data, items);
        registry.loot.set(`${m[1]}:${m[2]}`, [...items]);
      } else if (/\/biome_modifier\//.test(path)) {
        registry.spawns.push(...spawnList(json(body)));
      }
    }
    if (depth === 0) {
      const nested = Object.keys(files).filter((p) => p.startsWith("META-INF/jars/") && p.endsWith(".jar"));
      const preferred = nested.filter((p) => p.includes(`mc${minecraft}`) || p.includes(`+${minecraft}`) || p.includes(`-${minecraft}`));
      for (const p of preferred) scan(files[p]!, 1);
      if (!Object.keys(content.lang).length) for (const p of nested) scan(files[p]!, 1);
    }
  };
  scan(bytes, 0);
  return content;
}
