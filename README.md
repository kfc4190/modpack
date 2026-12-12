# Modpack

Community site and update pipeline for a friends' Minecraft server. The site is static and is meant to be hosted at [https://kfc4190.github.io/modpack/](https://kfc4190.github.io/modpack/).

Minecraft **1.20.1**, Forge **47.4.29**, Java **17** (read from the server on every run, so this changes when the pack changes). Players join `baka.dat.gg:17094`; if the domain does not resolve yet, `cosmos.dathost.net:17094` works. Simple Voice Chat uses UDP port **17096**.

## How it runs

- `.github/workflows/update.yml` runs every 5 minutes (`*/5`), on manual dispatch (with a `force` checkbox), and on pushes that touch `src/`, `public/`, `pipeline/`, `site.config.json`, `astro.config.mjs`, `package.json`, `admin/` (client-side extras saved from the admin page) or the workflow.
- Pages source: **GitHub Actions** (artifact deploy). Nothing built is committed. `dist/` is uploaded and deployed.
- A run with no change exits after the detect step. A pack change builds `Modpack.mrpack`, publishes release `modpack-vMAJOR.MINOR.PATCH` (asset always `Modpack.mrpack`, so `/releases/latest/download/Modpack.mrpack` is stable), regenerates the whole site (wiki, "Mods ajoutés", changelog, theme), commits `src/data`, and deploys.
- The pipeline only reads from DatHost (GET). It never writes to the server.
- Release tags: `major` = Minecraft or loader changed, `minor` = mods added or removed, `patch` = mod updates only.
- Theme: `"theme": "auto"`. Mod scores first. When they are close (top under 45% or lead under 12 points), the declared pack name and description (config `identity`, looked up on Modrinth/CurseForge) are weighed 3x and decide. Result, scores and the identity lookup: `src/data/theme.json`, each entry of `src/data/runs.json`, the release notes, and the unlisted log page.
- DNS banner: `dnsWarning: "auto"` in `site.config.json` checks whether the server host resolves on every run (DNS-over-HTTPS, so a sandbox resolver cannot lie) and shows a banner with the fallback address until it does. `"on"` / `"off"` force it. The page also re-checks in the browser and hides the banner when the domain resolves.
- Fallback for a machine that holds the secrets: `scripts/box-update.sh`.

## Install (already done for kfc4190/modpack)

1. Push this repo to `github.com/kfc4190/modpack` with a token that has `repo` and `workflow`.
2. Settings → Pages → Source: **GitHub Actions** (API: `PUT /repos/kfc4190/modpack/pages` with `build_type=workflow`).
3. Settings → Secrets and variables → Actions: add `DATHOST_EMAIL`, `DATHOST_PASSWORD`, `DATHOST_SERVER_ID` (see the table below). Optional: `MC_FTP_*`, variable `MC_SOURCE` (`dathost` default, `ftp` to read over FTP).
4. Actions → Update Modpack → Run workflow (tick *force* for the first deploy).
5. Check: `gh run list -R kfc4190/modpack --workflow update.yml`.

## Wiki

Rebuilt from the jars on every run that rebuilds the site (`pipeline/wikibuild.ts`):

- **Images** come from the models each jar ships (`models/item`, `models/block`, blockstates), never from file-name guesses. A texture that only exists in vanilla Minecraft is not available, so those entries show the mod icon as a placeholder card. Animated strips are cropped to the first frame.
- **Recipes** are drawn from the jar's own `data/<ns>/recipes/*.json` (crafting, smelting, blasting, smoking, campfire, stonecutting, smithing). Tags are expanded; an ingredient with no available texture shows its name.
- **Mobs**: loot tables and `biome_modifier` spawns give drops and spawn biomes. Images: a 3D render from the mod's official wiki when it has one, else another image from that wiki page, else the mod's own spawn-egg texture, else the mod icon. Entity texture sheets are shown only on an exact name match.
- **Official wikis** (`src/data/wiki-sources.json`): MediaWiki sites released under CC BY-SA. Pages are matched by title, text and images are reused with attribution, a licence link and a "Plus de détails" link on each page. Other sources (GitHub wikis, mod sites) are only linked.
- **Cache**: `src/data/wiki-ext/<source>.json` plus `public/wiki-ext/` (committed). The title list is refreshed weekly, a page after 30 days, a miss after 7 days, so a normal 5-minute run makes no wiki requests.
- Mod galleries: the author's own Modrinth gallery images (`public/wiki-gallery/`).
- Counts for the last build: `src/data/wiki-stats.json`.

## Pack name

The site is called **Modpack**. The pack itself is the owner's own custom pack: its display name is `packName` in `site.config.json` (default `"Custom Modpack"`). It is used on the site (home page, pack page, changelog headers, join dialog), as `name` in the `.mrpack`'s `modrinth.index.json`, in the release notes, and in the zip file name (`Custom-Modpack-mods-<version>.zip`). The release asset stays `Modpack.mrpack` so the download link never changes. Renaming the pack publishes exactly one new release, since the name is inside the `.mrpack`. The online identity lookup is off (`identity.lookup: false`): the pack has no public page.

## Download buttons

