import { useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Crosshair,
  Heart,
  Package,
  Play,
  Search,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { playSound } from '../core/audio'
import { catalog, catalogBySlug } from '../core/catalog'
import { walletStore } from '../core/walletStore'
import type { GameCatalogEntry } from '../core/types'

const CS2_SPOTLIGHT_SLUGS = [
  'skin-jackpot',
  'skin-coinflip',
  'case-battles',
  'skin-roulette',
  'cases',
  'upgrader',
  'roll',
  'packs',
  'diceduels',
] as const

const CS2_SET: ReadonlySet<string> = new Set(CS2_SPOTLIGHT_SLUGS)

const ORIGINALS_PRIORITY_ORDER = [
  'derby-live',
  'skin-jackpot',
  'skin-coinflip',
  'case-battles',
  'skin-roulette',
  'sky-blimp',
  'pulse-markets',
  'leverage-arena',
  'crazy-pachinko',
  'mega-ball',
  'stock-market-live',
  'cases',
  'upgrader',
  'roll',
  'crash',
  'mines',
  'limbo',
  'dice',
] as const

const ORIGINALS_PRIORITY_RANK: ReadonlyMap<string, number> = new Map(
  ORIGINALS_PRIORITY_ORDER.map((slug, idx) => [slug, idx]),
)

function OriginalsCard({ game }: { game: GameCatalogEntry }) {
  const favorite = walletStore((state) => state.favorites.includes(game.slug))
  const toggleFavorite = walletStore((state) => state.toggleFavorite)
  const isNew = Boolean(game.isNew || game.badge === 'NEW' || String(game.slug) === 'skin-roulette')
  const isCs2 = CS2_SET.has(game.slug)

  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0d1421] shadow-[0_10px_28px_rgba(0,0,0,0.34)] transition duration-300 hover:-translate-y-1 hover:border-[#f5c451]/60 hover:shadow-[0_18px_40px_rgba(245,196,81,0.14)]">
      <Link to={game.route} onClick={() => playSound('click')} className="block flex-1">
        <div className="relative aspect-[4/3] overflow-hidden bg-[#070b12]">
          <img
            src={game.cover}
            alt={`${game.title} cover`}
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
            <span
              className={`rounded-full border px-2 py-0.5 text-[9px] font-bold tracking-[0.14em] uppercase backdrop-blur-md ${
                isCs2
                  ? 'border-[#f5c451]/45 bg-[#070b12]/80 text-[#f5c451]'
                  : 'border-[#00e701]/40 bg-[#070b12]/80 text-[#6ee7b7]'
              }`}
            >
              {isCs2 ? 'CS2 Arena' : 'Original'}
            </span>
          </div>

          <button
            type="button"
            aria-label={`${favorite ? 'Remove' : 'Add'} ${game.title} favorite`}
            onClick={(event) => {
              event.preventDefault()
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
        <span className="truncate font-semibold capitalize text-white/50">{game.engine} engine</span>
        <span className="shrink-0 font-mono font-black text-[#f5c451] tabular-nums">
          {game.rtpPct.toFixed(1)}% RTP
        </span>
      </div>
    </article>
  )
}

export function OriginalsPage() {
  const [query, setQuery] = useState('')
  const [engine, setEngine] = useState('all')

  const cs2Spotlight = useMemo(
    () => CS2_SPOTLIGHT_SLUGS.map((slug) => catalogBySlug[slug]).filter(Boolean),
    [],
  )

  const allOriginals = useMemo(
    () =>
      catalog
        .filter((game) => game.category === 'originals' || String(game.slug) === 'skin-roulette')
        .sort(
          (a, b) =>
            (ORIGINALS_PRIORITY_RANK.get(a.slug) ?? 999) -
            (ORIGINALS_PRIORITY_RANK.get(b.slug) ?? 999),
        ),
    [],
  )

  const engines = useMemo(
    () => [...new Set(allOriginals.map((game) => game.engine))],
    [allOriginals],
  )

  const games = useMemo(() => {
    const q = query.trim().toLowerCase()
    return allOriginals.filter((game) => {
      if (engine === 'cs2' && !CS2_SET.has(game.slug)) return false
      if (engine !== 'all' && engine !== 'cs2' && game.engine !== engine) return false
      if (!q) return true
      return `${game.title} ${game.subtitle} ${game.engine} ${game.aliases.join(' ')}`
        .toLowerCase()
        .includes(q)
    })
  }, [allOriginals, engine, query])

  const skinRouletteGame = catalogBySlug['skin-roulette']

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

        {/* Luxury Dark-Gold Hero */}
        <header className="mt-4 flex flex-wrap items-end justify-between gap-4 rounded-3xl border border-[#f5c451]/25 bg-[radial-gradient(ellipse_at_top_right,rgba(245,196,81,0.14),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(0,231,1,0.1),transparent_55%),#0d1421] p-5 shadow-[0_20px_50px_rgba(0,0,0,0.42)] sm:p-7">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-black tracking-[0.24em] text-[#f5c451] uppercase">
              <Sparkles className="size-3.5" />
              GamPo Signature Studio
            </p>
            <h1 className="mt-1.5 text-3xl font-black tracking-tight text-white sm:text-4xl">
              Originals &amp; CS2 Arena
            </h1>
            <p className="mt-2 max-w-2xl text-xs leading-5 text-white/65 sm:text-sm sm:leading-6">
              Provably-fair instant rounds, high-voltage multiplier curves, and CS2 Skin Roulette &amp; Case Unboxing arenas powered by Virtual Gold Coins (GC).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {skinRouletteGame && (
              <Link
                to={skinRouletteGame.route}
                onClick={() => playSound('click')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#f5c451] to-amber-500 px-4 py-2.5 text-xs font-black text-[#090d14] shadow-[0_0_20px_rgba(245,196,81,0.3)] transition hover:brightness-110"
              >
                <Play className="size-3.5 fill-current" />
                Play Skin Roulette
              </Link>
            )}
            <div className="rounded-xl border border-[#f5c451]/30 bg-[#f5c451]/10 px-3.5 py-2 text-right">
              <p className="font-mono text-[11px] font-black tracking-[0.14em] text-[#f5c451] uppercase tabular-nums">
                {allOriginals.length} Originals
              </p>
              <p className="text-[10px] font-semibold text-white/60">100% Virtual GC</p>
            </div>
          </div>
        </header>

        {/* CS2 Unboxing & Skin Roulette Spotlight Band */}
        {cs2Spotlight.length > 0 && (
          <section
            aria-label="CS2 Arena Flagships"
            className="mt-5 overflow-hidden rounded-2xl border border-[#f5c451]/30 bg-[radial-gradient(ellipse_at_12%_0%,rgba(245,196,81,0.14),transparent_52%),radial-gradient(ellipse_at_90%_100%,rgba(192,132,252,0.12),transparent_52%),#0d1421] p-4 shadow-[0_14px_38px_rgba(0,0,0,0.38)]"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-[#f5c451]/50 bg-[#f5c451]/15 px-2.5 py-0.5 text-[10px] font-black tracking-[0.16em] text-[#f5c451] uppercase">
                  <Package className="size-3" />
                  CS2 ARENA
                </span>
                <h2 className="text-sm font-black tracking-tight text-white sm:text-base">
                  Skin Jackpot, Coinflip, Case Battles, Skin Roulette &amp; Upgrader
                </h2>
              </div>
              <Link
                to="/inventory"
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#070b12] px-2.5 py-1.5 text-[11px] font-bold text-[#f5c451] transition hover:border-[#f5c451]/50"
              >
                <Crosshair className="size-3" />
                Open Stash
                <ArrowRight className="size-3" />
              </Link>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {cs2Spotlight.map((game) => {
                const isFeatured =
                  String(game.slug) === 'skin-jackpot' ||
                  String(game.slug) === 'skin-coinflip' ||
                  String(game.slug) === 'skin-roulette'
                return (
                  <Link
                    key={game.slug}
                    to={game.route}
                    onClick={() => playSound('click')}
                    className={`group flex min-w-0 items-center gap-3 rounded-xl border p-2.5 transition ${
                      isFeatured
                        ? 'border-[#f5c451]/60 bg-[linear-gradient(135deg,rgba(245,196,81,0.14),rgba(0,231,1,0.06))] shadow-[0_0_24px_rgba(245,196,81,0.15)]'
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

        {/* Filter & Search Bar */}
        <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0d1421]/90 p-3 sm:flex-row sm:items-center">
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-white/10 bg-[#070b12] px-3 py-2.5 focus-within:border-[#f5c451]/60">
            <Search className="size-4 shrink-0 text-white/40" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search Originals & CS2 Arena…"
              className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/35"
            />
          </label>
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:pb-0">
            <SlidersHorizontal className="size-4 shrink-0 text-[#f5c451]" />
            {['all', 'cs2', ...engines].map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  playSound('click')
                  setEngine(item)
                }}
                className={`shrink-0 rounded-lg px-3 py-2 text-xs font-extrabold capitalize transition ${
                  engine === item
                    ? 'bg-[#f5c451] text-[#090d14] shadow-sm'
                    : 'bg-white/5 text-white/65 hover:bg-white/10 hover:text-white'
                }`}
              >
                {item === 'cs2' ? 'CS2 Arena' : item}
              </button>
            ))}
          </div>
        </div>

        {/* Originals Grid */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {games.map((game) => (
            <OriginalsCard key={game.slug} game={game} />
          ))}
        </div>

        {games.length === 0 && (
          <div className="mt-10 rounded-2xl border border-dashed border-white/15 bg-[#0d1421]/60 py-14 text-center text-sm text-white/55">
            No original matches that search.
          </div>
        )}

        <footer className="mt-12 border-t border-white/10 py-6 text-center text-xs text-white/45">
          100% Virtual Gold Coins (GC) · Provably-Fair Entertainment Studio · Zero Cash Value.
        </footer>
      </div>
    </main>
  )
}

export default OriginalsPage
