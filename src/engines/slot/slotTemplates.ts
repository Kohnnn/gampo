import { round2 } from '../../core/format'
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
] as const

export type StandaloneSlotId = (typeof STANDALONE_SLOT_IDS)[number]
export type SlotTemplateId = StandaloneSlotId | 'tome-of-life'

export type SlotMechanicFamily =
  | 'megaways'
  | 'tumble'
  | 'expanding-wilds'
  | 'collector'
  | 'classic'

export type SlotVolatility = 'Low' | 'Medium' | 'Med-High' | 'High' | 'Very High'

export type SlotSymbolKind = 'regular' | 'wild' | 'scatter' | 'bonus' | 'multiplier'

export interface SlotSymbolDefinition {
  id: string
  label: string
  kind: SlotSymbolKind
  color: number
  weight: number
  asset: string
  payouts: Record<number, number>
}

export interface SlotAtmosphere {
  surface: number
  surfaceDeep: number
  rim: number
  glow: number
  highlight: number
  accentHex: string
}

export interface SlotTemplate {
  id: SlotTemplateId
  title: string
  subtitle: string
  mechanicFamily: SlotMechanicFamily
  mechanicLabel: string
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
  /** A direct, user-facing disclosure suitable for the simulator UI. */
  rtpDisclosure: string
}

const asset = (path: string) => `/assets/games/slots/${path}`
const cover = (slug: string) => `/images/covers/generated/${slug}.webp`

interface TemplateConfig {
  id: SlotTemplateId
  title: string
  subtitle: string
  mechanicFamily: SlotMechanicFamily
  mechanicLabel: string
  volatility: SlotVolatility
  maxWin: string
  coverPath?: string
  nominalRtpPct: number
  directory: string
  prefix: string
  reels?: number
  rows?: number
  minRows?: number
  maxRows?: number
  freeSpinCount?: number
  duelMaxMultiplier?: number
  collectorValues?: readonly number[]
  atmosphere: SlotAtmosphere
  premiumLabels?: [string, string, string]
}

interface CalibrationProfile {
  payScale: number
  wildWeight: number
  scatterWeight: number
  bonusWeight: number
  multiplierWeight: number
}

// Per-family & geometry calibration profiles keeping free-spin retriggers sub-critical
// and effective RTP centered around each title's nominal ~96% target.
function calibrationFor(cfg: TemplateConfig): CalibrationProfile {
  const reels = cfg.reels ?? 5
  const rows = cfg.rows ?? 3
  const cells = reels * rows
  const fs = cfg.freeSpinCount ?? 8
  const baseScatter = cells >= 30 ? 2.4 : cells >= 25 ? 3.0 : cells >= 20 ? 3.8 : 4.6
  if (cfg.mechanicFamily === 'megaways') {
    const isMystery = cfg.id === 'mansion-megaways'
    return { payScale: isMystery ? 0.147 : 0.166, wildWeight: 4, scatterWeight: 2.8, bonusWeight: 2.5, multiplierWeight: 2 }
  }
  if (cfg.mechanicFamily === 'tumble') {
    const payScale = reels >= 6 ? 0.455 : fs >= 10 ? 0.62 : 0.655
    return {
      payScale,
      wildWeight: 4,
      scatterWeight: baseScatter,
      bonusWeight: 2.5,
      multiplierWeight: 2,
    }
  }
  if (cfg.mechanicFamily === 'expanding-wilds') {
    const maxDuel = cfg.duelMaxMultiplier ?? 25
    const payScale =
      rows >= 5
        ? 0.062
        : maxDuel >= 50
          ? 0.144
          : fs >= 10
            ? 0.149
            : 0.155
    return {
      payScale,
      wildWeight: rows >= 5 ? 2.6 : 3.4,
      scatterWeight: baseScatter,
      bonusWeight: 2.5,
      multiplierWeight: 2,
    }
  }
  if (cfg.mechanicFamily === 'collector') {
    return {
      payScale: fs >= 10 ? 1.48 : 1.32,
      wildWeight: 4.5,
      scatterWeight: baseScatter,
      bonusWeight: 2.5,
      multiplierWeight: 2,
    }
  }
  return {
    payScale: fs >= 10 ? 3.35 : 3.35,
    wildWeight: 7.5,
    scatterWeight: baseScatter,
    bonusWeight: 3,
    multiplierWeight: 2.5,
  }
}

