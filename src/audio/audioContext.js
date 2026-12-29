// Lazy WebAudio context shared across all games. (Option 3 unification)
//
// Single AudioContext for the whole app. Three gain buses hang off the
// master gain so the global mute still governs everything:
//
//   master ── destination
//     ├── bgm   (looping background music, via useBgm)
//     └── sfx   (one-shot effects, via useSfx + AudioProvider.play)
//
// Mute model (per the product spec):
//   - master mute  -> the global toolbar/header toggle. Default: ON (audible).
//   - bgm mute     -> background music. Default: MUTED.
//   - sfx mute     -> effects. Default: ON (audible).
//
// Each bus also has an independent volume that persists to localStorage.
// BGM volume defaults low so music sits under the effects when enabled.
//
// Audio format target: 16-bit PCM mono .wav 44.1 kHz, but decodeAudioData
// handles wav/ogg/mp3 transparently.

import { writeJson, writeRaw } from '../utils/storage'

let ctx = null
let masterGain = null
let bgmGain = null
let sfxGain = null

let masterMuted = false
let bgmMuted = true
let sfxMuted = false

let unlockingPromise = null
let masterVolume = 1
let bgmVolume = 0.3
let sfxVolume = 0.7

// Procedural SFX are intentionally generated at playback time. The manifest
// still exposes the historical /audio paths so existing game contracts and
// preload code remain stable, while playSample routes those roles through this
// WebAudio instrument bank before attempting a network fetch.
const PROCEDURAL_EVENT_BY_PATH = [
    ['/mines/gem', 'gem'],
    ['/mines/mine', 'mine'],
    ['/crash/bust', 'bust'],
    ['reelstop', 'reelStop'],
    ['reel-stop', 'reelStop'],
    ['mechanicalstop', 'reelStop'],
    ['spinstart', 'spin'],
    ['/spin.', 'spin'],
    ['anticipation', 'anticipation'],
    ['nearmiss', 'nearMiss'],
    ['scatter', 'bonusTrigger'],
    ['bonus', 'bonusTrigger'],
    ['rare', 'bonusTrigger'],
    ['knife', 'bonusTrigger'],
    ['gloves', 'bonusTrigger'],
    ['stattrak', 'bonusTrigger'],
    ['souvenir', 'bonusTrigger'],
    ['multispin', 'spin'],
    ['cashout', 'win'],
    ['moneycollect', 'win'],
    ['coinclink', 'win'],
    ['collect', 'win'],
    ['land', 'reelStop'],
    ['wheelland', 'reelStop'],
    ['holdfill', 'tick'],
    ['stickylock', 'tick'],
    ['mysteryreveal', 'card'],
    ['wantedslam', 'reelStop'],
    ['duelclash', 'reelStop'],
    ['cascadestep', 'tick'],
    ['bigwin', 'bigWin'],
    ['winline', 'win'],
    ['win.wav', 'win'],
    ['jingles_', 'win'],
    ['lose', 'loss'],
    ['loss', 'loss'],
    ['bust', 'bust'],
    ['explode', 'bust'],
    ['mine', 'mine'],
    ['gem', 'gem'],
    ['dice', 'dice'],
    ['roll.wav', 'dice'],
    ['reveal', 'card'],
    ['card-', 'card'],
    ['/deal', 'card'],
    ['shuffle', 'card'],
    ['chip', 'chip'],
    ['click', 'bet'],
    ['tick', 'tick'],
]

const MUTE_STORAGE_KEY = 'gampo:audio:muted'
const BGM_MUTE_STORAGE_KEY = 'gampo:audio:bgmMuted'
const SFX_MUTE_STORAGE_KEY = 'gampo:audio:sfxMuted'
const VOLUME_STORAGE_KEY = 'gampo:audio:volumes'
export const AUDIO_RESUME_TIMEOUT_MS = 250

export function resumeWithTimeout(resumePromise, timeoutMs = AUDIO_RESUME_TIMEOUT_MS) {
    return Promise.race([
        resumePromise,
        new Promise(resolve => setTimeout(resolve, timeoutMs)),
    ])
}

function readBool(key, fallback) {
    try {
        const v = localStorage.getItem(key)
        if (v === null) return fallback
        return v === '1'
    } catch {
        return fallback
    }
}

function writeBool(key, value) {
    writeRaw(key, value ? '1' : '0')
}

