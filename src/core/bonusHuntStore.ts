import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'

export const BONUS_HUNT_STORAGE_KEY = 'gampo_v2_bonus_hunt'
export const MAX_SESSION_SPIN_POINTS = 120
export const MAX_RECORDED_REPLAYS = 30
export const DEFAULT_PROJECTION_MULT = 70

export type QueuedBonusStatus = 'queued' | 'opening' | 'opened'

export interface ReplaySnapshot {
    grid: string[][]
    reelHeights: number[]
    effectiveMultiplier: number
    waysToWin?: number
    freeSpinsAwarded?: number
    bonusWheelMultiplier?: number
    topTrackerRow?: string[]
    syncedReels?: number[]
}

export interface RecordedReplay {
    id: string
    slotId: string
    slotTitle: string
    seed: string
    stakeGc: number
    totalMult: number
    totalWinGc: number
    bonusMode?: string
    timestamp: number
    snapshot?: ReplaySnapshot
}

export interface RecordReplayInput {
    id?: string
    slotId: string
    slotTitle: string
    seed: string
    stakeGc: number
    totalMult: number
    totalWinGc: number
    bonusMode?: string
    timestamp?: number
    snapshot?: ReplaySnapshot
}

export interface QueuedBonusEntry {
    id: string
    slotId: string
    slotTitle: string
    stakeGc: number
    freeSpins: number
    globalMultiplier: number
    triggerCostGc: number
    collectedAt: number
    status: QueuedBonusStatus
    winGc?: number
    multiplier?: number
    spinsPlayed?: number
}

export interface AddQueuedBonusInput {
    id?: string
    slotId: string
    slotTitle: string
    stakeGc: number
    freeSpins: number
    globalMultiplier?: number
    triggerCostGc?: number
    collectedAt?: number
}

export interface SessionSpinPoint {
    spin: number
    netGc: number
    stakeGc: number
    winGc: number
    mult: number
    slotId: string
}

export interface BestHitRecord {
    slotId: string
    slotTitle: string
    stakeGc: number
    winGc: number
    multiplier: number
    timestamp: number
}

export interface RecordSessionSpinInput {
    slotId: string
    slotTitle: string
    stakeGc: number
    winGc: number
    timestamp?: number
}

export interface HuntSummary {
    totalCount: number
    queuedCount: number
    openedCount: number
    totalCostGc: number
    totalWonGc: number
    remainingCostGc: number
    avgXNeeded: number
    realizedRoiPct: number
}

export interface HuntTelemetry {
    totalCount: number
    totalCostGc: number
    totalWonGc: number
    netProfitGc: number
    roiPct: number
    openedCount: number
    remainingCount: number
    remainingStakeSum: number
    currentAvgMult: number
    breakEvenAvgMult: number | null
    projectedFinalGc: number
    bestBonus: QueuedBonusEntry | null
}

export type HuntTelemetryInput =
    | readonly QueuedBonusEntry[]
    | {
          queuedBonuses: readonly QueuedBonusEntry[]
          huntTargetCostGc?: number
      }

export interface BonusHuntState {
    collectMode: boolean
    huntTargetCostGc: number
    queuedBonuses: QueuedBonusEntry[]
    openingIndex: number | null
    sessionSpins: number
    sessionWageredGc: number
    sessionReturnedGc: number
    sessionPoints: SessionSpinPoint[]
    bestHit: BestHitRecord | null
    replays: RecordedReplay[]
    pendingReplay: RecordedReplay | null
    setCollectMode: (enabled: boolean) => void
    addQueuedBonus: (input: AddQueuedBonusInput) => QueuedBonusEntry | null
    removeQueuedBonus: (id: string) => boolean
    startOpeningHunt: () => QueuedBonusEntry | null
    recordOpenedBonus: (id: string, winGc: number) => QueuedBonusEntry | null
    recordMarathonOutcome: (
        huntId: string,
        entryId: string,
        wonGc: number,
        multiplier: number,
        spinsPlayed: number,
    ) => HuntTelemetry | null
    advanceOpening: () => QueuedBonusEntry | null
    clearHunt: () => void
    recordSessionSpin: (input: RecordSessionSpinInput) => void
    resetSessionTelemetry: () => void
    recordReplay: (input: RecordReplayInput) => RecordedReplay | null
    clearReplays: () => void
    requestReplay: (replay: RecordedReplay) => void
    consumePendingReplay: () => RecordedReplay | null
}

