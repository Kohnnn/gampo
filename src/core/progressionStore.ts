import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { catalogBySlug } from './catalog'
import { classifyWinTier } from './bigWinThresholds'
import { round2 } from './format'
import { oddsModeStore, type OddsMode } from './oddsModeStore'
import { walletStore } from './walletStore'
import type { GameCategory, GameSlug, LedgerEntry } from './types'

export const PROGRESSION_STORAGE_KEY = 'gampo_v2_progression'
export const DAILY_RELOAD_GC = 500
export const DAILY_RELOAD_COOLDOWN_MS = 24 * 60 * 60 * 1000
export const WEEKLY_BOOST_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000
export const MONTHLY_BOOST_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000
export const PRACTICE_RAIN_GC = 250
export const PRACTICE_RAIN_COOLDOWN_MS = 10 * 60 * 1000
export const MAX_RAKEBACK_CLAIM_GC = Number.MAX_SAFE_INTEGER
export const DAILY_STREAK_REWARDS = [250, 350, 500, 750, 1000, 1500, 2500] as const
export const APEX_PRESTIGE_BASE_WAGERED = 1_000_000_000
export const APEX_PRESTIGE_STEP_GC = 1_000_000_000
export const PRESTIGE_XP_BONUS_PER_RANK = 0.05
export const PRESTIGE_RAKEBACK_BOOST_PER_RANK = 0.02
export const MAX_EFFECTIVE_RAKEBACK_RATE = 0.5

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

const MAX_UNLOCKED_RELICS = 40
const MAX_AWARDED_MILESTONE_KEYS = 60
const MAX_BOOSTED_CHEST_IDS = 40
const MAX_PENDING_TOASTS = 5
const MAX_WALLET_HISTORY = 500
const MAX_PRESTIGE_LEVEL = 1_000_000
const MAX_PRESTIGE_BULK_ENUM = 500
const DAY_MS = 24 * 60 * 60 * 1000

export function formatCompactGc(value: number, includeUnit = true): string {
  const safe = Number.isFinite(value) ? value : 0
  const sign = safe < 0 ? '-' : ''
  const abs = Math.abs(safe)

  const formatScaled = (scaled: number, suffix: string) => {
    const decimals = scaled >= 100 ? 1 : 2
    const trimmed = scaled.toFixed(decimals).replace(/\.?0+$/, '')
    return `${sign}${trimmed}${suffix}${includeUnit ? ' GC' : ''}`
  }

  if (abs >= 1_000_000_000_000) return formatScaled(abs / 1_000_000_000_000, 'T')
  if (abs >= 1_000_000_000) return formatScaled(abs / 1_000_000_000, 'B')
  if (abs >= 1_000_000) return formatScaled(abs / 1_000_000, 'M')
  if (abs >= 10_000) return formatScaled(abs / 1_000, 'K')

  const plain = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(round2(abs))
  return `${sign}${plain}${includeUnit ? ' GC' : ''}`
}

export type NamedVipTierId =
  | 'bronze'
  | 'silver'
  | 'gold'
  | 'platinum'
  | 'platinum-2'
  | 'platinum-3'
  | 'diamond'
  | 'diamond-2'
  | 'diamond-3'
  | 'diamond-4'
  | 'diamond-5'
  | 'obsidian-1'
  | 'obsidian-2'
  | 'obsidian-3'
  | 'obsidian-4'
  | 'obsidian-5'

export type PrestigeVipTierId = `prestige-${number}`
export type VipTierId = NamedVipTierId | PrestigeVipTierId
export type VipTierGroup = 'core' | 'platinum' | 'diamond' | 'obsidian' | 'prestige'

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
  group: VipTierGroup
  prestigeLevel: number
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
    dailyReloadGc: 500,
    accent: '#d98a4e',
    badgeBg: 'from-amber-700/35 to-orange-950/50',
    group: 'core',
    prestigeLevel: 0,
    perks: [
      '5% Uncapped Virtual Rakeback',
      '500 GC Daily Practice Reload',
      '250 GC Bronze Level-Up Chest',
    ],
  },
  {
    id: 'silver',
    name: 'Silver',
    minWagered: 2_500,
    rakebackRate: 0.075,
    rakebackPct: 7.5,
    levelUpBonusGc: 1_000,
    dailyReloadGc: 1_000,
    accent: '#cbd5e1',
    badgeBg: 'from-slate-300/25 to-slate-800/60',
    group: 'core',
    prestigeLevel: 0,
    perks: [
      '7.5% Uncapped Virtual Rakeback',
      '1,000 GC Daily Practice Reload',
      '1,000 GC Silver Level-Up Chest',
    ],
  },
  {
    id: 'gold',
    name: 'Gold',
    minWagered: 15_000,
    rakebackRate: 0.1,
    rakebackPct: 10,
    levelUpBonusGc: 2_500,
    dailyReloadGc: 2_500,
    accent: '#f5c451',
    badgeBg: 'from-amber-400/25 to-yellow-950/55',
    group: 'core',
    prestigeLevel: 0,
    perks: [
      '10% Uncapped Virtual Rakeback',
      '2,500 GC Daily Practice Reload',
      '2,500 GC Gold Multiplier Chest',
    ],
  },
  {
    id: 'platinum',
    name: 'Platinum I',
    minWagered: 75_000,
    rakebackRate: 0.12,
    rakebackPct: 12,
    levelUpBonusGc: 7_500,
    dailyReloadGc: 5_000,
    accent: '#38bdf8',
    badgeBg: 'from-sky-400/25 to-cyan-950/55',
    group: 'platinum',
    prestigeLevel: 0,
    perks: [
      '12% Uncapped Virtual Rakeback',
      '5,000 GC Daily Practice Reload',
      '7,500 GC Platinum I Chest',
    ],
  },
  {
    id: 'platinum-2',
    name: 'Platinum II',
    minWagered: 200_000,
    rakebackRate: 0.13,
    rakebackPct: 13,
    levelUpBonusGc: 15_000,
    dailyReloadGc: 7_500,
    accent: '#22d3ee',
    badgeBg: 'from-cyan-400/25 to-sky-950/60',
    group: 'platinum',
    prestigeLevel: 0,
    perks: [
      '13% Uncapped Virtual Rakeback',
      '7,500 GC Daily Practice Reload',
      '15,000 GC Platinum II Chest',
    ],
  },
  {
    id: 'platinum-3',
    name: 'Platinum III',
    minWagered: 500_000,
    rakebackRate: 0.14,
    rakebackPct: 14,
    levelUpBonusGc: 30_000,
    dailyReloadGc: 12_000,
    accent: '#06b6d4',
    badgeBg: 'from-teal-400/25 to-cyan-950/60',
    group: 'platinum',
    prestigeLevel: 0,
    perks: [
      '14% Uncapped Virtual Rakeback',
      '12,000 GC Daily Practice Reload',
      '30,000 GC Platinum III Chest',
    ],
  },
  {
    id: 'diamond',
    name: 'Diamond I',
    minWagered: 1_000_000,
    rakebackRate: 0.15,
    rakebackPct: 15,
    levelUpBonusGc: 50_000,
    dailyReloadGc: 20_000,
    accent: '#c084fc',
    badgeBg: 'from-fuchsia-400/25 to-purple-950/60',
    group: 'diamond',
    prestigeLevel: 0,
    perks: [
      '15% Uncapped Virtual Rakeback',
      '20K GC Daily Practice Reload',
      '50K GC Diamond I Crown Chest',
    ],
  },
  {
    id: 'diamond-2',
    name: 'Diamond II',
    minWagered: 2_500_000,
    rakebackRate: 0.16,
    rakebackPct: 16,
    levelUpBonusGc: 100_000,
    dailyReloadGc: 35_000,
    accent: '#a855f7',
    badgeBg: 'from-purple-400/25 to-indigo-950/60',
    group: 'diamond',
    prestigeLevel: 0,
    perks: [
      '16% Uncapped Virtual Rakeback',
      '35K GC Daily Practice Reload',
      '100K GC Diamond II Chest',
    ],
  },
  {
    id: 'diamond-3',
    name: 'Diamond III',
    minWagered: 5_000_000,
    rakebackRate: 0.17,
    rakebackPct: 17,
    levelUpBonusGc: 200_000,
    dailyReloadGc: 60_000,
    accent: '#d946ef',
    badgeBg: 'from-fuchsia-500/25 to-purple-950/65',
    group: 'diamond',
    prestigeLevel: 0,
    perks: [
      '17% Uncapped Virtual Rakeback',
      '60K GC Daily Practice Reload',
      '200K GC Diamond III Chest',
    ],
  },
  {
    id: 'diamond-4',
    name: 'Diamond IV',
    minWagered: 10_000_000,
    rakebackRate: 0.18,
    rakebackPct: 18,
    levelUpBonusGc: 350_000,
    dailyReloadGc: 100_000,
    accent: '#e879f9',
    badgeBg: 'from-fuchsia-400/30 to-violet-950/65',
    group: 'diamond',
    prestigeLevel: 0,
    perks: [
      '18% Uncapped Virtual Rakeback',
      '100K GC Daily Practice Reload',
      '350K GC Diamond IV Chest',
    ],
  },
  {
    id: 'diamond-5',
    name: 'Diamond V',
    minWagered: 25_000_000,
    rakebackRate: 0.19,
    rakebackPct: 19,
    levelUpBonusGc: 750_000,
    dailyReloadGc: 175_000,
    accent: '#f472b6',
    badgeBg: 'from-pink-400/30 to-purple-950/65',
    group: 'diamond',
    prestigeLevel: 0,
    perks: [
      '19% Uncapped Virtual Rakeback',
      '175K GC Daily Practice Reload',
      '750K GC Diamond V Chest',
    ],
  },
  {
    id: 'obsidian-1',
    name: 'Obsidian I',
    minWagered: 50_000_000,
    rakebackRate: 0.2,
    rakebackPct: 20,
    levelUpBonusGc: 1_500_000,
    dailyReloadGc: 250_000,
    accent: '#fb7185',
    badgeBg: 'from-rose-500/30 to-slate-950/80',
    group: 'obsidian',
    prestigeLevel: 0,
    perks: [
      '20% Uncapped Virtual Rakeback',
      '250K GC Daily Practice Reload',
      '1.5M GC Obsidian I Vault Chest',
    ],
  },
  {
    id: 'obsidian-2',
    name: 'Obsidian II',
    minWagered: 100_000_000,
    rakebackRate: 0.21,
    rakebackPct: 21,
    levelUpBonusGc: 3_000_000,
    dailyReloadGc: 400_000,
    accent: '#f43f5e',
    badgeBg: 'from-rose-600/30 to-zinc-950/80',
    group: 'obsidian',
    prestigeLevel: 0,
    perks: [
      '21% Uncapped Virtual Rakeback',
      '400K GC Daily Practice Reload',
      '3M GC Obsidian II Vault Chest',
    ],
  },
  {
    id: 'obsidian-3',
    name: 'Obsidian III',
    minWagered: 250_000_000,
    rakebackRate: 0.22,
    rakebackPct: 22,
    levelUpBonusGc: 6_000_000,
    dailyReloadGc: 650_000,
    accent: '#fb923c',
    badgeBg: 'from-orange-500/30 to-stone-950/80',
    group: 'obsidian',
    prestigeLevel: 0,
    perks: [
      '22% Uncapped Virtual Rakeback',
      '650K GC Daily Practice Reload',
      '6M GC Obsidian III Vault Chest',
    ],
  },
  {
    id: 'obsidian-4',
    name: 'Obsidian IV',
    minWagered: 500_000_000,
    rakebackRate: 0.23,
    rakebackPct: 23,
    levelUpBonusGc: 12_000_000,
    dailyReloadGc: 1_000_000,
    accent: '#f97316',
    badgeBg: 'from-orange-600/30 to-neutral-950/80',
    group: 'obsidian',
    prestigeLevel: 0,
    perks: [
      '23% Uncapped Virtual Rakeback',
      '1M GC Daily Practice Reload',
      '12M GC Obsidian IV Vault Chest',
    ],
  },
  {
    id: 'obsidian-5',
    name: 'Obsidian V',
    minWagered: 1_000_000_000,
    rakebackRate: 0.24,
    rakebackPct: 24,
    levelUpBonusGc: 25_000_000,
    dailyReloadGc: 1_500_000,
    accent: '#ef4444',
    badgeBg: 'from-red-500/35 to-neutral-950/85',
    group: 'obsidian',
    prestigeLevel: 0,
    perks: [
      '24% Uncapped Virtual Rakeback',
      '1.5M GC Daily Practice Reload',
      '25M GC Obsidian V Crown Chest',
    ],
  },
] as const

const VALID_NAMED_TIER_IDS = new Set<string>(VIP_TIERS.map((t) => t.id))

export function parsePrestigeLevel(tierId: string): number | null {
  const match = /^prestige-([1-9]\d*)$/.exec(String(tierId ?? '').trim())
  if (!match) return null
  const level = Number(match[1])
  if (!Number.isSafeInteger(level) || level < 1 || level > MAX_PRESTIGE_LEVEL) return null
  return level
}

export function getPrestigeTierDef(level: number): VipTierDef {
  const n = Math.max(1, Math.min(MAX_PRESTIGE_LEVEL, Math.floor(Number(level) || 1)))
  const minWagered = APEX_PRESTIGE_BASE_WAGERED + n * APEX_PRESTIGE_STEP_GC
  const dailyReloadGc = 2_000_000 + n * 500_000
  const levelUpBonusGc = 35_000_000 + n * 10_000_000
  return {
    id: `prestige-${n}` as PrestigeVipTierId,
    name: `Apex Prestige ★${n}`,
    minWagered,
    rakebackRate: 0.25,
    rakebackPct: 25,
    levelUpBonusGc,
    dailyReloadGc,
    accent: '#fde047',
    badgeBg: 'from-yellow-300/35 via-amber-500/30 to-fuchsia-950/75',
    group: 'prestige',
    prestigeLevel: n,
    perks: [
      '25% Apex Uncapped Virtual Rakeback',
      `${formatCompactGc(dailyReloadGc)} Daily Practice Reload`,
      `${formatCompactGc(levelUpBonusGc)} Prestige ★${n} Chest`,
    ],
  }
}