function scaledPayouts(base: Record<number, number>, scale: number): Record<number, number> {
  return Object.fromEntries(
    Object.entries(base).map(([count, mult]) => [Number(count), Math.max(0.01, round2(mult * scale))]),
  )
}

function buildSymbols(cfg: TemplateConfig): SlotSymbolDefinition[] {
  const { directory, prefix, atmosphere } = cfg
  const [heroLabel, mid1Label, mid2Label] = cfg.premiumLabels ?? ['HERO', 'RELIC', 'CREST']
  const profile = calibrationFor(cfg)
  const scale = profile.payScale * (cfg.nominalRtpPct / 96.0)

  // Keep the 5 rank symbols first so existing deterministic tests that destructure
  // the first 5 regular symbols remain 100% stable across all templates.
  const ranks: SlotSymbolDefinition[] = [
    { id: `${prefix}-A`, label: 'A', kind: 'regular', color: atmosphere.rim, weight: 16, asset: asset(`${directory}/slot-rank-${prefix}-A.webp`), payouts: scaledPayouts({ 3: 1.2, 4: 2.4, 5: 5, 6: 9 }, scale) },
    { id: `${prefix}-K`, label: 'K', kind: 'regular', color: 0xe9c46a, weight: 18, asset: asset(`${directory}/slot-rank-${prefix}-K.webp`), payouts: scaledPayouts({ 3: 0.8, 4: 1.5, 5: 3, 6: 6 }, scale) },
    { id: `${prefix}-Q`, label: 'Q', kind: 'regular', color: 0x7dd3fc, weight: 20, asset: asset(`${directory}/slot-rank-${prefix}-Q.webp`), payouts: scaledPayouts({ 3: 0.6, 4: 1.1, 5: 2.2, 6: 4.5 }, scale) },
    { id: `${prefix}-J`, label: 'J', kind: 'regular', color: 0xc4b5fd, weight: 22, asset: asset(`${directory}/slot-rank-${prefix}-J.webp`), payouts: scaledPayouts({ 3: 0.45, 4: 0.8, 5: 1.6, 6: 3.2 }, scale) },
    { id: `${prefix}-10`, label: '10', kind: 'regular', color: 0xfda4af, weight: 24, asset: asset(`${directory}/slot-rank-${prefix}-10.webp`), payouts: scaledPayouts({ 3: 0.35, 4: 0.6, 5: 1.2, 6: 2.5 }, scale) },
  ]

  const premiums: SlotSymbolDefinition[] = [
    { id: `${prefix}-mid1`, label: mid1Label, kind: 'regular', color: atmosphere.glow, weight: 11, asset: asset(`${directory}/${prefix}-mid1.webp`), payouts: scaledPayouts({ 3: 2.0, 4: 4.5, 5: 10, 6: 18 }, scale) },
    { id: `${prefix}-mid2`, label: mid2Label, kind: 'regular', color: atmosphere.highlight, weight: 13, asset: asset(`${directory}/${prefix}-mid2.webp`), payouts: scaledPayouts({ 3: 1.6, 4: 3.5, 5: 7.5, 6: 14 }, scale) },
    { id: `${prefix}-hero`, label: heroLabel, kind: 'regular', color: atmosphere.rim, weight: 8, asset: asset(`${directory}/${prefix}-hero.webp`), payouts: scaledPayouts({ 3: 3.0, 4: 7.5, 5: 18, 6: 32 }, scale) },
  ]

  const specials: SlotSymbolDefinition[] = [
    { id: `${prefix}-wild`, label: 'WILD', kind: 'wild', color: 0xf6c453, weight: profile.wildWeight, asset: asset(`${directory}/${prefix}-hero.webp`), payouts: scaledPayouts({ 3: 2.5, 4: 6, 5: 15, 6: 28 }, scale) },
    { id: `${prefix}-scatter`, label: 'SCATTER', kind: 'scatter', color: 0xf59e0b, weight: profile.scatterWeight, asset: asset(`${directory}/${prefix}-bonus.webp`), payouts: scaledPayouts({ 3: 2, 4: 8, 5: 20, 6: 40 }, scale) },
    { id: `${prefix}-bonus`, label: 'BONUS', kind: 'bonus', color: 0x34d399, weight: profile.bonusWeight, asset: asset(`${directory}/${prefix}-mid2.webp`), payouts: scaledPayouts({ 3: 3, 4: 10, 5: 30, 6: 50 }, scale) },
    { id: `${prefix}-multiplier`, label: 'MULT', kind: 'multiplier', color: 0xfef08a, weight: profile.multiplierWeight, asset: asset(`${directory}/${prefix}-mid1.webp`), payouts: scaledPayouts({ 3: 2, 4: 4, 5: 8, 6: 16 }, scale) },
  ]

  return [...ranks, ...premiums, ...specials]
}

