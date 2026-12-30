import { useMemo, useState } from 'react'
import { BarChart3, Play, RotateCcw } from 'lucide-react'
import { nextRoll } from '../core/rng'
import { formatCredits, formatPct } from '../core/format'

type Strategy = 'Flat' | 'Martingale' | 'Paroli' | "D'Alembert" | 'Kelly'
const strategies: Strategy[] = ['Flat', 'Martingale', 'Paroli', "D'Alembert", 'Kelly']
type SimulationResult = { points: number[]; balance: number; busts: number; maxDrawdown: number; bustProbability: number }
const simulationCache = new Map<string, SimulationResult>()

function runSimulation(strategy: Strategy, rounds: number, startingBalance: number, baseStake: number): SimulationResult {
  const cacheKey = `${strategy}:${rounds}:${startingBalance}:${baseStake}`
  const cached = simulationCache.get(cacheKey)
  if (cached) return cached
  let balance = startingBalance
  let stake = baseStake
  let streak = 0
  let peak = balance
  let busts = 0
  const points = [balance]
  for (let index = 0; index < rounds; index++) {
    const roll = nextRoll(`sandbox:${strategy}:${rounds}:${index}`).roll
    const win = roll >= 0.5
    const risk = Math.min(stake, balance)
    if (risk <= 0) { busts += 1; points.push(0); continue }
    balance += win ? risk * 0.96 : -risk
    if (win) {
      streak += 1
      if (strategy === 'Martingale' || strategy === "D'Alembert") stake = baseStake
      else if (strategy === 'Paroli') stake = Math.min(baseStake * (2 ** Math.min(streak, 3)), Math.max(baseStake, balance * 0.25))
      else if (strategy === 'Kelly') stake = Math.max(baseStake, balance * 0.04)
    } else {
      streak = 0
      if (strategy === 'Martingale') stake = Math.min(baseStake * 2 ** Math.min(index % 5, 4), Math.max(baseStake, balance * 0.5))
      else if (strategy === "D'Alembert") stake = Math.min(stake + baseStake, Math.max(baseStake, balance * 0.25))
      else stake = baseStake
    }
    peak = Math.max(peak, balance)
    if (balance <= 0) busts += 1
    points.push(Math.max(0, balance))
  }
  const maxDrawdown = points.reduce((worst, point) => Math.max(worst, peak - point), 0)
  const result = { points, balance, busts, maxDrawdown, bustProbability: busts / Math.max(1, rounds) }
  simulationCache.set(cacheKey, result)
  return result
}

export default function SandboxPage() {
  const [strategy, setStrategy] = useState<Strategy>('Flat')
  const [rounds, setRounds] = useState(500)
  const [baseStake, setBaseStake] = useState(10)
  const [runId, setRunId] = useState(0)
  const result = useMemo(() => runSimulation(strategy, rounds, 1000, baseStake), [strategy, rounds, baseStake, runId])
  const max = Math.max(...result.points, 1)
  const path = result.points.map((point, index) => `${(index / Math.max(1, result.points.length - 1)) * 100},${100 - (point / max) * 92}`).join(' ')
  return <main className="mx-auto w-full max-w-6xl space-y-8 px-4 py-8 text-slate-100 sm:px-6 lg:px-8"><header className="rounded-3xl border border-emerald-400/20 bg-gradient-to-br from-emerald-400/15 via-slate-900 to-slate-950 p-6 sm:p-8"><p className="text-xs font-semibold uppercase tracking-[0.24em] text-emerald-300">Deterministic lab</p><h1 className="mt-2 text-3xl font-semibold sm:text-4xl">Strategy sandbox</h1><p className="mt-3 max-w-3xl text-sm leading-6 text-slate-300">Compare sizing rules over 100 to 5,000 deterministic rounds. Re-running the same setup produces the same curve.</p></header><section className="grid gap-6 lg:grid-cols-[280px_1fr]"><aside className="space-y-5 rounded-2xl border border-white/10 bg-slate-900/70 p-5"><div><label className="text-xs uppercase tracking-[0.16em] text-slate-500" htmlFor="strategy">Strategy</label><select id="strategy" value={strategy} onChange={(event) => setStrategy(event.target.value as Strategy)} className="mt-2 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-slate-200">{strategies.map((item) => <option key={item}>{item}</option>)}</select></div><div><label className="text-xs uppercase tracking-[0.16em] text-slate-500" htmlFor="rounds">Rounds</label><input id="rounds" type="range" min="100" max="5000" step="100" value={rounds} onChange={(event) => setRounds(Number(event.target.value))} className="mt-3 w-full accent-emerald-300" /><p className="mt-1 text-sm text-slate-300">{rounds.toLocaleString()} rounds</p></div><div><label className="text-xs uppercase tracking-[0.16em] text-slate-500" htmlFor="stake">Base stake</label><input id="stake" type="number" min="1" max="100" value={baseStake} onChange={(event) => setBaseStake(Math.max(1, Number(event.target.value) || 1))} className="mt-2 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-slate-200" /></div><div className="flex gap-2"><button type="button" onClick={() => setRunId((value) => value + 1)} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-300 px-3 py-2.5 text-sm font-semibold text-slate-950"><Play size={16} />Run</button><button type="button" onClick={() => { setStrategy('Flat'); setRounds(500); setBaseStake(10); setRunId((value) => value + 1) }} className="rounded-xl border border-white/10 px-3 text-slate-300 hover:bg-white/5" aria-label="Reset controls"><RotateCcw size={16} /></button></div></aside><div className="space-y-5"><article className="rounded-2xl border border-white/10 bg-slate-900/70 p-5"><div className="mb-4 flex items-center gap-2"><BarChart3 size={18} className="text-emerald-300" /><h2 className="font-semibold">Equity curve</h2></div><svg viewBox="0 0 100 100" className="h-64 w-full overflow-visible rounded-xl bg-slate-950/70" role="img" aria-label="Deterministic equity curve"><polyline points={path} fill="none" stroke="#6ee7b7" strokeWidth="1.4" vectorEffect="non-scaling-stroke" /></svg></article><div className="grid gap-3 sm:grid-cols-4"><div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs text-slate-500">Ending balance</p><p className="mt-1 text-xl font-semibold text-emerald-300">{formatCredits(result.balance)}</p></div><div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs text-slate-500">Bust probability</p><p className="mt-1 text-xl font-semibold text-amber-200">{formatPct(result.bustProbability * 100)}</p></div><div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs text-slate-500">Max drawdown</p><p className="mt-1 text-xl font-semibold text-rose-200">{formatCredits(result.maxDrawdown)}</p></div><div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs text-slate-500">Seed mode</p><p className="mt-1 text-xl font-semibold text-slate-200">Fixed</p></div></div></div></section></main>
}
