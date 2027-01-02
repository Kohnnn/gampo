import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { nextFloat } from './rng'
import { walletStore } from './walletStore'

export const NETWORK_JACKPOT_STORAGE_KEY = 'gampo_v2_network_jackpot_v1'

export type JackpotTierId = 'mini' | 'minor' | 'major' | 'grand'

export interface JackpotTierSpec {
  id: JackpotTierId
  label: 'MINI' | 'MINOR' | 'MAJOR' | 'GRAND'
  seedGc: number
  contributionRate: number
  wheelWeight: number
  ambientRatePerSec: number
  accentHex: string
}

export const JACKPOT_TIER_SEEDS: Readonly<Record<JackpotTierId, number>> = {
  mini: 2_500,
  minor: 18_500,
  major: 125_000,
  grand: 1_250_000,
} as const

export const NETWORK_JACKPOT_TIERS: readonly JackpotTierSpec[] = [
  {
    id: 'mini',
    label: 'MINI',
    seedGc: JACKPOT_TIER_SEEDS.mini,
    contributionRate: 0.008,
    wheelWeight: 56,
    ambientRatePerSec: 0.36,
    accentHex: '#34d399',
  },
  {
    id: 'minor',
    label: 'MINOR',
    seedGc: JACKPOT_TIER_SEEDS.minor,
    contributionRate: 0.012,
    wheelWeight: 28,
    ambientRatePerSec: 1.18,
    accentHex: '#38bdf8',
  },
  {
    id: 'major',
    label: 'MAJOR',
    seedGc: JACKPOT_TIER_SEEDS.major,
    contributionRate: 0.018,
    wheelWeight: 12,
    ambientRatePerSec: 3.95,
    accentHex: '#fb7185',
  },
  {
    id: 'grand',
    label: 'GRAND',
    seedGc: JACKPOT_TIER_SEEDS.grand,
    contributionRate: 0.025,
    wheelWeight: 4,
    ambientRatePerSec: 11.4,
    accentHex: '#f5c451',
  },
] as const

export const JACKPOT_TIER_MAP: Readonly<Record<JackpotTierId, JackpotTierSpec>> = {
  mini: NETWORK_JACKPOT_TIERS[0],
  minor: NETWORK_JACKPOT_TIERS[1],
  major: NETWORK_JACKPOT_TIERS[2],
  grand: NETWORK_JACKPOT_TIERS[3],
}

export const JACKPOT_TOTAL_WHEEL_WEIGHT = NETWORK_JACKPOT_TIERS.reduce(
  (sum, tier) => sum + tier.wheelWeight,
  0,
)

export const BASE_JACKPOT_TRIGGER_CHANCE = 0.0018 // ~0.18% base micro-chance
export const MAX_JACKPOT_TRIGGER_CHANCE = 0.015 // 1.50% hard safety cap

const MAX_RECENT_WINNERS = 16
const MAX_AMBIENT_TICK_SEC = 10

export interface PendingJackpotDrop {
  id: string
  tier: JackpotTierId
  payoutGc: number
  triggerGame: string
  triggerWagerGc: number
  triggerRoll: number
  tierRoll: number
  armedAt: number
  revealed: boolean
}

export interface JackpotWinnerEntry {
  id: string
  handle: string
  tier: JackpotTierId
  payoutGc: number
  game: string
  wonAt: number
  isPlayer: boolean
}

export interface JackpotTriggerRollResult {
  triggered: boolean
  chance: number
  roll: number
}

export interface JackpotTierPickResult {
  tier: JackpotTierId
  roll: number
}

export interface JackpotClaimResult {
  ok: boolean
  tier: JackpotTierId | null
  payoutGc: number
  resetPoolGc: number
  reason?: string
}

export interface RecordWagerOverrides {
  triggerRoll?: number
  tierRoll?: number
  nowMs?: number
}

