import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { round2 } from './format'

export type OddsMode = 'lucky' | 'balanced' | 'strict'

export interface OddsModeConfig {
  id: OddsMode
  label: string
  shortLabel: string
  subtitle: string
  winBoost: number
  payoutBoost: number
  maxRtp: number
  slotScatterBoost: number
  slotWildBoost: number
  slotHighPayBoost: number
  accentHex: string
}

export const ODDS_MODE_STORAGE_KEY = 'gampo_v2_odds_mode'

export const ODDS_MODES: readonly OddsModeConfig[] = [
  {
    id: 'lucky',
    label: 'Lucky · Easiest',
    shortLabel: 'Lucky',
    subtitle: 'Generous practice play with +25% win lift, +6% payout boost, and faster slot bonuses.',
    winBoost: 1.25,
    payoutBoost: 1.06,
    maxRtp: 0.998,
    slotScatterBoost: 1.55,
    slotWildBoost: 1.35,
    slotHighPayBoost: 1.24,
    accentHex: '#00e701',
  },
  {
    id: 'balanced',
    label: 'Balanced · Story',
    shortLabel: 'Balanced',
    subtitle: 'Smooth practice cadence with +10% win lift, +2% payout boost, and steady bonus frequency.',
    winBoost: 1.1,
    payoutBoost: 1.02,
    maxRtp: 0.988,
    slotScatterBoost: 1.22,
    slotWildBoost: 1.14,
    slotHighPayBoost: 1.1,
    accentHex: '#f5c451',
  },
  {
    id: 'strict',
    label: 'Strict · Casino',
    shortLabel: 'Strict',
    subtitle: 'Unmodified baseline house-edge math (1.00x) for realistic probability drills.',
    winBoost: 1.0,
    payoutBoost: 1.0,
    maxRtp: 0.985,
    slotScatterBoost: 1.0,
    slotWildBoost: 1.0,
    slotHighPayBoost: 1.0,
    accentHex: '#38bdf8',
  },
] as const

const ODDS_MODE_MAP: Record<OddsMode, OddsModeConfig> = {
  lucky: ODDS_MODES[0],
  balanced: ODDS_MODES[1],
  strict: ODDS_MODES[2],
}

const BONUS_CADENCE_TARGET: Record<OddsMode, number> = {
  lucky: 45,
  balanced: 75,
  strict: 120,
}

const CYCLE_ORDER: readonly OddsMode[] = ['lucky', 'balanced', 'strict']

function isOddsMode(value: unknown): value is OddsMode {
  return value === 'lucky' || value === 'balanced' || value === 'strict'
}

function loadInitialOddsMode(): OddsMode {
  const stored = readStorage<unknown>(ODDS_MODE_STORAGE_KEY, 'lucky')
  return isOddsMode(stored) ? stored : 'lucky'
}

export interface OddsModeState {
  mode: OddsMode
  setMode: (m: OddsMode) => void
  cycleMode: () => OddsMode
}

export const oddsModeStore = create<OddsModeState>((set, get) => ({
  mode: loadInitialOddsMode(),

  setMode(m) {
    if (!isOddsMode(m)) return
    set({ mode: m })
  },

  cycleMode() {
    const current = get().mode
    const idx = CYCLE_ORDER.indexOf(current)
    const next = CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length]
    set({ mode: next })
    return next
  },
}))

oddsModeStore.subscribe((state) => {
  writeStorage(ODDS_MODE_STORAGE_KEY, state.mode)
})

export const useOddsModeStore = oddsModeStore

export function getActiveOddsMode(): OddsMode {
  return oddsModeStore.getState().mode
}

export function getOddsModeConfig(mode?: OddsMode): OddsModeConfig {
  const resolved = mode && isOddsMode(mode) ? mode : getActiveOddsMode()
  return ODDS_MODE_MAP[resolved]
}

export function oddsWinChance(probability: number, mode?: OddsMode): number {
  if (!Number.isFinite(probability) || probability <= 0) return 0
  const cfg = getOddsModeConfig(mode)
  if (cfg.id === 'strict') {
    return Math.min(1, Math.max(0, probability))
  }
  const cap = cfg.id === 'lucky' ? 0.99 : 0.985
  return Math.min(cap, Math.max(0, probability * cfg.winBoost))
}

export function oddsBoostedRtp(baseRtp: number, mode?: OddsMode): number {
  if (!Number.isFinite(baseRtp) || baseRtp <= 0) return 0
  const cfg = getOddsModeConfig(mode)
  if (cfg.id === 'strict') return baseRtp

  const isPercentScale = baseRtp > 1.5
  if (isPercentScale) {
    const capPct = Number((cfg.maxRtp * 100).toFixed(4))
    const boostedPct = Number((baseRtp * cfg.payoutBoost).toFixed(4))
    return Math.min(capPct, boostedPct)
  }

  const boosted = Number((baseRtp * cfg.payoutBoost).toFixed(6))
  return Math.min(cfg.maxRtp, boosted)
}

export function oddsPayoutMultiplier(multiplier: number, baseRtp = 0.96, mode?: OddsMode): number {
  if (!Number.isFinite(multiplier) || multiplier <= 0) return 0
  const cfg = getOddsModeConfig(mode)
  if (cfg.id === 'strict') return round2(multiplier)

  const safeBase = Number.isFinite(baseRtp) && baseRtp > 0 ? baseRtp : 0.96
  const boostedRtp = oddsBoostedRtp(safeBase, cfg.id)
  const effectiveLift = Math.max(1, Math.min(cfg.payoutBoost, boostedRtp / safeBase))
  return round2(multiplier * effectiveLift)
}

export function oddsSlotWeightModifiers(mode?: OddsMode): {
  scatterBoost: number
  wildBoost: number
  highPayBoost: number
  bonusCadenceTarget: number
} {
  const cfg = getOddsModeConfig(mode)
  return {
    scatterBoost: cfg.slotScatterBoost,
    wildBoost: cfg.slotWildBoost,
    highPayBoost: cfg.slotHighPayBoost,
    bonusCadenceTarget: BONUS_CADENCE_TARGET[cfg.id],
  }
}
