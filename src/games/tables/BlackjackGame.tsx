import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Brain, ChevronsUp, Hand, PlusCircle, Shield, Sparkles, Split } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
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
import { getBlackjackHint, type BlackjackStrategyAction } from '../../core/blackjackStrategy'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-blackjack') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}
import type { BetResult } from '../../core/types'
import { PlayingCard } from '../../engines/table/CardDeckView'
import { ChipStack, chipBreakdown } from '../../engines/table/ChipStack'

export type BlackjackSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export interface BlackjackCard {
  rank: string
  suit: BlackjackSuit
  value: number
}

export interface BlackjackHandEval {
  total: number
  soft: boolean
  isBlackjack: boolean
  isBust: boolean
  label: string
}

export interface BlackjackPlayerHand {
  id: string
  cards: BlackjackCard[]
  stake: number
  doubled: boolean
  stood: boolean
  busted: boolean
  outcome?: 'blackjack' | 'win' | 'push' | 'lose'
  payout?: number
}

const SUITS: BlackjackSuit[] = ['clubs', 'diamonds', 'hearts', 'spades']
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']

function createShoe(): BlackjackCard[] {
  return shuffle(
    'blackjack:shoe',
    Array.from({ length: 6 }, (_, deck) =>
      SUITS.flatMap((suit) =>
        RANKS.map((rank) => ({
          rank,
          suit,
          value: rank === 'A' ? 11 : ['K', 'Q', 'J'].includes(rank) ? 10 : Number(rank),
          deck,
        })),
      ),
    ).flat(),
  ).map(({ deck: _deck, ...card }) => card)
}

