import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Backpack,
  ChevronLeft,
  ChevronRight,
  Compass,
  Dices,
  Gamepad2,
  Layers3,
  LayoutGrid,
  Package,
  Pin,
  Search,
  Sparkles,
  Trophy,
  X,
  type LucideIcon,
} from 'lucide-react'
import { GAME_CATALOG, catalogBySlug } from '../core/catalog'
import { walletStore } from '../core/walletStore'
import { GamePortraitCard } from '../ui/GamePortraitCard'
import { LiveBetsTable } from '../ui/LiveBetsTable'
import { LiveWinsTicker } from '../ui/LiveWinsTicker'
import type { GameCatalogEntry } from '../core/types'

type LobbyFilter = 'all' | 'originals' | 'slots' | 'tables' | 'cases' | 'arcade' | 'showcases'

const FILTER_TABS: Array<{ id: LobbyFilter; label: string; icon: LucideIcon }> = [
  { id: 'all', label: 'Lobby', icon: LayoutGrid },
  { id: 'originals', label: 'Originals', icon: Sparkles },
  { id: 'slots', label: 'Slots', icon: Layers3 },
  { id: 'tables', label: 'Live & Tables', icon: Dices },
  { id: 'cases', label: 'Cases & Packs', icon: Package },
  { id: 'arcade', label: 'Arcade', icon: Gamepad2 },
  { id: 'showcases', label: 'Showcases', icon: Compass },
]

interface PromoCardDef {
  id: string
  tag: string
  headline: string
  subtext: string
  cta: string
  to: string
  artwork: string
  gradient: string
  ctaClass: string
}

const PROMO_CARDS: PromoCardDef[] = [
  {
    id: 'originals',
    tag: 'ORIGINALS',
    headline: 'GamPo Originals',
    subtext: 'Provably fair instant probability labs',
    cta: 'Play Originals',
    to: '/originals',
    artwork: '/assets/games/covers/crash.png',
    gradient: 'from-[#162736] via-[#182d3f] to-[#0f212e]',
    ctaClass: 'stake-cta-primary',
  },
  {
    id: 'cases',
    tag: 'VAULT DROPS',
    headline: 'Case Battles & Upgrader',
    subtext: 'Rare tier drops & packs',
    cta: 'Open Cases',
    to: '/cases',
    artwork: '/assets/games/covers/cases.png',
    gradient: 'from-[#1b1f3a] via-[#1a2540] to-[#0e1529]',
    ctaClass: 'gampo-gradient-btn text-[var(--accent-primary-ink)]',
  },
  {
    id: 'sportsbook',
    tag: 'IN-PLAY',
    headline: 'Live Sportsbook',
    subtext: 'Live markets & multi-leg slips',
    cta: 'Open Sportsbook',
    to: '/sportsbook',
    artwork: '/assets/games/covers/sportsbook-hero.png',
    gradient: 'from-[#133126] via-[#102920] to-[#0c1d17]',
    ctaClass: 'bg-[#ffdf1a] text-[#0f231b] hover:bg-[#ffe855]',
  },
]

function matchesFilter(game: GameCatalogEntry, filter: LobbyFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'cases') return game.slug === 'cases' || game.slug === 'packs' || game.slug === 'upgrader'
  if (filter === 'showcases') return game.engine === 'showcase'
  return game.category === filter
}

