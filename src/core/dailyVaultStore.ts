import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { nextFloat, verifyRoll } from './rng'
import { progressionStore } from './progressionStore'
import { walletStore } from './walletStore'

export const DAILY_VAULT_STORAGE_KEY = 'gampo_v2_daily_vault'

const DAY_MS = 24 * 60 * 60 * 1000

export interface DailyCalendarReward {
    day: number
    gc: number
    xp: number
    badge?: string
    label: string
}

export const DAILY_CALENDAR_REWARDS: readonly DailyCalendarReward[] = [
    { day: 1, gc: 1_000, xp: 50, label: 'Day 1 · 1,000 GC' },
    { day: 2, gc: 2_500, xp: 100, label: 'Day 2 · 2,500 GC' },
    { day: 3, gc: 5_000, xp: 175, label: 'Day 3 · 5,000 GC' },
    {
        day: 4,
        gc: 10_000,
        xp: 300,
        badge: 'Practice Bonus Voucher',
        label: 'Day 4 · 10,000 GC',
    },
    { day: 5, gc: 15_000, xp: 450, label: 'Day 5 · 15,000 GC' },
    { day: 6, gc: 25_000, xp: 650, label: 'Day 6 · 25,000 GC' },
    {
        day: 7,
        gc: 50_000,
        xp: 1_200,
        badge: 'Mega Practice Voucher',
        label: 'Day 7 · 50,000 GC',
    },
] as const

export interface DailyWheelWedge {
    index: number
    id: string
    label: string
    gc: number
    xp: number
    weight: number
    color: string
    badge?: string
}

export const DAILY_WHEEL_WEDGES: readonly DailyWheelWedge[] = [
    { index: 0, id: 'wedge-250', label: '250 GC', gc: 250, xp: 0, weight: 26, color: '#334155' },
    { index: 1, id: 'wedge-750', label: '750 GC', gc: 750, xp: 0, weight: 22, color: '#1e3a5f' },
    { index: 2, id: 'wedge-1500', label: '1,500 GC', gc: 1_500, xp: 0, weight: 18, color: '#0f4c3a' },
    { index: 3, id: 'wedge-3000', label: '3,000 GC', gc: 3_000, xp: 0, weight: 13, color: '#047857' },
    { index: 4, id: 'wedge-5000', label: '5,000 GC', gc: 5_000, xp: 0, weight: 9, color: '#0284c7' },
    { index: 5, id: 'wedge-10000', label: '10,000 GC', gc: 10_000, xp: 0, weight: 6, color: '#7c3aed' },
    { index: 6, id: 'wedge-15000', label: '15,000 GC', gc: 15_000, xp: 0, weight: 4, color: '#d97706' },
    {
        index: 7,
        id: 'wedge-25000',
        label: '25,000 GC + 500 VIP XP',
        gc: 25_000,
        xp: 500,
        weight: 2,
        color: '#f59e0b',
        badge: 'Jackpot Wedge',
    },
] as const

export const DAILY_WHEEL_TOTAL_WEIGHT = DAILY_WHEEL_WEDGES.reduce(
    (sum, wedge) => sum + wedge.weight,
    0,
)

export interface DailyWheelResult {
    wedgeIndex: number
    wedge: DailyWheelWedge
    rewardGc: number
    xp: number
    roll: number
    claimedAt: number
    dayKey: string
}

export interface DailyCalendarClaimResult {
    ok: boolean
    rewardGc: number
    xp: number
    day: number
    badge?: string
    reason?: string
}

export interface DailyWheelSpinResult {
    ok: boolean
    rewardGc: number
    xp: number
    wedgeIndex: number
    wedge: DailyWheelWedge | null
    roll?: number
    reason?: string
}

export interface DailyWheelSeedOverride {
    serverSeed: string
    clientSeed: string
    nonce: number
}

export interface DailyVaultPersistedState {
    streakDay: number
    lastClaimDate: string | null
    totalDaysClaimed: number
    lastWheelDate: string | null
    lastWheelResult: DailyWheelResult | null
    wheelSpinCount: number
}

export interface DailyVaultState extends DailyVaultPersistedState {
    modalOpen: boolean
    openModal: () => void
    closeModal: () => void
    setModalOpen: (open: boolean) => void
    claimDailyCalendar: (now?: Date) => DailyCalendarClaimResult
    spinDailyWheel: (now?: Date, seedOverride?: DailyWheelSeedOverride) => DailyWheelSpinResult
    resetDailyVault: () => void
}

const DEFAULT_PERSISTED: DailyVaultPersistedState = {
    streakDay: 1,
    lastClaimDate: null,
    totalDaysClaimed: 0,
    lastWheelDate: null,
    lastWheelResult: null,
    wheelSpinCount: 0,
}

