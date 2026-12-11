#!/usr/bin/env python3
"""Draws the chill skin's background layers as blocky pixel-art SVGs (public/chill/*.svg).
Original artwork made from plain rectangles: no Minecraft or Mojang assets. CC0 1.0.
Usage: python3 scripts/make-chill-scene.py"""
import math, random
from pathlib import Path

U = 16
W, H = 1600, 480
OUT = Path(__file__).resolve().parent.parent / "public" / "chill"
OUT.mkdir(parents=True, exist_ok=True)

def svg(body, w=W, h=H, extra=""):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" shape-rendering="crispEdges" preserveAspectRatio="xMidYMax slice">{extra}{body}</svg>\n'

def rect(x, y, w, h, fill, op=None):
    o = f' fill-opacity="{op}"' if op is not None else ""
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{fill}"{o}/>'

def heights(seed, base, amp, wl):
    r = random.Random(seed)
    ph = [r.uniform(0, 6.28) for _ in range(3)]
    cols = W // U
    hs = []
    for c in range(cols):
        v = base + amp * (0.55 * math.sin(c / wl + ph[0]) + 0.3 * math.sin(c / (wl * 0.43) + ph[1]) + 0.15 * math.sin(c / (wl * 0.21) + ph[2]))
        hs.append(max(2, round(v)))
    return hs

