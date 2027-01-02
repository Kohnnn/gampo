import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check,
  Crown,
  Flame,
  RotateCcw,
  ShieldCheck,
  Spade,
  Sparkles,
  Trash2,
  Trophy,
  XCircle,
} from 'lucide-react'
// @ts-expect-error pokersolver ships without TypeScript declarations
import pokerSolver from 'pokersolver'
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

const GAME_SLUG = 'three-card-poker' as GameSlug
const BASE_RTP_PCT = 96.63

export type TcpSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export type TcpRank = '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K' | 'A'

export interface TcpCard {
  rank: TcpRank
  suit: TcpSuit
}

export type ThreeCardHandCategory =
  | 'high-card'
  | 'pair'
  | 'flush'
  | 'straight'
  | 'three-of-a-kind'
  | 'straight-flush'
  | 'mini-royal'

export type SixCardHandCategory =
  | 'high-card'
  | 'pair'
  | 'two-pair'
  | 'three-of-a-kind'
  | 'straight'
  | 'flush'
  | 'full-house'
  | 'four-of-a-kind'
  | 'straight-flush'
  | 'royal-flush'

export type TcpBetStatus = 'win' | 'push' | 'lose' | 'fold' | 'none'

/**
 * Vegas Three Card Poker Pair Plus paytable (profit-to-1 odds).
 */
export const PAIR_PLUS_PAYOUTS: Readonly<Partial<Record<ThreeCardHandCategory, number>>> = {
  pair: 1,
  flush: 4,
  straight: 6,
  'three-of-a-kind': 30,
  'straight-flush': 40,
  'mini-royal': 50,
}

/**
 * Vegas Three Card Poker Ante Bonus paytable (profit-to-1 odds on Ante).
 * Paid automatically on Straight or better whenever the player plays.
 */
export const ANTE_BONUS_PAYOUTS: Readonly<Partial<Record<ThreeCardHandCategory, number>>> = {
  straight: 1,
  'three-of-a-kind': 4,
  'straight-flush': 5,
  'mini-royal': 5,
}

/**
 * Vegas 6-Card Bonus paytable (profit-to-1 odds on best 5-card hand from Player 3 + Dealer 3).
 */
export const SIX_CARD_BONUS_PAYOUTS: Readonly<Partial<Record<SixCardHandCategory, number>>> = {
  'three-of-a-kind': 5,
  straight: 10,
  flush: 15,
  'full-house': 25,
  'four-of-a-kind': 50,
  'straight-flush': 200,
  'royal-flush': 1000,
}

const SUITS: readonly TcpSuit[] = ['spades', 'hearts', 'diamonds', 'clubs']
const RANKS: readonly TcpRank[] = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']
const SHORT_SUIT: Record<TcpSuit, string> = {
  clubs: 'c',
  diamonds: 'd',
  hearts: 'h',
  spades: 's',
}
const RANK_VALUE: Record<TcpRank, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
}
const VALUE_LABEL: Record<number, string> = {
  14: 'Ace',
  13: 'King',
  12: 'Queen',
  11: 'Jack',
  10: '10',
  9: '9',
  8: '8',
  7: '7',
  6: '6',
  5: '5',
  4: '4',
  3: '3',
  2: '2',
}

const QUICK_CHIPS = [
  { label: '5', amount: 5 },
  { label: '25', amount: 25 },
  { label: '100', amount: 100 },
  { label: '500', amount: 500 },
  { label: '1K', amount: 1_000 },
] as const

const PAIR_PLUS_ROWS = [
  { key: 'mini-royal', label: 'Mini Royal (AKQ Suited)', odds: '50:1' },
  { key: 'straight-flush', label: 'Straight Flush', odds: '40:1' },
  { key: 'three-of-a-kind', label: 'Three of a Kind', odds: '30:1' },
  { key: 'straight', label: 'Straight', odds: '6:1' },
  { key: 'flush', label: 'Flush', odds: '4:1' },
  { key: 'pair', label: 'Pair', odds: '1:1' },
] as const

const SIX_CARD_ROWS = [
  { key: 'royal-flush', label: 'Royal Flush', odds: '1,000:1' },
  { key: 'straight-flush', label: 'Straight Flush', odds: '200:1' },
  { key: 'four-of-a-kind', label: 'Four of a Kind', odds: '50:1' },
  { key: 'full-house', label: 'Full House', odds: '25:1' },
  { key: 'flush', label: 'Flush', odds: '15:1' },
  { key: 'straight', label: 'Straight', odds: '10:1' },
  { key: 'three-of-a-kind', label: 'Three of a Kind', odds: '5:1' },
] as const

const ANTE_BONUS_ROWS = [
  { key: 'mini-royal', label: 'Mini Royal', odds: '5:1' },
  { key: 'straight-flush', label: 'Straight Flush', odds: '5:1' },
  { key: 'three-of-a-kind', label: 'Three of a Kind', odds: '4:1' },
  { key: 'straight', label: 'Straight', odds: '1:1' },
] as const

interface PokerSolverHand {
  rank: number
  name: string
  descr: string
}

interface PokerSolverApi {
  Hand: {
    solve: (cards: string[]) => PokerSolverHand
  }
}

const solverApi = pokerSolver as PokerSolverApi

function toSolverCode(card: TcpCard): string {
  const r = card.rank === '10' ? 'T' : card.rank
  return `${r}${SHORT_SUIT[card.suit]}`
}

function classifySixCardSolverHand(solved: PokerSolverHand): SixCardHandCategory {
  if (solved.rank === 9) {
    return /royal/i.test(solved.descr) ? 'royal-flush' : 'straight-flush'
  }
  switch (solved.rank) {
    case 8:
      return 'four-of-a-kind'
    case 7:
      return 'full-house'
    case 6:
      return 'flush'
    case 5:
      return 'straight'
    case 4:
      return 'three-of-a-kind'
    case 3:
      return 'two-pair'
    case 2:
      return 'pair'
    default:
      return 'high-card'
  }
}

export function createShuffledThreeCardDeck(scope = 'three-card-poker:deck'): TcpCard[] {
  const fresh: TcpCard[] = []
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      fresh.push({ rank, suit })
    }
  }
  return shuffle(scope, fresh)
}

export interface ThreeCardHandEval {
  category: ThreeCardHandCategory
  categoryRank: number
  label: string
  tiebreakers: [number, number, number]
  score: number
  dealerQualifies: boolean
  optimalPlay: boolean
}

/**
 * Ranks an authentic 3-card poker hand (Mini Royal > Straight Flush > Three of a Kind
 * > Straight > Flush > Pair > High Card), including A-2-3 wheel straight and Queen-High+ qualification.
 */
