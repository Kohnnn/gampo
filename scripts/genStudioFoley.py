#!/usr/bin/env python3
"""
GamPo v2.17.0 — 44.1kHz Stereo Physical-Modeling Studio Foley & Room Ambience Generator.

Zero 8-bit waveforms: strictly NO square waves, NO raw sawtooths, NO chiptune arpeggios.
Uses modal acoustic resonators (ivory, wood, ceramic, bronze, crystal), Karplus-Strong
plucked strings / marimba / guzheng, velvet lowpass sub-impacts, algorithmic stereo plate
reverb, and warm soft-clipping bus mastering (-1.5 dBFS).
"""
from __future__ import annotations

import os
import wave
from pathlib import Path
import numpy as np
from scipy import signal

SR = 44100
ROOT = Path(__file__).resolve().parent.parent / "public" / "audio"


def rng(seed: int) -> np.random.Generator:
    return np.random.default_rng(seed)


def biquad_lp(x: np.ndarray, cutoff: float, order: int = 2) -> np.ndarray:
    nyq = SR * 0.5
    wn = np.clip(cutoff / nyq, 0.001, 0.99)
    sos = signal.butter(order, wn, btype="low", output="sos")
    return signal.sosfilt(sos, x)


def biquad_hp(x: np.ndarray, cutoff: float, order: int = 2) -> np.ndarray:
    nyq = SR * 0.5
    wn = np.clip(cutoff / nyq, 0.001, 0.99)
    sos = signal.butter(order, wn, btype="high", output="sos")
    return signal.sosfilt(sos, x)


def biquad_bp(x: np.ndarray, lo: float, hi: float, order: int = 2) -> np.ndarray:
    nyq = SR * 0.5
    w1 = np.clip(lo / nyq, 0.001, 0.97)
    w2 = np.clip(hi / nyq, w1 + 0.002, 0.99)
    sos = signal.butter(order, [w1, w2], btype="band", output="sos")
    return signal.sosfilt(sos, x)


def stereo_reverb(left: np.ndarray, right: np.ndarray, decay: float = 0.28, mix: float = 0.18) -> tuple[np.ndarray, np.ndarray]:
    """Lush, short stereo studio plate reverb via multi-tap prime delays."""
    n = len(left)
    out_l = left.copy()
    out_r = right.copy()
    taps_l = [(int(0.017 * SR), 0.48), (int(0.029 * SR), 0.34), (int(0.047 * SR), 0.24), (int(0.071 * SR), 0.16), (int(0.109 * SR), 0.10)]
    taps_r = [(int(0.019 * SR), 0.48), (int(0.031 * SR), 0.34), (int(0.053 * SR), 0.24), (int(0.079 * SR), 0.16), (int(0.113 * SR), 0.10)]
    wet_l = np.zeros(n)
    wet_r = np.zeros(n)
    for d, g in taps_l:
        if d < n:
            wet_l[d:] += left[:-d] * g * decay
    for d, g in taps_r:
        if d < n:
            wet_r[d:] += right[:-d] * g * decay
    wet_l = biquad_lp(wet_l, 5200.0)
    wet_r = biquad_lp(wet_r, 5200.0)
    # Cross-feed subtle stereo width
    out_l = out_l * (1.0 - mix) + (wet_l * 0.8 + wet_r * 0.2) * mix
    out_r = out_r * (1.0 - mix) + (wet_r * 0.8 + wet_l * 0.2) * mix
    return out_l, out_r


def modal_hit(
    dur: float,
    modes: list[tuple[float, float, float]],
    seed: int = 1,
    click_cutoff: float = 4200.0,
    click_amp: float = 0.25,
    pan: float = 0.0,
) -> tuple[np.ndarray, np.ndarray]:
    """Physical modal resonator (wood, ivory, ceramic, bronze, crystal)."""
    n = int(SR * dur)
    t = np.arange(n, dtype=np.float64) / SR
    g = rng(seed)
    sig = np.zeros(n, dtype=np.float64)
    for freq, amp, tau in modes:
        phase = g.uniform(0, 2 * np.pi)
        env = np.exp(-t / max(tau, 0.002)) * (1.0 - np.exp(-t / 0.0012))
        sig += amp * np.sin(2 * np.pi * freq * t + phase) * env
    if click_amp > 0:
        imp = g.standard_normal(n) * np.exp(-t / 0.0035)
        sig += biquad_lp(imp, click_cutoff) * click_amp
    gl = np.sqrt(0.5 * (1.0 - np.clip(pan, -0.8, 0.8)))
    gr = np.sqrt(0.5 * (1.0 + np.clip(pan, -0.8, 0.8)))
    return sig * gl, sig * gr


