import { Howl, Howler } from 'howler'
import { DEFAULT_BGM_VOLUME, walletStore } from './walletStore'

export type AudioEvent =
    | 'click'
    | 'chip'
    | 'deal'
    | 'flip'
    | 'spin'
    | 'tick'
    | 'win'
    | 'bigwin'
    | 'lose'
    | 'explode'
    | 'cashout'
    | 'drop'
    | 'minesReveal'
    | 'plinkoPeg'
    | 'plinkoBucket'
    | 'crashTick'
    | 'crashCashout'
    | 'diceRoll'
    | 'diceLand'
    | 'caseOpen'
    | 'caseTick'
    | 'caseRare'
    | 'caseKnife'
    | 'reelTick'
    | 'slotStart'
    | 'slotStop'
    | 'slotAnticipation'
    | 'slotCascade'
    | 'slotScatter'
    | 'slotSlam'
    | 'slotWinLine'
    | 'slotCollect'
    | 'slotStickyLock'
    | 'slotMystery'
    | 'slotHoldFill'
    | 'slotWheelLand'
    | 'slotThunder'
    | 'slotKatanaSlash'
    | 'slotDuelShot'
    | 'slotNudge'
    | 'slotBookFlip'
    | 'slotOrbFly'
    | 'slotMeterCharge'
    | 'slotCoinShower'
    | 'slotJackpot'
    | 'slotBonusIntro'
    | 'slotSpotDouble'
    | 'c4Beep'
    | 'c4Boom'
    | 'upgraderTick'
    | 'upgraderHit'
    | 'upgraderMiss'

export type PlaySoundOptions = {
    step?: number
    rate?: number
    volumeScale?: number
    pan?: number
}

export const AUDIO_MANIFEST: Record<AudioEvent, string> = {
    click: '/audio/common/click.wav',
    chip: '/audio/kenney/casino/chip-lay-1.ogg',
    deal: '/audio/kenney/casino/card-slide-1.ogg',
    flip: '/audio/kenney/casino/card-place-1.ogg',
    spin: '/audio/slots/spinStart.wav',
    tick: '/audio/crash/tick.wav',
    win: '/audio/common/win.wav',
    bigwin: '/audio/common/bigwin.ogg',
    lose: '/audio/common/lose.wav',
    explode: '/audio/cases/c4Boom.wav',
    cashout: '/audio/common/cashout.wav',
    drop: '/audio/cases/reveal.wav',
    minesReveal: '/audio/mines/reveal.wav',
    plinkoPeg: '/audio/plinko/peg.wav',
    plinkoBucket: '/audio/plinko/bucket.wav',
    crashTick: '/audio/crash/tick.wav',
    crashCashout: '/audio/crash/cashout.wav',
    diceRoll: '/audio/dice/roll.wav',
    diceLand: '/audio/dice/land.wav',
    caseOpen: '/audio/cases/open.wav',
    caseTick: '/audio/cases/tick.wav',
    caseRare: '/audio/cases/rare.wav',
    caseKnife: '/audio/cases/knife.wav',
    reelTick: '/audio/slots/reelTick.wav',
    slotStart: '/audio/slots/spinStart.wav',
    slotStop: '/audio/slots/reelStop.wav',
    slotAnticipation: '/audio/slots/anticipation.wav',
    slotCascade: '/audio/slots/cascadeStep.wav',
    slotScatter: '/audio/slots/scatter.wav',
    slotSlam: '/audio/slots/wantedSlam.wav',
    slotWinLine: '/audio/slots/winLine.wav',
    slotCollect: '/audio/slots/moneyCollect.wav',
    slotStickyLock: '/audio/slots/stickyLock.wav',
    slotMystery: '/audio/slots/mysteryReveal.wav',
    slotHoldFill: '/audio/slots/holdFill.wav',
    slotWheelLand: '/audio/slots/wheelLand.wav',
    slotThunder: '/audio/slots/thunderStrike.wav',
    slotKatanaSlash: '/audio/slots/katanaSlash.wav',
    slotDuelShot: '/audio/slots/duelShot.wav',
    slotNudge: '/audio/slots/nudgeStep.wav',
    slotBookFlip: '/audio/slots/bookFlip.wav',
    slotOrbFly: '/audio/slots/orbFly.wav',
    slotMeterCharge: '/audio/slots/meterCharge.wav',
    slotCoinShower: '/audio/slots/coinShower.wav',
    slotJackpot: '/audio/slots/jackpotFanfare.wav',
    slotBonusIntro: '/audio/slots/bonusIntro.wav',
    slotSpotDouble: '/audio/slots/spotDouble.wav',
    c4Beep: '/audio/cases/c4Beep.wav',
    c4Boom: '/audio/cases/c4Boom.wav',
    upgraderTick: '/audio/cases/upgraderTick.wav',
    upgraderHit: '/audio/cases/upgraderHit.wav',
    upgraderMiss: '/audio/cases/upgraderMiss.wav',
}

