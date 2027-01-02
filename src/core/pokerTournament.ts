/**
 * Pure TypeScript 6-Max Sit & Go Practice Championship Tournament Engine.
 *
 * Architectural guarantees:
 * - 100% virtual Practice GC ("Practice Entry Commit" / "Commit Entry")
 * - Pure deterministic state transitions using `nextFloat` & `shuffle` from `./rng`
 * - Zero non-deterministic RNG calls, zero direct storage writes
 * - Exact chip conservation across antes, short-stack all-ins, multi-way side pots,
 *   and split pots
 * - Wraps `calculateIcm` from `./pokerGto` for live Malmuth-Harville ICM GC-EV
 */

import { readStorage, writeStorage } from '../utils/storage.js'
import { round2 } from './format'
import { calculateIcm, canonicalizeHand, type PokerPosition } from './pokerGto'
import { nextFloat, shuffle } from './rng'

export type TournamentTierId = 'turbo-1k' | 'deep-5k' | 'high-25k' | 'champ-100k'
export type TournamentSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export type TournamentStreet = 'idle' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown'
export type TournamentPhase = 'running' | 'bubble' | 'itm' | 'heads-up' | 'finished'
export type TournamentActionKind = 'fold' | 'check' | 'call' | 'raise' | 'all-in'

export interface TournamentCard {
  rank: string
  suit: TournamentSuit
}

export interface TournamentTier {
  id: TournamentTierId
  name: string
  shortName: string
  speedLabel: string
  tagline: string
  entryCommitGc: number
  startingChips: number
  handsPerLevel: number
  prizePoolGc: number
  payoutsGc: readonly [number, number, number]
  accentHex: string
}

export interface BlindLevel {
  level: number
  sb: number
  bb: number
  ante: number
}

export interface AiArchetypeProfile {
  id: string
  name: string
  archetype: string
  shortTag: string
  avatar: string
  vpip: number
  pfr: number
  aggression: number
  bluffFreq: number
  shortStackShoveBb: number
}

export interface TournamentSeat {
  seatIndex: number
  id: string
  name: string
  isHero: boolean
  avatar: string | null
  archetype: AiArchetypeProfile | null
  chips: number
  handStartChips: number
  cards: TournamentCard[]
  folded: boolean
  allIn: boolean
  eliminated: boolean
  finishRank: number | null
  payoutGc: number
  currentBet: number
  totalContribution: number
  lastAction: string
  position: PokerPosition
  blindTag: 'SB' | 'BB' | 'BTN/SB' | null
  handName?: string
  isWinner?: boolean
}

export interface SidePotSeatInput {
  seatIndex: number
  totalContribution: number
  folded: boolean
  handScore?: number
  handName?: string
}

export interface SidePotSlice {
  potIndex: number
  amount: number
  capPerSeat: number
  eligibleSeatIndices: number[]
  winnerSeatIndices: number[]
  payoutBySeat: Record<number, number>
}

export interface SidePotResolution {
  pots: SidePotSlice[]
  totalPot: number
  payoutBySeat: Record<number, number>
}

export interface EvaluatedHand {
  category: number
  score: number
  name: string
  bestFive: TournamentCard[]
}

export interface ShowdownSummary {
  handNumber: number
  reason: 'showdown' | 'fold-win'
  totalPot: number
  pots: SidePotSlice[]
  winners: {
    seatIndex: number
    name: string
    amount: number
    handName: string
  }[]
  eliminatedThisHand: {
    seatIndex: number
    name: string
    finishRank: number
    payoutGc: number
  }[]
}

export interface TournamentState {
  tournamentId: string
  tierId: TournamentTierId
  tier: TournamentTier
  seats: TournamentSeat[]
  levelIndex: number
  handNumber: number
  handsAtCurrentLevel: number
  blindJustEscalated: boolean
  dealerSeatIndex: number
  sbSeatIndex: number | null
  bbSeatIndex: number | null
  street: TournamentStreet
  board: TournamentCard[]
  deck: TournamentCard[]
  pot: number
  antePot: number
  currentBet: number
  minRaise: number
  raisesThisStreet: number
  activeSeatIndex: number | null
  actedThisStreet: number[]
  activePlayersCount: number
  isBubble: boolean
  isHeadsUp: boolean
  inTheMoney: boolean
  phase: TournamentPhase
  stageAlert: 'BUBBLE' | 'HEADS_UP' | 'ITM' | null
  heroFinished: boolean
  tournamentComplete: boolean
  winnerSeatIndex: number | null
  eliminatedOrder: number[]
  lastShowdownSummary: ShowdownSummary | null
  statusMessage: string
  actionLog: string[]
}

export interface HeroIcmEquity {
  heroSeatIndex: number
  heroChips: number
  heroBbStack: number
  heroGcEv: number
  heroPrizeSharePct: number
  heroChipPct: number
  heroIcmDiffGc: number
  totalPrizePoolGc: number
  allSeatEquities: {
    seatIndex: number
    name: string
    chips: number
    icmGc: number
    icmPct: number
    chipPct: number
  }[]
}

export interface TournamentAiContext {
  street: 'preflop' | 'flop' | 'turn' | 'river'
  board: readonly TournamentCard[]
  pot: number
  toCall: number
  currentBet: number
  minRaise: number
  bigBlind: number
  ante: number
  activePlayersCount: number
  isBubble: boolean
  isHeadsUp: boolean
  position: PokerPosition
  facingAllIn?: boolean
  raisesThisStreet?: number
  rngScope?: string
}

export interface TournamentAiDecision {
  action: TournamentActionKind
  /** Additional chips put into the pot on this action (0 for fold/check). */
  amount: number
  /** Target total bet on this street when raising/shoving. */
  raiseTo?: number
  reason: string
}

export interface TournamentActionInput {
  action: TournamentActionKind
  /** Target total bet on this street (for 'raise'), or omitted for min-raise. */
  raiseTo?: number
}

export interface TournamentCoachAdvice {
  badge: string
  action: 'all-in' | 'raise' | 'call' | 'check' | 'fold'
  tone: 'shove' | 'raise' | 'call' | 'check' | 'fold'
  detail: string
  heroBb: number
  handCode: string
}

// ---------------------------------------------------------------------------
// Constants: 4 Practice SNG Tiers, 8 Escalating Blind/Ante Levels, 5 AI Pros
// ---------------------------------------------------------------------------

export const PAYOUT_SPLITS = [0.5, 0.3, 0.2] as const
export const TOTAL_SEATS = 6
export const HERO_SEAT_INDEX = 5

export const TOURNAMENT_TIERS: readonly TournamentTier[] = [
  {
    id: 'turbo-1k',
    name: 'Turbo 1K Practice SNG',
    shortName: 'Turbo 1K',
    speedLabel: 'Turbo · 4 Hands/Lvl',
    tagline: 'Fast blind pressure, early push/fold spots, classic 100 BB start.',
    entryCommitGc: 1000,
    startingChips: 10000,
    handsPerLevel: 4,
    prizePoolGc: 6000,
    payoutsGc: [3000, 1800, 1200],
    accentHex: '#00e701',
  },
  {
    id: 'deep-5k',
    name: 'Deepstack 5K Practice SNG',
    shortName: 'Deepstack 5K',
    speedLabel: 'Deepstack · 6 Hands/Lvl',
    tagline: '200 BB deep opening play with methodical postflop maneuvering.',
    entryCommitGc: 5000,
    startingChips: 20000,
    handsPerLevel: 6,
    prizePoolGc: 30000,
    payoutsGc: [15000, 9000, 6000],
    accentHex: '#38bdf8',
  },
  {
    id: 'high-25k',
    name: 'High-Roller 25K SNG',
    shortName: 'High-Roller 25K',
    speedLabel: 'High-Stakes · 6 Hands/Lvl',
    tagline: '250 BB starting stacks and sharp ICM bubble battles for 150K GC.',
    entryCommitGc: 25000,
    startingChips: 25000,
    handsPerLevel: 6,
    prizePoolGc: 150000,
    payoutsGc: [75000, 45000, 30000],
    accentHex: '#f59e0b',
  },
  {
    id: 'champ-100k',
    name: 'Grand Championship 100K',
    shortName: 'Champ 100K',
    speedLabel: 'Championship · 8 Hands/Lvl',
    tagline: '300 BB flagship championship structure for a 600,000 GC virtual prize pool.',
    entryCommitGc: 100000,
    startingChips: 30000,
    handsPerLevel: 8,
    prizePoolGc: 600000,
    payoutsGc: [300000, 180000, 120000],
    accentHex: '#ffce00',
  },
] as const

export const TOURNAMENT_TIERS_BY_ID: Readonly<Record<TournamentTierId, TournamentTier>> = {
  'turbo-1k': TOURNAMENT_TIERS[0],
  'deep-5k': TOURNAMENT_TIERS[1],
  'high-25k': TOURNAMENT_TIERS[2],
  'champ-100k': TOURNAMENT_TIERS[3],
}

export const BLIND_LEVELS: readonly BlindLevel[] = [
  { level: 1, sb: 50, bb: 100, ante: 15 },
  { level: 2, sb: 100, bb: 200, ante: 25 },
  { level: 3, sb: 150, bb: 300, ante: 40 },
  { level: 4, sb: 250, bb: 500, ante: 75 },
  { level: 5, sb: 400, bb: 800, ante: 125 },
  { level: 6, sb: 600, bb: 1200, ante: 200 },
  { level: 7, sb: 1000, bb: 2000, ante: 350 },
  { level: 8, sb: 1500, bb: 3000, ante: 500 },
] as const

export const AI_ARCHETYPES: readonly AiArchetypeProfile[] = [
  {
    id: 'ai-elena',
    name: 'Elena',
    archetype: 'GTO Shark',
    shortTag: 'GTO Shark',
    avatar: '/assets/games/poker/poker-avatar-1.webp',
    vpip: 0.27,
    pfr: 0.23,
    aggression: 0.68,
    bluffFreq: 0.24,
    shortStackShoveBb: 11,
  },
  {
    id: 'ai-marcus',
    name: 'Marcus',
    archetype: 'TAG Grinder',
    shortTag: 'TAG Grinder',
    avatar: '/assets/games/poker/poker-avatar-2.webp',
    vpip: 0.21,
    pfr: 0.18,
    aggression: 0.6,
    bluffFreq: 0.16,
    shortStackShoveBb: 10,
  },
  {
    id: 'ai-kaito',
    name: 'Kaito',
    archetype: 'Loose Maniac',
    shortTag: 'Loose Maniac',
    avatar: '/assets/games/poker/poker-avatar-3.webp',
    vpip: 0.44,
    pfr: 0.34,
    aggression: 0.84,
    bluffFreq: 0.38,
    shortStackShoveBb: 14,
  },
  {
    id: 'ai-sora',
    name: 'Sora',
    archetype: 'Tight Nit',
    shortTag: 'Tight Nit',
    avatar: '/assets/games/poker/poker-avatar-4.webp',
    vpip: 0.14,
    pfr: 0.11,
    aggression: 0.42,
    bluffFreq: 0.08,
    shortStackShoveBb: 7,
  },
  {
    id: 'ai-dante',
    name: 'Dante',
    archetype: 'Calling Station',
    shortTag: 'Station',
    avatar: '/assets/games/poker/poker-avatar-5.webp',
    vpip: 0.48,
    pfr: 0.12,
    aggression: 0.28,
    bluffFreq: 0.1,
    shortStackShoveBb: 8,
  },
] as const

