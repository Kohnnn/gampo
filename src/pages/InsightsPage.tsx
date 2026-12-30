import { useMemo } from 'react'
import { Activity, BarChart3, Flame, TrendingDown, TrendingUp } from 'lucide-react'
import { formatCredits, formatPct, round2 } from '../core/format'
import { catalogBySlug } from '../core/catalog'
import { useWalletStore } from '../core/walletStore'
import type { GameSlug } from '../core/types'

const panel = 'rounded-2xl border border-white/10 bg-slate-950/70 p-5 shadow-[0_20px_60px_rgba(2,6,23,.25)]'

export default function InsightsPage() {
  const history = useWalletStore((state) => state.history)
  const balance = useWalletStore((state) => state.balance)
  const stats = useMemo(() => {
    const byGame = new Map<string, { stake: number; returned: number; rounds: number; wins: number }>()
    let staked = 0
    let returned = 0
    let wins = 0
    let biggest = 0
    for (const entry of history) {
      if (entry.kind === 'stake') staked += Math.abs(entry.amount)
      if (entry.kind === 'return') returned += entry.amount
      if (entry.kind === 'return' && entry.amount > 0) wins += 1
      const game = entry.game ?? 'practice'
      const item = byGame.get(game) ?? { stake: 0, returned: 0, rounds: 0, wins: 0 }
      if (entry.kind === 'stake') { item.stake += Math.abs(entry.amount); item.rounds += 1 }
      if (entry.kind === 'return') { item.returned += entry.amount; if (entry.amount > 0) item.wins += 1 }
      const multiplier = Number(entry.meta?.multiplier)
      if (Number.isFinite(multiplier)) biggest = Math.max(biggest, multiplier)
      byGame.set(game, item)
    }
    const curve = history.filter((entry) => Number.isFinite(entry.balanceAfter)).map((entry) => entry.balanceAfter)
    return { byGame, staked, returned, wins, biggest, curve, net: returned - staked }
  }, [history])
  const max = Math.max(...stats.curve, 1)
  const min = Math.min(...stats.curve, 0)
  const points = stats.curve.length > 1
    ? stats.curve.map((value, index) => `${(index / (stats.curve.length - 1)) * 100},${100 - ((value - min) / Math.max(max - min, 1)) * 86 - 7}`).join(' ')
    : '0,90 100,90'

  return <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 text-slate-100 sm:px-6">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-xs font-semibold uppercase tracking-[.24em] text-cyan-300">P&amp;L Observatory</p><h1 className="mt-2 text-3xl font-semibold tracking-tight">See the shape of every session</h1><p className="mt-2 max-w-2xl text-sm text-slate-400">A calm review of practice-credit flow, game patterns, and balance momentum.</p></div>
      <div className="rounded-xl border border-cyan-400/20 bg-cyan-400/10 px-4 py-3 text-right"><div className="text-xs text-cyan-200">Current balance</div><div className="text-xl font-semibold">{formatCredits(balance)}</div></div>
    </header>
    <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {[
        { label: 'Net movement', value: formatCredits(stats.net), Icon: stats.net >= 0 ? TrendingUp : TrendingDown },
        { label: 'Rounds recorded', value: String(history.filter((entry) => entry.kind === 'stake').length), Icon: Activity },
        { label: 'Return ratio', value: stats.staked ? formatPct((stats.returned / stats.staked) * 100) : '—', Icon: BarChart3 },
        { label: 'Biggest multiplier', value: stats.biggest ? `${round2(stats.biggest).toFixed(2)}x` : '—', Icon: Flame },
      ].map(({ label, value, Icon }) => <div className={panel} key={label}><Icon className="mb-4 h-5 w-5 text-cyan-300" /><div className="text-xs uppercase tracking-wider text-slate-500">{label}</div><div className="mt-1 text-2xl font-semibold">{value}</div></div>)}
    </section>
    <section className={panel}>
      <div className="mb-4 flex items-center justify-between"><div><h2 className="text-lg font-semibold">Equity curve</h2><p className="text-sm text-slate-400">Balance after each ledger event</p></div><span className="text-xs text-slate-500">{stats.curve.length} points</span></div>
      <div className="h-56 overflow-hidden rounded-xl border border-white/5 bg-slate-900/80 p-2"><svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full"><defs><linearGradient id="equity" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#22d3ee" stopOpacity=".38"/><stop offset="1" stopColor="#22d3ee" stopOpacity="0"/></linearGradient></defs><polyline fill="none" stroke="#67e8f9" strokeWidth="1.5" points={points}/><polygon fill="url(#equity)" points={`0,100 ${points} 100,100`}/></svg></div>
    </section>
    <section className={panel}><div className="mb-4 flex items-center gap-2"><BarChart3 className="h-5 w-5 text-cyan-300"/><h2 className="text-lg font-semibold">Per-game summary</h2></div><div className="divide-y divide-white/5">{Array.from(stats.byGame.entries()).sort((a, b) => b[1].stake - a[1].stake).map(([slug, item]) => { const title = slug === 'practice' ? 'Practice credits' : catalogBySlug[slug as GameSlug]?.title ?? slug; const net = item.returned - item.stake; return <div className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-4 py-3" key={slug}><div><div className="font-medium">{title}</div><div className="text-xs text-slate-500">{item.rounds} rounds · {formatCredits(item.stake)} staked</div></div><div className="text-right text-xs text-slate-400">Win rate<br/><span className="text-sm text-slate-200">{item.rounds ? formatPct((item.wins / item.rounds) * 100) : '—'}</span></div><div className="text-right text-xs text-slate-400">Return ratio<br/><span className="text-sm text-slate-200">{item.stake ? formatPct((item.returned / item.stake) * 100) : '—'}</span></div><div className={`text-right text-sm font-semibold ${net >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{formatCredits(net)}</div></div> })}{stats.byGame.size === 0 && <div className="py-8 text-center text-sm text-slate-500">Your first practice round will appear here.</div>}</div></section>
  </main>
}
