import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ODDS_MODES,
  ODDS_MODE_STORAGE_KEY,
  getActiveOddsMode,
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
  oddsSlotWeightModifiers,
  oddsWinChance,
} from '../oddsModeStore'
import { readStorage } from '../../utils/storage.js'
import {
  createSlotGrid,
  evaluateSlot,
  getEffectiveSlotRtp,
  spinSlot,
  type SlotGrid,
} from '../../engines/slot/slotMath'
import { SLOT_TEMPLATES } from '../../engines/slot/slotTemplates'
import { rotateSeeds } from '../rng'

function createMemoryStorage() {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear() {
      map.clear()
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null
    },
    removeItem(key: string) {
      map.delete(key)
    },
    setItem(key: string, value: string) {
      map.set(key, String(value))
    },
  }
}

describe('core/oddsModeStore', () => {
  beforeEach(() => {
    const mem = createMemoryStorage()
    vi.stubGlobal('localStorage', mem)
    oddsModeStore.setState({ mode: 'strict' })
  })

  it('exposes all 3 odds modes with exact contract constants and defaults to strict', () => {
    expect(ODDS_MODE_STORAGE_KEY).toBe('gampo_v2_odds_mode_v2')
    expect(ODDS_MODES).toHaveLength(3)
    expect(ODDS_MODES.map((m) => m.id)).toEqual(['strict', 'balanced', 'lucky'])
    expect(getActiveOddsMode()).toBe('strict')

    const strict = getOddsModeConfig('strict')
    expect(strict).toMatchObject({
      id: 'strict',
      label: 'Strict · Default',
      winBoost: 1.0,
      payoutBoost: 1.0,
      maxRtp: 0.98,
      slotScatterBoost: 1.0,
      slotWildBoost: 1.0,
      slotHighPayBoost: 1.0,
    })

    const balanced = getOddsModeConfig('balanced')
    expect(balanced).toMatchObject({
      id: 'balanced',
      winBoost: 1.06,
      payoutBoost: 1.015,
      maxRtp: 0.985,
      slotScatterBoost: 1.15,
      slotWildBoost: 1.1,
      slotHighPayBoost: 1.06,
    })

    const lucky = getOddsModeConfig('lucky')
    expect(lucky).toMatchObject({
      id: 'lucky',
      winBoost: 1.14,
      payoutBoost: 1.03,
      maxRtp: 0.996,
      slotScatterBoost: 1.32,
      slotWildBoost: 1.2,
      slotHighPayBoost: 1.12,
    })
  })

  it('cycles modes strict -> balanced -> lucky -> strict and persists via writeStorage', () => {
    expect(oddsModeStore.getState().mode).toBe('strict')

    const first = oddsModeStore.getState().cycleMode()
    expect(first).toBe('balanced')
    expect(getActiveOddsMode()).toBe('balanced')
    expect(readStorage(ODDS_MODE_STORAGE_KEY, null)).toBe('balanced')

    const second = oddsModeStore.getState().cycleMode()
    expect(second).toBe('lucky')
    expect(readStorage(ODDS_MODE_STORAGE_KEY, null)).toBe('lucky')

    const third = oddsModeStore.getState().cycleMode()
    expect(third).toBe('strict')
    expect(readStorage(ODDS_MODE_STORAGE_KEY, null)).toBe('strict')

    oddsModeStore.getState().setMode('lucky')
    expect(getActiveOddsMode()).toBe('lucky')
    expect(readStorage(ODDS_MODE_STORAGE_KEY, null)).toBe('lucky')
  })

  it('enforces oddsWinChance boosts and strict probability caps (<= 0.99 lucky, <= 0.985 balanced, identity strict)', () => {
    // Lucky: 1.14x clamped to 0.99
    expect(oddsWinChance(0.5, 'lucky')).toBeCloseTo(0.57, 6)
    expect(oddsWinChance(0.9, 'lucky')).toBe(0.99)
    expect(oddsWinChance(0.995, 'lucky')).toBe(0.99)
    expect(oddsWinChance(0, 'lucky')).toBe(0)
    expect(oddsWinChance(-0.2, 'lucky')).toBe(0)

    // Balanced: 1.06x clamped to 0.985
    expect(oddsWinChance(0.5, 'balanced')).toBeCloseTo(0.53, 6)
    expect(oddsWinChance(0.95, 'balanced')).toBe(0.985)
    expect(oddsWinChance(0.99, 'balanced')).toBe(0.985)

    // Strict: identity in [0, 1]
    expect(oddsWinChance(0.5, 'strict')).toBe(0.5)
    expect(oddsWinChance(0.995, 'strict')).toBe(0.995)
    expect(oddsWinChance(1.2, 'strict')).toBe(1)
    expect(oddsWinChance(0, 'strict')).toBe(0)
  })

  it('enforces oddsBoostedRtp cap invariants (<= 0.996 / <= 99.6 lucky, <= 0.985 balanced) across both 0..1 and 0..100 scales', () => {
    // 0..1 scale
    expect(oddsBoostedRtp(0.92, 'lucky')).toBeCloseTo(0.9476, 4)
    expect(oddsBoostedRtp(0.97, 'lucky')).toBe(0.996)
    expect(oddsBoostedRtp(0.99, 'lucky')).toBe(0.996)
    expect(oddsBoostedRtp(0.95, 'balanced')).toBeCloseTo(0.96425, 5)
    expect(oddsBoostedRtp(0.98, 'balanced')).toBe(0.985)
    expect(oddsBoostedRtp(0.97, 'strict')).toBe(0.97)
    expect(oddsBoostedRtp(0.99, 'strict')).toBe(0.99)

    // 0..100 scale
    expect(oddsBoostedRtp(92, 'lucky')).toBeCloseTo(94.76, 2)
    expect(oddsBoostedRtp(97, 'lucky')).toBe(99.6)
    expect(oddsBoostedRtp(99, 'lucky')).toBe(99.6)
    expect(oddsBoostedRtp(95, 'balanced')).toBeCloseTo(96.425, 3)
    expect(oddsBoostedRtp(98, 'balanced')).toBe(98.5)
    expect(oddsBoostedRtp(97, 'strict')).toBe(97)
    expect(oddsBoostedRtp(99, 'strict')).toBe(99)

    // Sweep high baselines to verify strict house-edge cap never reaches 100%
    for (const base of [0.85, 0.92, 0.95, 0.97, 0.99]) {
      expect(oddsBoostedRtp(base, 'lucky')).toBeLessThanOrEqual(0.996)
      expect(oddsBoostedRtp(base, 'balanced')).toBeLessThanOrEqual(0.985)
      expect(oddsBoostedRtp(base * 100, 'lucky')).toBeLessThanOrEqual(99.6)
      expect(oddsBoostedRtp(base * 100, 'balanced')).toBeLessThanOrEqual(98.5)
    }
  })

  it('scales oddsPayoutMultiplier cleanly to 2 decimals with strict identity and RTP cap', () => {
    // Strict identity
    expect(oddsPayoutMultiplier(2, 0.96, 'strict')).toBe(2)
    expect(oddsPayoutMultiplier(36, 0.973, 'strict')).toBe(36)

    // Lucky: capped so effective RTP <= 0.996
    expect(oddsPayoutMultiplier(10, 0.92, 'lucky')).toBe(10.3)
    expect(oddsPayoutMultiplier(10, 0.97, 'lucky')).toBe(10.27) // 0.996 / 0.97 = 1.0268 -> 10.27
    expect(oddsPayoutMultiplier(10, 97, 'lucky')).toBe(10.27) // percent scale works identically

    // Balanced: capped so effective RTP <= 0.985
    expect(oddsPayoutMultiplier(10, 0.95, 'balanced')).toBe(10.15)
    expect(oddsPayoutMultiplier(10, 0.98, 'balanced')).toBe(10.05) // 0.985 / 0.98 = 1.0051 -> 10.05
    expect(oddsPayoutMultiplier(0, 0.96, 'lucky')).toBe(0)
  })

  it('returns exact oddsSlotWeightModifiers and bonusCadenceTarget for all 3 modes', () => {
    expect(oddsSlotWeightModifiers('strict')).toEqual({
      scatterBoost: 1.0,
      wildBoost: 1.0,
      highPayBoost: 1.0,
      bonusCadenceTarget: 135,
    })

    expect(oddsSlotWeightModifiers('balanced')).toEqual({
      scatterBoost: 1.15,
      wildBoost: 1.1,
      highPayBoost: 1.06,
      bonusCadenceTarget: 90,
    })

    expect(oddsSlotWeightModifiers('lucky')).toEqual({
      scatterBoost: 1.32,
      wildBoost: 1.2,
      highPayBoost: 1.12,
      bonusCadenceTarget: 62,
    })
  })

  it('scales slotMath payouts cleanly across lucky (1.03x), balanced (1.015x), and strict (1.0x) with deterministic spins', () => {
    const template = SLOT_TEMPLATES['vault-rush']
    const ace = template.symbols.find((s) => s.label === 'A')!
    const ten = template.symbols.find((s) => s.label === '10')!
    const jack = template.symbols.find((s) => s.label === 'J')!

    const grid: SlotGrid = [
      [ten.id, ace.id, jack.id],
      [jack.id, ace.id, ten.id],
      [ten.id, ace.id, jack.id],
      [jack.id, ace.id, ten.id],
      [ten.id, ace.id, jack.id],
    ]

    const strictEval = evaluateSlot('vault-rush', grid, 10, undefined, { oddsMode: 'strict' })
    const balancedEval = evaluateSlot('vault-rush', grid, 10, undefined, { oddsMode: 'balanced' })
    const luckyEval = evaluateSlot('vault-rush', grid, 10, undefined, { oddsMode: 'lucky' })

    expect(strictEval.totalPayout).toBeCloseTo(10 * ace.payouts[5], 2)
    expect(balancedEval.totalPayout).toBeCloseTo(strictEval.totalPayout * 1.015, 2)
    expect(luckyEval.totalPayout).toBeCloseTo(strictEval.totalPayout * 1.03, 2)

    // Identical grid + same mode is 100% deterministic
    const luckyEvalRepeat = evaluateSlot('vault-rush', grid, 10, undefined, { oddsMode: 'lucky' })
    expect(luckyEvalRepeat.totalPayout).toBe(luckyEval.totalPayout)
    expect(luckyEvalRepeat.wins).toEqual(luckyEval.wins)

    // Lucky yields higher scatter frequency than strict across a large deterministic sample
    rotateSeeds('odds-scatter-strict')
    let strictScatters = 0
    for (let i = 0; i < 400; i += 1) {
      strictScatters += spinSlot('vault-rush', 10, { oddsMode: 'strict' }).scatterCount
    }
    rotateSeeds('odds-scatter-lucky')
    let luckyScatters = 0
    for (let i = 0; i < 400; i += 1) {
      luckyScatters += spinSlot('vault-rush', 10, { oddsMode: 'lucky' }).scatterCount
    }
    expect(luckyScatters).toBeGreaterThan(strictScatters)
  })

  it('computes getEffectiveSlotRtp across all 3 modes with strict RTP caps preserved', () => {
    expect(getEffectiveSlotRtp(96.2, 'strict')).toBe(96.2)
    expect(getEffectiveSlotRtp(99.1, 'strict')).toBe(99.1)

    expect(getEffectiveSlotRtp(95.0, 'balanced')).toBeCloseTo(96.425, 3)
    expect(getEffectiveSlotRtp(97.5, 'balanced')).toBe(98.5)

    expect(getEffectiveSlotRtp(93.0, 'lucky')).toBeCloseTo(95.79, 2)
    expect(getEffectiveSlotRtp(97.0, 'lucky')).toBe(99.6)
    expect(getEffectiveSlotRtp(99.0, 'lucky')).toBe(99.6)

    // Delegates to active store mode when mode is omitted
    oddsModeStore.getState().setMode('balanced')
    expect(getEffectiveSlotRtp(96.0)).toBeCloseTo(97.44, 2)
    oddsModeStore.getState().setMode('lucky')
    expect(getEffectiveSlotRtp(96.0)).toBeCloseTo(98.88, 2)
  })

  it('applies deterministic Lucky anti-dry-streak pity uplift at drySpinStreak >= 6', () => {
    const template = SLOT_TEMPLATES['vault-rush']
    const premiumIds = new Set(
      template.symbols
        .filter(
          (s) =>
            s.kind === 'wild' ||
            (s.kind === 'regular' &&
              (s.id.endsWith('-hero') ||
                s.id.endsWith('-mid1') ||
                s.id.endsWith('-mid2') ||
                (s.payouts[5] ?? 0) >= 8)),
        )
        .map((s) => s.id),
    )

    // Stub crypto.getRandomValues deterministically so rotateSeeds resets to the exact same serverSeed + nonce
    const originalCrypto = globalThis.crypto
    vi.stubGlobal('crypto', {
      getRandomValues<T extends ArrayBufferView>(arr: T): T {
        const view = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength)
        for (let i = 0; i < view.length; i += 1) view[i] = (i * 37 + 11) & 0xff
        return arr
      },
    })

    try {
      // Determinism check: identical seed + identical drySpinStreak produces byte-identical grid
      rotateSeeds('pity-determinism-seed')
      const runA = createSlotGrid('vault-rush', { oddsMode: 'lucky', drySpinStreak: 6 })
      rotateSeeds('pity-determinism-seed')
      const runB = createSlotGrid('vault-rush', { oddsMode: 'lucky', drySpinStreak: 6 })
      expect(runA.symbols).toEqual(runB.symbols)

      // Strict mode ignores drySpinStreak completely
      rotateSeeds('pity-strict-seed')
      const strict0 = createSlotGrid('vault-rush', { oddsMode: 'strict', drySpinStreak: 0 })
      rotateSeeds('pity-strict-seed')
      const strict6 = createSlotGrid('vault-rush', { oddsMode: 'strict', drySpinStreak: 6 })
      expect(strict6.symbols).toEqual(strict0.symbols)

      // Lucky with drySpinStreak: 6 raises wild + premium symbol frequency over strict & non-pity
      const countPremiums = (mode: 'lucky' | 'strict', drySpinStreak: number) => {
        rotateSeeds('pity-frequency-seed')
        let count = 0
        for (let i = 0; i < 250; i += 1) {
          const receipt = createSlotGrid('vault-rush', { oddsMode: mode, drySpinStreak })
          for (const col of receipt.symbols) {
            for (const id of col) {
              if (premiumIds.has(id)) count += 1
            }
          }
        }
        return count
      }

      const strictCount = countPremiums('strict', 6)
      const luckyBaseCount = countPremiums('lucky', 0)
      const luckyPityCount = countPremiums('lucky', 6)

      expect(luckyPityCount).toBeGreaterThan(strictCount)
      expect(luckyPityCount).toBeGreaterThan(luckyBaseCount)
    } finally {
      vi.stubGlobal('crypto', originalCrypto)
    }
  })
})