// ---------------------------------------------------------------------------
// Musical Pitch Scaling & Deterministic Stereo Micro-Panning
// ---------------------------------------------------------------------------

const MAJOR_PENTATONIC_SEMITONES = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24] as const
const MIN_PENTATONIC_RATE = 0.75
const MAX_PENTATONIC_RATE = 2.0

/**
 * Maps a cascade or streak step (0..12) onto the major pentatonic scale so
 * consecutive hits musically ascend instead of repeating flat tones.
 */
export function pentatonicRateForStep(step: number): number {
    if (!Number.isFinite(step) || step === 0) return 1
    if (step < 0) {
        const downIndex = Math.min(
            Math.floor(Math.abs(step)),
            MAJOR_PENTATONIC_SEMITONES.length - 1,
        )
        const rate = Math.pow(2, -MAJOR_PENTATONIC_SEMITONES[downIndex] / 12)
        return Math.min(MAX_PENTATONIC_RATE, Math.max(MIN_PENTATONIC_RATE, rate))
    }
    const clampedIndex = Math.min(
        Math.floor(step),
        MAJOR_PENTATONIC_SEMITONES.length - 1,
    )
    const semitones = MAJOR_PENTATONIC_SEMITONES[clampedIndex]
    const rate = Math.pow(2, semitones / 12)
    return Math.min(MAX_PENTATONIC_RATE, Math.max(MIN_PENTATONIC_RATE, rate))
}

const DETERMINISTIC_MICRO_PAN = [
    0, -0.14, 0.14, -0.22, 0.22, -0.30, 0.30, -0.18, 0.18, -0.26, 0.26, -0.10, 0.10,
] as const

function resolveMicroPan(opts?: PlaySoundOptions): number {
    if (opts && typeof opts.pan === 'number' && Number.isFinite(opts.pan)) {
        return Math.min(1, Math.max(-1, opts.pan))
    }
    if (opts && typeof opts.step === 'number' && Number.isFinite(opts.step)) {
        const idx = Math.abs(Math.trunc(opts.step)) % DETERMINISTIC_MICRO_PAN.length
        return DETERMINISTIC_MICRO_PAN[idx]
    }
    return 0
}

function resolvePlaybackRate(opts?: PlaySoundOptions): number {
    if (opts && typeof opts.rate === 'number' && Number.isFinite(opts.rate)) {
        return Math.min(2.5, Math.max(0.5, opts.rate))
    }
    if (opts && typeof opts.step === 'number' && Number.isFinite(opts.step)) {
        return pentatonicRateForStep(opts.step)
    }
    return 1
}

function resolveVolumeScale(opts?: PlaySoundOptions): number {
    if (opts && typeof opts.volumeScale === 'number' && Number.isFinite(opts.volumeScale)) {
        return Math.min(2, Math.max(0, opts.volumeScale))
    }
    return 1
}

// ---------------------------------------------------------------------------
// Anti-Spam Polyphony Throttle & Auto-Ducking Event Sets
// ---------------------------------------------------------------------------

const TICK_THROTTLE_MS = 30

const THROTTLED_TICK_EVENTS: ReadonlySet<AudioEvent> = new Set<AudioEvent>([
    'caseTick',
    'plinkoPeg',
    'reelTick',
    'crashTick',
    'tick',
    'upgraderTick',
])

const AUTO_DUCK_EVENTS: ReadonlySet<AudioEvent> = new Set<AudioEvent>([
    'bigwin',
    'slotJackpot',
    'slotBonusIntro',
    'caseKnife',
    'upgraderHit',
])

const lastTickTimestamp = new Map<AudioEvent, number>()

