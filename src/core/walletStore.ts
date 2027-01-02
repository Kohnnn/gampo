import { create } from 'zustand'
import {
    readStorage,
    writeStorage,
} from '../utils/storage.js'
import { matchNewlyUnlockedChallenge } from './challenges'
import type {
    AchievementDef,
    AppliedSticker,
    CaseDrop,
    GameSlug,
    LedgerEntry,
    MissionDef,
    ToastItem,
    VipRank,
} from './types'

export const WALLET_STORAGE_KEY = 'gampo_v2_wallet'
export const STARTING_BALANCE = 1000
export const DEFAULT_PINNED_GAMES: GameSlug[] = ['crash', 'mines', 'plinko', 'blackjack']
const MAX_HISTORY_ENTRIES = 500
const MAX_SESSION_PNL_POINTS = 120
const MAX_DISCOVERED_SKINS = 5000
const MAX_FLEX_VAULT_HITS = 50

export interface FlexVaultHit {
    id: string
    game: GameSlug | string
    gameTitle: string
    multiplier: number
    payoutGc: number
    stakeGc: number
    hitContext?: string
    hitSubdetail?: string
    savedAt: number
    mascotUrl?: string
}

export type AppSkin =
    | 'gampo'
    | 'obsidian-gold'
    | 'sakura-neon'
    | 'emerald-monte'
    | 'cyber-violet'

export interface CasinoSkinDef {
    id: AppSkin
    name: string
    tagline: string
    swatchHex: string
    accentHex: string
    unlockLevel: number
    unlockWageredGc: number
}

export const CASINO_SKIN_CATALOG: readonly CasinoSkinDef[] = [
    {
        id: 'gampo',
        name: 'Obsidian Emerald',
        tagline: 'Signature GamPo dark obsidian floor with vibrant emerald felt.',
        swatchHex: '#0d1117',
        accentHex: '#00e701',
        unlockLevel: 0,
        unlockWageredGc: 0,
    },
    {
        id: 'obsidian-gold',
        name: 'Obsidian Gold',
        tagline: 'High-roller noir velvet finished in brushed 24k champagne gold.',
        swatchHex: '#0e0c09',
        accentHex: '#f5c451',
        unlockLevel: 0,
        unlockWageredGc: 0,
    },
    {
        id: 'sakura-neon',
        name: 'Sakura Neon',
        tagline: 'Midnight Tokyo plum chrome lit by electric sakura blossom glow.',
        swatchHex: '#120b16',
        accentHex: '#ff5ca8',
        unlockLevel: 1,
        unlockWageredGc: 0,
    },
    {
        id: 'emerald-monte',
        name: 'Emerald Riviera',
        tagline: 'Grand salon deep forest felt trimmed in luminous jade and brass.',
        swatchHex: '#071410',
        accentHex: '#18e299',
        unlockLevel: 3,
        unlockWageredGc: 2_500,
    },
    {
        id: 'cyber-violet',
        name: 'Cyber Violet',
        tagline: 'Ultraviolet synth-grid vault pulsed with electric amethyst neon.',
        swatchHex: '#0d0a1a',
        accentHex: '#b779ff',
        unlockLevel: 5,
        unlockWageredGc: 10_000,
    },
] as const

const VALID_APP_SKINS: ReadonlySet<AppSkin> = new Set<AppSkin>(
    CASINO_SKIN_CATALOG.map((item) => item.id),
)

export function isCasinoSkinUnlocked(
    skinId: AppSkin,
    level: number,
    totalWagered = 0,
): boolean {
    const entry = CASINO_SKIN_CATALOG.find((item) => item.id === skinId)
    if (!entry) return false
    if (entry.unlockLevel <= 0) return true
    if (Number.isFinite(level) && level >= entry.unlockLevel) return true
    if (entry.unlockWageredGc > 0 && Number.isFinite(totalWagered) && totalWagered >= entry.unlockWageredGc) {
        return true
    }
    return false
}

function normalizeSkin(value: unknown): AppSkin {
    if (typeof value === 'string') {
        const trimmed = value.trim() as AppSkin
        if (VALID_APP_SKINS.has(trimmed)) return trimmed
    }
    return 'gampo'
}

export interface SessionPnlPoint {
    t: number
    pnl: number
    staked: number
    won: boolean
}

type AudioPrefs = Pick<
    WalletState,
    'soundMuted' | 'bgmMuted' | 'bgmEnabled' | 'volume' | 'sfxVolume' | 'bgmVolume' | 'reducedMotion'
>

export const DEFAULT_SFX_VOLUME = 0.85
export const DEFAULT_BGM_VOLUME = 0.35

