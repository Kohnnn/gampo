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

const GAME_SLUG = 'ultimate-holdem' as GameSlug
const BASE_RTP_PCT = 97.8

export type UthSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export type UthRank = '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K' | 'A'

export interface UthCard {
  rank: UthRank
  suit: UthSuit
}

export type UthStreet = 'betting' | 'preflop' | 'flop' | 'river' | 'showdown'

export type UthHandRankKey =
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

export type UthBetStatus = 'win' | 'push' | 'lose' | 'fold' | 'none'

/**
 * Vegas Ultimate Texas Hold'em Blind payout ladder (profit-to-1 odds).
 * Winning hands below a Straight push on Blind (return 1x stake).
 */
export const BLIND_PAYOUT_TABLE: Readonly<Partial<Record<UthHandRankKey, number>>> = {
  straight: 1,
  flush: 1.5,
  'full-house': 3,
  'four-of-a-kind': 10,
  'straight-flush': 50,
  'royal-flush': 500,
}

/**
 * Vegas Ultimate Texas Hold'em Trips bonus paytable (profit-to-1 odds).
 * Pays based solely on the player's final 7-card hand regardless of dealer hand.
 */
export const TRIPS_PAYOUT_TABLE: Readonly<Partial<Record<UthHandRankKey, number>>> = {
  'three-of-a-kind': 3,
  straight: 4,
  flush: 7,
  'full-house': 8,
  'four-of-a-kind': 30,
  'straight-flush': 40,
  'royal-flush': 50,
}

const SUITS: readonly UthSuit[] = ['spades', 'hearts', 'diamonds', 'clubs']
const RANKS: readonly UthRank[] = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']
const SHORT_SUIT: Record<UthSuit, string> = {
  clubs: 'c',
  diamonds: 'd',
  hearts: 'h',
  spades: 's',
}
const RANK_INDEX: Record<UthRank, number> = {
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

const QUICK_CHIPS = [
  { label: '5', amount: 5 },
  { label: '25', amount: 25 },
  { label: '100', amount: 100 },
  { label: '500', amount: 500 },
  { label: '1K', amount: 1_000 },
] as const

const BLIND_LADDER_ROWS = [
  { key: 'royal-flush', label: 'Royal Flush', odds: '500:1' },
  { key: 'straight-flush', label: 'Straight Flush', odds: '50:1' },
  { key: 'four-of-a-kind', label: 'Four of a Kind', odds: '10:1' },
  { key: 'full-house', label: 'Full House', odds: '3:1' },
  { key: 'flush', label: 'Flush', odds: '1.5:1' },
  { key: 'straight', label: 'Straight', odds: '1:1' },
] as const

const TRIPS_LADDER_ROWS = [
  { key: 'royal-flush', label: 'Royal Flush', odds: '50:1' },
  { key: 'straight-flush', label: 'Straight Flush', odds: '40:1' },
  { key: 'four-of-a-kind', label: 'Four of a Kind', odds: '30:1' },
  { key: 'full-house', label: 'Full House', odds: '8:1' },
  { key: 'flush', label: 'Flush', odds: '7:1' },
  { key: 'straight', label: 'Straight', odds: '4:1' },
  { key: 'three-of-a-kind', label: 'Three of a Kind', odds: '3:1' },
] as const

interface PokerSolverHand {
  rank: number
  name: string
  descr: string
}

interface PokerSolverApi {
  Hand: {
    solve: (cards: string[]) => PokerSolverHand
    winners: (hands: PokerSolverHand[]) => PokerSolverHand[]
  }
}

const solverApi = pokerSolver as PokerSolverApi

function toSolverCode(card: UthCard): string {
  const r = card.rank === '10' ? 'T' : card.rank
  return `${r}${SHORT_SUIT[card.suit]}`
}

function classifySolverHand(solved: PokerSolverHand): UthHandRankKey {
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

export function createShuffledUthDeck(scope = 'ultimate-holdem:deck'): UthCard[] {
  const fresh: UthCard[] = []
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      fresh.push({ rank, suit })
    }
  }
  return shuffle(scope, fresh)
}

export function describeUthHandStrength(
  holeCards: readonly UthCard[],
  communityCards: readonly UthCard[],
): string {
  if (holeCards.length < 2) return 'Place Ante to Deal'
  const combined = [...holeCards, ...communityCards]
  if (combined.length < 5) {
    const [a, b] = holeCards
    if (a.rank === b.rank) return `Pocket ${a.rank}s`
    const suited = a.suit === b.suit
    const diff = Math.abs(RANK_INDEX[a.rank] - RANK_INDEX[b.rank])
    const highRank = RANK_INDEX[a.rank] >= RANK_INDEX[b.rank] ? a.rank : b.rank
    if (suited && (diff === 1 || (a.rank === 'A' && b.rank === '2') || (b.rank === 'A' && a.rank === '2'))) {
      return `Suited Connectors (${a.rank}${b.rank})`
    }
    if (suited) return `Suited ${highRank}-High`
    return `${highRank}-High`
  }
  const solved = solverApi.Hand.solve(combined.map(toSolverCode))
  if (solved.rank === 9 && /royal/i.test(solved.descr)) return 'Royal Flush'
  return solved.descr || solved.name
}

export interface UthShowdownInput {
  playerHole: readonly UthCard[]
  dealerHole: readonly UthCard[]
  community: readonly UthCard[]
  ante: number
  blind?: number
  playBet: number
  trips?: number
  folded?: boolean
  oddsMode?: OddsMode
}

export interface UthShowdownResult {
  folded: boolean
  outcome: 'player' | 'dealer' | 'tie' | 'fold'
  dealerQualifies: boolean
  playerHandKey: UthHandRankKey
  dealerHandKey: UthHandRankKey
  playerHandName: string
  dealerHandName: string
  ante: { stake: number; status: UthBetStatus; payout: number }
  blind: { stake: number; status: UthBetStatus; payout: number; odds: number }
  play: { stake: number; status: UthBetStatus; payout: number }
  trips: { stake: number; status: UthBetStatus; payout: number; odds: number }
  totalStaked: number
  totalReturn: number
  net: number
}

/**
 * Pure deterministic Vegas Ultimate Texas Hold'em showdown evaluator.
 * - Dealer qualifies with Pair or better (rank >= 2).
 * - If dealer does NOT qualify, Ante pushes (1x return); Play & Blind still resolve normally.
 * - Blind pays according to BLIND_PAYOUT_TABLE when player wins with Straight+, pushes on lesser wins.
 * - Trips pays according to TRIPS_PAYOUT_TABLE regardless of dealer hand (forfeited on Fold).
 */
