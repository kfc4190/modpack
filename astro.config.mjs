import { defineConfig } from "astro/config";

// Project site: https://kfc4190.github.io/modpack/
export default defineConfig({
  site: "https://kfc4190.github.io",
  base: "/modpack",
  trailingSlash: "always",
  build: { format: "directory" },
  compressHTML: true,
});