const SUITS: readonly TournamentSuit[] = ['clubs', 'diamonds', 'hearts', 'spades']
const RANKS: readonly string[] = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']
const RANK_VALUE: Readonly<Record<string, number>> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  T: 10,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
}

const STANDARD_DECK: readonly TournamentCard[] = SUITS.flatMap((suit) =>
  RANKS.map((rank) => ({ rank, suit })),
)

let tournamentSeq = 0

// ---------------------------------------------------------------------------
// Deterministic 5-of-7 Poker Hand Evaluator
// ---------------------------------------------------------------------------

function rankVal(rank: string): number {
  return RANK_VALUE[rank] ?? 2
}

function encodeHandScore(category: number, tiebreakers: readonly number[]): number {
  let score = category
  for (let i = 0; i < 5; i++) {
    score = score * 15 + (tiebreakers[i] ?? 0)
  }
  return score
}

function evaluateFiveCards(cards: readonly TournamentCard[]): {
  category: number
  score: number
  name: string
} {
  const vals = cards.map((c) => rankVal(c.rank)).sort((a, b) => b - a)
  const isFlush =
    cards[0].suit === cards[1].suit &&
    cards[0].suit === cards[2].suit &&
    cards[0].suit === cards[3].suit &&
    cards[0].suit === cards[4].suit

  const counts = new Map<number, number>()
  for (const v of vals) counts.set(v, (counts.get(v) ?? 0) + 1)
  const groups = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || b[0] - a[0])

  let straightHigh = 0
  if (groups.length === 5) {
    if (vals[0] - vals[4] === 4) {
      straightHigh = vals[0]
    } else if (vals[0] === 14 && vals[1] === 5 && vals[2] === 4 && vals[3] === 3 && vals[4] === 2) {
      straightHigh = 5
    }
  }

  if (isFlush && straightHigh > 0) {
    return {
      category: 8,
      score: encodeHandScore(8, [straightHigh]),
      name: straightHigh === 14 ? 'Royal Flush' : 'Straight Flush',
    }
  }
  if (groups[0][1] === 4) {
    return {
      category: 7,
      score: encodeHandScore(7, [groups[0][0], groups[1][0]]),
      name: 'Four of a Kind',
    }
  }
  if (groups[0][1] === 3 && groups[1]?.[1] === 2) {
    return {
      category: 6,
      score: encodeHandScore(6, [groups[0][0], groups[1][0]]),
      name: 'Full House',
    }
  }
  if (isFlush) {
    return {
      category: 5,
      score: encodeHandScore(5, vals),
      name: 'Flush',
    }
  }
  if (straightHigh > 0) {
    return {
      category: 4,
      score: encodeHandScore(4, [straightHigh]),
      name: 'Straight',
    }
  }
  if (groups[0][1] === 3) {
    const kickers = groups.slice(1).map((g) => g[0]).sort((a, b) => b - a)
    return {
      category: 3,
      score: encodeHandScore(3, [groups[0][0], ...kickers]),
      name: 'Three of a Kind',
    }
  }
  if (groups[0][1] === 2 && groups[1]?.[1] === 2) {
    const highPair = Math.max(groups[0][0], groups[1][0])
    const lowPair = Math.min(groups[0][0], groups[1][0])
    return {
      category: 2,
      score: encodeHandScore(2, [highPair, lowPair, groups[2][0]]),
      name: 'Two Pair',
    }
  }
  if (groups[0][1] === 2) {
    const kickers = groups.slice(1).map((g) => g[0]).sort((a, b) => b - a)
    return {
      category: 1,
      score: encodeHandScore(1, [groups[0][0], ...kickers]),
      name: 'One Pair',
    }
  }
  return {
    category: 0,
    score: encodeHandScore(0, vals),
    name: 'High Card',
  }
}

export function evaluateSevenCardHand(cards: readonly TournamentCard[]): EvaluatedHand {
  if (cards.length < 5) {
    const vals = cards.map((c) => rankVal(c.rank)).sort((a, b) => b - a)
    const isPair = vals.length >= 2 && vals[0] === vals[1]
    return {
      category: isPair ? 1 : 0,
      score: encodeHandScore(isPair ? 1 : 0, vals),
      name: isPair ? 'One Pair' : 'High Card',
      bestFive: [...cards],
    }
  }

  let bestScore = -1
  let bestCategory = 0
  let bestName = 'High Card'
  let bestFive: TournamentCard[] = cards.slice(0, 5)
  const n = cards.length

  for (let a = 0; a < n - 4; a++) {
    for (let b = a + 1; b < n - 3; b++) {
      for (let c = b + 1; c < n - 2; c++) {
        for (let d = c + 1; d < n - 1; d++) {
          for (let e = d + 1; e < n; e++) {
            const combo = [cards[a], cards[b], cards[c], cards[d], cards[e]]
            const res = evaluateFiveCards(combo)
            if (res.score > bestScore) {
              bestScore = res.score
              bestCategory = res.category
              bestName = res.name
              bestFive = combo
            }
          }
        }
      }
    }
  }

  return {
    category: bestCategory,
    score: bestScore,
    name: bestName,
    bestFive,
  }
}

// ---------------------------------------------------------------------------
// Blind Level, Deck, Seat & Payout Helpers
// ---------------------------------------------------------------------------

export function getTournamentTier(tierId: TournamentTierId): TournamentTier {
  return TOURNAMENT_TIERS_BY_ID[tierId] ?? TOURNAMENT_TIERS[0]
}

export function getCurrentBlindLevel(state: Pick<TournamentState, 'levelIndex'>): BlindLevel {
  const clamped = Math.max(0, Math.min(BLIND_LEVELS.length - 1, state.levelIndex))
  return BLIND_LEVELS[clamped]
}

export function getNextBlindLevel(state: Pick<TournamentState, 'levelIndex'>): BlindLevel | null {
  const nextIdx = state.levelIndex + 1
  return nextIdx < BLIND_LEVELS.length ? BLIND_LEVELS[nextIdx] : null
}

export function getHandsUntilNextLevel(
  state: Pick<TournamentState, 'levelIndex' | 'handsAtCurrentLevel' | 'tier'>,
): number {
  if (state.levelIndex >= BLIND_LEVELS.length - 1) return 0
  return Math.max(0, state.tier.handsPerLevel - state.handsAtCurrentLevel)
}

export function getPayoutForRank(tier: TournamentTier, finishRank: number | null): number {
  if (finishRank === 1) return tier.payoutsGc[0]
  if (finishRank === 2) return tier.payoutsGc[1]
  if (finishRank === 3) return tier.payoutsGc[2]
  return 0
}

export function createShuffledTournamentDeck(scope = 'poker-sng:deck'): TournamentCard[] {
  return shuffle(scope, STANDARD_DECK)
}

function derivePhaseFlags(
  activeCount: number,
  tournamentComplete: boolean,
): {
  phase: TournamentPhase
  isBubble: boolean
  isHeadsUp: boolean
  inTheMoney: boolean
  stageAlert: 'BUBBLE' | 'HEADS_UP' | 'ITM' | null
} {
  if (tournamentComplete || activeCount <= 1) {
    return {
      phase: 'finished',
      isBubble: false,
      isHeadsUp: false,
      inTheMoney: activeCount === 1,
      stageAlert: null,
    }
  }
  if (activeCount === 2) {
    return {
      phase: 'heads-up',
      isBubble: false,
      isHeadsUp: true,
      inTheMoney: true,
      stageAlert: 'HEADS_UP',
    }
  }
  if (activeCount === 3) {
    return {
      phase: 'itm',
      isBubble: false,
      isHeadsUp: false,
      inTheMoney: true,
      stageAlert: 'ITM',
    }
  }
  if (activeCount === 4) {
    return {
      phase: 'bubble',
      isBubble: true,
      isHeadsUp: false,
      inTheMoney: false,
      stageAlert: 'BUBBLE',
    }
  }
  return {
    phase: 'running',
    isBubble: false,
    isHeadsUp: false,
    inTheMoney: false,
    stageAlert: null,
  }
}

function getClockwiseActiveSeats(
  seats: readonly TournamentSeat[],
  startAfterSeatIndex: number,
  predicate: (seat: TournamentSeat) => boolean = (s) => !s.eliminated,
): number[] {
  const result: number[] = []
  const n = seats.length
  for (let step = 1; step <= n; step++) {
    const idx = (startAfterSeatIndex + step) % n
    if (predicate(seats[idx])) result.push(idx)
  }
  return result
}

function assignSeatPositions(
  seats: TournamentSeat[],
  dealerSeatIndex: number,
): TournamentSeat[] {
  const activeOrder = [
    dealerSeatIndex,
    ...getClockwiseActiveSeats(seats, dealerSeatIndex, (s) => !s.eliminated && s.seatIndex !== dealerSeatIndex),
  ].filter((idx) => !seats[idx].eliminated)

  const count = activeOrder.length
  const positionByCount: Record<number, PokerPosition[]> = {
    2: ['BTN', 'BB'],
    3: ['BTN', 'SB', 'BB'],
    4: ['BTN', 'SB', 'BB', 'CO'],
    5: ['BTN', 'SB', 'BB', 'UTG', 'CO'],
    6: ['BTN', 'SB', 'BB', 'UTG', 'MP', 'CO'],
  }
  const labels = positionByCount[count] ?? positionByCount[6]
  const posMap = new Map<number, PokerPosition>()
  activeOrder.forEach((seatIdx, i) => {
    posMap.set(seatIdx, labels[i] ?? 'MP')
  })

  return seats.map((seat) => ({
    ...seat,
    position: posMap.get(seat.seatIndex) ?? seat.position,
  }))
}

