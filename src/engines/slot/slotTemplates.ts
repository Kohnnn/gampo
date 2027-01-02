import type { FairnessReceipt } from '../../core/types'

export const STANDALONE_SLOT_IDS = [
  'vault-rush',
  'river-catcher',
  'dust-rail',
  'storm-banner',
  'bassline-bonus',
  'scarab-spin',
  'bars',
  'blue-samurai',
  'wanted-revelation',
  'gates-ascent',
  'bass-bayou',
  'mummy-cascade',
  'phoenix-megaways',
  'mansion-megaways',
  'ghostblade-strike',
  'iron-fist',
  'coop-cluck',
  'miko-spirit',
  'forge-anvil',
  'gummy-drops',
  'dragons-fortune',
  'zeus-vs-hades',
  'cyber-kitsune',
  'valkyrie-frost',
  'crimson-empress',
  'neon-siren-2099',
  'astral-valkyrie',
  'sakura-phantom',
  'prism-pop',
  'obsidian-shatter',
  'jade-qipao-ways',
] as const

export type StandaloneSlotId = (typeof STANDALONE_SLOT_IDS)[number]
export type SlotTemplateId = StandaloneSlotId | 'tome-of-life'

export type SlotMechanicFamily =
  | 'megaways'
  | 'tumble'
  | 'expanding-wilds'
  | 'collector'
  | 'classic'

export type SlotSignatureMechanic =
  | 'hold-and-win'
  | 'collector-trail'
  | 'duel-vs'
  | 'orb-accumulator'
  | 'multiplier-spots'
  | 'katana-xsplit'
  | 'xnudge-express'
  | 'roaming-lanterns'
  | 'thunder-sync'
  | 'charge-meter'
  | 'book-expand'
  | 'megaways-tracker'
  | 'vegas-wheel'
  | 'sandstorm-chain'
  | 'cluster-jumping-wilds'
  | 'xbomb-row-shatter'
  | 'gold-plated-ways'

export type SlotCabinetTheme =
  | 'vault-steel'
  | 'bayou-dock'
  | 'western-saloon'
  | 'olympus-marble'
  | 'rock-equalizer'
  | 'egypt-sandstone'
  | 'vegas-chrome'
  | 'cyber-katana'
  | 'phoenix-flame'
  | 'gothic-manor'
  | 'iron-arena'
  | 'arcade-coop'
  | 'dojo-torii'
  | 'forge-ember'
  | 'candy-cloud'
  | 'arcane-tome'

export type SlotAmbientParticle =
  | 'gold-dust'
  | 'bubbles'
  | 'embers'
  | 'lightning-rain'
  | 'equalizer-bars'
  | 'sandstorm'
  | 'neon-grid'
  | 'petals'
  | 'candy-sparkles'
  | 'feathers'
  | 'arcane-runes'
  | 'snow-sparks'

export interface FeatureBuyTier {
  id: 'boost' | 'standard' | 'super'
  label: string
  subtitle: string
  costMultiplier: number
  guaranteedScatters?: number
  startMultiplier?: number
  badge: string
}

export type SlotVolatility = 'Low' | 'Medium' | 'Med-High' | 'High' | 'Very High'

export type SlotEngineStyle =
  | 'standard-5x3'
  | 'slasher-5x4'
  | 'megaways-6r'
  | 'fortune-3x3'
  | 'tumble-6x5'
  | 'trinity-5x5'
  | 'cluster-7x7'
  | 'shatter-6x6'
  | 'ways-2000-45554'

export type SlotSymbolKind = 'regular' | 'wild' | 'scatter' | 'bonus' | 'multiplier'

export interface SlotSymbolDefinition {
  id: string
  label: string
  kind: SlotSymbolKind
  color: number
  weight: number
  asset: string
  payouts: Record<number, number>
  /** When true, render a crisp procedural metallic badge in Pixi/UI instead of a clipped rank bitmap. */
  proceduralRank?: boolean
  /** Distinct badge text stamped on special symbols (wild/scatter/bonus/multiplier) so they never look like plain premium copies. */
  badgeText?: string
  /** Dedicated glow accent color (0xRRGGBB) distinguishing special symbols from regular illustrated premiums. */
  glowColor?: number
  /** Dedicated CSS hex glow accent color for UI badges/halos on special symbols. */
  glowHex?: string
}

export interface SlotAtmosphere {
  surface: number
  surfaceDeep: number
  rim: number
  glow: number
  highlight: number
  accentHex: string
}

export type SlotUniqueTwistId =
  | 'vault-door-pick'
  | 'river-golden-net'
  | 'heist-car-ladder'
  | 'storm-column-lock'
  | 'amp-overdrive'
  | 'pharaoh-expanding-book'
  | 'vegas-neon-wheel'
  | 'shogun-cross-slash'
  | 'wanted-3-bonus-duel'
  | 'olympus-summit-tower'
  | 'bayou-gator-hook'
  | 'sarcophagus-rescue'
  | 'phoenix-rising-ways'
  | 'mansion-mystery-doors'
  | 'phantom-twin-clone'
  | 'ko-combo-uppercut'
  | 'golden-egg-nest'
  | 'lantern-merge-mult'
  | 'molten-anvil-upgrade'
  | 'sugar-bomb-detonator'
  | 'arcane-dual-chapter'
  | 'dragon-pearl-respin'
  | 'olympus-hades-realm'
  | 'kitsune-nine-tail-slash'
  | 'frost-walking-vault'
  | 'empress-dragon-hold'
  | 'siren-overdrive-ways'
  | 'astral-eclipse-frames'
  | 'sakura-blood-moon-xways'
  | 'prism-jumping-clusters'
  | 'obsidian-row-shatter'
  | 'jade-qipao-gold-ways'

export interface SlotUniqueEvent {
  twistId: SlotUniqueTwistId
  headline: string
  detail: string
  bonusMultiplier?: number
  affectedCells?: Array<[number, number]>
  accentHex?: string
}

export interface SlotTemplate {
  id: SlotTemplateId
  title: string
  subtitle: string
  mechanicFamily: SlotMechanicFamily
  mechanicLabel: string
  signatureMechanic: SlotSignatureMechanic
  uniqueTwist: SlotUniqueTwistId
  uniqueTwistBadge: string
  uniqueTwistDesc: string
  cabinetTheme: SlotCabinetTheme
  ambientParticle: SlotAmbientParticle
  mechanicBadge: string
  mechanicShortBadge: string
  bgmTheme: string
  mechanicDescription: string
  featureBuyTiers: readonly FeatureBuyTier[]
  volatility: SlotVolatility
  maxWin: string
  cover: string
  nominalRtpPct: number
  reels: number
  rows: number
  minRows?: number
  maxRows?: number
  freeSpinCount: number
  multiplier: number
  duelMaxMultiplier?: number
  collectorValues?: readonly number[]
  atmosphere: SlotAtmosphere
  symbols: readonly SlotSymbolDefinition[]
  /** Dedicated full-reel vertical Expanded Wild splash art asset URL, when available. */
  expandedWildAsset?: string
  /** Dedicated mascot portrait asset URL, when available. */
  mascotAsset?: string
  /** Dedicated alternate-realm mascot portrait asset URL, when available. */
  altMascotAsset?: string
  /** Dedicated expressive Win/Celebrate mascot sprite URL, when available. */
  mascotWinAsset?: string
  /** Dedicated widescreen backdrop asset URL, when available. */
  backdropAsset?: string
  /** Dedicated alternate-realm widescreen backdrop asset URL, when available. */
  altBackdropAsset?: string
  /** Dedicated feature vignette asset URL, when available. */
  featureVignetteAsset?: string
  /** Enables dual-realm Olympus/Hades volatility & visual switching inside the slot cabinet. */
  supportsRealmToggle?: boolean
  /** Explicit mechanical archetype tag differentiating GamPo slot engine families. */
  engineStyle?: SlotEngineStyle
  /** Optional mascot character name and stage role metadata. */
  mascotName?: string
  mascotTitle?: string
  /** Optional bespoke mascot hype/win dialogue callouts. */
  mascotDialogue?: readonly string[]
  mascotCelebrateCallout?: string
  /** A direct, user-facing disclosure suitable for the simulator UI. */
  rtpDisclosure: string
}

const asset = (path: string) => `/assets/games/slots/${path}`
const cover = (slug: string) => `/assets/games/covers/${slug}.webp`

interface TemplateConfig {
  id: SlotTemplateId
  title: string
  subtitle: string
  mechanicFamily: SlotMechanicFamily
  mechanicLabel: string
  signatureMechanic: SlotSignatureMechanic
  engineStyle?: SlotEngineStyle
  expandedWildAsset?: string
  mascotAsset?: string
  altMascotAsset?: string
  mascotWinAsset?: string
  backdropAsset?: string
  altBackdropAsset?: string
  featureVignetteAsset?: string
  supportsRealmToggle?: boolean
  mascotName?: string
  mascotTitle?: string
  mascotDialogue?: readonly string[]
  mascotCelebrateCallout?: string
  cabinetTheme: SlotCabinetTheme
  ambientParticle: SlotAmbientParticle
  mechanicBadge: string
  mechanicShortBadge?: string
  bgmTheme?: string
  mechanicDescription: string
  featureBuyTiers: readonly FeatureBuyTier[]
  volatility: SlotVolatility
  maxWin: string
  coverPath?: string
  nominalRtpPct: number
  directory: string
  prefix: string
  rankDirectory?: string
  rankPrefix?: string
  symbolAssets?: Partial<Record<'hero' | 'mid1' | 'mid2' | 'wild' | 'scatter' | 'bonus' | 'multiplier', string>>
  reels?: number
  rows?: number
  minRows?: number
  maxRows?: number
  freeSpinCount?: number
  duelMaxMultiplier?: number
  collectorValues?: readonly number[]
  atmosphere: SlotAtmosphere
  premiumLabels?: [string, string, string]
  /** Per-template Strict calibration multiplier applied cleanly to regular & wild paytables. */
  paytableScale?: number
  /** Per-template calibrated symbol weights. */
  wildWeight?: number
  scatterWeight?: number
  bonusWeight?: number
  multWeight?: number
  rankWeights?: readonly [number, number, number, number, number]
  premiumWeights?: readonly [number, number, number]
}

const CLIPPED_TEN_PREFIXES = new Set<string>()

const SLOT_BGM_THEMES: Record<SlotTemplateId, string> = {
  'vault-rush': 'vault',
  'river-catcher': 'catcher',
  'dust-rail': 'western',
  'storm-banner': 'mythic',
  'bassline-bonus': 'rock',
  'scarab-spin': 'mythic',
  bars: 'bars',
  'blue-samurai': 'cyber',
  'wanted-revelation': 'wanted',
  'gates-ascent': 'olympus',
  'bass-bayou': 'bayou',
  'mummy-cascade': 'mummy',
  'phoenix-megaways': 'phoenix',
  'mansion-megaways': 'mansion',
  'ghostblade-strike': 'ronin',
  'iron-fist': 'iron',
  'coop-cluck': 'coop',
  'miko-spirit': 'spirit',
  'forge-anvil': 'forge',
  'gummy-drops': 'gummy',
  'dragons-fortune': 'phoenix',
  'zeus-vs-hades': 'olympus',
  'cyber-kitsune': 'cyber',
  'valkyrie-frost': 'mythic',
  'crimson-empress': 'phoenix',
  'neon-siren-2099': 'cyber',
  'astral-valkyrie': 'mythic',
  'sakura-phantom': 'spirit',
  'prism-pop': 'gummy',
  'obsidian-shatter': 'forge',
  'jade-qipao-ways': 'spirit',
  'tome-of-life': 'mummy',
}

const SLOT_MECHANIC_SHORT_BADGES: Record<SlotTemplateId, string> = {
  'vault-rush': 'HOLD & WIN',
  'river-catcher': 'FISHER TRAIL',
  'dust-rail': 'xNUDGE',
  'storm-banner': 'THUNDER SYNC',
  'bassline-bonus': 'AMP METER',
  'scarab-spin': 'BOOK EXPAND',
  bars: 'VEGAS WHEEL',
  'blue-samurai': 'xSPLIT',
  'wanted-revelation': 'VS DUEL',
  'gates-ascent': 'ZEUS ORBS',
  'bass-bayou': 'FISHER TRAIL',
  'mummy-cascade': 'SANDSTORM',
  'phoenix-megaways': 'MEGAWAYS',
  'mansion-megaways': 'MEGAWAYS',
  'ghostblade-strike': 'xSPLIT',
  'iron-fist': 'KO DUEL',
  'coop-cluck': 'EGG SPOTS',
  'miko-spirit': 'LANTERNS',
  'forge-anvil': 'FORGE METER',
  'gummy-drops': 'CANDY SPOTS',
  'dragons-fortune': 'HOLD & RESPIN',
  'zeus-vs-hades': 'VS REALM',
  'cyber-kitsune': '9-TAIL SLASH',
  'valkyrie-frost': 'FROST VAULT',
  'crimson-empress': 'DRAGON ORBS',
  'neon-siren-2099': 'OVERDRIVE WAYS',
  'astral-valkyrie': 'ECLIPSE FRAMES',
  'sakura-phantom': 'BLOOD MOON xWAYS',
  'prism-pop': 'JUMPING WILDS',
  'obsidian-shatter': 'xBOMB SHATTER',
  'jade-qipao-ways': 'GOLD WAYS 2000',
  'tome-of-life': 'BOOK EXPAND',
}

const SLOT_ENGINE_STYLES: Record<SlotTemplateId, SlotEngineStyle> = {
  'vault-rush': 'fortune-3x3',
  'river-catcher': 'standard-5x3',
  'dust-rail': 'slasher-5x4',
  'storm-banner': 'slasher-5x4',
  'bassline-bonus': 'slasher-5x4',
  'scarab-spin': 'standard-5x3',
  bars: 'standard-5x3',
  'blue-samurai': 'slasher-5x4',
  'wanted-revelation': 'trinity-5x5',
  'gates-ascent': 'megaways-6r',
  'bass-bayou': 'standard-5x3',
  'mummy-cascade': 'slasher-5x4',
  'phoenix-megaways': 'megaways-6r',
  'mansion-megaways': 'megaways-6r',
  'ghostblade-strike': 'slasher-5x4',
  'iron-fist': 'slasher-5x4',
  'coop-cluck': 'fortune-3x3',
  'miko-spirit': 'slasher-5x4',
  'forge-anvil': 'slasher-5x4',
  'gummy-drops': 'tumble-6x5',
  'dragons-fortune': 'fortune-3x3',
  'zeus-vs-hades': 'trinity-5x5',
  'cyber-kitsune': 'slasher-5x4',
  'valkyrie-frost': 'slasher-5x4',
  'crimson-empress': 'fortune-3x3',
  'neon-siren-2099': 'megaways-6r',
  'astral-valkyrie': 'slasher-5x4',
  'sakura-phantom': 'megaways-6r',
  'prism-pop': 'cluster-7x7',
  'obsidian-shatter': 'shatter-6x6',
  'jade-qipao-ways': 'ways-2000-45554',
  'tome-of-life': 'standard-5x3',
}

const SLOT_UNIQUE_TWISTS: Record<
  SlotTemplateId,
  { id: SlotUniqueTwistId; badge: string; desc: string }
