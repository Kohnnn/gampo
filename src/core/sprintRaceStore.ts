import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { verifyRoll } from './rng'
import { progressionStore } from './progressionStore'
import { walletStore } from './walletStore'

export const SPRINT_RACE_STORAGE_KEY = 'gampo_v2_sprint_race'
export const RACE_DURATION_MS = 10 * 60 * 1000

export const SPRINT_RIVAL_NAMES = [
    'Lyra',
    'Orion',
    'Vesper',
    'Atlas',
    'Nova',
    'Sable',
    'Kael',
    'Nyx',
    'Cyrus',
    'Mina',
    'Riven',
    'Juno',
] as const

export interface SprintPodiumRewardDef {
    rank: 1 | 2 | 3
    prizeGc: number
    xp: number
    label: string
}

export const SPRINT_PODIUM_REWARDS: readonly SprintPodiumRewardDef[] = [
    { rank: 1, prizeGc: 25_000, xp: 600, label: '1st Place · Sprint Champion' },
    { rank: 2, prizeGc: 12_000, xp: 350, label: '2nd Place · Silver Podium' },
    { rank: 3, prizeGc: 6_000, xp: 200, label: '3rd Place · Bronze Podium' },
] as const

const RIVAL_TIER_BASES = [
    450, 900, 1_500, 2_300, 3_400, 4_800, 6_500, 8_500, 11_000, 14_000, 17_500, 22_000,
] as const

const MAX_CLAIMED_PODIUM_IDS = 50

export interface SprintOvertakeEvent {
    id: number
    rivalName: string
    newRank: number
    timestamp: number
}

export interface SprintFinishedPodium {
    raceId: string
    rank: 1 | 2 | 3
    score: number
    prizeGc: number
    xp: number
    endedAt: number
    claimed: boolean
}

export interface SprintLeaderboardEntry {
    id: string
    name: string
    isPlayer: boolean
    score: number
    rank: number
    prizeGc: number
    xp: number
}

export interface SprintPodiumClaimResult {
    ok: boolean
    raceId: string | null
    rank: number | null
    prizeGc: number
    xp: number
    reason?: string
}

export interface SprintRacePersistedState {
    raceId: string
    startedAt: number
    endsAt: number
    playerScore: number
    playerWagered: number
    playerWins: number
    previousRank: number
    claimedPodiumRaceIds: string[]
    lastOvertakeEvent: SprintOvertakeEvent | null
    recentFinishedPodium: SprintFinishedPodium | null
}

export interface SprintRaceState extends SprintRacePersistedState {
    recordRaceActivity: (wagerGc: number, returnGc: number, now?: number) => void
    claimPodiumReward: () => SprintPodiumClaimResult
    dismissOvertakeEvent: () => void
    startNextRace: (now?: number) => void
    resetSprintRace: (now?: number) => void
}

let overtakeCounter = 1

function clamp01(value: number): number {
    if (!Number.isFinite(value)) return 0
    return Math.min(1, Math.max(0, value))
}

function makeRaceId(startedAt: number): string {
    const slot = Math.floor(Math.max(0, startedAt) / RACE_DURATION_MS)
    return `sprint-${slot}-${startedAt.toString(36)}`
}

function getPodiumRewardForRank(rank: number): SprintPodiumRewardDef | null {
    if (rank === 1) return SPRINT_PODIUM_REWARDS[0]
    if (rank === 2) return SPRINT_PODIUM_REWARDS[1]
    if (rank === 3) return SPRINT_PODIUM_REWARDS[2]
    return null
}

function buildRivalTierPermutation(raceId: string): number[] {
    const indices = SPRINT_RIVAL_NAMES.map((_, idx) => idx)
    for (let i = indices.length - 1; i > 0; i -= 1) {
        const roll = verifyRoll('gampo-sprint-perm-v1', raceId, i, 'perm')
        const swap = Math.min(i, Math.floor(roll * (i + 1)))
        const tmp = indices[i]
        indices[i] = indices[swap]
        indices[swap] = tmp
    }
    return indices
}