export function getVipTierById(tierId: string): VipTierDef | null {
  const named = VIP_TIERS.find((t) => t.id === tierId)
  if (named) return named
  const prestigeLevel = parsePrestigeLevel(tierId)
  if (prestigeLevel !== null) return getPrestigeTierDef(prestigeLevel)
  return null
}

function isValidTierId(tierId: unknown): tierId is VipTierId {
  if (typeof tierId !== 'string') return false
  return VALID_NAMED_TIER_IDS.has(tierId) || parsePrestigeLevel(tierId) !== null
}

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
  | 'hit_100x'
  | 'hit_500x'
  | 'hit_1000x'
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
  {
    id: 'life-volume-1m',
    track: 'lifetime',
    title: 'Reach 1M Practice Volume',
    description: 'Cross 1,000,000 GC in lifetime practice wagers to enter Diamond Division.',
    target: 1_000_000,
    rewardGc: 50_000,
    metric: 'wagered_gc',
    playRoute: '/vip',
    playLabel: 'View VIP Club',
    accent: '#c084fc',
    icon: 'wager',
    unit: 'gc',
  },
  {
    id: 'life-volume-10m',
    track: 'lifetime',
    title: 'Reach 10M Practice Volume',
    description: 'Accumulate 10,000,000 GC in cumulative high-roller virtual practice stakes.',
    target: 10_000_000,
    rewardGc: 250_000,
    metric: 'wagered_gc',
    playRoute: '/vip',
    playLabel: 'View VIP Club',
    accent: '#e879f9',
    icon: 'wager',
    unit: 'gc',
  },
  {
    id: 'life-volume-50m',
    track: 'lifetime',
    title: 'Reach 50M Practice Volume',
    description: 'Reach 50,000,000 GC in lifetime practice volume to forge Obsidian status.',
    target: 50_000_000,
    rewardGc: 1_000_000,
    metric: 'wagered_gc',
    playRoute: '/vip',
    playLabel: 'View VIP Club',
    accent: '#fb7185',
    icon: 'wager',
    unit: 'gc',
  },
  {
    id: 'life-volume-250m',
    track: 'lifetime',
    title: 'Reach 250M Practice Volume',
    description: 'Command 250,000,000 GC in lifetime practice stakes across the simulator.',
    target: 250_000_000,
    rewardGc: 4_000_000,
    metric: 'wagered_gc',
    playRoute: '/vip',
    playLabel: 'View VIP Club',
    accent: '#fb923c',
    icon: 'wager',
    unit: 'gc',
  },
  {
    id: 'life-volume-1b',
    track: 'lifetime',
    title: 'Reach 1B Practice Volume',
    description: 'Join the Billion-GC club by reaching 1,000,000,000 GC lifetime practice volume.',
    target: 1_000_000_000,
    rewardGc: 15_000_000,
    metric: 'wagered_gc',
    playRoute: '/vip',
    playLabel: 'View VIP Club',
    accent: '#ef4444',
    icon: 'wager',
    unit: 'gc',
  },
  {
    id: 'life-volume-5b',
    track: 'lifetime',
    title: 'Reach 5B Apex Prestige Volume',
    description: 'Accumulate 5,000,000,000 GC in lifetime virtual volume for Apex Prestige supremacy.',
    target: 5_000_000_000,
    rewardGc: 60_000_000,
    metric: 'wagered_gc',
    playRoute: '/vip',
    playLabel: 'View VIP Club',
    accent: '#fde047',
    icon: 'wager',
    unit: 'gc',
  },
  {
    id: 'life-hit-100x',
    track: 'lifetime',
    title: 'Hit a 100×+ Century Win',
    description: 'Land a single practice multiplier of 100.00× or higher on any floor game.',
    target: 1,
    rewardGc: 25_000,
    metric: 'hit_100x',
    playRoute: '/limbo',
    playLabel: 'Hunt 100×',
    accent: '#c084fc',
    icon: 'mult',
  },
  {
    id: 'life-hit-500x',
    track: 'lifetime',
    title: 'Hit a 500×+ Supernova Win',
    description: 'Score an extraordinary 500.00×+ single-round practice multiplier.',
    target: 1,
    rewardGc: 150_000,
    metric: 'hit_500x',
    playRoute: '/crash',
    playLabel: 'Hunt 500×',
    accent: '#f43f5e',
    icon: 'mult',
  },
  {
    id: 'life-hit-1000x',
    track: 'lifetime',
    title: 'Hit a 1,000×+ Mythic Win',
    description: 'Conquer a legendary 1,000.00×+ single-round multiplier in practice mode.',
    target: 1,
    rewardGc: 500_000,
    metric: 'hit_1000x',
    playRoute: '/limbo',
    playLabel: 'Hunt 1,000×',
    accent: '#fde047',
    icon: 'mult',
  },
] as const

export interface MissionScaleBracket {
  scale: number
  label: string
  shortLabel: string
  accent: string
}

export function getMissionScaleForVolume(effectiveVolumeGc: number): number {
  const safe = Number.isFinite(effectiveVolumeGc) && effectiveVolumeGc > 0 ? effectiveVolumeGc : 0
  if (safe >= 1_000_000_000) return 1_000
  if (safe >= 100_000_000) return 250
  if (safe >= 10_000_000) return 100
  if (safe >= 1_000_000) return 25
  if (safe >= 200_000) return 10
  if (safe >= 15_000) return 3
  return 1
}

export function getMissionScaleBracket(effectiveVolumeGc: number): MissionScaleBracket {
  const scale = getMissionScaleForVolume(effectiveVolumeGc)
  if (scale >= 1_000) {
    return { scale, label: '1,000× APEX PRESTIGE SCALE', shortLabel: '1,000× APEX', accent: '#fde047' }
  }
  if (scale >= 250) {
    return { scale, label: '250× OBSIDIAN SCALE', shortLabel: '250× OBSIDIAN', accent: '#f97316' }
  }
  if (scale >= 100) {
    return { scale, label: '100× HIGH-ROLLER SCALE', shortLabel: '100× DIAMOND+', accent: '#fb7185' }
  }
  if (scale >= 25) {
    return { scale, label: '25× DIAMOND SCALE', shortLabel: '25× DIAMOND', accent: '#c084fc' }
  }
  if (scale >= 10) {
    return { scale, label: '10× PLATINUM SCALE', shortLabel: '10× PLATINUM', accent: '#38bdf8' }
  }
  if (scale >= 3) {
    return { scale, label: '3× GOLD SCALE', shortLabel: '3× GOLD', accent: '#f5c451' }
  }
  return { scale: 1, label: '1× BASE SCALE', shortLabel: '1× BASE', accent: '#94a3b8' }
}

export function getScaledMission(
  def: MissionDefinition,
  effectiveVolumeGc: number,
): MissionDefinition {
  if (def.track === 'lifetime') return def
  const scale = getMissionScaleForVolume(effectiveVolumeGc)
  if (scale <= 1) return def

  const rewardGc = round2(def.rewardGc * scale)
  if (def.unit === 'gc') {
    const target = Math.round(def.target * scale)
    const formattedTarget = formatCompactGc(target, false)
    const periodWord = def.track === 'weekly' ? 'weekly' : 'today'
    return {
      ...def,
      target,
      rewardGc,
      title: `Wager ${formattedTarget} Practice GC`,
      description:
        def.track === 'weekly'
          ? `Build ${formatCompactGc(target)} in ${periodWord} practice volume scaled to your VIP bracket.`
          : `Accumulate ${formatCompactGc(target)} in practice stakes across the casino floor ${periodWord}.`,
    }
  }

  return {
    ...def,
    rewardGc,
  }
}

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
  if (safe >= APEX_PRESTIGE_BASE_WAGERED + APEX_PRESTIGE_STEP_GC) {
    const prestigeLevel = Math.floor((safe - APEX_PRESTIGE_BASE_WAGERED) / APEX_PRESTIGE_STEP_GC)
    return getPrestigeTierDef(prestigeLevel)
  }
  let current = VIP_TIERS[0]
  for (const tier of VIP_TIERS) {
    if (safe >= tier.minWagered) current = tier
  }
  return current
}

export function getNextVipTier(totalWagered: number, bonusXp = 0): VipTierDef {
  const current = getVipTierForWagered(totalWagered, bonusXp)
  if (current.prestigeLevel > 0) {
    return getPrestigeTierDef(current.prestigeLevel + 1)
  }
  const idx = VIP_TIERS.findIndex((t) => t.id === current.id)
  if (idx < 0 || idx >= VIP_TIERS.length - 1) {
    return getPrestigeTierDef(1)
  }
  return VIP_TIERS[idx + 1]
}

export function getUnlockedVipTiers(totalWagered: number, bonusXp = 0): VipTierDef[] {
  const safe = safeEffectiveVolume(totalWagered, bonusXp)
  const unlocked: VipTierDef[] = VIP_TIERS.filter((tier) => safe >= tier.minWagered)
  const current = getVipTierForWagered(totalWagered, bonusXp)
  if (current.prestigeLevel > 0) {
    const count = Math.min(current.prestigeLevel, MAX_PRESTIGE_BULK_ENUM)
    for (let level = 1; level <= count; level += 1) {
      unlocked.push(getPrestigeTierDef(level))
    }
  }
  return unlocked
}

export function getVipProgress(
  totalWagered: number,
  bonusXp = 0,
): {
  current: VipTierDef
  next: VipTierDef
  nextTier: VipTierDef
  prestigeLevel: number
  progressPct: number
  remainingGc: number
  remainingToNextGc: number
  effectiveVolumeGc: number
} {
  const safe = safeEffectiveVolume(totalWagered, bonusXp)
  const current = getVipTierForWagered(totalWagered, bonusXp)
  const next = getNextVipTier(totalWagered, bonusXp)
  const span = Math.max(1, next.minWagered - current.minWagered)
  const progressed = Math.max(0, safe - current.minWagered)
  const remainingGc = round2(Math.max(0, next.minWagered - safe))
  const rawPct = round2(Math.min(100, (progressed / span) * 100))
  const progressPct = remainingGc > 0 ? Math.min(99.9, rawPct) : 99.9
  return {
    current,
    next,
    nextTier: next,
    prestigeLevel: current.prestigeLevel,
    progressPct,
    remainingGc,
    remainingToNextGc: remainingGc,
    effectiveVolumeGc: safe,
  }
}

export function computePendingRakeback(
  totalWagered: number,
  claimedRakebackWagered: number,
  bonusXp = 0,
  prestigeRank = 0,
): {
  unclaimedVolumeGc: number
  rakebackGc: number
  rate: number
  baseRate: number
  prestigeBoostRate: number
  tier: VipTierDef
} {
  const safeWagered = Number.isFinite(totalWagered) && totalWagered > 0 ? totalWagered : 0
  const safeClaimed =
    Number.isFinite(claimedRakebackWagered) && claimedRakebackWagered > 0
      ? Math.min(claimedRakebackWagered, safeWagered)
      : 0
  const tier = getVipTierForWagered(safeWagered, bonusXp)
  const perks = getPrestigePerks(prestigeRank)
  const baseRate = tier.rakebackRate
  const prestigeBoostRate = perks.rakebackBoostRate
  const rate = Math.min(MAX_EFFECTIVE_RAKEBACK_RATE, round4(baseRate + prestigeBoostRate))
  const unclaimedVolumeGc = round2(Math.max(0, safeWagered - safeClaimed))
  const rakebackGc = round2(unclaimedVolumeGc * rate)
  return {
    unclaimedVolumeGc,
    rakebackGc,
    rate,
    baseRate,
    prestigeBoostRate,
    tier,
  }
}

export function getWeeklyBoostRemainingMs(
  lastWeeklyBoostAt: number | null,
  now = Date.now(),
): number {
  if (lastWeeklyBoostAt === null || !Number.isFinite(lastWeeklyBoostAt)) return 0
  const elapsed = now - lastWeeklyBoostAt
  return Math.max(0, WEEKLY_BOOST_COOLDOWN_MS - elapsed)
}

export function isWeeklyBoostReady(
  lastWeeklyBoostAt: number | null,
  now = Date.now(),
): boolean {
  return getWeeklyBoostRemainingMs(lastWeeklyBoostAt, now) <= 0
}

export function getMonthlyBoostRemainingMs(
  lastMonthlyBoostAt: number | null,
  now = Date.now(),
): number {
  if (lastMonthlyBoostAt === null || !Number.isFinite(lastMonthlyBoostAt)) return 0
  const elapsed = now - lastMonthlyBoostAt
  return Math.max(0, MONTHLY_BOOST_COOLDOWN_MS - elapsed)
}

export function isMonthlyBoostReady(
  lastMonthlyBoostAt: number | null,
  now = Date.now(),
): boolean {
  return getMonthlyBoostRemainingMs(lastMonthlyBoostAt, now) <= 0
}

export function computeWeeklyBoostGc(
  totalWagered: number,
  claimedRakebackWagered: number,
  bonusXp = 0,
): {
  amountGc: number
  baseGc: number
  milestoneBonusGc: number
  tier: VipTierDef
} {
  const safeWagered = Number.isFinite(totalWagered) && totalWagered > 0 ? totalWagered : 0
  const safeClaimed =
    Number.isFinite(claimedRakebackWagered) && claimedRakebackWagered > 0
      ? Math.min(claimedRakebackWagered, safeWagered)
      : 0
  const tier = getVipTierForWagered(safeWagered, bonusXp)
  const unclaimedVolume = Math.max(0, safeWagered - safeClaimed)
  const baseGc = round2(tier.dailyReloadGc * 5)
  const milestoneBonusGc = round2((unclaimedVolume + tier.levelUpBonusGc) * 0.01)
  return {
    amountGc: round2(baseGc + milestoneBonusGc),
    baseGc,
    milestoneBonusGc,
    tier,
  }
}

export function computeMonthlyBoostGc(
  totalWagered: number,
  bonusXp = 0,
): {
  amountGc: number
  tier: VipTierDef
} {
  const tier = getVipTierForWagered(totalWagered, bonusXp)
  return {
    amountGc: round2(tier.dailyReloadGc * 15),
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

export function formatPracticeRainCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000))
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0')
  const secs = String(totalSec % 60).padStart(2, '0')
  return `${mins}:${secs}`
}

