import { beforeEach, describe, expect, it } from 'vitest'
import {
  BASE_JACKPOT_TRIGGER_CHANCE,
  JACKPOT_TIER_SEEDS,
  MAX_JACKPOT_TRIGGER_CHANCE,
  computeTierContribution,
  computeTriggerChance,
  networkJackpotStore,
  pickJackpotDropTier,
  rollJackpotTrigger,
  type JackpotTierId,
} from '../networkJackpotStore'
import { rotateSeeds } from '../rng'
import { walletStore } from '../walletStore'

describe('Network Jackpot Store & Pure Math Helpers', () => {
  beforeEach(() => {
    walletStore.getState().resetBalance()
    networkJackpotStore.getState().resetNetworkJackpot()
  })

  it('seeds all 4 progressive tiers accurately and never opens modal on initial state', () => {
    const state = networkJackpotStore.getState()
    expect(state.pools).toEqual({
      mini: 2_500,
      minor: 18_500,
      major: 125_000,
      grand: 1_250_000,
    })
    expect(state.pendingDrop).toBeNull()
    expect(state.wheelModalOpen).toBe(false)
    expect(state.recentWinners.length).toBeGreaterThan(0)
  })

  it('computes accurate progressive tier contributions and guards against NaN/negative values', () => {
    expect(computeTierContribution(100, 'mini')).toBeCloseTo(0.8, 4)
    expect(computeTierContribution(100, 'minor')).toBeCloseTo(1.2, 4)
    expect(computeTierContribution(100, 'major')).toBeCloseTo(1.8, 4)
    expect(computeTierContribution(100, 'grand')).toBeCloseTo(2.5, 4)

    for (const invalid of [0, -10, -0.01, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(computeTierContribution(invalid, 'mini')).toBe(0)
      expect(computeTierContribution(invalid, 'minor')).toBe(0)
      expect(computeTierContribution(invalid, 'major')).toBe(0)
      expect(computeTierContribution(invalid, 'grand')).toBe(0)
    }
  })

  it('scales trigger probability smoothly by bet size with a strict safety cap', () => {
    const small = computeTriggerChance(1)
    const medium = computeTriggerChance(50)
    const high = computeTriggerChance(1_000)
    const extreme = computeTriggerChance(100_000_000)

    expect(small).toBeGreaterThanOrEqual(BASE_JACKPOT_TRIGGER_CHANCE)
    expect(medium).toBeGreaterThan(small)
    expect(high).toBeGreaterThan(medium)
    expect(extreme).toBeLessThanOrEqual(MAX_JACKPOT_TRIGGER_CHANCE)
    expect(extreme).toBe(MAX_JACKPOT_TRIGGER_CHANCE)

    for (const invalid of [0, -25, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(computeTriggerChance(invalid)).toBe(0)
      expect(rollJackpotTrigger(invalid, 0)).toEqual({ triggered: false, chance: 0, roll: 1 })
    }
  })

  it('evaluates rollJackpotTrigger deterministically and uses rng.ts when unoverridden', () => {
    const hit = rollJackpotTrigger(100, 0.0001)
    expect(hit.triggered).toBe(true)
    expect(hit.roll).toBe(0.0001)
    expect(hit.chance).toBeGreaterThan(BASE_JACKPOT_TRIGGER_CHANCE)

    const miss = rollJackpotTrigger(100, 0.95)
    expect(miss.triggered).toBe(false)
    expect(miss.roll).toBe(0.95)

    rotateSeeds('network-jackpot-deterministic-seed')
    const rngSample = rollJackpotTrigger(25, undefined, 'test-scope-1')
    expect(Number.isFinite(rngSample.roll)).toBe(true)
    expect(rngSample.roll).toBeGreaterThanOrEqual(0)
    expect(rngSample.roll).toBeLessThan(1)
  })

  it('picks all 4 jackpot tiers deterministically according to weights (56/28/12/4)', () => {
    expect(pickJackpotDropTier(0.0).tier).toBe('mini')
    expect(pickJackpotDropTier(0.5599).tier).toBe('mini')
    expect(pickJackpotDropTier(0.56).tier).toBe('minor')
    expect(pickJackpotDropTier(0.8399).tier).toBe('minor')
    expect(pickJackpotDropTier(0.84).tier).toBe('major')
    expect(pickJackpotDropTier(0.9599).tier).toBe('major')
    expect(pickJackpotDropTier(0.96).tier).toBe('grand')
    expect(pickJackpotDropTier(0.9999).tier).toBe('grand')

    // Clamping safety on out-of-range / NaN inputs
    expect(pickJackpotDropTier(-5).tier).toBe('mini')
    expect(pickJackpotDropTier(5).tier).toBe('grand')
    expect(['mini', 'minor', 'major', 'grand']).toContain(pickJackpotDropTier(Number.NaN).tier)

    // Distribution check using real src/core/rng.ts stream
    rotateSeeds('tier-distribution-check')
    const counts: Record<JackpotTierId, number> = { mini: 0, minor: 0, major: 0, grand: 0 }
    for (let i = 0; i < 2000; i += 1) {
      const picked = pickJackpotDropTier(undefined, `dist-${i}`)
      counts[picked.tier] += 1
    }
    expect(counts.mini).toBeGreaterThan(counts.minor)
    expect(counts.minor).toBeGreaterThan(counts.major)
    expect(counts.major).toBeGreaterThan(counts.grand)
    expect(counts.grand).toBeGreaterThan(0)
  })

  it('automatically increments all 4 progressive pools when walletStore places a stake', () => {
    const before = { ...networkJackpotStore.getState().pools }
    const placed = walletStore.getState().placeStake(100, 'crash')
    expect(placed).toBe(true)

    const after = networkJackpotStore.getState().pools
    expect(after.mini).toBeCloseTo(before.mini + computeTierContribution(100, 'mini'), 4)
    expect(after.minor).toBeCloseTo(before.minor + computeTierContribution(100, 'minor'), 4)
    expect(after.major).toBeCloseTo(before.major + computeTierContribution(100, 'major'), 4)
    expect(after.grand).toBeCloseTo(before.grand + computeTierContribution(100, 'grand'), 4)
  })

  it('arms a Mystery Drop, credits walletStore on claim, and resets only the claimed tier to its seed', () => {
    // Accumulate some wagers first (guaranteed non-trigger roll)
    networkJackpotStore.getState().recordNetworkWager(500, 'celestial-princess', { triggerRoll: 0.99 })
    const poolsBeforeDrop = { ...networkJackpotStore.getState().pools }
    expect(poolsBeforeDrop.major).toBeGreaterThan(JACKPOT_TIER_SEEDS.major)
    expect(poolsBeforeDrop.mini).toBeGreaterThan(JACKPOT_TIER_SEEDS.mini)

    // Arm a MAJOR drop deterministically
    const res = networkJackpotStore.getState().recordNetworkWager(200, 'blackjack', {
      triggerRoll: 0.0001,
      tierRoll: 0.9, // major band [0.84, 0.96)
    })
    expect(res.triggered).toBe(true)
    expect(res.drop).not.toBeNull()
    expect(res.drop?.tier).toBe('major')

    const armedState = networkJackpotStore.getState()
    expect(armedState.wheelModalOpen).toBe(true)
    expect(armedState.pendingDrop?.tier).toBe('major')

    const expectedPayout = armedState.pendingDrop!.payoutGc
    expect(expectedPayout).toBeGreaterThan(JACKPOT_TIER_SEEDS.major)

    // Another wager while drop is pending still grows pools without overwriting the armed drop
    const second = networkJackpotStore.getState().recordNetworkWager(100, 'mines', {
      triggerRoll: 0.00001,
      tierRoll: 0.01,
    })
    expect(second.triggered).toBe(false)
    expect(networkJackpotStore.getState().pendingDrop?.tier).toBe('major')

    const balanceBeforeClaim = walletStore.getState().balance
    const claim = networkJackpotStore.getState().claimPendingJackpotDrop('TestVIP')
    expect(claim.ok).toBe(true)
    expect(claim.tier).toBe('major')
    expect(claim.payoutGc).toBeGreaterThanOrEqual(expectedPayout)
    expect(claim.resetPoolGc).toBe(JACKPOT_TIER_SEEDS.major)

    // Wallet credited cleanly
    expect(walletStore.getState().balance).toBeCloseTo(balanceBeforeClaim + claim.payoutGc, 2)

    // Claimed tier reset to exact seed; other 3 tiers kept their accrued pools
    const afterClaim = networkJackpotStore.getState()
    expect(afterClaim.pools.major).toBe(JACKPOT_TIER_SEEDS.major)
    expect(afterClaim.pools.mini).toBeGreaterThan(JACKPOT_TIER_SEEDS.mini)
    expect(afterClaim.pools.minor).toBeGreaterThan(JACKPOT_TIER_SEEDS.minor)
    expect(afterClaim.pools.grand).toBeGreaterThan(JACKPOT_TIER_SEEDS.grand)
    expect(afterClaim.pendingDrop).toBeNull()
    expect(afterClaim.wheelModalOpen).toBe(false)
    expect(afterClaim.totalDropsWon).toBe(1)
    expect(afterClaim.recentWinners[0]?.handle).toBe('TestVIP')
    expect(afterClaim.recentWinners[0]?.isPlayer).toBe(true)
  })

  it('safely ignores invalid wagers, ambient ticks, and empty claims without NaN or negative pools', () => {
    const emptyClaim = networkJackpotStore.getState().claimPendingJackpotDrop()
    expect(emptyClaim.ok).toBe(false)
    expect(emptyClaim.payoutGc).toBe(0)

    networkJackpotStore.getState().recordNetworkWager(-500, 'crash')
    networkJackpotStore.getState().recordNetworkWager(Number.NaN, 'crash')
    networkJackpotStore.getState().tickAmbientPools(-5)
    networkJackpotStore.getState().tickAmbientPools(Number.NaN)
    networkJackpotStore.getState().tickAmbientPools(Number.POSITIVE_INFINITY)

    const pools = networkJackpotStore.getState().pools
    for (const tier of ['mini', 'minor', 'major', 'grand'] as const) {
      expect(Number.isFinite(pools[tier])).toBe(true)
      expect(pools[tier]).toBeGreaterThanOrEqual(JACKPOT_TIER_SEEDS[tier])
    }
  })
})
