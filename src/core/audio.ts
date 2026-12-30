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

type SoundHandle = { play: () => unknown; stop: () => unknown; volume: (value?: number) => unknown }

function createSound(src: string): SoundHandle | null {
    try {
        return new Howl({ src: [src], volume: walletStore.getState().volume })
    } catch {
        // Audio is an enhancement. Browsers can reject construction when media
        // is blocked, and the simulator should remain fully usable without it.
        return null
    }
}

const sounds = new Map<AudioEvent, SoundHandle | null>()

function soundFor(event: AudioEvent) {
    if (!sounds.has(event)) sounds.set(event, createSound(AUDIO_MANIFEST[event]))
    return sounds.get(event) ?? null
}

export const audioEngine = {
    play(event: AudioEvent) {
        const state = walletStore.getState()
        if (state.soundMuted) return null
        try {
            return soundFor(event)?.play() ?? null
        } catch {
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