type PersistedBonusHunt = Omit<
    BonusHuntState,
    | 'pendingReplay'
    | 'setCollectMode'
    | 'addQueuedBonus'
    | 'removeQueuedBonus'
    | 'startOpeningHunt'
    | 'recordOpenedBonus'
    | 'recordMarathonOutcome'
    | 'advanceOpening'
    | 'clearHunt'
    | 'recordSessionSpin'
    | 'resetSessionTelemetry'
    | 'recordReplay'
    | 'clearReplays'
    | 'requestReplay'
    | 'consumePendingReplay'
>

const defaultBonusHunt: PersistedBonusHunt = {
    collectMode: false,
    huntTargetCostGc: 0,
    queuedBonuses: [],
    openingIndex: null,
    sessionSpins: 0,
    sessionWageredGc: 0,
    sessionReturnedGc: 0,
    sessionPoints: [],
    bestHit: null,
    replays: [],
}

let huntIdCounter = 0

function makeBonusId(prefix: string): string {
    // Bookkeeping identifier only — never used for game outcomes.
    return `${prefix}-${Date.now().toString(36)}-${String(huntIdCounter++).padStart(4, '0')}`
}

function finiteNonNegative(value: number): boolean {
    return Number.isFinite(value) && value >= 0
}

function finitePositive(value: number): boolean {
    return Number.isFinite(value) && value > 0
}

function roundCents(value: number): number {
    return Math.round(value * 100) / 100
}

function isValidStatus(value: unknown): value is QueuedBonusStatus {
    return value === 'queued' || value === 'opening' || value === 'opened'
}

function sumHuntCost(bonuses: readonly QueuedBonusEntry[]): number {
    return roundCents(
        bonuses.reduce(
            (sum, entry) => sum + (finiteNonNegative(entry.triggerCostGc) ? entry.triggerCostGc : 0),
            0,
        ),
    )
}

/**
 * Pure summary helper for a Multi-Slot Bonus Hunt queue.
 * - `queuedCount` counts all unopened bonuses (`queued` + `opening`) so `queuedCount + openedCount === totalCount`.
 * - `avgXNeeded` is `remainingCostGc / sum(unopened.stakeGc)`, or `0` once break-even is reached or no bonuses remain.
 * - `realizedRoiPct` is `((totalWonGc - totalCostGc) / totalCostGc) * 100` once at least one bonus is opened, or `0` before opening.
 */
export function computeHuntSummary(bonuses: readonly QueuedBonusEntry[]): HuntSummary {
    const totalCount = bonuses.length
    let openedCount = 0
    let queuedCount = 0
    let totalCostGc = 0
    let totalWonGc = 0
    let remainingStakeGc = 0

    for (const entry of bonuses) {
        const cost = finiteNonNegative(entry.triggerCostGc) ? entry.triggerCostGc : 0
        totalCostGc += cost

        if (entry.status === 'opened') {
            openedCount += 1
            totalWonGc += finiteNonNegative(Number(entry.winGc ?? 0)) ? Number(entry.winGc ?? 0) : 0
        } else {
            queuedCount += 1
            if (finitePositive(entry.stakeGc)) {
                remainingStakeGc += entry.stakeGc
            }
        }
    }

    totalCostGc = roundCents(totalCostGc)
    totalWonGc = roundCents(totalWonGc)
    const remainingCostGc = roundCents(Math.max(0, totalCostGc - totalWonGc))
    const avgXNeeded =
        remainingCostGc > 0 && remainingStakeGc > 0
            ? roundCents(remainingCostGc / remainingStakeGc)
            : 0
    const realizedRoiPct =
        totalCostGc > 0 && openedCount > 0
            ? roundCents(((totalWonGc - totalCostGc) / totalCostGc) * 100)
            : 0

    return {
        totalCount,
        queuedCount,
        openedCount,
        totalCostGc,
        totalWonGc,
        remainingCostGc,
        avgXNeeded,
        realizedRoiPct,
    }
}

