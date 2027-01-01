import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { catalogBySlug } from './catalog'
import { classifyWinTier } from './bigWinThresholds'
import { round2 } from './format'
import { walletStore } from './walletStore'
import type { GameSlug, LedgerEntry } from './types'

export const PROGRESSION_STORAGE_KEY = 'gampo_v2_progression'
export const DAILY_RELOAD_GC = 500
export const DAILY_RELOAD_COOLDOWN_MS = 24 * 60 * 60 * 1000
export const PRACTICE_RAIN_GC = 250
export const PRACTICE_RAIN_COOLDOWN_MS = 5 * 60 * 1000
export const MAX_RAKEBACK_CLAIM_GC = 25_000
export const DAILY_STREAK_REWARDS = [250, 350, 500, 750, 1000, 1500, 2500] as const

const MAX_UNLOCKED_RELICS = 40
const MAX_AWARDED_MILESTONE_KEYS = 60
const MAX_BOOSTED_CHEST_IDS = 40
const MAX_PENDING_TOASTS = 5
const DAY_MS = 24 * 60 * 60 * 1000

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

export type MissionTrack = 'daily' | 'weekly' | 'lifetime'

export type MissionIconKind =
  | 'slots'
  | 'tables'
  | 'mult'
  | 'cases'
  | 'originals'
  | 'wager'
  | 'rounds'
  | 'wins'
  | 'variety'
  | 'streak'
  | 'relic'

export type MissionMetric =
  | 'slot_spins'
  | 'table_wins'
  | 'hit_5x'
  | 'case_opens'
  | 'originals_played'
  | 'wagered_gc'
  | 'total_rounds'
  | 'hit_15x'
  | 'distinct_games'
  | 'total_wins'
  | 'hit_35x'
  | 'streak_claims'
  | 'unlocked_relics'

export interface MissionDefinition {
  id: string
  track: MissionTrack
  title: string
  description: string
  target: number
  rewardGc: number
  metric: MissionMetric
  playRoute: string
  playLabel: string
  accent: string
  icon: MissionIconKind
  unit?: 'gc' | 'count'
}

export interface MissionProgress {
  current: number
  target: number
  pct: number
  ready: boolean
}

export interface MissionEvalContext {
  casesOpenedCount?: number
  totalWagered?: number
  totalStreakClaims?: number
  unlockedRelicsCount?: number
}

export const DAILY_MISSIONS: readonly MissionDefinition[] = [
  {
    id: 'spin-10-slots',
    track: 'daily',
    title: 'Spin 10 Slots',
    description: 'Spin any of GamPo’s 20+ themed slot titles ten times in practice mode.',
    target: 10,
    rewardGc: 300,
    metric: 'slot_spins',
    playRoute: '/slots',
    playLabel: 'Play Slots',
    accent: '#f5c451',
    icon: 'slots',
  },
  {
    id: 'win-3-table-hands',
    track: 'daily',
    title: 'Win 3 Table Hands',
    description: 'Record three winning hands across Blackjack, Baccarat, Poker, or Roulette.',
    target: 3,
    rewardGc: 400,
    metric: 'table_wins',
    playRoute: '/blackjack',
    playLabel: 'Play Blackjack',
    accent: '#38bdf8',
    icon: 'tables',
  },
  {
    id: 'hit-5x-multiplier',
    track: 'daily',
    title: 'Hit a 5× Multiplier',
    description: 'Land a single practice return of 5.00× or higher on any game.',
    target: 1,
    rewardGc: 500,
    metric: 'hit_5x',
    playRoute: '/crash',
    playLabel: 'Play Crash',
    accent: '#ff6b6b',
    icon: 'mult',
  },
  {
    id: 'open-2-cs2-cases',
    track: 'daily',
    title: 'Open 2 CS2 Cases',
    description: 'Unbox two CS2 weapon cases, souvenirs, capsules, or custom EV crates.',
    target: 2,
    rewardGc: 450,
    metric: 'case_opens',
    playRoute: '/cases',
    playLabel: 'Open Cases',
    accent: '#c084fc',
    icon: 'cases',
  },
  {
    id: 'play-5-originals',
    track: 'daily',
    title: 'Play 5 Originals',
    description: 'Complete five practice rounds across Mines, Plinko, Dice, Roll, or Upgrader.',
    target: 5,
    rewardGc: 350,
    metric: 'originals_played',
    playRoute: '/mines',
    playLabel: 'Play Mines',
    accent: '#00e701',
    icon: 'originals',
  },
  {
    id: 'wager-1000-gc',
    track: 'daily',
    title: 'Wager 1,000 Practice GC',
    description: 'Accumulate 1,000 GC in practice stakes across the casino floor today.',
    target: 1_000,
    rewardGc: 600,
    metric: 'wagered_gc',
    playRoute: '/roll',
    playLabel: 'Play Roll',
    accent: '#f59e0b',
    icon: 'wager',
    unit: 'gc',
  },
] as const

export const WEEKLY_MISSIONS: readonly MissionDefinition[] = [
  {
    id: 'weekly-rounds-50',
    track: 'weekly',
    title: 'Complete 50 Practice Rounds',
    description: 'Play fifty settled practice rounds across any genre this week.',
    target: 50,
    rewardGc: 1_200,
    metric: 'total_rounds',
    playRoute: '/slots',
    playLabel: 'Play Slots',
    accent: '#38bdf8',
    icon: 'rounds',
  },
  {
    id: 'weekly-wager-15000',
    track: 'weekly',
    title: 'Wager 15,000 Practice GC',
    description: 'Build 15,000 GC in weekly practice volume across all floor games.',
    target: 15_000,
    rewardGc: 1_800,
    metric: 'wagered_gc',
    playRoute: '/crash',
    playLabel: 'Play Crash',
    accent: '#f59e0b',
    icon: 'wager',
    unit: 'gc',
  },
  {
    id: 'weekly-hit-15x',
    track: 'weekly',
    title: 'Hit a 15×+ Big Win',
    description: 'Score a single-round multiplier of 15.00× or higher this week.',
    target: 1,
    rewardGc: 1_500,
    metric: 'hit_15x',
    playRoute: '/limbo',
    playLabel: 'Play Limbo',
    accent: '#ff6b6b',
    icon: 'mult',
  },
  {
    id: 'weekly-5-games',
    track: 'weekly',
    title: 'Play 5 Different Games',
    description: 'Explore five distinct titles across Slots, Originals, Tables, or CS2.',
    target: 5,
    rewardGc: 1_000,
    metric: 'distinct_games',
    playRoute: '/',
    playLabel: 'Explore Lobby',
    accent: '#c084fc',
    icon: 'variety',
  },
  {
    id: 'weekly-wins-20',
    track: 'weekly',
    title: 'Win 20 Rounds',
    description: 'Finish twenty practice rounds in profit this week.',
    target: 20,
    rewardGc: 1_250,
    metric: 'total_wins',
    playRoute: '/mines',
    playLabel: 'Play Mines',
    accent: '#00e701',
    icon: 'wins',
  },
] as const