export function getCalendarDayKey(now: Date = new Date()): string {
    const safeDate = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date()
    const year = safeDate.getUTCFullYear()
    const month = String(safeDate.getUTCMonth() + 1).padStart(2, '0')
    const day = String(safeDate.getUTCDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
}

function parseDayKeyUtcMs(dayKey: string | null | undefined): number | null {
    if (typeof dayKey !== 'string') return null
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey.trim())
    if (!match) return null
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    if (month < 1 || month > 12 || day < 1 || day > 31) return null
    const ms = Date.UTC(year, month - 1, day)
    return Number.isFinite(ms) ? ms : null
}

function clampStreakDay(day: number): number {
    if (!Number.isFinite(day)) return 1
    return Math.min(7, Math.max(1, Math.floor(day)))
}

export function computeNextStreakDay(
    lastClaimDate: string | null,
    currentStreak: number,
    todayKey: string,
): number {
    if (!lastClaimDate) return 1
    const lastMs = parseDayKeyUtcMs(lastClaimDate)
    const todayMs = parseDayKeyUtcMs(todayKey)
    if (lastMs === null || todayMs === null) return 1
    const deltaDays = Math.round((todayMs - lastMs) / DAY_MS)
    if (deltaDays <= 0) {
        return clampStreakDay(currentStreak)
    }
    if (deltaDays === 1) {
        const safeCurrent = clampStreakDay(currentStreak)
        return safeCurrent >= 7 ? 1 : safeCurrent + 1
    }
    return 1
}

export function canClaimDailyCalendar(
    state: Pick<DailyVaultState, 'lastClaimDate'>,
    now: Date = new Date(),
): boolean {
    return state.lastClaimDate !== getCalendarDayKey(now)
}

export function canSpinDailyWheel(
    state: Pick<DailyVaultState, 'lastWheelDate'>,
    now: Date = new Date(),
): boolean {
    return state.lastWheelDate !== getCalendarDayKey(now)
}

export function hasAnyDailyRewardReady(
    state: Pick<DailyVaultState, 'lastClaimDate' | 'lastWheelDate'>,
    now: Date = new Date(),
): boolean {
    return canClaimDailyCalendar(state, now) || canSpinDailyWheel(state, now)
}

export function getNextClaimableDay(
    state: Pick<DailyVaultState, 'lastClaimDate' | 'streakDay'>,
    now: Date = new Date(),
): number {
    return computeNextStreakDay(state.lastClaimDate, state.streakDay, getCalendarDayKey(now))
}

export function pickWheelWedgeIndex(roll: number): number {
    const safeRoll = Number.isFinite(roll) ? Math.min(0.999999999, Math.max(0, roll)) : 0
    const target = safeRoll * DAILY_WHEEL_TOTAL_WEIGHT
    let cursor = 0
    for (let i = 0; i < DAILY_WHEEL_WEDGES.length; i += 1) {
        cursor += DAILY_WHEEL_WEDGES[i].weight
        if (target < cursor) return i
    }
    return DAILY_WHEEL_WEDGES.length - 1
}

function sanitizeDayKey(value: unknown): string | null {
    if (typeof value !== 'string') return null
    return parseDayKeyUtcMs(value) !== null ? value.trim() : null
}

function sanitizeWheelResult(raw: unknown): DailyWheelResult | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const rec = raw as Partial<DailyWheelResult>
    const idx = Number(rec.wedgeIndex)
    if (!Number.isInteger(idx) || idx < 0 || idx >= DAILY_WHEEL_WEDGES.length) return null
    const wedge = DAILY_WHEEL_WEDGES[idx]
    const dayKey = sanitizeDayKey(rec.dayKey)
    if (!dayKey) return null
    return {
        wedgeIndex: idx,
        wedge,
        rewardGc: Number.isFinite(Number(rec.rewardGc)) ? Math.max(0, Number(rec.rewardGc)) : wedge.gc,
        xp: Number.isFinite(Number(rec.xp)) ? Math.max(0, Math.round(Number(rec.xp))) : wedge.xp,
        roll: Number.isFinite(Number(rec.roll)) ? Math.min(1, Math.max(0, Number(rec.roll))) : 0,
        claimedAt: Number.isFinite(Number(rec.claimedAt)) ? Number(rec.claimedAt) : Date.now(),
        dayKey,
    }
}

function loadDailyVault(): DailyVaultPersistedState {
    const stored = readStorage<Partial<DailyVaultPersistedState> | null>(
        DAILY_VAULT_STORAGE_KEY,
        null,
    )
    if (!stored || typeof stored !== 'object') {
        return { ...DEFAULT_PERSISTED }
    }
    return {
        streakDay: clampStreakDay(Number(stored.streakDay ?? 1)),
        lastClaimDate: sanitizeDayKey(stored.lastClaimDate),
        totalDaysClaimed: Number.isFinite(Number(stored.totalDaysClaimed))
            ? Math.max(0, Math.floor(Number(stored.totalDaysClaimed)))
            : 0,
        lastWheelDate: sanitizeDayKey(stored.lastWheelDate),
        lastWheelResult: sanitizeWheelResult(stored.lastWheelResult),
        wheelSpinCount: Number.isFinite(Number(stored.wheelSpinCount))
            ? Math.max(0, Math.floor(Number(stored.wheelSpinCount)))
            : 0,
    }
}