/**
 * Pure Bonus Hunt 2.0 telemetry helper.
 * Accepts either a `QueuedBonusEntry[]` list or a hunt object containing `queuedBonuses`.
 * - `currentAvgMult`: stake-weighted realized average multiplier across opened bonuses.
 * - `breakEvenAvgMult`: exact needed average `×` across remaining unopened bonuses to break even
 *   on `totalCostGc`, `0` if already at/above break-even with unopened bonuses left, or `null` if no remaining bonuses.
 * - `projectedFinalGc`: projected final return assuming remaining bonuses hit `currentAvgMult` (or `70×` fallback).
 * - `bestBonus`: MVP opened bonus ranked by highest multiplier, breaking ties by highest virtual GC payout.
 */
export function computeHuntTelemetry(hunt: HuntTelemetryInput): HuntTelemetry {
    const bonuses: readonly QueuedBonusEntry[] = Array.isArray(hunt)
        ? hunt
        : hunt && typeof hunt === 'object' && 'queuedBonuses' in hunt && Array.isArray(hunt.queuedBonuses)
            ? hunt.queuedBonuses
            : []

    const totalCount = bonuses.length
    let openedCount = 0
    let remainingCount = 0
    let totalCostGc = 0
    let totalWonGc = 0
    let openedStakeSum = 0
    let remainingStakeSum = 0
    let bestBonus: QueuedBonusEntry | null = null

    for (const entry of bonuses) {
        const cost = finiteNonNegative(entry.triggerCostGc) ? entry.triggerCostGc : 0
        totalCostGc += cost

        if (entry.status === 'opened') {
            openedCount += 1
            const winGc =
                typeof entry.winGc === 'number' && finiteNonNegative(entry.winGc)
                    ? roundCents(entry.winGc)
                    : 0
            totalWonGc += winGc

            const stakeGc = finitePositive(entry.stakeGc) ? entry.stakeGc : 0
            openedStakeSum += stakeGc

            const entryMult =
                typeof entry.multiplier === 'number' && finiteNonNegative(entry.multiplier)
                    ? roundCents(entry.multiplier)
                    : stakeGc > 0
                        ? roundCents(winGc / stakeGc)
                        : 0

            if (
                (winGc > 0 || entryMult > 0) &&
                (bestBonus === null ||
                    entryMult > (bestBonus.multiplier ?? 0) ||
                    (entryMult === (bestBonus.multiplier ?? 0) && winGc > (bestBonus.winGc ?? 0)))
            ) {
                bestBonus = {
                    ...entry,
                    winGc,
                    multiplier: entryMult,
                }
            }
        } else {
            remainingCount += 1
            if (finitePositive(entry.stakeGc)) {
                remainingStakeSum += entry.stakeGc
            }
        }
    }

    totalCostGc = roundCents(totalCostGc)
    totalWonGc = roundCents(totalWonGc)
    openedStakeSum = roundCents(openedStakeSum)
    remainingStakeSum = roundCents(remainingStakeSum)

    const netProfitGc = roundCents(totalWonGc - totalCostGc)
    const roiPct =
        totalCostGc > 0 && openedCount > 0
            ? roundCents(((totalWonGc - totalCostGc) / totalCostGc) * 100)
            : 0
    const currentAvgMult =
        openedCount > 0 && openedStakeSum > 0
            ? roundCents(totalWonGc / openedStakeSum)
            : 0

    const deficitGc = roundCents(Math.max(0, totalCostGc - totalWonGc))
    const breakEvenAvgMult: number | null =
        remainingCount === 0 || remainingStakeSum <= 0
            ? null
            : deficitGc <= 0
                ? 0
                : roundCents(deficitGc / remainingStakeSum)

    const projectionMult =
        openedCount > 0 && currentAvgMult > 0 ? currentAvgMult : DEFAULT_PROJECTION_MULT
    const projectedFinalGc = roundCents(totalWonGc + remainingStakeSum * projectionMult)

    return {
        totalCount,
        totalCostGc,
        totalWonGc,
        netProfitGc,
        roiPct,
        openedCount,
        remainingCount,
        remainingStakeSum,
        currentAvgMult,
        breakEvenAvgMult,
        projectedFinalGc,
        bestBonus,
    }
}

