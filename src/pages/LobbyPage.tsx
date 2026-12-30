import { Link } from 'react-router-dom'
import { ArrowRight, BookOpen, Heart, Play, Sparkles } from 'lucide-react'
import { catalog } from '../core/catalog'
import { formatCredits } from '../core/format'
import { walletStore } from '../core/walletStore'
import type { GameCatalogEntry, GameCategory } from '../core/types'

const categoryLabels: Record<GameCategory, string> = {
  originals: 'Originals',
  slots: 'Slots',
  tables: 'Tables',
  arcade: 'Arcade',
}

function GameCard({ game, eager = false }: { game: GameCatalogEntry; eager?: boolean }) {
  const favorites = walletStore((state) => state.favorites)
  const toggleFavorite = walletStore((state) => state.toggleFavorite)
  const favorite = favorites.includes(game.slug)

  return (
    <article className="group relative overflow-hidden rounded-2xl border border-white/10 bg-[#0d1421] shadow-[0_16px_40px_rgba(0,0,0,.22)] transition duration-300 hover:-translate-y-1 hover:border-[#f5c451]/50 hover:shadow-[0_20px_50px_rgba(16,185,129,.14)]">
      <Link to={game.route} className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-[#10b981]">
        <div className="relative aspect-[4/3] overflow-hidden bg-[#131d2f]">
          <img src={game.cover} alt={`${game.title} studio cover`} loading={eager ? 'eager' : 'lazy'} className="h-full w-full object-cover transition duration-500 group-hover:scale-105" />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#070b12] via-transparent to-white/5 opacity-80" />
          <div className="absolute inset-x-3 top-3 flex items-center justify-between">
            <span className="rounded-full border border-white/15 bg-[#070b12]/75 px-2.5 py-1 text-[10px] font-semibold tracking-[.14em] text-[#f5c451] uppercase backdrop-blur">{categoryLabels[game.category]}</span>
            <button type="button" aria-label={`${favorite ? 'Remove' : 'Add'} ${game.title} favorite`} onClick={(event) => { event.preventDefault(); toggleFavorite(game.slug) }} className="grid size-8 place-items-center rounded-full border border-white/15 bg-[#070b12]/75 text-white/80 backdrop-blur transition hover:text-[#f5c451]">
              <Heart className={favorite ? 'size-4 fill-[#f5c451] text-[#f5c451]' : 'size-4'} />
            </button>
          </div>
          <div className="absolute inset-x-3 bottom-3 flex items-end justify-between gap-2">
            <div><h3 className="font-semibold text-white">{game.title}</h3><p className="text-xs text-white/65">{game.subtitle}</p></div>
            <span className="rounded-full border border-[#10b981]/40 bg-[#10b981]/15 px-2 py-1 text-[11px] font-semibold text-[#6ee7b7]">{game.rtpPct.toFixed(1)}% RTP</span>
          </div>
        </div>
      </Link>
    </article>
  )
}

function Shelf({ title, eyebrow, games, href }: { title: string; eyebrow: string; games: GameCatalogEntry[]; href?: string }) {
  return (
    <section className="mt-12">
      <div className="mb-4 flex items-end justify-between gap-4">
        <div><p className="text-[11px] font-semibold tracking-[.28em] text-[#10b981] uppercase">{eyebrow}</p><h2 className="mt-1 text-2xl font-semibold text-white">{title}</h2></div>
        {href && <Link to={href} className="inline-flex items-center gap-1 text-sm font-medium text-[#f5c451] hover:text-white">View all <ArrowRight className="size-4" /></Link>}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{games.map((game, index) => <GameCard key={game.slug} game={game} eager={index < 4} />)}</div>
    </section>
  )
}

export function LobbyPage() {
  const balance = walletStore((state) => state.balance)
  const claimPracticeCredits = walletStore((state) => state.claimPracticeCredits)
  const originals = catalog.filter((game) => game.category === 'originals')
  const slots = catalog.filter((game) => game.category === 'slots')
  const tables = catalog.filter((game) => game.category === 'tables')
  const arcade = catalog.filter((game) => game.category === 'arcade')
  const featured = [catalog.find((game) => game.slug === 'crash'), catalog.find((game) => game.slug === 'blackjack'), catalog.find((game) => game.slug === 'slots'), catalog.find((game) => game.slug === 'roulette')].filter((game): game is GameCatalogEntry => Boolean(game))

  return (
    <main className="min-h-screen bg-[#070b12] text-white">
      <div className="mx-auto max-w-[1480px] px-4 py-5 sm:px-6 lg:px-10">
        <header className="mb-6 flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#0d1421]/80 px-4 py-3 shadow-lg shadow-black/20 backdrop-blur-xl sm:px-6">
          <Link to="/" className="flex items-center gap-2"><span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-[#f5c451] to-[#10b981] text-sm font-black text-[#070b12]">GP</span><span className="font-semibold tracking-[.16em] text-white uppercase">GamPo</span></Link>
          <nav className="hidden items-center gap-5 text-sm text-white/65 md:flex"><Link to="/" className="text-[#f5c451]">Lobby</Link><Link to="/originals" className="hover:text-white">Originals</Link><Link to="/slots-lobby" className="hover:text-white">Slots</Link><Link to="/live" className="hover:text-white">Live tables</Link></nav>
          <div className="flex items-center gap-2"><Link to="/learn" className="hidden rounded-xl border border-white/10 p-2 text-white/70 hover:text-white sm:block" aria-label="Probability Lab"><BookOpen className="size-4" /></Link><div className="rounded-xl border border-[#f5c451]/35 bg-[#f5c451]/10 px-3 py-2 text-right"><p className="text-[10px] tracking-[.15em] text-[#f5c451] uppercase">Practice balance</p><p className="tabular-nums text-sm font-semibold text-white">{formatCredits(balance)}</p></div></div>
        </header>

        <section className="relative overflow-hidden rounded-[2rem] border border-[#f5c451]/25 bg-[radial-gradient(circle_at_80%_20%,rgba(16,185,129,.24),transparent_38%),radial-gradient(circle_at_10%_80%,rgba(245,196,81,.18),transparent_35%),#0d1421] px-6 py-10 shadow-[0_30px_90px_rgba(0,0,0,.35)] sm:px-10 lg:min-h-[360px] lg:px-14 lg:py-14">
          <div className="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full border border-[#f5c451]/20 blur-sm" /><div className="pointer-events-none absolute right-16 top-20 size-36 rounded-full bg-[#10b981]/15 blur-3xl" />
          <div className="relative max-w-2xl"><p className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#10b981]/35 bg-[#10b981]/10 px-3 py-1.5 text-xs font-semibold tracking-[.18em] text-[#6ee7b7] uppercase"><Sparkles className="size-3.5" /> Probability-first play</p><h1 className="text-4xl font-semibold leading-[1.04] tracking-tight text-white sm:text-6xl">A sharper way to explore chance.</h1><p className="mt-5 max-w-xl text-base leading-7 text-white/65">A luxury practice lobby for learning distributions, variance, and decision-making with virtual credits.</p><div className="mt-8 flex flex-wrap gap-3"><Link to={featured[0]?.route ?? '/'} className="inline-flex items-center gap-2 rounded-xl bg-[#10b981] px-5 py-3 text-sm font-bold text-[#04120d] shadow-[0_10px_30px_rgba(16,185,129,.25)] transition hover:bg-[#34d399]"><Play className="size-4 fill-current" /> Play featured</Link><Link to="/learn" className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 py-3 text-sm font-semibold text-white transition hover:border-[#f5c451]/50 hover:bg-[#f5c451]/10"><BookOpen className="size-4" /> Probability Lab</Link></div></div>
          <div className="relative mt-8 grid max-w-xl grid-cols-2 gap-3 sm:absolute sm:bottom-8 sm:right-8 sm:mt-0 sm:w-[340px]"><div className="rounded-2xl border border-white/10 bg-[#070b12]/65 p-4 backdrop-blur"><p className="text-xs text-white/50">Your practice credits</p><p className="mt-2 text-2xl font-semibold tabular-nums text-[#f5c451]">{formatCredits(balance)}</p><button type="button" onClick={() => claimPracticeCredits(500)} className="mt-3 text-xs font-semibold text-[#6ee7b7] hover:text-white">+500 GC faucet</button></div><div className="rounded-2xl border border-white/10 bg-[#070b12]/65 p-4 backdrop-blur"><p className="text-xs text-white/50">Level 1 · Bronze</p><div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full w-[42%] rounded-full bg-gradient-to-r from-[#10b981] to-[#f5c451]" /></div><p className="mt-2 text-xs text-white/55">Keep exploring to unlock insights</p></div></div>
        </section>

        <div className="mt-6 flex gap-2 overflow-x-auto pb-1"><Link to="/" className="shrink-0 rounded-full border border-[#f5c451]/50 bg-[#f5c451]/15 px-4 py-2 text-sm font-semibold text-[#f5c451]">All games</Link>{(Object.keys(categoryLabels) as GameCategory[]).map((category) => <Link key={category} to={category === 'originals' ? '/originals' : category === 'slots' ? '/slots-lobby' : category === 'tables' ? '/live' : '/'} className="shrink-0 rounded-full border border-white/10 bg-white/[.03] px-4 py-2 text-sm text-white/65 transition hover:border-white/30 hover:text-white">{categoryLabels[category]} <span className="ml-1 text-xs text-white/35">{catalog.filter((game) => game.category === category).length}</span></Link>)}</div>
        <Shelf title="Featured studios" eyebrow="Curated for tonight" games={featured} />
        <Shelf title="Originals" eyebrow="Built for learning" games={originals.slice(0, 5)} href="/originals" />
        <Shelf title="Slots" eyebrow="Reels & patterns" games={slots.slice(0, 5)} href="/slots-lobby" />
        <Shelf title="Tables & arcade" eyebrow="Classic probability" games={[...tables, ...arcade].slice(0, 5)} href="/live" />
        <footer className="mt-16 border-t border-white/10 py-8 text-center text-xs text-white/45">GamPo is a virtual-credit educational simulator. No real money, accounts, or payouts.</footer>
      </div>
    </main>
  )
}

export default LobbyPage
