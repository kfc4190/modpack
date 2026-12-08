import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import sharp from "sharp";

/** A MediaWiki site whose text and images may be reused under its own license (CC BY-SA). Curated in src/data/wiki-sources.json. */
export type WikiSource = {
  id: string;
  name: string;
  api: string; // .../api.php
  base: string; // page URL prefix, ends with /wiki/ or /wiki/index.php?title=
  license: string;
  licenseUrl: string;
  mods: string[]; // mod slugs whose items/blocks/mobs this wiki documents
  titles?: string[]; // single-page sources: only these titles are looked up
  aliases?: Record<string, string>; // our title (lowercase) -> wiki page title
};

export type ExtImage = { file: string; local: string; width: number; height: number; kind: "render" | "wiki"; credit: string };
export type ExtPage = {
  title: string;
  url: string;
  extract: string;
  facts: { label: string; value: string }[];
  image: ExtImage | null;
  fetchedAt: string;
};
export type ExtCache = { id: string; titlesAt: string | null; titles: string[]; pages: Record<string, ExtPage | null>; misses?: Record<string, string> };

const UA = "ModpackSite/1.0 (community modpack wiki; https://github.com/kfc4190/modpack)";
const DAY = 86400_000;

export function loadSources(path: string): WikiSource[] {
  if (!existsSync(path)) return [];
  return (JSON.parse(readFileSync(path, "utf8")) as { sources: WikiSource[] }).sources;
}