function sanitizeQueuedBonuses(raw: unknown): QueuedBonusEntry[] {
    if (!Array.isArray(raw)) return []
    const out: QueuedBonusEntry[] = []
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue
        const rec = item as Partial<QueuedBonusEntry>
        if (typeof rec.id !== 'string' || !rec.id.trim()) continue
        if (typeof rec.slotId !== 'string' || !rec.slotId.trim()) continue
        const stakeGc = Number(rec.stakeGc)
        const freeSpins = Number(rec.freeSpins)
        if (!finitePositive(stakeGc) || !finitePositive(freeSpins)) continue
        const globalMultiplier = finitePositive(Number(rec.globalMultiplier))
            ? roundCents(Number(rec.globalMultiplier))
            : 1
        const triggerCostGc = finiteNonNegative(Number(rec.triggerCostGc))
            ? roundCents(Number(rec.triggerCostGc))
            : roundCents(stakeGc * 100)
        const collectedAt = finiteNonNegative(Number(rec.collectedAt))
            ? Number(rec.collectedAt)
            : Date.now()
        const status: QueuedBonusStatus = isValidStatus(rec.status) ? rec.status : 'queued'
        const entry: QueuedBonusEntry = {
            id: rec.id,
            slotId: rec.slotId,
            slotTitle: typeof rec.slotTitle === 'string' && rec.slotTitle.trim() ? rec.slotTitle : rec.slotId,
            stakeGc: roundCents(stakeGc),
            freeSpins: Math.floor(freeSpins),
            globalMultiplier,
            triggerCostGc,
            collectedAt,
            status,
        }
        if (status === 'opened' && finiteNonNegative(Number(rec.winGc))) {
            const winGc = roundCents(Number(rec.winGc))
            entry.winGc = winGc
            entry.multiplier = finiteNonNegative(Number(rec.multiplier))
                ? roundCents(Number(rec.multiplier))
                : roundCents(winGc / entry.stakeGc)
            if (finitePositive(Number(rec.spinsPlayed))) {
                entry.spinsPlayed = Math.floor(Number(rec.spinsPlayed))
            }
        }
        out.push(entry)
    }
    return out
}

function sanitizeSessionPoints(raw: unknown): SessionSpinPoint[] {
    if (!Array.isArray(raw)) return []
    const out: SessionSpinPoint[] = []
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue
        const rec = item as Partial<SessionSpinPoint>
        if (typeof rec.slotId !== 'string' || !rec.slotId.trim()) continue
        const spin = Number(rec.spin)
        const netGc = Number(rec.netGc)
        const stakeGc = Number(rec.stakeGc)
        const winGc = Number(rec.winGc)
        const mult = Number(rec.mult)
        if (
            !finitePositive(spin) ||
            !Number.isFinite(netGc) ||
            !finiteNonNegative(stakeGc) ||
            !finiteNonNegative(winGc) ||
            !finiteNonNegative(mult)
        ) {
            continue
        }
        out.push({
            spin: Math.floor(spin),
            netGc: roundCents(netGc),
            stakeGc: roundCents(stakeGc),
            winGc: roundCents(winGc),
            mult: roundCents(mult),
            slotId: rec.slotId,
        })
    }
    return out.slice(-MAX_SESSION_SPIN_POINTS)
}

function sanitizeBestHit(raw: unknown): BestHitRecord | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const rec = raw as Partial<BestHitRecord>
    if (typeof rec.slotId !== 'string' || !rec.slotId.trim()) return null
    const stakeGc = Number(rec.stakeGc)
    const winGc = Number(rec.winGc)
    const multiplier = Number(rec.multiplier)
    const timestamp = Number(rec.timestamp)
    if (
        !finiteNonNegative(stakeGc) ||
        !finitePositive(winGc) ||
        !finiteNonNegative(multiplier) ||
        !finiteNonNegative(timestamp)
    ) {
        return null
    }
    return {
        slotId: rec.slotId,
        slotTitle: typeof rec.slotTitle === 'string' && rec.slotTitle.trim() ? rec.slotTitle : rec.slotId,
        stakeGc: roundCents(stakeGc),
        winGc: roundCents(winGc),
        multiplier: roundCents(multiplier),
        timestamp,
    }
}