`site.config.json` → `downloadLinks`: currently `{ "curseforge": "", "modrinth": "" }` (custom pack, no public page, so both buttons are hidden and the direct `.mrpack` and zip downloads remain). `auto` uses the pack pages found by the identity lookup (checked against CFWidget and the Modrinth API), a URL is used as is, `""` hides that button. CurseForge is shown first. With neither page, the `.mrpack` button stays. The `.mrpack` is still built and released on every pack change.

## Enable GitHub Pages

This repo does not turn Pages on. When you are ready:

1. Push the project to `github.com/KFC4190/modpack`.
2. Settings → Pages → Build and deployment → Source: **GitHub Actions**.
3. Add the secrets below.
4. Run the **Update Modpack** workflow once with "Run workflow".

The site base path is `/modpack/` (`astro.config.mjs` and `site.config.json`). The download button points at:

`https://github.com/KFC4190/modpack/releases/latest/download/Modpack.mrpack`

That link works after the first release. Until then, `release/Modpack.mrpack` in the repo is the same file.

## Secrets

Set these in GitHub → Settings → Secrets and variables → Actions. Do not put them in the repo.

| Name | Used when |
| --- | --- |
| `DATHOST_EMAIL` | DatHost API basic auth (the account email) |
| `DATHOST_PASSWORD` | DatHost API basic auth |
| `DATHOST_SERVER_ID` | The game server id |
| `MC_FTP_HOST` | FTP mode |
| `MC_FTP_PORT` | FTP mode, default 21 |
| `MC_FTP_USER` | FTP mode |
| `MC_FTP_PASSWORD` | FTP mode |
| `MC_SSH_HOST` | SSH mode |
| `MC_SSH_PORT` | SSH mode, default 22 |
| `MC_SSH_USER` | SSH mode |
| `MC_SSH_KEY` | SSH private key. Use this or `MC_SSH_PASSWORD` |
| `MC_SSH_PASSWORD` | SSH password |
| `MC_SERVER_DIR` | Server folder for SSH and FTP. DatHost paths are already relative to the server root |

Variable (not a secret): `MC_SOURCE` = `dathost` (default), `ftp`, `ssh`, or `local`. `MC_LOCAL_PATH` is the folder for `local` on a runner that already has the server files.

The DatHost client only sends GET requests: list files, download a file, or download a folder (the API returns a zip when the path is a directory). It never uploads, deletes, or changes the server. SSH runs one read-only hash probe and then SFTP-reads jars whose hash is not already cached. FTP cannot hash on the server, so it downloads a file only when the size or modified time changed.

## Theme

`site.config.json` has `"theme": "classic"`. That is a fixed choice, so the "needs confirmation" flag is clear.

Change that one value to switch skins: `classic`, `cosmic`, `chill`, `horror`, `magic`, `pvp`, `christmas`, or `auto`. Then run `npm run seed` (or wait for the workflow).

`auto` scores mod names, descriptions, and categories. If the top score is under 45% or the lead is under 12 points, it keeps the current skin (or classic) and sets needs confirmation instead of switching. The snapshot in `fixtures/export/theme.json` is ambiguous (pvp 38.6%, tech 22.1%, horror 19.1%, adventure 16.2%, magic 4%, chill 0%). Tech and adventure have no skin of their own. Cosmic is available when you set it; the owner chose classic.

The chill skin has a **Calm sounds** button. It is off until someone presses it. The sound is a few sine tones made in the browser, not a recording.

## Admin path

The log lives at `/ops-b07e98bc8513b7cfdf2aa89affa8eb49/` (full URL `https://kfc4190.github.io/modpack/ops-b07e98bc8513b7cfdf2aa89affa8eb49/`). It is omitted from the header, the sitemap, and `robots.txt` disallows it. The page sends `noindex`.

GitHub Pages cannot password-protect a file. If the repo is public, anyone can read `adminPath` in `site.config.json`. The page file must be named to match that path (`src/pages/ops-b07e98bc8513b7cfdf2aa89affa8eb49.astro`). This is not access control. Logs never store the DatHost email, password, server id, SSH host, usernames, or server filesystem paths.

## Client-side extras (admin page)

Hidden page: `/ops-b07e98bc8513b7cfdf2aa89affa8eb49/mods/` (not linked, `noindex`, covered by the `robots.txt` disallow). The owner pastes a Modrinth link or slug; the page resolves the newest version for the pack's Minecraft version and loader, and saves `admin/extra-mods.json` as a commit through the GitHub contents API.

- Access: the page asks for a fine-grained GitHub token (only `KFC4190/modpack`, **Contents: Read and write**), keeps it in that browser's localStorage, checks with the API that the account can push, and only then shows the editor. Without write access nothing can be changed.
- The pipeline only reads `admin/extra-mods.json` (`pipeline/extras.ts`); it never rewrites or deletes it. Extras are merged after the server scan: in the `.mrpack` with their `env` (default `client: required`, `server: unsupported`), in the zip manifest, and on the pack page with a "client uniquement" label. A mod that is also on the server keeps the server version. Extras have no wiki pages.
- The extras are part of the pack fingerprint, so adding, removing, updating or changing the env of one publishes exactly one release. A push to `admin/**` starts the workflow.
- Only Modrinth is supported (files come from `cdn.modrinth.com`, checked by hash).

