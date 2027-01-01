import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { round2 } from './format'
import { walletStore } from './walletStore'

export const PROGRESSION_STORAGE_KEY = 'gampo_v2_progression'
export const DAILY_RELOAD_GC = 500
export const DAILY_RELOAD_COOLDOWN_MS = 24 * 60 * 60 * 1000
export const PRACTICE_RAIN_GC = 250
export const PRACTICE_RAIN_COOLDOWN_MS = 5 * 60 * 1000
export const MAX_RAKEBACK_CLAIM_GC = 25_000

export type VipTierId = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond'

export interface VipTierDef {
  id: VipTierId
  name: string
  minWagered: number
  rakebackRate: number
  rakebackPct: number
  levelUpBonusGc: number
  dailyReloadGc: number
  accent: string
  badgeBg: string
  perks: readonly string[]
}

export const VIP_TIERS: readonly VipTierDef[] = [
  {
    id: 'bronze',
    name: 'Bronze',
    minWagered: 0,
    rakebackRate: 0.05,
    rakebackPct: 5,
    levelUpBonusGc: 250,
    dailyReloadGc: DAILY_RELOAD_GC,
    accent: '#d98a4e',
    badgeBg: 'from-amber-700/35 to-orange-950/50',
    perks: [
      '5% Virtual Practice Rakeback',
      '500 GC Daily Practice Reload',
      'Access to 250 GC Bronze Chest',
    ],
  },
  {
    id: 'silver',
    name: 'Silver',
    minWagered: 2_500,
    rakebackRate: 0.075,
    rakebackPct: 7.5,
    levelUpBonusGc: 1_000,
    dailyReloadGc: DAILY_RELOAD_GC,
    accent: '#cbd5e1',
    badgeBg: 'from-slate-300/25 to-slate-800/60',
    perks: [
      '7.5% Virtual Practice Rakeback',
      '1,000 GC Silver Level-Up Chest',
      'Priority Practice Rain Alerts',
    ],
  },
  {
    id: 'gold',
    name: 'Gold',
    minWagered: 15_000,
    rakebackRate: 0.1,
    rakebackPct: 10,
    levelUpBonusGc: 2_500,
    dailyReloadGc: DAILY_RELOAD_GC,
    accent: '#f5c451',
    badgeBg: 'from-amber-400/25 to-yellow-950/55',
    perks: [
      '10% Virtual Practice Rakeback',
      '2,500 GC Gold Level-Up Chest',
      'Unlocked Gold Race Podium Badge',
    ],
  },
  {
    id: 'platinum',
    name: 'Platinum',
    minWagered: 75_000,
    rakebackRate: 0.125,
    rakebackPct: 12.5,
    levelUpBonusGc: 7_500,
    dailyReloadGc: DAILY_RELOAD_GC,
    accent: '#38bdf8',
    badgeBg: 'from-sky-400/25 to-cyan-950/55',
    perks: [
      '12.5% Virtual Practice Rakeback',
      '7,500 GC Platinum Level-Up Chest',
      'High-Volume Analytics Telemetry',
    ],
  },
  {
    id: 'diamond',
    name: 'Diamond',
    minWagered: 250_000,
    rakebackRate: 0.15,
    rakebackPct: 15,
    levelUpBonusGc: 25_000,
    dailyReloadGc: DAILY_RELOAD_GC,
    accent: '#c084fc',
    badgeBg: 'from-fuchsia-400/25 to-purple-950/60',
    perks: [
      '15% Maximum Virtual Rakeback',
      '25,000 GC Diamond Crown Chest',
      'Apex Practice Observatory Crest',
    ],
  },
] as const

const VALID_TIER_IDS = new Set<VipTierId>(VIP_TIERS.map((t) => t.id))

export function getUtcDayKey(now = Date.now()): string {
  const safe = Number.isFinite(now) ? now : Date.now()
  return new Date(safe).toISOString().slice(0, 10)
}

export function getVipTierForWagered(totalWagered: number): VipTierDef {
  const safe = Number.isFinite(totalWagered) && totalWagered > 0 ? totalWagered : 0
  let current = VIP_TIERS[0]
  for (const tier of VIP_TIERS) {
    if (safe >= tier.minWagered) current = tier
  }
  return current
}