def hill(hs, fill, top, rows_h=H // U):
    parts = []
    for c, h in enumerate(hs):
        y = (rows_h - h) * U
        parts.append(rect(c * U, y, U, h * U, fill))
        parts.append(rect(c * U, y, U, U, top))
    return parts

def oak(x, ybase, s=1, leaf="#4d8f5e", leaf2="#6cae72", trunk="#6b4a3a"):
    p = [rect(x + U * s, ybase - 3 * U * s, 2 * U * s // 1, 3 * U * s, trunk)]
    p.append(rect(x - U * s, ybase - 6 * U * s, 6 * U * s, 3 * U * s, leaf))
    p.append(rect(x, ybase - 7 * U * s, 4 * U * s, U * s, leaf2))
    p.append(rect(x - U * s, ybase - 6 * U * s, 6 * U * s, U * s, leaf2, 0.55))
    return p

def spruce(x, ybase, s=1, c1="#3f7a68", c2="#5c9a80", trunk="#5b4136"):
    p = [rect(x + U * s, ybase - 2 * U * s, 2 * U * s, 2 * U * s, trunk)]
    widths = [6, 5, 4, 3, 2, 1]
    for i, w in enumerate(widths):
        y = ybase - (3 + i * 1.5) * U * s
        ww = w * U * s
        p.append(rect(x + U * s - ww // 2 + (U * s) // 1 - (U * s if w % 2 else 0) // 1, int(y), ww, int(2 * U * s), c1 if i % 2 else c2))
    return p

# far hills: pale lavender, with a faint stepped ridge
far = hill(heights(3, 12, 6, 6.0), "#b8b2e4", "#cbc6ee")
(OUT / "hills-far.svg").write_text(svg("".join(far)))

# mid hills: dusk blue-teal with sparse spruces
hs = heights(11, 9, 4, 5.0)
mid = hill(hs, "#7f9fcb", "#97b4d8")
r = random.Random(5)
for c in range(2, W // U - 6, 1):
    if r.random() < 0.075:
        mid += spruce(c * U, (H // U - hs[c]) * U + U, 1, "#5a7fae", "#6f93bd", "#52628f")
(OUT / "hills-mid.svg").write_text(svg("".join(mid)))

# near hills: teal green, oaks, a cabin with warm lit windows, a fence, fireflies live in CSS
hs = heights(21, 6, 2.2, 7.0)
# flatten a plateau for the cabin
cab_c = 83  # column of the cabin's left edge (about 83% across)
for c in range(cab_c - 4, cab_c + 15):
    hs[c] = 6
near = hill(hs, "#4f8f82", "#74b08a")
r = random.Random(8)
for c in range(1, W // U - 7):
    if cab_c - 6 < c < cab_c + 17:
        continue
    if r.random() < 0.05:
        near += oak(c * U, (H // U - hs[c]) * U + U, 1 if r.random() < 0.6 else 1.0)
ground = (H // U - 6) * U + U  # y of the plateau ground line
cx = cab_c * U
# cabin walls: log rows
for row in range(5):
    near.append(rect(cx, ground - (row + 1) * U, 10 * U, U, "#8d5f43" if row % 2 else "#7d5239"))
near.append(rect(cx, ground - 5 * U, 10 * U, 2, "#a8744f"))
# roof (stepped)
roof = [(-1, 11), (0, 9), (1, 7), (2, 5), (3, 3)]
for i, (off, wcols) in enumerate(roof):
    near.append(rect(cx + off * U, ground - (6 + i) * U, wcols * U, U, "#5b3e55" if i % 2 else "#6c4a63"))
# chimney
near.append(rect(cx + 7 * U, ground - 10 * U, 2 * U, 4 * U, "#6b6275"))
# door and windows
near.append(rect(cx + 4 * U, ground - 3 * U, 2 * U, 3 * U, "#4b3328"))
near.append(rect(cx + 4 * U + 24, ground - 24, 5, 5, "#e9c46a"))
glow = '<circle cx="{x}" cy="{y}" r="30" fill="#ffd27a" fill-opacity="0.16" class="glow"/>'
for wx in (1, 7):
    near.append(glow.format(x=cx + wx * U + U, y=ground - 2 * U - 8))
    near.append(rect(cx + wx * U, ground - 3 * U, 2 * U, 2 * U, "#ffd98a", None).replace("/>", ' class="lit"/>'))
    near.append(rect(cx + wx * U + U - 1, ground - 3 * U, 2, 2 * U, "#8d5f43"))
    near.append(rect(cx + wx * U, ground - 2 * U - 1, 2 * U, 2, "#8d5f43"))
# smoke from the chimney
for i in range(4):
    near.append(f'<rect x="{cx + 7 * U + 8}" y="{ground - 10 * U - 10}" width="{10 + i * 2}" height="{10 + i * 2}" fill="#f4eefc" fill-opacity="0.0" class="smoke s{i}"/>')
# fence and lantern post
for i in range(6):
    near.append(rect(cx + 12 * U + i * 2 * U, ground - 2 * U, 6, 2 * U, "#9b6e4f"))
near.append(rect(cx + 12 * U, ground - 2 * U + 4, 10 * U, 5, "#9b6e4f"))
near.append(rect(cx - 3 * U, ground - 4 * U, 5, 4 * U, "#6b4a3a"))
near.append(rect(cx - 3 * U - 5, ground - 5 * U, 15, 15, "#ffd98a").replace("/>", ' class="lit"/>'))
near.append('<circle cx="%d" cy="%d" r="26" fill="#ffd27a" fill-opacity="0.16" class="glow"/>' % (cx - 3 * U + 3, ground - 5 * U + 8))
style = """<style>
.lit{animation:warm 7s ease-in-out infinite}
.glow{animation:warm 7s ease-in-out infinite}
.smoke{animation:rise 9s ease-out infinite}
.s1{animation-delay:-2.2s}.s2{animation-delay:-4.5s}.s3{animation-delay:-6.7s}
@keyframes warm{0%,100%{opacity:1}50%{opacity:.78}}
@keyframes rise{0%{transform:translate(0,0);fill-opacity:0}15%{fill-opacity:.55}100%{transform:translate(22px,-120px);fill-opacity:0}}
@media (prefers-reduced-motion:reduce){.lit,.glow,.smoke{animation:none}.smoke{display:none}}
</style>"""
(OUT / "hills-near.svg").write_text(svg("".join(near), extra=style))

# clouds: two identical 1600-wide halves so the CSS drift loops without a seam
def cloud(x, y, w, rows, color="#fff6f2", shade="#f0d9e6"):
    p = []
    for i, cw in enumerate(rows):
        off = (w - cw) // 2
        p.append(rect(x + off * U, y + i * U, cw * U, U, color if i < len(rows) - 1 else shade, 0.9))
    return p
tile = []
specs = [(60, 40, [3, 6, 8, 5]), (420, 120, [2, 5, 7, 4]), (760, 20, [4, 7, 9, 6]), (1100, 100, [3, 5, 6, 4]), (1380, 50, [2, 4, 6, 3])]
for (x, y, rows) in specs:
    tile += cloud(x, y, max(rows), rows)
body = "".join(tile) + f'<g transform="translate({W} 0)">' + "".join(tile) + "</g>"
(OUT / "clouds.svg").write_text(svg(body, w=2 * W, h=200, extra="").replace('preserveAspectRatio="xMidYMax slice"', 'preserveAspectRatio="xMinYMin meet"'))
print("scene written to", OUT)
