import { useCallback, useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Shield, Sparkles, Split } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { ChipStack, PixiTableStage, PlayingCard } from '../../engines/table'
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

function IdleCardSlots({ label }: { label: string }) {
  return (
    <div className="flex min-h-[118px] items-center justify-center gap-3" aria-label={label}>
      {[0, 1].map((slot) => (
        <div
          key={slot}
          className="relative aspect-[0.714] w-20 overflow-hidden rounded-xl border border-[#d2ae58]/70 bg-[var(--bg-canvas)] shadow-[0_12px_26px_rgba(0,0,0,0.5)]"
          style={{ transform: slot === 0 ? 'rotate(-2.5deg)' : 'rotate(2.5deg)' }}
        >
          <img
            src="/assets/games/cards/card-back-lux.webp"
            alt="Facedown luxury deck card"
            className="h-full w-full object-cover opacity-90"
            draggable={false}
          />
          <span className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-inset ring-gold-300/25" />
        </div>
      ))}
    </div>
  )
}

function ShoeDeckBadge({ remaining }: { remaining: number }) {
  return (
    <div className="hidden items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 px-3 py-1.5 sm:flex">
      <div className="relative h-10 w-8">
        {[0, 1, 2].map((layer) => (
          <img
            key={layer}
            src="/assets/games/cards/card-back-lux.webp"
            alt=""
            aria-hidden="true"
            className="absolute h-10 w-7 rounded-[4px] border border-[#d2ae58]/80 object-cover shadow-md"
            style={{ left: layer * 2, top: -layer }}
            draggable={false}
          />
        ))}
      </div>
      <div className="text-left leading-tight">
        <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--text-muted)]">6-Deck Shoe</p>
        <p className="text-xs font-extrabold tabular-nums text-[var(--text-primary)]">{remaining} cards</p>
      </div>
    </div>
  )
}

