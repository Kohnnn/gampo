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
export const WEEKLY_BOOST_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000
export const MONTHLY_BOOST_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000
export const PRACTICE_RAIN_GC = 250
export const PRACTICE_RAIN_COOLDOWN_MS = 10 * 60 * 1000
export const MAX_RAKEBACK_CLAIM_GC = Number.MAX_SAFE_INTEGER
export const DAILY_STREAK_REWARDS = [250, 350, 500, 750, 1000, 1500, 2500] as const
export const APEX_PRESTIGE_BASE_WAGERED = 1_000_000_000
export const APEX_PRESTIGE_STEP_GC = 1_000_000_000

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
  const rakebackGc = round2(unclaimedVolumeGc * tier.rakebackRate)
  return {
    unclaimedVolumeGc,
    rakebackGc,
    rate: tier.rakebackRate,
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
