import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  Award,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Crown,
  FastForward,
  Flame,
  Gamepad2,
  History,
  Layers,
  Radio,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Swords,
  Target,
  Ticket,
  Trash2,
  TrendingDown,
  TrendingUp,
  Trophy,
  X,
  Zap,
} from 'lucide-react'
import { nextFloat } from '../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../core/format'
import { formatCompactGc } from '../core/progressionStore'
import { useWalletStore } from '../core/walletStore'
import { playSound } from '../core/audio'

// ============================================================================
// Types & Domain Contracts
// ============================================================================

type SportKey = 'Soccer' | 'Basketball' | 'Esports' | 'Tennis' | 'MMA' | 'Motorsport'
type FixtureStatus = 'live' | 'starting-soon' | 'upcoming' | 'outrights'
type ViewTab = 'all' | FixtureStatus
type MarketGroupKey = 'primary' | 'handicap' | 'totals' | 'props'
type SlipMode = 'singles' | 'parlay'
type SlipTab = 'slip' | 'open' | 'history'
type OddsDrift = 'up' | 'down' | 'flat'

interface MarketOption {
  id: string
  label: string
  shortLabel?: string
  odds: number
  group: MarketGroupKey
  groupTitle: string
}

interface TeamMeta {
  name: string
  short: string
  primary: string
  secondary: string
  form: readonly ('W' | 'D' | 'L')[]
}

interface BaseFixture {
  id: string
  sport: SportKey
  league: string
  status: FixtureStatus
  home: TeamMeta
  away: TeamMeta
  isOutright?: boolean
  outrightTitle?: string
  startLabel: string
  baseClockMinute: number
  baseClockSec?: number
  basePeriod?: number
  baseScoreHome: number
  baseScoreAway: number
  primaryTitle: string
  primaryOptions: MarketOption[]
  handicapTitle: string
  handicapOptions: MarketOption[]
  totalsTitle: string
  totalsOptions: MarketOption[]
  propsTitle: string
  propsOptions: MarketOption[]
  extraMarketsCount: number
}

interface OddsQuote {
  odds: number
  prevOdds: number
  drift: OddsDrift
}

interface TelemetryStat {
  label: string
  homeVal: string
  awayVal: string
  homePct: number
}

interface LiveFixtureState {
  fixtureId: string
  clockMinute: number
  clockSec: number
  period: number
  clockDisplay: string
  scoreHome: number
  scoreAway: number
  scoreDisplay: string
  scoreFlashSide: 'home' | 'away' | null
  possessionHome: number
  ballX: number
  ballY: number
  attackingSide: 'home' | 'away' | 'neutral'
  playByPlay: string
  momentumBars: number[]
  stats: TelemetryStat[]
  oddsMap: Record<string, OddsQuote>
}

interface SlipPick {
  selectionKey: string
  fixtureId: string
  sport: SportKey
  league: string
  fixtureLabel: string
  option: MarketOption
  isHomeLeaning: boolean
}

interface OpenTicketLeg {
  selectionKey: string
  fixtureId: string
  fixtureLabel: string
  sport: SportKey
  league: string
  marketGroup: MarketGroupKey
  marketTitle: string
  label: string
  lockedOdds: number
  isHomeLeaning: boolean
  initialScoreDiff: number
}

interface OpenTicket {
  id: string
  mode: SlipMode
  legs: OpenTicketLeg[]
  stake: number
  baseOdds: number
  boostPct: number
  boostedOdds: number
  potentialPayout: number
  sgpApplied: boolean
  placedTime: string
  lastCashout: number
}

interface SettledSlip {
  id: string
  mode: SlipMode
  legs: number
  stake: number
  odds: number
  boostPct: number
  payout: number
  outcome: 'won' | 'lost' | 'cashed-out'
  summary: string
  time: string
}

interface QuickStakePreset {
  label: string
  amount: number
  isPct?: boolean
}

// ============================================================================
// Deterministic FNV-1a Helpers (Pure Hash-Based Simulation)
// ============================================================================

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function hashFloat(seed: string): number {
  return fnv1a32(seed) / 0x100000000
}

