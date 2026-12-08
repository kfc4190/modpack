#!/usr/bin/env bash
# Same steps as the GitHub Actions workflow, for running from a machine that has the secrets.
# Needs: GH_TOKEN (repo scope) and MC_FTP_* and/or DATHOST_* env vars. Read-only on the server.
set -euo pipefail
cd "$(dirname "$0")/.."
export GITHUB_OUTPUT="$(mktemp)"
git pull -q --rebase origin main
python3 scripts/update.py --status-only "$@"
o() { grep "^$1=" "$GITHUB_OUTPUT" | tail -1 | cut -d= -f2-; }
[ "$(o changed)" = "true" ] || { echo "no change"; exit 0; }
if [ "$(o large)" = "true" ]; then
  git add docs/data/status.json && git commit -qm "Pack update started" && git push -q origin main || true
fi
python3 scripts/update.py --out dist "$@"
[ "$(o built)" = "true" ] || exit 0
python3 scripts/validate_mrpack.py dist/Modpack.mrpack --download
TAG="$(o tag)"; VER="$(o version)"
if gh release view "$TAG" -R kfc4190/modpack >/dev/null 2>&1; then
  gh release upload "$TAG" dist/Modpack.mrpack --clobber -R kfc4190/modpack
else
  gh release create "$TAG" dist/Modpack.mrpack -R kfc4190/modpack --title "Modpack $VER" --notes-file dist/release-notes.md --latest
fi
git add docs/data && git commit -qm "Modpack $VER: update site data" && git push -q origin main
echo "published $TAG"