function readVolumes() {
    try {
        const raw = localStorage.getItem(VOLUME_STORAGE_KEY)
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object') return null
        return {
            master: typeof parsed.master === 'number' ? parsed.master : 1,
            bgm: typeof parsed.bgm === 'number' ? parsed.bgm : 0.3,
            sfx: typeof parsed.sfx === 'number' ? parsed.sfx : 0.7,
        }
    } catch {
        return null
    }
}

function writeVolumes() {
    writeJson(VOLUME_STORAGE_KEY, { master: masterVolume, bgm: bgmVolume, sfx: sfxVolume })
}

if (typeof window !== 'undefined') {
    masterMuted = readBool(MUTE_STORAGE_KEY, false)
    bgmMuted = readBool(BGM_MUTE_STORAGE_KEY, true)
    sfxMuted = readBool(SFX_MUTE_STORAGE_KEY, false)
    const v = readVolumes()
    if (v) {
        masterVolume = v.master
        bgmVolume = v.bgm
        sfxVolume = v.sfx
    }
}

export function getAudioCtx() {
    return ctx
}

export function getMasterGain() {
    return masterGain
}

export function getBgmGain() {
    return bgmGain
}

export function getSfxGain() {
    return sfxGain
}

// ---- Change notification so every UI control (header, mixer, settings)
// stays in sync no matter which one toggled the state. ----
const listeners = new Set()

export function subscribeAudio(listener) {
    if (typeof listener !== 'function') return () => {}
    listeners.add(listener)
    return () => listeners.delete(listener)
}

function notify() {
    listeners.forEach(fn => {
        try { fn() } catch { /* ignore */ }
    })
}

// Re-apply every gain node from current mute+volume state.
function applyGains() {
    try {
        if (masterGain) masterGain.gain.value = masterMuted ? 0 : masterVolume
        if (bgmGain) bgmGain.gain.value = bgmMuted ? 0 : bgmVolume
        if (sfxGain) sfxGain.gain.value = sfxMuted ? 0 : sfxVolume
    } catch {
        // ignore
    }
}

// True when BGM should actually be audible (master on AND bgm on). Used by
// useBgm to gate playback at start time, not just via gain.
export function isBgmAudible() {
    return !masterMuted && !bgmMuted
}

// ---- Master mute (the global toggle) ----
export function isMuted() {
    return masterMuted
}

export function setMuted(value) {
    masterMuted = !!value
    writeBool(MUTE_STORAGE_KEY, masterMuted)
    applyGains()
    notify()
}

// ---- Per-bus mute ----
export function isBgmMuted() {
    return bgmMuted
}

export function setBgmMuted(value) {
    bgmMuted = !!value
    writeBool(BGM_MUTE_STORAGE_KEY, bgmMuted)
    applyGains()
    notify()
}

export function isSfxMuted() {
    return sfxMuted
}

export function setSfxMuted(value) {
    sfxMuted = !!value
    writeBool(SFX_MUTE_STORAGE_KEY, sfxMuted)
    applyGains()
    notify()
}

export function getVolumes() {
    return { master: masterVolume, bgm: bgmVolume, sfx: sfxVolume }
}

export function setVolume(bus, value) {
    const v = Math.max(0, Math.min(1, Number(value) || 0))
    if (bus === 'master') {
        masterVolume = v
    } else if (bus === 'bgm') {
        bgmVolume = v
    } else if (bus === 'sfx') {
        sfxVolume = v
    }
    applyGains()
    writeVolumes()
    notify()
}

function clamp(value, min = 0, max = 1) {
    return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min))
}

function destinationFor(c) {
    return getSfxGain() || getMasterGain() || c.destination
}

function scheduleEnvelope(gain, now, attack, hold, release, peak = 1) {
    const attackEnd = now + Math.max(0.001, attack)
    const holdEnd = attackEnd + Math.max(0, hold)
    const releaseEnd = holdEnd + Math.max(0.01, release)
    gain.gain.cancelScheduledValues(now)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak), attackEnd)
    gain.gain.setValueAtTime(Math.max(0.0001, peak), holdEnd)
    gain.gain.exponentialRampToValueAtTime(0.0001, releaseEnd)
    return releaseEnd
}

