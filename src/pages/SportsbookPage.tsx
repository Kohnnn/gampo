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
  Columns2,
  Copy,
  Crosshair,
  Crown,
  FastForward,
  Flame,
  Gamepad2,
  History,
  Layers,
  LineChart,
  Radio,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Swords,
  Target,
  Ticket,
  Trash2,
  TrendingDown,
  TrendingUp,
  Trophy,
  Users,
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
type MarketGroupKey = 'primary' | 'handicap' | 'totals' | 'props' | 'sgp'
type SlipMode = 'singles' | 'parlay'
type SlipTab = 'slip' | 'open' | 'history'
type OddsDrift = 'up' | 'down' | 'flat'
type TrackerSubTab = 'radar' | 'odds' | 'boxscore'

interface SgpLegSummary {
  id: string
  category: string
  label: string
  odds: number
}

interface MarketOption {
  id: string
  label: string
  shortLabel?: string
  odds: number
  group: MarketGroupKey
  groupTitle: string
  sgpLegs?: SgpLegSummary[]
  sgpCorrelationLabel?: string
}

interface OddsHistoryPoint {
  bucket: number
  label: string
  home: number
  draw?: number
  away: number
}

interface PlayerRosterEntry {
  id: string
  name: string
  role: string
  number: string
  formStat: string
}

interface BetBuilderProp {
  id: string
  category: string
  label: string
  subLabel: string
  odds: number
  side: 'home' | 'away' | 'neutral'
  exclusiveGroup?: string
  badge?: string
}

interface HotParlayLegRef {
  fixtureId: string
  group: 'primary' | 'handicap' | 'totals' | 'props'
  optionId: string
}

