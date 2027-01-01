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

export const ODDS_MODE_STORAGE_KEY = 'gampo_v2_odds_mode_v2'

export const ODDS_MODES: readonly OddsModeConfig[] = [
  {
    id: 'strict',
    label: 'Strict · Default',
    shortLabel: 'Strict',
    subtitle: 'Authentic unmodified house-edge math (1.00×) for realistic probability drills.',
    winBoost: 1.0,
    payoutBoost: 1.0,
    maxRtp: 0.98,
    slotScatterBoost: 1.0,
    slotWildBoost: 1.0,
    slotHighPayBoost: 1.0,
    accentHex: '#38bdf8',
  },
  {
    id: 'balanced',
    label: 'Balanced · Story',
    shortLabel: 'Balanced',
    subtitle: 'Measured practice lift with +6% win boost, +1.5% payout boost, and steady bonus cadence.',
    winBoost: 1.06,
    payoutBoost: 1.015,
    maxRtp: 0.985,
    slotScatterBoost: 1.15,
    slotWildBoost: 1.1,
    slotHighPayBoost: 1.06,
    accentHex: '#f5c451',
  },
  {
    id: 'lucky',
    label: 'Lucky · Boosted',
    shortLabel: 'Lucky',
    subtitle: 'Relaxed practice play with +14% win lift, +3% payout boost, and livelier slot bonuses.',
    winBoost: 1.14,
    payoutBoost: 1.03,
    maxRtp: 0.996,
    slotScatterBoost: 1.32,
    slotWildBoost: 1.2,
    slotHighPayBoost: 1.12,
    accentHex: '#00e701',
  },
] as const

const ODDS_MODE_MAP: Record<OddsMode, OddsModeConfig> = {
  strict: ODDS_MODES[0],
  balanced: ODDS_MODES[1],
  lucky: ODDS_MODES[2],
}

const BONUS_CADENCE_TARGET: Record<OddsMode, number> = {
  strict: 135,
  balanced: 90,
  lucky: 62,
}

const CYCLE_ORDER: readonly OddsMode[] = ['strict', 'balanced', 'lucky']

function isOddsMode(value: unknown): value is OddsMode {
  return value === 'lucky' || value === 'balanced' || value === 'strict'
}

function loadInitialOddsMode(): OddsMode {
  const stored = readStorage<unknown>(ODDS_MODE_STORAGE_KEY, 'strict')
  return isOddsMode(stored) ? stored : 'strict'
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