function toneOscillator(c, destination, {
    frequency,
    type = 'sine',
    start,
    attack = 0.004,
    hold = 0.01,
    release = 0.12,
    volume = 0.25,
    detune = 0,
    filter,
} = {}) {
    const oscillator = c.createOscillator()
    const gain = c.createGain()
    oscillator.type = type
    oscillator.frequency.setValueAtTime(frequency, start)
    if (detune) oscillator.detune.setValueAtTime(detune, start)
    let output = gain
    if (filter) {
        const node = c.createBiquadFilter()
        node.type = filter.type || 'lowpass'
        node.frequency.setValueAtTime(filter.frequency || 1800, start)
        node.Q.setValueAtTime(filter.Q || 0.7, start)
        oscillator.connect(node)
        node.connect(gain)
    } else {
        oscillator.connect(gain)
    }
    output.connect(destination)
    const end = scheduleEnvelope(gain, start, attack, hold, release, volume)
    oscillator.start(start)
    oscillator.stop(end + 0.02)
    return end
}

let noiseBuffer = null
function getNoiseBuffer(c) {
    if (noiseBuffer && noiseBuffer.sampleRate === c.sampleRate) return noiseBuffer
    const length = Math.max(1, Math.floor(c.sampleRate * 0.24))
    noiseBuffer = c.createBuffer(1, length, c.sampleRate)
    const data = noiseBuffer.getChannelData(0)
    for (let i = 0; i < data.length; i += 1) {
        // A gentle tilt keeps white-noise snaps crisp without sounding harsh.
        data[i] = (Math.random() * 2 - 1) * (1 - i / data.length * 0.15)
    }
    return noiseBuffer
}

function noiseBurst(c, destination, {
    start,
    attack = 0.001,
    hold = 0.008,
    release = 0.08,
    volume = 0.2,
    type = 'highpass',
    frequency = 1800,
    Q = 0.7,
} = {}) {
    const source = c.createBufferSource()
    const filter = c.createBiquadFilter()
    const gain = c.createGain()
    source.buffer = getNoiseBuffer(c)
    filter.type = type
    filter.frequency.setValueAtTime(frequency, start)
    filter.Q.setValueAtTime(Q, start)
    source.connect(filter)
    filter.connect(gain)
    gain.connect(destination)
    const end = scheduleEnvelope(gain, start, attack, hold, release, volume)
    source.start(start)
    source.stop(end + 0.02)
    return end
}

