import { useMemo, useState } from 'react'
import { ArrowLeft, Search, Sparkles, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { catalog, type CatalogMechanicFamily } from '../core/catalog'
import { GamePortraitCard } from '../ui/GamePortraitCard'

type MechanicFilter = 'all' | CatalogMechanicFamily

const MECHANIC_FILTERS: ReadonlyArray<{ id: MechanicFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'megaways', label: 'Megaways' },
  { id: 'tumble', label: 'Tumble / Cascade' },
  { id: 'expanding-wilds', label: 'Expanding Wilds' },
  { id: 'collector', label: 'Collector' },
  { id: 'classic', label: 'Classic' },
]

export function SlotsLobbyPage() {
  const [query, setQuery] = useState('')
  const [activeFilter, setActiveFilter] = useState<MechanicFilter>('all')

  const allSlots = useMemo(() => {
    const slotEntries = catalog.filter((g) => g.category === 'slots')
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
    <main className="min-h-screen bg-[var(--bg-canvas)] px-4 py-6 text-[var(--text-primary)] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1440px]">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Lobby
        </Link>

        <header className="mt-4 flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_88%_18%,var(--card-hover-glow),transparent_44%),var(--bg-panel)] p-6">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[11px] font-extrabold tracking-[0.2em] text-[var(--accent-gold)] uppercase">
              <Sparkles className="h-3.5 w-3.5" />
              Next-Gen PixiJS Slot Cabinets
            </p>
            <h1 className="mt-1.5 text-3xl font-black tracking-tight text-[var(--text-primary)] sm:text-4xl">
              Slots Lobby
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-[var(--text-secondary)]">
              Launch any of our {allSlots.length} practice-credit slot titles — Megaways variable reels, cascading tumble multipliers, expanding duel wilds, and Hold &amp; Win collectors.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/slots"
              className="rounded-lg border border-[var(--accent-gold)]/40 bg-[var(--accent-gold)]/10 px-4 py-2 text-xs font-bold text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/20"
            >
              Open Multi-Slot Studio
            </Link>
            <span className="rounded-lg border border-[var(--accent-primary)]/30 bg-[var(--accent-primary)]/10 px-3.5 py-2 text-xs font-bold text-[var(--accent-primary)] tabular-nums">
              {allSlots.length} titles · Virtual GC
            </span>
          </div>
        </header>

        {/* Filter Bar + Search */}
        <div className="mt-5 flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-3 lg:flex-row lg:items-center lg:justify-between">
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
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    active
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-sm'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {filter.label} ({counts[filter.id]})
                </button>
              )
            })}
          </div>

          <label className="flex w-full items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 focus-within:border-[var(--accent-secondary)] lg:w-72">
            <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search slots or mechanics…"
              aria-label="Search slots or mechanics"
              className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear slot search"
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>
        </div>

        {/* Clean Full-Bleed 3:4 Portrait Grid */}
        <div className="mt-6 grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {filtered.map((game, index) => (
            <GamePortraitCard key={game.slug} game={game} eager={index < 6} />
          ))}
        </div>

        {filtered.length === 0 && (
          <div className="mt-12 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-panel)]/50 py-16 text-center text-sm text-[var(--text-muted)]">
            No slot cabinet matches your filter or search.
          </div>
        )}
      </div>
    </main>
  )
}

export default SlotsLobbyPage
