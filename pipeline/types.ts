export type Side = "required" | "optional" | "unsupported" | "unknown";

export type LoaderName = "fabric" | "quilt" | "forge" | "neoforge";

export type SourceMode = "export" | "local" | "dathost" | "ssh" | "ftp";

export type SkinId =
  | "classic"
  | "cosmic"
  | "chill"
  | "horror"
  | "magic"
  | "pvp"
  | "christmas";

export const SKINS: SkinId[] = [
  "classic",
  "cosmic",
  "chill",
  "horror",
  "magic",
  "pvp",
  "christmas",
];

export type ClientModSpec = {
  path?: string;
  modrinth?: string;
  version?: string;
  env?: { client: Side; server: Side };
};

export type SiteConfig = {
  /** Display name of the pack (site, mrpack index, zip name). The site itself stays "Modpack". */
  packName: string;
  summary: string;
  serverHost: string;
  serverPort: number;
  voiceChatPort: number;
  voiceChatMod: string;
  javaVersion: string;
  theme: "auto" | SkinId;
  adminPath: string;
  githubRepo: string;
  siteUrl: string;
  basePath: string;
  packAssetName: string;
  source: {
    mode: SourceMode;
    exportDir: string;
    localPath: string;
  };
  manualModLinks: Record<string, string>;
  /** The pack's declared identity (creator's name and description). Outweighs per-mod scoring when scores are close. */
  identity?: import("./identity.ts").IdentityConfig;
  /** Connection address shown next to the main one, for example the raw DatHost host. */
  fallbackAddress?: string;
  /** Download buttons: CurseForge and Modrinth pack pages. "auto" uses the verified identity lookup, a URL is used as is, "" hides the button. With neither, the .mrpack button stays. */
  downloadLinks?: { curseforge: string; modrinth: string };
  /** "auto" checks DNS for serverHost in the pipeline; "on" always shows the warning; "off" never does. */
  dnsWarning?: "auto" | "on" | "off";
  /** Optional CurseForge project ids by mod id or Modrinth slug, still verified by jar file name. */
  curseforgeProjectIds?: Record<string, number>;
  licenseAllowlist: string[];
  excludeMods: string[];
  clientMods: ClientModSpec[];
  configInclude: string[];
  configExclude: string[];
};

/** A jar identified on CurseForge (official API, by fingerprint). See curseforge.ts. */
export type CurseForgeFile = {
  projectId: number;
  fileId: number;
  name: string;
  slug: string;
  /** Project page on curseforge.com. */
  url: string;
  fileName: string;
  size: number;
  sha1: string | null;
  md5: string | null;
  /** The author allows third-party downloads (allowModDistribution and a downloadUrl on forgecdn). */
  allowDistribution: boolean;
  available: boolean;
  /** Official forgecdn URLs (mediafilez first), empty when distribution is not allowed. */
  downloads: string[];
  summary: string | null;
  iconUrl: string | null;
};

export type ModRecord = {
  fileName: string;
  modId: string;
  name: string;
  version: string;
  sha1: string;
  sha512: string;
  size: number;
  description: string;
  authors: string[];
  license: string | null;
  categories: string[];
  clientSide: Side;
  serverSide: Side;
  jarEnvironment: string | null;
  modrinth: null | {
    projectId: string;
    slug: string;
    versionId: string;
    downloadUrl: string;
  };
  /** Set when Modrinth did not know the jar but CurseForge did (only with CURSEFORGE_API_KEY). */
  curseforge?: CurseForgeFile | null;
  /** Path relative to the export or server root, when an icon file exists. */
  iconPath: string | null;
  source: "modrinth" | "jar";
  /** "admin": a client-side extra added on the hidden admin page (admin/extra-mods.json). Absent: found on the server. */
  origin?: "server" | "admin";
  /** Jar bytes, present only when we have the file locally. */
  bytes?: Buffer;
};

export type ConfigFile = {
  path: string;
  sha1: string;
  sha512: string;
  size: number;
  bytes: Buffer;
};

export type Detection = {
  method: string;
  dominant: string;
  runnerUp: string | null;
  ambiguous: boolean;
  reason: string;
  scores: Record<string, number>;
  sharePercent: Record<string, number>;
  /** Present when the pack's declared name and description were weighed in. */
  identity?: {
    used: boolean;
    reason: string;
    modOnlySharePercent: Record<string, number>;
    identitySharePercent: Record<string, number>;
    weight: number;
  };
};

export type ScanResult = {
  minecraft: string;
  loader: LoaderName;
  loaderVersion: string;
  java: string | null;
  mods: ModRecord[];
  configs: ConfigFile[];
  detection: Detection | null;
};

export type PackAction = "cdn" | "override" | "manual" | "exclude-server" | "exclude-config";

export type Decision = {
  mod: ModRecord;
  action: PackAction;
  reason: string;
  manualLink: string;
};

export type ListedFile = {
  path: string;
  size: number;
  modifiedAt: number | null;
  isDir: boolean;
  sha1?: string;
  sha512?: string;
};
