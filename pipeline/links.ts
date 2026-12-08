import { existsSync, readFileSync, writeFileSync } from "node:fs";

/** Verified install links for one jar. A link is stored only after it was checked. */
export type ModLinks = { modrinth: string | null; curseforge: string | null; checkedAt: string };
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

/** Modrinth: the project was already matched by the jar's sha1; confirm the project page exists. */
export async function verifyModrinth(fetchImpl: Fetch, slug: string | null): Promise<string | null> {
  if (!slug) return null;
  const project = (await getJson(fetchImpl, `https://api.modrinth.com/v2/project/${encodeURIComponent(slug)}`)) as {
    slug?: string;
    project_type?: string;
  } | null;
  if (!project?.slug) return null;
  return `https://modrinth.com/${project.project_type === "modpack" ? "modpack" : "mod"}/${project.slug}`;
}

/**
 * CurseForge: the official API needs a key, so this uses the public CFWidget mirror.
 * A project counts only when one of its files has exactly the server jar's file name.
 */
export async function findCurseForge(fetchImpl: Fetch, input: LinkInput, knownIds: number[] = []): Promise<string | null> {
  // Known project ids first (CFWidget maps a few slugs to old projects), then slug guesses.
  const urls = [
    ...knownIds.map((id) => `https://api.cfwidget.com/${id}`),
    ...slugCandidates(input).map((slug) => `https://api.cfwidget.com/minecraft/mc-mods/${slug}`),
  ];
  for (const url of urls) {
    const project = (await getJson(fetchImpl, url, 2)) as {
      urls?: { curseforge?: string };
      files?: Array<{ name?: string }>;
    } | null;
    if (!project?.urls?.curseforge || !Array.isArray(project.files)) continue;
    if (project.files.some((file) => file.name === input.fileName)) return project.urls.curseforge;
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
    if (cached) {
      out.set(input.sha1, cached);
      continue;
    }
    const links: ModLinks = {
      modrinth: await verifyModrinth(fetchImpl, input.modrinthSlug),
      curseforge: await findCurseForge(fetchImpl, input, [curseforgeIds[input.modId], curseforgeIds[input.modrinthSlug ?? ""]].filter((id): id is number => typeof id === "number")),
      checkedAt: now.toISOString(),
    };
    cache.bySha1[input.sha1] = links;
    out.set(input.sha1, links);
  }
  return out;
}