function extractPersisted(state: DailyVaultState): DailyVaultPersistedState {
    return {
        streakDay: state.streakDay,
        lastClaimDate: state.lastClaimDate,
        totalDaysClaimed: state.totalDaysClaimed,
        lastWheelDate: state.lastWheelDate,
        lastWheelResult: state.lastWheelResult,
        wheelSpinCount: state.wheelSpinCount,
    }
}

function grantVaultRewards(rewardGc: number, xp: number): boolean {
    let ok = true
    if (rewardGc > 0) {
        ok = walletStore.getState().claimPracticeCredits(rewardGc)
    }
    if (ok && xp > 0) {
        walletStore.getState().addXp(xp)
        progressionStore.setState((prev) => ({
            bonusVipXp: prev.bonusVipXp + xp,
        }))
    }
    return ok
}

const initialVault = loadDailyVault()

export const dailyVaultStore = create<DailyVaultState>((set, get) => ({
    ...initialVault,
    modalOpen: false,

    openModal() {
        set({ modalOpen: true })
    },

    closeModal() {
        set({ modalOpen: false })
    },

    setModalOpen(open) {
        set({ modalOpen: Boolean(open) })
    },

    claimDailyCalendar(now = new Date()) {
        const state = get()
        const todayKey = getCalendarDayKey(now)
        if (!canClaimDailyCalendar(state, now)) {
            return {
                ok: false,
                rewardGc: 0,
                xp: 0,
                day: state.streakDay,
                reason: 'Daily Vault check-in already claimed today.',
            }
        }

        const nextDay = computeNextStreakDay(state.lastClaimDate, state.streakDay, todayKey)
        const reward = DAILY_CALENDAR_REWARDS[nextDay - 1] ?? DAILY_CALENDAR_REWARDS[0]
        const credited = grantVaultRewards(reward.gc, reward.xp)
        if (!credited) {
            return {
                ok: false,
                rewardGc: 0,
                xp: 0,
                day: nextDay,
                reason: 'Unable to credit Daily Vault Virtual Practice GC.',
            }
        }

        set({
            streakDay: nextDay,
            lastClaimDate: todayKey,
            totalDaysClaimed: state.totalDaysClaimed + 1,
        })

        return {
            ok: true,
            rewardGc: reward.gc,
            xp: reward.xp,
            day: nextDay,
            badge: reward.badge,
        }
    },

    spinDailyWheel(now = new Date(), seedOverride) {
        const state = get()
        const todayKey = getCalendarDayKey(now)
        if (!canSpinDailyWheel(state, now)) {
            return {
                ok: false,
                rewardGc: 0,
                xp: 0,
                wedgeIndex: -1,
                wedge: null,
                reason: 'Daily Lucky Wheel already spun today.',
            }
        }

        const roll = seedOverride
            ? verifyRoll(
                seedOverride.serverSeed,
                seedOverride.clientSeed,
                seedOverride.nonce,
                'daily-vault-wheel',
            )
            : nextFloat(`daily-vault-wheel:${todayKey}:${state.wheelSpinCount + 1}`)

        const wedgeIndex = pickWheelWedgeIndex(roll)
        const wedge = DAILY_WHEEL_WEDGES[wedgeIndex] ?? DAILY_WHEEL_WEDGES[0]

        const credited = grantVaultRewards(wedge.gc, wedge.xp)
        if (!credited) {
            return {
                ok: false,
                rewardGc: 0,
                xp: 0,
                wedgeIndex,
                wedge,
                roll,
                reason: 'Unable to credit Daily Lucky Wheel Practice Credits.',
            }
        }

        const result: DailyWheelResult = {
            wedgeIndex,
            wedge,
            rewardGc: wedge.gc,
            xp: wedge.xp,
            roll,
            claimedAt: now instanceof Date && Number.isFinite(now.getTime()) ? now.getTime() : Date.now(),
            dayKey: todayKey,
        }

        set({
            lastWheelDate: todayKey,
            lastWheelResult: result,
            wheelSpinCount: state.wheelSpinCount + 1,
        })

        return {
            ok: true,
            rewardGc: wedge.gc,
            xp: wedge.xp,
            wedgeIndex,
            wedge,
            roll,
        }
    },

    resetDailyVault() {
        set({
            ...DEFAULT_PERSISTED,
            modalOpen: false,
        })
    },
}))

dailyVaultStore.subscribe((state) => {
    writeStorage(DAILY_VAULT_STORAGE_KEY, extractPersisted(state))
})

export const useDailyVaultStore = dailyVaultStore