interface PersistedNetworkJackpot {
  pools: Record<JackpotTierId, number>
  tierResetAt: Record<JackpotTierId, number>
  pendingDrop: PendingJackpotDrop | null
  recentWinners: JackpotWinnerEntry[]
  totalWagersTracked: number
  totalDropsWon: number
  totalJackpotGcWon: number
}

export interface NetworkJackpotState extends PersistedNetworkJackpot {
  wheelModalOpen: boolean
  recordNetworkWager: (
    amount: number,
    gameSlug?: string,
    overrides?: RecordWagerOverrides,
  ) => { triggered: boolean; drop: PendingJackpotDrop | null }
  tickAmbientPools: (elapsedSec: number) => void
  markPendingDropRevealed: () => void
  openWheelModal: () => void
  closeWheelModal: () => void
  claimPendingJackpotDrop: (playerHandle?: string) => JackpotClaimResult
  resetNetworkJackpot: () => void
}

function round4(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 10_000) / 10_000
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 100) / 100
}

function isJackpotTierId(value: unknown): value is JackpotTierId {
  return value === 'mini' || value === 'minor' || value === 'major' || value === 'grand'
}

/**
 * Pure helper: computes progressive contribution added to a tier pool for a given wager.
 * Strictly returns 0 for non-positive, NaN, or infinite inputs.
 */
export function computeTierContribution(wagerAmount: number, tier: JackpotTierId): number {
  if (!Number.isFinite(wagerAmount) || wagerAmount <= 0) return 0
  const spec = JACKPOT_TIER_MAP[tier]
  if (!spec) return 0
  const raw = wagerAmount * spec.contributionRate
  if (!Number.isFinite(raw) || raw <= 0) return 0
  return round4(raw)
}

/**
 * Pure helper: computes the provably-fair Mystery Jackpot Wheel trigger probability.
 * Starts at ~0.18% and scales gently with bet size, capped safely at 1.50%.
 */
export function computeTriggerChance(wagerAmount: number): number {
  if (!Number.isFinite(wagerAmount) || wagerAmount <= 0) return 0
  const scale = 1 + Math.log10(1 + wagerAmount / 10) * 1.1
  const chance = BASE_JACKPOT_TRIGGER_CHANCE * scale
  if (!Number.isFinite(chance) || chance <= 0) return 0
  return Math.min(MAX_JACKPOT_TRIGGER_CHANCE, chance)
}

/**
 * Pure helper: evaluates whether a wager arms the Mystery Jackpot Wheel Drop.
 * Uses `src/core/rng.ts` (`nextFloat`) unless an explicit deterministic roll override is passed.
 */
export function rollJackpotTrigger(
  wagerAmount: number,
  rollOverride?: number,
  scope = 'network-jackpot-trigger',
): JackpotTriggerRollResult {
  const chance = computeTriggerChance(wagerAmount)
  if (chance <= 0) {
    return { triggered: false, chance: 0, roll: 1 }
  }
  const rawRoll =
    typeof rollOverride === 'number' && Number.isFinite(rollOverride)
      ? rollOverride
      : nextFloat(scope)
  const roll = Math.min(0.9999999999, Math.max(0, rawRoll))
  return {
    triggered: roll < chance,
    chance,
    roll,
  }
}

/**
 * Pure helper: selects one of the 4 progressive tiers using weighted odds.
 * Weights: MINI 56%, MINOR 28%, MAJOR 12%, GRAND 4%.
 * Uses `src/core/rng.ts` (`nextFloat`) unless an explicit deterministic roll override is passed.
 */
export function pickJackpotDropTier(
  rollOverride?: number,
  scope = 'network-jackpot-tier',
): JackpotTierPickResult {
  const rawRoll =
    typeof rollOverride === 'number' && Number.isFinite(rollOverride)
      ? rollOverride
      : nextFloat(scope)
  const roll = Math.min(0.9999999999, Math.max(0, rawRoll))
  const target = roll * JACKPOT_TOTAL_WHEEL_WEIGHT
  let cursor = 0
  for (const tier of NETWORK_JACKPOT_TIERS) {
    cursor += tier.wheelWeight
    if (target < cursor) {
      return { tier: tier.id, roll }
    }
  }
  return { tier: 'grand', roll }
}