function playProceduralEvent(event, volume = 1) {
    const c = ctx
    if (!c || !masterGain || !sfxGain || masterMuted || sfxMuted) return false
    const destination = destinationFor(c)
    const now = c.currentTime + 0.002
    const level = clamp(volume, 0, 1)

    try {
        switch (event) {
            case 'bet':
            case 'chip':
                // Warm ceramic tap, with a quiet overtone for tactile weight.
                toneOscillator(c, destination, { frequency: 860, type: 'triangle', start: now, attack: 0.001, hold: 0.006, release: 0.065, volume: 0.2 * level })
                toneOscillator(c, destination, { frequency: 1720, type: 'sine', start: now + 0.001, attack: 0.001, hold: 0.004, release: 0.045, volume: 0.06 * level })
                noiseBurst(c, destination, { start: now, attack: 0.001, hold: 0.004, release: 0.025, volume: 0.07 * level, type: 'bandpass', frequency: 2400, Q: 1.2 })
                return true
            case 'card':
            case 'deal':
            case 'flip':
                // Filtered paper snap with a short low body.
                noiseBurst(c, destination, { start: now, attack: 0.001, hold: 0.012, release: 0.07, volume: 0.22 * level, type: 'highpass', frequency: 2400, Q: 0.65 })
                toneOscillator(c, destination, { frequency: 180, type: 'triangle', start: now, attack: 0.001, hold: 0.008, release: 0.07, volume: 0.055 * level, filter: { type: 'lowpass', frequency: 900 } })
                return true
            case 'spin':
            case 'reelTick':
            case 'tick':
                toneOscillator(c, destination, { frequency: event === 'spin' ? 240 : 420, type: 'square', start: now, attack: 0.001, hold: 0.006, release: 0.035, volume: 0.11 * level, filter: { type: 'lowpass', frequency: 1500, Q: 0.9 } })
                noiseBurst(c, destination, { start: now, attack: 0.001, hold: 0.003, release: 0.025, volume: 0.045 * level, type: 'bandpass', frequency: 1600, Q: 2 })
                return true
            case 'reelStop':
                toneOscillator(c, destination, { frequency: 92, type: 'sine', start: now, attack: 0.002, hold: 0.025, release: 0.24, volume: 0.34 * level, filter: { type: 'lowpass', frequency: 400, Q: 0.8 } })
                toneOscillator(c, destination, { frequency: 184, type: 'triangle', start: now, attack: 0.001, hold: 0.012, release: 0.15, volume: 0.08 * level, filter: { type: 'lowpass', frequency: 800 } })
                noiseBurst(c, destination, { start: now, attack: 0.001, hold: 0.012, release: 0.11, volume: 0.12 * level, type: 'lowpass', frequency: 850, Q: 0.8 })
                return true
            case 'anticipation':
            case 'nearMiss':
                // Rising electric chime to signal a near hit without a harsh siren.
                toneOscillator(c, destination, { frequency: 520, type: 'sine', start: now, attack: 0.01, hold: 0.12, release: 0.16, volume: 0.12 * level })
                toneOscillator(c, destination, { frequency: 780, type: 'sine', start: now + 0.11, attack: 0.01, hold: 0.13, release: 0.18, volume: 0.11 * level })
                toneOscillator(c, destination, { frequency: 1170, type: 'triangle', start: now + 0.22, attack: 0.01, hold: 0.15, release: 0.24, volume: 0.09 * level })
                return true
            case 'win':
            case 'bigWin':
            case 'bonusTrigger': {
                const notes = event === 'bigWin' ? [523, 659, 784, 1047, 1319] : event === 'bonusTrigger' ? [392, 494, 659, 988] : [659, 784, 988]
                notes.forEach((frequency, index) => {
                    toneOscillator(c, destination, { frequency, type: 'sine', start: now + index * 0.075, attack: 0.004, hold: 0.045, release: 0.21, volume: (event === 'bigWin' ? 0.16 : 0.12) * level })
                    toneOscillator(c, destination, { frequency: frequency * 2, type: 'triangle', start: now + index * 0.075, attack: 0.002, hold: 0.02, release: 0.12, volume: 0.035 * level })
                })
                return true
            }
            case 'dice': {
                // Three irregular wooden bounces, followed by a soft settle.
                ;[0, 0.055, 0.12].forEach((offset, index) => {
                    toneOscillator(c, destination, { frequency: 190 + index * 26, type: 'triangle', start: now + offset, attack: 0.001, hold: 0.008, release: 0.055, volume: (0.15 - index * 0.025) * level, filter: { type: 'lowpass', frequency: 1100 } })
                    noiseBurst(c, destination, { start: now + offset, attack: 0.001, hold: 0.004, release: 0.035, volume: 0.08 * level, type: 'bandpass', frequency: 1200, Q: 1.2 })
                })
                return true
            }
            case 'gem':
                toneOscillator(c, destination, { frequency: 1320, type: 'sine', start: now, attack: 0.002, hold: 0.04, release: 0.28, volume: 0.16 * level })
                toneOscillator(c, destination, { frequency: 1980, type: 'sine', start: now + 0.018, attack: 0.002, hold: 0.03, release: 0.24, volume: 0.08 * level })
                return true
            case 'mine':
            case 'bust':
            case 'loss':
                toneOscillator(c, destination, { frequency: event === 'mine' ? 72 : 58, type: 'sine', start: now, attack: 0.002, hold: 0.045, release: 0.35, volume: 0.36 * level, filter: { type: 'lowpass', frequency: 260, Q: 0.9 } })
                toneOscillator(c, destination, { frequency: 116, type: 'triangle', start: now + 0.008, attack: 0.001, hold: 0.025, release: 0.22, volume: 0.12 * level, filter: { type: 'lowpass', frequency: 480 } })
                noiseBurst(c, destination, { start: now, attack: 0.001, hold: 0.02, release: 0.18, volume: 0.12 * level, type: 'lowpass', frequency: 520, Q: 0.6 })
                return true
            default:
                return false
        }
    } catch (e) {
        console.warn('[audio] procedural SFX failed', event, e)
        return false
    }
}

function eventForUrl(url) {
    const path = String(url || '').toLowerCase()
    for (const [needle, event] of PROCEDURAL_EVENT_BY_PATH) {
        if (path.includes(needle)) return event
    }
    // Every local SFX manifest role is intentionally safe without an asset
    // fetch. Unknown local roles get a neutral ceramic tap until a semantic
    // role is added above. External URLs remain eligible for real samples.
    return path.startsWith('/audio/') ? 'bet' : null
}

// Public escape hatch for newer games that want a semantic sound without a
// manifest URL. Existing callers can continue using playSample unchanged.
export function playTone(event, { volume = 1, dedupeKey } = {}) {
    if (!event || masterMuted || sfxMuted) return false
    if (dedupeKey && !shouldFire(dedupeKey)) return false
    if (!ctx) {
        unlockAudio().then(() => playProceduralEvent(event, volume))
        return true
    }
    return playProceduralEvent(event, volume)
}

