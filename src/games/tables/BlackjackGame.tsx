import { useState } from 'react'
import { GameWorkspace } from '../../ui'
import { ChipStack, PixiTableStage, PlayingCard } from '../../engines/table'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

type Suit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
type Card = { rank: string; suit: Suit; value: number }
const suits: Suit[] = ['clubs', 'diamonds', 'hearts', 'spades']
const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']

function shoe(): Card[] {
  return shuffle(
    'blackjack:shoe',
    Array.from({ length: 6 }, (_, deck) =>
      suits.flatMap((suit) =>
        ranks.map((rank) => ({
          rank,
          suit,
          value: rank === 'A' ? 11 : ['K', 'Q', 'J'].includes(rank) ? 10 : Number(rank),
          deck,
        })),
      ),
    ).flat(),
  ).map(({ deck: _deck, ...card }) => card)
}

function total(hand: Card[]) {
  let sum = hand.reduce((n, card) => n + card.value, 0)
  let aces = hand.filter((card) => card.rank === 'A').length
  while (sum > 21 && aces) {
    sum -= 10
    aces -= 1
  }
  return sum
}

function IdleCardSlots({ label }: { label: string }) {
  return (
    <div className="flex min-h-[118px] items-center justify-center gap-3" aria-label={label}>
      {[0, 1].map((slot) => (
        <div
          key={slot}
          className="relative aspect-[0.714] w-20 overflow-hidden rounded-xl border border-[#d2ae58]/70 bg-[#0c1322] shadow-[0_12px_26px_rgba(0,0,0,0.5)] transition-transform"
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
    <div className="hidden items-center gap-2.5 rounded-xl border border-gold-300/25 bg-black/30 px-3 py-1.5 sm:flex">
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
        <p className="text-[10px] uppercase tracking-[0.18em] text-gold-200/80">6-Deck Shoe</p>
        <p className="text-xs font-bold tabular-nums text-white">{remaining} cards</p>
      </div>
    </div>
  )
}

function CardRow({ cards, hidden = false, idleLabel }: { cards: Card[]; hidden?: boolean; idleLabel: string }) {
  if (cards.length === 0) {
    return <IdleCardSlots label={idleLabel} />
  }
  return (
    <div className="flex min-h-[118px] flex-wrap items-center justify-center gap-2.5">
      {cards.map((card, index) => (
        <PlayingCard
          key={`${card.rank}-${card.suit}-${index}`}
          rank={card.rank}
          suit={card.suit}
          faceUp={!(hidden && index === 1)}
          dealDelay={index * 0.05}
        />
      ))}
    </div>
  )
}

export function BlackjackGame() {
  const [cards, setCards] = useState<Card[]>(() => shoe())
  const [player, setPlayer] = useState<Card[]>([])
  const [dealer, setDealer] = useState<Card[]>([])
  const [round, setRound] = useState(false)
  const [message, setMessage] = useState('Choose a practice stake to deal')
  const [stake, setStake] = useState(0)
  const [splitHand, setSplitHand] = useState<Card[] | null>(null)
  const [insurance, setInsurance] = useState(false)
  const [results, setResults] = useState<BetResult[]>([])
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const deal = (amount: number) => {
    if (round || !placeStake(amount, 'blackjack')) return
    const deck = cards.length < 20 ? shoe() : [...cards]
    const hand = [deck.shift()!, deck.shift()!]
    const house = [deck.shift()!, deck.shift()!]
    setCards(deck)
    setPlayer(hand)
    setDealer(house)
    setStake(amount)
    setRound(true)
    setSplitHand(null)
    setInsurance(false)
    setMessage('Hit, stand, double, or split')
    playSound('deal')
  }

  const finish = (action: 'stand' | 'double', nextPlayer = player) => {
    const deck = [...cards]
    const house = [...dealer]
    while (total(house) < 17) house.push(deck.shift()!)
    setCards(deck)
    const dealerTotal = total(house)
    const dealerBlackjack = house.length === 2 && dealerTotal === 21
    const hands = splitHand ? [nextPlayer, splitHand] : [nextPlayer]
    let payout = 0
    hands.forEach((hand) => {
      const playerTotal = total(hand)
      const blackjack = !splitHand && hand.length === 2 && playerTotal === 21
      if (blackjack && !dealerBlackjack) payout += stake * 2.5
      else if (!dealerBlackjack && (dealerTotal > 21 || playerTotal > dealerTotal)) {
        payout += stake * (action === 'double' && !splitHand ? 4 : 2)
      } else if (playerTotal === dealerTotal) {
        payout += stake
      }
    })
    if (payout) {
      creditReturn(payout, 'blackjack', {
        action,
        playerTotal: total(nextPlayer),
        dealerTotal,
        split: Boolean(splitHand),
      })
    }
    const wager = action === 'double' ? stake * 2 : splitHand ? stake * 2 : stake
    const result: BetResult = {
      id: 'bj-' + Date.now(),
      game: 'blackjack',
      stake: wager,
      payout,
      net: payout - wager,
      multiplier: payout / Math.max(1, wager),
      won: payout > wager,
      createdAt: Date.now(),
      meta: { playerTotal: total(nextPlayer), dealerTotal, split: Boolean(splitHand) },
    }
    setResults((old) => [result, ...old].slice(0, 8))
    setDealer(house)
    setPlayer(nextPlayer)
    setRound(false)
    setSplitHand(null)
    setMessage(payout > wager ? 'You win the hand' : payout === wager ? 'Push — stake returned' : 'Dealer wins')
    playSound(payout > wager ? 'win' : payout ? 'click' : 'lose')
  }

  const hit = () => {
    if (!round) return
    const card = cards[0]
    setCards(cards.slice(1))
    const next = [...player, card]
    setPlayer(next)
    playSound('flip')
    if (total(next) >= 21) finish('stand', next)
  }

  const stand = () => round && finish('stand')

  const double = () => {
    if (!round || player.length !== 2 || !placeStake(stake, 'blackjack')) return
    setStake(stake * 2)
    const next = [...player, cards[0]]
    setCards(cards.slice(1))
    setPlayer(next)
    finish('double', next)
  }

  const split = () => {
    if (!round || player.length !== 2 || player[0].rank !== player[1].rank || !placeStake(stake, 'blackjack')) return
    setSplitHand([player[1], cards[0]])
    const next = [player[0], cards[1]]
    setCards(cards.slice(2))
    setPlayer(next)
    setMessage('Split hand active — settle both hands with Stand')
    playSound('chip')
  }

  const insure = () => {
    if (!round || dealer[0].rank !== 'A' || insurance || !placeStake(stake / 2, 'blackjack')) return
    setInsurance(true)
    if (dealer[1].value === 10) creditReturn(stake * 1.5, 'blackjack', { insurance: true })
    setMessage('Insurance placed')
    playSound('chip')
  }

  const dock = (
    <>
      <div className="flex items-center gap-2 text-xs text-slate-400">
        <ChipStack value={25} count={Math.max(1, Math.ceil(stake / 25))} />
        Shoe: {cards.length} cards
      </div>
      <p className="text-xs text-slate-500">Dealer stands on all 17. Blackjack pays 3:2.</p>
    </>
  )

  return (
    <GameWorkspace game="blackjack" onPlay={deal} results={results} betDockChildren={dock} activeRound={round}>
      <PixiTableStage activeSeat={round ? 0 : null}>
        <div className="relative z-10 flex min-h-[460px] flex-col justify-between gap-5 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-[.28em] text-emerald-200/75">6-deck felt table</p>
              <h2 className="text-xl font-semibold text-white">Shoe Blackjack</h2>
            </div>
            <div className="flex items-center gap-3">
              <span className="rounded-full border border-gold-300/35 bg-black/35 px-3.5 py-1.5 text-xs font-semibold text-gold-100">
                {message}
              </span>
              <ShoeDeckBadge remaining={cards.length} />
            </div>
          </div>

          <div className="grid items-stretch gap-6 md:grid-cols-2">
            <div className="flex flex-col justify-between rounded-2xl border border-white/15 bg-black/25 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-[2px]">
              <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-2.5">
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-300">Dealer Zone</span>
                <span className="rounded-md border border-white/15 bg-obsidian-950/70 px-2.5 py-0.5 text-xs font-black tabular-nums text-white">
                  {dealer.length ? (round ? `${dealer[0]?.value ?? '?'} + ?` : total(dealer)) : 'Ready'}
                </span>
              </div>
              <CardRow cards={dealer} hidden={round} idleLabel="Dealer facedown ready cards" />
            </div>

            <div className="flex flex-col justify-between rounded-2xl border border-gold-300/30 bg-black/25 p-5 shadow-[inset_0_1px_0_rgba(245,196,81,0.16)] backdrop-blur-[2px]">
              <div className="mb-4 flex items-center justify-between border-b border-gold-300/15 pb-2.5">
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-gold-200">Player Zone</span>
                <span className="rounded-md border border-gold-300/30 bg-obsidian-950/70 px-2.5 py-0.5 text-xs font-black tabular-nums text-gold-100">
                  {player.length ? total(player) : 'Ready'}
                </span>
              </div>
              <CardRow cards={player} idleLabel="Player facedown ready cards" />
            </div>
          </div>

          {splitHand && (
            <div className="rounded-xl border border-emerald-300/25 bg-emerald-900/25 px-4 py-2.5 text-center text-sm text-emerald-100">
              Split hand total <strong className="tabular-nums">{total(splitHand)}</strong> · resolved after primary hand
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={hit}
              disabled={!round}
              className="rounded-xl bg-emerald-400 px-5 py-2.5 text-sm font-bold text-obsidian-950 shadow-[0_0_16px_rgba(52,211,153,0.3)] transition hover:bg-emerald-300 disabled:opacity-40"
            >
              Hit
            </button>
            <button
              type="button"
              onClick={stand}
              disabled={!round}
              className="rounded-xl border border-white/25 bg-black/25 px-5 py-2.5 text-sm font-semibold text-white transition hover:border-white/45 disabled:opacity-40"
            >
              Stand
            </button>
            <button
              type="button"
              onClick={double}
              disabled={!round || player.length !== 2}
              className="rounded-xl border border-gold-300/45 bg-gold-400/10 px-5 py-2.5 text-sm font-semibold text-gold-100 transition hover:bg-gold-400/20 disabled:opacity-40"
            >
              Double
            </button>
            <button
              type="button"
              onClick={split}
              disabled={!round || player.length !== 2 || player[0]?.rank !== player[1]?.rank}
              className="rounded-xl border border-white/25 bg-black/25 px-5 py-2.5 text-sm font-semibold text-white transition hover:border-white/45 disabled:opacity-40"
            >
              Split
            </button>
            <button
              type="button"
              onClick={insure}
              disabled={!round || dealer[0]?.rank !== 'A' || insurance}
              className="rounded-xl border border-violet-300/45 bg-violet-400/10 px-5 py-2.5 text-sm font-semibold text-violet-100 transition hover:bg-violet-400/20 disabled:opacity-40"
            >
              Insurance
            </button>
          </div>
        </div>
      </PixiTableStage>
    </GameWorkspace>
  )
}

export default BlackjackGame
