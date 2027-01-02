import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ChevronsUp,
  Crown,
  Flame,
  Hand,
  Layers,
  PlusCircle,
  RotateCcw,
  Shield,
  Sparkles,
  Split,
  Trash2,
  Zap,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { nextRoll, shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { formatCredits, round2 } from '../../core/format'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
  type OddsMode,
} from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'
import { PlayingCard } from '../../engines/table/CardDeckView'
import { ChipStack, chipBreakdown, type ChipValue } from '../../engines/table/ChipStack'

const GAME_SLUG = 'speed-blackjack' as GameSlug
const BASE_RTP_PCT = 98.5

export type SpeedSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export type SpeedShoeDecks = 1 | 6

export interface SpeedCard {
  rank: string
  suit: SpeedSuit
  value: number
}

export interface SpeedHandEval {
  total: number
  soft: boolean
  isBlackjack: boolean
  isBust: boolean
  label: string
}

export type SpeedSideBetKind = 'perfectPairs' | 'poker213' | 'hot3'

export interface SpeedSideBetEval {
  kind: SpeedSideBetKind
  tier: string
  oddsLabel: string
  odds: number
  totalMultiplier: number
}

export interface SpeedSideBetWin {
  id: string
  kind: SpeedSideBetKind
  tier: string
  oddsLabel: string
  stake: number
  payout: number
  profit: number
}

export interface SpeedPlayerHand {
  id: string
  isSplit: boolean
  cards: SpeedCard[]
  stake: number
  doubled: boolean
  stood: boolean
  busted: boolean
  outcome?: 'blackjack' | 'win' | 'push' | 'lose'
  payout?: number
}

interface LastRoundConfig {
  mainStake: number
  ppStake: number
  p213Stake: number
  hot3Stake: number
}

const SUITS: readonly SpeedSuit[] = ['clubs', 'diamonds', 'hearts', 'spades']
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const
const CHIP_DENOMS: readonly ChipValue[] = [5, 25, 100, 500]
const SIDE_BET_PRESETS = [0, 5, 10, 25, 50] as const