export function getNextVipTier(totalWagered: number): VipTierDef | null {
  const current = getVipTierForWagered(totalWagered)
  const idx = VIP_TIERS.findIndex((t) => t.id === current.id)
  if (idx < 0 || idx >= VIP_TIERS.length - 1) return null
  return VIP_TIERS[idx + 1]
}

export function getVipProgress(totalWagered: number): {
  current: VipTierDef
  next: VipTierDef | null
  progressPct: number
  remainingGc: number
} {
  const safe = Number.isFinite(totalWagered) && totalWagered > 0 ? totalWagered : 0
  const current = getVipTierForWagered(safe)
  const next = getNextVipTier(safe)
  if (!next) {
    return {
      current,
      next: null,
      progressPct: 100,
      remainingGc: 0,
    }
  }
  const span = Math.max(1, next.minWagered - current.minWagered)
  const progressed = Math.max(0, safe - current.minWagered)
  const progressPct = round2(Math.min(100, (progressed / span) * 100))
  const remainingGc = round2(Math.max(0, next.minWagered - safe))
  return {
    current,
    next,
    progressPct,
    remainingGc,
  }
}

export function computePendingRakeback(
  totalWagered: number,
  claimedRakebackWagered: number,
): {
  unclaimedVolumeGc: number
  rakebackGc: number
  rate: number
  tier: VipTierDef
} {
  const safeWagered = Number.isFinite(totalWagered) && totalWagered > 0 ? totalWagered : 0
  const safeClaimed =
    Number.isFinite(claimedRakebackWagered) && claimedRakebackWagered > 0
      ? Math.min(claimedRakebackWagered, safeWagered)
      : 0
  const tier = getVipTierForWagered(safeWagered)
  const unclaimedVolumeGc = round2(Math.max(0, safeWagered - safeClaimed))
  const rawRakeback = round2(unclaimedVolumeGc * tier.rakebackRate)
  const rakebackGc = round2(Math.min(MAX_RAKEBACK_CLAIM_GC, rawRakeback))
  return {
    unclaimedVolumeGc,
    rakebackGc,
    rate: tier.rakebackRate,
    tier,
  }
}

export function getDailyReloadRemainingMs(
  lastDailyReloadAt: number | null,
  now = Date.now(),
): number {
  if (lastDailyReloadAt === null || !Number.isFinite(lastDailyReloadAt)) return 0
  const elapsed = now - lastDailyReloadAt
  return Math.max(0, DAILY_RELOAD_COOLDOWN_MS - elapsed)
}

export function isDailyReloadReady(
  lastDailyReloadAt: number | null,
  now = Date.now(),
): boolean {
  return getDailyReloadRemainingMs(lastDailyReloadAt, now) <= 0
}

export function getPracticeRainRemainingMs(
  lastPracticeRainAt: number | null,
  now = Date.now(),
): number {
  if (lastPracticeRainAt === null || !Number.isFinite(lastPracticeRainAt)) return 0
  const elapsed = now - lastPracticeRainAt
  return Math.max(0, PRACTICE_RAIN_COOLDOWN_MS - elapsed)
}

export function isPracticeRainReady(
  lastPracticeRainAt: number | null,
  now = Date.now(),
): boolean {
  return getPracticeRainRemainingMs(lastPracticeRainAt, now) <= 0
}

export interface ClaimResult {
  ok: boolean
  amountGc: number
  reason?: string
  nextAvailableAt?: number
}

interface PersistedProgression {
  claimedRakebackWagered: number
  totalRakebackClaimedGc: number
  lastDailyReloadAt: number | null
  dailyReloadCount: number
  claimedTierBonuses: VipTierId[]
  claimedMissions: Record<string, string>
  lastPracticeRainAt: number | null
  practiceRainCount: number
  totalRewardsClaimedGc: number
}

export interface ProgressionState extends PersistedProgression {
  claimRakeback: (now?: number) => ClaimResult
  claimDailyReload: (now?: number) => ClaimResult
  claimTierBonus: (tierId: VipTierId, now?: number) => ClaimResult
  claimMission: (missionId: string, rewardGc: number, now?: number) => ClaimResult
  claimPracticeRain: (now?: number) => ClaimResult
  resetProgression: () => void
}

const DEFAULT_PROGRESSION: PersistedProgression = {
  claimedRakebackWagered: 0,
  totalRakebackClaimedGc: 0,
  lastDailyReloadAt: null,
  dailyReloadCount: 0,
  claimedTierBonuses: [],
  claimedMissions: {},
  lastPracticeRainAt: null,
  practiceRainCount: 0,
  totalRewardsClaimedGc: 0,
}

