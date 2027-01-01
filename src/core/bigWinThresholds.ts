export type WinCelebrationTier = 'nice' | 'big' | 'mega' | 'super' | 'epic'

export interface WinTierSpec {
  tier: WinCelebrationTier
  label: string
  minMultiplier: number // nice: 5, big: 15, mega: 35, super: 75, epic: 150
  bonusGcDrop: number   // nice: 0, big: 0, mega: 150, super: 400, epic: 1000
  bonusVipXp: number    // nice: 0, big: 25, mega: 150, super: 450, epic: 1200
  relicTitle: string | null // mega: 'Golden Crown', super: 'Emerald Nova', epic: 'Imperial Sovereign'
  accentHex: string
  secondaryHex: string
}

export const DEFAULT_BIG_WIN_THRESHOLD = 5

export const BIG_WIN_THRESHOLDS: Record<string, number> = {
  blackjack: 2.4,
  rps: 2.5,
  war: 3,
  casinowar: 3,
  color: 3,
  colorpick: 3,
  lottery: 8,
  sicbo: 8,
  keno: 8,
  videopoker: 9,
  packs: 12,
  darts: 12,
  diamonds: 12,
  cases: 12,
  plinko: 15,
  slots: 15,
}

export const WIN_TIER_SPECS: readonly WinTierSpec[] = [
  {
    tier: 'nice',
    label: 'NICE WIN',
    minMultiplier: 5,
    bonusGcDrop: 0,
    bonusVipXp: 0,
    relicTitle: null,
    accentHex: '#00e701',
    secondaryHex: '#4ade80',
  },
  {
    tier: 'big',
    label: 'BIG WIN',
    minMultiplier: 15,
    bonusGcDrop: 0,
    bonusVipXp: 25,
    relicTitle: null,
    accentHex: '#ffd43b',
    secondaryHex: '#f59f00',
  },
  {
    tier: 'mega',
    label: 'MEGA WIN',
    minMultiplier: 35,
    bonusGcDrop: 150,
    bonusVipXp: 150,
    relicTitle: 'Golden Crown',
    accentHex: '#ff922b',
    secondaryHex: '#ffd43b',
  },
  {
    tier: 'super',
    label: 'SUPER WIN',
    minMultiplier: 75,
    bonusGcDrop: 400,
    bonusVipXp: 450,
    relicTitle: 'Emerald Nova',
    accentHex: '#00e701',
    secondaryHex: '#f06595',
  },
  {
    tier: 'epic',
    label: 'EPIC WIN',
    minMultiplier: 150,
    bonusGcDrop: 1000,
    bonusVipXp: 1200,
    relicTitle: 'Imperial Sovereign',
    accentHex: '#99e9f2',
    secondaryHex: '#ff6b6b',
  },
] as const

export function getBigWinThreshold(gameSlug?: string): number {
  if (!gameSlug) return DEFAULT_BIG_WIN_THRESHOLD
  const normalized = gameSlug.trim().toLowerCase()
  if (!normalized) return DEFAULT_BIG_WIN_THRESHOLD
  if (Object.prototype.hasOwnProperty.call(BIG_WIN_THRESHOLDS, normalized)) {
    return BIG_WIN_THRESHOLDS[normalized]
  }
  const compact = normalized.replace(/[-_\s]/g, '')
  if (Object.prototype.hasOwnProperty.call(BIG_WIN_THRESHOLDS, compact)) {
    return BIG_WIN_THRESHOLDS[compact]
  }
  return DEFAULT_BIG_WIN_THRESHOLD
}

export function classifyWinTier(multiplier: number): WinTierSpec | null {
  if (!Number.isFinite(multiplier) || multiplier < 5) return null
  let matched: WinTierSpec | null = null
  for (const spec of WIN_TIER_SPECS) {
    if (multiplier >= spec.minMultiplier) {
      matched = spec
    }
  }
  return matched
}
