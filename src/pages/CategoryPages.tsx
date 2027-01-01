import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Search, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import { GAME_CATALOG } from '../core/catalog'
import { GamePortraitCard } from '../ui/GamePortraitCard'
import type { EngineFamily, GameCatalogEntry, GameCategory } from '../core/types'

export type CategoryFilterMode = GameCategory | 'showcases' | 'all'
type SortMode = 'featured' | 'rtp' | 'alpha'

export interface CategoryPageViewProps {
  title: string
  eyebrow: string
  description: string
  category: CategoryFilterMode
}

function selectGames(category: CategoryFilterMode): GameCatalogEntry[] {
  if (category === 'all') return GAME_CATALOG
  if (category === 'showcases') return GAME_CATALOG.filter((g) => g.engine === 'showcase')
  return GAME_CATALOG.filter((g) => g.category === category)
}

export function CategoryPageView({
  title,
  eyebrow,
  description,
  category,
}: CategoryPageViewProps) {
  const [query, setQuery] = useState('')
  const [engine, setEngine] = useState<EngineFamily | 'all'>('all')
  const [sort, setSort] = useState<SortMode>('featured')

  const baseGames = useMemo(() => selectGames(category), [category])
  const engines = useMemo(
    () => Array.from(new Set(baseGames.map((g) => g.engine))),
    [baseGames],
  )

  const games = useMemo(() => {
    const term = query.trim().toLowerCase()
    const filtered = baseGames.filter((game) => {
      if (engine !== 'all' && game.engine !== engine) return false
      if (!term) return true
      return `${game.title} ${game.subtitle} ${game.aliases.join(' ')}`
        .toLowerCase()
        .includes(term)
    })

    if (sort === 'rtp') {
      return [...filtered].sort((a, b) => b.rtpPct - a.rtpPct)
    }
    if (sort === 'alpha') {
      return [...filtered].sort((a, b) => a.title.localeCompare(b.title))
    }
    return filtered
  }, [baseGames, engine, query, sort])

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

        {/* Category Banner */}
        <header className="mt-4 flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_88%_18%,var(--card-hover-glow),transparent_42%),var(--bg-panel)] p-6">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[11px] font-extrabold tracking-[0.2em] text-[var(--accent-primary)] uppercase">
              <Sparkles className="h-3.5 w-3.5" />
              {eyebrow}
            </p>
            <h1 className="mt-1.5 text-3xl font-black tracking-tight text-[var(--text-primary)]">
              {title}
            </h1>
            <p className="mt-1.5 max-w-xl text-sm text-[var(--text-secondary)]">{description}</p>
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-4 py-3 text-right">
            <p className="text-lg font-extrabold text-[var(--text-primary)] tabular-nums">
              {games.length}
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">Virtual-credit games</p>
          </div>
        </header>

        {/* Search, Engine & Sort Controls */}
        <div className="mt-5 flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-3 lg:flex-row lg:items-center">
          <label className="flex flex-1 items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 focus-within:border-[var(--accent-secondary)]">
            <Search className="h-4 w-4 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${title.toLowerCase()}…`}
              className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>

          {engines.length > 1 && (
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              {(['all', ...engines] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setEngine(item)}
                  className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold capitalize transition ${
                    engine === item
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1.5">
            {(
              [
                ['featured', 'Popular'],
                ['rtp', 'Highest RTP'],
                ['alpha', 'A–Z'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSort(id)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                  sort === id
                    ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                    : 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Clean Full-Bleed 3:4 Portrait Grid */}
        {games.length > 0 ? (
          <div className="mt-6 grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {games.map((game, index) => (
              <GamePortraitCard key={game.slug} game={game} eager={index < 6} />
            ))}
          </div>
        ) : (
          <div className="mt-10 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-panel)]/50 py-14 text-center text-sm text-[var(--text-muted)]">
            No simulators match that search.
          </div>
        )}
      </div>
    </main>
  )
}

export function OriginalsCategoryPage() {
  return (
    <CategoryPageView
      title="GamPo Originals"
      eyebrow="House Collection"
      description="Fast, provably fair probability labs built to explore curves, grids, and risk profiles with virtual credits."
      category="originals"
    />
  )
}

export function SlotsCategoryPage() {
  return (
    <CategoryPageView
      title="Slots Studio"
      eyebrow="Reels & Paylines"
      description="Explore weighted reel stops, symbol distributions, and scatter mechanics in practice mode."
      category="slots"
    />
  )
}

export function TablesCategoryPage() {
  return (
    <CategoryPageView
      title="Live & Tables"
      eyebrow="Classic Floor"
      description="Deck-sampled card games, roulette wheels, and dice distributions with transparent theoretical RTP."
      category="tables"
    />
  )
}

export function ArcadeCategoryPage() {
  return (
    <CategoryPageView
      title="Arcade Labs"
      eyebrow="Skill & Physics"
      description="Binomial Plinko boards, lane-crossing challenges, and quick-tempo probability rounds."
      category="arcade"
    />
  )
}

export function ShowcasesCategoryPage() {
  return (
    <CategoryPageView
      title="Cases, Packs & Showcases"
      eyebrow="Weighted Drops"
      description="Inspect rarity tables, weighted drop bands, and reveal curves with zero cash risk."
      category="showcases"
    />
  )
}

export default CategoryPageView
