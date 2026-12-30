import { useMemo, useState } from 'react'
import { ArrowLeft, Heart, Search, SlidersHorizontal } from 'lucide-react'
import { Link } from 'react-router-dom'
import { catalog } from '../core/catalog'
import { walletStore } from '../core/walletStore'
import type { GameCatalogEntry } from '../core/types'

function OriginalsCard({ game }: { game: GameCatalogEntry }) {
  const favorite = walletStore((state) => state.favorites.includes(game.slug))
  const toggleFavorite = walletStore((state) => state.toggleFavorite)
  return <article className="group overflow-hidden rounded-2xl border border-white/10 bg-[#0d1421] transition duration-300 hover:-translate-y-1 hover:border-[#10b981]/60 hover:shadow-[0_18px_45px_rgba(16,185,129,.13)]">
    <Link to={game.route} className="block"><div className="relative aspect-[4/3] overflow-hidden"><img src={game.cover} alt={`${game.title} cover`} loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" /><div className="absolute inset-0 bg-gradient-to-t from-[#070b12] via-transparent to-transparent" /><span className="absolute left-3 top-3 rounded-full border border-[#10b981]/40 bg-[#070b12]/75 px-2 py-1 text-[10px] font-semibold tracking-[.15em] text-[#6ee7b7] uppercase">Original</span><button type="button" aria-label={`${favorite ? 'Remove' : 'Add'} ${game.title} favorite`} onClick={(event) => { event.preventDefault(); toggleFavorite(game.slug) }} className="absolute right-3 top-3 grid size-8 place-items-center rounded-full border border-white/15 bg-[#070b12]/75 text-white/70 hover:text-[#f5c451]"><Heart className={favorite ? 'size-4 fill-[#f5c451] text-[#f5c451]' : 'size-4'} /></button><div className="absolute inset-x-3 bottom-3"><h2 className="font-semibold text-white">{game.title}</h2><p className="mt-0.5 text-xs text-white/60">{game.subtitle}</p></div></div></Link>
    <div className="flex items-center justify-between px-3 py-3 text-xs"><span className="text-white/45">{game.engine} engine</span><span className="font-semibold text-[#f5c451]">{game.rtpPct.toFixed(1)}% RTP</span></div>
  </article>
}

export function OriginalsPage() {
  const [query, setQuery] = useState('')
  const [engine, setEngine] = useState('all')
  const games = useMemo(() => catalog.filter((game) => game.category === 'originals' && (engine === 'all' || game.engine === engine) && `${game.title} ${game.subtitle} ${game.aliases.join(' ')}`.toLowerCase().includes(query.trim().toLowerCase())), [engine, query])
  const engines = [...new Set(catalog.filter((game) => game.category === 'originals').map((game) => game.engine))]
  return <main className="min-h-screen bg-[#070b12] px-4 py-6 text-white sm:px-6 lg:px-10"><div className="mx-auto max-w-[1480px]">
    <header className="flex flex-wrap items-center justify-between gap-4"><div><Link to="/" className="mb-4 inline-flex items-center gap-2 text-sm text-white/55 hover:text-[#f5c451]"><ArrowLeft className="size-4" /> Back to lobby</Link><p className="text-[11px] font-semibold tracking-[.28em] text-[#10b981] uppercase">Studio collection</p><h1 className="mt-1 text-4xl font-semibold tracking-tight">Originals</h1><p className="mt-2 max-w-xl text-sm leading-6 text-white/55">Fast, focused experiments for understanding outcomes, variance, and fair randomness.</p></div><div className="rounded-2xl border border-[#f5c451]/25 bg-[#f5c451]/10 px-4 py-3 text-right"><p className="text-[10px] tracking-[.18em] text-[#f5c451] uppercase">{games.length} experiences</p><p className="mt-1 text-xs text-white/55">Virtual credits only</p></div></header>
    <div className="mt-8 flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0d1421]/80 p-3 sm:flex-row"><label className="flex flex-1 items-center gap-2 rounded-xl border border-white/10 bg-[#070b12] px-3 py-2.5"><Search className="size-4 text-white/40" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search originals" className="w-full bg-transparent text-sm text-white outline-none placeholder:text-white/35" /></label><div className="flex items-center gap-2 overflow-x-auto"><SlidersHorizontal className="size-4 shrink-0 text-[#f5c451]" />{['all', ...engines].map((item) => <button key={item} type="button" onClick={() => setEngine(item)} className={`shrink-0 rounded-lg px-3 py-2 text-xs font-semibold capitalize transition ${engine === item ? 'bg-[#10b981] text-[#04120d]' : 'bg-white/5 text-white/60 hover:text-white'}`}>{item}</button>)}</div></div>
    <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{games.map((game) => <OriginalsCard key={game.slug} game={game} />)}</div>{games.length === 0 && <div className="mt-12 rounded-2xl border border-dashed border-white/15 py-16 text-center text-sm text-white/50">No original matches that search.</div>}
    <footer className="mt-16 border-t border-white/10 py-8 text-center text-xs text-white/45">GamPo is a virtual-credit educational simulator. No real money, accounts, or payouts.</footer>
  </div></main>
}

export default OriginalsPage
