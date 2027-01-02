#!/usr/bin/env python3
"""
GamPo Studio Foley & Acoustic Physical-Modeling DSP Remastering Pipeline.

Synthesizes 31 warm, organic, studio-mastered 32 kHz, 16-bit Stereo PCM WAV
sound effects across slots (24), common (5), and plinko (2) using pure Python +
NumPy + SciPy + stdlib wave (zero external APIs, deterministic seeds).

Acoustic & Mastering Chain:
- Physical-modeling modal wood/mahogany taps, silky pink-noise pneumatic
  whooshes, warm celesta/rosewood marimba harmonic bells, plucked crystal-harp
  chords, cushioned 110->55 Hz physical reel drum thuds, and velvet gold coins
- Zero raw square/sawtooth waves, zero high-index metallic FM clang, zero
  metallic comb-filter ringing (true sparse Velvet Noise studio room IR)
- Causal Butterworth DC-block (28 Hz) + warm studio air-silk low-pass +
  gentle 3.8 kHz presence de-harshing EQ + soft-knee analog mastering limiter
- Exact -3.0 dBFS peak ceiling, smooth >= 2.0 ms raised-cosine fade-in,
  exponential/cosine tail fade-out, near-zero DC offset, subtle stereo width
"""

from __future__ import annotations

import math
import wave
from pathlib import Path
from typing import Callable, Dict, List, Tuple

import numpy as np
from scipy import signal

SR = 32000
TWO_PI = 2.0 * math.pi
PEAK_CEILING_DBFS = -3.0
PEAK_CEILING_LIN = 10.0 ** (PEAK_CEILING_DBFS / 20.0)  # ~0.70795

REPO_ROOT = Path(__file__).resolve().parent.parent
AUDIO_ROOT = REPO_ROOT / "public" / "audio"


# ---------------------------------------------------------------------------
# Core DSP & Acoustic Filter Primitives
# ---------------------------------------------------------------------------


def n_samples(duration_s: float) -> int:
    return max(96, int(round(duration_s * SR)))


def time_axis(n: int) -> np.ndarray:
    return np.arange(n, dtype=np.float64) / SR


def cents_ratio(cents: float) -> float:
    return 2.0 ** (cents / 1200.0)


def midi_hz(note: float) -> float:
    return 440.0 * (2.0 ** ((note - 69.0) / 12.0))


def env_ad(n: int, attack_s: float, decay_s: float, curve: float = 1.45) -> np.ndarray:
    """Smooth raised-cosine attack + exponential-power decay envelope."""
    t = time_axis(n)
    a = max(0.002, attack_s)
    d = max(0.002, decay_s)
    attack = np.where(t < a, 0.5 - 0.5 * np.cos(math.pi * np.clip(t / a, 0.0, 1.0)), 1.0)
    decay = np.exp(-((np.maximum(0.0, t - a * 0.45) / d) ** curve))
    return attack * decay


def env_exp(n: int, attack_s: float, tau_s: float) -> np.ndarray:
    """Smooth raised-cosine onset with velvety pure exponential decay."""
    t = time_axis(n)
    a = max(0.0018, attack_s)
    tau = max(0.0015, tau_s)
    attack = np.where(t < a, 0.5 - 0.5 * np.cos(math.pi * np.clip(t / a, 0.0, 1.0)), 1.0)
    decay = np.exp(-np.maximum(0.0, t - a * 0.35) / tau)
    return attack * decay


def sos_filter_mono(
    x: np.ndarray,
    lo_hz: float | None = None,
    hi_hz: float | None = None,
    order: int = 2,
) -> np.ndarray:
    """Causal Butterworth SOS filter (preserves crisp natural transients, zero pre-ring)."""
    nyq = SR * 0.5
    y = x.astype(np.float64, copy=True)
    if lo_hz is not None and 2.0 < lo_hz < nyq * 0.92:
        sos_hp = signal.butter(order, lo_hz / nyq, btype="highpass", output="sos")
        y = signal.sosfilt(sos_hp, y)
    if hi_hz is not None and 20.0 < hi_hz < nyq * 0.95:
        sos_lp = signal.butter(order, hi_hz / nyq, btype="lowpass", output="sos")
        y = signal.sosfilt(sos_lp, y)
    return y


def sos_filter_stereo(
    stereo: np.ndarray,
    lo_hz: float | None = None,
    hi_hz: float | None = None,
    order: int = 2,
) -> np.ndarray:
    return np.vstack(
        [
            sos_filter_mono(stereo[0], lo_hz=lo_hz, hi_hz=hi_hz, order=order),
            sos_filter_mono(stereo[1], lo_hz=lo_hz, hi_hz=hi_hz, order=order),
        ]
    )


def biquad_peaking_mono(x: np.ndarray, fc_hz: float, q: float, gain_db: float) -> np.ndarray:
    """Audio EQ Cookbook peaking bell filter for surgical warmth / de-harshing."""
    if abs(gain_db) < 0.05 or fc_hz <= 20.0 or fc_hz >= SR * 0.47:
        return x
    a_amp = 10.0 ** (gain_db / 40.0)
    w0 = TWO_PI * fc_hz / SR
    alpha = math.sin(w0) / (2.0 * max(0.25, q))
    cos_w0 = math.cos(w0)

    b0 = 1.0 + alpha * a_amp
    b1 = -2.0 * cos_w0
    b2 = 1.0 - alpha * a_amp
    a0 = 1.0 + alpha / a_amp
    a1 = -2.0 * cos_w0
    a2 = 1.0 - alpha / a_amp

    b = np.array([b0 / a0, b1 / a0, b2 / a0], dtype=np.float64)
    a = np.array([1.0, a1 / a0, a2 / a0], dtype=np.float64)
    return signal.lfilter(b, a, x)


def biquad_peaking_stereo(stereo: np.ndarray, fc_hz: float, q: float, gain_db: float) -> np.ndarray:
    return np.vstack(
        [
            biquad_peaking_mono(stereo[0], fc_hz, q, gain_db),
            biquad_peaking_mono(stereo[1], fc_hz, q, gain_db),
        ]
    )


def pink_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    """Warm -3 dB/octave acoustic pink noise (never harsh white fizz)."""
    white = rng.standard_normal(n + 256)
    # Paul Kellet 3-pole pinking filter coefficients (accurate across audio band)
    b = np.array([0.049922035, -0.095993537, 0.050612699, -0.004408786], dtype=np.float64)
    a = np.array([1.0, -2.494956002, 2.017265875, -0.522189400], dtype=np.float64)
    y = signal.lfilter(b, a, white)[256:]
    y -= np.mean(y)
    peak = float(np.max(np.abs(y))) + 1e-9
    return y / peak


def brown_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    """Deep -6 dB/octave warm atmospheric rumble noise."""
    white = rng.standard_normal(n + 256)
    y = signal.lfilter([0.04], [1.0, -0.96], white)[256:]
    y = sos_filter_mono(y, lo_hz=30.0, hi_hz=900.0, order=2)
    peak = float(np.max(np.abs(y))) + 1e-9
    return y / peak


def pan_mono(mono: np.ndarray, pan: float = 0.0) -> np.ndarray:
    """Constant-power stereo panner (-1.0 left .. +1.0 right)."""
    p = float(np.clip(pan, -1.0, 1.0))
    angle = (p + 1.0) * 0.25 * math.pi
    return np.vstack([mono * math.cos(angle), mono * math.sin(angle)])


def haas_widen(mono: np.ndarray, delay_ms: float = 0.45, pan: float = 0.0) -> np.ndarray:
    """Subtle studio acoustic width via tiny Haas micro-offset + soft L/R tilt."""
    n = mono.shape[-1]
    d = max(1, int(round(abs(delay_ms) * 0.001 * SR)))
    delayed = np.zeros(n, dtype=np.float64)
    if d < n:
        delayed[d:] = mono[:-d]
    # Gentle air damping on the delayed side so width feels natural and warm
    delayed = sos_filter_mono(delayed, hi_hz=7200.0, order=1)
    p = float(np.clip(pan, -1.0, 1.0))
    ang = (p + 1.0) * 0.25 * math.pi
    if delay_ms >= 0:
        left = mono * math.cos(ang)
        right = (0.72 * mono + 0.28 * delayed) * math.sin(ang)
    else:
        left = (0.72 * mono + 0.28 * delayed) * math.cos(ang)
        right = mono * math.sin(ang)
    return np.vstack([left, right])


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
            stereo = np.vstack(
                [stereo[0] * math.cos(angle) * 1.414, stereo[1] * math.sin(angle) * 1.414]
            )

    start_idx = max(0, int(round(start_s * SR)))
    total_n = canvas.shape[1]
    if start_idx >= total_n:
        return
    avail = min(stereo.shape[1], total_n - start_idx)
    canvas[:, start_idx : start_idx + avail] += stereo[:, :avail] * gain