export async function unlockAudio() {
    if (ctx && ctx.state === 'running') return ctx
    if (unlockingPromise) return unlockingPromise
    unlockingPromise = (async () => {
        try {
            const Ctor = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext)
            if (!Ctor) return null
            if (!ctx) {
                ctx = new Ctor({ sampleRate: 44100 })
                masterGain = ctx.createGain()
                masterGain.connect(ctx.destination)
                bgmGain = ctx.createGain()
                bgmGain.connect(masterGain)
                sfxGain = ctx.createGain()
                sfxGain.connect(masterGain)
                applyGains()
            }
            if (ctx.state !== 'running') {
                await resumeWithTimeout(ctx.resume())
            }
            return ctx
        } catch (e) {
            console.warn('[audio] unlock failed', e)
            return null
        } finally {
            unlockingPromise = null
        }
    })()
    return unlockingPromise
}

let unlockListenersInstalled = false
function installUnlockListeners() {
    if (unlockListenersInstalled || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
    unlockListenersInstalled = true
    const unlockFromGesture = () => {
        unlockAudio()
        for (const event of ['pointerdown', 'keydown', 'touchstart']) {
            window.removeEventListener?.(event, unlockFromGesture, true)
        }
    }
    for (const event of ['pointerdown', 'keydown', 'touchstart']) {
        window.addEventListener(event, unlockFromGesture, { capture: true, once: true })
    }
}

installUnlockListeners()

// Decode an arrayBuffer through the shared context. Returns AudioBuffer
// or null when the context isn't available yet.
export async function decode(arrayBuffer) {
    const c = ctx || await unlockAudio()
    if (!c) return null
    return new Promise((resolve, reject) => {
        try {
            const maybe = c.decodeAudioData(arrayBuffer, buf => resolve(buf), err => reject(err))
            if (maybe && typeof maybe.then === 'function') {
                maybe.then(resolve, reject)
            }
        } catch (e) {
            reject(e)
        }
    })
}

// ---- Shared sample loader + one-shot player (used by useSfx and AudioProvider) ----
const bufferCache = new Map()

export async function loadBuffer(url) {
    if (!url) return null
    if (eventForUrl(url)) return null
    if (bufferCache.has(url)) return bufferCache.get(url)
    const promise = (async () => {
        try {
            const res = await fetch(url)
            if (!res.ok) return null
            const ab = await res.arrayBuffer()
            const buf = await decode(ab)
            return buf || null
        } catch (e) {
            console.warn('[audio] sample load failed', url, e)
            return null
        }
    })()
    bufferCache.set(url, promise)
    return promise
}

// De-dupe gate: collapse identical sounds fired within a short window so a
// single game event can't double-fire (e.g. synth + sample for the same win).
const lastFired = new Map()
const DEDUPE_MS = 60

export function shouldFire(key, windowMs = DEDUPE_MS) {
    const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()
    const prev = lastFired.get(key)
    if (prev !== undefined && (now - prev) < windowMs) return false
    lastFired.set(key, now)
    return true
}

// Play a one-shot sample on the SFX bus. Honors master + sfx mute.
export async function playSample(url, { volume = 1, dedupeKey } = {}) {
    if (!url) return false
    if (masterMuted || sfxMuted) return false
    if (dedupeKey && !shouldFire(dedupeKey)) return false
    // Auto per-URL dedupe: when a game fires the SAME sample twice in a very
    // short window (e.g. legacy playSound('click') + useSfx sfx.play('click')
    // now resolving to the same file after the 2026-06-11 migration), collapse
    // it to one playback. Explicit dedupeKey callers already gated above.
    if (!dedupeKey && !shouldFire(`url:${url}`, 40)) return false
    const proceduralEvent = eventForUrl(url)
    if (proceduralEvent) {
        await unlockAudio()
        return playProceduralEvent(proceduralEvent, volume)
    }
    await unlockAudio()
    const c = getAudioCtx()
    const dest = getSfxGain() || getMasterGain()
    if (!c || !dest) return false
    const buffer = await loadBuffer(url)
    if (!buffer) return false
    try {
        const source = c.createBufferSource()
        source.buffer = buffer
        const gain = c.createGain()
        gain.gain.value = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 1))
        source.connect(gain)
        gain.connect(dest)
        source.start(0)
        return true
    } catch (e) {
        console.warn('[audio] sample play failed', url, e)
        return false
    }
}
