import { strFromU8, unzipSync } from "fflate";
import type { TextureFile } from "./wiki.ts";

export type JarAssets = { lang: Record<string, string>; textures: TextureFile[]; icon: Buffer | null; iconExt: string };

/**
 * Read wiki material straight from a jar: en_us lang keys, item/block/entity textures, and the mod icon.
 * Multi-version bundles keep their content in META-INF/jars; the nested jar for `minecraft` wins.
 */
export function jarAssets(bytes: Uint8Array, minecraft: string): JarAssets {
  const lang: Record<string, string> = {};
  const textures = new Map<string, TextureFile>();
  let icon: Buffer | null = null;
  let iconExt = ".png";
  const scan = (data: Uint8Array, depth: number) => {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(data);
    } catch {
      return;
    }
    for (const [path, body] of Object.entries(files)) {
      if (/^assets\/[^/]+\/lang\/en_us\.json$/.test(path)) {
        try {
          Object.assign(lang, JSON.parse(strFromU8(body)) as Record<string, string>);
        } catch {
          /* broken lang file */
        }
      }
      const tex = path.match(/^assets\/[^/]+\/textures\/(item|block|entity)\/([^/]+\.png)$/);
      if (tex?.[2] && !textures.has(tex[2])) textures.set(tex[2], { name: tex[2], relative: tex[2], bytes: Buffer.from(body) });
    }
    if (depth === 0) {
      const fmj = files["fabric.mod.json"];
      if (fmj) {
        try {
          const json = JSON.parse(strFromU8(fmj)) as { icon?: string | Record<string, string> };
          let iconPath = typeof json.icon === "string" ? json.icon : null;
          if (json.icon && typeof json.icon === "object") {
            const sizes = Object.keys(json.icon).sort((a, b) => Number(b) - Number(a));
            iconPath = sizes[0] ? json.icon[sizes[0]] ?? null : null;
          }
          if (iconPath && files[iconPath.replace(/^\//, "")]) {
            icon = Buffer.from(files[iconPath.replace(/^\//, "")]!);
            iconExt = iconPath.toLowerCase().endsWith(".webp") ? ".webp" : ".png";
          }
        } catch {
          /* no icon */
        }
      }
      if (!icon) {
        const toml = files["META-INF/mods.toml"] ?? files["META-INF/neoforge.mods.toml"];
        const logo = toml ? strFromU8(toml).match(/^\s*logoFile\s*=\s*"([^"]+)"/m)?.[1] : undefined;
        for (const candidate of [logo, "pack.png", "icon.png", "logo.png"]) {
          if (candidate && files[candidate]) {
            icon = Buffer.from(files[candidate]!);
            iconExt = candidate.toLowerCase().endsWith(".webp") ? ".webp" : ".png";
            break;
          }
        }
      }
      const nested = Object.keys(files).filter((path) => path.startsWith("META-INF/jars/") && path.endsWith(".jar"));
      const preferred = nested.filter((path) => path.includes(`mc${minecraft}`) || path.includes(`+${minecraft}`) || path.includes(`-${minecraft}`));
      for (const path of preferred.length ? preferred : []) scan(files[path]!, 1);
      if (!Object.keys(lang).length) for (const path of nested) scan(files[path]!, 1);
    }
  };
  scan(bytes, 0);
  return { lang, textures: [...textures.values()], icon, iconExt };
}
