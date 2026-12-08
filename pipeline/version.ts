export type BumpKind = "initial" | "major" | "minor" | "patch" | "none";

export function bump(prev: string | null, kind: BumpKind): string {
  if (!prev || kind === "initial") return "1.0.0";
  if (kind === "none") return prev;
  const parts = prev.split(".").map((n) => Number(n));
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n))) {
    throw new Error(`Bad pack version: ${prev}`);
  }
  const [major, minor, patch] = parts as [number, number, number];
  if (kind === "major") return `${major + 1}.0.0`;
  if (kind === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function classifyBump(input: {
  hadPrevious: boolean;
  minecraftChanged: boolean;
  loaderChanged: boolean;
  added: number;
  removed: number;
  updated: number;
  configChanged: boolean;
}): BumpKind {
  if (!input.hadPrevious) return "initial";
  if (input.minecraftChanged || input.loaderChanged) return "major";
  if (input.added > 0 || input.removed > 0) return "minor";
  if (input.updated > 0 || input.configChanged) return "patch";
  return "none";
}
