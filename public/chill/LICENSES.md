# Chill skin assets

All of these files are original works made for this project and released under CC0 1.0 (public domain). No Minecraft, Mojang or third-party assets are used.

| File | What it is | Source |
| --- | --- | --- |
| `chill-loop.ogg`, `chill-loop.mp3` | 53 s calm lo-fi loop (piano chords, bass, soft drums, vinyl crackle) | Synthesized from sine waves and noise by `scripts/make-chill-loop.py` (fixed random seed). Regenerate with `python3 scripts/make-chill-loop.py` (needs numpy and ffmpeg). |
| `clouds.svg`, `hills-far.svg`, `hills-mid.svg`, `hills-near.svg` | Blocky pixel-art background layers (sky is CSS) | Drawn from plain rectangles by `scripts/make-chill-scene.py`. |
| `music.js` | Music player: volume 0.2, autoplay attempt, first-gesture fallback, mute toggle saved in localStorage | Written for this site. |
| `scene.js` | Gentle parallax for the hill layers (off with reduced motion) | Written for this site. |
