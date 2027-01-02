import { Howl, Howler } from 'howler'
import { readStorage, writeStorage } from '../utils/storage.js'
import { DEFAULT_BGM_VOLUME, DEFAULT_SFX_VOLUME, walletStore } from './walletStore'

export type AudioEvent =
    | 'click'
    | 'card'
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
    | 'thunder'
    | 'katana'
    | 'duel'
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
    | 'slotKick'
    | 'slotStart'
    | 'slotStop'
    | 'slotAnticipation'
    | 'slotCascade'
    | 'slotScatter'
    | 'slotSlam'
    | 'slotSlamStop'
    | 'bonusTransform'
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
    | 'bankerRing'
    | 'briefcaseOpen'
    | 'wheelLand'
    | 'jetTakeoff'
    | 'reelClack'
    | 'tensionPulse'
    | 'megaFanfare'
    | 'mahjongTile'
    | 'cardPeel'
    | 'derbyBell'
    | 'crowdCheer'
    | 'goldFlip'
    | 'diceTower'

export type SoundName = AudioEvent

export type PlaySoundOptions = {
    step?: number
    rate?: number
    volumeScale?: number
    pan?: number
}

export type StudioBgmThemeId =
    | 'cyber-tokyo'
    | 'mythic-olympus'
    | 'macau-velvet'
    | 'neon-showtime'
    | 'western-frontier'

export type AmbientThemeId =
    | 'olympus'
    | 'western'
    | 'samurai'
    | 'casino'
    | 'vault'
    | 'candy'
    | 'lounge'
    | 'noir'
    | 'disco'
    | 'space'
    | 'spirit'
    | 'shrine'
    | StudioBgmThemeId

export type JukeboxMoodId = 'auto' | 'lounge' | 'arcade' | 'anime' | 'jazz' | 'silent'

export interface JukeboxMoodDef {
    id: JukeboxMoodId
    label: string
    subtitle: string
    ambientTheme: AmbientThemeId | null
    bgmFolder: string | null
}

export const JUKEBOX_MOODS: readonly JukeboxMoodDef[] = [
    {
        id: 'auto',
        label: 'Auto (Per-Game Soundtrack)',
        subtitle: 'Matches the active game room soundtrack',
        ambientTheme: null,
        bgmFolder: null,
    },
    {
        id: 'lounge',
        label: 'Macau Velvet Lounge',
        subtitle: 'Warm VIP lounge bass & velvet late-night grooves',
        ambientTheme: 'lounge',
        bgmFolder: 'menu',
    },
    {
        id: 'arcade',
        label: 'Neon Club & Synth',
        subtitle: 'Midnight Tokyo synthwave & neon club backbeats',
        ambientTheme: 'disco',
        bgmFolder: 'cyber',
    },
    {
        id: 'anime',
        label: 'Imperial Silk & Cinema',
        subtitle: 'Celestial orchestral scores & jade parlor melodies',
        ambientTheme: 'spirit',
        bgmFolder: 'spirit',
    },
    {
        id: 'jazz',
        label: 'Midnight Jazz & Blues',
        subtitle: 'Smooth midnight jazz chords & noir bayou blues',
        ambientTheme: 'casino',
        bgmFolder: 'mansion',
    },
    {
        id: 'silent',
        label: 'SFX Only (Mute BGM)',
        subtitle: 'Silences background music while keeping SFX enabled',
        ambientTheme: null,
        bgmFolder: null,
    },
] as const

export interface StudioJukeboxTrack {
    id: string
    title: string
    artist: string
    genre: string
    bpm: number
    mood: Exclude<JukeboxMoodId, 'auto' | 'silent'>
    accentHex: string
    src: string
    bonusSrc: string
    categoryTags: readonly string[]
}

export const STUDIO_STINGERS = {
    fanfareEpic: '/audio/studio/stingers/fanfare-epic.mp3',
    bonusMagic: '/audio/studio/stingers/bonus-magic.mp3',
    orchestralHit: '/audio/studio/stingers/orchestral-hit.mp3',
} as const

export const STUDIO_JUKEBOX_TRACKS: readonly StudioJukeboxTrack[] = [
    {
        id: 'macau-velvet',
        title: 'A Good Bass for Gambling',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'Macau Velvet Lounge',
        bpm: 96,
        mood: 'lounge',
        accentHex: '#F59E0B',
        src: '/audio/studio/macau-velvet.mp3',
        bonusSrc: '/audio/studio/boss-overdrive.mp3',
        categoryTags: ['lounge', 'tables', 'baccarat', 'mahjong', 'menu', 'vip'],
    },
    {
        id: 'velvet-jazz',
        title: 'Bass Meant Jazz',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'Midnight Jazz',
        bpm: 108,
        mood: 'jazz',
        accentHex: '#D97706',
        src: '/audio/studio/velvet-jazz.mp3',
        bonusSrc: '/audio/studio/showtime-funk.mp3',
        categoryTags: ['jazz', 'tables', 'blackjack', 'poker', 'mansion', 'craps'],
    },
    {
        id: 'jade-silk',
        title: 'Coy Koi',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'Imperial Jade & Silk',
        bpm: 88,
        mood: 'anime',
        accentHex: '#10B981',
        src: '/audio/studio/jade-silk.mp3',
        bonusSrc: '/audio/studio/boss-overdrive.mp3',
        categoryTags: ['asian', 'spirit', 'shrine', 'anime', 'slots', 'mahjong'],
    },
    {
        id: 'imperial-flute',
        title: 'Jade Bamboo Flute',
        artist: 'SoundSafari Studio (CC0-1.0)',
        genre: 'Oriental Parlor',
        bpm: 84,
        mood: 'anime',
        accentHex: '#34D399',
        src: '/audio/studio/imperial-flute.mp3',
        bonusSrc: '/audio/studio/olympus-cinema.mp3',
        categoryTags: ['asian', 'parlor', 'samurai', 'ronin', 'shrine'],
    },
    {
        id: 'tokyo-synthwave',
        title: 'City Run',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'Midnight Tokyo Synth',
        bpm: 122,
        mood: 'arcade',
        accentHex: '#06B6D4',
        src: '/audio/studio/tokyo-synthwave.mp3',
        bonusSrc: '/audio/studio/boss-overdrive.mp3',
        categoryTags: ['cyber', 'synthwave', 'crash', 'space', 'tokyo', 'arcade'],
    },
    {
        id: 'neon-club',
        title: 'Backbeat',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'Neon Club Groove',
        bpm: 118,
        mood: 'arcade',
        accentHex: '#EC4899',
        src: '/audio/studio/neon-club.mp3',
        bonusSrc: '/audio/studio/boss-overdrive.mp3',
        categoryTags: ['disco', 'neon', 'plinko', 'candy', 'gummy', 'arcade'],
    },
    {
        id: 'tactical-heist',
        title: 'Spec Ops',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'CS2 Tactical Ops',
        bpm: 126,
        mood: 'arcade',
        accentHex: '#EF4444',
        src: '/audio/studio/tactical-heist.mp3',
        bonusSrc: '/audio/studio/boss-overdrive.mp3',
        categoryTags: ['cases', 'tactical', 'mines', 'forge', 'iron', 'tower'],
    },
    {
        id: 'heist-lounge',
        title: 'Patron Saint of Heists',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'Vault Heist',
        bpm: 104,
        mood: 'lounge',
        accentHex: '#8B5CF6',
        src: '/audio/studio/heist-lounge.mp3',
        bonusSrc: '/audio/studio/tactical-heist.mp3',
        categoryTags: ['vault', 'noir', 'bank', 'tarot', 'lounge'],
    },
    {
        id: 'olympus-cinema',
        title: 'Strength of the Titans',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'Cinematic Orchestra',
        bpm: 112,
        mood: 'anime',
        accentHex: '#3B82F6',
        src: '/audio/studio/olympus-cinema.mp3',
        bonusSrc: '/audio/studio/boss-overdrive.mp3',
        categoryTags: ['olympus', 'mythic', 'phoenix', 'cinema', 'slots'],
    },
    {
        id: 'boss-overdrive',
        title: 'Battle Ready',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'Bonus Overdrive',
        bpm: 132,
        mood: 'arcade',
        accentHex: '#F97316',
        src: '/audio/studio/boss-overdrive.mp3',
        bonusSrc: '/audio/studio/boss-overdrive.mp3',
        categoryTags: ['bonus', 'overdrive', 'battles', 'rock', 'arena'],
    },
    {
        id: 'showtime-funk',
        title: 'Downtown Boogie',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'VIP Showtime Funk',
        bpm: 116,
        mood: 'lounge',
        accentHex: '#A855F7',
        src: '/audio/studio/showtime-funk.mp3',
        bonusSrc: '/audio/studio/boss-overdrive.mp3',
        categoryTags: ['wheel', 'showtime', 'roulette', 'funk', 'live'],
    },
    {
        id: 'western-duel',
        title: 'Sun Up Gunned Down',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'Frontier Guitar',
        bpm: 100,
        mood: 'jazz',
        accentHex: '#EA580C',
        src: '/audio/studio/western-duel.mp3',
        bonusSrc: '/audio/studio/boss-overdrive.mp3',
        categoryTags: ['western', 'wanted', 'frontier', 'duel', 'slots'],
    },
    {
        id: 'bayou-blues',
        title: 'Murder on the Bayou',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'Bayou Noir Blues',
        bpm: 94,
        mood: 'jazz',
        accentHex: '#14B8A6',
        src: '/audio/studio/bayou-blues.mp3',
        bonusSrc: '/audio/studio/showtime-funk.mp3',
        categoryTags: ['bayou', 'catcher', 'blues', 'mummy', 'bars'],
    },
    {
        id: 'chill-focus',
        title: 'River Meditation',
        artist: 'FreePD Studio (CC0-1.0)',
        genre: 'Deep Chill Focus',
        bpm: 80,
        mood: 'lounge',
        accentHex: '#38BDF8',
        src: '/audio/studio/chill-focus.mp3',
        bonusSrc: '/audio/studio/jade-silk.mp3',
        categoryTags: ['chill', 'focus', 'keno', 'limbo', 'dice', 'originals'],
    },
] as const

const STUDIO_TRACK_BY_ID: ReadonlyMap<string, StudioJukeboxTrack> = new Map(
    STUDIO_JUKEBOX_TRACKS.map((track) => [track.id, track]),
)

export type AmbienceSceneId = 'auto' | 'macau-lounge' | 'neon-rain' | 'arena-crowd' | 'off'

export interface AmbienceSceneDef {
    id: AmbienceSceneId
    label: string
    subtitle: string
    src: string | null
}

export const DEFAULT_AMBIENCE_VOLUME = 0.25

export const AMBIENCE_SCENES: readonly AmbienceSceneDef[] = [
    {
        id: 'auto',
        label: 'Auto (Match Room)',
        subtitle: 'Matches stereo room acoustics to the active game floor',
        src: null,
    },
    {
        id: 'macau-lounge',
        label: 'Macau VIP Lounge',
        subtitle: 'Warm velvet salon murmur and gentle table acoustics',
        src: '/audio/ambience/macau-lounge.wav',
    },
    {
        id: 'neon-rain',
        label: 'Midnight Neon Rain',
        subtitle: 'Soft rainfall on glass above a midnight skyline',
        src: '/audio/ambience/neon-rain.wav',
    },
    {
        id: 'arena-crowd',
        label: 'Showtime Arena Crowd',
        subtitle: 'Live broadcast studio audience warmth & applause energy',
        src: '/audio/ambience/arena-crowd.wav',
    },
    {
        id: 'off',
        label: 'Ambience Off',
        subtitle: 'Silences the room ambience bed',
        src: null,
    },
] as const

const VALID_AMBIENCE_SCENES: ReadonlySet<AmbienceSceneId> = new Set<AmbienceSceneId>(
    AMBIENCE_SCENES.map((scene) => scene.id),
)

function normalizeAmbienceScene(value: unknown): AmbienceSceneId {
    if (typeof value === 'string') {
        const trimmed = value.trim().toLowerCase() as AmbienceSceneId
        if (VALID_AMBIENCE_SCENES.has(trimmed)) return trimmed
    }
    return 'auto'
}

function normalizeStudioTrackId(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim().toLowerCase()
    if (!trimmed || trimmed === 'auto') return null
    return STUDIO_TRACK_BY_ID.has(trimmed) ? trimmed : null
}

function findStudioTrackById(id: string | null | undefined): StudioJukeboxTrack {
    if (id) {
        const found = STUDIO_TRACK_BY_ID.get(id)
        if (found) return found
    }
    return STUDIO_JUKEBOX_TRACKS[0]
}

const VALID_JUKEBOX_MOODS: ReadonlySet<JukeboxMoodId> = new Set<JukeboxMoodId>(
    JUKEBOX_MOODS.map((item) => item.id),
)

function normalizeJukeboxMood(value: unknown): JukeboxMoodId {
    if (typeof value === 'string') {
        const trimmed = value.trim() as JukeboxMoodId
        if (VALID_JUKEBOX_MOODS.has(trimmed)) return trimmed
    }
    return 'auto'
}

function getJukeboxMoodDef(mood: JukeboxMoodId): JukeboxMoodDef {
    return JUKEBOX_MOODS.find((item) => item.id === mood) ?? JUKEBOX_MOODS[0]
}

export type AudioMixState = {
    muted: boolean
    masterVolume: number
    sfxVolume: number
    bgmVolume: number
    musicVolume: number
    musicEnabled: boolean
    activeTheme: string | null
    jukeboxMood: JukeboxMoodId
    currentTrackId: string
    selectedTrackId: string | null
    shuffle: boolean
    ambienceVolume: number
    ambienceScene: AmbienceSceneId
    activeAmbienceFile: string | null
    isPlaying: boolean
}

export const AUDIO_MIX_STORAGE_KEY = 'gampo_v2_audio_mix'

export const AUDIO_MANIFEST: Record<AudioEvent, string> = {
    click: '/audio/common/click.wav',
    card: '/audio/kenney/casino/card-slide-1.ogg',
    chip: '/audio/kenney/casino/chip-lay-1.ogg',
    deal: '/audio/kenney/casino/card-slide-1.ogg',
    flip: '/audio/kenney/casino/card-place-1.ogg',
    spin: '/audio/slots/spinStart.wav',
    tick: '/audio/crash/tick.wav',
    win: '/audio/common/win.wav',
    bigwin: '/audio/studio/stingers/fanfare-epic.mp3',
    lose: '/audio/common/lose.wav',
    explode: '/audio/cases/c4Boom.wav',
    cashout: '/audio/common/cashout.wav',
    drop: '/audio/cases/reveal.wav',
    thunder: '/audio/slots/thunderStrike.wav',
    katana: '/audio/slots/katanaSlash.wav',
    duel: '/audio/slots/duelShot.wav',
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
    slotKick: '/audio/slots/spinStart.wav',
    slotStart: '/audio/slots/spinStart.wav',
    slotStop: '/audio/slots/reelStop.wav',
    slotAnticipation: '/audio/slots/anticipation.wav',
    slotCascade: '/audio/slots/cascadeStep.wav',
    slotScatter: '/audio/slots/scatter.wav',
    slotSlam: '/audio/slots/wantedSlam.wav',
    slotSlamStop: '/audio/slots/wantedSlam.wav',
    bonusTransform: '/audio/studio/stingers/bonus-magic.mp3',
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
    bankerRing: '/audio/cases/c4Beep.wav',
    briefcaseOpen: '/audio/cases/open.wav',
    wheelLand: '/audio/slots/wheelLand.wav',
    jetTakeoff: '/audio/slots/orbFly.wav',
    reelClack: '/audio/slots/reelStop.wav',
    tensionPulse: '/audio/slots/anticipation.wav',
    megaFanfare: '/audio/slots/jackpotFanfare.wav',
    mahjongTile: '/audio/foley/mahjongTile.wav',
    cardPeel: '/audio/foley/cardPeel.wav',
    derbyBell: '/audio/foley/derbyBell.wav',
    crowdCheer: '/audio/foley/crowdCheer.wav',
    goldFlip: '/audio/foley/goldFlip.wav',
    diceTower: '/audio/foley/diceTower.wav',
}

function clamp01(value: number): number {
    return Math.min(1, Math.max(0, value))
}

function clampRange(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value))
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
// Anti-Spam Polyphony Throttle, Auto-Ducking & Layered Foley Event Sets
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
    'megaFanfare',
])