function findNextActionableSeat(
  seats: readonly TournamentSeat[],
  fromSeatIndex: number,
  currentBet: number,
  actedThisStreet: readonly number[],
): number | null {
  const nonFolded = seats.filter((s) => !s.eliminated && !s.folded)
  if (nonFolded.length <= 1) return null

  const nonAllIn = nonFolded.filter((s) => !s.allIn && s.chips > 0)
  if (nonAllIn.length === 0) return null

  const actedSet = new Set(actedThisStreet)
  const order = getClockwiseActiveSeats(
    seats,
    fromSeatIndex,
    (s) => !s.eliminated && !s.folded && !s.allIn && s.chips > 0,
  )

  for (const idx of order) {
    const seat = seats[idx]
    if (seat.currentBet < currentBet) return idx
    if (!actedSet.has(idx) && nonAllIn.length >= 2) return idx
  }
  return null
}

// ---------------------------------------------------------------------------
// 1. createTournamentState
// ---------------------------------------------------------------------------

export function createTournamentState(
  tierId: TournamentTierId,
  heroName = 'You (Hero)',
): TournamentState {
  const tier = getTournamentTier(tierId)
  const level = BLIND_LEVELS[0]
  tournamentSeq += 1

  const aiSeats: TournamentSeat[] = AI_ARCHETYPES.map((profile, idx) => ({
    seatIndex: idx,
    id: profile.id,
    name: profile.name,
    isHero: false,
    avatar: profile.avatar,
    archetype: profile,
    chips: tier.startingChips,
    handStartChips: tier.startingChips,
    cards: [],
    folded: false,
    allIn: false,
    eliminated: false,
    finishRank: null,
    payoutGc: 0,
    currentBet: 0,
    totalContribution: 0,
    lastAction: 'Seated',
    position: (['SB', 'BB', 'UTG', 'MP', 'CO'] as PokerPosition[])[idx],
    blindTag: null,
  }))

  const heroSeat: TournamentSeat = {
    seatIndex: HERO_SEAT_INDEX,
    id: 'hero',
    name: heroName.trim() || 'You (Hero)',
    isHero: true,
    avatar: null,
    archetype: null,
    chips: tier.startingChips,
    handStartChips: tier.startingChips,
    cards: [],
    folded: false,
    allIn: false,
    eliminated: false,
    finishRank: null,
    payoutGc: 0,
    currentBet: 0,
    totalContribution: 0,
    lastAction: 'Seated',
    position: 'BTN',
    blindTag: null,
  }

  return {
    tournamentId: `sng-${tier.id}-${tournamentSeq}`,
    tierId: tier.id,
    tier,
    seats: [...aiSeats, heroSeat],
    levelIndex: 0,
    handNumber: 0,
    handsAtCurrentLevel: 0,
    blindJustEscalated: false,
    dealerSeatIndex: HERO_SEAT_INDEX,
    sbSeatIndex: null,
    bbSeatIndex: null,
    street: 'idle',
    board: [],
    deck: [],
    pot: 0,
    antePot: 0,
    currentBet: 0,
    minRaise: level.bb,
    raisesThisStreet: 0,
    activeSeatIndex: null,
    actedThisStreet: [],
    activePlayersCount: TOTAL_SEATS,
    isBubble: false,
    isHeadsUp: false,
    inTheMoney: false,
    phase: 'running',
    stageAlert: null,
    heroFinished: false,
    tournamentComplete: false,
    winnerSeatIndex: null,
    eliminatedOrder: [],
    lastShowdownSummary: null,
    statusMessage: `${tier.name} seated · L1 ${level.sb}/${level.bb} (Ante ${level.ante})`,
    actionLog: [`Joined ${tier.name} (${tier.startingChips.toLocaleString('en-US')} chips)`],
  }
}

// ---------------------------------------------------------------------------
// 2. advanceBlindLevelIfNeeded
// ---------------------------------------------------------------------------

export function advanceBlindLevelIfNeeded(state: TournamentState): TournamentState {
  const maxIndex = BLIND_LEVELS.length - 1
  if (state.levelIndex >= maxIndex) {
    return state.blindJustEscalated ? { ...state, blindJustEscalated: false } : state
  }

  const byHandsInLevel = state.handsAtCurrentLevel >= state.tier.handsPerLevel
  const expectedByTotalHands =
    state.handNumber > 0
      ? Math.min(maxIndex, Math.floor(state.handNumber / state.tier.handsPerLevel))
      : 0

  if (!byHandsInLevel && expectedByTotalHands <= state.levelIndex) {
    return state.blindJustEscalated ? { ...state, blindJustEscalated: false } : state
  }

  const nextLevelIndex = Math.min(
    maxIndex,
    Math.max(state.levelIndex + 1, expectedByTotalHands),
  )
  const nextLevel = BLIND_LEVELS[nextLevelIndex]

  return {
    ...state,
    levelIndex: nextLevelIndex,
    handsAtCurrentLevel: 0,
    blindJustEscalated: true,
    minRaise: nextLevel.bb,
    statusMessage: `BLINDS UP! L${nextLevel.level} · ${nextLevel.sb.toLocaleString('en-US')}/${nextLevel.bb.toLocaleString('en-US')} (Ante ${nextLevel.ante})`,
    actionLog: [
      `Blinds escalated to L${nextLevel.level} (${nextLevel.sb}/${nextLevel.bb}, Ante ${nextLevel.ante})`,
      ...state.actionLog,
    ].slice(0, 24),
  }
}

// ---------------------------------------------------------------------------
// 3. postBlindsAndAntes
// ---------------------------------------------------------------------------

export function postBlindsAndAntes(
  inputState: TournamentState,
  options?: { deck?: TournamentCard[]; rngScope?: string },
): TournamentState {
  if (inputState.tournamentComplete) return inputState

  const escalated = advanceBlindLevelIfNeeded(inputState)
  const activeSeatIndices = escalated.seats
    .filter((s) => !s.eliminated && s.chips > 0)
    .map((s) => s.seatIndex)

  if (activeSeatIndices.length < 2) {
    return eliminateBustedSeats(escalated)
  }

  const level = getCurrentBlindLevel(escalated)
  const nextHandNumber = escalated.handNumber + 1
  const nextHandsAtLevel = escalated.handsAtCurrentLevel + 1

  // Rotate dealer button clockwise to next active seat
  const clockwiseFromPrevBtn = getClockwiseActiveSeats(
    escalated.seats,
    escalated.dealerSeatIndex,
    (s) => !s.eliminated && s.chips > 0,
  )
  const nextDealerSeatIndex = clockwiseFromPrevBtn[0] ?? activeSeatIndices[0]

  // Standard Hold'em blind rotation (Heads-Up: BTN posts SB, opponent posts BB)
  const afterDealer = getClockwiseActiveSeats(
    escalated.seats,
    nextDealerSeatIndex,
    (s) => !s.eliminated && s.chips > 0 && s.seatIndex !== nextDealerSeatIndex,
  )
  const isHeadsUp = activeSeatIndices.length === 2
  const sbSeatIndex = isHeadsUp ? nextDealerSeatIndex : afterDealer[0]
  const bbSeatIndex = isHeadsUp ? afterDealer[0] : afterDealer[1]

  const deck = options?.deck
    ? [...options.deck]
    : createShuffledTournamentDeck(
        options?.rngScope ?? `poker-sng:${escalated.tournamentId}:hand:${nextHandNumber}`,
      )

  let pot = 0
  let antePot = 0

  let seats: TournamentSeat[] = escalated.seats.map((seat) => {
    if (seat.eliminated || seat.chips <= 0) {
      return {
        ...seat,
        cards: [],
        folded: true,
        allIn: false,
        currentBet: 0,
        totalContribution: 0,
        blindTag: null,
        handName: undefined,
        isWinner: false,
        lastAction: seat.finishRank ? `BUST #${seat.finishRank}` : 'BUST',
      }
    }

    const handStartChips = seat.chips
    const antePaid = Math.min(seat.chips, level.ante)
    const remainingAfterAnte = seat.chips - antePaid
    pot += antePaid
    antePot += antePaid

    const cards = [deck.shift()!, deck.shift()!]
    return {
      ...seat,
      chips: remainingAfterAnte,
      handStartChips,
      cards,
      folded: false,
      allIn: remainingAfterAnte === 0,
      currentBet: 0,
      totalContribution: antePaid,
      blindTag: null,
      handName: undefined,
      isWinner: false,
      lastAction: remainingAfterAnte === 0 ? `ALL-IN ${antePaid}` : `ANTE ${antePaid}`,
    }
  })

  // Post Small Blind
  let sbPaid = 0
  seats = seats.map((seat) => {
    if (seat.seatIndex !== sbSeatIndex) return seat
    sbPaid = Math.min(seat.chips, level.sb)
    const rem = seat.chips - sbPaid
    pot += sbPaid
    return {
      ...seat,
      chips: rem,
      currentBet: sbPaid,
      totalContribution: seat.totalContribution + sbPaid,
      allIn: rem === 0,
      blindTag: isHeadsUp ? 'BTN/SB' : 'SB',
      lastAction: rem === 0 ? `ALL-IN ${seat.totalContribution + sbPaid}` : `SB ${sbPaid}`,
    }
  })

  // Post Big Blind
  let bbPaid = 0
  seats = seats.map((seat) => {
    if (seat.seatIndex !== bbSeatIndex) return seat
    bbPaid = Math.min(seat.chips, level.bb)
    const rem = seat.chips - bbPaid
    pot += bbPaid
    return {
      ...seat,
      chips: rem,
      currentBet: bbPaid,
      totalContribution: seat.totalContribution + bbPaid,
      allIn: rem === 0,
      blindTag: 'BB',
      lastAction: rem === 0 ? `ALL-IN ${seat.totalContribution + bbPaid}` : `BB ${bbPaid}`,
    }
  })

  seats = assignSeatPositions(seats, nextDealerSeatIndex)

  const currentBet = Math.max(sbPaid, bbPaid)
  const firstToAct = findNextActionableSeat(seats, bbSeatIndex, currentBet, [])
  const flags = derivePhaseFlags(activeSeatIndices.length, false)

  const nextState: TournamentState = {
    ...escalated,
    seats,
    handNumber: nextHandNumber,
    handsAtCurrentLevel: nextHandsAtLevel,
    dealerSeatIndex: nextDealerSeatIndex,
    sbSeatIndex,
    bbSeatIndex,
    street: 'preflop',
    board: [],
    deck,
    pot,
    antePot,
    currentBet,
    minRaise: level.bb,
    raisesThisStreet: 0,
    activeSeatIndex: firstToAct,
    actedThisStreet: [],
    activePlayersCount: activeSeatIndices.length,
    ...flags,
    lastShowdownSummary: null,
    statusMessage: escalated.blindJustEscalated
      ? `Hand #${nextHandNumber} · BLINDS UP L${level.level} (${level.sb}/${level.bb} · Ante ${level.ante})`
      : `Hand #${nextHandNumber} · L${level.level} ${level.sb}/${level.bb} (Ante ${level.ante})`,
    actionLog: [
      `Hand #${nextHandNumber} dealt · Blinds ${level.sb}/${level.bb} · Ante ${level.ante}`,
      ...escalated.actionLog,
    ].slice(0, 24),
  }

  // If blind/ante posting already left <= 1 non-all-in player with bets matched, run out to showdown
  if (firstToAct === null) {
    return runoutToShowdown(nextState)
  }

  return nextState
}