> = {
  'vault-rush': {
    id: 'vault-door-pick',
    badge: 'VAULT DOOR PICK',
    desc: 'Crack 1 of 3 Armored Steel Vault Doors before Hold & Win Respin 1 to pre-lock a Collector, Doubler ×2, or 50× Gold Coin — fill or match all center 3×3 positions for a 10× Full-Board Fortune Bonus!',
  },
  'river-catcher': {
    id: 'river-golden-net',
    badge: 'GOLDEN NET TRAIL',
    desc: 'Fisherman casts a Golden Net across the 12-step river trail, sweeping catch values through 2×, 3×, and 10× retrigger stages.',
  },
  'dust-rail': {
    id: 'heist-car-ladder',
    badge: 'HEIST CAR LADDER',
    desc: 'Select your Heist Train Car before Free Spins — Engine Wilds, Gold Car +2× floor, or Armored Safe Sticky multiplier upgrades.',
  },
  'storm-banner': {
    id: 'storm-column-lock',
    badge: 'STORM COLUMN LOCK',
    desc: 'Choose which adjacent Thunder-Synced columns (Reels 1–2, 2–3, or 3–4) stay locked in unison throughout Free Spins.',
  },
  'bassline-bonus': {
    id: 'amp-overdrive',
    badge: 'AMP OVERDRIVE',
    desc: 'Cyber-Idol DJ Nova charges the 4-stage neon synth equalizer on every beat cascade — dropping Random Wilds, Symbol Upgrades, Mega 3×3 blocks, and Stage Overdrive 5×!',
  },
  'scarab-spin': {
    id: 'pharaoh-expanding-book',
    badge: 'PHARAOH EXPANDING BOOK',
    desc: 'Sacred Book consecrates a desert relic that expands vertically across reels and pays non-adjacent across all 5 lines.',
  },
  bars: {
    id: 'vegas-neon-wheel',
    badge: 'VEGAS NEON WHEEL',
    desc: 'Bonus triggers launch an interactive 3D Neon Vegas Wheel spinning up to 500× GRAND chrome multipliers.',
  },
  'blue-samurai': {
    id: 'shogun-cross-slash',
    badge: 'SHOGUN CROSS SLASH',
    desc: 'Shogun katana wilds carve horizontal and diagonal cross-slashes splitting overlapping cells into 2× and 4× multipliers.',
  },
  'wanted-revelation': {
    id: 'wanted-3-bonus-duel',
    badge: '3-MODE VS DUEL',
    desc: 'Choose Great Train Robbery, Duel at Dawn (up to 100× VS), or 2-Phase Dead Man’s Hand Collect → Showdown.',
  },
  'gates-ascent': {
    id: 'olympus-summit-tower',
    badge: 'OLYMPUS SUMMIT ORBS',
    desc: 'Pay-anywhere tumbles hurl 2×–500× winged Zeus orbs into a persistent Summit Multiplier tower across Free Spins.',
  },
  'bass-bayou': {
    id: 'bayou-gator-hook',
    badge: 'BAYOU GATOR HOOK',
    desc: 'When 2+ Money Fish land without a Fisherman, a Bayou Gator Hook can rescue Reel 5 into a Fisherman Wild + Dynamite Splash catch.',
  },
  'mummy-cascade': {
    id: 'sarcophagus-rescue',
    badge: 'SARCOPHAGUS RESCUE',
    desc: 'On dead Free Spins, a Pharaoh Sandstorm can sweep 4–6 cells into a guaranteed winning Scarab cascade cluster.',
  },
  'phoenix-megaways': {
    id: 'phoenix-rising-ways',
    badge: 'PHOENIX RISING WAYS',
    desc: 'Variable 6-reel heights plus a 4-cell Top Tracker ignite rising Megaways cascade multipliers with every rebirth tumble.',
  },
  'mansion-megaways': {
    id: 'mansion-mystery-doors',
    badge: 'MYSTERY MAHOGANY DOORS',
    desc: '3–6 synchronized Mystery Mahogany Doors materialize across the estate and flip open into the exact same high-pay symbol or Wild.',
  },
  'ghostblade-strike': {
    id: 'phantom-twin-clone',
    badge: 'PHANTOM TWIN CLONE',
    desc: 'Katana split strikes clone a top premium symbol across twin diagonal shadow columns for razor-sharp stacked wins.',
  },
  'iron-fist': {
    id: 'ko-combo-uppercut',
    badge: 'KO COMBO UPPERCUT',
    desc: 'Consecutive winning rounds climb R1 → R2 → R3 to unleash a Heavyweight Uppercut KO Wild multiplier from 5× up to 250×.',
  },
  'coop-cluck': {
    id: 'golden-egg-nest',
    badge: 'GOLDEN EGG NEST',
    desc: 'Winning barnyard clusters gild nest cells from 2× up to 128× and keep every Golden Egg spot sticky throughout Free Spins — match or gild the entire center nest for a 10× Full-Board Fortune Bonus!',
  },
  'miko-spirit': {
    id: 'lantern-merge-mult',
    badge: 'LANTERN MERGE MULT',
    desc: 'Roaming Spirit Lantern wilds glide between spins and fuse multiplicatively (m1 × m2) when two lanterns collide on the same shrine cell.',
  },
  'forge-anvil': {
    id: 'molten-anvil-upgrade',
    badge: 'MOLTEN ANVIL UPGRADE',
    desc: 'During Free Spins or high furnace charge, Anvil Hammer strikes forge low royals (10/J/Q) into Molten Gold premium symbols.',
  },
  'gummy-drops': {
    id: 'sugar-bomb-detonator',
    badge: 'SUGAR BOMB DETONATOR',
    desc: 'Colored Sugar Bombs (2×–100×) drop onto winning candy cluster tumbles and detonate to multiply the entire cascade total.',
  },
  'tome-of-life': {
    id: 'arcane-dual-chapter',
    badge: 'ARCANE DUAL CHAPTER',
    desc: 'Choose Radiant Bloom (lower expanding threshold for frequent hits) or Blood Moon (3× Arcane Multiplier on winning Free Spins).',
  },
  'dragons-fortune': {
    id: 'dragon-pearl-respin',
    badge: 'DRAGON PEARL RESPIN',
    desc: 'Lock 3+ Imperial Dragon Pearls to trigger 3 Hold & Respin cycles with Collector, Doubler ×2, Payer, and Mini-to-Grand Pearls — fill the center 3×3 positions for a 10× Full-Board Fortune sweep!',
  },
  'zeus-vs-hades': {
    id: 'olympus-hades-realm',
    badge: 'OLYMPUS VS HADES',
    desc: 'Toggle live between Olympus (higher duel cadence with balanced lightning multipliers) and Hades (extreme volcanic sticky wilds in Free Spins) — full-reel Zeus vs Hades clashes expand up to 100× toward 15,000×!',
  },
  'cyber-kitsune': {
    id: 'kitsune-nine-tail-slash',
    badge: '9-TAIL SLASH',
    desc: 'Neon Kitsune wilds unleash a Nine-Tail Plasma Slash across the 5×4 Neo-Tokyo shrine, splitting overlapping cells into 2×–4× multipliers and igniting rising tail boosts up to 10,000×!',
  },
  'valkyrie-frost': {
    id: 'frost-walking-vault',
    badge: 'FROST WALKING VAULT',
    desc: 'Glacial Valkyrie wilds glide across the 5×4 frozen citadel between spins, forging Frost Vault multipliers that fuse on collision and empower crystalline expansion sweeps up to 12,500×!',
  },
  'crimson-empress': {
    id: 'empress-dragon-hold',
    badge: 'DRAGON ORBS HOLD',
    desc: 'Lock 3+ Crimson Dragon Orbs to unleash 3 Hold & Spin respins with Collector, Doubler ×2, Payer, and Mini-to-Grand imperial jackpots — fill the center 3×3 positions for a 10× Full-Board Empress sweep up to 10,000×!',
  },
  'neon-siren-2099': {
    id: 'siren-overdrive-ways',
    badge: 'OVERDRIVE WAYS',
    desc: 'Cybernetic 6-reel Megaways paired with a 4-cell Overdrive Top Tracker unleash escalating neon cascades and synchronized multiplier surges up to 15,000×!',
  },
  'astral-valkyrie': {
    id: 'astral-eclipse-frames',
    badge: 'COSMIC ECLIPSE FRAMES',
    desc: 'Celestial Eclipse wilds glide across the 5×4 starlit citadel between spins, forging Cosmic Eclipse Frames that fuse and empower expanding wild multipliers up to 12,500×!',
  },
  'sakura-phantom': {
    id: 'sakura-blood-moon-xways',
    badge: 'BLOOD MOON xWAYS',
    desc: 'Dynamic 6×4 Blood Moon xWays reels paired with a 4-cell Top Tracker unleash crimson blossom cascades and rising phantom multipliers up to 15,000×!',
  },
  'prism-pop': {
    id: 'prism-jumping-clusters',
    badge: 'JUMPING PRISM WILDS',
    desc: '7×7 orthogonal cluster pays with persistent Jumping Rainbow Prism Wilds that hop to adjacent cells on every win, escalating up to 256× through synergy across Free Spins up to 15,000×!',
  },
  'obsidian-shatter': {
    id: 'obsidian-row-shatter',
    badge: 'xBOMB ROW-SHATTER',
    desc: 'Starts at 6×3 (729 ways) with 3 locked steel rows — every cascade win or xBomb Wild detonation shatters another row open up to 6×6 (46,656 ways) plus Nudging Golden Mystery Stacks up to 20,000×!',
  },
  'jade-qipao-ways': {
    id: 'jade-qipao-gold-ways',
    badge: 'GOLD → WILD WAYS',
    desc: '4-5-5-5-4 (2,000 Ways) cascading grid where Gold-Plated tiles on middle reels 2–4 flip into glowing Wilds whenever they win, climbing the Imperial Lantern Trail 1×→2×→3×→5× (2×→4×→6×→10× in Free Spins with 100% Gold Reel 3) up to 25,000×!',
  },
}

function specialVisualSpec(cfg: TemplateConfig): {
  wild: { badgeText: string; glowColor: number; glowHex: string }
  scatter: { badgeText: string; glowColor: number; glowHex: string }
  bonus: { badgeText: string; glowColor: number; glowHex: string }
  multiplier: { badgeText: string; glowColor: number; glowHex: string }
} {
  const wildSpec =
    cfg.signatureMechanic === 'gold-plated-ways'
      ? { badgeText: 'GOLD WILD', glowColor: 0xfbbf24, glowHex: '#fbbf24' }
      : cfg.signatureMechanic === 'cluster-jumping-wilds'
        ? { badgeText: 'PRISM WILD', glowColor: 0x38bdf8, glowHex: '#38bdf8' }
        : cfg.signatureMechanic === 'xbomb-row-shatter'
          ? { badgeText: 'xBOMB WILD', glowColor: 0xf97316, glowHex: '#f97316' }
          : cfg.id === 'astral-valkyrie'
      ? { badgeText: 'ECLIPSE WILD', glowColor: 0x818cf8, glowHex: '#818cf8' }
      : cfg.id === 'sakura-phantom'
        ? { badgeText: 'PHANTOM WILD', glowColor: 0xf43f5e, glowHex: '#f43f5e' }
        : cfg.signatureMechanic === 'duel-vs'
          ? { badgeText: 'VS WILD', glowColor: 0xff8a00, glowHex: '#ff8a00' }
          : cfg.signatureMechanic === 'katana-xsplit'
            ? { badgeText: 'xSPLIT WILD', glowColor: 0x38bdf8, glowHex: '#38bdf8' }
            : cfg.signatureMechanic === 'xnudge-express'
              ? { badgeText: 'xNUDGE WILD', glowColor: 0xfbbf24, glowHex: '#fbbf24' }
              : cfg.signatureMechanic === 'roaming-lanterns'
                ? { badgeText: 'SPIRIT WILD', glowColor: 0xff6bb5, glowHex: '#ff6bb5' }
                : cfg.signatureMechanic === 'collector-trail'
                  ? { badgeText: 'COLLECT WILD', glowColor: 0x2dd4bf, glowHex: '#2dd4bf' }
                  : { badgeText: 'WILD', glowColor: 0xffd700, glowHex: '#ffd700' }

  const scatterSpec =
    cfg.signatureMechanic === 'gold-plated-ways'
      ? { badgeText: 'LANTERN', glowColor: 0xf43f5e, glowHex: '#f43f5e' }
      : cfg.signatureMechanic === 'book-expand'
        ? { badgeText: 'BOOK SCATTER', glowColor: 0xf43f5e, glowHex: '#f43f5e' }
        : cfg.signatureMechanic === 'orb-accumulator'
          ? { badgeText: 'ZEUS SCATTER', glowColor: 0xf43f5e, glowHex: '#f43f5e' }
          : { badgeText: 'SCATTER', glowColor: 0xf43f5e, glowHex: '#f43f5e' }

  const bonusSpec =
    cfg.signatureMechanic === 'gold-plated-ways'
      ? { badgeText: 'JADE SEAL', glowColor: 0x34d399, glowHex: '#34d399' }
      : cfg.signatureMechanic === 'xbomb-row-shatter'
        ? { badgeText: 'MYSTERY STACK', glowColor: 0xfbbf24, glowHex: '#fbbf24' }
        : cfg.signatureMechanic === 'cluster-jumping-wilds'
          ? { badgeText: 'PRISM ORB', glowColor: 0xe879f9, glowHex: '#e879f9' }
          : cfg.id === 'astral-valkyrie'
      ? { badgeText: 'ECLIPSE ORB', glowColor: 0xf59e0b, glowHex: '#f59e0b' }
      : cfg.id === 'sakura-phantom'
        ? { badgeText: 'BLOOD MOON', glowColor: 0xe11d48, glowHex: '#e11d48' }
        : cfg.id === 'crimson-empress'
          ? { badgeText: 'DRAGON ORB', glowColor: 0xf43f5e, glowHex: '#f43f5e' }
          : cfg.id === 'dragons-fortune'
            ? { badgeText: 'PEARL COIN', glowColor: 0xf59e0b, glowHex: '#f59e0b' }
            : cfg.signatureMechanic === 'hold-and-win'
              ? { badgeText: 'VAULT COIN', glowColor: 0x10b981, glowHex: '#10b981' }
              : cfg.id === 'mansion-megaways'
                ? { badgeText: 'MYSTERY', glowColor: 0x10b981, glowHex: '#10b981' }
                : cfg.id === 'coop-cluck'
                  ? { badgeText: 'GOLD EGG', glowColor: 0x10b981, glowHex: '#10b981' }
                  : cfg.signatureMechanic === 'collector-trail'
                    ? { badgeText: 'TROPHY COIN', glowColor: 0x10b981, glowHex: '#10b981' }
                    : { badgeText: 'BONUS', glowColor: 0x10b981, glowHex: '#10b981' }

  const multiplierSpec =
    cfg.signatureMechanic === 'gold-plated-ways'
      ? { badgeText: 'TRAIL ×', glowColor: 0xfbbf24, glowHex: '#fbbf24' }
      : cfg.signatureMechanic === 'orb-accumulator'
        ? { badgeText: 'ORB MULT', glowColor: 0xa855f7, glowHex: '#a855f7' }
        : cfg.signatureMechanic === 'multiplier-spots'
          ? { badgeText: 'SPOT MULT', glowColor: 0xa855f7, glowHex: '#a855f7' }
          : { badgeText: 'MULT ×', glowColor: 0xa855f7, glowHex: '#a855f7' }

  return {
    wild: wildSpec,
    scatter: scatterSpec,
    bonus: bonusSpec,
    multiplier: multiplierSpec,
  }
}

function scalePayoutTable(payouts: Record<number, number>, scale: number): Record<number, number> {
  if (scale === 1) return payouts
  const out: Record<number, number> = {}
  for (const [k, v] of Object.entries(payouts)) {
    out[Number(k)] = Math.round(v * scale * 100) / 100
  }
  return out
}