const LAYERED_FOLEY_EVENTS: ReadonlySet<AudioEvent> = new Set<AudioEvent>([
    'card',
    'deal',
    'flip',
    'chip',
    'slotStop',
    'slotSlamStop',
    'bonusTransform',
    'slotAnticipation',
    'slotCoinShower',
    'slotJackpot',
    'bigwin',
    'thunder',
    'slotThunder',
    'katana',
    'slotKatanaSlash',
    'duel',
    'slotDuelShot',
    'bankerRing',
    'briefcaseOpen',
    'wheelLand',
    'jetTakeoff',
    'reelClack',
    'tensionPulse',
    'megaFanfare',
    'mahjongTile',
    'cardPeel',
    'derbyBell',
    'crowdCheer',
    'goldFlip',
    'diceTower',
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
// Persisted Independent Mix State (readStorage / writeStorage boundary)
// ---------------------------------------------------------------------------

type PersistedAudioMix = {
    masterVolume?: number
    sfxVolume?: number
    bgmVolume?: number
    musicVolume?: number
    musicEnabled?: boolean
    jukeboxMood?: JukeboxMoodId
    selectedTrackId?: string | null
    shuffle?: boolean
    ambienceVolume?: number
    ambienceScene?: AmbienceSceneId
}

function loadInitialMixState(): {
    muted: boolean
    masterVolume: number
    sfxVolume: number
    musicVolume: number
    musicEnabled: boolean
    jukeboxMood: JukeboxMoodId
    selectedTrackId: string | null
    shuffle: boolean
    ambienceVolume: number
    ambienceScene: AmbienceSceneId
    hasStoredMix: boolean
} {
    const wallet = walletStore.getState()
    const stored = readStorage<PersistedAudioMix | null>(AUDIO_MIX_STORAGE_KEY, null)
    const hasStoredMix = Boolean(stored && typeof stored === 'object')
    const masterVolume = stored && typeof stored.masterVolume === 'number' && Number.isFinite(stored.masterVolume)
        ? clamp01(stored.masterVolume)
        : Number.isFinite(wallet.volume)
            ? clamp01(wallet.volume)
            : 0.65
    const sfxVolume = stored && typeof stored.sfxVolume === 'number' && Number.isFinite(stored.sfxVolume)
        ? clamp01(stored.sfxVolume)
        : Number.isFinite(wallet.sfxVolume)
            ? clamp01(wallet.sfxVolume)
            : DEFAULT_SFX_VOLUME
    const storedBgm = stored && typeof stored.bgmVolume === 'number' && Number.isFinite(stored.bgmVolume)
        ? stored.bgmVolume
        : stored && typeof stored.musicVolume === 'number' && Number.isFinite(stored.musicVolume)
            ? stored.musicVolume
            : null
    const musicVolume = storedBgm !== null
        ? clamp01(storedBgm)
        : Number.isFinite(wallet.bgmVolume)
            ? clamp01(wallet.bgmVolume)
            : DEFAULT_BGM_VOLUME
    const musicEnabled = stored && typeof stored.musicEnabled === 'boolean'
        ? stored.musicEnabled
        : Boolean(wallet.bgmEnabled)
    const jukeboxMood = stored ? normalizeJukeboxMood(stored.jukeboxMood) : 'auto'
    const selectedTrackId = stored ? normalizeStudioTrackId(stored.selectedTrackId) : null
    const shuffle = Boolean(stored?.shuffle)
    const ambienceVolume = stored && typeof stored.ambienceVolume === 'number' && Number.isFinite(stored.ambienceVolume)
        ? clamp01(stored.ambienceVolume)
        : DEFAULT_AMBIENCE_VOLUME
    const ambienceScene = stored ? normalizeAmbienceScene(stored.ambienceScene) : 'auto'
    return {
        muted: Boolean(wallet.soundMuted),
        masterVolume,
        sfxVolume,
        musicVolume,
        musicEnabled,
        jukeboxMood,
        selectedTrackId,
        shuffle,
        ambienceVolume,
        ambienceScene,
        hasStoredMix,
    }
}

const initialMix = loadInitialMixState()
let mixMuted = initialMix.muted
let mixMasterVolume = initialMix.masterVolume
let mixSfxVolume = initialMix.sfxVolume
let mixMusicVolume = initialMix.musicVolume
let mixMusicEnabled = initialMix.musicEnabled
let mixJukeboxMood: JukeboxMoodId = initialMix.jukeboxMood
let mixSelectedTrackId: string | null = initialMix.selectedTrackId
let mixCurrentTrackId: string = initialMix.selectedTrackId ?? STUDIO_JUKEBOX_TRACKS[0].id
let mixShuffle = initialMix.shuffle
let mixAmbienceVolume = initialMix.ambienceVolume
let mixAmbienceScene: AmbienceSceneId = initialMix.ambienceScene
let mixActiveAmbienceFile: string | null = null
let mixIsPlaying = false
let shuffleStepCounter = 0
const trackHistoryStack: string[] = []
let activeAmbientTheme: AmbientThemeId | null = null
let ambientDuckFactor = 1
let ambientTensionFactor = 1
let tensionDuckActive = false
let isSyncingStoreFromAudio = false

const audioMixListeners = new Set<() => void>()

function notifyAudioMixListeners(): void {
    for (const listener of audioMixListeners) {
        try {
            listener()
        } catch {
            // Listener isolation: never let UI subscribers break audio playback.
        }
    }
}

export function subscribeAudioMix(listener: () => void): () => void {
    audioMixListeners.add(listener)
    return () => {
        audioMixListeners.delete(listener)
    }
}

function persistAudioMix(): void {
    const payload: PersistedAudioMix = {
        masterVolume: mixMasterVolume,
        sfxVolume: mixSfxVolume,
        bgmVolume: mixMusicVolume,
        musicVolume: mixMusicVolume,
        musicEnabled: mixMusicEnabled,
        jukeboxMood: mixJukeboxMood,
        selectedTrackId: mixSelectedTrackId,
        shuffle: mixShuffle,
        ambienceVolume: mixAmbienceVolume,
        ambienceScene: mixAmbienceScene,
    }
    writeStorage(AUDIO_MIX_STORAGE_KEY, payload)
}

function resolveMasterVolume(): number {
    const walletVol = walletStore.getState().volume
    if (Number.isFinite(walletVol)) {
        mixMasterVolume = clamp01(walletVol)
        return mixMasterVolume
    }
    return Number.isFinite(mixMasterVolume) ? clamp01(mixMasterVolume) : 0
}

// ---------------------------------------------------------------------------
// Studio Layered WebAudio Synthesizer v2 (Independent Buses + Mastering Chain)
// ---------------------------------------------------------------------------

const SFX_POLISH_LP_HZ = 12000
const SFX_LIMITER_THRESHOLD_DB = -6
const SFX_LIMITER_KNEE_DB = 12
const SFX_LIMITER_RATIO = 4

type AudioBusGraph = {
    ctx: AudioContext
    masterGain: GainNode
    sfxGain: GainNode
    musicGain: GainNode
    sfxPolishFilter: BiquadFilterNode | null
    sfxLimiter: DynamicsCompressorNode | null
    analyser: AnalyserNode | null
    analyserData: Uint8Array<ArrayBuffer> | null
    whiteNoiseBuffer: AudioBuffer | null
    pinkNoiseBuffer: AudioBuffer | null
}

let audioGraph: AudioBusGraph | null = null
let activeAudioCtor: (typeof AudioContext) | null = null
const masteredHowlerContexts = new WeakSet<AudioContext>()
let howlerAnalyser: AnalyserNode | null = null
let howlerAnalyserData: Uint8Array<ArrayBuffer> | null = null

function ensureHowlerMasterChain(): void {
    try {
        const howlerAny = Howler as unknown as {
            usingWebAudio?: boolean
            ctx?: AudioContext | null
            masterGain?: GainNode | null
        }
        const ctx = howlerAny.ctx
        const masterGain = howlerAny.masterGain
        if (!howlerAny.usingWebAudio || !ctx || !masterGain) return
        if (masteredHowlerContexts.has(ctx)) return
        if (typeof ctx.createDynamicsCompressor !== 'function') return

        const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0
        const limiter = ctx.createDynamicsCompressor()
        setAudioParamSafe(limiter.threshold, SFX_LIMITER_THRESHOLD_DB, now, 0)
        setAudioParamSafe(limiter.knee, SFX_LIMITER_KNEE_DB, now, 0)
        setAudioParamSafe(limiter.ratio, SFX_LIMITER_RATIO, now, 0)
        setAudioParamSafe(limiter.attack, 0.003, now, 0)
        setAudioParamSafe(limiter.release, 0.12, now, 0)

        masterGain.disconnect()
        if (typeof ctx.createBiquadFilter === 'function') {
            const polish = ctx.createBiquadFilter()
            polish.type = 'lowpass'
            setAudioParamSafe(polish.frequency, SFX_POLISH_LP_HZ, now, 0)
            if (polish.Q) setAudioParamSafe(polish.Q, 0.5, now, 0)
            masterGain.connect(polish)
            polish.connect(limiter)
        } else {
            masterGain.connect(limiter)
        }

        if (typeof ctx.createAnalyser === 'function') {
            try {
                const analyser = ctx.createAnalyser()
                analyser.fftSize = 256
                analyser.smoothingTimeConstant = 0.78
                limiter.connect(analyser)
                analyser.connect(ctx.destination)
                howlerAnalyser = analyser
                howlerAnalyserData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount))
            } catch {
                limiter.connect(ctx.destination)
            }
        } else {
            limiter.connect(ctx.destination)
        }
        masteredHowlerContexts.add(ctx)
    } catch {
        // Safe no-op in SSR/jsdom or HTML5 audio fallback.
    }
}

/**
 * Samples live WebAudio spectrum bins (0..255) for Canvas audio-reactive
 * visualizers, falling back smoothly to a BPM-locked musical envelope when
 * running headless/suspended so visualizers never freeze or throw.
 */
export function sampleAudioSpectrum(bins = 24): Uint8Array {
    const safeBins = Math.max(4, Math.min(128, Math.floor(Number.isFinite(bins) ? bins : 24)))
    const output = new Uint8Array(safeBins)
    if (mixMuted || resolveMasterVolume() <= 0) {
        return output
    }

    const tryReadAnalyser = (
        analyser: AnalyserNode | null,
        buf: Uint8Array<ArrayBuffer> | null,
    ): boolean => {
        if (!analyser || !buf || typeof analyser.getByteFrequencyData !== 'function') return false
        try {
            analyser.getByteFrequencyData(buf)
            let peak = 0
            for (let i = 0; i < buf.length; i += 1) {
                if (buf[i] > peak) peak = buf[i]
            }
            if (peak <= 0) return false
            const usableBins = Math.max(safeBins, Math.floor(buf.length * 0.75))
            const stride = usableBins / safeBins
            for (let b = 0; b < safeBins; b += 1) {
                const start = Math.floor(b * stride)
                const end = Math.max(start + 1, Math.min(buf.length, Math.floor((b + 1) * stride)))
                let sum = 0
                for (let idx = start; idx < end; idx += 1) {
                    sum += buf[idx]
                }
                output[b] = Math.min(255, Math.max(0, Math.round(sum / (end - start))))
            }
            return true
        } catch {
            return false
        }
    }

    if (tryReadAnalyser(howlerAnalyser, howlerAnalyserData)) {
        return output
    }
    if (audioGraph && tryReadAnalyser(audioGraph.analyser, audioGraph.analyserData)) {
        return output
    }

    const isAudiblyActive = mixIsPlaying
        || (mixMusicEnabled && mixJukeboxMood !== 'silent')
        || mixActiveAmbienceFile !== null
    if (!isAudiblyActive) {
        return output
    }

    const track = findStudioTrackById(mixCurrentTrackId)
    const bpm = track.bpm > 0 ? track.bpm : 104
    const tSec = Date.now() / 1000
    const beatPhase = (tSec * bpm) / 60
    const beatPulse = Math.pow(0.5 + 0.5 * Math.cos(beatPhase * Math.PI * 2), 2.2)
    const subGroove = 0.5 + 0.5 * Math.sin(beatPhase * Math.PI * 0.5)
    const energyGain = clamp01(
        resolveMasterVolume() * Math.max(mixMusicEnabled && mixJukeboxMood !== 'silent' ? mixMusicVolume : 0, mixAmbienceVolume * 0.55) * 1.65,
    )

    for (let i = 0; i < safeBins; i += 1) {
        const norm = i / Math.max(1, safeBins - 1)
        const bassWeight = Math.exp(-norm * 3.1) * (0.52 + 0.48 * beatPulse)
        const midWeight = Math.exp(-Math.pow((norm - 0.38) / 0.24, 2))
            * (0.42 + 0.38 * (0.5 + 0.5 * Math.sin(tSec * 2.4 + i * 0.55)))
        const airWeight = Math.exp(-Math.pow((norm - 0.78) / 0.22, 2))
            * (0.22 + 0.28 * (0.5 + 0.5 * Math.cos(tSec * 4.1 + i * 0.85))) * subGroove
        const combined = clamp01((bassWeight * 0.78 + midWeight * 0.62 + airWeight * 0.45) * energyGain)
        output[i] = Math.min(255, Math.max(0, Math.round(combined * 235)))
    }
    return output
}

function getAudioContextCtor(): (typeof AudioContext) | null {
    if (typeof window !== 'undefined') {
        const ctor = window.AudioContext
            || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (typeof ctor === 'function') return ctor
    }
    if (typeof globalThis !== 'undefined') {
        const g = globalThis as unknown as {
            AudioContext?: typeof AudioContext
            webkitAudioContext?: typeof AudioContext
        }
        const ctor = g.AudioContext || g.webkitAudioContext
        if (typeof ctor === 'function') return ctor
    }
    return null
}

function setAudioParamSafe(
    param: AudioParam | undefined,
    value: number,
    now: number,
    rampSeconds = 0.015,
): void {
    if (!param) return
    const safe = Number.isFinite(value) ? value : 0
    try {
        if (typeof param.cancelScheduledValues === 'function') {
            param.cancelScheduledValues(now)
        }
        if (rampSeconds > 0 && typeof param.setTargetAtTime === 'function') {
            param.setTargetAtTime(safe, now, rampSeconds)
            return
        }
        if (typeof param.setValueAtTime === 'function') {
            param.setValueAtTime(safe, now)
            return
        }
    } catch {
        // Fallback for partial WebAudio implementations.
    }
    param.value = safe
}

/**
 * Deterministic 32-bit LCG noise generator for Foley AudioBuffers.
 * Produces repeatable white or 3-pole pink noise without non-deterministic RNG.
 */
function createDeterministicNoiseBuffer(
    ctx: AudioContext,
    durationSec: number,
    color: 'white' | 'pink',
    seed: number,
): AudioBuffer | null {
    if (typeof ctx.createBuffer !== 'function') return null
    try {
        const sampleRate = Number.isFinite(ctx.sampleRate) && ctx.sampleRate > 0
            ? ctx.sampleRate
            : 44100
        const length = Math.max(64, Math.floor(sampleRate * durationSec))
        const buffer = ctx.createBuffer(1, length, sampleRate)
        const data = buffer.getChannelData(0)

        let state = (seed >>> 0) || 0x9e3779b9
        let b0 = 0
        let b1 = 0
        let b2 = 0

        for (let i = 0; i < length; i += 1) {
            // Numerical Recipes 32-bit LCG: X_{n+1} = (1664525 * X_n + 1013904223) mod 2^32
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0
            const white = (state / 0x80000000) - 1
            if (color === 'white') {
                data[i] = white
            } else {
                // 3-pole pinking filter (-3 dB/octave warm spectrum)
                b0 = 0.99765 * b0 + white * 0.099046
                b1 = 0.96300 * b1 + white * 0.2965164
                b2 = 0.57000 * b2 + white * 1.0526913
                const pink = (b0 + b1 + b2 + white * 0.1848) * 0.18
                data[i] = clampRange(pink, -1, 1)
            }
        }
        return buffer
    } catch {
        return null
    }
}

function isDocumentHidden(): boolean {
    return typeof document !== 'undefined' && Boolean(document.hidden)
}

function syncWebAudioBuses(rampSeconds = 0.015): void {
    if (!audioGraph) return
    const now = Number.isFinite(audioGraph.ctx.currentTime) ? audioGraph.ctx.currentTime : 0
    const masterLevel = mixMuted ? 0 : resolveMasterVolume()
    const sfxLevel = clamp01(mixSfxVolume)
    const combinedDuck = Math.min(ambientDuckFactor, ambientTensionFactor)
    const musicLevel = mixMuted || !mixMusicEnabled || mixJukeboxMood === 'silent' || isDocumentHidden()
        ? 0
        : clamp01(mixMusicVolume * combinedDuck)

    setAudioParamSafe(audioGraph.masterGain.gain, masterLevel, now, rampSeconds)
    setAudioParamSafe(audioGraph.sfxGain.gain, sfxLevel, now, rampSeconds)
    setAudioParamSafe(audioGraph.musicGain.gain, musicLevel, now, rampSeconds)
}

function ensureAudioGraph(): AudioBusGraph | null {
    const AudioCtor = getAudioContextCtor()
    if (!AudioCtor) {
        if (audioGraph) {
            teardownAmbientRig()
            audioGraph = null
            activeAudioCtor = null
        }
        return null
    }

    if (audioGraph && activeAudioCtor === AudioCtor && audioGraph.ctx.state !== 'closed') {
        return audioGraph
    }

    teardownAmbientRig()

    try {
        const ctx = new AudioCtor()
        const masterGain = ctx.createGain()
        const sfxGain = ctx.createGain()
        const musicGain = ctx.createGain()
        const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0

        // Route masterGain -> destination and musicGain -> masterGain
        masterGain.connect(ctx.destination)
        musicGain.connect(masterGain)

        // Warm gentle 12 kHz low-pass shelving polish + soft studio limiter
        // (threshold -6 dB, knee 12, ratio 4) on the master SFX bus so layered
        // sounds stay silky and never distort.
        let sfxPolishFilter: BiquadFilterNode | null = null
        if (typeof ctx.createBiquadFilter === 'function') {
            try {
                sfxPolishFilter = ctx.createBiquadFilter()
                sfxPolishFilter.type = 'lowpass'
                setAudioParamSafe(sfxPolishFilter.frequency, SFX_POLISH_LP_HZ, now, 0)
                if (sfxPolishFilter.Q) {
                    setAudioParamSafe(sfxPolishFilter.Q, 0.5, now, 0)
                }
            } catch {
                sfxPolishFilter = null
            }
        }

        let sfxLimiter: DynamicsCompressorNode | null = null
        if (typeof ctx.createDynamicsCompressor === 'function') {
            try {
                sfxLimiter = ctx.createDynamicsCompressor()
                setAudioParamSafe(sfxLimiter.threshold, SFX_LIMITER_THRESHOLD_DB, now, 0)
                setAudioParamSafe(sfxLimiter.knee, SFX_LIMITER_KNEE_DB, now, 0)
                setAudioParamSafe(sfxLimiter.ratio, SFX_LIMITER_RATIO, now, 0)
                setAudioParamSafe(sfxLimiter.attack, 0.003, now, 0)
                setAudioParamSafe(sfxLimiter.release, 0.12, now, 0)
            } catch {
                sfxLimiter = null
            }
        }

        let sfxTail: AudioNode = sfxGain
        if (sfxPolishFilter) {
            sfxTail.connect(sfxPolishFilter)
            sfxTail = sfxPolishFilter
        }
        if (sfxLimiter) {
            sfxTail.connect(sfxLimiter)
            sfxTail = sfxLimiter
        }
        sfxTail.connect(masterGain)

        const whiteNoiseBuffer = createDeterministicNoiseBuffer(ctx, 0.5, 'white', 0x51a7f3c9)
        const pinkNoiseBuffer = createDeterministicNoiseBuffer(ctx, 0.75, 'pink', 0x9b4d2e71)

        let analyser: AnalyserNode | null = null
        let analyserData: Uint8Array<ArrayBuffer> | null = null
        if (typeof ctx.createAnalyser === 'function') {
            try {
                analyser = ctx.createAnalyser()
                analyser.fftSize = 256
                analyser.smoothingTimeConstant = 0.78
                masterGain.connect(analyser)
                analyserData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount))
            } catch {
                analyser = null
                analyserData = null
            }
        }

        audioGraph = {
            ctx,
            masterGain,
            sfxGain,
            musicGain,
            sfxPolishFilter,
            sfxLimiter,
            analyser,
            analyserData,
            whiteNoiseBuffer,
            pinkNoiseBuffer,
        }
        activeAudioCtor = AudioCtor
        syncWebAudioBuses(0)
        return audioGraph
    } catch {
        audioGraph = null
        activeAudioCtor = null
        return null
    }
}

// ---------------------------------------------------------------------------
// Warm Dual-Detuned Harmonic Fallback Spec Table
// ---------------------------------------------------------------------------

type FallbackToneSpec = {
    freq: number
    duration: number
    type: 'sine' | 'triangle'
    interval: number
}