def swept_pink_whoosh(
    n: int,
    f_start: float,
    f_end: float,
    q: float,
    rng: np.random.Generator,
    curve: float = 1.0,
    f_mid: float | None = None,
) -> np.ndarray:
    """Silky overlap-add resonant swept bandpass pink-noise air whoosh."""
    win_len = 384
    hop = 96
    pad = win_len
    raw = pink_noise(n + pad * 2, rng)
    out = np.zeros(n + pad * 2, dtype=np.float64)
    window = np.hanning(win_len)
    freqs = np.fft.rfftfreq(win_len, d=1.0 / SR)
    n_frames = max(1, (n + pad - win_len) // hop + 1)

    for idx in range(n_frames):
        pos = idx * hop
        frac = min(1.0, max(0.0, pos / max(1, n)))
        if f_mid is not None:
            if frac < 0.45:
                u = (frac / 0.45) ** curve
                fc = f_start * ((f_mid / max(30.0, f_start)) ** u)
            else:
                u = ((frac - 0.45) / 0.55) ** curve
                fc = f_mid * ((f_end / max(30.0, f_mid)) ** u)
        else:
            u = frac**curve
            fc = f_start * ((f_end / max(30.0, f_start)) ** u)
        bw = max(90.0, fc / max(0.45, q))
        seg = raw[pos : pos + win_len] * window
        spec = np.fft.rfft(seg)
        resp = np.exp(-0.5 * ((freqs - fc) / (bw * 0.58)) ** 2)
        resp[0] = 0.0
        filtered = np.fft.irfft(spec * resp, n=win_len) * window
        out[pos : pos + win_len] += filtered

    result = out[pad : pad + n]
    peak = float(np.max(np.abs(result))) + 1e-9
    return result / peak


# ---------------------------------------------------------------------------
# Acoustic Physical-Modeling Instruments & Studio Foley Primitives
# ---------------------------------------------------------------------------


def mahogany_wood_tap(
    duration_s: float,
    body_hz: float = 340.0,
    knock_hz: float = 1080.0,
    decay_s: float = 0.011,
    felt_gain: float = 0.34,
    rng: np.random.Generator | None = None,
    pan: float = 0.0,
) -> np.ndarray:
    """
    Physical modal model of a struck warm mahogany/rosewood mechanical block.
    Higher acoustic modes decay proportionally faster than the wooden cavity.
    """
    n = n_samples(duration_s)
    t = time_axis(n)
    local_rng = rng if rng is not None else np.random.default_rng(int(knock_hz * 10))

    # 3 damped acoustic wood modes with gentle organic frequency relaxation
    f1 = body_hz * (1.0 + 0.08 * np.exp(-t / 0.004))
    f2 = knock_hz * (1.0 + 0.06 * np.exp(-t / 0.003))
    f3 = knock_hz * 1.68

    m1 = np.sin(TWO_PI * np.cumsum(f1) / SR) * env_exp(n, 0.0018, decay_s * 1.25)
    m2 = np.sin(TWO_PI * np.cumsum(f2) / SR + 0.2) * env_exp(n, 0.0015, decay_s * 0.62)
    m3 = np.sin(TWO_PI * f3 * t + 0.5) * env_exp(n, 0.0015, decay_s * 0.28)
    wood = 0.52 * m1 + 0.62 * m2 + 0.16 * m3

    if felt_gain > 0.0:
        impulse = pink_noise(n, local_rng)
        impulse = sos_filter_mono(impulse, lo_hz=knock_hz * 0.55, hi_hz=min(4200.0, knock_hz * 2.4), order=2)
        impulse *= env_exp(n, 0.0015, max(0.0022, decay_s * 0.32))
        impulse /= float(np.max(np.abs(impulse))) + 1e-9
        wood += felt_gain * impulse

    wood = sos_filter_mono(wood, lo_hz=90.0, hi_hz=4400.0, order=2)
    wood /= float(np.max(np.abs(wood))) + 1e-9
    return haas_widen(wood, delay_ms=0.35, pan=pan)


def cushioned_thud(
    duration_s: float,
    f_start: float = 110.0,
    f_end: float = 55.0,
    pitch_tau: float = 0.024,
    amp_tau: float = 0.052,
    warmth_2nd: float = 0.14,
    latch_hz: float | None = 900.0,
    latch_gain: float = 0.26,
    rng: np.random.Generator | None = None,
) -> np.ndarray:
    """
    Luxury physical drum / cabinet cushioned thud (110Hz -> 55Hz) with subtle
    wooden-mechanical latch click. Warm, weighty, zero harsh clipping.
    """
    n = n_samples(duration_s)
    t = time_axis(n)
    freq = f_end + (f_start - f_end) * np.exp(-t / max(0.004, pitch_tau))
    phase = TWO_PI * np.cumsum(freq) / SR
    amp = env_exp(n, 0.002, amp_tau)

    body = np.sin(phase) * amp
    body += warmth_2nd * np.sin(2.0 * phase + 0.15) * env_exp(n, 0.0022, amp_tau * 0.52)
    # Ultra-gentle analog soft-knee glue
    body = np.tanh(body * 1.12) / math.tanh(1.12)
    stereo = np.vstack([body, body])

    if latch_hz is not None and latch_gain > 0.0:
        local_rng = rng if rng is not None else np.random.default_rng(int(latch_hz))
        latch = mahogany_wood_tap(
            min(duration_s, 0.055),
            body_hz=latch_hz * 0.36,
            knock_hz=latch_hz,
            decay_s=0.009,
            felt_gain=0.38,
            rng=local_rng,
            pan=0.04,
        )
        mix_into(stereo, latch, 0.001, gain=latch_gain)

    return stereo


def celesta_marimba_bell(
    duration_s: float,
    freq_hz: float,
    decay_s: float = 0.13,
    mallet_gain: float = 0.14,
    brightness: float = 1.0,
    detune_cents: float = 3.2,
    rng: np.random.Generator | None = None,
) -> np.ndarray:
    """
    Warm glassy rosewood marimba / celesta harmonic bell.
    Clean fundamental + gentle 2nd/3rd harmonics with velvety exponential decay.
    Transposes cleanly up 12 pentatonic steps with zero shrillness.
    """
    n = n_samples(duration_s)
    t = time_axis(n)
    e1 = env_exp(n, 0.0022, decay_s)
    e2 = env_exp(n, 0.0020, decay_s * 0.52)
    e3 = env_exp(n, 0.0018, decay_s * 0.28)
    e4 = env_exp(n, 0.0018, decay_s * 0.15)

    channels: List[np.ndarray] = []
    for sign, ph_off in ((-1.0, 0.0), (1.0, 0.05)):
        f = freq_hz * cents_ratio(sign * min(2.4, detune_cents))
        sig = np.sin(TWO_PI * f * t + ph_off) * e1
        if f * 2.0 < SR * 0.42:
            sig += (0.21 * brightness) * np.sin(TWO_PI * (f * 2.0) * t + ph_off) * e2
        if f * 3.0 < SR * 0.42:
            sig += (0.082 * brightness) * np.sin(TWO_PI * (f * 3.0) * t + 0.08) * e3
        if f * 4.0 < SR * 0.40:
            sig += (0.032 * brightness) * np.sin(TWO_PI * (f * 4.0) * t) * e4
        channels.append(sig)

    stereo = np.vstack(channels)

    if mallet_gain > 0.0:
        local_rng = rng if rng is not None else np.random.default_rng(int(freq_hz * 13))
        m_n = min(n, n_samples(0.025))
        knock = pink_noise(m_n, local_rng)
        knock = sos_filter_mono(knock, lo_hz=650.0, hi_hz=2600.0, order=2)
        knock *= env_exp(m_n, 0.0015, 0.0032)
        knock /= float(np.max(np.abs(knock))) + 1e-9
        mix_into(stereo, knock, 0.0, gain=mallet_gain)

    return stereo


def crystal_harp_voice(
    duration_s: float,
    freq_hz: float,
    decay_s: float = 0.24,
    detune_cents: float = 2.6,
) -> np.ndarray:
    """Lush plucked crystal-harp voice with natural 1/k^1.6 harmonic taper."""
    n = n_samples(duration_s)
    t = time_axis(n)
    channels: List[np.ndarray] = []
    for sign, ph_off in ((-1.0, 0.0), (1.0, 0.06)):
        f = freq_hz * cents_ratio(sign * min(2.8, detune_cents))
        sig = np.zeros(n, dtype=np.float64)
        for k, (amp, tau_mult) in enumerate(
            [(1.0, 1.0), (0.32, 0.64), (0.14, 0.38), (0.055, 0.22), (0.024, 0.14)],
            start=1,
        ):
            fk = f * k
            if fk < SR * 0.44:
                sig += amp * np.sin(TWO_PI * fk * t + ph_off) * env_exp(n, 0.0022, decay_s * tau_mult)
        channels.append(sig)
    return np.vstack(channels)


def velvet_coin(
    duration_s: float,
    base_hz: float = 1860.0,
    decay_s: float = 0.095,
    pan: float = 0.0,
) -> np.ndarray:
    """Warm glittering velvet gold/brass coin chime (rich, zero harshness)."""
    n = n_samples(duration_s)
    t = time_axis(n)
    partials = [
        (1.00, 1.00, 1.00),
        (1.498, 0.42, 0.72),
        (2.14, 0.24, 0.48),
        (2.96, 0.10, 0.28),
    ]
    sig = np.zeros(n, dtype=np.float64)
    for ratio, amp, d_mult in partials:
        f = base_hz * ratio
        if f < 7200.0:
            sig += amp * np.sin(TWO_PI * f * t + ratio * 0.7) * env_exp(n, 0.0018, decay_s * d_mult)
    # Warm lower brass body resonance
    body = np.sin(TWO_PI * (base_hz * 0.5) * t) * env_exp(n, 0.0018, decay_s * 0.35)
    sig = sig * 0.80 + body * 0.26
    sig = sos_filter_mono(sig, lo_hz=320.0, hi_hz=6400.0, order=2)
    sig /= float(np.max(np.abs(sig))) + 1e-9
    return haas_widen(sig, delay_ms=0.4, pan=pan)


def warm_shimmer_pad(
    duration_s: float,
    freqs: List[float],
    attack_s: float = 0.04,
    decay_s: float = 0.28,
    lp_hz: float = 2200.0,
    detune_cents: float = 4.5,
) -> np.ndarray:
    """Silky low-passed warm harmonic pad bed (zero buzz)."""
    n = n_samples(duration_s)
    t = time_axis(n)
    env = env_ad(n, attack_s, decay_s, curve=1.35)
    out = np.zeros((2, n), dtype=np.float64)
    n_notes = max(1, len(freqs))
    for idx, f in enumerate(freqs):
        pan = -0.34 + 0.68 * (idx / max(1, n_notes - 1)) if n_notes > 1 else 0.0
        for sign in (-1.0, 1.0):
            fd = f * cents_ratio(sign * detune_cents)
            v = (np.sin(TWO_PI * fd * t) + 0.14 * np.sin(TWO_PI * 2.0 * fd * t)) * env
            mix_into(out, v, 0.0, gain=0.5 / n_notes, pan=pan + sign * 0.12)
    return sos_filter_stereo(out, lo_hz=55.0, hi_hz=lp_hz, order=2)


# ---------------------------------------------------------------------------
# True Velvet-Noise Studio Room Reverb (Zero Metallic Comb Ringing)
# ---------------------------------------------------------------------------

_VELVET_IR_CACHE: Dict[Tuple[int, int], np.ndarray] = {}


def _build_velvet_ir(rt60_s: float, damp_hz: float) -> np.ndarray:
    """
    Synthesize a sparse Velvet Noise stereo wooden studio room impulse response.
    Velvet noise avoids periodic comb modes, delivering silky organic acoustics.
    """
    key = (int(round(rt60_s * 1000)), int(round(damp_hz)))
    if key in _VELVET_IR_CACHE:
        return _VELVET_IR_CACHE[key]

    ir_len = n_samples(max(0.11, min(0.36, rt60_s * 1.35)))
    ir = np.zeros((2, ir_len), dtype=np.float64)

    early_l = [(4.8, 0.34), (9.4, 0.24), (15.1, 0.16)]
    early_r = [(5.9, 0.32), (11.1, 0.22), (16.8, 0.15)]
    grid_samp = max(16, int(round(0.00085 * SR)))  # ~1176 pulses/sec sparse velvet density
    start_samp = int(round(0.008 * SR))

    for ch_idx, early in enumerate((early_l, early_r)):
        buf = np.zeros(ir_len, dtype=np.float64)
        for ms, g in early:
            pos = int(round(ms * 0.001 * SR))
            if pos < ir_len:
                buf[pos] += g

        rng = np.random.default_rng(9100 + ch_idx * 131 + key[0])
        for base in range(start_samp, ir_len - grid_samp, grid_samp):
            offset = int(rng.integers(0, grid_samp))
            pos = base + offset
            t_pos = pos / SR
            env = math.exp(-6.907755 * t_pos / max(0.05, rt60_s))
            sign = 1.0 if rng.random() >= 0.5 else -1.0
            buf[pos] += sign * env * 0.26

        # Warm wooden-room air absorption damping
        buf = sos_filter_mono(buf, lo_hz=120.0, hi_hz=damp_hz, order=2)
        rms = math.sqrt(float(np.mean(buf * buf)) + 1e-12)
        ir[ch_idx] = buf / (rms * 15.0)

    _VELVET_IR_CACHE[key] = ir
    return ir


def velvet_room_reverb(
    stereo: np.ndarray,
    rt60_s: float = 0.18,
    wet: float = 0.18,
    damp_hz: float = 4200.0,
) -> np.ndarray:
    """Apply silky studio wooden-room velvet reverb via FFT convolution."""
    if wet <= 0.0:
        return stereo
    ir = _build_velvet_ir(rt60_s, damp_hz)
    n = stereo.shape[1]
    nfft = 1 << (n + ir.shape[1] - 1).bit_length()
    out = np.empty_like(stereo)
    for ch in range(2):
        conv = np.fft.irfft(np.fft.rfft(stereo[ch], n=nfft) * np.fft.rfft(ir[ch], n=nfft), n=nfft)[:n]
        out[ch] = stereo[ch] * (1.0 - wet * 0.30) + conv * wet
    return out


# ---------------------------------------------------------------------------
# Warm Studio Master Bus:
# DC-Block -> Air-Silk Low-Pass -> Presence De-Harsh -> Soft-Knee Limiter
# -> <= -3.0 dBFS Ceiling -> Smooth >= 2.0ms Fade-In / Clean Tail Fade-Out
# ---------------------------------------------------------------------------


def master_bus(
    stereo: np.ndarray,
    target_dbfs: float = PEAK_CEILING_DBFS,
    air_lp_hz: float = 11200.0,
    deharsh_db: float = -1.6,
    fade_in_ms: float = 2.0,
    fade_out_ms: float = 14.0,
    drive: float = 1.12,
    max_stereo_width: float = 0.44,
) -> np.ndarray:
    """Studio Foley master chain: zero DC, silky highs, mono-safe stereo width, <= -3 dBFS."""
    # Enforce hard -3.0 dBFS ceiling
    capped_dbfs = min(PEAK_CEILING_DBFS, target_dbfs)
    peak_lin = 10.0 ** (capped_dbfs / 20.0)

    # 1. Causal DC-block (28 Hz) + warm studio air-silk low-pass
    sig = sos_filter_stereo(stereo, lo_hz=28.0, hi_hz=min(12000.0, air_lp_hz), order=2)

    # 2. Gentle presence de-harshing dip at 3.8 kHz so SFX never fatigue ears
    if abs(deharsh_db) > 0.05:
        sig = biquad_peaking_stereo(sig, fc_hz=3800.0, q=1.1, gain_db=deharsh_db)

    # 2b. Mono-compatible studio Mid/Side stereo width stabilizer
    mid = 0.5 * (sig[0] + sig[1])
    side = 0.5 * (sig[0] - sig[1])
    mid_rms = math.sqrt(float(np.mean(mid * mid)) + 1e-12)
    side_rms = math.sqrt(float(np.mean(side * side)) + 1e-12)
    if side_rms > max_stereo_width * mid_rms:
        side = side * ((max_stereo_width * mid_rms) / side_rms)
    sig = np.vstack([mid + side, mid - side])

    # 3. Remove residual DC mean before dynamic shaping
    sig = sig - np.mean(sig, axis=1, keepdims=True)

    pre_peak = float(np.max(np.abs(sig)))
    if pre_peak < 1e-9:
        return sig
    sig = sig / pre_peak

    # 4. Gentle soft-knee analog saturation / studio glue
    sig = np.tanh(sig * drive) / math.tanh(drive)

    # 5. Normalize cleanly to target ceiling (<= -3.0 dBFS)
    post_peak = float(np.max(np.abs(sig)))
    if post_peak > 1e-9:
        sig = sig * (peak_lin / post_peak)

    # 6. Click-free >= 2.0 ms raised-cosine fade-in & smooth tail fade-out
    n = sig.shape[1]
    safe_fi_ms = max(2.0, fade_in_ms)
    fi = min(n // 4, max(16, int(round(safe_fi_ms * 0.001 * SR))))
    fo = min(n // 2, max(24, int(round(fade_out_ms * 0.001 * SR))))
    edge_win = np.ones(n, dtype=np.float64)
    if fi > 0:
        edge_win[:fi] = 0.5 - 0.5 * np.cos(math.pi * np.linspace(0.0, 1.0, fi))
    if fo > 0:
        edge_win[n - fo :] *= 0.5 + 0.5 * np.cos(math.pi * np.linspace(0.0, 1.0, fo))
    sig *= edge_win

    # Exact zero-DC projection that preserves exact 0.0 start/end fade edges
    win_mean = float(np.mean(edge_win))
    if win_mean > 0.1:
        dc_vec = np.mean(sig, axis=1, keepdims=True)
        sig = sig - (dc_vec / win_mean) * edge_win

    # Final safety guard on ceiling
    final_peak = float(np.max(np.abs(sig)))
    if final_peak > PEAK_CEILING_LIN:
        sig *= PEAK_CEILING_LIN / final_peak

    return np.clip(sig, -PEAK_CEILING_LIN, PEAK_CEILING_LIN)


def write_wav_stereo(path: Path, stereo: np.ndarray) -> Tuple[float, float, float, float, int]:
    """Write 32 kHz 16-bit Stereo PCM WAV and return metrics."""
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

    mono = 0.5 * (stereo[0] + stereo[1])
    rms = math.sqrt(float(np.mean(stereo * stereo)) + 1e-12)
    peak = float(np.max(np.abs(stereo)) + 1e-12)
    dc = float(np.max(np.abs(np.mean(stereo, axis=1))))
    spec = np.abs(np.fft.rfft(mono))
    freqs = np.fft.rfftfreq(len(mono), d=1.0 / SR)
    centroid = float(np.sum(freqs * spec) / (np.sum(spec) + 1e-12))
    return (
        20.0 * math.log10(rms),
        20.0 * math.log10(peak),
        dc,
        centroid,
        path.stat().st_size,
    )


# ---------------------------------------------------------------------------
# 1. SLOTS STUDIO FOLEY SFX (24 WAVs)
# ---------------------------------------------------------------------------


def sfx_slot_spin_start() -> np.ndarray:
    """Silky pneumatic air-whoosh + warm low wooden latch click (slotStart / slotKick)."""
    rng = np.random.default_rng(1201)
    n = n_samples(0.19)
    buf = np.zeros((2, n), dtype=np.float64)

    # Warm low wooden latch engagement click
    latch = mahogany_wood_tap(0.065, body_hz=260.0, knock_hz=880.0, decay_s=0.011, felt_gain=0.32, rng=rng, pan=-0.06)
    mix_into(buf, latch, 0.0, gain=0.72)

    # Soft cushioned engage bump (102Hz -> 58Hz)
    bump = cushioned_thud(0.11, f_start=102.0, f_end=58.0, pitch_tau=0.022, amp_tau=0.042, latch_hz=None, rng=rng)
    mix_into(buf, bump, 0.0, gain=0.58)

    # Silky stereo pneumatic air-whoosh sweeping smoothly up then settling
    air_l = swept_pink_whoosh(n, 240.0, 680.0, q=1.7, rng=rng, curve=0.9, f_mid=1350.0) * env_ad(n, 0.016, 0.088)
    air_r = swept_pink_whoosh(n, 270.0, 740.0, q=1.7, rng=rng, curve=0.9, f_mid=1480.0) * env_ad(n, 0.020, 0.090)
    mix_into(buf, np.vstack([air_l, air_r]), 0.008, gain=0.58)

    buf = velvet_room_reverb(buf, rt60_s=0.14, wet=0.14, damp_hz=3600.0)
    return master_bus(buf, target_dbfs=-3.2, air_lp_hz=6200.0, fade_in_ms=2.0, fade_out_ms=16.0)


def sfx_slot_reel_tick() -> np.ndarray:
    """Soft velvet mechanical tick: short band-passed mahogany tap at ~1.1 kHz."""
    rng = np.random.default_rng(1202)
    n = n_samples(0.038)
    buf = np.zeros((2, n), dtype=np.float64)

    tap = mahogany_wood_tap(0.036, body_hz=360.0, knock_hz=1100.0, decay_s=0.0055, felt_gain=0.28, rng=rng, pan=0.02)
    mix_into(buf, tap, 0.0, gain=0.95)
    return master_bus(buf, target_dbfs=-5.0, air_lp_hz=3800.0, deharsh_db=-3.0, fade_in_ms=2.0, fade_out_ms=8.0, drive=1.06)


def sfx_slot_reel_stop() -> np.ndarray:
    """Rich low-mid cushioned thud (110->55Hz) + subtle crisp 900Hz mechanical latch click."""
    rng = np.random.default_rng(1203)
    n = n_samples(0.125)
    buf = np.zeros((2, n), dtype=np.float64)

    drum = cushioned_thud(
        0.12,
        f_start=110.0,
        f_end=55.0,
        pitch_tau=0.024,
        amp_tau=0.048,
        warmth_2nd=0.15,
        latch_hz=900.0,
        latch_gain=0.34,
        rng=rng,
    )
    mix_into(buf, drum, 0.0, gain=0.96)
    buf = velvet_room_reverb(buf, rt60_s=0.12, wet=0.11, damp_hz=3200.0)
    return master_bus(buf, target_dbfs=-3.2, air_lp_hz=4800.0, fade_in_ms=2.0, fade_out_ms=14.0)


def sfx_slot_wanted_slam() -> np.ndarray:
    """Tight heavy velvet-damped brake lock (85Hz punch + soft brass click)."""
    rng = np.random.default_rng(1204)
    n = n_samples(0.24)
    buf = np.zeros((2, n), dtype=np.float64)

    # Heavy cushioned brake thump centered around 85Hz weight -> 48Hz floor
    punch = cushioned_thud(
        0.22,
        f_start=118.0,
        f_end=50.0,
        pitch_tau=0.028,
        amp_tau=0.088,
        warmth_2nd=0.18,
        latch_hz=780.0,
        latch_gain=0.36,
        rng=rng,
    )
    mix_into(buf, punch, 0.0, gain=0.95)

    # Tight 85Hz velvet chest weight
    t = time_axis(n)
    chest = np.sin(TWO_PI * 85.0 * t) * env_exp(n, 0.0022, 0.068)
    mix_into(buf, np.vstack([chest, chest]), 0.0, gain=0.45)

    # Soft damped brass brake click
    brass = velvet_coin(0.09, base_hz=1560.0, decay_s=0.026, pan=0.14)
    mix_into(buf, brass, 0.003, gain=0.22)

    # Short air-brake puff
    air = swept_pink_whoosh(n_samples(0.09), 1100.0, 320.0, q=1.5, rng=rng) * env_exp(n_samples(0.09), 0.002, 0.022)
    mix_into(buf, haas_widen(air, 0.5, -0.10), 0.0, gain=0.26)

    buf = velvet_room_reverb(buf, rt60_s=0.17, wet=0.16, damp_hz=3400.0)
    return master_bus(buf, target_dbfs=-3.0, air_lp_hz=5400.0, fade_in_ms=2.0, fade_out_ms=18.0, drive=1.18)


def sfx_slot_cascade_step() -> np.ndarray:
    """Warm glassy marimba / celesta harmonic bell (clean fundamental + subtle 2nd/3rd)."""
    rng = np.random.default_rng(1205)
    n = n_samples(0.20)
    buf = np.zeros((2, n), dtype=np.float64)

    # Clean C5 (523.25Hz) — ascends smoothly through 12 pentatonic steps up to C6!
    bell = celesta_marimba_bell(
        0.19,
        midi_hz(72),
        decay_s=0.092,
        mallet_gain=0.13,
        brightness=0.85,
        detune_cents=3.0,
        rng=rng,
    )
    mix_into(buf, bell, 0.0, gain=0.92)
    buf = velvet_room_reverb(buf, rt60_s=0.16, wet=0.18, damp_hz=4800.0)
    return master_bus(buf, target_dbfs=-3.4, air_lp_hz=8800.0, deharsh_db=-1.6, fade_in_ms=2.0, fade_out_ms=16.0)


def sfx_slot_scatter() -> np.ndarray:
    """Lush resonant crystal-harp chord + warm sub-bass chest thump (climbs C5->E5->G5)."""
    rng = np.random.default_rng(1206)
    n = n_samples(0.42)
    buf = np.zeros((2, n), dtype=np.float64)

    # Warm chest thump anchor
    thump = cushioned_thud(0.24, f_start=96.0, f_end=48.0, pitch_tau=0.032, amp_tau=0.11, warmth_2nd=0.14, latch_hz=None, rng=rng)
    mix_into(buf, thump, 0.0, gain=0.58)

    # Lush open C5-G5-C6-D6 crystal-harp bloom (transposes musically with rate!)
    voicing = [(72, -0.26, 0.0, 0.68), (79, 0.08, 0.016, 0.56), (84, 0.28, 0.032, 0.44), (86, -0.10, 0.048, 0.30)]
    for note, pan, ts, g in voicing:
        v = crystal_harp_voice(0.38, midi_hz(note), decay_s=0.20, detune_cents=4.0)
        mix_into(buf, v, ts, gain=g, pan=pan)

    buf = velvet_room_reverb(buf, rt60_s=0.24, wet=0.25, damp_hz=5400.0)
    return master_bus(buf, target_dbfs=-3.0, air_lp_hz=9600.0, deharsh_db=-1.8, fade_in_ms=2.0, fade_out_ms=24.0)


def sfx_slot_anticipation() -> np.ndarray:
    """Cinematic smooth low heartbeat pulse (52Hz sub) + gentle rising warm shimmer pad (zero siren!)."""
    rng = np.random.default_rng(1207)
    n = n_samples(0.64)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)

    # Smooth 52Hz cinematic heartbeat double-pulses (lub-dub, lub-dub)
    beats = [(0.02, 58.0, 50.0, 0.64), (0.14, 54.0, 48.0, 0.46), (0.34, 60.0, 52.0, 0.78), (0.46, 56.0, 50.0, 0.56)]
    for ts, f0, f1, g in beats:
        hb = cushioned_thud(0.16, f_start=f0, f_end=f1, pitch_tau=0.028, amp_tau=0.068, warmth_2nd=0.10, latch_hz=None, rng=rng)
        mix_into(buf, hb, ts, gain=g)

    # Gentle rising warm harmonic shimmer pad (static Dsus2/add9 chord — NO siren pitch bend!)
    pad = warm_shimmer_pad(0.64, [midi_hz(50), midi_hz(57), midi_hz(62), midi_hz(64), midi_hz(69)], attack_s=0.14, decay_s=0.38, lp_hz=1500.0)
    # Smooth rising amplitude contour for suspense
    swell = np.clip(0.35 + 0.65 * (t / 0.56), 0.0, 1.0)
    mix_into(buf, pad * swell, 0.0, gain=0.62)

    # Silky pink air shimmer opening gently from 380Hz -> 1850Hz
    air_l = swept_pink_whoosh(n, 360.0, 1750.0, q=2.2, rng=rng, curve=1.2) * env_ad(n, 0.22, 0.30)
    air_r = swept_pink_whoosh(n, 410.0, 1920.0, q=2.2, rng=rng, curve=1.2) * env_ad(n, 0.24, 0.30)
    mix_into(buf, np.vstack([air_l, air_r]), 0.0, gain=0.28)

    buf = velvet_room_reverb(buf, rt60_s=0.24, wet=0.24, damp_hz=3800.0)
    return master_bus(buf, target_dbfs=-3.2, air_lp_hz=6800.0, fade_in_ms=4.0, fade_out_ms=28.0)


def sfx_slot_win_line() -> np.ndarray:
    """Crisp warm major-9th celesta arpeggio sparkle."""
    rng = np.random.default_rng(1208)
    n = n_samples(0.36)
    buf = np.zeros((2, n), dtype=np.float64)

    # Cmaj9 (C5, E5, G5, B5, D6) warm celesta arpeggio
    notes = [(72, -0.30, 0.54), (76, -0.14, 0.56), (79, 0.02, 0.60), (83, 0.16, 0.54), (86, 0.32, 0.52)]
    for i, (note, pan, g) in enumerate(notes):
        v = celesta_marimba_bell(0.28, midi_hz(note), decay_s=0.14, mallet_gain=0.08, brightness=0.9, detune_cents=3.5, rng=rng)
        mix_into(buf, v, i * 0.026, gain=g, pan=pan)

    buf = velvet_room_reverb(buf, rt60_s=0.20, wet=0.22, damp_hz=5400.0)
    return master_bus(buf, target_dbfs=-3.2, air_lp_hz=9600.0, deharsh_db=-1.6, fade_in_ms=2.0, fade_out_ms=20.0)


def sfx_slot_orb_fly() -> np.ndarray:
    """Silky magical energy orb whoosh with warm glass-harmonica glide & stereo Doppler pan."""
    rng = np.random.default_rng(1209)
    n = n_samples(0.32)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)

    pan_curve = np.linspace(-0.62, 0.62, n)
    ang = (pan_curve + 1.0) * 0.25 * math.pi

    # Smooth glass-harmonica glide (330Hz -> 660Hz, clean sine + soft 2nd)
    f_orb = 330.0 * (2.0 ** (t / 0.32 * 1.05))
    ph = TWO_PI * np.cumsum(f_orb) / SR
    orb_env = env_ad(n, 0.032, 0.14, curve=1.4)
    orb = (np.sin(ph) + 0.20 * np.sin(2.0 * ph)) * orb_env
    buf[0] += orb * np.cos(ang) * 0.56
    buf[1] += orb * np.sin(ang) * 0.56

    # Silky pink-noise Doppler air stream
    air = swept_pink_whoosh(n, 420.0, 2400.0, q=2.4, rng=rng, curve=0.95) * orb_env
    buf[0] += air * np.cos(ang) * 0.42
    buf[1] += air * np.sin(ang) * 0.42

    # Warm destination sparkle ping
    chime = celesta_marimba_bell(0.18, midi_hz(88), decay_s=0.085, mallet_gain=0.06, brightness=0.85, rng=rng)
    mix_into(buf, chime, 0.12, gain=0.44, pan=0.32)

    buf = velvet_room_reverb(buf, rt60_s=0.20, wet=0.22, damp_hz=5000.0)
    return master_bus(buf, target_dbfs=-3.3, air_lp_hz=8800.0, fade_in_ms=2.5, fade_out_ms=20.0)


def sfx_slot_spot_double() -> np.ndarray:
    """Warm crystal multiplier double-hop (G5 -> D6 -> G6) with silky harmonic sheen."""
    rng = np.random.default_rng(1210)
    n = n_samples(0.28)
    buf = np.zeros((2, n), dtype=np.float64)

    # Tactile pop onset + rising warm harmonic celesta triad
    tap = mahogany_wood_tap(0.04, body_hz=380.0, knock_hz=1020.0, decay_s=0.007, felt_gain=0.22, rng=rng)
    mix_into(buf, tap, 0.0, gain=0.34)

    steps = [(79, -0.22, 0.0, 0.56), (86, 0.06, 0.042, 0.64), (91, 0.26, 0.086, 0.58)]
    for note, pan, ts, g in steps:
        v = celesta_marimba_bell(0.20, midi_hz(note), decay_s=0.095, mallet_gain=0.07, brightness=0.82, rng=rng)
        mix_into(buf, v, ts, gain=g, pan=pan)

    buf = velvet_room_reverb(buf, rt60_s=0.18, wet=0.20, damp_hz=5000.0)
    return master_bus(buf, target_dbfs=-3.3, air_lp_hz=8200.0, deharsh_db=-2.2, fade_in_ms=2.0, fade_out_ms=16.0)


def sfx_slot_money_collect() -> np.ndarray:
    """Warm glittering velvet coin chime + celesta register confirmation."""
    rng = np.random.default_rng(1211)
    n = n_samples(0.34)
    buf = np.zeros((2, n), dtype=np.float64)

    for i, (hz, pan) in enumerate([(1640.0, -0.28), (1920.0, 0.04), (2240.0, 0.28)]):
        c = velvet_coin(0.16, base_hz=hz, decay_s=0.078, pan=pan)
        mix_into(buf, c, i * 0.038, gain=0.50)

    b1 = celesta_marimba_bell(0.22, midi_hz(84), decay_s=0.11, mallet_gain=0.06, brightness=0.85, rng=rng)
    b2 = celesta_marimba_bell(0.20, midi_hz(91), decay_s=0.10, mallet_gain=0.05, brightness=0.78, rng=rng)
    mix_into(buf, b1, 0.10, gain=0.56, pan=-0.12)
    mix_into(buf, b2, 0.132, gain=0.44, pan=0.16)

    buf = velvet_room_reverb(buf, rt60_s=0.19, wet=0.20, damp_hz=5200.0)
    return master_bus(buf, target_dbfs=-3.2, air_lp_hz=8000.0, deharsh_db=-2.4, fade_in_ms=2.0, fade_out_ms=18.0)


def sfx_slot_sticky_lock() -> np.ndarray:
    """Precision magnetic vault latch: warm cushioned seat + brass click + confirmation ping."""
    rng = np.random.default_rng(1212)
    n = n_samples(0.22)
    buf = np.zeros((2, n), dtype=np.float64)

    seat = cushioned_thud(0.14, f_start=106.0, f_end=58.0, pitch_tau=0.022, amp_tau=0.062, latch_hz=960.0, latch_gain=0.34, rng=rng)
    mix_into(buf, seat, 0.0, gain=0.76)

    brass = velvet_coin(0.10, base_hz=1520.0, decay_s=0.038, pan=-0.12)
    mix_into(buf, brass, 0.012, gain=0.34)

    ping = celesta_marimba_bell(0.17, midi_hz(81), decay_s=0.082, mallet_gain=0.08, brightness=0.82, rng=rng)
    mix_into(buf, ping, 0.028, gain=0.48, pan=0.12)

    buf = velvet_room_reverb(buf, rt60_s=0.16, wet=0.16, damp_hz=4400.0)
    return master_bus(buf, target_dbfs=-3.2, air_lp_hz=7200.0, fade_in_ms=2.0, fade_out_ms=14.0)


def sfx_slot_nudge_step() -> np.ndarray:
    """Smooth velvet hydraulic slide settling into a cushioned reel detent."""
    rng = np.random.default_rng(1213)
    n = n_samples(0.17)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)

    f_slide = 148.0 + 115.0 * (1.0 - np.exp(-t / 0.042))
    slide = np.sin(TWO_PI * np.cumsum(f_slide) / SR) * env_ad(n, 0.008, 0.055)
    mix_into(buf, haas_widen(slide, 0.4, -0.06), 0.0, gain=0.48)

    air = swept_pink_whoosh(n_samples(0.09), 340.0, 1150.0, q=1.8, rng=rng) * env_ad(n_samples(0.09), 0.010, 0.038)
    mix_into(buf, haas_widen(air, 0.4, 0.06), 0.0, gain=0.24)

    seat = cushioned_thud(0.11, f_start=104.0, f_end=58.0, pitch_tau=0.020, amp_tau=0.044, latch_hz=860.0, latch_gain=0.34, rng=rng)
    mix_into(buf, seat, 0.044, gain=0.84)

    buf = velvet_room_reverb(buf, rt60_s=0.13, wet=0.12, damp_hz=3600.0)
    return master_bus(buf, target_dbfs=-3.3, air_lp_hz=5600.0, fade_in_ms=2.0, fade_out_ms=12.0)