export function computeRivalScore(
    raceId: string,
    rivalIndex: number,
    elapsedFraction: number,
    tierPermutation?: readonly number[],
): number {
    const safeIdx = Math.max(0, Math.min(SPRINT_RIVAL_NAMES.length - 1, Math.floor(rivalIndex)))
    const frac = clamp01(elapsedFraction)
    const perm = tierPermutation ?? buildRivalTierPermutation(raceId)
    const tierSlot = perm[safeIdx] ?? safeIdx
    const baseCap = RIVAL_TIER_BASES[tierSlot] ?? RIVAL_TIER_BASES[0]

    const variance = 0.8 + verifyRoll('gampo-sprint-rival-v1', raceId, safeIdx, 'var') * 0.45
    const exponent = 0.72 + verifyRoll('gampo-sprint-rival-v1', raceId, safeIdx, 'exp') * 0.56
    const openingPace = 15 + Math.round(verifyRoll('gampo-sprint-rival-v1', raceId, safeIdx, 'open') * 65)

    const earlyContribution = openingPace * Math.min(1, frac * 6 + 0.15)
    const mainClimb = baseCap * variance * Math.pow(frac, exponent)
    return Math.max(0, Math.round(earlyContribution + mainClimb))
}

export function getLeaderboard(
    state: Pick<SprintRacePersistedState, 'raceId' | 'startedAt' | 'endsAt' | 'playerScore'>,
    now: number = Date.now(),
): SprintLeaderboardEntry[] {
    const duration = Math.max(1, state.endsAt - state.startedAt)
    const elapsedFraction = clamp01((now - state.startedAt) / duration)
    const permutation = buildRivalTierPermutation(state.raceId)

    const raw: Array<{ id: string; name: string; isPlayer: boolean; score: number; order: number }> = []
    for (let i = 0; i < SPRINT_RIVAL_NAMES.length; i += 1) {
        raw.push({
            id: `rival-${i}`,
            name: SPRINT_RIVAL_NAMES[i],
            isPlayer: false,
            score: computeRivalScore(state.raceId, i, elapsedFraction, permutation),
            order: i + 1,
        })
    }

    raw.push({
        id: 'player',
        name: 'You',
        isPlayer: true,
        score: Math.max(0, Math.round(Number.isFinite(state.playerScore) ? state.playerScore : 0)),
        order: 0,
    })

    raw.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score
        if (a.isPlayer !== b.isPlayer) return a.isPlayer ? -1 : 1
        return a.order - b.order
    })

    return raw.map((entry, idx) => {
        const rank = idx + 1
        const podium = getPodiumRewardForRank(rank)
        return {
            id: entry.id,
            name: entry.name,
            isPlayer: entry.isPlayer,
            score: entry.score,
            rank,
            prizeGc: podium?.prizeGc ?? 0,
            xp: podium?.xp ?? 0,
        }
    })
}

function createFreshRaceState(
    now: number,
    claimedPodiumRaceIds: string[] = [],
    recentFinishedPodium: SprintFinishedPodium | null = null,
): SprintRacePersistedState {
    const safeNow = Number.isFinite(now) ? Math.floor(now) : Date.now()
    const startedAt = safeNow
    const endsAt = startedAt + RACE_DURATION_MS
    return {
        raceId: makeRaceId(startedAt),
        startedAt,
        endsAt,
        playerScore: 0,
        playerWagered: 0,
        playerWins: 0,
        previousRank: SPRINT_RIVAL_NAMES.length + 1,
        claimedPodiumRaceIds: claimedPodiumRaceIds.slice(-MAX_CLAIMED_PODIUM_IDS),
        lastOvertakeEvent: null,
        recentFinishedPodium,
    }
}

