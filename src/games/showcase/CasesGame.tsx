import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowUpRight,
  Award,
  Check,
  Coins,
  Crown,
  Eye,
  Flame,
  Gift,
  Info,
  Lock,
  Package,
  Plus,
  Repeat,
  RotateCw,
  Search,
  Shield,
  ShoppingBag,
  Sparkles,
  Star,
  Swords,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import confetti from 'canvas-confetti'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { CaseArt, PixiCaseReel, type CaseReelItem } from '../../engines/showcase'
import { resolveCaseImageUrl } from '../../engines/showcase/PixiCaseReel'
import { nextFloat, nextInt, nextRange, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import {
  buildArmoryCatalog,
  buildDailyFreeCaseDef,
  classifyItemRarityTier,
  computeCaseEv,
  DAILY_FREE_CASES,
  formatFloatWear,
  formatSkinDisplayName,
  loadCsPricesIndex,
  loadCustomCases,
  loadOfficialCases,
  resolveSkinValueGc,
  rollCaseDrop,
  rollDailyFreeCaseDrop,
  rolledDropToCaseDrop,
  SOUVENIR_RARITY_ODDS,
  VALVE_RARITY_ODDS,
  WEAR_BANDS,
  WEAR_META,
  WEAR_ORDER,
  type ArmorySkinEntry,
  type CsCaseDef,
  type CsPricesIndex,
  type DopplerPhase,
  type RolledSkinDrop,
  type WearShort,
} from '../../core/csEconomy'
import type { BetResult, CaseDrop, GameSlug, VipRank } from '../../core/types'

// ---------------------------------------------------------------------------
// Backward-compatible & v2 Exported Types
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

type CasesTab = 'official' | 'custom' | 'battles' | 'armory' | 'trade' | 'daily'

type WalletStoreWithDaily = ReturnType<typeof useWalletStore.getState> & {
  dailyCaseClaims?: Record<string, string>
  claimDailyCase?: (tierId: string, drop: CaseDrop) => boolean
}

// ---------------------------------------------------------------------------
// Constants & Fallback Catalog
// ---------------------------------------------------------------------------

const game: GameSlug = 'cases'
const BOT_NAMES = ['KestrelBot', 'ViperBot', 'ApexBot', 'FrostBot', 'OrionBot'] as const
const RARITY_ORDER: readonly RarityKey[] = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic']
const VIP_ORDER: readonly VipRank[] = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'obsidian']
const MAX_BATTLE_QUEUE = 10
const MARKET_PAGE_SIZE = 24

const RARITY_STYLES: Record<RarityKey, { hex: string; border: string; bg: string; label: string }> = {
  common: { hex: '#94a3b8', border: 'border-slate-400/40', bg: 'bg-slate-500/15', label: 'Consumer' },
  uncommon: { hex: '#34d399', border: 'border-emerald-400/45', bg: 'bg-emerald-500/15', label: 'Industrial' },
  rare: { hex: '#4b69ff', border: 'border-blue-400/50', bg: 'bg-blue-500/15', label: 'Mil-Spec' },
  epic: { hex: '#8847ff', border: 'border-purple-400/55', bg: 'bg-purple-500/15', label: 'Restricted' },
  legendary: { hex: '#d32ce6', border: 'border-fuchsia-400/55', bg: 'bg-fuchsia-500/15', label: 'Classified' },
  mythic: { hex: '#eb4b4b', border: 'border-rose-400/65', bg: 'bg-rose-500/20', label: 'Covert' },
}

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