// ---------------------------------------------------------------------------
// 4. computeSidePotsAndPayouts
// ---------------------------------------------------------------------------

export function computeSidePotsAndPayouts(
  contributions: readonly SidePotSeatInput[],
  dealerSeatIndex = HERO_SEAT_INDEX,
): SidePotResolution {
  const positive = contributions.filter((c) => c.totalContribution > 0)
  const totalPot = positive.reduce((sum, c) => sum + Math.round(c.totalContribution), 0)
  const payoutBySeat: Record<number, number> = {}

  if (totalPot <= 0) {
    return { pots: [], totalPot: 0, payoutBySeat }
  }

  const levels = Array.from(
    new Set(positive.map((c) => Math.round(c.totalContribution))),
  ).sort((a, b) => a - b)

  interface RawSlice {
    amount: number
    capPerSeat: number
    eligibleSeatIndices: number[]
  }

  const rawSlices: RawSlice[] = []
  let prevCap = 0

  for (const cap of levels) {
    const band = cap - prevCap
    if (band <= 0) continue

    const contributorsAtCap = positive.filter((c) => Math.round(c.totalContribution) >= cap)
    const sliceAmount = band * contributorsAtCap.length
    const eligible = contributorsAtCap
      .filter((c) => !c.folded)
      .map((c) => c.seatIndex)
      .sort((a, b) => a - b)

    if (sliceAmount > 0) {
      const prev = rawSlices[rawSlices.length - 1]
      const sameEligible =
        prev &&
        prev.eligibleSeatIndices.length === eligible.length &&
        prev.eligibleSeatIndices.every((idx, i) => idx === eligible[i])

      if (sameEligible) {
        prev.amount += sliceAmount
        prev.capPerSeat = cap
      } else {
        rawSlices.push({
          amount: sliceAmount,
          capPerSeat: cap,
          eligibleSeatIndices: eligible,
        })
      }
    }
    prevCap = cap
  }

  // Fallback if dead-money slice had no non-folded contributors (shouldn't happen normally; assign to all non-folded)
  const allNonFolded = positive
    .filter((c) => !c.folded)
    .map((c) => c.seatIndex)
    .sort((a, b) => a - b)

  const scoreBySeat = new Map<number, number>()
  for (const c of contributions) {
    scoreBySeat.set(c.seatIndex, c.handScore ?? 0)
  }

  // Clockwise order from dealer for odd-chip tie-break (standard poker rule)
  const clockwiseOrder = (seatIdx: number) =>
    (seatIdx - dealerSeatIndex - 1 + TOTAL_SEATS * 2) % TOTAL_SEATS

  const pots: SidePotSlice[] = rawSlices.map((slice, potIndex) => {
    const eligible =
      slice.eligibleSeatIndices.length > 0 ? slice.eligibleSeatIndices : allNonFolded

    let winnerSeatIndices: number[] = []
    if (eligible.length === 1) {
      winnerSeatIndices = [eligible[0]]
    } else if (eligible.length > 1) {
      let bestScore = -Infinity
      for (const idx of eligible) {
        const s = scoreBySeat.get(idx) ?? 0
        if (s > bestScore) {
          bestScore = s
          winnerSeatIndices = [idx]
        } else if (s === bestScore) {
          winnerSeatIndices.push(idx)
        }
      }
      winnerSeatIndices.sort((a, b) => clockwiseOrder(a) - clockwiseOrder(b))
    }

    const slicePayout: Record<number, number> = {}
    if (winnerSeatIndices.length > 0) {
      const baseShare = Math.floor(slice.amount / winnerSeatIndices.length)
      let remainder = slice.amount - baseShare * winnerSeatIndices.length
      for (const idx of winnerSeatIndices) {
        const extra = remainder > 0 ? 1 : 0
        if (remainder > 0) remainder -= 1
        const awarded = baseShare + extra
        slicePayout[idx] = awarded
        payoutBySeat[idx] = (payoutBySeat[idx] ?? 0) + awarded
      }
    }

    return {
      potIndex,
      amount: slice.amount,
      capPerSeat: slice.capPerSeat,
      eligibleSeatIndices: eligible,
      winnerSeatIndices,
      payoutBySeat: slicePayout,
    }
  })

  return { pots, totalPot, payoutBySeat }
}

// ---------------------------------------------------------------------------
// 5. eliminateBustedSeats
// ---------------------------------------------------------------------------

export function eliminateBustedSeats(state: TournamentState): TournamentState {
  const alreadyEliminatedCount = state.seats.filter((s) => s.eliminated).length
  const newlyBusted = state.seats
    .filter((s) => !s.eliminated && s.chips <= 0)
    // Standard tournament tie-break: smaller starting stack on the bust hand gets the worse (higher) rank first
    .sort((a, b) => a.handStartChips - b.handStartChips || b.seatIndex - a.seatIndex)

  let nextRankToAssign = TOTAL_SEATS - alreadyEliminatedCount
  const bustMap = new Map<number, { finishRank: number; payoutGc: number }>()
  const newlyEliminatedOrder: number[] = []
  const newlyEliminatedMeta: ShowdownSummary['eliminatedThisHand'] = []

  for (const busted of newlyBusted) {
    const rank = Math.max(1, nextRankToAssign)
    nextRankToAssign -= 1
    const payoutGc = getPayoutForRank(state.tier, rank)
    bustMap.set(busted.seatIndex, { finishRank: rank, payoutGc })
    newlyEliminatedOrder.push(busted.seatIndex)
    newlyEliminatedMeta.push({
      seatIndex: busted.seatIndex,
      name: busted.name,
      finishRank: rank,
      payoutGc,
    })
  }

  let updatedSeats = state.seats.map((seat) => {
    const info = bustMap.get(seat.seatIndex)
    if (!info) return seat
    return {
      ...seat,
      chips: 0,
      eliminated: true,
      folded: true,
      allIn: false,
      finishRank: info.finishRank,
      payoutGc: info.payoutGc,
      lastAction: `BUST #${info.finishRank}`,
    }
  })

  const remainingActive = updatedSeats.filter((s) => !s.eliminated)
  let tournamentComplete = state.tournamentComplete
  let winnerSeatIndex = state.winnerSeatIndex

  if (remainingActive.length === 1) {
    const champ = remainingActive[0]
    tournamentComplete = true
    winnerSeatIndex = champ.seatIndex
    const firstPrize = getPayoutForRank(state.tier, 1)
    updatedSeats = updatedSeats.map((seat) =>
      seat.seatIndex === champ.seatIndex
        ? {
            ...seat,
            finishRank: 1,
            payoutGc: firstPrize,
            isWinner: true,
            lastAction: 'CHAMPION #1',
          }
        : seat,
    )
  } else if (remainingActive.length === 0) {
    tournamentComplete = true
  }

  const heroSeat = updatedSeats[HERO_SEAT_INDEX]
  const heroFinished = Boolean(heroSeat?.eliminated || tournamentComplete)
  const activeCount = tournamentComplete
    ? remainingActive.length
    : updatedSeats.filter((s) => !s.eliminated).length
  const flags = derivePhaseFlags(activeCount, tournamentComplete)

  const extraLogs: string[] = []
  for (const elim of newlyEliminatedMeta) {
    extraLogs.push(
      `${elim.name} eliminated in #${elim.finishRank}${elim.payoutGc > 0 ? ` (+${elim.payoutGc.toLocaleString('en-US')} GC)` : ''}`,
    )
  }
  if (tournamentComplete && winnerSeatIndex !== null) {
    const winner = updatedSeats[winnerSeatIndex]
    extraLogs.unshift(
      `🏆 ${winner.name} wins ${state.tier.name} for ${winner.payoutGc.toLocaleString('en-US')} GC!`,
    )
  } else if (flags.isBubble && !state.isBubble) {
    extraLogs.unshift('🫧 MONEY BUBBLE! 4 players left — Top 3 earn Practice GC prizes!')
  } else if (flags.isHeadsUp && !state.isHeadsUp) {
    extraLogs.unshift('⚔️ HEADS-UP FINALE! 2 players battle for the 1st-place Championship!')
  }

  const updatedSummary = state.lastShowdownSummary
    ? {
        ...state.lastShowdownSummary,
        eliminatedThisHand: newlyEliminatedMeta,
      }
    : null

  return {
    ...state,
    seats: updatedSeats,
    activePlayersCount: activeCount,
    ...flags,
    heroFinished,
    tournamentComplete,
    winnerSeatIndex,
    eliminatedOrder: [...state.eliminatedOrder, ...newlyEliminatedOrder],
    lastShowdownSummary: updatedSummary,
    actionLog: [...extraLogs, ...state.actionLog].slice(0, 24),
  }
}

// ---------------------------------------------------------------------------
// 6. computeHeroIcmEquity (wrapping calculateIcm from ./pokerGto)
// ---------------------------------------------------------------------------