const POKER_RANK_ORDER: Record<string, number> = {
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

function isRedSuit(suit: SpeedSuit): boolean {
  return suit === 'hearts' || suit === 'diamonds'
}

function hiLoValue(rank: string): number {
  if (rank === '2' || rank === '3' || rank === '4' || rank === '5' || rank === '6') return 1
  if (rank === '10' || rank === 'J' || rank === 'Q' || rank === 'K' || rank === 'A') return -1
  return 0
}

function createSpeedShoe(decks: SpeedShoeDecks, seq: number): SpeedCard[] {
  const raw = Array.from({ length: decks }, (_, deckIdx) =>
    SUITS.flatMap((suit) =>
      RANKS.map((rank) => ({
        rank,
        suit,
        value: rank === 'A' ? 11 : ['K', 'Q', 'J'].includes(rank) ? 10 : Number(rank),
        deckIdx,
      })),
    ),
  ).flat()
  return shuffle(`speed-blackjack:shoe:${decks}d:${seq}`, raw).map(
    ({ deckIdx: _deckIdx, ...card }) => card,
  )
}

export function evaluateSpeedHand(
  hand: readonly SpeedCard[],
  allowNatural = true,
): SpeedHandEval {
  let sum = hand.reduce((acc, card) => acc + card.value, 0)
  let softAces = hand.filter((card) => card.rank === 'A').length
  while (sum > 21 && softAces > 0) {
    sum -= 10
    softAces -= 1
  }
  const soft = softAces > 0 && sum <= 21
  const isBust = sum > 21
  const isBlackjack = allowNatural && hand.length === 2 && sum === 21
  let label = String(sum)
  if (isBlackjack) label = 'Blackjack 21'
  else if (isBust) label = `Bust ${sum}`
  else if (soft && sum < 21) label = `Soft ${sum}`
  return { total: sum, soft, isBlackjack, isBust, label }
}

/**
 * Perfect Pairs side bet (player initial 2 cards):
 * - Perfect Pair (same rank & suit): 25× profit (26× return)
 * - Colored Pair (same rank & color): 12× profit (13× return)
 * - Mixed Pair (same rank, different color): 6× profit (7× return)
 */
export function evaluateSpeedPerfectPairs(cards: readonly SpeedCard[]): SpeedSideBetEval | null {
  if (cards.length < 2) return null
  const [c1, c2] = cards
  if (c1.rank !== c2.rank) return null
  if (c1.suit === c2.suit) {
    return {
      kind: 'perfectPairs',
      tier: 'Perfect Pair',
      oddsLabel: '25×',
      odds: 25,
      totalMultiplier: 26,
    }
  }
  if (isRedSuit(c1.suit) === isRedSuit(c2.suit)) {
    return {
      kind: 'perfectPairs',
      tier: 'Colored Pair',
      oddsLabel: '12×',
      odds: 12,
      totalMultiplier: 13,
    }
  }
  return {
    kind: 'perfectPairs',
    tier: 'Mixed Pair',
    oddsLabel: '6×',
    odds: 6,
    totalMultiplier: 7,
  }
}

/**
 * 21+3 Poker side bet (player initial 2 cards + dealer upcard):
 * - Suited Trips: 100×
 * - Straight Flush: 40×
 * - Three of a Kind: 30×
 * - Straight: 10×
 * - Flush: 5×
 */
export function evaluateSpeed21Plus3(
  playerCards: readonly SpeedCard[],
  dealerUp: SpeedCard | undefined,
): SpeedSideBetEval | null {
  if (playerCards.length < 2 || !dealerUp) return null
  const trio = [playerCards[0], playerCards[1], dealerUp]
  const allSameRank = trio[0].rank === trio[1].rank && trio[1].rank === trio[2].rank
  const allSameSuit = trio[0].suit === trio[1].suit && trio[1].suit === trio[2].suit
  const vals = trio.map((c) => POKER_RANK_ORDER[c.rank] ?? 0).sort((a, b) => a - b)
  const isNormalStraight = vals[1] === vals[0] + 1 && vals[2] === vals[1] + 1
  const isAceLowStraight = vals[0] === 2 && vals[1] === 3 && vals[2] === 14
  const isStraight = isNormalStraight || isAceLowStraight

  if (allSameRank && allSameSuit) {
    return { kind: 'poker213', tier: 'Suited Trips', oddsLabel: '100×', odds: 100, totalMultiplier: 101 }
  }
  if (isStraight && allSameSuit) {
    return { kind: 'poker213', tier: 'Straight Flush', oddsLabel: '40×', odds: 40, totalMultiplier: 41 }
  }
  if (allSameRank) {
    return { kind: 'poker213', tier: 'Three of a Kind', oddsLabel: '30×', odds: 30, totalMultiplier: 31 }
  }
  if (isStraight) {
    return { kind: 'poker213', tier: 'Straight', oddsLabel: '10×', odds: 10, totalMultiplier: 11 }
  }
  if (allSameSuit) {
    return { kind: 'poker213', tier: 'Flush', oddsLabel: '5×', odds: 5, totalMultiplier: 6 }
  }
  return null
}

/**
 * Hot-3 live side bet (player initial 2 cards + dealer upcard total 19, 20, or 21):
 * - Triple 7s (7-7-7): 100×
 * - Suited 21: 20×
 * - Unsuited 21: 4×
 * - Total 20: 2×
 * - Total 19: 1×
 */
export function evaluateSpeedHot3(
  playerCards: readonly SpeedCard[],
  dealerUp: SpeedCard | undefined,
): SpeedSideBetEval | null {
  if (playerCards.length < 2 || !dealerUp) return null
  const trio = [playerCards[0], playerCards[1], dealerUp]

  if (trio[0].rank === '7' && trio[1].rank === '7' && trio[2].rank === '7') {
    return { kind: 'hot3', tier: 'Triple 7s', oddsLabel: '100×', odds: 100, totalMultiplier: 101 }
  }

  let aceCount = 0
  let baseLow = 0
  for (const c of trio) {
    if (c.rank === 'A') {
      aceCount += 1
      baseLow += 1
    } else {
      baseLow += c.value
    }
  }

  // Pick the best qualifying Ace-flexible sum <= 21 (21 > 20 > 19)
  let bestSum = -1
  for (let highAces = 0; highAces <= aceCount; highAces += 1) {
    const candidate = baseLow + highAces * 10
    if (candidate <= 21 && candidate > bestSum) {
      bestSum = candidate
    }
  }

  const allSameSuit = trio[0].suit === trio[1].suit && trio[1].suit === trio[2].suit
  if (bestSum === 21) {
    if (allSameSuit) {
      return { kind: 'hot3', tier: 'Suited 21', oddsLabel: '20×', odds: 20, totalMultiplier: 21 }
    }
    return { kind: 'hot3', tier: 'Hot 21', oddsLabel: '4×', odds: 4, totalMultiplier: 5 }
  }
  if (bestSum === 20) {
    return { kind: 'hot3', tier: 'Hot 20', oddsLabel: '2×', odds: 2, totalMultiplier: 3 }
  }
  if (bestSum === 19) {
    return { kind: 'hot3', tier: 'Hot 19', oddsLabel: '1×', odds: 1, totalMultiplier: 2 }
  }
  return null
}

function settleSpeedHand(
  hand: Pick<SpeedPlayerHand, 'cards' | 'stake'>,
  dealerCards: readonly SpeedCard[],
  isSplit: boolean,
  oddsMode: OddsMode,
): { outcome: 'blackjack' | 'win' | 'push' | 'lose'; payout: number } {
  const playerEval = evaluateSpeedHand(hand.cards, !isSplit)
  const dealerEval = evaluateSpeedHand(dealerCards, true)

  if (playerEval.isBust) return { outcome: 'lose', payout: 0 }
  if (playerEval.isBlackjack && !dealerEval.isBlackjack) {
    const mult = oddsMode === 'strict' ? 2.5 : oddsPayoutMultiplier(2.5, BASE_RTP_PCT / 100, oddsMode)
    return { outcome: 'blackjack', payout: round2(hand.stake * mult) }
  }
  if (dealerEval.isBlackjack && !playerEval.isBlackjack) {
    return { outcome: 'lose', payout: 0 }
  }
  if (playerEval.isBlackjack && dealerEval.isBlackjack) {
    return { outcome: 'push', payout: hand.stake }
  }
  if (dealerEval.isBust || playerEval.total > dealerEval.total) {
    const mult = oddsMode === 'strict' ? 2 : oddsPayoutMultiplier(2, BASE_RTP_PCT / 100, oddsMode)
    return { outcome: 'win', payout: round2(hand.stake * mult) }
  }
  if (playerEval.total === dealerEval.total) {
    return { outcome: 'push', payout: hand.stake }
  }
  return { outcome: 'lose', payout: 0 }
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${GAME_SLUG}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function ScorePill({
  text,
  tone,
}: {
  text: string
  tone: 'neutral' | 'win' | 'bj' | 'lose' | 'push'
}) {
  const styles: Record<typeof tone, string> = {
    neutral: 'border-[#f5cf6b]/45 bg-[#081d22] text-[#f3efe3]',
    win: 'border-[#10d978] bg-[#10d978] text-[#052014] shadow-[0_0_14px_rgba(16,217,120,0.42)]',
    bj: 'border-[#fde07a] bg-gradient-to-r from-[#f5cf6b] via-[#ffe699] to-[#e0aa3e] text-[#1f1604] shadow-[0_0_20px_rgba(245,207,107,0.62)]',
    lose: 'border-[#ef4466] bg-[#ef4466] text-white shadow-[0_0_14px_rgba(239,68,102,0.4)]',
    push: 'border-[#38bdf8] bg-[#0284c7] text-white',
  }
  return (
    <motion.span
      key={`${text}-${tone}`}
      initial={{ scale: 0.85, opacity: 0.7 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.12 }}
      className={`inline-flex min-w-[44px] items-center justify-center rounded-full border px-2.5 py-0.5 text-[11px] font-black tracking-wide tabular-nums shadow-md ${styles[tone]}`}
    >
      {text}
    </motion.span>
  )
}

function IdleSlots() {
  return (
    <div className="flex h-[112px] items-center justify-center sm:h-[134px]" aria-hidden="true">
      <div className="flex items-center">
        {[0, 1].map((slot) => (
          <div
            key={slot}
            className={`h-[104px] w-[74px] rounded-[11px] border border-dashed border-[#f5cf6b]/35 bg-[#051a1b]/55 shadow-inner sm:h-[126px] sm:w-[88px] ${
              slot > 0 ? '-ml-4' : ''
            }`}
          />
        ))}
      </div>
    </div>
  )
}

export function SpeedBlackjackGame() {
  const shoeSeqRef = useRef(1)
  const [deckCount, setDeckCount] = useState<SpeedShoeDecks>(6)
  const [shoeCards, setShoeCards] = useState<SpeedCard[]>(() => createSpeedShoe(6, 1))
  const [runningCount, setRunningCount] = useState(0)

  const [selectedChip, setSelectedChip] = useState<ChipValue>(25)
  const [dockStake, setDockStake] = useState<number>(25)
  const [ppStake, setPpStake] = useState<number>(0)
  const [p213Stake, setP213Stake] = useState<number>(0)
  const [hot3Stake, setHot3Stake] = useState<number>(0)
  const [lastRoundCfg, setLastRoundCfg] = useState<LastRoundConfig | null>(null)

  const [hands, setHands] = useState<SpeedPlayerHand[]>([])
  const [activeHandIndex, setActiveHandIndex] = useState(0)
  const [dealer, setDealer] = useState<SpeedCard[]>([])
  const [round, setRound] = useState(false)
  const [insurancePrompt, setInsurancePrompt] = useState(false)
  const [insuranceStake, setInsuranceStake] = useState(0)

  const [hotStreak, setHotStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [sideBetWins, setSideBetWins] = useState<SpeedSideBetWin[]>([])
  const [dealPulse, setDealPulse] = useState(false)
  const [message, setMessage] = useState('Tap Deal or press Space · Turbo VIP S17')
  const [results, setResults] = useState<BetResult[]>([])
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const bjTimerRef = useRef<number | null>(null)
  const pulseTimerRef = useRef<number | null>(null)
  const sideTimerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (bjTimerRef.current !== null) window.clearTimeout(bjTimerRef.current)
      if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current)
      if (sideTimerRef.current !== null) window.clearTimeout(sideTimerRef.current)
    },
    [],
  )

  const triggerDealPulse = useCallback(() => {
    setDealPulse(true)
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current)
    pulseTimerRef.current = window.setTimeout(() => {
      pulseTimerRef.current = null
      setDealPulse(false)
    }, 420)
  }, [])

  const switchDeckMode = useCallback(
    (nextDecks: SpeedShoeDecks) => {
      if (round || nextDecks === deckCount) return
      shoeSeqRef.current += 1
      setDeckCount(nextDecks)
      setShoeCards(createSpeedShoe(nextDecks, shoeSeqRef.current))
      setRunningCount(0)
      playSound('click')
      triggerHaptic('tap')
      setMessage(
        nextDecks === 1
          ? '1-Deck VIP Speed Shoe shuffled · Fresh 52 cards'
          : '6-Deck VIP Speed Shoe shuffled · Fresh 312 cards',
      )
    },
    [deckCount, round],
  )

  const findNextActionable = (list: readonly SpeedPlayerHand[], from: number): number => {
    for (let i = from; i < list.length; i += 1) {
      if (!list[i].stood && !list[i].busted) return i
    }
    return -1
  }

  const settleAllHands = useCallback(
    (
      finalHands: SpeedPlayerHand[],
      currentDealer: SpeedCard[],
      currentDeck: SpeedCard[],
      insStake: number,
      insuranceWon: boolean,
      baseCount: number,
    ) => {
      const deck = [...currentDeck]
      const house = [...currentDealer]
      let nextRc = baseCount

      // Reveal dealer hole card into running count
      if (house[1]) {
        nextRc += hiLoValue(house[1].rank)
      }

      const anyLive = finalHands.some((h) => !evaluateSpeedHand(h.cards, !h.isSplit).isBust)
      if (anyLive) {
        while (evaluateSpeedHand(house, true).total < 17) {
          const drawn = deck.shift()
          if (!drawn) break
          house.push(drawn)
          nextRc += hiLoValue(drawn.rank)
        }
      }

      let totalPayout = 0
      const settledHands = finalHands.map((h) => {
        const res = settleSpeedHand(h, house, h.isSplit, oddsMode)
        totalPayout = round2(totalPayout + res.payout)
        return { ...h, stood: true, outcome: res.outcome, payout: res.payout }
      })

      const insurancePayout = insuranceWon ? round2(insStake * 3) : 0
      if (totalPayout > 0) {
        creditReturn(totalPayout, GAME_SLUG, {
          deckCount,
          hands: settledHands.length,
          dealerTotal: evaluateSpeedHand(house, true).total,
        })
      }

      const totalWager = round2(settledHands.reduce((sum, h) => sum + h.stake, 0) + insStake)
      const combinedPayout = round2(totalPayout + insurancePayout)
      const dealerEval = evaluateSpeedHand(house, true)
      const net = round2(combinedPayout - totalWager)
      const wonRound = combinedPayout > totalWager
      const pushedRound = combinedPayout === totalWager && totalWager > 0

      // Update Hot-Hand Streak Meter (Push preserves streak; Win increments; Loss resets)
      if (wonRound) {
        setHotStreak((prev) => {
          const next = prev + 1
          setBestStreak((b) => Math.max(b, next))
          return next
        })
      } else if (!pushedRound) {
        setHotStreak(0)
      }

      const receipt = nextRoll(GAME_SLUG)
      const result: BetResult = {
        id: `sbj-${receipt.nonce}-${Date.now()}`,
        game: GAME_SLUG,
        stake: totalWager,
        payout: combinedPayout,
        net,
        multiplier: totalWager > 0 ? round2(combinedPayout / totalWager) : 0,
        won: wonRound,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: {
          deckCount,
          dealerTotal: dealerEval.total,
          hands: settledHands.map((h) => ({
            total: evaluateSpeedHand(h.cards, !h.isSplit).total,
            outcome: h.outcome,
          })),
        },
      }

      setShoeCards(deck)
      setRunningCount(nextRc)
      setDealer(house)
      setHands(settledHands)
      setRound(false)
      setInsurancePrompt(false)
      setResults((old) => [result, ...old].slice(0, 14))

      const hasBJ = settledHands.some((h) => h.outcome === 'blackjack')
      if (result.multiplier >= getBigWinThreshold('blackjack') && wonRound) {
        setBigWin({
          amount: combinedPayout,
          multiplier: result.multiplier,
          hitContext: hasBJ ? 'SPEED BLACKJACK 3:2' : 'VIP TABLE SWEEP',
          hitSubdetail: `Dealer ${dealerEval.label} · ${formatCredits(combinedPayout)}`,
        })
      }

      if (hasBJ) {
        setMessage(`Speed Blackjack 3:2! Returned ${formatCredits(combinedPayout)}`)
        setCutIn({
          id: `sbj-nat-${Date.now()}`,
          title: 'SPEED BLACKJACK!',
          subtitle: `3:2 Instant Payout · ${formatCredits(combinedPayout)}`,
          badge: 'VIP 21 · TURBO',
          mascotSrc: '/assets/games/hosts/host-blackjack-win.webp?v=2120',
          accentHex: '#f5cf6b',
          secondaryHex: '#0c4a3e',
          durationMs: 920,
        })
        playSound('bigwin')
        triggerHaptic('bigWin')
      } else if (wonRound) {
        setMessage(`VIP Win · Returned ${formatCredits(combinedPayout)}`)
        playSound('win')
        triggerHaptic('win')
      } else if (pushedRound) {
        setMessage('Push · Main bet returned')
        playSound('click')
      } else {
        setMessage(`Dealer takes hand (${dealerEval.label})`)
        playSound('lose')
      }
    },
    [creditReturn, deckCount, oddsMode],
  )

  const dealWithConfig = useCallback(
    (mainAmount: number, sidePP: number, side213: number, sideHot3: number) => {
      if (round) return
      const safeMain = round2(Math.max(1, mainAmount))
      const safePP = round2(Math.max(0, sidePP))
      const safe213 = round2(Math.max(0, side213))
      const safeHot3 = round2(Math.max(0, sideHot3))
      const totalSide = round2(safePP + safe213 + safeHot3)
      const totalRequired = round2(safeMain + totalSide)
      const liveBalance = useWalletStore.getState().balance

      if (totalRequired > liveBalance) {
        playSound('lose', { volumeScale: 0.35 })
        setMessage(`Need ${formatCredits(totalRequired)} (Main + Side Bets)`)
        return
      }
      if (!placeStake(safeMain, GAME_SLUG)) return
      if (totalSide > 0 && !placeStake(totalSide, GAME_SLUG)) {
        creditReturn(safeMain, GAME_SLUG, { rollback: true })
        return
      }

      setLastRoundCfg({
        mainStake: safeMain,
        ppStake: safePP,
        p213Stake: safe213,
        hot3Stake: safeHot3,
      })

      const cutThreshold = deckCount === 1 ? 14 : 52
      const reshuffled = shoeCards.length < cutThreshold
      let deck = shoeCards
      let baseRc = runningCount
      if (reshuffled) {
        shoeSeqRef.current += 1
        deck = createSpeedShoe(deckCount, shoeSeqRef.current)
        baseRc = 0
      } else {
        deck = [...shoeCards]
      }

      const p1 = deck.shift()!
      const dUp = deck.shift()!
      const p2 = deck.shift()!
      const dHole = deck.shift()!
      const playerCards = [p1, p2]
      const dealerCards = [dUp, dHole]

      // Count strictly revealed cards (p1, p2, dUp — never hole card!)
      const visibleRc = baseRc + hiLoValue(p1.rank) + hiLoValue(p2.rank) + hiLoValue(dUp.rank)

      // Evaluate all 3 interactive Live Side Bets immediately!
      const dealTs = Date.now()
      const hits: SpeedSideBetWin[] = []
      let totalSidePayout = 0
      let maxSideOdds = 0

      const pushHit = (ev: SpeedSideBetEval | null, stakeAmt: number, prefix: string) => {
        if (!ev || stakeAmt <= 0) return
        const mult =
          oddsMode === 'strict'
            ? ev.totalMultiplier
            : oddsPayoutMultiplier(ev.totalMultiplier, 0.96, oddsMode)
        const payout = round2(stakeAmt * mult)
        const profit = round2(payout - stakeAmt)
        totalSidePayout = round2(totalSidePayout + payout)
        maxSideOdds = Math.max(maxSideOdds, ev.odds)
        hits.push({
          id: `${prefix}-${dealTs}`,
          kind: ev.kind,
          tier: ev.tier,
          oddsLabel: ev.oddsLabel,
          stake: stakeAmt,
          payout,
          profit,
        })
      }

      pushHit(evaluateSpeedPerfectPairs(playerCards), safePP, 'pp')
      pushHit(evaluateSpeed21Plus3(playerCards, dUp), safe213, 'p213')
      pushHit(evaluateSpeedHot3(playerCards, dUp), safeHot3, 'hot3')

      if (sideTimerRef.current !== null) {
        window.clearTimeout(sideTimerRef.current)
        sideTimerRef.current = null
      }

      if (hits.length > 0 && totalSidePayout > 0) {
        creditReturn(totalSidePayout, GAME_SLUG, {
          sideBet: true,
          hits: hits.map((h) => `${h.tier} (${h.oddsLabel})`),
        })
        setSideBetWins(hits)
        if (maxSideOdds >= 20) {
          playSound('bigwin')
          playSound('slotCoinShower', { volumeScale: 0.85 })
          triggerHaptic('bigWin')
          setBigWin({
            amount: totalSidePayout,
            multiplier: round2(totalSidePayout / Math.max(1, totalSide)),
            hitContext: hits.map((h) => `${h.tier.toUpperCase()} ${h.oddsLabel}`).join(' + '),
            hitSubdetail: `Instant Live Side Bet Payout · ${formatCredits(totalSidePayout)}`,
          })
        } else {
          playSound('slotCoinShower', { volumeScale: 0.7 })
          playSound('win')
          triggerHaptic('win')
        }
        sideTimerRef.current = window.setTimeout(() => {
          setSideBetWins([])
          sideTimerRef.current = null
        }, turboMode ? 2200 : 4200)
      } else {
        setSideBetWins([])
      }

      const evalHand = evaluateSpeedHand(playerCards, true)
      const initHand: SpeedPlayerHand = {
        id: `shand-${dealTs}`,
        isSplit: false,
        cards: playerCards,
        stake: safeMain,
        doubled: false,
        stood: evalHand.isBlackjack,
        busted: false,
      }

      setShoeCards(deck)
      setRunningCount(visibleRc)
      setHands([initHand])
      setActiveHandIndex(0)
      setDealer(dealerCards)
      setInsuranceStake(0)
      setRound(true)
      triggerDealPulse()
      triggerHaptic('spinKick')
      playSound('deal', { rate: 1.15 })

      if (dUp.rank === 'A') {
        setInsurancePrompt(true)
        setMessage('Dealer shows Ace — Insurance 2:1?')
        return
      }

      setInsurancePrompt(false)
      if (evalHand.isBlackjack) {
        if (bjTimerRef.current !== null) window.clearTimeout(bjTimerRef.current)
        bjTimerRef.current = window.setTimeout(() => {
          settleAllHands([initHand], dealerCards, deck, 0, false, visibleRc)
        }, turboMode ? 70 : 260)
        setMessage('Natural 21! Settling 3:2…')
      } else {
        setMessage(
          reshuffled
            ? 'Fresh Shoe! Fast decision — Hit, Stand, Double, or Split'
            : 'Fast decision — Hit, Stand, Double, or Split',
        )
      }
    },
    [
      creditReturn,
      deckCount,
      oddsMode,
      placeStake,
      round,
      runningCount,
      settleAllHands,
      shoeCards,
      triggerDealPulse,
      turboMode,
    ],
  )

  const deal = useCallback(
    (amount: number) => {
      dealWithConfig(amount, ppStake, p213Stake, hot3Stake)
    },
    [dealWithConfig, hot3Stake, p213Stake, ppStake],
  )

  const handleQuickRebetDeal = useCallback(() => {
    if (round) return
    if (lastRoundCfg) {
      setDockStake(lastRoundCfg.mainStake)
      setPpStake(lastRoundCfg.ppStake)
      setP213Stake(lastRoundCfg.p213Stake)
      setHot3Stake(lastRoundCfg.hot3Stake)
      dealWithConfig(
        lastRoundCfg.mainStake,
        lastRoundCfg.ppStake,
        lastRoundCfg.p213Stake,
        lastRoundCfg.hot3Stake,
      )
    } else {
      deal(readDockStake(dockStake))
    }
  }, [deal, dealWithConfig, dockStake, lastRoundCfg, round])

  const handleInsuranceDecision = useCallback(
    (take: boolean) => {
      if (!round || !insurancePrompt || hands.length === 0) return
      const insCost = round2(hands.reduce((s, h) => s + h.stake, 0) / 2)
      let paidIns = 0

      if (take) {
        if (!placeStake(insCost, GAME_SLUG)) return
        paidIns = insCost
        setInsuranceStake(insCost)
        playSound('chip')
        triggerHaptic('tap')
      } else {
        playSound('click')
      }

      setInsurancePrompt(false)
      const dealerBJ = evaluateSpeedHand(dealer, true).isBlackjack
      if (dealerBJ) {
        if (take) {
          creditReturn(round2(paidIns * 3), GAME_SLUG, { insurance: true })
        }
        settleAllHands(hands, dealer, shoeCards, paidIns, take, runningCount)
        return
      }

      const nextIdx = findNextActionable(hands, 0)
      if (nextIdx < 0) {
        settleAllHands(hands, dealer, shoeCards, paidIns, false, runningCount)
        return
      }
      setActiveHandIndex(nextIdx)
      setMessage(take ? 'No dealer Blackjack — your turn!' : 'Insurance declined — act fast!')
    },
    [creditReturn, dealer, hands, insurancePrompt, placeStake, round, runningCount, settleAllHands, shoeCards],
  )

  const advanceOrSettle = useCallback(
    (nextHands: SpeedPlayerHand[], nextDeck: SpeedCard[], idx: number, nextRc: number) => {
      const nextActionable = findNextActionable(nextHands, idx + 1)
      if (nextActionable >= 0) {
        setShoeCards(nextDeck)
        setRunningCount(nextRc)
        setHands(nextHands)
        setActiveHandIndex(nextActionable)
        setMessage(`Split Hand ${nextActionable + 1} of ${nextHands.length} — Act!`)
        return
      }
      settleAllHands(nextHands, dealer, nextDeck, insuranceStake, false, nextRc)
    },
    [dealer, insuranceStake, settleAllHands],
  )

  const hit = useCallback(() => {
    if (!round || insurancePrompt) return
    const active = hands[activeHandIndex]
    if (!active || active.stood || active.busted) return
    const deck = [...shoeCards]
    const drawn = deck.shift()
    if (!drawn) return

    const nextRc = runningCount + hiLoValue(drawn.rank)
    const updatedCards = [...active.cards, drawn]
    const ev = evaluateSpeedHand(updatedCards, !active.isSplit)
    const updatedHand: SpeedPlayerHand = {
      ...active,
      cards: updatedCards,
      busted: ev.isBust,
      stood: ev.total >= 21,
    }
    const nextHands = hands.map((h, i) => (i === activeHandIndex ? updatedHand : h))
    triggerDealPulse()
    triggerHaptic(ev.isBust ? 'slamStop' : 'tap')
    playSound(ev.isBust ? 'lose' : 'flip', { rate: 1.12 })

    if (ev.total >= 21) {
      advanceOrSettle(nextHands, deck, activeHandIndex, nextRc)
    } else {
      setShoeCards(deck)
      setRunningCount(nextRc)
      setHands(nextHands)
      setMessage(`${ev.label} — Hit or Stand`)
    }
  }, [activeHandIndex, advanceOrSettle, hands, insurancePrompt, round, runningCount, shoeCards, triggerDealPulse])

  const stand = useCallback(() => {
    if (!round || insurancePrompt) return
    const nextHands = hands.map((h, i) => (i === activeHandIndex ? { ...h, stood: true } : h))
    triggerHaptic('tap')
    playSound('click')
    advanceOrSettle(nextHands, shoeCards, activeHandIndex, runningCount)
  }, [activeHandIndex, advanceOrSettle, hands, insurancePrompt, round, runningCount, shoeCards])

  const doubleDown = useCallback(() => {
    if (!round || insurancePrompt) return
    const active = hands[activeHandIndex]
    if (!active || active.cards.length !== 2 || !placeStake(active.stake, GAME_SLUG)) return

    const deck = [...shoeCards]
    const drawn = deck.shift()
    if (!drawn) return
    const nextRc = runningCount + hiLoValue(drawn.rank)
    const updatedCards = [...active.cards, drawn]
    const ev = evaluateSpeedHand(updatedCards, false)

    const updatedHand: SpeedPlayerHand = {
      ...active,
      cards: updatedCards,
      stake: round2(active.stake * 2),
      doubled: true,
      stood: true,
      busted: ev.isBust,
    }
    const nextHands = hands.map((h, i) => (i === activeHandIndex ? updatedHand : h))
    triggerDealPulse()
    triggerHaptic('allIn')
    playSound('chip', { rate: 1.15 })
    advanceOrSettle(nextHands, deck, activeHandIndex, nextRc)
  }, [activeHandIndex, advanceOrSettle, hands, insurancePrompt, placeStake, round, runningCount, shoeCards, triggerDealPulse])

  const splitPair = useCallback(() => {
    if (!round || insurancePrompt || hands.length >= 2) return
    const active = hands[activeHandIndex]
    if (!active || active.cards.length !== 2) return
    if (
      active.cards[0].rank !== active.cards[1].rank &&
      active.cards[0].value !== active.cards[1].value
    ) {
      return
    }
    if (!placeStake(active.stake, GAME_SLUG)) return

    const deck = [...shoeCards]
    const cA = deck.shift()!
    const cB = deck.shift()!
    const nextRc = runningCount + hiLoValue(cA.rank) + hiLoValue(cB.rank)
    const ts = Date.now()

    const handA: SpeedPlayerHand = {
      id: `${active.id}-a-${ts}`,
      isSplit: true,
      cards: [active.cards[0], cA],
      stake: active.stake,
      doubled: false,
      stood: false,
      busted: false,
    }
    const handB: SpeedPlayerHand = {
      id: `${active.id}-b-${ts}`,
      isSplit: true,
      cards: [active.cards[1], cB],
      stake: active.stake,
      doubled: false,
      stood: false,
      busted: false,
    }

    setShoeCards(deck)
    setRunningCount(nextRc)
    setHands([handA, handB])
    setActiveHandIndex(0)
    setMessage('Pair split! Playing Hand 1 of 2')
    triggerDealPulse()
    triggerHaptic('tap')
    playSound('deal', { rate: 1.15 })
  }, [activeHandIndex, hands, insurancePrompt, placeStake, round, runningCount, shoeCards, triggerDealPulse])

  const activeHand = hands[activeHandIndex]
  const canAct = Boolean(round && !insurancePrompt && activeHand && !activeHand.stood && !activeHand.busted)
  const canDouble = Boolean(canAct && activeHand && activeHand.cards.length === 2 && balance >= activeHand.stake)
  const canSplit = Boolean(
    canAct &&
      hands.length < 2 &&
      activeHand &&
      activeHand.cards.length === 2 &&
      (activeHand.cards[0].rank === activeHand.cards[1].rank ||
        activeHand.cards[0].value === activeHand.cards[1].value) &&
      balance >= activeHand.stake,
  )

  // Spacebar: Deal/Rebet when idle, or dismiss BigWinOverlay
  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (!round) {
      deal(readDockStake(dockStake))
    }
  }, Boolean(bigWin) || !round)

  // Fast keyboard hotkeys during active hand (H = Hit, S = Stand, D = Double, P = Split)
  useEffect(() => {
    if (!canAct) return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 'h') {
        e.preventDefault()
        hit()
      } else if (key === 's') {
        e.preventDefault()
        stand()
      } else if (key === 'd' && canDouble) {
        e.preventDefault()
        doubleDown()
      } else if (key === 'p' && canSplit) {
        e.preventDefault()
        splitPair()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canAct, canDouble, canSplit, doubleDown, hit, splitPair, stand])

  const tapSideBetSpot = useCallback(
    (kind: SpeedSideBetKind) => {
      if (round) return
      playSound('chip', { volumeScale: 0.65 })
      triggerHaptic('tap')
      const bump = (prev: number) => round2(Math.min(500, prev + selectedChip))
      if (kind === 'perfectPairs') setPpStake(bump)
      else if (kind === 'poker213') setP213Stake(bump)
      else setHot3Stake(bump)
    },
    [round, selectedChip],
  )

  const clearSideBet = useCallback(
    (kind: SpeedSideBetKind) => {
      if (round) return
      playSound('click')
      if (kind === 'perfectPairs') setPpStake(0)
      else if (kind === 'poker213') setP213Stake(0)
      else setHot3Stake(0)
    },
    [round],
  )

  const dealerEval = dealer.length ? evaluateSpeedHand(dealer, true) : null
  const insuranceCost = hands.length > 0 ? round2(hands.reduce((s, h) => s + h.stake, 0) / 2) : 0
  const totalCardsInShoe = deckCount * 52
  const decksRemaining = Math.max(0.5, shoeCards.length / 52)
  const trueCount = Number((runningCount / decksRemaining).toFixed(1))
  const shoeFillPct = Math.max(6, Math.min(100, Math.round((shoeCards.length / totalCardsInShoe) * 100)))
  const totalDealStake = round2(dockStake + ppStake + p213Stake + hot3Stake)
  const mainChipStack = useMemo(() => chipBreakdown(Math.max(1, dockStake), 4), [dockStake])

  const { hostMood, hostCallout } = useMemo<{
    hostMood: TableHostMood
    hostCallout: string | null
  }>(() => {
    if (sideBetWins.length > 0 && round) {
      const top = sideBetWins[0]
      return { hostMood: 'bigwin', hostCallout: `${top.tier.toUpperCase()} ${top.oddsLabel}!` }
    }
    if (!round && hands.length > 0) {
      if (hands.some((h) => h.outcome === 'blackjack')) {
        return { hostMood: 'bigwin', hostCallout: 'SPEED 21 · 3:2 PAY!' }
      }
      if (hands.some((h) => h.outcome === 'win')) {
        return {
          hostMood: hotStreak >= 3 ? 'bigwin' : 'win',
          hostCallout: hotStreak >= 3 ? `${hotStreak}× HOT HAND STREAK!` : 'FAST TABLE WIN!',
        }
      }
      if (hands.every((h) => h.outcome === 'lose')) {
        return { hostMood: 'bust', hostCallout: 'NEXT SPEED DEAL READY' }
      }
      return { hostMood: 'idle', hostCallout: 'PUSH · REBET READY' }
    }
    if (insurancePrompt) return { hostMood: 'tension', hostCallout: 'ACE UP · INSURE 2:1?' }
    if (round) {
      return {
        hostMood: dealPulse ? 'deal' : 'tension',
        hostCallout: dealPulse ? 'TURBO DEAL OUT!' : 'FAST DECISION!',
      }
    }
    return {
      hostMood: hotStreak >= 3 ? 'win' : 'idle',
      hostCallout: hotStreak >= 2 ? `HOT HAND ×${hotStreak}` : 'VIP SPEED TABLE LIVE',
    }
  }, [dealPulse, hands, hotStreak, insurancePrompt, round, sideBetWins])

  const dealerBadgeText = !dealer.length
    ? '0'
    : round
      ? String(dealer[0]?.value ?? 0)
      : dealerEval?.isBlackjack
        ? 'BJ'
        : dealerEval?.isBust
          ? `BUST ${dealerEval.total}`
          : String(dealerEval?.total ?? 0)

  const dealerBadgeTone: 'neutral' | 'win' | 'bj' | 'lose' | 'push' =
    !dealer.length || round
      ? 'neutral'
      : dealerEval?.isBust
        ? 'win'
        : dealerEval?.isBlackjack
          ? 'bj'
          : 'neutral'

  const sideBetSpots: ReadonlyArray<{
    kind: SpeedSideBetKind
    label: string
    shortLabel: string
    maxLabel: string
    stake: number
    accentBorder: string
    accentBg: string
    accentText: string
  }> = [
    {
      kind: 'perfectPairs',
      label: 'Perfect Pairs',
      shortLabel: 'Pairs',
      maxLabel: '25×',
      stake: ppStake,
      accentBorder: 'border-fuchsia-400/70',
      accentBg: 'bg-fuchsia-500/18',
      accentText: 'text-fuchsia-200',
    },
    {
      kind: 'poker213',
      label: '21+3 Poker',
      shortLabel: '21+3',
      maxLabel: '100×',
      stake: p213Stake,
      accentBorder: 'border-cyan-400/70',
      accentBg: 'bg-cyan-500/18',
      accentText: 'text-cyan-200',
    },
    {
      kind: 'hot3',
      label: 'Hot-3',
      shortLabel: 'Hot-3',
      maxLabel: '100×',
      stake: hot3Stake,
      accentBorder: 'border-amber-400/70',
      accentBg: 'bg-amber-500/18',
      accentText: 'text-amber-200',
    },
  ]

  // BetDock children: Action Grid first (surfaces directly in sticky mobile cockpit during activeRound!)
  const dockChildren = (
    <div className="space-y-2.5">
      {/* 2×2 Rapid Action Grid (always immediately thumb-accessible on mobile during active hand!) */}
      {insurancePrompt ? (
        <div className="space-y-1.5 rounded-xl border border-[#f5cf6b]/70 bg-[#1a1405]/90 p-2.5">
          <div className="flex items-center justify-between text-[11px] font-black text-[#fde68a]">
            <span className="inline-flex items-center gap-1">
              <Shield className="h-3.5 w-3.5" />
              Insurance 2:1
            </span>
            <span className="tabular-nums">{formatCredits(insuranceCost)}</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={balance < insuranceCost}
              onClick={() => handleInsuranceDecision(true)}
              className="min-h-[40px] rounded-lg bg-[#f5cf6b] text-xs font-black text-[#1a1203] transition hover:brightness-110 disabled:opacity-40"
            >
              Insure
            </button>
            <button
              type="button"
              onClick={() => handleInsuranceDecision(false)}
              className="min-h-[40px] rounded-lg border border-white/15 bg-[var(--bg-surface)] text-xs font-bold text-white transition hover:bg-[var(--bg-surface-hover)]"
            >
              No Thanks
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Speed Blackjack actions">
          <button
            type="button"
            onClick={hit}
            disabled={!canAct}
            className="flex min-h-[42px] items-center justify-between rounded-lg border border-[#10d978]/55 bg-[#10d978]/14 px-3 py-2 text-xs font-black text-white transition hover:bg-[#10d978]/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:border-[var(--border)] disabled:bg-[var(--bg-panel)] disabled:opacity-35"
          >
            <span>Hit</span>
            <PlusCircle className="h-4 w-4 text-[#10d978]" />
          </button>

          <button
            type="button"
            onClick={stand}
            disabled={!canAct}
            className="flex min-h-[42px] items-center justify-between rounded-lg border border-[#ef4466]/55 bg-[#ef4466]/14 px-3 py-2 text-xs font-black text-white transition hover:bg-[#ef4466]/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:border-[var(--border)] disabled:bg-[var(--bg-panel)] disabled:opacity-35"
          >
            <span>Stand</span>
            <Hand className="h-4 w-4 text-[#fb7185]" />
          </button>

          <button
            type="button"
            onClick={doubleDown}
            disabled={!canDouble}
            className="flex min-h-[42px] items-center justify-between rounded-lg border border-[#f5cf6b]/55 bg-[#f5cf6b]/14 px-3 py-2 text-xs font-black text-white transition hover:bg-[#f5cf6b]/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:border-[var(--border)] disabled:bg-[var(--bg-panel)] disabled:opacity-35"
          >
            <span>Double</span>
            <ChevronsUp className="h-4 w-4 text-[#f5cf6b]" />
          </button>

          <button
            type="button"
            onClick={splitPair}
            disabled={!canSplit}
            className="flex min-h-[42px] items-center justify-between rounded-lg border border-cyan-400/55 bg-cyan-400/14 px-3 py-2 text-xs font-black text-white transition hover:bg-cyan-400/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:border-[var(--border)] disabled:bg-[var(--bg-panel)] disabled:opacity-35"
          >
            <span>Split</span>
            <Split className="h-4 w-4 text-cyan-300" />
          </button>
        </div>
      )}

      {/* Quick Rebet & Deal + Clear (Idle state) */}
      {!round && (
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={totalDealStake > balance}
            onClick={handleQuickRebetDeal}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-[#f5cf6b]/60 bg-[#f5cf6b]/16 py-2 text-[11px] font-black text-[#fde68a] transition hover:bg-[#f5cf6b]/26 disabled:opacity-40"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{lastRoundCfg ? 'Rebet & Deal' : 'Quick Deal'}</span>
          </button>
          <button
            type="button"
            disabled={ppStake === 0 && p213Stake === 0 && hot3Stake === 0}
            onClick={() => {
              playSound('click')
              setPpStake(0)
              setP213Stake(0)
              setHot3Stake(0)
            }}
            className="flex items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-[11px] font-bold text-[var(--text-secondary)] transition hover:text-white disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear Sides</span>
          </button>
        </div>
      )}

      {/* Shoe Mode Selector: 6-Deck VIP vs 1-Deck VIP */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-2">
        <div className="mb-1 flex items-center justify-between text-[10.5px]">
          <span className="inline-flex items-center gap-1 font-extrabold text-[var(--text-secondary)]">
            <Layers className="h-3.5 w-3.5 text-[#f5cf6b]" />
            <span>VIP Shoe</span>
          </span>
          <span className="font-bold text-[var(--text-muted)] tabular-nums">
            {shoeCards.length}/{totalCardsInShoe} cards
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1" role="group" aria-label="Deck count">
          {([6, 1] as const).map((decks) => (
            <button
              key={decks}
              type="button"
              disabled={round}
              aria-pressed={deckCount === decks}
              onClick={() => switchDeckMode(decks)}
              className={`rounded-md border py-1 text-[11px] font-black transition ${
                deckCount === decks
                  ? 'border-[#f5cf6b]/75 bg-[#f5cf6b]/18 text-[#fde68a]'
                  : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-white'
              } disabled:opacity-45`}
            >
              {decks === 6 ? '6-Deck VIP' : '1-Deck Speed'}
            </button>
          ))}
        </div>
      </div>

      {/* 3 Interactive Live Side Bets Controls (Perfect Pairs 25×, 21+3 100×, Hot-3 100×) */}
      <div className="space-y-2 rounded-xl border border-[#f5cf6b]/30 bg-[var(--bg-canvas)]/75 p-2.5">
        <div className="flex items-center justify-between text-[10.5px]">
          <span className="inline-flex items-center gap-1 font-extrabold uppercase tracking-wider text-[#f5cf6b]">
            <Crown className="h-3.5 w-3.5" />
            <span>Live Side Bets</span>
          </span>
          <span className="font-bold text-[var(--text-muted)] tabular-nums">
            Total {formatCredits(totalDealStake)}
          </span>
        </div>

        {/* Perfect Pairs */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-bold text-fuchsia-200">Perfect Pairs</span>
            <span className="font-black text-fuchsia-300">Up to 25×</span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {SIDE_BET_PRESETS.map((v) => (
              <button
                key={`pp-${v}`}
                type="button"
                disabled={round}
                onClick={() => {
                  playSound('chip', { volumeScale: 0.45 })
                  setPpStake(v)
                }}
                className={`rounded-md border py-1 text-[10px] font-black tabular-nums transition ${
                  ppStake === v
                    ? 'border-fuchsia-400/80 bg-fuchsia-500/25 text-fuchsia-100'
                    : 'border-white/10 bg-[var(--bg-input)] text-slate-400 hover:text-white'
                } disabled:opacity-45`}
              >
                {v === 0 ? 'OFF' : v}
              </button>
            ))}
          </div>
        </div>

        {/* 21+3 Poker */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-bold text-cyan-200">21+3 Poker</span>
            <span className="font-black text-cyan-300">Up to 100×</span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {SIDE_BET_PRESETS.map((v) => (
              <button
                key={`p213-${v}`}
                type="button"
                disabled={round}
                onClick={() => {
                  playSound('chip', { volumeScale: 0.45 })
                  setP213Stake(v)
                }}
                className={`rounded-md border py-1 text-[10px] font-black tabular-nums transition ${
                  p213Stake === v
                    ? 'border-cyan-400/80 bg-cyan-500/25 text-cyan-100'
                    : 'border-white/10 bg-[var(--bg-input)] text-slate-400 hover:text-white'
                } disabled:opacity-45`}
              >
                {v === 0 ? 'OFF' : v}
              </button>
            ))}
          </div>
        </div>

        {/* Hot-3 */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-bold text-amber-200">Hot-3 (19–21 / 7-7-7)</span>
            <span className="font-black text-amber-300">Up to 100×</span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {SIDE_BET_PRESETS.map((v) => (
              <button
                key={`hot3-${v}`}
                type="button"
                disabled={round}
                onClick={() => {
                  playSound('chip', { volumeScale: 0.45 })
                  setHot3Stake(v)
                }}
                className={`rounded-md border py-1 text-[10px] font-black tabular-nums transition ${
                  hot3Stake === v
                    ? 'border-amber-400/80 bg-amber-500/25 text-amber-100'
                    : 'border-white/10 bg-[var(--bg-input)] text-slate-400 hover:text-white'
                } disabled:opacity-45`}
              >
                {v === 0 ? 'OFF' : v}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Odds Mode + Virtual GC RTP Pill */}
      <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
        <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: oddsCfg.accentHex }}
          />
          {oddsCfg.shortLabel} Odds · Virtual GC
        </span>
        <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
          {effectiveRtpPct.toFixed(1)}% RTP
        </span>
      </div>
    </div>
  )

  const displayedHands: SpeedPlayerHand[] = hands.length
    ? hands
    : [
        {
          id: 'idle-main',
          isSplit: false,
          cards: [],
          stake: dockStake,
          doubled: false,
          stood: false,
          busted: false,
        },
      ]

  const streakPct = Math.min(100, (hotStreak / 5) * 100)
  const countTone =
    trueCount >= 2 ? 'text-[#10d978]' : trueCount <= -2 ? 'text-rose-300' : 'text-slate-200'

  return (
    <GameWorkspace
      game={GAME_SLUG}
      onPlay={deal}
      results={results}
      betDockChildren={dockChildren}
      activeRound={round}
      supportsAuto={false}
      expectedMultiplier={2}
      turboMode={turboMode}
      stake={dockStake}
      onStakeChange={setDockStake}
    >
      {/* VIP Speed Felt Cabinet */}
      <div className="relative w-full min-w-0 max-w-full overflow-x-clip rounded-[24px] border-2 border-[#c89d47]/70 bg-gradient-to-b from-[#23150e] via-[#150d09] to-[#0e0906] p-2 shadow-[0_20px_54px_rgba(0,0,0,0.68)] sm:p-3">
        <div className="relative flex min-h-[470px] w-full min-w-0 flex-col justify-between overflow-hidden rounded-[18px] border border-[#e3c270]/45 bg-[radial-gradient(ellipse_at_50%_20%,#0e4f48_0%,#082d2d_52%,#04171a_100%)] p-2.5 shadow-[inset_0_0_54px_rgba(0,0,0,0.6)] sm:min-h-[540px] sm:p-4">
          {/* Top VIP Rail: Live2D Dealer + Hot-Hand Streak Meter + Live Shoe Counter */}
          <div className="relative z-10 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Live2DTableHost
                hostId="blackjack"
                mood={hostMood}
                callout={hostCallout}
                compact
                className="min-w-0 flex-1 sm:max-w-[248px]"
              />
              <span className="hidden items-center gap-1 rounded-full border border-amber-400/50 bg-amber-400/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200 xl:inline-flex">
                <Zap className="h-3 w-3 fill-current" />
                Speed VIP · 3:2
              </span>
            </div>

            {/* Hot-Hand Streak Meter + Live Shoe Card Counter */}
            <div className="grid grid-cols-2 gap-1.5 sm:flex sm:shrink-0 sm:items-center">
              {/* Hot-Hand Streak Gauge */}
              <div
                aria-label={`Hot hand streak ${hotStreak}`}
                className="flex min-w-0 flex-col justify-center rounded-xl border border-orange-400/35 bg-black/45 px-2.5 py-1.5 backdrop-blur-sm"
              >
                <div className="flex items-center justify-between gap-2 text-[9.5px] font-black uppercase tracking-wider">
                  <span className="inline-flex items-center gap-1 text-orange-300">
                    <Flame className={`h-3 w-3 ${hotStreak >= 3 ? 'fill-orange-400' : ''}`} />
                    <span>Hot Hand</span>
                  </span>
                  <span className="tabular-nums text-white">
                    {hotStreak}× {bestStreak > 0 ? `(PB ${bestStreak})` : ''}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500 transition-[width] duration-300"
                    style={{ width: `${streakPct}%` }}
                  />
                </div>
              </div>

              {/* Live Shoe Card Counter + Hi-Lo Count */}
              <div
                aria-label={`Live ${deckCount}-deck shoe: ${shoeCards.length} cards remaining`}
                className="flex min-w-0 flex-col justify-center rounded-xl border border-[#d6b25e]/45 bg-black/45 px-2.5 py-1.5 backdrop-blur-sm"
              >
                <div className="flex items-center justify-between gap-2 text-[9.5px] font-black uppercase tracking-wider">
                  <span className="text-[#dfc070]">{deckCount}D Shoe</span>
                  <span className="tabular-nums text-white">
                    {shoeCards.length}/{totalCardsInShoe}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-1.5">
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                    <span
                      className="block h-full rounded-full bg-gradient-to-r from-[#d6b25e] to-[#fde68a]"
                      style={{ width: `${shoeFillPct}%` }}
                    />
                  </span>
                  <span
                    title="Hi-Lo Running Count / True Count (revealed cards only)"
                    className={`shrink-0 text-[9px] font-black tabular-nums ${countTone}`}
                  >
                    TC {trueCount >= 0 ? `+${trueCount}` : trueCount}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Floating Status + Instant Side-Bet Celebration Strip */}
          <div className="relative z-20 my-1.5 flex flex-col items-center gap-1">
            <span className="max-w-full truncate rounded-full border border-[#d6b25e]/30 bg-black/45 px-3 py-1 text-[11px] font-bold text-[#e7efe9]">
              {message}
            </span>

            <AnimatePresence>
              {sideBetWins.length > 0 && (
                <motion.div
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -8, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.92 }}
                  role="status"
                  aria-live="polite"
                  className="flex flex-wrap items-center justify-center gap-1.5"
                >
                  {sideBetWins.map((hit) => (
                    <span
                      key={hit.id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/80 bg-gradient-to-r from-amber-950/95 via-yellow-900/90 to-amber-950/95 px-3 py-1 text-[11px] font-black text-amber-100 shadow-[0_0_20px_rgba(250,204,21,0.45)]"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                      <span>
                        {hit.tier.toUpperCase()} ({hit.oddsLabel})
                      </span>
                      <span className="rounded-full bg-[#10d978]/25 px-1.5 py-0.5 text-[#86efac] tabular-nums">
                        +{formatCredits(hit.profit)}
                      </span>
                    </span>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Dealer Card Area */}
          <div className="relative z-10 flex w-full flex-col items-center gap-1.5">
            <div className="flex items-center justify-center gap-2">
              <span className="text-[10.5px] font-extrabold uppercase tracking-[0.2em] text-[#dfc070]">
                Dealer
              </span>
              {dealer.length > 0 && <ScorePill text={dealerBadgeText} tone={dealerBadgeTone} />}
              {insuranceStake > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/60 bg-amber-400/15 px-2 py-0.5 text-[9.5px] font-black text-amber-200">
                  <Shield className="h-3 w-3" />
                  Insured
                </span>
              )}
            </div>

            {dealer.length === 0 ? (
              <IdleSlots />
            ) : (
              <div className="flex h-[112px] w-full items-center justify-center sm:h-[134px]">
                {dealer.map((card, idx) => (
                  <div
                    key={`sdealer-${card.rank}-${card.suit}-${idx}`}
                    className={idx > 0 ? '-ml-7 sm:-ml-5' : ''}
                    style={{ zIndex: idx + 1 }}
                  >
                    <PlayingCard
                      rank={card.rank}
                      suit={card.suit}
                      size="md"
                      faceUp={!(round && idx === 1)}
                      dealDelay={idx * 0.04}
                      dealFrom="shoe"
                      turbo
                      className="drop-shadow-[0_10px_18px_rgba(0,0,0,0.55)]"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Felt Table Rule Imprint */}
          <div className="pointer-events-none my-1 text-center">
            <p className="text-[9px] font-extrabold uppercase tracking-[0.2em] text-[#e2c67c]/70 sm:text-[10px]">
              SPEED BLACKJACK PAYS 3:2 · S17 · PERFECT PAIRS 25× · 21+3 100× · HOT-3 100×
            </p>
          </div>

          {/* Player Hand(s) Zone */}
          <div
            className={`relative z-10 grid w-full gap-2 ${
              displayedHands.length > 1 ? 'grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {displayedHands.map((hand, idx) => {
              const isActive =
                round && !insurancePrompt && idx === activeHandIndex && !hand.stood && !hand.busted
              const ev = hand.cards.length ? evaluateSpeedHand(hand.cards, !hand.isSplit) : null

              let pillText = '0'
              let pillTone: 'neutral' | 'win' | 'bj' | 'lose' | 'push' = 'neutral'
              if (ev) {
                if (hand.outcome === 'blackjack' || (!round && ev.isBlackjack && !hand.isSplit)) {
                  pillText = 'BJ · 21'
                  pillTone = 'bj'
                } else if (hand.outcome === 'win') {
                  pillText = `WIN · ${ev.total}`
                  pillTone = 'win'
                } else if (hand.outcome === 'push') {
                  pillText = `PUSH · ${ev.total}`
                  pillTone = 'push'
                } else if (ev.isBust) {
                  pillText = `BUST · ${ev.total}`
                  pillTone = 'lose'
                } else if (hand.outcome === 'lose') {
                  pillText = String(ev.total)
                  pillTone = 'lose'
                } else if (ev.soft && ev.total < 21) {
                  pillText = `${ev.total - 10}/${ev.total}`
                } else {
                  pillText = String(ev.total)
                  pillTone = ev.total === 21 ? 'win' : 'neutral'
                }
              }

              return (
                <div
                  key={hand.id}
                  className={`flex flex-col items-center gap-1.5 rounded-2xl border p-2 transition ${
                    isActive
                      ? 'border-[#f5cf6b] bg-[#083834]/80 shadow-[0_0_24px_rgba(245,207,107,0.3)]'
                      : 'border-white/5 bg-black/15'
                  }`}
                >
                  {hand.cards.length === 0 ? (
                    <IdleSlots />
                  ) : (
                    <div className="flex h-[112px] w-full items-center justify-center sm:h-[134px]">
                      {hand.cards.map((card, cIdx) => (
                        <div
                          key={`${hand.id}-${card.rank}-${card.suit}-${cIdx}`}
                          className={
                            cIdx > 0
                              ? hand.cards.length >= 4
                                ? '-ml-9 sm:-ml-7'
                                : '-ml-6 sm:-ml-5'
                              : ''
                          }
                          style={{ zIndex: cIdx + 1 }}
                        >
                          <PlayingCard
                            rank={card.rank}
                            suit={card.suit}
                            size="md"
                            faceUp
                            dealDelay={cIdx * 0.04}
                            dealFrom="shoe"
                            outcome={hand.outcome}
                            highlighted={isActive || hand.outcome === 'blackjack'}
                            turbo
                            className="drop-shadow-[0_10px_18px_rgba(0,0,0,0.55)]"
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-300">
                      {displayedHands.length > 1 ? `Hand ${idx + 1}` : 'Player'}
                    </span>
                    {hand.cards.length > 0 && <ScorePill text={pillText} tone={pillTone} />}
                    {hand.doubled && (
                      <span className="rounded-full bg-[#f5cf6b]/20 px-1.5 py-0.5 text-[9px] font-black text-[#fde68a]">
                        2×
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Interactive 3 Live Side Bet Circles + Main Betting Circle + Chip Selector Tray */}
          <div className="relative z-10 mt-2 space-y-2">
            {/* 3 Interactive Side-Bet Felt Spots + Center Main Bet Circle */}
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
              {sideBetSpots.map((spot) => {
                const activeStake = spot.stake > 0
                return (
                  <div
                    key={spot.kind}
                    className={`relative flex flex-col items-center justify-center rounded-xl border px-1.5 py-1.5 text-center transition ${
                      activeStake
                        ? `${spot.accentBorder} ${spot.accentBg} shadow-md`
                        : 'border-dashed border-white/20 bg-black/30 hover:border-white/40'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={round}
                      onClick={() => tapSideBetSpot(spot.kind)}
                      aria-label={`Add ${selectedChip} GC chip to ${spot.label} side bet (current ${spot.stake} GC)`}
                      className="flex w-full flex-col items-center gap-0.5 disabled:cursor-not-allowed"
                    >
                      <span className={`text-[10px] font-black leading-tight ${spot.accentText}`}>
                        {spot.shortLabel}
                      </span>
                      <span className="text-[9px] font-extrabold text-slate-300/85">
                        Up to {spot.maxLabel}
                      </span>
                      <span
                        className={`mt-0.5 inline-flex min-w-[42px] items-center justify-center rounded-full px-2 py-0.5 text-[10px] font-black tabular-nums ${
                          activeStake
                            ? 'bg-black/65 text-white ring-1 ring-white/20'
                            : 'bg-white/5 text-slate-400'
                        }`}
                      >
                        {activeStake ? `${spot.stake} GC` : `+${selectedChip}`}
                      </span>
                    </button>

                    {activeStake && !round && (
                      <button
                        type="button"
                        aria-label={`Clear ${spot.label} side bet`}
                        onClick={() => clearSideBet(spot.kind)}
                        className="absolute right-1 top-1 grid h-4 w-4 place-items-center rounded-full bg-black/65 text-[9px] font-black text-slate-300 hover:bg-rose-500/80 hover:text-white"
                      >
                        ×
                      </button>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Interactive Clay Chip Selector + Main Stake Stack */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/35 px-2.5 py-1.5">
              <div className="flex items-center gap-1.5">
                {CHIP_DENOMS.map((val) => {
                  const selected = selectedChip === val
                  return (
                    <button
                      key={`chip-pick-${val}`}
                      type="button"
                      disabled={round}
                      aria-pressed={selected}
                      aria-label={`Select ${val} GC chip`}
                      onClick={() => {
                        playSound('chip', { volumeScale: 0.6 })
                        triggerHaptic('tap')
                        setSelectedChip(val)
                        setDockStake((prev) => (prev === val ? prev : val))
                      }}
                      className={`rounded-full p-0.5 transition active:scale-95 disabled:opacity-45 ${
                        selected
                          ? 'ring-2 ring-[#f5cf6b] shadow-[0_0_12px_rgba(245,207,107,0.45)]'
                          : 'opacity-80 hover:opacity-100'
                      }`}
                    >
                      <ChipStack value={val} count={1} size="sm" />
                    </button>
                  )
                })}
              </div>

              {/* Active Main Bet Visual Stack + Quick Rebet Chip */}
              <div className="flex items-center gap-2">
                <div className="hidden items-end gap-0.5 sm:flex" aria-hidden="true">
                  {mainChipStack.slice(0, 2).map((entry, idx) => (
                    <ChipStack key={`${entry.value}-${idx}`} value={entry.value} count={entry.count} size="sm" />
                  ))}
                </div>
                <div className="text-right leading-tight">
                  <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">
                    Table Stake
                  </span>
                  <span className="text-xs font-black tabular-nums text-[#fde68a]">
                    {formatCredits(totalDealStake)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        gameSlug={GAME_SLUG}
        gameTitle="Speed Blackjack VIP"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default SpeedBlackjackGame