const INITIAL_SEEDED_WINNERS: readonly JackpotWinnerEntry[] = [
  {
    id: 'seed-win-1',
    handle: 'KitsuneVIP',
    tier: 'major',
    payoutGc: 138_420.5,
    game: 'celestial-princess',
    wonAt: Date.UTC(2026, 11, 20, 14, 22, 0),
    isPlayer: false,
  },
  {
    id: 'seed-win-2',
    handle: 'ObsidianAce',
    tier: 'minor',
    payoutGc: 21_940.25,
    game: 'crash',
    wonAt: Date.UTC(2026, 11, 20, 14, 15, 0),
    isPlayer: false,
  },
  {
    id: 'seed-win-3',
    handle: 'ValkyrieX',
    tier: 'mini',
    payoutGc: 2_895.8,
    game: 'zeus-vs-hades',
    wonAt: Date.UTC(2026, 11, 20, 14, 4, 0),
    isPlayer: false,
  },
  {
    id: 'seed-win-4',
    handle: 'NovaHighRoller',
    tier: 'grand',
    payoutGc: 1_284_610.0,
    game: 'blackjack',
    wonAt: Date.UTC(2026, 11, 20, 13, 41, 0),
    isPlayer: false,
  },
  {
    id: 'seed-win-5',
    handle: 'ApexPulse',
    tier: 'minor',
    payoutGc: 19_612.4,
    game: 'pulse-markets',
    wonAt: Date.UTC(2026, 11, 20, 13, 18, 0),
    isPlayer: false,
  },
] as const

function createDefaultPools(): Record<JackpotTierId, number> {
  return {
    mini: JACKPOT_TIER_SEEDS.mini,
    minor: JACKPOT_TIER_SEEDS.minor,
    major: JACKPOT_TIER_SEEDS.major,
    grand: JACKPOT_TIER_SEEDS.grand,
  }
}

function createDefaultResetMap(now = Date.now()): Record<JackpotTierId, number> {
  return {
    mini: now,
    minor: now,
    major: now,
    grand: now,
  }
}

function createDefaultPersisted(): PersistedNetworkJackpot {
  return {
    pools: createDefaultPools(),
    tierResetAt: createDefaultResetMap(),
    pendingDrop: null,
    recentWinners: [...INITIAL_SEEDED_WINNERS],
    totalWagersTracked: 0,
    totalDropsWon: 0,
    totalJackpotGcWon: 0,
  }
}

function sanitizePools(raw: unknown): Record<JackpotTierId, number> {
  const defaults = createDefaultPools()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults
  const rec = raw as Record<string, unknown>
  for (const tier of NETWORK_JACKPOT_TIERS) {
    const val = Number(rec[tier.id])
    if (Number.isFinite(val) && val >= tier.seedGc) {
      defaults[tier.id] = round4(val)
    }
  }
  return defaults
}

function sanitizeResetMap(raw: unknown): Record<JackpotTierId, number> {
  const defaults = createDefaultResetMap()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults
  const rec = raw as Record<string, unknown>
  for (const tier of NETWORK_JACKPOT_TIERS) {
    const val = Number(rec[tier.id])
    if (Number.isFinite(val) && val > 0) {
      defaults[tier.id] = Math.floor(val)
    }
  }
  return defaults
}

