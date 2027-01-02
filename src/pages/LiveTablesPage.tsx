import { useMemo, useState } from 'react'
import { ArrowLeft, Crown, Dices, Heart, Play, Search, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import { playSound } from '../core/audio'
import { catalog, catalogBySlug } from '../core/catalog'
import { walletStore } from '../core/walletStore'
import type { GameCatalogEntry, GameCategory } from '../core/types'
import { StudioAtmosphereBanner } from '../ui/StudioAtmosphereBanner'

const FEATURED_TABLE_SLUGS = [
  'mahjong-vip',
  'baccarat-squeeze',
  'three-card-poker',
  'lightning-dice',
  'ultimate-holdem',
  'craps-live',
  'bac-bo',
  'speed-blackjack',
  'lightning-roulette',
  'dragon-tiger',
  'blackjack',
  'baccarat',
  'roulette',
  'poker',
  'sicbo',
] as const

const TABLE_PRIORITY_RANK: ReadonlyMap<string, number> = new Map(
  FEATURED_TABLE_SLUGS.map((slug, idx) => [slug, idx]),
)

function TableStudioCard({ game }: { game: GameCatalogEntry }) {
  const favorite = walletStore((s) => s.favorites.includes(game.slug))
  const toggleFavorite = walletStore((s) => s.toggleFavorite)
  const isNew = Boolean(game.isNew || game.badge === 'NEW' || String(game.slug) === 'craps-live')

  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0d1421] shadow-[0_10px_28px_rgba(0,0,0,0.34)] transition duration-300 hover:-translate-y-1 hover:border-[#f5c451]/60 hover:shadow-[0_18px_40px_rgba(245,196,81,0.14)]">
      <Link to={game.route} onClick={() => playSound('click')} className="block flex-1">
        <div className="relative aspect-[4/3] overflow-hidden bg-[#070b12]">
          <img
            src={game.cover}
            alt={`${game.title} studio cover`}
            loading="lazy"
            className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#070b12] via-[#070b12]/30 to-transparent" />
          <div className="absolute left-2.5 top-2.5 flex flex-wrap items-center gap-1 pr-9">
            {isNew && (
              <span className="rounded-full border border-[#00e701]/60 bg-[#00e701] px-2 py-0.5 text-[9px] font-black tracking-[0.14em] text-[#04180b] uppercase shadow">
                NEW
              </span>
            )}
            <span className="rounded-full border border-[#f5c451]/40 bg-[#070b12]/80 px-2 py-0.5 text-[9px] font-bold tracking-[0.14em] text-[#f5c451] uppercase backdrop-blur-md">
              {game.category === 'tables' ? 'Live Table' : 'Arcade'}
            </span>
          </div>

          <button
            type="button"
            aria-label={`${favorite ? 'Remove' : 'Add'} ${game.title} favorite`}
            onClick={(e) => {
              e.preventDefault()
              playSound('click')
              toggleFavorite(game.slug)
            }}
            className="absolute right-2.5 top-2.5 grid size-8 place-items-center rounded-full border border-white/15 bg-[#070b12]/80 text-white/75 backdrop-blur-md transition hover:border-[#f5c451]/60 hover:text-[#f5c451]"
          >
            <Heart className={favorite ? 'size-4 fill-[#f5c451] text-[#f5c451]' : 'size-4'} />
          </button>

          <div className="absolute inset-x-3 bottom-2.5">
            <h2 className="truncate text-sm font-black text-white sm:text-base">{game.title}</h2>
            <p className="mt-0.5 line-clamp-1 text-[11px] text-white/65">{game.subtitle}</p>
          </div>
        </div>
      </Link>
      <div className="flex items-center justify-between gap-2 border-t border-white/5 px-3 py-2.5 text-[11px]">
        <span className="truncate font-semibold capitalize text-white/50">{game.engine} table</span>
        <b className="shrink-0 font-mono font-black text-[#f5c451] tabular-nums">
          {game.rtpPct.toFixed(1)}% RTP
        </b>
      </div>
    </article>
  )
}

