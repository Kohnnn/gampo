import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowUpRight,
  Award,
  BarChart3,
  BookOpen,
  Briefcase,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Coins,
  Crown,
  Eye,
  Flame,
  Gift,
  Info,
  Lock,
  Package,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCw,
  Search,
  Shield,
  Sparkles,
  Swords,
  Tag,
  Trash2,
  TrendingUp,
  Trophy,
  Users,
  X,
  Zap,
} from 'lucide-react'
import confetti from 'canvas-confetti'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { SkinInspectModal } from '../../ui/SkinInspectModal'
import { PixiCaseReel, type CaseReelItem } from '../../engines/showcase'
import { resolveCaseImageUrl } from '../../engines/showcase/PixiCaseReel'
import { nextFloat } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { formatCredits, round2 } from '../../core/format'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsWinChance,
} from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import {
  buildCodexSummary,
  buildCustomPracticeCase,
  buildDailyFreeCaseDef,
  CAPSULE_RARITY_ODDS,
  classifyItemRarityTier,
  computeCaseEv,
  computeContainerRoiStats,
  DAILY_FREE_CASES,
  executeTradeUpContract,
  formatFloatWear,
  formatSkinDisplayName,
  inferContainerCategory,
  inferItemKind,
  loadAllContainers,
  loadCsPricesIndex,
  previewTradeUpContract,
  rollCaseDrop,
  rollDailyFreeCaseDrop,
  rolledDropToCaseDrop,
  simulateBulkContainerOpens,
  SOUVENIR_RARITY_ODDS,
  VALVE_RARITY_ODDS,
  WEAR_BANDS,
  WEAR_META,
  type AllContainersBundle,
  type BulkSimCurvePoint,
  type BulkSimResult,
  type ContainerCategory,
  type CsCaseDef,
  type CsCaseItem,
  type CsPricesIndex,
  type DopplerPhase,
  type RolledSkinDrop,
  type TradeUpMode,
  type ValveRarityTierKey,
  type WearShort,
} from '../../core/csEconomy'
import type { BetResult, CaseDrop, GameSlug, VipRank } from '../../core/types'

// ---------------------------------------------------------------------------
// Backward-compatible & v2/v3 Exported Types
// ---------------------------------------------------------------------------

export type ManifestItem = {
  id: string
  name: string
  image?: string
  rarity?: string
  color?: string
  multiplier?: number
  valueGc?: number
  isRare?: boolean
}

export type ManifestCase = {
  id: string
  name: string
  image?: string
  description?: string | null
  tier?: string
  items?: ManifestItem[]
  openPriceGc?: number
}

export type BattleTeamId = 'A' | 'B' | 'C'
export type CaseBattleFormat = '1v1' | '1v1v1' | '1v1v1v1' | '2v2' | '2v2v2' | 'group'
export type CaseBattleRuleset = 'standard' | 'cursed' | 'terminal' | 'jackpot'

export type CaseBattleSeat = {
  id: string
  name: string
  isHuman: boolean
  team?: 'A' | 'B'
  drops: CaseDrop[]
  totalValue: number
}

export type CaseBattleV2Seat = {
  id: string
  name: string
  isHuman: boolean
  team?: BattleTeamId
  drops?: CaseDrop[]
  totalValue: number
  lastRoundValue?: number
}

export type CaseBattleResolution = {
  winnerIds: string[]
  winningScore: number
  totalPot: number
  payoutPerWinner: number
  humanWon: boolean
  humanPayout: number
  crazyMode?: boolean
  winningTeam?: 'A' | 'B' | 'tie'
}

export type JackpotSlice = {
  seatId: string
  team?: BattleTeamId
  name: string
  value: number
  pct: number
  startPct: number
  endPct: number
}

export type CaseBattleV2Options = {
  format?: CaseBattleFormat
  ruleset?: CaseBattleRuleset
  jackpotRoll?: number
  rngScope?: string
  crazyMode?: boolean
  teamBattle?: boolean
}

export type CaseBattleV2Resolution = CaseBattleResolution & {
  format: CaseBattleFormat
  ruleset: CaseBattleRuleset
  winningTeamV2?: BattleTeamId | 'tie'
  jackpotSlices?: JackpotSlice[]
  jackpotRollPct?: number
  isGroupSplit?: boolean
  potDrops: CaseDrop[]
}

export type TradeUpResolution = {
  valid: boolean
  reason?: string
  targetTier: number
  targetRarity: RarityKey
  estimatedValue: number
}

export type RarityKey = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic'

type CasesTab = 'unbox' | 'battles' | 'trade' | 'roi' | 'codex' | 'daily'

const VALID_TABS: readonly CasesTab[] = ['unbox', 'battles', 'trade', 'roi', 'codex', 'daily']
const VALID_CATS: readonly ContainerCategory[] = [
  'cases',
  'souvenirs',
  'collections',
  'capsules',
  'custom',
]

// ---------------------------------------------------------------------------
// Constants & Fallback Catalog
// ---------------------------------------------------------------------------

const game: GameSlug = 'cases'
const BOT_NAMES = ['KestrelBot', 'ViperBot', 'ApexBot', 'FrostBot', 'OrionBot'] as const
const RARITY_ORDER: readonly RarityKey[] = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic']
const VIP_ORDER: readonly VipRank[] = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'obsidian']
const MAX_BATTLE_QUEUE = 10
const ROI_QUANTITIES = [10, 50, 100, 500] as const

const CATEGORY_META: Readonly<
  Record<ContainerCategory, { label: string; shortLabel: string; accent: string; badge: string }>
> = {
  cases: {
    label: 'Weapon Cases',
    shortLabel: 'Weapon Cases',
    accent: '#38bdf8',
    badge: 'Valve Odds',
  },
  souvenirs: {
    label: 'Souvenirs',
    shortLabel: 'Souvenirs',
    accent: '#f59e0b',
    badge: 'Souvenir Odds',
  },
  collections: {
    label: 'Collections',
    shortLabel: 'Collections',
    accent: '#a855f7',
    badge: 'Collection Odds',
  },
  capsules: {
    label: 'Capsules',
    shortLabel: 'Capsules',
    accent: '#ec4899',
    badge: 'Capsule Odds',
  },
  custom: {
    label: 'Custom EV',
    shortLabel: 'Custom EV',
    accent: '#00e701',
    badge: '95% RTP',
  },
}

const RARITY_STYLES: Record<RarityKey, { hex: string; border: string; bg: string; label: string }> = {
  common: { hex: '#94a3b8', border: 'border-slate-400/40', bg: 'bg-slate-500/15', label: 'Consumer' },
  uncommon: { hex: '#34d399', border: 'border-emerald-400/45', bg: 'bg-emerald-500/15', label: 'Industrial' },
  rare: { hex: '#4b69ff', border: 'border-blue-400/50', bg: 'bg-blue-500/15', label: 'Mil-Spec' },
  epic: { hex: '#8847ff', border: 'border-purple-400/55', bg: 'bg-purple-500/15', label: 'Restricted' },
  legendary: { hex: '#d32ce6', border: 'border-fuchsia-400/55', bg: 'bg-fuchsia-500/15', label: 'Classified' },
  mythic: { hex: '#eb4b4b', border: 'border-rose-400/65', bg: 'bg-rose-500/20', label: 'Covert' },
}

const TRADE_RARITY_PILLS: ReadonlyArray<{ id: 'all' | ValveRarityTierKey; label: string; color: string }> = [
  { id: 'all', label: 'All', color: '#94a3b8' },
  { id: 'consumer', label: 'Consumer', color: '#b0c3d9' },
  { id: 'industrial', label: 'Industrial', color: '#5e98d9' },
  { id: 'milSpec', label: 'Mil-Spec', color: '#4b69ff' },
  { id: 'restricted', label: 'Restricted', color: '#8847ff' },
  { id: 'classified', label: 'Classified', color: '#d32ce6' },
]

const DOPPLER_STYLES: Record<DopplerPhase, { gradient: string; text: string; border: string }> = {
  Ruby: {
    gradient: 'linear-gradient(135deg, #ff1e56, #b91c1c, #ff4d8d)',
    text: '#fff1f2',
    border: '#fb7185',
  },
  Sapphire: {
    gradient: 'linear-gradient(135deg, #2563eb, #0284c7, #38bdf8)',
    text: '#eff6ff',
    border: '#60a5fa',
  },
  Emerald: {
    gradient: 'linear-gradient(135deg, #10b981, #059669, #34d399)',
    text: '#ecfdf5',
    border: '#34d399',
  },
  'Black Pearl': {
    gradient: 'linear-gradient(135deg, #312e81, #581c87, #0f172a)',
    text: '#f5f3ff',
    border: '#a78bfa',
  },
  'Phase 1': {
    gradient: 'linear-gradient(135deg, #4c1d95, #be185d)',
    text: '#fdf2f8',
    border: '#f472b6',
  },
  'Phase 2': {
    gradient: 'linear-gradient(135deg, #be185d, #ec4899, #a855f7)',
    text: '#fdf2f8',
    border: '#f472b6',
  },
  'Phase 3': {
    gradient: 'linear-gradient(135deg, #0f766e, #1d4ed8)',
    text: '#ecfeff',
    border: '#2dd4bf',
  },
  'Phase 4': {
    gradient: 'linear-gradient(135deg, #1d4ed8, #3b82f6, #06b6d4)',
    text: '#eff6ff',
    border: '#60a5fa',
  },
}

const JACKPOT_PALETTE = ['#00e701', '#38bdf8', '#f59e0b', '#ec4899', '#a855f7', '#ef4444'] as const

const WEAR_BADGE_STYLES: Readonly<
  Record<
    WearShort,
    { label: string; short: WearShort; hex: string; border: string; bg: string; text: string }
  >
> = {
  FN: {
    label: 'Factory New',
    short: 'FN',
    hex: '#10b981',
    border: 'border-emerald-400/65',
    bg: 'bg-emerald-500/20',
    text: 'text-emerald-300',
  },
  MW: {
    label: 'Minimal Wear',
    short: 'MW',
    hex: '#38bdf8',
    border: 'border-sky-400/65',
    bg: 'bg-sky-500/20',
    text: 'text-sky-300',
  },
  FT: {
    label: 'Field-Tested',
    short: 'FT',
    hex: '#f59e0b',
    border: 'border-amber-400/65',
    bg: 'bg-amber-500/20',
    text: 'text-amber-300',
  },
  WW: {
    label: 'Well-Worn',
    short: 'WW',
    hex: '#fb923c',
    border: 'border-orange-400/65',
    bg: 'bg-orange-500/20',
    text: 'text-orange-300',
  },
  BS: {
    label: 'Battle-Scarred',
    short: 'BS',
    hex: '#f43f5e',
    border: 'border-rose-400/65',
    bg: 'bg-rose-500/20',
    text: 'text-rose-300',
  },
}

const BATTLE_TEAM_META: Readonly<
  Record<
    BattleTeamId,
    {
      name: string
      shortName: string
      rosterHint: string
      badgeClasses: string
      cardBorder: string
      scoreText: string
      barColor: string
      glowColor: string
    }
  >
> = {
  A: {
    name: 'Team Alpha',
    shortName: 'Alpha',
    rosterHint: 'You + Bot Ally',
    badgeClasses: 'border-cyan-400/65 bg-cyan-500/20 text-cyan-200',
    cardBorder: 'border-cyan-400/55 bg-cyan-950/20',
    scoreText: 'text-cyan-300',
    barColor: '#22d3ee',
    glowColor: 'rgba(34,211,238,0.22)',
  },
  B: {
    name: 'Team Bravo',
    shortName: 'Bravo',
    rosterHint: '2 Rival Bots',
    badgeClasses: 'border-amber-400/65 bg-amber-500/20 text-amber-200',
    cardBorder: 'border-amber-400/50 bg-amber-950/15',
    scoreText: 'text-amber-300',
    barColor: '#f59e0b',
    glowColor: 'rgba(245,158,11,0.2)',
  },
  C: {
    name: 'Team Charlie',
    shortName: 'Charlie',
    rosterHint: '2 Rival Bots',
    badgeClasses: 'border-violet-400/65 bg-violet-500/20 text-violet-200',
    cardBorder: 'border-violet-400/50 bg-violet-950/15',
    scoreText: 'text-violet-300',
    barColor: '#a78bfa',
    glowColor: 'rgba(167,139,250,0.2)',
  },
}

const FALLBACK_OFFICIAL_CASES: CsCaseDef[] = [
  {
    id: 'crate-4904',
    name: 'Kilowatt Case',
    image: '',
    description: 'Valve CS2 Weapon Case with Buff163 reference pricing.',
    mode: 'official',
    category: 'weapon',
    containerCategory: 'cases',
    tier: 'official',
    casePriceGc: 0.07,
    keyPriceGc: 2.5,
    openPriceGc: 2.57,
    priceSource: 'buff163',
    items: [
      {
        id: 'fb-kilo-1',
        name: 'Nova | Dark Sigil',
        image: '',
        rarity: 'Mil-Spec Grade',
        color: '#4b69ff',
        isRare: false,
        minFloat: 0,
        maxFloat: 0.7,
        statTrak: true,
        medianValueGc: 0.14,
        valueGc: 0.14,
      },
      {
        id: 'fb-kilo-2',
        name: 'M4A4 | Etch Lord',
        image: '',
        rarity: 'Restricted',
        color: '#8847ff',
        isRare: false,
        minFloat: 0,
        maxFloat: 1,
        statTrak: true,
        medianValueGc: 1.2,
        valueGc: 1.2,
      },
      {
        id: 'fb-kilo-3',
        name: 'USP-S | Jawbreaker',
        image: '',
        rarity: 'Classified',
        color: '#d32ce6',
        isRare: false,
        minFloat: 0,
        maxFloat: 1,
        statTrak: true,
        medianValueGc: 7.5,
        valueGc: 7.5,
      },
      {
        id: 'fb-kilo-4',
        name: 'AK-47 | Inheritance',
        image: '',
        rarity: 'Covert',
        color: '#eb4b4b',
        isRare: false,
        minFloat: 0,
        maxFloat: 0.8,
        statTrak: true,
        medianValueGc: 78,
        valueGc: 78,
      },
      {
        id: 'fb-kilo-5',
        name: '★ Kukri Knife | Fade',
        image: '',
        rarity: 'Covert',
        color: '#e4ae39',
        isRare: true,
        minFloat: 0,
        maxFloat: 0.08,
        statTrak: true,
        medianValueGc: 440,
        valueGc: 440,
      },
    ],
  },
]

const FALLBACK_CUSTOM_CASES: CsCaseDef[] = [
  {
    id: 'budget-1gc',
    name: '1 GC Budget Starter',
    image: '',
    description: '95% RTP calibrated budget starter case.',
    mode: 'custom',
    category: 'budget',
    containerCategory: 'custom',
    tier: 'budget',
    evGc: 0.92,
    rtpPct: 95,
    openPriceGc: 0.97,
    priceSource: 'buff163',
    items: [
      {
        id: 'fb-cust-1',
        name: 'Glock-18 | Oxide Blaze',
        image: '',
        rarity: 'Mil-Spec Grade',
        color: '#4b69ff',
        isRare: false,
        minFloat: 0,
        maxFloat: 0.85,
        wear: 'FT',
        dropPct: 75,
        medianValueGc: 0.35,
        valueGc: 0.35,
      },
      {
        id: 'fb-cust-2',
        name: 'AK-47 | Slate',
        image: '',
        rarity: 'Restricted',
        color: '#8847ff',
        isRare: false,
        minFloat: 0,
        maxFloat: 1,
        wear: 'FT',
        dropPct: 25,
        medianValueGc: 2.63,
        valueGc: 2.63,
      },
    ],
  },
]

const INITIAL_BUNDLE: AllContainersBundle = {
  cases: FALLBACK_OFFICIAL_CASES,
  souvenirs: [],
  collections: [],
  capsules: [],
  custom: FALLBACK_CUSTOM_CASES,
  all: [...FALLBACK_OFFICIAL_CASES, ...FALLBACK_CUSTOM_CASES],
}

// ---------------------------------------------------------------------------
// Pure, Exported Helpers (Backward-Compatible + v2/v3)
// ---------------------------------------------------------------------------

export function rarityName(value?: string): RarityKey {
  const text = String(value ?? 'common').toLowerCase()
  if (
    text.includes('covert') ||
    text.includes('extraordinary') ||
    text.includes('contraband') ||
    text.includes('mythic')
  ) {
    return 'mythic'
  }
  if (text.includes('classified') || text.includes('exotic') || text.includes('legendary')) {
    return 'legendary'
  }
  if (text.includes('restricted') || text.includes('remarkable') || text.includes('epic')) {
    return 'epic'
  }
  if (text.includes('mil-spec') || text.includes('high grade') || text.includes('rare')) {
    return 'rare'
  }
  if (text.includes('industrial') || text.includes('uncommon')) return 'uncommon'
  return 'common'
}

export function rarityTier(value?: string): number {
  return RARITY_ORDER.indexOf(rarityName(value)) + 1
}

export function pickWeightedCaseItem(
  items: readonly ManifestItem[],
  scope: string,
): { item: ManifestItem; index: number } {
  if (!items.length) {
    return { item: FALLBACK_OFFICIAL_CASES[0].items[0], index: 0 }
  }
  const weights = items.map((entry) => {
    if (entry.isRare) return 0.45
    const r = rarityName(entry.rarity)
    if (r === 'mythic') return 1.8
    if (r === 'legendary') return 5.5
    if (r === 'epic') return 18
    if (r === 'rare') return 55
    return 70
  })
  const total = weights.reduce((sum, w) => sum + w, 0)
  let cursor = nextFloat(scope) * total
  for (let i = 0; i < items.length; i += 1) {
    cursor -= weights[i]
    if (cursor <= 0) return { item: items[i], index: i }
  }
  return { item: items[items.length - 1], index: items.length - 1 }
}

/**
 * Authentic CS2 Trade-Up float formula:
 * outputFloat = avgInputFloat * (targetMaxFloat - targetMinFloat) + targetMinFloat
 */
export function computeTradeUpFloat(avgInputFloat: number, minFloat: number, maxFloat: number): number {
  const safeAvg = Number.isFinite(avgInputFloat) ? Math.min(1, Math.max(0, avgInputFloat)) : 0.25
  const lo = Number.isFinite(minFloat) ? Math.min(0.9999, Math.max(0, minFloat)) : 0
  const hi = Number.isFinite(maxFloat) ? Math.min(1, Math.max(lo, maxFloat)) : 1
  const raw = safeAvg * (hi - lo) + lo
  return Math.round(Math.min(hi, Math.max(lo, raw)) * 1_000_000) / 1_000_000
}

function seatEffectiveScore(seat: CaseBattleV2Seat, ruleset: CaseBattleRuleset): number {
  if (ruleset === 'terminal') {
    if (typeof seat.lastRoundValue === 'number' && Number.isFinite(seat.lastRoundValue)) {
      return round2(Math.max(0, seat.lastRoundValue))
    }
    if (seat.drops && seat.drops.length > 0) {
      return round2(Math.max(0, Number(seat.drops[seat.drops.length - 1].value ?? 0)))
    }
  }
  return round2(Math.max(0, seat.totalValue))
}

function buildJackpotSlices(
  contenders: ReadonlyArray<{ seatId: string; team?: BattleTeamId; name: string; value: number }>,
): JackpotSlice[] {
  if (!contenders.length) return []
  const positiveSum = contenders.reduce((sum, c) => sum + Math.max(0, c.value), 0)
  const useEqual = positiveSum <= 0
  let cursor = 0
  return contenders.map((c, idx) => {
    const rawPct = useEqual ? 100 / contenders.length : (Math.max(0, c.value) / positiveSum) * 100
    const startPct = round2(cursor)
    const endPct = idx === contenders.length - 1 ? 100 : round2(cursor + rawPct)
    cursor += rawPct
    return {
      seatId: c.seatId,
      team: c.team,
      name: c.name,
      value: round2(Math.max(0, c.value)),
      pct: round2(rawPct),
      startPct,
      endPct,
    }
  })
}

export function resolveCaseBattleV2(
  seats: ReadonlyArray<CaseBattleV2Seat>,
  options?: CaseBattleV2Options,
): CaseBattleV2Resolution {
  const ruleset: CaseBattleRuleset =
    options?.ruleset ?? (options?.crazyMode ? 'cursed' : 'standard')

  const inferredFormat: CaseBattleFormat =
    options?.format ??
    (options?.teamBattle && seats.length === 4
      ? '2v2'
      : seats.length === 6
        ? '2v2v2'
        : seats.length === 3
          ? '1v1v1'
          : seats.length === 4
            ? '1v1v1v1'
            : '1v1')

  if (!seats.length) {
    return {
      winnerIds: [],
      winningScore: 0,
      totalPot: 0,
      payoutPerWinner: 0,
      humanWon: false,
      humanPayout: 0,
      crazyMode: ruleset === 'cursed',
      format: inferredFormat,
      ruleset,
      potDrops: [],
    }
  }

  const totalPot = round2(seats.reduce((sum, s) => sum + Math.max(0, s.totalValue), 0))
  const potDrops = seats.flatMap((s) => s.drops ?? [])

  if (inferredFormat === 'group') {
    const winnerIds = seats.map((s) => s.id)
    const payoutPerWinner = round2(totalPot / seats.length)
    const humanWon = seats.some((s) => s.isHuman)
    return {
      winnerIds,
      winningScore: totalPot,
      totalPot,
      payoutPerWinner,
      humanWon,
      humanPayout: humanWon ? payoutPerWinner : 0,
      crazyMode: ruleset === 'cursed',
      format: 'group',
      ruleset,
      isGroupSplit: true,
      potDrops,
    }
  }

  if (
    (inferredFormat === '2v2' && seats.length >= 4) ||
    (inferredFormat === '2v2v2' && seats.length >= 6)
  ) {
    const teamCount = inferredFormat === '2v2v2' ? 3 : 2
    const teamLabels: BattleTeamId[] = teamCount === 3 ? ['A', 'B', 'C'] : ['A', 'B']
    const teamMap = new Map<BattleTeamId, CaseBattleV2Seat[]>()
    teamLabels.forEach((t) => teamMap.set(t, []))

    seats.forEach((seat, idx) => {
      const assigned: BattleTeamId =
        seat.team && teamMap.has(seat.team)
          ? seat.team
          : teamLabels[Math.min(teamLabels.length - 1, Math.floor(idx / 2))]
      teamMap.get(assigned)!.push(seat)
    })

    const teamEntries = teamLabels
      .map((team) => {
        const members = teamMap.get(team) ?? []
        const score = round2(members.reduce((sum, m) => sum + seatEffectiveScore(m, ruleset), 0))
        return { team, members, score }
      })
      .filter((t) => t.members.length > 0)

    if (ruleset === 'jackpot') {
      const slices = buildJackpotSlices(
        teamEntries.map((t) => ({
          seatId: `team-${t.team}`,
          team: t.team,
          name: `Team ${t.team}`,
          value: t.score,
        })),
      )
      const roll =
        typeof options?.jackpotRoll === 'number' && Number.isFinite(options.jackpotRoll)
          ? Math.min(0.999999, Math.max(0, options.jackpotRoll))
          : nextFloat(options?.rngScope ?? 'cases:battle:jackpot')
      const rollPct = round2(roll * 100)
      const hitSlice =
        slices.find((sl) => rollPct >= sl.startPct && rollPct < sl.endPct) ??
        slices[slices.length - 1]
      const winningTeamObj =
        teamEntries.find((t) => t.team === hitSlice?.team) ?? teamEntries[0]
      const winners = winningTeamObj.members
      const payoutPerWinner = winners.length ? round2(totalPot / winners.length) : 0
      const humanWon = winners.some((w) => w.isHuman)
      return {
        winnerIds: winners.map((w) => w.id),
        winningScore: winningTeamObj.score,
        totalPot,
        payoutPerWinner,
        humanWon,
        humanPayout: humanWon ? payoutPerWinner : 0,
        crazyMode: false,
        winningTeam: winningTeamObj.team === 'A' || winningTeamObj.team === 'B' ? winningTeamObj.team : undefined,
        winningTeamV2: winningTeamObj.team,
        format: inferredFormat,
        ruleset,
        jackpotSlices: slices,
        jackpotRollPct: rollPct,
        potDrops,
      }
    }

    const isCrazy = ruleset === 'cursed' || Boolean(options?.crazyMode)
    const bestScore = round2(
      isCrazy
        ? Math.min(...teamEntries.map((t) => t.score))
        : Math.max(...teamEntries.map((t) => t.score)),
    )
    const winningTeams = teamEntries.filter((t) => Math.abs(t.score - bestScore) < 0.005)
    const winners = winningTeams.flatMap((t) => t.members)
    const payoutPerWinner = winners.length ? round2(totalPot / winners.length) : 0
    const humanWon = winners.some((w) => w.isHuman)
    const winningTeamV2: BattleTeamId | 'tie' =
      winningTeams.length === 1 ? winningTeams[0].team : 'tie'

    return {
      winnerIds: winners.map((w) => w.id),
      winningScore: bestScore,
      totalPot,
      payoutPerWinner,
      humanWon,
      humanPayout: humanWon ? payoutPerWinner : 0,
      crazyMode: isCrazy,
      winningTeam:
        winningTeamV2 === 'A' || winningTeamV2 === 'B' || winningTeamV2 === 'tie'
          ? winningTeamV2
          : undefined,
      winningTeamV2,
      format: inferredFormat,
      ruleset,
      potDrops,
    }
  }

  if (ruleset === 'jackpot') {
    const slices = buildJackpotSlices(
      seats.map((s) => ({
        seatId: s.id,
        name: s.name,
        value: Math.max(0, s.totalValue),
      })),
    )
    const roll =
      typeof options?.jackpotRoll === 'number' && Number.isFinite(options.jackpotRoll)
        ? Math.min(0.999999, Math.max(0, options.jackpotRoll))
        : nextFloat(options?.rngScope ?? 'cases:battle:jackpot')
    const rollPct = round2(roll * 100)
    const hitSlice =
      slices.find((sl) => rollPct >= sl.startPct && rollPct < sl.endPct) ??
      slices[slices.length - 1]
    const winner = seats.find((s) => s.id === hitSlice?.seatId) ?? seats[0]
    const humanWon = winner.isHuman
    return {
      winnerIds: [winner.id],
      winningScore: round2(winner.totalValue),
      totalPot,
      payoutPerWinner: totalPot,
      humanWon,
      humanPayout: humanWon ? totalPot : 0,
      crazyMode: false,
      format: inferredFormat,
      ruleset,
      jackpotSlices: slices,
      jackpotRollPct: rollPct,
      potDrops,
    }
  }

  const isCrazySolo = ruleset === 'cursed' || Boolean(options?.crazyMode)
  const scores = seats.map((s) => seatEffectiveScore(s, ruleset))
  const winningScore = round2(
    isCrazySolo ? Math.min(...scores) : Math.max(...scores),
  )
  const winners = seats.filter((_, idx) => Math.abs(scores[idx] - winningScore) < 0.005)
  const winnerIds = winners.map((w) => w.id)
  const payoutPerWinner = winners.length ? round2(totalPot / winners.length) : 0
  const humanWon = winners.some((w) => w.isHuman)

  return {
    winnerIds,
    winningScore,
    totalPot,
    payoutPerWinner,
    humanWon,
    humanPayout: humanWon ? payoutPerWinner : 0,
    crazyMode: isCrazySolo,
    format: inferredFormat,
    ruleset,
    potDrops,
  }
}

export function resolveCaseBattle(
  seats: ReadonlyArray<Pick<CaseBattleSeat, 'id' | 'name' | 'isHuman' | 'totalValue' | 'team'>>,
  options?: { crazyMode?: boolean; teamBattle?: boolean },
): CaseBattleResolution {
  const res = resolveCaseBattleV2(seats, {
    ruleset: options?.crazyMode ? 'cursed' : 'standard',
    format: options?.teamBattle && seats.length === 4 ? '2v2' : undefined,
    crazyMode: options?.crazyMode,
    teamBattle: options?.teamBattle,
  })
  return {
    winnerIds: res.winnerIds,
    winningScore: res.winningScore,
    totalPot: res.totalPot,
    payoutPerWinner: res.payoutPerWinner,
    humanWon: res.humanWon,
    humanPayout: res.humanPayout,
    crazyMode: res.crazyMode,
    ...(res.winningTeam ? { winningTeam: res.winningTeam } : {}),
  }
}

