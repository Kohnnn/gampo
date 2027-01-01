import { useMemo, useState } from 'react'
import { ArrowLeft, Flame, Heart, Play, Search, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import { catalog, type CatalogEntry, type CatalogMechanicFamily, type CatalogVolatility } from '../core/catalog'
import { walletStore } from '../core/walletStore'

type MechanicFilter = 'all' | CatalogMechanicFamily

const MECHANIC_FILTERS: ReadonlyArray<{ id: MechanicFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'megaways', label: 'Megaways' },
  { id: 'tumble', label: 'Tumble / Cascade' },
  { id: 'expanding-wilds', label: 'Expanding Wilds' },
  { id: 'collector', label: 'Collector' },
  { id: 'classic', label: 'Classic' },
]

function volatilityClasses(volatility?: CatalogVolatility): string {
  switch (volatility) {
    case 'Low':
      return 'border-emerald-400/40 bg-emerald-400/15 text-emerald-300'
    case 'Medium':
      return 'border-sky-400/40 bg-sky-400/15 text-sky-300'
    case 'Med-High':
      return 'border-amber-400/40 bg-amber-400/15 text-amber-200'
    case 'High':
      return 'border-orange-400/40 bg-orange-400/15 text-orange-200'
    case 'Very High':
      return 'border-rose-400/45 bg-rose-500/20 text-rose-200'
    default:
      return 'border-white/15 bg-white/10 text-slate-200'
  }
}