interface AggregatedRoundStats {
  slotSpins: number
  tableWins: number
  hit5xCount: number
  hit15xCount: number
  hit35xCount: number
  hit100xCount: number
  hit500xCount: number
  hit1000xCount: number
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
  let hit500xCount = 0
  let hit1000xCount = 0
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
      if (effectiveMult >= 500) hit500xCount += 1
      if (effectiveMult >= 1000) hit1000xCount += 1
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
    hit500xCount,
    hit1000xCount,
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
    case 'hit_100x':
      raw = stats.hit100xCount
      break
    case 'hit_500x':
      raw = stats.hit500xCount
      break
    case 'hit_1000x':
      raw = stats.hit1000xCount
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

export interface BulkTierClaimResult {
  ok: boolean
  claimedCount: number
  totalGc: number
  claimedIds: VipTierId[]
}

export interface VaultTransferResult {
  ok: boolean
  amountGc: number
  vaultBalanceGc: number
  reason?: string
}

// ============================================================================
// Single-Player RPG Systems:
//   1. Prestige Ascension Ranks (Prestige I -> Prestige Infinity)
//   2. Unlockable & Equippable Cosmetic Loadout (Cabinet Glow, Felt, Aura)
//   3. Per-Game 5-Star Mastery Ladder (Bronze ★1 -> Mythic ★5 + Mastery Crates)
//   4. Solo Boss Chapters (8 Multi-Stage Solo Campaigns)
//   5. Live Career Analytics Selector
// ============================================================================

export type PrestigeCrestIcon = 'shield' | 'star' | 'crown' | 'flame' | 'gem' | 'infinity'

export interface PrestigePerks {
  rank: number
  roman: string
  label: string
  xpMultiplier: number
  xpBonusPct: number
  rakebackBoostRate: number
  rakebackBoostPct: number
  crestName: string
  crestAccent: string
  crestIcon: PrestigeCrestIcon
}

export interface PrestigeAscensionRequirement {
  nextRank: number
  nextRoman: string
  nextLabel: string
  minWagered: number
  minLevel: number
  tierHint: string
  tributeGc: number
}

export interface PrestigeAscensionEligibility {
  canAscend: boolean
  requirement: PrestigeAscensionRequirement
  currentPerks: PrestigePerks
  nextPerks: PrestigePerks
  effectiveVolumeGc: number
  currentLevel: number
  volumePct: number
  levelPct: number
  progressPct: number
}

export interface PrestigeAscensionResult {
  ok: boolean
  newRank: number
  tributeGc: number
  perks: PrestigePerks
  reason?: string
}

export function toRomanNumeral(num: number): string {
  const n = Math.floor(Number(num) || 0)
  if (n <= 0) return '0'
  if (n >= 4000) return `#${n.toLocaleString('en-US')}`
  const pairs: ReadonlyArray<[number, string]> = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ]
  let rem = n
  let out = ''
  for (const [val, sym] of pairs) {
    while (rem >= val) {
      out += sym
      rem -= val
    }
  }
  return out
}

export function getPrestigePerks(prestigeRank: number): PrestigePerks {
  const rank = Math.max(0, Math.min(MAX_PRESTIGE_LEVEL, Math.floor(Number(prestigeRank) || 0)))
  const roman = rank > 0 ? toRomanNumeral(rank) : '0'
  const label = rank > 0 ? `Prestige ${roman}` : 'Unascended'
  const xpMultiplier = round2(1 + rank * PRESTIGE_XP_BONUS_PER_RANK)
  const xpBonusPct = rank * 5
  const rakebackBoostRate = round4(rank * PRESTIGE_RAKEBACK_BOOST_PER_RANK)
  const rakebackBoostPct = rank * 2

  let crestName = 'Initiate Seal'
  let crestAccent = '#94a3b8'
  let crestIcon: PrestigeCrestIcon = 'shield'

  if (rank >= 12) {
    crestName = 'Apex Eternal Crest'
    crestAccent = '#fde047'
    crestIcon = 'infinity'
  } else if (rank >= 9) {
    crestName = 'Obsidian Monarch Crest'
    crestAccent = '#fb7185'
    crestIcon = 'flame'
  } else if (rank >= 6) {
    crestName = 'Diamond Imperial Crest'
    crestAccent = '#c084fc'
    crestIcon = 'gem'
  } else if (rank >= 4) {
    crestName = 'Celestial Star Crest'
    crestAccent = '#38bdf8'
    crestIcon = 'star'
  } else if (rank >= 2) {
    crestName = 'Gilded Sovereign Crest'
    crestAccent = '#f5c451'
    crestIcon = 'crown'
  } else if (rank === 1) {
    crestName = 'Silver Vanguard Crest'
    crestAccent = '#cbd5e1'
    crestIcon = 'star'
  }

  return {
    rank,
    roman,
    label,
    xpMultiplier,
    xpBonusPct,
    rakebackBoostRate,
    rakebackBoostPct,
    crestName,
    crestAccent,
    crestIcon,
  }
}

const NAMED_PRESTIGE_LADDER: ReadonlyArray<{
  minWagered: number
  minLevel: number
  tierHint: string
  tributeGc: number
}> = [
  { minWagered: 2_500, minLevel: 10, tierHint: 'Silver (2.5K GC) or LV 10', tributeGc: 2_500 },
  { minWagered: 15_000, minLevel: 50, tierHint: 'Gold (15K GC) or LV 50', tributeGc: 5_000 },
  { minWagered: 75_000, minLevel: 150, tierHint: 'Platinum I (75K GC) or LV 150', tributeGc: 10_000 },
  { minWagered: 200_000, minLevel: 350, tierHint: 'Platinum II (200K GC) or LV 350', tributeGc: 15_000 },
  { minWagered: 500_000, minLevel: 750, tierHint: 'Platinum III (500K GC) or LV 750', tributeGc: 25_000 },
  { minWagered: 1_000_000, minLevel: 1_500, tierHint: 'Diamond I (1M GC) or LV 1,500', tributeGc: 50_000 },
  { minWagered: 5_000_000, minLevel: 3_500, tierHint: 'Diamond III (5M GC) or LV 3,500', tributeGc: 100_000 },
  { minWagered: 25_000_000, minLevel: 8_000, tierHint: 'Diamond V (25M GC) or LV 8,000', tributeGc: 200_000 },
  { minWagered: 50_000_000, minLevel: 15_000, tierHint: 'Obsidian I (50M GC) or LV 15,000', tributeGc: 350_000 },
  { minWagered: 250_000_000, minLevel: 25_000, tierHint: 'Obsidian III (250M GC) or LV 25,000', tributeGc: 500_000 },
]

export function getPrestigeAscensionRequirement(nextRank: number): PrestigeAscensionRequirement {
  const rank = Math.max(1, Math.min(MAX_PRESTIGE_LEVEL, Math.floor(Number(nextRank) || 1)))
  const nextRoman = toRomanNumeral(rank)
  const nextLabel = `Prestige ${nextRoman}`
  const preset = NAMED_PRESTIGE_LADDER[rank - 1]
  if (preset) {
    return {
      nextRank: rank,
      nextRoman,
      nextLabel,
      ...preset,
    }
  }
  const extra = rank - NAMED_PRESTIGE_LADDER.length - 1
  const minWagered = APEX_PRESTIGE_BASE_WAGERED + extra * APEX_PRESTIGE_STEP_GC
  const minLevel = 40_000 + extra * 10_000
  const tributeGc = 1_000_000 + extra * 500_000
  const tierHint =
    extra === 0
      ? `Obsidian V (1B GC) or LV ${minLevel.toLocaleString('en-US')}`
      : `Apex Prestige ★${extra} (${formatCompactGc(minWagered)}) or LV ${minLevel.toLocaleString('en-US')}`
  return {
    nextRank: rank,
    nextRoman,
    nextLabel,
    minWagered,
    minLevel,
    tierHint,
    tributeGc,
  }
}

export function evaluatePrestigeAscension(
  effectiveVolumeGc: number,
  walletLevel: number,
  currentPrestigeRank: number,
): PrestigeAscensionEligibility {
  const safeVol = Number.isFinite(effectiveVolumeGc) && effectiveVolumeGc > 0 ? effectiveVolumeGc : 0
  const safeLevel = Math.max(1, Math.floor(Number(walletLevel) || 1))
  const safeRank = Math.max(0, Math.min(MAX_PRESTIGE_LEVEL - 1, Math.floor(Number(currentPrestigeRank) || 0)))
  const requirement = getPrestigeAscensionRequirement(safeRank + 1)
  const currentPerks = getPrestigePerks(safeRank)
  const nextPerks = getPrestigePerks(safeRank + 1)
  const volumePct = Math.min(100, Math.round((safeVol / Math.max(1, requirement.minWagered)) * 100))
  const levelPct = Math.min(100, Math.round((safeLevel / Math.max(1, requirement.minLevel)) * 100))
  const canAscend = safeVol >= requirement.minWagered || safeLevel >= requirement.minLevel
  return {
    canAscend,
    requirement,
    currentPerks,
    nextPerks,
    effectiveVolumeGc: safeVol,
    currentLevel: safeLevel,
    volumePct,
    levelPct,
    progressPct: Math.max(volumePct, levelPct),
  }
}

// ============================================================================
// Unlockable & Equippable Cosmetic Loadout
// ============================================================================

export type CosmeticSlot = 'cabinetGlow' | 'tableFelt' | 'profileAura'

export type CabinetGlowId =
  | 'default-neon'
  | 'cyber-katana-cyan'
  | 'celestial-gold'
  | 'crimson-velvet'
  | 'obsidian-royal'

export type TableFeltId =
  | 'emerald-casino'
  | 'midnight-sapphire'
  | 'macau-ruby'
  | 'gold-vip-salon'

export type ProfileAuraId =
  | 'none'
  | 'starlight-halo'
  | 'lightning-arc'
  | 'sovereign-crown'
  | 'apex-overdrive'

export type CosmeticId = CabinetGlowId | TableFeltId | ProfileAuraId

export interface EquippedCosmetics {
  cabinetGlow: CabinetGlowId
  tableFelt: TableFeltId
  profileAura: ProfileAuraId
}

export interface CosmeticItemDef {
  id: CosmeticId
  slot: CosmeticSlot
  name: string
  tagline: string
  unlockLabel: string
  isDefault?: boolean
  requiredVipTierId?: NamedVipTierId
  requiredPrestigeRank?: number
  requiredBossChapterId?: string
  swatchPrimary: string
  swatchSecondary: string
  swatchGlow: string
  cssVars: Record<string, string>
  heroAuraBg?: string
}

export interface CosmeticUnlockContext {
  effectiveVolumeGc: number
  prestigeRank: number
  claimedBossChapterIds: readonly string[]
  unlockedCosmeticIds: readonly string[]
}

export const DEFAULT_EQUIPPED_COSMETICS: EquippedCosmetics = {
  cabinetGlow: 'default-neon',
  tableFelt: 'emerald-casino',
  profileAura: 'none',
}

