import { round2 } from './format'
import { nextFloat, nextInt, nextRange, nextRoll } from './rng'
import type { CaseDrop, FairnessReceipt, VipRank } from './types'

export type WearShort = 'FN' | 'MW' | 'FT' | 'WW' | 'BS'

export type WearName =
  | 'Factory New'
  | 'Minimal Wear'
  | 'Field-Tested'
  | 'Well-Worn'
  | 'Battle-Scarred'

export type DopplerPhase =
  | 'Phase 1'
  | 'Phase 2'
  | 'Phase 3'
  | 'Phase 4'
  | 'Ruby'
  | 'Sapphire'
  | 'Black Pearl'
  | 'Emerald'

export type WearPriceMap = Partial<Record<WearShort, number>>
export type DopplerPriceMap = Partial<Record<WearShort, Partial<Record<DopplerPhase, number>>>>

export interface CsPriceEntry {
  image: string
  rarity: string
  color: string
  weapon: string
  minFloat: number
  maxFloat: number
  wears: WearPriceMap
  st?: WearPriceMap
  doppler?: DopplerPriceMap
  median: number
}

export interface CsPricesIndex {
  updatedAt: string
  source: string
  cases: Record<string, number>
  skins: Record<string, CsPriceEntry>
}

export interface CsCaseItem {
  id: string
  name: string
  image: string
  rarity: string
  color: string
  isRare: boolean
  minFloat: number
  maxFloat: number
  statTrak?: boolean
  isDoppler?: boolean
  medianValueGc: number
  valueGc: number
  wearPrices?: WearPriceMap
  stWearPrices?: WearPriceMap
  dopplerPrices?: DopplerPriceMap
  wear?: WearShort
  phase?: DopplerPhase
  dropPct?: number
}

export interface CsCaseDef {
  id: string
  name: string
  image: string
  description: string | null
  mode: 'official' | 'custom'
  category: string
  tier: string
  casePriceGc?: number
  keyPriceGc?: number
  evGc?: number
  rtpPct?: number
  openPriceGc: number
  priceSource: string
  items: CsCaseItem[]
}

export interface RolledSkinDrop {
  item: CsCaseItem
  name: string
  image: string
  rarity: string
  color: string
  isRare: boolean
  floatValue: number
  wear: WearName
  wearShort: WearShort
  wearBadgeColor: string
  statTrak: boolean
  phase?: DopplerPhase
  valueGc: number
  fairness: FairnessReceipt
}

export interface ArmorySkinEntry {
  id: string
  name: string
  weapon: string
  image: string
  rarity: string
  color: string
  isRare: boolean
  isDoppler: boolean
  minFloat: number
  maxFloat: number
  wear: WearShort
  wearName: WearName
  statTrak: boolean
  phase?: DopplerPhase
  valueGc: number
  wears: WearPriceMap
  st?: WearPriceMap
  doppler?: DopplerPriceMap
}

export interface DailyFreeCaseItemSpec {
  name: string
  wear: WearShort
  dropPct: number
  rarity: string
  color: string
  fallbackValueGc: number
  statTrak?: boolean
  phase?: DopplerPhase
}

export interface DailyFreeCaseTier {
  rank: VipRank
  title: string
  subtitle: string
  cooldownHours: number
  badgeColor: string
  items: readonly DailyFreeCaseItemSpec[]
}

export interface FloatWearInfo {
  wear: WearName
  wearShort: WearShort
  badgeColor: string
}

export type ValveRarityTierKey =
  | 'consumer'
  | 'industrial'
  | 'milSpec'
  | 'restricted'
  | 'classified'
  | 'covert'
  | 'rare'

/**
 * Authentic Valve CS2 Weapon Case rarity probabilities (sum = 100.00%).
 * Source: official Valve China CS:GO/CS2 disclosure.
 */
export const VALVE_RARITY_ODDS = {
  milSpec: 79.92,
  restricted: 15.98,
  classified: 3.2,
  covert: 0.64,
  rare: 0.26,
} as const

/**
 * Authentic 5:1 step-down odds used for Souvenir Packages (Consumer through Covert).
 */
export const SOUVENIR_RARITY_ODDS = {
  consumer: 79.92,
  industrial: 15.98,
  milSpec: 3.2,
  restricted: 0.64,
  classified: 0.21,
  covert: 0.05,
} as const

export const WEAR_BANDS: Readonly<Record<WearShort, readonly [number, number]>> = {
  FN: [0.0, 0.07],
  MW: [0.07, 0.15],
  FT: [0.15, 0.38],
  WW: [0.38, 0.45],
  BS: [0.45, 1.0],
}

export const WEAR_ORDER: readonly WearShort[] = ['FN', 'MW', 'FT', 'WW', 'BS']

