import { existsSync, readFileSync, writeFileSync } from "node:fs";

/** Verified install links for one jar. A link is stored only after it was checked. */
export type ModLinks = {
  modrinth: string | null;
  curseforge: string | null;
  /** External wiki for the mod (Modrinth wiki_url, or a wiki link in the Modrinth/CurseForge description). */
  wiki: string | null;
  wikiFrom: "modrinth wiki_url" | "modrinth description" | "curseforge description" | null;
  /** Verified descriptions and icon from the project pages. */
  summary: string | null;
  iconUrl: string | null;
  metaSource: "modrinth" | "curseforge" | null;
  /** Gallery images from the mod's own Modrinth project page (the mod's author published them there). */
  gallery?: { url: string; title: string | null }[];
  checkedAt: string;
  v: number;
};
export const LINKS_VERSION = 3;
export type LinkCache = { bySha1: Record<string, ModLinks> };

export type LinkInput = { sha1: string; fileName: string; name: string; modId: string; modrinthSlug: string | null };

type Fetch = typeof fetch;
const UA = "kfc4190/modpack (https://github.com/kfc4190/modpack)";

export function readLinkCache(path: string): LinkCache {
  if (!existsSync(path)) return { bySha1: {} };
  return JSON.parse(readFileSync(path, "utf8")) as LinkCache;
}

export function writeLinkCache(path: string, cache: LinkCache): void {
  writeFileSync(path, `${JSON.stringify(cache, null, 2)}\n`);
}

export function slugCandidates(input: LinkInput): string[] {
  const slug = (text: string) =>
    text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const stem = input.fileName.replace(/\.jar$/, "").replace(/[-_+]?(v?\d[\w.+-]*)$/, "");
  const names = [
    input.modrinthSlug ?? "",
    slug(input.name),
    slug(input.name.replace(/\(([^)]*)\)/g, "$1")),
    slug(input.name.replace(/\s*[([].*?[)\]]\s*/g, " ")),
    slug(input.name.replace(/\s+api$/i, "")),
    slug(stem.replace(/-(fabric|forge|neoforge|quilt)$/, "")),
    slug(stem),
    slug(input.modId.replace(/_multi$/, "")),
  ];
  return [...new Set(names.filter((name) => name.length > 1))];
}

async function getJson(fetchImpl: Fetch, url: string, tries = 3): Promise<unknown | null> {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    try {
      const response = await fetchImpl(url, { headers: { "user-agent": UA, accept: "application/json" } });
      if (response.status === 404) return null;
      if (response.ok) {
        const text = await response.text();
        try {
          return JSON.parse(text);
        } catch {
          /* cfwidget answers with a placeholder while it indexes a new project */
        }
      }
    } catch {
      /* network hiccup, retry */
    }
    await new Promise((resolve) => setTimeout(resolve, 2500 * (attempt + 1)));
  }
  return null;
}

type MrProject = {
  slug?: string;
  project_type?: string;
  description?: string;
  icon_url?: string | null;
  wiki_url?: string | null;
  body?: string;
  gallery?: { url: string; featured?: boolean; title?: string | null; ordering?: number }[];
};

const WIKI_HOSTS = /(\.fandom\.com|\.wiki\.gg|\.miraheze\.org|\.gamepedia\.com|\.wikia\.com|\.github\.io|wiki)/i;