export function rankThreeCardHand(cards: readonly TcpCard[]): ThreeCardHandEval {
  if (cards.length !== 3) {
    throw new Error(`rankThreeCardHand requires exactly 3 cards, received ${cards.length}`)
  }

  const vals = cards.map((c) => RANK_VALUE[c.rank]).sort((a, b) => b - a) as [
    number,
    number,
    number,
  ]
  const [v0, v1, v2] = vals
  const isFlush = cards[0].suit === cards[1].suit && cards[1].suit === cards[2].suit
  const isTrips = v0 === v1 && v1 === v2
  const isWheelStraight = v0 === 14 && v1 === 3 && v2 === 2
  const isNormalStraight = v0 === v1 + 1 && v1 === v2 + 1
  const isStraight = isNormalStraight || isWheelStraight

  let category: ThreeCardHandCategory = 'high-card'
  let categoryRank = 0
  let tiebreakers: [number, number, number] = [v0, v1, v2]
  let label = `${VALUE_LABEL[v0]}-High`

  if (isStraight && isFlush) {
    if (v0 === 14 && v1 === 13 && v2 === 12) {
      category = 'mini-royal'
      categoryRank = 6
      tiebreakers = [14, 13, 12]
      label = 'Mini Royal'
    } else {
      category = 'straight-flush'
      categoryRank = 5
      const high = isWheelStraight ? 3 : v0
      tiebreakers = [high, high - 1, high - 2]
      label = `Straight Flush (${VALUE_LABEL[high]}-High)`
    }
  } else if (isTrips) {
    category = 'three-of-a-kind'
    categoryRank = 4
    tiebreakers = [v0, v0, v0]
    label = `Three of a Kind (${VALUE_LABEL[v0]}s)`
  } else if (isStraight) {
    category = 'straight'
    categoryRank = 3
    const high = isWheelStraight ? 3 : v0
    tiebreakers = [high, high - 1, high - 2]
    label = `Straight (${VALUE_LABEL[high]}-High)`
  } else if (isFlush) {
    category = 'flush'
    categoryRank = 2
    tiebreakers = [v0, v1, v2]
    label = `Flush (${VALUE_LABEL[v0]}-High)`
  } else if (v0 === v1 || v1 === v2) {
    category = 'pair'
    categoryRank = 1
    const pairVal = v0 === v1 ? v0 : v1
    const kicker = v0 === v1 ? v2 : v0
    tiebreakers = [pairVal, kicker, 0]
    label = `Pair of ${VALUE_LABEL[pairVal]}s`
  }

  const score =
    categoryRank * 1_000_000 + tiebreakers[0] * 4096 + tiebreakers[1] * 256 + tiebreakers[2] * 16
  const dealerQualifies = categoryRank >= 1 || v0 >= 12
  // Optimal Vegas Three Card Poker threshold: Q-6-4 or better
  const optimalPlay =
    categoryRank >= 1 ||
    v0 > 12 ||
    (v0 === 12 && (v1 > 6 || (v1 === 6 && v2 >= 4)))

  return {
    category,
    categoryRank,
    label,
    tiebreakers,
    score,
    dealerQualifies,
    optimalPlay,
  }
}

export interface ThreeCardPokerInput {
  playerCards: readonly TcpCard[]
  dealerCards: readonly TcpCard[]
  ante: number
  pairPlus?: number
  sixCardBonus?: number
  folded?: boolean
  oddsMode?: OddsMode
}

export interface ThreeCardPokerResult {
  folded: boolean
  outcome: 'player' | 'dealer' | 'tie' | 'dealer-no-qualify' | 'fold'
  dealerQualifies: boolean
  playerEval: ThreeCardHandEval
  dealerEval: ThreeCardHandEval
  sixCardCategory: SixCardHandCategory
  sixCardLabel: string
  ante: { stake: number; status: TcpBetStatus; payout: number }
  play: { stake: number; status: TcpBetStatus; payout: number }
  anteBonus: { odds: number; status: TcpBetStatus; payout: number }
  pairPlus: { stake: number; odds: number; status: TcpBetStatus; payout: number }
  sixCardBonus: { stake: number; odds: number; status: TcpBetStatus; payout: number }
  totalStaked: number
  totalReturn: number
  net: number
}

/**
 * Evaluates a complete Vegas Three Card Poker showdown:
 * - Ante + Play (1× Ante) with Dealer Queen-High+ qualification
 * - Ante Bonus (Straight 1:1, Three of a Kind 4:1, Straight Flush / Mini Royal 5:1)
 * - Pair Plus (Pair 1:1 through Mini Royal 50:1)
 * - 6-Card Bonus via pokersolver (Three of a Kind 5:1 through Royal Flush 1,000:1)
 */
export function evaluateThreeCardPokerRound(input: ThreeCardPokerInput): ThreeCardPokerResult {
  const oddsMode = input.oddsMode ?? 'strict'
  const anteStake = Math.max(0, round2(input.ante))
  const pairPlusStake = Math.max(0, round2(input.pairPlus ?? 0))
  const sixCardStake = Math.max(0, round2(input.sixCardBonus ?? 0))
  const folded = Boolean(input.folded)
  const playStake = folded ? 0 : anteStake

  const playerEval = rankThreeCardHand(input.playerCards)
  const dealerEval = rankThreeCardHand(input.dealerCards)
  const dealerQualifies = dealerEval.dealerQualifies

  // Solve 6-Card Bonus best 5-card hand via pokersolver
  const combinedSix = [...input.playerCards, ...input.dealerCards].map(toSolverCode)
  const solvedSix = solverApi.Hand.solve(combinedSix)
  const sixCardCategory = classifySixCardSolverHand(solvedSix)
  const sixCardLabel =
    sixCardCategory === 'royal-flush' ? 'Royal Flush' : solvedSix.descr || solvedSix.name

  // 6-Card Bonus always resolves on the 6 dealt cards
  const sixCardOdds = SIX_CARD_BONUS_PAYOUTS[sixCardCategory] ?? 0
  let sixCardStatus: TcpBetStatus = 'none'
  let sixCardPayout = 0
  if (sixCardStake > 0) {
    if (sixCardOdds > 0) {
      sixCardStatus = 'win'
      const mult = oddsPayoutMultiplier(1 + sixCardOdds, 0.9144, oddsMode)
      sixCardPayout = round2(sixCardStake * mult)
    } else {
      sixCardStatus = 'lose'
    }
  }

  const totalStaked = round2(anteStake + playStake + pairPlusStake + sixCardStake)

  if (folded) {
    const totalReturn = sixCardPayout
    return {
      folded: true,
      outcome: 'fold',
      dealerQualifies,
      playerEval,
      dealerEval,
      sixCardCategory,
      sixCardLabel,
      ante: { stake: anteStake, status: anteStake > 0 ? 'fold' : 'none', payout: 0 },
      play: { stake: 0, status: 'none', payout: 0 },
      anteBonus: { odds: 0, status: 'none', payout: 0 },
      pairPlus: {
        stake: pairPlusStake,
        odds: 0,
        status: pairPlusStake > 0 ? 'fold' : 'none',
        payout: 0,
      },
      sixCardBonus: {
        stake: sixCardStake,
        odds: sixCardOdds,
        status: sixCardStatus,
        payout: sixCardPayout,
      },
      totalStaked,
      totalReturn,
      net: round2(totalReturn - totalStaked),
    }
  }

  // Pair Plus (independent of dealer hand when player plays)
  const ppOdds = PAIR_PLUS_PAYOUTS[playerEval.category] ?? 0
  let ppStatus: TcpBetStatus = 'none'
  let ppPayout = 0
  if (pairPlusStake > 0) {
    if (ppOdds > 0) {
      ppStatus = 'win'
      const mult = oddsPayoutMultiplier(1 + ppOdds, 0.9272, oddsMode)
      ppPayout = round2(pairPlusStake * mult)
    } else {
      ppStatus = 'lose'
    }
  }

  // Ante Bonus (paid automatically on Straight+ when playing, regardless of dealer hand)
  const anteBonusOdds = ANTE_BONUS_PAYOUTS[playerEval.category] ?? 0
  let anteBonusStatus: TcpBetStatus = 'none'
  let anteBonusPayout = 0
  if (anteStake > 0 && anteBonusOdds > 0) {
    anteBonusStatus = 'win'
    const bonusMult = oddsPayoutMultiplier(anteBonusOdds, BASE_RTP_PCT / 100, oddsMode)
    anteBonusPayout = round2(anteStake * bonusMult)
  }

  // Main Ante + Play resolution with Dealer Queen-High+ Qualification
  let outcome: ThreeCardPokerResult['outcome']
  let anteStatus: TcpBetStatus = 'none'
  let antePayout = 0
  let playStatus: TcpBetStatus = 'none'
  let playPayout = 0

  if (!dealerQualifies) {
    // Dealer does NOT qualify: Ante pays 1:1, Play pushes!
    outcome = 'dealer-no-qualify'
    if (anteStake > 0) {
      anteStatus = 'win'
      antePayout = round2(anteStake * oddsPayoutMultiplier(2, BASE_RTP_PCT / 100, oddsMode))
    }
    if (playStake > 0) {
      playStatus = 'push'
      playPayout = playStake
    }
  } else if (playerEval.score > dealerEval.score) {
    outcome = 'player'
    const winMult = oddsPayoutMultiplier(2, BASE_RTP_PCT / 100, oddsMode)
    if (anteStake > 0) {
      anteStatus = 'win'
      antePayout = round2(anteStake * winMult)
    }
    if (playStake > 0) {
      playStatus = 'win'
      playPayout = round2(playStake * winMult)
    }
  } else if (playerEval.score === dealerEval.score) {
    outcome = 'tie'
    if (anteStake > 0) {
      anteStatus = 'push'
      antePayout = anteStake
    }
    if (playStake > 0) {
      playStatus = 'push'
      playPayout = playStake
    }
  } else {
    outcome = 'dealer'
    if (anteStake > 0) anteStatus = 'lose'
    if (playStake > 0) playStatus = 'lose'
  }

  const totalReturn = round2(antePayout + playPayout + anteBonusPayout + ppPayout + sixCardPayout)

  return {
    folded: false,
    outcome,
    dealerQualifies,
    playerEval,
    dealerEval,
    sixCardCategory,
    sixCardLabel,
    ante: { stake: anteStake, status: anteStatus, payout: antePayout },
    play: { stake: playStake, status: playStatus, payout: playPayout },
    anteBonus: { odds: anteBonusOdds, status: anteBonusStatus, payout: anteBonusPayout },
    pairPlus: { stake: pairPlusStake, odds: ppOdds, status: ppStatus, payout: ppPayout },
    sixCardBonus: {
      stake: sixCardStake,
      odds: sixCardOdds,
      status: sixCardStatus,
      payout: sixCardPayout,
    },
    totalStaked,
    totalReturn,
    net: round2(totalReturn - totalStaked),
  }
}

