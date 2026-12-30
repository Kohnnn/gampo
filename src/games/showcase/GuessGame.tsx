import { useMemo, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult, GameSlug } from '../../core/types'

const game: GameSlug = 'guess'

export function GuessGame() {
  const [range, setRange] = useState(100)
  const [guess, setGuess] = useState(50)
  const [target, setTarget] = useState<number | null>(null)
  const [hint, setHint] = useState('Set a range and choose a number')
  const [results, setResults] = useState<BetResult[]>([])
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const probability = 1 / range
  const multiplier = useMemo(() => Math.max(1.05, Math.min(80, 0.96 / probability)), [probability])
  const onPlay = (stake: number) => {
    if (!placeStake(stake, game)) return
    const hidden = nextInt(`guess:${range}:target`, range) + 1
    const won = hidden === guess
    const payout = won ? stake * multiplier : 0
    if (payout > 0) creditReturn(payout, game, { range, guess })
    setTarget(hidden)
    setHint(won ? `Exact hit · ${hidden}` : hidden > guess ? `Hot-cold oracle says higher · ${hidden}` : `Hot-cold oracle says lower · ${hidden}`)
    playSound(won ? 'win' : 'lose')
    const result: BetResult = { id: `guess-${Date.now()}`, game, stake, payout, net: payout - stake, multiplier: won ? multiplier : 0, won, createdAt: Date.now(), meta: { range, guess, hidden } }
    setResults((items) => [result, ...items].slice(0, 8))
  }
  const changeRange = (value: number) => { const safe = Math.min(100, Math.max(10, Math.floor(value))); setRange(safe); setGuess((current) => Math.min(safe, Math.max(1, current))); setTarget(null); setHint('Choose a number in the new range') }
  return <GameWorkspace game={game} onPlay={onPlay} results={results}>
    <div className="space-y-4">
      <div className="rounded-2xl border border-gold-300/20 bg-gradient-to-br from-gold-400/10 to-transparent p-5"><div className="flex items-end justify-between"><div><p className="text-xs uppercase tracking-[.25em] text-slate-500">Hidden number</p><p className="mt-2 text-4xl font-black text-white">{target === null ? '??' : target}</p></div><div className="text-right"><p className="text-xs text-slate-500">Exact probability</p><p className="text-lg font-bold text-emerald-300">{(probability * 100).toFixed(2)}%</p></div></div><p className="mt-3 text-sm text-slate-300">{hint}</p></div>
      <div className="grid gap-4 rounded-2xl border border-white/10 bg-black/20 p-4 md:grid-cols-2"><label className="text-sm text-slate-300">Range 1–{range}<input type="range" min="10" max="100" step="1" value={range} onChange={(event) => changeRange(Number(event.target.value))} className="mt-3 w-full accent-emerald-400"/><span className="mt-2 block text-xs text-slate-500">Move the slider to change the search space</span></label><label className="text-sm text-slate-300">Your guess <input type="number" min="1" max={range} value={guess} onChange={(event) => setGuess(Math.min(range, Math.max(1, Number(event.target.value) || 1)))} className="mt-2 w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-3 text-xl font-bold text-white"/><span className="mt-2 block text-xs text-slate-500">Selected number {guess}</span></label></div>
      <div className="rounded-2xl border border-white/10 bg-black/20 p-4"><div className="flex items-center justify-between"><span className="text-sm text-slate-400">Payout slider</span><span className="text-xl font-black text-gold-300">{multiplier.toFixed(2)}x</span></div><input aria-label="Payout multiplier" type="range" min="1" max="80" step="0.1" value={multiplier} readOnly className="mt-4 w-full accent-gold-300"/><p className="mt-2 text-xs text-slate-500">A narrower range raises the displayed multiplier.</p></div>
    </div>
  </GameWorkspace>
}
