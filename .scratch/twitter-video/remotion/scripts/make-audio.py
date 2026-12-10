"""
Synthesises the X launch video's audio bed (41 s, 48 kHz stereo WAV), fully
original: an understated lo-fi/ambient pulse plus tactile clicks placed on the
video's own events (keystrokes, drafting ticks, cursor clicks, dark-mode switch).

The event frames mirror the scene timings in src/ (60 fps, beat offsets from
src/theme.ts). Both cuts share the timeline, so one track serves CA and EN.

Usage: python3 scripts/make-audio.py out/audio.wav
"""
import sys
import wave

import numpy as np

SR = 48000
FPS = 60
DUR = 2166 / 60
N = int(SR * DUR)
rng = np.random.default_rng(7)

# Beat offsets (frames), as in src/theme.ts
HOOK, REVEAL, PROMPT, EXAM, PRIVACY, END = 0, 240, 450, 780, 1656, 1866

L = np.zeros(N)
R = np.zeros(N)


def add(sig, t, gain=1.0, pan=0.0):
    i = int(t * SR)
    if i >= N:
        return
    sig = sig[: N - i] * gain
    L[i : i + len(sig)] += sig * np.sqrt(0.5 * (1 - pan))
    R[i : i + len(sig)] += sig * np.sqrt(0.5 * (1 + pan))


def env(n, attack, release):
    e = np.ones(n)
    a = max(1, int(attack * SR))
    r = max(1, int(release * SR))
    e[:a] = np.linspace(0, 1, a)
    e[-r:] *= np.linspace(1, 0, r) ** 2
    return e


def smooth(x, k):
    """Cheap low-pass: moving average of k samples."""
    return np.convolve(x, np.ones(k) / k, mode="same")


# ---------------------------------------------------------------- music bed
BPM = 90
BEAT = 60 / BPM
BAR = 4 * BEAT
midi = lambda m: 440 * 2 ** ((m - 69) / 12)
# Fmaj9 → Em7 → Dm9 → Cmaj7(add9), two bars each (warm, unresolved, study-room calm)
CHORDS = [[41, 57, 60, 64, 67], [40, 55, 59, 62, 67], [38, 57, 60, 64, 65], [36, 55, 59, 62, 64]]


def pad_note(f, dur):
    n = int(dur * SR)
    t = np.arange(n) / SR
    s = np.zeros(n)
    for det, g in ((-0.12, 0.5), (0.0, 1.0), (0.11, 0.5)):
        ff = f * 2 ** (det / 12)
        s += g * (np.sin(2 * np.pi * ff * t) + 0.18 * np.sin(4 * np.pi * ff * t))
    trem = 1 + 0.06 * np.sin(2 * np.pi * 0.25 * t)
    return s * trem * env(n, 0.9, 1.4)


t0 = 0.0
k = 0
while t0 < DUR:
    chord = CHORDS[k % 4]
    dur = 2 * BAR + 1.2
    for j, m in enumerate(chord):
        g = 0.05 if j == 0 else 0.022
        add(pad_note(midi(m), dur), t0, g, pan=(j - 2) * 0.25)
    t0 += 2 * BAR
    k += 1


def kick():
    n = int(0.35 * SR)
    t = np.arange(n) / SR
    f = 52 + 60 * np.exp(-t * 30)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * np.exp(-t * 9)


def hat():
    n = int(0.06 * SR)
    x = np.diff(rng.standard_normal(n + 1))
    return x * np.exp(-np.arange(n) / SR * 70)


def rim():
    n = int(0.05 * SR)
    t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 1700 * t) * 0.5 + np.diff(rng.standard_normal(n + 1)) * 0.3) * np.exp(-t * 90)


# Pulse: kick on 1 and 3 from the reveal, off-beat hats from the prompt, a rim on 4.
# Drops out under the end card so the CTA lands on the pad alone.
start_kick = REVEAL / FPS
start_hat = PROMPT / FPS
stop = END / FPS + 0.2
b = 0
while b * BEAT < DUR:
    t = b * BEAT
    if start_kick <= t < stop and b % 2 == 0:
        add(kick(), t, 0.25)
    if start_hat <= t < stop:
        add(hat(), t + BEAT / 2, 0.05 * (1.0 if b % 2 else 0.7), pan=0.3)
        if b % 4 == 3:
            add(rim(), t, 0.05, pan=-0.2)
    b += 1

# ---------------------------------------------------------------- foley
def click(freq=3200, decay=180, noise=0.6, length=0.03):
    n = int(length * SR)
    t = np.arange(n) / SR
    tone = np.sin(2 * np.pi * freq * t)
    nz = np.diff(rng.standard_normal(n + 1))
    return (tone * (1 - noise) + nz * noise) * np.exp(-t * decay)