export interface WalletState {
    balance: number
    totalWagered: number
    totalWon: number
    xp: number
    level: number
    vipRank: VipRank
    history: LedgerEntry[]
    toasts: ToastItem[]
    missions: MissionDef[]
    achievements: AchievementDef[]
    soundMuted: boolean
    bgmMuted: boolean
    bgmEnabled: boolean
    volume: number
    sfxVolume: number
    bgmVolume: number
    reducedMotion: boolean
    skin: AppSkin
    turboMode: boolean
    favorites: GameSlug[]
    pinnedGames: GameSlug[]
    recentlyPlayed: GameSlug[]
    dismissedIntros: string[]
    bestMultiplierByGame: Record<string, number>
    claimedMilestones: string[]
    flexVaultHits: FlexVaultHit[]
    claimedChallengeIds: string[]
    sessionStatsStartedAt: number
    sessionPnlPoints: SessionPnlPoint[]
    sessionStaked: number
    sessionProfit: number
    sessionWins: number
    sessionLosses: number
    caseInventory: CaseDrop[]
    dailyCaseClaims: Record<string, string>
    discoveredSkinIds: string[]
    casesOpenedCount: number
    totalCaseSpentGc: number
    totalCaseReturnGc: number
    bestPullDrop: CaseDrop | null
    placeStake: (amount: number, game: GameSlug) => boolean
    creditReturn: (amount: number, game: GameSlug, meta?: Record<string, unknown>) => boolean
    claimPracticeCredits: (amount?: number) => boolean
    addXp: (amount: number) => boolean
    resetBalance: () => void
    pushToast: (toast: ToastItem) => void
    dismissToast: (id: string) => void
    toggleFavorite: (slug: GameSlug) => void
    togglePinnedGame: (slug: GameSlug) => void
    recordGameVisit: (slug: GameSlug) => void
    setIntroDismissed: (slug: string, dismissed: boolean) => void
    resetDismissedIntros: () => void
    claimMilestone: (milestoneId: string, reward: number, title?: string) => boolean
    saveHitToFlexVault: (hit: Omit<FlexVaultHit, 'id' | 'savedAt'> & { id?: string }) => FlexVaultHit | null
    removeFlexVaultHit: (id: string) => void
    claimChallengeBounty: (challengeId: string, rewardGc: number, title: string) => boolean
    resetSessionStats: () => void
    setAudioPrefs: (prefs: Partial<AudioPrefs>) => void
    setSfxVolume: (volume: number) => void
    setBgmVolume: (volume: number) => void
    toggleBgm: () => void
    setSkin: (skin?: AppSkin) => void
    toggleSkin: () => void
    cycleSkin: () => void
    setTurboMode: (enabled: boolean) => void
    toggleTurboMode: () => void
    addCaseDrop: (drop: CaseDrop) => void
    claimDailyCase: (tierId: string, drop: CaseDrop) => boolean
    updateCaseInventory: (
        update: CaseDrop[] | CaseDrop | ((inventory: CaseDrop[]) => CaseDrop[]),
    ) => void
    recordContainerOpen: (spentGc: number, drops: CaseDrop[]) => void
    toggleDropLock: (dropId: string) => void
    toggleDropFavorite: (dropId: string) => void
    applyStickerToDrop: (targetDropId: string, stickerDropId: string) => boolean
    bulkSellDrops: (dropIds: string[]) => { soldCount: number; totalGc: number }
}

type PersistedWallet = Omit<WalletState,
    | 'placeStake'
    | 'creditReturn'
    | 'claimPracticeCredits'
    | 'addXp'
    | 'resetBalance'
    | 'pushToast'
    | 'dismissToast'
    | 'toggleFavorite'
    | 'togglePinnedGame'
    | 'recordGameVisit'
    | 'setIntroDismissed'
    | 'resetDismissedIntros'
    | 'claimMilestone'
    | 'saveHitToFlexVault'
    | 'removeFlexVaultHit'
    | 'claimChallengeBounty'
    | 'resetSessionStats'
    | 'setAudioPrefs'
    | 'setSfxVolume'
    | 'setBgmVolume'
    | 'toggleBgm'
    | 'setSkin'
    | 'toggleSkin'
    | 'cycleSkin'
    | 'setTurboMode'
    | 'toggleTurboMode'
    | 'addCaseDrop'
    | 'claimDailyCase'
    | 'updateCaseInventory'
    | 'recordContainerOpen'
    | 'toggleDropLock'
    | 'toggleDropFavorite'
    | 'applyStickerToDrop'
    | 'bulkSellDrops'
>

const defaultWallet: PersistedWallet = {
    balance: STARTING_BALANCE,
    totalWagered: 0,
    totalWon: 0,
    xp: 0,
    level: 1,
    vipRank: 'bronze' as VipRank,
    history: [],
    toasts: [],
    missions: [],
    achievements: [],
    soundMuted: false,
    bgmMuted: true,
    bgmEnabled: false,
    volume: 0.65,
    sfxVolume: DEFAULT_SFX_VOLUME,
    bgmVolume: DEFAULT_BGM_VOLUME,
    reducedMotion: false,
    skin: 'gampo',
    turboMode: false,
    favorites: [],
    pinnedGames: [...DEFAULT_PINNED_GAMES],
    recentlyPlayed: [],
    dismissedIntros: [],
    bestMultiplierByGame: {},
    claimedMilestones: [],
    flexVaultHits: [],
    claimedChallengeIds: [],
    sessionStatsStartedAt: 0,
    sessionPnlPoints: [],
    sessionStaked: 0,
    sessionProfit: 0,
    sessionWins: 0,
    sessionLosses: 0,
    caseInventory: [],
    dailyCaseClaims: {},
    discoveredSkinIds: [],
    casesOpenedCount: 0,
    totalCaseSpentGc: 0,
    totalCaseReturnGc: 0,
    bestPullDrop: null,
}

export function applySkinToDocument(skin: AppSkin): void {
    if (typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.dataset.skin = skin
    }
}

function finiteNonNegative(value: number) {
    return Number.isFinite(value) && value >= 0
}

function finitePositive(value: number) {
    return Number.isFinite(value) && value > 0
}

function roundCents(value: number) {
    return Math.round(value * 100) / 100
}

function deriveLevel(xp: number): number {
    return Math.max(1, 1 + Math.floor(Math.max(0, xp) / 250))
}

function deriveVipRank(xp: number): VipRank {
    if (xp >= 15000) return 'obsidian'
    if (xp >= 7500) return 'diamond'
    if (xp >= 3000) return 'platinum'
    if (xp >= 1000) return 'gold'
    if (xp >= 250) return 'silver'
    return 'bronze'
}

function makeId(prefix: string) {
    // IDs are bookkeeping identifiers. Gameplay randomness remains in core/rng.
    return `${prefix}-${Date.now().toString(36)}-${String(idCounter++).padStart(4, '0')}`
}

let idCounter = 0
let pendingSessionStake: { amount: number; game: GameSlug } | null = null
const notifiedChallengeUnlockIds = new Set<string>()