function sanitizeReplaySnapshot(raw: unknown): ReplaySnapshot | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
    const rec = raw as Partial<ReplaySnapshot>
    if (!Array.isArray(rec.grid) || rec.grid.length === 0) return undefined
    const grid: string[][] = []
    for (const col of rec.grid) {
        if (!Array.isArray(col) || !col.every((cell) => typeof cell === 'string')) return undefined
        grid.push([...col])
    }
    const reelHeights =
        Array.isArray(rec.reelHeights) && rec.reelHeights.every((h) => finitePositive(Number(h)))
            ? rec.reelHeights.map((h) => Math.floor(Number(h)))
            : grid.map((col) => col.length)
    const effectiveMultiplier = finitePositive(Number(rec.effectiveMultiplier))
        ? roundCents(Number(rec.effectiveMultiplier))
        : 1
    const snap: ReplaySnapshot = {
        grid,
        reelHeights,
        effectiveMultiplier,
    }
    if (finitePositive(Number(rec.waysToWin))) snap.waysToWin = Math.floor(Number(rec.waysToWin))
    if (finiteNonNegative(Number(rec.freeSpinsAwarded))) snap.freeSpinsAwarded = Math.floor(Number(rec.freeSpinsAwarded))
    if (finitePositive(Number(rec.bonusWheelMultiplier))) snap.bonusWheelMultiplier = roundCents(Number(rec.bonusWheelMultiplier))
    if (Array.isArray(rec.topTrackerRow) && rec.topTrackerRow.every((s) => typeof s === 'string')) {
        snap.topTrackerRow = [...rec.topTrackerRow]
    }
    if (Array.isArray(rec.syncedReels) && rec.syncedReels.every((c) => finiteNonNegative(Number(c)))) {
        snap.syncedReels = rec.syncedReels.map((c) => Math.floor(Number(c)))
    }
    return snap
}

function sanitizeReplays(raw: unknown): RecordedReplay[] {
    if (!Array.isArray(raw)) return []
    const out: RecordedReplay[] = []
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue
        const rec = item as Partial<RecordedReplay>
        if (typeof rec.id !== 'string' || !rec.id.trim()) continue
        if (typeof rec.slotId !== 'string' || !rec.slotId.trim()) continue
        if (typeof rec.seed !== 'string' || !rec.seed.trim()) continue
        const stakeGc = Number(rec.stakeGc)
        const totalMult = Number(rec.totalMult)
        const totalWinGc = Number(rec.totalWinGc)
        const timestamp = Number(rec.timestamp)
        if (
            !finitePositive(stakeGc) ||
            !finitePositive(totalMult) ||
            !finitePositive(totalWinGc) ||
            !finiteNonNegative(timestamp)
        ) {
            continue
        }
        const entry: RecordedReplay = {
            id: rec.id.trim(),
            slotId: rec.slotId.trim(),
            slotTitle:
                typeof rec.slotTitle === 'string' && rec.slotTitle.trim()
                    ? rec.slotTitle.trim()
                    : rec.slotId.trim(),
            seed: rec.seed.trim(),
            stakeGc: roundCents(stakeGc),
            totalMult: roundCents(totalMult),
            totalWinGc: roundCents(totalWinGc),
            timestamp,
        }
        if (typeof rec.bonusMode === 'string' && rec.bonusMode.trim()) {
            entry.bonusMode = rec.bonusMode.trim()
        }
        const snapshot = sanitizeReplaySnapshot(rec.snapshot)
        if (snapshot) entry.snapshot = snapshot
        out.push(entry)
        if (out.length >= MAX_RECORDED_REPLAYS) break
    }
    return out
}

function loadBonusHuntState(): PersistedBonusHunt {
    const stored = readStorage<Partial<PersistedBonusHunt> | null>(BONUS_HUNT_STORAGE_KEY, null)
    if (!stored || typeof stored !== 'object') {
        return { ...defaultBonusHunt }
    }

    const queuedBonuses = sanitizeQueuedBonuses(stored.queuedBonuses)
    const rawOpeningIndex = stored.openingIndex
    const openingIndex =
        typeof rawOpeningIndex === 'number' &&
        Number.isInteger(rawOpeningIndex) &&
        rawOpeningIndex >= 0 &&
        rawOpeningIndex < queuedBonuses.length
            ? rawOpeningIndex
            : null
    const huntTargetCostGc = finiteNonNegative(Number(stored.huntTargetCostGc))
        ? roundCents(Number(stored.huntTargetCostGc))
        : sumHuntCost(queuedBonuses)

    return {
        collectMode: typeof stored.collectMode === 'boolean' ? stored.collectMode : false,
        huntTargetCostGc,
        queuedBonuses,
        openingIndex,
        sessionSpins: finiteNonNegative(Number(stored.sessionSpins)) ? Math.floor(Number(stored.sessionSpins)) : 0,
        sessionWageredGc: finiteNonNegative(Number(stored.sessionWageredGc))
            ? roundCents(Number(stored.sessionWageredGc))
            : 0,
        sessionReturnedGc: finiteNonNegative(Number(stored.sessionReturnedGc))
            ? roundCents(Number(stored.sessionReturnedGc))
            : 0,
        sessionPoints: sanitizeSessionPoints(stored.sessionPoints),
        bestHit: sanitizeBestHit(stored.bestHit),
        replays: sanitizeReplays(stored.replays),
    }
}