type SoundHandle = {
    play: () => unknown
    stop: () => unknown
    volume: (value?: number, id?: number) => unknown
    rate?: (value?: number, id?: number) => unknown
    stereo?: (pan: number, id?: number) => unknown
    state?: () => string
}

// ---------------------------------------------------------------------------
// Warm Dual-Detuned Harmonic WebAudio Fallback (Zero Sawtooth Buzz)
// ---------------------------------------------------------------------------

type FallbackToneSpec = {
    freq: number
    duration: number
    type: 'sine' | 'triangle'
    interval: number
}

const FALLBACK_TONES: Record<AudioEvent, FallbackToneSpec> = {
    click: { freq: 520, duration: 0.045, type: 'triangle', interval: 2.0 },
    chip: { freq: 680, duration: 0.05, type: 'sine', interval: 1.5 },
    deal: { freq: 380, duration: 0.055, type: 'triangle', interval: 1.5 },
    flip: { freq: 440, duration: 0.055, type: 'triangle', interval: 1.5 },
    spin: { freq: 330, duration: 0.09, type: 'sine', interval: 1.5 },
    tick: { freq: 740, duration: 0.03, type: 'sine', interval: 2.0 },
    win: { freq: 523.25, duration: 0.18, type: 'sine', interval: 1.5 },
    bigwin: { freq: 587.33, duration: 0.28, type: 'triangle', interval: 1.5 },
    lose: { freq: 196, duration: 0.15, type: 'sine', interval: 1.25 },
    explode: { freq: 110, duration: 0.22, type: 'triangle', interval: 1.5 },
    cashout: { freq: 659.25, duration: 0.18, type: 'sine', interval: 1.5 },
    drop: { freq: 587.33, duration: 0.11, type: 'triangle', interval: 1.5 },
    minesReveal: { freq: 740, duration: 0.1, type: 'sine', interval: 1.5 },
    plinkoPeg: { freq: 784, duration: 0.035, type: 'triangle', interval: 2.0 },
    plinkoBucket: { freq: 587.33, duration: 0.13, type: 'sine', interval: 1.5 },
    crashTick: { freq: 784, duration: 0.03, type: 'sine', interval: 2.0 },
    crashCashout: { freq: 659.25, duration: 0.18, type: 'sine', interval: 1.5 },
    diceRoll: { freq: 420, duration: 0.075, type: 'triangle', interval: 1.5 },
    diceLand: { freq: 580, duration: 0.09, type: 'sine', interval: 1.5 },
    caseOpen: { freq: 349.23, duration: 0.13, type: 'triangle', interval: 1.5 },
    caseTick: { freq: 880, duration: 0.028, type: 'sine', interval: 2.0 },
    caseRare: { freq: 659.25, duration: 0.24, type: 'triangle', interval: 1.5 },
    caseKnife: { freq: 783.99, duration: 0.30, type: 'triangle', interval: 1.5 },
    reelTick: { freq: 720, duration: 0.028, type: 'triangle', interval: 2.0 },
    slotStart: { freq: 330, duration: 0.09, type: 'sine', interval: 1.5 },
    slotStop: { freq: 246.94, duration: 0.065, type: 'triangle', interval: 1.5 },
    slotAnticipation: { freq: 493.88, duration: 0.20, type: 'sine', interval: 1.5 },
    slotCascade: { freq: 587.33, duration: 0.09, type: 'triangle', interval: 1.5 },
    slotScatter: { freq: 739.99, duration: 0.18, type: 'sine', interval: 1.5 },
    slotSlam: { freq: 164.81, duration: 0.14, type: 'triangle', interval: 1.5 },
    slotWinLine: { freq: 659.25, duration: 0.16, type: 'sine', interval: 1.5 },
    slotCollect: { freq: 880, duration: 0.15, type: 'sine', interval: 1.5 },
    slotStickyLock: { freq: 311.13, duration: 0.11, type: 'triangle', interval: 1.5 },
    slotMystery: { freq: 622.25, duration: 0.18, type: 'sine', interval: 1.5 },
    slotHoldFill: { freq: 440, duration: 0.14, type: 'sine', interval: 1.5 },
    slotWheelLand: { freq: 783.99, duration: 0.19, type: 'sine', interval: 1.5 },
    slotThunder: { freq: 130.81, duration: 0.24, type: 'triangle', interval: 1.5 },
    slotKatanaSlash: { freq: 987.77, duration: 0.14, type: 'triangle', interval: 1.5 },
    slotDuelShot: { freq: 185, duration: 0.14, type: 'triangle', interval: 1.5 },
    slotNudge: { freq: 293.66, duration: 0.09, type: 'triangle', interval: 1.5 },
    slotBookFlip: { freq: 493.88, duration: 0.11, type: 'sine', interval: 1.5 },
    slotOrbFly: { freq: 554.37, duration: 0.15, type: 'sine', interval: 2.0 },
    slotMeterCharge: { freq: 440, duration: 0.16, type: 'sine', interval: 1.5 },
    slotCoinShower: { freq: 1046.5, duration: 0.22, type: 'sine', interval: 1.5 },
    slotJackpot: { freq: 523.25, duration: 0.34, type: 'triangle', interval: 1.5 },
    slotBonusIntro: { freq: 587.33, duration: 0.30, type: 'triangle', interval: 1.5 },
    slotSpotDouble: { freq: 783.99, duration: 0.14, type: 'sine', interval: 2.0 },
    c4Beep: { freq: 1318.5, duration: 0.08, type: 'sine', interval: 2.0 },
    c4Boom: { freq: 98, duration: 0.26, type: 'triangle', interval: 1.5 },
    upgraderTick: { freq: 932.33, duration: 0.028, type: 'sine', interval: 2.0 },
    upgraderHit: { freq: 659.25, duration: 0.24, type: 'sine', interval: 1.5 },
    upgraderMiss: { freq: 220, duration: 0.15, type: 'sine', interval: 1.25 },
}