export function computeHeroIcmEquity(state: TournamentState): HeroIcmEquity {
  const hero = state.seats[HERO_SEAT_INDEX]
  const level = getCurrentBlindLevel(state)
  const heroBbStack = round2(hero.chips / Math.max(1, level.bb))

  // If Hero already has a locked finish rank (busted or won 1st), return exact locked payout
  if (hero.finishRank !== null) {
    const lockedGc = hero.payoutGc
    const sharePct =
      state.tier.prizePoolGc > 0 ? round2((lockedGc / state.tier.prizePoolGc) * 100) : 0
    const totalChips = state.seats.reduce((sum, s) => sum + s.chips, 0)
    const heroChipPct = totalChips > 0 ? round2((hero.chips / totalChips) * 100) : 0
    return {
      heroSeatIndex: HERO_SEAT_INDEX,
      heroChips: hero.chips,
      heroBbStack,
      heroGcEv: lockedGc,
      heroPrizeSharePct: sharePct,
      heroChipPct,
      heroIcmDiffGc: round2(lockedGc - (heroChipPct / 100) * state.tier.prizePoolGc),
      totalPrizePoolGc: state.tier.prizePoolGc,
      allSeatEquities: state.seats.map((s) => ({
        seatIndex: s.seatIndex,
        name: s.name,
        chips: s.chips,
        icmGc: s.finishRank !== null ? s.payoutGc : 0,
        icmPct:
          s.finishRank !== null && state.tier.prizePoolGc > 0
            ? round2((s.payoutGc / state.tier.prizePoolGc) * 100)
            : 0,
        chipPct: totalChips > 0 ? round2((s.chips / totalChips) * 100) : 0,
      })),
    }
  }

  // Include active chips + current hand contribution if hand is mid-flight so ICM stays smooth
  const effectiveStacks = state.seats.map((s) =>
    s.eliminated ? 0 : Math.max(0, s.chips + (state.street !== 'idle' && state.street !== 'showdown' && !s.folded ? s.totalContribution : 0)),
  )
  const fallbackStacks = effectiveStacks.some((x) => x > 0)
    ? effectiveStacks
    : state.seats.map((s) => (s.eliminated ? 0 : s.chips))

  const icm = calculateIcm(fallbackStacks, [...state.tier.payoutsGc])
  const heroPlayer = icm.players[HERO_SEAT_INDEX]

  return {
    heroSeatIndex: HERO_SEAT_INDEX,
    heroChips: hero.chips,
    heroBbStack,
    heroGcEv: heroPlayer?.icmEquity ?? 0,
    heroPrizeSharePct: heroPlayer?.icmPct ?? 0,
    heroChipPct: heroPlayer?.chipPct ?? 0,
    heroIcmDiffGc: heroPlayer?.icmDiff ?? 0,
    totalPrizePoolGc: state.tier.prizePoolGc,
    allSeatEquities: state.seats.map((seat, idx) => {
      const p = icm.players[idx]
      return {
        seatIndex: seat.seatIndex,
        name: seat.name,
        chips: seat.chips,
        icmGc: p?.icmEquity ?? 0,
        icmPct: p?.icmPct ?? 0,
        chipPct: p?.chipPct ?? 0,
      }
    }),
  }
}

// ---------------------------------------------------------------------------
// 7. Hand Strength Scoring & decideTournamentAiAction
// ---------------------------------------------------------------------------

/** Returns a calibrated 0..1 preflop strength score for any 2-card starting hand. */
export function scorePreflopStrength(cards: readonly TournamentCard[]): number {
  if (cards.length < 2) return 0.2
  const r1 = rankVal(cards[0].rank)
  const r2 = rankVal(cards[1].rank)
  const hi = Math.max(r1, r2)
  const lo = Math.min(r1, r2)
  const suited = cards[0].suit === cards[1].suit
  const gap = hi - lo

  if (hi === lo) {
    // Pocket pairs: 22 ~ 0.56, 77 ~ 0.72, TT ~ 0.84, AA ~ 1.00
    return Math.min(1, 0.56 + ((hi - 2) / 12) * 0.44)
  }

  // Unpaired starting hands
  let score = ((hi - 2) * 1.55 + (lo - 2) * 0.82) / 28.5
  if (suited) score += 0.1
  if (gap === 1) score += 0.06
  else if (gap === 2) score += 0.03
  if (hi === 14 && lo >= 10) score += 0.09
  if (hi === 13 && lo >= 11) score += 0.05
  return Math.max(0.05, Math.min(0.96, score))
}

function detectPostflopDrawBonus(
  cards: readonly TournamentCard[],
  board: readonly TournamentCard[],
): number {
  if (board.length < 3 || board.length >= 5) return 0
  const all = [...cards, ...board]
  const suitCount = new Map<TournamentSuit, number>()
  const heroSuitCount = new Map<TournamentSuit, number>()
  for (const c of all) suitCount.set(c.suit, (suitCount.get(c.suit) ?? 0) + 1)
  for (const c of cards) heroSuitCount.set(c.suit, (heroSuitCount.get(c.suit) ?? 0) + 1)

  let bonus = 0
  for (const [suit, cnt] of suitCount.entries()) {
    if (cnt === 4 && (heroSuitCount.get(suit) ?? 0) >= 1) {
      bonus += 0.17
      break
    }
  }

  // Open-ended straight draw check
  const uniq = Array.from(new Set(all.map((c) => rankVal(c.rank))))
  const heroRanks = new Set(cards.map((c) => rankVal(c.rank)))
  if (uniq.includes(14)) uniq.push(1)
  for (let start = 2; start <= 10; start++) {
    let hits = 0
    let heroUsed = false
    for (let v = start; v < start + 4; v++) {
      if (uniq.includes(v)) {
        hits += 1
        if (heroRanks.has(v)) heroUsed = true
      }
    }
    if (hits === 4 && heroUsed) {
      bonus += 0.13
      break
    }
  }
  return Math.min(0.28, bonus)
}

function scorePostflopStrength(
  cards: readonly TournamentCard[],
  board: readonly TournamentCard[],
): number {
  if (cards.length < 2 || board.length < 3) return scorePreflopStrength(cards)
  const evalHand = evaluateSevenCardHand([...cards, ...board])
  const boardVals = board.map((c) => rankVal(c.rank)).sort((a, b) => b - a)
  const heroVals = cards.map((c) => rankVal(c.rank)).sort((a, b) => b - a)
  const topBoard = boardVals[0] ?? 10
  const drawBonus = detectPostflopDrawBonus(cards, board)

  if (evalHand.category >= 4) return 0.96
  if (evalHand.category === 3) return 0.9
  if (evalHand.category === 2) return 0.82
  if (evalHand.category === 1) {
    // Distinguish overpair / top pair / middle pair / board pair
    const boardCounts = new Map<number, number>()
    for (const v of boardVals) boardCounts.set(v, (boardCounts.get(v) ?? 0) + 1)
    const isPocket = heroVals[0] === heroVals[1]
    if (isPocket && heroVals[0] > topBoard) return Math.min(0.88, 0.78 + drawBonus * 0.3)
    const heroPairedRank = heroVals.find((r) => (boardCounts.get(r) ?? 0) === 1)
    if (heroPairedRank === topBoard) {
      const kicker = heroVals.find((r) => r !== heroPairedRank) ?? heroVals[1]
      return Math.min(0.84, (kicker >= 11 ? 0.72 : 0.63) + drawBonus * 0.35)
    }
    if (heroPairedRank !== undefined) {
      return Math.min(0.75, 0.52 + drawBonus * 0.5)
    }
    // Paired board only -> effectively high card
    return Math.min(0.62, 0.25 + (heroVals[0] >= 14 ? 0.08 : 0) + drawBonus)
  }

  // High card
  const overcards = heroVals.filter((r) => r > topBoard).length
  return Math.min(0.65, 0.16 + overcards * 0.05 + drawBonus)
}

