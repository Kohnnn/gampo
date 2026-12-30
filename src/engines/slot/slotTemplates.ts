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

const rankSymbols = (prefix: string, directory: string, accent: number): SlotSymbolDefinition[] => [
  { id: `${prefix}-A`, label: 'A', kind: 'regular', color: accent, weight: 18, asset: asset(`${directory}/slot-rank-${prefix}-A.webp`), payouts: { 3: 1.2, 4: 2.4, 5: 5 } },
  { id: `${prefix}-K`, label: 'K', kind: 'regular', color: 0xe9c46a, weight: 20, asset: asset(`${directory}/slot-rank-${prefix}-K.webp`), payouts: { 3: 0.8, 4: 1.5, 5: 3 } },
  { id: `${prefix}-Q`, label: 'Q', kind: 'regular', color: 0x7dd3fc, weight: 22, asset: asset(`${directory}/slot-rank-${prefix}-Q.webp`), payouts: { 3: 0.6, 4: 1.1, 5: 2.2 } },
  { id: `${prefix}-J`, label: 'J', kind: 'regular', color: 0xc4b5fd, weight: 24, asset: asset(`${directory}/slot-rank-${prefix}-J.webp`), payouts: { 3: 0.45, 4: 0.8, 5: 1.6 } },
  { id: `${prefix}-10`, label: '10', kind: 'regular', color: 0xfda4af, weight: 26, asset: asset(`${directory}/slot-rank-${prefix}-10.webp`), payouts: { 3: 0.35, 4: 0.6, 5: 1.2 } },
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
  const regular = rankSymbols(prefix, directory, accent)
  const special: SlotSymbolDefinition[] = [
    { id: `${prefix}-wild`, label: 'WILD', kind: 'wild', color: 0xf6c453, weight: 6, asset: asset(`${directory}/slot-rank-${prefix}.webp`), payouts: { 3: 2, 4: 5, 5: 12 } },
    { id: `${prefix}-scatter`, label: 'SCATTER', kind: 'scatter', color: 0xf59e0b, weight: 5, asset: asset(`${directory}/${prefix}-bonus.webp`), payouts: { 3: 2, 4: 8, 5: 20 } },
    { id: `${prefix}-bonus`, label: 'BONUS', kind: 'bonus', color: 0x34d399, weight: 3, asset: asset(`${directory}/${prefix}-hero.webp`), payouts: { 3: 3, 4: 10, 5: 30 } },
    { id: `${prefix}-multiplier`, label: '2X', kind: 'multiplier', color: 0xfef08a, weight: 2, asset: asset(`${directory}/${prefix}-hero.webp`), payouts: { 3: 2, 4: 4, 5: 8 } },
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
  'tome-of-life': template('tome-of-life', 'Tome of Life', 'Chapter and relic reveal', 96.5, 'mummy', 'mummy-cascade', 0x8b5cf6, 5, 4),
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