const FALLBACK_TONES: Record<AudioEvent, FallbackToneSpec> = {
    click: { freq: 520, duration: 0.045, type: 'triangle', interval: 2.0 },
    card: { freq: 380, duration: 0.08, type: 'triangle', interval: 1.5 },
    chip: { freq: 680, duration: 0.065, type: 'sine', interval: 1.5 },
    deal: { freq: 380, duration: 0.075, type: 'triangle', interval: 1.5 },
    flip: { freq: 440, duration: 0.07, type: 'triangle', interval: 1.5 },
    spin: { freq: 330, duration: 0.09, type: 'sine', interval: 1.5 },
    tick: { freq: 740, duration: 0.03, type: 'sine', interval: 2.0 },
    win: { freq: 523.25, duration: 0.18, type: 'sine', interval: 1.5 },
    bigwin: { freq: 587.33, duration: 0.30, type: 'triangle', interval: 1.5 },
    lose: { freq: 196, duration: 0.15, type: 'sine', interval: 1.25 },
    explode: { freq: 110, duration: 0.22, type: 'triangle', interval: 1.5 },
    cashout: { freq: 659.25, duration: 0.18, type: 'sine', interval: 1.5 },
    drop: { freq: 587.33, duration: 0.11, type: 'triangle', interval: 1.5 },
    thunder: { freq: 130.81, duration: 0.32, type: 'triangle', interval: 1.5 },
    katana: { freq: 987.77, duration: 0.16, type: 'triangle', interval: 1.5 },
    duel: { freq: 185, duration: 0.18, type: 'triangle', interval: 1.5 },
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
    slotKick: { freq: 112, duration: 0.11, type: 'triangle', interval: 1.5 },
    slotStart: { freq: 330, duration: 0.09, type: 'sine', interval: 1.5 },
    slotStop: { freq: 246.94, duration: 0.085, type: 'triangle', interval: 1.5 },
    slotAnticipation: { freq: 493.88, duration: 0.24, type: 'sine', interval: 1.5 },
    slotCascade: { freq: 587.33, duration: 0.09, type: 'triangle', interval: 1.5 },
    slotScatter: { freq: 739.99, duration: 0.18, type: 'sine', interval: 1.5 },
    slotSlam: { freq: 164.81, duration: 0.14, type: 'triangle', interval: 1.5 },
    slotSlamStop: { freq: 146.83, duration: 0.11, type: 'triangle', interval: 1.5 },
    bonusTransform: { freq: 440.0, duration: 0.42, type: 'sine', interval: 2.0 },
    slotWinLine: { freq: 659.25, duration: 0.16, type: 'sine', interval: 1.5 },
    slotCollect: { freq: 880, duration: 0.15, type: 'sine', interval: 1.5 },
    slotStickyLock: { freq: 311.13, duration: 0.11, type: 'triangle', interval: 1.5 },
    slotMystery: { freq: 622.25, duration: 0.18, type: 'sine', interval: 1.5 },
    slotHoldFill: { freq: 440, duration: 0.14, type: 'sine', interval: 1.5 },
    slotWheelLand: { freq: 783.99, duration: 0.19, type: 'sine', interval: 1.5 },
    slotThunder: { freq: 130.81, duration: 0.32, type: 'triangle', interval: 1.5 },
    slotKatanaSlash: { freq: 987.77, duration: 0.16, type: 'triangle', interval: 1.5 },
    slotDuelShot: { freq: 185, duration: 0.18, type: 'triangle', interval: 1.5 },
    slotNudge: { freq: 293.66, duration: 0.09, type: 'triangle', interval: 1.5 },
    slotBookFlip: { freq: 493.88, duration: 0.11, type: 'sine', interval: 1.5 },
    slotOrbFly: { freq: 554.37, duration: 0.15, type: 'sine', interval: 2.0 },
    slotMeterCharge: { freq: 440, duration: 0.16, type: 'sine', interval: 1.5 },
    slotCoinShower: { freq: 1046.5, duration: 0.25, type: 'sine', interval: 1.5 },
    slotJackpot: { freq: 523.25, duration: 0.38, type: 'triangle', interval: 1.5 },
    slotBonusIntro: { freq: 587.33, duration: 0.30, type: 'triangle', interval: 1.5 },
    slotSpotDouble: { freq: 783.99, duration: 0.14, type: 'sine', interval: 2.0 },
    c4Beep: { freq: 1318.5, duration: 0.08, type: 'sine', interval: 2.0 },
    c4Boom: { freq: 98, duration: 0.26, type: 'triangle', interval: 1.5 },
    upgraderTick: { freq: 932.33, duration: 0.028, type: 'sine', interval: 2.0 },
    upgraderHit: { freq: 659.25, duration: 0.24, type: 'sine', interval: 1.5 },
    upgraderMiss: { freq: 220, duration: 0.15, type: 'sine', interval: 1.25 },
    bankerRing: { freq: 940, duration: 0.28, type: 'sine', interval: 1.5 },
    briefcaseOpen: { freq: 392, duration: 0.16, type: 'triangle', interval: 1.5 },
    wheelLand: { freq: 783.99, duration: 0.22, type: 'sine', interval: 1.5 },
    jetTakeoff: { freq: 293.66, duration: 0.34, type: 'triangle', interval: 2.0 },
    reelClack: { freq: 220, duration: 0.085, type: 'triangle', interval: 1.5 },
    tensionPulse: { freq: 58, duration: 0.28, type: 'sine', interval: 1.5 },
    megaFanfare: { freq: 523.25, duration: 0.42, type: 'triangle', interval: 1.5 },
    mahjongTile: { freq: 1180, duration: 0.06, type: 'triangle', interval: 1.5 },
    cardPeel: { freq: 390, duration: 0.095, type: 'triangle', interval: 1.5 },
    derbyBell: { freq: 1046.5, duration: 0.34, type: 'sine', interval: 1.5 },
    crowdCheer: { freq: 440, duration: 0.38, type: 'sine', interval: 1.5 },
    goldFlip: { freq: 1567.98, duration: 0.22, type: 'sine', interval: 1.5 },
    diceTower: { freq: 360, duration: 0.14, type: 'triangle', interval: 1.5 },
}

// ---------------------------------------------------------------------------
// Layered Procedural Synthesis Primitives (Zero Clipping, 100% Deterministic)
// ---------------------------------------------------------------------------

type ToneLayerParams = {
    freq: number
    endFreq?: number
    type: OscillatorType
    start: number
    duration: number
    peak: number
    detune?: number
    attack?: number
}

function scheduleToneLayer(ctx: AudioContext, dest: AudioNode, params: ToneLayerParams): void {
    const peak = clampRange(params.peak, 0, 0.35)
    if (peak <= 0.0005) return
    const dur = Math.max(0.015, params.duration)
    const attack = Math.max(0.001, Math.min(params.attack ?? 0.005, dur * 0.45))
    const startFreq = clampRange(params.freq, 40, 12000)
    const end = params.start + dur

    const osc = ctx.createOscillator()
    const env = ctx.createGain()
    osc.type = params.type
    osc.frequency.setValueAtTime(startFreq, params.start)
    if (typeof params.endFreq === 'number' && Number.isFinite(params.endFreq)) {
        const targetFreq = clampRange(params.endFreq, 35, 12000)
        if (typeof osc.frequency.exponentialRampToValueAtTime === 'function') {
            osc.frequency.exponentialRampToValueAtTime(targetFreq, end)
        } else {
            osc.frequency.setValueAtTime(targetFreq, end)
        }
    }
    if (typeof params.detune === 'number' && osc.detune) {
        osc.detune.setValueAtTime(params.detune, params.start)
    }

    env.gain.setValueAtTime(0.0001, params.start)
    env.gain.linearRampToValueAtTime(peak, params.start + attack)
    env.gain.exponentialRampToValueAtTime(0.0006, end)

    osc.connect(env)
    env.connect(dest)
    osc.start(params.start)
    osc.stop(end + 0.012)
}

type FmBellLayerParams = {
    freq: number
    start: number
    duration: number
    peak: number
    carrierType?: 'sine' | 'triangle'
    modRatio?: number
    modIndex?: number
    detune?: number
    attack?: number
}

/**
 * Warm 2-operator sine/triangle FM bell / celesta voice.
 * Produces glassy musical harmonics with smooth index decay (zero harsh buzzing waveforms).
 */
function scheduleFmBellLayer(ctx: AudioContext, dest: AudioNode, params: FmBellLayerParams): void {
    const peak = clampRange(params.peak, 0, 0.28)
    if (peak <= 0.0005) return
    const dur = Math.max(0.025, params.duration)
    const attack = Math.max(0.002, Math.min(params.attack ?? 0.004, dur * 0.35))
    const baseFreq = clampRange(params.freq, 65, 6400)
    const modRatio = clampRange(params.modRatio ?? 2.0, 1.0, 4.0)
    const modIndex = clampRange(params.modIndex ?? 0.42, 0.05, 1.2)
    const end = params.start + dur

    const carrier = ctx.createOscillator()
    const mod = ctx.createOscillator()
    const modGain = ctx.createGain()
    const env = ctx.createGain()

    carrier.type = params.carrierType ?? 'sine'
    carrier.frequency.setValueAtTime(baseFreq, params.start)
    if (typeof params.detune === 'number' && carrier.detune) {
        carrier.detune.setValueAtTime(params.detune, params.start)
    }

    mod.type = 'sine'
    mod.frequency.setValueAtTime(clampRange(baseFreq * modRatio, 80, 11000), params.start)

    const modDepthHz = Math.max(2, baseFreq * modIndex)
    modGain.gain.setValueAtTime(modDepthHz, params.start)
    modGain.gain.exponentialRampToValueAtTime(0.5, params.start + dur * 0.55)

    env.gain.setValueAtTime(0.0001, params.start)
    env.gain.linearRampToValueAtTime(peak, params.start + attack)
    env.gain.exponentialRampToValueAtTime(0.0005, end)

    mod.connect(modGain)
    modGain.connect(carrier.frequency)
    carrier.connect(env)
    env.connect(dest)

    mod.start(params.start)
    carrier.start(params.start)
    mod.stop(end + 0.012)
    carrier.stop(end + 0.012)
}

type NoiseBurstParams = {
    color: 'white' | 'pink'
    start: number
    duration: number
    peak: number
    filterType: BiquadFilterType
    freq: number
    endFreq?: number
    q?: number
    attack?: number
    offset?: number
}

function scheduleNoiseBurst(
    graph: AudioBusGraph,
    dest: AudioNode,
    params: NoiseBurstParams,
): void {
    const { ctx } = graph
    const buffer = params.color === 'pink' ? graph.pinkNoiseBuffer : graph.whiteNoiseBuffer
    if (!buffer || typeof ctx.createBufferSource !== 'function') return

    const peak = clampRange(params.peak, 0, 0.35)
    if (peak <= 0.0005) return

    const dur = Math.max(0.012, params.duration)
    const attack = Math.max(0.001, Math.min(params.attack ?? 0.003, dur * 0.45))
    const end = params.start + dur

    const source = ctx.createBufferSource()
    source.buffer = buffer

    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, params.start)
    env.gain.linearRampToValueAtTime(peak, params.start + attack)
    env.gain.exponentialRampToValueAtTime(0.0006, end)

    if (typeof ctx.createBiquadFilter === 'function') {
        const filter = ctx.createBiquadFilter()
        filter.type = params.filterType
        const startHz = clampRange(params.freq, 80, 14000)
        filter.frequency.setValueAtTime(startHz, params.start)
        if (typeof params.endFreq === 'number' && Number.isFinite(params.endFreq)) {
            const endHz = clampRange(params.endFreq, 80, 14000)
            if (typeof filter.frequency.exponentialRampToValueAtTime === 'function') {
                filter.frequency.exponentialRampToValueAtTime(endHz, end)
            } else {
                filter.frequency.setValueAtTime(endHz, end)
            }
        }
        if (typeof params.q === 'number' && filter.Q) {
            filter.Q.setValueAtTime(clampRange(params.q, 0.2, 24), params.start)
        }
        source.connect(filter)
        filter.connect(env)
    } else {
        source.connect(env)
    }

    env.connect(dest)

    const maxOffset = Math.max(0, (buffer.duration || 0.4) - dur - 0.02)
    const safeOffset = clampRange(params.offset ?? 0, 0, maxOffset)
    source.start(params.start, safeOffset, dur + 0.01)
    source.stop(end + 0.012)
}