function evaluateFinishedPodium(
    state: SprintRacePersistedState,
    endedAt: number,
): SprintFinishedPodium | null {
    if (state.playerScore <= 0) return state.recentFinishedPodium
    if (state.claimedPodiumRaceIds.includes(state.raceId)) return state.recentFinishedPodium

    const finalBoard = getLeaderboard(state, Math.min(endedAt, state.endsAt))
    const playerRow = finalBoard.find((entry) => entry.isPlayer)
    if (!playerRow || playerRow.rank > 3) return state.recentFinishedPodium

    const podiumDef = getPodiumRewardForRank(playerRow.rank)
    if (!podiumDef) return state.recentFinishedPodium

    return {
        raceId: state.raceId,
        rank: podiumDef.rank,
        score: playerRow.score,
        prizeGc: podiumDef.prizeGc,
        xp: podiumDef.xp,
        endedAt: state.endsAt,
        claimed: false,
    }
}

function sanitizeOvertakeEvent(raw: unknown): SprintOvertakeEvent | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const rec = raw as Partial<SprintOvertakeEvent>
    if (
        !Number.isFinite(Number(rec.id))
        || typeof rec.rivalName !== 'string'
        || !rec.rivalName.trim()
        || !Number.isFinite(Number(rec.newRank))
        || !Number.isFinite(Number(rec.timestamp))
    ) {
        return null
    }
    return {
        id: Math.floor(Number(rec.id)),
        rivalName: rec.rivalName.trim(),
        newRank: Math.max(1, Math.min(SPRINT_RIVAL_NAMES.length + 1, Math.floor(Number(rec.newRank)))),
        timestamp: Number(rec.timestamp),
    }
}

function sanitizeFinishedPodium(raw: unknown): SprintFinishedPodium | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const rec = raw as Partial<SprintFinishedPodium>
    const rank = Number(rec.rank)
    if (typeof rec.raceId !== 'string' || !rec.raceId.trim()) return null
    if (rank !== 1 && rank !== 2 && rank !== 3) return null
    const def = getPodiumRewardForRank(rank)
    if (!def) return null
    return {
        raceId: rec.raceId.trim(),
        rank,
        score: Number.isFinite(Number(rec.score)) ? Math.max(0, Math.round(Number(rec.score))) : 0,
        prizeGc: Number.isFinite(Number(rec.prizeGc)) ? Math.max(0, Number(rec.prizeGc)) : def.prizeGc,
        xp: Number.isFinite(Number(rec.xp)) ? Math.max(0, Math.round(Number(rec.xp))) : def.xp,
        endedAt: Number.isFinite(Number(rec.endedAt)) ? Number(rec.endedAt) : Date.now(),
        claimed: Boolean(rec.claimed),
    }
}

function loadSprintRace(): SprintRacePersistedState {
    const now = Date.now()
    const stored = readStorage<Partial<SprintRacePersistedState> | null>(
        SPRINT_RACE_STORAGE_KEY,
        null,
    )
    if (!stored || typeof stored !== 'object' || typeof stored.raceId !== 'string' || !stored.raceId.trim()) {
        return createFreshRaceState(now)
    }

    const startedAt = Number.isFinite(Number(stored.startedAt)) ? Number(stored.startedAt) : now
    const endsAt = Number.isFinite(Number(stored.endsAt)) && Number(stored.endsAt) > startedAt
        ? Number(stored.endsAt)
        : startedAt + RACE_DURATION_MS

    const claimedPodiumRaceIds = Array.isArray(stored.claimedPodiumRaceIds)
        ? stored.claimedPodiumRaceIds
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .slice(-MAX_CLAIMED_PODIUM_IDS)
        : []

    const loaded: SprintRacePersistedState = {
        raceId: stored.raceId.trim(),
        startedAt,
        endsAt,
        playerScore: Number.isFinite(Number(stored.playerScore)) ? Math.max(0, Math.round(Number(stored.playerScore))) : 0,
        playerWagered: Number.isFinite(Number(stored.playerWagered)) ? Math.max(0, Number(stored.playerWagered)) : 0,
        playerWins: Number.isFinite(Number(stored.playerWins)) ? Math.max(0, Math.floor(Number(stored.playerWins))) : 0,
        previousRank: Number.isFinite(Number(stored.previousRank))
            ? Math.max(1, Math.min(SPRINT_RIVAL_NAMES.length + 1, Math.floor(Number(stored.previousRank))))
            : SPRINT_RIVAL_NAMES.length + 1,
        claimedPodiumRaceIds,
        lastOvertakeEvent: sanitizeOvertakeEvent(stored.lastOvertakeEvent),
        recentFinishedPodium: sanitizeFinishedPodium(stored.recentFinishedPodium),
    }

    if (now >= loaded.endsAt) {
        const finished = evaluateFinishedPodium(loaded, now)
        return createFreshRaceState(now, loaded.claimedPodiumRaceIds, finished)
    }
    return loaded
}

