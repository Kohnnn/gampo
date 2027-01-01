#!/usr/bin/env python3
"""
GamPo Studio Audio / DSP Offline SFX Remastering & Synthesis Pipeline.

Synthesizes 54 studio-mastered 44.1 kHz, 16-bit Stereo PCM WAV sound effects
across common, slots, plinko, mines, crash, dice, and cases packs using pure
NumPy + stdlib wave (zero external APIs, deterministic reproducible seeds).

DSP Chain:
- Multi-voice FM crystalline bell / celesta / marimba harmonics with gentle
  L/R chorus detune (±3–6 cents stereo width)
- Warm 55–90 Hz 808 sub-bass pitch-drop impacts with clean attack transient
- FFT-based Butterworth spectral & swept overlap-add bandpass noise bursts
- Multi-tap stereo Schroeder comb + allpass hall reverb (120–280 ms room)
- DC-block high-pass (26 Hz) + soft-knee tanh master limiter + peak
  normalization to -1.5 dBFS (0.8414) + click-free cosine fade edges
"""

from __future__ import annotations

import math
import os
import wave
from pathlib import Path
from typing import Callable, Dict, List, Tuple

import numpy as np

SR = 44100
TWO_PI = 2.0 * math.pi
PEAK_TARGET_DBFS = -1.5
PEAK_TARGET_LIN = 10.0 ** (PEAK_TARGET_DBFS / 20.0)  # ~0.8414

REPO_ROOT = Path(__file__).resolve().parent.parent
AUDIO_ROOT = REPO_ROOT / "public" / "audio"


# ---------------------------------------------------------------------------
# Core DSP Primitives (Pure NumPy)
# ---------------------------------------------------------------------------


def n_samples(duration_s: float) -> int:
    return max(64, int(round(duration_s * SR)))


def time_axis(n: int) -> np.ndarray:
    return np.arange(n, dtype=np.float64) / SR


def cents_ratio(cents: float) -> float:
    return 2.0 ** (cents / 1200.0)


def env_ad(n: int, attack_s: float, decay_s: float, curve: float = 1.6) -> np.ndarray:
    """Smooth raised-cosine attack + exponential-power decay envelope."""
    t = time_axis(n)
    a = max(1e-4, attack_s)
    d = max(1e-4, decay_s)
    attack = np.where(t < a, 0.5 - 0.5 * np.cos(math.pi * np.clip(t / a, 0.0, 1.0)), 1.0)
    decay = np.exp(-((np.maximum(0.0, t - a * 0.5) / d) ** curve))
    return attack * decay


def env_exp_decay(n: int, attack_s: float, tau_s: float) -> np.ndarray:
    """Fast smooth attack with pure exponential decay time constant tau_s."""
    t = time_axis(n)
    a = max(1e-4, attack_s)
    attack = np.where(t < a, 0.5 - 0.5 * np.cos(math.pi * np.clip(t / a, 0.0, 1.0)), 1.0)
    decay = np.exp(-np.maximum(0.0, t - a * 0.35) / max(1e-4, tau_s))
    return attack * decay


def fft_filter_mono(
    x: np.ndarray,
    lo_hz: float | None = None,
    hi_hz: float | None = None,
    order: int = 3,
) -> np.ndarray:
    """Smooth Butterworth-magnitude zero-phase spectral filter via rFFT."""
    n = x.shape[-1]
    nfft = 1 << (n - 1).bit_length()
    spec = np.fft.rfft(x, n=nfft)
    freqs = np.fft.rfftfreq(nfft, d=1.0 / SR)
    gain = np.ones_like(freqs)
    if lo_hz is not None and lo_hz > 0.0:
        ratio = np.maximum(freqs, 1e-6) / lo_hz
        gain *= 1.0 / np.sqrt(1.0 + np.power(ratio, -2 * order))
        gain[0] = 0.0
    if hi_hz is not None and hi_hz > 0.0:
        ratio = freqs / hi_hz
        gain *= 1.0 / np.sqrt(1.0 + np.power(ratio, 2 * order))
    out = np.fft.irfft(spec * gain, n=nfft)[:n]
    return out


def fft_filter_stereo(
    stereo: np.ndarray,
    lo_hz: float | None = None,
    hi_hz: float | None = None,
    order: int = 3,
) -> np.ndarray:
    return np.vstack(
        [
            fft_filter_mono(stereo[0], lo_hz=lo_hz, hi_hz=hi_hz, order=order),
            fft_filter_mono(stereo[1], lo_hz=lo_hz, hi_hz=hi_hz, order=order),
        ]
    )