const initialBonusHunt = loadBonusHuntState()

export const bonusHuntStore = create<BonusHuntState>((set, get) => ({
    ...initialBonusHunt,
    pendingReplay: null,

    setCollectMode(enabled) {
        set({ collectMode: Boolean(enabled) })
    },

    addQueuedBonus(input) {
        if (!input || typeof input.slotId !== 'string' || !input.slotId.trim()) return null
        if (!finitePositive(input.stakeGc) || !finitePositive(input.freeSpins)) return null

        const stakeGc = roundCents(input.stakeGc)
        const freeSpins = Math.floor(input.freeSpins)
        const globalMultiplier =
            typeof input.globalMultiplier === 'number' && finitePositive(input.globalMultiplier)
                ? roundCents(input.globalMultiplier)
                : 1
        const triggerCostGc =
            typeof input.triggerCostGc === 'number' && finiteNonNegative(input.triggerCostGc)
                ? roundCents(input.triggerCostGc)
                : roundCents(stakeGc * 100)
        const collectedAt =
            typeof input.collectedAt === 'number' && finiteNonNegative(input.collectedAt)
                ? input.collectedAt
                : Date.now()
        const id =
            typeof input.id === 'string' && input.id.trim()
                ? input.id.trim()
                : makeBonusId('hunt')

        const entry: QueuedBonusEntry = {
            id,
            slotId: input.slotId.trim(),
            slotTitle:
                typeof input.slotTitle === 'string' && input.slotTitle.trim()
                    ? input.slotTitle.trim()
                    : input.slotId.trim(),
            stakeGc,
            freeSpins,
            globalMultiplier,
            triggerCostGc,
            collectedAt,
            status: 'queued',
        }

        const state = get()
        const nextBonuses = [...state.queuedBonuses, entry]
        set({
            queuedBonuses: nextBonuses,
            huntTargetCostGc: sumHuntCost(nextBonuses),
        })
        return entry
    },

    removeQueuedBonus(id) {
        if (!id) return false
        const state = get()
        const idx = state.queuedBonuses.findIndex((entry) => entry.id === id)
        if (idx === -1) return false

        const nextBonuses = state.queuedBonuses.filter((entry) => entry.id !== id)
        let nextOpeningIndex = state.openingIndex
        if (nextBonuses.length === 0) {
            nextOpeningIndex = null
        } else if (nextOpeningIndex !== null) {
            if (idx < nextOpeningIndex) {
                nextOpeningIndex -= 1
            } else if (idx === nextOpeningIndex) {
                const nextUnopened = nextBonuses.findIndex((entry) => entry.status !== 'opened')
                nextOpeningIndex = nextUnopened >= 0 ? nextUnopened : null
            }
        }

        set({
            queuedBonuses: nextBonuses,
            openingIndex: nextOpeningIndex,
            huntTargetCostGc: sumHuntCost(nextBonuses),
        })
        return true
    },

    startOpeningHunt() {
        const state = get()
        const firstIdx = state.queuedBonuses.findIndex((entry) => entry.status !== 'opened')
        if (firstIdx === -1) {
            set({ openingIndex: null })
            return null
        }

        const nextBonuses = state.queuedBonuses.map((entry, idx) => {
            if (idx === firstIdx) {
                return { ...entry, status: 'opening' as const }
            }
            if (entry.status === 'opening') {
                return { ...entry, status: 'queued' as const }
            }
            return entry
        })

        set({
            collectMode: false,
            queuedBonuses: nextBonuses,
            openingIndex: firstIdx,
        })
        return nextBonuses[firstIdx]
    },

    recordOpenedBonus(id, winGc) {
        if (!id || !finiteNonNegative(winGc)) return null
        const state = get()
        const idx = state.queuedBonuses.findIndex((entry) => entry.id === id)
        if (idx === -1) return null

        const roundedWin = roundCents(winGc)
        const target = state.queuedBonuses[idx]
        const multiplier = finitePositive(target.stakeGc)
            ? roundCents(roundedWin / target.stakeGc)
            : 0

        const updated: QueuedBonusEntry = {
            ...target,
            status: 'opened',
            winGc: roundedWin,
            multiplier,
        }

        const nextBonuses = state.queuedBonuses.map((entry, i) => (i === idx ? updated : entry))
        set({ queuedBonuses: nextBonuses })
        return updated
    },

    recordMarathonOutcome(huntId, entryId, wonGc, multiplier, spinsPlayed) {
        void huntId
        if (!entryId || !finiteNonNegative(wonGc)) return null
        const state = get()
        const idx = state.queuedBonuses.findIndex((entry) => entry.id === entryId)
        if (idx === -1) return null

        const target = state.queuedBonuses[idx]
        if (target.status === 'opened') return null

        const roundedWin = roundCents(wonGc)
        const resolvedMult =
            typeof multiplier === 'number' && finiteNonNegative(multiplier)
                ? roundCents(multiplier)
                : finitePositive(target.stakeGc)
                    ? roundCents(roundedWin / target.stakeGc)
                    : 0
        const resolvedSpins =
            typeof spinsPlayed === 'number' && finiteNonNegative(spinsPlayed)
                ? Math.floor(spinsPlayed)
                : target.freeSpins

        const updated: QueuedBonusEntry = {
            ...target,
            status: 'opened',
            winGc: roundedWin,
            multiplier: resolvedMult,
            spinsPlayed: resolvedSpins,
        }

        const nextBonuses = state.queuedBonuses.map((entry, i) => (i === idx ? updated : entry))
        const nextUnopenedIdx = nextBonuses.findIndex((entry) => entry.status !== 'opened')
        const nextOpeningIndex =
            nextUnopenedIdx === -1
                ? null
                : state.openingIndex === idx
                    ? nextUnopenedIdx
                    : state.openingIndex

        set({
            collectMode: false,
            queuedBonuses: nextBonuses,
            openingIndex: nextOpeningIndex,
        })

        return computeHuntTelemetry(nextBonuses)
    },

    advanceOpening() {
        const state = get()
        const startFrom = state.openingIndex !== null ? state.openingIndex + 1 : 0
        let nextIdx = state.queuedBonuses.findIndex(
            (entry, idx) => idx >= startFrom && entry.status === 'queued',
        )
        if (nextIdx === -1) {
            nextIdx = state.queuedBonuses.findIndex((entry) => entry.status === 'queued')
        }
        if (nextIdx === -1) {
            set({ openingIndex: null })
            return null
        }

        const nextBonuses = state.queuedBonuses.map((entry, idx) => {
            if (idx === nextIdx) {
                return { ...entry, status: 'opening' as const }
            }
            return entry
        })

        set({
            queuedBonuses: nextBonuses,
            openingIndex: nextIdx,
        })
        return nextBonuses[nextIdx]
    },

    clearHunt() {
        set({
            collectMode: false,
            huntTargetCostGc: 0,
            queuedBonuses: [],
            openingIndex: null,
        })
    },

    recordSessionSpin(input) {
        if (!input || typeof input.slotId !== 'string' || !input.slotId.trim()) return
        if (!finiteNonNegative(input.stakeGc) || !finiteNonNegative(input.winGc)) return

        const state = get()
        const stakeGc = roundCents(input.stakeGc)
        const winGc = roundCents(input.winGc)
        const nextSpins = state.sessionSpins + 1
        const nextWagered = roundCents(state.sessionWageredGc + stakeGc)
        const nextReturned = roundCents(state.sessionReturnedGc + winGc)
        const netGc = roundCents(nextReturned - nextWagered)
        const mult = stakeGc > 0 ? roundCents(winGc / stakeGc) : 0
        const slotId = input.slotId.trim()
        const slotTitle =
            typeof input.slotTitle === 'string' && input.slotTitle.trim()
                ? input.slotTitle.trim()
                : slotId

        const point: SessionSpinPoint = {
            spin: nextSpins,
            netGc,
            stakeGc,
            winGc,
            mult,
            slotId,
        }

        let nextBestHit = state.bestHit
        if (
            winGc > 0 &&
            (nextBestHit === null ||
                winGc > nextBestHit.winGc ||
                (winGc === nextBestHit.winGc && mult > nextBestHit.multiplier))
        ) {
            nextBestHit = {
                slotId,
                slotTitle,
                stakeGc,
                winGc,
                multiplier: mult,
                timestamp:
                    typeof input.timestamp === 'number' && finiteNonNegative(input.timestamp)
                        ? input.timestamp
                        : Date.now(),
            }
        }

        set({
            sessionSpins: nextSpins,
            sessionWageredGc: nextWagered,
            sessionReturnedGc: nextReturned,
            sessionPoints: [...state.sessionPoints, point].slice(-MAX_SESSION_SPIN_POINTS),
            bestHit: nextBestHit,
        })
    },

    resetSessionTelemetry() {
        set({
            sessionSpins: 0,
            sessionWageredGc: 0,
            sessionReturnedGc: 0,
            sessionPoints: [],
            bestHit: null,
        })
    },

    recordReplay(input) {
        if (!input || typeof input.slotId !== 'string' || !input.slotId.trim()) return null
        if (typeof input.seed !== 'string' || !input.seed.trim()) return null
        if (!finitePositive(input.stakeGc) || !finitePositive(input.totalMult) || !finitePositive(input.totalWinGc)) {
            return null
        }

        const id =
            typeof input.id === 'string' && input.id.trim()
                ? input.id.trim()
                : makeBonusId('replay')
        const timestamp =
            typeof input.timestamp === 'number' && finiteNonNegative(input.timestamp)
                ? input.timestamp
                : Date.now()
        const entry: RecordedReplay = {
            id,
            slotId: input.slotId.trim(),
            slotTitle:
                typeof input.slotTitle === 'string' && input.slotTitle.trim()
                    ? input.slotTitle.trim()
                    : input.slotId.trim(),
            seed: input.seed.trim(),
            stakeGc: roundCents(input.stakeGc),
            totalMult: roundCents(input.totalMult),
            totalWinGc: roundCents(input.totalWinGc),
            timestamp,
        }
        if (typeof input.bonusMode === 'string' && input.bonusMode.trim()) {
            entry.bonusMode = input.bonusMode.trim()
        }
        const snap = sanitizeReplaySnapshot(input.snapshot)
        if (snap) entry.snapshot = snap

        const state = get()
        const nextReplays = [entry, ...state.replays.filter((r) => r.id !== entry.id)].slice(0, MAX_RECORDED_REPLAYS)
        set({ replays: nextReplays })
        return entry
    },

    clearReplays() {
        set({ replays: [], pendingReplay: null })
    },

    requestReplay(replay) {
        if (!replay || typeof replay.slotId !== 'string' || !replay.slotId.trim()) return
        set({ pendingReplay: replay })
    },

    consumePendingReplay() {
        const current = get().pendingReplay
        if (!current) return null
        set({ pendingReplay: null })
        return current
    },
}))

