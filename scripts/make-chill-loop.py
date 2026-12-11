#!/usr/bin/env python3
"""Synthesizes the site's calm lo-fi loop (public/chill/chill-loop.ogg and .mp3).

Everything is generated from sine waves, noise and a fixed random seed: an original piece,
no samples, no third-party music. Released under CC0 1.0 (public domain) by the Modpack project.
Needs numpy and ffmpeg.  Usage: python3 scripts/make-chill-loop.py
"""
import subprocess, wave, struct, sys
from pathlib import Path
import numpy as np

SR = 44100
BPM = 72
BEAT = 60 / BPM
BARS = 16
LOOP = BARS * 4 * BEAT
TAIL = 3.0
rng = np.random.default_rng(20261211)
N = int((LOOP + TAIL) * SR)
t_full = np.arange(N) / SR

def midi(n):
    return 440.0 * 2 ** ((n - 69) / 12)

def add(buf, start, sig):
    i = int(start * SR)
    if i >= len(buf):
        return
    j = min(len(buf), i + len(sig))
    buf[i:j] += sig[: j - i]

def keys(freq, dur, vel=1.0):
    """Soft electric-piano-ish tone: a few partials, bell partial decays fast."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    env = np.minimum(1, t / 0.006) * np.exp(-t * 1.9)
    bell = np.exp(-t * 9)
    det = 1 + 0.0007
    s = (np.sin(2 * np.pi * freq * t) * 1.0
         + 0.35 * np.sin(2 * np.pi * freq * 2 * det * t) * np.exp(-t * 3)
         + 0.18 * np.sin(2 * np.pi * freq * 4 * t) * bell
         + 0.10 * np.sin(2 * np.pi * freq * 7 * t) * bell)
    tail = np.minimum(1, (dur - t) / 0.12)
    return s * env * tail * vel

def bass(freq, dur, vel=1.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    env = np.minimum(1, t / 0.01) * np.exp(-t * 1.3) * np.minimum(1, (dur - t) / 0.08)
    s = np.sin(2 * np.pi * freq * t) + 0.25 * np.sin(2 * np.pi * freq * 2 * t)
    return s * env * vel

def lead(freq, dur, vel=1.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    vib = 1 + 0.004 * np.sin(2 * np.pi * 5 * t) * np.minimum(1, t / 0.4)
    ph = 2 * np.pi * np.cumsum(freq * vib) / SR
    env = np.minimum(1, t / 0.03) * np.exp(-t * 1.6) * np.minimum(1, (dur - t) / 0.15)
    return (np.sin(ph) + 0.2 * np.sin(2 * ph)) * env * vel

def fft_filter(x, low=None, high=None):
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    g = np.ones_like(f)
    if low:
        g *= 1 / np.sqrt(1 + (f / low) ** 4)
    if high:
        g *= 1 / np.sqrt(1 + (high / np.maximum(f, 1e-3)) ** 4)
    return np.fft.irfft(X * g, len(x))

def noise_hit(dur, lp, decay):
    n = int(dur * SR)
    t = np.arange(n) / SR
    s = fft_filter(rng.standard_normal(n), low=lp, high=200)
    return s * np.exp(-t * decay)

# 8-bar progression, repeated twice (second pass has a different melody).
PROG = [
    ("Fmaj9",  [41, 57, 60, 64, 67]),   # root + voicing
    ("Em9",    [40, 55, 59, 62, 66]),
    ("Dm9",    [38, 57, 60, 64, 65]),
    ("G13",    [43, 59, 62, 64, 69]),
    ("Cmaj9",  [36, 55, 59, 62, 64]),
    ("Am9",    [45, 55, 60, 64, 67]),
    ("Dm9",    [38, 57, 60, 64, 65]),
    ("Gsus4",  [43, 55, 60, 62, 67]),
]
MEL = [
    [(0, 1.5, 72), (2, 1, 69), (3, 1, 67)],
    [(0, 2, 71), (2.5, 1.5, 67)],
    [(0, 1, 69), (1.5, 1, 72), (3, 1, 74)],
    [(0, 3, 71), (3, 1, 67)],
    [(0, 1.5, 76), (2, 2, 72)],
    [(0, 1, 72), (1.5, 1, 69), (3, 1, 67)],
    [(0.5, 1.5, 65), (2.5, 1.5, 69)],
    [(0, 4, 67)],
]
MEL2 = [
    [(1, 1, 72), (2.5, 1.5, 76)],
    [(0, 1.5, 74), (2, 2, 71)],
    [(0, 2, 72), (3, 1, 69)],
    [(0, 1, 67), (1.5, 1, 71), (3, 1, 74)],
    [(0, 3, 79), (3.5, 0.5, 76)],
    [(0, 1.5, 76), (2, 2, 72)],
    [(0, 1, 74), (1.5, 1, 72), (3, 1, 69)],
    [(0, 3.5, 71)],
]

keysb = np.zeros(N); bassb = np.zeros(N); drums = np.zeros(N); leadb = np.zeros(N)
kick = None
for bar in range(BARS):
    b0 = bar * 4 * BEAT
    name, voicing = PROG[bar % 8]
    root, *chord = voicing
    # chord stabs: beat 1 (long) and the "and" of 3 (short), lightly strummed
    for k, n in enumerate(chord):
        add(keysb, b0 + k * 0.018, keys(midi(n), 3.2 * BEAT, 0.34))
        add(keysb, b0 + 2.5 * BEAT + k * 0.014, keys(midi(n), 1.0 * BEAT, 0.20))
    # bass
    add(bassb, b0, bass(midi(root), 2.2 * BEAT, 0.9))
    add(bassb, b0 + 2.5 * BEAT, bass(midi(root + (7 if bar % 2 else 0)), 1.2 * BEAT, 0.65))
    # drums: soft kick on 1 and 3.5, snare on 2 and 4, swung hats
    for kb in (0, 2.5):
        n = int(0.28 * SR); tt = np.arange(n) / SR
        k = np.sin(2 * np.pi * (48 + 90 * np.exp(-tt * 28)) * tt) * np.exp(-tt * 11)
        add(drums, b0 + kb * BEAT, k * 0.9)
    for sb in (1, 3):
        add(drums, b0 + sb * BEAT, noise_hit(0.22, 2800, 16) * 0.55)
    for h in range(8):
        sw = 0.16 * BEAT if h % 2 else 0
        add(drums, b0 + (h * 0.5) * BEAT + sw, noise_hit(0.05, 9000, 70) * (0.16 if h % 2 else 0.22))
    # melody, sparse
    mel = (MEL if (bar // 8) == 0 else MEL2)[bar % 8]
    for (off, ln, note) in mel:
        add(leadb, b0 + off * BEAT, lead(midi(note), ln * BEAT * 0.95, 0.20))

# vinyl crackle + soft room hiss
crackle = np.zeros(N)
for pos in rng.integers(0, N - 200, int(LOOP * 5)):
    crackle[pos:pos + 40] += rng.standard_normal(40) * rng.uniform(0.01, 0.05) * np.exp(-np.arange(40) / 9)
hiss = fft_filter(rng.standard_normal(N), low=6000, high=1500) * 0.004

mix = keysb * 0.9 + bassb * 0.7 + drums * 0.55 + leadb * 0.8
# gentle tape-ish warmth: low-pass, then a short reverb (exponentially decaying noise)
mix = fft_filter(mix, low=4800, high=40)
ir_n = int(1.6 * SR)
ir = fft_filter(rng.standard_normal(ir_n), low=3500) * np.exp(-np.arange(ir_n) / SR * 3.2)
ir[0] = 0
L = 1 << (N + ir_n).bit_length()
wet = np.fft.irfft(np.fft.rfft(mix, L) * np.fft.rfft(ir, L), L)[:N] * 0.045
mix = mix + wet + crackle + hiss

# fold the tail back onto the start so the loop is seamless
loop_n = int(LOOP * SR)
out = mix[:loop_n].copy()
tail = mix[loop_n:loop_n + (N - loop_n)]
out[: len(tail)] += tail
out -= out.mean()
out *= 0.89 / np.max(np.abs(out))
fade = int(0.003 * SR)
out[:fade] *= np.linspace(0, 1, fade); out[-fade:] *= np.linspace(1, 0, fade)

stereo = np.stack([out, np.roll(out, 61)], axis=1)  # tiny Haas offset for width
pcm = (np.clip(stereo, -1, 1) * 32767).astype("<i2")
dest = Path(__file__).resolve().parent.parent / "public" / "chill"
dest.mkdir(parents=True, exist_ok=True)
wav = dest / "_loop.wav"
with wave.open(str(wav), "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
for ext, args in (("ogg", ["-c:a", "libvorbis", "-q:a", "2"]), ("mp3", ["-c:a", "libmp3lame", "-b:a", "96k"])):
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-map_metadata", "-1", *args, str(dest / f"chill-loop.{ext}")], check=True)
wav.unlink()
print(f"loop {LOOP:.1f}s -> {dest}")
