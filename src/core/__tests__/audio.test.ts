/// <reference types="node" />
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Howl } from 'howler'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    AUDIO_MANIFEST,
    audioEngine,
    bgmEngine,
    pentatonicRateForStep,
    playSound,
    stopSound,
    type AudioEvent,
} from '../audio'
import { walletStore } from '../walletStore'

const PUBLIC_DIR = resolve(process.cwd(), 'public')

type WavHeader = {
    riff: string
    wave: string
    audioFormat: number
    channels: number
    sampleRate: number
    bitsPerSample: number
    dataSize: number
}

function parseWavHeader(buf: Buffer): WavHeader {
    expect(buf.byteLength).toBeGreaterThan(44)
    const riff = buf.toString('ascii', 0, 4)
    const wave = buf.toString('ascii', 8, 12)

    let offset = 12
    let audioFormat = 0
    let channels = 0
    let sampleRate = 0
    let bitsPerSample = 0
    let dataSize = 0

    while (offset + 8 <= buf.byteLength) {
        const chunkId = buf.toString('ascii', offset, offset + 4)
        const chunkSize = buf.readUInt32LE(offset + 4)
        const dataStart = offset + 8
        if (chunkId === 'fmt ' && chunkSize >= 16) {
            audioFormat = buf.readUInt16LE(dataStart)
            channels = buf.readUInt16LE(dataStart + 2)
            sampleRate = buf.readUInt32LE(dataStart + 4)
            bitsPerSample = buf.readUInt16LE(dataStart + 14)
        } else if (chunkId === 'data') {
            dataSize = chunkSize
        }
        offset = dataStart + chunkSize + (chunkSize % 2)
    }

    return {
        riff,
        wave,
        audioFormat,
        channels,
        sampleRate,
        bitsPerSample,
        dataSize,
    }
}