function sanitizePendingDrop(raw: unknown): PendingJackpotDrop | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rec = raw as Partial<PendingJackpotDrop>
  if (!isJackpotTierId(rec.tier)) return null
  const payoutGc = Number(rec.payoutGc)
  const seedGc = JACKPOT_TIER_SEEDS[rec.tier]
  if (!Number.isFinite(payoutGc) || payoutGc < seedGc) return null
  return {
    id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `drop-${Date.now()}`,
    tier: rec.tier,
    payoutGc: round2(payoutGc),
    triggerGame: typeof rec.triggerGame === 'string' && rec.triggerGame.trim() ? rec.triggerGame.trim() : 'floor',
    triggerWagerGc:
      Number.isFinite(Number(rec.triggerWagerGc)) && Number(rec.triggerWagerGc) > 0
        ? round2(Number(rec.triggerWagerGc))
        : 0,
    triggerRoll:
      Number.isFinite(Number(rec.triggerRoll)) ? Math.min(1, Math.max(0, Number(rec.triggerRoll))) : 0,
    tierRoll:
      Number.isFinite(Number(rec.tierRoll)) ? Math.min(1, Math.max(0, Number(rec.tierRoll))) : 0,
    armedAt: Number.isFinite(Number(rec.armedAt)) ? Math.floor(Number(rec.armedAt)) : Date.now(),
    revealed: Boolean(rec.revealed),
  }
}

function sanitizeWinners(raw: unknown): JackpotWinnerEntry[] {
  if (!Array.isArray(raw) || raw.length === 0) return [...INITIAL_SEEDED_WINNERS]
  const out: JackpotWinnerEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Partial<JackpotWinnerEntry>
    if (!isJackpotTierId(rec.tier)) continue
    const payoutGc = Number(rec.payoutGc)
    if (!Number.isFinite(payoutGc) || payoutGc <= 0) continue
    out.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `win-${out.length}`,
      handle: typeof rec.handle === 'string' && rec.handle.trim() ? rec.handle.trim() : 'Floor VIP',
      tier: rec.tier,
      payoutGc: round2(payoutGc),
      game: typeof rec.game === 'string' && rec.game.trim() ? rec.game.trim() : 'floor',
      wonAt: Number.isFinite(Number(rec.wonAt)) ? Math.floor(Number(rec.wonAt)) : Date.now(),
      isPlayer: Boolean(rec.isPlayer),
    })
    if (out.length >= MAX_RECENT_WINNERS) break
  }
  return out.length > 0 ? out : [...INITIAL_SEEDED_WINNERS]
}

function loadNetworkJackpot(): PersistedNetworkJackpot {
  const stored = readStorage<Partial<PersistedNetworkJackpot> | null>(
    NETWORK_JACKPOT_STORAGE_KEY,
    null,
  )
  if (!stored || typeof stored !== 'object') {
    return createDefaultPersisted()
  }
  return {
    pools: sanitizePools(stored.pools),
    tierResetAt: sanitizeResetMap(stored.tierResetAt),
    pendingDrop: sanitizePendingDrop(stored.pendingDrop),
    recentWinners: sanitizeWinners(stored.recentWinners),
    totalWagersTracked:
      Number.isFinite(Number(stored.totalWagersTracked)) && Number(stored.totalWagersTracked) >= 0
        ? Math.floor(Number(stored.totalWagersTracked))
        : 0,
    totalDropsWon:
      Number.isFinite(Number(stored.totalDropsWon)) && Number(stored.totalDropsWon) >= 0
        ? Math.floor(Number(stored.totalDropsWon))
        : 0,
    totalJackpotGcWon:
      Number.isFinite(Number(stored.totalJackpotGcWon)) && Number(stored.totalJackpotGcWon) >= 0
        ? round2(Number(stored.totalJackpotGcWon))
        : 0,
  }
}

function extractPersisted(state: NetworkJackpotState): PersistedNetworkJackpot {
  return {
    pools: state.pools,
    tierResetAt: state.tierResetAt,
    pendingDrop: state.pendingDrop,
    recentWinners: state.recentWinners,
    totalWagersTracked: state.totalWagersTracked,
    totalDropsWon: state.totalDropsWon,
    totalJackpotGcWon: state.totalJackpotGcWon,
  }
}