type TcpPhase = 'betting' | 'decision' | 'showdown'

interface TcpHistoryItem {
  id: string
  handNumber: number
  outcome: ThreeCardPokerResult['outcome']
  playerHand: string
  dealerHand: string
  dealerQualifies: boolean
  net: number
}

function statusPillClasses(status: TcpBetStatus): string {
  switch (status) {
    case 'win':
      return 'border-emerald-300/80 bg-emerald-500/25 text-emerald-200'
    case 'push':
      return 'border-sky-300/75 bg-sky-500/20 text-sky-200'
    case 'lose':
    case 'fold':
      return 'border-rose-400/60 bg-rose-500/20 text-rose-200'
    default:
      return 'border-white/15 bg-black/40 text-slate-400'
  }
}

export function ThreeCardPokerGame() {
  const balance = useWalletStore((s) => s.balance)
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const [selectedChip, setSelectedChip] = useState<number>(25)
  const [stagedAnte, setStagedAnte] = useState<number>(25)
  const [stagedPairPlus, setStagedPairPlus] = useState<number>(10)
  const [stagedSixCard, setStagedSixCard] = useState<number>(0)
  const [lastConfig, setLastConfig] = useState({ ante: 25, pairPlus: 10, sixCard: 0 })

  const [phase, setPhase] = useState<TcpPhase>('betting')
  const [dealing, setDealing] = useState(false)
  const [activeAnte, setActiveAnte] = useState(0)
  const [activePairPlus, setActivePairPlus] = useState(0)
  const [activeSixCard, setActiveSixCard] = useState(0)

  const [playerCards, setPlayerCards] = useState<TcpCard[]>([])
  const [dealerCards, setDealerCards] = useState<TcpCard[]>([])
  const [dealerRevealed, setDealerRevealed] = useState(false)
  const [showdown, setShowdown] = useState<ThreeCardPokerResult | null>(null)

  const [calloutBanner, setCalloutBanner] = useState<{
    headline: string
    subline: string
    tone: 'win' | 'push' | 'lose' | 'mega'
  } | null>(null)

  const [history, setHistory] = useState<TcpHistoryItem[]>([])
  const [results, setResults] = useState<BetResult[]>([])

  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string | null>(
    'Three Card Poker open! Place Ante + optional Pair Plus & 6-Card Bonus.',
  )
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const handSeqRef = useRef(0)
  const receiptRef = useRef<FairnessReceipt | null>(null)
  const timersRef = useRef<number[]>([])

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id)
    timersRef.current = []
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  const inHand = phase === 'decision'
  const stagedInitialCost = round2(stagedAnte + stagedPairPlus + stagedSixCard)
  const canAffordPlay = balance >= activeAnte

  const livePlayerEval = useMemo(
    () => (playerCards.length === 3 ? rankThreeCardHand(playerCards) : null),
    [playerCards],
  )

  const addChipToSpot = useCallback(
    (spot: 'ante' | 'pairPlus' | 'sixCard') => {
      if (inHand || dealing) return
      const liveBal = walletStore.getState().balance
      const currentTotal = round2(stagedAnte + stagedPairPlus + stagedSixCard)
      const room = round2(Math.max(0, liveBal - currentTotal))
      if (room < 1) {
        playSound('lose')
        setHostCallout('Insufficient GC balance for additional chips.')
        return
      }
      const addAmt = round2(Math.min(selectedChip, room))
      triggerHaptic('tap')
      playSound('chip')
      if (spot === 'ante') setStagedAnte((p) => round2(p + addAmt))
      else if (spot === 'pairPlus') setStagedPairPlus((p) => round2(p + addAmt))
      else setStagedSixCard((p) => round2(p + addAmt))
      setCalloutBanner(null)
    },
    [dealing, inHand, selectedChip, stagedAnte, stagedPairPlus, stagedSixCard],
  )

  const handleClear = useCallback(() => {
    if (inHand || dealing) return
    playSound('click')
    setStagedAnte(0)
    setStagedPairPlus(0)
    setStagedSixCard(0)
    setCalloutBanner(null)
  }, [dealing, inHand])

  const handleRebet = useCallback(() => {
    if (inHand || dealing) return
    const wanted = round2(lastConfig.ante + lastConfig.pairPlus + lastConfig.sixCard)
    if (wanted < 1) return
    const liveBal = walletStore.getState().balance
    if (liveBal < 1) {
      playSound('lose')
      return
    }
    const scale = wanted <= liveBal ? 1 : liveBal / wanted
    playSound('chip')
    setStagedAnte(round2(Math.max(1, lastConfig.ante * scale)))
    setStagedPairPlus(round2(lastConfig.pairPlus * scale))
    setStagedSixCard(round2(lastConfig.sixCard * scale))
    setCalloutBanner(null)
  }, [dealing, inHand, lastConfig])

  const settleHand = useCallback(
    (pCards: TcpCard[], dCards: TcpCard[], folded: boolean) => {
      const res = evaluateThreeCardPokerRound({
        playerCards: pCards,
        dealerCards: dCards,
        ante: activeAnte,
        pairPlus: activePairPlus,
        sixCardBonus: activeSixCard,
        folded,
        oddsMode,
      })

      setDealerRevealed(true)
      setPhase('showdown')
      setDealing(false)
      setShowdown(res)

      if (res.totalReturn > 0) {
        creditReturn(res.totalReturn, GAME_SLUG, {
          outcome: res.outcome,
          playerHand: res.playerEval.label,
          dealerHand: res.dealerEval.label,
          dealerQualifies: res.dealerQualifies,
          multiplier: res.totalStaked > 0 ? round2(res.totalReturn / res.totalStaked) : 0,
        })
      }

      handSeqRef.current += 1
      const hNum = handSeqRef.current
      const receipt = receiptRef.current

      setHistory((prev) =>
        [
          {
            id: `tcp-${hNum}-${receipt?.nonce ?? Date.now()}`,
            handNumber: hNum,
            outcome: res.outcome,
            playerHand: res.playerEval.label,
            dealerHand: res.dealerEval.label,
            dealerQualifies: res.dealerQualifies,
            net: res.net,
          },
          ...prev,
        ].slice(0, 30),
      )

      const mult = res.totalStaked > 0 ? round2(res.totalReturn / res.totalStaked) : 0
      setResults((prev) =>
        [
          {
            id: `tcp-res-${hNum}`,
            game: GAME_SLUG,
            stake: res.totalStaked,
            payout: res.totalReturn,
            net: res.net,
            multiplier: mult,
            won: res.net > 0,
            nonce: receipt?.nonce,
            roll: receipt?.roll,
            fairness: receipt ?? undefined,
            createdAt: Date.now(),
            meta: {
              outcome: res.outcome,
              playerHand: res.playerEval.label,
              dealerHand: res.dealerEval.label,
              sixCardHand: res.sixCardLabel,
            },
          },
          ...prev,
        ].slice(0, 40),
      )

      const bigThresholdMult = getBigWinThreshold(GAME_SLUG)
      const isMonster =
        res.playerEval.categoryRank >= 4 ||
        res.sixCardBonus.odds >= 25 ||
        mult >= bigThresholdMult

      if (folded) {
        if (res.sixCardBonus.status === 'win') {
          playSound('win')
          setHostMood('win')
          setHostCallout(`Folded main, but 6-Card Bonus hit ${res.sixCardLabel}!`)
          setCalloutBanner({
            headline: `6-CARD BONUS HIT · ${res.sixCardLabel.toUpperCase()}!`,
            subline: `Returned ${formatCredits(res.totalReturn)} GC despite fold`,
            tone: 'win',
          })
        } else {
          playSound('lose')
          setHostMood('bust')
          setHostCallout('Disciplined fold below Q-6-4. Reload for the next deal.')
          setCalloutBanner({
            headline: 'HAND FOLDED',
            subline: `Dealer held ${res.dealerEval.label}`,
            tone: 'lose',
          })
        }
        return
      }

      if (res.net > 0) {
        if (isMonster) {
          playSound('bigwin')
          playSound('crowdCheer', { volumeScale: 0.92 })
          triggerHaptic('bigWin')
          setHostMood('bigwin')
          setHostCallout(`MONSTER VEGAS HAND! ${res.playerEval.label}!`)
          setCutIn({
            id: `tcp-cut-${hNum}`,
            title: res.playerEval.label.toUpperCase(),
            subtitle: `+${formatCompactGc(res.net)} GC · 6-Card: ${res.sixCardLabel}`,
            badge: '3-CARD POKER',
            mascotSrc: '/assets/games/hosts/host-poker-win.webp?v=2120',
            accentHex: '#00e701',
            secondaryHex: '#ffce00',
          })
          setBigWin({
            amount: res.totalReturn,
            multiplier: mult,
            hitContext: res.playerEval.label,
            hitSubdetail:
              res.sixCardBonus.status === 'win'
                ? `6-Card Bonus ${res.sixCardLabel} (${res.sixCardBonus.odds}:1)`
                : res.dealerQualifies
                  ? `Beat Dealer ${res.dealerEval.label}`
                  : 'Dealer failed to qualify (Ante paid 1:1)',
          })
          setCalloutBanner({
            headline: `${res.playerEval.label.toUpperCase()} · +${formatCredits(res.net)} GC!`,
            subline:
              res.dealerQualifies
                ? `Beat Dealer ${res.dealerEval.label}`
                : `Dealer ${res.dealerEval.label} did not qualify — Ante 1:1, Play pushed`,
            tone: 'mega',
          })
        } else {
          playSound('win')
          if (res.pairPlus.status === 'win' || res.playerEval.categoryRank >= 3) {
            playSound('crowdCheer', { volumeScale: 0.74 })
          }
          triggerHaptic('win')
          setHostMood('win')
          setHostCallout(
            res.dealerQualifies
              ? `Sharp call! ${res.playerEval.label} beat ${res.dealerEval.label}.`
              : `Dealer missed Queen-High! Ante paid 1:1 & Play pushed.`,
          )
          setCalloutBanner({
            headline: res.dealerQualifies
              ? `YOU WIN · ${res.playerEval.label.toUpperCase()}`
              : `DEALER NO QUALIFY (${res.dealerEval.label.toUpperCase()})`,
            subline: `+${formatCredits(res.net)} GC net (${formatCredits(res.totalReturn)} GC returned)`,
            tone: 'win',
          })
        }
      } else if (res.net === 0) {
        playSound('chip')
        setHostMood('idle')
        setHostCallout('Dead heat push — stakes returned.')
        setCalloutBanner({
          headline: `PUSH · ${res.playerEval.label.toUpperCase()}`,
          subline: `${formatCredits(res.totalReturn)} GC returned`,
          tone: 'push',
        })
      } else {
        playSound('lose')
        setHostMood('bust')
        setHostCallout(`Dealer qualified with ${res.dealerEval.label}. Shuffle back in!`)
        setCalloutBanner({
          headline: `DEALER WINS · ${res.dealerEval.label.toUpperCase()}`,
          subline:
            res.totalReturn > 0
              ? `Side bonus returned ${formatCredits(res.totalReturn)} GC`
              : `Beat your ${res.playerEval.label}`,
          tone: 'lose',
        })
      }
    },
    [activeAnte, activePairPlus, activeSixCard, creditReturn, oddsMode],
  )

  const handleDeal = useCallback(() => {
    if (inHand || dealing) return
    if (stagedAnte < 1) {
      playSound('lose')
      setHostCallout('Place at least 1 GC on Ante to deal Three Card Poker.')
      return
    }
    const liveBal = walletStore.getState().balance
    if (stagedInitialCost > liveBal) {
      playSound('lose')
      setHostCallout('Insufficient GC balance for staged wagers.')
      return
    }

    const receipt = nextRoll(GAME_SLUG)
    receiptRef.current = receipt
    const ok = placeStake(stagedInitialCost, GAME_SLUG)
    if (!ok) return

    clearTimers()
    setLastConfig({ ante: stagedAnte, pairPlus: stagedPairPlus, sixCard: stagedSixCard })
    setActiveAnte(stagedAnte)
    setActivePairPlus(stagedPairPlus)
    setActiveSixCard(stagedSixCard)
    setShowdown(null)
    setCalloutBanner(null)
    setBigWin(null)
    setDealerRevealed(false)
    setDealing(true)

    const deck = createShuffledThreeCardDeck(`three-card-poker:deal:${receipt.nonce}`)
    const pCards = deck.slice(0, 3)
    const dCards = deck.slice(3, 6)

    setPlayerCards(pCards)
    setDealerCards(dCards)
    playSound('deal')
    playSound('cardPeel', { volumeScale: 0.75 })
    triggerHaptic('spinKick')

    const evalPlayer = rankThreeCardHand(pCards)
    const delay = storeTurbo ? 80 : 280
    const tid = window.setTimeout(() => {
      setDealing(false)
      setPhase('decision')
      setHostMood(evalPlayer.categoryRank >= 2 ? 'win' : 'tension')
      setHostCallout(
        evalPlayer.optimalPlay
          ? `${evalPlayer.label}! Q-6-4+ optimal PLAY spot.`
          : `${evalPlayer.label}. Below Q-6-4 — Play 1× or Fold.`,
      )
    }, delay)
    timersRef.current.push(tid)
  }, [
    clearTimers,
    dealing,
    inHand,
    placeStake,
    stagedAnte,
    stagedInitialCost,
    stagedPairPlus,
    stagedSixCard,
    storeTurbo,
  ])

  const handlePlayDecision = useCallback(() => {
    if (!inHand || dealing) return
    const liveBal = walletStore.getState().balance
    if (liveBal < activeAnte) {
      playSound('lose')
      setHostCallout('Insufficient GC for 1× Play bet.')
      return
    }
    const ok = placeStake(activeAnte, GAME_SLUG)
    if (!ok) return

    setDealing(true)
    triggerHaptic('reelStop')
    playSound('chip')
    setHostMood('deal')
    setHostCallout('Play 1× locked! Flipping Dealer hand...')

    const delay = storeTurbo ? 110 : 340
    const tid = window.setTimeout(() => {
      playSound('flip')
      playSound('cardPeel')
      settleHand(playerCards, dealerCards, false)
    }, delay)
    timersRef.current.push(tid)
  }, [activeAnte, dealerCards, dealing, inHand, placeStake, playerCards, settleHand, storeTurbo])

  const handleFoldDecision = useCallback(() => {
    if (!inHand || dealing) return
    setDealing(true)
    triggerHaptic('tap')
    playSound('card')
    const delay = storeTurbo ? 70 : 200
    const tid = window.setTimeout(() => {
      settleHand(playerCards, dealerCards, true)
    }, delay)
    timersRef.current.push(tid)
  }, [dealerCards, dealing, inHand, playerCards, settleHand, storeTurbo])

  useGameSpacebar(() => {
    if (dealing) return
    if (inHand) {
      if (canAffordPlay) handlePlayDecision()
    } else {
      handleDeal()
    }
  }, true)

  return (
    <GameWorkspace
      game={GAME_SLUG}
      results={results}
      hideBetDock
      activeRound={inHand}
      hotkeyEnabled={false}
    >
      <div className="flex flex-col gap-3 overflow-x-clip">
        {/* TOP HEADER BAR + COLE POKER SHARK HOST */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-400/25 bg-gradient-to-r from-[#071f1a]/95 via-[#091820]/95 to-[#081c19]/95 px-3 py-2 shadow-[0_12px_30px_rgba(0,0,0,0.45)]">
          <div className="min-w-0 flex-1">
            <Live2DTableHost hostId="poker" mood={hostMood} callout={hostCallout} compact />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 rounded-xl border border-emerald-400/30 bg-black/45 px-2.5 py-1.5">
              <Spade className="h-3.5 w-3.5 text-emerald-300" />
              <span className="font-black tracking-wide text-emerald-200">3-CARD POKER</span>
              <span className="text-slate-400">·</span>
              <span className="font-mono font-bold text-[#fde68a]">
                {effectiveRtpPct.toFixed(2)}% RTP
              </span>
            </div>
            <div className="hidden items-center gap-1.5 rounded-xl border border-white/10 bg-black/40 px-2.5 py-1.5 sm:flex">
              <ShieldCheck className="h-3.5 w-3.5 text-sky-300" />
              <span className="font-semibold text-slate-300">Dealer Qualifies Q-High+</span>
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

        {/* VEGAS EMERALD THREE CARD POKER TABLE */}
        <div className="relative overflow-hidden rounded-3xl border border-[#e5c158]/30 bg-[radial-gradient(ellipse_at_top,_#0e4a38_0%,_#07271e_54%,_#04130f_100%)] p-3 shadow-[0_24px_55px_rgba(0,0,0,0.62),inset_0_1px_0_rgba(255,235,170,0.18)] sm:p-5">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-2.5 rounded-[22px] border border-[#e5c158]/16"
          />

          {/* OUT-OF-FLOW SHOWDOWN BANNER (Zero layout jump) */}
          <AnimatePresence>
            {calloutBanner && phase === 'showdown' && (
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
                    calloutBanner.tone === 'mega'
                      ? 'border-[#fde047] bg-gradient-to-r from-amber-950/95 via-emerald-950/95 to-amber-950/95 text-[#fef08a]'
                      : calloutBanner.tone === 'win'
                        ? 'border-emerald-300/80 bg-emerald-950/92 text-emerald-100'
                        : calloutBanner.tone === 'push'
                          ? 'border-sky-300/80 bg-sky-950/92 text-sky-100'
                          : 'border-rose-400/75 bg-rose-950/92 text-rose-100'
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

          {/* DEALER HAND + PLAYER HAND STAGE */}
          <div className="relative z-10 grid grid-cols-1 gap-4 pt-6 sm:grid-cols-2 sm:gap-5">
            {/* DEALER ZONE */}
            <div className="flex flex-col items-center rounded-2xl border border-white/12 bg-black/30 p-3.5">
              <div className="mb-3 flex w-full items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-[0.16em] text-amber-200">
                  Dealer Hand
                </span>
                <span
                  className={`rounded-lg border px-2 py-0.5 text-[10.5px] font-black ${
                    dealerRevealed && showdown
                      ? showdown.dealerQualifies
                        ? 'border-emerald-400/50 bg-emerald-950/80 text-emerald-200'
                        : 'border-amber-400/55 bg-amber-950/80 text-amber-200'
                      : 'border-white/15 bg-black/45 text-slate-400'
                  }`}
                >
                  {dealerRevealed && showdown
                    ? showdown.dealerQualifies
                      ? `${showdown.dealerEval.label} · Qualifies`
                      : `${showdown.dealerEval.label} · No Qualify`
                    : 'Qualifies Q-High+'}
                </span>
              </div>

              <div className="flex min-h-[138px] items-center justify-center gap-2 sm:gap-2.5">
                {dealerCards.length === 0
                  ? [0, 1, 2].map((i) => (
                      <div
                        key={`d-slot-${i}`}
                        className="flex h-[120px] w-[84px] items-center justify-center rounded-[11px] border border-dashed border-[#e5c158]/30 bg-black/25 text-[10px] font-bold text-[#e5c158]/40 sm:h-[132px] sm:w-[92px]"
                      >
                        D{i + 1}
                      </div>
                    ))
                  : dealerCards.map((card, idx) => (
                      <CardDeckView
                        key={`d-${handSeqRef.current}-${idx}-${card.rank}-${card.suit}`}
                        rank={card.rank}
                        suit={card.suit}
                        faceUp={dealerRevealed}
                        dealDelay={idx * 0.08}
                        outcome={
                          showdown?.outcome === 'dealer'
                            ? 'win'
                            : showdown?.outcome === 'player'
                              ? 'lose'
                              : undefined
                        }
                      />
                    ))}
              </div>
            </div>

            {/* PLAYER ZONE */}
            <div className="flex flex-col items-center rounded-2xl border border-emerald-400/25 bg-emerald-950/25 p-3.5">
              <div className="mb-3 flex w-full items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-[0.16em] text-emerald-200">
                  Your 3-Card Hand
                </span>
                <span className="rounded-lg border border-emerald-400/45 bg-emerald-950/80 px-2 py-0.5 text-[10.5px] font-black text-emerald-200">
                  {livePlayerEval ? livePlayerEval.label : 'Place Ante to Deal'}
                </span>
              </div>

              <div className="flex min-h-[138px] items-center justify-center gap-2 sm:gap-2.5">
                {playerCards.length === 0
                  ? [0, 1, 2].map((i) => (
                      <div
                        key={`p-slot-${i}`}
                        className="flex h-[120px] w-[84px] items-center justify-center rounded-[11px] border border-dashed border-emerald-400/35 bg-black/25 text-[10px] font-bold text-emerald-300/45 sm:h-[132px] sm:w-[92px]"
                      >
                        P{i + 1}
                      </div>
                    ))
                  : playerCards.map((card, idx) => (
                      <CardDeckView
                        key={`p-${handSeqRef.current}-${idx}-${card.rank}-${card.suit}`}
                        rank={card.rank}
                        suit={card.suit}
                        faceUp
                        dealDelay={idx * 0.08}
                        highlighted={Boolean(livePlayerEval && livePlayerEval.categoryRank >= 3)}
                        outcome={
                          showdown?.outcome === 'player' || showdown?.outcome === 'dealer-no-qualify'
                            ? 'win'
                            : showdown?.outcome === 'dealer'
                              ? 'lose'
                              : showdown?.outcome === 'tie'
                                ? 'push'
                                : undefined
                        }
                      />
                    ))}
              </div>
            </div>
          </div>

          {/* 6-CARD BONUS LIVE READOUT BAR (Fixed height) */}
          <div className="relative z-10 mt-3 flex min-h-[38px] flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e5c158]/20 bg-black/45 px-3 py-1.5 text-[11px]">
            <div className="flex items-center gap-2">
              <Trophy className="h-3.5 w-3.5 text-[#fde68a]" />
              <span className="font-bold text-slate-200">
                {showdown
                  ? `6-Card Best 5-Card Hand: ${showdown.sixCardLabel}`
                  : inHand && livePlayerEval
                    ? livePlayerEval.optimalPlay
                      ? 'Vegas Optimal Line: PLAY (Q-6-4 or stronger)'
                      : 'Vegas Optimal Line: FOLD (below Q-6-4)'
                    : 'Ante Bonus pays automatically on Straight (1:1), Trips (4:1), Straight Flush (5:1)'}
              </span>
            </div>
            {showdown && showdown.anteBonus.payout > 0 && (
              <span className="rounded-full border border-amber-300/75 bg-amber-400/20 px-2.5 py-0.5 font-mono text-[10px] font-black text-amber-200">
                ANTE BONUS {showdown.anteBonus.odds}:1 (+{formatCompactGc(showdown.anteBonus.payout)})
              </span>
            )}
          </div>

          {/* BETTING CIRCLES: ANTE · PLAY (1×) · PAIR PLUS · 6-CARD BONUS */}
          <div className="relative z-10 mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {/* ANTE */}
            <button
              type="button"
              disabled={inHand || dealing}
              data-testid="tcp-spot-ante"
              onClick={() => addChipToSpot('ante')}
              className={`flex min-h-[92px] flex-col items-center justify-between rounded-2xl border p-2.5 text-center transition active:scale-[0.98] disabled:cursor-not-allowed ${
                (inHand ? activeAnte : stagedAnte) > 0
                  ? 'border-emerald-300/80 bg-emerald-950/75 shadow-[0_0_22px_rgba(16,185,129,0.28)]'
                  : 'border-emerald-400/35 bg-black/35 hover:border-emerald-300/65'
              }`}
            >
              <div className="flex w-full items-center justify-between">
                <span className="text-[10.5px] font-black uppercase tracking-wider text-emerald-200">
                  Ante
                </span>
                {showdown && showdown.ante.status !== 'none' && (
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[9px] font-black uppercase ${statusPillClasses(showdown.ante.status)}`}
                  >
                    {showdown.ante.status}
                  </span>
                )}
              </div>
              <div className="my-1 flex min-h-[34px] items-center justify-center">
                {(inHand ? activeAnte : stagedAnte) > 0 ? (
                  <ChipStack
                    value={chipDenominationForAmount(inHand ? activeAnte : stagedAnte)}
                    count={Math.min(4, Math.max(1, Math.ceil((inHand ? activeAnte : stagedAnte) / 100)))}
                    size="sm"
                    label={formatCompactGc(inHand ? activeAnte : stagedAnte)}
                  />
                ) : (
                  <span className="text-[10px] text-slate-400">Tap to add</span>
                )}
              </div>
              <span className="font-mono text-[9.5px] font-bold text-emerald-300/85">
                1:1 + Bonus up to 5:1
              </span>
            </button>

            {/* PLAY (1× ANTE — AUTO-LOCKED ON PLAY) */}
            <div
              className={`flex min-h-[92px] flex-col items-center justify-between rounded-2xl border p-2.5 text-center ${
                showdown && !showdown.folded
                  ? 'border-sky-300/80 bg-sky-950/65 shadow-[0_0_20px_rgba(56,189,248,0.24)]'
                  : 'border-sky-400/30 bg-black/35'
              }`}
            >
              <div className="flex w-full items-center justify-between">
                <span className="text-[10.5px] font-black uppercase tracking-wider text-sky-200">
                  Play (1×)
                </span>
                {showdown && showdown.play.status !== 'none' && (
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[9px] font-black uppercase ${statusPillClasses(showdown.play.status)}`}
                  >
                    {showdown.play.status}
                  </span>
                )}
              </div>
              <div className="my-1 flex min-h-[34px] items-center justify-center">
                {showdown && showdown.play.stake > 0 ? (
                  <ChipStack
                    value={chipDenominationForAmount(showdown.play.stake)}
                    count={Math.min(4, Math.max(1, Math.ceil(showdown.play.stake / 100)))}
                    size="sm"
                    label={formatCompactGc(showdown.play.stake)}
                  />
                ) : (
                  <span className="text-[10px] font-semibold text-sky-200/70">
                    {inHand ? `Match ${formatCompactGc(activeAnte)}` : 'Matches Ante'}
                  </span>
                )}
              </div>
              <span className="font-mono text-[9.5px] font-bold text-sky-300/85">
                Pushes if Dealer &lt; Q
              </span>
            </div>

            {/* PAIR PLUS */}
            <button
              type="button"
              disabled={inHand || dealing}
              data-testid="tcp-spot-pair-plus"
              onClick={() => addChipToSpot('pairPlus')}
              className={`flex min-h-[92px] flex-col items-center justify-between rounded-2xl border p-2.5 text-center transition active:scale-[0.98] disabled:cursor-not-allowed ${
                (inHand ? activePairPlus : stagedPairPlus) > 0
                  ? 'border-amber-300/80 bg-amber-950/65 shadow-[0_0_22px_rgba(251,191,36,0.28)]'
                  : 'border-amber-400/35 bg-black/35 hover:border-amber-300/65'
              }`}
            >
              <div className="flex w-full items-center justify-between">
                <span className="text-[10.5px] font-black uppercase tracking-wider text-amber-200">
                  Pair Plus
                </span>
                {showdown && showdown.pairPlus.status !== 'none' && (
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[9px] font-black uppercase ${statusPillClasses(showdown.pairPlus.status)}`}
                  >
                    {showdown.pairPlus.status}
                  </span>
                )}
              </div>
              <div className="my-1 flex min-h-[34px] items-center justify-center">
                {(inHand ? activePairPlus : stagedPairPlus) > 0 ? (
                  <ChipStack
                    value={chipDenominationForAmount(inHand ? activePairPlus : stagedPairPlus)}
                    count={Math.min(
                      4,
                      Math.max(1, Math.ceil((inHand ? activePairPlus : stagedPairPlus) / 100)),
                    )}
                    size="sm"
                    label={formatCompactGc(inHand ? activePairPlus : stagedPairPlus)}
                  />
                ) : (
                  <span className="text-[10px] text-slate-400">Optional side</span>
                )}
              </div>
              <span className="font-mono text-[9.5px] font-bold text-amber-300/90">
                Up to 50:1 Mini Royal
              </span>
            </button>

            {/* 6-CARD BONUS */}
            <button
              type="button"
              disabled={inHand || dealing}
              data-testid="tcp-spot-six-card"
              onClick={() => addChipToSpot('sixCard')}
              className={`flex min-h-[92px] flex-col items-center justify-between rounded-2xl border p-2.5 text-center transition active:scale-[0.98] disabled:cursor-not-allowed ${
                (inHand ? activeSixCard : stagedSixCard) > 0
                  ? 'border-fuchsia-300/80 bg-fuchsia-950/65 shadow-[0_0_22px_rgba(232,121,249,0.28)]'
                  : 'border-fuchsia-400/35 bg-black/35 hover:border-fuchsia-300/65'
              }`}
            >
              <div className="flex w-full items-center justify-between">
                <span className="text-[10.5px] font-black uppercase tracking-wider text-fuchsia-200">
                  6-Card Bonus
                </span>
                {showdown && showdown.sixCardBonus.status !== 'none' && (
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[9px] font-black uppercase ${statusPillClasses(showdown.sixCardBonus.status)}`}
                  >
                    {showdown.sixCardBonus.status}
                  </span>
                )}
              </div>
              <div className="my-1 flex min-h-[34px] items-center justify-center">
                {(inHand ? activeSixCard : stagedSixCard) > 0 ? (
                  <ChipStack
                    value={chipDenominationForAmount(inHand ? activeSixCard : stagedSixCard)}
                    count={Math.min(
                      4,
                      Math.max(1, Math.ceil((inHand ? activeSixCard : stagedSixCard) / 100)),
                    )}
                    size="sm"
                    label={formatCompactGc(inHand ? activeSixCard : stagedSixCard)}
                  />
                ) : (
                  <span className="text-[10px] text-slate-400">Optional side</span>
                )}
              </div>
              <span className="font-mono text-[9.5px] font-bold text-fuchsia-300/90">
                Up to 1,000:1 Royal
              </span>
            </button>
          </div>

          {/* DESKTOP CONTROLS: BETTING OR PLAY / FOLD */}
          <div className="relative z-10 mt-4 hidden flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e5c158]/22 bg-black/55 px-3.5 py-2.5 md:flex">
            {!inHand ? (
              <>
                <div className="flex items-center gap-1.5" role="group" aria-label="Select chip value">
                  {QUICK_CHIPS.map((chip) => {
                    const active = selectedChip === chip.amount
                    return (
                      <button
                        key={chip.label}
                        type="button"
                        disabled={dealing}
                        onClick={() => {
                          triggerHaptic('tap')
                          playSound('chip')
                          setSelectedChip(chip.amount)
                        }}
                        className={`h-9 min-w-[46px] rounded-xl border px-2.5 font-mono text-xs font-black transition active:scale-95 disabled:opacity-45 ${
                          active
                            ? 'border-[#fde047] bg-[#fde047]/20 text-[#fde68a]'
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
                    disabled={dealing || stagedInitialCost < 1}
                    onClick={handleClear}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 text-xs font-bold text-slate-300 transition hover:bg-white/[0.08] disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Clear</span>
                  </button>
                  <button
                    type="button"
                    disabled={dealing}
                    onClick={handleRebet}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 text-xs font-bold text-slate-200 transition hover:bg-white/[0.08] disabled:opacity-40"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Rebet</span>
                  </button>
                  <button
                    type="button"
                    data-testid="tcp-deal-btn"
                    disabled={dealing || stagedAnte < 1 || stagedInitialCost > balance}
                    onClick={handleDeal}
                    className="gampo-cta-primary inline-flex h-11 min-w-[210px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-black uppercase tracking-wider shadow-[0_8px_24px_rgba(0,231,1,0.32)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>Deal Hand · {formatCompactGc(stagedInitialCost)}</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="flex w-full items-center justify-center gap-3">
                <button
                  type="button"
                  data-testid="tcp-play-btn"
                  disabled={dealing || !canAffordPlay}
                  onClick={handlePlayDecision}
                  className="gampo-cta-primary inline-flex h-11 min-w-[210px] items-center justify-center gap-2 rounded-xl px-6 text-sm font-black uppercase tracking-wider shadow-[0_8px_24px_rgba(0,231,1,0.32)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45"
                >
                  <Check className="h-4 w-4" />
                  <span>Play 1× ({formatCompactGc(activeAnte)})</span>
                </button>
                <button
                  type="button"
                  data-testid="tcp-fold-btn"
                  disabled={dealing}
                  onClick={handleFoldDecision}
                  className="inline-flex h-11 min-w-[160px] items-center justify-center gap-2 rounded-xl border border-rose-400/65 bg-rose-500/20 px-5 text-sm font-black uppercase tracking-wider text-rose-100 transition hover:bg-rose-500/30 active:scale-[0.98] disabled:opacity-45"
                >
                  <XCircle className="h-4 w-4" />
                  <span>Fold</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* PAYTABLES (PAIR PLUS · 6-CARD BONUS · ANTE BONUS) + HAND HISTORY */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {/* PAIR PLUS & ANTE BONUS */}
          <div className="rounded-2xl border border-[#e5c158]/20 bg-black/50 p-3">
            <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-amber-300">
              <Crown className="h-3.5 w-3.5" />
              Pair Plus Ladder
            </p>
            <div className="space-y-1 text-[10.5px]">
              {PAIR_PLUS_ROWS.map((row) => (
                <div
                  key={row.key}
                  className={`flex items-center justify-between rounded px-1.5 py-0.5 ${
                    showdown?.pairPlus.status === 'win' && showdown.playerEval.category === row.key
                      ? 'bg-amber-500/25 font-black text-amber-100'
                      : 'text-slate-300'
                  }`}
                >
                  <span>{row.label}</span>
                  <span className="font-mono font-black text-amber-300 tabular-nums">
                    {row.odds}
                  </span>
                </div>
              ))}
            </div>

            <p className="mt-3 mb-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-emerald-300">
              Ante Bonus (Auto-Paid)
            </p>
            <div className="grid grid-cols-2 gap-1 text-[10px]">
              {ANTE_BONUS_ROWS.map((row) => (
                <div
                  key={`ab-${row.key}`}
                  className={`flex items-center justify-between rounded px-1.5 py-0.5 ${
                    showdown?.anteBonus.status === 'win' && showdown.playerEval.category === row.key
                      ? 'bg-emerald-500/25 font-black text-emerald-100'
                      : 'bg-white/[0.03] text-slate-300'
                  }`}
                >
                  <span className="truncate">{row.label}</span>
                  <span className="font-mono font-black text-emerald-300">{row.odds}</span>
                </div>
              ))}
            </div>
          </div>

          {/* 6-CARD BONUS LADDER */}
          <div className="rounded-2xl border border-fuchsia-400/20 bg-black/50 p-3">
            <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-fuchsia-300">
              <Flame className="h-3.5 w-3.5" />
              6-Card Bonus (Best 5 of 6)
            </p>
            <div className="space-y-1 text-[10.5px]">
              {SIX_CARD_ROWS.map((row) => (
                <div
                  key={row.key}
                  className={`flex items-center justify-between rounded px-1.5 py-0.5 ${
                    showdown?.sixCardBonus.status === 'win' && showdown.sixCardCategory === row.key
                      ? 'bg-fuchsia-500/25 font-black text-fuchsia-100'
                      : 'text-slate-300'
                  }`}
                >
                  <span>{row.label}</span>
                  <span className="font-mono font-black text-fuchsia-300 tabular-nums">
                    {row.odds}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* HAND HISTORY */}
          <div className="rounded-2xl border border-[#e5c158]/20 bg-black/50 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[10px] font-black uppercase tracking-[0.16em] text-[#fde68a]">
                Table Log ({history.length})
              </span>
              <span className="text-[10px] font-semibold text-slate-400">Straight &gt; Flush</span>
            </div>
            <div className="space-y-1.5">
              {history.length === 0 ? (
                <p className="text-[11px] font-medium text-slate-400">
                  Deal your first Vegas Three Card Poker hand to record showdowns and bonus hits.
                </p>
              ) : (
                history.slice(0, 6).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="min-w-0 truncate">
                      <span className="mr-1.5 font-mono text-[10px] font-black text-slate-400">
                        #{item.handNumber}
                      </span>
                      <span className="font-bold text-slate-100">{item.playerHand}</span>
                      <span className="ml-1.5 text-[10px] text-slate-400">
                        vs {item.dealerHand}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 font-mono text-[11px] font-black tabular-nums ${
                        item.net > 0
                          ? 'text-emerald-300'
                          : item.net === 0
                            ? 'text-sky-300'
                            : 'text-rose-300'
                      }`}
                    >
                      {item.net > 0
                        ? `+${formatCompactGc(item.net)}`
                        : item.net === 0
                          ? 'PUSH'
                          : formatCompactGc(item.net)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* STICKY < md MOBILE THUMB DOCK */}
      <div
        data-mobile-thumb-bar="three-card-poker-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.68)] backdrop-blur-md md:hidden"
      >
        {!inHand ? (
          <>
            <div className="grid grid-cols-5 gap-1" role="group" aria-label="Quick chip values">
              {QUICK_CHIPS.map((chip) => {
                const active = selectedChip === chip.amount
                return (
                  <button
                    key={`tcp-m-chip-${chip.label}`}
                    type="button"
                    disabled={dealing}
                    onClick={() => {
                      triggerHaptic('tap')
                      playSound('chip')
                      setSelectedChip(chip.amount)
                    }}
                    className={`h-7 rounded-lg border text-[10px] font-black tabular-nums transition active:scale-95 disabled:opacity-40 ${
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
                disabled={dealing}
                onClick={() => addChipToSpot('ante')}
                className="flex min-h-[36px] items-center justify-center rounded-xl border border-emerald-400/50 bg-emerald-950/75 px-1.5 text-[10px] font-black text-emerald-100 active:scale-[0.97]"
              >
                +Ante ({formatCompactGc(stagedAnte)})
              </button>
              <button
                type="button"
                disabled={dealing}
                onClick={() => addChipToSpot('pairPlus')}
                className="flex min-h-[36px] items-center justify-center rounded-xl border border-amber-400/50 bg-amber-950/70 px-1.5 text-[10px] font-black text-amber-100 active:scale-[0.97]"
              >
                +PP ({formatCompactGc(stagedPairPlus)})
              </button>
              <button
                type="button"
                disabled={dealing}
                onClick={() => addChipToSpot('sixCard')}
                className="flex min-h-[36px] items-center justify-center rounded-xl border border-fuchsia-400/50 bg-fuchsia-950/70 px-1.5 text-[10px] font-black text-fuchsia-100 active:scale-[0.97]"
              >
                +6C ({formatCompactGc(stagedSixCard)})
              </button>
              <button
                type="button"
                disabled={dealing || stagedInitialCost < 1}
                onClick={handleClear}
                className="flex min-h-[36px] items-center justify-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-1.5 text-[10px] font-black text-[var(--text-secondary)] active:scale-[0.97] disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                <span>Clear</span>
              </button>
            </div>

            <button
              type="button"
              disabled={dealing || stagedAnte < 1 || stagedInitialCost > balance}
              onClick={handleDeal}
              className="gampo-cta-primary flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
            >
              <Spade className="h-4 w-4 shrink-0" />
              <span className="truncate">DEAL HAND · {formatCompactGc(stagedInitialCost)}</span>
            </button>
          </>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={dealing || !canAffordPlay}
              onClick={handlePlayDecision}
              className="gampo-cta-primary flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-black uppercase active:scale-[0.97] disabled:opacity-40"
            >
              <Check className="h-4 w-4" />
              <span>Play 1× ({formatCompactGc(activeAnte)})</span>
            </button>
            <button
              type="button"
              disabled={dealing}
              onClick={handleFoldDecision}
              className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-rose-400/65 bg-rose-500/20 px-3 text-xs font-black uppercase text-rose-100 active:scale-[0.97] disabled:opacity-40"
            >
              <XCircle className="h-4 w-4" />
              <span>Fold</span>
            </button>
          </div>
        )}
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug={GAME_SLUG}
        gameTitle="Three Card Poker"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default ThreeCardPokerGame