def sfx_slot_hold_fill() -> np.ndarray:
    """Warm energy cell lock-in: cushioned seat + ascending celesta fifth."""
    rng = np.random.default_rng(1214)
    n = n_samples(0.30)
    buf = np.zeros((2, n), dtype=np.float64)

    seat = cushioned_thud(0.16, f_start=102.0, f_end=56.0, pitch_tau=0.024, amp_tau=0.072, latch_hz=880.0, latch_gain=0.24, rng=rng)
    mix_into(buf, seat, 0.0, gain=0.62)

    b1 = celesta_marimba_bell(0.24, midi_hz(69), decay_s=0.12, mallet_gain=0.08, brightness=0.85, rng=rng)
    b2 = celesta_marimba_bell(0.24, midi_hz(76), decay_s=0.14, mallet_gain=0.08, brightness=0.90, rng=rng)
    mix_into(buf, b1, 0.014, gain=0.56, pan=-0.16)
    mix_into(buf, b2, 0.064, gain=0.64, pan=0.18)

    buf = velvet_room_reverb(buf, rt60_s=0.18, wet=0.20, damp_hz=5000.0)
    return master_bus(buf, target_dbfs=-3.2, air_lp_hz=8600.0, fade_in_ms=2.0, fade_out_ms=18.0)


