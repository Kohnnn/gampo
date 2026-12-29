import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import {
    isMuted, setMuted as setCtxMuted,
    playTone, unlockAudio, subscribeAudio,
} from './audioContext'

const AudioContext_ = createContext(null)

// Semantic event names every game already calls map to the procedural casino
// instrument bank in audioContext.js. A dedupeKey collapses double-fires so
// one game event = one sound, even when an older component and useSfx overlap.
const SOUND_MAP = {
    click: { tone: 'bet', volume: 0.5 },
    tick: { tone: 'tick', volume: 0.5 },
    deal: { tone: 'card', volume: 0.7 },
    flip: { tone: 'card', volume: 0.7 },
    win: { tone: 'win', volume: 0.8, dedupe: 'outcome' },
    bigwin: { tone: 'bigWin', volume: 0.9, dedupe: 'outcome' },
    loss: { tone: 'loss', volume: 0.7, dedupe: 'outcome' },
    explode: { tone: 'bust', volume: 0.8 },
}

export function AudioProvider({ children }) {
    // Mute state mirrors the single shared master mute in audioContext.
    const [muted, setMutedState] = useState(() => isMuted())

    // Keep React state in sync whenever mute changes from anywhere (header,
    // in-game mixer, settings page, another tab). subscribeAudio fires on every
    // mute/volume mutation so all controls reflect one source of truth.
    useEffect(() => {
        setMutedState(isMuted())
        const unsub = subscribeAudio(() => setMutedState(isMuted()))
        return unsub
    }, [])

    const play = useCallback((name) => {
        const def = SOUND_MAP[name]
        if (!def) return
        // `dedupe: 'outcome'` collapses win/bigwin/loss fired for the same
        // round so layered calls (old synth + sample) can't double up.
        const dedupeKey = def.dedupe ? `outcome` : undefined
        playTone(def.tone, { volume: def.volume, dedupeKey })
    }, [])

    const setMuted = useCallback((next) => {
        const value = typeof next === 'function' ? next(isMuted()) : next
        setCtxMuted(value)
        setMutedState(value)
        if (!value) unlockAudio()
    }, [])

    const toggle = useCallback(() => {
        setMuted(m => !m)
    }, [setMuted])

    const value = { muted, setMuted, play, toggle }
    return <AudioContext_.Provider value={value}>{children}</AudioContext_.Provider>
}

export function useAudio() {
    const ctx = useContext(AudioContext_)
    if (!ctx) throw new Error('useAudio must be used inside AudioProvider')
    return ctx
}