let toastSeq = 0
function pushRewardToast(title: string, amountGc: number, now: number) {
  toastSeq += 1
  walletStore.getState().pushToast({
    id: `prog-${now.toString(36)}-${toastSeq}`,
    title,
    message: `+${amountGc.toLocaleString('en-US', { maximumFractionDigits: 2 })} GC virtual practice credits added.`,
    tone: 'success',
    createdAt: now,
  })
}

function sanitizeFiniteNonNeg(val: unknown): number {
  const num = Number(val)
  return Number.isFinite(num) && num >= 0 ? round2(num) : 0
}

function sanitizeTimestamp(val: unknown): number | null {
  if (val === null || val === undefined) return null
  const num = Number(val)
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : null
}

function loadProgression(): PersistedProgression {
  const stored = readStorage<Partial<PersistedProgression> | null>(PROGRESSION_STORAGE_KEY, null)
  if (!stored || typeof stored !== 'object') {
    return {
      ...DEFAULT_PROGRESSION,
      claimedTierBonuses: [],
      claimedMissions: {},
    }
  }

  const claimedTierBonuses = Array.isArray(stored.claimedTierBonuses)
    ? Array.from(
        new Set(
          stored.claimedTierBonuses.filter(
            (id): id is VipTierId => typeof id === 'string' && VALID_TIER_IDS.has(id as VipTierId),
          ),
        ),
      )
    : []

  const claimedMissions: Record<string, string> = {}
  if (stored.claimedMissions && typeof stored.claimedMissions === 'object' && !Array.isArray(stored.claimedMissions)) {
    for (const [key, value] of Object.entries(stored.claimedMissions)) {
      if (typeof key === 'string' && typeof value === 'string' && key.trim()) {
        claimedMissions[key] = value
      }
    }
  }

  return {
    claimedRakebackWagered: sanitizeFiniteNonNeg(stored.claimedRakebackWagered),
    totalRakebackClaimedGc: sanitizeFiniteNonNeg(stored.totalRakebackClaimedGc),
    lastDailyReloadAt: sanitizeTimestamp(stored.lastDailyReloadAt),
    dailyReloadCount: Math.floor(sanitizeFiniteNonNeg(stored.dailyReloadCount)),
    claimedTierBonuses,
    claimedMissions,
    lastPracticeRainAt: sanitizeTimestamp(stored.lastPracticeRainAt),
    practiceRainCount: Math.floor(sanitizeFiniteNonNeg(stored.practiceRainCount)),
    totalRewardsClaimedGc: sanitizeFiniteNonNeg(stored.totalRewardsClaimedGc),
  }
}

function extractPersisted(state: ProgressionState): PersistedProgression {
  return {
    claimedRakebackWagered: state.claimedRakebackWagered,
    totalRakebackClaimedGc: state.totalRakebackClaimedGc,
    lastDailyReloadAt: state.lastDailyReloadAt,
    dailyReloadCount: state.dailyReloadCount,
    claimedTierBonuses: state.claimedTierBonuses,
    claimedMissions: state.claimedMissions,
    lastPracticeRainAt: state.lastPracticeRainAt,
    practiceRainCount: state.practiceRainCount,
    totalRewardsClaimedGc: state.totalRewardsClaimedGc,
  }
}

const initialProgression = loadProgression()