def sfx_slot_book_flip() -> np.ndarray:
    """Organic parchment Foley page turn + soft leather binding settle + warm shimmer."""
    rng = np.random.default_rng(1215)
    n = n_samples(0.26)
    buf = np.zeros((2, n), dtype=np.float64)

    # Silky two-stage paper air-flutter (left -> right)
    p1 = swept_pink_whoosh(n_samples(0.14), 850.0, 2400.0, q=1.7, rng=rng, curve=0.75) * env_ad(n_samples(0.14), 0.014, 0.048)
    p2 = swept_pink_whoosh(n_samples(0.16), 2100.0, 720.0, q=1.8, rng=rng, curve=0.85) * env_ad(n_samples(0.16), 0.018, 0.056)
    mix_into(buf, haas_widen(p1, 0.45, -0.26), 0.0, gain=0.68)
    mix_into(buf, haas_widen(p2, -0.45, 0.26), 0.064, gain=0.62)

    # Soft leather cover settle thump
    thump = cushioned_thud(0.10, f_start=96.0, f_end=60.0, pitch_tau=0.020, amp_tau=0.040, latch_hz=None, rng=rng)
    mix_into(buf, thump, 0.125, gain=0.36)

    # Subtle magical page dust bell
    dust = crystal_harp_voice(0.18, midi_hz(86), decay_s=0.09, detune_cents=3.5)
    mix_into(buf, dust, 0.072, gain=0.22, pan=0.18)

    buf = velvet_room_reverb(buf, rt60_s=0.16, wet=0.16, damp_hz=4400.0)
    return master_bus(buf, target_dbfs=-3.4, air_lp_hz=6800.0, fade_in_ms=2.0, fade_out_ms=16.0)