def swept_bandpass_noise(
    n: int,
    f_start: float,
    f_end: float,
    q: float,
    rng: np.random.Generator,
    curve: float = 1.0,
) -> np.ndarray:
    """Overlap-add Hann-windowed swept bandpass noise burst."""
    win_len = 512
    hop = 128
    pad = win_len
    raw = rng.standard_normal(n + pad * 2)
    out = np.zeros(n + pad * 2, dtype=np.float64)
    window = np.hanning(win_len)
    freqs = np.fft.rfftfreq(win_len, d=1.0 / SR)
    n_frames = max(1, (n + pad - win_len) // hop + 1)

    for idx in range(n_frames):
        pos = idx * hop
        frac = min(1.0, max(0.0, pos / max(1, n)))
        shaped = frac**curve
        fc = f_start * ((f_end / max(20.0, f_start)) ** shaped)
        bw = max(80.0, fc / max(0.4, q))
        seg = raw[pos : pos + win_len] * window
        spec = np.fft.rfft(seg)
        # Smooth resonant bandpass shape
        resp = np.exp(-0.5 * ((freqs - fc) / (bw * 0.55)) ** 2)
        resp[0] = 0.0
        filtered = np.fft.irfft(spec * resp, n=win_len) * window
        out[pos : pos + win_len] += filtered

    result = out[pad : pad + n]
    peak = np.max(np.abs(result)) + 1e-9
    return result / peak


def pan_mono(mono: np.ndarray, pan: float = 0.0) -> np.ndarray:
    """Constant-power stereo panner (-1.0 left .. +1.0 right)."""
    p = float(np.clip(pan, -1.0, 1.0))
    angle = (p + 1.0) * 0.25 * math.pi
    return np.vstack([mono * math.cos(angle), mono * math.sin(angle)])


def mix_into(
    canvas: np.ndarray,
    sig: np.ndarray,
    start_s: float = 0.0,
    gain: float = 1.0,
    pan: float | None = None,
) -> None:
    """Mix mono or stereo signal into a (2, N) stereo canvas at start_s."""
    if sig.ndim == 1:
        stereo = pan_mono(sig, 0.0 if pan is None else pan)
    else:
        stereo = sig
        if pan is not None:
            p = float(np.clip(pan, -1.0, 1.0))
            angle = (p + 1.0) * 0.25 * math.pi
            stereo = np.vstack([stereo[0] * math.cos(angle) * 1.414, stereo[1] * math.sin(angle) * 1.414])

    start_idx = max(0, int(round(start_s * SR)))
    total_n = canvas.shape[1]
    if start_idx >= total_n:
        return
    avail = min(stereo.shape[1], total_n - start_idx)
    canvas[:, start_idx : start_idx + avail] += stereo[:, :avail] * gain


# ---------------------------------------------------------------------------
# Studio Instrument & Synthesis Building Blocks
# ---------------------------------------------------------------------------


def fm_bell_voice(
    duration_s: float,
    freq_hz: float,
    mod_ratio: float = 2.0,
    mod_index: float = 2.0,
    mod_decay_s: float = 0.11,
    decay_s: float = 0.28,
    attack_s: float = 0.0025,
    detune_cents: float = 4.5,
    warmth: float = 0.30,
    shimmer: float = 0.14,
) -> np.ndarray:
    """
    Stereo multi-voice FM crystalline bell / celesta voice.
    L/R detuned by ±detune_cents for natural studio chorus width.
    """
    n = n_samples(duration_s)
    t = time_axis(n)
    amp_env = env_exp_decay(n, attack_s, decay_s)
    mod_env = env_exp_decay(n, attack_s * 0.6, mod_decay_s)
    warm_env = env_exp_decay(n, attack_s * 1.8, decay_s * 1.15)
    shim_env = env_exp_decay(n, attack_s * 0.5, decay_s * 0.48)

    channels: List[np.ndarray] = []
    for sign, phase_off in ((-1.0, 0.0), (1.0, 0.37)):
        f = freq_hz * cents_ratio(sign * detune_cents)
        fm = np.sin(TWO_PI * (f * mod_ratio) * t + phase_off) * (mod_index * mod_env)
        carrier = np.sin(TWO_PI * f * t + fm)
        # Warm 2nd harmonic + gentle crystalline 3rd/4th sparkle
        body = np.sin(TWO_PI * f * t + phase_off * 0.5) * 0.45 + np.sin(TWO_PI * (f * 2.0) * t) * 0.18
        air = np.sin(TWO_PI * (f * 3.0) * t + 0.15) * 0.55 + np.sin(TWO_PI * (f * 4.01) * t) * 0.35
        sig = carrier * amp_env + warmth * body * warm_env + shimmer * air * shim_env
        channels.append(sig)

    return np.vstack(channels)


def marimba_hit(
    duration_s: float,
    freq_hz: float,
    decay_s: float = 0.11,
    mallet_click: float = 0.28,
    detune_cents: float = 3.5,
    rng: np.random.Generator | None = None,
) -> np.ndarray:
    """Warm rosewood marimba / glass-bar pluck with stereo micro-detune."""
    n = n_samples(duration_s)
    t = time_axis(n)
    env1 = env_exp_decay(n, 0.0012, decay_s)
    env2 = env_exp_decay(n, 0.0008, decay_s * 0.26)
    env3 = env_exp_decay(n, 0.0006, decay_s * 0.12)

    ch = []
    for sign in (-1.0, 1.0):
        f = freq_hz * cents_ratio(sign * detune_cents)
        bar = (
            np.sin(TWO_PI * f * t) * env1
            + 0.24 * np.sin(TWO_PI * (f * 3.98) * t) * env2
            + 0.09 * np.sin(TWO_PI * (f * 9.15) * t) * env3
        )
        ch.append(bar)
    stereo = np.vstack(ch)

    if mallet_click > 0.0:
        local_rng = rng if rng is not None else np.random.default_rng(int(freq_hz * 10))
        click_n = min(n, n_samples(0.014))
        burst = fft_filter_mono(local_rng.standard_normal(click_n), lo_hz=800.0, hi_hz=3600.0, order=2)
        burst *= env_exp_decay(click_n, 0.0004, 0.0028)
        burst /= np.max(np.abs(burst)) + 1e-9
        mix_into(stereo, burst, 0.0, gain=mallet_click)

    return stereo


def sub_808_impact(
    duration_s: float,
    f_start: float = 135.0,
    f_end: float = 58.0,
    pitch_decay_s: float = 0.038,
    amp_decay_s: float = 0.18,
    drive: float = 1.45,
    click_gain: float = 0.22,
    rng: np.random.Generator | None = None,
) -> np.ndarray:
    """Warm 55–90 Hz 808 sub-bass pitch-drop impact with punchy attack transient."""
    n = n_samples(duration_s)
    t = time_axis(n)
    # Instantaneous frequency sweeping exponentially from f_start -> f_end
    freq = f_end + (f_start - f_end) * np.exp(-t / max(1e-4, pitch_decay_s))
    phase = TWO_PI * np.cumsum(freq) / SR
    amp = env_exp_decay(n, 0.0018, amp_decay_s)
    sub = np.tanh(np.sin(phase) * drive) / math.tanh(drive) * amp
    # Add subtle 2nd harmonic warmth so it translates on laptop/phone speakers
    sub += 0.16 * np.sin(2.0 * phase) * env_exp_decay(n, 0.002, amp_decay_s * 0.55)
    stereo = np.vstack([sub, sub])

    if click_gain > 0.0:
        local_rng = rng if rng is not None else np.random.default_rng(808)
        cn = min(n, n_samples(0.02))
        tr = fft_filter_mono(local_rng.standard_normal(cn), lo_hz=450.0, hi_hz=3400.0, order=2)
        tr *= env_exp_decay(cn, 0.0004, 0.0038)
        tr /= np.max(np.abs(tr)) + 1e-9
        mix_into(stereo, tr, 0.0, gain=click_gain)

    return stereo


def metallic_coin(
    duration_s: float,
    base_hz: float = 2480.0,
    decay_s: float = 0.11,
    pan: float = 0.0,
) -> np.ndarray:
    """Realistic silver/gold coin clink using bright inharmonic alloy partials."""
    n = n_samples(duration_s)
    t = time_axis(n)
    partials = [(1.0, 1.0, 1.0), (1.53, 0.65, 0.85), (2.26, 0.45, 0.68), (3.11, 0.28, 0.50), (4.09, 0.16, 0.36)]
    sig = np.zeros(n, dtype=np.float64)
    for ratio, amp, d_mult in partials:
        f = base_hz * ratio
        if f < SR * 0.44:
            sig += amp * np.sin(TWO_PI * f * t + ratio * 0.9) * env_exp_decay(n, 0.0006, decay_s * d_mult)
    # Initial metallic strike ping
    ping = np.sin(TWO_PI * (base_hz * 0.68) * t) * env_exp_decay(n, 0.0003, 0.006)
    sig = sig * 0.72 + ping * 0.35
    sig /= np.max(np.abs(sig)) + 1e-9
    return pan_mono(sig, pan)


def warm_chord_bloom(
    duration_s: float,
    freqs: List[float],
    attack_s: float = 0.025,
    decay_s: float = 0.32,
    detune_cents: float = 5.5,
) -> np.ndarray:
    """Lush stereo warm harmonic pad chord (sine + subtle triangle warmth)."""
    n = n_samples(duration_s)
    t = time_axis(n)
    env = env_ad(n, attack_s, decay_s, curve=1.4)
    out = np.zeros((2, n), dtype=np.float64)
    for idx, f in enumerate(freqs):
        pan = -0.35 + 0.70 * (idx / max(1, len(freqs) - 1)) if len(freqs) > 1 else 0.0
        for sign in (-1.0, 1.0):
            fd = f * cents_ratio(sign * detune_cents)
            v = (np.sin(TWO_PI * fd * t) + 0.22 * np.sin(TWO_PI * 2.0 * fd * t) * 0.5) * env
            mix_into(out, v, 0.0, gain=0.5 / max(1, len(freqs)), pan=pan + sign * 0.14)
    return out


# ---------------------------------------------------------------------------
# Stereo Schroeder Multi-Comb + Allpass Hall Reverb (FFT Convolved)
# ---------------------------------------------------------------------------

_REVERB_IR_CACHE: Dict[Tuple[int, int], np.ndarray] = {}


def _build_schroeder_ir(rt60_s: float, damping_hz: float) -> np.ndarray:
    """Synthesize a true stereo Schroeder comb + allpass studio room IR."""
    key = (int(round(rt60_s * 1000)), int(round(damping_hz)))
    if key in _REVERB_IR_CACHE:
        return _REVERB_IR_CACHE[key]

    ir_len = n_samples(max(0.14, min(0.45, rt60_s * 1.45)))
    # Prime-length comb delays (ms) slightly offset L vs R for lush stereo width
    comb_ms_l = [19.3, 25.7, 31.1, 37.9]
    comb_ms_r = [20.9, 27.1, 32.9, 39.7]
    # Early reflection taps (ms, gain)
    early_l = [(5.2, 0.42), (9.8, 0.30), (14.6, 0.22)]
    early_r = [(6.1, 0.40), (11.3, 0.28), (16.4, 0.20)]

    ir = np.zeros((2, ir_len), dtype=np.float64)
    for ch_idx, (combs, early) in enumerate(((comb_ms_l, early_l), (comb_ms_r, early_r))):
        buf = np.zeros(ir_len, dtype=np.float64)
        for ms, g in early:
            pos = int(round(ms * 0.001 * SR))
            if pos < ir_len:
                buf[pos] += g
        # Sum decaying Schroeder comb impulse trains
        for c_i, ms in enumerate(combs):
            d_samp = max(32, int(round(ms * 0.001 * SR)))
            # Feedback gain g such that decay reaches -60dB at rt60_s
            fb = 10.0 ** (-3.0 * (d_samp / SR) / max(0.05, rt60_s))
            sign = 1.0 if (c_i % 2 == 0) else -1.0
            k = 1
            while k * d_samp < ir_len:
                buf[k * d_samp] += sign * (fb**k) * 0.32
                k += 1
        # Add subtle velvet-noise late diffusion so tail is silky smooth, never metallic
        diff_rng = np.random.default_rng(7700 + ch_idx * 97 + key[0])
        t = time_axis(ir_len)
        velvet = diff_rng.standard_normal(ir_len) * np.exp(-6.9 * t / max(0.06, rt60_s))
        velvet[: int(0.007 * SR)] = 0.0
        buf += velvet * 0.14
        # High-frequency air absorption damping
        buf = fft_filter_mono(buf, lo_hz=110.0, hi_hz=damping_hz, order=2)
        rms = math.sqrt(float(np.mean(buf * buf)) + 1e-12)
        ir[ch_idx] = buf / (rms * 14.0)

    _REVERB_IR_CACHE[key] = ir
    return ir


def schroeder_reverb(
    stereo: np.ndarray,
    rt60_s: float = 0.20,
    wet: float = 0.22,
    damping_hz: float = 5400.0,
) -> np.ndarray:
    """Apply lush short studio-room Schroeder stereo reverb via fast FFT convolution."""
    if wet <= 0.0:
        return stereo
    ir = _build_schroeder_ir(rt60_s, damping_hz)
    n = stereo.shape[1]
    nfft = 1 << (n + ir.shape[1] - 1).bit_length()
    out = np.empty_like(stereo)
    for ch in range(2):
        conv = np.fft.irfft(np.fft.rfft(stereo[ch], n=nfft) * np.fft.rfft(ir[ch], n=nfft), n=nfft)[:n]
        out[ch] = stereo[ch] * (1.0 - wet * 0.35) + conv * wet
    return out


# ---------------------------------------------------------------------------
# Master Bus: DC-Block -> Soft-Knee Limiter -> -1.5 dBFS Norm -> Clean Fades
# ---------------------------------------------------------------------------


def master_bus(
    stereo: np.ndarray,
    peak_lin: float = PEAK_TARGET_LIN,
    fade_in_ms: float = 1.5,
    fade_out_ms: float = 14.0,
    drive: float = 1.18,
) -> np.ndarray:
    """Studio master chain ensuring zero DC, zero clipping, warm glue, clean edges."""
    # 1. DC-block high-pass at 26 Hz + gentle ultra-high polish at 17.5 kHz
    sig = fft_filter_stereo(stereo, lo_hz=26.0, hi_hz=17500.0, order=2)

    # 2. Pre-normalize before soft-knee tanh limiter so drive behaves consistently
    pre_peak = float(np.max(np.abs(sig)))
    if pre_peak < 1e-9:
        return sig
    sig = sig / pre_peak

    # 3. Gentle soft-knee tanh saturation / master limiter
    sig = np.tanh(sig * drive) / math.tanh(drive)

    # 4. Exact peak normalization to -1.5 dBFS
    post_peak = float(np.max(np.abs(sig)))
    if post_peak > 1e-9:
        sig = sig * (peak_lin / post_peak)

    # 5. Click-free cosine fade-in and fade-out
    n = sig.shape[1]
    fi = min(n // 4, max(8, int(round(fade_in_ms * 0.001 * SR))))
    fo = min(n // 2, max(16, int(round(fade_out_ms * 0.001 * SR))))
    if fi > 0:
        ramp_in = 0.5 - 0.5 * np.cos(math.pi * np.linspace(0.0, 1.0, fi))
        sig[:, :fi] *= ramp_in
    if fo > 0:
        ramp_out = 0.5 + 0.5 * np.cos(math.pi * np.linspace(0.0, 1.0, fo))
        sig[:, n - fo :] *= ramp_out

    return np.clip(sig, -0.999, 0.999)


def write_wav_stereo(path: Path, stereo: np.ndarray) -> Tuple[float, float, int]:
    """Write 44.1 kHz, 16-bit Stereo PCM WAV and return (rms_db, peak_db, n_bytes)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = np.round(np.clip(stereo, -1.0, 1.0) * 32767.0).astype(np.int16)
    interleaved = np.empty(pcm.shape[1] * 2, dtype=np.int16)
    interleaved[0::2] = pcm[0]
    interleaved[1::2] = pcm[1]

    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(interleaved.tobytes())

    rms = math.sqrt(float(np.mean(stereo * stereo)) + 1e-12)
    peak = float(np.max(np.abs(stereo)) + 1e-12)
    return 20.0 * math.log10(rms), 20.0 * math.log10(peak), path.stat().st_size


# ---------------------------------------------------------------------------
# Musical Pitch Helper
# ---------------------------------------------------------------------------


def midi_hz(note: float) -> float:
    return 440.0 * (2.0 ** ((note - 69.0) / 12.0))


# ---------------------------------------------------------------------------
# 1. COMMON SFX (5 WAVs)
# ---------------------------------------------------------------------------


def sfx_common_click() -> np.ndarray:
    rng = np.random.default_rng(101)
    n = n_samples(0.055)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Crisp tactile wood/key tap with pitch-drop body
    f_body = 920.0 + 780.0 * np.exp(-t / 0.004)
    body = np.sin(TWO_PI * np.cumsum(f_body) / SR) * env_exp_decay(n, 0.0004, 0.009)
    overtone = np.sin(TWO_PI * 2680.0 * t) * env_exp_decay(n, 0.0003, 0.005)
    snap = fft_filter_mono(rng.standard_normal(n), lo_hz=1500.0, hi_hz=6200.0, order=2)
    snap *= env_exp_decay(n, 0.0003, 0.0032)
    mix_into(buf, body, 0.0, gain=0.85, pan=-0.04)
    mix_into(buf, overtone, 0.0, gain=0.32, pan=0.06)
    mix_into(buf, snap / (np.max(np.abs(snap)) + 1e-9), 0.0, gain=0.35, pan=0.02)
    buf = schroeder_reverb(buf, rt60_s=0.12, wet=0.08, damping_hz=4500.0)
    return master_bus(buf, fade_in_ms=0.5, fade_out_ms=8.0)


def sfx_common_win() -> np.ndarray:
    n = n_samples(0.55)
    buf = np.zeros((2, n), dtype=np.float64)
    # Warm shimmering Cmaj9 celesta arpeggio (C5, E5, G5, B5, D6)
    notes = [72, 76, 79, 83, 86]
    pans = [-0.32, -0.15, 0.0, 0.16, 0.34]
    for i, (note, p) in enumerate(zip(notes, pans)):
        v = fm_bell_voice(0.45, midi_hz(note), mod_ratio=2.0, mod_index=1.8, mod_decay_s=0.09, decay_s=0.22, detune_cents=4.5)
        mix_into(buf, v, start_s=i * 0.032, gain=0.55 + i * 0.04, pan=p)
    pad = warm_chord_bloom(0.52, [midi_hz(60), midi_hz(67), midi_hz(76)], attack_s=0.03, decay_s=0.28)
    mix_into(buf, pad, 0.02, gain=0.36)
    buf = schroeder_reverb(buf, rt60_s=0.22, wet=0.24, damping_hz=6400.0)
    return master_bus(buf, fade_in_ms=1.5, fade_out_ms=24.0)


def sfx_common_lose() -> np.ndarray:
    rng = np.random.default_rng(103)
    n = n_samples(0.30)
    buf = np.zeros((2, n), dtype=np.float64)
    # Soft muted low-pass velvet thud + gentle damped descending marimba dyad (zero sawtooth!)
    thud = sub_808_impact(0.24, f_start=112.0, f_end=64.0, pitch_decay_s=0.04, amp_decay_s=0.11, drive=1.15, click_gain=0.08, rng=rng)
    m1 = marimba_hit(0.18, midi_hz(52), decay_s=0.08, mallet_click=0.10, rng=rng)
    m2 = marimba_hit(0.22, midi_hz(47), decay_s=0.11, mallet_click=0.08, rng=rng)
    mix_into(buf, thud, 0.0, gain=0.72)
    mix_into(buf, m1, 0.0, gain=0.45, pan=-0.12)
    mix_into(buf, m2, 0.065, gain=0.48, pan=0.12)
    buf = fft_filter_stereo(buf, lo_hz=35.0, hi_hz=820.0, order=2)
    buf = schroeder_reverb(buf, rt60_s=0.15, wet=0.14, damping_hz=1200.0)
    return master_bus(buf, fade_in_ms=2.0, fade_out_ms=22.0)


def sfx_common_cashout() -> np.ndarray:
    n = n_samples(0.50)
    buf = np.zeros((2, n), dtype=np.float64)
    # Ascending fifth chime (G5 -> D6 -> G6) + metallic coin sparkle + warm sub
    for i, (note, p) in enumerate([(79, -0.20), (86, 0.05), (91, 0.25)]):
        v = fm_bell_voice(0.38, midi_hz(note), mod_ratio=2.0, mod_index=2.1, mod_decay_s=0.08, decay_s=0.19, detune_cents=4.0)
        mix_into(buf, v, i * 0.052, gain=0.62, pan=p)
    for i, (hz, p) in enumerate([(2620.0, -0.28), (3140.0, 0.22), (3580.0, -0.06)]):
        c = metallic_coin(0.18, base_hz=hz, decay_s=0.09, pan=p)
        mix_into(buf, c, 0.09 + i * 0.042, gain=0.28)
    sub = sub_808_impact(0.24, f_start=110.0, f_end=68.0, pitch_decay_s=0.03, amp_decay_s=0.12, drive=1.1, click_gain=0.0)
    mix_into(buf, sub, 0.0, gain=0.28)
    buf = schroeder_reverb(buf, rt60_s=0.20, wet=0.22, damping_hz=6800.0)
    return master_bus(buf, fade_in_ms=1.5, fade_out_ms=22.0)


def sfx_common_reveal() -> np.ndarray:
    rng = np.random.default_rng(105)
    n = n_samples(0.34)
    buf = np.zeros((2, n), dtype=np.float64)
    # Crystalline upward shimmer + glassy major-7th bell partials
    shimmer = swept_bandpass_noise(n, 1600.0, 6800.0, q=2.8, rng=rng, curve=0.75) * env_ad(n, 0.03, 0.14)
    mix_into(buf, shimmer, 0.0, gain=0.28, pan=-0.15)
    shimmer_r = swept_bandpass_noise(n, 1900.0, 7400.0, q=2.8, rng=rng, curve=0.75) * env_ad(n, 0.035, 0.14)
    mix_into(buf, shimmer_r, 0.0, gain=0.28, pan=0.15)
    for i, (note, p) in enumerate([(81, -0.22), (88, 0.08), (93, 0.24)]):
        v = fm_bell_voice(0.28, midi_hz(note), mod_ratio=3.0, mod_index=1.6, mod_decay_s=0.07, decay_s=0.14, detune_cents=5.0)
        mix_into(buf, v, 0.015 + i * 0.024, gain=0.50, pan=p)
    buf = schroeder_reverb(buf, rt60_s=0.19, wet=0.24, damping_hz=7200.0)
    return master_bus(buf, fade_in_ms=1.5, fade_out_ms=18.0)


# ---------------------------------------------------------------------------
# 2. SLOTS SFX (13 Remastered + 11 New = 24 WAVs)
# ---------------------------------------------------------------------------


def sfx_slot_spin_start() -> np.ndarray:
    rng = np.random.default_rng(201)
    n = n_samples(0.22)
    buf = np.zeros((2, n), dtype=np.float64)
    punch = sub_808_impact(0.14, f_start=128.0, f_end=68.0, pitch_decay_s=0.025, amp_decay_s=0.075, drive=1.25, click_gain=0.25, rng=rng)
    whoosh = swept_bandpass_noise(n, 420.0, 2600.0, q=2.0, rng=rng, curve=0.8) * env_ad(n, 0.012, 0.095)
    pickup = fm_bell_voice(0.16, midi_hz(67), mod_ratio=2.0, mod_index=1.3, mod_decay_s=0.04, decay_s=0.07, detune_cents=3.5)
    pickup2 = fm_bell_voice(0.16, midi_hz(74), mod_ratio=2.0, mod_index=1.4, mod_decay_s=0.04, decay_s=0.08, detune_cents=3.5)
    mix_into(buf, punch, 0.0, gain=0.68)
    mix_into(buf, whoosh, 0.005, gain=0.34)
    mix_into(buf, pickup, 0.01, gain=0.34, pan=-0.15)
    mix_into(buf, pickup2, 0.045, gain=0.38, pan=0.15)
    buf = schroeder_reverb(buf, rt60_s=0.14, wet=0.14, damping_hz=5000.0)
    return master_bus(buf, fade_in_ms=1.0, fade_out_ms=14.0)


def sfx_slot_reel_tick() -> np.ndarray:
    rng = np.random.default_rng(202)
    n = n_samples(0.042)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Clean walnut/mechanical detent tick
    f = 1180.0 + 480.0 * np.exp(-t / 0.003)
    body = np.sin(TWO_PI * np.cumsum(f) / SR) * env_exp_decay(n, 0.0003, 0.007)
    click = fft_filter_mono(rng.standard_normal(n), lo_hz=1400.0, hi_hz=4800.0, order=2) * env_exp_decay(n, 0.0002, 0.0025)
    mix_into(buf, body, 0.0, gain=0.78)
    mix_into(buf, click / (np.max(np.abs(click)) + 1e-9), 0.0, gain=0.32)
    return master_bus(buf, fade_in_ms=0.4, fade_out_ms=6.0)


def sfx_slot_reel_stop() -> np.ndarray:
    rng = np.random.default_rng(203)
    n = n_samples(0.13)
    buf = np.zeros((2, n), dtype=np.float64)
    # Weighted cabinet thud + clean metal latch
    thud = sub_808_impact(0.12, f_start=122.0, f_end=62.0, pitch_decay_s=0.022, amp_decay_s=0.055, drive=1.35, click_gain=0.22, rng=rng)
    latch = marimba_hit(0.08, 420.0, decay_s=0.032, mallet_click=0.35, rng=rng)
    mix_into(buf, thud, 0.0, gain=0.86)
    mix_into(buf, latch, 0.003, gain=0.36)
    buf = schroeder_reverb(buf, rt60_s=0.12, wet=0.10, damping_hz=3800.0)
    return master_bus(buf, fade_in_ms=0.6, fade_out_ms=10.0)


def sfx_slot_anticipation() -> np.ndarray:
    rng = np.random.default_rng(204)
    n = n_samples(0.72)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Rising harmonic suspense swell + heartbeat sub pulses + sparkling high sweep
    f_rise = 260.0 * (2.0 ** (t / 0.72 * 1.15))
    ph = TWO_PI * np.cumsum(f_rise) / SR
    swell_env = env_ad(n, 0.14, 0.42, curve=1.2)
    swell_l = (np.sin(ph) + 0.38 * np.sin(1.5 * ph)) * swell_env
    swell_r = (np.sin(ph * cents_ratio(5.0)) + 0.38 * np.sin(1.5 * ph * cents_ratio(-5.0))) * swell_env
    mix_into(buf, np.vstack([swell_l, swell_r]), 0.0, gain=0.45)

    # Accelerating warm sub pulses
    for ts, g in ((0.02, 0.42), (0.20, 0.50), (0.36, 0.58), (0.49, 0.66), (0.59, 0.74)):
        hb = sub_808_impact(0.14, f_start=98.0, f_end=56.0, pitch_decay_s=0.025, amp_decay_s=0.06, drive=1.2, click_gain=0.08, rng=rng)
        mix_into(buf, hb, ts, gain=g)

    shimmer = swept_bandpass_noise(n, 900.0, 5600.0, q=3.2, rng=rng, curve=1.1) * env_ad(n, 0.18, 0.36)
    mix_into(buf, shimmer, 0.0, gain=0.28)
    buf = schroeder_reverb(buf, rt60_s=0.22, wet=0.24, damping_hz=5600.0)
    return master_bus(buf, fade_in_ms=4.0, fade_out_ms=26.0)


def sfx_slot_cascade_step() -> np.ndarray:
    rng = np.random.default_rng(205)
    n = n_samples(0.22)
    buf = np.zeros((2, n), dtype=np.float64)
    # Clean pitched marimba + FM bell pop (escalated by pentatonicRateForStep!)
    m = marimba_hit(0.18, midi_hz(72), decay_s=0.085, mallet_click=0.25, detune_cents=4.0, rng=rng)
    b = fm_bell_voice(0.20, midi_hz(79), mod_ratio=2.0, mod_index=1.7, mod_decay_s=0.06, decay_s=0.10, detune_cents=4.5)
    mix_into(buf, m, 0.0, gain=0.72)
    mix_into(buf, b, 0.008, gain=0.52)
    buf = schroeder_reverb(buf, rt60_s=0.16, wet=0.18, damping_hz=6400.0)
    return master_bus(buf, fade_in_ms=1.0, fade_out_ms=14.0)


def sfx_slot_scatter() -> np.ndarray:
    rng = np.random.default_rng(206)
    n = n_samples(0.46)
    buf = np.zeros((2, n), dtype=np.float64)
    # Majestic resonant crystal-bronze temple bell + golden halo
    sub = sub_808_impact(0.26, f_start=118.0, f_end=60.0, pitch_decay_s=0.035, amp_decay_s=0.14, drive=1.3, click_gain=0.15, rng=rng)
    b1 = fm_bell_voice(0.44, midi_hz(78), mod_ratio=2.5, mod_index=2.6, mod_decay_s=0.12, decay_s=0.24, detune_cents=5.0, shimmer=0.24)
    b2 = fm_bell_voice(0.40, midi_hz(85), mod_ratio=2.0, mod_index=2.0, mod_decay_s=0.10, decay_s=0.22, detune_cents=5.5, shimmer=0.22)
    b3 = fm_bell_voice(0.36, midi_hz(90), mod_ratio=2.0, mod_index=1.5, mod_decay_s=0.08, decay_s=0.18, detune_cents=4.5)
    mix_into(buf, sub, 0.0, gain=0.55)
    mix_into(buf, b1, 0.0, gain=0.72, pan=-0.16)
    mix_into(buf, b2, 0.018, gain=0.56, pan=0.18)
    mix_into(buf, b3, 0.038, gain=0.38, pan=0.0)
    buf = schroeder_reverb(buf, rt60_s=0.24, wet=0.26, damping_hz=6800.0)
    return master_bus(buf, fade_in_ms=1.0, fade_out_ms=24.0)


def sfx_slot_wanted_slam() -> np.ndarray:
    rng = np.random.default_rng(207)
    n = n_samples(0.34)
    buf = np.zeros((2, n), dtype=np.float64)
    # Heavy poster slam: 808 sub drop + leather/wood crack + spur metallic shimmer
    sub = sub_808_impact(0.30, f_start=145.0, f_end=50.0, pitch_decay_s=0.042, amp_decay_s=0.16, drive=1.65, click_gain=0.30, rng=rng)
    crack_n = n_samples(0.065)
    crack = fft_filter_mono(rng.standard_normal(crack_n), lo_hz=450.0, hi_hz=4800.0, order=2) * env_exp_decay(crack_n, 0.0004, 0.014)
    spur = metallic_coin(0.18, base_hz=3100.0, decay_s=0.085, pan=0.22)
    mix_into(buf, sub, 0.0, gain=0.92)
    mix_into(buf, crack / (np.max(np.abs(crack)) + 1e-9), 0.0, gain=0.58)
    mix_into(buf, spur, 0.012, gain=0.24)
    buf = schroeder_reverb(buf, rt60_s=0.19, wet=0.18, damping_hz=4600.0)
    return master_bus(buf, fade_in_ms=0.6, fade_out_ms=18.0)


def sfx_slot_win_line() -> np.ndarray:
    n = n_samples(0.42)
    buf = np.zeros((2, n), dtype=np.float64)
    # Bright triumphant harmonic flourish (C5-G5-C6-E6)
    for i, (note, p) in enumerate([(72, -0.25), (79, -0.08), (84, 0.10), (88, 0.28)]):
        v = fm_bell_voice(0.34, midi_hz(note), mod_ratio=2.0, mod_index=2.0, mod_decay_s=0.08, decay_s=0.17, detune_cents=4.5)
        mix_into(buf, v, i * 0.028, gain=0.55, pan=p)
    buf = schroeder_reverb(buf, rt60_s=0.20, wet=0.22, damping_hz=6600.0)
    return master_bus(buf, fade_in_ms=1.2, fade_out_ms=20.0)


def sfx_slot_money_collect() -> np.ndarray:
    n = n_samples(0.40)
    buf = np.zeros((2, n), dtype=np.float64)
    # Fast rising 4-coin metallic clink cascade + register chime
    for i, (hz, p) in enumerate([(2250.0, -0.32), (2640.0, -0.10), (3080.0, 0.12), (3560.0, 0.32)]):
        c = metallic_coin(0.18, base_hz=hz, decay_s=0.085, pan=p)
        mix_into(buf, c, i * 0.036, gain=0.52)
    bell = fm_bell_voice(0.28, midi_hz(88), mod_ratio=2.0, mod_index=1.8, mod_decay_s=0.07, decay_s=0.14, detune_cents=4.0)
    bell2 = fm_bell_voice(0.26, midi_hz(95), mod_ratio=2.0, mod_index=1.5, mod_decay_s=0.06, decay_s=0.13, detune_cents=4.0)
    mix_into(buf, bell, 0.12, gain=0.56, pan=-0.12)
    mix_into(buf, bell2, 0.145, gain=0.44, pan=0.16)
    buf = schroeder_reverb(buf, rt60_s=0.18, wet=0.20, damping_hz=7200.0)
    return master_bus(buf, fade_in_ms=1.0, fade_out_ms=18.0)


def sfx_slot_sticky_lock() -> np.ndarray:
    rng = np.random.default_rng(210)
    n = n_samples(0.26)
    buf = np.zeros((2, n), dtype=np.float64)
    # Magnetic vault latch: low clunk + anodized click + confirmation ping
    thud = sub_808_impact(0.18, f_start=118.0, f_end=64.0, pitch_decay_s=0.024, amp_decay_s=0.085, drive=1.4, click_gain=0.26, rng=rng)
    c1 = metallic_coin(0.12, base_hz=1860.0, decay_s=0.045, pan=-0.14)
    ping = fm_bell_voice(0.20, midi_hz(81), mod_ratio=2.0, mod_index=1.6, mod_decay_s=0.05, decay_s=0.09, detune_cents=3.5)
    mix_into(buf, thud, 0.0, gain=0.78)
    mix_into(buf, c1, 0.014, gain=0.40)
    mix_into(buf, ping, 0.032, gain=0.46, pan=0.12)
    buf = schroeder_reverb(buf, rt60_s=0.16, wet=0.16, damping_hz=5200.0)
    return master_bus(buf, fade_in_ms=0.8, fade_out_ms=14.0)


def sfx_slot_mystery_reveal() -> np.ndarray:
    rng = np.random.default_rng(211)
    n = n_samples(0.44)
    buf = np.zeros((2, n), dtype=np.float64)
    # Ethereal magic unveil: swept shimmer peaking into glassy Lydian bell chord
    sw = swept_bandpass_noise(n, 700.0, 5800.0, q=2.6, rng=rng, curve=1.2) * env_ad(n, 0.09, 0.16)
    mix_into(buf, sw, 0.0, gain=0.34, pan=-0.12)
    sw2 = swept_bandpass_noise(n, 850.0, 6400.0, q=2.6, rng=rng, curve=1.2) * env_ad(n, 0.095, 0.16)
    mix_into(buf, sw2, 0.0, gain=0.34, pan=0.12)
    for i, (note, p) in enumerate([(76, -0.28), (82, -0.06), (86, 0.14), (91, 0.30)]):
        v = fm_bell_voice(0.32, midi_hz(note), mod_ratio=3.0, mod_index=1.8, mod_decay_s=0.08, decay_s=0.16, detune_cents=5.0)
        mix_into(buf, v, 0.085 + i * 0.022, gain=0.50, pan=p)
    buf = schroeder_reverb(buf, rt60_s=0.24, wet=0.28, damping_hz=7000.0)
    return master_bus(buf, fade_in_ms=2.0, fade_out_ms=22.0)


def sfx_slot_hold_fill() -> np.ndarray:
    rng = np.random.default_rng(212)
    n = n_samples(0.36)
    buf = np.zeros((2, n), dtype=np.float64)
    # Energy cell lock-in: seat thump + rising warm fifth + shimmering ring
    thud = sub_808_impact(0.18, f_start=115.0, f_end=64.0, pitch_decay_s=0.025, amp_decay_s=0.09, drive=1.25, click_gain=0.18, rng=rng)
    b1 = fm_bell_voice(0.28, midi_hz(69), mod_ratio=2.0, mod_index=1.7, mod_decay_s=0.06, decay_s=0.14, detune_cents=4.0)
    b2 = fm_bell_voice(0.28, midi_hz(76), mod_ratio=2.0, mod_index=2.0, mod_decay_s=0.07, decay_s=0.16, detune_cents=4.5)
    mix_into(buf, thud, 0.0, gain=0.66)
    mix_into(buf, b1, 0.015, gain=0.55, pan=-0.16)
    mix_into(buf, b2, 0.07, gain=0.64, pan=0.18)
    buf = schroeder_reverb(buf, rt60_s=0.18, wet=0.20, damping_hz=6200.0)
    return master_bus(buf, fade_in_ms=1.0, fade_out_ms=18.0)


def sfx_slot_wheel_land() -> np.ndarray:
    rng = np.random.default_rng(213)
    n = n_samples(0.48)
    buf = np.zeros((2, n), dtype=np.float64)
    # Prize wheel flapper settle + warm celebratory bell chord
    flap = marimba_hit(0.08, 640.0, decay_s=0.028, mallet_click=0.38, rng=rng)
    sub = sub_808_impact(0.24, f_start=112.0, f_end=60.0, pitch_decay_s=0.03, amp_decay_s=0.12, drive=1.2, click_gain=0.12, rng=rng)
    mix_into(buf, flap, 0.0, gain=0.52)
    mix_into(buf, sub, 0.02, gain=0.52)
    for i, (note, p) in enumerate([(79, -0.26), (83, -0.06), (86, 0.12), (91, 0.28)]):
        v = fm_bell_voice(0.38, midi_hz(note), mod_ratio=2.0, mod_index=2.0, mod_decay_s=0.09, decay_s=0.19, detune_cents=4.5)
        mix_into(buf, v, 0.022 + i * 0.026, gain=0.52, pan=p)
    buf = schroeder_reverb(buf, rt60_s=0.22, wet=0.24, damping_hz=6500.0)
    return master_bus(buf, fade_in_ms=1.0, fade_out_ms=22.0)


# --- NEW 11 Bespoke Slot Mechanic WAVs ---


def sfx_slot_thunder_strike() -> np.ndarray:
    rng = np.random.default_rng(220)
    n = n_samples(0.62)
    buf = np.zeros((2, n), dtype=np.float64)
    # Sharp lightning crack + electric arc sizzle + rolling 48-90Hz thunder rumble
    crack_n = n_samples(0.11)
    crack_l = fft_filter_mono(rng.standard_normal(crack_n), lo_hz=900.0, hi_hz=9500.0, order=2) * env_exp_decay(crack_n, 0.0004, 0.022)
    crack_r = fft_filter_mono(rng.standard_normal(crack_n), lo_hz=950.0, hi_hz=9800.0, order=2) * env_exp_decay(crack_n, 0.0004, 0.024)
    mix_into(buf, np.vstack([crack_l, crack_r]) / (np.max(np.abs(crack_l)) + 1e-9), 0.0, gain=0.78)

    arc = swept_bandpass_noise(n_samples(0.32), 5400.0, 1100.0, q=2.2, rng=rng, curve=0.7) * env_exp_decay(n_samples(0.32), 0.002, 0.085)
    mix_into(buf, arc, 0.01, gain=0.46, pan=-0.22)
    arc2 = swept_bandpass_noise(n_samples(0.34), 4800.0, 900.0, q=2.0, rng=rng, curve=0.75) * env_exp_decay(n_samples(0.34), 0.002, 0.095)
    mix_into(buf, arc2, 0.015, gain=0.46, pan=0.22)

    sub = sub_808_impact(0.56, f_start=118.0, f_end=46.0, pitch_decay_s=0.065, amp_decay_s=0.26, drive=1.7, click_gain=0.18, rng=rng)
    mix_into(buf, sub, 0.005, gain=0.88)

    rumble_l = fft_filter_mono(rng.standard_normal(n), lo_hz=38.0, hi_hz=260.0, order=3) * env_ad(n, 0.025, 0.28, curve=1.2)
    rumble_r = fft_filter_mono(rng.standard_normal(n), lo_hz=42.0, hi_hz=280.0, order=3) * env_ad(n, 0.032, 0.29, curve=1.2)
    rumble = np.vstack([rumble_l, rumble_r])
    rumble /= np.max(np.abs(rumble)) + 1e-9
    mix_into(buf, rumble, 0.02, gain=0.68)

    buf = schroeder_reverb(buf, rt60_s=0.26, wet=0.28, damping_hz=4800.0)
    return master_bus(buf, fade_in_ms=0.6, fade_out_ms=30.0)


def sfx_slot_katana_slash() -> np.ndarray:
    rng = np.random.default_rng(221)
    n = n_samples(0.36)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Fast stereo air-slice sweep (left -> right) + resonant tempered steel ring
    slice_l = swept_bandpass_noise(n, 4800.0, 750.0, q=2.5, rng=rng, curve=0.65) * env_ad(n, 0.008, 0.095)
    slice_r = swept_bandpass_noise(n, 5600.0, 920.0, q=2.5, rng=rng, curve=0.65) * env_ad(n, 0.012, 0.095)
    pan_sweep = np.linspace(-0.75, 0.75, n)
    ang = (pan_sweep + 1.0) * 0.25 * math.pi
    buf[0] += slice_l * np.cos(ang) * 0.85
    buf[1] += slice_r * np.sin(ang) * 0.85

    # Tempered steel harmonic ring
    ring_env = env_exp_decay(n, 0.003, 0.13)
    steel_l = (
        np.sin(TWO_PI * 2940.0 * t) * 0.55
        + np.sin(TWO_PI * 4610.0 * t) * 0.35
        + np.sin(TWO_PI * 6480.0 * t) * 0.18
    ) * ring_env
    steel_r = (
        np.sin(TWO_PI * 2952.0 * t + 0.4) * 0.55
        + np.sin(TWO_PI * 4628.0 * t + 0.2) * 0.35
        + np.sin(TWO_PI * 6505.0 * t) * 0.18
    ) * ring_env
    mix_into(buf, np.vstack([steel_l, steel_r]), 0.018, gain=0.46)
    buf = schroeder_reverb(buf, rt60_s=0.18, wet=0.22, damping_hz=7200.0)
    return master_bus(buf, fade_in_ms=0.8, fade_out_ms=18.0)


def sfx_slot_duel_shot() -> np.ndarray:
    rng = np.random.default_rng(222)
    n = n_samples(0.40)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Cinematic western whip-crack shot + deep chest punch + ricochet harmonic ping
    punch = sub_808_impact(0.28, f_start=155.0, f_end=56.0, pitch_decay_s=0.03, amp_decay_s=0.12, drive=1.75, click_gain=0.35, rng=rng)
    mix_into(buf, punch, 0.0, gain=0.86)

    blast_n = n_samples(0.18)
    bl_l = fft_filter_mono(rng.standard_normal(blast_n), lo_hz=320.0, hi_hz=6800.0, order=2) * env_exp_decay(blast_n, 0.0003, 0.032)
    bl_r = fft_filter_mono(rng.standard_normal(blast_n), lo_hz=340.0, hi_hz=7000.0, order=2) * env_exp_decay(blast_n, 0.0003, 0.035)
    mix_into(buf, np.vstack([bl_l, bl_r]) / (np.max(np.abs(bl_l)) + 1e-9), 0.0, gain=0.72)

    # Subtle ricochet pitch-bend whistle
    rn = n_samples(0.20)
    rt = time_axis(rn)
    f_ric = 2600.0 * np.exp(-rt / 0.065) + 880.0
    ric = np.sin(TWO_PI * np.cumsum(f_ric) / SR) * env_ad(rn, 0.006, 0.075)
    mix_into(buf, ric, 0.035, gain=0.22, pan=0.34)

    buf = schroeder_reverb(buf, rt60_s=0.22, wet=0.24, damping_hz=5000.0)
    return master_bus(buf, fade_in_ms=0.4, fade_out_ms=20.0)


def sfx_slot_nudge_step() -> np.ndarray:
    rng = np.random.default_rng(223)
    n = n_samples(0.19)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Tactile hydraulic upward slide + mechanical seat lock
    f_slide = 160.0 + 180.0 * (1.0 - np.exp(-t / 0.045))
    slide = np.sin(TWO_PI * np.cumsum(f_slide) / SR) * env_ad(n, 0.006, 0.065)
    seat = sub_808_impact(0.12, f_start=118.0, f_end=66.0, pitch_decay_s=0.02, amp_decay_s=0.055, drive=1.35, click_gain=0.24, rng=rng)
    mix_into(buf, slide, 0.0, gain=0.50)
    mix_into(buf, seat, 0.048, gain=0.82)
    buf = schroeder_reverb(buf, rt60_s=0.13, wet=0.12, damping_hz=4200.0)
    return master_bus(buf, fade_in_ms=0.8, fade_out_ms=12.0)


def sfx_slot_book_flip() -> np.ndarray:
    rng = np.random.default_rng(224)
    n = n_samples(0.30)
    buf = np.zeros((2, n), dtype=np.float64)
    # Multi-layered parchment page flip + soft binding thump + faint magic chime
    p1 = swept_bandpass_noise(n_samples(0.16), 1400.0, 3800.0, q=1.8, rng=rng, curve=0.7) * env_ad(n_samples(0.16), 0.014, 0.055)
    p2 = swept_bandpass_noise(n_samples(0.18), 3400.0, 1100.0, q=1.9, rng=rng, curve=0.8) * env_ad(n_samples(0.18), 0.018, 0.065)
    mix_into(buf, p1, 0.0, gain=0.68, pan=-0.26)
    mix_into(buf, p2, 0.075, gain=0.62, pan=0.26)
    thump = sub_808_impact(0.10, f_start=105.0, f_end=68.0, pitch_decay_s=0.02, amp_decay_s=0.045, drive=1.1, click_gain=0.08, rng=rng)
    mix_into(buf, thump, 0.14, gain=0.35)
    dust = fm_bell_voice(0.22, midi_hz(86), mod_ratio=3.0, mod_index=1.2, mod_decay_s=0.05, decay_s=0.10, detune_cents=4.5)
    mix_into(buf, dust, 0.08, gain=0.22, pan=0.18)
    buf = schroeder_reverb(buf, rt60_s=0.17, wet=0.18, damping_hz=5400.0)
    return master_bus(buf, fade_in_ms=1.5, fade_out_ms=16.0)


def sfx_slot_orb_fly() -> np.ndarray:
    rng = np.random.default_rng(225)
    n = n_samples(0.38)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Magical energy orb whoosh with upward pitch glide & stereo Doppler pan sweep
    f_orb = 360.0 * (2.0 ** (t / 0.38 * 1.65))
    ph = TWO_PI * np.cumsum(f_orb) / SR
    orb_env = env_ad(n, 0.03, 0.16, curve=1.4)
    orb = (np.sin(ph) + 0.32 * np.sin(2.0 * ph) + 0.15 * np.sin(3.0 * ph)) * orb_env
    pan_curve = np.linspace(-0.65, 0.65, n)
    ang = (pan_curve + 1.0) * 0.25 * math.pi
    buf[0] += orb * np.cos(ang) * 0.66
    buf[1] += orb * np.sin(ang) * 0.66

    air = swept_bandpass_noise(n, 1100.0, 5200.0, q=2.8, rng=rng, curve=0.9) * orb_env
    buf[0] += air * np.cos(ang) * 0.34
    buf[1] += air * np.sin(ang) * 0.34

    chime = fm_bell_voice(0.22, midi_hz(88), mod_ratio=2.0, mod_index=1.7, mod_decay_s=0.06, decay_s=0.11, detune_cents=5.0)
    mix_into(buf, chime, 0.14, gain=0.45, pan=0.35)
    buf = schroeder_reverb(buf, rt60_s=0.22, wet=0.26, damping_hz=6800.0)
    return master_bus(buf, fade_in_ms=2.0, fade_out_ms=20.0)


def sfx_slot_meter_charge() -> np.ndarray:
    n = n_samples(0.40)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Smooth rising polyphonic harmonic sweep (root + fifth) + apex shimmer ping
    f_root = 240.0 * (2.0 ** (t / 0.32 * 1.55))
    ph1 = TWO_PI * np.cumsum(f_root) / SR
    ph2 = TWO_PI * np.cumsum(f_root * 1.498) / SR
    env = env_ad(n, 0.035, 0.19, curve=1.3)
    sig_l = (np.sin(ph1) * 0.6 + np.sin(ph2) * 0.4) * env
    sig_r = (np.sin(ph1 * cents_ratio(5.0)) * 0.6 + np.sin(ph2 * cents_ratio(-5.0)) * 0.4) * env
    mix_into(buf, np.vstack([sig_l, sig_r]), 0.0, gain=0.62)

    apex = fm_bell_voice(0.22, midi_hz(84), mod_ratio=2.0, mod_index=2.1, mod_decay_s=0.06, decay_s=0.11, detune_cents=4.5)
    mix_into(buf, apex, 0.18, gain=0.60)
    buf = schroeder_reverb(buf, rt60_s=0.20, wet=0.22, damping_hz=6600.0)
    return master_bus(buf, fade_in_ms=2.0, fade_out_ms=20.0)


def sfx_slot_coin_shower() -> np.ndarray:
    rng = np.random.default_rng(227)
    n = n_samples(0.72)
    buf = np.zeros((2, n), dtype=np.float64)
    # 14 staggered stereo silver/gold coin clinks + warm major chord shimmer bed
    base_freqs = [2180, 2480, 2760, 3120, 2340, 2910, 3380, 2600, 3520, 2820, 3240, 2440, 3680, 3040]
    for i, hz in enumerate(base_freqs):
        start = i * 0.039 + float(rng.uniform(0.0, 0.012))
        pan = -0.68 + 1.36 * ((i * 5) % 13) / 12.0
        c = metallic_coin(0.20, base_hz=float(hz), decay_s=0.09, pan=pan)
        mix_into(buf, c, start, gain=0.34 + 0.10 * (i % 3 == 0))
    bed = warm_chord_bloom(0.68, [midi_hz(67), midi_hz(74), midi_hz(79), midi_hz(83)], attack_s=0.04, decay_s=0.36)
    mix_into(buf, bed, 0.02, gain=0.34)
    buf = schroeder_reverb(buf, rt60_s=0.24, wet=0.24, damping_hz=7400.0)
    return master_bus(buf, fade_in_ms=2.0, fade_out_ms=28.0)


def sfx_slot_jackpot_fanfare() -> np.ndarray:
    rng = np.random.default_rng(228)
    n = n_samples(1.15)
    buf = np.zeros((2, n), dtype=np.float64)
    # Grand studio celesta + brass-bell fanfare (C5-E5-G5-C6-D6-E6-G6) + 808 timpani + coin sparkles
    melody = [
        (0.00, 72, -0.35, 0.58),
        (0.075, 76, -0.20, 0.60),
        (0.15, 79, -0.05, 0.64),
        (0.23, 84, 0.12, 0.72),
        (0.32, 86, 0.24, 0.68),
        (0.41, 88, -0.14, 0.74),
        (0.50, 91, 0.0, 0.85),
    ]
    for ts, note, p, g in melody:
        v = fm_bell_voice(0.62, midi_hz(note), mod_ratio=2.0, mod_index=2.3, mod_decay_s=0.12, decay_s=0.30, detune_cents=5.0, warmth=0.38, shimmer=0.24)
        mix_into(buf, v, ts, gain=g, pan=p)

    # Full triumphant finale chord at 0.50s
    for note, p in [(72, -0.45), (76, -0.22), (79, 0.0), (84, 0.22), (88, 0.45)]:
        v = fm_bell_voice(0.64, midi_hz(note), mod_ratio=2.0, mod_index=1.8, mod_decay_s=0.14, decay_s=0.34, detune_cents=5.5)
        mix_into(buf, v, 0.50, gain=0.40, pan=p)

    # Warm timpani / 808 sub hits on downbeats
    for ts, g in ((0.0, 0.58), (0.23, 0.52), (0.50, 0.78)):
        sub = sub_808_impact(0.34, f_start=116.0, f_end=58.0, pitch_decay_s=0.04, amp_decay_s=0.18, drive=1.35, click_gain=0.14, rng=rng)
        mix_into(buf, sub, ts, gain=g)

    # Golden coin sparkles across finale
    for i, (hz, p) in enumerate([(2650, -0.45), (3120, 0.35), (3580, -0.20), (2940, 0.48), (3820, 0.0)]):
        c = metallic_coin(0.22, base_hz=float(hz), decay_s=0.11, pan=p)
        mix_into(buf, c, 0.54 + i * 0.065, gain=0.26)

    buf = schroeder_reverb(buf, rt60_s=0.27, wet=0.28, damping_hz=7000.0)
    return master_bus(buf, fade_in_ms=1.5, fade_out_ms=42.0)


def sfx_slot_bonus_intro() -> np.ndarray:
    rng = np.random.default_rng(229)
    n = n_samples(0.88)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Rising portal swell (0.0 -> 0.26s) exploding into epic sub drop + D major-9th bell chord
    sw_n = n_samples(0.32)
    sw = swept_bandpass_noise(sw_n, 450.0, 4800.0, q=2.4, rng=rng, curve=1.25) * env_ad(sw_n, 0.20, 0.06)
    mix_into(buf, sw, 0.0, gain=0.45)

    sub = sub_808_impact(0.50, f_start=132.0, f_end=54.0, pitch_decay_s=0.05, amp_decay_s=0.26, drive=1.5, click_gain=0.20, rng=rng)
    mix_into(buf, sub, 0.22, gain=0.82)

    # Heroic D major 9th chord (D5, A5, D6, F#6, A6)
    for i, (note, p) in enumerate([(74, -0.40), (81, -0.18), (86, 0.0), (90, 0.20), (93, 0.42)]):
        v = fm_bell_voice(0.64, midi_hz(note), mod_ratio=2.0, mod_index=2.3, mod_decay_s=0.13, decay_s=0.32, detune_cents=5.5, warmth=0.38, shimmer=0.22)
        mix_into(buf, v, 0.22 + i * 0.024, gain=0.52, pan=p)

    pad = warm_chord_bloom(0.66, [midi_hz(62), midi_hz(69), midi_hz(78)], attack_s=0.04, decay_s=0.34)
    mix_into(buf, pad, 0.21, gain=0.40)

    buf = schroeder_reverb(buf, rt60_s=0.27, wet=0.28, damping_hz=6800.0)
    return master_bus(buf, fade_in_ms=3.0, fade_out_ms=36.0)


def sfx_slot_spot_double() -> np.ndarray:
    n = n_samples(0.35)
    buf = np.zeros((2, n), dtype=np.float64)
    # Electric multiplier-spot double jump (G5 -> D6 -> G6) with crystal snap
    for i, (note, p, g) in enumerate([(79, -0.22, 0.56), (86, 0.06, 0.64), (91, 0.26, 0.72)]):
        v = fm_bell_voice(0.24, midi_hz(note), mod_ratio=3.0, mod_index=2.0, mod_decay_s=0.06, decay_s=0.11, detune_cents=4.5)
        mix_into(buf, v, i * 0.046, gain=g, pan=p)
    buf = schroeder_reverb(buf, rt60_s=0.18, wet=0.20, damping_hz=7200.0)
    return master_bus(buf, fade_in_ms=0.8, fade_out_ms=16.0)


# ---------------------------------------------------------------------------
# 3. PLINKO SFX (2 WAVs)
# ---------------------------------------------------------------------------


def sfx_plinko_peg() -> np.ndarray:
    rng = np.random.default_rng(301)
    n = n_samples(0.075)
    buf = np.zeros((2, n), dtype=np.float64)
    # Warm wooden marimba / glass plink (G5)
    m = marimba_hit(0.072, midi_hz(79), decay_s=0.028, mallet_click=0.22, detune_cents=3.5, rng=rng)
    g = fm_bell_voice(0.068, midi_hz(91), mod_ratio=2.0, mod_index=1.1, mod_decay_s=0.018, decay_s=0.026, detune_cents=3.0)
    mix_into(buf, m, 0.0, gain=0.85)
    mix_into(buf, g, 0.0, gain=0.30)
    buf = schroeder_reverb(buf, rt60_s=0.12, wet=0.12, damping_hz=5800.0)
    return master_bus(buf, fade_in_ms=0.5, fade_out_ms=8.0)


def sfx_plinko_bucket() -> np.ndarray:
    rng = np.random.default_rng(302)
    n = n_samples(0.30)
    buf = np.zeros((2, n), dtype=np.float64)
    # Bright harmonic chime + warm cushion landing
    sub = sub_808_impact(0.14, f_start=110.0, f_end=68.0, pitch_decay_s=0.022, amp_decay_s=0.06, drive=1.15, click_gain=0.08, rng=rng)
    mix_into(buf, sub, 0.0, gain=0.45)
    for i, (note, p) in enumerate([(72, -0.20), (79, 0.02), (84, 0.22)]):
        v = fm_bell_voice(0.26, midi_hz(note), mod_ratio=2.0, mod_index=1.8, mod_decay_s=0.07, decay_s=0.13, detune_cents=4.0)
        mix_into(buf, v, i * 0.022, gain=0.56, pan=p)
    buf = schroeder_reverb(buf, rt60_s=0.18, wet=0.20, damping_hz=6400.0)
    return master_bus(buf, fade_in_ms=1.0, fade_out_ms=16.0)


# ---------------------------------------------------------------------------
# 4. MINES SFX (1 WAV)
# ---------------------------------------------------------------------------


def sfx_mines_reveal() -> np.ndarray:
    n = n_samples(0.26)
    buf = np.zeros((2, n), dtype=np.float64)
    # Crisp emerald gemstone sparkle (A5 + E6 + C#7)
    for i, (note, p, g) in enumerate([(81, -0.22, 0.62), (88, 0.05, 0.56), (97, 0.26, 0.42)]):
        v = fm_bell_voice(0.23, midi_hz(note), mod_ratio=3.0, mod_index=1.9, mod_decay_s=0.05, decay_s=0.10, detune_cents=4.5, shimmer=0.24)
        mix_into(buf, v, i * 0.018, gain=g, pan=p)
    buf = schroeder_reverb(buf, rt60_s=0.17, wet=0.22, damping_hz=7400.0)
    return master_bus(buf, fade_in_ms=0.8, fade_out_ms=14.0)


# ---------------------------------------------------------------------------
# 5. CRASH SFX (2 WAVs)
# ---------------------------------------------------------------------------


def sfx_crash_tick() -> np.ndarray:
    n = n_samples(0.055)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Clean futuristic radar pulse (C6 + soft octave harmonic)
    env = env_exp_decay(n, 0.0008, 0.014)
    l = (np.sin(TWO_PI * 1046.5 * t) + 0.24 * np.sin(TWO_PI * 2093.0 * t)) * env
    r = (np.sin(TWO_PI * 1049.5 * t + 0.2) + 0.24 * np.sin(TWO_PI * 2099.0 * t)) * env
    mix_into(buf, np.vstack([l, r]), 0.0, gain=0.90)
    buf = schroeder_reverb(buf, rt60_s=0.12, wet=0.10, damping_hz=5500.0)
    return master_bus(buf, fade_in_ms=0.5, fade_out_ms=8.0)


def sfx_crash_cashout() -> np.ndarray:
    rng = np.random.default_rng(502)
    n = n_samples(0.45)
    buf = np.zeros((2, n), dtype=np.float64)
    # Triumphant synth lock-in: tight punch + rising major-7th celesta-synth chord
    sub = sub_808_impact(0.22, f_start=124.0, f_end=64.0, pitch_decay_s=0.028, amp_decay_s=0.11, drive=1.25, click_gain=0.14, rng=rng)
    mix_into(buf, sub, 0.0, gain=0.52)
    for i, (note, p) in enumerate([(72, -0.28), (79, -0.08), (83, 0.10), (88, 0.28)]):
        v = fm_bell_voice(0.36, midi_hz(note), mod_ratio=2.0, mod_index=2.0, mod_decay_s=0.08, decay_s=0.18, detune_cents=5.0, warmth=0.35)
        mix_into(buf, v, i * 0.028, gain=0.56, pan=p)
    buf = schroeder_reverb(buf, rt60_s=0.20, wet=0.22, damping_hz=6800.0)
    return master_bus(buf, fade_in_ms=1.0, fade_out_ms=20.0)


# ---------------------------------------------------------------------------
# 6. DICE SFX (2 WAVs)
# ---------------------------------------------------------------------------


def _acrylic_clack(duration_s: float, pitch_hz: float, rng: np.random.Generator, pan: float) -> np.ndarray:
    n = n_samples(duration_s)
    t = time_axis(n)
    body = (
        np.sin(TWO_PI * pitch_hz * t) * env_exp_decay(n, 0.0004, 0.011)
        + 0.45 * np.sin(TWO_PI * (pitch_hz * 1.62) * t) * env_exp_decay(n, 0.0003, 0.007)
    )
    click = fft_filter_mono(rng.standard_normal(n), lo_hz=1200.0, hi_hz=6200.0, order=2) * env_exp_decay(n, 0.0003, 0.004)
    sig = body * 0.65 + (click / (np.max(np.abs(click)) + 1e-9)) * 0.50
    return pan_mono(sig, pan)


def sfx_dice_roll() -> np.ndarray:
    rng = np.random.default_rng(601)
    n = n_samples(0.36)
    buf = np.zeros((2, n), dtype=np.float64)
    # 5 organic rapid wooden/acrylic dice tumbles across table felt
    hits = [
        (0.000, 1480.0, -0.35, 0.85),
        (0.052, 1740.0, -0.12, 0.72),
        (0.112, 1360.0, 0.14, 0.80),
        (0.178, 1890.0, 0.30, 0.66),
        (0.245, 1580.0, 0.08, 0.58),
    ]
    for ts, hz, p, g in hits:
        mix_into(buf, _acrylic_clack(0.08, hz, rng, p), ts, gain=g)
    buf = schroeder_reverb(buf, rt60_s=0.14, wet=0.14, damping_hz=4800.0)
    return master_bus(buf, fade_in_ms=0.5, fade_out_ms=14.0)


def sfx_dice_land() -> np.ndarray:
    rng = np.random.default_rng(602)
    n = n_samples(0.22)
    buf = np.zeros((2, n), dtype=np.float64)
    # Tight tabletop double-tap settle + subtle felt thump
    mix_into(buf, _acrylic_clack(0.09, 1520.0, rng, -0.12), 0.0, gain=0.90)
    mix_into(buf, _acrylic_clack(0.08, 1680.0, rng, 0.14), 0.056, gain=0.52)
    felt = sub_808_impact(0.10, f_start=115.0, f_end=72.0, pitch_decay_s=0.018, amp_decay_s=0.04, drive=1.1, click_gain=0.05, rng=rng)
    mix_into(buf, felt, 0.0, gain=0.32)
    buf = schroeder_reverb(buf, rt60_s=0.13, wet=0.13, damping_hz=4600.0)
    return master_bus(buf, fade_in_ms=0.5, fade_out_ms=12.0)


# ---------------------------------------------------------------------------
# 7. CASES SFX (13 Remastered + 5 New = 18 WAVs)
# ---------------------------------------------------------------------------


def sfx_cases_tick() -> np.ndarray:
    rng = np.random.default_rng(701)
    n = n_samples(0.042)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Ultra-crisp tactical ratchet notch tick
    f = 1520.0 + 620.0 * np.exp(-t / 0.0025)
    body = np.sin(TWO_PI * np.cumsum(f) / SR) * env_exp_decay(n, 0.00025, 0.006)
    snap = fft_filter_mono(rng.standard_normal(n), lo_hz=1800.0, hi_hz=6400.0, order=2) * env_exp_decay(n, 0.0002, 0.0022)
    mix_into(buf, body, 0.0, gain=0.80)
    mix_into(buf, snap / (np.max(np.abs(snap)) + 1e-9), 0.0, gain=0.34)
    return master_bus(buf, fade_in_ms=0.3, fade_out_ms=6.0)


def sfx_cases_open() -> np.ndarray:
    rng = np.random.default_rng(702)
    n = n_samples(0.40)
    buf = np.zeros((2, n), dtype=np.float64)
    # Tactical crate unlock: metal latch + pneumatic lid whoosh + low thud
    latch = metallic_coin(0.12, base_hz=1950.0, decay_s=0.045, pan=-0.18)
    whoosh = swept_bandpass_noise(n_samples(0.28), 380.0, 2900.0, q=2.0, rng=rng, curve=0.85) * env_ad(n_samples(0.28), 0.025, 0.11)
    thud = sub_808_impact(0.22, f_start=118.0, f_end=58.0, pitch_decay_s=0.032, amp_decay_s=0.11, drive=1.35, click_gain=0.20, rng=rng)
    mix_into(buf, latch, 0.0, gain=0.52)
    mix_into(buf, whoosh, 0.035, gain=0.44)
    mix_into(buf, thud, 0.05, gain=0.72)
    buf = schroeder_reverb(buf, rt60_s=0.18, wet=0.18, damping_hz=5000.0)
    return master_bus(buf, fade_in_ms=0.8, fade_out_ms=18.0)


def sfx_cases_reveal() -> np.ndarray:
    rng = np.random.default_rng(703)
    n = n_samples(0.34)
    buf = np.zeros((2, n), dtype=np.float64)
    sw = swept_bandpass_noise(n, 1200.0, 5600.0, q=2.5, rng=rng, curve=0.8) * env_ad(n, 0.025, 0.12)
    mix_into(buf, sw, 0.0, gain=0.26)
    for i, (note, p) in enumerate([(76, -0.22), (83, 0.06), (88, 0.24)]):
        v = fm_bell_voice(0.28, midi_hz(note), mod_ratio=2.0, mod_index=1.7, mod_decay_s=0.07, decay_s=0.14, detune_cents=4.5)
        mix_into(buf, v, 0.01 + i * 0.024, gain=0.54, pan=p)
    buf = schroeder_reverb(buf, rt60_s=0.19, wet=0.22, damping_hz=6600.0)
    return master_bus(buf, fade_in_ms=1.2, fade_out_ms=18.0)


def sfx_cases_land() -> np.ndarray:
    rng = np.random.default_rng(704)
    n = n_samples(0.26)
    buf = np.zeros((2, n), dtype=np.float64)
    sub = sub_808_impact(0.20, f_start=124.0, f_end=60.0, pitch_decay_s=0.028, amp_decay_s=0.09, drive=1.35, click_gain=0.22, rng=rng)
    chime = fm_bell_voice(0.20, midi_hz(79), mod_ratio=2.0, mod_index=1.6, mod_decay_s=0.05, decay_s=0.095, detune_cents=4.0)
    mix_into(buf, sub, 0.0, gain=0.78)
    mix_into(buf, chime, 0.012, gain=0.48)
    buf = schroeder_reverb(buf, rt60_s=0.16, wet=0.16, damping_hz=5600.0)
    return master_bus(buf, fade_in_ms=0.6, fade_out_ms=14.0)


def sfx_cases_win() -> np.ndarray:
    n = n_samples(0.48)
    buf = np.zeros((2, n), dtype=np.float64)
    # Warm celebratory Fmaj9 bell chord (F5-A5-C6-G6)
    for i, (note, p) in enumerate([(77, -0.30), (81, -0.10), (84, 0.10), (91, 0.30)]):
        v = fm_bell_voice(0.40, midi_hz(note), mod_ratio=2.0, mod_index=1.9, mod_decay_s=0.09, decay_s=0.20, detune_cents=4.5)
        mix_into(buf, v, i * 0.032, gain=0.56, pan=p)
    buf = schroeder_reverb(buf, rt60_s=0.21, wet=0.23, damping_hz=6600.0)
    return master_bus(buf, fade_in_ms=1.5, fade_out_ms=22.0)


def sfx_cases_lose() -> np.ndarray:
    rng = np.random.default_rng(706)
    n = n_samples(0.30)
    buf = np.zeros((2, n), dtype=np.float64)
    # Soft muted velvet thud (no sawtooth buzz)
    thud = sub_808_impact(0.24, f_start=108.0, f_end=60.0, pitch_decay_s=0.038, amp_decay_s=0.11, drive=1.15, click_gain=0.06, rng=rng)
    m1 = marimba_hit(0.18, midi_hz(50), decay_s=0.08, mallet_click=0.08, rng=rng)
    m2 = marimba_hit(0.22, midi_hz(45), decay_s=0.11, mallet_click=0.06, rng=rng)
    mix_into(buf, thud, 0.0, gain=0.72)
    mix_into(buf, m1, 0.0, gain=0.42, pan=-0.12)
    mix_into(buf, m2, 0.07, gain=0.46, pan=0.12)
    buf = fft_filter_stereo(buf, lo_hz=35.0, hi_hz=760.0, order=2)
    buf = schroeder_reverb(buf, rt60_s=0.15, wet=0.14, damping_hz=1200.0)
    return master_bus(buf, fade_in_ms=2.0, fade_out_ms=20.0)


def sfx_cases_rare() -> np.ndarray:
    rng = np.random.default_rng(707)
    n = n_samples(0.64)
    buf = np.zeros((2, n), dtype=np.float64)
    # High-tier covert reveal: deep sub-drop + shimmering harmonic cascade
    sub = sub_808_impact(0.38, f_start=136.0, f_end=55.0, pitch_decay_s=0.045, amp_decay_s=0.20, drive=1.45, click_gain=0.16, rng=rng)
    mix_into(buf, sub, 0.0, gain=0.72)
    for i, (note, p) in enumerate([(76, -0.34), (80, -0.14), (83, 0.08), (88, 0.24), (95, 0.38)]):
        v = fm_bell_voice(0.50, midi_hz(note), mod_ratio=2.5, mod_index=2.2, mod_decay_s=0.11, decay_s=0.25, detune_cents=5.0, shimmer=0.24)
        mix_into(buf, v, 0.015 + i * 0.036, gain=0.52, pan=p)
    pad = warm_chord_bloom(0.58, [midi_hz(64), midi_hz(71), midi_hz(76)], attack_s=0.04, decay_s=0.30)
    mix_into(buf, pad, 0.03, gain=0.36)
    buf = schroeder_reverb(buf, rt60_s=0.25, wet=0.26, damping_hz=6800.0)
    return master_bus(buf, fade_in_ms=1.5, fade_out_ms=28.0)


def sfx_cases_knife() -> np.ndarray:
    rng = np.random.default_rng(708)
    n = n_samples(0.90)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Iconic ultra-rare gold/blade reveal: steel draw shimmer + colossal 808 impact + golden chord
    steel_n = n_samples(0.24)
    st = time_axis(steel_n)
    steel_sweep = swept_bandpass_noise(steel_n, 2200.0, 6800.0, q=3.2, rng=rng, curve=0.75) * env_ad(steel_n, 0.015, 0.09)
    steel_ring = (np.sin(TWO_PI * 3320.0 * st) * 0.55 + np.sin(TWO_PI * 5180.0 * st) * 0.35) * env_exp_decay(steel_n, 0.004, 0.09)
    mix_into(buf, steel_sweep, 0.0, gain=0.38, pan=-0.25)
    mix_into(buf, steel_ring, 0.01, gain=0.34, pan=0.25)

    sub = sub_808_impact(0.52, f_start=140.0, f_end=50.0, pitch_decay_s=0.055, amp_decay_s=0.28, drive=1.55, click_gain=0.18, rng=rng)
    mix_into(buf, sub, 0.06, gain=0.84)

    # Golden fanfare arpeggio (D5-F#5-A5-D6-E6-A6)
    for i, (note, p, g) in enumerate([(74, -0.40, 0.54), (78, -0.22, 0.56), (81, -0.04, 0.62), (86, 0.14, 0.68), (88, 0.30, 0.62), (93, 0.0, 0.72)]):
        v = fm_bell_voice(0.68, midi_hz(note), mod_ratio=2.0, mod_index=2.4, mod_decay_s=0.13, decay_s=0.34, detune_cents=5.5, warmth=0.38, shimmer=0.26)
        mix_into(buf, v, 0.065 + i * 0.052, gain=g, pan=p)

    for i, (hz, p) in enumerate([(2780.0, -0.35), (3440.0, 0.32), (4020.0, 0.0)]):
        mix_into(buf, metallic_coin(0.24, base_hz=hz, decay_s=0.11, pan=p), 0.30 + i * 0.07, gain=0.24)

    buf = schroeder_reverb(buf, rt60_s=0.27, wet=0.28, damping_hz=7200.0)
    return master_bus(buf, fade_in_ms=1.2, fade_out_ms=36.0)


def sfx_cases_gloves() -> np.ndarray:
    rng = np.random.default_rng(709)
    n = n_samples(0.76)
    buf = np.zeros((2, n), dtype=np.float64)
    # Luxurious rare drop fanfare: velvet bass + ascending celesta fifths + shimmer
    sub = sub_808_impact(0.42, f_start=122.0, f_end=56.0, pitch_decay_s=0.045, amp_decay_s=0.22, drive=1.4, click_gain=0.12, rng=rng)
    mix_into(buf, sub, 0.0, gain=0.72)
    for i, (note, p) in enumerate([(72, -0.36), (79, -0.14), (84, 0.10), (91, 0.34)]):
        v = fm_bell_voice(0.56, midi_hz(note), mod_ratio=2.0, mod_index=2.1, mod_decay_s=0.12, decay_s=0.28, detune_cents=5.0, warmth=0.40)
        mix_into(buf, v, 0.02 + i * 0.062, gain=0.58, pan=p)
    pad = warm_chord_bloom(0.68, [midi_hz(60), midi_hz(67), midi_hz(74), midi_hz(79)], attack_s=0.05, decay_s=0.34)
    mix_into(buf, pad, 0.04, gain=0.40)
    buf = schroeder_reverb(buf, rt60_s=0.25, wet=0.26, damping_hz=6800.0)
    return master_bus(buf, fade_in_ms=1.5, fade_out_ms=32.0)


def sfx_cases_stattrak() -> np.ndarray:
    n = n_samples(0.45)
    buf = np.zeros((2, n), dtype=np.float64)
    # Crisp digital holographic triple-chime counter confirmation (A5-C#6-E6)
    for i, (note, p) in enumerate([(81, -0.24), (85, 0.0), (88, 0.24)]):
        v = fm_bell_voice(0.24, midi_hz(note), mod_ratio=3.0, mod_index=1.8, mod_decay_s=0.05, decay_s=0.11, detune_cents=4.0)
        mix_into(buf, v, i * 0.068, gain=0.64, pan=p)
    buf = schroeder_reverb(buf, rt60_s=0.18, wet=0.20, damping_hz=7200.0)
    return master_bus(buf, fade_in_ms=1.0, fade_out_ms=18.0)


def sfx_cases_souvenir() -> np.ndarray:
    n = n_samples(0.58)
    buf = np.zeros((2, n), dtype=np.float64)
    # Golden ceremonial chime: warm brass-bell chord + metallic halo
    for i, (note, p) in enumerate([(74, -0.32), (81, -0.10), (86, 0.12), (90, 0.34)]):
        v = fm_bell_voice(0.48, midi_hz(note), mod_ratio=2.0, mod_index=2.2, mod_decay_s=0.11, decay_s=0.24, detune_cents=5.0, warmth=0.38)
        mix_into(buf, v, i * 0.036, gain=0.56, pan=p)
    for i, (hz, p) in enumerate([(2600.0, -0.28), (3280.0, 0.28)]):
        mix_into(buf, metallic_coin(0.22, base_hz=hz, decay_s=0.10, pan=p), 0.12 + i * 0.055, gain=0.26)
    buf = schroeder_reverb(buf, rt60_s=0.24, wet=0.25, damping_hz=6800.0)
    return master_bus(buf, fade_in_ms=1.5, fade_out_ms=26.0)


def sfx_cases_lid() -> np.ndarray:
    rng = np.random.default_rng(712)
    n = n_samples(0.30)
    buf = np.zeros((2, n), dtype=np.float64)
    # Heavy weapon-case hinge open + latch release
    sw = swept_bandpass_noise(n_samples(0.22), 340.0, 1850.0, q=2.2, rng=rng, curve=0.9) * env_ad(n_samples(0.22), 0.02, 0.09)
    latch = metallic_coin(0.11, base_hz=1720.0, decay_s=0.04, pan=0.14)
    thud = sub_808_impact(0.16, f_start=106.0, f_end=60.0, pitch_decay_s=0.024, amp_decay_s=0.075, drive=1.25, click_gain=0.14, rng=rng)
    mix_into(buf, latch, 0.0, gain=0.45)
    mix_into(buf, sw, 0.02, gain=0.52)
    mix_into(buf, thud, 0.08, gain=0.68)
    buf = schroeder_reverb(buf, rt60_s=0.15, wet=0.16, damping_hz=4500.0)
    return master_bus(buf, fade_in_ms=1.0, fade_out_ms=16.0)


def sfx_cases_multispin() -> np.ndarray:
    rng = np.random.default_rng(713)
    n = n_samples(0.42)
    buf = np.zeros((2, n), dtype=np.float64)
    # Synced multi-reel launch: staggered stereo engagement clicks + energetic shimmer swell
    for i, p in enumerate([-0.42, -0.14, 0.14, 0.42]):
        tick = marimba_hit(0.08, 520.0 + i * 110.0, decay_s=0.026, mallet_click=0.32, rng=rng)
        mix_into(buf, tick, i * 0.036, gain=0.58, pan=p)
    sw = swept_bandpass_noise(n, 600.0, 4200.0, q=2.2, rng=rng, curve=0.95) * env_ad(n, 0.05, 0.16)
    mix_into(buf, sw, 0.02, gain=0.38)
    sub = sub_808_impact(0.22, f_start=122.0, f_end=64.0, pitch_decay_s=0.03, amp_decay_s=0.11, drive=1.25, click_gain=0.15, rng=rng)
    mix_into(buf, sub, 0.0, gain=0.56)
    buf = schroeder_reverb(buf, rt60_s=0.18, wet=0.20, damping_hz=6000.0)
    return master_bus(buf, fade_in_ms=1.0, fade_out_ms=18.0)


# --- NEW 5 Bespoke Case/Upgrader/C4 WAVs ---


def sfx_cases_c4_beep() -> np.ndarray:
    n = n_samples(0.16)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Tactical C4 armed crystal piezo pulse (~2740 Hz, crisp 62ms gate, clean stereo tail)
    gate = np.where(t < 0.062, 1.0, np.exp(-(t - 0.062) / 0.012))
    attack = np.where(t < 0.0025, 0.5 - 0.5 * np.cos(math.pi * t / 0.0025), 1.0)
    env = gate * attack
    l = (np.sin(TWO_PI * 2736.0 * t) + 0.18 * np.sin(TWO_PI * 5472.0 * t)) * env
    r = (np.sin(TWO_PI * 2744.0 * t + 0.25) + 0.18 * np.sin(TWO_PI * 5488.0 * t)) * env
    mix_into(buf, np.vstack([l, r]), 0.0, gain=0.82)
    buf = schroeder_reverb(buf, rt60_s=0.13, wet=0.16, damping_hz=5800.0)
    return master_bus(buf, fade_in_ms=1.0, fade_out_ms=14.0)


def sfx_cases_c4_boom() -> np.ndarray:
    rng = np.random.default_rng(715)
    n = n_samples(0.78)
    buf = np.zeros((2, n), dtype=np.float64)
    # Cinematic deep sub-bass blast + shockwave + low-passed rolling debris
    sub = sub_808_impact(0.72, f_start=125.0, f_end=38.0, pitch_decay_s=0.075, amp_decay_s=0.34, drive=1.85, click_gain=0.28, rng=rng)
    mix_into(buf, sub, 0.0, gain=0.95)

    # Initial transient punch
    tr_n = n_samples(0.14)
    tr_l = fft_filter_mono(rng.standard_normal(tr_n), lo_hz=180.0, hi_hz=5400.0, order=2) * env_exp_decay(tr_n, 0.0004, 0.028)
    tr_r = fft_filter_mono(rng.standard_normal(tr_n), lo_hz=190.0, hi_hz=5600.0, order=2) * env_exp_decay(tr_n, 0.0004, 0.030)
    mix_into(buf, np.vstack([tr_l, tr_r]) / (np.max(np.abs(tr_l)) + 1e-9), 0.0, gain=0.74)

    # Deep rolling blast wave
    wave_l = fft_filter_mono(rng.standard_normal(n), lo_hz=36.0, hi_hz=380.0, order=3) * env_ad(n, 0.015, 0.34, curve=1.2)
    wave_r = fft_filter_mono(rng.standard_normal(n), lo_hz=40.0, hi_hz=410.0, order=3) * env_ad(n, 0.018, 0.35, curve=1.2)
    bw = np.vstack([wave_l, wave_r])
    bw /= np.max(np.abs(bw)) + 1e-9
    mix_into(buf, bw, 0.008, gain=0.72)

    # Stereo debris scatter
    for i, (ts, hz, p) in enumerate([(0.09, 1450.0, -0.52), (0.15, 1980.0, 0.48), (0.23, 1220.0, -0.28), (0.31, 1680.0, 0.34)]):
        mix_into(buf, _acrylic_clack(0.09, hz, rng, p), ts, gain=0.22)

    buf = schroeder_reverb(buf, rt60_s=0.27, wet=0.25, damping_hz=3600.0)
    return master_bus(buf, fade_in_ms=0.5, fade_out_ms=36.0)


def sfx_cases_upgrader_tick() -> np.ndarray:
    rng = np.random.default_rng(716)
    n = n_samples(0.042)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Crisp optical/radar sweep tick (clean 1.8 kHz precision ping)
    env = env_exp_decay(n, 0.0003, 0.0065)
    ping = (np.sin(TWO_PI * 1820.0 * t) + 0.25 * np.sin(TWO_PI * 3640.0 * t)) * env
    snap = fft_filter_mono(rng.standard_normal(n), lo_hz=2200.0, hi_hz=7200.0, order=2) * env_exp_decay(n, 0.0002, 0.002)
    mix_into(buf, ping, 0.0, gain=0.84)
    mix_into(buf, snap / (np.max(np.abs(snap)) + 1e-9), 0.0, gain=0.26)
    return master_bus(buf, fade_in_ms=0.3, fade_out_ms=6.0)


def sfx_cases_upgrader_hit() -> np.ndarray:
    rng = np.random.default_rng(717)
    n = n_samples(0.62)
    buf = np.zeros((2, n), dtype=np.float64)
    # Electric laser lock-in (0.0 -> 0.11s) + triumphant shimmering chord & sub punch
    ln = n_samples(0.16)
    lt = time_axis(ln)
    f_laser = 440.0 * (2.0 ** (lt / 0.12 * 2.0))
    laser = np.sin(TWO_PI * np.cumsum(f_laser) / SR) * env_ad(ln, 0.004, 0.055)
    mix_into(buf, laser, 0.0, gain=0.44)

    sub = sub_808_impact(0.32, f_start=128.0, f_end=58.0, pitch_decay_s=0.035, amp_decay_s=0.16, drive=1.35, click_gain=0.16, rng=rng)
    mix_into(buf, sub, 0.075, gain=0.72)

    for i, (note, p) in enumerate([(76, -0.32), (83, -0.10), (88, 0.12), (95, 0.34)]):
        v = fm_bell_voice(0.50, midi_hz(note), mod_ratio=2.0, mod_index=2.2, mod_decay_s=0.11, decay_s=0.25, detune_cents=5.0, shimmer=0.24)
        mix_into(buf, v, 0.075 + i * 0.028, gain=0.58, pan=p)

    buf = schroeder_reverb(buf, rt60_s=0.24, wet=0.25, damping_hz=7200.0)
    return master_bus(buf, fade_in_ms=0.8, fade_out_ms=26.0)


def sfx_cases_upgrader_miss() -> np.ndarray:
    rng = np.random.default_rng(718)
    n = n_samples(0.36)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)
    # Soft low-pass power-down glide (480 -> 135 Hz) into velvety muted thud
    f_down = 135.0 + 345.0 * np.exp(-t / 0.095)
    ph = TWO_PI * np.cumsum(f_down) / SR
    env = env_ad(n, 0.008, 0.16, curve=1.3)
    glide_l = (np.sin(ph) + 0.20 * np.sin(2.0 * ph)) * env
    glide_r = (np.sin(ph * cents_ratio(4.0)) + 0.20 * np.sin(2.0 * ph * cents_ratio(-4.0))) * env
    mix_into(buf, np.vstack([glide_l, glide_r]), 0.0, gain=0.68)

    thud = sub_808_impact(0.22, f_start=98.0, f_end=58.0, pitch_decay_s=0.04, amp_decay_s=0.10, drive=1.1, click_gain=0.04, rng=rng)
    mix_into(buf, thud, 0.05, gain=0.52)

    buf = fft_filter_stereo(buf, lo_hz=35.0, hi_hz=920.0, order=2)
    buf = schroeder_reverb(buf, rt60_s=0.16, wet=0.16, damping_hz=1600.0)
    return master_bus(buf, fade_in_ms=1.5, fade_out_ms=22.0)


# ---------------------------------------------------------------------------
# Manifest of All 54 Studio WAV Assets
# ---------------------------------------------------------------------------

RECIPES: List[Tuple[str, Callable[[], np.ndarray]]] = [
    # common (5)
    ("common/click.wav", sfx_common_click),
    ("common/win.wav", sfx_common_win),
    ("common/lose.wav", sfx_common_lose),
    ("common/cashout.wav", sfx_common_cashout),
    ("common/reveal.wav", sfx_common_reveal),
    # slots existing (13)
    ("slots/spinStart.wav", sfx_slot_spin_start),
    ("slots/reelTick.wav", sfx_slot_reel_tick),
    ("slots/reelStop.wav", sfx_slot_reel_stop),
    ("slots/anticipation.wav", sfx_slot_anticipation),
    ("slots/cascadeStep.wav", sfx_slot_cascade_step),
    ("slots/scatter.wav", sfx_slot_scatter),
    ("slots/wantedSlam.wav", sfx_slot_wanted_slam),
    ("slots/winLine.wav", sfx_slot_win_line),
    ("slots/moneyCollect.wav", sfx_slot_money_collect),
    ("slots/stickyLock.wav", sfx_slot_sticky_lock),
    ("slots/mysteryReveal.wav", sfx_slot_mystery_reveal),
    ("slots/holdFill.wav", sfx_slot_hold_fill),
    ("slots/wheelLand.wav", sfx_slot_wheel_land),
    # slots new bespoke (11)
    ("slots/thunderStrike.wav", sfx_slot_thunder_strike),
    ("slots/katanaSlash.wav", sfx_slot_katana_slash),
    ("slots/duelShot.wav", sfx_slot_duel_shot),
    ("slots/nudgeStep.wav", sfx_slot_nudge_step),
    ("slots/bookFlip.wav", sfx_slot_book_flip),
    ("slots/orbFly.wav", sfx_slot_orb_fly),
    ("slots/meterCharge.wav", sfx_slot_meter_charge),
    ("slots/coinShower.wav", sfx_slot_coin_shower),
    ("slots/jackpotFanfare.wav", sfx_slot_jackpot_fanfare),
    ("slots/bonusIntro.wav", sfx_slot_bonus_intro),
    ("slots/spotDouble.wav", sfx_slot_spot_double),
    # plinko (2)
    ("plinko/peg.wav", sfx_plinko_peg),
    ("plinko/bucket.wav", sfx_plinko_bucket),
    # mines (1)
    ("mines/reveal.wav", sfx_mines_reveal),
    # crash (2)
    ("crash/tick.wav", sfx_crash_tick),
    ("crash/cashout.wav", sfx_crash_cashout),
    # dice (2)
    ("dice/roll.wav", sfx_dice_roll),
    ("dice/land.wav", sfx_dice_land),
    # cases existing (13)
    ("cases/tick.wav", sfx_cases_tick),
    ("cases/open.wav", sfx_cases_open),
    ("cases/reveal.wav", sfx_cases_reveal),
    ("cases/land.wav", sfx_cases_land),
    ("cases/win.wav", sfx_cases_win),
    ("cases/lose.wav", sfx_cases_lose),
    ("cases/rare.wav", sfx_cases_rare),
    ("cases/knife.wav", sfx_cases_knife),
    ("cases/gloves.wav", sfx_cases_gloves),
    ("cases/stattrak.wav", sfx_cases_stattrak),
    ("cases/souvenir.wav", sfx_cases_souvenir),
    ("cases/lid.wav", sfx_cases_lid),
    ("cases/multispin.wav", sfx_cases_multispin),
    # cases new bespoke (5)
    ("cases/c4Beep.wav", sfx_cases_c4_beep),
    ("cases/c4Boom.wav", sfx_cases_c4_boom),
    ("cases/upgraderTick.wav", sfx_cases_upgrader_tick),
    ("cases/upgraderHit.wav", sfx_cases_upgrader_hit),
    ("cases/upgraderMiss.wav", sfx_cases_upgrader_miss),
]


def main() -> None:
    dir_bytes: Dict[str, int] = {}
    total_bytes = 0
    print(f"Remastering {len(RECIPES)} studio SFX WAVs (44.1 kHz, 16-bit Stereo PCM)...")
    for rel_path, fn in RECIPES:
        out_path = AUDIO_ROOT / rel_path
        stereo = fn()
        rms_db, peak_db, size = write_wav_stereo(out_path, stereo)
        folder = rel_path.split("/")[0]
        dir_bytes[folder] = dir_bytes.get(folder, 0) + size
        total_bytes += size
        if rms_db < -60.0:
            raise RuntimeError(f"Generated WAV has near-zero RMS: {rel_path} ({rms_db:.1f} dB)")
        print(f"  [OK] {rel_path:<28} {size/1024:6.1f} KB | RMS {rms_db:6.1f} dB | Peak {peak_db:5.1f} dBFS")

    print("\nDirectory Totals:")
    for folder, b in sorted(dir_bytes.items()):
        print(f"  public/audio/{folder:<8}: {b/1024:7.1f} KB ({b / (1024*1024):.2f} MB)")
    print(f"Grand Total ({len(RECIPES)} WAVs): {total_bytes/1024:.1f} KB ({total_bytes / (1024*1024):.2f} MB)")


if __name__ == "__main__":
    main()
