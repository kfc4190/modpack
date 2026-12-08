import { promises as dns } from "node:dns";

const BOGUS = /^198\.1[89]\./; // benchmark range some sandboxes use for wildcard fake answers

async function viaDoh(host: string): Promise<boolean | null> {
  for (const endpoint of ["https://dns.google/resolve", "https://cloudflare-dns.com/dns-query"]) {
    try {
      const response = await fetch(`${endpoint}?name=${encodeURIComponent(host)}&type=A`, {
        headers: { accept: "application/dns-json" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) continue;
      const data = (await response.json()) as { Status: number; Answer?: { type: number; data: string }[] };
      if (data.Status === 3) return false;
      if (data.Status === 0) return (data.Answer ?? []).some((a) => a.type === 1 && !BOGUS.test(a.data));
    } catch {
      // try the next resolver
    }
  }
  return null;
}

/** true when the host resolves (A, AAAA or CNAME), false when DNS says it does not exist, null when unknown. */
export async function domainResolves(host: string): Promise<boolean | null> {
  const doh = await viaDoh(host);
  if (doh !== null) return doh;
  let unknown = false;
  for (const lookup of [() => dns.resolve4(host), () => dns.resolve6(host), () => dns.resolveCname(host)]) {
    try {
      const answers = (await lookup()).filter((a) => !BOGUS.test(a));
      if (answers.length) return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOTFOUND" && code !== "ENODATA") unknown = true;
    }
  }
  return unknown ? null : false;
}