let synthCtx: AudioContext | null = null

function playFallbackTone(event: AudioEvent, volume: number, rate = 1, pan = 0) {
    if (typeof window === 'undefined' || volume <= 0) return
    try {
        const AudioCtor = window.AudioContext
            || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!AudioCtor) return
        if (!synthCtx) synthCtx = new AudioCtor()
        if (synthCtx.state === 'suspended') {
            void synthCtx.resume().catch(() => { /* ignore autoplay restriction */ })
        }

        const spec = FALLBACK_TONES[event]
        const now = synthCtx.currentTime
        const attack = Math.min(0.008, spec.duration * 0.25)
        const end = now + Math.max(0.03, spec.duration)
        const baseFreq = Math.min(4800, Math.max(60, spec.freq * rate))
        const peakGain = Math.min(0.16, volume * 0.18)

        const masterGain = synthCtx.createGain()
        masterGain.gain.setValueAtTime(0.0001, now)
        masterGain.gain.linearRampToValueAtTime(peakGain, now + attack)
        masterGain.gain.exponentialRampToValueAtTime(0.0008, end)

        let destinationNode: AudioNode = synthCtx.destination
        if (typeof synthCtx.createStereoPanner === 'function' && pan !== 0) {
            const panner = synthCtx.createStereoPanner()
            panner.pan.setValueAtTime(Math.min(1, Math.max(-1, pan)), now)
            panner.connect(synthCtx.destination)
            destinationNode = panner
        }
        masterGain.connect(destinationNode)

        // Warm dual-detuned fundamental voices (-4 / +4 cents) + harmonic fifth/octave voice
        const voices: ReadonlyArray<{ freq: number; type: 'sine' | 'triangle'; detune: number; gain: number }> = [
            { freq: baseFreq, type: spec.type, detune: -4, gain: 0.48 },
            { freq: baseFreq, type: spec.type, detune: 4, gain: 0.48 },
            { freq: Math.min(6400, baseFreq * spec.interval), type: 'sine', detune: 2, gain: 0.36 },
        ]

        for (const voice of voices) {
            const osc = synthCtx.createOscillator()
            const voiceGain = synthCtx.createGain()
            osc.type = voice.type
            osc.frequency.setValueAtTime(voice.freq, now)
            osc.detune.setValueAtTime(voice.detune, now)
            voiceGain.gain.setValueAtTime(voice.gain, now)
            osc.connect(voiceGain)
            voiceGain.connect(masterGain)
            osc.start(now)
            osc.stop(end + 0.01)
        }
    } catch {
        // Audio is an optional enhancement; never block gameplay.
    }
}

