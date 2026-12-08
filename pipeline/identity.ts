import { existsSync, readFileSync, writeFileSync } from "node:fs";

/** The modpack's declared identity: what its creator calls it and how they describe it. */
export type IdentityConfig = {
  name: string;
  description?: string;
  modrinthSlug?: string;
  curseforgeSlug?: string;
  curseforgeId?: number;
  url?: string;
  lookup?: boolean;
};

export type Identity = {
  name: string;
  description: string;
  pageUrl: string | null;
  modrinthUrl: string | null;
  curseforgeUrl: string | null;
  /** Where the name and description came from. "config" means no page was found online. */
  source: "modrinth" | "curseforge" | "config";
  verified: boolean;
  lookedUpAt: string;
  notes: string[];
};

type Fetch = typeof fetch;
const UA = "kfc4190/modpack (https://github.com/kfc4190/modpack)";
const DAY = 24 * 3600 * 1000;

const slugOf = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const same = (a: string, b: string) => slugOf(a) === slugOf(b);

async function json(fetchImpl: Fetch, url: string, tries = 2): Promise<unknown | null> {
  for (let i = 0; i < tries; i += 1) {
    try {
      const response = await fetchImpl(url, { headers: { "user-agent": UA, accept: "application/json" } });
      if (response.status === 404) return null;
      if (response.ok) return JSON.parse(await response.text());
    } catch {
      /* retry */
    }
    await new Promise((resolve) => setTimeout(resolve, 2000 * (i + 1)));
  }
  return null;
}

type MrProject = { slug: string; title: string; description: string; project_type: string };
type CfProject = { id?: number; title?: string; summary?: string; urls?: { curseforge?: string } };

export async function lookupModrinthModpack(fetchImpl: Fetch, name: string, slug?: string): Promise<MrProject | null> {
  if (slug) {
    const project = (await json(fetchImpl, `https://api.modrinth.com/v2/project/${encodeURIComponent(slug)}`)) as MrProject | null;
    if (project?.project_type === "modpack") return project;
  }
  const facets = encodeURIComponent('[["project_type:modpack"]]');
  const result = (await json(fetchImpl, `https://api.modrinth.com/v2/search?query=${encodeURIComponent(name)}&facets=${facets}&limit=10`)) as {
    hits?: Array<{ slug: string; title: string; description: string; project_type: string }>;
  } | null;
  return result?.hits?.find((hit) => same(hit.title, name)) ?? null;
}

export async function lookupCurseForgeModpack(fetchImpl: Fetch, name: string, id?: number, slug?: string): Promise<CfProject | null> {
  const urls = [
    ...(id ? [`https://api.cfwidget.com/${id}`] : []),
    ...(slug ? [`https://api.cfwidget.com/minecraft/modpacks/${slug}`] : []),
    `https://api.cfwidget.com/minecraft/modpacks/${slugOf(name)}`,
  ];
  for (const url of urls) {
    const project = (await json(fetchImpl, url)) as CfProject | null;
    const url2 = project?.urls?.curseforge ?? "";
    // The project must be a modpack page and its title must start with the declared name.
    if (project?.title && url2.includes("/minecraft/modpacks/") && slugOf(project.title).startsWith(slugOf(name))) return project;
  }
  return null;
}

export function readIdentityCache(path: string): Identity | null {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Identity & { key?: string }) : null;
}

/**
 * Look the declared name up on Modrinth and CurseForge. A page counts only when the title matches the name.
 * Falls back to the owner-stated name and description from config, and says so in `notes`.
 */
export async function resolveIdentity(
  cfg: IdentityConfig,
  now: Date,
  cachePath: string,
  fetchImpl: Fetch = fetch,
  force = false,
): Promise<Identity> {
  const cached = readIdentityCache(cachePath) as (Identity & { key?: string }) | null;
  const key = JSON.stringify([cfg.name, cfg.modrinthSlug, cfg.curseforgeSlug, cfg.curseforgeId, cfg.description, cfg.url]);
  if (!force && cached?.key === key && now.getTime() - new Date(cached.lookedUpAt).getTime() < DAY) return cached;
  const notes: string[] = [];
  let mr: MrProject | null = null;
  let cf: CfProject | null = null;
  if (cfg.lookup !== false) {
    mr = await lookupModrinthModpack(fetchImpl, cfg.name, cfg.modrinthSlug);
    cf = await lookupCurseForgeModpack(fetchImpl, cfg.name, cfg.curseforgeId, cfg.curseforgeSlug);
    notes.push(mr ? `Modrinth page found: ${mr.slug}` : "No matching Modrinth modpack page.");
    notes.push(cf ? `CurseForge page found: ${cf.urls?.curseforge}` : "No matching CurseForge modpack page.");
  } else {
    notes.push("Online lookup disabled in config.");
  }
  if (!mr && !cf && cached && cached.key === key && cached.source !== "config") {
    // Both sites unreachable this time: keep the last good lookup rather than losing the identity.
    return { ...cached, notes: [...notes, "Lookup failed this run; kept the previous result."] };
  }
  const modrinthUrl = mr ? `https://modrinth.com/modpack/${mr.slug}` : null;
  const curseforgeUrl = cf?.urls?.curseforge ?? null;
  const identity: Identity & { key: string } = {
    key,
    name: mr?.title ?? cfg.name,
    description: (mr?.description || cf?.summary || cfg.description || "").trim(),
    pageUrl: modrinthUrl ?? curseforgeUrl ?? cfg.url ?? null,
    modrinthUrl,
    curseforgeUrl,
    source: mr ? "modrinth" : cf ? "curseforge" : "config",
    verified: Boolean(mr || cf),
    lookedUpAt: now.toISOString(),
    notes: mr || cf ? notes : [...notes, `Using the name stated in config: ${cfg.name}.`],
  };
  writeFileSync(cachePath, `${JSON.stringify(identity, null, 2)}\n`);
  return identity;
}