## Pack file and licenses

The `.mrpack` follows Modrinth pack format 1: `modrinth.index.json`, Minecraft and Fabric as dependencies, and one file entry per Modrinth jar (path, sha1, sha512, file size, client/server env, CDN url).

- Mods found on Modrinth are referenced by CDN url. That includes Simple Voice Chat even though its license text says all rights reserved, because the file is Modrinth's to distribute.
- **The Shooting Star (Demo)** and **Rimulib** (both by rimuru.dev) are All-Rights-Reserved and not on Modrinth. They are left out of the pack and out of `overrides/`. The Modpack and join pages name them and the author. `manualModLinks` in `site.config.json` is where a real link goes. Empty means the site shows no link. Do not invent one.
- `licenseAllowlist` is a list of mod ids you have explicit permission to bundle. Those jars are copied into `overrides/mods` only when the pipeline actually has the jar bytes.
- A jar with no license and no Modrinth file is treated the same as all rights reserved.
- Server-only mods (Modrinth client side `unsupported`) are omitted. Client-only mods stay. Mod Menu and DO NOT SAY THE NAME OF THIS BLOCK! are in the pack.
- `excludeMods` drops a mod id or file name even if it would otherwise be included.
- `clientMods` adds jars the server folder does not have, for example a minimap:

```json
"clientMods": [{ "path": "client-mods/example.jar" }]
```

The current server snapshot already contains Mod Menu, so `clientMods` is empty.

Configs under `config/` are copied into `overrides/config`, except paths matching `configExclude` (server toml files, logs, anything that looks like a password or ban list). The snapshot used for the sample site had no client config files, so this pack's overrides are empty.

## Versions

- First publish is `1.0.0`.
- Minecraft or loader change: major (`2.0.0`).
- Mods added or removed: minor (`1.1.0`).
- Only version bumps, or a config-only pack change: patch (`1.0.1`).
- Release tags look like `modpack-v1.0.0`. The asset name stays `Modpack.mrpack` so "latest" keeps a stable URL. Older releases stay up.
- A run that finds the same jars, configs, and theme does not commit.

While a change is building, the workflow commits an "updating" status and deploys Pages before it downloads and builds the new pack. The previous GitHub Release remains the latest download until the new release is published. The banner says the new pack is being prepared and shows an estimate from measured DatHost speed (about 17.3 MB/s on this host) plus overhead from earlier runs. The two samples are in `fixtures/export/download-stats.json`.

## Wiki limits

- Items and blocks come from `en_us.json` keys (`item.*`, `block.*`, `entity.*`). Subtitles, GUI strings, and keybinds are not separate pages.
- Tooltips use `.lore`, `.desc`, or `.tooltip`. A few Shooting Star blocks have no tooltip, so the page uses the matching skill text. Anything else gets a line that names the mod.
- Icons prefer `<name>_icon.png`, then `<name>.png`, then the first numbered frame. Tall textures (shield plates, lattice edges, star traces) are sprite sheets; the page shows the top of the sheet, not a separate frame cutter.
- There is no model-json walk in the snapshot because the textures were already extracted flat. A live jar scan does the same filename match inside the jar.
- No mob pages are generated when the lang file has no `entity.*` names. Spawn eggs and entity textures are not invented.
- Mods that ship no language file get a mod page only.
- Search is a JSON index filtered in the browser. It is not Pagefind.

## Pipeline notes

Workflow: `.github/workflows/update.yml`.

- Schedule: every 5 minutes, plus "Run workflow".
- Concurrency group `modpack-update` with `cancel-in-progress: false`, so a long run is not killed by the next tick. Waiting runs start after it and should exit immediately if nothing else changed.
- GitHub often starts scheduled workflows late. GitHub also disables schedules after about 60 days without a commit on the repo. A manual run turns them back on.
- Discord announcements are a no-op in `pipeline/announce.ts`. Do not add a webhook there until you mean to.

## Files

| Path | Role |
| --- | --- |
| `site.config.json` | Name, address, theme, admin path, licenses, client mods |
| `fixtures/export` | Real server snapshot: mods, theme scores, download timings, wiki lang and textures |
| `pipeline/` | Scan, pack build, wiki, theme, tests |
| `src/` | Astro pages |
| `release/Modpack.mrpack` | Current pack file |

## Download all mods (zip and .mrpack)

The "Download Modpack" page (`/pack/#telecharger`) has a direct `.mrpack` button (latest release asset) and a "Télécharger tous les mods (.zip)" button.
The zip is built in the visitor's browser (fflate, bundled) from the Modrinth CDN files listed in `public/mods-manifest.json` (CORS is open on `cdn.modrinth.com`), with a SHA-512 check on every jar. The site never hosts jars.
`pipeline/zipmanifest.ts` writes the manifest (and `src/data/zip-manifest.json` for the page text) on every pipeline run, so it follows the 5-minute update cycle. Mods that are not on Modrinth, restricted, or server-only are counted but not listed.