function playStudioSynth(
    event: AudioEvent,
    volumeScale: number,
    rate = 1,
    pan = 0,
    presenceScale = 1,
): void {
    if (mixMuted || volumeScale <= 0 || presenceScale <= 0) return
    if (resolveMasterVolume() <= 0 || mixSfxVolume <= 0) return

    const graph = ensureAudioGraph()
    if (!graph) return

    try {
        const { ctx } = graph
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
            void ctx.resume().catch(() => { /* ignore autoplay restriction */ })
        }

        const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0
        const safeRate = clampRange(Number.isFinite(rate) ? rate : 1, 0.5, 2.5)
        const g = clampRange(volumeScale * presenceScale, 0, 1.5)

        let dest: AudioNode = graph.sfxGain
        if (typeof ctx.createStereoPanner === 'function' && pan !== 0) {
            const panner = ctx.createStereoPanner()
            panner.pan.setValueAtTime(clampRange(pan, -1, 1), now)
            panner.connect(graph.sfxGain)
            dest = panner
        }

        switch (event) {
            case 'card':
            case 'deal':
            case 'flip': {
                // Crisp paper snap + airy slide whoosh
                const flipBias = event === 'flip' ? 1.12 : 1.0
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.075,
                    peak: 0.15 * g,
                    filterType: 'bandpass',
                    freq: 1650 * safeRate * flipBias,
                    endFreq: 3300 * safeRate * flipBias,
                    q: 1.6,
                    attack: 0.008,
                    offset: 0.04,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'white',
                    start: now + 0.012,
                    duration: 0.024,
                    peak: 0.19 * g,
                    filterType: 'highpass',
                    freq: 2800 * safeRate * flipBias,
                    q: 0.9,
                    attack: 0.0015,
                    offset: 0.11,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 320 * safeRate * flipBias,
                    endFreq: 175 * safeRate,
                    type: 'triangle',
                    start: now,
                    duration: 0.032,
                    peak: 0.065 * g,
                    attack: 0.002,
                })
                return
            }

            case 'chip': {
                // Dual high-Q metallic ceramic resonant clink
                scheduleToneLayer(ctx, dest, {
                    freq: 2180 * safeRate,
                    type: 'sine',
                    start: now,
                    duration: 0.065,
                    peak: 0.13 * g,
                    detune: -3,
                    attack: 0.0015,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 3490 * safeRate,
                    type: 'sine',
                    start: now + 0.003,
                    duration: 0.052,
                    peak: 0.105 * g,
                    detune: 5,
                    attack: 0.0015,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'white',
                    start: now,
                    duration: 0.036,
                    peak: 0.13 * g,
                    filterType: 'bandpass',
                    freq: 2240 * safeRate,
                    q: 14,
                    attack: 0.001,
                    offset: 0.07,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'white',
                    start: now + 0.004,
                    duration: 0.028,
                    peak: 0.095 * g,
                    filterType: 'bandpass',
                    freq: 4180 * safeRate,
                    q: 16,
                    attack: 0.001,
                    offset: 0.19,
                })
                return
            }

            case 'slotKick':
            case 'slotStart':
            case 'spin': {
                // Silky pneumatic air-whoosh + warm low wooden latch click
                scheduleToneLayer(ctx, dest, {
                    freq: 110 * safeRate,
                    endFreq: 56,
                    type: 'sine',
                    start: now,
                    duration: 0.09,
                    peak: 0.16 * g,
                    attack: 0.0025,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 860 * safeRate,
                    endFreq: 380 * safeRate,
                    type: 'triangle',
                    start: now,
                    duration: 0.024,
                    peak: 0.08 * g,
                    attack: 0.002,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now + 0.004,
                    duration: 0.13,
                    peak: 0.14 * g,
                    filterType: 'bandpass',
                    freq: 320 * safeRate,
                    endFreq: 1380 * safeRate,
                    q: 1.8,
                    attack: 0.012,
                    offset: 0.05,
                })
                return
            }

            case 'slotStop': {
                // Luxury cushioned reel drum thud (110 -> 55Hz) + crisp 900Hz wooden latch
                scheduleToneLayer(ctx, dest, {
                    freq: 110 * safeRate,
                    endFreq: 55,
                    type: 'sine',
                    start: now,
                    duration: 0.095,
                    peak: 0.21 * g,
                    attack: 0.002,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 340 * safeRate,
                    endFreq: 165 * safeRate,
                    type: 'triangle',
                    start: now,
                    duration: 0.032,
                    peak: 0.085 * g,
                    attack: 0.002,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.02,
                    peak: 0.12 * g,
                    filterType: 'bandpass',
                    freq: 920 * safeRate,
                    q: 2.4,
                    attack: 0.0015,
                    offset: 0.12,
                })
                return
            }

            case 'slotSlam': {
                // Heavy velvet-damped brake lock (85Hz punch + soft damped brass click)
                scheduleToneLayer(ctx, dest, {
                    freq: 115 * safeRate,
                    endFreq: 48,
                    type: 'sine',
                    start: now,
                    duration: 0.15,
                    peak: 0.24 * g,
                    attack: 0.002,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 85 * safeRate,
                    type: 'triangle',
                    start: now,
                    duration: 0.11,
                    peak: 0.11 * g,
                    attack: 0.002,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.035,
                    peak: 0.13 * g,
                    filterType: 'bandpass',
                    freq: 820 * safeRate,
                    endFreq: 340 * safeRate,
                    q: 1.8,
                    attack: 0.002,
                    offset: 0.09,
                })
                return
            }

            case 'slotSlamStop': {
                // Ultra-crisp mechanical instant slam-stop: sub brake thump + sharp latch snap
                scheduleToneLayer(ctx, dest, {
                    freq: 132 * safeRate,
                    endFreq: 44,
                    type: 'sine',
                    start: now,
                    duration: 0.095,
                    peak: 0.25 * g,
                    attack: 0.0015,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 420 * safeRate,
                    endFreq: 180 * safeRate,
                    type: 'triangle',
                    start: now,
                    duration: 0.028,
                    peak: 0.11 * g,
                    attack: 0.001,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.024,
                    peak: 0.14 * g,
                    filterType: 'bandpass',
                    freq: 1180 * safeRate,
                    endFreq: 480 * safeRate,
                    q: 2.2,
                    attack: 0.001,
                    offset: 0.06,
                })
                return
            }

            case 'bonusTransform': {
                // Base -> Bonus Hyper/Eclipse stage transformation: sub boom + rising crystalline harmonic chord
                scheduleToneLayer(ctx, dest, {
                    freq: 98,
                    endFreq: 42,
                    type: 'sine',
                    start: now,
                    duration: 0.34,
                    peak: 0.22 * g,
                    attack: 0.006,
                })
                const swellChord = [
                    { f0: 261.63, f1: 523.25, delay: 0.0 },
                    { f0: 329.63, f1: 659.25, delay: 0.035 },
                    { f0: 392.0, f1: 783.99, delay: 0.07 },
                    { f0: 523.25, f1: 1046.5, delay: 0.11 },
                ]
                for (let i = 0; i < swellChord.length; i += 1) {
                    const note = swellChord[i]
                    scheduleToneLayer(ctx, dest, {
                        freq: note.f0 * safeRate,
                        endFreq: note.f1 * safeRate,
                        type: i % 2 === 0 ? 'sine' : 'triangle',
                        start: now + note.delay,
                        duration: 0.34,
                        peak: 0.085 * g,
                        detune: i % 2 === 0 ? -4 : 4,
                        attack: 0.025,
                    })
                }
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now + 0.04,
                    duration: 0.36,
                    peak: 0.075 * g,
                    filterType: 'bandpass',
                    freq: 600 * safeRate,
                    endFreq: 2800 * safeRate,
                    q: 2.0,
                    attack: 0.05,
                    offset: 0.04,
                })
                return
            }

            case 'slotCascade': {
                // Warm glassy marimba / celesta FM bell (scales cleanly across 12 pentatonic steps)
                scheduleFmBellLayer(ctx, dest, {
                    freq: 523.25 * safeRate,
                    start: now,
                    duration: 0.16,
                    peak: 0.14 * g,
                    carrierType: 'sine',
                    modRatio: 2.0,
                    modIndex: 0.32,
                    detune: -3,
                    attack: 0.0025,
                })
                scheduleFmBellLayer(ctx, dest, {
                    freq: 523.25 * safeRate,
                    start: now,
                    duration: 0.16,
                    peak: 0.12 * g,
                    carrierType: 'triangle',
                    modRatio: 2.0,
                    modIndex: 0.22,
                    detune: 3,
                    attack: 0.0025,
                })
                return
            }

            case 'slotScatter': {
                // Lush crystal-harp chord + warm sub chest thump
                scheduleToneLayer(ctx, dest, {
                    freq: 92,
                    endFreq: 48,
                    type: 'sine',
                    start: now,
                    duration: 0.18,
                    peak: 0.18 * g,
                    attack: 0.003,
                })
                const harpNotes = [523.25, 783.99, 1046.5]
                for (let i = 0; i < harpNotes.length; i += 1) {
                    scheduleFmBellLayer(ctx, dest, {
                        freq: harpNotes[i] * safeRate,
                        start: now + i * 0.02,
                        duration: 0.28,
                        peak: (0.11 - i * 0.015) * g,
                        carrierType: 'sine',
                        modRatio: 2.0,
                        modIndex: 0.36,
                        detune: i % 2 === 0 ? -3 : 3,
                        attack: 0.003,
                    })
                }
                return
            }

            case 'slotAnticipation': {
                // Smooth 52Hz cinema heartbeat + warm rising shimmer pad (zero siren screech)
                const chord = [
                    { f0: 293.66, f1: 329.63, type: 'sine' as const, detune: -4 },
                    { f0: 440.0, f1: 493.88, type: 'triangle' as const, detune: 4 },
                    { f0: 587.33, f1: 659.25, type: 'sine' as const, detune: -2 },
                ]
                for (const voice of chord) {
                    scheduleToneLayer(ctx, dest, {
                        freq: voice.f0 * safeRate,
                        endFreq: voice.f1 * safeRate,
                        type: voice.type,
                        start: now,
                        duration: 0.26,
                        peak: 0.068 * g,
                        detune: voice.detune,
                        attack: 0.03,
                    })
                }
                // Warm 52Hz heartbeat double-pulse
                scheduleToneLayer(ctx, dest, {
                    freq: 56,
                    endFreq: 48,
                    type: 'sine',
                    start: now,
                    duration: 0.12,
                    peak: 0.18 * g,
                    attack: 0.004,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 54,
                    endFreq: 46,
                    type: 'sine',
                    start: now + 0.13,
                    duration: 0.12,
                    peak: 0.14 * g,
                    attack: 0.004,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.24,
                    peak: 0.068 * g,
                    filterType: 'bandpass',
                    freq: 520 * safeRate,
                    endFreq: 1950 * safeRate,
                    q: 2.4,
                    attack: 0.04,
                    offset: 0.08,
                })
                return
            }

            case 'slotCoinShower': {
                // Warm glittering velvet coin cascade chimes (no piercing 7kHz shriek)
                const offsets = [0, 0.032, 0.064, 0.098, 0.132, 0.168]
                const pitches = [1174.66, 1318.5, 1567.98, 1760.0, 1975.53, 2093.0]
                for (let i = 0; i < offsets.length; i += 1) {
                    const t = now + offsets[i]
                    const f = pitches[i] * safeRate
                    scheduleFmBellLayer(ctx, dest, {
                        freq: f,
                        start: t,
                        duration: 0.11,
                        peak: 0.068 * g,
                        carrierType: 'sine',
                        modRatio: 2.0,
                        modIndex: 0.28,
                        detune: i % 2 === 0 ? -3 : 3,
                        attack: 0.002,
                    })
                }
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.15,
                    peak: 0.05 * g,
                    filterType: 'bandpass',
                    freq: 2800 * safeRate,
                    q: 3.5,
                    attack: 0.008,
                    offset: 0.22,
                })
                return
            }

            case 'slotJackpot':
            case 'bigwin': {
                // Rich major-9th brass/bell harmonic fanfare
                const isJackpot = event === 'slotJackpot'
                const root = (isJackpot ? 261.63 : 293.66) * safeRate
                const ratios = [1, 1.25, 1.5, 1.875, 2.25] // Major 9th: 1, 3, 5, 7, 9
                const voiceDur = isJackpot ? 0.34 : 0.28

                // Warm sub-bass brass anchor
                scheduleToneLayer(ctx, dest, {
                    freq: root * 0.5,
                    type: 'sine',
                    start: now,
                    duration: voiceDur,
                    peak: 0.11 * g,
                    attack: 0.012,
                })

                for (let i = 0; i < ratios.length; i += 1) {
                    const start = now + i * 0.026
                    const freq = root * ratios[i]
                    scheduleToneLayer(ctx, dest, {
                        freq,
                        type: 'triangle',
                        start,
                        duration: voiceDur,
                        peak: 0.062 * g,
                        detune: -5,
                        attack: 0.012,
                    })
                    scheduleToneLayer(ctx, dest, {
                        freq,
                        type: 'triangle',
                        start,
                        duration: voiceDur,
                        peak: 0.062 * g,
                        detune: 5,
                        attack: 0.012,
                    })
                    if (i === 0 || i === 2 || i === 4) {
                        scheduleToneLayer(ctx, dest, {
                            freq: freq * 2,
                            type: 'sine',
                            start,
                            duration: voiceDur * 0.85,
                            peak: 0.052 * g,
                            detune: 2,
                            attack: 0.004,
                        })
                    }
                }
                return
            }

            case 'thunder':
            case 'slotThunder': {
                // Warm atmospheric snap + deep rolling lowpass sub-thunder rumble
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.085,
                    peak: 0.18 * g,
                    filterType: 'bandpass',
                    freq: 2400 * safeRate,
                    endFreq: 560 * safeRate,
                    q: 1.4,
                    attack: 0.002,
                    offset: 0.03,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now + 0.018,
                    duration: 0.36,
                    peak: 0.22 * g,
                    filterType: 'lowpass',
                    freq: 380,
                    endFreq: 110,
                    q: 1.0,
                    attack: 0.015,
                    offset: 0.12,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 108 * safeRate,
                    endFreq: 42,
                    type: 'sine',
                    start: now,
                    duration: 0.30,
                    peak: 0.18 * g,
                    attack: 0.004,
                })
                return
            }

            case 'katana':
            case 'slotKatanaSlash': {
                // Silky steel air-slice whoosh + warm singing tempered steel harmonic
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.13,
                    peak: 0.18 * g,
                    filterType: 'bandpass',
                    freq: 2800 * safeRate,
                    endFreq: 520 * safeRate,
                    q: 2.4,
                    attack: 0.005,
                    offset: 0.09,
                })
                scheduleFmBellLayer(ctx, dest, {
                    freq: 1680 * safeRate,
                    start: now + 0.005,
                    duration: 0.14,
                    peak: 0.072 * g,
                    carrierType: 'sine',
                    modRatio: 1.6,
                    modIndex: 0.22,
                    detune: -3,
                    attack: 0.003,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 2480 * safeRate,
                    endFreq: 2240 * safeRate,
                    type: 'sine',
                    start: now + 0.007,
                    duration: 0.11,
                    peak: 0.046 * g,
                    detune: 4,
                    attack: 0.003,
                })
                return
            }

            case 'duel':
            case 'slotDuelShot': {
                // Crisp revolver hammer snap + punchy chest thump + warm dusty canyon tail
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.068,
                    peak: 0.20 * g,
                    filterType: 'bandpass',
                    freq: 2400 * safeRate,
                    endFreq: 520 * safeRate,
                    q: 1.6,
                    attack: 0.002,
                    offset: 0.14,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 155 * safeRate,
                    endFreq: 50,
                    type: 'triangle',
                    start: now,
                    duration: 0.12,
                    peak: 0.20 * g,
                    attack: 0.002,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now + 0.016,
                    duration: 0.18,
                    peak: 0.10 * g,
                    filterType: 'lowpass',
                    freq: 980,
                    endFreq: 240,
                    q: 0.85,
                    attack: 0.008,
                    offset: 0.21,
                })
                return
            }

            case 'bankerRing': {
                // Broadcast game-show studio twin-bell hotline ring
                const bursts = [0, 0.115]
                for (let i = 0; i < bursts.length; i += 1) {
                    const t = now + bursts[i]
                    scheduleToneLayer(ctx, dest, {
                        freq: 440 * safeRate,
                        type: 'sine',
                        start: t,
                        duration: 0.095,
                        peak: 0.12 * g,
                        detune: -3,
                        attack: 0.004,
                    })
                    scheduleToneLayer(ctx, dest, {
                        freq: 480 * safeRate,
                        type: 'sine',
                        start: t,
                        duration: 0.095,
                        peak: 0.11 * g,
                        detune: 4,
                        attack: 0.004,
                    })
                    scheduleToneLayer(ctx, dest, {
                        freq: 1320 * safeRate,
                        type: 'triangle',
                        start: t,
                        duration: 0.085,
                        peak: 0.075 * g,
                        attack: 0.002,
                    })
                    scheduleNoiseBurst(graph, dest, {
                        color: 'white',
                        start: t,
                        duration: 0.022,
                        peak: 0.08 * g,
                        filterType: 'bandpass',
                        freq: 3600 * safeRate,
                        q: 10,
                        attack: 0.001,
                        offset: 0.05 + i * 0.08,
                    })
                }
                return
            }

            case 'briefcaseOpen': {
                // Heavy brass clasp snap + hydraulic lid release + reveal shimmer
                scheduleNoiseBurst(graph, dest, {
                    color: 'white',
                    start: now,
                    duration: 0.022,
                    peak: 0.18 * g,
                    filterType: 'bandpass',
                    freq: 3100 * safeRate,
                    q: 9,
                    attack: 0.001,
                    offset: 0.06,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 245 * safeRate,
                    endFreq: 135 * safeRate,
                    type: 'triangle',
                    start: now,
                    duration: 0.065,
                    peak: 0.13 * g,
                    attack: 0.002,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now + 0.018,
                    duration: 0.12,
                    peak: 0.11 * g,
                    filterType: 'bandpass',
                    freq: 920 * safeRate,
                    endFreq: 2650 * safeRate,
                    q: 2.2,
                    attack: 0.01,
                    offset: 0.14,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 587.33 * safeRate,
                    type: 'sine',
                    start: now + 0.045,
                    duration: 0.16,
                    peak: 0.085 * g,
                    detune: -4,
                    attack: 0.006,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 880 * safeRate,
                    type: 'sine',
                    start: now + 0.055,
                    duration: 0.15,
                    peak: 0.068 * g,
                    detune: 4,
                    attack: 0.006,
                })
                return
            }

            case 'wheelLand': {
                // Weighted studio flapper detent clack + crisp celebratory triad
                scheduleNoiseBurst(graph, dest, {
                    color: 'white',
                    start: now,
                    duration: 0.02,
                    peak: 0.17 * g,
                    filterType: 'bandpass',
                    freq: 2650 * safeRate,
                    q: 3.6,
                    attack: 0.001,
                    offset: 0.12,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 190 * safeRate,
                    endFreq: 78,
                    type: 'triangle',
                    start: now,
                    duration: 0.06,
                    peak: 0.15 * g,
                    attack: 0.002,
                })
                const notes = [783.99, 987.77, 1174.66]
                for (let i = 0; i < notes.length; i += 1) {
                    scheduleToneLayer(ctx, dest, {
                        freq: notes[i] * safeRate,
                        type: 'sine',
                        start: now + 0.015 + i * 0.02,
                        duration: 0.18,
                        peak: 0.085 * g,
                        detune: i % 2 === 0 ? -3 : 3,
                        attack: 0.003,
                    })
                }
                return
            }

            case 'jetTakeoff': {
                // Stratospheric jet afterburner sweep + rising turbine-synth shimmer
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.36,
                    peak: 0.18 * g,
                    filterType: 'lowpass',
                    freq: 340 * safeRate,
                    endFreq: 2400 * safeRate,
                    q: 1.5,
                    attack: 0.04,
                    offset: 0.08,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 185 * safeRate,
                    endFreq: 980 * safeRate,
                    type: 'triangle',
                    start: now,
                    duration: 0.32,
                    peak: 0.11 * g,
                    detune: -5,
                    attack: 0.025,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 277.18 * safeRate,
                    endFreq: 1480 * safeRate,
                    type: 'sine',
                    start: now + 0.02,
                    duration: 0.30,
                    peak: 0.08 * g,
                    detune: 5,
                    attack: 0.03,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 1760 * safeRate,
                    endFreq: 2637 * safeRate,
                    type: 'sine',
                    start: now + 0.07,
                    duration: 0.18,
                    peak: 0.045 * g,
                    attack: 0.015,
                })
                return
            }

            case 'reelClack': {
                // Layered mechanical reel-stop clack: cushioned steel drum thud + spring detent pawl + brass click
                scheduleToneLayer(ctx, dest, {
                    freq: 128 * safeRate,
                    endFreq: 52,
                    type: 'sine',
                    start: now,
                    duration: 0.085,
                    peak: 0.22 * g,
                    attack: 0.0015,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 460 * safeRate,
                    endFreq: 195 * safeRate,
                    type: 'triangle',
                    start: now + 0.002,
                    duration: 0.036,
                    peak: 0.11 * g,
                    attack: 0.0015,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'white',
                    start: now,
                    duration: 0.018,
                    peak: 0.16 * g,
                    filterType: 'bandpass',
                    freq: 1850 * safeRate,
                    endFreq: 920 * safeRate,
                    q: 3.4,
                    attack: 0.001,
                    offset: 0.04,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now + 0.01,
                    duration: 0.026,
                    peak: 0.10 * g,
                    filterType: 'bandpass',
                    freq: 840 * safeRate,
                    q: 2.2,
                    attack: 0.002,
                    offset: 0.16,
                })
                return
            }

            case 'tensionPulse': {
                // Cinema tension-heartbeat riser: double-lub-dub sub pulse + escalating resonant breath + fifth shimmer
                scheduleToneLayer(ctx, dest, {
                    freq: 62 * safeRate,
                    endFreq: 46,
                    type: 'sine',
                    start: now,
                    duration: 0.115,
                    peak: 0.22 * g,
                    attack: 0.004,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 56 * safeRate,
                    endFreq: 44,
                    type: 'sine',
                    start: now + 0.125,
                    duration: 0.135,
                    peak: 0.17 * g,
                    attack: 0.004,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 220 * safeRate,
                    endFreq: 261.63 * safeRate,
                    type: 'triangle',
                    start: now,
                    duration: 0.28,
                    peak: 0.075 * g,
                    detune: -4,
                    attack: 0.028,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 329.63 * safeRate,
                    endFreq: 392.0 * safeRate,
                    type: 'sine',
                    start: now + 0.015,
                    duration: 0.27,
                    peak: 0.068 * g,
                    detune: 4,
                    attack: 0.032,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.28,
                    peak: 0.08 * g,
                    filterType: 'bandpass',
                    freq: 460 * safeRate,
                    endFreq: 2200 * safeRate,
                    q: 2.6,
                    attack: 0.045,
                    offset: 0.07,
                })
                return
            }

            case 'megaFanfare': {
                // Grand multi-layered mega-win brass fanfare + soaring celesta arpeggio shimmer
                const root = 261.63 * safeRate
                const brassChord = [1, 1.25, 1.5, 1.875, 2.0, 2.25]
                scheduleToneLayer(ctx, dest, {
                    freq: root * 0.5,
                    type: 'sine',
                    start: now,
                    duration: 0.44,
                    peak: 0.15 * g,
                    attack: 0.014,
                })
                for (let i = 0; i < brassChord.length; i += 1) {
                    const t = now + i * 0.024
                    const freq = root * brassChord[i]
                    scheduleToneLayer(ctx, dest, {
                        freq,
                        type: 'triangle',
                        start: t,
                        duration: 0.38,
                        peak: 0.064 * g,
                        detune: -6,
                        attack: 0.012,
                    })
                    scheduleToneLayer(ctx, dest, {
                        freq,
                        type: 'triangle',
                        start: t,
                        duration: 0.38,
                        peak: 0.064 * g,
                        detune: 6,
                        attack: 0.012,
                    })
                }
                const shimmerNotes = [1046.5, 1318.51, 1567.98, 2093.0]
                for (let i = 0; i < shimmerNotes.length; i += 1) {
                    scheduleFmBellLayer(ctx, dest, {
                        freq: shimmerNotes[i] * safeRate,
                        start: now + 0.045 + i * 0.032,
                        duration: 0.26,
                        peak: 0.056 * g,
                        carrierType: 'sine',
                        modRatio: 2.0,
                        modIndex: 0.30,
                        detune: i % 2 === 0 ? -3 : 3,
                        attack: 0.003,
                    })
                }
                return
            }

            case 'mahjongTile': {
                // Crisp bone-and-jade tile click with warm hardwood resonance
                scheduleToneLayer(ctx, dest, {
                    freq: 1480 * safeRate,
                    endFreq: 620 * safeRate,
                    type: 'triangle',
                    start: now,
                    duration: 0.045,
                    peak: 0.14 * g,
                    attack: 0.0015,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 260 * safeRate,
                    endFreq: 165 * safeRate,
                    type: 'sine',
                    start: now,
                    duration: 0.055,
                    peak: 0.12 * g,
                    attack: 0.002,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'white',
                    start: now,
                    duration: 0.022,
                    peak: 0.16 * g,
                    filterType: 'bandpass',
                    freq: 3350 * safeRate,
                    q: 8.5,
                    attack: 0.001,
                    offset: 0.04,
                })
                return
            }

            case 'cardPeel': {
                // Silky linen card corner bend and slow velvet peel
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.12,
                    peak: 0.15 * g,
                    filterType: 'bandpass',
                    freq: 920 * safeRate,
                    endFreq: 2550 * safeRate,
                    q: 2.1,
                    attack: 0.015,
                    offset: 0.06,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'white',
                    start: now + 0.05,
                    duration: 0.032,
                    peak: 0.13 * g,
                    filterType: 'highpass',
                    freq: 2600 * safeRate,
                    q: 1.0,
                    attack: 0.002,
                    offset: 0.14,
                })
                return
            }

            case 'derbyBell': {
                // Resonant brass racetrack starting bell with bright metallic decay
                scheduleFmBellLayer(ctx, dest, {
                    freq: 1046.5 * safeRate,
                    start: now,
                    duration: 0.36,
                    peak: 0.15 * g,
                    carrierType: 'sine',
                    modRatio: 2.4,
                    modIndex: 0.45,
                    detune: -3,
                    attack: 0.002,
                })
                scheduleFmBellLayer(ctx, dest, {
                    freq: 1567.98 * safeRate,
                    start: now + 0.008,
                    duration: 0.30,
                    peak: 0.11 * g,
                    carrierType: 'triangle',
                    modRatio: 1.5,
                    modIndex: 0.3,
                    detune: 4,
                    attack: 0.002,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'white',
                    start: now,
                    duration: 0.018,
                    peak: 0.12 * g,
                    filterType: 'bandpass',
                    freq: 4200 * safeRate,
                    q: 10,
                    attack: 0.001,
                    offset: 0.08,
                })
                return
            }

            case 'crowdCheer': {
                // Warm studio audience cheer & applause swell
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.42,
                    peak: 0.17 * g,
                    filterType: 'bandpass',
                    freq: 760 * safeRate,
                    endFreq: 1650 * safeRate,
                    q: 1.1,
                    attack: 0.06,
                    offset: 0.03,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now + 0.04,
                    duration: 0.36,
                    peak: 0.12 * g,
                    filterType: 'bandpass',
                    freq: 1850 * safeRate,
                    endFreq: 2450 * safeRate,
                    q: 1.5,
                    attack: 0.08,
                    offset: 0.16,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: 392.0 * safeRate,
                    endFreq: 523.25 * safeRate,
                    type: 'sine',
                    start: now + 0.03,
                    duration: 0.34,
                    peak: 0.055 * g,
                    attack: 0.05,
                })
                return
            }

            case 'goldFlip': {
                // Bright solid-gold coin spin & harmonic ring
                scheduleFmBellLayer(ctx, dest, {
                    freq: 2637.02 * safeRate,
                    start: now,
                    duration: 0.24,
                    peak: 0.12 * g,
                    carrierType: 'sine',
                    modRatio: 1.5,
                    modIndex: 0.25,
                    detune: -3,
                    attack: 0.0015,
                })
                scheduleFmBellLayer(ctx, dest, {
                    freq: 3951.07 * safeRate,
                    start: now + 0.006,
                    duration: 0.19,
                    peak: 0.085 * g,
                    carrierType: 'sine',
                    modRatio: 2.0,
                    modIndex: 0.2,
                    detune: 4,
                    attack: 0.0015,
                })
                scheduleNoiseBurst(graph, dest, {
                    color: 'pink',
                    start: now,
                    duration: 0.045,
                    peak: 0.075 * g,
                    filterType: 'bandpass',
                    freq: 2900 * safeRate,
                    q: 3.5,
                    attack: 0.003,
                    offset: 0.1,
                })
                return
            }

            case 'diceTower': {
                // Cascading wooden dice tower tumble & felt bounce
                const knocks = [0, 0.042, 0.088]
                const freqs = [460, 390, 310]
                for (let i = 0; i < knocks.length; i += 1) {
                    const t = now + knocks[i]
                    scheduleToneLayer(ctx, dest, {
                        freq: freqs[i] * safeRate,
                        endFreq: freqs[i] * 0.55 * safeRate,
                        type: 'triangle',
                        start: t,
                        duration: 0.036,
                        peak: (0.14 - i * 0.018) * g,
                        attack: 0.0015,
                    })
                    scheduleNoiseBurst(graph, dest, {
                        color: 'pink',
                        start: t,
                        duration: 0.022,
                        peak: 0.11 * g,
                        filterType: 'bandpass',
                        freq: (1650 - i * 240) * safeRate,
                        q: 2.6,
                        attack: 0.001,
                        offset: 0.05 + i * 0.06,
                    })
                }
                return
            }

            default: {
                // Warm dual-detuned triangle/sine FM bell + gentle harmonic fifth/octave voice
                const spec = FALLBACK_TONES[event]
                const dur = Math.max(0.035, spec.duration)
                const attack = Math.min(0.006, dur * 0.25)
                const baseFreq = clampRange(spec.freq * safeRate, 60, 4200)
                const peakBase = Math.min(0.16, 0.14 * g)

                scheduleFmBellLayer(ctx, dest, {
                    freq: baseFreq,
                    start: now,
                    duration: dur,
                    peak: peakBase * 0.56,
                    carrierType: spec.type,
                    modRatio: 2.0,
                    modIndex: 0.30,
                    detune: -3,
                    attack,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: baseFreq,
                    type: 'sine',
                    start: now,
                    duration: dur,
                    peak: peakBase * 0.42,
                    detune: 3,
                    attack,
                })
                scheduleToneLayer(ctx, dest, {
                    freq: clampRange(baseFreq * spec.interval, 80, 5600),
                    type: 'sine',
                    start: now,
                    duration: dur * 0.85,
                    peak: peakBase * 0.28,
                    detune: 2,
                    attack,
                })
            }
        }
    } catch {
        // Audio is an optional enhancement; never block gameplay.
    }
}

