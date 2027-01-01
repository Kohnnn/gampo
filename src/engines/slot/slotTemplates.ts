import { round2 } from '../../core/format'
import type { FairnessReceipt } from '../../core/types'

export type SlotTemplateId =
  | 'vault-rush'
  | 'coop-cluck'
  | 'tome-of-life'
  | 'cyber-neon'
  | 'gold-dynasty'
  | 'emerald-vault'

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

export interface SlotTemplate {
  id: SlotTemplateId
  title: string
  subtitle: string
  nominalRtpPct: number
  reels: number
  rows: number
  freeSpinCount: number
  multiplier: number
  symbols: readonly SlotSymbolDefinition[]
  /** A direct, user-facing disclosure suitable for the simulator UI. */
  rtpDisclosure: string
}

const asset = (path: string) => `/assets/games/slots/${path}`

type GeometryProfile = {
  payScale: number
  wildWeight: number
  scatterWeight: number
  bonusWeight: number
  multiplierWeight: number
}

// Calibrated per reel/row geometry so effective RTP (base + free spins) tracks
// each template's nominal ~96% RTP target with bounded sub-critical free-spin retriggers.
const GEOMETRY_PROFILES: Record<string, GeometryProfile> = {
  '5x3': { payScale: 0.878, wildWeight: 8, scatterWeight: 5, bonusWeight: 3, multiplierWeight: 3 },
  '5x4': { payScale: 0.78, wildWeight: 6, scatterWeight: 4, bonusWeight: 3, multiplierWeight: 2 },
  '6x5': { payScale: 0.644, wildWeight: 5, scatterWeight: 2.5, bonusWeight: 2, multiplierWeight: 1.5 },
}

function scaledPayouts(base: Record<number, number>, scale: number): Record<number, number> {
  return Object.fromEntries(
    Object.entries(base).map(([count, mult]) => [Number(count), round2(mult * scale)]),
  )
}

const rankSymbols = (prefix: string, directory: string, accent: number, scale: number): SlotSymbolDefinition[] => [
  { id: `${prefix}-A`, label: 'A', kind: 'regular', color: accent, weight: 18, asset: asset(`${directory}/slot-rank-${prefix}-A.webp`), payouts: scaledPayouts({ 3: 2.5, 4: 6.0, 5: 15.0, 6: 25.0 }, scale) },
  { id: `${prefix}-K`, label: 'K', kind: 'regular', color: 0xe9c46a, weight: 20, asset: asset(`${directory}/slot-rank-${prefix}-K.webp`), payouts: scaledPayouts({ 3: 1.8, 4: 4.0, 5: 10.0, 6: 18.0 }, scale) },
  { id: `${prefix}-Q`, label: 'Q', kind: 'regular', color: 0x7dd3fc, weight: 22, asset: asset(`${directory}/slot-rank-${prefix}-Q.webp`), payouts: scaledPayouts({ 3: 1.4, 4: 3.0, 5: 7.5, 6: 14.0 }, scale) },
  { id: `${prefix}-J`, label: 'J', kind: 'regular', color: 0xc4b5fd, weight: 24, asset: asset(`${directory}/slot-rank-${prefix}-J.webp`), payouts: scaledPayouts({ 3: 1.1, 4: 2.4, 5: 5.5, 6: 10.0 }, scale) },
  { id: `${prefix}-10`, label: '10', kind: 'regular', color: 0xfda4af, weight: 26, asset: asset(`${directory}/slot-rank-${prefix}-10.webp`), payouts: scaledPayouts({ 3: 0.9, 4: 1.8, 5: 4.2, 6: 8.0 }, scale) },
]

const template = (
  id: SlotTemplateId,
  title: string,
  subtitle: string,
  nominalRtpPct: number,
  directory: string,
  prefix: string,
  accent: number,
  reels = 5,
  rows = 3,
): SlotTemplate => {
  const profile = GEOMETRY_PROFILES[`${reels}x${rows}`] ?? GEOMETRY_PROFILES['5x3']
  const scale = profile.payScale * (nominalRtpPct / 96.0)
  const regular = rankSymbols(prefix, directory, accent, scale)
  const special: SlotSymbolDefinition[] = [
    { id: `${prefix}-wild`, label: 'WILD', kind: 'wild', color: 0xf6c453, weight: profile.wildWeight, asset: asset(`${directory}/slot-rank-${prefix}.webp`), payouts: scaledPayouts({ 3: 4.0, 4: 12.0, 5: 30.0, 6: 60.0 }, scale) },
    { id: `${prefix}-scatter`, label: 'SCATTER', kind: 'scatter', color: 0xf59e0b, weight: profile.scatterWeight, asset: asset(`${directory}/${prefix}-bonus.webp`), payouts: scaledPayouts({ 3: 2.0, 4: 8.0, 5: 20.0, 6: 40.0 }, scale) },
    { id: `${prefix}-bonus`, label: 'BONUS', kind: 'bonus', color: 0x34d399, weight: profile.bonusWeight, asset: asset(`${directory}/${prefix}-hero.webp`), payouts: scaledPayouts({ 3: 3.0, 4: 10.0, 5: 30.0, 6: 50.0 }, scale) },
    { id: `${prefix}-multiplier`, label: '2X', kind: 'multiplier', color: 0xfef08a, weight: profile.multiplierWeight, asset: asset(`${directory}/${prefix}-hero.webp`), payouts: scaledPayouts({ 3: 2.0, 4: 4.0, 5: 8.0, 6: 16.0 }, scale) },
  ]
  return {
    id,
    title,
    subtitle,
    nominalRtpPct,
    reels,
    rows,
    freeSpinCount: 8,
    multiplier: 1,
    symbols: [...regular, ...special],
    rtpDisclosure: `Nominal RTP target ${nominalRtpPct.toFixed(1)}% for this practice-credit paytable. Realized round results vary.`,
  }
}

export const SLOT_TEMPLATES: Record<SlotTemplateId, SlotTemplate> = {
  'vault-rush': template('vault-rush', 'Vault Rush', 'Obsidian lockbox run', 96.0, 'vault', 'vault-rush', 0xd4a72c, 5, 3),
  'coop-cluck': template('coop-cluck', 'Coop Cluck', 'Golden-feather feature farm', 96.2, 'coop', 'coop-cluck', 0xf59e0b, 5, 4),
  'tome-of-life': template('tome-of-life', 'Tome of Life', 'Chapter and relic reveal', 96.5, 'mummy', 'mummy-cascade', 0x8b5cf6, 5, 3),
  'cyber-neon': template('cyber-neon', 'Cyber Neon', 'Data-stream reel lab', 96.4, 'cyber', 'blue-samurai', 0x22d3ee, 6, 5),
  'gold-dynasty': template('gold-dynasty', 'Gold Dynasty', 'Silk-road treasure vault', 95.8, 'olympus', 'gates-ascent', 0xfbbf24, 5, 3),
  'emerald-vault': template('emerald-vault', 'Emerald Vault', 'Jade relic cascade', 96.1, 'mansion', 'mansion-megaways', 0x34d399, 6, 5),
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
}