describe('core/audio', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        vi.useRealTimers()
        walletStore.getState().setAudioPrefs({ soundMuted: false, volume: 0.7 })
        bgmEngine.stopBgm()
        stopSound()
    })

    it('maps every AUDIO_MANIFEST key to an existing non-empty file under public/', () => {
        const entries = Object.entries(AUDIO_MANIFEST) as Array<[AudioEvent, string]>
        expect(entries.length).toBeGreaterThanOrEqual(50)

        for (const [event, webPath] of entries) {
            expect(webPath.startsWith('/audio/'), `${event} should start with /audio/`).toBe(true)
            const diskPath = join(PUBLIC_DIR, webPath.replace(/^\/+/, ''))
            expect(existsSync(diskPath), `Missing audio asset for ${event}: ${diskPath}`).toBe(true)
            const size = statSync(diskPath).size
            expect(size, `Empty audio asset for ${event}: ${diskPath}`).toBeGreaterThan(0)
        }
    })

    it('verifies every .wav file in AUDIO_MANIFEST has a valid 44.1 kHz 16-bit Stereo RIFF/WAVE header', () => {
        const seen = new Set<string>()
        for (const [event, webPath] of Object.entries(AUDIO_MANIFEST)) {
            if (!webPath.endsWith('.wav') || seen.has(webPath)) continue
            seen.add(webPath)
            const diskPath = join(PUBLIC_DIR, webPath.replace(/^\/+/, ''))
            const buf = readFileSync(diskPath)
            const header = parseWavHeader(buf)

            expect(header.riff, `${event} RIFF marker`).toBe('RIFF')
            expect(header.wave, `${event} WAVE marker`).toBe('WAVE')
            expect(header.audioFormat, `${event} PCM format`).toBe(1)
            expect(header.channels, `${event} stereo channels`).toBe(2)
            expect(header.sampleRate, `${event} sample rate`).toBe(44100)
            expect(header.bitsPerSample, `${event} bit depth`).toBe(16)
            expect(header.dataSize, `${event} non-empty PCM data`).toBeGreaterThan(0)
        }
        expect(seen.size).toBeGreaterThanOrEqual(45)
    })

    it('computes major pentatonic pitch escalation and clamps safely to [0.75, 2.0]', () => {
        expect(pentatonicRateForStep(0)).toBe(1)

        // Strictly increases through the first octave (steps 0..5)
        for (let step = 1; step <= 5; step += 1) {
            expect(pentatonicRateForStep(step)).toBeGreaterThan(pentatonicRateForStep(step - 1))
        }

        // Monotonically non-decreasing across steps 0..8 and clamped to [0.75, 2.0]
        for (let step = 1; step <= 8; step += 1) {
            const prev = pentatonicRateForStep(step - 1)
            const curr = pentatonicRateForStep(step)
            expect(curr).toBeGreaterThanOrEqual(prev)
            expect(curr).toBeGreaterThanOrEqual(0.75)
            expect(curr).toBeLessThanOrEqual(2.0)
        }

        // Extreme and invalid inputs remain safely clamped
        for (const edge of [-20, -3, -1, 10, 12, 50, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
            const rate = pentatonicRateForStep(edge)
            expect(Number.isFinite(rate)).toBe(true)
            expect(rate).toBeGreaterThanOrEqual(0.75)
            expect(rate).toBeLessThanOrEqual(2.0)
        }
    })

    it('supports backward-compatible zero-option playSound and optioned studio playback without throwing', () => {
        expect(() => playSound('click')).not.toThrow()
        expect(() => playSound('slotCascade', { step: 3, volumeScale: 0.9, pan: -0.15 })).not.toThrow()
        expect(() => playSound('slotJackpot', { rate: 1.05 })).not.toThrow()
        expect(() => playSound('c4Beep')).not.toThrow()
        expect(() => playSound('c4Boom')).not.toThrow()
        expect(() => playSound('upgraderHit')).not.toThrow()
        expect(() => playSound('upgraderMiss')).not.toThrow()
        expect(() => bgmEngine.duck(1200)).not.toThrow()
        expect(() => stopSound('click')).not.toThrow()
        expect(() => stopSound()).not.toThrow()
    })

    it('throttles ultra-rapid tick events within 30ms and resumes cleanly after cooldown', () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2027-01-01T00:00:00.000Z'))
        vi.spyOn(Howl.prototype, 'load').mockImplementation(function (this: Howl) {
            return this
        })
        const playSpy = vi.spyOn(Howl.prototype, 'play').mockReturnValue(101)
        const rateSpy = vi.spyOn(Howl.prototype, 'rate').mockImplementation(function (this: Howl) {
            return this
        })
        const stereoSpy = vi.spyOn(Howl.prototype, 'stereo').mockImplementation(function (this: Howl) {
            return this
        })

        const tickEvents: AudioEvent[] = [
            'caseTick',
            'plinkoPeg',
            'reelTick',
            'crashTick',
            'tick',
            'upgraderTick',
        ]

        // Advance past any prior timestamp from earlier tests
        vi.advanceTimersByTime(100)

        for (const evt of tickEvents) {
            playSpy.mockClear()
            // First trigger passes throttle gate and plays
            expect(audioEngine.play(evt)).toBe(101)
            expect(playSpy).toHaveBeenCalledTimes(1)
            // Immediate re-trigger within 30ms is suppressed and returns null
            vi.advanceTimersByTime(10)
            expect(audioEngine.play(evt)).toBeNull()
            expect(playSpy).toHaveBeenCalledTimes(1)
            // Still suppressed at 29ms total elapsed
            vi.advanceTimersByTime(19)
            expect(audioEngine.play(evt)).toBeNull()
            expect(playSpy).toHaveBeenCalledTimes(1)
            // After >= 30ms cooldown, allowed again with pentatonic pitch & stereo micro-pan
            vi.advanceTimersByTime(5)
            expect(audioEngine.play(evt, { step: 2 })).toBe(101)
            expect(playSpy).toHaveBeenCalledTimes(2)
        }

        expect(rateSpy).toHaveBeenCalledWith(pentatonicRateForStep(2), 101)
        expect(stereoSpy).toHaveBeenCalledWith(expect.any(Number), 101)
    })

    it('ducks active BGM to 35% on jackpot events and swells back after durationMs', () => {
        vi.useFakeTimers()
        walletStore.getState().setAudioPrefs({ soundMuted: false, bgmEnabled: true, bgmMuted: false, volume: 0.7 })
        vi.spyOn(Howl.prototype, 'load').mockImplementation(function (this: Howl) {
            return this
        })
        vi.spyOn(Howl.prototype, 'play').mockReturnValue(202)
        const fadeSpy = vi.spyOn(Howl.prototype, 'fade').mockImplementation(function (this: Howl) {
            return this
        })
        vi.spyOn(Howl.prototype, 'volume').mockReturnValue(0.18 as unknown as Howl)

        bgmEngine.playSlotBgm('olympus', 'idle')
        fadeSpy.mockClear()

        // Playing slotJackpot auto-ducks active BGM down to 35% of target volume (0.18 * 0.35 = 0.063)
        playSound('slotJackpot')
        expect(fadeSpy).toHaveBeenCalledTimes(1)
        const [, duckTarget] = fadeSpy.mock.calls[0]
        expect(duckTarget).toBeCloseTo(0.18 * 0.35, 4)

        // Swells smoothly back to target volume after 1800ms
        vi.advanceTimersByTime(1850)
        expect(fadeSpy).toHaveBeenCalledTimes(2)
        const [, restoreTarget] = fadeSpy.mock.calls[1]
        expect(restoreTarget).toBeCloseTo(0.18, 4)
    })
})