def sfx_slot_mystery_reveal() -> np.ndarray:
    """Velvet shimmer unveil blooming into an ethereal crystal-harp chord."""
    rng = np.random.default_rng(1216)
    n = n_samples(0.38)
    buf = np.zeros((2, n), dtype=np.float64)

    sw_l = swept_pink_whoosh(n, 480.0, 2900.0, q=2.4, rng=rng, curve=1.15) * env_ad(n, 0.075, 0.14)
    sw_r = swept_pink_whoosh(n, 560.0, 3200.0, q=2.4, rng=rng, curve=1.15) * env_ad(n, 0.082, 0.14)
    mix_into(buf, np.vstack([sw_l, sw_r]), 0.0, gain=0.40)

    # Ethereal E-Lydian harp sparkle (E5, B5, D#6, F#6)
    for i, (note, pan) in enumerate([(76, -0.28), (83, -0.06), (87, 0.14), (90, 0.30)]):
        v = crystal_harp_voice(0.28, midi_hz(note), decay_s=0.15, detune_cents=4.2)
        mix_into(buf, v, 0.072 + i * 0.022, gain=0.52, pan=pan)

    buf = velvet_room_reverb(buf, rt60_s=0.23, wet=0.26, damp_hz=5400.0)
    return master_bus(buf, target_dbfs=-3.2, air_lp_hz=9200.0, deharsh_db=-1.8, fade_in_ms=2.5, fade_out_ms=22.0)


