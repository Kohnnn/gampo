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

export type ContainerCategory = 'cases' | 'souvenirs' | 'collections' | 'capsules' | 'custom'
export type CsItemKind = 'skin' | 'sticker' | 'knife' | 'glove'

export type WearPriceMap = Partial<Record<WearShort, number>>
export type DopplerPriceMap = Partial<Record<WearShort, Partial<Record<DopplerPhase, number>>>>

export interface CsPriceEntry {
  image: string
  rarity: string
  color: string
  weapon: string
  itemKind?: CsItemKind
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
  itemKind?: CsItemKind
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
  collectionId?: string
  collectionName?: string
}

export interface CsCaseDef {
  id: string
  name: string
  image: string
  description: string | null
  mode: 'official' | 'custom'
  category: string
  containerCategory?: ContainerCategory
  tier: string
  casePriceGc?: number
  keyPriceGc?: number
  evGc?: number
  rtpPct?: number
  openPriceGc: number
  priceSource: string
  items: CsCaseItem[]
}

/** Build a deterministic practice case from a selected catalog subset. */
export function buildCustomPracticeCase(
  name: string,
  items: Array<{ item: CsCaseItem; weight: number }>,
): CsCaseDef {
  const safe = items.filter((entry) => entry.item && Number.isFinite(entry.weight) && entry.weight > 0).slice(0, 10)
  const total = safe.reduce((sum, entry) => sum + entry.weight, 0) || 1
  const normalized = safe.map(({ item, weight }) => ({ ...item, dropPct: round2((weight / total) * 100) }))
  const evGc = normalized.reduce((sum, item) => sum + (item.valueGc * (item.dropPct ?? 0)) / 100, 0)
  return {
    id: `custom-practice-${Date.now()}`,
    name: name.trim() || 'Practice Builder Case',
    image: normalized[0]?.image ?? '',
    description: 'Player-built virtual-credit practice case',
    mode: 'custom',
    category: 'custom',
    containerCategory: 'custom',
    tier: 'custom',
    casePriceGc: round2(evGc / 0.95),
    openPriceGc: round2(evGc / 0.95),
    evGc: round2(evGc),
    rtpPct: 95,
    priceSource: 'practice-builder',
    items: normalized,
  }
}

export interface AllContainersBundle {
  cases: CsCaseDef[]
  souvenirs: CsCaseDef[]
  collections: CsCaseDef[]
  capsules: CsCaseDef[]
  custom: CsCaseDef[]
  all: CsCaseDef[]
}

