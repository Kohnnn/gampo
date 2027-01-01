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

export type AppSkin = 'stake' | 'rainbet'

type AudioPrefs = Pick<WalletState, 'soundMuted' | 'bgmMuted' | 'volume' | 'reducedMotion'>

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
    volume: number
    reducedMotion: boolean
    skin: AppSkin
    turboMode: boolean
    favorites: GameSlug[]
    pinnedGames: GameSlug[]
    claimedMilestones: string[]
    sessionStatsStartedAt: number
    caseInventory: CaseDrop[]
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
    setSkin: (skin: AppSkin) => void
    toggleSkin: () => void
    setTurboMode: (enabled: boolean) => void
    toggleTurboMode: () => void
    addCaseDrop: (drop: CaseDrop) => void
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
    | 'setSkin'
    | 'toggleSkin'
    | 'setTurboMode'
    | 'toggleTurboMode'
    | 'addCaseDrop'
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
    bgmMuted: false,
    volume: 0.65,
    reducedMotion: false,
    skin: 'stake',
    turboMode: false,
    favorites: [],
    pinnedGames: [...DEFAULT_PINNED_GAMES],
    claimedMilestones: [],
    sessionStatsStartedAt: 0,
    caseInventory: [],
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

function loadWallet(): PersistedWallet {
    const stored = readStorage<Partial<PersistedWallet> | null>(WALLET_STORAGE_KEY, null)
    if (!stored || typeof stored !== 'object') return { ...defaultWallet, pinnedGames: [...DEFAULT_PINNED_GAMES] }
    const storedVolume = Number(stored.volume)
    const xp = finiteNonNegative(Number(stored.xp)) ? Number(stored.xp) : 0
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
        bgmMuted: typeof stored.bgmMuted === 'boolean' ? stored.bgmMuted : defaultWallet.bgmMuted,
        reducedMotion: typeof stored.reducedMotion === 'boolean' ? stored.reducedMotion : defaultWallet.reducedMotion,
        skin: stored.skin === 'rainbet' ? 'rainbet' : 'stake',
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
        caseInventory: Array.isArray(stored.caseInventory) ? stored.caseInventory : [],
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
        set({
            balance,
            totalWagered: state.totalWagered + amount,
            history: [...state.history, ledgerEntry('stake', -amount, game, balance)].slice(-MAX_HISTORY_ENTRIES),
            xp: nextXp,
            level: deriveLevel(nextXp),
            vipRank: deriveVipRank(nextXp),
        })
        return true
    },

    creditReturn(amount, game, meta) {
        if (!finiteNonNegative(amount)) return false
        const state = get()
        const balance = state.balance + amount
        set({
            balance,
            totalWon: state.totalWon + amount,
            history: [...state.history, ledgerEntry('return', amount, game, balance, meta)].slice(-MAX_HISTORY_ENTRIES),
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
        set({
            balance: STARTING_BALANCE,
            totalWagered: 0,
            totalWon: 0,
            xp: 0,
            level: 1,
            vipRank: 'bronze' as VipRank,
            history: [],
            toasts: [],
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
        set({ sessionStatsStartedAt: Date.now() })
    },

    setAudioPrefs(prefs) {
        set((state) => ({
            soundMuted: typeof prefs.soundMuted === 'boolean' ? prefs.soundMuted : state.soundMuted,
            bgmMuted: typeof prefs.bgmMuted === 'boolean' ? prefs.bgmMuted : state.bgmMuted,
            volume: typeof prefs.volume === 'number' && Number.isFinite(prefs.volume)
                ? Math.min(1, Math.max(0, prefs.volume))
                : state.volume,
            reducedMotion: typeof prefs.reducedMotion === 'boolean' ? prefs.reducedMotion : state.reducedMotion,
        }))
    },

    setSkin(skin) {
        const nextSkin: AppSkin = skin === 'rainbet' ? 'rainbet' : 'stake'
        applySkinToDocument(nextSkin)
        set({ skin: nextSkin })
    },

    toggleSkin() {
        const nextSkin: AppSkin = get().skin === 'stake' ? 'rainbet' : 'stake'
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
        setSkin: _setSkin,
        toggleSkin: _toggleSkin,
        setTurboMode: _setTurboMode,
        toggleTurboMode: _toggleTurboMode,
        addCaseDrop: _addCaseDrop,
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
    void _setSkin
    void _toggleSkin
    void _setTurboMode
    void _toggleTurboMode
    void _addCaseDrop
    void _updateCaseInventory
    applySkinToDocument(persisted.skin)
    writeStorage(WALLET_STORAGE_KEY, persisted)
})

export const useWalletStore = walletStore