// ---------------------------------------------------------------------------
// Generative Theme Ambient Bed (Lowpass Filtered Warm Synth Pad, 420-680 Hz)
// ---------------------------------------------------------------------------

type AmbientThemePreset = {
    frequencies: readonly [number, number, number, number]
    waveforms: readonly ['sine' | 'triangle', 'sine' | 'triangle', 'sine' | 'triangle', 'sine' | 'triangle']
    detunes: readonly [number, number, number, number]
    filterHz: number
    filterQ: number
    lfoHz: number
    lfoDepthHz: number
    padGain: number
}

export const AMBIENT_THEME_PRESETS: Readonly<Record<AmbientThemeId, AmbientThemePreset>> = {
    olympus: {
        // Celestial Aadd9 open fifths (A2, E3, B3, C#4)
        frequencies: [110.0, 164.81, 246.94, 277.18],
        waveforms: ['sine', 'triangle', 'sine', 'sine'],
        detunes: [-5, 4, -3, 6],
        filterHz: 540,
        filterQ: 0.9,
        lfoHz: 0.08,
        lfoDepthHz: 65,
        padGain: 0.075,
    },
    western: {
        // Warm open desert Dm7 drone (D2, A2, C3, F3)
        frequencies: [73.42, 110.0, 130.81, 174.61],
        waveforms: ['triangle', 'sine', 'triangle', 'sine'],
        detunes: [-6, 3, 5, -4],
        filterHz: 460,
        filterQ: 1.1,
        lfoHz: 0.06,
        lfoDepthHz: 35,
        padGain: 0.075,
    },
    samurai: {
        // Serene Esus2 meditative fourths & fifths (E2, B2, E3, F#3)
        frequencies: [82.41, 123.47, 164.81, 185.0],
        waveforms: ['sine', 'sine', 'triangle', 'sine'],
        detunes: [-4, 4, -2, 5],
        filterHz: 490,
        filterQ: 0.85,
        lfoHz: 0.07,
        lfoDepthHz: 45,
        padGain: 0.07,
    },
    casino: {
        // Smooth velvet Fmaj9 lounge pad (F2, C3, E3, G3)
        frequencies: [87.31, 130.81, 164.81, 196.0],
        waveforms: ['sine', 'triangle', 'sine', 'sine'],
        detunes: [-4, 5, -3, 3],
        filterHz: 520,
        filterQ: 0.8,
        lfoHz: 0.09,
        lfoDepthHz: 55,
        padGain: 0.072,
    },
    vault: {
        // Sleek titanium Gm9 sub-fifth bed (G2, D3, F3, A3)
        frequencies: [98.0, 146.83, 174.61, 220.0],
        waveforms: ['triangle', 'sine', 'sine', 'triangle'],
        detunes: [-5, 3, -4, 6],
        filterHz: 445,
        filterQ: 1.2,
        lfoHz: 0.05,
        lfoDepthHz: 22,
        padGain: 0.07,
    },
    candy: {
        // Airy pastel Cmaj7 shimmer pad (C3, E3, G3, B3)
        frequencies: [130.81, 164.81, 196.0, 246.94],
        waveforms: ['sine', 'sine', 'triangle', 'sine'],
        detunes: [-3, 4, -2, 5],
        filterHz: 620,
        filterQ: 0.7,
        lfoHz: 0.11,
        lfoDepthHz: 50,
        padGain: 0.07,
    },
    lounge: {
        // Luxury gold-emerald jazz-lounge vault bed (Ebmaj9: Eb2, Bb2, D3, F3)
        frequencies: [77.78, 116.54, 146.83, 174.61],
        waveforms: ['sine', 'triangle', 'sine', 'sine'],
        detunes: [-4, 5, -3, 4],
        filterHz: 510,
        filterQ: 0.95,
        lfoHz: 0.08,
        lfoDepthHz: 48,
        padGain: 0.074,
    },
    noir: {
        // Tense broadcast game-show obsidian pulse (Cm(add9): C2, G2, D3, Eb3)
        frequencies: [65.41, 98.0, 146.83, 155.56],
        waveforms: ['triangle', 'sine', 'sine', 'triangle'],
        detunes: [-6, 3, -4, 5],
        filterHz: 435,
        filterQ: 1.35,
        lfoHz: 0.14,
        lfoDepthHz: 40,
        padGain: 0.072,
    },
    disco: {
        // Upbeat retro-cyber synth-disco groove (F#m9: F#2, C#3, E3, G#3)
        frequencies: [92.5, 138.59, 164.81, 207.65],
        waveforms: ['triangle', 'sine', 'triangle', 'sine'],
        detunes: [-5, 6, -3, 4],
        filterHz: 640,
        filterQ: 1.15,
        lfoHz: 0.22,
        lfoDepthHz: 75,
        padGain: 0.072,
    },
    space: {
        // Sleek stratospheric turbine-synth radar hum (Dsus2/add9: D2, A2, E3, A3)
        frequencies: [73.42, 110.0, 164.81, 220.0],
        waveforms: ['sine', 'sine', 'triangle', 'sine'],
        detunes: [-4, 4, -2, 6],
        filterHz: 585,
        filterQ: 1.05,
        lfoHz: 0.12,
        lfoDepthHz: 68,
        padGain: 0.07,
    },
    spirit: {
        // Ethereal moonlight anime celesta-synth pad (Badd9: B2, F#3, B3, C#4)
        frequencies: [123.47, 185.0, 246.94, 277.18],
        waveforms: ['sine', 'sine', 'triangle', 'sine'],
        detunes: [-4, 5, -3, 6],
        filterHz: 560,
        filterQ: 0.9,
        lfoHz: 0.09,
        lfoDepthHz: 55,
        padGain: 0.072,
    },
    shrine: {
        // Regal Asian VIP golden-jade pentatonic gong-drone pad (D9sus4: D2, A2, D3, E3)
        frequencies: [73.42, 110.0, 146.83, 164.81],
        waveforms: ['sine', 'triangle', 'sine', 'sine'],
        detunes: [-5, 4, -2, 5],
        filterHz: 480,
        filterQ: 1.0,
        lfoHz: 0.07,
        lfoDepthHz: 42,
        padGain: 0.072,
    },
    // 5 Studio Procedural BGM Theme Profiles (v2.12.0 Audio Studio)
    'cyber-tokyo': {
        // Neon Neo-Tokyo pentatonic synth-shrine bed (F#m11: F#2, C#3, E3, B3)
        frequencies: [92.5, 138.59, 164.81, 246.94],
        waveforms: ['triangle', 'sine', 'triangle', 'sine'],
        detunes: [-6, 5, -3, 7],
        filterHz: 590,
        filterQ: 1.18,
        lfoHz: 0.18,
        lfoDepthHz: 72,
        padGain: 0.074,
    },
    'mythic-olympus': {
        // Glacial & celestial fifths brass-choir bed (Gadd9: G2, D3, A3, B3)
        frequencies: [98.0, 146.83, 220.0, 246.94],
        waveforms: ['sine', 'triangle', 'sine', 'sine'],
        detunes: [-5, 4, -4, 6],
        filterHz: 530,
        filterQ: 0.95,
        lfoHz: 0.08,
        lfoDepthHz: 60,
        padGain: 0.075,
    },
    'macau-velvet': {
        // Warm late-night high-roller velvet chord bed (Dbmaj9: Db2, Ab2, C3, Eb3)
        frequencies: [69.3, 103.83, 130.81, 155.56],
        waveforms: ['sine', 'triangle', 'sine', 'sine'],
        detunes: [-4, 5, -3, 4],
        filterHz: 495,
        filterQ: 0.88,
        lfoHz: 0.075,
        lfoDepthHz: 46,
        padGain: 0.074,
    },
    'neon-showtime': {
        // Vibrant studio stage groove chord bed (Em9: E2, B2, F#3, G3)
        frequencies: [82.41, 123.47, 185.0, 196.0],
        waveforms: ['triangle', 'sine', 'triangle', 'sine'],
        detunes: [-5, 6, -3, 5],
        filterHz: 635,
        filterQ: 1.12,
        lfoHz: 0.21,
        lfoDepthHz: 74,
        padGain: 0.073,
    },
    'western-frontier': {
        // Dusty saloon twilight drone bed (Am7sus4: A1, E2, G2, D3)
        frequencies: [55.0, 82.41, 98.0, 146.83],
        waveforms: ['triangle', 'sine', 'triangle', 'sine'],
        detunes: [-6, 4, 5, -4],
        filterHz: 455,
        filterQ: 1.15,
        lfoHz: 0.065,
        lfoDepthHz: 38,
        padGain: 0.075,
    },
}

export interface StudioBgmThemeProfile {
    id: StudioBgmThemeId
    label: string
    mood: string
    bpm: number
    keySignature: string
    bgmFolder: string
    preset: AmbientThemePreset
}

export const STUDIO_BGM_THEMES: Readonly<Record<StudioBgmThemeId, StudioBgmThemeProfile>> = {
    'cyber-tokyo': {
        id: 'cyber-tokyo',
        label: 'Cyber Tokyo',
        mood: 'Neo-Tokyo neon shrine & synthwave pulse',
        bpm: 118,
        keySignature: 'F# Minor',
        bgmFolder: 'cyber',
        preset: AMBIENT_THEME_PRESETS['cyber-tokyo'],
    },
    'mythic-olympus': {
        id: 'mythic-olympus',
        label: 'Mythic Olympus',
        mood: 'Celestial summit & glacial citadel brass-choir',
        bpm: 96,
        keySignature: 'G Major 9',
        bgmFolder: 'olympus',
        preset: AMBIENT_THEME_PRESETS['mythic-olympus'],
    },
    'macau-velvet': {
        id: 'macau-velvet',
        label: 'Macau Velvet',
        mood: 'Midnight VIP salon & warm Rhodes jazz',
        bpm: 88,
        keySignature: 'Db Major 9',
        bgmFolder: 'games/baccarat',
        preset: AMBIENT_THEME_PRESETS['macau-velvet'],
    },
    'neon-showtime': {
        id: 'neon-showtime',
        label: 'Neon Showtime',
        mood: 'High-energy live studio wheel & tactical lights',
        bpm: 124,
        keySignature: 'E Minor 9',
        bgmFolder: 'games/wheel',
        preset: AMBIENT_THEME_PRESETS['neon-showtime'],
    },
    'western-frontier': {
        id: 'western-frontier',
        label: 'Western Frontier',
        mood: 'High-noon desert canyon & saloon showdown',
        bpm: 92,
        keySignature: 'A Dorian',
        bgmFolder: 'wanted',
        preset: AMBIENT_THEME_PRESETS['western-frontier'],
    },
}

const STUDIO_BGM_THEME_ALIASES: Readonly<Record<string, StudioBgmThemeId>> = {
    'cyber-tokyo': 'cyber-tokyo',
    'cyber-kitsune': 'cyber-tokyo',
    cyberkitsune: 'cyber-tokyo',
    kitsune: 'cyber-tokyo',
    'blue-samurai': 'cyber-tokyo',
    'ghostblade-strike': 'cyber-tokyo',
    'mythic-olympus': 'mythic-olympus',
    'valkyrie-frost': 'mythic-olympus',
    valkyriefrost: 'mythic-olympus',
    'frost-throne': 'mythic-olympus',
    'zeus-vs-hades': 'mythic-olympus',
    'gates-ascent': 'mythic-olympus',
    'storm-banner': 'mythic-olympus',
    'macau-velvet': 'macau-velvet',
    'craps-live': 'macau-velvet',
    craps: 'macau-velvet',
    crapslive: 'macau-velvet',
    'craps-underground': 'macau-velvet',
    'ultimate-holdem': 'macau-velvet',
    ultimateholdem: 'macau-velvet',
    uth: 'macau-velvet',
    'mahjong-vip': 'macau-velvet',
    mahjong: 'macau-velvet',
    mahjongvip: 'macau-velvet',
    'macau-mahjong': 'macau-velvet',
    'baccarat-squeeze': 'macau-velvet',
    baccaratsqueeze: 'macau-velvet',
    'squeeze-baccarat': 'macau-velvet',
    'three-card-poker': 'macau-velvet',
    threecardpoker: 'macau-velvet',
    '3-card-poker': 'macau-velvet',
    '3cp': 'macau-velvet',
    'jade-qipao-ways': 'macau-velvet',
    jadeqipao: 'macau-velvet',
    'qipao-ways': 'macau-velvet',
    'mahjong-ways': 'macau-velvet',
    'bac-bo': 'macau-velvet',
    baccarat: 'macau-velvet',
    blackjack: 'macau-velvet',
    'neon-showtime': 'neon-showtime',
    'skin-roulette': 'neon-showtime',
    skinroulette: 'neon-showtime',
    'cs2-skin-roulette': 'neon-showtime',
    'roulette-x14': 'neon-showtime',
    'skin-jackpot': 'neon-showtime',
    skinjackpot: 'neon-showtime',
    'skin-coinflip': 'neon-showtime',
    skincoinflip: 'neon-showtime',
    'lightning-dice': 'neon-showtime',
    lightningdice: 'neon-showtime',
    'derby-live': 'neon-showtime',
    derbylive: 'neon-showtime',
    'cyber-derby': 'neon-showtime',
    'horse-racing': 'neon-showtime',
    'sky-blimp': 'neon-showtime',
    'crazy-wheel': 'neon-showtime',
    'funky-disco': 'neon-showtime',
    'western-frontier': 'western-frontier',
    'wanted-revelation': 'western-frontier',
    'dust-rail': 'western-frontier',
}

