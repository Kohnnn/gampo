import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Crown,
  Eye,
  FastForward,
  Flame,
  Hand,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { formatCredits, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
  type OddsMode,
} from '../../core/oddsModeStore'
import { formatCompactGc } from '../../core/progressionStore'
import { nextRoll, shuffle } from '../../core/rng'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { CardDeckView } from '../../engines/table/CardDeckView'
import { ChipStack, chipDenominationForAmount } from '../../engines/table/ChipStack'

const GAME_SLUG = 'baccarat-squeeze' as GameSlug
const BASE_RTP_PCT = 98.94

export type BaccaratSqueezeSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export type BaccaratSqueezeRank =
  | 'A'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | '10'
  | 'J'
  | 'Q'
  | 'K'

export interface BaccaratSqueezeCard {
  rank: BaccaratSqueezeRank
  suit: BaccaratSqueezeSuit
  value: number
}

export type BaccaratSqueezeOutcome = 'Player' | 'Banker' | 'Tie'
export type BaccaratSqueezeBetType =
  | 'Player'
  | 'Banker'
  | 'Tie'
  | 'Player Pair'
  | 'Banker Pair'

export type BaccaratSqueezeBets = Partial<Record<BaccaratSqueezeBetType, number>>

export interface BaccaratSqueezeCoup {
  id: string
  coupNumber: number
  outcome: BaccaratSqueezeOutcome
  playerScore: number
  bankerScore: number
  playerPair: boolean
  bankerPair: boolean
  natural: boolean
  playerDrewThird: boolean
  bankerDrewThird: boolean
}

export interface BeadPlateCell {
  col: number
  row: number
  outcome: BaccaratSqueezeOutcome
  playerPair: boolean
  bankerPair: boolean
  natural: boolean
  coup: BaccaratSqueezeCoup
}

export interface BigRoadSqueezeCell {
  col: number
  row: number
  outcome: 'Player' | 'Banker'
  ties: number
  playerPair: boolean
  bankerPair: boolean
  coup: BaccaratSqueezeCoup
}

export interface BigEyeBoySqueezeCell {
  col: number
  row: number
  tone: 'red' | 'blue'
}

export interface BaccaratRoadmapBundle {
  beadPlate: BeadPlateCell[]
  bigRoad: BigRoadSqueezeCell[]
  bigEyeBoy: BigEyeBoySqueezeCell[]
  counts: {
    player: number
    banker: number
    tie: number
    playerPair: number
    bankerPair: number
    naturals: number
  }
}

export interface BaccaratSqueezeBetBreakdown {
  type: BaccaratSqueezeBetType
  stake: number
  status: 'win' | 'push' | 'lose'
  payout: number
  multiplier: number
}

export interface BaccaratSqueezeRoundInput {
  shoe?: readonly BaccaratSqueezeCard[]
  playerInitial?: readonly [BaccaratSqueezeCard, BaccaratSqueezeCard]
  bankerInitial?: readonly [BaccaratSqueezeCard, BaccaratSqueezeCard]
  playerThirdCard?: BaccaratSqueezeCard
  bankerThirdCard?: BaccaratSqueezeCard
  bets?: BaccaratSqueezeBets
  oddsMode?: OddsMode
}

export interface BaccaratSqueezeRoundResult {
  playerCards: BaccaratSqueezeCard[]
  bankerCards: BaccaratSqueezeCard[]
  remainingShoe: BaccaratSqueezeCard[]
  playerInitialScore: number
  bankerInitialScore: number
  playerScore: number
  bankerScore: number
  natural: boolean
  playerDrewThird: boolean
  bankerDrewThird: boolean
  playerPair: boolean
  bankerPair: boolean
  outcome: BaccaratSqueezeOutcome
  thirdCardReason: string
  betBreakdowns: BaccaratSqueezeBetBreakdown[]
  totalStaked: number
  totalReturn: number
  net: number
}

const SUITS: readonly BaccaratSqueezeSuit[] = ['spades', 'hearts', 'diamonds', 'clubs']
const RANKS: readonly BaccaratSqueezeRank[] = [
  'A',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  'J',
  'Q',
  'K',
]

export const BACCARAT_SQUEEZE_PAYOUTS: Readonly<
  Record<BaccaratSqueezeBetType, { totalReturnMult: number; oddsLabel: string; baseRtp: number }>
> = {
  Player: { totalReturnMult: 2, oddsLabel: '1 : 1', baseRtp: 0.9876 },
  Banker: { totalReturnMult: 1.95, oddsLabel: '0.95 : 1', baseRtp: 0.9894 },
  Tie: { totalReturnMult: 9, oddsLabel: '8 : 1', baseRtp: 0.8564 },
  'Player Pair': { totalReturnMult: 12, oddsLabel: '11 : 1', baseRtp: 0.8964 },
  'Banker Pair': { totalReturnMult: 12, oddsLabel: '11 : 1', baseRtp: 0.8964 },
}

const QUICK_CHIPS = [
  { label: '5', amount: 5 },
  { label: '25', amount: 25 },
  { label: '100', amount: 100 },
  { label: '500', amount: 500 },
  { label: '1K', amount: 1_000 },
] as const

const BET_ZONES: ReadonlyArray<{
  type: BaccaratSqueezeBetType
  shortLabel: string
  oddsLabel: string
  accentClass: string
  activeRing: string
}> = [
  {
    type: 'Player Pair',
    shortLabel: 'P PAIR',
    oddsLabel: '11 : 1',
    accentClass: 'border-sky-400/45 bg-sky-950/65 text-sky-200 hover:border-sky-300/75',
    activeRing: 'ring-2 ring-sky-300/80 shadow-[0_0_20px_rgba(56,189,248,0.28)]',
  },
  {
    type: 'Player',
    shortLabel: 'PLAYER',
    oddsLabel: '1 : 1',
    accentClass: 'border-sky-400/65 bg-gradient-to-b from-[#133b73]/85 to-[#0b2347]/90 text-sky-100 hover:border-sky-300',
    activeRing: 'ring-2 ring-sky-300 shadow-[0_0_24px_rgba(56,189,248,0.38)]',
  },
  {
    type: 'Tie',
    shortLabel: 'TIE',
    oddsLabel: '8 : 1',
    accentClass: 'border-emerald-400/60 bg-gradient-to-b from-[#0b523b]/85 to-[#063123]/90 text-emerald-100 hover:border-emerald-300',
    activeRing: 'ring-2 ring-emerald-300 shadow-[0_0_24px_rgba(16,185,129,0.38)]',
  },
  {
    type: 'Banker',
    shortLabel: 'BANKER',
    oddsLabel: '0.95 : 1',
    accentClass: 'border-rose-400/65 bg-gradient-to-b from-[#7a1630]/90 to-[#470b1b]/95 text-rose-100 hover:border-rose-300',
    activeRing: 'ring-2 ring-rose-300 shadow-[0_0_24px_rgba(244,63,94,0.38)]',
  },
  {
    type: 'Banker Pair',
    shortLabel: 'B PAIR',
    oddsLabel: '11 : 1',
    accentClass: 'border-rose-400/45 bg-rose-950/65 text-rose-200 hover:border-rose-300/75',
    activeRing: 'ring-2 ring-rose-300/80 shadow-[0_0_20px_rgba(244,63,94,0.28)]',
  },
]

export function baccaratCardValue(rank: BaccaratSqueezeRank): number {
  if (rank === 'A') return 1
  if (rank === '10' || rank === 'J' || rank === 'Q' || rank === 'K') return 0
  return Number(rank)
}

export function computeSqueezeScore(cards: readonly Pick<BaccaratSqueezeCard, 'value'>[]): number {
  return cards.reduce((sum, card) => sum + card.value, 0) % 10
}

/**
 * Creates a cryptographically shuffled Macau multi-deck Baccarat shoe via rng.ts.
 */
export function dealBaccaratSqueezeShoe(
  decks = 8,
  scope = 'baccarat-squeeze:shoe',
): BaccaratSqueezeCard[] {
  const safeDecks = Math.max(1, Math.min(12, Math.floor(decks)))
  const raw: BaccaratSqueezeCard[] = []
  for (let d = 0; d < safeDecks; d += 1) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        raw.push({
          rank,
          suit,
          value: baccaratCardValue(rank),
        })
      }
    }
  }
  return shuffle(scope, raw)
}

/**
 * Authentic Macau Banker 3rd-card drawing tableau.
 */
export function shouldBankerDrawThird(
  bankerInitialTotal: number,
  playerThirdValue: number | undefined,
): boolean {
  if (playerThirdValue === undefined) {
    return bankerInitialTotal <= 5
  }
  if (bankerInitialTotal <= 2) return true
  if (bankerInitialTotal === 3) return playerThirdValue !== 8
  if (bankerInitialTotal === 4) return playerThirdValue >= 2 && playerThirdValue <= 7
  if (bankerInitialTotal === 5) return playerThirdValue >= 4 && playerThirdValue <= 7
  if (bankerInitialTotal === 6) return playerThirdValue === 6 || playerThirdValue === 7
  return false
}

/**
 * Resolves a complete Macau Baccarat Squeeze round using full 3rd-card tableau rules
 * and settles all active betting spots (Player, Banker, Tie, Player Pair, Banker Pair).
 */