def sfx_slot_bonus_intro() -> np.ndarray:
    """Cinematic portal swell dropping into warm cinema sub + grand Dmaj9 harp/celesta bloom."""
    rng = np.random.default_rng(1217)
    n = n_samples(0.76)
    buf = np.zeros((2, n), dtype=np.float64)

    # Silky rising air portal swell (0 -> 0.22s)
    sw_n = n_samples(0.28)
    sw_l = swept_pink_whoosh(sw_n, 280.0, 2400.0, q=2.2, rng=rng, curve=1.2) * env_ad(sw_n, 0.17, 0.06)
    sw_r = swept_pink_whoosh(sw_n, 320.0, 2650.0, q=2.2, rng=rng, curve=1.2) * env_ad(sw_n, 0.18, 0.06)
    mix_into(buf, np.vstack([sw_l, sw_r]), 0.0, gain=0.46)

    # Deep cinema sub impact at 0.19s
    sub = cushioned_thud(0.46, f_start=112.0, f_end=46.0, pitch_tau=0.044, amp_tau=0.22, warmth_2nd=0.16, latch_hz=760.0, latch_gain=0.18, rng=rng)
    mix_into(buf, sub, 0.19, gain=0.84)

    # Grand Dmaj9 crystal-harp + celesta bloom
    for i, (note, pan) in enumerate([(74, -0.38), (81, -0.18), (86, 0.0), (90, 0.20), (93, 0.40)]):
        v = crystal_harp_voice(0.54, midi_hz(note), decay_s=0.28, detune_cents=4.5)
        mix_into(buf, v, 0.19 + i * 0.024, gain=0.50, pan=pan)

    pad = warm_shimmer_pad(0.56, [midi_hz(62), midi_hz(69), midi_hz(78), midi_hz(81)], attack_s=0.045, decay_s=0.30, lp_hz=2000.0)
    mix_into(buf, pad, 0.18, gain=0.44)

    buf = velvet_room_reverb(buf, rt60_s=0.26, wet=0.26, damp_hz=5200.0)
    return master_bus(buf, target_dbfs=-3.0, air_lp_hz=9600.0, deharsh_db=-1.8, fade_in_ms=3.0, fade_out_ms=32.0)


def sfx_slot_katana_slash() -> np.ndarray:
    """Silky stereo steel air-slice whoosh + warm singing tempered-steel harmonic ring."""
    rng = np.random.default_rng(1218)
    n = n_samples(0.32)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)

    # Silky stereo air-cut whoosh panning fast L -> R
    slice_l = swept_pink_whoosh(n, 2900.0, 480.0, q=2.1, rng=rng, curve=0.68) * env_ad(n, 0.008, 0.088)
    slice_r = swept_pink_whoosh(n, 3300.0, 560.0, q=2.1, rng=rng, curve=0.68) * env_ad(n, 0.011, 0.090)
    pan_sweep = np.linspace(-0.72, 0.72, n)
    ang = (pan_sweep + 1.0) * 0.25 * math.pi
    buf[0] += slice_l * np.cos(ang) * 0.86
    buf[1] += slice_r * np.sin(ang) * 0.86

    # Warm damped singing steel harmonics (1840Hz & 2890Hz — silky, NOT piercing 6.5kHz whistle!)
    ring_env = env_exp(n, 0.003, 0.105)
    steel_l = (
        np.sin(TWO_PI * 1840.0 * t) * 0.62
        + np.sin(TWO_PI * 2890.0 * t) * 0.28
        + np.sin(TWO_PI * 4120.0 * t) * 0.08 * env_exp(n, 0.003, 0.045)
    ) * ring_env
    steel_r = (
        np.sin(TWO_PI * 1848.0 * t + 0.35) * 0.62
        + np.sin(TWO_PI * 2902.0 * t + 0.20) * 0.28
        + np.sin(TWO_PI * 4140.0 * t) * 0.08 * env_exp(n, 0.003, 0.045)
    ) * ring_env
    mix_into(buf, np.vstack([steel_l, steel_r]), 0.014, gain=0.40)

    # Subtle hilt body air weight
    air_lo = cushioned_thud(0.11, f_start=140.0, f_end=72.0, pitch_tau=0.018, amp_tau=0.036, latch_hz=None, rng=rng)
    mix_into(buf, air_lo, 0.004, gain=0.26)

    buf = velvet_room_reverb(buf, rt60_s=0.18, wet=0.20, damp_hz=4400.0)
    return master_bus(buf, target_dbfs=-3.1, air_lp_hz=6800.0, deharsh_db=-2.8, fade_in_ms=2.0, fade_out_ms=18.0)


def sfx_slot_thunder_strike() -> np.ndarray:
    """Deep rolling cinema thunder with low-pass atmospheric air (no ear-sting fizz)."""
    rng = np.random.default_rng(1219)
    n = n_samples(0.56)
    buf = np.zeros((2, n), dtype=np.float64)

    # Tight warm atmospheric crack (650..3600 Hz softened snap)
    crack_n = n_samples(0.10)
    cl = sos_filter_mono(pink_noise(crack_n, rng), lo_hz=480.0, hi_hz=3600.0, order=2) * env_exp(crack_n, 0.002, 0.022)
    cr = sos_filter_mono(pink_noise(crack_n, rng), lo_hz=520.0, hi_hz=3800.0, order=2) * env_exp(crack_n, 0.002, 0.024)
    crack = np.vstack([cl, cr])
    crack /= float(np.max(np.abs(crack))) + 1e-9
    mix_into(buf, crack, 0.0, gain=0.68)

    # Deep cinema sub-wave impact
    sub = cushioned_thud(0.50, f_start=106.0, f_end=42.0, pitch_tau=0.058, amp_tau=0.24, warmth_2nd=0.16, latch_hz=None, rng=rng)
    mix_into(buf, sub, 0.004, gain=0.88)

    # Stereo-decorrelated rolling low-pass cinema thunder rumble
    r_l = sos_filter_mono(brown_noise(n, rng), lo_hz=36.0, hi_hz=260.0, order=2) * env_ad(n, 0.026, 0.27, curve=1.2)
    r_r = sos_filter_mono(brown_noise(n, rng), lo_hz=40.0, hi_hz=285.0, order=2) * env_ad(n, 0.034, 0.28, curve=1.2)
    # Second delayed distant thunder swell for cinematic rolling depth
    r2_l = sos_filter_mono(brown_noise(n, rng), lo_hz=38.0, hi_hz=210.0, order=2) * env_ad(n, 0.14, 0.24, curve=1.25)
    r2_r = sos_filter_mono(brown_noise(n, rng), lo_hz=42.0, hi_hz=225.0, order=2) * env_ad(n, 0.16, 0.25, curve=1.25)
    rumble = np.vstack([r_l + 0.55 * r2_l, r_r + 0.55 * r2_r])
    rumble /= float(np.max(np.abs(rumble))) + 1e-9
    mix_into(buf, rumble, 0.014, gain=0.82)

    buf = velvet_room_reverb(buf, rt60_s=0.26, wet=0.26, damp_hz=2600.0)
    return master_bus(buf, target_dbfs=-3.0, air_lp_hz=4800.0, deharsh_db=-3.0, fade_in_ms=2.0, fade_out_ms=30.0, drive=1.18)


def sfx_slot_duel_shot() -> np.ndarray:
    """Punchy cinema revolver snap: hammer click + chest punch + warm canyon tail."""
    rng = np.random.default_rng(1220)
    n = n_samples(0.34)
    buf = np.zeros((2, n), dtype=np.float64)

    # Crisp mechanical hammer / cylinder latch
    hammer = mahogany_wood_tap(0.035, body_hz=480.0, knock_hz=1380.0, decay_s=0.005, felt_gain=0.35, rng=rng)
    mix_into(buf, hammer, 0.0, gain=0.42)

    # Punchy cinema chest thump (142Hz -> 50Hz)
    punch = cushioned_thud(0.24, f_start=142.0, f_end=50.0, pitch_tau=0.025, amp_tau=0.10, warmth_2nd=0.20, latch_hz=None, rng=rng)
    mix_into(buf, punch, 0.002, gain=0.92)

    # Warm dry muzzle snap (band-passed pink noise — punchy, NOT harsh static)
    snap_n = n_samples(0.14)
    sl = sos_filter_mono(pink_noise(snap_n, rng), lo_hz=280.0, hi_hz=3600.0, order=2) * env_exp(snap_n, 0.002, 0.028)
    sr = sos_filter_mono(pink_noise(snap_n, rng), lo_hz=300.0, hi_hz=3800.0, order=2) * env_exp(snap_n, 0.002, 0.031)
    snap = np.vstack([sl, sr])
    snap /= float(np.max(np.abs(snap))) + 1e-9
    mix_into(buf, snap, 0.002, gain=0.72)

    # Warm canyon air tail
    tail = swept_pink_whoosh(n_samples(0.24), 1200.0, 320.0, q=1.5, rng=rng) * env_exp(n_samples(0.24), 0.010, 0.085)
    mix_into(buf, haas_widen(tail, 0.75, 0.16), 0.024, gain=0.32)

    buf = velvet_room_reverb(buf, rt60_s=0.22, wet=0.24, damp_hz=3400.0)
    return master_bus(buf, target_dbfs=-3.0, air_lp_hz=5600.0, deharsh_db=-2.6, fade_in_ms=2.0, fade_out_ms=22.0, drive=1.18)