export const progressionStore = create<ProgressionState>((set, get) => ({
  ...initialProgression,

  claimRakeback(now = Date.now()) {
    const totalWagered = walletStore.getState().totalWagered
    const state = get()
    const { rakebackGc, tier } = computePendingRakeback(totalWagered, state.claimedRakebackWagered)
    if (rakebackGc < 0.01) {
      return {
        ok: false,
        amountGc: 0,
        reason: 'Wager more practice GC to build claimable rakeback.',
      }
    }

    const credited = walletStore.getState().claimPracticeCredits(rakebackGc)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit virtual rakeback.' }
    }

    set({
      claimedRakebackWagered: round2(totalWagered),
      totalRakebackClaimedGc: round2(state.totalRakebackClaimedGc + rakebackGc),
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + rakebackGc),
    })
    pushRewardToast(`${tier.name} Practice Rakeback`, rakebackGc, now)
    return { ok: true, amountGc: rakebackGc }
  },

  claimDailyReload(now = Date.now()) {
    const state = get()
    const remaining = getDailyReloadRemainingMs(state.lastDailyReloadAt, now)
    if (remaining > 0) {
      return {
        ok: false,
        amountGc: 0,
        nextAvailableAt: now + remaining,
        reason: 'Daily practice reload is cooling down.',
      }
    }

    const credited = walletStore.getState().claimPracticeCredits(DAILY_RELOAD_GC)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit daily reload.' }
    }

    set({
      lastDailyReloadAt: now,
      dailyReloadCount: state.dailyReloadCount + 1,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + DAILY_RELOAD_GC),
    })
    pushRewardToast('Daily Practice Reload', DAILY_RELOAD_GC, now)
    return {
      ok: true,
      amountGc: DAILY_RELOAD_GC,
      nextAvailableAt: now + DAILY_RELOAD_COOLDOWN_MS,
    }
  },

  claimTierBonus(tierId, now = Date.now()) {
    const tier = VIP_TIERS.find((t) => t.id === tierId)
    if (!tier) {
      return { ok: false, amountGc: 0, reason: 'Unknown VIP tier.' }
    }
    const state = get()
    if (state.claimedTierBonuses.includes(tierId)) {
      return { ok: false, amountGc: 0, reason: `${tier.name} chest already claimed.` }
    }
    const totalWagered = walletStore.getState().totalWagered
    if (totalWagered < tier.minWagered) {
      return {
        ok: false,
        amountGc: 0,
        reason: `Wager ${tier.minWagered.toLocaleString('en-US')} GC to unlock ${tier.name}.`,
      }
    }

    const credited = walletStore.getState().claimPracticeCredits(tier.levelUpBonusGc)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit level-up chest.' }
    }

    set({
      claimedTierBonuses: [...state.claimedTierBonuses, tierId],
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + tier.levelUpBonusGc),
    })
    pushRewardToast(`${tier.name} Level-Up Chest`, tier.levelUpBonusGc, now)
    return { ok: true, amountGc: tier.levelUpBonusGc }
  },

  claimMission(missionId, rewardGc, now = Date.now()) {
    const trimmedId = String(missionId ?? '').trim()
    const amount = round2(Number(rewardGc))
    if (!trimmedId || !Number.isFinite(amount) || amount <= 0) {
      return { ok: false, amountGc: 0, reason: 'Invalid mission reward.' }
    }

    const dayKey = getUtcDayKey(now)
    const state = get()
    if (state.claimedMissions[trimmedId] === dayKey) {
      return { ok: false, amountGc: 0, reason: 'Mission already claimed today.' }
    }

    const credited = walletStore.getState().claimPracticeCredits(amount)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit mission reward.' }
    }

    set({
      claimedMissions: {
        ...state.claimedMissions,
        [trimmedId]: dayKey,
      },
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + amount),
    })
    pushRewardToast('Daily Mission Complete', amount, now)
    return { ok: true, amountGc: amount }
  },

  claimPracticeRain(now = Date.now()) {
    const state = get()
    const remaining = getPracticeRainRemainingMs(state.lastPracticeRainAt, now)
    if (remaining > 0) {
      return {
        ok: false,
        amountGc: 0,
        nextAvailableAt: now + remaining,
        reason: 'Practice Rain is recharging.',
      }
    }

    const credited = walletStore.getState().claimPracticeCredits(PRACTICE_RAIN_GC)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit practice rain.' }
    }

    set({
      lastPracticeRainAt: now,
      practiceRainCount: state.practiceRainCount + 1,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + PRACTICE_RAIN_GC),
    })
    pushRewardToast('Practice GC Rain', PRACTICE_RAIN_GC, now)
    return {
      ok: true,
      amountGc: PRACTICE_RAIN_GC,
      nextAvailableAt: now + PRACTICE_RAIN_COOLDOWN_MS,
    }
  },

  resetProgression() {
    set({
      ...DEFAULT_PROGRESSION,
      claimedTierBonuses: [],
      claimedMissions: {},
    })
  },
}))

progressionStore.subscribe((state) => {
  writeStorage(PROGRESSION_STORAGE_KEY, extractPersisted(state))
})

export const useProgressionStore = progressionStore
