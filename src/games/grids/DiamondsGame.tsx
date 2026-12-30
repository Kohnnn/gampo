import { useEffect, useMemo, useRef, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { GridTileBoard, PixiGridBackdrop, type GridTile, type PixiGridBackdropHandle } from '../../engines/grid'
import { nextInt } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

const gemImages = ['/assets/games/diamonds/gem-diamond.webp', '/assets/games/diamonds/gem-ruby.webp', '/assets/games/diamonds/gem-emerald.webp', '/assets/games/diamonds/gem-amethyst.webp', '/assets/games/diamonds/gem-topaz.webp', '/assets/games/diamonds/gem-sapphire.webp']
const tierMultipliers: Record<string, number> = { '5 of a Kind': 50, '4 of a Kind': 5, 'Full House': 4, '3 of a Kind': 3, '2 Pair': 2, '1 Pair': 0.1, 'No Match': 0 }

function evaluateHand(hand: number[]) {
  const counts = Object.values(hand.reduce<Record<string, number>>((accumulator, value) => ({ ...accumulator, [value]: (accumulator[value] ?? 0) + 1 }), {})).sort((a, b) => b - a)
  if (counts[0] === 5) return '5 of a Kind'
  if (counts[0] === 4) return '4 of a Kind'
  if (counts[0] === 3 && counts[1] === 2) return 'Full House'
  if (counts[0] === 3) return '3 of a Kind'
  if (counts[0] === 2 && counts[1] === 2) return '2 Pair'
  if (counts[0] === 2) return '1 Pair'
  return 'No Match'
}

export function DiamondsGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const [hand, setHand] = useState<number[]>([])
  const [roundStake, setRoundStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [lastTier, setLastTier] = useState('Draw five faceted gems')
  const backdropRef = useRef<PixiGridBackdropHandle>(null)
  const tier = hand.length === 5 ? evaluateHand(hand) : 'No Match'
  const multiplier = tierMultipliers[tier] ?? 0
  const cells = useMemo<GridTile[]>(() => hand.map((value, index) => ({ id: index, kind: 'gem', label: String(value), value, image: gemImages[(value + index) % gemImages.length], revealed: true, accent: index % 2 ? '#6ee7f9' : '#36e5a0' })), [hand])

  useEffect(() => {
    if (hand.length !== 5) return
    hand.forEach((_, index) => backdropRef.current?.triggerBurst((index + 0.5) / 5, 0.48, index % 2 ? '#6ee7f9' : '#36e5a0', 'gem'))
  }, [hand])

  const drawHand = (stake: number) => {
    if (!placeStake(stake, 'diamonds')) return
    const nextHand = Array.from({ length: 5 }, (_, index) => nextInt(`diamonds:gem:${index}`, 9) + 1)
    const nextTier = evaluateHand(nextHand)
    const nextMultiplier = tierMultipliers[nextTier] ?? 0
    const payout = round2(stake * nextMultiplier)
    if (payout > 0) creditReturn(payout, 'diamonds', { tier: nextTier, multiplier: nextMultiplier })
    setHand(nextHand)
    setRoundStake(stake)
    setLastTier(nextTier)
    const result: BetResult = { id: `diamonds-${Date.now()}-${results.length}`, game: 'diamonds', stake, payout, net: round2(payout - stake), multiplier: nextMultiplier, won: payout > 0, createdAt: Date.now(), meta: { tier: nextTier } }
    setResults((current) => [result, ...current].slice(0, 8))
    playSound(nextMultiplier >= 5 ? 'bigwin' : payout > 0 ? 'win' : 'lose')
  }

  return <GameWorkspace game="diamonds" onPlay={drawHand} results={results} betDockChildren={<div className="space-y-2"><p className="text-xs text-slate-400">Five-gem hand draw</p><div className="grid grid-cols-2 gap-1 text-[10px] text-slate-400"><span>5 of a Kind</span><strong className="text-gold-200">50×</strong><span>4 of a Kind</span><strong className="text-gold-200">5×</strong><span>Full House</span><strong className="text-gold-200">4×</strong><span>3 of a Kind</span><strong className="text-gold-200">3×</strong><span>2 Pair</span><strong className="text-gold-200">2×</strong><span>1 Pair</span><strong className="text-gold-200">0.1×</strong></div></div>}>
    <div className="relative mx-auto w-full max-w-3xl space-y-4 overflow-hidden rounded-2xl border border-cyan-300/20 bg-obsidian-950/70 p-4">
      <PixiGridBackdrop ref={backdropRef} className="pointer-events-none opacity-90" intensity={1.45} />
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs uppercase tracking-[.18em] text-cyan-200/70">Faceted gem draw</p><h2 className="mt-1 text-xl font-black text-white">{lastTier}</h2></div><span className="rounded-full border border-gold-300/40 bg-gold-300/10 px-3 py-2 text-sm font-bold text-gold-100">{formatMultiplier(multiplier)}</span></div>
      <div className="relative z-10"><GridTileBoard rows={1} columns={5} cells={cells.length ? cells : Array.from({ length: 5 }, (_, index): GridTile => ({ id: index, kind: 'hidden', label: '?' }))} game="diamonds" cashOutLabel="" onTileClick={() => undefined} perspective={.08} /></div>
      <div className="relative z-10 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-center text-sm text-slate-300">{hand.length === 5 ? `${tier} · ${formatCredits(round2(roundStake * multiplier))} return` : 'Place a practice-credit round to reveal five sparkling gems.'}</div>
      <div className="relative z-10 grid grid-cols-2 gap-2 text-xs text-slate-400 sm:grid-cols-3">{Object.entries(tierMultipliers).filter(([name]) => name !== 'No Match').map(([name, value]) => <div key={name} className="rounded-lg border border-white/10 bg-black/20 px-2 py-2"><span>{name}</span><strong className="float-right text-gold-200">{value}×</strong></div>)}</div>
    </div>
  </GameWorkspace>
}