/** First link in a block of text or HTML whose address looks like a wiki. */
export function findWikiLink(text: string | undefined | null): string | null {
  if (!text) return null;
  for (const match of text.matchAll(/https?:\/\/[^\s)"'<>\]]+/g)) {
    const url = match[0].replace(/[.,;]+$/, "");
    let host = "";
    let path = "";
    try {
      const parsed = new URL(url);
      host = parsed.hostname;
      path = parsed.pathname;
    } catch {
      continue;
    }
    if (/(^|\.)(modrinth|curseforge|discord|github|youtube|patreon|ko-fi)\.(com|gg)$/.test(host) && !/wiki/i.test(path)) continue;
    if (/^cdn\.|forgecdn|\.(png|jpe?g|gif|webp)$/i.test(url)) continue;
    if (/wiki/i.test(host) || /\/wiki(\/|$)/i.test(path) || /\.(fandom|wiki\.gg|miraheze\.org|gamepedia|wikia)/i.test(host)) return url;
  }
  return null;
}

/** Modrinth: the project was already matched by the jar's sha1; confirm the project page exists and keep its metadata. */
export async function verifyModrinth(fetchImpl: Fetch, slug: string | null): Promise<{ url: string; project: MrProject } | null> {
  if (!slug) return null;
  const project = (await getJson(fetchImpl, `https://api.modrinth.com/v2/project/${encodeURIComponent(slug)}`)) as MrProject | null;
  if (!project?.slug) return null;
  return { url: `https://modrinth.com/${project.project_type === "modpack" ? "modpack" : "mod"}/${project.slug}`, project };
}

/**
 * CurseForge: the official API needs a key, so this uses the public CFWidget mirror.
 * A project counts only when one of its files has exactly the server jar's file name.
 */
export type CurseForgeHit = { url: string; summary: string | null; thumbnail: string | null; description: string | null };

export async function findCurseForge(fetchImpl: Fetch, input: LinkInput, knownIds: number[] = []): Promise<CurseForgeHit | null> {
  // Known project ids first (CFWidget maps a few slugs to old projects), then slug guesses.
  const urls = [
    ...knownIds.map((id) => `https://api.cfwidget.com/${id}`),
    ...slugCandidates(input).map((slug) => `https://api.cfwidget.com/minecraft/mc-mods/${slug}`),
  ];
  for (const url of urls) {
    const project = (await getJson(fetchImpl, url, 2)) as {
      urls?: { curseforge?: string };
      files?: Array<{ name?: string }>;
      summary?: string;
      thumbnail?: string;
      description?: string;
    } | null;
    if (!project?.urls?.curseforge || !Array.isArray(project.files)) continue;
    if (project.files.some((file) => file.name === input.fileName)) {
      return { url: project.urls.curseforge, summary: project.summary ?? null, thumbnail: project.thumbnail ?? null, description: project.description ?? null };
    }
  }
  return null;
}

export async function resolveLinks(
  inputs: LinkInput[],
  cache: LinkCache,
  now: Date,
  fetchImpl: Fetch = fetch,
  curseforgeIds: Record<string, number> = {},
): Promise<Map<string, ModLinks>> {
  const out = new Map<string, ModLinks>();
  for (const input of inputs) {
    const cached = cache.bySha1[input.sha1];
    if (cached && cached.v === LINKS_VERSION) {
      out.set(input.sha1, cached);
      continue;
    }
    const mr = await verifyModrinth(fetchImpl, input.modrinthSlug);
    const cfIds = [curseforgeIds[input.modId], curseforgeIds[input.modrinthSlug ?? ""]].filter((id): id is number => typeof id === "number");
    const cf = await findCurseForge(fetchImpl, input, cfIds);
    const modrinthWiki = mr?.project.wiki_url?.trim() || null;
    const mrBodyWiki = modrinthWiki ? null : findWikiLink(mr?.project.body);
    const cfBodyWiki = modrinthWiki || mrBodyWiki ? null : findWikiLink(cf?.description);
    const links: ModLinks = {
      modrinth: mr?.url ?? null,
      curseforge: cf?.url ?? null,
      wiki: modrinthWiki ?? mrBodyWiki ?? cfBodyWiki,
      wikiFrom: modrinthWiki ? "modrinth wiki_url" : mrBodyWiki ? "modrinth description" : cfBodyWiki ? "curseforge description" : null,
      summary: mr?.project.description?.trim() || cf?.summary?.trim() || null,
      iconUrl: mr?.project.icon_url ?? cf?.thumbnail ?? null,
      metaSource: mr ? "modrinth" : cf ? "curseforge" : null,
      gallery: (mr?.project.gallery ?? [])
        .slice()
        .sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)) || (a.ordering ?? 0) - (b.ordering ?? 0))
        .slice(0, 4)
        .map((g) => ({ url: g.url, title: g.title ?? null })),
      checkedAt: now.toISOString(),
      v: LINKS_VERSION,
    };
    cache.bySha1[input.sha1] = links;
    out.set(input.sha1, links);
  }
  return out;
}

/** Save the project-page icon for mods whose jar has no icon. Only verified Modrinth/CurseForge icons are used. */
export async function fetchIcons(
  items: Array<{ name: string; slug: string; hasIcon: boolean; iconUrl: string | null }>,
  publicDir: string,
  fetchImpl: Fetch = fetch,
): Promise<number> {
  const { existsSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  mkdirSync(join(publicDir, "mod-icons"), { recursive: true });
  let saved = 0;
  for (const item of items) {
    if (item.hasIcon || !item.iconUrl) continue;
    const ext = (new URL(item.iconUrl).pathname.match(/\.(png|webp|jpe?g|gif)$/i)?.[0] ?? ".png").toLowerCase();
    const rel = join("mod-icons", `${item.slug}${ext}`);
    if (existsSync(join(publicDir, rel))) continue;
    try {
      const response = await fetchImpl(item.iconUrl, { headers: { "user-agent": UA } });
      if (!response.ok) continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 80 || bytes.length > 600_000) continue;
      writeFileSync(join(publicDir, rel), bytes);
      saved += 1;
    } catch {
      /* icon is optional */
    }
  }
  return saved;
}

/** Download up to four gallery images per mod (the author's own Modrinth gallery) as web-sized WebP. Cached on disk. */
export async function fetchGallery(
  items: Array<{ slug: string; gallery: { url: string; title: string | null }[] }>,
  publicDir: string,
  fetchImpl: Fetch = fetch,
): Promise<Map<string, { src: string; title: string | null }[]>> {
  const { existsSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const sharp = (await import("sharp")).default;
  const out = new Map<string, { src: string; title: string | null }[]>();
  mkdirSync(join(publicDir, "wiki-gallery"), { recursive: true });
  for (const item of items) {
    const saved: { src: string; title: string | null }[] = [];
    for (const [index, image] of item.gallery.entries()) {
      const rel = `wiki-gallery/${item.slug}-${index + 1}.webp`;
      if (!existsSync(join(publicDir, rel))) {
        try {
          const response = await fetchImpl(image.url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(45_000) });
          if (!response.ok) continue;
          const bytes = Buffer.from(await response.arrayBuffer());
          if (bytes.length > 15_000_000) continue;
          const webp = await sharp(bytes).resize({ width: 960, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
          writeFileSync(join(publicDir, rel), webp);
        } catch {
          continue;
        }
      }
      saved.push({ src: rel, title: image.title });
    }
    if (saved.length) out.set(item.slug, saved);
  }
  return out;
}
