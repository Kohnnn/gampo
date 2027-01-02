/// <reference types="node" />
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Howl } from 'howler'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    AMBIENCE_SCENES,
    AMBIENT_THEME_PRESETS,
    AUDIO_MANIFEST,
    AUDIO_MIX_STORAGE_KEY,
    DEFAULT_AMBIENCE_VOLUME,
    JUKEBOX_MOODS,
    STUDIO_BGM_THEMES,
    STUDIO_JUKEBOX_TRACKS,
    STUDIO_STINGERS,
    audioEngine,
    bgmEngine,
    getAmbienceScene,
    getAmbienceVolume,
    getAudioMixState,
    getBgmVolume,
    getCurrentStudioTrack,
    getMasterVolume,
    getSfxVolume,
    getStudioJukeboxTracks,
    getStudioShuffle,
    nextStudioTrack,
    pentatonicRateForStep,
    playSound,
    prevStudioTrack,
    resolveAmbientTheme,
    resolveGameBgmFolder,
    resolveStudioBgmTheme,
    sampleAudioSpectrum,
    selectStudioTrack,
    setAmbienceScene,
    setAmbienceVolume,
    setBgmVolume,
    setJukeboxMood,
    setMasterVolume,
    setMusicEnabled,
    setMusicVolume,
    setSfxVolume,
    startAmbientTheme,
    startStudioBgmTheme,
    stopAmbientTheme,
    stopSound,
    subscribeAudioMix,
    toggleStudioShuffle,
    type AmbienceSceneId,
    type AmbientThemeId,
    type AudioEvent,
    type StudioBgmThemeId,
} from '../audio'
import {
    HAPTICS_STORAGE_KEY,
    HAPTIC_PATTERNS,
    cancelHaptic,
    haptics,
    isHapticsSupported,
    triggerHaptic,
    useHapticsStore,
    type HapticPattern,
} from '../haptics'
import { DEFAULT_BGM_VOLUME, DEFAULT_SFX_VOLUME, walletStore } from '../walletStore'
import { readStorage } from '../../utils/storage.js'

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

type MockAudioParam = {
    value: number
    setValueAtTime: ReturnType<typeof vi.fn>
    linearRampToValueAtTime: ReturnType<typeof vi.fn>
    exponentialRampToValueAtTime: ReturnType<typeof vi.fn>
    setTargetAtTime: ReturnType<typeof vi.fn>
    cancelScheduledValues: ReturnType<typeof vi.fn>
}

function makeMockAudioParam(initial = 0): MockAudioParam {
    const param: MockAudioParam = {
        value: initial,
        setValueAtTime: vi.fn((val: number) => { param.value = val }),
        linearRampToValueAtTime: vi.fn((val: number) => { param.value = val }),
        exponentialRampToValueAtTime: vi.fn((val: number) => { param.value = val }),
        setTargetAtTime: vi.fn((val: number) => { param.value = val }),
        cancelScheduledValues: vi.fn(),
    }
    return param
}

type MockNodeRecord = {
    kind: string
    connectedTo: unknown[]
    disconnect: ReturnType<typeof vi.fn>
    connect: ReturnType<typeof vi.fn>
}

type MockGainNode = MockNodeRecord & {
    gain: MockAudioParam
}

type MockCompressorNode = MockNodeRecord & {
    threshold: MockAudioParam
    knee: MockAudioParam
    ratio: MockAudioParam
    attack: MockAudioParam
    release: MockAudioParam
}

type MockOscillatorNode = MockNodeRecord & {
    type: OscillatorType
    frequency: MockAudioParam
    detune: MockAudioParam
    start: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
}

type MockBiquadFilterNode = MockNodeRecord & {
    type: BiquadFilterType
    frequency: MockAudioParam
    Q: MockAudioParam
}

type MockBufferSourceNode = MockNodeRecord & {
    buffer: MockAudioBuffer | null
    start: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
}

type MockAudioBuffer = {
    numberOfChannels: number
    length: number
    sampleRate: number
    duration: number
    channels: Float32Array[]
    getChannelData: (idx: number) => Float32Array
}

function createMockAudioContextClass() {
    const instances: MockAudioContext[] = []

    class MockAudioContext {
        state: AudioContextState = 'running'
        currentTime = 1.0
        sampleRate = 44100
        destination = { kind: 'destination' }
        resume = vi.fn(async () => { this.state = 'running' })

        gains: MockGainNode[] = []
        compressors: MockCompressorNode[] = []
        oscillators: MockOscillatorNode[] = []
        filters: MockBiquadFilterNode[] = []
        bufferSources: MockBufferSourceNode[] = []
        buffers: MockAudioBuffer[] = []
        panners: Array<MockNodeRecord & { pan: MockAudioParam }> = []

        constructor() {
            instances.push(this)
        }

        private makeBase(kind: string): MockNodeRecord {
            const connectedTo: unknown[] = []
            return {
                kind,
                connectedTo,
                connect: vi.fn((dest: unknown) => {
                    connectedTo.push(dest)
                    return dest
                }),
                disconnect: vi.fn(),
            }
        }

        createGain(): MockGainNode {
            const node: MockGainNode = {
                ...this.makeBase('gain'),
                gain: makeMockAudioParam(1),
            }
            this.gains.push(node)
            return node
        }

        createDynamicsCompressor(): MockCompressorNode {
            const node: MockCompressorNode = {
                ...this.makeBase('compressor'),
                threshold: makeMockAudioParam(-24),
                knee: makeMockAudioParam(30),
                ratio: makeMockAudioParam(12),
                attack: makeMockAudioParam(0.003),
                release: makeMockAudioParam(0.25),
            }
            this.compressors.push(node)
            return node
        }

        createOscillator(): MockOscillatorNode {
            const node: MockOscillatorNode = {
                ...this.makeBase('oscillator'),
                type: 'sine',
                frequency: makeMockAudioParam(440),
                detune: makeMockAudioParam(0),
                start: vi.fn(),
                stop: vi.fn(),
            }
            this.oscillators.push(node)
            return node
        }

        createBiquadFilter(): MockBiquadFilterNode {
            const node: MockBiquadFilterNode = {
                ...this.makeBase('filter'),
                type: 'lowpass',
                frequency: makeMockAudioParam(350),
                Q: makeMockAudioParam(1),
            }
            this.filters.push(node)
            return node
        }

        createBuffer(channels: number, length: number, sampleRate: number): MockAudioBuffer {
            const arrays = Array.from({ length: channels }, () => new Float32Array(length))
            const buf: MockAudioBuffer = {
                numberOfChannels: channels,
                length,
                sampleRate,
                duration: length / sampleRate,
                channels: arrays,
                getChannelData: (idx: number) => arrays[idx],
            }
            this.buffers.push(buf)
            return buf
        }

        createBufferSource(): MockBufferSourceNode {
            const node: MockBufferSourceNode = {
                ...this.makeBase('bufferSource'),
                buffer: null,
                start: vi.fn(),
                stop: vi.fn(),
            }
            this.bufferSources.push(node)
            return node
        }

        createStereoPanner() {
            const node = {
                ...this.makeBase('panner'),
                pan: makeMockAudioParam(0),
            }
            this.panners.push(node)
            return node
        }
    }

    return { MockAudioContext, instances }
}