const failedEvents = new Set<AudioEvent>()

function resolveSfxBaseVolume(): number {
    const state = walletStore.getState()
    const master = Number.isFinite(state.volume) ? Math.min(1, Math.max(0, state.volume)) : 0
    const sfx = Number.isFinite(state.sfxVolume) ? Math.min(1, Math.max(0, state.sfxVolume)) : 0.85
    return Math.min(1, Math.max(0, master * sfx))
}

function createSound(event: AudioEvent, src: string): SoundHandle | null {
    try {
        return new Howl({
            src: [src],
            volume: resolveSfxBaseVolume(),
            onloaderror: () => {
                failedEvents.add(event)
            },
        })
    } catch {
        // Audio is an enhancement. Browsers can reject construction when media
        // is blocked, and the simulator should remain fully usable without it.
        failedEvents.add(event)
        return null
    }
}

const sounds = new Map<AudioEvent, SoundHandle | null>()

function soundFor(event: AudioEvent) {
    if (!sounds.has(event)) sounds.set(event, createSound(event, AUDIO_MANIFEST[event]))
    return sounds.get(event) ?? null
}

export const audioEngine = {
    play(event: AudioEvent, opts?: PlaySoundOptions) {
        const state = walletStore.getState()
        if (state.soundMuted) return null

        // Anti-spam polyphony guard for ultra-rapid tick / peg events
        if (THROTTLED_TICK_EVENTS.has(event)) {
            const now = Date.now()
            const prev = lastTickTimestamp.get(event)
            if (prev !== undefined && now - prev < TICK_THROTTLE_MS) {
                return null
            }
            lastTickTimestamp.set(event, now)
        }

        const rate = resolvePlaybackRate(opts)
        const volumeScale = resolveVolumeScale(opts)
        const pan = resolveMicroPan(opts)
        const masterVolume = Number.isFinite(state.volume) ? Math.min(1, Math.max(0, state.volume)) : 0
        const sfxVolume = Number.isFinite(state.sfxVolume) ? Math.min(1, Math.max(0, state.sfxVolume)) : 0.85
        const effectiveVolume = Math.min(1, Math.max(0, masterVolume * sfxVolume * volumeScale))

        if (AUTO_DUCK_EVENTS.has(event)) {
            bgmEngine.duck()
        }

        if (failedEvents.has(event)) {
            playFallbackTone(event, effectiveVolume, rate, pan)
            return null
        }

        try {
            const handle = soundFor(event)
            if (!handle) {
                playFallbackTone(event, effectiveVolume, rate, pan)
                return null
            }
            const id = handle.play()
            if (typeof id === 'number') {
                if (rate !== 1 && typeof handle.rate === 'function') {
                    handle.rate(rate, id)
                }
                handle.volume(effectiveVolume, id)
                if (pan !== 0 && typeof handle.stereo === 'function') {
                    handle.stereo(pan, id)
                }
            }
            return id ?? null
        } catch {
            playFallbackTone(event, effectiveVolume, rate, pan)
            return null
        }
    },

    stop(event?: AudioEvent) {
        if (event) {
            try { soundFor(event)?.stop() } catch { /* silent fallback */ }
            return
        }
        for (const sound of sounds.values()) {
            try { sound?.stop() } catch { /* silent fallback */ }
        }
    },

    setVolume(volume: number) {
        const safeVolume = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 0))
        const state = walletStore.getState()
        const sfxVol = Number.isFinite(state.sfxVolume) ? Math.min(1, Math.max(0, state.sfxVolume)) : 0.85
        const effectiveSfx = Math.min(1, Math.max(0, safeVolume * sfxVol))
        try { Howler.volume(safeVolume) } catch { /* silent fallback */ }
        for (const sound of sounds.values()) {
            try { sound?.volume(effectiveSfx) } catch { /* silent fallback */ }
        }
        bgmEngine.syncVolume()
    },

    setSfxVolume(sfxVolume: number) {
        const safeSfx = Math.min(1, Math.max(0, Number.isFinite(sfxVolume) ? sfxVolume : 0))
        const master = Number.isFinite(walletStore.getState().volume)
            ? Math.min(1, Math.max(0, walletStore.getState().volume))
            : 0
        const effectiveSfx = Math.min(1, Math.max(0, master * safeSfx))
        for (const sound of sounds.values()) {
            try { sound?.volume(effectiveSfx) } catch { /* silent fallback */ }
        }
    },

    setMuted(muted: boolean) {
        try { Howler.mute(muted) } catch { /* silent fallback */ }
        if (muted) bgmEngine.stopBgm()
    },
}