interface HotParlayPreset {
  id: string
  title: string
  subtitle: string
  tag: string
  copiers: string
  insuranceReady?: boolean
  legs: readonly HotParlayLegRef[]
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
  oddsHistory: OddsHistoryPoint[]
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
  sgpLegs?: SgpLegSummary[]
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
  insured: boolean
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
  outcome: 'won' | 'lost' | 'cashed-out' | 'insured-refund'
  insured?: boolean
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

function buildInitialOddsHistory(fixture: BaseFixture, anchor: number): OddsHistoryPoint[] {
  const homeBase = fixture.primaryOptions.find((o) => o.id === 'home')?.odds ?? fixture.primaryOptions[0]?.odds ?? 2.0
  const drawBase = fixture.primaryOptions.find((o) => o.id === 'draw')?.odds
  const awayBase =
    fixture.primaryOptions.find((o) => o.id === 'away')?.odds
    ?? fixture.primaryOptions[fixture.primaryOptions.length - 1]?.odds
    ?? 2.0

  // Deterministic 20-bucket path converging cleanly onto the current live quote at bucket 19
  const pts: OddsHistoryPoint[] = []
  let hWalk = 0
  let dWalk = 0
  let aWalk = 0
  const rawSteps: { h: number; d: number; a: number }[] = []
  for (let i = 0; i < 20; i += 1) {
    const stepSeed = `${fixture.id}:${anchor}:hist:${i}`
    hWalk += (hashFloat(`${stepSeed}:h`) - 0.5) * 0.14
    dWalk += (hashFloat(`${stepSeed}:d`) - 0.5) * 0.18
    aWalk += (hashFloat(`${stepSeed}:a`) - 0.5) * 0.14
    rawSteps.push({ h: hWalk, d: dWalk, a: aWalk })
  }
  const endStep = rawSteps[rawSteps.length - 1]
  for (let i = 0; i < 20; i += 1) {
    const weight = (19 - i) / 19
    const relH = (rawSteps[i].h - endStep.h) * (0.45 + weight * 0.55)
    const relD = (rawSteps[i].d - endStep.d) * (0.45 + weight * 0.55)
    const relA = (rawSteps[i].a - endStep.a) * (0.45 + weight * 0.55)
    const h = i === 19 ? homeBase : round2(clamp(homeBase + relH, Math.max(1.08, homeBase * 0.72), homeBase * 1.42))
    const a = i === 19 ? awayBase : round2(clamp(awayBase + relA, Math.max(1.08, awayBase * 0.72), awayBase * 1.42))
    const d =
      drawBase !== undefined
        ? i === 19
          ? drawBase
          : round2(clamp(drawBase + relD, Math.max(1.4, drawBase * 0.78), drawBase * 1.38))
        : undefined
    pts.push({
      bucket: i - 19,
      label: i === 19 ? 'NOW' : `-${19 - i}t`,
      home: h,
      draw: d,
      away: a,
    })
  }
  return pts
}

function appendOddsHistoryPoint(
  fixture: BaseFixture,
  prevHistory: OddsHistoryPoint[],
  oddsMap: Record<string, OddsQuote>,
  tick: number,
  clockDisplay: string,
): OddsHistoryPoint[] {
  const homeOpt = fixture.primaryOptions.find((o) => o.id === 'home') ?? fixture.primaryOptions[0]
  const drawOpt = fixture.primaryOptions.find((o) => o.id === 'draw')
  const awayOpt = fixture.primaryOptions.find((o) => o.id === 'away') ?? fixture.primaryOptions[fixture.primaryOptions.length - 1]
  const homeOdds = homeOpt ? (oddsMap[selectionKeyFor(fixture.id, homeOpt)]?.odds ?? homeOpt.odds) : 2.0
  const drawOdds = drawOpt ? (oddsMap[selectionKeyFor(fixture.id, drawOpt)]?.odds ?? drawOpt.odds) : undefined
  const awayOdds = awayOpt ? (oddsMap[selectionKeyFor(fixture.id, awayOpt)]?.odds ?? awayOpt.odds) : 2.0

  const nextPoint: OddsHistoryPoint = {
    bucket: tick,
    label: clockDisplay.split(' ')[0] || 'NOW',
    home: homeOdds,
    draw: drawOdds,
    away: awayOdds,
  }
  return [...prevHistory.slice(-19), nextPoint]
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
    oddsHistory: buildInitialOddsHistory(fixture, anchor),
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
    return {
      ...prev,
      oddsMap,
      oddsHistory: appendOddsHistoryPoint(fixture, prev.oddsHistory, oddsMap, tick, prev.clockDisplay),
    }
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

  const nextClockDisplay = formatLiveClock(fixture, clockMinute, clockSec, period)
  return {
    fixtureId: fixture.id,
    clockMinute,
    clockSec,
    period,
    clockDisplay: nextClockDisplay,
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
    oddsHistory: appendOddsHistoryPoint(fixture, prev.oddsHistory, oddsMap, tick, nextClockDisplay),
  }
}

// ============================================================================
// Pro Arena 2.0 Engines: Deterministic Rosters, Bet Builder Props, Box Score,
// H2H, Esports Tactical Kill Feed, Hot Practice Slips & Insurance Evaluator
// ============================================================================

const BET_BUILDER_SPORTS: ReadonlySet<SportKey> = new Set([
  'Soccer',
  'Basketball',
  'Esports',
  'Tennis',
])

const INSURANCE_BOOST_TRADEOFF_PCT = 10

const TEAM_ROSTERS: Record<string, readonly Omit<PlayerRosterEntry, 'id'>[]> = {
  // Soccer Teams
  'Aurora Foxes': [
    { name: 'M. Lindholm', role: 'ST', number: '9', formStat: '6G in 5 · 0.72 xG/90' },
    { name: 'K. Solberg', role: 'RW', number: '11', formStat: '3G 4A · 2.8 SOT/90' },
    { name: 'D. Alvarez', role: 'CAM', number: '10', formStat: '5A in 6 · 3.4 KP/90' },
    { name: 'T. Okafor', role: 'CM', number: '8', formStat: '89% Pass · 2.9 Tkl/90' },
    { name: 'R. Bergstrom', role: 'CB', number: '4', formStat: '4 Cards · 4.1 Clear/90' },
    { name: 'J. Mendes', role: 'LB', number: '3', formStat: '3 Cards · 2.2 Int/90' },
  ],
  'Cobalt Owls': [
    { name: 'L. Moreau', role: 'ST', number: '9', formStat: '5G in 5 · 0.64 xG/90' },
    { name: 'E. Kovacs', role: 'LW', number: '7', formStat: '4G 2A · 2.4 SOT/90' },
    { name: 'S. Nakamura', role: 'CAM', number: '10', formStat: '4A in 5 · 3.1 KP/90' },
    { name: 'P. Gallagher', role: 'CM', number: '6', formStat: '3.2 Tkl/90 · 3 Cards' },
    { name: 'M. Rossi', role: 'CB', number: '5', formStat: '5 Cards · 84% Aerial' },
    { name: 'A. Petrov', role: 'RB', number: '2', formStat: '2A · 2.7 Tkl/90' },
  ],
  'Emerald Rovers': [
    { name: 'C. Sterling-V', role: 'ST', number: '9', formStat: '7G in 5 · 0.79 xG/90' },
    { name: 'N. Diallo', role: 'RW', number: '14', formStat: '4G 3A · 2.6 SOT/90' },
    { name: 'B. Ferreira', role: 'CAM', number: '8', formStat: '6A in 6 · 3.8 KP/90' },
    { name: 'H. Larsen', role: 'CM', number: '6', formStat: '91% Pass · 2.5 Tkl/90' },
    { name: 'V. Koster', role: 'CB', number: '4', formStat: '4 Cards · 4.6 Clear/90' },
    { name: 'D. Callaghan', role: 'LB', number: '23', formStat: '3 Cards · 2.4 Int/90' },
  ],
  'Harbor City': [
    { name: 'R. Castellanos', role: 'ST', number: '19', formStat: '4G in 5 · 0.56 xG/90' },
    { name: 'J. Mensah', role: 'LW', number: '11', formStat: '3G 2A · 2.2 SOT/90' },
    { name: 'O. Bellini', role: 'CAM', number: '10', formStat: '4A in 6 · 2.9 KP/90' },
    { name: 'L. Brandt-K', role: 'CM', number: '8', formStat: '3.1 Tkl/90 · 3 Cards' },
    { name: 'K. Tanaka', role: 'CB', number: '5', formStat: '5 Cards · 4.2 Clear/90' },
    { name: 'F. Duarte', role: 'RB', number: '2', formStat: '2 Cards · 2.6 Tkl/90' },
  ],
  'Saigon Strikers': [
    { name: 'N. Quang Vinh', role: 'CAM', number: '19', formStat: '5G 4A · 3.2 KP/90' },
    { name: 'T. Minh Quan', role: 'ST', number: '22', formStat: '6G in 5 · 0.68 xG/90' },
    { name: 'P. Hoang Nam', role: 'LW', number: '20', formStat: '3G 3A · 2.3 SOT/90' },
    { name: 'D. Tuan Anh', role: 'CM', number: '8', formStat: '88% Pass · 2.8 Tkl/90' },
    { name: 'Q. Thanh Hai', role: 'CB', number: '3', formStat: '4 Cards · 4.4 Clear/90' },
    { name: 'V. Minh Thanh', role: 'RB', number: '17', formStat: '3 Cards · 2.5 Int/90' },
  ],
  'Hanoi United': [
    { name: 'N. Quoc Viet', role: 'ST', number: '10', formStat: '5G in 5 · 0.62 xG/90' },
    { name: 'P. Gia Bao', role: 'RW', number: '9', formStat: '4G 2A · 2.5 SOT/90' },
    { name: 'H. Duc Long', role: 'CM', number: '7', formStat: '4A in 5 · 2.9 KP/90' },
    { name: 'D. Hoang Duc', role: 'CM', number: '14', formStat: '3.0 Tkl/90 · 3 Cards' },
    { name: 'B. Viet Anh', role: 'CB', number: '4', formStat: '5 Cards · 86% Aerial' },
    { name: 'N. Thanh Binh', role: 'LB', number: '16', formStat: '3 Cards · 2.1 Int/90' },
  ],
  'Apex Athletic': [
    { name: 'A. Montoya', role: 'ST', number: '9', formStat: '5G in 5 · 0.66 xG/90' },
    { name: 'R. Ordonez', role: 'RW', number: '7', formStat: '3G 4A · 2.5 SOT/90' },
    { name: 'I. Salgado', role: 'CAM', number: '10', formStat: '5A in 6 · 3.3 KP/90' },
    { name: 'M. Herrera', role: 'CM', number: '8', formStat: '3.1 Tkl/90 · 4 Cards' },
    { name: 'P. Delgado', role: 'CB', number: '4', formStat: '4 Cards · 4.0 Clear/90' },
    { name: 'C. Romero-G', role: 'LB', number: '12', formStat: '3 Cards · 2.4 Int/90' },
  ],
  'Velvet Sporting': [
    { name: 'V. Sorensen', role: 'ST', number: '9', formStat: '6G in 5 · 0.71 xG/90' },
    { name: 'P. Azevedo', role: 'LW', number: '8', formStat: '4G 3A · 2.7 SOT/90' },
    { name: 'F. Cardoso', role: 'RW', number: '17', formStat: '4A in 5 · 3.0 KP/90' },
    { name: 'M. Lindner', role: 'CM', number: '42', formStat: '3.4 Tkl/90 · 4 Cards' },
    { name: 'G. Teixeira', role: 'CB', number: '25', formStat: '4 Cards · 4.3 Clear/90' },
    { name: 'N. Costa', role: 'LB', number: '11', formStat: '2 Cards · 2.5 Int/90' },
  ],
  'Crown Wanderers': [
    { name: 'O. Bennett', role: 'ST', number: '11', formStat: '6G in 5 · 0.70 xG/90' },
    { name: 'B. Osei-Tutu', role: 'RW', number: '7', formStat: '4G 4A · 2.8 SOT/90' },
    { name: 'J. Vance-M', role: 'CAM', number: '10', formStat: '5A in 5 · 3.5 KP/90' },
    { name: 'D. Whitaker', role: 'CM', number: '41', formStat: '3.3 Tkl/90 · 3 Cards' },
    { name: 'M. Gallagher', role: 'CB', number: '6', formStat: '4 Cards · 4.5 Clear/90' },
    { name: 'K. Halstead', role: 'RB', number: '2', formStat: '3 Cards · 2.3 Int/90' },
  ],
  'Bayside FC': [
    { name: 'J. Morales', role: 'ST', number: '19', formStat: '5G in 5 · 0.63 xG/90' },
    { name: 'L. Vargas', role: 'LW', number: '7', formStat: '3G 3A · 2.4 SOT/90' },
    { name: 'A. Mendoza', role: 'CM', number: '10', formStat: '4A in 5 · 3.0 KP/90' },
    { name: 'F. Rojas', role: 'CM', number: '8', formStat: '3.2 Tkl/90 · 3 Cards' },
    { name: 'C. Benitez', role: 'CB', number: '17', formStat: '5 Cards · 4.1 Clear/90' },
    { name: 'A. Benali', role: 'RB', number: '2', formStat: '2 Cards · 2.6 Tkl/90' },
  ],
  'Da Nang Dragons': [
    { name: 'H. Minh Tuan', role: 'ST', number: '9', formStat: '4G in 5 · 0.58 xG/90' },
    { name: 'N. Phi Hoang', role: 'LW', number: '21', formStat: '3G 3A · 2.3 SOT/90' },
    { name: 'P. Dinh Duy', role: 'RW', number: '18', formStat: '4A in 6 · 2.8 KP/90' },
    { name: 'D. Anh Tuan', role: 'CM', number: '6', formStat: '3.1 Tkl/90 · 4 Cards' },
    { name: 'L. Van Hung', role: 'CB', number: '5', formStat: '4 Cards · 4.0 Clear/90' },
    { name: 'M. Nhat Minh', role: 'RB', number: '14', formStat: '3 Cards · 2.2 Int/90' },
  ],
  'Haiphong Port': [
    { name: 'L. Kabasele', role: 'ST', number: '7', formStat: '5G in 5 · 0.64 xG/90' },
    { name: 'T. Viet Hung', role: 'CAM', number: '97', formStat: '4G 3A · 2.6 SOT/90' },
    { name: 'N. Hai Huy', role: 'CM', number: '14', formStat: '4A in 5 · 3.1 KP/90' },
    { name: 'B. Tien Dung', role: 'CB', number: '4', formStat: '4 Cards · 4.3 Clear/90' },
    { name: 'D. Van Toi', role: 'CB', number: '5', formStat: '5 Cards · 3.9 Clear/90' },
    { name: 'P. Trung Hieu', role: 'RB', number: '17', formStat: '3 Cards · 2.4 Int/90' },
  ],

  // Basketball Teams
  'Mint Meteors': [
    { name: 'J. Holloway', role: 'PG', number: '1', formStat: '26.4 PPG · 8.2 APG' },
    { name: 'D. Vance', role: 'SG', number: '13', formStat: '28.1 PPG · 4.1 3PM' },
    { name: 'K. Mercer-J', role: 'SF', number: '0', formStat: '22.8 PPG · 7.4 RPG' },
    { name: 'M. Brooks', role: 'PF', number: '5', formStat: '18.5 PPG · 9.6 RPG' },
    { name: 'A. Koval', role: 'C', number: '11', formStat: '16.2 PPG · 12.1 RPG' },
  ],
  'Solar Kites': [
    { name: 'T. Sterling', role: 'PG', number: '0', formStat: '23.7 PPG · 9.4 APG' },
    { name: 'R. Carter', role: 'SG', number: '5', formStat: '27.3 PPG · 3.8 3PM' },
    { name: 'E. Hayes', role: 'SF', number: '22', formStat: '21.4 PPG · 6.9 RPG' },
    { name: 'P. Osei', role: 'PF', number: '43', formStat: '19.1 PPG · 8.8 RPG' },
    { name: 'B. Callahan', role: 'C', number: '13', formStat: '15.8 PPG · 11.4 RPG' },
  ],
  'Neon Knights': [
    { name: 'S. Vaughn', role: 'PG', number: '2', formStat: '29.2 PPG · 7.6 APG' },
    { name: 'D. Monroe', role: 'SG', number: '45', formStat: '25.9 PPG · 3.9 3PM' },
    { name: 'M. Thorne', role: 'SF', number: '25', formStat: '19.4 PPG · 6.2 RPG' },
    { name: 'E. Cole', role: 'PF', number: '4', formStat: '17.6 PPG · 9.9 RPG' },
    { name: 'J. Dawson', role: 'C', number: '31', formStat: '14.9 PPG · 11.8 RPG' },
  ],
  'Cinder Hawks': [
    { name: 'D. Reyes', role: 'PG', number: '5', formStat: '25.8 PPG · 7.8 APG' },
    { name: 'Z. Maddox', role: 'SG', number: '8', formStat: '24.6 PPG · 3.6 3PM' },
    { name: 'B. Griffin-K', role: 'SF', number: '14', formStat: '21.0 PPG · 6.8 RPG' },
    { name: 'L. Korhonen', role: 'PF', number: '23', formStat: '22.4 PPG · 9.2 RPG' },
    { name: 'M. Ellis', role: 'C', number: '33', formStat: '16.1 PPG · 10.5 RPG' },
  ],
  'Iron Grizzlies': [
    { name: 'J. Cross', role: 'PG', number: '12', formStat: '27.6 PPG · 8.9 APG' },
    { name: 'D. Pierce', role: 'SG', number: '22', formStat: '23.4 PPG · 4.2 3PM' },
    { name: 'F. Becker', role: 'SF', number: '24', formStat: '20.2 PPG · 6.5 RPG' },
    { name: 'J. Grant-V', role: 'PF', number: '13', formStat: '19.8 PPG · 8.7 RPG' },
    { name: 'R. Novak', role: 'C', number: '27', formStat: '13.4 PPG · 12.6 RPG' },
  ],
  'Coastline Stars': [
    { name: 'L. Dragic', role: 'PG', number: '77', formStat: '30.1 PPG · 9.1 APG' },
    { name: 'K. Mercer-C', role: 'SG', number: '11', formStat: '25.2 PPG · 3.7 3PM' },
    { name: 'K. Vance', role: 'SF', number: '2', formStat: '23.0 PPG · 7.1 RPG' },
    { name: 'A. Brooks', role: 'PF', number: '3', formStat: '24.5 PPG · 11.2 RPG' },
    { name: 'N. Petrovic', role: 'C', number: '15', formStat: '26.2 PPG · 12.4 RPG' },
  ],

  // Esports Squads
  'Ruby Rooks': [
    { name: 'Vexx', role: 'AWP', number: '1', formStat: '1.29 Rating · 22.8 K/M' },
    { name: 'Kairo', role: 'Entry', number: '2', formStat: '1.19 Rating · 88 ADR' },
    { name: 'N0va', role: 'Rifler', number: '3', formStat: '1.15 Rating · 64% HS' },
    { name: 'Syrinx', role: 'IGL', number: '4', formStat: '1.04 Rating · 74% KAST' },
    { name: 'Talen', role: 'Support', number: '5', formStat: '1.08 Rating · 0.34 Clutch' },
  ],
  'Violet Vectors': [
    { name: 'Zeph', role: 'AWP', number: '1', formStat: '1.24 Rating · 21.6 K/M' },
    { name: 'Riku', role: 'Entry', number: '2', formStat: '1.17 Rating · 85 ADR' },
    { name: 'M0rph', role: 'Rifler', number: '3', formStat: '1.14 Rating · 61% HS' },
    { name: 'Cinder', role: 'IGL', number: '4', formStat: '1.02 Rating · 72% KAST' },
    { name: 'Kestrel', role: 'Support', number: '5', formStat: '1.07 Rating · 0.31 Clutch' },
  ],
  'Obsidian Five': [
    { name: 'Kuro', role: 'Mid', number: '1', formStat: '5.8 KDA · 9.6 CS/m' },
    { name: 'Hana', role: 'ADC', number: '2', formStat: '6.2 KDA · 31% DMG' },
    { name: 'Drax', role: 'Jungle', number: '3', formStat: '4.9 KDA · 78% KP' },
    { name: 'Vorn', role: 'Top', number: '4', formStat: '4.1 KDA · 62% Lane' },
    { name: 'Lumi', role: 'Support', number: '5', formStat: '5.4 KDA · 2.4 Vis/m' },
  ],
  'Celestial Drift': [
    { name: 'Sora', role: 'Mid', number: '1', formStat: '5.5 KDA · 9.4 CS/m' },
    { name: 'Lyra', role: 'ADC', number: '2', formStat: '5.9 KDA · 30% DMG' },
    { name: 'Kael', role: 'Jungle', number: '3', formStat: '4.7 KDA · 75% KP' },
    { name: 'Vega', role: 'Top', number: '4', formStat: '3.9 KDA · 59% Lane' },
    { name: 'Yuki', role: 'Support', number: '5', formStat: '5.1 KDA · 2.3 Vis/m' },
  ],
  'Prism Pulse': [
    { name: 'Aether', role: 'Duelist', number: '1', formStat: '254 ACS · 22.1 K/M' },
    { name: 'Flux', role: 'Initiator', number: '2', formStat: '218 ACS · 79% KAST' },
    { name: 'Nyx', role: 'Controller', number: '3', formStat: '204 ACS · 0.36 Clutch' },
    { name: 'Sable', role: 'Sentinel', number: '4', formStat: '211 ACS · 1.21 KD' },
    { name: 'Vexel', role: 'Flex', number: '5', formStat: '209 ACS · 8.4 Ast/M' },
  ],
  'Shadow Guild': [
    { name: 'Krypt', role: 'Duelist', number: '1', formStat: '248 ACS · 21.4 K/M' },
    { name: 'RazeX', role: 'Initiator', number: '2', formStat: '214 ACS · 76% KAST' },
    { name: 'Omenz', role: 'Controller', number: '3', formStat: '201 ACS · 0.32 Clutch' },
    { name: 'CypherK', role: 'Sentinel', number: '4', formStat: '208 ACS · 1.18 KD' },
    { name: 'Echo', role: 'Flex', number: '5', formStat: '203 ACS · 8.1 Ast/M' },
  ],
  'Titan Protocol': [
    { name: 'Kronos', role: 'AWP', number: '1', formStat: '1.27 Rating · 22.4 K/M' },
    { name: 'B1aze', role: 'Entry', number: '2', formStat: '1.18 Rating · 86 ADR' },
    { name: 'Draco', role: 'Rifler', number: '3', formStat: '1.13 Rating · 62% HS' },
    { name: 'Aegis', role: 'IGL', number: '4', formStat: '1.05 Rating · 75% KAST' },
    { name: 'Volt', role: 'Support', number: '5', formStat: '1.09 Rating · 0.33 Clutch' },
  ],
  'Astral Forge': [
    { name: 'Solis', role: 'AWP', number: '1', formStat: '1.22 Rating · 21.2 K/M' },
    { name: 'Pyro', role: 'Entry', number: '2', formStat: '1.16 Rating · 84 ADR' },
    { name: 'Vexar', role: 'Rifler', number: '3', formStat: '1.12 Rating · 59% HS' },
    { name: 'Orion', role: 'IGL', number: '4', formStat: '1.03 Rating · 73% KAST' },
    { name: 'Pulsar', role: 'Support', number: '5', formStat: '1.06 Rating · 0.29 Clutch' },
  ],
}

function getTeamRoster(team: TeamMeta, sport: SportKey): PlayerRosterEntry[] {
  const preset = TEAM_ROSTERS[team.name]
  if (preset) {
    return preset.map((p, idx) => ({ ...p, id: `${team.short.toLowerCase()}-${idx}` }))
  }
  if (sport === 'Tennis') {
    return [
      { id: `${team.short.toLowerCase()}-0`, name: team.name, role: 'Singles', number: '1', formStat: '11.4 Aces/M · 72% 1st Srv' },
    ]
  }
  return Array.from({ length: 5 }, (_, idx) => ({
    id: `${team.short.toLowerCase()}-${idx}`,
    name: `${team.short} Player ${idx + 1}`,
    role: idx === 0 ? 'CPT' : `P${idx + 1}`,
    number: String(idx + 7),
    formStat: 'Pro Starter',
  }))
}

function buildBetBuilderProps(fixture: BaseFixture, live: LiveFixtureState): BetBuilderProp[] {
  const homeRoster = getTeamRoster(fixture.home, fixture.sport)
  const awayRoster = getTeamRoster(fixture.away, fixture.sport)
  const seed = `${fixture.id}:bb`
  const homeLiveOdds = live.oddsMap[selectionKeyFor(fixture.id, fixture.primaryOptions[0])]?.odds ?? fixture.primaryOptions[0]?.odds ?? 2.0
  const awayOpt = fixture.primaryOptions[fixture.primaryOptions.length - 1]
  const awayLiveOdds = awayOpt ? (live.oddsMap[selectionKeyFor(fixture.id, awayOpt)]?.odds ?? awayOpt.odds) : 2.0
  const homeBias = clamp(awayLiveOdds / Math.max(1.1, homeLiveOdds), 0.72, 1.38)
  const awayBias = clamp(homeLiveOdds / Math.max(1.1, awayLiveOdds), 0.72, 1.38)

  if (fixture.sport === 'Soccer') {
    const props: BetBuilderProp[] = []
    // Anytime Goalscorer (3 home + 3 away)
    for (let i = 0; i < 3; i += 1) {
      const hp = homeRoster[i]
      const ap = awayRoster[i]
      const hBase = 2.15 + i * 0.52 + hashFloat(`${seed}:hg:${i}`) * 0.38
      const aBase = 2.35 + i * 0.56 + hashFloat(`${seed}:ag:${i}`) * 0.38
      props.push({
        id: `soc-ag-h-${i}`,
        category: 'Anytime Goalscorer',
        label: `${hp.name} · Anytime Goalscorer`,
        subLabel: `${fixture.home.short} · ${hp.role} #${hp.number} · ${hp.formStat}`,
        odds: round2(clamp(hBase / Math.sqrt(homeBias), 1.65, 5.8)),
        side: 'home',
        badge: i === 0 ? 'Top Scorer' : undefined,
      })
      props.push({
        id: `soc-ag-a-${i}`,
        category: 'Anytime Goalscorer',
        label: `${ap.name} · Anytime Goalscorer`,
        subLabel: `${fixture.away.short} · ${ap.role} #${ap.number} · ${ap.formStat}`,
        odds: round2(clamp(aBase / Math.sqrt(awayBias), 1.75, 6.4)),
        side: 'away',
        badge: i === 0 ? 'Top Scorer' : undefined,
      })
    }
    // Player 2+ Shots on Target (2 home + 2 away)
    for (let i = 0; i < 2; i += 1) {
      const hp = homeRoster[i]
      const ap = awayRoster[i]
      props.push({
        id: `soc-sot-h-${i}`,
        category: 'Player 2+ Shots on Target',
        label: `${hp.name} · 2+ Shots on Target`,
        subLabel: `${fixture.home.short} · ${hp.role} · High Shot Volume`,
        odds: round2(clamp((1.92 + i * 0.44 + hashFloat(`${seed}:hsot:${i}`) * 0.3) / Math.pow(homeBias, 0.35), 1.48, 4.2)),
        side: 'home',
      })
      props.push({
        id: `soc-sot-a-${i}`,
        category: 'Player 2+ Shots on Target',
        label: `${ap.name} · 2+ Shots on Target`,
        subLabel: `${fixture.away.short} · ${ap.role} · High Shot Volume`,
        odds: round2(clamp((2.05 + i * 0.48 + hashFloat(`${seed}:asot:${i}`) * 0.3) / Math.pow(awayBias, 0.35), 1.54, 4.5)),
        side: 'away',
      })
    }
    // Assists (2 home + 2 away)
    for (let i = 1; i < 3; i += 1) {
      const hp = homeRoster[i]
      const ap = awayRoster[i]
      props.push({
        id: `soc-ast-h-${i}`,
        category: 'Assists',
        label: `${hp.name} · 1+ Assist`,
        subLabel: `${fixture.home.short} · ${hp.role} · Primary Playmaker`,
        odds: round2(clamp((2.65 + (i - 1) * 0.45 + hashFloat(`${seed}:hast:${i}`) * 0.45) / Math.pow(homeBias, 0.3), 1.95, 5.4)),
        side: 'home',
      })
      props.push({
        id: `soc-ast-a-${i}`,
        category: 'Assists',
        label: `${ap.name} · 1+ Assist`,
        subLabel: `${fixture.away.short} · ${ap.role} · Primary Playmaker`,
        odds: round2(clamp((2.85 + (i - 1) * 0.45 + hashFloat(`${seed}:aast:${i}`) * 0.45) / Math.pow(awayBias, 0.3), 2.05, 5.9)),
        side: 'away',
      })
    }
    // Player Booked (2 home + 2 away defenders/midfielders)
    for (let i = 3; i < 5; i += 1) {
      const hp = homeRoster[i]
      const ap = awayRoster[i]
      props.push({
        id: `soc-bk-h-${i}`,
        category: 'Player Booked',
        label: `${hp.name} · To Be Booked`,
        subLabel: `${fixture.home.short} · ${hp.role} #${hp.number} · ${hp.formStat}`,
        odds: round2(clamp(2.55 + hashFloat(`${seed}:hbk:${i}`) * 1.15, 2.2, 4.6)),
        side: 'home',
      })
      props.push({
        id: `soc-bk-a-${i}`,
        category: 'Player Booked',
        label: `${ap.name} · To Be Booked`,
        subLabel: `${fixture.away.short} · ${ap.role} #${ap.number} · ${ap.formStat}`,
        odds: round2(clamp(2.45 + hashFloat(`${seed}:abk:${i}`) * 1.15, 2.1, 4.5)),
        side: 'away',
      })
    }
    return props
  }

  if (fixture.sport === 'Basketball') {
    const props: BetBuilderProp[] = []
    // Player 25+ Points
    for (let i = 0; i < 2; i += 1) {
      const hp = homeRoster[i]
      const ap = awayRoster[i]
      props.push({
        id: `bb-pts-h-${i}`,
        category: 'Player 25+ Points',
        label: `${hp.name} · 25+ Points`,
        subLabel: `${fixture.home.short} · ${hp.role} · ${hp.formStat}`,
        odds: round2(clamp(1.78 + i * 0.28 + hashFloat(`${seed}:hpts:${i}`) * 0.34, 1.52, 3.1)),
        side: 'home',
        badge: i === 0 ? 'Scoring Leader' : undefined,
      })
      props.push({
        id: `bb-pts-a-${i}`,
        category: 'Player 25+ Points',
        label: `${ap.name} · 25+ Points`,
        subLabel: `${fixture.away.short} · ${ap.role} · ${ap.formStat}`,
        odds: round2(clamp(1.86 + i * 0.3 + hashFloat(`${seed}:apts:${i}`) * 0.34, 1.56, 3.25)),
        side: 'away',
        badge: i === 0 ? 'Scoring Leader' : undefined,
      })
    }
    // Player 8+ Rebounds
    for (let i = 3; i < 5; i += 1) {
      const hp = homeRoster[i]
      const ap = awayRoster[i]
      props.push({
        id: `bb-reb-h-${i}`,
        category: 'Player 8+ Rebounds',
        label: `${hp.name} · 8+ Rebounds`,
        subLabel: `${fixture.home.short} · ${hp.role} · ${hp.formStat}`,
        odds: round2(clamp(1.62 + (4 - i) * 0.36 + hashFloat(`${seed}:hreb:${i}`) * 0.26, 1.38, 2.85)),
        side: 'home',
      })
      props.push({
        id: `bb-reb-a-${i}`,
        category: 'Player 8+ Rebounds',
        label: `${ap.name} · 8+ Rebounds`,
        subLabel: `${fixture.away.short} · ${ap.role} · ${ap.formStat}`,
        odds: round2(clamp(1.68 + (4 - i) * 0.36 + hashFloat(`${seed}:areb:${i}`) * 0.26, 1.42, 2.95)),
        side: 'away',
      })
    }
    // Player 6+ Assists
    for (let i = 0; i < 2; i += 1) {
      const hp = homeRoster[i]
      const ap = awayRoster[i]
      props.push({
        id: `bb-ast-h-${i}`,
        category: 'Player 6+ Assists',
        label: `${hp.name} · 6+ Assists`,
        subLabel: `${fixture.home.short} · ${hp.role} · Floor General`,
        odds: round2(clamp(1.58 + i * 0.58 + hashFloat(`${seed}:hba:${i}`) * 0.3, 1.42, 3.15)),
        side: 'home',
      })
      props.push({
        id: `bb-ast-a-${i}`,
        category: 'Player 6+ Assists',
        label: `${ap.name} · 6+ Assists`,
        subLabel: `${fixture.away.short} · ${ap.role} · Floor General`,
        odds: round2(clamp(1.64 + i * 0.58 + hashFloat(`${seed}:aba:${i}`) * 0.3, 1.46, 3.25)),
        side: 'away',
      })
    }
    // 3+ Three-Pointers
    for (let i = 1; i < 3; i += 1) {
      const hp = homeRoster[i]
      const ap = awayRoster[i]
      props.push({
        id: `bb-3pt-h-${i}`,
        category: '3+ Three-Pointers',
        label: `${hp.name} · 3+ Three-Pointers`,
        subLabel: `${fixture.home.short} · ${hp.role} · Perimeter Threat`,
        odds: round2(clamp(1.74 + (i - 1) * 0.42 + hashFloat(`${seed}:h3p:${i}`) * 0.32, 1.48, 3.1)),
        side: 'home',
      })
      props.push({
        id: `bb-3pt-a-${i}`,
        category: '3+ Three-Pointers',
        label: `${ap.name} · 3+ Three-Pointers`,
        subLabel: `${fixture.away.short} · ${ap.role} · Perimeter Threat`,
        odds: round2(clamp(1.8 + (i - 1) * 0.42 + hashFloat(`${seed}:a3p:${i}`) * 0.32, 1.52, 3.2)),
        side: 'away',
      })
    }
    return props
  }

  if (fixture.sport === 'Esports') {
    const props: BetBuilderProp[] = []
    // Star Fragger 20+ Kills
    for (let i = 0; i < 2; i += 1) {
      const hp = homeRoster[i]
      const ap = awayRoster[i]
      props.push({
        id: `esp-k20-h-${i}`,
        category: 'Star Fragger 20+ Kills',
        label: `${hp.name} · 20+ Kills`,
        subLabel: `${fixture.home.short} · ${hp.role} · ${hp.formStat}`,
        odds: round2(clamp(1.76 + i * 0.32 + hashFloat(`${seed}:hek:${i}`) * 0.28, 1.52, 2.95)),
        side: 'home',
        badge: i === 0 ? 'Star Fragger' : undefined,
      })
      props.push({
        id: `esp-k20-a-${i}`,
        category: 'Star Fragger 20+ Kills',
        label: `${ap.name} · 20+ Kills`,
        subLabel: `${fixture.away.short} · ${ap.role} · ${ap.formStat}`,
        odds: round2(clamp(1.84 + i * 0.34 + hashFloat(`${seed}:aek:${i}`) * 0.28, 1.58, 3.1)),
        side: 'away',
        badge: i === 0 ? 'Star Fragger' : undefined,
      })
    }
    // First Map Ace / Clutch
    props.push(
      {
        id: 'esp-ace-any',
        category: 'First Map Ace / Clutch',
        label: 'First Map Ace (5K Round) · Yes',
        subLabel: 'Either squad scores a clean 5-kill Ace on Map 1',
        odds: round2(3.4 + hashFloat(`${seed}:ace`) * 0.65),
        side: 'neutral',
        badge: 'High Voltage',
      },
      {
        id: 'esp-clutch-h',
        category: 'First Map Ace / Clutch',
        label: `${homeRoster[0].name} · 1v2+ Clutch Win`,
        subLabel: `${fixture.home.short} · ${homeRoster[0].role} · Clutch Specialist`,
        odds: round2(2.65 + hashFloat(`${seed}:clh`) * 0.55),
        side: 'home',
      },
      {
        id: 'esp-clutch-a',
        category: 'First Map Ace / Clutch',
        label: `${awayRoster[0].name} · 1v2+ Clutch Win`,
        subLabel: `${fixture.away.short} · ${awayRoster[0].role} · Clutch Specialist`,
        odds: round2(2.8 + hashFloat(`${seed}:cla`) * 0.55),
        side: 'away',
      },
      {
        id: 'esp-pistol-h',
        category: 'First Map Ace / Clutch',
        label: `${fixture.home.name} · Win Both Pistol Rounds`,
        subLabel: 'Map opening & side-swap pistol double sweep',
        odds: round2(3.15 + hashFloat(`${seed}:pis`) * 0.45),
        side: 'home',
      },
    )
    // Total Rounds > 21.5
    props.push(
      {
        id: 'esp-rnd-o215',
        category: 'Total Rounds > 21.5',
        label: 'Total Rounds > 21.5',
        subLabel: 'Competitive regulation map — at least 22 rounds played',
        odds: 1.72,
        side: 'neutral',
        exclusiveGroup: 'esp-rounds',
        badge: 'Popular',
      },
      {
        id: 'esp-rnd-o245',
        category: 'Total Rounds > 21.5',
        label: 'Total Rounds > 24.5',
        subLabel: 'Close tactical battle deep into regulation',
        odds: 2.38,
        side: 'neutral',
        exclusiveGroup: 'esp-rounds',
      },
      {
        id: 'esp-rnd-ot',
        category: 'Total Rounds > 21.5',
        label: 'Map Goes to Overtime · Yes',
        subLabel: 'Regulation tied — sudden-death overtime rounds',
        odds: 4.85,
        side: 'neutral',
      },
      {
        id: 'esp-rnd-u215',
        category: 'Total Rounds > 21.5',
        label: 'Total Rounds < 21.5',
        subLabel: 'Dominant stomp map under 22 rounds',
        odds: 2.08,
        side: 'neutral',
        exclusiveGroup: 'esp-rounds',
      },
    )
    return props
  }

  // Tennis
  const hName = fixture.home.name
  const aName = fixture.away.name
  return [
    {
      id: 'ten-ace-h10',
      category: 'Player 10+ Aces',
      label: `${hName} · 10+ Aces`,
      subLabel: `${fixture.home.short} · Big 1st Serve Velocity`,
      odds: round2(1.88 + hashFloat(`${seed}:th10`) * 0.36),
      side: 'home',
      badge: 'Serve Cannon',
    },
    {
      id: 'ten-ace-a10',
      category: 'Player 10+ Aces',
      label: `${aName} · 10+ Aces`,
      subLabel: `${fixture.away.short} · Aggressive Placement`,
      odds: round2(2.02 + hashFloat(`${seed}:ta10`) * 0.38),
      side: 'away',
    },
    {
      id: 'ten-ace-h14',
      category: 'Player 10+ Aces',
      label: `${hName} · 14+ Aces (Alt)`,
      subLabel: `${fixture.home.short} · Extended Match Ceiling`,
      odds: round2(3.15 + hashFloat(`${seed}:th14`) * 0.55),
      side: 'home',
    },
    {
      id: 'ten-ace-a14',
      category: 'Player 10+ Aces',
      label: `${aName} · 14+ Aces (Alt)`,
      subLabel: `${fixture.away.short} · Extended Match Ceiling`,
      odds: round2(3.45 + hashFloat(`${seed}:ta14`) * 0.55),
      side: 'away',
    },
    {
      id: 'ten-ss-h',
      category: 'Win in Straight Sets',
      label: `${hName} · Win in Straight Sets`,
      subLabel: 'Clean sweep without dropping a set',
      odds: round2(clamp(homeLiveOdds * 1.48, 1.72, 4.9)),
      side: 'home',
      exclusiveGroup: 'ten-sets',
    },
    {
      id: 'ten-ss-a',
      category: 'Win in Straight Sets',
      label: `${aName} · Win in Straight Sets`,
      subLabel: 'Clean sweep without dropping a set',
      odds: round2(clamp(awayLiveOdds * 1.52, 1.85, 5.4)),
      side: 'away',
      exclusiveGroup: 'ten-sets',
    },
    {
      id: 'ten-decider',
      category: 'Win in Straight Sets',
      label: 'Match Goes to Deciding Set',
      subLabel: 'Both players win at least one set',
      odds: 2.28,
      side: 'neutral',
      exclusiveGroup: 'ten-sets',
    },
    {
      id: 'ten-tb-yes',
      category: 'Tie-Break in Match',
      label: 'Tie-Break in Match · Yes',
      subLabel: 'At least one set reaches 6-6 tie-break',
      odds: 2.12,
      side: 'neutral',
      exclusiveGroup: 'ten-tb',
      badge: 'Popular',
    },
    {
      id: 'ten-tb-s1',
      category: 'Tie-Break in Match',
      label: 'Tie-Break in Set 1 · Yes',
      subLabel: 'Opening set goes to 6-6 tie-break',
      odds: 3.65,
      side: 'neutral',
    },
    {
      id: 'ten-tb-no',
      category: 'Tie-Break in Match',
      label: 'Tie-Break in Match · No',
      subLabel: 'All sets decided by service breaks',
      odds: 1.7,
      side: 'neutral',
      exclusiveGroup: 'ten-tb',
    },
  ]
}

function computeCorrelatedSgp(selectedProps: BetBuilderProp[]): {
  rawOdds: number
  correlatedOdds: number
  correlationFactor: number
  impliedProbPct: number
  correlationLabel: string
} {
  if (selectedProps.length === 0) {
    return {
      rawOdds: 1,
      correlatedOdds: 1,
      correlationFactor: 1,
      impliedProbPct: 0,
      correlationLabel: 'Select 2–6 Picks',
    }
  }
  const rawOdds = round2(selectedProps.reduce((acc, p) => acc * p.odds, 1))
  let homeCount = 0
  let awayCount = 0
  for (const p of selectedProps) {
    if (p.side === 'home') homeCount += 1
    else if (p.side === 'away') awayCount += 1
  }
  const sameSideExtras = Math.max(0, homeCount - 1) + Math.max(0, awayCount - 1)
  const contraBoostPairs = Math.min(homeCount, awayCount)
  const multiLegTrim = selectedProps.length >= 4 ? 0.96 : 1
  const correlationFactor = round2(
    clamp(
      Math.pow(0.92, sameSideExtras) * Math.pow(1.03, contraBoostPairs) * multiLegTrim,
      0.72,
      1.08,
    ),
  )
  const correlatedOdds = round2(clamp(rawOdds * correlationFactor, 1.25, 250))
  const impliedProbPct = round2(clamp(100 / correlatedOdds, 0.4, 88))
  const correlationLabel =
    correlationFactor < 0.95
      ? 'Positive Correlation Adj.'
      : correlationFactor > 1.01
        ? 'Contra-Boosted SGP'
        : 'Balanced SGP Pricing'
  return { rawOdds, correlatedOdds, correlationFactor, impliedProbPct, correlationLabel }
}

interface BoxScorePlayerRow {
  name: string
  role: string
  number: string
  statPrimary: string
  statSecondary: string
  rating: string
  highlight?: string
}

interface H2HMeeting {
  id: string
  dateLabel: string
  score: string
  winner: 'home' | 'away' | 'draw'
}

interface TacticalFeedEvent {
  id: string
  stamp: string
  actor: string
  actorSide: 'home' | 'away' | 'neutral'
  victim?: string
  victimSide?: 'home' | 'away'
  weaponOrAction: string
  badge?: string
  badgeTone?: 'emerald' | 'gold' | 'rose' | 'cyan'
}

function buildBoxScoreIntelligence(
  fixture: BaseFixture,
  live: LiveFixtureState,
  anchor: number,
  simTick: number,
): {
  homeRows: BoxScorePlayerRow[]
  awayRows: BoxScorePlayerRow[]
  columnHeaders: [string, string, string]
  h2h: H2HMeeting[]
  h2hSummary: { homeWins: number; draws: number; awayWins: number }
  feedTitle: string
  feedEvents: TacticalFeedEvent[]
} {
  const seed = `${fixture.id}:${anchor}:intel`
  const homeRoster = getTeamRoster(fixture.home, fixture.sport)
  const awayRoster = getTeamRoster(fixture.away, fixture.sport)

  let homeRows: BoxScorePlayerRow[] = []
  let awayRows: BoxScorePlayerRow[] = []
  let columnHeaders: [string, string, string] = ['STAT', 'IMPACT', 'RTG']

  if (fixture.sport === 'Soccer') {
    columnHeaders = ['G / A', 'SOT', 'RTG']
    const makeRows = (roster: PlayerRosterEntry[], teamScore: number, sideKey: string): BoxScorePlayerRow[] => {
      let remainingGoals = teamScore
      return roster.slice(0, 5).map((p, idx) => {
        const g = remainingGoals > 0 && (idx < 2 || hashFloat(`${seed}:${sideKey}:g:${idx}`) < 0.45)
          ? Math.min(remainingGoals, idx === 0 && remainingGoals > 1 ? 1 + (remainingGoals > 2 ? 1 : 0) : 1)
          : 0
        remainingGoals = Math.max(0, remainingGoals - g)
        const a = g === 0 && teamScore > 0 && hashFloat(`${seed}:${sideKey}:a:${idx}`) < 0.35 ? 1 : 0
        const sot = g + hashInt(`${seed}:${sideKey}:sot:${idx}`, 0, idx < 2 ? 2 : 1)
        const booked = idx >= 3 && hashFloat(`${seed}:${sideKey}:yc:${idx}`) < 0.36
        const rtg = round2(clamp(6.4 + g * 1.1 + a * 0.6 + sot * 0.18 + hashFloat(`${seed}:${sideKey}:r:${idx}`) * 0.8, 5.9, 9.6))
        return {
          name: p.name,
          role: p.role,
          number: p.number,
          statPrimary: `${g}G · ${a}A`,
          statSecondary: `${sot}`,
          rating: rtg.toFixed(1),
          highlight: g > 0 ? 'GOAL' : booked ? 'YC' : undefined,
        }
      })
    }
    homeRows = makeRows(homeRoster, live.scoreHome, 'h')
    awayRows = makeRows(awayRoster, live.scoreAway, 'a')
  } else if (fixture.sport === 'Basketball') {
    columnHeaders = ['PTS', 'REB/AST', 'EFF']
    const makeRows = (roster: PlayerRosterEntry[], teamScore: number, sideKey: string): BoxScorePlayerRow[] => {
      const weights = [0.27, 0.24, 0.18, 0.16, 0.15]
      return roster.slice(0, 5).map((p, idx) => {
        const pts = Math.max(4, Math.round(teamScore * weights[idx] + hashInt(`${seed}:${sideKey}:bp:${idx}`, -3, 3)))
        const reb = idx >= 3 ? hashInt(`${seed}:${sideKey}:br:${idx}`, 6, 12) : hashInt(`${seed}:${sideKey}:br:${idx}`, 2, 6)
        const ast = idx <= 1 ? hashInt(`${seed}:${sideKey}:ba:${idx}`, 4, 9) : hashInt(`${seed}:${sideKey}:ba:${idx}`, 1, 4)
        const eff = Math.round(pts + reb * 1.1 + ast * 1.2 - 4)
        return {
          name: p.name,
          role: p.role,
          number: p.number,
          statPrimary: `${pts}`,
          statSecondary: `${reb}R · ${ast}A`,
          rating: `+${eff}`,
          highlight: pts >= 22 ? 'HOT' : undefined,
        }
      })
    }
    homeRows = makeRows(homeRoster, live.scoreHome, 'h')
    awayRows = makeRows(awayRoster, live.scoreAway, 'a')
  } else if (fixture.sport === 'Esports') {
    const isLol = fixture.league.includes('LoL')
    columnHeaders = ['K / D / A', isLol ? 'CS/M' : 'ADR', 'RTG']
    const makeRows = (roster: PlayerRosterEntry[], teamScore: number, sideKey: string): BoxScorePlayerRow[] =>
      roster.slice(0, 5).map((p, idx) => {
        const kills = isLol
          ? hashInt(`${seed}:${sideKey}:ek:${idx}`, 1, Math.max(3, Math.round(teamScore * 0.45)))
          : Math.max(6, Math.round(teamScore * 1.35 + (4 - idx) * 2.1 + hashInt(`${seed}:${sideKey}:ek:${idx}`, -2, 3)))
        const deaths = isLol
          ? hashInt(`${seed}:${sideKey}:ed:${idx}`, 1, 5)
          : Math.max(5, Math.round(teamScore * 1.05 + hashInt(`${seed}:${sideKey}:ed:${idx}`, 0, 5)))
        const assists = hashInt(`${seed}:${sideKey}:ea:${idx}`, 3, isLol ? 11 : 8)
        const metric = isLol
          ? (6.8 + hashFloat(`${seed}:${sideKey}:cs:${idx}`) * 3.1).toFixed(1)
          : String(64 + (4 - idx) * 9 + hashInt(`${seed}:${sideKey}:adr:${idx}`, 0, 14))
        const rtg = round2(clamp(0.86 + (kills / Math.max(1, deaths)) * 0.34, 0.72, 1.62))
        return {
          name: p.name,
          role: p.role,
          number: p.number,
          statPrimary: `${kills}/${deaths}/${assists}`,
          statSecondary: metric,
          rating: rtg.toFixed(2),
          highlight: idx === 0 ? 'MVP' : undefined,
        }
      })
    homeRows = makeRows(homeRoster, live.scoreHome, 'h')
    awayRows = makeRows(awayRoster, live.scoreAway, 'a')
  } else if (fixture.sport === 'Tennis') {
    columnHeaders = ['ACES/DF', '1ST SRV', 'BP WON']
    homeRows = [
      {
        name: fixture.home.name,
        role: 'S1 6 · S2 4',
        number: '1',
        statPrimary: `${8 + hashInt(`${seed}:ha`, 0, 6)} / ${1 + hashInt(`${seed}:hdf`, 0, 2)}`,
        statSecondary: `${66 + hashInt(`${seed}:hs`, 0, 12)}%`,
        rating: `3/6`,
        highlight: live.scoreHome >= live.scoreAway ? 'LEAD' : undefined,
      },
    ]
    awayRows = [
      {
        name: fixture.away.name,
        role: 'S1 4 · S2 6',
        number: '2',
        statPrimary: `${7 + hashInt(`${seed}:aa`, 0, 6)} / ${1 + hashInt(`${seed}:adf`, 0, 3)}`,
        statSecondary: `${63 + hashInt(`${seed}:as`, 0, 12)}%`,
        rating: `2/5`,
        highlight: live.scoreAway > live.scoreHome ? 'LEAD' : undefined,
      },
    ]
  } else if (fixture.sport === 'MMA') {
    columnHeaders = ['HEAD/BODY', 'CTRL', 'TD']
    homeRows = [
      {
        name: fixture.home.name,
        role: 'Orthodox',
        number: 'R',
        statPrimary: `${Math.round(live.scoreHome * 0.62)} / ${Math.round(live.scoreHome * 0.24)}`,
        statSecondary: '02:44',
        rating: '2/3',
        highlight: live.scoreHome >= live.scoreAway ? 'UP' : undefined,
      },
    ]
    awayRows = [
      {
        name: fixture.away.name,
        role: 'Southpaw',
        number: 'B',
        statPrimary: `${Math.round(live.scoreAway * 0.58)} / ${Math.round(live.scoreAway * 0.26)}`,
        statSecondary: '01:52',
        rating: '1/2',
        highlight: live.scoreAway > live.scoreHome ? 'UP' : undefined,
      },
    ]
  } else {
    columnHeaders = ['SECTOR 1/2', 'TYRE', 'ERS']
    homeRows = [
      {
        name: fixture.home.name,
        role: `P${live.scoreHome}`,
        number: '#16',
        statPrimary: '27.4 / 38.1',
        statSecondary: 'MED (12L)',
        rating: '78%',
        highlight: live.scoreHome === 1 ? 'P1' : undefined,
      },
    ]
    awayRows = [
      {
        name: fixture.away.name,
        role: `P${live.scoreAway}`,
        number: '#55',
        statPrimary: '27.6 / 38.0',
        statSecondary: 'SOFT (9L)',
        rating: '84%',
        highlight: live.scoreAway === 1 ? 'P1' : 'DRS',
      },
    ]
  }

  // Deterministic H2H Last 5 Meetings
  const dateLabels = ['2 mos ago', '5 mos ago', 'Last Season', 'Cup QF', 'Prev Tour']
  let homeWins = 0
  let draws = 0
  let awayWins = 0
  const h2h: H2HMeeting[] = dateLabels.map((dateLabel, idx) => {
    const roll = hashFloat(`${seed}:h2h:${idx}`)
    const canDraw = fixture.sport === 'Soccer'
    const winner: 'home' | 'away' | 'draw' =
      roll < 0.44 ? 'home' : roll < (canDraw ? 0.66 : 0.44) ? 'draw' : 'away'
    if (winner === 'home') homeWins += 1
    else if (winner === 'draw') draws += 1
    else awayWins += 1

    let score = ''
    if (fixture.sport === 'Soccer') {
      const base = hashInt(`${seed}:h2hs:${idx}`, 0, 2)
      score = winner === 'draw' ? `${base + 1} - ${base + 1}` : winner === 'home' ? `${base + 2} - ${base}` : `${base} - ${base + 2}`
    } else if (fixture.sport === 'Basketball') {
      const lo = hashInt(`${seed}:h2hs:${idx}`, 98, 114)
      const margin = hashInt(`${seed}:h2hm:${idx}`, 3, 14)
      score = winner === 'home' ? `${lo + margin} - ${lo}` : `${lo} - ${lo + margin}`
    } else if (fixture.sport === 'Esports') {
      score = winner === 'home' ? (idx % 2 === 0 ? '2 - 1' : '2 - 0') : (idx % 2 === 0 ? '1 - 2' : '0 - 2')
    } else if (fixture.sport === 'Tennis') {
      score = winner === 'home' ? '2 - 1 Sets' : '1 - 2 Sets'
    } else if (fixture.sport === 'MMA') {
      score = winner === 'home' ? 'W · UD (R3)' : 'L · TKO (R2)'
    } else {
      score = winner === 'home' ? 'P1 vs P3' : 'P4 vs P2'
    }
    return { id: `${fixture.id}-h2h-${idx}`, dateLabel, score, winner }
  })

  // Feed: Esports gets Round-by-Round Tactical Kill Feed with Weapon & Clutch Badges!
  let feedTitle = 'Live Match Event Timeline'
  let feedEvents: TacticalFeedEvent[] = []

  if (fixture.sport === 'Esports') {
    const isLol = fixture.league.includes('LoL')
    feedTitle = isLol ? 'Live Rift Tactical Kill & Objective Feed' : 'Round-by-Round Tactical Kill Feed'
    const weapons = isLol
      ? ['Mid Pick', 'Dragon Smite', 'Baron Steal', 'Bot Dive', 'Flash Engage', 'Ace Teamfight']
      : ['AWP', 'AK-47', 'M4A1-S', 'Deagle', 'USP-S', 'Vandal']
    const clutchBadges: { label: string; tone: 'emerald' | 'gold' | 'rose' | 'cyan' }[] = [
      { label: 'HEADSHOT', tone: 'rose' },
      { label: '1v2 CLUTCH', tone: 'gold' },
      { label: 'ENTRY FRAG', tone: 'cyan' },
      { label: 'ACE 5K', tone: 'emerald' },
      { label: 'WALLBANG', tone: 'rose' },
      { label: 'SITE HOLD', tone: 'emerald' },
    ]
    const baseRound = Math.max(6, live.clockMinute)
    feedEvents = Array.from({ length: 6 }, (_, idx) => {
      const roundOffset = idx
      const evtSeed = `${fixture.id}:${anchor}:kf:${Math.floor(simTick / 2)}:${idx}`
      const killerIsHome = hashFloat(`${evtSeed}:side`) < live.possessionHome / 100
      const killer = (killerIsHome ? homeRoster : awayRoster)[hashInt(`${evtSeed}:k`, 0, 4)]
      const victim = (killerIsHome ? awayRoster : homeRoster)[hashInt(`${evtSeed}:v`, 0, 4)]
      const weapon = weapons[hashInt(`${evtSeed}:w`, 0, weapons.length - 1)]
      const badgePick = hashFloat(`${evtSeed}:b`) < 0.72
        ? clutchBadges[hashInt(`${evtSeed}:bi`, 0, clutchBadges.length - 1)]
        : undefined
      const stamp = isLol
        ? `${Math.max(1, live.clockMinute - idx)}:${String((14 + idx * 17) % 60).padStart(2, '0')}`
        : `R${Math.max(1, baseRound - roundOffset)}`
      return {
        id: `${fixture.id}-kf-${idx}`,
        stamp,
        actor: killer.name,
        actorSide: killerIsHome ? 'home' : 'away',
        victim: victim.name,
        victimSide: killerIsHome ? 'away' : 'home',
        weaponOrAction: weapon,
        badge: badgePick?.label,
        badgeTone: badgePick?.tone,
      }
    })
  } else {
    const sportEventsMap: Record<Exclude<SportKey, 'Esports'>, readonly { action: string; badge: string; tone: 'emerald' | 'gold' | 'rose' | 'cyan' }[]> = {
      Soccer: [
        { action: 'Driven shot on target parried wide', badge: 'SOT', tone: 'cyan' },
        { action: 'Through-ball carved open the box', badge: 'BIG CHANCE', tone: 'gold' },
        { action: 'Tactical foul stopping counter-attack', badge: 'YELLOW', tone: 'rose' },
        { action: 'Clinical finish into bottom corner', badge: 'GOAL', tone: 'emerald' },
      ],
      Basketball: [
        { action: 'Step-back perimeter three splashes in', badge: '+3 PTS', tone: 'emerald' },
        { action: 'Transition alley-oop finish at the rim', badge: '+2 PTS', tone: 'gold' },
        { action: 'Weak-side chase-down rejection', badge: 'BLOCK', tone: 'cyan' },
        { action: 'Pick-and-roll pocket pass dime', badge: 'ASSIST', tone: 'cyan' },
      ],
      Tennis: [
        { action: 'Unreturnable 212 km/h ace down the T', badge: 'ACE', tone: 'emerald' },
        { action: 'Inside-out forehand winner on break point', badge: 'WINNER', tone: 'gold' },
        { action: 'Deep return forces backhand error', badge: 'BREAK PT', tone: 'rose' },
        { action: 'Crisp serve-and-volley touch winner', badge: 'NET WIN', tone: 'cyan' },
      ],
      MMA: [
        { action: 'Clean 3-punch combo snaps head back', badge: 'SIG STRIKE', tone: 'rose' },
        { action: 'Double-leg entry secures top half-guard', badge: 'TAKEDOWN', tone: 'emerald' },
        { action: 'Heavy calf kick disrupts stance', badge: 'LEG KICK', tone: 'gold' },
        { action: 'Sharp counter check hook in exchange', badge: 'COUNTER', tone: 'cyan' },
      ],
      Motorsport: [
        { action: 'Purple Sector 2 split in clean air', badge: 'FASTEST', tone: 'emerald' },
        { action: 'DRS overtake into Turn 1 braking zone', badge: 'OVERTAKE', tone: 'gold' },
        { action: '2.1s rapid pit stop onto fresh Mediums', badge: 'PIT 2.1s', tone: 'cyan' },
        { action: 'Defended apex under heavy slipstream', badge: 'DEFENSE', tone: 'rose' },
      ],
    }
    const templates = sportEventsMap[fixture.sport]
    feedEvents = Array.from({ length: 5 }, (_, idx) => {
      const evtSeed = `${fixture.id}:${anchor}:ev:${Math.floor(simTick / 3)}:${idx}`
      const isHome = hashFloat(`${evtSeed}:side`) < live.possessionHome / 100
      const roster = isHome ? homeRoster : awayRoster
      const actor = roster[hashInt(`${evtSeed}:a`, 0, roster.length - 1)]?.name ?? (isHome ? fixture.home.name : fixture.away.name)
      const tpl = templates[hashInt(`${evtSeed}:t`, 0, templates.length - 1)]
      const stamp =
        fixture.sport === 'Soccer'
          ? `${Math.max(1, live.clockMinute - idx * 4)}'`
          : fixture.sport === 'Motorsport'
            ? `L${Math.max(1, live.clockMinute - idx * 2)}`
            : `T-${idx + 1}`
      return {
        id: `${fixture.id}-ev-${idx}`,
        stamp,
        actor,
        actorSide: isHome ? 'home' : 'away',
        weaponOrAction: tpl.action,
        badge: tpl.badge,
        badgeTone: tpl.tone,
      }
    })
  }

  return {
    homeRows,
    awayRows,
    columnHeaders,
    h2h,
    h2hSummary: { homeWins, draws, awayWins },
    feedTitle,
    feedEvents,
  }
}

const HOT_PARLAY_PRESETS: readonly HotParlayPreset[] = [
  {
    id: 'hot-soc-treble',
    title: 'Champions Goal Rush',
    subtitle: 'Live Soccer 3-Leg Treble',
    tag: 'TRENDING #1',
    copiers: '1.4K copied',
    legs: [
      { fixtureId: 'soc-live-1', group: 'primary', optionId: 'home' },
      { fixtureId: 'soc-live-2', group: 'totals', optionId: 'ou-o25' },
      { fixtureId: 'soc-live-3', group: 'primary', optionId: 'home' },
    ],
  },
  {
    id: 'hot-4sport-express',
    title: '4-Sport Arena Express',
    subtitle: 'Soccer · Hoops · CS2 · Tennis',
    tag: 'HOT MULTI',
    copiers: '965 copied',
    legs: [
      { fixtureId: 'soc-live-1', group: 'props', optionId: 'btts-y' },
      { fixtureId: 'bball-live-1', group: 'primary', optionId: 'home' },
      { fixtureId: 'esp-live-1', group: 'primary', optionId: 'home' },
      { fixtureId: 'ten-live-1', group: 'primary', optionId: 'home' },
    ],
  },
  {
    id: 'hot-5leg-shield',
    title: '5-Leg Insured Power Slip',
    subtitle: 'Unlocks +25% Boost & Bet Insurance',
    tag: 'INSURANCE READY',
    copiers: '1.2K copied',
    insuranceReady: true,
    legs: [
      { fixtureId: 'soc-live-2', group: 'primary', optionId: 'home' },
      { fixtureId: 'bball-live-1', group: 'totals', optionId: 'tot-o1' },
      { fixtureId: 'esp-live-2', group: 'primary', optionId: 'home' },
      { fixtureId: 'mma-live-1', group: 'primary', optionId: 'home' },
      { fixtureId: 'moto-live-1', group: 'primary', optionId: 'home' },
    ],
  },
  {
    id: 'hot-prime-5leg',
    title: 'Prime Night 5-Leg Value',
    subtitle: 'Starting Soon + Featured Favorites',
    tag: 'SHARP PICKS',
    copiers: '640 copied',
    insuranceReady: true,
    legs: [
      { fixtureId: 'soc-soon-1', group: 'primary', optionId: 'home' },
      { fixtureId: 'bball-soon-1', group: 'primary', optionId: 'home' },
      { fixtureId: 'esp-soon-1', group: 'primary', optionId: 'home' },
      { fixtureId: 'ten-soon-1', group: 'primary', optionId: 'home' },
      { fixtureId: 'soc-up-1', group: 'primary', optionId: 'home' },
    ],
  },
]

function evaluateParlayLegsWithNextFloat(
  legOddsList: readonly number[],
  scopePrefix: string,
): { hits: number; misses: number; total: number } {
  let hits = 0
  let misses = 0
  for (let i = 0; i < legOddsList.length; i += 1) {
    const odds = Math.max(1.06, legOddsList[i])
    const winProb = clamp(0.96 / odds, 0.05, 0.92)
    if (nextFloat(`${scopePrefix}:leg:${i}`) < winProb) {
      hits += 1
    } else {
      misses += 1
    }
  }
  return { hits, misses, total: legOddsList.length }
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
  svgIdSuffix = 'main',
}: {
  fixture: BaseFixture
  live: LiveFixtureState
  svgIdSuffix?: string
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
  const uid = `${svgIdSuffix}-${fixture.id}`

  return (
    <div className="relative overflow-hidden rounded-xl border border-[#00e701]/20 bg-[#071611] shadow-inner">
      <svg
        viewBox="0 0 420 190"
        className="block h-auto w-full"
        role="img"
        aria-label={`${fixture.sport} live momentum radar for ${fixture.home.name} versus ${fixture.away.name}`}
      >
        <defs>
          <linearGradient id={`turf-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0d2e20" />
            <stop offset="50%" stopColor="#0a2419" />
            <stop offset="100%" stopColor="#071911" />
          </linearGradient>
          <linearGradient id={`wave-${uid}`} x1={live.attackingSide === 'away' ? '1' : '0'} y1="0" x2={live.attackingSide === 'away' ? '0' : '1'} y2="0">
            <stop offset="0%" stopColor={attackColor} stopOpacity="0.02" />
            <stop offset="70%" stopColor={attackColor} stopOpacity="0.24" />
            <stop offset="100%" stopColor={attackColor} stopOpacity="0.45" />
          </linearGradient>
          <radialGradient id={`ballGlow-${uid}`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={attackColor} stopOpacity="0.95" />
            <stop offset="45%" stopColor={attackColor} stopOpacity="0.35" />
            <stop offset="100%" stopColor={attackColor} stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Arena Base */}
        <rect x="0" y="0" width="420" height="190" fill={`url(#turf-${uid})`} />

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
          fill={`url(#wave-${uid})`}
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
          <circle cx="0" cy="0" r="24" fill={`url(#ballGlow-${uid})`} />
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

function OddsSparklinePanel({
  fixture,
  live,
}: {
  fixture: BaseFixture
  live: LiveFixtureState
}) {
  const history = live.oddsHistory
  const hasDraw = history.some((pt) => pt.draw !== undefined)
  const first = history[0] ?? { bucket: 0, label: '-19t', home: 2.0, away: 2.0 }
  const latest = history[history.length - 1] ?? first

  const allVals: number[] = []
  for (const pt of history) {
    allVals.push(pt.home, pt.away)
    if (pt.draw !== undefined) allVals.push(pt.draw)
  }
  const minRaw = Math.min(...allVals)
  const maxRaw = Math.max(...allVals)
  const pad = Math.max(0.25, (maxRaw - minRaw) * 0.16)
  const yMin = Math.max(1.0, round2(minRaw - pad))
  const yMax = round2(maxRaw + pad)
  const ySpan = Math.max(0.4, yMax - yMin)

  const chartL = 40
  const chartR = 440
  const chartT = 14
  const chartB = 122
  const chartW = chartR - chartL
  const chartH = chartB - chartT

  const xAt = (idx: number) =>
    chartL + (history.length <= 1 ? chartW : (idx / (history.length - 1)) * chartW)
  const yAt = (val: number) => chartB - ((val - yMin) / ySpan) * chartH

  const homePath = history.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(pt.home).toFixed(1)}`).join(' ')
  const awayPath = history.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(pt.away).toFixed(1)}`).join(' ')
  const drawPath = hasDraw
    ? history
        .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(pt.draw ?? 3.2).toFixed(1)}`)
        .join(' ')
    : ''

  const homeArea = `${homePath} L ${chartR} ${chartB} L ${chartL} ${chartB} Z`

  // Implied Win Probability % (normalized to 100%)
  const rawHomeP = 1 / Math.max(1.02, latest.home)
  const rawDrawP = hasDraw && latest.draw ? 1 / Math.max(1.05, latest.draw) : 0
  const rawAwayP = 1 / Math.max(1.02, latest.away)
  const sumRaw = rawHomeP + rawDrawP + rawAwayP
  const homeProb = round2((rawHomeP / sumRaw) * 100)
  const drawProb = hasDraw ? round2((rawDrawP / sumRaw) * 100) : 0
  const awayProb = round2(Math.max(0, 100 - homeProb - drawProb))
  const overroundPct = round2(Math.max(0, (sumRaw - 1) * 100))

  const homeDelta = round2(latest.home - first.home)
  const drawDelta = hasDraw && latest.draw !== undefined && first.draw !== undefined ? round2(latest.draw - first.draw) : 0
  const awayDelta = round2(latest.away - first.away)

  const yTicks = [yMin, round2(yMin + ySpan * 0.5), yMax]
  const lastX = xAt(history.length - 1)
  const lastHomeY = yAt(latest.home)
  const lastAwayY = yAt(latest.away)
  const lastDrawY = hasDraw && latest.draw !== undefined ? yAt(latest.draw) : null

  return (
    <div className="space-y-3">
      {/* Live Odds Movement Chart */}
      <div className="rounded-xl border border-[#00e701]/20 bg-[#071510] p-3 shadow-inner">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 font-black text-white">
            <LineChart className="h-3.5 w-3.5 text-[#00e701]" />
            <span>Live Odds Movement (Last 20 Ticks)</span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 text-[10px] font-extrabold">
            <span className="inline-flex items-center gap-1 text-white">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: fixture.home.primary }} />
              {fixture.home.short}{' '}
              <span className="text-[#ffdf1a] tabular-nums">{latest.home.toFixed(2)}</span>
              <span className={homeDelta <= 0 ? 'text-[#00e701]' : 'text-[#fda4af]'}>
                ({homeDelta > 0 ? '+' : ''}{homeDelta.toFixed(2)})
              </span>
            </span>
            {hasDraw && latest.draw !== undefined && (
              <span className="inline-flex items-center gap-1 text-white">
                <span className="h-2 w-2 rounded-full bg-[#ffdf1a]" />
                Draw <span className="text-[#ffdf1a] tabular-nums">{latest.draw.toFixed(2)}</span>
                <span className={drawDelta <= 0 ? 'text-[#00e701]' : 'text-[#fda4af]'}>
                  ({drawDelta > 0 ? '+' : ''}{drawDelta.toFixed(2)})
                </span>
              </span>
            )}
            <span className="inline-flex items-center gap-1 text-white">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: fixture.away.primary }} />
              {fixture.away.short}{' '}
              <span className="text-[#ffdf1a] tabular-nums">{latest.away.toFixed(2)}</span>
              <span className={awayDelta <= 0 ? 'text-[#00e701]' : 'text-[#fda4af]'}>
                ({awayDelta > 0 ? '+' : ''}{awayDelta.toFixed(2)})
              </span>
            </span>
          </div>
        </div>

        <svg
          viewBox="0 0 460 144"
          className="block h-auto w-full"
          role="img"
          aria-label={`Live odds movement sparkline for ${fixture.home.name} vs ${fixture.away.name}`}
        >
          <defs>
            <linearGradient id={`sparkFill-${fixture.id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={fixture.home.primary} stopOpacity="0.22" />
              <stop offset="100%" stopColor={fixture.home.primary} stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Horizontal Gridlines + Y Labels */}
          {yTicks.map((val, idx) => {
            const y = yAt(val)
            return (
              <g key={idx}>
                <line
                  x1={chartL}
                  y1={y}
                  x2={chartR}
                  y2={y}
                  stroke="rgba(172, 224, 199, 0.12)"
                  strokeDasharray="3 4"
                />
                <text
                  x={chartL - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="#8ba89c"
                  fontSize="9.5"
                  fontWeight="700"
                >
                  {val.toFixed(2)}
                </text>
              </g>
            )
          })}

          {/* Vertical NOW guide line */}
          <line
            x1={lastX}
            y1={chartT}
            x2={lastX}
            y2={chartB}
            stroke="rgba(0, 231, 1, 0.35)"
            strokeDasharray="2 3"
          />

          {/* Subtle Area Fill under Home */}
          <path d={homeArea} fill={`url(#sparkFill-${fixture.id})`} />

          {/* Draw Line (Soccer) */}
          {hasDraw && (
            <path
              d={drawPath}
              fill="none"
              stroke="#ffdf1a"
              strokeWidth="1.8"
              strokeDasharray="4 3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Away Line */}
          <path
            d={awayPath}
            fill="none"
            stroke={fixture.away.primary}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Home Line */}
          <path
            d={homePath}
            fill="none"
            stroke={fixture.home.primary}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Current Tick Pulsing Markers */}
          <circle cx={lastX} cy={lastHomeY} r="7.5" fill={fixture.home.primary} opacity="0.25">
            <animate attributeName="r" values="4.5;9.5;4.5" dur="2s" repeatCount="indefinite" />
          </circle>
          <circle cx={lastX} cy={lastHomeY} r="3.6" fill="#ffffff" stroke={fixture.home.primary} strokeWidth="2" />

          <circle cx={lastX} cy={lastAwayY} r="3.4" fill="#ffffff" stroke={fixture.away.primary} strokeWidth="2" />

          {lastDrawY !== null && (
            <circle cx={lastX} cy={lastDrawY} r="3.1" fill="#071510" stroke="#ffdf1a" strokeWidth="2" />
          )}

          {/* X-Axis Labels */}
          {[0, 5, 10, 15, history.length - 1].map((idx) => {
            const pt = history[idx]
            if (!pt) return null
            const isNow = idx === history.length - 1
            return (
              <text
                key={idx}
                x={xAt(idx)}
                y={138}
                textAnchor={idx === 0 ? 'start' : isNow ? 'end' : 'middle'}
                fill={isNow ? '#00e701' : '#7f9b8f'}
                fontSize="9.5"
                fontWeight={isNow ? '800' : '700'}
              >
                {isNow ? 'NOW' : pt.label}
              </text>
            )
          })}
        </svg>
      </div>

      {/* Implied Win Probability % Bar */}
      <div className="rounded-xl border border-white/10 bg-[#081510]/90 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="font-black text-white">Implied Win Prob % (Normalized)</span>
          <span className="rounded-md bg-white/6 px-2 py-0.5 text-[10px] font-bold text-[#9fb6ab] tabular-nums">
            Sim Margin: {overroundPct.toFixed(1)}%
          </span>
        </div>

        <div className="flex h-3.5 overflow-hidden rounded-full bg-[#13261f] p-0.5">
          <div
            className="h-full rounded-l-full transition-all duration-700"
            style={{ width: `${homeProb}%`, backgroundColor: fixture.home.primary }}
            title={`${fixture.home.name} ${homeProb}%`}
          />
          {hasDraw && (
            <div
              className="h-full bg-[#ffdf1a] transition-all duration-700"
              style={{ width: `${drawProb}%` }}
              title={`Draw ${drawProb}%`}
            />
          )}
          <div
            className="h-full flex-1 rounded-r-full transition-all duration-700"
            style={{ backgroundColor: fixture.away.primary }}
            title={`${fixture.away.name} ${awayProb}%`}
          />
        </div>

        <div
          className={`mt-2 grid gap-2 text-xs ${hasDraw ? 'grid-cols-3' : 'grid-cols-2'}`}
        >
          <div className="rounded-lg border border-white/8 bg-[#0b1b15] px-2.5 py-1.5">
            <span className="block truncate text-[10px] font-bold text-[#9fb6ab]">
              {fixture.home.short} Win
            </span>
            <span className="text-sm font-black tabular-nums" style={{ color: fixture.home.primary }}>
              {homeProb.toFixed(1)}%
            </span>
          </div>
          {hasDraw && (
            <div className="rounded-lg border border-white/8 bg-[#0b1b15] px-2.5 py-1.5 text-center">
              <span className="block text-[10px] font-bold text-[#9fb6ab]">Draw</span>
              <span className="text-sm font-black text-[#ffdf1a] tabular-nums">
                {drawProb.toFixed(1)}%
              </span>
            </div>
          )}
          <div className="rounded-lg border border-white/8 bg-[#0b1b15] px-2.5 py-1.5 text-right">
            <span className="block truncate text-[10px] font-bold text-[#9fb6ab]">
              {fixture.away.short} Win
            </span>
            <span className="text-sm font-black tabular-nums" style={{ color: fixture.away.primary }}>
              {awayProb.toFixed(1)}%
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

function BoxScoreAndFeedPanel({
  fixture,
  live,
  anchor,
  simTick,
}: {
  fixture: BaseFixture
  live: LiveFixtureState
  anchor: number
  simTick: number
}) {
  const intel = useMemo(
    () => buildBoxScoreIntelligence(fixture, live, anchor, simTick),
    [fixture, live, anchor, simTick],
  )

  const renderRosterCard = (team: TeamMeta, rows: BoxScorePlayerRow[]) => (
    <div className="min-w-0 rounded-xl border border-white/10 bg-[#081510]/90 p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-white/8 pb-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: team.primary }} />
          <span className="truncate text-xs font-black text-white">{team.name}</span>
        </div>
        <div className="grid shrink-0 grid-cols-3 gap-2 text-right text-[9px] font-extrabold text-[#7f9b8f] uppercase">
          <span>{intel.columnHeaders[0]}</span>
          <span>{intel.columnHeaders[1]}</span>
          <span>{intel.columnHeaders[2]}</span>
        </div>
      </div>
      <div className="space-y-1">
        {rows.map((row) => (
          <div
            key={row.name}
            className="flex items-center justify-between gap-2 rounded-lg bg-[#0d1f18] px-2 py-1.5 text-[11px]"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="rounded bg-white/6 px-1 py-0.5 text-[9px] font-extrabold text-[#9fb6ab]">
                {row.role}
              </span>
              <span className="truncate font-bold text-white">{row.name}</span>
              {row.highlight && (
                <span
                  className={`shrink-0 rounded px-1 py-0.5 text-[8px] font-black uppercase ${
                    row.highlight === 'YC'
                      ? 'bg-amber-400/20 text-amber-300'
                      : 'bg-[#00e701]/18 text-[#00e701]'
                  }`}
                >
                  {row.highlight}
                </span>
              )}
            </div>
            <div className="grid shrink-0 grid-cols-3 gap-2 text-right text-[10px] font-bold tabular-nums">
              <span className="text-white">{row.statPrimary}</span>
              <span className="text-[#c7dfd4]">{row.statSecondary}</span>
              <span className="font-black text-[#ffdf1a]">{row.rating}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )

  return (
    <div className="space-y-3">
      {/* Lineups / Top Performers Box Score */}
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {renderRosterCard(fixture.home, intel.homeRows)}
        {renderRosterCard(fixture.away, intel.awayRows)}
      </div>

      {/* Bottom Split: H2H Last 5 + Tactical Kill Feed / Live Event Feed */}
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-[0.95fr_1.15fr]">
        {/* H2H Last 5 Meetings */}
        <div className="min-w-0 rounded-xl border border-white/10 bg-[#081510]/90 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-black text-white">Head-to-Head (Last 5)</span>
            <span className="text-[10px] font-extrabold text-[#c7dfd4] tabular-nums">
              <span style={{ color: fixture.home.primary }}>{intel.h2hSummary.homeWins}W</span>
              {fixture.sport === 'Soccer' ? ` · ${intel.h2hSummary.draws}D` : ''}
              {' · '}
              <span style={{ color: fixture.away.primary }}>{intel.h2hSummary.awayWins}W</span>
            </span>
          </div>
          <div className="space-y-1.5">
            {intel.h2h.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-[#0d1f18] px-2.5 py-1.5 text-[11px]"
              >
                <span className="text-[10px] font-semibold text-[#8ba89c]">{m.dateLabel}</span>
                <span className="font-black text-white tabular-nums">{m.score}</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${
                    m.winner === 'home'
                      ? 'bg-[#00e701]/18 text-[#00e701]'
                      : m.winner === 'draw'
                        ? 'bg-amber-400/20 text-amber-300'
                        : 'bg-sky-400/20 text-sky-300'
                  }`}
                >
                  {m.winner === 'home'
                    ? fixture.home.short
                    : m.winner === 'draw'
                      ? 'DRAW'
                      : fixture.away.short}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Esports Tactical Kill Feed OR Sport Event Feed */}
        <div className="min-w-0 rounded-xl border border-white/10 bg-[#081510]/90 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-black text-white">
              {fixture.sport === 'Esports' ? (
                <Crosshair className="h-3.5 w-3.5 text-[#f43f5e]" />
              ) : (
                <Activity className="h-3.5 w-3.5 text-[#00e701]" />
              )}
              {intel.feedTitle}
            </span>
            <span className="rounded-full bg-[#00e701]/12 px-2 py-0.5 text-[9px] font-black text-[#00e701] uppercase">
              Live Sync
            </span>
          </div>
          <div className="space-y-1.5">
            {intel.feedEvents.map((ev) => (
              <div
                key={ev.id}
                className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg bg-[#0d1f18] px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span className="shrink-0 rounded bg-black/40 px-1.5 py-0.5 text-[9px] font-black text-[#ffdf1a] tabular-nums">
                    {ev.stamp}
                  </span>
                  <span
                    className="shrink-0 font-black"
                    style={{
                      color:
                        ev.actorSide === 'home'
                          ? fixture.home.primary
                          : ev.actorSide === 'away'
                            ? fixture.away.primary
                            : '#ffffff',
                    }}
                  >
                    {ev.actor}
                  </span>
                  {ev.victim ? (
                    <>
                      <span className="shrink-0 rounded border border-white/15 bg-black/45 px-1.5 py-0.5 text-[9px] font-extrabold text-[#e2f2eb]">
                        {ev.weaponOrAction}
                      </span>
                      <span
                        className="truncate font-bold opacity-90"
                        style={{
                          color:
                            ev.victimSide === 'home' ? fixture.home.primary : fixture.away.primary,
                        }}
                      >
                        {ev.victim}
                      </span>
                    </>
                  ) : (
                    <span className="truncate text-[#c7dfd4]">{ev.weaponOrAction}</span>
                  )}
                </div>
                {ev.badge && (
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${
                      ev.badgeTone === 'emerald'
                        ? 'bg-[#00e701]/20 text-[#00e701]'
                        : ev.badgeTone === 'gold'
                          ? 'bg-[#ffdf1a]/20 text-[#ffdf1a]'
                          : ev.badgeTone === 'rose'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-cyan-400/20 text-cyan-300'
                    }`}
                  >
                    {ev.badge}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function CompactSplitRadarPane({
  slotNumber,
  fixture,
  otherFixtureId,
  liveFixtures,
  live,
  onSelectFixture,
  onFocusSingle,
  onOpenBetBuilder,
  picks,
  onTogglePick,
}: {
  slotNumber: 1 | 2
  fixture: BaseFixture
  otherFixtureId: string
  liveFixtures: BaseFixture[]
  live: LiveFixtureState
  onSelectFixture: (id: string) => void
  onFocusSingle: () => void
  onOpenBetBuilder: (fixtureId: string) => void
  picks: SlipPick[]
  onTogglePick: (fixture: BaseFixture, opt: MarketOption) => void
}) {
  const quickMarkets = fixture.primaryOptions.slice(0, 3)
  const canBetBuild = BET_BUILDER_SPORTS.has(fixture.sport) && !fixture.isOutright

  return (
    <div className="min-w-0 space-y-2.5 rounded-xl border border-[#00e701]/22 bg-[#081510]/95 p-3 shadow-inner">
      {/* Split Pane Selector Header */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="shrink-0 rounded bg-[#00e701]/18 px-1.5 py-0.5 text-[9px] font-black text-[#00e701] uppercase">
            Cam {slotNumber}
          </span>
          <select
            aria-label={`Select live match for split view slot ${slotNumber}`}
            value={fixture.id}
            onChange={(e) => onSelectFixture(e.target.value)}
            className="min-w-0 flex-1 truncate rounded-lg border border-white/15 bg-[#0f231b] px-2 py-1 text-[11px] font-bold text-white outline-none focus:border-[#00e701]"
          >
            {liveFixtures.map((fix) => (
              <option key={fix.id} value={fix.id} disabled={fix.id === otherFixtureId}>
                {fix.sport}: {fix.home.short} vs {fix.away.short} ({fix.league})
              </option>
            ))}
          </select>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {canBetBuild && (
            <button
              type="button"
              onClick={() => onOpenBetBuilder(fixture.id)}
              className="inline-flex items-center gap-1 rounded-md border border-[#ffdf1a]/40 bg-[#ffdf1a]/12 px-2 py-1 text-[10px] font-black text-[#ffdf1a] hover:bg-[#ffdf1a]/22"
            >
              <SlidersHorizontal className="h-3 w-3" />
              Props
            </button>
          )}
          <button
            type="button"
            onClick={onFocusSingle}
            className="rounded-md border border-white/15 bg-black/30 px-2 py-1 text-[10px] font-bold text-[#c7dfd4] hover:border-[#00e701]/50 hover:text-white"
          >
            Focus
          </button>
        </div>
      </div>

      {/* Compact Scoreboard */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-lg border border-white/8 bg-[#0c1d16] px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <TeamCrest team={fixture.home} size="sm" />
          <span className="truncate text-xs font-black text-white">{fixture.home.name}</span>
        </div>
        <div className="text-center">
          <div
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-0.5 text-sm font-black tabular-nums ${
              live.scoreFlashSide
                ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701]'
                : 'border-[#ffdf1a]/25 bg-[#081410] text-white'
            }`}
          >
            <span>{live.scoreHome}</span>
            <span className="text-[10px] text-[#768599]">:</span>
            <span>{live.scoreAway}</span>
          </div>
          <span className="mt-0.5 block text-[9px] font-black text-[#00e701] tabular-nums">
            {live.clockDisplay}
          </span>
        </div>
        <div className="flex min-w-0 flex-row-reverse items-center gap-1.5 text-right">
          <TeamCrest team={fixture.away} size="sm" />
          <span className="truncate text-xs font-black text-white">{fixture.away.name}</span>
        </div>
      </div>

      {/* Synchronized Compact Stadium Radar */}
      <StadiumRadarSvg fixture={fixture} live={live} svgIdSuffix={`split-${slotNumber}`} />

      {/* Play-by-Play Ticker */}
      <div className="flex items-center gap-1.5 rounded-lg border border-white/8 bg-[#0a1813] px-2.5 py-1 text-[10px] font-bold text-[#c7dfd4]">
        <Activity className="h-3 w-3 shrink-0 text-[#00e701]" />
        <span className="truncate">{live.playByPlay}</span>
      </div>

      {/* Quick In-Play Markets */}
      <div
        className={`grid gap-1.5 ${
          quickMarkets.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
        }`}
      >
        {quickMarkets.map((opt) => {
          const key = selectionKeyFor(fixture.id, opt)
          const quote = live.oddsMap[key] ?? { odds: opt.odds, prevOdds: opt.odds, drift: 'flat' as const }
          const active = picks.some((p) => p.selectionKey === key)
          const splitLabel =
            opt.id === 'home'
              ? fixture.home.short
              : opt.id === 'away'
                ? fixture.away.short
                : opt.id === 'draw'
                  ? 'Draw'
                  : opt.label
          return (
            <OddsPillButton
              key={key}
              label={splitLabel}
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
}

function LiveMatchTrackerCard({
  liveFixtures,
  selectedId,
  secondaryId,
  multiViewEnabled,
  onToggleMultiView,
  onSelectFixture,
  onSelectSecondaryFixture,
  trackerTab,
  onChangeTrackerTab,
  liveStates,
  collapsed,
  onToggleCollapsed,
  picks,
  onTogglePick,
  onOpenBetBuilder,
  anchor,
  simTick,
}: {
  liveFixtures: BaseFixture[]
  selectedId: string
  secondaryId: string
  multiViewEnabled: boolean
  onToggleMultiView: () => void
  onSelectFixture: (id: string) => void
  onSelectSecondaryFixture: (id: string) => void
  trackerTab: TrackerSubTab
  onChangeTrackerTab: (tab: TrackerSubTab) => void
  liveStates: Record<string, LiveFixtureState>
  collapsed: boolean
  onToggleCollapsed: () => void
  picks: SlipPick[]
  onTogglePick: (fixture: BaseFixture, opt: MarketOption) => void
  onOpenBetBuilder: (fixtureId: string) => void
  anchor: number
  simTick: number
}) {
  const activeFixture = liveFixtures.find((f) => f.id === selectedId) ?? liveFixtures[0]
  if (!activeFixture) return null
  const live = liveStates[activeFixture.id]
  if (!live) return null

  const secondaryFixture =
    liveFixtures.find((f) => f.id === secondaryId && f.id !== activeFixture.id)
    ?? liveFixtures.find((f) => f.id !== activeFixture.id)
    ?? activeFixture
  const secondaryLive = liveStates[secondaryFixture.id] ?? live

  const quickMarkets: MarketOption[] = [
    ...activeFixture.primaryOptions,
    activeFixture.totalsOptions[0],
  ].filter(Boolean)

  const canBetBuildActive = BET_BUILDER_SPORTS.has(activeFixture.sport) && !activeFixture.isOutright

  return (
    <section
      aria-label="Live stadium match tracker"
      className="overflow-hidden rounded-2xl border border-[#00e701]/25 bg-gradient-to-b from-[#11271e] via-[#0e1f18] to-[#0b1613] shadow-[0_14px_38px_rgba(0,0,0,0.48)]"
    >
      {/* Live Spotlight Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ace0c7]/15 bg-[#0a1c15]/90 px-3 py-2 sm:flex-nowrap sm:px-4">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#00e701]/15 px-2 py-1 text-[10px] font-black tracking-wider text-[#00e701] uppercase">
            <Radio className="h-3 w-3 animate-pulse" />
            Live Arena
          </span>
          {liveFixtures.map((fix) => {
            const st = liveStates[fix.id]
            const isPrimary = fix.id === activeFixture.id
            const isSecondary = multiViewEnabled && fix.id === secondaryFixture.id
            return (
              <button
                key={fix.id}
                type="button"
                onClick={() => onSelectFixture(fix.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                  isPrimary
                    ? 'border-[#00e701]/70 bg-[#00e701]/15 text-white shadow-xs'
                    : isSecondary
                      ? 'border-[#ffdf1a]/60 bg-[#ffdf1a]/12 text-[#ffdf1a]'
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

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleMultiView}
            aria-pressed={multiViewEnabled}
            className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-extrabold transition ${
              multiViewEnabled
                ? 'border-[#00e701] bg-[#00e701] text-[#041d08] shadow-[0_0_12px_rgba(0,231,1,0.35)]'
                : 'border-[#00e701]/35 bg-[#00e701]/10 text-[#00e701] hover:bg-[#00e701]/20'
            }`}
          >
            <Columns2 className="h-3.5 w-3.5" />
            <span>2-Match Split</span>
          </button>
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
      </div>

      {!collapsed && (
        <div className="p-3.5 sm:p-5">
          {multiViewEnabled ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-extrabold text-[#c7dfd4]">
                  <Columns2 className="h-3.5 w-3.5 text-[#00e701]" />
                  Multi-View Split-Screen Live Watch · 2 Synchronized Radars
                </span>
                <button
                  type="button"
                  onClick={onToggleMultiView}
                  className="text-[11px] font-bold text-[#ffdf1a] hover:underline"
                >
                  Back to Single Pro Intelligence View
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
                <CompactSplitRadarPane
                  slotNumber={1}
                  fixture={activeFixture}
                  otherFixtureId={secondaryFixture.id}
                  liveFixtures={liveFixtures}
                  live={live}
                  onSelectFixture={onSelectFixture}
                  onFocusSingle={onToggleMultiView}
                  onOpenBetBuilder={onOpenBetBuilder}
                  picks={picks}
                  onTogglePick={onTogglePick}
                />
                <CompactSplitRadarPane
                  slotNumber={2}
                  fixture={secondaryFixture}
                  otherFixtureId={activeFixture.id}
                  liveFixtures={liveFixtures}
                  live={secondaryLive}
                  onSelectFixture={onSelectSecondaryFixture}
                  onFocusSingle={() => {
                    onSelectFixture(secondaryFixture.id)
                    onToggleMultiView()
                  }}
                  onOpenBetBuilder={onOpenBetBuilder}
                  picks={picks}
                  onTogglePick={onTogglePick}
                />
              </div>
            </div>
          ) : (
            <>
              {/* Broadcast Header + Scoreboard */}
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2 font-bold">
                  <span className="inline-flex items-center gap-1 rounded bg-[#14805e] px-2 py-0.5 text-[10px] font-black text-white uppercase">
                    <SportIcon sport={activeFixture.sport} className="h-3 w-3" />
                    {activeFixture.sport}
                  </span>
                  <span className="text-[#c7dfd4]">{activeFixture.league}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canBetBuildActive && (
                    <button
                      type="button"
                      onClick={() => onOpenBetBuilder(activeFixture.id)}
                      className="inline-flex items-center gap-1 rounded-full border border-[#ffdf1a]/50 bg-[#ffdf1a]/14 px-2.5 py-0.5 text-[10px] font-black text-[#ffdf1a] transition hover:bg-[#ffdf1a]/24"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      Bet Builder (Player Props)
                    </button>
                  )}
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00e701]/40 bg-[#00e701]/12 px-2.5 py-0.5 text-[11px] font-black text-[#00e701] tabular-nums">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00e701]" />
                    {live.clockDisplay}
                  </span>
                </div>
              </div>

              <div className="mb-3.5 grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl border border-white/10 bg-[#081410]/90 px-3 py-3 sm:gap-4 sm:px-5">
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

              {/* Pro Match Intelligence Sub-Tabs */}
              <div
                role="tablist"
                aria-label="Live match intelligence tabs"
                className="mb-3.5 grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-[#081510] p-1 text-[11px]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={trackerTab === 'radar'}
                  onClick={() => onChangeTrackerTab('radar')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 font-extrabold transition ${
                    trackerTab === 'radar'
                      ? 'bg-[#14805e] text-white shadow-xs'
                      : 'text-[#9fb6ab] hover:text-white'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Live Radar</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={trackerTab === 'odds'}
                  onClick={() => onChangeTrackerTab('odds')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 font-extrabold transition ${
                    trackerTab === 'odds'
                      ? 'bg-[#00e701] text-[#041d08] shadow-xs'
                      : 'text-[#9fb6ab] hover:text-white'
                  }`}
                >
                  <LineChart className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Odds Chart</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={trackerTab === 'boxscore'}
                  onClick={() => onChangeTrackerTab('boxscore')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 font-extrabold transition ${
                    trackerTab === 'boxscore'
                      ? 'bg-[#ffdf1a] text-[#0f231b] shadow-xs'
                      : 'text-[#9fb6ab] hover:text-white'
                  }`}
                >
                  <Users className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Box Score &amp; Feed</span>
                </button>
              </div>

              {/* Sub-Tab 1: Live Radar + Telemetry */}
              {trackerTab === 'radar' && (
                <div className="grid gap-3.5 md:grid-cols-[1.25fr_1fr]">
                  <div className="min-w-0 space-y-2">
                    <StadiumRadarSvg fixture={activeFixture} live={live} svgIdSuffix="primary" />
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
                  <div className="flex min-w-0 flex-col justify-between gap-3 rounded-xl border border-white/10 bg-[#081510]/90 p-3">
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
              )}

              {/* Sub-Tab 2: Live Odds Movement Sparkline & Implied Prob % */}
              {trackerTab === 'odds' && (
                <OddsSparklinePanel fixture={activeFixture} live={live} />
              )}

              {/* Sub-Tab 3: Box Score, H2H & Tactical Kill Feed */}
              {trackerTab === 'boxscore' && (
                <BoxScoreAndFeedPanel
                  fixture={activeFixture}
                  live={live}
                  anchor={anchor}
                  simTick={simTick}
                />
              )}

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
            </>
          )}
        </div>
      )}
    </section>
  )
}

function HotParlaysStrip({
  presets,
  fixturesById,
  getLiveOdds,
  collapsed,
  onToggleCollapsed,
  copiedId,
  onCopyParlay,
}: {
  presets: readonly HotParlayPreset[]
  fixturesById: Record<string, BaseFixture>
  getLiveOdds: (fixtureId: string, option: MarketOption) => number
  collapsed: boolean
  onToggleCollapsed: () => void
  copiedId: string | null
  onCopyParlay: (preset: HotParlayPreset) => void
}) {
  return (
    <section
      aria-label="Community hot practice parlays"
      className="min-w-0 max-w-full overflow-hidden rounded-2xl border border-[#ffdf1a]/25 bg-gradient-to-r from-[#132920] via-[#10221a] to-[#13261d] shadow-md"
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-[#ffdf1a]/18 text-[#ffdf1a]">
            <Flame className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-xs font-black tracking-tight text-white sm:text-sm">
              Hot Practice Slips · Copy 1-Click
            </h2>
          </div>
          <span className="hidden rounded-full bg-[#00e701]/15 px-2 py-0.5 text-[10px] font-black text-[#00e701] sm:inline-block">
            {presets.length} Trending
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={!collapsed}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-black/25 px-2.5 py-1 text-[11px] font-bold text-[#c7dfd4] hover:border-white/30 hover:text-white"
        >
          {collapsed ? 'Show Hot Slips' : 'Hide'}
          {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </button>
      </div>

      {!collapsed && (
        <div className="no-scrollbar flex gap-2.5 overflow-x-auto p-3">
          {presets.map((preset) => {
            const resolvedLegs = preset.legs
              .map((ref) => {
                const fix = fixturesById[ref.fixtureId]
                if (!fix) return null
                const opt = allOptionsOf(fix).find((o) => o.group === ref.group && o.id === ref.optionId)
                if (!opt) return null
                return { fix, opt, odds: getLiveOdds(fix.id, opt) }
              })
              .filter((x): x is { fix: BaseFixture; opt: MarketOption; odds: number } => Boolean(x))

            const rawOdds = resolvedLegs.reduce((acc, l) => acc * l.odds, 1)
            const boostPct = getParlayBoostPct(resolvedLegs.length)
            const boostedOdds = round2(rawOdds * (1 + boostPct / 100))
            const isCopied = copiedId === preset.id

            return (
              <article
                key={preset.id}
                className="flex w-[268px] shrink-0 flex-col justify-between rounded-xl border border-[#ace0c7]/16 bg-[#091611] p-3 shadow-sm transition hover:border-[#ffdf1a]/55 sm:w-[292px]"
              >
                <div>
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="rounded bg-[#ffdf1a]/15 px-1.5 py-0.5 text-[9px] font-black text-[#ffdf1a] uppercase">
                      {preset.tag}
                    </span>
                    <span className="text-[10px] font-bold text-[#8ba89c]">{preset.copiers}</span>
                  </div>
                  <h3 className="mt-1.5 truncate text-xs font-black text-white">{preset.title}</h3>
                  <p className="truncate text-[10px] font-semibold text-[#9fb6ab]">
                    {preset.subtitle}
                  </p>

                  <ul className="mt-2 space-y-1 border-t border-white/8 pt-2">
                    {resolvedLegs.map((leg) => (
                      <li
                        key={`${leg.fix.id}-${leg.opt.id}`}
                        className="flex items-center justify-between gap-2 text-[10px]"
                      >
                        <span className="min-w-0 truncate font-bold text-[#d2e7dd]">
                          {leg.opt.label}
                        </span>
                        <span className="shrink-0 font-black text-[#ffdf1a] tabular-nums">
                          {leg.odds.toFixed(2)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                  <div>
                    <div className="flex items-center gap-1">
                      <span className="text-sm font-black text-[#00e701] tabular-nums">
                        {boostedOdds.toFixed(2)}×
                      </span>
                      {boostPct > 0 && (
                        <span className="rounded bg-[#00e701]/18 px-1.5 py-0.5 text-[9px] font-black text-[#00e701]">
                          +{boostPct}%
                        </span>
                      )}
                    </div>
                    {preset.insuranceReady && (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-extrabold text-cyan-300">
                        <ShieldCheck className="h-3 w-3" />
                        5+ Leg Shield Ready
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onCopyParlay(preset)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-black transition active:scale-95 ${
                      isCopied
                        ? 'bg-[#00e701] text-[#041d08]'
                        : 'bg-[#ffdf1a] text-[#0f231b] hover:bg-[#ffe855]'
                    }`}
                  >
                    {isCopied ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy Slip
                      </>
                    )}
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}

function BetBuilderModal({
  fixture,
  live,
  onClose,
  onAddSgp,
}: {
  fixture: BaseFixture
  live: LiveFixtureState
  onClose: () => void
  onAddSgp: (
    fixture: BaseFixture,
    selectedProps: BetBuilderProp[],
    correlatedOdds: number,
    correlationLabel: string,
  ) => void
}) {
  const allProps = useMemo(() => buildBetBuilderProps(fixture, live), [fixture, live])
  const categories = useMemo(
    () => Array.from(new Set(allProps.map((p) => p.category))),
    [allProps],
  )
  const [activeCategory, setActiveCategory] = useState<string>('All')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [limitNotice, setLimitNotice] = useState<string | null>(null)

  const selectedProps = useMemo(
    () => selectedIds.map((id) => allProps.find((p) => p.id === id)).filter((x): x is BetBuilderProp => Boolean(x)),
    [selectedIds, allProps],
  )

  const visibleProps = useMemo(
    () => (activeCategory === 'All' ? allProps : allProps.filter((p) => p.category === activeCategory)),
    [allProps, activeCategory],
  )

  const sgpMath = useMemo(() => computeCorrelatedSgp(selectedProps), [selectedProps])
  const canSubmit = selectedProps.length >= 2 && selectedProps.length <= 6

  const toggleProp = (prop: BetBuilderProp) => {
    playSound('chip')
    setLimitNotice(null)
    setSelectedIds((prev) => {
      if (prev.includes(prop.id)) {
        return prev.filter((id) => id !== prop.id)
      }
      // Replace mutually exclusive pick in the same exclusiveGroup if present
      let base = prev
      if (prop.exclusiveGroup) {
        base = prev.filter((id) => {
          const existing = allProps.find((p) => p.id === id)
          return existing?.exclusiveGroup !== prop.exclusiveGroup
        })
      }
      if (base.length >= 6) {
        setLimitNotice('Maximum 6 correlated picks per Same-Game Bet Builder slip.')
        return base
      }
      return [...base, prop.id]
    })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Bet Builder Player Props for ${fixture.home.name} vs ${fixture.away.name}`}
    >
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        onClick={onClose}
        className="absolute inset-0 bg-black/75 backdrop-blur-xs"
      />
      <motion.div
        initial={{ y: 28, opacity: 0, scale: 0.98 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        exit={{ y: 28, opacity: 0, scale: 0.98 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
        className="relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-[#00e701]/40 bg-gradient-to-b from-[#0f261d] via-[#0b1b15] to-[#08130f] shadow-[0_24px_80px_rgba(0,0,0,0.8)] sm:rounded-2xl"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#00e701]/20 bg-gradient-to-r from-[#134e3a] via-[#0e392a] to-[#0b231b] px-4 py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#00e701]/20 px-2 py-0.5 text-[10px] font-black text-[#00e701] uppercase">
                <SlidersHorizontal className="h-3 w-3" />
                Bet Builder · Player Props
              </span>
              <span className="rounded bg-black/30 px-2 py-0.5 text-[10px] font-bold text-[#ffdf1a]">
                {fixture.sport} · {fixture.league}
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <TeamCrest team={fixture.home} size="sm" />
              <h2 className="truncate text-sm font-black text-white sm:text-base">
                {fixture.home.name} <span className="text-xs font-semibold text-[#8ba89c]">vs</span>{' '}
                {fixture.away.name}
              </h2>
              <TeamCrest team={fixture.away} size="sm" />
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Bet Builder"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-white/15 bg-black/35 text-white hover:bg-black/55"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Category Filter Strip */}
        <div className="no-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-white/10 bg-[#081510] px-4 py-2.5">
          {['All', ...categories].map((cat) => {
            const active = activeCategory === cat
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  playSound('click')
                  setActiveCategory(cat)
                }}
                className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                  active
                    ? 'border-[#00e701] bg-[#00e701]/18 text-[#00e701]'
                    : 'border-white/10 bg-[#0e2119] text-[#9fb6ab] hover:border-white/25 hover:text-white'
                }`}
              >
                {cat === 'All' ? `All Player Props (${allProps.length})` : cat}
              </button>
            )
          })}
        </div>

        {/* Selected SGP Picks Tray */}
        <div className="shrink-0 border-b border-white/10 bg-[#0a1813] px-4 py-2.5">
          <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold uppercase">
            <span className="text-[#c7dfd4]">
              Your Same-Game Picks ({selectedProps.length}/6 · pick 2–6)
            </span>
            {selectedProps.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  setSelectedIds([])
                  setLimitNotice(null)
                }}
                className="text-rose-300 hover:underline"
              >
                Clear Picks
              </button>
            )}
          </div>
          {selectedProps.length === 0 ? (
            <p className="mt-1 text-[11px] text-[#7f9b8f]">
              Combine 2 to 6 Player Props from this fixture to calculate Correlated SGP Odds.
            </p>
          ) : (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {selectedProps.map((prop) => (
                <button
                  key={prop.id}
                  type="button"
                  onClick={() => toggleProp(prop)}
                  className="inline-flex max-w-full items-center gap-1 rounded-full border border-[#00e701]/50 bg-[#00e701]/14 px-2.5 py-0.5 text-[10px] font-extrabold text-white hover:bg-[#00e701]/24"
                >
                  <span className="truncate">{prop.label}</span>
                  <span className="text-[#ffdf1a] tabular-nums">@{prop.odds.toFixed(2)}</span>
                  <X className="h-3 w-3 shrink-0 text-[#00e701]" />
                </button>
              ))}
            </div>
          )}
          {limitNotice && (
            <p className="mt-1 text-[11px] font-bold text-[#ffdf1a]">{limitNotice}</p>
          )}
        </div>

        {/* Scrollable Props Grid */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-4">
          {(activeCategory === 'All' ? categories : [activeCategory]).map((category) => {
            const items = visibleProps.filter((p) => p.category === category)
            if (items.length === 0) return null
            return (
              <div key={category} className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-black tracking-wider text-[#ffdf1a] uppercase">
                    {category}
                  </h3>
                  <span className="text-[10px] font-bold text-[#7f9b8f]">{items.length} props</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {items.map((prop) => {
                    const active = selectedIds.includes(prop.id)
                    const dotColor =
                      prop.side === 'home'
                        ? fixture.home.primary
                        : prop.side === 'away'
                          ? fixture.away.primary
                          : '#ffdf1a'
                    return (
                      <button
                        key={prop.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleProp(prop)}
                        className={`flex min-w-0 items-center justify-between gap-2 rounded-xl border p-2.5 text-left transition ${
                          active
                            ? 'border-[#00e701] bg-gradient-to-r from-[#00e701]/24 via-[#0f3926] to-[#0b2319] shadow-[0_0_16px_rgba(0,231,1,0.2)]'
                            : 'border-[#253a31] bg-[#0b1813] hover:border-[#ffdf1a]/60 hover:bg-[#11261e]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: dotColor }}
                            />
                            <span className="truncate text-xs font-extrabold text-white">
                              {prop.label}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-[10px] font-semibold text-[#8ba89c]">
                              {prop.subLabel}
                            </span>
                            {prop.badge && (
                              <span className="shrink-0 rounded bg-[#ffdf1a]/15 px-1.5 py-0.5 text-[8px] font-black text-[#ffdf1a] uppercase">
                                {prop.badge}
                              </span>
                            )}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-black tabular-nums ${
                            active
                              ? 'bg-[#00e701] text-[#041d08]'
                              : 'bg-[#122a20] text-[#ffdf1a]'
                          }`}
                        >
                          {prop.odds.toFixed(2)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>

        {/* Sticky Footer: Live Correlated SGP Odds Calculator */}
        <div className="shrink-0 border-t border-[#00e701]/25 bg-[#07140f] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-extrabold tracking-wider text-[#9fb6ab] uppercase">
                  Correlated SGP Odds
                </span>
                {canSubmit && (
                  <span className="rounded-full border border-[#00e701]/35 bg-[#00e701]/12 px-2 py-0.5 text-[9px] font-black text-[#00e701]">
                    {sgpMath.correlationLabel}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex items-baseline gap-2">
                <span className="text-xl font-black text-[#ffdf1a] tabular-nums">
                  {canSubmit ? `${sgpMath.correlatedOdds.toFixed(2)}×` : '—'}
                </span>
                {canSubmit && sgpMath.rawOdds !== sgpMath.correlatedOdds && (
                  <span className="text-[11px] font-bold text-[#7f9b8f] line-through tabular-nums">
                    {sgpMath.rawOdds.toFixed(2)}×
                  </span>
                )}
                {canSubmit && (
                  <span className="text-[11px] font-bold text-[#9fb6ab] tabular-nums">
                    Implied {sgpMath.impliedProbPct}%
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => {
                if (!canSubmit) return
                onAddSgp(fixture, selectedProps, sgpMath.correlatedOdds, sgpMath.correlationLabel)
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-b from-[#00e701] to-[#00c74d] px-4 py-2.5 text-xs font-black text-[#041d08] shadow-[0_6px_20px_rgba(0,231,1,0.3)] transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40 sm:px-5 sm:text-sm"
            >
              <Ticket className="h-4 w-4" />
              {canSubmit
                ? `Add SGP to Practice Slip (${selectedProps.length})`
                : `Select ${Math.max(1, 2 - selectedProps.length)} More for SGP`}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  )
}

function FixtureCard({
  fixture,
  live,
  expanded,
  onToggleExpand,
  isTracked,
  isSecondaryTracked,
  multiViewEnabled,
  onTrackLive,
  onPinSecondary,
  onOpenBetBuilder,
  picks,
  onTogglePick,
}: {
  fixture: BaseFixture
  live: LiveFixtureState
  expanded: boolean
  onToggleExpand: () => void
  isTracked: boolean
  isSecondaryTracked: boolean
  multiViewEnabled: boolean
  onTrackLive: () => void
  onPinSecondary: () => void
  onOpenBetBuilder: () => void
  picks: SlipPick[]
  onTogglePick: (fixture: BaseFixture, opt: MarketOption) => void
}) {
  const fixturePicks = picks.filter((p) => p.fixtureId === fixture.id)
  const isSgpActive =
    fixturePicks.length >= 2 || fixturePicks.some((p) => p.option.group === 'sgp')
  const supportsBetBuilder = BET_BUILDER_SPORTS.has(fixture.sport) && !fixture.isOutright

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
          : isSecondaryTracked && fixture.status === 'live'
            ? 'border-[#ffdf1a]/60 ring-1 ring-[#ffdf1a]/20'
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
              SGP READY
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-bold">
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
              {multiViewEnabled && !isTracked && (
                <button
                  type="button"
                  onClick={onPinSecondary}
                  className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-extrabold transition ${
                    isSecondaryTracked
                      ? 'border-[#ffdf1a]/70 bg-[#ffdf1a]/15 text-[#ffdf1a]'
                      : 'border-white/15 bg-black/25 text-[#c7dfd4] hover:border-[#ffdf1a]/50 hover:text-white'
                  }`}
                >
                  <Columns2 className="h-3 w-3" />
                  {isSecondaryTracked ? 'Cam 2' : 'Pin #2'}
                </button>
              )}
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

          <div className="flex flex-wrap items-center gap-1.5">
            {supportsBetBuilder && (
              <button
                type="button"
                onClick={onOpenBetBuilder}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#00e701]/45 bg-[#00e701]/12 px-2.5 py-1 text-[11px] font-black text-[#00e701] transition hover:border-[#00e701] hover:bg-[#00e701]/22"
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>Bet Builder</span>
                <span className="hidden text-[#ffdf1a] sm:inline">(Player Props)</span>
              </button>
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
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#00e701]/20 bg-[#081510] px-3 py-2 text-[11px] text-[#9fb6ab]">
                  <span className="font-bold text-[#c7dfd4]">
                    Same-Game Parlay (SGP) Ready — combine picks from distinct market groups!
                  </span>
                  <div className="flex items-center gap-2">
                    {supportsBetBuilder && (
                      <button
                        type="button"
                        onClick={onOpenBetBuilder}
                        className="inline-flex items-center gap-1 rounded-md bg-[#00e701] px-2.5 py-1 text-[10px] font-black text-[#041d08] hover:brightness-110"
                      >
                        <SlidersHorizontal className="h-3 w-3" />
                        Bet Builder (Player Props)
                      </button>
                    )}
                    <span className="font-extrabold text-[#ffdf1a]">
                      {fixture.extraMarketsCount} Pro Outcomes
                    </span>
                  </div>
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
// Pro Bet Slip + Parlay Boost + 5+ Leg Insurance + Open Live Tickets + History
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
  rawParlayBoostPct: number
  parlayBoostPct: number
  boostedParlayOdds: number
  sgpLegCount: number
  insuranceEligible: boolean
  insuranceActive: boolean
  onToggleInsurance: () => void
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
  rawParlayBoostPct,
  parlayBoostPct,
  boostedParlayOdds,
  sgpLegCount,
  insuranceEligible,
  insuranceActive,
  onToggleInsurance,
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

                {effectiveMode === 'parlay' && picks.length >= 2 && picks.length < 5 && (
                  <p className="mt-2 flex items-center gap-1 text-[10px] font-bold text-cyan-300">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Add {5 - picks.length} more {5 - picks.length === 1 ? 'leg' : 'legs'} to unlock 1-Leg Miss Practice Bet Insurance!
                    </span>
                  </p>
                )}
              </div>
            )}

            {/* Selected Legs */}
            {picks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#ace0c7]/20 bg-[#0a1712] px-4 py-7 text-center">
                <Ticket className="mx-auto mb-2 h-6 w-6 text-[#14805e]" />
                <p className="text-xs font-bold text-[#c7dfd4]">Your Practice Slip is Empty</p>
                <p className="mt-1 text-[11px] text-[#9fb6ab]">
                  Tap any odds pill, launch Bet Builder Player Props, or copy a Hot Parlay in 1 click.
                </p>
              </div>
            ) : (
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {picks.map((pick) => {
                  const liveOdds = getLiveOdds(pick.fixtureId, pick.option)
                  const sameGame =
                    pick.option.group === 'sgp'
                    || picks.filter((p) => p.fixtureId === pick.fixtureId).length >= 2
                  return (
                    <div
                      key={pick.selectionKey}
                      className={`rounded-xl border bg-[#091511] p-2.5 text-xs ${
                        pick.option.group === 'sgp'
                          ? 'border-[#00e701]/40'
                          : 'border-[#ace0c7]/15'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[10px] font-semibold text-[#9fb6ab]">
                              {pick.fixtureLabel}
                            </span>
                            {sameGame && (
                              <span className="shrink-0 rounded bg-[#ffdf1a]/15 px-1.5 py-0.5 text-[9px] font-black text-[#ffdf1a]">
                                {pick.option.group === 'sgp' ? 'BET BUILDER SGP' : 'SGP'}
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

                      {pick.option.sgpLegs && pick.option.sgpLegs.length > 0 && (
                        <ul className="mt-1.5 space-y-0.5 border-t border-white/8 pt-1.5 text-[10px] text-[#c7dfd4]">
                          {pick.option.sgpLegs.map((sub) => (
                            <li key={sub.id} className="flex items-center justify-between gap-2">
                              <span className="truncate">• {sub.label}</span>
                              <span className="shrink-0 text-[#9fb6ab] tabular-nums">
                                @{sub.odds.toFixed(2)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}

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

            {/* 5+ Leg Practice Bet Insurance Toggle */}
            {insuranceEligible && (
              <div
                className={`rounded-xl border p-2.5 transition ${
                  insuranceActive
                    ? 'border-cyan-400/70 bg-gradient-to-r from-cyan-500/15 via-[#0b2728] to-[#0a1d1c] shadow-[0_0_18px_rgba(34,211,238,0.18)]'
                    : 'border-cyan-400/25 bg-[#091819]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${
                        insuranceActive
                          ? 'bg-cyan-400 text-[#052329]'
                          : 'bg-cyan-400/15 text-cyan-300'
                      }`}
                    >
                      <ShieldCheck className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-black text-white">
                        Practice Bet Insurance
                      </p>
                      <p className="truncate text-[10px] font-bold text-cyan-300">
                        1-Leg Miss Refund · 100% Practice GC Back
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={insuranceActive}
                    aria-label="Toggle Practice Bet Insurance (1-Leg Miss Refund)"
                    onClick={onToggleInsurance}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition ${
                      insuranceActive
                        ? 'border-cyan-300 bg-cyan-400'
                        : 'border-white/20 bg-[#152a2b]'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        insuranceActive ? 'translate-x-5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
                <p className="mt-1.5 text-[10px] text-[#9fb6ab]">
                  {insuranceActive
                    ? `Shield ON: Boost adjusted +${rawParlayBoostPct}% → +${parlayBoostPct}%. If 1 leg misses, 100% GC stake is refunded!`
                    : `Opt-in to protect this ${picks.length}-leg parlay (-${INSURANCE_BOOST_TRADEOFF_PCT}% boost tradeoff for 1-leg miss refund).`}
                </p>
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
                      <span>
                        Parlay Boost (+{parlayBoostPct}%{insuranceActive ? ' Insured' : ''})
                      </span>
                      <strong className="tabular-nums">{formatMultiplier(boostedParlayOdds)}</strong>
                    </div>
                  )}
                  {insuranceActive && (
                    <div className="flex justify-between text-cyan-300">
                      <span className="inline-flex items-center gap-1 font-bold">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Bet Insurance Shield
                      </span>
                      <strong className="tabular-nums">1-Miss Refund</strong>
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
                        <div className="flex flex-wrap items-center gap-1.5">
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
                          {ticket.insured && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-cyan-400/18 px-1.5 py-0.5 text-[9px] font-black text-cyan-300">
                              <ShieldCheck className="h-2.5 w-2.5" />
                              Insured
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
                          let currentQuote = st?.oddsMap[leg.selectionKey]?.odds ?? leg.lockedOdds
                          if (leg.marketGroup === 'sgp' && st && fix?.primaryOptions[0]) {
                            const pOpt = fix.primaryOptions[0]
                            const livePrimary = st.oddsMap[selectionKeyFor(fix.id, pOpt)]?.odds ?? pOpt.odds
                            const driftRatio = clamp(livePrimary / Math.max(1.06, pOpt.odds), 0.84, 1.18)
                            currentQuote = round2(leg.lockedOdds * driftRatio)
                          }
                          const legWinning = currentQuote <= leg.lockedOdds * 0.99
                          return (
                            <div
                              key={leg.selectionKey}
                              className="rounded-lg bg-[#10221a] px-2.5 py-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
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
                              {leg.sgpLegs && leg.sgpLegs.length > 0 && (
                                <p className="mt-1 truncate border-t border-white/6 pt-1 text-[9px] text-[#9fb6ab]">
                                  {leg.sgpLegs.map((s) => s.label).join(' · ')}
                                </p>
                              )}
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
                              : slip.outcome === 'insured-refund'
                                ? 'bg-cyan-400/20 text-cyan-300'
                                : slip.outcome === 'cashed-out'
                                  ? 'bg-[#ffdf1a]/20 text-[#ffdf1a]'
                                  : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {slip.outcome === 'cashed-out'
                            ? 'Cashout'
                            : slip.outcome === 'insured-refund'
                              ? 'Insured'
                              : slip.outcome}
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
                          : slip.outcome === 'insured-refund'
                            ? 'text-cyan-300'
                            : slip.outcome === 'cashed-out'
                              ? 'text-[#ffdf1a]'
                              : 'text-[#9fb6ab]'
                      }`}
                    >
                      {slip.outcome === 'won' && <CheckCircle2 className="h-3.5 w-3.5" />}
                      {slip.outcome === 'insured-refund' && <ShieldCheck className="h-3.5 w-3.5" />}
                      {slip.outcome === 'insured-refund'
                        ? `↩ ${formatCompactGc(slip.payout)}`
                        : slip.payout > 0
                          ? `+${formatCompactGc(slip.payout)}`
                          : `-${formatCompactGc(slip.stake)}`}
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
// Main Page Component — GamPo Virtual Practice Sportsbook Pro Arena 2.0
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

  // UI interactions — Pro Arena 2.0
  const [searchQuery, setSearchQuery] = useState('')
  const [trackedLiveId, setTrackedLiveId] = useState<string>('soc-live-1')
  const [secondaryLiveId, setSecondaryLiveId] = useState<string>('bball-live-1')
  const [multiViewEnabled, setMultiViewEnabled] = useState(false)
  const [trackerTab, setTrackerTab] = useState<TrackerSubTab>('radar')
  const [radarCollapsed, setRadarCollapsed] = useState(false)
  const [hotParlaysCollapsed, setHotParlaysCollapsed] = useState(false)
  const [copiedParlayId, setCopiedParlayId] = useState<string | null>(null)
  const [betBuilderFixtureId, setBetBuilderFixtureId] = useState<string | null>(null)
  const [expandedFixtures, setExpandedFixtures] = useState<Record<string, boolean>>({})
  const [slipsHighlighted, setSlipsHighlighted] = useState(false)
  const [mobileSlipOpen, setMobileSlipOpen] = useState(false)

  // Bet Slip + Parlay Insurance + Open Tickets + Settled History
  const [slipTab, setSlipTab] = useState<SlipTab>('slip')
  const [picks, setPicks] = useState<SlipPick[]>([])
  const [slipMode, setSlipMode] = useState<SlipMode>('parlay')
  const [betInsuranceEnabled, setBetInsuranceEnabled] = useState(false)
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

  // Escape closes Bet Builder modal or mobile drawer
  useEffect(() => {
    if (!mobileSlipOpen && !betBuilderFixtureId) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (betBuilderFixtureId) setBetBuilderFixtureId(null)
        else setMobileSlipOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileSlipOpen, betBuilderFixtureId])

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

  // Live odds lookup helper (supports both catalog markets & Bet Builder SGP live drift)
  const getLiveOdds = useCallback(
    (fixtureId: string, option: MarketOption): number => {
      const key = selectionKeyFor(fixtureId, option)
      const direct = liveStates[fixtureId]?.oddsMap[key]?.odds
      if (direct !== undefined) return direct
      if (option.group === 'sgp') {
        const fix = fixturesById[fixtureId]
        const primaryOpt = fix?.primaryOptions[0]
        if (fix && primaryOpt) {
          const livePrimary = liveStates[fixtureId]?.oddsMap[selectionKeyFor(fixtureId, primaryOpt)]?.odds ?? primaryOpt.odds
          const ratio = clamp(livePrimary / Math.max(1.06, primaryOpt.odds), 0.84, 1.18)
          return round2(clamp(option.odds * ratio, 1.15, 250))
        }
      }
      return option.odds
    },
    [liveStates, fixturesById],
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

  // Add Correlated Same-Game Parlay from Bet Builder Modal
  const handleAddSgpFromBuilder = useCallback(
    (
      fixture: BaseFixture,
      selectedProps: BetBuilderProp[],
      correlatedOdds: number,
      correlationLabel: string,
    ) => {
      const sig = fnv1a32(selectedProps.map((p) => p.id).sort().join('|')).toString(36)
      const sgpOption: MarketOption = {
        id: `bb-${sig}`,
        label: `Bet Builder SGP (${selectedProps.length} Props)`,
        odds: correlatedOdds,
        group: 'sgp',
        groupTitle: `Bet Builder · ${correlationLabel}`,
        sgpCorrelationLabel: correlationLabel,
        sgpLegs: selectedProps.map((p) => ({
          id: p.id,
          category: p.category,
          label: p.label,
          odds: p.odds,
        })),
      }
      const key = selectionKeyFor(fixture.id, sgpOption)
      const fixtureLabel = `${fixture.home.name} vs ${fixture.away.name}`
      const nextPick: SlipPick = {
        selectionKey: key,
        fixtureId: fixture.id,
        sport: fixture.sport,
        league: fixture.league,
        fixtureLabel,
        option: sgpOption,
        isHomeLeaning: selectedProps.filter((p) => p.side === 'home').length >= selectedProps.filter((p) => p.side === 'away').length,
      }

      playSound('win')
      setPicks((current) => {
        const filtered = current.filter(
          (item) => !(item.fixtureId === fixture.id && item.option.group === 'sgp'),
        )
        return [...filtered, nextPick]
      })
      const defaultStake = balance >= 1_000_000 ? '10000' : '50'
      setSingleStakes((prev) => ({ ...prev, [key]: parlayStake || defaultStake }))
      setSlipTab('slip')
      setBetBuilderFixtureId(null)
      setNotice({
        text: `Added ${selectedProps.length}-leg Bet Builder SGP (${correlatedOdds.toFixed(2)}×) for ${fixture.home.short} vs ${fixture.away.short}!`,
        tone: 'win',
      })
    },
    [balance, parlayStake],
  )

  // 1-Click Copy Community Hot Parlay into Bet Slip
  const handleCopyHotParlay = useCallback(
    (preset: HotParlayPreset) => {
      const defaultStake = balance >= 1_000_000 ? '10000' : '50'
      const resolvedPicks: SlipPick[] = []
      const stakeUpdates: Record<string, string> = {}

      for (const ref of preset.legs) {
        const fix = fixturesById[ref.fixtureId]
        if (!fix) continue
        const opt = allOptionsOf(fix).find((o) => o.group === ref.group && o.id === ref.optionId)
        if (!opt) continue
        const key = selectionKeyFor(fix.id, opt)
        const isHomeLeaning =
          opt.id === 'home' || opt.id.includes('-h') || opt.label.includes(fix.home.name)
        resolvedPicks.push({
          selectionKey: key,
          fixtureId: fix.id,
          sport: fix.sport,
          league: fix.league,
          fixtureLabel: `${fix.home.name} vs ${fix.away.name}`,
          option: opt,
          isHomeLeaning,
        })
        stakeUpdates[key] = parlayStake || defaultStake
      }

      if (resolvedPicks.length === 0) return
      playSound('chip')
      setPicks(resolvedPicks)
      setSlipMode('parlay')
      setSlipTab('slip')
      setSingleStakes((prev) => ({ ...prev, ...stakeUpdates }))
      setCopiedParlayId(preset.id)
      setNotice({
        text: `Copied "${preset.title}" (${resolvedPicks.length} legs) into your Practice Bet Slip${resolvedPicks.length >= 5 ? ' — 5+ Leg Insurance unlocked!' : '!'}`,
        tone: 'win',
      })
      window.setTimeout(() => {
        setCopiedParlayId((curr) => (curr === preset.id ? null : curr))
      }, 1800)
    },
    [fixturesById, balance, parlayStake],
  )

  // Slip Math + Parlay Boost + SGP Adjustment + 5+ Leg Insurance Tradeoff
  const effectiveMode: SlipMode = picks.length <= 1 ? 'singles' : slipMode
  const insuranceEligible = effectiveMode === 'parlay' && picks.length >= 5
  const insuranceActive = insuranceEligible && betInsuranceEnabled

  const { baseParlayOdds, rawParlayBoostPct, parlayBoostPct, boostedParlayOdds, sgpLegCount } =
    useMemo(() => {
      if (picks.length === 0) {
        return {
          baseParlayOdds: 1,
          rawParlayBoostPct: 0,
          parlayBoostPct: 0,
          boostedParlayOdds: 1,
          sgpLegCount: 0,
        }
      }
      const rawProduct = picks.reduce((acc, p) => acc * getLiveOdds(p.fixtureId, p.option), 1)
      const fixtureCounts = new Map<string, number>()
      let builderSgpCards = 0
      for (const p of picks) {
        fixtureCounts.set(p.fixtureId, (fixtureCounts.get(p.fixtureId) ?? 0) + 1)
        if (p.option.group === 'sgp') builderSgpCards += 1
      }
      let extraSameGameLegs = 0
      for (const count of fixtureCounts.values()) {
        if (count > 1) extraSameGameLegs += count - 1
      }
      const sgpFactor = extraSameGameLegs > 0 ? Math.pow(0.95, extraSameGameLegs) : 1
      const base = round2(Math.max(1.05, rawProduct * sgpFactor))
      const rawBoost = effectiveMode === 'parlay' ? getParlayBoostPct(picks.length) : 0
      const effectiveBoost = insuranceActive
        ? Math.max(0, rawBoost - INSURANCE_BOOST_TRADEOFF_PCT)
        : rawBoost
      const boosted = round2(base * (1 + effectiveBoost / 100))
      return {
        baseParlayOdds: base,
        rawParlayBoostPct: rawBoost,
        parlayBoostPct: effectiveBoost,
        boostedParlayOdds: boosted,
        sgpLegCount: extraSameGameLegs + builderSgpCards,
      }
    }, [picks, getLiveOdds, effectiveMode, insuranceActive])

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
        let currentOdds = st?.oddsMap[leg.selectionKey]?.odds ?? leg.lockedOdds
        if (leg.marketGroup === 'sgp' && st) {
          const fix = fixturesById[leg.fixtureId]
          const primaryOpt = fix?.primaryOptions[0]
          if (fix && primaryOpt) {
            const livePrimary = st.oddsMap[selectionKeyFor(fix.id, primaryOpt)]?.odds ?? primaryOpt.odds
            const driftRatio = clamp(livePrimary / Math.max(1.06, primaryOpt.odds), 0.84, 1.18)
            currentOdds = round2(leg.lockedOdds * driftRatio)
          }
        }
        const ratio = clamp(leg.lockedOdds / Math.max(1.04, currentOdds), 0.25, 2.2)
        ratioProduct *= ratio
      }
      const boostLift = 1 + (ticket.boostPct / 100) * 0.35
      const rawValue = ticket.stake * ratioProduct * boostLift * 0.96
      const floorMin = ticket.insured
        ? Math.max(1, ticket.stake * 0.28)
        : Math.max(1, ticket.stake * 0.14)
      const cashoutGc = round2(clamp(rawValue, floorMin, ticket.potentialPayout * 0.94))
      const deltaGc = round2(cashoutGc - ticket.stake)
      const trend: OddsDrift =
        cashoutGc > ticket.lastCashout + 0.25
          ? 'up'
          : cashoutGc < ticket.lastCashout - 0.25
            ? 'down'
            : 'flat'
      return { cashoutGc, deltaGc, trend }
    },
    [liveStates, fixturesById],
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
          sgpLegs: p.option.sgpLegs,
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
        insured: insuranceActive,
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
              sgpLegs: p.option.sgpLegs,
            },
          ],
          stake: legStake,
          baseOdds: locked,
          boostPct: 0,
          boostedOdds: locked,
          potentialPayout: round2(legStake * locked),
          sgpApplied: p.option.group === 'sgp',
          insured: false,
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
      text: `Placed ${created.length} live practice ${created.length === 1 ? 'ticket' : 'tickets'} (${formatCompactGc(totalSlipStake)})${insuranceActive ? ' with 1-Leg Miss Insurance' : ''}. Watch Early Cashout tick live!`,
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
          insured: ticket.insured,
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

  // Fast-Forward Settle an Open Live Ticket using provably-fair nextFloat RNG (+ Insurance 1-Leg Miss Refund!)
  const settleOpenTicketById = (ticket: OpenTicket): SettledSlip => {
    const legOdds = ticket.legs.map(
      (leg) => liveStates[leg.fixtureId]?.oddsMap[leg.selectionKey]?.odds ?? leg.lockedOdds,
    )

    if (ticket.mode === 'parlay' && ticket.insured && ticket.legs.length >= 5) {
      const { hits, misses } = evaluateParlayLegsWithNextFloat(legOdds, `sportsbook:ff:${ticket.id}`)
      if (misses === 0) {
        const payout = ticket.potentialPayout
        creditReturn(payout, 'guess', {
          sportsbook: true,
          mode: ticket.mode,
          legs: ticket.legs.length,
          boostPct: ticket.boostPct,
          insured: true,
          multiplier: ticket.boostedOdds,
        })
        return {
          id: `hist-${ticket.id}`,
          mode: ticket.mode,
          legs: ticket.legs.length,
          stake: ticket.stake,
          odds: ticket.boostedOdds,
          boostPct: ticket.boostPct,
          payout,
          outcome: 'won',
          insured: true,
          summary: ticket.legs.map((l) => l.label).join(' + '),
          time: formatTimeNow(),
        }
      }
      if (misses === 1) {
        const refund = ticket.stake
        creditReturn(refund, 'guess', {
          sportsbook: true,
          mode: 'parlay-insured-refund',
          legs: ticket.legs.length,
          hits,
          multiplier: 1,
        })
        return {
          id: `hist-${ticket.id}`,
          mode: ticket.mode,
          legs: ticket.legs.length,
          stake: ticket.stake,
          odds: ticket.boostedOdds,
          boostPct: ticket.boostPct,
          payout: refund,
          outcome: 'insured-refund',
          insured: true,
          summary: `${hits}/${ticket.legs.length} hit · ${ticket.legs.map((l) => l.label).join(' + ')}`,
          time: formatTimeNow(),
        }
      }
      return {
        id: `hist-${ticket.id}`,
        mode: ticket.mode,
        legs: ticket.legs.length,
        stake: ticket.stake,
        odds: ticket.boostedOdds,
        boostPct: ticket.boostPct,
        payout: 0,
        outcome: 'lost',
        insured: true,
        summary: `${hits}/${ticket.legs.length} hit · ${ticket.legs.map((l) => l.label).join(' + ')}`,
        time: formatTimeNow(),
      }
    }

    const liveCombined = legOdds.reduce((acc, o) => acc * o, 1)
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
      insured: ticket.insured,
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
    } else if (record.outcome === 'insured-refund') {
      playSound('cashout')
      setNotice({
        text: `Practice Bet Insurance triggered! Exactly 1 leg missed — refunded 100% Practice GC stake (${formatCredits(record.payout)})!`,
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
    const insuredCount = records.filter((r) => r.outcome === 'insured-refund').length
    setOpenTickets([])
    setSettledSlips((prev) => [...records, ...prev].slice(0, 16))
    if (wonCount > 0 || insuredCount > 0) {
      playSound('win')
      setNotice({
        text: `Settled ${records.length} tickets: ${wonCount} landed${insuredCount > 0 ? `, ${insuredCount} insured refund(s)` : ''} for ${formatCredits(totalPayout)} total returned!`,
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

  // Action (b): Instant Settle Practice Slip (preserves classic immediate flow + wires 5+ Leg Insurance!)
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

      if (insuranceActive) {
        const legOdds = picks.map((p) => getLiveOdds(p.fixtureId, p.option))
        const { hits, misses, total } = evaluateParlayLegsWithNextFloat(
          legOdds,
          `sportsbook:parlay-ins:${ticketSeqRef.current}`,
        )
        let outcome: SettledSlip['outcome'] = 'lost'
        let payout = 0

        if (misses === 0) {
          outcome = 'won'
          payout = round2(parlayStakeNum * boostedParlayOdds)
          creditReturn(payout, 'guess', {
            sportsbook: true,
            mode: 'parlay',
            legs: total,
            boostPct: parlayBoostPct,
            insured: true,
            multiplier: boostedParlayOdds,
          })
          playSound(boostedParlayOdds >= 6 ? 'bigwin' : 'win')
          setNotice({
            text: `${total}-leg Insured Parlay swept ${total}/${total}! Returned ${formatCredits(payout)} (${formatMultiplier(boostedParlayOdds)}).`,
            tone: 'win',
          })
        } else if (misses === 1) {
          outcome = 'insured-refund'
          payout = parlayStakeNum
          creditReturn(payout, 'guess', {
            sportsbook: true,
            mode: 'parlay-insured-refund',
            legs: total,
            hits,
            multiplier: 1,
          })
          playSound('cashout')
          setNotice({
            text: `Practice Bet Insurance activated! ${hits}/${total} legs hit (1-leg miss) — 100% Practice GC stake (${formatCredits(payout)}) refunded!`,
            tone: 'win',
          })
        } else {
          playSound('lose')
          setNotice({
            text: `${total}-leg Insured Parlay settled: ${hits}/${total} hit (${misses} missed — Insurance covers 1-leg misses).`,
            tone: 'neutral',
          })
        }

        setSettledSlips((prev) =>
          [
            {
              id: `slip-${Date.now()}-${ticketSeqRef.current++}`,
              mode: 'parlay' as const,
              legs: total,
              stake: parlayStakeNum,
              odds: boostedParlayOdds,
              boostPct: parlayBoostPct,
              payout,
              outcome,
              insured: true,
              summary: `${hits}/${total} hit · ${picks.map((p) => p.option.label).join(' + ')}`,
              time: nowLabel,
            },
            ...prev,
          ].slice(0, 16),
        )
      } else {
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
      }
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
    rawParlayBoostPct,
    parlayBoostPct,
    boostedParlayOdds,
    sgpLegCount,
    insuranceEligible,
    insuranceActive,
    onToggleInsurance: () => {
      playSound('click')
      setBetInsuranceEnabled((prev) => !prev)
    },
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

  const betBuilderFixture = betBuilderFixtureId ? fixturesById[betBuilderFixtureId] ?? null : null
  const betBuilderLive = betBuilderFixture
    ? liveStates[betBuilderFixture.id] ?? createInitialLiveState(betBuilderFixture, epochAnchorRef.current)
    : null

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
                Pro Live Arena 2.0 &amp; Odds Board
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
                  Bet Builder · 2-Match Split
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/35 bg-cyan-400/12 px-2.5 py-0.5 text-[10px] font-black text-cyan-300">
                  <ShieldCheck className="h-3 w-3" />
                  5+ Leg Practice Insurance
                </span>
              </div>
              <h2 className="mt-2 text-xl font-black tracking-tight text-white sm:text-2xl">
                6-Sport Live Radar, Player Props Bet Builder &amp; Boosted Parlays
              </h2>
              <p className="mt-1 text-xs leading-5 text-[#c7dfd4]">
                Virtual practice credits (GC) only — deterministic odds sparklines, Correlated SGP Player Props, 2-Match Split-Screen, and Early Cashout simulation.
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

        {/* Main 2-Column Arena: Live Radar + Hot Parlays + League Board (Left) | Sticky Bet Slip (Right) */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          {/* Left Column */}
          <div className="min-w-0 space-y-4">
            {/* Interactive Live Match Tracker, Odds Chart, Box Score & 2-Match Split */}
            <div ref={trackerRef} className="scroll-mt-20">
              <LiveMatchTrackerCard
                liveFixtures={liveFixtures}
                selectedId={trackedLiveId}
                secondaryId={secondaryLiveId}
                multiViewEnabled={multiViewEnabled}
                onToggleMultiView={() => {
                  playSound('click')
                  setMultiViewEnabled((prev) => !prev)
                  setRadarCollapsed(false)
                }}
                onSelectFixture={(id) => {
                  playSound('click')
                  if (id === secondaryLiveId) {
                    setSecondaryLiveId(trackedLiveId)
                  }
                  setTrackedLiveId(id)
                  setRadarCollapsed(false)
                }}
                onSelectSecondaryFixture={(id) => {
                  playSound('click')
                  if (id === trackedLiveId) {
                    setTrackedLiveId(secondaryLiveId)
                  }
                  setSecondaryLiveId(id)
                }}
                trackerTab={trackerTab}
                onChangeTrackerTab={(tab) => {
                  playSound('click')
                  setTrackerTab(tab)
                }}
                liveStates={liveStates}
                collapsed={radarCollapsed}
                onToggleCollapsed={() => {
                  playSound('click')
                  setRadarCollapsed((prev) => !prev)
                }}
                picks={picks}
                onTogglePick={togglePick}
                onOpenBetBuilder={(fixtureId) => {
                  playSound('click')
                  setBetBuilderFixtureId(fixtureId)
                }}
                anchor={epochAnchorRef.current}
                simTick={simTick}
              />
            </div>

            {/* Community Hot Parlays Strip (1-Click Copy Slip) */}
            <HotParlaysStrip
              presets={HOT_PARLAY_PRESETS}
              fixturesById={fixturesById}
              getLiveOdds={getLiveOdds}
              collapsed={hotParlaysCollapsed}
              onToggleCollapsed={() => {
                playSound('click')
                setHotParlaysCollapsed((prev) => !prev)
              }}
              copiedId={copiedParlayId}
              onCopyParlay={handleCopyHotParlay}
            />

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
                          isSecondaryTracked={multiViewEnabled && secondaryLiveId === fixture.id}
                          multiViewEnabled={multiViewEnabled}
                          onTrackLive={() => {
                            playSound('click')
                            if (fixture.id === secondaryLiveId) {
                              setSecondaryLiveId(trackedLiveId)
                            }
                            setTrackedLiveId(fixture.id)
                            setRadarCollapsed(false)
                            trackerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
                          }}
                          onPinSecondary={() => {
                            playSound('click')
                            if (fixture.id !== trackedLiveId) {
                              setSecondaryLiveId(fixture.id)
                              setMultiViewEnabled(true)
                              setRadarCollapsed(false)
                              trackerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
                            }
                          }}
                          onOpenBetBuilder={() => {
                            playSound('click')
                            setBetBuilderFixtureId(fixture.id)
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
                  ? `Parlay ${boostedParlayOdds.toFixed(2)}×${parlayBoostPct > 0 ? ` (+${parlayBoostPct}% Boost)` : ''}${insuranceActive ? ' · Shield' : ''}`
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

      {/* Interactive Same-Game Bet Builder & Player Props Modal */}
      <AnimatePresence>
        {betBuilderFixture && betBuilderLive && (
          <BetBuilderModal
            key={betBuilderFixture.id}
            fixture={betBuilderFixture}
            live={betBuilderLive}
            onClose={() => setBetBuilderFixtureId(null)}
            onAddSgp={handleAddSgpFromBuilder}
          />
        )}
      </AnimatePresence>
    </main>
  )
}