function createMemoryStorage() {
    const map = new Map<string, string>()
    return {
        get length() {
            return map.size
        },
        key(index: number) {
            return Array.from(map.keys())[index] ?? null
        },
        getItem(key: string) {
            return map.has(key) ? (map.get(key) ?? null) : null
        },
        setItem(key: string, value: string) {
            map.set(key, String(value))
        },
        removeItem(key: string) {
            map.delete(key)
        },
        clear() {
            map.clear()
        },
    }
}

function createMockVisibilityDocument() {
    const listeners = new Map<string, Set<() => void>>()
    const doc = {
        hidden: false,
        addEventListener: vi.fn((event: string, fn: () => void) => {
            if (!listeners.has(event)) listeners.set(event, new Set())
            listeners.get(event)?.add(fn)
        }),
        removeEventListener: vi.fn((event: string, fn: () => void) => {
            listeners.get(event)?.delete(fn)
        }),
        dispatchVisibilityChange(nextHidden: boolean) {
            doc.hidden = nextHidden
            for (const fn of listeners.get('visibilitychange') ?? []) {
                fn()
            }
        },
    }
    return doc
}

describe('core/audio', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
        vi.useRealTimers()
        stopAmbientTheme()
        bgmEngine.stopBgm()
        stopSound()
        audioEngine.setMuted(false)
        setMasterVolume(0.7)
        setSfxVolume(DEFAULT_SFX_VOLUME)
        setBgmVolume(DEFAULT_BGM_VOLUME)
        setMusicEnabled(false)
        setJukeboxMood('auto')
        selectStudioTrack(null)
        if (getStudioShuffle()) toggleStudioShuffle()
        setAmbienceScene('auto')
        setAmbienceVolume(DEFAULT_AMBIENCE_VOLUME)
        stopAmbientTheme()
        useHapticsStore.getState().setEnabled(true)
        walletStore.getState().setAudioPrefs({
            soundMuted: false,
            volume: 0.7,
            sfxVolume: DEFAULT_SFX_VOLUME,
            bgmVolume: DEFAULT_BGM_VOLUME,
            bgmEnabled: false,
            bgmMuted: true,
            reducedMotion: false,
        })
    })

    it('maps every AUDIO_MANIFEST key (including slotKick, 6 studio Foley cues, and orchestral MP3 stingers) to an existing non-empty file under public/', () => {
        const entries = Object.entries(AUDIO_MANIFEST) as Array<[AudioEvent, string]>
        expect(entries.length).toBeGreaterThanOrEqual(71)
        expect(AUDIO_MANIFEST.slotKick).toBe('/audio/slots/spinStart.wav')
        expect(AUDIO_MANIFEST.bigwin).toBe('/audio/studio/stingers/fanfare-epic.mp3')
        expect(AUDIO_MANIFEST.bonusTransform).toBe('/audio/studio/stingers/bonus-magic.mp3')
        expect(AUDIO_MANIFEST.mahjongTile).toBe('/audio/foley/mahjongTile.wav')
        expect(AUDIO_MANIFEST.cardPeel).toBe('/audio/foley/cardPeel.wav')
        expect(AUDIO_MANIFEST.derbyBell).toBe('/audio/foley/derbyBell.wav')
        expect(AUDIO_MANIFEST.crowdCheer).toBe('/audio/foley/crowdCheer.wav')
        expect(AUDIO_MANIFEST.goldFlip).toBe('/audio/foley/goldFlip.wav')
        expect(AUDIO_MANIFEST.diceTower).toBe('/audio/foley/diceTower.wav')

        for (const [event, webPath] of entries) {
            expect(webPath.startsWith('/audio/'), `${event} should start with /audio/`).toBe(true)
            const diskPath = join(PUBLIC_DIR, webPath.replace(/^\/+/, ''))
            expect(existsSync(diskPath), `Missing audio asset for ${event}: ${diskPath}`).toBe(true)
            const size = statSync(diskPath).size
            expect(size, `Empty audio asset for ${event}: ${diskPath}`).toBeGreaterThan(0)
        }
    })

    it('verifies every .wav in AUDIO_MANIFEST has valid 44.1kHz stereo PCM headers and remastered studio Foley packs satisfy headroom / zero-DC / fade specs', () => {
        const seen = new Set<string>()
        const remasteredDirs = ['/audio/slots/', '/audio/common/', '/audio/plinko/', '/audio/foley/']
        let remasteredCount = 0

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
            expect(header.sampleRate, `${event} 44.1kHz sample rate`).toBe(44100)
            expect(header.bitsPerSample, `${event} bit depth`).toBe(16)
            expect(header.dataSize, `${event} non-empty PCM data`).toBeGreaterThan(0)

            if (remasteredDirs.some((dir) => webPath.startsWith(dir))) {
                remasteredCount += 1

                // Audit raw 16-bit stereo samples: clean headroom (< -1 dBFS), near-zero DC, smooth zero-crossing edges
                const dataStart = buf.indexOf(Buffer.from('data', 'ascii')) + 8
                const totalSamples = Math.floor(header.dataSize / 2)
                let peakAbs = 0
                let sumL = 0
                let sumR = 0
                let diffEnergy = 0
                for (let i = 0; i < totalSamples; i += 2) {
                    const l = buf.readInt16LE(dataStart + i * 2) / 32768
                    const r = buf.readInt16LE(dataStart + (i + 1) * 2) / 32768
                    const absMax = Math.max(Math.abs(l), Math.abs(r))
                    if (absMax > peakAbs) peakAbs = absMax
                    sumL += l
                    sumR += r
                    diffEnergy += (l - r) * (l - r)
                }
                const frames = totalSamples / 2
                const dcMax = Math.max(Math.abs(sumL / frames), Math.abs(sumR / frames))
                const firstAbs = Math.max(
                    Math.abs(buf.readInt16LE(dataStart) / 32768),
                    Math.abs(buf.readInt16LE(dataStart + 2) / 32768),
                )
                const lastOffset = dataStart + (totalSamples - 2) * 2
                const lastAbs = Math.max(
                    Math.abs(buf.readInt16LE(lastOffset) / 32768),
                    Math.abs(buf.readInt16LE(lastOffset + 2) / 32768),
                )

                expect(peakAbs, `${event} headroom peak <= 0.90`).toBeLessThanOrEqual(0.90)
                expect(peakAbs, `${event} audible non-silent peak`).toBeGreaterThan(0.25)
                expect(dcMax, `${event} near-zero DC offset`).toBeLessThan(0.005)
                expect(firstAbs, `${event} smooth fade-in start`).toBeLessThan(0.01)
                expect(lastAbs, `${event} smooth fade-out end`).toBeLessThan(0.01)
                expect(diffEnergy, `${event} subtle stereo width`).toBeGreaterThan(0)
            }
        }
        expect(seen.size).toBeGreaterThanOrEqual(50)
        expect(remasteredCount).toBeGreaterThanOrEqual(35)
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

    it('persists independent mix controls (masterVolume, sfxVolume, bgmVolume) via storage boundary and exposes accurate getters & getAudioMixState snapshots', () => {
        vi.stubGlobal('localStorage', createMemoryStorage())

        setMasterVolume(0.78)
        setSfxVolume(0.45)
        setBgmVolume(0.62)
        setMusicEnabled(true)

        expect(getMasterVolume()).toBe(0.78)
        expect(getSfxVolume()).toBe(0.45)
        expect(getBgmVolume()).toBe(0.62)
        expect(audioEngine.getMasterVolume()).toBe(0.78)
        expect(audioEngine.getSfxVolume()).toBe(0.45)
        expect(audioEngine.getBgmVolume()).toBe(0.62)

        expect(getAudioMixState()).toMatchObject({
            muted: false,
            masterVolume: 0.78,
            sfxVolume: 0.45,
            bgmVolume: 0.62,
            musicVolume: 0.62,
            musicEnabled: true,
            activeTheme: null,
            jukeboxMood: 'auto',
            selectedTrackId: null,
            shuffle: false,
            ambienceVolume: DEFAULT_AMBIENCE_VOLUME,
            ambienceScene: 'auto',
        })

        // Verify persisted via readStorage/writeStorage under AUDIO_MIX_STORAGE_KEY
        const persisted = readStorage<{
            masterVolume: number
            sfxVolume: number
            bgmVolume: number
            musicVolume: number
            musicEnabled: boolean
            ambienceVolume: number
            ambienceScene: AmbienceSceneId
            shuffle: boolean
        } | null>(
            AUDIO_MIX_STORAGE_KEY,
            null,
        )
        expect(persisted).toMatchObject({
            masterVolume: 0.78,
            sfxVolume: 0.45,
            bgmVolume: 0.62,
            musicVolume: 0.62,
            musicEnabled: true,
            ambienceVolume: DEFAULT_AMBIENCE_VOLUME,
            ambienceScene: 'auto',
            shuffle: false,
        })

        // Clamps out-of-range finite inputs to [0, 1] and ignores non-finite values
        setMasterVolume(1.8)
        expect(getMasterVolume()).toBe(1)
        setMasterVolume(-0.3)
        expect(getMasterVolume()).toBe(0)
        setMasterVolume(Number.NaN)
        expect(getMasterVolume()).toBe(0)

        setSfxVolume(2.5)
        expect(getAudioMixState().sfxVolume).toBe(1)
        setSfxVolume(-0.4)
        expect(getAudioMixState().sfxVolume).toBe(0)
        setSfxVolume(Number.NaN)
        expect(getAudioMixState().sfxVolume).toBe(0)

        setMusicVolume(1.9)
        expect(getAudioMixState().musicVolume).toBe(1)
        expect(getBgmVolume()).toBe(1)
        setMusicVolume(-0.2)
        expect(getAudioMixState().musicVolume).toBe(0)
        setMusicVolume(Number.POSITIVE_INFINITY)
        expect(getAudioMixState().musicVolume).toBe(0)

        setMusicEnabled(false)
        expect(getAudioMixState().musicEnabled).toBe(false)
        expect(walletStore.getState().bgmEnabled).toBe(false)
    })

    it('routes SFX through sfxGain -> 12kHz lowpass polish -> DynamicsCompressorNode(-6, 12, 4) -> masterGain and ambient through musicGain -> masterGain', () => {
        const { MockAudioContext, instances } = createMockAudioContextClass()
        vi.stubGlobal('AudioContext', MockAudioContext)

        setMasterVolume(0.7)
        setSfxVolume(0.8)
        setMusicVolume(0.4)
        setMusicEnabled(true)

        playSound('slotStop')
        startAmbientTheme('olympus')

        expect(instances.length).toBe(1)
        const ctx = instances[0]
        const [masterGain, sfxGain, musicGain] = ctx.gains
        expect(ctx.compressors.length).toBe(1)
        const limiter = ctx.compressors[0]
        const sfxPolish = ctx.filters[0]

        // Soft studio limiter calibration (-6 dB threshold, knee 12, ratio 4) + 12 kHz polish
        expect(sfxPolish.type).toBe('lowpass')
        expect(sfxPolish.frequency.value).toBe(12000)
        expect(limiter.threshold.value).toBe(-6)
        expect(limiter.knee.value).toBe(12)
        expect(limiter.ratio.value).toBe(4)

        // Independent bus graph topology
        expect(masterGain.connectedTo).toContain(ctx.destination)
        expect(sfxGain.connectedTo).toContain(sfxPolish)
        expect(sfxPolish.connectedTo).toContain(limiter)
        expect(limiter.connectedTo).toContain(masterGain)
        expect(musicGain.connectedTo).toContain(masterGain)

        // Independent gain control updates each bus without disturbing the other
        setSfxVolume(0.25)
        expect(sfxGain.gain.value).toBeCloseTo(0.25, 4)
        expect(musicGain.gain.value).toBeCloseTo(0.4, 4)

        setMusicVolume(0.7)
        expect(sfxGain.gain.value).toBeCloseTo(0.25, 4)
        expect(musicGain.gain.value).toBeCloseTo(0.7, 4)

        // Rapid burst of Instant spins & coin showers stays routed safely without throwing
        for (let i = 0; i < 12; i += 1) {
            expect(() => playSound('slotKick')).not.toThrow()
            expect(() => playSound('slotStop', { step: i })).not.toThrow()
            expect(() => playSound('slotCoinShower', { step: i })).not.toThrow()
        }
    })

    it('supports dynamic BGM tension ducking (bgmEngine.setTensionDuck) on both Howler BGM and ambient low-pass beds', () => {
        const { MockAudioContext, instances } = createMockAudioContextClass()
        vi.stubGlobal('AudioContext', MockAudioContext)

        walletStore.getState().setAudioPrefs({ soundMuted: false, bgmEnabled: true, bgmMuted: false, volume: 0.7 })
        setMusicEnabled(true)
        setBgmVolume(DEFAULT_BGM_VOLUME)

        vi.spyOn(Howl.prototype, 'load').mockImplementation(function (this: Howl) {
            return this
        })
        vi.spyOn(Howl.prototype, 'play').mockReturnValue(303)
        const fadeSpy = vi.spyOn(Howl.prototype, 'fade').mockImplementation(function (this: Howl) {
            return this
        })
        vi.spyOn(Howl.prototype, 'volume').mockReturnValue(0.18 as unknown as Howl)

        bgmEngine.playSlotBgm('olympus', 'idle')
        startAmbientTheme('olympus')
        fadeSpy.mockClear()

        const ctx = instances[0]
        const musicGain = ctx.gains[2]
        const ambientFilter = ctx.filters[ctx.filters.length - 1]
        const normalCutoff = AMBIENT_THEME_PRESETS.olympus.filterHz

        expect(bgmEngine.isTensionDucked()).toBe(false)
        expect(ambientFilter.frequency.value).toBe(normalCutoff)

        // Activate tension ducking (e.g., 2-scatter tease)
        bgmEngine.setTensionDuck(true)
        expect(bgmEngine.isTensionDucked()).toBe(true)
        expect(fadeSpy).toHaveBeenCalledTimes(1)
        const [, duckTarget] = fadeSpy.mock.calls[0]
        expect(duckTarget).toBeLessThan(0.18)
        expect(ambientFilter.frequency.value).toBeLessThan(normalCutoff)
        expect(musicGain.gain.value).toBeLessThan(DEFAULT_BGM_VOLUME)

        // Idempotent when called again while active
        bgmEngine.setTensionDuck(true)
        expect(fadeSpy).toHaveBeenCalledTimes(1)

        // Release tension ducking -> smoothly restores BGM volume and ambient cutoff
        bgmEngine.setTensionDuck(false)
        expect(bgmEngine.isTensionDucked()).toBe(false)
        expect(fadeSpy).toHaveBeenCalledTimes(2)
        const [, restoreTarget] = fadeSpy.mock.calls[1]
        expect(restoreTarget).toBeCloseTo(0.18, 4)
        expect(ambientFilter.frequency.value).toBe(normalCutoff)
        expect(musicGain.gain.value).toBeCloseTo(DEFAULT_BGM_VOLUME, 4)
    })

    it('plays loaded WAVs cleanly without stacking redundant synth voices and uses warm sine/triangle FM fallback when unloaded', () => {
        const { MockAudioContext, instances } = createMockAudioContextClass()
        vi.stubGlobal('AudioContext', MockAudioContext)

        vi.spyOn(Howl.prototype, 'load').mockImplementation(function (this: Howl) {
            return this
        })
        vi.spyOn(Howl.prototype, 'play').mockReturnValue(404)
        const stateSpy = vi.spyOn(Howl.prototype, 'state').mockReturnValue('loaded')

        // When WAV is already loaded, Howler plays the remastered WAV cleanly without spawning synth fallback
        expect(playSound('slotKick')).toBe(404)
        expect(playSound('slotStop')).toBe(404)
        expect(instances.length).toBe(0)

        // When WAV is still loading / unloaded, warm triangle/sine FM bell + filtered noise fallback engages
        stateSpy.mockReturnValue('loading')
        playSound('slotKick')
        playSound('slotCascade', { step: 4 })
        playSound('slotScatter', { rate: 1.26 })
        playSound('slotSlam')
        playSound('win')

        expect(instances.length).toBe(1)
        const ctx = instances[0]
        expect(ctx.oscillators.length).toBeGreaterThanOrEqual(8)
        for (const osc of ctx.oscillators) {
            expect(['sine', 'triangle']).toContain(osc.type)
        }
    })

    it('manages generative ambient theme beds across all 6 moods, auto-pauses on document.hidden, and stops cleanly on mute or stopAmbientTheme', () => {
        const { MockAudioContext, instances } = createMockAudioContextClass()
        const mockDoc = createMockVisibilityDocument()
        vi.stubGlobal('AudioContext', MockAudioContext)
        vi.stubGlobal('document', mockDoc)

        setMusicVolume(0.5)
        setMusicEnabled(true)

        const themes: AmbientThemeId[] = ['olympus', 'western', 'samurai', 'casino', 'vault', 'candy']
        for (const theme of themes) {
            const preset = AMBIENT_THEME_PRESETS[theme]
            expect(preset.filterHz).toBeGreaterThanOrEqual(420)
            expect(preset.filterHz).toBeLessThanOrEqual(680)

            startAmbientTheme(theme)
            expect(getAudioMixState().activeTheme).toBe(theme)

            const ctx = instances[0]
            const latestFilter = ctx.filters[ctx.filters.length - 1]
            expect(latestFilter.type).toBe('lowpass')
            expect(latestFilter.frequency.value).toBe(preset.filterHz)
        }

        // Alias & unknown theme normalization
        expect(resolveAmbientTheme('gates-ascent')).toBe('olympus')
        expect(resolveAmbientTheme('dust-rail')).toBe('western')
        expect(resolveAmbientTheme('blue-samurai')).toBe('samurai')
        expect(resolveAmbientTheme('vault-rush')).toBe('vault')
        expect(resolveAmbientTheme('gummy-drops')).toBe('candy')
        expect(resolveAmbientTheme('unknown-floor')).toBe('casino')

        const ctx = instances[0]
        const musicGain = ctx.gains[2]
        const activeOscCountBeforeHide = ctx.oscillators.length

        // Tab hidden -> auto-pauses ambient bed cleanly while keeping activeTheme for resume
        mockDoc.dispatchVisibilityChange(true)
        expect(musicGain.gain.value).toBe(0)
        expect(getAudioMixState().activeTheme).toBe('candy')
        expect(ctx.oscillators[activeOscCountBeforeHide - 1].stop).toHaveBeenCalled()

        // Tab visible again -> resumes ambient pad cleanly
        mockDoc.dispatchVisibilityChange(false)
        expect(ctx.oscillators.length).toBeGreaterThan(activeOscCountBeforeHide)
        expect(musicGain.gain.value).toBeCloseTo(0.5, 4)

        // Mute stops ambient bed cleanly
        const oscBeforeMute = ctx.oscillators[ctx.oscillators.length - 1]
        audioEngine.setMuted(true)
        expect(oscBeforeMute.stop).toHaveBeenCalled()
        expect(getAudioMixState().muted).toBe(true)
        expect(getAudioMixState().activeTheme).toBeNull()

        // Unmute, restart a theme, then stopAmbientTheme() stops oscillators and clears activeTheme
        audioEngine.setMuted(false)
        startAmbientTheme('vault')
        expect(getAudioMixState().activeTheme).toBe('vault')
        const vaultOsc = ctx.oscillators[ctx.oscillators.length - 1]

        stopAmbientTheme()
        expect(vaultOsc.stop).toHaveBeenCalled()
        expect(getAudioMixState().activeTheme).toBeNull()
    })

    it('synthesizes upgraded deterministic Foley cues (card, chip, slotStop, slotAnticipation, slotCoinShower, slotJackpot, bigwin, thunder, katana, duel) with repeatable LCG noise buffers', () => {
        const mock1 = createMockAudioContextClass()
        vi.stubGlobal('AudioContext', mock1.MockAudioContext)

        const cues: AudioEvent[] = [
            'card',
            'chip',
            'slotStop',
            'slotAnticipation',
            'slotCoinShower',
            'slotJackpot',
            'bigwin',
            'thunder',
            'katana',
            'duel',
        ]

        for (const cue of cues) {
            expect(() => playSound(cue)).not.toThrow()
        }

        const ctx1 = mock1.instances[0]
        // Deterministic white + pink noise buffers created once and populated in [-1, 1]
        expect(ctx1.buffers.length).toBe(2)
        const whiteSamples1 = Array.from(ctx1.buffers[0].getChannelData(0).slice(0, 64))
        const pinkSamples1 = Array.from(ctx1.buffers[1].getChannelData(0).slice(0, 64))
        for (const sample of [...whiteSamples1, ...pinkSamples1]) {
            expect(Number.isFinite(sample)).toBe(true)
            expect(sample).toBeGreaterThanOrEqual(-1)
            expect(sample).toBeLessThanOrEqual(1)
        }
        // Non-constant signal (actual noise energy)
        expect(new Set(whiteSamples1).size).toBeGreaterThan(32)
        expect(new Set(pinkSamples1).size).toBeGreaterThan(32)

        // Both noise bursts and oscillator voices were scheduled for the Foley/fanfare cues
        expect(ctx1.bufferSources.length).toBeGreaterThanOrEqual(10)
        expect(ctx1.oscillators.length).toBeGreaterThanOrEqual(20)

        // Verify slotAnticipation scales tension frequencies upward with rate
        const oscBeforeLow = ctx1.oscillators.length
        playSound('slotAnticipation', { rate: 0.9 })
        const lowFreq = ctx1.oscillators[oscBeforeLow].frequency.setValueAtTime.mock.calls[0][0] as number

        const oscBeforeHigh = ctx1.oscillators.length
        playSound('slotAnticipation', { rate: 1.6 })
        const highFreq = ctx1.oscillators[oscBeforeHigh].frequency.setValueAtTime.mock.calls[0][0] as number
        expect(highFreq).toBeGreaterThan(lowFreq)

        // Re-initializing with a fresh AudioContext produces bit-identical deterministic LCG noise
        const mock2 = createMockAudioContextClass()
        vi.stubGlobal('AudioContext', mock2.MockAudioContext)
        playSound('thunder')
        const ctx2 = mock2.instances[0]
        const whiteSamples2 = Array.from(ctx2.buffers[0].getChannelData(0).slice(0, 64))
        const pinkSamples2 = Array.from(ctx2.buffers[1].getChannelData(0).slice(0, 64))
        expect(whiteSamples2).toEqual(whiteSamples1)
        expect(pinkSamples2).toEqual(pinkSamples1)
    })

    it('remains completely safe in jsdom/SSR environments with no AudioContext or window', () => {
        vi.stubGlobal('window', undefined)
        vi.stubGlobal('AudioContext', undefined)
        vi.stubGlobal('webkitAudioContext', undefined)

        expect(() => setSfxVolume(0.6)).not.toThrow()
        expect(() => setMusicVolume(0.3)).not.toThrow()
        expect(() => setMusicEnabled(true)).not.toThrow()
        expect(() => startAmbientTheme('samurai')).not.toThrow()
        expect(getAudioMixState()).toMatchObject({
            muted: false,
            masterVolume: 0.7,
            sfxVolume: 0.6,
            bgmVolume: 0.3,
            musicVolume: 0.3,
            musicEnabled: true,
            activeTheme: 'samurai',
            jukeboxMood: 'auto',
        })
        expect(sampleAudioSpectrum(24)).toBeInstanceOf(Uint8Array)
        expect(sampleAudioSpectrum(24)).toHaveLength(24)

        for (const cue of ['slotKick', 'card', 'chip', 'slotStop', 'slotAnticipation', 'slotCoinShower', 'slotJackpot', 'bigwin', 'thunder', 'katana', 'duel'] as const) {
            expect(() => playSound(cue, { rate: 1.1, pan: 0.2 })).not.toThrow()
        }

        expect(() => bgmEngine.setTensionDuck(true)).not.toThrow()
        expect(() => bgmEngine.setTensionDuck(false)).not.toThrow()
        expect(() => bgmEngine.duck(900)).not.toThrow()
        expect(() => stopAmbientTheme()).not.toThrow()
        expect(getAudioMixState().activeTheme).toBeNull()
        expect(() => stopSound()).not.toThrow()
    })

    it('provides 5 distinct procedural WebAudio studio BGM theme profiles and layered Foley cues (reelClack, tensionPulse, megaFanfare)', () => {
        const { MockAudioContext, instances } = createMockAudioContextClass()
        vi.stubGlobal('AudioContext', MockAudioContext)

        setMusicVolume(0.5)
        setMusicEnabled(true)

        const studioIds: StudioBgmThemeId[] = [
            'cyber-tokyo',
            'mythic-olympus',
            'macau-velvet',
            'neon-showtime',
            'western-frontier',
        ]
        const filterCutoffs = new Set<number>()
        const keySignatures = new Set<string>()

        for (const id of studioIds) {
            const profile = STUDIO_BGM_THEMES[id]
            expect(profile).toBeDefined()
            expect(profile.id).toBe(id)
            expect(profile.bpm).toBeGreaterThanOrEqual(80)
            expect(profile.preset.filterHz).toBeGreaterThanOrEqual(420)
            expect(profile.preset.filterHz).toBeLessThanOrEqual(680)
            filterCutoffs.add(profile.preset.filterHz)
            keySignatures.add(profile.keySignature)

            const started = startStudioBgmTheme(id)
            expect(started.id).toBe(id)
            expect(getAudioMixState().activeTheme).toBe(id)
            expect(resolveAmbientTheme(id)).toBe(id)
        }

        // All 5 profiles have distinct spectral cutoffs and musical keys
        expect(filterCutoffs.size).toBe(5)
        expect(keySignatures.size).toBe(5)

        // Wave 12 slug routing to studio BGM themes & folders
        expect(resolveStudioBgmTheme('cyber-kitsune').id).toBe('cyber-tokyo')
        expect(resolveStudioBgmTheme('valkyrie-frost').id).toBe('mythic-olympus')
        expect(resolveStudioBgmTheme('craps-live').id).toBe('macau-velvet')
        expect(resolveStudioBgmTheme('skin-roulette').id).toBe('neon-showtime')
        expect(resolveStudioBgmTheme('wanted-revelation').id).toBe('western-frontier')
        expect(resolveGameBgmFolder('cyber-kitsune')).toBe('cyber')
        expect(resolveGameBgmFolder('valkyrie-frost')).toBe('mythic')
        expect(resolveGameBgmFolder('craps-live')).toBe('games/dice')
        expect(resolveGameBgmFolder('skin-roulette')).toBe('games/roulette')

        // Synthesize layered mechanical reelClack, tensionPulse riser, and megaFanfare brass fanfare
        const ctx = instances[0]
        const oscBefore = ctx.oscillators.length
        const bufBefore = ctx.bufferSources.length

        expect(() => playSound('reelClack', { step: 2 })).not.toThrow()
        expect(() => playSound('tensionPulse', { rate: 1.25 })).not.toThrow()
        expect(() => playSound('megaFanfare')).not.toThrow()

        // Verify substantial multi-layered procedural oscillators + filtered noise bursts were spawned
        expect(ctx.oscillators.length - oscBefore).toBeGreaterThanOrEqual(20)
        expect(ctx.bufferSources.length - bufBefore).toBeGreaterThanOrEqual(3)

        stopAmbientTheme()
        expect(getAudioMixState().activeTheme).toBeNull()
    })

    describe('Zero-8-Bit & Studio Media Regression Suite (v2.17.0)', () => {
        function collectFilesRecursive(dir: string): string[] {
            if (!existsSync(dir)) return []
            const results: string[] = []
            for (const entry of readdirSync(dir)) {
                const full = join(dir, entry)
                if (statSync(full).isDirectory()) {
                    results.push(...collectFilesRecursive(full))
                } else {
                    results.push(full)
                }
            }
            return results
        }

        function assertValidMp3Header(diskPath: string, label: string) {
            expect(existsSync(diskPath), `Missing MP3 asset (${label}): ${diskPath}`).toBe(true)
            const buf = readFileSync(diskPath)
            expect(buf.byteLength, `MP3 too small (${label})`).toBeGreaterThan(4096)
            const isId3 = buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33
            const isMpegSync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0
            expect(isId3 || isMpegSync, `${label} must have valid ID3 or MPEG sync header`).toBe(true)
        }

        it('guarantees zero legacy 8-bit chiptune / NES assets on disk and zero square/sawtooth literals in src/core/audio.ts', () => {
            // 1. public/audio/bgm directory must not exist
            expect(existsSync(join(PUBLIC_DIR, 'audio', 'bgm'))).toBe(false)

            // 2. Zero NES audio files anywhere in public/audio
            const allAudioFiles = collectFilesRecursive(join(PUBLIC_DIR, 'audio'))
            const nesFiles = allAudioFiles.filter((filePath) => /nes/i.test(filePath.split('/').pop() ?? ''))
            expect(nesFiles).toEqual([])

            // 3. Zero square or sawtooth oscillator waveform literals and zero /audio/bgm/ refs in src/core/audio.ts
            const audioSrc = readFileSync(resolve(process.cwd(), 'src', 'core', 'audio.ts'), 'utf8')
            expect(audioSrc).not.toMatch(/['"`]square['"`]/i)
            expect(audioSrc).not.toMatch(/['"`]sawtooth['"`]/i)
            expect(audioSrc).not.toContain('/audio/bgm/')
        })

        it('validates all 14 real CC0-1.0 studio MP3 tracks, 3 orchestral stingers, 3 room ambience WAV beds, and 6 new Foley WAV cues on disk', () => {
            expect(STUDIO_JUKEBOX_TRACKS).toHaveLength(14)
            expect(getStudioJukeboxTracks()).toHaveLength(14)
            expect(audioEngine.getStudioJukeboxTracks()).toHaveLength(14)

            // Validate all 14 studio tracks & their bonus tracks
            const seenTrackIds = new Set<string>()
            for (const track of STUDIO_JUKEBOX_TRACKS) {
                expect(seenTrackIds.has(track.id)).toBe(false)
                seenTrackIds.add(track.id)
                expect(track.src.startsWith('/audio/studio/')).toBe(true)
                expect(track.bonusSrc.startsWith('/audio/studio/')).toBe(true)
                expect(track.bpm).toBeGreaterThanOrEqual(75)
                expect(track.bpm).toBeLessThanOrEqual(150)
                expect(track.accentHex).toMatch(/^#[0-9A-Fa-f]{6}$/)
                expect(track.categoryTags.length).toBeGreaterThan(0)
                assertValidMp3Header(join(PUBLIC_DIR, track.src.replace(/^\/+/, '')), track.id)
                assertValidMp3Header(join(PUBLIC_DIR, track.bonusSrc.replace(/^\/+/, '')), `${track.id}:bonus`)
            }

            // Validate all 3 orchestral stingers
            for (const [key, webPath] of Object.entries(STUDIO_STINGERS)) {
                assertValidMp3Header(join(PUBLIC_DIR, webPath.replace(/^\/+/, '')), `stinger:${key}`)
            }

            // Validate all 3 room ambience WAV beds
            const ambienceFiles = [
                '/audio/ambience/macau-lounge.wav',
                '/audio/ambience/neon-rain.wav',
                '/audio/ambience/arena-crowd.wav',
            ]
            for (const webPath of ambienceFiles) {
                const diskPath = join(PUBLIC_DIR, webPath.replace(/^\/+/, ''))
                expect(existsSync(diskPath), `Missing ambience file: ${diskPath}`).toBe(true)
                const header = parseWavHeader(readFileSync(diskPath))
                expect(header.riff).toBe('RIFF')
                expect(header.wave).toBe('WAVE')
                expect(header.audioFormat).toBe(1)
                expect(header.channels).toBe(2)
                expect(header.sampleRate).toBe(44100)
                expect(header.bitsPerSample).toBe(16)
                expect(header.dataSize).toBeGreaterThan(0)
            }

            // Validate all 6 new Foley WAV cues
            const foleyEvents: AudioEvent[] = [
                'mahjongTile',
                'cardPeel',
                'derbyBell',
                'crowdCheer',
                'goldFlip',
                'diceTower',
            ]
            for (const evt of foleyEvents) {
                const webPath = AUDIO_MANIFEST[evt]
                expect(webPath).toBe(`/audio/foley/${evt}.wav`)
                const diskPath = join(PUBLIC_DIR, webPath.replace(/^\/+/, ''))
                expect(existsSync(diskPath), `Missing Foley file: ${diskPath}`).toBe(true)
                const header = parseWavHeader(readFileSync(diskPath))
                expect(header.riff).toBe('RIFF')
                expect(header.wave).toBe('WAVE')
                expect(header.channels).toBe(2)
                expect(header.sampleRate).toBe(44100)
                expect(header.dataSize).toBeGreaterThan(0)
                expect(() => playSound(evt)).not.toThrow()
            }
        })

        it('keeps spawnAmbientRig padGain effectively silent (<= 0.0001) so zero synth drone overlaps studio MP3 playback', () => {
            const { MockAudioContext, instances } = createMockAudioContextClass()
            vi.stubGlobal('AudioContext', MockAudioContext)

            setMusicVolume(0.6)
            setMusicEnabled(true)
            startAmbientTheme('olympus')

            expect(instances.length).toBe(1)
            const ctx = instances[0]
            // gains: [0]=masterGain, [1]=sfxGain, [2]=musicGain, [3]=padGain
            const padGain = ctx.gains[3]
            expect(padGain).toBeDefined()
            expect(padGain.gain.value).toBeLessThanOrEqual(0.0001)
        })

        it('supports studio track switching, deterministic shuffle, 3-channel ambience persistence, reactive subscriptions, and audio-reactive spectrum sampling', () => {
            vi.stubGlobal('localStorage', createMemoryStorage())
            vi.spyOn(Howl.prototype, 'load').mockImplementation(function (this: Howl) {
                return this
            })
            vi.spyOn(Howl.prototype, 'play').mockReturnValue(707)
            vi.spyOn(Howl.prototype, 'fade').mockImplementation(function (this: Howl) {
                return this
            })

            const notifications = vi.fn()
            const unsub = subscribeAudioMix(notifications)

            // Verify non-8-bit jukebox mood labels
            expect(JUKEBOX_MOODS.find((m) => m.id === 'lounge')?.label).toBe('Macau Velvet Lounge')
            expect(JUKEBOX_MOODS.find((m) => m.id === 'arcade')?.label).toBe('Neon Club & Synth')
            expect(JUKEBOX_MOODS.find((m) => m.id === 'anime')?.label).toBe('Imperial Silk & Cinema')
            expect(JUKEBOX_MOODS.find((m) => m.id === 'jazz')?.label).toBe('Midnight Jazz & Blues')

            setMusicEnabled(true)
            bgmEngine.startBgm('olympus', 'idle')
            expect(getCurrentStudioTrack().id).toBe('olympus-cinema')
            expect(getAudioMixState().isPlaying).toBe(true)

            // Select an explicit track and verify next/prev wrap & persistence
            const picked = selectStudioTrack('tokyo-synthwave')
            expect(picked.id).toBe('tokyo-synthwave')
            expect(getCurrentStudioTrack().id).toBe('tokyo-synthwave')
            expect(getAudioMixState().selectedTrackId).toBe('tokyo-synthwave')

            const nextTrack = nextStudioTrack()
            expect(nextTrack.id).toBe('neon-club')
            expect(audioEngine.getCurrentStudioTrack().id).toBe('neon-club')

            const prevTrack = prevStudioTrack()
            expect(prevTrack.id).toBe('tokyo-synthwave')

            // Deterministic shuffle toggle & track hopping (zero Math.random)
            expect(getStudioShuffle()).toBe(false)
            expect(toggleStudioShuffle()).toBe(true)
            expect(audioEngine.getStudioShuffle()).toBe(true)
            const shuffledNext = nextStudioTrack()
            expect(shuffledNext.id).not.toBe('tokyo-synthwave')
            const backFromShuffle = prevStudioTrack()
            expect(backFromShuffle.id).toBe('tokyo-synthwave')

            // Passing null restores Auto-Match Game
            const autoTrack = selectStudioTrack(null)
            expect(getAudioMixState().selectedTrackId).toBeNull()
            expect(autoTrack.id).toBe('olympus-cinema')

            // 3-channel Room Ambience scene & volume controls + storage persistence
            expect(AMBIENCE_SCENES.map((s) => s.id)).toEqual([
                'auto',
                'macau-lounge',
                'neon-rain',
                'arena-crowd',
                'off',
            ])
            setAmbienceScene('neon-rain')
            setAmbienceVolume(0.42)
            expect(getAmbienceScene()).toBe('neon-rain')
            expect(getAmbienceVolume()).toBe(0.42)
            expect(audioEngine.getAmbienceScene()).toBe('neon-rain')
            expect(audioEngine.getAmbienceVolume()).toBe(0.42)
            expect(getAudioMixState().activeAmbienceFile).toBe('/audio/ambience/neon-rain.wav')

            const persisted = readStorage<{
                ambienceVolume?: number
                ambienceScene?: AmbienceSceneId
                shuffle?: boolean
                selectedTrackId?: string | null
            } | null>(AUDIO_MIX_STORAGE_KEY, null)
            expect(persisted).toMatchObject({
                ambienceVolume: 0.42,
                ambienceScene: 'neon-rain',
                shuffle: true,
                selectedTrackId: null,
            })

            // Setting scene to 'off' or volume to 0 silences room ambience cleanly
            setAmbienceScene('off')
            expect(getAudioMixState().activeAmbienceFile).toBeNull()
            setAmbienceScene('macau-lounge')
            expect(getAudioMixState().activeAmbienceFile).toBe('/audio/ambience/macau-lounge.wav')
            setAmbienceVolume(0)
            expect(getAudioMixState().activeAmbienceFile).toBeNull()

            // sampleAudioSpectrum(24) returns smooth musical values when playing and zeros when muted
            setAmbienceVolume(0.3)
            const activeSpectrum = sampleAudioSpectrum(24)
            expect(activeSpectrum).toBeInstanceOf(Uint8Array)
            expect(activeSpectrum).toHaveLength(24)
            const maxEnergy = Math.max(...Array.from(activeSpectrum))
            expect(maxEnergy).toBeGreaterThan(0)
            expect(maxEnergy).toBeLessThanOrEqual(255)

            audioEngine.setMuted(true)
            const mutedSpectrum = audioEngine.sampleAudioSpectrum(24)
            expect(mutedSpectrum).toHaveLength(24)
            expect(Math.max(...Array.from(mutedSpectrum))).toBe(0)

            expect(notifications.mock.calls.length).toBeGreaterThan(5)
            unsub()
            const callsAfterUnsub = notifications.mock.calls.length
            setAmbienceVolume(0.2)
            expect(notifications.mock.calls.length).toBe(callsAfterUnsub)
        })
    })
})

describe('core/haptics', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
        useHapticsStore.getState().setEnabled(true)
        walletStore.getState().setAudioPrefs({ reducedMotion: false })
    })

    it('triggers exact tactile vibration patterns when supported and enabled', () => {
        const vibrate = vi.fn(() => true)
        vi.stubGlobal('navigator', { vibrate })
        vi.stubGlobal('window', { matchMedia: vi.fn(() => ({ matches: false })) })

        expect(isHapticsSupported()).toBe(true)

        const expected: Record<HapticPattern, number | number[]> = {
            tap: 10,
            spinKick: 12,
            reelStop: 14,
            slamStop: 26,
            cascade: 18,
            scatter: [22, 40, 32],
            teasePulse: [18, 85, 22, 65, 30],
            win: [24, 30, 36],
            bigWin: [35, 25, 55, 25, 85, 35, 130],
            mineBoom: [110, 35, 170],
            allIn: [30, 25, 55],
            cashout: [18, 22, 28],
        }

        for (const [pattern, payload] of Object.entries(expected) as Array<[HapticPattern, number | number[]]>) {
            vibrate.mockClear()
            expect(HAPTIC_PATTERNS[pattern]).toEqual(payload)
            expect(triggerHaptic(pattern)).toBe(true)
            expect(vibrate).toHaveBeenCalledTimes(1)
            expect(vibrate).toHaveBeenCalledWith(payload)
        }

        vibrate.mockClear()
        haptics.bigWin()
        expect(vibrate).toHaveBeenCalledWith([35, 25, 55, 25, 85, 35, 130])

        cancelHaptic()
        expect(vibrate).toHaveBeenLastCalledWith(0)
    })

    it('persists enabled toggle through readStorage/writeStorage and suppresses vibration when disabled', () => {
        vi.stubGlobal('localStorage', createMemoryStorage())
        const vibrate = vi.fn(() => true)
        vi.stubGlobal('navigator', { vibrate })

        useHapticsStore.getState().setEnabled(false)
        expect(haptics.isEnabled()).toBe(false)
        expect(readStorage<{ enabled: boolean } | null>(HAPTICS_STORAGE_KEY, null)).toEqual({ enabled: false })
        expect(triggerHaptic('reelStop')).toBe(false)
        expect(vibrate).not.toHaveBeenCalled()

        haptics.toggle()
        expect(haptics.isEnabled()).toBe(true)
        expect(readStorage<{ enabled: boolean } | null>(HAPTICS_STORAGE_KEY, null)).toEqual({ enabled: true })
        expect(triggerHaptic('reelStop')).toBe(true)
        expect(vibrate).toHaveBeenCalledWith(14)
    })

    it('respects walletStore.reducedMotion and prefers-reduced-motion media query', () => {
        const vibrate = vi.fn(() => true)
        vi.stubGlobal('navigator', { vibrate })

        // App-level reducedMotion preference blocks haptics
        walletStore.getState().setAudioPrefs({ reducedMotion: true })
        expect(triggerHaptic('win')).toBe(false)
        expect(vibrate).not.toHaveBeenCalled()

        walletStore.getState().setAudioPrefs({ reducedMotion: false })

        // OS-level prefers-reduced-motion blocks haptics
        vi.stubGlobal('window', {
            matchMedia: vi.fn((query: string) => ({
                matches: query === '(prefers-reduced-motion: reduce)',
            })),
        })
        expect(triggerHaptic('bigWin')).toBe(false)
        expect(vibrate).not.toHaveBeenCalled()
    })

    it('safely no-ops without throwing when navigator.vibrate is missing, undefined, or throws', () => {
        vi.stubGlobal('navigator', undefined)
        expect(isHapticsSupported()).toBe(false)
        expect(() => triggerHaptic('tap')).not.toThrow()
        expect(triggerHaptic('tap')).toBe(false)
        expect(() => cancelHaptic()).not.toThrow()

        vi.stubGlobal('navigator', {})
        expect(isHapticsSupported()).toBe(false)
        expect(triggerHaptic('mineBoom')).toBe(false)

        vi.stubGlobal('navigator', {
            vibrate: vi.fn(() => {
                throw new Error('Blocked by permission policy')
            }),
        })
        expect(() => triggerHaptic('cashout')).not.toThrow()
        expect(triggerHaptic('cashout')).toBe(false)
        expect(() => cancelHaptic()).not.toThrow()
    })
})
