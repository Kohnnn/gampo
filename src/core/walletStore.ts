import { create } from 'zustand'
import {
    readStorage,
    writeStorage,
} from '../utils/storage.js'
import { round2 } from './format'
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
    favorites: GameSlug[]
    caseInventory: CaseDrop[]
    placeStake: (amount: number, game: GameSlug) => boolean
    creditReturn: (amount: number, game: GameSlug, meta?: Record<string, unknown>) => boolean
    claimPracticeCredits: (amount?: number) => boolean
    resetBalance: () => void
    pushToast: (toast: ToastItem) => void
    dismissToast: (id: string) => void
    toggleFavorite: (slug: GameSlug) => void
    setAudioPrefs: (prefs: Partial<AudioPrefs>) => void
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
    | 'setAudioPrefs'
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
    favorites: [],
    caseInventory: [],
}

function finiteNonNegative(value: number) {
    return Number.isFinite(value) && value >= 0
}

function finitePositive(value: number) {
    return Number.isFinite(value) && value > 0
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
    if (!stored || typeof stored !== 'object') return { ...defaultWallet }
    const storedVolume = Number(stored.volume)
    return {
        ...defaultWallet,
        ...stored,
        balance: finiteNonNegative(Number(stored.balance)) ? Number(stored.balance) : defaultWallet.balance,
        totalWagered: finiteNonNegative(Number(stored.totalWagered)) ? Number(stored.totalWagered) : 0,
        totalWon: finiteNonNegative(Number(stored.totalWon)) ? Number(stored.totalWon) : 0,
        xp: finiteNonNegative(Number(stored.xp)) ? Number(stored.xp) : 0,
        level: finitePositive(Number(stored.level)) ? Math.floor(Number(stored.level)) : 1,
        volume: Number.isFinite(storedVolume)
            ? Math.min(1, Math.max(0, storedVolume))
            : defaultWallet.volume,
        soundMuted: typeof stored.soundMuted === 'boolean' ? stored.soundMuted : defaultWallet.soundMuted,
        bgmMuted: typeof stored.bgmMuted === 'boolean' ? stored.bgmMuted : defaultWallet.bgmMuted,
        reducedMotion: typeof stored.reducedMotion === 'boolean' ? stored.reducedMotion : defaultWallet.reducedMotion,
        history: Array.isArray(stored.history) ? stored.history : [],
        toasts: Array.isArray(stored.toasts) ? stored.toasts : [],
        missions: Array.isArray(stored.missions) ? stored.missions : [],
        achievements: Array.isArray(stored.achievements) ? stored.achievements : [],
        favorites: Array.isArray(stored.favorites) ? stored.favorites : [],
        caseInventory: Array.isArray(stored.caseInventory) ? stored.caseInventory : [],
    }
}

export const walletStore = create<WalletState>((set, get) => ({
    ...loadWallet(),

    placeStake(amount, game) {
        if (!finitePositive(amount)) return false
        const safeAmount = round2(amount)
        if (!finitePositive(safeAmount)) return false
        const state = get()
        if (safeAmount > state.balance) return false
        const balance = round2(state.balance - safeAmount)
        if (!finiteNonNegative(balance)) return false
        set({
            balance,
            totalWagered: round2(state.totalWagered + safeAmount),
            history: [...state.history, ledgerEntry('stake', -safeAmount, game, balance)],
            xp: state.xp + Math.max(1, Math.floor(safeAmount / 10)),
        })
        return true
    },

    creditReturn(amount, game, meta) {
        if (!finiteNonNegative(amount)) return false
        const safeAmount = round2(amount)
        if (!finiteNonNegative(safeAmount)) return false
        const state = get()
        const balance = round2(state.balance + safeAmount)
        if (!finiteNonNegative(balance)) return false
        set({
            balance,
            totalWon: round2(state.totalWon + safeAmount),
            history: [...state.history, ledgerEntry('return', safeAmount, game, balance, meta)],
        })
        return true
    },

    claimPracticeCredits(amount = 100) {
        if (!finitePositive(amount)) return false
        const safeAmount = round2(amount)
        if (!finitePositive(safeAmount)) return false
        const state = get()
        const balance = round2(state.balance + safeAmount)
        if (!finiteNonNegative(balance)) return false
        set({
            balance,
            history: [...state.history, ledgerEntry('practice-credit', safeAmount, undefined, balance)],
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
        setAudioPrefs: _setAudioPrefs,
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
    void _setAudioPrefs
    void _addCaseDrop
    void _updateCaseInventory
    writeStorage(WALLET_STORAGE_KEY, persisted)
})

export const useWalletStore = walletStore
