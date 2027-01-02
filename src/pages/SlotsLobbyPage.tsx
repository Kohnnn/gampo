import { useMemo, useState, type CSSProperties, type MouseEvent } from 'react'
import {
  ArrowDownAZ,
  ArrowLeft,
  ArrowRight,
  Flame,
  Gem,
  Heart,
  Play,
  Search,
  Sparkles,
  WandSparkles,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { catalog, type CatalogEntry } from '../core/catalog'
import { playSound } from '../core/audio'
import { walletStore } from '../core/walletStore'
import {
  SLOT_TEMPLATES,
  type SlotSignatureMechanic,
  type SlotTemplate,
  type SlotTemplateId,
  type SlotVolatility,
} from '../engines/slot/slotTemplates'
import {
  getSimulatedPlayers,
  resolveGameMaxWinValue,
  VolatilityMiniBolts,
} from '../ui/GamePortraitCard'
import { PracticeJackpotBar } from '../ui/PracticeJackpotBar'
import { StudioAtmosphereBanner } from '../ui/StudioAtmosphereBanner'

type SignatureFilterId =
  | 'all'
  | 'gold-plated-ways'
  | 'anime-slots'
  | 'hold-and-win'
  | 'megaways'
  | 'cluster'
  | 'duel-vs'
  | 'multiplier-orbs'
  | 'xsplit-xnudge'
  | 'fisherman-trail'
  | 'book-expanding'
  | 'sticky-spots'
  | 'charge-meter'

type VolatilityFilterId = 'all' | 'medium' | 'high' | 'extreme'

type SlotSortId =
  | 'popular'
  | 'recommended'
  | 'new'
  | 'max-win'
  | 'volatility'
  | 'alpha'

const ANIME_SLOT_SLUGS = new Set(['celestial-princess', 'moonlight-trinity'])

const HOT_SLOT_SLUGS = new Set([
  'jade-qipao-ways',
  'prism-pop',
  'obsidian-shatter',
  'astral-valkyrie',
  'sakura-phantom',
  'crimson-empress',
  'neon-siren-2099',
  'cyber-kitsune',
  'valkyrie-frost',
  'zeus-vs-hades',
  'dragons-fortune',
  'celestial-princess',
  'moonlight-trinity',
  'wanted-revelation',
  'gates-ascent',
  'phoenix-megaways',
  'gummy-drops',
  'bonus-battles',
  'blue-samurai',
  'storm-banner',
])

const RECOMMENDED_SLOT_ORDER = [
  'jade-qipao-ways',
  'prism-pop',
  'obsidian-shatter',
  'astral-valkyrie',
  'sakura-phantom',
  'crimson-empress',
  'neon-siren-2099',
  'cyber-kitsune',
  'valkyrie-frost',
  'zeus-vs-hades',
  'dragons-fortune',
  'celestial-princess',
  'moonlight-trinity',
  'bonus-battles',
  'wanted-revelation',
  'gates-ascent',
  'blue-samurai',
  'phoenix-megaways',
  'mansion-megaways',
  'gummy-drops',
  'vault-rush',
  'tomeoflife',
  'miko-spirit',
  'iron-fist',
  'ghostblade-strike',
  'forge-anvil',
  'storm-banner',
  'mummy-cascade',
  'scarab-spin',
  'river-catcher',
  'bass-bayou',
  'dust-rail',
  'coop-cluck',
  'bassline-bonus',
  'bars',
  'slots',
] as const

const RECOMMENDED_SLOT_RANK = new Map<string, number>(
  RECOMMENDED_SLOT_ORDER.map((slug, idx) => [slug, idx]),
)

const SPOTLIGHT_SLOT_DEFS: ReadonlyArray<{
  slug: string
  eyebrow: string
  highlight: string
  ctaTone: 'anime' | 'emerald' | 'gold'
}> = [
  {
    slug: 'jade-qipao-ways',
    eyebrow: 'NEW · 25,000× GOLD WAYS',
    highlight: '4-5-5-5-4 (2,000 Ways) Gold-Plated Wild transforms & 10× Imperial Lantern Trail',
    ctaTone: 'emerald',
  },
  {
    slug: 'prism-pop',
    eyebrow: 'NEW · 15,000× CLUSTER',
    highlight: '7×7 Cluster Pays & persistent Jumping Rainbow Prism Wilds up to 256× synergy',
    ctaTone: 'anime',
  },
  {
    slug: 'obsidian-shatter',
    eyebrow: 'NEW · 20,000× xBOMB',
    highlight: '6×3→6×6 xBomb Row-Shatter unlocking 46,656 ways & Nudging Golden Mystery Stacks',
    ctaTone: 'gold',
  },
  {
    slug: 'astral-valkyrie',
    eyebrow: 'NEW · 12,500× ECLIPSE',
    highlight: 'Cosmic Eclipse Frames 5×4 with locking starlight multipliers & solar wild sweeps',
    ctaTone: 'anime',
  },
  {
    slug: 'sakura-phantom',
    eyebrow: 'NEW · 15,000× xWAYS',
    highlight: 'Blood Moon xWays 6×4 expanding petal columns & crimson slash multipliers',
    ctaTone: 'gold',
  },
  {
    slug: 'crimson-empress',
    eyebrow: 'NEW · 10,000× HOLD & SPIN',
    highlight: 'Crimson Dragon Orbs Hold & Spin with Collector, Doubler & 10× Full-Board sweeps',
    ctaTone: 'gold',
  },
  {
    slug: 'neon-siren-2099',
    eyebrow: 'NEW · 15,000× MEGAWAYS',
    highlight: 'Cyber Overdrive 6-reel Megaways with Top Tracker cascades & 5× Hyperdrive Spins',
    ctaTone: 'anime',
  },
  {
    slug: 'zeus-vs-hades',
    eyebrow: 'HOT · 15,000× DUEL',
    highlight: 'Olympus vs Hades dual-realm expanding Wild battles up to 100×',
    ctaTone: 'emerald',
  },
  {
    slug: 'celestial-princess',
    eyebrow: 'ANIME · 15,000×',
    highlight: '6×5 scatter tumbles + 1,000× heart orbs',
    ctaTone: 'anime',
  },
]

const SORT_PILLS: ReadonlyArray<{
  id: SlotSortId
  label: string
  icon: LucideIcon
  accentClass: string
}> = [
  { id: 'popular', label: 'Popular', icon: Flame, accentClass: 'text-amber-400' },
  { id: 'recommended', label: 'Recommended', icon: Sparkles, accentClass: 'text-[var(--accent-primary)]' },
  { id: 'new', label: 'New Releases', icon: WandSparkles, accentClass: 'text-emerald-300' },
  { id: 'max-win', label: 'Highest Max Win', icon: Zap, accentClass: 'text-amber-300' },
  { id: 'volatility', label: 'Extreme Volatility', icon: Gem, accentClass: 'text-rose-400' },
  { id: 'alpha', label: 'A–Z', icon: ArrowDownAZ, accentClass: 'text-sky-300' },
]

const SIGNATURE_FILTERS: ReadonlyArray<{
  id: SignatureFilterId
  label: string
  mechanics?: readonly SlotSignatureMechanic[]
  slugs?: readonly string[]
}> = [
  { id: 'all', label: 'All' },
  { id: 'gold-plated-ways', label: 'Gold-Plated Ways', mechanics: ['gold-plated-ways'] },
  { id: 'anime-slots', label: 'Anime Slots', slugs: ['celestial-princess', 'moonlight-trinity'] },
  { id: 'hold-and-win', label: 'Hold & Win', mechanics: ['hold-and-win'] },
  { id: 'megaways', label: 'Megaways', mechanics: ['megaways-tracker', 'xbomb-row-shatter'] },
  {
    id: 'cluster',
    label: 'Cluster',
    mechanics: ['cluster-jumping-wilds', 'multiplier-spots', 'orb-accumulator', 'sandstorm-chain'],
    slugs: ['prism-pop', 'celestial-princess', 'moonlight-trinity'],
  },
  { id: 'duel-vs', label: 'Duel/VS', mechanics: ['duel-vs', 'thunder-sync'] },
  { id: 'multiplier-orbs', label: 'Multiplier Orbs', mechanics: ['orb-accumulator'], slugs: ['celestial-princess'] },
  { id: 'xsplit-xnudge', label: 'xSplit/xNudge', mechanics: ['katana-xsplit', 'xnudge-express', 'xbomb-row-shatter'] },
  { id: 'fisherman-trail', label: 'Fisherman Trail', mechanics: ['collector-trail'] },
  { id: 'book-expanding', label: 'Book Expanding', mechanics: ['book-expand'] },
  { id: 'sticky-spots', label: 'Sticky Spots', mechanics: ['multiplier-spots', 'roaming-lanterns'] },
  { id: 'charge-meter', label: 'Charge Meter', mechanics: ['charge-meter', 'sandstorm-chain'], slugs: ['moonlight-trinity'] },
]

const MOBILE_MECHANIC_CHIPS: ReadonlyArray<{
  id: SignatureFilterId
  label: string
}> = [
  { id: 'all', label: 'All' },
  { id: 'gold-plated-ways', label: 'Gold Ways' },
  { id: 'anime-slots', label: 'Anime' },
  { id: 'hold-and-win', label: 'Hold & Win' },
  { id: 'megaways', label: 'Megaways' },
  { id: 'cluster', label: 'Cluster' },
  { id: 'duel-vs', label: 'Duel VS' },
  { id: 'xsplit-xnudge', label: 'xSplit' },
]

const VOLATILITY_FILTERS: ReadonlyArray<{
  id: VolatilityFilterId
  label: string
  bolts: number
}> = [
  { id: 'all', label: 'All Volatility', bolts: 0 },
  { id: 'medium', label: 'Medium', bolts: 2 },
  { id: 'high', label: 'High', bolts: 4 },
  { id: 'extreme', label: 'Extreme', bolts: 5 },
]

function resolveSlotTemplate(slug: string): SlotTemplate | undefined {
  const key = (slug === 'tomeoflife' ? 'tome-of-life' : slug) as SlotTemplateId
  return SLOT_TEMPLATES[key]
}

type AnyVolatility = SlotVolatility | 'Extreme'

function normalizeCatalogVolatility(volatility?: AnyVolatility): SlotVolatility {
  if (volatility === 'Extreme') return 'Very High'
  return volatility ?? 'Medium'
}

function resolveVolatilityBucket(volatility?: AnyVolatility): Exclude<VolatilityFilterId, 'all'> {
  if (volatility === 'Very High' || volatility === 'Extreme') return 'extreme'
  if (volatility === 'High') return 'high'
  return 'medium'
}

function volatilityRank(volatility?: AnyVolatility): number {
  if (volatility === 'Very High' || volatility === 'Extreme') return 5
  if (volatility === 'High') return 4
  if (volatility === 'Med-High') return 3
  if (volatility === 'Medium') return 2
  if (volatility === 'Low') return 1
  return 2
}

function volatilityBolts(volatility?: AnyVolatility): {
  bolts: number
  label: string
  activeClass: string
  textClass: string
} {
  if (volatility === 'Very High' || volatility === 'Extreme') {
    return {
      bolts: 5,
      label: 'Extreme',
      activeClass: 'fill-rose-400 text-rose-400 drop-shadow-[0_0_6px_rgba(251,113,133,0.85)]',
      textClass: 'text-rose-300',
    }
  }
  if (volatility === 'High') {
    return {
      bolts: 4,
      label: 'High',
      activeClass: 'fill-amber-400 text-amber-400 drop-shadow-[0_0_5px_rgba(251,191,36,0.75)]',
      textClass: 'text-amber-300',
    }
  }
  if (volatility === 'Med-High') {
    return {
      bolts: 3,
      label: 'Med-High',
      activeClass: 'fill-yellow-300 text-yellow-300 drop-shadow-[0_0_5px_rgba(253,224,71,0.6)]',
      textClass: 'text-yellow-200',
    }
  }
  if (volatility === 'Low') {
    return {
      bolts: 1,
      label: 'Low',
      activeClass: 'fill-emerald-400 text-emerald-400 drop-shadow-[0_0_4px_rgba(52,211,153,0.7)]',
      textClass: 'text-emerald-300',
    }
  }
  return {
    bolts: 2,
    label: 'Medium',
    activeClass: 'fill-sky-400 text-sky-400 drop-shadow-[0_0_5px_rgba(56,189,248,0.65)]',
    textClass: 'text-sky-300',
  }
}

function VolatilityLightningMeter({ volatility }: { volatility?: AnyVolatility }) {
  const meta = volatilityBolts(volatility)
  return (
    <div
      className="flex items-center gap-1"
      title={`Volatility: ${meta.label} (${meta.bolts}/5)`}
      aria-label={`Volatility ${meta.label}, ${meta.bolts} of 5 lightning bolts`}
    >
      <div className="flex items-center gap-0.5">
        {[1, 2, 3, 4, 5].map((idx) => (
          <Zap
            key={idx}
            className={`h-3 w-3 transition-transform ${
              idx <= meta.bolts ? meta.activeClass : 'text-white/15'
            }`}
          />
        ))}
      </div>
      <span className={`ml-0.5 text-[10px] font-extrabold uppercase tracking-wide ${meta.textClass}`}>
        {meta.label}
      </span>
    </div>
  )
}

interface SlotCardRecord {
  game: CatalogEntry
  template?: SlotTemplate
}

function resolveFeatureBuySpec(game: CatalogEntry, template?: SlotTemplate): string {
  const stdBuy = template?.featureBuyTiers.find((t) => t.id === 'standard')
  const buyMult = stdBuy?.costMultiplier ?? 100
  if (template?.signatureMechanic === 'hold-and-win' || String(game.slug) === 'dragons-fortune') {
    return `Buy ${buyMult}× · Hold & Win`
  }
  if (game.slug === 'bonus-battles') {
    return 'PvP Buy · Bonus Battle'
  }
  if (template?.signatureMechanic === 'duel-vs') {
    return `Buy ${buyMult}× · Duel Bonus`
  }
  if (template?.signatureMechanic === 'megaways-tracker') {
    return `Buy ${buyMult}× · Megaways FS`
  }
  return `Buy ${buyMult}× · Free Spins`
}

function SlotCabinetCard({
  record,
  eager = false,
}: {
  record: SlotCardRecord
  eager?: boolean
}) {
  const { game, template } = record
  const favorited = walletStore((s) => s.favorites.includes(game.slug))
  const pinned = walletStore((s) => s.pinnedGames.includes(game.slug))
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const toggleFavorite = walletStore((s) => s.toggleFavorite)
  const togglePinnedGame = walletStore((s) => s.togglePinnedGame)
  const [imgFailed, setImgFailed] = useState(false)

  const starred = favorited || pinned
  const isNew = Boolean(game.isNew || game.badge === 'NEW')
  const isAnime = ANIME_SLOT_SLUGS.has(game.slug)
  const badgeText = isAnime
    ? 'ANIME FLAGSHIP'
    : template?.mechanicBadge ?? game.mechanicLabel ?? 'MULTI-SLOT STUDIO'
  const volatility = normalizeCatalogVolatility(template?.volatility ?? game.volatility ?? 'Medium')
  const isHot = HOT_SLOT_SLUGS.has(game.slug) || game.rtpPct >= 96.4
  const isHighVol = volatility === 'High' || volatility === 'Very High'
  const featureBuySpec = resolveFeatureBuySpec(game, template)
  const maxWin = template?.maxWin ?? game.maxWin ?? '5,000×'
  const accentHex = template?.atmosphere.accentHex ?? game.accent
  const playingCount = getSimulatedPlayers(game.slug)

  const handleToggleStar = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    playSound('click')
    if (starred) {
      if (favorited) toggleFavorite(game.slug)
      if (pinned) togglePinnedGame(game.slug)
    } else {
      if (!favorited) toggleFavorite(game.slug)
      if (!pinned) togglePinnedGame(game.slug)
    }
  }

  const cardStyle = { '--card-accent': accentHex } as CSSProperties

  return (
    <article className="group flex flex-col" style={cardStyle}>
      <Link
        to={game.route}
        className="flex flex-1 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-[0_6px_18px_rgba(0,0,0,0.34)] transition-all duration-200 ease-out hover:-translate-y-1.5 hover:border-[color-mix(in_srgb,var(--card-accent)_72%,white_15%)] hover:shadow-[0_18px_36px_rgba(0,0,0,0.56),0_0_0_1px_color-mix(in_srgb,var(--card-accent)_55%,transparent),0_0_24px_color-mix(in_srgb,var(--card-accent)_28%,transparent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
      >
        {/* 3:4 Glossy Artwork Frame */}
        <div className="relative aspect-[3/4] w-full overflow-hidden bg-[var(--bg-surface)]">
          {!imgFailed ? (
            <img
              src={game.cover}
              alt={`${game.title} cover`}
              loading={eager ? 'eager' : 'lazy'}
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.06]"
            />
          ) : (
            <div
              className="flex h-full w-full flex-col items-center justify-center p-4 text-center"
              style={{
                background: `radial-gradient(circle at 30% 20%, ${accentHex}44, transparent 62%), linear-gradient(160deg, var(--bg-surface) 0%, var(--bg-canvas) 100%)`,
              }}
            >
              <span className="text-3xl font-black tracking-tight text-white/90">
                {game.title.slice(0, 2).toUpperCase()}
              </span>
            </div>
          )}

          {/* Subtle top glossy studio sheen */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-white/[0.1] via-white/[0.02] to-transparent opacity-60 transition-opacity duration-300 group-hover:opacity-100"
          />

          {/* Top-left Sleek Foil Badges (NEW / HOT / HIGH VOL or Mechanic) */}
          <div className="pointer-events-none absolute inset-x-1.5 top-1.5 z-10 flex flex-wrap items-start gap-1 pr-6 sm:inset-x-2 sm:top-2 sm:pr-7">
            {isNew ? (
              <span className="inline-flex shrink-0 items-center rounded-full border border-emerald-200/60 bg-gradient-to-r from-[#00e701] to-[#10b981] px-1.5 py-[2px] text-[8.5px] font-black leading-none tracking-[0.1em] text-[#031b08] uppercase shadow-[0_0_12px_rgba(0,231,1,0.48)] sm:px-2 sm:py-0.5 sm:text-[9px] sm:tracking-[0.14em]">
                NEW
              </span>
            ) : isHot ? (
              <span className="inline-flex shrink-0 items-center rounded-full border border-orange-300/65 bg-gradient-to-r from-orange-500/95 to-amber-500/95 px-1.5 py-[2px] text-[8px] font-black leading-none tracking-tight text-[#1a0b02] uppercase shadow-[0_0_10px_rgba(249,115,22,0.48)] sm:px-2 sm:py-0.5 sm:text-[9px]">
                🔥 HOT
              </span>
            ) : (
              <span
                className="max-w-full truncate rounded-md border px-1 py-[2px] text-[8px] font-black leading-none tracking-tight uppercase shadow-sm backdrop-blur-md sm:px-1.5 sm:py-0.5 sm:text-[9px] sm:tracking-wider"
                style={{
                  borderColor: `${accentHex}75`,
                  backgroundColor: 'rgba(10, 17, 26, 0.84)',
                  color: accentHex,
                }}
              >
                {badgeText}
              </span>
            )}
            {isNew && isHot && (
              <span className="hidden shrink-0 items-center rounded-full border border-orange-300/60 bg-black/80 px-1.5 py-0.5 text-[8.5px] font-black leading-none text-orange-300 uppercase backdrop-blur-md sm:inline-flex">
                🔥 HOT
              </span>
            )}
            {isHighVol && (
              <span className="hidden shrink-0 items-center rounded-full border border-rose-400/55 bg-black/80 px-1.5 py-0.5 text-[8.5px] font-black leading-none text-rose-300 uppercase backdrop-blur-md sm:inline-flex">
                ⚡ HIGH VOL
              </span>
            )}
          </div>

          {/* Hover-only centered frosted-emerald PLAY pill */}
          <div className="pointer-events-none absolute inset-0 z-10 hidden items-center justify-center bg-black/0 transition-colors duration-200 group-hover:bg-black/32 sm:flex">
            <span className="inline-flex translate-y-2 scale-95 items-center gap-1.5 rounded-full border border-emerald-300/65 bg-[linear-gradient(135deg,rgba(0,231,1,0.28),rgba(16,185,129,0.22))] px-3.5 py-1.5 text-[11px] font-black tracking-[0.14em] text-white uppercase opacity-0 shadow-[0_8px_24px_rgba(0,231,1,0.34),inset_0_1px_0_rgba(255,255,255,0.3)] backdrop-blur-md transition-all duration-200 group-hover:translate-y-0 group-hover:scale-100 group-hover:opacity-100">
              <Play className="h-3 w-3 fill-[var(--accent-primary)] text-[var(--accent-primary)]" />
              PLAY
            </span>
          </div>

          {/* Top-right 1-tap Favorite Heart */}
          <button
            type="button"
            aria-label={starred ? `Remove ${game.title} from favorites and pins` : `Favorite and pin ${game.title}`}
            title={starred ? 'Remove favorite & pin' : 'Favorite & pin to sidebar'}
            onClick={handleToggleStar}
            className={`absolute right-1.5 top-1.5 z-20 grid h-6 w-6 place-items-center rounded-full border backdrop-blur-md transition duration-200 active:scale-90 sm:right-2 sm:top-2 sm:h-7 sm:w-7 sm:rounded-lg ${
              starred
                ? 'border-rose-400/80 bg-black/80 text-rose-400 opacity-100 shadow-[0_0_12px_rgba(251,113,133,0.38)]'
                : 'border-white/20 bg-black/55 text-white/80 opacity-100 hover:border-rose-400/70 hover:text-rose-300 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100'
            }`}
          >
            <Heart className={`h-3 w-3 sm:h-3.5 sm:w-3.5 ${starred ? 'fill-current' : ''}`} />
          </button>

          {/* Bottom metallic Max Win foil pill + RTP pill */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/94 via-black/52 to-transparent px-1.5 pb-1.5 pt-6 sm:px-2 sm:pb-2 sm:pt-8">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate rounded-full border border-amber-300/35 bg-[linear-gradient(135deg,rgba(12,17,26,0.88),rgba(28,36,48,0.78))] px-1.5 py-[1px] text-[8.5px] font-black tracking-tight text-amber-200 uppercase shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] backdrop-blur-xs tabular-nums sm:px-2 sm:py-0.5 sm:text-[9.5px] sm:tracking-wide">
                <span className="hidden sm:inline">MAX&nbsp;</span>
                {maxWin}
              </span>
              <span className="shrink-0 rounded-full border border-emerald-400/25 bg-black/75 px-1 py-[1px] text-[8px] font-bold text-emerald-300 tabular-nums backdrop-blur-xs sm:px-1.5 sm:py-0.5 sm:text-[9.5px]">
                {game.rtpPct.toFixed(1)}%
              </span>
            </div>
          </div>
        </div>

        {/* Rich Cabinet Metadata Footer */}
        <div className="flex flex-1 flex-col justify-between gap-1 px-1.5 py-1.5 sm:gap-1.5 sm:px-2.5 sm:py-2.5">
          <div className="min-w-0">
            <h3 className="line-clamp-2 text-[11px] font-extrabold leading-[1.2] text-[var(--text-primary)] transition-colors group-hover:text-[var(--accent-primary)] sm:line-clamp-1 sm:truncate sm:text-[13px] sm:leading-tight">
              {game.title}
            </h3>
            <p className="mt-0.5 hidden truncate text-[10px] font-medium text-[var(--text-muted)] sm:block">
              {template?.mechanicLabel ?? game.mechanicLabel ?? game.subtitle}
            </p>
            <div className="mt-1 flex items-center gap-1">
              <span className="max-w-full truncate rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-[1px] font-mono text-[8.5px] font-bold text-amber-200 sm:text-[9.5px]">
                {featureBuySpec}
              </span>
            </div>
          </div>
          <div className="flex items-center justify-between gap-1 border-t border-[var(--border)]/60 pt-1 sm:gap-1.5 sm:pt-1.5">
            <span className="sm:hidden">
              <VolatilityMiniBolts volatility={volatility} />
            </span>
            <span className="hidden sm:inline-flex">
              <VolatilityLightningMeter volatility={volatility} />
            </span>
            <span className="inline-flex shrink-0 items-center gap-0.5 text-[9px] font-semibold text-[var(--text-muted)] tabular-nums sm:gap-1 sm:text-[10px]">
              <span className="relative flex h-1.5 w-1.5 items-center justify-center" aria-hidden="true">
                {!reducedMotion && (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent-primary)] opacity-45" />
                )}
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[var(--accent-primary)]" />
              </span>
              {playingCount.toLocaleString('en-US')}
            </span>
          </div>
        </div>
      </Link>
    </article>
  )
}

