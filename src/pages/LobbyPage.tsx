import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Backpack,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crown,
  Dices,
  Flame,
  Gamepad2,
  Layers3,
  LayoutGrid,
  Package,
  Pin,
  Search,
  Sparkles,
  Trophy,
  Tv,
  WandSparkles,
  X,
  type LucideIcon,
} from 'lucide-react'
import { GAME_CATALOG, catalogBySlug, type CatalogEntry } from '../core/catalog'
import { formatCredits } from '../core/format'
import { walletStore } from '../core/walletStore'
import { GamePortraitCard } from '../ui/GamePortraitCard'
import { LiveBetsTable } from '../ui/LiveBetsTable'
import { LiveWinsTicker } from '../ui/LiveWinsTicker'
import { PracticeJackpotBar } from '../ui/PracticeJackpotBar'
import type { GameCatalogEntry, LedgerEntry } from '../core/types'

type LobbyFilter =
  | 'all'
  | 'live-shows'
  | 'anime-slots'
  | 'originals'
  | 'slots'
  | 'tables'
  | 'cases'
  | 'arcade'
  | 'showcases'

const FILTER_TABS: Array<{
  id: LobbyFilter
  label: string
  icon: LucideIcon
  studioAccent?: boolean
  animeAccent?: boolean
}> = [
  { id: 'all', label: 'Lobby', icon: LayoutGrid },
  { id: 'live-shows', label: 'Live Game Shows', icon: Tv, studioAccent: true },
  { id: 'anime-slots', label: 'Anime Slots', icon: WandSparkles, animeAccent: true },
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

const LIVE_GAME_SHOW_SLUGS = [
  'pulse-markets',
  'crazy-pachinko',
  'mega-ball',
  'dragon-tiger',
  'stock-market-live',
  'metropolis-tycoon',
  'bankers-vault',
  'funky-disco',
  'aviator-jetx',
  'crazy-wheel',
  'lightning-roulette',
  'bonus-battles',
  'leverage-arena',
] as const

const LIVE_GAME_SHOW_SLUG_SET: ReadonlySet<string> = new Set(LIVE_GAME_SHOW_SLUGS)
const LIVE_GAME_SHOW_RANK: ReadonlyMap<string, number> = new Map(
  LIVE_GAME_SHOW_SLUGS.map((slug, idx) => [slug, idx]),
)

const ANIME_SLOT_SLUGS = [
  'celestial-princess',
  'moonlight-trinity',
] as const

const ANIME_SLOT_SLUG_SET: ReadonlySet<string> = new Set(ANIME_SLOT_SLUGS)
const ANIME_SLOT_RANK: ReadonlyMap<string, number> = new Map(
  ANIME_SLOT_SLUGS.map((slug, idx) => [slug, idx]),
)

function matchesFilter(game: GameCatalogEntry, filter: LobbyFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'live-shows') return LIVE_GAME_SHOW_SLUG_SET.has(game.slug)
  if (filter === 'anime-slots') return ANIME_SLOT_SLUG_SET.has(game.slug)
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

interface BigHitEntry {
  id: string
  slug: string
  player: string
  multiplier: number
  payoutGc: number
  isPlayer: boolean
  tag: string
}

const NEW_FLAGSHIP_SLUGS = [
  'pulse-markets',
  'celestial-princess',
  'moonlight-trinity',
  'crazy-pachinko',
  'mega-ball',
  'dragon-tiger',
  'stock-market-live',
  'metropolis-tycoon',
  'bankers-vault',
  'funky-disco',
  'aviator-jetx',
  'bonus-battles',
  'crazy-wheel',
  'leverage-arena',
  'lightning-roulette',
] as const

const SEEDED_BIG_HITS: readonly BigHitEntry[] = [
  { id: 'seed-pulse', slug: 'pulse-markets', player: 'Kuroha', multiplier: 18.4, payoutGc: 9_200, isPlayer: false, tag: '10× MOON' },
  { id: 'seed-celestial', slug: 'celestial-princess', player: 'Hana', multiplier: 500.0, payoutGc: 25_000, isPlayer: false, tag: '500× HEART' },
  { id: 'seed-moonlight', slug: 'moonlight-trinity', player: 'Sora', multiplier: 240.0, payoutGc: 12_000, isPlayer: false, tag: 'TRINITY FS' },
  { id: 'seed-pachinko', slug: 'crazy-pachinko', player: 'Ren', multiplier: 400.0, payoutGc: 20_000, isPlayer: false, tag: 'DOUBLE DROP' },
  { id: 'seed-megaball', slug: 'mega-ball', player: 'Chloe', multiplier: 100.0, payoutGc: 10_000, isPlayer: false, tag: '100× MEGA' },
  { id: 'seed-dragontiger', slug: 'dragon-tiger', player: 'Kenji', multiplier: 51.0, payoutGc: 5_100, isPlayer: false, tag: 'SUITED TIE' },
  { id: 'seed-stockmarket', slug: 'stock-market-live', player: 'Bull', multiplier: 185.0, payoutGc: 9_250, isPlayer: false, tag: 'BULL RUN' },
  { id: 'seed-metropolis', slug: 'metropolis-tycoon', player: 'Midas', multiplier: 640.0, payoutGc: 32_000, isPlayer: false, tag: '4-ROLLS' },
  { id: 'seed-bankers', slug: 'bankers-vault', player: 'Elena', multiplier: 320.0, payoutGc: 16_000, isPlayer: false, tag: 'NO DEAL' },
  { id: 'seed-funky', slug: 'funky-disco', player: 'Groove', multiplier: 480.0, payoutGc: 24_000, isPlayer: false, tag: 'VIP DISCO' },
  { id: 'seed-aviator', slug: 'aviator-jetx', player: 'Maverick', multiplier: 195.4, payoutGc: 9_770, isPlayer: false, tag: 'MACH 10' },
  { id: 'seed-bonus-battles', slug: 'bonus-battles', player: 'Kael', multiplier: 245.0, payoutGc: 12_250, isPlayer: false, tag: 'PVP SWEEP' },
  { id: 'seed-lightning', slug: 'lightning-roulette', player: 'Zara', multiplier: 500.0, payoutGc: 15_000, isPlayer: false, tag: '500× STRIKE' },
  { id: 'seed-gates', slug: 'gates-ascent', player: 'Orion', multiplier: 148.5, payoutGc: 7_425, isPlayer: false, tag: 'ORB 50×' },
  { id: 'seed-wanted', slug: 'wanted-revelation', player: 'Vesper', multiplier: 215.0, payoutGc: 10_750, isPlayer: false, tag: 'DUEL VS' },
  { id: 'seed-crazy-wheel', slug: 'crazy-wheel', player: 'Nyx', multiplier: 180.0, payoutGc: 9_000, isPlayer: false, tag: 'SHOWDOWN' },
  { id: 'seed-leverage', slug: 'leverage-arena', player: 'Vex', multiplier: 124.6, payoutGc: 6_230, isPlayer: false, tag: '1000× PERP' },
  { id: 'seed-phoenix', slug: 'phoenix-megaways', player: 'Kairo', multiplier: 92.4, payoutGc: 4_620, isPlayer: false, tag: 'MEGAWAYS' },
  { id: 'seed-samurai', slug: 'blue-samurai', player: 'Lyra', multiplier: 74.0, payoutGc: 3_700, isPlayer: false, tag: 'xSPLIT 4×' },
  { id: 'seed-crash', slug: 'crash', player: 'Nova', multiplier: 42.8, payoutGc: 4_280, isPlayer: false, tag: 'CASHOUT' },
  { id: 'seed-vault', slug: 'vault-rush', player: 'Atlas', multiplier: 120.0, payoutGc: 6_000, isPlayer: false, tag: 'HOLD & WIN' },
  { id: 'seed-roll', slug: 'roll', player: 'Juno', multiplier: 14.0, payoutGc: 2_800, isPlayer: false, tag: 'GREEN 0' },
  { id: 'seed-plinko', slug: 'plinko', player: 'Riven', multiplier: 130.0, payoutGc: 6_500, isPlayer: false, tag: 'EDGE BIN' },
]

function extractPlayerBigHits(history: LedgerEntry[]): BigHitEntry[] {
  const hits: BigHitEntry[] = []
  for (let i = history.length - 1; i >= 0 && hits.length < 4; i -= 1) {
    const entry = history[i]
    if (entry.kind !== 'return' || !entry.game || entry.amount <= 0) continue

    let mult = Number(entry.meta?.multiplier ?? 0)
    if (!Number.isFinite(mult) || mult <= 0) {
      for (let j = i - 1; j >= Math.max(0, i - 6); j -= 1) {
        const prev = history[j]
        if (prev.kind === 'stake' && prev.game === entry.game && prev.amount < 0) {
          mult = Math.round((entry.amount / Math.abs(prev.amount)) * 100) / 100
          break
        }
      }
    }

    if (mult >= 3 || entry.amount >= 100) {
      hits.push({
        id: `you-${entry.id}`,
        slug: entry.game,
        player: 'You',
        multiplier: mult > 0 ? mult : 1,
        payoutGc: Math.round(entry.amount * 100) / 100,
        isPlayer: true,
        tag: 'YOUR HIT',
      })
    }
  }
  return hits
}

function PracticeBigHitShowcase({ history }: { history: LedgerEntry[] }) {
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const [rotationSlot, setRotationSlot] = useState(() => Math.floor(Date.now() / 6000) % SEEDED_BIG_HITS.length)

  useEffect(() => {
    const timer = window.setInterval(() => {
      setRotationSlot((prev) => (prev + 1) % SEEDED_BIG_HITS.length)
    }, reducedMotion ? 12000 : 6000)
    return () => window.clearInterval(timer)
  }, [reducedMotion])

  const entries = useMemo(() => {
    const playerHits = extractPlayerBigHits(history)
    const rotatedSeeds = [
      ...SEEDED_BIG_HITS.slice(rotationSlot),
      ...SEEDED_BIG_HITS.slice(0, rotationSlot),
    ]
    return [...playerHits, ...rotatedSeeds].slice(0, 8)
  }, [history, rotationSlot])

  return (
    <section
      aria-label="Live Practice Big-Hit Showcase"
      className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/90 p-3.5 shadow-[var(--shadow-sm)]"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/40 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-black tracking-[0.15em] text-emerald-300 uppercase">
            <Flame className="h-3 w-3 text-amber-400" />
            Practice Big Hits
          </span>
          <span className="text-xs font-semibold text-[var(--text-secondary)]">
            High-multiplier floor highlights &amp; your live session wins
          </span>
        </div>
        <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
          100% Virtual GC
        </span>
      </div>

      <div className="no-scrollbar flex items-stretch gap-2.5 overflow-x-auto pb-0.5">
        {entries.map((hit) => {
          const game = catalogBySlug[hit.slug]
          if (!game) return null
          return (
            <Link
              key={hit.id}
              to={game.route}
              className={`group flex w-[212px] shrink-0 items-center gap-2.5 rounded-xl border p-2 transition ${
                hit.isPlayer
                  ? 'border-amber-400/60 bg-[linear-gradient(135deg,rgba(245,158,11,0.16),rgba(16,185,129,0.08))] shadow-[0_0_16px_rgba(245,158,11,0.16)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)]/90 hover:border-[var(--accent-primary)]/45 hover:bg-[var(--bg-surface)]'
              }`}
            >
              <img
                src={game.cover}
                alt=""
                loading="lazy"
                className="h-12 w-9 shrink-0 rounded-md bg-[var(--bg-panel)] object-cover transition-transform duration-200 group-hover:scale-105"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1 truncate text-[11px] font-extrabold text-[var(--text-primary)]">
                    {hit.isPlayer && <Crown className="h-3 w-3 shrink-0 text-amber-300" />}
                    <span className="truncate">{game.title}</span>
                  </span>
                  <span className="shrink-0 rounded bg-amber-400/18 px-1.5 py-0.5 font-mono text-[10px] font-black text-amber-300 tabular-nums">
                    {hit.multiplier.toFixed(hit.multiplier >= 100 ? 0 : 1)}×
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-1">
                  <span className="truncate text-[10px] font-semibold text-[var(--text-muted)]">
                    {hit.player} · {hit.tag}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] font-black text-[var(--accent-primary)] tabular-nums">
                  +{formatCredits(hit.payoutGc)}
                </p>
              </div>
            </Link>
          )
        })}
      </div>
    </section>
  )
}

