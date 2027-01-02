export type WinCelebrationTier = 'nice' | 'big' | 'mega' | 'super' | 'epic'

export type BigWinPresentationMode = 'auto' | 'side-ribbon' | 'center-modal'
export type ResolvedBigWinPresentationMode = 'side-ribbon' | 'center-modal'

export interface BigWinTimingConfig {
  rampDurationMs: number
  holdDurationMs: number
  totalDurationMs: number
  requiresCollectCta: boolean
}

export const SIDE_RIBBON_RAMP_MS = 700
export const SIDE_RIBBON_HOLD_MS = 3800
export const CENTER_STANDARD_HOLD_MS = 4200
export const CENTER_MAJOR_HOLD_MS = 8500
export const MAJOR_HOLD_MIN_MULTIPLIER = 25

export const CENTER_RAMP_MS_BY_TIER: Record<WinCelebrationTier, number> = {
  nice: 1100,
  big: 1600,
  mega: 2200,
  super: 2700,
  epic: 3200,
}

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

export function resolveBigWinPresentationMode(
  presentationMode?: BigWinPresentationMode,
  isMidGame?: boolean,
): ResolvedBigWinPresentationMode {
  if (presentationMode === 'side-ribbon') return 'side-ribbon'
  if (presentationMode !== 'center-modal' && Boolean(isMidGame)) return 'side-ribbon'
  return 'center-modal'
}

export function isMajorCelebrationHit(
  tier: WinCelebrationTier,
  multiplier?: number,
): boolean {
  if (tier === 'mega' || tier === 'super' || tier === 'epic') return true
  return (
    multiplier !== undefined &&
    Number.isFinite(multiplier) &&
    multiplier >= MAJOR_HOLD_MIN_MULTIPLIER
  )
}

export function getBigWinTiming(params: {
  tier: WinCelebrationTier
  multiplier?: number
  mode: ResolvedBigWinPresentationMode
  turbo?: boolean
  reducedMotion?: boolean
  autoDismissMs?: number
}): BigWinTimingConfig {
  const { tier, multiplier, mode, turbo = false, reducedMotion = false, autoDismissMs } = params
  const major = isMajorCelebrationHit(tier, multiplier)

  const baseRampMs =
    mode === 'side-ribbon' ? SIDE_RIBBON_RAMP_MS : CENTER_RAMP_MS_BY_TIER[tier]
  const rampDurationMs = reducedMotion
    ? 0
    : turbo
      ? Math.round(baseRampMs / 2)
      : baseRampMs

  const defaultHoldMs =
    mode === 'side-ribbon'
      ? SIDE_RIBBON_HOLD_MS
      : major
        ? CENTER_MAJOR_HOLD_MS
        : CENTER_STANDARD_HOLD_MS

  const holdDurationMs =
    autoDismissMs !== undefined && Number.isFinite(autoDismissMs) && autoDismissMs > 0
      ? Math.max(250, Math.round(autoDismissMs))
      : defaultHoldMs

  return {
    rampDurationMs,
    holdDurationMs,
    totalDurationMs: rampDurationMs + holdDurationMs,
    requiresCollectCta: mode === 'center-modal' && major,
  }
}