function buildSymbols(cfg: TemplateConfig): SlotSymbolDefinition[] {
  const { directory, prefix, atmosphere } = cfg
  const rankDir = cfg.rankDirectory ?? directory
  const rankPrefix = cfg.rankPrefix ?? prefix
  const overrides = cfg.symbolAssets
  const [heroLabel, mid1Label, mid2Label] = cfg.premiumLabels ?? ['HERO', 'RELIC', 'CREST']
  const specialSpecs = specialVisualSpec(cfg)
  const scale = cfg.paytableScale ?? 1
  const [wA, wK, wQ, wJ, w10] = cfg.rankWeights ?? [15, 16.5, 17.5, 18.5, 20]
  const [wMid1, wMid2, wHero] = cfg.premiumWeights ?? [18.5, 22.0, 13.5]

  const isMegaways = cfg.mechanicFamily === 'megaways'
  // On Megaways & 2,000-Ways grids, royal ranks (10/J/Q/K/A) require 4+ consecutive ways while Premiums pay on 3+ ways,
  // matching authentic high-volatility ways hit frequency (20-32%).
  const lowRankPay = (p: Record<number, number>): Record<number, number> => {
    const scaled = scalePayoutTable(p, scale)
    if (!isMegaways) return scaled
    const { [3]: _ignored, ...rest } = scaled
    return rest
  }

  // Keep the 5 rank symbols first so existing deterministic tests that destructure
  // the first 5 regular symbols remain 100% stable across all templates.
  const ranks: SlotSymbolDefinition[] = [
    { id: `${prefix}-A`, label: 'A', kind: 'regular', color: atmosphere.rim, weight: wA, asset: asset(`${rankDir}/slot-rank-${rankPrefix}-A.webp`), payouts: lowRankPay({ 3: 0.4, 4: 1.0, 5: 2.4, 6: 4.8 }) },
    { id: `${prefix}-K`, label: 'K', kind: 'regular', color: 0xe9c46a, weight: wK, asset: asset(`${rankDir}/slot-rank-${rankPrefix}-K.webp`), payouts: lowRankPay({ 3: 0.3, 4: 0.8, 5: 1.9, 6: 3.8 }) },
    { id: `${prefix}-Q`, label: 'Q', kind: 'regular', color: 0x7dd3fc, weight: wQ, asset: asset(`${rankDir}/slot-rank-${rankPrefix}-Q.webp`), payouts: lowRankPay({ 3: 0.25, 4: 0.6, 5: 1.5, 6: 3.0 }) },
    { id: `${prefix}-J`, label: 'J', kind: 'regular', color: 0xc4b5fd, weight: wJ, asset: asset(`${rankDir}/slot-rank-${rankPrefix}-J.webp`), payouts: lowRankPay({ 3: 0.2, 4: 0.48, 5: 1.2, 6: 2.4 }) },
    { id: `${prefix}-10`, label: '10', kind: 'regular', color: 0xfda4af, weight: w10, asset: asset(`${rankDir}/slot-rank-${rankPrefix}-10.webp`), payouts: lowRankPay({ 3: 0.15, 4: 0.38, 5: 0.95, 6: 1.9 }), proceduralRank: CLIPPED_TEN_PREFIXES.has(rankPrefix) },
  ]

  const premiums: SlotSymbolDefinition[] = [
    { id: `${prefix}-mid1`, label: mid1Label, kind: 'regular', color: atmosphere.glow, weight: wMid1, asset: overrides?.mid1 ?? asset(`${directory}/${prefix}-mid1.webp`), payouts: cfg.signatureMechanic === 'gold-plated-ways' ? lowRankPay({ 3: 0.55, 4: 1.5, 5: 3.8, 6: 7.8 }) : scalePayoutTable({ 3: 0.55, 4: 1.5, 5: 3.8, 6: 7.8 }, scale) },
    { id: `${prefix}-mid2`, label: mid2Label, kind: 'regular', color: atmosphere.highlight, weight: wMid2, asset: overrides?.mid2 ?? asset(`${directory}/${prefix}-mid2.webp`), payouts: cfg.signatureMechanic === 'gold-plated-ways' ? lowRankPay({ 3: 0.42, 4: 1.15, 5: 2.9, 6: 6.0 }) : scalePayoutTable({ 3: 0.42, 4: 1.15, 5: 2.9, 6: 6.0 }, scale) },
    { id: `${prefix}-hero`, label: heroLabel, kind: 'regular', color: atmosphere.rim, weight: wHero, asset: overrides?.hero ?? asset(`${directory}/${prefix}-hero.webp`), payouts: scalePayoutTable({ 3: 0.85, 4: 2.5, 5: 8.0, 6: 16.0 }, scale) },
  ]

  const isFiveRowDuel = cfg.mechanicFamily === 'expanding-wilds' && (cfg.rows ?? 3) >= 5
  const isExpandingWild = cfg.mechanicFamily === 'expanding-wilds'
  const wildWeight = cfg.wildWeight ?? (isFiveRowDuel ? 1.2 : isExpandingWild ? 1.8 : 2.2)
  const scatterWeight = cfg.scatterWeight ?? 1.75
  const bonusWeight = cfg.bonusWeight ?? 1.95
  const multWeight = cfg.multWeight ?? 1.85
  const specials: SlotSymbolDefinition[] = [
    {
      id: `${prefix}-wild`,
      label: 'WILD',
      kind: 'wild',
      color: specialSpecs.wild.glowColor,
      weight: wildWeight,
      asset: overrides?.wild ?? overrides?.hero ?? asset(`${directory}/${prefix}-hero.webp`),
      payouts: scalePayoutTable({ 3: 0.9, 4: 2.5, 5: 8.0, 6: 16.0 }, scale),
      badgeText: specialSpecs.wild.badgeText,
      glowColor: specialSpecs.wild.glowColor,
      glowHex: specialSpecs.wild.glowHex,
    },
    {
      id: `${prefix}-scatter`,
      label: 'SCATTER',
      kind: 'scatter',
      color: specialSpecs.scatter.glowColor,
      weight: scatterWeight,
      asset: overrides?.scatter ?? asset(`${directory}/${prefix}-bonus.webp`),
      payouts: { 3: 1.5, 4: 5, 5: 15, 6: 30 },
      badgeText: specialSpecs.scatter.badgeText,
      glowColor: specialSpecs.scatter.glowColor,
      glowHex: specialSpecs.scatter.glowHex,
    },
    {
      id: `${prefix}-bonus`,
      label: 'BONUS',
      kind: 'bonus',
      color: specialSpecs.bonus.glowColor,
      weight: bonusWeight,
      asset: overrides?.bonus ?? overrides?.mid2 ?? asset(`${directory}/${prefix}-mid2.webp`),
      payouts: { 3: 1.5, 4: 5, 5: 15, 6: 30 },
      badgeText: specialSpecs.bonus.badgeText,
      glowColor: specialSpecs.bonus.glowColor,
      glowHex: specialSpecs.bonus.glowHex,
    },
    {
      id: `${prefix}-multiplier`,
      label: 'MULT',
      kind: 'multiplier',
      color: specialSpecs.multiplier.glowColor,
      weight: multWeight,
      asset: overrides?.multiplier ?? overrides?.mid1 ?? asset(`${directory}/${prefix}-mid1.webp`),
      payouts: { 3: 1.0, 4: 2.5, 5: 6, 6: 12 },
      badgeText: specialSpecs.multiplier.badgeText,
      glowColor: specialSpecs.multiplier.glowColor,
      glowHex: specialSpecs.multiplier.glowHex,
    },
  ]

  return [...ranks, ...premiums, ...specials]
}

function createTemplate(cfg: TemplateConfig): SlotTemplate {
  const uniqueTwistSpec = SLOT_UNIQUE_TWISTS[cfg.id]
  return {
    id: cfg.id,
    title: cfg.title,
    subtitle: cfg.subtitle,
    mechanicFamily: cfg.mechanicFamily,
    mechanicLabel: cfg.mechanicLabel,
    signatureMechanic: cfg.signatureMechanic,
    uniqueTwist: uniqueTwistSpec.id,
    uniqueTwistBadge: uniqueTwistSpec.badge,
    uniqueTwistDesc: uniqueTwistSpec.desc,
    cabinetTheme: cfg.cabinetTheme,
    ambientParticle: cfg.ambientParticle,
    mechanicBadge: cfg.mechanicBadge,
    mechanicShortBadge: cfg.mechanicShortBadge ?? SLOT_MECHANIC_SHORT_BADGES[cfg.id],
    bgmTheme: cfg.bgmTheme ?? SLOT_BGM_THEMES[cfg.id],
    mechanicDescription: cfg.mechanicDescription,
    featureBuyTiers: cfg.featureBuyTiers,
    volatility: cfg.volatility,
    maxWin: cfg.maxWin,
    cover: cfg.coverPath ?? cover(cfg.id),
    nominalRtpPct: cfg.nominalRtpPct,
    reels: cfg.reels ?? 5,
    rows: cfg.rows ?? 3,
    minRows: cfg.minRows,
    maxRows: cfg.maxRows,
    freeSpinCount: cfg.freeSpinCount ?? 8,
    multiplier: 1,
    duelMaxMultiplier: cfg.duelMaxMultiplier,
    collectorValues: cfg.collectorValues,
    atmosphere: cfg.atmosphere,
    symbols: buildSymbols(cfg),
    engineStyle: cfg.engineStyle ?? SLOT_ENGINE_STYLES[cfg.id],
    ...(cfg.expandedWildAsset ? { expandedWildAsset: cfg.expandedWildAsset } : {}),
    ...(cfg.mascotAsset ? { mascotAsset: cfg.mascotAsset } : {}),
    ...(cfg.altMascotAsset ? { altMascotAsset: cfg.altMascotAsset } : {}),
    ...(cfg.mascotWinAsset ? { mascotWinAsset: cfg.mascotWinAsset } : {}),
    ...(cfg.backdropAsset ? { backdropAsset: cfg.backdropAsset } : {}),
    ...(cfg.altBackdropAsset ? { altBackdropAsset: cfg.altBackdropAsset } : {}),
    ...(cfg.featureVignetteAsset ? { featureVignetteAsset: cfg.featureVignetteAsset } : {}),
    ...(cfg.supportsRealmToggle ? { supportsRealmToggle: cfg.supportsRealmToggle } : {}),
    ...(cfg.mascotName ? { mascotName: cfg.mascotName } : {}),
    ...(cfg.mascotTitle ? { mascotTitle: cfg.mascotTitle } : {}),
    ...(cfg.mascotDialogue ? { mascotDialogue: cfg.mascotDialogue } : {}),
    ...(cfg.mascotCelebrateCallout ? { mascotCelebrateCallout: cfg.mascotCelebrateCallout } : {}),
    rtpDisclosure: `Nominal RTP target ${cfg.nominalRtpPct.toFixed(1)}% for this Virtual GC paytable. Realized round results vary.`,
  }
}

