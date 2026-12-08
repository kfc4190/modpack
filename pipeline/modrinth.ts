export type ModrinthVersion = {
  id: string;
  project_id: string;
  version_number: string;
  files: Array<{
    hashes: { sha1?: string; sha512?: string };
    url: string;
    filename: string;
    primary?: boolean;
    size: number;
  }>;
};

export type ModrinthProject = {
  id: string;
  slug: string;
  title: string;
  description: string;
  categories: string[];
  client_side: string;
  server_side: string;
  icon_url?: string | null;
  license?: string | { id?: string; name?: string };
};

export type ResolvedMod = {
  version: ModrinthVersion;
  project: ModrinthProject;
};

export interface ModrinthClient {
  byHashes(hashes: string[]): Promise<Map<string, ResolvedMod>>;
}

export class FixtureModrinth implements ModrinthClient {
  private readonly bySha1: Map<string, ResolvedMod>;

  constructor(bySha1: Map<string, ResolvedMod>) {
    this.bySha1 = bySha1;
  }

  async byHashes(hashes: string[]): Promise<Map<string, ResolvedMod>> {
    const out = new Map<string, ResolvedMod>();
    for (const hash of hashes) {
      const hit = this.bySha1.get(hash);
      if (hit) out.set(hash, hit);
    }
    return out;
  }
}

export class HttpModrinth implements ModrinthClient {
  private readonly userAgent: string;

  constructor(userAgent = "modpack-site/1.0 (KFC4190/modpack)") {
    this.userAgent = userAgent;
  }

  async byHashes(hashes: string[]): Promise<Map<string, ResolvedMod>> {
    const out = new Map<string, ResolvedMod>();
    for (let i = 0; i < hashes.length; i += 100) {
      const batch = hashes.slice(i, i + 100);
      const response = await fetch("https://api.modrinth.com/v2/version_files", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": this.userAgent,
        },
        body: JSON.stringify({ hashes: batch, algorithm: "sha1" }),
      });
      if (!response.ok) throw new Error(`Modrinth version_files returned ${response.status}`);
      const versions = (await response.json()) as Record<string, ModrinthVersion>;
      const ids = [...new Set(Object.values(versions).map((version) => version.project_id))];
      if (ids.length === 0) continue;
      const projectsResponse = await fetch(
        `https://api.modrinth.com/v2/projects?ids=${encodeURIComponent(JSON.stringify(ids))}`,
        { headers: { "user-agent": this.userAgent } },
      );
      if (!projectsResponse.ok) throw new Error(`Modrinth projects returned ${projectsResponse.status}`);
      const projects = (await projectsResponse.json()) as ModrinthProject[];
      const byId = new Map(projects.map((project) => [project.id, project]));
      for (const [hash, version] of Object.entries(versions)) {
        const project = byId.get(version.project_id);
        if (project) out.set(hash, { version, project });
      }
    }
    return out;
  }
}