function ledgerEntry(
    kind: 'stake' | 'return' | 'practice-credit' | 'reset' | 'adjustment',
    amount: number,
    game: GameSlug | undefined,
    balanceAfter: number,
    meta?: Record<string, unknown>,
) {
    return {
        id: makeId('ledger'),
        kind,
        amount,
        game,
        balanceAfter,
        createdAt: Date.now(),
        meta,
    } satisfies LedgerEntry
}

function sanitizeSessionPoints(raw: unknown): SessionPnlPoint[] {
    if (!Array.isArray(raw)) return []
    const valid: SessionPnlPoint[] = []
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue
        const rec = item as Partial<SessionPnlPoint>
        if (
            Number.isFinite(Number(rec.t))
            && Number.isFinite(Number(rec.pnl))
            && Number.isFinite(Number(rec.staked))
        ) {
            valid.push({
                t: Number(rec.t),
                pnl: roundCents(Number(rec.pnl)),
                staked: roundCents(Math.max(0, Number(rec.staked))),
                won: Boolean(rec.won),
            })
        }
    }
    return valid.slice(-MAX_SESSION_PNL_POINTS)
}

function sanitizeDailyClaims(raw: unknown): Record<string, string> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof key === 'string' && typeof value === 'string') {
            out[key] = value
        }
    }
    return out
}

function sanitizeDiscoveredSkinIds(raw: unknown): string[] {
    if (!Array.isArray(raw)) return []
    const seen = new Set<string>()
    const out: string[] = []
    for (const item of raw) {
        if (typeof item !== 'string') continue
        const trimmed = item.trim()
        if (!trimmed || seen.has(trimmed)) continue
        seen.add(trimmed)
        out.push(trimmed)
        if (out.length >= MAX_DISCOVERED_SKINS) break
    }
    return out
}

function sanitizeDismissedIntros(raw: unknown): string[] {
    if (!Array.isArray(raw)) return []
    const seen = new Set<string>()
    const out: string[] = []
    for (const item of raw) {
        if (typeof item !== 'string') continue
        const trimmed = item.trim()
        if (!trimmed || seen.has(trimmed)) continue
        seen.add(trimmed)
        out.push(trimmed)
        if (out.length >= 256) break
    }
    return out
}

function sanitizeBestPullDrop(raw: unknown): CaseDrop | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const rec = raw as Partial<CaseDrop>
    if (typeof rec.id !== 'string' || typeof rec.caseId !== 'string' || !Number.isFinite(Number(rec.createdAt))) {
        return null
    }
    return rec as CaseDrop
}

function sanitizeFlexVaultHits(raw: unknown): FlexVaultHit[] {
    if (!Array.isArray(raw)) return []
    const seen = new Set<string>()
    const out: FlexVaultHit[] = []
    for (const item of raw) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue
        const rec = item as Partial<FlexVaultHit>
        const id = typeof rec.id === 'string' ? rec.id.trim() : ''
        const game = typeof rec.game === 'string' ? rec.game.trim() : ''
        const gameTitle = typeof rec.gameTitle === 'string' ? rec.gameTitle.trim() : ''
        const multiplier = Number(rec.multiplier)
        const payoutGc = Number(rec.payoutGc)
        const stakeGc = Number(rec.stakeGc)
        const savedAt = Number(rec.savedAt)
        if (
            !id
            || seen.has(id)
            || !game
            || !gameTitle
            || !finitePositive(multiplier)
            || !finiteNonNegative(payoutGc)
            || !finiteNonNegative(stakeGc)
            || !Number.isFinite(savedAt)
        ) {
            continue
        }
        seen.add(id)
        out.push({
            id,
            game,
            gameTitle,
            multiplier: roundCents(multiplier),
            payoutGc: roundCents(payoutGc),
            stakeGc: roundCents(stakeGc),
            hitContext: typeof rec.hitContext === 'string' && rec.hitContext.trim() ? rec.hitContext.trim() : undefined,
            hitSubdetail: typeof rec.hitSubdetail === 'string' && rec.hitSubdetail.trim() ? rec.hitSubdetail.trim() : undefined,
            savedAt,
            mascotUrl: typeof rec.mascotUrl === 'string' && rec.mascotUrl.trim() ? rec.mascotUrl.trim() : undefined,
        })
    }
    return out
        .sort((a, b) => b.multiplier - a.multiplier || b.payoutGc - a.payoutGc || b.savedAt - a.savedAt)
        .slice(0, MAX_FLEX_VAULT_HITS)
}

function sanitizeClaimedChallengeIds(raw: unknown): string[] {
    if (!Array.isArray(raw)) return []
    const seen = new Set<string>()
    const out: string[] = []
    for (const item of raw) {
        if (typeof item !== 'string') continue
        const trimmed = item.trim()
        if (!trimmed || seen.has(trimmed)) continue
        seen.add(trimmed)
        out.push(trimmed)
    }
    return out
}

