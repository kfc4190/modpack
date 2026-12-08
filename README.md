# Modpack

Site et modpack du serveur Minecraft **Modpack** (Fabric 1.21.11).

- Site : https://kfc4190.github.io/modpack/
- Dernier pack : https://github.com/kfc4190/modpack/releases/latest/download/Modpack.mrpack
- Serveur : `cosmos.dathost.net:17094`

## Fonctionnement

`scripts/update.py` lit le dossier `mods/` du serveur DatHost (lecture seule, FTP puis API DatHost en secours),
retrouve chaque jar sur Modrinth par son hash, reconstruit `Modpack.mrpack` quand quelque chose change,
publie une GitHub Release et régénère `docs/data/*.json` (version, mods, changelog, wiki, journal).
Les jars non présents sur Modrinth et sous licence « tous droits réservés » ne sont pas redistribués :
le site les liste comme installations manuelles.

`.github/workflows/modpack.yml` lance la vérification toutes les 5 minutes, publie la release et redéploie GitHub Pages.

Secrets : `MC_FTP_HOST`, `MC_FTP_PORT`, `MC_FTP_USER`, `MC_FTP_PASSWORD`, `DATHOST_SERVER_ID` (+ `DATHOST_EMAIL`, `DATHOST_PASSWORD` si le FTP ne suffit pas).
