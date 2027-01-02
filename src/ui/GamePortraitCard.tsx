import { useState, type CSSProperties, type MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { Heart, Play, Zap } from 'lucide-react'
import { catalogBySlug, type CatalogEntry, type CatalogVolatility } from '../core/catalog'
import { SLOT_TEMPLATES, type SlotTemplateId } from '../engines/slot/slotTemplates'
import { walletStore } from '../core/walletStore'
import { playSound } from '../core/audio'
import type { GameCatalogEntry } from '../core/types'

export type PortraitGameInput = GameCatalogEntry &
  Partial<Pick<CatalogEntry, 'volatility' | 'mechanicFamily' | 'mechanicLabel' | 'maxWin'>>

export interface GamePortraitCardProps {
  game: PortraitGameInput
  eager?: boolean
}

const FLAGSHIP_BOOST: Record<string, number> = {
  // Core studio pillars
  crash: 640,
  mines: 590,
  plinko: 520,
  dice: 470,
  limbo: 410,
  blackjack: 495,
  roulette: 360,
  slots: 430,
  baccarat: 310,
  keno: 290,
  tower: 260,
  wheel: 245,
  // New flagship releases & spotlight slots
  'jade-qipao-ways': 860,
  'mahjong-vip': 855,
  'baccarat-squeeze': 850,
  'three-card-poker': 848,
  'derby-live': 845,
  'prism-pop': 840,
  'obsidian-shatter': 835,
  'skin-jackpot': 830,
  'skin-coinflip': 825,
  'lightning-dice': 820,
  'ultimate-holdem': 815,
  'cyber-kitsune': 810,
  'valkyrie-frost': 795,
  'craps-live': 785,
  'skin-roulette': 780,
  'zeus-vs-hades': 775,
  'sky-blimp': 770,
  'dragons-fortune': 765,
  'bac-bo': 750,
  'pulse-markets': 740,
  'celestial-princess': 720,
  'moonlight-trinity': 610,
  'leverage-arena': 665,
  'stock-market-live': 545,
  'crazy-pachinko': 625,
  'mega-ball': 580,
  'bonus-battles': 510,
  'crazy-wheel': 485,
  'lightning-roulette': 475,
  'metropolis-tycoon': 450,
  'aviator-jetx': 470,
  'funky-disco': 395,
  'bankers-vault': 380,
  'dragon-tiger': 355,
  'wanted-revelation': 535,
  'gates-ascent': 515,
  'blue-samurai': 465,
  'phoenix-megaways': 455,
  'mansion-megaways': 445,
  'gummy-drops': 420,
}

/** Deterministic simulated player count per slug so card footers stay stable across renders. */
export function getSimulatedPlayers(slug: string): number {
  let hash = 2166136261
  for (let i = 0; i < slug.length; i += 1) {
    hash ^= slug.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const base = 64 + (Math.abs(hash) % 340)
  return base + (FLAGSHIP_BOOST[slug] ?? 0)
}

const HIGH_VOL_FALLBACK: Partial<Record<string, CatalogVolatility>> = {
  'jade-qipao-ways': 'Very High',
  'mahjong-vip': 'Medium',
  'baccarat-squeeze': 'Low',
  'three-card-poker': 'Med-High',
  'derby-live': 'High',
  'prism-pop': 'Very High',
  'obsidian-shatter': 'Very High',
  'skin-jackpot': 'Very High',
  'skin-coinflip': 'High',
  'lightning-dice': 'Very High',
  'ultimate-holdem': 'Medium',
  'cyber-kitsune': 'Very High',
  'valkyrie-frost': 'Very High',
  'zeus-vs-hades': 'Very High',
  'sky-blimp': 'Very High',
  'skin-roulette': 'High',
  'craps-live': 'Medium',
  'leverage-arena': 'Very High',
  'crazy-wheel': 'High',
  'lightning-roulette': 'High',
  crash: 'High',
  limbo: 'High',
  mines: 'High',
  plinko: 'Med-High',
}

function resolveSlotTemplate(slug: string) {
  const key = (slug === 'tomeoflife' ? 'tome-of-life' : slug) as SlotTemplateId
  return SLOT_TEMPLATES[key]
}

export function resolveGameVolatility(game: PortraitGameInput): CatalogVolatility | undefined {
  const template = resolveSlotTemplate(game.slug)
  const catalogMeta = catalogBySlug[game.slug]
  return template?.volatility ?? game.volatility ?? catalogMeta?.volatility ?? HIGH_VOL_FALLBACK[game.slug]
}

export function resolveGameMaxWin(game: PortraitGameInput): string | undefined {
  const template = resolveSlotTemplate(game.slug)
  const catalogMeta = catalogBySlug[game.slug]
  const maxWin = game.maxWin ?? catalogMeta?.maxWin ?? template?.maxWin
  if (maxWin) return maxWin
  const maxMult = game.maxMult ?? catalogMeta?.maxMult
  if (typeof maxMult === 'number' && Number.isFinite(maxMult) && maxMult > 0) {
    return `${maxMult.toLocaleString('en-US')}×`
  }
  return undefined
}

export function resolveGameMaxWinValue(game: PortraitGameInput): number {
  const catalogMeta = catalogBySlug[game.slug]
  const directMult = game.maxMult ?? catalogMeta?.maxMult
  if (typeof directMult === 'number' && Number.isFinite(directMult)) {
    return directMult
  }
  const label = resolveGameMaxWin(game)
  if (!label) return 0
  const parsed = Number.parseFloat(label.replace(/[,×x\s+]/gi, ''))
  return Number.isFinite(parsed) ? parsed : 0
}

function getVolatilityBoltMeta(volatility: CatalogVolatility): {
  count: number
  label: string
  activeClass: string
} {
  if (volatility === 'Very High') {
    return {
      count: 5,
      label: 'Extreme',
      activeClass: 'fill-rose-400 text-rose-400 drop-shadow-[0_0_4px_rgba(251,113,133,0.85)]',
    }
  }
  if (volatility === 'High') {
    return {
      count: 4,
      label: 'High',
      activeClass: 'fill-amber-400 text-amber-400 drop-shadow-[0_0_4px_rgba(251,191,36,0.75)]',
    }
  }
  if (volatility === 'Med-High') {
    return {
      count: 3,
      label: 'Med-High',
      activeClass: 'fill-yellow-300 text-yellow-300 drop-shadow-[0_0_4px_rgba(253,224,71,0.6)]',
    }
  }
  if (volatility === 'Low') {
    return {
      count: 1,
      label: 'Low',
      activeClass: 'fill-emerald-400 text-emerald-400 drop-shadow-[0_0_3px_rgba(52,211,153,0.7)]',
    }
  }
  return {
    count: 2,
    label: 'Medium',
    activeClass: 'fill-sky-400 text-sky-400 drop-shadow-[0_0_4px_rgba(56,189,248,0.65)]',
  }
}

export function VolatilityMiniBolts({ volatility }: { volatility: CatalogVolatility }) {
  const meta = getVolatilityBoltMeta(volatility)
  return (
    <span
      className="inline-flex shrink-0 items-center gap-[1px]"
      title={`Volatility: ${meta.label} (${meta.count}/5)`}
      aria-label={`Volatility ${meta.label}, ${meta.count} of 5`}
    >
      {[1, 2, 3, 4, 5].map((idx) => (
        <Zap
          key={idx}
          className={`h-2.5 w-2.5 ${idx <= meta.count ? meta.activeClass : 'text-white/15'}`}
        />
      ))}
    </span>
  )
}

/**
 * Covers that already contain a full baked-in 3D title logo inside their WebP artwork.
 * Never render a second title overlay on these slugs so cards never show double titles.
 */
export const BAKED_TITLE_COVER_SLUGS: ReadonlySet<string> = new Set([
  'neon-siren-2099',
  'crimson-empress',
  'astral-valkyrie',
  'sakura-phantom',
  'case-battles',
  'lightning-plinko',
  'metro-roll',
  'speed-blackjack',
])

const CS2_POSTER_SLUGS: ReadonlySet<string> = new Set([
  'cases',
  'case-battles',
  'skin-jackpot',
  'skin-coinflip',
  'skin-roulette',
  'upgrader',
  'roll',
  'packs',
  'diceduels',
  'clucknboom',
])

const IMPERIAL_JADE_SLUGS: ReadonlySet<string> = new Set([
  'jade-qipao-ways',
  'mahjong-vip',
  'dragons-fortune',
  'miko-spirit',
  'blue-samurai',
  'dragon-tiger',
  'bac-bo',
  'sicbo',
])

const CYBER_NEON_SLUGS: ReadonlySet<string> = new Set([
  'prism-pop',
  'cyber-kitsune',
  'obsidian-shatter',
  'derby-live',
  'lightning-dice',
  'lightning-roulette',
  'skin-roulette',
  'skin-jackpot',
  'skin-coinflip',
  'case-battles',
  'upgrader',
  'roll',
  'leverage-arena',
  'pulse-markets',
  'stock-market-live',
  'crash',
  'limbo',
  'aviator-jetx',
  'sky-blimp',
  'funky-disco',
  'crazy-pachinko',
  'celestial-princess',
  'moonlight-trinity',
  'bassline-bonus',
  'ghostblade-strike',
  'mega-ball',
  'crazy-wheel',
  'gummy-drops',
  'diceduels',
])

const MYTHIC_FROST_SLUGS: ReadonlySet<string> = new Set([
  'valkyrie-frost',
  'storm-banner',
])

const MYTHIC_FORGED_SLUGS: ReadonlySet<string> = new Set([
  'zeus-vs-hades',
  'valkyrie-frost',
  'gates-ascent',
  'storm-banner',
  'wanted-revelation',
  'dust-rail',
  'phoenix-megaways',
  'forge-anvil',
  'iron-fist',
  'coop-cluck',
  'scarab-spin',
  'mummy-cascade',
  'vault-rush',
  'bankers-vault',
  'metropolis-tycoon',
  'mansion-megaways',
  'rock-gods',
  'river-catcher',
  'bass-bayou',
  'bars',
  'bonus-battles',
  'tomeoflife',
])

const POSTER_FLARE_BY_SLUG: Readonly<Record<string, string>> = {
  'jade-qipao-ways': '2,000 WAYS',
  'mahjong-vip': '50× FAN PARLOR',
  'baccarat-squeeze': 'VIP SQUEEZE',
  'three-card-poker': '1,000:1 BONUS',
  'ultimate-holdem': "GTO HOLD'EM",
  'derby-live': '120× EXACTA',
  'prism-pop': '7×7 CLUSTER',
  'obsidian-shatter': '46,656 WAYS',
  'lightning-dice': '1,000× LIGHTNING',
  'lightning-roulette': '500× LIGHTNING',
  'celestial-princess': '1,000× TUMBLE',
  'moonlight-trinity': '5×5 SPELL GRID',
  'zeus-vs-hades': '100× VS WILDS',
  'cyber-kitsune': '9-TAIL WILDS',
  'valkyrie-frost': 'WALKING WILDS',
  'dragons-fortune': '12,000× RESPIN',
  'phoenix-megaways': '46,656 WAYS',
  'mansion-megaways': '46,656 WAYS',
  'wanted-revelation': '100× DUEL WILDS',
  'gates-ascent': 'PAY-ANYWHERE',
  'gummy-drops': 'CANDY CLUSTER',
  'bac-bo': '88× DICE TIE',
  'craps-live': 'VIP CRAPS',
  'dragon-tiger': '50:1 SUITED TIE',
  'skin-jackpot': 'CS2 JACKPOT',
  'skin-coinflip': 'CS2 1V1 DUEL',
  'skin-roulette': '14× CS2 WHEEL',
  cases: 'CS2 CASES',
  upgrader: 'CS2 RADAR',
  roll: 'CS2 15-TILE',
  packs: 'CS2 FOIL PACKS',
  diceduels: 'CS2 PVP DICE',
  clucknboom: 'CS2 C4 GRID',
  'leverage-arena': '1,000× PERPS',
  'pulse-markets': '10× STRIKE ZONES',
  'stock-market-live': 'LIVE CANDLES',
  'sky-blimp': '50,000× LADDER',
  'aviator-jetx': 'DUAL COCKPIT',
  'crazy-wheel': '54-SEG WHEEL',
  'crazy-pachinko': 'PACHINKO DROP',
  'mega-ball': '100× MEGA BALL',
  'metropolis-tycoon': '3D CITY BOARD',
  'bankers-vault': 'AI BANKER',
  'funky-disco': '64-SEG WHEEL',
  'bonus-battles': 'PVP SHOWDOWN',
  blackjack: '3:2 CLASSIC',
  baccarat: 'VIP SALON',
  poker: 'GTO TABLES',
  roulette: 'SINGLE ZERO',
  sicbo: 'TRIPLE DICE',
  videopoker: 'JACKS OR BETTER',
  war: 'HIGH CARD',
  crash: 'LIVE ROCKET',
  mines: '5×5 BOMB GRID',
  plinko: '16-ROW PEGS',
  limbo: 'INSTANT TARGET',
  dice: 'TURBO DICE',
  keno: '40-TILE DRAW',
  tower: 'FLOOR CLIMBER',
  hilo: 'CARD STREAK',
  wheel: 'PRIZE WHEEL',
  diamonds: '5-GEM CLUSTER',
  pump: 'PRESSURE BURST',
  drill: 'DEEP CORE',
  slide: 'LASER RAIL',
  color: 'TRIPLE ORB',
  coinflip: '50/50 TOSS',
  flip: 'TURBO STREAK',
  lottery: '6-BALL JACKPOT',
  tarot: 'ARCANA REVEAL',
  tomeoflife: 'MYSTIC GRIMOIRE',
  guess: 'VAULT LOCK',
  chickencross: 'LANE RUN',
  dino: 'CYBER DASH',
  snakes: 'SERPENT TRAIL',
  moles: 'WHACK GRID',
  rps: 'CYBER DUEL',
  darts: 'BULLSEYE',
  slots: '32 SLOT STUDIO',
}

export type PosterThemeId = 'imperial' | 'cyber' | 'mythic' | 'vip'

export interface PosterStyleSpec {
  theme: PosterThemeId
  studioCrest: string
  flareLabel: string
  vignetteStyle: CSSProperties
  titleGradient: string
  titleFilter: string
  dividerClass: string
  dividerGemClass: string
  flareClass: string
  crestClass: string
}

function truncatePosterFlare(raw: string): string {
  const cleaned = raw.trim().toUpperCase()
  if (cleaned.length <= 18) return cleaned
  return `${cleaned.slice(0, 17).trimEnd()}…`
}

function resolvePosterFlare(game: PortraitGameInput): string {
  const preset = POSTER_FLARE_BY_SLUG[game.slug]
  if (preset) return preset
  const catalogMeta = catalogBySlug[game.slug]
  const mechanic = game.mechanicLabel ?? catalogMeta?.mechanicLabel
  if (mechanic) return truncatePosterFlare(mechanic)
  if (CS2_POSTER_SLUGS.has(game.slug)) return 'CS2 ARENA'
  if (game.category === 'tables') return 'VIP TABLES'
  if (game.category === 'slots') return 'STUDIO REELS'
  return 'PROVABLY FAIR'
}

function resolveStudioCrest(game: PortraitGameInput): string {
  if (CS2_POSTER_SLUGS.has(game.slug)) return 'CS2 ARENA'
  if (game.category === 'tables') return 'GAMPO TABLES'
  if (game.category === 'slots') return 'GAMPO STUDIO'
  return 'GAMPO ORIGINALS'
}

export function resolvePosterStyle(game: PortraitGameInput): PosterStyleSpec {
  const studioCrest = resolveStudioCrest(game)
  const flareLabel = resolvePosterFlare(game)

  if (IMPERIAL_JADE_SLUGS.has(game.slug)) {
    return {
      theme: 'imperial',
      studioCrest,
      flareLabel,
      vignetteStyle: {
        background:
          'linear-gradient(to top, rgba(3, 20, 15, 0.96) 0%, rgba(5, 31, 22, 0.8) 48%, rgba(4, 24, 18, 0.24) 78%, transparent 100%)',
      },
      titleGradient: 'linear-gradient(180deg, #fffbe0 0%, #f5c451 48%, #b45309 100%)',
      titleFilter:
        'drop-shadow(0 2px 0 rgba(10,6,2,0.98)) drop-shadow(0 5px 14px rgba(0,0,0,0.92)) drop-shadow(0 0 10px rgba(245,196,81,0.34))',
      dividerClass: 'bg-gradient-to-r from-transparent via-[#f5c451]/85 to-transparent',
      dividerGemClass: 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.95)]',
      flareClass:
        'border-[#f5c451]/55 bg-[#051f16]/90 text-[#fde68a] shadow-[0_2px_10px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,251,224,0.22)]',
      crestClass: 'text-emerald-300/90',
    }
  }

  if (CYBER_NEON_SLUGS.has(game.slug)) {
    return {
      theme: 'cyber',
      studioCrest,
      flareLabel,
      vignetteStyle: {
        background:
          'linear-gradient(to top, rgba(4, 8, 18, 0.96) 0%, rgba(7, 13, 28, 0.8) 48%, rgba(7, 13, 28, 0.24) 78%, transparent 100%)',
      },
      titleGradient: 'linear-gradient(180deg, #ffffff 0%, #e0f2fe 45%, var(--card-accent) 100%)',
      titleFilter:
        'drop-shadow(0 2px 0 rgba(2,6,16,0.98)) drop-shadow(0 5px 14px rgba(0,0,0,0.92)) drop-shadow(0 0 10px color-mix(in srgb, var(--card-accent) 52%, transparent))',
      dividerClass: 'bg-gradient-to-r from-transparent via-[var(--card-accent)] to-transparent',
      dividerGemClass: 'bg-[var(--card-accent)] shadow-[0_0_8px_var(--card-accent)]',
      flareClass:
        'border-[color-mix(in_srgb,var(--card-accent)_60%,white_15%)] bg-[#060c18]/88 text-white shadow-[0_2px_10px_rgba(0,0,0,0.7),0_0_12px_color-mix(in_srgb,var(--card-accent)_30%,transparent)]',
      crestClass: 'text-[color-mix(in_srgb,var(--card-accent)_82%,white_18%)]',
    }
  }

  if (MYTHIC_FORGED_SLUGS.has(game.slug)) {
    const isFrost = MYTHIC_FROST_SLUGS.has(game.slug)
    return {
      theme: 'mythic',
      studioCrest,
      flareLabel,
      vignetteStyle: {
        background: isFrost
          ? 'linear-gradient(to top, rgba(5, 13, 24, 0.96) 0%, rgba(8, 22, 38, 0.8) 48%, rgba(8, 22, 38, 0.24) 78%, transparent 100%)'
          : 'linear-gradient(to top, rgba(12, 8, 5, 0.96) 0%, rgba(20, 13, 8, 0.8) 48%, rgba(14, 9, 6, 0.24) 78%, transparent 100%)',
      },
      titleGradient: isFrost
        ? 'linear-gradient(180deg, #ffffff 0%, #e0f2fe 45%, #7dd3fc 80%, #0284c7 100%)'
        : 'linear-gradient(180deg, #fffdf2 0%, #fde68a 44%, #f59e0b 78%, #b45309 100%)',
      titleFilter: 'drop-shadow(0 2px 0 rgba(0,0,0,0.96)) drop-shadow(0 5px 14px rgba(0,0,0,0.92))',
      dividerClass: isFrost
        ? 'bg-gradient-to-r from-transparent via-sky-300/85 to-transparent'
        : 'bg-gradient-to-r from-transparent via-amber-300/85 to-transparent',
      dividerGemClass: isFrost
        ? 'bg-sky-300 shadow-[0_0_6px_rgba(125,211,252,0.95)]'
        : 'bg-amber-300 shadow-[0_0_6px_rgba(252,211,77,0.9)]',
      flareClass: isFrost
        ? 'border-sky-300/45 bg-[#071526]/90 text-sky-100 shadow-[0_2px_10px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.18)]'
        : 'border-amber-300/45 bg-[#120d08]/90 text-amber-200 shadow-[0_2px_10px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.16)]',
      crestClass: isFrost ? 'text-sky-200/90' : 'text-amber-300/90',
    }
  }

  return {
    theme: 'vip',
    studioCrest,
    flareLabel,
    vignetteStyle: {
      background:
        'linear-gradient(to top, rgba(5, 13, 18, 0.96) 0%, rgba(7, 18, 24, 0.78) 48%, rgba(5, 13, 18, 0.22) 78%, transparent 100%)',
    },
    titleGradient: 'linear-gradient(180deg, #ffffff 0%, #fef3c7 50%, #f5c451 100%)',
    titleFilter: 'drop-shadow(0 2px 0 rgba(0,0,0,0.96)) drop-shadow(0 5px 14px rgba(0,0,0,0.92))',
    dividerClass: 'bg-gradient-to-r from-transparent via-emerald-400/80 to-transparent',
    dividerGemClass: 'bg-[#f5c451] shadow-[0_0_6px_rgba(245,196,81,0.9)]',
    flareClass:
      'border-emerald-400/45 bg-[#06131a]/90 text-emerald-200 shadow-[0_2px_10px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,255,255,0.14)]',
    crestClass: 'text-[#f5c451]/90',
  }
}

