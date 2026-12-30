import { motion } from 'framer-motion'
import { Crown, Gauge, Sparkles } from 'lucide-react'
import { formatCredits, formatPct } from '../core/format'
import { useWalletStore } from '../core/walletStore'
import type { VipRank } from '../core/types'

const ranks: { rank: VipRank; xp: number; rakeback: number; faucet: number; perk: string }[] = [
  { rank: 'bronze', xp: 0, rakeback: 0.5, faucet: 50, perk: 'Core probability lessons' },
  { rank: 'silver', xp: 500, rakeback: 0.75, faucet: 75, perk: 'Extended session insights' },
  { rank: 'gold', xp: 1500, rakeback: 1, faucet: 100, perk: 'Advanced strategy templates' },
  { rank: 'platinum', xp: 3500, rakeback: 1.25, faucet: 140, perk: 'Priority experiment presets' },
  { rank: 'diamond', xp: 7000, rakeback: 1.5, faucet: 200, perk: 'Expanded analytics snapshots' },
  { rank: 'obsidian', xp: 12000, rakeback: 2, faucet: 300, perk: 'Full observatory toolkit' },
]

const label = (rank: VipRank) => rank[0].toUpperCase() + rank.slice(1)

export default function VipPage() {
  const xp = useWalletStore((state) => state.xp)
  const currentIndex = Math.max(0, ranks.findIndex((entry, index) => xp < (ranks[index + 1]?.xp ?? Number.POSITIVE_INFINITY)) )
  const current = ranks[currentIndex]
  const next = ranks[currentIndex + 1]
  const progress = next ? Math.min(100, ((xp - current.xp) / (next.xp - current.xp)) * 100) : 100
  return <main className="mx-auto w-full max-w-6xl space-y-8 px-4 py-8 text-slate-100 sm:px-6 lg:px-8">
    <header className="overflow-hidden rounded-3xl border border-fuchsia-400/20 bg-gradient-to-br from-fuchsia-400/15 via-slate-900 to-slate-950 p-6 sm:p-8"><div className="flex flex-wrap items-center justify-between gap-6"><div><p className="text-xs font-semibold uppercase tracking-[0.24em] text-fuchsia-300">Progression ladder</p><h1 className="mt-2 text-3xl font-semibold sm:text-4xl">VIP study ranks</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">Earn XP by reviewing practice outcomes and unlock increasingly useful simulator perks.</p></div><div className="rounded-2xl border border-fuchsia-300/20 bg-slate-950/60 px-5 py-4"><p className="text-xs text-slate-400">Current rank</p><p className="mt-1 text-2xl font-semibold text-fuchsia-200">{label(current.rank)}</p><p className="text-sm text-slate-400">{xp.toLocaleString()} XP</p></div></div><div className="mt-8"><div className="mb-2 flex justify-between text-xs text-slate-400"><span>{current.xp.toLocaleString()} XP</span><span>{next ? `${next.xp.toLocaleString()} XP to ${label(next.rank)}` : 'Max rank reached'}</span></div><div className="h-3 overflow-hidden rounded-full bg-slate-800"><motion.div initial={{ width: 0 }} animate={{ width: `${progress}%` }} className="h-full rounded-full bg-gradient-to-r from-fuchsia-300 to-violet-400" /></div></div></header>
    <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{ranks.map((entry, index) => <article key={entry.rank} className={`rounded-2xl border p-5 ${index === currentIndex ? 'border-fuchsia-300/60 bg-fuchsia-400/10' : 'border-white/10 bg-slate-900/70'}`}><div className="flex items-center justify-between"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/5 text-fuchsia-200"><Crown size={19} /></div><h2 className="font-semibold">{label(entry.rank)}</h2></div>{index <= currentIndex && <span className="text-xs text-emerald-300">Unlocked</span>}</div><p className="mt-4 text-sm text-slate-400">{entry.perk}</p><div className="mt-5 grid grid-cols-2 gap-3 text-sm"><div className="rounded-xl bg-slate-950/50 p-3"><p className="text-xs text-slate-500">Virtual rakeback</p><p className="mt-1 font-medium text-fuchsia-200">{formatPct(entry.rakeback)}</p></div><div className="rounded-xl bg-slate-950/50 p-3"><p className="text-xs text-slate-500">Faucet refill</p><p className="mt-1 font-medium text-amber-200">{formatCredits(entry.faucet)}</p></div></div></article>)}</section>
    <div className="grid gap-4 md:grid-cols-2"><div className="rounded-2xl border border-white/10 bg-slate-900/60 p-5"><Gauge className="text-fuchsia-300" size={20} /><h2 className="mt-4 font-semibold">How XP works</h2><p className="mt-2 text-sm leading-6 text-slate-400">Practice stakes award a small amount of XP. Use the ladder to compare learning milestones without changing your virtual balance.</p></div><div className="rounded-2xl border border-white/10 bg-slate-900/60 p-5"><Sparkles className="text-amber-300" size={20} /><h2 className="mt-4 font-semibold">Keep experimenting</h2><p className="mt-2 text-sm leading-6 text-slate-400">Try a new game, inspect the expected value, and return to the observatory to see how your approach changes.</p></div></div>
  </main>
}