function NewStudioFlagshipsRail({ games }: { games: CatalogEntry[] }) {
  if (games.length === 0) return null

  return (
    <section
      aria-label="New Studio Flagships"
      className="mt-5 overflow-hidden rounded-2xl border border-emerald-400/30 bg-[radial-gradient(ellipse_at_15%_0%,rgba(0,231,1,0.12),transparent_52%),radial-gradient(ellipse_at_85%_100%,rgba(245,166,35,0.1),transparent_55%),var(--bg-panel)] p-4 shadow-[0_14px_38px_rgba(0,0,0,0.42)]"
    >
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/50 bg-emerald-500/18 px-2.5 py-0.5 text-[10px] font-black tracking-[0.16em] text-emerald-300 uppercase shadow-[0_0_12px_rgba(16,185,129,0.28)]">
            <Sparkles className="h-3 w-3" />
            NEW
          </span>
          <h2 className="text-base font-black tracking-tight text-[var(--text-primary)] sm:text-lg">
            New Flagships &amp; Live Game Shows
          </h2>
          <span className="rounded-md bg-[var(--bg-canvas)]/90 px-2 py-0.5 text-[11px] font-bold text-emerald-300 tabular-nums">
            {games.length} Launches
          </span>
        </div>
        <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
          Fresh flagship mechanics · 100% Virtual GC
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {games.map((game) => (
          <Link
            key={game.slug}
            to={game.route}
            className="gampo-card-lift group relative flex min-w-0 items-stretch gap-3 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 p-2.5 transition hover:border-emerald-400/60"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full opacity-20 blur-2xl transition-opacity duration-300 group-hover:opacity-40"
              style={{ backgroundColor: game.accent }}
            />

            <div className="relative h-[106px] w-[78px] shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[var(--bg-surface)]">
              <img
                src={game.cover}
                alt={`${game.title} cover`}
                loading="eager"
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
              <span className="absolute left-1 top-1 rounded bg-emerald-500/90 px-1.5 py-0.5 text-[8px] font-black tracking-wider text-[#041d08] uppercase shadow">
                NEW
              </span>
            </div>

            <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-between py-0.5">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: game.accent }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-[10px] font-extrabold tracking-wider text-[var(--text-muted)] uppercase">
                    {game.category}
                  </span>
                </div>
                <h3 className="mt-1 truncate text-sm font-black leading-tight text-[var(--text-primary)] transition-colors group-hover:text-[var(--accent-primary)]">
                  {game.title}
                </h3>
                <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[var(--text-secondary)]">
                  {game.subtitle}
                </p>
              </div>

              <div className="mt-2 flex items-center justify-between gap-1.5 text-[10px] font-extrabold tabular-nums">
                <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-amber-300">
                  {game.maxWin ? `Max ${game.maxWin}` : `${game.rtpPct.toFixed(1)}% RTP`}
                </span>
                <span className="inline-flex items-center gap-0.5 text-emerald-300 transition-transform group-hover:translate-x-0.5">
                  Play
                  <ArrowRight className="h-3 w-3" />
                </span>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </section>
  )
}

function AnimeSlotsSpotlight({ games }: { games: CatalogEntry[] }) {
  if (games.length === 0) return null

  return (
    <section
      aria-label="Anime Slots Flagships"
      className="mt-7 overflow-hidden rounded-2xl border border-fuchsia-400/35 bg-[radial-gradient(ellipse_at_12%_0%,rgba(244,114,182,0.18),transparent_52%),radial-gradient(ellipse_at_88%_100%,rgba(168,85,247,0.18),transparent_55%),var(--bg-panel)] p-4 shadow-[0_14px_38px_rgba(0,0,0,0.42)]"
    >
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-fuchsia-400/50 bg-fuchsia-500/18 px-2.5 py-0.5 text-[10px] font-black tracking-[0.16em] text-fuchsia-200 uppercase shadow-[0_0_12px_rgba(232,121,249,0.28)]">
            <WandSparkles className="h-3 w-3" />
            ANIME SLOTS
          </span>
          <h2 className="text-base font-black tracking-tight text-[var(--text-primary)] sm:text-lg">
            Anime Flagship Slots
          </h2>
          <span className="rounded-md bg-[var(--bg-canvas)]/90 px-2 py-0.5 text-[11px] font-bold text-fuchsia-300 tabular-nums">
            {games.length} New Worlds
          </span>
        </div>
        <Link
          to="/slots-lobby"
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          All Slots
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
        {games.map((game) => (
          <Link
            key={game.slug}
            to={game.route}
            className="gampo-card-lift group relative flex min-w-0 items-stretch gap-4 overflow-hidden rounded-xl border border-fuchsia-400/25 bg-[var(--bg-canvas)]/90 p-3 transition hover:border-fuchsia-400/65"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full opacity-25 blur-3xl transition-opacity duration-300 group-hover:opacity-45"
              style={{ backgroundColor: game.accent }}
            />

            <div className="relative h-[126px] w-[94px] shrink-0 overflow-hidden rounded-lg border border-white/15 bg-[var(--bg-surface)]">
              <img
                src={game.cover}
                alt={`${game.title} cover`}
                loading="eager"
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
              <span className="absolute left-1.5 top-1.5 rounded bg-fuchsia-500/90 px-1.5 py-0.5 text-[8px] font-black tracking-wider text-white uppercase shadow">
                NEW
              </span>
            </div>

            <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-between py-0.5">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: game.accent }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-[10px] font-extrabold tracking-wider text-fuchsia-300/90 uppercase">
                    {game.mechanicLabel ?? 'Anime Slot'}
                  </span>
                </div>
                <h3 className="mt-1 truncate text-base font-black leading-tight text-[var(--text-primary)] transition-colors group-hover:text-fuchsia-200">
                  {game.title}
                </h3>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {game.subtitle}
                </p>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-extrabold tabular-nums">
                <div className="flex items-center gap-1.5">
                  <span className="rounded bg-amber-400/15 px-2 py-0.5 text-amber-300">
                    Max {game.maxWin ?? `${game.maxMult?.toLocaleString('en-US')}×`}
                  </span>
                  <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                    {game.rtpPct.toFixed(1)}% RTP
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 text-fuchsia-300 transition-transform group-hover:translate-x-0.5">
                  Play Slot
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </section>
  )
}

export function LobbyPage() {
  const pinnedGames = walletStore((s) => s.pinnedGames)
  const inventoryCount = walletStore((s) => s.caseInventory.length)
  const history = walletStore((s) => s.history)

  const [filter, setFilter] = useState<LobbyFilter>('all')
  const [query, setQuery] = useState('')

  const pinnedEntries = useMemo(
    () => pinnedGames.map((slug) => catalogBySlug[slug]).filter(Boolean),
    [pinnedGames],
  )

  const newStudioFlagships = useMemo(
    () => NEW_FLAGSHIP_SLUGS.map((slug) => catalogBySlug[slug]).filter(Boolean),
    [],
  )

  const liveGameShows = useMemo(
    () =>
      LIVE_GAME_SHOW_SLUGS
        .map((slug) => catalogBySlug[slug])
        .filter(Boolean),
    [],
  )

  const animeSlots = useMemo(
    () =>
      ANIME_SLOT_SLUGS
        .map((slug) => catalogBySlug[slug])
        .filter(Boolean),
    [],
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
    () =>
      GAME_CATALOG.filter((g) => g.category === 'slots' || g.slug === 'tomeoflife').sort(
        (a, b) => (ANIME_SLOT_RANK.get(a.slug) ?? 999) - (ANIME_SLOT_RANK.get(b.slug) ?? 999),
      ),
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
    const matches = GAME_CATALOG.filter((game) => {
      if (!matchesFilter(game, filter)) return false
      if (!term) return true
      return `${game.title} ${game.subtitle} ${game.category} ${game.engine} ${game.aliases.join(' ')}`
        .toLowerCase()
        .includes(term)
    })
    if (filter === 'live-shows') {
      return [...matches].sort(
        (a, b) =>
          (LIVE_GAME_SHOW_RANK.get(a.slug) ?? 999) - (LIVE_GAME_SHOW_RANK.get(b.slug) ?? 999),
      )
    }
    if (filter === 'anime-slots' || filter === 'slots') {
      return [...matches].sort(
        (a, b) => (ANIME_SLOT_RANK.get(a.slug) ?? 999) - (ANIME_SLOT_RANK.get(b.slug) ?? 999),
      )
    }
    return matches
  }, [filter, query])

  const showCarousels = filter === 'all' && query.trim() === ''

  return (
    <main className="min-h-screen overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="mx-auto max-w-[1440px] px-4 py-4 sm:px-6 lg:px-8">
        {/* 1. Compact Live Wins Thumbnail Strip */}
        <LiveWinsTicker />

        {/* 1b. Luxury 4-Tier Progressive Practice Jackpot Bar */}
        <PracticeJackpotBar compact className="mt-4" />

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

        {/* 2a. Prominent New Studio Flagships Showcase Rail */}
        <NewStudioFlagshipsRail games={newStudioFlagships} />

        {/* 2b. Live Practice Big-Hit Showcase (Player Session Hits + Seeded Highlights) */}
        <PracticeBigHitShowcase history={history} />

        {/* 3. Crisp Search Input + Horizontal Category Icon Pills */}
        <section className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <label className="gampo-glass flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-2.5 focus-within:border-[var(--accent-secondary)] lg:w-72 lg:shrink-0">
            <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search all ${GAME_CATALOG.length} games…`}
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
            {FILTER_TABS.map(({ id, label, icon: Icon, studioAccent, animeAccent }) => {
              const active = filter === id
              const pillCount =
                id === 'live-shows'
                  ? liveGameShows.length
                  : id === 'anime-slots'
                    ? animeSlots.length
                    : id === 'all'
                      ? GAME_CATALOG.length
                      : null
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  data-testid={`lobby-filter-${id}`}
                  onClick={() => setFilter(id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-bold transition ${
                    studioAccent
                      ? active
                        ? 'border-amber-400/75 bg-[linear-gradient(135deg,rgba(245,158,11,0.28),rgba(16,185,129,0.22))] text-amber-100 shadow-[0_0_18px_rgba(245,158,11,0.28)]'
                        : 'border-amber-400/40 bg-[linear-gradient(135deg,rgba(245,158,11,0.12),rgba(16,185,129,0.08))] text-amber-200 hover:border-amber-300/65 hover:text-white'
                      : animeAccent
                        ? active
                          ? 'border-fuchsia-400/75 bg-[linear-gradient(135deg,rgba(244,114,182,0.28),rgba(168,85,247,0.24))] text-fuchsia-100 shadow-[0_0_18px_rgba(232,121,249,0.28)]'
                          : 'border-fuchsia-400/40 bg-[linear-gradient(135deg,rgba(244,114,182,0.12),rgba(168,85,247,0.1))] text-fuchsia-200 hover:border-fuchsia-300/65 hover:text-white'
                        : active
                          ? 'border-[var(--accent-primary)]/50 bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-sm'
                          : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      studioAccent
                        ? active
                          ? 'text-amber-300'
                          : 'text-amber-400'
                        : animeAccent
                          ? active
                            ? 'text-fuchsia-200'
                            : 'text-fuchsia-300'
                          : active
                            ? 'text-[var(--accent-primary)]'
                            : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <span>{label}</span>
                  {pillCount !== null && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-black leading-none tabular-nums ${
                        studioAccent
                          ? active
                            ? 'bg-amber-300 text-slate-950'
                            : 'bg-amber-400/20 text-amber-200'
                          : animeAccent
                            ? active
                              ? 'bg-fuchsia-300 text-slate-950'
                              : 'bg-fuchsia-400/20 text-fuchsia-200'
                            : active
                              ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                              : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
                      }`}
                    >
                      {pillCount}
                    </span>
                  )}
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
              title="Live Game Shows"
              badge={`${liveGameShows.length}`}
              games={liveGameShows}
              viewAllHref="/originals"
              eager
            />

            <AnimeSlotsSpotlight games={animeSlots} />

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