function FeaturedStudioSpotlight({
  recordsBySlug,
}: {
  recordsBySlug: Map<string, SlotCardRecord>
}) {
  const items = SPOTLIGHT_SLOT_DEFS.map((def) => ({
    def,
    record: recordsBySlug.get(def.slug),
  })).filter(
    (entry): entry is { def: (typeof SPOTLIGHT_SLOT_DEFS)[number]; record: SlotCardRecord } =>
      Boolean(entry.record),
  )

  if (items.length === 0) return null

  return (
    <section
      aria-label="Featured Studio Spotlight"
      className="mt-5 overflow-hidden rounded-2xl border border-fuchsia-400/25 bg-[radial-gradient(ellipse_at_10%_0%,rgba(244,114,182,0.16),transparent_48%),radial-gradient(ellipse_at_55%_100%,rgba(0,231,1,0.1),transparent_52%),radial-gradient(ellipse_at_92%_10%,rgba(245,166,35,0.14),transparent_48%),var(--bg-panel)] p-4 shadow-[0_14px_38px_rgba(0,0,0,0.44)]"
    >
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/45 bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-black tracking-[0.16em] text-amber-200 uppercase shadow-[0_0_12px_rgba(245,166,35,0.25)]">
            <Sparkles className="h-3 w-3" />
            Featured Studio Spotlight
          </span>
          <h2 className="text-sm font-black tracking-tight text-[var(--text-primary)] sm:text-base">
            Top Popular Anime &amp; High-Volatility Cabinets
          </h2>
        </div>
        <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
          Instant launch · 100% Virtual GC
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map(({ def, record }) => {
          const { game, template } = record
          const accent = template?.atmosphere.accentHex ?? game.accent
          const volatility = normalizeCatalogVolatility(template?.volatility ?? game.volatility ?? 'Very High')
          const maxWin = template?.maxWin ?? game.maxWin ?? '10,000×'

          return (
            <Link
              key={game.slug}
              to={game.route}
              style={{ '--card-accent': accent } as CSSProperties}
              className="group relative flex min-w-0 items-stretch gap-3 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/92 p-2.5 transition-all duration-200 hover:-translate-y-1 hover:border-[color-mix(in_srgb,var(--card-accent)_70%,white_15%)] hover:shadow-[0_14px_30px_rgba(0,0,0,0.5),0_0_22px_color-mix(in_srgb,var(--card-accent)_26%,transparent)]"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full opacity-25 blur-2xl transition-opacity duration-300 group-hover:opacity-45"
                style={{ backgroundColor: accent }}
              />

              <div className="relative h-[116px] w-[86px] shrink-0 overflow-hidden rounded-lg border border-white/15 bg-[var(--bg-surface)]">
                <img
                  src={game.cover}
                  alt={`${game.title} spotlight cover`}
                  loading="eager"
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.06]"
                />
                <span className="absolute left-1 top-1 rounded-full bg-black/75 px-1.5 py-0.5 text-[8.5px] font-black text-amber-200 backdrop-blur-xs tabular-nums">
                  {maxWin}
                </span>
              </div>

              <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-between py-0.5">
                <div className="min-w-0">
                  <span
                    className="block truncate text-[9px] font-black tracking-[0.14em] uppercase"
                    style={{ color: accent }}
                  >
                    {def.eyebrow}
                  </span>
                  <h3 className="mt-0.5 truncate text-sm font-black leading-tight text-[var(--text-primary)] transition-colors group-hover:text-white">
                    {game.title}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-[var(--text-secondary)]">
                    {def.highlight}
                  </p>
                </div>

                <div className="mt-2 flex items-center justify-between gap-2">
                  <VolatilityMiniBolts volatility={volatility} />
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-black tracking-wide uppercase transition ${
                      def.ctaTone === 'anime'
                        ? 'bg-gradient-to-r from-fuchsia-500 to-purple-500 text-white shadow-[0_0_14px_rgba(217,70,239,0.35)] group-hover:brightness-110'
                        : def.ctaTone === 'gold'
                          ? 'bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 shadow-[0_0_14px_rgba(245,158,11,0.32)] group-hover:brightness-110'
                          : 'gampo-cta-primary'
                    }`}
                  >
                    <Play className="h-2.5 w-2.5 fill-current" />
                    Play
                  </span>
                </div>
              </div>
            </Link>
          )
        })}
      </div>
    </section>
  )
}

export function SlotsLobbyPage() {
  const [query, setQuery] = useState('')
  const [signatureFilter, setSignatureFilter] = useState<SignatureFilterId>('all')
  const [volatilityFilter, setVolatilityFilter] = useState<VolatilityFilterId>('all')
  const [sortBy, setSortBy] = useState<SlotSortId>('popular')

  const allSlots = useMemo<SlotCardRecord[]>(() => {
    const slotEntries = catalog.filter(
      (g) => g.category === 'slots' || g.slug === 'tomeoflife',
    )
    const standalones = slotEntries.filter((g) => g.slug !== 'slots')
    const studio = slotEntries.filter((g) => g.slug === 'slots')
    return [...standalones, ...studio].map((game) => ({
      game,
      template: resolveSlotTemplate(game.slug),
    }))
  }, [])

  const recordsBySlug = useMemo(
    () => new Map(allSlots.map((item) => [item.game.slug, item])),
    [allSlots],
  )

  const signatureCounts = useMemo(() => {
    const map: Record<SignatureFilterId, number> = {
      all: allSlots.length,
      'gold-plated-ways': 0,
      'anime-slots': 0,
      'hold-and-win': 0,
      megaways: 0,
      cluster: 0,
      'duel-vs': 0,
      'multiplier-orbs': 0,
      'xsplit-xnudge': 0,
      'fisherman-trail': 0,
      'book-expanding': 0,
      'sticky-spots': 0,
      'charge-meter': 0,
    }
    for (const item of allSlots) {
      const sig = item.template?.signatureMechanic
      for (const f of SIGNATURE_FILTERS) {
        if (f.id === 'all') continue
        const matchesSlug = Boolean(f.slugs && f.slugs.includes(item.game.slug))
        const matchesMechanic = Boolean(sig && f.mechanics && f.mechanics.includes(sig))
        if (matchesSlug || matchesMechanic) {
          map[f.id] += 1
        }
      }
    }
    return map
  }, [allSlots])

  const volatilityCounts = useMemo(() => {
    const map: Record<VolatilityFilterId, number> = {
      all: allSlots.length,
      medium: 0,
      high: 0,
      extreme: 0,
    }
    for (const item of allSlots) {
      const vol = item.template?.volatility ?? item.game.volatility
      map[resolveVolatilityBucket(vol)] += 1
    }
    return map
  }, [allSlots])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const activeSigDef = SIGNATURE_FILTERS.find((f) => f.id === signatureFilter)

    const matching = allSlots.filter(({ game, template }) => {
      if (activeSigDef && activeSigDef.id !== 'all') {
        const matchesSlug = Boolean(activeSigDef.slugs && activeSigDef.slugs.includes(game.slug))
        const matchesMechanic = Boolean(
          template && activeSigDef.mechanics && activeSigDef.mechanics.includes(template.signatureMechanic),
        )
        if (!matchesSlug && !matchesMechanic) {
          return false
        }
      }

      if (volatilityFilter !== 'all') {
        const vol = template?.volatility ?? game.volatility
        if (resolveVolatilityBucket(vol) !== volatilityFilter) return false
      }

      if (!q) return true
      return `${game.title} ${game.subtitle} ${template?.mechanicBadge ?? ''} ${template?.mechanicLabel ?? ''} ${template?.signatureMechanic ?? ''} ${game.mechanicLabel ?? ''} ${template?.volatility ?? game.volatility ?? ''} ${ANIME_SLOT_SLUGS.has(game.slug) ? 'anime' : ''} ${game.aliases.join(' ')}`
        .toLowerCase()
        .includes(q)
    })

    return [...matching].sort((a, b) => {
      if (sortBy === 'alpha') {
        return a.game.title.localeCompare(b.game.title)
      }
      if (sortBy === 'max-win') {
        const diff = resolveGameMaxWinValue(b.game) - resolveGameMaxWinValue(a.game)
        if (diff !== 0) return diff
        return getSimulatedPlayers(b.game.slug) - getSimulatedPlayers(a.game.slug)
      }
      if (sortBy === 'volatility') {
        const volA = volatilityRank(a.template?.volatility ?? a.game.volatility)
        const volB = volatilityRank(b.template?.volatility ?? b.game.volatility)
        if (volB !== volA) return volB - volA
        const maxDiff = resolveGameMaxWinValue(b.game) - resolveGameMaxWinValue(a.game)
        if (maxDiff !== 0) return maxDiff
        return getSimulatedPlayers(b.game.slug) - getSimulatedPlayers(a.game.slug)
      }
      if (sortBy === 'new') {
        const newA = a.game.isNew || a.game.badge === 'NEW' ? 2 : a.game.slug === 'bonus-battles' ? 1 : 0
        const newB = b.game.isNew || b.game.badge === 'NEW' ? 2 : b.game.slug === 'bonus-battles' ? 1 : 0
        if (newB !== newA) return newB - newA
        return getSimulatedPlayers(b.game.slug) - getSimulatedPlayers(a.game.slug)
      }
      if (sortBy === 'recommended') {
        const rankA = RECOMMENDED_SLOT_RANK.get(a.game.slug) ?? 999
        const rankB = RECOMMENDED_SLOT_RANK.get(b.game.slug) ?? 999
        if (rankA !== rankB) return rankA - rankB
        return getSimulatedPlayers(b.game.slug) - getSimulatedPlayers(a.game.slug)
      }
      // Default: popular
      return getSimulatedPlayers(b.game.slug) - getSimulatedPlayers(a.game.slug)
    })
  }, [allSlots, query, signatureFilter, volatilityFilter, sortBy])

  const hasActiveFilter =
    signatureFilter !== 'all' ||
    volatilityFilter !== 'all' ||
    query.trim() !== '' ||
    sortBy !== 'popular'

  const handleCycleMobileSort = () => {
    playSound('click')
    const order: SlotSortId[] = ['popular', 'max-win', 'volatility', 'alpha']
    const idx = order.indexOf(sortBy)
    const next = order[(idx + 1) % order.length]
    setSortBy(next)
  }

  const mobileSortLabel =
    sortBy === 'max-win'
      ? 'Max×'
      : sortBy === 'volatility'
        ? 'Volt'
        : sortBy === 'alpha'
          ? 'A–Z'
          : 'Hot'

  return (
    <main className="min-h-screen overflow-x-clip bg-[var(--bg-canvas)] px-2.5 py-2.5 text-[var(--text-primary)] sm:px-6 md:py-6 lg:px-8">
      <div className="mx-auto max-w-[1440px]">
        {/* ================= MOBILE (< md) COMPACT SLOTS HEADER ================= */}
        <header className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[radial-gradient(circle_at_88%_18%,var(--card-hover-glow),transparent_52%),var(--bg-panel)] px-3 py-2.5 md:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <Link
              to="/"
              aria-label="Back to Lobby"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] active:scale-95"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-gold)]" />
                <h1 className="truncate text-base font-black tracking-tight text-[var(--text-primary)]">
                  Slots Portal
                </h1>
              </div>
              <p className="truncate text-[10px] font-semibold text-[var(--text-muted)] tabular-nums">
                {allSlots.length} Virtual GC Cabinets
              </p>
            </div>
          </div>

          <Link
            to="/bonus-battles"
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-amber-400/45 bg-amber-400/14 px-2.5 py-1.5 text-[11px] font-extrabold text-amber-200 active:scale-95"
          >
            <span>Battles</span>
            <ArrowRight className="h-3 w-3" />
          </Link>
        </header>

        {/* ================= MOBILE (< md) STICKY SEARCH & MECHANIC RAIL ================= */}
        <section
          aria-label="Mobile slot search and mechanic filters"
          className="sticky top-14 z-20 -mx-2.5 mt-1.5 border-b border-[var(--border)]/50 bg-[var(--bg-canvas)]/95 px-2.5 py-2 backdrop-blur-md md:hidden"
        >
          <div className="flex items-center gap-1.5">
            <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 focus-within:border-[var(--accent-primary)]/70">
              <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search slots, anime, mechanics…"
                aria-label="Search slots or mechanics"
                className="min-w-0 flex-1 bg-transparent text-xs font-medium text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear mobile slot search"
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </label>

            <button
              type="button"
              onClick={handleCycleMobileSort}
              aria-label={`Sort slots: ${mobileSortLabel}. Tap to switch.`}
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 text-[11px] font-extrabold text-[var(--text-secondary)] active:scale-95"
            >
              <Flame className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{mobileSortLabel}</span>
            </button>
          </div>

          <div
            className="no-scrollbar mt-1.5 flex items-center gap-1.5 overflow-x-auto"
            role="tablist"
            aria-label="Filter slots by mechanic"
          >
            {MOBILE_MECHANIC_CHIPS.map((chip) => {
              const active = signatureFilter === chip.id
              const isAnimePill = chip.id === 'anime-slots'
              return (
                <button
                  key={chip.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    playSound('click')
                    setSignatureFilter(chip.id)
                  }}
                  className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-extrabold transition active:scale-95 ${
                    isAnimePill
                      ? active
                        ? 'border-fuchsia-300/75 bg-gradient-to-r from-fuchsia-500 to-purple-500 text-white shadow-[0_0_12px_rgba(217,70,239,0.35)]'
                        : 'border-fuchsia-400/35 bg-fuchsia-500/12 text-fuchsia-200'
                      : active
                        ? 'border-[var(--accent-primary)]/70 bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-[0_0_12px_rgba(0,231,1,0.28)]'
                        : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
                  }`}
                >
                  <span>{chip.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-black leading-none tabular-nums ${
                      active
                        ? isAnimePill
                          ? 'bg-black/25 text-white'
                          : 'bg-black/20 text-[var(--accent-primary-ink)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
                    }`}
                  >
                    {signatureCounts[chip.id]}
                  </span>
                </button>
              )
            })}
          </div>
        </section>

        {/* ================= DESKTOP (md+) RICH SLOTS PORTAL HEADER & FILTERS ================= */}
        <div className="hidden md:block">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Lobby
        </Link>

        {/* Progressive Live Jackpots Bar at top of Slots Lobby */}
        <PracticeJackpotBar className="mt-4" />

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
              Explore all {allSlots.length} Virtual GC slot cabinets (32 PixiJS slot engines + Anime &amp; Bonus Battles) — including Jade Qipao Ways, Prism Pop, Obsidian Shatter, Astral Valkyrie, Sakura Phantom, Crimson Empress, and Neon Siren 2099.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/bonus-battles"
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-400/12 px-3.5 py-2 text-xs font-extrabold text-amber-200 transition hover:bg-amber-400/20"
            >
              Slot Bonus Battles
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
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

        {/* Featured Studio Spotlight Top Banner Strip */}
        <FeaturedStudioSpotlight recordsBySlug={recordsBySlug} />

        {/* Discovery Sort Bar + Signature Mechanic & Volatility Filter Deck */}
        <div className="mt-5 space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5 shadow-[var(--shadow-sm)]">
          {/* Row 1: Discovery & Sort Bar + Search */}
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div
              className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5"
              role="group"
              aria-label="Sort slot cabinets"
            >
              <span className="mr-1 shrink-0 text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">
                Sort
              </span>
              {SORT_PILLS.map(({ id, label, icon: Icon, accentClass }) => {
                const active = sortBy === id
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      playSound('click')
                      setSortBy(id)
                    }}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-extrabold transition ${
                      active
                        ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/16 text-[var(--text-primary)] shadow-[0_0_14px_rgba(0,231,1,0.16)]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[var(--accent-primary)]' : accentClass}`} />
                    <span>{label}</span>
                  </button>
                )
              })}
            </div>

            <label className="flex w-full items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 focus-within:border-[var(--accent-secondary)] lg:w-72 lg:shrink-0">
              <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search slots, anime, mechanics…"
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

          {/* Row 2: Signature Mechanic Pills */}
          <div className="border-t border-[var(--border)]/60 pt-2.5">
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="tablist"
              aria-label="Filter slots by signature mechanic"
            >
              <span className="mr-1 text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">
                Mechanic
              </span>
              {SIGNATURE_FILTERS.map((filter) => {
                const active = signatureFilter === filter.id
                const isAnimePill = filter.id === 'anime-slots'
                return (
                  <button
                    key={filter.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      playSound('click')
                      setSignatureFilter(filter.id)
                    }}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                      isAnimePill
                        ? active
                          ? 'bg-gradient-to-r from-fuchsia-500 to-purple-500 text-white shadow-[0_0_14px_rgba(217,70,239,0.32)]'
                          : 'border border-fuchsia-400/35 bg-fuchsia-500/12 text-fuchsia-200 hover:border-fuchsia-300/60 hover:bg-fuchsia-500/20'
                        : active
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-sm'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {filter.label}{' '}
                    <span className={active ? 'opacity-85' : 'text-[var(--text-muted)]'}>
                      ({signatureCounts[filter.id]})
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Row 3: Volatility Lightning Filter Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]/60 pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter slots by volatility">
              <span className="mr-1 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">
                <Flame className="h-3 w-3 text-amber-400" />
                Volatility
              </span>
              {VOLATILITY_FILTERS.map((vol) => {
                const active = volatilityFilter === vol.id
                return (
                  <button
                    key={vol.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      playSound('click')
                      setVolatilityFilter(vol.id)
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                      active
                        ? vol.id === 'extreme'
                          ? 'border-rose-400/70 bg-rose-500/20 text-rose-200'
                          : vol.id === 'high'
                            ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                            : 'border-[var(--accent-secondary)]/70 bg-[var(--accent-secondary)]/20 text-[var(--text-primary)]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {vol.bolts > 0 && (
                      <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                        {Array.from({ length: vol.bolts }, (_, i) => (
                          <Zap
                            key={i}
                            className={`h-2.5 w-2.5 fill-current ${
                              vol.id === 'extreme'
                                ? 'text-rose-400'
                                : vol.id === 'high'
                                  ? 'text-amber-400'
                                  : 'text-sky-400'
                            }`}
                          />
                        ))}
                      </span>
                    )}
                    <span>{vol.label}</span>
                    <span className="text-[10px] opacity-75 tabular-nums">
                      ({volatilityCounts[vol.id]})
                    </span>
                  </button>
                )
              })}
            </div>

            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setSignatureFilter('all')
                  setVolatilityFilter('all')
                  setSortBy('popular')
                  setQuery('')
                }}
                className="text-xs font-bold text-[var(--accent-secondary)] hover:text-[var(--text-primary)]"
              >
                Reset filters ({filtered.length}/{allSlots.length})
              </button>
            )}
          </div>
        </div>
        </div>

        {/* Studio Atmosphere Audio Strip between hero/filter controls and slot showcase */}
        <StudioAtmosphereBanner contextLabel="Slots Floor" className="mt-3 md:mt-4" />

        {/* Rich Slot Cabinet Portrait Grid */}
        <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 md:mt-6 md:gap-3.5 lg:grid-cols-5">
          {filtered.map((record, index) => (
            <SlotCabinetCard key={record.game.slug} record={record} eager={index < 9} />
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