export function resolveBaccaratSqueezeRound(
  input: BaccaratSqueezeRoundInput = {},
): BaccaratSqueezeRoundResult {
  const deck = input.shoe ? [...input.shoe] : dealBaccaratSqueezeShoe(8)
  const drawNext = (): BaccaratSqueezeCard => {
    if (deck.length === 0) {
      deck.push(...dealBaccaratSqueezeShoe(8))
    }
    return deck.shift()!
  }

  // Authentic casino dealing order: P1, B1, P2, B2
  const p1 = input.playerInitial ? input.playerInitial[0] : drawNext()
  const b1 = input.bankerInitial ? input.bankerInitial[0] : drawNext()
  const p2 = input.playerInitial ? input.playerInitial[1] : drawNext()
  const b2 = input.bankerInitial ? input.bankerInitial[1] : drawNext()

  const playerCards: BaccaratSqueezeCard[] = [p1, p2]
  const bankerCards: BaccaratSqueezeCard[] = [b1, b2]

  const playerInitialScore = computeSqueezeScore(playerCards)
  const bankerInitialScore = computeSqueezeScore(bankerCards)
  const playerPair = p1.rank === p2.rank
  const bankerPair = b1.rank === b2.rank
  const natural = playerInitialScore >= 8 || bankerInitialScore >= 8

  let playerDrewThird = false
  let bankerDrewThird = false
  let thirdCardReason = natural
    ? `Natural ${Math.max(playerInitialScore, bankerInitialScore)} — Both hands stand`
    : 'Both hands stand on initial total'

  if (!natural) {
    let playerThirdVal: number | undefined
    if (playerInitialScore <= 5) {
      const p3 = input.playerThirdCard ?? drawNext()
      playerCards.push(p3)
      playerDrewThird = true
      playerThirdVal = p3.value
    }

    if (shouldBankerDrawThird(bankerInitialScore, playerThirdVal)) {
      const b3 = input.bankerThirdCard ?? drawNext()
      bankerCards.push(b3)
      bankerDrewThird = true
    }

    if (playerDrewThird && bankerDrewThird) {
      thirdCardReason = `Player drew on ${playerInitialScore} (${playerCards[2].rank}); Banker drew on ${bankerInitialScore}`
    } else if (playerDrewThird) {
      thirdCardReason = `Player drew 3rd card on ${playerInitialScore}; Banker stood on ${bankerInitialScore}`
    } else if (bankerDrewThird) {
      thirdCardReason = `Player stood on ${playerInitialScore}; Banker drew 3rd card on ${bankerInitialScore}`
    }
  }

  const playerScore = computeSqueezeScore(playerCards)
  const bankerScore = computeSqueezeScore(bankerCards)
  const outcome: BaccaratSqueezeOutcome =
    playerScore > bankerScore ? 'Player' : bankerScore > playerScore ? 'Banker' : 'Tie'

  const oddsMode = input.oddsMode ?? 'strict'
  const bets = input.bets ?? {}
  const betBreakdowns: BaccaratSqueezeBetBreakdown[] = []
  let totalStaked = 0
  let totalReturn = 0

  const betOrder: readonly BaccaratSqueezeBetType[] = [
    'Player',
    'Banker',
    'Tie',
    'Player Pair',
    'Banker Pair',
  ]

  for (const betType of betOrder) {
    const rawStake = Number(bets[betType] ?? 0)
    if (!Number.isFinite(rawStake) || rawStake <= 0) continue
    const stake = round2(rawStake)
    totalStaked = round2(totalStaked + stake)

    const spec = BACCARAT_SQUEEZE_PAYOUTS[betType]
    let status: 'win' | 'push' | 'lose' = 'lose'
    let multiplier = 0

    if (betType === 'Player') {
      if (outcome === 'Player') {
        status = 'win'
        multiplier = oddsPayoutMultiplier(spec.totalReturnMult, spec.baseRtp, oddsMode)
      } else if (outcome === 'Tie') {
        status = 'push'
        multiplier = 1
      }
    } else if (betType === 'Banker') {
      if (outcome === 'Banker') {
        status = 'win'
        multiplier = oddsPayoutMultiplier(spec.totalReturnMult, spec.baseRtp, oddsMode)
      } else if (outcome === 'Tie') {
        status = 'push'
        multiplier = 1
      }
    } else if (betType === 'Tie') {
      if (outcome === 'Tie') {
        status = 'win'
        multiplier = oddsPayoutMultiplier(spec.totalReturnMult, spec.baseRtp, oddsMode)
      }
    } else if (betType === 'Player Pair') {
      if (playerPair) {
        status = 'win'
        multiplier = oddsPayoutMultiplier(spec.totalReturnMult, spec.baseRtp, oddsMode)
      }
    } else if (betType === 'Banker Pair') {
      if (bankerPair) {
        status = 'win'
        multiplier = oddsPayoutMultiplier(spec.totalReturnMult, spec.baseRtp, oddsMode)
      }
    }

    const payout = round2(stake * multiplier)
    totalReturn = round2(totalReturn + payout)
    betBreakdowns.push({ type: betType, stake, status, payout, multiplier })
  }

  return {
    playerCards,
    bankerCards,
    remainingShoe: deck,
    playerInitialScore,
    bankerInitialScore,
    playerScore,
    bankerScore,
    natural,
    playerDrewThird,
    bankerDrewThird,
    playerPair,
    bankerPair,
    outcome,
    thirdCardReason,
    betBreakdowns,
    totalStaked,
    totalReturn,
    net: round2(totalReturn - totalStaked),
  }
}

/**
 * Builds Macau Bead Plate, Big Road, and Big Eye Boy derived roadmaps from coup history.
 */
export function buildBaccaratRoadmap(
  history: readonly BaccaratSqueezeCoup[],
  maxRows = 6,
): BaccaratRoadmapBundle {
  const rows = Math.max(4, Math.floor(maxRows))

  // 1. Bead Plate (chronological column-major)
  const beadPlate: BeadPlateCell[] = history.map((coup, index) => ({
    col: Math.floor(index / rows),
    row: index % rows,
    outcome: coup.outcome,
    playerPair: coup.playerPair,
    bankerPair: coup.bankerPair,
    natural: coup.natural,
    coup,
  }))

  // 2. Big Road (dragon-tail streaks, ties slash previous decision)
  const bigRoad: BigRoadSqueezeCell[] = []
  const occupiedBig = new Set<string>()
  let lastSide: 'Player' | 'Banker' | null = null
  let baseCol = -1
  let curCol = 0
  let curRow = 0

  for (const coup of history) {
    if (coup.outcome === 'Tie') {
      if (bigRoad.length > 0) {
        const lastIdx = bigRoad.length - 1
        bigRoad[lastIdx] = {
          ...bigRoad[lastIdx],
          ties: bigRoad[lastIdx].ties + 1,
        }
      }
      continue
    }

    if (lastSide === null) {
      baseCol = 0
      curCol = 0
      curRow = 0
    } else if (coup.outcome === lastSide) {
      const nextRow = curRow + 1
      if (nextRow < rows && !occupiedBig.has(`${curCol}:${nextRow}`)) {
        curRow = nextRow
      } else {
        curCol += 1
      }
    } else {
      baseCol += 1
      while (occupiedBig.has(`${baseCol}:0`)) baseCol += 1
      curCol = baseCol
      curRow = 0
    }

    lastSide = coup.outcome
    occupiedBig.add(`${curCol}:${curRow}`)
    bigRoad.push({
      col: curCol,
      row: curRow,
      outcome: coup.outcome,
      ties: 0,
      playerPair: coup.playerPair,
      bankerPair: coup.bankerPair,
      coup,
    })
  }

  // 3. Big Eye Boy derived symmetry road
  const streakLengths: number[] = []
  const entries: Array<{ streakIdx: number; depth: number }> = []
  let eyeSide: 'Player' | 'Banker' | null = null

  for (const coup of history) {
    if (coup.outcome === 'Tie') continue
    if (eyeSide === null || coup.outcome !== eyeSide) {
      streakLengths.push(1)
      entries.push({ streakIdx: streakLengths.length - 1, depth: 0 })
    } else {
      const idx = streakLengths.length - 1
      streakLengths[idx] += 1
      entries.push({ streakIdx: idx, depth: streakLengths[idx] - 1 })
    }
    eyeSide = coup.outcome
  }

  const tones: Array<'red' | 'blue'> = []
  for (const { streakIdx: c, depth: r } of entries) {
    // Big Eye Boy begins at column 1 row 1 (second entry of col 2) or column 2 row 0 (first entry of col 3)
    if (c < 1 || (c === 1 && r < 1)) continue
    if (r === 0) {
      if (c < 2) continue
      tones.push(streakLengths[c - 1] === streakLengths[c - 2] ? 'red' : 'blue')
    } else {
      const prevLen = streakLengths[c - 1] ?? 0
      const symmetric = prevLen > r || prevLen <= r - 1
      tones.push(symmetric ? 'red' : 'blue')
    }
  }

  const bigEyeBoy: BigEyeBoySqueezeCell[] = []
  const occupiedEye = new Set<string>()
  let lastTone: 'red' | 'blue' | null = null
  let eyeBaseCol = -1
  let eyeCol = 0
  let eyeRow = 0

  for (const tone of tones) {
    if (lastTone === null) {
      eyeBaseCol = 0
      eyeCol = 0
      eyeRow = 0
    } else if (tone === lastTone) {
      const nextRow = eyeRow + 1
      if (nextRow < rows && !occupiedEye.has(`${eyeCol}:${nextRow}`)) {
        eyeRow = nextRow
      } else {
        eyeCol += 1
      }
    } else {
      eyeBaseCol += 1
      while (occupiedEye.has(`${eyeBaseCol}:0`)) eyeBaseCol += 1
      eyeCol = eyeBaseCol
      eyeRow = 0
    }
    lastTone = tone
    occupiedEye.add(`${eyeCol}:${eyeRow}`)
    bigEyeBoy.push({ col: eyeCol, row: eyeRow, tone })
  }

  let player = 0
  let banker = 0
  let tie = 0
  let playerPair = 0
  let bankerPair = 0
  let naturals = 0
  for (const coup of history) {
    if (coup.outcome === 'Player') player += 1
    else if (coup.outcome === 'Banker') banker += 1
    else tie += 1
    if (coup.playerPair) playerPair += 1
    if (coup.bankerPair) bankerPair += 1
    if (coup.natural) naturals += 1
  }

  return {
    beadPlate,
    bigRoad,
    bigEyeBoy,
    counts: { player, banker, tie, playerPair, bankerPair, naturals },
  }
}

