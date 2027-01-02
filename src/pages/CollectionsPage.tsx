import { useMemo } from 'react'
import { ArrowLeft, ArrowRight, Boxes, Crown, Heart, Package, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import { playSound } from '../core/audio'
import { catalog } from '../core/catalog'
import { formatCredits } from '../core/format'
import { useWalletStore } from '../core/walletStore'
import type { GameSlug } from '../core/types'

const panel =
  'rounded-2xl border border-white/10 bg-[#0d1421]/90 p-4 shadow-[0_12px_32px_rgba(0,0,0,0.34)] sm:p-5'

export default function CollectionsPage() {
  const favorites = useWalletStore((state) => state.favorites)
  const inventory = useWalletStore((state) => state.caseInventory)
  const toggleFavorite = useWalletStore((state) => state.toggleFavorite)

  const featured = useMemo(
    () =>
      catalog
        .filter((game) => favorites.includes(game.slug))
        .concat(catalog.filter((game) => !favorites.includes(game.slug)).slice(0, 6)),
    [favorites],
  )

  const totalStashValueGc = useMemo(
    () => inventory.reduce((sum, drop) => sum + (drop.value ?? 0), 0),
    [inventory],
  )

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 overflow-x-clip px-3 py-6 text-[var(--text-primary)] sm:px-6 sm:py-8">
      <div>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0d1421] px-3 py-1.5 text-xs font-bold text-white/70 transition hover:border-[#f5c451]/45 hover:text-[#f5c451]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Lobby
        </Link>
      </div>

      {/* Luxury Dark-Gold Collection Room Hero */}
      <header className="rounded-3xl border border-[#f5c451]/25 bg-[radial-gradient(ellipse_at_top_right,rgba(245,196,81,0.16),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(0,231,1,0.08),transparent_55%),#0d1421] p-5 shadow-[0_20px_50px_rgba(0,0,0,0.42)] sm:p-7">
        <p className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.24em] text-[#f5c451]">
          <Crown className="h-3.5 w-3.5" />
          VIP Collection Vault
        </p>
        <h1 className="mt-2 text-2xl font-black tracking-tight text-white sm:text-4xl">
          Your Games, Cases &amp; Armory Drops
        </h1>
        <p className="mt-2 max-w-2xl text-xs leading-5 text-white/65 sm:text-sm sm:leading-6">
          Curate your favorite floor cabinets and track every Virtual GC skin drop, rarity pull, and collector reveal stored in your local vault.
        </p>
      </header>

      {/* Telemetry Summary Strip */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        <div className={panel}>
          <Heart className="h-5 w-5 text-rose-400" />
          <div className="mt-3 font-mono text-2xl font-black text-white tabular-nums">
            {favorites.length}
          </div>
          <div className="text-xs font-semibold text-white/55">Pinned Favorites</div>
        </div>
        <div className={panel}>
          <Boxes className="h-5 w-5 text-[#00e701]" />
          <div className="mt-3 font-mono text-2xl font-black text-white tabular-nums">
            {inventory.length}
          </div>
          <div className="text-xs font-semibold text-white/55">Armory Collection Drops</div>
        </div>
        <div className={panel}>
          <Sparkles className="h-5 w-5 text-[#f5c451]" />
          <div className="mt-3 font-mono text-2xl font-black text-[#f5c451] tabular-nums">
            {formatCredits(totalStashValueGc)}
          </div>
          <div className="text-xs font-semibold text-white/55">Total Vault Value</div>
        </div>
      </section>

      {/* Curated Showcase Grid */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#f5c451]" />
            <h2 className="text-base font-black tracking-tight text-white sm:text-lg">
              Pinned &amp; Featured Cabinets
            </h2>
          </div>
          <Link
            to="/slots-lobby"
            className="inline-flex items-center gap-1 text-xs font-bold text-[#f5c451] hover:underline"
          >
            Explore All Slots
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {featured.map((game, index) => {
            const pinned = favorites.includes(game.slug)
            return (
              <article
                className="group overflow-hidden rounded-2xl border border-white/10 bg-[#0d1421] shadow-[0_10px_28px_rgba(0,0,0,0.34)] transition hover:-translate-y-0.5 hover:border-[#f5c451]/55"
                key={game.slug}
              >
                <div className="relative aspect-[16/9] overflow-hidden bg-[#070b12]">
                  <Link to={game.route} onClick={() => playSound('click')} className="block h-full w-full">
                    <img
                      src={game.cover}
                      alt={`${game.title} cover`}
                      loading={index < 3 ? 'eager' : 'lazy'}
                      className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#070b12]/95 via-[#070b12]/30 to-transparent" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      playSound('click')
                      toggleFavorite(game.slug as GameSlug)
                    }}
                    aria-label={pinned ? `Unpin ${game.title}` : `Pin ${game.title}`}
                    className="absolute right-3 top-3 rounded-full border border-white/15 bg-[#070b12]/80 p-2 text-white backdrop-blur transition hover:border-[#f5c451]/60 hover:text-[#f5c451]"
                  >
                    <Heart className={`h-4 w-4 ${pinned ? 'fill-[#f5c451] text-[#f5c451]' : ''}`} />
                  </button>
                  <div className="pointer-events-none absolute bottom-3 left-4 right-4">
                    <span className="rounded-full border border-[#f5c451]/35 bg-[#070b12]/80 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-[#f5c451]">
                      {game.category}
                    </span>
                    <h3 className="mt-1 truncate text-base font-black text-white">{game.title}</h3>
                  </div>
                </div>
                <div className="space-y-2 p-4">
                  <p className="line-clamp-2 text-xs leading-5 text-white/60">{game.subtitle}</p>
                  <div className="flex items-center justify-between border-t border-white/5 pt-2 text-[11px]">
                    <span className="font-mono font-bold text-[#00e701] tabular-nums">
                      RTP {game.rtpPct.toFixed(1)}%
                    </span>
                    <Link
                      to={game.route}
                      className="inline-flex items-center gap-1 font-extrabold text-[#f5c451] hover:underline"
                    >
                      Launch
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      </section>

      {/* Case & Pack Armory Shelf */}
      <section>
        <div className="mb-3 flex items-center gap-2">
          <Package className="h-4 w-4 text-[#f5c451]" />
          <h2 className="text-base font-black tracking-tight text-white sm:text-lg">
            Case &amp; Pack Armory Shelf
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Link
            to="/cases"
            onClick={() => playSound('click')}
            className="group overflow-hidden rounded-2xl border border-[#f5c451]/30 bg-[#0d1421] transition hover:border-[#f5c451]/70"
          >
            <div className="relative h-36 w-full overflow-hidden bg-[#070b12]">
              <img
                src="/assets/games/covers/cases.webp"
                alt="CS2 Vault Cases cover"
                loading="eager"
                className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0d1421] via-transparent to-transparent" />
            </div>
            <div className="p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-black text-white group-hover:text-[#f5c451]">CS2 Vault Cases</h3>
                <ArrowRight className="h-4 w-4 text-[#f5c451] transition-transform group-hover:translate-x-0.5" />
              </div>
              <p className="mt-1 text-xs leading-5 text-white/60">
                Unbox tiered armory cases, compare drop weights, and build your Virtual GC skin vault.
              </p>
            </div>
          </Link>

          <Link
            to="/packs"
            onClick={() => playSound('click')}
            className="group overflow-hidden rounded-2xl border border-[#00e701]/25 bg-[#0d1421] transition hover:border-[#00e701]/60"
          >
            <div className="relative h-36 w-full overflow-hidden bg-[#070b12]">
              <img
                src="/assets/games/covers/packs.webp"
                alt="Collector Packs cover"
                loading="eager"
                className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0d1421] via-transparent to-transparent" />
            </div>
            <div className="p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-black text-white group-hover:text-[#00e701]">Collector Packs</h3>
                <ArrowRight className="h-4 w-4 text-[#00e701] transition-transform group-hover:translate-x-0.5" />
              </div>
              <p className="mt-1 text-xs leading-5 text-white/60">
                Rip high-rarity pack reveals and archive every provably-fair pull in your showcase.
              </p>
            </div>
          </Link>
        </div>
      </section>

      {/* Drop History */}
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-black text-white sm:text-lg">Recent Drop History</h2>
          <Link
            to="/inventory"
            className="inline-flex items-center gap-1 text-xs font-bold text-[#f5c451] hover:underline"
          >
            Full Armory Stash
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
        <div className="mt-4 divide-y divide-white/5">
          {inventory
            .slice()
            .reverse()
            .slice(0, 8)
            .map((drop) => (
              <div className="flex items-center justify-between gap-3 py-3" key={drop.id}>
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-white">
                    {drop.label ?? drop.caseId}
                  </div>
                  <div className="text-[11px] text-white/50">
                    {drop.rarity ?? 'Standard'} · {new Date(drop.createdAt).toLocaleDateString()}
                  </div>
                </div>
                <div className="shrink-0 font-mono text-sm font-black text-[#f5c451] tabular-nums">
                  {formatCredits(drop.value ?? 0)}
                </div>
              </div>
            ))}
          {inventory.length === 0 && (
            <div className="py-6 text-xs text-white/50">
              No drops yet. Open a CS2 Case or Pack to populate your showcase.
            </div>
          )}
        </div>
      </section>
    </main>
  )
}