export interface RolledSkinDrop {
  item: CsCaseItem
  name: string
  image: string
  rarity: string
  color: string
  isRare: boolean
  itemKind?: CsItemKind
  floatValue: number
  wear: WearName
  wearShort: WearShort
  wearBadgeColor: string
  statTrak: boolean
  phase?: DopplerPhase
  patternSeed?: number
  patternTag?: string
  collectionId?: string
  collectionName?: string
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
  itemKind?: CsItemKind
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

export type CapsuleRarityTierKey =
  | 'highGrade'
  | 'remarkable'
  | 'exotic'
  | 'extraordinary'

export type TradeUpMode = 'standard10' | 'covert5'

export interface TradeUpPreviewOutcome {
  item: CsCaseItem
  containerId: string
  containerName: string
  probability: number
  probabilityPct: number
  outputFloat: number
  wear: WearName
  wearShort: WearShort
  wearBadgeColor: string
  statTrak: boolean
  valueGc: number
  isProfit: boolean
}

export interface TradeUpPreviewResult {
  valid: boolean
  reason?: string
  mode: TradeUpMode
  inputRarity?: string
  outputRarity?: string
  inputCount: number
  requiredCount: number
  inputStatTrak: boolean
  inputTotalGc: number
  avgInputFloat: number
  evGc: number
  roiPct: number
  profitChancePct: number
  outcomes: TradeUpPreviewOutcome[]
}

export interface TradeUpExecuteResult {
  ok: boolean
  reason?: string
  drop?: CaseDrop
  rolled?: RolledSkinDrop
  preview: TradeUpPreviewResult
}

export interface ContainerRoiStats {
  containerId: string
  openCount: number
  costPerOpenGc: number
  totalCostGc: number
  evPerOpenGc: number
  totalEvGc: number
  roiPct: number
  profitChancePct: number
  expectedRares: number
  expectedCoverts: number
}

export interface BulkSimCurvePoint {
  openIndex: number
  spentGc: number
  returnGc: number
  netProfitGc: number
}

export interface BulkSimResult {
  containerId: string
  containerName: string
  openCount: number
  totalSpentGc: number
  totalReturnGc: number
  netProfitGc: number
  roiPct: number
  rarityCounts: Record<string, number>
  bestDrop: RolledSkinDrop | null
  topDrops: RolledSkinDrop[]
  pnlCurve: BulkSimCurvePoint[]
}

export interface CodexContainerProgress {
  containerId: string
  containerName: string
  containerCategory: ContainerCategory
  image: string
  totalItems: number
  discoveredItems: number
  completionPct: number
}

export interface CodexSummary {
  totalUniqueItems: number
  discoveredUniqueItems: number
  completionPct: number
  byCategory: Record<ContainerCategory, { total: number; discovered: number; completionPct: number }>
  containers: CodexContainerProgress[]
}

/**
 * Authentic Valve CS2 Weapon Case rarity probabilities (sum = 100.00%).
 * Source: official Valve CS:GO/CS2 disclosure.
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

/**
 * Authentic CS2 Sticker Capsule rarity weights (normalized across present tiers).
 */
export const CAPSULE_RARITY_ODDS = {
  highGrade: 79.92,
  remarkable: 15.98,
  exotic: 3.2,
  extraordinary: 0.64,
} as const

const RARITY_LADDER_ORDER: readonly ValveRarityTierKey[] = [
  'consumer',
  'industrial',
  'milSpec',
  'restricted',
  'classified',
  'covert',
  'rare',
]

const TRADE_UP_LADDER: readonly ValveRarityTierKey[] = [
  'consumer',
  'industrial',
  'milSpec',
  'restricted',
  'classified',
  'covert',
  'rare',
]

const RARITY_DISPLAY_NAME: Readonly<Record<ValveRarityTierKey, string>> = {
  consumer: 'Consumer Grade',
  industrial: 'Industrial Grade',
  milSpec: 'Mil-Spec Grade',
  restricted: 'Restricted',
  classified: 'Classified',
  covert: 'Covert',
  rare: '★ Rare Special Item',
}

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

const BLUE_GEM_TIER1_SEEDS = new Set<number>([661, 387, 670, 321, 555, 151, 955])
const BLUE_GEM_BLAZE_SEEDS = new Set<number>([179, 592, 760, 809, 905, 571, 868, 442, 269, 617, 463, 721, 888])
const RARE_DOPPLER_GEMS = new Set<DopplerPhase>(['Ruby', 'Sapphire', 'Black Pearl', 'Emerald'])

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

let souvenirsCache: CsCaseDef[] | null = null
let souvenirsPromise: Promise<CsCaseDef[]> | null = null

let collectionsCache: CsCaseDef[] | null = null
let collectionsPromise: Promise<CsCaseDef[]> | null = null

let capsulesCache: CsCaseDef[] | null = null
let capsulesPromise: Promise<CsCaseDef[]> | null = null

let customCasesCache: CsCaseDef[] | null = null
let customCasesPromise: Promise<CsCaseDef[]> | null = null

let pricesIndexCache: CsPricesIndex | null = null
let pricesIndexPromise: Promise<CsPricesIndex> | null = null

export function clearCsEconomyCache(): void {
  officialCasesCache = null
  officialCasesPromise = null
  souvenirsCache = null
  souvenirsPromise = null
  collectionsCache = null
  collectionsPromise = null
  capsulesCache = null
  capsulesPromise = null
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

export async function loadSouvenirs(): Promise<CsCaseDef[]> {
  if (souvenirsCache) return souvenirsCache
  if (!souvenirsPromise) {
    souvenirsPromise = fetchJsonChecked<CsCaseDef[]>('/data/cs-souvenirs.json')
      .then((data) => {
        const list = Array.isArray(data) ? data : []
        souvenirsCache = list
        return list
      })
      .catch((err) => {
        souvenirsPromise = null
        throw err
      })
  }
  return souvenirsPromise
}

export async function loadCollections(): Promise<CsCaseDef[]> {
  if (collectionsCache) return collectionsCache
  if (!collectionsPromise) {
    collectionsPromise = fetchJsonChecked<CsCaseDef[]>('/data/cs-collections.json')
      .then((data) => {
        const list = Array.isArray(data) ? data : []
        collectionsCache = list
        return list
      })
      .catch((err) => {
        collectionsPromise = null
        throw err
      })
  }
  return collectionsPromise
}

export async function loadCapsules(): Promise<CsCaseDef[]> {
  if (capsulesCache) return capsulesCache
  if (!capsulesPromise) {
    capsulesPromise = fetchJsonChecked<CsCaseDef[]>('/data/cs-capsules.json')
      .then((data) => {
        const list = Array.isArray(data) ? data : []
        capsulesCache = list
        return list
      })
      .catch((err) => {
        capsulesPromise = null
        throw err
      })
  }
  return capsulesPromise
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

export async function loadAllContainers(): Promise<AllContainersBundle> {
  const [cases, souvenirs, collections, capsules, custom] = await Promise.all([
    loadOfficialCases(),
    loadSouvenirs(),
    loadCollections(),
    loadCapsules(),
    loadCustomCases(),
  ])
  return {
    cases,
    souvenirs,
    collections,
    capsules,
    custom,
    all: [...cases, ...souvenirs, ...collections, ...capsules, ...custom],
  }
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
// Wear, Float, Item Kind & Pattern Callout Helpers
// ---------------------------------------------------------------------------

export function formatFloatWear(floatVal: number): FloatWearInfo {
  const clamped = Number.isFinite(floatVal) ? Math.min(1, Math.max(0, floatVal)) : 0.25
  if (clamped < 0.07) return { ...WEAR_META.FN }
  if (clamped < 0.15) return { ...WEAR_META.MW }
  if (clamped < 0.38) return { ...WEAR_META.FT }
  if (clamped < 0.45) return { ...WEAR_META.WW }
  return { ...WEAR_META.BS }
}

export function inferContainerCategory(caseDef: Pick<CsCaseDef, 'containerCategory' | 'mode' | 'category'>): ContainerCategory {
  if (caseDef.containerCategory) return caseDef.containerCategory
  if (caseDef.mode === 'custom') return 'custom'
  if (caseDef.category === 'souvenir') return 'souvenirs'
  if (caseDef.category === 'collection') return 'collections'
  if (caseDef.category === 'capsule') return 'capsules'
  return 'cases'
}

export function inferItemKind(item: Pick<CsCaseItem, 'name' | 'itemKind' | 'isRare'>): CsItemKind {
  if (item.itemKind) return item.itemKind
  if (item.name.startsWith('Sticker | ')) return 'sticker'
  if (/Gloves|Hand Wraps/i.test(item.name)) return 'glove'
  if (item.name.startsWith('★ ') || item.isRare) return 'knife'
  return 'skin'
}

export function detectPatternCallout(
  name: string,
  seed: number,
  phase?: DopplerPhase,
): string | undefined {
  if (phase && RARE_DOPPLER_GEMS.has(phase)) {
    return `Rare Gem · ${phase}`
  }
  if (!name || name.startsWith('Sticker | ')) return undefined
  const normalizedSeed = Math.max(0, Math.min(999, Math.floor(Number.isFinite(seed) ? seed : 0)))

  if (/Case Hardened/i.test(name)) {
    if (BLUE_GEM_TIER1_SEEDS.has(normalizedSeed)) return 'Blue Gem Tier 1'
    if (BLUE_GEM_BLAZE_SEEDS.has(normalizedSeed) || (normalizedSeed > 0 && normalizedSeed % 47 === 0)) {
      return 'Blue Gem Blaze'
    }
    return undefined
  }

  if (/\bFade\b/i.test(name) && !/Marble Fade|Amber Fade/i.test(name)) {
    const pct = normalizedSeed % 100
    if (pct >= 95) return '99% Full Fade'
    if (pct >= 90) return '95% Fade'
    return undefined
  }

  if (/Crimson Web/i.test(name) && normalizedSeed % 37 === 0) {
    return 'Triple Centered Web'
  }

  return undefined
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
    'name' | 'valueGc' | 'medianValueGc' | 'wearPrices' | 'stWearPrices' | 'dopplerPrices' | 'itemKind'
  >,
  wearShort: WearShort,
  statTrak: boolean,
  phase?: DopplerPhase,
  pricesIndex?: CsPricesIndex | null,
): number {
  const indexEntry = pricesIndex?.skins?.[item.name]

  // Stickers have flat market pricing with no wear or StatTrak modifier
  if (item.itemKind === 'sticker' || item.name.startsWith('Sticker | ')) {
    const stickerVal = isPositiveFinite(item.medianValueGc)
      ? item.medianValueGc
      : isPositiveFinite(item.valueGc)
        ? item.valueGc
        : isPositiveFinite(indexEntry?.median)
          ? indexEntry.median
          : 0.25
    return round2(stickerVal)
  }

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
// Rarity Classification & Provably-Fair Container Rolling
// ---------------------------------------------------------------------------

export function classifyItemRarityTier(item: Pick<CsCaseItem, 'rarity' | 'isRare'>): ValveRarityTierKey {
  if (item.isRare) return 'rare'
  const normalized = (item.rarity || '').toLowerCase()
  if (normalized.includes('consumer')) return 'consumer'
  if (normalized.includes('industrial')) return 'industrial'
  if (normalized.includes('mil-spec') || normalized.includes('high grade')) return 'milSpec'
  if (normalized.includes('restricted') || normalized.includes('remarkable')) return 'restricted'
  if (normalized.includes('classified') || normalized.includes('exotic')) return 'classified'
  if (normalized.includes('covert') || normalized.includes('contraband')) return 'covert'
  if (normalized.includes('extraordinary')) return 'rare'
  return 'milSpec'
}

function classifyCapsuleRarityTier(item: Pick<CsCaseItem, 'rarity' | 'isRare'>): CapsuleRarityTierKey {
  const normalized = (item.rarity || '').toLowerCase()
  if (item.isRare || normalized.includes('extraordinary')) return 'extraordinary'
  if (normalized.includes('exotic')) return 'exotic'
  if (normalized.includes('remarkable')) return 'remarkable'
  return 'highGrade'
}

function getCollectionTierWeights(
  presentTiers: readonly ValveRarityTierKey[],
): Array<{ tier: ValveRarityTierKey; weight: number }> {
  const ordered = RARITY_LADDER_ORDER.filter((t) => presentTiers.includes(t))
  const n = ordered.length
  if (n === 0) return []
  if (n === 6) {
    const preset = [79.92, 15.98, 3.2, 0.64, 0.21, 0.05]
    return ordered.map((tier, idx) => ({ tier, weight: preset[idx] }))
  }
  if (n === 5) {
    const preset = [79.92, 15.98, 3.2, 0.64, 0.26]
    return ordered.map((tier, idx) => ({ tier, weight: preset[idx] }))
  }
  const raw = ordered.map((_, idx) => 5 ** (n - 1 - idx))
  const sum = raw.reduce((a, b) => a + b, 0)
  return ordered.map((tier, idx) => ({ tier, weight: (raw[idx] / sum) * 100 }))
}

function getCapsuleTierWeights(
  buckets: Map<CapsuleRarityTierKey, CsCaseItem[]>,
): Array<{ tier: CapsuleRarityTierKey; weight: number }> {
  const active: Array<{ tier: CapsuleRarityTierKey; weight: number }> = []
  let total = 0
  for (const [tier, items] of buckets.entries()) {
    if (items.length === 0) continue
    const w = CAPSULE_RARITY_ODDS[tier] ?? 0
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

function getTierWeightsForCase(
  caseDef: CsCaseDef,
  buckets: Map<ValveRarityTierKey, CsCaseItem[]>,
): Array<{ tier: ValveRarityTierKey; weight: number }> {
  const cat = inferContainerCategory(caseDef)
  if (cat === 'collections') {
    return getCollectionTierWeights(Array.from(buckets.keys()))
  }
  const isSouvenir = cat === 'souvenirs' || buckets.has('consumer') || buckets.has('industrial')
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
    throw new Error(`Official container "${caseDef.id}" has no items to roll`)
  }

  const containerCat = inferContainerCategory(caseDef)

  // Sticker & Autograph Capsule path: High Grade / Remarkable / Exotic / Extraordinary, no wear or StatTrak
  if (containerCat === 'capsules') {
    const capBuckets = new Map<CapsuleRarityTierKey, CsCaseItem[]>()
    for (const item of items) {
      const tier = classifyCapsuleRarityTier(item)
      const list = capBuckets.get(tier)
      if (list) list.push(item)
      else capBuckets.set(tier, [item])
    }
    const capWeights = getCapsuleTierWeights(capBuckets)
    const targetPct = fairness.roll * 100
    let cumulative = 0
    let chosenTier: CapsuleRarityTierKey = capWeights[capWeights.length - 1].tier
    for (const entry of capWeights) {
      cumulative += entry.weight
      if (targetPct < cumulative) {
        chosenTier = entry.tier
        break
      }
    }
    const pool = capBuckets.get(chosenTier) ?? items
    const chosenItem = pool[nextInt(`${scope}:sticker`, pool.length)]
    const patternSeed = nextInt(`${scope}:pattern`, 1000)
    const valueGc = resolveSkinValueGc(
      { ...chosenItem, itemKind: 'sticker' },
      'FN',
      false,
      undefined,
      pricesIndex,
    )

    return {
      item: chosenItem,
      name: chosenItem.name,
      image: chosenItem.image,
      rarity: chosenItem.rarity,
      color: chosenItem.color,
      isRare: chosenItem.isRare || chosenTier === 'extraordinary',
      itemKind: 'sticker',
      floatValue: 0,
      wear: WEAR_META.FN.wear,
      wearShort: 'FN',
      wearBadgeColor: WEAR_META.FN.badgeColor,
      statTrak: false,
      patternSeed,
      collectionId: chosenItem.collectionId ?? caseDef.id,
      collectionName: chosenItem.collectionName ?? caseDef.name,
      valueGc,
      fairness,
    }
  }

  // Weapon Case, Souvenir Package, and Map/Armory Collection path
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
  const itemKind = inferItemKind(chosenItem)

  const [minF, maxF] = clampFloatRange(chosenItem.minFloat, chosenItem.maxFloat)
  const floatValue = roundFloat(nextRange(`${scope}:float`, minF, maxF))
  const wearInfo = formatFloatWear(floatValue)

  const canStatTrak =
    containerCat === 'cases' &&
    chosenItem.statTrak !== false &&
    itemKind !== 'glove' &&
    itemKind !== 'sticker'
  const statTrak = canStatTrak && nextFloat(`${scope}:st`) < 0.1

  const isDoppler = Boolean(chosenItem.isDoppler || /\b(?:Gamma )?Doppler\b/i.test(chosenItem.name))
  const phase = isDoppler ? rollDopplerPhase(chosenItem.name, scope) : undefined

  const patternSeed = nextInt(`${scope}:pattern`, 1000)
  const patternTag = detectPatternCallout(chosenItem.name, patternSeed, phase)

  const valueGc = resolveSkinValueGc(chosenItem, wearInfo.wearShort, statTrak, phase, pricesIndex)

  return {
    item: chosenItem,
    name: chosenItem.name,
    image: chosenItem.image,
    rarity: chosenItem.rarity,
    color: chosenItem.color,
    isRare: chosenItem.isRare,
    itemKind,
    floatValue,
    wear: wearInfo.wear,
    wearShort: wearInfo.wearShort,
    wearBadgeColor: wearInfo.badgeColor,
    statTrak,
    phase,
    patternSeed,
    patternTag,
    collectionId: chosenItem.collectionId ?? (containerCat === 'collections' ? caseDef.id : undefined),
    collectionName: chosenItem.collectionName ?? (containerCat === 'collections' ? caseDef.name : undefined),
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

  const itemKind = inferItemKind(chosenItem)
  const targetWear: WearShort = chosenItem.wear ?? 'FT'
  const [bandLow, bandHigh] = WEAR_BANDS[targetWear]
  const [skinMin, skinMax] = clampFloatRange(chosenItem.minFloat, chosenItem.maxFloat)
  const clampedLow = Math.max(skinMin, bandLow)
  const clampedHigh = Math.min(skinMax, bandHigh)
  const floatValue =
    itemKind === 'sticker'
      ? 0
      : clampedHigh > clampedLow
        ? roundFloat(nextRange(`${scope}:float`, clampedLow, clampedHigh))
        : roundFloat(nextRange(`${scope}:float`, skinMin, skinMax))

  const wearInfo = WEAR_META[targetWear] ?? formatFloatWear(floatValue)
  const statTrak = itemKind !== 'sticker' && Boolean(chosenItem.statTrak)
  const phase = chosenItem.phase

  const patternSeed = nextInt(`${scope}:pattern`, 1000)
  const patternTag = detectPatternCallout(chosenItem.name, patternSeed, phase)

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
    itemKind,
    floatValue,
    wear: wearInfo.wear,
    wearShort: wearInfo.wearShort,
    wearBadgeColor: wearInfo.badgeColor,
    statTrak,
    phase,
    patternSeed,
    patternTag,
    collectionId: chosenItem.collectionId,
    collectionName: chosenItem.collectionName,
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
// Expected Value, RTP & Container ROI Analytics
// ---------------------------------------------------------------------------

export function computeCaseEv(
  caseDef: CsCaseDef,
  pricesIndex?: CsPricesIndex | null,
): { evGc: number; rtpPct: number } {
  const items = caseDef.items
  if (!items.length) return { evGc: 0, rtpPct: 0 }

  const isCustom = caseDef.mode === 'custom' || items.some((item) => typeof item.dropPct === 'number')
  const containerCat = inferContainerCategory(caseDef)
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
  } else if (containerCat === 'capsules') {
    const capBuckets = new Map<CapsuleRarityTierKey, CsCaseItem[]>()
    for (const item of items) {
      const tier = classifyCapsuleRarityTier(item)
      const list = capBuckets.get(tier)
      if (list) list.push(item)
      else capBuckets.set(tier, [item])
    }
    const capWeights = getCapsuleTierWeights(capBuckets)
    for (const { tier, weight } of capWeights) {
      const pool = capBuckets.get(tier) ?? []
      if (!pool.length) continue
      const tierAvg =
        pool.reduce(
          (sum, item) =>
            sum +
            resolveSkinValueGc({ ...item, itemKind: 'sticker' }, 'FN', false, undefined, pricesIndex),
          0,
        ) / pool.length
      ev += (tierAvg * weight) / 100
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
        const canSt =
          containerCat === 'cases' &&
          item.statTrak !== false &&
          inferItemKind(item) !== 'glove'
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

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

export function computeContainerRoiStats(
  container: CsCaseDef,
  openCount: number,
  pricesIndex?: CsPricesIndex | null,
): ContainerRoiStats {
  const count = Math.max(1, Math.floor(Number.isFinite(openCount) ? openCount : 1))
  const costPerOpenGc = round2(Math.max(0, Number(container.openPriceGc ?? 0)))
  const totalCostGc = round2(costPerOpenGc * count)
  const { evGc: evPerOpenGc, rtpPct: roiPct } = computeCaseEv(container, pricesIndex)
  const totalEvGc = round2(evPerOpenGc * count)

  const items = container.items
  const isCustom = container.mode === 'custom' || items.some((item) => typeof item.dropPct === 'number')
  const containerCat = inferContainerCategory(container)

  let profitProb = 0
  let rareProb = 0
  let covertProb = 0

  if (isCustom) {
    const totalPct = items.reduce((sum, it) => sum + Math.max(0, Number(it.dropPct ?? 0)), 0)
    const denom = totalPct > 0 ? totalPct : 100
    for (const item of items) {
      const p = Math.max(0, Number(item.dropPct ?? 0)) / denom
      const val = isPositiveFinite(item.valueGc)
        ? item.valueGc
        : resolveSkinValueGc(item, item.wear ?? 'FT', Boolean(item.statTrak), item.phase, pricesIndex)
      if (val >= costPerOpenGc) profitProb += p
      if (item.isRare) rareProb += p
      else if (classifyItemRarityTier(item) === 'covert') covertProb += p
    }
  } else if (containerCat === 'capsules') {
    const capBuckets = new Map<CapsuleRarityTierKey, CsCaseItem[]>()
    for (const item of items) {
      const tier = classifyCapsuleRarityTier(item)
      const list = capBuckets.get(tier)
      if (list) list.push(item)
      else capBuckets.set(tier, [item])
    }
    const capWeights = getCapsuleTierWeights(capBuckets)
    for (const { tier, weight } of capWeights) {
      const pool = capBuckets.get(tier) ?? []
      if (!pool.length) continue
      const tierP = weight / 100
      if (tier === 'extraordinary') rareProb += tierP
      if (tier === 'exotic') covertProb += tierP
      const perItemP = tierP / pool.length
      for (const item of pool) {
        const val = resolveSkinValueGc({ ...item, itemKind: 'sticker' }, 'FN', false, undefined, pricesIndex)
        if (val >= costPerOpenGc) profitProb += perItemP
      }
    }
  } else {
    const buckets = new Map<ValveRarityTierKey, CsCaseItem[]>()
    for (const item of items) {
      const tier = classifyItemRarityTier(item)
      const list = buckets.get(tier)
      if (list) list.push(item)
      else buckets.set(tier, [item])
    }
    const tierWeights = getTierWeightsForCase(container, buckets)
    for (const { tier, weight } of tierWeights) {
      const pool = buckets.get(tier) ?? []
      if (!pool.length) continue
      const tierP = weight / 100
      if (tier === 'rare') rareProb += tierP
      if (tier === 'covert') covertProb += tierP
      const perItemP = tierP / pool.length
      for (const item of pool) {
        const normalVal = isPositiveFinite(item.medianValueGc)
          ? item.medianValueGc
          : resolveSkinValueGc(item, 'FT', false, undefined, pricesIndex)
        const canSt =
          containerCat === 'cases' &&
          item.statTrak !== false &&
          inferItemKind(item) !== 'glove'
        const stVal = canSt
          ? resolveSkinValueGc(item, 'FT', true, undefined, pricesIndex)
          : normalVal
        if (normalVal >= costPerOpenGc) profitProb += perItemP * 0.9
        if (stVal >= costPerOpenGc) profitProb += perItemP * 0.1
      }
    }
  }

  return {
    containerId: container.id,
    openCount: count,
    costPerOpenGc,
    totalCostGc,
    evPerOpenGc,
    totalEvGc,
    roiPct,
    profitChancePct: round2(Math.min(100, Math.max(0, profitProb * 100))),
    expectedRares: round3(rareProb * count),
    expectedCoverts: round3(covertProb * count),
  }
}

export function simulateBulkContainerOpens(
  container: CsCaseDef,
  openCount: number,
  scope: string,
  pricesIndex?: CsPricesIndex | null,
): BulkSimResult {
  const count = Math.max(1, Math.min(10_000, Math.floor(Number.isFinite(openCount) ? openCount : 1)))
  const costPerOpen = Math.max(0, Number(container.openPriceGc ?? 0))
  const rarityCounts: Record<string, number> = {}
  const topDrops: RolledSkinDrop[] = []
  const pnlCurve: BulkSimCurvePoint[] = []

  const maxCurvePoints = 40
  const stride = Math.max(1, Math.ceil(count / maxCurvePoints))

  let totalSpent = 0
  let totalReturn = 0
  let bestDrop: RolledSkinDrop | null = null

  for (let i = 0; i < count; i += 1) {
    const drop = rollCaseDrop(container, `${scope}:${i}`, pricesIndex)
    totalSpent += costPerOpen
    totalReturn += drop.valueGc
    const rarityKey = drop.isRare ? '★ Rare Special' : drop.rarity
    rarityCounts[rarityKey] = (rarityCounts[rarityKey] ?? 0) + 1

    if (!bestDrop || drop.valueGc > bestDrop.valueGc) {
      bestDrop = drop
    }

    if (topDrops.length < 6) {
      topDrops.push(drop)
      topDrops.sort((a, b) => b.valueGc - a.valueGc)
    } else if (drop.valueGc > topDrops[topDrops.length - 1].valueGc) {
      topDrops[topDrops.length - 1] = drop
      topDrops.sort((a, b) => b.valueGc - a.valueGc)
    }

    const openIndex = i + 1
    if (openIndex % stride === 0 || openIndex === count) {
      pnlCurve.push({
        openIndex,
        spentGc: round2(totalSpent),
        returnGc: round2(totalReturn),
        netProfitGc: round2(totalReturn - totalSpent),
      })
    }
  }

  const totalSpentGc = round2(totalSpent)
  const totalReturnGc = round2(totalReturn)
  const netProfitGc = round2(totalReturnGc - totalSpentGc)
  const roiPct = totalSpentGc > 0 ? round2((totalReturnGc / totalSpentGc) * 100) : 0

  return {
    containerId: container.id,
    containerName: container.name,
    openCount: count,
    totalSpentGc,
    totalReturnGc,
    netProfitGc,
    roiPct,
    rarityCounts,
    bestDrop,
    topDrops,
    pnlCurve,
  }
}

// ---------------------------------------------------------------------------
// Authentic CS2 Trade-Up Contract Engine (10-Skin Standard + 5-Covert Rare)
// ---------------------------------------------------------------------------

export function computeTradeUpOutputFloat(
  avgInputFloat: number,
  outMinFloat: number,
  outMaxFloat: number,
): number {
  const safeAvg = Number.isFinite(avgInputFloat) ? Math.min(1, Math.max(0, avgInputFloat)) : 0.25
  const [minF, maxF] = clampFloatRange(outMinFloat, outMaxFloat)
  const scaled = safeAvg * (maxF - minF) + minF
  return roundFloat(Math.min(maxF, Math.max(minF, scaled)))
}

function extractDropName(drop: CaseDrop): string {
  const metaName = typeof drop.meta?.name === 'string' ? drop.meta.name.trim() : ''
  if (metaName) return metaName
  return String(drop.label ?? '')
    .replace(/^★\s*StatTrak™\s*/i, '★ ')
    .replace(/^StatTrak™\s*/i, '')
    .replace(/\s*\((?:Phase [1-4]|Ruby|Sapphire|Black Pearl|Emerald)\)/i, '')
    .replace(/\s*\[(?:FN|MW|FT|WW|BS)\]\s*$/i, '')
    .trim()
}

function extractDropFloat(drop: CaseDrop): number {
  const raw = Number(drop.meta?.float)
  if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw
  const wearShort = typeof drop.meta?.wearShort === 'string' ? (drop.meta.wearShort as WearShort) : 'FT'
  const band = WEAR_BANDS[wearShort]
  return band ? roundFloat((band[0] + band[1]) / 2) : 0.25
}

function extractDropValueGc(drop: CaseDrop): number {
  const direct = Number(drop.value)
  if (Number.isFinite(direct) && direct >= 0) return round2(direct)
  const metaVal = Number(drop.meta?.valueGc)
  if (Number.isFinite(metaVal) && metaVal >= 0) return round2(metaVal)
  return 0
}

function findNextTierForRarity(tier: ValveRarityTierKey): ValveRarityTierKey | null {
  const idx = TRADE_UP_LADDER.indexOf(tier)
  if (idx < 0 || idx >= TRADE_UP_LADDER.length - 1) return null
  return TRADE_UP_LADDER[idx + 1]
}

function getContainerItemsForTier(container: CsCaseDef, tier: ValveRarityTierKey): CsCaseItem[] {
  return container.items.filter((item) => {
    if (inferItemKind(item) === 'sticker') return false
    return classifyItemRarityTier(item) === tier
  })
}

function resolveTradeUpSourceContainer(
  drop: CaseDrop,
  skinName: string,
  nextTier: ValveRarityTierKey,
  allContainers: readonly CsCaseDef[],
): { container: CsCaseDef; nextTierItems: CsCaseItem[] } | null {
  const originId =
    typeof drop.meta?.originCaseId === 'string'
      ? drop.meta.originCaseId
      : typeof drop.meta?.collectionId === 'string'
        ? drop.meta.collectionId
        : drop.caseId

  const nonCapsuleContainers = allContainers.filter((c) => inferContainerCategory(c) !== 'capsules')
  const officialContainers = nonCapsuleContainers.filter((c) => c.mode === 'official')

  // 1. Prefer exact origin container if it is official and has next-tier targets
  if (originId) {
    const exactOfficial = officialContainers.find((c) => c.id === originId)
    if (exactOfficial) {
      const targets = getContainerItemsForTier(exactOfficial, nextTier)
      if (targets.length > 0) return { container: exactOfficial, nextTierItems: targets }
    }
  }

  // 2. Match skin name across official weapon cases & collections first, then souvenirs
  const categoryPriority: Record<ContainerCategory, number> = {
    cases: 0,
    collections: 1,
    souvenirs: 2,
    custom: 3,
    capsules: 4,
  }
  const sortedOfficial = [...officialContainers].sort(
    (a, b) => categoryPriority[inferContainerCategory(a)] - categoryPriority[inferContainerCategory(b)],
  )
  for (const container of sortedOfficial) {
    if (!container.items.some((it) => it.name === skinName)) continue
    const targets = getContainerItemsForTier(container, nextTier)
    if (targets.length > 0) return { container, nextTierItems: targets }
  }

  // 3. Fallback: exact origin container even if custom (e.g. synthetic test or custom-only skins)
  if (originId) {
    const exactAny = nonCapsuleContainers.find((c) => c.id === originId)
    if (exactAny) {
      const targets = getContainerItemsForTier(exactAny, nextTier)
      if (targets.length > 0) return { container: exactAny, nextTierItems: targets }
    }
  }

  return null
}

export function previewTradeUpContract(
  inputDrops: readonly CaseDrop[],
  allContainers: readonly CsCaseDef[],
  pricesIndex?: CsPricesIndex | null,
): TradeUpPreviewResult {
  const emptyInvalid = (
    reason: string,
    mode: TradeUpMode = 'standard10',
    requiredCount = 10,
  ): TradeUpPreviewResult => ({
    valid: false,
    reason,
    mode,
    inputCount: inputDrops.length,
    requiredCount,
    inputStatTrak: false,
    inputTotalGc: round2(inputDrops.reduce((s, d) => s + extractDropValueGc(d), 0)),
    avgInputFloat:
      inputDrops.length > 0
        ? roundFloat(inputDrops.reduce((s, d) => s + extractDropFloat(d), 0) / inputDrops.length)
        : 0,
    evGc: 0,
    roiPct: 0,
    profitChancePct: 0,
    outcomes: [],
  })

  if (!inputDrops.length) {
    return emptyInvalid('Select 10 skins of the same rarity (or 5 Covert skins) to build a Trade-Up Contract.')
  }

  let detectedTier: ValveRarityTierKey | null = null
  let firstStatTrak: boolean | null = null

  for (const drop of inputDrops) {
    const skinName = extractDropName(drop)
    if (Boolean(drop.meta?.locked)) {
      return emptyInvalid(`"${skinName}" is locked. Unlock it before adding to a Trade-Up Contract.`)
    }
    const metaKind = drop.meta?.itemKind
    if (metaKind === 'sticker' || skinName.startsWith('Sticker | ')) {
      return emptyInvalid('Stickers cannot be used in Trade-Up Contracts.')
    }
    const isRare = Boolean(drop.meta?.isRare) || skinName.startsWith('★ ')
    const rawRarity = String(drop.rarity ?? drop.meta?.rarity ?? '')
    if (isRare || rawRarity.toLowerCase().includes('contraband')) {
      return emptyInvalid(`"${skinName}" cannot be traded up further.`)
    }

    const tier = classifyItemRarityTier({ rarity: rawRarity, isRare: false })
    if (tier === 'rare') {
      return emptyInvalid(`"${skinName}" cannot be traded up further.`)
    }
    if (detectedTier === null) {
      detectedTier = tier
    } else if (detectedTier !== tier) {
      return emptyInvalid('All Trade-Up inputs must share the exact same rarity tier.')
    }

    const isSt = Boolean(drop.meta?.statTrak)
    if (firstStatTrak === null) {
      firstStatTrak = isSt
    } else if (firstStatTrak !== isSt) {
      return emptyInvalid('Cannot mix StatTrak™ and non-StatTrak™ skins in the same Trade-Up Contract.')
    }
  }

  const inputTier = detectedTier!
  const mode: TradeUpMode = inputTier === 'covert' ? 'covert5' : 'standard10'
  const requiredCount = mode === 'covert5' ? 5 : 10
  const inputStatTrak = Boolean(firstStatTrak)
  const nextTier = findNextTierForRarity(inputTier)

  const inputTotalGc = round2(inputDrops.reduce((s, d) => s + extractDropValueGc(d), 0))
  const avgInputFloat = roundFloat(
    inputDrops.reduce((s, d) => s + extractDropFloat(d), 0) / inputDrops.length,
  )

  if (!nextTier) {
    return {
      ...emptyInvalid('Selected rarity tier has no higher upgrade tier.', mode, requiredCount),
      inputRarity: RARITY_DISPLAY_NAME[inputTier],
      inputStatTrak,
      inputTotalGc,
      avgInputFloat,
    }
  }

  if (inputDrops.length !== requiredCount) {
    return {
      ...emptyInvalid(
        mode === 'covert5'
          ? `Covert Rare Trade-Up requires exactly 5 Covert skins (${inputDrops.length}/5 selected).`
          : `Standard Trade-Up requires exactly 10 ${RARITY_DISPLAY_NAME[inputTier]} skins (${inputDrops.length}/10 selected).`,
        mode,
        requiredCount,
      ),
      inputRarity: RARITY_DISPLAY_NAME[inputTier],
      outputRarity: RARITY_DISPLAY_NAME[nextTier],
      inputStatTrak,
      inputTotalGc,
      avgInputFloat,
    }
  }

  // Group inputs by their source container
  const groupCounts = new Map<string, { container: CsCaseDef; nextTierItems: CsCaseItem[]; count: number }>()
  for (const drop of inputDrops) {
    const skinName = extractDropName(drop)
    const resolved = resolveTradeUpSourceContainer(drop, skinName, nextTier, allContainers)
    if (!resolved) {
      return {
        ...emptyInvalid(
          `"${skinName}" has no higher-tier skin in its collection and cannot be traded up.`,
          mode,
          requiredCount,
        ),
        inputRarity: RARITY_DISPLAY_NAME[inputTier],
        outputRarity: RARITY_DISPLAY_NAME[nextTier],
        inputStatTrak,
        inputTotalGc,
        avgInputFloat,
      }
    }
    const existing = groupCounts.get(resolved.container.id)
    if (existing) {
      existing.count += 1
    } else {
      groupCounts.set(resolved.container.id, {
        container: resolved.container,
        nextTierItems: resolved.nextTierItems,
        count: 1,
      })
    }
  }

  // Aggregate weighted outcome probabilities across containers
  const outcomeMap = new Map<string, TradeUpPreviewOutcome>()
  const totalInputs = inputDrops.length

  for (const { container, nextTierItems, count } of groupCounts.values()) {
    const containerShare = count / totalInputs
    const itemProb = containerShare / nextTierItems.length
    for (const outItem of nextTierItems) {
      const outKind = inferItemKind(outItem)
      const outStatTrak = inputStatTrak && outKind !== 'glove' && outItem.statTrak !== false
      const key = `${outItem.name}::${outStatTrak ? 'ST' : 'N'}`
      const existing = outcomeMap.get(key)
      if (existing) {
        existing.probability += itemProb
      } else {
        const outputFloat = computeTradeUpOutputFloat(avgInputFloat, outItem.minFloat, outItem.maxFloat)
        const wearInfo = formatFloatWear(outputFloat)
        const valueGc = resolveSkinValueGc(outItem, wearInfo.wearShort, outStatTrak, undefined, pricesIndex)
        outcomeMap.set(key, {
          item: outItem,
          containerId: container.id,
          containerName: container.name,
          probability: itemProb,
          probabilityPct: round2(itemProb * 100),
          outputFloat,
          wear: wearInfo.wear,
          wearShort: wearInfo.wearShort,
          wearBadgeColor: wearInfo.badgeColor,
          statTrak: outStatTrak,
          valueGc,
          isProfit: valueGc >= inputTotalGc,
        })
      }
    }
  }

  const rawOutcomes = Array.from(outcomeMap.values())
  const probSum = rawOutcomes.reduce((s, o) => s + o.probability, 0)
  const outcomes = rawOutcomes
    .map((o) => {
      const normalizedProb = probSum > 0 ? o.probability / probSum : 0
      return {
        ...o,
        probability: normalizedProb,
        probabilityPct: round2(normalizedProb * 100),
      }
    })
    .sort((a, b) => b.valueGc - a.valueGc || b.probability - a.probability)

  const evGc = round2(outcomes.reduce((s, o) => s + o.valueGc * o.probability, 0))
  const roiPct = inputTotalGc > 0 ? round2((evGc / inputTotalGc) * 100) : 0
  const profitChancePct = round2(
    outcomes.filter((o) => o.isProfit).reduce((s, o) => s + o.probability * 100, 0),
  )

  return {
    valid: outcomes.length > 0,
    reason: outcomes.length > 0 ? undefined : 'No valid Trade-Up outcomes resolved.',
    mode,
    inputRarity: RARITY_DISPLAY_NAME[inputTier],
    outputRarity: RARITY_DISPLAY_NAME[nextTier],
    inputCount: inputDrops.length,
    requiredCount,
    inputStatTrak,
    inputTotalGc,
    avgInputFloat,
    evGc,
    roiPct,
    profitChancePct,
    outcomes,
  }
}

export function executeTradeUpContract(
  inputDrops: readonly CaseDrop[],
  allContainers: readonly CsCaseDef[],
  pricesIndex: CsPricesIndex | null | undefined,
  scope: string,
): TradeUpExecuteResult {
  const preview = previewTradeUpContract(inputDrops, allContainers, pricesIndex)
  if (!preview.valid || preview.outcomes.length === 0) {
    return {
      ok: false,
      reason: preview.reason ?? 'Invalid Trade-Up Contract.',
      preview,
    }
  }

  const roll = nextFloat(scope)
  const fairness = nextRoll(`${scope}:receipt`)

  let cumulative = 0
  let chosen = preview.outcomes[preview.outcomes.length - 1]
  for (const outcome of preview.outcomes) {
    cumulative += outcome.probability
    if (roll < cumulative) {
      chosen = outcome
      break
    }
  }

  const isDoppler = Boolean(chosen.item.isDoppler || /\b(?:Gamma )?Doppler\b/i.test(chosen.item.name))
  const phase = isDoppler ? rollDopplerPhase(chosen.item.name, scope) : undefined
  const patternSeed = nextInt(`${scope}:pattern`, 1000)
  const patternTag = detectPatternCallout(chosen.item.name, patternSeed, phase)
  const valueGc = phase
    ? resolveSkinValueGc(chosen.item, chosen.wearShort, chosen.statTrak, phase, pricesIndex)
    : chosen.valueGc

  const rolled: RolledSkinDrop = {
    item: chosen.item,
    name: chosen.item.name,
    image: chosen.item.image,
    rarity: chosen.item.rarity,
    color: chosen.item.color,
    isRare: chosen.item.isRare,
    itemKind: inferItemKind(chosen.item),
    floatValue: chosen.outputFloat,
    wear: chosen.wear,
    wearShort: chosen.wearShort,
    wearBadgeColor: chosen.wearBadgeColor,
    statTrak: chosen.statTrak,
    phase,
    patternSeed,
    patternTag,
    collectionId: chosen.containerId,
    collectionName: chosen.containerName,
    valueGc,
    fairness,
  }

  const drop = rolledDropToCaseDrop(rolled, chosen.containerId)
  drop.meta = {
    ...drop.meta,
    fromTradeUp: true,
    tradeUpMode: preview.mode,
    originCaseId: chosen.containerId,
  }

  return {
    ok: true,
    drop,
    rolled,
    preview,
  }
}

// ---------------------------------------------------------------------------
// Collection Codex Helper
// ---------------------------------------------------------------------------

export function buildCodexSummary(
  discoveredIds: readonly string[],
  containers: readonly CsCaseDef[],
): CodexSummary {
  const discoveredSet = new Set(discoveredIds)
  const globalUnique = new Map<string, boolean>()

  const catTrackers: Record<ContainerCategory, Map<string, boolean>> = {
    cases: new Map(),
    souvenirs: new Map(),
    collections: new Map(),
    capsules: new Map(),
    custom: new Map(),
  }

  const containerProgress: CodexContainerProgress[] = []

  for (const container of containers) {
    const cat = inferContainerCategory(container)
    const seenInContainer = new Map<string, boolean>()
    for (const item of container.items) {
      const key = item.name
      const isDiscovered = discoveredSet.has(item.id) || discoveredSet.has(item.name)
      const prevContainer = seenInContainer.get(key) ?? false
      seenInContainer.set(key, prevContainer || isDiscovered)

      const prevGlobal = globalUnique.get(key) ?? false
      globalUnique.set(key, prevGlobal || isDiscovered)

      const prevCat = catTrackers[cat].get(key) ?? false
      catTrackers[cat].set(key, prevCat || isDiscovered)
    }

    const totalItems = seenInContainer.size
    let discoveredItems = 0
    for (const found of seenInContainer.values()) {
      if (found) discoveredItems += 1
    }
    containerProgress.push({
      containerId: container.id,
      containerName: container.name,
      containerCategory: cat,
      image: container.image,
      totalItems,
      discoveredItems,
      completionPct: totalItems > 0 ? round2((discoveredItems / totalItems) * 100) : 0,
    })
  }

  const totalUniqueItems = globalUnique.size
  let discoveredUniqueItems = 0
  for (const found of globalUnique.values()) {
    if (found) discoveredUniqueItems += 1
  }

  const summarizeCat = (map: Map<string, boolean>) => {
    const total = map.size
    let discovered = 0
    for (const found of map.values()) {
      if (found) discovered += 1
    }
    return {
      total,
      discovered,
      completionPct: total > 0 ? round2((discovered / total) * 100) : 0,
    }
  }

  return {
    totalUniqueItems,
    discoveredUniqueItems,
    completionPct: totalUniqueItems > 0 ? round2((discoveredUniqueItems / totalUniqueItems) * 100) : 0,
    byCategory: {
      cases: summarizeCat(catTrackers.cases),
      souvenirs: summarizeCat(catTrackers.souvenirs),
      collections: summarizeCat(catTrackers.collections),
      capsules: summarizeCat(catTrackers.capsules),
      custom: summarizeCat(catTrackers.custom),
    },
    containers: containerProgress,
  }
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
      itemKind: inferItemKind({ name: spec.name, isRare }),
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
    containerCategory: 'custom',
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
      const itemKind = skin.itemKind ?? inferItemKind({ name, isRare: name.startsWith('★ ') })
      const wear = itemKind === 'sticker' ? 'FN' : preferredDisplayWear(skin.wears)
      const valueGc =
        itemKind === 'sticker'
          ? round2(skin.median)
          : (lookupWearPrice(skin.wears, wear) ?? round2(skin.median))
      if (!(valueGc > 0) || !skin.image) continue

      const isRare = name.startsWith('★ ') || (itemKind === 'sticker' && skin.rarity.toLowerCase().includes('extraordinary'))
      const isDoppler = Boolean(skin.doppler && Object.keys(skin.doppler).length > 0)
      const baseKey = itemKind === 'sticker' ? `${name}::STICKER` : `${name}::${wear}`
      entries.set(baseKey, {
        id: baseKey,
        name,
        weapon: skin.weapon || name.split('|')[0].replace(/^★\s*/, '').trim(),
        image: skin.image,
        rarity: skin.rarity,
        color: isRare ? '#e4ae39' : skin.color,
        isRare,
        isDoppler,
        itemKind,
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
            itemKind,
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

  if (cases && cases.length > 0) {
    for (const c of cases) {
      for (const item of c.items) {
        if (!item.image || !(item.valueGc > 0)) continue
        const itemKind = inferItemKind(item)
        const wear: WearShort = itemKind === 'sticker' ? 'FN' : (item.wear ?? preferredDisplayWear(item.wearPrices ?? {}))
        const key =
          itemKind === 'sticker'
            ? `${item.name}::STICKER`
            : `${item.name}::${wear}${item.phase ? `::${item.phase}` : ''}${item.statTrak ? '::ST' : ''}`
        if (entries.has(key)) continue
        const isRare = item.isRare || item.name.startsWith('★ ')
        entries.set(key, {
          id: key,
          name: item.name,
          weapon: itemKind === 'sticker' ? 'Sticker' : item.name.split('|')[0].replace(/^★\s*/, '').trim(),
          image: item.image,
          rarity: item.rarity,
          color: isRare ? '#e4ae39' : item.color,
          isRare,
          isDoppler: Boolean(item.isDoppler || item.phase),
          itemKind,
          minFloat: item.minFloat,
          maxFloat: item.maxFloat,
          wear,
          wearName: WEAR_META[wear].wear,
          statTrak: itemKind !== 'sticker' && Boolean(item.statTrak && c.mode === 'custom'),
          phase: item.phase,
          valueGc: round2(item.valueGc),
          wears: item.wearPrices ?? (itemKind === 'sticker' ? {} : { [wear]: round2(item.valueGc) }),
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
  drop: Pick<RolledSkinDrop, 'name' | 'statTrak' | 'phase' | 'wearShort' | 'itemKind'>,
): string {
  if (drop.itemKind === 'sticker' || drop.name.startsWith('Sticker | ')) {
    return drop.name
  }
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
  const itemKind = drop.itemKind ?? inferItemKind(drop.item)
  return {
    id: `drop-${caseId}-${drop.fairness.nonce}-${digestTag}-${createdAt}`,
    caseId,
    rarity: drop.rarity,
    label: formatSkinDisplayName({ ...drop, itemKind }),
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
      itemKind,
      float: drop.floatValue,
      wear: drop.wear,
      wearShort: drop.wearShort,
      wearBadgeColor: drop.wearBadgeColor,
      statTrak: drop.statTrak,
      phase: drop.phase,
      patternSeed: drop.patternSeed,
      patternTag: drop.patternTag,
      collectionId: drop.collectionId,
      collectionName: drop.collectionName,
      originCaseId: caseId,
      valueGc: round2(drop.valueGc),
      fairness: drop.fairness,
    },
  }
}