export const LIFETIME_MISSIONS: readonly MissionDefinition[] = [
  {
    id: 'life-rounds-100',
    track: 'lifetime',
    title: 'First 100 Rounds',
    description: 'Complete one hundred practice rounds across the GamPo simulator.',
    target: 100,
    rewardGc: 2_000,
    metric: 'total_rounds',
    playRoute: '/slots',
    playLabel: 'Play Slots',
    accent: '#38bdf8',
    icon: 'rounds',
  },
  {
    id: 'life-hit-35x',
    track: 'lifetime',
    title: 'Hit a 35×+ Mega Win',
    description: 'Land a single practice multiplier of 35.00× or higher on any game.',
    target: 1,
    rewardGc: 2_500,
    metric: 'hit_35x',
    playRoute: '/crash',
    playLabel: 'Hunt Mega Win',
    accent: '#a855f7',
    icon: 'mult',
  },
  {
    id: 'life-volume-50000',
    track: 'lifetime',
    title: 'Reach 50,000 Practice Volume',
    description: 'Accumulate 50,000 GC in lifetime virtual practice wagers.',
    target: 50_000,
    rewardGc: 3_000,
    metric: 'wagered_gc',
    playRoute: '/vip',
    playLabel: 'View VIP Club',
    accent: '#f5c451',
    icon: 'wager',
    unit: 'gc',
  },
  {
    id: 'life-10-games',
    track: 'lifetime',
    title: 'Try 10 Distinct Games',
    description: 'Experience ten different games across the GamPo catalog.',
    target: 10,
    rewardGc: 1_500,
    metric: 'distinct_games',
    playRoute: '/',
    playLabel: 'Explore Catalog',
    accent: '#00e701',
    icon: 'variety',
  },
  {
    id: 'life-streak-3',
    track: 'lifetime',
    title: 'Claim 3 Daily Streaks',
    description: 'Claim three rewards on the 7-Day Practice Streak Ladder.',
    target: 3,
    rewardGc: 1_200,
    metric: 'streak_claims',
    playRoute: '/missions',
    playLabel: 'Streak Ladder',
    accent: '#fb923c',
    icon: 'streak',
  },
  {
    id: 'life-unlock-relic',
    track: 'lifetime',
    title: 'Unlock Any Trophy Relic',
    description: 'Trigger a Mega, Super, or Epic milestone hit to earn your first Relic.',
    target: 1,
    rewardGc: 2_000,
    metric: 'unlocked_relics',
    playRoute: '/vip',
    playLabel: 'Relics Vault',
    accent: '#e879f9',
    icon: 'relic',
  },
] as const

export const ALL_MISSIONS: readonly MissionDefinition[] = [
  ...DAILY_MISSIONS,
  ...WEEKLY_MISSIONS,
  ...LIFETIME_MISSIONS,
]

export type MasteryBadgeMetric =
  | 'hit_15x'
  | 'hit_35x'
  | 'hit_100x'
  | 'total_rounds'
  | 'distinct_slots'
  | 'table_wins'
  | 'streak_claims'
  | 'unlocked_relics'

export type MasteryBadgeTier = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond'

export interface MasteryBadgeDef {
  id: string
  title: string
  description: string
  metric: MasteryBadgeMetric
  target: number
  rewardGc: number
  vipXpReward: number
  tier: MasteryBadgeTier
  accentHex: string
  playRoute: string
  playLabel: string
}

export interface MasteryBadgeProgress {
  current: number
  target: number
  pct: number
  unlocked: boolean
}

export interface MasteryBadgeEvalContext {
  rounds?: readonly LedgerEntry[]
  totalStreakClaims?: number
  unlockedRelicsCount?: number
}

export const MASTERY_BADGES: readonly MasteryBadgeDef[] = [
  {
    id: 'first-big-win',
    title: 'First Big Win',
    description: 'Land a single practice multiplier of 15× or higher on any floor game.',
    metric: 'hit_15x',
    target: 1,
    rewardGc: 300,
    vipXpReward: 50,
    tier: 'silver',
    accentHex: '#38bdf8',
    playRoute: '/slots',
    playLabel: 'Play Slots',
  },
  {
    id: 'first-mega-win',
    title: 'First Mega Win',
    description: 'Score a single practice return of 35× or higher to join the Mega tier.',
    metric: 'hit_35x',
    target: 1,
    rewardGc: 750,
    vipXpReward: 150,
    tier: 'gold',
    accentHex: '#f5c451',
    playRoute: '/crash',
    playLabel: 'Play Crash',
  },
  {
    id: 'century-club',
    title: 'Century 100× Club',
    description: 'Hit an iconic 100× or higher practice multiplier on a single settled round.',
    metric: 'hit_100x',
    target: 1,
    rewardGc: 1_500,
    vipXpReward: 300,
    tier: 'diamond',
    accentHex: '#c084fc',
    playRoute: '/limbo',
    playLabel: 'Play Limbo',
  },
  {
    id: 'bonus-hunter',
    title: 'Bonus Hunter',
    description: 'Complete 100 total settled practice rounds across the simulator floor.',
    metric: 'total_rounds',
    target: 100,
    rewardGc: 500,
    vipXpReward: 100,
    tier: 'silver',
    accentHex: '#00e701',
    playRoute: '/slots',
    playLabel: 'Play Floor',
  },
  {
    id: 'slot-explorer',
    title: 'Slot Explorer',
    description: 'Spin 5 distinct slot games across GamPo’s standalone and studio catalog.',
    metric: 'distinct_slots',
    target: 5,
    rewardGc: 600,
    vipXpReward: 120,
    tier: 'gold',
    accentHex: '#fb923c',
    playRoute: '/slots',
    playLabel: 'Explore Slots',
  },
  {
    id: 'table-strategist',
    title: 'Table Strategist',
    description: 'Record 10 winning table rounds across Blackjack, Baccarat, Poker, or Roulette.',
    metric: 'table_wins',
    target: 10,
    rewardGc: 500,
    vipXpReward: 100,
    tier: 'silver',
    accentHex: '#38bdf8',
    playRoute: '/blackjack',
    playLabel: 'Play Tables',
  },
  {
    id: 'streak-champion',
    title: 'Streak Champion',
    description: 'Claim 3 daily practice check-ins on the 7-Day Streak Ladder.',
    metric: 'streak_claims',
    target: 3,
    rewardGc: 600,
    vipXpReward: 150,
    tier: 'gold',
    accentHex: '#f59e0b',
    playRoute: '/missions',
    playLabel: 'Daily Streak',
  },
  {
    id: 'relic-collector',
    title: 'Relic Collector',
    description: 'Unlock 3 permanent Trophy Relics from Mega, Super, or Epic hits.',
    metric: 'unlocked_relics',
    target: 3,
    rewardGc: 1_000,
    vipXpReward: 250,
    tier: 'platinum',
    accentHex: '#e879f9',
    playRoute: '/vip',
    playLabel: 'Relics Vault',
  },
] as const