export const SLOT_TEMPLATES: Record<SlotTemplateId, SlotTemplate> = {
  'vault-rush': createTemplate({
    id: 'vault-rush',
    title: 'Vault Rush',
    subtitle: 'Hold & Win Vault Multipliers',
    mechanicFamily: 'collector',
    mechanicLabel: 'Hold & Win Collector',
    signatureMechanic: 'hold-and-win',
    engineStyle: 'fortune-3x3',
    expandedWildAsset: '/assets/games/slots/mascots/vault-rush-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/vault-rush-win.webp',
    mascotName: 'Nyx',
    mascotTitle: 'Obsidian Phantom Thief',
    mascotDialogue: [
      'Every steel vault yields to precision.',
      'Three coins lock the heist!',
      'Slip past the lasers — grab the bullion!',
      'Collector online. Clean sweep incoming!',
    ],
    mascotCelebrateCallout: 'Vault Cracked! Flawless Heist!',
    cabinetTheme: 'vault-steel',
    ambientParticle: 'gold-dust',
    mechanicBadge: 'HOLD & WIN 3-RESPIN',
    mechanicDescription: 'Lock 3+ vault coins to enter a 3-respin Hold & Win grid with Collector, Doubler, Payer, Mini-to-Grand jackpot coins, and a 10× Full-Board Fortune Bonus when all center 3×3 positions match or fill.',
    featureBuyTiers: [
      { id: 'boost', label: 'Vault Ante', subtitle: 'Elevated coin & scatter drop frequency', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Vault Hold & Win', subtitle: 'Guaranteed 3 scatters & vault bonus entry', costMultiplier: 75, guaranteedScatters: 3, badge: '75× BONUS' },
      { id: 'super', label: 'Super Bullion Heist', subtitle: '4 scatters + guaranteed Collector/Doubler coin', costMultiplier: 200, guaranteedScatters: 4, startMultiplier: 2, badge: '200× SUPER' },
    ],
    volatility: 'High',
    maxWin: '5,000×',
    nominalRtpPct: 96.0,
    directory: 'vault',
    prefix: 'vault-rush',
    reels: 5,
    rows: 3,
    freeSpinCount: 8,
    collectorValues: [0.5, 1, 2, 5, 10, 25],
    paytableScale: 2.75,
    wildWeight: 1.6,
    scatterWeight: 2.8,
    bonusWeight: 1.7,
    multWeight: 1.5,
    premiumLabels: ['VAULT', 'GOLD', 'KEY'],
    atmosphere: { surface: 0x172231, surfaceDeep: 0x090f1a, rim: 0xf5c84b, glow: 0xffdb74, highlight: 0xfff2b2, accentHex: '#f5c84b' },
  }),
  'river-catcher': createTemplate({
    id: 'river-catcher',
    title: 'River Catcher',
    subtitle: 'Fisherman Collector Wilds',
    mechanicFamily: 'collector',
    mechanicLabel: 'Fisherman Collector',
    signatureMechanic: 'collector-trail',
    expandedWildAsset: '/assets/games/slots/mascots/river-catcher-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/river-catcher-win.webp',
    mascotName: 'Marina',
    mascotTitle: 'Emerald River Angler',
    mascotDialogue: [
      'Cast the golden lure — trophy fish are biting!',
      'Climb the 12-step river trail to 10×!',
      'Hook, line, and collector sweep!',
      'Wait for the golden net splash!',
    ],
    mascotCelebrateCallout: 'Trophy Catch Reeled In!',
    cabinetTheme: 'bayou-dock',
    ambientParticle: 'bubbles',
    mechanicBadge: '12-STEP COLLECTOR TRAIL',
    mechanicDescription: 'Every Fisherman wild reels in all visible catch values and advances a 12-step trail unlocking 2×, 3×, and 10× retriggers plus Dynamite & Hook rescues.',
    featureBuyTiers: [
      { id: 'boost', label: 'Golden Lure', subtitle: 'Boosted scatter and catch frequency', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'River Free Spins', subtitle: 'Guaranteed 3 scatters with active 12-step trail', costMultiplier: 80, guaranteedScatters: 3, badge: '80× BONUS' },
      { id: 'super', label: 'Trophy Expedition', subtitle: '4 scatters starting at 2× Stage 1 multiplier', costMultiplier: 180, guaranteedScatters: 4, startMultiplier: 2, badge: '180× SUPER' },
    ],
    volatility: 'High',
    maxWin: '4,000×',
    nominalRtpPct: 96.2,
    directory: 'catcher',
    prefix: 'river-catcher',
    reels: 5,
    rows: 3,
    freeSpinCount: 10,
    collectorValues: [0.5, 1, 2, 5, 10, 25],
    paytableScale: 2.6,
    wildWeight: 1.7,
    scatterWeight: 2.8,
    bonusWeight: 1.8,
    multWeight: 1.6,
    premiumLabels: ['CATCH', 'LURE', 'FLOAT'],
    atmosphere: { surface: 0x102d2b, surfaceDeep: 0x061513, rim: 0xffd24d, glow: 0x65e0b0, highlight: 0xc6ffe5, accentHex: '#65e0b0' },
  }),
  'dust-rail': createTemplate({
    id: 'dust-rail',
    title: 'Dust Rail',
    subtitle: 'Sticky Wild Express Re-Spins',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Sticky Wild Re-Spins',
    signatureMechanic: 'xnudge-express',
    expandedWildAsset: '/assets/games/slots/mascots/dust-rail-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/dust-rail-win.webp',
    mascotName: 'Vesper',
    mascotTitle: 'Steampunk Rail Engineer',
    mascotDialogue: [
      'Full steam ahead — xNudge wilds climbing!',
      'Every nudge boosts the express multiplier!',
      'Lock the armored gold car for sticky wins!',
      'Watch the brass pistons ignite!',
    ],
    mascotCelebrateCallout: 'Runaway Express Jackpot!',
    cabinetTheme: 'western-saloon',
    ambientParticle: 'embers',
    mechanicBadge: 'xNUDGE EXPRESS WILD',
    mechanicDescription: 'Wild locomotives nudge step-by-step to fill the entire reel, incrementing the reel multiplier +1× on every nudge step.',
    featureBuyTiers: [
      { id: 'boost', label: 'Coal Stoker', subtitle: 'Higher express wild & scatter rate', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Express Free Spins', subtitle: '3 scatters + persistent xNudge wild reels', costMultiplier: 75, guaranteedScatters: 3, badge: '75× BONUS' },
      { id: 'super', label: 'Runaway Locomotive', subtitle: '4 scatters + +2× bonus on every xNudge reel', costMultiplier: 200, guaranteedScatters: 4, startMultiplier: 2, badge: '200× SUPER' },
    ],
    volatility: 'Med-High',
    maxWin: '5,000×',
    nominalRtpPct: 96.0,
    directory: 'western',
    prefix: 'dust-rail',
    reels: 5,
    rows: 4,
    freeSpinCount: 8,
    duelMaxMultiplier: 25,
    paytableScale: 0.75,
    wildWeight: 2.35,
    rankWeights: [12, 16, 21, 26, 33],
    premiumWeights: [12, 15, 9],
    premiumLabels: ['EXPRESS', 'BADGE', 'CARGO'],
    atmosphere: { surface: 0x332016, surfaceDeep: 0x120b08, rim: 0xf1cc48, glow: 0xff8b45, highlight: 0xffe3a1, accentHex: '#f1cc48' },
  }),
  'storm-banner': createTemplate({
    id: 'storm-banner',
    title: 'Storm Banner',
    subtitle: 'Expanding Lightning Wild Reels',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Lightning Wild Reels',
    signatureMechanic: 'thunder-sync',
    expandedWildAsset: '/assets/games/slots/mascots/storm-banner-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/storm-banner-win.webp',
    mascotName: 'Freya',
    mascotTitle: 'Tempest Thunder Valkyrie',
    mascotDialogue: [
      'Raise the storm banner — sync the reels!',
      'Twin lightning columns lock in unison!',
      'Feel the Valkyrie thunderbolt strike!',
      'Three synced reels unleash pure voltage!',
    ],
    mascotCelebrateCallout: 'Thunder Sync Unleashed!',
    cabinetTheme: 'olympus-marble',
    ambientParticle: 'lightning-rain',
    mechanicBadge: 'THUNDER REEL SYNC',
    mechanicDescription: 'Twin or triple adjacent reels lock in unison under lightning strikes, cloning identical symbols alongside expanding wild multipliers.',
    featureBuyTiers: [
      { id: 'boost', label: 'Storm Charge', subtitle: 'More frequent synced lightning reels', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Tempest Free Spins', subtitle: 'Guaranteed 3 scatters + synced reels every spin', costMultiplier: 80, guaranteedScatters: 3, badge: '80× BONUS' },
      { id: 'super', label: 'Valkyrie Super Storm', subtitle: '4 scatters + triple-reel thunder synchronization', costMultiplier: 220, guaranteedScatters: 4, startMultiplier: 3, badge: '220× SUPER' },
    ],
    volatility: 'High',
    maxWin: '6,000×',
    nominalRtpPct: 96.4,
    directory: 'mythic',
    prefix: 'storm-banner',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    duelMaxMultiplier: 25,
    paytableScale: 1.32,
    wildWeight: 1.1,
    premiumLabels: ['VALKYRIE', 'HAMMER', 'SHIELD'],
    atmosphere: { surface: 0x142b46, surfaceDeep: 0x071323, rim: 0x9dd7ff, glow: 0x58b8ff, highlight: 0xe8f7ff, accentHex: '#9dd7ff' },
  }),
  'bassline-bonus': createTemplate({
    id: 'bassline-bonus',
    title: 'Bassline Bonus',
    subtitle: 'Nova Cyber-Idol DJ Equalizer Cascade',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Equalizer Cascade',
    signatureMechanic: 'charge-meter',
    engineStyle: 'slasher-5x4',
    expandedWildAsset: '/assets/games/slots/mascots/bassline-bonus-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/bassline-bonus-win.webp',
    mascotName: 'Nova',
    mascotTitle: 'Neon Cyber-Idol DJ',
    mascotDialogue: [
      'Drop the neon bass!',
      'Stage Overdrive! Feel the synth!',
      'Encore Multiplier!',
      'Crank the synth-wave to 11!',
    ],
    mascotCelebrateCallout: 'Stage Overdrive! Feel the synth!',
    cabinetTheme: 'rock-equalizer',
    ambientParticle: 'equalizer-bars',
    mechanicBadge: '4-STAGE AMP METER',
    mechanicDescription: 'Cyber-Idol DJ Nova pumps cascading neon beats into the 4-stage synth equalizer, unleashing Random Wilds, Symbol Upgrades, Mega 3×3 blocks, and Stage Overdrive 5×.',
    featureBuyTiers: [
      { id: 'boost', label: 'Soundcheck Boost', subtitle: 'Nova cranks scatter & synth tumble chain odds', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Encore Free Spins', subtitle: 'Guaranteed 3 scatters + Neon DJ equalizer surges', costMultiplier: 75, guaranteedScatters: 3, badge: '75× BONUS' },
      { id: 'super', label: 'Stage Overdrive', subtitle: '4 scatters + pre-charged Stage 1 synth amp meter', costMultiplier: 200, guaranteedScatters: 4, startMultiplier: 2, badge: '200× SUPER' },
    ],
    volatility: 'High',
    maxWin: '5,000×',
    nominalRtpPct: 96.0,
    directory: 'rock',
    prefix: 'bassline-bonus',
    reels: 5,
    rows: 4,
    freeSpinCount: 8,
    paytableScale: 1.72,
    wildWeight: 0.7,
    rankWeights: [17, 17.5, 18, 18.5, 19],
    premiumWeights: [17.5, 18.5, 16],
    premiumLabels: ['AMP', 'GUITAR', 'VINYL'],
    atmosphere: { surface: 0x241231, surfaceDeep: 0x0d0a1b, rim: 0xff5fb7, glow: 0x4cc9f0, highlight: 0xffd7f0, accentHex: '#ff5fb7' },
  }),
  'scarab-spin': createTemplate({
    id: 'scarab-spin',
    title: 'Scarab Spin',
    subtitle: 'Expanding Book Scatter Symbol',
    mechanicFamily: 'classic',
    mechanicLabel: 'Book Scatter Expand',
    signatureMechanic: 'book-expand',
    expandedWildAsset: '/assets/games/slots/mascots/scarab-spin-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/scarab-spin-win.webp',
    mascotName: 'Neferu',
    mascotTitle: 'Golden Nile Empress',
    mascotDialogue: [
      'Unseal the sacred book of golden scarabs!',
      'One consecrated relic fills every reel!',
      'Treasures of the Nile answer your spin!',
      'The royal ankh shines across all lines!',
    ],
    mascotCelebrateCallout: 'Pharaoh’s Chamber Unsealed!',
    cabinetTheme: 'egypt-sandstone',
    ambientParticle: 'sandstorm',
    mechanicBadge: 'BOOK SPECIAL EXPAND',
    mechanicDescription: 'A chosen sacred symbol expands across full reels during Free Spins and pays non-adjacent scatter wins across all 5 lines.',
    featureBuyTiers: [
      { id: 'boost', label: 'Scarab Charm', subtitle: 'Boosted Book scatter frequency', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Chamber Free Spins', subtitle: '3 scatters + 1 chosen expanding special symbol', costMultiplier: 80, guaranteedScatters: 3, badge: '80× BONUS' },
      { id: 'super', label: 'Pharaoh Sacred Book', subtitle: '4 scatters + 2× persistent expanding multiplier', costMultiplier: 200, guaranteedScatters: 4, startMultiplier: 2, badge: '200× SUPER' },
    ],
    volatility: 'High',
    maxWin: '5,000×',
    nominalRtpPct: 96.2,
    directory: 'mythic',
    prefix: 'scarab-spin',
    reels: 5,
    rows: 3,
    freeSpinCount: 10,
    paytableScale: 3.3,
    wildWeight: 2.8,
    scatterWeight: 2.9,
    premiumLabels: ['SCARAB', 'ANKH', 'CROWN'],
    atmosphere: { surface: 0x1b2925, surfaceDeep: 0x080f0d, rim: 0xffcf5a, glow: 0x55d79b, highlight: 0xe2ffc1, accentHex: '#ffcf5a' },
  }),
  bars: createTemplate({
    id: 'bars',
    title: 'Bars',
    subtitle: 'Classic Neon Bar Respins',
    mechanicFamily: 'classic',
    mechanicLabel: 'Classic Bar Respins',
    signatureMechanic: 'vegas-wheel',
    expandedWildAsset: '/assets/games/slots/mascots/bars-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/bars-win.webp',
    mascotName: 'Celeste',
    mascotTitle: 'Velvet Vegas Showgirl',
    mascotDialogue: [
      'Step into the neon spotlight, darling!',
      'Spin that chrome wheel — Vegas magic awaits!',
      'Triple Bars and dazzling lights all night!',
      'Showtime! Watch those multipliers gleam!',
    ],
    mascotCelebrateCallout: 'Encore on the Vegas Strip!',
    cabinetTheme: 'vegas-chrome',
    ambientParticle: 'neon-grid',
    mechanicBadge: 'NEON WHEEL 25×',
    mechanicDescription: 'Classic Vegas paylines paired with an overhead neon multiplier wheel spinning 2× to 25× boosts onto winning lines.',
    featureBuyTiers: [
      { id: 'boost', label: 'Neon Hot Spin', subtitle: 'Higher wheel activation & scatter chance', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Vegas Respin Bonus', subtitle: '3 scatters + active neon wheel on every win', costMultiplier: 65, guaranteedScatters: 3, badge: '65× BONUS' },
      { id: 'super', label: 'High-Chrome VIP Wheel', subtitle: '4 scatters + wheel floor upgraded to 5×–25×', costMultiplier: 160, guaranteedScatters: 4, startMultiplier: 2, badge: '160× SUPER' },
    ],
    volatility: 'Low',
    maxWin: '1,000×',
    nominalRtpPct: 96.5,
    directory: 'classic',
    prefix: 'bars',
    reels: 5,
    rows: 3,
    freeSpinCount: 8,
    paytableScale: 1.42,
    wildWeight: 4.6,
    scatterWeight: 2.8,
    rankWeights: [12, 17, 22, 28, 36],
    premiumWeights: [11, 13, 8],
    premiumLabels: ['TRIPLE BAR', 'SEVEN', 'BELL'],
    atmosphere: { surface: 0x2c1720, surfaceDeep: 0x12080d, rim: 0xffd166, glow: 0xff6b6b, highlight: 0xfff0bc, accentHex: '#ffd166' },
  }),
  'blue-samurai': createTemplate({
    id: 'blue-samurai',
    title: 'Blue Samurai',
    subtitle: 'Samurai Slash Expanding Wilds & Free Spins',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Samurai Slash Wilds',
    signatureMechanic: 'katana-xsplit',
    expandedWildAsset: '/assets/games/slots/mascots/blue-samurai-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/blue-samurai-win.webp',
    mascotName: 'Kenshin',
    mascotTitle: 'Azure Cyber Shogun',
    mascotDialogue: [
      'One steel stroke splits the grid in two!',
      'Cross-slash aligned — 4× xSplit ready!',
      'Bushido precision cuts through every reel!',
      'Hold steady — Shogun Overdrive approaches!',
    ],
    mascotCelebrateCallout: 'Azure Katana Cross-Slash!',
    cabinetTheme: 'cyber-katana',
    ambientParticle: 'snow-sparks',
    mechanicBadge: 'KATANA xSPLIT 4×',
    mechanicDescription: 'Katana wilds slash horizontally and diagonally across adjacent symbols, splitting cells into 2× and 4× multipliers.',
    featureBuyTiers: [
      { id: 'boost', label: 'Steel Focus', subtitle: 'Increased katana wild & scatter chance', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Shogun Free Spins', subtitle: '3 scatters + diagonal katana xSplit strikes', costMultiplier: 85, guaranteedScatters: 3, badge: '85× BONUS' },
      { id: 'super', label: 'Cyber Bushido Super', subtitle: '4 scatters + upgraded 4× double-slash cells', costMultiplier: 225, guaranteedScatters: 4, startMultiplier: 2, badge: '225× SUPER' },
    ],
    volatility: 'High',
    maxWin: '8,000×',
    nominalRtpPct: 96.3,
    directory: 'cyber',
    prefix: 'blue-samurai',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    duelMaxMultiplier: 25,
    paytableScale: 1.54,
    wildWeight: 1.15,
    premiumLabels: ['SHOGUN', 'KATANA', 'HELM'],
    atmosphere: { surface: 0x10243a, surfaceDeep: 0x060d18, rim: 0x4cc9f0, glow: 0x4c7dff, highlight: 0xd4ecff, accentHex: '#4cc9f0' },
  }),
  'wanted-revelation': createTemplate({
    id: 'wanted-revelation',
    title: 'Wanted Revelation',
    subtitle: 'Duel Multiplier Wilds up to 100×',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Duel Multipliers 100×',
    signatureMechanic: 'duel-vs',
    expandedWildAsset: '/assets/games/slots/mascots/wanted-revelation-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/wanted-revelation-win.webp',
    mascotName: 'Scarlett',
    mascotTitle: 'Crimson Outlaw Cowgirl',
    mascotDialogue: [
      'Draw fast — high noon pays up to 100×!',
      'Duel at Dawn, partner!',
      'Lock those VS reels and watch sparks fly!',
      'Nobody outdraws the Crimson Outlaw!',
    ],
    mascotCelebrateCallout: 'Dead-Eye Showdown! Bullseye!',
    cabinetTheme: 'western-saloon',
    ambientParticle: 'gold-dust',
    mechanicBadge: 'VS DUEL REELS 100×',
    mechanicDescription: 'Wild reels trigger full-column VS shootouts between Outlaw and Marshal, locking the winning multiplier up to 100× across all lines.',
    featureBuyTiers: [
      { id: 'boost', label: 'Bounty Hunter', subtitle: 'Boosted VS reel & scatter frequency', costMultiplier: 2, badge: '2× BOOST' },
      { id: 'standard', label: 'Duel at Dawn', subtitle: '3 scatters + high-frequency VS wild duels', costMultiplier: 100, guaranteedScatters: 3, badge: '100× BONUS' },
      { id: 'super', label: 'Dead Man’s Hand', subtitle: '4 scatters + elevated 5×–100× VS duel pool', costMultiplier: 250, guaranteedScatters: 4, startMultiplier: 2, badge: '250× SUPER' },
    ],
    volatility: 'Very High',
    maxWin: '12,500×',
    nominalRtpPct: 96.3,
    directory: 'wanted',
    prefix: 'wanted-revelation',
    reels: 5,
    rows: 5,
    freeSpinCount: 10,
    duelMaxMultiplier: 100,
    paytableScale: 1.56,
    wildWeight: 0.85,
    premiumLabels: ['OUTLAW', 'REVOLVER', 'POSTER'],
    atmosphere: { surface: 0x2c2016, surfaceDeep: 0x100a07, rim: 0xf6a141, glow: 0xffcf5a, highlight: 0xfff0b8, accentHex: '#f6a141' },
  }),
  'gates-ascent': createTemplate({
    id: 'gates-ascent',
    title: 'Gates Ascent',
    subtitle: 'Dynamic 2–7 Reel Tumble + Zeus Global Orbs',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Pay-Anywhere Tumble',
    signatureMechanic: 'orb-accumulator',
    engineStyle: 'megaways-6r',
    expandedWildAsset: '/assets/games/slots/mascots/gates-ascent-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/gates-ascent-win.webp',
    mascotName: 'Aurelia',
    mascotTitle: 'Olympus Valkyrie Goddess',
    mascotDialogue: [
      'Ascend to the golden summit!',
      'Thunder orbs awaken across Olympus!',
      'Feel the divine lightning surge!',
      'Storm the heavens for 500× orbs!',
    ],
    mascotCelebrateCallout: 'Divine Summit Triumph!',
    cabinetTheme: 'olympus-marble',
    ambientParticle: 'lightning-rain',
    mechanicBadge: 'ZEUS ORB ACCUMULATOR',
    mechanicDescription: 'Variable 6-reel heights (2–7 rows, up to 117,649 ways) fuel pay-anywhere tumbles while Zeus hurls 2×–500× multiplier orbs into a persistent global Free Spins meter.',
    featureBuyTiers: [
      { id: 'boost', label: 'Olympus Ante', subtitle: 'Doubled scatter chance for bonus ascent', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Gates Free Spins', subtitle: '4 scatters + persistent global orb multiplier', costMultiplier: 100, guaranteedScatters: 4, badge: '100× BONUS' },
      { id: 'super', label: 'Zeus Super Ascent', subtitle: '4 scatters + high-tier 5×–500× guaranteed orb pool', costMultiplier: 250, guaranteedScatters: 4, startMultiplier: 5, badge: '250× SUPER' },
    ],
    volatility: 'Very High',
    maxWin: '10,000×',
    nominalRtpPct: 96.5,
    directory: 'olympus',
    prefix: 'gates-ascent',
    reels: 6,
    rows: 7,
    minRows: 2,
    maxRows: 7,
    freeSpinCount: 10,
    paytableScale: 2.05,
    wildWeight: 1.25,
    premiumLabels: ['ZEUS', 'CROWN', 'CHALICE'],
    atmosphere: { surface: 0x25221a, surfaceDeep: 0x0d0d0b, rim: 0xfbcd5b, glow: 0xd6f0ff, highlight: 0xfff8d4, accentHex: '#fbcd5b' },
  }),
  'bass-bayou': createTemplate({
    id: 'bass-bayou',
    title: 'Bass Bayou',
    subtitle: 'Bayou Money Symbol Collector',
    mechanicFamily: 'collector',
    mechanicLabel: 'Money Collector',
    signatureMechanic: 'collector-trail',
    expandedWildAsset: '/assets/games/slots/mascots/bass-bayou-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/bass-bayou-win.webp',
    mascotName: 'Savannah',
    mascotTitle: 'Lantern Bayou Siren',
    mascotDialogue: [
      'Fireflies glow when trophy bass surface!',
      'Reel in the bayou stash along the 12-step trail!',
      'Watch for the Bayou Gator Hook rescue!',
      'Lantern light guides the biggest catch!',
    ],
    mascotCelebrateCallout: 'Bayou Trophy Haul!',
    cabinetTheme: 'bayou-dock',
    ambientParticle: 'bubbles',
    mechanicBadge: 'BAYOU TRAIL 10×',
    mechanicDescription: 'Reel in bayou trophy values with Fisherman wilds along a 12-step progressive multiplier trail with surprise Dynamite & Hook rescues.',
    featureBuyTiers: [
      { id: 'boost', label: 'Bayou Bait', subtitle: 'Boosted scatter and money fish spawns', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Bayou Free Spins', subtitle: '3 scatters + persistent 12-step collector trail', costMultiplier: 75, guaranteedScatters: 3, badge: '75× BONUS' },
      { id: 'super', label: 'Gator King Super', subtitle: '4 scatters starting with 2× stage boost', costMultiplier: 190, guaranteedScatters: 4, startMultiplier: 2, badge: '190× SUPER' },
    ],
    volatility: 'Med-High',
    maxWin: '4,500×',
    nominalRtpPct: 96.2,
    directory: 'bayou',
    prefix: 'bass-bayou',
    reels: 5,
    rows: 3,
    freeSpinCount: 10,
    collectorValues: [0.5, 1, 2, 5, 10, 25],
    paytableScale: 2.62,
    wildWeight: 2.5,
    scatterWeight: 2.8,
    bonusWeight: 1.7,
    multWeight: 1.5,
    rankWeights: [13, 17, 21, 25, 30],
    premiumWeights: [13, 16, 10],
    premiumLabels: ['BASS', 'LANTERN', 'SKIFF'],
    atmosphere: { surface: 0x162b23, surfaceDeep: 0x07120e, rim: 0x9bd86b, glow: 0x59d6a0, highlight: 0xe2ffba, accentHex: '#9bd86b' },
  }),
  'mummy-cascade': createTemplate({
    id: 'mummy-cascade',
    title: 'Mummy Cascade',
    subtitle: 'Cascading Tumble Grid + Progressive Multiplier',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Tumble Cascade',
    signatureMechanic: 'sandstorm-chain',
    expandedWildAsset: '/assets/games/slots/mascots/mummy-cascade-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/mummy-cascade-win.webp',
    mascotName: 'Ankhara',
    mascotTitle: 'Sun-Tomb Desert Princess',
    mascotDialogue: [
      'Awaken the golden sandstorm cascade!',
      'Even silent spins summon the Sarcophagus Rescue!',
      'Every tumble multiplies ancient tomb gold!',
      'Let the desert winds reshape the grid!',
    ],
    mascotCelebrateCallout: 'Sandstorm Cascade Awakened!',
    cabinetTheme: 'egypt-sandstone',
    ambientParticle: 'sandstorm',
    mechanicBadge: 'SANDSTORM CHAIN',
    mechanicDescription: 'Dead spins can unleash a desert Sandstorm sweeping 6+ matching relics into place to ignite escalating cascade multipliers.',
    featureBuyTiers: [
      { id: 'boost', label: 'Desert Wind', subtitle: 'Higher sandstorm rescue & scatter frequency', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Tomb Free Spins', subtitle: '3 scatters + frequent sandstorm cascades', costMultiplier: 80, guaranteedScatters: 3, badge: '80× BONUS' },
      { id: 'super', label: 'Pharaoh Sandstorm', subtitle: '4 scatters + guaranteed premium sandstorm chains', costMultiplier: 200, guaranteedScatters: 4, startMultiplier: 3, badge: '200× SUPER' },
    ],
    volatility: 'High',
    maxWin: '7,500×',
    nominalRtpPct: 96.2,
    directory: 'mummy',
    prefix: 'mummy-cascade',
    symbolAssets: {
      hero: '/assets/games/slots/arcane/tome-of-life-hero.webp',
      wild: '/assets/games/slots/arcane/tome-of-life-hero.webp',
      mid1: '/assets/games/slots/arcane/tome-of-life-mid1.webp',
      mid2: '/assets/games/slots/arcane/tome-of-life-mid2.webp',
      scatter: '/assets/games/slots/arcane/tome-of-life-bonus.webp',
      bonus: '/assets/games/slots/arcane/tome-of-life-bonus.webp',
      multiplier: '/assets/games/slots/arcane/tome-of-life-mid1.webp',
    },
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    paytableScale: 3.05,
    wildWeight: 0.5,
    rankWeights: [17, 17.5, 18, 18.5, 19],
    premiumWeights: [17.5, 18.5, 16],
    premiumLabels: ['PHARAOH', 'URN', 'RELIC'],
    atmosphere: { surface: 0x332117, surfaceDeep: 0x120a07, rim: 0xf57c4a, glow: 0xffb35b, highlight: 0xffe0a4, accentHex: '#f57c4a' },
  }),
  'phoenix-megaways': createTemplate({
    id: 'phoenix-megaways',
    title: 'Phoenix Megaways',
    subtitle: 'Variable 2–7 Row Megaways + Rising Multiplier',
    mechanicFamily: 'megaways',
    mechanicLabel: 'Megaways Cascade',
    signatureMechanic: 'megaways-tracker',
    expandedWildAsset: '/assets/games/slots/mascots/phoenix-megaways-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/phoenix-megaways-win.webp',
    mascotName: 'Ignis',
    mascotTitle: 'Blazing Phoenix Empress',
    mascotDialogue: [
      'Rise from the embers in blinding flame!',
      'Every cascade fuels the solar rebirth!',
      '117,649 blazing ways await!',
      'Let the immortal feathers ignite the reels!',
    ],
    mascotCelebrateCallout: 'Solar Rebirth! Unstoppable Flame!',
    cabinetTheme: 'phoenix-flame',
    ambientParticle: 'embers',
    mechanicBadge: 'TOP TRACKER MEGAWAYS',
    mechanicDescription: 'Dynamic 6-reel heights paired with a 4-cell horizontal top tracker reel and escalating tumble multipliers.',
    featureBuyTiers: [
      { id: 'boost', label: 'Ember Ante', subtitle: 'Elevated scatter & top-tracker wild drops', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Phoenix Free Spins', subtitle: '3 scatters + uncapped cascade multiplier ladder', costMultiplier: 90, guaranteedScatters: 3, badge: '90× BONUS' },
      { id: 'super', label: 'Solar Rebirth Super', subtitle: '4 scatters starting at 3× global Megaways multiplier', costMultiplier: 240, guaranteedScatters: 4, startMultiplier: 3, badge: '240× SUPER' },
    ],
    volatility: 'Very High',
    maxWin: '15,000×',
    nominalRtpPct: 96.4,
    directory: 'phoenix',
    prefix: 'phoenix-megaways',
    reels: 6,
    rows: 7,
    minRows: 2,
    maxRows: 7,
    freeSpinCount: 10,
    paytableScale: 1.36,
    wildWeight: 1.4,
    rankWeights: [18, 18.5, 19.5, 20.5, 21.5],
    premiumWeights: [15, 17, 11.5],
    premiumLabels: ['PHOENIX', 'PLUME', 'EMBER'],
    atmosphere: { surface: 0x32170e, surfaceDeep: 0x130604, rim: 0xff6b3a, glow: 0xffbd54, highlight: 0xfff0b2, accentHex: '#ff6b3a' },
  }),
  'mansion-megaways': createTemplate({
    id: 'mansion-megaways',
    title: 'Mansion Megaways',
    subtitle: 'Variable 2–7 Row Megaways + Mystery Symbols',
    mechanicFamily: 'megaways',
    mechanicLabel: 'Megaways Mystery',
    signatureMechanic: 'megaways-tracker',
    engineStyle: 'megaways-6r',
    expandedWildAsset: '/assets/games/slots/mascots/mansion-megaways-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/mansion-megaways-win.webp',
    mascotName: 'Carmilla',
    mascotTitle: 'Velvet Vampire Countess',
    mascotDialogue: [
      'Welcome to the estate — open the mystery doors.',
      '117,649 gothic ways stir beneath the chandelier!',
      'Synchronized mahogany doors hide crimson gold.',
      'Midnight spins favor the bold, darling.',
    ],
    mascotCelebrateCallout: 'Grand Estate Mystery Reveal!',
    cabinetTheme: 'gothic-manor',
    ambientParticle: 'arcane-runes',
    mechanicBadge: 'MYSTERY TRACKER MEGAWAYS',
    mechanicDescription: '6 variable-height reels (2–7 rows, up to 117,649 ways) plus a 4-cell top tracker reel where Gothic Mystery symbols morph simultaneously into matching Manor premiums.',
    featureBuyTiers: [
      { id: 'boost', label: 'Manor Key', subtitle: 'Increased mystery & scatter appearances', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Midnight Free Spins', subtitle: '3 scatters + synchronized mystery reveals', costMultiplier: 85, guaranteedScatters: 3, badge: '85× BONUS' },
      { id: 'super', label: 'Grand Estate Super', subtitle: '4 scatters + 3× starting mystery Megaways multiplier', costMultiplier: 220, guaranteedScatters: 4, startMultiplier: 3, badge: '220× SUPER' },
    ],
    volatility: 'High',
    maxWin: '12,000×',
    nominalRtpPct: 96.3,
    directory: 'mansion',
    prefix: 'mansion-megaways',
    reels: 6,
    rows: 7,
    minRows: 2,
    maxRows: 7,
    freeSpinCount: 10,
    paytableScale: 1.02,
    wildWeight: 1.05,
    bonusWeight: 0.85,
    rankWeights: [18, 18.5, 19.5, 20.5, 21.5],
    premiumWeights: [15, 17, 11.5],
    premiumLabels: ['MANOR', 'CHANDELIER', 'SIGNET'],
    atmosphere: { surface: 0x211931, surfaceDeep: 0x0c0815, rim: 0xa47cff, glow: 0xe28aff, highlight: 0xf4dcff, accentHex: '#a47cff' },
  }),
  'ghostblade-strike': createTemplate({
    id: 'ghostblade-strike',
    title: 'Ghostblade Strike',
    subtitle: 'Slash Split Wilds + Bonus Spins',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Slash Split Wilds',
    signatureMechanic: 'katana-xsplit',
    expandedWildAsset: '/assets/games/slots/mascots/ghostblade-strike-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/ghostblade-strike-win.webp',
    mascotName: 'Kuroha',
    mascotTitle: 'Cyber Kunoichi',
    mascotDialogue: [
      'Twin shadow blades split the neon night!',
      'Silent strike — 4× xSplit precision!',
      'Phantom clone activated across the grid!',
      'Faster than light, sharper than steel!',
    ],
    mascotCelebrateCallout: 'Phantom Twin Slash! Clean Cut!',
    cabinetTheme: 'cyber-katana',
    ambientParticle: 'snow-sparks',
    mechanicBadge: 'GHOSTBLADE xSPLIT',
    mechanicDescription: 'Spectral blade wilds expand and slice neighboring grid cells into 2× and 4× split multipliers for razor-sharp payline combos.',
    featureBuyTiers: [
      { id: 'boost', label: 'Ronin Edge', subtitle: 'Boosted spectral blade & scatter frequency', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Phantom Free Spins', subtitle: '3 scatters + active katana xSplit slashes', costMultiplier: 85, guaranteedScatters: 3, badge: '85× BONUS' },
      { id: 'super', label: 'Shadow Master Super', subtitle: '4 scatters + 4× double-split blade strikes', costMultiplier: 225, guaranteedScatters: 4, startMultiplier: 2, badge: '225× SUPER' },
    ],
    volatility: 'High',
    maxWin: '8,500×',
    nominalRtpPct: 96.2,
    directory: 'ronin',
    prefix: 'ghostblade-strike',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    duelMaxMultiplier: 25,
    paytableScale: 1.06,
    wildWeight: 0.9,
    premiumLabels: ['RONIN', 'BLADE', 'MASK'],
    atmosphere: { surface: 0x142732, surfaceDeep: 0x071017, rim: 0x5fd1ff, glow: 0x9ce8ff, highlight: 0xe5fbff, accentHex: '#5fd1ff' },
  }),
  'iron-fist': createTemplate({
    id: 'iron-fist',
    title: 'Iron Fist',
    subtitle: 'Knockout Expanding Multiplier Reels',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Knockout Wild Reels',
    signatureMechanic: 'duel-vs',
    expandedWildAsset: '/assets/games/slots/mascots/iron-fist-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/iron-fist-win.webp',
    mascotName: 'Valkyra',
    mascotTitle: 'Crimson Arena Champion',
    mascotDialogue: [
      'Gloves up — step into the 50× VS ring!',
      'Chain three wins to drop the KO Uppercut!',
      'Heavyweight multipliers hit like steel!',
      'Ding-ding! Championship showdown time!',
    ],
    mascotCelebrateCallout: 'Championship Knockout! 10-Count!',
    cabinetTheme: 'iron-arena',
    ambientParticle: 'embers',
    mechanicBadge: 'KNOCKOUT VS 50×',
    mechanicDescription: 'Expanding arena wilds launch heavyweight VS showdowns up to 50×, crowning the knockout fighter multiplier across all active lines.',
    featureBuyTiers: [
      { id: 'boost', label: 'Arena Hype', subtitle: 'Elevated knockout wild & scatter chance', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Title Bout Spins', subtitle: '3 scatters + arena VS expanding reels', costMultiplier: 90, guaranteedScatters: 3, badge: '90× BONUS' },
      { id: 'super', label: 'Championship KO', subtitle: '4 scatters + boosted 5×–50× heavyweight duels', costMultiplier: 220, guaranteedScatters: 4, startMultiplier: 2, badge: '220× SUPER' },
    ],
    volatility: 'Very High',
    maxWin: '10,000×',
    nominalRtpPct: 96.1,
    directory: 'iron',
    prefix: 'iron-fist',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    duelMaxMultiplier: 50,
    paytableScale: 1.5,
    wildWeight: 1.1,
    premiumLabels: ['GAUNTLET', 'BELT', 'RING'],
    atmosphere: { surface: 0x2a211c, surfaceDeep: 0x100b09, rim: 0xff7b3a, glow: 0xffbb62, highlight: 0xffe0b8, accentHex: '#ff7b3a' },
  }),
  'coop-cluck': createTemplate({
    id: 'coop-cluck',
    title: 'Coop Cluck',
    subtitle: 'Golden Egg Tumble Cascades',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Golden Egg Cascade',
    signatureMechanic: 'multiplier-spots',
    engineStyle: 'fortune-3x3',
    expandedWildAsset: '/assets/games/slots/mascots/coop-cluck-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/coop-cluck-win.webp',
    mascotName: 'Sunny',
    mascotTitle: 'Golden Harvest Farmhand',
    mascotDialogue: [
      'Stack those golden eggs up to 128× spots!',
      'Fill the center nest for a 10× Full-Board Bonus!',
      'Rise and shine — barnyard cascades are popping!',
      'Sticky egg multipliers stay hot all bonus!',
    ],
    mascotCelebrateCallout: 'Golden Nest Harvest!',
    cabinetTheme: 'arcade-coop',
    ambientParticle: 'feathers',
    mechanicBadge: 'EGG SPOTS 128×',
    mechanicDescription: 'Winning egg clusters mark grid cells at 2× and double them through 4× → 128× across sticky Free Spins — matching or gilding all center nest positions unlocks a 10× Full-Board Fortune Bonus!',
    featureBuyTiers: [
      { id: 'boost', label: 'Lucky Feed', subtitle: 'Higher scatter & golden egg cluster odds', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Coop Free Spins', subtitle: '3 scatters + sticky doubling egg spots', costMultiplier: 75, guaranteedScatters: 3, badge: '75× BONUS' },
      { id: 'super', label: 'Golden Nest Super', subtitle: '4 scatters + four pre-marked 4× center spots', costMultiplier: 200, guaranteedScatters: 4, startMultiplier: 2, badge: '200× SUPER' },
    ],
    volatility: 'Med-High',
    maxWin: '5,000×',
    nominalRtpPct: 96.2,
    directory: 'coop',
    prefix: 'coop-cluck',
    reels: 5,
    rows: 4,
    freeSpinCount: 8,
    paytableScale: 1.65,
    wildWeight: 1.65,
    premiumLabels: ['ROOSTER', 'EGG', 'BARN'],
    atmosphere: { surface: 0x32251a, surfaceDeep: 0x110c08, rim: 0xffd166, glow: 0xff9d4d, highlight: 0xfff1bd, accentHex: '#ffd166' },
  }),
  'miko-spirit': createTemplate({
    id: 'miko-spirit',
    title: 'Miko Spirit',
    subtitle: 'Lantern Sticky Wilds + Free Spins',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Lantern Sticky Wilds',
    signatureMechanic: 'roaming-lanterns',
    engineStyle: 'slasher-5x4',
    expandedWildAsset: '/assets/games/slots/mascots/miko-spirit-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/miko-spirit-win.webp',
    mascotName: 'Miko',
    mascotTitle: 'Shrine Spirit Priestess',
    mascotDialogue: [
      'Lanterns align across the shrine!',
      'Shrine blessing awakened!',
      'Spirit multiplier fusion!',
    ],
    mascotCelebrateCallout: 'Shrine blessing awakened!',
    cabinetTheme: 'dojo-torii',
    ambientParticle: 'petals',
    mechanicBadge: 'ROAMING LANTERNS',
    mechanicDescription: 'Spirit Lantern wilds drift across the shrine grid between spins, stepping up their multiplier each time they glide or cross paths.',
    featureBuyTiers: [
      { id: 'boost', label: 'Shrine Offering', subtitle: 'Boosted lantern wild & scatter rate', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Lantern Free Spins', subtitle: '3 scatters + drifting persistent lantern wilds', costMultiplier: 80, guaranteedScatters: 3, badge: '80× BONUS' },
      { id: 'super', label: 'Festival of Spirits', subtitle: '4 scatters + 2 starting 2× roaming lanterns', costMultiplier: 210, guaranteedScatters: 4, startMultiplier: 2, badge: '210× SUPER' },
    ],
    volatility: 'High',
    maxWin: '7,500×',
    nominalRtpPct: 96.2,
    directory: 'spirit',
    prefix: 'miko-spirit',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    duelMaxMultiplier: 25,
    paytableScale: 1.76,
    wildWeight: 1.15,
    premiumLabels: ['SHRINE', 'LANTERN', 'TALISMAN'],
    atmosphere: { surface: 0x2b1829, surfaceDeep: 0x110812, rim: 0xff8db4, glow: 0xd59bff, highlight: 0xffe6f0, accentHex: '#ff8db4' },
  }),
  'forge-anvil': createTemplate({
    id: 'forge-anvil',
    title: 'Forge Anvil',
    subtitle: 'Hammer Multiplier Forge Cascades',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Forge Multiplier Tumble',
    signatureMechanic: 'charge-meter',
    expandedWildAsset: '/assets/games/slots/mascots/forge-anvil-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/forge-anvil-win.webp',
    mascotName: 'Ember',
    mascotTitle: 'Masterwork Forge Smith',
    mascotDialogue: [
      'Strike the glowing anvil — stoke the furnace!',
      'Every tumble upgrades royals into molten gold!',
      'Stage 4 Forge Overdrive unleashes 5× heat!',
      'Tempered steel and glowing ingots incoming!',
    ],
    mascotCelebrateCallout: 'Masterwork Molten Strike!',
    cabinetTheme: 'forge-ember',
    ambientParticle: 'embers',
    mechanicBadge: '4-STAGE FORGE METER',
    mechanicDescription: 'Tumble wins stoke the 4-stage furnace meter, unleashing Random Wilds, Symbol Upgrades, Mega 3×3 strikes, and 5× Forge Overdrive.',
    featureBuyTiers: [
      { id: 'boost', label: 'Bellows Boost', subtitle: 'Higher scatter & tumble chain chance', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Molten Free Spins', subtitle: '3 scatters + superheated forge charge stages', costMultiplier: 80, guaranteedScatters: 3, badge: '80× BONUS' },
      { id: 'super', label: 'Masterwork Overdrive', subtitle: '4 scatters + pre-charged Stage 1 furnace meter', costMultiplier: 210, guaranteedScatters: 4, startMultiplier: 2, badge: '210× SUPER' },
    ],
    volatility: 'High',
    maxWin: '8,000×',
    nominalRtpPct: 96.0,
    directory: 'forge',
    prefix: 'forge-anvil',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    paytableScale: 1.56,
    wildWeight: 0.7,
    rankWeights: [17, 17.5, 18, 18.5, 19],
    premiumWeights: [17.5, 18.5, 16],
    premiumLabels: ['ANVIL', 'HAMMER', 'INGOT'],
    atmosphere: { surface: 0x2c1b16, surfaceDeep: 0x110907, rim: 0xffae44, glow: 0xff633b, highlight: 0xffe0a0, accentHex: '#ffae44' },
  }),
  'gummy-drops': createTemplate({
    id: 'gummy-drops',
    title: 'Gummy Drops',
    subtitle: 'Cluster/Tumble Candy Bombs',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Cluster Candy Bombs',
    signatureMechanic: 'multiplier-spots',
    expandedWildAsset: '/assets/games/slots/mascots/gummy-drops-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/gummy-drops-win.webp',
    mascotName: 'Mochi',
    mascotTitle: 'Sweet Candy Fairy',
    mascotDialogue: [
      'Pop those clusters — double the sugar spots!',
      'Sugar Bomb incoming! Hold onto your sprinkles!',
      'Sweetest cascades in the candy clouds!',
      '128× frosted wrappers are ready to shine!',
    ],
    mascotCelebrateCallout: 'Sugar Rush Explosion! So Sweet!',
    cabinetTheme: 'candy-cloud',
    ambientParticle: 'candy-sparkles',
    mechanicBadge: 'MULTIPLIER SPOTS 128×',
    mechanicDescription: 'Candy clusters pop and mark wrappers at 2×, doubling 4× → 8× → 16× → 32× → 64× → 128× whenever cascades hit the same cell.',
    featureBuyTiers: [
      { id: 'boost', label: 'Sugar Rush Ante', subtitle: 'Increased gummy scatter frequency', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Candy Free Spins', subtitle: '3 scatters + sticky multiplier spots all bonus', costMultiplier: 100, guaranteedScatters: 3, badge: '100× BONUS' },
      { id: 'super', label: 'Super Sugar Bomb', subtitle: '4 scatters + four pre-marked 4× center spots', costMultiplier: 250, guaranteedScatters: 4, startMultiplier: 2, badge: '250× SUPER' },
    ],
    volatility: 'Very High',
    maxWin: '10,000×',
    nominalRtpPct: 96.4,
    directory: 'gummy',
    prefix: 'gummy-drops',
    reels: 6,
    rows: 5,
    freeSpinCount: 10,
    paytableScale: 2.48,
    wildWeight: 0.65,
    scatterWeight: 1.55,
    rankWeights: [17, 17.5, 18, 18.5, 19],
    premiumWeights: [17.5, 18.5, 16],
    premiumLabels: ['BEAR', 'BOMB', 'STAR'],
    atmosphere: { surface: 0x2a1630, surfaceDeep: 0x100914, rim: 0xff66c4, glow: 0x65e7ff, highlight: 0xffe2f5, accentHex: '#ff66c4' },
  }),
  'dragons-fortune': createTemplate({
    id: 'dragons-fortune',
    title: "Dragon's Fortune",
    subtitle: 'Imperial Dragon Hold & Respin + 12,000× Pearl Jackpots',
    mechanicFamily: 'collector',
    mechanicLabel: 'Hold & Respin Dragon',
    signatureMechanic: 'hold-and-win',
    engineStyle: 'fortune-3x3',
    expandedWildAsset: '/assets/games/slots/mascots/dragons-fortune-wild-splash.webp',
    mascotAsset: '/assets/games/slots/mascots/dragons-fortune.webp',
    mascotWinAsset: '/assets/games/slots/mascots/dragons-fortune-win.webp',
    backdropAsset: '/assets/games/slots/backdrops/dragons-fortune.webp',
    featureVignetteAsset: '/assets/games/slots/vignettes/dragons-fortune-feature.webp',
    mascotName: 'Ryuko',
    mascotTitle: 'Imperial Dragon Empress',
    mascotDialogue: [
      'Three golden pearls awaken the Imperial Dragon!',
      'Hold & Respin ignites — chase the 12,000× Grand Pearl!',
      'Collector flames sweep every golden ingot!',
      'Fill the crimson temple grid for a 10× Full-Board sweep!',
    ],
    mascotCelebrateCallout: 'Imperial Dragon Fortune Awakened!',
    cabinetTheme: 'phoenix-flame',
    ambientParticle: 'gold-dust',
    mechanicBadge: 'HOLD & RESPIN 3-SPIN',
    mechanicDescription: 'Lock 3+ Imperial Dragon Pearls to trigger a 3-respin Hold & Respin grid with Collector, Doubler, Payer, Mini-to-Grand jackpot pearls, and a 10× Full-Board Fortune Bonus up to 12,000×.',
    featureBuyTiers: [
      { id: 'boost', label: 'Dragon Ante', subtitle: 'Elevated pearl & scatter drop frequency', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Pearl Hold & Respin', subtitle: 'Guaranteed 3 scatters & dragon respin entry', costMultiplier: 80, guaranteedScatters: 3, badge: '80× BONUS' },
      { id: 'super', label: 'Imperial Grand Respin', subtitle: '4 scatters + guaranteed Collector/Doubler pearl', costMultiplier: 220, guaranteedScatters: 4, startMultiplier: 2, badge: '220× SUPER' },
    ],
    volatility: 'High',
    maxWin: '12,000×',
    nominalRtpPct: 96.4,
    directory: 'dragon',
    prefix: 'dragons-fortune',
    symbolAssets: {
      hero: '/assets/games/slots/dragon/dragons-fortune-hero.webp',
      wild: '/assets/games/slots/dragon/dragons-fortune-hero.webp',
      mid1: '/assets/games/slots/dragon/dragons-fortune-mid1.webp',
      mid2: '/assets/games/slots/dragon/dragons-fortune-mid2.webp',
      scatter: '/assets/games/slots/dragon/dragons-fortune-bonus.webp',
      bonus: '/assets/games/slots/dragon/dragons-fortune-bonus.webp',
      multiplier: '/assets/games/slots/dragon/dragons-fortune-mid1.webp',
    },
    reels: 5,
    rows: 3,
    freeSpinCount: 8,
    collectorValues: [0.5, 1, 2, 5, 10, 25],
    paytableScale: 2.75,
    wildWeight: 1.6,
    scatterWeight: 2.8,
    bonusWeight: 1.7,
    multWeight: 1.5,
    premiumLabels: ['DRAGON', 'PEARL', 'INGOT'],
    atmosphere: { surface: 0x2b1210, surfaceDeep: 0x110606, rim: 0xf59e0b, glow: 0xef4444, highlight: 0xfef08a, accentHex: '#f59e0b' },
  }),
  'zeus-vs-hades': createTemplate({
    id: 'zeus-vs-hades',
    title: 'Zeus vs Hades',
    subtitle: 'Dual-Realm Olympus & Hades Expanding Multiplier Wilds',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Dual-Realm VS Wilds',
    signatureMechanic: 'duel-vs',
    engineStyle: 'trinity-5x5',
    supportsRealmToggle: true,
    mascotAsset: '/assets/games/slots/mascots/zeus-vs-hades.webp',
    mascotWinAsset: '/assets/games/slots/mascots/zeus-vs-hades-win.webp',
    altMascotAsset: '/assets/games/slots/mascots/zeus-vs-hades-hades.webp',
    expandedWildAsset: '/assets/games/slots/mascots/zeus-vs-hades-wild-splash.webp',
    backdropAsset: '/assets/games/slots/backdrops/zeus-vs-hades.webp',
    altBackdropAsset: '/assets/games/slots/backdrops/zeus-vs-hades-hades.webp',
    featureVignetteAsset: '/assets/games/slots/vignettes/zeus-vs-hades-feature.webp',
    mascotName: 'Zeus & Hades',
    mascotTitle: 'Twin Sovereigns of Myth',
    mascotDialogue: [
      'Choose your realm — Olympus lightning or Hades inferno!',
      'Full-reel divine duels clash up to 100×!',
      'Sticky underworld wilds ignite Free Spins!',
      'Two gods collide for a 15,000× mythic triumph!',
    ],
    mascotCelebrateCallout: 'Divine Realm Clash! Supreme Victory!',
    cabinetTheme: 'olympus-marble',
    ambientParticle: 'lightning-rain',
    mechanicBadge: 'DUAL-REALM VS 100×',
    mechanicDescription: 'Toggle live between Olympus (higher duel cadence) and Hades (extreme volcanic sticky wilds). Expanding Wilds launch Zeus vs Hades clashes carrying 2×–100× multipliers up to 15,000×.',
    featureBuyTiers: [
      { id: 'boost', label: 'Realm Surge', subtitle: 'Elevated Zeus vs Hades duel & scatter cadence', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Gods of War Bonus', subtitle: '3 scatters + dual-realm expanding VS wilds', costMultiplier: 100, guaranteedScatters: 3, badge: '100× BONUS' },
      { id: 'super', label: 'Inferno & Olympus Super', subtitle: '4 scatters + elevated 5×–100× sticky realm duels', costMultiplier: 250, guaranteedScatters: 4, startMultiplier: 2, badge: '250× SUPER' },
    ],
    volatility: 'Very High',
    maxWin: '15,000×',
    nominalRtpPct: 96.4,
    directory: 'zeushades',
    prefix: 'zeus-vs-hades',
    symbolAssets: {
      hero: '/assets/games/slots/zeushades/zeus-vs-hades-hero.webp',
      wild: '/assets/games/slots/zeushades/zeus-vs-hades-hero.webp',
      mid1: '/assets/games/slots/zeushades/zeus-vs-hades-mid1.webp',
      multiplier: '/assets/games/slots/zeushades/zeus-vs-hades-mid1.webp',
      mid2: '/assets/games/slots/zeushades/zeus-vs-hades-mid2.webp',
      scatter: '/assets/games/slots/zeushades/zeus-vs-hades-bonus.webp',
      bonus: '/assets/games/slots/zeushades/zeus-vs-hades-bonus.webp',
    },
    reels: 5,
    rows: 5,
    freeSpinCount: 10,
    duelMaxMultiplier: 100,
    paytableScale: 1.46,
    wildWeight: 0.8,
    premiumLabels: ['ZEUS', 'TRIDENT', 'CERBERUS'],
    atmosphere: { surface: 0x16243b, surfaceDeep: 0x090d1a, rim: 0x38bdf8, glow: 0xf97316, highlight: 0xfef08a, accentHex: '#38bdf8' },
  }),
  'cyber-kitsune': createTemplate({
    id: 'cyber-kitsune',
    title: 'Cyber Kitsune',
    subtitle: 'Neon Tokyo 9-Tail Slash Expanding Wilds & Rising Multipliers',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: '9-Tail Slash Wilds',
    signatureMechanic: 'katana-xsplit',
    engineStyle: 'slasher-5x4',
    mascotAsset: '/assets/games/slots/mascots/cyber-kitsune.webp',
    mascotWinAsset: '/assets/games/slots/mascots/cyber-kitsune-win.webp',
    expandedWildAsset: '/assets/games/slots/mascots/cyber-kitsune-wild-splash.webp',
    backdropAsset: '/assets/games/slots/backdrops/cyber-kitsune.webp',
    featureVignetteAsset: '/assets/games/slots/vignettes/cyber-kitsune-feature.webp',
    mascotName: 'Akari',
    mascotTitle: 'Nine-Tail Cyber Shrine Spirit',
    mascotDialogue: [
      'Nine neon tails slice through the midnight shrine!',
      'Plasma cross-slash — split cells lock up to 4×!',
      'Shrine overclock online — watch the multipliers ignite!',
      'Every blade arc sparks a 10,000× Tokyo surge!',
    ],
    mascotCelebrateCallout: 'Nine-Tail Plasma Slash! Neon Triumph!',
    cabinetTheme: 'cyber-katana',
    ambientParticle: 'neon-grid',
    mechanicBadge: '9-TAIL PLASMA xSPLIT',
    mechanicShortBadge: '9-TAIL SLASH',
    bgmTheme: 'cyber',
    mechanicDescription: 'Nine-Tail Kitsune wilds expand vertically and slash diagonally and horizontally across the 5×4 Neo-Tokyo shrine, splitting hit cells into 2×–4× multipliers with rising tail boosts up to 10,000×.',
    featureBuyTiers: [
      { id: 'boost', label: 'Shrine Overclock', subtitle: 'Elevated Kitsune wild & scatter frequency', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Nine-Tail Free Spins', subtitle: '3 scatters + Nine-Tail plasma xSplit slashes', costMultiplier: 85, guaranteedScatters: 3, badge: '85× BONUS' },
      { id: 'super', label: 'Cyber Kitsune Overdrive', subtitle: '4 scatters + upgraded 4× double-slash shrine cells', costMultiplier: 225, guaranteedScatters: 4, startMultiplier: 2, badge: '225× SUPER' },
    ],
    volatility: 'High',
    maxWin: '10,000×',
    nominalRtpPct: 96.4,
    directory: 'kitsune',
    prefix: 'cyber-kitsune',
    symbolAssets: {
      hero: '/assets/games/slots/kitsune/cyber-kitsune-hero.webp',
      wild: '/assets/games/slots/kitsune/cyber-kitsune-hero.webp',
      mid1: '/assets/games/slots/kitsune/cyber-kitsune-mid1.webp',
      multiplier: '/assets/games/slots/kitsune/cyber-kitsune-mid1.webp',
      mid2: '/assets/games/slots/kitsune/cyber-kitsune-mid2.webp',
      scatter: '/assets/games/slots/kitsune/cyber-kitsune-bonus.webp',
      bonus: '/assets/games/slots/kitsune/cyber-kitsune-bonus.webp',
    },
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    duelMaxMultiplier: 25,
    paytableScale: 1.28,
    wildWeight: 0.95,
    premiumLabels: ['KITSUNE', 'FOX MASK', 'CYBER FAN'],
    atmosphere: { surface: 0x1c1228, surfaceDeep: 0x090612, rim: 0xf43f5e, glow: 0x22d3ee, highlight: 0xfde047, accentHex: '#f43f5e' },
  }),
  'valkyrie-frost': createTemplate({
    id: 'valkyrie-frost',
    title: "Valkyrie's Frost Throne",
    subtitle: 'Glacial Walking Wilds & Frozen Vault Multiplier Forge',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Frost Walking Vault',
    signatureMechanic: 'roaming-lanterns',
    engineStyle: 'slasher-5x4',
    mascotAsset: '/assets/games/slots/mascots/valkyrie-frost.webp',
    mascotWinAsset: '/assets/games/slots/mascots/valkyrie-frost-win.webp',
    expandedWildAsset: '/assets/games/slots/mascots/valkyrie-frost-wild-splash.webp',
    backdropAsset: '/assets/games/slots/backdrops/valkyrie-frost.webp',
    featureVignetteAsset: '/assets/games/slots/vignettes/valkyrie-frost-feature.webp',
    mascotName: 'Sigrid',
    mascotTitle: 'Sovereign of the Frost Throne',
    mascotDialogue: [
      'Glacial wilds march across the frozen citadel!',
      'When two frost banners collide, vault multipliers fuse!',
      'Winter steel sharpens every expanding wild column!',
      'Claim the Frost Throne for a 12,500× glacial sweep!',
    ],
    mascotCelebrateCallout: 'Frost Throne Awakened! Glacial Sovereign!',
    cabinetTheme: 'olympus-marble',
    ambientParticle: 'snow-sparks',
    mechanicBadge: 'FROST WALKING VAULT',
    mechanicShortBadge: 'FROST VAULT',
    bgmTheme: 'mythic',
    mechanicDescription: 'Glacial Walking Wilds stride across frozen 5×4 columns between spins, charging Frost Vault multipliers that fuse on collision and empower crystalline expansion sweeps up to 12,500×.',
    featureBuyTiers: [
      { id: 'boost', label: 'Glacial Ante', subtitle: 'Elevated walking wild & scatter drop rate', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Frost Throne Free Spins', subtitle: '3 scatters + persistent Frost Walking Wilds', costMultiplier: 100, guaranteedScatters: 3, badge: '100× BONUS' },
      { id: 'super', label: 'Sovereign Vault Super', subtitle: '4 scatters + 2 starting 2× Glacial Walking Wilds', costMultiplier: 240, guaranteedScatters: 4, startMultiplier: 2, badge: '240× SUPER' },
    ],
    volatility: 'Very High',
    maxWin: '12,500×',
    nominalRtpPct: 96.3,
    directory: 'frost',
    prefix: 'valkyrie-frost',
    symbolAssets: {
      hero: '/assets/games/slots/frost/valkyrie-frost-hero.webp',
      wild: '/assets/games/slots/frost/valkyrie-frost-hero.webp',
      mid1: '/assets/games/slots/frost/valkyrie-frost-mid1.webp',
      multiplier: '/assets/games/slots/frost/valkyrie-frost-mid1.webp',
      mid2: '/assets/games/slots/frost/valkyrie-frost-mid2.webp',
      scatter: '/assets/games/slots/frost/valkyrie-frost-bonus.webp',
      bonus: '/assets/games/slots/frost/valkyrie-frost-bonus.webp',
    },
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    duelMaxMultiplier: 50,
    paytableScale: 1.68,
    wildWeight: 1.04,
    premiumLabels: ['VALKYRIE', 'FROST SPEAR', 'ICE CROWN'],
    atmosphere: { surface: 0x102236, surfaceDeep: 0x060d18, rim: 0x38bdf8, glow: 0x7dd3fc, highlight: 0xe0f2fe, accentHex: '#38bdf8' },
  }),
  'crimson-empress': createTemplate({
    id: 'crimson-empress',
    title: 'Crimson Empress',
    subtitle: 'Dragon Hold & Spin',
    mechanicFamily: 'collector',
    mechanicLabel: 'Dragon Hold & Spin',
    signatureMechanic: 'hold-and-win',
    engineStyle: 'fortune-3x3',
    mascotAsset: '/assets/games/slots/mascots/crimson-empress.webp',
    mascotWinAsset: '/assets/games/slots/mascots/crimson-empress-win.webp',
    expandedWildAsset: '/assets/games/slots/mascots/crimson-empress-wild-splash.webp',
    backdropAsset: '/assets/games/slots/backdrops/crimson-empress.webp',
    featureVignetteAsset: '/assets/games/slots/vignettes/crimson-empress-feature.webp',
    mascotName: 'Mei-Lin',
    mascotTitle: 'Crimson Dragon Empress',
    mascotDialogue: [
      'Three Crimson Dragon Orbs awaken the imperial vault!',
      'Hold & Spin flames lock every golden tribute!',
      'Collector fire sweeps the throne room clean!',
      'Fill the center palace grid for a 10× Empress sweep!',
    ],
    mascotCelebrateCallout: 'Crimson Dragon Dominion! Imperial Triumph!',
    cabinetTheme: 'phoenix-flame',
    ambientParticle: 'gold-dust',
    mechanicBadge: 'DRAGON ORBS HOLD & SPIN',
    mechanicShortBadge: 'DRAGON ORBS',
    bgmTheme: 'phoenix',
    mechanicDescription: 'Lock 3+ Crimson Dragon Orbs to trigger a 3-respin Hold & Spin grid with Collector, Doubler, Payer, Mini-to-Grand imperial orbs, and a 10× Full-Board Fortune Bonus up to 10,000×.',
    featureBuyTiers: [
      { id: 'boost', label: 'Empress Ante', subtitle: 'Elevated Dragon Orb & scatter drop frequency', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Dragon Orbs Hold & Spin', subtitle: 'Guaranteed 3 scatters & imperial respin entry', costMultiplier: 80, guaranteedScatters: 3, badge: '80× BONUS' },
      { id: 'super', label: 'Crimson Sovereign Super', subtitle: '4 scatters + guaranteed Collector/Doubler Dragon Orb', costMultiplier: 220, guaranteedScatters: 4, startMultiplier: 2, badge: '220× SUPER' },
    ],
    volatility: 'High',
    maxWin: '10,000×',
    nominalRtpPct: 96.4,
    directory: 'empress',
    prefix: 'crimson-empress',
    symbolAssets: {
      hero: '/assets/games/slots/empress/crimson-empress-hero.webp',
      wild: '/assets/games/slots/empress/crimson-empress-wild.webp',
      mid1: '/assets/games/slots/empress/crimson-empress-mid1.webp',
      multiplier: '/assets/games/slots/empress/crimson-empress-mid1.webp',
      mid2: '/assets/games/slots/empress/crimson-empress-mid2.webp',
      scatter: '/assets/games/slots/empress/crimson-empress-bonus.webp',
      bonus: '/assets/games/slots/empress/crimson-empress-bonus.webp',
    },
    reels: 5,
    rows: 3,
    freeSpinCount: 8,
    collectorValues: [0.5, 1, 2, 5, 10, 25],
    paytableScale: 2.75,
    wildWeight: 1.6,
    scatterWeight: 2.8,
    bonusWeight: 1.7,
    multWeight: 1.5,
    premiumLabels: ['EMPRESS', 'DRAGON ORB', 'LOTUS'],
    atmosphere: { surface: 0x2e0f18, surfaceDeep: 0x13050a, rim: 0xf43f5e, glow: 0xfbbf24, highlight: 0xfef08a, accentHex: '#f43f5e' },
  }),
  'neon-siren-2099': createTemplate({
    id: 'neon-siren-2099',
    title: 'Neon Siren 2099',
    subtitle: 'Cyber Overdrive Megaways',
    mechanicFamily: 'megaways',
    mechanicLabel: 'Cyber Overdrive Megaways',
    signatureMechanic: 'megaways-tracker',
    engineStyle: 'megaways-6r',
    mascotAsset: '/assets/games/slots/mascots/neon-siren-2099.webp',
    mascotWinAsset: '/assets/games/slots/mascots/neon-siren-2099-win.webp',
    expandedWildAsset: '/assets/games/slots/mascots/neon-siren-2099-wild-splash.webp',
    backdropAsset: '/assets/games/slots/backdrops/neon-siren-2099.webp',
    featureVignetteAsset: '/assets/games/slots/vignettes/neon-siren-2099-feature.webp',
    mascotName: 'Sora-99',
    mascotTitle: 'Neon Cyber Siren',
    mascotDialogue: [
      'Signal locked — welcome to Sector 2099!',
      'Every cascade overclocks the Megaways amplifier!',
      'Cyan-magenta synths surging toward 15,000×!',
      'Top tracker engaged — unleash Overdrive Ways!',
    ],
    mascotCelebrateCallout: 'Overdrive Signal Maxed! 2099 Encore!',
    cabinetTheme: 'cyber-katana',
    ambientParticle: 'neon-grid',
    mechanicBadge: 'CYBER OVERDRIVE MEGAWAYS',
    mechanicShortBadge: 'OVERDRIVE WAYS',
    bgmTheme: 'cyber',
    mechanicDescription: 'Dynamic 6×4 Cyber Overdrive Megaways paired with a 4-cell Top Tracker reel ignite escalating neon cascade multipliers up to 15,000×.',
    featureBuyTiers: [
      { id: 'boost', label: 'Signal Boost Ante', subtitle: 'Elevated scatter & top-tracker overdrive wilds', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Overdrive Free Spins', subtitle: '3 scatters starting at 3× Overdrive multiplier', costMultiplier: 80, guaranteedScatters: 3, startMultiplier: 3, badge: '80× BONUS' },
      { id: 'super', label: 'Siren 2099 Hyperdrive', subtitle: '4 scatters starting at 5× Overdrive multiplier', costMultiplier: 200, guaranteedScatters: 4, startMultiplier: 5, badge: '200× SUPER' },
    ],
    volatility: 'Very High',
    maxWin: '15,000×',
    nominalRtpPct: 96.5,
    directory: 'siren',
    prefix: 'neon-siren-2099',
    symbolAssets: {
      hero: '/assets/games/slots/siren/neon-siren-2099-hero.webp',
      wild: '/assets/games/slots/siren/neon-siren-2099-wild.webp',
      mid1: '/assets/games/slots/siren/neon-siren-2099-mid1.webp',
      multiplier: '/assets/games/slots/siren/neon-siren-2099-mid1.webp',
      mid2: '/assets/games/slots/siren/neon-siren-2099-mid2.webp',
      scatter: '/assets/games/slots/siren/neon-siren-2099-bonus.webp',
      bonus: '/assets/games/slots/siren/neon-siren-2099-bonus.webp',
    },
    reels: 6,
    rows: 4,
    minRows: 2,
    maxRows: 4,
    freeSpinCount: 12,
    paytableScale: 4.3,
    wildWeight: 1.4,
    rankWeights: [18, 18.5, 19.5, 20.5, 21.5],
    premiumWeights: [15, 17, 11.5],
    premiumLabels: ['SIREN', 'CYBER VISOR', 'SYNTH CORE'],
    atmosphere: { surface: 0x101c34, surfaceDeep: 0x060a16, rim: 0x22d3ee, glow: 0xe879f9, highlight: 0xf5d0fe, accentHex: '#22d3ee' },
  }),
  'astral-valkyrie': createTemplate({
    id: 'astral-valkyrie',
    title: 'Astral Valkyrie',
    subtitle: 'Cosmic Eclipse Frames & Starlit Roaming Wilds',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Cosmic Eclipse Frames',
    signatureMechanic: 'roaming-lanterns',
    engineStyle: 'slasher-5x4',
    mascotAsset: '/assets/games/slots/mascots/astral-valkyrie.webp',
    mascotWinAsset: '/assets/games/slots/mascots/astral-valkyrie-win.webp',
    expandedWildAsset: '/assets/games/slots/mascots/astral-valkyrie-wild-splash.webp',
    backdropAsset: '/assets/games/slots/backdrops/astral-valkyrie.webp',
    featureVignetteAsset: '/assets/games/slots/vignettes/astral-valkyrie-feature.webp',
    mascotName: 'Celestia',
    mascotTitle: 'Celestial Eclipse Valkyrie',
    mascotDialogue: [
      'Starlight aligns — Cosmic Eclipse Frames ignite!',
      'Roaming astral wilds glide across the indigo heavens!',
      'When golden eclipses converge, multipliers ascend!',
      'Command the astral vault toward a 12,500× celestial sweep!',
    ],
    mascotCelebrateCallout: 'Cosmic Eclipse Alignment! Astral Triumph!',
    cabinetTheme: 'olympus-marble',
    ambientParticle: 'gold-dust',
    mechanicBadge: 'COSMIC ECLIPSE FRAMES',
    mechanicShortBadge: 'ECLIPSE FRAMES',
    bgmTheme: 'mythic',
    mechanicDescription: 'Celestial Eclipse wilds drift across the 5×4 astral citadel between spins, charging Cosmic Eclipse Frames that fuse and empower expanding wild multipliers up to 12,500×.',
    featureBuyTiers: [
      { id: 'boost', label: 'Eclipse Ante', subtitle: 'Elevated roaming astral wild & scatter drop rate', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Eclipse Free Spins', subtitle: '3 scatters + persistent Cosmic Eclipse Frames', costMultiplier: 100, guaranteedScatters: 3, badge: '100× BONUS' },
      { id: 'super', label: 'Celestial Eclipse Super', subtitle: '4 scatters + 2 starting 2× Astral Eclipse Wilds', costMultiplier: 240, guaranteedScatters: 4, startMultiplier: 2, badge: '240× SUPER' },
    ],
    volatility: 'High',
    maxWin: '12,500×',
    nominalRtpPct: 96.4,
    directory: 'astral',
    prefix: 'astral-valkyrie',
    symbolAssets: {
      hero: '/assets/games/slots/astral/astral-valkyrie-hero.webp',
      wild: '/assets/games/slots/astral/astral-valkyrie-wild.webp',
      mid1: '/assets/games/slots/astral/astral-valkyrie-mid1.webp',
      multiplier: '/assets/games/slots/astral/astral-valkyrie-mid1.webp',
      mid2: '/assets/games/slots/astral/astral-valkyrie-mid2.webp',
      scatter: '/assets/games/slots/astral/astral-valkyrie-bonus.webp',
      bonus: '/assets/games/slots/astral/astral-valkyrie-bonus.webp',
    },
    reels: 5,
    rows: 4,
    freeSpinCount: 8,
    duelMaxMultiplier: 25,
    paytableScale: 3.45,
    wildWeight: 0.23,
    premiumLabels: ['CELESTIA', 'ASTRAL SPEAR', 'ECLIPSE CROWN'],
    atmosphere: { surface: 0x161430, surfaceDeep: 0x070616, rim: 0x818cf8, glow: 0xf59e0b, highlight: 0xfef3c7, accentHex: '#818cf8' },
  }),
  'sakura-phantom': createTemplate({
    id: 'sakura-phantom',
    title: 'Sakura Phantom',
    subtitle: 'Blood Moon xWays & Crimson Shrine Cascades',
    mechanicFamily: 'megaways',
    mechanicLabel: 'Blood Moon xWays',
    signatureMechanic: 'megaways-tracker',
    engineStyle: 'megaways-6r',
    mascotAsset: '/assets/games/slots/mascots/sakura-phantom.webp',
    mascotWinAsset: '/assets/games/slots/mascots/sakura-phantom-win.webp',
    expandedWildAsset: '/assets/games/slots/mascots/sakura-phantom-wild-splash.webp',
    backdropAsset: '/assets/games/slots/backdrops/sakura-phantom.webp',
    featureVignetteAsset: '/assets/games/slots/vignettes/sakura-phantom-feature.webp',
    mascotName: 'Kaguya',
    mascotTitle: 'Blood Moon Shrine Phantom',
    mascotDialogue: [
      'Crimson petals fall beneath the Blood Moon torii!',
      'Up to 4,096 phantom xWays awaken across the shrine!',
      'Every blossom tumble sharpens the moonlit multiplier!',
      'Step through the sakura mist toward a 15,000× surge!',
    ],
    mascotCelebrateCallout: 'Blood Moon Awakened! Phantom Blossom!',
    cabinetTheme: 'dojo-torii',
    ambientParticle: 'petals',
    mechanicBadge: 'BLOOD MOON xWAYS',
    mechanicShortBadge: 'BLOOD MOON xWAYS',
    bgmTheme: 'spirit',
    mechanicDescription: 'Dynamic 6×4 Blood Moon xWays reels (up to 4,096 ways) paired with a 4-cell Top Tracker reel ignite escalating crimson blossom cascade multipliers up to 15,000×.',
    featureBuyTiers: [
      { id: 'boost', label: 'Blood Moon Ante', subtitle: 'Elevated scatter & top-tracker phantom wilds', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Blood Moon Free Spins', subtitle: '3 scatters starting at 3× Blood Moon multiplier', costMultiplier: 80, guaranteedScatters: 3, startMultiplier: 3, badge: '80× BONUS' },
      { id: 'super', label: 'Sakura Eclipse Super', subtitle: '4 scatters starting at 5× Blood Moon multiplier', costMultiplier: 200, guaranteedScatters: 4, startMultiplier: 5, badge: '200× SUPER' },
    ],
    volatility: 'Very High',
    maxWin: '15,000×',
    nominalRtpPct: 96.5,
    directory: 'sakura',
    prefix: 'sakura-phantom',
    symbolAssets: {
      hero: '/assets/games/slots/sakura/sakura-phantom-hero.webp',
      wild: '/assets/games/slots/sakura/sakura-phantom-wild.webp',
      mid1: '/assets/games/slots/sakura/sakura-phantom-mid1.webp',
      multiplier: '/assets/games/slots/sakura/sakura-phantom-mid1.webp',
      mid2: '/assets/games/slots/sakura/sakura-phantom-mid2.webp',
      scatter: '/assets/games/slots/sakura/sakura-phantom-bonus.webp',
      bonus: '/assets/games/slots/sakura/sakura-phantom-bonus.webp',
    },
    reels: 6,
    rows: 4,
    minRows: 2,
    maxRows: 4,
    freeSpinCount: 12,
    paytableScale: 4.3,
    wildWeight: 1.4,
    rankWeights: [18, 18.5, 19.5, 20.5, 21.5],
    premiumWeights: [15, 17, 11.5],
    premiumLabels: ['KAGUYA', 'BLOOD FAN', 'SHRINE MASK'],
    atmosphere: { surface: 0x2a0f1b, surfaceDeep: 0x11050b, rim: 0xfb7185, glow: 0xe11d48, highlight: 0xffe4e6, accentHex: '#fb7185' },
  }),
  'prism-pop': createTemplate({
    id: 'prism-pop',
    title: 'Prism Pop',
    subtitle: '7×7 Cluster Pays & Jumping Multiplier Wilds',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Cluster Jumping Wilds',
    signatureMechanic: 'cluster-jumping-wilds',
    engineStyle: 'cluster-7x7',
    coverPath: '/assets/games/covers/prism-pop.webp',
    mascotAsset: '/assets/games/slots/mascots/prism-pop.webp',
    mascotWinAsset: '/assets/games/slots/mascots/prism-pop-win.webp',
    expandedWildAsset: '/assets/games/slots/mascots/prism-pop-wild-splash.webp',
    backdropAsset: '/assets/games/slots/backdrops/prism-pop.webp',
    featureVignetteAsset: '/assets/games/slots/vignettes/prism-pop-feature.webp',
    mascotName: 'Lumi',
    mascotTitle: 'Chromatic Prism Weaver',
    mascotDialogue: [
      'Watch the Rainbow Prism Wilds hop and double!',
      '5+ matching crystals shatter into cascade chains!',
      'Adjacent prisms fuse — climbing up to 256×!',
      'Super Prism Bonus locks 2 Jumping Wilds from Spin 1!',
    ],
    mascotCelebrateCallout: 'Prism Synergy Burst! Chromatic Sweep!',
    cabinetTheme: 'candy-cloud',
    ambientParticle: 'candy-sparkles',
    mechanicBadge: '7×7 JUMPING PRISM WILDS',
    mechanicShortBadge: 'JUMPING WILDS',
    bgmTheme: 'gummy',
    mechanicDescription: '7×7 orthogonal cluster pays (5+ adjacent matching symbols) with persistent Jumping Rainbow Prism Wilds that hop to adjacent cells after every win, boosting multipliers (+1× or ×2 on adjacent wild synergy up to 256×) and persisting across Free Spins up to 15,000×.',
    featureBuyTiers: [
      { id: 'boost', label: 'Prism Ante', subtitle: 'Elevated Rainbow Wild & Scatter drop frequency', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Prism Free Spins', subtitle: '3 scatters + 8 Free Spins with persistent Jumping Wilds', costMultiplier: 80, guaranteedScatters: 3, badge: '80× BONUS' },
      { id: 'super', label: 'Super Prism Synergy', subtitle: '4 scatters + 2 locked Jumping Prism Wilds from Spin 1', costMultiplier: 200, guaranteedScatters: 4, startMultiplier: 2, badge: '200× SUPER' },
    ],
    volatility: 'Very High',
    maxWin: '15,000×',
    nominalRtpPct: 96.1,
    directory: 'prism',
    prefix: 'prism-pop',
    symbolAssets: {
      hero: '/assets/games/slots/prism/prism-pop-hero.webp',
      wild: '/assets/games/slots/prism/prism-pop-wild.webp',
      scatter: '/assets/games/slots/prism/prism-pop-scatter.webp',
      bonus: '/assets/games/slots/prism/prism-pop-bonus.webp',
      mid1: '/assets/games/slots/prism/prism-pop-mid1.webp',
      mid2: '/assets/games/slots/prism/prism-pop-mid2.webp',
      multiplier: '/assets/games/slots/prism/prism-pop-mid3.webp',
    },
    reels: 7,
    rows: 7,
    freeSpinCount: 8,
    paytableScale: 10.6,
    wildWeight: 0.44,
    scatterWeight: 0.92,
    bonusWeight: 0.85,
    multWeight: 0.85,
    rankWeights: [19, 19.5, 20, 20.5, 21],
    premiumWeights: [16, 17.5, 13],
    premiumLabels: ['PRISM CROWN', 'CRYSTAL HEART', 'STAR SHARD'],
    atmosphere: { surface: 0x1a1236, surfaceDeep: 0x09061a, rim: 0x38bdf8, glow: 0xe879f9, highlight: 0xfef08a, accentHex: '#38bdf8' },
  }),
  'obsidian-shatter': createTemplate({
    id: 'obsidian-shatter',
    title: 'Obsidian Shatter',
    subtitle: '6×3 → 6×6 xBomb Row-Shatter & Nudge Mystery Stacks',
    mechanicFamily: 'megaways',
    mechanicLabel: 'xBomb Row-Shatter',
    signatureMechanic: 'xbomb-row-shatter',
    engineStyle: 'shatter-6x6',
    coverPath: '/assets/games/covers/obsidian-shatter.webp',
    mascotAsset: '/assets/games/slots/mascots/obsidian-shatter.webp',
    mascotWinAsset: '/assets/games/slots/mascots/obsidian-shatter-win.webp',
    expandedWildAsset: '/assets/games/slots/mascots/obsidian-shatter-wild-splash.webp',
    backdropAsset: '/assets/games/slots/backdrops/obsidian-shatter.webp',
    featureVignetteAsset: '/assets/games/slots/vignettes/obsidian-shatter-feature.webp',
    mascotName: 'Kael',
    mascotTitle: 'Obsidian Forge Breaker',
    mascotDialogue: [
      'Detonate the xBomb — shatter all 6 steel rows open!',
      '729 ways explode into 46,656 ways at full unlock!',
      'Golden Mystery Stacks nudge open for instant coins or +2 FS!',
      'Super Shatter starts at 6×6 with a 2× global Forge Multiplier!',
    ],
    mascotCelebrateCallout: 'Obsidian Vault Shattered! 46,656 Ways!',
    cabinetTheme: 'forge-ember',
    ambientParticle: 'embers',
    mechanicBadge: 'xBOMB 6×6 ROW-SHATTER',
    mechanicShortBadge: 'xBOMB SHATTER',
    bgmTheme: 'forge',
    mechanicDescription: 'Starts at 6×3 (729 ways) with 3 locked steel rows — every cascade win or xBomb Wild detonation shatters another row open up to 6×6 (46,656 ways) and adds +1× to the round multiplier, paired with Nudging Golden Mystery Stacks (high-pay symbols, 2×–100× Golden Coins, Collector, or +2 FS) up to 20,000×.',
    featureBuyTiers: [
      { id: 'boost', label: 'xBomb Ante', subtitle: 'Elevated xBomb Wild, Mystery Stack & Scatter drop rate', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Obsidian Free Spins', subtitle: '3 scatters + 8 Free Spins with persistent unlocked rows', costMultiplier: 85, guaranteedScatters: 3, badge: '85× BONUS' },
      { id: 'super', label: 'Super 6×6 Shatter', subtitle: '4 scatters + all 6 rows unlocked (46,656 ways) + 2× global mult', costMultiplier: 220, guaranteedScatters: 4, startMultiplier: 2, badge: '220× SUPER' },
    ],
    volatility: 'Very High',
    maxWin: '20,000×',
    nominalRtpPct: 96.2,
    directory: 'obsidian',
    prefix: 'obsidian-shatter',
    symbolAssets: {
      hero: '/assets/games/slots/obsidian/obsidian-shatter-hero.webp',
      wild: '/assets/games/slots/obsidian/obsidian-shatter-wild.webp',
      scatter: '/assets/games/slots/obsidian/obsidian-shatter-scatter.webp',
      bonus: '/assets/games/slots/obsidian/obsidian-shatter-bonus.webp',
      mid1: '/assets/games/slots/obsidian/obsidian-shatter-mid1.webp',
      mid2: '/assets/games/slots/obsidian/obsidian-shatter-mid2.webp',
      multiplier: '/assets/games/slots/obsidian/obsidian-shatter-mid3.webp',
    },
    reels: 6,
    rows: 6,
    minRows: 3,
    maxRows: 6,
    freeSpinCount: 8,
    paytableScale: 1.46,
    wildWeight: 1.05,
    scatterWeight: 2.95,
    bonusWeight: 0.42,
    multWeight: 1.1,
    rankWeights: [19, 19.5, 20.5, 21.5, 22.5],
    premiumWeights: [15.5, 17, 11.5],
    premiumLabels: ['OBSIDIAN CORE', 'MOLTEN CROWN', 'FORGE HAMMER'],
    atmosphere: { surface: 0x1c1414, surfaceDeep: 0x090607, rim: 0xf97316, glow: 0xfbbf24, highlight: 0xfef3c7, accentHex: '#f97316' },
  }),
  'jade-qipao-ways': createTemplate({
    id: 'jade-qipao-ways',
    title: 'Jade Qipao Ways',
    subtitle: '4-5-5-5-4 Gold-Plated Ways & Imperial Lantern Trail',
    mechanicFamily: 'megaways',
    mechanicLabel: 'Gold-Plated Ways 2,000',
    signatureMechanic: 'gold-plated-ways',
    engineStyle: 'ways-2000-45554',
    coverPath: '/assets/games/covers/jade-qipao-ways.webp',
    mascotAsset: '/assets/games/slots/mascots/jade-qipao-ways.webp',
    mascotWinAsset: '/assets/games/slots/mascots/jade-qipao-ways-win.webp',
    expandedWildAsset: '/assets/games/slots/mascots/jade-qipao-ways-wild-splash.webp',
    backdropAsset: '/assets/games/slots/backdrops/jade-qipao-ways.webp',
    featureVignetteAsset: '/assets/games/slots/vignettes/jade-qipao-ways-feature.webp',
    mascotName: 'Mei-Lan',
    mascotTitle: 'Imperial Jade Empress',
    mascotDialogue: [
      'Gold-Plated tiles on middle reels flip into glowing Wilds!',
      'Climb the Imperial Lantern Trail: 1× → 2× → 3× → 5×!',
      'Free Spins gild Reel 3 100% Gold up to 10× Lantern!',
      '2,000 cascading Ways await beneath the emerald pavilion!',
    ],
    mascotCelebrateCallout: 'GOLD → WILD! 10× LANTERN!',
    cabinetTheme: 'dojo-torii',
    ambientParticle: 'gold-dust',
    mechanicBadge: 'GOLD-PLATED 2,000 WAYS',
    mechanicShortBadge: 'GOLD WAYS 2000',
    bgmTheme: 'spirit',
    mechanicDescription: '4-5-5-5-4 (2,000 Ways) cascading grid where Gold-Plated symbols on middle reels 2–4 transform into glowing Wilds when they win, escalating the Imperial Lantern Multiplier Trail 1×→2×→3×→5× (2×→4×→6×→10× in Free Spins with Reel 3 100% Gold-Plated) up to 25,000×.',
    featureBuyTiers: [
      { id: 'boost', label: 'Jade Ante', subtitle: 'Elevated Gold-Plated tiles & Lantern Scatters', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Imperial Free Spins', subtitle: '3+ scatters · 10 FS with 2×→10× Lantern Trail & 100% Gold Reel 3', costMultiplier: 100, guaranteedScatters: 3, startMultiplier: 2, badge: '100× BONUS' },
      { id: 'super', label: 'Super Jade Dynasty', subtitle: '4 scatters · 2× Lantern Trail, 100% Gold Reel 3 + 2 Pre-Charged Wilds', costMultiplier: 250, guaranteedScatters: 4, startMultiplier: 2, badge: '250× SUPER' },
    ],
    volatility: 'Very High',
    maxWin: '25,000×',
    nominalRtpPct: 96.4,
    directory: 'qipao',
    prefix: 'jade-qipao-ways',
    symbolAssets: {
      hero: '/assets/games/slots/qipao/jade-qipao-ways-hero.webp',
      wild: '/assets/games/slots/qipao/jade-qipao-ways-wild.webp',
      scatter: '/assets/games/slots/qipao/jade-qipao-ways-scatter.webp',
      bonus: '/assets/games/slots/qipao/jade-qipao-ways-bonus.webp',
      mid1: '/assets/games/slots/qipao/jade-qipao-ways-mid1.webp',
      mid2: '/assets/games/slots/qipao/jade-qipao-ways-mid2.webp',
      multiplier: '/assets/games/slots/qipao/jade-qipao-ways-mid3.webp',
    },
    reels: 5,
    rows: 5,
    minRows: 4,
    maxRows: 5,
    freeSpinCount: 10,
    paytableScale: 0.48,
    wildWeight: 0.55,
    scatterWeight: 1.75,
    bonusWeight: 1.4,
    multWeight: 1.1,
    rankWeights: [15, 15.5, 16, 16.5, 17],
    premiumWeights: [15.5, 16.5, 7.5],
    premiumLabels: ['JADE EMPRESS', 'GOLD LANTERN', 'IMPERIAL FAN'],
    atmosphere: { surface: 0x0b221a, surfaceDeep: 0x040f0b, rim: 0x34d399, glow: 0xfbbf24, highlight: 0xfef3c7, accentHex: '#34d399' },
  }),
  'tome-of-life': createTemplate({
    id: 'tome-of-life',
    title: 'Tome of Life',
    subtitle: 'Chapter and relic reveal',
    mechanicFamily: 'classic',
    mechanicLabel: 'Chapter Wild Expand',
    signatureMechanic: 'book-expand',
    expandedWildAsset: '/assets/games/slots/mascots/tome-of-life-wild-splash.webp',
    mascotWinAsset: '/assets/games/slots/mascots/tome-of-life-win.webp',
    mascotName: 'Lyra',
    mascotTitle: 'Arcane Starlight Enchantress',
    mascotDialogue: [
      'Turn the gilded page — let the relic expand!',
      'Radiant Bloom or Blood Moon — choose your destiny.',
      'Ancient starlight illuminates every reel!',
      'The sacred grimoire opens in your favor!',
    ],
    mascotCelebrateCallout: 'Arcane Chapter Awakened!',
    cabinetTheme: 'arcane-tome',
    ambientParticle: 'arcane-runes',
    mechanicBadge: 'ARCANE BOOK EXPAND',
    mechanicDescription: 'Selects a consecrated Special Symbol for Free Spins that expands full-height across reels to pay scatter-style across every line.',
    featureBuyTiers: [
      { id: 'boost', label: 'Arcane Ink', subtitle: 'Boosted Tome scatter frequency', costMultiplier: 1.5, badge: '1.5× BOOST' },
      { id: 'standard', label: 'Chapter Free Spins', subtitle: '3 scatters + expanding chapter special symbol', costMultiplier: 80, guaranteedScatters: 3, badge: '80× BONUS' },
      { id: 'super', label: 'Grand Grimoire', subtitle: '4 scatters + 2× persistent arcane multiplier', costMultiplier: 200, guaranteedScatters: 4, startMultiplier: 2, badge: '200× SUPER' },
    ],
    volatility: 'High',
    maxWin: '5,000×',
    coverPath: '/assets/games/covers/tomeoflife.webp',
    nominalRtpPct: 96.5,
    directory: 'mummy',
    prefix: 'mummy-cascade',
    symbolAssets: {
      hero: '/assets/games/slots/arcane/tome-of-life-hero.webp',
      wild: '/assets/games/slots/arcane/tome-of-life-hero.webp',
      mid1: '/assets/games/slots/arcane/tome-of-life-mid1.webp',
      mid2: '/assets/games/slots/arcane/tome-of-life-mid2.webp',
      scatter: '/assets/games/slots/arcane/tome-of-life-bonus.webp',
      bonus: '/assets/games/slots/arcane/tome-of-life-bonus.webp',
      multiplier: '/assets/games/slots/arcane/tome-of-life-mid1.webp',
    },
    reels: 5,
    rows: 3,
    freeSpinCount: 8,
    paytableScale: 3.25,
    wildWeight: 2.8,
    scatterWeight: 2.9,
    premiumLabels: ['TOME', 'RELIC', 'SEAL'],
    atmosphere: { surface: 0x1d1330, surfaceDeep: 0x090615, rim: 0xc084fc, glow: 0x8b5cf6, highlight: 0xf5d0fe, accentHex: '#a855f7' },
  }),
}

export const slotTemplates = SLOT_TEMPLATES

export function getSlotTemplate(id: SlotTemplateId | string): SlotTemplate {
  return SLOT_TEMPLATES[id as SlotTemplateId] ?? SLOT_TEMPLATES['vault-rush']
}

export function symbolById(templateId: SlotTemplateId, symbolId: string): SlotSymbolDefinition | undefined {
  return getSlotTemplate(templateId).symbols.find((symbol) => symbol.id === symbolId)
}

export interface SlotRollReceipt {
  fairness: FairnessReceipt
  templateId: SlotTemplateId
  symbols: string[][]
  reelHeights: number[]
  topTrackerRow?: string[]
  syncedReels?: number[]
  roamingWilds?: Array<{ col: number; row: number; multiplier: number }>
  lanternMerged?: { col: number; row: number; m1: number; m2: number; merged: number }
  goldPlatedCells?: Array<[number, number]>
}