let dropCounter = 0

const initialJackpot = loadNetworkJackpot()

export const networkJackpotStore = create<NetworkJackpotState>((set, get) => ({
  ...initialJackpot,
  // Never auto-open any modal on initial page load (preserves zero popup drift)
  wheelModalOpen: false,

  recordNetworkWager(amount, gameSlug = 'floor', overrides) {
    if (!Number.isFinite(amount) || amount <= 0) {
      return { triggered: false, drop: null }
    }

    const state = get()
    const nextWagerCount = state.totalWagersTracked + 1
    const cleanGame = typeof gameSlug === 'string' && gameSlug.trim() ? gameSlug.trim() : 'floor'

    const nextPools: Record<JackpotTierId, number> = {
      mini: round4(Math.max(JACKPOT_TIER_SEEDS.mini, state.pools.mini) + computeTierContribution(amount, 'mini')),
      minor: round4(Math.max(JACKPOT_TIER_SEEDS.minor, state.pools.minor) + computeTierContribution(amount, 'minor')),
      major: round4(Math.max(JACKPOT_TIER_SEEDS.major, state.pools.major) + computeTierContribution(amount, 'major')),
      grand: round4(Math.max(JACKPOT_TIER_SEEDS.grand, state.pools.grand) + computeTierContribution(amount, 'grand')),
    }

    // Never overwrite an already-armed pending drop; still increment all 4 meters.
    if (state.pendingDrop) {
      set({
        pools: nextPools,
        totalWagersTracked: nextWagerCount,
      })
      return { triggered: false, drop: state.pendingDrop }
    }

    const triggerRes = rollJackpotTrigger(
      amount,
      overrides?.triggerRoll,
      `network-jackpot-trigger:${cleanGame}:${nextWagerCount}`,
    )

    if (!triggerRes.triggered) {
      set({
        pools: nextPools,
        totalWagersTracked: nextWagerCount,
      })
      return { triggered: false, drop: null }
    }

    const tierRes = pickJackpotDropTier(
      overrides?.tierRoll,
      `network-jackpot-tier:${cleanGame}:${nextWagerCount}`,
    )
    const payoutGc = round2(Math.max(JACKPOT_TIER_SEEDS[tierRes.tier], nextPools[tierRes.tier]))
    const armedAt =
      typeof overrides?.nowMs === 'number' && Number.isFinite(overrides.nowMs)
        ? Math.floor(overrides.nowMs)
        : Date.now()

    dropCounter += 1
    const drop: PendingJackpotDrop = {
      id: `njp-${armedAt.toString(36)}-${String(dropCounter).padStart(4, '0')}`,
      tier: tierRes.tier,
      payoutGc,
      triggerGame: cleanGame,
      triggerWagerGc: round2(amount),
      triggerRoll: triggerRes.roll,
      tierRoll: tierRes.roll,
      armedAt,
      revealed: false,
    }

    set({
      pools: nextPools,
      totalWagersTracked: nextWagerCount,
      pendingDrop: drop,
      wheelModalOpen: true,
    })

    return { triggered: true, drop }
  },

  tickAmbientPools(elapsedSec) {
    if (!Number.isFinite(elapsedSec) || elapsedSec <= 0) return
    const dt = Math.min(MAX_AMBIENT_TICK_SEC, elapsedSec)
    set((state) => ({
      pools: {
        mini: round4(Math.max(JACKPOT_TIER_SEEDS.mini, state.pools.mini) + JACKPOT_TIER_MAP.mini.ambientRatePerSec * dt),
        minor: round4(Math.max(JACKPOT_TIER_SEEDS.minor, state.pools.minor) + JACKPOT_TIER_MAP.minor.ambientRatePerSec * dt),
        major: round4(Math.max(JACKPOT_TIER_SEEDS.major, state.pools.major) + JACKPOT_TIER_MAP.major.ambientRatePerSec * dt),
        grand: round4(Math.max(JACKPOT_TIER_SEEDS.grand, state.pools.grand) + JACKPOT_TIER_MAP.grand.ambientRatePerSec * dt),
      },
    }))
  },

  markPendingDropRevealed() {
    set((state) => {
      if (!state.pendingDrop || state.pendingDrop.revealed) return state
      return {
        pendingDrop: {
          ...state.pendingDrop,
          revealed: true,
        },
      }
    })
  },

  openWheelModal() {
    const state = get()
    if (!state.pendingDrop) return
    set({ wheelModalOpen: true })
  },

  closeWheelModal() {
    set({ wheelModalOpen: false })
  },

  claimPendingJackpotDrop(playerHandle = 'You') {
    const state = get()
    const drop = state.pendingDrop
    if (!drop) {
      return {
        ok: false,
        tier: null,
        payoutGc: 0,
        resetPoolGc: 0,
        reason: 'No Mystery Jackpot Drop is currently armed.',
      }
    }

    const tierSeed = JACKPOT_TIER_SEEDS[drop.tier]
    const livePool = Math.max(tierSeed, state.pools[drop.tier])
    const payoutGc = round2(Math.max(drop.payoutGc, livePool))

    const credited = walletStore.getState().claimPracticeCredits(payoutGc)
    if (!credited) {
      return {
        ok: false,
        tier: drop.tier,
        payoutGc: 0,
        resetPoolGc: state.pools[drop.tier],
        reason: 'Unable to credit Jackpot GC to wallet.',
      }
    }

    const now = Date.now()
    const winnerEntry: JackpotWinnerEntry = {
      id: `win-${drop.id}`,
      handle: typeof playerHandle === 'string' && playerHandle.trim() ? playerHandle.trim() : 'You',
      tier: drop.tier,
      payoutGc,
      game: drop.triggerGame,
      wonAt: now,
      isPlayer: true,
    }

    set({
      pools: {
        ...state.pools,
        [drop.tier]: tierSeed,
      },
      tierResetAt: {
        ...state.tierResetAt,
        [drop.tier]: now,
      },
      pendingDrop: null,
      wheelModalOpen: false,
      recentWinners: [winnerEntry, ...state.recentWinners].slice(0, MAX_RECENT_WINNERS),
      totalDropsWon: state.totalDropsWon + 1,
      totalJackpotGcWon: round2(state.totalJackpotGcWon + payoutGc),
    })

    return {
      ok: true,
      tier: drop.tier,
      payoutGc,
      resetPoolGc: tierSeed,
    }
  },

  resetNetworkJackpot() {
    set({
      ...createDefaultPersisted(),
      wheelModalOpen: false,
    })
  },
}))

// Persist cleanly through the authorized storage wrapper (never raw localStorage).
let lastPersistedSnapshot = ''
networkJackpotStore.subscribe((state) => {
  const payload = extractPersisted(state)
  const serialized = JSON.stringify(payload)
  if (serialized === lastPersistedSnapshot) return
  lastPersistedSnapshot = serialized
  writeStorage(NETWORK_JACKPOT_STORAGE_KEY, payload)
})

// Subscribe cleanly to walletStore wager transitions so every bet across all games
// increments the 4 progressive pools and rolls for a Mystery Jackpot Wheel Drop.
walletStore.subscribe((state, prevState) => {
  const delta = state.totalWagered - prevState.totalWagered
  if (Number.isFinite(delta) && delta > 0) {
    const lastEntry = state.history[state.history.length - 1]
    const gameSlug =
      lastEntry && lastEntry.kind === 'stake' && typeof lastEntry.game === 'string'
        ? lastEntry.game
        : 'floor'
    networkJackpotStore.getState().recordNetworkWager(delta, gameSlug)
  }
})

export const useNetworkJackpotStore = networkJackpotStore
