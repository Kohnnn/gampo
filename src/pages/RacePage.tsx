import { useEffect, useMemo, useState } from 'react'
import { Flag, Medal, Timer, TrendingUp } from 'lucide-react'
import { nextInt, nextRange } from '../core/rng'
import { formatCredits } from '../core/format'
import { useWalletStore } from '../core/walletStore'

const names = ['Nova', 'Miko', 'Atlas', 'Rune', 'Sora', 'Kite', 'Echo', 'Lumen']
type RaceRow = { name: string; score: number; streak: number; isYou: boolean }

export default function RacePage() {
  const [seconds, setSeconds] = useState(14 * 60 + 32)
  const totalWagered = useWalletStore((state) => state.totalWagered)
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds((value) => value > 0 ? value - 1 : 14 * 60 + 32), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const rows = useMemo<RaceRow[]>(() => [...names.map((name, index) => ({
    name,
    score: Math.round(nextRange(`race:score:${index}`, 180, 980)),
    streak: nextInt(`race:streak:${index}`, 9) + 1,
    isYou: false,
  })), {
    name: 'You',
    score: Math.round(totalWagered),
    streak: Math.max(1, Math.min(9, Math.floor(totalWagered / 100) + 1)),
    isYou: true,
  }].sort((a, b) => b.score - a.score), [totalWagered])
  const yourRank = rows.findIndex((row) => row.isYou) + 1
  const tier = totalWagered >= 5000 ? 'Trailblazer' : totalWagered >= 2500 ? 'Climber' : totalWagered >= 1000 ? 'Contender' : 'Explorer'
  const minutes = Math.floor(seconds / 60).toString().padStart(2, '0')
  const remaining = (seconds % 60).toString().padStart(2, '0')

  return <main className="mx-auto w-full max-w-5xl space-y-8 px-4 py-8 text-slate-100 sm:px-6 lg:px-8">
    <header className="rounded-3xl border border-orange-400/20 bg-gradient-to-br from-orange-400/15 via-slate-900 to-slate-950 p-6 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-6"><div><p className="text-xs font-semibold uppercase tracking-[0.24em] text-orange-300">Weekly simulation</p><h1 className="mt-2 text-3xl font-semibold sm:text-4xl">Practice race</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">A deterministic leaderboard race gives every learner a clear, low-pressure target for the current session.</p></div><div className="rounded-2xl border border-orange-300/20 bg-slate-950/60 px-5 py-4 text-center"><Timer className="mx-auto text-orange-300" size={19} /><p className="mt-2 font-mono text-2xl font-semibold text-orange-100">{minutes}:{remaining}</p><p className="text-xs text-slate-500">until refresh</p></div></div>
    </header>
    <section className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900/70"><div className="flex items-center justify-between border-b border-white/10 px-5 py-4"><div className="flex items-center gap-2"><Flag size={18} className="text-orange-300" /><h2 className="font-semibold">Live standings</h2></div><span className="text-xs text-slate-500">{rows.length} participants</span></div><div className="divide-y divide-white/5">{rows.map((row, index) => <div key={row.name} className={`flex items-center gap-4 px-5 py-4 ${row.isYou ? 'bg-orange-400/10' : index === 0 ? 'bg-orange-400/5' : ''}`}><div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-800 text-sm font-semibold text-slate-300">{index < 3 ? <Medal size={17} className={index === 0 ? 'text-amber-300' : index === 1 ? 'text-slate-300' : 'text-orange-400'} /> : index + 1}</div><div className="min-w-0 flex-1"><p className="font-medium">{row.name}{row.isYou ? ' (you)' : ''}</p><div className="mt-1 h-1.5 max-w-md overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-gradient-to-r from-orange-400 to-amber-300" style={{ width: `${Math.min(100, (row.score / 1000) * 100)}%` }} /></div></div><div className="hidden items-center gap-2 text-xs text-slate-500 sm:flex"><TrendingUp size={14} />{row.streak} streak</div><p className="w-24 text-right font-semibold text-orange-200">{formatCredits(row.score)}</p></div>)}</div></section>
    <div className="grid gap-4 sm:grid-cols-3"><div className="rounded-2xl border border-white/10 bg-slate-900/60 p-5"><p className="text-xs text-slate-500">Your tier</p><p className="mt-2 text-xl font-semibold text-orange-200">{tier}</p><p className="mt-1 text-xs text-slate-500">Rank {yourRank}</p></div><div className="rounded-2xl border border-white/10 bg-slate-900/60 p-5"><p className="text-xs text-slate-500">Race format</p><p className="mt-2 text-xl font-semibold text-slate-200">Virtual GC</p></div><div className="rounded-2xl border border-white/10 bg-slate-900/60 p-5"><p className="text-xs text-slate-500">Refresh cadence</p><p className="mt-2 text-xl font-semibold text-slate-200">15 minutes</p></div></div>
  </main>
}
