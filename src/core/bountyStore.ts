import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { round2 } from './format'
import { progressionStore } from './progressionStore'
import { walletStore } from './walletStore'

export const BOUNTY_STORAGE_KEY = 'gampo_v2_bounties'

export type BountyId =
  | 'dragons-fortune-30x'
  | 'zeus-vs-hades-40x'
  | 'sky-blimp-8-rungs'
  | 'bac-bo-3-streak'
  | 'cs2-classified-pull'
  | 'crash-5x-cashout'
  | 'blackjack-natural-21'
  | 'sportsbook-3-leg-parlay'

export interface LiveBounty {
  id: BountyId
  title: string
  gameSlug: string
  gameLabel: string
  targetDesc: string
  rewardGc: number
  rewardXp: number
  progress: number
  target: number
  completed: boolean
  claimed: boolean
}

export interface BountyProgressMetrics {
  multiplier?: number
  rungs?: number
  winStreak?: number
  rarityTier?: 'classified' | 'covert' | 'knife'
  natural21?: boolean
  parlayLegsWon?: number
}

export interface ClaimBountyResult {
  ok: boolean
  rewardGc: number
  rewardXp: number
}

interface BountySeedDef {
  id: BountyId
  title: string
  gameSlug: string
  gameAliases: readonly string[]
  gameLabel: string
  targetDesc: string
  rewardGc: number
  rewardXp: number
  target: number
  extractMetric: (metrics: BountyProgressMetrics) => number | null
}

const VALID_CS2_TIERS = new Set(['classified', 'covert', 'knife'])

const BOUNTY_DEFS: readonly BountySeedDef[] = [
  {
    id: 'dragons-fortune-30x',
    title: "Dragon's Fortune 30× Hit",
    gameSlug: 'dragons-fortune',
    gameAliases: ['dragons-fortune', 'dragonsfortune', 'dragon-fortune'],
    gameLabel: "Dragon's Fortune",
    targetDesc: 'Land a 30× or higher win multiplier',
    rewardGc: 2_500,
    rewardXp: 400,
    target: 30,
    extractMetric: (m) => (typeof m.multiplier === 'number' && Number.isFinite(m.multiplier) && m.multiplier > 0 ? round2(m.multiplier) : null),
  },
  {
    id: 'zeus-vs-hades-40x',
    title: 'Zeus vs Hades 40× Duel',
    gameSlug: 'zeus-vs-hades',
    gameAliases: ['zeus-vs-hades', 'zeusvshades', 'zeus-hades'],
    gameLabel: 'Zeus vs Hades',
    targetDesc: 'Hit a 40× or higher duel win in Olympus or Hades',
    rewardGc: 3_000,
    rewardXp: 500,
    target: 40,
    extractMetric: (m) => (typeof m.multiplier === 'number' && Number.isFinite(m.multiplier) && m.multiplier > 0 ? round2(m.multiplier) : null),
  },
  {
    id: 'sky-blimp-8-rungs',
    title: 'Sky Blimp 8 Green Rungs',
    gameSlug: 'sky-blimp',
    gameAliases: ['sky-blimp', 'skyblimp', 'sky-blimp-live'],
    gameLabel: 'Sky Blimp Live',
    targetDesc: 'Climb 8 green ladder rungs in a single flight',
    rewardGc: 2_000,
    rewardXp: 350,
    target: 8,
    extractMetric: (m) => (typeof m.rungs === 'number' && Number.isFinite(m.rungs) && m.rungs > 0 ? Math.floor(m.rungs) : null),
  },
  {
    id: 'bac-bo-3-streak',
    title: 'Bac Bo 3-Win Streak',
    gameSlug: 'bac-bo',
    gameAliases: ['bac-bo', 'bacbo', 'bac-bo-live'],
    gameLabel: 'Bac Bo Live',
    targetDesc: 'Win 3 consecutive Bac Bo Live rounds',
    rewardGc: 1_500,
    rewardXp: 250,
    target: 3,
    extractMetric: (m) => (typeof m.winStreak === 'number' && Number.isFinite(m.winStreak) && m.winStreak > 0 ? Math.floor(m.winStreak) : null),
  },
  {
    id: 'cs2-classified-pull',
    title: 'CS2 Classified+ Pull',
    gameSlug: 'cases',
    gameAliases: ['cases', 'cs2', 'cs-cases'],
    gameLabel: 'CS2 Cases',
    targetDesc: 'Unbox a Classified, Covert, or Knife skin',
    rewardGc: 3_500,
    rewardXp: 500,
    target: 1,
    extractMetric: (m) => (typeof m.rarityTier === 'string' && VALID_CS2_TIERS.has(m.rarityTier) ? 1 : null),
  },
  {
    id: 'crash-5x-cashout',
    title: 'Crash 5× Cash Out',
    gameSlug: 'crash',
    gameAliases: ['crash'],
    gameLabel: 'Crash',
    targetDesc: 'Cash out at 5.00× or higher in Crash',
    rewardGc: 1_500,
    rewardXp: 250,
    target: 5,
    extractMetric: (m) => (typeof m.multiplier === 'number' && Number.isFinite(m.multiplier) && m.multiplier > 0 ? round2(m.multiplier) : null),
  },
  {
    id: 'blackjack-natural-21',
    title: 'Blackjack Natural 21',
    gameSlug: 'blackjack',
    gameAliases: ['blackjack', '21'],
    gameLabel: 'Blackjack',
    targetDesc: 'Score a Natural 21 on your initial two cards',
    rewardGc: 1_200,
    rewardXp: 200,
    target: 1,
    extractMetric: (m) => (m.natural21 === true ? 1 : null),
  },
  {
    id: 'sportsbook-3-leg-parlay',
    title: 'Sportsbook 3-Leg Parlay Win',
    gameSlug: 'sportsbook',
    gameAliases: ['sportsbook', 'sports'],
    gameLabel: 'Sportsbook',
    targetDesc: 'Settle a winning 3+ leg Sportsbook parlay',
    rewardGc: 2_500,
    rewardXp: 400,
    target: 3,
    extractMetric: (m) => (typeof m.parlayLegsWon === 'number' && Number.isFinite(m.parlayLegsWon) && m.parlayLegsWon > 0 ? Math.floor(m.parlayLegsWon) : null),
  },
] as const