export function norm(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/['’`"]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

async function api(source: WikiSource, params: Record<string, string>): Promise<any> {
  const url = `${source.api}?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(30_000) });
      if (res.ok) return await res.json();
      if (res.status === 429) await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  return null;
}

async function allTitles(source: WikiSource): Promise<string[] | null> {
  if (source.titles) return source.titles;
  const out: string[] = [];
  let cont: Record<string, string> = {};
  for (let i = 0; i < 40; i += 1) {
    const data = await api(source, { action: "query", list: "allpages", aplimit: "500", apnamespace: "0", ...cont });
    if (!data?.query) return out.length ? out : null;
    out.push(...data.query.allpages.map((p: any) => p.title as string));
    if (!data.continue) return out;
    cont = data.continue;
  }
  return out;
}

function stripTemplates(text: string): string {
  let out = text;
  for (let i = 0; i < 8 && /\{\{/.test(out); i += 1) out = out.replace(/\{\{[^{}]*\}\}/g, "");
  return out;
}

/** First readable paragraph of the wikitext, for wikis without the TextExtracts extension. */
export function introFromWikitext(wikitext: string): string {
  const body = stripTemplates(wikitext.replace(/<!--[\s\S]*?-->/g, ""))
    .replace(/\[\[(?:File|Image|Category):[^\]]*\]\]/gi, "")
    .replace(/<gallery[\s\S]*?<\/gallery>/gi, "");
  for (const para of body.split(/\n\s*\n|\n(?=[^\n]*)/)) {
    const text = clean(para);
    if (text.length < 40 || /^\(/.test(text) || /not to be confused/i.test(text) || /^[=|*#:;!{}]/.test(para.trim()) || /^__/.test(para.trim())) continue;
    return text;
  }
  return "";
}

function clean(text: string): string {
  return text
    .replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, "")
    .replace(/(?:File|Image):[^\s|]+\.(?:png|jpe?g|gif|webp)/gi, "")
    .replace(/\b\d+px\b/g, "")
    .replace(/(^|\s)\*\s*/g, "$1, ")
    .replace(/^[,\s]+/, "")
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, "")
    .replace(/<ref[^>]*\/>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\{\{[^{}]*\}\}/g, "")
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[https?:\/\/\S+ ([^\]]*)\]/g, "$1")
    .replace(/<br\s*\/?>/gi, ", ")
    .replace(/<[^>]+>/g, "")
    .replace(/'{2,}/g, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+,/g, ",")
    .trim();
}

const FACT_KEYS: [RegExp, string][] = [
  [/^(health|hp|hearts|max_?health|santé)$/i, "Santé"],
  [/^(damage|attack|attack_?damage|dégâts)$/i, "Dégâts"],
  [/^(behavio(u)?r|mob_?nature|nature|hostility|attitude)$/i, "Comportement"],
  [/^(spawn|spawns|spawning|spawn_?biomes?|biomes?|habitat|spawn_?location)$/i, "Apparition"],
  [/^(drops?|loot|item_?drops?)$/i, "Butin"],
  [/^(type|class|category|mob_?type|rarity|rareté)$/i, "Type"],
];

/** First template's parameters, reduced to a few labelled facts. Best effort: wikitext varies a lot between wikis. */
export function parseInfobox(wikitext: string): { label: string; value: string }[] {
  const start = wikitext.search(/\{\{\s*[^{}|]*/);
  if (start < 0) return [];
  let depth = 0;
  let end = -1;
  for (let i = start; i < wikitext.length - 1; i += 1) {
    const two = wikitext.slice(i, i + 2);
    if (two === "{{") { depth += 1; i += 1; }
    else if (two === "}}") { depth -= 1; i += 1; if (depth === 0) { end = i + 1; break; } }
  }
  if (end < 0) return [];
  const body = wikitext.slice(start + 2, end - 2);
  const params: Record<string, string> = {};
  let depthB = 0;
  let depthL = 0;
  let buf = "";
  const parts: string[] = [];
  for (let i = 0; i < body.length; i += 1) {
    const two = body.slice(i, i + 2);
    if (two === "{{") { depthB += 1; buf += two; i += 1; continue; }
    if (two === "}}") { depthB -= 1; buf += two; i += 1; continue; }
    if (two === "[[") { depthL += 1; buf += two; i += 1; continue; }
    if (two === "]]") { depthL -= 1; buf += two; i += 1; continue; }
    if (body[i] === "|" && depthB === 0 && depthL === 0) { parts.push(buf); buf = ""; continue; }
    buf += body[i];
  }
  parts.push(buf);
  for (const part of parts.slice(1)) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    params[part.slice(0, eq).trim().replace(/\s+/g, "_")] = part.slice(eq + 1);
  }
  const out: { label: string; value: string }[] = [];
  for (const [key, raw] of Object.entries(params)) {
    const rule = FACT_KEYS.find(([re]) => re.test(key));
    if (!rule) continue;
    const value = clean(raw).slice(0, 170).replace(/[,\s]+$/, "");
    if (value && value.length > 1 && !/^(damage|health|hp|none|n\/a|\?)$/i.test(value) && !out.some((f) => f.label === rule[1])) out.push({ label: rule[1], value });
  }
  return out;
}

/** The infobox image parameter, as a bare file name. */
export function infoboxImage(wikitext: string): string | null {
  const m = wikitext.match(/\|\s*(?:image|image1|img|picture)\s*=\s*(?:\[\[)?(?:(?:File|Image):)?([^\n|\]}]+\.(?:png|jpe?g|gif|webp))/i);
  return m?.[1]?.trim() ?? null;
}

function firstSentences(text: string, max = 260): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const parts = flat.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [flat];
  let out = "";
  for (const part of parts) {
    if ((out + part).length > max && out) break;
    out += part;
    if (out.length > 120) break;
  }
  return (out || flat).trim().slice(0, max);
}

async function cutout(buf: Buffer): Promise<boolean> {
  try {
    const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const alphaAt = (x: number, y: number) => data[(y * info.width + x) * 4 + 3]!;
    const corners = [alphaAt(0, 0), alphaAt(info.width - 1, 0), alphaAt(0, info.height - 1), alphaAt(info.width - 1, info.height - 1)];
    return corners.every((a) => a === 0);
  } catch {
    return false;
  }
}

async function download(url: string, dest: string, maxWidth = 720): Promise<{ width: number; height: number; cutout: boolean } | null> {
  try {
    const res = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(45_000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 12_000_000) return null;
    const pipeline = sharp(buf, { animated: false }).resize({ width: maxWidth, withoutEnlargement: true }).webp({ quality: 84 });
    const out = await pipeline.toBuffer({ resolveWithObject: true });
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, out.data);
    return { width: out.info.width, height: out.info.height, cutout: await cutout(buf) };
  } catch {
    return null;
  }
}

const RENDER = /(3d|render|model)/i;

async function fetchPages(source: WikiSource, titles: string[], publicDir: string): Promise<Record<string, ExtPage | null>> {
  const result: Record<string, ExtPage | null> = {};
  const now = new Date().toISOString();
  for (let i = 0; i < titles.length; i += 20) {
    const batch = titles.slice(i, i + 20);
    const data = await api(source, {
      action: "query",
      titles: batch.join("|"),
      redirects: "1",
      prop: "extracts|pageimages|images|revisions",
      exintro: "1",
      explaintext: "1",
      exlimit: "max",
      piprop: "original|name",
      pilimit: "max",
      imlimit: "max",
      rvprop: "content",
      rvslots: "main",
    });
    if (!data?.query?.pages) continue;
    const redirect = new Map<string, string>();
    for (const r of data.query.redirects ?? []) redirect.set(r.to, r.from);
    for (const page of data.query.pages) {
      if (page.missing) continue;
      const asked = batch.find((t) => t === page.title) ?? redirect.get(page.title) ?? page.title;
      const wikitext: string = page.revisions?.[0]?.slots?.main?.content ?? "";
      const facts = parseInfobox(wikitext);
      let extract = firstSentences(String(page.extract ?? "") || introFromWikitext(wikitext));
      if (!extract || /^[=|{]/.test(extract)) extract = "";
      // Image: a file named like a 3D render if the page lists one, else the page image.
      let imageUrl: string | null = null;
      let fileName = "";
      let kind: "render" | "wiki" = "wiki";
      const files: string[] = (page.images ?? []).map((f: any) => String(f.title));
      const own = files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f) && norm(f.replace(/^File:/i, "")).startsWith(norm(page.title)));
      const renderFile = own.find((f) => RENDER.test(f));
      const infobox = infoboxImage(wikitext);
      const candidates = [renderFile, page.original?.source ? "" : undefined, infobox ? `File:${infobox}` : undefined, ...own].filter((f): f is string => f !== undefined);
      if (renderFile) kind = "render";
      for (const file of candidates) {
        if (file === "") {
          imageUrl = page.original.source;
          fileName = String(page.pageimage ?? "");
          break;
        }
        const info = await api(source, { action: "query", titles: file, prop: "imageinfo", iiprop: "url|size" });
        const ii = info?.query?.pages?.[0]?.imageinfo?.[0];
        if (ii?.url && ii.width >= 64) {
          imageUrl = ii.url;
          fileName = file;
          break;
        }
      }
      let image: ExtImage | null = null;
      if (imageUrl) {
        const local = `wiki-ext/${source.id}/${norm(page.title)}.webp`;
        const size = await download(imageUrl, join(publicDir, local));
        if (size) {
          if (size.cutout && size.width >= 200) kind = "render";
          const fileTitle = fileName.startsWith("File:") ? fileName : `File:${fileName.replace(/ /g, "_")}`;
          image = {
            file: fileTitle,
            local,
            width: size.width,
            height: size.height,
            kind,
            credit: `${source.base}${encodeURIComponent(fileTitle.replace(/ /g, "_"))}`,
          };
        }
      }
      result[asked] = {
        title: page.title,
        url: `${source.base}${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
        extract,
        facts,
        image,
        fetchedAt: now,
      };
    }
  }
  return result;
}