export function evaluateTradeUpContract(items: readonly CaseDrop[]): TradeUpResolution {
  if (items.length !== 5) {
    return {
      valid: false,
      reason: 'Select exactly 5 Armory skins to forge a Trade-Up Contract.',
      targetTier: 1,
      targetRarity: 'common',
      estimatedValue: 0,
    }
  }
  const tiers = items.map((item) => Number(item.meta?.rarityTier ?? rarityTier(item.rarity)))
  const maxTier = Math.max(...tiers)
  if (maxTier >= 6) {
    return {
      valid: false,
      reason: 'Covert / Mythic skins are already top tier and cannot be traded up.',
      targetTier: 6,
      targetRarity: 'mythic',
      estimatedValue: 0,
    }
  }
  const targetTier = Math.min(6, maxTier + 1)
  const targetRarity = RARITY_ORDER[targetTier - 1]
  const totalInput = items.reduce((sum, item) => sum + Math.max(0.1, Number(item.value ?? 0.5)), 0)
  const estimatedValue = round2(totalInput * 1.18)
  return { valid: true, targetTier, targetRarity, estimatedValue }
}

// ---------------------------------------------------------------------------
// Internal UI & Data Utilities
// ---------------------------------------------------------------------------

function parseHexColor(color?: string, rarity?: RarityKey): number {
  const fallback = rarity ? RARITY_STYLES[rarity].hex : '#4b69ff'
  const clean = String(color ?? fallback).replace('#', '')
  const parsed = Number.parseInt(clean, 16)
  return Number.isFinite(parsed) ? parsed : 0x4b69ff
}

function getTodayUtcKey(): string {
  return new Date().toISOString().slice(0, 10)
}

function isClaimedToday(claimStamp?: string): boolean {
  if (!claimStamp) return false
  const today = getTodayUtcKey()
  if (claimStamp === today || claimStamp.startsWith(today)) return true
  const asNum = Number(claimStamp)
  if (Number.isFinite(asNum) && asNum > 1_000_000_000) {
    return new Date(asNum).toISOString().slice(0, 10) === today
  }
  return false
}

function hashDeterministicUnit(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 9998 + 1) / 10000
}

function extractDropFloat(drop: CaseDrop): number {
  const raw = drop.meta?.float
  if (raw !== undefined && raw !== null) {
    const num = Number(raw)
    if (Number.isFinite(num) && num >= 0 && num <= 1) return num
  }
  const fairness = drop.meta?.fairness as { digest?: string } | undefined
  const unit = hashDeterministicUnit(
    `${fairness?.digest ?? ''}|${drop.id}|${drop.caseId}|${drop.label ?? ''}`,
  )
  const hint = drop.meta?.wearShort
  if (hint === 'FN' || hint === 'MW' || hint === 'FT' || hint === 'WW' || hint === 'BS') {
    const [lo, hi] = WEAR_BANDS[hint]
    const span = Math.max(0.002, hi - lo - 0.001)
    return Math.round((lo + 0.0005 + unit * span) * 1_000_000) / 1_000_000
  }
  return Math.round(unit * 1_000_000) / 1_000_000
}

function extractDropWearShort(drop: CaseDrop): WearShort {
  const short = drop.meta?.wearShort
  if (short === 'FN' || short === 'MW' || short === 'FT' || short === 'WW' || short === 'BS') {
    return short
  }
  return formatFloatWear(extractDropFloat(drop)).wearShort
}

function extractDropPatternSeed(drop: CaseDrop): number {
  const raw = drop.meta?.patternSeed
  if (raw !== undefined && raw !== null) {
    const num = Number(raw)
    if (Number.isFinite(num) && num >= 0) return Math.floor(num) % 1000
  }
  const unit = hashDeterministicUnit(`seed|${drop.id}|${drop.caseId}|${drop.label ?? ''}`)
  return Math.floor(unit * 1000) % 1000
}

function extractDropStatTrak(drop: CaseDrop): boolean {
  return Boolean(drop.meta?.statTrak) || /StatTrak/i.test(drop.label ?? '')
}

function extractDropPhase(drop: CaseDrop): DopplerPhase | undefined {
  const p = drop.meta?.phase
  if (typeof p === 'string' && p in DOPPLER_STYLES) return p as DopplerPhase
  return undefined
}

function extractDropColor(drop: CaseDrop): string {
  if (typeof drop.meta?.color === 'string' && drop.meta.color.startsWith('#')) {
    return drop.meta.color
  }
  return RARITY_STYLES[rarityName(drop.rarity)].hex
}

function extractDropName(drop: CaseDrop): string {
  if (typeof drop.meta?.name === 'string' && drop.meta.name.trim()) {
    return drop.meta.name.trim()
  }
  return String(drop.label ?? 'CS2 Item')
}

function isDropSticker(drop: CaseDrop): boolean {
  return (
    drop.meta?.itemKind === 'sticker' ||
    extractDropName(drop).startsWith('Sticker | ')
  )
}

function isDropSouvenir(drop: CaseDrop, sourceCategory?: ContainerCategory): boolean {
  return (
    sourceCategory === 'souvenirs' ||
    /^Souvenir\b/i.test(extractDropName(drop)) ||
    String(drop.caseId ?? '').includes('souvenir')
  )
}

function buildReelItemsForCase(
  caseDef: CsCaseDef,
  override?: { index: number; rolled: RolledSkinDrop },
): CaseReelItem[] {
  return caseDef.items.map((item, idx) => {
    const isOverride = override && idx === override.index
    const r = rarityName(isOverride ? override.rolled.rarity : item.rarity)
    const colorHex = isOverride ? override.rolled.color : item.color
    const label = isOverride ? formatSkinDisplayName(override.rolled) : item.name
    const val = isOverride ? override.rolled.valueGc : item.valueGc
    return {
      id: `${item.id}-${idx}`,
      label,
      rarity: r,
      color: parseHexColor(colorHex, r),
      image: item.image,
      valueGc: round2(val),
    }
  })
}

function buildSeatsForFormat(format: CaseBattleFormat): CaseBattleV2Seat[] {
  if (format === '1v1') {
    return [
      { id: 'human', name: 'You', isHuman: true, drops: [], totalValue: 0 },
      { id: 'bot-0', name: BOT_NAMES[0], isHuman: false, drops: [], totalValue: 0 },
    ]
  }
  if (format === '1v1v1') {
    return [
      { id: 'human', name: 'You', isHuman: true, drops: [], totalValue: 0 },
      { id: 'bot-0', name: BOT_NAMES[0], isHuman: false, drops: [], totalValue: 0 },
      { id: 'bot-1', name: BOT_NAMES[1], isHuman: false, drops: [], totalValue: 0 },
    ]
  }
  if (format === '2v2') {
    return [
      { id: 'human', name: 'You', isHuman: true, team: 'A', drops: [], totalValue: 0 },
      { id: 'ally-0', name: 'NovaAlly', isHuman: false, team: 'A', drops: [], totalValue: 0 },
      { id: 'bot-1', name: BOT_NAMES[1], isHuman: false, team: 'B', drops: [], totalValue: 0 },
      { id: 'bot-2', name: BOT_NAMES[2], isHuman: false, team: 'B', drops: [], totalValue: 0 },
    ]
  }
  if (format === '2v2v2') {
    return [
      { id: 'human', name: 'You', isHuman: true, team: 'A', drops: [], totalValue: 0 },
      { id: 'ally-0', name: 'NovaAlly', isHuman: false, team: 'A', drops: [], totalValue: 0 },
      { id: 'bot-1', name: BOT_NAMES[1], isHuman: false, team: 'B', drops: [], totalValue: 0 },
      { id: 'bot-2', name: BOT_NAMES[2], isHuman: false, team: 'B', drops: [], totalValue: 0 },
      { id: 'bot-3', name: BOT_NAMES[3], isHuman: false, team: 'C', drops: [], totalValue: 0 },
      { id: 'bot-4', name: BOT_NAMES[4], isHuman: false, team: 'C', drops: [], totalValue: 0 },
    ]
  }
  return [
    { id: 'human', name: 'You', isHuman: true, drops: [], totalValue: 0 },
    { id: 'bot-0', name: BOT_NAMES[0], isHuman: false, drops: [], totalValue: 0 },
    { id: 'bot-1', name: BOT_NAMES[1], isHuman: false, drops: [], totalValue: 0 },
    { id: 'bot-2', name: BOT_NAMES[2], isHuman: false, drops: [], totalValue: 0 },
  ]
}

function parseInitialTabAndCat(params: URLSearchParams): { tab: CasesTab; cat: ContainerCategory } {
  const rawTab = (params.get('tab') ?? '').toLowerCase()
  const rawCat = (params.get('cat') ?? '').toLowerCase()

  let tab: CasesTab = 'unbox'
  let cat: ContainerCategory = 'cases'

  if (rawTab === 'official') {
    tab = 'unbox'
    cat = 'cases'
  } else if (rawTab === 'custom') {
    tab = 'unbox'
    cat = 'custom'
  } else if ((VALID_TABS as readonly string[]).includes(rawTab)) {
    tab = rawTab as CasesTab
  }

  if ((VALID_CATS as readonly string[]).includes(rawCat)) {
    cat = rawCat as ContainerCategory
  }

  return { tab, cat }
}

function rarityBadgeColor(rarity: string): string {
  const r = rarity.toLowerCase()
  if (r.includes('★') || r.includes('rare') || r.includes('extraordinary') || r.includes('contraband')) {
    return '#e4ae39'
  }
  if (r.includes('covert')) return '#eb4b4b'
  if (r.includes('classified') || r.includes('exotic')) return '#d32ce6'
  if (r.includes('restricted') || r.includes('remarkable')) return '#8847ff'
  if (r.includes('mil-spec') || r.includes('high grade')) return '#4b69ff'
  if (r.includes('industrial')) return '#5e98d9'
  return '#94a3b8'
}

// ---------------------------------------------------------------------------
// Visual Sub-Components
// ---------------------------------------------------------------------------

const WEAPON_FALLBACK_SRC = '/assets/games/covers/cases.webp'

function SkinThumb({
  src,
  alt,
  rarity = 'common',
  accentHex,
  size = 64,
}: {
  src?: string
  alt?: string
  rarity?: RarityKey
  accentHex?: string
  size?: number
}) {
  const primary = resolveCaseImageUrl(src)
  const [stage, setStage] = useState<'primary' | 'direct' | 'fallback'>(
    primary ? 'primary' : 'fallback',
  )
  const color = accentHex || RARITY_STYLES[rarity].hex

  useEffect(() => {
    setStage(primary ? 'primary' : 'fallback')
  }, [primary])

  const activeSrc =
    stage === 'primary' && primary
      ? primary
      : stage === 'direct' && src && /^https?:\/\//i.test(src)
        ? src
        : WEAPON_FALLBACK_SRC

  return (
    <span
      className="relative inline-grid shrink-0 place-items-center overflow-hidden rounded-xl"
      style={{
        width: size,
        height: size,
        minWidth: size,
        minHeight: size,
        border: `1px solid ${color}66`,
        background: `radial-gradient(circle at 50% 30%, ${color}33, transparent 62%), linear-gradient(145deg, #13222e, #0a141d)`,
        boxShadow: `0 0 16px ${color}24`,
      }}
    >
      <img
        src={activeSrc}
        alt={alt ?? 'CS2 item'}
        loading="eager"
        decoding="async"
        draggable={false}
        onError={(e) => {
          const img = e.currentTarget
          if (stage === 'primary' && src && primary !== src && /^https?:\/\//i.test(src)) {
            setStage('direct')
            return
          }
          if (img.dataset.fallbackApplied === '1') return
          img.dataset.fallbackApplied = '1'
          img.src = WEAPON_FALLBACK_SRC
          setStage('fallback')
        }}
        className="h-full w-full object-contain p-1"
        style={{ filter: 'drop-shadow(0 3px 8px rgba(0,0,0,0.55))' }}
      />
    </span>
  )
}

