export type SecretBag = {
  email?: string;
  password?: string;
  serverId?: string;
  host?: string;
  user?: string;
  serverDir?: string;
  privateKey?: string;
  ftpPassword?: string;
  /** CurseForge Core API key. */
  apiKey?: string;
};

function variants(value: string): string[] {
  const trimmed = value.trim();
  if (trimmed.length < 3) return [];
  const out = new Set<string>([trimmed]);
  if (trimmed.includes("\\")) out.add(trimmed.replaceAll("\\", "/"));
  return [...out];
}

/**
 * Remove credentials and machine paths from anything that might be committed
 * to the site. The public join address is not a secret and is not removed.
 */
export function redact(text: string, secrets: SecretBag): string {
  let out = text;
  const pairs: Array<[string | undefined, string]> = [
    [secrets.privateKey, "[redacted-key]"],
    [secrets.apiKey, "[redacted-key]"],
    [secrets.password, "[redacted]"],
    [secrets.ftpPassword, "[redacted]"],
    [secrets.email, "[user]"],
    [secrets.user, "[user]"],
    [secrets.serverId, "[server]"],
    [secrets.host, "[host]"],
    [secrets.serverDir, "[path]"],
  ];
  for (const [raw, token] of pairs) {
    if (!raw) continue;
    for (const value of variants(raw)) {
      out = out.split(value).join(token);
    }
  }
  out = out.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[redacted-key]");
  out = out.replace(/\b(password|passwd|private[_-]?key)\s*[:=]\s*\S+/gi, "$1=[redacted]");
  return out;
}

export function secretsFromEnv(extra: SecretBag = {}): SecretBag {
  return {
    email: process.env.DATHOST_EMAIL || extra.email,
    password: process.env.DATHOST_PASSWORD || extra.password,
    serverId: process.env.DATHOST_SERVER_ID || extra.serverId,
    host: process.env.MC_SSH_HOST || process.env.MC_FTP_HOST || extra.host,
    user: process.env.MC_SSH_USER || process.env.MC_FTP_USER || extra.user,
    serverDir: process.env.MC_SERVER_DIR || extra.serverDir,
    privateKey: process.env.MC_SSH_KEY || extra.privateKey,
    ftpPassword: process.env.MC_FTP_PASSWORD || process.env.MC_SSH_PASSWORD || extra.ftpPassword,
    apiKey: process.env.CURSEFORGE_API_KEY || extra.apiKey,
  };
}
