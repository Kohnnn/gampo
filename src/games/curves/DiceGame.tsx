import { useMemo, useState } from 'react'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { OdometerDisplay } from '../../engines/curve'
import { formatMultiplier, formatPct, round2 } from '../../core/format'
import { diceMultiplier, diceWinChance, evaluateDice } from '../../core/gameMath'
import { nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

export function DiceGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const [threshold, setThreshold] = useState(50)
  const [direction, setDirection] = useState<'over' | 'under'>('over')
  const [roll, setRoll] = useState(50)
  const [results, setResults] = useState<BetResult[]>([])
  const chance = diceWinChance(threshold, direction)
  const multiplier = diceMultiplier(threshold, direction)
  const trackStyle = useMemo(() => ({ background: direction === 'over' ? `linear-gradient(90deg,rgba(244,63,94,.8) 0 ${threshold}%,rgba(16,185,129,.95) ${threshold}% 100%)` : `linear-gradient(90deg,rgba(16,185,129,.95) 0 ${threshold}%,rgba(244,63,94,.8) ${threshold}% 100%)` }), [direction, threshold])

  function play(stake: number) {
    if (!placeStake(stake, 'dice')) return
    const receipt = nextRoll('dice')
    const evaluated = evaluateDice(receipt.roll, threshold, direction)
    const generated = evaluated.generated
    setRoll(generated)
    const won = evaluated.won
    const payout = won ? round2(stake * evaluated.multiplier) : 0
    if (won) { creditReturn(payout, 'dice', { direction, threshold, roll: generated }); playSound('win') } else playSound('lose')
    const result: BetResult = { id: `dice-${Date.now()}`, game: 'dice', stake, payout, net: round2(payout - stake), multiplier: won ? evaluated.multiplier : 0, won, nonce: receipt.nonce, roll: receipt.roll, fairness: receipt, createdAt: Date.now(), meta: { direction, threshold, generated, chance: evaluated.chance } }
    setResults((current) => [result, ...current].slice(0, 10))
  }

  return <GameWorkspace game="dice" onPlay={play} results={results} betDockChildren={<div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => setDirection('over')} className={`rounded-xl border px-3 py-2 text-xs ${direction === 'over' ? 'border-emerald-300 bg-emerald-400/15 text-emerald-200' : 'border-white/10 text-slate-500'}`}>Roll Over</button><button type="button" onClick={() => setDirection('under')} className={`rounded-xl border px-3 py-2 text-xs ${direction === 'under' ? 'border-emerald-300 bg-emerald-400/15 text-emerald-200' : 'border-white/10 text-slate-500'}`}>Roll Under</button></div>}>
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center justify-between"><div><p className="text-xs uppercase tracking-[.2em] text-slate-500">Threshold roll</p><h2 className="mt-1 text-2xl font-black text-white">{direction === 'over' ? 'Roll over' : 'Roll under'} {threshold.toFixed(2)}</h2></div><span className="rounded-full border border-amber-300/30 bg-amber-300/10 px-3 py-1 text-xs text-amber-200">{formatPct(chance)} chance</span></div>
      <div className="rounded-3xl border border-white/10 bg-black/20 p-6"><OdometerDisplay value={roll} target={threshold} min={0} max={100} label="Dice roll" /><div className="mt-6"><div className="relative h-5 rounded-full p-[2px] shadow-[0_0_24px_rgba(34,211,238,.28)]" style={trackStyle}><input aria-label="Dice threshold" type="range" min={4} max={96} step={0.01} value={threshold} onChange={(event) => setThreshold(Number(event.target.value))} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" /><div className="pointer-events-none absolute top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-obsidian-950 shadow-[0_0_22px_rgba(251,191,36,.9)]" style={{ left: `${threshold}%` }} /></div><div className="mt-3 flex justify-between text-[10px] uppercase tracking-[.16em] text-slate-500"><span>0.00</span><span className="text-amber-200">{threshold.toFixed(2)} threshold</span><span>100.00</span></div></div><div className="mt-6 grid gap-3 sm:grid-cols-3"><div className="rounded-2xl border border-white/10 bg-obsidian-900/70 p-4"><p className="text-xs text-slate-500">Chance</p><p className="mt-1 text-2xl font-bold text-emerald-300">{formatPct(chance)}</p></div><div className="rounded-2xl border border-white/10 bg-obsidian-900/70 p-4"><p className="text-xs text-slate-500">Practice return</p><p className="mt-1 text-2xl font-bold text-white">{formatMultiplier(multiplier)}</p></div><div className="rounded-2xl border border-white/10 bg-obsidian-900/70 p-4"><p className="text-xs text-slate-500">Last marker</p><p className={`mt-1 text-2xl font-bold ${direction === 'over' ? (roll > threshold ? 'text-emerald-300' : 'text-rose-300') : (roll < threshold ? 'text-emerald-300' : 'text-rose-300')}`}>{roll.toFixed(2)}</p></div></div></div>
    </div>
  </GameWorkspace>
}