const DEF_BY_ID = new Map<BountyId, BountySeedDef>(BOUNTY_DEFS.map((def) => [def.id, def]))

function createDefaultBounties(): LiveBounty[] {
  return BOUNTY_DEFS.map((def) => ({
    id: def.id,
    title: def.title,
    gameSlug: def.gameSlug,
    gameLabel: def.gameLabel,
    targetDesc: def.targetDesc,
    rewardGc: def.rewardGc,
    rewardXp: def.rewardXp,
    progress: 0,
    target: def.target,
    completed: false,
    claimed: false,
  }))
}

interface PersistedBountyRecord {
  id: BountyId
  progress: number
  completed: boolean
  claimed: boolean
}

interface BountyPersistedState {
  bounties: PersistedBountyRecord[]
}

function loadBounties(): LiveBounty[] {
  const defaults = createDefaultBounties()
  const stored = readStorage<Partial<BountyPersistedState> | null>(BOUNTY_STORAGE_KEY, null)
  if (!stored || !Array.isArray(stored.bounties)) {
    return defaults
  }

  const byId = new Map<string, Partial<PersistedBountyRecord>>()
  for (const item of stored.bounties) {
    if (item && typeof item === 'object' && typeof item.id === 'string') {
      byId.set(item.id, item)
    }
  }

  return defaults.map((base) => {
    const saved = byId.get(base.id)
    if (!saved) return base
    const rawProgress = typeof saved.progress === 'number' && Number.isFinite(saved.progress) ? saved.progress : 0
    const progress = Math.max(0, Math.min(base.target, round2(rawProgress)))
    const completed = Boolean(saved.completed) || progress >= base.target
    const claimed = completed && Boolean(saved.claimed)
    return {
      ...base,
      progress: completed ? base.target : progress,
      completed,
      claimed,
    }
  })
}

function extractPersisted(bounties: readonly LiveBounty[]): BountyPersistedState {
  return {
    bounties: bounties.map((b) => ({
      id: b.id,
      progress: b.progress,
      completed: b.completed,
      claimed: b.claimed,
    })),
  }
}

export interface BountyStoreState {
  bounties: LiveBounty[]
  recordBountyProgress: (gameSlug: string, metrics: BountyProgressMetrics) => BountyId[]
  claimBounty: (id: BountyId) => ClaimBountyResult
  getClaimableCount: () => number
  resetBounties: () => void
}

export const bountyStore = create<BountyStoreState>((set, get) => ({
  bounties: loadBounties(),

  recordBountyProgress(gameSlug, metrics) {
    if (!gameSlug || typeof gameSlug !== 'string' || !metrics || typeof metrics !== 'object') {
      return []
    }
    const normalizedSlug = gameSlug.trim().toLowerCase()
    if (!normalizedSlug) return []

    const newlyCompleted: BountyId[] = []
    let changed = false

    const nextBounties = get().bounties.map((bounty) => {
      if (bounty.completed) return bounty
      const def = DEF_BY_ID.get(bounty.id)
      if (!def || !def.gameAliases.includes(normalizedSlug)) return bounty

      const metricValue = def.extractMetric(metrics)
      if (metricValue === null || metricValue <= 0) return bounty

      const nextProgress = Math.max(bounty.progress, Math.min(bounty.target, round2(metricValue)))
      const nowCompleted = nextProgress >= bounty.target
      if (nextProgress === bounty.progress && nowCompleted === bounty.completed) {
        return bounty
      }

      changed = true
      if (nowCompleted) {
        newlyCompleted.push(bounty.id)
      }
      return {
        ...bounty,
        progress: nowCompleted ? bounty.target : nextProgress,
        completed: nowCompleted,
      }
    })

    if (changed) {
      set({ bounties: nextBounties })
    }

    return newlyCompleted
  },

  claimBounty(id) {
    const state = get()
    const targetBounty = state.bounties.find((b) => b.id === id)
    if (!targetBounty || !targetBounty.completed || targetBounty.claimed) {
      return { ok: false, rewardGc: 0, rewardXp: 0 }
    }

    const credited = walletStore.getState().claimPracticeCredits(targetBounty.rewardGc)
    if (!credited) {
      return { ok: false, rewardGc: 0, rewardXp: 0 }
    }

    if (targetBounty.rewardXp > 0) {
      walletStore.getState().addXp(targetBounty.rewardXp)
      progressionStore.setState((prev) => ({
        bonusVipXp: prev.bonusVipXp + targetBounty.rewardXp,
      }))
    }

    set({
      bounties: state.bounties.map((b) =>
        b.id === id ? { ...b, claimed: true } : b,
      ),
    })

    return {
      ok: true,
      rewardGc: targetBounty.rewardGc,
      rewardXp: targetBounty.rewardXp,
    }
  },

  getClaimableCount() {
    return get().bounties.filter((b) => b.completed && !b.claimed).length
  },

  resetBounties() {
    set({ bounties: createDefaultBounties() })
  },
}))

bountyStore.subscribe((state) => {
  writeStorage(BOUNTY_STORAGE_KEY, extractPersisted(state.bounties))
})

export const useBountyStore = bountyStore