def sfx_slot_wheel_land() -> np.ndarray:
    """Warm prize-wheel leather-flapper settle + celebratory celesta triad."""
    rng = np.random.default_rng(1221)
    n = n_samples(0.40)
    buf = np.zeros((2, n), dtype=np.float64)

    flap = mahogany_wood_tap(0.055, body_hz=320.0, knock_hz=860.0, decay_s=0.010, felt_gain=0.30, rng=rng)
    sub = cushioned_thud(0.18, f_start=104.0, f_end=58.0, pitch_tau=0.024, amp_tau=0.085, latch_hz=None, rng=rng)
    mix_into(buf, flap, 0.0, gain=0.52)
    mix_into(buf, sub, 0.014, gain=0.50)

    for i, (note, pan) in enumerate([(79, -0.26), (83, -0.06), (86, 0.12), (91, 0.28)]):
        v = celesta_marimba_bell(0.32, midi_hz(note), decay_s=0.16, mallet_gain=0.07, brightness=0.88, rng=rng)
        mix_into(buf, v, 0.018 + i * 0.024, gain=0.54, pan=pan)

    buf = velvet_room_reverb(buf, rt60_s=0.22, wet=0.22, damp_hz=5200.0)
    return master_bus(buf, target_dbfs=-3.1, air_lp_hz=9200.0, fade_in_ms=2.0, fade_out_ms=20.0)


def sfx_slot_meter_charge() -> np.ndarray:
    """Warm rising harmonic fifth swell resolving into a glassy celesta apex ping."""
    rng = np.random.default_rng(1222)
    n = n_samples(0.34)
    t = time_axis(n)
    buf = np.zeros((2, n), dtype=np.float64)

    f_root = 261.63 * (2.0 ** (t / 0.24 * 0.75))  # Smooth gentle rising fifth/sixth (not shrill)
    ph1 = TWO_PI * np.cumsum(f_root) / SR
    ph2 = TWO_PI * np.cumsum(f_root * 1.498) / SR
    env = env_ad(n, 0.032, 0.16, curve=1.35)
    sig_l = (np.sin(ph1) * 0.62 + np.sin(ph2) * 0.36) * env
    sig_r = (np.sin(ph1 * cents_ratio(4.0)) * 0.62 + np.sin(ph2 * cents_ratio(-4.0)) * 0.36) * env
    mix_into(buf, sos_filter_stereo(np.vstack([sig_l, sig_r]), lo_hz=120.0, hi_hz=2600.0, order=2), 0.0, gain=0.60)

    apex = celesta_marimba_bell(0.18, midi_hz(84), decay_s=0.095, mallet_gain=0.07, brightness=0.88, rng=rng)
    mix_into(buf, apex, 0.15, gain=0.64)

    buf = velvet_room_reverb(buf, rt60_s=0.19, wet=0.20, damp_hz=5000.0)
    return master_bus(buf, target_dbfs=-3.2, air_lp_hz=8600.0, fade_in_ms=2.5, fade_out_ms=18.0)


def sfx_slot_coin_shower() -> np.ndarray:
    """Luxurious stereo velvet gold coin cascade over warm major-9th celesta bed."""
    rng = np.random.default_rng(1223)
    n = n_samples(0.58)
    buf = np.zeros((2, n), dtype=np.float64)

    base_freqs = [1560, 1820, 2080, 1710, 2240, 1940, 2420, 1660, 2160, 2520]
    for i, hz in enumerate(base_freqs):
        start = i * 0.044 + float(rng.uniform(0.0, 0.010))
        pan = -0.58 + 1.16 * ((i * 3) % 9) / 8.0
        c = velvet_coin(0.18, base_hz=float(hz), decay_s=0.082, pan=pan)
        mix_into(buf, c, start, gain=0.36 + 0.08 * (i % 3 == 0))

    bed = warm_shimmer_pad(0.54, [midi_hz(67), midi_hz(74), midi_hz(79), midi_hz(83)], attack_s=0.04, decay_s=0.30, lp_hz=2400.0)
    mix_into(buf, bed, 0.02, gain=0.40)

    buf = velvet_room_reverb(buf, rt60_s=0.23, wet=0.22, damp_hz=5200.0)
    return master_bus(buf, target_dbfs=-3.2, air_lp_hz=7600.0, deharsh_db=-2.6, fade_in_ms=2.5, fade_out_ms=26.0)


def sfx_slot_jackpot_fanfare() -> np.ndarray:
    """Grand orchestral celesta + warm crystal-harp fanfare + deep timpani + velvet coins."""
    rng = np.random.default_rng(1224)
    n = n_samples(0.92)
    buf = np.zeros((2, n), dtype=np.float64)

    melody = [
        (0.00, 72, -0.32, 0.56),
        (0.068, 76, -0.18, 0.58),
        (0.136, 79, -0.04, 0.62),
        (0.208, 84, 0.12, 0.68),
        (0.285, 86, 0.24, 0.64),
        (0.365, 88, -0.12, 0.70),
        (0.445, 91, 0.0, 0.78),
    ]
    for ts, note, pan, g in melody:
        v = celesta_marimba_bell(0.48, midi_hz(note), decay_s=0.24, mallet_gain=0.07, brightness=0.90, detune_cents=4.0, rng=rng)
        mix_into(buf, v, ts, gain=g, pan=pan)

    # Grand finale harp chord at 0.445s
    for note, pan in [(72, -0.42), (76, -0.20), (79, 0.0), (84, 0.20), (88, 0.42)]:
        h = crystal_harp_voice(0.46, midi_hz(note), decay_s=0.26, detune_cents=4.5)
        mix_into(buf, h, 0.445, gain=0.40, pan=pan)

    # Warm orchestral timpani downbeats
    for ts, g in ((0.0, 0.56), (0.208, 0.50), (0.445, 0.74)):
        sub = cushioned_thud(0.30, f_start=106.0, f_end=52.0, pitch_tau=0.036, amp_tau=0.15, warmth_2nd=0.15, latch_hz=None, rng=rng)
        mix_into(buf, sub, ts, gain=g)

    # Velvet gold coin sparkles across finale
    for i, (hz, pan) in enumerate([(1840.0, -0.38), (2180.0, 0.34), (2420.0, -0.14), (1980.0, 0.40)]):
        mix_into(buf, velvet_coin(0.18, base_hz=hz, decay_s=0.09, pan=pan), 0.48 + i * 0.064, gain=0.24)

    buf = velvet_room_reverb(buf, rt60_s=0.26, wet=0.26, damp_hz=5400.0)
    return master_bus(buf, target_dbfs=-3.0, air_lp_hz=9600.0, deharsh_db=-1.8, fade_in_ms=2.0, fade_out_ms=36.0)


# ---------------------------------------------------------------------------
# 2. COMMON STUDIO FOLEY UI SFX (5 WAVs)
# ---------------------------------------------------------------------------


def sfx_common_click() -> np.ndarray:
    """Warm tactile wooden/glass UI tap (luxury hardware button feel)."""
    rng = np.random.default_rng(1101)
    n = n_samples(0.045)
    buf = np.zeros((2, n), dtype=np.float64)

    wood = mahogany_wood_tap(0.042, body_hz=420.0, knock_hz=1240.0, decay_s=0.0068, felt_gain=0.26, rng=rng, pan=0.0)
    glass = celesta_marimba_bell(0.040, 1480.0, decay_s=0.0055, mallet_gain=0.0, brightness=0.35, detune_cents=2.0, rng=rng)
    mix_into(buf, wood, 0.0, gain=0.86)
    mix_into(buf, glass, 0.0, gain=0.24)

    return master_bus(buf, target_dbfs=-4.2, air_lp_hz=4400.0, deharsh_db=-2.8, fade_in_ms=2.0, fade_out_ms=9.0, drive=1.06)


def sfx_common_win() -> np.ndarray:
    """Warm shimmering Cmaj9 celesta/harp win flourish."""
    rng = np.random.default_rng(1102)
    n = n_samples(0.46)
    buf = np.zeros((2, n), dtype=np.float64)

    notes = [72, 76, 79, 83, 86]
    pans = [-0.30, -0.14, 0.0, 0.16, 0.32]
    for i, (note, pan) in enumerate(zip(notes, pans)):
        v = celesta_marimba_bell(0.36, midi_hz(note), decay_s=0.18, mallet_gain=0.07, brightness=0.88, detune_cents=3.5, rng=rng)
        mix_into(buf, v, i * 0.028, gain=0.54 + i * 0.03, pan=pan)

    pad = warm_shimmer_pad(0.44, [midi_hz(60), midi_hz(67), midi_hz(76)], attack_s=0.032, decay_s=0.24, lp_hz=2100.0)
    mix_into(buf, pad, 0.018, gain=0.38)

    buf = velvet_room_reverb(buf, rt60_s=0.22, wet=0.24, damp_hz=5400.0)
    return master_bus(buf, target_dbfs=-3.1, air_lp_hz=9600.0, deharsh_db=-1.6, fade_in_ms=2.0, fade_out_ms=24.0)


def sfx_common_cashout() -> np.ndarray:
    """Warm satisfying velvet cashout chime: ascending celesta fifth + velvet gold coins."""
    rng = np.random.default_rng(1103)
    n = n_samples(0.44)
    buf = np.zeros((2, n), dtype=np.float64)

    sub = cushioned_thud(0.20, f_start=98.0, f_end=58.0, pitch_tau=0.026, amp_tau=0.095, latch_hz=None, rng=rng)
    mix_into(buf, sub, 0.0, gain=0.34)

    for i, (note, pan) in enumerate([(79, -0.20), (86, 0.04), (91, 0.24)]):
        v = celesta_marimba_bell(0.34, midi_hz(note), decay_s=0.16, mallet_gain=0.07, brightness=0.88, detune_cents=3.5, rng=rng)
        mix_into(buf, v, i * 0.046, gain=0.62, pan=pan)

    for i, (hz, pan) in enumerate([(1840.0, -0.24), (2220.0, 0.22)]):
        mix_into(buf, velvet_coin(0.16, base_hz=hz, decay_s=0.082, pan=pan), 0.08 + i * 0.048, gain=0.28)

    buf = velvet_room_reverb(buf, rt60_s=0.20, wet=0.22, damp_hz=5400.0)
    return master_bus(buf, target_dbfs=-3.1, air_lp_hz=8800.0, deharsh_db=-2.0, fade_in_ms=2.0, fade_out_ms=22.0)