export const WEAR_META: Readonly<Record<WearShort, FloatWearInfo>> = {
  FN: { wear: 'Factory New', wearShort: 'FN', badgeColor: '#22c55e' },
  MW: { wear: 'Minimal Wear', wearShort: 'MW', badgeColor: '#38bdf8' },
  FT: { wear: 'Field-Tested', wearShort: 'FT', badgeColor: '#a855f7' },
  WW: { wear: 'Well-Worn', wearShort: 'WW', badgeColor: '#f59e0b' },
  BS: { wear: 'Battle-Scarred', wearShort: 'BS', badgeColor: '#ef4444' },
}

const STANDARD_DOPPLER_WEIGHTS: readonly { phase: DopplerPhase; pct: number }[] = [
  { phase: 'Phase 1', pct: 22.5 },
  { phase: 'Phase 2', pct: 22.5 },
  { phase: 'Phase 3', pct: 22.5 },
  { phase: 'Phase 4', pct: 22.5 },
  { phase: 'Ruby', pct: 4.5 },
  { phase: 'Sapphire', pct: 4.5 },
  { phase: 'Black Pearl', pct: 1.0 },
]

const GAMMA_DOPPLER_WEIGHTS: readonly { phase: DopplerPhase; pct: number }[] = [
  { phase: 'Phase 1', pct: 22.5 },
  { phase: 'Phase 2', pct: 22.5 },
  { phase: 'Phase 3', pct: 22.5 },
  { phase: 'Phase 4', pct: 22.5 },
  { phase: 'Emerald', pct: 10.0 },
]

/**
 * 6 VIP Rank Daily Free Cases with escalating real CS2 skin pools.
 * Live Buff163 images and prices are hydrated automatically when CsPricesIndex is passed.
 */
