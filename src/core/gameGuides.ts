import { GAME_CATALOG, catalogBySlug, getGame, type CatalogEntry } from './catalog'
import type { EngineFamily, GameCategory, GameSlug } from './types'
import {
  SLOT_TEMPLATES,
  type SlotSymbolDefinition,
  type SlotTemplate,
  type SlotTemplateId,
} from '../engines/slot/slotTemplates'

export type GuideVolatilityLevel = 1 | 2 | 3 | 4 | 5
export type GuideVolatilityLabel = 'Low' | 'Medium' | 'Med-High' | 'High' | 'Extreme'

export interface GameGuidePillar {
  title: string
  tag: string
  description: string
  visualUrl: string
  fallbackVisualUrl?: string
  chips?: string[]
  isMascotPortrait?: boolean
  maxWinHighlight?: string
  mascotName?: string
  mascotTitle?: string
}

export interface GameGuidePaytableTier {
  label: string
  multiplier: number
  display?: string
}

export interface GameGuidePaytableRow {
  id: string
  label: string
  badge?: string
  iconUrl?: string
  accentHex?: string
  kind?: 'symbol' | 'special' | 'tier'
  tiers: readonly GameGuidePaytableTier[]
  note?: string
}

export interface GameGuideControl {
  keys: string
  action: string
}

export interface GameGuideSpec {
  slug: string
  title: string
  subtitle: string
  studioSubtitle: string
  category: GameCategory
  engine: EngineFamily
  rtpPct: number
  houseEdgePct: number
  volatilityLevel: GuideVolatilityLevel
  volatilityLabel: GuideVolatilityLabel
  accentHex: string
  secondaryHex: string
  backdropUrl: string
  coverUrl: string
  maxWin: string
  epicBonusStamp?: string
  pillars: [GameGuidePillar, GameGuidePillar, GameGuidePillar]
  controls: readonly GameGuideControl[]
  paytableRows: readonly GameGuidePaytableRow[]
  paytableMode: 'slot-grid' | 'scatter-pay' | 'payout-tiers'
  probabilitySummary: string
}

const FLAGSHIP_VIGNETTE_SLUGS = new Set<string>([
  'celestial-princess',
  'moonlight-trinity',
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
  'tome-of-life',
  'tomeoflife',
])

const TEMPLATE_BY_CATALOG_SLUG: Record<string, SlotTemplateId> = {
  tomeoflife: 'tome-of-life',
  'tome-of-life': 'tome-of-life',
  'vault-rush': 'vault-rush',
  'river-catcher': 'river-catcher',
  'dust-rail': 'dust-rail',
  'storm-banner': 'storm-banner',
  'bassline-bonus': 'bassline-bonus',
  'scarab-spin': 'scarab-spin',
  bars: 'bars',
  'blue-samurai': 'blue-samurai',
  'wanted-revelation': 'wanted-revelation',
  'gates-ascent': 'gates-ascent',
  'bass-bayou': 'bass-bayou',
  'mummy-cascade': 'mummy-cascade',
  'phoenix-megaways': 'phoenix-megaways',
  'mansion-megaways': 'mansion-megaways',
  'ghostblade-strike': 'ghostblade-strike',
  'iron-fist': 'iron-fist',
  'coop-cluck': 'coop-cluck',
  'miko-spirit': 'miko-spirit',
  'forge-anvil': 'forge-anvil',
  'gummy-drops': 'gummy-drops',
  'dragons-fortune': 'dragons-fortune',
  'zeus-vs-hades': 'zeus-vs-hades',
  'cyber-kitsune': 'cyber-kitsune',
  'valkyrie-frost': 'valkyrie-frost',
  'crimson-empress': 'crimson-empress',
  'neon-siren-2099': 'neon-siren-2099',
  'astral-valkyrie': 'astral-valkyrie' as SlotTemplateId,
  'sakura-phantom': 'sakura-phantom' as SlotTemplateId,
  'prism-pop': 'prism-pop',
  'obsidian-shatter': 'obsidian-shatter',
  'jade-qipao-ways': 'jade-qipao-ways',
}

function colorNumToHex(num: number): string {
  return `#${Math.max(0, Math.min(0xffffff, Math.floor(num))).toString(16).padStart(6, '0')}`
}

function mapVolatility(raw?: string): { level: GuideVolatilityLevel; label: GuideVolatilityLabel } {
  switch (raw) {
    case 'Low':
      return { level: 1, label: 'Low' }
    case 'Medium':
      return { level: 2, label: 'Medium' }
    case 'Med-High':
      return { level: 3, label: 'Med-High' }
    case 'High':
      return { level: 4, label: 'High' }
    case 'Very High':
    case 'Extreme':
      return { level: 5, label: 'Extreme' }
    default:
      return { level: 3, label: 'Med-High' }
  }
}

interface SlotOverlaySpec {
  studioSubtitle?: string
  epicBonusStamp: string
  pillar1Title: string
  pillar1Chips: string[]
  pillar2Title: string
  pillar2Tag: string
  pillar2Description: string
  pillar2Chips: string[]
  pillar3Description: string
}

const SLOT_GUIDE_OVERLAYS: Record<SlotTemplateId, SlotOverlaySpec> = {
  'vault-rush': {
    epicBonusStamp: 'VAULT DOOR PICK · 5,000×',
    pillar1Title: 'Hold & Win Vault Lock',
    pillar1Chips: ['3 RESPINS', '50× COIN', '10× BOARD'],
    pillar2Title: 'Collector & Doubler Heist',
    pillar2Tag: 'EXPANDING WILD & BONUS',
    pillar2Description: 'Crack 1 of 3 armored Vault Doors before Respin 1 to pre-lock a Collector, ×2 Doubler, or 50× Gold Bullion coin.',
    pillar2Chips: ['COLLECTOR', '×2 DOUBLER', '75× BUY'],
    pillar3Description: 'Join Nyx the Obsidian Phantom Thief to fill all center 3×3 positions for a 10× Full-Board Fortune sweep up to 5,000×.',
  },
  'river-catcher': {
    epicBonusStamp: '12-STEP GOLDEN NET',
    pillar1Title: 'Fisherman Catch Collector',
    pillar1Chips: ['1×–50× FISH', 'SWEEP WILD', 'GATOR RESCUE'],
    pillar2Title: '12-Step River Trail',
    pillar2Tag: 'PROGRESSIVE RETRIGGERS',
    pillar2Description: 'Every landed Fisherman climbs the 12-step river trail, retriggering +10 Free Spins at 2×, 3×, and 10× multiplier tiers.',
    pillar2Chips: ['×2', '×3', '×10', '+10 SPINS'],
    pillar3Description: 'Marina casts her golden lure across tranquil rapids, hooking trophy catch sweeps all the way up to 4,000×.',
  },
  'dust-rail': {
    epicBonusStamp: 'xNUDGE EXPRESS · 25×',
    pillar1Title: 'xNudge Express Wilds',
    pillar1Chips: ['+1× NUDGE', 'FULL REEL', '25× MAX'],
    pillar2Title: 'Heist Train Car Bonus',
    pillar2Tag: 'STICKY EXPRESS SPINS',
    pillar2Description: 'Pick your Heist Car before Free Spins for Engine Wilds, a +2× Gold Car floor, or Armored Safe sticky upgrades.',
    pillar2Chips: ['ENGINE', 'GOLD +2×', 'STICKY'],
    pillar3Description: 'Ride shotgun with Vesper the Steampunk Rail Engineer as nudging brass wild reels steam toward a 5,000× runaway score.',
  },
  'storm-banner': {
    epicBonusStamp: 'THUNDER REEL SYNC',
    pillar1Title: 'Synced Lightning Columns',
    pillar1Chips: ['2-REEL SYNC', '3-REEL SYNC', '25× WILD'],
    pillar2Title: 'Storm Column Lock',
    pillar2Tag: 'VALKYRIE FREE SPINS',
    pillar2Description: 'Choose which adjacent columns stay locked in synchronized lightning unison throughout the entire Tempest Free Spins chapter.',
    pillar2Chips: ['REELS 1–2', 'REELS 2–3', 'REELS 3–4'],
    pillar3Description: 'Freya the Tempest Valkyrie commands twin synchronized bolts and charged expanding wilds up to 6,000×.',
  },
  'bassline-bonus': {
    epicBonusStamp: 'STAGE OVERDRIVE 5×',
    pillar1Title: '4-Stage Synth Amp Meter',
    pillar1Chips: ['WILDS', 'UPGRADE', 'MEGA 3×3', '5× AMP'],
    pillar2Title: 'Encore Cascade Surge',
    pillar2Tag: 'NEON EQUALIZER BONUS',
    pillar2Description: 'Consecutive beat tumbles charge Cyber-Idol DJ Nova’s equalizer to unleash Random Wilds, Symbol Upgrades, and 5× Stage Overdrive.',
    pillar2Chips: ['CASCADE', '×2→×8', 'ENCORE'],
    pillar3Description: 'Drop the neon bass with DJ Nova as supercharged 5×4 synth cascades crescendo toward a 5,000× headline payout.',
  },
  'scarab-spin': {
    epicBonusStamp: 'PHARAOH EXPANDING BOOK',
    pillar1Title: 'Sacred Book Expansion',
    pillar1Chips: ['FULL REEL', 'ANY LINE', '10 SPINS'],
    pillar2Title: 'Consecrated Relic Chamber',
    pillar2Tag: 'NON-ADJACENT SCATTER PAY',
    pillar2Description: 'Land 3+ Scarab Books to consecrate one relic that expands full-reel vertically and pays across all lines even when non-adjacent.',
    pillar2Chips: ['3+ BOOKS', 'RETRIGGER', '×2 SUPER'],
    pillar3Description: 'Neferu the Golden Nile Empress unseals ancient sandstone vaults packed with expanding royal symbols up to 5,000×.',
  },
  bars: {
    epicBonusStamp: '500× NEON WHEEL',
    pillar1Title: 'Classic Chrome Paylines',
    pillar1Chips: ['LOW VOL', 'TRIPLE BAR', '2×–25×'],
    pillar2Title: 'Vegas Neon Multiplier Wheel',
    pillar2Tag: 'INTERACTIVE BONUS WHEEL',
    pillar2Description: 'Bonus triggers launch an interactive neon chrome wheel spinning 2× to 500× boosts straight onto your winning bar lines.',
    pillar2Chips: ['×2', '×10', '×25', '500× GRAND'],
    pillar3Description: 'Step into Celeste’s velvet spotlight for smooth, steady classic cabinet hit rhythm and crisp chrome payouts up to 1,000×.',
  },
  'blue-samurai': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'SHOGUN CROSS SLASH',
    pillar1Title: 'Katana xSplit Wilds',
    pillar1Chips: ['×2 SPLIT', '×4 CROSS', '25× WILD'],
    pillar2Title: 'Cyber Bushido Free Spins',
    pillar2Tag: 'DIAGONAL SLASH OVERDRIVE',
    pillar2Description: 'Katana wilds carve horizontal and diagonal steel strikes across the 5×4 dojo grid, splitting overlapping cells into 4× multipliers.',
    pillar2Chips: ['STICKY', '×4 CELL', '10 SPINS'],
    pillar3Description: 'Kenshin the Azure Cyber Shogun delivers razor-sharp expanding katana columns and bushido precision up to 8,000×.',
  },
  'wanted-revelation': {
    epicBonusStamp: '100× VS DUEL',
    pillar1Title: 'Full-Reel VS Shootouts',
    pillar1Chips: ['×2', '×10', '×50', '×100'],
    pillar2Title: '3-Mode Outlaw Bonus',
    pillar2Tag: 'CHOOSE YOUR SHOWDOWN',
    pillar2Description: 'Trigger Great Train Robbery, Duel at Dawn (up to 100× VS wilds), or the 2-phase Dead Man’s Hand Collect → Showdown.',
    pillar2Chips: ['TRAIN ROBBERY', 'DAWN DUEL', 'DEAD MAN'],
    pillar3Description: 'Scarlett the Crimson Outlaw stacks additive full-column VS duel multipliers across all 5×5 frontier reels up to 12,500×.',
  },
  'gates-ascent': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: '500× ZEUS ORBS',
    pillar1Title: 'Dynamic 6-Reel Tumbles',
    pillar1Chips: ['2–7 ROWS', '117,649 WAYS', 'TUMBLE'],
    pillar2Title: 'Olympus Summit Orbs',
    pillar2Tag: 'PERSISTENT GLOBAL MULT',
    pillar2Description: 'Winged lightning orbs from 2× up to 500× strike during tumbles and fuse permanently into the Summit Multiplier meter in Free Spins.',
    pillar2Chips: ['×2', '×25', '×100', '×500'],
    pillar3Description: 'Ascend with Aurelia the Olympus Valkyrie Goddess as thunderous global multipliers amplify every cascade up to 10,000×.',
  },
  'bass-bayou': {
    epicBonusStamp: 'BAYOU GATOR HOOK',
    pillar1Title: 'Bayou Money Collector',
    pillar1Chips: ['1×–50×', 'SWEEP WILD', 'GATOR HOOK'],
    pillar2Title: '12-Step Lantern Trail',
    pillar2Tag: 'DYNAMITE & HOOK RESCUES',
    pillar2Description: 'When 2+ trophy bass land without a Collector, the Bayou Gator Hook can pull Reel 5 into a Fisherman Wild + Dynamite Splash.',
    pillar2Chips: ['×2', '×3', '×10', 'RESCUE'],
    pillar3Description: 'Follow Savannah’s firefly lantern through twilight marshes to haul stacked bayou trophy multipliers up to 4,500×.',
  },
  'mummy-cascade': {
    epicBonusStamp: 'SARCOPHAGUS RESCUE',
    pillar1Title: 'Sandstone Tumble Chains',
    pillar1Chips: ['CASCADE', 'RISING ×', 'SCARAB'],
    pillar2Title: 'Pharaoh Sandstorm Rescue',
    pillar2Tag: 'DEAD-SPIN SAVIOR',
    pillar2Description: 'On silent Free Spins, a swirling desert Sandstorm can sweep 4–6 tomb tiles into a guaranteed high-pay Scarab cascade cluster.',
    pillar2Chips: ['6+ RELICS', 'RESCUE', '10 SPINS'],
    pillar3Description: 'Ankhara the Sun-Tomb Desert Princess awakens cascading golden relics and relentless pyramid multipliers up to 7,500×.',
  },
  'phoenix-megaways': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: '15,000× REBIRTH WAYS',
    pillar1Title: '117,649 Ways + Top Tracker',
    pillar1Chips: ['2–7 ROWS', 'TOP TRACKER', 'CASCADE'],
    pillar2Title: 'Uncapped Solar Multiplier',
    pillar2Tag: 'RISING REBIRTH LADDER',
    pillar2Description: 'Every cascade rebirth permanently increments the global Free Spins multiplier (+1×, +2×, +3×…) with zero upper cap.',
    pillar2Chips: ['+1× TUMBLE', 'UNCAPPED', 'RETRIGGER'],
    pillar3Description: 'Ignis the Blazing Phoenix Empress ignites full-screen Megaways chains and immortal flame wins up to 15,000×.',
  },
  'mansion-megaways': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'MYSTERY DOORS · 12,000×',
    pillar1Title: 'Gothic Megaways Engine',
    pillar1Chips: ['2–7 ROWS', '117,649 WAYS', 'TRACKER'],
    pillar2Title: 'Mystery Mahogany Doors',
    pillar2Tag: 'SYNCHRONIZED REVEALS',
    pillar2Description: '3–6 ornate Mystery Mahogany Doors materialize across the estate and swing open simultaneously into one matching high-pay symbol or Wild.',
    pillar2Chips: ['3–6 DOORS', 'SYNC FLIP', 'FREE SPINS'],
    pillar3Description: 'Countess Carmilla presides over candlelit Megaways reels where synchronized mystery flips surge up to 12,000×.',
  },
  'ghostblade-strike': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'PHANTOM TWIN CLONE',
    pillar1Title: 'Spectral Blade xSplit',
    pillar1Chips: ['×2 SPLIT', '×4 SPLIT', '25× WILD'],
    pillar2Title: 'Phantom Twin Column Clone',
    pillar2Tag: 'SHADOW RONIN BONUS',
    pillar2Description: 'Spectral katana strikes slice adjacent cells into 2×–4× multipliers and clone top premium symbols across twin shadow columns.',
    pillar2Chips: ['TWIN CLONE', 'STICKY', '10 SPINS'],
    pillar3Description: 'Kuroha the Cyber Kunoichi flashes across neon rooftops with twin shadow splits paying up to 8,500×.',
  },
  'iron-fist': {
    epicBonusStamp: 'KO UPPERCUT · 250×',
    pillar1Title: 'Heavyweight VS Arena',
    pillar1Chips: ['×5', '×25', '×50', '×250 KO'],
    pillar2Title: 'R1 → R2 → R3 KO Combo',
    pillar2Tag: 'CHAMPIONSHIP TITLE BOUT',
    pillar2Description: 'Chain consecutive round wins through R1, R2, and R3 to unleash a Heavyweight Uppercut KO Wild carrying up to 250×.',
    pillar2Chips: ['R1→R3', 'UPPERCUT', 'TITLE BOUT'],
    pillar3Description: 'Valkyra the Crimson Arena Champion dominates expanding steel-ring reels with knockout combos up to 10,000×.',
  },
  'coop-cluck': {
    epicBonusStamp: '128× GOLDEN NEST',
    pillar1Title: 'Doubling Egg Spots',
    pillar1Chips: ['×2', '×4', '×16', '×128'],
    pillar2Title: 'Sticky Golden Nest Bonus',
    pillar2Tag: '10× FULL-BOARD FORTUNE',
    pillar2Description: 'Winning clusters gild nest cells up to 128× and keep them sticky all bonus — gild the entire center nest for a 10× Full-Board boost.',
    pillar2Chips: ['STICKY SPOTS', '10× BOARD', 'CASCADE'],
    pillar3Description: 'Sunny the Golden Harvest Farmhand turns rapid barnyard egg cascades into stacked 128× spot payouts up to 5,000×.',
  },
  'miko-spirit': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'LANTERN MERGE MULT',
    pillar1Title: 'Roaming Spirit Lanterns',
    pillar1Chips: ['ROAMING', 'STICKY WILD', '25× MAX'],
    pillar2Title: 'Multiplicative Lantern Fusion',
    pillar2Tag: 'M1 × M2 SHRINE BLESSING',
    pillar2Description: 'Drifting lantern wilds glide across the 5×4 shrine between spins and fuse multiplicatively (m1 × m2) whenever two lanterns collide.',
    pillar2Chips: ['M1 × M2', 'DRIFTING', '10 SPINS'],
    pillar3Description: 'Miko the Shrine Spirit Priestess guides drifting crimson lantern fusions toward radiant shrine wins up to 7,500×.',
  },
  'forge-anvil': {
    epicBonusStamp: 'MOLTEN ANVIL UPGRADE',
    pillar1Title: '4-Stage Furnace Meter',
    pillar1Chips: ['WILDS', 'UPGRADE', 'MEGA 3×3', '5×'],
    pillar2Title: 'Molten Gold Symbol Forge',
    pillar2Tag: 'SUPERHEATED FREE SPINS',
    pillar2Description: 'Hammer strikes at high furnace charge forge low 10/J/Q royals into Molten Gold premiums across all remaining tumble drops.',
    pillar2Chips: ['GOLD FORGE', 'CASCADE', '10 SPINS'],
    pillar3Description: 'Ember the Masterwork Forge Smith hammers blazing anvil cascades and molten symbol upgrades up to 8,000×.',
  },
  'gummy-drops': {
    epicBonusStamp: '100× SUGAR BOMBS',
    pillar1Title: '6×5 Candy Multiplier Spots',
    pillar1Chips: ['×2', '×8', '×32', '×128'],
    pillar2Title: 'Sugar Bomb Detonator',
    pillar2Tag: 'STICKY CANDY CLUSTERS',
    pillar2Description: 'Multi-colored Sugar Bombs from 2× to 100× land on cluster tumbles and detonate to multiply the entire spin cascade total.',
    pillar2Chips: ['2×–100×', 'DETONATE', 'STICKY'],
    pillar3Description: 'Mochi the Sweet Candy Fairy showers frosted 128× spots and booming Sugar Bombs across 6×5 reels up to 10,000×.',
  },
  'dragons-fortune': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'HOLD & RESPIN · 12,000×',
    pillar1Title: 'Imperial Dragon Hold & Respin',
    pillar1Chips: ['3 RESPINS', 'DRAGON PEARLS', '12,000×'],
    pillar2Title: 'Collector, Doubler & Grand Pearls',
    pillar2Tag: 'LOCKED PEARL BONUS GRID',
    pillar2Description: 'Lock 3+ Golden Dragon Pearls to trigger 3 Respins where Collector, ×2 Doubler, Payer, and Mini-to-Grand Pearls reset the counter on every drop.',
    pillar2Chips: ['COLLECTOR', '×2 DOUBLER', 'GRAND PEARL'],
    pillar3Description: 'Ride alongside Ryuko the Imperial Dragon Empress as blazing pearl grids ignite Full-Board Fortune sweeps up to 12,000×.',
  },
  'zeus-vs-hades': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'DUAL REALM · 15,000×',
    pillar1Title: 'Olympus vs Hades Realm Toggle',
    pillar1Chips: ['OLYMPUS', 'HADES', '100× VS'],
    pillar2Title: 'Expanding Gods of War Duels',
    pillar2Tag: 'STICKY INFERNO WILDS',
    pillar2Description: 'Switch realms anytime — Olympus delivers frequent thunder duels while Hades unleashes extreme volcanic sticky wilds up to 100× across Free Spins.',
    pillar2Chips: ['×2–×100 VS', 'STICKY FS', '100× BUY'],
    pillar3Description: 'Command Zeus and Hades across 5×5 mythic reels as full-column expanding wild clashes surge up to 15,000×.',
  },
  'cyber-kitsune': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: '9-TAIL SLASH · 10,000×',
    pillar1Title: 'Nine-Tail Plasma xSplit',
    pillar1Chips: ['×2 SPLIT', '×4 CROSS', '9-TAIL'],
    pillar2Title: 'Neo-Tokyo Overdrive Bonus',
    pillar2Tag: 'CYBER SHRINE FREE SPINS',
    pillar2Description: 'Expanding Kitsune wild columns carve diagonal and horizontal plasma slashes across the 5×4 shrine, stacking 2×–4× cell splits and rising nine-tail multipliers.',
    pillar2Chips: ['9-TAIL ×', '×4 CELL', '10 SPINS'],
    pillar3Description: 'Join Akari the Nine-Tail Cyber Shrine Spirit as electric crimson blade arcs surge across Neo-Tokyo reels up to 10,000×.',
  },
  'valkyrie-frost': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'FROST VAULT · 12,500×',
    pillar1Title: 'Glacial Walking Wilds',
    pillar1Chips: ['WALKING WILD', 'FUSE ×', '5×4 CITADEL'],
    pillar2Title: 'Frozen Vault Multiplier Forge',
    pillar2Tag: 'COLLISION MULTIPLIER FUSION',
    pillar2Description: 'Frost Valkyrie wilds glide across frozen columns between spins and fuse multiplicatively when two banners meet, charging crystalline Free Spins vaults.',
    pillar2Chips: ['M1 × M2', 'GLACIAL', '10 SPINS'],
    pillar3Description: 'Stand beside Sigrid of the Frost Throne as walking glacial wilds and vaulted multiplier fusions climb toward a 12,500× peak.',
  },
  'crimson-empress': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'DRAGON ORBS · 10,000×',
    pillar1Title: 'Dragon Orbs Hold & Spin',
    pillar1Chips: ['3 RESPINS', 'DRAGON ORBS', '10× BOARD'],
    pillar2Title: 'Collector, Doubler & Imperial Orbs',
    pillar2Tag: 'LOCKED VAULT RESPIN GRID',
    pillar2Description: 'Lock 3+ Crimson Dragon Orbs to trigger 3 Respins where Collector, ×2 Doubler, Payer, and Mini-to-Grand imperial orbs reset the counter on every drop.',
    pillar2Chips: ['COLLECTOR', '×2 DOUBLER', '80× BUY'],
    pillar3Description: 'Command the imperial vault alongside Mei-Lin the Crimson Dragon Empress as blazing orbs ignite 10× Full-Board sweeps up to 10,000×.',
  },
  'neon-siren-2099': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'OVERDRIVE WAYS · 15,000×',
    pillar1Title: 'Cyber Overdrive Megaways',
    pillar1Chips: ['6×4 REELS', 'TOP TRACKER', 'CASCADE'],
    pillar2Title: 'Uncapped 2099 Overdrive Multiplier',
    pillar2Tag: 'ESCALATING SIGNAL CHAIN',
    pillar2Description: 'Consecutive cyber cascades amplify the live Overdrive multiplier with zero upper cap — starting at 3× in Standard Free Spins or 5× in Hyperdrive Super Spins.',
    pillar2Chips: ['3× / 5× START', 'TOP TRACKER', '12 SPINS'],
    pillar3Description: 'Plug into Sector 2099 with Sora-99 the Neon Cyber Siren as overdrive Megaways cascades surge up to 15,000×.',
  },
  'astral-valkyrie': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'ECLIPSE FRAMES · 12,500×',
    pillar1Title: 'Cosmic Eclipse Frames',
    pillar1Chips: ['5×4 REELS', 'STICKY FRAMES', '12,500×'],
    pillar2Title: 'Eclipse Resonance Multiplier Wilds',
    pillar2Tag: 'CELESTIAL FREE SPINS',
    pillar2Description: 'Landed Starlight Wilds etch glowing Eclipse Frames across the 5×4 cosmos that charge additively and burst into stacked multiplier wild reels during Free Spins.',
    pillar2Chips: ['FRAME ×', 'SOLAR BURST', '10 SPINS'],
    pillar3Description: 'Ascend through the eclipse rift with Astraea the Astral Valkyrie as charged starlight frames converge toward a 12,500× celestial sweep.',
  },
  'sakura-phantom': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'BLOOD MOON xWAYS · 15,000×',
    pillar1Title: 'Blood Moon xWays Expansion',
    pillar1Chips: ['6×4 REELS', 'xWAYS SPLIT', '15,000×'],
    pillar2Title: 'Crimson Petal Slash Multipliers',
    pillar2Tag: 'PHANTOM SHRINE FREE SPINS',
    pillar2Description: 'Blood Moon xWays symbols fracture reels into stacked ways-to-win columns while phantom katana slashes apply rising multipliers across consecutive Free Spins.',
    pillar2Chips: ['xWAYS 2–4×', 'SLASH MULT', '12 SPINS'],
    pillar3Description: 'Step beneath the scarlet moon with Kurenai the Sakura Phantom as xWays petal cascades carve paths up to 15,000×.',
  },
  'prism-pop': {
    studioSubtitle: 'GAMPO SLOT STUDIO',
    epicBonusStamp: 'JUMPING WILDS · 15,000×',
    pillar1Title: '7×7 Cluster Jumping Wilds',
    pillar1Chips: ['7×7 CLUSTER', 'HOPPING WILD', 'UP TO 256×'],
    pillar2Title: 'Adjacent Prism Synergy Multipliers',
    pillar2Tag: 'CHROMATIC FREE SPINS',
    pillar2Description: 'Persistent Rainbow Prism Wilds hop to adjacent cells after every winning cluster, doubling multipliers up to 256× when two prisms fuse side by side.',
    pillar2Chips: ['8 FREE SPINS', '×2 SYNERGY', '200× SUPER'],
    pillar3Description: 'Weave chromatic crystal cascades with Lumi as persistent Jumping Prism Wilds ignite exponential cluster chains up to 15,000×.',
  },
  'obsidian-shatter': {
    studioSubtitle: 'GAMPO SLOT STUDIO',
    epicBonusStamp: 'xBOMB 6×6 · 20,000×',
    pillar1Title: 'xBomb 6×3 → 6×6 Row-Shatter',
    pillar1Chips: ['729→46,656 WAYS', 'xBOMB WILD', '+1× MULT'],
    pillar2Title: 'Nudging Golden Mystery Stacks',
    pillar2Tag: 'FORGE BREAKER FREE SPINS',
    pillar2Description: 'Each win or xBomb Wild detonation cracks open locked obsidian steel rows while Nudging Mystery Stacks reveal premiums, 2×–100× Golden Coins, Collectors, or +2 Spins.',
    pillar2Chips: ['LOCKED ROWS', '100× COINS', '220× SUPER'],
    pillar3Description: 'Shatter all six steel rows with Kael the Obsidian Forge Breaker to unleash full 46,656-way molten cascades up to 20,000×.',
  },
  'jade-qipao-ways': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'GOLD WAYS · 25,000×',
    pillar1Title: '4-5-5-5-4 Gold-Plated 2,000 Ways',
    pillar1Chips: ['2,000 WAYS', 'GOLD → WILD', 'CASCADE'],
    pillar2Title: 'Imperial Lantern Trail (Up to 10×)',
    pillar2Tag: '100% GOLD REEL 3 FREE SPINS',
    pillar2Description: 'Gold-Plated tiles on middle reels 2–4 transform into glowing Wilds when they win, driving cascades up the 1×→2×→3×→5× (2×→4×→6×→10× in Free Spins with 100% Gold Reel 3) Imperial Lantern Trail.',
    pillar2Chips: ['2×→10× TRAIL', '100% GOLD R3', '250× SUPER'],
    pillar3Description: 'Step beneath the emerald pavilion with Mei-Lan the Imperial Jade Empress as golden wild chains cascade up to 25,000×.',
  },
  'tome-of-life': {
    studioSubtitle: 'GAMPO ANIME STUDIOS',
    epicBonusStamp: 'ARCANE DUAL CHAPTER',
    pillar1Title: 'Sacred Expanding Chapter',
    pillar1Chips: ['EXPAND REEL', 'ANY LINE', 'GRIMOIRE'],
    pillar2Title: 'Radiant Bloom vs Blood Moon',
    pillar2Tag: 'DUAL CHAPTER CHOICE',
    pillar2Description: 'Pick Radiant Bloom for lower expansion thresholds and steady hits, or Blood Moon for a lethal 3× Arcane Multiplier on every Free Spin win.',
    pillar2Chips: ['RADIANT', 'BLOOD 3×', 'RETRIGGER'],
    pillar3Description: 'Lyra the Arcane Starlight Enchantress turns gilded pages of the Tome of Life for full-screen chapter sweeps up to 5,000×.',
  },
}