function extractPersisted(state: SprintRaceState): SprintRacePersistedState {
    return {
        raceId: state.raceId,
        startedAt: state.startedAt,
        endsAt: state.endsAt,
        playerScore: state.playerScore,
        playerWagered: state.playerWagered,
        playerWins: state.playerWins,
        previousRank: state.previousRank,
        claimedPodiumRaceIds: state.claimedPodiumRaceIds,
        lastOvertakeEvent: state.lastOvertakeEvent,
        recentFinishedPodium: state.recentFinishedPodium,
    }
}

const initialRace = loadSprintRace()

export const sprintRaceStore = create<SprintRaceState>((set, get) => ({
    ...initialRace,

    recordRaceActivity(wagerGc, returnGc, now = Date.now()) {
        const safeWager = Number.isFinite(wagerGc) && wagerGc > 0 ? wagerGc : 0
        const safeReturn = Number.isFinite(returnGc) && returnGc > 0 ? returnGc : 0
        const safeNow = Number.isFinite(now) ? Math.floor(now) : Date.now()

        let current = extractPersisted(get())
        if (safeNow >= current.endsAt) {
            const finished = evaluateFinishedPodium(current, safeNow)
            current = createFreshRaceState(safeNow, current.claimedPodiumRaceIds, finished)
        }

        const pointsDelta = Math.round(safeWager + Math.max(0, safeReturn - safeWager) * 0.5)
        if (pointsDelta <= 0 && safeWager <= 0 && safeReturn <= 0) {
            set(current)
            return
        }

        const boardBefore = getLeaderboard(current, safeNow)
        const playerBefore = boardBefore.find((entry) => entry.isPlayer)
        const rankBefore = playerBefore?.rank ?? current.previousRank

        const nextScore = current.playerScore + Math.max(0, pointsDelta)
        const nextWagered = Math.round((current.playerWagered + safeWager) * 100) / 100
        const isWin = safeReturn > safeWager || (safeWager === 0 && safeReturn > 0)
        const nextWins = current.playerWins + (isWin ? 1 : 0)

        const updatedSnapshot: SprintRacePersistedState = {
            ...current,
            playerScore: nextScore,
            playerWagered: nextWagered,
            playerWins: nextWins,
        }

        const boardAfter = getLeaderboard(updatedSnapshot, safeNow)
        const playerAfter = boardAfter.find((entry) => entry.isPlayer)
        const rankAfter = playerAfter?.rank ?? rankBefore

        let nextOvertake = current.lastOvertakeEvent
        if (rankAfter < rankBefore) {
            // Find the top AI rival immediately below the player's new rank.
            const passedRival = boardAfter.find((entry) => !entry.isPlayer && entry.rank > rankAfter)
                ?? boardBefore.find((entry) => !entry.isPlayer && entry.rank >= rankAfter && entry.rank < rankBefore)
            if (passedRival) {
                nextOvertake = {
                    id: overtakeCounter++,
                    rivalName: passedRival.name,
                    newRank: rankAfter,
                    timestamp: safeNow,
                }
            }
        }

        set({
            ...updatedSnapshot,
            previousRank: rankAfter,
            lastOvertakeEvent: nextOvertake,
        })
    },

    claimPodiumReward() {
        const state = get()
        const podium = state.recentFinishedPodium
        if (!podium) {
            return {
                ok: false,
                raceId: null,
                rank: null,
                prizeGc: 0,
                xp: 0,
                reason: 'No finished Top 3 podium reward available to claim.',
            }
        }
        if (podium.claimed || state.claimedPodiumRaceIds.includes(podium.raceId)) {
            return {
                ok: false,
                raceId: podium.raceId,
                rank: podium.rank,
                prizeGc: 0,
                xp: 0,
                reason: 'This Sprint Race podium reward was already claimed.',
            }
        }

        const credited = walletStore.getState().claimPracticeCredits(podium.prizeGc)
        if (!credited) {
            return {
                ok: false,
                raceId: podium.raceId,
                rank: podium.rank,
                prizeGc: 0,
                xp: 0,
                reason: 'Unable to credit Sprint Race Virtual Practice GC.',
            }
        }

        if (podium.xp > 0) {
            walletStore.getState().addXp(podium.xp)
            progressionStore.setState((prev) => ({
                bonusVipXp: prev.bonusVipXp + podium.xp,
            }))
        }

        set({
            claimedPodiumRaceIds: [...state.claimedPodiumRaceIds, podium.raceId].slice(
                -MAX_CLAIMED_PODIUM_IDS,
            ),
            recentFinishedPodium: {
                ...podium,
                claimed: true,
            },
        })

        return {
            ok: true,
            raceId: podium.raceId,
            rank: podium.rank,
            prizeGc: podium.prizeGc,
            xp: podium.xp,
        }
    },

    dismissOvertakeEvent() {
        set({ lastOvertakeEvent: null })
    },

    startNextRace(now = Date.now()) {
        const current = extractPersisted(get())
        const safeNow = Number.isFinite(now) ? Math.floor(now) : Date.now()
        const finished = evaluateFinishedPodium(current, safeNow)
        set(createFreshRaceState(safeNow, current.claimedPodiumRaceIds, finished))
    },

    resetSprintRace(now = Date.now()) {
        set(createFreshRaceState(now, [], null))
    },
}))

