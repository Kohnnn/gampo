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

export const AUDIO_MANIFEST: Record<AudioEvent, string> = {
    click: '/audio/common/click.wav',
    chip: '/audio/common/click.wav',
    deal: '/audio/common/reveal.wav',
    flip: '/audio/common/reveal.wav',
    spin: '/audio/slots/spinStart.wav',
    tick: '/audio/crash/tick.wav',
    win: '/audio/common/win.wav',
    bigwin: '/audio/common/bigwin.ogg',
    lose: '/audio/common/lose.wav',
    explode: '/audio/common/lose.wav',
    cashout: '/audio/common/cashout.wav',
    drop: '/audio/cases/reveal.wav',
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
    if (state.soundMuted !== previousAudio.soundMuted) audioEngine.setMuted(state.soundMuted)
    previousAudio = state
})

audioEngine.setVolume(previousAudio.volume)
audioEngine.setMuted(previousAudio.soundMuted)
