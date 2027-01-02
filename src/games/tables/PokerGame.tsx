import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Award,
  Brain,
  Calculator,
  ChevronDown,
  ChevronRight,
  Coins,
  Crown,
  Flame,
  Grid3X3,
  History,
  Layers,
  LogOut,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Target,
  Trash2,
  Trophy,
  Users,
  Vibrate,
  X,
  Zap,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { nextFloat, shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic, useHapticsStore } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'
import {
  AI_ARCHETYPES,
  BLIND_LEVELS,
  HERO_SEAT_INDEX,
  TOURNAMENT_TIERS,
  applyTournamentAction,
  computeHeroIcmEquity,
  createTournamentState,
  getCurrentBlindLevel,
  getHandsUntilNextLevel,
  getNextBlindLevel,
  getTournamentPushFoldAdvice,
  loadSngCareerStats,
  postBlindsAndAntes,
  recordSngFinish,
  saveSngCareerStats,
  stepNextAiTurn,
  type SngCareerStats,
  type TournamentActionKind,
  type TournamentState,
  type TournamentTier,
} from '../../core/pokerTournament'
import {
  ALL_169_HANDS,
  buildRangeMatrix,
  calculateIcm,
  canonicalizeHand,
  combosForHandCode,
  computeEquityVsRange,
  EXPLOIT_MODES,
  formatScenarioLabel,
  generateTrainingSpot,
  getAvailableScenarios,
  getCachedDatasets,
  getGtoAdvice,
  gradeDecision,
  gradeTrainingAnswer,
  ICM_PRESETS,
  loadGtoDatasets,
  normalizeCardCode,
  POKER_POSITIONS,
  POSTFLOP_TEXTURE_PRESETS,
  RANK_ORDER as GTO_RANK_ORDER,
  solvePostflopSpot,
  summarizeSessionGrades,
  type DecisionGrade,
  type DecisionGradeTier,
  type ExploitMode,
  type GradedDecisionEntry,
  type GtoAdvice,
  type GtoStreet,
  type HandHistoryRecord,
  type PokerPosition,
  type PostflopDataset,
  type PostflopPosition,
  type PostflopPotType,
  type PreflopDataset,
  type RangeMatrixCell,
  type TrainingAction,
  type TrainingGradeResult,
  type TrainingSpot,
  type TrainingSpotFilter,
} from '../../core/pokerGto'
// @ts-expect-error pokersolver ships without TypeScript declarations
import pokerSolver from 'pokersolver'

export type PokerSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export interface PokerCard {
  rank: string
  suit: PokerSuit
}

export type PokerStreet = 'idle' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown'
type StudioMode = 'table' | 'tournament' | 'solver' | 'trainer' | 'icm'
type SolverSubView = 'both' | 'preflop' | 'postflop'

interface BotSeat {
  id: number
  name: string
  avatar: string
  cards: PokerCard[]
  folded: boolean
  lastAction: string
  stack: number
  handName?: string
  isWinner?: boolean
}

interface TrainerStats {
  total: number
  optimal: number
  acceptable: number
  inaccuracy: number
  blunder: number
  streak: number
  bestStreak: number
  evLossBb: number
  byStreet: Record<'preflop' | 'flop' | 'turn', { total: number; good: number }>
}

const SUITS: PokerSuit[] = ['clubs', 'diamonds', 'hearts', 'spades']
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']
const SHORT_SUIT: Record<PokerSuit, string> = { clubs: 'c', diamonds: 'd', hearts: 'h', spades: 's' }
const SHORT_TO_LONG_SUIT: Record<string, PokerSuit> = {
  c: 'clubs',
  d: 'diamonds',
  h: 'hearts',
  s: 'spades',
}
const SUIT_SYMBOL: Record<PokerSuit, string> = { spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣' }
const RANK_ORDER = '23456789TJQKA'

const PICKER_SUITS: readonly { short: 's' | 'h' | 'd' | 'c'; symbol: string; isRed: boolean }[] = [
  { short: 's', symbol: '♠', isRed: false },
  { short: 'h', symbol: '♥', isRed: true },
  { short: 'd', symbol: '♦', isRed: true },
  { short: 'c', symbol: '♣', isRed: false },
] as const

export const POKER_BOT_PROFILES = [
  { id: 0, name: 'Elena', avatar: '/assets/games/poker/poker-avatar-1.webp' },
  { id: 1, name: 'Marcus', avatar: '/assets/games/poker/poker-avatar-2.webp' },
  { id: 2, name: 'Sora', avatar: '/assets/games/poker/poker-avatar-3.webp' },
  { id: 3, name: 'Viktor', avatar: '/assets/games/poker/poker-avatar-4.webp' },
  { id: 4, name: 'Nadia', avatar: '/assets/games/poker/poker-avatar-5.webp' },
] as const

const STREETS: readonly PokerStreet[] = ['preflop', 'flop', 'turn', 'river', 'showdown']
const STAKE_PRESETS = [10, 25, 50, 100] as const

function seatToHeroPosition(dealerSeat: number): PokerPosition {
  const offset = (5 - (dealerSeat % 6) + 6) % 6
  const map: PokerPosition[] = ['BTN', 'SB', 'BB', 'UTG', 'MP', 'CO']
  return map[offset] ?? 'BTN'
}

function makeDeck(): PokerCard[] {
  return shuffle(
    'poker:deck',
    SUITS.flatMap((suit) => RANKS.map((rank) => ({ rank, suit }))),
  )
}

function toSolverCards(cards: readonly PokerCard[]): string[] {
  return cards.map((card) => `${card.rank === '10' ? 'T' : card.rank}${SHORT_SUIT[card.suit]}`)
}

function codeToPokerCard(code: string): PokerCard {
  const norm = normalizeCardCode(code) ?? 'As'
  return {
    rank: norm[0],
    suit: SHORT_TO_LONG_SUIT[norm[1]] ?? 'spades',
  }
}

function solveHand(cards: readonly PokerCard[]): { rank: number; name: string; descr?: string } {
  const solved = (
    pokerSolver as { Hand: { solve: (c: string[]) => { rank: number; name: string; descr?: string } } }
  ).Hand.solve(toSolverCards(cards))
  return solved
}

export function describePokerStrength(hero: readonly PokerCard[], board: readonly PokerCard[]): string {
  if (hero.length < 2) return 'Ready to Deal'
  const all = [...hero, ...board]
  if (all.length < 5) {
    const [a, b] = hero
    if (a.rank === b.rank) return `Pocket ${a.rank === 'T' ? '10' : a.rank}s`
    const suited = a.suit === b.suit
    const diff = Math.abs(RANK_ORDER.indexOf(a.rank) - RANK_ORDER.indexOf(b.rank))
    if (suited && diff === 1) return 'Suited Connectors'
    if (suited) return 'Suited High Cards'
    if (a.rank === 'A' || b.rank === 'A') return 'Ace High'
    return 'Pre-Flop Hand'
  }
  try {
    const solved = solveHand(all)
    if (board.length < 5) {
      const suitCounts = new Map<PokerSuit, number>()
      all.forEach((c) => suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1))
      const hasFlushDraw = Array.from(suitCounts.values()).some((cnt) => cnt === 4) && !solved.name.includes('Flush')
      if (hasFlushDraw) return `${solved.name} · Flush Draw`
    }
    return solved.name
  } catch {
    return 'High Card'
  }
}

function formatSngTierName(name: string): string {
  return name.replace(/\bPractice\b\s*/gi, '').replace(/\s+/g, ' ').trim()
}

function botActionBadgeTone(action: string): string {
  const upper = action.toUpperCase()
  if (upper.startsWith('FOLD')) return 'border-[#ed4163]/60 bg-[#ed4163]/20 text-[#ff8fa3]'
  if (upper.startsWith('RAISE') || upper.startsWith('BB') || upper.startsWith('SB'))
    return 'border-[#ffce00]/65 bg-[#ffce00]/20 text-[#ffce00]'
  if (upper.startsWith('CALL')) return 'border-[#00e701]/60 bg-[#00e701]/18 text-[#00e701]'
  if (upper.startsWith('CHECK')) return 'border-[#1475e1]/65 bg-[#1475e1]/20 text-[#7cc4ff]'
  return 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
}

function gradeBadgeClass(grade: DecisionGradeTier): string {
  switch (grade) {
    case 'Optimal':
      return 'border-[#00e701]/50 bg-[#00e701]/15 text-[#00e701]'
    case 'Acceptable':
      return 'border-[#1475e1]/50 bg-[#1475e1]/15 text-[#7cc4ff]'
    case 'Inaccuracy':
      return 'border-[#ffce00]/55 bg-[#ffce00]/15 text-[#ffce00]'
    case 'Blunder':
      return 'border-[#ed4163]/60 bg-[#ed4163]/18 text-[#ff8fa3]'
  }
}

function formatCodeBadge(code: string): { text: string; isRed: boolean } {
  const rank = code[0] === 'T' ? '10' : code[0]
  const suit = code[1]
  const symbol = suit === 's' ? '♠' : suit === 'h' ? '♥' : suit === 'd' ? '♦' : '♣'
  return { text: `${rank}${symbol}`, isRed: suit === 'h' || suit === 'd' }
}

const VILLAIN_RANGE_PRESETS: ReadonlyArray<{
  id: 'utg-open' | 'btn-open' | '3bet-polar' | 'all-hands' | 'clear'
  label: string
  hands: readonly string[]
}> = [
  {
    id: 'utg-open',
    label: 'UTG Open',
    hands: [
      'AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', '66', '55',
      'AKs', 'AQs', 'AJs', 'ATs', 'A5s', 'A4s',
      'KQs', 'KJs', 'KTs', 'QJs', 'QTs', 'JTs', 'T9s', '98s',
      'AKo', 'AQo', 'AJo', 'ATo', 'KQo',
    ],
  },
  {
    id: 'btn-open',
    label: 'BTN Open',
    hands: [
      'AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', '66', '55', '44', '33', '22',
      'AKs', 'AQs', 'AJs', 'ATs', 'A9s', 'A8s', 'A7s', 'A6s', 'A5s', 'A4s', 'A3s', 'A2s',
      'KQs', 'KJs', 'KTs', 'K9s', 'K8s', 'K7s', 'K6s', 'K5s',
      'QJs', 'QTs', 'Q9s', 'Q8s', 'JTs', 'J9s', 'J8s',
      'T9s', 'T8s', '98s', '97s', '87s', '86s', '76s', '65s', '54s',
      'AKo', 'AQo', 'AJo', 'ATo', 'A9o', 'A8o',
      'KQo', 'KJo', 'KTo', 'K9o', 'QJo', 'QTo', 'JTo', 'T9o',
    ],
  },
  {
    id: '3bet-polar',
    label: '3-Bet Polar',
    hands: [
      'AA', 'KK', 'QQ', 'JJ', 'AKs', 'AQs', 'AKo',
      'A5s', 'A4s', 'A3s', 'A2s', 'K9s', 'Q9s', 'J9s', 'T9s', '76s', '65s',
    ],
  },
  {
    id: 'all-hands',
    label: 'All Hands',
    hands: ALL_169_HANDS,
  },
  {
    id: 'clear',
    label: 'Clear',
    hands: [],
  },
]