export function decideTournamentAiAction(
  seat: TournamentSeat,
  context: TournamentAiContext,
): TournamentAiDecision {
  const profile = seat.archetype ?? AI_ARCHETYPES[0]
  const safeBb = Math.max(1, context.bigBlind)
  const stack = Math.max(0, seat.chips)
  const toCall = Math.max(0, Math.min(stack, context.toCall))
  const stackBb = stack / safeBb
  const potOdds = toCall > 0 ? toCall / Math.max(1, context.pot + toCall) : 0
  const roll = nextFloat(
    context.rngScope ?? `poker-sng:ai:${seat.id}:${context.street}:${context.pot}:${toCall}`,
  )
  const roll2 = nextFloat(
    `${context.rngScope ?? `poker-sng:ai:${seat.id}:${context.street}`}:sizing`,
  )

  if (stack <= 0) {
    return { action: 'check', amount: 0, reason: 'Already all-in' }
  }

  // Positional widen factor (BTN/CO/SB play wider than UTG/MP)
  const posBonus =
    context.isHeadsUp
      ? 0.14
      : context.position === 'BTN'
        ? 0.1
        : context.position === 'CO' || context.position === 'SB'
          ? 0.06
          : context.position === 'BB'
            ? 0.04
            : -0.04

  // ICM bubble tightening for survival (unless super-loose maniac)
  const bubbleTax = context.isBubble ? (profile.aggression > 0.78 ? 0.01 : 0.06) : 0
  const raisesCapped = (context.raisesThisStreet ?? 0) >= 3

  // -------------------------------------------------------------------------
  // PREFLOP DECISION TREE (including Short-Stack Push/Fold)
  // -------------------------------------------------------------------------
  if (context.street === 'preflop') {
    const strength = scorePreflopStrength(seat.cards)
    const effectiveStrength = Math.max(0, Math.min(1, strength + posBonus - bubbleTax))

    // Short-Stack Push/Fold Mode (<= archetype.shortStackShoveBb)
    if (stackBb <= profile.shortStackShoveBb) {
      const shoveThreshold =
        toCall > safeBb
          ? Math.max(0.46, 0.72 - profile.vpip * 0.45 + bubbleTax)
          : Math.max(0.32, 0.64 - profile.vpip * 0.55 - (stackBb <= 6 ? 0.1 : 0) + bubbleTax)

      if (effectiveStrength >= shoveThreshold || (roll < profile.bluffFreq * 0.35 && toCall <= safeBb)) {
        return {
          action: 'all-in',
          amount: stack,
          raiseTo: seat.currentBet + stack,
          reason: `Short-stack (${stackBb.toFixed(1)} BB) push/fold shove`,
        }
      }
      if (toCall === 0) {
        return { action: 'check', amount: 0, reason: 'Short-stack BB check' }
      }
      // Pot-committed call when facing a tiny residual call
      if (toCall <= stack * 0.2 && effectiveStrength >= 0.38) {
        return {
          action: toCall >= stack ? 'all-in' : 'call',
          amount: toCall,
          reason: 'Pot-committed short-stack defend',
        }
      }
      return { action: 'fold', amount: 0, reason: 'Short-stack push/fold fold' }
    }

    // Standard Preflop Play (> shortStackShoveBb)
    const openThreshold = Math.max(0.28, 0.74 - profile.vpip * 0.85)
    const raiseThreshold = Math.max(0.36, 0.82 - profile.pfr * 0.85)
    const facingRaise = context.currentBet > safeBb * 1.15

    if (!facingRaise) {
      // Unopened or limped pot
      if (effectiveStrength >= raiseThreshold && !raisesCapped) {
        const mult = context.isHeadsUp ? 2.2 : 2.2 + (roll2 > 0.55 ? 0.6 : 0)
        const desiredTotal = Math.max(
          context.currentBet + context.minRaise,
          Math.round((safeBb * mult) / 25) * 25,
        )
        const needed = desiredTotal - seat.currentBet
        if (needed >= stack * 0.72) {
          return {
            action: 'all-in',
            amount: stack,
            raiseTo: seat.currentBet + stack,
            reason: `${profile.shortTag} preflop jam`,
          }
        }
        return {
          action: 'raise',
          amount: Math.min(stack, Math.max(toCall + context.minRaise, needed)),
          raiseTo: seat.currentBet + Math.min(stack, Math.max(toCall + context.minRaise, needed)),
          reason: `${profile.shortTag} open raise`,
        }
      }

      if (effectiveStrength >= openThreshold) {
        // Aggressive archetypes prefer raising; Calling Stations limp/call
        if (roll < profile.aggression * 0.7 && !raisesCapped && toCall < stack) {
          const desiredTotal = Math.max(
            context.currentBet + context.minRaise,
            Math.round((safeBb * 2.2) / 25) * 25,
          )
          const needed = Math.min(stack, desiredTotal - seat.currentBet)
          return {
            action: needed >= stack ? 'all-in' : 'raise',
            amount: needed,
            raiseTo: seat.currentBet + needed,
            reason: `${profile.shortTag} steal raise`,
          }
        }
        if (toCall === 0) return { action: 'check', amount: 0, reason: 'BB option check' }
        return {
          action: toCall >= stack ? 'all-in' : 'call',
          amount: toCall,
          reason: `${profile.shortTag} preflop call`,
        }
      }

      // Occasional bluff-steal from late position
      if (roll < profile.bluffFreq * 0.45 && posBonus >= 0.06 && !raisesCapped && !context.isBubble) {
        const desiredTotal = Math.max(context.currentBet + context.minRaise, Math.round(safeBb * 2.2))
        const needed = Math.min(stack, desiredTotal - seat.currentBet)
        return {
          action: needed >= stack ? 'all-in' : 'raise',
          amount: needed,
          raiseTo: seat.currentBet + needed,
          reason: `${profile.shortTag} late-position steal`,
        }
      }

      if (toCall === 0) return { action: 'check', amount: 0, reason: 'BB free check' }
      return { action: 'fold', amount: 0, reason: 'Below preflop VPIP range' }
    }

    // Facing a preflop raise / 3-bet / shove
    const pressurePenalty = Math.min(0.24, potOdds * 0.45)
    const threeBetThreshold = Math.max(0.68, 0.92 - profile.aggression * 0.22 + bubbleTax)
    const callThreshold = Math.max(
      0.34,
      0.66 - profile.vpip * 0.55 + pressurePenalty + bubbleTax,
    )

    if (effectiveStrength >= threeBetThreshold && !raisesCapped && !context.facingAllIn && stack > toCall + context.minRaise) {
      const target = Math.max(
        context.currentBet + context.minRaise,
        Math.round((context.currentBet * 2.6) / 25) * 25,
      )
      const needed = target - seat.currentBet
      if (needed >= stack * 0.65) {
        return {
          action: 'all-in',
          amount: stack,
          raiseTo: seat.currentBet + stack,
          reason: `${profile.shortTag} premium 3-bet jam`,
        }
      }
      return {
        action: 'raise',
        amount: needed,
        raiseTo: seat.currentBet + needed,
        reason: `${profile.shortTag} value 3-bet`,
      }
    }

    if (effectiveStrength >= callThreshold || (profile.vpip >= 0.45 && potOdds < 0.28 && effectiveStrength >= 0.36)) {
      return {
        action: toCall >= stack ? 'all-in' : 'call',
        amount: toCall,
        reason: `${profile.shortTag} defends vs raise`,
      }
    }

    if (toCall === 0) return { action: 'check', amount: 0, reason: 'Free check' }
    return { action: 'fold', amount: 0, reason: 'Folds to preflop pressure' }
  }

  // -------------------------------------------------------------------------
  // POSTFLOP DECISION TREE (Flop / Turn / River)
  // -------------------------------------------------------------------------
  const postStrength = scorePostflopStrength(seat.cards, context.board)

  if (toCall === 0) {
    // Checked to AI: value bet, semi-bluff, or check
    const valueBetThreshold = 0.66 - profile.aggression * 0.14
    const wantsValueBet = postStrength >= valueBetThreshold
    const wantsBluff = postStrength < 0.5 && roll < profile.bluffFreq * (context.isBubble ? 0.6 : 1)

    if ((wantsValueBet || wantsBluff) && !raisesCapped) {
      const potFraction = postStrength >= 0.8 ? 0.65 : roll2 > 0.5 ? 0.5 : 0.33
      const rawBet = Math.max(context.minRaise, Math.round((context.pot * potFraction) / 25) * 25)
      if (rawBet >= stack * 0.72) {
        return {
          action: 'all-in',
          amount: stack,
          raiseTo: seat.currentBet + stack,
          reason: wantsValueBet ? `${profile.shortTag} value shove` : `${profile.shortTag} bluff shove`,
        }
      }
      return {
        action: 'raise',
        amount: Math.min(stack, rawBet),
        raiseTo: seat.currentBet + Math.min(stack, rawBet),
        reason: wantsValueBet ? `${profile.shortTag} value c-bet` : `${profile.shortTag} stab bluff`,
      }
    }
    return { action: 'check', amount: 0, reason: `${profile.shortTag} checks back` }
  }

  // Facing a postflop bet
  const raiseThreshold = Math.max(0.72, 0.9 - profile.aggression * 0.16 + bubbleTax)
  const callThreshold = Math.max(
    0.26,
    potOdds + 0.16 - (profile.vpip - 0.25) * 0.45 + bubbleTax,
  )

  if (
    postStrength >= raiseThreshold &&
    !raisesCapped &&
    !context.facingAllIn &&
    stack > toCall + context.minRaise &&
    roll < 0.3 + profile.aggression * 0.65
  ) {
    const raiseTarget = Math.max(
      context.currentBet + context.minRaise,
      Math.round((context.currentBet * 2.4) / 25) * 25,
    )
    const needed = raiseTarget - seat.currentBet
    if (needed >= stack * 0.65) {
      return {
        action: 'all-in',
        amount: stack,
        raiseTo: seat.currentBet + stack,
        reason: `${profile.shortTag} postflop value jam`,
      }
    }
    return {
      action: 'raise',
      amount: needed,
      raiseTo: seat.currentBet + needed,
      reason: `${profile.shortTag} postflop raise`,
    }
  }

  if (postStrength >= callThreshold) {
    return {
      action: toCall >= stack ? 'all-in' : 'call',
      amount: toCall,
      reason: `${profile.shortTag} postflop call`,
    }
  }

  // Occasional check-raise / float bluff from maniacs
  if (
    roll < profile.bluffFreq * 0.28 &&
    !raisesCapped &&
    !context.facingAllIn &&
    stack > toCall + context.minRaise * 2 &&
    !context.isBubble
  ) {
    const raiseTarget = context.currentBet + Math.max(context.minRaise, Math.round(context.pot * 0.5))
    const needed = Math.min(stack, raiseTarget - seat.currentBet)
    return {
      action: needed >= stack ? 'all-in' : 'raise',
      amount: needed,
      raiseTo: seat.currentBet + needed,
      reason: `${profile.shortTag} semi-bluff raise`,
    }
  }

  return { action: 'fold', amount: 0, reason: `${profile.shortTag} folds vs bet` }
}

// ---------------------------------------------------------------------------
// 8. Showdown & Street Progression Engine
// ---------------------------------------------------------------------------

export function resolveTournamentShowdown(state: TournamentState): TournamentState {
  const nonFolded = state.seats.filter((s) => !s.eliminated && !s.folded)
  if (nonFolded.length === 0) {
    return eliminateBustedSeats({ ...state, street: 'showdown', activeSeatIndex: null })
  }

  // Single survivor win (all other seats folded)
  if (nonFolded.length === 1) {
    const sole = nonFolded[0]
    const totalPot = state.pot
    const seats = state.seats.map((seat) =>
      seat.seatIndex === sole.seatIndex
        ? {
            ...seat,
            chips: seat.chips + totalPot,
            currentBet: 0,
            isWinner: true,
            lastAction: `WON ${totalPot.toLocaleString('en-US')}`,
          }
        : { ...seat, currentBet: 0, isWinner: false },
    )

    const summary: ShowdownSummary = {
      handNumber: state.handNumber,
      reason: 'fold-win',
      totalPot,
      pots: [
        {
          potIndex: 0,
          amount: totalPot,
          capPerSeat: sole.totalContribution,
          eligibleSeatIndices: [sole.seatIndex],
          winnerSeatIndices: [sole.seatIndex],
          payoutBySeat: { [sole.seatIndex]: totalPot },
        },
      ],
      winners: [
        {
          seatIndex: sole.seatIndex,
          name: sole.name,
          amount: totalPot,
          handName: 'Uncontested Pot',
        },
      ],
      eliminatedThisHand: [],
    }

    return eliminateBustedSeats({
      ...state,
      seats,
      pot: 0,
      currentBet: 0,
      street: 'showdown',
      activeSeatIndex: null,
      lastShowdownSummary: summary,
      statusMessage: `${sole.name} collects ${totalPot.toLocaleString('en-US')} chips (all others folded)`,
      actionLog: [
        `${sole.name} won ${totalPot.toLocaleString('en-US')} chips uncontested`,
        ...state.actionLog,
      ].slice(0, 24),
    })
  }

  // Multi-way showdown: evaluate every contender's best 5-of-7 hand
  const evaluated = new Map<number, EvaluatedHand>()
  for (const seat of nonFolded) {
    evaluated.set(seat.seatIndex, evaluateSevenCardHand([...seat.cards, ...state.board]))
  }

  const sidePotInputs: SidePotSeatInput[] = state.seats.map((seat) => {
    const ev = evaluated.get(seat.seatIndex)
    return {
      seatIndex: seat.seatIndex,
      totalContribution: seat.totalContribution,
      folded: seat.eliminated || seat.folded,
      handScore: ev?.score ?? 0,
      handName: ev?.name,
    }
  })

  const resolution = computeSidePotsAndPayouts(sidePotInputs, state.dealerSeatIndex)

  const seats = state.seats.map((seat) => {
    const wonAmount = resolution.payoutBySeat[seat.seatIndex] ?? 0
    const ev = evaluated.get(seat.seatIndex)
    return {
      ...seat,
      chips: seat.chips + wonAmount,
      currentBet: 0,
      handName: seat.eliminated ? undefined : seat.folded ? 'FOLD' : ev?.name,
      isWinner: wonAmount > 0,
      lastAction:
        wonAmount > 0
          ? `WON ${wonAmount.toLocaleString('en-US')}`
          : seat.eliminated
            ? seat.lastAction
            : seat.folded
              ? 'FOLD'
              : ev?.name ?? seat.lastAction,
    }
  })

  const winners = Object.entries(resolution.payoutBySeat)
    .filter(([, amt]) => amt > 0)
    .map(([seatKey, amount]) => {
      const idx = Number(seatKey)
      const seat = seats[idx]
      const ev = evaluated.get(idx)
      return {
        seatIndex: idx,
        name: seat.name,
        amount,
        handName: ev?.name ?? 'Showdown',
      }
    })
    .sort((a, b) => b.amount - a.amount)

  const headline =
    winners.length === 1
      ? `${winners[0].name} wins ${winners[0].amount.toLocaleString('en-US')} with ${winners[0].handName}`
      : winners.map((w) => `${w.name} (+${w.amount.toLocaleString('en-US')})`).join(' · ')

  const summary: ShowdownSummary = {
    handNumber: state.handNumber,
    reason: 'showdown',
    totalPot: resolution.totalPot,
    pots: resolution.pots,
    winners,
    eliminatedThisHand: [],
  }

  return eliminateBustedSeats({
    ...state,
    seats,
    pot: 0,
    currentBet: 0,
    street: 'showdown',
    activeSeatIndex: null,
    lastShowdownSummary: summary,
    statusMessage: `Showdown · ${headline}`,
    actionLog: [`Showdown: ${headline}`, ...state.actionLog].slice(0, 24),
  })
}