function loadWallet(): PersistedWallet {
    const stored = readStorage<Partial<PersistedWallet> | null>(WALLET_STORAGE_KEY, null)
    if (!stored || typeof stored !== 'object') {
        return {
            ...defaultWallet,
            pinnedGames: [...DEFAULT_PINNED_GAMES],
            dismissedIntros: [],
            dailyCaseClaims: {},
            discoveredSkinIds: [],
        }
    }
    const storedVolume = Number(stored.volume)
    const storedSfxVolume = Number(stored.sfxVolume)
    const storedBgmVolume = Number(stored.bgmVolume)
    const xp = finiteNonNegative(Number(stored.xp)) ? Number(stored.xp) : 0
    const bgmEnabled = typeof stored.bgmEnabled === 'boolean' ? stored.bgmEnabled : defaultWallet.bgmEnabled
    const bgmMuted = typeof stored.bgmMuted === 'boolean' ? stored.bgmMuted : !bgmEnabled
    return {
        ...defaultWallet,
        ...stored,
        balance: finiteNonNegative(Number(stored.balance)) ? Number(stored.balance) : defaultWallet.balance,
        totalWagered: finiteNonNegative(Number(stored.totalWagered)) ? Number(stored.totalWagered) : 0,
        totalWon: finiteNonNegative(Number(stored.totalWon)) ? Number(stored.totalWon) : 0,
        xp,
        level: finitePositive(Number(stored.level)) ? Math.floor(Number(stored.level)) : deriveLevel(xp),
        vipRank: typeof stored.vipRank === 'string' ? stored.vipRank : deriveVipRank(xp),
        volume: Number.isFinite(storedVolume)
            ? Math.min(1, Math.max(0, storedVolume))
            : defaultWallet.volume,
        sfxVolume: Number.isFinite(storedSfxVolume)
            ? Math.min(1, Math.max(0, storedSfxVolume))
            : defaultWallet.sfxVolume,
        bgmVolume: Number.isFinite(storedBgmVolume)
            ? Math.min(1, Math.max(0, storedBgmVolume))
            : defaultWallet.bgmVolume,
        soundMuted: typeof stored.soundMuted === 'boolean' ? stored.soundMuted : defaultWallet.soundMuted,
        bgmMuted,
        bgmEnabled,
        reducedMotion: typeof stored.reducedMotion === 'boolean' ? stored.reducedMotion : defaultWallet.reducedMotion,
        skin: normalizeSkin(stored.skin),
        turboMode: typeof stored.turboMode === 'boolean' ? stored.turboMode : defaultWallet.turboMode,
        history: Array.isArray(stored.history) ? stored.history.slice(-MAX_HISTORY_ENTRIES) : [],
        toasts: Array.isArray(stored.toasts) ? stored.toasts : [],
        missions: Array.isArray(stored.missions) ? stored.missions : [],
        achievements: Array.isArray(stored.achievements) ? stored.achievements : [],
        favorites: Array.isArray(stored.favorites) ? stored.favorites : [],
        pinnedGames: Array.isArray(stored.pinnedGames) ? stored.pinnedGames : [...DEFAULT_PINNED_GAMES],
        recentlyPlayed: Array.isArray(stored.recentlyPlayed) ? stored.recentlyPlayed.slice(0, 12) : [],
        dismissedIntros: sanitizeDismissedIntros(stored.dismissedIntros),
        bestMultiplierByGame: stored.bestMultiplierByGame && typeof stored.bestMultiplierByGame === 'object' ? Object.fromEntries(Object.entries(stored.bestMultiplierByGame as Record<string, unknown>).filter(([,v]) => Number.isFinite(Number(v))).map(([k,v]) => [k, Number(v)])) : {},
        claimedMilestones: Array.isArray(stored.claimedMilestones) ? stored.claimedMilestones : [],
        flexVaultHits: sanitizeFlexVaultHits(stored.flexVaultHits),
        claimedChallengeIds: sanitizeClaimedChallengeIds(stored.claimedChallengeIds),
        sessionStatsStartedAt: finiteNonNegative(Number(stored.sessionStatsStartedAt))
            ? Number(stored.sessionStatsStartedAt)
            : 0,
        sessionPnlPoints: sanitizeSessionPoints(stored.sessionPnlPoints),
        sessionStaked: finiteNonNegative(Number(stored.sessionStaked)) ? roundCents(Number(stored.sessionStaked)) : 0,
        sessionProfit: Number.isFinite(Number(stored.sessionProfit)) ? roundCents(Number(stored.sessionProfit)) : 0,
        sessionWins: finiteNonNegative(Number(stored.sessionWins)) ? Math.floor(Number(stored.sessionWins)) : 0,
        sessionLosses: finiteNonNegative(Number(stored.sessionLosses)) ? Math.floor(Number(stored.sessionLosses)) : 0,
        caseInventory: Array.isArray(stored.caseInventory) ? stored.caseInventory : [],
        dailyCaseClaims: sanitizeDailyClaims(stored.dailyCaseClaims),
        discoveredSkinIds: sanitizeDiscoveredSkinIds(stored.discoveredSkinIds),
        casesOpenedCount: finiteNonNegative(Number(stored.casesOpenedCount)) ? Math.floor(Number(stored.casesOpenedCount)) : 0,
        totalCaseSpentGc: finiteNonNegative(Number(stored.totalCaseSpentGc)) ? roundCents(Number(stored.totalCaseSpentGc)) : 0,
        totalCaseReturnGc: finiteNonNegative(Number(stored.totalCaseReturnGc)) ? roundCents(Number(stored.totalCaseReturnGc)) : 0,
        bestPullDrop: sanitizeBestPullDrop(stored.bestPullDrop),
    }
}

const initialWallet = loadWallet()
applySkinToDocument(initialWallet.skin)