def sfx_common_lose() -> np.ndarray:
    """Soft muted velvet cushion thud + gentle damped descending rosewood marimba dyad."""
    rng = np.random.default_rng(1104)
    n = n_samples(0.26)
    buf = np.zeros((2, n), dtype=np.float64)

    thud = cushioned_thud(0.20, f_start=96.0, f_end=56.0, pitch_tau=0.032, amp_tau=0.095, warmth_2nd=0.10, latch_hz=None, rng=rng)
    m1 = celesta_marimba_bell(0.16, midi_hz(52), decay_s=0.072, mallet_gain=0.08, brightness=0.45, rng=rng)
    m2 = celesta_marimba_bell(0.19, midi_hz(47), decay_s=0.095, mallet_gain=0.06, brightness=0.40, rng=rng)
    mix_into(buf, thud, 0.0, gain=0.72)
    mix_into(buf, m1, 0.0, gain=0.46, pan=-0.12)
    mix_into(buf, m2, 0.058, gain=0.48, pan=0.12)

    buf = sos_filter_stereo(buf, lo_hz=35.0, hi_hz=780.0, order=2)
    buf = velvet_room_reverb(buf, rt60_s=0.15, wet=0.14, damp_hz=1200.0)
    return master_bus(buf, target_dbfs=-3.6, air_lp_hz=1200.0, deharsh_db=0.0, fade_in_ms=2.5, fade_out_ms=22.0)


def sfx_common_reveal() -> np.ndarray:
    """Delicate silky air shimmer + warm glassy crystal-harp triad."""
    rng = np.random.default_rng(1105)
    n = n_samples(0.28)
    buf = np.zeros((2, n), dtype=np.float64)

    sw_l = swept_pink_whoosh(n, 900.0, 3400.0, q=2.5, rng=rng, curve=0.8) * env_ad(n, 0.025, 0.11)
    sw_r = swept_pink_whoosh(n, 1050.0, 3700.0, q=2.5, rng=rng, curve=0.8) * env_ad(n, 0.028, 0.11)
    mix_into(buf, np.vstack([sw_l, sw_r]), 0.0, gain=0.30)

    for i, (note, pan) in enumerate([(81, -0.22), (88, 0.06), (93, 0.24)]):
        v = crystal_harp_voice(0.24, midi_hz(note), decay_s=0.12, detune_cents=3.8)
        mix_into(buf, v, 0.014 + i * 0.022, gain=0.52, pan=pan)

    buf = velvet_room_reverb(buf, rt60_s=0.19, wet=0.22, damp_hz=5400.0)
    return master_bus(buf, target_dbfs=-3.3, air_lp_hz=8800.0, deharsh_db=-2.0, fade_in_ms=2.0, fade_out_ms=18.0)


# ---------------------------------------------------------------------------
# 3. PLINKO STUDIO FOLEY SFX (2 WAVs)
# ---------------------------------------------------------------------------


def sfx_plinko_peg() -> np.ndarray:
    """Soft wooden rosewood marimba plinko peg tap (G5 warm acoustic plink)."""
    rng = np.random.default_rng(1301)
    n = n_samples(0.065)
    buf = np.zeros((2, n), dtype=np.float64)

    bar = celesta_marimba_bell(0.062, midi_hz(79), decay_s=0.024, mallet_gain=0.18, brightness=0.55, detune_cents=2.5, rng=rng)
    wood = mahogany_wood_tap(0.040, body_hz=390.0, knock_hz=1120.0, decay_s=0.006, felt_gain=0.20, rng=rng)
    mix_into(buf, bar, 0.0, gain=0.84)
    mix_into(buf, wood, 0.0, gain=0.32)

    buf = velvet_room_reverb(buf, rt60_s=0.12, wet=0.11, damp_hz=4400.0)
    return master_bus(buf, target_dbfs=-4.0, air_lp_hz=6400.0, deharsh_db=-2.2, fade_in_ms=2.0, fade_out_ms=10.0)


def sfx_plinko_bucket() -> np.ndarray:
    """Warm felt-pocket cushion landing + bright warm celesta harmonic chime."""
    rng = np.random.default_rng(1302)
    n = n_samples(0.26)
    buf = np.zeros((2, n), dtype=np.float64)

    sub = cushioned_thud(0.13, f_start=98.0, f_end=58.0, pitch_tau=0.022, amp_tau=0.055, latch_hz=None, rng=rng)
    mix_into(buf, sub, 0.0, gain=0.48)

    for i, (note, pan) in enumerate([(72, -0.20), (79, 0.02), (84, 0.22)]):
        v = celesta_marimba_bell(0.22, midi_hz(note), decay_s=0.11, mallet_gain=0.07, brightness=0.86, rng=rng)
        mix_into(buf, v, i * 0.020, gain=0.56, pan=pan)

    buf = velvet_room_reverb(buf, rt60_s=0.18, wet=0.20, damp_hz=5200.0)
    return master_bus(buf, target_dbfs=-3.2, air_lp_hz=9000.0, fade_in_ms=2.0, fade_out_ms=16.0)


# ---------------------------------------------------------------------------
# Manifest of 31 Remastered Studio Foley WAV Assets (slots + common + plinko)
# ---------------------------------------------------------------------------

RECIPES: List[Tuple[str, Callable[[], np.ndarray]]] = [
    # slots (24)
    ("slots/spinStart.wav", sfx_slot_spin_start),
    ("slots/reelTick.wav", sfx_slot_reel_tick),
    ("slots/reelStop.wav", sfx_slot_reel_stop),
    ("slots/wantedSlam.wav", sfx_slot_wanted_slam),
    ("slots/cascadeStep.wav", sfx_slot_cascade_step),
    ("slots/scatter.wav", sfx_slot_scatter),
    ("slots/anticipation.wav", sfx_slot_anticipation),
    ("slots/winLine.wav", sfx_slot_win_line),
    ("slots/orbFly.wav", sfx_slot_orb_fly),
    ("slots/spotDouble.wav", sfx_slot_spot_double),
    ("slots/moneyCollect.wav", sfx_slot_money_collect),
    ("slots/stickyLock.wav", sfx_slot_sticky_lock),
    ("slots/nudgeStep.wav", sfx_slot_nudge_step),
    ("slots/holdFill.wav", sfx_slot_hold_fill),
    ("slots/bookFlip.wav", sfx_slot_book_flip),
    ("slots/mysteryReveal.wav", sfx_slot_mystery_reveal),
    ("slots/bonusIntro.wav", sfx_slot_bonus_intro),
    ("slots/katanaSlash.wav", sfx_slot_katana_slash),
    ("slots/thunderStrike.wav", sfx_slot_thunder_strike),
    ("slots/duelShot.wav", sfx_slot_duel_shot),
    ("slots/wheelLand.wav", sfx_slot_wheel_land),
    ("slots/meterCharge.wav", sfx_slot_meter_charge),
    ("slots/coinShower.wav", sfx_slot_coin_shower),
    ("slots/jackpotFanfare.wav", sfx_slot_jackpot_fanfare),
    # common (5)
    ("common/click.wav", sfx_common_click),
    ("common/win.wav", sfx_common_win),
    ("common/cashout.wav", sfx_common_cashout),
    ("common/lose.wav", sfx_common_lose),
    ("common/reveal.wav", sfx_common_reveal),
    # plinko (2)
    ("plinko/peg.wav", sfx_plinko_peg),
    ("plinko/bucket.wav", sfx_plinko_bucket),
]


def main() -> None:
    dir_bytes: Dict[str, int] = {}
    total_bytes = 0
    print(f"Remastering {len(RECIPES)} Studio Foley SFX WAVs ({SR} Hz, 16-bit Stereo PCM, <= {PEAK_CEILING_DBFS:.1f} dBFS)...")
    for rel_path, fn in RECIPES:
        out_path = AUDIO_ROOT / rel_path
        stereo = fn()
        rms_db, peak_db, dc, centroid, size = write_wav_stereo(out_path, stereo)
        folder = rel_path.split("/")[0]
        dir_bytes[folder] = dir_bytes.get(folder, 0) + size
        total_bytes += size
        if rms_db < -60.0:
            raise RuntimeError(f"Generated WAV has near-zero RMS: {rel_path} ({rms_db:.1f} dB)")
        if peak_db > PEAK_CEILING_DBFS + 0.05:
            raise RuntimeError(f"Generated WAV exceeds -3 dBFS ceiling: {rel_path} ({peak_db:.2f} dBFS)")
        if dc > 0.01:
            raise RuntimeError(f"Generated WAV has excessive DC offset: {rel_path} ({dc:.5f})")
        print(
            f"  [OK] {rel_path:<26} {size/1024:5.1f} KB | RMS {rms_db:5.1f} dB | "
            f"Peak {peak_db:5.1f} dBFS | DC {dc:.5f} | Cent {centroid:5.0f} Hz"
        )

    print("\nDirectory Totals:")
    for folder, b in sorted(dir_bytes.items()):
        print(f"  public/audio/{folder:<8}: {b/1024:7.1f} KB ({b / (1024*1024):.2f} MB)")
    print(f"Grand Total ({len(RECIPES)} WAVs): {total_bytes/1024:.1f} KB ({total_bytes / (1024*1024):.2f} MB)")


if __name__ == "__main__":
    main()