// ---------------------------------------------------------------------------
// 38-Track Studio BGM Engine (Howler, loop, 450ms crossfade, dynamic ducking)
// ---------------------------------------------------------------------------
const BGM_TARGET_VOLUME = 0.18
const BGM_FADE_MS = 450
const BGM_DUCK_FACTOR = 0.35
const BGM_DUCK_DOWN_MS = 140
const BGM_DUCK_UP_MS = 420

type BgmMode = 'idle' | 'bonus'

let activeBgmHowl: Howl | null = null
let activeBgmKey: string | null = null
let lastRequestedBgm: { folder: string; mode: BgmMode } = { folder: 'menu', mode: 'idle' }
const retiringTimers = new Set<ReturnType<typeof setTimeout>>()
let duckRestoreTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Resolves the Howl-level BGM target gain from `bgmVolume`.
 * Note: `Howler.volume(masterVolume)` already scales every Howl globally by
 * `masterVolume`, so the acoustic BGM output scales proportionally to
 * `masterVolume * bgmVolume`, while calibrating the default `bgmVolume` (0.35)
 * to `BGM_TARGET_VOLUME` (0.18) for clean studio headroom and test stability.
 */
function resolveBgmTargetVolume(): number {
    const state = walletStore.getState()
    const bgmVol = Number.isFinite(state.bgmVolume)
        ? Math.min(1, Math.max(0, state.bgmVolume))
        : DEFAULT_BGM_VOLUME
    return Math.min(1, Math.max(0, (bgmVol / DEFAULT_BGM_VOLUME) * BGM_TARGET_VOLUME))
}

function clearDuckTimer() {
    if (duckRestoreTimer !== null) {
        clearTimeout(duckRestoreTimer)
        duckRestoreTimer = null
    }
}

function safeUnloadHowl(howl: Howl) {
    try { howl.stop() } catch { /* ignore */ }
    try { howl.unload() } catch { /* ignore */ }
}

function retireBgmHowl(howl: Howl | null, immediate = false) {
    if (!howl) return
    if (immediate) {
        safeUnloadHowl(howl)
        return
    }
    try {
        const currentVol = typeof howl.volume() === 'number' ? (howl.volume() as number) : BGM_TARGET_VOLUME
        howl.fade(currentVol, 0, BGM_FADE_MS)
    } catch {
        safeUnloadHowl(howl)
        return
    }
    const timer = setTimeout(() => {
        retiringTimers.delete(timer)
        safeUnloadHowl(howl)
    }, BGM_FADE_MS + 35)
    retiringTimers.add(timer)
}

export const SLOT_BGM_THEME_MAP: Readonly<Record<string, string>> = {
    'vault-rush': 'vault',
    'blue-samurai': 'cyber',
    'gates-ascent': 'olympus',
    'wanted-revelation': 'wanted',
    'river-catcher': 'catcher',
    'bass-bayou': 'bayou',
    'dust-rail': 'western',
    'storm-banner': 'mythic',
    'bassline-bonus': 'rock',
    'scarab-spin': 'mythic',
    bars: 'bars',
    'mummy-cascade': 'mummy',
    'phoenix-megaways': 'phoenix',
    'mansion-megaways': 'mansion',
    'ghostblade-strike': 'ronin',
    'iron-fist': 'iron',
    'coop-cluck': 'coop',
    'miko-spirit': 'spirit',
    'forge-anvil': 'forge',
    'gummy-drops': 'gummy',
    'tome-of-life': 'games/tomeoflife',
    tomeoflife: 'games/tomeoflife',
}

