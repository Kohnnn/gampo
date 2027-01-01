import { create } from 'zustand'
import {
    readStorage,
    writeStorage,
} from '../utils/storage.js'
import type {
    AchievementDef,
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

export type AppSkin = 'stake' | 'rainbet' | 'csgoroll'

function normalizeSkin(value: unknown): AppSkin {
    if (value === 'rainbet' || value === 'csgoroll') return value
    return 'stake'
}

export interface SessionPnlPoint {
    t: number
    pnl: number
    staked: number
    won: boolean
}

type AudioPrefs = Pick<WalletState, 'soundMuted' | 'bgmMuted' | 'bgmEnabled' | 'volume' | 'reducedMotion'>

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
    reducedMotion: boolean
    skin: AppSkin
    turboMode: boolean
    favorites: GameSlug[]
    pinnedGames: GameSlug[]
    claimedMilestones: string[]
    sessionStatsStartedAt: number
    sessionPnlPoints: SessionPnlPoint[]
    sessionStaked: number
    sessionProfit: number
    sessionWins: number
    sessionLosses: number
    caseInventory: CaseDrop[]
    dailyCaseClaims: Record<string, string>
    placeStake: (amount: number, game: GameSlug) => boolean
    creditReturn: (amount: number, game: GameSlug, meta?: Record<string, unknown>) => boolean
    claimPracticeCredits: (amount?: number) => boolean
    resetBalance: () => void
    pushToast: (toast: ToastItem) => void
    dismissToast: (id: string) => void
    toggleFavorite: (slug: GameSlug) => void
    togglePinnedGame: (slug: GameSlug) => void
    claimMilestone: (milestoneId: string, reward: number, title?: string) => boolean
    resetSessionStats: () => void
    setAudioPrefs: (prefs: Partial<AudioPrefs>) => void
    toggleBgm: () => void
    setSkin: (skin: AppSkin) => void
    toggleSkin: () => void
    setTurboMode: (enabled: boolean) => void
    toggleTurboMode: () => void
    addCaseDrop: (drop: CaseDrop) => void
    claimDailyCase: (tierId: string, drop: CaseDrop) => boolean
    updateCaseInventory: (
        update: CaseDrop[] | CaseDrop | ((inventory: CaseDrop[]) => CaseDrop[]),
    ) => void
}

type PersistedWallet = Omit<WalletState,
    | 'placeStake'
    | 'creditReturn'
    | 'claimPracticeCredits'
    | 'resetBalance'
    | 'pushToast'
    | 'dismissToast'
    | 'toggleFavorite'
    | 'togglePinnedGame'
    | 'claimMilestone'
    | 'resetSessionStats'
    | 'setAudioPrefs'
    | 'toggleBgm'
    | 'setSkin'
    | 'toggleSkin'
    | 'setTurboMode'
    | 'toggleTurboMode'
    | 'addCaseDrop'
    | 'claimDailyCase'
    | 'updateCaseInventory'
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
    reducedMotion: false,
    skin: 'stake',
    turboMode: false,
    favorites: [],
    pinnedGames: [...DEFAULT_PINNED_GAMES],
    claimedMilestones: [],
    sessionStatsStartedAt: 0,
    sessionPnlPoints: [],
    sessionStaked: 0,
    sessionProfit: 0,
    sessionWins: 0,
    sessionLosses: 0,
    caseInventory: [],
    dailyCaseClaims: {},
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

function loadWallet(): PersistedWallet {
    const stored = readStorage<Partial<PersistedWallet> | null>(WALLET_STORAGE_KEY, null)
    if (!stored || typeof stored !== 'object') return { ...defaultWallet, pinnedGames: [...DEFAULT_PINNED_GAMES], dailyCaseClaims: {} }
    const storedVolume = Number(stored.volume)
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
        claimedMilestones: Array.isArray(stored.claimedMilestones) ? stored.claimedMilestones : [],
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

        set({
            balance,
            totalWon: state.totalWon + amount,
            history: [...state.history, ledgerEntry('return', amount, game, balance, meta)].slice(-MAX_HISTORY_ENTRIES),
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

    resetBalance() {
        pendingSessionStake = null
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
                reducedMotion: typeof prefs.reducedMotion === 'boolean' ? prefs.reducedMotion : state.reducedMotion,
            }
        })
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
        const current = get().skin
        const nextSkin: AppSkin = current === 'stake'
            ? 'rainbet'
            : current === 'rainbet'
                ? 'csgoroll'
                : 'stake'
        applySkinToDocument(nextSkin)
        set({ skin: nextSkin })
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
}))

walletStore.subscribe((state) => {
    const {
        placeStake: _placeStake,
        creditReturn: _creditReturn,
        claimPracticeCredits: _claimPracticeCredits,
        resetBalance: _resetBalance,
        pushToast: _pushToast,
        dismissToast: _dismissToast,
        toggleFavorite: _toggleFavorite,
        togglePinnedGame: _togglePinnedGame,
        claimMilestone: _claimMilestone,
        resetSessionStats: _resetSessionStats,
        setAudioPrefs: _setAudioPrefs,
        toggleBgm: _toggleBgm,
        setSkin: _setSkin,
        toggleSkin: _toggleSkin,
        setTurboMode: _setTurboMode,
        toggleTurboMode: _toggleTurboMode,
        addCaseDrop: _addCaseDrop,
        claimDailyCase: _claimDailyCase,
        updateCaseInventory: _updateCaseInventory,
        ...persisted
    } = state
    void _placeStake
    void _creditReturn
    void _claimPracticeCredits
    void _resetBalance
    void _pushToast
    void _dismissToast
    void _toggleFavorite
    void _togglePinnedGame
    void _claimMilestone
    void _resetSessionStats
    void _setAudioPrefs
    void _toggleBgm
    void _setSkin
    void _toggleSkin
    void _setTurboMode
    void _toggleTurboMode
    void _addCaseDrop
    void _claimDailyCase
    void _updateCaseInventory
    applySkinToDocument(persisted.skin)
    writeStorage(WALLET_STORAGE_KEY, persisted)
})

export const useWalletStore = walletStore
