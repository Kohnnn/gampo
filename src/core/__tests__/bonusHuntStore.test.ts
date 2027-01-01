import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BONUS_HUNT_STORAGE_KEY,
  DEFAULT_PROJECTION_MULT,
  MAX_RECORDED_REPLAYS,
  MAX_SESSION_SPIN_POINTS,
  bonusHuntStore,
  computeHuntSummary,
  computeHuntTelemetry,
} from '../bonusHuntStore'
import { readStorage } from '../../utils/storage.js'

describe('core/bonusHuntStore', () => {
  beforeEach(() => {
    bonusHuntStore.getState().clearHunt()
    bonusHuntStore.getState().resetSessionTelemetry()
    bonusHuntStore.getState().clearReplays()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('queues multi-slot bonuses, toggles collectMode, and computes total hunt cost', () => {
    bonusHuntStore.getState().setCollectMode(true)
    expect(bonusHuntStore.getState().collectMode).toBe(true)

    const b1 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'gates-ascent',
      slotTitle: 'Gates Ascent',
      stakeGc: 10,
      freeSpins: 10,
      globalMultiplier: 1,
      triggerCostGc: 1000,
    })
    const b2 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'blue-samurai',
      slotTitle: 'Blue Samurai',
      stakeGc: 5,
      freeSpins: 10,
      globalMultiplier: 2,
      triggerCostGc: 425,
    })

    expect(b1).not.toBeNull()
    expect(b2).not.toBeNull()
    expect(b1?.status).toBe('queued')
    expect(b2?.status).toBe('queued')

    const state = bonusHuntStore.getState()
    expect(state.queuedBonuses).toHaveLength(2)
    expect(state.huntTargetCostGc).toBe(1425)
    expect(state.openingIndex).toBeNull()
  })

  it('persists bonus hunt state through the shared storage wrapper when storage is available', () => {
    const backing = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backing.set(key, value)
      },
      removeItem: (key: string) => {
        backing.delete(key)
      },
      clear: () => {
        backing.clear()
      },
      key: (index: number) => Array.from(backing.keys())[index] ?? null,
      get length() {
        return backing.size
      },
    })

    bonusHuntStore.getState().addQueuedBonus({
      slotId: 'gates-ascent',
      slotTitle: 'Gates Ascent',
      stakeGc: 10,
      freeSpins: 10,
      triggerCostGc: 1000,
    })

    const persisted = readStorage<{ queuedBonuses?: unknown[]; huntTargetCostGc?: number } | null>(
      BONUS_HUNT_STORAGE_KEY,
      null,
    )
    expect(persisted?.queuedBonuses).toHaveLength(1)
    expect(persisted?.huntTargetCostGc).toBe(1000)
  })

  it('rejects invalid bonus queue inputs without mutating state', () => {
    expect(
      bonusHuntStore.getState().addQueuedBonus({
        slotId: '',
        slotTitle: 'Empty',
        stakeGc: 10,
        freeSpins: 10,
        triggerCostGc: 1000,
      }),
    ).toBeNull()
    expect(
      bonusHuntStore.getState().addQueuedBonus({
        slotId: 'vault-rush',
        slotTitle: 'Vault Rush',
        stakeGc: 0,
        freeSpins: 8,
        triggerCostGc: 750,
      }),
    ).toBeNull()
    expect(
      bonusHuntStore.getState().addQueuedBonus({
        slotId: 'vault-rush',
        slotTitle: 'Vault Rush',
        stakeGc: 10,
        freeSpins: -3,
        triggerCostGc: 750,
      }),
    ).toBeNull()

    expect(bonusHuntStore.getState().queuedBonuses).toHaveLength(0)
    expect(bonusHuntStore.getState().huntTargetCostGc).toBe(0)
  })

  it('removes queued bonuses cleanly and adjusts openingIndex', () => {
    const b1 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'vault-rush',
      slotTitle: 'Vault Rush',
      stakeGc: 10,
      freeSpins: 8,
      triggerCostGc: 750,
    })!
    const b2 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'river-catcher',
      slotTitle: 'River Catcher',
      stakeGc: 10,
      freeSpins: 10,
      triggerCostGc: 800,
    })!

    bonusHuntStore.getState().startOpeningHunt()
    bonusHuntStore.getState().recordOpenedBonus(b1.id, 600)
    bonusHuntStore.getState().advanceOpening()
    expect(bonusHuntStore.getState().openingIndex).toBe(1)

    expect(bonusHuntStore.getState().removeQueuedBonus(b1.id)).toBe(true)
    expect(bonusHuntStore.getState().queuedBonuses).toHaveLength(1)
    expect(bonusHuntStore.getState().queuedBonuses[0].id).toBe(b2.id)
    expect(bonusHuntStore.getState().openingIndex).toBe(0)
    expect(bonusHuntStore.getState().huntTargetCostGc).toBe(800)

    expect(bonusHuntStore.getState().removeQueuedBonus('non-existent')).toBe(false)
  })

  it('computes avgXNeeded accurately across mixed stakes and partial openings', () => {
    const b1 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'wanted-revelation',
      slotTitle: 'Wanted Revelation',
      stakeGc: 10,
      freeSpins: 10,
      triggerCostGc: 1000,
    })!
    bonusHuntStore.getState().addQueuedBonus({
      slotId: 'phoenix-megaways',
      slotTitle: 'Phoenix Megaways',
      stakeGc: 20,
      freeSpins: 10,
      triggerCostGc: 2000,
    })

    // Before opening: totalCost = 3000 GC, total unopened stake = 30 GC => avgXNeeded = 100x
    const before = computeHuntSummary(bonusHuntStore.getState().queuedBonuses)
    expect(before).toEqual({
      totalCount: 2,
      queuedCount: 2,
      openedCount: 0,
      totalCostGc: 3000,
      totalWonGc: 0,
      remainingCostGc: 3000,
      avgXNeeded: 100,
      realizedRoiPct: 0,
    })

    // After b1 opens for 500 GC: remainingCost = 2500 GC, remaining stake = 20 GC => avgXNeeded = 125x
    bonusHuntStore.getState().startOpeningHunt()
    bonusHuntStore.getState().recordOpenedBonus(b1.id, 500)
    const mid = computeHuntSummary(bonusHuntStore.getState().queuedBonuses)
    expect(mid.openedCount).toBe(1)
    expect(mid.queuedCount).toBe(1)
    expect(mid.totalWonGc).toBe(500)
    expect(mid.remainingCostGc).toBe(2500)
    expect(mid.avgXNeeded).toBe(125)
    expect(mid.realizedRoiPct).toBe(-83.33)
  })

  it('runs full sequential opening lifecycle and calculates positive ROI', () => {
    const b1 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'miko-spirit',
      slotTitle: 'Miko Spirit',
      stakeGc: 10,
      freeSpins: 10,
      triggerCostGc: 800,
    })!
    const b2 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'coop-cluck',
      slotTitle: 'Coop Cluck',
      stakeGc: 10,
      freeSpins: 8,
      triggerCostGc: 750,
    })!
    const b3 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'bass-bayou',
      slotTitle: 'Bass Bayou',
      stakeGc: 10,
      freeSpins: 10,
      triggerCostGc: 450,
    })!

    bonusHuntStore.getState().setCollectMode(true)
    const first = bonusHuntStore.getState().startOpeningHunt()
    expect(first?.id).toBe(b1.id)
    expect(first?.status).toBe('opening')
    expect(bonusHuntStore.getState().collectMode).toBe(false)
    expect(bonusHuntStore.getState().openingIndex).toBe(0)

    const r1 = bonusHuntStore.getState().recordOpenedBonus(b1.id, 1200)
    expect(r1?.status).toBe('opened')
    expect(r1?.winGc).toBe(1200)
    expect(r1?.multiplier).toBe(120)

    const second = bonusHuntStore.getState().advanceOpening()
    expect(second?.id).toBe(b2.id)
    expect(second?.status).toBe('opening')
    expect(bonusHuntStore.getState().openingIndex).toBe(1)

    bonusHuntStore.getState().recordOpenedBonus(b2.id, 1100)
    const third = bonusHuntStore.getState().advanceOpening()
    expect(third?.id).toBe(b3.id)
    expect(bonusHuntStore.getState().openingIndex).toBe(2)

    bonusHuntStore.getState().recordOpenedBonus(b3.id, 700)
    const done = bonusHuntStore.getState().advanceOpening()
    expect(done).toBeNull()
    expect(bonusHuntStore.getState().openingIndex).toBeNull()

    // Total cost = 2000 GC, total won = 3000 GC => remainingCost = 0, avgXNeeded = 0, ROI = +50%
    const summary = computeHuntSummary(bonusHuntStore.getState().queuedBonuses)
    expect(summary).toEqual({
      totalCount: 3,
      queuedCount: 0,
      openedCount: 3,
      totalCostGc: 2000,
      totalWonGc: 3000,
      remainingCostGc: 0,
      avgXNeeded: 0,
      realizedRoiPct: 50,
    })
  })

  it('clears the bonus hunt queue and resets opening state', () => {
    bonusHuntStore.getState().setCollectMode(true)
    bonusHuntStore.getState().addQueuedBonus({
      slotId: 'mummy-cascade',
      slotTitle: 'Mummy Cascade',
      stakeGc: 10,
      freeSpins: 10,
      triggerCostGc: 800,
    })
    bonusHuntStore.getState().startOpeningHunt()
    bonusHuntStore.getState().clearHunt()

    const state = bonusHuntStore.getState()
    expect(state.collectMode).toBe(false)
    expect(state.queuedBonuses).toEqual([])
    expect(state.openingIndex).toBeNull()
    expect(state.huntTargetCostGc).toBe(0)
  })

  it('caps sessionPoints sparkline history at last 120 spins with cumulative netGc', () => {
    for (let i = 1; i <= 150; i += 1) {
      bonusHuntStore.getState().recordSessionSpin({
        slotId: 'blue-samurai',
        slotTitle: 'Blue Samurai',
        stakeGc: 10,
        winGc: i % 2 === 0 ? 15 : 0,
      })
    }

    const state = bonusHuntStore.getState()
    expect(state.sessionSpins).toBe(150)
    expect(state.sessionWageredGc).toBe(1500)
    expect(state.sessionReturnedGc).toBe(75 * 15)
    expect(state.sessionPoints).toHaveLength(MAX_SESSION_SPIN_POINTS)
    expect(state.sessionPoints[0].spin).toBe(31)
    expect(state.sessionPoints[MAX_SESSION_SPIN_POINTS - 1].spin).toBe(150)
    expect(state.sessionPoints[MAX_SESSION_SPIN_POINTS - 1].netGc).toBe(1125 - 1500)
  })

  it('tracks bestHit across slots by winGc and multiplier tiebreaker, and resets telemetry cleanly', () => {
    bonusHuntStore.getState().recordSessionSpin({
      slotId: 'bars',
      slotTitle: 'Bars',
      stakeGc: 10,
      winGc: 0,
    })
    expect(bonusHuntStore.getState().bestHit).toBeNull()

    bonusHuntStore.getState().recordSessionSpin({
      slotId: 'bars',
      slotTitle: 'Bars',
      stakeGc: 10,
      winGc: 120,
      timestamp: 1000,
    })
    expect(bonusHuntStore.getState().bestHit).toEqual({
      slotId: 'bars',
      slotTitle: 'Bars',
      stakeGc: 10,
      winGc: 120,
      multiplier: 12,
      timestamp: 1000,
    })

    // Same winGc (120) on smaller stake (5 GC => 24x) beats 12x
    bonusHuntStore.getState().recordSessionSpin({
      slotId: 'mansion-megaways',
      slotTitle: 'Mansion Megaways',
      stakeGc: 5,
      winGc: 120,
      timestamp: 2000,
    })
    expect(bonusHuntStore.getState().bestHit?.slotId).toBe('mansion-megaways')
    expect(bonusHuntStore.getState().bestHit?.multiplier).toBe(24)

    // Higher winGc (450 GC) becomes new bestHit
    bonusHuntStore.getState().recordSessionSpin({
      slotId: 'phoenix-megaways',
      slotTitle: 'Phoenix Megaways',
      stakeGc: 15,
      winGc: 450,
      timestamp: 3000,
    })
    expect(bonusHuntStore.getState().bestHit).toEqual({
      slotId: 'phoenix-megaways',
      slotTitle: 'Phoenix Megaways',
      stakeGc: 15,
      winGc: 450,
      multiplier: 30,
      timestamp: 3000,
    })

    // Reset clears telemetry without affecting queued bonuses
    bonusHuntStore.getState().addQueuedBonus({
      slotId: 'phoenix-megaways',
      slotTitle: 'Phoenix Megaways',
      stakeGc: 15,
      freeSpins: 10,
      triggerCostGc: 1350,
    })
    bonusHuntStore.getState().resetSessionTelemetry()

    const after = bonusHuntStore.getState()
    expect(after.sessionSpins).toBe(0)
    expect(after.sessionWageredGc).toBe(0)
    expect(after.sessionReturnedGc).toBe(0)
    expect(after.sessionPoints).toEqual([])
    expect(after.bestHit).toBeNull()
    expect(after.queuedBonuses).toHaveLength(1)
  })

  it('records slot replays newest-first, validates inputs, and enforces the 30-item cap', () => {
    expect(
      bonusHuntStore.getState().recordReplay({
        slotId: '',
        slotTitle: 'Invalid',
        seed: 'abc',
        stakeGc: 10,
        totalMult: 25,
        totalWinGc: 250,
      }),
    ).toBeNull()
    expect(
      bonusHuntStore.getState().recordReplay({
        slotId: 'wanted-revelation',
        slotTitle: 'Wanted Revelation',
        seed: '',
        stakeGc: 10,
        totalMult: 25,
        totalWinGc: 250,
      }),
    ).toBeNull()

    for (let i = 1; i <= 35; i += 1) {
      const rec = bonusHuntStore.getState().recordReplay({
        id: `rep-${i}`,
        slotId: 'wanted-revelation',
        slotTitle: 'Wanted Revelation',
        seed: `seed-${i}`,
        stakeGc: 10,
        totalMult: 20 + i,
        totalWinGc: (20 + i) * 10,
        bonusMode: i % 2 === 0 ? 'Duel at Dawn' : 'Dead Man’s Hand',
        timestamp: 1000 + i,
      })
      expect(rec).not.toBeNull()
    }

    const replays = bonusHuntStore.getState().replays
    expect(replays).toHaveLength(MAX_RECORDED_REPLAYS)
    expect(replays[0].id).toBe('rep-35')
    expect(replays[0].bonusMode).toBe('Dead Man’s Hand')
    expect(replays[MAX_RECORDED_REPLAYS - 1].id).toBe('rep-6')
  })

  it('supports requestReplay and single-shot consumePendingReplay without leaking into persisted storage', () => {
    const backing = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backing.set(key, value)
      },
      removeItem: (key: string) => {
        backing.delete(key)
      },
      clear: () => {
        backing.clear()
      },
      key: (index: number) => Array.from(backing.keys())[index] ?? null,
      get length() {
        return backing.size
      },
    })

    const saved = bonusHuntStore.getState().recordReplay({
      slotId: 'gates-ascent',
      slotTitle: 'Gates Ascent',
      seed: 'olympus-seed-99',
      stakeGc: 10,
      totalMult: 88.5,
      totalWinGc: 885,
      timestamp: 5000,
    })!

    expect(saved.slotId).toBe('gates-ascent')
    expect(bonusHuntStore.getState().pendingReplay).toBeNull()

    bonusHuntStore.getState().requestReplay(saved)
    expect(bonusHuntStore.getState().pendingReplay?.id).toBe(saved.id)

    // Verify replays persist via shared storage wrapper while pendingReplay stays transient
    const persisted = readStorage<{ replays?: unknown[]; pendingReplay?: unknown } | null>(
      BONUS_HUNT_STORAGE_KEY,
      null,
    )
    expect(persisted?.replays).toHaveLength(1)
    expect(persisted?.pendingReplay).toBeUndefined()

    const consumed = bonusHuntStore.getState().consumePendingReplay()
    expect(consumed?.id).toBe(saved.id)
    expect(bonusHuntStore.getState().pendingReplay).toBeNull()
    expect(bonusHuntStore.getState().consumePendingReplay()).toBeNull()

    bonusHuntStore.getState().clearReplays()
    expect(bonusHuntStore.getState().replays).toEqual([])
  })

  it('computes Bonus Hunt 2.0 telemetry for empty, pre-open (70x fallback), and mid-hunt deficit states', () => {
    const empty = computeHuntTelemetry([])
    expect(empty).toEqual({
      totalCount: 0,
      totalCostGc: 0,
      totalWonGc: 0,
      netProfitGc: 0,
      roiPct: 0,
      openedCount: 0,
      remainingCount: 0,
      remainingStakeSum: 0,
      currentAvgMult: 0,
      breakEvenAvgMult: null,
      projectedFinalGc: 0,
      bestBonus: null,
    })

    const b1 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'gates-ascent',
      slotTitle: 'Gates Ascent',
      stakeGc: 10,
      freeSpins: 10,
      triggerCostGc: 1000,
    })!
    bonusHuntStore.getState().addQueuedBonus({
      slotId: 'phoenix-megaways',
      slotTitle: 'Phoenix Megaways',
      stakeGc: 20,
      freeSpins: 10,
      triggerCostGc: 2000,
    })

    // Accepts either the array or the store state object directly
    const preOpen = computeHuntTelemetry(bonusHuntStore.getState())
    expect(preOpen).toEqual({
      totalCount: 2,
      totalCostGc: 3000,
      totalWonGc: 0,
      netProfitGc: -3000,
      roiPct: 0,
      openedCount: 0,
      remainingCount: 2,
      remainingStakeSum: 30,
      currentAvgMult: 0,
      breakEvenAvgMult: 100,
      projectedFinalGc: 30 * DEFAULT_PROJECTION_MULT,
      bestBonus: null,
    })

    // Open b1 for 600 GC (60x on 10 GC stake) -> deficit 2400 GC / 20 GC remaining stake = 120x break-even
    // Projected final uses currentAvgMult (60x): 600 + 20 * 60 = 1800 GC
    bonusHuntStore.getState().recordOpenedBonus(b1.id, 600)
    const mid = computeHuntTelemetry(bonusHuntStore.getState().queuedBonuses)
    expect(mid.totalCostGc).toBe(3000)
    expect(mid.totalWonGc).toBe(600)
    expect(mid.netProfitGc).toBe(-2400)
    expect(mid.roiPct).toBe(-80)
    expect(mid.openedCount).toBe(1)
    expect(mid.remainingCount).toBe(1)
    expect(mid.remainingStakeSum).toBe(20)
    expect(mid.currentAvgMult).toBe(60)
    expect(mid.breakEvenAvgMult).toBe(120)
    expect(mid.projectedFinalGc).toBe(1800)
    expect(mid.bestBonus?.id).toBe(b1.id)
    expect(mid.bestBonus?.multiplier).toBe(60)
  })

  it('reports 0x breakEvenAvgMult when already in profit with remaining bonuses, and null once all bonuses finish', () => {
    const b1 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'gates-ascent',
      slotTitle: 'Gates Ascent',
      stakeGc: 10,
      freeSpins: 10,
      triggerCostGc: 1000,
    })!
    const b2 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'wanted-revelation',
      slotTitle: 'Wanted Revelation',
      stakeGc: 10,
      freeSpins: 10,
      triggerCostGc: 1000,
    })!
    const b3 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'blue-samurai',
      slotTitle: 'Blue Samurai',
      stakeGc: 20,
      freeSpins: 10,
      triggerCostGc: 1000,
    })!

    // b1 hits 3500 GC (350x) -> totalCost is 3000 GC, already +500 GC in profit with 2 bonuses still queued!
    bonusHuntStore.getState().recordOpenedBonus(b1.id, 3500)
    const inProfitMid = computeHuntTelemetry(bonusHuntStore.getState().queuedBonuses)
    expect(inProfitMid.breakEvenAvgMult).toBe(0)
    expect(inProfitMid.netProfitGc).toBe(500)
    expect(inProfitMid.roiPct).toBe(16.67)
    expect(inProfitMid.currentAvgMult).toBe(350)
    expect(inProfitMid.remainingCount).toBe(2)
    expect(inProfitMid.remainingStakeSum).toBe(30)
    expect(inProfitMid.projectedFinalGc).toBe(3500 + 30 * 350)

    // Finish remaining bonuses: b2 hits 500 GC (50x), b3 hits 7000 GC (350x, tie on mult with b1 -> b3 wins tiebreaker by higher payout!)
    bonusHuntStore.getState().recordOpenedBonus(b2.id, 500)
    bonusHuntStore.getState().recordOpenedBonus(b3.id, 7000)

    const completed = computeHuntTelemetry(bonusHuntStore.getState().queuedBonuses)
    expect(completed.openedCount).toBe(3)
    expect(completed.remainingCount).toBe(0)
    expect(completed.remainingStakeSum).toBe(0)
    expect(completed.breakEvenAvgMult).toBeNull()
    expect(completed.totalCostGc).toBe(3000)
    expect(completed.totalWonGc).toBe(11000)
    expect(completed.netProfitGc).toBe(8000)
    expect(completed.roiPct).toBe(266.67)
    expect(completed.currentAvgMult).toBe(275)
    expect(completed.projectedFinalGc).toBe(11000)
    expect(completed.bestBonus?.id).toBe(b3.id)
    expect(completed.bestBonus?.multiplier).toBe(350)
    expect(completed.bestBonus?.winGc).toBe(7000)
  })

  it('records Marathon outcomes cleanly from queued/opening to opened, returns live telemetry, and rejects invalid/duplicate updates', () => {
    const backing = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backing.set(key, value)
      },
      removeItem: (key: string) => {
        backing.delete(key)
      },
      clear: () => {
        backing.clear()
      },
      key: (index: number) => Array.from(backing.keys())[index] ?? null,
      get length() {
        return backing.size
      },
    })

    bonusHuntStore.getState().setCollectMode(true)
    const b1 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'gates-ascent',
      slotTitle: 'Gates Ascent',
      stakeGc: 10,
      freeSpins: 10,
      triggerCostGc: 1000,
    })!
    const b2 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'miko-spirit',
      slotTitle: 'Miko Spirit',
      stakeGc: 10,
      freeSpins: 8,
      triggerCostGc: 800,
    })!

    bonusHuntStore.getState().startOpeningHunt()

    // Invalid inputs do not mutate state
    expect(
      bonusHuntStore.getState().recordMarathonOutcome('marathon-1', 'missing-id', 500, 50, 10),
    ).toBeNull()
    expect(
      bonusHuntStore.getState().recordMarathonOutcome('marathon-1', b1.id, -100, 10, 10),
    ).toBeNull()

    // Record b1 outcome: 1425 GC (142.5x) over 12 spins (e.g. +2 retrigger)
    const afterFirst = bonusHuntStore
      .getState()
      .recordMarathonOutcome('marathon-1', b1.id, 1425, 142.5, 12)

    expect(afterFirst).not.toBeNull()
    expect(afterFirst?.openedCount).toBe(1)
    expect(afterFirst?.remainingCount).toBe(1)
    expect(afterFirst?.totalCostGc).toBe(1800)
    expect(afterFirst?.totalWonGc).toBe(1425)
    expect(afterFirst?.netProfitGc).toBe(-375)
    expect(afterFirst?.roiPct).toBe(-20.83)
    expect(afterFirst?.breakEvenAvgMult).toBe(37.5)
    expect(afterFirst?.currentAvgMult).toBe(142.5)
    expect(afterFirst?.bestBonus?.slotTitle).toBe('Gates Ascent')
    expect(afterFirst?.bestBonus?.multiplier).toBe(142.5)
    expect(afterFirst?.bestBonus?.spinsPlayed).toBe(12)
    expect(bonusHuntStore.getState().collectMode).toBe(false)
    expect(bonusHuntStore.getState().openingIndex).toBe(1)

    // Duplicate marathon settle on an already opened entry is rejected cleanly
    expect(
      bonusHuntStore.getState().recordMarathonOutcome('marathon-1', b1.id, 9999, 999.9, 10),
    ).toBeNull()

    // Record b2 outcome: 675 GC (67.5x) over 8 spins -> totalWon 2100 GC on 1800 GC cost (+16.67% ROI)
    const afterSecond = bonusHuntStore
      .getState()
      .recordMarathonOutcome('marathon-1', b2.id, 675, 67.5, 8)

    expect(afterSecond).not.toBeNull()
    expect(afterSecond?.openedCount).toBe(2)
    expect(afterSecond?.remainingCount).toBe(0)
    expect(afterSecond?.totalWonGc).toBe(2100)
    expect(afterSecond?.netProfitGc).toBe(300)
    expect(afterSecond?.roiPct).toBe(16.67)
    expect(afterSecond?.breakEvenAvgMult).toBeNull()
    expect(afterSecond?.bestBonus?.id).toBe(b1.id)
    expect(bonusHuntStore.getState().openingIndex).toBeNull()

    // Persisted via shared readStorage/writeStorage without leaking functions
    const persisted = readStorage<{
      queuedBonuses?: Array<{ id: string; status: string; spinsPlayed?: number }>
      recordMarathonOutcome?: unknown
    } | null>(BONUS_HUNT_STORAGE_KEY, null)
    expect(persisted?.queuedBonuses).toHaveLength(2)
    expect(persisted?.queuedBonuses?.[0].status).toBe('opened')
    expect(persisted?.queuedBonuses?.[0].spinsPlayed).toBe(12)
    expect(persisted?.recordMarathonOutcome).toBeUndefined()
  })
})