export function evaluateUltimateHoldemShowdown(input: UthShowdownInput): UthShowdownResult {
  const anteStake = round2(Math.max(0, input.ante))
  const blindStake = round2(Math.max(0, input.blind ?? anteStake))
  const playStake = input.folded ? 0 : round2(Math.max(0, input.playBet))
  const tripsStake = round2(Math.max(0, input.trips ?? 0))
  const mode: OddsMode = input.oddsMode ?? 'strict'

  const totalStaked = round2(anteStake + blindStake + playStake + tripsStake)

  const playerAll = [...input.playerHole, ...input.community]
  const dealerAll = [...input.dealerHole, ...input.community]

  const playerSolved =
    playerAll.length >= 5
      ? solverApi.Hand.solve(playerAll.map(toSolverCode))
      : { rank: 1, name: 'High Card', descr: 'High Card' }
  const dealerSolved =
    dealerAll.length >= 5
      ? solverApi.Hand.solve(dealerAll.map(toSolverCode))
      : { rank: 1, name: 'High Card', descr: 'High Card' }

  const playerHandKey = classifySolverHand(playerSolved)
  const dealerHandKey = classifySolverHand(dealerSolved)
  const playerHandName = playerHandKey === 'royal-flush' ? 'Royal Flush' : playerSolved.descr || playerSolved.name
  const dealerHandName = dealerHandKey === 'royal-flush' ? 'Royal Flush' : dealerSolved.descr || dealerSolved.name
  const dealerQualifies = dealerSolved.rank >= 2

  if (input.folded) {
    return {
      folded: true,
      outcome: 'fold',
      dealerQualifies,
      playerHandKey,
      dealerHandKey,
      playerHandName,
      dealerHandName,
      ante: { stake: anteStake, status: 'lose', payout: 0 },
      blind: { stake: blindStake, status: 'lose', payout: 0, odds: 0 },
      play: { stake: 0, status: 'fold', payout: 0 },
      trips: { stake: tripsStake, status: tripsStake > 0 ? 'lose' : 'none', payout: 0, odds: 0 },
      totalStaked,
      totalReturn: 0,
      net: round2(-totalStaked),
    }
  }

  const winners = solverApi.Hand.winners([playerSolved, dealerSolved])
  const playerWon = winners.includes(playerSolved) && !winners.includes(dealerSolved)
  const isTie = winners.includes(playerSolved) && winners.includes(dealerSolved)
  const outcome: 'player' | 'dealer' | 'tie' = isTie ? 'tie' : playerWon ? 'player' : 'dealer'

  const winReturn = (stake: number, profitOdds: number): number => {
    if (stake <= 0) return 0
    const baseTotalMult = 1 + profitOdds
    const appliedMult =
      mode === 'strict' ? baseTotalMult : oddsPayoutMultiplier(baseTotalMult, 0.978, mode)
    return round2(stake * appliedMult)
  }

  // 1. Ante settlement: pushes whenever dealer doesn't qualify (even if player wins or loses) or on tie
  let anteStatus: UthBetStatus = 'lose'
  let antePayout = 0
  if (isTie || !dealerQualifies) {
    anteStatus = 'push'
    antePayout = anteStake
  } else if (playerWon) {
    anteStatus = 'win'
    antePayout = winReturn(anteStake, 1)
  }

  // 2. Play settlement: always evaluates against dealer hand (1:1 win, push on tie, lose otherwise)
  let playStatus: UthBetStatus = 'lose'
  let playPayout = 0
  if (isTie) {
    playStatus = 'push'
    playPayout = playStake
  } else if (playerWon) {
    playStatus = 'win'
    playPayout = winReturn(playStake, 1)
  }

  // 3. Blind settlement: always evaluates against dealer hand; pays ladder on Straight+ win, pushes on lesser win or tie
  let blindStatus: UthBetStatus = 'lose'
  let blindPayout = 0
  let blindOdds = 0
  if (isTie) {
    blindStatus = 'push'
    blindPayout = blindStake
  } else if (playerWon) {
    const ladderOdds = BLIND_PAYOUT_TABLE[playerHandKey]
    if (typeof ladderOdds === 'number' && ladderOdds > 0) {
      blindStatus = 'win'
      blindOdds = ladderOdds
      blindPayout = winReturn(blindStake, ladderOdds)
    } else {
      blindStatus = 'push'
      blindPayout = blindStake
    }
  }

  // 4. Trips settlement: evaluates purely on player's 7-card hand regardless of dealer hand or qualification
  let tripsStatus: UthBetStatus = tripsStake > 0 ? 'lose' : 'none'
  let tripsPayout = 0
  let tripsOdds = 0
  if (tripsStake > 0) {
    const tOdds = TRIPS_PAYOUT_TABLE[playerHandKey]
    if (typeof tOdds === 'number' && tOdds > 0) {
      tripsStatus = 'win'
      tripsOdds = tOdds
      tripsPayout = winReturn(tripsStake, tOdds)
    }
  }

  const totalReturn = round2(antePayout + blindPayout + playPayout + tripsPayout)
  const net = round2(totalReturn - totalStaked)

  return {
    folded: false,
    outcome,
    dealerQualifies,
    playerHandKey,
    dealerHandKey,
    playerHandName,
    dealerHandName,
    ante: { stake: anteStake, status: anteStatus, payout: antePayout },
    blind: { stake: blindStake, status: blindStatus, payout: blindPayout, odds: blindOdds },
    play: { stake: playStake, status: playStatus, payout: playPayout },
    trips: { stake: tripsStake, status: tripsStatus, payout: tripsPayout, odds: tripsOdds },
    totalStaked,
    totalReturn,
    net,
  }
}

interface UthHistoryItem {
  id: string
  handNumber: number
  outcome: UthShowdownResult['outcome']
  playerHandName: string
  dealerHandName: string
  dealerQualifies: boolean
  net: number
  totalReturn: number
}

const STREET_STEPS: ReadonlyArray<{ id: UthStreet; label: string; sub: string }> = [
  { id: 'betting', label: 'Ante', sub: 'Ante + Blind' },
  { id: 'preflop', label: 'Pre-Flop', sub: '4× / 3× / Check' },
  { id: 'flop', label: 'Flop', sub: '2× / Check' },
  { id: 'river', label: 'Turn+River', sub: '1× / Fold' },
  { id: 'showdown', label: 'Showdown', sub: 'Dealer Pair+' },
]

