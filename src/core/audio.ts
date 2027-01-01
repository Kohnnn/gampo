import { Howl, Howler } from 'howler'
import { walletStore } from './walletStore'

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
    | 'slotStart'
    | 'slotStop'
    | 'slotAnticipation'
    | 'slotCascade'
    | 'slotScatter'
    | 'slotSlam'
    | 'slotWinLine'
    | 'slotCollect'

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
    explode: '/audio/common/lose.wav',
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
    slotStart: '/audio/slots/spinStart.wav',
    slotStop: '/audio/slots/reelStop.wav',
    slotAnticipation: '/audio/slots/anticipation.wav',
    slotCascade: '/audio/slots/cascadeStep.wav',
    slotScatter: '/audio/slots/scatter.wav',
    slotSlam: '/audio/slots/wantedSlam.wav',
    slotWinLine: '/audio/slots/winLine.wav',
    slotCollect: '/audio/slots/moneyCollect.wav',
}

type SoundHandle = {
    play: () => unknown
    stop: () => unknown
    volume: (value?: number) => unknown
    state?: () => string
}

const FALLBACK_TONES: Record<AudioEvent, { freq: number; duration: number; type: OscillatorType }> = {
    click: { freq: 520, duration: 0.04, type: 'triangle' },
    chip: { freq: 680, duration: 0.045, type: 'sine' },
    deal: { freq: 380, duration: 0.05, type: 'triangle' },
    flip: { freq: 440, duration: 0.05, type: 'triangle' },
    spin: { freq: 320, duration: 0.08, type: 'sine' },
    tick: { freq: 740, duration: 0.025, type: 'sine' },
    win: { freq: 784, duration: 0.14, type: 'sine' },
    bigwin: { freq: 880, duration: 0.24, type: 'triangle' },
    lose: { freq: 210, duration: 0.12, type: 'sawtooth' },
    explode: { freq: 140, duration: 0.18, type: 'sawtooth' },
    cashout: { freq: 660, duration: 0.14, type: 'sine' },
    drop: { freq: 580, duration: 0.09, type: 'triangle' },
    minesReveal: { freq: 720, duration: 0.08, type: 'sine' },
    plinkoPeg: { freq: 820, duration: 0.025, type: 'triangle' },
    plinkoBucket: { freq: 640, duration: 0.1, type: 'sine' },
    crashTick: { freq: 760, duration: 0.025, type: 'sine' },
    crashCashout: { freq: 700, duration: 0.14, type: 'sine' },
    diceRoll: { freq: 420, duration: 0.06, type: 'triangle' },
    diceLand: { freq: 600, duration: 0.08, type: 'sine' },
    caseOpen: { freq: 340, duration: 0.11, type: 'triangle' },
    caseTick: { freq: 860, duration: 0.02, type: 'sine' },
    caseRare: { freq: 920, duration: 0.2, type: 'triangle' },
    caseKnife: { freq: 1040, duration: 0.26, type: 'triangle' },
    slotStart: { freq: 320, duration: 0.08, type: 'sine' },
    slotStop: { freq: 260, duration: 0.05, type: 'triangle' },
    slotAnticipation: { freq: 540, duration: 0.16, type: 'sine' },
    slotCascade: { freq: 620, duration: 0.07, type: 'triangle' },
    slotScatter: { freq: 840, duration: 0.14, type: 'sine' },
    slotSlam: { freq: 190, duration: 0.12, type: 'sawtooth' },
    slotWinLine: { freq: 760, duration: 0.14, type: 'sine' },
    slotCollect: { freq: 880, duration: 0.14, type: 'sine' },
}

let synthCtx: AudioContext | null = null

function playFallbackTone(event: AudioEvent, volume: number) {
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
        const osc = synthCtx.createOscillator()
        const gain = synthCtx.createGain()
        osc.type = spec.type
        osc.frequency.value = spec.freq
        const now = synthCtx.currentTime
        gain.gain.setValueAtTime(Math.min(0.18, volume * 0.2), now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + spec.duration)
        osc.connect(gain)
        gain.connect(synthCtx.destination)
        osc.start(now)
        osc.stop(now + spec.duration)
    } catch {
        // Audio is an optional enhancement; never block gameplay.
    }
}

const failedEvents = new Set<AudioEvent>()

function createSound(event: AudioEvent, src: string): SoundHandle | null {
    try {
        return new Howl({
            src: [src],
            volume: walletStore.getState().volume,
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
    play(event: AudioEvent) {
        const state = walletStore.getState()
        if (state.soundMuted) return null
        if (failedEvents.has(event)) {
            playFallbackTone(event, state.volume)
            return null
        }
        try {
            const handle = soundFor(event)
            if (!handle) {
                playFallbackTone(event, state.volume)
                return null
            }
            return handle.play() ?? null
        } catch {
            playFallbackTone(event, state.volume)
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
        try { Howler.volume(safeVolume) } catch { /* silent fallback */ }
        for (const sound of sounds.values()) {
            try { sound?.volume(safeVolume) } catch { /* silent fallback */ }
        }
    },

    setMuted(muted: boolean) {
        try { Howler.mute(muted) } catch { /* silent fallback */ }
        if (muted) bgmEngine.stopBgm()
    },
}

// ---------------------------------------------------------------------------
// 38-Track Studio BGM Engine (Howler, loop, 450ms crossfade, silent fail-safe)
// ---------------------------------------------------------------------------
const BGM_TARGET_VOLUME = 0.18
const BGM_FADE_MS = 450

type BgmMode = 'idle' | 'bonus'

let activeBgmHowl: Howl | null = null
let activeBgmKey: string | null = null
let lastRequestedBgm: { folder: string; mode: BgmMode } = { folder: 'menu', mode: 'idle' }
const retiringTimers = new Set<ReturnType<typeof setTimeout>>()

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

function sanitizeBgmFolder(skinFolder: string): string {
    const clean = String(skinFolder ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
    return clean || 'menu'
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
        if (activeBgmKey === key && activeBgmHowl) {
            try {
                if (!activeBgmHowl.playing()) {
                    activeBgmHowl.volume(0)
                    activeBgmHowl.play()
                    activeBgmHowl.fade(0, BGM_TARGET_VOLUME, BGM_FADE_MS)
                }
            } catch {
                // Silent fail-safe.
            }
            return
        }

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
            nextHowl.fade(0, BGM_TARGET_VOLUME, BGM_FADE_MS)
        } catch {
            // Audio is strictly optional; never surface errors to gameplay.
            activeBgmHowl = null
            activeBgmKey = null
        }
    },

    stopBgm(): void {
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

export function playSound(event: AudioEvent) {
    return audioEngine.play(event)
}

export function stopSound(event?: AudioEvent) {
    audioEngine.stop(event)
}

let previousAudio = walletStore.getState()
walletStore.subscribe((state) => {
    if (state.volume !== previousAudio.volume) audioEngine.setVolume(state.volume)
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