// ---------------------------------------------------------------------------
// High-DPI Interactive Corner-Peel / Squeeze Card Canvas
// ---------------------------------------------------------------------------

type PeelCorner = 'tl' | 'tr' | 'bl' | 'br'

const SUIT_GLYPHS: Record<BaccaratSqueezeSuit, string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
}

const SUIT_HEX: Record<BaccaratSqueezeSuit, string> = {
  spades: '#0f172a',
  clubs: '#0f172a',
  hearts: '#be123c',
  diamonds: '#be123c',
}

const PIP_LAYOUTS: Record<string, ReadonlyArray<[number, number, boolean?]>> = {
  A: [[0.5, 0.5]],
  '2': [
    [0.5, 0.25],
    [0.5, 0.75, true],
  ],
  '3': [
    [0.5, 0.23],
    [0.5, 0.5],
    [0.5, 0.77, true],
  ],
  '4': [
    [0.34, 0.25],
    [0.66, 0.25],
    [0.34, 0.75, true],
    [0.66, 0.75, true],
  ],
  '5': [
    [0.34, 0.25],
    [0.66, 0.25],
    [0.5, 0.5],
    [0.34, 0.75, true],
    [0.66, 0.75, true],
  ],
  '6': [
    [0.34, 0.24],
    [0.66, 0.24],
    [0.34, 0.5],
    [0.66, 0.5],
    [0.34, 0.76, true],
    [0.66, 0.76, true],
  ],
  '7': [
    [0.34, 0.23],
    [0.66, 0.23],
    [0.5, 0.36],
    [0.34, 0.5],
    [0.66, 0.5],
    [0.34, 0.77, true],
    [0.66, 0.77, true],
  ],
  '8': [
    [0.34, 0.23],
    [0.66, 0.23],
    [0.5, 0.36],
    [0.34, 0.5],
    [0.66, 0.5],
    [0.5, 0.64, true],
    [0.34, 0.77, true],
    [0.66, 0.77, true],
  ],
  '9': [
    [0.34, 0.21],
    [0.66, 0.21],
    [0.34, 0.4],
    [0.66, 0.4],
    [0.5, 0.5],
    [0.34, 0.6, true],
    [0.66, 0.6, true],
    [0.34, 0.79, true],
    [0.66, 0.79, true],
  ],
  '10': [
    [0.34, 0.21],
    [0.66, 0.21],
    [0.5, 0.31],
    [0.34, 0.41],
    [0.66, 0.41],
    [0.34, 0.59, true],
    [0.66, 0.59, true],
    [0.5, 0.69, true],
    [0.34, 0.79, true],
    [0.66, 0.79, true],
  ],
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
}

function paintCardBack(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  side: 'player' | 'banker',
  showHint: boolean,
) {
  const grad = ctx.createLinearGradient(0, 0, w, h)
  if (side === 'player') {
    grad.addColorStop(0, '#102b5e')
    grad.addColorStop(0.5, '#0b1e44')
    grad.addColorStop(1, '#07132c')
  } else {
    grad.addColorStop(0, '#621027')
    grad.addColorStop(0.5, '#420919')
    grad.addColorStop(1, '#26050e')
  }
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, w, h)

  // Gold filigree diamond lattice
  ctx.strokeStyle = 'rgba(245, 207, 107, 0.24)'
  ctx.lineWidth = 0.85
  const step = 12
  ctx.beginPath()
  for (let x = -h; x < w + h; x += step) {
    ctx.moveTo(x, 0)
    ctx.lineTo(x + h, h)
    ctx.moveTo(x + h, 0)
    ctx.lineTo(x, h)
  }
  ctx.stroke()

  // Double gold VIP border
  ctx.strokeStyle = 'rgba(245, 207, 107, 0.78)'
  ctx.lineWidth = 1.6
  drawRoundedRectPath(ctx, 5, 5, w - 10, h - 10, 7)
  ctx.stroke()

  ctx.strokeStyle = 'rgba(254, 240, 138, 0.38)'
  ctx.lineWidth = 0.9
  drawRoundedRectPath(ctx, 9, 9, w - 18, h - 18, 5)
  ctx.stroke()

  // Center crest diamond
  const cx = w / 2
  const cy = h / 2
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(cx, cy - 22)
  ctx.lineTo(cx + 16, cy)
  ctx.lineTo(cx, cy + 22)
  ctx.lineTo(cx - 16, cy)
  ctx.closePath()
  ctx.fillStyle = 'rgba(8, 12, 22, 0.65)'
  ctx.fill()
  ctx.strokeStyle = '#f5cf6b'
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = '#fde68a'
  ctx.font = '800 11px system-ui, -apple-system, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('VIP', cx, cy)
  ctx.restore()

  if (showHint) {
    // Corner curl cue highlight on bottom-right corner
    ctx.save()
    const pulseGrad = ctx.createRadialGradient(w - 6, h - 6, 1, w - 6, h - 6, 26)
    pulseGrad.addColorStop(0, 'rgba(253, 224, 71, 0.62)')
    pulseGrad.addColorStop(1, 'rgba(253, 224, 71, 0)')
    ctx.fillStyle = pulseGrad
    ctx.fillRect(w - 34, h - 34, 34, 34)

    ctx.fillStyle = 'rgba(254, 243, 199, 0.92)'
    ctx.font = '800 8.5px system-ui, -apple-system, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('PEEL CORNER', cx, h - 18)
    ctx.restore()
  }
}

function paintCardFace(ctx: CanvasRenderingContext2D, w: number, h: number, card: BaccaratSqueezeCard) {
  const faceGrad = ctx.createLinearGradient(0, 0, w, h)
  faceGrad.addColorStop(0, '#ffffff')
  faceGrad.addColorStop(0.55, '#fdfaf3')
  faceGrad.addColorStop(1, '#ede5d5')
  ctx.fillStyle = faceGrad
  ctx.fillRect(0, 0, w, h)

  // Inner ivory frame
  ctx.strokeStyle = 'rgba(214, 196, 154, 0.6)'
  ctx.lineWidth = 1
  drawRoundedRectPath(ctx, 4.5, 4.5, w - 9, h - 9, 7)
  ctx.stroke()

  const color = SUIT_HEX[card.suit]
  const glyph = SUIT_GLYPHS[card.suit]
  ctx.fillStyle = color

  // Top-left corner index
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.font = '900 16px system-ui, -apple-system, sans-serif'
  ctx.fillText(card.rank, 15, 8)
  ctx.font = '700 14px system-ui, -apple-system, sans-serif'
  ctx.fillText(glyph, 15, 24)

  // Bottom-right inverted corner index
  ctx.save()
  ctx.translate(w - 15, h - 8)
  ctx.rotate(Math.PI)
  ctx.font = '900 16px system-ui, -apple-system, sans-serif'
  ctx.fillText(card.rank, 0, 0)
  ctx.font = '700 14px system-ui, -apple-system, sans-serif'
  ctx.fillText(glyph, 0, 16)
  ctx.restore()

  // Center pips or court portrait medallion
  const layout = PIP_LAYOUTS[card.rank]
  if (layout) {
    const isAce = card.rank === 'A'
    ctx.font = isAce
      ? '700 38px system-ui, -apple-system, sans-serif'
      : '700 18px system-ui, -apple-system, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const [nx, ny, inverted] of layout) {
      ctx.save()
      ctx.translate(w * nx, h * ny)
      if (inverted) ctx.rotate(Math.PI)
      ctx.fillText(glyph, 0, 0)
      ctx.restore()
    }
  } else {
    // Court card (J / Q / K) framed emblem
    ctx.save()
    drawRoundedRectPath(ctx, 22, 26, w - 44, h - 52, 6)
    ctx.fillStyle = card.suit === 'hearts' || card.suit === 'diamonds'
      ? 'rgba(190, 18, 60, 0.08)'
      : 'rgba(15, 23, 42, 0.08)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(202, 164, 78, 0.72)'
    ctx.lineWidth = 1.2
    ctx.stroke()

    ctx.fillStyle = color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '900 24px system-ui, -apple-system, sans-serif'
    ctx.fillText(card.rank, w / 2, h / 2 - 10)
    ctx.font = '700 22px system-ui, -apple-system, sans-serif'
    ctx.fillText(glyph, w / 2, h / 2 + 14)
    ctx.restore()
  }
}

function getCornerCoords(corner: PeelCorner, w: number, h: number): { x: number; y: number } {
  switch (corner) {
    case 'tl':
      return { x: 0, y: 0 }
    case 'tr':
      return { x: w, y: 0 }
    case 'bl':
      return { x: 0, y: h }
    case 'br':
      return { x: w, y: h }
  }
}

function reflectPointAcrossLine(
  px: number,
  py: number,
  lx: number,
  ly: number,
  nx: number,
  ny: number,
): { x: number; y: number } {
  const dist = (px - lx) * nx + (py - ly) * ny
  return {
    x: px - 2 * dist * nx,
    y: py - 2 * dist * ny,
  }
}