const FALLBACK_OFFICIAL_CASES: CsCaseDef[] = [
  {
    id: 'crate-4904',
    name: 'Kilowatt Case',
    image: '',
    description: 'Valve CS2 Weapon Case with Buff163 reference pricing.',
    mode: 'official',
    category: 'weapon',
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

// ---------------------------------------------------------------------------
// Pure, Exported Helpers (Backward-Compatible + v2)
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
  if (text.includes('classified') || text.includes('legendary')) return 'legendary'
  if (text.includes('restricted') || text.includes('epic')) return 'epic'
  if (text.includes('mil-spec') || text.includes('rare')) return 'rare'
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

  // Cooperative Group / Share Mode — everyone splits the combined pot evenly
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

  // Team formats: 2v2 (4 seats) and 2v2v2 (6 seats)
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

    const bestScore = round2(
      ruleset === 'cursed'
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
      crazyMode: ruleset === 'cursed',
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

  // Solo formats: 1v1, 1v1v1, 1v1v1v1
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

  const scores = seats.map((s) => seatEffectiveScore(s, ruleset))
  const winningScore = round2(
    ruleset === 'cursed' ? Math.min(...scores) : Math.max(...scores),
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
    crazyMode: ruleset === 'cursed',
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

function extractDropFloat(drop: CaseDrop): number {
  const raw = drop.meta?.float ?? drop.meta?.wear
  const num = Number(raw)
  return Number.isFinite(num) && num >= 0 && num <= 1 ? num : 0.22
}

function extractDropWearShort(drop: CaseDrop): WearShort {
  const short = drop.meta?.wearShort
  if (short === 'FN' || short === 'MW' || short === 'FT' || short === 'WW' || short === 'BS') {
    return short
  }
  return formatFloatWear(extractDropFloat(drop)).wearShort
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

function matchesMarketCategory(skin: ArmorySkinEntry, category: string): boolean {
  if (category === 'all') return true
  const name = skin.name.toLowerCase()
  const weapon = skin.weapon.toLowerCase()
  if (category === 'knives') {
    return skin.isRare && !name.includes('gloves') && !name.includes('hand wraps')
  }
  if (category === 'gloves') {
    return name.includes('gloves') || name.includes('hand wraps')
  }
  if (category === 'doppler') {
    return Boolean(skin.phase) || skin.isDoppler || name.includes('doppler')
  }
  if (category === 'awp') {
    return weapon === 'awp' || name.startsWith('awp |')
  }
  if (category === 'rifles') {
    return /^(ak-47|m4a4|m4a1-s|aug|sg 553|famas|galil ar|ssg 08|scar-20|g3sg1)/i.test(weapon)
  }
  if (category === 'pistols') {
    return /^(usp-s|glock-18|desert eagle|p250|five-seven|tec-9|cz75-auto|dual berettas|p2000|r8 revolver)/i.test(
      weapon,
    )
  }
  return true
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
  // 1v1v1v1 or group (4 seats)
  return [
    { id: 'human', name: 'You', isHuman: true, drops: [], totalValue: 0 },
    { id: 'bot-0', name: BOT_NAMES[0], isHuman: false, drops: [], totalValue: 0 },
    { id: 'bot-1', name: BOT_NAMES[1], isHuman: false, drops: [], totalValue: 0 },
    { id: 'bot-2', name: BOT_NAMES[2], isHuman: false, drops: [], totalValue: 0 },
  ]
}

// ---------------------------------------------------------------------------
// Visual Sub-Components
// ---------------------------------------------------------------------------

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
    stage === 'primary'
      ? primary
      : stage === 'direct' && src && /^https?:\/\//i.test(src)
        ? src
        : null

  if (!activeSrc || stage === 'fallback') {
    return <CaseArt src={src} alt={alt} rarity={rarity} size={size} loading="eager" />
  }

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
        alt={alt ?? 'Weapon finish'}
        loading="eager"
        decoding="async"
        draggable={false}
        onError={() => {
          if (stage === 'primary' && src && primary !== src && /^https?:\/\//i.test(src)) {
            setStage('direct')
          } else {
            setStage('fallback')
          }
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
}: {
  floatValue?: number
  minFloat?: number
  maxFloat?: number
  compact?: boolean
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
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-[#09131c] ring-1 ring-white/10">
        {/* Authentic CS2 Wear Bands: FN 0-7%, MW 7-15%, FT 15-38%, WW 38-45%, BS 45-100% */}
        <div className="flex h-full w-full opacity-90">
          <div style={{ width: '7%', backgroundColor: '#22c55e' }} />
          <div style={{ width: '8%', backgroundColor: '#38bdf8' }} />
          <div style={{ width: '23%', backgroundColor: '#a855f7' }} />
          <div style={{ width: '7%', backgroundColor: '#f59e0b' }} />
          <div style={{ width: '55%', backgroundColor: '#ef4444' }} />
        </div>

        {/* Optional skin float range mask */}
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

        {/* Exact Float Needle */}
        {hasVal && (
          <div
            className="pointer-events-none absolute inset-y-0 z-10 w-[2.5px] -translate-x-1/2 bg-white shadow-[0_0_8px_#ffffff]"
            style={{ left: `${clamped * 100}%` }}
          />
        )}
      </div>

      {!compact && (
        <div className="mt-1 flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-400">
          {hasVal ? (
            <span className="font-bold text-slate-200">Float {clamped.toFixed(4)}</span>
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
  statTrak,
  phase,
}: {
  wearShort: WearShort
  statTrak?: boolean
  phase?: DopplerPhase
}) {
  const wearMeta = WEAR_META[wearShort] ?? WEAR_META.FT
  const phaseStyle = phase ? DOPPLER_STYLES[phase] : null

  return (
    <div className="flex flex-wrap items-center gap-1">
      <span
        className="rounded px-1.5 py-0.5 text-[10px] font-black tracking-wide"
        style={{
          backgroundColor: `${wearMeta.badgeColor}24`,
          color: wearMeta.badgeColor,
          border: `1px solid ${wearMeta.badgeColor}66`,
        }}
        title={wearMeta.wear}
      >
        {wearMeta.wearShort}
      </span>
      {statTrak && (
        <span className="rounded border border-orange-400/60 bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-black tracking-wide text-orange-300">
          StatTrak™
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

  // Pointer is at top (0deg). Rotate wheel counterclockwise so rollPct lands under top needle.
  const targetDeg = spinning ? 1440 + (360 - (rollPct / 100) * 360) : 360 - (rollPct / 100) * 360

  return (
    <div className="flex flex-col items-center gap-4 rounded-2xl border border-amber-400/40 bg-[radial-gradient(circle_at_top,rgba(245,158,11,0.16),transparent_65%),#0b1822] p-5">
      <div className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-amber-300">
        <Sparkles className="h-4 w-4" />
        Jackpot Probability Wheel
      </div>

      <div className="relative flex h-52 w-52 items-center justify-center">
        {/* Top Pointer Needle */}
        <div className="pointer-events-none absolute -top-2 left-1/2 z-20 -translate-x-1/2">
          <div
            className="h-0 w-0 border-x-[10px] border-t-[16px] border-x-transparent border-t-[#ffce00]"
            style={{ filter: 'drop-shadow(0 0 10px rgba(255,206,0,0.85))' }}
          />
        </div>

        {/* Spinning Wheel Disc */}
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

      {/* Live Win % Slices Legend */}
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

// ---------------------------------------------------------------------------
// Main CasesGame v2 Component
// ---------------------------------------------------------------------------

export function CasesGame() {
  const navigate = useNavigate()

  // Wallet Store
  const balance = useWalletStore((s) => s.balance)
  const vipRank = useWalletStore((s) => s.vipRank)
  const globalTurbo = useWalletStore((s) => s.turboMode)
  const inventory = useWalletStore((s) => s.caseInventory)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const addCaseDrop = useWalletStore((s) => s.addCaseDrop)
  const updateCaseInventory = useWalletStore((s) => s.updateCaseInventory)
  const storeDailyClaims = useWalletStore((s) => (s as WalletStoreWithDaily).dailyCaseClaims)
  const storeClaimDailyCase = useWalletStore((s) => (s as WalletStoreWithDaily).claimDailyCase)

  // Lazy-loaded Real Buff163 / Steam Datasets
  const [officialCases, setOfficialCases] = useState<CsCaseDef[]>(FALLBACK_OFFICIAL_CASES)
  const [customCases, setCustomCases] = useState<CsCaseDef[]>(FALLBACK_CUSTOM_CASES)
  const [pricesIndex, setPricesIndex] = useState<CsPricesIndex | null>(null)
  const [datasetsReady, setDatasetsReady] = useState(false)

  // Primary 6-Tab Navigation
  const [tab, setTab] = useState<CasesTab>('official')
  const [quickLocal, setQuickLocal] = useState(false)
  const quick = quickLocal || globalTurbo

  // Official & Custom Case Selection + Search / Sort
  const [selectedOfficialId, setSelectedOfficialId] = useState<string>(FALLBACK_OFFICIAL_CASES[0].id)
  const [officialSearch, setOfficialSearch] = useState('')
  const [officialSort, setOfficialSort] = useState<'featured' | 'price-asc' | 'price-desc'>('price-asc')

  const [selectedCustomId, setSelectedCustomId] = useState<string>(FALLBACK_CUSTOM_CASES[0].id)
  const [customSearch, setCustomSearch] = useState('')
  const [customSort, setCustomSort] = useState<'featured' | 'price-asc' | 'price-desc'>('price-asc')

  // Unbox Stage State (shared by Official & Custom EV tabs)
  const [unboxLanes, setUnboxLanes] = useState<1 | 2 | 3 | 4>(1)
  const [spinning, setSpinning] = useState(false)
  const [spinNonce, setSpinNonce] = useState(0)
  const [unboxReveals, setUnboxReveals] = useState<
    Array<{ drop: CaseDrop; rolled: RolledSkinDrop; reelIndex: number; reelItems: CaseReelItem[] }>
  >([])
  const [soldRevealIds, setSoldRevealIds] = useState<Set<string>>(new Set())
  const [keptRevealIds, setKeptRevealIds] = useState<Set<string>>(new Set())
  const [bigWinBanner, setBigWinBanner] = useState<{ amount: number; multiplier: number } | null>(null)

  // Valve Odds & Float Range Inspector Modal
  const [inspectorCase, setInspectorCase] = useState<CsCaseDef | null>(null)

  // Case Battles v2 State
  const [battleQueue, setBattleQueue] = useState<CsCaseDef[]>([])
  const [battlePickerOpen, setBattlePickerOpen] = useState(false)
  const [battlePickerMode, setBattlePickerMode] = useState<'custom' | 'official'>('custom')
  const [battlePickerSearch, setBattlePickerSearch] = useState('')
  const [battleFormat, setBattleFormat] = useState<CaseBattleFormat>('1v1')
  const [battleRuleset, setBattleRuleset] = useState<CaseBattleRuleset>('standard')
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

  // Skin Armory State (Your Armory + Browse Market)
  const [armorySubTab, setArmorySubTab] = useState<'owned' | 'market'>('owned')
  const [invSearch, setInvSearch] = useState('')
  const [invFilter, setInvFilter] = useState('all')
  const [invSort, setInvSort] = useState<'value' | 'rarity' | 'recent'>('value')
  const [selectedInvIds, setSelectedInvIds] = useState<Set<string>>(new Set())

  const [marketSearch, setMarketSearch] = useState('')
  const [marketCategory, setMarketCategory] = useState<
    'all' | 'knives' | 'gloves' | 'rifles' | 'awp' | 'pistols' | 'doppler'
  >('all')
  const [marketSort, setMarketSort] = useState<'price-desc' | 'price-asc' | 'name'>('price-desc')
  const [marketPage, setMarketPage] = useState(0)
  const [marketSelectedWear, setMarketSelectedWear] = useState<Record<string, WearShort>>({})
  const [marketAcquiredBanner, setMarketAcquiredBanner] = useState<string | null>(null)

  // Trade-Up Contract State
  const [tradeSelectedIds, setTradeSelectedIds] = useState<string[]>([])
  const [tradeForging, setTradeForging] = useState(false)
  const [tradeReveal, setTradeReveal] = useState<CaseDrop | null>(null)

  // Daily Free Cases State
  const [sessionDailyClaims, setSessionDailyClaims] = useState<Record<string, string>>({})
  const [dailyReveal, setDailyReveal] = useState<{ tierTitle: string; drop: CaseDrop; sold: boolean } | null>(
    null,
  )

  const [results, setResults] = useState<BetResult[]>([])
  const timersRef = useRef<number[]>([])

  const scheduleTimer = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms)
    timersRef.current.push(id)
    return id
  }

  // Lazy-load all Buff163 / Steam datasets once
  useEffect(() => {
    let cancelled = false
    Promise.all([
      loadOfficialCases().catch(() => []),
      loadCustomCases().catch(() => []),
      loadCsPricesIndex().catch(() => null),
    ]).then(([official, custom, prices]) => {
      if (cancelled) return
      if (official.length > 0) {
        setOfficialCases(official)
        const kilowatt = official.find((c) => c.id === 'crate-4904') ?? official[0]
        setSelectedOfficialId(kilowatt.id)
      }
      if (custom.length > 0) {
        setCustomCases(custom)
        const starter = custom.find((c) => c.id === 'fifty-fifty-redline') ?? custom[0]
        setSelectedCustomId(starter.id)
      }
      if (prices) setPricesIndex(prices)

      // Seed default Battle v2 mixed queue once datasets arrive
      setBattleQueue((prev) => {
        if (prev.length > 0) return prev
        const seeded: CsCaseDef[] = []
        const c1 = custom.find((c) => c.id === 'budget-1gc') ?? custom[0]
        const c2 = official.find((c) => c.id === 'crate-4904') ?? official[0]
        const c3 = custom.find((c) => c.id === 'fifty-fifty-redline')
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

  // Active Official / Custom Case
  const filteredOfficialCases = useMemo(() => {
    const q = officialSearch.trim().toLowerCase()
    const list = officialCases.filter(
      (c) => !q || c.name.toLowerCase().includes(q) || c.category.toLowerCase().includes(q),
    )
    if (officialSort === 'price-asc') return [...list].sort((a, b) => a.openPriceGc - b.openPriceGc)
    if (officialSort === 'price-desc') return [...list].sort((a, b) => b.openPriceGc - a.openPriceGc)
    return list
  }, [officialCases, officialSearch, officialSort])

  const filteredCustomCases = useMemo(() => {
    const q = customSearch.trim().toLowerCase()
    const list = customCases.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        (c.description ?? '').toLowerCase().includes(q),
    )
    if (customSort === 'price-asc') return [...list].sort((a, b) => a.openPriceGc - b.openPriceGc)
    if (customSort === 'price-desc') return [...list].sort((a, b) => b.openPriceGc - a.openPriceGc)
    return list
  }, [customCases, customSearch, customSort])

  const activeOfficialCase = useMemo(
    () => officialCases.find((c) => c.id === selectedOfficialId) ?? officialCases[0],
    [officialCases, selectedOfficialId],
  )

  const activeCustomCase = useMemo(
    () => customCases.find((c) => c.id === selectedCustomId) ?? customCases[0],
    [customCases, selectedCustomId],
  )

  const activeUnboxCase = tab === 'custom' ? activeCustomCase : activeOfficialCase
  const activeUnboxTotalCost = round2((activeUnboxCase?.openPriceGc ?? 0) * unboxLanes)

  const activeUnboxIdleReelItems = useMemo(
    () => (activeUnboxCase ? buildReelItemsForCase(activeUnboxCase) : []),
    [activeUnboxCase],
  )

  // Armory Catalog (Market)
  const armoryCatalog = useMemo(
    () => buildArmoryCatalog(pricesIndex, [...officialCases, ...customCases]),
    [pricesIndex, officialCases, customCases],
  )

  const filteredMarketCatalog = useMemo(() => {
    const q = marketSearch.trim().toLowerCase()
    const filtered = armoryCatalog.filter((skin) => {
      if (!matchesMarketCategory(skin, marketCategory)) return false
      if (!q) return true
      return (
        skin.name.toLowerCase().includes(q) ||
        skin.weapon.toLowerCase().includes(q) ||
        (skin.phase ?? '').toLowerCase().includes(q)
      )
    })
    if (marketSort === 'price-asc') {
      return [...filtered].sort((a, b) => a.valueGc - b.valueGc)
    }
    if (marketSort === 'name') {
      return [...filtered].sort((a, b) => a.name.localeCompare(b.name))
    }
    return filtered // default already sorted high -> low
  }, [armoryCatalog, marketCategory, marketSearch, marketSort])

  const totalMarketPages = Math.max(1, Math.ceil(filteredMarketCatalog.length / MARKET_PAGE_SIZE))
  const pagedMarketCatalog = useMemo(() => {
    const safePage = Math.min(marketPage, totalMarketPages - 1)
    return filteredMarketCatalog.slice(
      safePage * MARKET_PAGE_SIZE,
      (safePage + 1) * MARKET_PAGE_SIZE,
    )
  }, [filteredMarketCatalog, marketPage, totalMarketPages])

  // Inventory Summary & Filtering
  const armoryTotalValue = useMemo(
    () => round2(inventory.reduce((sum, d) => sum + Math.max(0, Number(d.value ?? 0)), 0)),
    [inventory],
  )

  const visibleInventory = useMemo(() => {
    const q = invSearch.trim().toLowerCase()
    const filtered = inventory.filter((drop) => {
      const rk = rarityName(drop.rarity)
      const matchesFilter =
        invFilter === 'all' ||
        rk === invFilter ||
        (invFilter === 'rare' && Boolean(drop.meta?.isRare)) ||
        (invFilter === 'favorite' && Boolean(drop.meta?.favorite))
      const matchesSearch =
        !q ||
        `${drop.label ?? ''} ${drop.rarity ?? ''} ${String(drop.meta?.phase ?? '')}`
          .toLowerCase()
          .includes(q)
      return matchesFilter && matchesSearch
    })
    return [...filtered].sort((a, b) => {
      if (invSort === 'value') return Number(b.value ?? 0) - Number(a.value ?? 0)
      if (invSort === 'rarity') {
        return rarityTier(b.rarity) - rarityTier(a.rarity) || Number(b.value ?? 0) - Number(a.value ?? 0)
      }
      return b.createdAt - a.createdAt
    })
  }, [inventory, invFilter, invSearch, invSort])

  // -------------------------------------------------------------------------
  // Unbox Handler (Official & Custom EV Cases — 1x to 4x lanes)
  // -------------------------------------------------------------------------

  const handleUnboxCase = (targetCase: CsCaseDef) => {
    if (spinning || battleActive || !targetCase || !targetCase.items.length) return
    const totalCost = round2(targetCase.openPriceGc * unboxLanes)
    if (totalCost <= 0 || !placeStake(totalCost, game)) return

    const now = Date.now()
    const picks = Array.from({ length: unboxLanes }, (_, laneIdx) => {
      const rolled = rollCaseDrop(
        targetCase,
        `cases:unbox:${targetCase.id}:l${laneIdx}:${now}`,
        pricesIndex,
      )
      const itemIdx = Math.max(
        0,
        targetCase.items.findIndex((it) => it.id === rolled.item.id),
      )
      const drop = rolledDropToCaseDrop(rolled, targetCase.id)
      const laneReelItems = buildReelItemsForCase(targetCase, { index: itemIdx, rolled })
      return { drop, rolled, reelIndex: itemIdx, reelItems: laneReelItems }
    })

    setUnboxReveals(picks)
    setSoldRevealIds(new Set())
    setKeptRevealIds(new Set())
    setSpinNonce((n) => n + 1)
    setSpinning(true)
    playSound('caseOpen')

    const spinMs = quick ? 480 : 2350
    scheduleTimer(() => {
      setSpinning(false)
      picks.forEach((p) => addCaseDrop(p.drop))

      const totalReturn = round2(picks.reduce((sum, p) => sum + p.rolled.valueGc, 0))
      const hasKnife = picks.some((p) => p.rolled.isRare || /★/.test(p.rolled.name))
      const hasHighRarity = picks.some((p) => rarityTier(p.rolled.rarity) >= 5)
      const mult = totalCost > 0 ? round2(totalReturn / totalCost) : 0

      playSound(hasKnife ? 'caseKnife' : hasHighRarity || mult >= 2 ? 'caseRare' : 'drop')
      if (hasKnife || hasHighRarity || mult >= 1.8) {
        confetti({ particleCount: hasKnife ? 130 : 80, spread: 75, origin: { y: 0.55 } })
      }
      if (hasKnife || mult >= 2.5) {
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
          caseId: targetCase.id,
          lanes: unboxLanes,
          drops: picks.map((p) => p.drop.label),
        },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 12))
    }, spinMs)
  }

  const sellRevealDrop = (drop: CaseDrop) => {
    if (soldRevealIds.has(drop.id)) return
    const val = round2(Number(drop.value ?? 0))
    updateCaseInventory((items) => items.filter((it) => it.id !== drop.id))
    if (val > 0) creditReturn(val, game, { action: 'sell-reveal', item: drop.label })
    setSoldRevealIds((prev) => new Set(prev).add(drop.id))
    playSound('cashout')
  }

  const sellAllUnsoldReveals = () => {
    if (spinning || !unboxReveals.length) return
    const unsold = unboxReveals.filter((r) => !soldRevealIds.has(r.drop.id))
    if (!unsold.length) return
    const ids = new Set(unsold.map((u) => u.drop.id))
    const credit = round2(unsold.reduce((sum, u) => sum + Number(u.drop.value ?? 0), 0))
    updateCaseInventory((items) => items.filter((it) => !ids.has(it.id)))
    if (credit > 0) creditReturn(credit, game, { action: 'sell-all-reveals', count: unsold.length })
    setSoldRevealIds((prev) => {
      const next = new Set(prev)
      ids.forEach((id) => next.add(id))
      return next
    })
    playSound('cashout')
  }

  // -------------------------------------------------------------------------
  // Case Battles v2 Queue & Execution
  // -------------------------------------------------------------------------

  const battleTotalEntry = useMemo(
    () => round2(battleQueue.reduce((sum, c) => sum + c.openPriceGc, 0)),
    [battleQueue],
  )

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

  const applyBattlePreset = (preset: 'budget' | 'knife' | 'doppler') => {
    if (battleActive) return
    const allCustom = customCases
    const allOfficial = officialCases
    const findC = (id: string) =>
      allCustom.find((c) => c.id === id) ?? allOfficial.find((c) => c.id === id)

    if (preset === 'budget') {
      const next = [
        findC('budget-1gc'),
        findC('budget-1gc'),
        findC('sidearm-3gc'),
        findC('crate-4904'),
      ].filter((x): x is CsCaseDef => Boolean(x))
      if (next.length) setBattleQueue(next)
      setBattleRuleset('standard')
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
    } else {
      const next = [
        findC('crate-4904'),
        findC('crate-4089'),
        findC('doppler-gem-hunt'),
        findC('doppler-gem-hunt'),
      ].filter((x): x is CsCaseDef => Boolean(x))
      if (next.length) setBattleQueue(next)
      setBattleRuleset('terminal')
    }
    playSound('click')
  }

  const startBattleV2 = () => {
    if (battleActive || spinning || battleQueue.length === 0) return
    const queueSnapshot = [...battleQueue]
    const totalEntry = round2(queueSnapshot.reduce((sum, c) => sum + c.openPriceGc, 0))
    if (totalEntry <= 0 || !placeStake(totalEntry, game)) return

    const activeFormat = battleFormat
    const activeRuleset = battleRuleset
    const initialSeats = buildSeatsForFormat(activeFormat)

    setBattleResolution(null)
    setBattleJackpotPhase(null)
    setBattlePotSold(false)
    setBattleSeats(initialSeats)
    setBattleRoundIndex(0)
    setBattleActive(true)

    const finalizeBattle = (finalSeats: CaseBattleV2Seat[]) => {
      const resolution = resolveCaseBattleV2(finalSeats, {
        format: activeFormat,
        ruleset: activeRuleset,
        rngScope: `cases:battle:v2:jackpot:${Date.now()}`,
      })

      const applySettlement = () => {
        setBattleResolution(resolution)
        setBattleActive(false)
        const mult = totalEntry > 0 ? round2(resolution.humanPayout / totalEntry) : 0

        if (resolution.isGroupSplit) {
          if (resolution.humanPayout > 0) {
            creditReturn(resolution.humanPayout, game, {
              mode: 'battle-v2',
              format: activeFormat,
              ruleset: activeRuleset,
              pot: resolution.totalPot,
            })
          }
          playSound(resolution.humanPayout >= totalEntry ? 'bigwin' : 'win')
          if (resolution.humanPayout >= totalEntry) {
            setBigWinBanner({ amount: resolution.humanPayout, multiplier: mult })
          }
        } else if (resolution.humanWon && resolution.humanPayout > 0) {
          if (resolution.winnerIds.length === 1 && resolution.potDrops.length > 0) {
            // Solo outright human victory: add all battle pot skins directly to Armory!
            resolution.potDrops.forEach((drop) => addCaseDrop(drop))
          } else {
            // Team or tie split: credit exact human GC share
            creditReturn(resolution.humanPayout, game, {
              mode: 'battle-v2',
              format: activeFormat,
              ruleset: activeRuleset,
              pot: resolution.totalPot,
            })
          }
          playSound('bigwin')
          confetti({ particleCount: 120, spread: 80, origin: { y: 0.52 } })
          setBigWinBanner({ amount: resolution.humanPayout, multiplier: mult })
        } else {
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
            mode: 'battle-v2',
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

      const spinDuration = quick ? 480 : 1900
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
        const anyRare = picks.some((p) => p.rolled.isRare || rarityTier(p.rolled.rarity) >= 5)
        playSound(anyRare ? 'caseRare' : 'drop')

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
    const ids = new Set(battleResolution.potDrops.map((d) => d.id))
    const owned = inventory.filter((d) => ids.has(d.id))
    if (!owned.length) {
      setBattlePotSold(true)
      return
    }
    const credit = round2(owned.reduce((sum, d) => sum + Number(d.value ?? 0), 0))
    updateCaseInventory((items) => items.filter((it) => !ids.has(it.id)))
    if (credit > 0) creditReturn(credit, game, { action: 'sell-battle-pot', count: owned.length })
    setBattlePotSold(true)
    playSound('cashout')
  }

  // -------------------------------------------------------------------------
  // Skin Armory & Market Actions
  // -------------------------------------------------------------------------

  const sellSingleInventoryDrop = (drop: CaseDrop) => {
    const val = round2(Number(drop.value ?? 0))
    updateCaseInventory((items) => items.filter((it) => it.id !== drop.id))
    setSelectedInvIds((prev) => {
      const next = new Set(prev)
      next.delete(drop.id)
      return next
    })
    setTradeSelectedIds((prev) => prev.filter((id) => id !== drop.id))
    if (val > 0) creditReturn(val, game, { action: 'armory-sell', item: drop.label })
    playSound('cashout')
  }

  const sellSelectedInventory = () => {
    if (selectedInvIds.size === 0) return
    const toSell = inventory.filter((d) => selectedInvIds.has(d.id))
    if (!toSell.length) return
    const credit = round2(toSell.reduce((sum, d) => sum + Number(d.value ?? 0), 0))
    updateCaseInventory((items) => items.filter((it) => !selectedInvIds.has(it.id)))
    setSelectedInvIds(new Set())
    setTradeSelectedIds((prev) => prev.filter((id) => !selectedInvIds.has(id)))
    if (credit > 0) creditReturn(credit, game, { action: 'armory-sell-selected', count: toSell.length })
    playSound('cashout')
  }

  const sellAllArmory = () => {
    const sellable = visibleInventory.filter((d) => !d.meta?.favorite)
    if (!sellable.length) return
    const ids = new Set(sellable.map((d) => d.id))
    const credit = round2(sellable.reduce((sum, d) => sum + Number(d.value ?? 0), 0))
    updateCaseInventory((items) => items.filter((it) => !ids.has(it.id)))
    setSelectedInvIds(new Set())
    setTradeSelectedIds((prev) => prev.filter((id) => !ids.has(id)))
    if (credit > 0) creditReturn(credit, game, { action: 'armory-sell-all', count: sellable.length })
    playSound('cashout')
  }

  const toggleFavoriteDrop = (dropId: string) => {
    updateCaseInventory((items) =>
      items.map((it) =>
        it.id === dropId
          ? { ...it, meta: { ...(it.meta ?? {}), favorite: !it.meta?.favorite } }
          : it,
      ),
    )
    playSound('click')
  }

  const acquireMarketSkin = (skin: ArmorySkinEntry, chosenWear: WearShort) => {
    const wearPrice = skin.phase
      ? skin.valueGc
      : resolveSkinValueGc(
          {
            name: skin.name,
            valueGc: skin.valueGc,
            medianValueGc: skin.valueGc,
            wearPrices: skin.wears,
            stWearPrices: skin.st,
            dopplerPrices: skin.doppler,
          },
          chosenWear,
          skin.statTrak,
          skin.phase,
          pricesIndex,
        )
    const cost = round2(Math.max(0.01, wearPrice))
    if (!placeStake(cost, game)) return

    const [bandLo, bandHi] = WEAR_BANDS[chosenWear]
    const lo = Math.max(skin.minFloat, bandLo)
    const hi = Math.min(skin.maxFloat, bandHi)
    const floatVal =
      hi > lo
        ? Math.round(nextRange(`armory:acquire:${skin.id}:${Date.now()}`, lo, hi) * 1_000_000) /
          1_000_000
        : Math.round(
            nextRange(`armory:acquire:${skin.id}:${Date.now()}`, skin.minFloat, skin.maxFloat) *
              1_000_000,
          ) / 1_000_000
    const wearInfo = WEAR_META[chosenWear] ?? formatFloatWear(floatVal)
    const receipt = nextRoll(`armory:acquire:${skin.id}`)
    const rolled: RolledSkinDrop = {
      item: {
        id: skin.id,
        name: skin.name,
        image: skin.image,
        rarity: skin.rarity,
        color: skin.color,
        isRare: skin.isRare,
        minFloat: skin.minFloat,
        maxFloat: skin.maxFloat,
        statTrak: skin.statTrak,
        isDoppler: skin.isDoppler,
        medianValueGc: cost,
        valueGc: cost,
        wear: chosenWear,
        phase: skin.phase,
      },
      name: skin.name,
      image: skin.image,
      rarity: skin.rarity,
      color: skin.color,
      isRare: skin.isRare,
      floatValue: floatVal,
      wear: wearInfo.wear,
      wearShort: wearInfo.wearShort,
      wearBadgeColor: wearInfo.badgeColor,
      statTrak: skin.statTrak,
      phase: skin.phase,
      valueGc: cost,
      fairness: receipt,
    }
    const drop = rolledDropToCaseDrop(rolled, 'armory-market')
    addCaseDrop(drop)
    playSound('caseRare')
    setMarketAcquiredBanner(`Acquired ${drop.label} for ${formatCredits(cost)}!`)
    scheduleTimer(() => setMarketAcquiredBanner(null), 3200)
  }

  // -------------------------------------------------------------------------
  // Trade-Up Contract (Authentic CS2 Float Formula + Real Buff163 Outcomes)
  // -------------------------------------------------------------------------

  const tradeEligibleInventory = useMemo(
    () => inventory.filter((d) => !d.meta?.archived && rarityTier(d.rarity) < 6),
    [inventory],
  )

  const selectedTradeDrops = useMemo(
    () =>
      tradeSelectedIds
        .map((id) => inventory.find((d) => d.id === id))
        .filter((d): d is CaseDrop => Boolean(d)),
    [inventory, tradeSelectedIds],
  )

  const tradeEvaluation = useMemo(
    () => evaluateTradeUpContract(selectedTradeDrops),
    [selectedTradeDrops],
  )

  const tradeAvgInputFloat = useMemo(() => {
    if (!selectedTradeDrops.length) return 0
    const sum = selectedTradeDrops.reduce((acc, d) => acc + extractDropFloat(d), 0)
    return Math.round((sum / selectedTradeDrops.length) * 1_000_000) / 1_000_000
  }, [selectedTradeDrops])

  const tradeInputTotalGc = useMemo(
    () => round2(selectedTradeDrops.reduce((sum, d) => sum + Number(d.value ?? 0), 0)),
    [selectedTradeDrops],
  )

  const tradePossibleOutcomes = useMemo(() => {
    if (!tradeEvaluation.valid) return []
    const targetRarity = tradeEvaluation.targetRarity
    const avgInputVal = tradeInputTotalGc / 5

    // Pull real Buff163 non-rare skins matching the next rarity tier
    const candidates = armoryCatalog.filter(
      (s) => !s.isRare && !s.phase && rarityName(s.rarity) === targetRarity,
    )
    const fallbackPool =
      candidates.length > 0
        ? candidates
        : armoryCatalog.filter((s) => rarityTier(s.rarity) >= tradeEvaluation.targetTier)

    // Pick a balanced set of up to 8 real skins centered around plausible contract values
    const scored = fallbackPool
      .map((skin) => {
        const projectedFloat = computeTradeUpFloat(
          tradeAvgInputFloat,
          skin.minFloat,
          skin.maxFloat,
        )
        const wearInfo = formatFloatWear(projectedFloat)
        const valueGc = resolveSkinValueGc(
          {
            name: skin.name,
            valueGc: skin.valueGc,
            medianValueGc: skin.valueGc,
            wearPrices: skin.wears,
            stWearPrices: skin.st,
            dopplerPrices: skin.doppler,
          },
          wearInfo.wearShort,
          false,
          undefined,
          pricesIndex,
        )
        return { skin, projectedFloat, wearInfo, valueGc }
      })
      .filter((entry) => entry.valueGc > 0)

    if (!scored.length) return []

    // Sort by closeness to realistic contract value band (0.6x–4x total input)
    const targetCenter = Math.max(1, avgInputVal * 5.2)
    const near = [...scored]
      .sort(
        (a, b) =>
          Math.abs(Math.log(Math.max(0.1, a.valueGc) / targetCenter)) -
          Math.abs(Math.log(Math.max(0.1, b.valueGc) / targetCenter)),
      )
      .slice(0, 8)
      .sort((a, b) => b.valueGc - a.valueGc)

    const pct = round2(100 / near.length)
    return near.map((entry) => ({ ...entry, pct }))
  }, [armoryCatalog, pricesIndex, tradeAvgInputFloat, tradeEvaluation, tradeInputTotalGc])

  const tradeExpectedEvGc = useMemo(() => {
    if (!tradePossibleOutcomes.length) return 0
    return round2(
      tradePossibleOutcomes.reduce((sum, o) => sum + o.valueGc, 0) / tradePossibleOutcomes.length,
    )
  }, [tradePossibleOutcomes])

  const toggleTradeSelect = (dropId: string) => {
    setTradeReveal(null)
    setTradeSelectedIds((prev) => {
      if (prev.includes(dropId)) return prev.filter((id) => id !== dropId)
      if (prev.length >= 5) return prev
      return [...prev, dropId]
    })
  }

  const autoFillTradeUp = () => {
    setTradeReveal(null)
    const lowest = [...tradeEligibleInventory]
      .sort((a, b) => rarityTier(a.rarity) - rarityTier(b.rarity) || Number(a.value ?? 0) - Number(b.value ?? 0))
      .slice(0, 5)
    setTradeSelectedIds(lowest.map((d) => d.id))
    playSound('click')
  }

  const forgeTradeUpContract = () => {
    if (tradeForging || !tradeEvaluation.valid || !tradePossibleOutcomes.length) return
    const usedIds = new Set(tradeSelectedIds)
    const inputTotal = tradeInputTotalGc
    const outcomesSnapshot = [...tradePossibleOutcomes]
    const targetTierNum = tradeEvaluation.targetTier

    setTradeForging(true)
    setTradeReveal(null)
    playSound('caseOpen')

    scheduleTimer(() => {
      const pickIdx = nextInt(`cases:tradeup:${Date.now()}`, outcomesSnapshot.length)
      const chosen = outcomesSnapshot[pickIdx]
      const receipt = nextRoll('cases:tradeup:forge')

      const rolled: RolledSkinDrop = {
        item: {
          id: chosen.skin.id,
          name: chosen.skin.name,
          image: chosen.skin.image,
          rarity: chosen.skin.rarity,
          color: chosen.skin.color,
          isRare: chosen.skin.isRare,
          minFloat: chosen.skin.minFloat,
          maxFloat: chosen.skin.maxFloat,
          medianValueGc: chosen.valueGc,
          valueGc: chosen.valueGc,
        },
        name: chosen.skin.name,
        image: chosen.skin.image,
        rarity: chosen.skin.rarity,
        color: chosen.skin.color,
        isRare: chosen.skin.isRare,
        floatValue: chosen.projectedFloat,
        wear: chosen.wearInfo.wear,
        wearShort: chosen.wearInfo.wearShort,
        wearBadgeColor: chosen.wearInfo.badgeColor,
        statTrak: false,
        valueGc: chosen.valueGc,
        fairness: receipt,
      }

      const forged = rolledDropToCaseDrop(rolled, 'trade-up-contract')
      forged.meta = {
        ...(forged.meta ?? {}),
        rarityTier: targetTierNum,
        forgedFrom: 5,
      }

      updateCaseInventory((items) => [...items.filter((it) => !usedIds.has(it.id)), forged])
      setTradeSelectedIds([])
      setTradeForging(false)
      setTradeReveal(forged)

      const mult = inputTotal > 0 ? round2(chosen.valueGc / inputTotal) : 1
      playSound(chosen.valueGc >= inputTotal ? 'caseRare' : 'drop')
      if (chosen.valueGc >= inputTotal) {
        confetti({ particleCount: 95, spread: 75, origin: { y: 0.55 } })
      }
      if (mult >= 2) {
        setBigWinBanner({ amount: chosen.valueGc, multiplier: mult })
      }

      setResults((prev) =>
        [
          {
            id: `tradeup-${Date.now()}`,
            game,
            stake: inputTotal,
            payout: chosen.valueGc,
            net: round2(chosen.valueGc - inputTotal),
            multiplier: mult,
            won: chosen.valueGc >= inputTotal,
            createdAt: Date.now(),
            meta: { mode: 'tradeup', forged: forged.label, avgFloat: tradeAvgInputFloat },
          },
          ...prev,
        ].slice(0, 12),
      )
    }, quick ? 450 : 1200)
  }

  // -------------------------------------------------------------------------
  // Daily Free Cases (VIP-Tiered)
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

    let accepted = true
    if (typeof storeClaimDailyCase === 'function') {
      accepted = storeClaimDailyCase(rank, drop)
    } else {
      addCaseDrop(drop)
    }

    if (!accepted) return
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
    if (tab === 'official' || tab === 'custom') {
      if (activeUnboxCase) handleUnboxCase(activeUnboxCase)
      return
    }
    setTab('official')
    if (activeOfficialCase) handleUnboxCase(activeOfficialCase)
  }

  // -------------------------------------------------------------------------
  // Render Helpers: Active Case Unbox Stage (Official & Custom EV)
  // -------------------------------------------------------------------------

  const renderCaseUnboxStage = (mode: 'official' | 'custom') => {
    const isCustom = mode === 'custom'
    const casesList = isCustom ? filteredCustomCases : filteredOfficialCases
    const activeCase = isCustom ? activeCustomCase : activeOfficialCase
    const searchVal = isCustom ? customSearch : officialSearch
    const setSearchVal = isCustom ? setCustomSearch : setOfficialSearch
    const sortVal = isCustom ? customSort : officialSort
    const setSortVal = isCustom ? setCustomSort : setOfficialSort
    const setSelectedId = isCustom ? setSelectedCustomId : setSelectedOfficialId

    const evStats = activeCase ? computeCaseEv(activeCase, pricesIndex) : { evGc: 0, rtpPct: 0 }
    const totalCost = round2((activeCase?.openPriceGc ?? 0) * unboxLanes)
    const canAfford = balance >= totalCost
    const unsoldRevealsValue = round2(
      unboxReveals
        .filter((r) => !soldRevealIds.has(r.drop.id))
        .reduce((sum, r) => sum + Number(r.drop.value ?? 0), 0),
    )

    return (
      <div className="space-y-4">
        {/* Top Active Case Theater */}
        {activeCase && (
          <div className="rounded-2xl border border-[#2f4553] bg-[radial-gradient(ellipse_at_top,rgba(0,231,1,0.08),transparent_60%),#0e1d29] p-4 shadow-xl">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              {/* Case Identity */}
              <div className="flex items-center gap-3.5">
                <SkinThumb
                  src={activeCase.image}
                  alt={activeCase.name}
                  rarity={isCustom ? 'legendary' : 'rare'}
                  accentHex={isCustom ? '#00e701' : '#38bdf8'}
                  size={74}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-lg font-black tracking-tight text-white">
                      {activeCase.name}
                    </h2>
                    {isCustom ? (
                      <span className="rounded-md border border-[#00e701]/45 bg-[#00e701]/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#00e701]">
                        {Math.round(activeCase.rtpPct ?? evStats.rtpPct)}% RTP
                      </span>
                    ) : (
                      <span className="rounded-md border border-sky-400/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-sky-300">
                        {activeCase.category === 'souvenir' ? 'Souvenir Odds' : 'Valve Odds'}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    {isCustom ? (
                      <>
                        Calibrated EV:{' '}
                        <span className="font-bold text-slate-200">
                          {formatCredits(activeCase.evGc ?? evStats.evGc)}
                        </span>{' '}
                        · {activeCase.items.length} real Buff163 finishes
                      </>
                    ) : activeCase.category === 'souvenir' ? (
                      <>
                        Buff163 Ref Souvenir Package · No key required · {activeCase.items.length}{' '}
                        skins
                      </>
                    ) : (
                      <>
                        Buff163 Ref: Crate {formatCredits(activeCase.casePriceGc ?? 0)} + Key{' '}
                        {formatCredits(activeCase.keyPriceGc ?? 2.5)} · {activeCase.items.length}{' '}
                        finishes
                      </>
                    )}
                  </p>
                </div>
              </div>

              {/* Lane Count + Inspector + Unbox CTA */}
              <div className="flex flex-wrap items-center gap-2">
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
                  {spinning
                    ? 'Unboxing…'
                    : `Unbox ${unboxLanes}× · ${formatCredits(totalCost)}`}
                </button>
              </div>
            </div>

            {/* Smooth GPU Horizontal Reels (1x to 4x lanes) */}
            <div
              className={`mt-4 grid gap-2.5 ${
                unboxLanes >= 3 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
              }`}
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

            {/* Rich Skin Drop Result Cards */}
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
                          round2(
                            unboxReveals.reduce((s, r) => s + r.rolled.valueGc, 0),
                          ),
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
                    {unboxReveals.map(({ drop, rolled }) => {
                      const isSold = soldRevealIds.has(drop.id)
                      const isKept = keptRevealIds.has(drop.id)
                      const rk = rarityName(rolled.rarity)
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
                              size={66}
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
                                statTrak={rolled.statTrak}
                                phase={rolled.phase}
                              />
                              <FloatBar
                                floatValue={rolled.floatValue}
                                minFloat={rolled.item.minFloat}
                                maxFloat={rolled.item.maxFloat}
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-2.5">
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
                                  {isKept ? 'Saved in Armory' : 'Keep in Armory'}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => sellRevealDrop(drop)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-400/45 bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-300 transition hover:bg-amber-500/25"
                                >
                                  <Coins className="h-3.5 w-3.5" />
                                  Sell for GC
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    navigate('/upgrader', { state: { selectedDropId: drop.id } })
                                  }
                                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/50 bg-fuchsia-500/15 px-2.5 py-1 text-xs font-bold text-fuchsia-200 transition hover:bg-fuchsia-500/25"
                                >
                                  Upgrade Skin
                                  <ArrowUpRight className="h-3.5 w-3.5" />
                                </button>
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

        {/* Case Selector Header (Search & Sort) */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-300">
              {isCustom
                ? `Custom EV Cases (${casesList.length} · 95% RTP)`
                : `Official CS2 Cases (${casesList.length} · Buff163 Ref)`}
            </h3>
            {!datasetsReady && (
              <span className="text-[11px] text-slate-500">Syncing Buff163 data…</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchVal}
                onChange={(e) => setSearchVal(e.target.value)}
                placeholder="Filter cases…"
                className="w-40 rounded-lg border border-[#2f4553] bg-[#0b1822] py-1.5 pr-2.5 pl-8 text-xs text-white placeholder-slate-500 focus:border-[#00e701] focus:outline-none sm:w-48"
              />
            </div>

            <select
              aria-label="Sort cases"
              value={sortVal}
              onChange={(e) =>
                setSortVal(e.target.value as 'featured' | 'price-asc' | 'price-desc')
              }
              className="rounded-lg border border-[#2f4553] bg-[#0b1822] px-2.5 py-1.5 text-xs font-bold text-slate-200 focus:border-[#00e701] focus:outline-none"
            >
              <option value="price-asc">Price: Low → High</option>
              <option value="price-desc">Price: High → Low</option>
              <option value="featured">Featured Order</option>
            </select>
          </div>
        </div>

        {/* Case Catalog Grid */}
        <div className="grid max-h-[320px] grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-4">
          {casesList.map((c) => {
            const selected = activeCase?.id === c.id
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setSelectedId(c.id)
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
                    {c.items.length} skins
                  </span>
                  {isCustom ? (
                    <span className="font-black text-[#00e701]">
                      {Math.round(c.rtpPct ?? 95)}% RTP
                    </span>
                  ) : c.category === 'souvenir' ? (
                    <span className="font-black text-amber-300">Souvenir</span>
                  ) : (
                    <span className="font-bold text-sky-300">Valve</span>
                  )}
                </div>

                <SkinThumb
                  src={c.image}
                  alt={c.name}
                  rarity={isCustom ? 'legendary' : 'rare'}
                  accentHex={selected ? '#00e701' : isCustom ? '#d32ce6' : '#38bdf8'}
                  size={62}
                />

                <p className="line-clamp-2 min-h-[2rem] text-xs font-extrabold leading-tight text-white">
                  {c.name}
                </p>

                <div className="mt-auto flex w-full items-center justify-between border-t border-white/10 pt-1.5 text-[11px]">
                  <span className="font-mono font-black text-[#00e701] tabular-nums">
                    {formatCredits(c.openPriceGc)}
                  </span>
                  {isCustom && typeof c.evGc === 'number' ? (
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

        {/* Active Case Contents Preview */}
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
                        <span style={{ color: item.color }}>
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
                        {item.wear && (
                          <span
                            className="rounded px-1 text-[9px] font-black"
                            style={{
                              color: WEAR_META[item.wear].badgeColor,
                              backgroundColor: `${WEAR_META[item.wear].badgeColor}20`,
                            }}
                          >
                            {item.wear}
                          </span>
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
  // Render: Case Battles v2 Tab
  // -------------------------------------------------------------------------

  const renderCaseBattlesTab = () => {
    const pickerSource = battlePickerMode === 'custom' ? customCases : officialCases
    const pickerFiltered = pickerSource.filter(
      (c) =>
        !battlePickerSearch.trim() ||
        c.name.toLowerCase().includes(battlePickerSearch.trim().toLowerCase()),
    )

    const currentRoundCase =
      battleQueue[Math.max(0, Math.min(battleQueue.length - 1, battleRoundIndex - 1))]
    const isTerminalFinalRound =
      battleActive &&
      battleRuleset === 'terminal' &&
      battleQueue.length > 0 &&
      battleRoundIndex === battleQueue.length
    const runningPot = round2(battleSeats.reduce((s, seat) => s + seat.totalValue, 0))

    return (
      <div className="space-y-4">
        {/* Battle Configuration & Multi-Case Queue Builder */}
        <div className="rounded-2xl border border-[#2f4553] bg-[#0e1d29] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-base font-black text-white">
                <Swords className="h-4 w-4 text-[#00e701]" />
                Case Battles v2 · CSGORoll Ruleset
              </h2>
              <p className="text-xs text-slate-400">
                Mix up to {MAX_BATTLE_QUEUE} Official & Custom EV cases across 6 formats and 4
                rulesets.
              </p>
            </div>

            {/* One-Click Presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={battleActive}
                onClick={() => applyBattlePreset('budget')}
                className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
              >
                Budget Mix
              </button>
              <button
                type="button"
                disabled={battleActive}
                onClick={() => applyBattlePreset('knife')}
                className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-bold text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-50"
              >
                High-Roller Knife Duel
              </button>
              <button
                type="button"
                disabled={battleActive}
                onClick={() => applyBattlePreset('doppler')}
                className="rounded-lg border border-fuchsia-400/40 bg-fuchsia-500/10 px-2.5 py-1 text-[11px] font-bold text-fuchsia-300 transition hover:bg-fuchsia-500/20 disabled:opacity-50"
              >
                Doppler Terminal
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
                    { id: '1v1v1', label: '1v1v1' },
                    { id: '1v1v1v1', label: '1v1v1v1' },
                    { id: '2v2', label: '2v2 Team' },
                    { id: '2v2v2', label: '2v2v2' },
                    { id: 'group', label: 'Group / Share' },
                  ] as const
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    disabled={battleActive}
                    onClick={() => {
                      setBattleFormat(fmt.id)
                      playSound('click')
                    }}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                      battleFormat === fmt.id
                        ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                        : 'border-[#2f4553] bg-[#0a1620] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-[11px] font-black uppercase tracking-wider text-slate-400">
                Battle Ruleset
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'standard', label: 'Standard', desc: 'Highest total wins' },
                    { id: 'cursed', label: 'Cursed (Crazy)', desc: 'Lowest total wins' },
                    { id: 'terminal', label: 'Terminal', desc: 'Final round decides all' },
                    { id: 'jackpot', label: 'Jackpot Wheel', desc: 'Weighted ticket wheel' },
                  ] as const
                ).map((rule) => (
                  <button
                    key={rule.id}
                    type="button"
                    disabled={battleActive}
                    title={rule.desc}
                    onClick={() => {
                      setBattleRuleset(rule.id)
                      playSound('click')
                    }}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                      battleRuleset === rule.id
                        ? rule.id === 'cursed'
                          ? 'border-rose-400 bg-rose-500/20 text-rose-200'
                          : rule.id === 'terminal'
                            ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                            : rule.id === 'jackpot'
                              ? 'border-fuchsia-400 bg-fuchsia-500/20 text-fuchsia-200'
                              : 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                        : 'border-[#2f4553] bg-[#0a1620] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {rule.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Battle Queue Strip */}
          <div className="rounded-xl border border-[#2f4553]/80 bg-[#09151f] p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-black uppercase tracking-wider text-slate-300">
                Battle Case Queue ({battleQueue.length}/{MAX_BATTLE_QUEUE}) · Entry:{' '}
                <span className="font-mono text-[#00e701]">{formatCredits(battleTotalEntry)}</span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={battleActive || battleQueue.length >= MAX_BATTLE_QUEUE}
                  onClick={() => setBattlePickerOpen((o) => !o)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-500/15 px-2.5 py-1 text-xs font-bold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {battlePickerOpen ? 'Hide Picker' : 'Add Cases'}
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
                  onClick={startBattleV2}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#00e701] px-4 py-1.5 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_20px_rgba(0,231,1,0.25)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Swords className="h-3.5 w-3.5" />
                  {battleActive
                    ? `Round ${battleRoundIndex}/${battleQueue.length}`
                    : `Start Battle · ${formatCredits(battleTotalEntry)}`}
                </button>
              </div>
            </div>

            {battleQueue.length === 0 ? (
              <p className="py-3 text-center text-xs text-slate-500">
                Add 1 to 10 Official or Custom EV cases above (or pick a preset) to launch a Case
                Battle.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {battleQueue.map((c, idx) => {
                  const isCurrent = battleActive && battleRoundIndex === idx + 1
                  const isDone = battleActive && battleRoundIndex > idx + 1
                  return (
                    <div
                      key={`${c.id}-${idx}`}
                      className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-xs ${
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
                        rarity={c.mode === 'custom' ? 'legendary' : 'rare'}
                        size={28}
                      />
                      <div className="max-w-[130px]">
                        <p className="truncate font-bold text-white">{c.name}</p>
                        <p className="font-mono text-[10px] text-[#00e701]">
                          {formatCredits(c.openPriceGc)}
                        </p>
                      </div>
                      {!battleActive && (
                        <button
                          type="button"
                          aria-label={`Remove ${c.name} from queue`}
                          onClick={() => removeCaseFromBattleQueue(idx)}
                          className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-rose-300"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* Collapsible Multi-Case Mix Picker */}
            {battlePickerOpen && !battleActive && (
              <div className="mt-3 space-y-2.5 border-t border-[#2f4553]/70 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-[#2f4553] bg-[#0c1a25] p-0.5">
                    <button
                      type="button"
                      onClick={() => setBattlePickerMode('custom')}
                      className={`rounded-md px-2.5 py-1 text-xs font-bold ${
                        battlePickerMode === 'custom'
                          ? 'bg-[#00e701] text-[#05180c]'
                          : 'text-slate-300'
                      }`}
                    >
                      Custom EV ({customCases.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBattlePickerMode('official')}
                      className={`rounded-md px-2.5 py-1 text-xs font-bold ${
                        battlePickerMode === 'official'
                          ? 'bg-sky-400 text-[#05180c]'
                          : 'text-slate-300'
                      }`}
                    >
                      Official ({officialCases.length})
                    </button>
                  </div>

                  <input
                    type="text"
                    value={battlePickerSearch}
                    onChange={(e) => setBattlePickerSearch(e.target.value)}
                    placeholder="Search cases to stack…"
                    className="w-48 rounded-lg border border-[#2f4553] bg-[#0c1a25] px-2.5 py-1 text-xs text-white placeholder-slate-500 focus:border-[#00e701] focus:outline-none"
                  />
                </div>

                <div className="grid max-h-48 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-4">
                  {pickerFiltered.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      disabled={battleQueue.length >= MAX_BATTLE_QUEUE}
                      onClick={() => addCaseToBattleQueue(c)}
                      className="flex items-center gap-2 rounded-lg border border-[#2f4553] bg-[#10212e] p-2 text-left transition hover:border-[#00e701] disabled:opacity-40"
                    >
                      <SkinThumb
                        src={c.image}
                        alt={c.name}
                        rarity={c.mode === 'custom' ? 'legendary' : 'rare'}
                        size={36}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-bold text-white">{c.name}</p>
                        <p className="font-mono text-[10px] font-black text-[#00e701]">
                          + {formatCredits(c.openPriceGc)}
                        </p>
                      </div>
                    </button>
                  ))}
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
              className="flex items-center justify-between gap-3 rounded-xl border-2 border-amber-400 bg-gradient-to-r from-amber-500/25 via-rose-500/25 to-amber-500/25 px-4 py-3 shadow-[0_0_28px_rgba(245,158,11,0.3)]"
            >
              <div className="flex items-center gap-2.5">
                <Flame className="h-5 w-5 animate-pulse text-amber-300" />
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

        {/* Active Battle Arena / Synchronized Multi-Lane Reels */}
        {battleSeats.length > 0 && (
          <div className="space-y-3">
            {/* Live Round Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2f4553] bg-[#0c1a25] px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2">
                <span className="rounded bg-[#00e701]/15 px-2 py-0.5 font-black text-[#00e701]">
                  Round {Math.max(1, battleRoundIndex)} / {Math.max(1, battleQueue.length)}
                </span>
                {currentRoundCase && (
                  <span className="font-bold text-white">{currentRoundCase.name}</span>
                )}
              </div>
              <div className="flex items-center gap-3">
                <span className="font-bold uppercase tracking-wider text-slate-400">
                  {battleFormat} · {battleRuleset}
                </span>
                <span className="font-mono text-sm font-black text-[#00e701] tabular-nums">
                  Total Pot: {formatCredits(runningPot)}
                </span>
              </div>
            </div>

            {/* Jackpot Wheel Overlay Phase */}
            {battleJackpotPhase && (
              <JackpotWheelVisual
                slices={battleJackpotPhase.slices}
                rollPct={battleJackpotPhase.rollPct}
                spinning={battleJackpotPhase.spinning}
              />
            )}

            {/* Seat Lanes Grid */}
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
                return (
                  <div
                    key={seat.id}
                    className={`flex flex-col gap-2.5 rounded-xl border p-3 transition ${
                      isWinner
                        ? 'border-[#00e701] bg-[#00e701]/10 shadow-[0_0_24px_rgba(0,231,1,0.18)]'
                        : seat.isHuman
                          ? 'border-sky-400/50 bg-[#10212e]'
                          : 'border-[#2f4553] bg-[#0c1a25]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-black ${
                            seat.isHuman
                              ? 'bg-[#00e701]/20 text-[#00e701]'
                              : 'bg-white/10 text-slate-200'
                          }`}
                        >
                          {seat.name}
                        </span>
                        {seat.team && (
                          <span className="rounded border border-sky-400/40 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-black text-sky-300">
                            Team {seat.team}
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
                        <p className="font-mono text-sm font-black text-[#00e701] tabular-nums">
                          {formatCredits(seat.totalValue)}
                        </p>
                        {battleRuleset === 'terminal' &&
                          typeof seat.lastRoundValue === 'number' && (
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

                    {/* Pulled Skins History for this Seat */}
                    {(seat.drops?.length ?? 0) > 0 && (
                      <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                        {(seat.drops ?? []).map((d) => {
                          const rk = rarityName(d.rarity)
                          const wearShort = extractDropWearShort(d)
                          const phase = extractDropPhase(d)
                          const st = extractDropStatTrak(d)
                          const flt = extractDropFloat(d)
                          return (
                            <div
                              key={d.id}
                              className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#08131c] p-1.5 text-[11px]"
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
                                  {String(d.meta?.name ?? d.label)}
                                </p>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                  <SkinBadges wearShort={wearShort} statTrak={st} phase={phase} />
                                  <span className="font-mono text-[9px] text-slate-400">
                                    {flt.toFixed(4)}
                                  </span>
                                </div>
                              </div>
                              <span className="shrink-0 font-mono font-black text-[#00e701] tabular-nums">
                                {formatCredits(Number(d.value ?? 0))}
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Battle Settlement Summary Banner */}
            {battleResolution && !battleActive && (
              <div
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${
                  battleResolution.humanWon
                    ? 'border-[#00e701] bg-[#00e701]/12'
                    : 'border-rose-500/45 bg-rose-500/10'
                }`}
              >
                <div>
                  <p className="text-sm font-black text-white">
                    {battleResolution.isGroupSplit
                      ? `Group Split Complete! Everyone receives ${formatCredits(battleResolution.payoutPerWinner)}`
                      : battleResolution.humanWon
                        ? battleResolution.winnerIds.length === 1
                          ? `Victory! ${battleResolution.potDrops.length} Battle Skins added to your Armory (${formatCredits(battleResolution.totalPot)})`
                          : `Team / Split Victory! ${formatCredits(battleResolution.humanPayout)} credited to Balance`
                        : `Battle Lost · Pot of ${formatCredits(battleResolution.totalPot)} claimed by opponent`}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-300">
                    Format: {battleResolution.format.toUpperCase()} · Ruleset:{' '}
                    {battleResolution.ruleset.toUpperCase()} · Total Pot:{' '}
                    {formatCredits(battleResolution.totalPot)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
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
                    onClick={startBattleV2}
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
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // Render: Skin Armory Tab (Your Armory + Browse Market)
  // -------------------------------------------------------------------------

  const renderArmoryTab = () => {
    const selectedTotalGc = round2(
      inventory
        .filter((d) => selectedInvIds.has(d.id))
        .reduce((sum, d) => sum + Number(d.value ?? 0), 0),
    )

    return (
      <div className="space-y-4">
        {/* Sub-Tab Switcher + Stats */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2f4553] bg-[#0e1d29] p-3.5">
          <div className="inline-flex rounded-xl border border-[#2f4553] bg-[#09151f] p-1">
            <button
              type="button"
              onClick={() => setArmorySubTab('owned')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-black transition ${
                armorySubTab === 'owned'
                  ? 'bg-[#00e701] text-[#05180c]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
              Your Armory ({inventory.length})
            </button>
            <button
              type="button"
              onClick={() => setArmorySubTab('market')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-black transition ${
                armorySubTab === 'market'
                  ? 'bg-sky-400 text-[#05180c]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              Browse Market ({armoryCatalog.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="rounded-lg border border-[#2f4553] bg-[#09151f] px-3 py-1.5 font-bold text-slate-300">
              Armory Value:{' '}
              <span className="font-mono font-black text-[#00e701]">
                {formatCredits(armoryTotalValue)}
              </span>
            </span>
            <Link
              to="/upgrader"
              className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/50 bg-fuchsia-500/15 px-3 py-1.5 font-bold text-fuchsia-200 transition hover:bg-fuchsia-500/25"
            >
              Open Skin Upgrader
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {armorySubTab === 'owned' ? (
          <div className="space-y-3">
            {/* Owned Armory Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={invSearch}
                    onChange={(e) => setInvSearch(e.target.value)}
                    placeholder="Search your skins…"
                    className="w-44 rounded-lg border border-[#2f4553] bg-[#0b1822] py-1.5 pr-2.5 pl-8 text-xs text-white placeholder-slate-500 focus:border-[#00e701] focus:outline-none"
                  />
                </div>
                <select
                  aria-label="Filter Armory rarity"
                  value={invFilter}
                  onChange={(e) => setInvFilter(e.target.value)}
                  className="rounded-lg border border-[#2f4553] bg-[#0b1822] px-2.5 py-1.5 text-xs font-bold text-slate-200"
                >
                  <option value="all">All Rarities</option>
                  <option value="rare">★ Knives & Gloves</option>
                  <option value="mythic">Covert</option>
                  <option value="legendary">Classified</option>
                  <option value="epic">Restricted</option>
                  <option value="favorite">Favorites ★</option>
                </select>
                <select
                  aria-label="Sort Armory"
                  value={invSort}
                  onChange={(e) => setInvSort(e.target.value as 'value' | 'rarity' | 'recent')}
                  className="rounded-lg border border-[#2f4553] bg-[#0b1822] px-2.5 py-1.5 text-xs font-bold text-slate-200"
                >
                  <option value="value">Value: High → Low</option>
                  <option value="rarity">Rarity Tier</option>
                  <option value="recent">Newest First</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedInvIds.size > 0 && (
                  <button
                    type="button"
                    onClick={sellSelectedInventory}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 text-xs font-black text-amber-200 hover:bg-amber-500/30"
                  >
                    <Coins className="h-3.5 w-3.5" />
                    Sell Selected ({selectedInvIds.size} · {formatCredits(selectedTotalGc)})
                  </button>
                )}
                {visibleInventory.length > 0 && (
                  <button
                    type="button"
                    onClick={sellAllArmory}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/45 bg-rose-500/15 px-3 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/25"
                  >
                    Sell All for GC
                  </button>
                )}
              </div>
            </div>

            {visibleInventory.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#2f4553] bg-[#0b1822] p-10 text-center">
                <Shield className="mx-auto mb-2 h-8 w-8 text-slate-500" />
                <p className="text-sm font-bold text-slate-300">Your Skin Armory is empty</p>
                <p className="mt-1 text-xs text-slate-500">
                  Unbox Official or Custom EV cases, win a Case Battle, or acquire skins in Browse
                  Market.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {visibleInventory.map((drop) => {
                  const rk = rarityName(drop.rarity)
                  const accent = extractDropColor(drop)
                  const flt = extractDropFloat(drop)
                  const wearShort = extractDropWearShort(drop)
                  const st = extractDropStatTrak(drop)
                  const phase = extractDropPhase(drop)
                  const isChecked = selectedInvIds.has(drop.id)
                  const isFav = Boolean(drop.meta?.favorite)
                  return (
                    <div
                      key={drop.id}
                      className={`flex flex-col justify-between gap-2.5 rounded-xl border p-3 transition ${
                        isChecked
                          ? 'border-[#00e701] bg-[#00e701]/10'
                          : 'border-[#2f4553] bg-[#0e1d29]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          aria-label={`Select ${drop.label}`}
                          checked={isChecked}
                          onChange={() =>
                            setSelectedInvIds((prev) => {
                              const next = new Set(prev)
                              if (next.has(drop.id)) next.delete(drop.id)
                              else next.add(drop.id)
                              return next
                            })
                          }
                          className="mt-1 h-4 w-4 accent-[#00e701]"
                        />
                        <SkinThumb
                          src={String(drop.meta?.image ?? '')}
                          alt={drop.label}
                          rarity={rk}
                          accentHex={accent}
                          size={54}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-start justify-between gap-1">
                            <p className="truncate text-xs font-extrabold text-white">
                              {String(drop.meta?.name ?? drop.label)}
                            </p>
                            <button
                              type="button"
                              aria-label="Favorite skin"
                              onClick={() => toggleFavoriteDrop(drop.id)}
                              className={`shrink-0 ${
                                isFav ? 'text-amber-300' : 'text-slate-600 hover:text-amber-300'
                              }`}
                            >
                              <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
                            </button>
                          </div>
                          <SkinBadges wearShort={wearShort} statTrak={st} phase={phase} />
                          <FloatBar floatValue={flt} compact />
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-mono text-[10px] text-slate-400">
                              {flt.toFixed(4)}
                            </span>
                            <span className="font-mono font-black text-[#00e701] tabular-nums">
                              {formatCredits(Number(drop.value ?? 0))}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2">
                        <button
                          type="button"
                          onClick={() => sellSingleInventoryDrop(drop)}
                          className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-200 hover:bg-amber-500/25"
                        >
                          Sell for GC
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            navigate('/upgrader', { state: { selectedDropId: drop.id } })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/45 bg-fuchsia-500/15 px-2.5 py-1 text-[11px] font-bold text-fuchsia-200 hover:bg-fuchsia-500/25"
                        >
                          Send to Upgrader
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {/* Browse Market Filters */}
            {marketAcquiredBanner && (
              <div className="rounded-xl border border-[#00e701]/50 bg-[#00e701]/15 px-3.5 py-2 text-xs font-bold text-[#00e701]">
                {marketAcquiredBanner}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'knives', label: 'Knives ★' },
                    { id: 'gloves', label: 'Gloves' },
                    { id: 'rifles', label: 'Rifles' },
                    { id: 'awp', label: 'AWP' },
                    { id: 'pistols', label: 'Pistols' },
                    { id: 'doppler', label: 'Doppler Gems' },
                  ] as const
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setMarketCategory(cat.id)
                      setMarketPage(0)
                    }}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                      marketCategory === cat.id
                        ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                        : 'border-[#2f4553] bg-[#0b1822] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={marketSearch}
                    onChange={(e) => {
                      setMarketSearch(e.target.value)
                      setMarketPage(0)
                    }}
                    placeholder="Search Buff163 skins…"
                    className="w-44 rounded-lg border border-[#2f4553] bg-[#0b1822] py-1.5 pr-2.5 pl-8 text-xs text-white placeholder-slate-500 focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <select
                  aria-label="Sort Market"
                  value={marketSort}
                  onChange={(e) =>
                    setMarketSort(e.target.value as 'price-desc' | 'price-asc' | 'name')
                  }
                  className="rounded-lg border border-[#2f4553] bg-[#0b1822] px-2.5 py-1.5 text-xs font-bold text-slate-200"
                >
                  <option value="price-desc">Price: High → Low</option>
                  <option value="price-asc">Price: Low → High</option>
                  <option value="name">Name A–Z</option>
                </select>
              </div>
            </div>

            {/* Paginated Market Catalog Grid */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {pagedMarketCatalog.map((skin) => {
                const availableWears = skin.phase
                  ? ([skin.wear] as WearShort[])
                  : WEAR_ORDER.filter((w) => typeof skin.wears[w] === 'number' && (skin.wears[w] ?? 0) > 0)
                const activeWear = marketSelectedWear[skin.id] ?? availableWears[0] ?? skin.wear
                const activePrice = skin.phase
                  ? skin.valueGc
                  : round2(skin.wears[activeWear] ?? skin.valueGc)
                const canAfford = balance >= activePrice

                return (
                  <div
                    key={skin.id}
                    className="flex flex-col justify-between gap-2.5 rounded-xl border border-[#2f4553] bg-[#0e1d29] p-3"
                  >
                    <div className="flex items-start gap-2.5">
                      <SkinThumb
                        src={skin.image}
                        alt={skin.name}
                        rarity={rarityName(skin.rarity)}
                        accentHex={skin.color}
                        size={56}
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className="truncate text-xs font-extrabold text-white">{skin.name}</p>
                        <SkinBadges
                          wearShort={activeWear}
                          statTrak={skin.statTrak}
                          phase={skin.phase}
                        />
                        <FloatBar minFloat={skin.minFloat} maxFloat={skin.maxFloat} compact />
                      </div>
                    </div>

                    {availableWears.length > 1 && (
                      <div className="flex flex-wrap gap-1">
                        {availableWears.map((w) => (
                          <button
                            key={w}
                            type="button"
                            onClick={() =>
                              setMarketSelectedWear((prev) => ({ ...prev, [skin.id]: w }))
                            }
                            className={`rounded px-1.5 py-0.5 text-[10px] font-black transition ${
                              activeWear === w
                                ? 'bg-white text-slate-950'
                                : 'bg-white/5 text-slate-400 hover:text-white'
                            }`}
                          >
                            {w}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2">
                      <div>
                        <p className="text-[9px] uppercase tracking-wider text-slate-500">
                          Buff163 Ref
                        </p>
                        <p className="font-mono text-xs font-black text-[#00e701] tabular-nums">
                          {formatCredits(activePrice)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!canAfford}
                        onClick={() => acquireMarketSkin(skin, activeWear)}
                        className="rounded-lg bg-[#00e701] px-3 py-1.5 text-[11px] font-black text-[#04180b] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        Acquire for GC
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Pagination Footer */}
            {totalMarketPages > 1 && (
              <div className="flex items-center justify-between rounded-xl border border-[#2f4553] bg-[#0b1822] px-3 py-2 text-xs">
                <span className="text-slate-400">
                  Page {Math.min(marketPage + 1, totalMarketPages)} of {totalMarketPages} (
                  {filteredMarketCatalog.length} skins)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={marketPage <= 0}
                    onClick={() => setMarketPage((p) => Math.max(0, p - 1))}
                    className="rounded-lg border border-[#2f4553] px-2.5 py-1 font-bold text-slate-200 disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={marketPage + 1 >= totalMarketPages}
                    onClick={() => setMarketPage((p) => Math.min(totalMarketPages - 1, p + 1))}
                    className="rounded-lg border border-[#2f4553] px-2.5 py-1 font-bold text-slate-200 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // Render: Trade-Up Contract Tab
  // -------------------------------------------------------------------------

  const renderTradeUpTab = () => (
    <div className="space-y-4">
      <div className="rounded-2xl border border-[#2f4553] bg-[#0e1d29] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-base font-black text-white">
              <Repeat className="h-4 w-4 text-fuchsia-400" />
              Trade-Up Contract (5 → 1 CS2 Float Formula)
            </h2>
            <p className="text-xs text-slate-400">
              Select 5 Armory skins to forge a real higher-tier Buff163 skin using exact CS2 float
              averaging.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={tradeEligibleInventory.length < 5}
              onClick={autoFillTradeUp}
              className="rounded-lg border border-[#2f4553] bg-[#132534] px-3 py-1.5 text-xs font-bold text-slate-200 hover:border-[#00e701] disabled:opacity-40"
            >
              Auto-Fill 5 Lowest
            </button>
            <button
              type="button"
              disabled={tradeForging || !tradeEvaluation.valid || !tradePossibleOutcomes.length}
              onClick={forgeTradeUpContract}
              className="inline-flex items-center gap-1.5 rounded-lg bg-fuchsia-500 px-4 py-1.5 text-xs font-black uppercase tracking-wider text-white shadow-[0_0_20px_rgba(217,70,239,0.3)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {tradeForging ? 'Forging…' : 'Forge Contract'}
            </button>
          </div>
        </div>

        {/* 5 Input Slots */}
        <div className="grid grid-cols-5 gap-2">
          {Array.from({ length: 5 }, (_, idx) => {
            const drop = selectedTradeDrops[idx]
            return (
              <div
                key={idx}
                onClick={() => drop && toggleTradeSelect(drop.id)}
                className={`flex min-h-[112px] flex-col items-center justify-center gap-1 rounded-xl border p-2 text-center transition ${
                  drop
                    ? 'cursor-pointer border-fuchsia-400/60 bg-fuchsia-500/10 hover:border-rose-400'
                    : 'border-dashed border-[#2f4553] bg-[#09151f]'
                }`}
              >
                {drop ? (
                  <>
                    <SkinThumb
                      src={String(drop.meta?.image ?? '')}
                      alt={drop.label}
                      rarity={rarityName(drop.rarity)}
                      accentHex={extractDropColor(drop)}
                      size={44}
                    />
                    <p className="w-full truncate text-[10px] font-bold text-white">
                      {String(drop.meta?.name ?? drop.label)}
                    </p>
                    <span className="font-mono text-[9px] text-slate-400">
                      F {extractDropFloat(drop).toFixed(4)}
                    </span>
                    <span className="font-mono text-[10px] font-black text-[#00e701]">
                      {formatCredits(Number(drop.value ?? 0))}
                    </span>
                  </>
                ) : (
                  <span className="text-[11px] font-bold text-slate-500">Slot #{idx + 1}</span>
                )}
              </div>
            )
          })}
        </div>

        {/* Live Contract EV & Projected Outcomes Preview */}
        {tradeEvaluation.valid && tradePossibleOutcomes.length > 0 ? (
          <div className="rounded-xl border border-fuchsia-400/35 bg-[#09151f] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-slate-400">
                  Input:{' '}
                  <strong className="font-mono text-white">
                    {formatCredits(tradeInputTotalGc)}
                  </strong>
                </span>
                <span className="text-slate-400">
                  Avg Float:{' '}
                  <strong className="font-mono text-sky-300">
                    {tradeAvgInputFloat.toFixed(4)}
                  </strong>
                </span>
                <span className="text-slate-400">
                  Projected EV:{' '}
                  <strong className="font-mono text-[#00e701]">
                    {formatCredits(tradeExpectedEvGc)}
                  </strong>
                </span>
              </div>
              <span className="rounded bg-fuchsia-500/20 px-2 py-0.5 text-[10px] font-black uppercase text-fuchsia-200">
                Target: {RARITY_STYLES[tradeEvaluation.targetRarity].label}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {tradePossibleOutcomes.map((o) => (
                <div
                  key={o.skin.id}
                  className="flex flex-col items-center gap-1 rounded-lg border border-white/10 bg-[#10212e] p-2 text-center"
                >
                  <span className="self-end font-mono text-[9px] font-bold text-slate-400">
                    {o.pct}%
                  </span>
                  <SkinThumb
                    src={o.skin.image}
                    alt={o.skin.name}
                    rarity={rarityName(o.skin.rarity)}
                    accentHex={o.skin.color}
                    size={44}
                  />
                  <p className="w-full truncate text-[10px] font-bold text-white">{o.skin.name}</p>
                  <SkinBadges wearShort={o.wearInfo.wearShort} />
                  <span className="font-mono text-[9px] text-slate-400">
                    {o.projectedFloat.toFixed(4)}
                  </span>
                  <span className="font-mono text-[11px] font-black text-[#00e701]">
                    {formatCredits(o.valueGc)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-400">
            {tradeEvaluation.reason ?? 'Select 5 skins from your Armory below to preview outcomes.'}
          </p>
        )}

        {/* Forged Reveal Banner */}
        {tradeReveal && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#00e701] bg-[#00e701]/12 p-3.5">
            <div className="flex items-center gap-3">
              <SkinThumb
                src={String(tradeReveal.meta?.image ?? '')}
                alt={tradeReveal.label}
                rarity={rarityName(tradeReveal.rarity)}
                accentHex={extractDropColor(tradeReveal)}
                size={60}
              />
              <div>
                <p className="text-[10px] font-black uppercase tracking-wider text-[#00e701]">
                  Trade-Up Forged!
                </p>
                <p className="text-sm font-black text-white">{tradeReveal.label}</p>
                <p className="font-mono text-xs text-slate-300">
                  Float {extractDropFloat(tradeReveal).toFixed(4)} ·{' '}
                  <strong className="text-[#00e701]">
                    {formatCredits(Number(tradeReveal.value ?? 0))}
                  </strong>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('/upgrader', { state: { selectedDropId: tradeReveal.id } })}
              className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/50 bg-fuchsia-500/20 px-3 py-1.5 text-xs font-bold text-fuchsia-100"
            >
              Upgrade Skin
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Eligible Armory Picker */}
      <div className="rounded-xl border border-[#2f4553] bg-[#0b1822] p-3.5">
        <p className="mb-2.5 text-xs font-black uppercase tracking-wider text-slate-300">
          Eligible Armory Skins ({tradeEligibleInventory.length})
        </p>
        {tradeEligibleInventory.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            No eligible skins below Covert tier yet. Unbox cases or acquire skins in Armory Market!
          </p>
        ) : (
          <div className="grid max-h-64 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-4">
            {tradeEligibleInventory.map((drop) => {
              const selected = tradeSelectedIds.includes(drop.id)
              return (
                <button
                  key={drop.id}
                  type="button"
                  onClick={() => toggleTradeSelect(drop.id)}
                  className={`flex items-center gap-2 rounded-lg border p-2 text-left transition ${
                    selected
                      ? 'border-fuchsia-400 bg-fuchsia-500/15'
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
                    <p className="truncate text-[11px] font-bold text-white">
                      {String(drop.meta?.name ?? drop.label)}
                    </p>
                    <p className="font-mono text-[10px] text-slate-400">
                      F {extractDropFloat(drop).toFixed(3)} ·{' '}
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

  // -------------------------------------------------------------------------
  // Render: Daily Free Cases Tab (6 VIP-Tiered Cases)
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

      {/* Latest Daily Reveal Card */}
      {dailyReveal && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#00e701] bg-[#00e701]/12 p-4">
          <div className="flex items-center gap-3">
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
          </div>

          <div className="flex items-center gap-2">
            {!dailyReveal.sold && (
              <button
                type="button"
                onClick={() => {
                  sellSingleInventoryDrop(dailyReveal.drop)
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

      {/* 6 VIP-Tiered Daily Free Case Cards */}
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

              {/* Droppable Skin Preview */}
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
                    <span className="font-mono text-[10px] text-slate-400">
                      {item.dropPct}%
                    </span>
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
  // Render: BetDock Sidebar Controls
  // -------------------------------------------------------------------------

  const betDockChildren = (
    <div className="space-y-3 text-xs">
      <div className="rounded-xl border border-[#2f4553] bg-[#0b1822] p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-bold uppercase tracking-wider text-slate-400">Active Mode</span>
          <span className="font-black uppercase text-[#00e701]">{tab}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Armory Skins</span>
          <span className="font-mono font-bold text-white">{inventory.length}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Armory Value</span>
          <span className="font-mono font-black text-[#00e701]">
            {formatCredits(armoryTotalValue)}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-400">VIP Rank</span>
          <span className="font-black uppercase text-amber-300">{vipRank}</span>
        </div>
      </div>

      {(tab === 'official' || tab === 'custom') && activeUnboxCase && (
        <div className="rounded-xl border border-[#2f4553] bg-[#0b1822] p-3 space-y-2">
          <p className="truncate font-extrabold text-white">{activeUnboxCase.name}</p>
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Practice Stake ({unboxLanes}×)</span>
            <span className="font-mono font-black text-[#00e701]">
              {formatCredits(activeUnboxTotalCost)}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {([1, 2, 3, 4] as const).map((n) => (
              <button
                key={n}
                type="button"
                disabled={spinning}
                onClick={() => setUnboxLanes(n)}
                className={`rounded-md py-1 text-[11px] font-black ${
                  unboxLanes === n
                    ? 'bg-[#00e701] text-[#05180c]'
                    : 'bg-[#132534] text-slate-300'
                }`}
              >
                {n}×
              </button>
            ))}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          setQuickLocal((q) => !q)
          playSound('click')
        }}
        className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 font-bold transition ${
          quick
            ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
            : 'border-[#2f4553] bg-[#0b1822] text-slate-300 hover:border-slate-500'
        }`}
      >
        <span className="inline-flex items-center gap-1.5">
          <Zap className="h-3.5 w-3.5" />
          Fast Reels
        </span>
        <span className="text-[10px] uppercase">{quick ? 'ON' : 'OFF'}</span>
      </button>

      <Link
        to="/upgrader"
        className="flex w-full items-center justify-between rounded-xl border border-fuchsia-400/45 bg-fuchsia-500/15 px-3 py-2 font-bold text-fuchsia-200 transition hover:bg-fuchsia-500/25"
      >
        <span>CS2 Skin Upgrader</span>
        <ArrowUpRight className="h-4 w-4" />
      </Link>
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
    { id: 'official', label: 'Official', badge: String(officialCases.length), icon: Package },
    { id: 'custom', label: 'Custom EV', badge: String(customCases.length), icon: Sparkles },
    { id: 'battles', label: 'Battles', badge: `${battleQueue.length}Q`, icon: Swords },
    { id: 'armory', label: 'Armory', badge: String(inventory.length), icon: Shield },
    { id: 'trade', label: 'Trade-Up', badge: '5→1', icon: Repeat },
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
      onPlay={handleWorkspacePlay}
      results={results}
      activeRound={spinning || battleActive || tradeForging}
      betDockChildren={betDockChildren}
    >
      <div className="space-y-4">
        {/* Clean 6-Tab Workspace Bar */}
        <div
          role="tablist"
          aria-label="CS2 Cases Hub navigation"
          className="grid grid-cols-2 gap-1.5 rounded-2xl border border-[#2f4553] bg-[#0b1822] p-1.5 sm:grid-cols-3 lg:grid-cols-6"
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
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-black transition ${
                  active
                    ? 'bg-[#00e701] text-[#04180b] shadow-[0_0_16px_rgba(0,231,1,0.22)]'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{t.label}</span>
                <span
                  className={`rounded px-1 py-0.5 text-[9px] font-black ${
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
        {tab === 'official' && renderCaseUnboxStage('official')}
        {tab === 'custom' && renderCaseUnboxStage('custom')}
        {tab === 'battles' && renderCaseBattlesTab()}
        {tab === 'armory' && renderArmoryTab()}
        {tab === 'trade' && renderTradeUpTab()}
        {tab === 'daily' && renderDailyFreeTab()}
      </div>

      {/* Valve Odds & Float Range Inspector Modal */}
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

              {/* Valve Odds Summary Pills for Official Cases */}
              {inspectorCase.mode === 'official' && (
                <div className="flex flex-wrap gap-2 border-b border-[#2f4553]/70 bg-[#09151f] px-5 py-2.5 text-[11px]">
                  {inspectorCase.category === 'souvenir' ? (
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
                      <span className="ml-auto text-orange-300 font-bold">10% StatTrak™ roll</span>
                    </>
                  )}
                </div>
              )}

              {/* Scrollable Skin Pool Table */}
              <div className="flex-1 space-y-2 overflow-y-auto p-4">
                {[...inspectorCase.items]
                  .sort((a, b) => b.valueGc - a.valueGc)
                  .map((item) => {
                    const tier = classifyItemRarityTier(item)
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
                            {item.wear && (
                              <SkinBadges
                                wearShort={item.wear}
                                statTrak={item.statTrak && inspectorCase.mode === 'custom'}
                                phase={item.phase}
                              />
                            )}
                          </div>
                          <FloatBar minFloat={item.minFloat} maxFloat={item.maxFloat} />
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

      {/* BigWin Overlay */}
      {bigWinBanner && (
        <BigWinOverlay
          open
          amount={bigWinBanner.amount}
          multiplier={bigWinBanner.multiplier}
          onClose={() => setBigWinBanner(null)}
        />
      )}
    </GameWorkspace>
  )
}