export const COSMETIC_CATALOG: readonly CosmeticItemDef[] = [
  // Cabinet Glow Themes (5)
  {
    id: 'default-neon',
    slot: 'cabinetGlow',
    name: 'Default Neon',
    tagline: 'Signature GamPo emerald cabinet rail luminance.',
    unlockLabel: 'Unlocked by default',
    isDefault: true,
    swatchPrimary: '#00e701',
    swatchSecondary: '#00c74d',
    swatchGlow: 'rgba(0, 231, 1, 0.24)',
    cssVars: {
      '--gampo-accent-theme': '#00e701',
      '--gampo-accent-secondary': '#00c74d',
      '--gampo-accent-glow': 'rgba(0, 231, 1, 0.24)',
    },
  },
  {
    id: 'cyber-katana-cyan',
    slot: 'cabinetGlow',
    name: 'Cyber Katana Cyan',
    tagline: 'Razor-sharp electric cyan edge glow for neo-Tokyo cabinets.',
    unlockLabel: 'Unlock at Silver VIP or Prestige I',
    requiredVipTierId: 'silver',
    requiredPrestigeRank: 1,
    swatchPrimary: '#22d3ee',
    swatchSecondary: '#06b6d4',
    swatchGlow: 'rgba(34, 211, 238, 0.28)',
    cssVars: {
      '--gampo-accent-theme': '#22d3ee',
      '--gampo-accent-secondary': '#06b6d4',
      '--gampo-accent-glow': 'rgba(34, 211, 238, 0.28)',
    },
  },
  {
    id: 'celestial-gold',
    slot: 'cabinetGlow',
    name: 'Celestial Gold',
    tagline: 'Starlight gilt trim forged for high-multiplier anime reel ascendants.',
    unlockLabel: 'Chapter I: Anime Reel Ascendant or Gold VIP',
    requiredVipTierId: 'gold',
    requiredBossChapterId: 'chapter-1-anime-ascendant',
    swatchPrimary: '#f5c451',
    swatchSecondary: '#fde047',
    swatchGlow: 'rgba(245, 196, 81, 0.30)',
    cssVars: {
      '--gampo-accent-theme': '#f5c451',
      '--gampo-accent-secondary': '#fde047',
      '--gampo-accent-glow': 'rgba(245, 196, 81, 0.30)',
    },
  },
  {
    id: 'crimson-velvet',
    slot: 'cabinetGlow',
    name: 'Crimson Velvet',
    tagline: 'High-stakes velvet ruby rail glow with rose-gold highlights.',
    unlockLabel: 'Chapter VI: Showtime Velocity Breaker or Platinum I VIP',
    requiredVipTierId: 'platinum',
    requiredBossChapterId: 'chapter-6-showtime-breaker',
    swatchPrimary: '#fb7185',
    swatchSecondary: '#f43f5e',
    swatchGlow: 'rgba(251, 113, 133, 0.28)',
    cssVars: {
      '--gampo-accent-theme': '#fb7185',
      '--gampo-accent-secondary': '#f43f5e',
      '--gampo-accent-glow': 'rgba(251, 113, 133, 0.28)',
    },
  },
  {
    id: 'obsidian-royal',
    slot: 'cabinetGlow',
    name: 'Obsidian Royal',
    tagline: 'Imperial ultraviolet obsidian sheen reserved for veteran legends.',
    unlockLabel: 'Chapter VIII: Apex Legend Omnibus, Diamond I VIP, or Prestige III',
    requiredVipTierId: 'diamond',
    requiredPrestigeRank: 3,
    requiredBossChapterId: 'chapter-8-apex-omnibus',
    swatchPrimary: '#c084fc',
    swatchSecondary: '#a855f7',
    swatchGlow: 'rgba(192, 132, 252, 0.32)',
    cssVars: {
      '--gampo-accent-theme': '#c084fc',
      '--gampo-accent-secondary': '#a855f7',
      '--gampo-accent-glow': 'rgba(192, 132, 252, 0.32)',
    },
  },

  // Table Felt Skins (4)
  {
    id: 'emerald-casino',
    slot: 'tableFelt',
    name: 'Emerald Casino',
    tagline: 'Classic Monte Carlo emerald baize with crisp emerald piping.',
    unlockLabel: 'Unlocked by default',
    isDefault: true,
    swatchPrimary: '#0f3d2e',
    swatchSecondary: '#08231a',
    swatchGlow: 'rgba(16, 185, 129, 0.25)',
    cssVars: {
      '--gampo-felt-theme': '#0f3d2e',
      '--gampo-felt-deep': '#08231a',
      '--gampo-felt-trim': '#10b981',
    },
  },
  {
    id: 'midnight-sapphire',
    slot: 'tableFelt',
    name: 'Midnight Sapphire',
    tagline: 'Deep tournament navy baize accented with precision cobalt lines.',
    unlockLabel: 'Chapter II: Precision Grinder or Silver VIP',
    requiredVipTierId: 'silver',
    requiredBossChapterId: 'chapter-2-precision-grinder',
    swatchPrimary: '#0f2752',
    swatchSecondary: '#08152e',
    swatchGlow: 'rgba(56, 189, 248, 0.26)',
    cssVars: {
      '--gampo-felt-theme': '#0f2752',
      '--gampo-felt-deep': '#08152e',
      '--gampo-felt-trim': '#38bdf8',
    },
  },
  {
    id: 'macau-ruby',
    slot: 'tableFelt',
    name: 'Macau Ruby',
    tagline: 'High-limit VIP salon crimson felt built for sharp table sharks.',
    unlockLabel: 'Chapter IV: High-Roller Table Shark or Platinum I VIP',
    requiredVipTierId: 'platinum',
    requiredBossChapterId: 'chapter-4-table-shark',
    swatchPrimary: '#4d1324',
    swatchSecondary: '#290913',
    swatchGlow: 'rgba(244, 63, 94, 0.28)',
    cssVars: {
      '--gampo-felt-theme': '#4d1324',
      '--gampo-felt-deep': '#290913',
      '--gampo-felt-trim': '#fb7185',
    },
  },
  {
    id: 'gold-vip-salon',
    slot: 'tableFelt',
    name: 'Gold VIP Salon',
    tagline: 'Private penthouses gilded espresso-and-gold felt surface.',
    unlockLabel: 'Chapter VII: Vault Sovereign, Diamond I VIP, or Prestige II',
    requiredVipTierId: 'diamond',
    requiredPrestigeRank: 2,
    requiredBossChapterId: 'chapter-7-vault-architect',
    swatchPrimary: '#3f2d0f',
    swatchSecondary: '#211707',
    swatchGlow: 'rgba(245, 196, 81, 0.30)',
    cssVars: {
      '--gampo-felt-theme': '#3f2d0f',
      '--gampo-felt-deep': '#211707',
      '--gampo-felt-trim': '#f5c451',
    },
  },

  // Profile Header Auras (5)
  {
    id: 'none',
    slot: 'profileAura',
    name: 'None',
    tagline: 'Clean stealth obsidian command header with zero extra aura.',
    unlockLabel: 'Unlocked by default',
    isDefault: true,
    swatchPrimary: '#334155',
    swatchSecondary: '#1e293b',
    swatchGlow: 'rgba(148, 163, 184, 0.14)',
    cssVars: {
      '--gampo-aura-theme': 'transparent',
      '--gampo-aura-bg': 'none',
    },
    heroAuraBg:
      'radial-gradient(ellipse at top right, rgba(245,196,81,0.14), transparent 55%), radial-gradient(ellipse at bottom left, rgba(0,231,1,0.10), transparent 55%)',
  },
  {
    id: 'starlight-halo',
    slot: 'profileAura',
    name: 'Starlight Halo',
    tagline: 'Soft astral sapphire canopy illuminating your VIP Sovereign Card.',
    unlockLabel: 'Chapter III: Market Sniper or Silver VIP',
    requiredVipTierId: 'silver',
    requiredBossChapterId: 'chapter-3-market-sniper',
    swatchPrimary: '#38bdf8',
    swatchSecondary: '#818cf8',
    swatchGlow: 'rgba(56, 189, 248, 0.30)',
    cssVars: {
      '--gampo-aura-theme': '#38bdf8',
      '--gampo-aura-bg':
        'radial-gradient(ellipse at top right, rgba(56,189,248,0.28), transparent 56%), radial-gradient(ellipse at bottom left, rgba(129,140,248,0.18), transparent 56%)',
    },
    heroAuraBg:
      'radial-gradient(ellipse at top right, rgba(56,189,248,0.28), transparent 56%), radial-gradient(ellipse at bottom left, rgba(129,140,248,0.18), transparent 56%)',
  },
  {
    id: 'lightning-arc',
    slot: 'profileAura',
    name: 'Lightning Arc',
    tagline: 'High-voltage cyan-violet arc pulsing around your profile crest.',
    unlockLabel: 'Prestige I Ascension or Gold VIP',
    requiredVipTierId: 'gold',
    requiredPrestigeRank: 1,
    swatchPrimary: '#22d3ee',
    swatchSecondary: '#c084fc',
    swatchGlow: 'rgba(34, 211, 238, 0.32)',
    cssVars: {
      '--gampo-aura-theme': '#22d3ee',
      '--gampo-aura-bg':
        'radial-gradient(ellipse at top right, rgba(34,211,238,0.30), transparent 54%), radial-gradient(ellipse at bottom left, rgba(192,132,252,0.22), transparent 55%)',
    },
    heroAuraBg:
      'radial-gradient(ellipse at top right, rgba(34,211,238,0.30), transparent 54%), radial-gradient(ellipse at bottom left, rgba(192,132,252,0.22), transparent 55%)',
  },
  {
    id: 'sovereign-crown',
    slot: 'profileAura',
    name: 'Sovereign Crown',
    tagline: 'Radiant gilded-rose royal halo earned by Strict Mode champions.',
    unlockLabel: 'Chapter V: Strict Mode Legend or Diamond I VIP',
    requiredVipTierId: 'diamond',
    requiredBossChapterId: 'chapter-5-strict-legend',
    swatchPrimary: '#f5c451',
    swatchSecondary: '#fb7185',
    swatchGlow: 'rgba(245, 196, 81, 0.36)',
    cssVars: {
      '--gampo-aura-theme': '#f5c451',
      '--gampo-aura-bg':
        'radial-gradient(ellipse at top right, rgba(245,196,81,0.32), transparent 54%), radial-gradient(ellipse at bottom left, rgba(251,113,133,0.20), transparent 56%)',
    },
    heroAuraBg:
      'radial-gradient(ellipse at top right, rgba(245,196,81,0.32), transparent 54%), radial-gradient(ellipse at bottom left, rgba(251,113,133,0.20), transparent 56%)',
  },
  {
    id: 'apex-overdrive',
    slot: 'profileAura',
    name: 'Apex Overdrive',
    tagline: 'Prismatic solar-gold and amethyst overdrive aura of the Apex elite.',
    unlockLabel: 'Chapter VIII: Apex Legend Omnibus, Obsidian I VIP, or Prestige III',
    requiredVipTierId: 'obsidian-1',
    requiredPrestigeRank: 3,
    requiredBossChapterId: 'chapter-8-apex-omnibus',
    swatchPrimary: '#fde047',
    swatchSecondary: '#d946ef',
    swatchGlow: 'rgba(253, 224, 71, 0.38)',
    cssVars: {
      '--gampo-aura-theme': '#fde047',
      '--gampo-aura-bg':
        'radial-gradient(ellipse at top right, rgba(253,224,71,0.34), transparent 52%), radial-gradient(ellipse at bottom left, rgba(217,70,239,0.24), transparent 56%)',
    },
    heroAuraBg:
      'radial-gradient(ellipse at top right, rgba(253,224,71,0.34), transparent 52%), radial-gradient(ellipse at bottom left, rgba(217,70,239,0.24), transparent 56%)',
  },
] as const

const COSMETIC_BY_ID: Readonly<Record<string, CosmeticItemDef>> = Object.fromEntries(
  COSMETIC_CATALOG.map((item) => [item.id, item]),
)

export function getCosmeticById(id: string): CosmeticItemDef | undefined {
  return COSMETIC_BY_ID[id]
}

export function getCosmeticsBySlot(slot: CosmeticSlot): CosmeticItemDef[] {
  return COSMETIC_CATALOG.filter((item) => item.slot === slot)
}

export function isCosmeticUnlocked(
  item: CosmeticItemDef,
  ctx: CosmeticUnlockContext,
): boolean {
  if (item.isDefault) return true
  if (ctx.unlockedCosmeticIds.includes(item.id)) return true
  if (item.requiredBossChapterId && ctx.claimedBossChapterIds.includes(item.requiredBossChapterId)) {
    return true
  }
  if (
    item.requiredPrestigeRank !== undefined &&
    ctx.prestigeRank >= item.requiredPrestigeRank
  ) {
    return true
  }
  if (item.requiredVipTierId) {
    const reqTier = getVipTierById(item.requiredVipTierId)
    if (reqTier && ctx.effectiveVolumeGc >= reqTier.minWagered) {
      return true
    }
  }
  return false
}

export function applyCosmeticsToDocument(equipped: EquippedCosmetics): void {
  if (typeof document === 'undefined' || !document.documentElement) return
  const root = document.documentElement
  const cabinet = getCosmeticById(equipped.cabinetGlow) ?? getCosmeticById(DEFAULT_EQUIPPED_COSMETICS.cabinetGlow)
  const felt = getCosmeticById(equipped.tableFelt) ?? getCosmeticById(DEFAULT_EQUIPPED_COSMETICS.tableFelt)
  const aura = getCosmeticById(equipped.profileAura) ?? getCosmeticById(DEFAULT_EQUIPPED_COSMETICS.profileAura)

  const items = [cabinet, felt, aura].filter((x): x is CosmeticItemDef => Boolean(x))
  if (root.style && typeof root.style.setProperty === 'function') {
    for (const item of items) {
      for (const [prop, val] of Object.entries(item.cssVars)) {
        root.style.setProperty(prop, val)
      }
    }
  }
  if (root.dataset) {
    root.dataset.gampoCabinetTheme = cabinet?.id ?? DEFAULT_EQUIPPED_COSMETICS.cabinetGlow
    root.dataset.gampoFeltTheme = felt?.id ?? DEFAULT_EQUIPPED_COSMETICS.tableFelt
    root.dataset.gampoAuraTheme = aura?.id ?? DEFAULT_EQUIPPED_COSMETICS.profileAura
  }
}

function sanitizeEquippedCosmetics(raw: unknown): EquippedCosmetics {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_EQUIPPED_COSMETICS }
  }
  const rec = raw as Partial<Record<CosmeticSlot, unknown>>
  const cab =
    typeof rec.cabinetGlow === 'string' && getCosmeticById(rec.cabinetGlow)?.slot === 'cabinetGlow'
      ? (rec.cabinetGlow as CabinetGlowId)
      : DEFAULT_EQUIPPED_COSMETICS.cabinetGlow
  const felt =
    typeof rec.tableFelt === 'string' && getCosmeticById(rec.tableFelt)?.slot === 'tableFelt'
      ? (rec.tableFelt as TableFeltId)
      : DEFAULT_EQUIPPED_COSMETICS.tableFelt
  const aura =
    typeof rec.profileAura === 'string' && getCosmeticById(rec.profileAura)?.slot === 'profileAura'
      ? (rec.profileAura as ProfileAuraId)
      : DEFAULT_EQUIPPED_COSMETICS.profileAura
  return { cabinetGlow: cab, tableFelt: felt, profileAura: aura }
}