function buildSlotPaytableRows(template: SlotTemplate): GameGuidePaytableRow[] {
  const orderedKinds: Record<SlotSymbolDefinition['kind'], number> = {
    wild: 0,
    scatter: 1,
    bonus: 2,
    multiplier: 3,
    regular: 4,
  }
  const sorted = [...template.symbols].sort((a, b) => {
    const ka = orderedKinds[a.kind]
    const kb = orderedKinds[b.kind]
    if (ka !== kb) return ka - kb
    const maxA = Math.max(...Object.values(a.payouts))
    const maxB = Math.max(...Object.values(b.payouts))
    return maxB - maxA
  })

  const maxCount = template.reels >= 6 ? 6 : 5

  return sorted.map((sym) => {
    const counts = maxCount >= 6 ? [3, 4, 5, 6] : [3, 4, 5]
    const tiers: GameGuidePaytableTier[] = counts
      .filter((c) => Number.isFinite(sym.payouts[c]))
      .map((c) => ({
        label: `${c}×`,
        multiplier: sym.payouts[c],
      }))

    const note =
      sym.kind === 'wild'
        ? 'Substitutes for all regular symbols'
        : sym.kind === 'scatter'
          ? `3+ triggers ${template.freeSpinCount} Free Spins`
          : sym.kind === 'bonus'
            ? `Activates ${template.uniqueTwistBadge}`
            : sym.kind === 'multiplier'
              ? 'Boosts active win chains'
              : undefined

    return {
      id: sym.id,
      label: sym.label,
      badge: sym.badgeText,
      iconUrl: sym.asset,
      accentHex: sym.glowHex ?? colorNumToHex(sym.color),
      kind: sym.kind === 'regular' ? 'symbol' : 'special',
      tiers,
      note,
    }
  })
}

function buildTemplateSlotGuide(entry: CatalogEntry, templateId: SlotTemplateId): GameGuideSpec {
  const template = SLOT_TEMPLATES[templateId]
  const overlay = SLOT_GUIDE_OVERLAYS[templateId]
  const vol = mapVolatility(template.volatility)
  const heroSym =
    template.symbols.find((s) => s.id.endsWith('-hero')) ??
    template.symbols.find((s) => s.kind === 'regular')
  const bonusSym =
    template.symbols.find((s) => s.kind === 'bonus') ??
    template.symbols.find((s) => s.kind === 'scatter') ??
    heroSym
  const fallbackPillar1 = heroSym?.asset ?? entry.cover
  const pillar1Visual = FLAGSHIP_VIGNETTE_SLUGS.has(templateId) || FLAGSHIP_VIGNETTE_SLUGS.has(entry.slug)
    ? `/assets/games/slots/vignettes/${templateId}-feature.webp`
    : fallbackPillar1
  const pillar2Visual = template.expandedWildAsset ?? bonusSym?.asset ?? entry.cover
  const mascotUrl = `/assets/games/slots/mascots/${templateId}.webp`

  return {
    slug: entry.slug,
    title: entry.title,
    subtitle: template.subtitle,
    studioSubtitle: overlay.studioSubtitle ?? 'GAMPO SLOT STUDIO',
    category: entry.category,
    engine: entry.engine,
    rtpPct: entry.rtpPct,
    houseEdgePct: entry.houseEdgePct,
    volatilityLevel: vol.level,
    volatilityLabel: vol.label,
    accentHex: template.atmosphere.accentHex || entry.accent,
    secondaryHex: colorNumToHex(template.atmosphere.glow),
    backdropUrl: `/assets/games/slots/backdrops/${templateId}.webp`,
    coverUrl: entry.cover,
    maxWin: template.maxWin,
    epicBonusStamp: overlay.epicBonusStamp,
    pillars: [
      {
        title: overlay.pillar1Title,
        tag: template.mechanicBadge,
        description: template.mechanicDescription,
        visualUrl: pillar1Visual,
        fallbackVisualUrl: fallbackPillar1,
        chips: overlay.pillar1Chips,
      },
      {
        title: overlay.pillar2Title,
        tag: overlay.pillar2Tag,
        description: overlay.pillar2Description,
        visualUrl: pillar2Visual,
        fallbackVisualUrl: bonusSym?.asset ?? entry.cover,
        chips: overlay.pillar2Chips,
      },
      {
        title: template.mascotName ? `${template.mascotName} · ${template.mascotTitle ?? 'Heroine'}` : `${entry.title} Max Win`,
        tag: `MAX WIN · ${template.maxWin}`,
        description: overlay.pillar3Description,
        visualUrl: mascotUrl,
        fallbackVisualUrl: entry.cover,
        isMascotPortrait: true,
        maxWinHighlight: template.maxWin,
        mascotName: template.mascotName,
        mascotTitle: template.mascotTitle,
        chips: [`${template.reels}×${template.rows} GRID`, `${template.freeSpinCount} FREE SPINS`],
      },
    ],
    controls: [
      { keys: 'Space', action: 'Spin Reels / Skip Count-Up' },
      { keys: 'Turbo ⚡', action: 'Fast Reel Drop & Tumble Speed' },
      { keys: 'Bonus Buy', action: 'Jump Straight Into Free Spins' },
      { keys: '? Guide', action: 'Reopen Feature Splash & Live Paytable' },
    ],
    paytableRows: buildSlotPaytableRows(template),
    paytableMode: 'slot-grid',
    probabilitySummary: entry.probabilitySummary,
  }
}

interface CustomGuideBlueprint {
  studioSubtitle: string
  volatilityLevel: GuideVolatilityLevel
  volatilityLabel: GuideVolatilityLabel
  secondaryHex: string
  maxWin: string
  epicBonusStamp?: string
  backdropUrl?: string
  pillars: [GameGuidePillar, GameGuidePillar, GameGuidePillar]
  controls: readonly GameGuideControl[]
  paytableRows: readonly GameGuidePaytableRow[]
  paytableMode?: 'slot-grid' | 'scatter-pay' | 'payout-tiers'
}

const DEFAULT_PLAY_CONTROLS: readonly GameGuideControl[] = [
  { keys: 'Space', action: 'Place Round / Play' },
  { keys: 'Shift + Space', action: 'Secondary Action / Quick Toggle' },
  { keys: 'Turbo ⚡', action: 'Toggle Instant Animation Pace' },
  { keys: '? Guide', action: 'Open Feature Splash & Payout Guide' },
]