export function resolveStudioBgmTheme(slugOrTheme: string): StudioBgmThemeProfile {
    const key = String(slugOrTheme ?? '').trim().toLowerCase()
    const id = STUDIO_BGM_THEME_ALIASES[key] ?? 'macau-velvet'
    return STUDIO_BGM_THEMES[id]
}

export function startStudioBgmTheme(themeId: StudioBgmThemeId | string): StudioBgmThemeProfile {
    const profile = resolveStudioBgmTheme(themeId)
    startAmbientTheme(profile.id)
    if (mixMusicEnabled && !mixMuted && mixJukeboxMood !== 'silent') {
        bgmEngine.playSlotBgm(profile.bgmFolder, 'idle')
    }
    return profile
}

const AMBIENT_THEME_ALIASES: Readonly<Record<string, AmbientThemeId>> = {
    olympus: 'olympus',
    'gates-ascent': 'olympus',
    mythic: 'olympus',
    'storm-banner': 'olympus',
    'phoenix-megaways': 'olympus',
    'lightning-roulette': 'olympus',
    western: 'western',
    'dust-rail': 'western',
    wanted: 'western',
    'wanted-revelation': 'western',
    samurai: 'samurai',
    'blue-samurai': 'samurai',
    ronin: 'samurai',
    'ghostblade-strike': 'samurai',
    'miko-spirit': 'samurai',
    cyber: 'samurai',
    vault: 'vault',
    'vault-rush': 'vault',
    'bonus-battles': 'vault',
    forge: 'vault',
    'forge-anvil': 'vault',
    iron: 'vault',
    'iron-fist': 'vault',
    candy: 'candy',
    gummy: 'candy',
    'gummy-drops': 'candy',
    coop: 'candy',
    'coop-cluck': 'candy',
    casino: 'casino',
    // Wave 6 Live Game Show bespoke studio ambient beds
    lounge: 'lounge',
    'metropolis-tycoon': 'lounge',
    metropolistycoon: 'lounge',
    'tycoon-wheel': 'lounge',
    noir: 'noir',
    'bankers-vault': 'noir',
    bankersvault: 'noir',
    'deal-vault': 'noir',
    disco: 'disco',
    neon: 'disco',
    'funky-disco': 'disco',
    funkydisco: 'disco',
    'disco-64': 'disco',
    'crazy-wheel': 'disco',
    space: 'space',
    'aviator-jetx': 'space',
    aviatorjetx: 'space',
    jetx: 'space',
    'leverage-arena': 'space',
    // Wave 9 Anime Flagship Slots & Live Game Shows
    'celestial-princess': 'olympus',
    celestialprincess: 'olympus',
    'starlight-princess': 'olympus',
    'celestial-princess-1000': 'olympus',
    spirit: 'spirit',
    'moonlight-trinity': 'spirit',
    moonlighttrinity: 'spirit',
    'trinity-grid': 'spirit',
    'crazy-pachinko': 'disco',
    crazypachinko: 'disco',
    'pachinko-live': 'disco',
    'mega-ball': 'lounge',
    megaball: 'lounge',
    'mega-ball-100x': 'lounge',
    shrine: 'shrine',
    'dragon-tiger': 'shrine',
    dragontiger: 'shrine',
    'dragon-tiger-vip': 'shrine',
    'stock-market-live': 'space',
    stockmarketlive: 'space',
    'stock-market': 'space',
    'pulse-markets': 'space',
    pulsemarkets: 'space',
    'prediction-markets': 'space',
    'polymarket-5m': 'space',
    // Wave 12 Audio Studio 5 Procedural BGM Profiles & Flagship Releases
    'cyber-tokyo': 'cyber-tokyo',
    'cyber-kitsune': 'cyber-tokyo',
    cyberkitsune: 'cyber-tokyo',
    kitsune: 'cyber-tokyo',
    'mythic-olympus': 'mythic-olympus',
    'valkyrie-frost': 'mythic-olympus',
    valkyriefrost: 'mythic-olympus',
    'frost-throne': 'mythic-olympus',
    'zeus-vs-hades': 'mythic-olympus',
    'macau-velvet': 'macau-velvet',
    'craps-live': 'macau-velvet',
    craps: 'macau-velvet',
    crapslive: 'macau-velvet',
    'craps-underground': 'macau-velvet',
    'ultimate-holdem': 'macau-velvet',
    ultimateholdem: 'macau-velvet',
    uth: 'macau-velvet',
    'mahjong-vip': 'macau-velvet',
    mahjong: 'macau-velvet',
    mahjongvip: 'macau-velvet',
    'macau-mahjong': 'macau-velvet',
    'baccarat-squeeze': 'macau-velvet',
    baccaratsqueeze: 'macau-velvet',
    'squeeze-baccarat': 'macau-velvet',
    'three-card-poker': 'macau-velvet',
    threecardpoker: 'macau-velvet',
    '3-card-poker': 'macau-velvet',
    '3cp': 'macau-velvet',
    'jade-qipao-ways': 'shrine',
    jadeqipao: 'shrine',
    'qipao-ways': 'shrine',
    'mahjong-ways': 'shrine',
    'bac-bo': 'macau-velvet',
    'neon-showtime': 'neon-showtime',
    'skin-roulette': 'neon-showtime',
    skinroulette: 'neon-showtime',
    'cs2-skin-roulette': 'neon-showtime',
    'roulette-x14': 'neon-showtime',
    'skin-jackpot': 'neon-showtime',
    skinjackpot: 'neon-showtime',
    'skin-coinflip': 'neon-showtime',
    skincoinflip: 'neon-showtime',
    'lightning-dice': 'neon-showtime',
    lightningdice: 'neon-showtime',
    'prism-pop': 'candy',
    prismpop: 'candy',
    'obsidian-shatter': 'vault',
    obsidianshatter: 'vault',
    'derby-live': 'neon-showtime',
    derbylive: 'neon-showtime',
    'cyber-derby': 'neon-showtime',
    'horse-racing': 'neon-showtime',
    'sky-blimp': 'neon-showtime',
    'western-frontier': 'western-frontier',
}

export function resolveAmbientTheme(themeId: string): AmbientThemeId {
    const key = String(themeId ?? '').trim().toLowerCase()
    return AMBIENT_THEME_ALIASES[key] ?? 'casino'
}

export function resolveAmbientProfile(themeId: string): {
    theme: AmbientThemeId
    preset: AmbientThemePreset
} {
    const theme = resolveAmbientTheme(themeId)
    return {
        theme,
        preset: AMBIENT_THEME_PRESETS[theme],
    }
}

type AmbientVoiceRig = {
    theme: AmbientThemeId
    filter: BiquadFilterNode | null
    padGain: GainNode
    oscillators: OscillatorNode[]
    voiceGains: GainNode[]
    lfoOsc: OscillatorNode | null
    lfoGain: GainNode | null
}

let ambientRig: AmbientVoiceRig | null = null
let boundVisibilityDocument: Document | null = null

function safeStopAndDisconnect(node: { stop?: () => void; disconnect?: () => void } | null): void {
    if (!node) return
    if (typeof node.stop === 'function') {
        try { node.stop() } catch { /* already stopped */ }
    }
    if (typeof node.disconnect === 'function') {
        try { node.disconnect() } catch { /* already disconnected */ }
    }
}

function teardownAmbientRig(): void {
    const rig = ambientRig
    ambientRig = null
    if (!rig) return

    for (const osc of rig.oscillators) safeStopAndDisconnect(osc)
    for (const vg of rig.voiceGains) safeStopAndDisconnect(vg)
    safeStopAndDisconnect(rig.lfoOsc)
    safeStopAndDisconnect(rig.lfoGain)
    safeStopAndDisconnect(rig.filter)
    safeStopAndDisconnect(rig.padGain)
}

const SILENT_AMBIENT_PAD_GAIN = 0.00005

function spawnAmbientRig(theme: AmbientThemeId): void {
    const graph = ensureAudioGraph()
    if (!graph) return

    if (ambientRig && ambientRig.theme === theme) {
        syncWebAudioBuses()
        return
    }

    teardownAmbientRig()

    try {
        const { ctx } = graph
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
            void ctx.resume().catch(() => { /* ignore autoplay restriction */ })
        }

        const preset = AMBIENT_THEME_PRESETS[theme]
        const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0

        // Keep WebAudio compatibility bus effectively silent (<= 0.0001) so zero raw synth drone
        // ever layers over real CC0-1.0 studio MP3 music or stereo room ambience WAV loops.
        const padGain = ctx.createGain()
        padGain.gain.setValueAtTime(SILENT_AMBIENT_PAD_GAIN, now)
        padGain.connect(graph.musicGain)

        let filter: BiquadFilterNode | null = null
        let voiceDest: AudioNode = padGain
        if (typeof ctx.createBiquadFilter === 'function') {
            filter = ctx.createBiquadFilter()
            filter.type = 'lowpass'
            filter.frequency.setValueAtTime(preset.filterHz, now)
            if (filter.Q) filter.Q.setValueAtTime(preset.filterQ, now)
            filter.connect(padGain)
            voiceDest = filter
        }

        const oscillators: OscillatorNode[] = []
        const voiceGains: GainNode[] = []
        const perVoiceLevel = 0.28

        for (let i = 0; i < preset.frequencies.length; i += 1) {
            const osc = ctx.createOscillator()
            const vg = ctx.createGain()
            osc.type = preset.waveforms[i]
            osc.frequency.setValueAtTime(preset.frequencies[i], now)
            if (osc.detune) osc.detune.setValueAtTime(preset.detunes[i], now)
            vg.gain.setValueAtTime(perVoiceLevel, now)
            osc.connect(vg)
            vg.connect(voiceDest)
            osc.start(now)
            oscillators.push(osc)
            voiceGains.push(vg)
        }

        let lfoOsc: OscillatorNode | null = null
        let lfoGain: GainNode | null = null
        if (filter) {
            try {
                lfoOsc = ctx.createOscillator()
                lfoGain = ctx.createGain()
                lfoOsc.type = 'sine'
                lfoOsc.frequency.setValueAtTime(preset.lfoHz, now)
                lfoGain.gain.setValueAtTime(preset.lfoDepthHz, now)
                lfoOsc.connect(lfoGain)
                lfoGain.connect(filter.frequency)
                lfoOsc.start(now)
            } catch {
                safeStopAndDisconnect(lfoOsc)
                safeStopAndDisconnect(lfoGain)
                lfoOsc = null
                lfoGain = null
            }
        }

        ambientRig = {
            theme,
            filter,
            padGain,
            oscillators,
            voiceGains,
            lfoOsc,
            lfoGain,
        }
        if (tensionDuckActive) {
            applyAmbientTensionFilter(true, 0)
        }
        syncWebAudioBuses()
    } catch {
        teardownAmbientRig()
    }
}

function handleVisibilityChange(): void {
    if (isDocumentHidden()) {
        teardownAmbientRig()
        stopAmbienceHowl(true)
        syncWebAudioBuses()
        return
    }
    if (activeAmbientTheme && mixMusicEnabled && !mixMuted) {
        spawnAmbientRig(activeAmbientTheme)
    }
    if (!mixMuted && mixAmbienceScene !== 'off' && mixAmbienceVolume > 0 && (mixMusicEnabled || mixAmbienceScene !== 'auto')) {
        syncAmbienceHowl(lastRequestedBgm.folder)
    }
    syncWebAudioBuses()
}

