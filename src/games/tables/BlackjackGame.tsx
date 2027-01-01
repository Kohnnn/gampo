import { useCallback, useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronsUp, Hand, PlusCircle, Shield, Split } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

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

const SUIT_SYMBOL: Record<BlackjackSuit, string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
}

function isRedSuit(suit: BlackjackSuit): boolean {
  return suit === 'hearts' || suit === 'diamonds'
}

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
): { outcome: 'blackjack' | 'win' | 'push' | 'lose'; payout: number } {
  const playerEval = evaluateBlackjackHand(hand.cards, !isSplit)
  const dealerEval = evaluateBlackjackHand(dealerCards, true)

  if (playerEval.isBust) return { outcome: 'lose', payout: 0 }
  if (playerEval.isBlackjack && !dealerEval.isBlackjack) {
    return { outcome: 'blackjack', payout: round2(hand.stake * 2.5) }
  }
  if (dealerEval.isBlackjack && !playerEval.isBlackjack) {
    return { outcome: 'lose', payout: 0 }
  }
  if (playerEval.isBlackjack && dealerEval.isBlackjack) {
    return { outcome: 'push', payout: hand.stake }
  }
  if (dealerEval.isBust || playerEval.total > dealerEval.total) {
    return { outcome: 'win', payout: round2(hand.stake * 2) }
  }
  if (playerEval.total === dealerEval.total) {
    return { outcome: 'push', payout: hand.stake }
  }
  return { outcome: 'lose', payout: 0 }
}

function CardBackFiligree() {
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-[10px] border border-[#d6b25e]/75 bg-gradient-to-br from-[#173042] via-[#0f212e] to-[#0a1620] p-1.5 shadow-[0_12px_26px_rgba(0,0,0,0.52)]">
      <div className="relative flex h-full w-full items-center justify-center rounded-[6px] border border-[#d6b25e]/45 bg-[#122634]">
        <svg viewBox="0 0 64 92" className="h-full w-full opacity-80" aria-hidden="true">
          <defs>
            <pattern id="bj-gold-lattice" width="12" height="12" patternUnits="userSpaceOnUse">
              <path d="M6 0L12 6L6 12L0 6Z" fill="none" stroke="#d6b25e" strokeWidth="0.7" strokeOpacity="0.45" />
            </pattern>
          </defs>
          <rect x="2" y="2" width="60" height="88" rx="4" fill="url(#bj-gold-lattice)" />
          <path
            d="M32 24L45 46L32 68L19 46Z"
            fill="#0f212e"
            stroke="#e8c872"
            strokeWidth="1.4"
          />
          <path
            d="M32 31L40 46L32 61L24 46Z"
            fill="#d6b25e"
            fillOpacity="0.18"
            stroke="#f4dc96"
            strokeWidth="1"
          />
          <circle cx="32" cy="46" r="3" fill="#f4dc96" />
        </svg>
      </div>
    </div>
  )
}