export function LiveTablesPage() {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<GameCategory | 'all'>('all')

  const spotlightTables = useMemo(
    () =>
      (['mahjong-vip', 'baccarat-squeeze', 'three-card-poker'] as const)
        .map((slug) => catalogBySlug[slug])
        .filter(Boolean),
    [],
  )

  const crapsLiveGame = catalogBySlug['craps-live']

  const games = useMemo(() => {
    const q = query.trim().toLowerCase()
    return catalog
      .filter(
        (g) =>
          (g.category === 'tables' || g.category === 'arcade' || String(g.slug) === 'craps-live') &&
          (kind === 'all' ||
            (kind === 'tables' && (g.category === 'tables' || String(g.slug) === 'craps-live')) ||
            g.category === kind) &&
          `${g.title} ${g.subtitle} ${g.aliases.join(' ')}`.toLowerCase().includes(q),
      )
      .sort(
        (a, b) =>
          (TABLE_PRIORITY_RANK.get(a.slug) ?? 999) - (TABLE_PRIORITY_RANK.get(b.slug) ?? 999),
      )
  }, [kind, query])

  return (
    <main className="min-h-screen overflow-x-clip bg-[var(--bg-canvas)] px-3 py-5 text-[var(--text-primary)] sm:px-6 lg:px-10">
      <div className="mx-auto max-w-[1440px]">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0d1421] px-3 py-1.5 text-xs font-bold text-white/70 transition hover:border-[#f5c451]/45 hover:text-[#f5c451]"
        >
          <ArrowLeft className="size-3.5" />
          Back to Lobby
        </Link>

        {/* Luxury Dark-Gold Salon Header */}
        <header className="mt-4 flex flex-wrap items-end justify-between gap-4 rounded-3xl border border-[#f5c451]/25 bg-[radial-gradient(ellipse_at_top_right,rgba(245,196,81,0.16),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(0,231,1,0.1),transparent_52%),#0d1421] p-5 shadow-[0_20px_50px_rgba(0,0,0,0.42)] sm:p-7">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-black tracking-[0.24em] text-[#f5c451] uppercase">
              <Crown className="size-3.5" />
              VIP Salon &amp; Arcade Floor
            </p>
            <h1 className="mt-1.5 text-3xl font-black tracking-tight text-white sm:text-4xl">
              Live Tables
            </h1>
            <p className="mt-2 max-w-2xl text-xs leading-5 text-white/65 sm:text-sm sm:leading-6">
              Mahjong VIP Parlor, VIP Baccarat Squeeze, Three Card Poker, Lightning Dice 1,000× Tower, Ultimate Texas Hold’em, Craps Live, Bac Bo 4-Dice Studio, Lightning Roulette, Blackjack, and Arcade lounges — 100% Virtual Gold Coins.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {crapsLiveGame && (
              <Link
                to={crapsLiveGame.route}
                onClick={() => playSound('click')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#f5c451] to-amber-500 px-4 py-2.5 text-xs font-black text-[#090d14] shadow-[0_0_20px_rgba(245,196,81,0.3)] transition hover:brightness-110"
              >
                <Play className="size-3.5 fill-current" />
                Play Craps Live
              </Link>
            )}
            <span className="rounded-xl border border-[#f5c451]/30 bg-[#f5c451]/10 px-3.5 py-2 font-mono text-xs font-black text-[#f5c451] tabular-nums">
              {games.length} Studios · Virtual GC
            </span>
          </div>
        </header>

        {/* Studio Atmosphere Audio Strip below header */}
        <StudioAtmosphereBanner contextLabel="VIP Salon" className="mt-4" />

        {/* Featured VIP Live Tables Spotlight (Craps Live + Bac Bo + Lightning Roulette) */}
        {spotlightTables.length > 0 && (
          <section
            aria-label="Featured VIP Tables"
            className="mt-5 overflow-hidden rounded-2xl border border-[#f5c451]/30 bg-[radial-gradient(ellipse_at_15%_0%,rgba(245,196,81,0.14),transparent_55%),#0d1421] p-4 shadow-[0_14px_38px_rgba(0,0,0,0.38)]"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-[#f5c451]/50 bg-[#f5c451]/15 px-2.5 py-0.5 text-[10px] font-black tracking-[0.16em] text-[#f5c451] uppercase">
                  <Sparkles className="size-3" />
                  VIP SPOTLIGHT
                </span>
                <h2 className="text-sm font-black tracking-tight text-white sm:text-base">
                  Flagship Live Floor Tables
                </h2>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-white/55">
                <Dices className="size-3.5 text-[#00e701]" />
                Instant Virtual GC Seating
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {spotlightTables.map((game) => {
                const isFeatured =
                  String(game.slug) === 'mahjong-vip' ||
                  String(game.slug) === 'baccarat-squeeze' ||
                  String(game.slug) === 'three-card-poker' ||
                  String(game.slug) === 'lightning-dice' ||
                  String(game.slug) === 'ultimate-holdem'
                return (
                  <Link
                    key={game.slug}
                    to={game.route}
                    onClick={() => playSound('click')}
                    className={`group flex min-w-0 items-center gap-3 rounded-xl border p-2.5 transition ${
                      isFeatured
                        ? 'border-[#f5c451]/65 bg-[linear-gradient(135deg,rgba(245,196,81,0.16),rgba(0,231,1,0.06))] shadow-[0_0_24px_rgba(245,196,81,0.16)]'
                        : 'border-white/10 bg-[#070b12]/90 hover:border-[#f5c451]/45'
                    }`}
                  >
                    <div className="relative h-16 w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#0d1421]">
                      <img
                        src={game.cover}
                        alt={`${game.title} cover`}
                        loading="eager"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      {isFeatured && (
                        <span className="absolute left-1 top-1 rounded bg-[#00e701] px-1 py-[1px] text-[8px] font-black text-[#04180b] uppercase">
                          NEW
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="truncate text-sm font-black text-white group-hover:text-[#f5c451]">
                          {game.title}
                        </h3>
                        <span className="shrink-0 font-mono text-[10px] font-black text-[#00e701] tabular-nums">
                          {game.rtpPct.toFixed(1)}%
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-white/60">
                        {game.subtitle}
                      </p>
                    </div>
                  </Link>
                )
              })}
            </div>
          </section>
        )}

        {/* Search + Filter Controls */}
        <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0d1421]/90 p-3 sm:flex-row sm:items-center">
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-white/10 bg-[#070b12] px-3 py-2.5 focus-within:border-[#f5c451]/60">
            <Search className="size-4 shrink-0 text-white/40" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Craps, Blackjack, Baccarat, Arcade…"
              className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/35"
            />
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Studios' },
                { id: 'tables', label: 'Live Tables' },
                { id: 'arcade', label: 'Arcade' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  playSound('click')
                  setKind(tab.id)
                }}
                className={`rounded-lg px-3.5 py-2 text-xs font-extrabold transition ${
                  kind === tab.id
                    ? 'bg-[#f5c451] text-[#090d14] shadow-sm'
                    : 'bg-white/5 text-white/65 hover:bg-white/10 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Grid */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {games.map((game) => (
            <TableStudioCard key={game.slug} game={game} />
          ))}
        </div>

        {games.length === 0 && (
          <p className="mt-10 rounded-2xl border border-dashed border-white/15 bg-[#0d1421]/60 py-14 text-center text-sm text-white/55">
            No table or arcade studio matches that search.
          </p>
        )}

        <footer className="mt-12 border-t border-white/10 py-6 text-center text-xs text-white/45">
          100% Virtual Gold Coins (GC) · Provably-Fair Entertainment Studio · Zero Cash Value.
        </footer>
      </div>
    </main>
  )
}

export default LiveTablesPage