function createTemplate(cfg: TemplateConfig): SlotTemplate {
  return {
    id: cfg.id,
    title: cfg.title,
    subtitle: cfg.subtitle,
    mechanicFamily: cfg.mechanicFamily,
    mechanicLabel: cfg.mechanicLabel,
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
    rtpDisclosure: `Nominal RTP target ${cfg.nominalRtpPct.toFixed(1)}% for this practice-credit paytable. Realized round results vary.`,
  }
}

export const SLOT_TEMPLATES: Record<SlotTemplateId, SlotTemplate> = {
  'vault-rush': createTemplate({
    id: 'vault-rush',
    title: 'Vault Rush',
    subtitle: 'Hold & Win Vault Multipliers',
    mechanicFamily: 'collector',
    mechanicLabel: 'Hold & Win Collector',
    volatility: 'High',
    maxWin: '5,000×',
    nominalRtpPct: 96.0,
    directory: 'vault',
    prefix: 'vault-rush',
    reels: 5,
    rows: 3,
    freeSpinCount: 8,
    collectorValues: [0.3, 0.6, 1.5, 3, 6, 15],
    premiumLabels: ['VAULT', 'GOLD', 'KEY'],
    atmosphere: { surface: 0x172231, surfaceDeep: 0x090f1a, rim: 0xf5c84b, glow: 0xffdb74, highlight: 0xfff2b2, accentHex: '#f5c84b' },
  }),
  'river-catcher': createTemplate({
    id: 'river-catcher',
    title: 'River Catcher',
    subtitle: 'Fisherman Collector Wilds',
    mechanicFamily: 'collector',
    mechanicLabel: 'Fisherman Collector',
    volatility: 'High',
    maxWin: '4,000×',
    nominalRtpPct: 96.2,
    directory: 'catcher',
    prefix: 'river-catcher',
    reels: 5,
    rows: 3,
    freeSpinCount: 10,
    collectorValues: [0.25, 0.5, 1.25, 2.5, 6, 12],
    premiumLabels: ['CATCH', 'LURE', 'FLOAT'],
    atmosphere: { surface: 0x102d2b, surfaceDeep: 0x061513, rim: 0xffd24d, glow: 0x65e0b0, highlight: 0xc6ffe5, accentHex: '#65e0b0' },
  }),
  'dust-rail': createTemplate({
    id: 'dust-rail',
    title: 'Dust Rail',
    subtitle: 'Sticky Wild Express Re-Spins',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Sticky Wild Re-Spins',
    volatility: 'Med-High',
    maxWin: '5,000×',
    nominalRtpPct: 96.0,
    directory: 'western',
    prefix: 'dust-rail',
    reels: 5,
    rows: 4,
    freeSpinCount: 8,
    duelMaxMultiplier: 25,
    premiumLabels: ['EXPRESS', 'BADGE', 'CARGO'],
    atmosphere: { surface: 0x332016, surfaceDeep: 0x120b08, rim: 0xf1cc48, glow: 0xff8b45, highlight: 0xffe3a1, accentHex: '#f1cc48' },
  }),
  'storm-banner': createTemplate({
    id: 'storm-banner',
    title: 'Storm Banner',
    subtitle: 'Expanding Lightning Wild Reels',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Lightning Wild Reels',
    volatility: 'High',
    maxWin: '6,000×',
    nominalRtpPct: 96.4,
    directory: 'mythic',
    prefix: 'storm-banner',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    duelMaxMultiplier: 25,
    premiumLabels: ['VALKYRIE', 'HAMMER', 'SHIELD'],
    atmosphere: { surface: 0x142b46, surfaceDeep: 0x071323, rim: 0x9dd7ff, glow: 0x58b8ff, highlight: 0xe8f7ff, accentHex: '#9dd7ff' },
  }),
  'bassline-bonus': createTemplate({
    id: 'bassline-bonus',
    title: 'Bassline Bonus',
    subtitle: 'Cascading Equalizer Multiplier Trail',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Equalizer Cascade',
    volatility: 'High',
    maxWin: '5,000×',
    nominalRtpPct: 96.0,
    directory: 'rock',
    prefix: 'bassline-bonus',
    reels: 5,
    rows: 4,
    freeSpinCount: 8,
    premiumLabels: ['AMP', 'GUITAR', 'VINYL'],
    atmosphere: { surface: 0x241231, surfaceDeep: 0x0d0a1b, rim: 0xff5fb7, glow: 0x4cc9f0, highlight: 0xffd7f0, accentHex: '#ff5fb7' },
  }),
  'scarab-spin': createTemplate({
    id: 'scarab-spin',
    title: 'Scarab Spin',
    subtitle: 'Expanding Book Scatter Symbol',
    mechanicFamily: 'classic',
    mechanicLabel: 'Book Scatter Expand',
    volatility: 'High',
    maxWin: '5,000×',
    nominalRtpPct: 96.2,
    directory: 'mythic',
    prefix: 'scarab-spin',
    reels: 5,
    rows: 3,
    freeSpinCount: 10,
    premiumLabels: ['SCARAB', 'ANKH', 'CROWN'],
    atmosphere: { surface: 0x1b2925, surfaceDeep: 0x080f0d, rim: 0xffcf5a, glow: 0x55d79b, highlight: 0xe2ffc1, accentHex: '#ffcf5a' },
  }),
  bars: createTemplate({
    id: 'bars',
    title: 'Bars',
    subtitle: 'Classic Neon Bar Respins',
    mechanicFamily: 'classic',
    mechanicLabel: 'Classic Bar Respins',
    volatility: 'Low',
    maxWin: '1,000×',
    nominalRtpPct: 96.5,
    directory: 'classic',
    prefix: 'bars',
    reels: 5,
    rows: 3,
    freeSpinCount: 8,
    premiumLabels: ['TRIPLE BAR', 'SEVEN', 'BELL'],
    atmosphere: { surface: 0x2c1720, surfaceDeep: 0x12080d, rim: 0xffd166, glow: 0xff6b6b, highlight: 0xfff0bc, accentHex: '#ffd166' },
  }),
  'blue-samurai': createTemplate({
    id: 'blue-samurai',
    title: 'Blue Samurai',
    subtitle: 'Samurai Slash Expanding Wilds & Free Spins',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Samurai Slash Wilds',
    volatility: 'High',
    maxWin: '8,000×',
    nominalRtpPct: 96.3,
    directory: 'cyber',
    prefix: 'blue-samurai',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    duelMaxMultiplier: 25,
    premiumLabels: ['SHOGUN', 'KATANA', 'HELM'],
    atmosphere: { surface: 0x10243a, surfaceDeep: 0x060d18, rim: 0x4cc9f0, glow: 0x4c7dff, highlight: 0xd4ecff, accentHex: '#4cc9f0' },
  }),
  'wanted-revelation': createTemplate({
    id: 'wanted-revelation',
    title: 'Wanted Revelation',
    subtitle: 'Duel Multiplier Wilds up to 100×',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Duel Multipliers 100×',
    volatility: 'Very High',
    maxWin: '12,500×',
    nominalRtpPct: 96.3,
    directory: 'wanted',
    prefix: 'wanted-revelation',
    reels: 5,
    rows: 5,
    freeSpinCount: 10,
    duelMaxMultiplier: 100,
    premiumLabels: ['OUTLAW', 'REVOLVER', 'POSTER'],
    atmosphere: { surface: 0x2c2016, surfaceDeep: 0x100a07, rim: 0xf6a141, glow: 0xffcf5a, highlight: 0xfff0b8, accentHex: '#f6a141' },
  }),
  'gates-ascent': createTemplate({
    id: 'gates-ascent',
    title: 'Gates Ascent',
    subtitle: 'Pay-Anywhere Tumble + Global Multiplier Orbs',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Pay-Anywhere Tumble',
    volatility: 'Very High',
    maxWin: '10,000×',
    nominalRtpPct: 96.5,
    directory: 'olympus',
    prefix: 'gates-ascent',
    reels: 6,
    rows: 5,
    freeSpinCount: 10,
    premiumLabels: ['ZEUS', 'CROWN', 'CHALICE'],
    atmosphere: { surface: 0x25221a, surfaceDeep: 0x0d0d0b, rim: 0xfbcd5b, glow: 0xd6f0ff, highlight: 0xfff8d4, accentHex: '#fbcd5b' },
  }),
  'bass-bayou': createTemplate({
    id: 'bass-bayou',
    title: 'Bass Bayou',
    subtitle: 'Bayou Money Symbol Collector',
    mechanicFamily: 'collector',
    mechanicLabel: 'Money Collector',
    volatility: 'Med-High',
    maxWin: '4,500×',
    nominalRtpPct: 96.2,
    directory: 'bayou',
    prefix: 'bass-bayou',
    reels: 5,
    rows: 3,
    freeSpinCount: 10,
    collectorValues: [0.3, 0.6, 1.5, 3, 6, 15],
    premiumLabels: ['BASS', 'LANTERN', 'SKIFF'],
    atmosphere: { surface: 0x162b23, surfaceDeep: 0x07120e, rim: 0x9bd86b, glow: 0x59d6a0, highlight: 0xe2ffba, accentHex: '#9bd86b' },
  }),
  'mummy-cascade': createTemplate({
    id: 'mummy-cascade',
    title: 'Mummy Cascade',
    subtitle: 'Cascading Tumble Grid + Progressive Multiplier',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Tumble Cascade',
    volatility: 'High',
    maxWin: '7,500×',
    nominalRtpPct: 96.2,
    directory: 'mummy',
    prefix: 'mummy-cascade',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    premiumLabels: ['PHARAOH', 'URN', 'RELIC'],
    atmosphere: { surface: 0x332117, surfaceDeep: 0x120a07, rim: 0xf57c4a, glow: 0xffb35b, highlight: 0xffe0a4, accentHex: '#f57c4a' },
  }),
  'phoenix-megaways': createTemplate({
    id: 'phoenix-megaways',
    title: 'Phoenix Megaways',
    subtitle: 'Variable 2–7 Row Megaways + Rising Multiplier',
    mechanicFamily: 'megaways',
    mechanicLabel: 'Megaways Cascade',
    volatility: 'Very High',
    maxWin: '15,000×',
    nominalRtpPct: 96.4,
    directory: 'phoenix',
    prefix: 'phoenix-megaways',
    reels: 6,
    rows: 6,
    minRows: 2,
    maxRows: 6,
    freeSpinCount: 10,
    premiumLabels: ['PHOENIX', 'PLUME', 'EMBER'],
    atmosphere: { surface: 0x32170e, surfaceDeep: 0x130604, rim: 0xff6b3a, glow: 0xffbd54, highlight: 0xfff0b2, accentHex: '#ff6b3a' },
  }),
  'mansion-megaways': createTemplate({
    id: 'mansion-megaways',
    title: 'Mansion Megaways',
    subtitle: 'Variable Row Megaways + Mystery Symbols',
    mechanicFamily: 'megaways',
    mechanicLabel: 'Megaways Mystery',
    volatility: 'High',
    maxWin: '12,000×',
    nominalRtpPct: 96.3,
    directory: 'mansion',
    prefix: 'mansion-megaways',
    reels: 6,
    rows: 6,
    minRows: 2,
    maxRows: 6,
    freeSpinCount: 10,
    premiumLabels: ['MANOR', 'CHANDELIER', 'SIGNET'],
    atmosphere: { surface: 0x211931, surfaceDeep: 0x0c0815, rim: 0xa47cff, glow: 0xe28aff, highlight: 0xf4dcff, accentHex: '#a47cff' },
  }),
  'ghostblade-strike': createTemplate({
    id: 'ghostblade-strike',
    title: 'Ghostblade Strike',
    subtitle: 'Slash Split Wilds + Bonus Spins',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Slash Split Wilds',
    volatility: 'High',
    maxWin: '8,500×',
    nominalRtpPct: 96.2,
    directory: 'ronin',
    prefix: 'ghostblade-strike',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    duelMaxMultiplier: 25,
    premiumLabels: ['RONIN', 'BLADE', 'MASK'],
    atmosphere: { surface: 0x142732, surfaceDeep: 0x071017, rim: 0x5fd1ff, glow: 0x9ce8ff, highlight: 0xe5fbff, accentHex: '#5fd1ff' },
  }),
  'iron-fist': createTemplate({
    id: 'iron-fist',
    title: 'Iron Fist',
    subtitle: 'Knockout Expanding Multiplier Reels',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Knockout Wild Reels',
    volatility: 'Very High',
    maxWin: '10,000×',
    nominalRtpPct: 96.1,
    directory: 'iron',
    prefix: 'iron-fist',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    duelMaxMultiplier: 50,
    premiumLabels: ['GAUNTLET', 'BELT', 'RING'],
    atmosphere: { surface: 0x2a211c, surfaceDeep: 0x100b09, rim: 0xff7b3a, glow: 0xffbb62, highlight: 0xffe0b8, accentHex: '#ff7b3a' },
  }),
  'coop-cluck': createTemplate({
    id: 'coop-cluck',
    title: 'Coop Cluck',
    subtitle: 'Golden Egg Tumble Cascades',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Golden Egg Cascade',
    volatility: 'Med-High',
    maxWin: '5,000×',
    nominalRtpPct: 96.2,
    directory: 'coop',
    prefix: 'coop-cluck',
    reels: 5,
    rows: 4,
    freeSpinCount: 8,
    premiumLabels: ['ROOSTER', 'EGG', 'BARN'],
    atmosphere: { surface: 0x32251a, surfaceDeep: 0x110c08, rim: 0xffd166, glow: 0xff9d4d, highlight: 0xfff1bd, accentHex: '#ffd166' },
  }),
  'miko-spirit': createTemplate({
    id: 'miko-spirit',
    title: 'Miko Spirit',
    subtitle: 'Lantern Sticky Wilds + Free Spins',
    mechanicFamily: 'expanding-wilds',
    mechanicLabel: 'Lantern Sticky Wilds',
    volatility: 'High',
    maxWin: '7,500×',
    nominalRtpPct: 96.2,
    directory: 'spirit',
    prefix: 'miko-spirit',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    duelMaxMultiplier: 25,
    premiumLabels: ['SHRINE', 'LANTERN', 'TALISMAN'],
    atmosphere: { surface: 0x2b1829, surfaceDeep: 0x110812, rim: 0xff8db4, glow: 0xd59bff, highlight: 0xffe6f0, accentHex: '#ff8db4' },
  }),
  'forge-anvil': createTemplate({
    id: 'forge-anvil',
    title: 'Forge Anvil',
    subtitle: 'Hammer Multiplier Forge Cascades',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Forge Multiplier Tumble',
    volatility: 'High',
    maxWin: '8,000×',
    nominalRtpPct: 96.0,
    directory: 'forge',
    prefix: 'forge-anvil',
    reels: 5,
    rows: 4,
    freeSpinCount: 10,
    premiumLabels: ['ANVIL', 'HAMMER', 'INGOT'],
    atmosphere: { surface: 0x2c1b16, surfaceDeep: 0x110907, rim: 0xffae44, glow: 0xff633b, highlight: 0xffe0a0, accentHex: '#ffae44' },
  }),
  'gummy-drops': createTemplate({
    id: 'gummy-drops',
    title: 'Gummy Drops',
    subtitle: 'Cluster/Tumble Candy Bombs',
    mechanicFamily: 'tumble',
    mechanicLabel: 'Cluster Candy Bombs',
    volatility: 'Very High',
    maxWin: '10,000×',
    nominalRtpPct: 96.4,
    directory: 'gummy',
    prefix: 'gummy-drops',
    reels: 6,
    rows: 5,
    freeSpinCount: 10,
    premiumLabels: ['BEAR', 'BOMB', 'STAR'],
    atmosphere: { surface: 0x2a1630, surfaceDeep: 0x100914, rim: 0xff66c4, glow: 0x65e7ff, highlight: 0xffe2f5, accentHex: '#ff66c4' },
  }),
  'tome-of-life': createTemplate({
    id: 'tome-of-life',
    title: 'Tome of Life',
    subtitle: 'Chapter and relic reveal',
    mechanicFamily: 'classic',
    mechanicLabel: 'Chapter Wild Expand',
    volatility: 'High',
    maxWin: '5,000×',
    coverPath: '/assets/games/covers/tomeoflife.png',
    nominalRtpPct: 96.5,
    directory: 'mummy',
    prefix: 'mummy-cascade',
    reels: 5,
    rows: 3,
    freeSpinCount: 8,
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
}
