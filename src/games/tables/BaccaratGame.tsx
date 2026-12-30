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
  return shuffle('baccarat:shoe', Array.from({ length: 8 }, () => suits.flatMap((suit) => ranks.map((rank) => ({ rank, suit, value: rank === 'A' ? 1 : ['10', 'J', 'Q', 'K'].includes(rank) ? 0 : Number(rank) })))).flat())
}
function handValue(cards: Card[]) { return cards.reduce((sum, card) => sum + card.value, 0) % 10 }
function bankerDraws(bankerTotal: number, playerThird: number | undefined) {
  if (playerThird === undefined) return bankerTotal <= 5
  if (bankerTotal <= 2) return true
  if (bankerTotal === 3) return playerThird !== 8
  if (bankerTotal === 4) return ![0, 1, 8, 9].includes(playerThird)
  if (bankerTotal === 5) return ![0, 1, 2, 3, 8, 9].includes(playerThird)
  if (bankerTotal === 6) return [6, 7].includes(playerThird)
  return false
}
function CardRow({ cards }: { cards: Card[] }) { return <div className="flex justify-center gap-2">{cards.map((card, index) => <PlayingCard key={`${card.rank}-${card.suit}-${index}`} rank={card.rank} suit={card.suit} dealDelay={index * 0.14} />)}</div> }

export function BaccaratGame() {
  const [shoe, setShoe] = useState<Card[]>(() => makeShoe())
  const [player, setPlayer] = useState<Card[]>([])
  const [banker, setBanker] = useState<Card[]>([])
  const [message, setMessage] = useState('Select a side and place a stake')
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
    if (!playerNatural && !bankerNatural && bankerDraws(handValue(nextBanker), playerThird)) nextBanker.push(cards.shift()!)
    setShoe(cards)
    setPlayer(nextPlayer)
    setBanker(nextBanker)
    setStake(amount)
    const playerTotal = handValue(nextPlayer)
    const bankerTotal = handValue(nextBanker)
    const outcome = playerTotal > bankerTotal ? 'Player' : playerTotal < bankerTotal ? 'Banker' : 'Tie'
    const pair = nextPlayer[0].rank === nextPlayer[1].rank ? 'Player Pair' : nextBanker[0].rank === nextBanker[1].rank ? 'Banker Pair' : ''
    const multiplier = selection === 'Tie' ? (outcome === 'Tie' ? 9 : 0) : selection.endsWith('Pair') ? (selection === pair ? 12 : 0) : selection === outcome ? (outcome === 'Banker' ? 1.95 : 2) : 0
    const payout = multiplier ? amount * multiplier : 0
    if (payout) creditReturn(payout, 'baccarat', { selection, outcome })
    const result: BetResult = { id: `bac-${Date.now()}`, game: 'baccarat', stake: amount, payout, net: payout - amount, multiplier, won: payout > 0, createdAt: Date.now(), meta: { outcome, player: playerTotal, banker: bankerTotal, pair, playerThird } }
    setResults((old) => [result, ...old].slice(0, 8))
    setMessage(`${outcome} wins · P ${playerTotal} / B ${bankerTotal}`)
    playSound(payout ? 'win' : 'lose')
  }

  const dock = <><div className="flex items-center gap-2 text-xs text-slate-400"><ChipStack value={25} count={Math.max(1, Math.ceil(stake / 25))} />Punto Banco table</div><div className="grid grid-cols-2 gap-1">{(['Player', 'Banker', 'Tie', 'Player Pair', 'Banker Pair'] as const).map((option) => <button type="button" key={option} onClick={() => setSelection(option)} className={`rounded-lg border px-2 py-2 text-[11px] ${selection === option ? 'border-gold-300 bg-gold-300/15 text-gold-100' : 'border-white/10 text-slate-400'}`}>{option}</button>)}</div></>
  return <GameWorkspace game="baccarat" onPlay={play} results={results} betDockChildren={dock}><PixiTableStage><div className="relative z-10 flex min-h-[460px] flex-col gap-6 p-6"><div className="flex items-center justify-between"><div><p className="text-xs uppercase tracking-[.28em] text-gold-200/70">Punto Banco</p><h2 className="text-xl font-semibold">Baccarat reveal</h2></div><span className="rounded-full bg-black/30 px-3 py-1 text-xs text-gold-100">{message}</span></div><div className="grid gap-4 md:grid-cols-2"><div className="rounded-2xl border border-emerald-300/20 bg-emerald-950/30 p-4"><div className="mb-3 flex justify-between text-sm"><span className="text-emerald-200">Player</span><strong>{player.length ? handValue(player) : '—'}</strong></div><CardRow cards={player}/></div><div className="rounded-2xl border border-gold-300/20 bg-gold-950/20 p-4"><div className="mb-3 flex justify-between text-sm"><span className="text-gold-200">Banker</span><strong>{banker.length ? handValue(banker) : '—'}</strong></div><CardRow cards={banker}/></div></div><div className="rounded-xl border border-white/10 bg-black/20 p-3"><div className="mb-2 flex items-center justify-between text-xs text-slate-400"><span>Bead Plate · Big Road</span><span>{results.length} coups</span></div><div className="grid grid-cols-12 gap-1">{Array.from({ length: 24 }, (_, index) => { const result = results[23 - index]; const marker = result?.meta?.outcome === 'Player' ? 'P' : result?.meta?.outcome === 'Banker' ? 'B' : result ? 'T' : '·'; return <span key={index} className={`flex h-6 items-center justify-center rounded border border-white/5 text-[10px] ${marker === 'P' ? 'bg-emerald-400/25 text-emerald-200' : marker === 'B' ? 'bg-rose-400/25 text-rose-200' : marker === 'T' ? 'bg-gold-300/25 text-gold-100' : 'bg-white/5 text-slate-600'}`}>{marker}</span> })}</div></div></div></PixiTableStage></GameWorkspace>
}
export default BaccaratGame
