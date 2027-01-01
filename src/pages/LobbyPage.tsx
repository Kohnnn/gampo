import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Dices,
  Flame,
  Pin,
  Play,
  Search,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react'
import { GAME_CATALOG, catalogBySlug } from '../core/catalog'
import { formatCredits } from '../core/format'
import { walletStore } from '../core/walletStore'
import { GamePortraitCard } from '../ui/GamePortraitCard'
import type { GameCatalogEntry } from '../core/types'

type LobbyFilter = 'all' | 'originals' | 'slots' | 'tables' | 'arcade' | 'showcases'

const FILTER_TABS: Array<{ id: LobbyFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'originals', label: 'Originals' },
  { id: 'slots', label: 'Slots' },
  { id: 'tables', label: 'Tables' },
  { id: 'arcade', label: 'Arcade' },
  { id: 'showcases', label: 'Showcases' },
]

function matchesFilter(game: GameCatalogEntry, filter: LobbyFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'showcases') return game.engine === 'showcase'
  return game.category === filter
}

function PortraitCarousel({
  title,
  badge,
  games,
  viewAllHref,
  eager = false,
}: {
  title: string
  badge?: string
  games: GameCatalogEntry[]
  viewAllHref?: string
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
    <section className="mt-8">
      <div className="mb-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h2 className="text-lg font-extrabold tracking-tight text-white sm:text-xl">{title}</h2>
          {badge && (
            <span className="rounded-md bg-[#213743] px-2 py-0.5 text-[11px] font-bold text-[#b1bad3] tabular-nums">
              {badge}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {viewAllHref && (
            <Link
              to={viewAllHref}
              className="mr-1 inline-flex items-center gap-1 rounded-lg bg-[#213743] px-3 py-1.5 text-xs font-bold text-[#b1bad3] transition hover:bg-[#2f4553] hover:text-white"
            >
              View All
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
          <button
            type="button"
            onClick={() => scrollBy(-1)}
            aria-label={`Scroll ${title} left`}
            className="hidden h-8 w-8 place-items-center rounded-lg border border-[#2f4553] bg-[#1a2c38] text-[#b1bad3] transition hover:bg-[#2f4553] hover:text-white sm:grid"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => scrollBy(1)}
            aria-label={`Scroll ${title} right`}
            className="hidden h-8 w-8 place-items-center rounded-lg border border-[#2f4553] bg-[#1a2c38] text-[#b1bad3] transition hover:bg-[#2f4553] hover:text-white sm:grid"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div
        ref={railRef}
        className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2"
      >
        {games.map((game, idx) => (
          <div
            key={game.slug}
            className="w-[152px] shrink-0 snap-start sm:w-[172px] lg:w-[186px]"
          >
            <GamePortraitCard game={game} eager={eager && idx < 5} />
          </div>
        ))}
      </div>
    </section>
  )
}

export function LobbyPage() {
  const balance = walletStore((s) => s.balance)
  const pinnedGames = walletStore((s) => s.pinnedGames)
  const claimPracticeCredits = walletStore((s) => s.claimPracticeCredits)

  const [filter, setFilter] = useState<LobbyFilter>('all')
  const [query, setQuery] = useState('')
  const [sportsHeroFailed, setSportsHeroFailed] = useState(false)

  const pinnedEntries = useMemo(
    () => pinnedGames.map((slug) => catalogBySlug[slug]).filter(Boolean),
    [pinnedGames],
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
  const showcases = useMemo(
    () => GAME_CATALOG.filter((g) => g.engine === 'showcase'),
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

  const countByFilter = (id: LobbyFilter) =>
    GAME_CATALOG.filter((g) => matchesFilter(g, id)).length

  const showCarousels = filter === 'all' && query.trim() === ''

  return (
    <main className="min-h-screen bg-[#0f212e] text-white">
      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
        {/* Twin Stake-style Hero Showcase Banners */}
        <section
          aria-label="Featured arenas"
          className="grid gap-4 lg:grid-cols-2"
        >
          {/* Banner 1: Casino Floor */}
          <div className="group relative overflow-hidden rounded-2xl border border-[#2f4553] bg-[radial-gradient(circle_at_88%_18%,rgba(0,231,1,0.22),transparent_44%),radial-gradient(circle_at_12%_90%,rgba(20,117,225,0.22),transparent_48%),linear-gradient(135deg,#1a2c38_0%,#142533_100%)] p-6 shadow-[0_14px_38px_rgba(0,0,0,0.36)] transition hover:border-[#00e701]/50 sm:p-7">
            <div className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-[#00e701]/10 blur-3xl" />
            <div className="relative flex h-full flex-col justify-between gap-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00e701]/35 bg-[#00e701]/12 px-3 py-1 text-[11px] font-extrabold tracking-wider text-[#00e701] uppercase">
                    <Dices className="h-3.5 w-3.5" />
                    Casino Floor
                  </span>
                  <span className="rounded-md bg-[#0f212e]/80 px-2.5 py-1 text-[11px] font-bold text-[#b1bad3] tabular-nums">
                    {GAME_CATALOG.length} Simulators
                  </span>
                </div>

                <h1 className="mt-4 text-2xl font-black tracking-tight text-white sm:text-3xl">
                  GamPo Originals &amp; Studio Tables
                </h1>
                <p className="mt-2 max-w-md text-sm leading-6 text-[#b1bad3]">
                  Explore provably fair probability labs, instant originals, slots, and classic tables with virtual <strong className="text-white">GC</strong> practice credits.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <Link
                  to="/originals"
                  className="stake-cta-primary inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-xs font-extrabold"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Explore Casino
                </Link>
                <Link
                  to="/crash"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#2f4553] bg-[#213743] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#2f4553]"
                >
                  <Flame className="h-3.5 w-3.5 text-[#ffce00]" />
                  Play Crash
                </Link>
                <button
                  type="button"
                  onClick={() => claimPracticeCredits(500)}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-[#1475e1]/50 bg-[#1475e1]/15 px-3 py-2 text-xs font-bold text-[#60a5fa] transition hover:bg-[#1475e1] hover:text-white tabular-nums"
                >
                  +500 GC ({formatCredits(balance)})
                </button>
              </div>
            </div>
          </div>

          {/* Banner 2: Sportsbook Arena */}
          <div className="group relative overflow-hidden rounded-2xl border border-[#14805e]/60 bg-[radial-gradient(circle_at_85%_20%,rgba(255,223,26,0.2),transparent_44%),linear-gradient(135deg,#133126_0%,#0f231b_100%)] p-6 shadow-[0_14px_38px_rgba(0,0,0,0.36)] transition hover:border-[#ffdf1a]/60 sm:p-7">
            {!sportsHeroFailed && (
              <img
                src="/assets/games/covers/sportsbook-hero.png"
                alt=""
                onError={() => setSportsHeroFailed(true)}
                className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-28 mix-blend-luminosity transition duration-500 group-hover:scale-105"
              />
            )}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0f231b]/95 via-[#0f231b]/75 to-[#133126]/65" />

            <div className="relative flex h-full flex-col justify-between gap-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#ffdf1a]/40 bg-[#14805e]/50 px-3 py-1 text-[11px] font-extrabold tracking-wider text-[#ffdf1a] uppercase">
                    <Trophy className="h-3.5 w-3.5" />
                    Sportsbook Arena
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-[#0f231b]/85 px-2.5 py-1 text-[11px] font-bold text-[#ffdf1a]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#00e701]" />
                    Live Odds Feed
                  </span>
                </div>

                <h2 className="mt-4 text-2xl font-black tracking-tight text-white sm:text-3xl">
                  In-Play Markets &amp; Multi-Leg Slips
                </h2>
                <p className="mt-2 max-w-md text-sm leading-6 text-[#b7d1c5]">
                  Compare decimal odds, inspect implied probabilities, and build Singles or Parlay practice slips in our dark-green sportsbook board.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <Link
                  to="/sportsbook"
                  className="inline-flex items-center gap-2 rounded-lg bg-[#ffdf1a] px-4 py-2.5 text-xs font-extrabold text-[#0f231b] shadow-[0_6px_20px_rgba(255,223,26,0.28)] transition hover:bg-[#ffe855]"
                >
                  <Trophy className="h-3.5 w-3.5" />
                  Open Sportsbook
                </Link>
                <Link
                  to="/learn"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#14805e]/70 bg-[#14805e]/30 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#14805e]/55"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#ffdf1a]" />
                  Probability Lab
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Filter Bar & Search */}
        <section className="mt-6 flex flex-col gap-3 rounded-xl border border-[#2f4553] bg-[#1a2c38] p-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_TABS.map((tab) => {
              const active = filter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                    active
                      ? 'bg-[#2f4553] text-white shadow-sm ring-1 ring-[#00e701]/40'
                      : 'text-[#b1bad3] hover:bg-[#213743] hover:text-white'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] tabular-nums ${
                      active ? 'bg-[#0f212e] text-[#00e701]' : 'bg-[#0f212e]/70 text-[#7f94a8]'
                    }`}
                  >
                    {countByFilter(tab.id)}
                  </span>
                </button>
              )
            })}
          </div>

          <label className="flex items-center gap-2 rounded-lg border border-[#2f4553] bg-[#0f212e] px-3 py-2 focus-within:border-[#1475e1] lg:w-72">
            <Search className="h-4 w-4 shrink-0 text-[#7f94a8]" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter lobby games…"
              aria-label="Filter lobby games"
              className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-[#7f94a8]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear filter"
                className="text-[#7f94a8] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>
        </section>

        {/* Horizontal Carousels when viewing All without search */}
        {showCarousels ? (
          <>
            {pinnedEntries.length > 0 && (
              <section className="mt-8">
                <div className="mb-3.5 flex items-center gap-2">
                  <Pin className="h-4 w-4 text-[#ffce00]" />
                  <h2 className="text-lg font-extrabold tracking-tight text-white">Pinned Games</h2>
                  <span className="rounded-md bg-[#213743] px-2 py-0.5 text-[11px] font-bold text-[#ffce00] tabular-nums">
                    {pinnedEntries.length}
                  </span>
                </div>
                <div className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2">
                  {pinnedEntries.map((game) => (
                    <div
                      key={game.slug}
                      className="w-[152px] shrink-0 snap-start sm:w-[172px] lg:w-[186px]"
                    >
                      <GamePortraitCard game={game} eager />
                    </div>
                  ))}
                </div>
              </section>
            )}

            <PortraitCarousel
              title="GamPo Originals"
              badge={`${originals.length}`}
              games={originals}
              viewAllHref="/originals"
              eager
            />

            <PortraitCarousel
              title="Live & Tables"
              badge={`${tables.length}`}
              games={tables}
              viewAllHref="/live"
            />

            <PortraitCarousel
              title="Slots & Showcases"
              badge={`${slots.length + showcases.length}`}
              games={[...slots, ...showcases.filter((g) => g.slug !== 'tomeoflife')]}
              viewAllHref="/slots-lobby"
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
              <h2 className="text-lg font-extrabold capitalize text-white">
                {filter === 'all' ? 'Search Results' : filter}
                <span className="ml-2 text-sm font-semibold text-[#7f94a8] tabular-nums">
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
                  className="text-xs font-bold text-[#1475e1] hover:text-white"
                >
                  Reset filters
                </button>
              )}
            </div>

            {filteredGames.length > 0 ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {filteredGames.map((game, index) => (
                  <GamePortraitCard key={game.slug} game={game} eager={index < 6} />
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-[#2f4553] bg-[#1a2c38]/50 py-14 text-center">
                <p className="text-sm font-semibold text-[#b1bad3]">No games match that filter.</p>
                <button
                  type="button"
                  onClick={() => {
                    setFilter('all')
                    setQuery('')
                  }}
                  className="mt-3 rounded-lg bg-[#213743] px-4 py-2 text-xs font-bold text-white hover:bg-[#2f4553]"
                >
                  Show all games
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  )
}

export default LobbyPage
