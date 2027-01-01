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

function makeShoe() {
  return shuffle(
    'baccarat:shoe',
    Array.from({ length: 8 }, () =>
      suits.flatMap((suit) =>
        ranks.map((rank) => ({
          rank,
          suit,
          value: rank === 'A' ? 1 : ['10', 'J', 'Q', 'K'].includes(rank) ? 0 : Number(rank),
        })),
      ),
    ).flat(),
  )
}

function handValue(cards: Card[]) {
  return cards.reduce((sum, card) => sum + card.value, 0) % 10
}

function bankerDraws(bankerTotal: number, playerThird: number | undefined) {
  if (playerThird === undefined) return bankerTotal <= 5
  if (bankerTotal <= 2) return true
  if (bankerTotal === 3) return playerThird !== 8
  if (bankerTotal === 4) return ![0, 1, 8, 9].includes(playerThird)
  if (bankerTotal === 5) return ![0, 1, 2, 3, 8, 9].includes(playerThird)
  if (bankerTotal === 6) return [6, 7].includes(playerThird)
  return false
}

function IdleBaccaratSlots({ label }: { label: string }) {
  return (
    <div className="flex min-h-[118px] items-center justify-center gap-3" aria-label={label}>
      {[0, 1].map((slot) => (
        <div
          key={slot}
          className="relative aspect-[0.714] w-20 overflow-hidden rounded-xl border border-[#d2ae58]/70 bg-[#0c1322] shadow-[0_12px_26px_rgba(0,0,0,0.5)]"
          style={{ transform: slot === 0 ? 'rotate(-2deg)' : 'rotate(2deg)' }}
        >
          <img
            src="/assets/games/cards/card-back-lux.webp"
            alt="Facedown luxury baccarat card"
            className="h-full w-full object-cover opacity-90"
            draggable={false}
          />
          <span className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-inset ring-gold-300/25" />
        </div>
      ))}
    </div>
  )
}

function ShoeStack({ remaining }: { remaining: number }) {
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
        <p className="text-[10px] uppercase tracking-[0.18em] text-gold-200/80">8-Deck Shoe</p>
        <p className="text-xs font-bold tabular-nums text-white">{remaining} cards</p>
      </div>
    </div>
  )
}

function CardRow({ cards, idleLabel }: { cards: Card[]; idleLabel: string }) {
  if (cards.length === 0) {
    return <IdleBaccaratSlots label={idleLabel} />
  }
  return (
    <div className="flex min-h-[118px] flex-wrap items-center justify-center gap-2.5">
      {cards.map((card, index) => (
        <PlayingCard
          key={`${card.rank}-${card.suit}-${index}`}
          rank={card.rank}
          suit={card.suit}
          dealDelay={index * 0.14}
        />
      ))}
    </div>
  )
}