function LuxuryPlayingCard({
  card,
  faceUp = true,
  index,
  outcome,
  turbo = false,
}: {
  card: BlackjackCard
  faceUp?: boolean
  index: number
  outcome?: 'blackjack' | 'win' | 'push' | 'lose'
  turbo?: boolean
}) {
  const red = isRedSuit(card.suit)
  const symbol = SUIT_SYMBOL[card.suit]
  const toneClass = red ? 'text-[#dc2626]' : 'text-[#0f172a]'

  const ringClass =
    outcome === 'blackjack'
      ? 'ring-2 ring-[var(--accent-gold)] shadow-[0_0_24px_rgba(255,206,0,0.48)]'
      : outcome === 'win'
        ? 'ring-2 ring-[var(--accent-primary)] shadow-[0_0_22px_rgba(0,231,1,0.36)]'
        : outcome === 'lose'
          ? 'ring-2 ring-[var(--accent-danger)]/85'
          : outcome === 'push'
            ? 'ring-2 ring-[#60a5fa]/85'
            : ''

  return (
    <motion.div
      initial={
        turbo
          ? { opacity: 0, x: 26, y: -18, scale: 0.92 }
          : { opacity: 0, x: 150, y: -115, rotate: 14, scale: 0.72 }
      }
      animate={{ opacity: 1, x: 0, y: 0, rotate: 0, scale: 1 }}
      transition={
        turbo
          ? { duration: 0.1, delay: index * 0.02 }
          : { type: 'spring', stiffness: 270, damping: 24, delay: index * 0.075 }
      }
      style={{ zIndex: index + 1 }}
      className={`relative h-[120px] w-[84px] shrink-0 select-none sm:h-[132px] sm:w-[92px] [perspective:1000px] ${
        index > 0 ? '-ml-6 sm:-ml-5' : ''
      }`}
    >
      <motion.div
        className="relative h-full w-full [transform-style:preserve-3d]"
        initial={false}
        animate={{ rotateY: faceUp ? 0 : 180 }}
        transition={
          turbo
            ? { duration: 0.12 }
            : { type: 'spring', stiffness: 230, damping: 24 }
        }
      >
        {/* Crisp High-Contrast Ivory-White Front Face */}
        <div
          aria-label={faceUp ? `${card.rank} of ${card.suit}` : 'Facedown card'}
          className={`absolute inset-0 flex flex-col justify-between overflow-hidden rounded-[10px] border border-[#dce3eb] bg-gradient-to-b from-[#ffffff] to-[#f4f7fa] p-2 shadow-[0_14px_28px_rgba(0,0,0,0.48),inset_0_1px_0_#ffffff] [backface-visibility:hidden] ${toneClass} ${ringClass}`}
        >
          {/* Top-left rank & suit index */}
          <div className="flex flex-col items-start leading-none">
            <span className="text-[17px] font-black tracking-tight sm:text-[19px]">
              {card.rank}
            </span>
            <span className="mt-0.5 text-[14px] leading-none sm:text-[15px]">{symbol}</span>
          </div>

          {/* Center pip / court emblem */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="text-[40px] leading-none opacity-95 sm:text-[44px]">{symbol}</span>
          </div>

          {/* Bottom-right inverted rank & suit index */}
          <div className="flex rotate-180 flex-col items-start self-end leading-none">
            <span className="text-[17px] font-black tracking-tight sm:text-[19px]">
              {card.rank}
            </span>
            <span className="mt-0.5 text-[14px] leading-none sm:text-[15px]">{symbol}</span>
          </div>
        </div>

        {/* Luxury Gold-Filigree Back Face */}
        <div className="absolute inset-0 [backface-visibility:hidden] [transform:rotateY(180deg)]">
          <CardBackFiligree />
        </div>
      </motion.div>
    </motion.div>
  )
}

function IdleCardSlots({ label }: { label: string }) {
  return (
    <div className="flex h-[120px] items-center justify-center sm:h-[132px]" aria-label={label}>
      <div className="flex items-center">
        {[0, 1].map((slot) => (
          <div
            key={slot}
            className={`h-[116px] w-[80px] rounded-[10px] border border-dashed border-[#344f60]/80 bg-[#0b1923]/55 sm:h-[126px] sm:w-[88px] ${
              slot > 0 ? '-ml-5' : ''
            }`}
          />
        ))}
      </div>
    </div>
  )
}

function ShoeBadge({ remaining }: { remaining: number }) {
  return (
    <div
      aria-label={`6-deck shoe: ${remaining} cards remaining`}
      className="flex items-center gap-2.5 rounded-xl border border-[#2d4554] bg-[#0c1b26]/90 px-3 py-1.5 shadow-lg backdrop-blur-sm"
    >
      <div className="relative h-8 w-7 shrink-0">
        {[0, 1, 2].map((layer) => (
          <span
            key={layer}
            className="absolute block h-8 w-6 rounded-[4px] border border-[#d6b25e]/75 bg-gradient-to-br from-[#1b364a] to-[#0d1c27] shadow-sm"
            style={{ left: layer * 2, top: -layer }}
          />
        ))}
      </div>
      <div className="text-left leading-tight">
        <span className="block text-[9px] font-bold uppercase tracking-[0.16em] text-[var(--text-muted)]">
          6-Deck Shoe
        </span>
        <span className="text-xs font-black text-[var(--text-primary)] tabular-nums">
          {remaining}
        </span>
      </div>
    </div>
  )
}

function FeltRibbonArc() {
  return (
    <div className="pointer-events-none mx-auto flex w-full max-w-[460px] select-none flex-col items-center justify-center py-1">
      <svg viewBox="0 0 460 88" className="h-auto w-full overflow-visible" aria-hidden="true">
        <defs>
          <path id="bj-ribbon-top" d="M 32,20 Q 230,72 428,20" fill="none" />
          <path id="bj-ribbon-sub" d="M 76,46 Q 230,86 384,46" fill="none" />
        </defs>
        {/* Subtle embossed double-curve ribbon */}
        <path
          d="M 24,10 Q 230,66 436,10 L 424,36 Q 230,88 36,36 Z"
          fill="#0c1b26"
          fillOpacity="0.48"
          stroke="#2d4859"
          strokeWidth="1.2"
        />
        <text
          fill="#6f8ba0"
          fontSize="11.5"
          fontWeight="800"
          letterSpacing="3.2"
          fontFamily="Inter, system-ui, sans-serif"
        >
          <textPath href="#bj-ribbon-top" startOffset="50%" textAnchor="middle">
            BLACKJACK PAYS 3 TO 2
          </textPath>
        </text>
        <text
          fill="#4f6c80"
          fontSize="9.5"
          fontWeight="700"
          letterSpacing="2.6"
          fontFamily="Inter, system-ui, sans-serif"
        >
          <textPath href="#bj-ribbon-sub" startOffset="50%" textAnchor="middle">
            INSURANCE PAYS 2 TO 1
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
    neutral: 'border-[#334d5e] bg-[#1a2c38] text-white',
    win: 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-[0_0_16px_rgba(0,231,1,0.38)]',
    bj: 'border-[var(--accent-gold)] bg-[var(--accent-gold)] text-[#171204] shadow-[0_0_18px_rgba(255,206,0,0.45)]',
    lose: 'border-[var(--accent-danger)] bg-[var(--accent-danger)] text-white shadow-[0_0_16px_rgba(237,65,99,0.38)]',
    push: 'border-[#3b82f6] bg-[#1d4ed8] text-white',
  }
  return (
    <motion.span
      key={`${text}-${tone}`}
      initial={{ scale: 0.85, opacity: 0.7 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.16 }}
      className={`inline-flex min-w-[44px] items-center justify-center rounded-full border px-3 py-1 text-xs font-black tracking-wide tabular-nums shadow-md ${styles[tone]}`}
    >
      {text}
    </motion.span>
  )
}

export function BlackjackGame() {
  const [shoeCards, setShoeCards] = useState<BlackjackCard[]>(() => createShoe())
  const [hands, setHands] = useState<BlackjackPlayerHand[]>([])
  const [activeHandIndex, setActiveHandIndex] = useState(0)
  const [dealer, setDealer] = useState<BlackjackCard[]>([])
  const [round, setRound] = useState(false)
  const [insurancePrompt, setInsurancePrompt] = useState(false)
  const [insuranceStake, setInsuranceStake] = useState(0)
  const [message, setMessage] = useState('Place a practice stake to deal')
  const [results, setResults] = useState<BetResult[]>([])
  const bjTimerRef = useRef<number | null>(null)

  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  useEffect(() => () => {
    if (bjTimerRef.current !== null) window.clearTimeout(bjTimerRef.current)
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
        const res = settleBlackjackHand(h, house, isSplit)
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
      if (hasBJ) {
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
    [creditReturn],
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

  // Stake 1:1 Left BetDock Action Grid + Inline Insurance Prompt
  const dock = (
    <div className="space-y-2.5">
      <AnimatePresence>
        {insurancePrompt && hands[0] && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="space-y-2 rounded-xl border border-[var(--accent-gold)]/55 bg-[var(--bg-panel)] p-2.5"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[var(--accent-gold)]">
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
                className="rounded-lg bg-[var(--accent-gold)] py-2 text-xs font-black text-[#171204] transition hover:brightness-110 disabled:opacity-40"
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

      {/* Stake Iconic 2×2 Tactile Action Button Grid */}
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Blackjack hand actions">
        <button
          type="button"
          onClick={hit}
          disabled={!canAct}
          className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] shadow-sm transition hover:border-[var(--accent-primary)]/50 hover:bg-[var(--bg-surface-hover)] active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35"
        >
          <span>Hit</span>
          <PlusCircle className="h-4 w-4 text-[var(--accent-primary)]" />
        </button>

        <button
          type="button"
          onClick={stand}
          disabled={!canAct}
          className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] shadow-sm transition hover:border-[var(--accent-danger)]/50 hover:bg-[var(--bg-surface-hover)] active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35"
        >
          <span>Stand</span>
          <Hand className="h-4 w-4 text-[var(--accent-danger)]" />
        </button>

        <button
          type="button"
          onClick={splitPair}
          disabled={!canSplit}
          className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] shadow-sm transition hover:border-[var(--accent-secondary)]/55 hover:bg-[var(--bg-surface-hover)] active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35"
        >
          <span>Split</span>
          <Split className="h-4 w-4 text-[var(--accent-secondary)]" />
        </button>

        <button
          type="button"
          onClick={doubleDown}
          disabled={!canDouble}
          className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] shadow-sm transition hover:border-[var(--accent-gold)]/55 hover:bg-[var(--bg-surface-hover)] active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35"
        >
          <span>Double</span>
          <ChevronsUp className="h-4 w-4 text-[var(--accent-gold)]" />
        </button>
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
      {/* Authentic Stake Dark-Slate / Subtle-Emerald Felt Stage */}
      <div className="relative flex min-h-[500px] w-full flex-col justify-between overflow-hidden rounded-2xl border border-[#243b49] bg-[radial-gradient(ellipse_at_50%_32%,#173440_0%,#0f212e_64%,#0b1721_100%)] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_20px_50px_rgba(0,0,0,0.45)] sm:p-6">
        {/* Subtle micro-felt emerald radial aura */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(0,231,1,0.035),transparent_58%)]"
        />

        {/* Top Felt Row: Compact Status Pill + Top-Right 6-Deck Shoe Badge */}
        <div className="relative z-10 flex items-center justify-between gap-3">
          <span className="rounded-full border border-[#2a4252] bg-[#0b1822]/85 px-3.5 py-1.5 text-xs font-bold text-[var(--text-secondary)]">
            {message}
          </span>
          <ShoeBadge remaining={shoeCards.length} />
        </div>

        {/* Dealer Hand Zone */}
        <div className="relative z-10 my-2 flex flex-col items-center gap-2.5">
          <div className="flex items-center gap-2.5">
            <span className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-[var(--text-muted)]">
              Dealer
            </span>
            {dealer.length > 0 && <HandPillBadge text={dealerBadgeText} tone={dealerBadgeTone} />}
          </div>

          {dealer.length === 0 ? (
            <IdleCardSlots label="Dealer card slots" />
          ) : (
            <div className="flex min-h-[120px] items-center justify-center sm:min-h-[132px]">
              {dealer.map((card, idx) => (
                <LuxuryPlayingCard
                  key={`dealer-${card.rank}-${card.suit}-${idx}`}
                  card={card}
                  faceUp={!(round && idx === 1)}
                  index={idx}
                  turbo={turboMode}
                />
              ))}
            </div>
          )}
        </div>

        {/* Center Embossed Curved Felt Ribbon */}
        <div className="relative z-10 my-1">
          <FeltRibbonArc />
        </div>

        {/* Player Hand(s) Zone */}
        <div
          className={`relative z-10 mx-auto grid w-full max-w-3xl gap-4 ${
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
                      ? 'border-2 border-[var(--accent-primary)] bg-[#0f2432]/75 shadow-[0_0_26px_rgba(0,231,1,0.18)]'
                      : 'border border-[#263d4d] bg-[#0c1b26]/45 opacity-85'
                    : ''
                }`}
              >
                {hand.cards.length === 0 ? (
                  <IdleCardSlots label="Player card slots" />
                ) : (
                  <div className="flex min-h-[120px] items-center justify-center sm:min-h-[132px]">
                    {hand.cards.map((card, cardIdx) => (
                      <LuxuryPlayingCard
                        key={`${hand.id}-${card.rank}-${card.suit}-${cardIdx}`}
                        card={card}
                        faceUp
                        index={cardIdx}
                        outcome={hand.outcome}
                        turbo={turboMode}
                      />
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <span className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[var(--text-muted)]">
                    {isSplit ? `Hand ${idx + 1}` : 'Player'}
                  </span>

                  {evalRes && <HandPillBadge text={pillText} tone={pillTone} />}

                  {hand.doubled && (
                    <span className="rounded-full border border-[var(--accent-gold)]/50 bg-[var(--accent-gold)]/15 px-2 py-0.5 text-[10px] font-black text-[var(--accent-gold)]">
                      2×
                    </span>
                  )}

                  {hand.stake > 0 && (
                    <span className="rounded-full border border-[#2a4252] bg-[#0b1822]/90 px-2.5 py-0.5 text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
                      {formatCredits(hand.stake)}
                    </span>
                  )}
                </div>
              </motion.div>
            )
          })}
        </div>
      </div>
    </GameWorkspace>
  )
}

export default BlackjackGame
