import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowDownAZ,
  ArrowRight,
  Backpack,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  Dices,
  Flame,
  Gamepad2,
  Heart,
  Layers3,
  LayoutGrid,
  Package,
  Pin,
  Play,
  Search,
  Sparkles,
  Star,
  TrendingUp,
  Trophy,
  Tv,
  WandSparkles,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { GAME_CATALOG, catalogBySlug, type CatalogEntry } from '../core/catalog'
import { formatCredits } from '../core/format'
import { playSound } from '../core/audio'
import { useBountyStore, type LiveBounty } from '../core/bountyStore'
import { triggerHaptic } from '../core/haptics'
import { walletStore } from '../core/walletStore'
import {
  GamePortraitCard,
  getSimulatedPlayers,
  resolveGameMaxWinValue,
} from '../ui/GamePortraitCard'
import { LiveBetsTable } from '../ui/LiveBetsTable'
import { LiveWinsTicker } from '../ui/LiveWinsTicker'
import { PracticeJackpotBar } from '../ui/PracticeJackpotBar'
import { SeasonPassStrip } from '../ui/SeasonPassStrip'
import { StudioAtmosphereBanner } from '../ui/StudioAtmosphereBanner'
import type { GameCatalogEntry, LedgerEntry } from '../core/types'

type LobbyFilter =
  | 'all'
  | 'popular'
  | 'recommended'
  | 'new'
  | 'slots'
  | 'live-shows'
  | 'trading'
  | 'originals'
  | 'cs2-arena'
  | 'anime-slots'
  | 'tables'
  | 'arcade'
  | 'favorites'
  | 'recent'

type LobbySort = 'popular' | 'max-win' | 'alpha'

const RECOMMENDED_FLAGSHIP_SLUGS = [
  'jade-qipao-ways',
  'mahjong-vip',
  'baccarat-squeeze',
  'three-card-poker',
  'derby-live',
  'prism-pop',
  'obsidian-shatter',
  'skin-jackpot',
  'skin-coinflip',
  'lightning-dice',
  'ultimate-holdem',
  'astral-valkyrie',
  'sakura-phantom',
  'metro-roll',
  'case-battles',
  'crimson-empress',
  'neon-siren-2099',
  'lightning-plinko',
  'speed-blackjack',
  'cyber-kitsune',
  'valkyrie-frost',
  'craps-live',
  'skin-roulette',
  'zeus-vs-hades',
  'sky-blimp',
  'dragons-fortune',
  'bac-bo',
  'pulse-markets',
  'celestial-princess',
  'moonlight-trinity',
  'leverage-arena',
  'stock-market-live',
  'crazy-pachinko',
  'mega-ball',
  'blue-samurai',
  'wanted-revelation',
  'gates-ascent',
  'mansion-megaways',
] as const

const RECOMMENDED_FLAGSHIP_SET: ReadonlySet<string> = new Set(RECOMMENDED_FLAGSHIP_SLUGS)
const RECOMMENDED_FLAGSHIP_RANK: ReadonlyMap<string, number> = new Map(
  RECOMMENDED_FLAGSHIP_SLUGS.map((slug, idx) => [slug, idx]),
)