function runoutToShowdown(state: TournamentState): TournamentState {
  const deck = [...state.deck]
  const board = [...state.board]
  while (board.length < 5 && deck.length > 0) {
    board.push(deck.shift()!)
  }
  return resolveTournamentShowdown({
    ...state,
    deck,
    board,
  })
}

function advanceStreetOrShowdown(state: TournamentState): TournamentState {
  const nonFolded = state.seats.filter((s) => !s.eliminated && !s.folded)
  if (nonFolded.length <= 1) {
    return resolveTournamentShowdown(state)
  }

  if (state.street === 'river') {
    return resolveTournamentShowdown(state)
  }

  const nonAllIn = nonFolded.filter((s) => !s.allIn && s.chips > 0)
  if (nonAllIn.length <= 1) {
    return runoutToShowdown(state)
  }

  const deck = [...state.deck]
  const board = [...state.board]
  let nextStreet: TournamentStreet = 'flop'

  if (state.street === 'preflop') {
    board.push(deck.shift()!, deck.shift()!, deck.shift()!)
    nextStreet = 'flop'
  } else if (state.street === 'flop') {
    board.push(deck.shift()!)
    nextStreet = 'turn'
  } else if (state.street === 'turn') {
    board.push(deck.shift()!)
    nextStreet = 'river'
  }

  const level = getCurrentBlindLevel(state)
  const resetSeats = state.seats.map((seat) => ({
    ...seat,
    currentBet: 0,
    lastAction: seat.eliminated
      ? seat.lastAction
      : seat.folded
        ? 'FOLD'
        : seat.allIn
          ? 'ALL-IN'
          : '—',
  }))

  // Postflop first-to-act: in Heads-Up, BB acts first; 3+, first active seat clockwise after BTN
  const firstToAct = state.isHeadsUp && state.bbSeatIndex !== null
    ? !resetSeats[state.bbSeatIndex].folded && !resetSeats[state.bbSeatIndex].allIn && resetSeats[state.bbSeatIndex].chips > 0
      ? state.bbSeatIndex
      : findNextActionableSeat(resetSeats, state.dealerSeatIndex, 0, [])
    : findNextActionableSeat(resetSeats, state.dealerSeatIndex, 0, [])

  const nextState: TournamentState = {
    ...state,
    seats: resetSeats,
    deck,
    board,
    street: nextStreet,
    currentBet: 0,
    minRaise: level.bb,
    raisesThisStreet: 0,
    activeSeatIndex: firstToAct,
    actedThisStreet: [],
    statusMessage: `${nextStreet.toUpperCase()} dealt · Pot ${state.pot.toLocaleString('en-US')}`,
  }

  if (firstToAct === null) {
    return runoutToShowdown(nextState)
  }

  return nextState
}

// ---------------------------------------------------------------------------
// 9. applyTournamentAction & Step Helpers
// ---------------------------------------------------------------------------

export function applyTournamentAction(
  state: TournamentState,
  seatIndex: number,
  input: TournamentActionInput,
): TournamentState {
  if (
    state.street === 'idle' ||
    state.street === 'showdown' ||
    state.tournamentComplete ||
    state.activeSeatIndex !== seatIndex
  ) {
    return state
  }

  const actor = state.seats[seatIndex]
  if (!actor || actor.eliminated || actor.folded || actor.allIn) return state

  const toCall = Math.max(0, state.currentBet - actor.currentBet)
  let action = input.action

  // Guard against illegal check when facing a bet
  if (action === 'check' && toCall > 0) {
    action = 'call'
  }
  // Guard against folding when checking is free
  if (action === 'fold' && toCall === 0) {
    action = 'check'
  }

  let chipsAdded = 0
  let nextCurrentBet = state.currentBet
  let nextMinRaise = state.minRaise
  let nextRaisesThisStreet = state.raisesThisStreet
  let nextActed = [...state.actedThisStreet]
  let folded = false
  let allIn = false
  let label = 'CHECK'

  if (action === 'fold') {
    folded = true
    label = 'FOLD'
    nextActed.push(seatIndex)
  } else if (action === 'check') {
    label = 'CHECK'
    nextActed.push(seatIndex)
  } else if (action === 'call') {
    chipsAdded = Math.min(actor.chips, toCall)
    allIn = chipsAdded >= actor.chips
    label = allIn
      ? `ALL-IN ${(actor.currentBet + chipsAdded).toLocaleString('en-US')}`
      : `CALL ${chipsAdded.toLocaleString('en-US')}`
    nextActed.push(seatIndex)
  } else if (action === 'all-in') {
    chipsAdded = actor.chips
    allIn = true
    const newSeatBet = actor.currentBet + chipsAdded
    if (newSeatBet > state.currentBet) {
      const raiseDelta = newSeatBet - state.currentBet
      nextCurrentBet = newSeatBet
      if (raiseDelta >= state.minRaise) nextMinRaise = raiseDelta
      nextRaisesThisStreet += 1
      nextActed = [seatIndex]
    } else {
      nextActed.push(seatIndex)
    }
    label = `ALL-IN ${newSeatBet.toLocaleString('en-US')}`
  } else if (action === 'raise') {
    const minTotalBet = state.currentBet + state.minRaise
    const maxTotalBet = actor.currentBet + actor.chips
    const desiredTotal = Math.min(
      maxTotalBet,
      Math.max(minTotalBet, Math.round(input.raiseTo ?? minTotalBet)),
    )
    chipsAdded = Math.max(0, desiredTotal - actor.currentBet)
    allIn = chipsAdded >= actor.chips
    const newSeatBet = actor.currentBet + chipsAdded
    if (newSeatBet > state.currentBet) {
      const raiseDelta = newSeatBet - state.currentBet
      nextCurrentBet = newSeatBet
      if (raiseDelta >= state.minRaise) nextMinRaise = raiseDelta
      nextRaisesThisStreet += 1
      nextActed = [seatIndex]
    } else {
      nextActed.push(seatIndex)
    }
    label = allIn
      ? `ALL-IN ${newSeatBet.toLocaleString('en-US')}`
      : state.currentBet === 0
        ? `BET ${newSeatBet.toLocaleString('en-US')}`
        : `RAISE ${newSeatBet.toLocaleString('en-US')}`
  }

  const nextSeats = state.seats.map((seat) =>
    seat.seatIndex === seatIndex
      ? {
          ...seat,
          chips: seat.chips - chipsAdded,
          currentBet: seat.currentBet + chipsAdded,
          totalContribution: seat.totalContribution + chipsAdded,
          folded,
          allIn,
          lastAction: label,
        }
      : seat,
  )

  const nextPot = state.pot + chipsAdded
  const logLine = `${actor.name}: ${label}`

  const remainingNonFolded = nextSeats.filter((s) => !s.eliminated && !s.folded)
  if (remainingNonFolded.length <= 1) {
    return resolveTournamentShowdown({
      ...state,
      seats: nextSeats,
      pot: nextPot,
      currentBet: nextCurrentBet,
      minRaise: nextMinRaise,
      raisesThisStreet: nextRaisesThisStreet,
      actedThisStreet: nextActed,
      actionLog: [logLine, ...state.actionLog].slice(0, 24),
    })
  }

  const nextActive = findNextActionableSeat(nextSeats, seatIndex, nextCurrentBet, nextActed)

  const progressed: TournamentState = {
    ...state,
    seats: nextSeats,
    pot: nextPot,
    currentBet: nextCurrentBet,
    minRaise: nextMinRaise,
    raisesThisStreet: nextRaisesThisStreet,
    activeSeatIndex: nextActive,
    actedThisStreet: nextActed,
    statusMessage: `${actor.name} · ${label}`,
    actionLog: [logLine, ...state.actionLog].slice(0, 24),
  }

  if (nextActive === null) {
    return advanceStreetOrShowdown(progressed)
  }

  return progressed
}

/**
 * Executes a single turn for the currently active AI seat.
 * Returns unchanged state if it's Hero's turn or no action is pending.
 */