export function BaccaratGame() {
  const [shoe, setShoe] = useState<Card[]>(() => makeShoe())
  const [player, setPlayer] = useState<Card[]>([])
  const [banker, setBanker] = useState<Card[]>([])
  const [message, setMessage] = useState('Select a side and place a practice stake')
  const [selection, setSelection] = useState<'Player' | 'Banker' | 'Tie' | 'Player Pair' | 'Banker Pair'>('Player')
  const [results, setResults] = useState<BetResult[]>([])
  const [stake, setStake] = useState(0)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)

  const play = (amount: number) => {
    if (!placeStake(amount, 'baccarat')) return
    const cards = shoe.length < 20 ? makeShoe() : [...shoe]
    const nextPlayer = [cards.shift()!, cards.shift()!]
    const nextBanker = [cards.shift()!, cards.shift()!]
    const playerNatural = handValue(nextPlayer) >= 8
    const bankerNatural = handValue(nextBanker) >= 8
    let playerThird: number | undefined
    if (!playerNatural && !bankerNatural && handValue(nextPlayer) <= 5) {
      const third = cards.shift()!
      nextPlayer.push(third)
      playerThird = third.value
    }
    if (!playerNatural && !bankerNatural && bankerDraws(handValue(nextBanker), playerThird)) {
      nextBanker.push(cards.shift()!)
    }
    setShoe(cards)
    setPlayer(nextPlayer)
    setBanker(nextBanker)
    setStake(amount)
    const playerTotal = handValue(nextPlayer)
    const bankerTotal = handValue(nextBanker)
    const outcome = playerTotal > bankerTotal ? 'Player' : playerTotal < bankerTotal ? 'Banker' : 'Tie'
    const pair =
      nextPlayer[0].rank === nextPlayer[1].rank
        ? 'Player Pair'
        : nextBanker[0].rank === nextBanker[1].rank
          ? 'Banker Pair'
          : ''
    const multiplier =
      selection === 'Tie'
        ? outcome === 'Tie'
          ? 9
          : 0
        : selection.endsWith('Pair')
          ? selection === pair
            ? 12
            : 0
          : selection === outcome
            ? outcome === 'Banker'
              ? 1.95
              : 2
            : 0
    const payout = multiplier ? amount * multiplier : 0
    if (payout) creditReturn(payout, 'baccarat', { selection, outcome })
    const result: BetResult = {
      id: `bac-${Date.now()}`,
      game: 'baccarat',
      stake: amount,
      payout,
      net: payout - amount,
      multiplier,
      won: payout > 0,
      createdAt: Date.now(),
      meta: { outcome, player: playerTotal, banker: bankerTotal, pair, playerThird },
    }
    setResults((old) => [result, ...old].slice(0, 8))
    setMessage(`${outcome} wins · P ${playerTotal} / B ${bankerTotal}`)
    playSound(payout ? 'win' : 'lose')
  }

  const dock = (
    <>
      <div className="flex items-center gap-2 text-xs text-slate-400">
        <ChipStack value={25} count={Math.max(1, Math.ceil(stake / 25))} />
        Punto Banco table
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {(['Player', 'Banker', 'Tie', 'Player Pair', 'Banker Pair'] as const).map((option) => (
          <button
            type="button"
            key={option}
            onClick={() => setSelection(option)}
            className={`rounded-lg border px-2 py-2 text-[11px] font-semibold transition ${
              selection === option
                ? 'border-gold-300 bg-gold-300/15 text-gold-100'
                : 'border-white/10 bg-black/20 text-slate-400 hover:border-white/25 hover:text-white'
            }`}
          >
            {option}
          </button>
        ))}
      </div>
    </>
  )

  return (
    <GameWorkspace game="baccarat" onPlay={play} results={results} betDockChildren={dock}>
      <PixiTableStage>
        <div className="relative z-10 flex min-h-[460px] flex-col justify-between gap-6 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-[.28em] text-gold-200/75">Punto Banco</p>
              <h2 className="text-xl font-semibold text-white">Baccarat Reveal</h2>
            </div>
            <div className="flex items-center gap-3">
              <span className="rounded-full border border-gold-300/35 bg-black/35 px-3.5 py-1.5 text-xs font-semibold text-gold-100">
                {message}
              </span>
              <ShoeStack remaining={shoe.length} />
            </div>
          </div>

          <div className="grid items-stretch gap-5 md:grid-cols-2">
            <div
              className={`flex flex-col justify-between rounded-2xl border p-5 backdrop-blur-[2px] transition ${
                selection === 'Player' || selection === 'Player Pair'
                  ? 'border-emerald-300/55 bg-emerald-950/40 shadow-[0_0_24px_rgba(52,211,153,0.16)]'
                  : 'border-emerald-300/20 bg-emerald-950/30'
              }`}
            >
              <div className="mb-4 flex items-center justify-between border-b border-emerald-300/15 pb-2.5 text-sm">
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-200">Player Zone</span>
                <strong className="rounded-md border border-emerald-300/30 bg-obsidian-950/70 px-2.5 py-0.5 text-xs font-black tabular-nums text-emerald-100">
                  {player.length ? handValue(player) : 'Ready'}
                </strong>
              </div>
              <CardRow cards={player} idleLabel="Player facedown ready cards" />
            </div>

            <div
              className={`flex flex-col justify-between rounded-2xl border p-5 backdrop-blur-[2px] transition ${
                selection === 'Banker' || selection === 'Banker Pair'
                  ? 'border-gold-300/55 bg-gold-950/35 shadow-[0_0_24px_rgba(245,196,81,0.16)]'
                  : 'border-gold-300/20 bg-gold-950/20'
              }`}
            >
              <div className="mb-4 flex items-center justify-between border-b border-gold-300/15 pb-2.5 text-sm">
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-gold-200">Banker Zone</span>
                <strong className="rounded-md border border-gold-300/30 bg-obsidian-950/70 px-2.5 py-0.5 text-xs font-black tabular-nums text-gold-100">
                  {banker.length ? handValue(banker) : 'Ready'}
                </strong>
              </div>
              <CardRow cards={banker} idleLabel="Banker facedown ready cards" />
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-black/25 p-3">
            <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
              <span>Bead Plate · Big Road</span>
              <span className="tabular-nums">{results.length} coups · Active bet: {selection}</span>
            </div>
            <div className="grid grid-cols-12 gap-1">
              {Array.from({ length: 24 }, (_, index) => {
                const result = results[23 - index]
                const marker =
                  result?.meta?.outcome === 'Player'
                    ? 'P'
                    : result?.meta?.outcome === 'Banker'
                      ? 'B'
                      : result
                        ? 'T'
                        : '·'
                return (
                  <span
                    key={index}
                    className={`flex h-6 items-center justify-center rounded border border-white/5 text-[10px] font-bold ${
                      marker === 'P'
                        ? 'bg-emerald-400/25 text-emerald-200'
                        : marker === 'B'
                          ? 'bg-rose-400/25 text-rose-200'
                          : marker === 'T'
                            ? 'bg-gold-300/25 text-gold-100'
                            : 'bg-white/5 text-slate-600'
                    }`}
                  >
                    {marker}
                  </span>
                )
              })}
            </div>
          </div>
        </div>
      </PixiTableStage>
    </GameWorkspace>
  )
}

export default BaccaratGame