function statusPillClasses(status: UthBetStatus): string {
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

export function UltimateHoldemGame() {
  const balance = useWalletStore((s) => s.balance)
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const [selectedChip, setSelectedChip] = useState<number>(25)
  const [chipTarget, setChipTarget] = useState<'ante' | 'trips'>('ante')
  const [stagedAnte, setStagedAnte] = useState<number>(25)
  const [stagedTrips, setStagedTrips] = useState<number>(0)
  const [lastBetConfig, setLastBetConfig] = useState<{ ante: number; trips: number }>({
    ante: 25,
    trips: 0,
  })

  const [street, setStreet] = useState<UthStreet>('betting')
  const [dealing, setDealing] = useState(false)
  const [activeAnte, setActiveAnte] = useState(0)
  const [activeTrips, setActiveTrips] = useState(0)
  const [playMultiplier, setPlayMultiplier] = useState<0 | 1 | 2 | 3 | 4>(0)
  const [playBet, setPlayBet] = useState(0)

  const [playerHole, setPlayerHole] = useState<UthCard[]>([])
  const [dealerHole, setDealerHole] = useState<UthCard[]>([])
  const [fullCommunity, setFullCommunity] = useState<UthCard[]>([])
  const [revealedCommunityCount, setRevealedCommunityCount] = useState<number>(0)
  const [dealerRevealed, setDealerRevealed] = useState(false)

  const [showdown, setShowdown] = useState<UthShowdownResult | null>(null)
  const [calloutBanner, setCalloutBanner] = useState<{
    headline: string
    subline: string
    tone: 'win' | 'push' | 'lose' | 'mega'
  } | null>(null)

  const [history, setHistory] = useState<UthHistoryItem[]>([])
  const [results, setResults] = useState<BetResult[]>([])

  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string | null>(
    'Ultimate Texas Hold’em open! Place Ante (mirrors Blind) + optional Trips.',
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

  const inHand = street === 'preflop' || street === 'flop' || street === 'river'
  const visibleCommunity = useMemo(
    () => fullCommunity.slice(0, revealedCommunityCount),
    [fullCommunity, revealedCommunityCount],
  )
  const playerStrength = useMemo(
    () => describeUthHandStrength(playerHole, visibleCommunity),
    [playerHole, visibleCommunity],
  )

  const stagedInitialCost = round2(stagedAnte * 2 + stagedTrips)

  const addChipToBet = useCallback(
    (target: 'ante' | 'trips') => {
      if (inHand || dealing) return
      const liveBalance = walletStore.getState().balance
      const currentCost = round2(stagedAnte * 2 + stagedTrips)
      const unitFactor = target === 'ante' ? 2 : 1
      const maxAddable = round2(Math.max(0, (liveBalance - currentCost) / unitFactor))
      if (maxAddable < 1) {
        playSound('lose')
        setHostCallout('Insufficient GC balance for additional chips.')
        return
      }
      const addAmt = round2(Math.min(selectedChip, maxAddable))
      triggerHaptic('tap')
      playSound('chip')
      setChipTarget(target)
      if (target === 'ante') {
        setStagedAnte((prev) => round2(prev + addAmt))
      } else {
        setStagedTrips((prev) => round2(prev + addAmt))
      }
      setCalloutBanner(null)
    },
    [dealing, inHand, selectedChip, stagedAnte, stagedTrips],
  )

  const handleClearBets = useCallback(() => {
    if (inHand || dealing) return
    playSound('click')
    setStagedAnte(0)
    setStagedTrips(0)
    setCalloutBanner(null)
  }, [dealing, inHand])

  const handleDoubleBets = useCallback(() => {
    if (inHand || dealing) return
    const currentCost = round2(stagedAnte * 2 + stagedTrips)
    if (currentCost < 1) return
    const liveBalance = walletStore.getState().balance
    const scale = currentCost * 2 <= liveBalance ? 2 : liveBalance > currentCost ? liveBalance / currentCost : 1
    if (scale <= 1) {
      playSound('lose')
      return
    }
    playSound('chip')
    setStagedAnte((prev) => round2(prev * scale))
    setStagedTrips((prev) => round2(prev * scale))
  }, [dealing, inHand, stagedAnte, stagedTrips])

  const handleRebet = useCallback(() => {
    if (inHand || dealing) return
    const wantedCost = round2(lastBetConfig.ante * 2 + lastBetConfig.trips)
    if (wantedCost < 1) return
    const liveBalance = walletStore.getState().balance
    if (liveBalance < 2) {
      playSound('lose')
      return
    }
    const scale = wantedCost <= liveBalance ? 1 : liveBalance / wantedCost
    playSound('chip')
    setStagedAnte(round2(Math.max(1, lastBetConfig.ante * scale)))
    setStagedTrips(round2(lastBetConfig.trips * scale))
    setCalloutBanner(null)
  }, [dealing, inHand, lastBetConfig])

  const finalizeShowdown = useCallback(
    (
      pHole: UthCard[],
      dHole: UthCard[],
      board: UthCard[],
      anteAmt: number,
      tripsAmt: number,
      committedPlayAmt: number,
      folded: boolean,
    ) => {
      const res = evaluateUltimateHoldemShowdown({
        playerHole: pHole,
        dealerHole: dHole,
        community: board,
        ante: anteAmt,
        blind: anteAmt,
        playBet: committedPlayAmt,
        trips: tripsAmt,
        folded,
        oddsMode,
      })

      setDealerRevealed(true)
      setRevealedCommunityCount(5)
      setStreet('showdown')
      setDealing(false)
      setShowdown(res)

      if (res.totalReturn > 0) {
        creditReturn(res.totalReturn, GAME_SLUG, {
          outcome: res.outcome,
          playerHand: res.playerHandName,
          dealerHand: res.dealerHandName,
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
            id: `uth-${hNum}-${receipt?.nonce ?? Date.now()}`,
            handNumber: hNum,
            outcome: res.outcome,
            playerHandName: res.playerHandName,
            dealerHandName: res.dealerHandName,
            dealerQualifies: res.dealerQualifies,
            net: res.net,
            totalReturn: res.totalReturn,
          },
          ...prev,
        ].slice(0, 36),
      )

      const mult = res.totalStaked > 0 ? round2(res.totalReturn / res.totalStaked) : 0
      setResults((prev) =>
        [
          {
            id: `uth-res-${hNum}`,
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
              playerHand: res.playerHandName,
              dealerHand: res.dealerHandName,
              dealerQualifies: res.dealerQualifies,
            },
          },
          ...prev,
        ].slice(0, 40),
      )

      const isPremiumHand =
        res.playerHandKey === 'royal-flush' ||
        res.playerHandKey === 'straight-flush' ||
        res.playerHandKey === 'four-of-a-kind' ||
        res.playerHandKey === 'full-house'

      if (folded) {
        playSound('lose')
        triggerHaptic('tap')
        setHostMood('bust')
        setHostCallout('Hand folded on the river — fresh deck ready.')
        setCalloutBanner({
          headline: 'FOLDED ON RIVER',
          subline: `Forfeited ${formatCredits(res.totalStaked)}`,
          tone: 'lose',
        })
      } else if ((isPremiumHand && res.totalReturn > 0) || mult >= getBigWinThreshold(GAME_SLUG)) {
        playSound('slotJackpot')
        playSound('bigwin')
        triggerHaptic('bigWin')
        setHostMood('bigwin')
        setHostCallout(
          `${res.playerHandName.toUpperCase()}! +${formatCompactGc(res.totalReturn)} PAID!`,
        )
        setCalloutBanner({
          headline: `${res.playerHandName.toUpperCase()}!`,
          subline: `+${formatCredits(res.totalReturn)} returned (Net +${formatCredits(res.net)})`,
          tone: 'mega',
        })
        setCutIn({
          id: `uth-cutin-${hNum}`,
          title: res.playerHandName.toUpperCase(),
          subtitle: `BLIND & TRIPS CRUSH · +${formatCompactGc(res.totalReturn)}`,
          badge: 'VEGAS SHOWDOWN MONSTER',
          mascotSrc: '/assets/games/hosts/host-poker-win.webp?v=2120',
          accentHex: '#00e701',
          secondaryHex: '#064e3b',
          durationMs: 900,
        })
        setBigWin({
          amount: res.totalReturn,
          multiplier: Math.max(mult, res.blind.odds > 0 ? res.blind.odds + 1 : mult),
          hitContext: res.playerHandName.toUpperCase(),
          hitSubdetail: `Dealer: ${res.dealerHandName}${res.dealerQualifies ? '' : ' (No Qualify)'}`,
        })
      } else if (res.outcome === 'player') {
        playSound('win')
        triggerHaptic('win')
        setHostMood('win')
        setHostCallout(
          res.dealerQualifies
            ? `You win with ${res.playerHandName}! +${formatCompactGc(res.totalReturn)}!`
            : `You win with ${res.playerHandName}! Dealer didn’t qualify (Ante pushed).`,
        )
        setCalloutBanner({
          headline: `YOU WIN · ${res.playerHandName.toUpperCase()}`,
          subline: `${res.dealerQualifies ? 'Dealer Qualified' : 'Dealer No Qualify (Ante Push)'} · +${formatCredits(res.totalReturn)}`,
          tone: 'win',
        })
      } else if (res.outcome === 'tie') {
        playSound('chip')
        triggerHaptic('tap')
        setHostMood('idle')
        setHostCallout(`Split pot on ${res.playerHandName} — Ante, Blind & Play pushed.`)
        setCalloutBanner({
          headline: `PUSH · ${res.playerHandName.toUpperCase()}`,
          subline: `${formatCredits(res.totalReturn)} returned`,
          tone: 'push',
        })
      } else if (res.trips.status === 'win') {
        playSound('win')
        triggerHaptic('win')
        setHostMood('win')
        setHostCallout(
          `Dealer won showdown, but your Trips (${res.trips.odds}:1) still paid +${formatCompactGc(res.trips.payout)}!`,
        )
        setCalloutBanner({
          headline: `TRIPS BONUS HIT ${res.trips.odds}:1!`,
          subline: `Dealer ${res.dealerHandName} · Returned ${formatCredits(res.totalReturn)}`,
          tone: 'win',
        })
      } else {
        playSound('lose')
        triggerHaptic('tap')
        setHostMood('bust')
        setHostCallout(
          res.dealerQualifies
            ? `Dealer wins with ${res.dealerHandName}.`
            : `Dealer wins (${res.dealerHandName}, no qualify) — Ante pushed.`,
        )
        setCalloutBanner({
          headline: `DEALER WINS · ${res.dealerHandName.toUpperCase()}`,
          subline: res.dealerQualifies
            ? `Your hand: ${res.playerHandName}`
            : `Dealer did not qualify — Ante (${formatCredits(res.ante.payout)}) pushed`,
          tone: 'lose',
        })
      }
    },
    [creditReturn, oddsMode],
  )

  const handleDealHand = useCallback(
    (overrideAnte?: number, overrideTrips?: number) => {
      if (inHand || dealing) return
      const anteAmt = round2(overrideAnte ?? stagedAnte)
      const tripsAmt = round2(overrideTrips ?? stagedTrips)
      if (anteAmt < 1) {
        playSound('click')
        setHostCallout('Place at least 1 GC on Ante to deal a hand!')
        return
      }
      const initialCost = round2(anteAmt * 2 + tripsAmt)
      if (!placeStake(initialCost, GAME_SLUG)) {
        playSound('lose')
        setHostCallout('Insufficient GC balance for Ante + mirrored Blind + Trips.')
        return
      }

      clearTimers()
      setLastBetConfig({ ante: anteAmt, trips: tripsAmt })
      setActiveAnte(anteAmt)
      setActiveTrips(tripsAmt)
      setPlayMultiplier(0)
      setPlayBet(0)
      setShowdown(null)
      setCalloutBanner(null)
      setDealerRevealed(false)
      setRevealedCommunityCount(0)

      const receipt = nextRoll('ultimate-holdem:hand')
      receiptRef.current = receipt
      const deck = createShuffledUthDeck(`ultimate-holdem:deck:${receipt.nonce}`)
      const pHole = [deck[0], deck[1]]
      const dHole = [deck[2], deck[3]]
      const board = [deck[4], deck[5], deck[6], deck[7], deck[8]]

      setPlayerHole(pHole)
      setDealerHole(dHole)
      setFullCommunity(board)
      setStreet('preflop')
      setHostMood('deal')
      setHostCallout('Pre-Flop! Raise Play 4×, Play 3×, or Check to see the Flop.')
      playSound('deal')
      triggerHaptic('spinKick')
    },
    [clearTimers, dealing, inHand, placeStake, stagedAnte, stagedTrips],
  )

  const commitPlayBetAndRunout = useCallback(
    (mult: 1 | 2 | 3 | 4) => {
      if (!inHand || dealing) return
      const required = round2(activeAnte * mult)
      if (!placeStake(required, GAME_SLUG)) {
        playSound('lose')
        setHostCallout(`Need ${formatCredits(required)} GC to Play ${mult}×!`)
        return
      }

      clearTimers()
      setPlayMultiplier(mult)
      setPlayBet(required)
      setDealing(true)
      setHostMood('tension')
      setHostCallout(`PLAY ${mult}× LOCKED (${formatCompactGc(required)})! Running out the board…`)
      playSound('chip')
      triggerHaptic('allIn')

      const fast = storeTurbo || reducedMotion
      const stepDelay = reducedMotion ? 20 : fast ? 140 : 420

      if (revealedCommunityCount < 3) {
        const t1 = window.setTimeout(() => {
          setRevealedCommunityCount(3)
          playSound('card')
        }, stepDelay)
        const t2 = window.setTimeout(() => {
          setRevealedCommunityCount(5)
          playSound('card')
        }, stepDelay * 2)
        const t3 = window.setTimeout(() => {
          playSound('flip')
          finalizeShowdown(playerHole, dealerHole, fullCommunity, activeAnte, activeTrips, required, false)
        }, stepDelay * 3)
        timersRef.current = [t1, t2, t3]
      } else if (revealedCommunityCount < 5) {
        const t1 = window.setTimeout(() => {
          setRevealedCommunityCount(5)
          playSound('card')
        }, stepDelay)
        const t2 = window.setTimeout(() => {
          playSound('flip')
          finalizeShowdown(playerHole, dealerHole, fullCommunity, activeAnte, activeTrips, required, false)
        }, stepDelay * 2)
        timersRef.current = [t1, t2]
      } else {
        const t1 = window.setTimeout(() => {
          playSound('flip')
          finalizeShowdown(playerHole, dealerHole, fullCommunity, activeAnte, activeTrips, required, false)
        }, stepDelay)
        timersRef.current = [t1]
      }
    },
    [
      activeAnte,
      activeTrips,
      clearTimers,
      dealing,
      dealerHole,
      finalizeShowdown,
      fullCommunity,
      inHand,
      placeStake,
      playerHole,
      reducedMotion,
      revealedCommunityCount,
      storeTurbo,
    ],
  )

  const handleCheck = useCallback(() => {
    if (dealing) return
    if (street === 'preflop') {
      playSound('card')
      triggerHaptic('tap')
      setRevealedCommunityCount(3)
      setStreet('flop')
      setHostMood('deal')
      setHostCallout('Flop dealt! Play 2× or Check to see Turn + River.')
    } else if (street === 'flop') {
      playSound('card')
      triggerHaptic('tap')
      setRevealedCommunityCount(5)
      setStreet('river')
      setHostMood('tension')
      setHostCallout('Turn & River out! Final decision: Play 1× or Fold.')
    }
  }, [dealing, street])

  const handleFold = useCallback(() => {
    if (dealing || street !== 'river') return
    clearTimers()
    finalizeShowdown(playerHole, dealerHole, fullCommunity, activeAnte, activeTrips, 0, true)
  }, [
    activeAnte,
    activeTrips,
    clearTimers,
    dealing,
    dealerHole,
    finalizeShowdown,
    fullCommunity,
    playerHole,
    street,
  ])

  const handleQuickNewDeal = useCallback(() => {
    if (inHand || dealing) return
    if (stagedAnte >= 1) {
      handleDealHand(stagedAnte, stagedTrips)
      return
    }
    const liveBalance = walletStore.getState().balance
    const fallbackAnte = round2(Math.min(lastBetConfig.ante || selectedChip, Math.floor(liveBalance / 2)))
    if (fallbackAnte >= 1) {
      setStagedAnte(fallbackAnte)
      setStagedTrips(0)
      handleDealHand(fallbackAnte, 0)
    }
  }, [dealing, handleDealHand, inHand, lastBetConfig.ante, selectedChip, stagedAnte, stagedTrips])

  useGameSpacebar(handleQuickNewDeal, !inHand && !dealing)

  const shownAnte = inHand || street === 'showdown' ? activeAnte : stagedAnte
  const shownBlind = shownAnte
  const shownTrips = inHand || street === 'showdown' ? activeTrips : stagedTrips
  const shownPlay = inHand || street === 'showdown' ? playBet : 0

  const canAfford4x = balance >= round2(activeAnte * 4)
  const canAfford3x = balance >= round2(activeAnte * 3)
  const canAfford2x = balance >= round2(activeAnte * 2)
  const canAfford1x = balance >= round2(activeAnte * 1)

  const renderCircleChip = (amount: number) => {
    if (amount <= 0) return null
    const denom = chipDenominationForAmount(amount)
    return (
      <ChipStack
        value={denom}
        count={Math.min(3, Math.max(1, Math.ceil(amount / denom)))}
        size="sm"
        label={formatCompactGc(amount, false)}
      />
    )
  }

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock activeRound={inHand || dealing} results={results}>
      {/* Obsidian & Emerald VIP Vegas Poker Felt Arena */}
      <div
        className="relative mx-auto w-full max-w-[1180px] overflow-x-clip rounded-2xl border border-[#e5c158]/35 p-2.5 shadow-[0_24px_64px_rgba(0,0,0,0.8)] sm:p-4"
        style={{
          backgroundImage: `
            radial-gradient(ellipse at 50% 18%, rgba(16, 185, 129, 0.24), transparent 56%),
            radial-gradient(ellipse at 50% 100%, rgba(245, 196, 81, 0.10), transparent 50%),
            linear-gradient(180deg, #0b1412 0%, #061c15 48%, #04100c 100%)
          `,
        }}
      >
        {/* Top Studio Telemetry Header */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e5c158]/25 bg-black/55 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-400/50 bg-emerald-500/15 text-emerald-300">
              <Spade className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-1.5">
                <h2 className="text-xs font-black uppercase tracking-[0.16em] text-[#fde68a] sm:text-sm">
                  Ultimate Texas Hold&apos;em
                </h2>
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-emerald-300 ring-1 ring-emerald-400/40">
                  Blind 500:1
                </span>
              </div>
              <p className="text-[10px] font-semibold text-slate-400">
                4× Pre-Flop · 2× Flop · 1× River · Dealer Qualifies Pair+ · Trips up to 50:1
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-bold tabular-nums">
            <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-slate-200">
              Balance:{' '}
              <strong className="text-[#fde68a]">{formatCompactGc(balance)}</strong>
            </span>
            <span
              className="hidden items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-black sm:inline-flex"
              style={{
                borderColor: `${oddsCfg.accentHex}45`,
                backgroundColor: `${oddsCfg.accentHex}15`,
                color: oddsCfg.accentHex,
              }}
            >
              <ShieldCheck className="h-3 w-3" />
              {effectiveRtpPct.toFixed(1)}% RTP
            </span>
          </div>
        </div>

        {/* Live2D Studio Host: Cole (poker) */}
        <div className="mb-3">
          <Live2DTableHost hostId="poker" mood={hostMood} callout={hostCallout} compact />
        </div>

        {/* STREET PROGRESS BAR (fixed height, zero CLS) */}
        <div className="mb-3 grid grid-cols-5 gap-1 rounded-xl border border-white/10 bg-black/50 p-1.5">
          {STREET_STEPS.map((step) => {
            const active = street === step.id
            return (
              <div
                key={step.id}
                className={`flex flex-col items-center justify-center rounded-lg border px-1.5 py-1 text-center transition ${
                  active
                    ? 'border-[#00e701]/70 bg-[#00e701]/15 text-white shadow-[0_0_12px_rgba(0,231,1,0.22)]'
                    : 'border-transparent bg-white/[0.02] text-slate-400'
                }`}
              >
                <span className="text-[10px] font-black uppercase tracking-wider leading-tight">
                  {step.label}
                </span>
                <span className="hidden text-[8.5px] font-semibold opacity-80 sm:block">
                  {step.sub}
                </span>
              </div>
            )
          })}
        </div>

        {/* MAIN EMERALD VELVET POKER TABLE FELT */}
        <div className="relative mb-3 rounded-2xl border-2 border-[#e5c158]/35 bg-[radial-gradient(ellipse_at_50%_38%,rgba(14,104,70,0.62),rgba(5,36,25,0.95)_70%,rgba(3,20,14,0.98)_100%)] p-3 shadow-[inset_0_10px_38px_rgba(0,0,0,0.72)] sm:p-5">
          {/* Out-of-flow floating showdown callout banner (zero layout shift) */}
          <div className="pointer-events-none absolute inset-x-0 top-2.5 z-20 flex justify-center px-3">
            <AnimatePresence>
              {calloutBanner && !dealing && (
                <motion.div
                  key={calloutBanner.headline}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -10, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className={`inline-flex flex-col items-center rounded-xl border px-3.5 py-1.5 text-center shadow-2xl backdrop-blur-md ${
                    calloutBanner.tone === 'mega'
                      ? 'border-amber-300 bg-emerald-950/95 text-amber-100 shadow-[0_0_28px_rgba(251,191,36,0.58)]'
                      : calloutBanner.tone === 'win'
                        ? 'border-emerald-300/80 bg-emerald-950/92 text-emerald-100 shadow-[0_0_22px_rgba(16,185,129,0.45)]'
                        : calloutBanner.tone === 'push'
                          ? 'border-sky-300/75 bg-slate-950/92 text-sky-100'
                          : 'border-rose-400/55 bg-rose-950/90 text-rose-100'
                  }`}
                >
                  <span className="text-xs font-black uppercase tracking-wider">
                    {calloutBanner.headline}
                  </span>
                  <span className="text-[10px] font-bold opacity-90 tabular-nums">
                    {calloutBanner.subline}
                  </span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* 1. DEALER HOLE CARDS ROW */}
          <div className="mb-4 flex flex-col items-center">
            <div className="mb-2 flex min-h-[24px] items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-[#fde68a]">
                Dealer
              </span>
              {showdown ? (
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${
                    showdown.dealerQualifies
                      ? 'border-amber-300/70 bg-amber-400/15 text-amber-200'
                      : 'border-sky-300/70 bg-sky-500/15 text-sky-200'
                  }`}
                >
                  {showdown.dealerHandName} ·{' '}
                  {showdown.dealerQualifies ? 'Qualifies' : 'No Qualify (Ante Push)'}
                </span>
              ) : (
                <span className="rounded-full border border-white/10 bg-black/40 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                  Qualifies with Pair or Better
                </span>
              )}
            </div>

            <div className="flex min-h-[108px] items-center justify-center gap-2.5">
              {dealerHole.length === 2 ? (
                dealerHole.map((card, idx) => (
                  <CardDeckView
                    key={`dealer-${card.rank}-${card.suit}-${idx}`}
                    rank={card.rank}
                    suit={card.suit}
                    faceUp={dealerRevealed}
                    size="sm"
                    dealDelay={idx * 0.08}
                    turbo={storeTurbo}
                    outcome={
                      showdown
                        ? showdown.outcome === 'dealer'
                          ? 'win'
                          : showdown.outcome === 'tie'
                            ? 'push'
                            : undefined
                        : undefined
                    }
                  />
                ))
              ) : (
                <>
                  <div className="h-[104px] w-[74px] rounded-[11px] border-2 border-dashed border-[#e5c158]/25 bg-black/20" />
                  <div className="h-[104px] w-[74px] rounded-[11px] border-2 border-dashed border-[#e5c158]/25 bg-black/20" />
                </>
              )}
            </div>
          </div>

          {/* 2. FIVE COMMUNITY CARD SLOTS (fixed geometry across every street) */}
          <div className="mb-4 flex flex-col items-center">
            <span className="mb-1.5 text-[9.5px] font-black uppercase tracking-[0.22em] text-emerald-200/75">
              Community Board (Flop · Turn · River)
            </span>
            <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2.5">
              {Array.from({ length: 5 }, (_, idx) => {
                const card = idx < revealedCommunityCount ? fullCommunity[idx] : null
                const slotLabel = idx < 3 ? 'FLOP' : idx === 3 ? 'TURN' : 'RIVER'
                return (
                  <div
                    key={`comm-slot-${idx}`}
                    className="relative flex h-[104px] w-[62px] items-center justify-center min-[400px]:w-[68px] sm:h-[104px] sm:w-[74px]"
                  >
                    {card ? (
                      <CardDeckView
                        rank={card.rank}
                        suit={card.suit}
                        faceUp
                        size="sm"
                        dealDelay={(idx % 3) * 0.07}
                        turbo={storeTurbo}
                        className="!w-full"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center rounded-[11px] border border-dashed border-emerald-300/30 bg-black/25">
                        <span className="text-[9px] font-black tracking-widest text-emerald-200/40">
                          {slotLabel}
                        </span>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          {/* 3. VEGAS BETTING CIRCLES (TRIPS · ANTE · BLIND · PLAY) */}
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
            {/* TRIPS CIRCLE */}
            <button
              type="button"
              data-testid="uth-trips-circle"
              disabled={inHand || dealing}
              onClick={() => addChipToBet('trips')}
              onContextMenu={(e) => {
                e.preventDefault()
                if (!inHand && !dealing) setStagedTrips(0)
              }}
              className={`flex min-h-[86px] flex-col items-center justify-between rounded-2xl border-2 px-2.5 py-2 text-center transition active:scale-[0.98] disabled:cursor-default ${
                showdown?.trips.status === 'win'
                  ? 'border-amber-300 bg-amber-500/25 shadow-[0_0_22px_rgba(251,191,36,0.45)]'
                  : chipTarget === 'trips' && !inHand
                    ? 'border-amber-300 bg-[#1a2e25]/90'
                    : 'border-[#e5c158]/40 bg-black/35 hover:border-amber-300/80'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[9.5px] font-black uppercase tracking-wider">
                <span className="text-amber-200">Trips</span>
                <span className="text-[#fde68a]">Up to 50:1</span>
              </div>
              <div className="flex min-h-[34px] items-center justify-center">
                {shownTrips > 0 ? (
                  renderCircleChip(shownTrips)
                ) : (
                  <span className="text-[10px] font-bold text-slate-400">Optional Bonus</span>
                )}
              </div>
              <div className="min-h-[18px]">
                {showdown && showdown.trips.stake > 0 && (
                  <span
                    className={`rounded-full border px-1.5 py-0.5 text-[9px] font-black uppercase ${statusPillClasses(showdown.trips.status)}`}
                  >
                    {showdown.trips.status === 'win'
                      ? `WIN ${showdown.trips.odds}:1 (+${formatCompactGc(showdown.trips.payout)})`
                      : 'MISS'}
                  </span>
                )}
              </div>
            </button>

            {/* ANTE CIRCLE */}
            <button
              type="button"
              data-testid="uth-ante-circle"
              disabled={inHand || dealing}
              onClick={() => addChipToBet('ante')}
              onContextMenu={(e) => {
                e.preventDefault()
                if (!inHand && !dealing) setStagedAnte(0)
              }}
              className={`flex min-h-[86px] flex-col items-center justify-between rounded-2xl border-2 px-2.5 py-2 text-center transition active:scale-[0.98] disabled:cursor-default ${
                showdown?.ante.status === 'win'
                  ? 'border-emerald-300 bg-emerald-500/25 shadow-[0_0_22px_rgba(16,185,129,0.45)]'
                  : chipTarget === 'ante' && !inHand
                    ? 'border-[#00e701] bg-[#0e3f2d]/90'
                    : 'border-emerald-400/45 bg-black/35 hover:border-emerald-300'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[9.5px] font-black uppercase tracking-wider">
                <span className="text-emerald-200">Ante</span>
                <span className="text-[#fde68a]">1:1</span>
              </div>
              <div className="flex min-h-[34px] items-center justify-center">
                {shownAnte > 0 ? (
                  renderCircleChip(shownAnte)
                ) : (
                  <span className="text-[10px] font-bold text-slate-400">Tap to Stake</span>
                )}
              </div>
              <div className="min-h-[18px]">
                {showdown && (
                  <span
                    className={`rounded-full border px-1.5 py-0.5 text-[9px] font-black uppercase ${statusPillClasses(showdown.ante.status)}`}
                  >
                    {showdown.ante.status === 'win'
                      ? `WIN +${formatCompactGc(showdown.ante.payout)}`
                      : showdown.ante.status === 'push'
                        ? 'PUSH (1×)'
                        : 'LOSE'}
                  </span>
                )}
              </div>
            </button>

            {/* BLIND CIRCLE (AUTO-MIRRORED EQUAL TO ANTE) */}
            <div
              data-testid="uth-blind-circle"
              className={`flex min-h-[86px] flex-col items-center justify-between rounded-2xl border-2 px-2.5 py-2 text-center ${
                showdown?.blind.status === 'win'
                  ? 'border-emerald-300 bg-emerald-500/25 shadow-[0_0_22px_rgba(16,185,129,0.45)]'
                  : 'border-emerald-400/35 bg-black/35'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[9.5px] font-black uppercase tracking-wider">
                <span className="text-emerald-200">Blind</span>
                <span className="text-[#fde68a]">Auto = Ante</span>
              </div>
              <div className="flex min-h-[34px] items-center justify-center">
                {shownBlind > 0 ? (
                  renderCircleChip(shownBlind)
                ) : (
                  <span className="text-[10px] font-bold text-slate-400">Mirrors Ante</span>
                )}
              </div>
              <div className="min-h-[18px]">
                {showdown && (
                  <span
                    className={`rounded-full border px-1.5 py-0.5 text-[9px] font-black uppercase ${statusPillClasses(showdown.blind.status)}`}
                  >
                    {showdown.blind.status === 'win'
                      ? `WIN ${showdown.blind.odds}:1`
                      : showdown.blind.status === 'push'
                        ? 'PUSH (1×)'
                        : 'LOSE'}
                  </span>
                )}
              </div>
            </div>

            {/* PLAY CIRCLE (4× / 3× / 2× / 1×) */}
            <div
              data-testid="uth-play-circle"
              className={`flex min-h-[86px] flex-col items-center justify-between rounded-2xl border-2 px-2.5 py-2 text-center ${
                showdown?.play.status === 'win'
                  ? 'border-emerald-300 bg-emerald-500/25 shadow-[0_0_22px_rgba(16,185,129,0.45)]'
                  : shownPlay > 0
                    ? 'border-[#fde047] bg-[#163d2d]/90'
                    : 'border-white/20 bg-black/35'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[9.5px] font-black uppercase tracking-wider">
                <span className="text-amber-200">Play Bet</span>
                <span className="text-[#fde68a]">
                  {playMultiplier > 0 ? `${playMultiplier}× Ante` : '1× – 4×'}
                </span>
              </div>
              <div className="flex min-h-[34px] items-center justify-center">
                {shownPlay > 0 ? (
                  renderCircleChip(shownPlay)
                ) : (
                  <span className="text-[10px] font-bold text-slate-400">
                    {inHand ? 'Pending Street' : '1:1 on Win'}
                  </span>
                )}
              </div>
              <div className="min-h-[18px]">
                {showdown && (
                  <span
                    className={`rounded-full border px-1.5 py-0.5 text-[9px] font-black uppercase ${statusPillClasses(showdown.play.status)}`}
                  >
                    {showdown.play.status === 'win'
                      ? `WIN +${formatCompactGc(showdown.play.payout)}`
                      : showdown.play.status === 'push'
                        ? 'PUSH (1×)'
                        : showdown.play.status === 'fold'
                          ? 'FOLDED'
                          : 'LOSE'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 4. PLAYER HOLE CARDS + LIVE HAND STRENGTH BADGE */}
          <div className="flex flex-col items-center">
            <div className="mb-2 flex min-h-[108px] items-center justify-center gap-2.5">
              {playerHole.length === 2 ? (
                playerHole.map((card, idx) => (
                  <CardDeckView
                    key={`player-${card.rank}-${card.suit}-${idx}`}
                    rank={card.rank}
                    suit={card.suit}
                    faceUp
                    size="sm"
                    dealDelay={idx * 0.08}
                    turbo={storeTurbo}
                    outcome={
                      showdown
                        ? showdown.outcome === 'player'
                          ? 'win'
                          : showdown.outcome === 'tie'
                            ? 'push'
                            : 'lose'
                        : undefined
                    }
                  />
                ))
              ) : (
                <>
                  <div className="h-[104px] w-[74px] rounded-[11px] border-2 border-dashed border-emerald-300/30 bg-black/20" />
                  <div className="h-[104px] w-[74px] rounded-[11px] border-2 border-dashed border-emerald-300/30 bg-black/20" />
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-200">
                Your Hand
              </span>
              <span
                data-testid="uth-hand-strength"
                className="inline-flex items-center gap-1 rounded-full border border-emerald-400/50 bg-black/60 px-3 py-0.5 text-xs font-black text-emerald-200"
              >
                <Sparkles className="h-3 w-3 text-[#fde68a]" />
                {showdown ? showdown.playerHandName : playerStrength}
              </span>
            </div>
          </div>

          {/* DESKTOP ACTION BAR (hidden on < md; swaps in-place per street so zero vertical shift) */}
          <div className="mt-4 hidden min-h-[58px] flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 md:flex">
            {!inHand ? (
              <>
                <div className="flex items-center gap-1.5" role="group" aria-label="Select chip value">
                  <span className="mr-1 text-[10px] font-black uppercase tracking-wider text-slate-400">
                    Chip
                  </span>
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
                        className={`h-9 min-w-[44px] rounded-xl border px-2.5 text-xs font-black tabular-nums transition active:scale-95 disabled:opacity-40 ${
                          active
                            ? 'border-[#fde047] bg-[#fde047]/20 text-[#fde68a] shadow-[0_0_14px_rgba(253,224,71,0.3)]'
                            : 'border-white/12 bg-black/45 text-slate-200 hover:border-white/30 hover:text-white'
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
                    onClick={handleClearBets}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/12 bg-black/45 px-3 text-xs font-bold text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={dealing || lastBetConfig.ante < 1}
                    onClick={handleRebet}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/12 bg-black/45 px-3 text-xs font-bold text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Rebet
                  </button>
                  <button
                    type="button"
                    disabled={dealing || stagedInitialCost < 1}
                    onClick={handleDoubleBets}
                    className="inline-flex h-10 items-center rounded-xl border border-white/12 bg-black/45 px-3 text-xs font-black text-slate-200 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
                  >
                    2×
                  </button>
                  <button
                    type="button"
                    data-testid="uth-deal-btn"
                    disabled={dealing || stagedAnte < 1}
                    onClick={() => handleDealHand()}
                    className="gampo-cta-primary inline-flex h-11 min-w-[208px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-black uppercase tracking-wider shadow-[0_8px_24px_rgba(0,231,1,0.3)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45"
                  >
                    <Spade className="h-4 w-4" />
                    <span>
                      {street === 'showdown' ? 'DEAL NEXT' : 'DEAL HAND'} ·{' '}
                      {formatCompactGc(stagedInitialCost)}
                    </span>
                  </button>
                </div>
              </>
            ) : street === 'preflop' ? (
              <div className="flex w-full items-center justify-center gap-3">
                <button
                  type="button"
                  data-testid="uth-play-4x"
                  disabled={dealing || !canAfford4x}
                  onClick={() => commitPlayBetAndRunout(4)}
                  className="gampo-cta-primary inline-flex h-11 min-w-[168px] items-center justify-center gap-1.5 rounded-xl px-5 text-sm font-black uppercase tracking-wider shadow-[0_8px_22px_rgba(0,231,1,0.3)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
                >
                  <Flame className="h-4 w-4" />
                  <span>Play 4× ({formatCompactGc(activeAnte * 4)})</span>
                </button>
                <button
                  type="button"
                  data-testid="uth-play-3x"
                  disabled={dealing || !canAfford3x}
                  onClick={() => commitPlayBetAndRunout(3)}
                  className="inline-flex h-11 min-w-[164px] items-center justify-center gap-1.5 rounded-xl border border-amber-300/75 bg-amber-400/20 px-5 text-sm font-black uppercase tracking-wider text-amber-100 transition hover:bg-amber-400/30 active:scale-[0.98] disabled:opacity-40"
                >
                  <Trophy className="h-4 w-4 text-amber-300" />
                  <span>Play 3× ({formatCompactGc(activeAnte * 3)})</span>
                </button>
                <button
                  type="button"
                  data-testid="uth-check-btn"
                  disabled={dealing}
                  onClick={handleCheck}
                  className="inline-flex h-11 min-w-[144px] items-center justify-center gap-1.5 rounded-xl border border-sky-400/55 bg-sky-500/20 px-5 text-sm font-black uppercase tracking-wider text-sky-100 transition hover:bg-sky-500/30 active:scale-[0.98] disabled:opacity-40"
                >
                  <Check className="h-4 w-4" />
                  <span>Check</span>
                </button>
              </div>
            ) : street === 'flop' ? (
              <div className="flex w-full items-center justify-center gap-3">
                <button
                  type="button"
                  data-testid="uth-play-2x"
                  disabled={dealing || !canAfford2x}
                  onClick={() => commitPlayBetAndRunout(2)}
                  className="gampo-cta-primary inline-flex h-11 min-w-[180px] items-center justify-center gap-1.5 rounded-xl px-5 text-sm font-black uppercase tracking-wider shadow-[0_8px_22px_rgba(0,231,1,0.3)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
                >
                  <Crown className="h-4 w-4" />
                  <span>Play 2× ({formatCompactGc(activeAnte * 2)})</span>
                </button>
                <button
                  type="button"
                  data-testid="uth-check-btn"
                  disabled={dealing}
                  onClick={handleCheck}
                  className="inline-flex h-11 min-w-[152px] items-center justify-center gap-1.5 rounded-xl border border-sky-400/55 bg-sky-500/20 px-5 text-sm font-black uppercase tracking-wider text-sky-100 transition hover:bg-sky-500/30 active:scale-[0.98] disabled:opacity-40"
                >
                  <Check className="h-4 w-4" />
                  <span>Check</span>
                </button>
              </div>
            ) : (
              <div className="flex w-full items-center justify-center gap-3">
                <button
                  type="button"
                  data-testid="uth-play-1x"
                  disabled={dealing || !canAfford1x}
                  onClick={() => commitPlayBetAndRunout(1)}
                  className="gampo-cta-primary inline-flex h-11 min-w-[180px] items-center justify-center gap-1.5 rounded-xl px-5 text-sm font-black uppercase tracking-wider shadow-[0_8px_22px_rgba(0,231,1,0.3)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
                >
                  <Check className="h-4 w-4" />
                  <span>Play 1× ({formatCompactGc(activeAnte)})</span>
                </button>
                <button
                  type="button"
                  data-testid="uth-fold-btn"
                  disabled={dealing}
                  onClick={handleFold}
                  className="inline-flex h-11 min-w-[152px] items-center justify-center gap-1.5 rounded-xl border border-rose-400/65 bg-rose-500/20 px-5 text-sm font-black uppercase tracking-wider text-rose-100 transition hover:bg-rose-500/30 active:scale-[0.98] disabled:opacity-40"
                >
                  <XCircle className="h-4 w-4" />
                  <span>Fold</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* BLIND & TRIPS PAYTABLE REFERENCE + HAND HISTORY */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#e5c158]/20 bg-black/50 p-3">
            <div>
              <p className="mb-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-emerald-300">
                Blind Payout Ladder
              </p>
              <div className="space-y-1 text-[10.5px]">
                {BLIND_LADDER_ROWS.map((row) => (
                  <div
                    key={`bl-${row.key}`}
                    className={`flex items-center justify-between rounded px-1.5 py-0.5 ${
                      showdown?.blind.status === 'win' && showdown.playerHandKey === row.key
                        ? 'bg-emerald-500/25 font-black text-emerald-200'
                        : 'text-slate-300'
                    }`}
                  >
                    <span>{row.label}</span>
                    <span className="font-mono font-black text-[#fde68a] tabular-nums">
                      {row.odds}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-amber-300">
                Trips Bonus Ladder
              </p>
              <div className="space-y-1 text-[10.5px]">
                {TRIPS_LADDER_ROWS.map((row) => (
                  <div
                    key={`tr-${row.key}`}
                    className={`flex items-center justify-between rounded px-1.5 py-0.5 ${
                      showdown?.trips.status === 'win' && showdown.playerHandKey === row.key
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
            </div>
          </div>

          <div className="rounded-xl border border-[#e5c158]/20 bg-black/50 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[10px] font-black uppercase tracking-[0.18em] text-[#fde68a]">
                Table Hand History ({history.length})
              </span>
              <span className="text-[10px] font-semibold text-slate-400">
                Dealer qualifies Pair+
              </span>
            </div>
            <div className="space-y-1.5">
              {history.length === 0 ? (
                <p className="text-[11px] font-medium text-slate-400">
                  Deal your first Vegas Ultimate Texas Hold&apos;em hand to track showdown breakdowns.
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
                      <span className="font-bold text-slate-100">{item.playerHandName}</span>
                      <span className="ml-1.5 text-[10px] text-slate-400">
                        vs {item.dealerHandName}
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
        data-mobile-thumb-bar="ultimate-holdem-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.68)] backdrop-blur-md md:hidden"
      >
        {!inHand ? (
          <>
            <div className="grid grid-cols-5 gap-1" role="group" aria-label="Quick chip values">
              {QUICK_CHIPS.map((chip) => {
                const active = selectedChip === chip.amount
                return (
                  <button
                    key={`uth-m-chip-${chip.label}`}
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

            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={dealing}
                onClick={() => addChipToBet('ante')}
                className="flex min-h-[36px] items-center justify-center rounded-xl border border-emerald-400/50 bg-emerald-950/75 px-2 text-[10.5px] font-black text-emerald-100 active:scale-[0.97]"
              >
                +Ante ({formatCompactGc(stagedAnte)})
              </button>
              <button
                type="button"
                disabled={dealing}
                onClick={() => addChipToBet('trips')}
                className="flex min-h-[36px] items-center justify-center rounded-xl border border-amber-400/45 bg-amber-950/70 px-2 text-[10.5px] font-black text-amber-100 active:scale-[0.97]"
              >
                +Trips ({formatCompactGc(stagedTrips)})
              </button>
              <button
                type="button"
                disabled={dealing || stagedInitialCost < 1}
                onClick={handleClearBets}
                className="flex min-h-[36px] items-center justify-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-2 text-[10.5px] font-black text-[var(--text-secondary)] active:scale-[0.97] disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                <span>Clear</span>
              </button>
            </div>

            <button
              type="button"
              disabled={dealing || stagedAnte < 1}
              onClick={() => handleDealHand()}
              className="gampo-cta-primary flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
            >
              <Spade className="h-4 w-4 shrink-0" />
              <span className="truncate">
                {street === 'showdown' ? 'DEAL NEXT' : 'DEAL HAND'} ·{' '}
                {formatCompactGc(stagedInitialCost)}
              </span>
            </button>
          </>
        ) : street === 'preflop' ? (
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              disabled={dealing || !canAfford4x}
              onClick={() => commitPlayBetAndRunout(4)}
              className="gampo-cta-primary flex min-h-[46px] flex-col items-center justify-center rounded-xl px-2 text-[11px] font-black uppercase active:scale-[0.97] disabled:opacity-40"
            >
              <span>Play 4×</span>
              <span className="text-[9px] opacity-85 tabular-nums">
                {formatCompactGc(activeAnte * 4)}
              </span>
            </button>
            <button
              type="button"
              disabled={dealing || !canAfford3x}
              onClick={() => commitPlayBetAndRunout(3)}
              className="flex min-h-[46px] flex-col items-center justify-center rounded-xl border border-amber-300/75 bg-amber-400/20 px-2 text-[11px] font-black uppercase text-amber-100 active:scale-[0.97] disabled:opacity-40"
            >
              <span>Play 3×</span>
              <span className="text-[9px] opacity-85 tabular-nums">
                {formatCompactGc(activeAnte * 3)}
              </span>
            </button>
            <button
              type="button"
              disabled={dealing}
              onClick={handleCheck}
              className="flex min-h-[46px] items-center justify-center rounded-xl border border-sky-400/55 bg-sky-500/20 px-2 text-xs font-black uppercase text-sky-100 active:scale-[0.97] disabled:opacity-40"
            >
              Check
            </button>
          </div>
        ) : street === 'flop' ? (
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={dealing || !canAfford2x}
              onClick={() => commitPlayBetAndRunout(2)}
              className="gampo-cta-primary flex min-h-[46px] items-center justify-center gap-1 rounded-xl px-3 text-xs font-black uppercase active:scale-[0.97] disabled:opacity-40"
            >
              <span>Play 2× ({formatCompactGc(activeAnte * 2)})</span>
            </button>
            <button
              type="button"
              disabled={dealing}
              onClick={handleCheck}
              className="flex min-h-[46px] items-center justify-center rounded-xl border border-sky-400/55 bg-sky-500/20 px-3 text-xs font-black uppercase text-sky-100 active:scale-[0.97] disabled:opacity-40"
            >
              Check
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={dealing || !canAfford1x}
              onClick={() => commitPlayBetAndRunout(1)}
              className="gampo-cta-primary flex min-h-[46px] items-center justify-center gap-1 rounded-xl px-3 text-xs font-black uppercase active:scale-[0.97] disabled:opacity-40"
            >
              <span>Play 1× ({formatCompactGc(activeAnte)})</span>
            </button>
            <button
              type="button"
              disabled={dealing}
              onClick={handleFold}
              className="flex min-h-[46px] items-center justify-center gap-1 rounded-xl border border-rose-400/65 bg-rose-500/20 px-3 text-xs font-black uppercase text-rose-100 active:scale-[0.97] disabled:opacity-40"
            >
              <XCircle className="h-3.5 w-3.5" />
              <span>Fold</span>
            </button>
          </div>
        )}
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="ultimate-holdem"
        gameTitle="Ultimate Texas Hold'em"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default UltimateHoldemGame