function sanitizeCosmeticIds(raw: unknown): CosmeticId[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<CosmeticId>()
  const out: CosmeticId[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    if (!COSMETIC_BY_ID[item]) continue
    const id = item as CosmeticId
    if (seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

// ============================================================================
// Per-Game 5-Star Mastery Ladder (Bronze ★1 -> Mythic ★5 + Mastery Crates)
// ============================================================================

export type GameMasteryTierId = 'unranked' | 'bronze' | 'silver' | 'gold' | 'platinum' | 'mythic'
export type GameMasteryStar = 0 | 1 | 2 | 3 | 4 | 5
export type GameMasteryCrateStar = 1 | 2 | 3 | 4 | 5

export interface GameMasteryTierDef {
  star: GameMasteryCrateStar
  id: Exclude<GameMasteryTierId, 'unranked'>
  label: string
  shortLabel: string
  minRounds: number
  fastTrackRounds: number
  fastTrackMult: number
  crateRewardGc: number
  vipXpReward: number
  accent: string
}

export const GAME_MASTERY_TIERS: readonly GameMasteryTierDef[] = [
  {
    star: 1,
    id: 'bronze',
    label: 'Bronze ★1',
    shortLabel: 'Bronze',
    minRounds: 5,
    fastTrackRounds: 3,
    fastTrackMult: 5,
    crateRewardGc: 500,
    vipXpReward: 100,
    accent: '#d98a4e',
  },
  {
    star: 2,
    id: 'silver',
    label: 'Silver ★2',
    shortLabel: 'Silver',
    minRounds: 20,
    fastTrackRounds: 10,
    fastTrackMult: 10,
    crateRewardGc: 1_500,
    vipXpReward: 250,
    accent: '#cbd5e1',
  },
  {
    star: 3,
    id: 'gold',
    label: 'Gold ★3',
    shortLabel: 'Gold',
    minRounds: 50,
    fastTrackRounds: 25,
    fastTrackMult: 20,
    crateRewardGc: 4_000,
    vipXpReward: 600,
    accent: '#f5c451',
  },
  {
    star: 4,
    id: 'platinum',
    label: 'Platinum ★4',
    shortLabel: 'Platinum',
    minRounds: 120,
    fastTrackRounds: 60,
    fastTrackMult: 50,
    crateRewardGc: 10_000,
    vipXpReward: 1_500,
    accent: '#38bdf8',
  },
  {
    star: 5,
    id: 'mythic',
    label: 'Mythic ★5',
    shortLabel: 'Mythic',
    minRounds: 250,
    fastTrackRounds: 125,
    fastTrackMult: 100,
    crateRewardGc: 25_000,
    vipXpReward: 4_000,
    accent: '#e879f9',
  },
] as const

export interface GameMasteryEntry {
  slug: string
  title: string
  category: GameCategory
  route: string
  accent: string
  cover?: string
  roundsPlayed: number
  wins: number
  hitRatePct: number
  totalStakedGc: number
  totalReturnedGc: number
  netProfitGc: number
  netRoiPct: number
  personalBestMult: number
  starRank: GameMasteryStar
  rankTier: GameMasteryTierId
  rankLabel: string
  rankAccent: string
  nextTier: GameMasteryTierDef | null
  roundsToNextStar: number
  progressPct: number
  unlockedCrateIds: string[]
}

export function makeMasteryCrateId(slug: string, star: GameMasteryCrateStar): string {
  return `${String(slug).trim().toLowerCase()}:${star}`
}

function resolveLedgerGameSlug(entry: LedgerEntry, fallbackSlug?: string): string {
  const metaTemplate =
    (typeof entry.meta?.templateId === 'string' && entry.meta.templateId.trim().toLowerCase()) ||
    (typeof entry.meta?.slotId === 'string' && entry.meta.slotId.trim().toLowerCase()) ||
    ''
  if (metaTemplate && catalogBySlug[metaTemplate]) {
    return metaTemplate
  }
  const raw = (entry.game ?? fallbackSlug ?? '').trim().toLowerCase()
  if (raw === 'slots' && metaTemplate) return metaTemplate
  return raw
}

export function computeGameMastery(
  ledger: readonly LedgerEntry[],
  bestMultiplierByGame?: Readonly<Record<string, number>>,
): GameMasteryEntry[] {
  interface Acc {
    roundsPlayed: number
    wins: number
    totalStakedGc: number
    totalReturnedGc: number
    personalBestMult: number
  }
  const bySlug = new Map<string, Acc>()
  const ensure = (slug: string): Acc => {
    let acc = bySlug.get(slug)
    if (!acc) {
      acc = {
        roundsPlayed: 0,
        wins: 0,
        totalStakedGc: 0,
        totalReturnedGc: 0,
        personalBestMult: 0,
      }
      bySlug.set(slug, acc)
    }
    return acc
  }

  let pendingStake: { slug: string; amount: number } | null = null

  for (const entry of ledger) {
    if (!entry) continue
    if (entry.kind === 'stake') {
      const slug = resolveLedgerGameSlug(entry)
      const stakeAmt = Math.abs(Number(entry.amount) || 0)
      if (!slug || stakeAmt <= 0) {
        pendingStake = null
        continue
      }
      const acc = ensure(slug)
      acc.roundsPlayed += 1
      acc.totalStakedGc = round2(acc.totalStakedGc + stakeAmt)
      pendingStake = { slug, amount: stakeAmt }
      continue
    }

    if (entry.kind === 'return') {
      if (entry.meta?.rollback === true || entry.meta?.refund === true) {
        pendingStake = null
        continue
      }
      const returnAmt = Math.max(0, Number(entry.amount) || 0)
      const slug = resolveLedgerGameSlug(entry, pendingStake?.slug)
      const matchingStake =
        pendingStake && (!slug || !pendingStake.slug || pendingStake.slug === slug)
          ? pendingStake.amount
          : 0
      const hadPending = pendingStake !== null
      pendingStake = null

      if (!slug) continue
      const acc = ensure(slug)
      if (!hadPending) {
        acc.roundsPlayed += 1
      }
      acc.totalReturnedGc = round2(acc.totalReturnedGc + returnAmt)
      const metaMult = Number(entry.meta?.multiplier)
      const derivedMult = matchingStake > 0 ? returnAmt / matchingStake : 0
      const effectiveMult =
        Number.isFinite(metaMult) && metaMult > 0 ? metaMult : derivedMult
      if (returnAmt > 0 && (matchingStake === 0 || returnAmt >= matchingStake)) {
        acc.wins += 1
      }
      if (Number.isFinite(effectiveMult) && effectiveMult > acc.personalBestMult) {
        acc.personalBestMult = round2(effectiveMult)
      }
      continue
    }

    pendingStake = null
  }

  if (bestMultiplierByGame) {
    for (const [rawSlug, rawMult] of Object.entries(bestMultiplierByGame)) {
      const slug = rawSlug.trim().toLowerCase()
      const mult = Number(rawMult)
      if (!slug || !Number.isFinite(mult) || mult <= 0) continue
      const existing = bySlug.get(slug)
      if (existing) {
        existing.personalBestMult = Math.max(existing.personalBestMult, round2(mult))
      } else if (catalogBySlug[slug]) {
        bySlug.set(slug, {
          roundsPlayed: 1,
          wins: mult >= 1 ? 1 : 0,
          totalStakedGc: 0,
          totalReturnedGc: 0,
          personalBestMult: round2(mult),
        })
      }
    }
  }

  const results: GameMasteryEntry[] = []
  for (const [slug, acc] of bySlug.entries()) {
    const cat = catalogBySlug[slug]
    let starRank: GameMasteryStar = 0
    let rankTier: GameMasteryTierId = 'unranked'
    let rankLabel = 'Unranked'
    let rankAccent = '#64748b'

    for (const tier of GAME_MASTERY_TIERS) {
      const qualified =
        acc.roundsPlayed >= tier.minRounds ||
        (acc.roundsPlayed >= tier.fastTrackRounds &&
          acc.personalBestMult >= tier.fastTrackMult)
      if (qualified) {
        starRank = tier.star
        rankTier = tier.id
        rankLabel = tier.label
        rankAccent = tier.accent
      }
    }

    const nextTier =
      starRank < 5 ? GAME_MASTERY_TIERS[starRank] : null
    const roundsToNextStar = nextTier
      ? Math.max(0, nextTier.minRounds - acc.roundsPlayed)
      : 0
    const prevRoundsFloor = starRank > 0 ? GAME_MASTERY_TIERS[starRank - 1].minRounds : 0
    const progressPct = nextTier
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round(
              ((Math.max(0, acc.roundsPlayed - prevRoundsFloor)) /
                Math.max(1, nextTier.minRounds - prevRoundsFloor)) *
                100,
            ),
          ),
        )
      : 100

    const netProfitGc = round2(acc.totalReturnedGc - acc.totalStakedGc)
    const netRoiPct =
      acc.totalStakedGc > 0
        ? round2((netProfitGc / acc.totalStakedGc) * 100)
        : 0
    const hitRatePct =
      acc.roundsPlayed > 0
        ? round2((acc.wins / acc.roundsPlayed) * 100)
        : 0

    const unlockedCrateIds: string[] = []
    for (let s = 1; s <= starRank; s += 1) {
      unlockedCrateIds.push(makeMasteryCrateId(slug, s as GameMasteryCrateStar))
    }

    results.push({
      slug,
      title: cat?.title ?? slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      category: cat?.category ?? 'originals',
      route: cat?.route ?? `/${slug}`,
      accent: cat?.accent ?? '#00e701',
      cover: cat?.cover,
      roundsPlayed: acc.roundsPlayed,
      wins: acc.wins,
      hitRatePct,
      totalStakedGc: acc.totalStakedGc,
      totalReturnedGc: acc.totalReturnedGc,
      netProfitGc,
      netRoiPct,
      personalBestMult: acc.personalBestMult,
      starRank,
      rankTier,
      rankLabel,
      rankAccent,
      nextTier,
      roundsToNextStar,
      progressPct,
      unlockedCrateIds,
    })
  }

  return results.sort(
    (a, b) =>
      b.starRank - a.starRank ||
      b.roundsPlayed - a.roundsPlayed ||
      b.personalBestMult - a.personalBestMult ||
      a.title.localeCompare(b.title),
  )
}

// ============================================================================
// Solo Boss Chapters (8 Multi-Stage Solo Campaigns)
// ============================================================================

export const ANIME_SLOT_SLUGS = [
  'celestial-princess',
  'moonlight-trinity',
  'miko-spirit',
  'blue-samurai',
  'ghostblade-strike',
] as const

export const PRECISION_ORIGINAL_SLUGS = ['mines', 'crash', 'plinko'] as const
export const MARKET_ARENA_SLUGS = ['leverage-arena', 'pulse-markets', 'stock-market-live'] as const
export const TABLE_SHARK_SLUGS = ['blackjack', 'poker', 'videopoker', 'baccarat', 'dragon-tiger'] as const
export const STUDIO_SHOW_SLUGS = [
  'crazy-wheel',
  'crazy-pachinko',
  'mega-ball',
  'metropolis-tycoon',
  'funky-disco',
  'bankers-vault',
  'lightning-roulette',
] as const

const ANIME_SLOT_SET = new Set<string>(ANIME_SLOT_SLUGS)
const PRECISION_ORIGINAL_SET = new Set<string>(PRECISION_ORIGINAL_SLUGS)
const MARKET_ARENA_SET = new Set<string>(MARKET_ARENA_SLUGS)
const TABLE_SHARK_SET = new Set<string>(TABLE_SHARK_SLUGS)
const STUDIO_SHOW_SET = new Set<string>(STUDIO_SHOW_SLUGS)

export interface BossStageProgress {
  id: string
  label: string
  current: number
  target: number
  pct: number
  completed: boolean
  unit?: 'count' | 'gc' | 'mult'
}

export interface SoloBossChapterDef {
  id: string
  chapterNumber: number
  roman: string
  title: string
  subtitle: string
  categoryBadge: string
  accent: string
  rewardGc: number
  vipXpReward: number
  rewardCosmeticIds: readonly CosmeticId[]
  playRoute: string
  playLabel: string
}

export interface BossChapterEvalContext {
  ledger: readonly LedgerEntry[]
  bestMultiplierByGame?: Readonly<Record<string, number>>
  totalWagered?: number
  vaultBalanceGc?: number
  prestigeRank?: number
  oddsMode?: OddsMode
}

export interface BossChapterProgress {
  chapter: SoloBossChapterDef
  stages: BossStageProgress[]
  completedStages: number
  totalStages: number
  pct: number
  ready: boolean
}

export const SOLO_BOSS_CHAPTERS: readonly SoloBossChapterDef[] = [
  {
    id: 'chapter-1-anime-ascendant',
    chapterNumber: 1,
    roman: 'I',
    title: 'Anime Reel Ascendant',
    subtitle: 'Hit 15×+ multipliers across 2 different Anime Slots (Celestial Princess, Moonlight Trinity, Miko Spirit, Blue Samurai, or Ghostblade).',
    categoryBadge: 'CHAPTER I · ANIME SLOTS',
    accent: '#f472b6',
    rewardGc: 5_000,
    vipXpReward: 500,
    rewardCosmeticIds: ['celestial-gold'],
    playRoute: '/celestial-princess',
    playLabel: 'Play Celestial Princess',
  },
  {
    id: 'chapter-2-precision-grinder',
    chapterNumber: 2,
    roman: 'II',
    title: 'Precision Grinder',
    subtitle: 'Record 5 winning practice rounds across Mines, Crash, or Plinko with steady tactical timing.',
    categoryBadge: 'CHAPTER II · ORIGINALS',
    accent: '#38bdf8',
    rewardGc: 4_000,
    vipXpReward: 450,
    rewardCosmeticIds: ['midnight-sapphire'],
    playRoute: '/mines',
    playLabel: 'Play Mines',
  },
  {
    id: 'chapter-3-market-sniper',
    chapterNumber: 3,
    roman: 'III',
    title: 'Market Sniper',
    subtitle: 'Close 3 profitable rounds across 1000× Leverage Arena, Pulse Markets 5M, or Stock Market Live.',
    categoryBadge: 'CHAPTER III · MARKETS',
    accent: '#22d3ee',
    rewardGc: 6_000,
    vipXpReward: 650,
    rewardCosmeticIds: ['starlight-halo'],
    playRoute: '/pulse-markets',
    playLabel: 'Play Pulse Markets',
  },
  {
    id: 'chapter-4-table-shark',
    chapterNumber: 4,
    roman: 'IV',
    title: 'High-Roller Table Shark',
    subtitle: 'Win 5 hands across Blackjack, Poker SNG, Video Poker, Baccarat, or Dragon Tiger VIP.',
    categoryBadge: 'CHAPTER IV · TABLES',
    accent: '#fb7185',
    rewardGc: 8_000,
    vipXpReward: 850,
    rewardCosmeticIds: ['macau-ruby'],
    playRoute: '/blackjack',
    playLabel: 'Play Blackjack',
  },
  {
    id: 'chapter-5-strict-legend',
    chapterNumber: 5,
    roman: 'V',
    title: 'Strict Mode Legend',
    subtitle: 'Land a massive 50×+ multiplier under authentic 1.00× Strict Odds math.',
    categoryBadge: 'CHAPTER V · STRICT',
    accent: '#f5c451',
    rewardGc: 15_000,
    vipXpReward: 1_500,
    rewardCosmeticIds: ['sovereign-crown'],
    playRoute: '/limbo',
    playLabel: 'Play Limbo',
  },
  {
    id: 'chapter-6-showtime-breaker',
    chapterNumber: 6,
    roman: 'VI',
    title: 'Showtime Velocity Breaker',
    subtitle: 'Complete 5 rounds across Originals or Live Game Shows and spike a 10×+ spotlight hit.',
    categoryBadge: 'CHAPTER VI · SHOWS',
    accent: '#d946ef',
    rewardGc: 7_500,
    vipXpReward: 800,
    rewardCosmeticIds: ['crimson-velvet'],
    playRoute: '/crazy-wheel',
    playLabel: 'Play Crazy Wheel',
  },
  {
    id: 'chapter-7-vault-architect',
    chapterNumber: 7,
    roman: 'VII',
    title: 'Vault Sovereign',
    subtitle: 'Build 25,000 GC in lifetime practice volume and lock at least 1,000 GC inside your Practice Vault.',
    categoryBadge: 'CHAPTER VII · VAULT',
    accent: '#eab308',
    rewardGc: 12_000,
    vipXpReward: 1_200,
    rewardCosmeticIds: ['gold-vip-salon'],
    playRoute: '/slots',
    playLabel: 'Explore Slots',
  },
  {
    id: 'chapter-8-apex-omnibus',
    chapterNumber: 8,
    roman: 'VIII',
    title: 'Apex Legend Omnibus',
    subtitle: 'Play 5 distinct arenas, ascend to Prestige I+, and conquer a legendary 100×+ multiplier.',
    categoryBadge: 'CHAPTER VIII · APEX BOSS',
    accent: '#fde047',
    rewardGc: 25_000,
    vipXpReward: 2_500,
    rewardCosmeticIds: ['obsidian-royal', 'apex-overdrive'],
    playRoute: '/crash',
    playLabel: 'Hunt 100× Crash',
  },
] as const

interface BossLedgerSignals {
  anime15xGames: Set<string>
  precisionWins: number
  marketProfitableTrades: number
  tableWins: number
  strictPeakMult: number
  originalsOrShowRounds: number
  originalsOrShowPeakMult: number
  distinctGames: Set<string>
  overallPeakMult: number
}

function scanBossLedgerSignals(ctx: BossChapterEvalContext): BossLedgerSignals {
  const anime15xGames = new Set<string>()
  let precisionWins = 0
  let marketProfitableTrades = 0
  let tableWins = 0
  let strictPeakMult = 0
  let originalsOrShowRounds = 0
  let originalsOrShowPeakMult = 0
  const distinctGames = new Set<string>()
  let overallPeakMult = 0

  const activeOddsMode: OddsMode = ctx.oddsMode ?? oddsModeStore.getState().mode
  let pendingStake: { slug: string; amount: number } | null = null

  for (const entry of ctx.ledger) {
    if (!entry) continue
    if (entry.kind === 'stake') {
      const slug = resolveLedgerGameSlug(entry)
      const stakeAmt = Math.abs(Number(entry.amount) || 0)
      if (slug) {
        distinctGames.add(slug)
        const cat = catalogBySlug[slug]?.category
        if (cat === 'originals' || STUDIO_SHOW_SET.has(slug)) {
          originalsOrShowRounds += 1
        }
      }
      pendingStake = slug && stakeAmt > 0 ? { slug, amount: stakeAmt } : null
      continue
    }

    if (entry.kind === 'return') {
      if (entry.meta?.rollback === true || entry.meta?.refund === true) {
        pendingStake = null
        continue
      }
      const slug = resolveLedgerGameSlug(entry, pendingStake?.slug)
      const returnAmt = Math.max(0, Number(entry.amount) || 0)
      const stakeAmt =
        pendingStake && (!slug || !pendingStake.slug || pendingStake.slug === slug)
          ? pendingStake.amount
          : 0
      const hadPending = pendingStake !== null
      pendingStake = null

      if (slug) {
        distinctGames.add(slug)
        if (!hadPending) {
          const cat = catalogBySlug[slug]?.category
          if (cat === 'originals' || STUDIO_SHOW_SET.has(slug)) {
            originalsOrShowRounds += 1
          }
        }
      }

      const metaMult = Number(entry.meta?.multiplier)
      const derivedMult = stakeAmt > 0 ? returnAmt / stakeAmt : 0
      const effectiveMult =
        Number.isFinite(metaMult) && metaMult > 0 ? metaMult : derivedMult

      const isWinningRound =
        returnAmt > 0 && (stakeAmt === 0 ? effectiveMult >= 1 || returnAmt > 0 : returnAmt > stakeAmt || effectiveMult > 1)
      const isNonLossWin =
        returnAmt > 0 && (stakeAmt === 0 || returnAmt >= stakeAmt)

      if (Number.isFinite(effectiveMult) && effectiveMult > overallPeakMult) {
        overallPeakMult = round2(effectiveMult)
      }

      if (slug && ANIME_SLOT_SET.has(slug) && effectiveMult >= 15) {
        anime15xGames.add(slug)
      }

      if (slug && PRECISION_ORIGINAL_SET.has(slug) && isNonLossWin) {
        precisionWins += 1
      }

      if (slug && MARKET_ARENA_SET.has(slug) && isWinningRound) {
        marketProfitableTrades += 1
      }

      if (slug && TABLE_SHARK_SET.has(slug) && isNonLossWin) {
        tableWins += 1
      }

      const cat = slug ? catalogBySlug[slug]?.category : undefined
      if (slug && (cat === 'originals' || STUDIO_SHOW_SET.has(slug))) {
        if (effectiveMult > originalsOrShowPeakMult) {
          originalsOrShowPeakMult = round2(effectiveMult)
        }
      }

      const entryOddsMode =
        typeof entry.meta?.oddsMode === 'string' ? entry.meta.oddsMode : undefined
      const isStrictHit =
        entryOddsMode === 'strict' ||
        (entryOddsMode === undefined && activeOddsMode === 'strict')
      if (isStrictHit && Number.isFinite(effectiveMult) && effectiveMult > strictPeakMult) {
        strictPeakMult = round2(effectiveMult)
      }
      continue
    }

    pendingStake = null
  }

  if (ctx.bestMultiplierByGame) {
    for (const [rawSlug, rawMult] of Object.entries(ctx.bestMultiplierByGame)) {
      const slug = rawSlug.trim().toLowerCase()
      const mult = Number(rawMult)
      if (!slug || !Number.isFinite(mult) || mult <= 0) continue
      distinctGames.add(slug)
      if (mult > overallPeakMult) overallPeakMult = round2(mult)
      if (ANIME_SLOT_SET.has(slug) && mult >= 15) {
        anime15xGames.add(slug)
      }
      const cat = catalogBySlug[slug]?.category
      if ((cat === 'originals' || STUDIO_SHOW_SET.has(slug)) && mult > originalsOrShowPeakMult) {
        originalsOrShowPeakMult = round2(mult)
      }
    }
  }

  return {
    anime15xGames,
    precisionWins,
    marketProfitableTrades,
    tableWins,
    strictPeakMult,
    originalsOrShowRounds,
    originalsOrShowPeakMult,
    distinctGames,
    overallPeakMult,
  }
}

function makeBossStage(
  id: string,
  label: string,
  rawCurrent: number,
  target: number,
  unit: 'count' | 'gc' | 'mult' = 'count',
): BossStageProgress {
  const safeTarget = Math.max(1, target)
  const current = round2(Math.max(0, rawCurrent))
  const clamped = Math.min(safeTarget, current)
  return {
    id,
    label,
    current,
    target: safeTarget,
    pct: Math.min(100, Math.round((clamped / safeTarget) * 100)),
    completed: current >= safeTarget,
    unit,
  }
}

export function evaluateBossChapterProgress(
  chapter: SoloBossChapterDef,
  ctx: BossChapterEvalContext,
): BossChapterProgress {
  const signals = scanBossLedgerSignals(ctx)
  const totalWagered = ctx.totalWagered ?? walletStore.getState().totalWagered
  const vaultBalanceGc = ctx.vaultBalanceGc ?? progressionStore.getState().vaultBalanceGc
  const prestigeRank = ctx.prestigeRank ?? progressionStore.getState().prestigeRank

  let stages: BossStageProgress[] = []

  switch (chapter.id) {
    case 'chapter-1-anime-ascendant':
      stages = [
        makeBossStage('s1', 'Hit 15×+ on your 1st Anime Slot', signals.anime15xGames.size, 1),
        makeBossStage('s2', 'Hit 15×+ on 2 distinct Anime Slots', signals.anime15xGames.size, 2),
      ]
      break
    case 'chapter-2-precision-grinder':
      stages = [
        makeBossStage('s1', 'Win 2 rounds in Mines, Crash, or Plinko', signals.precisionWins, 2),
        makeBossStage('s2', 'Win 5 rounds in Mines, Crash, or Plinko', signals.precisionWins, 5),
      ]
      break
    case 'chapter-3-market-sniper':
      stages = [
        makeBossStage('s1', 'Close 1 profitable Market Arena trade', signals.marketProfitableTrades, 1),
        makeBossStage('s2', 'Close 3 profitable Market Arena trades', signals.marketProfitableTrades, 3),
      ]
      break
    case 'chapter-4-table-shark':
      stages = [
        makeBossStage('s1', 'Win 2 hands on Blackjack / Poker / VIP Tables', signals.tableWins, 2),
        makeBossStage('s2', 'Win 5 hands on Blackjack / Poker / VIP Tables', signals.tableWins, 5),
      ]
      break
    case 'chapter-5-strict-legend':
      stages = [
        makeBossStage('s1', 'Hit 15×+ in Strict Odds Mode', signals.strictPeakMult, 15, 'mult'),
        makeBossStage('s2', 'Hit 50×+ in Strict Odds Mode', signals.strictPeakMult, 50, 'mult'),
      ]
      break
    case 'chapter-6-showtime-breaker':
      stages = [
        makeBossStage('s1', 'Complete 5 rounds on Originals or Live Shows', signals.originalsOrShowRounds, 5),
        makeBossStage('s2', 'Land a 10×+ hit on Originals or Live Shows', signals.originalsOrShowPeakMult, 10, 'mult'),
      ]
      break
    case 'chapter-7-vault-architect':
      stages = [
        makeBossStage('s1', 'Reach 25,000 GC lifetime practice wagered', totalWagered, 25_000, 'gc'),
        makeBossStage('s2', 'Lock 1,000+ GC inside your Practice Vault', vaultBalanceGc, 1_000, 'gc'),
      ]
      break
    case 'chapter-8-apex-omnibus':
      stages = [
        makeBossStage('s1', 'Play 5 distinct games across GamPo', signals.distinctGames.size, 5),
        makeBossStage('s2', 'Ascend to Prestige Rank I or higher', prestigeRank, 1),
        makeBossStage('s3', 'Land a 100×+ multiplier on any game', signals.overallPeakMult, 100, 'mult'),
      ]
      break
    default:
      stages = [makeBossStage('s1', 'Complete chapter objective', 0, 1)]
      break
  }

  const completedStages = stages.filter((s) => s.completed).length
  const totalStages = Math.max(1, stages.length)
  const pct = Math.round(stages.reduce((sum, s) => sum + s.pct, 0) / totalStages)
  return {
    chapter,
    stages,
    completedStages,
    totalStages,
    pct,
    ready: completedStages === stages.length,
  }
}

export function evaluateAllBossChapters(ctx: BossChapterEvalContext): BossChapterProgress[] {
  return SOLO_BOSS_CHAPTERS.map((chapter) => evaluateBossChapterProgress(chapter, ctx))
}

// ============================================================================
// Live Career Analytics Selector
// ============================================================================

export interface CareerAnalyticsSummary {
  trueNetPnlGc: number
  lifetimeWageredGc: number
  lifetimeWonGc: number
  totalRounds: number
  totalWins: number
  hitRatePct: number
  peakMultiplier: number
  peakMultiplierGame: string | null
  favoriteArena: {
    slug: string
    title: string
    route: string
    roundsPlayed: number
    accent: string
  } | null
  longestWinStreak: number
  currentWinStreak: number
  distinctGamesPlayed: number
}

export function computeCareerAnalytics(params: {
  ledger: readonly LedgerEntry[]
  totalWagered: number
  totalWon: number
  bestMultiplierByGame?: Readonly<Record<string, number>>
  unlockedRelics?: readonly UnlockedRelic[]
}): CareerAnalyticsSummary {
  const { ledger, totalWagered, totalWon, bestMultiplierByGame, unlockedRelics } = params
  const safeWagered = Number.isFinite(totalWagered) && totalWagered > 0 ? totalWagered : 0
  const safeWon = Number.isFinite(totalWon) && totalWon > 0 ? totalWon : 0

  let ledgerStaked = 0
  let ledgerReturned = 0
  let totalRounds = 0
  let totalWins = 0
  let longestWinStreak = 0
  let currentWinStreak = 0
  let peakMultiplier = 0
  let peakMultiplierGame: string | null = null
  let pendingStake: { slug: string; amount: number } | null = null

  for (const entry of ledger) {
    if (!entry) continue
    if (entry.kind === 'stake') {
      if (pendingStake) {
        // Previous stake settled as a 0-return loss
        currentWinStreak = 0
      }
      const amt = Math.abs(Number(entry.amount) || 0)
      const slug = resolveLedgerGameSlug(entry)
      ledgerStaked = round2(ledgerStaked + amt)
      totalRounds += 1
      pendingStake = { slug, amount: amt }
      continue
    }

    if (entry.kind === 'return') {
      if (entry.meta?.rollback === true || entry.meta?.refund === true) {
        pendingStake = null
        continue
      }
      const returnAmt = Math.max(0, Number(entry.amount) || 0)
      const slug = resolveLedgerGameSlug(entry, pendingStake?.slug)
      const stakeAmt = pendingStake?.amount ?? 0
      const hadPending = pendingStake !== null
      pendingStake = null

      if (!hadPending) {
        totalRounds += 1
      }
      ledgerReturned = round2(ledgerReturned + returnAmt)

      const metaMult = Number(entry.meta?.multiplier)
      const derivedMult = stakeAmt > 0 ? returnAmt / stakeAmt : 0
      const effectiveMult =
        Number.isFinite(metaMult) && metaMult > 0 ? metaMult : derivedMult

      if (Number.isFinite(effectiveMult) && effectiveMult > peakMultiplier) {
        peakMultiplier = round2(effectiveMult)
        peakMultiplierGame = slug ? (catalogBySlug[slug]?.title ?? slug) : null
      }

      const won = returnAmt > 0 && (stakeAmt === 0 || returnAmt >= stakeAmt)
      if (won) {
        totalWins += 1
        currentWinStreak += 1
        if (currentWinStreak > longestWinStreak) {
          longestWinStreak = currentWinStreak
        }
      } else {
        currentWinStreak = 0
      }
      continue
    }
  }

  if (pendingStake) {
    currentWinStreak = 0
  }

  if (bestMultiplierByGame) {
    for (const [rawSlug, rawMult] of Object.entries(bestMultiplierByGame)) {
      const mult = Number(rawMult)
      if (Number.isFinite(mult) && mult > peakMultiplier) {
        peakMultiplier = round2(mult)
        const slug = rawSlug.trim().toLowerCase()
        peakMultiplierGame = catalogBySlug[slug]?.title ?? slug
      }
    }
  }

  if (unlockedRelics) {
    for (const relic of unlockedRelics) {
      if (relic.multiplier > peakMultiplier) {
        peakMultiplier = round2(relic.multiplier)
        peakMultiplierGame = relic.gameTitle
      }
    }
  }

  const mastery = computeGameMastery(ledger, bestMultiplierByGame)
  const mostPlayed =
    mastery.length > 0
      ? [...mastery].sort((a, b) => b.roundsPlayed - a.roundsPlayed || b.personalBestMult - a.personalBestMult)[0]
      : null

  const lifetimeWageredGc = round2(Math.max(safeWagered, ledgerStaked))
  const lifetimeWonGc = round2(safeWagered > 0 ? safeWon : ledgerReturned)
  const trueNetPnlGc = round2(lifetimeWonGc - lifetimeWageredGc)
  const hitRatePct = totalRounds > 0 ? round2((totalWins / totalRounds) * 100) : 0

  return {
    trueNetPnlGc,
    lifetimeWageredGc,
    lifetimeWonGc,
    totalRounds,
    totalWins,
    hitRatePct,
    peakMultiplier,
    peakMultiplierGame,
    favoriteArena: mostPlayed
      ? {
          slug: mostPlayed.slug,
          title: mostPlayed.title,
          route: mostPlayed.route,
          roundsPlayed: mostPlayed.roundsPlayed,
          accent: mostPlayed.accent,
        }
      : null,
    longestWinStreak,
    currentWinStreak,
    distinctGamesPlayed: mastery.length,
  }
}

interface PersistedProgression {
  claimedRakebackWagered: number
  totalRakebackClaimedGc: number
  lastDailyReloadAt: number | null
  dailyReloadCount: number
  lastWeeklyBoostAt: number | null
  weeklyBoostCount: number
  lastMonthlyBoostAt: number | null
  monthlyBoostCount: number
  vaultBalanceGc: number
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
  prestigeRank: number
  lastPrestigeAscendedAt: number | null
  equippedCosmetics: EquippedCosmetics
  unlockedCosmeticIds: CosmeticId[]
  claimedMasteryIds: string[]
  claimedBossChapterIds: string[]
}

export interface ProgressionState extends PersistedProgression {
  pendingToasts: ProgressionToast[]
  activeChestReward: ChestRewardPayload | null
  claimRakeback: (now?: number) => ClaimResult
  claimDailyReload: (now?: number) => ClaimResult
  claimWeeklyBoost: (now?: number) => ClaimResult
  claimMonthlyBoost: (now?: number) => ClaimResult
  claimTierBonus: (tierId: VipTierId, now?: number) => ClaimResult
  claimAllTierBonuses: (now?: number) => BulkTierClaimResult
  depositToVault: (amountGc: number, now?: number) => VaultTransferResult
  withdrawFromVault: (amountGc: number, now?: number) => VaultTransferResult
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
  ascendPrestige: (now?: number) => PrestigeAscensionResult
  equipCosmetic: (slot: CosmeticSlot, cosmeticId: CosmeticId) => { ok: boolean; reason?: string }
  claimMasteryCrate: (
    slug: string,
    star: GameMasteryCrateStar,
    now?: number,
  ) => ClaimResult & { vipXpAdded?: number }
  claimAllMasteryCrates: (now?: number) => {
    ok: boolean
    claimedCount: number
    totalGc: number
    totalVipXp: number
    claimedIds: string[]
  }
  claimBossChapter: (
    chapterId: string,
    now?: number,
  ) => ClaimResult & { unlockedCosmetics: CosmeticId[]; vipXpAdded: number }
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
  lastWeeklyBoostAt: null,
  weeklyBoostCount: 0,
  lastMonthlyBoostAt: null,
  monthlyBoostCount: 0,
  vaultBalanceGc: 0,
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
  prestigeRank: 0,
  lastPrestigeAscendedAt: null,
  equippedCosmetics: { ...DEFAULT_EQUIPPED_COSMETICS },
  unlockedCosmeticIds: [],
  claimedMasteryIds: [],
  claimedBossChapterIds: [],
}

let vaultLedgerSeq = 0
function nextVaultLedgerId(now: number): string {
  vaultLedgerSeq += 1
  return `vault-${now.toString(36)}-${String(vaultLedgerSeq).padStart(4, '0')}`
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
      equippedCosmetics: { ...DEFAULT_EQUIPPED_COSMETICS },
      unlockedCosmeticIds: [],
      claimedMasteryIds: [],
      claimedBossChapterIds: [],
    }
  }

  const claimedTierBonuses = Array.isArray(stored.claimedTierBonuses)
    ? Array.from(new Set(stored.claimedTierBonuses.filter((id): id is VipTierId => isValidTierId(id))))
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
    lastWeeklyBoostAt: sanitizeTimestamp(stored.lastWeeklyBoostAt),
    weeklyBoostCount: Math.floor(sanitizeFiniteNonNeg(stored.weeklyBoostCount)),
    lastMonthlyBoostAt: sanitizeTimestamp(stored.lastMonthlyBoostAt),
    monthlyBoostCount: Math.floor(sanitizeFiniteNonNeg(stored.monthlyBoostCount)),
    vaultBalanceGc: sanitizeFiniteNonNeg(stored.vaultBalanceGc),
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
    prestigeRank: Math.min(MAX_PRESTIGE_LEVEL, Math.floor(sanitizeFiniteNonNeg(stored.prestigeRank))),
    lastPrestigeAscendedAt: sanitizeTimestamp(stored.lastPrestigeAscendedAt),
    equippedCosmetics: sanitizeEquippedCosmetics(stored.equippedCosmetics),
    unlockedCosmeticIds: sanitizeCosmeticIds(stored.unlockedCosmeticIds),
    claimedMasteryIds: sanitizeStringArray(stored.claimedMasteryIds, 500),
    claimedBossChapterIds: sanitizeStringArray(stored.claimedBossChapterIds, 32),
  }
}