export const GAME_BGM_FOLDER_MAP: Readonly<Record<string, string>> = {
    baccarat: 'games/baccarat',
    blackjack: 'games/blackjack',
    cases: 'games/cases',
    chickencross: 'games/chickencross',
    coinflip: 'games/coinflip',
    color: 'games/color',
    crash: 'games/crash',
    darts: 'games/darts',
    diamonds: 'games/diamonds',
    dice: 'games/dice',
    dino: 'games/dino',
    drill: 'games/drill',
    flip: 'games/flip',
    guess: 'games/guess',
    hilo: 'games/hilo',
    keno: 'games/keno',
    limbo: 'games/limbo',
    lottery: 'games/lottery',
    mines: 'games/mines',
    moles: 'games/moles',
    packs: 'games/packs',
    plinko: 'games/plinko',
    poker: 'games/poker',
    pump: 'games/pump',
    roulette: 'games/roulette',
    rps: 'games/rps',
    sicbo: 'games/sicbo',
    slide: 'games/slide',
    snakes: 'games/snakes',
    sports: 'games/sports',
    tarot: 'games/tarot',
    tomeoflife: 'games/tomeoflife',
    tower: 'games/tower',
    videopoker: 'games/videopoker',
    war: 'games/war',
    wheel: 'games/wheel',
    // Extended / arena slug mappings
    clucknboom: 'games/mines',
    upgrader: 'games/cases',
    roll: 'games/roulette',
    diceduels: 'games/dice',
    slots: 'classic',
}

function sanitizeBgmFolder(skinFolder: string): string {
    const segments = String(skinFolder ?? '')
        .trim()
        .toLowerCase()
        .split('/')
        .map((segment) => segment.trim())
        .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
        .map((segment) => segment.replace(/[^a-z0-9_-]/g, ''))
        .filter(Boolean)
    return segments.length > 0 ? segments.join('/') : 'menu'
}

export function resolveSlotBgmFolder(slotId: string): string {
    const key = String(slotId ?? '').trim().toLowerCase()
    const mapped = SLOT_BGM_THEME_MAP[key]
    return sanitizeBgmFolder(mapped ?? key)
}

export function resolveGameBgmFolder(slug: string): string {
    const key = String(slug ?? '').trim().toLowerCase()
    const mapped = GAME_BGM_FOLDER_MAP[key] ?? SLOT_BGM_THEME_MAP[key]
    if (mapped) return sanitizeBgmFolder(mapped)
    const sanitized = sanitizeBgmFolder(key)
    if (!sanitized || sanitized === 'menu') return 'menu'
    return sanitized.includes('/') ? sanitized : `games/${sanitized}`
}

function buildBgmSources(folder: string, mode: BgmMode): string[] {
    // Primary studio assets on disk are `.ogg` (38+ tracks under /audio/bgm/<folder>/{idle,bonus}.ogg),
    // with `.wav` fallback if any pack provides WAV masters.
    return [
        `/audio/bgm/${folder}/${mode}.ogg`,
        `/audio/bgm/${folder}/${mode}.wav`,
    ]
}