export type ExtLookup = { source: WikiSource; page: ExtPage };

/**
 * Look the wanted titles up in each source. Cached in `cacheDir` (committed), so a normal 5-minute run does no
 * network work: the title list is refreshed weekly and a page is re-read after 30 days.
 */
export async function loadExternal(input: {
  sources: WikiSource[];
  wanted: Map<string, { title: string; kind: string }[]>; // source id -> our entries (title and kind)
  cacheDir: string;
  publicDir: string;
  now?: Date;
}): Promise<Map<string, Map<string, ExtLookup>>> {
  const now = input.now ?? new Date();
  const out = new Map<string, Map<string, ExtLookup>>();
  mkdirSync(input.cacheDir, { recursive: true });
  for (const source of input.sources) {
    const cachePath = join(input.cacheDir, `${source.id}.json`);
    let cache: ExtCache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : { id: source.id, titlesAt: null, titles: [], pages: {} };
    let dirty = false;
    if (!cache.titlesAt || now.getTime() - new Date(cache.titlesAt).getTime() > 7 * DAY || !cache.titles.length) {
      const titles = await allTitles(source);
      if (titles) {
        cache = { ...cache, titles, titlesAt: now.toISOString() };
        dirty = true;
      }
    }
    const byNorm = new Map<string, string>();
    for (const title of cache.titles) byNorm.set(norm(title), title);
    const matches = new Map<string, string>(); // "kind|our title" -> wiki title
    const suffix: Record<string, string> = { mob: "mob", item: "item", block: "block", mod: "mod" };
    for (const { title: ours, kind } of input.wanted.get(source.id) ?? []) {
      const alias = source.aliases?.[ours.toLowerCase()];
      const keys = [alias ?? "", `${ours} (${suffix[kind] ?? kind})`, ours].filter(Boolean);
      for (const key of keys) {
        const hit = byNorm.get(norm(key));
        if (hit && !/disambiguation/i.test(hit)) {
          matches.set(`${kind}|${ours}`, hit);
          break;
        }
      }
    }
    const stale = [...new Set(matches.values())].filter((t) => {
      const have = cache.pages[t];
      const missed = cache.misses?.[t];
      if (!have && missed) return now.getTime() - new Date(missed).getTime() > 7 * DAY;
      return !have || now.getTime() - new Date(have.fetchedAt).getTime() > 30 * DAY || (have.image && !existsSync(join(input.publicDir, have.image.local)));
    });
    if (stale.length) {
      const fresh = await fetchPages(source, stale, input.publicDir);
      for (const t of stale) {
        const page = fresh[t];
        if (page) {
          cache.pages[t] = page;
          if (cache.misses) delete cache.misses[t];
        } else {
          cache.misses = { ...(cache.misses ?? {}), [t]: now.toISOString() };
        }
      }
      dirty = true;
    }
    if (dirty) writeFileSync(cachePath, `${JSON.stringify(cache, null, 1)}\n`);
    const lookups = new Map<string, ExtLookup>();
    for (const [ours, theirs] of matches) {
      const page = cache.pages[theirs];
      if (page && !/disambiguation/i.test(page.title)) lookups.set(ours, { source, page });
    }
    out.set(source.id, lookups);
  }
  return out;
}