export function GamePortraitCard({ game, eager = false }: GamePortraitCardProps) {
  const favorited = walletStore((s) => s.favorites.includes(game.slug))
  const pinned = walletStore((s) => s.pinnedGames.includes(game.slug))
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const toggleFavorite = walletStore((s) => s.toggleFavorite)
  const togglePinnedGame = walletStore((s) => s.togglePinnedGame)
  const [imgFailed, setImgFailed] = useState(false)

  const starred = favorited || pinned
  const playingCount = getSimulatedPlayers(game.slug)
  const volatility = resolveGameVolatility(game)
  const maxWin = resolveGameMaxWin(game)
  const isNew = Boolean(game.isNew || game.badge === 'NEW')
  const showPosterOverlay = !imgFailed && !BAKED_TITLE_COVER_SLUGS.has(game.slug)
  const posterStyle = showPosterOverlay ? resolvePosterStyle(game) : null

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

  const cardStyle = { '--card-accent': game.accent } as CSSProperties

  return (
    <article className="group flex flex-col" style={cardStyle}>
      <Link
        to={game.route}
        className="block focus:outline-none focus-visible:rounded-xl focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
      >
        {/* Pure edge-to-edge full-bleed 3:4 glossy studio artwork frame */}
        <div
          className="relative aspect-[3/4] w-full overflow-hidden rounded-[var(--card-radius)] border border-[var(--border)] bg-[var(--bg-surface)] shadow-[0_6px_18px_rgba(0,0,0,0.34)] transition-all duration-200 ease-out group-hover:-translate-y-1.5 group-hover:border-[color-mix(in_srgb,var(--card-accent)_72%,white_15%)] group-hover:shadow-[0_18px_36px_rgba(0,0,0,0.56),0_0_0_1px_color-mix(in_srgb,var(--card-accent)_55%,transparent),0_0_24px_color-mix(in_srgb,var(--card-accent)_30%,transparent)]"
        >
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
                background: `radial-gradient(circle at 30% 20%, ${game.accent}44, transparent 62%), linear-gradient(160deg, var(--bg-surface) 0%, var(--bg-canvas) 100%)`,
              }}
            >
              <span className="text-3xl font-black tracking-tight text-white/90">
                {game.title.slice(0, 2).toUpperCase()}
              </span>
            </div>
          )}

          {/* Subtle top specular gloss sheen */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-white/[0.1] via-white/[0.02] to-transparent opacity-60 transition-opacity duration-300 group-hover:opacity-100"
          />

          {/* Top-left sleek foil badge (single uncluttered pill: NEW or MAX WIN) */}
          {(isNew || maxWin) && (
            <div className="pointer-events-none absolute left-1.5 top-1.5 z-10 max-w-[calc(100%-2.25rem)] sm:left-2 sm:top-2 sm:max-w-[calc(100%-3rem)]">
              {isNew ? (
                <span className="inline-flex items-center rounded-full border border-emerald-200/60 bg-gradient-to-r from-[#00e701] to-[#10b981] px-1.5 py-[2px] text-[9px] font-black leading-none tracking-[0.1em] text-[#031b08] uppercase shadow-[0_0_12px_rgba(0,231,1,0.48)] sm:px-2 sm:py-0.5 sm:tracking-[0.14em]">
                  NEW
                </span>
              ) : (
                <span className="inline-flex max-w-full truncate items-center rounded-full border border-amber-300/35 bg-[linear-gradient(135deg,rgba(10,15,24,0.88),rgba(28,36,48,0.8))] px-1.5 py-[2px] text-[9px] font-black leading-none tracking-tight text-amber-200 uppercase shadow-[0_2px_10px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.16)] backdrop-blur-md tabular-nums sm:px-2 sm:py-0.5 sm:tracking-wider">
                  <span className="hidden sm:inline">MAX&nbsp;</span>
                  {maxWin}
                </span>
              )}
            </div>
          )}

          {/* Theme-matched 3D Studio Title-Logo Poster Overlay (anchored along bottom ~30%) */}
          {posterStyle && (
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] flex flex-col items-center px-2 pb-2 pt-8 text-center sm:px-2.5 sm:pb-2.5 sm:pt-11"
              style={posterStyle.vignetteStyle}
            >
              <div className="mb-0.5 flex w-full max-w-[94%] items-center justify-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={`h-px max-w-[20px] flex-1 ${posterStyle.dividerClass}`}
                />
                <span
                  className={`truncate text-[6.5px] font-extrabold tracking-[0.16em] uppercase sm:text-[7.5px] ${posterStyle.crestClass}`}
                >
                  {posterStyle.studioCrest}
                </span>
                <span
                  aria-hidden="true"
                  className={`h-px max-w-[20px] flex-1 ${posterStyle.dividerClass}`}
                />
              </div>

              <div className="w-full" style={{ filter: posterStyle.titleFilter }}>
                <span
                  className="block line-clamp-2 break-words bg-clip-text text-[12px] font-black leading-[1.05] tracking-[0.015em] text-transparent uppercase sm:text-[15px] sm:leading-[1.05]"
                  style={{ backgroundImage: posterStyle.titleGradient }}
                >
                  {game.title}
                </span>
              </div>

              <span
                className={`mt-1 inline-flex max-w-full truncate items-center gap-1 rounded-full border px-1.5 py-[2px] text-[7.5px] font-black leading-none tracking-[0.12em] uppercase backdrop-blur-sm sm:mt-1.5 sm:px-2 sm:py-[2.5px] sm:text-[8.5px] ${posterStyle.flareClass}`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1 w-1 shrink-0 rounded-full ${posterStyle.dividerGemClass}`}
                />
                <span className="truncate">{posterStyle.flareLabel}</span>
              </span>
            </div>
          )}

          {/* Hover-only centered frosted-emerald PLAY pill overlay */}
          <div className="pointer-events-none absolute inset-0 z-10 hidden items-center justify-center bg-black/0 transition-colors duration-200 group-hover:bg-black/32 sm:flex">
            <span className="inline-flex translate-y-2 scale-95 items-center gap-1.5 rounded-full border border-emerald-300/65 bg-[linear-gradient(135deg,rgba(0,231,1,0.28),rgba(16,185,129,0.22))] px-3.5 py-1.5 text-[11px] font-black tracking-[0.14em] text-white uppercase opacity-0 shadow-[0_8px_24px_rgba(0,231,1,0.34),inset_0_1px_0_rgba(255,255,255,0.3)] backdrop-blur-md transition-all duration-200 group-hover:translate-y-0 group-hover:scale-100 group-hover:opacity-100">
              <Play className="h-3 w-3 fill-[var(--accent-primary)] text-[var(--accent-primary)]" />
              PLAY
            </span>
          </div>

          {/* Top-right 1-tap Favorite heart toggle */}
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
        </div>

        {/* Sleek minimal 2-row studio footer directly below the artwork */}
        <div className="mt-1.5 px-0.5 sm:mt-2">
          {/* Row 1: Game Title (1–2 lines on compact 3-col mobile) + Volatility Mini-Bolts on sm+ */}
          <div className="flex items-start justify-between gap-1 sm:items-center sm:gap-1.5">
            <h3 className="min-w-0 flex-1 line-clamp-2 text-[11px] font-bold leading-[1.2] text-[var(--text-primary)] transition-colors group-hover:text-[var(--accent-primary)] sm:line-clamp-1 sm:truncate sm:text-[12.5px] sm:leading-tight">
              {game.title}
            </h3>
            {volatility && (
              <span className="hidden shrink-0 sm:inline-flex">
                <VolatilityMiniBolts volatility={volatility} />
              </span>
            )}
          </div>

          {/* Row 2: Live emerald pulse dot + simulated playing count + subtle RTP pill */}
          <div className="mt-0.5 flex items-center gap-1 text-[9.5px] font-medium text-[var(--text-muted)] tabular-nums sm:mt-1 sm:gap-1.5 sm:text-[11px]">
            <span className="relative flex h-1.5 w-1.5 shrink-0 items-center justify-center sm:h-2 sm:w-2" aria-hidden="true">
              {!reducedMotion && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent-primary)] opacity-45" />
              )}
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[var(--accent-primary)] shadow-[0_0_6px_rgba(0,231,1,0.9)]" />
            </span>
            <span className="font-semibold text-[var(--text-secondary)]">
              {playingCount.toLocaleString('en-US')}
            </span>
            <span className="hidden truncate sm:inline">playing</span>
            <span className="ml-auto shrink-0 rounded border border-white/[0.07] bg-[var(--bg-surface)]/90 px-1 py-[1px] text-[8.5px] font-bold leading-none text-emerald-300/90 tabular-nums sm:px-1.5 sm:py-0.5 sm:text-[10px]">
              {game.rtpPct.toFixed(1)}%
            </span>
          </div>
        </div>
      </Link>
    </article>
  )
}