def key():
    """Soft keyboard tap: low body + a little top."""
    n = int(0.045 * SR)
    t = np.arange(n) / SR
    body = np.sin(2 * np.pi * rng.uniform(170, 230) * t) * np.exp(-t * 90)
    top = smooth(rng.standard_normal(n), 3) * np.exp(-t * 160)
    return body * 0.7 + top * 0.5


def thud():
    n = int(0.25 * SR)
    t = np.arange(n) / SR
    return np.sin(2 * np.pi * (70 + 40 * np.exp(-t * 25)) * t) * np.exp(-t * 14)


def switch():
    """Dark-mode toggle: two-part mechanical click with a low body."""
    return np.concatenate([click(2400, 150, 0.5, 0.025), np.zeros(int(0.018 * SR)), click(1500, 120, 0.4, 0.04)]) * 0.9


def chime():
    n = int(1.2 * SR)
    t = np.arange(n) / SR
    s = sum(np.sin(2 * np.pi * midi(m) * t) * g for m, g in ((76, 1.0), (83, 0.5), (88, 0.25)))
    return s * env(n, 0.005, 1.1)


at = lambda frame: frame / FPS


def typing(offset, start, per_frame, length, gain):
    for c in range(0, length, 2):
        f = offset + start + c / per_frame
        add(key(), at(f) + rng.uniform(-0.006, 0.006), gain * rng.uniform(0.7, 1.0), pan=rng.uniform(-0.3, 0.3))


# Hook: frame snap, school strip flashes, PDF collapse into the vermilion rule
add(click(4200, 220, 0.5), 0.0, 0.35)
for i in range(8):
    add(click(2600 + i * 120, 260, 0.4, 0.02), at(HOOK + 40 + i * 10), 0.16, pan=-0.6 + i * 0.17)
add(click(3000, 200, 0.6), at(HOOK + 150), 0.25)
add(thud(), at(HOOK + 150 + 48), 0.35)

# Reveal: hard cut, wordmark snap, install command typed, three pills
add(click(3600, 200, 0.5), at(REVEAL), 0.28)
add(click(2200, 140, 0.5, 0.04), at(REVEAL + 10), 0.3)
typing(REVEAL, 54, 0.78, len("claude mcp add colzes -- npx -y @m2gas/colzes"), 0.22)
for i in range(3):
    add(click(2800, 240, 0.4, 0.02), at(REVEAL + 122 + i * 10), 0.18)

# Prompt: question typed, tool calls tick done
add(click(3600, 200, 0.5), at(PROMPT), 0.22)
typing(PROMPT, 6, 1.45, 80, 0.2)
for f in (122, 162, 222):
    add(click(3400, 200, 0.3, 0.03), at(PROMPT + f), 0.2)
    add(click(5100, 260, 0.2, 0.02), at(PROMPT + f) + 0.035, 0.12)

# Exam sheet: cut, cursor clicks, solutions arriving, dark-mode switch
add(click(3600, 200, 0.5), at(EXAM), 0.25)
for f in (220, 280, 335, 510, 590):
    add(click(2600, 200, 0.45, 0.03), at(EXAM + f), 0.3)
add(chime(), at(EXAM + 650), 0.05)
add(switch(), at(EXAM + 768), 0.42)
add(thud(), at(EXAM + 768), 0.18)

# Privacy: grid columns snapping in
add(click(3600, 200, 0.5), at(PRIVACY), 0.22)
for i in range(3):
    add(click(2400 + i * 200, 220, 0.45, 0.025), at(PRIVACY + 24 + i * 22), 0.22)

# End card: frame, command box, closing chime
add(click(3600, 200, 0.5), at(END), 0.22)
add(click(2200, 150, 0.5, 0.04), at(END + 30), 0.26)
add(chime(), at(END + 32), 0.06)

# ---------------------------------------------------------------- master
fade = int(1.6 * SR)
for ch in (L, R):
    ch[-fade:] *= np.linspace(1, 0, fade) ** 1.5
    ch[: int(0.004 * SR)] *= np.linspace(0, 1, int(0.004 * SR))
mix = np.stack([L, R], axis=1)
mix = np.tanh(mix * 1.2) / np.tanh(1.2)  # gentle soft clip
mix *= 10 ** (-1.5 / 20) / np.max(np.abs(mix))
pcm = (mix * 32767).astype("<i2")
with wave.open(sys.argv[1], "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print("ok", sys.argv[1])