export const DAILY_FREE_CASES: readonly DailyFreeCaseTier[] = [
  {
    rank: 'bronze',
    title: 'Bronze Daily Supply',
    subtitle: 'Free daily CS2 skin drop for Bronze rank',
    cooldownHours: 24,
    badgeColor: '#cd7f32',
    items: [
      { name: 'AK-47 | Slate', wear: 'FT', dropPct: 3.0, rarity: 'Restricted', color: '#8847ff', fallbackValueGc: 4.0 },
      { name: 'USP-S | Cortex', wear: 'FT', dropPct: 5.0, rarity: 'Classified', color: '#d32ce6', fallbackValueGc: 3.4 },
      { name: 'Desert Eagle | Light Rail', wear: 'FT', dropPct: 12.0, rarity: 'Restricted', color: '#8847ff', fallbackValueGc: 0.9 },
      { name: 'USP-S | Ticket to Hell', wear: 'FT', dropPct: 18.0, rarity: 'Restricted', color: '#8847ff', fallbackValueGc: 0.5 },
      { name: 'M4A1-S | Night Terror', wear: 'FT', dropPct: 22.0, rarity: 'Restricted', color: '#8847ff', fallbackValueGc: 0.5 },
      { name: 'Glock-18 | Oxide Blaze', wear: 'FT', dropPct: 40.0, rarity: 'Mil-Spec Grade', color: '#4b69ff', fallbackValueGc: 0.2 },
    ],
  },
  {
    rank: 'silver',
    title: 'Silver Daily Supply',
    subtitle: 'Upgraded daily rifle & pistol drop for Silver rank',
    cooldownHours: 24,
    badgeColor: '#94a3b8',
    items: [
      { name: 'AK-47 | Redline', wear: 'FT', dropPct: 2.0, rarity: 'Classified', color: '#d32ce6', fallbackValueGc: 25.0 },
      { name: 'Glock-18 | Water Elemental', wear: 'FT', dropPct: 4.0, rarity: 'Classified', color: '#d32ce6', fallbackValueGc: 17.5 },
      { name: 'Desert Eagle | Mecha Industries', wear: 'MW', dropPct: 8.0, rarity: 'Classified', color: '#d32ce6', fallbackValueGc: 7.4 },
      { name: 'AWP | Atheris', wear: 'FT', dropPct: 14.0, rarity: 'Restricted', color: '#8847ff', fallbackValueGc: 4.0 },
      { name: 'AK-47 | Slate', wear: 'FT', dropPct: 22.0, rarity: 'Restricted', color: '#8847ff', fallbackValueGc: 4.0 },
      { name: 'Desert Eagle | Light Rail', wear: 'FT', dropPct: 50.0, rarity: 'Restricted', color: '#8847ff', fallbackValueGc: 0.9 },
    ],
  },
  {
    rank: 'gold',
    title: 'Gold Daily Cache',
    subtitle: 'Classified & Covert playskins for Gold rank',
    cooldownHours: 24,
    badgeColor: '#f59e0b',
    items: [
      { name: 'AWP | Asiimov', wear: 'FT', dropPct: 2.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 100.0 },
      { name: 'USP-S | Kill Confirmed', wear: 'FT', dropPct: 4.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 62.0 },
      { name: 'AWP | Wildfire', wear: 'FT', dropPct: 8.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 40.0 },
      { name: 'AK-47 | Redline', wear: 'FT', dropPct: 16.0, rarity: 'Classified', color: '#d32ce6', fallbackValueGc: 25.0 },
      { name: 'Glock-18 | Water Elemental', wear: 'FT', dropPct: 25.0, rarity: 'Classified', color: '#d32ce6', fallbackValueGc: 17.5 },
      { name: 'AWP | Atheris', wear: 'FT', dropPct: 45.0, rarity: 'Restricted', color: '#8847ff', fallbackValueGc: 4.0 },
    ],
  },
  {
    rank: 'platinum',
    title: 'Platinum Daily Vault',
    subtitle: 'Printstream, Vulcan & Knife chases for Platinum rank',
    cooldownHours: 24,
    badgeColor: '#38bdf8',
    items: [
      { name: '★ Flip Knife | Doppler', wear: 'FN', phase: 'Phase 2', dropPct: 1.5, rarity: 'Covert', color: '#e4ae39', fallbackValueGc: 339.0 },
      { name: 'AK-47 | Vulcan', wear: 'FT', dropPct: 4.5, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 157.0 },
      { name: 'M4A1-S | Printstream', wear: 'FT', dropPct: 6.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 155.0 },
      { name: 'AWP | Asiimov', wear: 'FT', dropPct: 12.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 100.0 },
      { name: 'USP-S | Printstream', wear: 'FT', dropPct: 26.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 32.0 },
      { name: 'AK-47 | Redline', wear: 'FT', dropPct: 50.0, rarity: 'Classified', color: '#d32ce6', fallbackValueGc: 25.0 },
    ],
  },
  {
    rank: 'diamond',
    title: 'Diamond Daily Armory',
    subtitle: 'Karambit, Gloves & high-tier Coverts for Diamond rank',
    cooldownHours: 24,
    badgeColor: '#818cf8',
    items: [
      { name: '★ Karambit | Tiger Tooth', wear: 'FN', dropPct: 2.0, rarity: 'Covert', color: '#e4ae39', fallbackValueGc: 747.0 },
      { name: '★ Sport Gloves | Vice', wear: 'FT', dropPct: 4.0, rarity: 'Extraordinary', color: '#e4ae39', fallbackValueGc: 359.0 },
      { name: 'M4A4 | Asiimov', wear: 'FT', dropPct: 8.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 285.0 },
      { name: 'AK-47 | Vulcan', wear: 'FT', dropPct: 16.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 157.0 },
      { name: 'AWP | Asiimov', wear: 'FT', dropPct: 30.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 100.0 },
      { name: 'Desert Eagle | Printstream', wear: 'FN', dropPct: 40.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 62.0 },
    ],
  },
  {
    rank: 'obsidian',
    title: 'Obsidian Apex Drop',
    subtitle: 'Elite daily crate featuring Dragon Lore, Howl & Butterfly Fade',
    cooldownHours: 24,
    badgeColor: '#c084fc',
    items: [
      { name: 'AWP | Dragon Lore', wear: 'FN', dropPct: 0.5, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 9137.0 },
      { name: 'M4A4 | Howl', wear: 'FN', dropPct: 1.0, rarity: 'Contraband', color: '#e4ae39', fallbackValueGc: 6096.0 },
      { name: '★ Butterfly Knife | Fade', wear: 'FN', dropPct: 2.5, rarity: 'Covert', color: '#e4ae39', fallbackValueGc: 1925.0 },
      { name: '★ M9 Bayonet | Doppler', wear: 'FN', phase: 'Phase 4', dropPct: 6.0, rarity: 'Covert', color: '#e4ae39', fallbackValueGc: 867.0 },
      { name: 'AK-47 | Fire Serpent', wear: 'FT', dropPct: 15.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 616.0 },
      { name: 'M4A1-S | Printstream', wear: 'FN', dropPct: 25.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 375.0 },
      { name: 'AK-47 | Vulcan', wear: 'FT', dropPct: 50.0, rarity: 'Covert', color: '#eb4b4b', fallbackValueGc: 157.0 },
    ],
  },
] as const

// ---------------------------------------------------------------------------
// Lazy fetch loaders with clean in-memory memoization (no static JSON bundling)
// ---------------------------------------------------------------------------

let officialCasesCache: CsCaseDef[] | null = null
let officialCasesPromise: Promise<CsCaseDef[]> | null = null

let customCasesCache: CsCaseDef[] | null = null
let customCasesPromise: Promise<CsCaseDef[]> | null = null

let pricesIndexCache: CsPricesIndex | null = null
let pricesIndexPromise: Promise<CsPricesIndex> | null = null

export function clearCsEconomyCache(): void {
  officialCasesCache = null
  officialCasesPromise = null
  customCasesCache = null
  customCasesPromise = null
  pricesIndexCache = null
  pricesIndexPromise = null
}