export interface UnlockedRelic {
  id: string
  tier: 'mega' | 'super' | 'epic'
  relicTitle: string
  gameSlug: string
  gameTitle: string
  multiplier: number
  payoutGc: number
  bonusGc: number
  bonusVipXp: number
  unlockedAt: number
}

export interface ChestRewardPayload {
  id: string
  title: string
  subtitle: string
  tierLabel: string
  accentHex: string
  gcReward: number
  vipXpReward?: number
  relicTitle?: string | null
  allowMultiplierSpin?: boolean
}

export interface ProgressionToast {
  id: string
  kind: 'mission' | 'relic'
  title: string
  subtitle: string
  accentHex: string
  rewardGc?: number
  vipXp?: number
  missionTrack?: MissionTrack
  missionId?: string
  relicTitle?: string | null
  multiplier?: number
  createdAt: number
}

export function getUtcDayKey(now = Date.now()): string {
  const safe = Number.isFinite(now) ? now : Date.now()
  return new Date(safe).toISOString().slice(0, 10)
}

export function getIsoWeekKey(now = Date.now()): string {
  const safe = Number.isFinite(now) ? now : Date.now()
  const d = new Date(safe)
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const dayNum = utc.getUTCDay() || 7
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1))
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7)
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`
}

function getPreviousUtcDayKey(now = Date.now()): string {
  const safe = Number.isFinite(now) ? now : Date.now()
  return getUtcDayKey(safe - DAY_MS)
}

export function canClaimDailyStreak(lastStreakClaimDay: string | null, now = Date.now()): boolean {
  if (!lastStreakClaimDay) return true
  return lastStreakClaimDay !== getUtcDayKey(now)
}

export function getEffectiveStreakDay(
  streakDays: number,
  lastStreakClaimDay: string | null,
  now = Date.now(),
): number {
  const safeStreak = Number.isFinite(streakDays) ? Math.max(0, Math.min(7, Math.floor(streakDays))) : 0
  if (!lastStreakClaimDay || safeStreak === 0) return 0
  const today = getUtcDayKey(now)
  const yesterday = getPreviousUtcDayKey(now)
  if (lastStreakClaimDay === today || lastStreakClaimDay === yesterday) {
    return safeStreak
  }
  return 0
}

function safeEffectiveVolume(totalWagered: number, bonusXp = 0): number {
  const base = Number.isFinite(totalWagered) && totalWagered > 0 ? totalWagered : 0
  const bonus = Number.isFinite(bonusXp) && bonusXp > 0 ? bonusXp : 0
  return round2(base + bonus)
}

export function getVipTierForWagered(totalWagered: number, bonusXp = 0): VipTierDef {
  const safe = safeEffectiveVolume(totalWagered, bonusXp)
  let current = VIP_TIERS[0]
  for (const tier of VIP_TIERS) {
    if (safe >= tier.minWagered) current = tier
  }
  return current
}

export function getNextVipTier(totalWagered: number, bonusXp = 0): VipTierDef | null {
  const current = getVipTierForWagered(totalWagered, bonusXp)
  const idx = VIP_TIERS.findIndex((t) => t.id === current.id)
  if (idx < 0 || idx >= VIP_TIERS.length - 1) return null
  return VIP_TIERS[idx + 1]
}

export function getVipProgress(
  totalWagered: number,
  bonusXp = 0,
): {
  current: VipTierDef
  next: VipTierDef | null
  progressPct: number
  remainingGc: number
  effectiveVolumeGc: number
} {
  const safe = safeEffectiveVolume(totalWagered, bonusXp)
  const current = getVipTierForWagered(totalWagered, bonusXp)
  const next = getNextVipTier(totalWagered, bonusXp)
  if (!next) {
    return {
      current,
      next: null,
      progressPct: 100,
      remainingGc: 0,
      effectiveVolumeGc: safe,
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
    effectiveVolumeGc: safe,
  }
}

export function computePendingRakeback(
  totalWagered: number,
  claimedRakebackWagered: number,
  bonusXp = 0,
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
  const tier = getVipTierForWagered(safeWagered, bonusXp)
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

interface AggregatedRoundStats {
  slotSpins: number
  tableWins: number
  hit5xCount: number
  hit15xCount: number
  hit35xCount: number
  hit100xCount: number
  caseOpens: number
  originalsPlayed: number
  wageredGc: number
  totalRounds: number
  totalWins: number
  distinctGamesCount: number
  distinctSlotGamesCount: number
}

function aggregateRoundStats(
  rounds: readonly LedgerEntry[],
  track: MissionTrack,
  now: number,
  context?: MissionEvalContext,
): AggregatedRoundStats {
  const dayKey = getUtcDayKey(now)
  const weekKey = getIsoWeekKey(now)

  let slotSpins = 0
  let tableWins = 0
  let hit5xCount = 0
  let hit15xCount = 0
  let hit35xCount = 0
  let hit100xCount = 0
  let caseOpensFromHistory = 0
  let originalsPlayed = 0
  let historyWagered = 0
  let totalRounds = 0
  let totalWins = 0
  const distinctGames = new Set<string>()
  const distinctSlotGames = new Set<string>()
  let sawGenericSlotWithoutMeta = false
  let hasOlderEntries = false

  let pendingStake: { amount: number; game?: GameSlug } | null = null

  for (const entry of rounds) {
    const ts = Number.isFinite(entry.createdAt) ? entry.createdAt : now
    if (track === 'daily' && getUtcDayKey(ts) !== dayKey) {
      hasOlderEntries = true
      continue
    }
    if (track === 'weekly' && getIsoWeekKey(ts) !== weekKey) {
      hasOlderEntries = true
      continue
    }

    if (entry.game) distinctGames.add(entry.game)
    const catalogEntry = entry.game ? catalogBySlug[entry.game] : undefined
    if (catalogEntry?.category === 'slots' && entry.game) {
      const metaSlotKey =
        (typeof entry.meta?.templateId === 'string' && entry.meta.templateId.trim()) ||
        (typeof entry.meta?.slotId === 'string' && entry.meta.slotId.trim()) ||
        ''
      if (metaSlotKey) {
        distinctSlotGames.add(metaSlotKey)
      } else if (entry.game !== 'slots') {
        distinctSlotGames.add(entry.game)
      } else {
        sawGenericSlotWithoutMeta = true
      }
    }

    if (entry.kind === 'stake') {
      const stakeAmt = Math.abs(entry.amount)
      historyWagered += stakeAmt
      totalRounds += 1
      pendingStake = { amount: stakeAmt, game: entry.game }

      if (catalogEntry?.category === 'slots') slotSpins += 1
      if (catalogEntry?.category === 'originals') originalsPlayed += 1
      if (entry.game === 'cases') caseOpensFromHistory += 1
    } else if (entry.kind === 'return') {
      const returnAmt = entry.amount
      const gameSlug = entry.game ?? pendingStake?.game
      const returnCat = gameSlug ? catalogBySlug[gameSlug]?.category : undefined
      const stakeAmt = pendingStake?.amount ?? 0
      const hadPendingStake = pendingStake !== null
      pendingStake = null

      if (!hadPendingStake) {
        totalRounds += 1
      }

      if (returnCat === 'tables' && returnAmt > 0) {
        tableWins += 1
      }

      const metaMult = Number(entry.meta?.multiplier)
      const derivedMult = stakeAmt > 0 ? returnAmt / stakeAmt : 0
      const effectiveMult = Number.isFinite(metaMult) && metaMult > 0 ? metaMult : derivedMult

      if (returnAmt > 0 && (stakeAmt === 0 || returnAmt >= stakeAmt)) {
        totalWins += 1
      }
      if (effectiveMult >= 5) hit5xCount += 1
      if (effectiveMult >= 15) hit15xCount += 1
      if (effectiveMult >= 35) hit35xCount += 1
      if (effectiveMult >= 100) hit100xCount += 1
    }
  }

  const casesOpenedCount = context?.casesOpenedCount ?? walletStore.getState().casesOpenedCount
  const totalWagered = context?.totalWagered ?? walletStore.getState().totalWagered

  const caseOpens =
    track === 'lifetime' || !hasOlderEntries
      ? Math.max(caseOpensFromHistory, casesOpenedCount)
      : caseOpensFromHistory

  const wageredGc =
    track === 'lifetime'
      ? round2(Math.max(historyWagered, totalWagered))
      : round2(historyWagered)

  const distinctSlotGamesCount =
    distinctSlotGames.size > 0 ? distinctSlotGames.size : sawGenericSlotWithoutMeta ? 1 : 0

  return {
    slotSpins,
    tableWins,
    hit5xCount,
    hit15xCount,
    hit35xCount,
    hit100xCount,
    caseOpens,
    originalsPlayed,
    wageredGc,
    totalRounds,
    totalWins,
    distinctGamesCount: distinctGames.size,
    distinctSlotGamesCount,
  }
}

export function evaluateBadgeProgress(
  badge: MasteryBadgeDef,
  ctx?: MasteryBadgeEvalContext,
): MasteryBadgeProgress {
  const rounds = ctx?.rounds ?? walletStore.getState().history
  const stats = aggregateRoundStats(rounds, 'lifetime', Date.now())

  let raw = 0
  switch (badge.metric) {
    case 'hit_15x':
      raw = stats.hit15xCount
      break
    case 'hit_35x':
      raw = stats.hit35xCount
      break
    case 'hit_100x':
      raw = stats.hit100xCount
      break
    case 'total_rounds':
      raw = stats.totalRounds
      break
    case 'distinct_slots':
      raw = stats.distinctSlotGamesCount
      break
    case 'table_wins':
      raw = stats.tableWins
      break
    case 'streak_claims':
      raw = ctx?.totalStreakClaims ?? progressionStore.getState().totalStreakClaims
      break
    case 'unlocked_relics':
      raw = ctx?.unlockedRelicsCount ?? progressionStore.getState().unlockedRelics.length
      break
  }

  const target = Math.max(1, badge.target)
  const current = round2(Math.max(0, raw))
  const clamped = Math.min(target, current)
  const pct = Math.min(100, Math.round((clamped / target) * 100))
  return {
    current,
    target,
    pct,
    unlocked: current >= target,
  }
}

export function evaluateMissionProgress(
  mission: MissionDefinition,
  rounds: readonly LedgerEntry[],
  now = Date.now(),
  context?: MissionEvalContext,
): MissionProgress {
  const stats = aggregateRoundStats(rounds, mission.track, now, context)

  let raw = 0
  switch (mission.metric) {
    case 'slot_spins':
      raw = stats.slotSpins
      break
    case 'table_wins':
      raw = stats.tableWins
      break
    case 'hit_5x':
      raw = stats.hit5xCount
      break
    case 'case_opens':
      raw = stats.caseOpens
      break
    case 'originals_played':
      raw = stats.originalsPlayed
      break
    case 'wagered_gc':
      raw = stats.wageredGc
      break
    case 'total_rounds':
      raw = stats.totalRounds
      break
    case 'hit_15x':
      raw = stats.hit15xCount
      break
    case 'distinct_games':
      raw = stats.distinctGamesCount
      break
    case 'total_wins':
      raw = stats.totalWins
      break
    case 'hit_35x':
      raw = stats.hit35xCount
      break
    case 'streak_claims':
      raw = context?.totalStreakClaims ?? progressionStore.getState().totalStreakClaims
      break
    case 'unlocked_relics':
      raw = context?.unlockedRelicsCount ?? progressionStore.getState().unlockedRelics.length
      break
  }

  const target = Math.max(1, mission.target)
  const current = round2(Math.max(0, raw))
  const clamped = Math.min(target, current)
  const pct = Math.min(100, Math.round((clamped / target) * 100))
  return {
    current,
    target,
    pct,
    ready: current >= target,
  }
}

export function isMissionClaimed(
  track: MissionTrack,
  missionId: string,
  state: Pick<
    PersistedProgression,
    'claimedMissions' | 'claimedWeeklyMissions' | 'claimedLifetimeMissions'
  >,
  now = Date.now(),
): boolean {
  if (track === 'daily') {
    return state.claimedMissions[missionId] === getUtcDayKey(now)
  }
  if (track === 'weekly') {
    return state.claimedWeeklyMissions[missionId] === getIsoWeekKey(now)
  }
  return state.claimedLifetimeMissions.includes(missionId)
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
  claimedWeeklyMissions: Record<string, string>
  claimedLifetimeMissions: string[]
  claimedBadges: string[]
  boostedChestIds: string[]
  lastPracticeRainAt: number | null
  practiceRainCount: number
  totalRewardsClaimedGc: number
  streakDays: number
  lastStreakClaimDay: string | null
  totalStreakClaims: number
  bonusVipXp: number
  unlockedRelics: UnlockedRelic[]
  awardedMilestoneKeys: string[]
}

export interface ProgressionState extends PersistedProgression {
  pendingToasts: ProgressionToast[]
  activeChestReward: ChestRewardPayload | null
  claimRakeback: (now?: number) => ClaimResult
  claimDailyReload: (now?: number) => ClaimResult
  claimTierBonus: (tierId: VipTierId, now?: number) => ClaimResult
  claimMission: (missionId: string, rewardGc: number, now?: number) => ClaimResult
  claimTrackedMission: (
    track: MissionTrack,
    missionId: string,
    rewardGc: number,
    now?: number,
  ) => ClaimResult
  claimAllMissions: (
    ready: Array<{ track: MissionTrack; id: string; rewardGc: number }>,
    now?: number,
  ) => { ok: boolean; claimedCount: number; totalGc: number }
  claimDailyStreak: (now?: number) => ClaimResult & { streakDay: number }
  claimPracticeRain: (now?: number) => ClaimResult
  claimBadge: (badgeId: string, rewardGc: number, vipXpReward?: number) => ClaimResult
  applyChestSpinBoost: (
    chestId: string,
    multiplier: number,
    baseGc: number,
    baseVipXp?: number,
  ) => { applied: boolean; extraGc: number; extraVipXp: number }
  recordMilestoneWin: (params: {
    roundKey: string
    gameSlug: string
    gameTitle: string
    multiplier: number
    payoutGc: number
  }) => { awarded: boolean; bonusGc: number; bonusVipXp: number; relic: UnlockedRelic | null }
  pushProgressionToast: (
    toast: Omit<ProgressionToast, 'id' | 'createdAt'> & { id?: string; createdAt?: number },
  ) => void
  dismissProgressionToast: (id: string) => void
  openChestModal: (payload: ChestRewardPayload) => void
  closeChestModal: () => void
  resetProgression: () => void
}

const DEFAULT_PROGRESSION: PersistedProgression = {
  claimedRakebackWagered: 0,
  totalRakebackClaimedGc: 0,
  lastDailyReloadAt: null,
  dailyReloadCount: 0,
  claimedTierBonuses: [],
  claimedMissions: {},
  claimedWeeklyMissions: {},
  claimedLifetimeMissions: [],
  claimedBadges: [],
  boostedChestIds: [],
  lastPracticeRainAt: null,
  practiceRainCount: 0,
  totalRewardsClaimedGc: 0,
  streakDays: 0,
  lastStreakClaimDay: null,
  totalStreakClaims: 0,
  bonusVipXp: 0,
  unlockedRelics: [],
  awardedMilestoneKeys: [],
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

let progToastSeq = 0
function nextProgressionToastId(now: number): string {
  progToastSeq += 1
  return `pt-${now.toString(36)}-${progToastSeq}`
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

function sanitizeStringRecord(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof key === 'string' && typeof value === 'string' && key.trim()) {
        out[key] = value
      }
    }
  }
  return out
}

function sanitizeStringArray(raw: unknown, maxLen?: number): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
    if (maxLen !== undefined && out.length >= maxLen) break
  }
  return out
}

function sanitizeUnlockedRelics(raw: unknown): UnlockedRelic[] {
  if (!Array.isArray(raw)) return []
  const out: UnlockedRelic[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<UnlockedRelic>
    const tier = rec.tier
    if (tier !== 'mega' && tier !== 'super' && tier !== 'epic') continue
    if (typeof rec.id !== 'string' || !rec.id.trim()) continue
    out.push({
      id: rec.id,
      tier,
      relicTitle: typeof rec.relicTitle === 'string' && rec.relicTitle ? rec.relicTitle : 'Trophy Relic',
      gameSlug: typeof rec.gameSlug === 'string' ? rec.gameSlug : 'slots',
      gameTitle: typeof rec.gameTitle === 'string' ? rec.gameTitle : 'Practice Game',
      multiplier: sanitizeFiniteNonNeg(rec.multiplier),
      payoutGc: sanitizeFiniteNonNeg(rec.payoutGc),
      bonusGc: sanitizeFiniteNonNeg(rec.bonusGc),
      bonusVipXp: Math.floor(sanitizeFiniteNonNeg(rec.bonusVipXp)),
      unlockedAt: sanitizeTimestamp(rec.unlockedAt) ?? Date.now(),
    })
    if (out.length >= MAX_UNLOCKED_RELICS) break
  }
  return out
}

function loadProgression(): PersistedProgression {
  const stored = readStorage<Partial<PersistedProgression> | null>(PROGRESSION_STORAGE_KEY, null)
  if (!stored || typeof stored !== 'object') {
    return {
      ...DEFAULT_PROGRESSION,
      claimedTierBonuses: [],
      claimedMissions: {},
      claimedWeeklyMissions: {},
      claimedLifetimeMissions: [],
      claimedBadges: [],
      boostedChestIds: [],
      unlockedRelics: [],
      awardedMilestoneKeys: [],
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

  const rawStreak = Math.floor(sanitizeFiniteNonNeg(stored.streakDays))
  const lastStreakClaimDay =
    typeof stored.lastStreakClaimDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(stored.lastStreakClaimDay)
      ? stored.lastStreakClaimDay
      : null

  return {
    claimedRakebackWagered: sanitizeFiniteNonNeg(stored.claimedRakebackWagered),
    totalRakebackClaimedGc: sanitizeFiniteNonNeg(stored.totalRakebackClaimedGc),
    lastDailyReloadAt: sanitizeTimestamp(stored.lastDailyReloadAt),
    dailyReloadCount: Math.floor(sanitizeFiniteNonNeg(stored.dailyReloadCount)),
    claimedTierBonuses,
    claimedMissions: sanitizeStringRecord(stored.claimedMissions),
    claimedWeeklyMissions: sanitizeStringRecord(stored.claimedWeeklyMissions),
    claimedLifetimeMissions: sanitizeStringArray(stored.claimedLifetimeMissions),
    claimedBadges: sanitizeStringArray(stored.claimedBadges),
    boostedChestIds: sanitizeStringArray(stored.boostedChestIds, MAX_BOOSTED_CHEST_IDS),
    lastPracticeRainAt: sanitizeTimestamp(stored.lastPracticeRainAt),
    practiceRainCount: Math.floor(sanitizeFiniteNonNeg(stored.practiceRainCount)),
    totalRewardsClaimedGc: sanitizeFiniteNonNeg(stored.totalRewardsClaimedGc),
    streakDays: Math.min(7, rawStreak),
    lastStreakClaimDay,
    totalStreakClaims: Math.floor(sanitizeFiniteNonNeg(stored.totalStreakClaims)),
    bonusVipXp: Math.floor(sanitizeFiniteNonNeg(stored.bonusVipXp)),
    unlockedRelics: sanitizeUnlockedRelics(stored.unlockedRelics),
    awardedMilestoneKeys: sanitizeStringArray(stored.awardedMilestoneKeys, MAX_AWARDED_MILESTONE_KEYS),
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
    claimedWeeklyMissions: state.claimedWeeklyMissions,
    claimedLifetimeMissions: state.claimedLifetimeMissions,
    claimedBadges: state.claimedBadges,
    boostedChestIds: state.boostedChestIds,
    lastPracticeRainAt: state.lastPracticeRainAt,
    practiceRainCount: state.practiceRainCount,
    totalRewardsClaimedGc: state.totalRewardsClaimedGc,
    streakDays: state.streakDays,
    lastStreakClaimDay: state.lastStreakClaimDay,
    totalStreakClaims: state.totalStreakClaims,
    bonusVipXp: state.bonusVipXp,
    unlockedRelics: state.unlockedRelics,
    awardedMilestoneKeys: state.awardedMilestoneKeys,
  }
}

const initialProgression = loadProgression()

export const progressionStore = create<ProgressionState>((set, get) => ({
  ...initialProgression,
  pendingToasts: [],
  activeChestReward: null,

  claimRakeback(now = Date.now()) {
    const totalWagered = walletStore.getState().totalWagered
    const state = get()
    const { rakebackGc, tier } = computePendingRakeback(
      totalWagered,
      state.claimedRakebackWagered,
      state.bonusVipXp,
    )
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
    const effectiveVolume = safeEffectiveVolume(walletStore.getState().totalWagered, state.bonusVipXp)
    if (effectiveVolume < tier.minWagered) {
      return {
        ok: false,
        amountGc: 0,
        reason: `Reach ${tier.minWagered.toLocaleString('en-US')} GC VIP progress to unlock ${tier.name}.`,
      }
    }

    const credited = walletStore.getState().claimPracticeCredits(tier.levelUpBonusGc)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit level-up chest.' }
    }

    const allowMultiplierSpin =
      tierId === 'gold' || tierId === 'platinum' || tierId === 'diamond'
    const chestPayload: ChestRewardPayload = {
      id: `vip-chest-${tierId}-${now}`,
      title: `${tier.name} Level-Up Chest`,
      subtitle: `Unlocked at ${tier.minWagered.toLocaleString('en-US')} GC VIP progress.`,
      tierLabel: `${tier.name.toUpperCase()} VIP CHEST`,
      accentHex: tier.accent,
      gcReward: tier.levelUpBonusGc,
      ...(allowMultiplierSpin ? { allowMultiplierSpin: true } : {}),
    }

    set({
      claimedTierBonuses: [...state.claimedTierBonuses, tierId],
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + tier.levelUpBonusGc),
      activeChestReward: chestPayload,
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

  claimTrackedMission(track, missionId, rewardGc, now = Date.now()) {
    if (track === 'daily') {
      return get().claimMission(missionId, rewardGc, now)
    }

    const trimmedId = String(missionId ?? '').trim()
    const amount = round2(Number(rewardGc))
    if (!trimmedId || !Number.isFinite(amount) || amount <= 0) {
      return { ok: false, amountGc: 0, reason: 'Invalid mission reward.' }
    }

    const state = get()
    if (track === 'weekly') {
      const weekKey = getIsoWeekKey(now)
      if (state.claimedWeeklyMissions[trimmedId] === weekKey) {
        return { ok: false, amountGc: 0, reason: 'Weekly mission already claimed this week.' }
      }
      const credited = walletStore.getState().claimPracticeCredits(amount)
      if (!credited) {
        return { ok: false, amountGc: 0, reason: 'Unable to credit weekly mission reward.' }
      }
      set({
        claimedWeeklyMissions: {
          ...state.claimedWeeklyMissions,
          [trimmedId]: weekKey,
        },
        totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + amount),
      })
      pushRewardToast('Weekly Quest Complete', amount, now)
      return { ok: true, amountGc: amount }
    }

    // Lifetime milestone
    if (state.claimedLifetimeMissions.includes(trimmedId)) {
      return { ok: false, amountGc: 0, reason: 'Lifetime milestone already claimed.' }
    }
    const credited = walletStore.getState().claimPracticeCredits(amount)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit lifetime milestone reward.' }
    }
    set({
      claimedLifetimeMissions: [...state.claimedLifetimeMissions, trimmedId],
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + amount),
    })
    pushRewardToast('Lifetime Milestone Complete', amount, now)
    return { ok: true, amountGc: amount }
  },

  claimAllMissions(ready, now = Date.now()) {
    if (!Array.isArray(ready) || ready.length === 0) {
      return { ok: false, claimedCount: 0, totalGc: 0 }
    }

    const state = get()
    const dayKey = getUtcDayKey(now)
    const weekKey = getIsoWeekKey(now)

    const nextDaily = { ...state.claimedMissions }
    const nextWeekly = { ...state.claimedWeeklyMissions }
    const nextLifetime = [...state.claimedLifetimeMissions]
    const lifetimeSet = new Set(nextLifetime)

    let claimedCount = 0
    let totalGc = 0

    for (const item of ready) {
      const trimmedId = String(item?.id ?? '').trim()
      const amount = round2(Number(item?.rewardGc))
      if (!trimmedId || !Number.isFinite(amount) || amount <= 0) continue

      if (item.track === 'daily') {
        if (nextDaily[trimmedId] === dayKey) continue
        nextDaily[trimmedId] = dayKey
      } else if (item.track === 'weekly') {
        if (nextWeekly[trimmedId] === weekKey) continue
        nextWeekly[trimmedId] = weekKey
      } else if (item.track === 'lifetime') {
        if (lifetimeSet.has(trimmedId)) continue
        lifetimeSet.add(trimmedId)
        nextLifetime.push(trimmedId)
      } else {
        continue
      }

      claimedCount += 1
      totalGc = round2(totalGc + amount)
    }

    if (claimedCount === 0 || totalGc <= 0) {
      return { ok: false, claimedCount: 0, totalGc: 0 }
    }

    const credited = walletStore.getState().claimPracticeCredits(totalGc)
    if (!credited) {
      return { ok: false, claimedCount: 0, totalGc: 0 }
    }

    set({
      claimedMissions: nextDaily,
      claimedWeeklyMissions: nextWeekly,
      claimedLifetimeMissions: nextLifetime,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + totalGc),
    })

    pushRewardToast(
      claimedCount === 1 ? 'Mission Reward Claimed' : `${claimedCount} Missions Claimed`,
      totalGc,
      now,
    )

    return { ok: true, claimedCount, totalGc }
  },

  claimDailyStreak(now = Date.now()) {
    const state = get()
    const todayKey = getUtcDayKey(now)
    if (state.lastStreakClaimDay === todayKey) {
      return {
        ok: false,
        amountGc: 0,
        streakDay: state.streakDays,
        reason: 'Daily practice streak already claimed today.',
      }
    }

    const yesterdayKey = getPreviousUtcDayKey(now)
    const nextDay =
      state.lastStreakClaimDay === yesterdayKey
        ? state.streakDays >= 7
          ? 1
          : state.streakDays + 1
        : 1

    const rewardGc = DAILY_STREAK_REWARDS[nextDay - 1]
    const credited = walletStore.getState().claimPracticeCredits(rewardGc)
    if (!credited) {
      return {
        ok: false,
        amountGc: 0,
        streakDay: state.streakDays,
        reason: 'Unable to credit daily streak reward.',
      }
    }

    const chestTierLabel =
      nextDay === 7
        ? 'DAY 7 MEGA CHEST'
        : nextDay === 5
          ? 'DAY 5 GOLD CHEST'
          : nextDay === 3
            ? 'DAY 3 SILVER CHEST'
            : `DAY ${nextDay} STREAK CHEST`

    const chestAccent =
      nextDay === 7
        ? '#c084fc'
        : nextDay >= 5
          ? '#f5c451'
          : nextDay >= 3
            ? '#38bdf8'
            : '#00e701'

    const chestPayload: ChestRewardPayload = {
      id: `streak-${todayKey}-d${nextDay}`,
      title: nextDay === 7 ? '7-Day Mega Streak Vault' : `Day ${nextDay} Practice Streak`,
      subtitle:
        nextDay === 7
          ? 'Full 7-day streak completed! Your next claim begins a fresh ladder.'
          : 'Consecutive daily practice check-in reward unlocked.',
      tierLabel: chestTierLabel,
      accentHex: chestAccent,
      gcReward: rewardGc,
      ...(nextDay === 5 || nextDay === 7 ? { allowMultiplierSpin: true } : {}),
    }

    set({
      streakDays: nextDay,
      lastStreakClaimDay: todayKey,
      totalStreakClaims: state.totalStreakClaims + 1,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + rewardGc),
      activeChestReward: chestPayload,
    })

    pushRewardToast(`Day ${nextDay} Practice Streak`, rewardGc, now)
    return { ok: true, amountGc: rewardGc, streakDay: nextDay }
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

  claimBadge(badgeId, rewardGc, vipXpReward = 0) {
    const trimmedId = String(badgeId ?? '').trim()
    const amount = round2(Number(rewardGc))
    const xp = Math.max(0, Math.round(Number(vipXpReward) || 0))
    if (!trimmedId || !Number.isFinite(amount) || amount <= 0) {
      return { ok: false, amountGc: 0, reason: 'Invalid mastery badge reward.' }
    }

    const state = get()
    if (state.claimedBadges.includes(trimmedId)) {
      return { ok: false, amountGc: 0, reason: 'Mastery badge already claimed.' }
    }

    const credited = walletStore.getState().claimPracticeCredits(amount)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit mastery badge reward.' }
    }

    const now = Date.now()
    const badge = MASTERY_BADGES.find((b) => b.id === trimmedId)
    const chestPayload: ChestRewardPayload | null =
      amount >= 600
        ? {
            id: `badge-${trimmedId}-${now}`,
            title: badge?.title ?? 'Mastery Badge Vault',
            subtitle: badge?.description ?? 'Permanent milestone mastery reward unlocked.',
            tierLabel: 'MASTERY BADGE CHEST',
            accentHex: badge?.accentHex ?? '#f5c451',
            gcReward: amount,
            vipXpReward: xp > 0 ? xp : undefined,
            allowMultiplierSpin: true,
          }
        : null

    set({
      claimedBadges: [...state.claimedBadges, trimmedId],
      bonusVipXp: state.bonusVipXp + xp,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + amount),
      ...(chestPayload ? { activeChestReward: chestPayload } : {}),
    })
    pushRewardToast(badge ? `Mastery Badge: ${badge.title}` : 'Mastery Badge Unlocked', amount, now)
    return { ok: true, amountGc: amount }
  },

  applyChestSpinBoost(chestId, multiplier, baseGc, baseVipXp = 0) {
    const trimmedId = String(chestId ?? '').trim()
    const mult = Number(multiplier)
    const safeBaseGc = round2(Math.max(0, Number(baseGc) || 0))
    const safeBaseXp = Math.max(0, Math.round(Number(baseVipXp) || 0))
    if (!trimmedId || !Number.isFinite(mult) || mult < 1) {
      return { applied: false, extraGc: 0, extraVipXp: 0 }
    }

    const state = get()
    if (state.boostedChestIds.includes(trimmedId)) {
      return { applied: false, extraGc: 0, extraVipXp: 0 }
    }

    const extraGc = mult > 1 ? round2(safeBaseGc * (mult - 1)) : 0
    const extraVipXp = mult > 1 && safeBaseXp > 0 ? Math.round(safeBaseXp * (mult - 1)) : 0

    if (extraGc > 0) {
      const credited = walletStore.getState().claimPracticeCredits(extraGc)
      if (!credited) {
        return { applied: false, extraGc: 0, extraVipXp: 0 }
      }
    }

    set({
      boostedChestIds: [...state.boostedChestIds, trimmedId].slice(-MAX_BOOSTED_CHEST_IDS),
      bonusVipXp: state.bonusVipXp + extraVipXp,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + extraGc),
    })

    if (extraGc > 0) {
      pushRewardToast(`Bonus Wheel Boost (${mult}×)`, extraGc, Date.now())
    }
    return { applied: true, extraGc, extraVipXp }
  },

  recordMilestoneWin(params) {
    const roundKey = String(params?.roundKey ?? '').trim()
    if (!roundKey) {
      return { awarded: false, bonusGc: 0, bonusVipXp: 0, relic: null }
    }

    const state = get()
    if (state.awardedMilestoneKeys.includes(roundKey)) {
      return { awarded: false, bonusGc: 0, bonusVipXp: 0, relic: null }
    }

    const mult = Number(params.multiplier)
    if (!Number.isFinite(mult) || mult <= 0) {
      return { awarded: false, bonusGc: 0, bonusVipXp: 0, relic: null }
    }

    const classification = classifyWinTier(mult)
    if (
      !classification ||
      (classification.tier !== 'mega' &&
        classification.tier !== 'super' &&
        classification.tier !== 'epic')
    ) {
      return { awarded: false, bonusGc: 0, bonusVipXp: 0, relic: null }
    }

    const bonusGc = round2(Math.max(0, Number(classification.bonusGcDrop) || 0))
    const bonusVipXp = Math.max(0, Math.round(Number(classification.bonusVipXp) || 0))

    if (bonusGc > 0) {
      walletStore.getState().claimPracticeCredits(bonusGc)
    }

    const now = Date.now()
    const relic: UnlockedRelic = {
      id: `relic-${roundKey}`,
      tier: classification.tier,
      relicTitle: classification.relicTitle || `${classification.label} Relic`,
      gameSlug: params.gameSlug,
      gameTitle: params.gameTitle,
      multiplier: round2(mult),
      payoutGc: round2(Math.max(0, Number(params.payoutGc) || 0)),
      bonusGc,
      bonusVipXp,
      unlockedAt: now,
    }

    const relicToast: ProgressionToast = {
      id: nextProgressionToastId(now),
      kind: 'relic',
      title: `Relic Unlocked: ${relic.relicTitle}`,
      subtitle: `${relic.gameTitle} · ${relic.multiplier.toFixed(2)}× hit`,
      accentHex: classification.accentHex || '#f5c451',
      rewardGc: bonusGc,
      vipXp: bonusVipXp,
      relicTitle: relic.relicTitle,
      multiplier: relic.multiplier,
      createdAt: now,
    }

    set({
      bonusVipXp: state.bonusVipXp + bonusVipXp,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + bonusGc),
      unlockedRelics: [relic, ...state.unlockedRelics].slice(0, MAX_UNLOCKED_RELICS),
      awardedMilestoneKeys: [...state.awardedMilestoneKeys, roundKey].slice(
        -MAX_AWARDED_MILESTONE_KEYS,
      ),
      pendingToasts: [...state.pendingToasts, relicToast].slice(-MAX_PENDING_TOASTS),
    })

    return { awarded: true, bonusGc, bonusVipXp, relic }
  },

  pushProgressionToast(toast) {
    const now = toast.createdAt ?? Date.now()
    const entry: ProgressionToast = {
      ...toast,
      id: toast.id ?? nextProgressionToastId(now),
      createdAt: now,
    }
    set((state) => ({
      pendingToasts: [...state.pendingToasts, entry].slice(-MAX_PENDING_TOASTS),
    }))
  },

  dismissProgressionToast(id) {
    set((state) => ({
      pendingToasts: state.pendingToasts.filter((t) => t.id !== id),
    }))
  },

  openChestModal(payload) {
    set({ activeChestReward: payload })
  },

  closeChestModal() {
    set({ activeChestReward: null })
  },

  resetProgression() {
    set({
      ...DEFAULT_PROGRESSION,
      claimedTierBonuses: [],
      claimedMissions: {},
      claimedWeeklyMissions: {},
      claimedLifetimeMissions: [],
      claimedBadges: [],
      boostedChestIds: [],
      unlockedRelics: [],
      awardedMilestoneKeys: [],
      pendingToasts: [],
      activeChestReward: null,
    })
  },
}))

progressionStore.subscribe((state) => {
  writeStorage(PROGRESSION_STORAGE_KEY, extractPersisted(state))
})

export const useProgressionStore = progressionStore