export const bgmEngine = {
    setSlotTheme(slotId: string, mode: BgmMode = 'idle'): void {
        const folder = resolveSlotBgmFolder(slotId)
        this.playSlotBgm(folder, mode)
    },

    setGameTheme(slug: string, mode: BgmMode = 'idle'): void {
        const folder = resolveGameBgmFolder(slug)
        this.playSlotBgm(folder, mode)
    },

    playSlotBgm(skinFolder: string, mode: BgmMode = 'idle'): void {
        const folder = sanitizeBgmFolder(skinFolder)
        const resolvedMode: BgmMode = mode === 'bonus' ? 'bonus' : 'idle'
        lastRequestedBgm = { folder, mode: resolvedMode }

        const state = walletStore.getState()
        if (!state.bgmEnabled || state.soundMuted) {
            this.stopBgm()
            return
        }

        const key = `${folder}:${resolvedMode}`
        const targetVol = resolveBgmTargetVolume()
        if (activeBgmKey === key && activeBgmHowl) {
            try {
                if (!activeBgmHowl.playing()) {
                    activeBgmHowl.volume(0)
                    activeBgmHowl.play()
                    activeBgmHowl.fade(0, targetVol, BGM_FADE_MS)
                }
            } catch {
                // Silent fail-safe.
            }
            return
        }

        clearDuckTimer()
        const outgoing = activeBgmHowl
        activeBgmHowl = null
        activeBgmKey = null
        retireBgmHowl(outgoing, false)

        try {
            const nextHowl = new Howl({
                src: buildBgmSources(folder, resolvedMode),
                loop: true,
                volume: 0,
                onloaderror: () => {
                    if (activeBgmHowl === nextHowl) {
                        clearDuckTimer()
                        activeBgmHowl = null
                        activeBgmKey = null
                    }
                    safeUnloadHowl(nextHowl)
                },
                onplayerror: () => {
                    // Autoplay gate: remain silent without throwing.
                },
            })

            activeBgmHowl = nextHowl
            activeBgmKey = key
            nextHowl.play()
            nextHowl.fade(0, targetVol, BGM_FADE_MS)
        } catch {
            // Audio is strictly optional; never surface errors to gameplay.
            activeBgmHowl = null
            activeBgmKey = null
        }
    },

    syncVolume(): void {
        if (!activeBgmHowl) return
        const state = walletStore.getState()
        if (!state.bgmEnabled || state.soundMuted) return
        const targetVol = duckRestoreTimer !== null
            ? resolveBgmTargetVolume() * BGM_DUCK_FACTOR
            : resolveBgmTargetVolume()
        try {
            activeBgmHowl.volume(targetVol)
        } catch {
            // Silent fail-safe.
        }
    },

    duck(durationMs = 1800): void {
        const target = activeBgmHowl
        if (!target) return
        const safeDuration = Math.max(200, Number.isFinite(durationMs) ? durationMs : 1800)
        clearDuckTimer()

        const targetVol = resolveBgmTargetVolume()
        const duckVol = targetVol * BGM_DUCK_FACTOR
        try {
            const currentVol = typeof target.volume() === 'number'
                ? (target.volume() as number)
                : targetVol
            target.fade(currentVol, duckVol, BGM_DUCK_DOWN_MS)
        } catch {
            return
        }

        duckRestoreTimer = setTimeout(() => {
            duckRestoreTimer = null
            if (activeBgmHowl !== target) return
            const state = walletStore.getState()
            if (!state.bgmEnabled || state.soundMuted) return
            const restoreVol = resolveBgmTargetVolume()
            try {
                const currentVol = typeof target.volume() === 'number'
                    ? (target.volume() as number)
                    : duckVol
                target.fade(currentVol, restoreVol, BGM_DUCK_UP_MS)
            } catch {
                // Silent fail-safe.
            }
        }, safeDuration)
    },

    stopBgm(): void {
        clearDuckTimer()
        for (const timer of retiringTimers) {
            clearTimeout(timer)
        }
        retiringTimers.clear()

        const outgoing = activeBgmHowl
        activeBgmHowl = null
        activeBgmKey = null
        retireBgmHowl(outgoing, true)
    },

    setEnabled(enabled: boolean): void {
        const next = Boolean(enabled)
        const state = walletStore.getState()
        if (state.bgmEnabled !== next) {
            state.setAudioPrefs({ bgmEnabled: next, bgmMuted: !next })
        }
        if (!next || walletStore.getState().soundMuted) {
            this.stopBgm()
            return
        }
        this.playSlotBgm(lastRequestedBgm.folder, lastRequestedBgm.mode)
    },
}

export function playSound(event: AudioEvent, opts?: PlaySoundOptions) {
    return audioEngine.play(event, opts)
}

export function stopSound(event?: AudioEvent) {
    audioEngine.stop(event)
}

let previousAudio = walletStore.getState()
walletStore.subscribe((state) => {
    if (state.volume !== previousAudio.volume) audioEngine.setVolume(state.volume)
    if (state.sfxVolume !== previousAudio.sfxVolume) audioEngine.setSfxVolume(state.sfxVolume)
    if (state.bgmVolume !== previousAudio.bgmVolume) bgmEngine.syncVolume()
    if (state.soundMuted !== previousAudio.soundMuted) {
        audioEngine.setMuted(state.soundMuted)
        if (!state.soundMuted && state.bgmEnabled) {
            bgmEngine.playSlotBgm(lastRequestedBgm.folder, lastRequestedBgm.mode)
        }
    }
    if (state.bgmEnabled !== previousAudio.bgmEnabled) {
        if (!state.bgmEnabled || state.soundMuted) {
            bgmEngine.stopBgm()
        } else {
            bgmEngine.playSlotBgm(lastRequestedBgm.folder, lastRequestedBgm.mode)
        }
    }
    previousAudio = state
})

audioEngine.setVolume(previousAudio.volume)
audioEngine.setMuted(previousAudio.soundMuted)