const LIVE_GAME_SHOW_SLUGS = [
  'mahjong-vip',
  'baccarat-squeeze',
  'three-card-poker',
  'derby-live',
  'lightning-dice',
  'ultimate-holdem',
  'metro-roll',
  'lightning-plinko',
  'speed-blackjack',
  'craps-live',
  'sky-blimp',
  'bac-bo',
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

const TRADING_PREDICTION_SLUGS = [
  'pulse-markets',
  'leverage-arena',
  'stock-market-live',
  'crash',
  'aviator-jetx',
  'pump',
  'limbo',
  'slide',
] as const

const TRADING_PREDICTION_SET: ReadonlySet<string> = new Set(TRADING_PREDICTION_SLUGS)
const TRADING_PREDICTION_RANK: ReadonlyMap<string, number> = new Map(
  TRADING_PREDICTION_SLUGS.map((slug, idx) => [slug, idx]),
)

const CS2_ARENA_SLUGS = [
  'skin-jackpot',
  'skin-coinflip',
  'case-battles',
  'skin-roulette',
  'roll',
  'upgrader',
  'cases',
  'packs',
  'clucknboom',
  'diceduels',
] as const

const CS2_ARENA_SET: ReadonlySet<string> = new Set(CS2_ARENA_SLUGS)
const CS2_ARENA_RANK: ReadonlyMap<string, number> = new Map(
  CS2_ARENA_SLUGS.map((slug, idx) => [slug, idx]),
)

const ANIME_SLOT_SLUGS = [
  'celestial-princess',
  'moonlight-trinity',
] as const

const ANIME_SLOT_SLUG_SET: ReadonlySet<string> = new Set(ANIME_SLOT_SLUGS)
const ANIME_SLOT_RANK: ReadonlyMap<string, number> = new Map(
  ANIME_SLOT_SLUGS.map((slug, idx) => [slug, idx]),
)

const NEW_FLAGSHIP_SLUGS = [
  'jade-qipao-ways',
  'mahjong-vip',
  'baccarat-squeeze',
  'three-card-poker',
  'derby-live',
  'prism-pop',
  'obsidian-shatter',
  'skin-jackpot',
  'skin-coinflip',
  'lightning-dice',
  'ultimate-holdem',
  'astral-valkyrie',
  'sakura-phantom',
  'metro-roll',
  'case-battles',
  'crimson-empress',
  'neon-siren-2099',
  'lightning-plinko',
  'speed-blackjack',
  'cyber-kitsune',
  'valkyrie-frost',
  'craps-live',
  'skin-roulette',
  'zeus-vs-hades',
  'sky-blimp',
  'dragons-fortune',
  'bac-bo',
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

const NEW_FLAGSHIP_SET: ReadonlySet<string> = new Set(NEW_FLAGSHIP_SLUGS)
const NEW_FLAGSHIP_RANK: ReadonlyMap<string, number> = new Map(
  NEW_FLAGSHIP_SLUGS.map((slug, idx) => [slug, idx]),
)

const DISCOVERY_TABS: Array<{
  id: Exclude<LobbyFilter, 'favorites' | 'recent' | 'anime-slots'>
  label: string
  icon: LucideIcon
  tone?: 'emerald' | 'studio' | 'cyan' | 'amber'
}> = [
  { id: 'all', label: 'Lobby', icon: LayoutGrid },
  { id: 'popular', label: 'Popular', icon: Flame, tone: 'amber' },
  { id: 'recommended', label: 'Recommended', icon: Sparkles, tone: 'emerald' },
  { id: 'new', label: 'New Releases', icon: WandSparkles, tone: 'emerald' },
  { id: 'slots', label: 'Slots', icon: Layers3 },
  { id: 'live-shows', label: 'Live Game Shows', icon: Tv, tone: 'studio' },
  { id: 'trading', label: 'Trading & Prediction', icon: TrendingUp, tone: 'cyan' },
  { id: 'originals', label: 'Originals', icon: Dices },
  { id: 'cs2-arena', label: 'CS2 Arena', icon: Package },
  { id: 'tables', label: 'Live & Tables', icon: Crown },
  { id: 'arcade', label: 'Arcade', icon: Gamepad2 },
]

const SORT_OPTIONS: ReadonlyArray<{
  id: LobbySort
  label: string
  icon: LucideIcon
}> = [
  { id: 'popular', label: 'Popular', icon: Flame },
  { id: 'max-win', label: 'Highest Max Win', icon: Zap },
  { id: 'alpha', label: 'A–Z', icon: ArrowDownAZ },
]

type MobileChipDef =
  | {
      id: LobbyFilter
      label: string
      icon: LucideIcon
      kind: 'filter'
      tone?: 'emerald' | 'cyan' | 'amber' | 'rose'
    }
  | {
      id: 'sports'
      label: string
      icon: LucideIcon
      kind: 'link'
      to: string
      tone?: 'gold'
    }

const MOBILE_CATEGORY_CHIPS: ReadonlyArray<MobileChipDef> = [
  { id: 'all', label: 'All', icon: LayoutGrid, kind: 'filter' },
  { id: 'slots', label: 'Slots', icon: Layers3, kind: 'filter' },
  { id: 'originals', label: 'Originals', icon: Dices, kind: 'filter' },
  { id: 'trading', label: 'Markets', icon: TrendingUp, kind: 'filter', tone: 'cyan' },
  { id: 'sports', label: 'Sports', icon: Trophy, kind: 'link', to: '/sportsbook', tone: 'gold' },
  { id: 'live-shows', label: 'Live', icon: Tv, kind: 'filter', tone: 'amber' },
  { id: 'cs2-arena', label: 'CS2', icon: Package, kind: 'filter' },
  { id: 'favorites', label: 'Favorites', icon: Heart, kind: 'filter', tone: 'rose' },
]

/** Deterministic virtual Grand Live Jackpot odometer (zero Math.random). */
function computeMobileGrandPoolGc(nowMs: number, totalWagered: number): number {
  const sec = nowMs / 1000
  const cycleSec = 86_400
  const ratePerSec = 14.6
  const phaseOffset = 4.6
  const cyclePos = ((sec % cycleSec) + cycleSec) % cycleSec
  const smoothClimb = cyclePos * ratePerSec
  const harmonicDrift =
    (Math.sin(sec * 0.65 + phaseOffset) + 1) * ratePerSec * 0.35 +
    (Math.cos(sec * 0.23 + phaseOffset * 1.7) + 1) * ratePerSec * 0.2
  return 1_250_000 + smoothClimb + harmonicDrift + Math.max(0, totalWagered) * 0.04
}

function MobileCompactSpotlight() {
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const totalWagered = walletStore((s) => s.totalWagered)
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(
      () => setNowMs(Date.now()),
      reducedMotion ? 2000 : 500,
    )
    return () => window.clearInterval(timer)
  }, [reducedMotion])

  const grandPool = computeMobileGrandPoolGc(nowMs, totalWagered)
  const availableHotGames = RECOMMENDED_FLAGSHIP_SLUGS.map((slug) => catalogBySlug[slug]).filter(
    Boolean,
  )
  const hotGame =
    availableHotGames[Math.floor(nowMs / 8000) % Math.max(1, Math.min(4, availableHotGames.length))] ??
    GAME_CATALOG[0]

  return (
    <section
      aria-label="Mobile lobby spotlight and live jackpot"
      className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-[radial-gradient(ellipse_at_12%_0%,rgba(0,231,1,0.14),transparent_55%),radial-gradient(ellipse_at_90%_100%,rgba(245,166,35,0.14),transparent_55%),var(--bg-panel)] px-3 py-2.5 shadow-[var(--shadow-sm)] md:hidden"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-amber-400/70 to-transparent"
      />
      <div className="flex items-center justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded bg-amber-400/16 px-1.5 py-[1px] text-[9px] font-black tracking-[0.12em] text-amber-300 uppercase">
              <Crown className="h-2.5 w-2.5" />
              Grand Pool
            </span>
            <span className="truncate text-[10px] font-semibold text-[var(--text-muted)]">
              {GAME_CATALOG.length} Virtual GC Games
            </span>
          </div>
          <div className="mt-0.5 flex items-baseline gap-1.5">
            <span className="bg-gradient-to-b from-[#fff5c2] via-[#ffd45c] to-[#d99b1e] bg-clip-text font-mono text-base font-black tracking-tight text-transparent tabular-nums">
              {grandPool.toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </span>
            <span className="text-[10px] font-extrabold text-amber-300/80">GC</span>
          </div>
        </div>

        {hotGame && (
          <Link
            to={hotGame.route}
            className="gampo-cta-primary inline-flex min-h-[38px] max-w-[138px] shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-black tracking-tight active:scale-95"
          >
            <Play className="h-3 w-3 shrink-0 fill-current" />
            <span className="truncate">{hotGame.title.split(' ')[0]}</span>
          </Link>
        )}
      </div>
    </section>
  )
}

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
    artwork: '/assets/games/covers/crash.webp',
    gradient: 'from-[#162736] via-[#182d3f] to-[#0f212e]',
    ctaClass: 'gampo-cta-primary',
  },
  {
    id: 'cases',
    tag: 'VAULT DROPS',
    headline: 'Case Battles & Upgrader',
    subtext: 'Rare tier drops & packs',
    cta: 'Open Cases',
    to: '/cases',
    artwork: '/assets/games/covers/cases.webp',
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
    artwork: '/assets/games/covers/sportsbook-hero.webp',
    gradient: 'from-[#133126] via-[#102920] to-[#0c1d17]',
    ctaClass: 'bg-[#ffdf1a] text-[#0f231b] hover:bg-[#ffe855]',
  },
]

function parseViewParam(value: string | null): LobbyFilter | null {
  if (value === 'favorites') return 'favorites'
  if (value === 'recent') return 'recent'
  if (value === 'new') return 'new'
  if (value === 'popular') return 'popular'
  if (value === 'recommended') return 'recommended'
  if (value === 'slots') return 'slots'
  if (value === 'live-shows') return 'live-shows'
  if (value === 'trading') return 'trading'
  if (value === 'originals') return 'originals'
  if (value === 'cs2-arena') return 'cs2-arena'
  if (value === 'tables') return 'tables'
  if (value === 'arcade') return 'arcade'
  return null
}

function parseSortParam(value: string | null): LobbySort | null {
  if (value === 'popular' || value === 'max-win' || value === 'alpha') return value
  return null
}