def karplus_pluck(freq: float, dur: float, brightness: float = 0.5, damping: float = 0.996, seed: int = 7) -> np.ndarray:
    """Acoustic plucked string / harp / guzheng via Karplus-Strong waveguide."""
    n = int(SR * dur)
    p = max(4, int(round(SR / freq)))
    g = rng(seed)
    buf = g.standard_normal(p)
    buf = biquad_lp(buf, 1400.0 + brightness * 6800.0)
    buf -= np.mean(buf)
    out = np.zeros(n, dtype=np.float64)
    idx = 0
    for i in range(n):
        nxt = (idx + 1) % p
        val = buf[idx]
        out[i] = val
        buf[idx] = damping * (0.52 * buf[idx] + 0.48 * buf[nxt])
        idx = nxt
    fade = np.minimum(1.0, np.arange(n) / (0.004 * SR))
    tail = np.minimum(1.0, np.arange(n - 1, -1, -1) / (0.03 * SR))
    return out * fade * tail


def marimba_note(freq: float, dur: float, seed: int = 11, pan: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
    """Warm rosewood marimba / acoustic mallet bar."""
    modes = [
        (freq, 1.0, dur * 0.36),
        (freq * 3.98, 0.32, dur * 0.14),
        (freq * 9.12, 0.10, dur * 0.05),
    ]
    return modal_hit(dur, modes, seed=seed, click_cutoff=2800.0, click_amp=0.18, pan=pan)


def bell_chime(freq: float, dur: float, seed: int = 19, pan: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
    """Crystalline studio glass/bronze bell chime (warm, zero harsh harmonics)."""
    modes = [
        (freq, 1.0, dur * 0.42),
        (freq * 2.0, 0.45, dur * 0.30),
        (freq * 2.756, 0.24, dur * 0.22),
        (freq * 4.07, 0.12, dur * 0.14),
    ]
    return modal_hit(dur, modes, seed=seed, click_cutoff=6500.0, click_amp=0.06, pan=pan)


def mix_at(dst_l: np.ndarray, dst_r: np.ndarray, src_l: np.ndarray, src_r: np.ndarray, start_sec: float, gain: float = 1.0) -> None:
    s = int(start_sec * SR)
    if s >= len(dst_l):
        return
    e = min(len(dst_l), s + len(src_l))
    cnt = e - s
    if cnt > 0:
        dst_l[s:e] += src_l[:cnt] * gain
        dst_r[s:e] += src_r[:cnt] * gain


def save_wav(rel_path: str, left: np.ndarray, right: np.ndarray, peak_db: float = -1.5, reverb_mix: float = 0.16) -> None:
    if reverb_mix > 0:
        left, right = stereo_reverb(left, right, decay=0.32, mix=reverb_mix)
    # Remove DC offset
    left = biquad_hp(left, 22.0, order=1)
    right = biquad_hp(right, 22.0, order=1)
    # Smooth 4ms edge fades
    fade_n = min(int(0.004 * SR), len(left) // 8)
    if fade_n > 1:
        ramp = np.linspace(0.0, 1.0, fade_n)
        left[:fade_n] *= ramp
        right[:fade_n] *= ramp
        left[-fade_n:] *= ramp[::-1]
        right[-fade_n:] *= ramp[::-1]
    # Warm analog soft saturation + peak normalize
    peak = max(float(np.max(np.abs(left))), float(np.max(np.abs(right))), 1e-9)
    left = np.tanh((left / peak) * 1.15)
    right = np.tanh((right / peak) * 1.15)
    peak2 = max(float(np.max(np.abs(left))), float(np.max(np.abs(right))), 1e-9)
    target = 10.0 ** (peak_db / 20.0)
    left = np.clip(left * (target / peak2), -1.0, 1.0)
    right = np.clip(right * (target / peak2), -1.0, 1.0)

    interleaved = np.empty(len(left) * 2, dtype=np.int16)
    interleaved[0::2] = (left * 32767.0).astype(np.int16)
    interleaved[1::2] = (right * 32767.0).astype(np.int16)

    out_path = ROOT / rel_path
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out_path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(interleaved.tobytes())


def chord_swell(freqs: list[float], dur: float, step_sec: float = 0.055, style: str = "harp", seed: int = 3) -> tuple[np.ndarray, np.ndarray]:
    n = int(SR * dur)
    l, r = np.zeros(n), np.zeros(n)
    for i, f in enumerate(freqs):
        pan = -0.35 + 0.7 * (i / max(1, len(freqs) - 1))
        if style == "harp":
            p = karplus_pluck(f, max(0.35, dur - i * step_sec), brightness=0.65, damping=0.997, seed=seed + i)
            gl = np.sqrt(0.5 * (1.0 - pan))
            gr = np.sqrt(0.5 * (1.0 + pan))
            mix_at(l, r, p * gl, p * gr, i * step_sec, 0.7)
        elif style == "bell":
            bl, br = bell_chime(f, max(0.35, dur - i * step_sec), seed=seed + i, pan=pan)
            mix_at(l, r, bl, br, i * step_sec, 0.65)
        else:
            ml, mr = marimba_note(f, max(0.28, dur - i * step_sec), seed=seed + i, pan=pan)
            mix_at(l, r, ml, mr, i * step_sec, 0.75)
    return l, r


def sub_thump(dur: float, f0: float = 115.0, f1: float = 42.0, noise_amt: float = 0.15, seed: int = 5) -> tuple[np.ndarray, np.ndarray]:
    n = int(SR * dur)
    t = np.arange(n, dtype=np.float64) / SR
    freq = f1 + (f0 - f1) * np.exp(-t / 0.045)
    phase = 2 * np.pi * np.cumsum(freq) / SR
    env = np.exp(-t / (dur * 0.32)) * (1.0 - np.exp(-t / 0.002))
    body = np.sin(phase) * env
    g = rng(seed)
    air = biquad_lp(g.standard_normal(n), 320.0) * np.exp(-t / 0.05) * noise_amt
    sig = body + air
    return sig * 0.71, sig * 0.71


def coin_burst(dur: float, count: int = 12, seed: int = 41) -> tuple[np.ndarray, np.ndarray]:
    n = int(SR * dur)
    l, r = np.zeros(n), np.zeros(n)
    g = rng(seed)
    base_freqs = [2349.3, 2637.0, 3136.0, 3520.0, 4186.0]
    for i in range(count):
        t0 = (i / max(1, count)) * (dur * 0.65) + g.uniform(0, 0.025)
        f = base_freqs[i % len(base_freqs)] * g.uniform(0.985, 1.015)
        pan = g.uniform(-0.55, 0.55)
        cl, cr = modal_hit(0.24, [(f, 0.9, 0.09), (f * 1.52, 0.45, 0.05), (f * 2.34, 0.2, 0.025)], seed=seed + i, click_cutoff=8000, click_amp=0.1, pan=pan)
        mix_at(l, r, cl, cr, t0, g.uniform(0.55, 0.95))
    return l, r


def pink_noise(n: int, seed: int) -> np.ndarray:
    g = rng(seed)
    white = g.standard_normal(n)
    # Voss-style spectral shaping via 1/sqrt(f) FFT filter
    spec = np.fft.rfft(white)
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    scale = 1.0 / np.maximum(freqs, 18.0) ** 0.55
    scale[0] = 0.0
    pink = np.fft.irfft(spec * scale, n=n)
    return pink / (np.max(np.abs(pink)) + 1e-9)


def make_seamless_loop(left: np.ndarray, right: np.ndarray, xfade_sec: float = 1.5) -> tuple[np.ndarray, np.ndarray]:
    xf = int(xfade_sec * SR)
    n = len(left) - xf
    out_l = left[:n].copy()
    out_r = right[:n].copy()
    fade = 0.5 * (1.0 - np.cos(np.pi * np.linspace(0.0, 1.0, xf)))
    out_l[:xf] = out_l[:xf] * fade + left[n:] * (1.0 - fade)
    out_r[:xf] = out_r[:xf] * fade + right[n:] * (1.0 - fade)
    return out_l, out_r


def generate_all() -> None:
    count = 0

    # --- COMMON ---
    l, r = modal_hit(0.065, [(820, 0.8, 0.012), (1950, 0.4, 0.007)], seed=101, click_cutoff=4500, click_amp=0.35)
    save_wav("common/click.wav", l, r, peak_db=-3.0, reverb_mix=0.05); count += 1

    l, r = chord_swell([523.25, 659.25, 783.99, 987.77, 1174.66], 0.92, step_sec=0.05, style="harp", seed=102)
    save_wav("common/win.wav", l, r, peak_db=-1.5, reverb_mix=0.22); count += 1

    l, r = chord_swell([587.33, 880.0, 1174.66], 0.65, step_sec=0.045, style="bell", seed=103)
    cl, cr = coin_burst(0.65, count=8, seed=104)
    save_wav("common/cashout.wav", l * 0.7 + cl * 0.6, r * 0.7 + cr * 0.6, peak_db=-1.5, reverb_mix=0.18); count += 1

    l, r = sub_thump(0.28, f0=145, f1=68, noise_amt=0.12, seed=105)
    save_wav("common/lose.wav", l, r, peak_db=-4.0, reverb_mix=0.10); count += 1

    l, r = chord_swell([659.25, 987.77, 1318.5], 0.42, step_sec=0.03, style="bell", seed=106)
    save_wav("common/reveal.wav", l, r, peak_db=-2.0, reverb_mix=0.20); count += 1

    # --- SLOTS ---
    # Weighted mechanical spin start (warm motor sweep + wooden lever latch)
    n = int(SR * 0.36)
    t = np.arange(n) / SR
    whir = biquad_bp(rng(201).standard_normal(n), 280, 1400) * np.exp(-((t - 0.14) / 0.12) ** 2) * 0.45
    kl, kr = modal_hit(0.36, [(210, 0.9, 0.04), (480, 0.4, 0.02)], seed=202, click_cutoff=2400, click_amp=0.35)
    save_wav("slots/spinStart.wav", kl + whir, kr + whir, peak_db=-2.0, reverb_mix=0.10); count += 1

    l, r = modal_hit(0.055, [(680, 0.75, 0.011), (1420, 0.35, 0.006)], seed=203, click_cutoff=3200, click_amp=0.25)
    save_wav("slots/reelTick.wav", l, r, peak_db=-4.0, reverb_mix=0.05); count += 1

    # Mechanical weighted reel stop thud + crisp wood/metal click
    sl, sr = sub_thump(0.16, f0=155, f1=62, noise_amt=0.18, seed=204)
    cl, cr = modal_hit(0.16, [(540, 0.6, 0.018), (1280, 0.25, 0.009)], seed=205, click_cutoff=3000, click_amp=0.28)
    save_wav("slots/reelStop.wav", sl * 0.8 + cl * 0.5, sr * 0.8 + cr * 0.5, peak_db=-1.8, reverb_mix=0.08); count += 1

    # Heartbeat anticipation pulse (warm filtered sub double-beat + silky shimmer)
    n = int(SR * 0.95)
    l, r = np.zeros(n), np.zeros(n)
    b1l, b1r = sub_thump(0.25, f0=92, f1=45, noise_amt=0.08, seed=206)
    b2l, b2r = sub_thump(0.28, f0=102, f1=48, noise_amt=0.08, seed=207)
    mix_at(l, r, b1l, b1r, 0.0, 0.85)
    mix_at(l, r, b2l, b2r, 0.26, 1.0)
    shl, shr = bell_chime(880.0, 0.7, seed=208)
    mix_at(l, r, shl, shr, 0.18, 0.22)
    save_wav("slots/anticipation.wav", l, r, peak_db=-2.0, reverb_mix=0.22); count += 1

    l, r = marimba_note(587.33, 0.34, seed=209)
    save_wav("slots/cascadeStep.wav", l, r, peak_db=-2.0, reverb_mix=0.16); count += 1

    l, r = chord_swell([659.25, 987.77, 1318.5, 1975.5], 0.62, step_sec=0.04, style="bell", seed=210)
    save_wav("slots/scatter.wav", l, r, peak_db=-1.5, reverb_mix=0.26); count += 1

    sl, sr = sub_thump(0.32, f0=165, f1=38, noise_amt=0.35, seed=211)
    ml, mr = modal_hit(0.32, [(320, 0.7, 0.07), (780, 0.45, 0.035)], seed=212, click_cutoff=4500, click_amp=0.4)
    save_wav("slots/wantedSlam.wav", sl + ml * 0.6, sr + mr * 0.6, peak_db=-1.2, reverb_mix=0.14); count += 1

    l, r = chord_swell([440.0, 554.37, 659.25, 880.0], 0.55, step_sec=0.035, style="harp", seed=213)
    save_wav("slots/winLine.wav", l, r, peak_db=-2.0, reverb_mix=0.20); count += 1

    l, r = coin_burst(0.60, count=9, seed=214)
    save_wav("slots/moneyCollect.wav", l, r, peak_db=-1.8, reverb_mix=0.18); count += 1

    l, r = modal_hit(0.24, [(620, 0.85, 0.045), (1240, 0.5, 0.028), (2480, 0.2, 0.015)], seed=215, click_cutoff=4200, click_amp=0.22)
    save_wav("slots/stickyLock.wav", l, r, peak_db=-2.0, reverb_mix=0.14); count += 1

    l, r = chord_swell([392.0, 493.88, 587.33, 783.99, 1174.66], 0.72, step_sec=0.055, style="harp", seed=216)
    save_wav("slots/mysteryReveal.wav", l, r, peak_db=-1.8, reverb_mix=0.26); count += 1

    l, r = chord_swell([523.25, 783.99, 1046.5], 0.45, step_sec=0.03, style="bell", seed=217)
    save_wav("slots/holdFill.wav", l, r, peak_db=-1.8, reverb_mix=0.20); count += 1

    l, r = modal_hit(0.32, [(440, 0.8, 0.07), (880, 0.45, 0.04), (1760, 0.22, 0.02)], seed=218, click_cutoff=3500, click_amp=0.25)
    save_wav("slots/wheelLand.wav", l, r, peak_db=-1.8, reverb_mix=0.18); count += 1

    # Lush thunder rumble (filtered pink noise burst + deep sub impact)
    n = int(SR * 1.05)
    t = np.arange(n) / SR
    pn = pink_noise(n, seed=219)
    crack = biquad_bp(pn, 350, 2600) * np.exp(-t / 0.14) * 0.7
    rumble = biquad_lp(pn, 190) * np.exp(-t / 0.45) * 1.1
    sl, sr = sub_thump(1.05, f0=95, f1=34, noise_amt=0.1, seed=220)
    save_wav("slots/thunderStrike.wav", crack + rumble + sl * 0.6, np.roll(crack, 40) + np.roll(rumble, 80) + sr * 0.6, peak_db=-1.2, reverb_mix=0.26); count += 1

    # Steel katana whoosh + crisp metallic ring
    n = int(SR * 0.45)
    t = np.arange(n) / SR
    whoosh = biquad_bp(rng(221).standard_normal(n), 900, 4600) * np.exp(-((t - 0.11) / 0.07) ** 2) * 0.65
    ring_l, ring_r = modal_hit(0.45, [(2450, 0.7, 0.12), (3820, 0.4, 0.07), (5910, 0.2, 0.04)], seed=222, click_cutoff=7000, click_amp=0.15)
    save_wav("slots/katanaSlash.wav", whoosh + ring_l * 0.55, np.roll(whoosh, 25) + ring_r * 0.55, peak_db=-1.6, reverb_mix=0.20); count += 1

    # Western revolver crack
    n = int(SR * 0.42)
    t = np.arange(n) / SR
    snap = biquad_bp(rng(223).standard_normal(n), 400, 3800) * np.exp(-t / 0.045)
    sl, sr = sub_thump(0.42, f0=180, f1=42, noise_amt=0.3, seed=224)
    save_wav("slots/duelShot.wav", snap * 0.8 + sl * 0.7, np.roll(snap, 18) * 0.8 + sr * 0.7, peak_db=-1.2, reverb_mix=0.24); count += 1

    l, r = modal_hit(0.18, [(320, 0.8, 0.03), (640, 0.45, 0.02)], seed=225, click_cutoff=2200, click_amp=0.25)
    save_wav("slots/nudgeStep.wav", l, r, peak_db=-2.2, reverb_mix=0.10); count += 1

    # Crisp paper/book flip
    n = int(SR * 0.24)
    t = np.arange(n) / SR
    paper = biquad_bp(rng(226).standard_normal(n), 1100, 5200) * np.exp(-((t - 0.07) / 0.045) ** 2)
    save_wav("slots/bookFlip.wav", paper, np.roll(paper, 15), peak_db=-2.8, reverb_mix=0.10); count += 1

    # Silky airy orb whoosh + shimmer bell
    n = int(SR * 0.42)
    t = np.arange(n) / SR
    air = biquad_bp(pink_noise(n, 227), 600, 2800) * np.sin(np.pi * np.clip(t / 0.35, 0, 1)) ** 2 * 0.4
    bl, br = bell_chime(1046.5, 0.42, seed=228)
    save_wav("slots/orbFly.wav", air + bl * 0.5, np.roll(air, 30) + br * 0.5, peak_db=-2.2, reverb_mix=0.24); count += 1

    l, r = chord_swell([440.0, 587.33, 880.0], 0.40, step_sec=0.04, style="marimba", seed=229)
    save_wav("slots/meterCharge.wav", l, r, peak_db=-2.0, reverb_mix=0.16); count += 1

    l, r = coin_burst(1.15, count=22, seed=230)
    save_wav("slots/coinShower.wav", l, r, peak_db=-1.5, reverb_mix=0.22); count += 1

    l, r = chord_swell([261.63, 329.63, 392.0, 523.25, 659.25, 783.99, 1046.5], 1.55, step_sec=0.07, style="harp", seed=231)
    cl, cr = coin_burst(1.55, count=18, seed=232)
    save_wav("slots/jackpotFanfare.wav", l * 0.8 + cl * 0.45, r * 0.8 + cr * 0.45, peak_db=-1.2, reverb_mix=0.28); count += 1

    l, r = chord_swell([293.66, 369.99, 440.0, 587.33, 739.99, 880.0, 1174.66], 1.25, step_sec=0.06, style="harp", seed=233)
    save_wav("slots/bonusIntro.wav", l, r, peak_db=-1.4, reverb_mix=0.28); count += 1

    l, r = chord_swell([587.33, 880.0, 1174.66, 1760.0], 0.48, step_sec=0.035, style="bell", seed=234)
    save_wav("slots/spotDouble.wav", l, r, peak_db=-1.8, reverb_mix=0.22); count += 1

    # --- CASES, CRASH, DICE, MINES, PLINKO ---
    l, r = modal_hit(0.28, [(240, 0.9, 0.05), (520, 0.5, 0.03), (1180, 0.25, 0.015)], seed=301, click_cutoff=3600, click_amp=0.35)
    save_wav("cases/open.wav", l, r, peak_db=-2.0, reverb_mix=0.14); count += 1
    save_wav("cases/lid.wav", l, r, peak_db=-2.2, reverb_mix=0.14); count += 1

    l, r = modal_hit(0.045, [(1120, 0.8, 0.008), (2400, 0.3, 0.004)], seed=302, click_cutoff=4800, click_amp=0.22)
    save_wav("cases/tick.wav", l, r, peak_db=-4.0, reverb_mix=0.04); count += 1
    save_wav("cases/upgraderTick.wav", l, r, peak_db=-4.0, reverb_mix=0.04); count += 1

    l, r = chord_swell([523.25, 659.25, 783.99, 1046.5, 1318.5], 0.85, step_sec=0.05, style="bell", seed=303)
    save_wav("cases/rare.wav", l, r, peak_db=-1.5, reverb_mix=0.26); count += 1

    l, r = chord_swell([440.0, 554.37, 659.25, 880.0, 1108.73, 1318.5, 1760.0], 1.15, step_sec=0.055, style="bell", seed=304)
    cl, cr = coin_burst(1.15, count=14, seed=305)
    save_wav("cases/knife.wav", l * 0.8 + cl * 0.4, r * 0.8 + cr * 0.4, peak_db=-1.2, reverb_mix=0.28); count += 1
    save_wav("cases/gloves.wav", l * 0.8 + cl * 0.4, r * 0.8 + cr * 0.4, peak_db=-1.2, reverb_mix=0.28); count += 1

    # Soft studio sonar ping (NOT harsh square C4 beep)
    l, r = bell_chime(1480.0, 0.16, seed=306)
    save_wav("cases/c4Beep.wav", l, r, peak_db=-3.5, reverb_mix=0.12); count += 1

    sl, sr = sub_thump(0.75, f0=125, f1=30, noise_amt=0.45, seed=307)
    pn = biquad_lp(pink_noise(len(sl), 308), 520) * np.exp(-np.arange(len(sl)) / (SR * 0.24)) * 0.6
    save_wav("cases/c4Boom.wav", sl + pn, sr + np.roll(pn, 35), peak_db=-1.2, reverb_mix=0.22); count += 1

    l, r = chord_swell([493.88, 659.25, 987.77], 0.50, step_sec=0.04, style="harp", seed=309)
    save_wav("cases/reveal.wav", l, r, peak_db=-2.0, reverb_mix=0.20); count += 1
    save_wav("cases/upgraderHit.wav", l, r, peak_db=-1.6, reverb_mix=0.22); count += 1
    save_wav("cases/win.wav", l, r, peak_db=-1.6, reverb_mix=0.22); count += 1
    save_wav("cases/stattrak.wav", l, r, peak_db=-1.8, reverb_mix=0.20); count += 1
    save_wav("cases/souvenir.wav", l, r, peak_db=-1.8, reverb_mix=0.22); count += 1

    l, r = sub_thump(0.28, f0=135, f1=58, noise_amt=0.15, seed=310)
    save_wav("cases/upgraderMiss.wav", l, r, peak_db=-3.2, reverb_mix=0.12); count += 1
    save_wav("cases/lose.wav", l, r, peak_db=-3.5, reverb_mix=0.12); count += 1
    save_wav("cases/land.wav", l, r, peak_db=-2.5, reverb_mix=0.10); count += 1

    l, r = modal_hit(0.24, [(480, 0.7, 0.04), (960, 0.35, 0.025)], seed=311, click_cutoff=3500, click_amp=0.2)
    save_wav("cases/multispin.wav", l, r, peak_db=-2.4, reverb_mix=0.12); count += 1

    l, r = modal_hit(0.055, [(740, 0.7, 0.01), (1480, 0.3, 0.005)], seed=312, click_cutoff=3400, click_amp=0.18)
    save_wav("crash/tick.wav", l, r, peak_db=-4.0, reverb_mix=0.06); count += 1
    l, r = chord_swell([523.25, 783.99, 1046.5, 1567.98], 0.65, step_sec=0.04, style="harp", seed=313)
    save_wav("crash/cashout.wav", l, r, peak_db=-1.6, reverb_mix=0.22); count += 1

    # Acrylic dice roll (staggered crisp impacts) & felt land
    n = int(SR * 0.48)
    l, r = np.zeros(n), np.zeros(n)
    g = rng(314)
    for i, t0 in enumerate([0.0, 0.06, 0.11, 0.17, 0.24, 0.33]):
        pan = g.uniform(-0.4, 0.4)
        dl, dr = modal_hit(0.08, [(1380 + i * 90, 0.8, 0.012), (2850, 0.4, 0.006)], seed=320 + i, click_cutoff=5200, click_amp=0.35, pan=pan)
        mix_at(l, r, dl, dr, t0, 0.85 - i * 0.08)
    save_wav("dice/roll.wav", l, r, peak_db=-2.0, reverb_mix=0.12); count += 1

    l, r = modal_hit(0.14, [(520, 0.85, 0.02), (1680, 0.45, 0.01)], seed=328, click_cutoff=4200, click_amp=0.30)
    save_wav("dice/land.wav", l, r, peak_db=-2.0, reverb_mix=0.10); count += 1

    l, r = bell_chime(1174.66, 0.38, seed=329)
    save_wav("mines/reveal.wav", l, r, peak_db=-2.0, reverb_mix=0.20); count += 1

    l, r = marimba_note(659.25, 0.22, seed=330)
    save_wav("plinko/peg.wav", l, r, peak_db=-2.8, reverb_mix=0.12); count += 1

    sl, sr = marimba_note(329.63, 0.45, seed=331)
    bl, br = bell_chime(659.25, 0.45, seed=332)
    save_wav("plinko/bucket.wav", sl * 0.75 + bl * 0.45, sr * 0.75 + br * 0.45, peak_db=-1.6, reverb_mix=0.18); count += 1

    # --- BRAND-NEW GAME-SPECIFIC STUDIO FOLEY (public/audio/foley/) ---
    # 1. Mahjong weighted ivory/bamboo tile clack
    l, r = modal_hit(0.13, [(960, 0.9, 0.014), (2180, 0.65, 0.009), (3920, 0.32, 0.005)], seed=401, click_cutoff=6200, click_amp=0.45)
    sl, sr = sub_thump(0.13, f0=190, f1=95, noise_amt=0.05, seed=402)
    save_wav("foley/mahjongTile.wav", l * 0.85 + sl * 0.3, r * 0.85 + sr * 0.3, peak_db=-1.8, reverb_mix=0.10); count += 1

    # 2. Baccarat Squeeze satin card corner peel
    n = int(SR * 0.32)
    t = np.arange(n) / SR
    peel = biquad_bp(pink_noise(n, 403), 1600, 6200) * (np.sin(np.pi * t / 0.32) ** 1.5) * 0.75
    save_wav("foley/cardPeel.wav", peel, np.roll(peel, 22), peak_db=-3.0, reverb_mix=0.08); count += 1

    # 3. Cyber Derby brass start gate bell
    l, r = modal_hit(0.85, [(987.77, 1.0, 0.38), (1975.5, 0.55, 0.24), (2960.0, 0.35, 0.14), (4120.0, 0.2, 0.08)], seed=404, click_cutoff=7000, click_amp=0.28)
    save_wav("foley/derbyBell.wav", l, r, peak_db=-1.5, reverb_mix=0.24); count += 1

    # 4. Warm studio audience applause & hype cheer swell
    n = int(SR * 1.45)
    t = np.arange(n) / SR
    env = np.sin(np.pi * np.clip(t / 1.45, 0, 1)) ** 1.4
    pn_l = pink_noise(n, 405)
    pn_r = pink_noise(n, 406)
    crowd_l = biquad_bp(pn_l, 420, 3200) * env * 0.75
    crowd_r = biquad_bp(pn_r, 420, 3200) * env * 0.75
    # Layer micro-claps
    g = rng(407)
    for i in range(42):
        t0 = g.uniform(0.08, 1.15)
        pan = g.uniform(-0.7, 0.7)
        cl, cr = modal_hit(0.045, [(1150 + g.uniform(-220, 260), 0.5, 0.008)], seed=410 + i, click_cutoff=4400, click_amp=0.4, pan=pan)
        mix_at(crowd_l, crowd_r, cl, cr, t0, g.uniform(0.18, 0.36))
    save_wav("foley/crowdCheer.wav", crowd_l, crowd_r, peak_db=-2.2, reverb_mix=0.22); count += 1

    # 5. Jade Qipao Ways golden tile → Wild crystalline guzheng chime
    l, r = chord_swell([587.33, 659.25, 880.0, 1174.66, 1318.5], 0.72, step_sec=0.04, style="harp", seed=460)
    bl, br = bell_chime(1760.0, 0.72, seed=461)
    save_wav("foley/goldFlip.wav", l * 0.75 + bl * 0.45, r * 0.75 + br * 0.45, peak_db=-1.6, reverb_mix=0.25); count += 1

    # 6. Lightning Dice acrylic tower multi-baffle cascade
    n = int(SR * 0.85)
    l, r = np.zeros(n), np.zeros(n)
    g = rng(470)
    for i, t0 in enumerate([0.0, 0.08, 0.15, 0.23, 0.32, 0.42, 0.51, 0.61, 0.70]):
        pan = -0.35 + (i % 3) * 0.35
        dl, dr = modal_hit(0.10, [(1450 + i * 75, 0.85, 0.014), (3150, 0.45, 0.007)], seed=480 + i, click_cutoff=6000, click_amp=0.35, pan=pan)
        mix_at(l, r, dl, dr, t0, 0.85 - i * 0.05)
    save_wav("foley/diceTower.wav", l, r, peak_db=-1.8, reverb_mix=0.16); count += 1

    # --- SEAMLESS STEREO AMBIENT ROOM BEDS (public/audio/ambience/, 10s crossfaded, ZERO oscillators!) ---
    dur_amb = 11.5
    n_amb = int(SR * dur_amb)

    # 1. Macau Velvet Parlor (warm low room warmth + soft distant lounge air)
    ml = biquad_bp(pink_noise(n_amb, 501), 95, 780) * 0.65 + biquad_bp(pink_noise(n_amb, 502), 800, 2100) * 0.14
    mr = biquad_bp(pink_noise(n_amb, 503), 95, 780) * 0.65 + biquad_bp(pink_noise(n_amb, 504), 800, 2100) * 0.14
    ml, mr = make_seamless_loop(ml, mr, 1.5)
    save_wav("ambience/macau-lounge.wav", ml, mr, peak_db=-12.0, reverb_mix=0.0); count += 1

    # 2. Midnight Neon Rain (silky stereo rainfall shimmer)
    rl = biquad_bp(pink_noise(n_amb, 511), 320, 4800) * 0.65
    rr = biquad_bp(pink_noise(n_amb, 512), 320, 4800) * 0.65
    rl, rr = make_seamless_loop(rl, rr, 1.5)
    save_wav("ambience/neon-rain.wav", rl, rr, peak_db=-11.0, reverb_mix=0.0); count += 1

    # 3. Live Arena Crowd Murmur (warm sportsbook/derby/show studio bed)
    al = biquad_bp(pink_noise(n_amb, 521), 180, 1450) * 0.72
    ar = biquad_bp(pink_noise(n_amb, 522), 180, 1450) * 0.72
    al, ar = make_seamless_loop(al, ar, 1.5)
    save_wav("ambience/arena-crowd.wav", al, ar, peak_db=-11.5, reverb_mix=0.0); count += 1

    print(f"GENERATED {count} STEREO 44.1KHZ STUDIO FOLEY & AMBIENCE WAVS (ZERO 8-BIT)!")


if __name__ == "__main__":
    generate_all()