function FlyingCardRow({
  cards,
  hiddenHole = false,
  idleLabel,
  winning = false,
  turbo = false,
}: {
  cards: BlackjackCard[]
  hiddenHole?: boolean
  idleLabel: string
  winning?: boolean
  turbo?: boolean
}) {
  if (cards.length === 0) return <IdleCardSlots label={idleLabel} />
  return (
    <div className="flex min-h-[118px] flex-wrap items-center justify-center gap-2">
      {cards.map((card, index) => (
        <motion.div
          key={`${card.rank}-${card.suit}-${index}`}
          initial={turbo ? { opacity: 0, y: -10, scale: 0.94 } : { opacity: 0, x: 75, y: -48, rotate: 12, scale: 0.72 }}
          animate={{ opacity: 1, x: 0, y: 0, rotate: 0, scale: 1 }}
          transition={
            turbo
              ? { duration: 0.1, delay: index * 0.02 }
              : { type: 'spring', stiffness: 260, damping: 22, delay: index * 0.08 }
          }
        >
          <PlayingCard
            rank={card.rank}
            suit={card.suit}
            faceUp={!(hiddenHole && index === 1)}
            winning={winning}
            dealDelay={0}
            turbo={turbo}
          />
        </motion.div>
      ))}
    </div>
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
  const [message, setMessage] = useState('Place a practice stake to deal from the 6-deck shoe')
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
          hands: settledHands.map((h) => ({ total: evaluateBlackjackHand(h.cards, !isSplit).total, outcome: h.outcome })),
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
        setMessage(`Blackjack 3:2! Returned ${formatCredits(combinedPayout)}`)
        playSound('bigwin')
      } else if (combinedPayout > totalWager) {
        setMessage(`You win · Returned ${formatCredits(combinedPayout)} (Dealer ${dealerEval.label})`)
        playSound('win')
      } else if (combinedPayout === totalWager && totalWager > 0) {
        setMessage(`Push · Practice stake returned (${dealerEval.label})`)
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
      setMessage('Dealer shows Ace — Insurance offered (pays 2:1)')
      return
    }

    setInsurancePrompt(false)
    if (playerEval.isBlackjack) {
      if (bjTimerRef.current !== null) window.clearTimeout(bjTimerRef.current)
      bjTimerRef.current = window.setTimeout(() => {
        settleAllHands([initialHand], dealerCards, deck, 0, false)
      }, turboMode ? 80 : 420)
      setMessage('Natural Blackjack 21!')
    } else {
      setMessage('Your move: Hit, Stand, Double Down, or Split Pairs')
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

    setMessage(take ? 'No dealer Blackjack — Insurance settled. Continue your hand.' : 'Insurance declined. Hit, Stand, Double, or Split.')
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
      setMessage(`Hand ${activeHandIndex + 1}: ${evalRes.label} — Hit or Stand`)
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
    setMessage('Pair Split! Play Hand 1 first, then Hand 2.')
    playSound('deal')
  }

  const activeHand = hands[activeHandIndex]
  const canDouble = Boolean(round && !insurancePrompt && activeHand && activeHand.cards.length === 2 && balance >= activeHand.stake)
  const canSplit = Boolean(
    round &&
      !insurancePrompt &&
      hands.length === 1 &&
      activeHand &&
      activeHand.cards.length === 2 &&
      (activeHand.cards[0].rank === activeHand.cards[1].rank || activeHand.cards[0].value === activeHand.cards[1].value) &&
      balance >= activeHand.stake,
  )
  const dealerEval = dealer.length ? evaluateBlackjackHand(dealer, true) : null
  const totalActiveStake = hands.reduce((sum, h) => sum + h.stake, 0)

  const dock = (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
        <div className="flex items-center gap-2 text-[var(--text-secondary)]">
          <ChipStack value={25} count={Math.max(1, Math.min(5, Math.ceil(totalActiveStake / 25)))} />
          <span>Shoe: <strong className="text-[var(--text-primary)] tabular-nums">{shoeCards.length}</strong></span>
        </div>
        <span className="font-bold text-[var(--accent-primary)]">3:2 BJ</span>
      </div>
      <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
        Dealer stands on all 17. Split pairs, Double Down on any 2 cards, and Insurance pays 2:1 vs Ace.
      </p>
    </div>
  )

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
      <PixiTableStage activeSeat={round ? 0 : null}>
        <div className="relative z-10 flex min-h-[480px] flex-col justify-between gap-4 p-5">
          {/* Table Header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.26em] text-[var(--accent-primary)]">
                Blackjack Pro · 6-Deck Shoe
              </p>
              <h2 className="text-lg font-black text-[var(--text-primary)]">Practice Felt Table</h2>
            </div>
            <div className="flex items-center gap-3">
              <span className="rounded-full border border-[var(--border)] bg-[var(--bg-canvas)]/90 px-3.5 py-1.5 text-xs font-bold text-[var(--accent-gold)]">
                {message}
              </span>
              <ShoeDeckBadge remaining={shoeCards.length} />
            </div>
          </div>

          {/* Insurance Offer Banner when Dealer shows Ace */}
          <AnimatePresence>
            {insurancePrompt && hands[0] && (
              <motion.div
                initial={{ opacity: 0, y: -10, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8 }}
                transition={turboMode ? { duration: 0.1 } : undefined}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--accent-gold)]/60 bg-[var(--bg-canvas)]/95 px-4 py-3 shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
              >
                <div className="flex items-center gap-2.5">
                  <Shield className="h-5 w-5 text-[var(--accent-gold)]" />
                  <div>
                    <p className="text-xs font-black uppercase tracking-wider text-[var(--accent-gold)]">Insurance Offered</p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Dealer shows an Ace. Insure for {formatCredits(round2(hands[0].stake / 2))} (pays 2:1 if Dealer has Blackjack)?
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={balance < round2(hands[0].stake / 2)}
                    onClick={() => handleInsuranceDecision(true)}
                    className="rounded-lg bg-[var(--accent-gold)] px-3.5 py-2 text-xs font-black text-[var(--bg-canvas)] transition hover:brightness-110 disabled:opacity-40"
                  >
                    Take Insurance ({formatCredits(round2(hands[0].stake / 2))})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleInsuranceDecision(false)}
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-bold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                  >
                    No Thanks
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Dealer Zone */}
          <div className="mx-auto w-full max-w-2xl rounded-2xl border border-white/15 bg-[var(--bg-canvas)]/70 p-4 backdrop-blur-[2px]">
            <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-2">
              <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--text-secondary)]">Dealer</span>
              <span
                className={`rounded-md border px-2.5 py-0.5 text-xs font-black tabular-nums ${
                  dealerEval && !round && dealerEval.isBust
                    ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : dealerEval && !round && dealerEval.isBlackjack
                      ? 'border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                      : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-primary)]'
                }`}
              >
                {dealer.length ? (round ? `${dealer[0]?.rank === 'A' ? '11 (Ace)' : dealer[0]?.value} + ?` : dealerEval?.label) : 'Ready'}
              </span>
            </div>
            <FlyingCardRow cards={dealer} hiddenHole={round} idleLabel="Dealer facedown ready cards" turbo={turboMode} />
          </div>

          {/* Player Hands Zone (supports 1 or 2 split hands cleanly) */}
          <div className={`mx-auto grid w-full max-w-3xl gap-4 ${hands.length > 1 ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
            {(hands.length ? hands : [{ id: 'idle', cards: [], stake: 0, doubled: false, stood: false, busted: false }]).map(
              (hand, idx) => {
                const isSplit = hands.length > 1
                const isActive = round && idx === activeHandIndex
                const evalRes = hand.cards.length ? evaluateBlackjackHand(hand.cards, !isSplit) : null
                const badgeStyle =
                  hand.outcome === 'blackjack'
                    ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                    : hand.outcome === 'win'
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                      : hand.outcome === 'lose' || evalRes?.isBust
                        ? 'border-[var(--accent-danger)] bg-[var(--accent-danger)]/20 text-[var(--accent-danger)]'
                        : hand.outcome === 'push'
                          ? 'border-[var(--accent-secondary)] bg-[var(--accent-secondary)]/20 text-[#7cc4ff]'
                          : 'border-[var(--accent-gold)]/40 bg-[var(--bg-panel)] text-[var(--accent-gold)]'

                return (
                  <motion.div
                    key={hand.id}
                    layout
                    className={`relative rounded-2xl border p-4 backdrop-blur-[2px] transition ${
                      isActive
                        ? 'border-[var(--accent-primary)] bg-[var(--bg-canvas)]/85 shadow-[0_0_28px_rgba(0,231,1,0.22)]'
                        : hand.outcome === 'win' || hand.outcome === 'blackjack'
                          ? 'border-[var(--accent-primary)]/60 bg-[var(--bg-canvas)]/80'
                          : 'border-[var(--border)] bg-[var(--bg-canvas)]/70'
                    }`}
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--accent-gold)]">
                          {isSplit ? `Hand ${idx + 1}` : 'Player'}
                        </span>
                        {isActive && isSplit && (
                          <span className="rounded-full bg-[var(--accent-primary)] px-2 py-0.5 text-[10px] font-black text-[var(--accent-primary-ink)]">
                            ACTIVE
                          </span>
                        )}
                        {hand.doubled && (
                          <span className="rounded bg-[var(--accent-secondary)]/25 px-1.5 py-0.5 text-[10px] font-extrabold text-[#7cc4ff]">
                            2× DOUBLED
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {hand.stake > 0 && (
                          <span className="text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
                            {formatCredits(hand.stake)}
                          </span>
                        )}
                        <span className={`rounded-md border px-2.5 py-0.5 text-xs font-black tabular-nums ${badgeStyle}`}>
                          {evalRes ? evalRes.label : 'Ready'}
                        </span>
                      </div>
                    </div>

                    <FlyingCardRow
                      cards={hand.cards}
                      idleLabel="Player facedown ready cards"
                      winning={hand.outcome === 'win' || hand.outcome === 'blackjack'}
                      turbo={turboMode}
                    />

                    {hand.outcome && (
                      <div className="mt-2.5 flex items-center justify-center gap-1.5 text-xs font-extrabold uppercase tracking-wider">
                        {hand.outcome === 'blackjack' && (
                          <span className="inline-flex items-center gap-1 text-[var(--accent-gold)]">
                            <Sparkles className="h-3.5 w-3.5" /> Blackjack · +{formatCredits(hand.payout ?? 0)}
                          </span>
                        )}
                        {hand.outcome === 'win' && (
                          <span className="text-[var(--accent-primary)]">Won · +{formatCredits(hand.payout ?? 0)}</span>
                        )}
                        {hand.outcome === 'push' && (
                          <span className="text-[#7cc4ff]">Push · {formatCredits(hand.payout ?? 0)} Returned</span>
                        )}
                        {hand.outcome === 'lose' && <span className="text-[var(--accent-danger)]">Dealer Wins</span>}
                      </div>
                    )}
                  </motion.div>
                )
              },
            )}
          </div>

          {/* Action Controls Bar */}
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={hit}
              disabled={!round || insurancePrompt}
              className="rounded-xl bg-[var(--accent-primary)] px-6 py-2.5 text-sm font-black text-[var(--accent-primary-ink)] shadow-[0_6px_20px_rgba(0,231,1,0.28)] transition hover:brightness-110 disabled:opacity-35"
            >
              Hit
            </button>
            <button
              type="button"
              onClick={stand}
              disabled={!round || insurancePrompt}
              className="rounded-xl bg-[var(--accent-secondary)] px-6 py-2.5 text-sm font-extrabold text-white shadow-[0_6px_18px_rgba(20,117,225,0.28)] transition hover:brightness-110 disabled:opacity-35"
            >
              Stand
            </button>
            <button
              type="button"
              onClick={doubleDown}
              disabled={!canDouble}
              className="rounded-xl border border-[var(--accent-gold)]/55 bg-[var(--accent-gold)]/15 px-5 py-2.5 text-sm font-extrabold text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/25 disabled:opacity-35"
            >
              Double Down
            </button>
            <button
              type="button"
              onClick={splitPair}
              disabled={!canSplit}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-5 py-2.5 text-sm font-extrabold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)] disabled:opacity-35"
            >
              <Split className="h-4 w-4" />
              Split
            </button>
            {insurancePrompt && (
              <button
                type="button"
                onClick={() => handleInsuranceDecision(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 px-4 py-2.5 text-sm font-extrabold text-[var(--accent-gold)]"
              >
                <Shield className="h-4 w-4" />
                Insure
              </button>
            )}
          </div>
        </div>
      </PixiTableStage>
    </GameWorkspace>
  )
}

export default BlackjackGame