function SlotPortraitCard({ game, eager }: { game: CatalogEntry; eager: boolean }) {
  const favorite = walletStore((s) => s.favorites.includes(game.slug))
  const toggleFavorite = walletStore((s) => s.toggleFavorite)

  return (
    <article
      className="group relative flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0d1421] shadow-[0_14px_34px_rgba(0,0,0,.3)] transition duration-300 hover:-translate-y-1.5 hover:border-[#f5c451]/60 hover:shadow-[0_22px_48px_rgba(0,0,0,.45)]"
    >
      <Link to={game.route} className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-[#10b981]">
        <div className="relative aspect-[3/4] overflow-hidden bg-[#121c2e]">
          <img
            src={game.cover}
            alt={`${game.title} slot cover`}
            loading={eager ? 'eager' : 'lazy'}
            className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#070b12] via-[#070b12]/20 to-black/30" />

          {/* Top badges: Mechanic tag + Favorite */}
          <div className="absolute inset-x-2.5 top-2.5 flex items-start justify-between gap-2">
            <span
              className="rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wide uppercase backdrop-blur-md"
              style={{
                borderColor: `${game.accent}66`,
                backgroundColor: 'rgba(7, 11, 18, 0.78)',
                color: game.accent,
              }}
            >
              {game.mechanicLabel ?? 'Slot Studio'}
            </span>
            <button
              type="button"
              aria-label={`${favorite ? 'Remove' : 'Add'} ${game.title} favorite`}
              onClick={(event) => {
                event.preventDefault()
                toggleFavorite(game.slug)
              }}
              className="grid size-7 shrink-0 place-items-center rounded-full border border-white/15 bg-[#070b12]/80 text-white/75 backdrop-blur transition hover:border-[#f5c451]/60 hover:text-[#f5c451]"
            >
              <Heart className={favorite ? 'size-3.5 fill-[#f5c451] text-[#f5c451]' : 'size-3.5'} />
            </button>
          </div>

          {/* Hover Play CTA */}
          <div className="pointer-events-none absolute inset-0 grid place-items-center opacity-0 transition duration-300 group-hover:opacity-100">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#10b981] px-4 py-2 text-xs font-extrabold text-[#04120d] shadow-[0_8px_28px_rgba(16,185,129,.45)]">
              <Play className="size-3.5 fill-current" />
              Play Now
            </span>
          </div>

          {/* Bottom title + subtitle overlay */}
          <div className="absolute inset-x-3 bottom-3">
            <h2 className="truncate text-base font-extrabold tracking-tight text-white">{game.title}</h2>
            <p className="mt-0.5 line-clamp-1 text-[11px] text-white/70">{game.subtitle}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {game.volatility && (
                <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${volatilityClasses(game.volatility)}`}>
                  <Flame className="size-2.5" />
                  {game.volatility}
                </span>
              )}
              {game.maxWin && (
                <span className="rounded-full border border-[#f5c451]/35 bg-[#f5c451]/15 px-2 py-0.5 text-[10px] font-bold text-[#fde68a]">
                  Max {game.maxWin}
                </span>
              )}
            </div>
          </div>
        </div>
      </Link>

      <div className="flex items-center justify-between border-t border-white/5 bg-[#0a101b] px-3 py-2.5 text-[11px]">
        <span className="text-white/45">GamPo Slots</span>
        <span className="font-bold text-[#6ee7b7]">{game.rtpPct.toFixed(1)}% RTP</span>
      </div>
    </article>
  )
}

export function SlotsLobbyPage() {
  const [query, setQuery] = useState('')
  const [activeFilter, setActiveFilter] = useState<MechanicFilter>('all')

  const allSlots = useMemo(() => {
    const slotEntries = catalog.filter((g) => g.category === 'slots')
    // Place the 20 standalone slots first and the Multi-Slot Studio alongside them
    const standalones = slotEntries.filter((g) => g.slug !== 'slots')
    const studio = slotEntries.filter((g) => g.slug === 'slots')
    return [...standalones, ...studio]
  }, [])

  const counts = useMemo(() => {
    const map: Record<MechanicFilter, number> = {
      all: allSlots.length,
      megaways: 0,
      tumble: 0,
      'expanding-wilds': 0,
      collector: 0,
      classic: 0,
    }
    for (const slot of allSlots) {
      const fam = slot.mechanicFamily ?? 'classic'
      map[fam] += 1
    }
    return map
  }, [allSlots])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return allSlots.filter((game) => {
      const matchesFamily = activeFilter === 'all' || (game.mechanicFamily ?? 'classic') === activeFilter
      if (!matchesFamily) return false
      if (!q) return true
      return `${game.title} ${game.subtitle} ${game.mechanicLabel ?? ''} ${game.volatility ?? ''} ${game.aliases.join(' ')}`
        .toLowerCase()
        .includes(q)
    })
  }, [activeFilter, allSlots, query])

  return (
    <main className="min-h-screen bg-[#070b12] px-4 py-6 text-white sm:px-6 lg:px-10">
      <div className="mx-auto max-w-[1480px]">
        <Link to="/" className="inline-flex items-center gap-2 text-sm text-white/55 transition hover:text-[#f5c451]">
          <ArrowLeft className="size-4" />
          Back to lobby
        </Link>

        <header className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-[.26em] text-[#f5c451] uppercase">
              <Sparkles className="size-3.5" />
              Next-Gen PixiJS Slot Cabinets
            </p>
            <h1 className="mt-1 text-4xl font-black tracking-tight text-white">Slots Lobby</h1>
            <p className="mt-2 max-w-2xl text-sm text-white/60">
              Launch any of our {allSlots.length} practice-credit slot titles — Megaways variable reels, cascading tumble multipliers, expanding duel wilds, and Hold &amp; Win collectors.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              to="/slots"
              className="rounded-xl border border-[#f5c451]/40 bg-[#f5c451]/10 px-4 py-2.5 text-xs font-bold text-[#fde68a] transition hover:bg-[#f5c451]/20"
            >
              Open Multi-Slot Studio
            </Link>
            <span className="rounded-xl border border-[#10b981]/30 bg-[#10b981]/10 px-4 py-2.5 text-xs font-semibold text-[#6ee7b7]">
              {allSlots.length} titles · GC practice credits
            </span>
          </div>
        </header>

        {/* Filter Bar + Search */}
        <div className="mt-7 flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0d1421]/90 p-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter slots by mechanic family">
            {MECHANIC_FILTERS.map((filter) => {
              const active = activeFilter === filter.id
              return (
                <button
                  key={filter.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveFilter(filter.id)}
                  className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                    active
                      ? 'bg-[#10b981] text-[#04120d] shadow-[0_6px_20px_rgba(16,185,129,.3)]'
                      : 'border border-white/10 bg-white/[.03] text-white/70 hover:border-white/25 hover:text-white'
                  }`}
                >
                  {filter.label} ({counts[filter.id]})
                </button>
              )
            })}
          </div>

          <label className="flex w-full items-center gap-2 rounded-xl border border-white/10 bg-[#070b12] px-3 py-2.5 lg:w-72">
            <Search className="size-4 text-white/40" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search slots or mechanics..."
              className="w-full bg-transparent text-xs text-white outline-none placeholder:text-white/35"
            />
          </label>
        </div>

        {/* 3:4 Portrait Grid */}
        <div className="mt-6 grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {filtered.map((game, index) => (
            <SlotPortraitCard key={game.slug} game={game} eager={index < 6} />
          ))}
        </div>

        {filtered.length === 0 && (
          <div className="mt-12 rounded-2xl border border-dashed border-white/15 py-16 text-center text-sm text-white/50">
            No slot cabinet matches your filter or search.
          </div>
        )}

        <footer className="mt-16 border-t border-white/10 py-8 text-center text-xs text-white/45">
          GamPo is a virtual-credit educational simulator. No real money, accounts, or payouts.
        </footer>
      </div>
    </main>
  )
}

export default SlotsLobbyPage
