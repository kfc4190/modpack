export type ModSnap = { id: string; name: string; version: string; slug: string };

export type ModDiff = {
  added: ModSnap[];
  removed: ModSnap[];
  updated: Array<ModSnap & { from: string }>;
};

export function diffMods(prev: ModSnap[], next: ModSnap[]): ModDiff {
  const before = new Map(prev.map((m) => [m.id, m]));
  const after = new Map(next.map((m) => [m.id, m]));
  const added: ModSnap[] = [];
  const removed: ModSnap[] = [];
  const updated: Array<ModSnap & { from: string }> = [];
  for (const mod of next) {
    const old = before.get(mod.id);
    if (!old) added.push(mod);
    else if (old.version !== mod.version) updated.push({ ...mod, from: old.version });
  }
  for (const mod of prev) {
    if (!after.has(mod.id)) removed.push(mod);
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  added.sort(byName);
  removed.sort(byName);
  updated.sort(byName);
  return { added, removed, updated };
}