export function stepNextAiTurn(state: TournamentState): TournamentState {
  if (
    state.activeSeatIndex === null ||
    state.activeSeatIndex === HERO_SEAT_INDEX ||
    state.street === 'idle' ||
    state.street === 'showdown' ||
    state.tournamentComplete
  ) {
    return state
  }

  const seat = state.seats[state.activeSeatIndex]
  if (!seat || seat.isHero || seat.eliminated || seat.folded || seat.allIn) {
    return state
  }

  const level = getCurrentBlindLevel(state)
  const toCall = Math.max(0, state.currentBet - seat.currentBet)
  const facingAllIn = state.seats.some(
    (s) => !s.eliminated && !s.folded && s.allIn && s.currentBet >= state.currentBet,
  )

  const decision = decideTournamentAiAction(seat, {
    street: state.street,
    board: state.board,
    pot: state.pot,
    toCall,
    currentBet: state.currentBet,
    minRaise: state.minRaise,
    bigBlind: level.bb,
    ante: level.ante,
    activePlayersCount: state.activePlayersCount,
    isBubble: state.isBubble,
    isHeadsUp: state.isHeadsUp,
    position: seat.position,
    facingAllIn,
    raisesThisStreet: state.raisesThisStreet,
    rngScope: `poker-sng:${state.tournamentId}:h${state.handNumber}:${state.street}:s${seat.seatIndex}:a${state.actionLog.length}`,
  })

  return applyTournamentAction(state, seat.seatIndex, {
    action: decision.action,
    raiseTo: decision.raiseTo,
  })
}

// ---------------------------------------------------------------------------
// 10. Live Tournament GTO Push/Fold & Street Coach Pill
// ---------------------------------------------------------------------------

export function getTournamentPushFoldAdvice(state: TournamentState): TournamentCoachAdvice | null {
  const hero = state.seats[HERO_SEAT_INDEX]
  if (
    !hero ||
    hero.eliminated ||
    hero.folded ||
    hero.cards.length < 2 ||
    state.street === 'idle' ||
    state.street === 'showdown'
  ) {
    return null
  }

  const level = getCurrentBlindLevel(state)
  const heroBb = round2(hero.chips / Math.max(1, level.bb))
  const toCall = Math.max(0, state.currentBet - hero.currentBet)
  const handCode = canonicalizeHand(hero.cards[0], hero.cards[1]) ?? '??'

  if (state.street === 'preflop') {
    const preStrength = scorePreflopStrength(hero.cards)
    const posLift =
      state.isHeadsUp
        ? 0.14
        : hero.position === 'BTN'
          ? 0.1
          : hero.position === 'CO' || hero.position === 'SB'
            ? 0.06
            : hero.position === 'BB'
              ? 0.03
              : -0.04
    const bubblePenalty = state.isBubble ? 0.07 : 0
    const adjusted = preStrength + posLift - bubblePenalty

    // Push/Fold Zone (<= 14 BB)
    if (heroBb <= 14) {
      const shoveBar =
        toCall > level.bb
          ? 0.6
          : heroBb <= 6
            ? 0.42
            : heroBb <= 10
              ? 0.5
              : 0.57
      if (adjusted >= shoveBar) {
        return {
          badge: 'GTO: SHOVE ALL-IN',
          action: 'all-in',
          tone: 'shove',
          detail: `${heroBb} BB ${hero.position} ${handCode}${state.isBubble ? ' · Bubble Push' : state.isHeadsUp ? ' · HU Jam' : ' · Nash Jam'}`,
          heroBb,
          handCode,
        }
      }
      if (toCall === 0) {
        return {
          badge: 'GTO: CHECK',
          action: 'check',
          tone: 'check',
          detail: `${heroBb} BB BB free option (${handCode})`,
          heroBb,
          handCode,
        }
      }
      return {
        badge: 'GTO: FOLD',
        action: 'fold',
        tone: 'fold',
        detail: `${heroBb} BB ${handCode} below ${state.isBubble ? 'ICM bubble' : 'Nash'} shove line`,
        heroBb,
        handCode,
      }
    }

    // Deep / Mid-Stack Preflop
    if (toCall <= level.bb) {
      if (adjusted >= 0.56) {
        return {
          badge: 'GTO: RAISE 2.2×',
          action: 'raise',
          tone: 'raise',
          detail: `${heroBb} BB ${hero.position} ${handCode} · Standard SNG open`,
          heroBb,
          handCode,
        }
      }
      if (toCall === 0) {
        return {
          badge: 'GTO: CHECK',
          action: 'check',
          tone: 'check',
          detail: `${heroBb} BB free flop with ${handCode}`,
          heroBb,
          handCode,
        }
      }
      return {
        badge: 'GTO: FOLD',
        action: 'fold',
        tone: 'fold',
        detail: `Preserve ${heroBb} BB stack · Wait for better equity`,
        heroBb,
        handCode,
      }
    }

    // Facing a raise
    const potOdds = toCall / Math.max(1, state.pot + toCall)
    if (adjusted >= 0.8) {
      return {
        badge: heroBb <= 24 ? 'GTO: SHOVE ALL-IN' : 'GTO: 3-BET RAISE',
        action: heroBb <= 24 ? 'all-in' : 'raise',
        tone: heroBb <= 24 ? 'shove' : 'raise',
        detail: `Premium ${handCode} vs raise (${heroBb} BB)`,
        heroBb,
        handCode,
      }
    }
    if (adjusted >= 0.52 + potOdds * 0.35) {
      return {
        badge: 'GTO: CALL',
        action: 'call',
        tone: 'call',
        detail: `${handCode} defends vs ${Math.round(potOdds * 100)}% pot odds`,
        heroBb,
        handCode,
      }
    }
    return {
      badge: 'GTO: FOLD',
      action: 'fold',
      tone: 'fold',
      detail: `${state.isBubble ? 'ICM bubble discipline' : 'Below defending threshold'} (${handCode})`,
      heroBb,
      handCode,
    }
  }

  // Postflop Coach
  const postStrength = scorePostflopStrength(hero.cards, state.board)
  const potOdds = toCall > 0 ? toCall / Math.max(1, state.pot + toCall) : 0

  if (toCall === 0) {
    if (postStrength >= 0.72) {
      return {
        badge: heroBb <= 10 ? 'GTO: SHOVE ALL-IN' : 'GTO: VALUE BET ½ POT',
        action: heroBb <= 10 ? 'all-in' : 'raise',
        tone: heroBb <= 10 ? 'shove' : 'raise',
        detail: `Strong ${state.street} equity (~${Math.round(postStrength * 100)}%)`,
        heroBb,
        handCode,
      }
    }
    if (postStrength >= 0.54) {
      return {
        badge: 'GTO: BET ⅓ POT',
        action: 'raise',
        tone: 'raise',
        detail: `Range c-bet / protection on ${state.street}`,
        heroBb,
        handCode,
      }
    }
    return {
      badge: 'GTO: CHECK',
      action: 'check',
      tone: 'check',
      detail: `Pot control on ${state.street} (${heroBb} BB)`,
      heroBb,
      handCode,
    }
  }

  if (postStrength >= 0.8) {
    return {
      badge: heroBb <= 12 ? 'GTO: SHOVE ALL-IN' : 'GTO: RAISE FOR VALUE',
      action: heroBb <= 12 ? 'all-in' : 'raise',
      tone: heroBb <= 12 ? 'shove' : 'raise',
      detail: `Crushing board (~${Math.round(postStrength * 100)}% str)`,
      heroBb,
      handCode,
    }
  }
  if (postStrength >= potOdds + 0.14) {
    return {
      badge: 'GTO: CALL',
      action: 'call',
      tone: 'call',
      detail: `Profitable defend vs ${Math.round(potOdds * 100)}% pot odds`,
      heroBb,
      handCode,
    }
  }
  return {
    badge: 'GTO: FOLD',
    action: 'fold',
    tone: 'fold',
    detail: `Need ${Math.round(potOdds * 100)}% pot odds · Save ${heroBb} BB`,
    heroBb,
    handCode,
  }
}

// ---------------------------------------------------------------------------
// 11. Persisted 6-Max SNG Career Stats (via readStorage / writeStorage)
// ---------------------------------------------------------------------------

export const SNG_CAREER_STORAGE_KEY = 'gampo_v2_poker_sng_career'

export interface SngCareerStats {
  sngPlayed: number
  sngTitles: number
  sngItmCount: number
  sngTotalPrizeGc: number
  sngCurrentStreak: number
  sngBestStreak: number
}

export const DEFAULT_SNG_CAREER_STATS: Readonly<SngCareerStats> = {
  sngPlayed: 0,
  sngTitles: 0,
  sngItmCount: 0,
  sngTotalPrizeGc: 0,
  sngCurrentStreak: 0,
  sngBestStreak: 0,
}

function sanitizeCareerStats(raw: Partial<SngCareerStats> | null | undefined): SngCareerStats {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SNG_CAREER_STATS }
  }
  const toCount = (v: unknown) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  }
  const toGc = (v: unknown) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? round2(n) : 0
  }
  const sngPlayed = toCount(raw.sngPlayed)
  const sngTitles = Math.min(sngPlayed, toCount(raw.sngTitles))
  const sngItmCount = Math.min(sngPlayed, Math.max(sngTitles, toCount(raw.sngItmCount)))
  const sngTotalPrizeGc = toGc(raw.sngTotalPrizeGc)
  const sngCurrentStreak = Math.min(sngItmCount, toCount(raw.sngCurrentStreak))
  const sngBestStreak = Math.max(sngCurrentStreak, Math.min(sngItmCount, toCount(raw.sngBestStreak)))
  return {
    sngPlayed,
    sngTitles,
    sngItmCount,
    sngTotalPrizeGc,
    sngCurrentStreak,
    sngBestStreak,
  }
}

export function recordSngFinish(
  stats: SngCareerStats,
  finishRank: number,
  prizeGc: number,
): SngCareerStats {
  const base = sanitizeCareerStats(stats)
  const rank = Number.isFinite(finishRank) ? Math.max(1, Math.floor(finishRank)) : TOTAL_SEATS
  const safePrize = Number.isFinite(prizeGc) && prizeGc > 0 ? round2(prizeGc) : 0
  const isTitle = rank === 1
  const isItm = rank >= 1 && rank <= 3
  const nextCurrentStreak = isItm ? base.sngCurrentStreak + 1 : 0

  return {
    sngPlayed: base.sngPlayed + 1,
    sngTitles: base.sngTitles + (isTitle ? 1 : 0),
    sngItmCount: base.sngItmCount + (isItm ? 1 : 0),
    sngTotalPrizeGc: round2(base.sngTotalPrizeGc + safePrize),
    sngCurrentStreak: nextCurrentStreak,
    sngBestStreak: Math.max(base.sngBestStreak, nextCurrentStreak),
  }
}

export function loadSngCareerStats(): SngCareerStats {
  const stored = readStorage<Partial<SngCareerStats> | null>(SNG_CAREER_STORAGE_KEY, null)
  return sanitizeCareerStats(stored)
}

export function saveSngCareerStats(stats: SngCareerStats): boolean {
  return writeStorage(SNG_CAREER_STORAGE_KEY, sanitizeCareerStats(stats))
}