function hashInt(seed: string, min: number, max: number): number {
  if (max <= min) return min
  return min + Math.floor(hashFloat(seed) * (max - min + 1))
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function formatClockPair(minutes: number, seconds: number): string {
  return `${String(Math.max(0, minutes)).padStart(2, '0')}:${String(Math.max(0, seconds)).padStart(2, '0')}`
}

function formatTimeNow(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function selectionKeyFor(fixtureId: string, option: MarketOption): string {
  return `${fixtureId}:${option.group}:${option.id}`
}

function getParlayBoostPct(legCount: number): number {
  if (legCount >= 7) return 50
  if (legCount >= 5) return 25
  if (legCount === 4) return 15
  if (legCount === 3) return 10
  return 0
}

function getNextParlayBoostStep(legCount: number): { needed: number; nextPct: number } | null {
  if (legCount < 3) return { needed: 3 - legCount, nextPct: 10 }
  if (legCount === 3) return { needed: 1, nextPct: 15 }
  if (legCount === 4) return { needed: 1, nextPct: 25 }
  if (legCount < 7) return { needed: 7 - legCount, nextPct: 50 }
  return null
}

function getAdaptiveQuickStakes(balance: number): QuickStakePreset[] {
  if (balance >= 1_000_000) {
    return [
      { label: '1K', amount: 1_000 },
      { label: '10K', amount: 10_000 },
      { label: '50K', amount: 50_000 },
      { label: '100K', amount: 100_000 },
      { label: '1%', amount: Math.max(100, Math.round(balance * 0.01)), isPct: true },
      { label: '5%', amount: Math.max(500, Math.round(balance * 0.05)), isPct: true },
    ]
  }
  return [
    { label: '10', amount: 10 },
    { label: '50', amount: 50 },
    { label: '250', amount: 250 },
    { label: '1K', amount: 1_000 },
    { label: 'Max', amount: Math.max(1, Math.floor(balance)), isPct: true },
  ]
}

// ============================================================================
// Fixture Catalog Builder — 28 Fixtures Across 6 Sports, 10 Leagues, 4 Views
// ============================================================================

const SPORT_LIST: readonly SportKey[] = [
  'Soccer',
  'Basketball',
  'Esports',
  'Tennis',
  'MMA',
  'Motorsport',
]

function makeTeam(
  name: string,
  short: string,
  primary: string,
  secondary: string,
  form: readonly ('W' | 'D' | 'L')[],
): TeamMeta {
  return { name, short, primary, secondary, form }
}

function buildSoccerMarkets(
  home: string,
  away: string,
  hOdds: number,
  dOdds: number,
  aOdds: number,
): Pick<
  BaseFixture,
  | 'primaryTitle'
  | 'primaryOptions'
  | 'handicapTitle'
  | 'handicapOptions'
  | 'totalsTitle'
  | 'totalsOptions'
  | 'propsTitle'
  | 'propsOptions'
  | 'extraMarketsCount'
> {
  const homeFav = hOdds <= aOdds
  const spread = homeFav ? '-0.5' : '+0.5'
  const oppSpread = homeFav ? '+0.5' : '-0.5'
  const altSpread = homeFav ? '-1.5' : '+1.5'
  const altOppSpread = homeFav ? '+1.5' : '-1.5'
  return {
    primaryTitle: 'Match Result (1X2)',
    primaryOptions: [
      { id: 'home', label: home, shortLabel: '1', odds: hOdds, group: 'primary', groupTitle: 'Match Result (1X2)' },
      { id: 'draw', label: 'Draw', shortLabel: 'X', odds: dOdds, group: 'primary', groupTitle: 'Match Result (1X2)' },
      { id: 'away', label: away, shortLabel: '2', odds: aOdds, group: 'primary', groupTitle: 'Match Result (1X2)' },
    ],
    handicapTitle: 'Asian Handicap',
    handicapOptions: [
      {
        id: 'ah-h1',
        label: `${home} ${spread}`,
        odds: round2(clamp(hOdds * (homeFav ? 0.98 : 0.72), 1.22, 4.8)),
        group: 'handicap',
        groupTitle: 'Asian Handicap',
      },
      {
        id: 'ah-a1',
        label: `${away} ${oppSpread}`,
        odds: round2(clamp(aOdds * (homeFav ? 0.74 : 0.98), 1.22, 4.8)),
        group: 'handicap',
        groupTitle: 'Asian Handicap',
      },
      {
        id: 'ah-h2',
        label: `${home} ${altSpread}`,
        odds: round2(clamp(hOdds * (homeFav ? 1.56 : 0.56), 1.32, 6.2)),
        group: 'handicap',
        groupTitle: 'Asian Handicap',
      },
      {
        id: 'ah-a2',
        label: `${away} ${altOppSpread}`,
        odds: round2(clamp(aOdds * (homeFav ? 0.58 : 1.56), 1.32, 6.2)),
        group: 'handicap',
        groupTitle: 'Asian Handicap',
      },
    ],
    totalsTitle: 'Over / Under Goals',
    totalsOptions: [
      { id: 'ou-o25', label: 'Over 2.5 Goals', odds: 1.88, group: 'totals', groupTitle: 'Over / Under Goals' },
      { id: 'ou-u25', label: 'Under 2.5 Goals', odds: 1.94, group: 'totals', groupTitle: 'Over / Under Goals' },
      { id: 'ou-o35', label: 'Over 3.5 Goals', odds: 2.95, group: 'totals', groupTitle: 'Over / Under Goals' },
      { id: 'ou-u35', label: 'Under 3.5 Goals', odds: 1.38, group: 'totals', groupTitle: 'Over / Under Goals' },
    ],
    propsTitle: 'BTTS & Special Props',
    propsOptions: [
      { id: 'btts-y', label: 'BTTS · Yes', odds: 1.76, group: 'props', groupTitle: 'BTTS & Special Props' },
      { id: 'btts-n', label: 'BTTS · No', odds: 2.04, group: 'props', groupTitle: 'BTTS & Special Props' },
      {
        id: 'ng-h',
        label: `Next Goal · ${home}`,
        odds: round2(clamp(hOdds * 0.94, 1.35, 3.8)),
        group: 'props',
        groupTitle: 'BTTS & Special Props',
      },
      {
        id: 'ng-a',
        label: `Next Goal · ${away}`,
        odds: round2(clamp(aOdds * 0.94, 1.35, 3.8)),
        group: 'props',
        groupTitle: 'BTTS & Special Props',
      },
    ],
    extraMarketsCount: 12,
  }
}

function buildBasketballMarkets(
  home: string,
  away: string,
  hOdds: number,
  aOdds: number,
  totalLine: number,
): Pick<
  BaseFixture,
  | 'primaryTitle'
  | 'primaryOptions'
  | 'handicapTitle'
  | 'handicapOptions'
  | 'totalsTitle'
  | 'totalsOptions'
  | 'propsTitle'
  | 'propsOptions'
  | 'extraMarketsCount'
> {
  const homeFav = hOdds <= aOdds
  const mainSpread = homeFav ? '-3.5' : '+3.5'
  const oppSpread = homeFav ? '+3.5' : '-3.5'
  const altSpread = homeFav ? '-7.5' : '+7.5'
  const altOpp = homeFav ? '+7.5' : '-7.5'
  return {
    primaryTitle: 'Moneyline',
    primaryOptions: [
      { id: 'home', label: home, shortLabel: 'Home', odds: hOdds, group: 'primary', groupTitle: 'Moneyline' },
      { id: 'away', label: away, shortLabel: 'Away', odds: aOdds, group: 'primary', groupTitle: 'Moneyline' },
    ],
    handicapTitle: 'Point Spread',
    handicapOptions: [
      { id: 'sp-h1', label: `${home} ${mainSpread}`, odds: 1.91, group: 'handicap', groupTitle: 'Point Spread' },
      { id: 'sp-a1', label: `${away} ${oppSpread}`, odds: 1.91, group: 'handicap', groupTitle: 'Point Spread' },
      {
        id: 'sp-h2',
        label: `${home} ${altSpread}`,
        odds: homeFav ? 2.45 : 1.48,
        group: 'handicap',
        groupTitle: 'Point Spread',
      },
      {
        id: 'sp-a2',
        label: `${away} ${altOpp}`,
        odds: homeFav ? 1.54 : 2.45,
        group: 'handicap',
        groupTitle: 'Point Spread',
      },
    ],
    totalsTitle: 'Over / Under Points',
    totalsOptions: [
      { id: 'tot-o1', label: `Over ${totalLine}`, odds: 1.9, group: 'totals', groupTitle: 'Over / Under Points' },
      { id: 'tot-u1', label: `Under ${totalLine}`, odds: 1.92, group: 'totals', groupTitle: 'Over / Under Points' },
      {
        id: 'tot-o2',
        label: `Over ${totalLine + 8}`,
        odds: 2.65,
        group: 'totals',
        groupTitle: 'Over / Under Points',
      },
      {
        id: 'tot-u2',
        label: `Under ${totalLine + 8}`,
        odds: 1.45,
        group: 'totals',
        groupTitle: 'Over / Under Points',
      },
    ],
    propsTitle: 'Arena Special Props',
    propsOptions: [
      { id: 'race-h', label: `First to 100 · ${home}`, odds: round2(clamp(hOdds * 0.96, 1.32, 3.2)), group: 'props', groupTitle: 'Arena Special Props' },
      { id: 'race-a', label: `First to 100 · ${away}`, odds: round2(clamp(aOdds * 0.96, 1.32, 3.2)), group: 'props', groupTitle: 'Arena Special Props' },
      { id: 'ot-y', label: 'Overtime · Yes', odds: 7.4, group: 'props', groupTitle: 'Arena Special Props' },
      { id: '3pt-o', label: 'Combined 3PT Over 24.5', odds: 1.84, group: 'props', groupTitle: 'Arena Special Props' },
    ],
    extraMarketsCount: 12,
  }
}

function buildEsportsMarkets(
  home: string,
  away: string,
  hOdds: number,
  aOdds: number,
  titleType: 'cs2' | 'lol' | 'val',
): Pick<
  BaseFixture,
  | 'primaryTitle'
  | 'primaryOptions'
  | 'handicapTitle'
  | 'handicapOptions'
  | 'totalsTitle'
  | 'totalsOptions'
  | 'propsTitle'
  | 'propsOptions'
  | 'extraMarketsCount'
> {
  const totalLabel = titleType === 'lol' ? 'Kills' : 'Rounds'
  const lineA = titleType === 'lol' ? '28.5' : '26.5'
  const lineB = titleType === 'lol' ? '34.5' : '29.5'
  const propA = titleType === 'lol' ? 'First Baron' : 'First Blood'
  const propB = titleType === 'lol' ? 'First Tower' : 'Pistol Round'
  return {
    primaryTitle: 'Match Winner',
    primaryOptions: [
      { id: 'home', label: home, shortLabel: 'Map/Match', odds: hOdds, group: 'primary', groupTitle: 'Match Winner' },
      { id: 'away', label: away, shortLabel: 'Map/Match', odds: aOdds, group: 'primary', groupTitle: 'Match Winner' },
    ],
    handicapTitle: 'Map & Round Handicap',
    handicapOptions: [
      { id: 'eh-h1', label: `${home} -1.5 Maps`, odds: round2(clamp(hOdds * 1.52, 1.55, 5.4)), group: 'handicap', groupTitle: 'Map & Round Handicap' },
      { id: 'eh-a1', label: `${away} +1.5 Maps`, odds: round2(clamp(aOdds * 0.68, 1.24, 3.2)), group: 'handicap', groupTitle: 'Map & Round Handicap' },
      { id: 'eh-h2', label: `${home} -2.5 ${totalLabel}`, odds: 1.92, group: 'handicap', groupTitle: 'Map & Round Handicap' },
      { id: 'eh-a2', label: `${away} +2.5 ${totalLabel}`, odds: 1.88, group: 'handicap', groupTitle: 'Map & Round Handicap' },
    ],
    totalsTitle: `Over / Under ${totalLabel}`,
    totalsOptions: [
      { id: 'et-o1', label: `Over ${lineA} ${totalLabel}`, odds: 1.86, group: 'totals', groupTitle: `Over / Under ${totalLabel}` },
      { id: 'et-u1', label: `Under ${lineA} ${totalLabel}`, odds: 1.95, group: 'totals', groupTitle: `Over / Under ${totalLabel}` },
      { id: 'et-o2', label: `Over ${lineB} ${totalLabel}`, odds: 2.55, group: 'totals', groupTitle: `Over / Under ${totalLabel}` },
      { id: 'et-u2', label: `Under ${lineB} ${totalLabel}`, odds: 1.48, group: 'totals', groupTitle: `Over / Under ${totalLabel}` },
    ],
    propsTitle: 'Special Esports Props',
    propsOptions: [
      { id: 'ep-fb-h', label: `${propA} · ${home}`, odds: 1.85, group: 'props', groupTitle: 'Special Esports Props' },
      { id: 'ep-fb-a', label: `${propA} · ${away}`, odds: 1.92, group: 'props', groupTitle: 'Special Esports Props' },
      { id: 'ep-pr-h', label: `${propB} · ${home}`, odds: 1.89, group: 'props', groupTitle: 'Special Esports Props' },
      { id: 'ep-pr-a', label: `${propB} · ${away}`, odds: 1.89, group: 'props', groupTitle: 'Special Esports Props' },
    ],
    extraMarketsCount: 12,
  }
}

function buildTennisMarkets(
  home: string,
  away: string,
  hOdds: number,
  aOdds: number,
): Pick<
  BaseFixture,
  | 'primaryTitle'
  | 'primaryOptions'
  | 'handicapTitle'
  | 'handicapOptions'
  | 'totalsTitle'
  | 'totalsOptions'
  | 'propsTitle'
  | 'propsOptions'
  | 'extraMarketsCount'
> {
  return {
    primaryTitle: 'Match Winner',
    primaryOptions: [
      { id: 'home', label: home, odds: hOdds, group: 'primary', groupTitle: 'Match Winner' },
      { id: 'away', label: away, odds: aOdds, group: 'primary', groupTitle: 'Match Winner' },
    ],
    handicapTitle: 'Set & Game Spread',
    handicapOptions: [
      { id: 'th-h1', label: `${home} -1.5 Sets`, odds: round2(clamp(hOdds * 1.45, 1.5, 4.6)), group: 'handicap', groupTitle: 'Set & Game Spread' },
      { id: 'th-a1', label: `${away} +1.5 Sets`, odds: round2(clamp(aOdds * 0.72, 1.24, 3.1)), group: 'handicap', groupTitle: 'Set & Game Spread' },
      { id: 'th-h2', label: `${home} -2.5 Games`, odds: 1.94, group: 'handicap', groupTitle: 'Set & Game Spread' },
      { id: 'th-a2', label: `${away} +2.5 Games`, odds: 1.86, group: 'handicap', groupTitle: 'Set & Game Spread' },
    ],
    totalsTitle: 'Over / Under Games',
    totalsOptions: [
      { id: 'tt-o1', label: 'Over 22.5 Games', odds: 1.87, group: 'totals', groupTitle: 'Over / Under Games' },
      { id: 'tt-u1', label: 'Under 22.5 Games', odds: 1.94, group: 'totals', groupTitle: 'Over / Under Games' },
      { id: 'tt-o2', label: 'Over 25.5 Games', odds: 2.48, group: 'totals', groupTitle: 'Over / Under Games' },
      { id: 'tt-u2', label: 'Under 25.5 Games', odds: 1.52, group: 'totals', groupTitle: 'Over / Under Games' },
    ],
    propsTitle: 'Court Special Props',
    propsOptions: [
      { id: 'tp-tb-y', label: 'Tiebreak in Match · Yes', odds: 2.15, group: 'props', groupTitle: 'Court Special Props' },
      { id: 'tp-tb-n', label: 'Tiebreak in Match · No', odds: 1.68, group: 'props', groupTitle: 'Court Special Props' },
      { id: 'tp-ace-h', label: `Most Aces · ${home}`, odds: 1.82, group: 'props', groupTitle: 'Court Special Props' },
      { id: 'tp-ace-a', label: `Most Aces · ${away}`, odds: 1.96, group: 'props', groupTitle: 'Court Special Props' },
    ],
    extraMarketsCount: 12,
  }
}

function buildMmaMarkets(
  home: string,
  away: string,
  hOdds: number,
  aOdds: number,
): Pick<
  BaseFixture,
  | 'primaryTitle'
  | 'primaryOptions'
  | 'handicapTitle'
  | 'handicapOptions'
  | 'totalsTitle'
  | 'totalsOptions'
  | 'propsTitle'
  | 'propsOptions'
  | 'extraMarketsCount'
> {
  return {
    primaryTitle: 'Bout Winner',
    primaryOptions: [
      { id: 'home', label: home, odds: hOdds, group: 'primary', groupTitle: 'Bout Winner' },
      { id: 'away', label: away, odds: aOdds, group: 'primary', groupTitle: 'Bout Winner' },
    ],
    handicapTitle: 'Distance & Round Spread',
    handicapOptions: [
      { id: 'mh-dist-y', label: 'Fight Goes Distance · Yes', odds: 2.18, group: 'handicap', groupTitle: 'Distance & Round Spread' },
      { id: 'mh-dist-n', label: 'Fight Goes Distance · No', odds: 1.66, group: 'handicap', groupTitle: 'Distance & Round Spread' },
      { id: 'mh-h-pts', label: `${home} -3.5 Scorecard`, odds: 2.12, group: 'handicap', groupTitle: 'Distance & Round Spread' },
      { id: 'mh-a-pts', label: `${away} +3.5 Scorecard`, odds: 1.72, group: 'handicap', groupTitle: 'Distance & Round Spread' },
    ],
    totalsTitle: 'Over / Under Rounds',
    totalsOptions: [
      { id: 'mt-o1', label: 'Over 2.5 Rounds', odds: 1.78, group: 'totals', groupTitle: 'Over / Under Rounds' },
      { id: 'mt-u1', label: 'Under 2.5 Rounds', odds: 2.02, group: 'totals', groupTitle: 'Over / Under Rounds' },
      { id: 'mt-o2', label: 'Over 4.5 Rounds', odds: 2.45, group: 'totals', groupTitle: 'Over / Under Rounds' },
      { id: 'mt-u2', label: 'Under 4.5 Rounds', odds: 1.54, group: 'totals', groupTitle: 'Over / Under Rounds' },
    ],
    propsTitle: 'Method of Victory',
    propsOptions: [
      { id: 'mp-ko-h', label: `${home} by KO / TKO`, odds: round2(clamp(hOdds * 1.65, 2.1, 6.8)), group: 'props', groupTitle: 'Method of Victory' },
      { id: 'mp-sub-h', label: `${home} by Submission`, odds: round2(clamp(hOdds * 2.45, 3.1, 9.5)), group: 'props', groupTitle: 'Method of Victory' },
      { id: 'mp-ko-a', label: `${away} by KO / TKO`, odds: round2(clamp(aOdds * 1.7, 2.2, 7.2)), group: 'props', groupTitle: 'Method of Victory' },
      { id: 'mp-dec-a', label: `${away} by Decision`, odds: round2(clamp(aOdds * 1.95, 2.4, 8.0)), group: 'props', groupTitle: 'Method of Victory' },
    ],
    extraMarketsCount: 12,
  }
}

function buildMotorsportMarkets(
  home: string,
  away: string,
  hOdds: number,
  aOdds: number,
): Pick<
  BaseFixture,
  | 'primaryTitle'
  | 'primaryOptions'
  | 'handicapTitle'
  | 'handicapOptions'
  | 'totalsTitle'
  | 'totalsOptions'
  | 'propsTitle'
  | 'propsOptions'
  | 'extraMarketsCount'
> {
  return {
    primaryTitle: 'Race Head-to-Head',
    primaryOptions: [
      { id: 'home', label: home, odds: hOdds, group: 'primary', groupTitle: 'Race Head-to-Head' },
      { id: 'away', label: away, odds: aOdds, group: 'primary', groupTitle: 'Race Head-to-Head' },
    ],
    handicapTitle: 'Grid & Margin Handicap',
    handicapOptions: [
      { id: 'rh-h1', label: `${home} -2.5s Gap`, odds: 2.15, group: 'handicap', groupTitle: 'Grid & Margin Handicap' },
      { id: 'rh-a1', label: `${away} +2.5s Gap`, odds: 1.68, group: 'handicap', groupTitle: 'Grid & Margin Handicap' },
      { id: 'rh-h2', label: `${home} Podium Finish`, odds: 1.62, group: 'handicap', groupTitle: 'Grid & Margin Handicap' },
      { id: 'rh-a2', label: `${away} Podium Finish`, odds: 1.88, group: 'handicap', groupTitle: 'Grid & Margin Handicap' },
    ],
    totalsTitle: 'Race Totals & Safety Cars',
    totalsOptions: [
      { id: 'rt-o1', label: 'Over 1.5 Safety Cars', odds: 1.94, group: 'totals', groupTitle: 'Race Totals & Safety Cars' },
      { id: 'rt-u1', label: 'Under 1.5 Safety Cars', odds: 1.86, group: 'totals', groupTitle: 'Race Totals & Safety Cars' },
      { id: 'rt-o2', label: 'Over 16.5 Classified Cars', odds: 1.74, group: 'totals', groupTitle: 'Race Totals & Safety Cars' },
      { id: 'rt-u2', label: 'Under 16.5 Classified Cars', odds: 2.08, group: 'totals', groupTitle: 'Race Totals & Safety Cars' },
    ],
    propsTitle: 'Circuit Special Props',
    propsOptions: [
      { id: 'rp-fl-h', label: `Fastest Lap · ${home}`, odds: 3.1, group: 'props', groupTitle: 'Circuit Special Props' },
      { id: 'rp-fl-a', label: `Fastest Lap · ${away}`, odds: 3.45, group: 'props', groupTitle: 'Circuit Special Props' },
      { id: 'rp-pole-h', label: `Lead Lap 1 · ${home}`, odds: 1.95, group: 'props', groupTitle: 'Circuit Special Props' },
      { id: 'rp-pit-u', label: 'Fastest Pit Stop Under 2.2s', odds: 2.25, group: 'props', groupTitle: 'Circuit Special Props' },
    ],
    extraMarketsCount: 12,
  }
}

function buildOutrightFixture(
  id: string,
  sport: SportKey,
  league: string,
  outrightTitle: string,
  startLabel: string,
  contenders: readonly [string, number][],
  primaryColor: string,
  secondaryColor: string,
): BaseFixture {
  const [c1, c2, c3, c4] = contenders
  return {
    id,
    sport,
    league,
    status: 'outrights',
    isOutright: true,
    outrightTitle,
    home: makeTeam(c1[0], c1[0].slice(0, 3).toUpperCase(), primaryColor, '#0f231b', ['W', 'W', 'W', 'D', 'W']),
    away: makeTeam(c2[0], c2[0].slice(0, 3).toUpperCase(), secondaryColor, '#0f231b', ['W', 'L', 'W', 'W', 'W']),
    startLabel,
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    primaryTitle: 'Tournament Outright Winner',
    primaryOptions: contenders.map(([name, odds], idx) => ({
      id: `out-${idx}`,
      label: name,
      odds,
      group: 'primary',
      groupTitle: 'Tournament Outright Winner',
    })),
    handicapTitle: 'Top 2 / Finalist Finish',
    handicapOptions: [
      { id: 'top2-0', label: `${c1[0]} · Top 2`, odds: round2(clamp(c1[1] * 0.56, 1.25, 4.5)), group: 'handicap', groupTitle: 'Top 2 / Finalist Finish' },
      { id: 'top2-1', label: `${c2[0]} · Top 2`, odds: round2(clamp(c2[1] * 0.58, 1.32, 5.2)), group: 'handicap', groupTitle: 'Top 2 / Finalist Finish' },
      { id: 'top2-2', label: `${c3[0]} · Top 2`, odds: round2(clamp(c3[1] * 0.6, 1.48, 6.4)), group: 'handicap', groupTitle: 'Top 2 / Finalist Finish' },
      { id: 'top2-3', label: `${c4[0]} · Top 2`, odds: round2(clamp(c4[1] * 0.62, 1.65, 8.2)), group: 'handicap', groupTitle: 'Top 2 / Finalist Finish' },
    ],
    totalsTitle: 'Outright Winning Margin',
    totalsOptions: [
      { id: 'om-fav', label: 'Favorite Wins Outright', odds: round2(clamp(c1[1] * 0.92, 1.6, 3.8)), group: 'totals', groupTitle: 'Outright Winning Margin' },
      { id: 'om-fld', label: 'Field Beats Favorite', odds: round2(clamp(1.38 + (c1[1] > 3 ? 0.12 : 0.42), 1.35, 2.4)), group: 'totals', groupTitle: 'Outright Winning Margin' },
      { id: 'om-und', label: 'First-Time Champion · Yes', odds: 2.35, group: 'totals', groupTitle: 'Outright Winning Margin' },
      { id: 'om-rep', label: 'Defending Champ Retains', odds: 2.85, group: 'totals', groupTitle: 'Outright Winning Margin' },
    ],
    propsTitle: 'MVP / Special Outright Props',
    propsOptions: [
      { id: 'op-mvp1', label: `Finals MVP from ${c1[0]}`, odds: round2(clamp(c1[1] * 1.12, 2.1, 7.5)), group: 'props', groupTitle: 'MVP / Special Outright Props' },
      { id: 'op-mvp2', label: `Finals MVP from ${c2[0]}`, odds: round2(clamp(c2[1] * 1.15, 2.4, 8.8)), group: 'props', groupTitle: 'MVP / Special Outright Props' },
      { id: 'op-sweep', label: 'Decided in Final Round', odds: 1.92, group: 'props', groupTitle: 'MVP / Special Outright Props' },
      { id: 'op-upset', label: 'Underdog Seed in Final', odds: 2.65, group: 'props', groupTitle: 'MVP / Special Outright Props' },
    ],
    extraMarketsCount: 12,
  }
}

const CATALOG_FIXTURES: BaseFixture[] = [
  // ---- LIVE (9 Fixtures across all 6 sports & top leagues) ----
  {
    id: 'soc-live-1',
    sport: 'Soccer',
    league: 'Champions Practice Cup',
    status: 'live',
    home: makeTeam('Aurora Foxes', 'AUR', '#00e701', '#0a3a25', ['W', 'W', 'D', 'W', 'W']),
    away: makeTeam('Cobalt Owls', 'COB', '#38bdf8', '#0c2d48', ['W', 'D', 'W', 'L', 'W']),
    startLabel: "Live · 64'",
    baseClockMinute: 64,
    baseScoreHome: 1,
    baseScoreAway: 1,
    ...buildSoccerMarkets('Aurora Foxes', 'Cobalt Owls', 1.92, 3.25, 2.38),
  },
  {
    id: 'soc-live-2',
    sport: 'Soccer',
    league: 'Premier Practice League',
    status: 'live',
    home: makeTeam('Emerald Rovers', 'EMR', '#10b981', '#064e3b', ['W', 'W', 'W', 'D', 'W']),
    away: makeTeam('Harbor City', 'HBC', '#f43f5e', '#4c0519', ['L', 'W', 'D', 'L', 'W']),
    startLabel: "Live · 38'",
    baseClockMinute: 38,
    baseScoreHome: 2,
    baseScoreAway: 0,
    ...buildSoccerMarkets('Emerald Rovers', 'Harbor City', 1.38, 4.75, 6.8),
  },
  {
    id: 'soc-live-3',
    sport: 'Soccer',
    league: 'V-League Pro',
    status: 'live',
    home: makeTeam('Saigon Strikers', 'SGN', '#f59e0b', '#451a03', ['W', 'D', 'W', 'W', 'L']),
    away: makeTeam('Hanoi United', 'HAN', '#ef4444', '#450a0a', ['W', 'W', 'L', 'D', 'W']),
    startLabel: "Live · 71'",
    baseClockMinute: 71,
    baseScoreHome: 2,
    baseScoreAway: 1,
    ...buildSoccerMarkets('Saigon Strikers', 'Hanoi United', 1.56, 3.85, 5.1),
  },
  {
    id: 'bball-live-1',
    sport: 'Basketball',
    league: 'Metro Hoops Arena',
    status: 'live',
    home: makeTeam('Mint Meteors', 'MNT', '#34d399', '#064e3b', ['W', 'W', 'L', 'W', 'W']),
    away: makeTeam('Solar Kites', 'SOL', '#fbbf24', '#451a03', ['W', 'L', 'W', 'W', 'L']),
    startLabel: 'Live · Q3 04:12',
    baseClockMinute: 4,
    baseClockSec: 12,
    basePeriod: 3,
    baseScoreHome: 78,
    baseScoreAway: 74,
    ...buildBasketballMarkets('Mint Meteors', 'Solar Kites', 1.68, 2.24, 216.5),
  },
  {
    id: 'esp-live-1',
    sport: 'Esports',
    league: 'CS2 Major Arena',
    status: 'live',
    home: makeTeam('Ruby Rooks', 'RBY', '#f43f5e', '#4c0519', ['W', 'W', 'W', 'L', 'W']),
    away: makeTeam('Violet Vectors', 'VLV', '#a855f7', '#3b0764', ['W', 'L', 'W', 'W', 'W']),
    startLabel: 'Live · Map 2 · 11-9',
    baseClockMinute: 20,
    basePeriod: 2,
    baseScoreHome: 11,
    baseScoreAway: 9,
    ...buildEsportsMarkets('Ruby Rooks', 'Violet Vectors', 1.62, 2.28, 'cs2'),
  },
  {
    id: 'esp-live-2',
    sport: 'Esports',
    league: 'LoL Worlds Sim',
    status: 'live',
    home: makeTeam('Obsidian Five', 'OBS', '#22d3ee', '#083344', ['W', 'W', 'L', 'W', 'W']),
    away: makeTeam('Celestial Drift', 'CEL', '#facc15', '#422006', ['W', 'W', 'W', 'W', 'L']),
    startLabel: 'Live · G3 · 28:14',
    baseClockMinute: 28,
    baseClockSec: 14,
    basePeriod: 3,
    baseScoreHome: 14,
    baseScoreAway: 11,
    ...buildEsportsMarkets('Obsidian Five', 'Celestial Drift', 1.74, 2.08, 'lol'),
  },
  {
    id: 'ten-live-1',
    sport: 'Tennis',
    league: 'Grand Slam Tour',
    status: 'live',
    home: makeTeam('L. Vance', 'VAN', '#00e701', '#052e16', ['W', 'W', 'W', 'L', 'W']),
    away: makeTeam('K. Mercer', 'MRC', '#fb923c', '#431407', ['W', 'L', 'W', 'W', 'W']),
    startLabel: 'Live · Set 3 · 4-3',
    baseClockMinute: 4,
    basePeriod: 3,
    baseScoreHome: 4,
    baseScoreAway: 3,
    ...buildTennisMarkets('L. Vance', 'K. Mercer', 1.76, 2.06),
  },
  {
    id: 'mma-live-1',
    sport: 'MMA',
    league: 'Championship Fight Night',
    status: 'live',
    home: makeTeam('D. "Iron" Kovač', 'KOV', '#ef4444', '#450a0a', ['W', 'W', 'W', 'W', 'L']),
    away: makeTeam('R. Silva', 'SIL', '#38bdf8', '#082f49', ['W', 'W', 'L', 'W', 'W']),
    startLabel: 'Live · R2 · 03:18',
    baseClockMinute: 3,
    baseClockSec: 18,
    basePeriod: 2,
    baseScoreHome: 48,
    baseScoreAway: 41,
    ...buildMmaMarkets('D. "Iron" Kovač', 'R. Silva', 1.64, 2.26),
  },
  {
    id: 'moto-live-1',
    sport: 'Motorsport',
    league: 'Grand Prix Circuit',
    status: 'live',
    home: makeTeam('A. Moretti', 'MOR', '#f97316', '#431407', ['W', 'W', 'D', 'W', 'W']),
    away: makeTeam('L. Cortez', 'COR', '#06b6d4', '#083344', ['W', 'L', 'W', 'W', 'W']),
    startLabel: 'Live · Lap 41/58',
    baseClockMinute: 41,
    basePeriod: 58,
    baseScoreHome: 1,
    baseScoreAway: 2,
    ...buildMotorsportMarkets('A. Moretti', 'L. Cortez', 1.72, 2.12),
  },

  // ---- STARTING SOON (6 Fixtures across all 6 sports) ----
  {
    id: 'soc-soon-1',
    sport: 'Soccer',
    league: 'Champions Practice Cup',
    status: 'starting-soon',
    home: makeTeam('Apex Athletic', 'APX', '#22c55e', '#052e16', ['W', 'W', 'D', 'W', 'W']),
    away: makeTeam('Velvet Sporting', 'VLV', '#c084fc', '#3b0764', ['D', 'W', 'W', 'L', 'W']),
    startLabel: 'In 8 min',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildSoccerMarkets('Apex Athletic', 'Velvet Sporting', 2.05, 3.4, 3.65),
  },
  {
    id: 'bball-soon-1',
    sport: 'Basketball',
    league: 'Metro Hoops Arena',
    status: 'starting-soon',
    home: makeTeam('Neon Knights', 'NKN', '#00e701', '#052e16', ['W', 'L', 'W', 'W', 'W']),
    away: makeTeam('Cinder Hawks', 'CHK', '#fb7185', '#4c0519', ['L', 'W', 'W', 'L', 'W']),
    startLabel: 'In 14 min',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildBasketballMarkets('Neon Knights', 'Cinder Hawks', 1.82, 2.02, 221.5),
  },
  {
    id: 'esp-soon-1',
    sport: 'Esports',
    league: 'Valorant Masters',
    status: 'starting-soon',
    home: makeTeam('Prism Pulse', 'PRS', '#f43f5e', '#4c0519', ['W', 'W', 'W', 'L', 'W']),
    away: makeTeam('Shadow Guild', 'SHD', '#60a5fa', '#172554', ['W', 'L', 'W', 'W', 'L']),
    startLabel: 'In 19 min',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildEsportsMarkets('Prism Pulse', 'Shadow Guild', 1.78, 2.04, 'val'),
  },
  {
    id: 'ten-soon-1',
    sport: 'Tennis',
    league: 'Grand Slam Tour',
    status: 'starting-soon',
    home: makeTeam('S. Alverez', 'ALV', '#eab308', '#422006', ['W', 'W', 'W', 'W', 'L']),
    away: makeTeam('M. Lindqvist', 'LND', '#38bdf8', '#082f49', ['W', 'L', 'W', 'W', 'W']),
    startLabel: 'In 28 min',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildTennisMarkets('S. Alverez', 'M. Lindqvist', 1.64, 2.26),
  },
  {
    id: 'mma-soon-1',
    sport: 'MMA',
    league: 'Championship Fight Night',
    status: 'starting-soon',
    home: makeTeam('T. Holloway', 'HOL', '#f97316', '#431407', ['W', 'W', 'W', 'L', 'W']),
    away: makeTeam('N. Petrov', 'PET', '#94a3b8', '#1e293b', ['W', 'W', 'L', 'W', 'W']),
    startLabel: 'In 38 min',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildMmaMarkets('T. Holloway', 'N. Petrov', 1.85, 1.98),
  },
  {
    id: 'moto-soon-1',
    sport: 'Motorsport',
    league: 'Grand Prix Circuit',
    status: 'starting-soon',
    home: makeTeam('J. Lindholm', 'LIN', '#a3e635', '#1a2e05', ['W', 'D', 'W', 'W', 'L']),
    away: makeTeam('K. Sato', 'SAT', '#ec4899', '#500724', ['W', 'W', 'L', 'W', 'W']),
    startLabel: 'In 46 min',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildMotorsportMarkets('J. Lindholm', 'K. Sato', 1.91, 1.91),
  },

  // ---- UPCOMING (7 Fixtures across all 6 sports & featured leagues) ----
  {
    id: 'soc-up-1',
    sport: 'Soccer',
    league: 'Premier Practice League',
    status: 'upcoming',
    home: makeTeam('Crown Wanderers', 'CRW', '#fbbf24', '#451a03', ['W', 'W', 'D', 'W', 'L']),
    away: makeTeam('Bayside FC', 'BAY', '#38bdf8', '#0c4a6e', ['D', 'W', 'L', 'W', 'W']),
    startLabel: 'Today · 20:30',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildSoccerMarkets('Crown Wanderers', 'Bayside FC', 1.84, 3.55, 4.25),
  },
  {
    id: 'soc-up-2',
    sport: 'Soccer',
    league: 'V-League Pro',
    status: 'upcoming',
    home: makeTeam('Da Nang Dragons', 'DNG', '#f97316', '#431407', ['W', 'D', 'W', 'L', 'W']),
    away: makeTeam('Haiphong Port', 'HPG', '#ef4444', '#450a0a', ['L', 'W', 'D', 'W', 'W']),
    startLabel: 'Today · 21:15',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildSoccerMarkets('Da Nang Dragons', 'Haiphong Port', 2.18, 3.3, 3.25),
  },
  {
    id: 'bball-up-1',
    sport: 'Basketball',
    league: 'Metro Hoops Arena',
    status: 'upcoming',
    home: makeTeam('Iron Grizzlies', 'GRZ', '#60a5fa', '#1e3a8a', ['W', 'W', 'W', 'L', 'W']),
    away: makeTeam('Coastline Stars', 'CST', '#facc15', '#422006', ['W', 'L', 'W', 'W', 'W']),
    startLabel: 'Tonight · 22:00',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildBasketballMarkets('Iron Grizzlies', 'Coastline Stars', 1.74, 2.14, 219.5),
  },
  {
    id: 'esp-up-1',
    sport: 'Esports',
    league: 'CS2 Major Arena',
    status: 'upcoming',
    home: makeTeam('Titan Protocol', 'TTN', '#00e701', '#052e16', ['W', 'W', 'W', 'W', 'L']),
    away: makeTeam('Astral Forge', 'AST', '#c084fc', '#3b0764', ['W', 'L', 'W', 'W', 'W']),
    startLabel: 'Tonight · 23:30',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildEsportsMarkets('Titan Protocol', 'Astral Forge', 1.66, 2.22, 'cs2'),
  },
  {
    id: 'ten-up-1',
    sport: 'Tennis',
    league: 'Grand Slam Tour',
    status: 'upcoming',
    home: makeTeam('E. Novak', 'NOV', '#34d399', '#064e3b', ['W', 'W', 'L', 'W', 'W']),
    away: makeTeam('C. Takahashi', 'TAK', '#fb7185', '#4c0519', ['W', 'W', 'W', 'L', 'W']),
    startLabel: 'Tomorrow · 13:00',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildTennisMarkets('E. Novak', 'C. Takahashi', 1.92, 1.9),
  },
  {
    id: 'mma-up-1',
    sport: 'MMA',
    league: 'Championship Fight Night',
    status: 'upcoming',
    home: makeTeam('M. Reyes', 'REY', '#f43f5e', '#4c0519', ['W', 'W', 'W', 'L', 'W']),
    away: makeTeam('A. Volkov', 'VOL', '#38bdf8', '#0c4a6e', ['W', 'L', 'W', 'W', 'W']),
    startLabel: 'Tomorrow · 19:00',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildMmaMarkets('M. Reyes', 'A. Volkov', 2.08, 1.76),
  },
  {
    id: 'moto-up-1',
    sport: 'Motorsport',
    league: 'Grand Prix Circuit',
    status: 'upcoming',
    home: makeTeam('V. Leclercq', 'LEC', '#ef4444', '#450a0a', ['W', 'W', 'D', 'W', 'W']),
    away: makeTeam('E. Lindberg', 'LBG', '#22d3ee', '#083344', ['W', 'L', 'W', 'W', 'W']),
    startLabel: 'Tomorrow · 15:00',
    baseClockMinute: 0,
    baseScoreHome: 0,
    baseScoreAway: 0,
    ...buildMotorsportMarkets('V. Leclercq', 'E. Lindberg', 1.82, 2.01),
  },

  // ---- TOURNAMENT OUTRIGHTS (6 Fixtures — 1 per sport!) ----
  buildOutrightFixture(
    'out-soc-1',
    'Soccer',
    'Champions Practice Cup',
    'Champions Practice Cup · Outright Trophy Winner',
    'Outright · Final May 30',
    [
      ['Aurora Foxes', 3.1],
      ['Emerald Rovers', 3.85],
      ['Cobalt Owls', 5.4],
      ['Apex Athletic', 7.2],
    ],
    '#00e701',
    '#10b981',
  ),
  buildOutrightFixture(
    'out-bball-1',
    'Basketball',
    'Metro Hoops Arena',
    'Metro Hoops Arena · Championship Ring Winner',
    'Outright · Playoffs',
    [
      ['Mint Meteors', 2.95],
      ['Iron Grizzlies', 4.1],
      ['Neon Knights', 5.25],
      ['Solar Kites', 6.8],
    ],
    '#34d399',
    '#fbbf24',
  ),
  buildOutrightFixture(
    'out-esp-1',
    'Esports',
    'CS2 Major Arena',
    'CS2 Major Arena · Major Championship Outright',
    'Outright · Grand Final',
    [
      ['Ruby Rooks', 2.8],
      ['Titan Protocol', 3.45],
      ['Violet Vectors', 4.9],
      ['Astral Forge', 6.5],
    ],
    '#f43f5e',
    '#a855f7',
  ),
  buildOutrightFixture(
    'out-ten-1',
    'Tennis',
    'Grand Slam Tour',
    'Grand Slam Tour · Singles Title Outright',
    'Outright · Tour Finals',
    [
      ['S. Alverez', 2.65],
      ['L. Vance', 3.9],
      ['E. Novak', 4.75],
      ['K. Mercer', 6.9],
    ],
    '#eab308',
    '#00e701',
  ),
  buildOutrightFixture(
    'out-mma-1',
    'MMA',
    'Championship Fight Night',
    'Fight Night · Division Title Belt Outright',
    'Outright · Main Event',
    [
      ['D. "Iron" Kovač', 2.35],
      ['A. Volkov', 3.6],
      ['T. Holloway', 4.8],
      ['R. Silva', 5.95],
    ],
    '#ef4444',
    '#38bdf8',
  ),
  buildOutrightFixture(
    'out-moto-1',
    'Motorsport',
    'Grand Prix Circuit',
    'Grand Prix Circuit · Drivers Championship Outright',
    'Outright · Season Title',
    [
      ['A. Moretti', 2.45],
      ['V. Leclercq', 3.3],
      ['L. Cortez', 4.65],
      ['J. Lindholm', 7.4],
    ],
    '#f97316',
    '#06b6d4',
  ),
]

function allOptionsOf(fixture: BaseFixture): MarketOption[] {
  return [
    ...fixture.primaryOptions,
    ...fixture.handicapOptions,
    ...fixture.totalsOptions,
    ...fixture.propsOptions,
  ]
}

// ============================================================================
// Deterministic Live Match Engine (Scores, Clocks, Momentum, Telemetry, Odds)
// ============================================================================

function formatLiveClock(fixture: BaseFixture, min: number, sec: number, period: number): string {
  if (fixture.status !== 'live') return fixture.startLabel
  switch (fixture.sport) {
    case 'Soccer':
      return min > 90 ? `90+${min - 90}'` : `${min}'`
    case 'Basketball':
      return `Q${period} ${formatClockPair(min, sec)}`
    case 'Esports':
      return fixture.league.includes('LoL')
        ? `G${period} · ${formatClockPair(min, sec)}`
        : `Map ${period} · R${min}`
    case 'Tennis':
      return `Set ${period} · ${['0', '15', '30', '40'][sec % 4]}-${['0', '15', '30', '40'][(sec + 1) % 4]}`
    case 'MMA':
      return `R${period} · ${formatClockPair(min, sec)}`
    case 'Motorsport':
      return `Lap ${min}/${period}`
  }
}

function formatLiveScore(fixture: BaseFixture, home: number, away: number, period: number): string {
  if (fixture.status !== 'live') return ''
  if (fixture.sport === 'Tennis') return `6-4, 4-6, ${home}-${away}`
  if (fixture.sport === 'MMA') return `${home} - ${away} SIG`
  if (fixture.sport === 'Motorsport') return `P${home} vs P${away}`
  if (fixture.sport === 'Esports' && fixture.league.includes('LoL')) return `${home} - ${away} K`
  if (fixture.sport === 'Esports') return `${home} - ${away}`
  void period
  return `${home} - ${away}`
}

function buildTelemetryStats(
  fixture: BaseFixture,
  scoreHome: number,
  scoreAway: number,
  possHome: number,
  seed: string,
): TelemetryStat[] {
  const possAway = 100 - possHome
  switch (fixture.sport) {
    case 'Soccer': {
      const sH = 6 + scoreHome * 2 + hashInt(`${seed}:sh`, 0, 5)
      const sA = 5 + scoreAway * 2 + hashInt(`${seed}:sa`, 0, 5)
      const onH = Math.max(scoreHome, Math.round(sH * 0.45))
      const onA = Math.max(scoreAway, Math.round(sA * 0.42))
      const xgH = round2(scoreHome * 0.65 + sH * 0.08 + hashFloat(`${seed}:xgh`) * 0.35)
      const xgA = round2(scoreAway * 0.65 + sA * 0.08 + hashFloat(`${seed}:xga`) * 0.35)
      const cH = 3 + hashInt(`${seed}:ch`, 0, 5)
      const cA = 2 + hashInt(`${seed}:ca`, 0, 5)
      return [
        { label: 'Possession', homeVal: `${possHome}%`, awayVal: `${possAway}%`, homePct: possHome },
        {
          label: 'Shots (On Target)',
          homeVal: `${sH} (${onH})`,
          awayVal: `${sA} (${onA})`,
          homePct: Math.round((sH / Math.max(1, sH + sA)) * 100),
        },
        {
          label: 'Expected Goals (xG)',
          homeVal: xgH.toFixed(2),
          awayVal: xgA.toFixed(2),
          homePct: Math.round((xgH / Math.max(0.1, xgH + xgA)) * 100),
        },
        {
          label: 'Corners',
          homeVal: String(cH),
          awayVal: String(cA),
          homePct: Math.round((cH / Math.max(1, cH + cA)) * 100),
        },
      ]
    }
    case 'Basketball': {
      const fgH = 44 + hashInt(`${seed}:fgh`, 0, 11)
      const fgA = 43 + hashInt(`${seed}:fga`, 0, 11)
      const t3H = 8 + hashInt(`${seed}:3h`, 0, 7)
      const t3A = 7 + hashInt(`${seed}:3a`, 0, 7)
      const rebH = 26 + hashInt(`${seed}:rh`, 0, 10)
      const rebA = 25 + hashInt(`${seed}:ra`, 0, 10)
      return [
        { label: 'Pace Control', homeVal: `${possHome}%`, awayVal: `${possAway}%`, homePct: possHome },
        { label: 'Field Goal %', homeVal: `${fgH}%`, awayVal: `${fgA}%`, homePct: Math.round((fgH / (fgH + fgA)) * 100) },
        { label: '3PT Made', homeVal: String(t3H), awayVal: String(t3A), homePct: Math.round((t3H / Math.max(1, t3H + t3A)) * 100) },
        { label: 'Rebounds', homeVal: String(rebH), awayVal: String(rebA), homePct: Math.round((rebH / Math.max(1, rebH + rebA)) * 100) },
      ]
    }
    case 'Esports': {
      const kH = 38 + scoreHome * 3 + hashInt(`${seed}:kh`, 0, 8)
      const kA = 36 + scoreAway * 3 + hashInt(`${seed}:ka`, 0, 8)
      const econH = 18 + hashInt(`${seed}:eh`, 0, 14)
      const econA = 17 + hashInt(`${seed}:ea`, 0, 14)
      const objH = 3 + hashInt(`${seed}:oh`, 0, 4)
      const objA = 2 + hashInt(`${seed}:oa`, 0, 4)
      return [
        { label: 'Map Control', homeVal: `${possHome}%`, awayVal: `${possAway}%`, homePct: possHome },
        { label: 'Eliminations', homeVal: String(kH), awayVal: String(kA), homePct: Math.round((kH / Math.max(1, kH + kA)) * 100) },
        { label: 'Team Economy', homeVal: `${econH}K`, awayVal: `${econA}K`, homePct: Math.round((econH / Math.max(1, econH + econA)) * 100) },
        { label: 'Objectives', homeVal: String(objH), awayVal: String(objA), homePct: Math.round((objH / Math.max(1, objH + objA)) * 100) },
      ]
    }
    case 'Tennis': {
      const svH = 61 + hashInt(`${seed}:svh`, 0, 16)
      const svA = 59 + hashInt(`${seed}:sva`, 0, 16)
      const acH = 6 + hashInt(`${seed}:ach`, 0, 8)
      const acA = 5 + hashInt(`${seed}:aca`, 0, 8)
      const winH = 22 + hashInt(`${seed}:wnh`, 0, 12)
      const winA = 20 + hashInt(`${seed}:wna`, 0, 12)
      return [
        { label: 'Rally Dominance', homeVal: `${possHome}%`, awayVal: `${possAway}%`, homePct: possHome },
        { label: '1st Serve %', homeVal: `${svH}%`, awayVal: `${svA}%`, homePct: Math.round((svH / (svH + svA)) * 100) },
        { label: 'Aces', homeVal: String(acH), awayVal: String(acA), homePct: Math.round((acH / Math.max(1, acH + acA)) * 100) },
        { label: 'Winners', homeVal: String(winH), awayVal: String(winA), homePct: Math.round((winH / Math.max(1, winH + winA)) * 100) },
      ]
    }
    case 'MMA': {
      const tdH = 1 + hashInt(`${seed}:tdh`, 0, 3)
      const tdA = hashInt(`${seed}:tda`, 0, 3)
      const accH = 48 + hashInt(`${seed}:accH`, 0, 18)
      const accA = 44 + hashInt(`${seed}:accA`, 0, 18)
      return [
        { label: 'Octagon Control', homeVal: `${possHome}%`, awayVal: `${possAway}%`, homePct: possHome },
        {
          label: 'Sig. Strikes',
          homeVal: String(scoreHome),
          awayVal: String(scoreAway),
          homePct: Math.round((scoreHome / Math.max(1, scoreHome + scoreAway)) * 100),
        },
        { label: 'Strike Acc %', homeVal: `${accH}%`, awayVal: `${accA}%`, homePct: Math.round((accH / (accH + accA)) * 100) },
        { label: 'Takedowns', homeVal: String(tdH), awayVal: String(tdA), homePct: Math.round((tdH / Math.max(1, tdH + tdA)) * 100) },
      ]
    }
    case 'Motorsport': {
      const gap = round2(0.35 + hashFloat(`${seed}:gap`) * 1.85)
      const speedH = 324 + hashInt(`${seed}:sph`, 0, 14)
      const speedA = 322 + hashInt(`${seed}:spa`, 0, 14)
      const drsActive = gap < 1.0
      return [
        { label: 'Track Pace', homeVal: `${possHome}%`, awayVal: `${possAway}%`, homePct: possHome },
        { label: 'Live Gap', homeVal: 'LEAD', awayVal: `+${gap.toFixed(2)}s`, homePct: gap < 1 ? 54 : 68 },
        { label: 'Speed Trap', homeVal: `${speedH} km/h`, awayVal: `${speedA} km/h`, homePct: Math.round((speedH / (speedH + speedA)) * 100) },
        { label: 'DRS / Tyre', homeVal: 'MED · Clean', awayVal: drsActive ? 'DRS OPEN' : 'SOFT · Push', homePct: drsActive ? 46 : 60 },
      ]
    }
  }
}

function buildPlayByPlay(
  fixture: BaseFixture,
  attackingSide: 'home' | 'away' | 'neutral',
  scoreFlashSide: 'home' | 'away' | null,
  seed: string,
): string {
  const actor = attackingSide === 'away' ? fixture.away.name : fixture.home.name
  if (scoreFlashSide) {
    const scorer = scoreFlashSide === 'home' ? fixture.home.name : fixture.away.name
    switch (fixture.sport) {
      case 'Soccer':
        return `GOAL! ${scorer} buries it into the top corner!`
      case 'Basketball':
        return `SPLASH! ${scorer} knocks down a clutch bucket!`
      case 'Esports':
        return `ROUND WON! ${scorer} closes out the clutch site hold!`
      case 'Tennis':
        return `GAME ${scorer}! Deep crosscourt winner seals it!`
      case 'MMA':
        return `BIG EXCHANGE! ${scorer} lands a clean combination!`
      case 'Motorsport':
        return `OVERTAKE! ${scorer} dives inside through Turn 4!`
    }
  }
  const phrases: Record<SportKey, readonly string[]> = {
    Soccer: [
      `Dangerous attack — ${actor} driving down the flank`,
      `${actor} probing the edge of the penalty box`,
      `Corner pressure building for ${actor}`,
      `High press recovery in midfield by ${actor}`,
    ],
    Basketball: [
      `${actor} running transition break off the defensive glass`,
      `Pick-and-roll action at the perimeter for ${actor}`,
      `${actor} spacing the floor for a corner triple`,
      `Paint touch and kick-out momentum for ${actor}`,
    ],
    Esports: [
      `${actor} executing utility split toward A-Site`,
      `Mid-control duel tilting toward ${actor}`,
      `${actor} holding crossfire with full buy economy`,
      `Objective setup and vision sweep by ${actor}`,
    ],
    Tennis: [
      `${actor} dictating baseline rally with heavy topspin`,
      `Deep first serve pushing opponent behind the baseline`,
      `Net approach pressure from ${actor} on break point`,
      `Crisp down-the-line backhand surge by ${actor}`,
    ],
    MMA: [
      `${actor} controlling octagon center with sharp jabs`,
      `Cage clinch pressure — ${actor} working body shots`,
      `Level change feint and leg kick combination by ${actor}`,
      `High-pace striking exchange in center ring`,
    ],
    Motorsport: [
      `${actor} setting purple Sector 2 split on clean air`,
      `Slipstream tow down the main straight — DRS range`,
      `Late braking into chicane — ${actor} defending apex`,
      `Tyre deg management phase approaching pit window`,
    ],
  }
  const list = phrases[fixture.sport]
  return list[hashInt(`${seed}:pbp`, 0, list.length - 1)]
}

function createInitialLiveState(fixture: BaseFixture, anchor: number): LiveFixtureState {
  const seed = `${fixture.id}:${anchor}:0`
  const possHome = clamp(44 + hashInt(`${seed}:poss`, 0, 14), 34, 66)
  const attackingSide: 'home' | 'away' | 'neutral' =
    possHome >= 52 ? 'home' : possHome <= 48 ? 'away' : 'neutral'
  const ballX = attackingSide === 'home' ? 66 : attackingSide === 'away' ? 34 : 50
  const ballY = 30 + hashInt(`${seed}:by`, 0, 40)
  const period = fixture.basePeriod ?? 1
  const sec = fixture.baseClockSec ?? 0
  const momentumBars = Array.from({ length: 16 }, (_, idx) => {
    const raw = (hashFloat(`${seed}:mom:${idx}`) - 0.5) * 1.8
    return clamp(round2(raw), -1, 1)
  })
  const oddsMap: Record<string, OddsQuote> = {}
  for (const opt of allOptionsOf(fixture)) {
    oddsMap[selectionKeyFor(fixture.id, opt)] = {
      odds: opt.odds,
      prevOdds: opt.odds,
      drift: 'flat',
    }
  }
  return {
    fixtureId: fixture.id,
    clockMinute: fixture.baseClockMinute,
    clockSec: sec,
    period,
    clockDisplay: formatLiveClock(fixture, fixture.baseClockMinute, sec, period),
    scoreHome: fixture.baseScoreHome,
    scoreAway: fixture.baseScoreAway,
    scoreDisplay: formatLiveScore(fixture, fixture.baseScoreHome, fixture.baseScoreAway, period),
    scoreFlashSide: null,
    possessionHome: possHome,
    ballX,
    ballY,
    attackingSide,
    playByPlay: buildPlayByPlay(fixture, attackingSide, null, seed),
    momentumBars,
    stats: buildTelemetryStats(fixture, fixture.baseScoreHome, fixture.baseScoreAway, possHome, seed),
    oddsMap,
  }
}

function advanceLiveState(
  fixture: BaseFixture,
  prev: LiveFixtureState,
  anchor: number,
  tick: number,
): LiveFixtureState {
  const seed = `${fixture.id}:${anchor}:${tick}`
  if (fixture.status !== 'live') {
    // Subtle pre-match market line drift only on select ticks
    const oddsMap: Record<string, OddsQuote> = {}
    for (const opt of allOptionsOf(fixture)) {
      const key = selectionKeyFor(fixture.id, opt)
      const current = prev.oddsMap[key]?.odds ?? opt.odds
      const shouldMove = hashFloat(`${seed}:pre:${opt.id}`) < 0.14
      const step = shouldMove ? (hashFloat(`${seed}:predir:${opt.id}`) - 0.5) * 0.06 : 0
      const nextOdds = round2(clamp(current + step, Math.max(1.08, opt.odds * 0.85), opt.odds * 1.18))
      const drift: OddsDrift =
        nextOdds > current + 0.005 ? 'up' : nextOdds < current - 0.005 ? 'down' : 'flat'
      oddsMap[key] = { odds: nextOdds, prevOdds: current, drift }
    }
    return { ...prev, oddsMap }
  }

  let clockMinute = prev.clockMinute
  let clockSec = prev.clockSec
  let period = prev.period
  let scoreHome = prev.scoreHome
  let scoreAway = prev.scoreAway
  let scoreFlashSide: 'home' | 'away' | null = null

  // Advance sport-specific clock & scoring
  const scoreRoll = hashFloat(`${seed}:score`)
  const sideRoll = hashFloat(`${seed}:side`)
  const homeBias = prev.possessionHome / 100

  switch (fixture.sport) {
    case 'Soccer': {
      if (tick % 2 === 0) {
        clockMinute = clockMinute >= 94 ? 46 : clockMinute + 1
      }
      if (scoreRoll < 0.055) {
        if (sideRoll < homeBias) {
          scoreHome += 1
          scoreFlashSide = 'home'
        } else {
          scoreAway += 1
          scoreFlashSide = 'away'
        }
      }
      break
    }
    case 'Basketball': {
      const deltaSec = 11 + hashInt(`${seed}:bsec`, 0, 8)
      const totalSec = clockMinute * 60 + clockSec - deltaSec
      if (totalSec <= 0) {
        period = period >= 4 ? 1 : period + 1
        clockMinute = 11
        clockSec = 45
      } else {
        clockMinute = Math.floor(totalSec / 60)
        clockSec = totalSec % 60
      }
      if (scoreRoll < 0.42) {
        const pts = hashFloat(`${seed}:pts`) < 0.34 ? 3 : 2
        if (sideRoll < homeBias) {
          scoreHome += pts
          scoreFlashSide = 'home'
        } else {
          scoreAway += pts
          scoreFlashSide = 'away'
        }
      }
      break
    }
    case 'Esports': {
      if (fixture.league.includes('LoL')) {
        const total = clockMinute * 60 + clockSec + 16
        clockMinute = Math.floor(total / 60)
        clockSec = total % 60
        if (scoreRoll < 0.24) {
          if (sideRoll < homeBias) {
            scoreHome += 1
            scoreFlashSide = 'home'
          } else {
            scoreAway += 1
            scoreFlashSide = 'away'
          }
        }
      } else {
        if (scoreRoll < 0.22) {
          clockMinute = clockMinute >= 28 ? 1 : clockMinute + 1
          if (sideRoll < homeBias) {
            scoreHome = scoreHome >= 15 ? 8 : scoreHome + 1
            scoreFlashSide = 'home'
          } else {
            scoreAway = scoreAway >= 15 ? 7 : scoreAway + 1
            scoreFlashSide = 'away'
          }
        }
      }
      break
    }
    case 'Tennis': {
      clockSec = (clockSec + 1) % 8
      if (scoreRoll < 0.14) {
        if (sideRoll < homeBias) {
          scoreHome = scoreHome >= 6 ? 1 : scoreHome + 1
          scoreFlashSide = 'home'
        } else {
          scoreAway = scoreAway >= 6 ? 1 : scoreAway + 1
          scoreFlashSide = 'away'
        }
      }
      break
    }
    case 'MMA': {
      const total = clockMinute * 60 + clockSec - 14
      if (total <= 0) {
        period = period >= 5 ? 1 : period + 1
        clockMinute = 4
        clockSec = 50
      } else {
        clockMinute = Math.floor(total / 60)
        clockSec = total % 60
      }
      if (scoreRoll < 0.35) {
        const strikes = 1 + hashInt(`${seed}:str`, 0, 3)
        if (sideRoll < homeBias) {
          scoreHome += strikes
          scoreFlashSide = 'home'
        } else {
          scoreAway += strikes
          scoreFlashSide = 'away'
        }
      }
      break
    }
    case 'Motorsport': {
      if (tick % 3 === 0) {
        clockMinute = clockMinute >= period ? 12 : clockMinute + 1
      }
      if (scoreRoll < 0.08) {
        const swapHome = scoreHome === 1 ? 2 : 1
        scoreHome = swapHome
        scoreAway = swapHome === 1 ? 2 : 1
        scoreFlashSide = swapHome === 1 ? 'home' : 'away'
      }
      break
    }
  }

  // Smooth possession & radar wave movement
  const momDelta = (hashFloat(`${seed}:md`) - 0.5) * 6 + (scoreFlashSide === 'home' ? 4 : scoreFlashSide === 'away' ? -4 : 0)
  const possessionHome = Math.round(clamp(prev.possessionHome + momDelta, 32, 68))
  const waveRoll = hashFloat(`${seed}:wave`)
  const attackingSide: 'home' | 'away' | 'neutral' =
    scoreFlashSide ?? (waveRoll < possessionHome / 100 - 0.06 ? 'home' : waveRoll > possessionHome / 100 + 0.06 ? 'away' : 'neutral')

  const targetX =
    attackingSide === 'home'
      ? 64 + hashInt(`${seed}:bx`, 0, 24)
      : attackingSide === 'away'
        ? 12 + hashInt(`${seed}:bx`, 0, 24)
        : 40 + hashInt(`${seed}:bx`, 0, 20)
  const targetY = 18 + hashInt(`${seed}:by`, 0, 64)

  const momPulse =
    attackingSide === 'home'
      ? round2(0.32 + hashFloat(`${seed}:mp`) * 0.65)
      : attackingSide === 'away'
        ? round2(-(0.32 + hashFloat(`${seed}:mp`) * 0.65))
        : round2((hashFloat(`${seed}:mp`) - 0.5) * 0.4)
  const momentumBars = [...prev.momentumBars.slice(1), momPulse]

  // Live odds drift influenced by score differential & momentum
  const scoreShift =
    scoreFlashSide === 'home' ? -0.14 : scoreFlashSide === 'away' ? 0.14 : 0
  const oddsMap: Record<string, OddsQuote> = {}
  for (const opt of allOptionsOf(fixture)) {
    const key = selectionKeyFor(fixture.id, opt)
    const current = prev.oddsMap[key]?.odds ?? opt.odds
    const jitter = (hashFloat(`${seed}:od:${opt.id}`) - 0.5) * 0.09
    const isHomeOpt =
      opt.id === 'home'
      || opt.id.includes('-h')
      || opt.label.includes(fixture.home.name)
    const isAwayOpt =
      opt.id === 'away'
      || opt.id.includes('-a')
      || opt.label.includes(fixture.away.name)
    const directional = isHomeOpt ? scoreShift : isAwayOpt ? -scoreShift : scoreShift * 0.25
    const nextOdds = round2(
      clamp(
        current * (1 + directional) + jitter,
        Math.max(1.06, opt.odds * 0.55),
        Math.min(26, opt.odds * 2.15),
      ),
    )
    const drift: OddsDrift =
      nextOdds > current + 0.008 ? 'up' : nextOdds < current - 0.008 ? 'down' : 'flat'
    oddsMap[key] = { odds: nextOdds, prevOdds: current, drift }
  }

  return {
    fixtureId: fixture.id,
    clockMinute,
    clockSec,
    period,
    clockDisplay: formatLiveClock(fixture, clockMinute, clockSec, period),
    scoreHome,
    scoreAway,
    scoreDisplay: formatLiveScore(fixture, scoreHome, scoreAway, period),
    scoreFlashSide,
    possessionHome,
    ballX: targetX,
    ballY: targetY,
    attackingSide,
    playByPlay: buildPlayByPlay(fixture, attackingSide, scoreFlashSide, seed),
    momentumBars,
    stats: buildTelemetryStats(fixture, scoreHome, scoreAway, possessionHome, seed),
    oddsMap,
  }
}

// ============================================================================
// UI Subcomponents
// ============================================================================

function SportIcon({ sport, className = 'h-3.5 w-3.5' }: { sport: SportKey | 'All'; className?: string }) {
  switch (sport) {
    case 'Soccer':
      return <Trophy className={className} />
    case 'Basketball':
      return <Target className={className} />
    case 'Esports':
      return <Gamepad2 className={className} />
    case 'Tennis':
      return <Sparkles className={className} />
    case 'MMA':
      return <Swords className={className} />
    case 'Motorsport':
      return <Zap className={className} />
    default:
      return <Layers className={className} />
  }
}

function TeamCrest({ team, size = 'md' }: { team: TeamMeta; size?: 'sm' | 'md' | 'lg' }) {
  const dims = size === 'lg' ? 'h-11 w-11 text-xs' : size === 'md' ? 'h-8 w-8 text-[10px]' : 'h-6 w-6 text-[9px]'
  return (
    <span
      className={`relative inline-grid shrink-0 place-items-center rounded-xl border font-black tracking-tight shadow-inner ${dims}`}
      style={{
        background: `linear-gradient(145deg, ${team.primary}2c 0%, ${team.secondary} 100%)`,
        borderColor: `${team.primary}88`,
        color: team.primary,
      }}
      aria-hidden="true"
    >
      <Shield className="pointer-events-none absolute inset-0 m-auto h-[82%] w-[82%] opacity-20" />
      <span className="relative z-10">{team.short}</span>
    </span>
  )
}

function OddsPillButton({
  label,
  odds,
  drift,
  active,
  compact = false,
  onClick,
}: {
  label: string
  odds: number
  drift: OddsDrift
  active: boolean
  compact?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`group relative flex min-w-0 items-center justify-between gap-1.5 overflow-hidden rounded-lg border text-left transition-all duration-150 ${
        compact ? 'px-2.5 py-2' : 'px-3 py-2.5'
      } ${
        active
          ? 'border-[#00e701] bg-gradient-to-b from-[#00e701] to-[#00c74d] text-[#041d08] shadow-[0_0_18px_rgba(0,231,1,0.34)]'
          : 'border-[#263830] bg-[#0b1713] text-white hover:border-[#ffdf1a]/70 hover:bg-[#132920]'
      }`}
    >
      <span
        className={`min-w-0 truncate font-bold ${compact ? 'text-[11px]' : 'text-xs'} ${
          active ? 'text-[#041d08]' : 'text-[#c7dfd4]'
        }`}
      >
        {label}
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {drift === 'up' && (
          <span
            className={`text-[9px] font-black leading-none ${active ? 'text-[#041d08]' : 'text-[#00e701]'}`}
            aria-label="Odds drifted up"
          >
            ▲
          </span>
        )}
        {drift === 'down' && (
          <span
            className={`text-[9px] font-black leading-none ${active ? 'text-[#5b0b1a]' : 'text-[#fb7185]'}`}
            aria-label="Odds shortened"
          >
            ▼
          </span>
        )}
        <span
          className={`font-black tabular-nums ${compact ? 'text-xs' : 'text-sm'} ${
            active
              ? 'text-[#041d08]'
              : drift === 'up'
                ? 'text-[#4ade80]'
                : drift === 'down'
                  ? 'text-[#fda4af]'
                  : 'text-[#ffdf1a]'
          }`}
        >
          {odds.toFixed(2)}
        </span>
      </span>
    </button>
  )
}

function StadiumRadarSvg({
  fixture,
  live,
}: {
  fixture: BaseFixture
  live: LiveFixtureState
}) {
  const bx = (live.ballX / 100) * 380 + 20
  const by = (live.ballY / 100) * 146 + 22
  const attackColor =
    live.attackingSide === 'home'
      ? fixture.home.primary
      : live.attackingSide === 'away'
        ? fixture.away.primary
        : '#ffdf1a'

  const zoneX = live.attackingSide === 'home' ? 245 : live.attackingSide === 'away' ? 20 : 145
  const zoneW = live.attackingSide === 'neutral' ? 130 : 155
  const arrowStartX = live.attackingSide === 'home' ? Math.max(45, bx - 64) : Math.min(375, bx + 64)
  const arrowEndX = live.attackingSide === 'home' ? Math.min(388, bx + 44) : Math.max(32, bx - 44)

  return (
    <div className="relative overflow-hidden rounded-xl border border-[#00e701]/20 bg-[#071611] shadow-inner">
      <svg
        viewBox="0 0 420 190"
        className="block h-auto w-full"
        role="img"
        aria-label={`${fixture.sport} live momentum radar for ${fixture.home.name} versus ${fixture.away.name}`}
      >
        <defs>
          <linearGradient id={`turf-${fixture.id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0d2e20" />
            <stop offset="50%" stopColor="#0a2419" />
            <stop offset="100%" stopColor="#071911" />
          </linearGradient>
          <linearGradient id={`wave-${fixture.id}`} x1={live.attackingSide === 'away' ? '1' : '0'} y1="0" x2={live.attackingSide === 'away' ? '0' : '1'} y2="0">
            <stop offset="0%" stopColor={attackColor} stopOpacity="0.02" />
            <stop offset="70%" stopColor={attackColor} stopOpacity="0.24" />
            <stop offset="100%" stopColor={attackColor} stopOpacity="0.45" />
          </linearGradient>
          <radialGradient id={`ballGlow-${fixture.id}`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={attackColor} stopOpacity="0.95" />
            <stop offset="45%" stopColor={attackColor} stopOpacity="0.35" />
            <stop offset="100%" stopColor={attackColor} stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Arena Base */}
        <rect x="0" y="0" width="420" height="190" fill={`url(#turf-${fixture.id})`} />

        {/* Sport-Specific Surface Geometry */}
        {fixture.sport === 'Soccer' && (
          <g stroke="rgba(172, 224, 199, 0.24)" strokeWidth="1.2" fill="none">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <rect
                key={i}
                x={20 + i * 47.5}
                y="18"
                width="47.5"
                height="154"
                fill={i % 2 === 0 ? 'rgba(0,231,1,0.03)' : 'transparent'}
                stroke="none"
              />
            ))}
            <rect x="20" y="18" width="380" height="154" rx="4" />
            <line x1="210" y1="18" x2="210" y2="172" />
            <circle cx="210" cy="95" r="28" />
            <circle cx="210" cy="95" r="2.5" fill="rgba(172, 224, 199, 0.45)" />
            <rect x="20" y="53" width="54" height="84" />
            <rect x="20" y="72" width="20" height="46" />
            <rect x="346" y="53" width="54" height="84" />
            <rect x="380" y="72" width="20" height="46" />
          </g>
        )}

        {fixture.sport === 'Basketball' && (
          <g stroke="rgba(251, 191, 36, 0.28)" strokeWidth="1.3" fill="none">
            <rect x="22" y="18" width="376" height="154" rx="6" fill="rgba(245, 166, 35, 0.04)" />
            <line x1="210" y1="18" x2="210" y2="172" />
            <circle cx="210" cy="95" r="24" />
            <rect x="22" y="65" width="66" height="60" fill="rgba(245, 166, 35, 0.08)" />
            <rect x="332" y="65" width="66" height="60" fill="rgba(245, 166, 35, 0.08)" />
            <path d="M 22 36 Q 112 95 22 154" />
            <path d="M 398 36 Q 308 95 398 154" />
          </g>
        )}

        {fixture.sport === 'Esports' && (
          <g stroke="rgba(168, 85, 247, 0.28)" strokeWidth="1.1" fill="none">
            <rect x="20" y="18" width="380" height="154" rx="6" fill="rgba(88, 28, 135, 0.08)" />
            {[80, 145, 210, 275, 340].map((x) => (
              <line key={x} x1={x} y1="18" x2={x} y2="172" strokeDasharray="3 4" />
            ))}
            {[56, 95, 134].map((y) => (
              <line key={y} x1="20" y1={y} x2="400" y2={y} strokeDasharray="3 4" />
            ))}
            <rect x="52" y="38" width="54" height="42" rx="4" fill="rgba(244, 63, 94, 0.14)" stroke="#f43f5e" />
            <text x="79" y="63" textAnchor="middle" fill="#fda4af" fontSize="10" fontWeight="800">SITE A</text>
            <rect x="314" y="110" width="54" height="42" rx="4" fill="rgba(34, 211, 238, 0.14)" stroke="#22d3ee" />
            <text x="341" y="135" textAnchor="middle" fill="#a5f3fc" fontSize="10" fontWeight="800">SITE B</text>
            <polygon points="184,95 210,72 236,95 210,118" fill="rgba(168, 85, 247, 0.12)" />
          </g>
        )}

        {fixture.sport === 'Tennis' && (
          <g stroke="rgba(172, 224, 199, 0.34)" strokeWidth="1.3" fill="none">
            <rect x="26" y="22" width="368" height="146" fill="rgba(20, 128, 94, 0.18)" />
            <line x1="26" y1="40" x2="394" y2="40" />
            <line x1="26" y1="150" x2="394" y2="150" />
            <line x1="210" y1="16" x2="210" y2="174" strokeWidth="2.2" strokeDasharray="4 2" />
            <line x1="112" y1="40" x2="112" y2="150" />
            <line x1="308" y1="40" x2="308" y2="150" />
            <line x1="112" y1="95" x2="308" y2="95" />
          </g>
        )}

        {fixture.sport === 'MMA' && (
          <g stroke="rgba(248, 113, 113, 0.35)" strokeWidth="1.5" fill="none">
            <polygon
              points="135,20 285,20 360,65 360,125 285,170 135,170 60,125 60,65"
              fill="rgba(239, 68, 68, 0.06)"
            />
            <polygon
              points="155,44 265,44 320,76 320,114 265,146 155,146 100,114 100,76"
              strokeDasharray="4 4"
              stroke="rgba(255,255,255,0.16)"
            />
            <circle cx="210" cy="95" r="26" stroke="rgba(255, 223, 26, 0.25)" />
          </g>
        )}

        {fixture.sport === 'Motorsport' && (
          <g fill="none">
            <path
              d="M 60 135 C 40 70, 105 32, 195 36 C 275 40, 295 75, 345 55 C 388 38, 392 128, 340 148 C 280 170, 230 120, 175 144 C 120 168, 72 166, 60 135 Z"
              stroke="rgba(148, 163, 184, 0.28)"
              strokeWidth="16"
              strokeLinecap="round"
            />
            <path
              d="M 60 135 C 40 70, 105 32, 195 36 C 275 40, 295 75, 345 55 C 388 38, 392 128, 340 148 C 280 170, 230 120, 175 144 C 120 168, 72 166, 60 135 Z"
              stroke="rgba(255, 223, 26, 0.5)"
              strokeWidth="1.6"
              strokeDasharray="6 6"
            />
          </g>
        )}

        {/* Active Possession / Pressure Zone */}
        <rect
          x={zoneX}
          y="18"
          width={zoneW}
          height="154"
          fill={`url(#wave-${fixture.id})`}
          style={{ transition: 'all 850ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        />

        {/* Animated Attacking Wave Arrow */}
        {live.attackingSide !== 'neutral' && (
          <g style={{ transition: 'all 850ms cubic-bezier(0.22, 1, 0.36, 1)' }}>
            <line
              x1={arrowStartX}
              y1={by}
              x2={arrowEndX}
              y2={by}
              stroke={attackColor}
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray="7 5"
              opacity="0.88"
            />
            <polygon
              points={
                live.attackingSide === 'home'
                  ? `${arrowEndX + 8},${by} ${arrowEndX - 4},${by - 6} ${arrowEndX - 4},${by + 6}`
                  : `${arrowEndX - 8},${by} ${arrowEndX + 4},${by - 6} ${arrowEndX + 4},${by + 6}`
              }
              fill={attackColor}
            />
          </g>
        )}

        {/* Live Ball / Telemetry Focal Point */}
        <g style={{ transform: `translate(${bx}px, ${by}px)`, transition: 'transform 850ms cubic-bezier(0.22, 1, 0.36, 1)' }}>
          <circle cx="0" cy="0" r="24" fill={`url(#ballGlow-${fixture.id})`} />
          <circle cx="0" cy="0" r="11" fill="none" stroke={attackColor} strokeWidth="1.5" opacity="0.55">
            <animate attributeName="r" values="7;19;7" dur="2.2s" repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.75;0.08;0.75" dur="2.2s" repeatCount="indefinite" />
          </circle>
          <circle cx="0" cy="0" r="5.5" fill="#ffffff" stroke={attackColor} strokeWidth="2.5" />
        </g>

        {/* Side Labels */}
        <text x="28" y="164" fill={fixture.home.primary} fontSize="9.5" fontWeight="800" opacity="0.9">
          {fixture.home.short}
        </text>
        <text x="392" y="164" textAnchor="end" fill={fixture.away.primary} fontSize="9.5" fontWeight="800" opacity="0.9">
          {fixture.away.short}
        </text>
      </svg>

      {/* Overlay Tactical Tag */}
      <div className="pointer-events-none absolute inset-x-2.5 top-2 flex items-center justify-between gap-2 text-[10px] font-extrabold">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/65 px-2.5 py-0.5 text-white backdrop-blur-xs">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full" style={{ backgroundColor: attackColor }} />
          {live.attackingSide === 'home'
            ? `${fixture.home.short} Attacking Wave`
            : live.attackingSide === 'away'
              ? `${fixture.away.short} Attacking Wave`
              : 'Mid-Arena Duel'}
        </span>
        <span className="rounded-full border border-white/15 bg-black/65 px-2 py-0.5 text-[#ffdf1a] tabular-nums backdrop-blur-xs">
          {live.possessionHome}% · {100 - live.possessionHome}%
        </span>
      </div>
    </div>
  )
}

function LiveMatchTrackerCard({
  liveFixtures,
  selectedId,
  onSelectFixture,
  liveStates,
  collapsed,
  onToggleCollapsed,
  picks,
  onTogglePick,
}: {
  liveFixtures: BaseFixture[]
  selectedId: string
  onSelectFixture: (id: string) => void
  liveStates: Record<string, LiveFixtureState>
  collapsed: boolean
  onToggleCollapsed: () => void
  picks: SlipPick[]
  onTogglePick: (fixture: BaseFixture, opt: MarketOption) => void
}) {
  const activeFixture = liveFixtures.find((f) => f.id === selectedId) ?? liveFixtures[0]
  if (!activeFixture) return null
  const live = liveStates[activeFixture.id]
  if (!live) return null

  const quickMarkets: MarketOption[] = [
    ...activeFixture.primaryOptions,
    activeFixture.totalsOptions[0],
  ].filter(Boolean)

  return (
    <section
      aria-label="Live stadium match tracker"
      className="overflow-hidden rounded-2xl border border-[#00e701]/25 bg-gradient-to-b from-[#11271e] via-[#0e1f18] to-[#0b1613] shadow-[0_14px_38px_rgba(0,0,0,0.48)]"
    >
      {/* Live Spotlight Switcher Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-[#ace0c7]/15 bg-[#0a1c15]/90 px-3 py-2 sm:px-4">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#00e701]/15 px-2 py-1 text-[10px] font-black tracking-wider text-[#00e701] uppercase">
            <Radio className="h-3 w-3 animate-pulse" />
            Live Arena
          </span>
          {liveFixtures.map((fix) => {
            const st = liveStates[fix.id]
            const isActive = fix.id === activeFixture.id
            return (
              <button
                key={fix.id}
                type="button"
                onClick={() => onSelectFixture(fix.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                  isActive
                    ? 'border-[#00e701]/70 bg-[#00e701]/15 text-white shadow-xs'
                    : 'border-white/10 bg-[#0f231b]/70 text-[#9fb6ab] hover:border-white/25 hover:text-white'
                }`}
              >
                <SportIcon sport={fix.sport} className="h-3 w-3 text-[#ffdf1a]" />
                <span>{fix.home.short}</span>
                <span className="font-black text-[#ffdf1a] tabular-nums">
                  {st ? `${st.scoreHome}-${st.scoreAway}` : ''}
                </span>
                <span>{fix.away.short}</span>
                <span className="text-[10px] text-[#00e701] tabular-nums">
                  {st?.clockDisplay.split(' ')[0]}
                </span>
              </button>
            )
          })}
        </div>
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={!collapsed}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-black/25 px-2.5 py-1 text-[11px] font-bold text-[#c7dfd4] transition hover:border-white/30 hover:text-white"
        >
          {collapsed ? 'Show Radar' : 'Hide'}
          {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </button>
      </div>

      {!collapsed && (
        <div className="p-3.5 sm:p-5">
          {/* Broadcast Header + Scoreboard */}
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2 font-bold">
              <span className="inline-flex items-center gap-1 rounded bg-[#14805e] px-2 py-0.5 text-[10px] font-black text-white uppercase">
                <SportIcon sport={activeFixture.sport} className="h-3 w-3" />
                {activeFixture.sport}
              </span>
              <span className="text-[#c7dfd4]">{activeFixture.league}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00e701]/40 bg-[#00e701]/12 px-2.5 py-0.5 text-[11px] font-black text-[#00e701] tabular-nums">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00e701]" />
                {live.clockDisplay}
              </span>
            </div>
          </div>

          <div className="mb-4 grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl border border-white/10 bg-[#081410]/90 px-3 py-3 sm:gap-4 sm:px-5">
            {/* Home */}
            <div className="flex min-w-0 items-center gap-2.5">
              <TeamCrest team={activeFixture.home} size="lg" />
              <div className="min-w-0">
                <p className="truncate text-sm font-black text-white sm:text-base">
                  {activeFixture.home.name}
                </p>
                <div className="mt-1 hidden items-center gap-1 sm:flex">
                  {activeFixture.home.form.map((f, idx) => (
                    <span
                      key={idx}
                      className={`grid h-4 w-4 place-items-center rounded text-[9px] font-black ${
                        f === 'W'
                          ? 'bg-[#00e701]/20 text-[#00e701]'
                          : f === 'D'
                            ? 'bg-amber-400/20 text-amber-300'
                            : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {f}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Score Center */}
            <div className="text-center">
              <div
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 transition-all duration-300 sm:px-4 ${
                  live.scoreFlashSide
                    ? 'scale-105 border-[#00e701] bg-[#00e701]/20 shadow-[0_0_24px_rgba(0,231,1,0.45)]'
                    : 'border-[#ffdf1a]/30 bg-[#11251d]'
                }`}
              >
                <span
                  className={`text-xl font-black tabular-nums sm:text-2xl ${
                    live.scoreFlashSide === 'home' ? 'text-[#00e701]' : 'text-white'
                  }`}
                >
                  {live.scoreHome}
                </span>
                <span className="text-xs font-black text-[#768599]">:</span>
                <span
                  className={`text-xl font-black tabular-nums sm:text-2xl ${
                    live.scoreFlashSide === 'away' ? 'text-[#00e701]' : 'text-white'
                  }`}
                >
                  {live.scoreAway}
                </span>
              </div>
              <p className="mt-1 text-[10px] font-bold text-[#ffdf1a] tabular-nums">
                {live.scoreDisplay}
              </p>
            </div>

            {/* Away */}
            <div className="flex min-w-0 flex-row-reverse items-center gap-2.5 text-right">
              <TeamCrest team={activeFixture.away} size="lg" />
              <div className="min-w-0">
                <p className="truncate text-sm font-black text-white sm:text-base">
                  {activeFixture.away.name}
                </p>
                <div className="mt-1 hidden items-center justify-end gap-1 sm:flex">
                  {activeFixture.away.form.map((f, idx) => (
                    <span
                      key={idx}
                      className={`grid h-4 w-4 place-items-center rounded text-[9px] font-black ${
                        f === 'W'
                          ? 'bg-[#00e701]/20 text-[#00e701]'
                          : f === 'D'
                            ? 'bg-amber-400/20 text-amber-300'
                            : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {f}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Radar + Telemetry Split */}
          <div className="grid gap-3.5 md:grid-cols-[1.25fr_1fr]">
            <div className="space-y-2">
              <StadiumRadarSvg fixture={activeFixture} live={live} />
              <div
                className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[11px] font-bold transition ${
                  live.scoreFlashSide
                    ? 'border-[#00e701]/60 bg-[#00e701]/15 text-[#00e701]'
                    : 'border-white/10 bg-[#0a1813] text-[#c7dfd4]'
                }`}
              >
                <Activity className="h-3.5 w-3.5 shrink-0 text-[#00e701]" />
                <span className="truncate">{live.playByPlay}</span>
              </div>
            </div>

            {/* Live Telemetry & Momentum Histogram */}
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-white/10 bg-[#081510]/90 p-3">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[10px] font-extrabold tracking-wider text-[#9fb6ab] uppercase">
                  <span className="inline-flex items-center gap-1">
                    <BarChart3 className="h-3 w-3 text-[#ffdf1a]" />
                    Live Telemetry
                  </span>
                  <span>
                    {activeFixture.home.short} vs {activeFixture.away.short}
                  </span>
                </div>
                {live.stats.map((stat) => (
                  <div key={stat.label} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span className="text-white tabular-nums">{stat.homeVal}</span>
                      <span className="text-[10px] text-[#9fb6ab]">{stat.label}</span>
                      <span className="text-white tabular-nums">{stat.awayVal}</span>
                    </div>
                    <div className="flex h-1.5 overflow-hidden rounded-full bg-[#152821]">
                      <div
                        className="h-full transition-all duration-700"
                        style={{
                          width: `${clamp(stat.homePct, 8, 92)}%`,
                          backgroundColor: activeFixture.home.primary,
                        }}
                      />
                      <div
                        className="h-full flex-1 transition-all duration-700"
                        style={{ backgroundColor: activeFixture.away.primary }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Momentum Pressure Sparkline */}
              <div className="border-t border-white/10 pt-2">
                <div className="mb-1 flex items-center justify-between text-[10px] font-bold text-[#9fb6ab]">
                  <span>Momentum Pressure</span>
                  <span className="text-[#00e701]">Live Wave</span>
                </div>
                <div className="grid h-10 grid-cols-16 items-center gap-1 rounded-lg bg-[#060f0c] px-2 py-1">
                  {live.momentumBars.map((val, idx) => {
                    const hPct = Math.max(18, Math.round(Math.abs(val) * 100))
                    const isHome = val >= 0
                    return (
                      <div key={idx} className="flex h-full flex-col justify-center">
                        <div className="flex h-1/2 items-end">
                          {isHome && (
                            <span
                              className="w-full rounded-t-xs transition-all duration-500"
                              style={{
                                height: `${hPct}%`,
                                backgroundColor: activeFixture.home.primary,
                                opacity: 0.45 + (idx / 16) * 0.55,
                              }}
                            />
                          )}
                        </div>
                        <div className="flex h-1/2 items-start">
                          {!isHome && (
                            <span
                              className="w-full rounded-b-xs transition-all duration-500"
                              style={{
                                height: `${hPct}%`,
                                backgroundColor: activeFixture.away.primary,
                                opacity: 0.45 + (idx / 16) * 0.55,
                              }}
                            />
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Featured Live Quick-Bet Strip */}
          <div className="mt-3.5 border-t border-white/10 pt-3">
            <p className="mb-2 text-[10px] font-extrabold tracking-wider text-[#9fb6ab] uppercase">
              Quick In-Play Markets · Live Drift Enabled
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {quickMarkets.map((opt) => {
                const key = selectionKeyFor(activeFixture.id, opt)
                const quote = live.oddsMap[key] ?? { odds: opt.odds, prevOdds: opt.odds, drift: 'flat' as const }
                const active = picks.some((p) => p.selectionKey === key)
                return (
                  <OddsPillButton
                    key={key}
                    label={opt.label}
                    odds={quote.odds}
                    drift={quote.drift}
                    active={active}
                    compact
                    onClick={() => onTogglePick(activeFixture, opt)}
                  />
                )
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

function FixtureCard({
  fixture,
  live,
  expanded,
  onToggleExpand,
  isTracked,
  onTrackLive,
  picks,
  onTogglePick,
}: {
  fixture: BaseFixture
  live: LiveFixtureState
  expanded: boolean
  onToggleExpand: () => void
  isTracked: boolean
  onTrackLive: () => void
  picks: SlipPick[]
  onTogglePick: (fixture: BaseFixture, opt: MarketOption) => void
}) {
  const fixturePicks = picks.filter((p) => p.fixtureId === fixture.id)
  const isSgpActive = fixturePicks.length >= 2

  const renderGroup = (title: string, options: MarketOption[]) => (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[10px] font-extrabold tracking-wider text-[#9fb6ab] uppercase">
        <span>{title}</span>
        <span className="text-[9px] text-[#6d877b]">1 pick / group</span>
      </div>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {options.map((opt) => {
          const key = selectionKeyFor(fixture.id, opt)
          const quote = live.oddsMap[key] ?? { odds: opt.odds, prevOdds: opt.odds, drift: 'flat' as const }
          const active = picks.some((p) => p.selectionKey === key)
          return (
            <OddsPillButton
              key={key}
              label={opt.label}
              odds={quote.odds}
              drift={quote.drift}
              active={active}
              compact
              onClick={() => onTogglePick(fixture, opt)}
            />
          )
        })}
      </div>
    </div>
  )

  return (
    <article
      className={`overflow-hidden rounded-xl border bg-[#11241c] shadow-md transition ${
        isTracked && fixture.status === 'live'
          ? 'border-[#00e701]/65 ring-1 ring-[#00e701]/25'
          : 'border-[#ace0c7]/14 hover:border-[#14805e]'
      }`}
    >
      {/* Top Meta Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ace0c7]/10 bg-[#14805e]/20 px-3.5 py-2 text-[11px]">
        <div className="flex min-w-0 items-center gap-2 font-bold">
          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[#14805e] px-2 py-0.5 text-[10px] font-extrabold text-white uppercase">
            <SportIcon sport={fixture.sport} className="h-3 w-3" />
            {fixture.sport}
          </span>
          <span className="truncate text-[#c7dfd4]">{fixture.league}</span>
          {isSgpActive && (
            <span className="shrink-0 rounded-full border border-[#ffdf1a]/50 bg-[#ffdf1a]/15 px-2 py-0.5 text-[9px] font-black text-[#ffdf1a]">
              SGP ×{fixturePicks.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 font-bold">
          {fixture.status === 'live' ? (
            <>
              <span className="inline-flex items-center gap-1 rounded bg-[#00e701]/15 px-2 py-0.5 text-[#00e701] tabular-nums">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00e701]" />
                {live.clockDisplay}
              </span>
              <span
                className={`rounded px-2 py-0.5 font-black tabular-nums transition ${
                  live.scoreFlashSide
                    ? 'bg-[#00e701] text-[#041d08] shadow-[0_0_12px_rgba(0,231,1,0.5)]'
                    : 'bg-[#091511] text-[#ffdf1a]'
                }`}
              >
                {live.scoreDisplay}
              </span>
              <button
                type="button"
                onClick={onTrackLive}
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-extrabold transition ${
                  isTracked
                    ? 'border-[#00e701]/60 bg-[#00e701]/15 text-[#00e701]'
                    : 'border-white/15 bg-black/25 text-[#c7dfd4] hover:border-[#00e701]/50 hover:text-white'
                }`}
              >
                <Activity className="h-3 w-3" />
                {isTracked ? 'On Radar' : 'Radar'}
              </button>
            </>
          ) : fixture.status === 'outrights' ? (
            <span className="inline-flex items-center gap-1 rounded bg-[#ffdf1a]/15 px-2 py-0.5 text-[#ffdf1a]">
              <Crown className="h-3 w-3" />
              {fixture.startLabel}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded bg-[#091511] px-2 py-0.5 text-[#9fb6ab]">
              <Clock className="h-3 w-3 text-[#ffdf1a]" />
              {fixture.startLabel}
            </span>
          )}
        </div>
      </div>

      {/* Matchup & Primary Markets */}
      <div className="p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {fixture.isOutright ? (
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-[#ffdf1a]/40 bg-[#ffdf1a]/12 text-[#ffdf1a]">
                <Award className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h3 className="truncate text-sm font-black text-white sm:text-base">
                  {fixture.outrightTitle}
                </h3>
                <p className="text-[11px] font-semibold text-[#9fb6ab]">{fixture.primaryTitle}</p>
              </div>
            </div>
          ) : fixture.status === 'live' ? (
            <button
              type="button"
              onClick={onTrackLive}
              title="Open match in Live Stadium Radar"
              className="group flex min-w-0 flex-1 items-center gap-2 text-left"
            >
              <TeamCrest team={fixture.home} size="sm" />
              <h3 className="min-w-0 truncate text-sm font-black text-white transition group-hover:text-[#00e701] sm:text-base">
                <span>{fixture.home.name}</span>
                <span className="mx-1.5 text-xs font-semibold text-[#768599]">vs</span>
                <span>{fixture.away.name}</span>
              </h3>
              <TeamCrest team={fixture.away} size="sm" />
            </button>
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <TeamCrest team={fixture.home} size="sm" />
              <h3 className="min-w-0 truncate text-sm font-black text-white sm:text-base">
                <span>{fixture.home.name}</span>
                <span className="mx-1.5 text-xs font-semibold text-[#768599]">vs</span>
                <span>{fixture.away.name}</span>
              </h3>
              <TeamCrest team={fixture.away} size="sm" />
            </div>
          )}

          <button
            type="button"
            onClick={onToggleExpand}
            aria-expanded={expanded}
            className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-extrabold transition ${
              expanded
                ? 'border-[#ffdf1a]/70 bg-[#ffdf1a]/15 text-[#ffdf1a]'
                : 'border-[#ace0c7]/20 bg-[#0b1713] text-[#c7dfd4] hover:border-[#ffdf1a]/50 hover:text-white'
            }`}
          >
            {expanded ? 'Hide Markets' : `+${fixture.extraMarketsCount} Markets`}
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* Primary Odds Row */}
        <div
          className={`mt-3 grid gap-2 ${
            fixture.primaryOptions.length === 4
              ? 'grid-cols-2 sm:grid-cols-4'
              : fixture.primaryOptions.length === 3
                ? 'grid-cols-3'
                : 'grid-cols-2'
          }`}
        >
          {fixture.primaryOptions.map((opt) => {
            const key = selectionKeyFor(fixture.id, opt)
            const quote = live.oddsMap[key] ?? { odds: opt.odds, prevOdds: opt.odds, drift: 'flat' as const }
            const active = picks.some((p) => p.selectionKey === key)
            return (
              <OddsPillButton
                key={key}
                label={opt.label}
                odds={quote.odds}
                drift={quote.drift}
                active={active}
                onClick={() => onTogglePick(fixture, opt)}
              />
            )
          })}
        </div>

        {/* Expandable Deep Pro Markets Drawer */}
        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
              className="overflow-hidden"
            >
              <div className="mt-3.5 space-y-3.5 border-t border-[#ace0c7]/14 pt-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#00e701]/20 bg-[#081510] px-3 py-1.5 text-[11px] text-[#9fb6ab]">
                  <span className="font-bold text-[#c7dfd4]">
                    Same-Game Parlay (SGP) Ready — combine picks from distinct market groups!
                  </span>
                  <span className="font-extrabold text-[#ffdf1a]">
                    {fixture.extraMarketsCount} Pro Outcomes
                  </span>
                </div>
                {renderGroup(fixture.handicapTitle, fixture.handicapOptions)}
                {renderGroup(fixture.totalsTitle, fixture.totalsOptions)}
                {renderGroup(fixture.propsTitle, fixture.propsOptions)}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </article>
  )
}

// ============================================================================
// Pro Bet Slip + Parlay Boost + Open Live Tickets (Early Cashout) + History
// ============================================================================

interface BetSlipPanelProps {
  balance: number
  slipTab: SlipTab
  onChangeSlipTab: (tab: SlipTab) => void
  picks: SlipPick[]
  onRemovePick: (selectionKey: string) => void
  onClearPicks: () => void
  slipMode: SlipMode
  effectiveMode: SlipMode
  onChangeSlipMode: (mode: SlipMode) => void
  parlayStake: string
  onChangeParlayStake: (v: string) => void
  singleStakes: Record<string, string>
  onChangeSingleStake: (key: string, v: string) => void
  onApplyPreset: (amount: number) => void
  liveStates: Record<string, LiveFixtureState>
  fixturesById: Record<string, BaseFixture>
  getLiveOdds: (fixtureId: string, option: MarketOption) => number
  baseParlayOdds: number
  parlayBoostPct: number
  boostedParlayOdds: number
  sgpLegCount: number
  totalSlipStake: number
  potentialReturn: number
  impliedProbPct: number | null
  notice: { text: string; tone: 'win' | 'neutral' | 'error' } | null
  onPlaceLiveTicket: () => void
  onInstantSettle: () => void
  openTickets: OpenTicket[]
  computeCashout: (ticket: OpenTicket) => { cashoutGc: number; deltaGc: number; trend: OddsDrift }
  onCashoutTicket: (ticketId: string) => void
  onFastForwardTicket: (ticketId: string) => void
  onFastForwardAll: () => void
  settledSlips: SettledSlip[]
  onCloseMobile?: () => void
}

function BetSlipPanel({
  balance,
  slipTab,
  onChangeSlipTab,
  picks,
  onRemovePick,
  onClearPicks,
  effectiveMode,
  onChangeSlipMode,
  parlayStake,
  onChangeParlayStake,
  singleStakes,
  onChangeSingleStake,
  onApplyPreset,
  liveStates,
  fixturesById,
  getLiveOdds,
  baseParlayOdds,
  parlayBoostPct,
  boostedParlayOdds,
  sgpLegCount,
  totalSlipStake,
  potentialReturn,
  impliedProbPct,
  notice,
  onPlaceLiveTicket,
  onInstantSettle,
  openTickets,
  computeCashout,
  onCashoutTicket,
  onFastForwardTicket,
  onFastForwardAll,
  settledSlips,
  onCloseMobile,
}: BetSlipPanelProps) {
  const quickStakes = useMemo(() => getAdaptiveQuickStakes(balance), [balance])
  const nextBoost = getNextParlayBoostStep(picks.length)
  const boostLadder = [
    { legs: 3, pct: 10 },
    { legs: 4, pct: 15 },
    { legs: 5, pct: 25 },
    { legs: 7, pct: 50 },
  ] as const

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-[#ace0c7]/20 bg-[#11241c] shadow-2xl">
      {/* Header */}
      <div className="flex items-center justify-between bg-gradient-to-r from-[#14805e] via-[#0d6e50] to-[#0a5a41] px-4 py-3">
        <div className="flex items-center gap-2">
          <Ticket className="h-4 w-4 text-[#ffdf1a]" />
          <h2 className="text-sm font-black tracking-tight text-white">Practice Bet Slip</h2>
          <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#ffdf1a] px-1.5 text-[11px] font-black text-[#0f231b] tabular-nums">
            {picks.length}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {slipTab === 'slip' && picks.length > 0 && (
            <button
              type="button"
              onClick={onClearPicks}
              className="inline-flex items-center gap-1 rounded-md bg-black/25 px-2 py-1 text-[11px] font-bold text-white/90 transition hover:bg-black/40"
            >
              <Trash2 className="h-3 w-3" />
              Clear
            </button>
          )}
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close bet slip drawer"
              className="grid h-7 w-7 place-items-center rounded-lg bg-black/30 text-white hover:bg-black/50"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* 3-Tab Switcher: Slip / My Open Tickets / History */}
      <div className="grid grid-cols-3 border-b border-[#ace0c7]/14 bg-[#0a1712] p-1 text-[11px]">
        <button
          type="button"
          onClick={() => onChangeSlipTab('slip')}
          className={`flex items-center justify-center gap-1 rounded-lg py-1.5 font-extrabold transition ${
            slipTab === 'slip'
              ? 'bg-[#14805e] text-white shadow-xs'
              : 'text-[#9fb6ab] hover:text-white'
          }`}
        >
          <span>Slip</span>
          <span className="rounded-full bg-black/30 px-1.5 text-[10px] tabular-nums">{picks.length}</span>
        </button>
        <button
          type="button"
          onClick={() => onChangeSlipTab('open')}
          className={`flex items-center justify-center gap-1 rounded-lg py-1.5 font-extrabold transition ${
            slipTab === 'open'
              ? 'bg-[#00e701] text-[#041d08] shadow-xs'
              : 'text-[#9fb6ab] hover:text-white'
          }`}
        >
          <span>My Open</span>
          <span
            className={`rounded-full px-1.5 text-[10px] tabular-nums ${
              slipTab === 'open'
                ? 'bg-[#041d08]/20 text-[#041d08]'
                : openTickets.length > 0
                  ? 'bg-[#00e701]/20 text-[#00e701]'
                  : 'bg-black/30'
            }`}
          >
            {openTickets.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => onChangeSlipTab('history')}
          className={`flex items-center justify-center gap-1 rounded-lg py-1.5 font-extrabold transition ${
            slipTab === 'history'
              ? 'bg-[#ffdf1a] text-[#0f231b] shadow-xs'
              : 'text-[#9fb6ab] hover:text-white'
          }`}
        >
          <History className="h-3 w-3" />
          <span>History</span>
          {settledSlips.length > 0 && (
            <span className="rounded-full bg-black/25 px-1 text-[10px] tabular-nums">
              {settledSlips.length}
            </span>
          )}
        </button>
      </div>

      {/* Body */}
      <div className="space-y-3.5 p-3.5 sm:p-4">
        {/* ================= TAB 1: BET SLIP ================= */}
        {slipTab === 'slip' && (
          <>
            {/* Singles vs Parlay Toggle */}
            <div className="grid grid-cols-2 rounded-lg bg-[#091511] p-1 text-xs">
              <button
                type="button"
                onClick={() => onChangeSlipMode('singles')}
                className={`rounded-md py-1.5 font-extrabold transition ${
                  effectiveMode === 'singles'
                    ? 'bg-[#14805e] text-white'
                    : 'text-[#9fb6ab] hover:text-white'
                }`}
              >
                Singles ({picks.length})
              </button>
              <button
                type="button"
                disabled={picks.length < 2}
                onClick={() => onChangeSlipMode('parlay')}
                className={`rounded-md py-1.5 font-extrabold transition disabled:opacity-40 ${
                  effectiveMode === 'parlay'
                    ? 'bg-[#ffdf1a] text-[#0f231b]'
                    : 'text-[#9fb6ab] hover:text-white'
                }`}
              >
                Parlay {picks.length >= 2 ? `(${boostedParlayOdds.toFixed(2)}×)` : ''}
              </button>
            </div>

            {/* Parlay Boost Ladder Card */}
            {picks.length > 0 && (
              <div className="rounded-xl border border-[#ffdf1a]/30 bg-gradient-to-r from-[#1a2e23] via-[#13261d] to-[#1a2718] p-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-black text-[#ffdf1a]">
                    <Flame className="h-3.5 w-3.5" />
                    Parlay Boost Ladder
                  </span>
                  {parlayBoostPct > 0 ? (
                    <span className="rounded-full bg-[#00e701] px-2 py-0.5 text-[10px] font-black text-[#041d08]">
                      +{parlayBoostPct}% ACTIVE
                    </span>
                  ) : (
                    <span className="text-[10px] font-bold text-[#9fb6ab]">3+ legs unlock</span>
                  )}
                </div>

                {/* Glowing Progress Pill */}
                <p className="mt-1.5 rounded-lg border border-[#00e701]/25 bg-[#091611] px-2.5 py-1 text-[11px] font-extrabold text-[#c7dfd4]">
                  {nextBoost ? (
                    <>
                      Add <span className="text-[#ffdf1a]">{nextBoost.needed} more {nextBoost.needed === 1 ? 'leg' : 'legs'}</span> for{' '}
                      <span className="text-[#00e701]">+{nextBoost.nextPct}% Boost!</span>
                    </>
                  ) : (
                    <span className="text-[#00e701]">MAX +50% Parlay Boost Unlocked!</span>
                  )}
                </p>

                <div className="mt-2 grid grid-cols-4 gap-1 text-center text-[10px] font-black">
                  {boostLadder.map((step) => {
                    const reached = picks.length >= step.legs
                    return (
                      <div
                        key={step.legs}
                        className={`rounded-md border py-1 transition ${
                          reached
                            ? 'border-[#00e701]/60 bg-[#00e701]/15 text-[#00e701]'
                            : 'border-white/10 bg-[#0a1712] text-[#768599]'
                        }`}
                      >
                        <div>{step.legs}+ Legs</div>
                        <div className={reached ? 'text-[#ffdf1a]' : ''}>+{step.pct}%</div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Selected Legs */}
            {picks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#ace0c7]/20 bg-[#0a1712] px-4 py-7 text-center">
                <Ticket className="mx-auto mb-2 h-6 w-6 text-[#14805e]" />
                <p className="text-xs font-bold text-[#c7dfd4]">Your Practice Slip is Empty</p>
                <p className="mt-1 text-[11px] text-[#9fb6ab]">
                  Tap any odds pill to build Singles, Same-Game Parlays, or a boosted Multi-Leg Parlay.
                </p>
              </div>
            ) : (
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {picks.map((pick) => {
                  const liveOdds = getLiveOdds(pick.fixtureId, pick.option)
                  const sameGame = picks.filter((p) => p.fixtureId === pick.fixtureId).length >= 2
                  return (
                    <div
                      key={pick.selectionKey}
                      className="rounded-xl border border-[#ace0c7]/15 bg-[#091511] p-2.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[10px] font-semibold text-[#9fb6ab]">
                              {pick.fixtureLabel}
                            </span>
                            {sameGame && (
                              <span className="shrink-0 rounded bg-[#ffdf1a]/15 px-1.5 py-0.5 text-[9px] font-black text-[#ffdf1a]">
                                SGP
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[10px] font-bold text-[#00e701]/80">
                            {pick.option.groupTitle}
                          </p>
                          <p className="font-extrabold text-white">{pick.option.label}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="rounded-md bg-[#14805e]/40 px-2 py-0.5 font-black text-[#ffdf1a] tabular-nums">
                            {liveOdds.toFixed(2)}
                          </span>
                          <button
                            type="button"
                            aria-label={`Remove ${pick.option.label}`}
                            onClick={() => onRemovePick(pick.selectionKey)}
                            className="rounded p-0.5 text-[#9fb6ab] hover:bg-white/10 hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {effectiveMode === 'singles' && (
                        <div className="mt-2 flex items-center gap-2 border-t border-white/5 pt-2">
                          <span className="text-[10px] font-bold text-[#9fb6ab]">Stake</span>
                          <input
                            type="number"
                            min={1}
                            value={singleStakes[pick.selectionKey] ?? parlayStake}
                            onChange={(e) => onChangeSingleStake(pick.selectionKey, e.target.value)}
                            className="w-24 rounded-md border border-[#ace0c7]/20 bg-[#12261e] px-2 py-1 text-xs font-extrabold text-white outline-none focus:border-[#00e701] tabular-nums"
                          />
                          <span className="ml-auto text-[11px] font-black text-[#ffdf1a] tabular-nums">
                            →{' '}
                            {formatCompactGc(
                              (Number(singleStakes[pick.selectionKey] ?? parlayStake) || 0) * liveOdds,
                            )}
                          </span>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* Parlay Stake Input */}
            {effectiveMode === 'parlay' && picks.length >= 2 && (
              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <label htmlFor="parlay-stake-input" className="font-bold text-[#c7dfd4]">
                    Parlay Stake (GC)
                  </label>
                  <span className="text-[11px] font-bold text-[#9fb6ab] tabular-nums">
                    Bal: {formatCompactGc(balance)}
                  </span>
                </div>
                <input
                  id="parlay-stake-input"
                  type="number"
                  min={1}
                  value={parlayStake}
                  onChange={(e) => onChangeParlayStake(e.target.value)}
                  className="w-full rounded-lg border border-[#ace0c7]/20 bg-[#091511] px-3 py-2 text-sm font-black text-white outline-none focus:border-[#00e701] tabular-nums"
                />
              </div>
            )}

            {/* Adaptive High-Roller Quick Stakes */}
            {picks.length > 0 && (
              <div>
                <div className="mb-1 flex items-center justify-between text-[10px] font-bold text-[#9fb6ab]">
                  <span>
                    {balance >= 1_000_000 ? 'High-Roller Quick Stakes' : 'Quick Practice Stakes'}
                  </span>
                  <span className="text-[#ffdf1a] tabular-nums">{formatCompactGc(balance)}</span>
                </div>
                <div className={`grid gap-1.5 ${quickStakes.length === 6 ? 'grid-cols-6' : 'grid-cols-5'}`}>
                  {quickStakes.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => onApplyPreset(preset.amount)}
                      className={`rounded-md border py-1.5 text-[11px] font-extrabold transition tabular-nums ${
                        preset.isPct
                          ? 'border-[#ffdf1a]/35 bg-[#ffdf1a]/10 text-[#ffdf1a] hover:border-[#ffdf1a] hover:bg-[#ffdf1a]/20'
                          : 'border-[#ace0c7]/16 bg-[#091511] text-[#c7dfd4] hover:border-[#00e701] hover:text-[#00e701]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Summary + Dual Settle / Place Live Ticket CTAs */}
            <div className="space-y-1.5 border-t border-[#ace0c7]/15 pt-3 text-xs">
              <div className="flex justify-between text-[#c7dfd4]">
                <span>Total Practice Stake</span>
                <strong className="text-white tabular-nums">{formatCompactGc(totalSlipStake)}</strong>
              </div>

              {effectiveMode === 'parlay' && picks.length >= 2 && (
                <>
                  <div className="flex justify-between text-[#c7dfd4]">
                    <span>
                      Combined Odds {sgpLegCount > 0 ? '(incl. SGP)' : ''}
                    </span>
                    <strong className="text-white tabular-nums">{formatMultiplier(baseParlayOdds)}</strong>
                  </div>
                  {parlayBoostPct > 0 && (
                    <div className="flex justify-between text-[#00e701]">
                      <span>Parlay Boost (+{parlayBoostPct}%)</span>
                      <strong className="tabular-nums">{formatMultiplier(boostedParlayOdds)}</strong>
                    </div>
                  )}
                  <div className="flex justify-between text-[#9fb6ab]">
                    <span>Implied Probability</span>
                    <span className="tabular-nums">{impliedProbPct}%</span>
                  </div>
                </>
              )}

              <div className="flex justify-between pt-1 text-sm">
                <span className="font-bold text-[#c7dfd4]">Potential Return</span>
                <strong className="font-black text-[#ffdf1a] tabular-nums">
                  {picks.length > 0 ? formatCompactGc(potentialReturn) : '—'}
                </strong>
              </div>

              <div className="grid gap-2 pt-2">
                <button
                  type="button"
                  onClick={onPlaceLiveTicket}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-b from-[#00e701] to-[#00c74d] px-4 py-3 text-sm font-black text-[#041d08] shadow-[0_6px_22px_rgba(0,231,1,0.28)] transition hover:brightness-110 active:scale-[0.99]"
                >
                  <Radio className="h-4 w-4" />
                  Place Live Practice Ticket
                </button>
                <button
                  type="button"
                  onClick={onInstantSettle}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#ffdf1a]/50 bg-[#ffdf1a]/12 px-4 py-2.5 text-xs font-black text-[#ffdf1a] transition hover:bg-[#ffdf1a]/22 active:scale-[0.99]"
                >
                  <FastForward className="h-3.5 w-3.5" />
                  Instant Settle Practice Slip
                </button>
              </div>
            </div>
          </>
        )}

        {/* ================= TAB 2: MY OPEN LIVE TICKETS ================= */}
        {slipTab === 'open' && (
          <div className="space-y-3">
            {openTickets.length > 1 && (
              <div className="flex items-center justify-between rounded-lg border border-[#00e701]/25 bg-[#091511] px-3 py-2 text-[11px]">
                <span className="font-bold text-[#c7dfd4]">
                  {openTickets.length} Live Tickets Active
                </span>
                <button
                  type="button"
                  onClick={onFastForwardAll}
                  className="inline-flex items-center gap-1 rounded-md bg-[#ffdf1a] px-2.5 py-1 text-[10px] font-black text-[#0f231b] hover:bg-[#ffe855]"
                >
                  <FastForward className="h-3 w-3" />
                  Settle All
                </button>
              </div>
            )}

            {openTickets.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#ace0c7]/20 bg-[#0a1712] px-4 py-8 text-center">
                <Radio className="mx-auto mb-2 h-6 w-6 text-[#14805e]" />
                <p className="text-xs font-bold text-[#c7dfd4]">No Open Live Tickets</p>
                <p className="mt-1 text-[11px] text-[#9fb6ab]">
                  Use <strong className="text-[#00e701]">Place Live Practice Ticket</strong> to track real-time Early Cashout offers as matches tick!
                </p>
              </div>
            ) : (
              <div className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
                {openTickets.map((ticket) => {
                  const { cashoutGc, deltaGc, trend } = computeCashout(ticket)
                  const inProfit = deltaGc >= 0
                  return (
                    <div
                      key={ticket.id}
                      className="rounded-xl border border-[#00e701]/25 bg-[#091511] p-3 text-xs shadow-sm"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                        <div className="flex items-center gap-1.5">
                          <span className="h-2 w-2 animate-pulse rounded-full bg-[#00e701]" />
                          <span className="font-black text-white">
                            {ticket.mode === 'parlay'
                              ? `${ticket.legs.length}-Leg Parlay`
                              : 'Single Ticket'}
                          </span>
                          {ticket.boostPct > 0 && (
                            <span className="rounded bg-[#ffdf1a]/20 px-1.5 py-0.5 text-[9px] font-black text-[#ffdf1a]">
                              +{ticket.boostPct}%
                            </span>
                          )}
                        </div>
                        <span className="font-black text-[#ffdf1a] tabular-nums">
                          {ticket.boostedOdds.toFixed(2)}×
                        </span>
                      </div>

                      {/* Legs Status */}
                      <div className="mt-2 space-y-1.5">
                        {ticket.legs.map((leg) => {
                          const st = liveStates[leg.fixtureId]
                          const fix = fixturesById[leg.fixtureId]
                          const currentQuote = st?.oddsMap[leg.selectionKey]?.odds ?? leg.lockedOdds
                          const legWinning = currentQuote <= leg.lockedOdds * 0.99
                          return (
                            <div
                              key={leg.selectionKey}
                              className="flex items-center justify-between gap-2 rounded-lg bg-[#10221a] px-2.5 py-1.5"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-bold text-white">{leg.label}</p>
                                <p className="truncate text-[10px] text-[#9fb6ab]">
                                  {leg.fixtureLabel}
                                  {fix?.status === 'live' && st ? ` · ${st.clockDisplay} (${st.scoreDisplay})` : ''}
                                </p>
                              </div>
                              <div className="shrink-0 text-right">
                                <span
                                  className={`block text-[10px] font-black ${
                                    legWinning ? 'text-[#00e701]' : 'text-[#fda4af]'
                                  }`}
                                >
                                  {legWinning ? 'Trending ▲' : 'Drifting ▼'}
                                </span>
                                <span className="text-[10px] text-[#9fb6ab] tabular-nums">
                                  @{leg.lockedOdds.toFixed(2)} → {currentQuote.toFixed(2)}
                                </span>
                              </div>
                            </div>
                          )
                        })}
                      </div>

                      {/* Stake / Potential Row */}
                      <div className="mt-2.5 flex items-center justify-between text-[11px] text-[#9fb6ab]">
                        <span>
                          Stake: <strong className="text-white tabular-nums">{formatCompactGc(ticket.stake)}</strong>
                        </span>
                        <span>
                          To Win:{' '}
                          <strong className="text-[#ffdf1a] tabular-nums">
                            {formatCompactGc(ticket.potentialPayout)}
                          </strong>
                        </span>
                      </div>

                      {/* Live Early Cashout + Fast-Forward Buttons */}
                      <div className="mt-2.5 grid grid-cols-[1fr_auto] gap-1.5">
                        <button
                          type="button"
                          onClick={() => onCashoutTicket(ticket.id)}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-black transition active:scale-[0.98] ${
                            inProfit
                              ? 'border-[#00e701] bg-[#00e701]/18 text-[#00e701] hover:bg-[#00e701]/28'
                              : 'border-[#ffdf1a]/45 bg-[#ffdf1a]/12 text-[#ffdf1a] hover:bg-[#ffdf1a]/22'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1">
                            {trend === 'up' ? (
                              <TrendingUp className="h-3.5 w-3.5" />
                            ) : trend === 'down' ? (
                              <TrendingDown className="h-3.5 w-3.5" />
                            ) : (
                              <Zap className="h-3.5 w-3.5" />
                            )}
                            Cashout
                          </span>
                          <span className="tabular-nums">
                            {formatCompactGc(cashoutGc)}{' '}
                            <span className="text-[10px] opacity-85">
                              ({inProfit ? '+' : ''}
                              {formatCompactGc(deltaGc, false)})
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onFastForwardTicket(ticket.id)}
                          title="Fast-Forward Settle"
                          className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#132920] px-2.5 py-2 text-[11px] font-extrabold text-white transition hover:border-[#ffdf1a] hover:text-[#ffdf1a]"
                        >
                          <FastForward className="h-3.5 w-3.5" />
                          Settle
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* ================= TAB 3: SETTLED HISTORY ================= */}
        {slipTab === 'history' && (
          <div className="space-y-2">
            {settledSlips.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#ace0c7]/20 bg-[#0a1712] px-4 py-8 text-center text-xs text-[#9fb6ab]">
                No settled practice tickets yet. Place a live ticket or instant-settle a slip!
              </div>
            ) : (
              <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                {settledSlips.map((slip) => (
                  <div
                    key={slip.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#091511] px-3 py-2.5 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${
                            slip.outcome === 'won'
                              ? 'bg-[#00e701]/20 text-[#00e701]'
                              : slip.outcome === 'cashed-out'
                                ? 'bg-[#ffdf1a]/20 text-[#ffdf1a]'
                                : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {slip.outcome === 'cashed-out' ? 'Cashout' : slip.outcome}
                        </span>
                        <span className="truncate font-bold text-white">{slip.summary}</span>
                      </div>
                      <p className="mt-0.5 text-[10px] text-[#9fb6ab] tabular-nums">
                        {slip.mode === 'parlay' ? `${slip.legs}-Leg Parlay` : 'Single'} · {slip.odds.toFixed(2)}×
                        {slip.boostPct > 0 ? ` (+${slip.boostPct}%)` : ''} · Stake {formatCompactGc(slip.stake)} · {slip.time}
                      </p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 font-black tabular-nums ${
                        slip.outcome === 'won'
                          ? 'text-[#00e701]'
                          : slip.outcome === 'cashed-out'
                            ? 'text-[#ffdf1a]'
                            : 'text-[#9fb6ab]'
                      }`}
                    >
                      {slip.outcome === 'won' && <CheckCircle2 className="h-3.5 w-3.5" />}
                      {slip.payout > 0 ? `+${formatCompactGc(slip.payout)}` : `-${formatCompactGc(slip.stake)}`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Notice Banner */}
        {notice && (
          <div
            role="status"
            className={`rounded-xl border px-3 py-2 text-xs font-bold ${
              notice.tone === 'win'
                ? 'border-[#00e701]/45 bg-[#00e701]/12 text-[#00e701]'
                : notice.tone === 'error'
                  ? 'border-[#fb7185]/45 bg-[#fb7185]/12 text-[#fda4af]'
                  : 'border-[#ace0c7]/20 bg-[#091511] text-[#c7dfd4]'
            }`}
          >
            {notice.text}
          </div>
        )}
      </div>
    </div>
  )
}

// ============================================================================
// Main Page Component — GamPo Virtual Practice Sportsbook Arena
// ============================================================================

export default function SportsbookPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const slipsRef = useRef<HTMLElement | null>(null)
  const trackerRef = useRef<HTMLDivElement | null>(null)
  const epochAnchorRef = useRef<number>(Math.floor(Date.now() / 60_000))
  const ticketSeqRef = useRef<number>(1)

  const balance = useWalletStore((s) => s.balance)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  // Fixtures & Deterministic Arena Sync
  const fixtures = CATALOG_FIXTURES
  const [refreshing, setRefreshing] = useState(false)
  const [heroFailed, setHeroFailed] = useState(false)

  // Live deterministic tick state
  const [simTick, setSimTick] = useState(0)
  const [liveStates, setLiveStates] = useState<Record<string, LiveFixtureState>>(() => {
    const initial: Record<string, LiveFixtureState> = {}
    for (const fix of CATALOG_FIXTURES) {
      initial[fix.id] = createInitialLiveState(fix, epochAnchorRef.current)
    }
    return initial
  })

  // UI interactions
  const [searchQuery, setSearchQuery] = useState('')
  const [trackedLiveId, setTrackedLiveId] = useState<string>('soc-live-1')
  const [radarCollapsed, setRadarCollapsed] = useState(false)
  const [expandedFixtures, setExpandedFixtures] = useState<Record<string, boolean>>({})
  const [slipsHighlighted, setSlipsHighlighted] = useState(false)
  const [mobileSlipOpen, setMobileSlipOpen] = useState(false)

  // Bet Slip + Open Tickets + Settled History
  const [slipTab, setSlipTab] = useState<SlipTab>('slip')
  const [picks, setPicks] = useState<SlipPick[]>([])
  const [slipMode, setSlipMode] = useState<SlipMode>('parlay')
  const [parlayStake, setParlayStake] = useState(() => (balance >= 1_000_000 ? '10000' : '50'))
  const [singleStakes, setSingleStakes] = useState<Record<string, string>>({})
  const [openTickets, setOpenTickets] = useState<OpenTicket[]>([])
  const [settledSlips, setSettledSlips] = useState<SettledSlip[]>([])
  const [notice, setNotice] = useState<{ text: string; tone: 'win' | 'neutral' | 'error' } | null>(null)

  // URL Query Params (?view=live|starting-soon|upcoming|outrights & ?sport=...)
  const rawView = searchParams.get('view')
  const activeView: ViewTab =
    rawView === 'live'
    || rawView === 'starting-soon'
    || rawView === 'upcoming'
    || rawView === 'outrights'
      ? rawView
      : 'all'

  const rawSport = searchParams.get('sport')
  const pathSportSlug = location.pathname.split('/')[2]?.toLowerCase() ?? ''
  const pathMatchedSport = SPORT_LIST.find((s) => s.toLowerCase() === pathSportSlug)
  const sportFilter: SportKey | 'All' =
    rawSport && SPORT_LIST.includes(rawSport as SportKey)
      ? (rawSport as SportKey)
      : pathMatchedSport ?? 'All'

  const setActiveView = (nextView: ViewTab) => {
    playSound('click')
    const next = new URLSearchParams(searchParams)
    if (nextView === 'all') next.delete('view')
    else next.set('view', nextView)
    setSearchParams(next, { replace: true })
  }

  const setSportFilter = (nextSport: SportKey | 'All') => {
    playSound('click')
    const next = new URLSearchParams(searchParams)
    if (nextSport === 'All') next.delete('sport')
    else next.set('sport', nextSport)
    setSearchParams(next, { replace: true })
  }

  // Handle #slips anchor jump cleanly on both desktop and mobile
  useEffect(() => {
    if (location.hash === '#slips') {
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setMobileSlipOpen(true)
      } else if (slipsRef.current) {
        slipsRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
        setSlipsHighlighted(true)
        const timer = window.setTimeout(() => setSlipsHighlighted(false), 1400)
        return () => window.clearTimeout(timer)
      }
    }
    return undefined
  }, [location.hash])

  // Escape closes mobile drawer
  useEffect(() => {
    if (!mobileSlipOpen) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileSlipOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileSlipOpen])

  // Deterministic Arena odds refresh (zero 404 network noise)
  const refreshArena = useCallback(() => {
    playSound('click')
    setRefreshing(true)
    setSimTick((prev) => prev + 1)
    window.setTimeout(() => setRefreshing(false), 380)
  }, [])

  // Deterministic 2.5s Live Arena Simulation Heartbeat
  useEffect(() => {
    const interval = window.setInterval(() => {
      setSimTick((prev) => prev + 1)
    }, 2500)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    if (simTick === 0) return
    setLiveStates((prev) => {
      const next: Record<string, LiveFixtureState> = {}
      for (const fix of fixtures) {
        const existing = prev[fix.id] ?? createInitialLiveState(fix, epochAnchorRef.current)
        next[fix.id] = advanceLiveState(fix, existing, epochAnchorRef.current, simTick)
      }
      return next
    })
  }, [simTick, fixtures])

  const fixturesById = useMemo(() => {
    const map: Record<string, BaseFixture> = {}
    for (const fix of fixtures) map[fix.id] = fix
    return map
  }, [fixtures])

  const liveFixtures = useMemo(() => fixtures.filter((f) => f.status === 'live'), [fixtures])

  // Counts for View Tabs
  const viewCounts = useMemo(() => {
    const counts: Record<ViewTab, number> = {
      all: 0,
      live: 0,
      'starting-soon': 0,
      upcoming: 0,
      outrights: 0,
    }
    for (const fix of fixtures) {
      if (sportFilter !== 'All' && fix.sport !== sportFilter) continue
      counts.all += 1
      counts[fix.status] += 1
    }
    return counts
  }, [fixtures, sportFilter])

  // Counts for Sport Filter Pills
  const sportCounts = useMemo(() => {
    const counts: Record<SportKey | 'All', { total: number; live: number }> = {
      All: { total: 0, live: 0 },
      Soccer: { total: 0, live: 0 },
      Basketball: { total: 0, live: 0 },
      Esports: { total: 0, live: 0 },
      Tennis: { total: 0, live: 0 },
      MMA: { total: 0, live: 0 },
      Motorsport: { total: 0, live: 0 },
    }
    for (const fix of fixtures) {
      if (activeView !== 'all' && fix.status !== activeView) continue
      counts.All.total += 1
      counts[fix.sport].total += 1
      if (fix.status === 'live') {
        counts.All.live += 1
        counts[fix.sport].live += 1
      }
    }
    return counts
  }, [fixtures, activeView])

  const visibleFixtures = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return fixtures.filter((fix) => {
      if (activeView !== 'all' && fix.status !== activeView) return false
      if (sportFilter !== 'All' && fix.sport !== sportFilter) return false
      if (q) {
        const hay = `${fix.home.name} ${fix.away.name} ${fix.league} ${fix.sport} ${fix.outrightTitle ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [fixtures, activeView, sportFilter, searchQuery])

  // Group visible fixtures cleanly by League
  const groupedByLeague = useMemo(() => {
    const groups: { key: string; sport: SportKey; league: string; items: BaseFixture[] }[] = []
    const idxMap = new Map<string, number>()
    for (const fix of visibleFixtures) {
      const key = `${fix.sport}::${fix.league}`
      const existingIdx = idxMap.get(key)
      if (existingIdx !== undefined) {
        groups[existingIdx].items.push(fix)
      } else {
        idxMap.set(key, groups.length)
        groups.push({ key, sport: fix.sport, league: fix.league, items: [fix] })
      }
    }
    return groups
  }, [visibleFixtures])

  // Live odds lookup helper
  const getLiveOdds = useCallback(
    (fixtureId: string, option: MarketOption): number => {
      const key = selectionKeyFor(fixtureId, option)
      return liveStates[fixtureId]?.oddsMap[key]?.odds ?? option.odds
    },
    [liveStates],
  )

  // Toggle Pick — prevents conflicting selections in same market group while supporting Same-Game Parlay across distinct groups!
  const togglePick = useCallback(
    (fixture: BaseFixture, option: MarketOption) => {
      playSound('chip')
      setNotice(null)
      setSlipTab('slip')
      const key = selectionKeyFor(fixture.id, option)
      const isHomeLeaning =
        option.id === 'home'
        || option.id.includes('-h')
        || option.label.includes(fixture.home.name)
      const fixtureLabel = fixture.isOutright
        ? fixture.outrightTitle ?? fixture.league
        : `${fixture.home.name} vs ${fixture.away.name}`

      setPicks((current) => {
        // Exact match -> deselect
        if (current.some((item) => item.selectionKey === key)) {
          return current.filter((item) => item.selectionKey !== key)
        }
        // Conflicting pick in same fixture + same market group -> replace cleanly
        const conflictIndex = current.findIndex(
          (item) => item.fixtureId === fixture.id && item.option.group === option.group,
        )
        const nextPick: SlipPick = {
          selectionKey: key,
          fixtureId: fixture.id,
          sport: fixture.sport,
          league: fixture.league,
          fixtureLabel,
          option,
          isHomeLeaning,
        }
        if (conflictIndex !== -1) {
          const updated = [...current]
          updated[conflictIndex] = nextPick
          return updated
        }
        return [...current, nextPick]
      })

      const defaultStake = balance >= 1_000_000 ? '10000' : '50'
      setSingleStakes((prev) => (prev[key] ? prev : { ...prev, [key]: parlayStake || defaultStake }))
    },
    [balance, parlayStake],
  )

  // Slip Math + Parlay Boost + SGP Adjustment
  const effectiveMode: SlipMode = picks.length <= 1 ? 'singles' : slipMode

  const { baseParlayOdds, parlayBoostPct, boostedParlayOdds, sgpLegCount } = useMemo(() => {
    if (picks.length === 0) {
      return { baseParlayOdds: 1, parlayBoostPct: 0, boostedParlayOdds: 1, sgpLegCount: 0 }
    }
    const rawProduct = picks.reduce((acc, p) => acc * getLiveOdds(p.fixtureId, p.option), 1)
    const fixtureCounts = new Map<string, number>()
    for (const p of picks) {
      fixtureCounts.set(p.fixtureId, (fixtureCounts.get(p.fixtureId) ?? 0) + 1)
    }
    let extraSameGameLegs = 0
    for (const count of fixtureCounts.values()) {
      if (count > 1) extraSameGameLegs += count - 1
    }
    const sgpFactor = extraSameGameLegs > 0 ? Math.pow(0.95, extraSameGameLegs) : 1
    const base = round2(Math.max(1.05, rawProduct * sgpFactor))
    const boostPct = effectiveMode === 'parlay' ? getParlayBoostPct(picks.length) : 0
    const boosted = round2(base * (1 + boostPct / 100))
    return {
      baseParlayOdds: base,
      parlayBoostPct: boostPct,
      boostedParlayOdds: boosted,
      sgpLegCount: extraSameGameLegs,
    }
  }, [picks, getLiveOdds, effectiveMode])

  const parlayStakeNum = Math.max(0, round2(Number(parlayStake) || 0))

  const singlesTotals = useMemo(() => {
    let totalStake = 0
    let totalReturn = 0
    for (const p of picks) {
      const amt = Math.max(0, round2(Number(singleStakes[p.selectionKey] ?? parlayStake) || 0))
      totalStake += amt
      totalReturn += amt * getLiveOdds(p.fixtureId, p.option)
    }
    return { totalStake: round2(totalStake), totalReturn: round2(totalReturn) }
  }, [picks, singleStakes, parlayStake, getLiveOdds])

  const totalSlipStake = effectiveMode === 'parlay' ? parlayStakeNum : singlesTotals.totalStake
  const potentialReturn =
    effectiveMode === 'parlay' ? round2(parlayStakeNum * boostedParlayOdds) : singlesTotals.totalReturn
  const impliedProbPct =
    effectiveMode === 'parlay' && picks.length > 0
      ? Math.min(99, Math.max(0.5, round2(100 / baseParlayOdds)))
      : null

  const applyStakePreset = (amount: number) => {
    playSound('click')
    const safeAmt = String(Math.max(1, Math.min(Math.floor(balance) || amount, Math.round(amount))))
    setParlayStake(safeAmt)
    setSingleStakes((prev) => {
      const next = { ...prev }
      for (const p of picks) next[p.selectionKey] = safeAmt
      return next
    })
  }

  // Real-time Early Cashout Calculator for Open Live Tickets
  const computeCashout = useCallback(
    (ticket: OpenTicket): { cashoutGc: number; deltaGc: number; trend: OddsDrift } => {
      let ratioProduct = 1
      for (const leg of ticket.legs) {
        const st = liveStates[leg.fixtureId]
        const currentOdds = st?.oddsMap[leg.selectionKey]?.odds ?? leg.lockedOdds
        const ratio = clamp(leg.lockedOdds / Math.max(1.04, currentOdds), 0.25, 2.2)
        ratioProduct *= ratio
      }
      const boostLift = 1 + (ticket.boostPct / 100) * 0.35
      const rawValue = ticket.stake * ratioProduct * boostLift * 0.96
      const cashoutGc = round2(
        clamp(rawValue, Math.max(1, ticket.stake * 0.14), ticket.potentialPayout * 0.94),
      )
      const deltaGc = round2(cashoutGc - ticket.stake)
      const trend: OddsDrift =
        cashoutGc > ticket.lastCashout + 0.25
          ? 'up'
          : cashoutGc < ticket.lastCashout - 0.25
            ? 'down'
            : 'flat'
      return { cashoutGc, deltaGc, trend }
    },
    [liveStates],
  )

  // Keep lastCashout snapshot fresh on tick so trend arrows reflect real movement
  useEffect(() => {
    if (simTick === 0 || openTickets.length === 0) return
    setOpenTickets((prev) =>
      prev.map((ticket) => {
        const { cashoutGc } = computeCashout(ticket)
        return { ...ticket, lastCashout: cashoutGc }
      }),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simTick])

  // Action (a): Place Live Practice Ticket -> Moves into My Open Tickets with real-time Early Cashout
  const placeLiveTicket = () => {
    if (picks.length === 0) {
      setNotice({ text: 'Select at least one market outcome to place a live ticket.', tone: 'error' })
      return
    }
    if (totalSlipStake <= 0) {
      setNotice({ text: 'Enter a positive GC practice stake.', tone: 'error' })
      return
    }
    if (totalSlipStake > balance) {
      setNotice({ text: 'Insufficient GC practice balance for this slip.', tone: 'error' })
      return
    }

    const nowLabel = formatTimeNow()
    const created: OpenTicket[] = []

    if (effectiveMode === 'parlay') {
      if (!placeStake(parlayStakeNum, 'guess')) {
        setNotice({ text: 'Unable to debit GC practice stake.', tone: 'error' })
        return
      }
      const legs: OpenTicketLeg[] = picks.map((p) => {
        const st = liveStates[p.fixtureId]
        return {
          selectionKey: p.selectionKey,
          fixtureId: p.fixtureId,
          fixtureLabel: p.fixtureLabel,
          sport: p.sport,
          league: p.league,
          marketGroup: p.option.group,
          marketTitle: p.option.groupTitle,
          label: p.option.label,
          lockedOdds: getLiveOdds(p.fixtureId, p.option),
          isHomeLeaning: p.isHomeLeaning,
          initialScoreDiff: st ? st.scoreHome - st.scoreAway : 0,
        }
      })
      const id = `tkt-${Date.now()}-${ticketSeqRef.current++}`
      created.push({
        id,
        mode: 'parlay',
        legs,
        stake: parlayStakeNum,
        baseOdds: baseParlayOdds,
        boostPct: parlayBoostPct,
        boostedOdds: boostedParlayOdds,
        potentialPayout: round2(parlayStakeNum * boostedParlayOdds),
        sgpApplied: sgpLegCount > 0,
        placedTime: nowLabel,
        lastCashout: round2(parlayStakeNum * 0.96),
      })
    } else {
      for (const p of picks) {
        const legStake = Math.max(0, round2(Number(singleStakes[p.selectionKey] ?? parlayStake) || 0))
        if (legStake <= 0) continue
        if (!placeStake(legStake, 'guess')) continue
        const locked = getLiveOdds(p.fixtureId, p.option)
        const st = liveStates[p.fixtureId]
        created.push({
          id: `tkt-${Date.now()}-${ticketSeqRef.current++}`,
          mode: 'singles',
          legs: [
            {
              selectionKey: p.selectionKey,
              fixtureId: p.fixtureId,
              fixtureLabel: p.fixtureLabel,
              sport: p.sport,
              league: p.league,
              marketGroup: p.option.group,
              marketTitle: p.option.groupTitle,
              label: p.option.label,
              lockedOdds: locked,
              isHomeLeaning: p.isHomeLeaning,
              initialScoreDiff: st ? st.scoreHome - st.scoreAway : 0,
            },
          ],
          stake: legStake,
          baseOdds: locked,
          boostPct: 0,
          boostedOdds: locked,
          potentialPayout: round2(legStake * locked),
          sgpApplied: false,
          placedTime: nowLabel,
          lastCashout: round2(legStake * 0.96),
        })
      }
    }

    if (created.length === 0) return
    playSound('chip')
    setOpenTickets((prev) => [...created, ...prev])
    setPicks([])
    setSlipTab('open')
    setNotice({
      text: `Placed ${created.length} live practice ${created.length === 1 ? 'ticket' : 'tickets'} (${formatCompactGc(totalSlipStake)}). Watch Early Cashout tick live!`,
      tone: 'win',
    })
  }

  // Cashout an Open Live Ticket
  const handleCashoutTicket = (ticketId: string) => {
    const ticket = openTickets.find((t) => t.id === ticketId)
    if (!ticket) return
    const { cashoutGc, deltaGc } = computeCashout(ticket)
    creditReturn(cashoutGc, 'guess', {
      sportsbook: true,
      mode: 'cashout',
      legs: ticket.legs.length,
      multiplier: round2(cashoutGc / Math.max(1, ticket.stake)),
    })
    playSound('cashout')
    setOpenTickets((prev) => prev.filter((t) => t.id !== ticketId))
    setSettledSlips((prev) =>
      [
        {
          id: `hist-${ticket.id}`,
          mode: ticket.mode,
          legs: ticket.legs.length,
          stake: ticket.stake,
          odds: ticket.boostedOdds,
          boostPct: ticket.boostPct,
          payout: cashoutGc,
          outcome: 'cashed-out' as const,
          summary: ticket.legs.map((l) => l.label).join(' + '),
          time: formatTimeNow(),
        },
        ...prev,
      ].slice(0, 16),
    )
    setNotice({
      text: `Cashed out early for ${formatCredits(cashoutGc)} (${deltaGc >= 0 ? '+' : ''}${formatCompactGc(deltaGc)} net).`,
      tone: deltaGc >= 0 ? 'win' : 'neutral',
    })
  }

  // Fast-Forward Settle an Open Live Ticket using provably-fair RNG
  const settleOpenTicketById = (ticket: OpenTicket): SettledSlip => {
    let liveCombined = 1
    for (const leg of ticket.legs) {
      const currentOdds = liveStates[leg.fixtureId]?.oddsMap[leg.selectionKey]?.odds ?? leg.lockedOdds
      liveCombined *= currentOdds
    }
    const winThreshold = clamp(0.96 / Math.max(1.06, liveCombined), 0.02, 0.92)
    const won = nextFloat(`sportsbook:ff:${ticket.id}`) < winThreshold
    const payout = won ? ticket.potentialPayout : 0
    if (won) {
      creditReturn(payout, 'guess', {
        sportsbook: true,
        mode: ticket.mode,
        legs: ticket.legs.length,
        boostPct: ticket.boostPct,
        multiplier: ticket.boostedOdds,
      })
    }
    return {
      id: `hist-${ticket.id}`,
      mode: ticket.mode,
      legs: ticket.legs.length,
      stake: ticket.stake,
      odds: ticket.boostedOdds,
      boostPct: ticket.boostPct,
      payout,
      outcome: won ? 'won' : 'lost',
      summary: ticket.legs.map((l) => l.label).join(' + '),
      time: formatTimeNow(),
    }
  }

  const handleFastForwardTicket = (ticketId: string) => {
    const ticket = openTickets.find((t) => t.id === ticketId)
    if (!ticket) return
    const record = settleOpenTicketById(ticket)
    setOpenTickets((prev) => prev.filter((t) => t.id !== ticketId))
    setSettledSlips((prev) => [record, ...prev].slice(0, 16))
    if (record.outcome === 'won') {
      playSound(record.odds >= 6 ? 'bigwin' : 'win')
      setNotice({
        text: `Ticket landed! Returned ${formatCredits(record.payout)} (${formatMultiplier(record.odds)}).`,
        tone: 'win',
      })
    } else {
      playSound('lose')
      setNotice({
        text: `Ticket settled at full-time without return (-${formatCompactGc(record.stake)}).`,
        tone: 'neutral',
      })
    }
  }

  const handleFastForwardAll = () => {
    if (openTickets.length === 0) return
    const records = openTickets.map((t) => settleOpenTicketById(t))
    const totalPayout = round2(records.reduce((s, r) => s + r.payout, 0))
    const wonCount = records.filter((r) => r.outcome === 'won').length
    setOpenTickets([])
    setSettledSlips((prev) => [...records, ...prev].slice(0, 16))
    if (wonCount > 0) {
      playSound('win')
      setNotice({
        text: `Settled ${records.length} tickets: ${wonCount} landed for ${formatCredits(totalPayout)} total return!`,
        tone: 'win',
      })
    } else {
      playSound('lose')
      setNotice({
        text: `Settled ${records.length} tickets with 0 returns.`,
        tone: 'neutral',
      })
    }
  }

  // Action (b): Instant Settle Practice Slip (preserves classic immediate educational flow)
  const instantSettleSlip = () => {
    if (picks.length === 0) {
      setNotice({ text: 'Select at least one market outcome to settle a slip.', tone: 'error' })
      return
    }
    if (totalSlipStake <= 0) {
      setNotice({ text: 'Enter a positive GC practice stake.', tone: 'error' })
      return
    }
    if (totalSlipStake > balance) {
      setNotice({ text: 'Insufficient GC practice balance for this slip.', tone: 'error' })
      return
    }

    const nowLabel = formatTimeNow()

    if (effectiveMode === 'parlay') {
      if (!placeStake(parlayStakeNum, 'guess')) {
        setNotice({ text: 'Unable to debit GC practice stake.', tone: 'error' })
        return
      }
      const winThreshold = clamp(0.95 / Math.max(1.06, baseParlayOdds), 0.015, 0.92)
      const won = nextFloat('sportsbook:parlay') < winThreshold
      const payout = won ? round2(parlayStakeNum * boostedParlayOdds) : 0

      if (won) {
        creditReturn(payout, 'guess', {
          sportsbook: true,
          mode: 'parlay',
          legs: picks.length,
          boostPct: parlayBoostPct,
          multiplier: boostedParlayOdds,
        })
        playSound(boostedParlayOdds >= 6 ? 'bigwin' : 'win')
        setNotice({
          text: `${picks.length}-leg Parlay landed! Returned ${formatCredits(payout)} (${formatMultiplier(boostedParlayOdds)}${parlayBoostPct > 0 ? ` incl. +${parlayBoostPct}% Boost` : ''}).`,
          tone: 'win',
        })
      } else {
        playSound('lose')
        setNotice({
          text: `${picks.length}-leg Parlay settled without return. Implied chance was ${impliedProbPct}%.`,
          tone: 'neutral',
        })
      }

      setSettledSlips((prev) =>
        [
          {
            id: `slip-${Date.now()}-${ticketSeqRef.current++}`,
            mode: 'parlay' as const,
            legs: picks.length,
            stake: parlayStakeNum,
            odds: boostedParlayOdds,
            boostPct: parlayBoostPct,
            payout,
            outcome: won ? ('won' as const) : ('lost' as const),
            summary: picks.map((p) => p.option.label).join(' + '),
            time: nowLabel,
          },
          ...prev,
        ].slice(0, 16),
      )
    } else {
      let wonLegs = 0
      let totalPayout = 0
      const newRecords: SettledSlip[] = []

      for (const item of picks) {
        const legStake = Math.max(0, round2(Number(singleStakes[item.selectionKey] ?? parlayStake) || 0))
        if (legStake <= 0) continue
        if (!placeStake(legStake, 'guess')) continue
        const odds = getLiveOdds(item.fixtureId, item.option)
        const winThreshold = clamp(0.96 / Math.max(1.06, odds), 0.04, 0.92)
        const won = nextFloat('sportsbook:single') < winThreshold
        const payout = won ? round2(legStake * odds) : 0
        if (won) {
          wonLegs += 1
          totalPayout = round2(totalPayout + payout)
          creditReturn(payout, 'guess', {
            sportsbook: true,
            mode: 'single',
            multiplier: odds,
          })
        }
        newRecords.push({
          id: `slip-${Date.now()}-${ticketSeqRef.current++}`,
          mode: 'singles',
          legs: 1,
          stake: legStake,
          odds,
          boostPct: 0,
          payout,
          outcome: won ? 'won' : 'lost',
          summary: `${item.option.label} (${item.fixtureLabel})`,
          time: nowLabel,
        })
      }

      if (wonLegs > 0) {
        playSound('win')
        setNotice({
          text: `${wonLegs} of ${newRecords.length} single(s) landed for ${formatCredits(totalPayout)} total return.`,
          tone: 'win',
        })
      } else {
        playSound('lose')
        setNotice({
          text: `Settled ${newRecords.length} single(s) with 0 returns.`,
          tone: 'neutral',
        })
      }

      setSettledSlips((prev) => [...newRecords, ...prev].slice(0, 16))
    }

    setPicks([])
  }

  const slipPanelProps: Omit<BetSlipPanelProps, 'onCloseMobile'> = {
    balance,
    slipTab,
    onChangeSlipTab: (tab) => {
      playSound('click')
      setSlipTab(tab)
    },
    picks,
    onRemovePick: (key) => {
      playSound('click')
      setPicks((curr) => curr.filter((p) => p.selectionKey !== key))
    },
    onClearPicks: () => {
      playSound('click')
      setPicks([])
    },
    slipMode,
    effectiveMode,
    onChangeSlipMode: (mode) => {
      playSound('click')
      setSlipMode(mode)
    },
    parlayStake,
    onChangeParlayStake: setParlayStake,
    singleStakes,
    onChangeSingleStake: (key, val) => setSingleStakes((prev) => ({ ...prev, [key]: val })),
    onApplyPreset: applyStakePreset,
    liveStates,
    fixturesById,
    getLiveOdds,
    baseParlayOdds,
    parlayBoostPct,
    boostedParlayOdds,
    sgpLegCount,
    totalSlipStake,
    potentialReturn,
    impliedProbPct,
    notice,
    onPlaceLiveTicket: placeLiveTicket,
    onInstantSettle: instantSettleSlip,
    openTickets,
    computeCashout,
    onCashoutTicket: handleCashoutTicket,
    onFastForwardTicket: handleFastForwardTicket,
    onFastForwardAll: handleFastForwardAll,
    settledSlips,
  }

  const viewTabs: { id: ViewTab; label: string; badge?: string }[] = [
    { id: 'live', label: 'Live Now', badge: 'LIVE' },
    { id: 'starting-soon', label: 'Starting Soon' },
    { id: 'upcoming', label: 'Upcoming' },
    { id: 'outrights', label: 'Outrights' },
  ]

  return (
    <main className="min-h-screen overflow-x-clip bg-[#0b1813] pb-28 text-white lg:pb-10">
      {/* Pro Arena Masthead */}
      <div className="border-b border-[#00e701]/15 bg-gradient-to-b from-[#137a59] via-[#0e5a42] to-[#0b271d] px-3.5 py-3 shadow-lg sm:px-6">
        <div className="mx-auto flex max-w-[1460px] flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#ffdf1a]/45 bg-[#0b1813]/55 text-[#ffdf1a] shadow-inner">
              <Trophy className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-[10px] font-black tracking-[0.2em] text-[#ffdf1a] uppercase">
                GamPo Virtual Sportsbook · Practice GC
              </p>
              <h1 className="truncate text-base font-black tracking-tight text-white sm:text-lg">
                Pro Live Arena &amp; Odds Board
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Quick Fixture Search */}
            <div className="relative hidden sm:block">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#9fb6ab]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search team or league..."
                aria-label="Search fixtures"
                className="w-48 rounded-lg border border-white/15 bg-[#091712]/80 py-1.5 pr-3 pl-8 text-xs font-semibold text-white placeholder:text-[#86a396] outline-none focus:border-[#00e701] md:w-56"
              />
            </div>

            <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/25 px-2.5 py-1.5 text-[11px] font-bold text-white/95">
              <Radio className="h-3.5 w-3.5 animate-pulse text-[#00e701]" />
              <span className="hidden sm:inline">Arena Sim</span>
              <span className="rounded bg-[#00e701]/20 px-1.5 py-0.5 text-[10px] font-black text-[#00e701] tabular-nums">
                {liveFixtures.length} Live
              </span>
            </span>

            <button
              type="button"
              onClick={refreshArena}
              aria-label="Refresh sportsbook board"
              className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-black/25 px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-black/40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <div
              title={`Exact Practice Balance: ${formatCredits(balance)}`}
              className="rounded-lg border border-[#ffdf1a]/45 bg-[#091712]/75 px-3 py-1 text-right"
            >
              <span className="block text-[9px] font-extrabold tracking-wider text-[#9fb6ab] uppercase">
                Practice Balance
              </span>
              <span className="text-xs font-black text-[#ffdf1a] tabular-nums">
                {formatCompactGc(balance)}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-[1460px] space-y-4 px-3.5 py-4 sm:px-6 sm:py-5">
        {/* Compact Arena Hero + Telemetry Summary Banner */}
        <section className="relative overflow-hidden rounded-2xl border border-[#ace0c7]/18 bg-[radial-gradient(circle_at_85%_18%,rgba(0,231,1,0.18),transparent_48%),linear-gradient(125deg,#124f3a_0%,#10261e_55%,#0b1813_100%)] p-4 shadow-xl sm:p-5">
          {!heroFailed && (
            <img
              src="/assets/games/covers/sportsbook-hero.png"
              alt="Virtual practice sportsbook stadium banner"
              onError={() => setHeroFailed(true)}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-22"
            />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#091611]/92 via-[#0d221a]/75 to-transparent" />
          <div className="relative flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-[#00e701]/40 bg-[#00e701]/14 px-2.5 py-0.5 text-[10px] font-black text-[#00e701] uppercase">
                  <Flame className="h-3 w-3" />
                  Up to +50% Parlay Boost
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-[#ffdf1a]/35 bg-[#ffdf1a]/12 px-2.5 py-0.5 text-[10px] font-black text-[#ffdf1a]">
                  Live Early Cashout · SGP
                </span>
              </div>
              <h2 className="mt-2 text-xl font-black tracking-tight text-white sm:text-2xl">
                6-Sport Live Radar, Deep Pro Markets &amp; Boosted Parlays
              </h2>
              <p className="mt-1 text-xs leading-5 text-[#c7dfd4]">
                Virtual practice credits (GC) only — deterministic odds drift, Same-Game Parlays, and real-time Early Cashout simulation.
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-3 rounded-xl border border-[#ace0c7]/20 bg-[#081510]/80 px-3.5 py-2.5 text-xs backdrop-blur-xs">
              <div>
                <p className="text-[10px] font-bold text-[#9fb6ab]">Fixtures</p>
                <p className="text-base font-black text-white tabular-nums">{fixtures.length}</p>
              </div>
              <span className="h-7 w-px bg-[#ace0c7]/20" />
              <div>
                <p className="text-[10px] font-bold text-[#9fb6ab]">In-Play</p>
                <p className="text-base font-black text-[#00e701] tabular-nums">{liveFixtures.length}</p>
              </div>
              <span className="h-7 w-px bg-[#ace0c7]/20" />
              <div>
                <p className="text-[10px] font-bold text-[#9fb6ab]">Open Tickets</p>
                <p className="text-base font-black text-[#ffdf1a] tabular-nums">{openTickets.length}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Primary 4 View Tabs + All + Sport Filter Pills */}
        <div className="space-y-2.5 rounded-2xl border border-[#ace0c7]/14 bg-[#10221a] p-2.5 sm:p-3">
          {/* Row 1: 4 View Tabs (?view=live | starting-soon | upcoming | outrights) + All */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Fixture schedule views"
              className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeView === 'all'}
                onClick={() => setActiveView('all')}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold transition ${
                  activeView === 'all'
                    ? 'bg-[#14805e] text-white shadow-sm'
                    : 'bg-[#091511] text-[#9fb6ab] hover:bg-[#163327] hover:text-white'
                }`}
              >
                <span>All Events</span>
                <span className="rounded-full bg-black/30 px-1.5 py-0.5 text-[10px] tabular-nums">
                  {viewCounts.all}
                </span>
              </button>

              {viewTabs.map((tab) => {
                const selected = activeView === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveView(tab.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold transition ${
                      selected
                        ? tab.id === 'live'
                          ? 'bg-[#00e701] text-[#041d08] shadow-[0_0_16px_rgba(0,231,1,0.28)]'
                          : 'bg-[#ffdf1a] text-[#0f231b] shadow-sm'
                        : 'bg-[#091511] text-[#c7dfd4] hover:bg-[#163327] hover:text-white'
                    }`}
                  >
                    {tab.id === 'live' && (
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          selected ? 'bg-[#041d08]' : 'animate-pulse bg-[#00e701]'
                        }`}
                      />
                    )}
                    {tab.id === 'outrights' && <Crown className="h-3.5 w-3.5" />}
                    {tab.id === 'starting-soon' && <Clock className="h-3.5 w-3.5" />}
                    <span>{tab.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-black tabular-nums ${
                        selected ? 'bg-black/15 text-inherit' : 'bg-white/8 text-[#9fb6ab]'
                      }`}
                    >
                      {viewCounts[tab.id]}
                    </span>
                  </button>
                )
              })}
            </div>

            {/* Mobile Search Input */}
            <div className="relative w-full sm:hidden">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#9fb6ab]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search team or league..."
                aria-label="Search fixtures mobile"
                className="w-full rounded-lg border border-white/12 bg-[#091511] py-1.5 pr-3 pl-8 text-xs font-semibold text-white placeholder:text-[#7f9b8f] outline-none focus:border-[#00e701]"
              />
            </div>
          </div>

          {/* Row 2: 6-Sport Filter Pills with Live Counts */}
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-t border-white/8 pt-2">
            {(['All', ...SPORT_LIST] as const).map((sport) => {
              const active = sportFilter === sport
              const counts = sportCounts[sport]
              const label = sport === 'All' ? 'All Sports' : sport
              return (
                <button
                  key={sport}
                  type="button"
                  onClick={() => setSportFilter(sport)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                    active
                      ? 'border-[#00e701]/70 bg-[#14805e] text-white shadow-xs'
                      : 'border-white/8 bg-[#091511]/85 text-[#9fb6ab] hover:border-white/20 hover:text-white'
                  }`}
                >
                  <SportIcon sport={sport} className={`h-3.5 w-3.5 ${active ? 'text-[#ffdf1a]' : 'text-[#86a396]'}`} />
                  <span>{label}</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-black tabular-nums ${
                      active ? 'bg-black/30 text-[#ffdf1a]' : 'bg-white/6 text-[#9fb6ab]'
                    }`}
                  >
                    {counts.total}
                  </span>
                  {counts.live > 0 && activeView !== 'upcoming' && activeView !== 'outrights' && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-[#00e701]"
                      title={`${counts.live} live`}
                    />
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {/* Main 2-Column Arena: Live Radar + League Board (Left) | Sticky Bet Slip (Right) */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          {/* Left Column */}
          <div className="min-w-0 space-y-4">
            {/* Interactive Live Match Tracker & Animated Stadium Radar */}
            <div ref={trackerRef} className="scroll-mt-20">
              <LiveMatchTrackerCard
                liveFixtures={liveFixtures}
                selectedId={trackedLiveId}
                onSelectFixture={(id) => {
                  playSound('click')
                  setTrackedLiveId(id)
                  setRadarCollapsed(false)
                }}
                liveStates={liveStates}
                collapsed={radarCollapsed}
                onToggleCollapsed={() => {
                  playSound('click')
                  setRadarCollapsed((prev) => !prev)
                }}
                picks={picks}
                onTogglePick={togglePick}
              />
            </div>

            {/* League-Grouped Fixtures Board */}
            <section aria-label="Sportsbook fixtures board" className="space-y-4">
              {groupedByLeague.map((group) => (
                <div key={group.key} className="space-y-2.5">
                  <div className="flex items-center justify-between px-1">
                    <div className="flex items-center gap-2">
                      <span className="grid h-6 w-6 place-items-center rounded-lg bg-[#14805e]/35 text-[#ffdf1a]">
                        <SportIcon sport={group.sport} className="h-3.5 w-3.5" />
                      </span>
                      <h2 className="text-xs font-black tracking-wider text-[#c7dfd4] uppercase">
                        {group.sport} · <span className="text-white">{group.league}</span>
                      </h2>
                    </div>
                    <span className="text-[11px] font-bold text-[#9fb6ab] tabular-nums">
                      {group.items.length} {group.items.length === 1 ? 'event' : 'events'}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {group.items.map((fixture) => {
                      const live =
                        liveStates[fixture.id]
                        ?? createInitialLiveState(fixture, epochAnchorRef.current)
                      return (
                        <FixtureCard
                          key={fixture.id}
                          fixture={fixture}
                          live={live}
                          expanded={Boolean(expandedFixtures[fixture.id])}
                          onToggleExpand={() => {
                            playSound('click')
                            setExpandedFixtures((prev) => ({
                              ...prev,
                              [fixture.id]: !prev[fixture.id],
                            }))
                          }}
                          isTracked={trackedLiveId === fixture.id}
                          onTrackLive={() => {
                            playSound('click')
                            setTrackedLiveId(fixture.id)
                            setRadarCollapsed(false)
                            trackerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
                          }}
                          picks={picks}
                          onTogglePick={togglePick}
                        />
                      )
                    })}
                  </div>
                </div>
              ))}

              {groupedByLeague.length === 0 && (
                <div className="rounded-2xl border border-dashed border-[#ace0c7]/20 bg-[#10221a] px-4 py-12 text-center">
                  <p className="text-sm font-bold text-[#c7dfd4]">No fixtures match that filter.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('')
                      setSportFilter('All')
                      setActiveView('all')
                    }}
                    className="mt-3 rounded-lg bg-[#14805e] px-3.5 py-2 text-xs font-extrabold text-white hover:bg-[#19966f]"
                  >
                    Reset Arena Filters
                  </button>
                </div>
              )}
            </section>
          </div>

          {/* Right Column: Desktop Sticky Pro Bet Slip */}
          <aside
            id="slips"
            ref={slipsRef}
            className={`hidden scroll-mt-20 lg:block ${
              slipsHighlighted ? 'rounded-2xl ring-2 ring-[#ffdf1a]' : ''
            }`}
          >
            <div className="sticky top-20">
              <BetSlipPanel {...slipPanelProps} />
            </div>
          </aside>
        </div>
      </div>

      {/* Mobile < 1024px Sticky Floating Bet Slip CTA (Cleanly Above MobileNav) */}
      <div className="fixed inset-x-3 bottom-[72px] z-40 flex justify-end md:inset-x-auto md:right-5 md:bottom-5 lg:hidden">
        <button
          type="button"
          onClick={() => {
            playSound('click')
            setMobileSlipOpen(true)
          }}
          className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#00e701]/70 bg-gradient-to-r from-[#0e4432] via-[#13654a] to-[#0e4432] px-4 py-3 text-left shadow-[0_10px_30px_rgba(0,0,0,0.6),0_0_20px_rgba(0,231,1,0.22)] transition active:scale-[0.99] sm:w-auto sm:min-w-[270px]"
        >
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[#ffdf1a] text-[#0f231b]">
              <Ticket className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-black text-white">
                Bet Slip ({picks.length})
                {openTickets.length > 0 && (
                  <span className="ml-1.5 rounded-full bg-[#00e701] px-1.5 py-0.5 text-[10px] font-black text-[#041d08]">
                    {openTickets.length} Open
                  </span>
                )}
              </p>
              <p className="text-[10px] font-bold text-[#c7dfd4] tabular-nums">
                {picks.length >= 2 && effectiveMode === 'parlay'
                  ? `Parlay ${boostedParlayOdds.toFixed(2)}×${parlayBoostPct > 0 ? ` (+${parlayBoostPct}% Boost)` : ''}`
                  : picks.length === 1
                    ? `Potential ${formatCompactGc(potentialReturn)}`
                    : openTickets.length > 0
                      ? 'Tap for Live Early Cashout'
                      : 'Tap odds to add practice picks'}
              </p>
            </div>
          </div>
          <span className="rounded-lg bg-[#00e701] px-2.5 py-1 text-[11px] font-black text-[#041d08]">
            Open
          </span>
        </button>
      </div>

      {/* Mobile < 1024px Slide-Up Bet Slip Sheet */}
      <AnimatePresence>
        {mobileSlipOpen && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center lg:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Practice bet slip drawer"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setMobileSlipOpen(false)}
              className="absolute inset-0 bg-black/70 backdrop-blur-xs"
            />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              className="relative z-10 max-h-[86dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[#0b1813] p-2 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
            >
              <div className="mx-auto mb-2 h-1.5 w-12 rounded-full bg-white/20" />
              <BetSlipPanel
                {...slipPanelProps}
                onCloseMobile={() => setMobileSlipOpen(false)}
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </main>
  )
}