sprintRaceStore.subscribe((state) => {
    writeStorage(SPRINT_RACE_STORAGE_KEY, extractPersisted(state))
})

export const useSprintRaceStore = sprintRaceStore

let walletSprintUnsubscribe: (() => void) | null = null

export function bindWalletToSprintRace(): () => void {
    if (walletSprintUnsubscribe) return walletSprintUnsubscribe

    let prevWagered = walletStore.getState().totalWagered
    let prevWon = walletStore.getState().totalWon

    walletSprintUnsubscribe = walletStore.subscribe((state) => {
        const nextWagered = state.totalWagered
        const nextWon = state.totalWon

        // Detect resetBalance() where totals reset back down to 0
        if (nextWagered < prevWagered || nextWon < prevWon) {
            prevWagered = nextWagered
            prevWon = nextWon
            return
        }

        const deltaWagered = Math.max(0, nextWagered - prevWagered)
        const deltaWon = Math.max(0, nextWon - prevWon)
        prevWagered = nextWagered
        prevWon = nextWon

        if (deltaWagered > 0 || deltaWon > 0) {
            sprintRaceStore.getState().recordRaceActivity(deltaWagered, deltaWon)
        }
    })

    return walletSprintUnsubscribe
}

export function unbindWalletFromSprintRace(): void {
    if (walletSprintUnsubscribe) {
        walletSprintUnsubscribe()
        walletSprintUnsubscribe = null
    }
}