async function fetchJsonChecked<T>(url: string): Promise<T> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to load ${url} (HTTP ${response.status})`)
  }
  return (await response.json()) as T
}

export async function loadOfficialCases(): Promise<CsCaseDef[]> {
  if (officialCasesCache) return officialCasesCache
  if (!officialCasesPromise) {
    officialCasesPromise = fetchJsonChecked<CsCaseDef[]>('/data/cs-cases.json')
      .then((data) => {
        const list = Array.isArray(data) ? data : []
        officialCasesCache = list
        return list
      })
      .catch((err) => {
        officialCasesPromise = null
        throw err
      })
  }
  return officialCasesPromise
}

export async function loadCustomCases(): Promise<CsCaseDef[]> {
  if (customCasesCache) return customCasesCache
  if (!customCasesPromise) {
    customCasesPromise = fetchJsonChecked<CsCaseDef[]>('/data/cs-custom-cases.json')
      .then((data) => {
        const list = Array.isArray(data) ? data : []
        customCasesCache = list
        return list
      })
      .catch((err) => {
        customCasesPromise = null
        throw err
      })
  }
  return customCasesPromise
}

export async function loadCsPricesIndex(): Promise<CsPricesIndex> {
  if (pricesIndexCache) return pricesIndexCache
  if (!pricesIndexPromise) {
    pricesIndexPromise = fetchJsonChecked<CsPricesIndex>('/data/cs-prices.json')
      .then((data) => {
        pricesIndexCache = data
        return data
      })
      .catch((err) => {
        pricesIndexPromise = null
        throw err
      })
  }
  return pricesIndexPromise
}

// ---------------------------------------------------------------------------
// Wear & Float Helpers
// ---------------------------------------------------------------------------

export function formatFloatWear(floatVal: number): FloatWearInfo {
  const clamped = Number.isFinite(floatVal) ? Math.min(1, Math.max(0, floatVal)) : 0.25
  if (clamped < 0.07) return { ...WEAR_META.FN }
  if (clamped < 0.15) return { ...WEAR_META.MW }
  if (clamped < 0.38) return { ...WEAR_META.FT }
  if (clamped < 0.45) return { ...WEAR_META.WW }
  return { ...WEAR_META.BS }
}

function nearestWearOrder(target: WearShort): WearShort[] {
  const idx = WEAR_ORDER.indexOf(target)
  if (idx === -1) return [...WEAR_ORDER]
  const out: WearShort[] = [target]
  for (let delta = 1; delta < WEAR_ORDER.length; delta += 1) {
    if (idx - delta >= 0) out.push(WEAR_ORDER[idx - delta])
    if (idx + delta < WEAR_ORDER.length) out.push(WEAR_ORDER[idx + delta])
  }
  return out
}

function lookupWearPrice(map: WearPriceMap | undefined, wearShort: WearShort): number | null {
  if (!map) return null
  for (const w of nearestWearOrder(wearShort)) {
    const val = map[w]
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return round2(val)
    }
  }
  return null
}

function isPositiveFinite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0
}

// ---------------------------------------------------------------------------
// Market Value Resolution
// ---------------------------------------------------------------------------

export function resolveSkinValueGc(
  item: Pick<
    CsCaseItem,
    'name' | 'valueGc' | 'medianValueGc' | 'wearPrices' | 'stWearPrices' | 'dopplerPrices'
  >,
  wearShort: WearShort,
  statTrak: boolean,
  phase?: DopplerPhase,
  pricesIndex?: CsPricesIndex | null,
): number {
  const indexEntry = pricesIndex?.skins?.[item.name]
  const dopplerMap = item.dopplerPrices ?? indexEntry?.doppler
  const stMap = item.stWearPrices ?? indexEntry?.st
  const wearMap = item.wearPrices ?? indexEntry?.wears

  if (phase && dopplerMap) {
    for (const w of nearestWearOrder(wearShort)) {
      const phasePrice = dopplerMap[w]?.[phase]
      if (isPositiveFinite(phasePrice)) {
        return round2(statTrak ? phasePrice * 1.15 : phasePrice)
      }
    }
  }

  if (statTrak) {
    const stPrice = lookupWearPrice(stMap, wearShort)
    if (stPrice !== null) return stPrice
    const basePrice = lookupWearPrice(wearMap, wearShort)
    if (basePrice !== null) return round2(basePrice * 1.35)
  } else {
    const basePrice = lookupWearPrice(wearMap, wearShort)
    if (basePrice !== null) return basePrice
  }

  const fallback = isPositiveFinite(item.valueGc)
    ? item.valueGc
    : isPositiveFinite(item.medianValueGc)
      ? item.medianValueGc
      : isPositiveFinite(indexEntry?.median)
        ? indexEntry.median
        : 1

  return round2(statTrak ? fallback * 1.35 : fallback)
}

// ---------------------------------------------------------------------------
// Rarity Classification & Provably-Fair Case Rolling
// ---------------------------------------------------------------------------

export function classifyItemRarityTier(item: Pick<CsCaseItem, 'rarity' | 'isRare'>): ValveRarityTierKey {
  if (item.isRare) return 'rare'
  const normalized = (item.rarity || '').toLowerCase()
  if (normalized.includes('consumer')) return 'consumer'
  if (normalized.includes('industrial')) return 'industrial'
  if (normalized.includes('mil-spec')) return 'milSpec'
  if (normalized.includes('restricted')) return 'restricted'
  if (normalized.includes('classified')) return 'classified'
  if (normalized.includes('covert') || normalized.includes('contraband')) return 'covert'
  if (normalized.includes('extraordinary')) return 'rare'
  return 'milSpec'
}

function getTierWeightsForCase(
  caseDef: CsCaseDef,
  buckets: Map<ValveRarityTierKey, CsCaseItem[]>,
): Array<{ tier: ValveRarityTierKey; weight: number }> {
  const isSouvenir = caseDef.category === 'souvenir' || buckets.has('consumer') || buckets.has('industrial')
  const table: Record<string, number> = isSouvenir ? SOUVENIR_RARITY_ODDS : VALVE_RARITY_ODDS
  const active: Array<{ tier: ValveRarityTierKey; weight: number }> = []
  let total = 0
  for (const [tier, items] of buckets.entries()) {
    if (items.length === 0) continue
    const w = table[tier] ?? 0
    if (w > 0) {
      active.push({ tier, weight: w })
      total += w
    }
  }
  if (total <= 0) {
    const keys = Array.from(buckets.keys())
    const equal = keys.length > 0 ? 100 / keys.length : 100
    return keys.map((tier) => ({ tier, weight: equal }))
  }
  return active.map((entry) => ({
    tier: entry.tier,
    weight: (entry.weight / total) * 100,
  }))
}

function rollDopplerPhase(skinName: string, scope: string): DopplerPhase {
  const isGamma = /Gamma Doppler/i.test(skinName)
  const weights = isGamma ? GAMMA_DOPPLER_WEIGHTS : STANDARD_DOPPLER_WEIGHTS
  const roll = nextFloat(`${scope}:doppler`) * 100
  let cumulative = 0
  for (const entry of weights) {
    cumulative += entry.pct
    if (roll < cumulative) return entry.phase
  }
  return weights[0].phase
}

function clampFloatRange(minFloat: number, maxFloat: number): [number, number] {
  const lo = Number.isFinite(minFloat) ? Math.min(0.9999, Math.max(0, minFloat)) : 0
  const hi = Number.isFinite(maxFloat) ? Math.min(1, Math.max(lo + 0.0001, maxFloat)) : 1
  return [lo, hi]
}

function roundFloat(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000
}

export function rollOfficialCaseDrop(
  caseDef: CsCaseDef,
  scope: string,
  pricesIndex?: CsPricesIndex | null,
): RolledSkinDrop {
  const fairness = nextRoll(scope)
  const items = caseDef.items
  if (!items.length) {
    throw new Error(`Official case "${caseDef.id}" has no items to roll`)
  }

  const buckets = new Map<ValveRarityTierKey, CsCaseItem[]>()
  for (const item of items) {
    const tier = classifyItemRarityTier(item)
    const list = buckets.get(tier)
    if (list) list.push(item)
    else buckets.set(tier, [item])
  }

  const tierWeights = getTierWeightsForCase(caseDef, buckets)
  const targetPct = fairness.roll * 100
  let cumulative = 0
  let chosenTier: ValveRarityTierKey = tierWeights[tierWeights.length - 1].tier
  for (const entry of tierWeights) {
    cumulative += entry.weight
    if (targetPct < cumulative) {
      chosenTier = entry.tier
      break
    }
  }

  const pool = buckets.get(chosenTier) ?? items
  const chosenItem = pool[nextInt(`${scope}:skin`, pool.length)]

  const [minF, maxF] = clampFloatRange(chosenItem.minFloat, chosenItem.maxFloat)
  const floatValue = roundFloat(nextRange(`${scope}:float`, minF, maxF))
  const wearInfo = formatFloatWear(floatValue)

  const canStatTrak = chosenItem.statTrak !== false && caseDef.category !== 'souvenir'
  const statTrak = canStatTrak && nextFloat(`${scope}:st`) < 0.1

  const isDoppler = Boolean(chosenItem.isDoppler || /\b(?:Gamma )?Doppler\b/i.test(chosenItem.name))
  const phase = isDoppler ? rollDopplerPhase(chosenItem.name, scope) : undefined

  const valueGc = resolveSkinValueGc(chosenItem, wearInfo.wearShort, statTrak, phase, pricesIndex)

  return {
    item: chosenItem,
    name: chosenItem.name,
    image: chosenItem.image,
    rarity: chosenItem.rarity,
    color: chosenItem.color,
    isRare: chosenItem.isRare,
    floatValue,
    wear: wearInfo.wear,
    wearShort: wearInfo.wearShort,
    wearBadgeColor: wearInfo.badgeColor,
    statTrak,
    phase,
    valueGc,
    fairness,
  }
}

export function rollCustomCaseDrop(
  caseDef: CsCaseDef,
  scope: string,
  pricesIndex?: CsPricesIndex | null,
): RolledSkinDrop {
  const fairness = nextRoll(scope)
  const items = caseDef.items
  if (!items.length) {
    throw new Error(`Custom case "${caseDef.id}" has no items to roll`)
  }

  const totalPct = items.reduce((sum, item) => sum + Math.max(0, Number(item.dropPct ?? 0)), 0)
  const safeTotal = totalPct > 0 ? totalPct : items.length
  const target = fairness.roll * safeTotal

  let cumulative = 0
  let chosenItem = items[items.length - 1]
  for (const item of items) {
    const weight = totalPct > 0 ? Math.max(0, Number(item.dropPct ?? 0)) : 1
    cumulative += weight
    if (target < cumulative) {
      chosenItem = item
      break
    }
  }

  const targetWear: WearShort = chosenItem.wear ?? 'FT'
  const [bandLow, bandHigh] = WEAR_BANDS[targetWear]
  const [skinMin, skinMax] = clampFloatRange(chosenItem.minFloat, chosenItem.maxFloat)
  const clampedLow = Math.max(skinMin, bandLow)
  const clampedHigh = Math.min(skinMax, bandHigh)
  const floatValue =
    clampedHigh > clampedLow
      ? roundFloat(nextRange(`${scope}:float`, clampedLow, clampedHigh))
      : roundFloat(nextRange(`${scope}:float`, skinMin, skinMax))

  const wearInfo = WEAR_META[targetWear] ?? formatFloatWear(floatValue)
  const statTrak = Boolean(chosenItem.statTrak)
  const phase = chosenItem.phase

  const valueGc = isPositiveFinite(chosenItem.valueGc)
    ? round2(chosenItem.valueGc)
    : resolveSkinValueGc(chosenItem, wearInfo.wearShort, statTrak, phase, pricesIndex)

  return {
    item: chosenItem,
    name: chosenItem.name,
    image: chosenItem.image,
    rarity: chosenItem.rarity,
    color: chosenItem.color,
    isRare: chosenItem.isRare,
    floatValue,
    wear: wearInfo.wear,
    wearShort: wearInfo.wearShort,
    wearBadgeColor: wearInfo.badgeColor,
    statTrak,
    phase,
    valueGc,
    fairness,
  }
}

export function rollCaseDrop(
  caseDef: CsCaseDef,
  scope: string,
  pricesIndex?: CsPricesIndex | null,
): RolledSkinDrop {
  const isCustom = caseDef.mode === 'custom' || caseDef.items.some((item) => typeof item.dropPct === 'number')
  return isCustom
    ? rollCustomCaseDrop(caseDef, scope, pricesIndex)
    : rollOfficialCaseDrop(caseDef, scope, pricesIndex)
}

// ---------------------------------------------------------------------------
// Expected Value & RTP Computation
// ---------------------------------------------------------------------------

export function computeCaseEv(
  caseDef: CsCaseDef,
  pricesIndex?: CsPricesIndex | null,
): { evGc: number; rtpPct: number } {
  const items = caseDef.items
  if (!items.length) return { evGc: 0, rtpPct: 0 }

  const isCustom = caseDef.mode === 'custom' || items.some((item) => typeof item.dropPct === 'number')
  let ev = 0

  if (isCustom) {
    const totalPct = items.reduce((sum, it) => sum + Math.max(0, Number(it.dropPct ?? 0)), 0)
    const denom = totalPct > 0 ? totalPct : 100
    for (const item of items) {
      const pct = Math.max(0, Number(item.dropPct ?? 0))
      const val = isPositiveFinite(item.valueGc)
        ? item.valueGc
        : resolveSkinValueGc(item, item.wear ?? 'FT', Boolean(item.statTrak), item.phase, pricesIndex)
      ev += (val * pct) / denom
    }
  } else {
    const buckets = new Map<ValveRarityTierKey, CsCaseItem[]>()
    for (const item of items) {
      const tier = classifyItemRarityTier(item)
      const list = buckets.get(tier)
      if (list) list.push(item)
      else buckets.set(tier, [item])
    }
    const tierWeights = getTierWeightsForCase(caseDef, buckets)
    for (const { tier, weight } of tierWeights) {
      const pool = buckets.get(tier) ?? []
      if (!pool.length) continue
      let tierAvg = 0
      for (const item of pool) {
        const normalVal = isPositiveFinite(item.medianValueGc)
          ? item.medianValueGc
          : resolveSkinValueGc(item, 'FT', false, undefined, pricesIndex)
        const canSt = item.statTrak !== false && caseDef.category !== 'souvenir'
        const stVal = canSt
          ? resolveSkinValueGc(item, 'FT', true, undefined, pricesIndex)
          : normalVal
        tierAvg += 0.9 * normalVal + 0.1 * stVal
      }
      tierAvg /= pool.length
      ev += (tierAvg * weight) / 100
    }
  }

  const evGc = round2(ev)
  const openPrice = isPositiveFinite(caseDef.openPriceGc) ? caseDef.openPriceGc : 0
  const rtpPct = openPrice > 0 ? round2((evGc / openPrice) * 100) : 0
  return { evGc, rtpPct }
}

// ---------------------------------------------------------------------------
// Daily Free Case Hydration & Rolling
// ---------------------------------------------------------------------------

export function buildDailyFreeCaseDef(
  rank: VipRank,
  pricesIndex?: CsPricesIndex | null,
): CsCaseDef {
  const tier = DAILY_FREE_CASES.find((t) => t.rank === rank) ?? DAILY_FREE_CASES[0]
  const items: CsCaseItem[] = tier.items.map((spec, idx) => {
    const indexEntry = pricesIndex?.skins?.[spec.name]
    const valueGc = indexEntry
      ? resolveSkinValueGc(
          {
            name: spec.name,
            valueGc: spec.fallbackValueGc,
            medianValueGc: indexEntry.median,
            wearPrices: indexEntry.wears,
            stWearPrices: indexEntry.st,
            dopplerPrices: indexEntry.doppler,
          },
          spec.wear,
          Boolean(spec.statTrak),
          spec.phase,
          pricesIndex,
        )
      : spec.fallbackValueGc
    const isRare = spec.name.startsWith('★ ')
    return {
      id: `daily-${tier.rank}-${idx}`,
      name: spec.name,
      image: indexEntry?.image ?? '',
      rarity: indexEntry?.rarity ?? spec.rarity,
      color: isRare ? '#e4ae39' : (indexEntry?.color ?? spec.color),
      isRare,
      minFloat: indexEntry?.minFloat ?? 0,
      maxFloat: indexEntry?.maxFloat ?? 1,
      wear: spec.wear,
      phase: spec.phase,
      statTrak: spec.statTrak,
      dropPct: spec.dropPct,
      medianValueGc: round2(valueGc),
      valueGc: round2(valueGc),
    }
  })

  const evGc = round2(items.reduce((sum, it) => sum + (it.valueGc * (it.dropPct ?? 0)) / 100, 0))
  return {
    id: `daily-free-${tier.rank}`,
    name: tier.title,
    image: items[0]?.image ?? '',
    description: tier.subtitle,
    mode: 'custom',
    category: 'daily-free',
    tier: tier.rank,
    evGc,
    rtpPct: 100,
    openPriceGc: 0,
    priceSource: pricesIndex ? 'buff163' : 'fallback',
    items,
  }
}

export function rollDailyFreeCaseDrop(
  rank: VipRank,
  scope: string,
  pricesIndex?: CsPricesIndex | null,
): RolledSkinDrop {
  const caseDef = buildDailyFreeCaseDef(rank, pricesIndex)
  return rollCustomCaseDrop(caseDef, scope, pricesIndex)
}

// ---------------------------------------------------------------------------
// Armory & Upgrader Target Catalog Builder
// ---------------------------------------------------------------------------

function preferredDisplayWear(wears: WearPriceMap): WearShort {
  if (isPositiveFinite(wears.FN)) return 'FN'
  if (isPositiveFinite(wears.MW)) return 'MW'
  if (isPositiveFinite(wears.FT)) return 'FT'
  if (isPositiveFinite(wears.WW)) return 'WW'
  if (isPositiveFinite(wears.BS)) return 'BS'
  return 'FT'
}

export function buildArmoryCatalog(
  pricesIndex: CsPricesIndex | null | undefined,
  cases?: readonly CsCaseDef[],
): ArmorySkinEntry[] {
  const entries = new Map<string, ArmorySkinEntry>()

  if (pricesIndex?.skins) {
    for (const [name, skin] of Object.entries(pricesIndex.skins)) {
      const wear = preferredDisplayWear(skin.wears)
      const valueGc = lookupWearPrice(skin.wears, wear) ?? round2(skin.median)
      if (!(valueGc > 0) || !skin.image) continue

      const isRare = name.startsWith('★ ')
      const isDoppler = Boolean(skin.doppler && Object.keys(skin.doppler).length > 0)
      const baseKey = `${name}::${wear}`
      entries.set(baseKey, {
        id: baseKey,
        name,
        weapon: skin.weapon || name.split('|')[0].replace(/^★\s*/, '').trim(),
        image: skin.image,
        rarity: skin.rarity,
        color: isRare ? '#e4ae39' : skin.color,
        isRare,
        isDoppler,
        minFloat: skin.minFloat,
        maxFloat: skin.maxFloat,
        wear,
        wearName: WEAR_META[wear].wear,
        statTrak: false,
        valueGc,
        wears: skin.wears,
        st: skin.st,
        doppler: skin.doppler,
      })

      // Expose iconic Doppler Gem variants (Ruby / Sapphire / Black Pearl / Emerald) as distinct armory/upgrader targets
      const fnDop = skin.doppler?.FN
      if (fnDop) {
        const gemPhases: DopplerPhase[] = ['Ruby', 'Sapphire', 'Black Pearl', 'Emerald']
        for (const phase of gemPhases) {
          const gemPrice = fnDop[phase]
          if (!isPositiveFinite(gemPrice)) continue
          const gemKey = `${name}::FN::${phase}`
          entries.set(gemKey, {
            id: gemKey,
            name,
            weapon: skin.weapon || name.split('|')[0].replace(/^★\s*/, '').trim(),
            image: skin.image,
            rarity: skin.rarity,
            color: '#e4ae39',
            isRare: true,
            isDoppler: true,
            minFloat: skin.minFloat,
            maxFloat: skin.maxFloat,
            wear: 'FN',
            wearName: 'Factory New',
            statTrak: false,
            phase,
            valueGc: round2(gemPrice),
            wears: skin.wears,
            st: skin.st,
            doppler: skin.doppler,
          })
        }
      }
    }
  }

  // Merge any case skins not yet represented (e.g. specific custom case phases or StatTrak items)
  if (cases && cases.length > 0) {
    for (const c of cases) {
      for (const item of c.items) {
        if (!item.image || !(item.valueGc > 0)) continue
        const wear: WearShort = item.wear ?? preferredDisplayWear(item.wearPrices ?? {})
        const key = `${item.name}::${wear}${item.phase ? `::${item.phase}` : ''}${item.statTrak ? '::ST' : ''}`
        if (entries.has(key)) continue
        const isRare = item.isRare || item.name.startsWith('★ ')
        entries.set(key, {
          id: key,
          name: item.name,
          weapon: item.name.split('|')[0].replace(/^★\s*/, '').trim(),
          image: item.image,
          rarity: item.rarity,
          color: isRare ? '#e4ae39' : item.color,
          isRare,
          isDoppler: Boolean(item.isDoppler || item.phase),
          minFloat: item.minFloat,
          maxFloat: item.maxFloat,
          wear,
          wearName: WEAR_META[wear].wear,
          statTrak: Boolean(item.statTrak && c.mode === 'custom'),
          phase: item.phase,
          valueGc: round2(item.valueGc),
          wears: item.wearPrices ?? { [wear]: round2(item.valueGc) },
          st: item.stWearPrices,
          doppler: item.dopplerPrices,
        })
      }
    }
  }

  return Array.from(entries.values()).sort((a, b) => b.valueGc - a.valueGc || a.name.localeCompare(b.name))
}

// ---------------------------------------------------------------------------
// Wallet Inventory Serialization (CaseDrop adapter)
// ---------------------------------------------------------------------------

export function formatSkinDisplayName(
  drop: Pick<RolledSkinDrop, 'name' | 'statTrak' | 'phase' | 'wearShort'>,
): string {
  const prefix = drop.statTrak
    ? drop.name.startsWith('★ ')
      ? `★ StatTrak™ ${drop.name.slice(2)}`
      : `StatTrak™ ${drop.name}`
    : drop.name
  const phaseSuffix = drop.phase ? ` (${drop.phase})` : ''
  return `${prefix}${phaseSuffix} [${drop.wearShort}]`
}

export function rolledDropToCaseDrop(drop: RolledSkinDrop, caseId: string): CaseDrop {
  const createdAt = drop.fairness.verifiedAt ?? Date.now()
  const digestTag = drop.fairness.digest ? drop.fairness.digest.slice(0, 8) : 'fair'
  return {
    id: `drop-${caseId}-${drop.fairness.nonce}-${digestTag}-${createdAt}`,
    caseId,
    rarity: drop.rarity,
    label: formatSkinDisplayName(drop),
    value: round2(drop.valueGc),
    opened: true,
    createdAt,
    meta: {
      skinId: drop.item.id,
      name: drop.name,
      image: drop.image,
      color: drop.color,
      rarity: drop.rarity,
      isRare: drop.isRare,
      float: drop.floatValue,
      wear: drop.wear,
      wearShort: drop.wearShort,
      wearBadgeColor: drop.wearBadgeColor,
      statTrak: drop.statTrak,
      phase: drop.phase,
      valueGc: round2(drop.valueGc),
      fairness: drop.fairness,
    },
  }
}
