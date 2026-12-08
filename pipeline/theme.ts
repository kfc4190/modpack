import type { Detection, SiteConfig, SkinId } from "./types.ts";
import { SKINS } from "./types.ts";

type Keyword = [string, number];

const KEYWORDS: Record<string, Keyword[]> = {
  pvp: [
    ["pvp", 5],
    ["weapon", 3],
    ["railgun", 4],
    ["damage", 2],
    ["strike", 2],
    ["combat", 3],
    ["sword", 2],
    ["attack", 2],
  ],
  tech: [
    ["machine", 2],
    ["engine", 2],
    ["tesseract", 3],
    ["orbital", 2],
    ["accelerator", 3],
    ["technology", 3],
  ],
  horror: [
    ["horror", 5],
    ["cursed", 3],
    ["eerie", 3],
    ["erasure", 2],
    ["void", 1],
    ["haunted", 4],
    ["nightmare", 4],
  ],
  adventure: [
    ["adventure", 3],
    ["constellation", 3],
    ["planet", 2],
    ["dimension", 2],
    ["stars", 2],
  ],
  magic: [
    ["magic", 4],
    ["spell", 3],
    ["wizard", 4],
    ["mana", 4],
    ["arcane", 4],
  ],
  chill: [
    ["cozy", 5],
    ["comfort", 4],
    ["farming", 4],
    ["cooking", 4],
    ["furniture", 4],
    ["cottage", 4],
    ["calm", 3],
  ],
  christmas: [
    ["christmas", 6],
    ["xmas", 5],
    ["festive", 4],
    ["holiday", 3],
    ["santa", 4],
  ],
  cosmic: [
    ["stellar", 4],
    ["constellation", 4],
    ["orbital", 3],
    ["galaxy", 4],
    ["deep space", 5],
    ["imaginary space", 4],
    ["shooting star", 4],
  ],
};

const CATEGORY_WEIGHT: Record<string, Array<[string, number]>> = {
  food: [["chill", 3]],
  decoration: [["chill", 3]],
  magic: [["magic", 4]],
  adventure: [["adventure", 2]],
  cursed: [["horror", 3]],
  technology: [["tech", 3]],
  equipment: [["pvp", 1]],
};

function hits(text: string, words: Keyword[]): number {
  const hay = text.toLowerCase();
  let score = 0;
  for (const [word, weight] of words) {
    let count = 0;
    let from = 0;
    while (count < 3) {
      const at = hay.indexOf(word, from);
      if (at < 0) break;
      count += 1;
      from = at + word.length;
    }
    score += count * weight;
  }
  return score;
}

export function scoreThemes(input: {
  mods: Array<{ name: string; description: string; categories: string[]; weight?: number }>;
  extraText?: string;
}): Detection {
  const scores: Record<string, number> = {};
  for (const theme of Object.keys(KEYWORDS)) scores[theme] = 0;
  for (const mod of input.mods) {
    const weight = mod.weight ?? 1;
    const blob = `${mod.name}\n${mod.description}\n${(input.extraText ?? "")}`;
    for (const [theme, words] of Object.entries(KEYWORDS)) {
      scores[theme] = (scores[theme] ?? 0) + hits(`${mod.name} ${mod.description}`, words) * weight;
    }
    for (const category of mod.categories) {
      for (const [theme, amount] of CATEGORY_WEIGHT[category] ?? []) {
        scores[theme] = (scores[theme] ?? 0) + amount * weight;
      }
    }
  }
  if (input.extraText) {
    for (const [theme, words] of Object.entries(KEYWORDS)) {
      scores[theme] = (scores[theme] ?? 0) + hits(input.extraText, words);
    }
  }
  return detectionFromScores(scores, "Keyword scoring of mod names, descriptions, and categories.");
}

/**
 * When the per-mod scores are ambiguous, weigh the creator's declared name and description heavily.
 * Each theme's share from the identity text counts IDENTITY_WEIGHT times as much as its share from the mods.
 */
export const IDENTITY_WEIGHT = 3;

