import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, type ConnectConfig } from "ssh2";
import { detectLoader } from "./loader.ts";
import { readJarMeta } from "./jar.ts";
import type { ModrinthClient } from "./modrinth.ts";
import type { ConfigFile, LoaderName, ModRecord, ScanResult, Side } from "./types.ts";

export type RemoteExec = {
  exec(command: string, stdin?: string): Promise<{ code: number; stdout: string; stderr: string }>;
  readFile(path: string): Promise<Buffer>;
  end(): void;
};

export function shQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

const probePath = join(dirname(fileURLToPath(import.meta.url)), "remote", "probe.py");

export function probeSource(): string {
  return readFileSync(probePath, "utf8");
}

/**
 * SSH/SFTP is read-only here: one remote python probe (hashes, no upload)
 * and SFTP reads. There is no write, delete, or exec of a shell the caller supplies.
 */
export async function connectSsh(options: {
  host: string;
  port: number;
  username: string;
  privateKey?: string;
  password?: string;
}): Promise<RemoteExec> {
  const conn = new Client();
  const config: ConnectConfig = {
    host: options.host,
    port: options.port,
    username: options.username,
    readyTimeout: 20_000,
  };
  if (options.privateKey) config.privateKey = options.privateKey;
  if (options.password) config.password = options.password;
  await new Promise<void>((resolve, reject) => {
    conn.once("ready", () => resolve());
    conn.once("error", reject);
    conn.connect(config);
  });
  return {
    exec(command, stdin) {
      return new Promise((resolve, reject) => {
        conn.exec(command, (error, channel) => {
          if (error || !channel) {
            reject(error ?? new Error("SSH exec failed"));
            return;
          }
          const out: Buffer[] = [];
          const err: Buffer[] = [];
          channel.on("data", (chunk: Buffer) => out.push(chunk));
          channel.stderr.on("data", (chunk: Buffer) => err.push(chunk));
          channel.on("close", (code: number) => {
            resolve({
              code: code ?? 0,
              stdout: Buffer.concat(out).toString("utf8"),
              stderr: Buffer.concat(err).toString("utf8"),
            });
          });
          if (stdin) channel.write(stdin);
          channel.end();
        });
      });
    },
    readFile(path) {
      return new Promise((resolve, reject) => {
        conn.sftp((error, sftp) => {
          if (error || !sftp) {
            reject(error ?? new Error("SFTP failed"));
            return;
          }
          const chunks: Buffer[] = [];
          const stream = sftp.createReadStream(path);
          stream.on("data", (chunk: Buffer) => chunks.push(chunk));
          stream.on("error", reject);
          stream.on("close", () => resolve(Buffer.concat(chunks)));
        });
      });
    },
    end() {
      conn.end();
    },
  };
}

export async function runProbe(remote: RemoteExec, serverDir: string): Promise<{
  mods: Array<{ path: string; size: number; sha1: string; sha512: string }>;
  configs: Array<{ path: string; size: number; sha1: string; sha512: string }>;
  evidence: Array<{ path: string; text?: string }>;
}> {
  const result = await remote.exec(`python3 - ${shQuote(serverDir)}`, probeSource());
  if (result.code !== 0) {
    throw new Error(`Remote probe failed (${result.code}). ${result.stderr.slice(0, 300)}`);
  }
  const parsed = JSON.parse(result.stdout) as {
    mods: Array<{ path: string; size: number; sha1: string; sha512: string }>;
    configs: Array<{ path: string; size: number; sha1: string; sha512: string }>;
    evidence: Array<{ path: string; text?: string }>;
    jarVersions?: Array<{ path: string; versionJson: string }>;
  };
  const evidence = [...parsed.evidence];
  for (const jar of parsed.jarVersions ?? []) {
    evidence.push({ path: jar.path, text: jar.versionJson });
  }
  return { mods: parsed.mods, configs: parsed.configs, evidence };
}

function mapSide(value: string | null | undefined): Side {
  if (value === "required" || value === "optional" || value === "unsupported") return value;
  return "unknown";
}

/**
 * Hash remotely via the probe, then SFTP-read only jars whose sha1 is not
 * already in the local cache.
 */
export async function scanSsh(
  remote: RemoteExec,
  serverDir: string,
  modrinth: ModrinthClient,
  cacheDir: string,
): Promise<ScanResult> {
  const probed = await runProbe(remote, serverDir);
  const root = serverDir.replace(/\/+$/, "");
  mkdirSync(join(cacheDir, "jars"), { recursive: true });
  const downloaded: Array<{ fileName: string; bytes: Buffer; sha1: string; sha512: string; size: number }> = [];
  for (const file of probed.mods) {
    const cached = join(cacheDir, "jars", `${file.sha1}.jar`);
    const bytes = existsSync(cached) ? readFileSync(cached) : await remote.readFile(`${root}/${file.path}`);
    if (!existsSync(cached)) writeFileSync(cached, bytes);
    downloaded.push({
      fileName: file.path.split("/").pop() ?? file.path,
      bytes,
      sha1: file.sha1,
      sha512: file.sha512,
      size: file.size,
    });
  }
  const resolved = await modrinth.byHashes(downloaded.map((jar) => jar.sha1));
  const mods: ModRecord[] = downloaded.map((jar) => {
    const meta = readJarMeta(jar.bytes);
    const hit = resolved.get(jar.sha1);
    const primary = hit?.version.files.find((item) => item.primary) ?? hit?.version.files[0];
    return {
      fileName: jar.fileName,
      modId: meta?.modId ?? hit?.project.slug ?? jar.fileName,
      name: hit?.project.title ?? meta?.name ?? jar.fileName,
      version: meta?.version ?? hit?.version.version_number ?? "0.0.0",
      sha1: jar.sha1,
      sha512: jar.sha512,
      size: jar.size,
      description: hit?.project.description ?? meta?.description ?? "",
      authors: meta?.authors ?? [],
      license: meta?.license ?? null,
      categories: hit?.project.categories ?? [],
      clientSide: hit ? mapSide(hit.project.client_side) : meta?.clientSide ?? "unknown",
      serverSide: hit ? mapSide(hit.project.server_side) : meta?.serverSide ?? "unknown",
      jarEnvironment: meta?.environment ?? null,
      modrinth:
        hit && primary
          ? { projectId: hit.project.id, slug: hit.project.slug, versionId: hit.version.id, downloadUrl: primary.url }
          : null,
      iconPath: null,
      source: hit ? "modrinth" : "jar",
      bytes: jar.bytes,
    };
  });
  const configs: ConfigFile[] = [];
  for (const file of probed.configs) {
    const bytes = await remote.readFile(`${root}/${file.path}`);
    configs.push({ path: file.path, bytes, size: file.size, sha1: file.sha1, sha512: file.sha512 });
  }
  const detected = detectLoader(probed.evidence);
  if (!detected.minecraft || !detected.loader || !detected.loaderVersion) {
    throw new Error("Could not detect the Minecraft version and loader over SSH.");
  }
  return {
    minecraft: detected.minecraft,
    loader: detected.loader as LoaderName,
    loaderVersion: detected.loaderVersion,
    java: null,
    mods,
    configs,
    detection: null,
  };
}