function PokerCardFace({
  card,
  hidden = false,
  size = 'md',
  index = 0,
  turbo = false,
  activeGlow = false,
}: {
  card: PokerCard
  hidden?: boolean
  size?: 'xs' | 'sm' | 'board' | 'md' | 'lg'
  index?: number
  turbo?: boolean
  activeGlow?: boolean
}) {
  const displayRank = card.rank === 'T' ? '10' : card.rank
  const red = card.suit === 'hearts' || card.suit === 'diamonds'
  const symbol = SUIT_SYMBOL[card.suit]
  const toneClass = red ? 'text-[#cc1628]' : 'text-[#0b1220]'
  const dims =
    size === 'xs'
      ? 'h-[48px] w-[35px] rounded-[6px] p-0.5 sm:h-[54px] sm:w-[39px] sm:p-1'
      : size === 'sm'
        ? 'h-[66px] w-[48px] rounded-[8px] p-1 sm:h-[74px] sm:w-[54px]'
        : size === 'board'
          ? 'h-[72px] w-[50px] rounded-[8px] p-1 min-[400px]:h-[80px] min-[400px]:w-[56px] sm:h-[104px] sm:w-[74px] sm:rounded-[11px] sm:p-1.5'
          : size === 'lg'
            ? 'h-[96px] w-[68px] rounded-[11px] p-1.5 sm:h-[118px] sm:w-[84px] sm:p-2'
            : 'h-[82px] w-[56px] rounded-[9px] p-1 sm:h-[106px] sm:w-[76px] sm:rounded-[11px] sm:p-1.5'

  if (hidden) {
    return (
      <div
        aria-label="Facedown card"
        className={`flex shrink-0 items-center justify-center border border-[#d6b25e]/75 bg-gradient-to-br from-[#193549] via-[#0f212e] to-[#08131d] shadow-[0_6px_14px_rgba(0,0,0,0.45)] ${dims}`}
      >
        <div className="h-full w-full rounded-[4px] border border-[#e3be61]/45 bg-[repeating-linear-gradient(45deg,rgba(227,190,97,0.08)_0px,rgba(227,190,97,0.08)_3px,transparent_3px,transparent_7px)]" />
      </div>
    )
  }

  return (
    <motion.div
      initial={turbo ? { opacity: 0, scale: 0.94 } : { opacity: 0, y: -14, rotateY: -78, scale: 0.88 }}
      animate={{ opacity: 1, y: 0, rotateY: 0, scale: 1 }}
      transition={
        turbo
          ? { duration: 0.08 }
          : { type: 'spring', stiffness: 260, damping: 20, delay: index * 0.07 }
      }
      style={{ animationDelay: turbo ? '0ms' : `${index * 65}ms` }}
      aria-label={`${displayRank} of ${card.suit}`}
      className={`card-3d-deal relative flex shrink-0 select-none flex-col justify-between overflow-hidden bg-gradient-to-b from-[#fffef9] via-[#fdfaf1] to-[#f1ebe0] ${
        activeGlow
          ? 'card-3d-win-glow border-[1.5px] border-[#e3be61] ring-1 ring-[#f5c451]/60 shadow-[0_12px_26px_rgba(0,0,0,0.52),0_0_20px_rgba(245,196,81,0.34),inset_0_1px_0_#ffffff]'
          : 'border-[1.5px] border-[#e5dfd3] shadow-[0_10px_22px_rgba(0,0,0,0.48),inset_0_1px_0_#ffffff]'
      } ${dims} ${toneClass}`}
    >
      {/* Crisp subtle inner ivory frame */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-[2px] rounded-[7px] border ${
          activeGlow ? 'border-[#d4af37]/30' : 'border-black/[0.04]'
        }`}
      />
      <div className="relative z-10 flex flex-col items-start leading-none">
        <span
          className={
            size === 'xs'
              ? 'text-[10px] font-black tracking-tight'
              : size === 'sm'
                ? 'text-[12px] font-black tracking-tight'
                : size === 'lg'
                  ? 'text-[16px] font-black tracking-tight sm:text-[19px]'
                  : 'text-[13px] font-black tracking-tight sm:text-[17px]'
          }
        >
          {displayRank}
        </span>
        <span
          className={
            size === 'xs'
              ? 'text-[9px] leading-none'
              : size === 'sm'
                ? 'text-[10px] leading-none'
                : size === 'lg'
                  ? 'text-[13px] leading-none sm:text-[15px]'
                  : 'text-[11px] leading-none sm:text-[13px]'
          }
        >
          {symbol}
        </span>
      </div>
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <span
          className={
            size === 'xs'
              ? 'text-[16px] leading-none opacity-95'
              : size === 'sm'
                ? 'text-[22px] leading-none opacity-95'
                : size === 'lg'
                  ? 'text-[34px] leading-none opacity-95 drop-shadow-[0_1px_0_rgba(255,255,255,0.85)] sm:text-[42px]'
                  : 'text-[26px] leading-none opacity-95 drop-shadow-[0_1px_0_rgba(255,255,255,0.85)] sm:text-[36px]'
          }
        >
          {symbol}
        </span>
      </div>
      {(size === 'md' || size === 'lg' || size === 'board') && (
        <div className="relative z-10 flex rotate-180 flex-col items-start self-end leading-none">
          <span
            className={
              size === 'lg'
                ? 'text-[16px] font-black tracking-tight sm:text-[19px]'
                : 'text-[13px] font-black tracking-tight sm:text-[17px]'
            }
          >
            {displayRank}
          </span>
          <span
            className={
              size === 'lg'
                ? 'text-[13px] leading-none sm:text-[15px]'
                : 'text-[11px] leading-none sm:text-[13px]'
            }
          >
            {symbol}
          </span>
        </div>
      )}
    </motion.div>
  )
}

function CardRow({
  cards,
  hidden = false,
  size = 'md',
  turbo = false,
  activeGlow = false,
}: {
  cards: PokerCard[]
  hidden?: boolean
  size?: 'xs' | 'sm' | 'board' | 'md' | 'lg'
  turbo?: boolean
  activeGlow?: boolean
}) {
  return (
    <div
      className={`card-3d-stage flex justify-center [perspective:900px] ${
        size === 'xs' ? 'gap-1' : size === 'lg' ? 'gap-2 sm:gap-2.5' : 'gap-1 sm:gap-2'
      }`}
    >
      {cards.map((card, i) => (
        <PokerCardFace
          key={`${card.rank}-${card.suit}-${i}`}
          card={card}
          hidden={hidden}
          size={size}
          index={i}
          turbo={turbo}
          activeGlow={activeGlow}
        />
      ))}
    </div>
  )
}

function FrequencyBar({
  fold,
  call,
  raise,
  toCall,
  compact = false,
}: {
  fold: number
  call: number
  raise: number
  toCall: number
  compact?: boolean
}) {
  const foldPct = Math.round(fold * 100)
  const callPct = Math.round(call * 100)
  const raisePct = Math.max(0, 100 - foldPct - callPct)
  const callLabel = toCall > 0 ? 'Call' : 'Check'
  const raiseLabel = toCall > 0 ? 'Raise' : 'Bet / Raise'

  return (
    <div className="space-y-1">
      <div
        className={`flex w-full overflow-hidden rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] ${
          compact ? 'h-2.5' : 'h-3.5'
        }`}
      >
        {foldPct > 0 && (
          <div
            style={{ width: `${foldPct}%` }}
            className="h-full bg-[#ed4163] transition-all duration-300"
            title={`Fold ${foldPct}%`}
          />
        )}
        {callPct > 0 && (
          <div
            style={{ width: `${callPct}%` }}
            className="h-full bg-[#1475e1] transition-all duration-300"
            title={`${callLabel} ${callPct}%`}
          />
        )}
        {raisePct > 0 && (
          <div
            style={{ width: `${raisePct}%` }}
            className="h-full bg-[#00e701] transition-all duration-300"
            title={`${raiseLabel} ${raisePct}%`}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-bold tabular-nums">
        <span className="inline-flex items-center gap-1 text-[#ff8fa3]">
          <span className="h-2 w-2 rounded-full bg-[#ed4163]" />
          Fold {foldPct}%
        </span>
        <span className="inline-flex items-center gap-1 text-[#7cc4ff]">
          <span className="h-2 w-2 rounded-full bg-[#1475e1]" />
          {callLabel} {callPct}%
        </span>
        <span className="inline-flex items-center gap-1 text-[#00e701]">
          <span className="h-2 w-2 rounded-full bg-[#00e701]" />
          {raiseLabel} {raisePct}%
        </span>
      </div>
    </div>
  )
}

const INITIAL_TRAINER_STATS: TrainerStats = {
  total: 0,
  optimal: 0,
  acceptable: 0,
  inaccuracy: 0,
  blunder: 0,
  streak: 0,
  bestStreak: 0,
  evLossBb: 0,
  byStreet: {
    preflop: { total: 0, good: 0 },
    flop: { total: 0, good: 0 },
    turn: { total: 0, good: 0 },
  },
}

export function PokerGame() {
  const [studioMode, setStudioMode] = useState<StudioMode>('table')
  const [mode, setMode] = useState<'VIP Ring' | '6-Max SNG'>('VIP Ring')
  const [street, setStreet] = useState<PokerStreet>('idle')
  const [deck, setDeck] = useState<PokerCard[]>(() => makeDeck())
  const [hero, setHero] = useState<PokerCard[]>([])
  const [community, setCommunity] = useState<PokerCard[]>([])
  const [bots, setBots] = useState<BotSeat[]>(() =>
    POKER_BOT_PROFILES.map((p) => ({
      ...p,
      cards: [],
      folded: false,
      lastAction: 'Ready',
      stack: 500,
    })),
  )
  const [dealerSeat, setDealerSeat] = useState(5)
  const [pot, setPot] = useState(0)
  const [stake, setStake] = useState<number>(10)
  const [bigBlind, setBigBlind] = useState(10)
  const [heroCommitted, setHeroCommitted] = useState(0)
  const [toCall, setToCall] = useState(0)
  const [raiseAmount, setRaiseAmount] = useState(20)
  const [heroTurn, setHeroTurn] = useState(false)
  const [actingBots, setActingBots] = useState(false)
  const [dealPulse, setDealPulse] = useState(false)
  const [heroWonShowdown, setHeroWonShowdown] = useState(false)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [message, setMessage] = useState('Choose a blind stake and press Deal Hand for 6-Max Hold’em')
  const [results, setResults] = useState<BetResult[]>([])

  // --- GTO Live Coach & Preflop Range State ---
  const [gtoEnabled, setGtoEnabled] = useState(true)
  const [mobileCoachOpen, setMobileCoachOpen] = useState(false)
  const [exploitMode, setExploitMode] = useState<ExploitMode>('balanced')
  const [preflopData, setPreflopData] = useState<PreflopDataset>(() => getCachedDatasets().preflop)
  const [postflopData, setPostflopData] = useState<PostflopDataset>(() => getCachedDatasets().postflop)
  const [matrixPosition, setMatrixPosition] = useState<PokerPosition>('BTN')
  const [matrixScenario, setMatrixScenario] = useState<string>('rfi')
  const [inspectedHand, setInspectedHand] = useState<string>('AKs')
  const [miniMatrixHover, setMiniMatrixHover] = useState<string | null>(null)
  const [replayExpanded, setReplayExpanded] = useState(false)
  const [villainRange, setVillainRange] = useState<Set<string>>(() => new Set(['AA','KK','QQ','JJ','TT','AKs','AQs','AJs','KQs','AKo']))
  const [showEquity, setShowEquity] = useState(true)
  const [tableRangeOpen, setTableRangeOpen] = useState(false)

  // --- Mode 2: Interactive Postflop Solver Explorer State ---
  const [solverSubView, setSolverSubView] = useState<SolverSubView>('both')
  const [pfHeroCards, setPfHeroCards] = useState<[string, string]>(() => [...POSTFLOP_TEXTURE_PRESETS[0].heroCards])
  const [pfBoardCards, setPfBoardCards] = useState<string[]>(() => [...POSTFLOP_TEXTURE_PRESETS[0].board])
  const [pfPosition, setPfPosition] = useState<PostflopPosition>(POSTFLOP_TEXTURE_PRESETS[0].position)
  const [pfPotType, setPfPotType] = useState<PostflopPotType>(POSTFLOP_TEXTURE_PRESETS[0].potType)
  const [pfPickerTarget, setPfPickerTarget] = useState<'hero' | 'board'>('board')

  // --- Mode 3: Deterministic Spot Trainer Drills State ---
  const [trainerFilter, setTrainerFilter] = useState<TrainingSpotFilter>('all')
  const [trainerSeed, setTrainerSeed] = useState<number>(101)
  const [trainerChoice, setTrainerChoice] = useState<TrainingAction | null>(null)
  const [trainerGrade, setTrainerGrade] = useState<TrainingGradeResult | null>(null)
  const [trainerStats, setTrainerStats] = useState<TrainerStats>(INITIAL_TRAINER_STATS)

  // --- Session Grading & Hand History ---
  const [handCounter, setHandCounter] = useState(0)
  const [currentHandDecisions, setCurrentHandDecisions] = useState<GradedDecisionEntry[]>([])
  const [lastGrade, setLastGrade] = useState<DecisionGrade | null>(null)
  const [handHistory, setHandHistory] = useState<HandHistoryRecord[]>([])
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null)

  // --- Mode 4: ICM Calculator State ---
  const [icmStacks, setIcmStacks] = useState<number[]>(() => [...ICM_PRESETS[1].stacks])
  const [icmPayouts, setIcmPayouts] = useState<number[]>(() => [...ICM_PRESETS[1].payouts])

  // --- Mode 5: 6-Max Sit & Go Championship Tournament State ---
  const [tournament, setTournament] = useState<TournamentState | null>(null)
  const [sngCareer, setSngCareer] = useState<SngCareerStats>(() => loadSngCareerStats())
  const [sngRaiseTo, setSngRaiseTo] = useState<number>(200)
  const [sngPodiumOpen, setSngPodiumOpen] = useState(false)
  const [sngScheduleOpen, setSngScheduleOpen] = useState(false)
  const [sngForfeitConfirm, setSngForfeitConfirm] = useState(false)
  const [sngBigWinMeta, setSngBigWinMeta] = useState<{
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const currentDecisionsRef = useRef<GradedDecisionEntry[]>([])
  const handCounterRef = useRef(0)
  const timerRef = useRef<number | null>(null)
  const dealPulseTimerRef = useRef<number | null>(null)
  const sngAiTimerRef = useRef<number | null>(null)
  const settledTournamentIdRef = useRef<string | null>(null)
  const lastCelebratedSngHandRef = useRef<string | null>(null)

  const hapticsEnabled = useHapticsStore((s) => s.enabled)
  const toggleHaptics = useHapticsStore((s) => s.toggle)

  const triggerDealPulse = () => {
    setDealPulse(true)
    if (dealPulseTimerRef.current !== null) window.clearTimeout(dealPulseTimerRef.current)
    dealPulseTimerRef.current = window.setTimeout(() => {
      dealPulseTimerRef.current = null
      setDealPulse(false)
    }, 640)
  }
  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const oddsMode = oddsModeStore((s) => s.mode)
  const effectivePotRtp = oddsBoostedRtp(0.96, oddsMode)

  useEffect(() => {
    let active = true
    loadGtoDatasets().then(({ preflop, postflop }) => {
      if (!active) return
      setPreflopData(preflop)
      setPostflopData(postflop)
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      if (dealPulseTimerRef.current !== null) window.clearTimeout(dealPulseTimerRef.current)
      if (sngAiTimerRef.current !== null) window.clearTimeout(sngAiTimerRef.current)
    },
    [],
  )

  const roundActive = street !== 'idle' && street !== 'showdown'
  const heroPosition = useMemo(() => seatToHeroPosition(dealerSeat), [dealerSeat])
  const heroHandCode = useMemo(
    () => (hero.length >= 2 ? canonicalizeHand(hero[0], hero[1]) : null),
    [hero],
  )
  const activeOpponents = useMemo(
    () => Math.max(1, bots.filter((b) => !b.folded).length),
    [bots],
  )
  const strengthBadge = useMemo(() => describePokerStrength(hero, community), [hero, community])
  const expectedMult = heroCommitted > 0 && pot > 0 ? Math.max(2, round2((pot * 0.96) / heroCommitted)) : 3.5

  const liveAdvice: GtoAdvice | null = useMemo(() => {
    if (hero.length < 2 || street === 'idle') return null
    const coachStreet: GtoStreet =
      street === 'showdown'
        ? community.length >= 5
          ? 'river'
          : community.length === 4
            ? 'turn'
            : community.length === 3
              ? 'flop'
              : 'preflop'
        : street
    const effectiveStack = Math.max(50, Math.min(Math.max(balance, 50), 500))
    return getGtoAdvice(
      {
        hero,
        board: community,
        street: coachStreet,
        position: heroPosition,
        pot: Math.max(bigBlind, pot),
        toCall: street === 'showdown' ? 0 : toCall,
        effectiveStack,
        bigBlind,
        opponents: activeOpponents,
        exploitMode,
        seed: `table:${handCounter}:${coachStreet}:${heroHandCode ?? ''}:${community.length}:${activeOpponents}`,
        samples: 260,
      },
      { preflop: preflopData, postflop: postflopData },
    )
  }, [
    hero,
    community,
    street,
    heroPosition,
    pot,
    toCall,
    balance,
    bigBlind,
    activeOpponents,
    exploitMode,
    handCounter,
    heroHandCode,
    preflopData,
    postflopData,
  ])

  const availableMatrixScenarios = useMemo(
    () => getAvailableScenarios(preflopData, matrixPosition),
    [preflopData, matrixPosition],
  )

  const resolvedMatrixScenario = useMemo(() => {
    if (availableMatrixScenarios.includes(matrixScenario)) return matrixScenario
    return availableMatrixScenarios[0] ?? 'rfi'
  }, [availableMatrixScenarios, matrixScenario])

  const rangeMatrix = useMemo(
    () => buildRangeMatrix(preflopData, matrixPosition, resolvedMatrixScenario, exploitMode),
    [preflopData, matrixPosition, resolvedMatrixScenario, exploitMode],
  )

  // Live Mini-Matrix inside the Above-the-Fold Coach Dock (auto-tracks Hero's position during hands)
  const dockMatrixPosition: PokerPosition = street === 'idle' ? matrixPosition : heroPosition
  const dockMatrixScenario = useMemo(() => {
    const scens = getAvailableScenarios(preflopData, dockMatrixPosition)
    if (dockMatrixPosition === 'BB' && scens.includes('vs-btn-open')) return 'vs-btn-open'
    return scens[0] ?? 'rfi'
  }, [preflopData, dockMatrixPosition])

  const dockMiniMatrix = useMemo(
    () => buildRangeMatrix(preflopData, dockMatrixPosition, dockMatrixScenario, exploitMode),
    [preflopData, dockMatrixPosition, dockMatrixScenario, exploitMode],
  )

  const dockActiveHand = miniMatrixHover ?? heroHandCode ?? inspectedHand
  const dockMiniCell: RangeMatrixCell = useMemo(
    () => dockMiniMatrix.cells.find((c) => c.hand === dockActiveHand) ?? dockMiniMatrix.cells[0],
    [dockMiniMatrix.cells, dockActiveHand],
  )

  const equityResult = useMemo(() => computeEquityVsRange({
    hero: hero.slice(0, 2),
    board: community,
    villainRange: [...villainRange],
    iterations: 420,
    seed: handCounter + 90210,
  }), [hero, community, villainRange, handCounter])

  const villainRangeStats = useMemo(() => {
    let combos = 0
    for (const hand of villainRange) combos += combosForHandCode(hand)
    return {
      combos,
      pct: Number(((combos / 1326) * 100).toFixed(1)),
    }
  }, [villainRange])

  const applyVillainPreset = (hands: readonly string[]) => {
    playSound('click')
    setVillainRange(new Set(hands))
  }

  const inspectedCell: RangeMatrixCell = useMemo(() => {
    return rangeMatrix.cells.find((c) => c.hand === inspectedHand) ?? rangeMatrix.cells[0]
  }, [rangeMatrix.cells, inspectedHand])

  // Interactive Postflop Solver computation
  const postflopSolution = useMemo(
    () =>
      solvePostflopSpot({
        heroCards: pfHeroCards,
        board: pfBoardCards.length >= 3 ? pfBoardCards : ['As', 'Kd', '7c'],
        position: pfPosition,
        potType: pfPotType,
        exploitMode,
        postflopData,
      }),
    [pfHeroCards, pfBoardCards, pfPosition, pfPotType, exploitMode, postflopData],
  )

  // Deterministic Spot Trainer current spot
  const activeTrainingSpot: TrainingSpot = useMemo(
    () => generateTrainingSpot(trainerSeed, trainerFilter, preflopData, postflopData),
    [trainerSeed, trainerFilter, preflopData, postflopData],
  )

  const sessionGrades = useMemo(
    () => summarizeSessionGrades(handHistory, currentHandDecisions),
    [handHistory, currentHandDecisions],
  )

  const selectedHistoryRecord = useMemo(
    () => handHistory.find((h) => h.id === selectedHistoryId) ?? handHistory[0] ?? null,
    [handHistory, selectedHistoryId],
  )

  const icmResult = useMemo(() => calculateIcm(icmStacks, icmPayouts), [icmStacks, icmPayouts])

  const archiveCompletedHand = (
    finalBoard: PokerCard[],
    finalPot: number,
    committed: number,
    payout: number,
    outcome: 'win' | 'loss' | 'fold',
    heroCardsSnapshot: PokerCard[],
    posSnapshot: PokerPosition,
  ) => {
    const decisions = [...currentDecisionsRef.current]
    const avgAcc =
      decisions.length > 0
        ? round2(decisions.reduce((sum, d) => sum + d.accuracyScore, 0) / decisions.length)
        : 100
    const totalLoss = round2(decisions.reduce((sum, d) => sum + d.evLossBb, 0))
    const code =
      heroCardsSnapshot.length >= 2
        ? canonicalizeHand(heroCardsSnapshot[0], heroCardsSnapshot[1]) ?? '??'
        : '??'

    const record: HandHistoryRecord = {
      id: `hand-${Date.now()}-${handCounterRef.current}`,
      handNumber: handCounterRef.current,
      timestamp: Date.now(),
      heroCards: heroCardsSnapshot
        .map(normalizeCardCode)
        .filter((c): c is string => c !== null),
      heroHandCode: code,
      position: posSnapshot,
      exploitMode,
      finalBoard: finalBoard
        .map(normalizeCardCode)
        .filter((c): c is string => c !== null),
      pot: finalPot,
      heroNet: round2(payout - committed),
      outcome,
      decisions,
      averageAccuracy: avgAcc,
      totalEvLossBb: totalLoss,
    }

    setHandHistory((prev) => [record, ...prev].slice(0, 25))
    setSelectedHistoryId(record.id)
    currentDecisionsRef.current = []
    setCurrentHandDecisions([])
  }

  const dealNewHand = (blindStake: number) => {
    if (roundActive || !placeStake(blindStake, 'poker')) return
    setStudioMode('table')
    setBigWin(null)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)

    const freshDeck = makeDeck()
    const nextHero = [freshDeck.shift()!, freshDeck.shift()!]
    const nextBots: BotSeat[] = POKER_BOT_PROFILES.map((profile, idx) => ({
      ...profile,
      cards: [freshDeck.shift()!, freshDeck.shift()!],
      folded: false,
      lastAction: idx === 0 ? `SB ${round2(blindStake / 2)}` : idx === 1 ? `BB ${blindStake}` : 'CALL',
      stack: 500,
      handName: undefined,
      isWinner: false,
    }))

    const nextDealerSeat = (dealerSeat + 1) % 6
    const nextHandNum = handCounterRef.current + 1
    handCounterRef.current = nextHandNum
    currentDecisionsRef.current = []

    const initialPot = round2(blindStake * 3.5)
    setHandCounter(nextHandNum)
    setCurrentHandDecisions([])
    setLastGrade(null)
    setBigBlind(Math.max(1, blindStake))
    setDeck(freshDeck)
    setHero(nextHero)
    setBots(nextBots)
    setCommunity([])
    setDealerSeat(nextDealerSeat)
    setPot(initialPot)
    setHeroCommitted(blindStake)
    setToCall(blindStake)
    setRaiseAmount(Math.max(10, round2(blindStake * 2)))
    setStreet('preflop')
    setHeroTurn(true)
    setActingBots(false)
    setHeroWonShowdown(false)
    setMiniMatrixHover(null)
    const dealtCode = canonicalizeHand(nextHero[0], nextHero[1])
    if (dealtCode) setInspectedHand(dealtCode)
    setMessage('Pre-Flop · Fold, Call, or Raise')
    triggerDealPulse()
    triggerHaptic('tap')
    playSound('deal')
  }

  const finishShowdown = (
    finalBoard: PokerCard[],
    finalBots: BotSeat[],
    finalPot: number,
    committed: number,
    heroFolded: boolean,
  ) => {
    const activeBots = finalBots.filter((b) => !b.folded)
    let heroPayout = 0
    let heroWinFlag = false
    let heroHandName = describePokerStrength(hero, finalBoard)

    if (!heroFolded) {
      try {
        const heroSolved = solveHand([...hero, ...finalBoard])
        heroHandName = heroSolved.name
        const evaluatedBots = activeBots.map((b) => ({
          id: b.id,
          solved: solveHand([...b.cards, ...finalBoard]),
        }))
        const bestRank = Math.max(heroSolved.rank, ...evaluatedBots.map((eb) => eb.solved.rank))
        const winningBotIds = new Set(evaluatedBots.filter((eb) => eb.solved.rank === bestRank).map((eb) => eb.id))
        const heroIsWinner = heroSolved.rank === bestRank
        const totalWinners = (heroIsWinner ? 1 : 0) + winningBotIds.size

        if (heroIsWinner) {
          heroWinFlag = true
          heroPayout = round2((finalPot * effectivePotRtp) / Math.max(1, totalWinners))
        }

        setBots(
          finalBots.map((b) => {
            const match = evaluatedBots.find((eb) => eb.id === b.id)
            return {
              ...b,
              handName: b.folded ? 'FOLD' : match?.solved.name,
              isWinner: winningBotIds.has(b.id),
            }
          }),
        )
      } catch {
        heroWinFlag = true
        heroPayout = round2(finalPot * 0.5)
      }
    } else {
      setBots(finalBots)
    }

    if (heroPayout > 0) {
      creditReturn(heroPayout, 'poker', { street: 'showdown', hand: heroHandName })
    }

    const mult = committed > 0 ? round2(heroPayout / committed) : 0
    if (
      heroWinFlag &&
      /full house|four of a kind|straight flush|royal flush/i.test(heroHandName)
    ) {
      setCutIn({
        id: `poker-hand-${Date.now()}`,
        title: `${heroHandName.toUpperCase()}!`,
        subtitle: `Showdown Pot · ${formatCredits(heroPayout)}`,
        badge: 'MONSTER POKER HAND',
        mascotSrc: '/assets/games/hosts/host-poker-win.webp',
        accentHex: '#f5cf6b',
        secondaryHex: '#0a2b20',
        durationMs: 1150,
      })
    }
    if (heroWinFlag && mult >= getBigWinThreshold('poker')) {
      setSngBigWinMeta(null)
      setBigWin({ amount: heroPayout, multiplier: mult })
      triggerHaptic('bigWin')
    } else if (heroWinFlag) {
      triggerHaptic('win')
    }

    const result: BetResult = {
      id: `poker-${Date.now()}`,
      game: 'poker',
      stake: committed,
      payout: heroPayout,
      net: round2(heroPayout - committed),
      multiplier: mult,
      won: heroPayout > committed,
      createdAt: Date.now(),
      meta: { hand: heroHandName, folded: heroFolded, mode },
    }

    archiveCompletedHand(
      finalBoard,
      finalPot,
      committed,
      heroPayout,
      heroFolded ? 'fold' : heroWinFlag ? 'win' : 'loss',
      hero,
      heroPosition,
    )

    setResults((old) => [result, ...old].slice(0, 10))
    setCommunity(finalBoard)
    setStreet('showdown')
    setHeroTurn(false)
    setHeroWonShowdown(heroWinFlag)
    setToCall(0)
    setMessage(
      heroFolded
        ? 'You folded · Deal a new hand'
        : heroWinFlag
          ? `Showdown Win! ${heroHandName} takes ${formatCredits(heroPayout)}`
          : `Showdown · Your ${heroHandName} was beaten`,
    )
    playSound(heroWinFlag ? 'bigwin' : 'lose')
  }

  const handleAction = (action: 'fold' | 'check-call' | 'raise') => {
    if (!heroTurn || !roundActive) return

    // Record & grade Hero's decision against live GTO solver before advancing
    if (liveAdvice && (street === 'preflop' || street === 'flop' || street === 'turn' || street === 'river')) {
      const potBb = Math.max(1, pot / Math.max(1, bigBlind))
      const grade = gradeDecision(action, liveAdvice, potBb, toCall)
      setLastGrade(grade)
      const entry: GradedDecisionEntry = {
        street,
        action: grade.chosenAction,
        grade: grade.grade,
        evLossBb: grade.evLossBb,
        accuracyScore: grade.accuracyScore,
        recommendedAction: liveAdvice.recommendedAction,
        frequencies: liveAdvice.frequencies,
        sizingAdvice: liveAdvice.sizingAdvice,
        rationale: liveAdvice.rationale,
        equityPct: round2(liveAdvice.equity.equity * 100),
        potOddsPct: liveAdvice.potOddsPct,
        pot,
        toCall,
        boardCodes: community.map(normalizeCardCode).filter((c): c is string => c !== null),
        timestamp: Date.now(),
      }
      currentDecisionsRef.current = [...currentDecisionsRef.current, entry]
      setCurrentHandDecisions(currentDecisionsRef.current)
    }

    setHeroTurn(false)

    if (action === 'fold') {
      playSound('lose')
      finishShowdown(community, bots, pot, heroCommitted, true)
      return
    }

    const minRaiseForAction = Math.max(10, toCall || 10)
    const maxRaiseForAction = Math.max(minRaiseForAction, round2(balance))
    const resolvedRaise = round2(Math.min(Math.max(minRaiseForAction, raiseAmount), maxRaiseForAction))
    const extraStake = action === 'raise' ? resolvedRaise : round2(toCall)
    if (extraStake > 0) {
      if (!placeStake(extraStake, 'poker')) {
        setHeroTurn(true)
        return
      }
      if (action === 'raise' && resolvedRaise >= maxRaiseForAction) {
        triggerHaptic('allIn')
      } else {
        triggerHaptic('tap')
      }
      playSound('chip')
    } else {
      triggerHaptic('tap')
      playSound('click')
    }

    const nextCommitted = round2(heroCommitted + extraStake)
    setHeroCommitted(nextCommitted)
    setActingBots(true)
    setMessage('Opponents acting…')

    timerRef.current = window.setTimeout(() => {
      setActingBots(false)
      let botAddedPot = 0
      const updatedBots = bots.map((bot) => {
        if (bot.folded) return bot
        const r = nextFloat(`poker:bot:${bot.id}:${street}:${Date.now()}`)
        const foldChance = action === 'raise' ? 0.34 : 0.16
        if (r < foldChance) {
          return { ...bot, folded: true, lastAction: 'FOLD' }
        }
        if (r > 0.88 && extraStake > 0) {
          const raiseVal = round2(extraStake * 1.5)
          botAddedPot += raiseVal
          return { ...bot, stack: Math.max(0, round2(bot.stack - raiseVal)), lastAction: `RAISE ${raiseVal}` }
        }
        const botCall = extraStake > 0 ? extraStake : 0
        botAddedPot += botCall
        return {
          ...bot,
          stack: Math.max(0, round2(bot.stack - botCall)),
          lastAction: botCall > 0 ? `CALL ${botCall}` : 'CHECK',
        }
      })

      const nextPot = round2(pot + extraStake + botAddedPot)
      setPot(nextPot)
      setBots(updatedBots)

      if (updatedBots.every((b) => b.folded)) {
        const winPot = round2(nextPot * effectivePotRtp)
        creditReturn(winPot, 'poker', { reason: 'all-bots-folded', street })
        const mult = nextCommitted > 0 ? round2(winPot / nextCommitted) : 0
        if (mult >= getBigWinThreshold('poker')) {
          setSngBigWinMeta(null)
          setBigWin({ amount: winPot, multiplier: mult })
          triggerHaptic('bigWin')
        } else {
          triggerHaptic('win')
        }
        const result: BetResult = {
          id: `poker-${Date.now()}`,
          game: 'poker',
          stake: nextCommitted,
          payout: winPot,
          net: round2(winPot - nextCommitted),
          multiplier: mult,
          won: true,
          createdAt: Date.now(),
          meta: { reason: 'all-bots-folded', street },
        }
        archiveCompletedHand(community, nextPot, nextCommitted, winPot, 'win', hero, heroPosition)
        setResults((old) => [result, ...old].slice(0, 10))
        setStreet('showdown')
        setHeroWonShowdown(true)
        setHeroTurn(false)
        setMessage(`All opponents folded! You collect ${formatCredits(winPot)}`)
        playSound('win')
        return
      }

      const nextDeck = [...deck]
      if (street === 'preflop') {
        const flop = [nextDeck.shift()!, nextDeck.shift()!, nextDeck.shift()!]
        setDeck(nextDeck)
        setCommunity(flop)
        setStreet('flop')
        const nextBet = nextFloat(`poker:bet:flop:${Date.now()}`) > 0.55 ? Math.max(10, round2(nextPot * 0.2)) : 0
        setToCall(nextBet)
        setRaiseAmount(Math.max(10, round2(nextPot * 0.5)))
        setHeroTurn(true)
        setMessage(nextBet > 0 ? `Flop · Facing ${formatCredits(nextBet)}` : 'Flop · Checked to you')
        triggerDealPulse()
        playSound('deal')
      } else if (street === 'flop') {
        const turnCard = nextDeck.shift()!
        setDeck(nextDeck)
        setCommunity([...community, turnCard])
        setStreet('turn')
        const nextBet = nextFloat(`poker:bet:turn:${Date.now()}`) > 0.55 ? Math.max(10, round2(nextPot * 0.25)) : 0
        setToCall(nextBet)
        setRaiseAmount(Math.max(10, round2(nextPot * 0.5)))
        setHeroTurn(true)
        setMessage(nextBet > 0 ? `Turn · Facing ${formatCredits(nextBet)}` : 'Turn · Check or Raise')
        triggerDealPulse()
        playSound('deal')
      } else if (street === 'turn') {
        const riverCard = nextDeck.shift()!
        setDeck(nextDeck)
        setCommunity([...community, riverCard])
        setStreet('river')
        const nextBet = nextFloat(`poker:bet:river:${Date.now()}`) > 0.5 ? Math.max(10, round2(nextPot * 0.3)) : 0
        setToCall(nextBet)
        setRaiseAmount(Math.max(10, round2(nextPot * 0.6)))
        setHeroTurn(true)
        setMessage(nextBet > 0 ? `River · Facing ${formatCredits(nextBet)}` : 'River · Final Check or Raise')
        triggerDealPulse()
        playSound('deal')
      } else {
        finishShowdown(community, updatedBots, nextPot, nextCommitted, false)
      }
    }, turboMode ? 80 : 320)
  }

  const handleSyncIcmFromTable = () => {
    if (tournament) {
      const sngStacks = tournament.seats.map((s) => (s.eliminated ? 0 : Math.max(0, Math.round(s.chips))))
      setIcmStacks(sngStacks)
      setIcmPayouts([...tournament.tier.payoutsGc])
      return
    }
    const heroStack = Math.max(100, Math.min(2000, Math.round(balance)))
    const tableStacks = [heroStack, ...bots.map((b) => Math.max(50, Math.round(b.stack)))]
    setIcmStacks(tableStacks)
    setIcmPayouts([1950, 1050])
  }

  // =========================================================================
  // 6-MAX SIT & GO CHAMPIONSHIP TOURNAMENT ENGINE HOOKS & HANDLERS
  // =========================================================================
  const sngHeroSeat = tournament ? tournament.seats[HERO_SEAT_INDEX] : null
  const sngLevel = tournament ? getCurrentBlindLevel(tournament) : BLIND_LEVELS[0]
  const sngNextLevel = tournament ? getNextBlindLevel(tournament) : BLIND_LEVELS[1]
  const sngHandsUntilNext = tournament ? getHandsUntilNextLevel(tournament) : 0
  const sngIcmEquity = useMemo(
    () => (tournament ? computeHeroIcmEquity(tournament) : null),
    [tournament],
  )
  const sngCoachAdvice = useMemo(
    () => (tournament ? getTournamentPushFoldAdvice(tournament) : null),
    [tournament],
  )

  const sngBracketMeta = useMemo(() => {
    if (!tournament) return null
    const paidSpots = tournament.tier.payoutsGc.length
    const alivePlayers = tournament.activePlayersCount
    const totalTableChips = Math.max(
      1,
      tournament.seats.reduce((sum, s) => sum + (s.eliminated ? 0 : s.chips), 0),
    )
    const aliveSorted = tournament.seats
      .filter((s) => !s.eliminated)
      .sort((a, b) => b.chips - a.chips || (a.isHero ? -1 : b.isHero ? 1 : a.seatIndex - b.seatIndex))
    const eliminatedSorted = tournament.seats
      .filter((s) => s.eliminated)
      .sort((a, b) => (a.finishRank ?? 6) - (b.finishRank ?? 6))

    const contenders = [
      ...aliveSorted.map((seat, idx) => ({
        seat,
        displayRank: idx + 1,
        chipSharePct: Math.min(100, Math.max(2, Math.round((seat.chips / totalTableChips) * 100))),
      })),
      ...eliminatedSorted.map((seat) => ({
        seat,
        displayRank: seat.finishRank ?? 6,
        chipSharePct: 0,
      })),
    ]

    const heroEntry = contenders.find((c) => c.seat.isHero)
    const heroRank = heroEntry ? heroEntry.displayRank : alivePlayers
    const isBubbleStage = alivePlayers === paidSpots + 1 && !tournament.tournamentComplete
    const isInTheMoney = alivePlayers <= paidSpots && !tournament.tournamentComplete
    const isFinalTableSpotlight = alivePlayers <= 3 && !tournament.tournamentComplete
    const isHeadsUpStage = alivePlayers === 2 && !tournament.tournamentComplete

    const payouts = tournament.tier.payoutsGc
    const nextPayJumpIndex =
      alivePlayers >= 4 ? 2 : alivePlayers === 3 ? 1 : 0
    const nextPayJumpDeltaGc =
      alivePlayers >= 4
        ? payouts[2]
        : alivePlayers === 3
          ? payouts[1] - payouts[2]
          : alivePlayers === 2
            ? payouts[0] - payouts[1]
            : 0

    return {
      paidSpots,
      alivePlayers,
      totalSeats: tournament.seats.length,
      contenders,
      heroRank,
      isBubbleStage,
      isInTheMoney,
      isFinalTableSpotlight,
      isHeadsUpStage,
      nextPayJumpIndex,
      nextPayJumpDeltaGc,
    }
  }, [tournament])

  const sngHeroTurn = Boolean(
    tournament &&
      !tournament.heroFinished &&
      !tournament.tournamentComplete &&
      tournament.street !== 'idle' &&
      tournament.street !== 'showdown' &&
      tournament.activeSeatIndex === HERO_SEAT_INDEX &&
      sngHeroSeat &&
      !sngHeroSeat.folded &&
      !sngHeroSeat.allIn,
  )

  const sngToCall =
    tournament && sngHeroSeat ? Math.max(0, tournament.currentBet - sngHeroSeat.currentBet) : 0
  const sngMaxTotalBet = sngHeroSeat ? sngHeroSeat.currentBet + sngHeroSeat.chips : 0
  const sngMinRaiseTo = tournament
    ? Math.min(sngMaxTotalBet, Math.max(sngLevel.bb, tournament.currentBet + tournament.minRaise))
    : sngLevel.bb
  const sngCanRaise = Boolean(
    sngHeroTurn &&
      tournament &&
      sngHeroSeat &&
      sngHeroSeat.chips > sngToCall &&
      tournament.seats.some(
        (s) => !s.isHero && !s.eliminated && !s.folded && !s.allIn && s.chips > 0,
      ),
  )
  const clampedSngRaiseTo = Math.min(
    sngMaxTotalBet,
    Math.max(sngMinRaiseTo, sngRaiseTo),
  )

  // Keep raise slider bounded cleanly whenever Hero's turn begins or currentBet updates
  useEffect(() => {
    if (!sngHeroTurn) return
    setSngRaiseTo((prev) => {
      if (prev < sngMinRaiseTo || prev > sngMaxTotalBet) return sngMinRaiseTo
      return prev
    })
  }, [sngHeroTurn, sngMinRaiseTo, sngMaxTotalBet])

  // Automated smooth AI turn stepping during active SNG hands
  useEffect(() => {
    if (sngAiTimerRef.current !== null) {
      window.clearTimeout(sngAiTimerRef.current)
      sngAiTimerRef.current = null
    }
    if (
      !tournament ||
      tournament.heroFinished ||
      tournament.tournamentComplete ||
      tournament.street === 'idle' ||
      tournament.street === 'showdown' ||
      tournament.activeSeatIndex === null ||
      tournament.activeSeatIndex === HERO_SEAT_INDEX
    ) {
      return undefined
    }

    const heroFoldedFast = Boolean(tournament.seats[HERO_SEAT_INDEX]?.folded)
    const delayMs = turboMode ? 85 : heroFoldedFast ? 150 : 380

    sngAiTimerRef.current = window.setTimeout(() => {
      sngAiTimerRef.current = null
      setTournament((prev) => {
        if (!prev) return prev
        const beforeStreet = prev.street
        const next = stepNextAiTurn(prev)
        if (next.street !== beforeStreet && next.street !== 'showdown') {
          playSound('deal')
        } else if (next.pot > prev.pot) {
          playSound('chip')
        }
        return next
      })
    }, delayMs)

    return () => {
      if (sngAiTimerRef.current !== null) {
        window.clearTimeout(sngAiTimerRef.current)
        sngAiTimerRef.current = null
      }
    }
  }, [tournament, turboMode])

  // Haptic & audio celebration when Hero wins a non-final SNG pot at showdown
  useEffect(() => {
    if (!tournament || tournament.street !== 'showdown' || tournament.heroFinished) return
    const key = `${tournament.tournamentId}:${tournament.handNumber}`
    if (lastCelebratedSngHandRef.current === key) return
    lastCelebratedSngHandRef.current = key
    const heroWinner = tournament.lastShowdownSummary?.winners.find(
      (w) => w.seatIndex === HERO_SEAT_INDEX,
    )
    if (heroWinner) {
      if (/full house|four of a kind|straight flush|royal flush/i.test(heroWinner.handName)) {
        setCutIn({
          id: `poker-sng-hand-${tournament.tournamentId}-${tournament.handNumber}`,
          title: `${heroWinner.handName.toUpperCase()}!`,
          subtitle: `SNG Pot Won · ${formatCredits(heroWinner.amount)}`,
          badge: 'CHAMPIONSHIP MONSTER',
          mascotSrc: '/assets/games/hosts/host-poker-win.webp',
          accentHex: '#f5cf6b',
          secondaryHex: '#0a2b20',
          durationMs: 1150,
        })
        triggerHaptic('bigWin')
      } else {
        triggerHaptic('win')
      }
      playSound('win')
    }
  }, [tournament])

  // Settle Tournament Finish once Hero busts OR captures the 1st-place Championship Trophy
  useEffect(() => {
    if (!tournament || !tournament.heroFinished) return
    if (settledTournamentIdRef.current === tournament.tournamentId) return
    settledTournamentIdRef.current = tournament.tournamentId

    const heroSeat = tournament.seats[HERO_SEAT_INDEX]
    const finishRank = heroSeat?.finishRank ?? Math.max(1, tournament.activePlayersCount)
    const prizeGc = heroSeat?.payoutGc ?? 0
    const entryCommit = tournament.tier.entryCommitGc
    const mult = entryCommit > 0 ? round2(prizeGc / entryCommit) : 0

    if (prizeGc > 0) {
      creditReturn(prizeGc, 'poker', {
        mode: '6-max-sng-tournament',
        tierId: tournament.tierId,
        tierName: tournament.tier.name,
        finishRank,
        prizePoolGc: tournament.tier.prizePoolGc,
        entryCommitGc: entryCommit,
        multiplier: mult,
      })
    }

    const result: BetResult = {
      id: `poker-sng-${Date.now()}`,
      game: 'poker',
      stake: entryCommit,
      payout: prizeGc,
      net: round2(prizeGc - entryCommit),
      multiplier: mult,
      won: prizeGc > entryCommit,
      createdAt: Date.now(),
      meta: {
        mode: '6-Max SNG Championship',
        tier: tournament.tier.name,
        finishRank,
        handsPlayed: tournament.handNumber,
      },
    }
    setResults((old) => [result, ...old].slice(0, 10))
    setSngCareer((prev) => {
      const next = recordSngFinish(prev, finishRank, prizeGc)
      saveSngCareerStats(next)
      return next
    })
    setSngPodiumOpen(true)

    if (finishRank === 1 && prizeGc > 0) {
      triggerHaptic('bigWin')
      playSound('bigwin')
      setCutIn({
        id: `poker-sng-champ-${tournament.tournamentId}`,
        title: '1ST PLACE CHAMPION!',
        subtitle: `${formatSngTierName(tournament.tier.name)} · ${formatCredits(prizeGc)}`,
        badge: '🏆 SNG CHAMPIONSHIP',
        mascotSrc: '/assets/games/hosts/host-poker-win.webp',
        accentHex: '#ffd54f',
        secondaryHex: '#1b1130',
        durationMs: 1300,
      })
      setSngBigWinMeta({
        hitContext: '🏆 1ST PLACE SNG CHAMPION',
        hitSubdetail: `${formatSngTierName(tournament.tier.name)} · ${formatCredits(tournament.tier.prizePoolGc)} Pool`,
      })
      setBigWin({ amount: prizeGc, multiplier: Math.max(3, mult) })
    } else if (prizeGc > 0) {
      triggerHaptic('win')
      playSound('win')
    } else {
      triggerHaptic('slamStop')
      playSound('lose')
    }
  }, [tournament, creditReturn])

  const startTournamentSng = (tier: TournamentTier) => {
    if (balance < tier.entryCommitGc) return
    if (!placeStake(tier.entryCommitGc, 'poker')) return
    settledTournamentIdRef.current = null
    lastCelebratedSngHandRef.current = null
    setSngPodiumOpen(false)
    setSngForfeitConfirm(false)
    setBigWin(null)
    setSngBigWinMeta(null)

    const created = createTournamentState(tier.id, 'You (Hero)')
    const dealt = postBlindsAndAntes(created)
    setTournament(dealt)
    setSngRaiseTo(dealt.currentBet + dealt.minRaise)
    setStudioMode('tournament')
    triggerDealPulse()
    triggerHaptic('tap')
    playSound('chip')
    playSound('deal')
  }

  const handleTournamentHeroAction = (action: TournamentActionKind, customRaiseTo?: number) => {
    if (!tournament || !sngHeroTurn || !sngHeroSeat) return
    const targetRaise = customRaiseTo ?? clampedSngRaiseTo
    const isAllInMove =
      action === 'all-in' ||
      (action === 'raise' && targetRaise >= sngMaxTotalBet) ||
      (action === 'call' && sngToCall >= sngHeroSeat.chips)

    if (isAllInMove) {
      triggerHaptic('allIn')
      playSound('chip')
    } else if (action === 'raise' || action === 'call') {
      triggerHaptic('tap')
      playSound('chip')
    } else {
      triggerHaptic('tap')
      playSound('click')
    }

    setTournament((prev) => {
      if (!prev) return prev
      const next = applyTournamentAction(prev, HERO_SEAT_INDEX, {
        action: isAllInMove && action === 'raise' ? 'all-in' : action,
        raiseTo: targetRaise,
      })
      if (next.street !== prev.street && next.street !== 'showdown') {
        triggerDealPulse()
        playSound('deal')
      }
      return next
    })
  }

  const handleTournamentNextHand = () => {
    if (!tournament || tournament.street !== 'showdown' || tournament.heroFinished || tournament.tournamentComplete) {
      return
    }
    const next = postBlindsAndAntes(tournament)
    setTournament(next)
    setSngRaiseTo(next.currentBet + next.minRaise)
    triggerDealPulse()
    if (next.blindJustEscalated) {
      triggerHaptic('slamStop')
      playSound('chip')
    } else {
      triggerHaptic('tap')
    }
    playSound('deal')
  }

  const handleTournamentForfeit = () => {
    if (!tournament) return
    if (sngAiTimerRef.current !== null) {
      window.clearTimeout(sngAiTimerRef.current)
      sngAiTimerRef.current = null
    }
    if (settledTournamentIdRef.current !== tournament.tournamentId) {
      settledTournamentIdRef.current = tournament.tournamentId
      const entryCommit = tournament.tier.entryCommitGc
      const result: BetResult = {
        id: `poker-sng-forfeit-${Date.now()}`,
        game: 'poker',
        stake: entryCommit,
        payout: 0,
        net: -entryCommit,
        multiplier: 0,
        won: false,
        createdAt: Date.now(),
        meta: {
          mode: '6-Max SNG Championship',
          tier: tournament.tier.name,
          forfeited: true,
          handsPlayed: tournament.handNumber,
        },
      }
      setResults((old) => [result, ...old].slice(0, 10))
    }
    setTournament(null)
    setSngPodiumOpen(false)
    setSngForfeitConfirm(false)
    triggerHaptic('tap')
  }

  const { sngHostMood, sngHostCallout } = useMemo<{
    sngHostMood: TableHostMood
    sngHostCallout: string | null
  }>(() => {
    if (!tournament) {
      return { sngHostMood: 'idle', sngHostCallout: '6-MAX SNG CHAMPIONSHIP' }
    }
    if (tournament.heroFinished) {
      const rank = tournament.seats[HERO_SEAT_INDEX].finishRank
      if (rank === 1) return { sngHostMood: 'bigwin', sngHostCallout: '🏆 SNG CHAMPION!' }
      if (rank === 2 || rank === 3) return { sngHostMood: 'win', sngHostCallout: `PODIUM FINISH #${rank}!` }
      return { sngHostMood: 'bust', sngHostCallout: `ELIMINATED #${rank ?? 6}` }
    }
    if (tournament.blindJustEscalated && tournament.street === 'preflop') {
      return { sngHostMood: 'tension', sngHostCallout: `BLINDS UP · L${sngLevel.level}!` }
    }
    if (tournament.isHeadsUp) {
      return { sngHostMood: 'tension', sngHostCallout: '⚔️ HEADS-UP FINALE!' }
    }
    if (tournament.isBubble) {
      return { sngHostMood: 'tension', sngHostCallout: '🫧 MONEY BUBBLE!' }
    }
    if (tournament.street === 'showdown') {
      const heroWon = Boolean(
        tournament.lastShowdownSummary?.winners.some((w) => w.seatIndex === HERO_SEAT_INDEX),
      )
      return heroWon
        ? { sngHostMood: 'win', sngHostCallout: 'POT SHIPPED!' }
        : { sngHostMood: 'idle', sngHostCallout: 'NEXT HAND READY' }
    }
    if (sngHeroTurn && sngCoachAdvice) {
      return { sngHostMood: 'deal', sngHostCallout: sngCoachAdvice.badge }
    }
    return { sngHostMood: 'deal', sngHostCallout: `L${sngLevel.level} · ${sngLevel.sb}/${sngLevel.bb}` }
  }, [tournament, sngLevel, sngHeroTurn, sngCoachAdvice])

  // --- Postflop Solver 52-Card Selector Handler ---
  const handlePickSolverCard = (code: string) => {
    if (pfPickerTarget === 'hero') {
      if (pfBoardCards.includes(code)) return
      if (pfHeroCards.includes(code)) return
      setPfHeroCards((prev) => [prev[1], code])
    } else {
      if (pfHeroCards.includes(code)) return
      setPfBoardCards((prev) => {
        if (prev.includes(code)) {
          return prev.length > 3 ? prev.filter((c) => c !== code) : prev
        }
        if (prev.length >= 5) {
          return [...prev.slice(0, 4), code]
        }
        return [...prev, code]
      })
    }
    playSound('click')
  }

  const handleApplyTexturePreset = (preset: (typeof POSTFLOP_TEXTURE_PRESETS)[number]) => {
    setPfHeroCards([...preset.heroCards])
    setPfBoardCards([...preset.board])
    setPfPosition(preset.position)
    setPfPotType(preset.potType)
    playSound('click')
  }

  // --- Spot Trainer Handlers ---
  const handleAnswerTrainer = (choice: TrainingAction) => {
    if (trainerChoice !== null) return
    const result = gradeTrainingAnswer(activeTrainingSpot, choice)
    setTrainerChoice(choice)
    setTrainerGrade(result)

    const isGood = result.grade === 'Optimal' || result.grade === 'Acceptable'
    setTrainerStats((prev) => {
      const nextStreak = isGood ? prev.streak + 1 : 0
      const st = activeTrainingSpot.street
      return {
        total: prev.total + 1,
        optimal: prev.optimal + (result.grade === 'Optimal' ? 1 : 0),
        acceptable: prev.acceptable + (result.grade === 'Acceptable' ? 1 : 0),
        inaccuracy: prev.inaccuracy + (result.grade === 'Inaccuracy' ? 1 : 0),
        blunder: prev.blunder + (result.grade === 'Blunder' ? 1 : 0),
        streak: nextStreak,
        bestStreak: Math.max(prev.bestStreak, nextStreak),
        evLossBb: round2(prev.evLossBb + result.evLossBb),
        byStreet: {
          ...prev.byStreet,
          [st]: {
            total: prev.byStreet[st].total + 1,
            good: prev.byStreet[st].good + (isGood ? 1 : 0),
          },
        },
      }
    })
    playSound(result.grade === 'Optimal' ? 'win' : result.grade === 'Blunder' ? 'lose' : 'click')
  }

  const handleNextTrainerSpot = () => {
    setTrainerSeed((s) => s + 1)
    setTrainerChoice(null)
    setTrainerGrade(null)
    playSound('deal')
  }

  const handleChangeTrainerFilter = (nextFilter: TrainingSpotFilter) => {
    setTrainerFilter(nextFilter)
    setTrainerChoice(null)
    setTrainerGrade(null)
    setTrainerSeed((s) => s + 1)
    playSound('click')
  }

  const trainerAccuracyPct =
    trainerStats.total > 0
      ? Math.round(((trainerStats.optimal + trainerStats.acceptable * 0.75) / trainerStats.total) * 100)
      : 100

  const minRaiseVal = Math.max(10, toCall || 10)
  const maxRaiseVal = Math.max(minRaiseVal, Math.round(balance || 500))
  const clampedRaise = Math.min(Math.max(minRaiseVal, raiseAmount), maxRaiseVal)

  const { hostMood, hostCallout } = useMemo<{
    hostMood: TableHostMood
    hostCallout: string | null
  }>(() => {
    if (street === 'showdown') {
      const latest = results[0]
      if (heroWonShowdown) {
        const isBig = Boolean(bigWin) || (latest?.multiplier ?? 0) >= 3
        return {
          hostMood: isBig ? 'bigwin' : 'win',
          hostCallout: isBig ? 'MONSTER POT!' : 'SHOWDOWN WIN!',
        }
      }
      return {
        hostMood: 'bust',
        hostCallout: latest?.meta?.folded ? 'DISCIPLINED FOLD' : 'TOUGH SHOWDOWN',
      }
    }
    if (actingBots) {
      return { hostMood: 'tension', hostCallout: 'TABLE ACTING…' }
    }
    if (dealPulse && roundActive) {
      return {
        hostMood: 'deal',
        hostCallout: street === 'preflop' ? 'CARDS IN THE AIR!' : `${street.toUpperCase()} DEALT!`,
      }
    }
    if (roundActive && gtoEnabled && liveAdvice) {
      const rec = liveAdvice.recommendedAction
      if (lastGrade?.grade === 'Optimal') {
        return {
          hostMood: 'win',
          hostCallout:
            rec === 'call'
              ? 'GTO SNAP CALL!'
              : rec === 'raise'
                ? 'OPTIMAL · GTO RAISE!'
                : `OPTIMAL · GTO ${rec.toUpperCase()}!`,
        }
      }
      const gtoCallout =
        rec === 'call'
          ? 'GTO SNAP CALL!'
          : rec === 'raise'
            ? 'GTO VALUE RAISE!'
            : rec === 'check'
              ? 'GTO CHECK BACK!'
              : 'GTO FOLD DISCIPLINE'
      return {
        hostMood: street === 'river' || street === 'turn' ? 'tension' : 'deal',
        hostCallout: gtoCallout,
      }
    }
    if (roundActive) {
      return { hostMood: 'deal', hostCallout: `${street.toUpperCase()} ACTION` }
    }
    return { hostMood: 'idle', hostCallout: null }
  }, [
    actingBots,
    bigWin,
    dealPulse,
    gtoEnabled,
    heroWonShowdown,
    lastGrade?.grade,
    liveAdvice,
    results,
    roundActive,
    street,
  ])

  const renderLiveGtoCoachBody = (isDrawer = false) => (
    <div className="flex h-full flex-col justify-between gap-3">
      {/* Dock Header + Exploit Mode Pills */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--accent-primary)]/18 text-[var(--accent-primary)]">
              <Brain className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-xs font-black uppercase tracking-wider text-white">
                Live GTO Pro Coach
              </h2>
              <p className="text-[10px] font-semibold text-[var(--text-secondary)]">
                {liveAdvice
                  ? `${liveAdvice.street.toUpperCase()} · ${liveAdvice.position} · ${liveAdvice.handCode}`
                  : `${dockMatrixPosition} ${formatScenarioLabel(dockMatrixScenario)}`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="rounded-md border border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/15 px-2.5 py-0.5 text-xs font-black text-[var(--accent-gold)]">
              {heroHandCode ?? dockMiniCell.hand}
            </span>
            {isDrawer && (
              <button
                type="button"
                onClick={() => setMobileCoachOpen(false)}
                aria-label="Close GTO Coach drawer"
                className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Exploit Mode Pills */}
        <div className="grid grid-cols-4 gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1">
          {EXPLOIT_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setExploitMode(m.id)}
              title={m.description}
              className={`min-h-[32px] rounded-lg py-1 text-[10px] font-extrabold transition ${
                exploitMode === m.id
                  ? 'bg-[var(--accent-secondary)] text-white shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-white'
              }`}
            >
              {m.shortLabel}
            </button>
          ))}
        </div>

        {/* Live Frequency Bar + Recommended Move + Sizing */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 p-3">
          {liveAdvice ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Solver Line
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-base font-black uppercase text-[var(--accent-primary)]">
                      {liveAdvice.recommendedAction}
                    </span>
                    <span className="truncate rounded bg-[var(--bg-panel)] px-2 py-0.5 text-[11px] font-bold text-white">
                      {liveAdvice.sizingAdvice}
                    </span>
                  </div>
                </div>
                <span className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-0.5 text-[10px] font-black uppercase text-[var(--text-secondary)]">
                  {liveAdvice.handBucket}
                </span>
              </div>
              <FrequencyBar
                fold={liveAdvice.frequencies.fold}
                call={liveAdvice.frequencies.call}
                raise={liveAdvice.frequencies.raise}
                toCall={street === 'showdown' ? 0 : toCall}
                compact
              />
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Preflop Range Preview ({dockMatrixPosition})
                  </p>
                  <div className="flex items-center gap-1.5">
                    <span className="text-base font-black uppercase text-[var(--accent-primary)]">
                      {dockMiniCell.dominant}
                    </span>
                    <span className="rounded bg-[var(--bg-panel)] px-2 py-0.5 text-[11px] font-bold text-white">
                      {dockMiniCell.hand} · {dockMiniMatrix.sizeLabel}
                    </span>
                  </div>
                </div>
                <span className="rounded-md border border-[var(--accent-gold)]/45 bg-[var(--accent-gold)]/12 px-2 py-0.5 text-[10px] font-black text-[var(--accent-gold)]">
                  VPIP {dockMiniMatrix.summary.vpipPct}%
                </span>
              </div>
              <FrequencyBar
                fold={dockMiniCell.fold}
                call={dockMiniCell.call}
                raise={dockMiniCell.raise}
                toCall={dockMatrixScenario === 'rfi' ? 0 : 1}
                compact
              />
            </div>
          )}
        </div>

        {/* 5 Quantitative KPIs: Equity, Pot Odds, MDF, SPR, EV Edge */}
        <div className="grid grid-cols-5 gap-1.5 text-center tabular-nums">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/85 px-1 py-2">
            <p className="text-[9px] font-bold uppercase text-[var(--text-muted)]">Equity</p>
            <p className="text-xs font-black text-[var(--accent-primary)]">
              {liveAdvice ? `${round2(liveAdvice.equity.equity * 100)}%` : '—'}
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/85 px-1 py-2">
            <p className="text-[9px] font-bold uppercase text-[var(--text-muted)]">Pot Odds</p>
            <p className="text-xs font-black text-[#7cc4ff]">
              {liveAdvice ? `${liveAdvice.potOddsPct}%` : '—'}
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/85 px-1 py-2">
            <p className="text-[9px] font-bold uppercase text-[var(--text-muted)]">MDF</p>
            <p className="text-xs font-black text-white">
              {liveAdvice ? `${Math.round(liveAdvice.mdf * 100)}%` : '—'}
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/85 px-1 py-2">
            <p className="text-[9px] font-bold uppercase text-[var(--text-muted)]">SPR</p>
            <p className="text-xs font-black text-[var(--accent-gold)]">
              {liveAdvice ? liveAdvice.spr : '10.0'}
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/85 px-1 py-2">
            <p className="text-[9px] font-bold uppercase text-[var(--text-muted)]">EV Edge</p>
            <p
              className={`text-xs font-black ${
                !liveAdvice
                  ? 'text-[var(--text-muted)]'
                  : liveAdvice.evDeltaBb >= 0
                    ? 'text-[var(--accent-primary)]'
                    : 'text-[#ff8fa3]'
              }`}
            >
              {liveAdvice
                ? `${liveAdvice.evDeltaBb >= 0 ? '+' : ''}${liveAdvice.evDeltaBb}`
                : '0.0'}
            </p>
          </div>
        </div>
      </div>

      {/* SHARP HIGH-CONTRAST 13x13 POSITION RANGE MATRIX */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-extrabold text-white">
            13×13 {dockMatrixPosition} Range
            {heroHandCode && (
              <span className="ml-1.5 rounded bg-[var(--accent-gold)]/18 px-1.5 py-0.5 text-[10px] font-black text-[var(--accent-gold)]">
                Hero {heroHandCode}
              </span>
            )}
          </span>
          <span className="font-bold text-[var(--text-secondary)] tabular-nums">
            {dockMiniCell.hand}: R{Math.round(dockMiniCell.raise * 100)} / C{Math.round(dockMiniCell.call * 100)}
          </span>
        </div>

        <div
          onMouseLeave={() => setMiniMatrixHover(null)}
          className="grid grid-cols-[repeat(13,minmax(0,1fr))] gap-[2px] rounded-xl border border-[var(--border)] bg-[#08131d] p-1.5 shadow-inner"
        >
          {dockMiniMatrix.cells.map((cell) => {
            const isHeroCell = heroHandCode === cell.hand
            const raisePct = Math.round(cell.raise * 100)
            const callPct = Math.round(cell.call * 100)
            const activeFreq = raisePct + callPct
            const bgStyle =
              activeFreq === 0
                ? undefined
                : {
                    backgroundImage: `linear-gradient(90deg, rgba(0,231,1,0.84) 0% ${raisePct}%, rgba(20,117,225,0.88) ${raisePct}% ${activeFreq}%, rgba(18,32,46,0.92) ${activeFreq}% 100%)`,
                  }
            return (
              <button
                key={cell.hand}
                type="button"
                onMouseEnter={() => setMiniMatrixHover(cell.hand)}
                onClick={() => {
                  setMatrixPosition(dockMatrixPosition)
                  setInspectedHand(cell.hand)
                  setMiniMatrixHover(cell.hand)
                }}
                style={bgStyle}
                title={`${cell.hand}: Raise ${raisePct}% / Call ${callPct}% / Fold ${Math.round(cell.fold * 100)}%`}
                className={`flex aspect-square items-center justify-center rounded-[3px] text-[8px] font-black leading-none tracking-tight transition sm:text-[9px] xl:text-[10px] ${
                  activeFreq === 0
                    ? 'bg-[#102030] text-[#7c94ad] hover:bg-[#193046] hover:text-white'
                    : 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]'
                } ${
                  isHeroCell
                    ? 'z-10 ring-2 ring-[#ffce00] shadow-[0_0_8px_rgba(255,206,0,0.65)]'
                    : miniMatrixHover === cell.hand
                      ? 'z-10 ring-1 ring-white'
                      : ''
                }`}
              >
                {cell.hand}
              </button>
            )
          })}
        </div>
      </div>

      {/* Rolling Session Accuracy + Quick Jump Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]/70 pt-2.5">
        <div className="flex items-center gap-1.5">
          <Award className="h-4 w-4 text-[var(--accent-gold)]" />
          <span className="text-xs font-black text-white tabular-nums">
            {sessionGrades.accuracyPct}% Acc
          </span>
          <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
            ({sessionGrades.totalDecisions})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setMatrixPosition(dockMatrixPosition)
              if (heroHandCode) setInspectedHand(heroHandCode)
              setMobileCoachOpen(false)
              setStudioMode('solver')
            }}
            className="min-h-[34px] rounded-lg border border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/14 px-2.5 py-1 text-[11px] font-black text-[var(--accent-primary)] transition hover:bg-[var(--accent-primary)]/25"
          >
            Solver Lab
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileCoachOpen(false)
              setStudioMode('trainer')
            }}
            className="min-h-[34px] rounded-lg border border-[var(--accent-secondary)]/50 bg-[var(--accent-secondary)]/18 px-2.5 py-1 text-[11px] font-black text-[#7cc4ff] transition hover:bg-[var(--accent-secondary)]/30"
          >
            Spot Drills
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileCoachOpen(false)
              setReplayExpanded((v) => !v)
            }}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-secondary)] hover:text-white"
          >
            <History className="h-3.5 w-3.5" />
            {handHistory.length}
            <ChevronDown
              className={`h-3 w-3 transition-transform ${replayExpanded ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
      </div>
    </div>
  )

  const canSpacebarSng = Boolean(
    studioMode === 'tournament' &&
      tournament &&
      !sngPodiumOpen &&
      ((tournament.street === 'showdown' && !tournament.heroFinished && !tournament.tournamentComplete) ||
        sngHeroTurn),
  )

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (studioMode === 'tournament' && tournament && !sngPodiumOpen) {
      if (tournament.street === 'showdown' && !tournament.heroFinished && !tournament.tournamentComplete) {
        handleTournamentNextHand()
      } else if (sngHeroTurn) {
        handleTournamentHeroAction(sngToCall > 0 ? 'call' : 'check')
      }
      return
    }
    if (studioMode === 'table' && !roundActive && balance >= stake) {
      dealNewHand(stake)
    }
  }, Boolean(bigWin) || canSpacebarSng || (studioMode === 'table' && !roundActive && balance >= stake))

  const activeSngRunning = Boolean(tournament && !tournament.heroFinished)

  return (
    <GameWorkspace
      game="poker"
      onPlay={dealNewHand}
      results={results}
      hideBetDock
      activeRound={roundActive || activeSngRunning}
      supportsAuto={false}
      expectedMultiplier={expectedMult}
      turboMode={turboMode}
    >
      <div className="space-y-3">
        {/* TOP 5-MODE PRO SWITCHER BAR — FULL-WIDTH CINEMA ARENA HEADER */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-2 shadow-[0_8px_24px_rgba(0,0,0,0.28)] sm:px-3">
          <div
            role="tablist"
            aria-label="Poker GTO Studio Modes"
            className="flex flex-wrap items-center gap-1.5"
          >
            {(
              [
                { id: 'table', label: '6-Max Table + Live GTO', shortLabel: 'Table + GTO', icon: Layers },
                { id: 'tournament', label: '🏆 Tournament (SNG)', shortLabel: '🏆 SNG', icon: Trophy },
                { id: 'solver', label: 'GTO Range & Postflop Solver', shortLabel: 'GTO Solver', icon: Grid3X3 },
                { id: 'trainer', label: 'Spot Trainer Drills', shortLabel: 'Spot Drills', icon: Target },
                { id: 'icm', label: 'ICM Calculator', shortLabel: 'ICM Calc', icon: Calculator },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon
              const active = studioMode === tab.id
              const isTournamentTab = tab.id === 'tournament'
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    triggerHaptic('tap')
                    setStudioMode(tab.id)
                  }}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-black transition sm:px-3 ${
                    active
                      ? isTournamentTab
                        ? 'border-[#ffce00]/80 bg-gradient-to-r from-[#ffce00]/22 to-[#00e701]/18 text-[#ffd54f] shadow-[0_0_18px_rgba(255,206,0,0.24)]'
                        : 'border-[var(--accent-primary)]/70 bg-[var(--accent-primary)]/18 text-[var(--accent-primary)] shadow-[0_0_14px_rgba(0,231,1,0.16)]'
                      : isTournamentTab
                        ? 'border-[#ffce00]/40 bg-[#ffce00]/8 text-[#ffd54f] hover:border-[#ffce00]/75 hover:bg-[#ffce00]/16'
                        : 'border-[var(--border)]/80 bg-[var(--bg-canvas)]/75 text-[var(--text-secondary)] hover:border-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden sm:inline">{tab.label}</span>
                  <span className="sm:hidden">{tab.shortLabel}</span>
                  {isTournamentTab && activeSngRunning && tournament && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#00e701]/20 px-1.5 py-0.5 text-[9px] font-black text-[#00e701] tabular-nums">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00e701]" />
                      {tournament.activePlayersCount}/6
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                toggleHaptics()
                playSound('click')
                if (!hapticsEnabled) {
                  // Provide immediate tactile confirmation when enabling vibration
                  window.setTimeout(() => triggerHaptic('tap'), 10)
                }
              }}
              aria-pressed={hapticsEnabled}
              title="Toggle tactile vibration feedback on phones & haptic devices"
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                hapticsEnabled
                  ? 'border-[#ffce00]/55 bg-[#ffce00]/12 text-[#ffd54f]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Vibrate className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden md:inline">Haptics: {hapticsEnabled ? 'ON' : 'OFF'}</span>
              <span className="md:hidden">{hapticsEnabled ? 'Vibe' : 'Off'}</span>
            </button>
            {studioMode === 'table' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setTableRangeOpen((prev) => !prev)
                  }}
                  aria-pressed={tableRangeOpen}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-extrabold transition ${
                    tableRangeOpen
                      ? 'border-[var(--accent-gold)]/70 bg-[var(--accent-gold)]/16 text-[var(--accent-gold)] shadow-[0_0_14px_rgba(255,206,0,0.18)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--accent-gold)]/50 hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Grid3X3 className="h-3.5 w-3.5" />
                  <span>Range &amp; Equity</span>
                  {hero.length >= 2 && villainRange.size > 0 && (
                    <span className="rounded bg-black/35 px-1.5 py-0.5 font-mono text-[10px] font-black text-[var(--accent-gold)] tabular-nums">
                      {equityResult.equityPct.toFixed(0)}%
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setGtoEnabled((prev) => !prev)}
                  aria-pressed={gtoEnabled}
                  className={`hidden min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-extrabold transition lg:inline-flex ${
                    gtoEnabled
                      ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/14 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Brain className="h-3.5 w-3.5" />
                  Coach: {gtoEnabled ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => setMobileCoachOpen(true)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/14 px-3 py-1.5 text-[11px] font-extrabold text-[var(--accent-primary)] transition hover:bg-[var(--accent-primary)]/22 lg:hidden"
                >
                  <Brain className="h-3.5 w-3.5" />
                  GTO Coach
                </button>
              </>
            )}
          </div>
        </div>

        {/* =================================================================== */}
        {/* MODE 1: FULL-WIDTH CINEMA 6-MAX OVAL FELT TABLE + LIVE GTO COACH    */}
        {/* =================================================================== */}
        {studioMode === 'table' && (
          <div className="space-y-3">
            {/* SLEEK COMPACT TOP CONTROL BAR: LIVE2D POKER SHARK + FORMAT + STAKE + DEAL HAND */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/95 px-3 py-2 shadow-[0_8px_24px_rgba(0,0,0,0.28)]">
              <Live2DTableHost
                hostId="poker"
                mood={hostMood}
                callout={hostCallout}
                compact
                className="w-full sm:w-auto sm:max-w-[260px]"
              />
              {/* Format Selector */}
              <div className="flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1">
                {(['VIP Ring', '6-Max SNG'] as const).map((item) => (
                  <button
                    key={item}
                    type="button"
                    disabled={roundActive}
                    onClick={() => {
                      setMode(item)
                      if (item === '6-Max SNG') {
                        triggerHaptic('tap')
                        setStudioMode('tournament')
                      }
                    }}
                    className={`min-h-[36px] rounded-lg px-3 py-1 text-xs font-extrabold transition ${
                      mode === item
                        ? 'bg-[var(--accent-primary)]/18 text-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/50'
                        : 'text-[var(--text-secondary)] hover:text-white'
                    } disabled:opacity-45`}
                  >
                    {item}
                  </button>
                ))}
              </div>

              {/* Stake Presets (10 / 25 / 50 / 100 GC) */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
                  Blind Stake
                </span>
                <div className="flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1">
                  {STAKE_PRESETS.map((val) => (
                    <button
                      key={val}
                      type="button"
                      disabled={roundActive}
                      onClick={() => setStake(val)}
                      className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-black tabular-nums transition ${
                        stake === val
                          ? 'bg-[var(--accent-gold)] text-[#171204] shadow-sm'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel)] hover:text-white'
                      } disabled:opacity-45`}
                    >
                      {val} GC
                    </button>
                  ))}
                </div>
              </div>

              {/* Primary Deal / New Hand CTA */}
              <button
                type="button"
                disabled={roundActive || balance < stake}
                onClick={() => dealNewHand(stake)}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent-primary)] px-5 py-2 text-xs font-black uppercase tracking-wider text-[#051a08] shadow-[0_0_20px_rgba(0,231,1,0.32)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40 sm:flex-none"
              >
                <Play className="h-4 w-4 fill-current" />
                {street === 'idle' ? `Deal Hand · ${stake} GC` : `New Hand · ${stake} GC`}
              </button>
            </div>

            {/* INLINE LIVE RANGE & EQUITY DRAWER ON TABLE VIEW (NO TAB SWITCH NEEDED) */}
            {tableRangeOpen && (
              <section
                aria-label="Table Live Villain Range and Equity Inspector"
                className="overflow-hidden rounded-2xl border border-[var(--accent-gold)]/40 bg-[var(--bg-panel)] p-3.5 shadow-[0_14px_34px_rgba(0,0,0,0.36)] sm:p-4"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)]/70 pb-2.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-xs font-black uppercase tracking-wider text-[var(--accent-gold)] sm:text-sm">
                        Live Equity vs Villain Range
                      </h2>
                      <span className="rounded-full border border-sky-400/45 bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-black text-sky-200 tabular-nums">
                        {villainRangeStats.combos} combos · {villainRangeStats.pct.toFixed(1)}%
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      Paint Villain&apos;s range or apply a 1-click GTO preset right beside your live table hand.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTableRangeOpen(false)}
                    aria-label="Close live range and equity panel"
                    className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Preset Pills + Live Win/Tie/Equity Meter */}
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {VILLAIN_RANGE_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyVillainPreset(preset.hands)}
                        className={`rounded-lg border px-2.5 py-1 text-[10px] font-black transition ${
                          preset.id === 'clear'
                            ? 'border-rose-400/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
                            : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:border-[var(--accent-gold)]/60 hover:text-[var(--accent-gold)]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  {hero.length >= 2 && villainRange.size > 0 ? (
                    <div className="flex min-w-[210px] flex-col gap-1">
                      <div className="flex items-center justify-between gap-3 text-[11px] font-black tabular-nums">
                        <span className="text-[#00e701]">Win {equityResult.winPct.toFixed(1)}%</span>
                        <span className="text-[#7cc4ff]">Tie {equityResult.tiePct.toFixed(1)}%</span>
                        <strong className="text-[var(--accent-gold)]">
                          Equity {equityResult.equityPct.toFixed(1)}%
                        </strong>
                      </div>
                      <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#132230]">
                        <div
                          className="h-full bg-[#00e701] transition-all duration-300"
                          style={{ width: `${Math.min(100, equityResult.winPct)}%` }}
                        />
                        <div
                          className="h-full bg-[#38bdf8] transition-all duration-300"
                          style={{ width: `${Math.min(100, equityResult.tiePct)}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    <span className="text-[11px] font-bold text-[var(--text-muted)]">
                      {hero.length < 2
                        ? 'Deal a hand to calculate live Hero equity'
                        : 'Select Villain combos to evaluate equity'}
                    </span>
                  )}
                </div>

                {/* Interactive 13x13 Table Villain Range Grid */}
                <div className="overflow-x-auto">
                  <div className="grid min-w-[340px] max-w-[540px] grid-cols-[repeat(13,minmax(0,1fr))] gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1.5">
                    {rangeMatrix.cells.map((cell) => {
                      const isHeroCell = heroHandCode === cell.hand
                      const isVillain = villainRange.has(cell.hand)
                      return (
                        <button
                          key={`table-range-${cell.hand}`}
                          type="button"
                          onClick={() => {
                            setInspectedHand(cell.hand)
                            setVillainRange((prev) => {
                              const next = new Set(prev)
                              if (next.has(cell.hand)) next.delete(cell.hand)
                              else next.add(cell.hand)
                              return next
                            })
                          }}
                          title={`${cell.hand} (${cell.combos} combos) — Click to toggle in Villain range`}
                          className={`relative flex aspect-square items-center justify-center rounded-[4px] text-[8px] font-black leading-none transition sm:text-[10px] ${
                            isVillain
                              ? 'bg-gradient-to-br from-sky-500/80 to-indigo-600/85 text-white shadow-inner'
                              : 'bg-[#12212e] text-[var(--text-muted)]/75 hover:bg-[#1a2f42] hover:text-white'
                          } ${
                            isHeroCell
                              ? 'z-10 ring-2 ring-[var(--accent-gold)] ring-offset-1 ring-offset-[var(--bg-canvas)]'
                              : ''
                          }`}
                        >
                          {cell.hand}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </section>
            )}

            {/* CINEMA SPLIT: SPACIOUS OVAL EMERALD FELT (64% or 100%) + GTO COACH (36% desktop) */}
            <div className="flex flex-col gap-3.5 lg:flex-row lg:items-stretch">
              {/* LEFT / FULL: SPACIOUS OVAL EMERALD FELT 6-MAX TABLE + UNIFIED ACTION BAR */}
              <div
                className={`flex min-w-0 flex-col gap-3 transition-all duration-200 ${
                  gtoEnabled ? 'w-full lg:w-[64%]' : 'w-full'
                }`}
              >
                {/* BEVELED MAHOGANY & BRASS RAIL -> EMERALD CASINO FELT OVAL */}
                <div className="relative overflow-hidden rounded-[32px] border-[3px] border-[#b98b3e]/80 bg-gradient-to-b from-[#4c2716] via-[#2e150c] to-[#1a0b06] p-2 shadow-[0_24px_60px_rgba(0,0,0,0.62),inset_0_2px_4px_rgba(255,215,128,0.28)] sm:rounded-[78px] sm:p-3 lg:rounded-[110px]">
                  <div className="relative flex min-h-[470px] flex-col justify-between gap-3 overflow-hidden rounded-[24px] border-2 border-[#d4af37]/55 bg-[radial-gradient(ellipse_at_50%_40%,#177c50_0%,#0f5737_46%,#083421_82%,#052115_100%)] px-2.5 py-3 shadow-[inset_0_0_64px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.14)] sm:min-h-[530px] sm:gap-4 sm:rounded-[66px] sm:px-5 sm:py-4 lg:rounded-[96px]">
                    {/* Inner decorative brass betting line oval */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-3 rounded-[18px] border border-[#f5c451]/18 sm:inset-5 sm:rounded-[54px] lg:rounded-[84px]"
                    />

                    {/* Top Status Ribbon & Street Pills */}
                    <div className="relative z-10 flex flex-wrap items-center justify-between gap-1.5 px-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="truncate rounded-full border border-white/15 bg-[#071520]/90 px-3 py-1 text-[11px] font-bold text-white shadow">
                          {message}
                        </span>
                        {gtoEnabled && lastGrade && (
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider shadow ${gradeBadgeClass(lastGrade.grade)}`}
                          >
                            {lastGrade.grade}
                            {lastGrade.evLossBb > 0 ? ` -${lastGrade.evLossBb}BB` : ''}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-0.5 rounded-full border border-white/15 bg-[#071520]/90 p-0.5 text-[9px] font-extrabold uppercase shadow">
                        {STREETS.map((s) => (
                          <span
                            key={s}
                            className={`rounded-full px-2 py-0.5 transition ${
                              street === s
                                ? 'bg-[var(--accent-primary)] text-[#04180a]'
                                : 'text-[#8ea5bc]'
                            }`}
                          >
                            {s === 'preflop' ? 'Pre' : s === 'showdown' ? 'Show' : s}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* 5 AI OPPONENTS ARRANGED CLEANLY AROUND THE UPPER OVAL ARC */}
                    <div className="relative z-10 flex flex-wrap justify-center gap-1.5 sm:grid sm:grid-cols-5 sm:items-start sm:gap-2.5">
                      {bots.map((bot, idx) => {
                        const badgeText = bot.handName ?? bot.lastAction
                        const arcOffset =
                          idx === 0 || idx === 4
                            ? 'sm:mt-6'
                            : idx === 1 || idx === 3
                              ? 'sm:mt-1.5'
                              : 'sm:mt-0'
                        const isActing = actingBots && !bot.folded

                        return (
                          <div
                            key={bot.id}
                            className={`relative flex w-[calc(33.333%-4px)] flex-col items-center rounded-2xl border px-1.5 py-2 text-center backdrop-blur-md transition sm:w-auto sm:px-2 sm:py-2.5 ${arcOffset} ${
                              bot.isWinner
                                ? 'border-[#ffce00] bg-[#16281c]/95 ring-2 ring-[#ffce00]/55 shadow-[0_0_24px_rgba(255,206,0,0.42)]'
                                : isActing
                                  ? 'border-[#00e701] bg-[#0b1f2a]/95 ring-2 ring-[#00e701]/50 shadow-[0_0_20px_rgba(0,231,1,0.34)]'
                                  : bot.folded
                                    ? 'border-white/10 bg-[#08131d]/65 opacity-55'
                                    : 'border-white/20 bg-[#091824]/92 shadow-[0_8px_20px_rgba(0,0,0,0.42)]'
                            }`}
                          >
                            {dealerSeat === idx && (
                              <motion.span
                                layoutId="poker-dealer-button"
                                className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full border-2 border-[#08141e] bg-[#ffce00] text-[10px] font-black text-[#171204] shadow-md"
                                title="Dealer Button"
                              >
                                D
                              </motion.span>
                            )}

                            {/* Bright Avatar Circle */}
                            <div
                              className={`relative rounded-full p-0.5 ${
                                bot.isWinner
                                  ? 'bg-gradient-to-tr from-[#ffce00] to-[#fff0a6]'
                                  : isActing
                                    ? 'bg-gradient-to-tr from-[#00e701] to-[#69ff97]'
                                    : 'bg-gradient-to-tr from-[#d4af37]/75 to-white/35'
                              }`}
                            >
                              <img
                                src={bot.avatar}
                                alt={`${bot.name} avatar`}
                                className="h-9 w-9 rounded-full bg-[#0e2030] object-cover sm:h-11 sm:w-11"
                                draggable={false}
                              />
                            </div>

                            {/* High-Contrast White Name */}
                            <p className="mt-1 max-w-full truncate text-[11px] font-extrabold tracking-tight text-white sm:text-xs">
                              {bot.name}
                            </p>

                            {/* Bright Gold Stack GC Pill */}
                            <span className="mt-0.5 inline-flex items-center rounded-full border border-[#f5c451]/55 bg-[#10212e] px-2 py-0.5 text-[9px] font-black text-[#ffd54f] tabular-nums sm:text-[10px]">
                              {bot.stack.toLocaleString('en-US')} GC
                            </span>

                            {/* Bold Action Badge */}
                            <AnimatePresence mode="wait">
                              <motion.span
                                key={badgeText}
                                initial={{ scale: 0.85, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                exit={{ opacity: 0 }}
                                className={`mt-1 inline-flex max-w-full truncate rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-wide ${botActionBadgeTone(badgeText)}`}
                              >
                                {badgeText}
                              </motion.span>
                            </AnimatePresence>

                            {/* Crisp Readable Card Backs / Showdown Face-Up Cards */}
                            {bot.cards.length > 0 && !bot.folded && (
                              <div className="mt-1.5">
                                <CardRow
                                  cards={bot.cards}
                                  hidden={street !== 'showdown'}
                                  size="xs"
                                  turbo={turboMode}
                                />
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>

                    {/* CENTER FELT: CRISP GOLD POT BADGE + LARGE COMMUNITY BOARD CARDS */}
                    <div className="relative z-10 mx-auto flex w-full max-w-[490px] flex-col items-center gap-2.5 rounded-3xl border border-[#f5c451]/25 bg-[#062318]/72 px-3 py-3 shadow-[inset_0_2px_18px_rgba(0,0,0,0.42)] backdrop-blur-[2px] sm:px-5 sm:py-3.5">
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <motion.div
                          key={pot}
                          initial={{ scale: 1.12 }}
                          animate={{ scale: 1 }}
                          transition={{ type: 'spring', stiffness: 320, damping: 18 }}
                          className="inline-flex items-center gap-2 rounded-full border-2 border-[#ffce00]/75 bg-[#081621]/95 px-4 py-1 shadow-[0_6px_18px_rgba(0,0,0,0.45),0_0_16px_rgba(255,206,0,0.18)]"
                        >
                          <span className="h-2.5 w-2.5 rounded-full bg-[#ffce00] shadow-[0_0_8px_#ffce00]" />
                          <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[#ffd54f]">
                            Pot
                          </span>
                          <strong className="text-sm font-black text-white tabular-nums sm:text-base">
                            {formatCredits(pot)}
                          </strong>
                        </motion.div>

                        <span className="inline-flex items-center gap-1 rounded-full border border-[#00e701]/50 bg-[#081a14]/90 px-3 py-1 text-[11px] font-extrabold text-[#5eff60]">
                          <Sparkles className="h-3.5 w-3.5" />
                          {strengthBadge}
                        </span>
                      </div>

                      {/* Community Board Slots / Large High-Contrast Cards */}
                      <div className="flex min-h-[88px] items-center justify-center gap-1 sm:min-h-[112px] sm:gap-2">
                        {community.length > 0 ? (
                          <CardRow
                            cards={community}
                            size="md"
                            turbo={turboMode}
                            activeGlow={roundActive || street === 'showdown'}
                          />
                        ) : (
                          Array.from({ length: 5 }, (_, slot) => (
                            <div
                              key={slot}
                              className="grid h-[82px] w-[56px] place-items-center rounded-[9px] border border-dashed border-[#f5c451]/35 bg-[#041b12]/65 text-[9px] font-black tracking-wider text-[#8cc7ab] sm:h-[106px] sm:w-[76px] sm:rounded-[11px] sm:text-[10px]"
                            >
                              {slot < 3 ? 'FLOP' : slot === 3 ? 'TURN' : 'RIVER'}
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    {/* BOTTOM-CENTER: LARGE CRISP HERO HOLE CARDS + HERO SEAT BADGE */}
                    <div className="relative z-10 flex flex-col items-center">
                      <div
                        className={`relative flex flex-wrap items-center justify-center gap-3.5 rounded-2xl border-2 px-4 py-2.5 backdrop-blur-md transition sm:gap-5 sm:px-5 sm:py-3 ${
                          heroWonShowdown
                            ? 'border-[#00e701] bg-[#092418]/95 ring-2 ring-[#00e701]/50 shadow-[0_0_28px_rgba(0,231,1,0.35)]'
                            : heroTurn
                              ? 'border-[#ffce00] bg-[#091824]/95 ring-2 ring-[#ffce00]/45 shadow-[0_0_26px_rgba(255,206,0,0.3)]'
                              : 'border-white/25 bg-[#091824]/92 shadow-[0_12px_28px_rgba(0,0,0,0.48)]'
                        }`}
                      >
                        {dealerSeat === 5 && (
                          <motion.span
                            layoutId="poker-dealer-button"
                            className="absolute -right-2 -top-2 grid h-6 w-6 place-items-center rounded-full border-2 border-[#08141e] bg-[#ffce00] text-[10px] font-black text-[#171204] shadow-md"
                            title="Dealer Button"
                          >
                            D
                          </motion.span>
                        )}

                        <div className="space-y-1 text-left">
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-black tracking-tight text-white">You (Hero)</p>
                            <span className="rounded-md border border-[#ffce00]/55 bg-[#ffce00]/18 px-2 py-0.5 text-[10px] font-black text-[#ffce00]">
                              {heroPosition}
                            </span>
                            {heroTurn && (
                              <span className="rounded-full bg-[#00e701] px-2 py-0.5 text-[9px] font-black uppercase text-[#04180a]">
                                Your Turn
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-extrabold text-[#5eff60]">{strengthBadge}</p>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold tabular-nums">
                            <span className="rounded-full border border-[#f5c451]/50 bg-[#10212e] px-2 py-0.5 text-[#ffd54f]">
                              Stack {formatCredits(balance)}
                            </span>
                            {heroCommitted > 0 && (
                              <span className="text-[#9cb6cf]">
                                In Pot {formatCredits(heroCommitted)}
                              </span>
                            )}
                          </div>
                        </div>

                        {hero.length > 0 ? (
                          <CardRow
                            cards={hero}
                            size="lg"
                            turbo={turboMode}
                            activeGlow={roundActive || heroWonShowdown}
                          />
                        ) : (
                          <div className="flex gap-2">
                            {[0, 1].map((i) => (
                              <div
                                key={i}
                                className="grid h-[96px] w-[68px] place-items-center rounded-[11px] border border-dashed border-[#f5c451]/40 bg-[#051822]/70 text-[10px] font-extrabold text-[#8ea8c2] sm:h-[118px] sm:w-[84px]"
                              >
                                HERO
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* ONE UNIFIED HIGH-CONTRAST ACTION BAR (FOLD · CHECK/CALL · RAISE + SLIDER + ⅓ / ½ / POT / ALL-IN) */}
                <div className="space-y-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3 shadow-[0_12px_28px_rgba(0,0,0,0.34)]">
                  {/* Row 1: Primary Touch-Friendly Action Buttons */}
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleAction('fold')}
                      disabled={!heroTurn}
                      className="min-h-[44px] rounded-xl border border-[#ed4163]/75 bg-[#ed4163]/20 px-3 py-2 text-xs font-black uppercase tracking-wider text-[#ff9bb0] transition hover:bg-[#ed4163] hover:text-white active:scale-[0.98] disabled:opacity-35 sm:text-sm"
                    >
                      Fold
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAction('check-call')}
                      disabled={!heroTurn || (toCall > 0 && balance < toCall)}
                      className="min-h-[44px] rounded-xl bg-[#1475e1] px-3 py-2 text-xs font-black uppercase tracking-wider text-white shadow-[0_4px_14px_rgba(20,117,225,0.32)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-35 sm:text-sm"
                    >
                      {toCall > 0 ? `Call ${formatCredits(toCall)}` : 'Check'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAction('raise')}
                      disabled={!heroTurn || balance < clampedRaise}
                      className="min-h-[44px] rounded-xl bg-[#00e701] px-3 py-2 text-xs font-black uppercase tracking-wider text-[#051a08] shadow-[0_4px_16px_rgba(0,231,1,0.32)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-35 sm:text-sm"
                    >
                      Raise {formatCredits(clampedRaise)}
                    </button>
                  </div>

                  {/* Row 2: Raise Slider + ⅓ / ½ / Pot / All-In Touch Presets */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]/60 pt-2.5">
                    <div className="flex min-w-[160px] flex-1 items-center gap-2.5">
                      <span className="shrink-0 text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
                        Sizing
                      </span>
                      <input
                        type="range"
                        aria-label="Raise amount"
                        min={minRaiseVal}
                        max={maxRaiseVal}
                        step={5}
                        value={clampedRaise}
                        onChange={(e) => setRaiseAmount(Number(e.target.value))}
                        disabled={!heroTurn}
                        className="h-2 flex-1 cursor-pointer accent-[#00e701] disabled:opacity-40"
                      />
                      <span className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-1 text-xs font-black text-[var(--accent-gold)] tabular-nums">
                        {formatCredits(clampedRaise)}
                      </span>
                    </div>

                    <div className="grid w-full grid-cols-4 gap-1.5 sm:w-auto sm:flex">
                      {[
                        { label: '⅓ Pot', val: Math.max(minRaiseVal, Math.round(pot / 3)) },
                        { label: '½ Pot', val: Math.max(minRaiseVal, Math.round(pot / 2)) },
                        { label: 'Pot', val: Math.max(minRaiseVal, Math.round(pot)) },
                        { label: 'All-In', val: maxRaiseVal },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          disabled={!heroTurn}
                          onClick={() =>
                            setRaiseAmount(Math.min(maxRaiseVal, Math.max(minRaiseVal, preset.val)))
                          }
                          className={`min-h-[44px] rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold transition active:scale-[0.97] disabled:opacity-35 ${
                            preset.label === 'All-In'
                              ? 'border-[#ffce00]/55 bg-[#ffce00]/14 text-[#ffd54f] hover:bg-[#ffce00]/25'
                              : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-white/30 hover:text-white'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* DESKTOP COLLAPSIBLE LIVE GTO PRO COACH PANEL (lg:w-[36%]) */}
              {gtoEnabled && (
                <aside
                  aria-label="Live GTO Pro Coach Dock"
                  className="hidden min-w-0 flex-col rounded-2xl border border-[var(--accent-primary)]/40 bg-[var(--bg-panel)] p-3.5 shadow-[0_14px_34px_rgba(0,0,0,0.38)] lg:flex lg:w-[36%]"
                >
                  {renderLiveGtoCoachBody(false)}
                </aside>
              )}
            </div>

            {/* MOBILE & TABLET FLOATING GTO COACH PILL BUTTON (< 1024px) */}
            <button
              type="button"
              onClick={() => setMobileCoachOpen(true)}
              aria-label="Open Live GTO Pro Coach"
              className="fixed bottom-[78px] right-3 z-30 inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[#00e701]/70 bg-[#0b1f2c]/95 px-4 py-2 text-xs font-black text-white shadow-[0_10px_28px_rgba(0,0,0,0.55),0_0_18px_rgba(0,231,1,0.28)] backdrop-blur-md transition hover:brightness-110 active:scale-[0.97] lg:hidden"
            >
              <Brain className="h-4 w-4 text-[#00e701]" />
              <span>GTO Coach</span>
              {liveAdvice && roundActive ? (
                <span className="rounded-full bg-[#00e701]/20 px-2 py-0.5 text-[10px] font-black uppercase text-[#5eff60]">
                  {liveAdvice.recommendedAction}
                </span>
              ) : (
                <span className="rounded-full bg-[#ffce00]/20 px-2 py-0.5 text-[10px] font-black text-[#ffd54f] tabular-nums">
                  {sessionGrades.accuracyPct}%
                </span>
              )}
            </button>

            {/* MOBILE & TABLET SLIDE-UP BOTTOM SHEET DRAWER (< 1024px) */}
            <AnimatePresence>
              {mobileCoachOpen && (
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Live GTO Pro Coach Drawer"
                  className="fixed inset-0 z-50 flex flex-col justify-end lg:hidden"
                >
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    onClick={() => setMobileCoachOpen(false)}
                    className="absolute inset-0 bg-black/70 backdrop-blur-xs"
                  />
                  <motion.div
                    initial={{ y: '100%' }}
                    animate={{ y: 0 }}
                    exit={{ y: '100%' }}
                    transition={{ type: 'spring', stiffness: 320, damping: 32 }}
                    className="relative z-10 max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border-t border-[var(--accent-primary)]/45 bg-[var(--bg-panel)] px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[0_-18px_50px_rgba(0,0,0,0.65)]"
                  >
                    <div
                      aria-hidden="true"
                      className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-white/20"
                    />
                    {renderLiveGtoCoachBody(true)}
                  </motion.div>
                </div>
              )}
            </AnimatePresence>

            {/* Collapsible Session Grader & Step-by-Step Hand Replay (never pushes table/coach below fold) */}
            <AnimatePresence initial={false}>
              {replayExpanded && (
                <motion.section
                  aria-label="Session GTO Grader and Hand Replay"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]"
                >
                  <div className="space-y-3 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <History className="h-4 w-4 text-[var(--accent-primary)]" />
                        <h3 className="text-xs font-black uppercase tracking-wider text-[var(--text-primary)]">
                          Session Grader & Hand Replay
                        </h3>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold tabular-nums">
                        <span className="text-[#00e701]">Optimal: {sessionGrades.counts.Optimal}</span>
                        <span className="text-[#7cc4ff]">Acceptable: {sessionGrades.counts.Acceptable}</span>
                        <span className="text-[#ffce00]">Inaccuracy: {sessionGrades.counts.Inaccuracy}</span>
                        <span className="text-[#ff8fa3]">Blunder: {sessionGrades.counts.Blunder}</span>
                        <span className="text-[var(--text-muted)]">EV Loss: -{sessionGrades.totalEvLossBb} BB</span>
                      </div>
                    </div>

                    <div className="grid gap-3 lg:grid-cols-[240px_minmax(0,1fr)]">
                      <div className="space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 p-2.5">
                        <p className="px-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                          Recorded Hands ({handHistory.length})
                        </p>
                        {handHistory.length === 0 ? (
                          <p className="p-3 text-center text-[11px] text-[var(--text-muted)]">
                            Finish a hand to unlock step-by-step GTO replay.
                          </p>
                        ) : (
                          <div className="max-h-[240px] space-y-1.5 overflow-y-auto pr-0.5">
                            {handHistory.map((rec) => {
                              const active = selectedHistoryRecord?.id === rec.id
                              return (
                                <button
                                  key={rec.id}
                                  type="button"
                                  onClick={() => setSelectedHistoryId(rec.id)}
                                  className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left transition ${
                                    active
                                      ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/12'
                                      : 'border-[var(--border)] bg-[var(--bg-panel)]/70 hover:border-[var(--text-muted)]'
                                  }`}
                                >
                                  <div>
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-xs font-black text-[var(--text-primary)]">
                                        #{rec.handNumber} · {rec.heroHandCode}
                                      </span>
                                      <span className="rounded bg-[var(--bg-canvas)] px-1 text-[9px] font-bold text-[var(--accent-gold)]">
                                        {rec.position}
                                      </span>
                                    </div>
                                    <p
                                      className={`text-[10px] font-bold tabular-nums ${
                                        rec.heroNet >= 0 ? 'text-[#00e701]' : 'text-[#ff8fa3]'
                                      }`}
                                    >
                                      {rec.heroNet >= 0 ? '+' : ''}
                                      {formatCredits(rec.heroNet)}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <span className="text-[11px] font-black text-[var(--text-primary)] tabular-nums">
                                      {Math.round(rec.averageAccuracy)}%
                                    </span>
                                    <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                                  </div>
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>

                      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 p-3">
                        {selectedHistoryRecord ? (
                          <div className="space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)]/70 pb-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-black text-[var(--text-primary)]">
                                  Hand #{selectedHistoryRecord.handNumber} ({selectedHistoryRecord.position})
                                </span>
                                <div className="flex items-center gap-1">
                                  {selectedHistoryRecord.heroCards.map((c) => {
                                    const b = formatCodeBadge(c)
                                    return (
                                      <span
                                        key={c}
                                        className={`rounded bg-white px-1.5 py-0.5 text-[10px] font-black ${
                                          b.isRed ? 'text-[#dc2626]' : 'text-[#0f172a]'
                                        }`}
                                      >
                                        {b.text}
                                      </span>
                                    )
                                  })}
                                </div>
                                {selectedHistoryRecord.finalBoard.length > 0 && (
                                  <div className="flex items-center gap-1 border-l border-[var(--border)] pl-2">
                                    {selectedHistoryRecord.finalBoard.map((c) => {
                                      const b = formatCodeBadge(c)
                                      return (
                                        <span
                                          key={c}
                                          className={`rounded bg-white/95 px-1.5 py-0.5 text-[10px] font-black ${
                                            b.isRed ? 'text-[#dc2626]' : 'text-[#0f172a]'
                                          }`}
                                        >
                                          {b.text}
                                        </span>
                                      )
                                    })}
                                  </div>
                                )}
                              </div>
                              <span className="text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
                                Accuracy <strong className="text-[var(--accent-primary)]">{selectedHistoryRecord.averageAccuracy}%</strong> · EV Loss -{selectedHistoryRecord.totalEvLossBb} BB
                              </span>
                            </div>

                            <div className="space-y-2">
                              {selectedHistoryRecord.decisions.map((step, idx) => (
                                <div
                                  key={`${step.street}-${idx}`}
                                  className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/85 p-2.5 text-xs"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-black uppercase text-[var(--text-secondary)]">
                                        {step.street}
                                      </span>
                                      <span className="font-extrabold text-[var(--text-primary)]">
                                        You chose <span className="uppercase text-[var(--accent-gold)]">{step.action}</span>
                                      </span>
                                      <span className="text-[11px] text-[var(--text-muted)]">
                                        (Solver: {step.recommendedAction.toUpperCase()})
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <span className={`rounded border px-2 py-0.5 text-[10px] font-black uppercase ${gradeBadgeClass(step.grade)}`}>
                                        {step.grade}
                                      </span>
                                      {step.evLossBb > 0 && (
                                        <span className="text-[10px] font-bold text-[#ff8fa3] tabular-nums">
                                          -{step.evLossBb} BB
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="mt-1.5">
                                    <FrequencyBar
                                      fold={step.frequencies.fold}
                                      call={step.frequencies.call}
                                      raise={step.frequencies.raise}
                                      toCall={step.toCall}
                                      compact
                                    />
                                  </div>
                                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">{step.rationale}</p>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <div className="grid min-h-[120px] place-items-center text-center text-xs text-[var(--text-muted)]">
                            Play any hand and make street decisions to inspect your GTO grade & EV breakdown here.
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </motion.section>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* =================================================================== */}
        {/* MODE 1B: 6-MAX SIT & GO CHAMPIONSHIP TOURNAMENT ARENA              */}
        {/* =================================================================== */}
        {studioMode === 'tournament' && (
          <div className="space-y-3">
            {/* TOURNAMENT LOBBY VIEW (WHEN NO ACTIVE SNG) */}
            {!tournament && (
              <section
                aria-label="6-Max Sit and Go Championship Lobby"
                className="space-y-3.5"
              >
                {/* SNG Career Trophy Strip */}
                <div
                  aria-label="SNG Career Stats Strip"
                  className="grid grid-cols-2 gap-1.5 rounded-2xl border border-[#ffce00]/40 bg-gradient-to-r from-[#13222e] via-[#0e1b26] to-[#13222e] p-2.5 shadow-[0_10px_28px_rgba(0,0,0,0.34)] sm:grid-cols-5 sm:gap-2 sm:p-3"
                >
                  <div className="min-w-0 rounded-xl border border-white/10 bg-[var(--bg-canvas)]/80 px-2.5 py-2 tabular-nums">
                    <p className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Played
                    </p>
                    <p className="truncate text-sm font-black text-white sm:text-base">
                      {sngCareer.sngPlayed}
                    </p>
                  </div>
                  <div className="min-w-0 rounded-xl border border-[#ffce00]/35 bg-[#ffce00]/10 px-2.5 py-2 tabular-nums">
                    <p className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-[#ffd54f]">
                      <Trophy className="h-3 w-3 shrink-0" />
                      Titles
                    </p>
                    <p className="truncate text-sm font-black text-[#ffd54f] sm:text-base">
                      {sngCareer.sngTitles}
                    </p>
                  </div>
                  <div className="min-w-0 rounded-xl border border-[#00e701]/35 bg-[#00e701]/10 px-2.5 py-2 tabular-nums">
                    <p className="text-[9px] font-bold uppercase tracking-wider text-[#5eff60]">
                      ITM %
                    </p>
                    <p className="truncate text-sm font-black text-[#5eff60] sm:text-base">
                      {sngCareer.sngPlayed > 0
                        ? `${Math.round((sngCareer.sngItmCount / sngCareer.sngPlayed) * 100)}%`
                        : '0%'}
                    </p>
                  </div>
                  <div className="min-w-0 rounded-xl border border-white/10 bg-[var(--bg-canvas)]/80 px-2.5 py-2 tabular-nums">
                    <p className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Prize GC
                    </p>
                    <p className="truncate text-sm font-black text-white sm:text-base">
                      {formatCredits(sngCareer.sngTotalPrizeGc)}
                    </p>
                  </div>
                  <div className="col-span-2 min-w-0 rounded-xl border border-amber-400/35 bg-amber-500/10 px-2.5 py-2 tabular-nums sm:col-span-1">
                    <p className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-amber-300">
                      <Flame className="h-3 w-3 shrink-0" />
                      Best Streak
                    </p>
                    <p className="truncate text-sm font-black text-amber-200 sm:text-base">
                      {sngCareer.sngBestStreak}
                      {sngCareer.sngCurrentStreak > 0 && (
                        <span className="ml-1.5 text-[10px] font-bold text-[#5eff60]">
                          (Now {sngCareer.sngCurrentStreak})
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                {/* Championship Hero Header */}
                <div className="relative overflow-hidden rounded-2xl border border-[#ffce00]/45 bg-gradient-to-br from-[#102431] via-[#0c1a25] to-[#08131c] p-4 shadow-[0_14px_38px_rgba(0,0,0,0.42)] sm:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#ffce00]/60 bg-[#ffce00]/16 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#ffd54f]">
                          <Trophy className="h-3 w-3" />
                          6-Max Sit &amp; Go Championships
                        </span>
                        <span className="rounded-full border border-[#00e701]/45 bg-[#00e701]/12 px-2 py-0.5 text-[10px] font-black uppercase text-[#5eff60]">
                          VIP Championship GC
                        </span>
                      </div>
                      <h2 className="text-base font-black tracking-tight text-white sm:text-xl">
                        Fixed-Stack Entry Commit · Escalating Blinds &amp; Antes · Top-3 Payouts
                      </h2>
                      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                        Commit a single fixed GC entry upfront — zero mid-tournament rebuys or top-ups. Outlast 5 distinct AI pros through 8 escalating blind &amp; ante levels to claim 50% / 30% / 20% of the prize pool.
                      </p>
                    </div>
                    <div className="shrink-0 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 px-3.5 py-2.5 text-left sm:text-right">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Balance
                      </p>
                      <p className="text-lg font-black text-[var(--accent-gold)] tabular-nums">
                        {formatCredits(balance)}
                      </p>
                      <p className="text-[10px] font-semibold text-[var(--text-secondary)]">
                        1st 50% · 2nd 30% · 3rd 20%
                      </p>
                    </div>
                  </div>
                </div>

                {/* 4-Card Championship Selector Grid */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {TOURNAMENT_TIERS.map((tier) => {
                    const canAfford = balance >= tier.entryCommitGc
                    const startingBb = Math.round(tier.startingChips / BLIND_LEVELS[0].bb)
                    return (
                      <article
                        key={tier.id}
                        className="flex min-w-0 flex-col justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-[0_12px_30px_rgba(0,0,0,0.34)] transition hover:border-[#ffce00]/60"
                      >
                        <div className="space-y-3">
                          {/* Tier Title & Speed Pill */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span
                                style={{
                                  borderColor: `${tier.accentHex}66`,
                                  color: tier.accentHex,
                                  backgroundColor: `${tier.accentHex}18`,
                                }}
                                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black uppercase"
                              >
                                <Zap className="h-3 w-3" />
                                {tier.speedLabel}
                              </span>
                              <h3 className="mt-1.5 text-sm font-black tracking-tight text-white">
                                {formatSngTierName(tier.name)}
                              </h3>
                            </div>
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-[#ffce00]/40 bg-[#ffce00]/12 text-[#ffd54f]">
                              <Trophy className="h-4 w-4" />
                            </span>
                          </div>

                          <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                            {tier.tagline}
                          </p>

                          {/* Fixed Entry Commit + Starting Stack Metrics */}
                          <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-2.5 tabular-nums">
                            <div>
                              <p className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                Entry Commit
                              </p>
                              <p className="text-sm font-black text-white">
                                {formatCredits(tier.entryCommitGc)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                Starting Stack
                              </p>
                              <p className="text-sm font-black text-[#5eff60]">
                                {tier.startingChips.toLocaleString('en-US')}{' '}
                                <span className="text-[10px] font-bold text-[var(--text-secondary)]">
                                  ({startingBb} BB)
                                </span>
                              </p>
                            </div>
                          </div>

                          {/* Top-3 Virtual Prize Pool Breakdown */}
                          <div className="space-y-1.5 rounded-xl border border-[#ffce00]/30 bg-[#ffce00]/6 p-2.5 tabular-nums">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-bold uppercase tracking-wider text-[#ffd54f]">
                                Prize Pool (6 Seats)
                              </span>
                              <strong className="text-xs font-black text-white">
                                {formatCredits(tier.prizePoolGc)}
                              </strong>
                            </div>
                            <div className="grid grid-cols-3 gap-1 text-center text-[10px]">
                              <div className="rounded-lg bg-[#0a1822]/85 px-1 py-1">
                                <p className="font-black text-[#ffd54f]">1st · 50%</p>
                                <p className="font-extrabold text-white">
                                  {tier.payoutsGc[0].toLocaleString('en-US')}
                                </p>
                              </div>
                              <div className="rounded-lg bg-[#0a1822]/85 px-1 py-1">
                                <p className="font-black text-[#cbd5e1]">2nd · 30%</p>
                                <p className="font-extrabold text-white">
                                  {tier.payoutsGc[1].toLocaleString('en-US')}
                                </p>
                              </div>
                              <div className="rounded-lg bg-[#0a1822]/85 px-1 py-1">
                                <p className="font-black text-[#fb923c]">3rd · 20%</p>
                                <p className="font-extrabold text-white">
                                  {tier.payoutsGc[2].toLocaleString('en-US')}
                                </p>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Commit Entry CTA */}
                        <div className="space-y-1 pt-1">
                          <button
                            type="button"
                            disabled={!canAfford}
                            onClick={() => startTournamentSng(tier)}
                            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] to-[#10d978] px-3 py-2 text-xs font-black uppercase tracking-wider text-[#04180a] shadow-[0_6px_20px_rgba(0,231,1,0.28)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Coins className="h-4 w-4 shrink-0" />
                            <span>Commit Entry &amp; Join Table</span>
                          </button>
                          {!canAfford && (
                            <p className="text-center text-[10px] font-bold text-[#ff8fa3]">
                              Need {formatCredits(tier.entryCommitGc)} to commit
                            </p>
                          )}
                        </div>
                      </article>
                    )
                  })}
                </div>

                {/* Collapsible 8-Level Blind/Ante Structure & 5 AI Archetypes Preview */}
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5">
                  <button
                    type="button"
                    onClick={() => setSngScheduleOpen((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-black uppercase tracking-wider text-white">
                        8-Level Blind &amp; Ante Structure + 5 AI Archetype Opponents
                      </span>
                      <span className="rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10px] font-bold text-[var(--text-secondary)]">
                        L1 50/100 (A15) → L8 1,500/3,000 (A500)
                      </span>
                    </div>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[var(--text-secondary)] transition-transform ${
                        sngScheduleOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {sngScheduleOpen && (
                    <div className="mt-3 grid gap-3 lg:grid-cols-2">
                      {/* 8 Blind & Ante Levels */}
                      <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                        <p className="mb-2 text-[10px] font-black uppercase tracking-wider text-[var(--accent-gold)]">
                          Escalating Blind &amp; Ante Schedule
                        </p>
                        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 tabular-nums">
                          {BLIND_LEVELS.map((lvl) => (
                            <div
                              key={lvl.level}
                              className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/80 px-2 py-1.5 text-[11px]"
                            >
                              <p className="text-[10px] font-black text-[#ffce00]">Level {lvl.level}</p>
                              <p className="font-extrabold text-white">
                                {lvl.sb.toLocaleString('en-US')}/{lvl.bb.toLocaleString('en-US')}
                              </p>
                              <p className="text-[10px] text-[var(--text-secondary)]">
                                Ante {lvl.ante}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* 5 AI Opponent Profiles */}
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                        <p className="mb-2 text-[10px] font-black uppercase tracking-wider text-[#5eff60]">
                          6-Max Table Lineup (5 AI Archetypes)
                        </p>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {AI_ARCHETYPES.map((ai) => (
                            <div
                              key={ai.id}
                              className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/80 px-2 py-1.5"
                            >
                              <img
                                src={ai.avatar}
                                alt={`${ai.name} avatar`}
                                className="h-8 w-8 shrink-0 rounded-full border border-[#d4af37]/60 object-cover"
                              />
                              <div className="min-w-0">
                                <p className="truncate text-xs font-black text-white">
                                  {ai.name}{' '}
                                  <span className="text-[10px] font-bold text-[#ffd54f]">
                                    ({ai.archetype})
                                  </span>
                                </p>
                                <p className="text-[10px] font-semibold text-[var(--text-muted)] tabular-nums">
                                  VPIP {Math.round(ai.vpip * 100)}% · PFR {Math.round(ai.pfr * 100)}% · Jam ≤{ai.shortStackShoveBb} BB
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* LIVE 6-MAX TOURNAMENT TABLE VIEW */}
            {tournament && sngHeroSeat && (
              <section
                aria-label="Live 6-Max Sit and Go Tournament Table"
                className="space-y-3"
              >
                {/* CHAMPIONSHIP BRACKET & BLIND ESCALATOR HUD */}
                {sngBracketMeta && (
                  <div
                    aria-label="Championship Bracket and Blind Escalator HUD"
                    className={`min-w-0 max-w-full space-y-2.5 overflow-hidden rounded-2xl border bg-gradient-to-b from-[#0f202e]/98 via-[#0b1722]/98 to-[#08121b]/98 p-2.5 shadow-[0_14px_34px_rgba(0,0,0,0.45)] transition sm:p-3 ${
                      sngBracketMeta.isBubbleStage
                        ? 'border-amber-400/75 shadow-[0_0_26px_rgba(244,63,94,0.22)]'
                        : sngBracketMeta.isHeadsUpStage
                          ? 'border-[#ffce00]/80 shadow-[0_0_28px_rgba(255,206,0,0.24)]'
                          : sngBracketMeta.isInTheMoney
                            ? 'border-emerald-400/65 shadow-[0_0_22px_rgba(16,185,129,0.2)]'
                            : 'border-[#ffce00]/40'
                    }`}
                  >
                    {/* Row 1: Stage Spotlight + Hero Rank + Quick Stack/ICM + Leave */}
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
                        <Live2DTableHost
                          hostId="poker"
                          mood={sngHostMood}
                          callout={sngHostCallout}
                          compact
                          className="hidden sm:block sm:w-auto sm:max-w-[220px]"
                        />

                        {/* Hero Current Rank Badge */}
                        <div className="inline-flex items-center gap-1.5 rounded-xl border border-[#ffce00]/55 bg-[#ffce00]/14 px-2.5 py-1.5 tabular-nums">
                          <Trophy className="h-3.5 w-3.5 shrink-0 text-[#ffce00]" />
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#ffd54f]">
                            Rank
                          </span>
                          <strong className="text-xs font-black text-white">
                            #{sngBracketMeta.heroRank} / {sngBracketMeta.totalSeats}
                          </strong>
                        </div>

                        {/* Dynamic Pulsing BUBBLE! / IN THE MONEY / FINAL TABLE / HEADS-UP Spotlight */}
                        {sngBracketMeta.isBubbleStage && (
                          <motion.span
                            animate={turboMode ? undefined : { scale: [1, 1.04, 1] }}
                            transition={{ duration: 1.15, repeat: Infinity, ease: 'easeInOut' }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400 bg-gradient-to-r from-[#ed4163]/40 via-[#f59e0b]/35 to-[#ed4163]/40 px-2.5 py-1.5 text-[10px] font-black uppercase tracking-wider text-[#fef08a] shadow-[0_0_20px_rgba(237,65,99,0.45)]"
                          >
                            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                            <span>BUBBLE! · 1 AWAY FROM MONEY</span>
                          </motion.span>
                        )}

                        {sngBracketMeta.isInTheMoney && (
                          <span className="inline-flex items-center gap-1 rounded-xl border border-emerald-400/80 bg-emerald-500/20 px-2.5 py-1.5 text-[10px] font-black uppercase tracking-wider text-emerald-300 shadow-[0_0_16px_rgba(16,185,129,0.3)]">
                            <Coins className="h-3.5 w-3.5 shrink-0" />
                            <span>IN THE MONEY</span>
                          </span>
                        )}

                        {sngBracketMeta.isFinalTableSpotlight && (
                          <motion.span
                            animate={turboMode ? undefined : { opacity: [0.88, 1, 0.88] }}
                            transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
                            className="inline-flex items-center gap-1 rounded-xl border border-[#ffce00] bg-gradient-to-r from-[#ffce00]/30 to-amber-500/25 px-2.5 py-1.5 text-[10px] font-black uppercase tracking-wider text-[#fff3bf] shadow-[0_0_18px_rgba(255,206,0,0.4)]"
                          >
                            <Crown className="h-3.5 w-3.5 shrink-0 text-[#ffce00]" />
                            <span>
                              {sngBracketMeta.isHeadsUpStage
                                ? 'FINAL TABLE · HEADS-UP'
                                : 'FINAL TABLE · 3 LEFT'}
                            </span>
                          </motion.span>
                        )}

                        {!sngBracketMeta.isBubbleStage &&
                          !sngBracketMeta.isInTheMoney &&
                          !tournament.tournamentComplete && (
                            <span className="inline-flex items-center gap-1 rounded-xl border border-sky-400/40 bg-sky-500/12 px-2.5 py-1.5 text-[10px] font-black uppercase tracking-wider text-sky-200 tabular-nums">
                              <Users className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                              <span>
                                {sngBracketMeta.alivePlayers}/{sngBracketMeta.totalSeats} ALIVE · TOP {sngBracketMeta.paidSpots} PAID
                              </span>
                            </span>
                          )}
                      </div>

                      {/* Right Controls: Tier Pool + Leave/Forfeit */}
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="truncate rounded-xl border border-[#ffce00]/35 bg-[#ffce00]/10 px-2.5 py-1.5 text-[10px] font-black text-[#ffd54f] tabular-nums">
                          {tournament.tier.shortName} · {formatCredits(tournament.tier.prizePoolGc)}
                        </span>

                        {!tournament.heroFinished && (
                          <div className="flex items-center">
                            {sngForfeitConfirm ? (
                              <div className="flex items-center gap-1 rounded-xl border border-[#ed4163]/70 bg-[#ed4163]/16 px-2 py-1">
                                <span className="text-[10px] font-black text-[#ff9bb0]">Forfeit?</span>
                                <button
                                  type="button"
                                  onClick={handleTournamentForfeit}
                                  className="rounded-lg bg-[#ed4163] px-2 py-1 text-[10px] font-black text-white"
                                >
                                  Yes
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSngForfeitConfirm(false)}
                                  className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-1 text-[10px] font-bold text-[var(--text-secondary)]"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setSngForfeitConfirm(true)}
                                title="Leave SNG (forfeits entry commit)"
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[10px] font-extrabold text-[var(--text-muted)] transition hover:border-[#ed4163]/60 hover:text-[#ff9bb0]"
                              >
                                <LogOut className="h-3.5 w-3.5" />
                                <span>Leave</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Row 2: Visual Multi-Table / Player Elimination Bracket */}
                    <div className="space-y-1.5 border-t border-white/10 pt-2">
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[9px] font-black uppercase tracking-wider text-[var(--text-muted)]">
                        <span className="inline-flex items-center gap-1 text-slate-300">
                          <Layers className="h-3 w-3 text-[#7cc4ff]" />
                          Championship Elimination Bracket
                        </span>
                        <span className="tabular-nums text-[#9cb6cf]">
                          {sngBracketMeta.alivePlayers} Alive · {sngBracketMeta.totalSeats - sngBracketMeta.alivePlayers} Eliminated
                        </span>
                      </div>

                      <div className="grid min-w-0 grid-cols-2 gap-1.5 min-[420px]:grid-cols-3 lg:grid-cols-6">
                        {sngBracketMeta.contenders.map(({ seat, displayRank, chipSharePct }) => {
                          const isElim = seat.eliminated
                          const isHero = seat.isHero
                          const isActing = tournament.activeSeatIndex === seat.seatIndex && !isElim
                          const stackBb = round2(seat.chips / Math.max(1, sngLevel.bb))
                          const inPaidZone = !isElim && displayRank <= sngBracketMeta.paidSpots

                          return (
                            <div
                              key={`bracket-${seat.id}`}
                              className={`relative min-w-0 overflow-hidden rounded-xl border px-2 py-1.5 transition tabular-nums ${
                                isElim
                                  ? 'border-white/8 bg-[#071018]/65 opacity-50'
                                  : isHero
                                    ? 'border-[#ffce00]/80 bg-gradient-to-br from-[#ffce00]/20 via-[#122634] to-[#0a1824] ring-1 ring-[#ffce00]/45 shadow-[0_0_16px_rgba(255,206,0,0.2)]'
                                    : isActing
                                      ? 'border-[#00e701]/75 bg-[#0a231c]/90 ring-1 ring-[#00e701]/40'
                                      : 'border-white/14 bg-[var(--bg-canvas)]/90'
                              }`}
                            >
                              <div className="flex min-w-0 items-center justify-between gap-1">
                                <span
                                  className={`inline-flex shrink-0 items-center rounded-md px-1 py-0.5 text-[9px] font-black leading-none ${
                                    isElim
                                      ? 'bg-rose-500/20 text-rose-300'
                                      : displayRank === 1
                                        ? 'bg-[#ffce00] text-[#171204]'
                                        : inPaidZone
                                          ? 'bg-emerald-500/25 text-emerald-300'
                                          : 'bg-white/10 text-slate-300'
                                  }`}
                                >
                                  #{displayRank}
                                </span>
                                <span
                                  className={`min-w-0 flex-1 truncate text-[10px] font-black ${
                                    isElim
                                      ? 'text-slate-400 line-through'
                                      : isHero
                                        ? 'text-[#fff3bf]'
                                        : 'text-white'
                                  }`}
                                >
                                  {isHero ? 'You (Hero)' : seat.name}
                                </span>
                                {!isElim && (
                                  <span
                                    aria-label={isActing ? 'Acting now' : 'Alive'}
                                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                      isActing
                                        ? 'animate-ping bg-[#00e701]'
                                        : isHero
                                          ? 'bg-[#ffce00]'
                                          : 'bg-emerald-400/80'
                                    }`}
                                  />
                                )}
                              </div>

                              <div className="mt-1 flex items-center justify-between gap-1 text-[9px] font-bold">
                                {isElim ? (
                                  <span className="truncate font-black uppercase text-[#ff8fa3]">
                                    OUT #{seat.finishRank ?? 6}
                                  </span>
                                ) : (
                                  <>
                                    <span className="truncate text-emerald-300">
                                      {seat.allIn ? 'ALL-IN' : 'ALIVE'}
                                    </span>
                                    <span className="shrink-0 font-black text-white">
                                      {stackBb.toFixed(1)} BB
                                    </span>
                                  </>
                                )}
                              </div>

                              {/* Chip Share Progress Bar */}
                              {!isElim && (
                                <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-black/45">
                                  <div
                                    className={`h-full rounded-full transition-all duration-300 ${
                                      isHero
                                        ? 'bg-gradient-to-r from-[#ffce00] to-amber-300'
                                        : displayRank === 1
                                          ? 'bg-emerald-400'
                                          : 'bg-sky-400/80'
                                    }`}
                                    style={{ width: `${chipSharePct}%` }}
                                  />
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </div>

                    {/* Row 3: 2-Col Animated ICM Payout Ladder + Live Blind & Ante Escalation Bar */}
                    <div className="grid min-w-0 grid-cols-1 gap-2 border-t border-white/10 pt-2 lg:grid-cols-2">
                      {/* Animated ICM Payout Ladder */}
                      <div className="min-w-0 space-y-1.5 rounded-xl border border-white/10 bg-[var(--bg-canvas)]/80 p-2">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[9px] font-black uppercase tracking-wider">
                          <span className="inline-flex items-center gap-1 text-[#ffd54f]">
                            <Award className="h-3 w-3 shrink-0" />
                            ICM Payout Ladder
                          </span>
                          {sngIcmEquity && (
                            <span className="truncate font-mono text-[10px] font-black text-[#5eff60] tabular-nums">
                              ICM EV: {formatCredits(sngIcmEquity.heroGcEv)} ({sngIcmEquity.heroPrizeSharePct.toFixed(1)}%)
                            </span>
                          )}
                        </div>

                        <div className="grid min-w-0 grid-cols-3 gap-1.5 tabular-nums">
                          {([
                            { idx: 0, place: '1st', pct: '50%', tone: 'text-[#ffce00]' },
                            { idx: 1, place: '2nd', pct: '30%', tone: 'text-slate-200' },
                            { idx: 2, place: '3rd', pct: '20%', tone: 'text-amber-300' },
                          ] as const).map((rung) => {
                            const prizeGc = tournament.tier.payoutsGc[rung.idx]
                            const isNextJump =
                              !tournament.tournamentComplete &&
                              sngBracketMeta.nextPayJumpIndex === rung.idx
                            const isLocked =
                              !tournament.tournamentComplete &&
                              ((rung.idx === 2 && sngBracketMeta.alivePlayers <= 3) ||
                                (rung.idx === 1 && sngBracketMeta.alivePlayers <= 2))

                            return (
                              <motion.div
                                key={`icm-rung-${rung.place}`}
                                animate={
                                  isNextJump && !turboMode
                                    ? {
                                        borderColor: [
                                          'rgba(255,206,0,0.45)',
                                          'rgba(255,206,0,0.95)',
                                          'rgba(255,206,0,0.45)',
                                        ],
                                      }
                                    : undefined
                                }
                                transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
                                className={`min-w-0 rounded-lg border px-1.5 py-1.5 text-center transition ${
                                  isNextJump
                                    ? 'border-[#ffce00] bg-gradient-to-b from-[#ffce00]/22 to-[#ffce00]/8 shadow-[0_0_14px_rgba(255,206,0,0.22)]'
                                    : isLocked
                                      ? 'border-emerald-400/50 bg-emerald-500/14'
                                      : 'border-white/10 bg-[#07131d]/90'
                                }`}
                              >
                                <div className="flex items-center justify-center gap-1">
                                  <span className={`text-[10px] font-black ${rung.tone}`}>
                                    {rung.place}
                                  </span>
                                  <span className="text-[8.5px] font-bold text-[var(--text-muted)]">
                                    {rung.pct}
                                  </span>
                                </div>
                                <p className="mt-0.5 truncate text-[11px] font-black text-white">
                                  {formatCredits(prizeGc)}
                                </p>
                                <p
                                  className={`mt-0.5 truncate text-[8px] font-black uppercase tracking-wider ${
                                    isNextJump
                                      ? 'text-[#ffce00]'
                                      : isLocked
                                        ? 'text-emerald-300'
                                        : 'text-[var(--text-muted)]'
                                  }`}
                                >
                                  {isNextJump
                                    ? sngBracketMeta.nextPayJumpDeltaGc > 0
                                      ? `NEXT +${formatCredits(sngBracketMeta.nextPayJumpDeltaGc)}`
                                      : 'NEXT JUMP'
                                    : isLocked
                                      ? 'LOCKED'
                                      : 'PAYOUT'}
                                </p>
                              </motion.div>
                            )
                          })}
                        </div>
                      </div>

                      {/* Live Blind & Ante Escalation Bar */}
                      <div
                        className={`min-w-0 space-y-1.5 rounded-xl border p-2 tabular-nums transition ${
                          tournament.blindJustEscalated || (sngNextLevel && sngHandsUntilNext <= 1)
                            ? 'border-amber-400/75 bg-amber-500/12 shadow-[0_0_16px_rgba(245,158,11,0.2)]'
                            : 'border-white/10 bg-[var(--bg-canvas)]/80'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[9px] font-black uppercase tracking-wider">
                          <span className="inline-flex items-center gap-1 text-[#ffd54f]">
                            <Flame className="h-3 w-3 shrink-0 text-amber-400" />
                            L{sngLevel.level} Blind &amp; Ante Escalator
                          </span>
                          <span className="text-[10px] font-black text-emerald-300">
                            Stack: {sngIcmEquity ? sngIcmEquity.heroBbStack.toFixed(1) : '0.0'} BB
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                          <span className="font-black text-white">
                            {sngLevel.sb.toLocaleString('en-US')}/{sngLevel.bb.toLocaleString('en-US')}{' '}
                            <span className="text-amber-300">· Ante {sngLevel.ante}</span>
                          </span>
                          <span className="truncate text-[10px] font-bold text-[#9cb6cf]">
                            {sngNextLevel
                              ? `Next L${sngNextLevel.level}: ${sngNextLevel.sb}/${sngNextLevel.bb} A${sngNextLevel.ante}`
                              : 'MAX LEVEL (L8)'}
                          </span>
                        </div>

                        {/* Animated Escalation Bar + Hand Counter */}
                        <div className="flex items-center gap-2">
                          <div className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full border border-white/10 bg-[#050d14]">
                            <motion.div
                              initial={false}
                              animate={{
                                width: sngNextLevel
                                  ? `${Math.min(
                                      100,
                                      Math.round(
                                        (tournament.handsAtCurrentLevel /
                                          Math.max(1, tournament.tier.handsPerLevel)) *
                                          100,
                                      ),
                                    )}%`
                                  : '100%',
                              }}
                              transition={{ duration: 0.35, ease: 'easeOut' }}
                              className={`h-full rounded-full ${
                                sngNextLevel && sngHandsUntilNext <= 1
                                  ? 'bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500'
                                  : 'bg-gradient-to-r from-[#00e701] via-[#ffce00] to-amber-500'
                              }`}
                            />
                          </div>
                          <span
                            className={`shrink-0 text-[10px] font-black ${
                              sngNextLevel && sngHandsUntilNext <= 1
                                ? 'text-amber-300'
                                : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {sngNextLevel
                              ? `${sngHandsUntilNext}h left`
                              : `Hand #${tournament.handNumber}`}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* 6-SEAT OVAL EMERALD FELT TOURNAMENT TABLE */}
                <div className="relative overflow-hidden rounded-[26px] border-[3px] border-[#b98b3e]/80 bg-gradient-to-b from-[#4c2716] via-[#2e150c] to-[#1a0b06] p-1.5 shadow-[0_24px_60px_rgba(0,0,0,0.62),inset_0_2px_4px_rgba(255,215,128,0.28)] sm:rounded-[72px] sm:p-3 lg:rounded-[104px]">
                  <div className="relative flex min-h-[450px] flex-col justify-between gap-2.5 overflow-hidden rounded-[20px] border-2 border-[#d4af37]/55 bg-[radial-gradient(ellipse_at_50%_40%,#177c50_0%,#0f5737_46%,#083421_82%,#052115_100%)] px-2 py-2.5 shadow-[inset_0_0_64px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.14)] sm:min-h-[520px] sm:gap-4 sm:rounded-[60px] sm:px-5 sm:py-4 lg:rounded-[90px]">
                    {/* Inner brass betting oval */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-2.5 rounded-[14px] border border-[#f5c451]/18 sm:inset-5 sm:rounded-[50px] lg:rounded-[78px]"
                    />

                    {/* Top Status Ribbon & Street Pills */}
                    <div className="relative z-10 flex flex-wrap items-center justify-between gap-1.5 px-0.5">
                      <span className="max-w-full truncate rounded-full border border-white/15 bg-[#071520]/90 px-3 py-1 text-[10px] font-bold text-white shadow sm:text-[11px]">
                        {tournament.statusMessage}
                      </span>

                      <div className="flex items-center gap-0.5 rounded-full border border-white/15 bg-[#071520]/90 p-0.5 text-[9px] font-extrabold uppercase shadow">
                        {STREETS.map((s) => (
                          <span
                            key={`sng-st-${s}`}
                            className={`rounded-full px-1.5 py-0.5 transition sm:px-2 ${
                              tournament.street === s
                                ? 'bg-[#ffce00] text-[#171204]'
                                : 'text-[#8ea5bc]'
                            }`}
                          >
                            {s === 'preflop' ? 'Pre' : s === 'showdown' ? 'Show' : s}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* 5 AI OPPONENTS AROUND THE UPPER OVAL ARC */}
                    <div className="relative z-10 flex flex-wrap justify-center gap-1.5 sm:grid sm:grid-cols-5 sm:items-start sm:gap-2.5">
                      {tournament.seats.slice(0, 5).map((seat, idx) => {
                        const isDealer = tournament.dealerSeatIndex === seat.seatIndex && !seat.eliminated
                        const isActiveTurn = tournament.activeSeatIndex === seat.seatIndex
                        const stackBb = round2(seat.chips / Math.max(1, sngLevel.bb))
                        const arcOffset =
                          idx === 0 || idx === 4
                            ? 'sm:mt-6'
                            : idx === 1 || idx === 3
                              ? 'sm:mt-1.5'
                              : 'sm:mt-0'

                        return (
                          <div
                            key={seat.id}
                            className={`relative flex w-[calc(33.333%-4px)] min-w-0 flex-col items-center rounded-2xl border px-1.5 py-1.5 text-center backdrop-blur-md transition sm:w-auto sm:px-2 sm:py-2.5 ${arcOffset} ${
                              seat.eliminated
                                ? 'border-white/10 bg-[#071018]/65 opacity-45 grayscale'
                                : seat.isWinner
                                  ? 'border-[#ffce00] bg-[#16281c]/95 ring-2 ring-[#ffce00]/60 shadow-[0_0_24px_rgba(255,206,0,0.45)]'
                                  : isActiveTurn
                                    ? 'border-[#00e701] bg-[#0b1f2a]/95 ring-2 ring-[#00e701]/60 shadow-[0_0_20px_rgba(0,231,1,0.38)]'
                                    : seat.folded
                                      ? 'border-white/10 bg-[#08131d]/70 opacity-60'
                                      : 'border-white/20 bg-[#091824]/92 shadow-[0_8px_20px_rgba(0,0,0,0.42)]'
                            }`}
                          >
                            {/* Dealer Puck */}
                            {isDealer && (
                              <motion.span
                                layoutId="sng-dealer-puck"
                                className="absolute -right-1.5 -top-1.5 z-20 grid h-5 w-5 place-items-center rounded-full border-2 border-[#08141e] bg-[#ffce00] text-[9px] font-black text-[#171204] shadow-md sm:h-6 sm:w-6 sm:text-[10px]"
                                title="Dealer Button"
                              >
                                D
                              </motion.span>
                            )}

                            {/* SB / BB Blind Tag */}
                            {seat.blindTag && !seat.eliminated && (
                              <span
                                className={`absolute -left-1.5 -top-1.5 z-20 rounded-full border px-1.5 py-0.5 text-[8px] font-black uppercase shadow sm:text-[9px] ${
                                  seat.blindTag === 'BB'
                                    ? 'border-[#f59e0b] bg-[#f59e0b] text-[#171204]'
                                    : 'border-[#38bdf8] bg-[#38bdf8] text-[#051824]'
                                }`}
                              >
                                {seat.blindTag}
                              </span>
                            )}

                            {/* Avatar */}
                            <div
                              className={`relative rounded-full p-0.5 ${
                                seat.eliminated
                                  ? 'bg-slate-600/50'
                                  : seat.isWinner
                                    ? 'bg-gradient-to-tr from-[#ffce00] to-[#fff0a6]'
                                    : isActiveTurn
                                      ? 'bg-gradient-to-tr from-[#00e701] to-[#69ff97]'
                                      : 'bg-gradient-to-tr from-[#d4af37]/75 to-white/35'
                              }`}
                            >
                              {seat.avatar && (
                                <img
                                  src={seat.avatar}
                                  alt={`${seat.name} avatar`}
                                  className="h-8 w-8 rounded-full bg-[#0e2030] object-cover sm:h-10 sm:w-10"
                                  draggable={false}
                                />
                              )}
                            </div>

                            {/* Name & Archetype */}
                            <p className="mt-1 max-w-full truncate text-[10px] font-extrabold tracking-tight text-white sm:text-xs">
                              {seat.name}
                            </p>
                            {seat.archetype && (
                              <p className="max-w-full truncate text-[8px] font-bold uppercase tracking-wider text-[#9cb6cf] sm:text-[9px]">
                                {seat.archetype.shortTag}
                              </p>
                            )}

                            {/* Stack (BB + chips) OR Eliminated BUST #N */}
                            {seat.eliminated ? (
                              <span className="mt-1 inline-flex items-center rounded-full border border-[#ed4163]/65 bg-[#ed4163]/20 px-2 py-0.5 text-[9px] font-black uppercase text-[#ff8fa3]">
                                BUST #{seat.finishRank ?? 6}
                              </span>
                            ) : (
                              <>
                                <span className="mt-0.5 inline-flex items-center gap-1 rounded-full border border-[#f5c451]/55 bg-[#10212e] px-1.5 py-0.5 text-[9px] font-black text-[#ffd54f] tabular-nums sm:px-2 sm:text-[10px]">
                                  <span>{stackBb.toFixed(1)} BB</span>
                                  <span className="hidden text-[#9cb6cf] sm:inline">
                                    · {seat.chips.toLocaleString('en-US')}
                                  </span>
                                </span>
                                <span className="text-[8px] font-bold text-[#9cb6cf] tabular-nums sm:hidden">
                                  {seat.chips.toLocaleString('en-US')}
                                </span>

                                {/* Action / Street Bet Badge */}
                                <span
                                  className={`mt-1 inline-flex max-w-full truncate rounded-full border px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wide sm:px-2 sm:text-[9px] ${
                                    seat.allIn
                                      ? 'border-[#ffce00] bg-[#ffce00]/25 text-[#fff3bf]'
                                      : botActionBadgeTone(seat.handName ?? seat.lastAction)
                                  }`}
                                >
                                  {seat.handName ?? seat.lastAction}
                                </span>
                              </>
                            )}

                            {/* Opponent Cards (facedown during hand, face-up at showdown) */}
                            {!seat.eliminated && !seat.folded && seat.cards.length > 0 && (
                              <div className="mt-1">
                                <CardRow
                                  cards={seat.cards}
                                  hidden={tournament.street !== 'showdown'}
                                  size="xs"
                                  turbo={turboMode}
                                />
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>

                    {/* CENTER FELT: POT + ANTE/BLIND CHIPS + COMMUNITY BOARD */}
                    <div className="relative z-10 mx-auto flex w-full max-w-[500px] flex-col items-center gap-2 rounded-3xl border border-[#f5c451]/25 bg-[#062318]/75 px-2 py-2.5 shadow-[inset_0_2px_18px_rgba(0,0,0,0.42)] backdrop-blur-[2px] sm:px-5 sm:py-3.5">
                      <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
                        <motion.div
                          key={tournament.pot}
                          initial={{ scale: 1.08 }}
                          animate={{ scale: 1 }}
                          transition={{ type: 'spring', stiffness: 320, damping: 18 }}
                          className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#ffce00]/75 bg-[#081621]/95 px-3.5 py-1 shadow-[0_6px_18px_rgba(0,0,0,0.45)]"
                        >
                          <span className="h-2 w-2 rounded-full bg-[#ffce00] shadow-[0_0_8px_#ffce00]" />
                          <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#ffd54f]">
                            Pot
                          </span>
                          <strong className="text-sm font-black text-white tabular-nums sm:text-base">
                            {(tournament.street === 'showdown'
                              ? tournament.lastShowdownSummary?.totalPot ?? 0
                              : tournament.pot
                            ).toLocaleString('en-US')}
                          </strong>
                          <span className="text-[10px] font-bold text-[#9cb6cf] tabular-nums">
                            (
                            {round2(
                              (tournament.street === 'showdown'
                                ? tournament.lastShowdownSummary?.totalPot ?? 0
                                : tournament.pot) / Math.max(1, sngLevel.bb),
                            ).toFixed(1)}{' '}
                            BB)
                          </span>
                        </motion.div>

                        <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#081a14]/90 px-2.5 py-1 text-[10px] font-bold text-[#9cb6cf] tabular-nums">
                          SB {sngLevel.sb} · BB {sngLevel.bb} · ANTE {sngLevel.ante}
                        </span>
                      </div>

                      {/* Community Board Cards (360px-safe responsive `board` size) */}
                      <div className="flex min-h-[78px] items-center justify-center gap-1 sm:min-h-[110px] sm:gap-2">
                        {tournament.board.length > 0 ? (
                          <CardRow
                            cards={tournament.board}
                            size="board"
                            turbo={turboMode}
                            activeGlow={tournament.street !== 'idle'}
                          />
                        ) : (
                          Array.from({ length: 5 }, (_, slot) => (
                            <div
                              key={`sng-slot-${slot}`}
                              className="grid h-[72px] w-[50px] place-items-center rounded-[8px] border border-dashed border-[#f5c451]/35 bg-[#041b12]/65 text-[8px] font-black tracking-wider text-[#8cc7ab] min-[400px]:h-[80px] min-[400px]:w-[56px] sm:h-[104px] sm:w-[74px] sm:rounded-[11px] sm:text-[10px]"
                            >
                              {slot < 3 ? 'FLOP' : slot === 3 ? 'TURN' : 'RIVER'}
                            </div>
                          ))
                        )}
                      </div>

                      {/* Side-Pot Pills when multi-way all-in created >1 pot */}
                      {tournament.lastShowdownSummary && tournament.lastShowdownSummary.pots.length > 1 && (
                        <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px] font-bold tabular-nums">
                          {tournament.lastShowdownSummary.pots.map((sp) => (
                            <span
                              key={`sp-${sp.potIndex}`}
                              className="rounded-full border border-[#ffce00]/40 bg-[#081621]/90 px-2 py-0.5 text-[#ffd54f]"
                            >
                              {sp.potIndex === 0 ? 'Main Pot' : `Side Pot ${sp.potIndex}`}:{' '}
                              {sp.amount.toLocaleString('en-US')}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* BOTTOM-CENTER: HERO SEAT + HOLE CARDS + LIVE GTO PUSH/FOLD COACH PILL */}
                    <div className="relative z-10 flex flex-col items-center gap-2">
                      {/* Live GTO Push/Fold Coach Pill */}
                      {sngCoachAdvice && !sngHeroSeat.eliminated && (
                        <div
                          className={`inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-full border px-3 py-1 text-[10px] font-black shadow-lg backdrop-blur-md sm:text-[11px] ${
                            sngCoachAdvice.tone === 'shove'
                              ? 'border-[#ffce00] bg-[#ffce00]/22 text-[#fff3bf] shadow-[0_0_16px_rgba(255,206,0,0.3)]'
                              : sngCoachAdvice.tone === 'raise'
                                ? 'border-[#00e701]/75 bg-[#00e701]/18 text-[#5eff60]'
                                : sngCoachAdvice.tone === 'call'
                                  ? 'border-[#38bdf8]/70 bg-[#1475e1]/22 text-[#93c5fd]'
                                  : sngCoachAdvice.tone === 'fold'
                                    ? 'border-[#ed4163]/70 bg-[#ed4163]/20 text-[#ff9bb0]'
                                    : 'border-white/25 bg-[#0a1c2a]/90 text-white'
                          }`}
                        >
                          <Brain className="h-3.5 w-3.5 shrink-0" />
                          <span>{sngCoachAdvice.badge}</span>
                          <span className="hidden text-[10px] font-semibold opacity-85 sm:inline">
                            · {sngCoachAdvice.detail}
                          </span>
                        </div>
                      )}

                      <div
                        className={`relative flex max-w-full min-w-0 flex-wrap items-center justify-center gap-2.5 rounded-2xl border-2 px-2.5 py-2 backdrop-blur-md transition sm:gap-5 sm:px-5 sm:py-3 ${
                          sngHeroSeat.eliminated
                            ? 'border-[#ed4163]/65 bg-[#200c14]/90 opacity-80'
                            : sngHeroSeat.isWinner
                              ? 'border-[#00e701] bg-[#092418]/95 ring-2 ring-[#00e701]/55 shadow-[0_0_28px_rgba(0,231,1,0.38)]'
                              : sngHeroTurn
                                ? 'border-[#ffce00] bg-[#091824]/95 ring-2 ring-[#ffce00]/50 shadow-[0_0_26px_rgba(255,206,0,0.34)]'
                                : 'border-white/25 bg-[#091824]/92 shadow-[0_12px_28px_rgba(0,0,0,0.48)]'
                        }`}
                      >
                        {tournament.dealerSeatIndex === HERO_SEAT_INDEX && !sngHeroSeat.eliminated && (
                          <motion.span
                            layoutId="sng-dealer-puck"
                            className="absolute -right-2 -top-2 z-20 grid h-6 w-6 place-items-center rounded-full border-2 border-[#08141e] bg-[#ffce00] text-[10px] font-black text-[#171204] shadow-md"
                            title="Dealer Button"
                          >
                            D
                          </motion.span>
                        )}
                        {sngHeroSeat.blindTag && !sngHeroSeat.eliminated && (
                          <span
                            className={`absolute -left-2 -top-2 z-20 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase shadow ${
                              sngHeroSeat.blindTag === 'BB'
                                ? 'border-[#f59e0b] bg-[#f59e0b] text-[#171204]'
                                : 'border-[#38bdf8] bg-[#38bdf8] text-[#051824]'
                            }`}
                          >
                            {sngHeroSeat.blindTag}
                          </span>
                        )}

                        <div className="space-y-1 text-left">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-xs font-black tracking-tight text-white sm:text-sm">
                              {sngHeroSeat.name}
                            </p>
                            <span className="rounded-md border border-[#ffce00]/55 bg-[#ffce00]/18 px-1.5 py-0.5 text-[10px] font-black text-[#ffce00]">
                              {sngHeroSeat.position}
                            </span>
                            {sngHeroTurn && (
                              <span className="rounded-full bg-[#00e701] px-2 py-0.5 text-[9px] font-black uppercase text-[#04180a]">
                                Your Turn
                              </span>
                            )}
                            {sngHeroSeat.allIn && !sngHeroSeat.eliminated && (
                              <span className="rounded-full bg-[#ffce00] px-2 py-0.5 text-[9px] font-black uppercase text-[#171204]">
                                ALL-IN
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-extrabold text-[#5eff60] sm:text-xs">
                            {sngHeroSeat.handName ??
                              describePokerStrength(sngHeroSeat.cards, tournament.board)}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold tabular-nums sm:text-[11px]">
                            <span className="rounded-full border border-[#f5c451]/50 bg-[#10212e] px-2 py-0.5 text-[#ffd54f]">
                              {round2(sngHeroSeat.chips / Math.max(1, sngLevel.bb)).toFixed(1)} BB ·{' '}
                              {sngHeroSeat.chips.toLocaleString('en-US')}
                            </span>
                            {sngHeroSeat.currentBet > 0 && (
                              <span className="text-[#9cb6cf]">
                                Bet {sngHeroSeat.currentBet.toLocaleString('en-US')}
                              </span>
                            )}
                          </div>
                        </div>

                        {sngHeroSeat.cards.length > 0 ? (
                          <CardRow
                            cards={sngHeroSeat.cards}
                            size="lg"
                            turbo={turboMode}
                            activeGlow={sngHeroTurn || Boolean(sngHeroSeat.isWinner)}
                          />
                        ) : (
                          <div className="flex gap-2">
                            {[0, 1].map((i) => (
                              <div
                                key={`sng-hero-empty-${i}`}
                                className="grid h-[96px] w-[68px] place-items-center rounded-[11px] border border-dashed border-[#f5c451]/40 bg-[#051822]/70 text-[10px] font-extrabold text-[#8ea8c2]"
                              >
                                HERO
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* STICKY BOTTOM BETTING TRAY ON MOBILE (360px/390px) · STATIC ON DESKTOP */}
                <div className="sticky bottom-0 z-30 min-w-0 space-y-2 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/96 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_14px_34px_rgba(0,0,0,0.48)] backdrop-blur-md sm:border sm:p-3 lg:static">
                  {tournament.heroFinished ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-black text-white">
                        Tournament Finished · Place #{sngHeroSeat.finishRank ?? 6}
                        {sngHeroSeat.payoutGc > 0
                          ? ` · Won ${formatCredits(sngHeroSeat.payoutGc)}`
                          : ''}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSngPodiumOpen(true)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#ffce00] px-4 py-2 text-xs font-black uppercase text-[#171204]"
                        >
                          <Trophy className="h-4 w-4" />
                          View Podium
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTournament(null)
                            setSngPodiumOpen(false)
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-4 py-2 text-xs font-black uppercase text-white"
                        >
                          SNG Lobby
                        </button>
                      </div>
                    </div>
                  ) : tournament.street === 'showdown' ? (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-black text-white sm:text-sm">
                          {tournament.statusMessage}
                        </p>
                        {tournament.lastShowdownSummary &&
                          tournament.lastShowdownSummary.eliminatedThisHand.length > 0 && (
                            <p className="text-[11px] font-bold text-[#ffd54f]">
                              Eliminated:{' '}
                              {tournament.lastShowdownSummary.eliminatedThisHand
                                .map((e) => `${e.name} (#${e.finishRank})`)
                                .join(', ')}
                            </p>
                          )}
                      </div>
                      <button
                        type="button"
                        onClick={handleTournamentNextHand}
                        className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#00e701] px-5 py-2 text-xs font-black uppercase tracking-wider text-[#04180a] shadow-[0_0_20px_rgba(0,231,1,0.34)] transition hover:brightness-110 active:scale-[0.98]"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        <span>Deal Next Hand (Space)</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Primary 3 Action Buttons */}
                      <div className="grid min-w-0 grid-cols-3 gap-1.5 sm:gap-2">
                        <button
                          type="button"
                          disabled={!sngHeroTurn || sngToCall === 0}
                          onClick={() => handleTournamentHeroAction('fold')}
                          className="min-h-[44px] min-w-0 truncate rounded-xl border border-[#ed4163]/75 bg-[#ed4163]/20 px-1.5 py-2 text-[11px] font-black uppercase tracking-wider text-[#ff9bb0] transition hover:bg-[#ed4163] hover:text-white active:scale-[0.98] disabled:opacity-35 sm:px-2 sm:text-sm"
                        >
                          Fold
                        </button>
                        <button
                          type="button"
                          disabled={!sngHeroTurn}
                          onClick={() =>
                            handleTournamentHeroAction(sngToCall > 0 ? 'call' : 'check')
                          }
                          className={`min-h-[44px] min-w-0 truncate rounded-xl px-1.5 py-2 text-[11px] font-black uppercase tracking-wider shadow-[0_4px_14px_rgba(20,117,225,0.32)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-35 sm:px-2 sm:text-sm ${
                            sngToCall > 0 && sngToCall >= sngHeroSeat.chips
                              ? 'bg-[#ffce00] text-[#171204]'
                              : 'bg-[#1475e1] text-white'
                          }`}
                        >
                          {sngToCall === 0
                            ? 'Check'
                            : sngToCall >= sngHeroSeat.chips
                              ? `Call All-In`
                              : `Call ${sngToCall.toLocaleString('en-US')}`}
                        </button>
                        <button
                          type="button"
                          disabled={!sngHeroTurn || !sngCanRaise}
                          onClick={() =>
                            handleTournamentHeroAction(
                              clampedSngRaiseTo >= sngMaxTotalBet ? 'all-in' : 'raise',
                              clampedSngRaiseTo,
                            )
                          }
                          className={`min-h-[44px] min-w-0 truncate rounded-xl px-1.5 py-2 text-[11px] font-black uppercase tracking-wider transition hover:brightness-110 active:scale-[0.98] disabled:opacity-35 sm:px-2 sm:text-sm ${
                            clampedSngRaiseTo >= sngMaxTotalBet
                              ? 'bg-gradient-to-r from-[#ffce00] to-[#f59e0b] text-[#171204] shadow-[0_4px_18px_rgba(255,206,0,0.38)]'
                              : 'bg-[#00e701] text-[#051a08] shadow-[0_4px_16px_rgba(0,231,1,0.32)]'
                          }`}
                        >
                          {clampedSngRaiseTo >= sngMaxTotalBet
                            ? `ALL-IN ${sngMaxTotalBet.toLocaleString('en-US')}`
                            : tournament.currentBet === 0
                              ? `Bet ${clampedSngRaiseTo.toLocaleString('en-US')}`
                              : `Raise ${clampedSngRaiseTo.toLocaleString('en-US')}`}
                        </button>
                      </div>

                      {/* Raise Slider + Quick Sizing Presets */}
                      <div className="flex flex-col gap-2 border-t border-[var(--border)]/60 pt-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="shrink-0 text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
                            Size
                          </span>
                          <input
                            type="range"
                            aria-label="Tournament raise amount"
                            min={sngMinRaiseTo}
                            max={Math.max(sngMinRaiseTo, sngMaxTotalBet)}
                            step={Math.max(25, Math.round(sngLevel.sb / 2))}
                            value={clampedSngRaiseTo}
                            onChange={(e) => setSngRaiseTo(Number(e.target.value))}
                            disabled={!sngCanRaise}
                            className="h-2 min-w-0 flex-1 cursor-pointer accent-[#ffce00] disabled:opacity-40"
                          />
                          <span className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] font-black text-[#ffd54f] tabular-nums">
                            {round2(clampedSngRaiseTo / Math.max(1, sngLevel.bb)).toFixed(1)} BB
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-1 sm:flex sm:flex-wrap sm:items-center">
                          {[
                            { label: 'Min', val: sngMinRaiseTo, allIn: false },
                            { label: '2.2×', val: Math.round(sngLevel.bb * 2.2), allIn: false },
                            { label: '3×', val: Math.round(sngLevel.bb * 3), allIn: false },
                            {
                              label: '½ Pot',
                              val: Math.round(tournament.currentBet + tournament.pot * 0.5),
                              allIn: false,
                            },
                            {
                              label: 'Pot',
                              val: Math.round(tournament.currentBet + tournament.pot),
                              allIn: false,
                            },
                            { label: 'ALL-IN', val: sngMaxTotalBet, allIn: true },
                          ].map((preset) => (
                            <button
                              key={`sng-preset-${preset.label}`}
                              type="button"
                              disabled={
                                !sngHeroTurn ||
                                (!sngCanRaise && (!preset.allIn || sngHeroSeat.chips > sngToCall))
                              }
                              onClick={() => {
                                if (preset.allIn) {
                                  handleTournamentHeroAction('all-in', sngMaxTotalBet)
                                } else {
                                  triggerHaptic('tap')
                                  setSngRaiseTo(
                                    Math.min(sngMaxTotalBet, Math.max(sngMinRaiseTo, preset.val)),
                                  )
                                }
                              }}
                              className={`min-h-[38px] rounded-lg border px-2 py-1 text-[10px] font-black uppercase transition active:scale-[0.97] disabled:opacity-35 sm:px-2.5 sm:text-[11px] ${
                                preset.allIn
                                  ? 'border-[#ffce00]/75 bg-[#ffce00]/18 text-[#ffd54f] hover:bg-[#ffce00] hover:text-[#171204]'
                                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-white/35 hover:text-white'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* TOURNAMENT FINISH PODIUM MODAL */}
                <AnimatePresence>
                  {sngPodiumOpen && tournament.heroFinished && (
                    <div
                      role="dialog"
                      aria-modal="true"
                      aria-label="Tournament Finish Podium"
                      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
                    >
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={() => setSngPodiumOpen(false)}
                        className="absolute inset-0 bg-black/75 backdrop-blur-xs"
                      />
                      <motion.div
                        initial={{ opacity: 0, scale: 0.92, y: 18 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.94, y: 12 }}
                        transition={{ type: 'spring', stiffness: 320, damping: 26 }}
                        className="relative z-10 max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-3xl border-2 border-[#ffce00]/65 bg-gradient-to-b from-[#112533] via-[#0c1a24] to-[#08121a] p-5 shadow-[0_24px_64px_rgba(0,0,0,0.75)]"
                      >
                        {(() => {
                          const heroRank = sngHeroSeat.finishRank ?? 6
                          const heroPrize = sngHeroSeat.payoutGc
                          const isChampion = heroRank === 1
                          const isPodium = heroRank >= 1 && heroRank <= 3
                          const netGc = round2(heroPrize - tournament.tier.entryCommitGc)
                          const sortedStandings = [...tournament.seats].sort((a, b) => {
                            if (a.finishRank !== null && b.finishRank !== null) {
                              return a.finishRank - b.finishRank
                            }
                            if (a.finishRank === null && b.finishRank !== null) return -1
                            if (a.finishRank !== null && b.finishRank === null) return 1
                            return b.chips - a.chips
                          })

                          return (
                            <div className="space-y-4">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-3">
                                  <div
                                    className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl border-2 ${
                                      isChampion
                                        ? 'border-[#ffce00] bg-[#ffce00]/20 text-[#ffce00]'
                                        : isPodium
                                          ? 'border-[#00e701] bg-[#00e701]/18 text-[#5eff60]'
                                          : 'border-[#ed4163]/65 bg-[#ed4163]/16 text-[#ff9bb0]'
                                    }`}
                                  >
                                    {isChampion ? (
                                      <Crown className="h-6 w-6" />
                                    ) : (
                                      <Trophy className="h-6 w-6" />
                                    )}
                                  </div>
                                  <div>
                                    <p className="text-[10px] font-black uppercase tracking-wider text-[#ffd54f]">
                                      {formatSngTierName(tournament.tier.name)}
                                    </p>
                                    <h3 className="text-lg font-black text-white">
                                      {isChampion
                                        ? 'CHAMPION · 1ST PLACE!'
                                        : heroRank === 2
                                          ? 'RUNNER-UP · 2ND PLACE!'
                                          : heroRank === 3
                                            ? 'PODIUM · 3RD PLACE!'
                                            : heroRank === 4
                                              ? 'BUBBLE FINISH · 4TH PLACE'
                                              : `ELIMINATED · #${heroRank} PLACE`}
                                    </h3>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setSngPodiumOpen(false)}
                                  aria-label="Close podium modal"
                                  className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-white"
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              </div>

                              {/* Payout Summary Card */}
                              <div className="grid grid-cols-3 gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3 text-center tabular-nums">
                                <div>
                                  <p className="text-[9px] font-bold uppercase text-[var(--text-muted)]">
                                    Entry Commit
                                  </p>
                                  <p className="text-xs font-black text-white sm:text-sm">
                                    {formatCredits(tournament.tier.entryCommitGc)}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[9px] font-bold uppercase text-[#ffd54f]">
                                    Prize Credited
                                  </p>
                                  <p className="text-xs font-black text-[#00e701] sm:text-sm">
                                    {formatCredits(heroPrize)}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[9px] font-bold uppercase text-[var(--text-muted)]">
                                    Net GC
                                  </p>
                                  <p
                                    className={`text-xs font-black sm:text-sm ${
                                      netGc >= 0 ? 'text-[#5eff60]' : 'text-[#ff8fa3]'
                                    }`}
                                  >
                                    {netGc >= 0 ? '+' : ''}
                                    {formatCredits(netGc)}
                                  </p>
                                </div>
                              </div>

                              {/* 6-Seat Standings */}
                              <div className="space-y-1.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-3">
                                <p className="text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
                                  Championship Standings · {tournament.handNumber} Hands · L{sngLevel.level}
                                </p>
                                <div className="divide-y divide-[var(--border)]/50 text-xs tabular-nums">
                                  {sortedStandings.map((s) => (
                                    <div
                                      key={`podium-${s.id}`}
                                      className={`flex items-center justify-between py-1.5 ${
                                        s.isHero ? 'font-black text-[#ffd54f]' : 'text-[var(--text-secondary)]'
                                      }`}
                                    >
                                      <div className="flex items-center gap-2">
                                        <span className="w-8 font-black text-white">
                                          {s.finishRank ? `#${s.finishRank}` : 'LIVE'}
                                        </span>
                                        <span>
                                          {s.name}
                                          {s.archetype ? ` (${s.archetype.shortTag})` : ''}
                                        </span>
                                      </div>
                                      <span className="font-black text-white">
                                        {s.payoutGc > 0
                                          ? formatCredits(s.payoutGc)
                                          : s.eliminated
                                            ? '0 GC'
                                            : `${s.chips.toLocaleString('en-US')} chips`}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>

                              {/* Podium CTAs */}
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                <button
                                  type="button"
                                  disabled={balance < tournament.tier.entryCommitGc}
                                  onClick={() => startTournamentSng(tournament.tier)}
                                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#00e701] px-4 py-2 text-xs font-black uppercase tracking-wider text-[#04180a] shadow-[0_6px_20px_rgba(0,231,1,0.3)] transition hover:brightness-110 disabled:opacity-40"
                                >
                                  <RotateCcw className="h-4 w-4 shrink-0" />
                                  <span>Play Again (Same Tier)</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTournament(null)
                                    setSngPodiumOpen(false)
                                  }}
                                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-4 py-2 text-xs font-black uppercase tracking-wider text-white transition hover:border-white/40"
                                >
                                  Back to SNG Lobby
                                </button>
                              </div>
                            </div>
                          )
                        })()}
                      </motion.div>
                    </div>
                  )}
                </AnimatePresence>
              </section>
            )}
          </div>
        )}

        {/* =================================================================== */}
        {/* MODE 2: GTO RANGE & POSTFLOP SOLVER (DUAL PRO WORKSPACE)            */}
        {/* =================================================================== */}
        {studioMode === 'solver' && (
          <div className="space-y-4">
            {/* Sub-View Bar + Global Exploit Mode */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'both', label: 'Dual Studio (Preflop + Postflop)' },
                    { id: 'preflop', label: 'Preflop 13×13 Ranges' },
                    { id: 'postflop', label: 'Postflop Board Solver' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSolverSubView(item.id)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-extrabold transition ${
                      solverSubView === item.id
                        ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1">
                {EXPLOIT_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setExploitMode(m.id)}
                    title={m.description}
                    className={`rounded-lg px-2.5 py-1 text-[10px] font-extrabold transition ${
                      exploitMode === m.id
                        ? 'bg-[var(--accent-secondary)] text-white shadow-sm'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {m.shortLabel}
                  </button>
                ))}
              </div>
            </div>

            {/* SECTION A: INTERACTIVE POSTFLOP BOARD & C-BET / CHECK-RAISE SOLVER EXPLORER */}
            {(solverSubView === 'both' || solverSubView === 'postflop') && (
              <section
                aria-label="Interactive Postflop Board Solver"
                className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-[0_14px_34px_rgba(0,0,0,0.3)]"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)]/70 pb-3">
                  <div>
                    <h2 className="text-sm font-black uppercase tracking-wider text-[var(--text-primary)]">
                      Postflop Board & C-Bet / Check-Raise Solver
                    </h2>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Select Hero hand + Flop/Turn/River cards or launch a classic texture preset for Range/Nut Advantage & multi-sizing GTO frequencies.
                    </p>
                  </div>

                  {/* IP/OOP + SRP/3BP Toggles */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5">
                      {(['IP', 'OOP'] as const).map((pos) => (
                        <button
                          key={pos}
                          type="button"
                          onClick={() => setPfPosition(pos)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-black transition ${
                            pfPosition === pos
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {pos}
                        </button>
                      ))}
                    </div>
                    <div className="flex rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5">
                      {(['SRP', '3BP'] as const).map((pt) => (
                        <button
                          key={pt}
                          type="button"
                          onClick={() => setPfPotType(pt)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-black transition ${
                            pfPotType === pt
                              ? 'bg-[var(--accent-gold)] text-[#171204]'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {pt}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 1-Click Classic Texture Presets */}
                <div className="mb-3 flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Texture Presets:
                  </span>
                  {POSTFLOP_TEXTURE_PRESETS.map((preset) => {
                    const active =
                      pfBoardCards.length === 3 &&
                      pfBoardCards.every((c, idx) => c === preset.board[idx])
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleApplyTexturePreset(preset)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-extrabold transition ${
                          active
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/16 text-[var(--accent-primary)]'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>

                <div className="grid gap-4 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
                  {/* Left: Assigned Cards + Clickable 52-Card Selector */}
                  <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {/* Hero & Board Slot Switchers */}
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPfPickerTarget('hero')}
                          className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                            pfPickerTarget === 'hero'
                              ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                              : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <span>Hero (2):</span>
                          {pfHeroCards.map((c) => {
                            const b = formatCodeBadge(c)
                            return (
                              <span
                                key={c}
                                className={`rounded bg-white px-1.5 py-0.5 text-[10px] font-black ${
                                  b.isRed ? 'text-[#dc2626]' : 'text-[#0f172a]'
                                }`}
                              >
                                {b.text}
                              </span>
                            )
                          })}
                        </button>

                        <button
                          type="button"
                          onClick={() => setPfPickerTarget('board')}
                          className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                            pfPickerTarget === 'board'
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                              : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <span>Board ({pfBoardCards.length}/5):</span>
                          {pfBoardCards.map((c) => {
                            const b = formatCodeBadge(c)
                            return (
                              <span
                                key={c}
                                className={`rounded bg-white px-1.5 py-0.5 text-[10px] font-black ${
                                  b.isRed ? 'text-[#dc2626]' : 'text-[#0f172a]'
                                }`}
                              >
                                {b.text}
                              </span>
                            )
                          })}
                        </button>
                      </div>

                      {pfBoardCards.length > 3 && (
                        <button
                          type="button"
                          onClick={() => setPfBoardCards((prev) => prev.slice(0, 3))}
                          className="rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1 text-[10px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          Reset Flop
                        </button>
                      )}
                    </div>

                    {/* 4x13 Clickable 52-Card Selector */}
                    <div className="space-y-1">
                      <p className="text-[10px] font-bold text-[var(--text-muted)]">
                        Click cards to assign to{' '}
                        <strong className={pfPickerTarget === 'hero' ? 'text-[var(--accent-gold)]' : 'text-[var(--accent-primary)]'}>
                          {pfPickerTarget === 'hero' ? 'Hero Hand' : 'Board (Flop / Turn / River)'}
                        </strong>
                      </p>
                      <div className="space-y-1 overflow-x-auto">
                        {PICKER_SUITS.map((suit) => (
                          <div key={suit.short} className="grid min-w-[360px] grid-cols-[repeat(13,minmax(0,1fr))] gap-1">
                            {GTO_RANK_ORDER.map((rank) => {
                              const code = `${rank}${suit.short}`
                              const isHero = pfHeroCards.includes(code)
                              const isBoard = pfBoardCards.includes(code)
                              return (
                                <button
                                  key={code}
                                  type="button"
                                  onClick={() => handlePickSolverCard(code)}
                                  className={`flex h-7 items-center justify-center rounded border text-[10px] font-black transition ${
                                    isHero
                                      ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)] text-[#171204] shadow-sm'
                                      : isBoard
                                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-sm'
                                        : suit.isRed
                                          ? 'border-[var(--border)] bg-[var(--bg-panel)] text-[#ff7b8f] hover:border-[#ff7b8f]'
                                          : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-primary)] hover:border-white'
                                  }`}
                                >
                                  {rank === 'T' ? '10' : rank}
                                  {suit.symbol}
                                </button>
                              )
                            })}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Right: Live Postflop Solver Output Panel */}
                  <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3.5">
                    <div className="space-y-3">
                      {/* Header: Hand Class, Equity, Texture Tags */}
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-[var(--accent-primary)] px-2 py-0.5 text-[10px] font-black uppercase text-[var(--accent-primary-ink)]">
                              {postflopSolution.street} · {postflopSolution.potType} · {postflopSolution.position}
                            </span>
                            <span className="rounded border border-[var(--accent-gold)]/50 bg-[var(--accent-gold)]/12 px-2 py-0.5 text-[10px] font-black text-[var(--accent-gold)]">
                              {postflopSolution.handClass}
                            </span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {postflopSolution.texture.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded border border-[var(--border)] bg-[var(--bg-panel)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--text-secondary)]"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="text-right tabular-nums">
                          <p className="text-[9px] font-bold uppercase text-[var(--text-muted)]">Hero Equity</p>
                          <p className="text-xl font-black text-[var(--accent-primary)]">
                            {postflopSolution.equityPct}%
                          </p>
                        </div>
                      </div>

                      {/* Range Advantage % & Nut Advantage % Split Bars */}
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/75 p-2.5">
                          <div className="mb-1 flex items-center justify-between text-[10px] font-extrabold tabular-nums">
                            <span className="text-[var(--text-muted)] uppercase">Range Adv</span>
                            <span className="text-[var(--accent-primary)]">
                              {postflopSolution.rangeAdvantagePct}% {postflopSolution.position}
                            </span>
                          </div>
                          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                            <div
                              style={{ width: `${postflopSolution.rangeAdvantagePct}%` }}
                              className="h-full bg-[#00e701] transition-all duration-300"
                            />
                            <div
                              style={{ width: `${postflopSolution.villainRangeAdvantagePct}%` }}
                              className="h-full bg-[#334155] transition-all duration-300"
                            />
                          </div>
                          <div className="mt-1 flex justify-between text-[9px] text-[var(--text-muted)] tabular-nums">
                            <span>Hero {postflopSolution.rangeAdvantagePct}%</span>
                            <span>Villain {postflopSolution.villainRangeAdvantagePct}%</span>
                          </div>
                        </div>

                        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/75 p-2.5">
                          <div className="mb-1 flex items-center justify-between text-[10px] font-extrabold tabular-nums">
                            <span className="text-[var(--text-muted)] uppercase">Nut Adv</span>
                            <span className="text-[var(--accent-gold)]">
                              {postflopSolution.nutAdvantagePct}% {postflopSolution.position}
                            </span>
                          </div>
                          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                            <div
                              style={{ width: `${postflopSolution.nutAdvantagePct}%` }}
                              className="h-full bg-[#ffce00] transition-all duration-300"
                            />
                            <div
                              style={{ width: `${postflopSolution.villainNutAdvantagePct}%` }}
                              className="h-full bg-[#334155] transition-all duration-300"
                            />
                          </div>
                          <div className="mt-1 flex justify-between text-[9px] text-[var(--text-muted)] tabular-nums">
                            <span>Hero {postflopSolution.nutAdvantagePct}%</span>
                            <span>Villain {postflopSolution.villainNutAdvantagePct}%</span>
                          </div>
                        </div>
                      </div>

                      {/* Multi-Sizing GTO Action Tree Bars */}
                      <div className="space-y-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/75 p-2.5">
                        <div className="flex items-center justify-between text-[10px] font-extrabold">
                          <span className="uppercase tracking-wider text-[var(--text-muted)]">
                            GTO Multi-Sizing Action Tree
                          </span>
                          <span className="text-[var(--accent-primary)]">
                            Primary: {postflopSolution.recommendedLine}
                          </span>
                        </div>
                        {(
                          [
                            { label: 'Check', pct: postflopSolution.actionTree.checkPct, color: 'bg-[#1475e1]', text: 'text-[#7cc4ff]' },
                            { label: 'Bet 33% Pot', pct: postflopSolution.actionTree.betSmallPct, color: 'bg-[#00e701]', text: 'text-[#00e701]' },
                            { label: 'Bet 75% Pot', pct: postflopSolution.actionTree.betLargePct, color: 'bg-[#ffce00]', text: 'text-[#ffce00]' },
                            ...(postflopSolution.position === 'OOP'
                              ? [{ label: 'Check-Raise', pct: postflopSolution.actionTree.checkRaisePct, color: 'bg-[#ed4163]', text: 'text-[#ff8fa3]' }]
                              : []),
                          ] as const
                        ).map((row) => (
                          <div key={row.label} className="grid grid-cols-[90px_minmax(0,1fr)_36px] items-center gap-2 text-[11px] tabular-nums">
                            <span className={`font-extrabold ${row.text}`}>{row.label}</span>
                            <div className="h-2.5 overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                              <div
                                style={{ width: `${row.pct}%` }}
                                className={`h-full rounded-full transition-all duration-300 ${row.color}`}
                              />
                            </div>
                            <span className="text-right font-black text-[var(--text-primary)]">{row.pct}%</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Strategic Rationale */}
                    <p className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/60 p-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                      {postflopSolution.rationale}
                    </p>
                  </div>
                </div>
              </section>
            )}

            {/* SECTION B: PREFLOP 13x13 RANGE BROWSER */}
            {(solverSubView === 'both' || solverSubView === 'preflop') && (
              <section
                aria-label="Preflop 13x13 Range Browser"
                className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-[0_14px_34px_rgba(0,0,0,0.3)]"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)]/70 pb-3">
                  <div>
                    <h2 className="text-sm font-black uppercase tracking-wider text-[var(--text-primary)]">
                      Preflop 13×13 Range Browser (6-Max 100 BB)
                    </h2>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Inspect RFI, vs 3-Bet, and BB Defense frequencies across all 169 canonical hands and 1,326 combos.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    {POKER_POSITIONS.map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => setMatrixPosition(pos)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-black transition ${
                          matrixPosition === pos
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/18 text-[var(--accent-primary)]'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {pos}
                      </button>
                    ))}
                    {heroHandCode && (
                      <button
                        type="button"
                        onClick={() => {
                          setMatrixPosition(heroPosition)
                          setInspectedHand(heroHandCode)
                        }}
                        className="ml-1 rounded-lg border border-[var(--accent-gold)]/50 bg-[var(--accent-gold)]/12 px-2.5 py-1 text-[10px] font-extrabold text-[var(--accent-gold)] hover:bg-[var(--accent-gold)]/20"
                      >
                        Sync Hero ({heroPosition} · {heroHandCode})
                      </button>
                    )}
                  </div>
                </div>

                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {availableMatrixScenarios.map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => setMatrixScenario(sc)}
                        className={`rounded-lg border px-2.5 py-1 text-[10px] font-extrabold transition ${
                          resolvedMatrixScenario === sc
                            ? 'border-[var(--accent-secondary)] bg-[var(--accent-secondary)]/20 text-[#7cc4ff]'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {formatScenarioLabel(sc)}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold tabular-nums">
                    <span className="text-[var(--text-primary)]">
                      VPIP: <strong className="text-[var(--accent-gold)]">{rangeMatrix.summary.vpipPct}%</strong>
                    </span>
                    <span className="text-[#00e701]">Raise {rangeMatrix.summary.raisePct}%</span>
                    <span className="text-[#7cc4ff]">Call {rangeMatrix.summary.callPct}%</span>
                    <span className="text-[var(--text-muted)]">Fold {rangeMatrix.summary.foldPct}%</span>
                  </div>
                </div>

                <div className="mb-3 space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
                        Villain Presets
                      </span>
                      {VILLAIN_RANGE_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyVillainPreset(preset.hands)}
                          className={`rounded-lg border px-2.5 py-1 text-[10px] font-black transition ${
                            preset.id === 'clear'
                              ? 'border-rose-400/45 bg-rose-500/12 text-rose-200 hover:bg-rose-500/22'
                              : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:border-[var(--accent-gold)]/60 hover:text-[var(--accent-gold)]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                      <span className="rounded-full border border-sky-400/45 bg-sky-500/15 px-2.5 py-0.5 font-mono text-[10px] font-black text-sky-200 tabular-nums">
                        {villainRangeStats.combos} combos · {villainRangeStats.pct.toFixed(1)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowEquity((v) => !v)}
                        className={`rounded-lg border px-2.5 py-1 text-[10px] font-extrabold transition ${
                          showEquity
                            ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                            : 'border-[var(--border)] text-[var(--text-muted)]'
                        }`}
                      >
                        Live Equity: {showEquity ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  </div>

                  {showEquity && (
                    <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--border)]/60 pt-2">
                      <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                        Click cells below to paint Villain&apos;s range
                        {heroHandCode ? ` · Hero ${heroHandCode}` : ''}
                      </span>
                      {hero.length >= 2 && villainRange.size > 0 ? (
                        <div className="flex min-w-[220px] flex-1 flex-col gap-1 sm:max-w-[320px]">
                          <div className="flex items-center justify-between gap-3 text-[11px] font-black tabular-nums">
                            <span className="text-[#00e701]">Win {equityResult.winPct.toFixed(1)}%</span>
                            <span className="text-[#7cc4ff]">Tie {equityResult.tiePct.toFixed(1)}%</span>
                            <strong className="text-[var(--accent-gold)]">
                              Equity {equityResult.equityPct.toFixed(1)}%
                            </strong>
                          </div>
                          <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#132230]">
                            <div
                              className="h-full bg-[#00e701] transition-all duration-300"
                              style={{ width: `${Math.min(100, equityResult.winPct)}%` }}
                            />
                            <div
                              className="h-full bg-[#38bdf8] transition-all duration-300"
                              style={{ width: `${Math.min(100, equityResult.tiePct)}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <span className="text-[11px] font-bold text-[var(--text-muted)]">
                          {hero.length < 2
                            ? 'Deal a hand on the Table tab to evaluate live Hero equity'
                            : 'Select at least one Villain hand combo'}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_250px]">
                  {/* 13x13 Interactive Grid */}
                  <div className="overflow-x-auto">
                    <div className="grid min-w-[390px] grid-cols-[repeat(13,minmax(0,1fr))] gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1.5">
                      {rangeMatrix.cells.map((cell) => {
                        const isHeroCell = heroHandCode === cell.hand
                        const isSelected = inspectedCell.hand === cell.hand
                        const isVillain = villainRange.has(cell.hand)
                        const raisePct = Math.round(cell.raise * 100)
                        const callPct = Math.round(cell.call * 100)
                        const bgStyle =
                          raisePct + callPct === 0
                            ? undefined
                            : {
                                backgroundImage: `linear-gradient(90deg, rgba(0,231,1,0.72) 0% ${raisePct}%, rgba(20,117,225,0.78) ${raisePct}% ${raisePct + callPct}%, rgba(30,41,59,0.55) ${raisePct + callPct}% 100%)`,
                              }
                        return (
                          <button
                            key={cell.hand}
                            type="button"
                            onMouseEnter={() => setInspectedHand(cell.hand)}
                            onClick={() => { setInspectedHand(cell.hand); setVillainRange((prev) => { const next = new Set(prev); if (next.has(cell.hand)) next.delete(cell.hand); else next.add(cell.hand); return next }) }}
                            style={bgStyle}
                            title={`${cell.hand}: Raise ${raisePct}% / Call ${callPct}% / Fold ${Math.round(cell.fold * 100)}%`}
                            className={`relative flex aspect-square items-center justify-center rounded-[4px] text-[9px] font-black leading-none transition sm:text-[10px] ${
                              raisePct + callPct === 0
                                ? 'bg-[#132230] text-[var(--text-muted)]/75'
                                : 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)]'
                            } ${
                              isHeroCell
                                ? 'z-10 ring-2 ring-[var(--accent-gold)] ring-offset-1 ring-offset-[var(--bg-canvas)]'
                                : isSelected
                                  ? 'z-10 ring-1 ring-white'
                                  : isVillain
                                    ? 'ring-1 ring-[var(--accent-secondary)]/70'
                                  : 'hover:brightness-110'
                            }`}
                          >
                            {cell.hand}
                            {isVillain && (
                              <span
                                aria-hidden="true"
                                className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-[0_0_5px_#67e8f9]"
                              />
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Cell Inspector Panel */}
                  <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-3.5">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            Cell Inspector
                          </p>
                          <p className="text-xl font-black text-[var(--text-primary)]">{inspectedCell.hand}</p>
                        </div>
                        <span className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1 text-[10px] font-bold text-[var(--text-secondary)]">
                          {inspectedCell.combos} combos
                        </span>
                      </div>

                      {heroHandCode === inspectedCell.hand && (
                        <div className="rounded-lg border border-[var(--accent-gold)]/55 bg-[var(--accent-gold)]/12 px-2.5 py-1 text-[10px] font-black text-[var(--accent-gold)]">
                          Current Hero Dealt Hand
                        </div>
                      )}

                      <FrequencyBar
                        fold={inspectedCell.fold}
                        call={inspectedCell.call}
                        raise={inspectedCell.raise}
                        toCall={resolvedMatrixScenario === 'rfi' ? 0 : 1}
                      />

                      <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/70 p-2.5 text-[11px] text-[var(--text-secondary)]">
                        <p className="font-bold text-[var(--text-primary)]">
                          Dominant: <span className="uppercase">{inspectedCell.dominant}</span> · Size {rangeMatrix.sizeLabel}
                        </p>
                        <p className="mt-1 text-[10px] leading-relaxed text-[var(--text-muted)]">
                          {rangeMatrix.notes || `${matrixPosition} ${formatScenarioLabel(resolvedMatrixScenario)} 100 BB GTO baseline.`}
                        </p>
                      </div>
                    </div>

                    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/55 p-2 text-[10px] text-[var(--text-muted)] tabular-nums">
                      Total Range Combos: <strong className="text-[var(--text-primary)]">{rangeMatrix.summary.totalCombos}</strong>
                    </div>
                  </div>
                </div>
              </section>
            )}
          </div>
        )}

        {/* =================================================================== */}
        {/* MODE 3: DETERMINISTIC GTO SPOT TRAINER DRILLS                       */}
        {/* =================================================================== */}
        {studioMode === 'trainer' && (
          <section
            aria-label="GTO Spot Trainer Drills"
            className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-[0_14px_34px_rgba(0,0,0,0.3)]"
          >
            {/* Filter Pills + Live Streak / Accuracy / Street Breakdown */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)]/70 pb-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'All Spots' },
                    { id: 'preflop', label: 'Preflop' },
                    { id: 'postflop', label: 'Postflop' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => handleChangeTrainerFilter(f.id)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-extrabold transition ${
                      trainerFilter === f.id
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/16 text-[var(--accent-primary)]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setTrainerStats(INITIAL_TRAINER_STATS)
                    setTrainerChoice(null)
                    setTrainerGrade(null)
                    setTrainerSeed((s) => s + 1)
                  }}
                  title="Reset trainer session stats"
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--accent-gold)]/45 bg-[var(--accent-gold)]/12 px-2.5 py-1 font-black text-[var(--accent-gold)]">
                  <Flame className="h-3.5 w-3.5" />
                  Streak {trainerStats.streak} (Best {trainerStats.bestStreak})
                </span>
                <span className="rounded-lg border border-[var(--accent-primary)]/45 bg-[var(--accent-primary)]/12 px-2.5 py-1 font-black text-[var(--accent-primary)]">
                  Accuracy {trainerAccuracyPct}% ({trainerStats.total})
                </span>
                <span className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 font-bold text-[var(--text-secondary)]">
                  EV Loss -{trainerStats.evLossBb} BB
                </span>
              </div>
            </div>

            {/* Visual Felt Spot Display */}
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_320px]">
              <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[radial-gradient(ellipse_at_50%_30%,var(--bg-surface)_0%,var(--bg-canvas)_78%)] p-4 sm:p-5">
                {/* Scenario Metadata Pills */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md bg-[var(--accent-primary)] px-2 py-0.5 text-[10px] font-black uppercase text-[var(--accent-primary-ink)]">
                      {activeTrainingSpot.street}
                    </span>
                    <span className="rounded-md border border-[var(--accent-gold)]/55 bg-[var(--accent-gold)]/15 px-2 py-0.5 text-[11px] font-black text-[var(--accent-gold)]">
                      {activeTrainingSpot.position} vs {activeTrainingSpot.vsPosition}
                    </span>
                    <span className="rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--text-secondary)]">
                      {activeTrainingSpot.potType}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-bold tabular-nums">
                    <span className="rounded-full border border-[#ffce00]/45 bg-[#ffce00]/12 px-2.5 py-0.5 text-[var(--accent-gold)]">
                      Pot {activeTrainingSpot.potBb} BB
                    </span>
                    <span className="rounded-full border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-0.5 text-[var(--text-secondary)]">
                      Eff {activeTrainingSpot.stackBb} BB
                    </span>
                  </div>
                </div>

                {/* Facing Action Prompt */}
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/90 px-4 py-2.5 text-center">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Action Facing You · Spot #{activeTrainingSpot.seed}
                  </p>
                  <p className="mt-0.5 text-sm font-black text-[var(--text-primary)]">
                    {activeTrainingSpot.facingAction}
                  </p>
                </div>

                {/* Board + Hero Cards */}
                <div className="flex flex-col items-center gap-4 py-1">
                  {activeTrainingSpot.board.length > 0 && (
                    <div className="space-y-1 text-center">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Board ({activeTrainingSpot.street})
                      </p>
                      <CardRow
                        cards={activeTrainingSpot.board.map(codeToPokerCard)}
                        turbo={turboMode}
                      />
                    </div>
                  )}

                  <div className="space-y-1 text-center">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--accent-gold)]">
                      Hero Hand ({activeTrainingSpot.heroHandCode} · {activeTrainingSpot.position})
                    </p>
                    <CardRow
                      cards={activeTrainingSpot.heroCards.map(codeToPokerCard)}
                      turbo={turboMode}
                    />
                  </div>
                </div>

                {/* 3 Big Clickable Answer Buttons */}
                <div className="grid grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    disabled={trainerChoice !== null}
                    onClick={() => handleAnswerTrainer('fold')}
                    className={`rounded-xl border py-3 text-sm font-black uppercase tracking-wider transition ${
                      trainerChoice === 'fold'
                        ? 'border-[#ed4163] bg-[#ed4163] text-white'
                        : 'border-[#ed4163]/60 bg-[#ed4163]/15 text-[#ff8fa3] hover:bg-[#ed4163] hover:text-white'
                    } disabled:opacity-55`}
                  >
                    Fold
                  </button>
                  <button
                    type="button"
                    disabled={trainerChoice !== null}
                    onClick={() => handleAnswerTrainer('call')}
                    className={`rounded-xl border py-3 text-sm font-black uppercase tracking-wider transition ${
                      trainerChoice === 'call'
                        ? 'border-[#1475e1] bg-[#1475e1] text-white'
                        : 'border-[#1475e1]/60 bg-[#1475e1]/20 text-[#7cc4ff] hover:bg-[#1475e1] hover:text-white'
                    } disabled:opacity-55`}
                  >
                    {activeTrainingSpot.facingBetBb > 0
                      ? `Call ${activeTrainingSpot.facingBetBb} BB`
                      : 'Check'}
                  </button>
                  <button
                    type="button"
                    disabled={trainerChoice !== null}
                    onClick={() => handleAnswerTrainer('raise')}
                    className={`rounded-xl border py-3 text-sm font-black uppercase tracking-wider transition ${
                      trainerChoice === 'raise'
                        ? 'border-[#00e701] bg-[#00e701] text-[#051b06]'
                        : 'border-[#00e701]/65 bg-[#00e701]/18 text-[#00e701] hover:bg-[#00e701] hover:text-[#051b06]'
                    } disabled:opacity-55`}
                  >
                    {activeTrainingSpot.facingBetBb > 0 ? 'Raise' : 'Bet'}
                  </button>
                </div>
              </div>

              {/* Right: Instant Grade Banner + Street Breakdown */}
              <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-4">
                {trainerGrade ? (
                  <div className="space-y-3">
                    <div
                      className={`rounded-xl border p-3 ${gradeBadgeClass(trainerGrade.grade)}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-base font-black uppercase tracking-wider">
                          {trainerGrade.grade}
                        </span>
                        <span className="text-xs font-black tabular-nums">
                          {trainerGrade.evLossBb > 0 ? `-${trainerGrade.evLossBb} BB` : '0.00 BB Loss'}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] font-semibold opacity-95">
                        Solver Best: <strong className="uppercase">{trainerGrade.bestAction}</strong> ({trainerGrade.bestFrequencyPct}% freq) · {activeTrainingSpot.sizingLabel}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/80 p-3">
                      <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Solver Equilibrium Mix
                      </p>
                      <FrequencyBar
                        fold={activeTrainingSpot.correctTree.fold}
                        call={activeTrainingSpot.correctTree.call}
                        raise={activeTrainingSpot.correctTree.raise}
                        toCall={activeTrainingSpot.facingBetBb}
                      />
                    </div>

                    <p className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/65 p-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {trainerGrade.explanation}
                    </p>

                    <button
                      type="button"
                      onClick={handleNextTrainerSpot}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-primary)] py-2.5 text-xs font-black uppercase tracking-wider text-[var(--accent-primary-ink)] transition hover:brightness-110"
                    >
                      Next Spot
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-panel)]/40 p-5 text-center">
                    <Target className="h-7 w-7 text-[var(--accent-primary)]" />
                    <p className="text-xs font-black text-[var(--text-primary)]">
                      Make Your GTO Decision
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Choose Fold, Check/Call, or Bet/Raise to see exact solver frequencies, EV loss in BB, and rationale.
                    </p>
                  </div>
                )}

                {/* Street Breakdown Stats */}
                <div className="space-y-1.5 border-t border-[var(--border)]/70 pt-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Street Accuracy Breakdown
                  </p>
                  <div className="grid grid-cols-3 gap-1.5 text-center tabular-nums">
                    {(['preflop', 'flop', 'turn'] as const).map((st) => {
                      const entry = trainerStats.byStreet[st]
                      const pct = entry.total > 0 ? Math.round((entry.good / entry.total) * 100) : 0
                      return (
                        <div
                          key={st}
                          className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/75 p-2"
                        >
                          <p className="text-[9px] font-bold uppercase text-[var(--text-muted)]">{st}</p>
                          <p className="text-sm font-black text-[var(--text-primary)]">
                            {entry.total > 0 ? `${pct}%` : '—'}
                          </p>
                          <p className="text-[9px] text-[var(--text-muted)]">{entry.total} spots</p>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* =================================================================== */}
        {/* MODE 4: MALMUTH-HARVILLE ICM TOURNAMENT EQUITY CALCULATOR           */}
        {/* =================================================================== */}
        {studioMode === 'icm' && (
          <section
            aria-label="Malmuth-Harville ICM Calculator"
            className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-[0_14px_34px_rgba(0,0,0,0.3)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)]/70 pb-3">
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider text-[var(--text-primary)]">
                  Malmuth-Harville ICM Tournament Equity Calculator
                </h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Exact 2–9 player ICM prize share in GC with Chip-EV bubble comparison.
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs font-bold tabular-nums">
                <span className="text-[var(--text-muted)]">
                  Total Chips: <strong className="text-[var(--text-primary)]">{icmResult.totalChips}</strong>
                </span>
                <span className="text-[var(--text-muted)]">
                  Prize Pool: <strong className="text-[var(--accent-gold)]">{formatCredits(icmResult.totalPrizePool)}</strong>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {ICM_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setIcmStacks([...preset.stacks])
                    setIcmPayouts([...preset.payouts])
                  }}
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px] font-extrabold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                >
                  {preset.label}
                </button>
              ))}
              <button
                type="button"
                onClick={handleSyncIcmFromTable}
                className="rounded-lg border border-[var(--accent-gold)]/50 bg-[var(--accent-gold)]/12 px-2.5 py-1.5 text-[11px] font-extrabold text-[var(--accent-gold)] hover:bg-[var(--accent-gold)]/20"
              >
                Sync Table Stacks
              </button>
            </div>

            {/* Payout Structure Editor */}
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  GC Prize Payouts
                </p>
                <button
                  type="button"
                  disabled={icmPayouts.length >= icmStacks.length}
                  onClick={() => setIcmPayouts((prev) => [...prev, 250])}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1 text-[10px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35"
                >
                  <Plus className="h-3 w-3" />
                  Add Place
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {icmPayouts.map((pay, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1.5"
                  >
                    <span className="text-[10px] font-black text-[var(--accent-gold)]">#{idx + 1}</span>
                    <input
                      type="number"
                      aria-label={`Place ${idx + 1} GC payout`}
                      min={0}
                      step={50}
                      value={pay}
                      onChange={(e) => {
                        const next = [...icmPayouts]
                        next[idx] = Math.max(0, Number(e.target.value) || 0)
                        setIcmPayouts(next)
                      }}
                      className="w-20 rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-xs font-bold text-[var(--text-primary)] tabular-nums focus:outline-none"
                    />
                    <span className="text-[10px] font-bold text-[var(--text-muted)]">GC</span>
                    {icmPayouts.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove place ${idx + 1}`}
                        onClick={() => setIcmPayouts((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[var(--text-muted)] hover:text-[#ff8fa3]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Player Stacks & Live Malmuth-Harville Equity Table */}
            <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                    <th className="px-3 py-2">Player</th>
                    <th className="px-3 py-2">Stack (Chips)</th>
                    <th className="px-3 py-2">Chip %</th>
                    <th className="px-3 py-2">ICM %</th>
                    <th className="px-3 py-2">GC Prize Equity</th>
                    <th className="px-3 py-2">ICM vs Chip-EV</th>
                    <th className="px-3 py-2 text-right">
                      <button
                        type="button"
                        disabled={icmStacks.length >= 9}
                        onClick={() => setIcmStacks((prev) => [...prev, 500])}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 px-2 py-0.5 text-[10px] font-black text-[var(--accent-primary)] disabled:opacity-35"
                      >
                        <Plus className="h-3 w-3" />
                        Player
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]/50 tabular-nums">
                  {icmResult.players.map((p, idx) => (
                    <tr key={idx} className="hover:bg-[var(--bg-panel)]/45">
                      <td className="px-3 py-2 font-extrabold text-[var(--text-primary)]">
                        {idx === 0 ? 'You (Hero)' : `Seat ${idx + 1}`}
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          aria-label={`Player ${idx + 1} stack`}
                          min={0}
                          step={100}
                          value={icmStacks[idx]}
                          onChange={(e) => {
                            const next = [...icmStacks]
                            next[idx] = Math.max(0, Number(e.target.value) || 0)
                            setIcmStacks(next)
                          }}
                          className="w-24 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1 text-xs font-bold text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                        />
                      </td>
                      <td className="px-3 py-2 font-semibold text-[var(--text-secondary)]">
                        {p.chipPct.toFixed(2)}%
                      </td>
                      <td className="px-3 py-2 font-black text-[var(--accent-primary)]">
                        {p.icmPct.toFixed(2)}%
                      </td>
                      <td className="px-3 py-2 font-black text-[var(--accent-gold)]">
                        {formatCredits(p.icmEquity)}
                      </td>
                      <td
                        className={`px-3 py-2 font-bold ${
                          p.icmDiff >= 0 ? 'text-[#00e701]' : 'text-[#ff8fa3]'
                        }`}
                      >
                        {p.icmDiff >= 0 ? '+' : ''}
                        {formatCredits(p.icmDiff)} ({p.icmDiffPct >= 0 ? '+' : ''}
                        {p.icmDiffPct.toFixed(2)}%)
                      </td>
                      <td className="px-3 py-2 text-right">
                        {icmStacks.length > 2 && (
                          <button
                            type="button"
                            aria-label={`Remove player ${idx + 1}`}
                            onClick={() => {
                              setIcmStacks((prev) => prev.filter((_, i) => i !== idx))
                              setIcmPayouts((prev) => prev.slice(0, Math.max(1, icmStacks.length - 1)))
                            }}
                            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-panel)] hover:text-[#ff8fa3]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="poker"
        gameTitle="Poker"
        hitContext={sngBigWinMeta?.hitContext}
        hitSubdetail={sngBigWinMeta?.hitSubdetail}
        onClose={() => {
          setBigWin(null)
          setSngBigWinMeta(null)
        }}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default PokerGame
