#!/usr/bin/env bash
# Runs the same steps as .github/workflows/update.yml from a machine that holds the secrets,
# and publishes the built site to docs/ (GitHub Pages "Deploy from a branch": main /docs).
# Needs GH_TOKEN (repo scope) plus DATHOST_EMAIL, DATHOST_PASSWORD, DATHOST_SERVER_ID. Read-only on the server.
set -euo pipefail
cd "$(dirname "$0")/.."
export GITHUB_OUTPUT="$(mktemp)"
o() { grep "^$1=" "$GITHUB_OUTPUT" | tail -1 | cut -d= -f2-; }
publish_site() {
  npm run build >/dev/null
  rm -rf docs && cp -r dist docs && touch docs/.nojekyll
  git add -A docs src/data public site.config.json
  git diff --cached --quiet || git commit -qm "$1"
  git push -q origin main
}
git pull -q --rebase origin main
[ -d node_modules ] || npm ci --no-audit --no-fund >/dev/null
node --experimental-strip-types pipeline/cli.ts --phase detect --source "${MC_SOURCE:-dathost}"
[ "$(o changed)" = "true" ] || { echo "no change"; exit 0; }
publish_site "Show that Modpack is being prepared"
node --experimental-strip-types pipeline/cli.ts --phase build --source "${MC_SOURCE:-dathost}"
if [ "$(o pack_changed)" = "true" ]; then
  VER="$(o version)"
  gh release create "modpack-v$VER" release/Modpack.mrpack -R kfc4190/modpack --title "Modpack $VER" --notes-file release/release-notes.md --latest
fi
publish_site "Update Modpack to $(o version)"
echo "done: $(o version)"
