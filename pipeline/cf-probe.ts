/**
 * Read-only dry run of the CurseForge step against the live server listing. Writes nothing to the
 * repo or the server. Prints which non-Modrinth jars CurseForge identifies and whether each can be
 * downloaded by third parties. Run by .github/workflows/cf-check.yml.
 */
import { DatHostClient } from "./dathost.ts";
import { HttpModrinth } from "./modrinth.ts";
import { scanRemote } from "./scan.ts";
import { HttpCurseForge, resolveCurseForge } from "./curseforge.ts";
import { decideMod } from "./license.ts";
import { redact, secretsFromEnv } from "./redact.ts";
import { readFileSync } from "node:fs";
import type { SiteConfig } from "./types.ts";

const secrets = secretsFromEnv();
async function main() {
  const key = process.env.CURSEFORGE_API_KEY?.trim();
  const config = JSON.parse(readFileSync("site.config.json", "utf8")) as SiteConfig;
  const client = new DatHostClient({ email: secrets.email!, password: secrets.password!, serverId: secrets.serverId! });
  const scan = await scanRemote(client, new HttpModrinth());
  const before = new Map(scan.mods.map((mod) => [mod.fileName, decideMod(mod, config).action]));
  const report = await resolveCurseForge({ mods: scan.mods, client: key ? new HttpCurseForge(key) : null, cache: { v: 1, bySha1: {} }, now: new Date(), log: (line) => console.log(line) });
  console.log("Server jars: " + scan.mods.length + ", on Modrinth: " + scan.mods.filter((m) => m.modrinth).length + ", sent to CurseForge: " + report.asked);
  for (const mod of scan.mods.filter((m) => !m.modrinth)) {
    const after = decideMod(mod, config);
    const cf = mod.curseforge;
    console.log("- " + mod.name + " | " + mod.fileName + " | " + (cf ? "CF project " + cf.projectId + " file " + cf.fileId + " " + cf.url + " distribution=" + (cf.allowDistribution && cf.available) : "not on CurseForge") + " | " + before.get(mod.fileName) + " -> " + after.action + " (" + after.reason + ")");
  }
}
main().catch((error) => {
  console.log(redact(error instanceof Error ? error.message : String(error), secrets));
  process.exit(1);
});