export function applyIdentity(modDetection: Detection, identityText: string): Detection {
  const idDetection = scoreThemes({ mods: [], extraText: identityText });
  const idHasSignal = Object.values(idDetection.scores).some((value) => value > 0);
  const base = {
    modOnlySharePercent: modDetection.sharePercent,
    identitySharePercent: idDetection.sharePercent,
    weight: IDENTITY_WEIGHT,
  };
  if (!modDetection.ambiguous) {
    return { ...modDetection, identity: { used: false, reason: "Mod scores were clear, so the declared identity was only recorded.", ...base } };
  }
  if (!idHasSignal) {
    return { ...modDetection, identity: { used: false, reason: "The declared name and description carry no theme words.", ...base } };
  }
  const combined: Record<string, number> = {};
  for (const theme of Object.keys(modDetection.sharePercent)) {
    combined[theme] = (modDetection.sharePercent[theme] ?? 0) + IDENTITY_WEIGHT * (idDetection.sharePercent[theme] ?? 0);
  }
  const merged = detectionFromScores(combined, `${modDetection.method} Declared name and description weighed ${IDENTITY_WEIGHT}x because the mod scores were close.`);
  return {
    ...merged,
    identity: { used: true, reason: `Mod scores were ambiguous (${modDetection.dominant} vs ${modDetection.runnerUp}); the declared identity decided it.`, ...base },
  };
}

export function detectionFromScores(scores: Record<string, number>, method: string): Detection {
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = ranked.reduce((sum, [, value]) => sum + Math.max(0, value), 0);
  const sharePercent: Record<string, number> = {};
  for (const [name, value] of ranked) {
    sharePercent[name] = total > 0 ? Math.round((Math.max(0, value) / total) * 1000) / 10 : 0;
  }
  const top = ranked[0] ?? ["classic", 0];
  const second = ranked[1] ?? null;
  const topShare = sharePercent[top[0]] ?? 0;
  const secondShare = second ? sharePercent[second[0]] ?? 0 : 0;
  const gap = topShare - secondShare;
  const ambiguous = top[1] <= 0 || topShare < 45 || gap < 12;
  const dominant = top[1] > 0 ? top[0] : "classic";
  const reason = ambiguous
    ? `Top theme ${dominant} has ${topShare}% of the score, lead ${gap} points. That is not a clear winner, so the site keeps the fallback skin until the config names one.`
    : `${dominant} leads with ${topShare}% of the score.`;
  return {
    method,
    dominant,
    runnerUp: second && second[1] > 0 ? second[0] : null,
    ambiguous,
    reason,
    scores,
    sharePercent,
  };
}

const SHARE_KEYS: Record<string, string> = {
  "pvp/combat": "pvp",
  "chill/cozy": "chill",
  "christmas/winter": "christmas",
};

export function detectionFromExport(raw: {
  method?: string;
  dominant_theme?: string;
  runner_up?: string | null;
  ambiguous?: boolean;
  ambiguity_reason?: string;
  raw_scores?: Record<string, number>;
  share_percent?: Record<string, number>;
}): Detection {
  const scores: Record<string, number> = {};
  const sharePercent: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw.raw_scores ?? {})) {
    scores[SHARE_KEYS[key] ?? key] = value;
  }
  for (const [key, value] of Object.entries(raw.share_percent ?? {})) {
    sharePercent[SHARE_KEYS[key] ?? key] = value;
  }
  const dominant = SHARE_KEYS[raw.dominant_theme ?? ""] ?? raw.dominant_theme ?? "classic";
  const runner = raw.runner_up ? SHARE_KEYS[raw.runner_up] ?? raw.runner_up : null;
  return {
    method: raw.method ?? "Precomputed detection from the server snapshot.",
    dominant,
    runnerUp: runner,
    ambiguous: Boolean(raw.ambiguous),
    reason: raw.ambiguity_reason ?? "",
    scores,
    sharePercent,
  };
}

export function isSkin(value: string): value is SkinId {
  return (SKINS as string[]).includes(value);
}

export function resolveTheme(input: {
  detection: Detection;
  config: Pick<SiteConfig, "theme">;
  previousApplied: string | null;
}): { applied: SkinId; needsConfirmation: boolean; selection: "config" | "auto" | "fallback" } {
  if (input.config.theme !== "auto") {
    if (!isSkin(input.config.theme)) {
      throw new Error(`Unknown theme "${input.config.theme}". Use auto or one of: ${SKINS.join(", ")}.`);
    }
    return { applied: input.config.theme, needsConfirmation: false, selection: "config" };
  }
  if (!input.detection.ambiguous && isSkin(input.detection.dominant)) {
    return { applied: input.detection.dominant, needsConfirmation: false, selection: "auto" };
  }
  // Ambiguous scores, or a winner with no skin of its own (tech, adventure): use classic.
  return { applied: "classic", needsConfirmation: input.detection.ambiguous, selection: "fallback" };
}