function ensureVisibilityListener(): void {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return
    if (boundVisibilityDocument === document) return
    if (boundVisibilityDocument && typeof boundVisibilityDocument.removeEventListener === 'function') {
        try {
            boundVisibilityDocument.removeEventListener('visibilitychange', handleVisibilityChange)
        } catch { /* ignore */ }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    boundVisibilityDocument = document
}

export function startAmbientTheme(themeId: string): void {
    ensureVisibilityListener()
    const moodDef = getJukeboxMoodDef(mixJukeboxMood)
    const resolved = moodDef.ambientTheme ?? resolveAmbientTheme(themeId)
    if (mixMuted) {
        teardownAmbientRig()
        stopAmbienceHowl(true)
        activeAmbientTheme = null
        syncWebAudioBuses()
        notifyAudioMixListeners()
        return
    }

    activeAmbientTheme = resolved
    if (!mixMusicEnabled || mixJukeboxMood === 'silent' || isDocumentHidden()) {
        teardownAmbientRig()
        syncWebAudioBuses()
        notifyAudioMixListeners()
        return
    }

    spawnAmbientRig(resolved)
    syncAmbienceHowl(themeId)
    notifyAudioMixListeners()
}

export function stopAmbientTheme(): void {
    activeAmbientTheme = null
    teardownAmbientRig()
    stopAmbienceHowl(true)
    syncWebAudioBuses()
    notifyAudioMixListeners()
}

// ---------------------------------------------------------------------------
// Exported Independent Mix Controls & Studio Jukebox API (Persisted via Storage)
// ---------------------------------------------------------------------------

export function getStudioJukeboxTracks(): readonly StudioJukeboxTrack[] {
    return STUDIO_JUKEBOX_TRACKS
}

export function getCurrentStudioTrack(): StudioJukeboxTrack {
    return findStudioTrackById(mixCurrentTrackId)
}

export function getStudioShuffle(): boolean {
    return mixShuffle
}

export function toggleStudioShuffle(): boolean {
    mixShuffle = !mixShuffle
    persistAudioMix()
    notifyAudioMixListeners()
    return mixShuffle
}

export function selectStudioTrack(trackId: string | null): StudioJukeboxTrack {
    if (trackId === null || trackId === '' || trackId === 'auto') {
        mixSelectedTrackId = null
        const moodDef = getJukeboxMoodDef(mixJukeboxMood)
        const folder = moodDef.bgmFolder ?? lastRequestedBgm.folder
        const resolved = resolveStudioTrackForFolder(folder)
        mixCurrentTrackId = resolved.id
        persistAudioMix()
        if (mixMusicEnabled && !mixMuted && mixJukeboxMood !== 'silent') {
            bgmEngine.playSlotBgm(lastRequestedBgm.folder, lastRequestedBgm.mode)
        }
        notifyAudioMixListeners()
        return resolved
    }

    const normalized = normalizeStudioTrackId(trackId)
    if (!normalized) {
        return getCurrentStudioTrack()
    }

    if (mixCurrentTrackId && mixCurrentTrackId !== normalized) {
        trackHistoryStack.push(mixCurrentTrackId)
        if (trackHistoryStack.length > 32) {
            trackHistoryStack.shift()
        }
    }

    mixSelectedTrackId = normalized
    mixCurrentTrackId = normalized
    if (mixJukeboxMood === 'silent') {
        mixJukeboxMood = 'auto'
    }
    persistAudioMix()

    if (mixMusicEnabled && !mixMuted) {
        bgmEngine.playSlotBgm(lastRequestedBgm.folder, lastRequestedBgm.mode)
    }
    notifyAudioMixListeners()
    return findStudioTrackById(normalized)
}

export function nextStudioTrack(): StudioJukeboxTrack {
    const count = STUDIO_JUKEBOX_TRACKS.length
    const activeId = mixSelectedTrackId ?? mixCurrentTrackId
    const currentIdx = Math.max(
        0,
        STUDIO_JUKEBOX_TRACKS.findIndex((track) => track.id === activeId),
    )

    let nextIdx: number
    if (mixShuffle && count > 1) {
        shuffleStepCounter += 1
        // Coprime stride produces deterministic non-repeating shuffle order without Math.random()
        const stride = 5 + ((shuffleStepCounter * 3) % Math.max(1, count - 2))
        nextIdx = (currentIdx + stride) % count
        if (nextIdx === currentIdx) {
            nextIdx = (currentIdx + 1) % count
        }
    } else {
        nextIdx = (currentIdx + 1) % count
    }

    return selectStudioTrack(STUDIO_JUKEBOX_TRACKS[nextIdx].id)
}

export function prevStudioTrack(): StudioJukeboxTrack {
    if (mixShuffle && trackHistoryStack.length > 0) {
        const previousId = trackHistoryStack.pop()!
        if (STUDIO_TRACK_BY_ID.has(previousId)) {
            mixSelectedTrackId = previousId
            mixCurrentTrackId = previousId
            if (mixJukeboxMood === 'silent') {
                mixJukeboxMood = 'auto'
            }
            persistAudioMix()
            if (mixMusicEnabled && !mixMuted) {
                bgmEngine.playSlotBgm(lastRequestedBgm.folder, lastRequestedBgm.mode)
            }
            notifyAudioMixListeners()
            return findStudioTrackById(previousId)
        }
    }

    const count = STUDIO_JUKEBOX_TRACKS.length
    const activeId = mixSelectedTrackId ?? mixCurrentTrackId
    const currentIdx = Math.max(
        0,
        STUDIO_JUKEBOX_TRACKS.findIndex((track) => track.id === activeId),
    )
    const prevIdx = (currentIdx - 1 + count) % count
    return selectStudioTrack(STUDIO_JUKEBOX_TRACKS[prevIdx].id)
}

export function getAmbienceVolume(): number {
    return clamp01(Number.isFinite(mixAmbienceVolume) ? mixAmbienceVolume : DEFAULT_AMBIENCE_VOLUME)
}

export function setAmbienceVolume(vol: number): void {
    if (typeof vol !== 'number' || !Number.isFinite(vol)) return
    const clamped = clamp01(vol)
    mixAmbienceVolume = clamped
    persistAudioMix()
    if (clamped <= 0 || mixMuted || mixAmbienceScene === 'off') {
        stopAmbienceHowl(true)
    } else {
        syncAmbienceHowl(lastRequestedBgm.folder)
    }
    notifyAudioMixListeners()
}

export function getAmbienceScene(): AmbienceSceneId {
    return mixAmbienceScene
}

export function setAmbienceScene(scene: AmbienceSceneId): void {
    const normalized = normalizeAmbienceScene(scene)
    mixAmbienceScene = normalized
    persistAudioMix()
    if (normalized === 'off' || mixAmbienceVolume <= 0 || mixMuted) {
        stopAmbienceHowl(true)
    } else {
        syncAmbienceHowl(lastRequestedBgm.folder)
    }
    notifyAudioMixListeners()
}

export function getMasterVolume(): number {
    return resolveMasterVolume()
}

export function setMasterVolume(vol: number): void {
    if (typeof vol !== 'number' || !Number.isFinite(vol)) return
    const clamped = clamp01(vol)
    mixMasterVolume = clamped
    persistAudioMix()
    if (walletStore.getState().volume !== clamped) {
        isSyncingStoreFromAudio = true
        try {
            walletStore.getState().setAudioPrefs({ volume: clamped })
        } finally {
            isSyncingStoreFromAudio = false
        }
    }
    audioEngine.setVolume(clamped)
    notifyAudioMixListeners()
}

export function getSfxVolume(): number {
    return clamp01(Number.isFinite(mixSfxVolume) ? mixSfxVolume : DEFAULT_SFX_VOLUME)
}

export function setSfxVolume(vol: number): void {
    if (typeof vol !== 'number' || !Number.isFinite(vol)) return
    const clamped = clamp01(vol)
    mixSfxVolume = clamped
    persistAudioMix()
    audioEngine.setSfxVolume(clamped)
    syncWebAudioBuses()
    if (walletStore.getState().sfxVolume !== clamped) {
        isSyncingStoreFromAudio = true
        try {
            walletStore.getState().setSfxVolume(clamped)
        } finally {
            isSyncingStoreFromAudio = false
        }
    }
    notifyAudioMixListeners()
}

export function getBgmVolume(): number {
    return clamp01(Number.isFinite(mixMusicVolume) ? mixMusicVolume : DEFAULT_BGM_VOLUME)
}

export function getMusicVolume(): number {
    return getBgmVolume()
}

export function setBgmVolume(vol: number): void {
    if (typeof vol !== 'number' || !Number.isFinite(vol)) return
    const clamped = clamp01(vol)
    mixMusicVolume = clamped
    persistAudioMix()
    syncWebAudioBuses()
    if (walletStore.getState().bgmVolume !== clamped) {
        isSyncingStoreFromAudio = true
        try {
            walletStore.getState().setBgmVolume(clamped)
        } finally {
            isSyncingStoreFromAudio = false
        }
    }
    bgmEngine.syncVolume()
    notifyAudioMixListeners()
}

export function setMusicVolume(vol: number): void {
    setBgmVolume(vol)
}

export function setMusicEnabled(enabled: boolean): void {
    const next = Boolean(enabled)
    mixMusicEnabled = next
    persistAudioMix()
    if (walletStore.getState().bgmEnabled !== next) {
        isSyncingStoreFromAudio = true
        try {
            walletStore.getState().setAudioPrefs({ bgmEnabled: next, bgmMuted: !next })
        } finally {
            isSyncingStoreFromAudio = false
        }
    }
    if (!next || mixMuted || mixJukeboxMood === 'silent') {
        teardownAmbientRig()
        bgmEngine.stopBgm()
    } else {
        const moodDef = getJukeboxMoodDef(mixJukeboxMood)
        const targetAmbient = moodDef.ambientTheme ?? activeAmbientTheme
        if (targetAmbient && !isDocumentHidden()) {
            activeAmbientTheme = targetAmbient
            spawnAmbientRig(targetAmbient)
        }
        bgmEngine.playSlotBgm(moodDef.bgmFolder ?? lastRequestedBgm.folder, lastRequestedBgm.mode)
    }
    syncWebAudioBuses()
    notifyAudioMixListeners()
}

export function getJukeboxMood(): JukeboxMoodId {
    return mixJukeboxMood
}

export function setJukeboxMood(mood: JukeboxMoodId): void {
    const normalized = normalizeJukeboxMood(mood)
    mixJukeboxMood = normalized
    if (normalized !== 'auto') {
        mixSelectedTrackId = null
    }
    const moodDef = getJukeboxMoodDef(normalized)
    if (normalized !== 'silent') {
        mixCurrentTrackId = resolveActiveStudioTrack(moodDef.bgmFolder ?? lastRequestedBgm.folder).id
    }
    persistAudioMix()

    if (normalized === 'silent') {
        teardownAmbientRig()
        bgmEngine.stopBgm()
        syncWebAudioBuses()
        notifyAudioMixListeners()
        return
    }

    if (!mixMusicEnabled || mixMuted) {
        if (moodDef.ambientTheme) {
            activeAmbientTheme = moodDef.ambientTheme
        }
        syncWebAudioBuses()
        notifyAudioMixListeners()
        return
    }

    if (moodDef.ambientTheme) {
        activeAmbientTheme = moodDef.ambientTheme
        if (!isDocumentHidden()) {
            spawnAmbientRig(moodDef.ambientTheme)
        }
    } else if (activeAmbientTheme && !isDocumentHidden()) {
        spawnAmbientRig(activeAmbientTheme)
    }

    bgmEngine.playSlotBgm(moodDef.bgmFolder ?? lastRequestedBgm.folder, lastRequestedBgm.mode)
    syncWebAudioBuses()
    notifyAudioMixListeners()
}

export function getAudioMixState(): AudioMixState {
    return {
        muted: mixMuted,
        masterVolume: resolveMasterVolume(),
        sfxVolume: mixSfxVolume,
        bgmVolume: mixMusicVolume,
        musicVolume: mixMusicVolume,
        musicEnabled: mixMusicEnabled,
        activeTheme: activeAmbientTheme,
        jukeboxMood: mixJukeboxMood,
        currentTrackId: mixCurrentTrackId,
        selectedTrackId: mixSelectedTrackId,
        shuffle: mixShuffle,
        ambienceVolume: mixAmbienceVolume,
        ambienceScene: mixAmbienceScene,
        activeAmbienceFile: mixActiveAmbienceFile,
        isPlaying: mixIsPlaying,
    }
}

// ---------------------------------------------------------------------------
// Primary Howler SFX Engine + Layered WebAudio v2 Integration
// ---------------------------------------------------------------------------

const failedEvents = new Set<AudioEvent>()

function resolveSfxBaseVolume(): number {
    const master = resolveMasterVolume()
    const sfx = Number.isFinite(mixSfxVolume) ? clamp01(mixSfxVolume) : DEFAULT_SFX_VOLUME
    return clamp01(master * sfx)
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
        // is blocked, and the app should remain fully usable without it.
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
        if (mixMuted || state.soundMuted) return null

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
        const masterVolume = resolveMasterVolume()
        const sfxVolume = Number.isFinite(mixSfxVolume) ? clamp01(mixSfxVolume) : DEFAULT_SFX_VOLUME
        const effectiveVolume = clamp01(masterVolume * sfxVolume * volumeScale)

        if (AUTO_DUCK_EVENTS.has(event)) {
            bgmEngine.duck()
        }

        if (failedEvents.has(event)) {
            playStudioSynth(event, volumeScale, rate, pan, 1.0)
            return null
        }

        try {
            const handle = soundFor(event)
            if (!handle) {
                playStudioSynth(event, volumeScale, rate, pan, 1.0)
                return null
            }
            ensureHowlerMasterChain()
            const isLoaded = typeof handle.state === 'function' && handle.state() === 'loaded'
            const id = handle.play()
            if (typeof id === 'number') {
                if (rate !== 1 && typeof handle.rate === 'function') {
                    handle.rate(rate, id)
                }
                handle.volume(effectiveVolume, id)
                if (pan !== 0 && typeof handle.stereo === 'function') {
                    handle.stereo(pan, id)
                }
                // Play warm studio fallback synth immediately when WAV hasn't finished
                // loading yet; once loaded, let the remastered studio WAV play cleanly.
                if (!isLoaded && effectiveVolume > 0) {
                    const presence = LAYERED_FOLEY_EVENTS.has(event) ? 0.85 : 0.72
                    playStudioSynth(event, volumeScale, rate, pan, presence)
                }
                return id
            }
            playStudioSynth(event, volumeScale, rate, pan, 1.0)
            return null
        } catch {
            playStudioSynth(event, volumeScale, rate, pan, 1.0)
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

    getMasterVolume(): number {
        return getMasterVolume()
    },

    setMasterVolume(volume: number) {
        setMasterVolume(volume)
    },

    getSfxVolume(): number {
        return getSfxVolume()
    },

    getBgmVolume(): number {
        return getBgmVolume()
    },

    setBgmVolume(volume: number) {
        setBgmVolume(volume)
    },

    getJukeboxMood(): JukeboxMoodId {
        return getJukeboxMood()
    },

    setJukeboxMood(mood: JukeboxMoodId) {
        setJukeboxMood(mood)
    },

    getStudioJukeboxTracks(): readonly StudioJukeboxTrack[] {
        return getStudioJukeboxTracks()
    },

    getCurrentStudioTrack(): StudioJukeboxTrack {
        return getCurrentStudioTrack()
    },

    selectStudioTrack(trackId: string | null): StudioJukeboxTrack {
        return selectStudioTrack(trackId)
    },

    nextStudioTrack(): StudioJukeboxTrack {
        return nextStudioTrack()
    },

    prevStudioTrack(): StudioJukeboxTrack {
        return prevStudioTrack()
    },

    getStudioShuffle(): boolean {
        return getStudioShuffle()
    },

    toggleStudioShuffle(): boolean {
        return toggleStudioShuffle()
    },

    getAmbienceVolume(): number {
        return getAmbienceVolume()
    },

    setAmbienceVolume(vol: number): void {
        setAmbienceVolume(vol)
    },

    getAmbienceScene(): AmbienceSceneId {
        return getAmbienceScene()
    },

    setAmbienceScene(scene: AmbienceSceneId): void {
        setAmbienceScene(scene)
    },

    subscribeAudioMix(listener: () => void): () => void {
        return subscribeAudioMix(listener)
    },

    sampleAudioSpectrum(bins?: number): Uint8Array {
        return sampleAudioSpectrum(bins)
    },

    getAudioMixState(): AudioMixState {
        return getAudioMixState()
    },

    setVolume(volume: number) {
        const safeVolume = clamp01(Number.isFinite(volume) ? volume : 0)
        mixMasterVolume = safeVolume
        const sfxVol = Number.isFinite(mixSfxVolume) ? clamp01(mixSfxVolume) : DEFAULT_SFX_VOLUME
        const effectiveSfx = clamp01(safeVolume * sfxVol)
        try { Howler.volume(safeVolume) } catch { /* silent fallback */ }
        for (const sound of sounds.values()) {
            try { sound?.volume(effectiveSfx) } catch { /* silent fallback */ }
        }
        bgmEngine.syncVolume()
        syncAmbienceVolume()
        syncWebAudioBuses()
    },

    setSfxVolume(sfxVolume: number) {
        const safeSfx = clamp01(Number.isFinite(sfxVolume) ? sfxVolume : 0)
        mixSfxVolume = safeSfx
        const effectiveSfx = clamp01(resolveMasterVolume() * safeSfx)
        for (const sound of sounds.values()) {
            try { sound?.volume(effectiveSfx) } catch { /* silent fallback */ }
        }
        syncWebAudioBuses()
    },

    setMuted(muted: boolean) {
        const nextMuted = Boolean(muted)
        mixMuted = nextMuted
        try { Howler.mute(nextMuted) } catch { /* silent fallback */ }
        if (nextMuted) {
            bgmEngine.stopBgm()
            stopAmbientTheme()
        } else {
            syncWebAudioBuses()
            if (mixAmbienceScene !== 'off' && mixAmbienceVolume > 0 && mixAmbienceScene !== 'auto') {
                syncAmbienceHowl(lastRequestedBgm.folder)
            }
        }
        if (walletStore.getState().soundMuted !== nextMuted) {
            isSyncingStoreFromAudio = true
            try {
                walletStore.getState().setAudioPrefs({ soundMuted: nextMuted })
            } finally {
                isSyncingStoreFromAudio = false
            }
        }
        notifyAudioMixListeners()
    },
}

// ---------------------------------------------------------------------------
// 38-Track Studio BGM Engine (Howler, loop, 450ms crossfade, dynamic ducking)
// ---------------------------------------------------------------------------
const BGM_TARGET_VOLUME = 0.18
const BGM_FADE_MS = 450
const BGM_DUCK_FACTOR = 0.35
const BGM_TENSION_DUCK_FACTOR = 0.38
const BGM_DUCK_DOWN_MS = 140
const BGM_DUCK_UP_MS = 420
const BGM_TENSION_DOWN_MS = 180
const BGM_TENSION_UP_MS = 360
const BGM_TENSION_LP_HZ = 950
const BGM_OPEN_LP_HZ = 18000

type BgmMode = 'idle' | 'bonus'

let activeBgmHowl: Howl | null = null
let activeBgmKey: string | null = null
let lastRequestedBgm: { folder: string; mode: BgmMode } = { folder: 'menu', mode: 'idle' }
const retiringTimers = new Set<ReturnType<typeof setTimeout>>()
let duckRestoreTimer: ReturnType<typeof setTimeout> | null = null
let bgmTensionFilter: BiquadFilterNode | null = null
let bgmTensionAttachedHowl: Howl | null = null

function resolveActiveBgmGainFactor(): number {
    return Math.min(ambientDuckFactor, ambientTensionFactor)
}

function detachBgmTensionFilter(): void {
    bgmTensionFilter = null
    bgmTensionAttachedHowl = null
}

function ensureBgmTensionFilter(howl: Howl | null): BiquadFilterNode | null {
    if (!howl) return null
    if (bgmTensionFilter && bgmTensionAttachedHowl === howl) {
        return bgmTensionFilter
    }
    try {
        const howlerAny = Howler as unknown as {
            usingWebAudio?: boolean
            ctx?: AudioContext | null
            masterGain?: GainNode | null
        }
        const ctx = howlerAny.ctx
        const masterGain = howlerAny.masterGain
        if (!howlerAny.usingWebAudio || !ctx || !masterGain) return null
        if (typeof ctx.createBiquadFilter !== 'function') return null

        const soundNode = (howl as unknown as { _sounds?: Array<{ _node?: GainNode }> })._sounds?.[0]?._node
        if (!soundNode || typeof soundNode.disconnect !== 'function') return null

        const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        setAudioParamSafe(filter.frequency, tensionDuckActive ? BGM_TENSION_LP_HZ : BGM_OPEN_LP_HZ, now, 0)
        if (filter.Q) setAudioParamSafe(filter.Q, 0.7, now, 0)

        soundNode.disconnect()
        soundNode.connect(filter)
        filter.connect(masterGain)

        bgmTensionFilter = filter
        bgmTensionAttachedHowl = howl
        return filter
    } catch {
        return null
    }
}

function applyAmbientTensionFilter(active: boolean, rampSeconds: number): void {
    if (!ambientRig?.filter || !audioGraph) return
    const preset = AMBIENT_THEME_PRESETS[ambientRig.theme]
    const now = Number.isFinite(audioGraph.ctx.currentTime) ? audioGraph.ctx.currentTime : 0
    const targetHz = active
        ? Math.max(180, Math.round(preset.filterHz * 0.48))
        : preset.filterHz
    setAudioParamSafe(ambientRig.filter.frequency, targetHz, now, rampSeconds)
}

/**
 * Resolves the Howl-level BGM target gain from `mixMusicVolume`.
 * Note: `Howler.volume(masterVolume)` already scales every Howl globally by
 * `masterVolume`, so the acoustic BGM output scales proportionally to
 * `masterVolume * bgmVolume`, while calibrating the default `bgmVolume` (0.35)
 * to `BGM_TARGET_VOLUME` (0.18) for clean studio headroom and test stability.
 */
function resolveBgmTargetVolume(): number {
    const bgmVol = Number.isFinite(mixMusicVolume)
        ? clamp01(mixMusicVolume)
        : DEFAULT_BGM_VOLUME
    return clamp01((bgmVol / DEFAULT_BGM_VOLUME) * BGM_TARGET_VOLUME)
}

function clearDuckTimer() {
    if (duckRestoreTimer !== null) {
        clearTimeout(duckRestoreTimer)
        duckRestoreTimer = null
    }
    ambientDuckFactor = 1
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
    'celestial-princess': 'olympus',
    'moonlight-trinity': 'spirit',
    'dragons-fortune': 'phoenix',
    'zeus-vs-hades': 'olympus',
    'cyber-kitsune': 'cyber',
    'valkyrie-frost': 'mythic',
    'prism-pop': 'gummy',
    'obsidian-shatter': 'forge',
    'jade-qipao-ways': 'spirit',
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
    // Live Game Shows & Studio Flagships
    'metropolis-tycoon': 'mansion',
    'bankers-vault': 'bank',
    'funky-disco': 'cyber',
    'aviator-jetx': 'games/crash',
    'crazy-wheel': 'games/wheel',
    'lightning-roulette': 'games/roulette',
    'bonus-battles': 'classic',
    'leverage-arena': 'games/crash',
    // Wave 9 Anime Flagship Slots & Live Game Shows
    'celestial-princess': 'olympus',
    'moonlight-trinity': 'spirit',
    'crazy-pachinko': 'games/plinko',
    'mega-ball': 'games/keno',
    'dragon-tiger': 'games/baccarat',
    'stock-market-live': 'games/crash',
    'pulse-markets': 'games/crash',
    // Wave 10–12 Flagship Releases
    'dragons-fortune': 'phoenix',
    'bac-bo': 'games/baccarat',
    'zeus-vs-hades': 'olympus',
    'sky-blimp': 'games/wheel',
    'cyber-kitsune': 'cyber',
    'valkyrie-frost': 'mythic',
    'craps-live': 'games/dice',
    'skin-roulette': 'games/roulette',
    // Wave 3E Flagship Releases
    'prism-pop': 'gummy',
    'obsidian-shatter': 'forge',
    'skin-jackpot': 'games/cases',
    'skin-coinflip': 'games/cases',
    'lightning-dice': 'games/dice',
    'ultimate-holdem': 'games/poker',
    // v2.16.0 Milestone 100+ Releases
    'jade-qipao-ways': 'spirit',
    'mahjong-vip': 'games/baccarat',
    'baccarat-squeeze': 'games/baccarat',
    'three-card-poker': 'games/poker',
    'derby-live': 'games/crash',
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

const STUDIO_FOLDER_TRACK_MAP: Readonly<Record<string, string>> = {
    menu: 'macau-velvet',
    'games/baccarat': 'macau-velvet',
    'macau-velvet': 'macau-velvet',
    lounge: 'macau-velvet',
    'games/blackjack': 'velvet-jazz',
    'games/poker': 'velvet-jazz',
    'games/videopoker': 'velvet-jazz',
    mansion: 'velvet-jazz',
    casino: 'velvet-jazz',
    spirit: 'jade-silk',
    shrine: 'jade-silk',
    ronin: 'imperial-flute',
    samurai: 'imperial-flute',
    cyber: 'tokyo-synthwave',
    'cyber-tokyo': 'tokyo-synthwave',
    space: 'tokyo-synthwave',
    'games/crash': 'tokyo-synthwave',
    'games/slide': 'tokyo-synthwave',
    'games/limbo': 'tokyo-synthwave',
    gummy: 'neon-club',
    candy: 'neon-club',
    disco: 'neon-club',
    coop: 'neon-club',
    'games/plinko': 'neon-club',
    'games/chickencross': 'neon-club',
    'games/moles': 'neon-club',
    'games/color': 'neon-club',
    'games/rps': 'neon-club',
    'games/snakes': 'neon-club',
    'games/cases': 'tactical-heist',
    'games/mines': 'tactical-heist',
    'games/tower': 'tactical-heist',
    'games/drill': 'tactical-heist',
    forge: 'tactical-heist',
    iron: 'tactical-heist',
    vault: 'heist-lounge',
    bank: 'heist-lounge',
    noir: 'heist-lounge',
    'games/tarot': 'heist-lounge',
    'games/war': 'heist-lounge',
    olympus: 'olympus-cinema',
    'mythic-olympus': 'olympus-cinema',
    mythic: 'olympus-cinema',
    phoenix: 'olympus-cinema',
    'games/tomeoflife': 'olympus-cinema',
    rock: 'boss-overdrive',
    classic: 'boss-overdrive',
    'games/sports': 'boss-overdrive',
    'games/dino': 'boss-overdrive',
    'games/pump': 'boss-overdrive',
    'games/wheel': 'showtime-funk',
    'games/roulette': 'showtime-funk',
    'games/lottery': 'showtime-funk',
    'games/coinflip': 'showtime-funk',
    'games/flip': 'showtime-funk',
    'games/packs': 'showtime-funk',
    'games/darts': 'showtime-funk',
    'neon-showtime': 'showtime-funk',
    wanted: 'western-duel',
    western: 'western-duel',
    'western-frontier': 'western-duel',
    bayou: 'bayou-blues',
    catcher: 'bayou-blues',
    mummy: 'bayou-blues',
    bars: 'bayou-blues',
    'games/dice': 'chill-focus',
    'games/sicbo': 'chill-focus',
    'games/keno': 'chill-focus',
    'games/hilo': 'chill-focus',
    'games/diamonds': 'chill-focus',
    'games/guess': 'chill-focus',
}

function resolveStudioTrackForFolder(folderOrSlug: string): StudioJukeboxTrack {
    const raw = String(folderOrSlug ?? '').trim().toLowerCase()
    if (STUDIO_TRACK_BY_ID.has(raw)) {
        return STUDIO_TRACK_BY_ID.get(raw)!
    }
    const directId = STUDIO_FOLDER_TRACK_MAP[raw]
    if (directId) {
        return findStudioTrackById(directId)
    }
    const mappedFolder = GAME_BGM_FOLDER_MAP[raw] ?? SLOT_BGM_THEME_MAP[raw]
    if (mappedFolder) {
        const mappedId = STUDIO_FOLDER_TRACK_MAP[mappedFolder]
        if (mappedId) return findStudioTrackById(mappedId)
    }
    const sanitized = sanitizeBgmFolder(raw)
    const sanitizedId = STUDIO_FOLDER_TRACK_MAP[sanitized]
    if (sanitizedId) {
        return findStudioTrackById(sanitizedId)
    }
    return STUDIO_JUKEBOX_TRACKS[0]
}

function resolveActiveStudioTrack(folderOrSlug: string): StudioJukeboxTrack {
    if (mixSelectedTrackId && STUDIO_TRACK_BY_ID.has(mixSelectedTrackId)) {
        return STUDIO_TRACK_BY_ID.get(mixSelectedTrackId)!
    }
    const moodDef = getJukeboxMoodDef(mixJukeboxMood)
    if (moodDef.bgmFolder) {
        return resolveStudioTrackForFolder(moodDef.bgmFolder)
    }
    return resolveStudioTrackForFolder(folderOrSlug)
}

function buildBgmSources(folder: string, mode: BgmMode): string[] {
    const track = resolveActiveStudioTrack(folder)
    if (mode === 'bonus') {
        return track.bonusSrc !== track.src
            ? [track.bonusSrc, track.src]
            : [track.src]
    }
    return [track.src]
}

// ---------------------------------------------------------------------------
// Dedicated Stereo Room Ambience Channel (Channel 3 of 3-Channel Studio Mixer)
// ---------------------------------------------------------------------------

const AMBIENCE_TARGET_VOLUME = 0.22
const AMBIENCE_LOUNGE_KEYS = new Set([
    'menu',
    'lounge',
    'casino',
    'macau-velvet',
    'mansion',
    'spirit',
    'shrine',
    'vault',
    'bank',
    'bayou',
    'catcher',
    'games/baccarat',
    'games/blackjack',
    'games/poker',
    'games/videopoker',
    'games/sicbo',
    'games/tarot',
])

const AMBIENCE_RAIN_KEYS = new Set([
    'cyber',
    'cyber-tokyo',
    'samurai',
    'ronin',
    'space',
    'noir',
    'forge',
    'iron',
    'games/crash',
    'games/limbo',
    'games/slide',
    'games/mines',
    'games/cases',
    'games/tower',
    'games/drill',
])

let activeAmbienceHowl: Howl | null = null
let activeAmbienceSrc: string | null = null

function resolveAmbienceFileForFolder(folderOrSlug: string): string | null {
    if (mixAmbienceScene === 'off' || mixAmbienceVolume <= 0 || mixMuted) {
        return null
    }
    if (mixAmbienceScene !== 'auto') {
        const sceneDef = AMBIENCE_SCENES.find((item) => item.id === mixAmbienceScene)
        return sceneDef?.src ?? null
    }
    const raw = String(folderOrSlug ?? '').trim().toLowerCase()
    const mapped = GAME_BGM_FOLDER_MAP[raw] ?? SLOT_BGM_THEME_MAP[raw] ?? sanitizeBgmFolder(raw)
    if (AMBIENCE_RAIN_KEYS.has(raw) || AMBIENCE_RAIN_KEYS.has(mapped)) {
        return '/audio/ambience/neon-rain.wav'
    }
    if (AMBIENCE_LOUNGE_KEYS.has(raw) || AMBIENCE_LOUNGE_KEYS.has(mapped)) {
        return '/audio/ambience/macau-lounge.wav'
    }
    return '/audio/ambience/arena-crowd.wav'
}

function resolveAmbienceTargetVolume(): number {
    const ambVol = Number.isFinite(mixAmbienceVolume)
        ? clamp01(mixAmbienceVolume)
        : DEFAULT_AMBIENCE_VOLUME
    return clamp01((ambVol / DEFAULT_AMBIENCE_VOLUME) * AMBIENCE_TARGET_VOLUME)
}

function syncAmbienceVolume(): void {
    if (!activeAmbienceHowl) return
    if (mixMuted || mixAmbienceScene === 'off' || mixAmbienceVolume <= 0 || isDocumentHidden()) {
        stopAmbienceHowl(true)
        return
    }
    try {
        activeAmbienceHowl.volume(resolveAmbienceTargetVolume())
    } catch {
        // Silent fail-safe.
    }
}

function stopAmbienceHowl(immediate = true): void {
    const outgoing = activeAmbienceHowl
    activeAmbienceHowl = null
    activeAmbienceSrc = null
    mixActiveAmbienceFile = null
    if (!outgoing) return
    if (immediate) {
        safeUnloadHowl(outgoing)
    } else {
        retireBgmHowl(outgoing, false)
    }
}

function syncAmbienceHowl(folderOrSlug: string): void {
    if (mixMuted || mixAmbienceScene === 'off' || mixAmbienceVolume <= 0 || isDocumentHidden()) {
        stopAmbienceHowl(true)
        return
    }
    const targetFile = resolveAmbienceFileForFolder(folderOrSlug)
    if (!targetFile) {
        stopAmbienceHowl(true)
        return
    }
    mixActiveAmbienceFile = targetFile
    const targetVol = resolveAmbienceTargetVolume()
    if (activeAmbienceHowl && activeAmbienceSrc === targetFile) {
        try {
            activeAmbienceHowl.volume(targetVol)
            if (!activeAmbienceHowl.playing()) {
                activeAmbienceHowl.play()
            }
        } catch {
            // Silent fail-safe.
        }
        return
    }

    const outgoing = activeAmbienceHowl
    activeAmbienceHowl = null
    activeAmbienceSrc = null
    if (outgoing) {
        safeUnloadHowl(outgoing)
    }

    try {
        const nextHowl = new Howl({
            src: [targetFile],
            loop: true,
            volume: targetVol,
            onloaderror: () => {
                if (activeAmbienceHowl === nextHowl) {
                    activeAmbienceHowl = null
                    activeAmbienceSrc = null
                    mixActiveAmbienceFile = null
                }
                safeUnloadHowl(nextHowl)
            },
            onplayerror: () => {
                // Autoplay gate: remain silent without throwing.
            },
        })
        activeAmbienceHowl = nextHowl
        activeAmbienceSrc = targetFile
        nextHowl.play()
    } catch {
        activeAmbienceHowl = null
        activeAmbienceSrc = null
    }
}

export const bgmEngine = {
    startBgm(folderOrSlug: string, mode: BgmMode = 'idle'): void {
        this.playSlotBgm(folderOrSlug, mode)
    },

    setSlotTheme(slotId: string, mode: BgmMode = 'idle'): void {
        const folder = resolveSlotBgmFolder(slotId)
        this.playSlotBgm(folder, mode)
    },

    setGameTheme(slug: string, mode: BgmMode = 'idle'): void {
        const folder = resolveGameBgmFolder(slug)
        this.playSlotBgm(folder, mode)
    },

    playSlotBgm(skinFolder: string, mode: BgmMode = 'idle'): void {
        const requestedFolder = sanitizeBgmFolder(skinFolder)
        const resolvedMode: BgmMode = mode === 'bonus' ? 'bonus' : 'idle'
        lastRequestedBgm = { folder: requestedFolder, mode: resolvedMode }

        const moodDef = getJukeboxMoodDef(mixJukeboxMood)
        const folder = moodDef.bgmFolder ?? requestedFolder
        const resolvedTrack = resolveActiveStudioTrack(folder)
        mixCurrentTrackId = resolvedTrack.id

        if (!mixMusicEnabled || mixMuted || mixJukeboxMood === 'silent' || walletStore.getState().soundMuted) {
            this.stopBgm()
            return
        }

        const sources = buildBgmSources(folder, resolvedMode)
        const key = `${resolvedTrack.id}:${resolvedMode}:${sources[0]}`
        const targetVol = resolveBgmTargetVolume()
        if (activeBgmKey === key && activeBgmHowl) {
            mixIsPlaying = true
            syncAmbienceHowl(requestedFolder)
            try {
                if (!activeBgmHowl.playing()) {
                    activeBgmHowl.volume(0)
                    activeBgmHowl.play()
                    activeBgmHowl.fade(0, targetVol, BGM_FADE_MS)
                }
            } catch {
                // Silent fail-safe.
            }
            notifyAudioMixListeners()
            return
        }

        clearDuckTimer()
        detachBgmTensionFilter()
        const outgoing = activeBgmHowl
        activeBgmHowl = null
        activeBgmKey = null
        retireBgmHowl(outgoing, false)

        try {
            const nextHowl = new Howl({
                src: sources,
                loop: true,
                volume: 0,
                onloaderror: () => {
                    if (activeBgmHowl === nextHowl) {
                        clearDuckTimer()
                        detachBgmTensionFilter()
                        activeBgmHowl = null
                        activeBgmKey = null
                        mixIsPlaying = false
                        notifyAudioMixListeners()
                    }
                    safeUnloadHowl(nextHowl)
                },
                onplayerror: () => {
                    // Autoplay gate: remain silent without throwing.
                },
            })

            activeBgmHowl = nextHowl
            activeBgmKey = key
            mixIsPlaying = true
            ensureHowlerMasterChain()
            nextHowl.play()
            if (tensionDuckActive) {
                ensureBgmTensionFilter(nextHowl)
            }
            nextHowl.fade(0, targetVol * resolveActiveBgmGainFactor(), BGM_FADE_MS)
            syncAmbienceHowl(requestedFolder)
            notifyAudioMixListeners()
        } catch {
            // Audio is strictly optional; never surface errors to gameplay.
            activeBgmHowl = null
            activeBgmKey = null
            mixIsPlaying = false
            notifyAudioMixListeners()
        }
    },

    syncVolume(): void {
        syncWebAudioBuses()
        if (!activeBgmHowl) return
        if (!mixMusicEnabled || mixMuted || walletStore.getState().soundMuted) return
        const targetVol = resolveBgmTargetVolume() * resolveActiveBgmGainFactor()
        try {
            activeBgmHowl.volume(targetVol)
        } catch {
            // Silent fail-safe.
        }
    },

    isTensionDucked(): boolean {
        return tensionDuckActive
    },

    /**
     * Smoothly low-passes and ducks active BGM & ambient theme beds during
     * 2-scatter anticipation teases, hold-and-win finales, or big-win countups.
     */
    setTensionDuck(active: boolean): void {
        const next = Boolean(active)
        if (next === tensionDuckActive) return
        tensionDuckActive = next
        ambientTensionFactor = next ? BGM_TENSION_DUCK_FACTOR : 1

        const rampMs = next ? BGM_TENSION_DOWN_MS : BGM_TENSION_UP_MS
        const rampSec = rampMs / 1000

        // Smoothly low-pass and duck Web Audio generative ambient pad if active
        if (ambientRig) {
            applyAmbientTensionFilter(next, rampSec)
            syncWebAudioBuses(rampSec)
        }

        // Smoothly low-pass and duck Howler BGM track if active
        const target = activeBgmHowl
        if (!target) return
        if (!mixMusicEnabled || mixMuted || walletStore.getState().soundMuted) return

        const filter = ensureBgmTensionFilter(target)
        if (filter) {
            const howlerCtx = (Howler as unknown as { ctx?: AudioContext | null }).ctx
            const now = howlerCtx && Number.isFinite(howlerCtx.currentTime) ? howlerCtx.currentTime : 0
            setAudioParamSafe(filter.frequency, next ? BGM_TENSION_LP_HZ : BGM_OPEN_LP_HZ, now, rampSec)
        }

        const baseVol = resolveBgmTargetVolume()
        const nextVol = baseVol * resolveActiveBgmGainFactor()
        try {
            const currentVol = typeof target.volume() === 'number'
                ? (target.volume() as number)
                : baseVol
            target.fade(currentVol, nextVol, rampMs)
        } catch {
            // Silent fail-safe.
        }
    },

    duck(durationMs = 1800): void {
        const target = activeBgmHowl
        const hasAmbient = ambientRig !== null
        if (!target && !hasAmbient) return
        const safeDuration = Math.max(200, Number.isFinite(durationMs) ? durationMs : 1800)
        clearDuckTimer()

        ambientDuckFactor = BGM_DUCK_FACTOR
        if (hasAmbient) syncWebAudioBuses(BGM_DUCK_DOWN_MS / 1000)

        const targetVol = resolveBgmTargetVolume()
        const duckVol = targetVol * resolveActiveBgmGainFactor()
        if (target) {
            try {
                const currentVol = typeof target.volume() === 'number'
                    ? (target.volume() as number)
                    : targetVol
                target.fade(currentVol, duckVol, BGM_DUCK_DOWN_MS)
            } catch {
                if (!hasAmbient) return
            }
        }

        duckRestoreTimer = setTimeout(() => {
            duckRestoreTimer = null
            ambientDuckFactor = 1
            if (ambientRig !== null && mixMusicEnabled && !mixMuted) {
                syncWebAudioBuses(BGM_DUCK_UP_MS / 1000)
            }
            if (!target || activeBgmHowl !== target) return
            if (!mixMusicEnabled || mixMuted || walletStore.getState().soundMuted) return
            const restoreVol = resolveBgmTargetVolume() * resolveActiveBgmGainFactor()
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
        if (tensionDuckActive) {
            tensionDuckActive = false
            ambientTensionFactor = 1
            applyAmbientTensionFilter(false, 0.05)
            syncWebAudioBuses(0.05)
        }
        detachBgmTensionFilter()
        for (const timer of retiringTimers) {
            clearTimeout(timer)
        }
        retiringTimers.clear()

        const outgoing = activeBgmHowl
        activeBgmHowl = null
        activeBgmKey = null
        mixIsPlaying = false
        retireBgmHowl(outgoing, true)
        notifyAudioMixListeners()
    },

    setEnabled(enabled: boolean): void {
        setMusicEnabled(enabled)
    },
}

export function playSound(event: AudioEvent, opts?: PlaySoundOptions) {
    return audioEngine.play(event, opts)
}

export function stopSound(event?: AudioEvent) {
    audioEngine.stop(event)
}

// ---------------------------------------------------------------------------
// Wallet Store Synchronization & Module Boot
// ---------------------------------------------------------------------------

let previousAudio = walletStore.getState()
if (initialMix.hasStoredMix) {
    if (
        previousAudio.volume !== mixMasterVolume
        || previousAudio.sfxVolume !== mixSfxVolume
        || previousAudio.bgmVolume !== mixMusicVolume
        || previousAudio.bgmEnabled !== mixMusicEnabled
    ) {
        isSyncingStoreFromAudio = true
        try {
            walletStore.getState().setAudioPrefs({
                volume: mixMasterVolume,
                sfxVolume: mixSfxVolume,
                bgmVolume: mixMusicVolume,
                bgmEnabled: mixMusicEnabled,
                bgmMuted: !mixMusicEnabled,
            })
            previousAudio = walletStore.getState()
        } finally {
            isSyncingStoreFromAudio = false
        }
    }
}

walletStore.subscribe((state) => {
    const prev = previousAudio
    previousAudio = state
    if (isSyncingStoreFromAudio) return

    let mixChanged = false
    if (state.volume !== prev.volume) {
        mixMasterVolume = clamp01(Number.isFinite(state.volume) ? state.volume : 0)
        audioEngine.setVolume(mixMasterVolume)
        mixChanged = true
    }
    if (state.sfxVolume !== prev.sfxVolume) {
        mixSfxVolume = clamp01(Number.isFinite(state.sfxVolume) ? state.sfxVolume : DEFAULT_SFX_VOLUME)
        audioEngine.setSfxVolume(mixSfxVolume)
        mixChanged = true
    }
    if (state.bgmVolume !== prev.bgmVolume) {
        mixMusicVolume = clamp01(Number.isFinite(state.bgmVolume) ? state.bgmVolume : DEFAULT_BGM_VOLUME)
        bgmEngine.syncVolume()
        mixChanged = true
    }
    if (state.soundMuted !== prev.soundMuted) {
        mixMuted = Boolean(state.soundMuted)
        audioEngine.setMuted(mixMuted)
        if (!mixMuted && mixMusicEnabled) {
            bgmEngine.playSlotBgm(lastRequestedBgm.folder, lastRequestedBgm.mode)
        }
    }
    if (state.bgmEnabled !== prev.bgmEnabled) {
        mixMusicEnabled = Boolean(state.bgmEnabled)
        mixChanged = true
        if (!mixMusicEnabled || mixMuted) {
            teardownAmbientRig()
            bgmEngine.stopBgm()
        } else {
            if (activeAmbientTheme && !isDocumentHidden()) {
                spawnAmbientRig(activeAmbientTheme)
            }
            bgmEngine.playSlotBgm(lastRequestedBgm.folder, lastRequestedBgm.mode)
        }
        syncWebAudioBuses()
    }
    if (mixChanged) {
        persistAudioMix()
        notifyAudioMixListeners()
    }
})

ensureVisibilityListener()
audioEngine.setVolume(previousAudio.volume)
audioEngine.setMuted(previousAudio.soundMuted)
