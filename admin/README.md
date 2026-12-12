# admin/

`extra-mods.json` holds the client-side mods the owner adds on the hidden admin page (`/<adminPath>/mods/`).

- The page commits this file with the owner's own GitHub token. The update pipeline only **reads** it: it never rewrites or deletes it, so the 5-minute sync cannot wipe the list.
- Each entry points to a file on `cdn.modrinth.com` with its sha1/sha512. Nothing is hosted in this repo.
- The extras go into `Modpack.mrpack` (with `env`, client-only by default) and the "download all mods" zip, and are shown on the pack page as "client uniquement".
- A mod that is also on the server keeps the server version.
- A push to this file starts one workflow run, which publishes exactly one new release.