function PortraitCarousel({
  title,
  badge,
  games,
  viewAllHref,
  secondaryHref,
  secondaryLabel,
  eager = false,
}: {
  title: string
  badge?: string
  games: GameCatalogEntry[]
  viewAllHref?: string
  secondaryHref?: string
  secondaryLabel?: string
  eager?: boolean
}) {
  const railRef = useRef<HTMLDivElement>(null)

  if (games.length === 0) return null

  const scrollBy = (direction: -1 | 1) => {
    const rail = railRef.current
    if (!rail) return
    rail.scrollBy({ left: direction * Math.max(320, rail.clientWidth * 0.78), behavior: 'smooth' })
  }

  return (
    <section className="mt-7">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h2 className="text-base font-extrabold tracking-tight text-[var(--text-primary)] sm:text-lg">
            {title}
          </h2>
          {badge && (
            <span className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
              {badge}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {secondaryHref && secondaryLabel && (
            <Link
              to={secondaryHref}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/10 px-3 py-1.5 text-xs font-extrabold text-[var(--accent-primary)] transition hover:bg-[var(--accent-primary)]/20"
            >
              <Backpack className="h-3.5 w-3.5" />
              {secondaryLabel}
            </Link>
          )}
          {viewAllHref && (
            <Link
              to={viewAllHref}
              className="mr-1 inline-flex items-center gap-1 rounded-lg bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              View All
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
          <button
            type="button"
            onClick={() => scrollBy(-1)}
            aria-label={`Scroll ${title} left`}
            className="hidden h-8 w-8 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] sm:grid"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => scrollBy(1)}
            aria-label={`Scroll ${title} right`}
            className="hidden h-8 w-8 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] sm:grid"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div
        ref={railRef}
        className="no-scrollbar flex snap-x snap-mandatory gap-3.5 overflow-x-auto pb-2"
      >
        {games.map((game, idx) => (
          <div
            key={game.slug}
            className="w-[146px] shrink-0 snap-start sm:w-[164px] lg:w-[178px]"
          >
            <GamePortraitCard game={game} eager={eager && idx < 5} />
          </div>
        ))}
      </div>
    </section>
  )
}

export function LobbyPage() {
  const pinnedGames = walletStore((s) => s.pinnedGames)
  const inventoryCount = walletStore((s) => s.caseInventory.length)

  const [filter, setFilter] = useState<LobbyFilter>('all')
  const [query, setQuery] = useState('')

  const pinnedEntries = useMemo(
    () => pinnedGames.map((slug) => catalogBySlug[slug]).filter(Boolean),
    [pinnedGames],
  )

  const csArena = useMemo(
    () =>
      (['roll', 'upgrader', 'cases', 'clucknboom', 'diceduels'] as const)
        .map((slug) => catalogBySlug[slug])
        .filter(Boolean),
    [],
  )

  const originals = useMemo(
    () => GAME_CATALOG.filter((g) => g.category === 'originals'),
    [],
  )
  const slots = useMemo(
    () => GAME_CATALOG.filter((g) => g.category === 'slots' || g.slug === 'tomeoflife'),
    [],
  )
  const tables = useMemo(
    () => GAME_CATALOG.filter((g) => g.category === 'tables'),
    [],
  )
  const arcade = useMemo(
    () => GAME_CATALOG.filter((g) => g.category === 'arcade'),
    [],
  )

  const filteredGames = useMemo(() => {
    const term = query.trim().toLowerCase()
    return GAME_CATALOG.filter((game) => {
      if (!matchesFilter(game, filter)) return false
      if (!term) return true
      return `${game.title} ${game.subtitle} ${game.category} ${game.engine} ${game.aliases.join(' ')}`
        .toLowerCase()
        .includes(term)
    })
  }, [filter, query])

  const showCarousels = filter === 'all' && query.trim() === ''

  return (
    <main className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="mx-auto max-w-[1440px] px-4 py-4 sm:px-6 lg:px-8">
        {/* 1. Compact Live Wins Thumbnail Strip */}
        <LiveWinsTicker />

        {/* 2. 3-Card Horizontal Visual Promo / Arena Carousel */}
        <section
          aria-label="Featured arenas"
          className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-3"
        >
          {PROMO_CARDS.map((card) => (
            <div
              key={card.id}
              className={`gampo-glass group relative flex h-[162px] overflow-hidden rounded-xl border border-[var(--border)] bg-gradient-to-br ${card.gradient} p-4 shadow-[var(--shadow-md)] transition hover:border-[var(--card-hover-ring)]`}
            >
              {/* Subtle right-side studio game artwork */}
              <img
                src={card.artwork}
                alt=""
                loading="eager"
                className="pointer-events-none absolute -right-2 top-0 h-full w-[52%] object-cover object-center opacity-55 transition-transform duration-500 group-hover:scale-105"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0b1520] via-[#0b1520]/85 to-transparent" />

              {/* Left copy & CTA */}
              <div className="relative z-10 flex h-full max-w-[70%] flex-col justify-between">
                <div>
                  <span className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[9px] font-extrabold tracking-[0.16em] text-white/85 uppercase backdrop-blur-xs">
                    {card.id === 'sportsbook' && (
                      <Trophy className="h-2.5 w-2.5 text-[#ffdf1a]" />
                    )}
                    {card.tag}
                  </span>
                  <h2 className="mt-2 text-lg font-black leading-tight tracking-tight text-white">
                    {card.headline}
                  </h2>
                  <p className="mt-1 truncate text-xs font-medium text-white/75">
                    {card.subtext}
                  </p>
                </div>

                <div>
                  <Link
                    to={card.to}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-extrabold transition ${card.ctaClass}`}
                  >
                    <span>{card.cta}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </section>

        {/* 3. Crisp Search Input + Horizontal Category Icon Pills */}
        <section className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <label className="gampo-glass flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-2.5 focus-within:border-[var(--accent-secondary)] lg:w-72 lg:shrink-0">
            <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search your game…"
              aria-label="Filter lobby games"
              className="min-w-0 flex-1 bg-transparent text-xs font-medium text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear filter"
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>

          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {FILTER_TABS.map(({ id, label, icon: Icon }) => {
              const active = filter === id
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilter(id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-bold transition ${
                    active
                      ? 'border-[var(--accent-primary)]/50 bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-sm'
                      : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <span>{label}</span>
                </button>
              )
            })}
          </div>
        </section>

        {/* 4. Horizontal Carousels when viewing Lobby without search */}
        {showCarousels ? (
          <>
            {pinnedEntries.length > 0 && (
              <section className="mt-7">
                <div className="mb-3 flex items-center gap-2">
                  <Pin className="h-4 w-4 text-[var(--accent-gold)]" />
                  <h2 className="text-base font-extrabold tracking-tight text-[var(--text-primary)] sm:text-lg">
                    Pinned Games
                  </h2>
                  <span className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent-gold)] tabular-nums">
                    {pinnedEntries.length}
                  </span>
                </div>
                <div className="no-scrollbar flex snap-x snap-mandatory gap-3.5 overflow-x-auto pb-2">
                  {pinnedEntries.map((game) => (
                    <div
                      key={game.slug}
                      className="w-[146px] shrink-0 snap-start sm:w-[164px] lg:w-[178px]"
                    >
                      <GamePortraitCard game={game} eager />
                    </div>
                  ))}
                </div>
              </section>
            )}

            <PortraitCarousel
              title="CS2 Arena · GamPo Originals"
              badge={`${csArena.length}`}
              games={csArena}
              viewAllHref="/roll"
              secondaryHref="/inventory"
              secondaryLabel={inventoryCount > 0 ? `Open Stash (${inventoryCount})` : 'Open Stash'}
              eager
            />

            <PortraitCarousel
              title="GamPo Originals"
              badge={`${originals.length}`}
              games={originals}
              viewAllHref="/originals"
              eager
            />

            <PortraitCarousel
              title="Slots"
              badge={`${slots.length}`}
              games={slots}
              viewAllHref="/slots-lobby"
            />

            <PortraitCarousel
              title="Live & Tables"
              badge={`${tables.length}`}
              games={tables}
              viewAllHref="/live"
            />

            <PortraitCarousel
              title="Arcade Labs"
              badge={`${arcade.length}`}
              games={arcade}
              viewAllHref="/live"
            />
          </>
        ) : (
          /* Filtered Portrait Grid */
          <section className="mt-7">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-extrabold capitalize text-[var(--text-primary)]">
                {filter === 'all' ? 'Search Results' : FILTER_TABS.find((t) => t.id === filter)?.label ?? filter}
                <span className="ml-2 text-sm font-semibold text-[var(--text-muted)] tabular-nums">
                  ({filteredGames.length})
                </span>
              </h2>
              {(filter !== 'all' || query) && (
                <button
                  type="button"
                  onClick={() => {
                    setFilter('all')
                    setQuery('')
                  }}
                  className="text-xs font-bold text-[var(--accent-secondary)] hover:text-[var(--text-primary)]"
                >
                  Reset filters
                </button>
              )}
            </div>

            {filteredGames.length > 0 ? (
              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {filteredGames.map((game, index) => (
                  <GamePortraitCard key={game.slug} game={game} eager={index < 6} />
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-panel)]/50 py-14 text-center">
                <p className="text-sm font-semibold text-[var(--text-secondary)]">
                  No games match that filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setFilter('all')
                    setQuery('')
                  }}
                  className="mt-3 rounded-lg bg-[var(--bg-surface)] px-4 py-2 text-xs font-bold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  Show all games
                </button>
              </div>
            )}
          </section>
        )}

        {/* 5. Tabbed Live Practice Rounds Table */}
        <section className="mt-10">
          <LiveBetsTable maxRows={10} />
        </section>
      </div>
    </main>
  )
}

export default LobbyPage