export const walletStore = create<WalletState>((set, get) => ({
    ...initialWallet,

    placeStake(amount, game) {
        if (!finitePositive(amount)) return false
        const state = get()
        if (amount > state.balance) return false
        const balance = state.balance - amount
        const nextXp = state.xp + Math.max(1, Math.floor(amount / 10))
        const nextSessionStaked = roundCents(state.sessionStaked + amount)
        const nextSessionProfit = roundCents(state.sessionProfit - amount)
        const nextPoint: SessionPnlPoint = {
            t: Date.now(),
            pnl: nextSessionProfit,
            staked: nextSessionStaked,
            won: false,
        }
        pendingSessionStake = { amount, game }
        set({
            balance,
            totalWagered: state.totalWagered + amount,
            history: [...state.history, ledgerEntry('stake', -amount, game, balance)].slice(-MAX_HISTORY_ENTRIES),
            xp: nextXp,
            level: deriveLevel(nextXp),
            vipRank: deriveVipRank(nextXp),
            sessionStaked: nextSessionStaked,
            sessionProfit: nextSessionProfit,
            sessionLosses: state.sessionLosses + 1,
            sessionPnlPoints: [...state.sessionPnlPoints, nextPoint].slice(-MAX_SESSION_PNL_POINTS),
        })
        return true
    },

    creditReturn(amount, game, meta) {
        if (!finiteNonNegative(amount)) return false
        const state = get()
        const balance = state.balance + amount
        const nextSessionProfit = roundCents(state.sessionProfit + amount)
        const pending = pendingSessionStake
        pendingSessionStake = null

        let nextSessionWins = state.sessionWins
        let nextSessionLosses = state.sessionLosses
        let nextSessionPoints = state.sessionPnlPoints

        if (pending) {
            const won = amount > pending.amount
            if (won) {
                nextSessionWins += 1
                nextSessionLosses = Math.max(0, nextSessionLosses - 1)
            }
            const settledPoint: SessionPnlPoint = {
                t: Date.now(),
                pnl: nextSessionProfit,
                staked: state.sessionStaked,
                won,
            }
            if (nextSessionPoints.length > 0) {
                nextSessionPoints = [
                    ...nextSessionPoints.slice(0, -1),
                    settledPoint,
                ].slice(-MAX_SESSION_PNL_POINTS)
            } else {
                nextSessionPoints = [settledPoint]
            }
        } else if (amount > 0) {
            nextSessionWins += 1
            nextSessionPoints = [
                ...nextSessionPoints,
                {
                    t: Date.now(),
                    pnl: nextSessionProfit,
                    staked: state.sessionStaked,
                    won: true,
                },
            ].slice(-MAX_SESSION_PNL_POINTS)
        }

        const metaMult = Number(meta?.multiplier)
        const ratioMult = pending && pending.amount > 0 ? amount / pending.amount : Number.NaN
        const settledMultiplier = Number.isFinite(metaMult) && metaMult > 0 ? metaMult : ratioMult
        let bestMultiplierByGame = state.bestMultiplierByGame
        if (Number.isFinite(settledMultiplier) && settledMultiplier > 0 && game && meta?.rollback !== true) {
            const roundedMult = roundCents(settledMultiplier)
            const nextBest: Record<string, number> = {
                ...state.bestMultiplierByGame,
                [game]: Math.max(state.bestMultiplierByGame[game] ?? 0, roundedMult),
            }
            if (typeof meta?.templateId === 'string' && meta.templateId.trim()) {
                const tplKey = meta.templateId.trim().toLowerCase()
                nextBest[tplKey] = Math.max(nextBest[tplKey] ?? 0, roundedMult)
            }
            bestMultiplierByGame = nextBest
        }

        let nextToasts = state.toasts
        if (
            amount > 0
            && meta?.rollback !== true
            && Number.isFinite(settledMultiplier)
            && settledMultiplier > 0
            && game
        ) {
            const unlockedChallenge = matchNewlyUnlockedChallenge(
                game,
                settledMultiplier,
                state.claimedChallengeIds,
                meta,
            )
            if (unlockedChallenge && !notifiedChallengeUnlockIds.has(unlockedChallenge.id)) {
                notifiedChallengeUnlockIds.add(unlockedChallenge.id)
                nextToasts = [
                    ...state.toasts,
                    {
                        id: makeId('toast'),
                        title: `🏆 Challenge Unlocked: ${unlockedChallenge.title}`,
                        message: `🏆 Challenge Unlocked: ${unlockedChallenge.title} — Claim +${unlockedChallenge.rewardGc.toLocaleString('en-US')} GC in Missions!`,
                        tone: 'success' as const,
                        durationMs: 6000,
                        createdAt: Date.now(),
                    } satisfies ToastItem,
                ].slice(-6)
            }
        }

        set({
            balance,
            bestMultiplierByGame,
            totalWon: state.totalWon + amount,
            history: [...state.history, ledgerEntry('return', amount, game, balance, meta)].slice(-MAX_HISTORY_ENTRIES),
            toasts: nextToasts,
            sessionProfit: nextSessionProfit,
            sessionWins: nextSessionWins,
            sessionLosses: nextSessionLosses,
            sessionPnlPoints: nextSessionPoints,
        })
        return true
    },

    claimPracticeCredits(amount = 100) {
        if (!finitePositive(amount)) return false
        const state = get()
        const balance = state.balance + amount
        set({
            balance,
            history: [...state.history, ledgerEntry('practice-credit', amount, undefined, balance)].slice(-MAX_HISTORY_ENTRIES),
        })
        return true
    },

    addXp(amount) {
        if (!finitePositive(amount)) return false
        const gain = Math.max(1, Math.round(amount))
        const state = get()
        const nextXp = state.xp + gain
        set({
            xp: nextXp,
            level: deriveLevel(nextXp),
            vipRank: deriveVipRank(nextXp),
        })
        return true
    },

    resetBalance() {
        pendingSessionStake = null
        notifiedChallengeUnlockIds.clear()
        set({
            balance: STARTING_BALANCE,
            totalWagered: 0,
            totalWon: 0,
            xp: 0,
            level: 1,
            vipRank: 'bronze' as VipRank,
            history: [],
            toasts: [],
            sessionPnlPoints: [],
            sessionStaked: 0,
            sessionProfit: 0,
            sessionWins: 0,
            sessionLosses: 0,
            caseInventory: [],
            discoveredSkinIds: [],
            casesOpenedCount: 0,
            totalCaseSpentGc: 0,
            totalCaseReturnGc: 0,
            bestPullDrop: null,
        })
    },

    pushToast(toast) {
        set((state) => ({ toasts: [...state.toasts, toast].slice(-6) }))
    },

    dismissToast(id) {
        set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }))
    },

    toggleFavorite(slug) {
        set((state) => ({
            favorites: state.favorites.includes(slug)
                ? state.favorites.filter((favorite) => favorite !== slug)
                : [...state.favorites, slug],
        }))
    },

    togglePinnedGame(slug) {
        set((state) => ({
            pinnedGames: state.pinnedGames.includes(slug)
                ? state.pinnedGames.filter((item) => item !== slug)
                : [slug, ...state.pinnedGames].slice(0, 16),
        }))
    },

    recordGameVisit(slug) {
        set((state) => ({ recentlyPlayed: [slug, ...state.recentlyPlayed.filter((item) => item !== slug)].slice(0, 12) }))
    },

    setIntroDismissed(slug, dismissed) {
        const key = typeof slug === 'string' ? slug.trim() : ''
        if (!key) return
        set((state) => {
            const exists = state.dismissedIntros.includes(key)
            if (dismissed) {
                if (exists) return state
                return { dismissedIntros: [...state.dismissedIntros, key].slice(-256) }
            }
            if (!exists) return state
            return { dismissedIntros: state.dismissedIntros.filter((item) => item !== key) }
        })
    },

    resetDismissedIntros() {
        set({ dismissedIntros: [] })
    },

    claimMilestone(milestoneId, reward, title) {
        if (!milestoneId || !finitePositive(reward)) return false
        const state = get()
        if (state.claimedMilestones.includes(milestoneId)) return false
        const balance = state.balance + reward
        set({
            balance,
            claimedMilestones: [...state.claimedMilestones, milestoneId],
            history: [
                ...state.history,
                ledgerEntry('practice-credit', reward, undefined, balance, { milestoneId }),
            ].slice(-MAX_HISTORY_ENTRIES),
            toasts: [
                ...state.toasts,
                {
                    id: makeId('toast'),
                    title: title ? `Milestone: ${title}` : 'Milestone Claimed',
                    message: `+${reward.toLocaleString('en-US')} GC practice credits granted.`,
                    tone: 'success' as const,
                    createdAt: Date.now(),
                } satisfies ToastItem,
            ].slice(-6),
        })
        return true
    },

    saveHitToFlexVault(hit) {
        if (!hit || typeof hit !== 'object') return null
        const game = typeof hit.game === 'string' ? hit.game.trim() : ''
        const gameTitle = typeof hit.gameTitle === 'string' && hit.gameTitle.trim()
            ? hit.gameTitle.trim()
            : game.toUpperCase()
        const multiplier = Number(hit.multiplier)
        const payoutGc = Number(hit.payoutGc)
        const stakeGc = Number(hit.stakeGc)
        if (!game || !finitePositive(multiplier) || !finiteNonNegative(payoutGc)) return null

        const id = typeof hit.id === 'string' && hit.id.trim() ? hit.id.trim() : makeId('flex')
        const entry: FlexVaultHit = {
            id,
            game,
            gameTitle,
            multiplier: roundCents(multiplier),
            payoutGc: roundCents(payoutGc),
            stakeGc: finiteNonNegative(stakeGc) ? roundCents(stakeGc) : 0,
            hitContext: typeof hit.hitContext === 'string' && hit.hitContext.trim() ? hit.hitContext.trim() : undefined,
            hitSubdetail: typeof hit.hitSubdetail === 'string' && hit.hitSubdetail.trim() ? hit.hitSubdetail.trim() : undefined,
            savedAt: Date.now(),
            mascotUrl: typeof hit.mascotUrl === 'string' && hit.mascotUrl.trim() ? hit.mascotUrl.trim() : undefined,
        }

        set((state) => {
            const withoutDup = state.flexVaultHits.filter((item) => item.id !== entry.id)
            const nextHits = [entry, ...withoutDup]
                .sort((a, b) => b.multiplier - a.multiplier || b.payoutGc - a.payoutGc || b.savedAt - a.savedAt)
                .slice(0, MAX_FLEX_VAULT_HITS)
            return { flexVaultHits: nextHits }
        })
        return entry
    },

    removeFlexVaultHit(id) {
        if (!id) return
        set((state) => ({
            flexVaultHits: state.flexVaultHits.filter((item) => item.id !== id),
        }))
    },

    claimChallengeBounty(challengeId, rewardGc, title) {
        const cleanId = typeof challengeId === 'string' ? challengeId.trim() : ''
        if (!cleanId || !finitePositive(rewardGc)) return false
        const state = get()
        if (state.claimedChallengeIds.includes(cleanId)) return false
        const balance = roundCents(state.balance + rewardGc)
        const cleanTitle = typeof title === 'string' && title.trim() ? title.trim() : cleanId
        set({
            balance,
            claimedChallengeIds: [...state.claimedChallengeIds, cleanId],
            history: [
                ...state.history,
                ledgerEntry('practice-credit', rewardGc, undefined, balance, {
                    challengeId: cleanId,
                    challengeTitle: cleanTitle,
                }),
            ].slice(-MAX_HISTORY_ENTRIES),
            toasts: [
                ...state.toasts,
                {
                    id: makeId('toast'),
                    title: `🏆 Challenge Claimed: ${cleanTitle}`,
                    message: `+${rewardGc.toLocaleString('en-US')} GC virtual practice bounty credited!`,
                    tone: 'success' as const,
                    durationMs: 4500,
                    createdAt: Date.now(),
                } satisfies ToastItem,
            ].slice(-6),
        })
        return true
    },

    resetSessionStats() {
        pendingSessionStake = null
        set({
            sessionStatsStartedAt: Date.now(),
            sessionPnlPoints: [],
            sessionStaked: 0,
            sessionProfit: 0,
            sessionWins: 0,
            sessionLosses: 0,
        })
    },

    setAudioPrefs(prefs) {
        set((state) => {
            const nextBgmEnabled = typeof prefs.bgmEnabled === 'boolean'
                ? prefs.bgmEnabled
                : typeof prefs.bgmMuted === 'boolean'
                    ? !prefs.bgmMuted
                    : state.bgmEnabled
            const nextBgmMuted = typeof prefs.bgmMuted === 'boolean'
                ? prefs.bgmMuted
                : typeof prefs.bgmEnabled === 'boolean'
                    ? !prefs.bgmEnabled
                    : state.bgmMuted
            return {
                soundMuted: typeof prefs.soundMuted === 'boolean' ? prefs.soundMuted : state.soundMuted,
                bgmMuted: nextBgmMuted,
                bgmEnabled: nextBgmEnabled,
                volume: typeof prefs.volume === 'number' && Number.isFinite(prefs.volume)
                    ? Math.min(1, Math.max(0, prefs.volume))
                    : state.volume,
                sfxVolume: typeof prefs.sfxVolume === 'number' && Number.isFinite(prefs.sfxVolume)
                    ? Math.min(1, Math.max(0, prefs.sfxVolume))
                    : state.sfxVolume,
                bgmVolume: typeof prefs.bgmVolume === 'number' && Number.isFinite(prefs.bgmVolume)
                    ? Math.min(1, Math.max(0, prefs.bgmVolume))
                    : state.bgmVolume,
                reducedMotion: typeof prefs.reducedMotion === 'boolean' ? prefs.reducedMotion : state.reducedMotion,
            }
        })
    },

    setSfxVolume(volume) {
        if (typeof volume !== 'number' || !Number.isFinite(volume)) return
        set({ sfxVolume: Math.min(1, Math.max(0, volume)) })
    },

    setBgmVolume(volume) {
        if (typeof volume !== 'number' || !Number.isFinite(volume)) return
        set({ bgmVolume: Math.min(1, Math.max(0, volume)) })
    },

    toggleBgm() {
        set((state) => {
            const nextEnabled = !state.bgmEnabled
            return {
                bgmEnabled: nextEnabled,
                bgmMuted: !nextEnabled,
            }
        })
    },

    setSkin(skin) {
        const nextSkin: AppSkin = normalizeSkin(skin)
        applySkinToDocument(nextSkin)
        set({ skin: nextSkin })
    },

    toggleSkin() {
        applySkinToDocument('gampo')
        set({ skin: 'gampo' })
    },

    cycleSkin() {
        const current = get().skin
        const idx = CASINO_SKIN_CATALOG.findIndex((item) => item.id === current)
        const next = CASINO_SKIN_CATALOG[(idx + 1) % CASINO_SKIN_CATALOG.length]?.id ?? 'gampo'
        applySkinToDocument(next)
        set({ skin: next })
    },

    setTurboMode(enabled) {
        set({ turboMode: Boolean(enabled) })
    },

    toggleTurboMode() {
        set((state) => ({ turboMode: !state.turboMode }))
    },

    addCaseDrop(drop) {
        set((state) => ({ caseInventory: [...state.caseInventory, drop] }))
    },

    claimDailyCase(tierId, drop) {
        if (!tierId || !drop) return false
        const today = new Date().toISOString().slice(0, 10)
        const state = get()
        if (state.dailyCaseClaims[tierId] === today) return false
        const nextClaims = { ...state.dailyCaseClaims, [tierId]: today }
        const nextInventory = [drop, ...state.caseInventory]
        set({
            dailyCaseClaims: nextClaims,
            caseInventory: nextInventory,
        })
        return true
    },

    updateCaseInventory(update) {
        set((state) => ({
            caseInventory: Array.isArray(update)
                ? update
                : typeof update === 'function'
                    ? update(state.caseInventory)
                    : [...state.caseInventory, update],
        }))
    },

    recordContainerOpen(spentGc, drops) {
        const list = Array.isArray(drops) ? drops : []
        const safeSpent = roundCents(finiteNonNegative(spentGc) ? spentGc : 0)
        set((state) => {
            const addedCount = Math.max(1, list.length)
            let returnSum = 0
            let nextBest = state.bestPullDrop
            let bestValue = finiteNonNegative(Number(nextBest?.value ?? 0))
                ? Number(nextBest?.value ?? 0)
                : 0
            const discoveredSet = new Set(state.discoveredSkinIds)
            const nextDiscovered = [...state.discoveredSkinIds]

            for (const drop of list) {
                const val = finiteNonNegative(Number(drop.value)) ? Number(drop.value) : 0
                returnSum += val
                if (val > bestValue) {
                    bestValue = val
                    nextBest = drop
                }
                const candidates = [drop.meta?.skinId, drop.label]
                for (const rawId of candidates) {
                    if (typeof rawId !== 'string') continue
                    const id = rawId.trim()
                    if (!id || discoveredSet.has(id)) continue
                    if (nextDiscovered.length >= MAX_DISCOVERED_SKINS) break
                    discoveredSet.add(id)
                    nextDiscovered.push(id)
                }
            }

            return {
                casesOpenedCount: state.casesOpenedCount + addedCount,
                totalCaseSpentGc: roundCents(state.totalCaseSpentGc + safeSpent),
                totalCaseReturnGc: roundCents(state.totalCaseReturnGc + roundCents(returnSum)),
                bestPullDrop: nextBest,
                discoveredSkinIds: nextDiscovered,
            }
        })
    },

    toggleDropLock(dropId) {
        if (!dropId) return
        set((state) => ({
            caseInventory: state.caseInventory.map((drop) =>
                drop.id === dropId
                    ? {
                        ...drop,
                        meta: {
                            ...(drop.meta ?? {}),
                            locked: !Boolean(drop.meta?.locked),
                        },
                    }
                    : drop,
            ),
        }))
    },

    toggleDropFavorite(dropId) {
        if (!dropId) return
        set((state) => ({
            caseInventory: state.caseInventory.map((drop) =>
                drop.id === dropId
                    ? {
                        ...drop,
                        meta: {
                            ...(drop.meta ?? {}),
                            favorite: !Boolean(drop.meta?.favorite),
                        },
                    }
                    : drop,
            ),
        }))
    },

    applyStickerToDrop(targetDropId, stickerDropId) {
        if (!targetDropId || !stickerDropId || targetDropId === stickerDropId) return false
        const state = get()
        const target = state.caseInventory.find((drop) => drop.id === targetDropId)
        const stickerDrop = state.caseInventory.find((drop) => drop.id === stickerDropId)
        if (!target || !stickerDrop) return false
        if (target.meta?.itemKind === 'sticker') return false

        const isStickerDrop = stickerDrop.meta?.itemKind === 'sticker'
            || (typeof stickerDrop.label === 'string' && stickerDrop.label.startsWith('Sticker |'))
        if (!isStickerDrop) return false

        const existingStickers = Array.isArray(target.meta?.appliedStickers)
            ? (target.meta.appliedStickers as AppliedSticker[])
            : []
        if (existingStickers.length >= 4) return false

        const stickerName = typeof stickerDrop.label === 'string' && stickerDrop.label.trim()
            ? stickerDrop.label.trim()
            : typeof stickerDrop.meta?.name === 'string' && stickerDrop.meta.name.trim()
                ? stickerDrop.meta.name.trim()
                : 'Sticker'
        const applied: AppliedSticker = {
            id: typeof stickerDrop.meta?.skinId === 'string' && stickerDrop.meta.skinId.trim()
                ? stickerDrop.meta.skinId.trim()
                : stickerDrop.id,
            name: stickerName,
            image: typeof stickerDrop.meta?.image === 'string' ? stickerDrop.meta.image : '',
            valueGc: finiteNonNegative(Number(stickerDrop.value)) ? roundCents(Number(stickerDrop.value)) : 0,
            appliedAt: Date.now(),
        }

        const nextInventory = state.caseInventory
            .filter((drop) => drop.id !== stickerDropId)
            .map((drop) =>
                drop.id === targetDropId
                    ? {
                        ...drop,
                        meta: {
                            ...(drop.meta ?? {}),
                            appliedStickers: [...existingStickers, applied],
                        },
                    }
                    : drop,
            )

        set({ caseInventory: nextInventory })
        return true
    },

    bulkSellDrops(dropIds) {
        if (!Array.isArray(dropIds) || dropIds.length === 0) {
            return { soldCount: 0, totalGc: 0 }
        }
        const idSet = new Set(dropIds)
        const state = get()
        const sellable = state.caseInventory.filter(
            (drop) => idSet.has(drop.id) && drop.meta?.locked !== true,
        )
        if (sellable.length === 0) {
            return { soldCount: 0, totalGc: 0 }
        }
        const soldIds = new Set(sellable.map((drop) => drop.id))
        const totalGc = roundCents(
            sellable.reduce(
                (sum, drop) => sum + (finiteNonNegative(Number(drop.value)) ? Number(drop.value) : 0),
                0,
            ),
        )
        const nextBalance = roundCents(state.balance + totalGc)
        const nextInventory = state.caseInventory.filter((drop) => !soldIds.has(drop.id))
        set({
            balance: nextBalance,
            totalWon: roundCents(state.totalWon + totalGc),
            caseInventory: nextInventory,
            history: [
                ...state.history,
                ledgerEntry('return', totalGc, 'cases', nextBalance, {
                    action: 'bulk-sell',
                    soldCount: sellable.length,
                }),
            ].slice(-MAX_HISTORY_ENTRIES),
        })
        return { soldCount: sellable.length, totalGc }
    },
}))