bonusHuntStore.subscribe((state) => {
    const {
        pendingReplay: _pendingReplay,
        setCollectMode: _setCollectMode,
        addQueuedBonus: _addQueuedBonus,
        removeQueuedBonus: _removeQueuedBonus,
        startOpeningHunt: _startOpeningHunt,
        recordOpenedBonus: _recordOpenedBonus,
        recordMarathonOutcome: _recordMarathonOutcome,
        advanceOpening: _advanceOpening,
        clearHunt: _clearHunt,
        recordSessionSpin: _recordSessionSpin,
        resetSessionTelemetry: _resetSessionTelemetry,
        recordReplay: _recordReplay,
        clearReplays: _clearReplays,
        requestReplay: _requestReplay,
        consumePendingReplay: _consumePendingReplay,
        ...persisted
    } = state
    void _pendingReplay
    void _setCollectMode
    void _addQueuedBonus
    void _removeQueuedBonus
    void _startOpeningHunt
    void _recordOpenedBonus
    void _recordMarathonOutcome
    void _advanceOpening
    void _clearHunt
    void _recordSessionSpin
    void _resetSessionTelemetry
    void _recordReplay
    void _clearReplays
    void _requestReplay
    void _consumePendingReplay
    writeStorage(BONUS_HUNT_STORAGE_KEY, persisted)
})

export const useBonusHuntStore = bonusHuntStore