interface SqueezeCardCanvasProps {
  card: BaccaratSqueezeCard
  side: 'player' | 'banker'
  revealed: boolean
  highlighted?: boolean
  rotated?: boolean
  cardLabel: string
  onReveal: () => void
  onPeelProgress?: (progress: number) => void
}

function SqueezeCardCanvas({
  card,
  side,
  revealed,
  highlighted = false,
  rotated = false,
  cardLabel,
  onReveal,
  onPeelProgress,
}: SqueezeCardCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [peel, setPeel] = useState(0)
  const [corner, setCorner] = useState<PeelCorner>('br')
  const [dragging, setDragging] = useState(false)
  const dragMetaRef = useRef<{
    pointerId: number
    corner: PeelCorner
    startX: number
    startY: number
    moved: boolean
    lastTickStep: number
  } | null>(null)
  const animRafRef = useRef<number | null>(null)

  const CARD_W = 104
  const CARD_H = 148

  useEffect(() => {
    if (revealed) {
      setPeel(0)
      setDragging(false)
    }
  }, [revealed, card.rank, card.suit])

  useEffect(() => {
    return () => {
      if (animRafRef.current !== null) cancelAnimationFrame(animRafRef.current)
    }
  }, [])

  // Paint the high-DPI curled-corner card peel whenever peel/corner changes
  useEffect(() => {
    if (revealed) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(2.5, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)
    canvas.width = Math.round(CARD_W * dpr)
    canvas.height = Math.round(CARD_H * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, CARD_W, CARD_H)

    // Clip whole card silhouette
    ctx.save()
    drawRoundedRectPath(ctx, 0.5, 0.5, CARD_W - 1, CARD_H - 1, 11)
    ctx.clip()

    if (peel <= 0.01) {
      paintCardBack(ctx, CARD_W, CARD_H, side, true)
      ctx.restore()
      return
    }

    // Geometry of the diagonal corner fold
    const origin = getCornerCoords(corner, CARD_W, CARD_H)
    const opp = getCornerCoords(
      corner === 'tl' ? 'br' : corner === 'tr' ? 'bl' : corner === 'bl' ? 'tr' : 'tl',
      CARD_W,
      CARD_H,
    )
    const dx = opp.x - origin.x
    const dy = opp.y - origin.y
    const diagLen = Math.hypot(dx, dy)
    // Unit normal pointing from grabbed corner inward toward center
    const nx = dx / diagLen
    const ny = dy / diagLen

    // Fold axis point along diagonal
    const foldDist = Math.min(diagLen * 0.92, Math.max(12, peel * diagLen * 0.86))
    const fx = origin.x + nx * foldDist
    const fy = origin.y + ny * foldDist
    // Tangent along fold line
    const tx = -ny
    const ty = nx

    // 1. Paint full card back first (unpeeled region)
    paintCardBack(ctx, CARD_W, CARD_H, side, false)

    // 2. Clip to peeled corner half-plane and paint revealed ivory card front!
    ctx.save()
    ctx.beginPath()
    const BIG = 320
    ctx.moveTo(fx - tx * BIG, fy - ty * BIG)
    ctx.lineTo(fx + tx * BIG, fy + ty * BIG)
    ctx.lineTo(fx + tx * BIG - nx * BIG, fy + ty * BIG - ny * BIG)
    ctx.lineTo(fx - tx * BIG - nx * BIG, fy - ty * BIG - ny * BIG)
    ctx.closePath()
    ctx.clip()
    paintCardFace(ctx, CARD_W, CARD_H, card)

    // Cast soft crease shadow onto revealed face near fold line
    const shadowGrad = ctx.createLinearGradient(
      fx,
      fy,
      fx - nx * 24,
      fy - ny * 24,
    )
    shadowGrad.addColorStop(0, 'rgba(0, 0, 0, 0.42)')
    shadowGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.12)')
    shadowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = shadowGrad
    ctx.fillRect(0, 0, CARD_W, CARD_H)
    ctx.restore()

    // 3. Draw the curled/folded corner flap reflected across the fold line
    const tipReflected = reflectPointAcrossLine(origin.x, origin.y, fx, fy, nx, ny)
    // Intersections of fold line with the two edges meeting at `origin`
    const edgeX = origin.x === 0 ? fx + (origin.y - fy) * (tx / (ty || 0.0001)) : fx + (origin.y - fy) * (tx / (ty || 0.0001))
    const edgeY = origin.y === 0 ? fy + (origin.x - fx) * (ty / (tx || 0.0001)) : fy + (origin.x - fx) * (ty / (tx || 0.0001))
    const pEdge1 = { x: Math.max(0, Math.min(CARD_W, edgeX)), y: origin.y }
    const pEdge2 = { x: origin.x, y: Math.max(0, Math.min(CARD_H, edgeY)) }

    ctx.save()
    ctx.beginPath()
    ctx.moveTo(tipReflected.x, tipReflected.y)
    ctx.lineTo(pEdge1.x, pEdge1.y)
    ctx.lineTo(pEdge2.x, pEdge2.y)
    ctx.closePath()

    // Drop shadow under curled flap
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'
    ctx.shadowBlur = 12
    ctx.shadowOffsetX = nx * 4
    ctx.shadowOffsetY = ny * 4

    // Metallic curved paper sheen on the back of the curled flap
    const curlGrad = ctx.createLinearGradient(
      fx,
      fy,
      tipReflected.x,
      tipReflected.y,
    )
    if (side === 'player') {
      curlGrad.addColorStop(0, '#1e4b8f')
      curlGrad.addColorStop(0.28, '#3b82f6')
      curlGrad.addColorStop(0.55, '#133163')
      curlGrad.addColorStop(1, '#0b1e44')
    } else {
      curlGrad.addColorStop(0, '#991b3f')
      curlGrad.addColorStop(0.28, '#f43f5e')
      curlGrad.addColorStop(0.55, '#5b0e24')
      curlGrad.addColorStop(1, '#310713')
    }
    ctx.fillStyle = curlGrad
    ctx.fill()

    // Gold curled edge rim
    ctx.shadowColor = 'transparent'
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)'
    ctx.lineWidth = 1.4
    ctx.stroke()

    // Specular paper bend highlight right along the crease
    ctx.beginPath()
    ctx.moveTo(pEdge1.x, pEdge1.y)
    ctx.lineTo(pEdge2.x, pEdge2.y)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.restore()

    // Outer card border stroke
    ctx.restore()
    ctx.strokeStyle = 'rgba(245, 207, 107, 0.82)'
    ctx.lineWidth = 1.4
    drawRoundedRectPath(ctx, 0.7, 0.7, CARD_W - 1.4, CARD_H - 1.4, 11)
    ctx.stroke()
  }, [card, corner, peel, revealed, side])

  const animatePeelTo = useCallback(
    (target: number, completeReveal: boolean) => {
      if (animRafRef.current !== null) cancelAnimationFrame(animRafRef.current)
      const start = peel
      const startTime = performance.now()
      const duration = completeReveal ? 240 : 210

      const step = (now: number) => {
        const t = Math.min(1, (now - startTime) / duration)
        const eased = 1 - (1 - t) * (1 - t) * (1 - t)
        const nextVal = start + (target - start) * eased
        setPeel(nextVal)
        if (t < 1) {
          animRafRef.current = requestAnimationFrame(step)
        } else {
          animRafRef.current = null
          if (completeReveal) {
            playSound('flip')
            playSound('cardPeel')
            triggerHaptic('reelStop')
            onReveal()
          }
        }
      }
      animRafRef.current = requestAnimationFrame(step)
    },
    [onReveal, peel],
  )

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (revealed) return
    if (animRafRef.current !== null) {
      cancelAnimationFrame(animRafRef.current)
      animRafRef.current = null
    }
    const rect = e.currentTarget.getBoundingClientRect()
    const lx = e.clientX - rect.left
    const ly = e.clientY - rect.top

    // Determine nearest corner so user can peel from ANY of the 4 corners!
    const pickedCorner: PeelCorner =
      lx < rect.width / 2
        ? ly < rect.height / 2
          ? 'tl'
          : 'bl'
        : ly < rect.height / 2
          ? 'tr'
          : 'br'

    setCorner(pickedCorner)
    setDragging(true)
    setPeel(0.09)
    dragMetaRef.current = {
      pointerId: e.pointerId,
      corner: pickedCorner,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      lastTickStep: 0,
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Safe fallback in environments without pointer capture
    }
    triggerHaptic('tap')
    playSound('card', { volumeScale: 0.45 })
    playSound('cardPeel', { volumeScale: 0.55 })
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const meta = dragMetaRef.current
    if (!meta || revealed) return
    const rect = e.currentTarget.getBoundingClientRect()
    const dx = e.clientX - meta.startX
    const dy = e.clientY - meta.startY
    if (Math.hypot(dx, dy) > 6) meta.moved = true

    const origin = getCornerCoords(meta.corner, rect.width, rect.height)
    const opp = getCornerCoords(
      meta.corner === 'tl' ? 'br' : meta.corner === 'tr' ? 'bl' : meta.corner === 'bl' ? 'tr' : 'tl',
      rect.width,
      rect.height,
    )
    const vx = opp.x - origin.x
    const vy = opp.y - origin.y
    const diagLen = Math.max(1, Math.hypot(vx, vy))

    // Project current drag displacement onto the inward corner diagonal
    const proj = (dx * vx + dy * vy) / (diagLen * diagLen)
    const nextPeel = Math.max(0.06, Math.min(1, 0.08 + proj * 1.48))
    setPeel(nextPeel)
    onPeelProgress?.(nextPeel)

    // Rising tension audio + haptic ticks across squeeze milestones
    const step = Math.floor(nextPeel * 5)
    if (step > meta.lastTickStep && step <= 4) {
      meta.lastTickStep = step
      triggerHaptic('tap')
      playSound('tensionPulse', {
        rate: 0.92 + step * 0.14,
        volumeScale: 0.34,
      })
    }

    // Auto-complete reveal if dragged past 88%
    if (nextPeel >= 0.88) {
      dragMetaRef.current = null
      setDragging(false)
      playSound('flip')
      playSound('cardPeel')
      triggerHaptic('reelStop')
      onReveal()
    }
  }

  const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const meta = dragMetaRef.current
    if (!meta || revealed) return
    dragMetaRef.current = null
    setDragging(false)
    try {
      e.currentTarget.releasePointerCapture(meta.pointerId)
    } catch {
      // Safe fallback
    }

    // Quick tap without dragging OR drag past 52% snaps open smoothly;
    // partial peek (<52%) springs gently back so you can tease again!
    if (!meta.moved || peel >= 0.52) {
      animatePeelTo(1, true)
    } else {
      animatePeelTo(0, false)
    }
  }

  if (revealed) {
    return (
      <div
        className={`transition-transform duration-300 ${rotated ? 'rotate-90 mx-3' : ''}`}
      >
        <CardDeckView
          rank={card.rank}
          suit={card.suit}
          faceUp
          highlighted={highlighted}
          peelReveal
          size="md"
        />
      </div>
    )
  }

  return (
    <div
      className={`relative shrink-0 transition-transform duration-200 ${
        rotated ? 'rotate-90 mx-3' : ''
      } ${dragging ? 'scale-[1.04] z-20' : 'hover:scale-[1.02]'}`}
    >
      <canvas
        ref={canvasRef}
        role="button"
        tabIndex={0}
        aria-label={`${cardLabel} — Drag any corner to squeeze or activate to reveal`}
        data-squeeze-card={cardLabel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            animatePeelTo(1, true)
          }
        }}
        style={{ width: CARD_W, height: CARD_H, touchAction: 'none' }}
        className="block cursor-grab rounded-[11px] shadow-[0_16px_32px_rgba(0,0,0,0.62)] active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fde68a]"
      />
      {peel > 0.14 && (
        <span className="pointer-events-none absolute -top-2.5 left-1/2 -translate-x-1/2 rounded-full border border-amber-300/70 bg-black/85 px-2 py-0.5 font-mono text-[9px] font-black text-amber-200 shadow">
          {Math.round(peel * 100)}%
        </span>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main Component: VIP Baccarat Squeeze
// ---------------------------------------------------------------------------

type SqueezePhase = 'betting' | 'squeezing-initial' | 'squeezing-third' | 'settled'

export function BaccaratSqueezeGame() {
  const balance = useWalletStore((s) => s.balance)
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const [shoe, setShoe] = useState<BaccaratSqueezeCard[]>(() => dealBaccaratSqueezeShoe(8))
  const shoeRef = useRef<BaccaratSqueezeCard[]>(shoe)

  const [selectedChip, setSelectedChip] = useState<number>(25)
  const [stagedBets, setStagedBets] = useState<BaccaratSqueezeBets>({ Banker: 25 })
  const [lastBets, setLastBets] = useState<BaccaratSqueezeBets>({ Banker: 25 })

  const [phase, setPhase] = useState<SqueezePhase>('betting')
  const [activeRound, setActiveRound] = useState<BaccaratSqueezeRoundResult | null>(null)
  const [revealedPlayer, setRevealedPlayer] = useState<boolean[]>([])
  const [revealedBanker, setRevealedBanker] = useState<boolean[]>([])

  const [coups, setCoups] = useState<BaccaratSqueezeCoup[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [calloutBanner, setCalloutBanner] = useState<{
    headline: string
    subline: string
    tone: 'player' | 'banker' | 'tie'
  } | null>(null)

  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string | null>(
    'Macau VIP Salon open. Place chips and drag card corners to squeeze!',
  )
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const coupSeqRef = useRef(0)
  const receiptRef = useRef<FairnessReceipt | null>(null)
  const settledRoundRef = useRef(false)
  const timersRef = useRef<number[]>([])

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id)
    timersRef.current = []
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  const stagedTotal = useMemo(
    () =>
      round2(
        Object.values(stagedBets).reduce((sum, val) => sum + (Number(val) > 0 ? Number(val) : 0), 0),
      ),
    [stagedBets],
  )

  const roadmap = useMemo(() => buildBaccaratRoadmap(coups, 6), [coups])

  const inSqueeze = phase === 'squeezing-initial' || phase === 'squeezing-third'

  const visiblePlayerScore = useMemo(() => {
    if (!activeRound) return null
    const shown = activeRound.playerCards.filter((_, idx) => revealedPlayer[idx])
    return shown.length > 0 ? computeSqueezeScore(shown) : null
  }, [activeRound, revealedPlayer])

  const visibleBankerScore = useMemo(() => {
    if (!activeRound) return null
    const shown = activeRound.bankerCards.filter((_, idx) => revealedBanker[idx])
    return shown.length > 0 ? computeSqueezeScore(shown) : null
  }, [activeRound, revealedBanker])

  const addChipToSpot = useCallback(
    (spot: BaccaratSqueezeBetType) => {
      if (inSqueeze) return
      const liveBal = walletStore.getState().balance
      const currentTotal = Object.values(stagedBets).reduce(
        (sum, v) => sum + (Number(v) > 0 ? Number(v) : 0),
        0,
      )
      const room = round2(Math.max(0, liveBal - currentTotal))
      if (room < 1) {
        playSound('lose')
        setHostCallout('Insufficient GC balance for more chips.')
        return
      }
      const addAmt = round2(Math.min(selectedChip, room))
      triggerHaptic('tap')
      playSound('chip')
      setStagedBets((prev) => ({
        ...prev,
        [spot]: round2((prev[spot] ?? 0) + addAmt),
      }))
      setCalloutBanner(null)
    },
    [inSqueeze, selectedChip, stagedBets],
  )

  const handleClearBets = useCallback(() => {
    if (inSqueeze) return
    playSound('click')
    setStagedBets({})
    setCalloutBanner(null)
  }, [inSqueeze])

  const handleRebet = useCallback(() => {
    if (inSqueeze) return
    const wanted = Object.values(lastBets).reduce((s, v) => s + (Number(v) > 0 ? Number(v) : 0), 0)
    if (wanted < 1) return
    const liveBal = walletStore.getState().balance
    if (liveBal < 1) {
      playSound('lose')
      return
    }
    const scale = wanted <= liveBal ? 1 : liveBal / wanted
    const scaled: BaccaratSqueezeBets = {}
    for (const [k, v] of Object.entries(lastBets)) {
      if (v && v > 0) {
        scaled[k as BaccaratSqueezeBetType] = round2(Math.max(1, v * scale))
      }
    }
    playSound('chip')
    setStagedBets(scaled)
    setCalloutBanner(null)
  }, [inSqueeze, lastBets])

  const finalizeRound = useCallback(
    (round: BaccaratSqueezeRoundResult) => {
      if (settledRoundRef.current) return
      settledRoundRef.current = true
      setPhase('settled')

      if (round.totalReturn > 0) {
        creditReturn(round.totalReturn, GAME_SLUG, {
          outcome: round.outcome,
          playerScore: round.playerScore,
          bankerScore: round.bankerScore,
          natural: round.natural,
          multiplier: round.totalStaked > 0 ? round2(round.totalReturn / round.totalStaked) : 0,
        })
      }

      coupSeqRef.current += 1
      const cNum = coupSeqRef.current
      const receipt = receiptRef.current

      const newCoup: BaccaratSqueezeCoup = {
        id: `bsq-${cNum}-${receipt?.nonce ?? Date.now()}`,
        coupNumber: cNum,
        outcome: round.outcome,
        playerScore: round.playerScore,
        bankerScore: round.bankerScore,
        playerPair: round.playerPair,
        bankerPair: round.bankerPair,
        natural: round.natural,
        playerDrewThird: round.playerDrewThird,
        bankerDrewThird: round.bankerDrewThird,
      }
      setCoups((prev) => [...prev, newCoup].slice(-72))

      const mult = round.totalStaked > 0 ? round2(round.totalReturn / round.totalStaked) : 0
      setResults((prev) =>
        [
          {
            id: `bsq-res-${cNum}`,
            game: GAME_SLUG,
            stake: round.totalStaked,
            payout: round.totalReturn,
            net: round.net,
            multiplier: mult,
            won: round.net > 0,
            nonce: receipt?.nonce,
            roll: receipt?.roll,
            fairness: receipt ?? undefined,
            createdAt: Date.now(),
            meta: {
              outcome: round.outcome,
              playerScore: round.playerScore,
              bankerScore: round.bankerScore,
              natural: round.natural,
            },
          },
          ...prev,
        ].slice(0, 40),
      )

      const tone =
        round.outcome === 'Player' ? 'player' : round.outcome === 'Banker' ? 'banker' : 'tie'
      const headline = round.natural
        ? `NATURAL ${Math.max(round.playerScore, round.bankerScore)} · ${round.outcome.toUpperCase()} WINS!`
        : round.outcome === 'Tie'
          ? `TIE ${round.playerScore} – ${round.bankerScore}!`
          : `${round.outcome.toUpperCase()} WINS ${round.playerScore} – ${round.bankerScore}`

      const subline =
        round.net > 0
          ? `+${formatCredits(round.net)} GC net (${formatCredits(round.totalReturn)} GC returned)`
          : round.net === 0
            ? `Main bet pushed — ${formatCredits(round.totalReturn)} GC returned`
            : round.thirdCardReason

      setCalloutBanner({ headline, subline, tone })

      const bigThresholdMult = getBigWinThreshold(GAME_SLUG)
      if (round.net > 0) {
        if (mult >= bigThresholdMult || mult >= 8) {
          playSound('bigwin')
          playSound('crowdCheer', { volumeScale: 0.9 })
          triggerHaptic('bigWin')
          setHostMood('bigwin')
          setHostCallout(`MACAU SENSATION! +${formatCompactGc(round.net)} GC!`)
          setCutIn({
            id: `bsq-cut-${cNum}`,
            title: round.natural ? 'NATURAL NINE!' : `${round.outcome.toUpperCase()} VICTORY!`,
            subtitle: `${round.playerScore} vs ${round.bankerScore} · +${formatCompactGc(round.net)} GC`,
            badge: 'VIP SQUEEZE',
            mascotSrc: '/assets/games/hosts/host-baccarat-win.webp?v=2120',
            accentHex: '#fde68a',
            secondaryHex: '#f43f5e',
          })
          setBigWin({
            amount: round.totalReturn,
            multiplier: mult,
            hitContext: headline,
            hitSubdetail: round.thirdCardReason,
          })
        } else {
          playSound('win')
          if (round.natural) {
            playSound('crowdCheer', { volumeScale: 0.78 })
          }
          triggerHaptic('win')
          setHostMood('win')
          setHostCallout(
            round.natural
              ? `Natural ${Math.max(round.playerScore, round.bankerScore)}! Smooth peel.`
              : `Clean ${round.outcome} coup! +${formatCompactGc(round.net)} GC.`,
          )
        }
      } else if (round.net === 0) {
        playSound('chip')
        setHostMood('idle')
        setHostCallout('Tie push — main stake returned safely.')
      } else {
        playSound('lose')
        setHostMood('bust')
        setHostCallout(`${round.outcome} took ${round.playerScore}–${round.bankerScore}. Next coup awaits.`)
      }
    },
    [creditReturn],
  )

  // Advance phase automatically once cards in current phase are all revealed
  useEffect(() => {
    if (!activeRound) return
    if (phase === 'squeezing-initial') {
      const initialDone =
        revealedPlayer[0] && revealedPlayer[1] && revealedBanker[0] && revealedBanker[1]
      if (!initialDone) return

      const hasThird = activeRound.playerDrewThird || activeRound.bankerDrewThird
      if (hasThird) {
        setPhase('squeezing-third')
        setHostMood('tension')
        setHostCallout(`3rd card drawn! ${activeRound.thirdCardReason}`)
        playSound('deal')
      } else {
        finalizeRound(activeRound)
      }
    } else if (phase === 'squeezing-third') {
      const pDone = activeRound.playerCards.every((_, idx) => revealedPlayer[idx])
      const bDone = activeRound.bankerCards.every((_, idx) => revealedBanker[idx])
      if (pDone && bDone) {
        finalizeRound(activeRound)
      }
    }
  }, [activeRound, finalizeRound, phase, revealedBanker, revealedPlayer])

  const handleDeal = useCallback(() => {
    if (inSqueeze) return
    if (stagedTotal < 1) {
      playSound('lose')
      setHostCallout('Place at least 1 GC on Player, Banker, Tie, or a Pair spot.')
      return
    }
    const liveBal = walletStore.getState().balance
    if (stagedTotal > liveBal) {
      playSound('lose')
      setHostCallout('Insufficient GC balance for staged chips.')
      return
    }

    const receipt = nextRoll(GAME_SLUG)
    receiptRef.current = receipt
    const ok = placeStake(stagedTotal, GAME_SLUG)
    if (!ok) return

    clearTimers()
    settledRoundRef.current = false
    setLastBets({ ...stagedBets })
    setCalloutBanner(null)
    setBigWin(null)

    let currentShoe = shoeRef.current
    if (currentShoe.length < 24) {
      currentShoe = dealBaccaratSqueezeShoe(8, `baccarat-squeeze:reshuffle:${receipt.nonce}`)
    }

    const resolved = resolveBaccaratSqueezeRound({
      shoe: currentShoe,
      bets: stagedBets,
      oddsMode,
    })

    shoeRef.current = resolved.remainingShoe
    setShoe(resolved.remainingShoe)
    setActiveRound(resolved)

    playSound('deal')
    triggerHaptic('spinKick')

    if (storeTurbo) {
      // Turbo mode immediately flips all cards smoothly
      setRevealedPlayer(resolved.playerCards.map(() => true))
      setRevealedBanker(resolved.bankerCards.map(() => true))
      setPhase('squeezing-initial')
      setHostMood('deal')
      setHostCallout('Turbo reveal engaged!')
    } else {
      setRevealedPlayer(resolved.playerCards.map(() => false))
      setRevealedBanker(resolved.bankerCards.map(() => false))
      setPhase('squeezing-initial')
      setHostMood('tension')
      setHostCallout('Drag any card corner to peel, or tap Quick Reveal!')
    }
  }, [clearTimers, inSqueeze, oddsMode, placeStake, stagedBets, stagedTotal, storeTurbo])

  const handleQuickReveal = useCallback(() => {
    if (!activeRound || !inSqueeze) return
    clearTimers()
    triggerHaptic('slamStop')
    playSound('flip')
    playSound('cardPeel')
    setRevealedPlayer(activeRound.playerCards.map(() => true))
    setRevealedBanker(activeRound.bankerCards.map(() => true))
  }, [activeRound, clearTimers, inSqueeze])

  const revealSingleCard = useCallback((side: 'player' | 'banker', index: number) => {
    if (side === 'player') {
      setRevealedPlayer((prev) => prev.map((v, i) => (i === index ? true : v)))
    } else {
      setRevealedBanker((prev) => prev.map((v, i) => (i === index ? true : v)))
    }
  }, [])

  useGameSpacebar(() => {
    if (inSqueeze) handleQuickReveal()
    else handleDeal()
  }, true)

  const shoeRemainingPct = Math.round((shoe.length / 416) * 100)

  // Compute grid columns for Bead Plate, Big Road, and Big Eye Boy
  const beadCols = Math.max(12, Math.ceil(roadmap.beadPlate.length / 6))
  const bigRoadCols = Math.max(
    14,
    roadmap.bigRoad.reduce((m, c) => Math.max(m, c.col + 1), 0),
  )
  const eyeCols = Math.max(
    14,
    roadmap.bigEyeBoy.reduce((m, c) => Math.max(m, c.col + 1), 0),
  )

  return (
    <GameWorkspace
      game={GAME_SLUG}
      results={results}
      hideBetDock
      activeRound={inSqueeze}
      hotkeyEnabled={false}
    >
      <div className="flex flex-col gap-3 overflow-x-clip">
        {/* TOP VIP SALON BAR + HANA HOST */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e5c158]/30 bg-gradient-to-r from-[#2c0814]/95 via-[#18050b]/95 to-[#240711]/95 px-3 py-2 shadow-[0_12px_30px_rgba(0,0,0,0.45)]">
          <div className="min-w-0 flex-1">
            <Live2DTableHost
              hostId="baccarat"
              mood={hostMood}
              callout={hostCallout}
              compact
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 rounded-xl border border-[#e5c158]/30 bg-black/45 px-2.5 py-1.5">
              <Crown className="h-3.5 w-3.5 text-[#fde68a]" />
              <span className="font-black tracking-wide text-[#fde68a]">VIP SQUEEZE</span>
              <span className="text-slate-400">·</span>
              <span className="font-mono font-bold text-emerald-300">
                {effectiveRtpPct.toFixed(2)}% RTP
              </span>
            </div>
            <div className="hidden items-center gap-1.5 rounded-xl border border-white/10 bg-black/40 px-2.5 py-1.5 sm:flex">
              <ShieldCheck className="h-3.5 w-3.5 text-sky-300" />
              <span className="font-semibold text-slate-300">
                8-Deck Shoe ({shoe.length} · {shoeRemainingPct}%)
              </span>
            </div>
            <span
              className="rounded-lg border px-2 py-1 text-[10px] font-black uppercase tracking-wider"
              style={{
                borderColor: `${oddsCfg.accentHex}55`,
                color: oddsCfg.accentHex,
                backgroundColor: `${oddsCfg.accentHex}15`,
              }}
            >
              {oddsCfg.shortLabel}
            </span>
          </div>
        </div>

        {/* MACAU VELVET BACCARAT SQUEEZE TABLE */}
        <div className="relative overflow-hidden rounded-3xl border border-[#e5c158]/35 bg-[radial-gradient(ellipse_at_top,_#4f0e23_0%,_#240610_52%,_#110308_100%)] p-3 shadow-[0_24px_55px_rgba(0,0,0,0.62),inset_0_1px_0_rgba(255,235,170,0.2)] sm:p-5">
          {/* Subtle velvet rail accent line */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-2.5 rounded-[22px] border border-[#e5c158]/18"
          />

          {/* OUT-OF-FLOW RESULT / NATURAL BANNER (Zero layout drift) */}
          <AnimatePresence>
            {calloutBanner && !inSqueeze && (
              <motion.div
                key={calloutBanner.headline}
                initial={{ opacity: 0, y: -8, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.96 }}
                transition={{ duration: 0.2 }}
                className="pointer-events-none absolute inset-x-3 top-3 z-30 flex justify-center"
              >
                <div
                  className={`flex max-w-full flex-col items-center rounded-2xl border px-4 py-1.5 text-center shadow-[0_12px_30px_rgba(0,0,0,0.72)] backdrop-blur-md ${
                    calloutBanner.tone === 'player'
                      ? 'border-sky-300/80 bg-[#0b2754]/92 text-sky-100'
                      : calloutBanner.tone === 'banker'
                        ? 'border-rose-300/80 bg-[#5d0d23]/92 text-rose-100'
                        : 'border-emerald-300/80 bg-[#073f2c]/92 text-emerald-100'
                  }`}
                >
                  <span className="text-xs font-black uppercase tracking-[0.14em] sm:text-sm">
                    {calloutBanner.headline}
                  </span>
                  <span className="text-[10.5px] font-semibold opacity-90">
                    {calloutBanner.subline}
                  </span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* PLAYER vs BANKER SQUEEZE CARD STAGE */}
          <div className="relative z-10 grid grid-cols-1 gap-4 pt-6 sm:grid-cols-2 sm:gap-5">
            {/* PLAYER HAND */}
            <div
              className={`relative flex flex-col items-center rounded-2xl border p-3.5 transition-colors ${
                phase === 'settled' && activeRound?.outcome === 'Player'
                  ? 'border-sky-300/80 bg-sky-950/35 shadow-[0_0_28px_rgba(56,189,248,0.22)]'
                  : 'border-sky-400/25 bg-black/30'
              }`}
            >
              <div className="mb-3 flex w-full items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-sky-400 shadow-[0_0_8px_#38bdf8]" />
                  <span className="text-xs font-black uppercase tracking-[0.18em] text-sky-200">
                    Player
                  </span>
                </div>
                <span className="inline-flex min-w-[42px] items-center justify-center rounded-lg border border-sky-400/45 bg-sky-950/80 px-2.5 py-0.5 font-mono text-sm font-black text-sky-100 tabular-nums">
                  {visiblePlayerScore !== null ? visiblePlayerScore : '—'}
                </span>
              </div>

              <div className="flex min-h-[158px] flex-wrap items-center justify-center gap-2.5">
                {!activeRound ? (
                  [0, 1].map((slot) => (
                    <div
                      key={`p-idle-${slot}`}
                      className="flex h-[148px] w-[104px] items-center justify-center rounded-[11px] border border-dashed border-sky-400/30 bg-sky-950/20 text-[10px] font-bold uppercase tracking-widest text-sky-300/45"
                    >
                      P{slot + 1}
                    </div>
                  ))
                ) : (
                  activeRound.playerCards.map((card, idx) => {
                    // Hide 3rd card until initial 4 cards are revealed
                    if (idx === 2 && phase === 'squeezing-initial') return null
                    return (
                      <SqueezeCardCanvas
                        key={`p-${coupSeqRef.current}-${idx}-${card.rank}-${card.suit}`}
                        card={card}
                        side="player"
                        revealed={Boolean(revealedPlayer[idx])}
                        highlighted={
                          phase === 'settled' &&
                          (activeRound.outcome === 'Player' || activeRound.playerPair)
                        }
                        rotated={idx === 2}
                        cardLabel={`Player card ${idx + 1}`}
                        onReveal={() => revealSingleCard('player', idx)}
                        onPeelProgress={(prog) => {
                          if (prog > 0.35) setHostCallout('Easy now... peek those pips!')
                        }}
                      />
                    )
                  })
                )}
              </div>
            </div>

            {/* BANKER HAND */}
            <div
              className={`relative flex flex-col items-center rounded-2xl border p-3.5 transition-colors ${
                phase === 'settled' && activeRound?.outcome === 'Banker'
                  ? 'border-rose-300/80 bg-rose-950/35 shadow-[0_0_28px_rgba(244,63,94,0.22)]'
                  : 'border-rose-400/25 bg-black/30'
              }`}
            >
              <div className="mb-3 flex w-full items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-400 shadow-[0_0_8px_#fb7185]" />
                  <span className="text-xs font-black uppercase tracking-[0.18em] text-rose-200">
                    Banker
                  </span>
                </div>
                <span className="inline-flex min-w-[42px] items-center justify-center rounded-lg border border-rose-400/45 bg-rose-950/80 px-2.5 py-0.5 font-mono text-sm font-black text-rose-100 tabular-nums">
                  {visibleBankerScore !== null ? visibleBankerScore : '—'}
                </span>
              </div>

              <div className="flex min-h-[158px] flex-wrap items-center justify-center gap-2.5">
                {!activeRound ? (
                  [0, 1].map((slot) => (
                    <div
                      key={`b-idle-${slot}`}
                      className="flex h-[148px] w-[104px] items-center justify-center rounded-[11px] border border-dashed border-rose-400/30 bg-rose-950/20 text-[10px] font-bold uppercase tracking-widest text-rose-300/45"
                    >
                      B{slot + 1}
                    </div>
                  ))
                ) : (
                  activeRound.bankerCards.map((card, idx) => {
                    if (idx === 2 && phase === 'squeezing-initial') return null
                    return (
                      <SqueezeCardCanvas
                        key={`b-${coupSeqRef.current}-${idx}-${card.rank}-${card.suit}`}
                        card={card}
                        side="banker"
                        revealed={Boolean(revealedBanker[idx])}
                        highlighted={
                          phase === 'settled' &&
                          (activeRound.outcome === 'Banker' || activeRound.bankerPair)
                        }
                        rotated={idx === 2}
                        cardLabel={`Banker card ${idx + 1}`}
                        onReveal={() => revealSingleCard('banker', idx)}
                        onPeelProgress={(prog) => {
                          if (prog > 0.35) setHostCallout('Feel the Macau squeeze tension!')
                        }}
                      />
                    )
                  })
                )}
              </div>
            </div>
          </div>

          {/* SQUEEZE INTERACTION STRIP (Fixed height to prevent layout jump) */}
          <div className="relative z-10 mt-3 flex min-h-[40px] flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e5c158]/20 bg-black/45 px-3 py-1.5">
            <div className="flex items-center gap-2 text-[11px] text-amber-100/90">
              <Hand className="h-3.5 w-3.5 shrink-0 text-[#fde68a]" />
              <span>
                {inSqueeze
                  ? phase === 'squeezing-third'
                    ? '3rd-card squeeze active — drag the corner to peek or tap Quick Reveal!'
                    : 'Drag any face-down corner inward to curl & peek, or press Quick Reveal.'
                  : 'Tap felt zones below to stack chips across Player, Banker, Tie & Pairs.'}
              </span>
            </div>

            {inSqueeze && (
              <button
                type="button"
                data-testid="baccarat-quick-reveal"
                onClick={handleQuickReveal}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-300/80 bg-gradient-to-r from-amber-400/25 to-yellow-300/25 px-3 text-[11px] font-black uppercase tracking-wider text-amber-100 shadow transition hover:brightness-110 active:scale-95"
              >
                <FastForward className="h-3.5 w-3.5" />
                <span>Quick Reveal</span>
              </button>
            )}
          </div>

          {/* FELT BETTING ZONES */}
          <div className="relative z-10 mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {BET_ZONES.map((zone) => {
              const amount = stagedBets[zone.type] ?? 0
              const winningSpot =
                phase === 'settled' &&
                activeRound?.betBreakdowns.some((b) => b.type === zone.type && b.status === 'win')

              return (
                <button
                  key={zone.type}
                  type="button"
                  disabled={inSqueeze}
                  data-testid={`bsq-spot-${zone.type.toLowerCase().replace(/\s+/g, '-')}`}
                  onClick={() => addChipToSpot(zone.type)}
                  className={`relative flex min-h-[84px] flex-col items-center justify-between rounded-2xl border px-2 py-2.5 text-center transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-75 ${
                    zone.accentClass
                  } ${amount > 0 ? zone.activeRing : ''} ${
                    winningSpot ? 'ring-2 ring-[#fde047] shadow-[0_0_24px_rgba(253,224,71,0.45)]' : ''
                  }`}
                >
                  <span className="text-[11px] font-black uppercase tracking-[0.14em]">
                    {zone.shortLabel}
                  </span>

                  <div className="my-1 flex min-h-[34px] items-center justify-center">
                    {amount > 0 ? (
                      <div className="flex items-center gap-1.5">
                        <ChipStack
                          value={chipDenominationForAmount(amount)}
                          count={Math.min(4, Math.max(1, Math.ceil(amount / 100)))}
                          size="sm"
                          label={formatCompactGc(amount)}
                        />
                      </div>
                    ) : (
                      <span className="text-[10px] font-semibold opacity-60">Tap to bet</span>
                    )}
                  </div>

                  <span className="font-mono text-[10px] font-bold opacity-85">
                    {zone.oddsLabel}
                  </span>
                </button>
              )
            })}
          </div>

          {/* DESKTOP CHIP RACK & PRIMARY ACTION BAR */}
          <div className="relative z-10 mt-4 hidden flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e5c158]/25 bg-black/55 px-3.5 py-2.5 md:flex">
            <div className="flex items-center gap-1.5" role="group" aria-label="Select chip value">
              {QUICK_CHIPS.map((chip) => {
                const active = selectedChip === chip.amount
                return (
                  <button
                    key={chip.label}
                    type="button"
                    disabled={inSqueeze}
                    onClick={() => {
                      triggerHaptic('tap')
                      playSound('chip')
                      setSelectedChip(chip.amount)
                    }}
                    className={`h-9 min-w-[46px] rounded-xl border px-2.5 font-mono text-xs font-black transition active:scale-95 disabled:opacity-45 ${
                      active
                        ? 'border-[#fde047] bg-[#fde047]/20 text-[#fde68a] shadow-[0_0_14px_rgba(253,224,71,0.28)]'
                        : 'border-white/15 bg-white/[0.04] text-slate-300 hover:border-white/30'
                    }`}
                  >
                    {chip.label}
                  </button>
                )
              })}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={inSqueeze || stagedTotal < 1}
                onClick={handleClearBets}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 text-xs font-bold text-slate-300 transition hover:bg-white/[0.08] disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear</span>
              </button>
              <button
                type="button"
                disabled={inSqueeze}
                onClick={handleRebet}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 text-xs font-bold text-slate-200 transition hover:bg-white/[0.08] disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Rebet</span>
              </button>

              {inSqueeze ? (
                <button
                  type="button"
                  onClick={handleQuickReveal}
                  className="inline-flex h-11 min-w-[200px] items-center justify-center gap-2 rounded-xl border border-amber-300/80 bg-gradient-to-r from-amber-400 to-yellow-300 px-5 text-sm font-black uppercase tracking-wider text-slate-950 shadow-[0_8px_22px_rgba(250,204,21,0.35)] transition hover:brightness-105 active:scale-[0.98]"
                >
                  <Eye className="h-4 w-4" />
                  <span>Quick Reveal All</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="baccarat-squeeze-deal"
                  disabled={stagedTotal < 1 || stagedTotal > balance}
                  onClick={handleDeal}
                  className="gampo-cta-primary inline-flex h-11 min-w-[210px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-black uppercase tracking-wider shadow-[0_8px_24px_rgba(0,231,1,0.32)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>Deal Squeeze · {formatCompactGc(stagedTotal)}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* LIVE MACAU ROADMAPS: BEAD PLATE · BIG ROAD · BIG EYE BOY */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {/* BEAD PLATE */}
          <div className="rounded-2xl border border-[#e5c158]/20 bg-[#14070d]/90 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-black uppercase tracking-[0.16em] text-[#fde68a]">
                Bead Plate ({coups.length})
              </span>
              <div className="flex items-center gap-2 text-[10px] font-bold tabular-nums">
                <span className="text-sky-300">P:{roadmap.counts.player}</span>
                <span className="text-rose-300">B:{roadmap.counts.banker}</span>
                <span className="text-emerald-300">T:{roadmap.counts.tie}</span>
              </div>
            </div>
            <div className="overflow-x-auto pb-1">
              <div
                className="grid gap-1"
                style={{
                  gridTemplateColumns: `repeat(${beadCols}, minmax(20px, 20px))`,
                  gridTemplateRows: 'repeat(6, 20px)',
                }}
              >
                {Array.from({ length: beadCols * 6 }).map((_, idx) => {
                  const col = Math.floor(idx / 6)
                  const row = idx % 6
                  const cell = roadmap.beadPlate.find((c) => c.col === col && c.row === row)
                  return (
                    <div
                      key={`bp-${col}-${row}`}
                      style={{ gridColumn: col + 1, gridRow: row + 1 }}
                      className="relative flex items-center justify-center rounded border border-white/[0.06] bg-black/35"
                    >
                      {cell && (
                        <span
                          title={`#${cell.coup.coupNumber} ${cell.outcome} (${cell.coup.playerScore}–${cell.coup.bankerScore})`}
                          className={`relative flex h-4 w-4 items-center justify-center rounded-full text-[8.5px] font-black text-white ${
                            cell.outcome === 'Player'
                              ? 'bg-sky-500'
                              : cell.outcome === 'Banker'
                                ? 'bg-rose-500'
                                : 'bg-emerald-500'
                          }`}
                        >
                          {cell.outcome[0]}
                          {cell.playerPair && (
                            <span className="absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-sky-200 ring-1 ring-black" />
                          )}
                          {cell.bankerPair && (
                            <span className="absolute -left-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-rose-200 ring-1 ring-black" />
                          )}
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          {/* BIG ROAD */}
          <div className="rounded-2xl border border-[#e5c158]/20 bg-[#14070d]/90 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-black uppercase tracking-[0.16em] text-[#fde68a]">
                Big Road
              </span>
              <span className="text-[10px] font-semibold text-slate-400">
                Naturals: {roadmap.counts.naturals}
              </span>
            </div>
            <div className="overflow-x-auto pb-1">
              <div
                className="grid gap-1"
                style={{
                  gridTemplateColumns: `repeat(${bigRoadCols}, minmax(18px, 18px))`,
                  gridTemplateRows: 'repeat(6, 18px)',
                }}
              >
                {Array.from({ length: bigRoadCols * 6 }).map((_, idx) => {
                  const col = Math.floor(idx / 6)
                  const row = idx % 6
                  const cell = roadmap.bigRoad.find((c) => c.col === col && c.row === row)
                  return (
                    <div
                      key={`br-${col}-${row}`}
                      style={{ gridColumn: col + 1, gridRow: row + 1 }}
                      className="relative flex items-center justify-center rounded border border-white/[0.06] bg-black/35"
                    >
                      {cell && (
                        <span
                          className={`relative flex h-3.5 w-3.5 items-center justify-center rounded-full border-2 ${
                            cell.outcome === 'Player' ? 'border-sky-400' : 'border-rose-400'
                          }`}
                        >
                          {cell.ties > 0 && (
                            <span className="text-[7.5px] font-black text-emerald-300">
                              {cell.ties}
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          {/* BIG EYE BOY */}
          <div className="rounded-2xl border border-[#e5c158]/20 bg-[#14070d]/90 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-black uppercase tracking-[0.16em] text-[#fde68a]">
                Big Eye Boy
              </span>
              <span className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-400">
                <Flame className="h-3 w-3 text-rose-400" />
                Symmetry Derived
              </span>
            </div>
            <div className="overflow-x-auto pb-1">
              <div
                className="grid gap-1"
                style={{
                  gridTemplateColumns: `repeat(${eyeCols}, minmax(18px, 18px))`,
                  gridTemplateRows: 'repeat(6, 18px)',
                }}
              >
                {Array.from({ length: eyeCols * 6 }).map((_, idx) => {
                  const col = Math.floor(idx / 6)
                  const row = idx % 6
                  const cell = roadmap.bigEyeBoy.find((c) => c.col === col && c.row === row)
                  return (
                    <div
                      key={`be-${col}-${row}`}
                      style={{ gridColumn: col + 1, gridRow: row + 1 }}
                      className="flex items-center justify-center rounded border border-white/[0.06] bg-black/35"
                    >
                      {cell && (
                        <span
                          className={`h-3 w-3 rounded-full border-2 ${
                            cell.tone === 'red' ? 'border-rose-400' : 'border-sky-400'
                          }`}
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* STICKY < md MOBILE THUMB DOCK */}
      <div
        data-mobile-thumb-bar="baccarat-squeeze-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.68)] backdrop-blur-md md:hidden"
      >
        {inSqueeze ? (
          <button
            type="button"
            onClick={handleQuickReveal}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-amber-300/80 bg-gradient-to-r from-amber-400 to-yellow-300 px-4 py-2 text-xs font-black uppercase tracking-wider text-slate-950 active:scale-[0.98]"
          >
            <Zap className="h-4 w-4" />
            <span>Quick Reveal All Cards</span>
          </button>
        ) : (
          <>
            <div className="grid grid-cols-5 gap-1" role="group" aria-label="Quick chip values">
              {QUICK_CHIPS.map((chip) => {
                const active = selectedChip === chip.amount
                return (
                  <button
                    key={`bsq-m-chip-${chip.label}`}
                    type="button"
                    onClick={() => {
                      triggerHaptic('tap')
                      playSound('chip')
                      setSelectedChip(chip.amount)
                    }}
                    className={`h-7 rounded-lg border text-[10px] font-black tabular-nums transition active:scale-95 ${
                      active
                        ? 'border-[#fde047] bg-[#fde047]/20 text-[#fde68a]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {chip.label}
                  </button>
                )
              })}
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() => addChipToSpot('Player')}
                className="flex min-h-[36px] items-center justify-center rounded-xl border border-sky-400/50 bg-sky-950/75 px-1.5 text-[10.5px] font-black text-sky-100 active:scale-[0.97]"
              >
                +P ({formatCompactGc(stagedBets.Player ?? 0)})
              </button>
              <button
                type="button"
                onClick={() => addChipToSpot('Banker')}
                className="flex min-h-[36px] items-center justify-center rounded-xl border border-rose-400/50 bg-rose-950/75 px-1.5 text-[10.5px] font-black text-rose-100 active:scale-[0.97]"
              >
                +B ({formatCompactGc(stagedBets.Banker ?? 0)})
              </button>
              <button
                type="button"
                onClick={() => addChipToSpot('Tie')}
                className="flex min-h-[36px] items-center justify-center rounded-xl border border-emerald-400/50 bg-emerald-950/75 px-1.5 text-[10.5px] font-black text-emerald-100 active:scale-[0.97]"
              >
                +T ({formatCompactGc(stagedBets.Tie ?? 0)})
              </button>
              <button
                type="button"
                disabled={stagedTotal < 1}
                onClick={handleClearBets}
                className="flex min-h-[36px] items-center justify-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-1.5 text-[10px] font-black text-[var(--text-secondary)] active:scale-[0.97] disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                <span>Clear</span>
              </button>
            </div>

            <button
              type="button"
              disabled={stagedTotal < 1 || stagedTotal > balance}
              onClick={handleDeal}
              className="gampo-cta-primary flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span className="truncate">
                DEAL SQUEEZE · {formatCompactGc(stagedTotal)}
              </span>
            </button>
          </>
        )}
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug={GAME_SLUG}
        gameTitle="VIP Baccarat Squeeze"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default BaccaratSqueezeGame