export function evaluateBlackjackHand(hand: readonly BlackjackCard[], allowNatural = true): BlackjackHandEval {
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

export function settleBlackjackHand(
  hand: Pick<BlackjackPlayerHand, 'cards' | 'stake'>,
  dealerCards: readonly BlackjackCard[],
  isSplit: boolean,
  oddsMode: OddsMode = 'strict',
): { outcome: 'blackjack' | 'win' | 'push' | 'lose'; payout: number } {
  const playerEval = evaluateBlackjackHand(hand.cards, !isSplit)
  const dealerEval = evaluateBlackjackHand(dealerCards, true)

  if (playerEval.isBust) return { outcome: 'lose', payout: 0 }
  if (playerEval.isBlackjack && !dealerEval.isBlackjack) {
    const bjMult = oddsMode === 'strict' ? 2.5 : oddsPayoutMultiplier(2.5, 0.985, oddsMode)
    return { outcome: 'blackjack', payout: round2(hand.stake * bjMult) }
  }
  if (dealerEval.isBlackjack && !playerEval.isBlackjack) {
    return { outcome: 'lose', payout: 0 }
  }
  if (playerEval.isBlackjack && dealerEval.isBlackjack) {
    return { outcome: 'push', payout: hand.stake }
  }
  if (dealerEval.isBust || playerEval.total > dealerEval.total) {
    const winMult = oddsMode === 'strict' ? 2 : oddsPayoutMultiplier(2, 0.985, oddsMode)
    return { outcome: 'win', payout: round2(hand.stake * winMult) }
  }
  if (playerEval.total === dealerEval.total) {
    return { outcome: 'push', payout: hand.stake }
  }
  return { outcome: 'lose', payout: 0 }
}

function IdleCardSlots({ label }: { label: string }) {
  return (
    <div className="flex h-[120px] items-center justify-center sm:h-[132px]" aria-label={label}>
      <div className="flex items-center">
        {[0, 1].map((slot) => (
          <div
            key={slot}
            className={`h-[116px] w-[80px] rounded-[11px] border border-dashed border-[#d8b460]/35 bg-[#062218]/55 shadow-inner sm:h-[126px] sm:w-[88px] ${
              slot > 0 ? '-ml-5' : ''
            }`}
          />
        ))}
      </div>
    </div>
  )
}

function GlowingShoeCorner({ remaining }: { remaining: number }) {
  const fillPct = Math.max(8, Math.min(100, Math.round((remaining / 312) * 100)))
  return (
    <div
      aria-label={`6-deck shoe: ${remaining} cards remaining`}
      className="flex items-center gap-2.5 rounded-xl border border-[#d6b25e]/45 bg-gradient-to-br from-[#09281d]/95 to-[#051811]/95 px-3 py-1.5 shadow-[0_0_24px_rgba(214,178,94,0.18),inset_0_1px_0_rgba(255,236,179,0.22)] backdrop-blur-sm"
    >
      <div className="relative h-8 w-8 shrink-0">
        {[0, 1, 2].map((layer) => (
          <span
            key={layer}
            className="absolute block h-8 w-6 rounded-[4px] border border-[#e3c26f]/80 bg-gradient-to-br from-[#133b32] to-[#081d18] shadow-md"
            style={{ left: layer * 2.5, top: -layer }}
          />
        ))}
        <span className="pointer-events-none absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#f5cf6b] shadow-[0_0_8px_#f5cf6b]" />
      </div>
      <div className="text-left leading-tight">
        <span className="block text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#dfc070]">
          6-Deck Shoe
        </span>
        <div className="mt-0.5 flex items-center gap-1.5">
          <span className="text-xs font-black text-white tabular-nums">{remaining}</span>
          <span className="h-1.5 w-10 overflow-hidden rounded-full bg-black/50">
            <span
              className="block h-full rounded-full bg-gradient-to-r from-[#d6b25e] to-[#f8df96]"
              style={{ width: `${fillPct}%` }}
            />
          </span>
        </div>
      </div>
    </div>
  )
}

function EmeraldFeltRibbonArc() {
  return (
    <div className="pointer-events-none mx-auto flex w-full max-w-[540px] select-none flex-col items-center justify-center py-0.5">
      <svg viewBox="0 0 540 94" className="h-auto w-full overflow-visible" aria-hidden="true">
        <defs>
          <path id="bj-velvet-arc-top" d="M 24,20 Q 270,84 516,20" fill="none" />
          <path id="bj-velvet-arc-sub" d="M 92,48 Q 270,96 448,48" fill="none" />
        </defs>
        {/* Subtle inlaid brass curved felt ribbon */}
        <path
          d="M 16,10 Q 270,76 524,10 L 512,38 Q 270,100 28,38 Z"
          fill="#052117"
          fillOpacity="0.42"
          stroke="#d6b25e"
          strokeOpacity="0.34"
          strokeWidth="1.25"
        />
        <text
          fill="#e2c67c"
          fillOpacity="0.72"
          fontSize="10.2"
          fontWeight="800"
          letterSpacing="2.4"
          fontFamily="Inter, system-ui, sans-serif"
        >
          <textPath href="#bj-velvet-arc-top" startOffset="50%" textAnchor="middle">
            BLACKJACK PAYS 3 TO 2 · DEALER STANDS ON ALL 17s · PRACTICE GC
          </textPath>
        </text>
        <text
          fill="#a9c9b8"
          fillOpacity="0.58"
          fontSize="9"
          fontWeight="700"
          letterSpacing="2.6"
          fontFamily="Inter, system-ui, sans-serif"
        >
          <textPath href="#bj-velvet-arc-sub" startOffset="50%" textAnchor="middle">
            INSURANCE PAYS 2 TO 1 · DOUBLE ON ANY TWO CARDS
          </textPath>
        </text>
      </svg>
    </div>
  )
}

function HandPillBadge({
  text,
  tone,
}: {
  text: string
  tone: 'neutral' | 'win' | 'bj' | 'lose' | 'push'
}) {
  const styles: Record<typeof tone, string> = {
    neutral: 'border-[#d6b25e]/45 bg-[#08241a] text-[#f3efe3]',
    win: 'border-[#10d978] bg-[#10d978] text-[#052014] shadow-[0_0_16px_rgba(16,217,120,0.42)]',
    bj: 'border-[#fde07a] bg-gradient-to-r from-[#f5cf6b] via-[#ffe699] to-[#e0aa3e] text-[#1f1604] shadow-[0_0_22px_rgba(245,207,107,0.62)]',
    lose: 'border-[#ef4466] bg-[#ef4466] text-white shadow-[0_0_16px_rgba(239,68,102,0.42)]',
    push: 'border-[#3b82f6] bg-[#1d4ed8] text-white',
  }
  return (
    <motion.span
      key={`${text}-${tone}`}
      initial={{ scale: 0.85, opacity: 0.7 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.16 }}
      className={`inline-flex min-w-[46px] items-center justify-center rounded-full border px-3 py-1 text-xs font-black tracking-wide tabular-nums shadow-md ${styles[tone]}`}
    >
      {text}
    </motion.span>
  )
}

function BettingCircleChips({ stake, active }: { stake: number; active: boolean }) {
  const breakdown = useMemo(() => (stake > 0 ? chipBreakdown(stake, 4) : []), [stake])
  return (
    <div
      className={`relative flex h-14 min-w-[84px] items-center justify-center rounded-full border-2 border-dashed px-3 transition ${
        active
          ? 'border-[#f5cf6b] bg-[#082d20]/75 shadow-[0_0_22px_rgba(245,207,107,0.28)]'
          : 'border-[#d6b25e]/45 bg-[#062218]/60'
      }`}
    >
      {stake <= 0 ? (
        <span className="text-[9px] font-extrabold uppercase tracking-[0.2em] text-[#d6b25e]/60">
          Bet Spot
        </span>
      ) : (
        <div className="flex items-end gap-1">
          {breakdown.map((entry, i) => (
            <ChipStack
              key={`${entry.value}-${i}`}
              value={entry.value}
              count={entry.count}
              size="sm"
              animateEntry
            />
          ))}
        </div>
      )}
    </div>
  )
}

const ACTION_BADGE_STYLES: Record<BlackjackStrategyAction, string> = {
  HIT: 'border-[#10d978]/70 bg-[#10d978]/20 text-[#6ee7b7]',
  STAND: 'border-[#ef4466]/70 bg-[#ef4466]/20 text-[#fda4af]',
  DOUBLE: 'border-[#f5cf6b]/80 bg-[#f5cf6b]/20 text-[#fde68a]',
  SPLIT: 'border-[#38bdf8]/75 bg-[#38bdf8]/20 text-[#7dd3fc]',
}

export function BlackjackGame() {
  const [shoeCards, setShoeCards] = useState<BlackjackCard[]>(() => createShoe())
  const [hands, setHands] = useState<BlackjackPlayerHand[]>([])
  const [activeHandIndex, setActiveHandIndex] = useState(0)
  const [dealer, setDealer] = useState<BlackjackCard[]>([])
  const [round, setRound] = useState(false)
  const [insurancePrompt, setInsurancePrompt] = useState(false)
  const [insuranceStake, setInsuranceStake] = useState(0)
  const [coachEnabled, setCoachEnabled] = useState(true)
  const [bjCelebrationKey, setBjCelebrationKey] = useState(0)
  const [dealPulse, setDealPulse] = useState(false)
  const [message, setMessage] = useState('Place a practice stake to deal')
  const [results, setResults] = useState<BetResult[]>([])
  const bjTimerRef = useRef<number | null>(null)
  const dealPulseTimerRef = useRef<number | null>(null)

  const triggerDealPulse = useCallback(() => {
    setDealPulse(true)
    if (dealPulseTimerRef.current !== null) window.clearTimeout(dealPulseTimerRef.current)
    dealPulseTimerRef.current = window.setTimeout(() => {
      dealPulseTimerRef.current = null
      setDealPulse(false)
    }, 680)
  }, [])

  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(98.5, oddsMode)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)

  useEffect(() => () => {
    if (bjTimerRef.current !== null) window.clearTimeout(bjTimerRef.current)
    if (dealPulseTimerRef.current !== null) window.clearTimeout(dealPulseTimerRef.current)
  }, [])

  const settleAllHands = useCallback(
    (
      finalHands: BlackjackPlayerHand[],
      currentDealer: BlackjackCard[],
      currentDeck: BlackjackCard[],
      insStake: number,
      insuranceWon: boolean,
    ) => {
      const deck = [...currentDeck]
      const house = [...currentDealer]
      const isSplit = finalHands.length > 1
      const anyLiveHand = finalHands.some((h) => !evaluateBlackjackHand(h.cards, !isSplit).isBust)

      if (anyLiveHand) {
        while (evaluateBlackjackHand(house, true).total < 17) {
          const drawn = deck.shift()
          if (!drawn) break
          house.push(drawn)
        }
      }

      let totalPayout = 0
      const settledHands = finalHands.map((h) => {
        const res = settleBlackjackHand(h, house, isSplit, oddsMode)
        totalPayout = round2(totalPayout + res.payout)
        return { ...h, stood: true, outcome: res.outcome, payout: res.payout }
      })

      const insurancePayout = insuranceWon ? round2(insStake * 3) : 0
      if (totalPayout > 0) {
        creditReturn(totalPayout, 'blackjack', {
          hands: settledHands.length,
          dealerTotal: evaluateBlackjackHand(house, true).total,
          split: isSplit,
        })
      }

      const totalWager = round2(settledHands.reduce((sum, h) => sum + h.stake, 0) + insStake)
      const combinedPayout = round2(totalPayout + insurancePayout)
      const dealerEval = evaluateBlackjackHand(house, true)

      const result: BetResult = {
        id: `bj-${Date.now()}`,
        game: 'blackjack',
        stake: totalWager,
        payout: combinedPayout,
        net: round2(combinedPayout - totalWager),
        multiplier: totalWager > 0 ? round2(combinedPayout / totalWager) : 0,
        won: combinedPayout > totalWager,
        createdAt: Date.now(),
        meta: {
          dealerTotal: dealerEval.total,
          hands: settledHands.map((h) => ({
            total: evaluateBlackjackHand(h.cards, !isSplit).total,
            outcome: h.outcome,
          })),
          split: isSplit,
        },
      }

      setShoeCards(deck)
      setDealer(house)
      setHands(settledHands)
      setRound(false)
      setInsurancePrompt(false)
      setResults((old) => [result, ...old].slice(0, 10))

      const hasBJ = settledHands.some((h) => h.outcome === 'blackjack')
      if (result.multiplier >= getBigWinThreshold('blackjack') && combinedPayout > totalWager) {
        setBigWin({ amount: combinedPayout, multiplier: result.multiplier })
      }
      if (hasBJ) {
        setBjCelebrationKey((k) => k + 1)
        setMessage(`Blackjack 3:2 · Returned ${formatCredits(combinedPayout)}`)
        playSound('bigwin')
      } else if (combinedPayout > totalWager) {
        setMessage(`You win · Returned ${formatCredits(combinedPayout)}`)
        playSound('win')
      } else if (combinedPayout === totalWager && totalWager > 0) {
        setMessage(`Push · Practice stake returned`)
        playSound('click')
      } else {
        setMessage(`Dealer wins with ${dealerEval.label}`)
        playSound('lose')
      }
    },
    [creditReturn, oddsMode],
  )

  const deal = (amount: number) => {
    if (round || !placeStake(amount, 'blackjack')) return
    const deck = shoeCards.length < 30 ? createShoe() : [...shoeCards]
    const playerCards = [deck.shift()!, deck.shift()!]
    const dealerCards = [deck.shift()!, deck.shift()!]
    const initialHand: BlackjackPlayerHand = {
      id: `hand-0-${Date.now()}`,
      cards: playerCards,
      stake: amount,
      doubled: false,
      stood: false,
      busted: false,
    }

    setShoeCards(deck)
    setHands([initialHand])
    setActiveHandIndex(0)
    setDealer(dealerCards)
    setInsuranceStake(0)
    setRound(true)
    triggerDealPulse()
    playSound('deal')

    const playerEval = evaluateBlackjackHand(playerCards, true)
    const dealerShowsAce = dealerCards[0].rank === 'A'

    if (dealerShowsAce) {
      setInsurancePrompt(true)
      setMessage('Dealer shows Ace — Insurance offered (2:1)')
      return
    }

    setInsurancePrompt(false)
    if (playerEval.isBlackjack) {
      if (bjTimerRef.current !== null) window.clearTimeout(bjTimerRef.current)
      bjTimerRef.current = window.setTimeout(() => {
        settleAllHands([initialHand], dealerCards, deck, 0, false)
      }, turboMode ? 80 : 420)
      setMessage('Natural Blackjack!')
    } else {
      setMessage('Choose Hit, Stand, Split, or Double')
    }
  }

  const handleInsuranceDecision = (take: boolean) => {
    if (!round || !insurancePrompt || hands.length === 0) return
    const primary = hands[0]
    const insCost = round2(primary.stake / 2)
    let paidIns = 0

    if (take) {
      if (!placeStake(insCost, 'blackjack')) return
      paidIns = insCost
      setInsuranceStake(insCost)
      playSound('chip')
    } else {
      playSound('click')
    }

    setInsurancePrompt(false)
    const dealerBJ = evaluateBlackjackHand(dealer, true).isBlackjack
    const playerBJ = evaluateBlackjackHand(primary.cards, true).isBlackjack

    if (dealerBJ) {
      if (take) {
        creditReturn(round2(paidIns * 3), 'blackjack', { insurance: true })
      }
      settleAllHands(hands, dealer, shoeCards, paidIns, take)
      return
    }

    if (playerBJ) {
      settleAllHands(hands, dealer, shoeCards, paidIns, false)
      return
    }

    setMessage(take ? 'No dealer Blackjack — continue your hand' : 'Insurance declined — your move')
  }

  const advanceOrSettle = (nextHands: BlackjackPlayerHand[], nextDeck: BlackjackCard[], handIdx: number) => {
    if (handIdx + 1 < nextHands.length) {
      setShoeCards(nextDeck)
      setHands(nextHands)
      setActiveHandIndex(handIdx + 1)
      setMessage(`Playing Split Hand ${handIdx + 2} of ${nextHands.length}`)
      return
    }
    settleAllHands(nextHands, dealer, nextDeck, insuranceStake, false)
  }

  const hit = () => {
    if (!round || insurancePrompt) return
    const active = hands[activeHandIndex]
    if (!active || active.stood || active.busted) return
    const deck = [...shoeCards]
    const drawn = deck.shift()
    if (!drawn) return

    const updatedCards = [...active.cards, drawn]
    const evalRes = evaluateBlackjackHand(updatedCards, hands.length === 1)
    const updatedHand: BlackjackPlayerHand = {
      ...active,
      cards: updatedCards,
      busted: evalRes.isBust,
      stood: evalRes.total >= 21,
    }
    const nextHands = hands.map((h, i) => (i === activeHandIndex ? updatedHand : h))
    triggerDealPulse()
    playSound(evalRes.isBust ? 'lose' : 'flip')

    if (evalRes.total >= 21) {
      advanceOrSettle(nextHands, deck, activeHandIndex)
    } else {
      setShoeCards(deck)
      setHands(nextHands)
      setMessage(`${evalRes.label} — Hit or Stand`)
    }
  }

  const stand = () => {
    if (!round || insurancePrompt) return
    const nextHands = hands.map((h, i) => (i === activeHandIndex ? { ...h, stood: true } : h))
    playSound('click')
    advanceOrSettle(nextHands, shoeCards, activeHandIndex)
  }

  const doubleDown = () => {
    if (!round || insurancePrompt) return
    const active = hands[activeHandIndex]
    if (!active || active.cards.length !== 2 || !placeStake(active.stake, 'blackjack')) return

    const deck = [...shoeCards]
    const drawn = deck.shift()
    if (!drawn) return
    const updatedCards = [...active.cards, drawn]
    const evalRes = evaluateBlackjackHand(updatedCards, false)

    const updatedHand: BlackjackPlayerHand = {
      ...active,
      cards: updatedCards,
      stake: round2(active.stake * 2),
      doubled: true,
      stood: true,
      busted: evalRes.isBust,
    }
    const nextHands = hands.map((h, i) => (i === activeHandIndex ? updatedHand : h))
    triggerDealPulse()
    playSound('chip')
    advanceOrSettle(nextHands, deck, activeHandIndex)
  }

  const splitPair = () => {
    if (!round || insurancePrompt || hands.length >= 2) return
    const active = hands[0]
    if (!active || active.cards.length !== 2) return
    if (active.cards[0].rank !== active.cards[1].rank && active.cards[0].value !== active.cards[1].value) return
    if (!placeStake(active.stake, 'blackjack')) return

    const deck = [...shoeCards]
    const cardA = deck.shift()!
    const cardB = deck.shift()!

    const handA: BlackjackPlayerHand = {
      id: `hand-a-${Date.now()}`,
      cards: [active.cards[0], cardA],
      stake: active.stake,
      doubled: false,
      stood: false,
      busted: false,
    }
    const handB: BlackjackPlayerHand = {
      id: `hand-b-${Date.now()}`,
      cards: [active.cards[1], cardB],
      stake: active.stake,
      doubled: false,
      stood: false,
      busted: false,
    }

    setShoeCards(deck)
    setHands([handA, handB])
    setActiveHandIndex(0)
    setMessage('Pair split — play Hand 1, then Hand 2')
    triggerDealPulse()
    playSound('deal')
  }

  const activeHand = hands[activeHandIndex]
  const canAct = Boolean(round && !insurancePrompt)
  const canDouble = Boolean(canAct && activeHand && activeHand.cards.length === 2 && balance >= activeHand.stake)
  const canSplit = Boolean(
    canAct &&
      hands.length === 1 &&
      activeHand &&
      activeHand.cards.length === 2 &&
      (activeHand.cards[0].rank === activeHand.cards[1].rank || activeHand.cards[0].value === activeHand.cards[1].value) &&
      balance >= activeHand.stake,
  )
  const dealerEval = dealer.length ? evaluateBlackjackHand(dealer, true) : null
  const insuranceCost = hands[0] ? round2(hands[0].stake / 2) : 0
  const hasNaturalBlackjackBanner = !round && hands.some((h) => h.outcome === 'blackjack')

  const strategyHint = useMemo(() => {
    if (!coachEnabled || !canAct || !activeHand || activeHand.cards.length === 0 || !dealer[0]) {
      return null
    }
    return getBlackjackHint({
      playerRanks: activeHand.cards.map((c) => c.rank),
      dealerUpRank: dealer[0].rank,
      canDouble,
      canSplit,
      rule: 'S17',
    })
  }, [activeHand, canAct, canDouble, canSplit, coachEnabled, dealer])

  const { hostMood, hostCallout } = useMemo<{
    hostMood: TableHostMood
    hostCallout: string | null
  }>(() => {
    if (!round && hands.length > 0) {
      if (hands.some((h) => h.outcome === 'blackjack')) {
        return { hostMood: 'bigwin', hostCallout: 'BLACKJACK 3:2!' }
      }
      if (hands.some((h) => h.outcome === 'win')) {
        return {
          hostMood: 'win',
          hostCallout: dealerEval?.isBust ? 'DEALER BUST · WIN!' : 'CLEAN TABLE WIN!',
        }
      }
      if (hands.every((h) => h.outcome === 'lose')) {
        return {
          hostMood: 'bust',
          hostCallout: hands.every((h) => h.busted) ? 'BUSTED · NEXT SHOE' : 'DEALER TAKES IT',
        }
      }
      if (hands.some((h) => h.outcome === 'push')) {
        return { hostMood: 'idle', hostCallout: 'PUSH · STAKE BACK' }
      }
    }
    if (insurancePrompt) {
      return {
        hostMood: 'tension',
        hostCallout: coachEnabled ? 'COACH: DECLINE INS' : 'ACE UP · INSURANCE?',
      }
    }
    if (round) {
      const tip = strategyHint
        ? `COACH: ${strategyHint.action} (${strategyHint.total} vs ${dealer[0]?.rank ?? '?'})`
        : dealPulse
          ? 'CARDS OUT!'
          : 'YOUR MOVE!'
      return {
        hostMood: dealPulse ? 'deal' : 'tension',
        hostCallout: tip,
      }
    }
    return { hostMood: 'idle', hostCallout: null }
  }, [coachEnabled, dealPulse, dealer, dealerEval?.isBust, hands, insurancePrompt, round, strategyHint])

  // Tactile 2×2 Action Grid + Inline Insurance Prompt
  const dock = (
    <div className="space-y-2.5">
      <AnimatePresence>
        {insurancePrompt && hands[0] && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="space-y-2 rounded-xl border border-[#f5cf6b]/65 bg-[#0a2319] p-2.5 shadow-lg"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#f5cf6b]">
              <Shield className="h-3.5 w-3.5" />
              <span>Insurance · 2:1</span>
            </div>
            <p className="text-[11px] leading-snug text-[var(--text-secondary)]">
              Dealer shows Ace. Insure for{' '}
              <strong className="text-white tabular-nums">{formatCredits(insuranceCost)}</strong>?
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={balance < insuranceCost}
                onClick={() => handleInsuranceDecision(true)}
                className="rounded-lg bg-[#f5cf6b] py-2 text-xs font-black text-[#171204] transition hover:brightness-110 disabled:opacity-40"
              >
                Insure
              </button>
              <button
                type="button"
                onClick={() => handleInsuranceDecision(false)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] py-2 text-xs font-bold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
              >
                No Thanks
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 2×2 Tactile Action Button Grid with Live Coach Highlight */}
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Blackjack hand actions">
        <button
          type="button"
          onClick={hit}
          disabled={!canAct}
          className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] shadow-sm transition active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35 ${
            strategyHint?.action === 'HIT'
              ? 'border-[#10d978] bg-[#10d978]/15 ring-1 ring-[#10d978]/60'
              : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--accent-primary)]/50 hover:bg-[var(--bg-surface-hover)]'
          }`}
        >
          <span>Hit</span>
          <PlusCircle className="h-4 w-4 text-[var(--accent-primary)]" />
        </button>

        <button
          type="button"
          onClick={stand}
          disabled={!canAct}
          className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] shadow-sm transition active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35 ${
            strategyHint?.action === 'STAND'
              ? 'border-[#ef4466] bg-[#ef4466]/15 ring-1 ring-[#ef4466]/60'
              : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--accent-danger)]/50 hover:bg-[var(--bg-surface-hover)]'
          }`}
        >
          <span>Stand</span>
          <Hand className="h-4 w-4 text-[var(--accent-danger)]" />
        </button>

        <button
          type="button"
          onClick={splitPair}
          disabled={!canSplit}
          className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] shadow-sm transition active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35 ${
            strategyHint?.action === 'SPLIT'
              ? 'border-[#38bdf8] bg-[#38bdf8]/15 ring-1 ring-[#38bdf8]/60'
              : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--accent-secondary)]/55 hover:bg-[var(--bg-surface-hover)]'
          }`}
        >
          <span>Split</span>
          <Split className="h-4 w-4 text-[var(--accent-secondary)]" />
        </button>

        <button
          type="button"
          onClick={doubleDown}
          disabled={!canDouble}
          className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] shadow-sm transition active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35 ${
            strategyHint?.action === 'DOUBLE'
              ? 'border-[#f5cf6b] bg-[#f5cf6b]/18 ring-1 ring-[#f5cf6b]/65'
              : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--accent-gold)]/55 hover:bg-[var(--bg-surface-hover)]'
          }`}
        >
          <span>Double</span>
          <ChevronsUp className="h-4 w-4 text-[var(--accent-gold)]" />
        </button>
      </div>

      <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
        <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
          {oddsCfg.shortLabel} Odds
        </span>
        <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
          {effectiveRtpPct.toFixed(1)}% RTP
        </span>
      </div>
    </div>
  )

  const dealerBadgeText = !dealer.length
    ? '0'
    : round
      ? String(dealer[0]?.value ?? 0)
      : dealerEval?.isBlackjack
        ? 'BJ'
        : dealerEval?.isBust
          ? `BUST ${dealerEval.total}`
          : String(dealerEval?.total ?? 0)

  const dealerBadgeTone: 'neutral' | 'win' | 'bj' | 'lose' | 'push' = !dealer.length || round
    ? 'neutral'
    : dealerEval?.isBust
      ? 'win'
      : dealerEval?.isBlackjack
        ? 'bj'
        : 'neutral'

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (!round) {
      deal(readDockStake(10))
    }
  }, Boolean(bigWin) || !round)

  return (
    <GameWorkspace
      game="blackjack"
      onPlay={deal}
      results={results}
      betDockChildren={dock}
      activeRound={round}
      supportsAuto={false}
      expectedMultiplier={2}
      turboMode={turboMode}
    >
      {/* Luxury Emerald-Velvet Oval Casino Table with Brushed Antique Brass Rail */}
      <div className="relative w-full rounded-[28px] border-[3px] border-[#b78f44]/75 bg-gradient-to-b from-[#2f1a10] via-[#1c0f09] to-[#120a06] p-2.5 shadow-[0_24px_60px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,232,163,0.4)] sm:p-3.5">
        <div className="relative flex min-h-[530px] w-full flex-col justify-between overflow-hidden rounded-[22px] border border-[#dfc070]/50 bg-[radial-gradient(ellipse_at_50%_26%,#136345_0%,#0a3d2a_54%,#052117_100%)] p-4 shadow-[inset_0_0_64px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,244,205,0.22)] sm:p-6">
          {/* Subtle velvet oval felt outline & radial table spotlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-3 rounded-[999px] border border-[#e2c26d]/18"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_22%,rgba(245,207,107,0.08),transparent_58%)]"
          />

          {/* Top Felt Row: Live2D VIP Dealer + Status Pill + Strategy Coach Toggle + Glowing Shoe Corner */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Live2DTableHost
                hostId="blackjack"
                mood={hostMood}
                callout={hostCallout}
                compact
                className="w-full sm:w-auto sm:max-w-[270px]"
              />
              <span className="rounded-full border border-[#d6b25e]/35 bg-[#061e15]/90 px-3.5 py-1.5 text-xs font-bold text-[#e7efe9] shadow-md backdrop-blur-sm">
                {message}
              </span>
              <button
                type="button"
                aria-pressed={coachEnabled}
                onClick={() => {
                  playSound('click')
                  setCoachEnabled((v) => !v)
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-extrabold tracking-wide transition ${
                  coachEnabled
                    ? 'border-[#f5cf6b]/70 bg-[#f5cf6b]/18 text-[#fde68a] shadow-[0_0_14px_rgba(245,207,107,0.22)]'
                    : 'border-[#d6b25e]/25 bg-[#061e15]/80 text-[#9db8ab] hover:text-white'
                }`}
              >
                <Brain className="h-3.5 w-3.5" />
                <span>Strategy Coach: {coachEnabled ? 'ON' : 'OFF'}</span>
              </button>
              {insuranceStake > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#f5cf6b]/60 bg-[#f5cf6b]/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-[#fde68a]">
                  <Shield className="h-3 w-3" />
                  Insured {formatCredits(insuranceStake)}
                </span>
              )}
            </div>
            <GlowingShoeCorner remaining={shoeCards.length} />
          </div>

          {/* Celebratory Gold BLACKJACK 3:2 Shimmer Burst */}
          <AnimatePresence>
            {hasNaturalBlackjackBanner && (
              <motion.div
                key={`bj-burst-${bjCelebrationKey}`}
                initial={{ opacity: 0, scale: 0.72, y: -10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.85 }}
                transition={{ type: 'spring', stiffness: 360, damping: 20 }}
                className="relative z-20 mx-auto my-1 inline-flex items-center gap-2 overflow-hidden rounded-full border-2 border-[#fde68a] bg-gradient-to-r from-[#b8861d] via-[#f8d774] to-[#c49222] px-5 py-1.5 text-xs font-black uppercase tracking-[0.22em] text-[#1c1303] shadow-[0_0_36px_rgba(245,207,107,0.68)]"
              >
                <Sparkles className="h-4 w-4" />
                <span>BLACKJACK 3:2</span>
                <Sparkles className="h-4 w-4" />
              </motion.div>
            )}
          </AnimatePresence>

          {/* Dealer Hand Zone */}
          <div className="relative z-10 my-2 flex flex-col items-center gap-2.5">
            <div className="flex items-center gap-2.5">
              <span className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-[#d6c28e]">
                Dealer
              </span>
              {dealer.length > 0 && <HandPillBadge text={dealerBadgeText} tone={dealerBadgeTone} />}
            </div>

            {dealer.length === 0 ? (
              <IdleCardSlots label="Dealer card slots" />
            ) : (
              <div className="flex min-h-[120px] items-center justify-center sm:min-h-[132px]">
                {dealer.map((card, idx) => (
                  <div key={`dealer-${card.rank}-${card.suit}-${idx}`} className={idx > 0 ? '-ml-6 sm:-ml-5' : ''} style={{ zIndex: idx + 1 }}>
                    <PlayingCard
                      rank={card.rank}
                      suit={card.suit}
                      faceUp={!(round && idx === 1)}
                      dealDelay={idx * 0.075}
                      dealFrom="shoe"
                      turbo={turboMode}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Center Embossed Curved Felt Imprint */}
          <div className="relative z-10 my-0.5">
            <EmeraldFeltRibbonArc />
          </div>

          {/* Player Hand(s) + Live Strategy Coach Panel */}
          <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-center">
            <div
              className={`grid w-full flex-1 gap-4 ${
                hands.length > 1 ? 'sm:grid-cols-2' : 'grid-cols-1'
              }`}
            >
              {(hands.length
                ? hands
                : [{ id: 'idle', cards: [], stake: 0, doubled: false, stood: false, busted: false }]
              ).map((hand, idx) => {
                const isSplit = hands.length > 1
                const isActiveSplit = round && isSplit && idx === activeHandIndex
                const evalRes = hand.cards.length ? evaluateBlackjackHand(hand.cards, !isSplit) : null

                let pillText = '0'
                let pillTone: 'neutral' | 'win' | 'bj' | 'lose' | 'push' = 'neutral'
                if (evalRes) {
                  if (hand.outcome === 'blackjack') {
                    pillText = 'BJ · 21'
                    pillTone = 'bj'
                  } else if (hand.outcome === 'win') {
                    pillText = `WIN · ${evalRes.total}`
                    pillTone = 'win'
                  } else if (hand.outcome === 'push') {
                    pillText = `PUSH · ${evalRes.total}`
                    pillTone = 'push'
                  } else if (evalRes.isBust) {
                    pillText = `BUST · ${evalRes.total}`
                    pillTone = 'lose'
                  } else if (hand.outcome === 'lose') {
                    pillText = `${evalRes.total}`
                    pillTone = 'lose'
                  } else if (evalRes.soft && evalRes.total < 21) {
                    pillText = `${evalRes.total - 10}/${evalRes.total}`
                    pillTone = 'neutral'
                  } else {
                    pillText = String(evalRes.total)
                    pillTone = evalRes.total === 21 ? 'win' : 'neutral'
                  }
                }

                return (
                  <motion.div
                    key={hand.id}
                    layout
                    className={`flex flex-col items-center gap-2.5 rounded-2xl p-3 transition ${
                      isSplit
                        ? isActiveSplit
                          ? 'border-2 border-[#f5cf6b] bg-[#082d20]/80 shadow-[0_0_28px_rgba(245,207,107,0.28)]'
                          : 'border border-[#d6b25e]/30 bg-[#051d14]/55 opacity-85'
                        : ''
                    }`}
                  >
                    {hand.cards.length === 0 ? (
                      <IdleCardSlots label="Player card slots" />
                    ) : (
                      <div className="flex min-h-[120px] items-center justify-center sm:min-h-[132px]">
                        {hand.cards.map((card, cardIdx) => (
                          <div
                            key={`${hand.id}-${card.rank}-${card.suit}-${cardIdx}`}
                            className={cardIdx > 0 ? '-ml-6 sm:-ml-5' : ''}
                            style={{ zIndex: cardIdx + 1 }}
                          >
                            <PlayingCard
                              rank={card.rank}
                              suit={card.suit}
                              faceUp
                              dealDelay={cardIdx * 0.075}
                              dealFrom="shoe"
                              outcome={hand.outcome}
                              highlighted={isActiveSplit || hand.outcome === 'blackjack'}
                              turbo={turboMode}
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Clay Chip Stack Betting Circle */}
                    <BettingCircleChips stake={hand.stake} active={isActiveSplit || (round && !isSplit)} />

                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#d6c28e]">
                        {isSplit ? `Split Hand ${idx + 1}` : 'Player'}
                      </span>

                      {evalRes && <HandPillBadge text={pillText} tone={pillTone} />}

                      {isSplit && (
                        <span className="rounded-full border border-[#38bdf8]/55 bg-[#38bdf8]/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#7dd3fc]">
                          Split
                        </span>
                      )}

                      {hand.doubled && (
                        <span className="rounded-full border border-[#f5cf6b]/60 bg-[#f5cf6b]/18 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#fde68a]">
                          Double 2×
                        </span>
                      )}

                      {hand.stake > 0 && (
                        <span className="rounded-full border border-[#d6b25e]/35 bg-[#051d14]/90 px-2.5 py-0.5 text-[11px] font-bold text-[#e7efe9] tabular-nums">
                          {formatCredits(hand.stake)}
                        </span>
                      )}
                    </div>
                  </motion.div>
                )
              })}
            </div>

            {/* Live 6-Deck S17 Basic Strategy Coach Card */}
            <AnimatePresence>
              {coachEnabled && (
                <motion.aside
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 10 }}
                  aria-label="Live Basic Strategy Coach"
                  className="w-full shrink-0 rounded-2xl border border-[#d6b25e]/45 bg-[#061e15]/92 p-3.5 shadow-[0_12px_30px_rgba(0,0,0,0.45)] backdrop-blur-sm lg:w-[258px]"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[#d6b25e]/20 pb-2">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-[#f5cf6b]">
                      <Brain className="h-3.5 w-3.5" />
                      Basic Strategy Coach
                    </span>
                    <span className="rounded bg-[#0d3325] px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-[#9ad9b8]">
                      6D · S17
                    </span>
                  </div>

                  {strategyHint ? (
                    <div className="mt-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-black tracking-[0.14em] ${ACTION_BADGE_STYLES[strategyHint.action]}`}
                        >
                          {strategyHint.action}
                        </span>
                        <span className="text-[11px] font-bold capitalize text-[#c7ddd0] tabular-nums">
                          {strategyHint.handType} {strategyHint.total} vs {dealer[0]?.rank}
                        </span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-[#e2ece6]">
                        {strategyHint.rationale}
                      </p>
                      <p className="rounded-lg border border-[#d6b25e]/20 bg-[#08291d] px-2.5 py-1.5 text-[10px] font-semibold text-[#e6cf8b]">
                        {strategyHint.evHint}
                      </p>
                    </div>
                  ) : (
                    <p className="mt-2.5 text-[11px] leading-relaxed text-[#9cb8a9]">
                      {insurancePrompt
                        ? 'Basic Strategy note: Insurance carries ~7.4% house edge in 6-deck S17 — declining preserves EV.'
                        : 'Deal a hand to see live mathematically optimal Hit, Stand, Double, or Split advice.'}
                    </p>
                  )}
                </motion.aside>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="blackjack"
        gameTitle="Blackjack"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default BlackjackGame
