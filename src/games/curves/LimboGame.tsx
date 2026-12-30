import { useState } from 'react'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { OdometerDisplay } from '../../engines/curve'
import { formatMultiplier, formatPct } from '../../core/format'
import { nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

export function LimboGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const [target, setTarget] = useState(2)
  const [rolled, setRolled] = useState(1.01)
  const [rolling, setRolling] = useState(false)
  const [results, setResults] = useState<BetResult[]>([])

  function play(stake: number) {
    if (rolling || !placeStake(stake, 'limbo')) return
    setRolling(true)
    playSound('spin')
    const receipt = nextRoll('limbo')
    const generated = Number((1.01 + Math.pow(Math.max(0.0001, receipt.roll), 2.35) * 9998.99).toFixed(2))
    window.setTimeout(() => {
      setRolled(generated)
      setRolling(false)
      const won = generated >= target
      const chance = Math.max(0.01, Math.min(99, (1 / target) * 97))
      const multiplier = Number((100 / chance).toFixed(4))
      const payout = won ? Number((stake * multiplier).toFixed(2)) : 0
      if (won) { creditReturn(payout, 'limbo', { target, chance, roll: receipt.roll }); playSound('win') } else playSound('lose')
      const result: BetResult = { id: `limbo-${Date.now()}`, game: 'limbo', stake, payout, net: payout - stake, multiplier: won ? multiplier : 0, won, nonce: receipt.nonce, roll: receipt.roll, fairness: receipt, createdAt: Date.now(), meta: { target, generated, chance } }
      setResults((current) => [result, ...current].slice(0, 10))
    }, 260)
  }

  const winChance = Math.max(0.01, Math.min(99, (1 / target) * 97))
  return <GameWorkspace game="limbo" onPlay={play} results={results} betDockChildren={<div className="rounded-xl border border-emerald-400/20 bg-emerald-400/5 p-3 text-xs text-slate-300">Targets from <strong className="text-white">1.01x</strong> to <strong className="text-white">10,000x</strong>. Higher targets show a slimmer practice win zone.</div>}>
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center justify-between"><div><p className="text-xs uppercase tracking-[.2em] text-slate-500">Instant multiplier lab</p><h2 className="mt-1 text-2xl font-black text-white">Set the target, read the roll</h2></div><span className="rounded-full border border-cyan-400/30 bg-cyan-400/10 px-3 py-1 text-xs text-cyan-200">{rolling ? 'Rolling' : 'Ready'}</span></div>
      <div className="rounded-3xl border border-cyan-400/20 bg-[radial-gradient(circle_at_center,rgba(34,211,238,.18),transparent_62%),#06111d] p-6"><OdometerDisplay value={rolled} target={target} min={1.01} max={10000} label="Target multiplier" onTargetChange={setTarget} /><div className="mt-6 grid gap-3 sm:grid-cols-3"><div className="rounded-2xl border border-white/10 bg-black/20 p-4"><p className="text-xs text-slate-500">Live win chance</p><p className="mt-1 text-2xl font-bold text-emerald-300">{formatPct(winChance)}</p></div><div className="rounded-2xl border border-white/10 bg-black/20 p-4"><p className="text-xs text-slate-500">Target</p><p className="mt-1 text-2xl font-bold text-white">{formatMultiplier(target)}</p></div><div className="rounded-2xl border border-white/10 bg-black/20 p-4"><p className="text-xs text-slate-500">Last draw</p><p className={`mt-1 text-2xl font-bold ${rolled >= target ? 'text-emerald-300' : 'text-rose-300'}`}>{formatMultiplier(rolled)}</p></div></div></div>
      <p className="text-center text-xs text-slate-500">Practice credits settle automatically after the odometer finishes.</p>
    </div>
  </GameWorkspace>
}