walletStore.subscribe((state) => {
    const {
        placeStake: _placeStake,
        creditReturn: _creditReturn,
        claimPracticeCredits: _claimPracticeCredits,
        addXp: _addXp,
        resetBalance: _resetBalance,
        pushToast: _pushToast,
        dismissToast: _dismissToast,
        toggleFavorite: _toggleFavorite,
        togglePinnedGame: _togglePinnedGame,
        recordGameVisit: _recordGameVisit,
        setIntroDismissed: _setIntroDismissed,
        resetDismissedIntros: _resetDismissedIntros,
        claimMilestone: _claimMilestone,
        saveHitToFlexVault: _saveHitToFlexVault,
        removeFlexVaultHit: _removeFlexVaultHit,
        claimChallengeBounty: _claimChallengeBounty,
        resetSessionStats: _resetSessionStats,
        setAudioPrefs: _setAudioPrefs,
        setSfxVolume: _setSfxVolume,
        setBgmVolume: _setBgmVolume,
        toggleBgm: _toggleBgm,
        setSkin: _setSkin,
        toggleSkin: _toggleSkin,
        cycleSkin: _cycleSkin,
        setTurboMode: _setTurboMode,
        toggleTurboMode: _toggleTurboMode,
        addCaseDrop: _addCaseDrop,
        claimDailyCase: _claimDailyCase,
        updateCaseInventory: _updateCaseInventory,
        recordContainerOpen: _recordContainerOpen,
        toggleDropLock: _toggleDropLock,
        toggleDropFavorite: _toggleDropFavorite,
        applyStickerToDrop: _applyStickerToDrop,
        bulkSellDrops: _bulkSellDrops,
        ...persisted
    } = state
    void _placeStake
    void _creditReturn
    void _claimPracticeCredits
    void _addXp
    void _resetBalance
    void _pushToast
    void _dismissToast
    void _toggleFavorite
    void _togglePinnedGame
    void _recordGameVisit
    void _setIntroDismissed
    void _resetDismissedIntros
    void _claimMilestone
    void _saveHitToFlexVault
    void _removeFlexVaultHit
    void _claimChallengeBounty
    void _resetSessionStats
    void _setAudioPrefs
    void _setSfxVolume
    void _setBgmVolume
    void _toggleBgm
    void _setSkin
    void _toggleSkin
    void _cycleSkin
    void _setTurboMode
    void _toggleTurboMode
    void _addCaseDrop
    void _claimDailyCase
    void _updateCaseInventory
    void _recordContainerOpen
    void _toggleDropLock
    void _toggleDropFavorite
    void _applyStickerToDrop
    void _bulkSellDrops
    applySkinToDocument(persisted.skin)
    writeStorage(WALLET_STORAGE_KEY, persisted)
})

export const useWalletStore = walletStore