function FloatBar({
  floatValue,
  minFloat,
  maxFloat,
  compact = false,
  showWearLabels = !compact,
}: {
  floatValue?: number
  minFloat?: number
  maxFloat?: number
  compact?: boolean
  showWearLabels?: boolean
}) {
  const hasVal = typeof floatValue === 'number' && Number.isFinite(floatValue)
  const clamped = hasVal ? Math.min(1, Math.max(0, floatValue)) : 0
  const hasRange =
    typeof minFloat === 'number' &&
    typeof maxFloat === 'number' &&
    Number.isFinite(minFloat) &&
    Number.isFinite(maxFloat)

  return (
    <div className="w-full">
      <div className="relative pt-1">
        <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-[#09131c] ring-1 ring-white/15">
          <div
            className="h-full w-full opacity-95"
            style={{
              background:
                'linear-gradient(90deg, #10b981 0% 7%, #38bdf8 7% 15%, #f59e0b 15% 38%, #fb923c 38% 45%, #f43f5e 45% 100%)',
            }}
          />

          {hasRange && (
            <>
              {minFloat > 0 && (
                <div
                  className="pointer-events-none absolute inset-y-0 left-0 bg-[#071018]/78"
                  style={{ width: `${Math.min(100, Math.max(0, minFloat * 100))}%` }}
                />
              )}
              {maxFloat < 1 && (
                <div
                  className="pointer-events-none absolute inset-y-0 right-0 bg-[#071018]/78"
                  style={{ width: `${Math.min(100, Math.max(0, (1 - maxFloat) * 100))}%` }}
                />
              )}
            </>
          )}
        </div>

        {hasVal && (
          <div
            className="pointer-events-none absolute top-0 z-10 flex -translate-x-1/2 flex-col items-center"
            style={{ left: `${clamped * 100}%` }}
          >
            <span className="h-0 w-0 border-x-[3.5px] border-t-[4px] border-x-transparent border-t-white drop-shadow-[0_0_4px_#ffffff]" />
            <span className="h-2.5 w-[2.5px] rounded-full bg-white shadow-[0_0_8px_#ffffff]" />
          </div>
        )}
      </div>

      {showWearLabels && (
        <div className="mt-1 grid grid-cols-5 text-[9px] font-mono font-bold tracking-tight">
          <span className="text-left text-emerald-400">FN</span>
          <span className="text-center text-sky-400">MW</span>
          <span className="text-center text-amber-400">FT</span>
          <span className="text-center text-orange-400">WW</span>
          <span className="text-right text-rose-400">BS</span>
        </div>
      )}

      {!compact && (
        <div className="mt-0.5 flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-400">
          {hasVal ? (
            <span className="font-bold text-slate-200">Float {clamped.toFixed(6)}</span>
          ) : (
            <span>
              Range {(minFloat ?? 0).toFixed(2)}–{(maxFloat ?? 1).toFixed(2)}
            </span>
          )}
          <span className="text-[9px] text-slate-500">0.00 — 1.00</span>
        </div>
      )}
    </div>
  )
}

function SkinBadges({
  wearShort,
  floatValue,
  statTrak,
  souvenir,
  sticker,
  phase,
  patternSeed,
  patternTag,
}: {
  wearShort?: WearShort
  floatValue?: number
  statTrak?: boolean
  souvenir?: boolean
  sticker?: boolean
  phase?: DopplerPhase
  patternSeed?: number
  patternTag?: string
}) {
  const wearStyle = wearShort ? (WEAR_BADGE_STYLES[wearShort] ?? WEAR_BADGE_STYLES.FT) : null
  const phaseStyle = phase ? DOPPLER_STYLES[phase] : null
  const hasFloat = typeof floatValue === 'number' && Number.isFinite(floatValue)

  return (
    <div className="flex flex-wrap items-center gap-1">
      {sticker ? (
        <span className="inline-flex items-center gap-1 rounded border border-pink-400/60 bg-pink-500/20 px-1.5 py-0.5 text-[10px] font-black tracking-wide text-pink-200">
          <Tag className="h-2.5 w-2.5" />
          Sticker
        </span>
      ) : (
        wearStyle && (
          <span
            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-black tracking-wide ${wearStyle.border} ${wearStyle.bg} ${wearStyle.text}`}
            title={hasFloat ? `${wearStyle.label} · Float ${floatValue.toFixed(6)}` : wearStyle.label}
          >
            <span>{wearStyle.short}</span>
            {hasFloat && (
              <span className="font-mono text-[9px] font-bold opacity-85 tabular-nums">
                {floatValue.toFixed(4)}
              </span>
            )}
          </span>
        )
      )}
      {statTrak && (
        <span className="rounded border border-orange-400/60 bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-black tracking-wide text-orange-300">
          StatTrak™
        </span>
      )}
      {souvenir && (
        <span className="rounded border border-amber-400/60 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-black tracking-wide text-amber-300">
          Souvenir
        </span>
      )}
      {phase && phaseStyle && (
        <span
          className="rounded px-1.5 py-0.5 text-[10px] font-black tracking-wide shadow-sm"
          style={{
            background: phaseStyle.gradient,
            color: phaseStyle.text,
            border: `1px solid ${phaseStyle.border}`,
          }}
        >
          {phase}
        </span>
      )}
      {!sticker && typeof patternSeed === 'number' && Number.isFinite(patternSeed) && (
        <span className="rounded border border-slate-500/50 bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-200 tabular-nums">
          Seed #{patternSeed}
        </span>
      )}
      {patternTag && (
        <span className="inline-flex items-center gap-1 rounded border border-cyan-300/70 bg-gradient-to-r from-cyan-500/25 via-amber-400/25 to-fuchsia-500/25 px-1.5 py-0.5 text-[10px] font-black tracking-wide text-cyan-100 shadow-sm">
          <Sparkles className="h-2.5 w-2.5 text-amber-300" />
          {patternTag}
        </span>
      )}
    </div>
  )
}

function JackpotWheelVisual({
  slices,
  rollPct,
  spinning,
}: {
  slices: JackpotSlice[]
  rollPct: number
  spinning: boolean
}) {
  const gradientStops = useMemo(() => {
    if (!slices.length) return '#1e293b 0% 100%'
    return slices
      .map((s, idx) => {
        const color = JACKPOT_PALETTE[idx % JACKPOT_PALETTE.length]
        return `${color} ${s.startPct}% ${s.endPct}%`
      })
      .join(', ')
  }, [slices])

  const targetDeg = spinning ? 1440 + (360 - (rollPct / 100) * 360) : 360 - (rollPct / 100) * 360

  return (
    <div className="flex flex-col items-center gap-4 rounded-2xl border border-amber-400/40 bg-[radial-gradient(circle_at_top,rgba(245,158,11,0.16),transparent_65%),#0b1822] p-5">
      <div className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-amber-300">
        <Sparkles className="h-4 w-4" />
        Jackpot Probability Wheel
      </div>

      <div className="relative flex h-52 w-52 items-center justify-center">
        <div className="pointer-events-none absolute -top-2 left-1/2 z-20 -translate-x-1/2">
          <div
            className="h-0 w-0 border-x-[10px] border-t-[16px] border-x-transparent border-t-[#ffce00]"
            style={{ filter: 'drop-shadow(0 0 10px rgba(255,206,0,0.85))' }}
          />
        </div>

        <div
          className="relative h-48 w-48 rounded-full border-4 border-[#1e3444] shadow-[0_0_32px_rgba(0,0,0,0.65)]"
          style={{
            background: `conic-gradient(${gradientStops})`,
            transform: `rotate(${targetDeg}deg)`,
            transition: spinning
              ? 'transform 1.75s cubic-bezier(0.12, 0.85, 0.2, 1)'
              : 'transform 0.35s ease-out',
          }}
        >
          <div className="absolute inset-[26%] flex flex-col items-center justify-center rounded-full border-2 border-[#2f4553] bg-[#0b1721] text-center shadow-inner">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Ticket
            </span>
            <span className="font-mono text-sm font-black text-amber-300 tabular-nums">
              {spinning ? '•••' : `${rollPct.toFixed(2)}%`}
            </span>
          </div>
        </div>
      </div>

      <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-3">
        {slices.map((s, idx) => {
          const color = JACKPOT_PALETTE[idx % JACKPOT_PALETTE.length]
          const isHit = !spinning && rollPct >= s.startPct && rollPct <= s.endPct
          return (
            <div
              key={s.seatId}
              className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                isHit
                  ? 'border-[#00e701] bg-[#00e701]/15 text-white'
                  : 'border-[#2f4553]/70 bg-[#10212e] text-slate-300'
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: color }}
                />
                <span className="truncate font-bold">{s.name}</span>
              </span>
              <span className="shrink-0 font-mono font-black tabular-nums text-amber-300">
                {s.pct.toFixed(1)}%
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function BulkPnlSparkline({ points }: { points: BulkSimCurvePoint[] }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const stats = useMemo(() => {
    if (!points.length) return null
    const values = [0, ...points.map((p) => p.netProfitGc)]
    const minVal = Math.min(...values)
    const maxVal = Math.max(...values)
    const finalNet = points[points.length - 1].netProfitGc
    return { minVal, maxVal, finalNet }
  }, [points])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !points.length || !stats) return

    const draw = () => {
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
      const rect = canvas.getBoundingClientRect()
      const width = Math.max(240, Math.floor(rect.width || 620))
      const height = Math.max(120, Math.floor(rect.height || 144))
      const pxW = Math.round(width * dpr)
      const pxH = Math.round(height * dpr)
      if (canvas.width !== pxW || canvas.height !== pxH) {
        canvas.width = pxW
        canvas.height = pxH
      }

      ctx.save()
      ctx.scale(dpr, dpr)
      ctx.clearRect(0, 0, width, height)

      const padX = 14
      const padY = 16
      const innerW = width - padX * 2
      const innerH = height - padY * 2
      const span = Math.max(1, stats.maxVal - stats.minVal)
      const toX = (idx: number) =>
        points.length <= 1 ? padX + innerW : padX + (idx / (points.length - 1)) * innerW
      const toY = (val: number) => padY + ((stats.maxVal - val) / span) * innerH

      const zeroY = toY(0)
      const isPositive = stats.finalNet >= 0
      const strokeColor = isPositive ? '#00e701' : '#f43f5e'
      const areaTopColor = isPositive ? 'rgba(0, 231, 1, 0.34)' : 'rgba(244, 63, 94, 0.34)'
      const areaBottomColor = isPositive ? 'rgba(0, 231, 1, 0.02)' : 'rgba(244, 63, 94, 0.02)'

      // Subtle horizontal reference grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)'
      ctx.lineWidth = 1
      for (let row = 0; row <= 2; row += 1) {
        const gy = padY + (innerH * row) / 2
        ctx.beginPath()
        ctx.moveTo(padX, gy)
        ctx.lineTo(width - padX, gy)
        ctx.stroke()
      }

      // Dashed 0 GC baseline
      ctx.save()
      ctx.strokeStyle = '#475569'
      ctx.lineWidth = 1
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(padX, zeroY)
      ctx.lineTo(width - padX, zeroY)
      ctx.stroke()
      ctx.restore()

      // Area fill toward 0 GC baseline
      const areaGrad = ctx.createLinearGradient(0, padY, 0, height - padY)
      areaGrad.addColorStop(0, areaTopColor)
      areaGrad.addColorStop(1, areaBottomColor)
      ctx.beginPath()
      ctx.moveTo(toX(0), toY(points[0].netProfitGc))
      for (let i = 1; i < points.length; i += 1) {
        ctx.lineTo(toX(i), toY(points[i].netProfitGc))
      }
      ctx.lineTo(toX(points.length - 1), zeroY)
      ctx.lineTo(toX(0), zeroY)
      ctx.closePath()
      ctx.fillStyle = areaGrad
      ctx.fill()

      // Primary P&L stroke with subtle neon glow
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(toX(0), toY(points[0].netProfitGc))
      for (let i = 1; i < points.length; i += 1) {
        ctx.lineTo(toX(i), toY(points[i].netProfitGc))
      }
      ctx.strokeStyle = strokeColor
      ctx.lineWidth = 2.5
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.shadowColor = strokeColor
      ctx.shadowBlur = 8
      ctx.stroke()
      ctx.restore()

      // Terminal point indicator
      const lastX = toX(points.length - 1)
      const lastY = toY(stats.finalNet)
      ctx.beginPath()
      ctx.arc(lastX, lastY, 4.5, 0, Math.PI * 2)
      ctx.fillStyle = strokeColor
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#08131c'
      ctx.stroke()

      ctx.restore()
    }

    draw()
    window.addEventListener('resize', draw)
    return () => window.removeEventListener('resize', draw)
  }, [points, stats])

  if (!points.length || !stats) return null

  return (
    <div className="rounded-xl border border-[#2f4553]/80 bg-[#08131c] p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-black uppercase tracking-wider text-slate-300">
          <TrendingUp className="h-3.5 w-3.5 text-sky-400" />
          Cumulative P&L Curve ({points[points.length - 1].openIndex} Opens)
        </span>
        <div className="flex items-center gap-3 font-mono text-[10px] tabular-nums">
          <span className="text-emerald-300">
            Peak: {stats.maxVal >= 0 ? '+' : ''}
            {formatCredits(stats.maxVal)}
          </span>
          <span className="text-rose-300">
            Low: {stats.minVal >= 0 ? '+' : ''}
            {formatCredits(stats.minVal)}
          </span>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        className="block h-36 w-full"
        role="img"
        aria-label="Cumulative profit and loss curve"
      />

      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-500">
        <span>Open #1</span>
        <span>0 GC Baseline</span>
        <span>Open #{points[points.length - 1].openIndex}</span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main CasesGame v3 Component
// ---------------------------------------------------------------------------

export function CasesGame() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  // Wallet Store
  const balance = useWalletStore((s) => s.balance)
  const vipRank = useWalletStore((s) => s.vipRank)
  const globalTurbo = useWalletStore((s) => s.turboMode)
  const inventory = useWalletStore((s) => s.caseInventory)
  const discoveredSkinIds = useWalletStore((s) => s.discoveredSkinIds)
  const casesOpenedCount = useWalletStore((s) => s.casesOpenedCount)
  const bestPullDrop = useWalletStore((s) => s.bestPullDrop)
  const storeDailyClaims = useWalletStore((s) => s.dailyCaseClaims)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const addCaseDrop = useWalletStore((s) => s.addCaseDrop)
  const updateCaseInventory = useWalletStore((s) => s.updateCaseInventory)
  const recordContainerOpen = useWalletStore((s) => s.recordContainerOpen)
  const bulkSellDrops = useWalletStore((s) => s.bulkSellDrops)
  const storeClaimDailyCase = useWalletStore((s) => s.claimDailyCase)

  // Lazy-loaded All 5 Container Categories + Prices Index (110 Containers)
  const [containersBundle, setContainersBundle] = useState<AllContainersBundle>(INITIAL_BUNDLE)
  const [pricesIndex, setPricesIndex] = useState<CsPricesIndex | null>(null)
  const [datasetsReady, setDatasetsReady] = useState(false)

  // Primary 6-Tab Navigation + Unbox Category (synced with URL query params)
  const initialQuery = useMemo(() => parseInitialTabAndCat(searchParams), [searchParams])
  const [tab, setTabState] = useState<CasesTab>(initialQuery.tab)
  const [unboxCategory, setUnboxCategoryState] = useState<ContainerCategory>(initialQuery.cat)
  const [quickLocal, setQuickLocal] = useState(false)
  const quick = quickLocal || globalTurbo

  useEffect(() => {
    const parsed = parseInitialTabAndCat(searchParams)
    setTabState(parsed.tab)
    if (searchParams.get('cat')) {
      setUnboxCategoryState(parsed.cat)
    }
  }, [searchParams])

  const setTab = (nextTab: CasesTab) => {
    setTabState(nextTab)
    const next = new URLSearchParams(searchParams)
    next.set('tab', nextTab)
    if (nextTab === 'unbox') {
      next.set('cat', unboxCategory)
    } else {
      next.delete('cat')
    }
    setSearchParams(next, { replace: true })
  }

  const setUnboxCategory = (nextCat: ContainerCategory) => {
    setUnboxCategoryState(nextCat)
    setUnboxReveals([])
    const next = new URLSearchParams(searchParams)
    next.set('tab', 'unbox')
    next.set('cat', nextCat)
    setSearchParams(next, { replace: true })
  }

  // Per-Category Container Selection + Search / Sort
  const [selectedByCat, setSelectedByCat] = useState<Record<ContainerCategory, string>>({
    cases: FALLBACK_OFFICIAL_CASES[0].id,
    souvenirs: '',
    collections: '',
    capsules: '',
    custom: FALLBACK_CUSTOM_CASES[0].id,
  })
  const [unboxSearch, setUnboxSearch] = useState('')
  const [unboxSort, setUnboxSort] = useState<'featured' | 'price-asc' | 'price-desc'>('price-asc')

  // Unbox Stage State
  const [unboxLanes, setUnboxLanes] = useState<1 | 2 | 3 | 4>(1)
  const [spinning, setSpinning] = useState(false)
  const [spinNonce, setSpinNonce] = useState(0)
  const [unboxReveals, setUnboxReveals] = useState<
    Array<{
      drop: CaseDrop
      rolled: RolledSkinDrop
      reelIndex: number
      reelItems: CaseReelItem[]
      sourceCategory: ContainerCategory
    }>
  >([])
  const [soldRevealIds, setSoldRevealIds] = useState<Set<string>>(new Set())
  const [keptRevealIds, setKeptRevealIds] = useState<Set<string>>(new Set())
  const [nearMissTension, setNearMissTension] = useState<'none' | 'covert' | 'gold'>('none')
  const [bigWinBanner, setBigWinBanner] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  // Modals: Odds & Float Inspector + SkinInspectModal
  const [inspectorCase, setInspectorCase] = useState<CsCaseDef | null>(null)
  const [inspectedDrop, setInspectedDrop] = useState<CaseDrop | null>(null)

  // Case Battles 2.0 · Arena Ruleset State (Mix Queue across all 5 categories!)
  const [battleQueue, setBattleQueue] = useState<CsCaseDef[]>([])
  const [battlePickerOpen, setBattlePickerOpen] = useState(true)
  const [battlePickerCat, setBattlePickerCat] = useState<ContainerCategory>('custom')
  const [battlePickerSearch, setBattlePickerSearch] = useState('')
  const [battleFormat, setBattleFormat] = useState<CaseBattleFormat>('1v1')
  const [battleRuleset, setBattleRuleset] = useState<CaseBattleRuleset>('standard')
  const [battleCrazyMode, setBattleCrazyMode] = useState(false)
  const [battleTerminalMode, setBattleTerminalMode] = useState(false)
  const [battleActive, setBattleActive] = useState(false)
  const [battleRoundIndex, setBattleRoundIndex] = useState(0)
  const [battleSeats, setBattleSeats] = useState<CaseBattleV2Seat[]>([])
  const [battleLaneReels, setBattleLaneReels] = useState<
    Array<{ items: CaseReelItem[]; index: number }>
  >([])
  const [battleSpinKey, setBattleSpinKey] = useState(0)
  const [battleJackpotPhase, setBattleJackpotPhase] = useState<{
    spinning: boolean
    slices: JackpotSlice[]
    rollPct: number
  } | null>(null)
  const [battleResolution, setBattleResolution] = useState<CaseBattleV2Resolution | null>(null)
  const [battlePotSold, setBattlePotSold] = useState(false)
  const [replayOpen, setReplayOpen] = useState(false)
  const [replayRound, setReplayRound] = useState(0)
  const [replayPlaying, setReplayPlaying] = useState(false)
  const [builderName, setBuilderName] = useState('My Custom Case')
  const [builderSearch, setBuilderSearch] = useState('')
  const [builderWeights, setBuilderWeights] = useState<Record<string, number>>({})
  const [builderCase, setBuilderCase] = useState<CsCaseDef | null>(null)

  // Authentic CS2 Trade-Up Simulator State (10-Skin Standard + 5-Covert Knife/Glove)
  const [tradeMode, setTradeMode] = useState<TradeUpMode>('standard10')
  const [tradeRarityFilter, setTradeRarityFilter] = useState<'all' | ValveRarityTierKey>('all')
  const [tradeSelectedIds, setTradeSelectedIds] = useState<string[]>([])
  const [tradeForging, setTradeForging] = useState(false)
  const [tradeReveal, setTradeReveal] = useState<{
    drop: CaseDrop
    rolled: RolledSkinDrop
    inputTotalGc: number
  } | null>(null)

  // ROI Bulk Simulator State
  const [roiCategory, setRoiCategory] = useState<'all' | ContainerCategory>('all')
  const [roiSearch, setRoiSearch] = useState('')
  const [roiContainerId, setRoiContainerId] = useState<string>(FALLBACK_OFFICIAL_CASES[0].id)
  const [roiCount, setRoiCount] = useState<(typeof ROI_QUANTITIES)[number]>(100)
  const [roiSimResult, setRoiSimResult] = useState<BulkSimResult | null>(null)
  const [roiSimRunCounter, setRoiSimRunCounter] = useState(0)

  // Collection Codex State
  const [codexCategory, setCodexCategory] = useState<'all' | ContainerCategory>('all')
  const [codexSearch, setCodexSearch] = useState('')
  const [codexProgressFilter, setCodexProgressFilter] = useState<
    'all' | 'started' | 'completed' | 'undiscovered'
  >('all')
  const [expandedCodexIds, setExpandedCodexIds] = useState<Set<string>>(new Set())

  // Daily Free Cases State
  const [sessionDailyClaims, setSessionDailyClaims] = useState<Record<string, string>>({})
  const [dailyReveal, setDailyReveal] = useState<{
    tierTitle: string
    drop: CaseDrop
    sold: boolean
  } | null>(null)

  const [results, setResults] = useState<BetResult[]>([])
  const timersRef = useRef<number[]>([])

  const scheduleTimer = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms)
    timersRef.current.push(id)
    return id
  }

  // Lazy-load all 5 container datasets + Buff163 prices index once
  useEffect(() => {
    let cancelled = false
    Promise.all([
      loadAllContainers().catch(() => INITIAL_BUNDLE),
      loadCsPricesIndex().catch(() => null),
    ]).then(([bundle, prices]) => {
      if (cancelled) return
      const safeBundle: AllContainersBundle = {
        cases: bundle.cases.length ? bundle.cases : FALLBACK_OFFICIAL_CASES,
        souvenirs: bundle.souvenirs,
        collections: bundle.collections,
        capsules: bundle.capsules,
        custom: bundle.custom.length ? bundle.custom : FALLBACK_CUSTOM_CASES,
        all:
          bundle.all.length
            ? bundle.all
            : [...FALLBACK_OFFICIAL_CASES, ...FALLBACK_CUSTOM_CASES],
      }
      setContainersBundle(safeBundle)
      if (prices) setPricesIndex(prices)

      const defaultCase =
        safeBundle.cases.find((c) => c.id === 'crate-4904') ?? safeBundle.cases[0]
      const defaultCustom =
        safeBundle.custom.find((c) => c.id === 'fifty-fifty-redline') ?? safeBundle.custom[0]

      setSelectedByCat({
        cases: defaultCase?.id ?? '',
        souvenirs: safeBundle.souvenirs[0]?.id ?? '',
        collections: safeBundle.collections[0]?.id ?? '',
        capsules: safeBundle.capsules[0]?.id ?? '',
        custom: defaultCustom?.id ?? '',
      })
      if (defaultCase) setRoiContainerId(defaultCase.id)

      setBattleQueue((prev) => {
        if (prev.length > 0) return prev
        const seeded: CsCaseDef[] = []
        const c1 = safeBundle.custom.find((c) => c.id === 'budget-1gc') ?? safeBundle.custom[0]
        const c2 = defaultCase
        const c3 = safeBundle.custom.find((c) => c.id === 'fifty-fifty-redline')
        if (c1) seeded.push(c1)
        if (c2) seeded.push(c2)
        if (c3) seeded.push(c3)
        return seeded.length ? seeded : [FALLBACK_CUSTOM_CASES[0], FALLBACK_OFFICIAL_CASES[0]]
      })
      setDatasetsReady(true)
    })

    return () => {
      cancelled = true
      timersRef.current.forEach((id) => window.clearTimeout(id))
      timersRef.current = []
    }
  }, [])

  // -------------------------------------------------------------------------
  // Derived Unbox State (All 5 Categories)
  // -------------------------------------------------------------------------

  const activeCategoryContainers = useMemo(
    () => containersBundle[unboxCategory] ?? [],
    [containersBundle, unboxCategory],
  )

  const filteredUnboxContainers = useMemo(() => {
    const q = unboxSearch.trim().toLowerCase()
    const list = activeCategoryContainers.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        (c.description ?? '').toLowerCase().includes(q),
    )
    if (unboxSort === 'price-asc') return [...list].sort((a, b) => a.openPriceGc - b.openPriceGc)
    if (unboxSort === 'price-desc') return [...list].sort((a, b) => b.openPriceGc - a.openPriceGc)
    return list
  }, [activeCategoryContainers, unboxSearch, unboxSort])

  const activeUnboxCase = useMemo(() => {
    const list = activeCategoryContainers
    const targetId = selectedByCat[unboxCategory]
    return list.find((c) => c.id === targetId) ?? list[0] ?? containersBundle.all[0]
  }, [activeCategoryContainers, containersBundle.all, selectedByCat, unboxCategory])

  const activeUnboxIdleReelItems = useMemo(
    () => (activeUnboxCase ? buildReelItemsForCase(activeUnboxCase) : []),
    [activeUnboxCase],
  )

  // Inventory Summary
  const armoryTotalValue = useMemo(
    () => round2(inventory.reduce((sum, d) => sum + Math.max(0, Number(d.value ?? 0)), 0)),
    [inventory],
  )

  // Collection Codex Summary
  const codexSummary = useMemo(
    () => buildCodexSummary(discoveredSkinIds, containersBundle.all),
    [discoveredSkinIds, containersBundle.all],
  )

  const builderCatalog = useMemo(() => {
    const unique = Array.from(
      new Map(containersBundle.all.flatMap((c) => c.items).map((item) => [item.id, item])).values(),
    )
    const term = builderSearch.trim().toLowerCase()
    const filtered = term
      ? unique.filter((item) => `${item.name} ${item.rarity}`.toLowerCase().includes(term))
      : unique
    return { unique, filtered: filtered.slice(0, 36) }
  }, [containersBundle.all, builderSearch])

  const builderPreview = useMemo(() => {
    const byId = new Map(builderCatalog.unique.map((item) => [item.id, item]))
    const selectedEntries = Object.entries(builderWeights)
      .map(([id, weight]) => ({
        item: byId.get(id),
        weight: Math.max(1, Number(weight) || 1),
      }))
      .filter((entry): entry is { item: CsCaseItem; weight: number } => Boolean(entry.item))
      .slice(0, 10)
    const rawWeightSum = selectedEntries.reduce((sum, e) => sum + e.weight, 0)
    const withPct = selectedEntries.map((e) => ({
      ...e,
      pct: rawWeightSum > 0 ? round2((e.weight / rawWeightSum) * 100) : 0,
    }))
    const evGc = round2(
      withPct.reduce((sum, e) => sum + (e.item.valueGc * e.pct) / 100, 0),
    )
    const fairOpenPriceGc = evGc > 0 ? round2(evGc / 0.95) : 0
    return {
      entries: withPct,
      count: withPct.length,
      rawWeightSum,
      normalizedWeightSumPct: withPct.length > 0 ? 100 : 0,
      evGc,
      fairOpenPriceGc,
      ready: withPct.length >= 3 && withPct.length <= 10,
    }
  }, [builderCatalog.unique, builderWeights])

  const commitBuiltCustomCase = (): CsCaseDef | null => {
    if (!builderPreview.ready) return null
    const next = buildCustomPracticeCase(
      builderName,
      builderPreview.entries.map(({ item, weight }) => ({ item, weight })),
    )
    setBuilderCase(next)
    setSelectedByCat((prev) => ({ ...prev, custom: next.id }))
    setContainersBundle((prev) => ({
      ...prev,
      custom: [next, ...prev.custom],
      all: [...prev.all, next],
    }))
    return next
  }

  // Play-All auto-stepper for Battle Replay Theater
  const replayTotalRounds = Math.max(1, battleSeats[0]?.drops?.length || battleQueue.length)
  useEffect(() => {
    if (!replayOpen || !replayPlaying) return undefined
    const timer = window.setInterval(() => {
      setReplayRound((curr) => {
        if (curr >= replayTotalRounds - 1) {
          setReplayPlaying(false)
          return curr
        }
        return curr + 1
      })
    }, 1350)
    return () => window.clearInterval(timer)
  }, [replayOpen, replayPlaying, replayTotalRounds])

  useEffect(() => {
    if (!replayOpen) setReplayPlaying(false)
  }, [replayOpen])

  const discoveredSet = useMemo(() => new Set(discoveredSkinIds), [discoveredSkinIds])

  // -------------------------------------------------------------------------
  // Unbox Handler (All 5 Categories — 1x to 4x lanes + Analytics/Codex)
  // -------------------------------------------------------------------------

  const handleUnboxCase = (targetCase: CsCaseDef) => {
    if (spinning || battleActive || !targetCase || !targetCase.items.length) return
    const totalCost = round2(targetCase.openPriceGc * unboxLanes)
    if (totalCost <= 0 || !placeStake(totalCost, game)) return

    const sourceCategory = inferContainerCategory(targetCase)
    const now = Date.now()
    const picks = Array.from({ length: unboxLanes }, (_, laneIdx) => {
      let rolled = rollCaseDrop(
        targetCase,
        `cases:unbox:${targetCase.id}:l${laneIdx}:${now}`,
        pricesIndex,
      )
      if (oddsMode !== 'strict' && rolled.valueGc < targetCase.openPriceGc) {
        const rerollChance = oddsWinChance(oddsMode === 'lucky' ? 0.18 : 0.08, oddsMode)
        if (nextFloat(`cases:odds-luck:${targetCase.id}:l${laneIdx}:${now}`) < rerollChance) {
          const secondRoll = rollCaseDrop(
            targetCase,
            `cases:unbox-luck:${targetCase.id}:l${laneIdx}:${now}`,
            pricesIndex,
          )
          if (secondRoll.valueGc > rolled.valueGc) {
            rolled = secondRoll
          }
        }
      }
      const itemIdx = Math.max(
        0,
        targetCase.items.findIndex((it) => it.id === rolled.item.id),
      )
      const drop = rolledDropToCaseDrop(rolled, targetCase.id)
      const laneReelItems = buildReelItemsForCase(targetCase, { index: itemIdx, rolled })
      return { drop, rolled, reelIndex: itemIdx, reelItems: laneReelItems, sourceCategory }
    })

    setUnboxReveals(picks)
    setSoldRevealIds(new Set())
    setKeptRevealIds(new Set())
    setNearMissTension('none')
    setSpinNonce((n) => n + 1)
    setSpinning(true)
    playSound('caseOpen')
    triggerHaptic('spinKick')

    // Trigger dramatic Gold Knife/Glove or Covert Slow-Mo Near-Miss Tension Glow as reel decelerates
    const caseHasGold = targetCase.items.some((it) => it.isRare || /★/.test(it.name))
    const caseHasCovert = targetCase.items.some((it) => rarityTier(it.rarity) >= 6)
    const landedGold = picks.some((p) => p.rolled.isRare || /★/.test(p.rolled.name))
    const landedCovert = picks.some((p) => rarityTier(p.rolled.rarity) >= 6)
    const tensionRoll = nextFloat(`cases:tension:${targetCase.id}:${now}`)
    const tensionLevel: 'none' | 'covert' | 'gold' = landedGold
      ? 'gold'
      : landedCovert
        ? 'covert'
        : caseHasGold && tensionRoll < 0.42
          ? 'gold'
          : caseHasCovert && tensionRoll < 0.55
            ? 'covert'
            : 'none'

    const spinMs = quick ? 480 : 2350
    // Decelerating tactile reel-pass tick haptics synced to reel sweep
    const tickFractions = quick ? [0.25, 0.55, 0.82] : [0.14, 0.28, 0.44, 0.62, 0.78, 0.91]
    tickFractions.forEach((frac) => {
      scheduleTimer(() => {
        triggerHaptic('tap')
      }, Math.round(spinMs * frac))
    })

    if (tensionLevel !== 'none') {
      scheduleTimer(() => {
        setNearMissTension(tensionLevel)
      }, Math.round(spinMs * 0.48))
    }

    scheduleTimer(() => {
      setSpinning(false)
      if (tensionLevel !== 'none') {
        scheduleTimer(() => setNearMissTension('none'), landedGold || landedCovert ? 900 : 320)
      }
      const drops = picks.map((p) => p.drop)
      drops.forEach((d) => addCaseDrop(d))
      recordContainerOpen(totalCost, drops)

      const totalReturn = round2(picks.reduce((sum, p) => sum + p.rolled.valueGc, 0))
      const hasKnife = picks.some((p) => p.rolled.isRare || /★/.test(p.rolled.name))
      const hasCovert = picks.some(
        (p) =>
          rarityTier(p.rolled.rarity) >= 6 ||
          /covert|gold/i.test(String(p.rolled.rarity ?? '')),
      )
      const hasHighRarity = picks.some((p) => rarityTier(p.rolled.rarity) >= 5)
      const mult = totalCost > 0 ? round2(totalReturn / totalCost) : 0

      playSound(hasKnife ? 'caseKnife' : hasHighRarity || mult >= 2 ? 'caseRare' : 'drop')
      if (hasKnife || hasCovert || mult >= getBigWinThreshold('cases')) {
        triggerHaptic('bigWin')
      } else if (hasHighRarity || totalReturn >= totalCost) {
        triggerHaptic('win')
      }
      if (hasKnife || hasHighRarity || mult >= 1.8) {
        confetti({ particleCount: hasKnife ? 130 : 80, spread: 75, origin: { y: 0.55 } })
      }
      if (hasKnife || hasCovert || mult >= 5) {
        const topPick = [...picks].sort((a, b) => b.rolled.valueGc - a.rolled.valueGc)[0]
        setCutIn({
          id: `cases-vault-${Date.now()}`,
          title: hasKnife
            ? 'GOLD UNBOX!'
            : hasCovert
              ? 'COVERT HIT!'
              : `${mult.toFixed(1)}× VAULT HIT!`,
          subtitle: topPick
            ? `${topPick.rolled.name} · ${formatCredits(totalReturn)}`
            : `${formatCredits(totalReturn)} Unboxed`,
          badge: hasKnife
            ? '★ RARE SPECIAL'
            : hasCovert
              ? 'COVERT DROP'
              : `${mult.toFixed(1)}× CASE VALUE`,
          mascotSrc: '/assets/games/hosts/host-vault-win.webp',
          accentHex: hasKnife ? '#f59e0b' : '#eb4b4b',
          secondaryHex: '#0f172a',
          durationMs: 1150,
        })
      }
      if (hasKnife || mult >= getBigWinThreshold('cases')) {
        setBigWinBanner({ amount: totalReturn, multiplier: mult })
      }

      const betResult: BetResult = {
        id: `unbox-${Date.now()}`,
        game,
        stake: totalCost,
        payout: totalReturn,
        net: round2(totalReturn - totalCost),
        multiplier: mult,
        won: totalReturn >= totalCost,
        createdAt: Date.now(),
        meta: {
          mode: targetCase.mode,
          category: sourceCategory,
          caseId: targetCase.id,
          lanes: unboxLanes,
          drops: picks.map((p) => p.drop.label),
        },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 12))
    }, spinMs)
  }

  const sellDropById = (drop: CaseDrop) => {
    if (soldRevealIds.has(drop.id)) return
    const { soldCount } = bulkSellDrops([drop.id])
    if (soldCount > 0) {
      setSoldRevealIds((prev) => new Set(prev).add(drop.id))
      setTradeSelectedIds((prev) => prev.filter((id) => id !== drop.id))
      playSound('cashout')
    }
  }

  const sellAllUnsoldReveals = () => {
    if (spinning || !unboxReveals.length) return
    const unsoldIds = unboxReveals
      .filter((r) => !soldRevealIds.has(r.drop.id))
      .map((r) => r.drop.id)
    if (!unsoldIds.length) return
    const { soldCount } = bulkSellDrops(unsoldIds)
    if (soldCount > 0) {
      setSoldRevealIds((prev) => {
        const next = new Set(prev)
        unsoldIds.forEach((id) => next.add(id))
        return next
      })
      playSound('cashout')
    }
  }

  const handleSendDropToTradeUp = (drop: CaseDrop) => {
    setInspectedDrop(null)
    if (drop.meta?.locked || isDropSticker(drop)) return
    const tier = classifyItemRarityTier({
      rarity: String(drop.rarity ?? drop.meta?.rarity ?? ''),
      isRare: Boolean(drop.meta?.isRare),
    })
    if (tier === 'rare') return
    const targetMode: TradeUpMode = tier === 'covert' ? 'covert5' : 'standard10'
    setTradeMode(targetMode)
    setTradeRarityFilter(targetMode === 'covert5' ? 'all' : tier)
    setTradeReveal(null)
    setTradeSelectedIds((prev) => {
      const limit = targetMode === 'covert5' ? 5 : 10
      const base = targetMode === tradeMode ? prev : []
      if (base.includes(drop.id)) return base
      return [...base, drop.id].slice(0, limit)
    })
    setTab('trade')
    playSound('click')
  }

  // -------------------------------------------------------------------------
  // Case Battles · Arena Ruleset (All 5 Categories Mix Queue)
  // -------------------------------------------------------------------------

  const battleTotalEntry = useMemo(
    () => round2(battleQueue.reduce((sum, c) => sum + c.openPriceGc, 0)),
    [battleQueue],
  )

  const battleQueueCountById = useMemo(() => {
    const map = new Map<string, number>()
    for (const c of battleQueue) {
      map.set(c.id, (map.get(c.id) ?? 0) + 1)
    }
    return map
  }, [battleQueue])

  const addCaseToBattleQueue = (c: CsCaseDef) => {
    if (battleActive || battleQueue.length >= MAX_BATTLE_QUEUE) return
    setBattleQueue((prev) => [...prev, c])
    playSound('click')
  }

  const removeCaseFromBattleQueue = (index: number) => {
    if (battleActive) return
    setBattleQueue((prev) => prev.filter((_, idx) => idx !== index))
    playSound('click')
  }

  const removeOneCaseByIdFromQueue = (caseId: string) => {
    if (battleActive) return
    setBattleQueue((prev) => {
      for (let i = prev.length - 1; i >= 0; i -= 1) {
        if (prev[i].id === caseId) {
          return [...prev.slice(0, i), ...prev.slice(i + 1)]
        }
      }
      return prev
    })
    playSound('click')
  }

  const applyBattlePreset = (
    preset: 'quick3' | 'highroller5' | 'marathon10' | 'budget' | 'knife' | 'doppler' | 'souvenir',
  ) => {
    if (battleActive) return
    const findC = (id: string) => containersBundle.all.find((c) => c.id === id)
    const fallbackPool = containersBundle.all.length ? containersBundle.all : FALLBACK_OFFICIAL_CASES

    if (preset === 'quick3') {
      const picks = [
        findC('budget-1gc') ?? containersBundle.custom[0],
        findC('crate-4904') ?? containersBundle.cases[0],
        findC('fifty-fifty-redline') ?? containersBundle.custom[1] ?? containersBundle.cases[1],
      ].filter((x): x is CsCaseDef => Boolean(x))
      while (picks.length < 3 && fallbackPool.length > 0) {
        picks.push(fallbackPool[picks.length % fallbackPool.length])
      }
      setBattleQueue(picks.slice(0, 3))
    } else if (preset === 'highroller5') {
      const highTier = [...containersBundle.all].sort((a, b) => b.openPriceGc - a.openPriceGc)
      const preferred = [
        findC('ten-pct-karambit'),
        findC('ten-pct-butterfly'),
        findC('doppler-gem-hunt'),
        findC('knife-only'),
        findC('crate-4904'),
      ].filter((x): x is CsCaseDef => Boolean(x))
      const picks = [...preferred]
      for (let i = 0; picks.length < 5 && i < highTier.length; i += 1) {
        picks.push(highTier[i])
      }
      while (picks.length < 5 && fallbackPool.length > 0) {
        picks.push(fallbackPool[picks.length % fallbackPool.length])
      }
      setBattleQueue(picks.slice(0, 5))
    } else if (preset === 'marathon10') {
      const mixSeed = [
        findC('budget-1gc'),
        findC('sidearm-3gc'),
        findC('crate-4904'),
        findC('fifty-fifty-redline'),
        containersBundle.cases[0],
        containersBundle.cases[1],
        containersBundle.custom[0],
        containersBundle.custom[1],
        containersBundle.souvenirs[0],
        containersBundle.collections[0],
      ].filter((x): x is CsCaseDef => Boolean(x))
      const picks = [...mixSeed]
      let cursor = 0
      while (picks.length < MAX_BATTLE_QUEUE && fallbackPool.length > 0) {
        picks.push(fallbackPool[cursor % fallbackPool.length])
        cursor += 1
      }
      setBattleQueue(picks.slice(0, MAX_BATTLE_QUEUE))
    } else if (preset === 'budget') {
      const next = [
        findC('budget-1gc'),
        findC('budget-1gc'),
        findC('sidearm-3gc'),
        findC('crate-4904'),
      ].filter((x): x is CsCaseDef => Boolean(x))
      if (next.length) setBattleQueue(next)
      setBattleRuleset('standard')
      setBattleCrazyMode(false)
      setBattleTerminalMode(false)
    } else if (preset === 'knife') {
      const next = [
        findC('ten-pct-karambit'),
        findC('ten-pct-karambit'),
        findC('ten-pct-butterfly'),
        findC('knife-only'),
      ].filter((x): x is CsCaseDef => Boolean(x))
      if (next.length) setBattleQueue(next)
      setBattleFormat('1v1')
      setBattleRuleset('standard')
      setBattleCrazyMode(false)
      setBattleTerminalMode(false)
    } else if (preset === 'souvenir') {
      const next = [
        containersBundle.collections[0],
        containersBundle.souvenirs[0],
        containersBundle.capsules[containersBundle.capsules.length - 1],
      ].filter((x): x is CsCaseDef => Boolean(x))
      if (next.length) setBattleQueue(next)
      setBattleRuleset('jackpot')
      setBattleCrazyMode(false)
      setBattleTerminalMode(false)
    } else {
      const next = [
        findC('crate-4904'),
        findC('crate-4089'),
        findC('doppler-gem-hunt'),
        findC('doppler-gem-hunt'),
      ].filter((x): x is CsCaseDef => Boolean(x))
      if (next.length) setBattleQueue(next)
      setBattleRuleset('terminal')
      setBattleCrazyMode(false)
      setBattleTerminalMode(true)
    }
    playSound('click')
  }

  const toggleBattleCrazyMode = () => {
    if (battleActive) return
    playSound('click')
    setBattleCrazyMode((prev) => {
      const next = !prev
      if (next) {
        if (!battleTerminalMode) setBattleRuleset('cursed')
      } else if (battleRuleset === 'cursed') {
        setBattleRuleset(battleTerminalMode ? 'terminal' : 'standard')
      }
      return next
    })
  }

  const toggleBattleTerminalMode = () => {
    if (battleActive) return
    playSound('click')
    setBattleTerminalMode((prev) => {
      const next = !prev
      if (next) {
        setBattleRuleset('terminal')
      } else if (battleRuleset === 'terminal') {
        setBattleRuleset(battleCrazyMode ? 'cursed' : 'standard')
      }
      return next
    })
  }

  const startBattleV2 = (
    overrideQueue?: CsCaseDef[],
    overrideFormat?: CaseBattleFormat,
  ) => {
    const queueSnapshot = [...(overrideQueue ?? battleQueue)]
    if (battleActive || spinning || queueSnapshot.length === 0) return
    const totalEntry = round2(queueSnapshot.reduce((sum, c) => sum + c.openPriceGc, 0))
    if (totalEntry <= 0 || !placeStake(totalEntry, game)) return

    const activeFormat = overrideFormat ?? battleFormat
    const activeTerminal = battleTerminalMode || battleRuleset === 'terminal'
    const activeCrazy = battleCrazyMode || battleRuleset === 'cursed'
    const activeRuleset: CaseBattleRuleset = activeTerminal
      ? 'terminal'
      : activeCrazy
        ? 'cursed'
        : battleRuleset
    const initialSeats = buildSeatsForFormat(activeFormat)

    setBattleResolution(null)
    setBattleJackpotPhase(null)
    setBattlePotSold(false)
    setReplayPlaying(false)
    setBattleSeats(initialSeats)
    setBattleRoundIndex(0)
    setBattleActive(true)

    const finalizeBattle = (finalSeats: CaseBattleV2Seat[]) => {
      const resolution = resolveCaseBattleV2(finalSeats, {
        format: activeFormat,
        ruleset: activeRuleset,
        crazyMode: activeCrazy,
        rngScope: `cases:battle:v2:jackpot:${Date.now()}`,
      })

      const applySettlement = () => {
        setBattleResolution(resolution)
        setBattleActive(false)
        setReplayRound(0)
        setReplayOpen(true)
        const mult = totalEntry > 0 ? round2(resolution.humanPayout / totalEntry) : 0
        const humanSeat = finalSeats.find((s) => s.isHuman)
        const humanDrops = humanSeat?.drops ?? []

        if (resolution.isGroupSplit) {
          recordContainerOpen(totalEntry, humanDrops)
          if (resolution.humanPayout > 0) {
            creditReturn(resolution.humanPayout, game, {
              mode: 'battle-arena',
              format: activeFormat,
              ruleset: activeRuleset,
              pot: resolution.totalPot,
            })
          }
          playSound(resolution.humanPayout >= totalEntry ? 'bigwin' : 'win')
          triggerHaptic(
            mult >= getBigWinThreshold('cases') ? 'bigWin' : 'win',
          )
          if (mult >= getBigWinThreshold('cases')) {
            setBigWinBanner({ amount: resolution.humanPayout, multiplier: mult })
          }
        } else if (resolution.humanWon && resolution.humanPayout > 0) {
          if (resolution.winnerIds.length === 1 && resolution.potDrops.length > 0) {
            resolution.potDrops.forEach((drop) => addCaseDrop(drop))
            recordContainerOpen(totalEntry, resolution.potDrops)
          } else {
            recordContainerOpen(totalEntry, humanDrops)
            creditReturn(resolution.humanPayout, game, {
              mode: 'battle-arena',
              format: activeFormat,
              ruleset: activeRuleset,
              pot: resolution.totalPot,
            })
          }
          const hasGoldOrCovertPot = resolution.potDrops.some(
            (d) =>
              d.rarity === 'extraordinary' ||
              rarityTier(d.rarity) >= 6 ||
              /★/.test(d.label ?? ''),
          )
          playSound('bigwin')
          triggerHaptic(
            mult >= getBigWinThreshold('cases') || hasGoldOrCovertPot
              ? 'bigWin'
              : 'win',
          )
          confetti({ particleCount: 120, spread: 80, origin: { y: 0.52 } })
          if (mult >= getBigWinThreshold('cases') || resolution.potDrops.some((d) => d.rarity === 'extraordinary' || /★/.test(d.label ?? ''))) {
            setBigWinBanner({ amount: resolution.humanPayout, multiplier: mult })
          }
        } else {
          recordContainerOpen(totalEntry, humanDrops)
          playSound('lose')
        }

        const betResult: BetResult = {
          id: `battle-v2-${Date.now()}`,
          game,
          stake: totalEntry,
          payout: resolution.humanPayout,
          net: round2(resolution.humanPayout - totalEntry),
          multiplier: mult,
          won: resolution.humanWon,
          createdAt: Date.now(),
          meta: {
            mode: 'battle-arena',
            format: activeFormat,
            ruleset: activeRuleset,
            rounds: queueSnapshot.length,
            pot: resolution.totalPot,
          },
        }
        setResults((prev) => [betResult, ...prev].slice(0, 12))
      }

      if (activeRuleset === 'jackpot' && resolution.jackpotSlices?.length) {
        setBattleJackpotPhase({
          spinning: true,
          slices: resolution.jackpotSlices,
          rollPct: resolution.jackpotRollPct ?? 0,
        })
        playSound('spin')
        scheduleTimer(() => {
          setBattleJackpotPhase({
            spinning: false,
            slices: resolution.jackpotSlices ?? [],
            rollPct: resolution.jackpotRollPct ?? 0,
          })
          applySettlement()
        }, quick ? 620 : 1850)
      } else {
        applySettlement()
      }
    }

    const runRound = (roundIdx: number, runningSeats: CaseBattleV2Seat[]) => {
      const roundCase = queueSnapshot[roundIdx]
      const now = Date.now()
      const picks = runningSeats.map((_, seatIdx) => {
        const rolled = rollCaseDrop(
          roundCase,
          `cases:battle:v2:${roundCase.id}:r${roundIdx}:s${seatIdx}:${now}`,
          pricesIndex,
        )
        const itemIdx = Math.max(
          0,
          roundCase.items.findIndex((it) => it.id === rolled.item.id),
        )
        const drop = rolledDropToCaseDrop(rolled, roundCase.id)
        const laneItems = buildReelItemsForCase(roundCase, { index: itemIdx, rolled })
        return { drop, rolled, index: itemIdx, laneItems }
      })

      setBattleRoundIndex(roundIdx + 1)
      setBattleLaneReels(picks.map((p) => ({ items: p.laneItems, index: p.index })))
      setBattleSpinKey((k) => k + 1)
      playSound('caseOpen')
      triggerHaptic('spinKick')

      const spinDuration = quick ? 480 : 1900
      const battleTickFractions = quick ? [0.3, 0.72] : [0.18, 0.4, 0.64, 0.85]
      battleTickFractions.forEach((frac) => {
        scheduleTimer(() => {
          triggerHaptic('tap')
        }, Math.round(spinDuration * frac))
      })
      scheduleTimer(() => {
        const updatedSeats: CaseBattleV2Seat[] = runningSeats.map((seat, seatIdx) => {
          const newDrop = picks[seatIdx].drop
          const dropVal = round2(Number(newDrop.value ?? 0))
          return {
            ...seat,
            drops: [...(seat.drops ?? []), newDrop],
            totalValue: round2(seat.totalValue + dropVal),
            lastRoundValue: dropVal,
          }
        })
        setBattleSeats(updatedSeats)
        const anyGoldOrCovert = picks.some(
          (p) => p.rolled.isRare || rarityTier(p.rolled.rarity) >= 6 || /★/.test(p.rolled.name),
        )
        const anyRare = picks.some((p) => p.rolled.isRare || rarityTier(p.rolled.rarity) >= 5)
        playSound(anyRare ? 'caseRare' : 'drop')
        if (anyGoldOrCovert) {
          triggerHaptic('bigWin')
        } else if (anyRare) {
          triggerHaptic('win')
        }

        if (roundIdx + 1 < queueSnapshot.length) {
          scheduleTimer(() => runRound(roundIdx + 1, updatedSeats), quick ? 260 : 560)
        } else {
          scheduleTimer(() => finalizeBattle(updatedSeats), quick ? 220 : 420)
        }
      }, spinDuration)
    }

    runRound(0, initialSeats)
  }

  const sellWonBattlePot = () => {
    if (!battleResolution || battlePotSold || !battleResolution.potDrops.length) return
    const ids = battleResolution.potDrops.map((d) => d.id)
    bulkSellDrops(ids)
    setBattlePotSold(true)
    playSound('cashout')
  }

  // -------------------------------------------------------------------------
  // Authentic CS2 Trade-Up Simulator (10-Skin Standard + 5-Covert Rare)
  // -------------------------------------------------------------------------

  const tradeRequiredCount = tradeMode === 'covert5' ? 5 : 10

  const tradeEligibleInventory = useMemo(() => {
    return inventory.filter((drop) => {
      if (drop.meta?.archived) return false
      if (isDropSticker(drop)) return false
      const rawRarity = String(drop.rarity ?? drop.meta?.rarity ?? '')
      const isRare = Boolean(drop.meta?.isRare) || extractDropName(drop).startsWith('★ ')
      if (isRare || rawRarity.toLowerCase().includes('contraband')) return false
      const tier = classifyItemRarityTier({ rarity: rawRarity, isRare: false })
      if (tier === 'rare') return false
      if (tradeMode === 'covert5') {
        return tier === 'covert'
      }
      if (tier === 'covert') return false
      if (tradeRarityFilter !== 'all' && tier !== tradeRarityFilter) return false
      return true
    })
  }, [inventory, tradeMode, tradeRarityFilter])

  const selectedTradeDrops = useMemo(
    () =>
      tradeSelectedIds
        .map((id) => inventory.find((d) => d.id === id))
        .filter((d): d is CaseDrop => Boolean(d)),
    [inventory, tradeSelectedIds],
  )

  const tradePreview = useMemo(
    () => previewTradeUpContract(selectedTradeDrops, containersBundle.all, pricesIndex),
    [selectedTradeDrops, containersBundle.all, pricesIndex],
  )

  const toggleTradeSelect = (drop: CaseDrop) => {
    if (drop.meta?.locked) return
    setTradeReveal(null)
    setTradeSelectedIds((prev) => {
      if (prev.includes(drop.id)) return prev.filter((id) => id !== drop.id)
      if (prev.length >= tradeRequiredCount) return prev
      return [...prev, drop.id]
    })
    playSound('click')
  }

  const autoFillTradeUp = () => {
    setTradeReveal(null)
    const unlocked = tradeEligibleInventory.filter((d) => d.meta?.locked !== true)
    if (!unlocked.length) return

    const groups = new Map<string, CaseDrop[]>()
    for (const drop of unlocked) {
      const tier = classifyItemRarityTier({
        rarity: String(drop.rarity ?? drop.meta?.rarity ?? ''),
        isRare: false,
      })
      const st = extractDropStatTrak(drop) ? 'ST' : 'N'
      const key = `${tier}::${st}`
      const bucket = groups.get(key)
      if (bucket) bucket.push(drop)
      else groups.set(key, [drop])
    }

    const sortedGroups = Array.from(groups.values())
      .map((list) =>
        [...list].sort((a, b) => Number(a.value ?? 0) - Number(b.value ?? 0)),
      )
      .sort((a, b) => b.length - a.length)

    for (const bucket of sortedGroups) {
      if (bucket.length < tradeRequiredCount) continue
      const candidate = bucket.slice(0, tradeRequiredCount)
      const check = previewTradeUpContract(candidate, containersBundle.all, pricesIndex)
      if (check.valid) {
        setTradeSelectedIds(candidate.map((d) => d.id))
        playSound('click')
        return
      }
    }

    const fallback = sortedGroups[0]?.slice(0, tradeRequiredCount) ?? []
    setTradeSelectedIds(fallback.map((d) => d.id))
    playSound('click')
  }

  const forgeTradeUpContract = () => {
    if (tradeForging || !tradePreview.valid) return
    const inputsSnapshot = [...selectedTradeDrops]
    const usedIds = new Set(inputsSnapshot.map((d) => d.id))
    const inputTotalGc = tradePreview.inputTotalGc

    setTradeForging(true)
    setTradeReveal(null)
    playSound('caseOpen')
    triggerHaptic('spinKick')

    scheduleTimer(() => {
      const exec = executeTradeUpContract(
        inputsSnapshot,
        containersBundle.all,
        pricesIndex,
        `cases:tradeup:${tradeMode}:${Date.now()}`,
      )
      setTradeForging(false)
      if (!exec.ok || !exec.drop || !exec.rolled) return

      const forgedDrop = exec.drop
      const forgedRolled = exec.rolled
      updateCaseInventory((items) => [forgedDrop, ...items.filter((it) => !usedIds.has(it.id))])
      recordContainerOpen(inputTotalGc, [forgedDrop])
      setTradeSelectedIds([])
      setTradeReveal({ drop: forgedDrop, rolled: forgedRolled, inputTotalGc })

      const mult = inputTotalGc > 0 ? round2(forgedRolled.valueGc / inputTotalGc) : 1
      const won = forgedRolled.valueGc >= inputTotalGc
      playSound(forgedRolled.isRare ? 'caseKnife' : won ? 'caseRare' : 'drop')
      if (forgedRolled.isRare || rarityTier(forgedRolled.rarity) >= 6 || mult >= getBigWinThreshold('cases')) {
        triggerHaptic('bigWin')
      } else if (won) {
        triggerHaptic('win')
      }
      if (won || forgedRolled.isRare) {
        confetti({ particleCount: forgedRolled.isRare ? 130 : 95, spread: 78, origin: { y: 0.55 } })
      }
      if (forgedRolled.isRare || mult >= getBigWinThreshold('cases')) {
        setBigWinBanner({ amount: forgedRolled.valueGc, multiplier: mult })
      }

      setResults((prev) =>
        [
          {
            id: `tradeup-${Date.now()}`,
            game,
            stake: inputTotalGc,
            payout: forgedRolled.valueGc,
            net: round2(forgedRolled.valueGc - inputTotalGc),
            multiplier: mult,
            won,
            createdAt: Date.now(),
            meta: {
              mode: `tradeup-${tradeMode}`,
              forged: forgedDrop.label,
              avgFloat: exec.preview.avgInputFloat,
            },
          },
          ...prev,
        ].slice(0, 12),
      )
    }, quick ? 420 : 1080)
  }

  // -------------------------------------------------------------------------
  // ROI Bulk Simulator Derived State
  // -------------------------------------------------------------------------

  const roiFilteredContainers = useMemo(() => {
    const base =
      roiCategory === 'all' ? containersBundle.all : (containersBundle[roiCategory] ?? [])
    const q = roiSearch.trim().toLowerCase()
    if (!q) return base
    return base.filter((c) => c.name.toLowerCase().includes(q))
  }, [containersBundle, roiCategory, roiSearch])

  const activeRoiContainer = useMemo(
    () =>
      containersBundle.all.find((c) => c.id === roiContainerId) ??
      roiFilteredContainers[0] ??
      containersBundle.all[0],
    [containersBundle.all, roiContainerId, roiFilteredContainers],
  )

  const roiStats = useMemo(
    () =>
      activeRoiContainer
        ? computeContainerRoiStats(activeRoiContainer, roiCount, pricesIndex)
        : null,
    [activeRoiContainer, roiCount, pricesIndex],
  )

  const runRoiBulkSimulation = () => {
    if (!activeRoiContainer) return
    const nextRun = roiSimRunCounter + 1
    setRoiSimRunCounter(nextRun)
    const sim = simulateBulkContainerOpens(
      activeRoiContainer,
      roiCount,
      `cases:roi:sim:${activeRoiContainer.id}:${roiCount}:${nextRun}:${Date.now()}`,
      pricesIndex,
    )
    setRoiSimResult(sim)
    playSound(sim.netProfitGc >= 0 ? 'caseRare' : 'drop')
  }

  // -------------------------------------------------------------------------
  // Daily Free Cases (VIP-Tiered + Discovery Tracking)
  // -------------------------------------------------------------------------

  const userVipIdx = Math.max(0, VIP_ORDER.indexOf(vipRank))

  const hydratedDailyTiers = useMemo(
    () =>
      DAILY_FREE_CASES.map((tier) => {
        const def = buildDailyFreeCaseDef(tier.rank, pricesIndex)
        const tierIdx = VIP_ORDER.indexOf(tier.rank)
        const unlocked = userVipIdx >= tierIdx
        const claimed =
          isClaimedToday(storeDailyClaims?.[tier.rank]) ||
          isClaimedToday(sessionDailyClaims[tier.rank])
        return { tier, def, unlocked, claimed }
      }),
    [pricesIndex, sessionDailyClaims, storeDailyClaims, userVipIdx],
  )

  const unclaimedDailyCount = useMemo(
    () => hydratedDailyTiers.filter((t) => t.unlocked && !t.claimed).length,
    [hydratedDailyTiers],
  )

  const handleClaimDailyCase = (rank: VipRank, title: string) => {
    const tierInfo = hydratedDailyTiers.find((t) => t.tier.rank === rank)
    if (!tierInfo || !tierInfo.unlocked || tierInfo.claimed) return

    const rolled = rollDailyFreeCaseDrop(rank, `cases:daily:${rank}:${Date.now()}`, pricesIndex)
    const drop = rolledDropToCaseDrop(rolled, `daily-free-${rank}`)

    const accepted = storeClaimDailyCase(rank, drop)
    if (!accepted) return
    recordContainerOpen(0, [drop])

    setSessionDailyClaims((prev) => ({ ...prev, [rank]: getTodayUtcKey() }))
    setDailyReveal({ tierTitle: title, drop, sold: false })

    playSound(rolled.isRare || rarityTier(rolled.rarity) >= 5 ? 'caseRare' : 'win')
    confetti({ particleCount: 85, spread: 70, origin: { y: 0.55 } })
  }

  // -------------------------------------------------------------------------
  // Workspace Play Hook (BetDock button integration)
  // -------------------------------------------------------------------------

  const handleWorkspacePlay = () => {
    if (tab === 'battles') {
      startBattleV2()
      return
    }
    if (tab === 'roi') {
      runRoiBulkSimulation()
      return
    }
    if (tab === 'trade') {
      forgeTradeUpContract()
      return
    }
    if (tab === 'unbox') {
      if (activeUnboxCase) handleUnboxCase(activeUnboxCase)
      return
    }
    setTab('unbox')
    if (activeUnboxCase) handleUnboxCase(activeUnboxCase)
  }

  useGameSpacebar(() => {
    if (bigWinBanner) {
      setBigWinBanner(null)
      return
    }
    handleWorkspacePlay()
  }, Boolean(bigWinBanner) || !(spinning || battleActive || tradeForging))

  // -------------------------------------------------------------------------
  // Render Tab 1: Unbox (All 5 Container Categories — 110 Containers)
  // -------------------------------------------------------------------------

  const renderUnboxTab = () => {
    const catMeta = CATEGORY_META[unboxCategory]
    const activeCase = activeUnboxCase
    const evStats = activeCase ? computeCaseEv(activeCase, pricesIndex) : { evGc: 0, rtpPct: 0 }
    const totalCost = round2((activeCase?.openPriceGc ?? 0) * unboxLanes)
    const canAfford = balance >= totalCost
    const unsoldRevealsValue = round2(
      unboxReveals
        .filter((r) => !soldRevealIds.has(r.drop.id))
        .reduce((sum, r) => sum + Number(r.drop.value ?? 0), 0),
    )

    return (
      <div className="space-y-3 md:space-y-4">
        {/* Compact 5-Category Pill Switcher (single-row scroll strip on < md phones) */}
        <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto rounded-2xl border border-[#2f4553] bg-[#0b1822] p-1.5 md:flex-wrap md:p-2">
          {VALID_CATS.map((cat) => {
            const meta = CATEGORY_META[cat]
            const count = containersBundle[cat]?.length ?? 0
            const active = unboxCategory === cat
            return (
              <button
                key={cat}
                type="button"
                disabled={spinning}
                onClick={() => {
                  setUnboxCategory(cat)
                  playSound('click')
                  triggerHaptic('tap')
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-[11px] font-black transition md:px-3 md:text-xs ${
                  active
                    ? 'border-[#00e701] bg-[#00e701]/18 text-white shadow-[0_0_16px_rgba(0,231,1,0.16)]'
                    : 'border-transparent bg-[#10212e] text-slate-300 hover:border-[#2f4553] hover:text-white'
                }`}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: meta.accent }}
                />
                <span>{meta.label}</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-black tabular-nums ${
                    active ? 'bg-[#00e701] text-[#04180b]' : 'bg-white/10 text-slate-300'
                  }`}
                >
                  {count}
                </span>
              </button>
            )
          })}
        </div>

        {unboxCategory === 'custom' && (
          <div className="space-y-3 rounded-2xl border border-fuchsia-400/35 bg-[radial-gradient(ellipse_at_top_right,rgba(217,70,239,0.12),transparent_58%),#0d1925] p-4 shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-black text-white">
                  <Sparkles className="h-4 w-4 text-fuchsia-300" />
                  Custom Case Builder
                </h3>
                <p className="text-[11px] text-slate-400">
                  Pick 3–10 skins and tune weights. Live Fair Open Price (95% RTP) and EV update automatically in virtual GC.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-full border border-fuchsia-400/45 bg-fuchsia-500/15 px-2.5 py-1 text-[10px] font-black text-fuchsia-200 tabular-nums">
                  {builderPreview.count}/10 skins
                </span>
                <span
                  className={`rounded-full border px-2.5 py-1 font-mono text-[10px] font-black tabular-nums ${
                    builderPreview.count > 0
                      ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                      : 'border-white/10 bg-white/5 text-slate-400'
                  }`}
                >
                  Weight Sum {builderPreview.normalizedWeightSumPct}%
                </span>
              </div>
            </div>

            {/* Live Builder Metrics Strip: Weight Sum %, Expected Value (EV), Fair Open Price */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border border-white/10 bg-[#08131d] px-3 py-2">
                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">
                  Weight Sum %
                </span>
                <strong
                  className={`mt-0.5 block font-mono text-sm font-black tabular-nums ${
                    builderPreview.ready ? 'text-[#00e701]' : 'text-amber-300'
                  }`}
                >
                  {builderPreview.normalizedWeightSumPct.toFixed(0)}%
                  <span className="ml-1 text-[10px] font-semibold text-slate-400">
                    ({builderPreview.rawWeightSum} wt)
                  </span>
                </strong>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#08131d] px-3 py-2">
                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">
                  Expected Value (EV)
                </span>
                <strong className="mt-0.5 block font-mono text-sm font-black text-sky-300 tabular-nums">
                  {formatCredits(builderPreview.evGc)}
                </strong>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#08131d] px-3 py-2">
                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">
                  Live Fair Open Price
                </span>
                <strong className="mt-0.5 block font-mono text-sm font-black text-[#00e701] tabular-nums">
                  {formatCredits(builderPreview.fairOpenPriceGc)}
                </strong>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#08131d] px-3 py-2">
                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">
                  Target RTP
                </span>
                <strong className="mt-0.5 block font-mono text-sm font-black text-fuchsia-300 tabular-nums">
                  95.0%
                </strong>
              </div>
            </div>

            {/* Name, Search, Direct Build & Open Now + Launch 1v1 Battle Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={builderName}
                onChange={(e) => setBuilderName(e.target.value)}
                className="min-w-[160px] flex-1 rounded-lg border border-[#2f4553] bg-[#0b1822] px-2.5 py-2 text-xs font-bold text-white outline-none focus:border-fuchsia-400"
                placeholder="Custom case name"
                aria-label="Custom case name"
              />
              <div className="relative min-w-[150px] flex-1 sm:max-w-[210px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={builderSearch}
                  onChange={(e) => setBuilderSearch(e.target.value)}
                  className="w-full rounded-lg border border-[#2f4553] bg-[#0b1822] py-2 pl-8 pr-2.5 text-xs text-white placeholder-slate-500 outline-none focus:border-fuchsia-400"
                  placeholder="Filter skins…"
                  aria-label="Filter catalog skins"
                />
              </div>

              <button
                type="button"
                disabled={!builderPreview.ready || spinning || battleActive || balance < builderPreview.fairOpenPriceGc}
                onClick={() => {
                  const built = commitBuiltCustomCase()
                  if (built) handleUnboxCase(built)
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#00e701] px-3 py-2 text-xs font-black text-[#04180b] shadow-[0_0_16px_rgba(0,231,1,0.25)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Package className="h-3.5 w-3.5" />
                Build &amp; Open Now
              </button>

              <button
                type="button"
                disabled={!builderPreview.ready || spinning || battleActive}
                onClick={() => {
                  const built = commitBuiltCustomCase()
                  if (!built) return
                  setBattleFormat('1v1')
                  setBattleQueue([built])
                  setTab('battles')
                  playSound('click')
                  if (balance >= built.openPriceGc) {
                    startBattleV2([built], '1v1')
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/60 bg-cyan-500/15 px-3 py-2 text-xs font-black text-cyan-200 transition hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Swords className="h-3.5 w-3.5" />
                Launch 1v1 Battle
              </button>

              <button
                type="button"
                disabled={!builderPreview.ready}
                onClick={() => {
                  const built = commitBuiltCustomCase()
                  if (built) playSound('click')
                }}
                className="rounded-lg border border-fuchsia-400/50 bg-fuchsia-500/15 px-3 py-2 text-xs font-black text-fuchsia-200 transition hover:bg-fuchsia-500/25 disabled:opacity-40"
              >
                Save Case
              </button>
            </div>

            {/* Selected Skins Weight Normalization Chips */}
            {builderPreview.entries.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-white/10 bg-[#08131d]/80 p-2">
                {builderPreview.entries.map(({ item, pct }) => (
                  <span
                    key={`sel-${item.id}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-400/40 bg-fuchsia-500/12 px-2 py-0.5 text-[10px] font-bold text-white"
                  >
                    <span className="max-w-[130px] truncate">{item.name}</span>
                    <span className="font-mono font-black text-[#00e701] tabular-nums">
                      {pct.toFixed(1)}%
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${item.name}`}
                      onClick={() =>
                        setBuilderWeights((prev) => {
                          const next = { ...prev }
                          delete next[item.id]
                          return next
                        })
                      }
                      className="text-slate-400 hover:text-rose-300"
                    >
                      ×
                    </button>
                  </span>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setBuilderWeights((prev) => {
                      const next: Record<string, number> = {}
                      for (const key of Object.keys(prev)) next[key] = 10
                      return next
                    })
                  }}
                  className="ml-auto rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-bold text-slate-300 hover:text-white"
                >
                  Equalize
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setBuilderWeights({})
                  }}
                  className="rounded-md border border-rose-400/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-200 hover:bg-rose-500/20"
                >
                  Clear
                </button>
              </div>
            )}

            {/* Skin Catalog Selection Grid */}
            <div className="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
              {builderCatalog.filtered.map((item) => {
                const selected = typeof builderWeights[item.id] === 'number'
                const sharePct =
                  selected && builderPreview.rawWeightSum > 0
                    ? ((builderWeights[item.id] / builderPreview.rawWeightSum) * 100).toFixed(1)
                    : null
                return (
                  <div
                    key={item.id}
                    className={`flex items-center gap-2 rounded-lg border p-2 transition ${
                      selected
                        ? 'border-fuchsia-400/70 bg-fuchsia-500/12'
                        : 'border-white/10 bg-black/15 hover:border-white/25'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        playSound('click')
                        setBuilderWeights((prev) => {
                          const next = { ...prev }
                          if (selected) delete next[item.id]
                          else if (Object.keys(next).length < 10) next[item.id] = 10
                          return next
                        })
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-[11px] font-bold text-white">{item.name}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-slate-400 tabular-nums">
                        <span className="font-bold text-[#00e701]">{formatCredits(item.valueGc)}</span>
                        {sharePct && <span className="text-fuchsia-200">· {sharePct}%</span>}
                      </p>
                    </button>
                    {selected && (
                      <input
                        type="number"
                        min="1"
                        max="100"
                        value={builderWeights[item.id]}
                        onChange={(e) =>
                          setBuilderWeights((prev) => ({
                            ...prev,
                            [item.id]: Math.max(1, Number(e.target.value) || 1),
                          }))
                        }
                        className="w-14 rounded border border-white/15 bg-[#0b1822] px-1.5 py-1 text-right font-mono text-[11px] font-bold text-white tabular-nums"
                        aria-label={`${item.name} weight`}
                      />
                    )}
                  </div>
                )
              })}
            </div>

            {builderCase && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/8 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-black text-emerald-200">{builderCase.name}</span>
                  <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                    EV {formatCredits(builderCase.evGc ?? 0)} · Fair open {formatCredits(builderCase.openPriceGc)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={spinning || battleActive || balance < builderCase.openPriceGc}
                    onClick={() => handleUnboxCase(builderCase)}
                    className="rounded-lg bg-[#00e701] px-2.5 py-1 text-[11px] font-black text-[#04180b] disabled:opacity-40"
                  >
                    Open Now
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBattleFormat('1v1')
                      setBattleQueue([builderCase])
                      setTab('battles')
                      if (balance >= builderCase.openPriceGc) {
                        startBattleV2([builderCase], '1v1')
                      }
                    }}
                    className="rounded-lg border border-cyan-400/50 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-black text-cyan-200"
                  >
                    Launch 1v1 Battle
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Active Container Unbox Theater (compact & unobstructed on < md phones) */}
        {activeCase && (
          <div className="rounded-2xl border border-[#2f4553] bg-[radial-gradient(ellipse_at_top,rgba(0,231,1,0.08),transparent_60%),#0e1d29] p-2.5 shadow-xl sm:p-3.5 md:p-4">
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex min-w-0 items-center justify-between gap-2.5 sm:gap-3.5">
                <div className="flex min-w-0 items-center gap-2.5 sm:gap-3.5">
                  <div className="shrink-0 md:hidden">
                    <SkinThumb
                      src={activeCase.image}
                      alt={activeCase.name}
                      rarity={unboxCategory === 'custom' ? 'legendary' : 'rare'}
                      accentHex={catMeta.accent}
                      size={46}
                    />
                  </div>
                  <div className="hidden shrink-0 md:block">
                    <SkinThumb
                      src={activeCase.image}
                      alt={activeCase.name}
                      rarity={unboxCategory === 'custom' ? 'legendary' : 'rare'}
                      accentHex={catMeta.accent}
                      size={74}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 md:gap-2">
                      <h2 className="truncate text-sm font-black tracking-tight text-white sm:text-base md:text-lg">
                        {activeCase.name}
                      </h2>
                      <span
                        className="rounded-md px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider md:px-2 md:text-[10px]"
                        style={{
                          backgroundColor: `${catMeta.accent}22`,
                          color: catMeta.accent,
                          border: `1px solid ${catMeta.accent}66`,
                        }}
                      >
                        {unboxCategory === 'custom'
                          ? `${oddsBoostedRtp(activeCase.rtpPct ?? evStats.rtpPct, oddsMode).toFixed(1)}% RTP`
                          : catMeta.badge}
                      </span>
                      <span
                        className="hidden items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider sm:inline-flex"
                        style={{
                          borderColor: `${oddsCfg.accentHex}55`,
                          backgroundColor: `${oddsCfg.accentHex}1a`,
                          color: oddsCfg.accentHex,
                        }}
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: oddsCfg.accentHex }}
                        />
                        {oddsCfg.shortLabel} Odds
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-slate-400 md:mt-1 md:whitespace-normal md:text-xs">
                      {unboxCategory === 'custom' ? (
                        <>
                          Calibrated EV:{' '}
                          <span className="font-bold text-slate-200">
                            {formatCredits(activeCase.evGc ?? evStats.evGc)}
                          </span>{' '}
                          · {activeCase.items.length} Buff163 finishes
                        </>
                      ) : unboxCategory === 'cases' ? (
                        <>
                          Buff163 Ref: Crate {formatCredits(activeCase.casePriceGc ?? 0)} + Key{' '}
                          {formatCredits(activeCase.keyPriceGc ?? 2.5)} · {activeCase.items.length}{' '}
                          finishes
                        </>
                      ) : unboxCategory === 'capsules' ? (
                        <>
                          Sticker Capsule · No key required · {activeCase.items.length} stickers · EV{' '}
                          <span className="font-bold text-slate-200">
                            {formatCredits(evStats.evGc)}
                          </span>
                        </>
                      ) : (
                        <>
                          Buff163 Ref {catMeta.label} · No key required · {activeCase.items.length}{' '}
                          skins · EV{' '}
                          <span className="font-bold text-slate-200">
                            {formatCredits(evStats.evGc)}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                {/* Mobile compact Odds trigger button */}
                <button
                  type="button"
                  aria-label="Inspect case odds and floats"
                  onClick={() => {
                    setInspectorCase(activeCase)
                    playSound('click')
                    triggerHaptic('tap')
                  }}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-[#2f4553] bg-[#132534] px-2.5 text-[11px] font-bold text-slate-200 transition hover:border-sky-400/50 hover:text-white md:hidden"
                >
                  <Eye className="h-3.5 w-3.5 text-sky-400" />
                  <span>Odds</span>
                </button>
              </div>

              {/* Desktop / Tablet Action Cluster (md+; mobile uses pinned sticky bottom thumb bar) */}
              <div className="hidden flex-wrap items-center gap-2 md:flex">
                <div
                  className="inline-flex rounded-xl border border-[#2f4553] bg-[#09151f] p-1"
                  role="group"
                  aria-label="Simultaneous unbox lanes"
                >
                  {([1, 2, 3, 4] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={spinning}
                      onClick={() => {
                        setUnboxLanes(n)
                        playSound('click')
                        triggerHaptic('tap')
                      }}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-black transition ${
                        unboxLanes === n
                          ? 'bg-[#00e701] text-[#05180c] shadow-sm'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {n}×
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setInspectorCase(activeCase)
                    playSound('click')
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#2f4553] bg-[#132534] px-3 py-2 text-xs font-bold text-slate-200 transition hover:border-sky-400/50 hover:text-white"
                >
                  <Eye className="h-3.5 w-3.5 text-sky-400" />
                  Odds & Floats
                </button>

                <button
                  type="button"
                  disabled={spinning || battleActive || !canAfford}
                  onClick={() => handleUnboxCase(activeCase)}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#00e701] px-4 py-2 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_24px_rgba(0,231,1,0.28)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Package className="h-4 w-4" />
                  {spinning ? 'Unboxing…' : `Unbox ${unboxLanes}× · ${formatCredits(totalCost)}`}
                </button>
              </div>
            </div>

            {/* Synchronized GPU Reels (1x to 4x lanes) with Gold/Covert Near-Miss Slow-Mo Tension Glow */}
            <div
              className={`relative mt-2.5 rounded-2xl p-[2px] transition-all duration-300 md:mt-4 ${
                nearMissTension === 'gold'
                  ? 'animate-pulse bg-gradient-to-r from-[#ffce00] via-[#ff3b9a] via-[#38bdf8] to-[#ffce00] shadow-[0_0_38px_rgba(255,206,0,0.55),0_0_18px_rgba(236,72,153,0.35)]'
                  : nearMissTension === 'covert'
                    ? 'animate-pulse bg-gradient-to-r from-[#eb4b4b] via-[#ffce00] to-[#d32ce6] shadow-[0_0_28px_rgba(235,75,75,0.45)]'
                    : 'bg-transparent'
              }`}
            >
              {nearMissTension !== 'none' && (
                <div className="pointer-events-none absolute inset-x-0 -top-3 z-30 flex justify-center">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-[10px] font-black uppercase tracking-widest shadow-lg ${
                      nearMissTension === 'gold'
                        ? 'border-[#fde047] bg-gradient-to-r from-[#b45309] via-[#f59e0b] to-[#db2777] text-white shadow-[0_0_18px_rgba(250,204,21,0.75)]'
                        : 'border-rose-300 bg-gradient-to-r from-rose-600 via-amber-500 to-fuchsia-600 text-white'
                    }`}
                  >
                    <Sparkles className="h-3 w-3" />
                    {nearMissTension === 'gold'
                      ? '★ GOLD KNIFE / GLOVE TENSION'
                      : 'COVERT NEAR-MISS TENSION'}
                  </span>
                </div>
              )}

              {nearMissTension !== 'none' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-1/2 z-20 w-16 -translate-x-1/2 animate-pulse rounded-full blur-xl"
                  style={{
                    background:
                      nearMissTension === 'gold'
                        ? 'linear-gradient(180deg, rgba(255,206,0,0.55), rgba(236,72,153,0.45), rgba(56,189,248,0.45))'
                        : 'linear-gradient(180deg, rgba(235,75,75,0.45), rgba(245,158,11,0.35))',
                  }}
                />
              )}

              <div
                className={`grid gap-1.5 rounded-[14px] md:gap-2.5 ${
                  nearMissTension !== 'none' ? 'bg-[#09151f]/95 p-1' : ''
                } ${unboxLanes >= 3 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}
              >
                {Array.from({ length: unboxLanes }, (_, laneIdx) => {
                  const revealSlot = unboxReveals[laneIdx]
                  const laneItems = revealSlot?.reelItems ?? activeUnboxIdleReelItems
                  const laneTargetIdx = revealSlot?.reelIndex ?? 0
                  return (
                    <PixiCaseReel
                      key={`${activeCase.id}-${laneIdx}-${spinNonce}`}
                      items={laneItems}
                      spinning={spinning}
                      selectedIndex={laneTargetIdx}
                      durationMs={quick ? 460 : 2250}
                      compact={unboxLanes >= 2}
                      seatLabel={unboxLanes > 1 ? `Lane #${laneIdx + 1}` : undefined}
                    />
                  )
                })}
              </div>
            </div>

            {/* Sticky Bottom Mobile Thumb Bar (< md): Quick Lane Count (1×|2×|3×|4×) + Open Case CTA */}
            <div
              data-mobile-thumb-bar="cases-unbox"
              className="sticky bottom-0 z-30 -mx-2.5 mt-2.5 flex flex-col gap-2 border-t border-[#2f4553]/90 bg-[#09151f]/96 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(0,0,0,0.55)] backdrop-blur-md md:hidden"
            >
              <div className="flex items-center gap-2">
                <div
                  className="grid shrink-0 grid-cols-4 gap-1 rounded-xl border border-[#2f4553] bg-[#0e1d29] p-1"
                  role="group"
                  aria-label="Mobile quick lane count"
                >
                  {([1, 2, 3, 4] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={spinning}
                      onClick={() => {
                        setUnboxLanes(n)
                        playSound('click')
                        triggerHaptic('tap')
                      }}
                      className={`min-h-[36px] min-w-[32px] rounded-lg px-2 text-xs font-black transition ${
                        unboxLanes === n
                          ? 'bg-[#00e701] text-[#05180c] shadow-sm'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {n}×
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={spinning || battleActive || !canAfford}
                  onClick={() => handleUnboxCase(activeCase)}
                  className="inline-flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#00e701] px-3 py-2 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_20px_rgba(0,231,1,0.3)] transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Package className="h-4 w-4 shrink-0" />
                  <span className="truncate">
                    {spinning
                      ? 'Unboxing…'
                      : `Open Case · ${formatCredits(totalCost)}`}
                  </span>
                </button>
              </div>
            </div>

            {/* Rich Drop Result Cards with Pattern Seed, Pattern Callout, Sticker & Inspect */}
            <AnimatePresence>
              {!spinning && unboxReveals.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="mt-4 space-y-3 rounded-xl border border-[#2f4553]/90 bg-[#091620] p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-[#00e701]" />
                      <span className="text-xs font-black uppercase tracking-wider text-white">
                        Unboxed Drops ({unboxReveals.length})
                      </span>
                      <span className="rounded-md bg-[#00e701]/15 px-2 py-0.5 font-mono text-xs font-black text-[#00e701] tabular-nums">
                        {formatCredits(
                          round2(unboxReveals.reduce((s, r) => s + r.rolled.valueGc, 0)),
                        )}
                      </span>
                    </div>

                    {unsoldRevealsValue > 0 && (
                      <button
                        type="button"
                        onClick={sellAllUnsoldReveals}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/45 bg-amber-500/15 px-3 py-1.5 text-xs font-black text-amber-300 transition hover:bg-amber-500/25"
                      >
                        <Coins className="h-3.5 w-3.5" />
                        Sell All for {formatCredits(unsoldRevealsValue)}
                      </button>
                    )}
                  </div>

                  <div
                    className={`grid gap-3 ${
                      unboxReveals.length === 1
                        ? 'grid-cols-1'
                        : 'grid-cols-1 sm:grid-cols-2'
                    }`}
                  >
                    {unboxReveals.map(({ drop, rolled, sourceCategory }) => {
                      const isSold = soldRevealIds.has(drop.id)
                      const isKept = keptRevealIds.has(drop.id)
                      const rk = rarityName(rolled.rarity)
                      const isSticker = rolled.itemKind === 'sticker' || isDropSticker(drop)
                      const isSouvenir = isDropSouvenir(drop, sourceCategory)
                      return (
                        <div
                          key={drop.id}
                          className="flex flex-col justify-between gap-3 rounded-xl border p-3 transition"
                          style={{
                            borderColor: `${rolled.color}77`,
                            background: `radial-gradient(circle at top right, ${rolled.color}22, transparent 58%), #10212e`,
                          }}
                        >
                          <div className="flex items-start gap-3">
                            <SkinThumb
                              src={rolled.image}
                              alt={rolled.name}
                              rarity={rk}
                              accentHex={rolled.color}
                              size={68}
                            />
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex items-start justify-between gap-2">
                                <p className="truncate text-sm font-black text-white">
                                  {rolled.name}
                                </p>
                                <span className="shrink-0 font-mono text-sm font-black text-[#00e701] tabular-nums">
                                  {formatCredits(rolled.valueGc)}
                                </span>
                              </div>
                              <SkinBadges
                                wearShort={rolled.wearShort}
                                floatValue={rolled.floatValue}
                                statTrak={rolled.statTrak}
                                souvenir={isSouvenir}
                                sticker={isSticker}
                                phase={rolled.phase}
                                patternSeed={rolled.patternSeed}
                                patternTag={rolled.patternTag}
                              />
                              {isSticker ? (
                                <p className="text-[11px] font-semibold text-pink-200/80">
                                  Applicable to any CS2 skin in your Inventory (up to 4 slots)
                                </p>
                              ) : (
                                <FloatBar
                                  floatValue={rolled.floatValue}
                                  minFloat={rolled.item.minFloat}
                                  maxFloat={rolled.item.maxFloat}
                                />
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-2.5">
                            <button
                              type="button"
                              onClick={() => {
                                setInspectedDrop(drop)
                                playSound('click')
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-500/15 px-2.5 py-1 text-xs font-bold text-sky-200 transition hover:bg-sky-500/25"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Inspect
                            </button>

                            {isSold ? (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-bold text-slate-400">
                                <Check className="h-3.5 w-3.5 text-[#00e701]" />
                                Sold for {formatCredits(rolled.valueGc)}
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setKeptRevealIds((prev) => new Set(prev).add(drop.id))
                                    playSound('click')
                                  }}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                                    isKept
                                      ? 'border-[#00e701]/60 bg-[#00e701]/20 text-[#00e701]'
                                      : 'border-[#2f4553] bg-[#162a39] text-slate-200 hover:border-[#00e701]/50'
                                  }`}
                                >
                                  <Shield className="h-3.5 w-3.5" />
                                  {isKept ? 'Saved' : 'Keep'}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => sellDropById(drop)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-400/45 bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-300 transition hover:bg-amber-500/25"
                                >
                                  <Coins className="h-3.5 w-3.5" />
                                  Sell for GC
                                </button>

                                {!isSticker && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      navigate('/upgrader', { state: { selectedDropId: drop.id } })
                                    }
                                    className="ml-auto inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/50 bg-fuchsia-500/15 px-2.5 py-1 text-xs font-bold text-fuchsia-200 transition hover:bg-fuchsia-500/25"
                                  >
                                    Upgrade
                                    <ArrowUpRight className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* Container Selector Header (Search & Sort) */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-300">
              {catMeta.label} ({filteredUnboxContainers.length} · Buff163 Ref)
            </h3>
            {!datasetsReady && (
              <span className="text-[11px] text-slate-500">Syncing Buff163 containers…</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={unboxSearch}
                onChange={(e) => setUnboxSearch(e.target.value)}
                placeholder={`Filter ${catMeta.label.toLowerCase()}…`}
                className="w-40 rounded-lg border border-[#2f4553] bg-[#0b1822] py-1.5 pr-2.5 pl-8 text-xs text-white placeholder-slate-500 focus:border-[#00e701] focus:outline-none sm:w-52"
              />
            </div>

            <select
              aria-label="Sort containers"
              value={unboxSort}
              onChange={(e) =>
                setUnboxSort(e.target.value as 'featured' | 'price-asc' | 'price-desc')
              }
              className="rounded-lg border border-[#2f4553] bg-[#0b1822] px-2.5 py-1.5 text-xs font-bold text-slate-200 focus:border-[#00e701] focus:outline-none"
            >
              <option value="price-asc">Low → High</option>
              <option value="price-desc">High → Low</option>
              <option value="featured">Featured</option>
            </select>
          </div>
        </div>

        {/* Container Catalog Grid */}
        <div className="grid max-h-[340px] grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-4">
          {filteredUnboxContainers.map((c) => {
            const selected = activeCase?.id === c.id
            const itemNoun = unboxCategory === 'capsules' ? 'stickers' : 'skins'
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setSelectedByCat((prev) => ({ ...prev, [unboxCategory]: c.id }))
                  setUnboxReveals([])
                  playSound('click')
                }}
                className={`group flex flex-col items-center gap-2 rounded-xl border p-2.5 text-center transition ${
                  selected
                    ? 'border-[#00e701] bg-[#00e701]/10 shadow-[0_0_20px_rgba(0,231,1,0.16)]'
                    : 'border-[#2f4553]/80 bg-[#0d1c27] hover:border-slate-500 hover:bg-[#132635]'
                }`}
              >
                <div className="flex w-full items-center justify-between text-[10px]">
                  <span className="rounded bg-white/5 px-1.5 py-0.5 font-bold text-slate-400">
                    {c.items.length} {itemNoun}
                  </span>
                  <span className="font-black" style={{ color: catMeta.accent }}>
                    {unboxCategory === 'custom' ? `${Math.round(c.rtpPct ?? 95)}% RTP` : catMeta.shortLabel.split(' ')[0]}
                  </span>
                </div>

                <SkinThumb
                  src={c.image}
                  alt={c.name}
                  rarity={unboxCategory === 'custom' ? 'legendary' : 'rare'}
                  accentHex={selected ? '#00e701' : catMeta.accent}
                  size={62}
                />

                <p className="line-clamp-2 min-h-[2rem] text-xs font-extrabold leading-tight text-white">
                  {c.name}
                </p>

                <div className="mt-auto flex w-full items-center justify-between border-t border-white/10 pt-1.5 text-[11px]">
                  <span className="font-mono font-black text-[#00e701] tabular-nums">
                    {formatCredits(c.openPriceGc)}
                  </span>
                  {unboxCategory === 'custom' && typeof c.evGc === 'number' ? (
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      EV {c.evGc.toFixed(1)}
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-400">Open</span>
                  )}
                </div>
              </button>
            )
          })}
        </div>

        {/* Active Container Contents Preview */}
        {activeCase && (
          <div className="rounded-xl border border-[#2f4553]/80 bg-[#0b1822] p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-black uppercase tracking-wider text-slate-300">
                Inside {activeCase.name}
              </span>
              <button
                type="button"
                onClick={() => setInspectorCase(activeCase)}
                className="text-xs font-bold text-sky-400 hover:underline"
              >
                Full Float Ranges & Odds →
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {[...activeCase.items]
                .sort((a, b) => b.valueGc - a.valueGc)
                .slice(0, 10)
                .map((item) => {
                  const rk = rarityName(item.rarity)
                  const isStickerItem = inferItemKind(item) === 'sticker'
                  return (
                    <div
                      key={item.id}
                      className="flex flex-col items-center gap-1.5 rounded-lg border p-2 text-center"
                      style={{
                        borderColor: `${item.color}55`,
                        background: `linear-gradient(180deg, ${item.color}18, #0f1f2b)`,
                      }}
                    >
                      <div className="flex w-full items-center justify-between text-[9px] font-bold">
                        <span className="truncate" style={{ color: item.color }}>
                          {item.isRare ? '★ Rare' : item.rarity}
                        </span>
                        {typeof item.dropPct === 'number' && (
                          <span className="font-mono text-slate-300 tabular-nums">
                            {item.dropPct}%
                          </span>
                        )}
                      </div>
                      <SkinThumb
                        src={item.image}
                        alt={item.name}
                        rarity={rk}
                        accentHex={item.color}
                        size={48}
                      />
                      <p className="w-full truncate text-[11px] font-bold text-white">
                        {item.name}
                      </p>
                      <div className="flex items-center gap-1">
                        {isStickerItem ? (
                          <span className="rounded bg-pink-500/20 px-1 text-[9px] font-black text-pink-200">
                            Sticker
                          </span>
                        ) : (
                          item.wear && (
                            <span
                              className={`rounded border px-1 text-[9px] font-black ${WEAR_BADGE_STYLES[item.wear].border} ${WEAR_BADGE_STYLES[item.wear].bg} ${WEAR_BADGE_STYLES[item.wear].text}`}
                            >
                              {item.wear}
                            </span>
                          )
                        )}
                        {item.phase && (
                          <span className="rounded bg-fuchsia-500/20 px-1 text-[9px] font-black text-fuchsia-200">
                            {item.phase}
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] font-black text-[#00e701] tabular-nums">
                        {formatCredits(item.valueGc)}
                      </span>
                    </div>
                  )
                })}
            </div>
          </div>
        )}
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // Render Tab 2: CS2 Case Battles 2.0 (2v2 Teams, Crazy Mode, 10-Case Builder)
  // -------------------------------------------------------------------------

  const renderCaseBattlesTab = () => {
    const pickerSource = containersBundle[battlePickerCat] ?? []
    const pickerFiltered = pickerSource.filter(
      (c) =>
        !battlePickerSearch.trim() ||
        c.name.toLowerCase().includes(battlePickerSearch.trim().toLowerCase()),
    )

    const totalRounds = battleActive
      ? Math.max(1, battleQueue.length)
      : Math.max(1, battleSeats[0]?.drops?.length || battleQueue.length)
    const activeRoundNum = Math.max(1, Math.min(totalRounds, battleRoundIndex || totalRounds))
    const currentRoundCase = battleQueue[Math.min(battleQueue.length - 1, activeRoundNum - 1)]
    const isCrazyActive = battleCrazyMode || battleRuleset === 'cursed'
    const isTerminalActive = battleTerminalMode || battleRuleset === 'terminal'
    const isTerminalFinalRound =
      battleActive &&
      isTerminalActive &&
      battleQueue.length > 0 &&
      battleRoundIndex === battleQueue.length
    const runningPot = round2(battleSeats.reduce((s, seat) => s + seat.totalValue, 0))

    // Live Team Totals for 2v2 / 2v2v2 Team Scoreboard
    const activeTeamIds: BattleTeamId[] = []
    for (const s of battleSeats) {
      if (s.team && !activeTeamIds.includes(s.team)) activeTeamIds.push(s.team)
    }
    const isTeamArena = activeTeamIds.length >= 2
    const teamStandings = activeTeamIds.map((tid) => {
      const members = battleSeats.filter((s) => s.team === tid)
      const total = round2(members.reduce((sum, m) => sum + m.totalValue, 0))
      const finalRound = round2(members.reduce((sum, m) => sum + (m.lastRoundValue ?? 0), 0))
      const effectiveScore = isTerminalActive ? finalRound : total
      return {
        teamId: tid,
        meta: BATTLE_TEAM_META[tid],
        members,
        total,
        finalRound,
        effectiveScore,
      }
    })
    const bestTeamScore = teamStandings.length
      ? isCrazyActive
        ? Math.min(...teamStandings.map((t) => t.effectiveScore))
        : Math.max(...teamStandings.map((t) => t.effectiveScore))
      : 0
    const alphaStanding = teamStandings.find((t) => t.teamId === 'A')
    const bravoStanding = teamStandings.find((t) => t.teamId === 'B')
    const alphaSharePct =
      alphaStanding && bravoStanding && alphaStanding.total + bravoStanding.total > 0
        ? Math.round((alphaStanding.total / (alphaStanding.total + bravoStanding.total)) * 100)
        : 50
    const progressPct =
      battleSeats.length > 0
        ? Math.min(100, Math.round((Math.max(1, battleRoundIndex) / totalRounds) * 100))
        : 0

    return (
      <div className="space-y-4">
        {replayOpen && battleResolution && !battleActive && (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/78 p-3 backdrop-blur-sm sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Battle Replay Theater"
            onClick={(event) => {
              if (event.target === event.currentTarget) setReplayOpen(false)
            }}
          >
            {(() => {
              const roundCount = Math.max(1, battleSeats[0]?.drops?.length || battleQueue.length)
              const safeRound = Math.min(roundCount - 1, Math.max(0, replayRound))
              const replayCase = battleQueue[Math.min(battleQueue.length - 1, safeRound)]
              const roundValues = battleSeats.map((s) => Number(s.drops?.[safeRound]?.value ?? 0))
              const roundMax = roundValues.length ? Math.max(...roundValues) : 0
              const roundAvg =
                roundValues.length > 0
                  ? roundValues.reduce((sum, v) => sum + v, 0) / roundValues.length
                  : 0
              const swings = battleSeats.map((s) => {
                const curr = Number(s.drops?.[safeRound]?.value ?? 0)
                const prev = safeRound > 0 ? Number(s.drops?.[safeRound - 1]?.value ?? 0) : roundAvg
                return round2(curr - prev)
              })
              const biggestSwingVal = swings.length ? Math.max(...swings) : 0

              return (
                <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-cyan-400/50 bg-[#0b1822] shadow-[0_24px_64px_rgba(0,0,0,0.75),0_0_32px_rgba(34,211,238,0.18)]">
                  {/* Theater Header */}
                  <div className="flex items-start justify-between gap-2 border-b border-white/10 bg-[#08131d] px-4 py-3.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Trophy className="h-4 w-4 text-amber-300" />
                        <h3 className="text-base font-black text-white">Battle Replay Theater</h3>
                        <span className="rounded-full border border-cyan-400/50 bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] font-black text-cyan-200 tabular-nums">
                          Round {safeRound + 1} / {roundCount}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {replayCase ? `${replayCase.name} · ` : ''}
                        Step through every round, inspect floats &amp; pattern seeds, and relive clutch swings.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplayOpen(false)}
                      aria-label="Close battle replay theater"
                      className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 transition hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Round Progress Strip & Pills */}
                  <div className="space-y-2 border-b border-white/10 bg-[#0d1c28] px-4 py-2.5">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/50">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-[#00e701] to-amber-300 transition-all duration-300"
                        style={{ width: `${Math.round(((safeRound + 1) / roundCount) * 100)}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {Array.from({ length: roundCount }, (_, index) => (
                        <button
                          type="button"
                          key={index}
                          onClick={() => {
                            setReplayPlaying(false)
                            setReplayRound(index)
                            playSound('click')
                          }}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-black transition ${
                            safeRound === index
                              ? 'bg-cyan-400 text-[#06131c] shadow-[0_0_12px_rgba(34,211,238,0.4)]'
                              : 'bg-white/8 text-slate-300 hover:bg-white/15 hover:text-white'
                          }`}
                        >
                          R{index + 1}
                          {index === roundCount - 1 ? ' ★' : ''}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Round Seat Pull Cards with Dramatic Badges + Float Spectrum Bar + Pattern Seed */}
                  <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
                    {battleSeats.map((seat, seatIdx) => {
                      const drop = seat.drops?.[safeRound]
                      if (!drop) return null
                      const value = Number(drop.value ?? 0)
                      const isMvp = value === roundMax && roundMax > 0
                      const isClutchFinal = safeRound === roundCount - 1 && (isMvp || battleResolution.winnerIds.includes(seat.id))
                      const swingDelta = swings[seatIdx] ?? 0
                      const isBiggestSwing =
                        biggestSwingVal > 0 &&
                        Math.abs(swingDelta - biggestSwingVal) < 0.01 &&
                        (safeRound > 0 || value > roundAvg * 1.15)
                      const flt = extractDropFloat(drop)
                      const wearShort = extractDropWearShort(drop)
                      const seed = extractDropPatternSeed(drop)
                      const sticker = isDropSticker(drop)
                      const phase = extractDropPhase(drop)
                      const statTrak = extractDropStatTrak(drop)
                      const patternTag =
                        typeof drop.meta?.patternTag === 'string' ? drop.meta.patternTag : undefined

                      return (
                        <div
                          key={seat.id}
                          className={`space-y-2 rounded-xl border p-3 transition ${
                            isMvp
                              ? 'border-amber-400/60 bg-gradient-to-r from-amber-500/12 via-[#10212e] to-[#0c1a25] shadow-[0_0_18px_rgba(251,191,36,0.16)]'
                              : 'border-white/10 bg-[#0d1c27]'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <SkinThumb
                              src={String(drop.meta?.image ?? '')}
                              alt={drop.label}
                              rarity={rarityName(drop.rarity)}
                              accentHex={extractDropColor(drop)}
                              size={54}
                            />
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-start justify-between gap-2">
                                <p className="truncate text-xs font-black text-white sm:text-sm">
                                  <span className="text-cyan-300">{seat.name}</span> · {extractDropName(drop)}
                                </p>
                                <span className="shrink-0 font-mono text-sm font-black text-[#00e701] tabular-nums">
                                  {formatCredits(value)}
                                </span>
                              </div>

                              {/* Dramatic Highlight Badges */}
                              <div className="flex flex-wrap items-center gap-1.5">
                                {isMvp && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/60 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-black text-amber-200">
                                    <Crown className="h-3 w-3" />
                                    MVP Pull
                                  </span>
                                )}
                                {isClutchFinal && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-fuchsia-400/60 bg-fuchsia-500/20 px-1.5 py-0.5 text-[10px] font-black text-fuchsia-200">
                                    <Flame className="h-3 w-3" />
                                    Clutch Final Round
                                  </span>
                                )}
                                {isBiggestSwing && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-cyan-400/60 bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-black text-cyan-200">
                                    <TrendingUp className="h-3 w-3" />
                                    Biggest Swing
                                  </span>
                                )}
                                <SkinBadges
                                  wearShort={wearShort}
                                  floatValue={!sticker ? flt : undefined}
                                  statTrak={statTrak}
                                  sticker={sticker}
                                  phase={phase}
                                  patternSeed={!sticker ? seed : undefined}
                                  patternTag={patternTag}
                                />
                              </div>

                              {!sticker && (
                                <div className="pt-1">
                                  <FloatBar floatValue={flt} compact showWearLabels />
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {/* Stepper Footer: Previous · Play-All / Pause · Next */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#08131d] px-4 py-3">
                    <span className="font-mono text-xs font-bold text-slate-300 tabular-nums">
                      Total Pot: <strong className="text-[#00e701]">{formatCredits(battleResolution.totalPot)}</strong>
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={safeRound <= 0}
                        onClick={() => {
                          setReplayPlaying(false)
                          setReplayRound((r) => Math.max(0, r - 1))
                          playSound('click')
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-bold text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        Previous
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          playSound('click')
                          if (replayPlaying) {
                            setReplayPlaying(false)
                          } else {
                            if (safeRound >= roundCount - 1) setReplayRound(0)
                            setReplayPlaying(true)
                          }
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-black transition ${
                          replayPlaying
                            ? 'bg-amber-400 text-[#161004]'
                            : 'bg-[#00e701] text-[#04180b]'
                        }`}
                      >
                        {replayPlaying ? (
                          <>
                            <Pause className="h-3.5 w-3.5 fill-current" />
                            Pause
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5 fill-current" />
                            Play-All
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={safeRound >= roundCount - 1}
                        onClick={() => {
                          setReplayPlaying(false)
                          setReplayRound((r) => Math.min(roundCount - 1, r + 1))
                          playSound('click')
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-cyan-400 px-3 py-1.5 text-xs font-black text-[#06131c] transition hover:brightness-110 disabled:opacity-40"
                      >
                        Next
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })()}
          </div>
        )}
        {/* Mobile Battle Layout: keep active multi-lane battle spinner stage on top (< md) */}
        <div className="flex flex-col gap-3 md:gap-4">
        <div
          className={`space-y-3 rounded-2xl border border-[#2f4553] bg-[#0e1d29] p-3 sm:p-4 ${
            battleSeats.length > 0 ? 'order-2 md:order-1' : 'order-1'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div>
              <h2 className="flex flex-wrap items-center gap-2 text-base font-black text-white">
                <Swords className="h-4 w-4 text-[#00e701]" />
                <span>Case Battles 2.0</span>
                <span className="rounded-md border border-cyan-400/50 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-cyan-200">
                  2v2 · Crazy · 10-Case
                </span>
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Stack up to {MAX_BATTLE_QUEUE} cases across all 5 CS2 categories, team up in 2v2
                Alpha vs Bravo, or flip Crazy Mode so the lowest pull wins the pot.
              </p>
            </div>

            {/* Quick Queue Presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={battleActive}
                onClick={() => applyBattlePreset('quick3')}
                className="rounded-lg border border-emerald-400/55 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-black text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
              >
                Quick 3-Case
              </button>
              <button
                type="button"
                disabled={battleActive}
                onClick={() => applyBattlePreset('highroller5')}
                className="rounded-lg border border-amber-400/55 bg-amber-500/15 px-2.5 py-1 text-[11px] font-black text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
              >
                High-Roller 5-Case
              </button>
              <button
                type="button"
                disabled={battleActive}
                onClick={() => applyBattlePreset('marathon10')}
                className="rounded-lg border border-cyan-400/55 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-black text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
              >
                10-Case Marathon
              </button>
              <button
                type="button"
                disabled={battleActive}
                onClick={() => applyBattlePreset('knife')}
                className="rounded-lg border border-slate-500/50 bg-white/5 px-2 py-1 text-[11px] font-bold text-slate-300 transition hover:border-amber-400/50 hover:text-amber-200 disabled:opacity-50"
              >
                Knife Duel
              </button>
              <button
                type="button"
                disabled={battleActive}
                onClick={() => applyBattlePreset('doppler')}
                className="rounded-lg border border-slate-500/50 bg-white/5 px-2 py-1 text-[11px] font-bold text-slate-300 transition hover:border-fuchsia-400/50 hover:text-fuchsia-200 disabled:opacity-50"
              >
                Doppler Terminal
              </button>
              <button
                type="button"
                disabled={battleActive}
                onClick={() => applyBattlePreset('souvenir')}
                className="rounded-lg border border-slate-500/50 bg-white/5 px-2 py-1 text-[11px] font-bold text-slate-300 transition hover:border-pink-400/50 hover:text-pink-200 disabled:opacity-50"
              >
                Jackpot Mix
              </button>
            </div>
          </div>

          {/* Format + Ruleset Selectors */}
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <p className="mb-1.5 text-[11px] font-black uppercase tracking-wider text-slate-400">
                Seat Format
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: '1v1', label: '1v1' },
                    { id: '1v1v1', label: '3-Way' },
                    { id: '1v1v1v1', label: '4-Way' },
                    { id: '2v2', label: '2v2 Team' },
                    { id: '2v2v2', label: '2v2v2' },
                    { id: 'group', label: 'Group / Share' },
                  ] as const
                ).map((fmt) => {
                  const isSelected = battleFormat === fmt.id
                  const is2v2 = fmt.id === '2v2'
                  return (
                    <button
                      key={fmt.id}
                      type="button"
                      disabled={battleActive}
                      onClick={() => {
                        setBattleFormat(fmt.id)
                        playSound('click')
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                        isSelected
                          ? is2v2
                            ? 'border-cyan-400 bg-gradient-to-r from-cyan-500/25 via-sky-500/20 to-amber-500/25 text-white shadow-[0_0_16px_rgba(34,211,238,0.25)]'
                            : 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                          : 'border-[#2f4553] bg-[#0a1620] text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {is2v2 && <Users className="h-3.5 w-3.5 text-cyan-300" />}
                      <span>{fmt.label}</span>
                    </button>
                  )
                })}
              </div>

              {battleFormat === '2v2' && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-[#091622] px-2.5 py-1.5 text-[11px]">
                  <span className="rounded border border-cyan-400/60 bg-cyan-500/20 px-1.5 py-0.5 font-black text-cyan-200">
                    Team Alpha (You + NovaAlly)
                  </span>
                  <span className="font-black text-slate-500">vs</span>
                  <span className="rounded border border-amber-400/60 bg-amber-500/20 px-1.5 py-0.5 font-black text-amber-200">
                    Team Bravo (ViperBot + ApexBot)
                  </span>
                  <span className="text-slate-400">· Winning team splits 50/50</span>
                </div>
              )}
            </div>

            <div>
              <p className="mb-1.5 text-[11px] font-black uppercase tracking-wider text-slate-400">
                Battle Modes & Ruleset
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={battleActive}
                  aria-pressed={isCrazyActive}
                  onClick={toggleBattleCrazyMode}
                  title="Crazy Mode: the seat (or team in 2v2) with the LOWEST total unboxed value wins the entire pot!"
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-black transition ${
                    isCrazyActive
                      ? 'border-fuchsia-400 bg-gradient-to-r from-violet-600/35 via-fuchsia-500/35 to-pink-500/25 text-fuchsia-100 shadow-[0_0_18px_rgba(217,70,239,0.34)]'
                      : 'border-[#2f4553] bg-[#0a1620] text-slate-300 hover:border-fuchsia-400/60 hover:text-fuchsia-200'
                  }`}
                >
                  <Zap className={`h-3.5 w-3.5 ${isCrazyActive ? 'text-fuchsia-300' : 'text-violet-400'}`} />
                  <span>Crazy Mode (Lowest Wins)</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${
                      isCrazyActive
                        ? 'bg-fuchsia-400 text-[#1b0520]'
                        : 'bg-white/10 text-slate-400'
                    }`}
                  >
                    {isCrazyActive ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={battleActive}
                  aria-pressed={isTerminalActive}
                  onClick={toggleBattleTerminalMode}
                  title="Terminal Mode: final case round alone decides the entire battle winner!"
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-black transition ${
                    isTerminalActive
                      ? 'border-amber-400 bg-amber-500/25 text-amber-100 shadow-[0_0_16px_rgba(245,158,11,0.28)]'
                      : 'border-[#2f4553] bg-[#0a1620] text-slate-300 hover:border-amber-400/60'
                  }`}
                >
                  <Flame className="h-3.5 w-3.5 text-amber-400" />
                  <span>Terminal</span>
                  <span
                    className={`rounded px-1 py-0.5 text-[9px] font-black uppercase ${
                      isTerminalActive
                        ? 'bg-amber-400 text-[#1b1102]'
                        : 'bg-white/10 text-slate-400'
                    }`}
                  >
                    {isTerminalActive ? 'ON' : 'OFF'}
                  </span>
                </button>

                {(
                  [
                    { id: 'standard', label: 'Standard', desc: 'Highest total wins' },
                    { id: 'jackpot', label: 'Jackpot Wheel', desc: 'Weighted ticket wheel' },
                  ] as const
                ).map((rule) => {
                  const isActive =
                    rule.id === 'standard'
                      ? battleRuleset === 'standard' && !isCrazyActive && !isTerminalActive
                      : battleRuleset === 'jackpot' && !isCrazyActive && !isTerminalActive
                  return (
                    <button
                      key={rule.id}
                      type="button"
                      disabled={battleActive}
                      title={rule.desc}
                      onClick={() => {
                        setBattleRuleset(rule.id)
                        setBattleCrazyMode(false)
                        setBattleTerminalMode(false)
                        playSound('click')
                      }}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                        isActive
                          ? rule.id === 'jackpot'
                            ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                            : 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                          : 'border-[#2f4553] bg-[#0a1620] text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {rule.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Multi-Case Battle Queue Builder (Up to 10 Cases) */}
          <div className="rounded-xl border border-[#2f4553]/80 bg-[#09151f] p-3">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-slate-200">
                  Battle Queue ({battleQueue.length}/{MAX_BATTLE_QUEUE})
                </span>
                <span className="rounded-md border border-[#00e701]/40 bg-[#00e701]/10 px-2 py-0.5 font-mono text-xs font-black text-[#00e701] tabular-nums">
                  Buy-In: {formatCredits(battleTotalEntry)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={battleActive}
                  onClick={() => setBattlePickerOpen((o) => !o)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/55 bg-sky-500/15 px-2.5 py-1 text-xs font-black text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {battlePickerOpen ? 'Hide Catalog' : '+ Add Case'}
                </button>
                {battleQueue.length > 0 && (
                  <button
                    type="button"
                    disabled={battleActive}
                    onClick={() => setBattleQueue([])}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#2f4553] px-2 py-1 text-xs font-bold text-slate-400 hover:text-rose-300 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  disabled={
                    battleActive ||
                    spinning ||
                    battleQueue.length === 0 ||
                    balance < battleTotalEntry
                  }
                  onClick={() => startBattleV2()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#00e701] px-4 py-1.5 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_20px_rgba(0,231,1,0.25)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Swords className="h-3.5 w-3.5" />
                  {battleActive
                    ? `ROUND ${battleRoundIndex} / ${battleQueue.length}`
                    : `Start Battle · ${formatCredits(battleTotalEntry)}`}
                </button>
              </div>
            </div>

            {/* 10-Case Capacity Meter */}
            <div className="mb-2.5 grid grid-cols-10 gap-1" aria-hidden="true">
              {Array.from({ length: MAX_BATTLE_QUEUE }, (_, slotIdx) => {
                const filled = slotIdx < battleQueue.length
                const isSpinningSlot = battleActive && battleRoundIndex === slotIdx + 1
                const isDoneSlot = battleActive && battleRoundIndex > slotIdx + 1
                return (
                  <div
                    key={slotIdx}
                    className={`h-1.5 rounded-full transition-all ${
                      isSpinningSlot
                        ? 'animate-pulse bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.85)]'
                        : isDoneSlot
                          ? 'bg-[#00e701]'
                          : filled
                            ? isCrazyActive
                              ? 'bg-fuchsia-400/80'
                              : 'bg-[#00e701]/75'
                            : 'bg-white/10'
                    }`}
                  />
                )
              })}
            </div>

            {battleQueue.length === 0 ? (
              <p className="py-3 text-center text-xs text-slate-500">
                Add 1 to {MAX_BATTLE_QUEUE} cases using the +1 / -1 pills below (or pick Quick 3-Case / High-Roller 5-Case / 10-Case Marathon) to launch a battle.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {battleQueue.map((c, idx) => {
                  const isCurrent = battleActive && battleRoundIndex === idx + 1
                  const isDone = battleActive && battleRoundIndex > idx + 1
                  const cCat = inferContainerCategory(c)
                  return (
                    <div
                      key={`${c.id}-${idx}`}
                      className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs ${
                        isCurrent
                          ? 'border-[#00e701] bg-[#00e701]/15 ring-1 ring-[#00e701]/40'
                          : isDone
                            ? 'border-slate-700 bg-slate-900/60 opacity-60'
                            : 'border-[#2f4553] bg-[#10212e]'
                      }`}
                    >
                      <span className="font-mono text-[10px] font-black text-slate-400">
                        #{idx + 1}
                      </span>
                      <SkinThumb
                        src={c.image}
                        alt={c.name}
                        rarity={cCat === 'custom' ? 'legendary' : 'rare'}
                        accentHex={CATEGORY_META[cCat].accent}
                        size={26}
                      />
                      <div className="max-w-[116px]">
                        <p className="truncate font-bold text-white">{c.name}</p>
                        <p className="font-mono text-[10px] text-[#00e701]">
                          {formatCredits(c.openPriceGc)}
                        </p>
                      </div>
                      {!battleActive && (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={battleQueue.length >= MAX_BATTLE_QUEUE}
                            aria-label={`Add another ${c.name}`}
                            onClick={() => addCaseToBattleQueue(c)}
                            className="rounded border border-emerald-400/40 bg-emerald-500/15 px-1 py-0.5 font-mono text-[10px] font-black text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-35"
                          >
                            +1
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${c.name} from queue`}
                            onClick={() => removeCaseFromBattleQueue(idx)}
                            className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-rose-300"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* Collapsible 5-Category Multi-Case Builder Catalog with +1 / -1 Pills */}
            {battlePickerOpen && !battleActive && (
              <div className="mt-3 space-y-2.5 border-t border-[#2f4553]/70 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1 rounded-lg border border-[#2f4553] bg-[#0c1a25] p-1">
                    {VALID_CATS.map((cat) => {
                      const meta = CATEGORY_META[cat]
                      const active = battlePickerCat === cat
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setBattlePickerCat(cat)}
                          className={`rounded-md px-2 py-1 text-[11px] font-bold transition ${
                            active ? 'bg-[#00e701] text-[#05180c]' : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {meta.shortLabel} ({containersBundle[cat].length})
                        </button>
                      )
                    })}
                  </div>

                  <input
                    type="text"
                    value={battlePickerSearch}
                    onChange={(e) => setBattlePickerSearch(e.target.value)}
                    placeholder="Search cases to add…"
                    className="w-full rounded-lg border border-[#2f4553] bg-[#0c1a25] px-2.5 py-1 text-xs text-white placeholder-slate-500 focus:border-[#00e701] focus:outline-none sm:w-48"
                  />
                </div>

                <div className="grid max-h-52 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                  {pickerFiltered.map((c) => {
                    const queuedCount = battleQueueCountById.get(c.id) ?? 0
                    const canAdd = battleQueue.length < MAX_BATTLE_QUEUE
                    return (
                      <div
                        key={c.id}
                        className={`flex items-center gap-2 rounded-lg border p-2 transition ${
                          queuedCount > 0
                            ? 'border-[#00e701]/60 bg-[#00e701]/8'
                            : 'border-[#2f4553] bg-[#10212e] hover:border-slate-500'
                        }`}
                      >
                        <SkinThumb
                          src={c.image}
                          alt={c.name}
                          rarity={battlePickerCat === 'custom' ? 'legendary' : 'rare'}
                          accentHex={CATEGORY_META[battlePickerCat].accent}
                          size={36}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-[11px] font-bold text-white">{c.name}</p>
                            {queuedCount > 0 && (
                              <span className="shrink-0 rounded bg-[#00e701]/20 px-1 py-0.5 font-mono text-[9px] font-black text-[#00e701] tabular-nums">
                                ×{queuedCount}
                              </span>
                            )}
                          </div>
                          <p className="font-mono text-[10px] font-black text-[#00e701] tabular-nums">
                            {formatCredits(c.openPriceGc)}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={queuedCount === 0}
                            aria-label={`Remove one ${c.name}`}
                            onClick={() => removeOneCaseByIdFromQueue(c.id)}
                            className="inline-flex h-7 items-center justify-center rounded-md border border-rose-400/45 bg-rose-500/15 px-2 font-mono text-[11px] font-black text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            -1
                          </button>
                          <button
                            type="button"
                            disabled={!canAdd}
                            aria-label={`Add one ${c.name}`}
                            onClick={() => addCaseToBattleQueue(c)}
                            className="inline-flex h-7 items-center justify-center rounded-md border border-emerald-400/55 bg-emerald-500/20 px-2 font-mono text-[11px] font-black text-emerald-200 transition hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            +1
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Dramatic TERMINAL FINAL ROUND Banner */}
        <AnimatePresence>
          {isTerminalFinalRound && (
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-amber-400 bg-gradient-to-r from-amber-500/25 via-rose-500/25 to-amber-500/25 px-4 py-3 shadow-[0_0_28px_rgba(245,158,11,0.3)]"
            >
              <div className="flex items-center gap-2.5">
                <Flame className="h-5 w-5 shrink-0 animate-pulse text-amber-300" />
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-amber-200">
                    TERMINAL FINAL ROUND
                  </p>
                  <p className="text-xs text-amber-100/90">
                    ONLY this final pull decides who claims the entire accumulated pot!
                  </p>
                </div>
              </div>
              <span className="font-mono text-sm font-black text-amber-300 tabular-nums">
                Pot: {formatCredits(runningPot)}
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Active Battle Arena / Synchronized Multi-Lane Reels (order-1 on < md so spinner stays on top!) */}
        {battleSeats.length > 0 && (
          <div className="order-1 space-y-3 md:order-2">
            {/* Arena Header: Live ROUND X / N Progress Tracker + Crazy Mode Banner + Pot */}
            <div
              className={`space-y-2.5 rounded-xl border px-3.5 py-3 text-xs sm:px-4 ${
                isCrazyActive
                  ? 'border-fuchsia-400/70 bg-[radial-gradient(ellipse_at_top_right,rgba(217,70,239,0.2),transparent_60%),#0c1824] shadow-[0_0_24px_rgba(217,70,239,0.18)]'
                  : 'border-[#2f4553] bg-[#0c1a25]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-[#00e701]/50 bg-[#00e701]/15 px-2.5 py-1 font-mono text-xs font-black tracking-wider text-[#00e701] tabular-nums">
                    ROUND {activeRoundNum} / {totalRounds}
                  </span>
                  {currentRoundCase && (
                    <span className="truncate font-bold text-white">{currentRoundCase.name}</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isCrazyActive ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-400/80 bg-gradient-to-r from-violet-600/40 via-fuchsia-500/40 to-pink-500/30 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-fuchsia-100 shadow-[0_0_16px_rgba(217,70,239,0.35)]">
                      <Zap className="h-3 w-3 text-fuchsia-200" />
                      CRAZY MODE · LOWEST TOTAL WINS
                    </span>
                  ) : (
                    !battleActive && (
                      <button
                        type="button"
                        onClick={toggleBattleCrazyMode}
                        className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/45 bg-fuchsia-500/10 px-2 py-0.5 text-[10px] font-bold text-fuchsia-200 transition hover:bg-fuchsia-500/20"
                      >
                        <Zap className="h-3 w-3" />
                        Crazy Mode (Lowest Wins)
                      </button>
                    )
                  )}

                  {isTerminalActive && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/70 bg-amber-500/25 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-200">
                      <Flame className="h-3 w-3" />
                      TERMINAL
                    </span>
                  )}

                  <span className="font-mono text-sm font-black text-[#00e701] tabular-nums">
                    Pot: {formatCredits(runningPot)}
                  </span>
                </div>
              </div>

              {/* Live Sequential Case Round Progress Bar */}
              <div className="space-y-1.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/45">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      isCrazyActive
                        ? 'bg-gradient-to-r from-violet-500 via-fuchsia-400 to-pink-400'
                        : 'bg-gradient-to-r from-[#00e701] via-emerald-400 to-cyan-400'
                    }`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                {battleQueue.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1">
                    {battleQueue.map((qCase, idx) => {
                      const roundNum = idx + 1
                      const completed = !battleActive
                        ? true
                        : roundNum < activeRoundNum
                      const activeNow = battleActive && roundNum === activeRoundNum
                      return (
                        <span
                          key={`tracker-${qCase.id}-${idx}`}
                          title={`Round ${roundNum}: ${qCase.name}`}
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold transition ${
                            activeNow
                              ? 'border border-cyan-400/70 bg-cyan-500/20 text-cyan-200'
                              : completed
                                ? 'border border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                                : 'border border-white/10 bg-white/5 text-slate-500'
                          }`}
                        >
                          {completed && <Check className="h-2.5 w-2.5" />}
                          <span>R{roundNum}</span>
                        </span>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Live Team Alpha (Cyan) vs Team Bravo (Amber) Combined Scoreboard */}
            {isTeamArena && (
              <div className="space-y-2.5 rounded-xl border border-[#2f4553] bg-[linear-gradient(90deg,rgba(34,211,238,0.12)_0%,rgba(12,26,37,0.95)_50%,rgba(245,158,11,0.12)_100%)] p-3.5">
                <div
                  className={`grid gap-2.5 ${
                    teamStandings.length === 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2'
                  }`}
                >
                  {teamStandings.map((team) => {
                    const isTeamWinner =
                      battleResolution?.winningTeamV2 === team.teamId ||
                      (battleResolution?.winningTeamV2 === 'tie' && !battleActive)
                    const isLeading =
                      runningPot > 0 && Math.abs(team.effectiveScore - bestTeamScore) < 0.005
                    const memberNames = team.members.map((m) => m.name).join(' + ')
                    return (
                      <div
                        key={team.teamId}
                        className={`flex items-center justify-between gap-2 rounded-xl border p-3 transition ${
                          isTeamWinner
                            ? 'border-[#00e701] bg-[#00e701]/12 shadow-[0_0_20px_rgba(0,231,1,0.18)]'
                            : team.meta.cardBorder
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${team.meta.badgeClasses}`}
                            >
                              <Users className="h-3 w-3" />
                              {team.meta.name}
                            </span>
                            {isLeading && (
                              <span
                                className={`rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${
                                  isCrazyActive
                                    ? 'bg-fuchsia-500/30 text-fuchsia-200'
                                    : 'bg-[#00e701]/20 text-[#00e701]'
                                }`}
                              >
                                {isCrazyActive ? 'CRAZY LEAD' : 'LEADING'}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 truncate text-[11px] font-semibold text-slate-300">
                            {memberNames}
                          </p>
                        </div>

                        <div className="shrink-0 text-right">
                          <p className={`font-mono text-base font-black tabular-nums ${team.meta.scoreText}`}>
                            {formatCredits(team.total)}
                          </p>
                          <p className="text-[10px] text-slate-400">
                            {isTerminalActive
                              ? `Final: ${formatCredits(team.finalRound)}`
                              : 'Combined GC'}
                          </p>
                        </div>
                      </div>
                    )
                  })}
                </div>

                {teamStandings.length === 2 && (
                  <div className="space-y-1">
                    <div className="flex h-2 w-full overflow-hidden rounded-full bg-black/50 ring-1 ring-white/10">
                      <div
                        className="h-full bg-gradient-to-r from-cyan-500 to-cyan-300 transition-all duration-300"
                        style={{ width: `${alphaSharePct}%` }}
                      />
                      <div
                        className="h-full bg-gradient-to-r from-amber-400 to-amber-500 transition-all duration-300"
                        style={{ width: `${100 - alphaSharePct}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-bold">
                      <span className="text-cyan-300">Team Alpha · {alphaSharePct}%</span>
                      <span className="font-mono text-slate-300 tabular-nums">
                        50% Winner Split: {formatCredits(round2(runningPot / 2))} each
                      </span>
                      <span className="text-amber-300">Team Bravo · {100 - alphaSharePct}%</span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {battleJackpotPhase && (
              <JackpotWheelVisual
                slices={battleJackpotPhase.slices}
                rollPct={battleJackpotPhase.rollPct}
                spinning={battleJackpotPhase.spinning}
              />
            )}

            <div
              className={`grid gap-3 ${
                battleSeats.length === 2
                  ? 'grid-cols-1 md:grid-cols-2'
                  : battleSeats.length === 3
                    ? 'grid-cols-1 md:grid-cols-3'
                    : battleSeats.length === 6
                      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                      : 'grid-cols-1 sm:grid-cols-2'
              }`}
            >
              {battleSeats.map((seat, seatIdx) => {
                const isWinner = battleResolution?.winnerIds.includes(seat.id) ?? false
                const laneData = battleLaneReels[seatIdx]
                const teamInfo = seat.team ? BATTLE_TEAM_META[seat.team] : null
                return (
                  <div
                    key={seat.id}
                    className={`flex flex-col gap-2.5 rounded-xl border p-3 transition ${
                      isWinner
                        ? 'border-[#00e701] bg-[#00e701]/10 shadow-[0_0_24px_rgba(0,231,1,0.18)]'
                        : teamInfo
                          ? teamInfo.cardBorder
                          : seat.isHuman
                            ? 'border-sky-400/50 bg-[#10212e]'
                            : 'border-[#2f4553] bg-[#0c1a25]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-black ${
                            seat.isHuman
                              ? 'bg-[#00e701]/20 text-[#00e701]'
                              : seat.team === 'A'
                                ? 'bg-cyan-500/20 text-cyan-200'
                                : 'bg-white/10 text-slate-200'
                          }`}
                        >
                          {seat.name}
                        </span>
                        {teamInfo && (
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-black ${teamInfo.badgeClasses}`}
                          >
                            {teamInfo.name}
                            {!seat.isHuman && seat.team === 'A' ? ' · Ally' : ''}
                          </span>
                        )}
                        {isWinner && (
                          <span className="inline-flex items-center gap-1 rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-black text-amber-300">
                            <Crown className="h-3 w-3" />
                            WINNER
                          </span>
                        )}
                      </div>
                      <div className="text-right">
                        <p
                          className={`font-mono text-sm font-black tabular-nums ${
                            teamInfo ? teamInfo.scoreText : 'text-[#00e701]'
                          }`}
                        >
                          {formatCredits(seat.totalValue)}
                        </p>
                        {isTerminalActive && typeof seat.lastRoundValue === 'number' && (
                          <p className="font-mono text-[10px] text-amber-300 tabular-nums">
                            Final: {formatCredits(seat.lastRoundValue)}
                          </p>
                        )}
                      </div>
                    </div>

                    {laneData && (
                      <PixiCaseReel
                        key={`battle-lane-${seat.id}-${battleSpinKey}`}
                        items={laneData.items}
                        spinning={battleActive && !battleJackpotPhase}
                        selectedIndex={laneData.index}
                        durationMs={quick ? 460 : 1850}
                        compact
                        seatLabel={seat.name}
                      />
                    )}

                    {(seat.drops?.length ?? 0) > 0 && (
                      <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                        {(seat.drops ?? []).map((d) => {
                          const rk = rarityName(d.rarity)
                          const wearShort = extractDropWearShort(d)
                          const phase = extractDropPhase(d)
                          const st = extractDropStatTrak(d)
                          const sticker = isDropSticker(d)
                          const flt = extractDropFloat(d)
                          const seed = extractDropPatternSeed(d)
                          const patternTag =
                            typeof d.meta?.patternTag === 'string' ? d.meta.patternTag : undefined
                          return (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => setInspectedDrop(d)}
                              className="flex w-full items-center gap-2 rounded-lg border border-white/10 bg-[#08131c] p-1.5 text-left text-[11px] transition hover:border-sky-400/50"
                            >
                              <SkinThumb
                                src={String(d.meta?.image ?? '')}
                                alt={d.label}
                                rarity={rk}
                                accentHex={extractDropColor(d)}
                                size={34}
                              />
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-bold text-white">
                                  {extractDropName(d)}
                                </p>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                  <SkinBadges
                                    wearShort={wearShort}
                                    floatValue={!sticker ? flt : undefined}
                                    statTrak={st}
                                    sticker={sticker}
                                    phase={phase}
                                    patternSeed={!sticker ? seed : undefined}
                                    patternTag={patternTag}
                                  />
                                </div>
                                {!sticker && (
                                  <div className="mt-1">
                                    <FloatBar floatValue={flt} compact />
                                  </div>
                                )}
                              </div>
                              <span className="shrink-0 font-mono font-black text-[#00e701] tabular-nums">
                                {formatCredits(Number(d.value ?? 0))}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {battleResolution && !battleActive && (
              <div
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${
                  battleResolution.crazyMode
                    ? battleResolution.humanWon
                      ? 'border-fuchsia-400 bg-gradient-to-r from-violet-600/20 via-fuchsia-500/15 to-[#00e701]/15 shadow-[0_0_24px_rgba(217,70,239,0.22)]'
                      : 'border-fuchsia-500/55 bg-gradient-to-r from-violet-900/25 via-fuchsia-900/20 to-rose-900/20'
                    : battleResolution.humanWon
                      ? 'border-[#00e701] bg-[#00e701]/12'
                      : 'border-rose-500/45 bg-rose-500/10'
                }`}
              >
                <div className="space-y-1.5">
                  {battleResolution.crazyMode && (
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-fuchsia-400/80 bg-gradient-to-r from-violet-600/40 via-fuchsia-500/40 to-pink-500/30 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-fuchsia-100">
                      <Zap className="h-3 w-3 text-fuchsia-200" />
                      CRAZY MODE · LOWEST TOTAL WINS
                    </span>
                  )}

                  <p className="text-sm font-black text-white">
                    {battleResolution.isGroupSplit
                      ? `Group Split Complete! Everyone receives ${formatCredits(battleResolution.payoutPerWinner)}`
                      : battleResolution.format === '2v2'
                        ? battleResolution.winningTeamV2 === 'A'
                          ? `Team Alpha Victory! 4-Seat Pot (${formatCredits(battleResolution.totalPot)}) split 50/50 — ${formatCredits(battleResolution.humanPayout)} credited to your balance`
                          : battleResolution.winningTeamV2 === 'tie'
                            ? `Team Tie! Pot split evenly — ${formatCredits(battleResolution.humanPayout)} credited to your balance`
                            : `Team Bravo Wins · Combined 4-Seat Pot of ${formatCredits(battleResolution.totalPot)} claimed by Team Bravo`
                        : battleResolution.humanWon
                          ? battleResolution.winnerIds.length === 1
                            ? `Victory! ${battleResolution.potDrops.length} Battle Items added to your CS2 Inventory (${formatCredits(battleResolution.totalPot)})`
                            : `Team / Split Victory! ${formatCredits(battleResolution.humanPayout)} credited to Balance`
                          : `Battle Lost · Pot of ${formatCredits(battleResolution.totalPot)} claimed by opponent`}
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
                    <span>Format: {battleResolution.format.toUpperCase()}</span>
                    <span>·</span>
                    <span>
                      Rounds: {totalRounds}/{totalRounds}
                    </span>
                    {alphaStanding && bravoStanding && battleResolution.format === '2v2' && (
                      <>
                        <span>·</span>
                        <span className="font-mono font-bold text-cyan-300">
                          Alpha {formatCredits(alphaStanding.total)}
                        </span>
                        <span className="text-slate-500">vs</span>
                        <span className="font-mono font-bold text-amber-300">
                          Bravo {formatCredits(bravoStanding.total)}
                        </span>
                      </>
                    )}
                    {battleResolution.ruleset === 'terminal' && (
                      <span className="rounded bg-amber-500/25 px-1.5 py-0.5 text-[10px] font-black uppercase text-amber-200">
                        TERMINAL · Final Case Decided
                      </span>
                    )}
                    <span>· Total Pot: {formatCredits(battleResolution.totalPot)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setReplayRound(0)
                      setReplayOpen(true)
                      playSound('click')
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/55 bg-cyan-500/15 px-3 py-1.5 text-xs font-black text-cyan-200 transition hover:bg-cyan-500/25"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Replay Theater
                  </button>
                  {battleResolution.humanWon &&
                    !battleResolution.isGroupSplit &&
                    battleResolution.winnerIds.length === 1 &&
                    !battlePotSold && (
                      <button
                        type="button"
                        onClick={sellWonBattlePot}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs font-black text-amber-300 hover:bg-amber-500/25"
                      >
                        <Coins className="h-3.5 w-3.5" />
                        Sell Won Pot ({formatCredits(battleResolution.totalPot)})
                      </button>
                    )}
                  <button
                    type="button"
                    disabled={balance < battleTotalEntry}
                    onClick={() => startBattleV2()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#00e701] px-3.5 py-1.5 text-xs font-black text-[#04180b] hover:brightness-110 disabled:opacity-50"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    Rematch
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Sticky Bottom Mobile Battle Thumb Bar (< md): Quick Format + Start Battle CTA */}
        <div
          data-mobile-thumb-bar="cases-battle"
          className="order-3 sticky bottom-0 z-30 -mx-1 flex flex-col gap-2 rounded-2xl border border-[#2f4553]/90 bg-[#09151f]/96 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
        >
          <div className="flex items-center justify-between gap-1.5">
            <div
              className="grid flex-1 grid-cols-4 gap-1 rounded-xl border border-[#2f4553] bg-[#0e1d29] p-1"
              role="group"
              aria-label="Mobile quick battle format"
            >
              {(
                [
                  { id: '1v1', label: '1v1' },
                  { id: '1v1v1', label: '3W' },
                  { id: '1v1v1v1', label: '4W' },
                  { id: '2v2', label: '2v2' },
                ] as const
              ).map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  disabled={battleActive}
                  onClick={() => {
                    setBattleFormat(fmt.id)
                    playSound('click')
                    triggerHaptic('tap')
                  }}
                  className={`min-h-[32px] rounded-lg px-1.5 text-[11px] font-black transition ${
                    battleFormat === fmt.id
                      ? 'bg-[#00e701] text-[#04180b]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {fmt.label}
                </button>
              ))}
            </div>
            <span className="shrink-0 rounded-lg border border-[#2f4553] bg-[#0e1d29] px-2 py-1.5 font-mono text-[10px] font-black text-cyan-200 tabular-nums">
              {battleQueue.length}/{MAX_BATTLE_QUEUE}Q
            </span>
          </div>

          <button
            type="button"
            disabled={
              battleActive ||
              spinning ||
              battleQueue.length === 0 ||
              balance < battleTotalEntry
            }
            onClick={() => startBattleV2()}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#00e701] px-4 py-2 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_20px_rgba(0,231,1,0.3)] transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Swords className="h-4 w-4 shrink-0" />
            <span className="truncate">
              {battleActive
                ? `ROUND ${battleRoundIndex} / ${battleQueue.length}`
                : `Start Battle · ${formatCredits(battleTotalEntry)}`}
            </span>
          </button>
        </div>
        </div>
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // Render Tab 3: Authentic CS2 Trade-Up Simulator (10-Skin + 5-Covert Rare)
  // -------------------------------------------------------------------------

  const renderTradeUpTab = () => {
    const slotCount = tradeRequiredCount
    return (
      <div className="space-y-4">
        <div className="space-y-4 rounded-2xl border border-[#2f4553] bg-[#0e1d29] p-4">
          {/* Header + Mode Selector */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-black text-white">
                <Repeat className="h-4 w-4 text-fuchsia-400" />
                CS2 Trade-Up Contract
              </h2>
              <p className="text-xs text-slate-400">
                Collection-weighted odds & exact CS2 float scaling across 10-Skin Standard and
                5-Covert Rare Contracts.
              </p>
            </div>

            <div className="inline-flex rounded-xl border border-[#2f4553] bg-[#09151f] p-1">
              <button
                type="button"
                disabled={tradeForging}
                onClick={() => {
                  setTradeMode('standard10')
                  setTradeSelectedIds([])
                  setTradeReveal(null)
                  playSound('click')
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-black transition ${
                  tradeMode === 'standard10'
                    ? 'bg-fuchsia-500 text-white shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                10-Skin Standard
              </button>
              <button
                type="button"
                disabled={tradeForging}
                onClick={() => {
                  setTradeMode('covert5')
                  setTradeSelectedIds([])
                  setTradeReveal(null)
                  playSound('click')
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-black transition ${
                  tradeMode === 'covert5'
                    ? 'bg-amber-400 text-[#120d02] shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                5-Covert Knife/Glove ★
              </button>
            </div>
          </div>

          {/* Action Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {tradeMode === 'standard10' ? (
                TRADE_RARITY_PILLS.map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setTradeRarityFilter(pill.id)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                      tradeRarityFilter === pill.id
                        ? 'border-fuchsia-400 bg-fuchsia-500/20 text-white'
                        : 'border-[#2f4553] bg-[#09151f] text-slate-400 hover:text-white'
                    }`}
                  >
                    <span
                      className="mr-1.5 inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: pill.color }}
                    />
                    {pill.label}
                  </button>
                ))
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-200">
                  <Crown className="h-3.5 w-3.5" />
                  Select 5 Covert Skins → ★ Rare Knife / Gloves
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={tradeForging || tradeEligibleInventory.length === 0}
                onClick={autoFillTradeUp}
                className="rounded-lg border border-sky-400/50 bg-sky-500/15 px-3 py-1.5 text-xs font-black text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-40"
              >
                Auto-Fill ({slotCount})
              </button>
              {tradeSelectedIds.length > 0 && (
                <button
                  type="button"
                  disabled={tradeForging}
                  onClick={() => {
                    setTradeSelectedIds([])
                    setTradeReveal(null)
                  }}
                  className="rounded-lg border border-[#2f4553] bg-[#0b1822] px-2.5 py-1.5 text-xs font-bold text-slate-300 hover:text-rose-300"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                disabled={tradeForging || !tradePreview.valid}
                onClick={forgeTradeUpContract}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#00e701] px-4 py-1.5 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_20px_rgba(0,231,1,0.28)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {tradeForging ? 'Forging…' : 'Forge Contract'}
              </button>
            </div>
          </div>

          {/* 10 or 5 Visual Input Slots */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {Array.from({ length: slotCount }, (_, idx) => {
              const drop = selectedTradeDrops[idx]
              return (
                <button
                  key={idx}
                  type="button"
                  disabled={!drop || tradeForging}
                  onClick={() => drop && toggleTradeSelect(drop)}
                  className={`flex min-h-[108px] flex-col items-center justify-center gap-1 rounded-xl border p-2 text-center transition ${
                    drop
                      ? 'cursor-pointer border-fuchsia-400/60 bg-fuchsia-500/10 hover:border-rose-400'
                      : 'cursor-default border-dashed border-[#2f4553] bg-[#09151f]'
                  }`}
                >
                  {drop ? (
                    <>
                      <SkinThumb
                        src={String(drop.meta?.image ?? '')}
                        alt={drop.label}
                        rarity={rarityName(drop.rarity)}
                        accentHex={extractDropColor(drop)}
                        size={42}
                      />
                      <p className="w-full truncate text-[10px] font-bold text-white">
                        {extractDropName(drop)}
                      </p>
                      <span className="font-mono text-[9px] text-slate-400">
                        {extractDropWearShort(drop)} · {extractDropFloat(drop).toFixed(4)}
                      </span>
                      <span className="font-mono text-[10px] font-black text-[#00e701]">
                        {formatCredits(Number(drop.value ?? 0))}
                      </span>
                    </>
                  ) : (
                    <span className="text-[11px] font-bold text-slate-500">Slot #{idx + 1}</span>
                  )}
                </button>
              )
            })}
          </div>

          {/* Live Contract Odds & EV Preview Panel */}
          <div className="space-y-3 rounded-xl border border-fuchsia-400/35 bg-[#09151f] p-3.5">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-lg border border-white/5 bg-[#0e1d29] p-2.5">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">Slots</p>
                <p className="font-mono text-sm font-black text-white tabular-nums">
                  {selectedTradeDrops.length} / {slotCount}
                </p>
              </div>
              <div className="rounded-lg border border-white/5 bg-[#0e1d29] p-2.5">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">Total Input</p>
                <p className="font-mono text-sm font-black text-white tabular-nums">
                  {formatCredits(tradePreview.inputTotalGc)}
                </p>
              </div>
              <div className="rounded-lg border border-white/5 bg-[#0e1d29] p-2.5">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">Avg Float</p>
                <p className="font-mono text-sm font-black text-sky-300 tabular-nums">
                  {tradePreview.avgInputFloat.toFixed(4)}
                </p>
              </div>
              <div className="rounded-lg border border-white/5 bg-[#0e1d29] p-2.5">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">Expected EV</p>
                <p className="font-mono text-sm font-black text-[#00e701] tabular-nums">
                  {formatCredits(tradePreview.evGc)}
                </p>
              </div>
              <div className="rounded-lg border border-white/5 bg-[#0e1d29] p-2.5">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">Contract ROI</p>
                <p
                  className={`font-mono text-sm font-black tabular-nums ${
                    tradePreview.roiPct >= 100 ? 'text-[#00e701]' : 'text-amber-300'
                  }`}
                >
                  {tradePreview.roiPct.toFixed(1)}%
                </p>
              </div>
              <div className="rounded-lg border border-white/5 bg-[#0e1d29] p-2.5">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">Profit Chance</p>
                <p className="font-mono text-sm font-black text-fuchsia-300 tabular-nums">
                  {tradePreview.profitChancePct.toFixed(1)}%
                </p>
              </div>
            </div>

            {tradePreview.valid && tradePreview.outcomes.length > 0 ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-black uppercase tracking-wider text-slate-300">
                    Possible Outcomes ({tradePreview.outcomes.length})
                  </span>
                  <span className="rounded bg-fuchsia-500/20 px-2 py-0.5 text-[10px] font-black uppercase text-fuchsia-200">
                    {tradePreview.inputRarity} → {tradePreview.outputRarity}
                  </span>
                </div>

                <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-4">
                  {tradePreview.outcomes.map((o) => (
                    <div
                      key={`${o.item.id}-${o.containerId}`}
                      className="flex flex-col justify-between gap-1.5 rounded-lg border border-white/10 bg-[#10212e] p-2.5"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] font-black text-sky-300 tabular-nums">
                          {o.probabilityPct.toFixed(2)}%
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${
                            o.isProfit
                              ? 'bg-[#00e701]/20 text-[#00e701]'
                              : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {o.isProfit ? 'Profit' : 'Loss'}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <SkinThumb
                          src={o.item.image}
                          alt={o.item.name}
                          rarity={rarityName(o.item.rarity)}
                          accentHex={o.item.color}
                          size={44}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[11px] font-extrabold text-white">
                            {o.item.name}
                          </p>
                          <p className="truncate text-[9px] text-slate-400">{o.containerName}</p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-white/10 pt-1.5">
                        <div className="flex items-center gap-1">
                          <SkinBadges wearShort={o.wearShort} statTrak={o.statTrak} />
                          <span className="font-mono text-[9px] text-slate-400 tabular-nums">
                            {o.outputFloat.toFixed(4)}
                          </span>
                        </div>
                        <span className="font-mono text-xs font-black text-[#00e701] tabular-nums">
                          {formatCredits(o.valueGc)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs font-semibold text-amber-200/90">
                {tradePreview.reason ??
                  `Select ${slotCount} matching-rarity unlocked skins from your CS2 Inventory below.`}
              </p>
            )}
          </div>

          {/* Forged Contract Reveal Card (Click-to-Inspect) */}
          {tradeReveal && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#00e701] bg-[#00e701]/12 p-4">
              <button
                type="button"
                onClick={() => setInspectedDrop(tradeReveal.drop)}
                className="flex items-center gap-3 text-left transition hover:opacity-90"
              >
                <SkinThumb
                  src={tradeReveal.rolled.image}
                  alt={tradeReveal.rolled.name}
                  rarity={rarityName(tradeReveal.rolled.rarity)}
                  accentHex={tradeReveal.rolled.color}
                  size={66}
                />
                <div className="space-y-1">
                  <p className="text-[10px] font-black uppercase tracking-wider text-[#00e701]">
                    Contract Forged! (Click to Inspect)
                  </p>
                  <p className="text-sm font-black text-white">{tradeReveal.drop.label}</p>
                  <SkinBadges
                    wearShort={tradeReveal.rolled.wearShort}
                    statTrak={tradeReveal.rolled.statTrak}
                    phase={tradeReveal.rolled.phase}
                    patternSeed={tradeReveal.rolled.patternSeed}
                    patternTag={tradeReveal.rolled.patternTag}
                  />
                  <p className="font-mono text-xs text-slate-300">
                    Float {tradeReveal.rolled.floatValue.toFixed(6)} ·{' '}
                    <strong className="text-[#00e701]">
                      {formatCredits(tradeReveal.rolled.valueGc)}
                    </strong>
                  </p>
                </div>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setInspectedDrop(tradeReveal.drop)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-500/20 px-3 py-1.5 text-xs font-bold text-sky-100"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Inspect
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sellDropById(tradeReveal.drop)
                    setTradeReveal(null)
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-200"
                >
                  <Coins className="h-3.5 w-3.5" />
                  Sell for GC
                </button>
                <button
                  type="button"
                  onClick={() =>
                    navigate('/upgrader', { state: { selectedDropId: tradeReveal.drop.id } })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/50 bg-fuchsia-500/20 px-3 py-1.5 text-xs font-bold text-fuchsia-100"
                >
                  Upgrade
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Eligible Inventory Skin Picker */}
        <div className="rounded-xl border border-[#2f4553] bg-[#0b1822] p-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-black uppercase tracking-wider text-slate-300">
              Eligible Inventory Skins ({tradeEligibleInventory.length})
            </p>
            <Link
              to="/inventory"
              className="text-xs font-bold text-sky-400 hover:underline"
            >
              Manage Locks in CS2 Inventory →
            </Link>
          </div>

          {tradeEligibleInventory.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              {tradeMode === 'covert5'
                ? 'No Covert skins in your Inventory yet. Unbox Weapon Cases or Collections to collect 5 Coverts!'
                : 'No eligible skins matching this filter. Unbox containers to build your Trade-Up stash!'}
            </p>
          ) : (
            <div className="grid max-h-72 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-4">
              {tradeEligibleInventory.map((drop) => {
                const selected = tradeSelectedIds.includes(drop.id)
                const locked = Boolean(drop.meta?.locked)
                const st = extractDropStatTrak(drop)
                return (
                  <button
                    key={drop.id}
                    type="button"
                    disabled={locked}
                    onClick={() => toggleTradeSelect(drop)}
                    className={`flex items-center gap-2 rounded-lg border p-2 text-left transition ${
                      locked
                        ? 'cursor-not-allowed border-slate-700/70 bg-slate-900/50 opacity-50'
                        : selected
                          ? 'border-fuchsia-400 bg-fuchsia-500/18'
                          : 'border-[#2f4553] bg-[#10212e] hover:border-slate-500'
                    }`}
                  >
                    <SkinThumb
                      src={String(drop.meta?.image ?? '')}
                      alt={drop.label}
                      rarity={rarityName(drop.rarity)}
                      accentHex={extractDropColor(drop)}
                      size={38}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <p className="truncate text-[11px] font-bold text-white">
                          {extractDropName(drop)}
                        </p>
                        {locked && <Lock className="h-3 w-3 shrink-0 text-amber-400" />}
                      </div>
                      <p className="font-mono text-[10px] text-slate-400">
                        {st ? 'ST · ' : ''}
                        {extractDropWearShort(drop)} · {extractDropFloat(drop).toFixed(3)} ·{' '}
                        <span className="font-black text-[#00e701]">
                          {formatCredits(Number(drop.value ?? 0))}
                        </span>
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // Render Tab 4: ROI Sim (Odds Calculator & Instant Bulk Simulator)
  // -------------------------------------------------------------------------

  const renderRoiSimTab = () => {
    const stats = roiStats
    return (
      <div className="space-y-4">
        {/* Container Picker & Quantity Controls */}
        <div className="space-y-4 rounded-2xl border border-[#2f4553] bg-[#0e1d29] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-black text-white">
                <BarChart3 className="h-4 w-4 text-sky-400" />
                Case ROI Calculator &amp; Bulk Dry-Run
              </h2>
              <p className="text-xs text-slate-400">
                Inspect analytical EV across all {containersBundle.all.length} containers and run
                zero-cost instant dry-run simulations.
              </p>
            </div>

            <div className="inline-flex items-center gap-1 rounded-xl border border-[#2f4553] bg-[#09151f] p-1">
              {ROI_QUANTITIES.map((qty) => (
                <button
                  key={qty}
                  type="button"
                  onClick={() => {
                    setRoiCount(qty)
                    playSound('click')
                  }}
                  className={`rounded-lg px-3 py-1.5 font-mono text-xs font-black transition ${
                    roiCount === qty
                      ? 'bg-[#00e701] text-[#04180b]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {qty}×
                </button>
              ))}
            </div>
          </div>

          {/* Category Filter + Container Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setRoiCategory('all')}
              className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                roiCategory === 'all'
                  ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                  : 'border-[#2f4553] bg-[#09151f] text-slate-400 hover:text-white'
              }`}
            >
              All ({containersBundle.all.length})
            </button>
            {VALID_CATS.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setRoiCategory(cat)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                  roiCategory === cat
                    ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                    : 'border-[#2f4553] bg-[#09151f] text-slate-400 hover:text-white'
                }`}
              >
                {CATEGORY_META[cat].shortLabel} ({containersBundle[cat].length})
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={roiSearch}
                onChange={(e) => setRoiSearch(e.target.value)}
                placeholder="Search 110 containers…"
                className="w-48 rounded-lg border border-[#2f4553] bg-[#09151f] py-2 pr-2.5 pl-8 text-xs text-white placeholder-slate-500 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <select
              aria-label="Select container for ROI simulation"
              value={activeRoiContainer?.id ?? ''}
              onChange={(e) => {
                setRoiContainerId(e.target.value)
                setRoiSimResult(null)
              }}
              className="min-w-[240px] flex-1 rounded-lg border border-[#2f4553] bg-[#09151f] px-3 py-2 text-xs font-bold text-white focus:border-[#00e701] focus:outline-none"
            >
              {roiFilteredContainers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} — {formatCredits(c.openPriceGc)} ({CATEGORY_META[inferContainerCategory(c)].shortLabel})
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={!activeRoiContainer}
              onClick={runRoiBulkSimulation}
              className="inline-flex items-center gap-2 rounded-xl bg-[#00e701] px-4 py-2 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_20px_rgba(0,231,1,0.28)] transition hover:brightness-110 disabled:opacity-45"
            >
              <Zap className="h-4 w-4" />
              Simulate {roiCount}× Instant Opens
            </button>
          </div>

          {/* Analytical ROI Stats Grid */}
          {activeRoiContainer && stats && (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-xl border border-[#2f4553]/80 bg-[#09151f] p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Total Cost ({roiCount}×)
                </p>
                <p className="mt-1 font-mono text-sm font-black text-white tabular-nums">
                  {formatCredits(stats.totalCostGc)}
                </p>
                <p className="font-mono text-[10px] text-slate-500">
                  {formatCredits(stats.costPerOpenGc)} / open
                </p>
              </div>
              <div className="rounded-xl border border-[#2f4553]/80 bg-[#09151f] p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Expected Return (EV)
                </p>
                <p className="mt-1 font-mono text-sm font-black text-[#00e701] tabular-nums">
                  {formatCredits(stats.totalEvGc)}
                </p>
                <p className="font-mono text-[10px] text-slate-500">
                  {formatCredits(stats.evPerOpenGc)} / open
                </p>
              </div>
              <div className="rounded-xl border border-[#2f4553]/80 bg-[#09151f] p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Expected ROI
                </p>
                <p
                  className={`mt-1 font-mono text-sm font-black tabular-nums ${
                    stats.roiPct >= 90
                      ? 'text-[#00e701]'
                      : stats.roiPct >= 65
                        ? 'text-amber-300'
                        : 'text-rose-300'
                  }`}
                >
                  {stats.roiPct.toFixed(2)}%
                </p>
                <p className="text-[10px] text-slate-500">Buff163 ref</p>
              </div>
              <div className="rounded-xl border border-[#2f4553]/80 bg-[#09151f] p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Profit Chance
                </p>
                <p className="mt-1 font-mono text-sm font-black text-sky-300 tabular-nums">
                  {stats.profitChancePct.toFixed(2)}%
                </p>
                <p className="text-[10px] text-slate-500">Per single open</p>
              </div>
              <div className="rounded-xl border border-[#2f4553]/80 bg-[#09151f] p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Expected ★ Rares
                </p>
                <p className="mt-1 font-mono text-sm font-black text-amber-300 tabular-nums">
                  {stats.expectedRares.toFixed(3)}
                </p>
                <p className="text-[10px] text-slate-500">In {roiCount} opens</p>
              </div>
              <div className="rounded-xl border border-[#2f4553]/80 bg-[#09151f] p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Expected Coverts
                </p>
                <p className="mt-1 font-mono text-sm font-black text-rose-300 tabular-nums">
                  {stats.expectedCoverts.toFixed(2)}
                </p>
                <p className="text-[10px] text-slate-500">In {roiCount} opens</p>
              </div>
            </div>
          )}
        </div>

        {/* Simulated Bulk Dry-Run Results */}
        {roiSimResult ? (
          <div className="space-y-4 rounded-2xl border border-[#2f4553] bg-[#0e1d29] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#00e701]" />
                <h3 className="text-sm font-black text-white">
                  Dry-Run Simulation: {roiSimResult.openCount}× {roiSimResult.containerName}
                </h3>
              </div>
              <span className="rounded-md border border-slate-600/60 bg-slate-800/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-300">
                Zero Balance Cost · Provably Fair RNG
              </span>
            </div>

            {/* Realized Summary Cards */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-white/10 bg-[#09151f] p-3">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">
                  Simulated Spent
                </p>
                <p className="mt-1 font-mono text-base font-black text-white tabular-nums">
                  {formatCredits(roiSimResult.totalSpentGc)}
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#09151f] p-3">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">
                  Simulated Return
                </p>
                <p className="mt-1 font-mono text-base font-black text-[#00e701] tabular-nums">
                  {formatCredits(roiSimResult.totalReturnGc)}
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#09151f] p-3">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">
                  Net Profit / Loss
                </p>
                <p
                  className={`mt-1 font-mono text-base font-black tabular-nums ${
                    roiSimResult.netProfitGc >= 0 ? 'text-[#00e701]' : 'text-rose-400'
                  }`}
                >
                  {roiSimResult.netProfitGc >= 0 ? '+' : ''}
                  {formatCredits(roiSimResult.netProfitGc)}
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#09151f] p-3">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">Realized ROI</p>
                <p
                  className={`mt-1 font-mono text-base font-black tabular-nums ${
                    roiSimResult.roiPct >= 100 ? 'text-[#00e701]' : 'text-amber-300'
                  }`}
                >
                  {roiSimResult.roiPct.toFixed(2)}%
                </p>
              </div>
            </div>

            {/* Inline SVG Cumulative P&L Sparkline */}
            <BulkPnlSparkline points={roiSimResult.pnlCurve} />

            {/* Color-Coded Rarity Hit Breakdown Pills */}
            <div className="space-y-2">
              <p className="text-xs font-black uppercase tracking-wider text-slate-300">
                Rarity Hit Breakdown
              </p>
              <div className="flex flex-wrap gap-2">
                {Object.entries(roiSimResult.rarityCounts)
                  .sort((a, b) => b[1] - a[1])
                  .map(([rarity, count]) => {
                    const color = rarityBadgeColor(rarity)
                    const pct = round2((count / roiSimResult.openCount) * 100)
                    return (
                      <div
                        key={rarity}
                        className="inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs font-bold"
                        style={{
                          borderColor: `${color}66`,
                          backgroundColor: `${color}1c`,
                          color,
                        }}
                      >
                        <span>{rarity}</span>
                        <span className="font-mono font-black text-white tabular-nums">
                          {count} ({pct}%)
                        </span>
                      </div>
                    )
                  })}
              </div>
            </div>

            {/* Top 6 Best Simulated Pulls */}
            {roiSimResult.topDrops.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-black uppercase tracking-wider text-slate-300">
                  Top {roiSimResult.topDrops.length} Best Simulated Pulls
                </p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {roiSimResult.topDrops.map((rolled, idx) => {
                    const isSticker = rolled.itemKind === 'sticker'
                    return (
                      <div
                        key={`${rolled.item.id}-${idx}-${rolled.fairness.nonce}`}
                        className="flex items-start gap-2.5 rounded-xl border p-2.5"
                        style={{
                          borderColor: `${rolled.color}66`,
                          background: `radial-gradient(circle at top right, ${rolled.color}1e, transparent 60%), #10212e`,
                        }}
                      >
                        <SkinThumb
                          src={rolled.image}
                          alt={rolled.name}
                          rarity={rarityName(rolled.rarity)}
                          accentHex={rolled.color}
                          size={52}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-start justify-between gap-1">
                            <p className="truncate text-xs font-extrabold text-white">
                              #{idx + 1} {rolled.name}
                            </p>
                          </div>
                          <SkinBadges
                            wearShort={rolled.wearShort}
                            statTrak={rolled.statTrak}
                            sticker={isSticker}
                            phase={rolled.phase}
                            patternSeed={rolled.patternSeed}
                            patternTag={rolled.patternTag}
                          />
                          <div className="flex items-center justify-between pt-0.5 text-[11px]">
                            <span className="font-mono text-[10px] text-slate-400">
                              {isSticker ? 'Sticker' : `F ${rolled.floatValue.toFixed(4)}`}
                            </span>
                            <span className="font-mono font-black text-[#00e701] tabular-nums">
                              {formatCredits(rolled.valueGc)}
                            </span>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-[#2f4553] bg-[#0b1822] p-10 text-center">
            <BarChart3 className="mx-auto mb-2 h-8 w-8 text-slate-500" />
            <p className="text-sm font-bold text-slate-300">
              Ready to simulate {roiCount}× instant opens
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Click <strong>Simulate {roiCount}× Instant Opens</strong> above to visualize variance,
              realized ROI, P&L sparkline, and top simulated pulls at zero GC cost.
            </p>
          </div>
        )}
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // Render Tab 5: Collection Codex (Completionist Book)
  // -------------------------------------------------------------------------

  const renderCodexTab = () => {
    const q = codexSearch.trim().toLowerCase()
    const containerById = new Map(containersBundle.all.map((c) => [c.id, c]))

    const filteredCodexContainers = codexSummary.containers
      .filter((entry) => {
        if (codexCategory !== 'all' && entry.containerCategory !== codexCategory) return false
        if (codexProgressFilter === 'started' && entry.discoveredItems === 0) return false
        if (codexProgressFilter === 'completed' && entry.completionPct < 100) return false
        if (codexProgressFilter === 'undiscovered' && entry.discoveredItems > 0) return false
        if (!q) return true
        if (entry.containerName.toLowerCase().includes(q)) return true
        const full = containerById.get(entry.containerId)
        return Boolean(full?.items.some((it) => it.name.toLowerCase().includes(q)))
      })
      .sort((a, b) => b.completionPct - a.completionPct || a.containerName.localeCompare(b.containerName))

    return (
      <div className="space-y-4">
        {/* Global Discovery Header */}
        <div className="space-y-4 rounded-2xl border border-[#2f4553] bg-[radial-gradient(ellipse_at_top_right,rgba(0,231,1,0.12),transparent_60%),#0e1d29] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-black text-white">
                <BookOpen className="h-4 w-4 text-[#00e701]" />
                CS2 Collection Codex
              </h2>
              <p className="mt-0.5 text-xs text-slate-300">
                <strong className="font-mono text-[#00e701]">
                  {codexSummary.discoveredUniqueItems.toLocaleString('en-US')} /{' '}
                  {codexSummary.totalUniqueItems.toLocaleString('en-US')}
                </strong>{' '}
                Unique CS2 Items Discovered across all 5 container categories
              </p>
            </div>
            <span className="rounded-xl border border-[#00e701]/45 bg-[#00e701]/15 px-3 py-1.5 font-mono text-sm font-black text-[#00e701] tabular-nums">
              {codexSummary.completionPct.toFixed(1)}% Complete
            </span>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#09151f] ring-1 ring-white/10">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#00e701] via-emerald-400 to-sky-400 transition-all duration-500"
              style={{ width: `${Math.min(100, Math.max(0, codexSummary.completionPct))}%` }}
            />
          </div>

          {/* Category Completion Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCodexCategory('all')}
              className={`rounded-xl border px-3 py-1.5 text-xs font-black transition ${
                codexCategory === 'all'
                  ? 'border-[#00e701] bg-[#00e701]/15 text-white'
                  : 'border-[#2f4553] bg-[#09151f] text-slate-300 hover:text-white'
              }`}
            >
              All ({codexSummary.discoveredUniqueItems}/{codexSummary.totalUniqueItems})
            </button>
            {VALID_CATS.map((cat) => {
              const meta = CATEGORY_META[cat]
              const cStat = codexSummary.byCategory[cat]
              const active = codexCategory === cat
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCodexCategory(cat)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                    active
                      ? 'border-[#00e701] bg-[#00e701]/15 text-white'
                      : 'border-[#2f4553] bg-[#09151f] text-slate-300 hover:text-white'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: meta.accent }}
                  />
                  <span>{meta.shortLabel}</span>
                  <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                    {cStat.discovered}/{cStat.total} ({cStat.completionPct.toFixed(0)}%)
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Search & Filter Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={codexSearch}
              onChange={(e) => setCodexSearch(e.target.value)}
              placeholder="Search containers or skins…"
              className="w-56 rounded-lg border border-[#2f4553] bg-[#0b1822] py-1.5 pr-2.5 pl-8 text-xs text-white placeholder-slate-500 focus:border-[#00e701] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'started', label: 'Started' },
                { id: 'completed', label: 'Completed' },
                { id: 'undiscovered', label: 'Undiscovered' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setCodexProgressFilter(f.id)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                  codexProgressFilter === f.id
                    ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                    : 'border-[#2f4553] bg-[#0b1822] text-slate-400 hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Expandable Container Codex Cards */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredCodexContainers.map((entry) => {
            const expanded = expandedCodexIds.has(entry.containerId)
            const fullContainer = containerById.get(entry.containerId)
            const meta = CATEGORY_META[entry.containerCategory]

            const uniqueItems: CsCaseItem[] = []
            if (expanded && fullContainer) {
              const seen = new Set<string>()
              for (const item of [...fullContainer.items].sort((a, b) => b.valueGc - a.valueGc)) {
                if (seen.has(item.name)) continue
                seen.add(item.name)
                uniqueItems.push(item)
              }
            }

            return (
              <div
                key={entry.containerId}
                className="overflow-hidden rounded-xl border border-[#2f4553] bg-[#0e1d29]"
              >
                <button
                  type="button"
                  onClick={() => {
                    setExpandedCodexIds((prev) => {
                      const next = new Set(prev)
                      if (next.has(entry.containerId)) next.delete(entry.containerId)
                      else next.add(entry.containerId)
                      return next
                    })
                    playSound('click')
                  }}
                  className="flex w-full items-center gap-3 p-3 text-left transition hover:bg-white/[0.03]"
                >
                  <SkinThumb
                    src={entry.image}
                    alt={entry.containerName}
                    rarity={entry.completionPct >= 100 ? 'legendary' : 'rare'}
                    accentHex={entry.completionPct >= 100 ? '#00e701' : meta.accent}
                    size={50}
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-black text-white">
                        {entry.containerName}
                      </p>
                      <span className="shrink-0 font-mono text-[11px] font-black text-[#00e701] tabular-nums">
                        {entry.discoveredItems}/{entry.totalItems}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#09151f]">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${entry.completionPct}%`,
                          backgroundColor: entry.completionPct >= 100 ? '#00e701' : meta.accent,
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span style={{ color: meta.accent }}>{meta.shortLabel}</span>
                      <span>{entry.completionPct.toFixed(0)}% discovered</span>
                    </div>
                  </div>
                  {expanded ? (
                    <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                  )}
                </button>

                {expanded && fullContainer && (
                  <div className="space-y-2.5 border-t border-[#2f4553]/80 bg-[#09151f] p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-400">
                        Collection Checklist
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedByCat((prev) => ({
                            ...prev,
                            [entry.containerCategory]: entry.containerId,
                          }))
                          setUnboxCategory(entry.containerCategory)
                          setTab('unbox')
                          playSound('click')
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#00e701]/15 px-2.5 py-1 text-[11px] font-black text-[#00e701] hover:bg-[#00e701]/25"
                      >
                        Unbox Container
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    </div>

                    <div className="grid max-h-64 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3">
                      {uniqueItems.map((item) => {
                        const unlocked =
                          discoveredSet.has(item.id) || discoveredSet.has(item.name)
                        return (
                          <div
                            key={item.id}
                            className={`flex flex-col items-center gap-1 rounded-lg border p-2 text-center transition ${
                              unlocked
                                ? 'bg-[#10212e]'
                                : 'border-[#2f4553]/50 bg-[#0b1620] opacity-45 grayscale-[65%]'
                            }`}
                            style={
                              unlocked
                                ? {
                                    borderColor: `${item.color}88`,
                                    boxShadow: `0 0 12px ${item.color}1e`,
                                  }
                                : undefined
                            }
                          >
                            <div className="flex w-full items-center justify-between text-[9px] font-bold">
                              <span
                                className="truncate"
                                style={{ color: unlocked ? item.color : '#64748b' }}
                              >
                                {item.isRare ? '★ Rare' : item.rarity}
                              </span>
                              {unlocked && <Check className="h-3 w-3 shrink-0 text-[#00e701]" />}
                            </div>
                            <SkinThumb
                              src={item.image}
                              alt={item.name}
                              rarity={rarityName(item.rarity)}
                              accentHex={unlocked ? item.color : '#475569'}
                              size={42}
                            />
                            <p className="w-full truncate text-[10px] font-bold text-white">
                              {item.name}
                            </p>
                            <span className="font-mono text-[10px] font-black text-[#00e701] tabular-nums">
                              {formatCredits(item.valueGc)}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // Render Tab 6: Daily Free Cases (6 VIP-Tiered Cases)
  // -------------------------------------------------------------------------

  const renderDailyFreeTab = () => (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2f4553] bg-[#0e1d29] p-4">
        <div>
          <h2 className="flex items-center gap-2 text-base font-black text-white">
            <Gift className="h-4 w-4 text-[#00e701]" />
            VIP Daily Free Cases
          </h2>
          <p className="text-xs text-slate-400">
            Claim one free Buff163-priced CS2 drop per unlocked VIP tier every UTC day.
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-1.5 text-xs">
          <Award className="h-4 w-4 text-amber-300" />
          <span className="text-slate-300">Current VIP Rank:</span>
          <span className="font-black uppercase text-amber-300">{vipRank}</span>
        </div>
      </div>

      {dailyReveal && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#00e701] bg-[#00e701]/12 p-4">
          <button
            type="button"
            onClick={() => setInspectedDrop(dailyReveal.drop)}
            className="flex items-center gap-3 text-left"
          >
            <SkinThumb
              src={String(dailyReveal.drop.meta?.image ?? '')}
              alt={dailyReveal.drop.label}
              rarity={rarityName(dailyReveal.drop.rarity)}
              accentHex={extractDropColor(dailyReveal.drop)}
              size={64}
            />
            <div className="space-y-1">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#00e701]">
                {dailyReveal.tierTitle} Claimed!
              </p>
              <p className="text-sm font-black text-white">{dailyReveal.drop.label}</p>
              <div className="flex items-center gap-2">
                <SkinBadges
                  wearShort={extractDropWearShort(dailyReveal.drop)}
                  statTrak={extractDropStatTrak(dailyReveal.drop)}
                  phase={extractDropPhase(dailyReveal.drop)}
                />
                <span className="font-mono text-xs font-black text-[#00e701]">
                  {formatCredits(Number(dailyReveal.drop.value ?? 0))}
                </span>
              </div>
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setInspectedDrop(dailyReveal.drop)}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-500/20 px-3 py-1.5 text-xs font-bold text-sky-100"
            >
              <Eye className="h-3.5 w-3.5" />
              Inspect
            </button>
            {!dailyReveal.sold && (
              <button
                type="button"
                onClick={() => {
                  sellDropById(dailyReveal.drop)
                  setDailyReveal((prev) => (prev ? { ...prev, sold: true } : null))
                }}
                className="rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs font-black text-amber-200"
              >
                Sell for GC
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                navigate('/upgrader', { state: { selectedDropId: dailyReveal.drop.id } })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/50 bg-fuchsia-500/20 px-3 py-1.5 text-xs font-bold text-fuchsia-100"
            >
              Upgrade Skin
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {hydratedDailyTiers.map(({ tier, def, unlocked, claimed }) => (
          <div
            key={tier.rank}
            className="flex flex-col justify-between gap-3 rounded-2xl border p-4"
            style={{
              borderColor: unlocked ? `${tier.badgeColor}77` : '#2f4553',
              background: unlocked
                ? `radial-gradient(circle at top right, ${tier.badgeColor}1c, transparent 58%), #0e1d29`
                : '#0a1620',
            }}
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="rounded-md px-2 py-0.5 text-[10px] font-black uppercase tracking-wider"
                  style={{
                    backgroundColor: `${tier.badgeColor}24`,
                    color: tier.badgeColor,
                    border: `1px solid ${tier.badgeColor}66`,
                  }}
                >
                  {tier.rank} VIP
                </span>
                <span className="font-mono text-[11px] font-bold text-slate-300">
                  EV {formatCredits(def.evGc ?? 0)}
                </span>
              </div>

              <div>
                <h3 className="text-sm font-black text-white">{tier.title}</h3>
                <p className="text-[11px] text-slate-400">{tier.subtitle}</p>
              </div>

              <div className="space-y-1.5 rounded-xl border border-white/5 bg-[#08131c] p-2">
                {def.items.slice(0, 4).map((item) => (
                  <div key={item.id} className="flex items-center gap-2 text-[11px]">
                    <SkinThumb
                      src={item.image}
                      alt={item.name}
                      rarity={rarityName(item.rarity)}
                      accentHex={item.color}
                      size={28}
                    />
                    <span className="min-w-0 flex-1 truncate font-semibold text-slate-200">
                      {item.name}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">{item.dropPct}%</span>
                    <span className="font-mono font-black text-[#00e701] tabular-nums">
                      {formatCredits(item.valueGc)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {unlocked ? (
              <button
                type="button"
                disabled={claimed}
                onClick={() => handleClaimDailyCase(tier.rank, tier.title)}
                className={`w-full rounded-xl py-2 text-xs font-black uppercase tracking-wider transition ${
                  claimed
                    ? 'cursor-not-allowed border border-[#2f4553] bg-[#132432] text-slate-400'
                    : 'bg-[#00e701] text-[#04180b] shadow-[0_0_18px_rgba(0,231,1,0.22)] hover:brightness-110'
                }`}
              >
                {claimed ? 'Claimed Today · Resets 00:00 UTC' : 'Claim Free Daily Unbox'}
              </button>
            ) : (
              <div className="flex items-center justify-center gap-1.5 rounded-xl border border-[#2f4553] bg-[#0d1c27] py-2 text-xs font-bold text-slate-400">
                <Lock className="h-3.5 w-3.5" />
                Reach {tier.rank.toUpperCase()} VIP to Unlock
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )

  // -------------------------------------------------------------------------
  // Main Render
  // -------------------------------------------------------------------------

  const workspaceTabs: Array<{
    id: CasesTab
    label: string
    badge: string
    icon: typeof Package
  }> = [
    { id: 'unbox', label: 'Unbox', badge: String(containersBundle.all.length), icon: Package },
    { id: 'battles', label: 'Battles', badge: `${battleQueue.length}Q`, icon: Swords },
    { id: 'trade', label: 'Trade-Up', badge: '10/5', icon: Repeat },
    { id: 'roi', label: 'ROI Sim', badge: 'EV', icon: BarChart3 },
    {
      id: 'codex',
      label: 'Codex',
      badge: `${Math.round(codexSummary.completionPct)}%`,
      icon: BookOpen,
    },
    {
      id: 'daily',
      label: 'Daily',
      badge: unclaimedDailyCount > 0 ? `${unclaimedDailyCount} NEW` : 'VIP',
      icon: Gift,
    },
  ]

  return (
    <GameWorkspace
      game={game}
      hideBetDock
      results={results}
      activeRound={spinning || battleActive || tradeForging}
    >
      <div className="min-w-0 space-y-2.5 overflow-x-clip md:space-y-4">
        {/* Top Utility Strip + Crisp Open CS2 Inventory CTA */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#2f4553]/80 bg-[#0b1822] px-2.5 py-1.5 md:px-3.5 md:py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[11px] md:gap-3 md:text-xs">
            <span className="font-black tracking-tight text-white">
              GamPo CS2 Arena
            </span>
            <span className="hidden text-slate-500 sm:inline">·</span>
            <span className="text-slate-400">
              {containersBundle.all.length} Containers
            </span>
            <span className="hidden text-slate-500 md:inline">·</span>
            <span className="hidden text-slate-400 md:inline">
              Stash{' '}
              <strong className="font-mono text-[#00e701] tabular-nums">
                {formatCredits(armoryTotalValue)}
              </strong>
            </span>
            <span className="hidden text-slate-500 lg:inline">·</span>
            <span className="hidden text-slate-400 lg:inline">
              Codex{' '}
              <strong className="font-mono text-sky-300">
                {codexSummary.discoveredUniqueItems}/{codexSummary.totalUniqueItems}
              </strong>
            </span>
            {bestPullDrop && (
              <button
                type="button"
                onClick={() => setInspectedDrop(bestPullDrop)}
                className="hidden items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-200 transition hover:bg-amber-500/20 xl:inline-flex"
                title={`Best pull: ${extractDropName(bestPullDrop)}`}
              >
                <span>Best:</span>
                <span className="max-w-[140px] truncate text-white">
                  {extractDropName(bestPullDrop)}
                </span>
                <span className="font-mono font-black text-[#00e701]">
                  {formatCredits(Number(bestPullDrop.value ?? 0))}
                </span>
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setQuickLocal((q) => !q)
                playSound('click')
                triggerHaptic('tap')
              }}
              aria-pressed={quick}
              className={`inline-flex items-center gap-1 rounded-xl border px-2 py-1 text-[11px] font-black transition md:px-2.5 md:py-1.5 md:text-xs ${
                quick
                  ? 'border-amber-400/55 bg-amber-500/15 text-amber-200'
                  : 'border-[#2f4553] bg-[#0e1d29] text-slate-300 hover:text-white'
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Fast</span>
              <span className="text-[10px] uppercase">{quick ? 'ON' : 'OFF'}</span>
            </button>

            <Link
              to="/upgrader"
              className="hidden items-center gap-1 rounded-xl border border-fuchsia-400/45 bg-fuchsia-500/15 px-2.5 py-1.5 text-xs font-black text-fuchsia-200 transition hover:bg-fuchsia-500/25 hover:text-white md:inline-flex"
            >
              <span>Upgrader</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>

            <Link
              to="/inventory"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-sky-400/55 bg-sky-500/15 px-2.5 py-1 text-[11px] font-black text-sky-200 transition hover:bg-sky-500/25 hover:text-white md:px-3 md:py-1.5 md:text-xs"
            >
              <Briefcase className="h-3.5 w-3.5" />
              <span className="sm:hidden">Vault ({inventory.length})</span>
              <span className="hidden sm:inline">Open CS2 Inventory ({inventory.length})</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Clean 6-Tab Workspace Bar (compact 3×2 on phones, 6-across at lg+) */}
        <div
          role="tablist"
          aria-label="CS2 Cases Hub navigation"
          className="grid grid-cols-3 gap-1 rounded-2xl border border-[#2f4553] bg-[#0b1822] p-1 sm:gap-1.5 sm:p-1.5 lg:grid-cols-6"
        >
          {workspaceTabs.map((t) => {
            const Icon = t.icon
            const active = tab === t.id
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setTab(t.id)
                  playSound('click')
                  triggerHaptic('tap')
                }}
                className={`flex min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-1.5 py-1.5 text-[11px] font-black transition sm:gap-1.5 sm:px-2 sm:py-2 sm:text-xs ${
                  active
                    ? 'bg-[#00e701] text-[#04180b] shadow-[0_0_16px_rgba(0,231,1,0.22)]'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{t.label}</span>
                <span
                  className={`hidden rounded px-1.5 py-0.5 font-mono text-[10px] font-black sm:inline ${
                    active ? 'bg-black/20 text-[#04180b]' : 'bg-white/10 text-slate-300'
                  }`}
                >
                  {t.badge}
                </span>
              </button>
            )
          })}
        </div>

        {/* Active Tab View */}
        {tab === 'unbox' && renderUnboxTab()}
        {tab === 'battles' && renderCaseBattlesTab()}
        {tab === 'trade' && renderTradeUpTab()}
        {tab === 'roi' && renderRoiSimTab()}
        {tab === 'codex' && renderCodexTab()}
        {tab === 'daily' && renderDailyFreeTab()}
      </div>

      {/* Odds & Float Range Inspector Modal (All 5 Container Categories) */}
      <AnimatePresence>
        {inspectorCase && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            onClick={() => setInspectorCase(null)}
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#2f4553] bg-[#0c1a25] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[#2f4553] px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <Info className="h-4 w-4 text-sky-400" />
                  <div>
                    <h3 className="text-sm font-black text-white">
                      {inspectorCase.name} · Odds & Float Ranges
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Open Cost: {formatCredits(inspectorCase.openPriceGc)} · EV:{' '}
                      {formatCredits(computeCaseEv(inspectorCase, pricesIndex).evGc)} (
                      {computeCaseEv(inspectorCase, pricesIndex).rtpPct}% RTP)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close inspector"
                  onClick={() => setInspectorCase(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {inspectorCase.mode === 'official' && (
                <div className="flex flex-wrap gap-2 border-b border-[#2f4553]/70 bg-[#09151f] px-5 py-2.5 text-[11px]">
                  {inferContainerCategory(inspectorCase) === 'capsules' ? (
                    <>
                      <span className="rounded bg-blue-500/20 px-2 py-0.5 font-bold text-blue-300">
                        High Grade {CAPSULE_RARITY_ODDS.highGrade}%
                      </span>
                      <span className="rounded bg-purple-500/20 px-2 py-0.5 font-bold text-purple-300">
                        Remarkable {CAPSULE_RARITY_ODDS.remarkable}%
                      </span>
                      <span className="rounded bg-fuchsia-500/20 px-2 py-0.5 font-bold text-fuchsia-300">
                        Exotic {CAPSULE_RARITY_ODDS.exotic}%
                      </span>
                      <span className="rounded bg-amber-500/20 px-2 py-0.5 font-bold text-amber-300">
                        Extraordinary {CAPSULE_RARITY_ODDS.extraordinary}%
                      </span>
                    </>
                  ) : inferContainerCategory(inspectorCase) === 'souvenirs' ||
                    inferContainerCategory(inspectorCase) === 'collections' ? (
                    <>
                      <span className="rounded bg-slate-500/20 px-2 py-0.5 font-bold text-slate-300">
                        Consumer {SOUVENIR_RARITY_ODDS.consumer}%
                      </span>
                      <span className="rounded bg-emerald-500/20 px-2 py-0.5 font-bold text-emerald-300">
                        Industrial {SOUVENIR_RARITY_ODDS.industrial}%
                      </span>
                      <span className="rounded bg-blue-500/20 px-2 py-0.5 font-bold text-blue-300">
                        Mil-Spec {SOUVENIR_RARITY_ODDS.milSpec}%
                      </span>
                      <span className="rounded bg-purple-500/20 px-2 py-0.5 font-bold text-purple-300">
                        Restricted {SOUVENIR_RARITY_ODDS.restricted}%
                      </span>
                      <span className="rounded bg-fuchsia-500/20 px-2 py-0.5 font-bold text-fuchsia-300">
                        Classified {SOUVENIR_RARITY_ODDS.classified}%
                      </span>
                      <span className="rounded bg-rose-500/20 px-2 py-0.5 font-bold text-rose-300">
                        Covert {SOUVENIR_RARITY_ODDS.covert}%
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="rounded bg-blue-500/20 px-2 py-0.5 font-bold text-blue-300">
                        Mil-Spec {VALVE_RARITY_ODDS.milSpec}%
                      </span>
                      <span className="rounded bg-purple-500/20 px-2 py-0.5 font-bold text-purple-300">
                        Restricted {VALVE_RARITY_ODDS.restricted}%
                      </span>
                      <span className="rounded bg-fuchsia-500/20 px-2 py-0.5 font-bold text-fuchsia-300">
                        Classified {VALVE_RARITY_ODDS.classified}%
                      </span>
                      <span className="rounded bg-rose-500/20 px-2 py-0.5 font-bold text-rose-300">
                        Covert {VALVE_RARITY_ODDS.covert}%
                      </span>
                      <span className="rounded bg-amber-500/20 px-2 py-0.5 font-bold text-amber-300">
                        ★ Rare Special {VALVE_RARITY_ODDS.rare}%
                      </span>
                      <span className="ml-auto font-bold text-orange-300">10% StatTrak™ roll</span>
                    </>
                  )}
                </div>
              )}

              <div className="flex-1 space-y-2 overflow-y-auto p-4">
                {[...inspectorCase.items]
                  .sort((a, b) => b.valueGc - a.valueGc)
                  .map((item) => {
                    const tier = classifyItemRarityTier(item)
                    const isStickerItem = inferItemKind(item) === 'sticker'
                    return (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-[#10212e] p-2.5 text-xs"
                      >
                        <SkinThumb
                          src={item.image}
                          alt={item.name}
                          rarity={rarityName(item.rarity)}
                          accentHex={item.color}
                          size={44}
                        />
                        <div className="min-w-[160px] flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-extrabold text-white">{item.name}</span>
                            {isStickerItem ? (
                              <SkinBadges sticker />
                            ) : (
                              item.wear && (
                                <SkinBadges
                                  wearShort={item.wear}
                                  statTrak={item.statTrak && inspectorCase.mode === 'custom'}
                                  phase={item.phase}
                                />
                              )
                            )}
                          </div>
                          {!isStickerItem && (
                            <FloatBar minFloat={item.minFloat} maxFloat={item.maxFloat} />
                          )}
                        </div>
                        <div className="text-right">
                          <p className="font-mono text-xs font-black text-[#00e701] tabular-nums">
                            {formatCredits(item.valueGc)}
                          </p>
                          <p className="font-mono text-[10px] text-slate-400">
                            {typeof item.dropPct === 'number'
                              ? `${item.dropPct}% drop`
                              : tier === 'rare'
                                ? '★ Special Pool'
                                : item.rarity}
                          </p>
                        </div>
                      </div>
                    )
                  })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Skin Inspect Modal (Shared CS2 3D/Pattern/Sticker Inspector) */}
      <SkinInspectModal
        drop={inspectedDrop}
        onClose={() => setInspectedDrop(null)}
        onSell={(drop) => {
          sellDropById(drop)
          setInspectedDrop(null)
        }}
        onSendToTradeUp={handleSendDropToTradeUp}
      />

      {/* BigWin Overlay */}
      {bigWinBanner && (
        <BigWinOverlay
          open
          amount={bigWinBanner.amount}
          multiplier={bigWinBanner.multiplier}
          gameSlug="cases"
          gameTitle="Cases"
          onClose={() => setBigWinBanner(null)}
        />
      )}

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}