function buildCustomBlueprints(): Record<string, (entry: CatalogEntry) => CustomGuideBlueprint> {
  return {
    // -----------------------------------------------------------------------
    // BESPOKE ANIME FLAGSHIP SLOTS (2)
    // -----------------------------------------------------------------------
    'celestial-princess': (entry) => ({
      studioSubtitle: 'GAMPO ANIME STUDIOS',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#38bdf8',
      maxWin: '15,000×',
      epicBonusStamp: '15,000× STARLIGHT',
      paytableMode: 'scatter-pay',
      pillars: [
        {
          title: '6×5 Scatter-Pay Tumble',
          tag: 'PAY ANYWHERE · 8+ MATCH',
          description: 'Land 8 or more matching celestial jewels anywhere on the 6×5 starlit grid to trigger rapid consecutive tumble cascades.',
          visualUrl: '/assets/games/slots/vignettes/celestial-princess-feature.webp',
          fallbackVisualUrl: '/assets/games/slots/celestial/crown.webp',
          chips: ['8+ ANYWHERE', 'CASCADE', '15 SPINS'],
        },
        {
          title: 'Winged Heart Multipliers',
          tag: '2× TO 1,000× GLOBAL METER',
          description: 'Glowing winged hearts drop values from 2× up to 1,000× and accumulate permanently inside your Free Spins Global Multiplier.',
          visualUrl: '/assets/games/slots/celestial/mult-heart.webp',
          fallbackVisualUrl: '/assets/games/slots/celestial/scatter.webp',
          chips: ['×2', '×10', '×100', '×1,000'],
        },
        {
          title: 'Sera · Starlight Princess',
          tag: 'MAX WIN · 15,000×',
          description: 'Sera channels cosmic starlight onto the reels, lifting Bonus Buy and Super Free Spins cascades all the way to 15,000×.',
          visualUrl: '/assets/games/slots/mascots/celestial-princess.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '15,000×',
          mascotName: 'Sera',
          mascotTitle: 'Celestial Starlight Princess',
          chips: ['4+ SCATTERS', 'SUPER 10× FLOOR'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Spin 6×5 Reels / Fast Tumble' },
        { keys: 'Double Chance', action: 'Boost Natural Scatter Frequency' },
        { keys: 'Bonus Buy', action: 'Trigger 15 Free Spins or Super Spins' },
        { keys: 'Turbo ⚡', action: 'Ultra-Fast Starlight Cascades' },
      ],
      paytableRows: [
        { id: 'cp-scatter', label: 'Princess Scatter', badge: 'SCATTER', iconUrl: '/assets/games/slots/celestial/scatter.webp', accentHex: '#fef08a', kind: 'special', tiers: [{ label: '4×', multiplier: 3 }, { label: '5×', multiplier: 5 }, { label: '6×', multiplier: 100 }], note: '4+ awards 15 Starlight Free Spins' },
        { id: 'cp-mult', label: 'Winged Heart Bomb', badge: 'MULT ×', iconUrl: '/assets/games/slots/celestial/mult-heart.webp', accentHex: '#f472b6', kind: 'special', tiers: [{ label: 'Min', multiplier: 2 }, { label: 'Mid', multiplier: 50 }, { label: 'Max', multiplier: 1000 }], note: 'Sums across tumble and adds to Free Spins total' },
        { id: 'cp-crown', label: 'Sun Crown', iconUrl: '/assets/games/slots/celestial/crown.webp', accentHex: '#fde047', kind: 'symbol', tiers: [{ label: '8–9', multiplier: 7.1 }, { label: '10–11', multiplier: 17.5 }, { label: '12+', multiplier: 37.0 }] },
        { id: 'cp-scepter', label: 'Heart Scepter', iconUrl: '/assets/games/slots/celestial/scepter.webp', accentHex: '#fb7185', kind: 'symbol', tiers: [{ label: '8–9', multiplier: 2.15 }, { label: '10–11', multiplier: 7.1 }, { label: '12+', multiplier: 17.5 }] },
        { id: 'cp-brooch', label: 'Crescent Brooch', iconUrl: '/assets/games/slots/celestial/brooch.webp', accentHex: '#38bdf8', kind: 'symbol', tiers: [{ label: '8–9', multiplier: 1.6 }, { label: '10–11', multiplier: 3.9 }, { label: '12+', multiplier: 10.8 }] },
        { id: 'cp-chalice', label: 'Star Chalice', iconUrl: '/assets/games/slots/celestial/chalice.webp', accentHex: '#c084fc', kind: 'symbol', tiers: [{ label: '8–9', multiplier: 1.18 }, { label: '10–11', multiplier: 2.45 }, { label: '12+', multiplier: 8.2 }] },
        { id: 'cp-heart', label: 'Ruby Heart', iconUrl: '/assets/games/slots/celestial/heart.webp', accentHex: '#ef4444', kind: 'symbol', tiers: [{ label: '8–9', multiplier: 0.82 }, { label: '10–11', multiplier: 1.56 }, { label: '12+', multiplier: 6.6 }] },
        { id: 'cp-star', label: 'Sapphire Star', iconUrl: '/assets/games/slots/celestial/star.webp', accentHex: '#60a5fa', kind: 'symbol', tiers: [{ label: '8–9', multiplier: 0.66 }, { label: '10–11', multiplier: 1.22 }, { label: '12+', multiplier: 5.3 }] },
        { id: 'cp-diamond', label: 'Emerald Diamond', iconUrl: '/assets/games/slots/celestial/diamond.webp', accentHex: '#34d399', kind: 'symbol', tiers: [{ label: '8–9', multiplier: 0.49 }, { label: '10–11', multiplier: 0.98 }, { label: '12+', multiplier: 3.9 }] },
        { id: 'cp-moon', label: 'Amethyst Moon', iconUrl: '/assets/games/slots/celestial/moon.webp', accentHex: '#a855f7', kind: 'symbol', tiers: [{ label: '8–9', multiplier: 0.39 }, { label: '10–11', multiplier: 0.78 }, { label: '12+', multiplier: 3.1 }] },
        { id: 'cp-tear', label: 'Topaz Tear', iconUrl: '/assets/games/slots/celestial/tear.webp', accentHex: '#f59e0b', kind: 'symbol', tiers: [{ label: '8–9', multiplier: 0.24 }, { label: '10–11', multiplier: 0.6 }, { label: '12+', multiplier: 2.15 }] },
      ],
    }),

    'moonlight-trinity': (entry) => ({
      studioSubtitle: 'GAMPO ANIME STUDIOS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f472b6',
      maxWin: '5,000×',
      epicBonusStamp: '3 HEROINE SPELLS',
      paytableMode: 'slot-grid',
      pillars: [
        {
          title: '5×5 Match-3 Cascade Grid',
          tag: 'CRESCENT WILD FORGE',
          description: 'Match 3+ symbols horizontally or vertically — every winning triplet forges a glowing Crescent Wild in the center and raises the drop multiplier.',
          visualUrl: '/assets/games/slots/vignettes/moonlight-trinity-feature.webp',
          fallbackVisualUrl: '/assets/games/slots/trinity/wild-moon.webp',
          chips: ['5×5 GRID', 'WILD FORGE', '+1× DROP'],
        },
        {
          title: 'Trinity Heroine Spells',
          tag: 'RUBY · SAPPHIRE · AMETHYST',
          description: 'Fill the Trinity Meter to unleash Ruby (Transform), Sapphire (Add Wilds), and Amethyst (Clear Board) in sequence for a Full-Grid Clear.',
          visualUrl: '/assets/games/slots/trinity/wild-moon.webp',
          fallbackVisualUrl: '/assets/games/slots/trinity/ruby.webp',
          chips: ['TRANSFORM', 'ADD WILDS', 'CLEAR GRID'],
        },
        {
          title: 'Moonlight Trinity Guardians',
          tag: 'MAX WIN · 5,000×',
          description: 'Clear the 5×5 board to enter Trinity Free Spins — pick your guardian for persistent multipliers up to 20× and 5,000× max wins.',
          visualUrl: '/assets/games/slots/mascots/trinity-ruby.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '5,000×',
          mascotName: 'Ruby, Sapphire & Amethyst',
          mascotTitle: 'Moonlight Guardians',
          chips: ['GRID CLEAR', '20× MULT CAP'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Drop 5×5 Grid / Advance Cascades' },
        { keys: 'Heroine Pick', action: 'Select Ruby, Sapphire, or Amethyst in Free Spins' },
        { keys: 'Turbo ⚡', action: 'Fast Spell & Cascade Pace' },
      ],
      paytableRows: [
        { id: 'mt-wild', label: 'Crescent Wild', badge: 'WILD', iconUrl: '/assets/games/slots/trinity/wild-moon.webp', accentHex: '#fef08a', kind: 'special', tiers: [{ label: '3×', multiplier: 0.56 }, { label: '4×', multiplier: 1.65 }, { label: '5×', multiplier: 11.0 }], note: 'Forged at center of every 3-symbol match' },
        { id: 'mt-ruby', label: 'Ruby Emblem', iconUrl: '/assets/games/slots/trinity/ruby.webp', accentHex: '#fb7185', kind: 'symbol', tiers: [{ label: '3×', multiplier: 0.19 }, { label: '4×', multiplier: 0.56 }, { label: '5×', multiplier: 2.9 }] },
        { id: 'mt-sapphire', label: 'Sapphire Emblem', iconUrl: '/assets/games/slots/trinity/sapphire.webp', accentHex: '#38bdf8', kind: 'symbol', tiers: [{ label: '3×', multiplier: 0.19 }, { label: '4×', multiplier: 0.56 }, { label: '5×', multiplier: 2.9 }] },
        { id: 'mt-amethyst', label: 'Amethyst Emblem', iconUrl: '/assets/games/slots/trinity/amethyst.webp', accentHex: '#c084fc', kind: 'symbol', tiers: [{ label: '3×', multiplier: 0.19 }, { label: '4×', multiplier: 0.56 }, { label: '5×', multiplier: 2.9 }] },
        { id: 'mt-bell', label: 'Golden Bell', iconUrl: '/assets/games/slots/trinity/bell.webp', accentHex: '#facc15', kind: 'symbol', tiers: [{ label: '3×', multiplier: 0.07 }, { label: '4×', multiplier: 0.18 }, { label: '5×', multiplier: 0.8 }] },
        { id: 'mt-heart', label: 'Love Charm', iconUrl: '/assets/games/slots/trinity/heart.webp', accentHex: '#f43f5e', kind: 'symbol', tiers: [{ label: '3×', multiplier: 0.07 }, { label: '4×', multiplier: 0.18 }, { label: '5×', multiplier: 0.8 }] },
        { id: 'mt-star', label: 'Star Ribbon', iconUrl: '/assets/games/slots/trinity/star.webp', accentHex: '#60a5fa', kind: 'symbol', tiers: [{ label: '3×', multiplier: 0.045 }, { label: '4×', multiplier: 0.125 }, { label: '5×', multiplier: 0.57 }] },
        { id: 'mt-prism', label: 'Storm Prism', iconUrl: '/assets/games/slots/trinity/prism.webp', accentHex: '#22d3ee', kind: 'symbol', tiers: [{ label: '3×', multiplier: 0.045 }, { label: '4×', multiplier: 0.125 }, { label: '5×', multiplier: 0.57 }] },
      ],
    }),

    // -----------------------------------------------------------------------
    // SLOT STUDIO HUB & BONUS BATTLES (2)
    // -----------------------------------------------------------------------
    slots: (entry) => ({
      studioSubtitle: 'GAMPO SLOT STUDIO',
      volatilityLevel: 3,
      volatilityLabel: 'Medium',
      secondaryHex: '#f5c451',
      maxWin: '15,000×',
      epicBonusStamp: '20+ ENGINE STUDIO',
      pillars: [
        {
          title: 'Multi-Cabinet Slot Studio',
          tag: 'INSTANT SWITCHING',
          description: 'Swap effortlessly between 20+ distinct GamPo slot engines — Megaways, Hold & Win, VS Duels, xSplit, and Tumble Cascades.',
          visualUrl: entry.cover,
          chips: ['MEGAWAYS', 'HOLD & WIN', 'VS DUEL'],
        },
        {
          title: 'Feature Buy & Ante Modes',
          tag: 'BONUS ON DEMAND',
          description: 'Test natural base-game cadence, activate 1.5×–2× Boost Ante, or launch Standard & Super Bonus Rounds directly.',
          visualUrl: '/assets/games/slots/mascots/gates-ascent-wild-splash.webp',
          fallbackVisualUrl: entry.cover,
          chips: ['1.5× ANTE', 'BONUS BUY', 'SUPER BUY'],
        },
        {
          title: 'Animated Heroine Cabinets',
          tag: 'MAX WIN · 15,000×',
          description: 'Every studio title features bespoke mascots, provable fairness receipts, and verified Virtual GC paytables up to 15,000×.',
          visualUrl: '/assets/games/slots/mascots/phoenix-megaways.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '15,000×',
          chips: ['20+ TITLES', 'PROVABLY FAIR'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Spin Active Cabinet Reels' },
        { keys: 'Cabinet Picker', action: 'Hot-Swap Any Studio Slot Title' },
        { keys: 'Turbo ⚡', action: 'Rapid Spin & Tumble Mode' },
      ],
      paytableRows: [
        { id: 'sl-low', label: 'Classic Low-Vol Cabinets', badge: 'LOW VOL', accentHex: '#22c55e', kind: 'tier', tiers: [{ label: 'Example', multiplier: 1000, display: 'Up to 1,000×' }], note: 'Bars & Classic Respins' },
        { id: 'sl-med', label: 'Collector & Tumble Cabinets', badge: 'HIGH VOL', accentHex: '#f5c451', kind: 'tier', tiers: [{ label: 'Example', multiplier: 5000, display: '4,000×–8,000×' }], note: 'Vault Rush, River Catcher, Coop Cluck, Forge Anvil' },
        { id: 'sl-ext', label: 'Flagship Megaways & VS Duels', badge: 'EXTREME', accentHex: '#f43f5e', kind: 'tier', tiers: [{ label: 'Max Win', multiplier: 15000, display: '10,000×–15,000×' }], note: 'Wanted Revelation, Gates Ascent, Phoenix Megaways' },
      ],
    }),

    'bonus-battles': (entry) => ({
      studioSubtitle: 'GAMPO SLOT STUDIO',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#ef4444',
      maxWin: '15,000×',
      epicBonusStamp: 'PVP BONUS SHOWDOWN',
      pillars: [
        {
          title: 'Multi-Cabinet PvP Arena',
          tag: '2P · 3P · 4P BATTLES',
          description: 'Enter side-by-side slot bonus rounds against rival bots spinning identical paytables and fair RNG receipts simultaneously.',
          visualUrl: entry.cover,
          chips: ['1v1', '3-WAY', '4-WAY'],
        },
        {
          title: 'Winner-Takes-Pot Sweeps',
          tag: 'COMBINED BONUS POT',
          description: 'Highest cumulative bonus payout across all spun rounds sweeps every rival cabinet’s Virtual GC bonus total.',
          visualUrl: '/assets/games/slots/mascots/wanted-revelation-wild-splash.webp',
          fallbackVisualUrl: entry.cover,
          chips: ['FULL POT', 'TEAM MODE', 'CRAZY MODE'],
        },
        {
          title: 'Studio Championship Glory',
          tag: 'MAX WIN · 15,000×',
          description: 'Stack multi-slot battle chains with synchronized big-win overlays and instant showdown replays.',
          visualUrl: entry.cover,
          maxWinHighlight: '15,000×',
          chips: ['MULTI-ROUND', 'INSTANT REPLAY'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Launch / Fast-Forward Battle Spins' },
        { keys: 'Mode Picker', action: 'Switch 1v1, 4-Way, or Crazy Lowest-Wins' },
        { keys: 'Turbo ⚡', action: 'Fast Parallel Cabinet Resolution' },
      ],
      paytableRows: [
        { id: 'bb-1v1', label: '1v1 Head-to-Head Sweep', badge: '2 SEATS', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Avg Winner', multiplier: 2, display: '~2× Bonus Pot' }] },
        { id: 'bb-4p', label: '4-Cabinet Arena Sweep', badge: '4 SEATS', accentHex: '#f59e0b', kind: 'tier', tiers: [{ label: 'Avg Winner', multiplier: 4, display: '~4× Bonus Pot' }] },
        { id: 'bb-cap', label: 'Max Cabinet Hit Ceiling', badge: 'JACKPOT', accentHex: '#f43f5e', kind: 'tier', tiers: [{ label: 'Ceiling', multiplier: 15000 }] },
      ],
    }),

    // -----------------------------------------------------------------------
    // LIVE MARKETS & TRADING FLAGSHIPS (3)
    // -----------------------------------------------------------------------
    'pulse-markets': (entry) => ({
      studioSubtitle: 'GAMPO LIVE MARKETS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#00e701',
      maxWin: '200×',
      epicBonusStamp: '10× LIGHTNING ZONES',
      pillars: [
        {
          title: 'Live Binary Prediction Windows',
          tag: '30S · 1M · 5M ROUNDS',
          description: 'Call YES (Close ≥ Strike) or NO (Close < Strike) on live-anchored crypto & gold feeds with dynamic cent-share pricing.',
          visualUrl: entry.cover,
          chips: ['30s', '1m', '5m', 'YES / NO'],
        },
        {
          title: 'Lightning Zones & Side Bets',
          tag: 'UP TO 10× STRIKE BOOST',
          description: 'Random MOON & CRASH Lightning Zones amplify winning shares 2×–10× alongside Bullseye (6.5×) and Breakout (8.5×) side markets.',
          visualUrl: entry.cover,
          chips: ['2×–10× ZONE', '6.5× BULLSEYE', '8.5× BREAKOUT'],
        },
        {
          title: 'Early Cash-Out & Streak Parlay',
          tag: 'MAX WIN · 200×',
          description: 'Lock in floating profit mid-round via Early Cash-Out or chain consecutive wins for Streak Parlay boosts up to +30%.',
          visualUrl: entry.cover,
          maxWinHighlight: '200×',
          chips: ['EARLY EXIT', '+30% STREAK'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Buy YES Share (Above Strike)' },
        { keys: 'Shift + Space', action: 'Buy NO Share (Below Strike)' },
        { keys: '30s / 1m / 5m', action: 'Switch Live Round Duration' },
        { keys: 'Cash Out', action: 'Settle Open Ticket Early at Fair Mark' },
      ],
      paytableRows: [
        { id: 'pm-yesno', label: 'YES / NO Binary Share', badge: 'CORE', accentHex: '#22d3ee', kind: 'tier', tiers: [{ label: '50¢ Even', multiplier: 1.93 }, { label: '25¢ Underdog', multiplier: 3.86 }, { label: '10¢ Longshot', multiplier: 9.65 }], note: 'Dynamic implied probability pricing (5¢–95¢)' },
        { id: 'pm-lightning', label: '10× Lightning Strike Zone', badge: 'LIGHTNING', accentHex: '#facc15', kind: 'special', tiers: [{ label: '2× Zone', multiplier: 3.86 }, { label: '5× Zone', multiplier: 9.65 }, { label: '10× Zone', multiplier: 19.3 }], note: 'Applies 2×, 3×, 5×, or 10× boost on zone breach' },
        { id: 'pm-bullseye', label: 'Bullseye Finish (±0.03%)', badge: 'SIDE BET', accentHex: '#a855f7', kind: 'tier', tiers: [{ label: 'Exact Pin', multiplier: 6.5 }], note: 'Close finishes tightly pinned to opening strike' },
        { id: 'pm-breakout', label: 'Breakout Surge (±0.12%+)', badge: 'SIDE BET', accentHex: '#f97316', kind: 'tier', tiers: [{ label: 'Big Move', multiplier: 8.5 }], note: 'Explosive close outside the breakout corridor' },
        { id: 'pm-streak', label: 'Streak Parlay Bonus', badge: 'STREAK', accentHex: '#00e701', kind: 'special', tiers: [{ label: '3 Wins', multiplier: 1.1, display: '+10% Boost' }, { label: '5 Wins', multiplier: 1.2, display: '+20% Boost' }, { label: '7+ Wins', multiplier: 1.3, display: '+30% Boost' }] },
      ],
    }),

    'leverage-arena': (entry) => ({
      studioSubtitle: 'GAMPO LIVE MARKETS',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#22d3ee',
      maxWin: '1,000×',
      epicBonusStamp: '1,000× LEVERAGE',
      pillars: [
        {
          title: 'Live Perpetual Tick Arena',
          tag: 'LONG OR SHORT',
          description: 'Open instant Long or Short positions on high-frequency perpetual price charts with adjustable 10× to 1,000× leverage.',
          visualUrl: entry.cover,
          chips: ['LONG ↑', 'SHORT ↓', 'LIVE TICKS'],
        },
        {
          title: 'Dynamic Liquidation & TP/SL',
          tag: 'PRECISION RISK CONTROL',
          description: 'Higher leverage supercharges tick returns while tightening your liquidation barrier — set automated Take-Profit & Stop-Loss targets.',
          visualUrl: entry.cover,
          chips: ['10×', '100×', '500×', '1,000×'],
        },
        {
          title: 'Instant PnL Lock-In',
          tag: 'MAX WIN · 1,000×',
          description: 'Close your position on any tick to bank live virtual PnL immediately with transparent entry, mark, and liquidation lines.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['1-CLICK CLOSE', 'ZERO SLIPPAGE'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Open Long / Close Active Position' },
        { keys: 'Shift + Space', action: 'Open Short Position' },
        { keys: 'Slider', action: 'Tune Leverage from 10× to 1,000×' },
      ],
      paytableRows: [
        { id: 'la-10', label: '10× Steady Perp', badge: 'LOW LIQ', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '+1% Move', multiplier: 1.1 }, { label: '+5% Move', multiplier: 1.5 }, { label: '+10% Move', multiplier: 2.0 }] },
        { id: 'la-100', label: '100× Tactical Perp', badge: 'BALANCED', accentHex: '#f5c451', kind: 'tier', tiers: [{ label: '+0.5% Move', multiplier: 1.5 }, { label: '+1% Move', multiplier: 2.0 }, { label: '+5% Move', multiplier: 6.0 }] },
        { id: 'la-500', label: '500× High-Voltage Perp', badge: 'HIGH VOL', accentHex: '#f97316', kind: 'tier', tiers: [{ label: '+0.2% Move', multiplier: 2.0 }, { label: '+0.5% Move', multiplier: 3.5 }, { label: '+2% Move', multiplier: 11.0 }] },
        { id: 'la-1000', label: '1,000× Max Leverage', badge: 'EXTREME', accentHex: '#00e701', kind: 'special', tiers: [{ label: '+0.1% Move', multiplier: 2.0 }, { label: '+1% Move', multiplier: 11.0 }, { label: 'Max Cap', multiplier: 1000 }] },
      ],
    }),

    'stock-market-live': (entry) => ({
      studioSubtitle: 'GAMPO LIVE FLOOR',
      volatilityLevel: 3,
      volatilityLabel: 'Medium',
      secondaryHex: '#38bdf8',
      maxWin: '1,000×',
      epicBonusStamp: 'COMPOUNDING PORTFOLIO',
      pillars: [
        {
          title: 'UP / DOWN Candlestick Rounds',
          tag: 'CONTINUOUS LIVE TICKER',
          description: 'Back UP (Green) or DOWN (Red) before each holographic candlestick locks and resolves a live percentage swing.',
          visualUrl: entry.cover,
          chips: ['UP ▲', 'DOWN ▼', 'CANDLES'],
        },
        {
          title: 'Compounding Portfolio Balance',
          tag: 'RIDE THE STREAK',
          description: 'Winning swings compound directly into your live Portfolio Balance round after round until you press Cash Out.',
          visualUrl: entry.cover,
          chips: ['COMPOUND', 'AUTO-HOLD', 'LIVE PNL'],
        },
        {
          title: '1-Click Instant Settlement',
          tag: 'MAX WIN · 1,000×',
          description: 'Bank your entire compounded portfolio between candles or pivot direction cleanly on the next market wave.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['1-CLICK EXIT', 'FLIP SIDE'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Stake UP / Cash Out Portfolio' },
        { keys: 'Shift + Space', action: 'Stake DOWN Candlestick' },
        { keys: 'Cash Out', action: 'Bank Compounded Portfolio Instantly' },
      ],
      paytableRows: [
        { id: 'sm-small', label: 'Standard Swing (+5% to +25%)', badge: 'COMMON', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '+10%', multiplier: 1.1 }, { label: '+25%', multiplier: 1.25 }] },
        { id: 'sm-rally', label: 'Momentum Candle (+50% to +100%)', badge: 'RALLY', accentHex: '#00e701', kind: 'tier', tiers: [{ label: '+50%', multiplier: 1.5 }, { label: '+100%', multiplier: 2.0 }] },
        { id: 'sm-comp', label: 'Compounded Portfolio Cap', badge: 'STREAK', accentHex: '#f5c451', kind: 'special', tiers: [{ label: '5-Streak', multiplier: 8 }, { label: 'Cap', multiplier: 1000 }] },
      ],
    }),

    // -----------------------------------------------------------------------
    // LIVE GAME SHOWS (8)
    // -----------------------------------------------------------------------
    'crazy-wheel': (entry) => ({
      studioSubtitle: 'GAMPO LIVE FLOOR',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#f5c451',
      maxWin: '2,500×',
      epicBonusStamp: '4 LIVE BONUSES',
      pillars: [
        {
          title: '54-Segment Studio Wheel',
          tag: 'NUMBERS + TOP SLOT',
          description: 'Back 1×, 2×, 5×, 10× or four bonus tiles while an overhead Top Slot spins random 2×–50× multipliers onto a target segment.',
          visualUrl: entry.cover,
          chips: ['1× · 2× · 5× · 10×', 'TOP SLOT 50×'],
        },
        {
          title: 'Four Interactive Bonus Shows',
          tag: 'COIN FLIP · TARGET HUNT · PACHINKO · CRAZY',
          description: 'Unlock 4 bespoke bonus stages featuring dual-side coin flips, 108-target shooting walls, peg drops, and a giant 64-flap bonus wheel.',
          visualUrl: entry.cover,
          chips: ['COIN FLIP', 'PACHINKO', 'GIANT WHEEL'],
        },
        {
          title: 'Double & Triple Flap Chains',
          tag: 'MAX WIN · 2,500×',
          description: 'Pick your flapper color inside the grand bonus stage and chain DOUBLE / TRIPLE re-spins up to 2,500×.',
          visualUrl: entry.cover,
          maxWinHighlight: '2,500×',
          chips: ['54 SEGMENTS', 'DOUBLE RE-SPIN'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'cw-1', label: 'Number 1 (21 Segments)', accentHex: '#60a5fa', kind: 'tier', tiers: [{ label: 'Hit', multiplier: 2, display: '1:1 (2×)' }] },
        { id: 'cw-2', label: 'Number 2 (13 Segments)', accentHex: '#facc15', kind: 'tier', tiers: [{ label: 'Hit', multiplier: 3, display: '2:1 (3×)' }] },
        { id: 'cw-5', label: 'Number 5 (7 Segments)', accentHex: '#f472b6', kind: 'tier', tiers: [{ label: 'Hit', multiplier: 6, display: '5:1 (6×)' }] },
        { id: 'cw-10', label: 'Number 10 (4 Segments)', accentHex: '#a855f7', kind: 'tier', tiers: [{ label: 'Hit', multiplier: 11, display: '10:1 (11×)' }] },
        { id: 'cw-bonus', label: '4 Studio Bonus Stages', badge: 'BONUS', accentHex: '#ec4899', kind: 'special', tiers: [{ label: 'Avg', multiplier: 35 }, { label: 'Max', multiplier: 2500 }] },
      ],
    }),

    'metropolis-tycoon': (entry) => ({
      studioSubtitle: 'GAMPO LIVE FLOOR',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#22c55e',
      maxWin: '10,000×',
      epicBonusStamp: '3D CITY BOARD',
      pillars: [
        {
          title: '54-Segment Tycoon Wheel',
          tag: 'CHANCE + 2 ROLLS + 4 ROLLS',
          description: 'Land on 1×–10× number segments, Chance multiplier cards, or trigger the 2-Roll and 4-Roll Metropolis bonus board.',
          visualUrl: entry.cover,
          chips: ['CHANCE ×', '2 ROLLS', '4 ROLLS'],
        },
        {
          title: 'Isometric 3D City Board',
          tag: 'TWIN RUBY DICE',
          description: 'Roll twin ruby dice to march across glowing skyline properties — doubles award extra rolls and build higher street multipliers.',
          visualUrl: entry.cover,
          chips: ['DOUBLES +1', 'HOTELS', 'CHANCE'],
        },
        {
          title: 'PASS GO 2× Board Doublers',
          tag: 'MAX WIN · 10,000×',
          description: 'Loop the skyline past GO to double every single property value on the board simultaneously toward 10,000×.',
          visualUrl: entry.cover,
          maxWinHighlight: '10,000×',
          chips: ['PASS GO ×2', '10,000× CAP'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'mt-num', label: 'Number Segments (1 / 2 / 5 / 10)', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '1', multiplier: 2 }, { label: '2', multiplier: 3 }, { label: '5', multiplier: 6 }, { label: '10', multiplier: 11 }] },
        { id: 'mt-2r', label: '2-Roll City Bonus', badge: 'BONUS', accentHex: '#22c55e', kind: 'special', tiers: [{ label: 'Typical', multiplier: 25 }, { label: 'Hot Run', multiplier: 500 }] },
        { id: 'mt-4r', label: '4-Roll Grand Board + PASS GO ×2', badge: 'EPIC', accentHex: '#f59e0b', kind: 'special', tiers: [{ label: 'Typical', multiplier: 65 }, { label: 'Max', multiplier: 10000 }] },
      ],
    }),

    'bankers-vault': (entry) => ({
      studioSubtitle: 'GAMPO LIVE FLOOR',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f59e0b',
      maxWin: '500×',
      epicBonusStamp: 'EV AI BANKER',
      pillars: [
        {
          title: 'Vault Lock Qualifier',
          tag: 'PHASE 1 · ALIGN 3 RINGS',
          description: 'Spin the 3 concentric golden vault rings into alignment to unlock the 16-briefcase arena and set your base prize ladder.',
          visualUrl: entry.cover,
          chips: ['3 RINGS', 'NORMAL', 'SUPER'],
        },
        {
          title: 'Top-Up Multiplier Wheel',
          tag: 'PHASE 2 · BOOST ANY CASE',
          description: 'Optionally charge specific briefcases with 5×–50× Top-Up boosts before the elimination rounds begin.',
          visualUrl: entry.cover,
          chips: ['TOP-UP ×', '16 CASES'],
        },
        {
          title: 'Live EV AI Banker Offers',
          tag: 'MAX WIN · 500×',
          description: 'Eliminate sealed briefcases wave by wave and decide: accept the AI Banker’s real-time expected-value Deal, or play to the final case.',
          visualUrl: entry.cover,
          maxWinHighlight: '500×',
          chips: ['DEAL', 'NO DEAL', 'SWAP CASE'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'bv-low', label: 'Blue Cases (1–8)', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Case 1', multiplier: 0.1 }, { label: 'Case 8', multiplier: 5 }] },
        { id: 'bv-mid', label: 'Gold Cases (9–14)', accentHex: '#f5c451', kind: 'tier', tiers: [{ label: 'Case 10', multiplier: 15 }, { label: 'Case 14', multiplier: 50 }] },
        { id: 'bv-top', label: 'Briefcase 16 Grand Vault', badge: 'TOP CASE', accentHex: '#eab308', kind: 'special', tiers: [{ label: 'Base', multiplier: 150 }, { label: 'Top-Up Max', multiplier: 500 }] },
      ],
    }),

    'funky-disco': (entry) => ({
      studioSubtitle: 'GAMPO LIVE FLOOR',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#22d3ee',
      maxWin: '5,000×',
      epicBonusStamp: '64-SEG DIGIWHEEL',
      pillars: [
        {
          title: '64-Segment Neon DigiWheel',
          tag: 'RANDOM DROP MULTIPLIERS',
          description: 'Every spin scatters glowing 2×–50× neon multipliers across 64 slices of numbers, PLAY letters, and 4 disco bonus zones.',
          visualUrl: entry.cover,
          chips: ['64 SLICES', 'DROP ×50', 'P-L-A-Y'],
        },
        {
          title: 'Robot Bar & Stayin’ Alive',
          tag: 'INTERACTIVE BONUS STAGES',
          description: 'Pick neon cocktail multipliers at the Robot Bar or climb the 20-tier Stayin’ Alive ball-draw ladder with 4 lives.',
          visualUrl: entry.cover,
          chips: ['ROBOT BAR', 'LADDER', 'VIP DISCO'],
        },
        {
          title: 'Glowing Disco Dance Floor',
          tag: 'MAX WIN · 5,000×',
          description: 'Follow Mr. Funky across 37 lit floor tiles collecting regular and 2× Floor Multipliers all the way to 5,000×.',
          visualUrl: entry.cover,
          maxWinHighlight: '5,000×',
          chips: ['37 TILES', 'FLOOR ×2'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'fd-1', label: 'Number 1 (28 Slices)', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Base', multiplier: 2 }] },
        { id: 'fd-play', label: 'P · L · A · Y Letters', accentHex: '#f5c451', kind: 'tier', tiers: [{ label: 'Base', multiplier: 26, display: '25:1' }] },
        { id: 'fd-bonus', label: 'Bar / Stayin Alive / VIP Disco', badge: 'BONUS', accentHex: '#d946ef', kind: 'special', tiers: [{ label: 'Avg', multiplier: 40 }, { label: 'Max', multiplier: 5000 }] },
      ],
    }),

    'aviator-jetx': (entry) => ({
      studioSubtitle: 'GAMPO LIVE FLOOR',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f97316',
      maxWin: '10,000×',
      epicBonusStamp: 'DUAL COCKPIT',
      pillars: [
        {
          title: 'Dual-Cockpit Simultaneous Play',
          tag: '2 INDEPENDENT SEATS',
          description: 'Fly two independent cockpit stakes on the same supersonic climb — lock an early 2× hedge on Seat 1 while letting Seat 2 chase Mach 50×.',
          visualUrl: entry.cover,
          chips: ['SEAT A', 'SEAT B', 'AUTO-EJECT'],
        },
        {
          title: 'Mach Shockwaves & Rivals',
          tag: 'EXPONENTIAL FLIGHT CURVE',
          description: 'Watch live rival parachutes bail out as the jet punches through Mach 1, Mach 5, and stratospheric multiplier barriers.',
          visualUrl: entry.cover,
          chips: ['MACH 1', 'MACH 10', 'LIVE PARACHUTES'],
        },
        {
          title: 'Split-Second Eject Control',
          tag: 'MAX WIN · 10,000×',
          description: 'Tap Spacebar or preset Auto-Eject to bail out cleanly before the sampled explosion ceiling up to 10,000×.',
          visualUrl: entry.cover,
          maxWinHighlight: '10,000×',
          chips: ['SPACE EJECT', '10,000× MAX'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Launch / Eject Seat 1' },
        { keys: 'Shift + Space', action: 'Launch / Eject Seat 2' },
        { keys: 'Auto-Eject', action: 'Pre-Arm Target Multiplier Bailout' },
      ],
      paytableRows: [
        { id: 'aj-low', label: 'Low-Altitude Bailout', accentHex: '#22c55e', kind: 'tier', tiers: [{ label: '1.5×', multiplier: 1.5 }, { label: '2.0×', multiplier: 2.0 }] },
        { id: 'aj-mach', label: 'Supersonic Climb', accentHex: '#f59e0b', kind: 'tier', tiers: [{ label: '5.0×', multiplier: 5.0 }, { label: '25×', multiplier: 25 }] },
        { id: 'aj-orbit', label: 'Stratosphere Ceiling', badge: 'MAX', accentHex: '#ef4444', kind: 'special', tiers: [{ label: '100×', multiplier: 100 }, { label: 'Max', multiplier: 10000 }] },
      ],
    }),

    'crazy-pachinko': (entry) => ({
      studioSubtitle: 'GAMPO LIVE FLOOR',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#f472b6',
      maxWin: '10,000×',
      epicBonusStamp: 'DOUBLE PACHINKO',
      pillars: [
        {
          title: 'Sticky Scatter Slot Qualifier',
          tag: 'PHASE 1 · 3 SCATTERS',
          description: 'Spin the 5×3 neon qualifier slot where Scatters lock sticky and drift down one row per spin with up to 10× sticky multipliers.',
          visualUrl: entry.cover,
          chips: ['STICKY SCATTER', '×10 MULT', 'TOP-UP'],
        },
        {
          title: '60fps Physics Peg-Wall Drop',
          tag: 'PHASE 2 · LIVE PACHINKO',
          description: 'Qualify to drop a luminous puck down a towering 16-zone physics peg wall packed with dynamic multiplier buckets.',
          visualUrl: entry.cover,
          chips: ['16 BUCKETS', 'REAL PHYSICS'],
        },
        {
          title: 'DOUBLE Bucket Chains',
          tag: 'MAX WIN · 10,000×',
          description: 'Land inside a glowing DOUBLE bucket to double every multiplier along the bottom row and immediately drop again up to 10,000×.',
          visualUrl: entry.cover,
          maxWinHighlight: '10,000×',
          chips: ['DOUBLE ×2', 'RE-DROP'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'cpk-qual', label: 'Qualifier Slot Multiplier', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Base', multiplier: 1 }, { label: 'Boosted', multiplier: 10 }] },
        { id: 'cpk-drop', label: 'Pachinko Wall Buckets', badge: 'WALL', accentHex: '#ec4899', kind: 'tier', tiers: [{ label: 'Low', multiplier: 15 }, { label: 'High', multiplier: 200 }] },
        { id: 'cpk-dbl', label: 'DOUBLE Re-Drop Chain Cap', badge: 'DOUBLE', accentHex: '#facc15', kind: 'special', tiers: [{ label: 'Cap', multiplier: 10000 }] },
      ],
    }),

    'mega-ball': (entry) => ({
      studioSubtitle: 'GAMPO LIVE FLOOR',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#a855f7',
      maxWin: '10,000×',
      epicBonusStamp: '100× MEGA BALL',
      pillars: [
        {
          title: '51-Ball Neon Lottery Hopper',
          tag: 'UP TO 16 AUTO-SORT CARDS',
          description: 'Purchase up to 16 crisp 5×5 bingo cards that automatically sort your closest-to-winning cards to the front during every 20-ball draw.',
          visualUrl: entry.cover,
          chips: ['51 BALLS', '20 DRAWN', 'AUTO-SORT'],
        },
        {
          title: 'Multi-Line Card Scaling',
          tag: '1 TO 6+ LINES PER CARD',
          description: 'Complete horizontal, vertical, or diagonal lines on each card — stacking 4, 5, or 6+ lines escalates payouts exponentially.',
          visualUrl: entry.cover,
          chips: ['1 LINE', '3 LINES', '6+ LINES'],
        },
        {
          title: 'Final 5×–100× Mega Ball',
          tag: 'MAX WIN · 10,000×',
          description: 'The 21st Mega Ball spins a 5× to 100× multiplier wheel — if it completes any line on a card, that card’s payout multiplies up to 10,000×.',
          visualUrl: entry.cover,
          maxWinHighlight: '10,000×',
          chips: ['×5', '×25', '×50', '×100'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'mb-1', label: '1–2 Completed Lines', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '1 Line', multiplier: 1 }, { label: '2 Lines', multiplier: 5 }] },
        { id: 'mb-3', label: '3–4 Completed Lines', accentHex: '#a855f7', kind: 'tier', tiers: [{ label: '3 Lines', multiplier: 50 }, { label: '4 Lines', multiplier: 250 }] },
        { id: 'mb-6', label: '5–6+ Lines × 100× Mega Ball', badge: 'MEGA', accentHex: '#facc15', kind: 'special', tiers: [{ label: '5 Lines', multiplier: 1000 }, { label: 'Max Cap', multiplier: 10000 }] },
      ],
    }),

    'lightning-roulette': (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#facc15',
      maxWin: '1,000×',
      epicBonusStamp: '500× LIGHTNING',
      pillars: [
        {
          title: '1–5 Electrified Lucky Numbers',
          tag: '50× TO 500× STRIKES',
          description: 'Before the ball drops on the 37-pocket European wheel, 1 to 5 straight-up numbers are struck by high-voltage 50×–500× lightning.',
          visualUrl: entry.cover,
          chips: ['×50', '×100', '×250', '×500'],
        },
        {
          title: 'Full European Racetrack',
          tag: 'INSIDE & OUTSIDE BETS',
          description: 'Place crisp straight-up, split, street, corner, dozen, or even-money chips with one-click rebet and neighbor shortcuts.',
          visualUrl: entry.cover,
          chips: ['37 POCKETS', 'STRAIGHT UP', 'OUTSIDE'],
        },
        {
          title: 'Instant Scratch Vault Side Lab',
          tag: 'MAX WIN · 1,000×',
          description: 'Pair lightning wheel rounds with the integrated Instant Scratch Vault side game for rapid multiplier reveals up to 1,000×.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['SCRATCH LAB', '1,000× MAX'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'lr-strike', label: 'Lightning Straight-Up Hit', badge: '500× MAX', accentHex: '#38bdf8', kind: 'special', tiers: [{ label: '50×', multiplier: 50 }, { label: '200×', multiplier: 200 }, { label: '500×', multiplier: 500 }] },
        { id: 'lr-str', label: 'Standard Straight-Up', accentHex: '#facc15', kind: 'tier', tiers: [{ label: 'Win', multiplier: 30, display: '29:1 (30×)' }] },
        { id: 'lr-out', label: 'Split / Dozen / Even-Money', accentHex: '#22c55e', kind: 'tier', tiers: [{ label: 'Split', multiplier: 18 }, { label: 'Dozen', multiplier: 3 }, { label: 'Red/Black', multiplier: 2 }] },
      ],
    }),

    // -----------------------------------------------------------------------
    // CS2 ARENA FLAGSHIPS (6)
    // -----------------------------------------------------------------------
    cases: (entry) => ({
      studioSubtitle: 'GAMPO CS2 ARENA',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#e4ae39',
      maxWin: '1,000×',
      epicBonusStamp: 'KNIFE & GLOVE DROPS',
      pillars: [
        {
          title: 'Authentic Weapon Case Reels',
          tag: 'MIL-SPEC TO GOLD SPECIAL',
          description: 'Unbox multi-case reels across authentic rarity tiers with wear floats, StatTrak™ variants, and sticker capsules.',
          visualUrl: entry.cover,
          chips: ['MULTI-OPEN', 'STATTRAK', 'FLOATS'],
        },
        {
          title: 'Armory Inventory & Crafting',
          tag: 'KEEP · SELL · STICKER',
          description: 'Store favorite pulls inside your persistent Armory, lock rare knives, apply holographic stickers, or bulk-sell duplicates for GC.',
          visualUrl: entry.cover,
          chips: ['LOCK DROP', 'STICKERS', 'BULK SELL'],
        },
        {
          title: 'Exceedingly Rare Gold Pulls',
          tag: 'MAX WIN · 1,000×',
          description: 'Hit Covert reds or the iconic Gold Special tile for rare knives and gloves valued up to 1,000× container cost.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['GOLD SPECIAL', 'COVERT RED'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'cs-blue', label: 'Mil-Spec & Restricted', accentHex: '#3b82f6', kind: 'tier', tiers: [{ label: 'Mil-Spec', multiplier: 0.35 }, { label: 'Restricted', multiplier: 1.4 }] },
        { id: 'cs-pink', label: 'Classified & Covert', accentHex: '#ec4899', kind: 'tier', tiers: [{ label: 'Classified', multiplier: 5.5 }, { label: 'Covert', multiplier: 25 }] },
        { id: 'cs-gold', label: 'Gold Special (Knife / Gloves)', badge: '★ GOLD', accentHex: '#e4ae39', kind: 'special', tiers: [{ label: 'Rare', multiplier: 120 }, { label: 'Gem Tier', multiplier: 1000 }] },
      ],
    }),

    upgrader: (entry) => ({
      studioSubtitle: 'GAMPO CS2 ARENA',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#38bdf8',
      maxWin: '100×',
      epicBonusStamp: 'TARGET RADAR WHEEL',
      pillars: [
        {
          title: 'Precision Target Radar Wheel',
          tag: 'CUSTOM WIN SECTOR',
          description: 'Select Armory skins or GC stake and pick any target skin — the neon radar arc sizes dynamically to the exact win probability.',
          visualUrl: entry.cover,
          chips: ['1.5×', '5×', '20×', '100×'],
        },
        {
          title: 'Under / Over Arc Alignment',
          tag: 'FLIP RADAR SECTOR',
          description: 'Flip the green win sector between Under (0 → P) or Over (100−P → 100) before launching the uniform 0–100 sweep.',
          visualUrl: entry.cover,
          chips: ['UNDER', 'OVER', '95% EV'],
        },
        {
          title: 'Instant Armory Upgrade',
          tag: 'MAX WIN · 100×',
          description: 'Land the needle inside the glowing emerald arc to claim the target finish directly into your Armory stash.',
          visualUrl: entry.cover,
          maxWinHighlight: '100×',
          chips: ['SKIN INPUT', 'GC TOP-UP'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'up-safe', label: 'Conservative Upgrade (~63% Win)', accentHex: '#00e701', kind: 'tier', tiers: [{ label: '1.5× Target', multiplier: 1.5 }] },
        { id: 'up-mid', label: 'Tactical Upgrade (~19% Win)', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '5× Target', multiplier: 5 }] },
        { id: 'up-bold', label: 'Grail Hunt (~1%–5% Win)', badge: 'GRAIL', accentHex: '#f5c451', kind: 'special', tiers: [{ label: '20×', multiplier: 20 }, { label: '100×', multiplier: 100 }] },
      ],
    }),

    roll: (entry) => ({
      studioSubtitle: 'GAMPO CS2 ARENA',
      volatilityLevel: 3,
      volatilityLabel: 'Medium',
      secondaryHex: '#ef4444',
      maxWin: '14×',
      epicBonusStamp: '14× GREEN & 7× BAIT',
      pillars: [
        {
          title: '15-Tile Linear Roulette Track',
          tag: '7 RED · 7 BLACK · 1 GREEN',
          description: 'Watch the illuminated 15-tile arena strip glide to a stop across 7 Red (2×), 7 Black (2×), and the coveted 14× Emerald Zero.',
          visualUrl: entry.cover,
          chips: ['2× RED', '2× BLACK', '14× GREEN'],
        },
        {
          title: 'Dual Gold 7× Bait Tiles',
          tag: 'TILES 4 & 11',
          description: 'Back the twin golden Bait pockets flanking Green for crisp 7× tactical strikes alongside main color wagers.',
          visualUrl: entry.cover,
          chips: ['TILE 4', 'TILE 11', '7× BAIT'],
        },
        {
          title: 'Live History & Rapid Rounds',
          tag: 'MAX WIN · 14×',
          description: 'Track the rolling color streak ribbon and snap into rapid consecutive spins with one-tap Spacebar repeats.',
          visualUrl: entry.cover,
          maxWinHighlight: '14×',
          chips: ['STREAK RIBBON', 'FAST PACE'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'rl-rb', label: 'Red (1–7) or Black (8–14)', accentHex: '#ef4444', kind: 'tier', tiers: [{ label: '7 / 15', multiplier: 2 }] },
        { id: 'rl-bait', label: 'Gold Bait (Tiles 4 & 11)', badge: 'BAIT', accentHex: '#f5c451', kind: 'special', tiers: [{ label: '2 / 15', multiplier: 7 }] },
        { id: 'rl-green', label: 'Emerald Zero (Tile 0)', badge: '14× ZERO', accentHex: '#00e701', kind: 'special', tiers: [{ label: '1 / 15', multiplier: 14 }] },
      ],
    }),

    diceduels: (entry) => ({
      studioSubtitle: 'GAMPO CS2 ARENA',
      volatilityLevel: 3,
      volatilityLabel: 'Medium',
      secondaryHex: '#38bdf8',
      maxWin: '4×',
      epicBonusStamp: 'PVP ARENA POT',
      pillars: [
        {
          title: 'Cybernetic 0.00–100.00 Duel',
          tag: '2P · 3P · 4P SEATS',
          description: 'Every seated combatant rolls a uniform 0.00 to 100.00 score — the single highest roll sweeps the entire arena pot.',
          visualUrl: entry.cover,
          chips: ['1v1', '3-WAY', '4-WAY'],
        },
        {
          title: 'Sudden-Death Tie Breakers',
          tag: 'OVERTIME RE-ROLLS',
          description: 'Matched top rolls trigger high-tension Sudden-Death overtime re-rolls until one undisputed arena victor stands.',
          visualUrl: entry.cover,
          chips: ['OVERTIME', '98% RTP'],
        },
        {
          title: 'Instant Arena Pot Sweep',
          tag: 'MAX WIN · 4×',
          description: 'Clean 98% RTP PvP showdown math with rapid round turnaround and full provable fairness receipts.',
          visualUrl: entry.cover,
          maxWinHighlight: '4×',
          chips: ['LOW EDGE', 'FAST DUELS'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'dd-2p', label: '1v1 Duel Victory', accentHex: '#00e701', kind: 'tier', tiers: [{ label: '2 Seats', multiplier: 1.96 }] },
        { id: 'dd-3p', label: '3-Way Arena Victory', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '3 Seats', multiplier: 2.94 }] },
        { id: 'dd-4p', label: '4-Way Arena Victory', badge: 'FULL POT', accentHex: '#f5c451', kind: 'special', tiers: [{ label: '4 Seats', multiplier: 3.92 }] },
      ],
    }),

    clucknboom: (entry) => ({
      studioSubtitle: 'GAMPO CS2 ARENA',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f5c451',
      maxWin: '500×',
      epicBonusStamp: 'C4 TACTICAL GRID',
      pillars: [
        {
          title: 'Tactical Chicken vs C4 Grid',
          tag: 'CONFIGURABLE C4 COUNT',
          description: 'Armed C4 charges hide across the tactical board — reveal safe chickens to step your live multiplier sharply higher.',
          visualUrl: entry.cover,
          chips: ['1–24 C4', 'SAFE CHICKENS'],
        },
        {
          title: 'Rising Conditional Odds',
          tag: 'EVERY REVEAL COMPOUNDS',
          description: 'Each safe tile shrinks the remaining board without replacement, accelerating the next tile’s multiplier reward.',
          visualUrl: entry.cover,
          chips: ['STEP UP', 'LIVE EV'],
        },
        {
          title: 'Defuse & Cash Out Anytime',
          tag: 'MAX WIN · 500×',
          description: 'Bank your accumulated multiplier after any safe chicken reveal before a hidden C4 detonates the round.',
          visualUrl: entry.cover,
          maxWinHighlight: '500×',
          chips: ['CASH OUT', '500× MAX'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'cb-3', label: '3 Armed C4 (Balanced)', accentHex: '#22c55e', kind: 'tier', tiers: [{ label: '3 Safe', multiplier: 1.44 }, { label: '6 Safe', multiplier: 2.27 }, { label: '10 Safe', multiplier: 4.53 }] },
        { id: 'cb-10', label: '10 Armed C4 (High Risk)', badge: 'TACTICAL', accentHex: '#f59e0b', kind: 'tier', tiers: [{ label: '2 Safe', multiplier: 2.62 }, { label: '5 Safe', multiplier: 17.5 }] },
        { id: 'cb-max', label: 'Deep Clear Ceiling', badge: 'EXTREME', accentHex: '#de4c41', kind: 'special', tiers: [{ label: 'Ceiling', multiplier: 500 }] },
      ],
    }),

    packs: (entry) => ({
      studioSubtitle: 'GAMPO CS2 ARENA',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#a855f7',
      maxWin: '250×',
      epicBonusStamp: 'FOIL COLLECTOR PACKS',
      pillars: [
        {
          title: 'Multi-Card Foil Ripping',
          tag: 'WEIGHTED RARITY SLOTS',
          description: 'Tear open collector packs revealing common through Mythic Holographic cards with transparent tier probabilities.',
          visualUrl: entry.cover,
          chips: ['RARE', 'EPIC', 'MYTHIC FOIL'],
        },
        {
          title: 'Guaranteed Hit Slot',
          tag: 'FINAL CARD CLIMAX',
          description: 'Each pack builds tension through its card stack before flipping the high-variance final holographic hit card.',
          visualUrl: entry.cover,
          chips: ['FLIP ALL', 'QUICK RIP'],
        },
        {
          title: 'Instant GC Conversion',
          tag: 'MAX WIN · 250×',
          description: 'Sum every revealed card’s virtual credit value immediately with rare Mythic pulls surging up to 250×.',
          visualUrl: entry.cover,
          maxWinHighlight: '250×',
          chips: ['INSTANT PAY', '250× MYTHIC'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'pk-c', label: 'Common & Uncommon Cards', accentHex: '#94a3b8', kind: 'tier', tiers: [{ label: 'Common', multiplier: 0.3 }, { label: 'Uncommon', multiplier: 0.85 }] },
        { id: 'pk-r', label: 'Rare & Ultra Rare Cards', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Rare', multiplier: 2.5 }, { label: 'Ultra', multiplier: 15 }] },
        { id: 'pk-m', label: 'Mythic Holographic Pull', badge: 'MYTHIC', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Secret Foil', multiplier: 250 }] },
      ],
    }),

    // -----------------------------------------------------------------------
    // VIP TABLES (8)
    // -----------------------------------------------------------------------
    blackjack: (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 1,
      volatilityLabel: 'Low',
      secondaryHex: '#00e701',
      maxWin: '2.5×',
      epicBonusStamp: '99.5% RTP · 3:2 NATURAL',
      pillars: [
        {
          title: 'Authentic 3:2 Blackjack Table',
          tag: 'HIT · STAND · DOUBLE · SPLIT',
          description: 'Face the dealer’s up-card with full Hit, Stand, Double Down, Split Pairs, and Insurance decision controls.',
          visualUrl: entry.cover,
          chips: ['3:2 NATURAL', 'DOUBLE', 'SPLIT'],
        },
        {
          title: 'Built-In Basic Strategy Lab',
          tag: '99.5% OPTIMAL RTP',
          description: 'Master optimal soft-hand, hard-total, and pair-splitting choices against a fair 52-card shoe sampled without replacement.',
          visualUrl: entry.cover,
          chips: ['0.5% EDGE', 'STRATEGY'],
        },
        {
          title: 'Crisp VIP Table Velocity',
          tag: 'MAX WIN · 2.5×',
          description: 'Deal rapid hands with keyboard shortcuts, clean felt animations, and side-by-side split hand tracking.',
          visualUrl: entry.cover,
          maxWinHighlight: '2.5×',
          chips: ['FAST DEAL', 'INSURANCE 2:1'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Deal Hand / Quick Rebet' },
        { keys: 'H / S', action: 'Hit or Stand on Active Hand' },
        { keys: 'D / P', action: 'Double Down or Split Pair' },
      ],
      paytableRows: [
        { id: 'bj-nat', label: 'Natural Blackjack (Ace + 10)', badge: '3:2', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Total Return', multiplier: 2.5, display: '3:2 (2.5×)' }] },
        { id: 'bj-win', label: 'Standard Hand Win', badge: '1:1', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Total Return', multiplier: 2.0, display: '1:1 (2.0×)' }] },
        { id: 'bj-ins', label: 'Dealer Blackjack Insurance', badge: '2:1', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Insurance Side', multiplier: 3.0, display: '2:1 (3.0×)' }] },
        { id: 'bj-push', label: 'Equal Total (Push)', badge: 'PUSH', accentHex: '#94a3b8', kind: 'tier', tiers: [{ label: 'Refund', multiplier: 1.0, display: '1.0× Stake' }] },
      ],
    }),

    baccarat: (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 1,
      volatilityLabel: 'Low',
      secondaryHex: '#f5c451',
      maxWin: '12×',
      epicBonusStamp: '98.9% RTP · VIP SHOE',
      pillars: [
        {
          title: 'Player vs Banker Showdown',
          tag: 'CLOSEST TO 9 WINS',
          description: 'Two hands draw up to three cards under classic third-card tableau rules — 8 or 9 on the opening deal is an instant Natural.',
          visualUrl: entry.cover,
          chips: ['PLAYER 1:1', 'BANKER 0.95:1', 'TIE 8:1'],
        },
        {
          title: 'Pair Side Markets',
          tag: '11:1 PAIR PAYOUTS',
          description: 'Layer optional Player Pair and Banker Pair side wagers for 11:1 instant pops whenever the opening two cards match rank.',
          visualUrl: entry.cover,
          chips: ['P-PAIR 11:1', 'B-PAIR 11:1'],
        },
        {
          title: 'High-Roller Shoe Cadence',
          tag: 'MAX WIN · 12×',
          description: 'Enjoy one of the lowest house edges on the floor (1.06% Banker) with razor-crisp squeeze reveals.',
          visualUrl: entry.cover,
          maxWinHighlight: '12×',
          chips: ['1.06% EDGE', 'SQUEEZE'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'bac-p', label: 'Player Hand Win', badge: '1:1', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Return', multiplier: 2.0, display: '1:1 (2.0×)' }] },
        { id: 'bac-b', label: 'Banker Hand Win', badge: '0.95:1', accentHex: '#ef4444', kind: 'tier', tiers: [{ label: 'Return', multiplier: 1.95, display: '0.95:1 (1.95×)' }] },
        { id: 'bac-t', label: 'Tie Match', badge: '8:1', accentHex: '#10b981', kind: 'special', tiers: [{ label: 'Return', multiplier: 9.0, display: '8:1 (9.0×)' }] },
        { id: 'bac-pair', label: 'Player / Banker Pair', badge: '11:1', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Return', multiplier: 12.0, display: '11:1 (12×)' }] },
      ],
    }),

    'dragon-tiger': (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 1,
      volatilityLabel: 'Low',
      secondaryHex: '#f59e0b',
      maxWin: '51×',
      epicBonusStamp: '50:1 SUITED TIE',
      pillars: [
        {
          title: 'High-Speed 1-Card Duel',
          tag: 'DRAGON VS TIGER',
          description: 'One card dealt to Dragon, one to Tiger — highest rank (King high, Ace low) wins instantly with zero third-card delay.',
          visualUrl: entry.cover,
          chips: ['DRAGON 1:1', 'TIGER 1:1', '8-DECK SHOE'],
        },
        {
          title: 'Bead Plate & Big Road',
          tag: 'LIVE ASIAN ROADMAPS',
          description: 'Track Dragon/Tiger streaks, chops, and tie markers live on authentic casino Bead Plate and Big Road scoreboards.',
          visualUrl: entry.cover,
          chips: ['BEAD PLATE', 'BIG ROAD'],
        },
        {
          title: '50:1 Suited Tie Side Bet',
          tag: 'MAX WIN · 51×',
          description: 'Back standard Tie (11:1) or Suited Tie (50:1) when both sides flip the exact same rank and suit.',
          visualUrl: entry.cover,
          maxWinHighlight: '51×',
          chips: ['TIE 11:1', 'SUITED 50:1'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'dt-main', label: 'Dragon or Tiger Win', badge: '1:1', accentHex: '#ef4444', kind: 'tier', tiers: [{ label: 'Return', multiplier: 2.0, display: '1:1 (2.0×)' }] },
        { id: 'dt-tie', label: 'Exact Rank Tie', badge: '11:1', accentHex: '#10b981', kind: 'special', tiers: [{ label: 'Return', multiplier: 12.0, display: '11:1 (12×)' }] },
        { id: 'dt-stie', label: 'Exact Suited Tie', badge: '50:1', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Return', multiplier: 51.0, display: '50:1 (51×)' }] },
      ],
    }),

    'bac-bo': (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 2,
      volatilityLabel: 'Medium',
      secondaryHex: '#38bdf8',
      maxWin: '88×',
      epicBonusStamp: '88× EXTREME TIE · 98.8% RTP',
      pillars: [
        {
          title: '4-Shaker Live Dice Baccarat',
          tag: 'PLAYER VS BANKER DICE',
          description: 'Two dice shake for Player and two for Banker in dramatic sequential reveals — whichever side holds the higher 2-dice total (2–12) wins immediately.',
          visualUrl: entry.cover,
          chips: ['PLAYER 1:1', 'BANKER 1:1', '90% TIE REFUND'],
        },
        {
          title: 'Live Bead Plate & Dice Roadmaps',
          tag: 'STREAK TRACKING',
          description: 'Follow Player/Banker runs, Tie totals, and sequential shaker suspense with crisp live studio scorecards and instant rebet pacing.',
          visualUrl: entry.cover,
          chips: ['BEAD PLATE', '4 SHAKERS', '98.8% RTP'],
        },
        {
          title: '88× Matching 2 or 12 Tie',
          tag: 'MAX WIN · 88×',
          description: 'Back the Tie market for tiered payouts starting at 4× (totals 6–8), climbing through 6× and 10×, up to a massive 88× on matching 2 or 12.',
          visualUrl: entry.cover,
          maxWinHighlight: '88×',
          chips: ['TIE 4×–88×', 'MEDIUM VOL'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'bb-main', label: 'Player or Banker Win', badge: '1:1', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Win', multiplier: 2.0, display: '1:1 (2.0×)' }, { label: 'On Tie', multiplier: 0.9, display: '90% Return' }] },
        { id: 'bb-tie-mid', label: 'Tie on 6, 7, or 8', badge: '4:1', accentHex: '#10b981', kind: 'tier', tiers: [{ label: 'Total Return', multiplier: 5.0, display: '4:1 (5.0×)' }] },
        { id: 'bb-tie-hi', label: 'Tie on 4, 5, 9, or 10', badge: '6:1–10:1', accentHex: '#f59e0b', kind: 'special', tiers: [{ label: '5 or 9', multiplier: 7.0, display: '6:1 (7.0×)' }, { label: '4 or 10', multiplier: 11.0, display: '10:1 (11.0×)' }] },
        { id: 'bb-tie-ext', label: 'Tie on 3 / 11 or 2 / 12', badge: '88× MAX', accentHex: '#ef4444', kind: 'special', tiers: [{ label: '3 or 11', multiplier: 26.0, display: '25:1 (26.0×)' }, { label: '2 or 12', multiplier: 89.0, display: '88:1 (88×)' }] },
      ],
    }),

    'sky-blimp': (entry) => ({
      studioSubtitle: 'GAMPO LIVE SHOWS',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#f59e0b',
      maxWin: '50,000×',
      epicBonusStamp: '20-RUNG LADDER · 50,000×',
      pillars: [
        {
          title: '20-Rung Green Ball Ladder',
          tag: '28-BALL AIRSHIP HOPPER',
          description: 'Ascend a glowing 20-rung skyship ladder with every green ball drawn from the 28-ball neon hopper — lock in gains or climb higher after every reveal.',
          visualUrl: entry.cover,
          chips: ['19 GREEN', '8 RED', '99.5% RTP'],
        },
        {
          title: 'Golden Shield & Half Cash Out',
          tag: 'CONTINUE · TAKE HALF · TAKE ALL',
          description: 'Draw the rare Blue Shield ball to survive your next red hit and upgrade the entire payout ladder, or bank 50% Half Cash Out while riding the rest to the clouds.',
          visualUrl: entry.cover,
          chips: ['SHIELD SAVE', 'TAKE HALF', 'TAKE ALL'],
        },
        {
          title: 'Sky Blimp Altitude Summit',
          tag: 'MAX WIN · 50,000×',
          description: 'Ride the golden blimp alongside the live studio host all the way to Rung 20 for a soaring 50,000× shielded summit payout.',
          visualUrl: '/assets/games/hosts/host-gameshow-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '50,000×',
          chips: ['RUNG 20', '50,000× CAP'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Board Flight / Continue Next Draw' },
        { keys: 'Take Half', action: 'Bank 50% Now & Keep Climbing' },
        { keys: 'Take All', action: 'Settle Full Altitude Multiplier' },
        { keys: '? Guide', action: 'Open Sky Blimp Ladder & Odds Guide' },
      ],
      paytableRows: [
        { id: 'sb-early', label: 'Lower Altitude (Rungs 1–5)', badge: 'CLIMB', accentHex: '#22c55e', kind: 'tier', tiers: [{ label: 'Rung 1', multiplier: 1.2 }, { label: 'Rung 3', multiplier: 2.0 }, { label: 'Rung 5', multiplier: 3.5 }] },
        { id: 'sb-mid', label: 'Cloudline (Rungs 6–12)', badge: 'HIGH', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Rung 8', multiplier: 11.5 }, { label: 'Rung 10', multiplier: 28 }, { label: 'Rung 12', multiplier: 75 }] },
        { id: 'sb-upper', label: 'Stratosphere (Rungs 13–19)', badge: 'BOOSTED', accentHex: '#f59e0b', kind: 'special', tiers: [{ label: 'Rung 15', multiplier: 400 }, { label: 'Rung 18', multiplier: 3500 }, { label: 'Rung 19', multiplier: 9000 }] },
        { id: 'sb-summit', label: 'Rung 20 Summit (Standard / Shielded)', badge: '50,000× MAX', accentHex: '#f43f5e', kind: 'special', tiers: [{ label: 'Standard', multiplier: 18000 }, { label: 'Shielded', multiplier: 50000 }] },
      ],
    }),

    'craps-live': (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 2,
      volatilityLabel: 'Medium',
      secondaryHex: '#10b981',
      maxWin: '1,000×',
      epicBonusStamp: 'UNDERGROUND VIP · 1,000×',
      pillars: [
        {
          title: 'Come-Out & Point Puck Flow',
          tag: '36-OUTCOME TWIN DICE',
          description: 'Back Pass Line or Don’t Pass on the Come-Out roll (7/11 natural win, 2/3/12 craps), then ride established Points (4, 5, 6, 8, 9, 10) with free-odds discipline.',
          visualUrl: entry.cover,
          chips: ['PASS LINE', 'POINT PUCK', '98.6% RTP'],
        },
        {
          title: 'Place, Field & Hardways Board',
          tag: 'MULTI-MARKET FELT',
          description: 'Stack Place bets on 6 and 8 (7:6), Field one-roll hits (2×/3× on 2 & 12), Hardways (7:1–9:1), and Horn propositions simultaneously on the velvet rail.',
          visualUrl: entry.cover,
          chips: ['PLACE 6/8', 'HARDWAYS', 'FIELD 3×'],
        },
        {
          title: 'Hot Shooter Fire Streak',
          tag: 'MAX WIN · 1,000×',
          description: 'Chain consecutive unique Points with the underground studio host to ignite Fire Bonus milestones scaling all the way up to 1,000×.',
          visualUrl: '/assets/games/hosts/host-roulette-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '1,000×',
          chips: ['FIRE BONUS', '1,000× STREAK'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Roll Twin Dice Immediately' },
        { keys: 'Click Felt', action: 'Place Chips on Pass, Place, Field & Hardways' },
        { keys: 'Rebet / Clear', action: 'Repeat or Clear Active Chip Spread' },
        { keys: '? Guide', action: 'Open Underground Craps Odds & Payout Guide' },
      ],
      paytableRows: [
        { id: 'crp-pass', label: 'Pass / Don’t Pass Line', badge: '1:1', accentHex: '#10b981', kind: 'tier', tiers: [{ label: 'Win Return', multiplier: 2.0, display: '1:1 (2.0×)' }] },
        { id: 'crp-place', label: 'Place Numbers (6/8, 5/9, 4/10)', badge: '7:6–9:5', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '6 or 8', multiplier: 2.17, display: '7:6' }, { label: '5 or 9', multiplier: 2.4, display: '7:5' }, { label: '4 or 10', multiplier: 2.8, display: '9:5' }] },
        { id: 'crp-hard', label: 'Hardways & Horn Props', badge: '9:1–30:1', accentHex: '#f59e0b', kind: 'special', tiers: [{ label: 'Hard 6/8', multiplier: 10.0, display: '9:1' }, { label: 'Boxcars/Aces', multiplier: 31.0, display: '30:1' }] },
        { id: 'crp-fire', label: '6-Point Fire Bonus Streak', badge: '1,000× MAX', accentHex: '#ef4444', kind: 'special', tiers: [{ label: '4 Points', multiplier: 25 }, { label: '5 Points', multiplier: 250 }, { label: '6 Points', multiplier: 1000 }] },
      ],
    }),

    'skin-roulette': (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 2,
      volatilityLabel: 'Medium',
      secondaryHex: '#f59e0b',
      maxWin: '14×',
      epicBonusStamp: '15-TILE X14 CROWN',
      pillars: [
        {
          title: '15-Pocket Tactical Skin Tape',
          tag: '7 CT · 7 T · 1 GOLD CROWN',
          description: 'Watch a razor-sharp 15-tile CS2 skin wheel accelerate and ease onto one provably fair tile — 7 Crimson CT (2×), 7 Obsidian T (2×), and 1 Emerald Gold Crown (14×).',
          visualUrl: entry.cover,
          chips: ['CT 2×', 'T 2×', 'CROWN 14×'],
        },
        {
          title: 'Multi-Lane Chip Splits & History',
          tag: 'TRANSPARENT TAPE TELEMETRY',
          description: 'Back a single faction or hedge 2× faction lanes alongside the 14× Crown pocket while tracking the rolling 100-spin tape distribution.',
          visualUrl: entry.cover,
          chips: ['MULTI-LANE', '100-ROLL TAPE'],
        },
        {
          title: '14× Gold Crown Precision Hit',
          tag: 'MAX WIN · 14×',
          description: 'Pin the glowing Emerald Gold Crown pocket (Tile 0) with the vault host for an instant 14× tactical payout.',
          visualUrl: '/assets/games/hosts/host-vault-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '14×',
          chips: ['TILE 0', '14× CROWN'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Spin 15-Tile Skin Wheel' },
        { keys: '1 / 2 / 3', action: 'Quick-Select CT (2×), Gold Crown (14×), or T (2×)' },
        { keys: 'Turbo ⚡', action: 'Fast Tape Deceleration' },
        { keys: '? Guide', action: 'Open Skin Roulette Odds & Paytable' },
      ],
      paytableRows: [
        { id: 'sr-ct', label: 'Counter-Terrorist Lane (Tiles 1–7)', badge: '2×', accentHex: '#ef4444', kind: 'tier', tiers: [{ label: '7 / 15 Odds', multiplier: 2.0, display: '2.0×' }] },
        { id: 'sr-t', label: 'Terrorist Lane (Tiles 8–14)', badge: '2×', accentHex: '#94a3b8', kind: 'tier', tiers: [{ label: '7 / 15 Odds', multiplier: 2.0, display: '2.0×' }] },
        { id: 'sr-crown', label: 'Emerald Gold Crown (Tile 0)', badge: '14× MAX', accentHex: '#00e701', kind: 'special', tiers: [{ label: '1 / 15 Odds', multiplier: 14.0, display: '14.0×' }] },
      ],
    }),

    'crimson-empress': (entry) => ({
      studioSubtitle: 'GAMPO ANIME STUDIOS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f59e0b',
      maxWin: '10,000×',
      epicBonusStamp: 'IMPERIAL THRONE · 10,000×',
      backdropUrl: '/assets/games/slots/backdrops/crimson-empress.webp',
      paytableMode: 'slot-grid',
      pillars: [
        {
          title: 'Crimson Banner Expanding Wilds',
          tag: 'FULL-REEL SCARLET WILDS',
          description: 'Expanding Crimson Empress banners unfurl vertically across the 5×4 imperial palace reels, injecting stacked royal multipliers into every connected payline.',
          visualUrl: '/assets/games/slots/vignettes/crimson-empress-feature.webp',
          fallbackVisualUrl: entry.cover,
          chips: ['FULL REEL', 'THRONE ×', '5×4 PALACE'],
        },
        {
          title: 'Imperial Seal Free Spins',
          tag: 'STICKY ROYAL MULTIPLIERS',
          description: 'Land 3+ Imperial Seals to trigger Free Spins where expanded Crimson Wild reels lock sticky and compound multipliers up to 100×.',
          visualUrl: '/assets/games/slots/mascots/crimson-empress-wild-splash.webp',
          fallbackVisualUrl: entry.cover,
          chips: ['STICKY WILD', '×2–×100', '10 SPINS'],
        },
        {
          title: 'Empress Ren · Crimson Sovereign',
          tag: 'MAX WIN · 10,000×',
          description: 'Rule the gilded scarlet palace alongside Empress Ren as full-reel multipliers and imperial bonus sweeps surge up to 10,000×.',
          visualUrl: '/assets/games/slots/mascots/crimson-empress.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '10,000×',
          mascotName: 'Empress Ren',
          mascotTitle: 'Crimson Sovereign',
          chips: ['96.4% RTP', '10,000× CAP'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Spin Imperial Reels / Skip Count-Up' },
        { keys: 'Turbo ⚡', action: 'Fast Reel Drop & Multiplier Expansion' },
        { keys: 'Bonus Buy', action: 'Enter Imperial Seal Free Spins Directly' },
        { keys: '? Guide', action: 'Open Crimson Empress Paytable & Features' },
      ],
      paytableRows: [
        { id: 'ce-wild', label: 'Empress Expanding Wild', badge: 'WILD ×', accentHex: '#e11d48', kind: 'special', tiers: [{ label: '3×', multiplier: 2.5 }, { label: '4×', multiplier: 10 }, { label: '5×', multiplier: 50 }], note: 'Expands full reel with 2×–100× throne multiplier' },
        { id: 'ce-crown', label: 'Crimson Phoenix Crown', accentHex: '#f59e0b', kind: 'symbol', tiers: [{ label: '3×', multiplier: 1.8 }, { label: '4×', multiplier: 7.5 }, { label: '5×', multiplier: 35 }] },
        { id: 'ce-fan', label: 'Imperial Jade Fan', accentHex: '#fb7185', kind: 'symbol', tiers: [{ label: '3×', multiplier: 1.2 }, { label: '4×', multiplier: 4.5 }, { label: '5×', multiplier: 20 }] },
        { id: 'ce-cap', label: 'Imperial Throne Max Win', badge: '10,000× MAX', accentHex: '#fde047', kind: 'special', tiers: [{ label: 'Ceiling', multiplier: 10000 }] },
      ],
    }),

    'neon-siren-2099': (entry) => ({
      studioSubtitle: 'GAMPO ANIME STUDIOS',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#22d3ee',
      maxWin: '15,000×',
      epicBonusStamp: 'HYPERDRIVE · 15,000×',
      backdropUrl: '/assets/games/slots/backdrops/neon-siren-2099.webp',
      paytableMode: 'slot-grid',
      pillars: [
        {
          title: 'Synth-Wave Cascade Reels',
          tag: '6×5 CYBER TUMBLE GRID',
          description: 'Winning synth clusters detonate across Neo-Eden 2099, dropping replacement symbols and escalating the live hyperdrive multiplier chain.',
          visualUrl: '/assets/games/slots/vignettes/neon-siren-2099-feature.webp',
          fallbackVisualUrl: entry.cover,
          chips: ['6×5 GRID', 'CASCADE', 'OVERDRIVE'],
        },
        {
          title: '2099 Sonic Multiplier Surge',
          tag: 'ELECTRIC OVERDRIVE ORBS',
          description: 'Cyber Siren pulses inject 2×–500× electric wild multipliers onto the skyline grid and bank them permanently during Overdrive Free Spins.',
          visualUrl: '/assets/games/slots/mascots/neon-siren-2099-wild-splash.webp',
          fallbackVisualUrl: entry.cover,
          chips: ['×2–×500', 'PERSISTENT ×', '12 SPINS'],
        },
        {
          title: 'Aria · Neon Siren 2099',
          tag: 'MAX WIN · 15,000×',
          description: 'Amplify cyberpunk synth tumbles with Siren Aria to push hyperdrive cascades all the way to a 15,000× peak.',
          visualUrl: '/assets/games/slots/mascots/neon-siren-2099.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '15,000×',
          mascotName: 'Aria',
          mascotTitle: 'Neon Siren 2099',
          chips: ['96.5% RTP', '15,000× CAP'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Spin Skyline Grid / Fast Cascade' },
        { keys: 'Turbo ⚡', action: 'Hyperdrive Drop Velocity' },
        { keys: 'Bonus Buy', action: 'Launch 2099 Overdrive Free Spins' },
        { keys: '? Guide', action: 'Open Neon Siren 2099 Paytable & Features' },
      ],
      paytableRows: [
        { id: 'ns-wild', label: 'Sonic Overdrive Wild', badge: 'WILD ×', accentHex: '#ec4899', kind: 'special', tiers: [{ label: '3×', multiplier: 3.0 }, { label: '4×', multiplier: 12 }, { label: '5×', multiplier: 60 }], note: 'Carries 2×–500× neon frequency multipliers' },
        { id: 'ns-visor', label: 'Holo-Visor Relic', accentHex: '#22d3ee', kind: 'symbol', tiers: [{ label: '3×', multiplier: 2.0 }, { label: '4×', multiplier: 8.5 }, { label: '5×', multiplier: 40 }] },
        { id: 'ns-synth', label: 'Cyber Keytar Core', accentHex: '#a855f7', kind: 'symbol', tiers: [{ label: '3×', multiplier: 1.4 }, { label: '4×', multiplier: 5.0 }, { label: '5×', multiplier: 24 }] },
        { id: 'ns-cap', label: '2099 Hyperdrive Ceiling', badge: '15,000× MAX', accentHex: '#fde047', kind: 'special', tiers: [{ label: 'Ceiling', multiplier: 15000 }] },
      ],
    }),

    'lightning-plinko': (entry) => ({
      studioSubtitle: 'GAMPO LIVE SHOWS',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#facc15',
      maxWin: '2,500×',
      epicBonusStamp: '50× BUMPER · 2,500×',
      pillars: [
        {
          title: 'Electric 12/16-Row Peg Pyramid',
          tag: 'LOW · MEDIUM · HIGH RISK',
          description: 'Drop 1, 5, or 10 glowing energy spheres down a calibrated 12- or 16-row Plinko pyramid with steep outer-edge multiplier pockets up to 477.5× base.',
          visualUrl: entry.cover,
          chips: ['12 / 16 ROWS', '1·5·10 BURST', '97.2% RTP'],
        },
        {
          title: 'Live 2×–50× Lightning Bumper Pegs',
          tag: '3–5 CHARGED PEGS EVERY DROP',
          description: 'Before every drop, 3 to 5 pyramid pegs ignite with 2×, 3×, 5×, 10×, 25×, or 50× Lightning Bumpers — every bumper strike multiplies your final pocket payout!',
          visualUrl: entry.cover,
          chips: ['2×–50× PEGS', 'ARC STACK', 'AUTO PLAY'],
        },
        {
          title: '2,500× Charged Edge Strike',
          tag: 'MAX WIN · 2,500×',
          description: 'Ricochet through charged Lightning Bumpers into the outer High-Risk corner bin with the studio host for an electrifying 2,500× strike.',
          visualUrl: '/assets/games/hosts/host-gameshow-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '2,500×',
          chips: ['BUMPER × BIN', '2,500× CAP'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Drop Lightning Ball / Burst' },
        { keys: '12 / 16 Rows', action: 'Switch Pyramid Depth & Edge Payouts' },
        { keys: 'Risk Mode', action: 'Toggle Low, Medium, or High Volatility Bins' },
        { keys: '? Guide', action: 'Open Lightning Plinko Bumper & Bin Guide' },
      ],
      paytableRows: [
        { id: 'lp-low', label: '16-Row Low Risk Edge Pocket', badge: 'LOW', accentHex: '#22c55e', kind: 'tier', tiers: [{ label: 'Center', multiplier: 0.23 }, { label: 'Edge Bin', multiplier: 7.4 }] },
        { id: 'lp-med', label: '16-Row Medium Risk Edge Pocket', badge: 'MED', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Outer 2', multiplier: 19.23 }, { label: 'Edge Bin', multiplier: 51.58 }] },
        { id: 'lp-high', label: '16-Row High Risk Edge Pocket', badge: 'HIGH', accentHex: '#f59e0b', kind: 'special', tiers: [{ label: 'Outer 2', multiplier: 62.07 }, { label: 'Edge Bin', multiplier: 477.5 }] },
        { id: 'lp-bolt', label: 'Lightning Bumper Pegs + Cap', badge: '2,500× MAX', accentHex: '#facc15', kind: 'special', tiers: [{ label: 'Bumpers', multiplier: 50, display: '2×–50×' }, { label: 'Max Strike', multiplier: 2500 }] },
      ],
    }),

    'speed-blackjack': (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 1,
      volatilityLabel: 'Low',
      secondaryHex: '#00e701',
      maxWin: '101×',
      epicBonusStamp: 'VIP 3:2 · 100× SIDE BETS',
      pillars: [
        {
          title: 'Hyper-Velocity 3:2 VIP Blackjack',
          tag: '1-DECK OR 6-DECK SHOE',
          description: 'Deal rapid-fire VIP hands with classic 3:2 natural Blackjack payouts, instant Hit, Stand, Double Down, and Split decisions at 98.5% base RTP.',
          visualUrl: entry.cover,
          chips: ['3:2 PAYOUT', '1D / 6D SHOE', '98.5% RTP'],
        },
        {
          title: 'Perfect Pairs, 21+3 & Hot 3 Side Bets',
          tag: 'THREE LIVE SIDE MARKETS',
          description: 'Stack optional Perfect Pairs (up to 25:1), 21+3 Poker hands (up to 100:1 Suited Trips), and Hot 3 combos (up to 100:1 Triple 7s) on every deal.',
          visualUrl: entry.cover,
          chips: ['PAIRS 25×', '21+3 100×', 'HOT 3 100×'],
        },
        {
          title: 'VIP Salon Dealer Pace',
          tag: 'MAX WIN · 101×',
          description: 'Glide through consecutive turbo hands with the GamPo VIP Blackjack host, chaining naturals and 100:1 side-bet hits cleanly.',
          visualUrl: '/assets/games/hosts/host-blackjack-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '101×',
          chips: ['TURBO DEAL', '100:1 SIDE HIT'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Deal Hand / Quick Rebet' },
        { keys: 'H / S / D', action: 'Hit, Stand, or Double Down' },
        { keys: 'Side Bets', action: 'Click Perfect Pairs, 21+3, or Hot 3 Circles' },
        { keys: '? Guide', action: 'Open Speed Blackjack Rules & Side Bet Paytable' },
      ],
      paytableRows: [
        { id: 'sbj-main', label: 'Standard Win / Natural Blackjack', badge: '3:2', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Win', multiplier: 2.0, display: '1:1 (2.0×)' }, { label: 'Blackjack', multiplier: 2.5, display: '3:2 (2.5×)' }] },
        { id: 'sbj-pp', label: 'Perfect Pairs Side Bet', badge: '25:1', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Mixed', multiplier: 7, display: '6:1' }, { label: 'Colored', multiplier: 13, display: '12:1' }, { label: 'Perfect', multiplier: 26, display: '25:1' }] },
        { id: 'sbj-213', label: '21+3 Poker Side Bet', badge: '100:1', accentHex: '#f59e0b', kind: 'special', tiers: [{ label: 'Flush/Str', multiplier: 11, display: '5:1–10:1' }, { label: 'Str Flush', multiplier: 41, display: '40:1' }, { label: 'Suited Trips', multiplier: 101, display: '100:1' }] },
        { id: 'sbj-hot3', label: 'Hot 3 (2-Card + Dealer Upcard)', badge: '100:1 MAX', accentHex: '#ef4444', kind: 'special', tiers: [{ label: 'Total 20/21', multiplier: 5, display: '2:1–4:1' }, { label: 'Suited 21', multiplier: 21, display: '20:1' }, { label: 'Triple 7s', multiplier: 101, display: '100:1' }] },
      ],
    }),

    'astral-valkyrie': (entry) => ({
      studioSubtitle: 'GAMPO ANIME STUDIOS',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#38bdf8',
      maxWin: '12,500×',
      epicBonusStamp: 'ECLIPSE FRAMES · 12,500×',
      backdropUrl: '/assets/games/slots/backdrops/astral-valkyrie.webp',
      paytableMode: 'slot-grid',
      pillars: [
        {
          title: 'Cosmic Eclipse Frames',
          tag: '5×4 STARLIGHT FRAME GRID',
          description: 'Landed Starlight Wilds etch glowing Cosmic Eclipse Frames across the 5×4 reel set that lock and level up multipliers with every repeat strike.',
          visualUrl: '/assets/games/slots/vignettes/astral-valkyrie-feature.webp',
          fallbackVisualUrl: '/assets/games/slots/astral/astral-valkyrie-hero.webp',
          chips: ['5×4 REELS', 'STICKY FRAMES', '12,500×'],
        },
        {
          title: 'Eclipse Resonance Free Spins',
          tag: 'FULL-REEL SOLAR BURSTS',
          description: 'Trigger 3+ Celestial Bonus orbs to enter Free Spins where all active Eclipse Frames persist and ignite into expanding multiplier wilds.',
          visualUrl: '/assets/games/slots/mascots/astral-valkyrie-wild-splash.webp',
          fallbackVisualUrl: '/assets/games/slots/astral/astral-valkyrie-wild.webp',
          chips: ['FRAME ×', 'SOLAR BURST', '10 SPINS'],
        },
        {
          title: 'Astraea · Astral Valkyrie',
          tag: 'MAX WIN · 12,500×',
          description: 'Ascend through the eclipse rift with Astraea as charged cosmic frames converge toward a 12,500× celestial sweep.',
          visualUrl: '/assets/games/slots/mascots/astral-valkyrie.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '12,500×',
          mascotName: 'Astraea',
          mascotTitle: 'Astral Valkyrie',
          chips: ['96.4% RTP', '12,500× CAP'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Spin 5×4 Cosmic Reels / Skip Count-Up' },
        { keys: 'Turbo ⚡', action: 'Fast Starlight Drop & Frame Lock' },
        { keys: 'Bonus Buy', action: 'Jump Straight Into Eclipse Free Spins' },
        { keys: '? Guide', action: 'Open Astral Valkyrie Paytable & Frames Guide' },
      ],
      paytableRows: [
        { id: 'av-wild', label: 'Eclipse Valkyrie Wild', badge: 'WILD ×', iconUrl: '/assets/games/slots/astral/astral-valkyrie-wild.webp', accentHex: '#c084fc', kind: 'special', tiers: [{ label: '3×', multiplier: 2.5 }, { label: '4×', multiplier: 10 }, { label: '5×', multiplier: 50 }], note: 'Etches or upgrades a Cosmic Eclipse Frame multiplier' },
        { id: 'av-hero', label: 'Starlight Valkyrie Crest', iconUrl: '/assets/games/slots/astral/astral-valkyrie-hero.webp', accentHex: '#a855f7', kind: 'symbol', tiers: [{ label: '3×', multiplier: 2.0 }, { label: '4×', multiplier: 8.5 }, { label: '5×', multiplier: 40 }] },
        { id: 'av-mid1', label: 'Astral Halberd Relic', iconUrl: '/assets/games/slots/astral/astral-valkyrie-mid1.webp', accentHex: '#38bdf8', kind: 'symbol', tiers: [{ label: '3×', multiplier: 1.4 }, { label: '4×', multiplier: 5.5 }, { label: '5×', multiplier: 24 }] },
        { id: 'av-mid2', label: 'Celestial Compass', iconUrl: '/assets/games/slots/astral/astral-valkyrie-mid2.webp', accentHex: '#f5c451', kind: 'symbol', tiers: [{ label: '3×', multiplier: 1.1 }, { label: '4×', multiplier: 4.0 }, { label: '5×', multiplier: 18 }] },
        { id: 'av-bonus', label: 'Solar Eclipse Scatter', badge: 'BONUS', iconUrl: '/assets/games/slots/astral/astral-valkyrie-bonus.webp', accentHex: '#fde047', kind: 'special', tiers: [{ label: '3×', multiplier: 3 }, { label: '4×', multiplier: 15 }, { label: '5×', multiplier: 100 }], note: '3+ unlocks Eclipse Resonance Free Spins up to 12,500×' },
      ],
    }),

    'sakura-phantom': (entry) => ({
      studioSubtitle: 'GAMPO ANIME STUDIOS',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#f472b6',
      maxWin: '15,000×',
      epicBonusStamp: 'BLOOD MOON xWAYS · 15,000×',
      backdropUrl: '/assets/games/slots/backdrops/sakura-phantom.webp',
      paytableMode: 'slot-grid',
      pillars: [
        {
          title: 'Blood Moon xWays 6×4 Reels',
          tag: 'EXPANDING WAYS ENGINE',
          description: 'Blood Moon xWays icons split individual cells into 2 to 4 stacked matching symbols across 6×4 reels, multiplying active ways to win on every spin.',
          visualUrl: '/assets/games/slots/vignettes/sakura-phantom-feature.webp',
          fallbackVisualUrl: '/assets/games/slots/sakura/sakura-phantom-hero.webp',
          chips: ['6×4 REELS', 'xWAYS SPLIT', '15,000×'],
        },
        {
          title: 'Crimson Petal Slash Multipliers',
          tag: 'PHANTOM SHRINE FREE SPINS',
          description: 'Trigger 3+ Blood Moon Torii scatters to unleash phantom blade slashes that lock xWays heights and escalate win multipliers throughout Free Spins.',
          visualUrl: '/assets/games/slots/mascots/sakura-phantom-wild-splash.webp',
          fallbackVisualUrl: '/assets/games/slots/sakura/sakura-phantom-wild.webp',
          chips: ['xWAYS 2–4×', 'SLASH MULT', '12 SPINS'],
        },
        {
          title: 'Kurenai · Sakura Phantom',
          tag: 'MAX WIN · 15,000×',
          description: 'Step beneath the crimson moon with Kurenai as expanding xWays petal reels and phantom wild slashes surge up to 15,000×.',
          visualUrl: '/assets/games/slots/mascots/sakura-phantom.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '15,000×',
          mascotName: 'Kurenai',
          mascotTitle: 'Sakura Phantom',
          chips: ['96.5% RTP', '15,000× CAP'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Spin 6×4 xWays Reels / Fast Cascade' },
        { keys: 'Turbo ⚡', action: 'Razor-Fast Petal Split Velocity' },
        { keys: 'Bonus Buy', action: 'Launch Blood Moon Shrine Free Spins' },
        { keys: '? Guide', action: 'Open Sakura Phantom Paytable & xWays Guide' },
      ],
      paytableRows: [
        { id: 'sp-wild', label: 'Phantom Katana Wild', badge: 'WILD ×', iconUrl: '/assets/games/slots/sakura/sakura-phantom-wild.webp', accentHex: '#f43f5e', kind: 'special', tiers: [{ label: '3×', multiplier: 3.0 }, { label: '4×', multiplier: 12 }, { label: '5×', multiplier: 30 }, { label: '6×', multiplier: 65 }], note: 'Carves crimson slash multipliers across split ways' },
        { id: 'sp-hero', label: 'Sakura Mask Emblem', iconUrl: '/assets/games/slots/sakura/sakura-phantom-hero.webp', accentHex: '#fb7185', kind: 'symbol', tiers: [{ label: '3×', multiplier: 2.2 }, { label: '4×', multiplier: 9.0 }, { label: '5×', multiplier: 22 }, { label: '6×', multiplier: 48 }] },
        { id: 'sp-mid1', label: 'Blood Moon Fan', iconUrl: '/assets/games/slots/sakura/sakura-phantom-mid1.webp', accentHex: '#f472b6', kind: 'symbol', tiers: [{ label: '3×', multiplier: 1.5 }, { label: '4×', multiplier: 6.0 }, { label: '5×', multiplier: 15 }, { label: '6×', multiplier: 32 }] },
        { id: 'sp-mid2', label: 'Crimson Lantern', iconUrl: '/assets/games/slots/sakura/sakura-phantom-mid2.webp', accentHex: '#fda4af', kind: 'symbol', tiers: [{ label: '3×', multiplier: 1.1 }, { label: '4×', multiplier: 4.2 }, { label: '5×', multiplier: 11 }, { label: '6×', multiplier: 24 }] },
        { id: 'sp-bonus', label: 'Blood Moon Scatter', badge: 'xWAYS FS', iconUrl: '/assets/games/slots/sakura/sakura-phantom-bonus.webp', accentHex: '#fde047', kind: 'special', tiers: [{ label: '3×', multiplier: 3 }, { label: '4×', multiplier: 15 }, { label: '5×', multiplier: 50 }, { label: '6×', multiplier: 150 }], note: '3+ launches Blood Moon xWays Free Spins up to 15,000×' },
      ],
    }),

    'metro-roll': (entry) => ({
      studioSubtitle: 'GAMPO LIVE SHOWS',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#22d3ee',
      maxWin: '2,500×',
      epicBonusStamp: 'NEON CITY BOARD · 2,500×',
      pillars: [
        {
          title: '54-Segment Neon Money Wheel',
          tag: '1× · 2× · 5× · 10× · CHANCE',
          description: 'Place Virtual GC chips across seven live wheel markets — instant number hits, 25:1 Chance multiplier carries (3×–10×), and 2-Roll or 4-Roll city triggers.',
          visualUrl: entry.cover,
          chips: ['54 SEGMENTS', 'CHANCE 10×', '96.3% RTP'],
        },
        {
          title: '24-Tile Neon City Dice Bonus Board',
          tag: '2 ROLLS · 4 ROLLS · PASS GO 2×',
          description: 'Enter the glowing 7×7 perimeter city grid with twin dice — roll doubles for bonus rolls, build neon skyscrapers, double all properties on GO, and target Metro Citadel (500×).',
          visualUrl: entry.cover,
          chips: ['24 TILES', 'DOUBLES +1', 'GO 2× DOUBLE'],
        },
        {
          title: '2,500× Neon Skyline Jackpot',
          tag: 'MAX WIN · 2,500×',
          description: 'Chain Chance wheel carry multipliers into a multi-lap 4-Roll Neon City bonus alongside the live studio host for towering payouts up to 2,500×.',
          visualUrl: '/assets/games/hosts/host-gameshow-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '2,500×',
          chips: ['4-ROLL BONUS', '2,500× CAP'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Spin Neon Wheel / Roll Twin Bonus Dice' },
        { keys: 'Chip Tray', action: 'Place Virtual GC Chips on 1×, 2×, 5×, 10×, Chance, 2R, or 4R' },
        { keys: 'Bonus Buy', action: 'Jump Straight Into 2-Roll or 4-Roll Neon City Board' },
        { keys: '? Guide', action: 'Open Metro Roll Live Wheel & City Board Paytable' },
      ],
      paytableRows: [
        { id: 'mr-num', label: 'Number Spots (1× / 2× / 5× / 10×)', badge: 'WHEEL', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '1× / 2×', multiplier: 2, display: '1:1–2:1' }, { label: '5×', multiplier: 6, display: '5:1' }, { label: '10×', multiplier: 11, display: '10:1' }] },
        { id: 'mr-chance', label: 'Chance Card Segment (2 Slices)', badge: '25:1 + BOOST', accentHex: '#f59e0b', kind: 'special', tiers: [{ label: 'Direct Hit', multiplier: 26, display: '25:1' }, { label: 'Next Carry', multiplier: 10, display: '3×–10×' }] },
        { id: 'mr-rolls', label: '2 Rolls / 4 Rolls Neon City Bonus', badge: '24 TILES', accentHex: '#ec4899', kind: 'special', tiers: [{ label: '2 Rolls', multiplier: 150, display: '3 Slices' }, { label: '4 Rolls', multiplier: 500, display: '1 Slice · Citadel 500×' }] },
        { id: 'mr-cap', label: 'Boosted Neon City Ceiling', badge: '2,500× MAX', accentHex: '#facc15', kind: 'special', tiers: [{ label: 'GO 2× + Carry', multiplier: 2500 }] },
      ],
    }),

    'case-battles': (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f59e0b',
      maxWin: '1,000×',
      epicBonusStamp: 'PVP CS2 ARENA · 1,000×',
      pillars: [
        {
          title: 'Multi-Lane CS2 Case Unboxings',
          tag: '1v1 · 2v2 TEAMS · 4-WAY FFA',
          description: 'Queue 1 to 6 CS2 Arena cases and watch synchronized PixiJS skin reels spin side-by-side against KestrelBot, ViperBot, and FrostBot.',
          visualUrl: entry.cover,
          chips: ['1v1 DUEL', '2v2 TEAMS', '4-WAY FFA'],
        },
        {
          title: 'Standard, Crazy & Terminal Rules',
          tag: 'THREE PVP BATTLE MODES',
          description: 'Play Standard (highest total wins), Crazy (inverted lowest total sweeps), or Terminal (only the final case pull decides the whole pot).',
          visualUrl: entry.cover,
          chips: ['STANDARD', 'CRAZY LOW', 'TERMINAL'],
        },
        {
          title: 'Winner-Takes-All Virtual GC Pot',
          tag: 'MAX WIN · 1,000×',
          description: 'Land Extraordinary Gold Knives or Covert rifles in 4-Way battles to sweep every contender’s combined Virtual GC unboxing pot up to 1,000×.',
          visualUrl: '/assets/games/hosts/host-vault-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '1,000×',
          chips: ['95.8% RTP', 'FULL POT SWEEP'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Launch Battle / Advance Next Case Round' },
        { keys: 'Format & Mode', action: 'Switch 1v1, 2v2, 4-Way & Standard / Crazy / Terminal' },
        { keys: 'Case Cart', action: 'Add or Clear 1–6 CS2 Arena Cases Before Starting' },
        { keys: '? Guide', action: 'Open CS2 Case Battles Rules & Rarity Tiers' },
      ],
      paytableRows: [
        { id: 'cb-low', label: 'Mil-Spec & Restricted Skin Pulls', badge: 'BASE', accentHex: '#4b69ff', kind: 'tier', tiers: [{ label: 'Mil-Spec', multiplier: 0.35, display: '0.35×' }, { label: 'Restricted', multiplier: 0.85, display: '0.85×' }] },
        { id: 'cb-mid', label: 'Classified & Covert Rifle Drops', badge: 'COVERT', accentHex: '#eb4b4b', kind: 'tier', tiers: [{ label: 'Classified', multiplier: 2.0 }, { label: 'Covert', multiplier: 5.0 }] },
        { id: 'cb-gold', label: 'Extraordinary Gold Knife / Gloves', badge: 'GOLD ★', accentHex: '#e4ae39', kind: 'special', tiers: [{ label: 'Rare Gold', multiplier: 25, display: '7×–250×' }] },
        { id: 'cb-pot', label: '4-Way Multi-Round Pot Sweep', badge: '1,000× MAX', accentHex: '#00e701', kind: 'special', tiers: [{ label: 'Arena Ceiling', multiplier: 1000 }] },
      ],
    }),

    poker: (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 3,
      volatilityLabel: 'Medium',
      secondaryHex: '#00e701',
      maxWin: '100×',
      epicBonusStamp: 'GTO HAND LAB · 100×',
      pillars: [
        {
          title: 'Table Poker & GTO Studio',
          tag: '5-CARD SHOWDOWN',
          description: 'Evaluate hole cards, community flops, and betting lines across clean hand-strength readouts and fair deck draws.',
          visualUrl: entry.cover,
          chips: ['ANTE', 'PLAY', 'BONUS'],
        },
        {
          title: 'Hand-Ranking Pay Escalator',
          tag: 'PAIR TO ROYAL FLUSH',
          description: 'From Straight and Flush pops up to Four of a Kind, Straight Flush, and a 100× Royal Flush showdown.',
          visualUrl: entry.cover,
          chips: ['STRAIGHT', 'FLUSH', 'ROYAL 100×'],
        },
        {
          title: 'Real-Time Equity Awareness',
          tag: 'MAX WIN · 100×',
          description: 'Sharpen fold/call/raise instincts with 99.0% optimal RTP Virtual GC table action and instant hand breakdown.',
          visualUrl: entry.cover,
          maxWinHighlight: '100×',
          chips: ['99% RTP', 'INSTANT RANK'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'pk-rf', label: 'Royal Flush', badge: 'TOP HAND', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Bonus', multiplier: 100 }] },
        { id: 'pk-sf', label: 'Straight Flush / Quads', accentHex: '#a855f7', kind: 'tier', tiers: [{ label: 'Str. Flush', multiplier: 50 }, { label: 'Four of a Kind', multiplier: 20 }] },
        { id: 'pk-fh', label: 'Full House / Flush / Straight', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Full House', multiplier: 7 }, { label: 'Flush', multiplier: 5 }, { label: 'Straight', multiplier: 4 }] },
      ],
    }),

    videopoker: (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 2,
      volatilityLabel: 'Medium',
      secondaryHex: '#38bdf8',
      maxWin: '800×',
      epicBonusStamp: '800× ROYAL FLUSH',
      pillars: [
        {
          title: 'Jacks or Better 5-Card Draw',
          tag: 'HOLD & DRAW ONCE',
          description: 'Inspect your 5 dealt cards, lock the strongest keepers with one click, and replace discards from the remaining 47-card deck.',
          visualUrl: entry.cover,
          chips: ['HOLD 1–5', '1 DRAW', '98% RTP'],
        },
        {
          title: 'Optimal Strategy Advisor',
          tag: 'EV HOLD HINTS',
          description: 'Compare intuitive holds against mathematically optimal Video Poker hold charts to master every draw combination.',
          visualUrl: entry.cover,
          chips: ['JACKS+', 'TWO PAIR', 'FULL HOUSE'],
        },
        {
          title: '800× Royal Flush Crown',
          tag: 'MAX WIN · 800×',
          description: 'Connect 10-J-Q-K-A of the same suit for the legendary 800× top payout on full-coin draw rounds.',
          visualUrl: entry.cover,
          maxWinHighlight: '800×',
          chips: ['800× ROYAL', '50× STR FLUSH'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Deal / Draw Replacement Cards' },
        { keys: '1 – 5', action: 'Toggle Hold on Cards 1 through 5' },
        { keys: 'Turbo ⚡', action: 'Fast Card Flip Velocity' },
      ],
      paytableRows: [
        { id: 'vp-rf', label: 'Royal Flush', badge: '800×', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Payout', multiplier: 800 }] },
        { id: 'vp-sf', label: 'Straight Flush / 4 of a Kind', accentHex: '#a855f7', kind: 'tier', tiers: [{ label: 'Str. Flush', multiplier: 50 }, { label: '4 of a Kind', multiplier: 25 }] },
        { id: 'vp-fh', label: 'Full House / Flush / Straight', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Full House', multiplier: 9 }, { label: 'Flush', multiplier: 6 }, { label: 'Straight', multiplier: 4 }] },
        { id: 'vp-low', label: '3 of a Kind / Two Pair / Jacks+', accentHex: '#22c55e', kind: 'tier', tiers: [{ label: 'Trips', multiplier: 3 }, { label: 'Two Pair', multiplier: 2 }, { label: 'Jacks+', multiplier: 1 }] },
      ],
    }),

    war: (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 2,
      volatilityLabel: 'Medium',
      secondaryHex: '#f59e0b',
      maxWin: '11×',
      epicBonusStamp: 'GO TO WAR · 10:1 TIE',
      pillars: [
        {
          title: 'Single-Card High Rank Battle',
          tag: 'ACE HIGH SHOWDOWN',
          description: 'Player and Dealer each flip one card from the shoe — higher card wins 1:1 immediately.',
          visualUrl: entry.cover,
          chips: ['1:1 WIN', 'ACE HIGH'],
        },
        {
          title: 'Go To War Tie Escalation',
          tag: 'WAR OR SURRENDER',
          description: 'Equal ranks let you Surrender half or Go to War with a matched stake — win the War flip for bonus return.',
          visualUrl: entry.cover,
          chips: ['GO TO WAR', 'SURRENDER'],
        },
        {
          title: '10:1 Tie Side Bet',
          tag: 'MAX WIN · 11×',
          description: 'Back the optional Tie side spot to cash 10:1 (11× total return) whenever both cards match rank.',
          visualUrl: entry.cover,
          maxWinHighlight: '11×',
          chips: ['TIE 10:1', 'INSTANT PACE'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'war-win', label: 'Higher Card Win', badge: '1:1', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Return', multiplier: 2.0 }] },
        { id: 'war-tie', label: 'Tie Side Bet', badge: '10:1', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Return', multiplier: 11.0 }] },
      ],
    }),

    sicbo: (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#ef4444',
      maxWin: '181×',
      epicBonusStamp: '180:1 SPECIFIC TRIPLE',
      pillars: [
        {
          title: 'Three-Dice 216-Combo Shaker',
          tag: 'SMALL · BIG · SUMS',
          description: 'Three independent dice roll 216 ordered outcomes — combine steady Small/Big bets with targeted total sums (4 through 17).',
          visualUrl: entry.cover,
          chips: ['SMALL 4–10', 'BIG 11–17', '216 ROLLS'],
        },
        {
          title: 'Precision Doubles & Pairs',
          tag: 'UP TO 60:1 SUMS',
          description: 'Cover specific two-dice combinations (5:1), matching doubles (10:1), or rare edge totals like 4 and 17 paying 60:1.',
          visualUrl: entry.cover,
          chips: ['PAIR 5:1', 'DOUBLE 10:1', 'SUM 4/17 60:1'],
        },
        {
          title: 'Specific Triple Jackpot',
          tag: 'MAX WIN · 181×',
          description: 'Nail an exact matching triple across all three dice (e.g. 6-6-6) to land the massive 180:1 table payout.',
          visualUrl: entry.cover,
          maxWinHighlight: '181×',
          chips: ['ANY TRIPLE 30:1', 'EXACT 180:1'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'sb-big', label: 'Small (4–10) / Big (11–17)', badge: '1:1', accentHex: '#22c55e', kind: 'tier', tiers: [{ label: 'Return', multiplier: 2 }] },
        { id: 'sb-sum', label: 'Total Sums (4/17 down to 9/12)', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '9 or 12', multiplier: 7 }, { label: '6 or 15', multiplier: 18 }, { label: '4 or 17', multiplier: 61 }] },
        { id: 'sb-tri', label: 'Any Triple / Specific Triple', badge: '180:1', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Any Triple', multiplier: 31 }, { label: 'Exact Triple', multiplier: 181 }] },
      ],
    }),

    roulette: (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 3,
      volatilityLabel: 'Medium',
      secondaryHex: '#00e701',
      maxWin: '36×',
      epicBonusStamp: 'EUROPEAN SINGLE-ZERO',
      pillars: [
        {
          title: '37-Pocket European Wheel',
          tag: '97.3% SINGLE-ZERO RTP',
          description: 'Spin the classic single-zero European wheel with lower house edge than double-zero tables and crisp ball physics.',
          visualUrl: entry.cover,
          chips: ['SINGLE ZERO', '97.3% RTP'],
        },
        {
          title: 'Inside & Outside Chip Matrix',
          tag: 'STRAIGHT TO EVEN-MONEY',
          description: 'Stack straight numbers (35:1), splits (17:1), corners (8:1), dozens (2:1), and Red/Black or Odd/Even (1:1) freely.',
          visualUrl: entry.cover,
          chips: ['35:1 STRAIGHT', '17:1 SPLIT', '2:1 DOZEN'],
        },
        {
          title: 'Quick Rebet & 2× Double',
          tag: 'MAX WIN · 36×',
          description: 'Repeat your entire chip spread with one keypress and track hot/cold numbers in real time.',
          visualUrl: entry.cover,
          maxWinHighlight: '36×',
          chips: ['REBET', '2× DOUBLE'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'rt-str', label: 'Straight-Up Single Number', badge: '35:1', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Return', multiplier: 36 }] },
        { id: 'rt-in', label: 'Split / Street / Corner', accentHex: '#ef4444', kind: 'tier', tiers: [{ label: 'Split', multiplier: 18 }, { label: 'Street', multiplier: 12 }, { label: 'Corner', multiplier: 9 }] },
        { id: 'rt-out', label: 'Dozen-Column / Red-Black', accentHex: '#22c55e', kind: 'tier', tiers: [{ label: 'Dozen/Col', multiplier: 3 }, { label: 'Even-Money', multiplier: 2 }] },
      ],
    }),

    // -----------------------------------------------------------------------
    // GAMPO ORIGINALS & ARCADE (25)
    // -----------------------------------------------------------------------
    crash: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#00e701',
      maxWin: '1,000×',
      epicBonusStamp: '98% RTP · LIVE CURVE',
      pillars: [
        {
          title: 'Exponential Multiplier Climb',
          tag: '98% RTP ORIGINAL',
          description: 'Watch the multiplier launch from 1.00× along a smooth exponential curve toward a provably fair stop point.',
          visualUrl: entry.cover,
          chips: ['1.00× → 1,000×', '98% RTP'],
        },
        {
          title: 'Manual or Auto Cash-Out',
          tag: 'PRECISION EXIT TIMING',
          description: 'Press Spacebar to eject on instinct or pre-set an exact Auto Cash-Out multiplier to execute disciplined risk profiles.',
          visualUrl: entry.cover,
          chips: ['SPACE EXIT', 'AUTO TARGET'],
        },
        {
          title: 'Transparent Curve Survival',
          tag: 'MAX WIN · 1,000×',
          description: 'Compare early high-survival exits (1.5×–2×) against rare stratospheric moonshots up to 1,000×.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['PROVABLY FAIR', 'HISTORY'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Launch Round / Cash Out Live' },
        { keys: 'Auto Target', action: 'Set Automatic Cash-Out Multiplier' },
        { keys: 'Turbo ⚡', action: 'Faster Round Turnaround' },
      ],
      paytableRows: [
        { id: 'cr-low', label: 'Conservative Target (~49%–65%)', accentHex: '#00e701', kind: 'tier', tiers: [{ label: '1.5×', multiplier: 1.5 }, { label: '2.0×', multiplier: 2.0 }] },
        { id: 'cr-mid', label: 'Mid-Flight Target (~10%–20%)', accentHex: '#f5c451', kind: 'tier', tiers: [{ label: '5.0×', multiplier: 5.0 }, { label: '10×', multiplier: 10 }] },
        { id: 'cr-moon', label: 'Moonshot Ceiling', badge: 'MOON', accentHex: '#ef4444', kind: 'special', tiers: [{ label: '100×', multiplier: 100 }, { label: '1,000×', multiplier: 1000 }] },
      ],
    }),

    limbo: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#38bdf8',
      maxWin: '10,000×',
      epicBonusStamp: 'INSTANT 10,000× TARGET',
      pillars: [
        {
          title: 'Pick Any Target Multiplier',
          tag: '1.01× TO 10,000×',
          description: 'Dial in your exact target multiplier — if the provably fair roll meets or exceeds your target, you win instantly.',
          visualUrl: entry.cover,
          chips: ['1.5×', '10×', '100×', '10,000×'],
        },
        {
          title: 'Exact Win-Chance Readout',
          tag: 'PURE INVERSE CURVE',
          description: 'See the exact mathematical hit probability update live as you slide between high-hit grinds and huge tail hunts.',
          visualUrl: entry.cover,
          chips: ['LIVE ODDS', '97% RTP'],
        },
        {
          title: 'Zero-Delay Auto-Play Engine',
          tag: 'MAX WIN · 10,000×',
          description: 'Run single Spacebar snaps or rapid Auto-Strategy runs across thousands of instant rolls.',
          visualUrl: entry.cover,
          maxWinHighlight: '10,000×',
          chips: ['AUTO STRATEGY', 'TURBO'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'lm-2', label: '2× Target (~48.5% Win)', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Target', multiplier: 2 }] },
        { id: 'lm-10', label: '10× Target (~9.7% Win)', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Target', multiplier: 10 }] },
        { id: 'lm-100', label: '100× to 10,000× Hunt', badge: 'MAX', accentHex: '#f5c451', kind: 'special', tiers: [{ label: '100×', multiplier: 100 }, { label: '10,000×', multiplier: 10000 }] },
      ],
    }),

    dice: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 2,
      volatilityLabel: 'Medium',
      secondaryHex: '#00e701',
      maxWin: '97×',
      epicBonusStamp: 'PRECISION SLIDER LAB',
      pillars: [
        {
          title: '0.00–100.00 Threshold Slider',
          tag: 'ROLL OVER OR UNDER',
          description: 'Slide your target anywhere from 2% to 98% win chance and flip Roll Over / Roll Under with a single click.',
          visualUrl: entry.cover,
          chips: ['ROLL OVER', 'ROLL UNDER', '97% RTP'],
        },
        {
          title: 'Instant Multiplier Scaling',
          tag: '1.01× TO 97×',
          description: 'Watch payout multipliers and win percentages trade off transparently on every tick of the neon probability bar.',
          visualUrl: entry.cover,
          chips: ['1.01×', '2.00×', '48.5×', '97×'],
        },
        {
          title: 'Auto Strategy Lab Ready',
          tag: 'MAX WIN · 97×',
          description: 'Test Martingale, Paroli, or custom stop-profit conditions cleanly in the integrated Auto Strategy panel.',
          visualUrl: entry.cover,
          maxWinHighlight: '97×',
          chips: ['SHIFT+SPACE FLIP', 'AUTO LAB'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Roll Dice Immediately' },
        { keys: 'Shift + Space', action: 'Flip Roll Over / Roll Under' },
        { keys: 'Turbo ⚡', action: 'Instant Needle Snap' },
      ],
      paytableRows: [
        { id: 'dc-75', label: '75% Win Chance (Low Risk)', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Multiplier', multiplier: 1.29 }] },
        { id: 'dc-50', label: '50% Win Chance (Classic)', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Multiplier', multiplier: 1.94 }] },
        { id: 'dc-1', label: '1% Sniper Roll', badge: 'SNIPER', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Multiplier', multiplier: 97 }] },
      ],
    }),

    mines: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#00e701',
      maxWin: '5,000×',
      epicBonusStamp: '5×5 GEM COMBINATORICS',
      pillars: [
        {
          title: '25-Tile Hidden Minefield',
          tag: '1 TO 24 MINES',
          description: 'Configure your risk density from 1 gentle mine up to 24 lethal mines across a crisp 5×5 obsidian grid.',
          visualUrl: entry.cover,
          chips: ['1 MINE', '3 MINES', '10 MINES', '24 MINES'],
        },
        {
          title: 'Compounding Gem Multipliers',
          tag: 'WITHOUT REPLACEMENT',
          description: 'Every emerald gem revealed increases the next tile’s multiplier based on exact remaining safe-cell combinatorics.',
          visualUrl: entry.cover,
          chips: ['RANDOM PICK', 'LIVE NEXT ×'],
        },
        {
          title: 'Cash Out After Any Gem',
          tag: 'MAX WIN · 5,000×',
          description: 'Secure your live payout at any moment or clear deep gem chains up to 5,000×.',
          visualUrl: entry.cover,
          maxWinHighlight: '5,000×',
          chips: ['CASH OUT', '5,000× MAX'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Start Round / Cash Out' },
        { keys: 'Click Tile', action: 'Reveal Emerald Gem or Hidden Mine' },
        { keys: 'Pick Random', action: 'Auto-Select Next Safe Candidate' },
      ],
      paytableRows: [
        { id: 'mn-3', label: '3 Mines Mode', accentHex: '#00e701', kind: 'tier', tiers: [{ label: '3 Gems', multiplier: 1.44 }, { label: '6 Gems', multiplier: 2.27 }, { label: '12 Gems', multiplier: 7.4 }] },
        { id: 'mn-8', label: '8 Mines Mode', accentHex: '#f5c451', kind: 'tier', tiers: [{ label: '2 Gems', multiplier: 2.13 }, { label: '5 Gems', multiplier: 9.8 }, { label: '8 Gems', multiplier: 48.5 }] },
        { id: 'mn-24', label: '24 Mines 1-Shot Sniper', badge: 'SNIPER', accentHex: '#ef4444', kind: 'special', tiers: [{ label: '1 Gem', multiplier: 24.25 }] },
      ],
    }),

    tower: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#00e701',
      maxWin: '1,000×',
      epicBonusStamp: 'SUMMIT CLIMB LADDER',
      pillars: [
        {
          title: 'Floor-by-Floor Ascent',
          tag: 'EASY · MEDIUM · HARD',
          description: 'Select difficulty to set how many safe doors exist on every floor, then climb step by step toward the penthouse.',
          visualUrl: entry.cover,
          chips: ['EASY', 'MEDIUM', 'HARD'],
        },
        {
          title: 'Exponential Floor Ladder',
          tag: 'COMPOUNDING FLOORS',
          description: 'Each cleared level multiplies your payout dramatically — inspect the exact next-floor jump before stepping up.',
          visualUrl: entry.cover,
          chips: ['9 FLOORS', 'NEXT STEP ×'],
        },
        {
          title: 'Cash Out On Any Landing',
          tag: 'MAX WIN · 1,000×',
          description: 'Step off the tower and collect your winnings on any cleared floor before opening a hazard tile.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['SAFE EXIT', '1,000× CAP'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'tw-e', label: 'Easy Difficulty (3 of 4 Safe)', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Floor 1', multiplier: 1.29 }, { label: 'Floor 5', multiplier: 4.1 }, { label: 'Top', multiplier: 13 }] },
        { id: 'tw-m', label: 'Medium Difficulty (2 of 3 Safe)', accentHex: '#f5c451', kind: 'tier', tiers: [{ label: 'Floor 1', multiplier: 1.45 }, { label: 'Floor 5', multiplier: 7.4 }, { label: 'Top', multiplier: 37 }] },
        { id: 'tw-h', label: 'Hard Difficulty (1 of 2 Safe)', badge: 'HIGH RISK', accentHex: '#ef4444', kind: 'special', tiers: [{ label: 'Floor 3', multiplier: 7.76 }, { label: 'Top', multiplier: 496 }] },
      ],
    }),

    plinko: (entry) => ({
      studioSubtitle: 'GAMPO ARCADE',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f5c451',
      maxWin: '1,000×',
      epicBonusStamp: '1,000× EDGE BUCKET',
      pillars: [
        {
          title: 'Binomial Peg Pyramid',
          tag: '8 TO 16 ROWS',
          description: 'Drop luminous chips through 8 to 16 rows of tuned pins — every peg bounce charts a clean binomial path into the payout bins.',
          visualUrl: entry.cover,
          chips: ['8 ROWS', '12 ROWS', '16 ROWS'],
        },
        {
          title: 'Low · Medium · High Risk',
          tag: 'SHAPE THE BELL CURVE',
          description: 'Choose Low for dense center stability or High 16-Row mode to unlock the blazing 1,000× far-edge jackpot buckets.',
          visualUrl: entry.cover,
          chips: ['LOW', 'MEDIUM', 'HIGH 1,000×'],
        },
        {
          title: 'Rapid Multi-Chip Cascade',
          tag: 'MAX WIN · 1,000×',
          description: 'Tap Spacebar rapidly to rain multiple chips simultaneously down the board with satisfying pitch-escalating peg chimes.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['MULTI-DROP', '60FPS PHYSICS'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Drop Plinko Chip (Rapid Fire Supported)' },
        { keys: 'Risk / Rows', action: 'Configure 8–16 Rows & Volatility Curve' },
        { keys: 'Turbo ⚡', action: 'Ultra-Fast Chip Descent' },
      ],
      paytableRows: [
        { id: 'pl-low', label: 'Low Risk (16 Rows)', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Center', multiplier: 0.5 }, { label: 'Mid', multiplier: 2.0 }, { label: 'Edge', multiplier: 16 }] },
        { id: 'pl-med', label: 'Medium Risk (16 Rows)', accentHex: '#f5c451', kind: 'tier', tiers: [{ label: 'Center', multiplier: 0.3 }, { label: 'Mid', multiplier: 5.0 }, { label: 'Edge', multiplier: 110 }] },
        { id: 'pl-high', label: 'High Risk (16 Rows)', badge: '1,000×', accentHex: '#ef4444', kind: 'special', tiers: [{ label: 'Outer 2', multiplier: 130 }, { label: 'Far Edge', multiplier: 1000 }] },
      ],
    }),

    keno: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f5c451',
      maxWin: '1,000×',
      epicBonusStamp: '40-NUMBER GEM BOARD',
      pillars: [
        {
          title: 'Pick 1 to 10 Lucky Numbers',
          tag: '40-TILE GRID · 10 DRAWN',
          description: 'Mark up to 10 tiles manually or tap Auto-Pick, then watch 10 glowing gems reveal without replacement.',
          visualUrl: entry.cover,
          chips: ['1–10 PICKS', 'AUTO-PICK'],
        },
        {
          title: 'Classic · Low · Medium · High',
          tag: 'CUSTOM PAYOUT CURVES',
          description: 'Shift the dynamic payout bar below the board to favor frequent partial matches or giant full-card strikes.',
          visualUrl: entry.cover,
          chips: ['LOW', 'MEDIUM', 'HIGH'],
        },
        {
          title: '1,000× Full-Card Sweep',
          tag: 'MAX WIN · 1,000×',
          description: 'Connect high-count gem clusters on High risk to ignite 500× to 1,000× payouts.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['10/10 HIT', '1,000× MAX'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'kn-3', label: '3 Picks (High Risk)', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '2 Hits', multiplier: 2.8 }, { label: '3 Hits', multiplier: 81.5 }] },
        { id: 'kn-6', label: '6 Picks (High Risk)', accentHex: '#f5c451', kind: 'tier', tiers: [{ label: '4 Hits', multiplier: 11 }, { label: '5 Hits', multiplier: 350 }, { label: '6 Hits', multiplier: 710 }] },
        { id: 'kn-10', label: '10 Picks (High Risk)', badge: 'MAX', accentHex: '#00e701', kind: 'special', tiers: [{ label: '7 Hits', multiplier: 100 }, { label: '9–10 Hits', multiplier: 1000 }] },
      ],
    }),

    hilo: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 3,
      volatilityLabel: 'Medium',
      secondaryHex: '#38bdf8',
      maxWin: '500×',
      epicBonusStamp: 'CHAIN HIGHER OR LOWER',
      pillars: [
        {
          title: 'Conditional Next-Card Odds',
          tag: 'HIGHER OR LOWER',
          description: 'Read the face-up card and call Higher or Lower — exact live multipliers update automatically for every rank from Ace to King.',
          visualUrl: entry.cover,
          chips: ['HIGHER ↑', 'LOWER ↓', 'SKIP CARD'],
        },
        {
          title: 'Compounding Chain Multiplier',
          tag: 'STACK YOUR STREAK',
          description: 'Every correct call multiplies your running pot — build steady safe calls or take bold underdog flips on Aces and Kings.',
          visualUrl: entry.cover,
          chips: ['CHAIN ×', 'UNDERDOG 12×'],
        },
        {
          title: 'Cash Out Between Any Flip',
          tag: 'MAX WIN · 500×',
          description: 'Lock in your chained streak payout after any correct card or keep pressing toward 500×.',
          visualUrl: entry.cover,
          maxWinHighlight: '500×',
          chips: ['97.8% RTP', 'CASH OUT'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Call Higher / Start Round' },
        { keys: 'Shift + Space', action: 'Call Lower' },
        { keys: 'Skip', action: 'Cycle Starting Card Before First Pick' },
      ],
      paytableRows: [
        { id: 'hl-safe', label: 'Favorite Call (e.g. Higher on 3)', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Step ×', multiplier: 1.18 }] },
        { id: 'hl-even', label: 'Balanced Mid-Card (7 or 8)', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Step ×', multiplier: 1.85 }] },
        { id: 'hl-bold', label: 'Edge Underdog (Same/Higher on King)', badge: 'BOLD', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Single Flip', multiplier: 12.7 }, { label: 'Chain Cap', multiplier: 500 }] },
      ],
    }),

    wheel: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 3,
      volatilityLabel: 'Medium',
      secondaryHex: '#00e701',
      maxWin: '49.5×',
      epicBonusStamp: '50-SEGMENT SPIN',
      pillars: [
        {
          title: 'Custom Segment & Risk Wheel',
          tag: '10 TO 50 SEGMENTS',
          description: 'Dial in 10, 20, 30, 40, or 50 crisp wheel slices across Low, Medium, and High volatility layouts.',
          visualUrl: entry.cover,
          chips: ['10–50 SLICES', 'LOW / MED / HIGH'],
        },
        {
          title: 'Color-Coded Payout Ring',
          tag: 'INSTANT READABILITY',
          description: 'Every color tile on the wheel maps cleanly to its multiplier badge directly beneath the pointer.',
          visualUrl: entry.cover,
          chips: ['1.5×', '3×', '10×', '49.5×'],
        },
        {
          title: '49.5× High-Risk Golden Slice',
          tag: 'MAX WIN · 49.5×',
          description: 'Switch to 50-Segment High Risk for a single blazing gold jackpot wedge paying 49.5×.',
          visualUrl: entry.cover,
          maxWinHighlight: '49.5×',
          chips: ['97% RTP', 'GOLD WEDGE'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'wh-low', label: 'Low Risk Wheel', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Hit', multiplier: 1.2 }, { label: 'Gold', multiplier: 1.5 }] },
        { id: 'wh-med', label: 'Medium Risk Wheel', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Mid', multiplier: 2.0 }, { label: 'Top', multiplier: 5.0 }] },
        { id: 'wh-high', label: 'High Risk 50-Segment Wheel', badge: '49.5×', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Jackpot Slice', multiplier: 49.5 }] },
      ],
    }),

    color: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 2,
      volatilityLabel: 'Medium',
      secondaryHex: '#f5c451',
      maxWin: '14×',
      epicBonusStamp: 'TRI-COLOR DRAW',
      pillars: [
        {
          title: 'Three-Color Weighted Draw',
          tag: 'EMERALD · CRIMSON · GOLD',
          description: 'Pick your winning hue from a clean weighted spectrum — steady primary hues or the rare gold spike.',
          visualUrl: entry.cover,
          chips: ['2×', '3×', '14× GOLD'],
        },
        {
          title: 'Instant Visual Telemetry',
          tag: 'CLEAR PROBABILITY BARS',
          description: 'Each swatch displays its exact segment share and payout multiplier before every round locks.',
          visualUrl: entry.cover,
          chips: ['TRANSPARENT', '96% RTP'],
        },
        {
          title: 'Rapid Streak Rhythm',
          tag: 'MAX WIN · 14×',
          description: 'Play rapid-fire color calls with instant outcome flashes and rolling swatch history.',
          visualUrl: entry.cover,
          maxWinHighlight: '14×',
          chips: ['FAST ROUNDS', 'HISTORY'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'cl-a', label: 'Standard Primary Swatch', accentHex: '#10b981', kind: 'tier', tiers: [{ label: 'Win', multiplier: 2 }] },
        { id: 'cl-b', label: 'Rare Gold Swatch', badge: 'GOLD', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Win', multiplier: 14 }] },
      ],
    }),

    slide: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#38bdf8',
      maxWin: '1,000×',
      epicBonusStamp: 'REEL TARGET SLIDE',
      pillars: [
        {
          title: 'Scrolling Multiplier Tape',
          tag: 'PICK YOUR TARGET',
          description: 'Set a target multiplier and watch a gleaming ribbon of multiplier tiles glide smoothly to your winning stop card.',
          visualUrl: entry.cover,
          chips: ['1.5×', '5×', '25×', '1,000×'],
        },
        {
          title: 'Beat-or-Match Resolution',
          tag: 'CLEAR TARGET LINE',
          description: 'If the landed tile meets or exceeds your chosen target, your stake multiplies by your locked target immediately.',
          visualUrl: entry.cover,
          chips: ['97% RTP', 'INSTANT PAY'],
        },
        {
          title: 'High-Variance Tail Hunting',
          tag: 'MAX WIN · 1,000×',
          description: 'Test steady 2×–3× targets or hunt cinematic 100×–1,000× gold cards sliding across the ribbon.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['GOLD CARDS', 'AUTO BET'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'sd-2', label: '2× Target Card', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Hit', multiplier: 2 }] },
        { id: 'sd-10', label: '10× Target Card', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Hit', multiplier: 10 }] },
        { id: 'sd-max', label: '100×–1,000× Gold Target', badge: 'GOLD', accentHex: '#f5c451', kind: 'special', tiers: [{ label: '100×', multiplier: 100 }, { label: '1,000×', multiplier: 1000 }] },
      ],
    }),

    pump: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f97316',
      maxWin: '1,000×',
      epicBonusStamp: 'PRESSURE CURVE',
      pillars: [
        {
          title: 'Inflate & Build Pressure',
          tag: 'EVERY PUMP ESCALATES ×',
          description: 'Tap Pump to push pressure higher on the gauge — every safe pump boosts your multiplier sharply.',
          visualUrl: entry.cover,
          chips: ['EASY', 'MEDIUM', 'HARD', 'EXPERT'],
        },
        {
          title: 'Sampled Burst Threshold',
          tag: 'DONT POP THE CHAMBER',
          description: 'Each round hides a provably fair burst point — gauge tension builds as you decide whether to pump once more.',
          visualUrl: entry.cover,
          chips: ['LIVE PRESSURE', '97% RTP'],
        },
        {
          title: 'Release & Bank Anytime',
          tag: 'MAX WIN · 1,000×',
          description: 'Cash out your pressurized multiplier cleanly before the chamber pops, scaling up to 1,000× on Expert.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['SPACE PUMP', 'CASH OUT'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Pump Pressure +1 Step' },
        { keys: 'Shift + Space', action: 'Cash Out Current Multiplier' },
      ],
      paytableRows: [
        { id: 'pmp-e', label: 'Easy / Medium Pumps', accentHex: '#00e701', kind: 'tier', tiers: [{ label: '3 Pumps', multiplier: 1.85 }, { label: '6 Pumps', multiplier: 4.9 }] },
        { id: 'pmp-h', label: 'Hard / Expert Overpressure', badge: 'EXPERT', accentHex: '#ef4444', kind: 'special', tiers: [{ label: '5 Pumps', multiplier: 25 }, { label: 'Max', multiplier: 1000 }] },
      ],
    }),

    drill: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f59e0b',
      maxWin: '500×',
      epicBonusStamp: 'DEEP CORE EXTRACTION',
      pillars: [
        {
          title: 'Subterranean Depth Map',
          tag: 'LAYER BY LAYER',
          description: 'Send the mining drill deeper through bedrock strata — each layer exposes richer ore multipliers.',
          visualUrl: entry.cover,
          chips: ['STRATA', 'ORE VEINS'],
        },
        {
          title: 'Shrinking Safe Pockets',
          tag: 'HIGHER DEPTH = HIGHER ×',
          description: 'Deeper rock layers pack higher risk and exponential payout jumps per successful core breach.',
          visualUrl: entry.cover,
          chips: ['RISING RISK', '96.5% RTP'],
        },
        {
          title: 'Extract Before Bedrock',
          tag: 'MAX WIN · 500×',
          description: 'Pull the drill back to the surface whenever you’re ready to lock in your mined Virtual GC.',
          visualUrl: entry.cover,
          maxWinHighlight: '500×',
          chips: ['EXTRACT', '500× CORE'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'dr-top', label: 'Shallow Strata (1–3)', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Depth 1', multiplier: 1.4 }, { label: 'Depth 3', multiplier: 3.1 }] },
        { id: 'dr-deep', label: 'Deep Core Vault', badge: 'CORE', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Depth 6', multiplier: 22 }, { label: 'Max Core', multiplier: 500 }] },
      ],
    }),

    dino: (entry) => ({
      studioSubtitle: 'GAMPO ARCADE',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f5c451',
      maxWin: '1,000×',
      epicBonusStamp: 'ARCADE RUNNER CURVE',
      pillars: [
        {
          title: 'Prehistoric Sprint Multiplier',
          tag: 'RUN & DODGE',
          description: 'Sprint across the neon desert as your distance multiplier climbs rapidly with every cleared obstacle gap.',
          visualUrl: entry.cover,
          chips: ['SPRINT', 'LIVE ×'],
        },
        {
          title: 'Auto-Exit or Reflex Bailout',
          tag: 'BEAT THE METEOR',
          description: 'Bail out manually with Spacebar or arm Auto-Cashout before the meteor ends the run.',
          visualUrl: entry.cover,
          chips: ['SPACE EXIT', 'AUTO TARGET'],
        },
        {
          title: 'Jurassic Distance Records',
          tag: 'MAX WIN · 1,000×',
          description: 'Push runs deeper for soaring arcade multipliers up to 1,000× with instant replay speed.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['97% RTP', '1,000× MAX'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'dn-short', label: 'Quick Dash Exit', accentHex: '#10b981', kind: 'tier', tiers: [{ label: '1.5×', multiplier: 1.5 }, { label: '3.0×', multiplier: 3.0 }] },
        { id: 'dn-long', label: 'Marathon Sprint', badge: 'APEX', accentHex: '#f5c451', kind: 'special', tiers: [{ label: '25×', multiplier: 25 }, { label: '1,000×', multiplier: 1000 }] },
      ],
    }),

    diamonds: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 3,
      volatilityLabel: 'Medium',
      secondaryHex: '#38bdf8',
      maxWin: '50×',
      epicBonusStamp: '5-OF-A-KIND 50×',
      pillars: [
        {
          title: '5-Gem Instant Reveal',
          tag: '7 RADIANT JEWEL COLORS',
          description: 'Reveal five faceted gems simultaneously — matching pairs, trips, full houses, quads, and 5-of-a-kind pay instantly.',
          visualUrl: entry.cover,
          chips: ['PAIR', 'FULL HOUSE', '5-OF-A-KIND'],
        },
        {
          title: 'Clean Combinatorial Ladder',
          tag: '97% RTP PAYTABLE',
          description: 'Zero guesswork — every hand combination lights up clearly with its exact probability and payout badge.',
          visualUrl: entry.cover,
          chips: ['2×', '4×', '5×', '50×'],
        },
        {
          title: '50× Five-Gem Crown',
          tag: 'MAX WIN · 50×',
          description: 'Align all five gems in a single matching color for the blazing 50× diamond flush.',
          visualUrl: entry.cover,
          maxWinHighlight: '50×',
          chips: ['FAST REVEAL', 'AUTO BET'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'dm-5', label: 'Five of a Kind', badge: '50×', accentHex: '#00e701', kind: 'special', tiers: [{ label: '5 Match', multiplier: 50 }] },
        { id: 'dm-4', label: 'Four of a Kind / Full House', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '4 Match', multiplier: 5 }, { label: 'Full House', multiplier: 4 }] },
        { id: 'dm-3', label: 'Three of a Kind / Two Pair', accentHex: '#f5c451', kind: 'tier', tiers: [{ label: '3 Match', multiplier: 3 }, { label: 'Two Pair', multiplier: 2 }] },
      ],
    }),

    snakes: (entry) => ({
      studioSubtitle: 'GAMPO ARCADE',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f5c451',
      maxWin: '500×',
      epicBonusStamp: 'SERPENT TRAIL',
      pillars: [
        {
          title: 'Dice-Driven Board Trail',
          tag: 'AVOID HAZARD TILES',
          description: 'Roll twin dice to advance along a looping multiplier board packed with glowing multipliers and hidden serpent traps.',
          visualUrl: entry.cover,
          chips: ['TWIN DICE', 'MULTIPLIERS'],
        },
        {
          title: 'Compounding Path Multipliers',
          tag: 'MULTIPLY EVERY STEP',
          description: 'Each safe landing multiplies your active pot — press your luck for another roll or bank your trail win.',
          visualUrl: entry.cover,
          chips: ['EASY → MASTER', 'COMPOUND'],
        },
        {
          title: 'Collect Before the Bite',
          tag: 'MAX WIN · 500×',
          description: 'Cash out safely after any multiplier space to keep the entire stacked trail payout.',
          visualUrl: entry.cover,
          maxWinHighlight: '500×',
          chips: ['CASH OUT', '500× CAP'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'sn-safe', label: 'Safe Trail Steps (1–3)', accentHex: '#10b981', kind: 'tier', tiers: [{ label: 'Step 1', multiplier: 1.5 }, { label: 'Step 3', multiplier: 4.5 }] },
        { id: 'sn-deep', label: 'Master Board Trail', badge: 'MASTER', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Hot Run', multiplier: 45 }, { label: 'Cap', multiplier: 500 }] },
      ],
    }),

    chickencross: (entry) => ({
      studioSubtitle: 'GAMPO ARCADE',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#ef4444',
      maxWin: '500×',
      epicBonusStamp: 'HIGHWAY DASH',
      pillars: [
        {
          title: 'Lane-by-Lane Highway Dash',
          tag: 'EASY TO DAREDEVIL',
          description: 'Guide your chicken across speeding traffic lanes — each cleared lane locks in a bigger step multiplier.',
          visualUrl: entry.cover,
          chips: ['EASY', 'MEDIUM', 'HARD', 'DAREDEVIL'],
        },
        {
          title: 'Escalating Traffic Multipliers',
          tag: 'EVERY LANE COMPOUNDS',
          description: 'Higher risk settings pack denser traffic and dramatic per-lane multiplier leaps from the very first curb.',
          visualUrl: entry.cover,
          chips: ['NEXT LANE ×', 'LIVE ODDS'],
        },
        {
          title: 'Pull Off & Cash Out',
          tag: 'MAX WIN · 500×',
          description: 'Cash out safely from any cleared divider or sprint all the way across the highway for huge multipliers.',
          visualUrl: entry.cover,
          maxWinHighlight: '500×',
          chips: ['SPACE HOP', 'CASH OUT'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Hop to Next Highway Lane' },
        { keys: 'Shift + Space', action: 'Cash Out Current Streak' },
      ],
      paytableRows: [
        { id: 'cc-e', label: 'Easy / Medium Highway', accentHex: '#22c55e', kind: 'tier', tiers: [{ label: 'Lane 2', multiplier: 1.65 }, { label: 'Lane 5', multiplier: 5.4 }] },
        { id: 'cc-d', label: 'Daredevil Crossing', badge: 'DAREDEVIL', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Lane 3', multiplier: 18 }, { label: 'Full Clear', multiplier: 500 }] },
      ],
    }),

    moles: (entry) => ({
      studioSubtitle: 'GAMPO ARCADE',
      volatilityLevel: 3,
      volatilityLabel: 'Medium',
      secondaryHex: '#00e701',
      maxWin: '100×',
      epicBonusStamp: 'GOLDEN MOLE BONANZA',
      pillars: [
        {
          title: 'Arcade Burrow Grid',
          tag: 'PICK & WHACK',
          description: 'Strike active burrows across the arcade lawn to uncover multiplier coins, golden moles, and bonus combos.',
          visualUrl: entry.cover,
          chips: ['ARCADE GRID', 'GOLDEN MOLE'],
        },
        {
          title: 'Combo Multiplier Chain',
          tag: 'CONSECUTIVE HITS',
          description: 'String safe strikes together to escalate your round multiplier while dodging hidden decoy traps.',
          visualUrl: entry.cover,
          chips: ['COMBO ×', '96% RTP'],
        },
        {
          title: 'Golden Mole 100× Strike',
          tag: 'MAX WIN · 100×',
          description: 'Uncover rare Golden Moles or cash out clean streaks for crisp arcade returns up to 100×.',
          visualUrl: entry.cover,
          maxWinHighlight: '100×',
          chips: ['FAST PACE', '100× MAX'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'ml-hit', label: 'Standard Burrow Hit', accentHex: '#22c55e', kind: 'tier', tiers: [{ label: '1 Hit', multiplier: 1.4 }, { label: '3 Hits', multiplier: 3.5 }] },
        { id: 'ml-gold', label: 'Golden Mole Strike', badge: 'GOLDEN', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Golden', multiplier: 25 }, { label: 'Max', multiplier: 100 }] },
      ],
    }),

    lottery: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#a855f7',
      maxWin: '5,000×',
      epicBonusStamp: '5,000× GRAND DRAW',
      pillars: [
        {
          title: '6-Number Combination Ticket',
          tag: 'WITHOUT REPLACEMENT',
          description: 'Pick your lucky ticket numbers or hit Quick-Pick and watch numbered lottery spheres drop in order.',
          visualUrl: entry.cover,
          chips: ['QUICK PICK', 'SPHERE DRAW'],
        },
        {
          title: 'Multi-Tier Match Ladder',
          tag: '2 TO 6 MATCHES',
          description: 'Partial matches return steady base multipliers while rare 5-match and 6-match tickets pay exponentially.',
          visualUrl: entry.cover,
          chips: ['3 MATCH', '5 MATCH', '6 MATCH'],
        },
        {
          title: '5,000× Grand Ticket Jackpot',
          tag: 'MAX WIN · 5,000×',
          description: 'Match every drawn number on your ticket to unlock the headline 5,000× lottery jackpot.',
          visualUrl: entry.cover,
          maxWinHighlight: '5,000×',
          chips: ['95% RTP', '5,000× CAP'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'lt-3', label: '3–4 Matched Numbers', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '3 Match', multiplier: 5 }, { label: '4 Match', multiplier: 40 }] },
        { id: 'lt-6', label: '5–6 Matched Jackpot', badge: 'JACKPOT', accentHex: '#f5c451', kind: 'special', tiers: [{ label: '5 Match', multiplier: 500 }, { label: '6 Match', multiplier: 5000 }] },
      ],
    }),

    coinflip: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 2,
      volatilityLabel: 'Medium',
      secondaryHex: '#00e701',
      maxWin: '1,000×',
      epicBonusStamp: 'STREAK DOUBLER · 98% RTP',
      pillars: [
        {
          title: '50/50 Metallic Coin Toss',
          tag: 'HEADS OR TAILS',
          description: 'Choose Heads or Tails for an ultra-clean 98% RTP binary toss with crisp metallic 3D flip physics.',
          visualUrl: entry.cover,
          chips: ['HEADS', 'TAILS', '98% RTP'],
        },
        {
          title: 'Double-or-Nothing Streak',
          tag: 'CHAIN CONSECUTIVE FLIPS',
          description: 'Ride winning streaks flip after flip — each consecutive call nearly doubles your running multiplier.',
          visualUrl: entry.cover,
          chips: ['1.96×', '3.92×', '7.84×', '15.6×'],
        },
        {
          title: 'Bank Your Streak Anytime',
          tag: 'MAX WIN · 1,000×',
          description: 'Cash out after a single crisp 1.96× win or stack a legendary streak up to 1,000×.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['SHIFT+SPACE SWAP', 'CASH OUT'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Flip Coin / Continue Streak' },
        { keys: 'Shift + Space', action: 'Switch Heads / Tails' },
      ],
      paytableRows: [
        { id: 'cf-1', label: '1–3 Win Streak', accentHex: '#00e701', kind: 'tier', tiers: [{ label: '1 Flip', multiplier: 1.96 }, { label: '2 Flips', multiplier: 3.92 }, { label: '3 Flips', multiplier: 7.84 }] },
        { id: 'cf-hi', label: 'Deep Streak Ladder', badge: 'STREAK', accentHex: '#f5c451', kind: 'special', tiers: [{ label: '5 Flips', multiplier: 31.36 }, { label: '10 Flips', multiplier: 1000 }] },
      ],
    }),

    flip: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 2,
      volatilityLabel: 'Medium',
      secondaryHex: '#38bdf8',
      maxWin: '1,000×',
      epicBonusStamp: 'HYPER-FAST FLIP',
      pillars: [
        {
          title: 'Instant Binary Draw',
          tag: '98% RTP · ZERO LAG',
          description: 'Built for pure speed — call Side A or Side B and settle provably fair flips in milliseconds.',
          visualUrl: entry.cover,
          chips: ['98% RTP', 'INSTANT'],
        },
        {
          title: 'Multi-Flip Escalator',
          tag: 'RIDE THE MULTIPLIER',
          description: 'Stack consecutive calls on the same ticket to climb 1.96× → 3.92× → 7.84× and beyond.',
          visualUrl: entry.cover,
          chips: ['×2 CHAIN', 'AUTO FLIP'],
        },
        {
          title: 'Clean Keyboard Rhythm',
          tag: 'MAX WIN · 1,000×',
          description: 'Use Space and Shift+Space to flip and switch sides seamlessly without lifting your hand.',
          visualUrl: entry.cover,
          maxWinHighlight: '1,000×',
          chips: ['SPACE PLAY', 'SHIFT SWAP'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Execute Flip' },
        { keys: 'Shift + Space', action: 'Toggle Selected Side' },
      ],
      paytableRows: [
        { id: 'fl-1', label: 'Single / Double Flip', accentHex: '#10b981', kind: 'tier', tiers: [{ label: '1×', multiplier: 1.96 }, { label: '2×', multiplier: 3.92 }] },
        { id: 'fl-hi', label: 'Extended Streak Cap', badge: 'STREAK', accentHex: '#f5c451', kind: 'special', tiers: [{ label: '6×', multiplier: 62.7 }, { label: 'Max', multiplier: 1000 }] },
      ],
    }),

    rps: (entry) => ({
      studioSubtitle: 'GAMPO ARCADE',
      volatilityLevel: 2,
      volatilityLabel: 'Medium',
      secondaryHex: '#f5c451',
      maxWin: '100×',
      epicBonusStamp: '3-CHOICE DUEL · 98% RTP',
      pillars: [
        {
          title: 'Rock · Paper · Scissors',
          tag: 'BALANCED CYCLE',
          description: 'Pick Rock, Paper, or Scissors against a fair uniform opponent — win to advance, draw to push safely.',
          visualUrl: entry.cover,
          chips: ['ROCK', 'PAPER', 'SCISSORS'],
        },
        {
          title: 'Streak Multiplier Ladder',
          tag: 'STACK CONSECUTIVE WINS',
          description: 'Chain consecutive bout wins to compound your return from 1.96× upward while draws keep your streak alive.',
          visualUrl: entry.cover,
          chips: ['DRAW PUSH', 'STREAK ×'],
        },
        {
          title: '98% RTP Arcade Classics',
          tag: 'MAX WIN · 100×',
          description: 'Lightning-fast bouts with clear win/draw/loss telemetry and instant streak cash-out.',
          visualUrl: entry.cover,
          maxWinHighlight: '100×',
          chips: ['98% RTP', 'FAST BOUTS'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'rps-1', label: 'Single Bout Win / Draw', accentHex: '#10b981', kind: 'tier', tiers: [{ label: 'Draw', multiplier: 1.0 }, { label: 'Win', multiplier: 1.96 }] },
        { id: 'rps-s', label: 'Multi-Win Streak', badge: 'STREAK', accentHex: '#f5c451', kind: 'special', tiers: [{ label: '3 Wins', multiplier: 7.84 }, { label: 'Cap', multiplier: 100 }] },
      ],
    }),

    darts: (entry) => ({
      studioSubtitle: 'GAMPO ARCADE',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f5c451',
      maxWin: '500×',
      epicBonusStamp: 'BULLSEYE 500×',
      pillars: [
        {
          title: 'Precision Ring Dartboard',
          tag: 'OUTER TO INNER BULL',
          description: 'Launch darts onto a glowing multi-ring dartboard where tighter inner rings pay exponentially higher multipliers.',
          visualUrl: entry.cover,
          chips: ['OUTER RING', 'TRIPLE', 'BULLSEYE'],
        },
        {
          title: 'Adjustable Board Difficulty',
          tag: 'EASY · MEDIUM · HARD · EXPERT',
          description: 'Tighten the bullseye geometry on Hard and Expert modes to unlock blazing 50×–500× inner-core multipliers.',
          visualUrl: entry.cover,
          chips: ['EASY', 'MEDIUM', 'HARD', 'EXPERT'],
        },
        {
          title: 'Dead-Center Bullseye Strike',
          tag: 'MAX WIN · 500×',
          description: 'Pin the glowing red inner bullseye to land the headline 500× Expert dartboard score.',
          visualUrl: entry.cover,
          maxWinHighlight: '500×',
          chips: ['96% RTP', '500× BULL'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'dt-out', label: 'Outer & Inner Rings', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Outer', multiplier: 0.5 }, { label: 'Mid', multiplier: 2.5 }, { label: 'Inner', multiplier: 10 }] },
        { id: 'dt-bull', label: 'Expert Center Bullseye', badge: 'BULLSEYE', accentHex: '#ef4444', kind: 'special', tiers: [{ label: 'Hard Bull', multiplier: 50 }, { label: 'Expert Bull', multiplier: 500 }] },
      ],
    }),

    guess: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 3,
      volatilityLabel: 'Medium',
      secondaryHex: '#38bdf8',
      maxWin: '97×',
      epicBonusStamp: 'RANGE SNIPER LAB',
      pillars: [
        {
          title: 'Hidden Number Interval',
          tag: 'NARROW OR BROAD RANGE',
          description: 'Select an exact number or custom target band inside the range — tighter guesses pay dramatically bigger multipliers.',
          visualUrl: entry.cover,
          chips: ['EXACT PICK', 'RANGE BAND'],
        },
        {
          title: 'Inverse Probability Math',
          tag: '97% RTP SCALING',
          description: 'See your exact hit chance and corresponding multiplier recalculate smoothly as you resize your guess window.',
          visualUrl: entry.cover,
          chips: ['LIVE ODDS', '97% RTP'],
        },
        {
          title: '97× Exact Number Hit',
          tag: 'MAX WIN · 97×',
          description: 'Call a single exact number on a 100-value interval for a massive 97× sniper payout.',
          visualUrl: entry.cover,
          maxWinHighlight: '97×',
          chips: ['SNIPER 97×', 'FAST REVEAL'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'gs-wide', label: 'Broad Range (50 Numbers)', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Hit', multiplier: 1.94 }] },
        { id: 'gs-mid', label: 'Tight Band (10 Numbers)', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Hit', multiplier: 9.7 }] },
        { id: 'gs-exact', label: 'Single Exact Number', badge: 'EXACT', accentHex: '#f5c451', kind: 'special', tiers: [{ label: '1 / 100', multiplier: 97 }] },
      ],
    }),

    tarot: (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#a855f7',
      maxWin: '500×',
      epicBonusStamp: 'MAJOR ARCANA DRAW',
      pillars: [
        {
          title: 'Mystic Major Arcana Deck',
          tag: 'WEIGHTED SYMBOL REVEAL',
          description: 'Draw gilded Tarot cards from an arcane spread — each Minor and Major Arcana card carries a distinct rarity multiplier.',
          visualUrl: entry.cover,
          chips: ['MINOR', 'MAJOR ARCANA', 'FOIL'],
        },
        {
          title: 'Volatility Spread Selector',
          tag: 'EASY · MEDIUM · HARD',
          description: 'Tune your deck spread between steady Minor Arcana returns and dramatic Sun/World jackpot pulls.',
          visualUrl: entry.cover,
          chips: ['LOW', 'MEDIUM', 'HIGH'],
        },
        {
          title: 'The World 500× Arcana',
          tag: 'MAX WIN · 500×',
          description: 'Reveal the rarest golden Major Arcana card on High volatility for a 500× celestial payout.',
          visualUrl: entry.cover,
          maxWinHighlight: '500×',
          chips: ['96.5% RTP', '500× WORLD'],
        },
      ],
      controls: DEFAULT_PLAY_CONTROLS,
      paytableRows: [
        { id: 'tr-min', label: 'Minor Arcana Cards', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Common', multiplier: 0.6 }, { label: 'Blessed', multiplier: 2.0 }] },
        { id: 'tr-maj', label: 'Major Arcana (Star / Sun)', accentHex: '#a855f7', kind: 'tier', tiers: [{ label: 'The Star', multiplier: 10 }, { label: 'The Sun', multiplier: 50 }] },
        { id: 'tr-wld', label: 'The World Golden Card', badge: 'ARCANA', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Grand Pull', multiplier: 500 }] },
      ],
    }),

    'skin-jackpot': (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#00e701',
      maxWin: '100×',
      epicBonusStamp: 'CS2 SKIN JACKPOT',
      pillars: [
        {
          title: 'Proportional Ticket-Pie Wheel',
          tag: 'SKIN & GC DEPOSITS',
          description: 'Deposit up to 5 CS2 armory skins or Virtual GC tickets into a live multi-contender pot — every 1 GC equals 100 provably fair wheel tickets.',
          visualUrl: entry.cover,
          chips: ['UP TO 5 SKINS', 'LIVE TICKETS', 'PROPORTIONAL %'],
        },
        {
          title: 'Snipe & Whale Pot Dynamics',
          tag: 'WINNER TAKES ENTIRE POT',
          description: 'Play high-probability whale entries or snipe massive underdog pots against rival armory loadouts with instant provable hash receipts.',
          visualUrl: entry.cover,
          chips: ['UNDERDOG SNIPE', 'WHALE SLICE', 'INSTANT POT'],
        },
        {
          title: 'Armory Vault Sweep',
          tag: 'MAX WIN · 100×',
          description: 'Claim the entire pot in Virtual GC and rare CS2 armory trophies when the jackpot pointer locks onto your slice.',
          visualUrl: '/assets/games/hosts/host-vault-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '100×',
          chips: ['96.5% RTP', 'PROVABLY FAIR'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Deposit & Spin Jackpot Wheel' },
        { keys: 'Skin Picker', action: 'Toggle Up to 5 Armory Skins Into Pot' },
        { keys: 'GC Presets', action: 'Add Quick Virtual GC Ticket Stakes' },
        { keys: '? Guide', action: 'Reopen Feature Splash & Ticket Math' },
      ],
      paytableRows: [
        { id: 'sj-whale', label: 'Heavy Contender (50% Pot Share)', badge: 'FAVORITE', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Win Payout', multiplier: 2.0, display: '~2.0× Stake' }] },
        { id: 'sj-mid', label: 'Balanced Entry (20% Pot Share)', badge: 'MID', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Win Payout', multiplier: 5.0, display: '~5.0× Stake' }] },
        { id: 'sj-snipe', label: 'Underdog Snipe (5% Pot Share)', badge: 'SNIPE', accentHex: '#f5c451', kind: 'special', tiers: [{ label: 'Win Payout', multiplier: 20.0, display: '~20× Stake' }] },
        { id: 'sj-max', label: 'Micro-Ticket Miracle (1% Share)', badge: 'JACKPOT', accentHex: '#f43f5e', kind: 'special', tiers: [{ label: 'Ceiling', multiplier: 100, display: 'Up to 100×' }] },
      ],
    }),

    'skin-coinflip': (entry) => ({
      studioSubtitle: 'GAMPO ORIGINALS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f59e0b',
      maxWin: '2×',
      epicBonusStamp: 'CT vs T 1v1 DUEL',
      pillars: [
        {
          title: 'CT vs T Tactical 1v1 Showdown',
          tag: 'PICK YOUR FACTION',
          description: 'Choose Counter-Terrorist (Cyan) or Terrorist (Amber) and put armory CS2 skins or Virtual GC on the line in a pure 1v1 duel.',
          visualUrl: entry.cover,
          chips: ['CT SIDE', 'T SIDE', 'ARMORY LOADOUT'],
        },
        {
          title: 'Matched-Value Instant Bot Rooms',
          tag: 'TIGHT VALUE PARITY',
          description: 'Create a custom coinflip room or jump straight into live bot-hosted lobbies with fair proportional odds and 98.0% base return.',
          visualUrl: entry.cover,
          chips: ['INSTANT MATCH', 'OPEN ROOMS', '98% RTP'],
        },
        {
          title: 'Double-Up Armory Sweep',
          tag: 'MAX WIN · 2×',
          description: 'Call the metallic 3D coin flip cleanly to take home both loadouts and climb your CS2 Arena win streak.',
          visualUrl: '/assets/games/hosts/host-vault-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '2×',
          chips: ['50/50 FAIR FLIP', 'INSTANT SETTLE'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Launch Active 1v1 Coinflip' },
        { keys: 'CT / T Toggle', action: 'Switch Faction Coin Side' },
        { keys: 'Open Rooms', action: 'Challenge Matched Rival Loadouts' },
        { keys: '? Guide', action: 'Open Duel Odds & Room Rules' },
      ],
      paytableRows: [
        { id: 'sc-even', label: 'Exact-Value 1v1 Match (50/50)', badge: 'EVEN', accentHex: '#22d3ee', kind: 'tier', tiers: [{ label: 'Win Return', multiplier: 1.96, display: '~1.96× Pot' }] },
        { id: 'sc-under', label: 'Slight Underdog Match (45/55)', badge: 'EDGE', accentHex: '#f59e0b', kind: 'special', tiers: [{ label: 'Win Return', multiplier: 2.0, display: 'Up to 2.0×' }] },
        { id: 'sc-fav', label: 'Slight Favorite Match (55/45)', badge: 'FAVORITE', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Win Return', multiplier: 1.78, display: '~1.78×' }] },
      ],
    }),

    'lightning-dice': (entry) => ({
      studioSubtitle: 'GAMPO LIVE SHOWS',
      volatilityLevel: 5,
      volatilityLabel: 'Extreme',
      secondaryHex: '#38bdf8',
      maxWin: '1,000×',
      epicBonusStamp: '1,000× LIGHTNING TOWER',
      pillars: [
        {
          title: '3-Dice Transparent Tower Drop',
          tag: 'TOTALS 3 TO 18',
          description: 'Back any 3-dice sum from 3 to 18 — plus Low, High, Any Double, and Any Triple side markets — before three dice tumble through the illuminated baffle tower.',
          visualUrl: entry.cover,
          chips: ['3–18 SUMS', 'LOW / HIGH', 'ANY TRIPLE'],
        },
        {
          title: '1,000× Lightning Strikes',
          tag: 'RANDOM CHARGED TOTALS',
          description: 'Before every drop, high-voltage bolts supercharge selected dice totals with 50×, 100×, 250×, 500×, and up to 1,000× Lightning Multipliers.',
          visualUrl: entry.cover,
          chips: ['50×', '250×', '500×', '1,000×'],
        },
        {
          title: 'Triple-1 & Triple-6 Storm',
          tag: 'MAX WIN · 1,000×',
          description: 'Hit a lightning-struck extreme total (3 or 18) for the studio’s headline 1,000× electrified payout.',
          visualUrl: '/assets/games/hosts/host-gameshow-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '1,000×',
          chips: ['96.0% RTP', 'PROVABLY FAIR'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Drop Dice / Rebet Last Layout' },
        { keys: 'Grid Click', action: 'Place Chips on Totals 3–18 or Side Bets' },
        { keys: '2× / Clear', action: 'Double or Reset Active Table Chips' },
        { keys: '? Guide', action: 'View 3-Dice Odds & Lightning Tiers' },
      ],
      paytableRows: [
        { id: 'ld-ext', label: 'Totals 3 or 18 (1/216)', badge: '1,000× MAX', accentHex: '#facc15', kind: 'special', tiers: [{ label: 'Base', multiplier: 150 }, { label: 'Lightning', multiplier: 1000 }] },
        { id: 'ld-edge', label: 'Totals 4 or 17 (3/216)', badge: '500× MAX', accentHex: '#f97316', kind: 'special', tiers: [{ label: 'Base', multiplier: 50 }, { label: 'Lightning', multiplier: 500 }] },
        { id: 'ld-mid', label: 'Totals 5–7 & 14–16', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '5 / 16', multiplier: 25 }, { label: '6 / 15', multiplier: 15 }, { label: '7 / 14', multiplier: 10 }] },
        { id: 'ld-core', label: 'Totals 8–13 (Core Bell Curve)', accentHex: '#10b981', kind: 'tier', tiers: [{ label: '8 / 13', multiplier: 7 }, { label: '9 / 12', multiplier: 6 }, { label: '10 / 11', multiplier: 5 }] },
        { id: 'ld-side', label: 'Side Bets (Low/High, Double, Triple)', badge: 'SIDE', accentHex: '#a855f7', kind: 'tier', tiers: [{ label: 'Low/High', multiplier: 1.92 }, { label: 'Any Double', multiplier: 2.3 }, { label: 'Any Triple', multiplier: 34.5 }] },
      ],
    }),

    'ultimate-holdem': (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 2,
      volatilityLabel: 'Medium',
      secondaryHex: '#f5c451',
      maxWin: '500×',
      epicBonusStamp: '4× PLAY · 500:1 BLIND',
      pillars: [
        {
          title: 'Strategic 4× / 2× / 1× Play Streets',
          tag: 'PRE-FLOP · FLOP · RIVER',
          description: 'Lock in a bold 4× or 3× Play wager pre-flop with premium hole cards, check to see the Flop for a 2× Play, or wait for the River to Play 1× or Fold.',
          visualUrl: entry.cover,
          chips: ['4× PRE-FLOP', '2× FLOP', '1× RIVER'],
        },
        {
          title: '500:1 Blind & 50:1 Trips Bonus',
          tag: 'DUAL BONUS PAYTABLES',
          description: 'Beat the dealer with a Straight or better to unlock Blind bonus payouts up to 500:1, while the optional Trips side bet pays independently up to 50:1.',
          visualUrl: entry.cover,
          chips: ['BLIND 500:1', 'TRIPS 50:1', 'DEALER PAIR+'],
        },
        {
          title: 'VIP Heads-Up Velvet Salon',
          tag: 'MAX WIN · 500×',
          description: 'Outplay the house across five community cards with 97.8% optimal RTP and dealer-qualifies Pair+ protection on Ante.',
          visualUrl: '/assets/games/hosts/host-poker-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '500×',
          chips: ['97.8% RTP', 'HEADS-UP VIP'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Deal Hand / Check Street' },
        { keys: '4× / 3× / 2× / 1×', action: 'Commit Play Bet on Active Street' },
        { keys: 'Fold', action: 'Forfeit Ante & Blind on River' },
        { keys: '? Guide', action: 'Inspect Blind & Trips Paytables' },
      ],
      paytableRows: [
        { id: 'uth-rf', label: 'Royal Flush', badge: '500:1 BLIND', accentHex: '#facc15', kind: 'special', tiers: [{ label: 'Blind', multiplier: 500 }, { label: 'Trips', multiplier: 50 }] },
        { id: 'uth-sf', label: 'Straight Flush', badge: '50:1 BLIND', accentHex: '#f59e0b', kind: 'special', tiers: [{ label: 'Blind', multiplier: 50 }, { label: 'Trips', multiplier: 40 }] },
        { id: 'uth-4k', label: 'Four of a Kind', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Blind', multiplier: 10 }, { label: 'Trips', multiplier: 30 }] },
        { id: 'uth-fh', label: 'Full House / Flush / Straight', accentHex: '#10b981', kind: 'tier', tiers: [{ label: 'Full House', multiplier: 3 }, { label: 'Flush', multiplier: 1.5 }, { label: 'Straight', multiplier: 1 }] },
        { id: 'uth-trips', label: 'Three of a Kind (Trips Side Bet)', badge: 'TRIPS', accentHex: '#a855f7', kind: 'tier', tiers: [{ label: 'Trips Pay', multiplier: 3 }] },
      ],
    }),

    'mahjong-vip': (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 2,
      volatilityLabel: 'Medium',
      secondaryHex: '#f5cf6b',
      maxWin: '50×',
      epicBonusStamp: 'MACAU 136-TILE · 50× FAN',
      pillars: [
        {
          title: 'Macau 136-Tile VIP Parlor',
          tag: 'CHOW · PONG · KONG · HU',
          description: 'Play full 4-seat Macau Mahjong against three salon rivals with crisp ivory tiles, real-time Chow, Pong, and Kong claim prompts, and Tsumo self-draw wins.',
          visualUrl: entry.cover,
          chips: ['136 TILES', 'CHOW / PONG / KONG', 'TSUMO'],
        },
        {
          title: 'Live Tenpai Radar & Discard Coach',
          tag: 'SMART HAND GUIDANCE',
          description: 'Spot waiting tiles instantly whenever your hand reaches Tenpai, with optional smart discard hints and full Fan ladder tracking up to 13-Fan Grand hands.',
          visualUrl: entry.cover,
          chips: ['TENPAI RADAR', '13-FAN MAX', '96.2% RTP'],
        },
        {
          title: 'Mei-Ling · Jade Qipao Host',
          tag: 'MAX WIN · 50×',
          description: 'Claim Big Three Dragons or Thirteen Orphans beneath Mei-Ling’s emerald parlor lantern for the 50× Grand Fan jackpot.',
          visualUrl: '/assets/games/hosts/host-mahjong-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '50×',
          mascotName: 'Mei-Ling',
          mascotTitle: 'Jade Qipao Host',
          chips: ['50× GRAND FAN', 'VIP SALON'],
        },
      ],
      controls: [
        { keys: 'Click Tile', action: 'Select & Discard Active Hand Tile' },
        { keys: 'Claim Bar', action: 'Trigger Chow, Pong, Kong, or Hu' },
        { keys: 'Hint Toggle', action: 'Highlight Optimal Discard & Tenpai Waits' },
        { keys: '? Guide', action: 'Inspect Macau Fan Ladder & Tile Rules' },
      ],
      paytableRows: [
        { id: 'mj-grand', label: 'Big Three Dragons / Thirteen Orphans', badge: '13 FAN', accentHex: '#fde047', kind: 'special', tiers: [{ label: 'Grand Hu', multiplier: 50 }] },
        { id: 'mj-imp', label: 'Seven Pairs / Full Flush (Qing Yi Se)', badge: '8 FAN', accentHex: '#f5cf6b', kind: 'special', tiers: [{ label: 'Imperial Hu', multiplier: 16 }] },
        { id: 'mj-high', label: 'All Pongs / Half Flush (Hun Yi Se)', badge: '5 FAN', accentHex: '#34d399', kind: 'tier', tiers: [{ label: 'High Fan', multiplier: 8 }] },
        { id: 'mj-mid', label: 'All Chows (Ping Hu) / Dragon Pong', badge: '3 FAN', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Mid Fan', multiplier: 4 }] },
        { id: 'mj-base', label: 'Standard Hu (4 Melds + 1 Pair)', badge: '1 FAN', accentHex: '#cbd5e1', kind: 'tier', tiers: [{ label: 'Standard Hu', multiplier: 2 }] },
      ],
    }),

    'baccarat-squeeze': (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 1,
      volatilityLabel: 'Low',
      secondaryHex: '#fde68a',
      maxWin: '11×',
      epicBonusStamp: 'MACAU CARD PEEL · 98.9% RTP',
      pillars: [
        {
          title: 'Interactive Corner-Peel Squeeze',
          tag: 'DRAG OR TAP TO REVEAL',
          description: 'Peel back high-stakes Macau cards edge by edge — feel the tension of hidden pips before snapping into Natural 8s, Natural 9s, or dramatic third-card draws.',
          visualUrl: entry.cover,
          chips: ['CORNER PEEL', 'NATURAL 8 & 9', '8-DECK SHOE'],
        },
        {
          title: 'Full Macau Roadmap Scoreboard',
          tag: 'BEAD PLATE · BIG ROAD · BIG EYE BOY',
          description: 'Track streaks and shoe rhythm in real time across authentic Bead Plate, Big Road (with green Tie slashes), and Big Eye Boy derived roads.',
          visualUrl: entry.cover,
          chips: ['BEAD PLATE', 'BIG ROAD', 'BIG EYE BOY'],
        },
        {
          title: 'Hana · Macau Salon Host',
          tag: 'MAX WIN · 11×',
          description: 'Join Hana at the crimson velvet squeeze felt with 98.9% Banker/Player RTP, 8:1 Tie pushes, and 11:1 Player & Banker Pair side bets.',
          visualUrl: '/assets/games/hosts/host-baccarat-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '11×',
          mascotName: 'Hana',
          mascotTitle: 'Salon Host',
          chips: ['98.9% RTP', '11:1 PAIRS'],
        },
      ],
      controls: [
        { keys: 'Drag Card', action: 'Peel Corner to Reveal Pips Slowly' },
        { keys: 'Space', action: 'Deal Shoe / Instant Reveal All' },
        { keys: 'Chips', action: 'Stake Player, Banker, Tie & Pairs' },
        { keys: '? Guide', action: 'Review Third-Card Tableau & Payouts' },
      ],
      paytableRows: [
        { id: 'bsq-pair', label: 'Player Pair / Banker Pair', badge: '11:1', accentHex: '#fde68a', kind: 'special', tiers: [{ label: 'Pair Hit', multiplier: 12, display: '11:1 (12×)' }] },
        { id: 'bsq-tie', label: 'Tie (Main Bets Push)', badge: '8:1', accentHex: '#10b981', kind: 'special', tiers: [{ label: 'Tie Hit', multiplier: 9, display: '8:1 (9×)' }] },
        { id: 'bsq-player', label: 'Player Win', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: '1:1', multiplier: 2, display: '1:1 (2×)' }] },
        { id: 'bsq-banker', label: 'Banker Win (5% Commission)', accentHex: '#f43f5e', kind: 'tier', tiers: [{ label: '0.95:1', multiplier: 1.95, display: '0.95:1 (1.95×)' }] },
      ],
    }),

    'three-card-poker': (entry) => ({
      studioSubtitle: 'GAMPO VIP TABLES',
      volatilityLevel: 3,
      volatilityLabel: 'Med-High',
      secondaryHex: '#00e701',
      maxWin: '1,000×',
      epicBonusStamp: 'PAIR PLUS 50:1 · 6-CARD 1,000:1',
      pillars: [
        {
          title: 'Ante & Play (Q-High Qualification)',
          tag: 'Q-6-4 OPTIMAL STRATEGY',
          description: 'Receive three cards against the dealer — raise Play with Queen-6-4 or stronger. When the dealer fails to qualify below Queen-High, Ante pays 1:1 and Play pushes.',
          visualUrl: entry.cover,
          chips: ['Q-HIGH QUALIFY', 'ANTE BONUS 5:1', '97.9% RTP'],
        },
        {
          title: 'Pair Plus & 1,000:1 6-Card Bonus',
          tag: 'DUAL VEGAS SIDE MARKETS',
          description: 'Pair Plus rewards any Pair up to a 50:1 Mini Royal independently of the dealer, while the 6-Card Bonus combines all six cards for up to a 1,000:1 Royal Flush.',
          visualUrl: entry.cover,
          chips: ['PAIR PLUS 50:1', '6-CARD 1,000:1', 'STRAIGHT > FLUSH'],
        },
        {
          title: 'Cole · Poker Shark',
          tag: 'MAX WIN · 1,000×',
          description: 'Sit across from Cole on the midnight emerald felt where Straight beats Flush and a combined 6-Card Royal Flush explodes for 1,000:1.',
          visualUrl: '/assets/games/hosts/host-poker-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '1,000×',
          mascotName: 'Cole',
          mascotTitle: 'Poker Shark',
          chips: ['1,000:1 ROYAL', 'VEGAS FELT'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Deal 3 Cards / Confirm Play' },
        { keys: 'Play / Fold', action: 'Match Ante to Showdown or Fold' },
        { keys: 'Side Bets', action: 'Toggle Pair Plus & 6-Card Bonus Chips' },
        { keys: '? Guide', action: 'Inspect Vegas 3-Card & 6-Card Paytables' },
      ],
      paytableRows: [
        { id: 'tcp-6rf', label: '6-Card Royal Flush', badge: '1,000:1', accentHex: '#fde047', kind: 'special', tiers: [{ label: '6-Card Bonus', multiplier: 1000 }] },
        { id: 'tcp-mr', label: 'Mini Royal (A-K-Q Suited)', badge: '50:1 PP', accentHex: '#f59e0b', kind: 'special', tiers: [{ label: 'Pair Plus', multiplier: 50 }, { label: 'Ante Bonus', multiplier: 5 }] },
        { id: 'tcp-sf', label: 'Straight Flush / Trips', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Str Flush', multiplier: 40 }, { label: 'Trips', multiplier: 30 }] },
        { id: 'tcp-stfl', label: 'Straight / Flush / Pair (Pair Plus)', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Straight', multiplier: 6 }, { label: 'Flush', multiplier: 4 }, { label: 'Pair', multiplier: 1 }] },
      ],
    }),

    'derby-live': (entry) => ({
      studioSubtitle: 'GAMPO LIVE SHOWS',
      volatilityLevel: 4,
      volatilityLabel: 'High',
      secondaryHex: '#f5c451',
      maxWin: '120×',
      epicBonusStamp: '6-STEED PHOTO FINISH · 120×',
      pillars: [
        {
          title: '6-Lane Cyber-Steed Turf Sprint',
          tag: 'REAL-TIME PHOTO FINISH',
          description: 'Back Neon Comet, Emerald Bolt, Obsidian Fury, Gold Sovereign, Prism Nova, or Crimson Phantom as six illuminated cyber-steeds surge neck-and-neck to the wire.',
          visualUrl: entry.cover,
          chips: ['6 CYBER STEEDS', '2.2×–18.5× WIN', 'PHOTO FINISH'],
        },
        {
          title: 'Win, Place (Top 2) & Exacta Tickets',
          tag: 'MULTI-TICKET RACING SLIP',
          description: 'Lock in steady Top-2 Place coverage, back a straight Win favorite or longshot, or call the exact 1st→2nd Exacta order for up to 120×.',
          visualUrl: entry.cover,
          chips: ['WIN', 'PLACE TOP-2', 'EXACTA 120×'],
        },
        {
          title: 'Nova · Cyber Derby Announcer',
          tag: 'MAX WIN · 120×',
          description: 'Nova calls every furlong surge and photo-finish sprint at the neon stadium with calibrated 96.0% RTP and provably fair finish seeds.',
          visualUrl: '/assets/games/hosts/host-gameshow-win.webp',
          fallbackVisualUrl: entry.cover,
          isMascotPortrait: true,
          maxWinHighlight: '120×',
          mascotName: 'Nova',
          mascotTitle: 'Show Host',
          chips: ['96.0% RTP', '120× EXACTA'],
        },
      ],
      controls: [
        { keys: 'Space', action: 'Start Race / Quick Rebet Slip' },
        { keys: 'Win / Place / Exacta', action: 'Switch Ticket Mode Before Post Time' },
        { keys: 'Runner Lanes', action: 'Pick 1st & 2nd Contenders on the Board' },
        { keys: '? Guide', action: 'Review Odds Range & Exacta Rules' },
      ],
      paytableRows: [
        { id: 'dl-exacta', label: 'Longshot Exacta (Exact 1st → 2nd)', badge: '120× MAX', accentHex: '#facc15', kind: 'special', tiers: [{ label: 'Mid Exacta', multiplier: 35 }, { label: 'Max Cap', multiplier: 120 }] },
        { id: 'dl-long', label: 'Longshot Win (Lane 5–6)', accentHex: '#f43f5e', kind: 'tier', tiers: [{ label: 'Win', multiplier: 13 }, { label: 'Top Longshot', multiplier: 18.5 }] },
        { id: 'dl-mid', label: 'Mid-Field Contender Win', accentHex: '#38bdf8', kind: 'tier', tiers: [{ label: 'Win', multiplier: 5.5 }, { label: 'Place Top-2', multiplier: 2.4 }] },
        { id: 'dl-fav', label: 'Race Favorite Win / Place', accentHex: '#00e701', kind: 'tier', tiers: [{ label: 'Win', multiplier: 2.2 }, { label: 'Place Top-2', multiplier: 1.45 }] },
      ],
    }),
  }
}

const CUSTOM_BLUEPRINTS = buildCustomBlueprints()

function buildFallbackGuide(entry: CatalogEntry): GameGuideSpec {
  const vol = mapVolatility(entry.volatility)
  const maxWin = entry.maxWin ?? (entry.maxMult ? `${entry.maxMult.toLocaleString('en-US')}×` : '100×')
  const studioSubtitle =
    entry.category === 'tables'
      ? 'GAMPO VIP TABLES'
      : entry.category === 'slots'
        ? 'GAMPO SLOT STUDIO'
        : entry.category === 'arcade'
          ? 'GAMPO ARCADE'
          : 'GAMPO ORIGINALS'

  return {
    slug: entry.slug,
    title: entry.title,
    subtitle: entry.subtitle,
    studioSubtitle,
    category: entry.category,
    engine: entry.engine,
    rtpPct: entry.rtpPct,
    houseEdgePct: entry.houseEdgePct,
    volatilityLevel: vol.level,
    volatilityLabel: vol.label,
    accentHex: entry.accent,
    secondaryHex: '#00e701',
    backdropUrl: entry.cover,
    coverUrl: entry.cover,
    maxWin,
    pillars: [
      {
        title: entry.mechanicLabel ?? entry.subtitle,
        tag: 'SIGNATURE MECHANIC',
        description: entry.probabilitySummary,
        visualUrl: entry.cover,
        chips: [`${entry.rtpPct.toFixed(1)}% RTP`, entry.engine.toUpperCase()],
      },
      {
        title: 'Dynamic Studio Odds',
        tag: 'STRICT · BALANCED · LUCKY',
        description: 'Explore provably fair Virtual GC rounds with transparent expected return, live PnL telemetry, and instant Spacebar pacing.',
        visualUrl: entry.cover,
        chips: ['PROVABLY FAIR', 'TURBO ⚡'],
      },
      {
        title: `${entry.title} Spotlight`,
        tag: `MAX WIN · ${maxWin}`,
        description: `Push your strategy cleanly with Virtual GC toward a ${maxWin} max payout ceiling.`,
        visualUrl: entry.cover,
        maxWinHighlight: maxWin,
        chips: [maxWin, 'VIRTUAL GC'],
      },
    ],
    controls: DEFAULT_PLAY_CONTROLS,
    paytableRows: [
      {
        id: `${entry.slug}-base`,
        label: 'Standard Win Tier',
        accentHex: entry.accent,
        kind: 'tier',
        tiers: [
          { label: 'Base', multiplier: 2 },
          { label: 'Boosted', multiplier: 5 },
        ],
      },
    ],
    paytableMode: 'payout-tiers',
    probabilitySummary: entry.probabilitySummary,
  }
}

function buildGuideForEntry(entry: CatalogEntry): GameGuideSpec {
  const templateId = TEMPLATE_BY_CATALOG_SLUG[entry.slug]
  if (templateId && SLOT_TEMPLATES[templateId]) {
    return buildTemplateSlotGuide(entry, templateId)
  }

  const factory = CUSTOM_BLUEPRINTS[entry.slug]
  if (factory) {
    const bp = factory(entry)
    return {
      slug: entry.slug,
      title: entry.title,
      subtitle: entry.subtitle,
      studioSubtitle: bp.studioSubtitle,
      category: entry.category,
      engine: entry.engine,
      rtpPct: entry.rtpPct,
      houseEdgePct: entry.houseEdgePct,
      volatilityLevel: bp.volatilityLevel,
      volatilityLabel: bp.volatilityLabel,
      accentHex: entry.accent,
      secondaryHex: bp.secondaryHex,
      backdropUrl: bp.backdropUrl ?? entry.cover,
      coverUrl: entry.cover,
      maxWin: bp.maxWin,
      epicBonusStamp: bp.epicBonusStamp,
      pillars: bp.pillars,
      controls: bp.controls,
      paytableRows: bp.paytableRows,
      paytableMode: bp.paytableMode ?? 'payout-tiers',
      probabilitySummary: entry.probabilitySummary,
    }
  }

  return buildFallbackGuide(entry)
}

export const GAME_GUIDES: Record<string, GameGuideSpec> = Object.fromEntries(
  GAME_CATALOG.map((entry) => [entry.slug, buildGuideForEntry(entry)]),
)

const ALIAS_TO_SLUG: Record<string, string> = Object.fromEntries(
  GAME_CATALOG.flatMap((entry) => entry.aliases.map((alias) => [alias.toLowerCase(), entry.slug])),
)

export function getGameGuide(slug: GameSlug | string): GameGuideSpec {
  const normalized = typeof slug === 'string' ? slug.trim().toLowerCase() : ''
  if (normalized && GAME_GUIDES[normalized]) {
    return GAME_GUIDES[normalized]
  }
  const aliasTarget = normalized ? ALIAS_TO_SLUG[normalized] : undefined
  if (aliasTarget && GAME_GUIDES[aliasTarget]) {
    return GAME_GUIDES[aliasTarget]
  }
  const entry = catalogBySlug[normalized] ?? getGame(normalized)
  return GAME_GUIDES[entry.slug] ?? buildFallbackGuide(entry)
}

export function getAllGameGuides(): GameGuideSpec[] {
  return GAME_CATALOG.map((entry) => GAME_GUIDES[entry.slug])
}