function matchesFilter(
  game: GameCatalogEntry,
  filter: LobbyFilter,
  favoriteSet: ReadonlySet<string>,
  recentSet: ReadonlySet<string>,
): boolean {
  if (filter === 'all' || filter === 'popular') return true
  if (filter === 'recommended') return RECOMMENDED_FLAGSHIP_SET.has(game.slug)
  if (filter === 'new') return Boolean(game.isNew || game.badge === 'NEW' || NEW_FLAGSHIP_SET.has(game.slug))
  if (filter === 'slots') return game.category === 'slots' || game.slug === 'tomeoflife'
  if (filter === 'live-shows') return LIVE_GAME_SHOW_SLUG_SET.has(game.slug)
  if (filter === 'trading') return TRADING_PREDICTION_SET.has(game.slug)
  if (filter === 'cs2-arena') return CS2_ARENA_SET.has(game.slug)
  if (filter === 'anime-slots') return ANIME_SLOT_SLUG_SET.has(game.slug)
  if (filter === 'favorites') return favoriteSet.has(game.slug)
  if (filter === 'recent') return recentSet.has(game.slug)
  return game.category === filter
}

function PortraitCarousel({
  title,
  badge,
  eyebrow,
  spotlight = false,
  games,
  viewAllHref,
  viewAllLabel = 'View All',
  secondaryHref,
  secondaryLabel,
  eager = false,
}: {
  title: string
  badge?: string
  eyebrow?: string
  spotlight?: boolean
  games: GameCatalogEntry[]
  viewAllHref?: string
  viewAllLabel?: string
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
    <section
      className={
        spotlight
          ? 'mt-5 overflow-hidden rounded-2xl border border-[var(--accent-primary)]/25 bg-[radial-gradient(ellipse_at_12%_0%,rgba(0,231,1,0.11),transparent_48%),radial-gradient(ellipse_at_88%_0%,rgba(244,114,182,0.11),transparent_48%),var(--bg-panel)]/95 p-4 shadow-[0_14px_38px_rgba(0,0,0,0.4)]'
          : 'mt-7'
      }
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {eyebrow && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-primary)]/45 bg-[var(--accent-primary)]/14 px-2.5 py-0.5 text-[10px] font-black tracking-[0.16em] text-[var(--accent-primary)] uppercase">
              <Sparkles className="h-3 w-3" />
              {eyebrow}
            </span>
          )}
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
              {viewAllLabel}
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
        className="no-scrollbar flex snap-x snap-mandatory gap-3.5 overflow-x-auto pb-2 pt-1.5"
      >
        {games.map((game, idx) => (
          <div
            key={game.slug}
            className="w-[148px] shrink-0 snap-start sm:w-[166px] lg:w-[180px]"
          >
            <GamePortraitCard game={game} eager={eager && idx < 6} />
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

const SEEDED_BIG_HITS: readonly BigHitEntry[] = [
  { id: 'seed-qipao', slug: 'jade-qipao-ways', player: 'Mei-Lan', multiplier: 1250.0, payoutGc: 62_500, isPlayer: false, tag: '10× LANTERN' },
  { id: 'seed-mahjong', slug: 'mahjong-vip', player: 'Chen', multiplier: 50.0, payoutGc: 25_000, isPlayer: false, tag: '13-FAN TSUMO' },
  { id: 'seed-bsqueeze', slug: 'baccarat-squeeze', player: 'Hana', multiplier: 11.0, payoutGc: 11_000, isPlayer: false, tag: '11:1 PAIR' },
  { id: 'seed-3cp', slug: 'three-card-poker', player: 'Cole', multiplier: 1000.0, payoutGc: 50_000, isPlayer: false, tag: '6-CARD ROYAL' },
  { id: 'seed-derby', slug: 'derby-live', player: 'Nova', multiplier: 120.0, payoutGc: 36_000, isPlayer: false, tag: '120× EXACTA' },
  { id: 'seed-prism', slug: 'prism-pop', player: 'Lumi', multiplier: 840.0, payoutGc: 42_000, isPlayer: false, tag: '256× PRISM' },
  { id: 'seed-obsidian', slug: 'obsidian-shatter', player: 'Kael', multiplier: 1120.0, payoutGc: 56_000, isPlayer: false, tag: '6×6 xBOMB' },
  { id: 'seed-sjackpot', slug: 'skin-jackpot', player: 'S1mpleX', multiplier: 18.5, payoutGc: 18_500, isPlayer: false, tag: 'SNIPE POT' },
  { id: 'seed-ldice', slug: 'lightning-dice', player: 'Volt', multiplier: 1000.0, payoutGc: 50_000, isPlayer: false, tag: '1,000× TRIPLE' },
  { id: 'seed-uth', slug: 'ultimate-holdem', player: 'Dante', multiplier: 500.0, payoutGc: 25_000, isPlayer: false, tag: 'ROYAL BLIND' },
  { id: 'seed-astral', slug: 'astral-valkyrie', player: 'Selene', multiplier: 625.0, payoutGc: 31_250, isPlayer: false, tag: 'ECLIPSE FRAME' },
  { id: 'seed-sakura', slug: 'sakura-phantom', player: 'Yuki', multiplier: 940.0, payoutGc: 47_000, isPlayer: false, tag: 'BLOOD xWAYS' },
  { id: 'seed-metroroll', slug: 'metro-roll', player: 'Midas', multiplier: 500.0, payoutGc: 25_000, isPlayer: false, tag: '4-ROLL CITADEL' },
  { id: 'seed-casebattles', slug: 'case-battles', player: 'Kestrel', multiplier: 210.0, payoutGc: 21_000, isPlayer: false, tag: '4-WAY SWEEP' },
  { id: 'seed-empress', slug: 'crimson-empress', player: 'Kira', multiplier: 520.0, payoutGc: 26_000, isPlayer: false, tag: 'IMPERIAL WILD' },
  { id: 'seed-siren', slug: 'neon-siren-2099', player: 'Vexx', multiplier: 780.0, payoutGc: 39_000, isPlayer: false, tag: '2099 SURGE' },
  { id: 'seed-lplinko', slug: 'lightning-plinko', player: 'Volt', multiplier: 1250.0, payoutGc: 31_250, isPlayer: false, tag: '50× BUMPER' },
  { id: 'seed-sbj', slug: 'speed-blackjack', player: 'Dante', multiplier: 101.0, payoutGc: 20_200, isPlayer: false, tag: 'TRIPLE 7S' },
  { id: 'seed-kitsune', slug: 'cyber-kitsune', player: 'Akira', multiplier: 420.0, payoutGc: 21_000, isPlayer: false, tag: 'CYBER 9-TAIL' },
  { id: 'seed-valkyrie', slug: 'valkyrie-frost', player: 'Freya', multiplier: 360.0, payoutGc: 18_000, isPlayer: false, tag: 'FROST REELS' },
  { id: 'seed-craps', slug: 'craps-live', player: 'Vance', multiplier: 30.0, payoutGc: 15_000, isPlayer: false, tag: 'HARDWAY 12' },
  { id: 'seed-skinroulette', slug: 'skin-roulette', player: 'S1mpleX', multiplier: 14.0, payoutGc: 14_000, isPlayer: false, tag: 'GOLD KNIFE' },
  { id: 'seed-zeus', slug: 'zeus-vs-hades', player: 'Ares', multiplier: 500.0, payoutGc: 25_000, isPlayer: false, tag: '100× DUEL' },
  { id: 'seed-blimp', slug: 'sky-blimp', player: 'Aero', multiplier: 128.0, payoutGc: 12_800, isPlayer: false, tag: '12 RUNGS' },
  { id: 'seed-dragons', slug: 'dragons-fortune', player: 'Ryuko', multiplier: 888.0, payoutGc: 44_400, isPlayer: false, tag: 'GRAND PEARL' },
  { id: 'seed-bacbo', slug: 'bac-bo', player: 'Renzo', multiplier: 88.0, payoutGc: 8_800, isPlayer: false, tag: '88× TIE' },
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

function LiveBigHitShowcase({ history }: { history: LedgerEntry[] }) {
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
      aria-label="Live Big-Hit Showcase"
      className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/90 p-3.5 shadow-[var(--shadow-sm)]"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/40 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-black tracking-[0.15em] text-emerald-300 uppercase">
            <Flame className="h-3 w-3 text-amber-400" />
            Live Big Hits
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
                loading="lazy"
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
                loading="lazy"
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

function resolveBountyRoute(bounty: LiveBounty): string {
  if (bounty.gameSlug === 'sportsbook') return '/sportsbook'
  const entry = catalogBySlug[bounty.gameSlug]
  if (entry) return entry.route
  return `/${bounty.gameSlug}`
}

function LiveBountiesStrip() {
  const bounties = useBountyStore((s) => s.bounties)
  const claimBounty = useBountyStore((s) => s.claimBounty)
  const pushToast = walletStore((s) => s.pushToast)
  const railRef = useRef<HTMLDivElement>(null)

  const claimableCount = useMemo(
    () => bounties.filter((b) => b.completed && !b.claimed).length,
    [bounties],
  )
  const completedCount = useMemo(
    () => bounties.filter((b) => b.completed).length,
    [bounties],
  )

  const handleClaim = (bounty: LiveBounty) => {
    const res = claimBounty(bounty.id)
    if (!res.ok) return
    playSound('bigwin')
    triggerHaptic('bigWin')
    pushToast({
      id: `bounty-claim-${bounty.id}-${Date.now()}`,
      title: 'Bounty Claimed!',
      message: `${bounty.title} · +${formatCredits(res.rewardGc)} & +${res.rewardXp} XP`,
      tone: 'success',
      createdAt: Date.now(),
    })
  }

  const scrollRail = (dir: -1 | 1) => {
    const rail = railRef.current
    if (!rail) return
    rail.scrollBy({ left: dir * 320, behavior: 'smooth' })
  }

  return (
    <section
      data-testid="live-bounties-strip"
      aria-label="Live Cross-Game Bounties"
      className="mt-4 overflow-hidden rounded-2xl border border-amber-400/30 bg-[radial-gradient(ellipse_at_10%_0%,rgba(245,166,35,0.12),transparent_48%),radial-gradient(ellipse_at_90%_100%,rgba(0,231,1,0.1),transparent_52%),var(--bg-panel)]/95 p-3 shadow-[var(--shadow-sm)] sm:p-3.5"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/50 bg-amber-400/18 px-2.5 py-0.5 text-[10px] font-black tracking-[0.15em] text-amber-200 uppercase">
            <Trophy className="h-3 w-3 text-amber-300" />
            Beat the Target
          </span>
          <h2 className="text-sm font-black tracking-tight text-[var(--text-primary)] sm:text-base">
            Live Cross-Game Bounties
          </h2>
          <span className="rounded-md bg-[var(--bg-canvas)]/90 px-2 py-0.5 text-[10px] font-bold text-[var(--text-secondary)] tabular-nums">
            {completedCount}/{bounties.length} Cleared
          </span>
          {claimableCount > 0 && (
            <span className="inline-flex animate-pulse items-center gap-1 rounded-full bg-[#00e701] px-2 py-0.5 text-[10px] font-black text-[#041d08] tabular-nums">
              <Zap className="h-2.5 w-2.5 fill-current" />
              {claimableCount} Ready to Claim
            </span>
          )}
        </div>

        <div className="hidden items-center gap-1 sm:flex">
          <button
            type="button"
            onClick={() => scrollRail(-1)}
            aria-label="Scroll bounties left"
            className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] transition hover:border-amber-300/50 hover:text-white"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => scrollRail(1)}
            aria-label="Scroll bounties right"
            className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] transition hover:border-amber-300/50 hover:text-white"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div
        ref={railRef}
        className="no-scrollbar flex snap-x snap-mandatory items-stretch gap-2.5 overflow-x-auto pb-1"
      >
        {bounties.map((bounty) => {
          const pct = Math.min(100, Math.round((bounty.progress / Math.max(1, bounty.target)) * 100))
          const claimable = bounty.completed && !bounty.claimed
          const route = resolveBountyRoute(bounty)

          return (
            <div
              key={bounty.id}
              data-bounty-id={bounty.id}
              className={`flex w-[244px] shrink-0 snap-start flex-col justify-between rounded-xl border p-2.5 transition ${
                claimable
                  ? 'border-[#00e701]/70 bg-[linear-gradient(135deg,rgba(0,231,1,0.14),rgba(245,158,11,0.08))] shadow-[0_0_18px_rgba(0,231,1,0.18)]'
                  : bounty.claimed
                    ? 'border-[var(--border)]/60 bg-[var(--bg-canvas)]/60 opacity-75'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)]/90 hover:border-amber-400/45'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-1.5">
                  <Link
                    to={route}
                    onClick={() => playSound('click')}
                    className="inline-flex max-w-[132px] items-center gap-1 truncate rounded-full border border-white/12 bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/50 hover:text-[var(--accent-primary)]"
                  >
                    <Play className="h-2.5 w-2.5 shrink-0 fill-current text-[var(--accent-primary)]" />
                    <span className="truncate">{bounty.gameLabel}</span>
                  </Link>
                  <span className="shrink-0 rounded-md border border-amber-400/35 bg-amber-400/15 px-1.5 py-0.5 font-mono text-[10px] font-black text-amber-300 tabular-nums">
                    +{bounty.rewardGc.toLocaleString('en-US')} GC
                  </span>
                </div>

                <h3 className="mt-1.5 truncate text-xs font-black text-[var(--text-primary)]">
                  {bounty.title}
                </h3>
                <p className="mt-0.5 line-clamp-1 text-[10.5px] text-[var(--text-muted)]">
                  {bounty.targetDesc}
                </p>
              </div>

              <div className="mt-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-bold tabular-nums">
                  <span className="text-[var(--text-muted)]">
                    {bounty.progress}/{bounty.target}
                  </span>
                  <span className={bounty.completed ? 'text-[#00e701]' : 'text-[var(--text-secondary)]'}>
                    {pct}%
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-surface)]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      bounty.claimed
                        ? 'bg-emerald-500/60'
                        : bounty.completed
                          ? 'bg-gradient-to-r from-[#00e701] to-amber-300'
                          : 'bg-gradient-to-r from-amber-400 to-emerald-400'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="pt-0.5">
                  {claimable ? (
                    <button
                      type="button"
                      onClick={() => handleClaim(bounty)}
                      className="gampo-cta-primary flex w-full items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-black uppercase tracking-wide active:scale-[0.98]"
                    >
                      <Sparkles className="h-3 w-3" />
                      Claim +{bounty.rewardGc.toLocaleString('en-US')} GC
                    </button>
                  ) : bounty.claimed ? (
                    <span className="flex w-full items-center justify-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/10 py-1 text-[10px] font-extrabold text-emerald-300 uppercase">
                      Claimed
                    </span>
                  ) : (
                    <Link
                      to={route}
                      onClick={() => playSound('click')}
                      className="flex w-full items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-1 text-[10.5px] font-bold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/50 hover:text-[var(--accent-primary)]"
                    >
                      <span>Hunt Target</span>
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function LobbyPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const pinnedGames = walletStore((s) => s.pinnedGames)
  const favorites = walletStore((s) => s.favorites)
  const recentlyPlayed = walletStore((s) => s.recentlyPlayed)
  const inventoryCount = walletStore((s) => s.caseInventory.length)
  const history = walletStore((s) => s.history)

  const urlView = parseViewParam(searchParams.get('view'))
  const urlSort = parseSortParam(searchParams.get('sort'))

  const [query, setQuery] = useState('')
  const filter: LobbyFilter = urlView ?? 'all'
  const sort: LobbySort = urlSort ?? 'popular'
  const sortExplicit = urlSort !== null

  const favoriteSet = useMemo(() => new Set<string>(favorites), [favorites])
  const recentSet = useMemo(() => new Set<string>(recentlyPlayed), [recentlyPlayed])
  const recentRank = useMemo(
    () => new Map<string, number>(recentlyPlayed.map((slug, idx) => [slug, idx])),
    [recentlyPlayed],
  )

  const pinnedEntries = useMemo(
    () => pinnedGames.map((slug) => catalogBySlug[slug]).filter(Boolean),
    [pinnedGames],
  )

  const continuePlayingEntries = useMemo(() => {
    const seen = new Set<string>()
    const merged: CatalogEntry[] = []
    for (const slug of [...recentlyPlayed, ...favorites]) {
      if (seen.has(slug)) continue
      const entry = catalogBySlug[slug]
      if (!entry) continue
      seen.add(slug)
      merged.push(entry)
      if (merged.length >= 10) break
    }
    return merged
  }, [recentlyPlayed, favorites])

  const recommendedSpotlight = useMemo(
    () => RECOMMENDED_FLAGSHIP_SLUGS.map((slug) => catalogBySlug[slug]).filter(Boolean),
    [],
  )

  const hasPersonalQuickShelf = continuePlayingEntries.length > 0
  const mobileQuickShelfGames = useMemo(
    () => (hasPersonalQuickShelf ? continuePlayingEntries : recommendedSpotlight.slice(0, 6)),
    [hasPersonalQuickShelf, continuePlayingEntries, recommendedSpotlight],
  )

  const newStudioFlagships = useMemo(
    () => NEW_FLAGSHIP_SLUGS.map((slug) => catalogBySlug[slug]).filter(Boolean),
    [],
  )

  const liveGameShows = useMemo(
    () => LIVE_GAME_SHOW_SLUGS.map((slug) => catalogBySlug[slug]).filter(Boolean),
    [],
  )

  const animeSlots = useMemo(
    () => ANIME_SLOT_SLUGS.map((slug) => catalogBySlug[slug]).filter(Boolean),
    [],
  )

  const csArena = useMemo(
    () =>
      CS2_ARENA_SLUGS.map((slug) => catalogBySlug[slug]).filter(Boolean),
    [],
  )

  const originals = useMemo(
    () =>
      GAME_CATALOG.filter((g) => g.category === 'originals').sort(
        (a, b) =>
          (RECOMMENDED_FLAGSHIP_RANK.get(a.slug) ?? 999) -
          (RECOMMENDED_FLAGSHIP_RANK.get(b.slug) ?? 999),
      ),
    [],
  )
  const slots = useMemo(
    () =>
      GAME_CATALOG.filter((g) => g.category === 'slots' || g.slug === 'tomeoflife').sort(
        (a, b) =>
          (RECOMMENDED_FLAGSHIP_RANK.get(a.slug) ?? ANIME_SLOT_RANK.get(a.slug) ?? 999) -
          (RECOMMENDED_FLAGSHIP_RANK.get(b.slug) ?? ANIME_SLOT_RANK.get(b.slug) ?? 999),
      ),
    [],
  )
  const tables = useMemo(
    () =>
      GAME_CATALOG.filter((g) => g.category === 'tables').sort(
        (a, b) =>
          (RECOMMENDED_FLAGSHIP_RANK.get(a.slug) ?? 999) -
          (RECOMMENDED_FLAGSHIP_RANK.get(b.slug) ?? 999),
      ),
    [],
  )
  const arcade = useMemo(
    () => GAME_CATALOG.filter((g) => g.category === 'arcade'),
    [],
  )

  const tabCounts = useMemo(
    () => ({
      all: GAME_CATALOG.length,
      popular: GAME_CATALOG.length,
      recommended: recommendedSpotlight.length,
      new: newStudioFlagships.length,
      slots: slots.length,
      'live-shows': liveGameShows.length,
      trading: TRADING_PREDICTION_SLUGS.length,
      originals: originals.length,
      'cs2-arena': csArena.length,
      tables: tables.length,
      arcade: arcade.length,
    }),
    [
      recommendedSpotlight.length,
      newStudioFlagships.length,
      slots.length,
      liveGameShows.length,
      originals.length,
      tables.length,
      arcade.length,
    ],
  )

  const handleSelectFilter = (next: LobbyFilter) => {
    playSound('click')
    const params = new URLSearchParams(searchParams)
    if (next === 'all') {
      params.delete('view')
      params.delete('sort')
    } else {
      params.set('view', next)
    }
    setSearchParams(params, { replace: true })
  }

  const handleSelectSort = (next: LobbySort) => {
    playSound('click')
    const params = new URLSearchParams(searchParams)
    params.set('sort', next)
    setSearchParams(params, { replace: true })
  }

  const handleResetFilters = () => {
    playSound('click')
    setQuery('')
    setSearchParams({}, { replace: true })
  }

  const filteredGames = useMemo(() => {
    const term = query.trim().toLowerCase()
    const matches = GAME_CATALOG.filter((game) => {
      if (!matchesFilter(game, filter, favoriteSet, recentSet)) return false
      if (!term) return true
      return `${game.title} ${game.subtitle} ${game.category} ${game.engine} ${game.mechanicLabel ?? ''} ${game.aliases.join(' ')}`
        .toLowerCase()
        .includes(term)
    })

    return [...matches].sort((a, b) => {
      if (sort === 'alpha') {
        return a.title.localeCompare(b.title)
      }
      if (sort === 'max-win') {
        const diff = resolveGameMaxWinValue(b) - resolveGameMaxWinValue(a)
        if (diff !== 0) return diff
        return getSimulatedPlayers(b.slug) - getSimulatedPlayers(a.slug)
      }
      // Popular / default view-aware tie-breaking
      if (!sortExplicit) {
        if (filter === 'recent') {
          return (recentRank.get(a.slug) ?? 999) - (recentRank.get(b.slug) ?? 999)
        }
        if (filter === 'recommended') {
          return (
            (RECOMMENDED_FLAGSHIP_RANK.get(a.slug) ?? 999) -
            (RECOMMENDED_FLAGSHIP_RANK.get(b.slug) ?? 999)
          )
        }
        if (filter === 'new') {
          return (NEW_FLAGSHIP_RANK.get(a.slug) ?? 999) - (NEW_FLAGSHIP_RANK.get(b.slug) ?? 999)
        }
        if (filter === 'live-shows') {
          return (
            (LIVE_GAME_SHOW_RANK.get(a.slug) ?? 999) - (LIVE_GAME_SHOW_RANK.get(b.slug) ?? 999)
          )
        }
        if (filter === 'trading') {
          return (
            (TRADING_PREDICTION_RANK.get(a.slug) ?? 999) -
            (TRADING_PREDICTION_RANK.get(b.slug) ?? 999)
          )
        }
        if (filter === 'cs2-arena') {
          return (CS2_ARENA_RANK.get(a.slug) ?? 999) - (CS2_ARENA_RANK.get(b.slug) ?? 999)
        }
        if (filter === 'anime-slots' || filter === 'slots') {
          const rankDiff =
            (ANIME_SLOT_RANK.get(a.slug) ?? 999) - (ANIME_SLOT_RANK.get(b.slug) ?? 999)
          if (rankDiff !== 0) return rankDiff
        }
      }
      return getSimulatedPlayers(b.slug) - getSimulatedPlayers(a.slug)
    })
  }, [filter, favoriteSet, recentSet, recentRank, query, sort, sortExplicit])

  const showCarousels = filter === 'all' && !sortExplicit && query.trim() === ''

  const activeHeading = useMemo(() => {
    if (filter === 'favorites') return { title: 'My Favorites', subtitle: 'Games you starred across the studio', icon: Star }
    if (filter === 'recent') return { title: 'Recently Played', subtitle: 'Jump right back into your recent sessions', icon: Clock }
    if (filter === 'new') return { title: 'New Releases', subtitle: 'Fresh flagship mechanics & live studio drops', icon: WandSparkles }
    if (filter === 'popular') return { title: 'Popular Right Now', subtitle: 'Ranked by active studio floor momentum', icon: Flame }
    if (filter === 'recommended') return { title: 'Recommended Slots & Flagships', subtitle: 'Curated showcase of GamPo standout titles', icon: Sparkles }
    if (filter === 'trading') return { title: 'Trading & Prediction', subtitle: 'Live tick charts, prediction markets & multiplier curves', icon: TrendingUp }
    if (filter === 'cs2-arena') return { title: 'CS2 Arena', subtitle: 'Skin Jackpot, Skin Coinflip, Case Battles, Skin Roulette, cases, upgrader & 15-tile roll', icon: Package }
    if (filter === 'live-shows') return { title: 'Live Game Shows', subtitle: 'Lightning Dice, Ultimate Hold’em, Metro Roll Live, Lightning Plinko & studio wheels', icon: Tv }
    if (filter === 'slots') return { title: 'All Slot Cabinets', subtitle: 'Prism Pop, Obsidian Shatter, Astral Valkyrie, Sakura Phantom & 31 PixiJS slots', icon: Layers3 }
    if (filter === 'originals') return { title: 'GamPo Originals', subtitle: 'Provably fair probability labs & studio curves', icon: Dices }
    if (filter === 'tables') return { title: 'Live & Tables', subtitle: 'Classic floor card & wheel probability tables', icon: Crown }
    if (filter === 'arcade') return { title: 'Arcade Labs', subtitle: 'Skill-inspired physics boards & fast grid runs', icon: Gamepad2 }
    if (query.trim()) return { title: 'Search Results', subtitle: `Matching "${query.trim()}" across all ${GAME_CATALOG.length} games`, icon: Search }
    if (sort === 'max-win') return { title: 'All Games · Highest Max Win', subtitle: 'Sorted by peak virtual multiplier ceiling', icon: Zap }
    if (sort === 'alpha') return { title: 'All Games · A–Z', subtitle: 'Alphabetical studio catalog', icon: ArrowDownAZ }
    return { title: 'Popular Games', subtitle: 'All studio titles ranked by floor activity', icon: Flame }
  }, [filter, query, sort])

  const ActiveHeadingIcon = activeHeading.icon

  const handleCycleMobileSort = () => {
    const order: LobbySort[] = ['popular', 'max-win', 'alpha']
    const nextIdx = (order.indexOf(sort) + 1) % order.length
    handleSelectSort(order[nextIdx])
  }

  const activeSortMeta = SORT_OPTIONS.find((item) => item.id === sort) ?? SORT_OPTIONS[0]
  const ActiveSortIcon = activeSortMeta.icon

  return (
    <main className="min-h-screen overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="mx-auto max-w-[1440px] px-2.5 py-2.5 sm:px-6 md:py-4 lg:px-8">
        {/* ================= MOBILE (< md) THUMB-FIRST LOBBY ================= */}
        {/* 1. Single Sleek Compact Mobile Spotlight Card */}
        <MobileCompactSpotlight />

        {/* 2. Sticky Mobile Search + 44px Horizontal Category Chip Rail */}
        <section
          aria-label="Mobile game search and category rail"
          className="sticky top-14 z-20 -mx-2.5 mt-1.5 border-b border-[var(--border)]/50 bg-[var(--bg-canvas)]/95 px-2.5 py-2 backdrop-blur-md md:hidden"
        >
          {/* Row 1: Search Input + Compact Sort Cycle Pill */}
          <div className="flex items-center gap-1.5">
            <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 focus-within:border-[var(--accent-primary)]/70">
              <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={`Search ${GAME_CATALOG.length} games…`}
                aria-label="Search lobby games"
                className="min-w-0 flex-1 bg-transparent text-xs font-medium text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear mobile search"
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </label>

            <button
              type="button"
              onClick={handleCycleMobileSort}
              aria-label={`Sort games: ${activeSortMeta.label}. Tap to change.`}
              title={`Sort: ${activeSortMeta.label}`}
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 text-[11px] font-extrabold text-[var(--text-secondary)] transition active:scale-95"
            >
              <ActiveSortIcon className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
              <span>{sort === 'max-win' ? 'Max×' : sort === 'alpha' ? 'A–Z' : 'Hot'}</span>
            </button>
          </div>

          {/* Row 2: 44px-Friendly Horizontal Category Chip Rail */}
          <div className="no-scrollbar mt-1.5 flex items-center gap-1.5 overflow-x-auto">
            {MOBILE_CATEGORY_CHIPS.map((chip) => {
              const Icon = chip.icon
              if (chip.kind === 'link') {
                return (
                  <Link
                    key={chip.id}
                    to={chip.to}
                    onClick={() => playSound('click')}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-[#ffdf1a]/35 bg-[#ffdf1a]/10 px-3.5 text-xs font-extrabold text-[#ffdf1a] transition active:scale-95"
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{chip.label}</span>
                  </Link>
                )
              }

              const active = filter === chip.id
              const favCount = chip.id === 'favorites' ? favorites.length : 0

              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  data-testid={`mobile-lobby-filter-${chip.id}`}
                  onClick={() => handleSelectFilter(chip.id)}
                  className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-extrabold transition active:scale-95 ${
                    active
                      ? chip.tone === 'rose'
                        ? 'border-rose-400/75 bg-rose-500/20 text-rose-100 shadow-[0_0_12px_rgba(251,113,133,0.24)]'
                        : chip.tone === 'cyan'
                          ? 'border-cyan-400/75 bg-cyan-500/20 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.24)]'
                          : chip.tone === 'amber'
                            ? 'border-amber-400/75 bg-amber-500/20 text-amber-100 shadow-[0_0_12px_rgba(245,158,11,0.24)]'
                            : 'border-[var(--accent-primary)]/70 bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-[0_0_14px_rgba(0,231,1,0.28)]'
                      : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      active
                        ? chip.tone === 'rose'
                          ? 'fill-current text-rose-300'
                          : chip.tone === 'cyan'
                            ? 'text-cyan-200'
                            : chip.tone === 'amber'
                              ? 'text-amber-200'
                              : 'text-[var(--accent-primary-ink)]'
                        : chip.tone === 'rose'
                          ? 'text-rose-400'
                          : chip.tone === 'cyan'
                            ? 'text-cyan-300'
                            : chip.tone === 'amber'
                              ? 'text-amber-300'
                              : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <span>{chip.label}</span>
                  {favCount > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-black leading-none tabular-nums ${
                        active ? 'bg-black/25 text-white' : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {favCount}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </section>

        {/* 3. Immediate "Continue Playing" Horizontal Swipe Carousel (or Flagship Quick Picks on fresh sessions) */}
        {mobileQuickShelfGames.length > 0 && query.trim() === '' && (
          <section
            aria-label={hasPersonalQuickShelf ? 'Continue Playing' : 'Flagship Quick Picks'}
            className="mt-2.5 md:hidden"
          >
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {hasPersonalQuickShelf ? (
                  <Clock className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                )}
                <h2 className="text-xs font-black tracking-tight text-[var(--text-primary)] uppercase">
                  {hasPersonalQuickShelf ? 'Continue Playing' : 'Quick Picks'}
                </h2>
                <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--text-muted)] tabular-nums">
                  {mobileQuickShelfGames.length}
                </span>
              </div>
              <Link
                to="/slots-lobby"
                className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[var(--accent-primary)]"
              >
                Slots Portal
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            <div className="no-scrollbar flex snap-x snap-mandatory gap-2 overflow-x-auto pb-0.5">
              {mobileQuickShelfGames.map((game) => {
                const isFav = favoriteSet.has(game.slug)
                const isRec = recentSet.has(game.slug)
                return (
                  <Link
                    key={game.slug}
                    to={game.route}
                    className="group flex w-[138px] shrink-0 snap-start items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-1.5 transition active:scale-[0.97] active:border-[var(--accent-primary)]/60"
                  >
                    <img
                      src={game.cover}
                      alt={`${game.title} cover`}
                      loading="eager"
                      className="h-11 w-8 shrink-0 rounded-md bg-[var(--bg-surface)] object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-extrabold leading-tight text-[var(--text-primary)]">
                        {game.title}
                      </p>
                      <div className="mt-1 flex items-center gap-1 text-[9px] font-bold text-[var(--text-muted)]">
                        {isFav ? (
                          <span className="inline-flex items-center gap-0.5 text-rose-300">
                            <Heart className="h-2.5 w-2.5 fill-current" />
                            Fav
                          </span>
                        ) : isRec ? (
                          <span className="text-emerald-300">Recent</span>
                        ) : (
                          <span className="truncate text-amber-300 tabular-nums">
                            {game.maxWin ?? `${game.rtpPct.toFixed(1)}%`}
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                )
              })}
            </div>
          </section>
        )}

        {/* 4. Dense 3-Column Mobile Portrait Grid (9+ playable games above the fold) */}
        <section aria-label="Mobile lobby games grid" className="mt-3 md:hidden">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <ActiveHeadingIcon className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
              <h2 className="truncate text-xs font-black tracking-tight text-[var(--text-primary)] uppercase">
                {filter === 'all' && !query.trim() && !sortExplicit
                  ? 'All Games'
                  : activeHeading.title}
              </h2>
              <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--accent-primary)] tabular-nums">
                {filteredGames.length}
              </span>
            </div>

            {(filter !== 'all' || query.trim() !== '' || sortExplicit) && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1 text-[10px] font-bold text-[var(--text-secondary)]"
              >
                Reset
              </button>
            )}
          </div>

          {filteredGames.length > 0 ? (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {filteredGames.map((game, index) => (
                <GamePortraitCard key={game.slug} game={game} eager={index < 9} />
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-panel)]/50 px-4 py-10 text-center">
              <p className="text-xs font-bold text-[var(--text-primary)]">
                {filter === 'favorites'
                  ? 'No favorite games yet.'
                  : 'No games match that filter.'}
              </p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                {filter === 'favorites'
                  ? 'Tap the heart on any game card to save it here.'
                  : 'Try clearing your search or tapping All.'}
              </p>
              <button
                type="button"
                onClick={handleResetFilters}
                className="gampo-cta-primary mt-3 min-h-[40px] rounded-lg px-4 py-2 text-xs font-extrabold"
              >
                Show All Games
              </button>
            </div>
          )}
        </section>

        {/* ================= DESKTOP (md+) TOP LIVE TICKER & JACKPOTS ================= */}
        <div className="hidden md:block">
          {/* 1. Compact Live Wins Thumbnail Strip */}
          <LiveWinsTicker />

          {/* 1b. Luxury 4-Tier Progressive Live Jackpots Bar */}
          <PracticeJackpotBar compact className="mt-4" />
        </div>

        {/* 1b2. Studio Atmosphere Audio Strip (visible across desktop & mobile) */}
        <StudioAtmosphereBanner contextLabel="Grand Floor" className="mt-3 md:mt-3.5" />

        {/* 1c. Collapsible Season Battle Pass Progress Strip (visible across desktop & mobile) */}
        <SeasonPassStrip className="mt-3 md:mt-4" />

        {/* 1d. Live Cross-Game Bounties ("Beat the Target") Strip (visible across desktop & mobile) */}
        <LiveBountiesStrip />

        {/* ================= DESKTOP (md+) RICH LOBBY (100% INTACT) ================= */}
        <div className="hidden md:block">

        {/* 2. Top Quick Discovery Filter & Sort Bar */}
        <section
          aria-label="Quick discovery filters and sorting"
          className="gampo-glass mt-4 space-y-2.5 rounded-2xl border border-[var(--border)] p-3"
        >
          {/* Row 1: Search Input + Instant Sort Segmented Control */}
          <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
            <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3.5 py-2 focus-within:border-[var(--accent-secondary)] md:max-w-md">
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

            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
              <span className="mr-0.5 shrink-0 text-[10px] font-black uppercase tracking-[0.15em] text-[var(--text-muted)]">
                Sort
              </span>
              <div
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1"
                role="group"
                aria-label="Sort lobby games"
              >
                {SORT_OPTIONS.map(({ id, label, icon: Icon }) => {
                  const active = (sortExplicit || !showCarousels) && sort === id
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectSort(id)}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                        active
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-sm'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className="h-3 w-3 shrink-0" />
                      <span>{label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Row 2: Horizontal Discovery Category Pills */}
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {DISCOVERY_TABS.map(({ id, label, icon: Icon, tone }) => {
              const active = filter === id && (id !== 'all' || showCarousels)
              const count = tabCounts[id]
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  data-testid={`lobby-filter-${id}`}
                  onClick={() => handleSelectFilter(id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                    tone === 'studio'
                      ? active
                        ? 'border-amber-400/75 bg-[linear-gradient(135deg,rgba(245,158,11,0.28),rgba(16,185,129,0.22))] text-amber-100 shadow-[0_0_16px_rgba(245,158,11,0.25)]'
                        : 'border-amber-400/35 bg-[linear-gradient(135deg,rgba(245,158,11,0.11),rgba(16,185,129,0.06))] text-amber-200 hover:border-amber-300/65 hover:text-white'
                      : tone === 'cyan'
                        ? active
                          ? 'border-cyan-400/75 bg-cyan-500/22 text-cyan-100 shadow-[0_0_16px_rgba(34,211,238,0.25)]'
                          : 'border-cyan-400/35 bg-cyan-500/10 text-cyan-200 hover:border-cyan-300/65 hover:text-white'
                        : tone === 'emerald'
                          ? active
                            ? 'border-emerald-400/75 bg-emerald-500/22 text-emerald-100 shadow-[0_0_16px_rgba(0,231,1,0.22)]'
                            : 'border-emerald-400/30 bg-emerald-500/8 text-emerald-200 hover:border-emerald-400/60 hover:text-white'
                          : tone === 'amber'
                            ? active
                              ? 'border-orange-400/75 bg-orange-500/22 text-orange-100 shadow-[0_0_16px_rgba(251,146,60,0.22)]'
                              : 'border-orange-400/30 bg-orange-500/8 text-orange-200 hover:border-orange-400/60 hover:text-white'
                            : active
                              ? 'border-[var(--accent-primary)]/55 bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-sm'
                              : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      tone === 'studio'
                        ? 'text-amber-300'
                        : tone === 'cyan'
                          ? 'text-cyan-300'
                          : tone === 'emerald'
                            ? 'text-emerald-300'
                            : tone === 'amber'
                              ? 'text-orange-300'
                              : active
                                ? 'text-[var(--accent-primary)]'
                                : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <span>{label}</span>
                  {id !== 'popular' && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-black leading-none tabular-nums ${
                        active
                          ? 'bg-white/15 text-white'
                          : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </section>

        {/* 3. Main Content: Curated Showcase OR Filtered Discovery Grid */}
        {showCarousels ? (
          <>
            {/* Top Recommended Slots & Flagships Horizontal Spotlight Carousel */}
            <PortraitCarousel
              eyebrow="RECOMMENDED"
              title="Recommended Slots & Flagships"
              badge={`${recommendedSpotlight.length} Flagships`}
              spotlight
              games={recommendedSpotlight}
              viewAllHref="/slots-lobby"
              viewAllLabel="All Slots"
              eager
            />

            {/* 3-Card Horizontal Visual Promo / Arena Carousel */}
            <section
              aria-label="Featured arenas"
              className="mt-5 grid grid-cols-1 gap-3.5 md:grid-cols-3"
            >
              {PROMO_CARDS.map((card) => (
                <div
                  key={card.id}
                  className={`gampo-glass group relative flex h-[162px] overflow-hidden rounded-xl border border-[var(--border)] bg-gradient-to-br ${card.gradient} p-4 shadow-[var(--shadow-md)] transition hover:border-[var(--card-hover-ring)]`}
                >
                  <img
                    src={card.artwork}
                    alt=""
                    loading="eager"
                    className="pointer-events-none absolute -right-2 top-0 h-full w-[52%] object-cover object-center opacity-55 transition-transform duration-500 group-hover:scale-105"
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0b1520] via-[#0b1520]/85 to-transparent" />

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

            {/* Prominent New Studio Flagships Showcase Rail */}
            <NewStudioFlagshipsRail games={newStudioFlagships} />

            {/* Live Big-Hit Showcase */}
            <LiveBigHitShowcase history={history} />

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
                <div className="no-scrollbar flex snap-x snap-mandatory gap-3.5 overflow-x-auto pb-2 pt-1.5">
                  {pinnedEntries.map((game) => (
                    <div
                      key={game.slug}
                      className="w-[148px] shrink-0 snap-start sm:w-[166px] lg:w-[180px]"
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
              viewAllHref="/?view=live-shows"
              eager
            />

            <AnimeSlotsSpotlight games={animeSlots} />

            <PortraitCarousel
              title="CS2 Arena · GamPo Originals"
              badge={`${csArena.length}`}
              games={csArena}
              viewAllHref="/?view=cs2-arena"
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
          /* Filtered & Sorted Discovery Portrait Grid */
          <section className="mt-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/90 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]">
                  <ActiveHeadingIcon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-black text-[var(--text-primary)] sm:text-lg">
                      {activeHeading.title}
                    </h2>
                    <span className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-xs font-extrabold text-[var(--accent-primary)] tabular-nums">
                      {filteredGames.length}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {activeHeading.subtitle}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleResetFilters}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/40 hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                Back to Lobby Showcase
              </button>
            </div>

            {filteredGames.length > 0 ? (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:gap-3.5 lg:grid-cols-5 xl:grid-cols-6">
                {filteredGames.map((game, index) => (
                  <GamePortraitCard key={game.slug} game={game} eager={index < 6} />
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-panel)]/50 px-6 py-14 text-center">
                <p className="text-sm font-bold text-[var(--text-primary)]">
                  {filter === 'favorites'
                    ? 'No favorite games yet.'
                    : filter === 'recent'
                      ? 'No recently played sessions yet.'
                      : 'No games match that filter.'}
                </p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  {filter === 'favorites'
                    ? 'Click the star icon on any game card to save it here for instant access.'
                    : filter === 'recent'
                      ? 'Launch any game from the lobby to populate your Recently Played shelf.'
                      : 'Try clearing your search or switching discovery filters.'}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSelectFilter('recommended')}
                    className="gampo-cta-primary rounded-lg px-4 py-2 text-xs font-extrabold"
                  >
                    Browse Recommended
                  </button>
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="rounded-lg bg-[var(--bg-surface)] px-4 py-2 text-xs font-bold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                  >
                    Show Full Lobby
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        </div>

        {/* 5. Tabbed Live Rounds Table */}
        <section className="mt-8 md:mt-10">
          <LiveBetsTable maxRows={10} />
        </section>
      </div>
    </main>
  )
}

export default LobbyPage