function extractPersisted(state: ProgressionState): PersistedProgression {
  return {
    claimedRakebackWagered: state.claimedRakebackWagered,
    totalRakebackClaimedGc: state.totalRakebackClaimedGc,
    lastDailyReloadAt: state.lastDailyReloadAt,
    dailyReloadCount: state.dailyReloadCount,
    lastWeeklyBoostAt: state.lastWeeklyBoostAt,
    weeklyBoostCount: state.weeklyBoostCount,
    lastMonthlyBoostAt: state.lastMonthlyBoostAt,
    monthlyBoostCount: state.monthlyBoostCount,
    vaultBalanceGc: state.vaultBalanceGc,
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
    prestigeRank: state.prestigeRank,
    lastPrestigeAscendedAt: state.lastPrestigeAscendedAt,
    equippedCosmetics: state.equippedCosmetics,
    unlockedCosmeticIds: state.unlockedCosmeticIds,
    claimedMasteryIds: state.claimedMasteryIds,
    claimedBossChapterIds: state.claimedBossChapterIds,
  }
}

const initialProgression = loadProgression()
applyCosmeticsToDocument(initialProgression.equippedCosmetics)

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
      state.prestigeRank,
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

    const totalWagered = walletStore.getState().totalWagered
    const tier = getVipTierForWagered(totalWagered, state.bonusVipXp)
    const reloadAmount = tier.dailyReloadGc

    const credited = walletStore.getState().claimPracticeCredits(reloadAmount)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit daily reload.' }
    }

    set({
      lastDailyReloadAt: now,
      dailyReloadCount: state.dailyReloadCount + 1,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + reloadAmount),
    })
    pushRewardToast(`${tier.name} Daily Practice Reload`, reloadAmount, now)
    return {
      ok: true,
      amountGc: reloadAmount,
      nextAvailableAt: now + DAILY_RELOAD_COOLDOWN_MS,
    }
  },

  claimWeeklyBoost(now = Date.now()) {
    const state = get()
    const remaining = getWeeklyBoostRemainingMs(state.lastWeeklyBoostAt, now)
    if (remaining > 0) {
      return {
        ok: false,
        amountGc: 0,
        nextAvailableAt: now + remaining,
        reason: 'Weekly VIP boost is cooling down.',
      }
    }

    const totalWagered = walletStore.getState().totalWagered
    const { amountGc, tier } = computeWeeklyBoostGc(
      totalWagered,
      state.claimedRakebackWagered,
      state.bonusVipXp,
    )
    const credited = walletStore.getState().claimPracticeCredits(amountGc)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit weekly VIP boost.' }
    }

    set({
      lastWeeklyBoostAt: now,
      weeklyBoostCount: state.weeklyBoostCount + 1,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + amountGc),
    })
    pushRewardToast(`${tier.name} Weekly VIP Boost`, amountGc, now)
    return {
      ok: true,
      amountGc,
      nextAvailableAt: now + WEEKLY_BOOST_COOLDOWN_MS,
    }
  },

  claimMonthlyBoost(now = Date.now()) {
    const state = get()
    const remaining = getMonthlyBoostRemainingMs(state.lastMonthlyBoostAt, now)
    if (remaining > 0) {
      return {
        ok: false,
        amountGc: 0,
        nextAvailableAt: now + remaining,
        reason: 'Monthly VIP boost is cooling down.',
      }
    }

    const totalWagered = walletStore.getState().totalWagered
    const { amountGc, tier } = computeMonthlyBoostGc(totalWagered, state.bonusVipXp)
    const credited = walletStore.getState().claimPracticeCredits(amountGc)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit monthly VIP boost.' }
    }

    set({
      lastMonthlyBoostAt: now,
      monthlyBoostCount: state.monthlyBoostCount + 1,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + amountGc),
    })
    pushRewardToast(`${tier.name} Monthly VIP Boost`, amountGc, now)
    return {
      ok: true,
      amountGc,
      nextAvailableAt: now + MONTHLY_BOOST_COOLDOWN_MS,
    }
  },

  claimTierBonus(tierId, now = Date.now()) {
    const tier = getVipTierById(tierId)
    if (!tier) {
      return { ok: false, amountGc: 0, reason: 'Unknown VIP tier.' }
    }
    const state = get()
    if (state.claimedTierBonuses.includes(tier.id)) {
      return { ok: false, amountGc: 0, reason: `${tier.name} chest already claimed.` }
    }
    const effectiveVolume = safeEffectiveVolume(walletStore.getState().totalWagered, state.bonusVipXp)
    if (effectiveVolume < tier.minWagered) {
      return {
        ok: false,
        amountGc: 0,
        reason: `Reach ${formatCompactGc(tier.minWagered)} VIP progress to unlock ${tier.name}.`,
      }
    }

    const credited = walletStore.getState().claimPracticeCredits(tier.levelUpBonusGc)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit level-up chest.' }
    }

    const allowMultiplierSpin = tier.minWagered >= 15_000
    const chestPayload: ChestRewardPayload = {
      id: `vip-chest-${tier.id}-${now}`,
      title: `${tier.name} Level-Up Chest`,
      subtitle: `Unlocked at ${formatCompactGc(tier.minWagered)} VIP progress.`,
      tierLabel: `${tier.name.toUpperCase()} VIP CHEST`,
      accentHex: tier.accent,
      gcReward: tier.levelUpBonusGc,
      ...(allowMultiplierSpin ? { allowMultiplierSpin: true } : {}),
    }

    set({
      claimedTierBonuses: [...state.claimedTierBonuses, tier.id],
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + tier.levelUpBonusGc),
      activeChestReward: chestPayload,
    })
    pushRewardToast(`${tier.name} Level-Up Chest`, tier.levelUpBonusGc, now)
    return { ok: true, amountGc: tier.levelUpBonusGc }
  },

  claimAllTierBonuses(now = Date.now()) {
    const state = get()
    const totalWagered = walletStore.getState().totalWagered
    const unlocked = getUnlockedVipTiers(totalWagered, state.bonusVipXp)
    const claimedSet = new Set(state.claimedTierBonuses)
    const unclaimed = unlocked.filter((tier) => !claimedSet.has(tier.id))

    if (unclaimed.length === 0) {
      return { ok: false, claimedCount: 0, totalGc: 0, claimedIds: [] }
    }

    const totalGc = round2(unclaimed.reduce((sum, tier) => sum + tier.levelUpBonusGc, 0))
    const credited = walletStore.getState().claimPracticeCredits(totalGc)
    if (!credited) {
      return { ok: false, claimedCount: 0, totalGc: 0, claimedIds: [] }
    }

    const claimedIds = unclaimed.map((tier) => tier.id)
    const highest = unclaimed[unclaimed.length - 1]
    const allowMultiplierSpin = highest.minWagered >= 15_000
    const chestPayload: ChestRewardPayload = {
      id: `vip-chest-bulk-${highest.id}-${now}`,
      title:
        unclaimed.length === 1
          ? `${highest.name} Level-Up Chest`
          : `${unclaimed.length} VIP Level-Up Chests`,
      subtitle:
        unclaimed.length === 1
          ? `Unlocked at ${formatCompactGc(highest.minWagered)} VIP progress.`
          : `Collected ${unclaimed[0].name} through ${highest.name} chests in one sweep.`,
      tierLabel: `${highest.name.toUpperCase()} VIP CHESTS`,
      accentHex: highest.accent,
      gcReward: totalGc,
      ...(allowMultiplierSpin ? { allowMultiplierSpin: true } : {}),
    }

    set({
      claimedTierBonuses: [...state.claimedTierBonuses, ...claimedIds],
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + totalGc),
      activeChestReward: chestPayload,
    })
    pushRewardToast(
      unclaimed.length === 1
        ? `${highest.name} Level-Up Chest`
        : `${unclaimed.length} VIP Level-Up Chests`,
      totalGc,
      now,
    )
    return {
      ok: true,
      claimedCount: unclaimed.length,
      totalGc,
      claimedIds,
    }
  },

  depositToVault(amountGc, now = Date.now()) {
    const state = get()
    const amount = round2(Number(amountGc))
    if (!Number.isFinite(amount) || amount <= 0) {
      return {
        ok: false,
        amountGc: 0,
        vaultBalanceGc: state.vaultBalanceGc,
        reason: 'Enter a positive virtual GC amount to lock in Vault.',
      }
    }

    const wallet = walletStore.getState()
    const available = round2(Math.max(0, wallet.balance))
    if (amount > available) {
      return {
        ok: false,
        amountGc: 0,
        vaultBalanceGc: state.vaultBalanceGc,
        reason: 'Amount exceeds your active virtual practice bankroll.',
      }
    }

    const nextWalletBalance = round2(Math.max(0, available - amount))
    const nextVaultBalance = round2(state.vaultBalanceGc + amount)
    const entry: LedgerEntry = {
      id: nextVaultLedgerId(now),
      kind: 'adjustment',
      amount: -amount,
      balanceAfter: nextWalletBalance,
      createdAt: now,
      label: 'VIP Practice Vault Lock',
      meta: { action: 'vault-lock', vaultBalanceAfter: nextVaultBalance },
    }

    walletStore.setState({
      balance: nextWalletBalance,
      history: [...wallet.history, entry].slice(-MAX_WALLET_HISTORY),
    })
    set({ vaultBalanceGc: nextVaultBalance })
    return {
      ok: true,
      amountGc: amount,
      vaultBalanceGc: nextVaultBalance,
    }
  },

  withdrawFromVault(amountGc, now = Date.now()) {
    const state = get()
    const amount = round2(Number(amountGc))
    if (!Number.isFinite(amount) || amount <= 0) {
      return {
        ok: false,
        amountGc: 0,
        vaultBalanceGc: state.vaultBalanceGc,
        reason: 'Enter a positive virtual GC amount to release from Vault.',
      }
    }

    const availableVault = round2(Math.max(0, state.vaultBalanceGc))
    if (amount > availableVault) {
      return {
        ok: false,
        amountGc: 0,
        vaultBalanceGc: state.vaultBalanceGc,
        reason: 'Amount exceeds your protected VIP Practice Vault balance.',
      }
    }

    const wallet = walletStore.getState()
    const nextVaultBalance = round2(Math.max(0, availableVault - amount))
    const nextWalletBalance = round2(wallet.balance + amount)
    const entry: LedgerEntry = {
      id: nextVaultLedgerId(now),
      kind: 'adjustment',
      amount,
      balanceAfter: nextWalletBalance,
      createdAt: now,
      label: 'VIP Practice Vault Release',
      meta: { action: 'vault-release', vaultBalanceAfter: nextVaultBalance },
    }

    walletStore.setState({
      balance: nextWalletBalance,
      history: [...wallet.history, entry].slice(-MAX_WALLET_HISTORY),
    })
    set({ vaultBalanceGc: nextVaultBalance })
    return {
      ok: true,
      amountGc: amount,
      vaultBalanceGc: nextVaultBalance,
    }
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
    pushRewardToast('Practice Vault Drop', PRACTICE_RAIN_GC, now)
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

    const boostedXp = Math.round(xp * getPrestigePerks(state.prestigeRank).xpMultiplier)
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
            vipXpReward: boostedXp > 0 ? boostedXp : undefined,
            allowMultiplierSpin: true,
          }
        : null

    set({
      claimedBadges: [...state.claimedBadges, trimmedId],
      bonusVipXp: state.bonusVipXp + boostedXp,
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
    const rawVipXp = Math.max(0, Math.round(Number(classification.bonusVipXp) || 0))
    const bonusVipXp = Math.round(rawVipXp * getPrestigePerks(state.prestigeRank).xpMultiplier)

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

  ascendPrestige(now = Date.now()) {
    const state = get()
    const wallet = walletStore.getState()
    const effectiveVolume = safeEffectiveVolume(wallet.totalWagered, state.bonusVipXp)
    const evalRes = evaluatePrestigeAscension(effectiveVolume, wallet.level, state.prestigeRank)
    if (!evalRes.canAscend) {
      return {
        ok: false,
        newRank: state.prestigeRank,
        tributeGc: 0,
        perks: evalRes.currentPerks,
        reason: `Reach ${evalRes.requirement.tierHint} to ascend to ${evalRes.requirement.nextLabel}.`,
      }
    }

    const nextRank = evalRes.requirement.nextRank
    const tributeGc = evalRes.requirement.tributeGc
    const nextPerks = evalRes.nextPerks

    const credited = walletStore.getState().claimPracticeCredits(tributeGc)
    if (!credited) {
      return {
        ok: false,
        newRank: state.prestigeRank,
        tributeGc: 0,
        perks: evalRes.currentPerks,
        reason: 'Unable to credit Prestige Ascension tribute.',
      }
    }

    const chestPayload: ChestRewardPayload = {
      id: `prestige-ascend-${nextRank}-${now}`,
      title: `${nextPerks.label} Ascended`,
      subtitle: `${nextPerks.crestName} unlocked · Permanent +${nextPerks.xpBonusPct}% XP & +${nextPerks.rakebackBoostPct}% Rakeback Boost!`,
      tierLabel: `${nextPerks.label.toUpperCase()} ASCENSION`,
      accentHex: nextPerks.crestAccent,
      gcReward: tributeGc,
      allowMultiplierSpin: true,
    }

    set({
      prestigeRank: nextRank,
      lastPrestigeAscendedAt: now,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + tributeGc),
      activeChestReward: chestPayload,
    })

    pushRewardToast(`${nextPerks.label} Ascension Tribute`, tributeGc, now)
    return {
      ok: true,
      newRank: nextRank,
      tributeGc,
      perks: nextPerks,
    }
  },

  equipCosmetic(slot, cosmeticId) {
    const item = getCosmeticById(cosmeticId)
    if (!item || item.slot !== slot) {
      return { ok: false, reason: 'Cosmetic item does not match this loadout slot.' }
    }
    const state = get()
    const effectiveVolumeGc = safeEffectiveVolume(walletStore.getState().totalWagered, state.bonusVipXp)
    const unlocked = isCosmeticUnlocked(item, {
      effectiveVolumeGc,
      prestigeRank: state.prestigeRank,
      claimedBossChapterIds: state.claimedBossChapterIds,
      unlockedCosmeticIds: state.unlockedCosmeticIds,
    })
    if (!unlocked) {
      return { ok: false, reason: `Locked: ${item.unlockLabel}` }
    }

    const nextEquipped: EquippedCosmetics = {
      ...state.equippedCosmetics,
      [slot]: item.id,
    }
    applyCosmeticsToDocument(nextEquipped)
    set({ equippedCosmetics: nextEquipped })
    return { ok: true }
  },

  claimMasteryCrate(slug, star, now = Date.now()) {
    const normalizedSlug = String(slug ?? '').trim().toLowerCase()
    const tier = GAME_MASTERY_TIERS.find((t) => t.star === star)
    if (!normalizedSlug || !tier) {
      return { ok: false, amountGc: 0, reason: 'Unknown game mastery crate.' }
    }

    const crateId = makeMasteryCrateId(normalizedSlug, tier.star)
    const state = get()
    if (state.claimedMasteryIds.includes(crateId)) {
      return { ok: false, amountGc: 0, reason: `${tier.label} Mastery Crate already claimed.` }
    }

    const wallet = walletStore.getState()
    const mastery = computeGameMastery(wallet.history, wallet.bestMultiplierByGame)
    const entry = mastery.find((m) => m.slug === normalizedSlug)
    if (!entry || entry.starRank < tier.star) {
      return {
        ok: false,
        amountGc: 0,
        reason: `Reach ${tier.label} (${tier.minRounds} rounds) on ${catalogBySlug[normalizedSlug]?.title ?? normalizedSlug} to unlock this crate.`,
      }
    }

    const credited = walletStore.getState().claimPracticeCredits(tier.crateRewardGc)
    if (!credited) {
      return { ok: false, amountGc: 0, reason: 'Unable to credit Mastery Crate reward.' }
    }

    const vipXpAdded = Math.round(tier.vipXpReward * getPrestigePerks(state.prestigeRank).xpMultiplier)
    const chestPayload: ChestRewardPayload | null =
      tier.crateRewardGc >= 4_000
        ? {
            id: `mastery-${crateId}-${now}`,
            title: `${entry.title} · ${tier.label} Crate`,
            subtitle: `Game Mastery milestone conquered across ${entry.roundsPlayed} rounds.`,
            tierLabel: `${tier.shortLabel.toUpperCase()} MASTERY CRATE`,
            accentHex: tier.accent,
            gcReward: tier.crateRewardGc,
            vipXpReward: vipXpAdded,
            allowMultiplierSpin: true,
          }
        : null

    set({
      claimedMasteryIds: [...state.claimedMasteryIds, crateId],
      bonusVipXp: state.bonusVipXp + vipXpAdded,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + tier.crateRewardGc),
      ...(chestPayload ? { activeChestReward: chestPayload } : {}),
    })

    pushRewardToast(`${entry.title} ${tier.label} Mastery Crate`, tier.crateRewardGc, now)
    return { ok: true, amountGc: tier.crateRewardGc, vipXpAdded }
  },

  claimAllMasteryCrates(now = Date.now()) {
    const state = get()
    const wallet = walletStore.getState()
    const mastery = computeGameMastery(wallet.history, wallet.bestMultiplierByGame)
    const claimedSet = new Set(state.claimedMasteryIds)
    const xpMult = getPrestigePerks(state.prestigeRank).xpMultiplier

    const newIds: string[] = []
    let totalGc = 0
    let totalVipXp = 0

    for (const entry of mastery) {
      for (const tier of GAME_MASTERY_TIERS) {
        if (entry.starRank < tier.star) break
        const crateId = makeMasteryCrateId(entry.slug, tier.star)
        if (claimedSet.has(crateId)) continue
        claimedSet.add(crateId)
        newIds.push(crateId)
        totalGc = round2(totalGc + tier.crateRewardGc)
        totalVipXp += Math.round(tier.vipXpReward * xpMult)
      }
    }

    if (newIds.length === 0 || totalGc <= 0) {
      return { ok: false, claimedCount: 0, totalGc: 0, totalVipXp: 0, claimedIds: [] }
    }

    const credited = walletStore.getState().claimPracticeCredits(totalGc)
    if (!credited) {
      return { ok: false, claimedCount: 0, totalGc: 0, totalVipXp: 0, claimedIds: [] }
    }

    set({
      claimedMasteryIds: [...state.claimedMasteryIds, ...newIds],
      bonusVipXp: state.bonusVipXp + totalVipXp,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + totalGc),
    })

    pushRewardToast(
      newIds.length === 1 ? 'Game Mastery Crate Claimed' : `${newIds.length} Mastery Crates Claimed`,
      totalGc,
      now,
    )
    return {
      ok: true,
      claimedCount: newIds.length,
      totalGc,
      totalVipXp,
      claimedIds: newIds,
    }
  },

  claimBossChapter(chapterId, now = Date.now()) {
    const chapter = SOLO_BOSS_CHAPTERS.find((c) => c.id === chapterId)
    if (!chapter) {
      return { ok: false, amountGc: 0, unlockedCosmetics: [], vipXpAdded: 0, reason: 'Unknown Solo Boss Chapter.' }
    }

    const state = get()
    if (state.claimedBossChapterIds.includes(chapter.id)) {
      return {
        ok: false,
        amountGc: 0,
        unlockedCosmetics: [],
        vipXpAdded: 0,
        reason: `Chapter ${chapter.roman}: ${chapter.title} already conquered.`,
      }
    }

    const wallet = walletStore.getState()
    const evalRes = evaluateBossChapterProgress(chapter, {
      ledger: wallet.history,
      bestMultiplierByGame: wallet.bestMultiplierByGame,
      totalWagered: wallet.totalWagered,
      vaultBalanceGc: state.vaultBalanceGc,
      prestigeRank: state.prestigeRank,
      oddsMode: oddsModeStore.getState().mode,
    })
    if (!evalRes.ready) {
      return {
        ok: false,
        amountGc: 0,
        unlockedCosmetics: [],
        vipXpAdded: 0,
        reason: `Complete all ${evalRes.totalStages} stages of ${chapter.title} to claim.`,
      }
    }

    const credited = walletStore.getState().claimPracticeCredits(chapter.rewardGc)
    if (!credited) {
      return {
        ok: false,
        amountGc: 0,
        unlockedCosmetics: [],
        vipXpAdded: 0,
        reason: 'Unable to credit Solo Boss Chapter reward.',
      }
    }

    const vipXpAdded = Math.round(chapter.vipXpReward * getPrestigePerks(state.prestigeRank).xpMultiplier)
    const nextUnlockedCosmetics = Array.from(
      new Set<CosmeticId>([...state.unlockedCosmeticIds, ...chapter.rewardCosmeticIds]),
    )

    const cosmeticNames = chapter.rewardCosmeticIds
      .map((id) => getCosmeticById(id)?.name)
      .filter((name): name is string => Boolean(name))

    const chestPayload: ChestRewardPayload = {
      id: `boss-${chapter.id}-${now}`,
      title: `Chapter ${chapter.roman}: ${chapter.title}`,
      subtitle:
        cosmeticNames.length > 0
          ? `Boss Chapter Conquered! Unlocked cosmetic: ${cosmeticNames.join(' & ')}.`
          : 'Solo Boss Chapter Conquered!',
      tierLabel: chapter.categoryBadge,
      accentHex: chapter.accent,
      gcReward: chapter.rewardGc,
      vipXpReward: vipXpAdded,
      allowMultiplierSpin: true,
    }

    set({
      claimedBossChapterIds: [...state.claimedBossChapterIds, chapter.id],
      unlockedCosmeticIds: nextUnlockedCosmetics,
      bonusVipXp: state.bonusVipXp + vipXpAdded,
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + chapter.rewardGc),
      activeChestReward: chestPayload,
    })

    pushRewardToast(`Boss Cleared: ${chapter.title}`, chapter.rewardGc, now)
    return {
      ok: true,
      amountGc: chapter.rewardGc,
      unlockedCosmetics: [...chapter.rewardCosmeticIds],
      vipXpAdded,
    }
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
    const resetEquipped = { ...DEFAULT_EQUIPPED_COSMETICS }
    applyCosmeticsToDocument(resetEquipped)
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
      equippedCosmetics: resetEquipped,
      unlockedCosmeticIds: [],
      claimedMasteryIds: [],
      claimedBossChapterIds: [],
      pendingToasts: [],
      activeChestReward: null,
    })
  },
}))

progressionStore.subscribe((state) => {
  writeStorage(PROGRESSION_STORAGE_KEY, extractPersisted(state))
})

export const useProgressionStore = progressionStore
